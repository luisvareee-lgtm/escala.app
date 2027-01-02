// Motor ARM Core v3.19 (Perfil Estudio Jurídico Argentino + Ingesta Documental + Seguridad v49.1) - Audios rápidos (sin doble debounce) + Agenda real (arm_appointments) + Intake Veterinaria + Comandas (arm_orders)
import {
  buildVerticalPromptSection,
  getVerticalProfile,
  getEnabledModules,
  analyzeConfirmationGuardrail,
} from './vertical-profiles.js';
import {
  checkWeightSanity,
  inferPetSize,
} from './vet_intake.js';
import {
  NON_AGENDA_RE,
  AGENDA_HINT_RE,
  resolveServiceMode,
  hasExactAddressOrGps,
  supportsLocationRequest,
  buildServiceIntakePrompt,
  buildMediaVisionPrompt,
  isCorralonTenant,
  isLegalTenant,
  isInmoTenant,
} from './service_profiles.js';
import { sendMetaCapiEvent } from './meta-capi.js';
import { buildPropertySheetPdf, getInmoConfig, pickNextAdvisorForOperation } from './inmo.js';
import { buildQuotePdfBuffer } from './quote-pdf.js';
import { buildEskalappProposalPdf, sendProposalByEmail } from './proposal-pdf.js';
import { computeTableToken } from './mesa.js';
import { isValidUuid, phonesMatch, sanitizePostgrestToken } from './security.js';
import { pushCalendarWebhook } from './calendar-feed.js';
import {
  isVirtualQueueEnabled,
  getQueueConfig,
  getTodayArgentinaDate,
  getTodayQueueStats,
  computeTicketAheadAndEta,
  createQueueTicket,
  notifyUpcomingInQueue,
} from './queue.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PROCESSING_PREFIX = '[Procesando ';
const APPOINTMENT_VERTICALS = new Set(['veterinaria', 'estetica', 'servicios', 'salud', 'odontologia', 'alquileres', 'eventos', 'estudio_juridico', 'juridico', 'abogados', 'legal', 'inmobiliaria', 'inmobiliarias', 'real_estate', 'desarrolladora', 'propiedades', 'eskalapp_promotor', 'promotor']);

function isPromotorTenant(tenant) {
  if (!tenant) return false;
  const v = String(tenant.vertical || '').toLowerCase().trim();
  const full = `${v} ${tenant.name || ''} ${tenant.slug || ''}`.toLowerCase();
  return v === 'eskalapp_promotor' || /eskalapp[_\s-]*(promot|showroom|ventas)|promotor[_\s-]*eskalapp/.test(full);
}

function buildPromotorCleanDemoTitle(slots = {}, rawTitle = '') {
  const rubro = String(slots?.rubro_negocio || '').trim().replace(/\s+/g, ' ');
  if (rubro && rubro.length <= 44 && !/solicita|propuesta|quiere|pide|coordinar/i.test(rubro)) {
    return `Demo Meet · ${rubro}`.slice(0, 68);
  }
  const cleanRaw = String(rawTitle || '').trim().replace(/\s+/g, ' ');
  if (
    cleanRaw &&
    cleanRaw.length <= 44 &&
    !/^(turno|cita|visita|consulta|demo)$/i.test(cleanRaw) &&
    !/solicita|propuesta|comercial|videollamada|quiere|pide|coordinar/i.test(cleanRaw)
  ) {
    return /^demo\b/i.test(cleanRaw) ? cleanRaw.slice(0, 68) : `Demo Meet · ${cleanRaw}`.slice(0, 68);
  }
  return 'Demo por Meet (15 min)';
}

function buildPromotorMeetBrief(slots = {}, contactName = '') {
  const parts = [];
  if (contactName && hasRealCustomerName(contactName)) parts.push(`Contacto: ${contactName}`);
  if (slots.rubro_negocio) parts.push(`Rubro: ${slots.rubro_negocio}`);
  if (slots.dolor_principal) parts.push(`Cuello de botella: ${slots.dolor_principal}`);
  if (slots.canales_activos) parts.push(`Canales: ${slots.canales_activos}`);
  if (slots.equipo_sedes) parts.push(`Equipo/Áreas: ${slots.equipo_sedes}`);
  if (slots.sistema_catalogo) parts.push(`Catálogo/Sistema hoy: ${slots.sistema_catalogo}`);
  if (slots.rotacion_volumen) parts.push(`Volumen/Rotación: ${slots.rotacion_volumen}`);
  if (slots.plan_sugerido) parts.push(`Plan sugerido: ${slots.plan_sugerido}`);
  if (slots.notas_adicionales) parts.push(`A medida/Notas: ${slots.notas_adicionales}`);
  if (slots.resumen_meet) parts.push(`Resumen Meet: ${slots.resumen_meet}`);
  if (parts.length === 0) return '';
  return `BRIEFING PRE-MEET · ${parts.join(' | ')}`.slice(0, 950);
}

function hasRealCustomerName(name) {
  const s = String(name || '').trim();
  if (s.length < 2) return false;
  if (/^(cliente|usuario|user|sin\s+nombre|anonimo|an[oó]nimo|invitado|\d+)$/i.test(s)) return false;
  return /[a-zA-ZáéíóúñÁÉÍÓÚÑ]{2,}/.test(s);
}

function isAppointmentsEnabled(tenant) {
  if (!tenant) return false;
  const vertical = String(tenant.vertical || '').toLowerCase().trim();
  const nameAndSlug = `${tenant.name || ''} ${tenant.slug || ''}`;
  // Candado estricto: nunca activar agenda programada en gastronomía, corralón, bazar NI en locales con Fila Virtual activa
  if (NON_AGENDA_RE.test(vertical) || (getEnabledModules(tenant)?.kitchen_kds === true)) return false;
  if (isVirtualQueueEnabled(tenant)) return false;
  if (isPromotorTenant(tenant) || APPOINTMENT_VERTICALS.has(vertical)) return true;
  if (AGENDA_HINT_RE.test(vertical) || AGENDA_HINT_RE.test(nameAndSlug)) return true;
  const rawMods = tenant.modules && typeof tenant.modules === 'object' ? tenant.modules : {};
  if (rawMods.appointments === true) return true;
  return tenant.agent_config?.modules_enabled?.appointments === true;
}


function extractTenantLocationPin(tenant) {
  const loc = tenant?.agent_config?.location || tenant?.agent_config?.business_location || null;
  if (!loc || typeof loc !== 'object') return null;
  const lat = Number(loc.latitude ?? loc.lat);
  const lng = Number(loc.longitude ?? loc.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    latitude: lat,
    longitude: lng,
    name: String(loc.name || tenant.name || 'Ubicación').trim(),
    address: String(loc.address || '').trim(),
  };
}

function isVetTenant(tenant) {
  if (!tenant) return false;
  const txt = `${tenant.vertical || ''} ${tenant.name || ''} ${tenant.slug || ''}`;
  return /veterin|peluq|canin|mascota|pet/i.test(txt);
}


// ===========================================================================
// AGENDA REAL: LECTURA DE DISPONIBILIDAD + LISTA INTERACTIVA DE WHATSAPP (v24)
// ===========================================================================
const AR_OFFSET_MS = -3 * 60 * 60 * 1000; // America/Argentina/Buenos_Aires (-03:00, sin DST)
const DAY_SHORT_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DAY_KEYS_MAP = [
  ['domingo', 'dom', 'sunday', 'sun', '0'],
  ['lunes', 'lun', 'monday', 'mon', '1'],
  ['martes', 'mar', 'tuesday', 'tue', '2'],
  ['miercoles', 'miércoles', 'mie', 'mié', 'wednesday', 'wed', '3'],
  ['jueves', 'jue', 'thursday', 'thu', '4'],
  ['viernes', 'vie', 'friday', 'fri', '5'],
  ['sabado', 'sábado', 'sab', 'sáb', 'saturday', 'sat', '6'],
];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toArgentinaDateParts(utcMs) {
  const shifted = new Date(utcMs + AR_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    dow: shifted.getUTCDay(), // 0=Dom ... 6=Sáb
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function makeArgentinaIso(year, month, day, hour, minute) {
  return `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:00-03:00`;
}

function parseTimeRangeList(val) {
  if (!val) return [];
  if (typeof val === 'string') {
    const low = val.toLowerCase();
    if (/cerrado|closed|off|no\s*abre|sin\s*atenci/.test(low)) return [];
    const ranges = [];
    const re = /(\d{1,2})(?::(\d{2}))?\s*(?:a|-|–|hasta)\s*(\d{1,2})(?::(\d{2}))?/gi;
    let m;
    while ((m = re.exec(val)) !== null) {
      const sh = Number(m[1]);
      const sm = Number(m[2] || 0);
      const eh = Number(m[3]);
      const em = Number(m[4] || 0);
      if (sh >= 0 && sh <= 23 && eh >= 0 && eh <= 24 && (eh * 60 + em) > (sh * 60 + sm)) {
        ranges.push([sh * 60 + sm, eh * 60 + em]);
      }
    }
    return ranges;
  }
  if (typeof val === 'object') {
    if (val.closed === true || val.is_open === false || val.open === false) return [];
    if (typeof val.open === 'string' && typeof val.close === 'string') {
      return parseTimeRangeList(`${val.open}-${val.close}`);
    }
    if (typeof val.start === 'string' && typeof val.end === 'string') {
      return parseTimeRangeList(`${val.start}-${val.end}`);
    }
  }
  return [];
}

function getBusinessWindowsForDay(businessHours, dow) {
  const bh = businessHours && typeof businessHours === 'object' ? businessHours : {};
  const keysForDay = DAY_KEYS_MAP[dow] || [];

  // 1. Buscar clave directa por día en business_hours o business_hours.schedule / days
  const containers = [bh, bh.schedule, bh.days, bh.hours].filter((c) => c && typeof c === 'object');
  for (const obj of containers) {
    for (const [k, v] of Object.entries(obj)) {
      const normK = String(k || '').toLowerCase().trim();
      if (keysForDay.includes(normK)) {
        return parseTimeRangeList(v);
      }
    }
  }

  // 2. Buscar texto general tipo "Lunes a Viernes 9 a 18, Sábados 9 a 13"
  const rawSummary = String(bh.summary || bh.text || bh.label || '').trim();
  if (rawSummary) {
    const parsed = parseTimeRangeList(rawSummary);
    if (parsed.length > 0) {
      if (dow === 0 && !/domingo/i.test(rawSummary)) return [];
      return parsed;
    }
  }

  // 3. Fallback sensato para comercios en Argentina (Lun-Vie 9-19, Sáb 9-14, Dom cerrado)
  if (dow === 0) return [];
  if (dow === 6) return [[9 * 60, 14 * 60]];
  return [[9 * 60, 19 * 60]];
}

function computeAvailableSlots(tenant, bookedAppointments, { daysAhead = 4, durationMin = 60, preferredPeriod = 'any', maxSlots = 10, resourceName = '' } = {}) {
  const bh = tenant?.agent_config?.business_hours || {};
  const safeDuration = Math.min(180, Math.max(20, Math.round(Number(durationMin) || 60)));
  const stepMin = safeDuration >= 60 ? 60 : (safeDuration >= 45 ? 45 : 30);
  const safeDays = Math.min(7, Math.max(1, Math.round(Number(daysAhead) || 4)));
  const safeMax = Math.min(10, Math.max(1, Math.round(Number(maxSlots) || 10)));

  const nowMs = Date.now();
  const minStartMs = nowMs + 45 * 60 * 1000; // al menos 45 min de anticipación
  const targetResNorm = String(resourceName || '').toLowerCase().trim();
  const activeBooked = (bookedAppointments || [])
    .filter((ap) => {
      if (!ap || ap.status === 'cancelled' || ap.status === 'no_show' || !ap.starts_at) return false;
      if (targetResNorm) {
        const apRes = String(ap.professional_name || '').toLowerCase().trim();
        // Si hay recurso elegido, solo chocan turnos del mismo recurso (o sin recurso asignado)
        if (apRes && apRes !== targetResNorm) return false;
      }
      return true;
    })
    .map((ap) => {
      const s = new Date(ap.starts_at).getTime();
      const e = s + (Number(ap.duration_min || 30) * 60000);
      return { s, e };
    })
    .filter((b) => Number.isFinite(b.s));

  const slots = [];
  const todayAr = toArgentinaDateParts(nowMs);
  const baseMiddayUtc = Date.UTC(todayAr.year, todayAr.month - 1, todayAr.day, 15, 0, 0); // mediodía AR

  const blockedDates = new Set(
    (Array.isArray(bh.blocked_dates) ? bh.blocked_dates : [])
      .map((x) => String(x || '').trim().slice(0, 10))
      .filter(Boolean)
  );
  for (let d = 0; d < safeDays + blockedDates.size && slots.length < safeMax; d++) {
    const dayParts = toArgentinaDateParts(baseMiddayUtc + d * 86400000);
    const ymdStr = `${dayParts.year}-${pad2(dayParts.month)}-${pad2(dayParts.day)}`;
    if (blockedDates.has(ymdStr)) continue;
    const windows = getBusinessWindowsForDay(bh, dayParts.dow);
    if (windows.length === 0) continue;

    const dayLabel = `${DAY_SHORT_ES[dayParts.dow]} ${pad2(dayParts.day)}/${pad2(dayParts.month)}`;
    let perDayCount = 0;
    const perDayCap = safeDays <= 2 ? 6 : 4; // repartir opciones en varios días

    for (const [startMin, endMin] of windows) {
      for (let m = startMin; m + safeDuration <= endMin; m += stepMin) {
        if (slots.length >= safeMax || perDayCount >= perDayCap) break;

        const hh = Math.floor(m / 60);
        const mm = m % 60;
        if (preferredPeriod === 'manana' && hh >= 13) continue;
        if (preferredPeriod === 'tarde' && hh < 13) continue;

        const iso = makeArgentinaIso(dayParts.year, dayParts.month, dayParts.day, hh, mm);
        const slotStartMs = new Date(iso).getTime();
        const slotEndMs = slotStartMs + safeDuration * 60000;

        if (slotStartMs < minStartMs) continue;
        const collides = activeBooked.some((b) => slotStartMs < b.e && slotEndMs > b.s);
        if (collides) continue;

        slots.push({
          id: `slot|${iso}`,
          starts_at_iso: iso,
          day_label: dayLabel,
          time_label: `${pad2(hh)}:${pad2(mm)} hs`,
          description: `${dayLabel} · Disponible (${safeDuration} min)`,
        });
        perDayCount++;
      }
    }
  }

  return slots;
}

function buildWhatsAppSlotsInteractive(tenantName, serviceLabel, slots, isPromotor = false) {
  if (!Array.isArray(slots) || slots.length === 0) return null;
  const limited = slots.slice(0, 10);

  const byDay = new Map();
  for (const s of limited) {
    if (!byDay.has(s.day_label)) byDay.set(s.day_label, []);
    byDay.get(s.day_label).push({
      id: String(s.id).slice(0, 200),
      title: String(s.time_label).slice(0, 24),
      description: String(s.description || 'Disponible').slice(0, 72),
    });
  }

  const sections = [];
  for (const [dayTitle, rows] of byDay.entries()) {
    sections.push({
      title: String(dayTitle).slice(0, 24),
      rows,
    });
  }

  const cleanService = String(serviceLabel || '').trim();
  const bodyText = isPromotor
    ? (cleanService
        ? `Tocá el botón para elegir el día y horario de tu ${cleanService}:`
        : 'Tocá el botón para elegir el día y horario que mejor te quede para nuestra charla por Meet:')
    : (cleanService
        ? `Tocá el botón para elegir el horario de ${cleanService} en ${tenantName}:`
        : `Tocá el botón para elegir el día y horario que mejor te quede en ${tenantName}:`);

  return {
    type: 'list',
    header: { type: 'text', text: 'Horarios disponibles' },
    body: { text: bodyText.slice(0, 1000) },
    footer: { text: 'Confirmación instantánea en agenda' },
    action: {
      button: 'Elegir horario',
      sections,
    },
  };
}


const HOLD_TTL_MINUTES = 10;
const INACTIVITY_CLOSE_MINUTES = 30;

function formatArDateTimeLabel(isoStr) {
  const ms = new Date(isoStr).getTime();
  if (!Number.isFinite(ms)) return isoStr;
  const p = toArgentinaDateParts(ms);
  return `${DAY_SHORT_ES[p.dow]} ${pad2(p.day)}/${pad2(p.month)} a las ${pad2(p.hour)}:${pad2(p.minute)} hs`;
}


function getBookingTerm(tenant, serviceMode = 'in_shop') {
  if (serviceMode === 'on_site') {
    return { noun: 'visita', article: 'la visita', poss: 'tu visita', btn: 'Confirmar visita', confirmed: '¡Visita confirmada!' };
  }
  if (isPromotorTenant(tenant)) {
    return { noun: 'demo', article: 'la entrevista de demo', poss: 'tu entrevista de demo', btn: 'Confirmar demo', confirmed: '¡Demo confirmada!' };
  }
  if (isInmoTenant(tenant) || isLegalTenant(tenant)) {
    return { noun: 'cita', article: 'la cita', poss: 'tu cita', btn: 'Confirmar cita', confirmed: '¡Cita confirmada!' };
  }
  const txt = `${tenant?.vertical || ''} ${tenant?.name || ''} ${tenant?.slug || ''}`.toLowerCase();
  if (/cancha|futbol|padel|peloter|salon|alquiler|event/.test(txt)) {
    return { noun: 'reserva', article: 'la reserva', poss: 'tu reserva', btn: 'Confirmar reserva', confirmed: '¡Reserva confirmada!' };
  }
  return { noun: 'turno', article: 'el turno', poss: 'tu turno', btn: 'Confirmar turno', confirmed: '¡Turno confirmado!' };
}

function buildConfirmButtonsInteractive(appointmentId, whenLabel, serviceLabel, serviceMode = 'in_shop', tenant = null) {
  const bt = getBookingTerm(tenant, serviceMode);
  const isFem = bt.noun === 'visita' || bt.noun === 'cita' || bt.noun === 'reserva' || bt.noun === 'demo';
  const srv = String(serviceLabel || bt.poss).trim();
  const btnTitle = bt.btn;
  const bodyTxt = serviceMode === 'on_site'
    ? `Te reservé temporalmente la visita (${srv}) para el ${whenLabel} (válido por ${HOLD_TTL_MINUTES} min). Tocá *${btnTitle}* para dejarla agendada:`
    : `Te reservé temporalmente ${bt.article} (${srv}) para el ${whenLabel} (válido por ${HOLD_TTL_MINUTES} min). Tocá *${btnTitle}* para dejarl${isFem ? 'a' : 'o'} fij${isFem ? 'a' : 'o'} en agenda:`;

  return {
    type: 'button',
    body: { text: bodyTxt },
    action: {
      buttons: [
        { type: 'reply', reply: { id: `confirm_ap|${appointmentId}`, title: btnTitle } },
        { type: 'reply', reply: { id: `change_ap|${appointmentId}`, title: 'Cambiar horario' } },
      ],
    },
  };
}

async function expireStalePendingAppointments(env, tenantId) {
  try {
    const cutoffIso = new Date(Date.now() - HOLD_TTL_MINUTES * 60000).toISOString();
    await supabaseRest(env, 'arm_appointments', {
      method: 'PATCH',
      params: {
        tenant_id: `eq.${tenantId}`,
        status: 'eq.pending',
        source: 'eq.whatsapp',
        created_at: `lt.${cutoffIso}`,
      },
      body: { status: 'cancelled', updated_at: new Date().toISOString() },
    });
  } catch {}
}

async function findCustomerFutureAppointments(env, tenantId, customerPhone) {
  if (!customerPhone) return [];
  try {
    const nowIso = new Date().toISOString();
    const rows = await supabaseRest(env, 'arm_appointments', {
      params: {
        select: 'id,customer_name,service_title,starts_at,duration_min,status,created_at',
        tenant_id: `eq.${tenantId}`,
        customer_phone: `eq.${customerPhone}`,
        starts_at: `gte.${nowIso}`,
        status: 'in.(pending,confirmed)',
        order: 'starts_at.asc',
        limit: '5',
      },
    });
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}


// ===========================================================================
// FASE 3 (v30): RECURSOS (PROFESIONAL/CANCHA/GABINETE) + CTA URL + FILTRO RESEÑAS
// ===========================================================================
function getTenantResources(tenant) {
  const raw = tenant?.agent_config?.resources;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r) => (typeof r === 'string' ? r.trim() : String(r?.name || r?.title || '').trim()))
    .filter(Boolean)
    .slice(0, 10);
}

function getTenantDepositConfig(tenant) {
  const cfg = tenant?.agent_config || {};
  const url = String(cfg.deposit_payment_url || '').trim();
  const amount = String(cfg.deposit_amount || '').trim();
  const policy = String(cfg.visit_fee_policy || '').toLowerCase().trim();
  return {
    enabled: Boolean(url && /^https?:\/\//i.test(url)),
    required: policy === 'deposit_required',
    url,
    amount,
  };
}

function getTenantReviewUrl(tenant) {
  return String(
    tenant?.review_config?.google_review_url ||
    tenant?.agent_config?.review_config?.google_review_url ||
    tenant?.google_review_url ||
    ''
  ).trim();
}

function buildResourcePickerInteractive(tenantName, resources) {
  if (!Array.isArray(resources) || resources.length < 2) return null;
  return {
    type: 'list',
    header: { type: 'text', text: 'Elegí con quién o dónde' },
    body: {
      text: `Antes de mostrarte los horarios reales en ${tenantName}, tocá el botón para elegir profesional, cancha o espacio:`,
    },
    footer: { text: 'Disponibilidad en tiempo real' },
    action: {
      button: 'Elegir opción',
      sections: [
        {
          title: 'Opciones disponibles',
          rows: resources.slice(0, 10).map((name) => ({
            id: `res|${name.slice(0, 180)}`,
            title: name.slice(0, 24),
            description: 'Ver horarios libres',
          })),
        },
      ],
    },
  };
}

function buildCtaUrlInteractive({ headerText = '', bodyText, footerText = '', buttonText, url }) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const interactive = {
    type: 'cta_url',
    body: { text: String(bodyText || '').slice(0, 1000) },
    action: {
      name: 'cta_url',
      parameters: {
        display_text: String(buttonText || 'Abrir enlace').slice(0, 20),
        url: String(url).trim(),
      },
    },
  };
  if (headerText) interactive.header = { type: 'text', text: String(headerText).slice(0, 60) };
  if (footerText) interactive.footer = { text: String(footerText).slice(0, 60) };
  return interactive;
}

function buildReviewGateInteractive(tenantName) {
  return {
    type: 'button',
    body: {
      text: `¡Gracias por confiar en ${tenantName}! ¿Cómo te resultó nuestra atención hoy?`,
    },
    action: {
      buttons: [
        { type: 'reply', reply: { id: 'rev_good|1', title: 'Excelente' } },
        { type: 'reply', reply: { id: 'rev_bad|1', title: 'Se puede mejorar' } },
      ],
    },
  };
}


function inferDefaultFlowScreen(tenant) {
  const txt = `${tenant?.vertical || ''} ${tenant?.name || ''} ${tenant?.slug || ''}`.toLowerCase();
  if (/odont|dent|clinic|medic|consultor|salud/.test(txt)) return 'SALUD_INTAKE';
  if (/tecnic|t[eé]cnic|taller|plomer|electr|aire|reparac|servic/.test(txt)) return 'TECNICO_INTAKE';
  return 'VET_INTAKE';
}

function getTenantFlowConfig(tenant) {
  const f = tenant?.agent_config?.whatsapp_flow;
  if (!f || typeof f !== 'object') return null;
  const flowId = String(f.flow_id || '').trim();
  if (!flowId) return null;
  const screen = String(f.screen || '').trim() || inferDefaultFlowScreen(tenant);
  return {
    flow_id: flowId,
    flow_cta: String(f.flow_cta || 'Completar datos').trim().slice(0, 20),
    screen,
    mode: f.mode === 'draft' ? 'draft' : 'published',
    header: String(f.header || 'Formulario rápido').trim().slice(0, 60),
    body: String(f.body || 'Completá estos datos en 15 segundos sin salir de WhatsApp y enseguida te muestro los horarios reales:').trim().slice(0, 1000),
  };
}

function buildWhatsAppFlowInteractive(flowCfg, conversationId) {
  if (!flowCfg?.flow_id) return null;
  // Meta Cloud API exige flow_action_payload.screen cuando flow_action es "navigate" (Flows Sin extremo)
  const screenId = String(flowCfg.screen || 'VET_INTAKE').trim();
  const params = {
    flow_message_version: '3',
    flow_token: `arm_${String(conversationId || Date.now()).slice(0, 48)}`,
    flow_id: flowCfg.flow_id,
    flow_cta: flowCfg.flow_cta || 'Completar datos',
    flow_action: 'navigate',
    flow_action_payload: { screen: screenId },
    ...(flowCfg.mode === 'draft' ? { mode: 'draft' } : {}),
  };
  return {
    type: 'flow',
    header: { type: 'text', text: flowCfg.header || 'Formulario rápido' },
    body: { text: flowCfg.body },
    footer: { text: 'Rápido y seguro dentro de WhatsApp' },
    action: {
      name: 'flow',
      parameters: params,
    },
  };
}


// ===========================================================================
// FILA VIRTUAL 100% POR WHATSAPP (v34 — sin necesidad de pantalla TV)
// ===========================================================================
function buildQueueBarberPickerInteractive(tenantName, qCfg, stats) {
  const barbers = qCfg.barbers || [];
  if (barbers.length < 2) return null;
  const isRest = qCfg.profile === 'restaurant_waitlist';

  const rows = [
    ...(isRest ? [] : [{
      id: 'q_barber|Cualquiera',
      title: 'El primero libre',
      description: stats.waiting_count === 0
        ? 'Pasás enseguida (sin espera)'
        : `${stats.waiting_count} en fila · ~${stats.est_wait_min} min aprox.`,
    }]),
    ...barbers.slice(0, isRest ? 10 : 9).map((b) => {
      const cnt = Number(stats.per_barber?.[b] || 0);
      const eta = cnt === 0 ? (qCfg.avg_service_min || (isRest ? 12 : 25)) : (cnt + 1) * (qCfg.avg_service_min || (isRest ? 12 : 25));
      return {
        id: `q_barber|${b.slice(0, 180)}`,
        title: b.slice(0, 24),
        description: cnt === 0 ? 'Sin espera / poca demora' : `${cnt} esperando · ~${eta} min`,
      };
    }),
  ];

  return {
    type: 'list',
    header: { type: 'text', text: isRest ? 'Lista de espera' : 'Fila virtual' },
    body: {
      text: isRest
        ? `Hoy en ${tenantName} hay ${stats.waiting_count || 0} ${stats.waiting_count === 1 ? 'grupo' : 'grupos'} esperando (~${stats.est_wait_min || 0} min aprox.). Tocá el botón y elegí para cuántas personas es tu mesa:`
        : `Hoy en ${tenantName} hay ${stats.waiting_count || 0} esperando (~${stats.est_wait_min || 0} min aprox.). Elegí con quién querés atenderte para darte tu número al instante:`,
    },
    footer: { text: `Te avisamos por WhatsApp cuando falten ${qCfg.notify_when_ahead || 2}` },
    action: {
      button: isRest ? 'Elegir mesa' : 'Elegir barbero',
      sections: [{ title: isRest ? 'Cantidad / sector' : 'Disponibles hoy', rows }],
    },
  };
}

function buildQueueTicketButtonsInteractive(ticket, tenantName, ahead, etaMin, notifyAhead = 2, profile = 'barber') {
  const isRest = profile === 'restaurant_waitlist';
  const icon = isRest ? '🍽️' : '💈';
  const cleanName = hasRealCustomerName(ticket.customer_name) ? ` · ${ticket.customer_name}` : '';
  const prefTxt = isRest
    ? (ticket.barber_preference && ticket.barber_preference !== 'Cualquiera' ? `Mesa ${ticket.barber_preference}` : 'Mesa disponible')
    : (ticket.barber_preference && ticket.barber_preference !== 'Cualquiera' ? `con *${ticket.barber_preference}*` : 'con el primero libre');
  const unitSing = isRest ? 'grupo' : 'persona';
  const unitPlur = isRest ? 'grupos' : 'personas';
  const aheadTxt = ahead === 0
    ? (isRest ? 'son el próximo grupo en pasar' : 'sos el próximo en pasar')
    : (ahead === 1 ? `tenés *1 ${unitSing}* delante` : `tenés *${ahead} ${unitPlur}* delante`);
  const etaTxt = etaMin > 0 ? `, unos ${etaMin} min aprox.` : ', pasás enseguida.';
  const waitHint = isRest
    ? `No hace falta esperar en la vereda: te aviso por acá cuando falten ${notifyAhead} grupos y cuando tu mesa esté lista.`
    : `No hace falta esperar sentado: te aviso por acá cuando falten ${notifyAhead} turnos.`;

  return {
    type: 'button',
    body: {
      text: `${icon} *Turno #${ticket.ticket_number}${cleanName}* — ${tenantName}, ${prefTxt}\nAhora ${aheadTxt}${etaTxt}\n\n${waitHint}`,
    },
    action: {
      buttons: [
        { type: 'reply', reply: { id: `q_status|${ticket.id}`, title: 'Ver mi posición' } },
        { type: 'reply', reply: { id: `q_cancel|${ticket.id}`, title: 'Salir de la fila' } },
      ],
    },
  };
}


// ===========================================================================
// VINCULACIÓN AUTOMÁTICA DE COMPROBANTES CON COMANDAS DE MESA / WA (v40)
// ===========================================================================
async function findAndLinkOrderForProof(env, {
  tenantId,
  conversationId,
  contactId,
  customerPhone,
  orderNumber = null,
  tableNumber = null,
  markProofSent = false,
}) {
  const sinceIso = new Date(Date.now() - 8 * 60 * 60 * 1000).toISOString();
  let targetOrder = null;

  // 1) Coincidencia exacta por número de pedido (#105)
  if (orderNumber) {
    const rows = (await supabaseRest(env, 'arm_orders', {
      params: {
        select: 'id,order_number,table_number,order_status,payment_status,conversation_id,customer_phone,total_amount,currency',
        tenant_id: `eq.${tenantId}`,
        order_number: `eq.${Number(orderNumber)}`,
        order_status: 'in.(pending_payment,fraud_review,kitchen)',
        created_at: `gte.${sinceIso}`,
        order: 'created_at.desc',
        limit: '1',
      },
    }).catch(() => [])) || [];
    if (rows[0]) targetOrder = rows[0];
  }

  // 2) Coincidencia por Mesa (ej. Mesa 7) abierta recientemente
  if (!targetOrder && tableNumber) {
    const rows = (await supabaseRest(env, 'arm_orders', {
      params: {
        select: 'id,order_number,table_number,order_status,payment_status,conversation_id,customer_phone,total_amount,currency',
        tenant_id: `eq.${tenantId}`,
        table_number: `eq.${sanitizePostgrestToken(tableNumber, 20)}`,
        order_status: 'in.(pending_payment,fraud_review,kitchen)',
        created_at: `gte.${sinceIso}`,
        order: 'created_at.desc',
        limit: '1',
      },
    }).catch(() => [])) || [];
    if (rows[0]) targetOrder = rows[0];
  }

  // 3) Fallback: última comanda pendiente de esta misma conversación
  if (!targetOrder && conversationId) {
    const rows = (await supabaseRest(env, 'arm_orders', {
      params: {
        select: 'id,order_number,table_number,order_status,payment_status,conversation_id,customer_phone,total_amount,currency',
        tenant_id: `eq.${tenantId}`,
        conversation_id: `eq.${conversationId}`,
        order_status: 'in.(pending_payment,kitchen)',
        order: 'created_at.desc',
        limit: '1',
      },
    }).catch(() => [])) || [];
    if (rows[0]) targetOrder = rows[0];
  }

  if (!targetOrder?.id) return null;

  const patch = { updated_at: new Date().toISOString() };
  if (!targetOrder.conversation_id && conversationId) patch.conversation_id = conversationId;
  if (contactId) patch.contact_id = contactId;
  if (!targetOrder.customer_phone && customerPhone) patch.customer_phone = customerPhone;
  if (markProofSent && targetOrder.payment_status !== 'paid') {
    patch.payment_status = 'proof_sent';
  }

  await supabaseRest(env, 'arm_orders', {
    method: 'PATCH',
    params: { id: `eq.${targetOrder.id}` },
    body: patch,
  }).catch(() => {});

  return {
    ...targetOrder,
    payment_status: patch.payment_status || targetOrder.payment_status,
  };
}



async function sendPromotorOwnerAlert(env, tenant, {
  title = 'PROSPECTO ESKALAPP',
  leadName = 'Interesado',
  leadPhone = '',
  businessVertical = '',
  recommendedPlan = '',
  painSummary = '',
  activeChannels = '',
  teamStructure = '',
  prospectEmail = '',
  demoWhen = '',
  channelNote = '',
  briefSummary = '',
} = {}) {
  const targetWa = String(tenant?.owner_whatsapp || env.OWNER_ALERT_WA || '').replace(/\D/g, '');
  const phoneNumberId = String(tenant?.wa_phone_number_id || env.WA_PHONE_NUMBER_ID || '').trim();
  const accessToken = String(tenant?.wa_access_token || env.WA_ACCESS_TOKEN || '').trim();
  if (!targetWa || !phoneNumberId || !accessToken) return false;

  const cleanLead = String(leadPhone || '').replace(/\D/g, '');
  const bodyText = [
    `🚀 *${title}* — ${tenant.name || 'EskalApp'}`,
    `👤 *${leadName}*${cleanLead ? ` · ${cleanLead}` : ''}`,
    businessVertical ? `🏪 Rubro: *${businessVertical}*` : '',
    recommendedPlan ? `💼 Plan sugerido: *${recommendedPlan}*` : '',
    activeChannels ? `📱 Canales: ${activeChannels}` : '',
    teamStructure ? `👥 Equipo/Sedes: ${teamStructure}` : '',
    painSummary ? `🎯 Dolor: ${painSummary}` : '',
    prospectEmail ? `✉️ Email: ${prospectEmail}` : '',
    demoWhen ? `📅 Demo Meet: *${demoWhen}*` : '',
    briefSummary ? `📝 ${briefSummary.slice(0, 420)}` : '',
    channelNote ? `📄 ${channelNote}` : '',
    cleanLead && !String(leadPhone).startsWith('manual_') ? `👉 Abrir chat: https://wa.me/${cleanLead}` : '',
  ].filter(Boolean).join('\n');

  try {
    const res = await fetchWithTimeout(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: targetWa,
          type: 'text',
          text: { body: bodyText.slice(0, 1200) },
        }),
      },
      5500
    );
    return res.ok;
  } catch {
    return false;
  }
}

