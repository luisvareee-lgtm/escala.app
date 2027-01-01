// Motor de Automatizaciones Fase 2 (/api/arm/cron-automations) — v53.6 (Vocabulario Adaptativo por Rubro + Seguridad)
// Ejecuta secuencialmente (una llamada a la vez):
// 1) Vencimiento de pre-reservas pending > 10 min
// 2) Recordatorios automáticos 24h y 2h antes adaptados por rubro (cita / visita / reserva / turno)
// 3) Seguimiento automático consultivo a leads que consultaron y no agendaron (4h–22h, 100% gratis dentro de la ventana de 24h de Meta)
// 4) Detección / disparo de reactivación de clientes antiguos según ciclo del rubro

import {
  NON_AGENDA_RE,
  AGENDA_HINT_RE,
  detectServiceSubvertical,
  resolveServiceMode,
  isInmoTenant,
  isLegalTenant,
} from './service_profiles.js';
import { timingSafeEqualStr, isValidSlug } from './security.js';

const GRAPH_API_VERSION = 'v22.0';
const AR_OFFSET_MS = -3 * 60 * 60 * 1000;
const DAY_SHORT_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const APPOINTMENT_VERTICALS = new Set([
  'veterinaria', 'estetica', 'servicios', 'salud', 'odontologia', 'alquileres', 'eventos',
  'inmobiliaria', 'inmobiliarias', 'real_estate', 'desarrolladora', 'propiedades',
  'estudio_juridico', 'juridico', 'abogados', 'legal',
  'eskalapp_promotor', 'promotor',
]);

function isPromotorTenant(tenant) {
  if (!tenant) return false;
  const v = String(tenant.vertical || '').toLowerCase().trim();
  const full = `${v} ${tenant.name || ''} ${tenant.slug || ''}`.toLowerCase();
  return v === 'eskalapp_promotor' || /eskalapp[_\s-]*(promot|showroom|ventas)|promotor[_\s-]*eskalapp/.test(full);
}
const REACTIVATION_DAYS_BY_SUB = {
  salud: 180,
  estetica: 30,
  veterinaria: 45,
  tecnicos: 365,
  alquileres: 45,
  eventos: 330,
  inmobiliaria: 60,
  juridico: 120,
  general: 90,
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key, x-arm-cron-key, x-arm-tenant',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};

function getCronBookingVocab(tenant, mode = 'in_shop') {
  if (mode === 'on_site') {
    return {
      sub: 'tecnicos',
      noun: 'visita',
      poss: 'tu visita',
      fallbackService: 'Visita técnica',
    };
  }
  if (isPromotorTenant(tenant)) {
    return {
      sub: 'promotor',
      noun: 'demo',
      poss: 'tu entrevista de demo',
      fallbackService: 'Entrevista de Demo EskalApp',
    };
  }
  if (isInmoTenant(tenant)) {
    return {
      sub: 'inmobiliaria',
      noun: 'cita',
      poss: 'tu cita',
      fallbackService: 'Cita inmobiliaria',
    };
  }
  if (isLegalTenant(tenant)) {
    return {
      sub: 'juridico',
      noun: 'cita',
      poss: 'tu cita',
      fallbackService: 'Entrevista jurídica',
    };
  }
  const sub = detectServiceSubvertical(tenant);
  if (sub === 'alquileres' || sub === 'eventos') {
    return {
      sub,
      noun: 'reserva',
      poss: 'tu reserva',
      fallbackService: 'Reserva',
    };
  }
  return {
    sub,
    noun: 'turno',
    poss: 'tu turno',
    fallbackService: 'Turno',
  };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  });
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatArDateTime(isoStr) {
  const ms = new Date(isoStr).getTime();
  if (!Number.isFinite(ms)) return isoStr;
  const shifted = new Date(ms + AR_OFFSET_MS);
  return `${DAY_SHORT_ES[shifted.getUTCDay()]} ${pad2(shifted.getUTCDate())}/${pad2(shifted.getUTCMonth() + 1)} a las ${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())} hs`;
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
  if (!res.ok) throw new Error(`Supabase ${method} ${res.status}: ${txt.slice(0, 220)}`);
  return txt ? JSON.parse(txt) : null;
}

