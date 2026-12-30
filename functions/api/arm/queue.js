// Módulo Fila Virtual 100% por WhatsApp (/api/arm/queue) — v35
// Soporta dos perfiles nativos sin migración SQL extra:
//   1) 'barber': Barberías, peluquerías y estéticas sin turno previo
//   2) 'restaurant_waitlist': Bares, bodegones, parrillas y restaurantes (lista de espera de mesas)
// Incluye página pública instantánea (/arm-fila) para que el cliente vea la espera antes de anotarse y pantalla TV opcional (/arm-fila-tv).

import { sendAutoReviewGate } from './review-gate.js';
import { timingSafeEqualStr, isValidUuid, isValidSlug } from './security.js';

const GRAPH_API_VERSION = 'v22.0';
const AR_OFFSET_MS = -3 * 60 * 60 * 1000;
const NON_QUEUE_RE = /corral|ferret|bazar|hogar|mayorist/i;
const RESTAURANT_HINT_RE = /gastron|bodeg|restaur|\bbar\b|cervec|parrill|pizz|rotis|cantin|burger|hamburg/i;
const DEFAULT_RESTAURANT_OPTIONS = ['2 personas', '3 a 4 personas', '5 a 6 personas', '7+ personas'];

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key, x-arm-tenant',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function getTodayArgentinaDate() {
  const shifted = new Date(Date.now() + AR_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

export function detectQueueProfile(tenant) {
  const explicit = String(tenant?.agent_config?.virtual_queue?.profile || '').toLowerCase().trim();
  if (explicit === 'restaurant_waitlist' || explicit === 'barber') return explicit;
  const full = `${tenant?.vertical || ''} ${tenant?.name || ''} ${tenant?.slug || ''}`.toLowerCase();
  if (RESTAURANT_HINT_RE.test(full) && !/barber/i.test(full)) return 'restaurant_waitlist';
  return 'barber';
}

export function isVirtualQueueEnabled(tenant) {
  if (!tenant) return false;
  const v = String(tenant.vertical || '').toLowerCase().trim();
  if (NON_QUEUE_RE.test(v)) return false;

  const mods = tenant.modules && typeof tenant.modules === 'object' ? tenant.modules : {};
  const cfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  if (cfg.queue_mode === false) return false;
  if (cfg.queue_mode === true || mods.virtual_queue === true || cfg.modules_enabled?.virtual_queue === true) {
    return true;
  }

  // Activación automática en barberías
  const full = `${v} ${tenant.name || ''} ${tenant.slug || ''}`;
  return /barber|barber[ií]a/i.test(full);
}

export function isQueueUiAllowed(tenant) {
  if (!tenant) return false;
  if (isVirtualQueueEnabled(tenant)) return true;
  const v = String(tenant.vertical || '').toLowerCase().trim();
  if (NON_QUEUE_RE.test(v)) return false;
  const full = `${v} ${tenant.name || ''} ${tenant.slug || ''}`;
  return /barber|peluquer[ií]a(?!\s*canina)|estet|manicur|u[ñn]as|depil|sal[oó]n|spa|gastron|bodeg|restaur|\bbar\b|cervec|parrill|pizz|cantin/i.test(full);
}

export function getQueueConfig(tenant) {
  const cfg = tenant?.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  const q = cfg.virtual_queue && typeof cfg.virtual_queue === 'object' ? cfg.virtual_queue : {};
  const profile = detectQueueProfile(tenant);
  const rawRes = Array.isArray(cfg.resources) ? cfg.resources : [];
  const customOptions = rawRes
    .map((r) => (typeof r === 'string' ? r.trim() : String(r?.name || r?.title || '').trim()))
    .filter(Boolean)
    .slice(0, 10);

  const barbers = customOptions.length > 0
    ? customOptions
    : (profile === 'restaurant_waitlist' ? DEFAULT_RESTAURANT_OPTIONS : []);

  return {
    enabled: isVirtualQueueEnabled(tenant),
    profile, // 'barber' | 'restaurant_waitlist'
    barbers, // En barber: barberos/sillas; en restaurant_waitlist: tamaños de mesa o sectores
    avg_service_min: Math.min(120, Math.max(5, Number(q.avg_service_min) || (profile === 'restaurant_waitlist' ? 12 : 25))),
    notify_when_ahead: Math.min(5, Math.max(1, Number(q.notify_when_ahead) || 2)),
    auto_review_on_complete: q.auto_review_on_complete !== false,
    public_wa_number: String(q.public_wa_number || '').replace(/\D/g, ''),
    default_service: String(q.default_service || (profile === 'restaurant_waitlist' ? 'Mesa' : 'Corte')).trim(),
  };
}

export async function computeQueueFeedToken(tenant, env) {
  const secret = String(env.ARM_PANEL_KEY || env.SUPABASE_SERVICE_ROLE_KEY || 'eskalapp-queue').trim();
  const raw = `queue:${tenant.id}:${tenant.slug}:${secret}`;
  const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 28);
}