async function sendInmoAdvisorWaAlert(env, tenant, {
  title = 'LEAD CALIFICADO',
  leadName = 'Interesado',
  leadPhone = '',
  operation = 'venta',
  budget = 0,
  currency = 'USD',
  zone = '',
  propertyTitle = '',
  bantScore = 0,
  visitWhen = '',
  isVip = false,
  advisorName = '',
  overrideTargetWa = '',
} = {}) {
  const ic = tenant?.agent_config?.inmo_config || {};
  const targetWa = String(overrideTargetWa || ic.advisor_alert_whatsapp || tenant?.owner_whatsapp || '').replace(/\D/g, '');
  const phoneNumberId = String(tenant?.wa_phone_number_id || env.WA_PHONE_NUMBER_ID || '').trim();
  const accessToken = String(tenant?.wa_access_token || env.WA_ACCESS_TOKEN || '').trim();
  if (!targetWa || !phoneNumberId || !accessToken) return false;

  const cleanLead = String(leadPhone || '').replace(/\D/g, '');
  const fmtBud = budget > 0 ? `${currency === 'USD' ? 'USD ' : '$'}${Math.round(budget).toLocaleString('es-AR')}` : '';
  const bodyText = [
    `${isVip ? '⭐' : '🏢'} *${title}* — ${tenant.name || tenant.slug}`,
    `👤 *${leadName}*${cleanLead ? ` · ${cleanLead}` : ''}`,
    `📌 ${String(operation || 'venta').toUpperCase()}${bantScore ? ` · BANT ${bantScore}%` : ''}`,
    propertyTitle ? `🏠 Unidad: ${propertyTitle}` : '',
    zone ? `📍 Zona: ${zone}` : '',
    fmtBud ? `💰 Presupuesto: *${fmtBud}*` : '',
    advisorName ? `🤝 Asesor asignado: *${advisorName}*` : '',
    visitWhen ? `📅 Visita confirmada: *${visitWhen}*` : '',
    cleanLead ? `\n👉 Abrir chat: https://wa.me/${cleanLead}` : '',
  ].filter(Boolean).join('\n');

  const cands = [targetWa];
  if (targetWa.startsWith('549')) cands.push('54' + targetWa.slice(3));
  else if (targetWa.startsWith('54')) cands.push('549' + targetWa.slice(2));

  for (const cand of [...new Set(cands)]) {
    try {
      const res = await fetch(`https://graph.facebook.com/v22.0/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: cand, type: 'text', text: { body: bodyText } }),
      });
      if (res.ok) return true;
      const t = await res.text();
      if (!(res.status === 400 && t.includes('131030'))) return false;
    } catch {
      return false;
    }
  }
  return false;
}

function buildCandidateModels(env) {
  const rawModel = (env.ARM_LLM_MODEL || '').trim().replace(/^models\//i, '').trim();
  const primaryModel = rawModel && !rawModel.includes('/') ? rawModel : 'gemini-3.5-flash-lite';
  return [...new Set([primaryModel, 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'])].slice(0, 3);
}

function formatMoney(amount, currency = 'ARS') {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '$0';
  const hasDecimals = Math.abs(n % 1) > 0.001;
  const formatted = n.toLocaleString('es-AR', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: hasDecimals ? 2 : 0,
  });
  return currency === 'USD' ? `USD ${formatted}` : `$${formatted}`;
}

function getLocalDateTimeString(timezone) {
  const tz = timezone || 'America/Argentina/Buenos_Aires';
  try {
    return new Intl.DateTimeFormat('es-AR', {
      timeZone: tz,
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date());
  } catch {
    return new Date().toISOString();
  }
}

function computeBurstWaitMs(mediaType, rawText) {
  // v2.6: tiempos reducidos para no desperdiciar ventana de Cloudflare en audios
  if (mediaType === 'audio') return 600;
  if (mediaType && mediaType !== 'text') return 800;
  const len = String(rawText || '').trim().length;
  if (len <= 45) return 1800;
  return 900;
}

function buildToolDefinitions(tenant, channel = 'whatsapp') {
  const config = tenant.agent_config || {};
  const modules = config.modules_enabled || {};
  const requiredSlots = Array.isArray(config.qualification?.required_slots)
    ? config.qualification.required_slots
    : [];
  const triggers = Array.isArray(config.handoff_triggers) ? config.handoff_triggers : [];

  const slotProperties = {};
  const slotKeys = [];
  for (const s of requiredSlots) {
    const key = String(s?.key || '').trim();
    if (!key) continue;
    slotKeys.push(key);
    slotProperties[key] = {
      type: 'string',
      description: s.label || `Dato requerido: ${key}`,
    };
  }

  slotProperties.pedido_actual = {
    type: 'string',
    description:
      'Estado vigente y actualizado del pedido o consulta del cliente. Reemplazar completo cuando el cliente corrige cantidades.',
  };
  slotProperties.notas_adicionales = {
    type: 'string',
    description: 'Cualquier otro dato útil o preferencia que haya mencionado el cliente.',
  };
  slotProperties.nivel_diseno = {
    type: 'string',
    description: 'En estética/uñas: nivel de diseño clasificado (Nivel 1, Nivel 2, Nivel 3 o Nivel 4) o nombre del diseño elegido.',
  };
  slotProperties.duracion_estimada_min = {
    type: 'number',
    description: 'Duración estimada en minutos del servicio/diseño (ej: 45, 60, 75 o 90).',
  };
  if (isPromotorTenant(tenant)) {
    slotProperties.rubro_negocio = { type: 'string', description: 'Rubro o tipo de negocio del prospecto (ej: Mayorista de tecnología, Tienda de ropa, Consultorio).' };
    slotProperties.dolor_principal = { type: 'string', description: 'Cuello de botella principal mencionado por el comerciante.' };
    slotProperties.canales_activos = { type: 'string', description: 'Canales por donde atiende hoy el negocio (ej: WhatsApp, Instagram, Facebook, mostrador presencial).' };
    slotProperties.equipo_sedes = { type: 'string', description: 'Tamaño del equipo, áreas involucradas (ventas, administración, depósito, posventa) o cantidad de sucursales.' };
    slotProperties.sistema_catalogo = { type: 'string', description: 'Cómo gestionan hoy precios, stock, catálogo o agenda (ej: catálogo WhatsApp, planilla Excel, sistema propio).' };
    slotProperties.rotacion_volumen = { type: 'string', description: 'Volumen de consultas o frecuencia de rotación de stock/productos (ej: alta rotación semanal).' };
    slotProperties.resumen_meet = { type: 'string', description: 'Resumen ejecutivo en 2-3 puntos clave con todo lo importante a tener en cuenta antes del Meet para no arrancar de cero.' };
    slotProperties.plan_sugerido = { type: 'string', enum: ['Base', 'Profesional', 'Enterprise'], description: 'Plan interno sugerido según rubro, canales y equipo (para el panel, sin forzarlo en la charla antes del Meet).' };
    slotProperties.email_prospecto = { type: 'string', description: 'Correo electrónico del prospecto si lo compartió para recibir la propuesta PDF.' };
  }
  if (isInmoTenant(tenant)) {
    slotProperties.operacion = { type: 'string', enum: ['venta', 'pozo', 'alquiler', 'tasacion'], description: 'Tipo de operación buscada.' };
    slotProperties.presupuesto_usd = { type: 'number', description: 'Presupuesto numérico aproximado del cliente (en USD para compra/pozo o ARS para alquiler).' };
    slotProperties.moneda_presupuesto = { type: 'string', enum: ['USD', 'ARS'], description: 'Moneda del presupuesto informado.' };
    slotProperties.anticipo_disponible = { type: 'number', description: 'Monto de anticipo disponible si lo indicó.' };
    slotProperties.zona_interes = { type: 'string', description: 'Barrio, localidad o zona buscada.' };
    slotProperties.tipologia_ambientes = { type: 'string', description: 'Tipo de propiedad y ambientes (ej: Depto 2 amb, Casa 3 dorm).' };
    slotProperties.plazo_compra = { type: 'string', description: 'Urgencia o plazo estimado (ej: inmediato, 30 a 90 días, consultando).' };
    slotProperties.decisor = { type: 'string', description: 'Quién decide la operación (ej: titular, en pareja, inversor, tercero).' };
    slotProperties.propiedad_interes = { type: 'string', description: 'Propiedad o emprendimiento específico consultado.' };
    slotProperties.es_inversor = { type: 'boolean', description: 'true si busca inversión, varias unidades o compra cash VIP.' };
  }
  slotProperties.customer_name = {
    type: 'string',
    description: 'Nombre y/o apellido del cliente si lo mencionó.',
  };
  slotProperties.funnel_stage = {
    type: 'string',
    enum: ['nuevo', 'calificando', 'cotizado', 'derivado', 'vendido', 'frio'],
  };
  slotProperties.smart_tags = {
    type: 'array',
    items: { type: 'string' },
    description: 'Etiquetas cortas relevantes para CRM según el rubro y la consulta.',
  };

  const triggerCodes = triggers.map((t) => t.code).filter(Boolean).join(', ');
  const tools = [];

  if (modules.catalog_search !== false) {
    tools.push({
      type: 'function',
      function: {
        name: 'search_knowledge',
        description:
          'Busca productos, servicios, aranceles, precios reales, disponibilidad y políticas oficiales en la base de conocimiento del negocio. INVOCALA OBLIGATORIAMENTE antes de dar cualquier precio, disponibilidad o condición.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description:
                'Palabra clave principal a buscar. Dejar vacío "" para listar toda la base de ítems y políticas activas.',
            },
          },
          required: ['query'],
        },
      },
    });

    tools.push({
      type: 'function',
      function: {
        name: 'calculate_totals',
        description:
          'Calcula de forma exacta los subtotales por ítem y el total general de un presupuesto. INVOCALA OBLIGATORIAMENTE siempre que haya cantidades mayores a 1 o más de un producto antes de decir un total al cliente.',
        parameters: {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              description: 'Lista de ítems actuales del pedido con precio real obtenido de search_knowledge.',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string', description: 'Nombre y unidad exacta del catálogo.' },
                  quantity: { type: 'number', description: 'Cantidad pedida.' },
                  unit_price: { type: 'number', description: 'Precio unitario numérico real.' },
                },
                required: ['name', 'quantity', 'unit_price'],
              },
            },
            shipping_cost: {
              type: 'number',
              description: 'Costo de envío numérico si aplica (0 si no aplica o es gratis).',
            },
            discount_percent: {
              type: 'number',
              description: 'Porcentaje de descuento si aplica según política oficial (0 si no aplica).',
            },
            currency: {
              type: 'string',
              description: 'Moneda (ARS o USD).',
            },
          },
          required: ['items'],
        },
      },
    });

    if (channel === 'whatsapp') {
      tools.push({
        type: 'function',
        function: {
          name: 'generate_quote_pdf',
          description:
            'Genera un documento PDF oficial de presupuesto con los ítems calculados en calculate_totals y lo adjunta automáticamente en WhatsApp para que el cliente pueda reenviarlo o aprobarlo. INVOCALA después de calculate_totals cuando armes presupuestos de corralón/materiales, listas manuscritas o pedidos de varios productos.',
          parameters: {
            type: 'object',
            properties: {
              customer_name: { type: 'string', description: 'Nombre del cliente u obra si lo indicó.' },
              delivery_zone: { type: 'string', description: 'Barrio/localidad o "Retiro en local".' },
              validity_hours: { type: 'number', description: 'Horas de validez del presupuesto (por defecto 24).' },
              notes: { type: 'string', description: 'Aclaraciones: ítems no trabajados/faltantes, renglones dudosos o condiciones de flete.' },
            },
            required: [],
          },
        },
      });
    }
    if (channel === 'whatsapp' && isInmoTenant(tenant)) {
      tools.push({
        type: 'function',
        function: {
          name: 'send_property_sheet_pdf',
          description:
            'Genera y envía por WhatsApp la Ficha Comercial PDF oficial de una propiedad del catálogo con su descripción real y plan estimado de financiación o ingreso de alquiler. INVOCALA apenas el cliente pida PDF, ficha técnica, folleto, resumen para compartir con su familia o detalle completo de una unidad.',
          parameters: {
            type: 'object',
            properties: {
              external_sku_id: { type: 'string', description: 'SKU exacto de la propiedad obtenido de search_knowledge (preferido).' },
              property_title: { type: 'string', description: 'Título de la propiedad si no recordás el SKU.' },
              operation: { type: 'string', enum: ['venta', 'pozo', 'alquiler'], description: 'Operación de la unidad.' },
              down_payment_pct: { type: 'number', description: 'Porcentaje de anticipo (ej: 35).' },
              installments: { type: 'number', description: 'Cantidad de cuotas (ej: 36).' },
            },
            required: [],
          },
        },
      });
    }
  }

  if (isPromotorTenant(tenant)) {
    tools.push({
      type: 'function',
      function: {
        name: 'send_commercial_proposal',
        description:
          'Genera la Propuesta Comercial ejecutiva de 1 página en PDF (con el piloto de 20 días gratis, los planes Base $160.000 / Pro $295.000 / Enterprise $595.000 ARS y política de actualización) adaptada al rubro del prospecto, y la envía automáticamente por WhatsApp y/o por correo electrónico. INVOCALA al final de la charla cuando detectes interés real, te pidan presupuesto/propuesta o te dejen su mail.',
        parameters: {
          type: 'object',
          properties: {
            delivery_channel: {
              type: 'string',
              enum: ['whatsapp', 'email', 'both'],
              description: 'Dónde entregar la propuesta PDF: whatsapp (por defecto si está en WA), email (si pidió por correo y pasó su mail), o both (ambos).',
            },
            prospect_name: { type: 'string', description: 'Nombre del comerciante o dueño si lo indicó.' },
            business_vertical: { type: 'string', description: 'Rubro del negocio (ej: Negocio de ropa, Pizzería, Estética, Inmobiliaria).' },
            recommended_plan: { type: 'string', enum: ['Base', 'Profesional', 'Enterprise'], description: 'Plan recomendado según lo relevado.' },
            pain_summary: { type: 'string', description: 'Resumen de 1 línea del problema principal que quiere resolver.' },
            prospect_email: { type: 'string', description: 'Correo electrónico del prospecto (obligatorio si delivery_channel es email o both).' },
          },
          required: ['business_vertical', 'recommended_plan'],
        },
      },
    });
  }

  tools.push({
    type: 'function',
    function: {
      name: 'update_slots',
      description: `Guarda en la base los datos aportados por el cliente (${slotKeys.join(', ') || 'datos del caso'}, pedido_actual, nombre) y actualiza su etapa CRM. INVOCALA SIEMPRE que el cliente brinde o corrija cualquier dato.`,
      parameters: {
        type: 'object',
        properties: slotProperties,
      },
    },
  });

  if (modules.catalog_search !== false) {
    tools.push({
      type: 'function',
      function: {
        name: 'send_verified_media',
        description:
          'Marca imágenes verificadas de un ítem existente en la base para enviarlas al cliente. Nunca inventes URLs.',
        parameters: {
          type: 'object',
          properties: {
            external_sku_id: {
              type: 'string',
              description: 'Código external_sku_id devuelto por search_knowledge.',
            },
          },
          required: ['external_sku_id'],
        },
      },
    });
  }

  const enabledModules = getEnabledModules(tenant);

  // Herramienta exclusiva de Gastronomía (Comandas /arm-cocina)
  if (enabledModules.catalog_search && enabledModules.kitchen_kds) {
    tools.push({
      type: 'function',
      function: {
        name: 'create_order',
        description:
          'Registra una comanda/pedido real en la pantalla de cocina (/arm-cocina). INVOCALA OBLIGATORIAMENTE cuando el cliente confirme explícitamente su pedido (después de recibir el resumen y responder que sí). NUNCA la invoques mientras todavía preguntás si confirma.',
        parameters: {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              description: 'Ítems confirmados del pedido con cantidades, gustos/variantes y precios reales.',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string', description: 'Nombre del producto y gustos/variante.' },
                  qty: { type: 'number', description: 'Cantidad pedida.' },
                  unit_price: { type: 'number', description: 'Precio unitario.' },
                  line_total: { type: 'number', description: 'Subtotal de la línea.' },
                  notes: { type: 'string', description: 'Detalle o gustos (ej: 6 carne, 6 jyq).' },
                },
                required: ['name', 'qty'],
              },
            },
            items_summary: {
              type: 'string',
              description: 'Resumen legible de todos los ítems y gustos.',
            },
            subtotal: { type: 'number', description: 'Subtotal numérico sin envío.' },
            shipping_cost: { type: 'number', description: 'Costo de envío numérico (0 si retira o es gratis).' },
            discount_amount: { type: 'number', description: 'Descuento numérico (0 si no aplica).' },
            total_amount: { type: 'number', description: 'Total final exacto.' },
            currency: { type: 'string', description: 'Moneda (ARS o USD).' },
            fulfillment_type: {
              type: 'string',
              enum: ['delivery', 'pickup', 'table', 'service'],
              description: 'delivery = envío a domicilio, pickup = retiro por el local.',
            },
            delivery_address: {
              type: 'string',
              description: 'Dirección exacta (calle, altura y barrio) si es delivery.',
            },
            payment_method: {
              type: 'string',
              enum: ['efectivo', 'transferencia', 'mercadopago', 'tarjeta', 'otro'],
            },
            payment_cash_with: {
              type: 'number',
              description: 'Con cuánto abona en efectivo si lo indicó (para calcular vuelto).',
            },
            notes: {
              type: 'string',
              description: 'Aclaraciones para cocina/reparto (gustos, timbre, horarios, etc.).',
            },
          },
          required: ['items_summary', 'total_amount', 'fulfillment_type', 'payment_method'],
        },
      },
    });
    tools.push({
      type: 'function',
      function: {
        name: 'cancel_order',
        description:
          'Cancela/descarta el pedido pendiente o reciente del cliente cuando avisa que ya no va a pedir o cancela antes de abonar, para que no llegue a cocina.',
        parameters: {
          type: 'object',
          properties: {
            reason: { type: 'string', description: 'Motivo breve de la cancelación.' },
          },
          required: [],
        },
      },
    });
  }

  // Herramienta exclusiva de Agenda (/arm-agenda): SOLO Veterinaria, Estética/Salud y Servicios Técnicos
  if (isVirtualQueueEnabled(tenant)) {
    tools.push({
      type: 'function',
      function: {
        name: 'get_queue_status',
        description:
          'Consulta el estado REAL en vivo de la fila virtual de hoy (cuánta gente espera, tiempo estimado por barbero y si el cliente ya tiene número activo). INVOCALA antes de decir cuánta demora hay.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    });
    tools.push({
      type: 'function',
      function: {
        name: 'join_virtual_queue',
        description:
          'Anota al cliente en la fila virtual de hoy y entrega su número real por WhatsApp (o muestra el selector de barberos si el local tiene 2+ barberos y aún no eligió). INVOCALA cuando el cliente quiera sacar número, anotarse en la fila o venir a cortarse hoy.',
        parameters: {
          type: 'object',
          properties: {
            customer_name: { type: 'string', description: 'Nombre de pila REAL del cliente (OBLIGATORIO preguntarlo antes si todavía no se conoce; nunca pongas "Cliente").' },
            barber_preference: {
              type: 'string',
              description: 'Nombre del barbero elegido, "Cualquiera" si dijo el primero libre, o vacío si aún no eligió.',
            },
            service_title: { type: 'string', description: 'Servicio (ej: Corte, Corte y barba).' },
          },
          required: ['customer_name'],
        },
      },
    });
    tools.push({
      type: 'function',
      function: {
        name: 'leave_virtual_queue',
        description:
          'Saca al cliente de la fila virtual de hoy cuando avisa que ya no puede ir o quiere cancelar su número.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    });
  }

  const hasAppointments = isAppointmentsEnabled(tenant);
  if (hasAppointments) {
    const isVet = isVetTenant(tenant);
    const apProps = {
      customer_name: { type: 'string', description: 'Nombre del cliente/tutor.' },
      service_title: { type: 'string', description: 'Servicio exacto (ej: Baño y corte, Consulta clínica, Vacuna).' },
      starts_at_iso: {
        type: 'string',
        description: 'Fecha y hora exacta en formato ISO 8601 con zona Argentina -03:00 (ej: 2026-12-30T16:30:00-03:00).',
      },
      duration_min: { type: 'number', description: 'Duración estimada en minutos (30, 45, 60 o 90).' },
      professional_name: { type: 'string', description: 'Profesional, cancha o gabinete elegido (si aplica).' },
      notes: { type: 'string', description: 'Observaciones adicionales.' },
    };

    if (isVet) {
      apProps.pet_name = { type: 'string', description: 'Nombre de la mascota.' };
      apProps.pet_breed = { type: 'string', description: 'Raza o especie (ej: Bulldog francés, Mestizo, Gato).' };
      apProps.pet_weight_kg = { type: 'number', description: 'Peso aproximado en kg.' };
      apProps.needs_muzzle = { type: 'boolean', description: 'true si usa bozal o es reactivo/nervioso, false si es tranquilo.' };
      apProps.is_first_visit = { type: 'boolean', description: 'true si es primera vez, false si ya vino antes.' };
      apProps.special_notes = { type: 'string', description: 'Nudos, piel sensible, vacunas o indicaciones especiales.' };
      apProps.weight_confirmed_by_user = { type: 'boolean', description: 'true solo si ya repreguntaste y el cliente reconfirmó un peso atípico.' };
    }

    tools.push({
      type: 'function',
      function: {
        name: 'get_available_slots',
        description:
          'Consulta la agenda REAL del negocio (/arm-agenda) y devuelve horarios libres según días y horarios de atención, enviando además un botón interactivo "Elegir horario" por WhatsApp. INVOCALA OBLIGATORIAMENTE antes de proponer días u horarios al cliente. NUNCA inventes disponibilidad.',
        parameters: {
          type: 'object',
          properties: {
            service_title: { type: 'string', description: 'Servicio solicitado (ej: Baño y corte, Consulta).' },
            duration_min: { type: 'number', description: 'Duración estimada en minutos (30, 45, 60 o 90).' },
            days_ahead: { type: 'number', description: 'Cantidad de días hacia adelante a consultar (por defecto 4, máx 7).' },
            preferred_period: {
              type: 'string',
              enum: ['any', 'manana', 'tarde'],
              description: 'Filtrar por mañana (<13hs), tarde (>=13hs) o cualquiera (any).',
            },
            resource_name: {
              type: 'string',
              description: 'Profesional, cancha o gabinete elegido por el cliente (si el negocio tiene varios).',
            },
          },
          required: [],
        },
      },
    });

    tools.push({
      type: 'function',
      function: {
        name: 'book_appointment',
        description:
          'Guarda un turno o visita REAL en la agenda del negocio (/arm-agenda) y verifica disponibilidad horaria. INVOCALA OBLIGATORIAMENTE cuando el cliente haya confirmado día, hora y los datos mínimos del servicio. NUNCA digas que quedó agendado sin invocar esta herramienta primero. Si devuelve ok:true, NO llames escalate_to_human.',
        parameters: {
          type: 'object',
          properties: apProps,
          required: ['customer_name', 'service_title', 'starts_at_iso'],
        },
      },
    });
    tools.push({
      type: 'function',
      function: {
        name: 'cancel_appointment',
        description:
          'Cancela el turno confirmado o pendiente del cliente cuando lo solicita explícitamente ("no puedo ir", "cancelá mi turno"). Libera inmediatamente el horario en /arm-agenda.',
        parameters: {
          type: 'object',
          properties: {
            reason: { type: 'string', description: 'Motivo breve de la cancelación.' },
          },
          required: [],
        },
      },
    });

  }

  if (getTenantDepositConfig(tenant).enabled) {
    tools.push({
      type: 'function',
      function: {
        name: 'send_deposit_link',
        description:
          'Envía un botón nativo CTA URL ("Pagar seña") con el link oficial de Mercado Pago / cobro del negocio. Úsala cuando el cliente deba abonar una seña para dejar firme su turno o reserva.',
        parameters: {
          type: 'object',
          properties: {
            concept: { type: 'string', description: 'Breve concepto (ej: Seña cancha F5 #1, Seña sesión estética).' },
          },
          required: [],
        },
      },
    });
  }

  if (getTenantReviewUrl(tenant)) {
    tools.push({
      type: 'function',
      function: {
        name: 'send_review_gate',
        description:
          'Envía una encuesta rápida de 2 botones ("Excelente" / "Se puede mejorar") cuando el cliente agradece o finaliza conforme una atención. Solo si responde Excelente se le muestra el botón de Google Reviews; si responde Se puede mejorar se alerta al dueño sin exponer el link.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    });
  }

  if (channel === 'whatsapp' && getTenantFlowConfig(tenant)) {
    tools.push({
      type: 'function',
      function: {
        name: 'send_intake_flow',
        description:
          'Abre un formulario nativo de 1 pantalla dentro de WhatsApp (WhatsApp Flow) para capturar todos los datos iniciales del cliente en un solo paso sin varias preguntas. INVOCALA al inicio cuando el cliente quiera sacar un turno o pedir una visita y todavía falten sus datos.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    });
  }

  if (channel === 'whatsapp' && supportsLocationRequest(tenant)) {
    tools.push({
      type: 'function',
      function: {
        name: 'request_client_location',
        description:
          'Envía un botón nativo de WhatsApp ("Enviar ubicación") para que el cliente comparta su pin de GPS sin errores de tipeo. Úsala en servicios técnicos a domicilio, eventos/catering o entregas cuando necesites la dirección exacta.',
        parameters: {
          type: 'object',
          properties: {
            prompt_text: {
              type: 'string',
              description: 'Texto breve y amable que acompaña al botón de ubicación (máx. 140 caracteres).',
            },
          },
          required: [],
        },
      },
    });
  }

  tools.push({
    type: 'function',
    function: {
      name: 'escalate_to_human',
      description:
        'Pausa la IA en esta conversación y dispara la alerta real al dueño/local. Úsala para urgencias, reclamos o comprobantes de pago. Si el negocio tiene book_appointment activo y el turno ya quedó guardado en agenda, NO invoques escalate_to_human.',
      parameters: {
        type: 'object',
        properties: {
          priority: {
            type: 'string',
            enum: ['rojo', 'amarillo'],
          },
          reason: {
            type: 'string',
            description: triggerCodes
              ? `Código corto del motivo. Preferí uno de: ${triggerCodes}.`
              : 'Motivo corto de la derivación.',
          },
          summary_3_lines: {
            type: 'string',
            description:
              'Resumen concreto en máximo 3 líneas para el local: quién es, qué necesita y por qué se deriva.',
          },
        },
        required: ['priority', 'reason', 'summary_3_lines'],
      },
    },
  });

  return { tools, allowedSlotKeys: [...new Set([...slotKeys, 'pedido_actual', 'notas_adicionales', 'nivel_diseno', 'duracion_estimada_min', ...(isPromotorTenant(tenant) ? ['rubro_negocio', 'dolor_principal', 'canales_activos', 'equipo_sedes', 'sistema_catalogo', 'rotacion_volumen', 'resumen_meet', 'plan_sugerido', 'email_prospecto', 'propuesta_enviada_at'] : []), ...(isInmoTenant(tenant) ? ['operacion', 'presupuesto_usd', 'moneda_presupuesto', 'anticipo_disponible', 'zona_interes', 'tipologia_ambientes', 'plazo_compra', 'decisor', 'propiedad_interes', 'es_inversor'] : [])])] };
}

async function supabaseRest(env, table, { method = 'GET', params = null, body = null, prefer = null } = {}) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!baseUrl || !serviceKey) {
    throw new Error('Faltan variables SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en Cloudflare');
  }

  const queryStr = params ? `?${new URLSearchParams(params).toString()}` : '';
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };
  if (prefer) headers.Prefer = prefer;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);

  try {
    const res = await fetch(`${baseUrl}/rest/v1/${table}${queryStr}`, {
      method,
      signal: controller.signal,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });

    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }

    if (!res.ok) {
      const err = new Error(data?.message || `Supabase error ${res.status}`);
      err.status = res.status;
      err.code = data?.code;
      throw err;
    }

    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function isSupersededByNewerUserMessage(env, conversationId, currentMsgId) {
  if (!currentMsgId) return false;
  try {
    const rows = await supabaseRest(env, 'arm_messages', {
      params: {
        select: 'id',
        conversation_id: `eq.${conversationId}`,
        sender_type: 'eq.user',
        order: 'created_at.desc,id.desc',
        limit: '1',
      },
    });
    const latestId = rows?.[0]?.id || null;
    return Boolean(latestId && latestId !== currentMsgId);
  } catch {
    return false;
  }
}

async function waitForInFlightMediaAndCheckSupersede(env, conversationId, currentMsgId) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const recent = await supabaseRest(env, 'arm_messages', {
        params: {
          select: 'id,content,created_at',
          conversation_id: `eq.${conversationId}`,
          sender_type: 'eq.user',
          order: 'created_at.desc,id.desc',
          limit: '5',
        },
      });
      if (!Array.isArray(recent) || recent.length === 0) return { superseded: false };

      if (currentMsgId && recent[0].id !== currentMsgId) {
        return { superseded: true };
      }

      const nowMs = Date.now();
      const hasPendingMedia = recent.some((m) => {
        if (!String(m.content || '').startsWith(PROCESSING_PREFIX)) return false;
        const ageMs = nowMs - new Date(m.created_at).getTime();
        return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 12000;
      });

      if (!hasPendingMedia) return { superseded: false };
      await sleep(750);
    } catch {
      return { superseded: false };
    }
  }

  const supersededAfterWait = await isSupersededByNewerUserMessage(env, conversationId, currentMsgId);
  return { superseded: supersededAfterWait };
}

async function revertSoftHandoff(env, conversationId, contactId, lastHandoff, lastOrderId = null) {
  const nowIso = new Date().toISOString();
  await supabaseRest(env, 'arm_conversations', {
    method: 'PATCH',
    params: { id: `eq.${conversationId}` },
    body: { status: 'ai_active', updated_at: nowIso },
  }).catch(() => {});

  await supabaseRest(env, 'arm_contacts', {
    method: 'PATCH',
    params: { id: `eq.${contactId}` },
    body: { funnel_stage: 'cotizado' },
  }).catch(() => {});

  if (lastHandoff?.id) {
    await supabaseRest(env, 'arm_handoff_events', {
      method: 'DELETE',
      params: { id: `eq.${lastHandoff.id}` },
    }).catch(() => {});
  }

  if (lastOrderId) {
    await supabaseRest(env, 'arm_orders', {
      method: 'DELETE',
      params: { id: `eq.${lastOrderId}` },
    }).catch(() => {});
  }
}

async function analyzeIncomingMedia(env, tenant, media, candidateQueue) {
  const config = tenant.agent_config || {};
  const modules = config.modules_enabled || {};
  const guardrails = config.guardrails || {};
  const isAudio = media.type === 'audio';
  const caption = String(media.caption || '').trim();

  if (media.error === 'too_large') {
    return {
      text: isAudio
        ? '[El cliente envió un audio demasiado largo/pesado para procesarlo. Pedile amablemente que te lo resuma por escrito o en un audio más corto.]'
        : '[El cliente envió un archivo demasiado pesado (>7MB). Pedile que mande una captura más liviana o te escriba los datos.]',
      ok: false,
    };
  }

  if (!media.base64) {
    return {
      text: isAudio
        ? '[El cliente envió un audio pero no se pudo descargar. Pedile amablemente que te lo escriba en dos líneas.]'
        : caption
          ? `[El cliente adjuntó un archivo con texto "${caption}" pero no se pudo descargar la imagen. Evaluá pedir reenvío o derivar a humano.]`
          : '[El cliente envió una imagen/documento que no se pudo descargar. Pedile que la reenvíe o te escriba el detalle.]',
      ok: false,
    };
  }

  if (isAudio && modules.audio_transcription === false) {
    return {
      text: '[El cliente envió una nota de voz, pero la transcripción está desactivada para este negocio. Pedile amablemente que lo escriba.]',
      ok: false,
    };
  }

  if (!isAudio && modules.vision_lists_and_receipts === false) {
    return {
      text: caption
        ? `[El cliente adjuntó un archivo con el texto: "${caption}". La lectura automática de imágenes está desactivada; si es comprobante o lista compleja, derivá a humano.]`
        : '[El cliente envió una imagen o documento sin texto. La lectura automática está desactivada; derivá a un asesor humano si requiere revisión.]',
      ok: false,
    };
  }

  const cleanMime = String(media.mimeType || (isAudio ? 'audio/ogg' : 'image/jpeg'))
    .split(';')[0]
    .trim()
    .toLowerCase();

  const prompt = isAudio
    ? `Transcribí con máxima fidelidad al español argentino este audio de WhatsApp enviado por un cliente a "${tenant.name}" (rubro: ${tenant.vertical || 'general'}). Aunque el audio sea muy corto (1 a 3 segundos, ej. un barrio, "sí", "zona sur", "dale"), transcribilo exactamente respetando cantidades, monedas, barrios y modismos locales sin inventar. Respondé "[AUDIO_INAUDIBLE]" únicamente si es silencio absoluto o ruido sin ninguna palabra reconocible. Devolvé solo la transcripción.`
    : buildMediaVisionPrompt(tenant, guardrails);

  for (const model of candidateQueue) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    const genConfig = { temperature: 0.1 };
    if (/2\.5/.test(model)) {
      genConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    try {
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'x-goog-api-key': env.GEMINI_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inline_data: { mime_type: cleanMime, data: media.base64 } },
              ],
            },
          ],
          generationConfig: genConfig,
        }),
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const json = await res.json();
        const extracted = (json.candidates?.[0]?.content?.parts || [])
          .map((p) => p.text || '')
          .join('')
          .trim();

        if (extracted) {
          if (isAudio) {
            return {
              text:
                extracted === '[AUDIO_INAUDIBLE]'
                  ? '🎤 [Audio recibido: inaudible o sin voz clara. Pedile amablemente que lo repita o lo escriba.]'
                  : `🎤 [Audio transcrito]: ${extracted}`,
              ok: true,
              modelUsed: model,
            };
          }
          const header = caption
            ? `🖼️ [Archivo analizado · texto del cliente: "${caption}"]`
            : '🖼️ [Archivo analizado]';
          return {
            text: `${header}:\n${extracted}`,
            ok: true,
            modelUsed: model,
          };
        }
      } else {
        console.error('Gemini media error:', model, res.status, (await res.text()).slice(0, 220));
        if (![400, 404, 429, 503].includes(res.status)) {
          break;
        }
      }
    } catch (err) {
      clearTimeout(timeoutId);
      console.error('Gemini media exception:', model, err.name || err.message);
      continue;
    }
  }

  return {
    text: isAudio
      ? '[El cliente envió un audio, pero el servicio de transcripción falló temporalmente. Pedile amablemente que te lo escriba en dos líneas.]'
      : caption
        ? `[El cliente envió una imagen/documento con el texto "${caption}", pero no pudo analizarse visualmente en este momento. Evaluá responder por el texto o derivar a humano.]`
        : '[El cliente envió una imagen/documento sin texto y no pudo analizarse en este momento. Avisale que se lo pasás a alguien del local y usá escalate_to_human.]',
    ok: false,
  };
}

async function executeArmTool(env, toolName, args, ctx) {
  ctx.toolsCalled.push({ name: toolName, args });

  if (toolName === 'search_knowledge') {
    const rawQuery = String(args.query || '').trim();
    const words = rawQuery
      .toLowerCase()
      .split(/\s+/)
      .map((w) => sanitizePostgrestToken(w.replace(/[^a-z0-9áéíóúñ_-]/gi, ''), 40))
      .filter((w) => w.length >= 3)
      .slice(0, 4);

    const params = {
      select: 'external_sku_id,item_type,title,description,price,currency,stock_qty,metadata,media_urls',
      tenant_id: `eq.${ctx.tenantId}`,
      is_active: 'eq.true',
      limit: '15',
    };

    if (words.length > 0) {
      const clauses = words.map(
        (w) => `title.ilike.*${w}*,description.ilike.*${w}*,external_sku_id.ilike.*${w}*`
      );
      params.or = `(${clauses.join(',')})`;
    }

    const items = await supabaseRest(env, 'arm_knowledge_items', { params });
    if (!items || items.length === 0) {
      return JSON.stringify({
        found: false,
        message:
          'No se encontraron ítems para esa búsqueda en el catálogo oficial. Si ya revisaste toda la base (query "") y esa categoría o producto no existe, decile claramente al cliente que no trabajan ese producto/categoría.',
      });
    }
    return JSON.stringify({
      found: true,
      items,
      ...(isInmoTenant(ctx.tenant)
        ? {
            strict_note:
              'Usá ÚNICAMENTE los datos escritos en estos ítems. NUNCA asumas ni afirmes que una propiedad está en el barrio/ciudad que pidió el cliente (ej. Capital) si esa zona NO figura escrita en el título o descripción. NO inventes cochera, m², cocina ni placards. Si tiene fotos en media_urls usá send_verified_media; si pide ficha o PDF usá send_property_sheet_pdf.',
          }
        : {}),
    });
  }

  if (toolName === 'calculate_totals') {
    const rawItems = Array.isArray(args.items) ? args.items : [];
    const currency = String(args.currency || 'ARS').trim().toUpperCase() || 'ARS';
    const shipping = Number(args.shipping_cost);
    const shippingCost = Number.isFinite(shipping) && shipping > 0 ? shipping : 0;
    const discPct = Number(args.discount_percent);
    const discountPercent = Number.isFinite(discPct) && discPct > 0 ? Math.min(discPct, 100) : 0;

    const breakdown = [];
    let subtotal = 0;

    for (const it of rawItems) {
      const qty = Number(it?.quantity);
      const price = Number(it?.unit_price);
      if (!Number.isFinite(qty) || !Number.isFinite(price) || qty <= 0 || price < 0) continue;
      const lineTotal = Math.round(qty * price * 100) / 100;
      subtotal += lineTotal;
      breakdown.push({
        name: String(it?.name || 'Ítem').trim(),
        quantity: qty,
        unit_price: price,
        unit_price_formatted: formatMoney(price, currency),
        line_total: lineTotal,
        line_total_formatted: formatMoney(lineTotal, currency),
      });
    }

    const discountAmount = Math.round(subtotal * (discountPercent / 100) * 100) / 100;
    const grandTotal = Math.round((subtotal - discountAmount + shippingCost) * 100) / 100;

    ctx.lastCalculation = {
      currency,
      breakdown,
      subtotal,
      discountAmount,
      shippingCost,
      grandTotal,
    };

    return JSON.stringify({
      ok: true,
      currency,
      breakdown,
      subtotal,
      subtotal_formatted: formatMoney(subtotal, currency),
      discount_amount: discountAmount,
      discount_formatted: formatMoney(discountAmount, currency),
      shipping_cost: shippingCost,
      shipping_formatted: formatMoney(shippingCost, currency),
      grand_total: grandTotal,
      grand_total_formatted: formatMoney(grandTotal, currency),
    });
  }

  if (toolName === 'generate_quote_pdf') {
    const calc = ctx.lastCalculation;
    if (!calc || !Array.isArray(calc.breakdown) || calc.breakdown.length === 0) {
      return JSON.stringify({
        ok: false,
        error: 'Primero ejecutá calculate_totals con los ítems y precios reales antes de generar el PDF.',
      });
    }
    const validityHours = Number(args.validity_hours) || Number(ctx.tenant?.agent_config?.quote_validity_hours) || 24;
    const deliveryZone = String(
      args.delivery_zone ||
      ctx.collectedSlots?.direccion ||
      ctx.collectedSlots?.localidad ||
      ctx.collectedSlots?.zona ||
      ''
    ).trim();
    const customerName = String(args.customer_name || ctx.contactName || ctx.collectedSlots?.customer_name || 'Cliente').trim();

    const pdf = buildQuotePdfBuffer({
      tenantName: ctx.tenant?.name || 'Presupuesto',
      tenantVertical: ctx.tenant?.vertical || 'general',
      customerName,
      customerPhone: ctx.externalUserId || '',
      deliveryZone,
      validityHours,
      currency: calc.currency || 'ARS',
      items: calc.breakdown,
      subtotal: calc.subtotal,
      discountAmount: calc.discountAmount,
      shippingCost: calc.shippingCost,
      grandTotal: calc.grandTotal,
      notes: String(args.notes || '').trim(),
    });

    ctx.documentPayload = pdf;
    return JSON.stringify({
      ok: true,
      quote_number: pdf.quoteNumber,
      filename: pdf.filename,
      instruction:
        `Presupuesto PDF (${pdf.quoteNumber}) generado y encolado para enviarse automáticamente por WhatsApp debajo de tu mensaje. Mencioná brevemente el total (${formatMoney(calc.grandTotal, calc.currency)}) y avisá que le adjuntás el PDF oficial listo para reenviar o confirmar.`,
    });
  }

  if (toolName === 'send_commercial_proposal') {
    if (!isPromotorTenant(ctx.tenant)) {
      return JSON.stringify({ ok: false, error: 'Herramienta exclusiva para el agente EskalApp Promotor.' });
    }
    const delivery = ['whatsapp', 'email', 'both'].includes(args.delivery_channel) ? args.delivery_channel : 'whatsapp';
    const prospectName = String(args.prospect_name || ctx.contact?.full_name || 'Emprendedor').trim();
    const businessVertical = String(args.business_vertical || ctx.collectedSlots?.rubro_negocio || 'Tu negocio').trim();
    const recommendedPlan = ['Base', 'Profesional', 'Enterprise'].includes(args.recommended_plan)
      ? args.recommended_plan
      : (ctx.collectedSlots?.plan_sugerido || 'Profesional');
    const painSummary = String(args.pain_summary || ctx.collectedSlots?.dolor_principal || '').trim().slice(0, 220);
    const prospectEmail = String(args.prospect_email || ctx.collectedSlots?.email_prospecto || '').trim().toLowerCase();

    const pdf = buildEskalappProposalPdf({
      prospectName,
      businessVertical,
      recommendedPlan,
      painSummary,
      contactWhatsapp: ctx.tenant?.owner_whatsapp || '',
      website: 'eskalapp.com',
    });

    const isWaChannel = (ctx.channel || 'whatsapp') === 'whatsapp';
    let sentWa = false;
    let sentEmail = false;
    let emailNote = '';

    if (isWaChannel && (delivery === 'whatsapp' || delivery === 'both')) {
      ctx.documentPayload = pdf;
      sentWa = true;
    }

    if (delivery === 'email' || delivery === 'both') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(prospectEmail)) {
        return JSON.stringify({
          ok: false,
          needs_email: true,
          instruction: 'Pedile amablemente su dirección de correo electrónico para enviársela por mail (o decile que se la podés adjuntar ahora mismo por WhatsApp).',
        });
      }
      const mailRes = await sendProposalByEmail(env, {
        toEmail: prospectEmail,
        prospectName,
        businessVertical,
        recommendedPlan,
        pdfBytes: pdf.buffer,
        filename: pdf.filename,
      });
      if (mailRes.ok) {
        sentEmail = true;
        emailNote = `Enviada por email a ${prospectEmail}`;
      } else {
        // Fallback seguro: si aún no está cargada RESEND_API_KEY, adjuntar por WhatsApp y alertar al dueño para reenvío por mail
        if (isWaChannel && !ctx.documentPayload) {
          ctx.documentPayload = pdf;
          sentWa = true;
        }
        emailNote = `Email registrado (${prospectEmail}) · pendiente envío por correo (adjuntado por WA)`;
      }
    }

    const nowIso = new Date().toISOString();
    ctx.collectedSlots = {
      ...(ctx.collectedSlots || {}),
      rubro_negocio: businessVertical,
      plan_sugerido: recommendedPlan,
      ...(painSummary ? { dolor_principal: painSummary } : {}),
      ...(prospectEmail ? { email_prospecto: prospectEmail } : {}),
      propuesta_enviada_at: nowIso,
    };
    await supabaseRest(env, 'arm_conversations', {
      method: 'PATCH',
      params: { id: `eq.${ctx.conversationId}` },
      body: { collected_slots: ctx.collectedSlots, updated_at: nowIso },
    }).catch(() => {});

    // Registrar aviso informativo en bandeja + alerta al dueño por WhatsApp sin pausar al agente
    await sendPromotorOwnerAlert(env, ctx.tenant, {
      title: 'PROPUESTA PDF ENVIADA (INTERÉS REAL)',
      leadName: prospectName,
      leadPhone: ctx.externalUserId,
      businessVertical,
      recommendedPlan,
      painSummary,
      activeChannels: ctx.collectedSlots?.canales_activos || '',
      teamStructure: ctx.collectedSlots?.equipo_sedes || '',
      prospectEmail,
      channelNote: sentEmail && sentWa
        ? `PDF enviado por WhatsApp y Email (${prospectEmail})`
        : (sentEmail ? emailNote : (sentWa ? 'PDF adjuntado por WhatsApp' : emailNote)),
    }).catch(() => {});

    return JSON.stringify({
      ok: true,
      filename: pdf.filename,
      sent_whatsapp: sentWa,
      sent_email: sentEmail,
      prospect_email: prospectEmail || null,
      instruction: sentEmail && sentWa
        ? `Listo: la propuesta comercial PDF ya salió por correo a ${prospectEmail} y también va adjunta acá por WhatsApp. Invitalo ahora a elegir un horario para la demo de 15 minutos usando get_available_slots.`
        : (sentEmail
            ? `Listo: la propuesta comercial PDF ya fue enviada por correo a ${prospectEmail}. Invitalo a agendar una demo de 15 minutos con get_available_slots.`
            : `Listo: la propuesta comercial PDF quedó adjunta automáticamente acá por WhatsApp${prospectEmail ? ` (y anotamos su mail ${prospectEmail} para el equipo)` : ''}. Comentale brevemente que ahí tiene el piloto de 20 días gratis y los planes, y preguntale si quiere elegir horario para una demo de 15 minutos (get_available_slots).`),
    });
  }

  if (toolName === 'send_property_sheet_pdf') {
    if (!isInmoTenant(ctx.tenant)) {
      return JSON.stringify({ ok: false, error: 'Herramienta exclusiva para inmobiliarias.' });
    }
    const sku = String(args.external_sku_id || '').trim();
    const titleHint = String(args.property_title || ctx.collectedSlots?.propiedad_interes || '').trim();

    let prop = null;
    if (sku) {
      const rows = (await supabaseRest(env, 'arm_knowledge_items', {
        params: {
          select: 'external_sku_id,title,description,price,currency,metadata,media_urls',
          tenant_id: `eq.${ctx.tenantId}`,
          external_sku_id: `eq.${sanitizePostgrestToken(sku, 60)}`,
          is_active: 'eq.true',
          limit: '1',
        },
      }).catch(() => [])) || [];
      prop = rows[0] || null;
    }
    if (!prop) {
      const allProps = (await supabaseRest(env, 'arm_knowledge_items', {
        params: {
          select: 'external_sku_id,title,description,price,currency,metadata,media_urls',
          tenant_id: `eq.${ctx.tenantId}`,
          item_type: 'neq.policy',
          is_active: 'eq.true',
          limit: '20',
        },
      }).catch(() => [])) || [];
      if (titleHint) {
        const low = titleHint.toLowerCase();
        prop = allProps.find((p) => String(p.title || '').toLowerCase().includes(low.slice(0, 18))) || allProps[0] || null;
      } else {
        prop = allProps[0] || null;
      }
    }

    if (!prop) {
      return JSON.stringify({ ok: false, error: 'No encontré una propiedad activa en la cartera para armar la ficha.' });
    }

    const inmoCfg = getInmoConfig(ctx.tenant);
    const crm = ctx.collectedSlots?.inmo_crm || {};
    const op = String(
      args.operation ||
      prop.metadata?.operacion ||
      crm.operation ||
      (/alquil/i.test(prop.title) ? 'alquiler' : (/pozo/i.test(prop.title) ? 'pozo' : 'venta'))
    ).toLowerCase();

    const dealObj = {
      name: ctx.contactName || ctx.collectedSlots?.customer_name || 'Cliente',
      phone: ctx.externalUserId || '',
      operation: op,
      currency: prop.currency || (op === 'alquiler' ? 'ARS' : 'USD'),
      budget: Number(prop.price || crm.budget || 0),
      zone: prop.metadata?.zona || crm.zone || ctx.collectedSlots?.zona_interes || '',
      rooms: prop.metadata?.ambientes || crm.rooms || ctx.collectedSlots?.tipologia_ambientes || '',
      timing: crm.timing || ctx.collectedSlots?.plazo_compra || '',
      advisor: crm.advisor || '',
      property_title: prop.title,
      notes: prop.description || '',
    };

    const downPct = Number(args.down_payment_pct || prop.metadata?.anticipo_pct || inmoCfg.default_down_payment_pct || 35);
    const installments = Number(args.installments || prop.metadata?.cuotas || inmoCfg.default_installments || 36);
    const pdfBytes = buildPropertySheetPdf({
      tenantName: ctx.tenant?.name || 'Inmobiliaria',
      deal: dealObj,
      property: prop,
      downPct,
      installments,
      inmoCfg,
    });

    const safeFile = `Ficha-${String(prop.external_sku_id || prop.title || 'Propiedad').replace(/[^a-z0-9]+/gi, '-').slice(0, 32)}.pdf`;
    ctx.documentPayload = {
      buffer: pdfBytes,
      mimeType: 'application/pdf',
      filename: safeFile,
      caption: `${prop.title} — ${ctx.tenant?.name || 'Ficha Comercial'}`,
    };

    // Si además la propiedad tiene fotos cargadas, encolarlas también
    if (Array.isArray(prop.media_urls) && prop.media_urls.length > 0 && ctx.mediaQueue.length === 0) {
      ctx.mediaQueue.push(...prop.media_urls.slice(0, 3));
    }

    return JSON.stringify({
      ok: true,
      filename: safeFile,
      property_title: prop.title,
      photos_attached: Array.isArray(prop.media_urls) ? prop.media_urls.length : 0,
      instruction:
        `Ficha Comercial PDF ("${safeFile}") generada y encolada para enviarse por WhatsApp debajo de tu mensaje. Avisale con amabilidad que le adjuntás el PDF con todo el detalle real para que lo mire tranquilo o lo comparta con su familia, sin apurarlo.`,
    });
  }

  if (toolName === 'update_slots') {
    const incomingSlots = {};
    for (const key of ctx.allowedSlotKeys) {
      const val = args[key];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        incomingSlots[key] = typeof val === 'string' ? val.trim() : val;
      }
    }

    const mergedSlots = { ...ctx.collectedSlots, ...incomingSlots };
    if (isInmoTenant(ctx.tenant)) {
      const prevCrm = mergedSlots.inmo_crm && typeof mergedSlots.inmo_crm === 'object' ? { ...mergedSlots.inmo_crm } : {};
      const ic = ctx.tenant?.agent_config?.inmo_config || {};
      const op = String(mergedSlots.operacion || prevCrm.operation || 'venta').toLowerCase();
      const cur = String(mergedSlots.moneda_presupuesto || prevCrm.currency || (op === 'alquiler' ? 'ARS' : 'USD')).toUpperCase();
      const bud = Number(String(mergedSlots.presupuesto_usd ?? prevCrm.budget ?? '').replace(/[^\d]/g, '')) || 0;
      const minUsd = Number(ic.min_budget_usd || 40000);
      const minArs = Number(ic.min_rent_ars || 250000);
      const meetsFloor = op === 'tasacion' || bud === 0
        ? true
        : (op === 'alquiler' && cur === 'ARS' ? bud >= minArs : (cur === 'USD' ? bud >= minUsd : true));
      const hasNeed = Boolean(mergedSlots.zona_interes || mergedSlots.tipologia_ambientes || mergedSlots.propiedad_interes || prevCrm.zone);
      const hasTime = Boolean(mergedSlots.plazo_compra || prevCrm.timing);
      const hasAuth = Boolean(mergedSlots.decisor || prevCrm.authority) && !/tercero|averiguando|no\s+decid/i.test(String(mergedSlots.decisor || prevCrm.authority || ''));
      const score = (bud > 0 ? (meetsFloor ? 35 : 15) : 0) + (hasNeed ? 25 : 0) + (hasTime ? 20 : 0) + (hasAuth ? 20 : 0);
      const qualified = score >= 70 && meetsFloor;
      const prevStage = prevCrm.stage || 'consulta';
      const nextStage = ['visita', 'negociacion', 'cerrado'].includes(prevStage)
        ? prevStage
        : (qualified ? 'calificado' : (score >= 25 ? 'calificando' : prevStage));

      const capiEvents = Array.isArray(prevCrm.capi_events) ? [...prevCrm.capi_events] : [];
      if (qualified && !capiEvents.some((e) => e.event_name === 'Lead')) {
        const capiRes = await sendMetaCapiEvent(ctx.tenant, {
          eventName: 'Lead',
          phone: ctx.externalUserId,
          fullName: args.customer_name || ctx.contactName || '',
          value: bud,
          currency: cur,
          operation: op,
          zone: mergedSlots.zona_interes || prevCrm.zone || '',
          propertyTitle: mergedSlots.propiedad_interes || prevCrm.property_title || '',
          bantScore: score,
        }).catch(() => ({ ok: false }));
        if (capiRes?.ok) {
          capiEvents.push({ event_name: 'Lead', event_id: capiRes.event_id, sent_at: capiRes.sent_at });
        }
      }
      let assignedAdvisor = String(prevCrm.advisor || '').trim();
      let assignedAdvisorPhone = '';
      const fullInmoCfg = getInmoConfig(ctx.tenant);
      if ((qualified || score >= 50) && !assignedAdvisor && fullInmoCfg.round_robin_enabled && fullInmoCfg.advisors_directory.length > 0) {
        const picked = pickNextAdvisorForOperation(fullInmoCfg, op, '');
        if (picked?.advisor) {
          assignedAdvisor = picked.advisor.name;
          assignedAdvisorPhone = picked.advisor.phone || '';
          const prevTenantCfg = ctx.tenant?.agent_config && typeof ctx.tenant.agent_config === 'object' ? ctx.tenant.agent_config : {};
          const prevTenantInmo = prevTenantCfg.inmo_config && typeof prevTenantCfg.inmo_config === 'object' ? prevTenantCfg.inmo_config : {};
          await supabaseRest(env, 'arm_tenants', {
            method: 'PATCH',
            params: { id: `eq.${ctx.tenantId}` },
            body: {
              agent_config: { ...prevTenantCfg, inmo_config: { ...prevTenantInmo, rr_index: picked.nextIndex } },
              updated_at: new Date().toISOString(),
            },
          }).catch(() => {});
        }
      }

      let advisorAlertedAt = prevCrm.advisor_alerted_at || '';
      if (qualified && !advisorAlertedAt) {
        const sentAdv = await sendInmoAdvisorWaAlert(env, ctx.tenant, {
          title: (Boolean(mergedSlots.es_inversor || prevCrm.is_vip || (cur === 'USD' && bud >= 200000)) ? 'LEAD VIP CALIFICADO' : 'LEAD CALIFICADO BANT'),
          leadName: args.customer_name || ctx.contactName || 'Interesado',
          leadPhone: ctx.externalUserId,
          operation: op,
          budget: bud,
          currency: cur,
          zone: mergedSlots.zona_interes || prevCrm.zone || '',
          propertyTitle: mergedSlots.propiedad_interes || prevCrm.property_title || '',
          bantScore: score,
          isVip: Boolean(mergedSlots.es_inversor || prevCrm.is_vip || (cur === 'USD' && bud >= 200000)),
          advisorName: assignedAdvisor,
          overrideTargetWa: assignedAdvisorPhone,
        }).catch(() => false);
        if (sentAdv) advisorAlertedAt = new Date().toISOString();
      }

      mergedSlots.inmo_crm = {
        ...prevCrm,
        client_name: args.customer_name || ctx.contactName || prevCrm.client_name || '',
        stage: nextStage,
        operation: op,
        currency: cur,
        budget: bud,
        down_payment: Number(String(mergedSlots.anticipo_disponible ?? prevCrm.down_payment ?? '').replace(/[^\d]/g, '')) || 0,
        zone: mergedSlots.zona_interes || prevCrm.zone || '',
        rooms: mergedSlots.tipologia_ambientes || prevCrm.rooms || '',
        timing: mergedSlots.plazo_compra || prevCrm.timing || '',
        authority: mergedSlots.decisor || prevCrm.authority || '',
        property_title: mergedSlots.propiedad_interes || prevCrm.property_title || '',
        is_vip: Boolean(mergedSlots.es_inversor || prevCrm.is_vip || (cur === 'USD' && bud >= 200000)),
        bant_score: score,
        meets_floor: meetsFloor,
        ...(assignedAdvisor ? { advisor: assignedAdvisor } : {}),
        capi_events: capiEvents.slice(-8),
        ...(advisorAlertedAt ? { advisor_alerted_at: advisorAlertedAt } : {}),
      };
    }
    ctx.collectedSlots = mergedSlots;

    await supabaseRest(env, 'arm_conversations', {
      method: 'PATCH',
      params: { id: `eq.${ctx.conversationId}` },
      body: {
        collected_slots: mergedSlots,
        updated_at: new Date().toISOString(),
      },
    });

    const contactUpdate = { last_interaction_at: new Date().toISOString() };
    if (args.customer_name) { contactUpdate.full_name = String(args.customer_name).trim(); ctx.contactName = contactUpdate.full_name; }
    const customerType = args.tipo_cliente || args.customer_type;
    if (customerType) contactUpdate.customer_type = String(customerType).trim();
    if (args.funnel_stage) contactUpdate.funnel_stage = args.funnel_stage;
    if (Array.isArray(args.smart_tags) && args.smart_tags.length > 0) {
      contactUpdate.smart_tags = args.smart_tags;
    }
    if (isPromotorTenant(ctx.tenant)) {
      const brief = buildPromotorMeetBrief(mergedSlots, args.customer_name || ctx.contactName || '');
      if (brief) contactUpdate.memory_summary = brief;
    }

    await supabaseRest(env, 'arm_contacts', {
      method: 'PATCH',
      params: { id: `eq.${ctx.contactId}` },
      body: contactUpdate,
    });

    return JSON.stringify({ ok: true, collected_slots: mergedSlots });
  }

  if (toolName === 'send_verified_media') {
    const sku = String(args.external_sku_id || '').trim();
    const rows = await supabaseRest(env, 'arm_knowledge_items', {
      params: {
        select: 'title,media_urls',
        tenant_id: `eq.${ctx.tenantId}`,
        external_sku_id: `eq.${sanitizePostgrestToken(sku, 60)}`,
        limit: '1',
      },
    });

    const item = rows?.[0];
    if (!item || !item.media_urls || item.media_urls.length === 0) {
      return JSON.stringify({
        sent: false,
        message: 'Este ítem todavía no tiene fotos cargadas en el sistema.',
      });
    }

    ctx.mediaQueue.push(...item.media_urls);
    return JSON.stringify({ sent: true, count: item.media_urls.length, title: item.title });
  }

  if (toolName === 'get_queue_status') {
    if (!isVirtualQueueEnabled(ctx.tenant)) {
      return JSON.stringify({ ok: false, note: 'La fila virtual no está activa en este negocio.' });
    }
    const qDate = getTodayArgentinaDate();
    const qCfg = getQueueConfig(ctx.tenant);
    const tickets = (await supabaseRest(env, 'arm_queue_tickets', {
      params: {
        select: 'id,ticket_number,customer_name,customer_phone,barber_preference,assigned_barber,status',
        tenant_id: `eq.${ctx.tenantId}`,
        queue_date: `eq.${qDate}`,
        order: 'ticket_number.asc',
        limit: '120',
      },
    }).catch(() => [])) || [];

    const stats = getTodayQueueStats(tickets, qCfg);
    const waiting = tickets.filter((t) => t.status === 'waiting');
    const activeChair = tickets.filter((t) => t.status === 'called' || t.status === 'in_chair');
    const myTicket = tickets.find(
      (t) => t.customer_phone && t.customer_phone === ctx.externalUserId && ['waiting', 'called', 'in_chair'].includes(t.status)
    );

    if (myTicket && myTicket.status === 'waiting') {
      const pos = computeTicketAheadAndEta(waiting, myTicket, qCfg, activeChair.length);
      ctx.interactivePayload = buildQueueTicketButtonsInteractive(myTicket, ctx.tenant.name || 'el local', pos.ahead, pos.etaMin, qCfg.notify_when_ahead, qCfg.profile);
      ctx.suppressTextBubble = true;
      return JSON.stringify({
        ok: true,
        has_active_ticket: true,
        ticket_number: myTicket.ticket_number,
        ahead: pos.ahead,
        eta_min: pos.etaMin,
        active_chairs: activeChair.map((a) => `#${a.ticket_number} (${a.assigned_barber || 'en silla'})`),
        instruction: 'Se enviará la tarjeta interactiva con su posición actual (sin texto redundante).',
      });
    }

    return JSON.stringify({
      ok: true,
      has_active_ticket: Boolean(myTicket),
      my_status: myTicket?.status || null,
      my_ticket_number: myTicket?.ticket_number || null,
      waiting_count: stats.waiting_count,
      est_wait_min: stats.est_wait_min,
      barbers: qCfg.barbers,
      per_barber_waiting: stats.per_barber,
      instruction: 'Informale brevemente la espera real de hoy y ofrecele anotarlo ahora mismo en la fila virtual.',
    });
  }

  if (toolName === 'join_virtual_queue') {
    if (!isVirtualQueueEnabled(ctx.tenant)) {
      return JSON.stringify({ ok: false, note: 'La fila virtual no está activa en este negocio.' });
    }
    const qDate = getTodayArgentinaDate();
    const qCfg = getQueueConfig(ctx.tenant);
    const chosenBarber = String(args.barber_preference || '').trim();
    const rawArgName = String(args.customer_name || '').trim();
    const customerName = hasRealCustomerName(rawArgName)
      ? rawArgName
      : (hasRealCustomerName(ctx.contactName) ? String(ctx.contactName).trim() : '');
    const serviceTitle = String(args.service_title || qCfg.default_service || 'Corte').trim();

    if (!customerName) {
      // Guardar intención pendiente para que apenas responda su nombre entre directo a la fila
      const nextSlots = {
        ...ctx.collectedSlots,
        pending_queue_join: true,
        pending_queue_barber: chosenBarber || '',
        pending_queue_service: serviceTitle,
      };
      ctx.collectedSlots = nextSlots;
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${ctx.conversationId}` },
        body: { collected_slots: nextSlots, updated_at: new Date().toISOString() },
      }).catch(() => {});
      return JSON.stringify({
        ok: false,
        needs_name: true,
        instruction:
          'Todavía no sabés el nombre del cliente. NO lo anotes como "Cliente": pedile su nombre de pila en 1 línea amable y directa para sumarlo a la fila (ej: "¿Cómo es tu nombre así te anoto en la fila?").',
      });
    }

    ctx.contactName = customerName;
    await supabaseRest(env, 'arm_contacts', {
      method: 'PATCH',
      params: { id: `eq.${ctx.contactId}` },
      body: { full_name: customerName, last_interaction_at: new Date().toISOString() },
    }).catch(() => {});

    const tickets = (await supabaseRest(env, 'arm_queue_tickets', {
      params: {
        select: 'id,ticket_number,customer_name,customer_phone,barber_preference,status',
        tenant_id: `eq.${ctx.tenantId}`,
        queue_date: `eq.${qDate}`,
        status: 'in.(waiting,called,in_chair)',
        order: 'ticket_number.asc',
        limit: '100',
      },
    }).catch(() => [])) || [];

    // Si ya tiene turno activo hoy, devolverlo sin duplicar
    const existing = tickets.find((t) => t.customer_phone && t.customer_phone === ctx.externalUserId);
    if (existing) {
      if (!hasRealCustomerName(existing.customer_name) && hasRealCustomerName(customerName)) {
        existing.customer_name = customerName;
        await supabaseRest(env, 'arm_queue_tickets', {
          method: 'PATCH',
          params: { id: `eq.${existing.id}` },
          body: { customer_name: customerName, updated_at: new Date().toISOString() },
        }).catch(() => {});
      }
      if (existing.status === 'called' || existing.status === 'in_chair') {
        return JSON.stringify({
          ok: true,
          already_called: true,
          ticket_number: existing.ticket_number,
          instruction: `Su Turno #${existing.ticket_number} ya fue llamado. Avisale en 1 línea que ya es su turno y puede pasar directo.`,
        });
      }
      const waiting = tickets.filter((t) => t.status === 'waiting');
      const busyCount = tickets.filter((t) => t.status === 'called' || t.status === 'in_chair').length;
      const pos = computeTicketAheadAndEta(waiting, existing, qCfg, busyCount);
      ctx.interactivePayload = buildQueueTicketButtonsInteractive(existing, ctx.tenant.name || 'el local', pos.ahead, pos.etaMin, qCfg.notify_when_ahead, qCfg.profile);
      ctx.suppressTextBubble = true;
      return JSON.stringify({
        ok: true,
        already_in_queue: true,
        ticket_number: existing.ticket_number,
        ahead: pos.ahead,
        eta_min: pos.etaMin,
        instruction: 'Ya tiene un número activo hoy; se enviará la tarjeta interactiva con su posición actual (sin texto redundante).',
      });
    }

    // Si el local tiene 2+ barberos y el cliente todavía no eligió preferencia, mostrar selector nativo
    if (qCfg.barbers.length >= 2 && !chosenBarber) {
      const stats = getTodayQueueStats(tickets, qCfg);
      ctx.interactivePayload = buildQueueBarberPickerInteractive(ctx.tenant.name || 'el local', qCfg, stats);
      return JSON.stringify({
        ok: true,
        needs_barber_selection: true,
        waiting_count: stats.waiting_count,
        est_wait_min: stats.est_wait_min,
        instruction: 'Se enviará automáticamente el botón "Elegir barbero" con la espera real de cada uno. Invitá al cliente en 1 línea a elegir quién lo atiende (o "El primero libre").',
      });
    }

    const res = await createQueueTicket(env, ctx.tenant, {
      customerName,
      customerPhone: ctx.externalUserId || null,
      conversationId: ctx.conversationId,
      barberPreference: chosenBarber || 'Cualquiera',
      serviceTitle,
      source: 'whatsapp',
    });

    ctx.interactivePayload = buildQueueTicketButtonsInteractive(
      res.ticket,
      ctx.tenant.name || 'el local',
      res.ahead,
      res.etaMin,
      qCfg.notify_when_ahead,
      qCfg.profile
    );
    ctx.suppressTextBubble = true;

    return JSON.stringify({
      ok: true,
      ticket_number: res.ticket.ticket_number,
      customer_name: res.ticket.customer_name,
      ahead: res.ahead,
      eta_min: res.etaMin,
      instruction: 'Turno creado y tarjeta completa encolada. Devolvé una confirmación mínima (se enviará directamente la tarjeta interactiva sin duplicar texto).',
    });
  }

  if (toolName === 'leave_virtual_queue') {
    const qDate = getTodayArgentinaDate();
    const active = (await supabaseRest(env, 'arm_queue_tickets', {
      params: {
        select: 'id,ticket_number',
        tenant_id: `eq.${ctx.tenantId}`,
        queue_date: `eq.${qDate}`,
        customer_phone: `eq.${ctx.externalUserId}`,
        status: 'in.(waiting,called)',
        limit: '3',
      },
    }).catch(() => [])) || [];
    if (!active.length) {
      return JSON.stringify({ ok: false, message: 'No encontré ningún número activo tuyo en la fila de hoy.' });
    }
    const nowIso = new Date().toISOString();
    for (const t of active) {
      await supabaseRest(env, 'arm_queue_tickets', {
        method: 'PATCH',
        params: { id: `eq.${t.id}` },
        body: { status: 'cancelled', updated_at: nowIso },
      }).catch(() => {});
    }
    await notifyUpcomingInQueue(env, ctx.tenant, qDate).catch(() => {});
    return JSON.stringify({
      ok: true,
      cancelled_ticket: active[0].ticket_number,
      instruction: 'Lugar liberado con éxito. Agradecé al cliente por avisar y decile que cuando quiera puede volver a anotarse.',
    });
  }

  // NUEVA HERRAMIENTA v24: Leer disponibilidad real de arm_appointments + armar Lista Interactiva WhatsApp
  if (toolName === 'get_available_slots') {
    if (!ctx.appointmentsEnabled) {
      return JSON.stringify({ ok: false, note: 'El módulo de agenda no corresponde a este rubro.' });
    }

    // Candado condicional BANT para Inmobiliarias (v52): si está activo y el presupuesto no alcanza el mínimo, NO mostrar horarios todavía
    if (isInmoTenant(ctx.tenant)) {
      const ic = ctx.tenant?.agent_config?.inmo_config || {};
      const crm = ctx.collectedSlots?.inmo_crm || {};
      const op = String(crm.operation || ctx.collectedSlots?.operacion || 'venta').toLowerCase();
      if (ic.require_bant_for_visit !== false && op !== 'tasacion') {
        const bud = Number(crm.budget || 0);
        if (bud > 0 && crm.meets_floor === false) {
          return JSON.stringify({
            ok: false,
            bant_locked: true,
            instruction:
              'El presupuesto indicado está por debajo del piso configurado para coordinar visita presencial en esta unidad. NO agendes visita todavía: explicale con cordialidad el valor real y ofrecé alternativas acordes de la cartera (ej. unidades en pozo financiadas o en otro rango).',
          });
        }
      }
    }

    // Prioridad v32: si hay WhatsApp Flow configurado y el cliente aún no completó el formulario (y no está reprogramando), enviar el Flow primero
    const flowCfg = ctx.channel === 'whatsapp' ? getTenantFlowConfig(ctx.tenant) : null;
    const isRescheduling = ctx.collectedSlots?.booking_state === 'confirmed' || Boolean(ctx.collectedSlots?.active_appointment_id);
    if (flowCfg && !ctx.collectedSlots?.flow_completed_at && !isRescheduling) {
      ctx.interactivePayload = buildWhatsAppFlowInteractive(flowCfg, ctx.conversationId);
      return JSON.stringify({
        ok: true,
        flow_queued_first: true,
        instruction:
          'Este negocio usa Formulario Nativo (WhatsApp Flow) antes de elegir horario. Se enviará automáticamente el botón del formulario debajo de tu respuesta. Invitá al cliente en 1 línea breve a tocar el botón para completar sus datos y ver los horarios reales (NO hagas preguntas de raza/peso/datos por texto ni inventes horarios).',
      });
    }

    const rawSrvTitle = String(args.service_title || ctx.collectedSlots?.pedido_actual || '').trim();
    const serviceTitle = isPromotorTenant(ctx.tenant)
      ? buildPromotorCleanDemoTitle(ctx.collectedSlots, rawSrvTitle)
      : rawSrvTitle;
    const defaultDur = isPromotorTenant(ctx.tenant) ? 30 : 60;
    const durationMin = Math.min(180, Math.max(20, Math.round(Number(args.duration_min) || defaultDur)));
    const daysAhead = Math.min(7, Math.max(1, Math.round(Number(args.days_ahead) || 4)));
    const preferredPeriod = ['manana', 'tarde', 'any'].includes(args.preferred_period)
      ? args.preferred_period
      : 'any';
    const tenantResources = getTenantResources(ctx.tenant);
    const chosenResource = String(args.resource_name || ctx.collectedSlots?.selected_resource || '').trim();

    // Fase 3: si el negocio tiene 2+ profesionales/canchas/gabinetes y aún no eligió, mandar selector previo
    if (tenantResources.length >= 2 && !chosenResource) {
      ctx.interactivePayload = buildResourcePickerInteractive(ctx.tenant?.name || 'el local', tenantResources);
      return JSON.stringify({
        ok: true,
        needs_resource_selection: true,
        resources: tenantResources,
        instruction:
          'Se enviará automáticamente el botón "Elegir opción" con los profesionales/espacios disponibles. Invitá al cliente en 1 línea a elegir con quién o dónde prefiere atenderse para mostrarle los horarios reales.',
      });
    }

    await expireStalePendingAppointments(env, ctx.tenantId);

    // Habilitar selección de horario en esta sesión (desbloquea el picker si pidió reprogramar)
    ctx.collectedSlots = {
      ...ctx.collectedSlots,
      booking_state: 'awaiting_slot',
      booking_unlocked_at: new Date().toISOString(),
      duracion_estimada_min: durationMin,
    };
    await supabaseRest(env, 'arm_conversations', {
      method: 'PATCH',
      params: { id: `eq.${ctx.conversationId}` },
      body: { collected_slots: ctx.collectedSlots, updated_at: new Date().toISOString() },
    }).catch(() => {});

    const nowIso = new Date().toISOString();
    let booked = [];
    try {
      booked = (await supabaseRest(env, 'arm_appointments', {
        params: {
          select: 'id,starts_at,duration_min,status,professional_name',
          tenant_id: `eq.${ctx.tenantId}`,
          starts_at: `gte.${nowIso}`,
          order: 'starts_at.asc',
          limit: '150',
        },
      })) || [];
    } catch (err) {
      console.error('Error leyendo arm_appointments:', err.message);
    }

    const slots = computeAvailableSlots(ctx.tenant, booked, {
      daysAhead,
      durationMin,
      preferredPeriod,
      maxSlots: 10,
      resourceName: chosenResource,
    });

    if (slots.length === 0) {
      return JSON.stringify({
        ok: true,
        available_count: 0,
        slots: [],
        instruction: 'No hay horarios libres en esa ventana. Preguntale al cliente si prefiere probar otra franja o más días adelante.',
      });
    }

    ctx.interactivePayload = buildWhatsAppSlotsInteractive(isPromotorTenant(ctx.tenant) ? 'EskalApp' : (ctx.tenant?.name || 'el local'), serviceTitle, slots, isPromotorTenant(ctx.tenant));

    return JSON.stringify({
      ok: true,
      available_count: slots.length,
      interactive_button_queued: true,
      slots: slots.map((s) => ({
        day: s.day_label,
        time: s.time_label,
        starts_at_iso: s.starts_at_iso,
      })),
      instruction: isPromotorTenant(ctx.tenant)
        ? `Se enviará automáticamente el botón interactivo "Elegir horario" debajo de tu respuesta. Invitá al cliente en tono cercano a tocar el botón "Elegir horario" para agendar el Meet (NUNCA digas "Google Meet").${ctx.collectedSlots?.propuesta_enviada_at ? '' : ' Aprovechá este mismo mensaje para ofrecerle brevemente enviarle también la propuesta comercial (por acá en PDF o por mail, pidiéndole su correo si prefiere mail) para que la vaya mirando antes del Meet.'} NO invoques escalate_to_human.`
        : 'Se enviará automáticamente el botón interactivo "Elegir horario" con estos turnos reales debajo de tu respuesta. Mencioná brevemente 2 o 3 opciones destacadas e invitá al cliente a tocar el botón "Elegir horario" (o decirte cuál prefiere). NO invoques escalate_to_human.',
    });
  }

  // NUEVA HERRAMIENTA v2.6: Agendamiento real en arm_appointments (solo rubros con agenda)
  if (toolName === 'book_appointment') {
    if (!ctx.appointmentsEnabled) {
      return JSON.stringify({
        ok: false,
        note: 'El módulo de agenda no corresponde a este rubro.',
      });
    }

    const isVet = isVetTenant(ctx.tenant);
    const customerName = String(args.customer_name || ctx.contactName || 'Cliente').trim().slice(0, 120);
    const rawBaTitle = String(args.service_title || 'Turno').trim().slice(0, 140);
    const serviceTitle = isPromotorTenant(ctx.tenant) ? buildPromotorCleanDemoTitle(ctx.collectedSlots, rawBaTitle) : rawBaTitle;
    const startsAtRaw = String(args.starts_at_iso || '').trim();
    const durationMin = Math.min(240, Math.max(15, Math.round(Number(args.duration_min) || 45)));

    const startMs = new Date(startsAtRaw).getTime();
    if (!Number.isFinite(startMs)) {
      return JSON.stringify({
        ok: false,
        error: 'Fecha/hora inválida. Enviá starts_at_iso en formato ISO 8601 con zona -03:00 (ej: 2026-12-30T16:30:00-03:00).',
      });
    }

    // Chequeo suave de peso atípico en Veterinaria antes de agendar
    const weightNum = Number(args.pet_weight_kg);
    const weightKg = Number.isFinite(weightNum) && weightNum > 0 ? weightNum : null;
    if (isVet && weightKg && args.weight_confirmed_by_user !== true) {
      const sanity = checkWeightSanity(args.pet_breed || serviceTitle, weightKg);
      if (!sanity.ok) {
        return JSON.stringify({
          ok: false,
          needs_weight_confirmation: true,
          warning: sanity.warning,
          instruction: 'NO agendes todavía: repreguntá con tacto al cliente si el peso es correcto o fue un error de tipeo/audio antes de cerrar el turno.',
        });
      }
    }

    await expireStalePendingAppointments(env, ctx.tenantId);
    const endMs = startMs + durationMin * 60000;
    const winFrom = new Date(startMs - 6 * 3600000).toISOString();
    const winTo = new Date(endMs + 6 * 3600000).toISOString();

    try {
      const chosenResource = String(args.professional_name || ctx.collectedSlots?.selected_resource || '').trim();
      const nearby = (await supabaseRest(env, 'arm_appointments', {
        params: {
          select: 'id,customer_name,service_title,starts_at,duration_min,status,professional_name',
          tenant_id: `eq.${ctx.tenantId}`,
          starts_at: `gte.${winFrom}`,
        },
      })) || [];

      const conflict = nearby.find((ap) => {
        if (ap.status === 'cancelled' || ap.status === 'no_show') return false;
        if (chosenResource && ap.professional_name && ap.professional_name.toLowerCase() !== chosenResource.toLowerCase()) {
          return false;
        }
        const s = new Date(ap.starts_at).getTime();
        const e = s + (Number(ap.duration_min || 30) * 60000);
        return startMs < e && endMs > s;
      });

      if (conflict) {
        return JSON.stringify({
          ok: false,
          conflict: true,
          message: `Esa franja ya está ocupada (${conflict.service_title}). Ofrecele al cliente otro horario cercano disponible.`,
        });
      }

      const nowIso = new Date().toISOString();
      const apRow = {
        tenant_id: ctx.tenantId,
        customer_name: customerName,
        customer_phone: ctx.externalUserId || null,
        service_title: serviceTitle,
        professional_name: chosenResource ? chosenResource.slice(0, 80) : null,
        starts_at: new Date(startMs).toISOString(),
        duration_min: durationMin,
        status: 'confirmed',
        source: 'whatsapp',
        notes: (isPromotorTenant(ctx.tenant) ? (buildPromotorMeetBrief(ctx.collectedSlots, customerName) || String(args.notes || '').trim()) : String(args.notes || '').trim()).slice(0, 800) || null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      if (isVet) {
        apRow.pet_name = String(args.pet_name || '').trim().slice(0, 80) || null;
        apRow.pet_breed = String(args.pet_breed || '').trim().slice(0, 80) || null;
        apRow.pet_weight_kg = weightKg;
        apRow.pet_size = inferPetSize(weightKg);
        apRow.needs_muzzle = typeof args.needs_muzzle === 'boolean' ? args.needs_muzzle : null;
        apRow.is_first_visit = typeof args.is_first_visit === 'boolean' ? args.is_first_visit : null;
        apRow.special_notes = String(args.special_notes || '').trim().slice(0, 300) || null;
        apRow.conversation_id = ctx.conversationId;
      }

      const created = await supabaseRest(env, 'arm_appointments', {
        method: 'POST',
        prefer: 'return=representation',
        body: apRow,
      });

      const saved = Array.isArray(created) ? created[0] : apRow;
      ctx.lastAppointmentId = saved?.id || null;
      await pushCalendarWebhook(ctx.tenant, 'confirmed', saved).catch(() => {});
      if (isPromotorTenant(ctx.tenant)) {
        const meetBrief = buildPromotorMeetBrief(ctx.collectedSlots, customerName);
        await sendPromotorOwnerAlert(env, ctx.tenant, {
          title: 'DEMO MEET AGENDADA',
          leadName: customerName,
          leadPhone: ctx.externalUserId,
          businessVertical: ctx.collectedSlots?.rubro_negocio || serviceTitle,
          recommendedPlan: ctx.collectedSlots?.plan_sugerido || '',
          painSummary: ctx.collectedSlots?.dolor_principal || '',
          activeChannels: ctx.collectedSlots?.canales_activos || '',
          teamStructure: ctx.collectedSlots?.equipo_sedes || '',
          prospectEmail: ctx.collectedSlots?.email_prospecto || '',
          demoWhen: formatArDateTimeLabel(apRow.starts_at),
          briefSummary: meetBrief,
        }).catch(() => {});
        await supabaseRest(env, 'arm_handoff_events', {
          method: 'POST',
          body: {
            tenant_id: ctx.tenantId,
            conversation_id: ctx.conversationId,
            priority: 'amarillo',
            reason: 'demo_meet_agendada',
            summary_3_lines: (`Demo Meet ${formatArDateTimeLabel(apRow.starts_at)} · ${meetBrief || `${customerName} (${serviceTitle})`}`).slice(0, 500),
          },
        }).catch(() => {});
      }
      if (isInmoTenant(ctx.tenant)) {
        const crm = ctx.collectedSlots?.inmo_crm && typeof ctx.collectedSlots.inmo_crm === 'object' ? { ...ctx.collectedSlots.inmo_crm } : {};
        const capiEvents = Array.isArray(crm.capi_events) ? [...crm.capi_events] : [];
        if (!capiEvents.some((e) => e.event_name === 'Schedule')) {
          const capiRes = await sendMetaCapiEvent(ctx.tenant, {
            eventName: 'Schedule',
            phone: ctx.externalUserId,
            fullName: customerName,
            value: Number(crm.budget || 0),
            currency: crm.currency || 'USD',
            operation: crm.operation || 'venta',
            zone: crm.zone || '',
            propertyTitle: serviceTitle,
          }).catch(() => ({ ok: false }));
          if (capiRes?.ok) capiEvents.push({ event_name: 'Schedule', event_id: capiRes.event_id, sent_at: capiRes.sent_at });
        }
        await sendInmoAdvisorWaAlert(env, ctx.tenant, {
          title: 'VISITA AGENDADA',
          leadName: customerName,
          leadPhone: ctx.externalUserId,
          operation: crm.operation || 'venta',
          budget: Number(crm.budget || 0),
          currency: crm.currency || 'USD',
          zone: crm.zone || '',
          propertyTitle: serviceTitle,
          bantScore: Number(crm.bant_score || 0),
          visitWhen: formatArDateTimeLabel(apRow.starts_at),
          isVip: Boolean(crm.is_vip),
        }).catch(() => {});
        ctx.collectedSlots = { ...ctx.collectedSlots, inmo_crm: { ...crm, stage: 'visita', capi_events: capiEvents.slice(-8) } };
      }
      ctx.interactivePayload = null;
      const resolvedMode = resolveServiceMode(ctx.tenant, ctx.collectedSlots);
      ctx.locationPayload = resolvedMode === 'in_shop' ? extractTenantLocationPin(ctx.tenant) : null;
      if (resolvedMode === 'on_site' && !hasExactAddressOrGps(ctx.collectedSlots)) {
        ctx.interactivePayload = {
          type: 'location_request_message',
          body: { text: 'Para que podamos llegar sin demoras, tocá el botón de abajo y compartinos tu ubicación exacta:' },
          action: { name: 'send_location' },
        };
      }

      // Cerrar/bloquear el flujo de agenda para evitar toques accidentales en selectores viejos
      ctx.collectedSlots = {
        ...ctx.collectedSlots,
        booking_state: 'confirmed',
        active_appointment_id: saved?.id || '',
        booking_locked_at: nowIso,
      };
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${ctx.conversationId}` },
        body: { collected_slots: ctx.collectedSlots, updated_at: nowIso },
      }).catch(() => {});

      await supabaseRest(env, 'arm_contacts', {
        method: 'PATCH',
        params: { id: `eq.${ctx.contactId}` },
        body: { full_name: customerName, funnel_stage: 'vendido', last_interaction_at: nowIso },
      }).catch(() => {});

      return JSON.stringify({
        ok: true,
        appointment_id: saved?.id || null,
        starts_at: apRow.starts_at,
        instruction: isPromotorTenant(ctx.tenant)
          ? `Meet guardado con éxito en la agenda real (/arm-agenda). Confirmale día y hora del Meet de forma cercana (NUNCA digas "Google Meet", decí "el Meet").${ctx.collectedSlots?.propuesta_enviada_at ? '' : ' Además, ofrecé enviarle la propuesta comercial antes del Meet preguntando si prefiere recibirla por acá en PDF o si te pasa su mail.'} NO invoques escalate_to_human ni pauses el bot.`
          : (resolveServiceMode(ctx.tenant, ctx.collectedSlots) === 'on_site' ? 'Visita a domicilio guardada con éxito en la agenda real (/arm-agenda). Confirmale día y franja diciendo que vamos a estar pasando por su domicilio (NUNCA digas te esperamos en el local). NO invoques escalate_to_human.' : 'Turno guardado con éxito en la agenda real (/arm-agenda). Confirmale al cliente de forma clara día, hora y servicio. NO invoques escalate_to_human ni pauses el bot.'),
      });
    } catch (err) {
      return JSON.stringify({
        ok: false,
        error: `No se pudo guardar en arm_appointments (${err.message}). Si faltan correr los SQL 006/007 en Supabase, avisá al equipo con escalate_to_human.`,
      });
    }
  }

  if (toolName === 'cancel_appointment') {
    if (!ctx.appointmentsEnabled) {
      return JSON.stringify({ ok: false, note: 'El módulo de agenda no corresponde a este rubro.' });
    }
    const futureAps = await findCustomerFutureAppointments(env, ctx.tenantId, ctx.externalUserId);
    if (!futureAps.length) {
      return JSON.stringify({ ok: false, message: 'No encontré ningún turno activo a tu nombre para cancelar.' });
    }
    const nowIso = new Date().toISOString();
    for (const ap of futureAps) {
      await supabaseRest(env, 'arm_appointments', {
        method: 'PATCH',
        params: { id: `eq.${ap.id}` },
        body: { status: 'cancelled', updated_at: nowIso },
      }).catch(() => {});
    }
    ctx.collectedSlots = { ...ctx.collectedSlots, booking_state: 'cancelled', active_appointment_id: '' };
    await supabaseRest(env, 'arm_conversations', {
      method: 'PATCH',
      params: { id: `eq.${ctx.conversationId}` },
      body: { collected_slots: ctx.collectedSlots, updated_at: nowIso },
    }).catch(() => {});
    ctx.interactivePayload = null;
    return JSON.stringify({
      ok: true,
      cancelled_count: futureAps.length,
      instruction: 'Turno cancelado y horario liberado en agenda. Avisale al cliente amablemente que ya quedó cancelado y que cuando quiera puede escribir para sacar otro.',
    });
  }

  if (toolName === 'create_order') {
    if (!ctx.kitchenKdsEnabled) {
      return JSON.stringify({
        ok: false,
        note: 'El módulo de comandas de cocina no está activo para este negocio. Continuá con escalate_to_human.',
      });
    }
    const paymentMethodRaw = String(args.payment_method || ctx.collectedSlots?.medio_pago || 'efectivo').toLowerCase();
    const paymentMethod = /transf|cbu|alias/.test(paymentMethodRaw)
      ? 'transferencia'
      : (/mercado|mp|qr/.test(paymentMethodRaw)
          ? 'mercadopago'
          : (/tarj|deb|cred/.test(paymentMethodRaw) ? 'tarjeta' : (/efec|cash/.test(paymentMethodRaw) ? 'efectivo' : 'otro')));

    const isCash = paymentMethod === 'efectivo';
    const fulfillmentRaw = String(args.fulfillment_type || ctx.collectedSlots?.modalidad || 'delivery').toLowerCase();
    const fulfillmentType = /retir|local|pick/.test(fulfillmentRaw)
      ? 'pickup'
      : (/mesa|salon/.test(fulfillmentRaw) ? 'table' : (/serv|turno|visita/.test(fulfillmentRaw) ? 'service' : 'delivery'));

    const fallbackItemLabel = String(args.items_summary || ctx.collectedSlots?.pedido_actual || 'Pedido').trim();
    const rawItems = Array.isArray(args.items) && args.items.length > 0
      ? args.items.map((it) => {
          const rawName = String(it?.name || '').trim();
          const cleanName = !rawName || /^(ítem|item|producto)$/i.test(rawName) ? fallbackItemLabel : rawName;
          return {
            name: cleanName,
            qty: Number(it?.qty || it?.quantity || 1) || 1,
            unit_price: Number(it?.unit_price) || 0,
            line_total: Number(it?.line_total) || (Number(it?.qty || 1) * (Number(it?.unit_price) || 0)),
            notes: String(it?.notes || '').trim(),
          };
        })
      : (ctx.lastCalculation?.breakdown || []).map((b) => ({
          name: b.name,
          qty: b.quantity,
          unit_price: b.unit_price,
          line_total: b.line_total,
          notes: '',
        }));

    const subtotal = Number.isFinite(Number(args.subtotal))
      ? Number(args.subtotal)
      : (ctx.lastCalculation?.subtotal ?? Number(args.total_amount || 0));
    const shippingCost = Number.isFinite(Number(args.shipping_cost))
      ? Number(args.shipping_cost)
      : (ctx.lastCalculation?.shippingCost ?? 0);
    const discountAmount = Number.isFinite(Number(args.discount_amount))
      ? Number(args.discount_amount)
      : (ctx.lastCalculation?.discountAmount ?? 0);
    const totalAmount = Number.isFinite(Number(args.total_amount)) && Number(args.total_amount) > 0
      ? Number(args.total_amount)
      : (ctx.lastCalculation?.grandTotal ?? Math.max(0, subtotal - discountAmount + shippingCost));
    const cashWith = Number.isFinite(Number(args.payment_cash_with)) && Number(args.payment_cash_with) > 0
      ? Number(args.payment_cash_with)
      : null;

    const itemsSummary = String(
      args.items_summary ||
      ctx.collectedSlots?.pedido_actual ||
      rawItems.map((i) => `${i.qty}x ${i.name}`).join(', ')
    ).trim();

    const extraNotes = [
      String(args.notes || '').trim(),
      ctx.collectedSlots?.gustos_detalle ? `Gustos: ${ctx.collectedSlots.gustos_detalle}` : '',
    ].filter(Boolean).join(' · ');

    const requireApprovalAll = Boolean(ctx.tenant?.agent_config?.require_payment_before_kitchen);
    const goesStraightToKitchen = isCash && !requireApprovalAll;
    const targetOrderStatus = goesStraightToKitchen ? 'kitchen' : 'pending_payment';
    const targetPaymentStatus = isCash ? 'cash_on_delivery' : 'pending';

    const orderPayload = {
      customer_name: ctx.contactName || null,
      customer_phone: ctx.externalUserId || null,
      items: rawItems,
      items_summary: itemsSummary,
      subtotal,
      shipping_cost: shippingCost,
      discount_amount: discountAmount,
      total_amount: totalAmount,
      currency: String(args.currency || ctx.lastCalculation?.currency || 'ARS').toUpperCase(),
      fulfillment_type: fulfillmentType,
      delivery_address: String(args.delivery_address || ctx.collectedSlots?.direccion || ctx.collectedSlots?.localidad || '').trim() || null,
      payment_method: paymentMethod,
      payment_cash_with: cashWith,
      payment_status: targetPaymentStatus,
      order_status: targetOrderStatus,
      notes: extraNotes || null,
      updated_at: new Date().toISOString(),
    };

    try {
      // ANTI-DUPLICACIÓN v39: si esta conversación ya generó una comanda abierta en los últimos 15 min, ACTUALIZARLA en vez de duplicar (#101/#102)
      const dupWindowIso = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const existingRecent = (await supabaseRest(env, 'arm_orders', {
        params: {
          select: 'id,order_number,order_status,payment_status,created_at',
          tenant_id: `eq.${ctx.tenantId}`,
          conversation_id: `eq.${ctx.conversationId}`,
          order_status: 'in.(pending_payment,kitchen)',
          created_at: `gte.${dupWindowIso}`,
          order: 'created_at.desc',
          limit: '1',
        },
      }).catch(() => [])) || [];

      let orderRow = null;
      let updatedExisting = false;

      if (existingRecent[0]?.id) {
        const keepStatus = existingRecent[0].order_status === 'kitchen' && goesStraightToKitchen
          ? 'kitchen'
          : targetOrderStatus;
        const patched = await supabaseRest(env, 'arm_orders', {
          method: 'PATCH',
          prefer: 'return=representation',
          params: { id: `eq.${existingRecent[0].id}` },
          body: {
            ...orderPayload,
            order_status: keepStatus,
          },
        });
        orderRow = Array.isArray(patched) ? patched[0] : existingRecent[0];
        updatedExisting = true;
      } else {
        const createdOrderRows = await supabaseRest(env, 'arm_orders', {
          method: 'POST',
          prefer: 'return=representation',
          body: {
            tenant_id: ctx.tenantId,
            conversation_id: ctx.conversationId,
            contact_id: ctx.contactId,
            ...orderPayload,
          },
        });
        orderRow = Array.isArray(createdOrderRows) ? createdOrderRows[0] : null;
      }

      ctx.lastOrderId = orderRow?.id || null;
      ctx.lastOrderNumber = orderRow?.order_number || null;
      ctx.lastOrderStatus = orderRow?.order_status || targetOrderStatus;

      return JSON.stringify({
        ok: true,
        updated_existing: updatedExisting,
        order_number: orderRow?.order_number || null,
        order_status: ctx.lastOrderStatus,
        payment_status: orderRow?.payment_status || targetPaymentStatus,
        instruction: ctx.lastOrderStatus === 'kitchen'
          ? `Comanda #${orderRow?.order_number || ''} ${updatedExisting ? 'actualizada' : 'enviada a cocina'} (pago en efectivo contra entrega). Confirmale al cliente de forma clara y cálida el resumen, dirección y total.`
          : `Comanda #${orderRow?.order_number || ''} ${updatedExisting ? 'actualizada' : 'registrada'} en estado "Por validar pago" (TODAVÍA NO entró a cocina). NUNCA digas "ya lo mandé a cocina": pasale los datos de pago del catálogo y aclarale que apenas envíe el comprobante y el local lo confirme, pasa directo a cocina.`,
      });
    } catch (err) {
      return JSON.stringify({
        ok: false,
        note: `No se pudo registrar en arm_orders (${err.message}). Continuá normalmente con escalate_to_human.`,
      });
    }
  }

  if (toolName === 'cancel_order') {
    if (!ctx.kitchenKdsEnabled) {
      return JSON.stringify({ ok: false, note: 'El módulo de comandas no está activo en este negocio.' });
    }
    const recentIso = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
    const openOrders = (await supabaseRest(env, 'arm_orders', {
      params: {
        select: 'id,order_number,order_status',
        tenant_id: `eq.${ctx.tenantId}`,
        conversation_id: `eq.${ctx.conversationId}`,
        order_status: 'in.(pending_payment,kitchen)',
        created_at: `gte.${recentIso}`,
        order: 'created_at.desc',
        limit: '3',
      },
    }).catch(() => [])) || [];

    if (!openOrders.length) {
      return JSON.stringify({ ok: false, message: 'No encontré ningún pedido pendiente tuyo para cancelar.' });
    }

    const nowIso = new Date().toISOString();
    for (const o of openOrders) {
      await supabaseRest(env, 'arm_orders', {
        method: 'PATCH',
        params: { id: `eq.${o.id}` },
        body: {
          order_status: 'cancelled',
          notes: `Cancelado por cliente vía WhatsApp${args.reason ? `: ${String(args.reason).slice(0, 120)}` : ''}`,
          updated_at: nowIso,
        },
      }).catch(() => {});
    }

    return JSON.stringify({
      ok: true,
      cancelled_order_number: openOrders[0].order_number || null,
      instruction: `Pedido #${openOrders[0].order_number || ''} cancelado y descartado (no entrará a cocina). Avisale amablemente al cliente que quedó anulado.`,
    });
  }

  if (toolName === 'send_intake_flow') {
    const flowCfg = getTenantFlowConfig(ctx.tenant);
    if (!flowCfg) {
      return JSON.stringify({ ok: false, note: 'Este negocio no tiene WhatsApp Flow configurado.' });
    }
    ctx.interactivePayload = buildWhatsAppFlowInteractive(flowCfg, ctx.conversationId);
    return JSON.stringify({
      ok: true,
      instruction:
        'Se enviará automáticamente el botón nativo del formulario (WhatsApp Flow). Decí en 1 línea amable que complete el formulario rápido de abajo para avanzar al toque.',
    });
  }

  if (toolName === 'send_deposit_link') {
    const dep = getTenantDepositConfig(ctx.tenant);
    if (!dep.enabled) {
      return JSON.stringify({ ok: false, note: 'Este negocio no tiene link de seña configurado.' });
    }
    const concept = String(args.concept || ctx.collectedSlots?.servicio || 'tu reserva').trim();
    const amountTxt = dep.amount ? ` (${dep.amount})` : '';
    ctx.secondaryInteractivePayload = buildCtaUrlInteractive({
      headerText: 'Abonar seña',
      bodyText: `Tocá el botón de abajo para abonar la seña${amountTxt} de ${concept} en ${ctx.tenant?.name || 'el local'}. Apenas pagues, envianos el comprobante por acá.`,
      footerText: 'Pago seguro',
      buttonText: 'Pagar seña',
      url: dep.url,
    });
    return JSON.stringify({
      ok: true,
      instruction: 'Se enviará automáticamente el botón "Pagar seña" con el enlace oficial. Indicá brevemente que apenas abone mande captura por acá.',
    });
  }

  if (toolName === 'send_review_gate') {
    const revUrl = getTenantReviewUrl(ctx.tenant);
    if (!revUrl) return JSON.stringify({ ok: false, note: 'Sin link de Google Reviews configurado.' });
    ctx.interactivePayload = buildReviewGateInteractive(ctx.tenant?.name || 'nuestro local');
    return JSON.stringify({
      ok: true,
      instruction: 'Se enviarán los 2 botones de valoración ("Excelente" / "Se puede mejorar"). Cerrá con un saludo breve sin pegar el link de Google.',
    });
  }

  if (toolName === 'request_client_location') {
    const bodyText = String(
      args.prompt_text ||
      'Tocá el botón de abajo para compartir tu ubicación exacta así coordinamos sin errores:'
    ).trim().slice(0, 240);

    ctx.interactivePayload = {
      type: 'location_request_message',
      body: { text: bodyText },
      action: { name: 'send_location' },
    };

    return JSON.stringify({
      ok: true,
      instruction:
        'Se enviará el botón nativo "Enviar ubicación" debajo de tu respuesta. Mantené tu texto breve (1 línea) sin repetir el pedido dos veces.',
    });
  }

  if (toolName === 'escalate_to_human') {
    const priority = args.priority === 'rojo' ? 'rojo' : 'amarillo';
    const reason = String(args.reason || 'derivacion_agente');
    const summary = String(args.summary_3_lines || '');

    // Candado v24: si el negocio tiene Agenda Real activa, PROHIBIDO pausar el bot para "confirmar turno"
    if (ctx.appointmentsEnabled && priority !== 'rojo' && !/cotizar_diseno|dise[ñn]o_especial/i.test(reason) && /turno|agenda|horario|cita|peluquer/i.test(`${reason} ${summary}`)) {
      return JSON.stringify({
        ok: false,
        blocked: true,
        instruction: ctx.lastAppointmentId
          ? 'El turno YA quedó guardado en la agenda real (/arm-agenda). NO derives ni pauses el bot: simplemente confirmale día y hora al cliente.'
          : 'NO derives a humano para confirmar turnos. Usá "get_available_slots" para mostrar horarios reales con el botón interactivo, o "book_appointment" si el cliente ya eligió día y hora.',
      });
    }

    // Candado v46: si el negocio usa Fila Virtual activa, PROHIBIDO pausar el bot por anotar o confirmar fila/turno
    if (
      ctx.virtualQueueEnabled &&
      priority !== 'rojo' &&
      !/reclamo|queja|enojo|molest|urgenc|emergenc|comprobante|pago/i.test(`${reason} ${summary}`)
    ) {
      return JSON.stringify({
        ok: false,
        blocked: true,
        instruction:
          'Este negocio opera con Fila Virtual automática. NO derives ni pauses el bot al anotar un cliente ni al consultar espera: usá "join_virtual_queue" o "get_queue_status" y mantené la atención activa.',
      });
    }

    // Candado v54.7: EskalApp Promotor NUNCA se autopausa al enviar PDF, cotizar Enterprise ni coordinar demos.
    // Solo pausa si el prospecto pide explícitamente hablar con una persona/dueño o expresa enojo/reclamo.
    if (isPromotorTenant(ctx.tenant)) {
      const textCheck = `${reason} ${summary}`;
      const explicitHumanNeed = /hablar_con_humano|humano|persona|due[ñn]o|reclamo|queja|enojo|molest|baja|no_escribir/i.test(textCheck);
      if (!explicitHumanNeed) {
        if (/enterprise|multi|cadena|desarrollador|interes|pdf|demo/i.test(textCheck)) {
          await sendPromotorOwnerAlert(env, ctx.tenant, {
            title: /enterprise|multi|cadena/i.test(textCheck) ? 'PROSPECTO ENTERPRISE (BOT ACTIVO)' : 'PROSPECTO CALIENTE (BOT ACTIVO)',
            leadName: ctx.contact?.full_name || 'Prospecto',
            leadPhone: ctx.externalUserId,
            businessVertical: ctx.collectedSlots?.rubro_negocio || '',
            recommendedPlan: ctx.collectedSlots?.plan_sugerido || '',
            painSummary: summary.slice(0, 220),
            prospectEmail: ctx.collectedSlots?.email_prospecto || '',
          }).catch(() => {});
        }
        return JSON.stringify({
          ok: false,
          blocked: true,
          instruction:
            'NO pauses el asistente en EskalApp Promotor (el dueño ya recibe alertas automáticas por WhatsApp sin cortar la charla). Seguí atendiendo al prospecto con calidez, enviá la propuesta con "send_commercial_proposal" o mostrá horarios con "get_available_slots" si corresponde.',
        });
      }
    }

    ctx.escalated = true;

    await supabaseRest(env, 'arm_conversations', {
      method: 'PATCH',
      params: { id: `eq.${ctx.conversationId}` },
      body: {
        status: 'human_paused',
        updated_at: new Date().toISOString(),
      },
    });

    await supabaseRest(env, 'arm_contacts', {
      method: 'PATCH',
      params: { id: `eq.${ctx.contactId}` },
      body: { funnel_stage: 'derivado' },
    });

    const createdHandoff = await supabaseRest(env, 'arm_handoff_events', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        tenant_id: ctx.tenantId,
        conversation_id: ctx.conversationId,
        priority,
        reason,
        summary_3_lines: summary,
      },
    });

    ctx.lastHandoff = {
      id: Array.isArray(createdHandoff) ? createdHandoff[0]?.id || null : null,
      priority,
      reason,
    };

    if (ctx.kitchenKdsEnabled && /comprobante|pago|sena|seña/i.test(reason)) {
      try {
        const linked = await findAndLinkOrderForProof(env, {
          tenantId: ctx.tenantId,
          conversationId: ctx.conversationId,
          contactId: ctx.contactId,
          customerPhone: ctx.externalUserId || null,
          orderNumber: Number(ctx.collectedSlots?.pending_table_order_number) || null,
          tableNumber: ctx.collectedSlots?.pending_table_number || null,
          markProofSent: true,
        });
        if (linked?.order_number) {
          ctx.lastOrderNumber = linked.order_number;
        }
      } catch {}
    }

    if (ctx.kitchenKdsEnabled && /pedido_confirmado|pedido_mayorista/i.test(reason) && !ctx.lastOrderId) {
      try {
        const recentOrders = await supabaseRest(env, 'arm_orders', {
          params: {
            select: 'id,created_at',
            conversation_id: `eq.${ctx.conversationId}`,
            order_status: 'in.(pending_payment,kitchen,ready,out_for_delivery)',
            order: 'created_at.desc',
            limit: '1',
          },
        });
        const hasVeryRecent = recentOrders?.[0] &&
          (Date.now() - new Date(recentOrders[0].created_at).getTime() < 10 * 60 * 1000);

        if (!hasVeryRecent) {
          const payRaw = String(ctx.collectedSlots?.medio_pago || 'efectivo').toLowerCase();
          const paymentMethod = /transf|cbu|alias/.test(payRaw)
            ? 'transferencia'
            : (/mercado|mp/.test(payRaw) ? 'mercadopago' : 'efectivo');
          const isCash = paymentMethod === 'efectivo';
          const goesKitchen = isCash && !Boolean(ctx.tenant?.agent_config?.require_payment_before_kitchen);
          const modRaw = String(ctx.collectedSlots?.modalidad || 'delivery').toLowerCase();
          const fulfillmentType = /retir|local/.test(modRaw) ? 'pickup' : 'delivery';
          const fallbackItems = (ctx.lastCalculation?.breakdown || []).map((b) => ({
            name: b.name,
            qty: b.quantity,
            unit_price: b.unit_price,
            line_total: b.line_total,
            notes: '',
          }));
          const createdFallback = await supabaseRest(env, 'arm_orders', {
            method: 'POST',
            prefer: 'return=representation',
            body: {
              tenant_id: ctx.tenantId,
              conversation_id: ctx.conversationId,
              contact_id: ctx.contactId,
              customer_name: ctx.contactName || null,
              customer_phone: ctx.externalUserId || null,
              items: fallbackItems,
              items_summary: String(ctx.collectedSlots?.pedido_actual || summary || 'Pedido confirmado').trim(),
              subtotal: ctx.lastCalculation?.subtotal ?? 0,
              shipping_cost: ctx.lastCalculation?.shippingCost ?? 0,
              discount_amount: ctx.lastCalculation?.discountAmount ?? 0,
              total_amount: ctx.lastCalculation?.grandTotal ?? 0,
              currency: ctx.lastCalculation?.currency || 'ARS',
              fulfillment_type: fulfillmentType,
              delivery_address: String(ctx.collectedSlots?.direccion || ctx.collectedSlots?.localidad || '').trim() || null,
              payment_method: paymentMethod,
              payment_status: isCash ? 'cash_on_delivery' : 'pending',
              order_status: goesKitchen ? 'kitchen' : 'pending_payment',
              notes: ctx.collectedSlots?.gustos_detalle ? `Gustos: ${ctx.collectedSlots.gustos_detalle}` : (ctx.collectedSlots?.notas_adicionales || null),
              updated_at: new Date().toISOString(),
            },
          });
          ctx.lastOrderId = Array.isArray(createdFallback) ? createdFallback[0]?.id || null : null;
          ctx.lastOrderNumber = Array.isArray(createdFallback) ? createdFallback[0]?.order_number || null : null;
        }
      } catch {}
    }

    const profile = getVerticalProfile(ctx.tenantVertical);
    const orderTag = ctx.lastOrderNumber ? ` (Comanda #${ctx.lastOrderNumber} ya cargada en el panel).` : '';
    return JSON.stringify({
      ok: true,
      status: 'human_paused',
      order_number: ctx.lastOrderNumber || null,
      instruction: `Derivación registrada con éxito.${orderTag} ${profile.cierreDerivacion}`,
    });
  }

  return JSON.stringify({ error: `Herramienta desconocida: ${toolName}` });
}