function isAgendaTenant(tenant) {
  if (!tenant) return false;
  const v = String(tenant.vertical || '').toLowerCase().trim();
  const full = `${v} ${tenant.name || ''} ${tenant.slug || ''}`;
  const mods = tenant.modules && typeof tenant.modules === 'object' ? tenant.modules : {};
  const cfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  if (NON_AGENDA_RE.test(v) || mods.kitchen_kds === true || cfg.modules_enabled?.kitchen_kds === true) return false;
  if (cfg.queue_mode === true || cfg.modules_enabled?.virtual_queue === true || mods.virtual_queue === true) return false;
  if (APPOINTMENT_VERTICALS.has(v) || AGENDA_HINT_RE.test(full)) return true;
  return mods.appointments === true || cfg.modules_enabled?.appointments === true;
}

function buildRecipientCandidates(toNumber) {
  const clean = String(toNumber || '').replace(/\D/g, '');
  if (!clean) return [];
  const list = [clean];
  if (clean.startsWith('549')) list.push('54' + clean.slice(3));
  else if (clean.startsWith('54')) list.push('549' + clean.slice(2));
  return [...new Set(list)];
}

async function sendWaPayload(phoneNumberId, accessToken, toNumber, payload) {
  if (!phoneNumberId || !accessToken || !toNumber) return { ok: false, error: 'missing_wa_credentials' };
  const candidates = buildRecipientCandidates(toNumber);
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
            to: candidate,
            ...payload,
          }),
        },
        6000
      );
      const text = await res.text();
      if (res.ok) return { ok: true, resolvedTo: candidate };
      if (!(res.status === 400 && text.includes('131030'))) {
        return { ok: false, status: res.status, error: text.slice(0, 180) };
      }
    } catch (err) {
      return { ok: false, error: err.name === 'AbortError' ? 'timeout' : err.message };
    }
  }
  return { ok: false, error: 'all_candidates_failed' };
}

async function isInsideFree24hWindow(env, tenantId, customerPhone) {
  if (!customerPhone) return false;
  try {
    const contacts = (await sbReq(
      env,
      'GET',
      `arm_contacts?select=id&tenant_id=eq.${encodeURIComponent(tenantId)}&external_id=eq.${encodeURIComponent(customerPhone)}&limit=1`
    )) || [];
    const contactId = contacts[0]?.id;
    if (!contactId) return false;
    const convs = (await sbReq(
      env,
      'GET',
      `arm_conversations?select=last_user_msg_at&tenant_id=eq.${encodeURIComponent(tenantId)}&contact_id=eq.${encodeURIComponent(contactId)}&order=updated_at.desc&limit=1`
    )) || [];
    const lastIn = convs[0]?.last_user_msg_at;
    if (!lastIn) return false;
    const ageHours = (Date.now() - new Date(lastIn).getTime()) / 3600000;
    return Number.isFinite(ageHours) && ageHours >= 0 && ageHours < 23.5;
  } catch {
    return false;
  }
}

