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

function resolvePromotorDemoTitle(rawTitle = '', slots = {}) {
  const rubro = String(slots?.rubro_negocio || '').trim()
    .replace(/^(?:un|una|el|la|mi|negocio\s+de|local\s+de)\s+/i, '')
    .slice(0, 38)
    .trim();
  if (rubro) {
    const capRubro = rubro[0].toUpperCase() + rubro.slice(1);
    return `Demo EskalApp · ${capRubro}`.slice(0, 62);
  }
  const cleanRaw = String(rawTitle || '').trim();
  if (
    cleanRaw &&
    cleanRaw.length <= 42 &&
    !/solicita|propuesta|videollamada|demostraci[oó]n\s+eskalapp|turno|consulta/i.test(cleanRaw)
  ) {
    return `Demo EskalApp · ${cleanRaw}`.slice(0, 62);
  }
  return 'Demo EskalApp (15 min)';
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

  const AR_FIXED_HOLIDAYS_MD = new Set(['01-01', '03-24', '04-02', '05-01', '05-25', '07-09', '12-25']);
  const blockedDates = new Set(Array.isArray(bh.blocked_dates) ? bh.blocked_dates.map((x) => String(x || '').trim()) : []);
  const maxScanDays = Math.min(12, safeDays + 3);

  for (let d = 0; d < maxScanDays && slots.length < safeMax; d++) {
    const dayParts = toArgentinaDateParts(baseMiddayUtc + d * 86400000);
    const mdKey = `${pad2(dayParts.month)}-${pad2(dayParts.day)}`;
    const ymdKey = `${dayParts.year}-${mdKey}`;
    if (bh.skip_ar_holidays !== false && AR_FIXED_HOLIDAYS_MD.has(mdKey)) continue;
    if (blockedDates.has(ymdKey) || blockedDates.has(mdKey)) continue;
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

function buildWhatsAppSlotsInteractive(tenantName, serviceLabel, slots, { isPromotor = false } = {}) {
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
    ? `Tocá el botón para elegir el día y horario de tu ${cleanService || 'demo de 15 minutos con EskalApp'}:`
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
  const isFem = bt.noun === 'demo' || bt.noun === 'visita' || bt.noun === 'cita' || bt.noun === 'reserva';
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
  prospectEmail = '',
  demoWhen = '',
  channelNote = '',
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
    painSummary ? `🎯 Dolor: ${painSummary}` : '',
    prospectEmail ? `✉️ Email: ${prospectEmail}` : '',
    demoWhen ? `📅 Demo agendada: *${demoWhen}*` : '',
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
    slotProperties.rubro_negocio = { type: 'string', description: 'Rubro o tipo de negocio del prospecto (ej: Tienda de ropa, Pizzería, Barbería, Inmobiliaria).' };
    slotProperties.dolor_principal = { type: 'string', description: 'Cuello de botella principal mencionado por el comerciante.' };
    slotProperties.plan_sugerido = { type: 'string', enum: ['Base', 'Profesional', 'Enterprise'], description: 'Plan de EskalApp recomendado según su necesidad.' };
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
          'Genera la Propuesta Comercial ejecutiva de 1 página en PDF (piloto de 20 días gratis y planes Base $160.000 / Pro $295.000 / Enterprise $595.000 ARS) adaptada al rubro del prospecto y la envía por WhatsApp y/o correo electrónico. REGLA ANTI-APURO: NO la invoques en los primeros mensajes ni si el usuario pidió ir despacio o solo está consultando cómo funciona. Invocala únicamente cuando el prospecto pida precios, pida la propuesta/PDF, deje su mail o confirme que quiere avanzar.',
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

  return { tools, allowedSlotKeys: [...new Set([...slotKeys, 'pedido_actual', 'notas_adicionales', 'nivel_diseno', 'duracion_estimada_min', ...(isPromotorTenant(tenant) ? ['rubro_negocio', 'dolor_principal', 'plan_sugerido', 'email_prospecto', 'propuesta_enviada_at'] : []), ...(isInmoTenant(tenant) ? ['operacion', 'presupuesto_usd', 'moneda_presupuesto', 'anticipo_disponible', 'zona_interes', 'tipologia_ambientes', 'plazo_compra', 'decisor', 'propiedad_interes', 'es_inversor'] : [])])] };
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
      return JSON.stringify({ ok: false, note: 'El módulo de agenda no correspond
La vista previa solo muestra la primera parte del archivo Descárgalo para ver el resto.
Confirming successful code generation
