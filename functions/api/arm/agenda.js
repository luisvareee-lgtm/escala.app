// API del Módulo Aislado de Agenda (/arm-agenda) — v21
// Aislamiento estricto por rubro: SOLO habilitado para tenants con modules.appointments === true
// (rubros: veterinaria, estetica, servicios). Bloquea 403 en gastronomia, corralon o bazar.

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key, x-arm-tenant',
};

const ALLOWED_VERTICALS = new Set(['veterinaria', 'estetica', 'servicios']);
const VALID_STATUSES = ['pending', 'confirmed', 'completed', 'cancelled', 'no_show'];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 7000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sbReq(env, method, path, body = null, extraHeaders = {}) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) {
    throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en Cloudflare.');
  }
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    ...extraHeaders,
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
    if (!headers.Prefer) headers.Prefer = 'return=representation';
  }
  const res = await fetchWithTimeout(
    `${baseUrl}/rest/v1/${path}`,
    {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    },
    7000
  );
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 404 || text.includes('42P01') || text.includes('PGRST205')) {
      throw new Error('Falta crear la tabla arm_appointments en Supabase. Ejecutá supabase/006_arm_appointments.sql en el SQL Editor.');
    }
    throw new Error(`Supabase ${method} ${res.status}: ${text.slice(0, 260)}`);
  }
  return text ? JSON.parse(text) : null;
}

function isAppointmentsEnabledForTenant(tenant) {
  if (!tenant) return false;
  const mods = tenant.modules && typeof tenant.modules === 'object' ? tenant.modules : {};
  if (mods.appointments === true) return true;
  if (mods.appointments === false) return false;
  // Respaldo solo si modules no fue seteado explícitamente
  return ALLOWED_VERTICALS.has(String(tenant.vertical || '').toLowerCase().trim());
}

async function resolveAuthAndTenant(request, env) {
  const providedKey = String(request.headers.get('x-arm-key') || '').trim();
  const requestedSlug = String(request.headers.get('x-arm-tenant') || '').trim();
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();

  if (!providedKey) {
    return { ok: false, status: 401, error: 'Falta clave de acceso (x-arm-key).' };
  }

  const isAdmin = Boolean(adminKey && providedKey === adminKey);
  let tenant = null;

  if (isAdmin) {
    if (requestedSlug) {
      const rows = (await sbReq(env, 'GET', `arm_tenants?slug=eq.${encodeURIComponent(requestedSlug)}&limit=1`)) || [];
      tenant = rows[0] || null;
    }
    if (!tenant) {
      const rows = (await sbReq(env, 'GET', 'arm_tenants?is_active=eq.true&order=updated_at.desc&limit=1')) || [];
      tenant = rows[0] || null;
    }
  } else {
    // Clave propia del comercio (panel_key)
    const rows = (await sbReq(env, 'GET', `arm_tenants?panel_key=eq.${encodeURIComponent(providedKey)}&limit=1`)) || [];
    tenant = rows[0] || null;
  }

  if (!tenant) {
    return { ok: false, status: 403, error: 'Clave inválida o comercio no encontrado.' };
  }

  if (!isAppointmentsEnabledForTenant(tenant)) {
    return {
      ok: false,
      status: 403,
      moduleDisabled: true,
      tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name, vertical: tenant.vertical || 'general' },
      error: `El módulo Agenda (/arm-agenda) no corresponde al rubro "${tenant.vertical || 'general'}". Solo se habilita en Veterinaria, Estética/Salud y Servicios Técnicos.`,
    };
  }

  return { ok: true, isAdmin, tenant };
}

