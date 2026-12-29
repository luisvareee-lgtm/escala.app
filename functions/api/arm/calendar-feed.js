// Espejo de Google Calendar (Fase 3 - v30)
// 1) GET /api/arm/calendar-feed?slug=<slug>&token=<token> -> Feed iCalendar (.ics) para suscripción 1-clic en Google Calendar
// 2) Helpers exportados: computeCalendarFeedToken(tenant, env) y pushCalendarWebhook(tenant, eventType, appointment)

async function fetchWithTimeout(url, options = {}, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function computeCalendarFeedToken(tenant, env) {
  const secret = String(env.ARM_PANEL_KEY || env.SUPABASE_SERVICE_ROLE_KEY || 'eskalapp-cal').trim();
  const raw = `${tenant.id}:${tenant.slug}:${secret}`;
  const data = new TextEncoder().encode(raw);
  const hashBuf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
}

export async function pushCalendarWebhook(tenant, eventType, appointment) {
  const webhookUrl = String(tenant?.agent_config?.calendar_webhook_url || '').trim();
  if (!webhookUrl || !/^https?:\/\//i.test(webhookUrl)) return { ok: false, skipped: true };

  try {
    const startMs = new Date(appointment.starts_at).getTime();
    const durationMin = Number(appointment.duration_min || 60);
    const endIso = Number.isFinite(startMs)
      ? new Date(startMs + durationMin * 60000).toISOString()
      : appointment.starts_at;

    const res = await fetchWithTimeout(
      webhookUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'eskalapp_arm',
          event: eventType, // 'created' | 'confirmed' | 'cancelled' | 'updated'
          tenant_slug: tenant.slug,
          tenant_name: tenant.name,
          appointment: {
            id: appointment.id,
            customer_name: appointment.customer_name,
            customer_phone: appointment.customer_phone,
            service_title: appointment.service_title,
            professional_name: appointment.professional_name || null,
            starts_at: appointment.starts_at,
            ends_at: endIso,
            duration_min: durationMin,
            status: appointment.status,
            notes: appointment.notes || null,
            pet_name: appointment.pet_name || null,
            pet_breed: appointment.pet_breed || null,
            pet_weight_kg: appointment.pet_weight_kg || null,
            needs_muzzle: appointment.needs_muzzle ?? null,
          },
        }),
      },
      3500
    );
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'timeout' : err?.message };
  }
}

function escapeIcsText(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatIcsUtc(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

async function sbGet(env, path) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) throw new Error('Faltan credenciales de Supabase.');
  const res = await fetchWithTimeout(`${baseUrl}/rest/v1/${path}`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!res.ok) throw new Error(`Supabase GET ${res.status}`);
  return res.json();
}

export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const slug = String(url.searchParams.get('slug') || '').trim();
    const token = String(url.searchParams.get('token') || '').trim();
    if (!slug || !token) {
      return new Response('Falta slug o token', { status: 400 });
    }

    const tenants = (await sbGet(env, `arm_tenants?select=id,slug,name,vertical&slug=eq.${encodeURIComponent(slug)}&limit=1`)) || [];
    const tenant = tenants[0];
    if (!tenant) return new Response('Tenant no encontrado', { status: 404 });

    const expected = await computeCalendarFeedToken(tenant, env);
    if (token !== expected) return new Response('Token inválido', { status: 403 });

    const fromIso = new Date(Date.now() - 7 * 86400000).toISOString();
    const appointments = (await sbGet(
      env,
      `arm_appointments?select=*&tenant_id=eq.${encodeURIComponent(tenant.id)}&starts_at=gte.${encodeURIComponent(fromIso)}&status=in.(confirmed,completed)&order=starts_at.asc&limit=300`
    )) || [];

    const nowStamp = formatIcsUtc(Date.now());
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//EskalApp ARM//Agenda v30//ES',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      `X-WR-CALNAME:${escapeIcsText(`Agenda ${tenant.name || tenant.slug}`)}`,
      'X-WR-TIMEZONE:America/Argentina/Buenos_Aires',
    ];

    for (const ap of appointments) {
      const startMs = new Date(ap.starts_at).getTime();
      if (!Number.isFinite(startMs)) continue;
      const endMs = startMs + (Number(ap.duration_min || 60) * 60000);

      const summaryParts = [
        ap.professional_name ? `[${ap.professional_name}]` : '',
        ap.service_title || 'Turno',
        '—',
        ap.customer_name || 'Cliente',
      ].filter(Boolean);

      const descParts = [
        ap.customer_phone ? `WhatsApp: ${ap.customer_phone}` : '',
        ap.professional_name ? `Recurso / Profesional: ${ap.professional_name}` : '',
        ap.pet_name ? `Mascota: ${ap.pet_name}${ap.pet_breed ? ` (${ap.pet_breed})` : ''}` : '',
        ap.pet_weight_kg ? `Peso: ${ap.pet_weight_kg} kg` : '',
        ap.needs_muzzle === true ? 'ATENCIÓN: Requiere bozal' : '',
        ap.is_first_visit === true ? 'Primera visita' : (ap.is_first_visit === false ? 'Cliente frecuente' : ''),
        ap.notes ? `Notas: ${ap.notes}` : '',
        ap.special_notes ? `Detalle: ${ap.special_notes}` : '',
      ].filter(Boolean);

      lines.push(
        'BEGIN:VEVENT',
        `UID:${ap.id}@eskalapp.com`,
        `DTSTAMP:${nowStamp}`,
        `DTSTART:${formatIcsUtc(startMs)}`,
        `DTEND:${formatIcsUtc(endMs)}`,
        `SUMMARY:${escapeIcsText(summaryParts.join(' '))}`,
        `DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`,
        'STATUS:CONFIRMED',
        'END:VEVENT'
      );
    }

    lines.push('END:VCALENDAR');
    return new Response(lines.join('\r\n'), {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `inline; filename="agenda-${tenant.slug}.ics"`,
        'Cache-Control': 'no-cache, max-age=60',
      },
    });
  } catch (err) {
    return new Response(`Error generando calendario: ${err.message}`, { status: 500 });
  }
}