async function sbReq(env, method, path, body = null, extraHeaders = {}) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) throw new Error('Faltan credenciales de Supabase en Cloudflare.');
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    ...extraHeaders,
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
    if (!headers.Prefer) headers.Prefer = 'return=representation';
  }
  const res = await fetchWithTimeout(`${baseUrl}/rest/v1/${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 404 || text.includes('42P01') || text.includes('PGRST205')) {
      throw new Error('Falta crear la tabla arm_queue_tickets en Supabase. Ejecutá supabase/010_arm_virtual_queue.sql en el SQL Editor.');
    }
    throw new Error(`Supabase ${method} ${res.status}: ${text.slice(0, 240)}`);
  }
  return text ? JSON.parse(text) : null;
}

function buildArCandidates(toPhone) {
  const clean = String(toPhone || '').replace(/\D/g, '');
  if (!clean) return [];
  const list = [clean];
  if (clean.startsWith('549')) {
    list.push('54' + clean.slice(3));
    if (clean.startsWith('54911') && clean.length === 13) list.push('541115' + clean.slice(5));
  } else if (clean.startsWith('541115') && clean.length === 14) {
    list.push('54911' + clean.slice(6), '5411' + clean.slice(6));
  } else if (clean.startsWith('54')) {
    list.push('549' + clean.slice(2));
    if (clean.startsWith('5411') && clean.length === 12) list.push('541115' + clean.slice(4));
  }
  return [...new Set(list)];
}

export async function sendWaQueueMessage(env, tenant, toPhone, payload) {
  const phoneNumberId = String(tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID || '').trim();
  const accessToken = String(tenant.wa_access_token || env.WA_ACCESS_TOKEN || '').trim();
  if (!phoneNumberId || !accessToken || !toPhone) return { ok: false, error: 'missing_credentials_or_phone' };

  const candidates = buildArCandidates(toPhone);
  for (const candidate of candidates) {
    try {
      const res = await fetchWithTimeout(
        `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: candidate,
            ...payload,
          }),
        },
        6000
      );
      const txt = await res.text();
      if (res.ok) return { ok: true, resolvedTo: candidate };
      if (!(res.status === 400 && txt.includes('131030'))) {
        return { ok: false, status: res.status, error: txt.slice(0, 200) };
      }
    } catch (err) {
      return { ok: false, error: err?.name === 'AbortError' ? 'timeout' : err?.message };
    }
  }
  return { ok: false, error: 'all_candidates_failed' };
}

export function computeTicketAheadAndEta(waitingTickets, targetTicket, qCfg, activeChairsBusy = 0) {
  const pref = String(targetTicket.barber_preference || 'Cualquiera').trim();
  const isRest = qCfg.profile === 'restaurant_waitlist';
  const activeChairs = isRest ? 1 : Math.max(1, (qCfg.barbers || []).length || 1);
  const avgMin = qCfg.avg_service_min || (isRest ? 12 : 25);

  let ahead = 0;
  for (const t of waitingTickets) {
    if (t.id === targetTicket.id) break;
    if (pref === 'Cualquiera') {
      ahead++;
    } else {
      const tp = String(t.barber_preference || 'Cualquiera').trim();
      if (tp.toLowerCase() === pref.toLowerCase() || tp === 'Cualquiera') {
        ahead++;
      }
    }
  }

  const divisor = pref === 'Cualquiera' ? activeChairs : 1;
  const etaMin = ahead === 0
    ? (activeChairsBusy > 0 ? Math.max(5, Math.round(avgMin / 2)) : 0)
    : Math.max(5, Math.round((ahead * avgMin) / divisor));
  return { ahead, etaMin };
}

