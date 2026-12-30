import { timingSafeEqualStr } from './security.js';
// Motor Unificado de Reseñas Automáticas con Filtro de 2 Botones + Cooldown Anti-Spam (/api/arm/review-gate) — v48
// - Cero migración SQL: guarda configuración en arm_tenants.agent_config.auto_review
// - Candados integrados:
//   1) Filtro obligatorio de 2 botones ("Excelente" / "Se puede mejorar"): el link de Google solo se entrega si marca Excelente.
//   2) Cooldown anti-spam por cliente (60 días por defecto): evita molestar a clientes frecuentes.
//   3) Bloqueo automático ante alertas rojas, reclamos o servicios clínicos sensibles (urgencias/cirugías).
//   4) Default inteligente por rubro: encendido en barberías/estéticas/gastronomía/técnicos; apagado por defecto en salud/veterinaria clínica.

const GRAPH_API_VERSION = 'v22.0';
const CLINICAL_VERTICAL_RE = /veterin|odont|dent|clinic|medic|consultor|salud|kinesi|psico/i;
const SENSITIVE_SERVICE_RE = /urgenc|guardia|cirug|internac|eutanas|fallec|emergenc|duelo|biopsia|oncolog/i;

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

async function sbReq(env, method, path, body = null) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) throw new Error('Faltan credenciales de Supabase en Cloudflare.');
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
    headers.Prefer = 'return=representation';
  }
  const res = await fetchWithTimeout(`${baseUrl}/rest/v1/${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const txt = await res.text();
  if (!res.ok) throw new Error(`Supabase ${method} ${res.status}: ${txt.slice(0, 200)}`);
  return txt ? JSON.parse(txt) : [];
}

async function sbSafeGet(env, path) {
  try {
    const res = await sbReq(env, 'GET', path);
    return Array.isArray(res) ? res : [];
  } catch {
    return [];
  }
}

export function getTenantGoogleReviewUrl(tenant) {
  const cfg = tenant?.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  return String(
    tenant?.review_config?.google_review_url ||
    cfg.review_config?.google_review_url ||
    cfg.reviews?.google_review_url ||
    tenant?.google_review_url ||
    ''
  ).trim();
}

export function isClinicalTenant(tenant) {
  const full = `${tenant?.vertical || ''} ${tenant?.name || ''} ${tenant?.slug || ''}`.toLowerCase();
  // Si es solo peluquería canina pura (sin clínica/veterinaria), no es clínico
  if (/peluquer[ií]a\s+canina|ba[ñn]o\s+y\s+corte/i.test(full) && !/veterin|clinic|salud/.test(full)) {
    return false;
  }
  return CLINICAL_VERTICAL_RE.test(full);
}

export function getAutoReviewPolicy(tenant) {
  const cfg = tenant?.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  const ar = cfg.auto_review && typeof cfg.auto_review === 'object' ? cfg.auto_review : {};
  const clinical = isClinicalTenant(tenant);
  // Si no fue configurado explícitamente: apagado por defecto en rubros clínicos/vet, encendido en el resto
  const defaultEnabled = !clinical;
  const enabled = typeof ar.enabled === 'boolean' ? ar.enabled : defaultEnabled;
  const cooldownDays = Math.min(365, Math.max(1, Math.round(Number(ar.cooldown_days) || 60)));
  const deliveryDelayMin = Math.min(240, Math.max(5, Math.round(Number(ar.delivery_delay_min) || 30)));

  return {
    enabled,
    default_enabled: defaultEnabled,
    is_clinical: clinical,
    cooldown_days: cooldownDays,
    delivery_delay_min: deliveryDelayMin,
    has_review_url: Boolean(getTenantGoogleReviewUrl(tenant)),
  };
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

export async function sendWaInteractiveMessage(env, tenant, toPhone, interactivePayload) {
  const phoneNumberId = String(tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID || '').trim();
  const accessToken = String(tenant.wa_access_token || env.WA_ACCESS_TOKEN || '').trim();
  const candidates = buildArCandidates(toPhone);
  if (!phoneNumberId || !accessToken || candidates.length === 0) {
    return { ok: false, error: 'missing_credentials_or_phone' };
  }

  for (const cand of candidates) {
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
            to: cand,
            type: 'interactive',
            interactive: interactivePayload,
          }),
        },
        6000
      );
      const txt = await res.text();
      if (res.ok) return { ok: true, resolvedTo: cand };
      if (!(res.status === 400 && txt.includes('131030'))) {
        return { ok: false, status: res.status, error: txt.slice(0, 180) };
      }
    } catch (err) {
      return { ok: false, error: err?.name === 'AbortError' ? 'timeout' : err?.message };
    }
  }
  return { ok: false, error: 'all_candidates_failed' };
}

function buildContextualReviewPrompt(tenant, contextType = 'general') {
  const name = tenant?.name || 'nuestro local';
  if (contextType === 'barber') {
    return `¡Gracias por pasar por *${name}*! ¿Cómo te quedó el corte y la atención de hoy?`;
  }
  if (contextType === 'restaurant_table' || contextType === 'restaurant_delivery') {
    return `¡Gracias por elegir *${name}*! ¿Cómo estuvo tu pedido hoy?`;
  }
  if (contextType === 'appointment') {
    return `¡Gracias por visitarnos en *${name}*! ¿Cómo te fue con tu turno y la atención?`;
  }
  return `¡Gracias por elegir *${name}*! ¿Cómo te resultó la atención hoy?`;
}

export async function canSendAutoReview(env, tenant, {
  customerPhone = '',
  conversationId = null,
  serviceTitle = '',
  forceManual = false,
} = {}) {
  const revUrl = getTenantGoogleReviewUrl(tenant);
  if (!revUrl) return { ok: false, reason: 'missing_review_url' };

  const cleanPhone = String(customerPhone || '').replace(/\D/g, '');
  if (!cleanPhone) return { ok: false, reason: 'missing_phone' };

  const policy = getAutoReviewPolicy(tenant);
  if (!forceManual && !policy.enabled) {
    return { ok: false, reason: 'auto_review_disabled' };
  }

  // Candado 1: nunca disparar automático en servicios médicos/veterinarios sensibles
  if (!forceManual && serviceTitle && SENSITIVE_SERVICE_RE.test(serviceTitle)) {
    return { ok: false, reason: 'sensitive_service_blocked' };
  }

  const tid = encodeURIComponent(tenant.id);

  // Candado 2: buscar contacto / conversaciones recientes para chequear reclamos y cooldown
  let targetConvIds = [];
  if (conversationId) targetConvIds.push(conversationId);

  const phoneVariants = buildArCandidates(cleanPhone);
  let recentConvs = [];
  for (const pv of phoneVariants.slice(0, 2)) {
    const contacts = await sbSafeGet(
      env,
      `arm_contacts?select=id&tenant_id=eq.${tid}&external_id=eq.${encodeURIComponent(pv)}&limit=1`
    );
    if (contacts[0]?.id) {
      recentConvs = await sbSafeGet(
        env,
        `arm_conversations?select=id,collected_slots,updated_at&tenant_id=eq.${tid}&contact_id=eq.${encodeURIComponent(contacts[0].id)}&order=updated_at.desc&limit=5`
      );
      recentConvs.forEach((c) => { if (c.id && !targetConvIds.includes(c.id)) targetConvIds.push(c.id); });
      break;
    }
  }

  // Bloqueo ante alerta roja o reclamo abierto en los últimos 7 días
  if (!forceManual && targetConvIds.length > 0) {
    const since7d = new Date(Date.now() - 7 * 86400000).toISOString();
    const convIn = targetConvIds.slice(0, 4).map((id) => encodeURIComponent(id)).join(',');
    const handoffs = await sbSafeGet(
      env,
      `arm_handoff_events?select=id,priority,reason&tenant_id=eq.${tid}&conversation_id=in.(${convIn})&created_at=gte.${encodeURIComponent(since7d)}&limit=10`
    );
    const hasProblem = handoffs.some(
      (h) => String(h.priority || '').toLowerCase() === 'rojo' || /reclamo|queja|feedback_mejora|enojo/i.test(String(h.reason || ''))
    );
    if (hasProblem) {
      return { ok: false, reason: 'recent_complaint_blocked' };
    }
  }

  // Candado 3: Cooldown anti-spam por cliente (default 60 días)
  if (!forceManual) {
    const cutoffMs = Date.now() - policy.cooldown_days * 86400000;

    // 3a) Revisar review_requested_at en conversaciones recientes de este cliente
    for (const c of recentConvs) {
      const lastIso = c?.collected_slots?.review_requested_at;
      if (lastIso) {
        const ms = new Date(lastIso).getTime();
        if (Number.isFinite(ms) && ms >= cutoffMs) {
          return { ok: false, reason: `cooldown_${policy.cooldown_days}d` };
        }
      }
    }

    // 3b) Revisar review_sent_at en arm_queue_tickets para este teléfono
    const cutoffIso = new Date(cutoffMs).toISOString();
    for (const pv of phoneVariants.slice(0, 2)) {
      const qSent = await sbSafeGet(
        env,
        `arm_queue_tickets?select=id,review_sent_at&tenant_id=eq.${tid}&customer_phone=eq.${encodeURIComponent(pv)}&review_sent_at=gte.${encodeURIComponent(cutoffIso)}&limit=1`
      );
      if (qSent[0]?.id) {
        return { ok: false, reason: `cooldown_${policy.cooldown_days}d` };
      }
    }
  }

  return {
    ok: true,
    policy,
    latestConv: recentConvs[0] || (conversationId ? { id: conversationId, collected_slots: {} } : null),
  };
}

export async function sendAutoReviewGate(env, tenant, {
  customerPhone = '',
  conversationId = null,
  serviceTitle = '',
  contextType = 'general',
  forceManual = false,
} = {}) {
  const check = await canSendAutoReview(env, tenant, {
    customerPhone,
    conversationId,
    serviceTitle,
    forceManual,
  });
  if (!check.ok) {
    return { ok: true, sent: false, reason: check.reason };
  }

  const interactive = {
    type: 'button',
    body: { text: buildContextualReviewPrompt(tenant, contextType) },
    action: {
      buttons: [
        { type: 'reply', reply: { id: 'rev_good|1', title: 'Excelente' } },
        { type: 'reply', reply: { id: 'rev_bad|1', title: 'Se puede mejorar' } },
      ],
    },
  };

  const sent = await sendWaInteractiveMessage(env, tenant, customerPhone, interactive);
  if (!sent.ok) {
    return { ok: false, sent: false, error: sent.error || 'wa_send_failed' };
  }

  // Registrar marca de cooldown en la conversación más reciente del cliente (0 SQL nuevo)
  const nowIso = new Date().toISOString();
  const convIdToMark = check.latestConv?.id || conversationId;
  if (convIdToMark) {
    const prevSlots = check.latestConv?.collected_slots && typeof check.latestConv.collected_slots === 'object'
      ? check.latestConv.collected_slots
      : {};
    await sbReq(env, 'PATCH', `arm_conversations?id=eq.${encodeURIComponent(convIdToMark)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`, {
      collected_slots: { ...prevSlots, review_requested_at: nowIso },
      updated_at: nowIso,
    }).catch(() => {});
  }

  return { ok: true, sent: true, resolvedTo: sent.resolvedTo };
}

async function resolvePanelAuth(request, env) {
  const providedKey = String(request.headers.get('x-arm-key') || '').trim();
  const requestedSlug = String(request.headers.get('x-arm-tenant') || '').trim();
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();
  if (!providedKey) return { ok: false, status: 401, error: 'Falta clave de acceso.' };

  const isAdmin = Boolean(adminKey && timingSafeEqualStr(providedKey, adminKey));
  let tenant = null;

  if (isAdmin) {
    if (requestedSlug) {
      const rows = await sbSafeGet(env, `arm_tenants?select=*&slug=eq.${encodeURIComponent(requestedSlug)}&limit=1`);
      tenant = rows[0] || null;
    }
    if (!tenant) {
      const rows = await sbSafeGet(env, 'arm_tenants?select=*&is_active=eq.true&order=updated_at.desc&limit=1');
      tenant = rows[0] || null;
    }
  } else {
    const rows = await sbSafeGet(env, `arm_tenants?select=*&panel_key=eq.${encodeURIComponent(providedKey)}&limit=1`);
    tenant = rows[0] || null;
  }

  if (!tenant) return { ok: false, status: 403, error: 'Clave inválida o negocio no encontrado.' };
  return { ok: true, isAdmin, tenant };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await resolvePanelAuth(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
    return json({
      ok: true,
      auto_review: getAutoReviewPolicy(auth.tenant),
    });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error leyendo política de reseñas' }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await resolvePanelAuth(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const body = await request.json();
    const tenant = auth.tenant;
    const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
    const nowIso = new Date().toISOString();

    const nextAuto = {
      ...(prevCfg.auto_review || {}),
      enabled: Boolean(body.enabled),
      cooldown_days: Math.min(365, Math.max(1, Math.round(Number(body.cooldown_days) || 60))),
      delivery_delay_min: Math.min(240, Math.max(5, Math.round(Number(body.delivery_delay_min) || 30))),
      updated_at: nowIso,
    };

    const nextCfg = {
      ...prevCfg,
      auto_review: nextAuto,
      // Sincronizar también virtual_queue.auto_review_on_complete para coherencia total
      virtual_queue: {
        ...(prevCfg.virtual_queue || {}),
        auto_review_on_complete: nextAuto.enabled,
      },
    };

    await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
      agent_config: nextCfg,
      updated_at: nowIso,
    });

    return json({
      ok: true,
      auto_review: getAutoReviewPolicy({ ...tenant, agent_config: nextCfg }),
    });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error guardando política de reseñas' }, 500);
  }
}