function hasOverlap(existingList, newStartMs, newEndMs, ignoreId = '') {
  for (const ap of existingList || []) {
    if (ignoreId && ap.id === ignoreId) continue;
    if (ap.status === 'cancelled' || ap.status === 'no_show') continue;
    const s = new Date(ap.starts_at).getTime();
    const e = s + (Number(ap.duration_min || 30) * 60000);
    if (newStartMs < e && newEndMs > s) {
      return ap;
    }
  }
  return null;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await resolveAuthAndTenant(request, env);
    if (!auth.ok) {
      return json({
        ok: false,
        moduleDisabled: Boolean(auth.moduleDisabled),
        tenant: auth.tenant || null,
        error: auth.error,
      }, auth.status);
    }

    const url = new URL(request.url);
    const fromIso = (url.searchParams.get('from') || '').trim();
    const toIso = (url.searchParams.get('to') || '').trim();
    const status = (url.searchParams.get('status') || '').trim();

    let path = `arm_appointments?tenant_id=eq.${encodeURIComponent(auth.tenant.id)}&order=starts_at.asc&limit=200`;
    if (fromIso) path += `&starts_at=gte.${encodeURIComponent(fromIso)}`;
    if (toIso) path += `&starts_at=lte.${encodeURIComponent(toIso)}`;
    if (VALID_STATUSES.includes(status)) path += `&status=eq.${status}`;

    const appointments = (await sbReq(env, 'GET', path)) || [];

    const stats = { total: appointments.length, pending: 0, confirmed: 0, completed: 0, cancelled: 0, no_show: 0 };
    for (const ap of appointments) {
      if (stats[ap.status] !== undefined) stats[ap.status]++;
    }

    return json({
      ok: true,
      tenant: {
        id: auth.tenant.id,
        slug: auth.tenant.slug,
        name: auth.tenant.name,
        vertical: auth.tenant.vertical || 'general',
        modules: auth.tenant.modules || {},
      },
      appointments,
      stats,
    });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error cargando agenda' }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await resolveAuthAndTenant(request, env);
    if (!auth.ok) {
      return json({ ok: false, moduleDisabled: Boolean(auth.moduleDisabled), error: auth.error }, auth.status);
    }

    const body = await request.json();
    const { action } = body || {};
    if (!action) return json({ ok: false, error: 'Falta action' }, 400);

    // 1. Crear turno / visita con validación anti-solapamiento
    if (action === 'create_appointment') {
      const customerName = String(body.customer_name || '').trim();
      const serviceTitle = String(body.service_title || '').trim();
      const startsAt = String(body.starts_at || '').trim();
      const durationMin = Math.min(480, Math.max(10, Math.round(Number(body.duration_min) || 30)));

      if (!customerName || !serviceTitle || !startsAt) {
        return json({ ok: false, error: 'Completá cliente, servicio y fecha/hora.' }, 400);
      }

      const startMs = new Date(startsAt).getTime();
      if (!Number.isFinite(startMs)) {
        return json({ ok: false, error: 'Fecha u hora inválida.' }, 400);
      }
      const endMs = startMs + durationMin * 60000;

      // Chequear solapamientos en ventana de +/- 12 hs
      const winFrom = new Date(startMs - 12 * 3600000).toISOString();
      const winTo = new Date(endMs + 12 * 3600000).toISOString();
      const nearby = (await sbReq(
        env,
        'GET',
        `arm_appointments?tenant_id=eq.${encodeURIComponent(auth.tenant.id)}&starts_at=gte.${encodeURIComponent(winFrom)}&starts_at=lte.${encodeURIComponent(winTo)}`
      )) || [];

      const conflict = hasOverlap(nearby, startMs, endMs);
      if (conflict && !body.allow_overlap) {
        return json({
          ok: false,
          conflict: true,
          error: `Horario ocupado: ya existe un turno de "${conflict.customer_name}" (${conflict.service_title}) en esa franja.`,
        }, 409);
      }

      const nowIso = new Date().toISOString();
      const row = {
        tenant_id: auth.tenant.id,
        customer_name: customerName.slice(0, 120),
        customer_phone: String(body.customer_phone || '').trim().slice(0, 40) || null,
        service_title: serviceTitle.slice(0, 140),
        professional_name: String(body.professional_name || '').trim().slice(0, 80) || null,
        starts_at: new Date(startMs).toISOString(),
        duration_min: durationMin,
        status: VALID_STATUSES.includes(body.status) ? body.status : 'confirmed',
        source: 'panel',
        notes: String(body.notes || '').trim().slice(0, 400) || null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const created = await sbReq(env, 'POST', 'arm_appointments', row);
      return json({ ok: true, appointment: created?.[0] || row });
    }

    // 2. Actualizar estado o reprogramar
    if (action === 'update_appointment') {
      const id = String(body.id || '').trim();
      if (!id) return json({ ok: false, error: 'Falta id del turno.' }, 400);

      const patch = { updated_at: new Date().toISOString() };
      if (body.status !== undefined) {
        if (!VALID_STATUSES.includes(body.status)) {
          return json({ ok: false, error: 'Estado de turno inválido.' }, 400);
        }
        patch.status = body.status;
      }
      if (body.starts_at !== undefined) {
        const ms = new Date(body.starts_at).getTime();
        if (!Number.isFinite(ms)) return json({ ok: false, error: 'Fecha inválida.' }, 400);
        patch.starts_at = new Date(ms).toISOString();
      }
      if (body.notes !== undefined) {
        patch.notes = String(body.notes || '').trim().slice(0, 400);
      }
      if (body.mark_reminded === true) {
        patch.reminder_sent_at = new Date().toISOString();
      }

      const updated = await sbReq(
        env,
        'PATCH',
        `arm_appointments?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(auth.tenant.id)}`,
        patch
      );
      return json({ ok: true, appointment: updated?.[0] || null });
    }

    // 3. Eliminar turno
    if (action === 'delete_appointment') {
      const id = String(body.id || '').trim();
      if (!id) return json({ ok: false, error: 'Falta id del turno.' }, 400);
      await sbReq(
        env,
        'DELETE',
        `arm_appointments?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(auth.tenant.id)}`
      );
      return json({ ok: true });
    }

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error en agenda API' }, 500);
  }
}