export function getTodayQueueStats(tickets, qCfg) {
  const waiting = tickets.filter((t) => t.status === 'waiting').sort((a, b) => a.ticket_number - b.ticket_number);
  const active = tickets.filter((t) => t.status === 'called' || t.status === 'in_chair');
  const completed = tickets.filter((t) => t.status === 'completed');

  const isRest = qCfg.profile === 'restaurant_waitlist';
  const chairs = isRest ? 1 : Math.max(1, (qCfg.barbers || []).length || 1);
  const avgMin = qCfg.avg_service_min || (isRest ? 12 : 25);
  const estWaitMin = waiting.length === 0
    ? (active.length >= chairs ? Math.max(5, Math.round(avgMin / 2)) : 0)
    : Math.max(5, Math.round((waiting.length * avgMin) / chairs));

  const perBarber = {};
  for (const b of qCfg.barbers || []) {
    perBarber[b] = waiting.filter(
      (t) => String(t.barber_preference || '').toLowerCase() === b.toLowerCase()
    ).length;
  }
  const anyWaiting = waiting.filter((t) => (t.barber_preference || 'Cualquiera') === 'Cualquiera').length;

  return {
    waiting_count: waiting.length,
    active_count: active.length,
    completed_count: completed.length,
    est_wait_min: estWaitMin,
    any_waiting: anyWaiting,
    per_barber: perBarber,
  };
}

export async function notifyUpcomingInQueue(env, tenant, qDate) {
  const qCfg = getQueueConfig(tenant);
  const isRest = qCfg.profile === 'restaurant_waitlist';
  const threshold = qCfg.notify_when_ahead || 2;
  const waiting = (await sbReq(
    env,
    'GET',
    `arm_queue_tickets?tenant_id=eq.${encodeURIComponent(tenant.id)}&queue_date=eq.${encodeURIComponent(qDate)}&status=eq.waiting&order=ticket_number.asc&limit=60`
  )) || [];

  const notifiedIds = [];
  for (const t of waiting) {
    if (!t.customer_phone || t.notified_near_at) continue;
    const { ahead, etaMin } = computeTicketAheadAndEta(waiting, t, qCfg);
    if (ahead <= threshold) {
      const unitSing = isRest ? 'grupo' : 'persona';
      const unitPlur = isRest ? 'grupos' : 'personas';
      const aheadTxt = ahead === 0
        ? (isRest ? 'son el próximo grupo en pasar' : 'sos el próximo en pasar')
        : (ahead === 1 ? `queda solo 1 ${unitSing} delante` : `quedan ${ahead} ${unitPlur} delante`);
      const prefLabel = isRest && t.barber_preference && t.barber_preference !== 'Cualquiera'
        ? ` (${t.barber_preference})`
        : '';
      const etaStr = etaMin > 0 ? `, ~${etaMin} min aprox.` : '';
      const bodyText = `¡Vení acercándote a *${tenant.name}*! Tu *Turno #${t.ticket_number}*${prefLabel} ya está muy cerca: ${aheadTxt}${etaStr}.`;
      const sent = await sendWaQueueMessage(env, tenant, t.customer_phone, {
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: bodyText },
          action: {
            buttons: [
              { type: 'reply', reply: { id: `q_way|${t.id}`, title: 'Voy en camino' } },
              { type: 'reply', reply: { id: `q_cancel|${t.id}`, title: 'Ya no puedo ir' } },
            ],
          },
        },
      });
      if (sent.ok) {
        const nowIso = new Date().toISOString();
        await sbReq(env, 'PATCH', `arm_queue_tickets?id=eq.${encodeURIComponent(t.id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`, {
          notified_near_at: nowIso,
          updated_at: nowIso,
        }).catch(() => {});
        notifiedIds.push(t.id);
      }
    }
  }
  return notifiedIds;
}

