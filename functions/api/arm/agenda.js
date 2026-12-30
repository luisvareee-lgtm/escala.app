import { timingSafeEqualStr, isValidUuid } from './security.js';
// API del Módulo Aislado de Agenda (/arm-agenda) — v22
// Aislamiento estricto por rubro: SOLO habilitado para tenants con modules.appointments === true
// (rubros: veterinaria, estetica, servicios). Bloquea 403 en gastronomia, corralon o bazar.
// v22: Suma campos de ficha de mascota (peso, tamaño, bozal, primera vez, aviso de peso atípico)
//      y acción confirm_from_inbox para cerrar derivaciones tipo "confirmar_turno" en 1 toque.

import { inferPetSize, checkWeightSanity, parseVetIntakeFromText } from './vet_intake.js';
import { computeCalendarFeedToken, pushCalendarWebhook } from './calendar-feed.js';
import { sendAutoReviewGate } from './review-gate.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key, x-arm-tenant',
};

const ALLOWED_VERTICALS = new Set(['veterinaria', 'estetica', 'servicios', 'salud', 'odontologia', 'alquileres', 'eventos']);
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
      throw new Error('Falta crear la tabla arm_appointments en Supabase. Ejecutá supabase/006_arm_appointments.sql y 007_arm_vet_intake.sql en el SQL Editor.');
    }
    throw new Error(`Supabase ${method} ${res.status}: ${text.slice(0, 260)}`);
  }
  return text ? JSON.parse(text) : null;
}

const NON_AGENDA_RE = /gastron|pizz|rotis|empanad|restaur|corral|ferret|bazar|hogar|mayorist/i;
const AGENDA_HINT_RE = /veterin|peluq|canin|mascota|pet|odont|dent|clinic|medic|consultor|salud|estet|depil|spa|cancha|futbol|padel|peloter|salon|alquiler|event|catering|music|show|servic|tecnic|taller|plomer|electr|aire|reparac/i;

function isAppointmentsEnabledForTenant(tenant) {
  if (!tenant) return false;
  const vertical = String(tenant.vertical || '').toLowerCase().trim();
  const nameAndSlug = `${tenant.name || ''} ${tenant.slug || ''}`;
  const mods = tenant.modules && typeof tenant.modules === 'object' ? tenant.modules : {};
  if (NON_AGENDA_RE.test(vertical) || mods.kitchen_kds === true) return false;
  if (ALLOWED_VERTICALS.has(vertical)) return true;
  if (AGENDA_HINT_RE.test(vertical) || AGENDA_HINT_RE.test(nameAndSlug)) return true;
  if (mods.appointments === true) return true;
  return tenant.agent_config?.modules_enabled?.appointments === true;
}