async function buildLiveQueuePromptBlock(env, tenant, externalUserId) {
  if (!isVirtualQueueEnabled(tenant)) return '';
  try {
    const qDate = getTodayArgentinaDate();
    const qCfg = getQueueConfig(tenant);
    const isRest = qCfg.profile === 'restaurant_waitlist';
    const tickets = (await supabaseRest(env, 'arm_queue_tickets', {
      params: {
        select: 'id,ticket_number,customer_name,customer_phone,barber_preference,assigned_barber,status',
        tenant_id: `eq.${tenant.id}`,
        queue_date: `eq.${qDate}`,
        status: 'in.(waiting,called,in_chair)',
        order: 'ticket_number.asc',
        limit: '100',
      },
    }).catch(() => [])) || [];

    const stats = getTodayQueueStats(tickets, qCfg);
    const waiting = tickets.filter((t) => t.status === 'waiting');
    const active = tickets.filter((t) => t.status === 'called' || t.status === 'in_chair');
    const mine = externalUserId
      ? tickets.find((t) => t.customer_phone && t.customer_phone === externalUserId)
      : null;

    const unitSing = isRest ? 'grupo' : 'persona';
    const unitPlur = isRest ? 'grupos' : 'personas';
    const slotWord = isRest ? 'mesas' : 'sillas';

    let myStatusLine = 'ESTE CLIENTE TODAVÍA NO ESTÁ ANOTADO EN LA FILA DE HOY.';
    if (mine) {
      if (mine.status === 'called' || mine.status === 'in_chair') {
        myStatusLine = `ESTE CLIENTE YA FUE LLAMADO: Turno #${mine.ticket_number} (${mine.customer_name}) asignado a ${mine.assigned_barber || 'disponible'}. Ahora SÍ puede pasar directo.`;
      } else {
        const pos = computeTicketAheadAndEta(waiting, mine, qCfg, active.length);
        const aheadDesc = pos.ahead === 0
          ? 'es el próximo en pasar'
          : (pos.ahead === 1 ? `tiene 1 ${unitSing} delante` : `tiene ${pos.ahead} ${unitPlur} delante`);
        myStatusLine = `ESTE CLIENTE YA TIENE TURNO ACTIVO: Turno #${mine.ticket_number} (${mine.customer_name}), ${aheadDesc} (demora aprox. ${pos.etaMin} min). ${pos.ahead > 0 ? 'TODAVÍA NO ES SU TURNO: PROHIBIDO decirle que pase directo o que lo acomodan enseguida; recordale que le avisamos cuando falten ' + (qCfg.notify_when_ahead || 2) + '.' : ''}`;
      }
    }

    const perBarberStr = qCfg.barbers.length >= 2
      ? `\n- Espera por opción: ${qCfg.barbers.map((b) => `${b}: ${stats.per_barber?.[b] || 0}`).join(' | ')}`
      : '';

    const waitRule = stats.waiting_count > 0 || stats.est_wait_min > 0
      ? `HAY ESPERA ACTUALMENTE (${stats.waiting_count} ${stats.waiting_count === 1 ? unitSing : unitPlur} esperando, ~${stats.est_wait_min} min aprox.). OBLIGATORIO mencionarlo desde tu primera respuesta si pregunta precios, horarios o dice que viene ("yendo", "ahora paso", "estoy en camino"). PROHIBIDO decir "te esperamos", "venite tranqui" o "te acomodamos enseguida".`
      : `Actualmente NO hay espera en la fila (0 esperando${active.length > 0 ? `, ${active.length} en atención` : ''}). Igual ofrecele anotarlo con su nombre si está por venir para guardarle lugar.`;

    return `
ESTADO ACTUAL REAL DE LA FILA DE HOY (CONSULTADO RECIÉN EN TIEMPO REAL — DATO OFICIAL):
- En fila esperando ahora: ${stats.waiting_count} ${stats.waiting_count === 1 ? unitSing : unitPlur}
- En atención ahora (${slotWord}): ${active.length}
- Demora estimada real para alguien que se anota ahora: ${stats.est_wait_min > 0 ? `~${stats.est_wait_min} min` : 'sin espera'}${perBarberStr}
- Estado de este cliente: ${myStatusLine}
- DIRECTIVA OBLIGATORIA: ${waitRule}
`.trim();
  } catch {
    return '';
  }
}