export async function createQueueTicket(env, tenant, {
  customerName,
  customerPhone = null,
  conversationId = null,
  barberPreference = 'Cualquiera',
  serviceTitle = '',
  source = 'whatsapp',
}) {
  const qDate = getTodayArgentinaDate();
  const qCfg = getQueueConfig(tenant);

  if (customerPhone) {
    const existing = (await sbReq(
      env,
      'GET',
      `arm_queue_tickets?tenant_id=eq.${encodeURIComponent(tenant.id)}&queue_date=eq.${encodeURIComponent(qDate)}&customer_phone=eq.${encodeURIComponent(customerPhone)}&status=in.(waiting,called,in_chair)&order=created_at.desc&limit=1`
    )) || [];
    if (existing[0]) {
      const activeAll = (await sbReq(
        env,
        'GET',
        `arm_queue_tickets?tenant_id=eq.${encodeURIComponent(tenant.id)}&queue_date=eq.${encodeURIComponent(qDate)}&status=in.(waiting,called,in_chair)&order=ticket_number.asc&limit=100`
      )) || [];
      const waitingAll = activeAll.filter((x) => x.status === 'waiting');
      const busyCount = activeAll.filter((x) => x.status === 'called' || x.status === 'in_chair').length;
      const pos = existing[0].status === 'waiting'
        ? computeTicketAheadAndEta(waitingAll, existing[0], qCfg, busyCount)
        : { ahead: 0, etaMin: 0 };
      return { ticket: existing[0], alreadyInQueue: true, ...pos };
    }
  }

  const lastRows = (await sbReq(
    env,
    'GET',
    `arm_queue_tickets?select=ticket_number&tenant_id=eq.${encodeURIComponent(tenant.id)}&queue_date=eq.${encodeURIComponent(qDate)}&order=ticket_number.desc&limit=1`
  )) || [];
  const nextNumber = (Number(lastRows[0]?.ticket_number) || 0) + 1;
  const nowIso = new Date().toISOString();

  const created = await sbReq(env, 'POST', 'arm_queue_tickets', {
    tenant_id: tenant.id,
    queue_date: qDate,
    ticket_number: nextNumber,
    customer_name: String(customerName || 'Cliente').trim().slice(0, 100),
    customer_phone: customerPhone ? String(customerPhone).trim().slice(0, 40) : null,
    conversation_id: conversationId || null,
    barber_preference: String(barberPreference || 'Cualquiera').trim().slice(0, 60) || 'Cualquiera',
    service_title: String(serviceTitle || qCfg.default_service || 'Corte').trim().slice(0, 100),
    status: 'waiting',
    source,
    created_at: nowIso,
    updated_at: nowIso,
  });

  const ticket = Array.isArray(created) ? created[0] : created;
  const activeAll = (await sbReq(
    env,
    'GET',
    `arm_queue_tickets?tenant_id=eq.${encodeURIComponent(tenant.id)}&queue_date=eq.${encodeURIComponent(qDate)}&status=in.(waiting,called,in_chair)&order=ticket_number.asc&limit=100`
  )) || [];
  const waitingAll = activeAll.filter((x) => x.status === 'waiting');
  const busyCount = activeAll.filter((x) => x.status === 'called' || x.status === 'in_chair').length;
  const pos = computeTicketAheadAndEta(waitingAll, ticket, qCfg, busyCount);

  return { ticket, alreadyInQueue: false, ...pos };
}

function getReviewUrl(tenant) {
  return String(
    tenant?.review_config?.google_review_url ||
    tenant?.agent_config?.review_config?.google_review_url ||
    tenant?.google_review_url ||
    ''
  ).trim();
}