async function runForTenant(env, tenant, { dryRun = false } = {}) {
  const report = {
    tenant: tenant.slug,
    expired_holds: 0,
    reminders_24h_sent: 0,
    reminders_2h_sent: 0,
    reminders_needs_template: 0,
    followups_sent: 0,
    reactivation_sent: 0,
    reactivation_candidates: 0,
    errors: [],
  };

  const phoneNumberId = tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID || '';
  const accessToken = tenant.wa_access_token || env.WA_ACCESS_TOKEN || '';
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // 1. Expirar pre-reservas pending > 10 min
  try {
    const holdCutoff = new Date(nowMs - 10 * 60000).toISOString();
    const expired = (await sbReq(
      env,
      'PATCH',
      `arm_appointments?tenant_id=eq.${encodeURIComponent(tenant.id)}&status=eq.pending&source=eq.whatsapp&created_at=lt.${encodeURIComponent(holdCutoff)}`,
      { status: 'cancelled', updated_at: nowIso }
    )) || [];
    report.expired_holds = expired.length;
  } catch (err) {
    report.errors.push(`expire_holds: ${err.message}`);
  }

  // 2. Recordatorios automáticos 24h y 2h antes
  try {
    const fromIso = new Date(nowMs + 60 * 60000).toISOString();     // +1h
    const toIso = new Date(nowMs + 27 * 3600000).toISOString();      // +27h
    const upcoming = (await sbReq(
      env,
      'GET',
      `arm_appointments?tenant_id=eq.${encodeURIComponent(tenant.id)}&status=eq.confirmed&starts_at=gte.${encodeURIComponent(fromIso)}&starts_at=lte.${encodeURIComponent(toIso)}&order=starts_at.asc&limit=40`
    )) || [];

    const remCfg = tenant.agent_config?.reminders || {};
    const templateName = String(remCfg.template_name || '').trim();
    const templateLang = String(remCfg.template_lang || 'es_AR').trim();

    for (const ap of upcoming) {
      if (!ap.customer_phone) continue;
      const hoursUntil = (new Date(ap.starts_at).getTime() - nowMs) / 3600000;
      const is24hSlot = hoursUntil >= 20 && hoursUntil <= 26 && !ap.reminder_24h_sent_at;
      const is2hSlot = hoursUntil >= 1.2 && hoursUntil <= 3.0 && !ap.reminder_2h_sent_at;
      if (!is24hSlot && !is2hSlot) continue;

      const mode = ap.service_mode || resolveServiceMode(tenant);
      const vocab = getCronBookingVocab(tenant, mode);
      const whenLabel = formatArDateTime(ap.starts_at);
      const insideWindow = await isInsideFree24hWindow(env, tenant.id, ap.customer_phone);

      let sentOk = false;
      if (insideWindow) {
        let bodyText = '';
        if (mode === 'on_site') {
          bodyText = is2hSlot
            ? `Hola ${ap.customer_name}, en un ratito pasamos por tu domicilio (*${whenLabel}*) por ${ap.service_title}. ¿Nos confirmás si estás disponible?`
            : `Hola ${ap.customer_name}, te recordamos la visita a tu domicilio de ${tenant.name} el *${whenLabel}* por ${ap.service_title}. ¿Confirmás disponibilidad?`;
        } else if (vocab.noun === 'demo') {
          bodyText = is2hSlot
            ? `Hola ${ap.customer_name}, te recordamos nuestra demo de EskalApp hoy a las *${whenLabel}* (${ap.service_title}). ¿Confirmás que nos conectamos?`
            : `Hola ${ap.customer_name}, te recordamos tu entrevista de demo con EskalApp para el *${whenLabel}* (${ap.service_title}). ¿Nos confirmás asistencia?`;
        } else if (vocab.noun === 'cita') {
          bodyText = is2hSlot
            ? `Hola ${ap.customer_name}, te recordamos tu cita hoy con ${tenant.name} (*${whenLabel}* · ${ap.service_title}). ¿Confirmás asistencia?`
            : `Hola ${ap.customer_name}, te recordamos tu cita con ${tenant.name} para el *${whenLabel}* (${ap.service_title}). ¿Nos confirmás asistencia?`;
        } else if (vocab.noun === 'reserva') {
          bodyText = is2hSlot
            ? `Hola ${ap.customer_name}, te recordamos tu reserva hoy en ${tenant.name} (*${whenLabel}* · ${ap.service_title}). ¿Confirmás asistencia?`
            : `Hola ${ap.customer_name}, te recordamos tu reserva en ${tenant.name} para el *${whenLabel}* (${ap.service_title}). ¿Nos confirmás asistencia?`;
        } else {
          bodyText = is2hSlot
            ? `Hola ${ap.customer_name}, te recordamos tu turno hoy en ${tenant.name} (*${whenLabel}* · ${ap.service_title}). ¿Confirmás asistencia?`
            : `Hola ${ap.customer_name}, te recordamos tu turno en ${tenant.name} para el *${whenLabel}* (${ap.service_title}). ¿Nos confirmás asistencia?`;
        }

        if (dryRun) {
          sentOk = true;
        } else {
          const res = await sendWaPayload(phoneNumberId, accessToken, ap.customer_phone, {
            type: 'interactive',
            interactive: {
              type: 'button',
              body: { text: bodyText },
              action: {
                buttons: [
                  { type: 'reply', reply: { id: `rem_ok|${ap.id}`, title: 'Confirmo asistencia' } },
                  { type: 'reply', reply: { id: `rem_resched|${ap.id}`, title: 'Reprogramar' } },
                ],
              },
            },
          });
          sentOk = res.ok;
          if (!res.ok) report.errors.push(`rem_${ap.id}: ${res.error}`);
        }
      } else if (templateName) {
        if (dryRun) {
          sentOk = true;
        } else {
          const res = await sendWaPayload(phoneNumberId, accessToken, ap.customer_phone, {
            type: 'template',
            template: {
              name: templateName,
              language: { code: templateLang },
              components: [
                {
                  type: 'body',
                  parameters: [
                    { type: 'text', text: String(ap.customer_name || 'Cliente').slice(0, 60) },
                    { type: 'text', text: String(ap.service_title || vocab.fallbackService).slice(0, 60) },
                    { type: 'text', text: whenLabel },
                  ],
                },
              ],
            },
          });
          sentOk = res.ok;
          if (!res.ok) report.errors.push(`rem_tpl_${ap.id}: ${res.error}`);
        }
      } else {
        report.reminders_needs_template++;
        continue;
      }

      if (sentOk) {
        if (!dryRun) {
          const patch = {
            updated_at: nowIso,
            reminder_sent_at: nowIso,
            ...(is24hSlot ? { reminder_24h_sent_at: nowIso } : { reminder_2h_sent_at: nowIso }),
          };
          await sbReq(env, 'PATCH', `arm_appointments?id=eq.${encodeURIComponent(ap.id)}`, patch).catch(() => {});
        }
        if (is24hSlot) report.reminders_24h_sent++;
        else report.reminders_2h_sent++;
      }
    }
  } catch (err) {
    report.errors.push(`reminders: ${err.message}`);
  }

  // 3. Seguimiento automático a leads sin agendar (4h a 22h, ventana gratuita de 24h)
  try {
    const minAgeIso = new Date(nowMs - 4 * 3600000).toISOString();
    const maxAgeIso = new Date(nowMs - 22 * 3600000).toISOString();
    const convs = (await sbReq(
      env,
      'GET',
      `arm_conversations?select=id,contact_id,collected_slots,followup_count,last_user_msg_at&tenant_id=eq.${encodeURIComponent(tenant.id)}&status=eq.ai_active&followup_count=eq.0&last_user_msg_at=lte.${encodeURIComponent(minAgeIso)}&last_user_msg_at=gte.${encodeURIComponent(maxAgeIso)}&limit=20`
    )) || [];

    for (const conv of convs) {
      const slots = conv.collected_slots && typeof conv.collected_slots === 'object' ? conv.collected_slots : {};
      if (slots.booking_state === 'confirmed') continue;

      const contacts = (await sbReq(
        env,
        'GET',
        `arm_contacts?select=id,full_name,external_id&id=eq.${encodeURIComponent(conv.contact_id)}&limit=1`
      )) || [];
      const contact = contacts[0];
      if (!contact?.external_id) continue;

      // Verificar si ya tiene turno futuro en arm_appointments
      const existingAps = (await sbReq(
        env,
        'GET',
        `arm_appointments?select=id&tenant_id=eq.${encodeURIComponent(tenant.id)}&customer_phone=eq.${encodeURIComponent(contact.external_id)}&starts_at=gte.${encodeURIComponent(nowIso)}&status=in.(pending,confirmed)&limit=1`
      )) || [];
      if (existingAps.length > 0) continue;

      const rawFirst = String(contact.full_name || '').trim().split(/\s+/)[0] || '';
      const greetingName = rawFirst && !/^(cliente|usuario|user|lead|\d+)$/i.test(rawFirst) ? ` ${rawFirst}` : '';
      const mode = resolveServiceMode(tenant, slots);
      const vocab = getCronBookingVocab(tenant, mode);

      let followText = '';
      if (mode === 'on_site') {
        followText = `Hola${greetingName}, ¿cómo va? Te escribo por tu consulta en ${tenant.name}. Si todavía necesitás coordinar la visita técnica, avisame por acá y te paso los horarios libres.`;
      } else if (vocab.sub === 'promotor') {
        const rubroHint = slots.rubro_negocio ? ` para ${slots.rubro_negocio}` : '';
        followText = `Hola${greetingName}, ¿cómo andás? Te escribo de EskalApp por la consulta que hiciste${rubroHint}. Si querés que te pase la propuesta comercial en PDF (con el piloto de 20 días gratis) o coordinar una demo de 15 minutos, avisame tranquilo por acá.`;
      } else if (vocab.sub === 'inmobiliaria') {
        followText = `Hola${greetingName}, ¿cómo andás? Te escribo por tu consulta con ${tenant.name}. Si te quedó alguna duda sobre las propiedades, querés que te pase la ficha en PDF o coordinar una cita, avisame tranquilo por acá.`;
      } else if (vocab.sub === 'juridico') {
        followText = `Hola${greetingName}, ¿cómo estás? Te escribimos desde ${tenant.name} en seguimiento de tu consulta. Si ya pudiste reunir la documentación o querés coordinar una cita con el estudio, avisanos por acá.`;
      } else if (vocab.noun === 'reserva') {
        followText = `Hola${greetingName}, ¿cómo va? Te escribo por tu consulta en ${tenant.name}. Si todavía querés chequear disponibilidad para tu reserva, escribime *"horarios"* y te muestro las opciones libres.`;
      } else {
        followText = `Hola${greetingName}, ¿cómo va? Te escribo por tu consulta en ${tenant.name}. Si querés reservar lugar, escribime *"horarios"* y te muestro los turnos disponibles al instante.`;
      }

      if (dryRun) {
        report.followups_sent++;
      } else {
        const res = await sendWaPayload(phoneNumberId, accessToken, contact.external_id, {
          type: 'text',
          text: { body: followText },
        });
        if (res.ok) {
          await sbReq(env, 'PATCH', `arm_conversations?id=eq.${encodeURIComponent(conv.id)}`, {
            followup_count: 1,
            last_followup_at: nowIso,
            last_ai_msg_at: nowIso,
            updated_at: nowIso,
          }).catch(() => {});
          await sbReq(env, 'POST', 'arm_messages', {
            tenant_id: tenant.id,
            conversation_id: conv.id,
            sender_type: 'ai',
            content: followText,
            media_type: 'text',
          }).catch(() => {});
          report.followups_sent++;
        } else {
          report.errors.push(`followup_${conv.id}: ${res.error}`);
        }
      }
    }
  } catch (err) {
    report.errors.push(`followups: ${err.message}`);
  }

  // 4. Reactivación de clientes antiguos (ciclo por rubro)
  try {
    const sub = detectServiceSubvertical(tenant);
    const reactCfg = tenant.agent_config?.reactivation || {};
    const cycleDays = Number(reactCfg.cycle_days) || REACTIVATION_DAYS_BY_SUB[sub] || 90;
    const cutoffIso = new Date(nowMs - cycleDays * 86400000).toISOString();
    const recentReactCutoff = new Date(nowMs - 30 * 86400000).toISOString();

    const oldCompleted = (await sbReq(
      env,
      'GET',
      `arm_appointments?select=customer_name,customer_phone,service_title,starts_at&tenant_id=eq.${encodeURIComponent(tenant.id)}&status=eq.completed&starts_at=lt.${encodeURIComponent(cutoffIso)}&order=starts_at.desc&limit=30`
    )) || [];

    const seenPhones = new Set();
    const reactTemplate = String(reactCfg.template_name || '').trim();
    const reactLang = String(reactCfg.template_lang || 'es_AR').trim();

    for (const ap of oldCompleted) {
      if (!ap.customer_phone || seenPhones.has(ap.customer_phone)) continue;
      seenPhones.add(ap.customer_phone);

      // Chequear que no tenga turnos más recientes ni haya sido reactivado hace <30 días
      const newerAps = (await sbReq(
        env,
        'GET',
        `arm_appointments?select=id&tenant_id=eq.${encodeURIComponent(tenant.id)}&customer_phone=eq.${encodeURIComponent(ap.customer_phone)}&starts_at=gte.${encodeURIComponent(cutoffIso)}&status=neq.cancelled&limit=1`
      )) || [];
      if (newerAps.length > 0) continue;

      const contacts = (await sbReq(
        env,
        'GET',
        `arm_contacts?select=id,last_reactivation_at&tenant_id=eq.${encodeURIComponent(tenant.id)}&external_id=eq.${encodeURIComponent(ap.customer_phone)}&limit=1`
      )) || [];
      const ct = contacts[0];
      if (ct?.last_reactivation_at && ct.last_reactivation_at > recentReactCutoff) continue;

      report.reactivation_candidates++;
      if (reactTemplate && !dryRun) {
        const res = await sendWaPayload(phoneNumberId, accessToken, ap.customer_phone, {
          type: 'template',
          template: {
            name: reactTemplate,
            language: { code: reactLang },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: String(ap.customer_name || 'Cliente').slice(0, 60) },
                  { type: 'text', text: String(tenant.name || 'nuestro local').slice(0, 60) },
                ],
              },
            ],
          },
        });
        if (res.ok) {
          report.reactivation_sent++;
          if (ct?.id) {
            await sbReq(env, 'PATCH', `arm_contacts?id=eq.${encodeURIComponent(ct.id)}`, {
              last_reactivation_at: nowIso,
            }).catch(() => {});
          }
        }
      }
    }
  } catch (err) {
    report.errors.push(`reactivation: ${err.message}`);
  }

  return report;
}