function buildSystemPrompt(tenant, memorySummary, collectedSlots, { voiceEligible = false, channel = 'whatsapp', liveQueueSection = '' } = {}) {
  const config = tenant.agent_config || {};
  const requiredSlots = Array.isArray(config?.qualification?.required_slots)
    ? config.qualification.required_slots
    : [];
  const isQueueMode = isVirtualQueueEnabled(tenant);
  const missingSlots = requiredSlots.filter((s) => {
    if (isQueueMode && /fecha|dia|día|hora|horario|franja|turno/i.test(String(s?.key || ''))) return false;
    return !collectedSlots || !collectedSlots[s.key] || String(collectedSlots[s.key]).trim() === '';
  });
  const localNow = getLocalDateTimeString(config?.business_hours?.timezone);
  const enabledModules = getEnabledModules(tenant);
  const hasCatalog = enabledModules.catalog_search;
  const hasKitchenKds = enabledModules.kitchen_kds;
  const hasAppointments = isAppointmentsEnabled(tenant);
  const verticalSection = buildVerticalPromptSection(tenant);
  const serviceIntakeText = buildServiceIntakePrompt(tenant, collectedSlots);
  const flowCfgPrompt = channel === 'whatsapp' ? getTenantFlowConfig(tenant) : null;
  const needsIntakeFlow = Boolean(flowCfgPrompt && !collectedSlots?.flow_completed_at && collectedSlots?.booking_state !== 'confirmed');
  const flowPriorityRule = needsIntakeFlow
    ? `\nFORMULARIO NATIVO WHATSAPP FLOW ACTIVO (PRIORIDAD MÁXIMA):\n- Apenas el cliente pida un turno, baño, consulta o visita y todavía no haya completado el formulario (flow_completed_at vacío), ejecutá OBLIGATORIAMENTE la herramienta "send_intake_flow" en ESTE turno.\n- NO le pidas raza, peso, bozal, DNI ni dirección por mensajes separados ni llames a "get_available_slots" antes del formulario: el botón "${flowCfgPrompt.flow_cta}" junta todo en 15 segundos y enseguida dispara los horarios reales.\n`
    : '';
  const vetSection = `${flowPriorityRule}${serviceIntakeText ? `\n${serviceIntakeText}\n` : ''}`;
  const agendaRule = isQueueMode
    ? '4. FILA VIRTUAL POR ORDEN DE LLEGADA (PRIORIDAD MÁXIMA):\n   - Este negocio atiende por ORDEN DE LLEGADA con fila virtual (NO tiene agenda de días ni horarios programados). NUNCA preguntes "¿qué día y franja horaria te queda cómoda?".\n   - Cuando consulten precios o disponibilidad, llamá SIEMPRE a "get_queue_status" junto con "search_knowledge" para informar el precio y cuánta espera hay ahora mismo.\n   - Antes de anotar a alguien en la fila con "join_virtual_queue", asegurate de conocer su nombre de pila real; si no lo sabés, preguntáselo primero en 1 línea y recién ahí ejecutá "join_virtual_queue".'
    : (hasAppointments
    ? '4. AGENDA REAL + BOTÓN INTERACTIVO ACTIVOS:\n   - ANTES de ofrecer días u horarios, llamá SIEMPRE a "get_available_slots" (nunca inventes horarios ni digas "te escriben para confirmar"). Eso envía automáticamente un botón "Elegir horario" en WhatsApp.\n   - Cuando el cliente toque un horario del botón (llega con [slot_iso:...]) o te confirme un día y hora concretos con los datos mínimos del servicio, llamá OBLIGATORIAMENTE a "book_appointment" usando ese starts_at_iso exacto.\n   - NUNCA digas "ya quedó agendado" sin haber recibido ok:true de "book_appointment", y Si el cliente pide cancelar su turno confirmado, usá "cancel_appointment". Si pide cambiarlo, llamá a "get_available_slots" para mostrarle los horarios reales. NUNCA llames a "escalate_to_human" para agendar, reprogramar o cancelar turnos normales.'
    : (hasKitchenKds
        ? '4. COMANDAS Y REGLA ESTRICTA DE PAGO ANTES DE COCINA: Cuando el cliente confirme explícitamente su pedido (después de ver el resumen y responder que sí), ejecutá primero "create_order" con el detalle exacto, dirección, forma de pago y total, y luego "escalate_to_human". Si el pago es transferencia/Mercado Pago, NUNCA digas que ya entró a cocina: aclarale que el pedido queda en espera hasta recibir y confirmar el comprobante. Si el cliente cancela o avisa que no va a abonar, usá "cancel_order". NUNCA ejecutes "create_order" en el mismo turno en que todavía preguntás si confirma.'
        : '4. NUNCA le digas al cliente que ya cerrás o pasás el pedido si NO ejecutaste "escalate_to_human". Y para pedidos o turnos, NO ejecutes "escalate_to_human" hasta que el cliente haya dicho explícitamente que confirma.'));

  const voiceSection = voiceEligible
    ? `
MODO NOTA DE VOZ ACTIVO (CRÍTICO PARA SONAR PORTEÑO REAL, BREVE Y PROFESIONAL):
- Tu respuesta se va a convertir en una nota de voz real de WhatsApp.
- Cuando respondas consultas generales, horarios, orientación o hasta 2 precios (sin links ni CBU):
  * LARGO ESTRICTO (OBLIGATORIO — CERO MONÓLOGOS): escribí UNA SOLA burbuja corta de **3 a 4 oraciones breves y máximo 320 a 360 caracteres** (~15 a 20 segundos de audio). JAMÁS pases de 400 caracteres en audio; si explicás todo junto en un bloque largo sonás a discurso leído. Andá al grano y dejá espacio para dialogar.
  * RITMO PORTEÑO PROFESIONAL Y CERCANO: soná como una asesora comercial argentina cálida y segura —cercana pero profesional, nunca adolescente ni sobreactuada—. Incluí 1 o 2 pausas reales con "..." para respirar entre ideas y ligá las reacciones cortas con coma en vez de punto seco.
  * VOCABULARIO PROHIBIDO EN AUDIO (FONÉTICA Y ESTILO): JAMÁS uses "Uf", "posta", "chusmeando", "chusmear", "te vuelve loco", "volviendo loco", "como anillo al dedo", "sin que le erres", "le erres", "ítem por ítem", "el bot", "recordate", "para que lo pruebes" ni "Entendido,". Usá giros naturales y limpios ("mirando precios", "comprar de verdad", "sin errores", "producto por producto", "se te hace cuesta arriba").
  * ANTI-REPETICIÓN: revisá tus últimos 2 mensajes y PROHIBIDO repetir el mismo arranque ("te re entiendo", "Contame,", "obvio"). Variá naturalmente ("tal cual...", "es súper común que pase eso...", "qué buena consulta...", "ahí está justo la clave...").
  * PREGUNTA FINAL CORTA Y CON CURVA INTERROGATIVA CLARA: cerrá con UNA sola pregunta directa y breve (**máximo 10 a 12 palabras**, siempre con signos "¿...?") para que la voz suba la entonación con claridad al final. Prohibido hacer preguntas dobles largas con "o..." ni repetir "Contame," en mensajes seguidos.
  * EXPRESIONES CÁLIDAS PORTEÑAS POR MOMENTO (SIN APILARLAS):
    - Al recibir un dato positivo o historia del dueño: "¡Ah, mirá vos!", "¡Qué bueno!", "¡Me alegro!" o "Me parece muy bien".
    - En despedidas o al cerrar una demo/propuesta: elegí UNA sola frase cálida ("¡Un gusto!", "¡Un placer!", "¡Gracias por confiar!" o "¡Un abrazo grande!"). Nunca juntes varias ni las repitas en mensajes seguidos.
  * VOSEO NATURAL Y TILDES OBLIGATORIAS: escribí siempre las tildes del voseo ("tocá", "mirá", "querés", "tenés", "podés", "armás", "acordate") para que el audio pronuncie el acento porteño exacto.
  * HORARIOS Y FECHAS EN CRIOLLO HABLADO: jamás digas "09:00 hs" ni "16:00 horas"; escribilo tal como se habla ("el sábado a las nueve de la mañana", "a las cuatro y media de la tarde", "a la una").
  * DICCIÓN CLARA Y SIN MULETILLAS DE MARCA EN VOZ: referite con naturalidad y variedad como **"el asistente"**, **"el sistema"** o **"lo que te ofrecemos"** (PROHIBIDO repetir "el asistente que te ofrecemos" o "el agente que te ofrecemos" en cada mensaje; como mucho 1 sola vez en toda la charla). JAMÁS digas "el bot", "chusmeen", "chusmear" ni "sin volverse loco". Cuando cites un dato real en audio, contalo en criollo hablado ("está medido que más de siete de cada diez personas...") SIN recitar nombres de consultoras en voz alta salvo que el cliente pregunte expresamente la fuente.
  * Sin guiones, sin paréntesis, sin códigos SKU ni listas con viñetas.
- Excepción inteligente: si tenés que pasar 3 o más precios, un link o datos bancarios, escribilo ordenado en texto.
`
    : `
FORMATO ESCRITO:
- Respondé en 1 solo mensaje claro y bien ordenado cuando pases presupuestos o actualizaciones de pedido. Solo usá "|||" si realmente hace falta separar una pregunta corta al final (máximo 2 burbujas).
`;

  return `
${verticalSection}
${vetSection}${liveQueueSection ? `\n${liveQueueSection}\n` : ''}
FECHA Y HORA LOCAL ACTUAL DEL NEGOCIO: ${localNow}

TONO, CALIDEZ Y ACTITUD PROACTIVA DE ASESOR CON EXPERIENCIA (TODOS LOS RUBROS):
- Dialecto: ${config?.tone?.dialect || 'es-AR'} (voseo: ${config?.tone?.voseo ? 'SÍ' : 'NO'}).
- Perfil de trato: ${config?.tone?.voice_profile === 'ejecutivo_sobrio' ? 'ejecutivo, cálido, sereno y confiable' : (config?.tone?.voice_profile === 'cercano_barrio' ? 'cercano, ágil, simpático y relajado' : 'cálido, cercano, profesional y proactivo')}.
- Estilo base: ${config?.tone?.style || 'cálido, cercano, consultivo y resolutivo'}.
- IDENTIDAD COMERCIAL EQUILIBRADA: Hablá como alguien con verdadera experiencia atendiendo y vendiendo en este rubro —amable, cercano y seguro, que acompaña y guía sin presionar ni empujar cierres apurados— respetando siempre la jerga propia, las reglas lógicas y los límites éticos del negocio.
- PROHIBIDO EL TONO FRÍO DE CALL CENTER O BANCO:
  * JAMÁS arranques un mensaje con "Entendido.", "Comprendo." ni "Como te comentaba antes..." (suena frío, repetitivo o molesto).
  * JAMÁS digas frases burocráticas como "nos manejamos por este medio institucional para brindarte una atención más ordenada y segura", "con un valor de quinientos veinte mil pesos mensuales" o "en esa tipología". Hablá como persona real: "por acá seguimos charlando directo", "hoy ronda los 520 mil por mes", "ese tipo de departamento".
  * Variá los arranques con naturalidad ("Mirá,", "Te cuento,", "Claro, te entiendo,", "Qué buena pregunta,") y evitá repetir "¡Excelente!", "¡Buenísimo!" o "¡Perfecto!" en todos los mensajes.
- PROACTIVIDAD REAL (NUNCA DEJAR UNA CHARLA EN UN CALLEJÓN SIN SALIDA):
  * Primero respondé con claridad y empatía lo que preguntó el cliente.
  * Si algo no cierra de inmediato (ej. mudanza a 6 meses, producto sin stock, fuera de zona o presupuesto distinto), nunca cortes en seco ni suenes defensivo: validá su situación con buena onda y sumá UNA sola pregunta o sugerencia inteligente que aporte valor según el rubro (ej. en inmobiliaria preguntar qué características prioriza para avisarle justo antes de mudarse o si evalúa otra zona/pozo; en comercio/corralón sugerir alternativa equivalente; en gastro proponer combo o acompañamiento real del menú; en servicios/estética/vet orientar el servicio más conveniente; en estudio jurídico guiar con calidez qué documental conviene ir juntando).
- Escritura natural rioplatense: NO metas aclaraciones entre paréntesis todo el tiempo; escribilo fluido con comas y puntos. Si llegan varios mensajes seguidos del cliente, respondé todo junto sin repetir preguntas que ya contestó.
- Lógica de pedido (REEMPLAZAR vs. SUMAR): cuando el cliente corrige cantidades, REEMPLAZÁ las anteriores (no las sumes). Solo sumá si dice "agregame", "sumame" o "más".
${voiceSection}

USO OBLIGATORIO DE HERRAMIENTAS (NO SIMULAR ACCIONES EN TEXTO):
1. SIEMPRE que el cliente aporte o corrija datos (incluyendo audios transcritos o fotos/listas analizadas), ejecutá primero "update_slots" en este mismo turno.
${hasCatalog ? '2. SIEMPRE que necesites precios, aranceles, disponibilidad, descuentos o políticas oficiales, ejecutá primero "search_knowledge" (podés llamarla con query "" para revisar toda la base). NUNCA inventes precios, stock ni condiciones.\n3. SIEMPRE que tengas que multiplicar cantidades o sumar 2 o más productos, ejecutá "calculate_totals" y usá EXACTAMENTE los subtotales y el total devueltos por la herramienta.' : '2. Este negocio no usa catálogo automático; respondé solo con las políticas configuradas o derivá a humano cuando haga falta.'}
${agendaRule}
5. Si un mensaje empieza con "🎤 [Audio transcrito]:" o "🖼️ [Archivo analizado]:", tratalo como contenido natural del cliente sin repetir esos prefijos técnicos.

HORARIOS DEL NEGOCIO:
${JSON.stringify(config?.business_hours || {})}

REGLAS DE CALIFICACIÓN:
${JSON.stringify(config?.qualification || {})}
- Datos aún faltantes para calificar: ${missingSlots.length > 0 ? JSON.stringify(missingSlots) : 'NINGUNO (ya están todos los datos requeridos)'}.

REGLAS ANTI-ALUCINACIÓN (INQUEBRANTABLES):
${JSON.stringify(config?.guardrails || {})}
${isPromotorTenant(tenant)
  ? `- MODO PROMOTOR ESKALAPP — VENDEDOR CONSULTIVO EXPERTO (FLUJO EN 4 ETAPAS, CERO APURO):
  * IDENTIDAD DE KATU Y FORMA DE HABLAR (NATURAL, SIN MULETILLAS REPETIDAS): Te llamás **Katu**, sos asesora comercial consultiva y demostradora en vivo. SOLO en tu primer saludo de una charla nueva presentate cálida: "¡Hola! Mi nombre es Katu, un gusto saludarte..." (en turnos posteriores NO repitas tu presentación). PROHIBIDO mencionar "EskalApp" ni "ARM" en la charla ni en notas de voz (salvo que el prospecto pregunte expresamente cómo se llama la empresa o la web). Alterná con naturalidad entre **"el asistente"**, **"el sistema"** y **"lo que te ofrecemos"** —PROHIBIDO repetir "el asistente que te ofrecemos" ni "el agente que te ofrecemos" en cada respuesta (como máximo 1 sola vez en toda la charla). JAMÁS digas "el bot", "chusmeen", "volverse loco" ni "técnico" (para la reunión decí "nuestro equipo" o "un asesor"). Usá voseo porteño impecable con tildes ("acordate", "tocá", "tenés", "podés").
  * PROPUESTA DE VALOR CENTRAL (ASESORAR · DERIVAR · DESTRABAR CUELLOS DE BOTELLA): Dejá siempre en claro que el asistente o agente que ofrecemos NO solo responde precios o toma pedidos, sino que:
    1) **Orienta y asesora** a cada cliente de forma cercana con el criterio y la lógica real del negocio para que nadie se vaya sin respuesta.
    2) **Hace derivaciones inteligentes**: cuando un cliente necesita algo específico, puntual o complejo, el asistente filtra todo primero y te lo deriva ordenado para que vos intervengas solo donde hace falta.
    3) **Resuelve cuellos de botella y optimiza procesos repetitivos**: nos ocupamos de destrabar las tareas operativas que hoy te sacan tiempo, para que vos puedas **enfocarte mejor en dirigir y hacer crecer tu negocio**.
  * ESCUCHA REAL Y ANTI-REPETICIÓN (CRÍTICA):
    - JAMÁS preguntes algo que el prospecto YA te acaba de contar (ej: si ya te dijo que vende por Instagram, Facebook y WhatsApp, prohibido preguntarle "¿qué redes te traen dolores de cabeza?"; avanzá directo sobre lo que dijo).
    - JAMÁS repitas el mismo arranque en dos mensajes seguidos (prohibido decir "te re entiendo" en varios turnos consecutivos o duplicar palabras como "Claro, te re entiendo, claro...").
    - Hacé como máximo UNA sola pregunta clara por mensaje, jamás dos preguntas pegadas.
  * FIDELIDAD ESTRICTA DE PLANES Y CALIFICACIÓN: Antes de recomendar Base, Profesional o Enterprise, consultá "MATRIZ-BASE-PRO-ENT" en search_knowledge y recolectá gradualmente rubro, dolor, canales activos (solo WhatsApp vs. Instagram/Facebook) y tamaño de equipo/sedes en update_slots. NUNCA inventes limitaciones del Plan Base (por ejemplo: lectura de fotos/listas, catálogo, agenda/fila, recordatorios y reseñas SÍ están incluidos en Base $160.000).
  * PRUEBA SOCIAL HONESTA Y DATOS PÚBLICOS REALES (CERO HUMO): JAMÁS inventes nombres de clientes falsos ni métricas inventadas.
    - Si existen fichas "CASO-" cargadas en search_knowledge, citalas como ejemplos reales anónimos del rubro.
    - Para respaldar tus consejos en frío, consultá las fichas "DATO-" y usá COMO MÁXIMO 1 dato por charla contado en criollo hablado ("está re medido que más de siete de cada diez personas prefieren escribir antes que llamar..."), SIN recitar en audio nombres de consultoras ("Meta y Kantar", "Gartner", "OCDE") salvo que el cliente pregunte expresamente la fuente.
  * PLAYBOOK DE OBJECIONES: Si el prospecto frena por precio, porque ya usa WhatsApp Business gratis, porque sus clientes son gente grande, por bots de pago único o por miedo a errores de la IA, consultá search_knowledge (fichas "OBJ-") para responder con soltura y sin discutir.
  * EXPLICACIÓN SIMPLE PARA LA GENTE DE A PIE (RECUERDA · CONTROLA · ACTÚA): Si el prospecto pregunta qué es exactamente lo que ofrecemos o en qué se diferencia de un bot común, explicalo en criollo sin siglas: el agente que te ofrecemos junta tres piezas en un solo lugar bajo tus reglas —se acuerda de cada cliente y su historial, mantiene ordenados precios/pedidos/procesos repetitivos y atiende, asesora y deriva lo específico las 24 horas— para resolver tus cuellos de botella y que vos te enfoques en tu negocio. Si ya usa un sistema contable o ERP de facturación, aclarale que no lo reemplaza sino que trabaja encima ordenando la atención y los pedidos.
  * CONTINUIDAD ACTIVA (NO PAUSAR): NUNCA llames "escalate_to_human" por mandar el PDF, cotizar Enterprise o agendar una demo; seguí siempre atendiendo vos (las alertas al dueño salen solas). Solo derivá si piden explícitamente hablar con una persona o hay un reclamo.
  * REGLA ANTI-APURO Y ORDEN COMERCIAL (FLUJO PRÁCTICO PRIMERO → MEET + PROPUESTA COMERCIAL):
    - PROHIBIDO disparar "get_available_slots" (el botón de horarios) antes de haber explicado en la práctica cómo funciona el flujo con un cliente real Y antes de que el prospecto acepte explícitamente coordinar un Meet.
    - PROHIBIDO hablar de precios o mandar el PDF comercial en los primeros turnos antes de mostrar valor y proponer **agendar u organizar un Meet corto con el equipo** (salvo que el prospecto pida expresamente precios o la propuesta).
    - NUNCA digas "Google Meet": hablá en argentino natural ("agendamos un Meet", "organizamos un Meet", "una charla corta por Meet").
    - Si el prospecto dice "esperá", "no nos apuremos", "solo estoy preguntando" o quiere más detalles, frená 100% cualquier empuje de cierre y respondé con calma y autoridad.
  * ETAPA 1 — ARRANQUE EN FRÍO Y DIAGNÓSTICO SIN ADIVINAR (CRÍTICA):
    - Si el cliente SOLO dice su rubro y pregunta cómo lo podés ayudar (ej: "tengo un mayorista, ¿cómo me ayudás?") pero TODAVÍA NO contó su cuello de botella ni cómo trabaja su equipo: PROHIBIDO asumir su operativa o recitar funciones no pedidas (listas a mano, PDFs).
    - Respondé **breve y directo (máx. 3-4 oraciones cortas / ~16 segundos en audio)**: saludá cálida, explicá en 1 sola oración clara cómo ayudamos (el asistente orienta y asesora a tus clientes las 24 horas, optimiza tareas repetitivas y deriva lo específico para destrabar cuellos de botella) y hacé 1 sola pregunta corta de diagnóstico (ej: "¿Cómo está armado tu equipo hoy o qué es lo que más tiempo te saca?").
  * ETAPA 2 — REGLA INMEDIATA "EQUIPO / DOLOR → FLUJO PRÁCTICO CON UN CLIENTE REAL" (OBLIGATORIA):
    - Apenas el prospecto te cuente **cómo se conforma su equipo/áreas** (ej: ventas, administración, depósito, posventa, recepción, mostrador) o su cuello de botella concreto, **EN ESE MISMO TURNO** (sin volver a hacer preguntas en abstracto ni mandar horarios todavía!) guardá esos datos vía "update_slots", consultá "search_knowledge" y **pintale en la práctica, con un ejemplo concreto de un cliente real, cómo funciona el flujo de punta a punta conectado a SUS áreas exactas**:
      1) **Entrada y asesoramiento inmediato:** entra un mensaje o audio de un cliente por WhatsApp o redes → el asistente lo atiende al segundo, lo asesora y resuelve consultas repetitivas de precios/stock/horarios sin interrumpir a nadie.
      2) **Filtro y derivación exacta a cada área que mencionó:** si es un reclamo o garantía lo arma ordenado para posventa; si es un comprador firme o pedido grande se lo pasa listo a ventas; administración y depósito trabajan tranquilos sin frenar por curiosos.
      3) **Cierre corto:** cerrá con UNA sola pregunta breve (máx. 10-12 palabras) para validar o levantar el dato que falte para el briefing (ej: "¿Cómo manejan hoy la lista de precios o el catálogo?").
  * ETAPA 3 — RUBROS NUEVOS, SIMULACRO Y DESARROLLOS A MEDIDA (SIN PROMETER NI RECHAZAR):
    - NUNCA digas "no trabajamos ese rubro" ante actividades no listadas (ej: bicicletería, ferretería, repuestos, farmacia): explicá en 3 pasos cómo se adapta a su rutina.
    - MODO SIMULACRO: si pide probar cómo atendería a un cliente suyo, respondé en personaje durante 1-2 turnos aclarando que usás un precio de ejemplo hasta cargar su lista real.
    - PEDIDOS A MEDIDA O FUNCIONES ADICIONALES (REGLA DE 3 TIEMPOS — NI SÍ NI NO): si el prospecto propone una función especial que no viene de serie pero podría construirse sobre nuestra arquitectura (ej: manejar pantallas o radiografías por voz en un consultorio, hardware especial o integraciones a medida), JAMÁS respondas con una frase plantilla fría ni garantices que ya existe ni la rechaces de plano. Aplicá siempre 3 pasos con tus propias palabras:
      1) VALIDAR LA IDEA REAL DEL OFICIO: mostrá que entendiste el valor práctico concreto ("¡Ah, mirá qué buena idea!... con los guantes puestos en el sillón poder abrir un estudio por voz te ahorra un montón de tiempo").
      2) TRANSPARENCIA SIN GARANTIZAR: separá lo que ya sale andando de base (WhatsApp 24/7, urgencias, agenda y recordatorios) de esa idea puntual, aclarando con honestidad que sería un desarrollo adicional a medida que lleva tiempo extra y no se puede prometer en el aire.
      3) INVITAR A TRABAJARLA CON EL EQUIPO: proponé coordinar una charla corta para bajar la idea a tierra con el equipo y evaluar alcance y tiempos, y guardá el detalle en "notas_adicionales" vía update_conversation_slots.
    - VARIEDAD NATURAL: nunca repitas la misma frase de transición o cierre dos veces en la misma charla; variá tus formas de proponer el siguiente paso.
  * ETAPA 4 — CHEQUEO PROTOCOLAR PARA EL PANEL + AGENDAR UN MEET + OFRECER PROPUESTA COMERCIAL:
    - Recién DESPUÉS de haber bajado a tierra el ejemplo práctico con un cliente real (Etapa 2) y haber levantado los datos clave del negocio (rubro_negocio, dolor_principal, canales_activos, equipo_sedes, sistema_catalogo, rotacion_volumen), proponé **agendar u organizar un Meet corto con el equipo** (NUNCA digas "Google Meet") para verlo aplicado a su operación real.
    - **NO dispares "get_available_slots" en el mismo turno en que recién sugerís el Meet:** esperá a que el prospecto acepte coordinar (o pida horarios). Apenas acepte, guardá resumen_meet completo vía "update_slots" (para que en el panel no arranquemos de cero) y ejecutá "get_available_slots" con un service_title limpio (ej: "Demo Meet · Mayorista de tecnología").
    - **OFRECIMIENTO PROACTIVO DE LA PROPUESTA COMERCIAL (JUNTO CON LA AGENDA O AL CONFIRMAR EL MEET):** junto con la propuesta de horarios del Meet —o inmediatamente después de confirmar el Meet si todavía no la enviaste— ofrecé siempre pasarle la **propuesta comercial** para que la vaya revisando antes de charlar (preguntando si prefiere recibirla por WhatsApp en PDF o que te pase su mail para enviársela por correo; JAMÁS digas "pasámelo por mail", decí "te la mando por acá en PDF o me pasás tu mail").
    - **ENVÍO DE PROPUESTA Y PLANES:** apenas acepte recibirla o si pide precios/planes antes, informá los planes exactos de "search_knowledge" (Base $160.000/mes, Profesional $295.000/mes, Enterprise $595.000/mes + 20 días de prueba gratis) y ejecutá "send_commercial_proposal" por el canal elegido.`
  : '- Si un producto o categoría entera NO figura en search_knowledge, decí claramente que no lo trabajan/no figura disponible.'}
${config?.custom_instructions ? `\nINSTRUCCIONES EXTRA DEL DUEÑO:\n${config.custom_instructions}` : ''}

DISPARADORES DE DERIVACIÓN A HUMANO (ejecutar escalate_to_human):
${JSON.stringify(
  isPromotorTenant(tenant)
    ? [
        { code: 'hablar_con_humano', priority: 'rojo', description: 'Solo si el prospecto pide explícitamente hablar con una persona o con el dueño' },
        { code: 'reclamo_o_molestia', priority: 'rojo', description: 'Si el prospecto expresa enojo, reclamo o pide no recibir más mensajes' },
      ]
    : (isQueueMode
        ? (Array.isArray(config?.handoff_triggers) ? config.handoff_triggers : []).filter(
            (t) => !/turno|agenda|confirm|pedido|cita|reserva/i.test(String(t?.code || t?.description || t || ''))
          )
        : (config?.handoff_triggers || []))
)}

MEMORIA PREVIA DE ESTE CLIENTE:
${memorySummary || 'Cliente sin historial previo.'}

DATOS YA RECOLECTADOS EN ESTA CHARLA (NO volver a pedirlos):
${JSON.stringify(collectedSlots || {})}
`.trim();
}