async function resolveAuthAndTenant(request, env) {
  const providedKey = String(request.headers.get('x-arm-key') || '').trim();
  const requestedSlug = String(request.headers.get('x-arm-tenant') || '').trim();
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();

  if (!providedKey) {
    return { ok: false, status: 401, error: 'Falta clave de acceso (x-arm-key).' };
  }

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


const HOLD_TTL_MINUTES = 10;

async function expireStalePendingHolds(env, tenantId) {
  try {
    const cutoffIso = new Date(Date.now() - HOLD_TTL_MINUTES * 60000).toISOString();
    await sbReq(
      env,
      'PATCH',
      `arm_appointments?tenant_id=eq.${encodeURIComponent(tenantId)}&status=eq.pending&source=eq.whatsapp&created_at=lt.${encodeURIComponent(cutoffIso)}`,
      { status: 'cancelled', updated_at: new Date().toISOString() },
      { Prefer: 'return=minimal' }
    );
  } catch {}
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

function buildRowWithVetFields(tenant, body, startMs, durationMin, nowIso) {
  const isVet = /veterin|peluq|canin|mascota|pet/i.test(`${tenant.vertical || ''} ${tenant.name || ''} ${tenant.slug || ''}`);
  const rawWeight = body.pet_weight_kg !== undefined && body.pet_weight_kg !== '' && body.pet_weight_kg !== null
    ? Number(String(body.pet_weight_kg).replace(',', '.'))
    : null;
  const weightKg = Number.isFinite(rawWeight) && rawWeight > 0 ? rawWeight : null;
  const petBreed = String(body.pet_breed || '').trim().slice(0, 80) || null;
  const petSize = body.pet_size || inferPetSize(weightKg);

  const row = {
    tenant_id: tenant.id,
    customer_name: String(body.customer_name || '').trim().slice(0, 120),
    customer_phone: String(body.customer_phone || '').trim().slice(0, 40) || null,
    service_title: String(body.service_title || '').trim().slice(0, 140),
    professional_name: String(body.professional_name || '').trim().slice(0, 80) || null,
    starts_at: new Date(startMs).toISOString(),
    duration_min: durationMin,
    status: VALID_STATUSES.includes(body.status) ? body.status : 'confirmed',
    source: ['panel', 'whatsapp', 'demo'].includes(body.source) ? body.source : 'panel',
    notes: String(body.notes || '').trim().slice(0, 400) || null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  if (isVet) {
    row.pet_name = String(body.pet_name || '').trim().slice(0, 80) || null;
    row.pet_breed = petBreed;
    row.pet_weight_kg = weightKg;
    row.pet_size = petSize || null;
    row.needs_muzzle = typeof body.needs_muzzle === 'boolean' ? body.needs_muzzle : null;
    row.is_first_visit = typeof body.is_first_visit === 'boolean' ? body.is_first_visit : null;
    row.special_notes = String(body.special_notes || '').trim().slice(0, 300) || null;
    if (body.conversation_id) row.conversation_id = String(body.conversation_id).trim();
  }

  const sanity = isVet ? checkWeightSanity(petBreed || body.service_title, weightKg) : { ok: true, warning: '' };
  return { row, weightWarning: sanity.warning || '' };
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

    await expireStalePendingHolds(env, auth.tenant.id);
    const appointments = (await sbReq(env, 'GET', path)) || [];
    const stats = { total: appointments.length, pending: 0, confirmed: 0, completed: 0, cancelled: 0, no_show: 0 };
    for (const ap of appointments) {
      if (stats[ap.status] !== undefined) stats[ap.status]++;
    }

    const calToken = await computeCalendarFeedToken(auth.tenant, env);
    const origin = new URL(request.url).origin;
    const calendarFeedUrl = `${origin}/api/arm/calendar-feed?slug=${encodeURIComponent(auth.tenant.slug)}&token=${calToken}`;
    const rawRes = Array.isArray(auth.tenant.agent_config?.resources) ? auth.tenant.agent_config.resources : [];
    const resources = rawRes.map((r) => (typeof r === 'string' ? r.trim() : String(r?.name || '').trim())).filter(Boolean);

    return json({
      ok: true,
      tenant: {
        id: auth.tenant.id,
        slug: auth.tenant.slug,
        name: auth.tenant.name,
        vertical: auth.tenant.vertical || 'general',
        modules: auth.tenant.modules || {},
        resources,
        calendar_feed_url: calendarFeedUrl,
        whatsapp_flow: auth.tenant.agent_config?.whatsapp_flow || null,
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

    // 1. Crear turno / visita (o confirmar desde Inbox) con validación anti-solapamiento
    if (action === 'create_appointment' || action === 'confirm_from_inbox') {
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

      // Si viene texto de conversación, completar campos faltantes de intake vet
      const parsedIntake = body.raw_text ? parseVetIntakeFromText(body.raw_text) : {};
      const mergedBody = {
        ...parsedIntake,
        ...body,
        source: action === 'confirm_from_inbox' ? 'whatsapp' : (body.source || 'panel'),
        status: 'confirmed',
      };

      const nowIso = new Date().toISOString();
      const { row, weightWarning } = buildRowWithVetFields(auth.tenant, mergedBody, startMs, durationMin, nowIso);
      const created = await sbReq(env, 'POST', 'arm_appointments', row);
      const savedAp = created?.[0] || row;
      await pushCalendarWebhook(auth.tenant, 'created', savedAp).catch(() => {});

      return json({
        ok: true,
        appointment: savedAp,
        weight_warning: weightWarning,
      });
    }

    // 2. Actualizar estado o reprogramar
    if (action === 'update_appointment') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de turno inválido.' }, 400);

      const patch = { updated_at: new Date().toISOString() };
      if (body.status !== undefined) {
        if (!VALID_STATUSES.includes(body.status)) return json({ ok: false, error: 'Estado inválido.' }, 400);
        patch.status = body.status;
      }
      if (body.starts_at !== undefined) {
        const ms = new Date(body.starts_at).getTime();
        if (!Number.isFinite(ms)) return json({ ok: false, error: 'Fecha inválida.' }, 400);
        patch.starts_at = new Date(ms).toISOString();
      }
      if (body.notes !== undefined) patch.notes = String(body.notes || '').trim().slice(0, 400);
      if (typeof body.needs_muzzle === 'boolean') patch.needs_muzzle = body.needs_muzzle;
      if (body.special_notes !== undefined) patch.special_notes = String(body.special_notes || '').trim().slice(0, 300);
      if (body.mark_reminded === true) patch.reminder_sent_at = new Date().toISOString();

      const updated = await sbReq(
        env,
        'PATCH',
        `arm_appointments?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(auth.tenant.id)}`,
        patch
      );
      const savedAp = updated?.[0] || null;

      let reviewResult = { sent: false, reason: null };
      if (body.status === 'completed' && savedAp?.customer_phone) {
        reviewResult = await sendAutoReviewGate(env, auth.tenant, {
          customerPhone: savedAp.customer_phone,
          conversationId: savedAp.conversation_id || null,
          serviceTitle: savedAp.service_title || '',
          contextType: 'appointment',
        }).catch(() => ({ sent: false, reason: 'error' }));
      }

      return json({
        ok: true,
        appointment: savedAp,
        review_sent: Boolean(reviewResult.sent),
        review_reason: reviewResult.reason || null,
      });
    }

    // 3. Eliminar turno
    if (action === 'delete_appointment') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de turno inválido.' }, 400);
      await sbReq(
        env,
        'DELETE',
        `arm_appointments?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(auth.tenant.id)}`
      );
      return json({ ok: true });
    }

    // 4. Guardar configuración de WhatsApp Flow directo en el tenant activo (sin SQL ni adivinar slug)
    if (action === 'save_flow_config') {
      const flowId = String(body.flow_id || '').trim();
      const mode = body.mode === 'draft' ? 'draft' : 'published';
      const screen = String(body.screen || '').trim().slice(0, 60);
      const flowCta = String(body.flow_cta || 'Completar datos').trim().slice(0, 20);

      const prevCfg = auth.tenant.agent_config && typeof auth.tenant.agent_config === 'object'
        ? auth.tenant.agent_config
        : {};
      const nextCfg = {
        ...prevCfg,
        whatsapp_flow: flowId
          ? {
              ...(prevCfg.whatsapp_flow || {}),
              flow_id: flowId,
              mode,
              screen: screen || prevCfg.whatsapp_flow?.screen || 'VET_INTAKE',
              flow_cta: flowCta || 'Completar datos',
            }
          : null,
      };

      await sbReq(
        env,
        'PATCH',
        `arm_tenants?id=eq.${encodeURIComponent(auth.tenant.id)}`,
        { agent_config: nextCfg, updated_at: new Date().toISOString() }
      );

      return json({
        ok: true,
        tenant_slug: auth.tenant.slug,
        whatsapp_flow: nextCfg.whatsapp_flow,
      });
    }

    // 5. Probar envío directo del WhatsApp Flow y devolver el error exacto de Meta en pantalla (v33)
    if (action === 'test_flow') {
      const toPhone = String(body.to_phone || '').replace(/\D/g, '').trim();
      if (toPhone.length < 8) {
        return json({ ok: false, error: 'Ingresá un número de WhatsApp válido (ej: 5491126050224) para probar el Flow.' }, 400);
      }

      const flowId = String(body.flow_id || auth.tenant.agent_config?.whatsapp_flow?.flow_id || '').trim();
      const mode = (body.mode || auth.tenant.agent_config?.whatsapp_flow?.mode) === 'draft' ? 'draft' : 'published';
      const screen = String(body.screen || auth.tenant.agent_config?.whatsapp_flow?.screen || 'VET_INTAKE').trim();
      const flowCta = String(body.flow_cta || auth.tenant.agent_config?.whatsapp_flow?.flow_cta || 'Completar datos').trim().slice(0, 20);

      if (!flowId) {
        return json({ ok: false, error: 'Falta el Flow ID numérico para probar.' }, 400);
      }

      const phoneNumberId = String(auth.tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID || '').trim();
      const accessToken = String(auth.tenant.wa_access_token || env.WA_ACCESS_TOKEN || '').trim();
      if (!phoneNumberId || !accessToken) {
        return json({
          ok: false,
          error: 'Faltan wa_phone_number_id o WA_ACCESS_TOKEN en el tenant/Cloudflare para enviar la prueba.',
        }, 400);
      }

      const candidates = [toPhone];
      if (toPhone.startsWith('549')) {
        candidates.push('54' + toPhone.slice(3));
        if (toPhone.startsWith('54911') && toPhone.length === 13) candidates.push('541115' + toPhone.slice(5));
      } else if (toPhone.startsWith('541115') && toPhone.length === 14) {
        candidates.push('54911' + toPhone.slice(6), '5411' + toPhone.slice(6));
      } else if (toPhone.startsWith('54')) {
        candidates.push('549' + toPhone.slice(2));
        if (toPhone.startsWith('5411') && toPhone.length === 12) candidates.push('541115' + toPhone.slice(4));
      }

      const buildFlowPayload = (toCandidate, includeScreen) => ({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toCandidate,
        type: 'interactive',
        interactive: {
          type: 'flow',
          header: { type: 'text', text: 'Prueba de formulario' },
          body: { text: `Prueba directa de WhatsApp Flow desde ${auth.tenant.name || auth.tenant.slug}.` },
          footer: { text: `Modo: ${mode}` },
          action: {
            name: 'flow',
            parameters: {
              flow_message_version: '3',
              flow_token: `arm_test_${Date.now()}`,
              flow_id: flowId,
              flow_cta: flowCta,
              flow_action: 'navigate',
              ...(includeScreen && screen ? { flow_action_payload: { screen } } : {}),
              ...(mode === 'draft' ? { mode: 'draft' } : {}),
            },
          },
        },
      });

      let lastStatus = 0;
      let lastParsed = null;
      let lastRaw = '';

      for (const candidate of [...new Set(candidates)]) {
        const res = await fetchWithTimeout(
          `https://graph.facebook.com/v22.0/${phoneNumberId}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(buildFlowPayload(candidate, true)),
          },
          7000
        );
        lastStatus = res.status;
        lastRaw = await res.text();
        try { lastParsed = JSON.parse(lastRaw); } catch { lastParsed = null; }

        if (res.ok) {
          return json({
            ok: true,
            sent_to: candidate,
            phone_number_id: phoneNumberId,
            message_id: lastParsed?.messages?.[0]?.id || null,
            note: `Meta aceptó el Flow (${flowId} · ${mode}) y lo envió a ${candidate}.`,
          });
        }

        // Si el error es 131030 (formato de número AR), probar siguiente candidato
        if (res.status === 400 && lastRaw.includes('131030')) {
          continue;
        }
        break;
      }

      const metaErr = lastParsed?.error || {};
      return json({
        ok: false,
        meta_status: lastStatus,
        meta_code: metaErr.code || null,
        meta_subcode: metaErr.error_subcode || null,
        meta_details: metaErr.error_data?.details || null,
        phone_number_id: phoneNumberId,
        error: `Meta rechazó el Flow (HTTP ${lastStatus}${metaErr.code ? ` · código ${metaErr.code}` : ''}): ${metaErr.message || lastRaw.slice(0, 260)}${metaErr.error_data?.details ? ` — Detalle: ${metaErr.error_data.details}` : ''}`,
      }, 200);
    }

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error en agenda API' }, 500);
  }
}