function checkCronAuth(request, env) {
  const expectedCron = String(env.ARM_CRON_SECRET || '').trim();
  const expectedAdmin = String(env.ARM_PANEL_KEY || '').trim();
  const provided = String(
    request.headers.get('x-arm-cron-key') ||
    request.headers.get('x-arm-key') ||
    ''
  ).trim();

  if (!provided) return false;
  if (expectedCron && timingSafeEqualStr(provided, expectedCron)) return true;
  if (expectedAdmin && timingSafeEqualStr(provided, expectedAdmin)) return true;
  return false;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

async function handleRun(request, env) {
  try {
    if (!checkCronAuth(request, env)) {
      return json({ ok: false, error: 'No autorizado (falta x-arm-cron-key o ARM_PANEL_KEY).' }, 403);
    }

    const url = new URL(request.url);
    let body = {};
    if (request.method === 'POST') {
      try { body = await request.json(); } catch {}
    }

    const targetSlug = String(body.tenantSlug || url.searchParams.get('tenant') || request.headers.get('x-arm-tenant') || '').trim();
    const dryRun = body.dryRun === true || url.searchParams.get('dryRun') === '1';

    if (targetSlug && !isValidSlug(targetSlug)) return json({ ok: false, error: 'tenantSlug inválido.' }, 400);
    let query = 'arm_tenants?select=*&is_active=eq.true&limit=50';
    if (targetSlug) query = `arm_tenants?select=*&slug=eq.${encodeURIComponent(targetSlug)}&limit=1`;

    const tenants = (await sbReq(env, 'GET', query)) || [];
    const eligible = tenants.filter(isAgendaTenant);

    const results = [];
    for (const tenant of eligible) {
      const rep = await runForTenant(env, tenant, { dryRun });
      results.push(rep);
    }

    const totals = results.reduce(
      (acc, r) => ({
        expired_holds: acc.expired_holds + r.expired_holds,
        reminders_sent: acc.reminders_sent + r.reminders_24h_sent + r.reminders_2h_sent,
        reminders_needs_template: acc.reminders_needs_template + r.reminders_needs_template,
        followups_sent: acc.followups_sent + r.followups_sent,
        reactivation_sent: acc.reactivation_sent + r.reactivation_sent,
        reactivation_candidates: acc.reactivation_candidates + r.reactivation_candidates,
      }),
      { expired_holds: 0, reminders_sent: 0, reminders_needs_template: 0, followups_sent: 0, reactivation_sent: 0, reactivation_candidates: 0 }
    );

    return json({
      ok: true,
      dryRun,
      tenantsProcessed: eligible.length,
      totals,
      results,
      executedAt: new Date().toISOString(),
    });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error ejecutando automatizaciones' }, 500);
  }
}

export async function onRequestGet({ request, env }) {
  return handleRun(request, env);
}

export async function onRequestPost({ request, env }) {
  return handleRun(request, env);
}