async function resolveAuthAndTenant(request, env) {
  const providedKey = String(request.headers.get('x-arm-key') || '').trim();
  const requestedSlug = String(request.headers.get('x-arm-tenant') || '').trim();
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();

  if (!providedKey) return { ok: false, status: 401, error: 'Falta clave de acceso (x-arm-key).' };

  const isAdmin = Boolean(adminKey && timingSafeEqualStr(providedKey, adminKey));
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
    const rows = (await sbReq(env, 'GET', `arm_tenants?panel_key=eq.${encodeURIComponent(providedKey)}&limit=1`)) || [];
    tenant = rows[0] || null;
  }

  if (!tenant) return { ok: false, status: 403, error: 'Clave inválida o negocio no encontrado.' };
  if (!isQueueUiAllowed(tenant)) {
    return { ok: false, status: 403, error: `La Fila Virtual no corresponde al rubro "${tenant.vertical || 'general'}".` };
  }
  return { ok: true, isAdmin, tenant };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const isPublic = url.searchParams.get('public') === '1';

    if (isPublic) {
      const slug = String(url.searchParams.get('slug') || '').trim();
      const token = String(url.searchParams.get('token') || '').trim();
      if (!slug || !token || !isValidSlug(slug)) return json({ ok: false, error: 'Parámetros inválidos.' }, 400);

      const tenants = (await sbReq(env, 'GET', `arm_tenants?slug=eq.${encodeURIComponent(slug)}&limit=1`)) || [];
      const tenant = tenants[0];
      if (!tenant) return json({ ok: false, error: 'Negocio no encontrado.' }, 404);

      const expected = await computeQueueFeedToken(tenant, env);
      if (!timingSafeEqualStr(token, expected)) return json({ ok: false, error: 'Token inválido.' }, 403);

      const qDate = getTodayArgentinaDate();
      const qCfg = getQueueConfig(tenant);
      const tickets = (await sbReq(
        env,
        'GET',
        `arm_queue_tickets?select=id,ticket_number,customer_name,barber_preference,assigned_barber,service_title,status,on_the_way_at,called_at,created_at&tenant_id=eq.${encodeURIComponent(tenant.id)}&queue_date=eq.${encodeURIComponent(qDate)}&status=in.(waiting,called,in_chair)&order=ticket_number.asc&limit=80`
      )) || [];

      // Seguridad v49 (anti-IDOR): nunca exponer UUID internos en el feed público de puerta/TV
      const safeTickets = tickets.map((t) => ({
        ticket_number: t.ticket_number,
        first_name: String(t.customer_name || 'Cliente').split(' ')[0],
        barber_preference: t.barber_preference,
        assigned_barber: t.assigned_barber,
        status: t.status,
        on_the_way: Boolean(t.on_the_way_at),
        called_at: t.called_at,
      }));

      const stats = getTodayQueueStats(tickets, qCfg);
      const defaultMsg = qCfg.profile === 'restaurant_waitlist'
        ? 'Hola, quiero anotarme en la lista de espera para mesa'
        : 'Hola, quiero sacar número para la fila';
      const waQrLink = qCfg.public_wa_number
        ? `https://wa.me/${qCfg.public_wa_number}?text=${encodeURIComponent(defaultMsg)}`
        : '';

      return json({
        ok: true,
        tenant: {
          name: tenant.name,
          slug: tenant.slug,
          profile: qCfg.profile,
          barbers: qCfg.barbers,
          notify_when_ahead: qCfg.notify_when_ahead,
          public_wa_number: qCfg.public_wa_number,
        },
        queue_date: qDate,
        stats,
        tickets: safeTickets,
        wa_qr_link: waQrLink,
      });
    }

    const auth = await resolveAuthAndTenant(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const qDate = getTodayArgentinaDate();
    const qCfg = getQueueConfig(auth.tenant);
    const tickets = (await sbReq(
      env,
      'GET',
      `arm_queue_tickets?tenant_id=eq.${encodeURIComponent(auth.tenant.id)}&queue_date=eq.${encodeURIComponent(qDate)}&order=ticket_number.asc&limit=150`
    )) || [];

    const stats = getTodayQueueStats(tickets, qCfg);
    const tvToken = await computeQueueFeedToken(auth.tenant, env);
    const origin = new URL(request.url).origin;
    const tvUrl = `${origin}/arm-fila-tv?slug=${encodeURIComponent(auth.tenant.slug)}&token=${tvToken}`;
    const doorUrl = `${origin}/arm-fila?slug=${encodeURIComponent(auth.tenant.slug)}&token=${tvToken}`;
    const defaultMsg = qCfg.profile === 'restaurant_waitlist'
      ? 'Hola, quiero anotarme en la lista de espera para mesa'
      : 'Hola, quiero sacar número para la fila';
    const waQrLink = qCfg.public_wa_number
      ? `https://wa.me/${qCfg.public_wa_number}?text=${encodeURIComponent(defaultMsg)}`
      : '';

    return json({
      ok: true,
      tenant: {
        id: auth.tenant.id,
        slug: auth.tenant.slug,
        name: auth.tenant.name,
        vertical: auth.tenant.vertical || 'general',
      },
      queue_date: qDate,
      queue_config: qCfg,
      stats,
      tickets,
      tv_url: tvUrl,
      door_url: doorUrl,
      wa_qr_link: waQrLink,
    });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error cargando fila virtual' }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await resolveAuthAndTenant(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const body = await request.json();
    const { action } = body || {};
    if (!action) return json({ ok: false, error: 'Falta action' }, 400);

    const tenant = auth.tenant;
    const qDate = getTodayArgentinaDate();
    const qCfg = getQueueConfig(tenant);
    const isRest = qCfg.profile === 'restaurant_waitlist';
    const nowIso = new Date().toISOString();

    if (action === 'add_walkin') {
      const name = String(body.customer_name || '').trim();
      if (!name) return json({ ok: false, error: 'Escribí el nombre del cliente.' }, 400);
      const res = await createQueueTicket(env, tenant, {
        customerName: name,
        customerPhone: String(body.customer_phone || '').replace(/\D/g, '') || null,
        barberPreference: String(body.barber_preference || 'Cualquiera').trim() || 'Cualquiera',
        serviceTitle: String(body.service_title || qCfg.default_service || (isRest ? 'Mesa' : 'Corte')).trim(),
        source: 'walkin',
      });
      return json({ ok: true, ...res });
    }

    if (action === 'call_next' || action === 'call_ticket') {
      const barberName = String(body.barber_name || '').trim();
      let target = null;

      if (action === 'call_ticket') {
        const id = String(body.id || '').trim();
        if (!isValidUuid(id)) return json({ ok: false, error: 'ID de turno inválido.' }, 400);
        const rows = (await sbReq(
          env,
          'GET',
          `arm_queue_tickets?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}&limit=1`
        )) || [];
        target = rows[0] || null;
      } else {
        const waiting = (await sbReq(
          env,
          'GET',
          `arm_queue_tickets?tenant_id=eq.${encodeURIComponent(tenant.id)}&queue_date=eq.${encodeURIComponent(qDate)}&status=eq.waiting&order=ticket_number.asc&limit=60`
        )) || [];
        if (barberName && barberName !== 'Todos') {
          target = waiting.find(
            (t) =>
              String(t.barber_preference || 'Cualquiera') === 'Cualquiera' ||
              String(t.barber_preference || '').toLowerCase() === barberName.toLowerCase()
          ) || null;
        } else {
          target = waiting[0] || null;
        }
      }

      if (!target) {
        return json({
          ok: false,
          error: isRest ? 'No hay grupos esperando para ese tamaño/sector.' : 'No hay clientes esperando para esa silla en este momento.',
        }, 404);
      }

      const fallbackSlot = isRest ? 'Mesa disponible' : 'sillón disponible';
      const assigned = (barberName && barberName !== 'Todos')
        ? barberName
        : (target.barber_preference !== 'Cualquiera' ? target.barber_preference : (qCfg.barbers[0] || fallbackSlot));

      const updated = await sbReq(
        env,
        'PATCH',
        `arm_queue_tickets?id=eq.${encodeURIComponent(target.id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`,
        {
          status: 'called',
          assigned_barber: assigned,
          called_at: nowIso,
          updated_at: nowIso,
        }
      );

      let waNotified = false;
      if (target.customer_phone) {
        let msgBody = '';
        if (isRest) {
          const tableDetail = assigned && assigned !== fallbackSlot ? ` (${assigned})` : '';
          msgBody = `🍽️ *¡TU MESA ESTÁ LISTA!* — *Turno #${target.ticket_number}*\nAcercate a la entrada de *${tenant.name}*${tableDetail}. ¡Te guardamos la mesa 10 minutos!`;
        } else {
          const chairTxt = assigned && assigned !== fallbackSlot
            ? `a la silla de *${assigned}*`
            : 'al sillón disponible';
          msgBody = `✂️ *¡ES TU TURNO!* — *Turno #${target.ticket_number}*\nPasá directo ${chairTxt} en *${tenant.name}*. ¡Te aguardamos!`;
        }
        const sent = await sendWaQueueMessage(env, tenant, target.customer_phone, {
          type: 'text',
          text: { body: msgBody },
        });
        waNotified = sent.ok;
      }

      const nearNotified = await notifyUpcomingInQueue(env, tenant, qDate).catch(() => []);

      return json({
        ok: true,
        ticket: updated?.[0] || target,
        wa_notified: waNotified,
        near_notified_count: nearNotified.length,
      });
    }

    if (action === 'complete_ticket') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID inválido.' }, 400);

      const rows = (await sbReq(
        env,
        'GET',
        `arm_queue_tickets?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}&limit=1`
      )) || [];
      const ticket = rows[0];
      if (!ticket) return json({ ok: false, error: 'Turno no encontrado.' }, 404);

      let reviewSent = false;
      let reviewReason = null;
      if (qCfg.auto_review_on_complete && ticket.customer_phone && !ticket.review_sent_at) {
        const revRes = await sendAutoReviewGate(env, tenant, {
          customerPhone: ticket.customer_phone,
          conversationId: ticket.conversation_id || null,
          serviceTitle: ticket.service_title || '',
          contextType: isRest ? 'restaurant_table' : 'barber',
        }).catch(() => ({ sent: false, reason: 'error' }));
        reviewSent = Boolean(revRes.sent);
        reviewReason = revRes.reason || null;
      }

      await sbReq(env, 'PATCH', `arm_queue_tickets?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`, {
        status: 'completed',
        completed_at: nowIso,
        ...(reviewSent ? { review_sent_at: nowIso } : {}),
        updated_at: nowIso,
      });

      return json({ ok: true, review_sent: reviewSent, review_reason: reviewReason });
    }

    if (action === 'no_show_ticket' || action === 'cancel_ticket') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID inválido.' }, 400);

      const rows = (await sbReq(
        env,
        'GET',
        `arm_queue_tickets?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}&limit=1`
      )) || [];
      const ticket = rows[0];
      if (!ticket) return json({ ok: false, error: 'Turno no encontrado.' }, 404);

      const nextStatus = action === 'no_show_ticket' ? 'no_show' : 'cancelled';
      await sbReq(env, 'PATCH', `arm_queue_tickets?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`, {
        status: nextStatus,
        updated_at: nowIso,
      });

      if (action === 'no_show_ticket' && ticket.customer_phone) {
        const retryPhrase = isRest ? '"anotarme para mesa"' : '"anotame en la fila"';
        await sendWaQueueMessage(env, tenant, ticket.customer_phone, {
          type: 'text',
          text: {
            body: `Tu *Turno #${ticket.ticket_number}* en *${tenant.name}* pasó porque no estabas en el local. Si llegás más tarde, escribinos *${retryPhrase}* y te damos un lugar nuevo.`,
          },
        }).catch(() => {});
      }

      const nearNotified = await notifyUpcomingInQueue(env, tenant, qDate).catch(() => []);
      return json({ ok: true, near_notified_count: nearNotified.length });
    }

    if (action === 'save_queue_config') {
      const enabled = body.enabled !== false;
      const profile = body.profile === 'restaurant_waitlist' ? 'restaurant_waitlist' : 'barber';
      const barbers = Array.isArray(body.barbers)
        ? body.barbers.map((b) => String(b || '').trim()).filter(Boolean).slice(0, 10)
        : String(body.barbers_text || '')
            .split(',')
            .map((b) => b.trim())
            .filter(Boolean)
            .slice(0, 10);

      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const nextCfg = {
        ...prevCfg,
        queue_mode: enabled,
        ...(body.barbers_text !== undefined ? { resources: barbers } : {}),
        modules_enabled: {
          ...(prevCfg.modules_enabled || {}),
          virtual_queue: enabled,
        },
        virtual_queue: {
          ...(prevCfg.virtual_queue || {}),
          profile,
          avg_service_min: Math.min(120, Math.max(5, Number(body.avg_service_min) || (profile === 'restaurant_waitlist' ? 12 : 25))),
          notify_when_ahead: Math.min(5, Math.max(1, Number(body.notify_when_ahead) || 2)),
          auto_review_on_complete: body.auto_review_on_complete !== false,
          public_wa_number: String(body.public_wa_number || '').replace(/\D/g, ''),
          default_service: String(body.default_service || (profile === 'restaurant_waitlist' ? 'Mesa' : 'Corte')).trim().slice(0, 80),
        },
      };

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: nextCfg,
        updated_at: nowIso,
      });

      return json({ ok: true, queue_config: getQueueConfig({ ...tenant, agent_config: nextCfg }) });
    }

    if (action === 'reset_today_queue') {
      await sbReq(
        env,
        'PATCH',
        `arm_queue_tickets?tenant_id=eq.${encodeURIComponent(tenant.id)}&queue_date=eq.${encodeURIComponent(qDate)}&status=in.(waiting,called,in_chair)`,
        { status: 'cancelled', updated_at: nowIso }
      );
      return json({ ok: true });
    }

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error en queue API' }, 500);
  }
}