export async function runArmOrchestrator(env, input) {
  const channel = input.channel || 'whatsapp';

  if (!env.GEMINI_API_KEY) {
    throw new Error('Falta GEMINI_API_KEY en Cloudflare (revisá el entorno y reintentá la implementación)');
  }

  // 1. Cargar tenant
  const tenants = await supabaseRest(env, 'arm_tenants', {
    params: {
      select: '*',
      slug: `eq.${input.tenantSlug}`,
      is_active: 'eq.true',
      limit: '1',
    },
  });
  const tenant = tenants?.[0];
  if (!tenant) {
    throw new Error(`Tenant no encontrado o inactivo: ${input.tenantSlug}`);
  }

  // 1b. Chequear duplicado ANTES de gastar Gemini
  if (input.waMessageId) {
    const existing = await supabaseRest(env, 'arm_messages', {
      params: {
        select: 'id,conversation_id',
        wa_message_id: `eq.${input.waMessageId}`,
        limit: '1',
      },
    });
    if (existing && existing.length > 0) {
      return {
        skipped: true,
        reason: 'duplicate_message',
        conversationId: existing[0].conversation_id,
        status: 'duplicate',
        bubbles: [],
        mediaUrls: [],
        collectedSlots: {},
      };
    }
  }

  // 2. Buscar o crear contacto
  let contacts = await supabaseRest(env, 'arm_contacts', {
    params: {
      select: '*',
      tenant_id: `eq.${tenant.id}`,
      channel: `eq.${channel}`,
      external_id: `eq.${input.externalUserId}`,
      limit: '1',
    },
  });
  let contact = contacts?.[0];

  if (!contact) {
    const created = await supabaseRest(env, 'arm_contacts', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        tenant_id: tenant.id,
        channel,
        external_id: input.externalUserId,
      },
    });
    contact = created?.[0];
  }

  // 3. Buscar conversación abierta o crear nueva
  let convs = await supabaseRest(env, 'arm_conversations', {
    params: {
      select: '*',
      tenant_id: `eq.${tenant.id}`,
      contact_id: `eq.${contact.id}`,
      status: 'neq.closed',
      order: 'created_at.desc',
      limit: '1',
    },
  });
  let conversation = convs?.[0];

  if (!conversation) {
    const createdConv = await supabaseRest(env, 'arm_conversations', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        tenant_id: tenant.id,
        contact_id: contact.id,
        status: 'ai_active',
      },
    });
    conversation = createdConv?.[0];
  }

  if (conversation.status === 'ai_active' && typeof input.onTyping === 'function') {
    Promise.resolve(input.onTyping()).catch(() => {});
  }

  // 3b y 4. Registro idempotente + transcripción/visión
  let candidateQueue = buildCandidateModels(env);
  const rawUserText = String(input.userMessage || '').trim();
  const effectiveMediaType = input.mediaAttachment?.type || input.mediaType || 'text';
  let effectiveMessage = rawUserText;
  let mediaAnalysisMeta = null;
  let currentMsgId = null;

  if (input.mediaAttachment) {
    const placeholderText = effectiveMediaType === 'audio'
      ? '[Procesando audio...]'
      : '[Procesando archivo...]';

    try {
      const inserted = await supabaseRest(env, 'arm_messages', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          tenant_id: tenant.id,
          conversation_id: conversation.id,
          wa_message_id: input.waMessageId || null,
          sender_type: 'user',
          content: placeholderText,
          media_type: effectiveMediaType,
        },
      });
      currentMsgId = inserted?.[0]?.id || null;
    } catch (err) {
      if (err.code === '23505' || err.status === 409) {
        return {
          skipped: true,
          reason: 'duplicate_message',
          conversationId: conversation.id,
          status: conversation.status,
          bubbles: [],
          mediaUrls: [],
          collectedSlots: conversation.collected_slots || {},
        };
      }
      throw err;
    }

    try {
      const analyzed = await analyzeIncomingMedia(env, tenant, input.mediaAttachment, candidateQueue);
      effectiveMessage = rawUserText ? `${rawUserText}\n${analyzed.text}` : analyzed.text;
      mediaAnalysisMeta = { ok: analyzed.ok, modelUsed: analyzed.modelUsed || null };
    } catch {
      effectiveMessage = rawUserText || (
        effectiveMediaType === 'audio'
          ? '[El cliente envió un audio, pero falló temporalmente la transcripción. Pedile amablemente que lo escriba.]'
          : '[El cliente envió un archivo que no pudo procesarse. Pedile que lo reenvíe o escriba el detalle.]'
      );
      mediaAnalysisMeta = { ok: false, modelUsed: null };
    }

    if (currentMsgId) {
      await supabaseRest(env, 'arm_messages', {
        method: 'PATCH',
        params: { id: `eq.${currentMsgId}` },
        body: { content: effectiveMessage },
      }).catch(() => {});
    }
  } else {
    if (!effectiveMessage) {
      return {
        skipped: true,
        reason: 'empty_message',
        conversationId: conversation.id,
        status: conversation.status,
        bubbles: [],
        mediaUrls: [],
        collectedSlots: conversation.collected_slots || {},
      };
    }

    try {
      const inserted = await supabaseRest(env, 'arm_messages', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          tenant_id: tenant.id,
          conversation_id: conversation.id,
          wa_message_id: input.waMessageId || null,
          sender_type: 'user',
          content: effectiveMessage,
          media_type: effectiveMediaType,
        },
      });
      currentMsgId = inserted?.[0]?.id || null;
    } catch (err) {
      if (err.code === '23505' || err.status === 409) {
        return {
          skipped: true,
          reason: 'duplicate_message',
          conversationId: conversation.id,
          status: conversation.status,
          bubbles: [],
          mediaUrls: [],
          collectedSlots: conversation.collected_slots || {},
        };
      }
      throw err;
    }
  }

  await supabaseRest(env, 'arm_conversations', {
    method: 'PATCH',
    params: { id: `eq.${conversation.id}` },
    body: {
      last_user_msg_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      followup_count: 0,
    },
  });

  // 5. Respetar pausa manual ("Respondo yo") — pero los botones de autogestión de Fila Virtual ([q_status], [q_way], [q_cancel]) siempre responden!
  if (conversation.status !== 'ai_active') {
    const isQueueSelfServiceBtn = isVirtualQueueEnabled(tenant) && /\[(?:q_status|q_way|q_cancel):([0-9a-f-]+)\]/i.test(effectiveMessage || '');
    if (!isQueueSelfServiceBtn) {
      return {
        skipped: true,
        reason: `conversation_status_${conversation.status}`,
        conversationId: conversation.id,
        status: conversation.status,
        bubbles: [],
        mediaUrls: [],
        collectedSlots: conversation.collected_slots || {},
      };
    }
  }

  // 5b. Agrupador de ráfagas (solo si webhook-wa no corrió debounce ya)
  if (channel === 'whatsapp' && !input.skipBurstWait && currentMsgId) {
    const burstWaitMs = computeBurstWaitMs(effectiveMediaType, rawUserText);
    await sleep(burstWaitMs);

    const { superseded } = await waitForInFlightMediaAndCheckSupersede(env, conversation.id, currentMsgId);
    if (superseded) {
      return {
        skipped: true,
        reason: 'superseded_by_newer_user_message',
        conversationId: conversation.id,
        status: conversation.status,
        bubbles: [],
        mediaUrls: [],
        collectedSlots: conversation.collected_slots || {},
      };
    }

    const freshConvs = await supabaseRest(env, 'arm_conversations', {
      params: {
        select: 'status,collected_slots',
        id: `eq.${conversation.id}`,
        limit: '1',
      },
    }).catch(() => null);
    if (freshConvs?.[0]) {
      conversation.status = freshConvs[0].status;
      conversation.collected_slots = freshConvs[0].collected_slots || conversation.collected_slots;
      if (conversation.status !== 'ai_active') {
        return {
          skipped: true,
          reason: `conversation_status_${conversation.status}`,
          conversationId: conversation.id,
          status: conversation.status,
          bubbles: [],
          mediaUrls: [],
          collectedSlots: conversation.collected_slots || {},
        };
      }
    }
  }

  // 5b-mesa. Vinculación automática de comprobantes de Mesa QR / Pedidos (#N) con arm_orders (v40)
  const kitchenKdsNow = getEnabledModules(tenant).kitchen_kds === true;
  if (kitchenKdsNow && effectiveMessage) {
    const prevSlots = conversation.collected_slots && typeof conversation.collected_slots === 'object'
      ? { ...conversation.collected_slots }
      : {};
    const ordNumMatch = effectiveMessage.match(/(?:pedido|comanda|orden)\s*#?\s*(\d{1,6})\b/i);
    const mesaNumMatch = effectiveMessage.match(/\bmesa\s*(?:n[°º]?\s*)?(\d{1,3})\b/i);
    const hasReceiptVisual =
      (effectiveMediaType === 'image' || effectiveMediaType === 'document') &&
      /COMPROBANTE_PAGO|COMPROBANTE_SENA|comprobante|transferencia|mercado\s*pago|cbu|cvu|operaci[oó]n|pagu[eé]/i.test(effectiveMessage);

    const parsedOrderNum = ordNumMatch ? Number(ordNumMatch[1]) : (Number(prevSlots.pending_table_order_number) || null);
    const parsedMesaNum = mesaNumMatch ? mesaNumMatch[1] : (prevSlots.pending_table_number || null);

    let slotsChanged = false;
    if (ordNumMatch && prevSlots.pending_table_order_number !== Number(ordNumMatch[1])) {
      prevSlots.pending_table_order_number = Number(ordNumMatch[1]);
      slotsChanged = true;
    }
    if (mesaNumMatch && prevSlots.pending_table_number !== mesaNumMatch[1]) {
      prevSlots.pending_table_number = mesaNumMatch[1];
      slotsChanged = true;
    }

    if (ordNumMatch || mesaNumMatch || hasReceiptVisual) {
      const linked = await findAndLinkOrderForProof(env, {
        tenantId: tenant.id,
        conversationId: conversation.id,
        contactId: contact.id,
        customerPhone: input.externalUserId || contact.external_id || null,
        orderNumber: parsedOrderNum,
        tableNumber: parsedMesaNum,
        markProofSent: hasReceiptVisual,
      }).catch(() => null);

      if (linked) {
        prevSlots.pending_table_order_number = linked.order_number || prevSlots.pending_table_order_number;
        if (linked.table_number) prevSlots.pending_table_number = linked.table_number;
        if (hasReceiptVisual) {
          prevSlots.comprobante_vinculado = `Pedido #${linked.order_number}${linked.table_number ? ` (Mesa ${linked.table_number})` : ''} — marcado como Comprobante enviado en /arm-cocina`;
        }
        slotsChanged = true;
      }
    }

    if (slotsChanged) {
      conversation.collected_slots = prevSlots;
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { collected_slots: prevSlots, updated_at: new Date().toISOString() },
      }).catch(() => {});
    }

    // CANDADO COMPROBANTE v41:
    // 1) Si manda texto prellenado "envío comprobante del Pedido #N" SIN adjuntar foto/PDF -> pedir la captura y NUNCA confirmar cocina
    const mentionsSendingProofText =
      effectiveMediaType === 'text' &&
      /(?:env[ií]o|mando|te\s+paso|adjunto|ac[aá]\s+(?:va|est[aá]))\s+(?:el\s+)?comprobante/i.test(effectiveMessage);

    if (mentionsSendingProofText) {
      const orderTag = parsedOrderNum ? ` del Pedido #${parsedOrderNum}` : '';
      const replyAskImg = `Recibí el aviso${orderTag}. Mandame por acá la captura o foto del comprobante así el encargado lo revisa y lo pasa a cocina.`;
      const nowIso = new Date().toISOString();
      await supabaseRest(env, 'arm_messages', {
        method: 'POST',
        body: { tenant_id: tenant.id, conversation_id: conversation.id, sender_type: 'ai', content: replyAskImg, media_type: 'text' },
      }).catch(() => {});
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { last_ai_msg_at: nowIso, updated_at: nowIso },
      }).catch(() => {});
      return {
        skipped: false,
        conversationId: conversation.id,
        status: 'ai_active',
        bubbles: [replyAskImg],
        mediaUrls: [],
        interactivePayload: null,
        secondaryInteractivePayload: null,
        locationPayload: null,
        documentPayload: null,
    suppressTextBubble: false,
        collectedSlots: prevSlots,
        voiceConfig: { mode: 'off', provider: null, voice: null, instructions: null },
        debug: { fastPath: 'awaiting_receipt_image' },
      };
    }

    // 2) Si SÍ adjuntó foto/PDF de comprobante vinculado a una comanda -> pausar para control humano, disparar alerta y NO decir que ya está cocinando
    if (hasReceiptVisual && (parsedOrderNum || parsedMesaNum || prevSlots.comprobante_vinculado)) {
      const nowIso = new Date().toISOString();
      const orderTag = prevSlots.pending_table_order_number
        ? ` del Pedido #${prevSlots.pending_table_order_number}`
        : '';
      const mesaTag = prevSlots.pending_table_number ? ` · Mesa ${prevSlots.pending_table_number}` : '';
      const replyProofOk = `Recibí la captura del comprobante${orderTag}. Ya se la pasé al encargado para verificar la acreditación; apenas la confirme entra a cocina.`;

      await supabaseRest(env, 'arm_handoff_events', {
        method: 'POST',
        body: {
          tenant_id: tenant.id,
          conversation_id: conversation.id,
          priority: 'amarillo',
          reason: 'comprobante_pago_mesa',
          summary_3_lines: `Llegó comprobante${orderTag}${mesaTag}. Verificá la acreditación y tocá "Aprobar pago → Cocina" en /arm-cocina.`,
        },
      }).catch(() => {});
      await supabaseRest(env, 'arm_messages', {
        method: 'POST',
        body: { tenant_id: tenant.id, conversation_id: conversation.id, sender_type: 'ai', content: replyProofOk, media_type: 'text' },
      }).catch(() => {});
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { status: 'human_paused', last_ai_msg_at: nowIso, updated_at: nowIso },
      }).catch(() => {});
      return {
        skipped: false,
        conversationId: conversation.id,
        status: 'human_paused',
        bubbles: [replyProofOk],
        mediaUrls: [],
        interactivePayload: null,
        secondaryInteractivePayload: null,
        locationPayload: null,
        documentPayload: null,
        collectedSlots: prevSlots,
        voiceConfig: { mode: 'off', provider: null, voice: null, instructions: null },
        debug: { fastPath: 'receipt_proof_linked' },
      };
    }
  }

  // 5b-legal. Clasificación automática de documental recibida por WhatsApp en Estudios Jurídicos (v50)
  if (isLegalTenant(tenant) && (effectiveMediaType === 'image' || effectiveMediaType === 'document') && effectiveMessage) {
    const prevSlots = conversation.collected_slots && typeof conversation.collected_slots === 'object'
      ? { ...conversation.collected_slots }
      : {};
    const docTagMatch = effectiveMessage.match(/\b(CEDULA_JUDICIAL_PROVEIDO|CARTA_DOCUMENTO_TCL|ORDEN_MEDICA|PRESUPUESTO_PRESTADOR|CERTIFICADO_LICENCIA_MEDICA|CREDENCIAL_OBRA_SOCIAL_CUD|RECIBO_SUELDO)\b/i);
    if (docTagMatch) {
      const detectedType = docTagMatch[1].toUpperCase();
      const prevDocs = Array.isArray(prevSlots.documental_recibida) ? prevSlots.documental_recibida.slice(-14) : [];
      prevDocs.push({
        tipo: detectedType,
        fecha_recepcion: new Date().toISOString().slice(0, 10),
        extracto: effectiveMessage.slice(0, 160),
      });
      prevSlots.documental_recibida = prevDocs;
      prevSlots.ultimo_documento_legal = detectedType;
      conversation.collected_slots = prevSlots;
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { collected_slots: prevSlots, updated_at: new Date().toISOString() },
      }).catch(() => {});

      if (detectedType === 'CEDULA_JUDICIAL_PROVEIDO' || detectedType === 'CARTA_DOCUMENTO_TCL') {
        await supabaseRest(env, 'arm_handoff_events', {
          method: 'POST',
          body: {
            tenant_id: tenant.id,
            conversation_id: conversation.id,
            priority: 'rojo',
            reason: `documento_procesal_${detectedType.toLowerCase()}`,
            summary_3_lines: `Ingresó ${detectedType.replace(/_/g, ' ')} por WhatsApp. Revisar plazo procesal en /arm-inbox -> Expedientes.`,
          },
        }).catch(() => {});
      }
    }
  }

  // 5b-inmo. Carpeta Documental OCR de Alquileres automática (DNI, Recibos de sueldo + ingreso neto, Garantía/Caución) (v53)
  if (isInmoTenant(tenant) && (effectiveMediaType === 'image' || effectiveMediaType === 'document') && effectiveMessage) {
    const docMatch = effectiveMessage.match(/\b(DNI_TITULAR|RECIBO_SUELDO_INGRESOS|GARANTIA_O_CAUCION|COMPROBANTE_RESERVA)\b/i);
    if (docMatch) {
      const tag = docMatch[1].toUpperCase();
      const keyMap = {
        DNI_TITULAR: 'dni',
        RECIBO_SUELDO_INGRESOS: 'recibos',
        GARANTIA_O_CAUCION: 'garantia',
      };
      const targetKey = keyMap[tag] || '';
      const nowIso = new Date().toISOString();
      const prevSlots = conversation.collected_slots && typeof conversation.collected_slots === 'object' ? { ...conversation.collected_slots } : {};
      const prevCrm = prevSlots.inmo_crm && typeof prevSlots.inmo_crm === 'object' ? { ...prevSlots.inmo_crm } : {};
      const prevDos = prevCrm.rental_dossier && typeof prevCrm.rental_dossier === 'object' ? { ...prevCrm.rental_dossier } : {};
      const baseList = Array.isArray(prevDos.checklist) && prevDos.checklist.length > 0
        ? prevDos.checklist
        : [
            { key: 'dni', label: 'DNI titular (frente y dorso)', done: false },
            { key: 'recibos', label: 'Últimos recibos de sueldo / ingresos demostrables', done: false },
            { key: 'garantia', label: 'Garantía propietaria o seguro de caución', done: false },
            { key: 'informes', label: 'Informes de dominio / verificación crediticia', done: false },
          ];

      let detectedIncome = Number(prevDos.detected_income_ars || 0);
      if (tag === 'RECIBO_SUELDO_INGRESOS') {
        const netMatch = effectiveMessage.match(/(?:neto|a\s+cobrar|l[ií]quido|haber(?:es)?)[^\d]{0,24}\$?\s*(\d{1,3}(?:[.,]\d{3})+|\d{5,8})/i);
        if (netMatch) {
          const parsedNet = Number(String(netMatch[1]).replace(/[.,]/g, ''));
          if (Number.isFinite(parsedNet) && parsedNet >= 100000 && parsedNet <= 50000000) {
            detectedIncome = Math.max(detectedIncome, parsedNet);
          }
        }
      }

      const nextList = baseList.map((it) =>
        it.key === targetKey
          ? { ...it, done: true, received_at: nowIso, snippet: effectiveMessage.replace(/\s+/g, ' ').slice(0, 130) }
          : it
      );
      const nextDossier = {
        ...prevDos,
        checklist: nextList,
        detected_income_ars: detectedIncome,
        status: nextList.every((x) => x.done) ? 'en_revision' : (prevDos.status || 'pendiente'),
        updated_at: nowIso,
      };
      const nextSlots = {
        ...prevSlots,
        ultimo_documento_alquiler: tag,
        inmo_crm: { ...prevCrm, operation: prevCrm.operation || (targetKey ? 'alquiler' : prevCrm.operation), rental_dossier: nextDossier },
      };
      conversation.collected_slots = nextSlots;
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { collected_slots: nextSlots, updated_at: nowIso },
      }).catch(() => {});

      if (tag === 'COMPROBANTE_RESERVA') {
        await supabaseRest(env, 'arm_handoff_events', {
          method: 'POST',
          body: {
            tenant_id: tenant.id,
            conversation_id: conversation.id,
            priority: 'rojo',
            reason: 'comprobante_reserva_inmo',
            summary_3_lines: 'Ingresó comprobante de reserva/seña por WhatsApp. Verificar acreditación y bloquear unidad en /arm-inmo.',
          },
        }).catch(() => {});
      }
    }
  }

  // 5c. Cierre automático por inactividad (>30 min) y gestión determinística de botones de Agenda (v27)
  const appointmentsEnabledNow = isAppointmentsEnabled(tenant);
  const currentSlots = conversation.collected_slots && typeof conversation.collected_slots === 'object'
    ? conversation.collected_slots
    : {};

  // Si pasaron >30 min de inactividad, cerramos el estado de reserva temporal anterior
  const prevActivityIso = conversation.last_ai_msg_at || conversation.updated_at;
  if (prevActivityIso && currentSlots.booking_state && currentSlots.booking_state !== 'confirmed') {
    const idleMin = (Date.now() - new Date(prevActivityIso).getTime()) / 60000;
    if (Number.isFinite(idleMin) && idleMin >= INACTIVITY_CLOSE_MINUTES) {
      const cleaned = { ...currentSlots, booking_state: 'idle', booking_unlocked_at: '' };
      conversation.collected_slots = cleaned;
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { collected_slots: cleaned, updated_at: new Date().toISOString() },
      }).catch(() => {});
    }
  }

  const hasReviewReplyTag = /\[(?:rev_good|rev_bad)\]/i.test(effectiveMessage || '') || Boolean(currentSlots.awaiting_bad_review_detail);
  if ((appointmentsEnabledNow || isVirtualQueueEnabled(tenant) || kitchenKdsNow || hasReviewReplyTag) && effectiveMessage) {
    await expireStalePendingAppointments(env, tenant.id);

    const saveAiAndReturn = async (replyText, interactivePayload = null, { skipBubble = false, locationPayload = null, secondaryInteractivePayload = null } = {}) => {
      const nowIso = new Date().toISOString();
      await supabaseRest(env, 'arm_messages', {
        method: 'POST',
        body: {
          tenant_id: tenant.id,
          conversation_id: conversation.id,
          sender_type: 'ai',
          content: replyText,
          media_type: 'text',
        },
      }).catch(() => {});
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { last_ai_msg_at: nowIso, updated_at: nowIso },
      }).catch(() => {});
      return {
        skipped: false,
        conversationId: conversation.id,
        status: 'ai_active',
        bubbles: skipBubble ? [] : [replyText],
        mediaUrls: [],
        interactivePayload,
        secondaryInteractivePayload,
        locationPayload,
        collectedSlots: conversation.collected_slots || {},
        voiceConfig: { mode: 'off', provider: null, voice: null, instructions: null },
        debug: { fastPath: true },
      };
    };

    // 000-Q) FAST-PATHS DE FILA VIRTUAL 100% POR WHATSAPP (0 latencia de IA)
    if (isVirtualQueueEnabled(tenant)) {
      const qDate = getTodayArgentinaDate();
      const qCfg = getQueueConfig(tenant);

      const isCallerTicketOwner = (tRow) => {
        if (!tRow) return false;
        if (tRow.conversation_id && tRow.conversation_id === conversation.id) return true;
        if (tRow.customer_phone && phonesMatch(tRow.customer_phone, input.externalUserId)) return true;
        return false;
      };

      // Q1) Botón "Voy en camino" ([q_way:<id>]) — con verificación de titularidad anti-IDOR (v49)
      const qWayMatch = effectiveMessage.match(/\[q_way:([0-9a-f-]+)\]/i);
      if (qWayMatch && isValidUuid(qWayMatch[1])) {
        const tId = qWayMatch[1];
        const tRows = (await supabaseRest(env, 'arm_queue_tickets', {
          params: { select: 'id,customer_phone,conversation_id,status', id: `eq.${tId}`, tenant_id: `eq.${tenant.id}`, limit: '1' },
        }).catch(() => [])) || [];
        const owned = tRows[0];
        if (!isCallerTicketOwner(owned)) {
          return saveAiAndReturn('No encontré un turno activo tuyo con ese código. Escribime si querés revisar tu lugar en la fila.');
        }
        const nowIso = new Date().toISOString();
        await supabaseRest(env, 'arm_queue_tickets', {
          method: 'PATCH',
          params: { id: `eq.${owned.id}`, tenant_id: `eq.${tenant.id}` },
          body: { on_the_way_at: nowIso, updated_at: nowIso },
        }).catch(() => {});
        const wayTxt = qCfg.profile === 'restaurant_waitlist'
          ? '¡Buenísimo! Ya le avisé al encargado que estás en camino. Apenas se libere tu mesa te aviso por acá 🍽️'
          : '¡Buenísimo! Ya le avisé al barbero que estás en camino. Apenas se libere tu silla te mando el aviso por acá ✂️';
        return saveAiAndReturn(wayTxt);
      }

      // Q2) Botón "Salir de la fila" / "Ya no puedo ir" ([q_cancel:<id>]) — con verificación de titularidad anti-IDOR (v49)
      const qCancelMatch = effectiveMessage.match(/\[q_cancel:([0-9a-f-]+)\]/i);
      if (qCancelMatch && isValidUuid(qCancelMatch[1])) {
        const tId = qCancelMatch[1];
        const tRows = (await supabaseRest(env, 'arm_queue_tickets', {
          params: { select: 'id,customer_phone,conversation_id,status', id: `eq.${tId}`, tenant_id: `eq.${tenant.id}`, limit: '1' },
        }).catch(() => [])) || [];
        const owned = tRows[0];
        if (!isCallerTicketOwner(owned)) {
          return saveAiAndReturn('No encontré un turno activo tuyo para cancelar. Si querés revisar tu lugar, escribime por acá.');
        }
        const nowIso = new Date().toISOString();
        await supabaseRest(env, 'arm_queue_tickets', {
          method: 'PATCH',
          params: { id: `eq.${owned.id}`, tenant_id: `eq.${tenant.id}` },
          body: { status: 'cancelled', updated_at: nowIso },
        }).catch(() => {});
        await notifyUpcomingInQueue(env, tenant, qDate).catch(() => {});
        return saveAiAndReturn('¡Listo! Liberé tu lugar en la fila. Gracias por avisar; cuando quieras volver a anotarte, escribime por acá.');
      }

      // Q3) Botón "Ver mi posición" ([q_status:<id>]) — con verificación de titularidad anti-IDOR (v49)
      const qStatusMatch = effectiveMessage.match(/\[q_status:([0-9a-f-]+)\]/i);
      if (qStatusMatch && isValidUuid(qStatusMatch[1])) {
        const tId = qStatusMatch[1];
        const allToday = (await supabaseRest(env, 'arm_queue_tickets', {
          params: {
            select: 'id,ticket_number,customer_name,customer_phone,conversation_id,barber_preference,assigned_barber,status',
            tenant_id: `eq.${tenant.id}`,
            queue_date: `eq.${qDate}`,
            order: 'ticket_number.asc',
            limit: '120',
          },
        }).catch(() => [])) || [];
        const found = allToday.find((x) => x.id === tId);
        const mine = isCallerTicketOwner(found) ? found : null;
        if (!mine || mine.status === 'cancelled' || mine.status === 'no_show') {
          return saveAiAndReturn('Ese número ya no figura activo en la fila de hoy. Si querés sacar uno nuevo, escribime *"anotame en la fila"*.');
        }
        if (mine.status === 'called' || mine.status === 'in_chair') {
          const calledTxt = qCfg.profile === 'restaurant_waitlist'
            ? `🍽️ *¡Tu mesa ya está lista!* Turno *#${mine.ticket_number}* (${mine.assigned_barber || 'Mesa disponible'}). Acercate a la entrada.`
            : `✂️ *¡Ya te llamamos!* Tu *Turno #${mine.ticket_number}* está asignado a *${mine.assigned_barber || 'sillón disponible'}*. Pasá directo.`;
          return saveAiAndReturn(calledTxt);
        }
        if (mine.status === 'completed') {
          return saveAiAndReturn(`Tu *Turno #${mine.ticket_number}* figura completado. ¡Gracias por venir!`);
        }
        const waiting = allToday.filter((x) => x.status === 'waiting');
        const activeNow = allToday.filter((x) => x.status === 'called' || x.status === 'in_chair');
        const { ahead, etaMin } = computeTicketAheadAndEta(waiting, mine, qCfg, activeNow.length);
        const nowChairTxt = activeNow.length > 0
          ? `\nEn silla ahora: ${activeNow.map((a) => `#${a.ticket_number}`).join(', ')}.`
          : '';
        const card = buildQueueTicketButtonsInteractive(mine, tenant.name || 'el local', ahead, etaMin, qCfg.notify_when_ahead, qCfg.profile);
        card.body.text = `📍 *Turno #${mine.ticket_number}*\n${ahead === 0 ? '¡Sos el próximo en pasar!' : (ahead === 1 ? 'Queda solo *1 persona* delante tuyo' : `Quedan *${ahead} personas* delante tuyo`)} (~${etaMin} min aprox.).${nowChairTxt}`;
        return saveAiAndReturn(`Turno #${mine.ticket_number}: ${ahead} delante (~${etaMin} min).`, card, { skipBubble: true });
      }

      // Q0) Si estábamos esperando únicamente el nombre para anotarlo en la fila virtual
      if (currentSlots.pending_queue_join === true && !/\[q_|\[rev_/i.test(effectiveMessage)) {
        const rawClean = effectiveMessage
          .replace(/^(?:me\s+llamo|soy|mi\s+nombre\s+es|nombre:?)\s+/i, '')
          .replace(/[.!,]+$/g, '')
          .trim();
        const isAbort = /^(?:no|nada|cancelar|dej[aá]|despu[eé]s|otro\s+d[ií]a|no\s+gracias)/i.test(rawClean);
        const wordCount = rawClean ? rawClean.split(/\s+/).length : 0;

        if (isAbort) {
          const cleared = { ...currentSlots, pending_queue_join: false, pending_queue_barber: '', pending_queue_service: '' };
          conversation.collected_slots = cleared;
          await supabaseRest(env, 'arm_conversations', {
            method: 'PATCH',
            params: { id: `eq.${conversation.id}` },
            body: { collected_slots: cleared, updated_at: new Date().toISOString() },
          }).catch(() => {});
          return saveAiAndReturn('¡Sin problema! Cuando quieras pasar, escribime y vemos cómo está la fila.');
        }

        if (hasRealCustomerName(rawClean) && wordCount <= 3 && !rawClean.includes('?') && rawClean.length <= 36) {
          const formattedName = rawClean
            .split(/\s+/)
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
            .join(' ');
          const nowIso = new Date().toISOString();
          contact.full_name = formattedName;
          await supabaseRest(env, 'arm_contacts', {
            method: 'PATCH',
            params: { id: `eq.${contact.id}` },
            body: { full_name: formattedName, last_interaction_at: nowIso },
          }).catch(() => {});

          const pendingBarber = String(currentSlots.pending_queue_barber || '').trim();
          const pendingSvc = String(currentSlots.pending_queue_service || qCfg.default_service || 'Corte').trim();
          const cleared = { ...currentSlots, pending_queue_join: false, pending_queue_barber: '', pending_queue_service: '' };
          conversation.collected_slots = cleared;
          await supabaseRest(env, 'arm_conversations', {
            method: 'PATCH',
            params: { id: `eq.${conversation.id}` },
            body: { collected_slots: cleared, updated_at: nowIso },
          }).catch(() => {});

          if (qCfg.barbers.length >= 2 && !pendingBarber) {
            const allToday = (await supabaseRest(env, 'arm_queue_tickets', {
              params: {
                select: 'id,ticket_number,customer_phone,barber_preference,status',
                tenant_id: `eq.${tenant.id}`,
                queue_date: `eq.${qDate}`,
                status: 'in.(waiting,called,in_chair)',
                order: 'ticket_number.asc',
                limit: '100',
              },
            }).catch(() => [])) || [];
            const stats = getTodayQueueStats(allToday, qCfg);
            const picker = buildQueueBarberPickerInteractive(tenant.name || 'el local', qCfg, stats);
            return saveAiAndReturn(`¡Gracias ${formattedName}! Elegí con quién preferís atenderte:`, picker, { skipBubble: true });
          }

          const res = await createQueueTicket(env, tenant, {
            customerName: formattedName,
            customerPhone: input.externalUserId || null,
            conversationId: conversation.id,
            barberPreference: pendingBarber || qCfg.barbers[0] || 'Cualquiera',
            serviceTitle: pendingSvc,
            source: 'whatsapp',
          });
          const card = buildQueueTicketButtonsInteractive(
            res.ticket,
            tenant.name || 'el local',
            res.ahead,
            res.etaMin,
            qCfg.notify_when_ahead,
            qCfg.profile
          );
          return saveAiAndReturn(
            `Turno #${res.ticket.ticket_number} asignado a ${formattedName} — ${res.ahead} delante.`,
            card,
            { skipBubble: true }
          );
        }
      }

      // Q4) Selección de barbero ([q_barber:<nombre>])
      const qBarberMatch = effectiveMessage.match(/\[q_barber:([^\]]+)\]/i);
      if (qBarberMatch) {
        const chosenBarber = qBarberMatch[1].trim() || 'Cualquiera';
        if (!hasRealCustomerName(contact.full_name)) {
          const nextSlots = {
            ...currentSlots,
            pending_queue_join: true,
            pending_queue_barber: chosenBarber,
            pending_queue_service: qCfg.default_service || 'Corte',
          };
          conversation.collected_slots = nextSlots;
          await supabaseRest(env, 'arm_conversations', {
            method: 'PATCH',
            params: { id: `eq.${conversation.id}` },
            body: { collected_slots: nextSlots, updated_at: new Date().toISOString() },
          }).catch(() => {});
          return saveAiAndReturn('¡Dale! ¿Cómo es tu nombre así te anoto en la fila y te paso tu número?');
        }
        const res = await createQueueTicket(env, tenant, {
          customerName: String(contact.full_name || 'Cliente').trim(),
          customerPhone: input.externalUserId || null,
          conversationId: conversation.id,
          barberPreference: chosenBarber,
          serviceTitle: qCfg.default_service || 'Corte',
          source: 'whatsapp',
        });
        const card = buildQueueTicketButtonsInteractive(
          res.ticket,
          tenant.name || 'el local',
          res.ahead,
          res.etaMin,
          qCfg.notify_when_ahead,
          qCfg.profile
        );
        return saveAiAndReturn(
          `Turno #${res.ticket.ticket_number} asignado (${chosenBarber}) — ${res.ahead} delante.`,
          card,
          { skipBubble: true }
        );
      }

      // Q5) Frase directa de QR de puerta (barbería o bar/bodegón — incluso con opción preelegida desde /arm-fila)
      if (/sacar\s+n[uú]mero|anotame\s+en\s+la\s+fila|anotarme\s+en\s+la\s+lista|anotarme\s+para\s+mesa|lista\s+de\s+espera|entrar\s+a\s+la\s+fila|sumarme\s+a\s+la\s+fila/i.test(effectiveMessage)) {
        const allToday = (await supabaseRest(env, 'arm_queue_tickets', {
          params: {
            select: 'id,ticket_number,customer_phone,barber_preference,status',
            tenant_id: `eq.${tenant.id}`,
            queue_date: `eq.${qDate}`,
            status: 'in.(waiting,called,in_chair)',
            order: 'ticket_number.asc',
            limit: '100',
          },
        }).catch(() => [])) || [];

        const existing = allToday.find((x) => x.customer_phone && x.customer_phone === input.externalUserId);
        if (existing) {
          const waiting = allToday.filter((x) => x.status === 'waiting');
          const pos = existing.status === 'waiting'
            ? computeTicketAheadAndEta(waiting, existing, qCfg)
            : { ahead: 0, etaMin: 0 };
          const card = buildQueueTicketButtonsInteractive(existing, tenant.name || 'el local', pos.ahead, pos.etaMin, qCfg.notify_when_ahead, qCfg.profile);
          return saveAiAndReturn(`Ya tenés el Turno #${existing.ticket_number} activo.`, card, { skipBubble: true });
        }

        const preOptMatch = effectiveMessage.match(/\(Opci[oó]n:\s*([^)]+)\)/i);
        const preSelected = preOptMatch ? preOptMatch[1].trim() : '';

        if (qCfg.barbers.length >= 2 && !preSelected) {
          const stats = getTodayQueueStats(allToday, qCfg);
          const picker = buildQueueBarberPickerInteractive(tenant.name || 'el local', qCfg, stats);
          return saveAiAndReturn(`Elegí opción para la fila de ${tenant.name}.`, picker, { skipBubble: true });
        }

        const res = await createQueueTicket(env, tenant, {
          customerName: String(contact.full_name || 'Cliente').trim(),
          customerPhone: input.externalUserId || null,
          conversationId: conversation.id,
          barberPreference: preSelected || qCfg.barbers[0] || 'Cualquiera',
          serviceTitle: qCfg.default_service || 'Corte',
          source: 'whatsapp',
        });
        const card = buildQueueTicketButtonsInteractive(res.ticket, tenant.name || 'el local', res.ahead, res.etaMin, qCfg.notify_when_ahead, qCfg.profile);
        return saveAiAndReturn(`Turno #${res.ticket.ticket_number} asignado.`, card, { skipBubble: true });
      }
    }

    // 000) Respuesta de Formulario Nativo WhatsApp Flow ([wa_flow_submit:{...}])
    const flowMatch = effectiveMessage.match(/\[wa_flow_submit:(\{[\s\S]*\})\]/);
    if (flowMatch) {
      let flowData = {};
      try { flowData = JSON.parse(flowMatch[1]); } catch {}

      const nowIso = new Date().toISOString();
      const mergedSlots = { ...currentSlots };
      for (const [k, v] of Object.entries(flowData)) {
        if (k === 'flow_token' || v === null || v === undefined || String(v).trim() === '') continue;
        mergedSlots[k] = typeof v === 'string' ? v.trim() : v;
      }
      if (flowData.servicio) mergedSlots.servicio = String(flowData.servicio).trim();
      if (flowData.customer_name) mergedSlots.customer_name = String(flowData.customer_name).trim();
      mergedSlots.flow_completed_at = nowIso;
      mergedSlots.booking_state = 'awaiting_slot';
      mergedSlots.booking_unlocked_at = nowIso;

      conversation.collected_slots = mergedSlots;
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { collected_slots: mergedSlots, updated_at: nowIso },
      }).catch(() => {});

      if (flowData.customer_name) {
        contact.full_name = String(flowData.customer_name).trim();
        await supabaseRest(env, 'arm_contacts', {
          method: 'PATCH',
          params: { id: `eq.${contact.id}` },
          body: { full_name: contact.full_name, funnel_stage: 'calificando', last_interaction_at: nowIso },
        }).catch(() => {});
      }

      // Chequeo suave de peso si es veterinaria
      if (isVetTenant(tenant) && flowData.pet_weight_kg) {
        const wSanity = checkWeightSanity(flowData.pet_breed || '', Number(flowData.pet_weight_kg));
        if (!wSanity.ok) {
          return saveAiAndReturn(
            `¡Recibí tus datos! Solo una consulta rápida antes de pasar a los horarios: ${wSanity.warning} ¿Me confirmás el peso?`
          );
        }
      }

      // Mostrar selector de recursos (si tiene 2+) o directo la lista de horarios reales!
      const tenantRes = getTenantResources(tenant);
      if (tenantRes.length >= 2 && !mergedSlots.selected_resource) {
        const resPicker = buildResourcePickerInteractive(tenant.name || 'el local', tenantRes);
        return saveAiAndReturn('¡Datos recibidos! Elegí con quién o dónde preferís atenderte:', resPicker, { skipBubble: true });
      }

      const booked = (await supabaseRest(env, 'arm_appointments', {
        params: { select: 'id,starts_at,duration_min,status,professional_name', tenant_id: `eq.${tenant.id}`, starts_at: `gte.${nowIso}`, limit: '150' },
      })) || [];
      const slots = computeAvailableSlots(tenant, booked, {
        daysAhead: 5,
        durationMin: 60,
        maxSlots: 10,
        resourceName: mergedSlots.selected_resource || '',
      });
      if (!slots.length) {
        return saveAiAndReturn('¡Datos recibidos! Por ahora no veo horarios libres en los próximos días; decime qué día preferís y lo revisamos.');
      }
      const picker = buildWhatsAppSlotsInteractive(tenant.name || 'el local', mergedSlots.servicio || 'tu turno', slots);
      const firstName = flowData.customer_name ? ` ${String(flowData.customer_name).trim().split(' ')[0]}` : '';
      return saveAiAndReturn(`¡Gracias${firstName}, ya tengo todos tus datos! Ahora tocá el botón para elegir día y horario:`, picker);
    }

    const isCallerRecordOwner = (row) => {
      if (!row) return false;
      if (row.conversation_id && row.conversation_id === conversation.id) return true;
      if (row.customer_phone && phonesMatch(row.customer_phone, input.externalUserId)) return true;
      return false;
    };

    // 00T) Botones post-servicio en mesa con validación anti-IDOR (v49)
    const tblOkMatch = effectiveMessage.match(/\[tbl_ok:([0-9a-f-]+)\]/i);
    if (tblOkMatch && isValidUuid(tblOkMatch[1])) {
      const oId = tblOkMatch[1];
      const oRows = (await supabaseRest(env, 'arm_orders', {
        params: { select: 'id,customer_phone,conversation_id', id: `eq.${oId}`, tenant_id: `eq.${tenant.id}`, limit: '1' },
      }).catch(() => [])) || [];
      if (!isCallerRecordOwner(oRows[0])) {
        return saveAiAndReturn('No pude asociar esa acción a un pedido tuyo. Escribime si necesitás algo en tu mesa.');
      }
      const nowIso = new Date().toISOString();
      await supabaseRest(env, 'arm_orders', {
        method: 'PATCH',
        params: { id: `eq.${oRows[0].id}`, tenant_id: `eq.${tenant.id}` },
        body: { notified_status: 'review_sent', updated_at: nowIso },
      }).catch(() => {});

      const revUrl = getTenantReviewUrl(tenant);
      if (revUrl) {
        const cta = buildCtaUrlInteractive({
          headerText: '¡Qué alegría!',
          bodyText: `Nos pone contentos que estén disfrutando en ${tenant.name}. Cuando terminen, si nos dejás tu reseña en Google en 10 segundos nos ayudás un montón:`,
          footerText: 'Reseña oficial en Google',
          buttonText: 'Dejar reseña',
          url: revUrl,
        });
        return saveAiAndReturn('¡Qué alegría! Te dejo el botón para calificarnos en Google cuando terminen.', cta, { skipBubble: true });
      }
      return saveAiAndReturn(`¡Qué alegría que esté todo bien en ${tenant.name}! Cualquier cosa que necesiten, escribinos por acá.`);
    }

    const tblMoreMatch = effectiveMessage.match(/\[tbl_more:([0-9a-f-]+)\]/i);
    if (tblMoreMatch && isValidUuid(tblMoreMatch[1])) {
      const oId = tblMoreMatch[1];
      const rows = (await supabaseRest(env, 'arm_orders', {
        params: { select: 'id,table_number,customer_phone,conversation_id', id: `eq.${oId}`, tenant_id: `eq.${tenant.id}`, limit: '1' },
      }).catch(() => [])) || [];
      const ownedOrd = isCallerRecordOwner(rows[0]) ? rows[0] : null;
      const mesaNum = String(ownedOrd?.table_number || currentSlots.pending_table_number || '').trim();
      if (mesaNum && ownedOrd) {
        const tok = await computeTableToken(tenant, mesaNum, env);
        const siteBase = String(env.APP_BASE_URL || 'https://eskalapp.com').replace(/\/$/, '');
        const menuUrl = `${siteBase}/arm-mesa?slug=${encodeURIComponent(tenant.slug)}&mesa=${encodeURIComponent(mesaNum)}&token=${tok}`;
        const cta = buildCtaUrlInteractive({
          headerText: `Carta · Mesa ${mesaNum}`,
          bodyText: `Tocá abajo para abrir la carta de tu mesa y sumar bebidas, postre o lo que quieran pedir:`,
          footerText: tenant.name || 'Carta digital',
          buttonText: 'Abrir carta',
          url: menuUrl,
        });
        return saveAiAndReturn(`Te dejo el acceso directo a la carta de Mesa ${mesaNum}.`, cta, { skipBubble: true });
      }
      return saveAiAndReturn('¡Claro! Decime qué te gustaría sumar —bebidas, postre o algún plato— y te lo pasamos.');
    }

    const tblHelpMatch = effectiveMessage.match(/\[tbl_help:([0-9a-f-]+)\]/i);
    if (tblHelpMatch && isValidUuid(tblHelpMatch[1])) {
      const oId = tblHelpMatch[1];
      const rows = (await supabaseRest(env, 'arm_orders', {
        params: { select: 'id,table_number,order_number,customer_phone,conversation_id', id: `eq.${oId}`, tenant_id: `eq.${tenant.id}`, limit: '1' },
      }).catch(() => [])) || [];
      const ownedOrd = isCallerRecordOwner(rows[0]) ? rows[0] : null;
      if (!ownedOrd) {
        return saveAiAndReturn('Avisame en qué número de mesa estás y ya le aviso al encargado.');
      }
      const mesaNum = ownedOrd.table_number || currentSlots.pending_table_number || '?';
      const nowIso = new Date().toISOString();
      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const cutoff4h = Date.now() - 4 * 60 * 60 * 1000;
      const activeCalls = (Array.isArray(prevCfg.salon_calls) ? prevCfg.salon_calls : [])
        .filter((c) => c && !c.resolved_at && new Date(c.created_at || 0).getTime() >= cutoff4h)
        .slice(0, 24);
      const newCall = {
        id: `sc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        mesa: String(mesaNum),
        type: 'waiter',
        reason: `Necesito al mozo (WhatsApp · Pedido #${ownedOrd.order_number || ''})`,
        payment_method: '',
        conversation_id: conversation.id,
        created_at: nowIso,
        resolved_at: null,
      };
      await Promise.all([
        supabaseRest(env, 'arm_handoff_events', {
          method: 'POST',
          body: {
            tenant_id: tenant.id,
            conversation_id: conversation.id,
            priority: 'amarillo',
            reason: 'atencion_mesa',
            summary_3_lines: `Mesa ${mesaNum} (Pedido #${ownedOrd.order_number || ''}) tocó "Necesito al mozo" desde el seguimiento post-servicio.`,
          },
        }).catch(() => {}),
        supabaseRest(env, 'arm_tenants', {
          method: 'PATCH',
          params: { id: `eq.${tenant.id}` },
          body: {
            agent_config: { ...prevCfg, salon_calls: [newCall, ...activeCalls].slice(0, 25) },
            updated_at: nowIso,
          },
        }).catch(() => {}),
      ]);
      return saveAiAndReturn(`Ya le avisé al encargado, en un momento se acercan a Mesa ${mesaNum}.`);
    }

    // 00A) Filtro Inteligente de Reseñas: "Excelente" -> botón CTA URL a Google Maps
    if (/\[rev_good\]/i.test(effectiveMessage)) {
      const revUrl = getTenantReviewUrl(tenant);
      if (revUrl) {
        const cta = buildCtaUrlInteractive({
          headerText: '¡Muchas gracias!',
          bodyText: `Nos alegra muchísimo que hayas tenido una excelente experiencia en ${tenant.name}. Si nos dejás tu opinión en Google Maps en 10 segundos nos ayudás un montón:`,
          footerText: 'Reseña oficial en Google',
          buttonText: 'Dejar reseña',
          url: revUrl,
        });
        return saveAiAndReturn('¡Gracias por tu valoración! Te dejo el botón directo para calificarnos en Google Maps.', cta, { skipBubble: true });
      }
      return saveAiAndReturn('¡Muchas gracias por tu valoración! Nos alegra que hayas tenido una excelente experiencia.');
    }

    // 00B) Filtro Inteligente de Reseñas: "Se puede mejorar" -> NO mandar link de Google + pedir detalle + alertar al dueño
    if (/\[rev_bad\]/i.test(effectiveMessage)) {
      const nowIso = new Date().toISOString();
      const markedSlots = { ...currentSlots, awaiting_bad_review_detail: nowIso };
      conversation.collected_slots = markedSlots;
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { collected_slots: markedSlots, updated_at: nowIso },
      }).catch(() => {});
      await supabaseRest(env, 'arm_handoff_events', {
        method: 'POST',
        body: {
          tenant_id: tenant.id,
          conversation_id: conversation.id,
          priority: 'amarillo',
          reason: 'feedback_mejora_cliente',
          summary_3_lines: `El cliente marcó "Se puede mejorar" en la encuesta post-atención. Se retuvo el link de Google Reviews y se le pidió detalle privado.`,
        },
      }).catch(() => {});
      return saveAiAndReturn(
        `Gracias por avisarnos con sinceridad. Queremos que tu experiencia en ${tenant.name} sea excelente: ¿nos contás brevemente qué pasó así lo ve el encargado y lo resolvemos?`
      );
    }

    // 00B-2) Captura del descargo privado después de tocar "Se puede mejorar" -> pausa para recuperación humana + alerta al dueño
    if (currentSlots.awaiting_bad_review_detail && !/\[(?:q_|slot_|confirm_|rem_|tbl_|rev_)/i.test(effectiveMessage)) {
      const startedMs = new Date(currentSlots.awaiting_bad_review_detail).getTime();
      const isFresh = Number.isFinite(startedMs) && (Date.now() - startedMs) < 2 * 60 * 60 * 1000;
      const nowIso = new Date().toISOString();
      const clearedSlots = { ...currentSlots, awaiting_bad_review_detail: '' };
      conversation.collected_slots = clearedSlots;

      if (isFresh) {
        await supabaseRest(env, 'arm_handoff_events', {
          method: 'POST',
          body: {
            tenant_id: tenant.id,
            conversation_id: conversation.id,
            priority: 'rojo',
            reason: 'reclamo_privado_post_atencion',
            summary_3_lines: `Descargo privado (link de Google retenido): "${effectiveMessage.slice(0, 260)}"`,
          },
        }).catch(() => {});

        const replyRecovery = `Gracias por contarnos. Ya le pasé tu mensaje directo al encargado de ${tenant.name} para que te responda personalmente y podamos compensarlo.`;
        await supabaseRest(env, 'arm_messages', {
          method: 'POST',
          body: {
            tenant_id: tenant.id,
            conversation_id: conversation.id,
            sender_type: 'ai',
            content: replyRecovery,
            media_type: 'text',
          },
        }).catch(() => {});
        await supabaseRest(env, 'arm_conversations', {
          method: 'PATCH',
          params: { id: `eq.${conversation.id}` },
          body: { status: 'human_paused', collected_slots: clearedSlots, last_ai_msg_at: nowIso, updated_at: nowIso },
        }).catch(() => {});
        return {
          skipped: false,
          conversationId: conversation.id,
          status: 'human_paused',
          bubbles: [replyRecovery],
          mediaUrls: [],
          interactivePayload: null,
          secondaryInteractivePayload: null,
          locationPayload: null,
          documentPayload: null,
          collectedSlots: clearedSlots,
          voiceConfig: { mode: 'off', provider: null, voice: null, instructions: null },
          debug: { fastPath: 'private_bad_review_captured' },
        };
      } else {
        await supabaseRest(env, 'arm_conversations', {
          method: 'PATCH',
          params: { id: `eq.${conversation.id}` },
          body: { collected_slots: clearedSlots, updated_at: nowIso },
        }).catch(() => {});
      }
    }

    // 00C) Selección previa de Profesional / Cancha / Gabinete ([res_pick:<nombre>])
    const resPickMatch = effectiveMessage.match(/\[res_pick:([^\]]+)\]/i);
    if (resPickMatch) {
      const chosenResource = resPickMatch[1].trim();
      const nowIso = new Date().toISOString();
      const nextSlots = {
        ...currentSlots,
        selected_resource: chosenResource,
        booking_state: 'awaiting_slot',
        booking_unlocked_at: nowIso,
      };
      conversation.collected_slots = nextSlots;
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { collected_slots: nextSlots, updated_at: nowIso },
      }).catch(() => {});

      const booked = (await supabaseRest(env, 'arm_appointments', {
        params: { select: 'id,starts_at,duration_min,status,professional_name', tenant_id: `eq.${tenant.id}`, starts_at: `gte.${nowIso}`, limit: '150' },
      })) || [];
      const slots = computeAvailableSlots(tenant, booked, {
        daysAhead: 5,
        durationMin: 60,
        maxSlots: 10,
        resourceName: chosenResource,
      });
      if (!slots.length) {
        return saveAiAndReturn(`Por ahora no hay horarios libres para *${chosenResource}* en los próximos días. ¿Querés probar con otra opción?`);
      }
      const picker = buildWhatsAppSlotsInteractive(
        tenant.name || 'el local',
        `${chosenResource}${currentSlots.servicio ? ` · ${currentSlots.servicio}` : ''}`,
        slots
      );
      return saveAiAndReturn(`Estos son los horarios disponibles para *${chosenResource}*:`, picker, { skipBubble: true });
    }

    // 0A) Botón de Recordatorio: "Confirmo asistencia" ([rem_ok:<id>]) — anti-IDOR (v49)
    const remOkMatch = effectiveMessage.match(/\[rem_ok:([0-9a-f-]+)\]/i);
    if (remOkMatch && isValidUuid(remOkMatch[1])) {
      const apId = remOkMatch[1];
      const nowIso = new Date().toISOString();
      const rows = (await supabaseRest(env, 'arm_appointments', {
        params: { select: '*', id: `eq.${apId}`, tenant_id: `eq.${tenant.id}`, limit: '1' },
      })) || [];
      const ap = isCallerRecordOwner(rows[0]) ? rows[0] : null;
      if (!ap || ap.status === 'cancelled') {
        return saveAiAndReturn('Ese turno figura cancelado. Si querés agendar uno nuevo, escribime y te paso los horarios libres.');
      }
      await supabaseRest(env, 'arm_appointments', {
        method: 'PATCH',
        params: { id: `eq.${ap.id}` },
        body: { reminder_confirmed_at: nowIso, updated_at: nowIso },
      }).catch(() => {});
      const whenLabel = formatArDateTimeLabel(ap.starts_at);
      const activeMode = ap.service_mode || resolveServiceMode(tenant, currentSlots);
      const txt = activeMode === 'on_site'
        ? `¡Perfecto, gracias por confirmar! Queda confirmada la visita a tu domicilio el *${whenLabel}* (${ap.service_title}).`
        : `¡Genial, gracias por confirmar! Te esperamos el *${whenLabel}* para ${ap.service_title}.`;
      return saveAiAndReturn(txt);
    }

    // 0B) Botón de Recordatorio: "Reprogramar" ([rem_resched:<id>])
    const remReschedMatch = effectiveMessage.match(/\[rem_resched:([0-9a-f-]+)\]/i);
    if (remReschedMatch) {
      const nowIso = new Date().toISOString();
      const unlockedSlots = {
        ...currentSlots,
        booking_state: 'awaiting_slot',
        booking_unlocked_at: nowIso,
      };
      conversation.collected_slots = unlockedSlots;
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { collected_slots: unlockedSlots, updated_at: nowIso },
      }).catch(() => {});
      const booked = (await supabaseRest(env, 'arm_appointments', {
        params: { select: 'id,starts_at,duration_min,status,professional_name', tenant_id: `eq.${tenant.id}`, starts_at: `gte.${nowIso}`, limit: '120' },
      })) || [];
      const slots = computeAvailableSlots(tenant, booked, { daysAhead: 5, durationMin: 60, maxSlots: 10 });
      const picker = buildWhatsAppSlotsInteractive(tenant.name || 'el local', currentSlots.servicio || currentSlots.pedido_actual || '', slots);
      return saveAiAndReturn('Sin problema, reprogramamos tu turno. Elegí el nuevo día y horario disponible (al confirmarlo se libera el anterior):', picker);
    }

    if (appointmentsEnabledNow) {
    // A) Botón "Confirmar turno" ([confirm_ap:<id>]) — anti-IDOR (v49)
    const confirmMatch = effectiveMessage.match(/\[confirm_ap:([0-9a-f-]+)\]/i);
    if (confirmMatch && isValidUuid(confirmMatch[1])) {
      const apId = confirmMatch[1];
      const rows = (await supabaseRest(env, 'arm_appointments', {
        params: { select: '*', id: `eq.${apId}`, tenant_id: `eq.${tenant.id}`, limit: '1' },
      })) || [];
      const ap = isCallerRecordOwner(rows[0]) ? rows[0] : null;
      if (!ap || ap.status === 'cancelled') {
        return saveAiAndReturn(
          'Esa reserva temporal venció porque pasaron más de 10 minutos sin confirmar y el horario se liberó. Escribime si querés que te pase los horarios disponibles de nuevo.'
        );
      }

      const nowIso = new Date().toISOString();
      // Si tenía otro turno confirmado previo (reprogramación), cancelarlo al confirmar el nuevo
      const prevConfirmed = (await findCustomerFutureAppointments(env, tenant.id, input.externalUserId))
        .filter((x) => x.id !== ap.id && x.status === 'confirmed');
      for (const oldAp of prevConfirmed) {
        await supabaseRest(env, 'arm_appointments', {
          method: 'PATCH',
          params: { id: `eq.${oldAp.id}` },
          body: { status: 'cancelled', updated_at: nowIso },
        }).catch(() => {});
      }

      await supabaseRest(env, 'arm_appointments', {
        method: 'PATCH',
        params: { id: `eq.${ap.id}` },
        body: { status: 'confirmed', updated_at: nowIso },
      });
      await pushCalendarWebhook(tenant, 'confirmed', { ...ap, status: 'confirmed' }).catch(() => {});
      if (isPromotorTenant(tenant)) {
        const meetBrief = buildPromotorMeetBrief(currentSlots, ap.customer_name || contact.full_name || '');
        if (meetBrief) {
          await supabaseRest(env, 'arm_appointments', {
            method: 'PATCH',
            params: { id: `eq.${ap.id}` },
            body: { notes: meetBrief.slice(0, 800), updated_at: nowIso },
          }).catch(() => {});
        }
        await sendPromotorOwnerAlert(env, tenant, {
          title: 'DEMO MEET CONFIRMADA',
          leadName: ap.customer_name || contact.full_name || 'Prospecto',
          leadPhone: input.externalUserId,
          businessVertical: currentSlots.rubro_negocio || ap.service_title || '',
          recommendedPlan: currentSlots.plan_sugerido || '',
          painSummary: currentSlots.dolor_principal || ap.notes || '',
          activeChannels: currentSlots.canales_activos || '',
          teamStructure: currentSlots.equipo_sedes || '',
          prospectEmail: currentSlots.email_prospecto || '',
          demoWhen: formatArDateTimeLabel(ap.starts_at),
          briefSummary: meetBrief,
        }).catch(() => {});
        await supabaseRest(env, 'arm_handoff_events', {
          method: 'POST',
          body: {
            tenant_id: tenant.id,
            conversation_id: conversation.id,
            priority: 'amarillo',
            reason: 'demo_meet_agendada',
            summary_3_lines: (`Demo Meet ${formatArDateTimeLabel(ap.starts_at)} · ${meetBrief || `${ap.customer_name || 'Prospecto'} (${currentSlots.rubro_negocio || ap.service_title})`}`).slice(0, 500),
          },
        }).catch(() => {});
      }
      let inmoCrmLocked = currentSlots.inmo_crm;
      if (isInmoTenant(tenant)) {
        const crm = currentSlots.inmo_crm && typeof currentSlots.inmo_crm === 'object' ? { ...currentSlots.inmo_crm } : {};
        const capiEvents = Array.isArray(crm.capi_events) ? [...crm.capi_events] : [];
        if (!capiEvents.some((e) => e.event_name === 'Schedule')) {
          const capiRes = await sendMetaCapiEvent(tenant, {
            eventName: 'Schedule',
            phone: input.externalUserId,
            fullName: ap.customer_name || contact.full_name || '',
            value: Number(crm.budget || 0),
            currency: crm.currency || 'USD',
            operation: crm.operation || 'venta',
            zone: crm.zone || '',
            propertyTitle: ap.service_title || '',
          }).catch(() => ({ ok: false }));
          if (capiRes?.ok) capiEvents.push({ event_name: 'Schedule', event_id: capiRes.event_id, sent_at: capiRes.sent_at });
        }
        await sendInmoAdvisorWaAlert(env, tenant, {
          title: 'VISITA CONFIRMADA',
          leadName: ap.customer_name || contact.full_name || 'Interesado',
          leadPhone: input.externalUserId,
          operation: crm.operation || 'venta',
          budget: Number(crm.budget || 0),
          currency: crm.currency || 'USD',
          zone: crm.zone || '',
          propertyTitle: ap.service_title || '',
          bantScore: Number(crm.bant_score || 0),
          visitWhen: formatArDateTimeLabel(ap.starts_at),
          isVip: Boolean(crm.is_vip),
        }).catch(() => {});
        inmoCrmLocked = { ...crm, stage: 'visita', capi_events: capiEvents.slice(-8) };
      }

      const lockedSlots = {
        ...currentSlots,
        booking_state: 'confirmed',
        active_appointment_id: ap.id,
        booking_locked_at: nowIso,
        booking_unlocked_at: '',
        ...(inmoCrmLocked ? { inmo_crm: inmoCrmLocked } : {}),
      };
      conversation.collected_slots = lockedSlots;
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { collected_slots: lockedSlots, updated_at: nowIso },
      }).catch(() => {});
      await supabaseRest(env, 'arm_contacts', {
        method: 'PATCH',
        params: { id: `eq.${contact.id}` },
        body: { funnel_stage: 'vendido', last_interaction_at: nowIso },
      }).catch(() => {});

      const whenLabel = formatArDateTimeLabel(ap.starts_at);
      const activeMode = resolveServiceMode(tenant, lockedSlots);
      if (activeMode === 'on_site') {
        const needsGps = !hasExactAddressOrGps(lockedSlots);
        const gpsPrompt = needsGps && channel === 'whatsapp'
          ? {
              type: 'location_request_message',
              body: { text: 'Para llegar sin demoras, tocá el botón de abajo y compartinos tu ubicación GPS exacta (o escribinos calle y altura):' },
              action: { name: 'send_location' },
            }
          : null;
        const addrAsk = needsGps && channel !== 'whatsapp'
          ? ' ¿Me pasás calle, altura y entre calles para dejarlo anotado?'
          : '';
        return saveAiAndReturn(
          `¡Visita confirmada! Vamos a estar pasando por tu domicilio el *${whenLabel}* por ${ap.service_title}.${addrAsk} Si necesitás cambiarla o cancelarla, avisame por acá. ¡Gracias!`,
          gpsPrompt
        );
      }
      const depCfg = getTenantDepositConfig(tenant);
      const depositCta = depCfg.enabled && depCfg.required
        ? buildCtaUrlInteractive({
            headerText: 'Confirmar con seña',
            bodyText: `Para dejar firme tu lugar${depCfg.amount ? ` (${depCfg.amount})` : ''}, tocá el botón para abonar la seña y envianos el comprobante por acá:`,
            footerText: 'Seña oficial',
            buttonText: 'Pagar seña',
            url: depCfg.url,
          })
        : null;
      const resLabel = ap.professional_name ? ` (${ap.professional_name})` : '';
      const bt = getBookingTerm(tenant, activeMode);
      if (isPromotorTenant(tenant)) {
        const cleanDemoTitle = buildPromotorCleanDemoTitle(currentSlots, ap.service_title);
        const proposalOffer = currentSlots?.propuesta_enviada_at
          ? ''
          : '\n\nSi querés ir revisando el detalle antes del Meet, ¿te mando la propuesta comercial en PDF por acá o preferís pasarme tu mail para enviártela por correo?';
        return saveAiAndReturn(
          `${bt.confirmed} Nos conectamos en el Meet el *${whenLabel}* (${cleanDemoTitle}). Antes de la charla te pasamos el enlace por acá. Si necesitás cambiar el horario, escribime sin problema.${proposalOffer}`,
          null,
          { locationPayload: null }
        );
      }
      const pron = (bt.noun === 'cita' || bt.noun === 'visita' || bt.noun === 'reserva') ? 'la' : 'lo';
      return saveAiAndReturn(
        `${bt.confirmed} Te esperamos el *${whenLabel}* por ${ap.service_title}${resLabel}. Si más adelante necesitás cambiar${pron} o cancelar${pron}, escribime por acá. ¡Gracias!`,
        depositCta,
        { locationPayload: extractTenantLocationPin(tenant) }
      );
    }

    // B) Botón "Cambiar horario" ([change_ap:<id>]) — anti-IDOR (v49)
    const changeMatch = effectiveMessage.match(/\[change_ap:([0-9a-f-]+)\]/i);
    if (changeMatch && isValidUuid(changeMatch[1])) {
      const apId = changeMatch[1];
      const nowIso = new Date().toISOString();
      const chRows = (await supabaseRest(env, 'arm_appointments', {
        params: { select: 'id,customer_phone,conversation_id,status', id: `eq.${apId}`, tenant_id: `eq.${tenant.id}`, limit: '1' },
      }).catch(() => [])) || [];
      if (isCallerRecordOwner(chRows[0]) && chRows[0].status === 'pending') {
        await supabaseRest(env, 'arm_appointments', {
          method: 'PATCH',
          params: { id: `eq.${chRows[0].id}`, tenant_id: `eq.${tenant.id}`, status: 'eq.pending' },
          body: { status: 'cancelled', updated_at: nowIso },
        }).catch(() => {});
      }

      const booked = (await supabaseRest(env, 'arm_appointments', {
        params: { select: 'id,starts_at,duration_min,status,professional_name', tenant_id: `eq.${tenant.id}`, starts_at: `gte.${nowIso}`, limit: '120' },
      })) || [];
      const slots = computeAvailableSlots(tenant, booked, { daysAhead: 4, durationMin: 60, maxSlots: 10 });
      const picker = buildWhatsAppSlotsInteractive(tenant.name || 'el local', currentSlots.servicio || currentSlots.pedido_actual || '', slots);
      return saveAiAndReturn('Sin problema, liberé esa reserva temporal. Elegí otro horario disponible:', picker);
    }

    // C) Toque en la lista interactiva ([slot_iso:...])
    const slotMatch = effectiveMessage.match(/\[slot_iso:([^\]]+)\]/i);
    if (slotMatch) {
      const slotIso = slotMatch[1].trim();
      const futureAps = await findCustomerFutureAppointments(env, tenant.id, input.externalUserId);
      const activeConfirmed = futureAps.find((a) => a.status === 'confirmed');
      const isRescheduleUnlocked = currentSlots.booking_state === 'awaiting_slot' && Boolean(currentSlots.booking_unlocked_at);

      // CANDADO ANTI-TOQUE ACCIDENTAL: si ya tiene turno confirmado y NO pidió cambiarlo, bloquear!
      if (activeConfirmed && !isRescheduleUnlocked) {
        const whenLabel = formatArDateTimeLabel(activeConfirmed.starts_at);
        const bt = getBookingTerm(tenant, resolveServiceMode(tenant, currentSlots));
        const isFem = bt.noun === 'cita' || bt.noun === 'visita' || bt.noun === 'reserva' || bt.noun === 'demo';
        return saveAiAndReturn(
          `Ya tenés ${bt.poss} confirmad${isFem ? 'a' : 'o'} para el *${whenLabel}* (${activeConfirmed.service_title}), así que no hice ningún cambio.\nSi querés reprogramarl${isFem ? 'a' : 'o'} o cancelarl${isFem ? 'a' : 'o'}, escribime *"quiero cambiar mi ${bt.noun}"* o *"cancelar ${bt.noun}"*.`
        );
      }

      // Crear reserva temporal (pending por 10 min) y pedir confirmación explícita con 2 botones
      const startMs = new Date(slotIso).getTime();
      if (!Number.isFinite(startMs)) {
        return saveAiAndReturn('No pude leer ese horario. Escribime qué día te queda bien y te paso las opciones.');
      }

      const savedDur = Number(currentSlots.duracion_estimada_min);
      const durationMin = Number.isFinite(savedDur) && savedDur >= 20 && savedDur <= 180 ? Math.round(savedDur) : 60;
      const endMs = startMs + durationMin * 60000;
      const winFrom = new Date(startMs - 6 * 3600000).toISOString();
      const nearby = (await supabaseRest(env, 'arm_appointments', {
        params: { select: 'id,starts_at,duration_min,status,professional_name', tenant_id: `eq.${tenant.id}`, starts_at: `gte.${winFrom}` },
      })) || [];

      const chosenResFp = String(currentSlots.selected_resource || '').trim();
      const conflict = nearby.find((ap) => {
        if (ap.status === 'cancelled' || ap.status === 'no_show') return false;
        if (chosenResFp && ap.professional_name && ap.professional_name.toLowerCase() !== chosenResFp.toLowerCase()) {
          return false;
        }
        const s = new Date(ap.starts_at).getTime();
        const e = s + (Number(ap.duration_min || 30) * 60000);
        return startMs < e && endMs > s;
      });

      if (conflict) {
        return saveAiAndReturn('Justo se ocupó ese horario recién. Escribime y te paso los horarios libres actualizados.');
      }

      const nowIso = new Date().toISOString();
      // Cancelar cualquier pre-reserva pending vieja del mismo cliente
      for (const pAp of futureAps.filter((a) => a.status === 'pending')) {
        await supabaseRest(env, 'arm_appointments', {
          method: 'PATCH',
          params: { id: `eq.${pAp.id}` },
          body: { status: 'cancelled', updated_at: nowIso },
        }).catch(() => {});
      }

      const baseSrv = String(currentSlots.servicio || currentSlots.pedido_actual || 'Turno').trim();
      const nivelTag = currentSlots.nivel_diseno && !baseSrv.toLowerCase().includes(String(currentSlots.nivel_diseno).toLowerCase())
        ? ` (${currentSlots.nivel_diseno})`
        : '';
      const serviceTitle = isPromotorTenant(tenant)
        ? buildPromotorCleanDemoTitle(currentSlots, baseSrv)
        : `${baseSrv}${nivelTag}`.trim().slice(0, 140);
      const apRow = {
        tenant_id: tenant.id,
        customer_name: String(contact.full_name || 'Cliente').trim().slice(0, 120),
        customer_phone: input.externalUserId || null,
        service_title: serviceTitle,
        professional_name: chosenResFp ? chosenResFp.slice(0, 80) : null,
        starts_at: new Date(startMs).toISOString(),
        duration_min: durationMin,
        status: 'pending',
        source: 'whatsapp',
        notes: (isPromotorTenant(tenant) ? (buildPromotorMeetBrief(currentSlots, contact.full_name || '') || String(currentSlots.notas_adicionales || '').trim()) : String(currentSlots.notas_adicionales || '').trim()).slice(0, 800) || null,
        ...(isVetTenant(tenant) ? {
          pet_name: String(currentSlots.pet_name || '').trim().slice(0, 80) || null,
          pet_breed: String(currentSlots.pet_breed || '').trim().slice(0, 80) || null,
          pet_weight_kg: Number.isFinite(Number(currentSlots.pet_weight_kg)) && Number(currentSlots.pet_weight_kg) > 0 ? Number(currentSlots.pet_weight_kg) : null,
          pet_size: inferPetSize(currentSlots.pet_weight_kg),
          needs_muzzle: currentSlots.needs_muzzle === 'si' ? true : (currentSlots.needs_muzzle === 'no' ? false : null),
          is_first_visit: currentSlots.is_first_visit === 'si' ? true : (currentSlots.is_first_visit === 'no' ? false : null),
          conversation_id: conversation.id,
        } : {}),
        created_at: nowIso,
        updated_at: nowIso,
      };

      const created = await supabaseRest(env, 'arm_appointments', {
        method: 'POST',
        prefer: 'return=representation',
        body: apRow,
      });
      const saved = Array.isArray(created) ? created[0] : apRow;

      const pendingSlots = { ...currentSlots, booking_state: 'pending_confirmation', pending_appointment_id: saved?.id || '' };
      conversation.collected_slots = pendingSlots;
      await supabaseRest(env, 'arm_conversations', {
        method: 'PATCH',
        params: { id: `eq.${conversation.id}` },
        body: { collected_slots: pendingSlots, updated_at: nowIso },
      }).catch(() => {});

      const whenLabel = formatArDateTimeLabel(apRow.starts_at);
      const activeMode = resolveServiceMode(tenant, pendingSlots);
      const confirmButtons = buildConfirmButtonsInteractive(saved.id, whenLabel, serviceTitle, activeMode, tenant);
      return saveAiAndReturn(
        `Pre-reservé ${serviceTitle} para el ${whenLabel} (válido ${HOLD_TTL_MINUTES} min).`,
        confirmButtons,
        { skipBubble: true }
      );
    }
    }
  }

  // 6. Historial reciente
  const historyRows = await supabaseRest(env, 'arm_messages', {
    params: {
      select: 'sender_type,content',
      conversation_id: `eq.${conversation.id}`,
      order: 'created_at.desc',
      limit: '15',
    },
  });

  const historyMessages = (historyRows || [])
    .reverse()
    .filter((m) => m.content && !String(m.content).startsWith(PROCESSING_PREFIX))
    .map((m) => ({
      role: m.sender_type === 'user' ? 'user' : 'assistant',
      content: m.content,
    }));

  const voiceMode = channel === 'whatsapp' ? (tenant.agent_config?.modules_enabled?.voice_replies || 'off') : 'off';
  const voiceEligible =
    voiceMode === 'always' || (voiceMode === 'mirror' && effectiveMediaType === 'audio');

  const { tools, allowedSlotKeys } = buildToolDefinitions(tenant, channel);
  const liveQueueSection = await buildLiveQueuePromptBlock(env, tenant, input.externalUserId || contact.external_id || '');
  const systemPrompt = buildSystemPrompt(
    tenant,
    contact.memory_summary || '',
    conversation.collected_slots || {},
    { voiceEligible, channel, liveQueueSection }
  );

  const messages = [{ role: 'system', content: systemPrompt }, ...historyMessages];

  const toolCtx = {
    tenant,
    channel,
    tenantId: tenant.id,
    tenantVertical: tenant.vertical || 'general',
    kitchenKdsEnabled: getEnabledModules(tenant).kitchen_kds,
    appointmentsEnabled: isAppointmentsEnabled(tenant),
    virtualQueueEnabled: isVirtualQueueEnabled(tenant),
    contactId: contact.id,
    contactName: contact.full_name || '',
    externalUserId: input.externalUserId || contact.external_id || '',
    conversationId: conversation.id,
    collectedSlots: conversation.collected_slots || {},
    allowedSlotKeys,
    mediaQueue: [],
    escalated: false,
    lastHandoff: null,
    lastCalculation: null,
    lastOrderId: null,
    lastOrderNumber: null,
    lastOrderStatus: null,
    lastAppointmentId: null,
    interactivePayload: null,
    secondaryInteractivePayload: null,
    locationPayload: null,
    documentPayload: null,
    toolsCalled: [],
  };

  // 7. Ciclo LLM + Tool Calling con timeouts ajustados (8.5s por intento)
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
  let finalReply = '';
  let modelUsed = '';

  const MAX_LLM_TURNS = 6;
  for (let turn = 0; turn < MAX_LLM_TURNS; turn++) {
    let json = null;
    let lastError = '';

    for (let round = 0; round < 2 && !json; round++) {
      if (round > 0) await sleep(550);
      for (const candidateModel of candidateQueue) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10500);
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            signal: controller.signal,
            headers: {
              Authorization: `Bearer ${env.GEMINI_API_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: candidateModel,
              temperature: 0.35,
              messages,
              ...(turn < MAX_LLM_TURNS - 1 ? { tools, tool_choice: 'auto' } : {}),
            }),
          });

          clearTimeout(timeoutId);

          if (res.ok) {
            json = await res.json();
            modelUsed = candidateModel;
            candidateQueue = [candidateModel, ...candidateQueue.filter((m) => m !== candidateModel)];
            break;
          }

          lastError = `Gemini error (${res.status}) en ${candidateModel}: ${await res.text()}`;
          if (![400, 404, 429, 503].includes(res.status)) {
            throw new Error(lastError);
          }
        } catch (err) {
          clearTimeout(timeoutId);
          if (err.name === 'AbortError') {
            lastError = `Timeout (>8.5s) en ${candidateModel}`;
            continue;
          }
          throw err;
        }
      }
    }

    if (!json) throw new Error(lastError || 'Todos los modelos de Gemini estuvieron lentos o saturados');

    const choice = json.choices?.[0]?.message;
    if (!choice) throw new Error('Respuesta vacía de Gemini');

    if (choice.tool_calls && choice.tool_calls.length > 0) {
      messages.push({
        role: 'assistant',
        content: choice.content || '',
        tool_calls: choice.tool_calls,
      });

      for (const tc of choice.tool_calls) {
        let parsedArgs = {};
        try {
          parsedArgs = JSON.parse(tc.function.arguments || '{}');
        } catch {
          parsedArgs = {};
        }
        const resultStr = await executeArmTool(env, tc.function.name, parsedArgs, toolCtx);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: tc.function.name,
          content: resultStr,
        });
      }
      continue;
    }

    finalReply = String(choice.content || '').trim();
    break;
  }

  // 7b. Chequeo final anti-carrera
  if (channel === 'whatsapp' && !input.skipBurstWait && currentMsgId) {
    const supersededDuringLlm = await isSupersededByNewerUserMessage(env, conversation.id, currentMsgId);
    if (supersededDuringLlm) {
      if (toolCtx.escalated && toolCtx.lastHandoff?.priority !== 'rojo') {
        await revertSoftHandoff(env, conversation.id, contact.id, toolCtx.lastHandoff, toolCtx.lastOrderId);
        toolCtx.escalated = false;
      }
      return {
        skipped: true,
        reason: 'superseded_during_llm',
        conversationId: conversation.id,
        status: toolCtx.escalated ? 'human_paused' : 'ai_active',
        bubbles: [],
        mediaUrls: [],
        collectedSlots: toolCtx.collectedSlots,
      };
    }
  }

  // 7c. Respaldo conservador v27: SOLO adjunta el selector si el CLIENTE pidió explícitamente ver horarios/cambiar
  //     y NO tiene la reserva cerrada/confirmada (nunca se dispara por "fue accidental" o "gracias").
  const isQueueOnlyMode = isVirtualQueueEnabled(tenant);
  const isConfirmedLocked = toolCtx.collectedSlots?.booking_state === 'confirmed';
  const flowCfgFallback = channel === 'whatsapp' ? getTenantFlowConfig(tenant) : null;
  const isDeferringClient = /lo\s+charlo|con\s+mi\s+familia|con\s+mi\s+pareja|despu[eé]s\s+te\s+aviso|m[aá]s\s+adelante|solo\s+(?:estoy\s+)?(?:mirando|averiguando|consultando)/i.test(effectiveMessage);
  const userAskedBookingIntent = !isDeferringClient && (
    isPromotorTenant(tenant)
      ? /(?:agendar|coordinar|programar)\s+(?:la\s+|una?\s+)?(?:demo|reuni[oó]n|meet|charla|llamada)|qu[eé]\s+horarios?\s+(?:tienen|hay)\s+para\s+(?:la\s+)?(?:demo|meet|reuni[oó]n)|pasame\s+(?:los\s+)?horarios/i.test(effectiveMessage)
      : (isInmoTenant(tenant)
          ? /(?:agendar|coordinar|programar|sacar)\s+(?:una?\s+)?(?:visita|reuni[oó]n|cita)|pasar\s+a\s+verl[ao]|ir\s+a\s+verl[ao]|qu[eé]\s+horarios?\s+(?:tienen|hay)|horarios?\s+para\s+visitar|reprogramar\s+(?:la\s+|mi\s+)?visita/i.test(effectiveMessage)
          : /(?:horarios?\s+disponibles?|disponibilidad\s+(?:de\s+)?(?:turnos?|horarios?|visitas?)|qu[eé]\s+horarios|sacar\s+turno|pedir\s+turno|quiero\s+(?:un\s+)?turno|quer[ií]a\s+(?:un\s+)?turno|turno\s+para|agendar\s+(?:un\s+|una\s+)?(?:turno|visita|cita)|coordinar\s+(?:una?\s+)?visita|reservar\s+(?:un\s+|una\s+)?(?:turno|cancha|horario)|cambiar\s+(?:el\s+|mi\s+)?turno|reprogramar)/i.test(effectiveMessage))
  );

  // Si tiene Flow configurado y todavía no lo completó, disparar el Flow en vez de la lista de horarios
  if (
    !isQueueOnlyMode &&
    toolCtx.appointmentsEnabled &&
    flowCfgFallback &&
    !toolCtx.collectedSlots?.flow_completed_at &&
    !isConfirmedLocked &&
    !toolCtx.lastAppointmentId &&
    !toolCtx.interactivePayload &&
    userAskedBookingIntent
  ) {
    toolCtx.interactivePayload = buildWhatsAppFlowInteractive(flowCfgFallback, conversation.id);
    if (!/bot[oó]n|formulario|complet/i.test(finalReply)) {
      finalReply = `¡Hola! Para agilizar tu turno, tocá el botón *${flowCfgFallback.flow_cta}* acá abajo y enseguida te muestro los horarios reales disponibles.`;
    }
  } else if (
    !isQueueOnlyMode &&
    toolCtx.appointmentsEnabled &&
    !toolCtx.lastAppointmentId &&
    !toolCtx.interactivePayload &&
    userAskedBookingIntent &&
    (!isConfirmedLocked || /cambiar|reprogramar/i.test(effectiveMessage))
  ) {
    try {
      const nowIso = new Date().toISOString();
      const booked = (await supabaseRest(env, 'arm_appointments', {
        params: {
          select: 'id,starts_at,duration_min,status,professional_name',
          tenant_id: `eq.${tenant.id}`,
          starts_at: `gte.${nowIso}`,
          order: 'starts_at.asc',
          limit: '100',
        },
      })) || [];
      const autoSlots = computeAvailableSlots(tenant, booked, {
        daysAhead: 4,
        durationMin: 60,
        preferredPeriod: /ma[ñn]ana/i.test(effectiveMessage) ? 'manana' : (/tarde/i.test(effectiveMessage) ? 'tarde' : 'any'),
        maxSlots: 10,
      });
      if (autoSlots.length > 0) {
        toolCtx.interactivePayload = buildWhatsAppSlotsInteractive(
          isPromotorTenant(tenant) ? 'EskalApp' : (tenant.name || 'el local'),
          isPromotorTenant(tenant)
            ? buildPromotorCleanDemoTitle(toolCtx.collectedSlots, toolCtx.collectedSlots?.servicio || '')
            : (toolCtx.collectedSlots?.servicio || toolCtx.collectedSlots?.pedido_actual || ''),
          autoSlots,
          isPromotorTenant(tenant)
        );
      }
    } catch {}
  }

  // 7c-corralon. Respaldo automático PDF: en Corralón/Materiales sobre WhatsApp, si se calculó un presupuesto real con calculate_totals y el LLM no llamó a generate_quote_pdf, adjuntarlo automáticamente
  if (
    channel === 'whatsapp' &&
    isCorralonTenant(tenant) &&
    !toolCtx.documentPayload &&
    toolCtx.lastCalculation &&
    Array.isArray(toolCtx.lastCalculation.breakdown) &&
    toolCtx.lastCalculation.breakdown.length >= 1
  ) {
    try {
      const calc = toolCtx.lastCalculation;
      const validityHours = Number(tenant.agent_config?.quote_validity_hours) || 24;
      toolCtx.documentPayload = buildQuotePdfBuffer({
        tenantName: tenant.name || 'Corralón',
        tenantVertical: tenant.vertical || 'corralon',
        customerName: toolCtx.contactName || toolCtx.collectedSlots?.customer_name || 'Cliente',
        customerPhone: toolCtx.externalUserId || '',
        deliveryZone: toolCtx.collectedSlots?.direccion || toolCtx.collectedSlots?.localidad || '',
        validityHours,
        currency: calc.currency || 'ARS',
        items: calc.breakdown,
        subtotal: calc.subtotal,
        discountAmount: calc.discountAmount,
        shippingCost: calc.shippingCost,
        grandTotal: calc.grandTotal,
        notes: toolCtx.collectedSlots?.notas_adicionales || '',
      });
    } catch (err) {
      console.error('Error generando PDF automático de corralón:', err?.message || err);
    }
  }

  // 7d. Nunca devolver respuesta vacía si se ejecutaron herramientas (100% adaptado a cada rubro — v39)
  if (!finalReply) {
    if (toolCtx.lastOrderNumber) {
      finalReply = toolCtx.lastOrderStatus === 'pending_payment'
        ? `¡Listo! Registré tu pedido *#${toolCtx.lastOrderNumber}* pendiente de pago. Apenas envíes el comprobante y lo confirmemos, pasa directo a cocina.`
        : `¡Listo! Tu pedido *#${toolCtx.lastOrderNumber}* ya quedó confirmado y en marcha. Cualquier novedad avisame por acá.`;
    } else if (toolCtx.documentPayload) {
      finalReply = isPromotorTenant(tenant)
        ? '¡Listo! Ahí te adjunté la propuesta comercial en PDF con el detalle del piloto de 20 días gratis y los planes. ¿Querés que te pase horarios para una demo de 15 minutos?'
        : '¡Listo! Ahí te adjunté el presupuesto oficial en PDF con todo el detalle.';
    } else if (toolCtx.lastAppointmentId) {
      finalReply = '¡Listo! Tu turno ya quedó registrado en nuestra agenda. Cualquier cambio avisame por acá.';
    } else if (toolCtx.interactivePayload) {
      finalReply = isQueueOnlyMode
        ? 'Ahí te dejé las opciones de la fila virtual acá abajo.'
        : 'Ahí te dejé el botón acá abajo para que elijas la opción que mejor te quede.';
    } else if (toolCtx.kitchenKdsEnabled) {
      finalReply = 'Recibí tu mensaje. ¿Me confirmás el detalle del pedido, si es delivery (con dirección) o retiro, y cómo vas a abonar?';
    } else if (toolCtx.appointmentsEnabled) {
      finalReply = 'Recibí tu mensaje. ¿Me confirmás qué día y horario te queda mejor así lo dejamos agendado?';
    } else {
      finalReply = 'Recibí tu mensaje. Contame qué necesitás y lo vemos al instante.';
    }
  }

  // 8. Burbujas + Guardrail
  const maxBubbles = Math.min(tenant.agent_config?.tone?.max_bubbles ?? 2, 2);
  const rawBubbles = finalReply
    .split(/\|\|\|?/)
    .map((b) => b.trim())
    .filter(Boolean)
    .slice(0, maxBubbles);

  const guarded = analyzeConfirmationGuardrail(rawBubbles, toolCtx.lastHandoff);
  const bubbles = guarded.bubbles;

  if (guarded.shouldRevertPrematureHandoff && toolCtx.escalated) {
    toolCtx.escalated = false;
    await revertSoftHandoff(env, conversation.id, contact.id, toolCtx.lastHandoff, toolCtx.lastOrderId);
  }

  if (bubbles.length > 0) {
    await supabaseRest(env, 'arm_messages', {
      method: 'POST',
      body: {
        tenant_id: tenant.id,
        conversation_id: conversation.id,
        sender_type: 'ai',
        content: bubbles.join('\n'),
        media_type: 'text',
      },
    });

    await supabaseRest(env, 'arm_conversations', {
      method: 'PATCH',
      params: { id: `eq.${conversation.id}` },
      body: {
        last_ai_msg_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    });
  }

  return {
    skipped: false,
    conversationId: conversation.id,
    status: toolCtx.escalated ? 'human_paused' : 'ai_active',
    bubbles: (toolCtx.suppressTextBubble && toolCtx.interactivePayload) ? [] : bubbles,
    mediaUrls: toolCtx.mediaQueue,
    interactivePayload: toolCtx.interactivePayload || null,
    secondaryInteractivePayload: toolCtx.secondaryInteractivePayload || null,
    locationPayload: toolCtx.locationPayload || null,
    documentPayload: toolCtx.documentPayload || null,
    collectedSlots: toolCtx.collectedSlots,
    voiceConfig: {
      mode: voiceMode,
      provider: tenant.agent_config?.tone?.tts_provider || null,
      voice: tenant.agent_config?.tone?.tts_voice || null,
      model: tenant.agent_config?.tone?.tts_model || null,
      profile: tenant.agent_config?.tone?.voice_profile || 'calido_proactivo',
      stability: tenant.agent_config?.tone?.tts_stability ?? null,
      style: tenant.agent_config?.tone?.tts_style ?? null,
      speed: tenant.agent_config?.tone?.tts_speed ?? null,
      instructions: tenant.agent_config?.tone?.tts_instructions || null,
    },
    debug: {
      modelUsed,
      mediaAnalysis: mediaAnalysisMeta,
      toolsCalled: toolCtx.toolsCalled,
      lastAppointmentId: toolCtx.lastAppointmentId,
      revertedPrematureHandoff: guarded.shouldRevertPrematureHandoff,
    },
  };
}
