// API CRM Inmobiliario & Desarrolladoras (/api/arm/inmo) — EskalApp ARM v52
// Cero migraciones SQL: proyecta el embudo Kanban en tiempo real sobre arm_conversations + arm_contacts + arm_appointments + arm_knowledge_items.
// Seguridad v49.1: timingSafeEqualStr, rate limit por IP, validación UUID/slug y tenant_id scoping total.

import {
  timingSafeEqualStr,
  isValidUuid,
  isValidSlug,
  getClientIp,
  checkRateLimit,
  recordRateLimitHit,
  clearRateLimit,
  sanitizeHttpsUrlList,
} from './security.js';
import { isInmoTenant } from './service_profiles.js';
import { getMetaCapiConfig, sendMetaCapiEvent } from './meta-capi.js';

const GRAPH_API_VERSION = 'v22.0';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key, x-arm-tenant',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};

export const INMO_STAGES = ['consulta', 'calificando', 'calificado', 'visita', 'negociacion', 'cerrado', 'descartado'];
const VALID_OPERATIONS = ['venta', 'pozo', 'alquiler', 'tasacion'];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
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
    const r = await sbReq(env, 'GET', path);
    return Array.isArray(r) ? r : [];
  } catch {
    return [];
  }
}

async function resolveInmoAuth(request, env) {
  const bucket = `panel_auth:${getClientIp(request)}`;
  const rl = checkRateLimit(bucket, 15, 10 * 60 * 1000);
  if (!rl.allowed) {
    return { ok: false, status: 429, error: `Demasiados intentos fallidos. Probá en ${Math.ceil(rl.retryAfterSec / 60)} min.` };
  }

  const url = new URL(request.url);
  const providedKey = String(request.headers.get('x-arm-key') || '').trim();
  const requestedSlug = String(request.headers.get('x-arm-tenant') || url.searchParams.get('tenantSlug') || '').trim();
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();
  if (!providedKey) return { ok: false, status: 401, error: 'Falta clave de acceso (x-arm-key).' };

  const isAdmin = Boolean(adminKey && timingSafeEqualStr(providedKey, adminKey));
  let tenant = null;

  if (isAdmin) {
    if (requestedSlug && isValidSlug(requestedSlug)) {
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

  if (!tenant) {
    recordRateLimitHit(bucket, 10 * 60 * 1000);
    return { ok: false, status: 403, error: 'Clave inválida o inmobiliaria no encontrada.' };
  }
  clearRateLimit(bucket);

  if (!isInmoTenant(tenant)) {
    return {
      ok: false,
      status: 403,
      code: 'module_disabled',
      tenantName: tenant.name || tenant.slug,
      error: `El tablero CRM Inmobiliario solo se activa en negocios del rubro Inmobiliaria / Desarrolladora (rubro actual: "${tenant.vertical || 'general'}").`,
    };
  }

  return { ok: true, isAdmin, tenant };
}

export function getInmoConfig(tenant) {
  const cfg = tenant?.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  const ic = cfg.inmo_config && typeof cfg.inmo_config === 'object' ? cfg.inmo_config : {};
  const capi = getMetaCapiConfig(tenant);
  return {
    require_bant_for_visit: ic.require_bant_for_visit !== false,
    min_budget_usd: Math.max(0, Math.round(Number(ic.min_budget_usd) || 40000)),
    min_rent_ars: Math.max(0, Math.round(Number(ic.min_rent_ars) || 250000)),
    default_down_payment_pct: Math.min(80, Math.max(10, Math.round(Number(ic.default_down_payment_pct) || 35))),
    default_installments: Math.min(120, Math.max(1, Math.round(Number(ic.default_installments) || 36))),
    // Parámetros de Alquiler (ingreso total exacto)
    rent_deposit_months: Math.min(3, Math.max(0, Number(ic.rent_deposit_months ?? 1))),
    rent_commission_months: Math.min(3, Math.max(0, Number(ic.rent_commission_months ?? 1))),
    rent_reports_fee: Math.max(0, Math.round(Number(ic.rent_reports_fee ?? 35000))),
    rent_adjustment_label: String(ic.rent_adjustment_label || 'ICL cuatrimestral').trim().slice(0, 60),
    // Parámetros Inversor Pozo (Asunción / Desarrolladoras)
    pozo_roi_annual_pct: Math.min(25, Math.max(0, Number(ic.pozo_roi_annual_pct ?? 7.5))),
    pozo_appreciation_pct: Math.min(60, Math.max(0, Number(ic.pozo_appreciation_pct ?? 18))),
    // Alertas & Meta Lead Ads
    advisor_alert_whatsapp: String(ic.advisor_alert_whatsapp || tenant?.owner_whatsapp || '').replace(/\D/g, '').slice(0, 30),
    leadgen_wa_template: String(ic.leadgen_wa_template || '').trim().slice(0, 80),
    leadgen_wa_template_lang: String(ic.leadgen_wa_template_lang || 'es_AR').trim().slice(0, 12),
    // Etapa 2 (v53): Carpeta Alquileres + Ruleta de Asesores + SLA Anti-Lead Frío
    rent_income_ratio: Math.min(6, Math.max(1.5, Number(ic.rent_income_ratio ?? 3))),
    round_robin_enabled: ic.round_robin_enabled !== false,
    sla_minutes: Math.min(240, Math.max(5, Math.round(Number(ic.sla_minutes ?? 15)))),
    rr_index: Math.max(0, Math.round(Number(ic.rr_index ?? 0))),
    advisors_directory: Array.isArray(ic.advisors_directory) && ic.advisors_directory.length > 0
      ? ic.advisors_directory.slice(0, 20)
      : (Array.isArray(ic.advisors) && ic.advisors.length > 0
          ? ic.advisors.slice(0, 20).map((name) => ({ name: String(name).trim(), phone: '', specialty: 'todos' }))
          : (Array.isArray(cfg.resources) ? cfg.resources.slice(0, 20).map((name) => ({ name: String(name).trim(), phone: '', specialty: 'todos' })) : [])),
    advisors: Array.isArray(ic.advisors) && ic.advisors.length > 0
      ? ic.advisors.slice(0, 20)
      : (Array.isArray(cfg.resources) ? cfg.resources.slice(0, 20) : []),
    meta_capi: {
      enabled: capi.enabled,
      pixel_id: capi.pixel_id,
      test_event_code: capi.test_event_code,
      has_token: capi.has_token,
      token_masked: capi.token_masked,
    },
  };
}

export function parseAdvisorsDirectory(rawCsv) {
  const entries = String(rawCsv || '')
    .split(/[,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20);
  const directory = [];
  for (const raw of entries) {
    const parts = raw.split(/[:|]/).map((p) => p.trim());
    const name = (parts[0] || '').slice(0, 60);
    if (!name) continue;
    const phone = String(parts[1] || '').replace(/\D/g, '').slice(0, 30);
    const spRaw = String(parts[2] || 'todos').toLowerCase();
    const specialty = /alquil/.test(spRaw) ? 'alquiler' : (/pozo|invers/.test(spRaw) ? 'pozo' : (/vent/.test(spRaw) ? 'venta' : 'todos'));
    directory.push({ name, phone, specialty });
  }
  return directory;
}

export function pickNextAdvisorForOperation(inmoCfg, operation = 'venta', currentAdvisor = '') {
  const dir = Array.isArray(inmoCfg?.advisors_directory) ? inmoCfg.advisors_directory : [];
  if (!dir.length) return null;
  const normOp = String(operation || 'venta').toLowerCase();
  const matching = dir.filter((a) => !a.specialty || a.specialty === 'todos' || a.specialty === normOp || (normOp === 'pozo' && a.specialty === 'venta'));
  const pool = matching.length > 0 ? matching : dir;
  const startIdx = Number(inmoCfg?.rr_index || 0) % pool.length;
  let picked = pool[startIdx];
  if (currentAdvisor && pool.length > 1 && picked.name.toLowerCase() === String(currentAdvisor).toLowerCase()) {
    picked = pool[(startIdx + 1) % pool.length];
  }
  return { advisor: picked, nextIndex: (Number(inmoCfg?.rr_index || 0) + 1) % Math.max(1, dir.length) };
}

export const DEFAULT_RENTAL_DOSSIER_ITEMS = [
  { key: 'dni', label: 'DNI titular (frente y dorso)' },
  { key: 'recibos', label: 'Últimos recibos de sueldo / ingresos demostrables' },
  { key: 'garantia', label: 'Garantía propietaria o seguro de caución' },
  { key: 'informes', label: 'Informes de dominio / verificación crediticia' },
];

function normalizeRentalDossier(rawDossier, rentAmount = 0, incomeRatio = 3) {
  const src = rawDossier && typeof rawDossier === 'object' ? rawDossier : {};
  const srcItems = Array.isArray(src.checklist) ? src.checklist : [];
  const byKey = new Map(srcItems.map((it) => [String(it?.key || ''), it]));

  const checklist = DEFAULT_RENTAL_DOSSIER_ITEMS.map((def) => {
    const prev = byKey.get(def.key) || {};
    return {
      key: def.key,
      label: prev.label || def.label,
      done: Boolean(prev.done),
      received_at: prev.received_at || null,
      snippet: String(prev.snippet || '').slice(0, 140),
    };
  });

  const doneCount = checklist.filter((i) => i.done).length;
  const income = Math.max(0, Math.round(Number(src.detected_income_ars) || 0));
  const rent = Math.max(0, Math.round(Number(rentAmount) || 0));
  const ratioActual = rent > 0 && income > 0 ? Math.round((income / rent) * 10) / 10 : null;
  const meetsIncome = ratioActual !== null ? ratioActual >= Number(incomeRatio || 3) : null;

  let status = ['pendiente', 'en_revision', 'aprobada', 'observada'].includes(src.status) ? src.status : '';
  if (!status) {
    status = doneCount === checklist.length ? 'en_revision' : 'pendiente';
  }

  return {
    checklist,
    done_count: doneCount,
    total_count: checklist.length,
    detected_income_ars: income,
    income_ratio_target: Number(incomeRatio || 3),
    income_ratio_actual: ratioActual,
    meets_income: meetsIncome,
    status,
    notes: String(src.notes || '').slice(0, 400),
    updated_at: src.updated_at || null,
  };
}

export function computeRentalMoveIn(monthlyRent, inmoCfg) {
  const base = Math.max(0, Math.round(Number(monthlyRent) || 0));
  const depM = Number(inmoCfg?.rent_deposit_months ?? 1);
  const comM = Number(inmoCfg?.rent_commission_months ?? 1);
  const reports = Math.max(0, Math.round(Number(inmoCfg?.rent_reports_fee ?? 35000)));
  const deposit = Math.round(base * depM);
  const commission = Math.round(base * comM);
  const total = base + deposit + commission + reports;
  return { base, depM, deposit, comM, commission, reports, total };
}

export function computePozoInvestorProjection(unitPrice, inmoCfg) {
  const base = Math.max(0, Math.round(Number(unitPrice) || 0));
  const roiPct = Number(inmoCfg?.pozo_roi_annual_pct ?? 7.5);
  const appPct = Number(inmoCfg?.pozo_appreciation_pct ?? 18);
  const annualRent = Math.round((base * roiPct) / 100);
  const monthlyRent = Math.round(annualRent / 12);
  const estDeliveryVal = Math.round(base * (1 + appPct / 100));
  return { roiPct, appPct, annualRent, monthlyRent, estDeliveryVal };
}

function parseNumericBudget(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
  const txt = String(raw || '').trim();
  if (!txt) return 0;
  // Detecta formato "85k", "120 mil", "USD 95.000"
  const kMatch = txt.match(/(\d+(?:[.,]\d+)?)\s*(?:k|mil)\b/i);
  if (kMatch) {
    const base = Number(kMatch[1].replace(',', '.'));
    return Number.isFinite(base) ? Math.round(base * 1000) : 0;
  }
  const digits = txt.replace(/[^\d]/g, '');
  const n = Number(digits);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

export function computeBantScore(data, inmoCfg = {}) {
  const op = String(data.operation || 'venta').toLowerCase();
  const budget = Number(data.budget || 0);
  const currency = String(data.currency || (op === 'alquiler' ? 'ARS' : 'USD')).toUpperCase();

  let hasBudget = false;
  let meetsThreshold = true;
  if (op === 'tasacion') {
    hasBudget = Boolean(data.zone || data.property_title || budget > 0);
  } else if (budget > 0) {
    hasBudget = true;
    if (op === 'alquiler' && currency === 'ARS' && inmoCfg.min_rent_ars > 0) {
      meetsThreshold = budget >= inmoCfg.min_rent_ars;
    } else if ((op === 'venta' || op === 'pozo') && currency === 'USD' && inmoCfg.min_budget_usd > 0) {
      meetsThreshold = budget >= inmoCfg.min_budget_usd;
    }
  }

  const hasAuthority = Boolean(String(data.authority || '').trim()) && !/tercero|averiguando|otro|no\s+decid/i.test(String(data.authority || ''));
  const hasNeed = Boolean(String(data.zone || '').trim() || String(data.rooms || '').trim() || String(data.property_title || '').trim());
  const hasTiming = Boolean(String(data.timing || '').trim());

  let score = 0;
  if (hasBudget) score += meetsThreshold ? 35 : 15;
  if (hasNeed) score += 25;
  if (hasTiming) score += 20;
  if (hasAuthority) score += 20;

  return {
    score: Math.min(100, score),
    meets_threshold: meetsThreshold,
    b: hasBudget,
    a: hasAuthority,
    n: hasNeed,
    t: hasTiming,
    qualified: score >= 70 && meetsThreshold,
  };
}

function normalizeOperation(raw) {
  const s = String(raw || '').toLowerCase();
  if (/pozo|invers|desarroll|emprendim|cuota/.test(s)) return 'pozo';
  if (/alquil|renta|temporar|locaci/.test(s)) return 'alquiler';
  if (/tasac|vender\s+mi|poner\s+en\s+venta|propietari/.test(s)) return 'tasacion';
  return 'venta';
}

function mapStageToFunnel(stage) {
  const map = {
    consulta: 'nuevo',
    calificando: 'calificando',
    calificado: 'cotizado',
    visita: 'derivado',
    negociacion: 'derivado',
    cerrado: 'vendido',
    descartado: 'frio',
  };
  return map[stage] || 'calificando';
}

function projectConversationToDeal(conv, contact, openHandoff, upcomingAppt, inmoCfg, lastHumanMsgAt = null) {
  const slots = conv?.collected_slots && typeof conv.collected_slots === 'object' ? conv.collected_slots : {};
  const crm = slots.inmo_crm && typeof slots.inmo_crm === 'object' ? slots.inmo_crm : {};

  const rawOp = crm.operation || slots.operacion || slots.tipo_operacion || slots.servicio || 'venta';
  const operation = normalizeOperation(rawOp);
  const currency = String(crm.currency || slots.moneda_presupuesto || (operation === 'alquiler' ? 'ARS' : 'USD')).toUpperCase();
  const budget = parseNumericBudget(crm.budget ?? slots.presupuesto_usd ?? slots.presupuesto ?? 0);
  const downPayment = parseNumericBudget(crm.down_payment ?? slots.anticipo_disponible ?? 0);
  const zone = String(crm.zone || slots.zona_interes || slots.localidad || '').trim();
  const rooms = String(crm.rooms || slots.tipologia_ambientes || slots.ambientes || '').trim();
  const timing = String(crm.timing || slots.plazo_compra || slots.plazo || '').trim();
  const authority = String(crm.authority || slots.decisor || '').trim();
  const propertySku = String(crm.property_sku || slots.propiedad_sku || '').trim();
  const propertyTitle = String(crm.property_title || slots.propiedad_interes || slots.pedido_actual || '').trim();
  const isVip = Boolean(
    crm.is_vip ||
    slots.es_inversor === true ||
    /inversor|contado|cash|piso\s+entero|varias\s+unidades/i.test(`${slots.es_inversor || ''} ${slots.notas_adicionales || ''} ${crm.notes || ''}`) ||
    (currency === 'USD' && budget >= 200000)
  );

  const bant = computeBantScore({ operation, budget, currency, zone, rooms, timing, authority, property_title: propertyTitle }, inmoCfg);

  let stage = INMO_STAGES.includes(crm.stage) ? crm.stage : '';
  if (!stage) {
    if (upcomingAppt && ['pending', 'confirmed'].includes(upcomingAppt.status)) stage = 'visita';
    else if (contact?.funnel_stage === 'vendido') stage = 'cerrado';
    else if (contact?.funnel_stage === 'frio') stage = 'descartado';
    else if (bant.qualified) stage = 'calificado';
    else if (bant.score >= 25 || contact?.funnel_stage === 'calificando') stage = 'calificando';
    else stage = 'consulta';
  }

  const rawName = String(crm.client_name || contact?.full_name || '').trim();
  const displayName = rawName && !/^(cliente|usuario|sin nombre)$/i.test(rawName)
    ? rawName
    : (contact?.external_id || `Lead ${String(conv.id).slice(0, 6)}`);

  return {
    id: conv.id,
    contact_id: contact?.id || conv.contact_id || null,
    name: displayName,
    phone: contact?.external_id || '',
    channel: contact?.channel || 'whatsapp',
    conv_status: conv.status || 'ai_active',
    stage,
    operation,
    currency: currency === 'ARS' ? 'ARS' : 'USD',
    budget,
    down_payment: downPayment,
    zone,
    rooms,
    timing,
    authority,
    property_sku: propertySku,
    property_title: propertyTitle,
    advisor: String(crm.advisor || upcomingAppt?.professional_name || '').trim(),
    source: String(crm.source || (contact?.channel === 'instagram' ? 'Instagram DM' : 'WhatsApp')).trim(),
    notes: String(crm.notes || slots.notas_adicionales || '').trim(),
    is_vip: isVip,
    bant,
    open_handoff: openHandoff ? { priority: openHandoff.priority, reason: openHandoff.reason, summary: openHandoff.summary_3_lines } : null,
    next_visit: upcomingAppt ? { id: upcomingAppt.id, starts_at: upcomingAppt.starts_at, service_title: upcomingAppt.service_title, status: upcomingAppt.status } : null,
    capi_events: Array.isArray(crm.capi_events) ? crm.capi_events.slice(-6) : [],
    radar_sent_skus: crm.radar_sent_skus && typeof crm.radar_sent_skus === 'object' ? crm.radar_sent_skus : {},
    rental_dossier: normalizeRentalDossier(crm.rental_dossier, operation === 'alquiler' ? budget : 0, inmoCfg.rent_income_ratio),
    sla: (() => {
      const slaLimit = Math.max(5, Number(inmoCfg.sla_minutes || 15));
      const needsHumanAttention = !['cerrado', 'descartado'].includes(stage) && (isVip || stage === 'calificado' || stage === 'negociacion' || Boolean(openHandoff));
      if (!needsHumanAttention) return { breached: false, wait_min: 0, limit_min: slaLimit, escalated_at: crm.sla_escalated_at || null };
      const refIso = openHandoff?.created_at || conv.last_user_msg_at || conv.updated_at || conv.created_at;
      const refMs = new Date(refIso || 0).getTime();
      const humanMs = lastHumanMsgAt ? new Date(lastHumanMsgAt).getTime() : 0;
      if (humanMs && refMs && humanMs >= refMs) {
        return { breached: false, wait_min: 0, limit_min: slaLimit, escalated_at: crm.sla_escalated_at || null };
      }
      const waitMin = Number.isFinite(refMs) && refMs > 0 ? Math.max(0, Math.floor((Date.now() - refMs) / 60000)) : 0;
      return {
        breached: waitMin >= slaLimit,
        wait_min: waitMin,
        limit_min: slaLimit,
        escalated_at: crm.sla_escalated_at || null,
      };
    })(),
    updated_at: conv.updated_at || conv.created_at,
    created_at: conv.created_at,
  };
}

function fmtCurrencyVal(n, cur = 'USD') {
  const num = Math.round(Number(n) || 0);
  const str = num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return cur === 'USD' ? `USD ${str}` : `$${str}`;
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

async function sendWaMessage(env, tenant, toPhone, text) {
  const phoneNumberId = String(tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID || '').trim();
  const accessToken = String(tenant.wa_access_token || env.WA_ACCESS_TOKEN || '').trim();
  const candidates = buildArCandidates(toPhone);
  if (!phoneNumberId || !accessToken || !candidates.length) {
    return { ok: false, error: 'Falta teléfono o credenciales de WhatsApp.' };
  }
  for (const cand of candidates) {
    const res = await fetchWithTimeout(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: cand, type: 'text', text: { body: text } }),
      },
      6500
    );
    const raw = await res.text();
    if (res.ok) return { ok: true, resolvedTo: cand };
    if (!(res.status === 400 && raw.includes('131030'))) return { ok: false, error: raw.slice(0, 180) };
  }
  return { ok: false, error: 'all_candidates_failed' };
}

// ===========================================================================
// GENERADOR PURO-JS DE FICHA DE PROPIEDAD & PLAN DE FINANCIACIÓN EN PDF (A4)
// ===========================================================================
function pdfEscape(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapPdfLines(text, maxChars = 76) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (test.length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export function buildPropertySheetPdf({ tenantName, deal, property, downPct = 35, installments = 36, inmoCfg = {} }) {
  const ops = [];
  const W = 595;
  const H = 842;
  const ML = 46;
  const CW = W - ML * 2;
  let y = H - 46;

  const rect = (x, yy, w, h, fillRgb, strokeRgb = null) => {
    ops.push('q');
    ops.push(`${fillRgb} rg`);
    if (strokeRgb) ops.push(`${strokeRgb} RG 0.6 w`);
    ops.push(`${x} ${yy} ${w} ${h} re ${strokeRgb ? 'B' : 'f'}`);
    ops.push('Q');
  };
  const txt = (str, x, yy, { size = 10, bold = false, rgb = '0.12 0.14 0.18' } = {}) => {
    ops.push('q');
    ops.push(`${rgb} rg`);
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${x} ${yy} Tm (${pdfEscape(str)}) Tj ET`);
    ops.push('Q');
  };

  // Header band (Executive Obsidian + Champagne accent line)
  rect(0, H - 108, W, 108, '0.07 0.08 0.12');
  rect(0, H - 111, W, 3, '0.83 0.69 0.22');
  txt(String(tenantName || 'INMOBILIARIA').toUpperCase(), ML, H - 46, { size: 15, bold: true, rgb: '0.98 0.98 0.99' });
  txt('FICHA COMERCIAL & PLAN DE FINANCIACION PERSONALIZADO', ML, H - 66, { size: 9.5, bold: true, rgb: '0.88 0.76 0.40' });
  const dateAr = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10).split('-').reverse().join('/');
  txt(`Emitido: ${dateAr}  |  Preparado para: ${deal.name}`, ML, H - 86, { size: 9, rgb: '0.78 0.80 0.85' });

  y = H - 138;

  // Property Title Card
  const propTitle = property?.title || deal.property_title || `Propiedad en ${deal.zone || 'Zona seleccionada'}`;
  const propCurrency = property?.currency || deal.currency || 'USD';
  const basePrice = Number(property?.price || deal.budget || 0);
  const propDesc = property?.description || deal.notes || 'Unidad seleccionada según perfil de búsqueda y presupuesto indicado.';

  rect(ML, y - 78, CW, 78, '0.96 0.97 0.98', '0.85 0.87 0.90');
  txt(propTitle.slice(0, 66), ML + 14, y - 24, { size: 13, bold: true });
  txt(`Operacion: ${String(deal.operation || 'venta').toUpperCase()}   |   Zona: ${deal.zone || 'A confirmar'}   |   Tipologia: ${deal.rooms || 'A definir'}`, ML + 14, y - 43, { size: 9.5, rgb: '0.32 0.35 0.42' });
  txt(`Valor de referencia: ${basePrice > 0 ? fmtCurrencyVal(basePrice, propCurrency) : 'A cotizar en entrevista'}`, ML + 14, y - 64, { size: 12.5, bold: true, rgb: '0.06 0.42 0.28' });
  y -= 98;

  // Description
  txt('DETALLE DE LA UNIDAD', ML, y, { size: 9.5, bold: true, rgb: '0.35 0.38 0.45' });
  y -= 16;
  for (const line of wrapPdfLines(propDesc, 84).slice(0, 5)) {
    txt(line, ML, y, { size: 9.5, rgb: '0.20 0.22 0.27' });
    y -= 14;
  }
  y -= 12;

  // Deterministic Financing / Rental Plan
  if (basePrice > 0) {
    const isRent = deal.operation === 'alquiler';
    txt(isRent ? 'ESTIMACION INICIAL DE INGRESO (ALQUILER)' : 'PLAN DE FINANCIACION ESTIMADO', ML, y, { size: 9.5, bold: true, rgb: '0.35 0.38 0.45' });
    y -= 10;

    let rows = [];
    if (isRent) {
      const mv = computeRentalMoveIn(basePrice, inmoCfg);
      rows = [
        ['Mes de adelanto (alquiler base)', fmtCurrencyVal(mv.base, propCurrency)],
        [`Deposito en garantia (${mv.depM} mes${mv.depM === 1 ? '' : 'es'})`, fmtCurrencyVal(mv.deposit, propCurrency)],
        [`Honorarios / comision inmobiliaria (${mv.comM} mes${mv.comM === 1 ? '' : 'es'})`, fmtCurrencyVal(mv.commission, propCurrency)],
        ...(mv.reports > 0 ? [['Informes / certificacion estimada', fmtCurrencyVal(mv.reports, propCurrency)]] : []),
        ['TOTAL ESTIMADO PARA INGRESAR', fmtCurrencyVal(mv.total, propCurrency)],
        [`Ajuste de contrato (${inmoCfg.rent_adjustment_label || 'ICL'})`, 'DNI, ingresos + garantia propietaria o caucion'],
      ];
    } else {
      const pct = Math.min(80, Math.max(10, Number(downPct) || 35));
      const cuotas = Math.min(120, Math.max(1, Number(installments) || 36));
      const anticipo = Math.round((basePrice * pct) / 100);
      const saldo = Math.max(0, basePrice - anticipo);
      const cuotaMensual = cuotas > 0 ? Math.round(saldo / cuotas) : saldo;
      rows = [
        ['Valor total de la unidad', fmtCurrencyVal(basePrice, propCurrency)],
        [`Anticipo / Boleto (${pct}%)`, fmtCurrencyVal(anticipo, propCurrency)],
        ['Saldo a financiar', fmtCurrencyVal(saldo, propCurrency)],
        [`${cuotas} cuotas mensuales estimadas (base)`, `${fmtCurrencyVal(cuotaMensual, propCurrency)} / mes`],
      ];
      if (deal.operation === 'pozo' && Number(inmoCfg.pozo_roi_annual_pct) > 0) {
        const inv = computePozoInvestorProjection(basePrice, inmoCfg);
        rows.push(
          [`Proyeccion renta anual estimada (${inv.roiPct}% ROI)`, `${fmtCurrencyVal(inv.annualRent, propCurrency)}/ano (${fmtCurrencyVal(inv.monthlyRent, propCurrency)}/mes)`],
          [`Valor estimado al finalizar obra (+${inv.appPct}%)`, fmtCurrencyVal(inv.estDeliveryVal, propCurrency)]
        );
      }
    }

    for (let i = 0; i < rows.length; i++) {
      const isHighlight = i === rows.length - 1;
      rect(ML, y - 24, CW, 24, isHighlight ? '0.91 0.97 0.94' : (i % 2 === 1 ? '0.97 0.98 0.99' : '1 1 1'), '0.86 0.88 0.91');
      txt(rows[i][0], ML + 12, y - 15, { size: 9.5, bold: isHighlight });
      txt(rows[i][1], ML + CW - 180, y - 15, { size: 9.5, bold: true, rgb: isHighlight ? '0.06 0.42 0.28' : '0.12 0.14 0.18' });
      y -= 24;
    }
    y -= 18;
  }

  // Client BANT Profile Summary
  txt('PERFIL DEL INTERESADO & PROXIMOS PASOS', ML, y, { size: 9.5, bold: true, rgb: '0.35 0.38 0.45' });
  y -= 16;
  const profileLines = [
    `Interesado: ${deal.name}${deal.phone ? `  |  WhatsApp: ${deal.phone}` : ''}`,
    `Plazo estimado: ${deal.timing || 'A definir'}   |   Asesor asignado: ${deal.advisor || 'Equipo comercial'}`,
    deal.next_visit?.starts_at ? `Visita agendada: ${new Date(deal.next_visit.starts_at).toLocaleString('es-AR')}` : 'Proximo paso: Confirmar disponibilidad para visita presencial o reunion virtual.',
  ];
  for (const pl of profileLines) {
    txt(pl.slice(0, 88), ML, y, { size: 9.2, rgb: '0.22 0.25 0.30' });
    y -= 15;
  }

  // Footer disclaimer
  rect(ML, 48, CW, 34, '0.97 0.98 0.99', '0.88 0.90 0.92');
  txt('Documento comercial orientativo sujeto a disponibilidad y confirmacion definitiva del martillero/desarrolladora.', ML + 10, 62, { size: 8, rgb: '0.42 0.45 0.50' });

  const stream = ops.join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >> endobj`,
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj',
    `6 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj + '\n';
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}



// ===========================================================================
// ETAPA 2 (v53): RADAR DE CARTERA DORMIDA + ANALÍTICA Y REPORTE PDF PROPIETARIOS
// ===========================================================================
function normMatchText(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractRoomToken(s) {
  const m = normMatchText(s).match(/\b([1-6])\s*(?:amb|ambiente|ambientes|dorm|dormitorio|dormitorios)\b/);
  return m ? `${m[1]}amb` : '';
}

function inferPropOperation(prop) {
  const metaOp = String(prop?.metadata?.operacion || '').toLowerCase().trim();
  if (VALID_OPERATIONS.includes(metaOp)) return metaOp;
  const txt = `${prop?.title || ''} ${prop?.description || ''}`.toLowerCase();
  if (/alquil|contrato\s+24|icl/.test(txt)) return 'alquiler';
  if (/pozo|entrega\s+\d|cuotas\s+en\s+usd|en\s+construcci/.test(txt)) return 'pozo';
  return 'venta';
}

function extractPropZone(prop) {
  if (prop?.metadata?.zona) return String(prop.metadata.zona).trim();
  const title = String(prop?.title || '');
  const parts = title.split(/[—–-]/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const tail = parts[parts.length - 1];
    if (tail.length <= 36 && !/entrega|apto\s+cr|cuota/i.test(tail)) return tail;
  }
  return '';
}

function computeRadarMatches(properties, deals) {
  const activeProps = (properties || []).filter((p) => p && p.item_type !== 'policy' && Number(p.price) > 0);
  const candidateDeals = (deals || []).filter((d) => d && d.stage !== 'cerrado' && d.operation !== 'tasacion');
  const byProperty = {};
  const allMatches = [];

  for (const prop of activeProps) {
    const sku = prop.external_sku_id || prop.id;
    const pOp = inferPropOperation(prop);
    const pCur = String(prop.currency || (pOp === 'alquiler' ? 'ARS' : 'USD')).toUpperCase();
    const pPrice = Number(prop.price || 0);
    const pZone = extractPropZone(prop);
    const pZoneNorm = normMatchText(pZone);
    const pFullNorm = normMatchText(`${prop.title || ''} ${prop.description || ''} ${pZone}`);
    const pRoom = extractRoomToken(`${prop.title || ''} ${prop.metadata?.ambientes || ''}`);
    const matches = [];

    for (const d of candidateDeals) {
      let score = 0;
      const reasons = [];

      // 1) Operación
      const sameOp = d.operation === pOp;
      const compatBuy = (d.operation === 'venta' && pOp === 'pozo') || (d.operation === 'pozo' && pOp === 'venta');
      if (sameOp) {
        score += 35;
        reasons.push(`Busca ${pOp}`);
      } else if (compatBuy) {
        score += 24;
        reasons.push(`Compatible (${d.operation}/${pOp})`);
      } else {
        continue; // No cruzar alquiler con compra
      }

      // 2) Zona
      const dZoneNorm = normMatchText(`${d.zone || ''} ${d.property_title || ''} ${d.notes || ''}`);
      const zoneWords = pZoneNorm.split(' ').filter((w) => w.length >= 4);
      const dZoneWords = normMatchText(d.zone || '').split(' ').filter((w) => w.length >= 4);
      const zoneHit = (zoneWords.length > 0 && zoneWords.some((w) => dZoneNorm.includes(w)))
        || (dZoneWords.length > 0 && dZoneWords.some((w) => pFullNorm.includes(w)));
      if (zoneHit) {
        score += 30;
        reasons.push(`Zona ${pZone || d.zone}`);
      } else if (!d.zone) {
        score += 10;
      }

      // 3) Presupuesto
      if (d.budget > 0 && d.currency === pCur) {
        const ratio = d.budget / pPrice;
        if (ratio >= 0.85 && ratio <= 1.35) {
          score += 25;
          reasons.push('Calza en presupuesto');
        } else if (ratio >= 0.70 && ratio < 0.85) {
          score += 14;
          reasons.push(pOp === 'pozo' ? 'Accesible con financiación' : 'Presupuesto cercano');
        } else if (ratio > 1.35 && ratio <= 1.8) {
          score += 12;
          reasons.push('Dentro de su tope');
        }
      } else if (pOp === 'pozo' && d.down_payment > 0 && d.currency === pCur && d.down_payment >= pPrice * 0.25) {
        score += 22;
        reasons.push('Cubre anticipo en pozo');
      } else if (d.budget === 0) {
        score += 8;
      }

      // 4) Tipología / Ambientes
      const dRoom = extractRoomToken(`${d.rooms || ''} ${d.property_title || ''} ${d.notes || ''}`);
      if (pRoom && dRoom && pRoom === dRoom) {
        score += 10;
        reasons.push(pRoom.replace('amb', ' amb.'));
      }

      if (score >= 55) {
        const daysIdle = Math.max(0, Math.floor((Date.now() - new Date(d.updated_at || d.created_at || Date.now()).getTime()) / 86400000));
        const sentAt = d.radar_sent_skus?.[sku] || null;
        const item = {
          sku,
          property_title: prop.title,
          property_price: pPrice,
          property_currency: pCur,
          property_operation: pOp,
          deal_id: d.id,
          deal_name: d.name,
          deal_phone: d.phone,
          deal_stage: d.stage,
          deal_budget: d.budget,
          deal_currency: d.currency,
          deal_zone: d.zone,
          is_vip: d.is_vip,
          days_idle: daysIdle,
          match_score: Math.min(100, score),
          reasons,
          already_sent: Boolean(sentAt),
          sent_at: sentAt,
        };
        matches.push(item);
        allMatches.push(item);
      }
    }

    matches.sort((a, b) => Number(a.already_sent) - Number(b.already_sent) || b.match_score - a.match_score);
    byProperty[sku] = {
      sku,
      title: prop.title,
      operation: pOp,
      price: pPrice,
      currency: pCur,
      zone: pZone,
      total_matches: matches.length,
      pending_matches: matches.filter((m) => !m.already_sent).length,
      matches: matches.slice(0, 20),
    };
  }

  allMatches.sort((a, b) => Number(a.already_sent) - Number(b.already_sent) || b.match_score - a.match_score);
  return {
    pending_total: allMatches.filter((m) => !m.already_sent).length,
    total_matches: allMatches.length,
    by_property: byProperty,
    top_matches: allMatches.slice(0, 40),
  };
}

const OBJECTION_PATTERNS = [
  { key: 'precio', label: 'Precio percibido por encima del presupuesto', re: /caro|muy\s+alto|se\s+va\s+de\s+presupuesto|bajan\s+el\s+precio|escuchan\s+oferta|no\s+llego\s+al\s+monto|menos\s+dinero/i },
  { key: 'expensas', label: 'Expensas consideradas altas', re: /expensas?\s+(?:altas?|caras?|muy)|mucho\s+de\s+expensas/i },
  { key: 'cochera', label: 'Requerimiento de cochera incluida', re: /sin\s+cochera|necesit[oa]\s+cochera|tiene\s+cochera/i },
  { key: 'credito', label: 'Necesita opción Apto Crédito / financiación mayor', re: /cr[eé]dito|hipotecari|m[aá]s\s+cuotas|menos\s+anticipo/i },
  { key: 'garantia', label: 'Dificultad con garantía propietaria / requisitos', re: /no\s+tengo\s+garant|cauci[oó]n|recibo\s+de\s+sueldo|monotribut/i },
  { key: 'entrega', label: 'Plazo de entrega / mudanza inmediata', re: /entrega\s+inmediata|mucho\s+tiempo|tarda\s+mucho|mudarme\s+ya/i },
];

function computePropertyAnalytics(prop, deals, recentUserMsgsByConv = {}) {
  const sku = prop.external_sku_id || prop.id;
  const pOp = inferPropOperation(prop);
  const pCur = String(prop.currency || (pOp === 'alquiler' ? 'ARS' : 'USD')).toUpperCase();
  const pPrice = Number(prop.price || 0);
  const pZone = extractPropZone(prop);
  const pZoneNorm = normMatchText(pZone);
  const pTitleShort = normMatchText(prop.title || '').slice(0, 22);

  const related = (deals || []).filter((d) => {
    if (d.property_sku && d.property_sku === sku) return true;
    if (pTitleShort && normMatchText(d.property_title || '').includes(pTitleShort)) return true;
    if (d.operation === pOp) {
      const zMatch = pZoneNorm && normMatchText(`${d.zone || ''} ${d.property_title || ''}`).includes(pZoneNorm.split(' ')[0]);
      const bMatch = d.budget > 0 && d.currency === pCur && d.budget >= pPrice * 0.65 && d.budget <= pPrice * 1.45;
      if (zMatch || bMatch) return true;
    }
    return false;
  });

  const qualified = related.filter((d) => d.bant?.qualified || ['calificado', 'visita', 'negociacion', 'cerrado'].includes(d.stage));
  const visits = related.filter((d) => d.stage === 'visita' || d.stage === 'negociacion' || d.stage === 'cerrado' || Boolean(d.next_visit));
  const negotiations = related.filter((d) => d.stage === 'negociacion' || d.stage === 'cerrado');
  const vips = related.filter((d) => d.is_vip);

  const sameCurBudgets = related.filter((d) => d.budget > 0 && d.currency === pCur).map((d) => d.budget);
  const avgBudget = sameCurBudgets.length > 0 ? Math.round(sameCurBudgets.reduce((a, b) => a + b, 0) / sameCurBudgets.length) : 0;
  const gapPct = avgBudget > 0 && pPrice > 0 ? Math.round(((avgBudget - pPrice) / pPrice) * 100) : null;

  const channels = { whatsapp: 0, instagram: 0, lead_ads: 0, otros: 0 };
  const objCounts = new Map();
  for (const d of related) {
    const src = String(d.source || d.channel || 'whatsapp').toLowerCase();
    if (/lead\s*ads/.test(src)) channels.lead_ads += 1;
    else if (/instagram|ig/.test(src) || d.channel === 'instagram') channels.instagram += 1;
    else if (/whatsapp/.test(src) || d.channel === 'whatsapp') channels.whatsapp += 1;
    else channels.otros += 1;

    const corpus = `${d.notes || ''} ${d.timing || ''} ${(recentUserMsgsByConv[d.id] || []).join(' ')}`;
    for (const pat of OBJECTION_PATTERNS) {
      if (pat.re.test(corpus)) {
        objCounts.set(pat.label, (objCounts.get(pat.label) || 0) + 1);
      }
    }
  }

  const topObjections = [...objCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([label, count]) => ({ label, count }));

  if (gapPct !== null && gapPct <= -12 && !topObjections.some((o) => /precio/i.test(o.label))) {
    topObjections.unshift({ label: `Presupuesto promedio de interesados ${Math.abs(gapPct)}% debajo del valor publicado`, count: sameCurBudgets.length });
  }

  let recommendation = 'Mantener pauta activa y seguimiento semanal sobre los interesados calificados para concretar visitas.';
  if (related.length === 0) {
    recommendation = 'Todavía no registra consultas vinculadas en este período. Sugerido: activar publicación destacada en portales y campaña Click-to-WhatsApp.';
  } else if (gapPct !== null && gapPct <= -12) {
    recommendation = `El interés existe (${related.length} consultas), pero el presupuesto promedio ofertado (${fmtCurrencyVal(avgBudget, pCur)}) está ${Math.abs(gapPct)}% por debajo del valor de lista. Evaluar ajuste estratégico de precio o flexibilidad de financiación.`;
  } else if (qualified.length >= 2 && visits.length === 0) {
    recommendation = `Hay ${qualified.length} interesados calificados con presupuesto acorde que aún no visitaron. Priorizar llamado de seguimiento y envío de video recorrido para cerrar visitas esta semana.`;
  } else if (visits.length >= 1) {
    recommendation = `Buena tracción comercial (${visits.length} visita${visits.length === 1 ? '' : 's'} coordinada${visits.length === 1 ? '' : 's'}). Sostener exclusividad y capitalizar devoluciones post-visita para recibir ofertas formales.`;
  }

  return {
    sku,
    title: prop.title,
    operation: pOp,
    zone: pZone,
    price: pPrice,
    currency: pCur,
    consultations: related.length,
    qualified: qualified.length,
    visits: visits.length,
    negotiations: negotiations.length,
    vips: vips.length,
    avg_budget: avgBudget,
    gap_pct: gapPct,
    channels,
    top_objections: topObjections,
    recommendation,
  };
}

function buildOwnerPropertyReportPdf({ tenantName, prop, stats }) {
  const ops = [];
  const W = 595;
  const H = 842;
  const ML = 46;
  const CW = W - ML * 2;
  let y = H - 46;

  const rect = (x, yy, w, h, fillRgb, strokeRgb = null) => {
    ops.push('q');
    ops.push(`${fillRgb} rg`);
    if (strokeRgb) ops.push(`${strokeRgb} RG 0.6 w`);
    ops.push(`${x} ${yy} ${w} ${h} re ${strokeRgb ? 'B' : 'f'}`);
    ops.push('Q');
  };
  const txt = (str, x, yy, { size = 10, bold = false, rgb = '0.12 0.14 0.18' } = {}) => {
    ops.push('q');
    ops.push(`${rgb} rg`);
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${x} ${yy} Tm (${pdfEscape(str)}) Tj ET`);
    ops.push('Q');
  };

  // Obsidian + Champagne Header
  rect(0, H - 112, W, 112, '0.07 0.08 0.12');
  rect(0, H - 115, W, 3, '0.83 0.69 0.22');
  txt(String(tenantName || 'INMOBILIARIA').toUpperCase(), ML, H - 44, { size: 15, bold: true, rgb: '0.98 0.98 0.99' });
  txt('REPORTE DE INTERES REAL Y GESTION COMERCIAL PARA PROPIETARIOS', ML, H - 64, { size: 9.2, bold: true, rgb: '0.88 0.76 0.40' });
  const dateAr = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10).split('-').reverse().join('/');
  txt(`Fecha de emision: ${dateAr}  |  Codigo unidad: ${stats.sku}`, ML, H - 86, { size: 8.8, rgb: '0.78 0.80 0.85' });

  y = H - 142;

  // Property Card
  rect(ML, y - 66, CW, 66, '0.96 0.97 0.98', '0.85 0.87 0.90');
  txt(String(prop.title || stats.title).slice(0, 68), ML + 14, y - 24, { size: 12.5, bold: true });
  txt(`Operacion: ${String(stats.operation || 'venta').toUpperCase()}   |   Zona: ${stats.zone || 'Cartera activa'}   |   Valor publicado: ${fmtCurrencyVal(stats.price, stats.currency)}`, ML + 14, y - 46, { size: 9.5, rgb: '0.26 0.30 0.36' });
  y -= 86;

  // 4 Executive KPI Cards
  const cardW = Math.floor((CW - 18) / 4);
  const kpiBoxes = [
    { lbl: 'CONSULTAS REALES', val: String(stats.consultations), sub: 'Interesados registrados' },
    { lbl: 'CALIFICADOS BANT', val: String(stats.qualified), sub: 'Con perfil y presupuesto' },
    { lbl: 'VISITAS AGENDADAS', val: String(stats.visits), sub: 'Recorridos concretados' },
    { lbl: 'PRESUPUESTO PROM.', val: stats.avg_budget > 0 ? fmtCurrencyVal(stats.avg_budget, stats.currency) : 'En medicion', sub: stats.gap_pct !== null ? `Brecha: ${stats.gap_pct > 0 ? '+' : ''}${stats.gap_pct}% vs lista` : 'Segun consultas' },
  ];
  for (let i = 0; i < kpiBoxes.length; i++) {
    const bx = ML + i * (cardW + 6);
    rect(bx, y - 62, cardW, 62, '1 1 1', '0.84 0.86 0.90');
    rect(bx, y - 3, cardW, 3, i === 2 ? '0.83 0.69 0.22' : '0.06 0.55 0.39');
    txt(kpiBoxes[i].lbl, bx + 8, y - 18, { size: 7.2, bold: true, rgb: '0.42 0.46 0.52' });
    txt(kpiBoxes[i].val.slice(0, 15), bx + 8, y - 38, { size: 12.5, bold: true, rgb: '0.08 0.10 0.15' });
    txt(kpiBoxes[i].sub.slice(0, 22), bx + 8, y - 53, { size: 7.2, rgb: '0.45 0.48 0.54' });
  }
  y -= 84;

  // Funnel & Channel Table
  txt('EMBUDO DE DEMANDA Y ORIGEN DE CONSULTAS', ML, y, { size: 9.5, bold: true, rgb: '0.32 0.36 0.42' });
  y -= 10;
  const rows = [
    ['Consultas totales atendidas y clasificadas', `${stats.consultations} interesados`],
    ['Interesados que calificaron por presupuesto y plazo (BANT)', `${stats.qualified} (${stats.consultations > 0 ? Math.round((stats.qualified / stats.consultations) * 100) : 0}%)`],
    ['Visitas presenciales o reuniones coordinadas', `${stats.visits}`],
    ['En etapa de negociacion / reserva / VIP', `${stats.negotiations} (${stats.vips} inversores VIP)`],
    ['Canales de captacion', `WhatsApp: ${stats.channels.whatsapp} | IG: ${stats.channels.instagram} | Meta Ads: ${stats.channels.lead_ads} | Otros: ${stats.channels.otros}`],
  ];
  for (let i = 0; i < rows.length; i++) {
    rect(ML, y - 23, CW, 23, i % 2 === 1 ? '0.97 0.98 0.99' : '1 1 1', '0.86 0.88 0.91');
    txt(rows[i][0], ML + 10, y - 14, { size: 8.8 });
    txt(rows[i][1].slice(0, 56), ML + CW - 230, y - 14, { size: 8.6, bold: true, rgb: '0.10 0.12 0.16' });
    y -= 23;
  }
  y -= 20;

  // Objections block
  txt('DEVOLUCION OBJETIVA DEL MERCADO (OBJECIONES DETECTADAS)', ML, y, { size: 9.5, bold: true, rgb: '0.32 0.36 0.42' });
  y -= 16;
  if (stats.top_objections.length === 0) {
    txt('- Sin objeciones recurrentes de precio o condiciones registradas hasta el momento.', ML + 6, y, { size: 9.2, rgb: '0.24 0.27 0.32' });
    y -= 16;
  } else {
    for (const ob of stats.top_objections) {
      for (const ln of wrapPdfLines(`- ${ob.label} (${ob.count} menciones)`, 82)) {
        txt(ln, ML + 6, y, { size: 9.2, rgb: '0.22 0.25 0.30' });
        y -= 14;
      }
    }
  }
  y -= 14;

  // Strategic Recommendation Box
  const recLines = wrapPdfLines(stats.recommendation, 80);
  const recH = Math.max(54, 24 + recLines.length * 14);
  rect(ML, y - recH, CW, recH, '0.93 0.97 0.95', '0.60 0.82 0.72');
  txt('RECOMENDACION ESTRATEGICA DEL CORREDOR', ML + 12, y - 16, { size: 9, bold: true, rgb: '0.06 0.42 0.28' });
  let ry = y - 32;
  for (const rl of recLines.slice(0, 4)) {
    txt(rl, ML + 12, ry, { size: 9.2, rgb: '0.14 0.20 0.18' });
    ry -= 14;
  }

  // Footer
  rect(ML, 48, CW, 34, '0.97 0.98 0.99', '0.88 0.90 0.92');
  txt('Reporte confidencial generado en base a consultas verificadas de WhatsApp, Redes Sociales y Agenda.', ML + 10, 62, { size: 8, rgb: '0.42 0.45 0.50' });

  const stream = ops.join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >> endobj`,
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj',
    `6 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj + '\n';
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}



// ===========================================================================
// V54: ANALÍTICAS IA (% AUTOMATIZADO + ASESORES), AUTOMATIZACIONES E INGESTA URL/PDF
// ===========================================================================
function computeAiAndAdvisorAnalytics(deals, recentMsgs) {
  let aiMsgs = 0;
  let humanMsgs = 0;
  for (const m of recentMsgs || []) {
    if (m?.sender_type === 'ai') aiMsgs++;
    else if (m?.sender_type === 'human') humanMsgs++;
  }
  const totalOut = aiMsgs + humanMsgs;
  const aiPct = totalOut > 0 ? Math.round((aiMsgs / totalOut) * 100) : 100;

  const byAdv = new Map();
  const ensureAdv = (name) => {
    const key = String(name || 'Sin asignar').trim() || 'Sin asignar';
    if (!byAdv.has(key)) {
      byAdv.set(key, { name: key, leads: 0, qualified: 0, visits: 0, closed: 0, sla_breached: 0, volume_usd: 0 });
    }
    return byAdv.get(key);
  };

  const funnel = { consulta: 0, calificando: 0, calificado: 0, visita: 0, negociacion: 0, cerrado: 0 };
  for (const d of deals || []) {
    if (funnel[d.stage] !== undefined) funnel[d.stage]++;
    const row = ensureAdv(d.advisor || 'Sin asignar');
    row.leads++;
    if (d.bant?.qualified || ['calificado', 'visita', 'negociacion', 'cerrado'].includes(d.stage)) row.qualified++;
    if (d.stage === 'visita' || d.stage === 'negociacion' || d.stage === 'cerrado' || Boolean(d.next_visit)) row.visits++;
    if (d.stage === 'cerrado') row.closed++;
    if (d.sla?.breached) row.sla_breached++;
    if (d.currency === 'USD' && d.budget > 0 && d.stage !== 'descartado') row.volume_usd += d.budget;
  }

  const advisorStats = [...byAdv.values()].sort((a, b) => b.visits - a.visits || b.leads - a.leads);
  return {
    ai_metrics: { ai_messages: aiMsgs, human_messages: humanMsgs, total_outbound: totalOut, ai_pct: aiPct },
    advisor_stats: advisorStats,
    funnel,
  };
}

function computeAutomationsFeed(convs, contactsMap, appts) {
  const nowMs = Date.now();
  let reminders24h = 0;
  let reminders2h = 0;
  let confirmedAtt = 0;
  let followupsSent = 0;
  let pendingFollowups = 0;
  const events = [];

  for (const a of appts || []) {
    if (a.reminder_24h_sent_at) reminders24h++;
    if (a.reminder_2h_sent_at) reminders2h++;
    if (a.reminder_confirmed_at) confirmedAtt++;
    events.push({
      kind: 'reminder',
      title: a.customer_name || a.customer_phone || 'Interesado',
      subtitle: a.service_title || 'Cita agendada',
      when: a.starts_at,
      status: a.reminder_confirmed_at
        ? 'confirmed'
        : (a.reminder_2h_sent_at ? 'rem_2h' : (a.reminder_24h_sent_at ? 'rem_24h' : 'scheduled')),
      status_label: a.reminder_confirmed_at
        ? 'Asistencia confirmada'
        : (a.reminder_2h_sent_at ? 'Recordatorio 2h enviado' : (a.reminder_24h_sent_at ? 'Recordatorio 24h enviado' : 'Programado (24h/2h)')),
    });
  }

  for (const c of convs || []) {
    const ct = contactsMap[c.contact_id] || {};
    const name = ct.full_name && !/^(cliente|usuario)$/i.test(ct.full_name) ? ct.full_name : (ct.external_id || 'Interesado');
    if (Number(c.followup_count || 0) > 0) {
      followupsSent++;
      events.push({
        kind: 'followup',
        title: name,
        subtitle: 'Seguimiento automático consultivo (4h–22h)',
        when: c.last_followup_at || c.updated_at,
        status: 'sent',
        status_label: 'Seguimiento enviado',
      });
    } else if (c.status === 'ai_active' && c.last_user_msg_at) {
      const ageH = (nowMs - new Date(c.last_user_msg_at).getTime()) / 3600000;
      const booked = c.collected_slots?.booking_state === 'confirmed';
      if (!booked && ageH >= 4 && ageH <= 22) {
        pendingFollowups++;
        events.push({
          kind: 'followup',
          title: name,
          subtitle: `Sin respuesta hace ${Math.round(ageH)}h · Elegible en ventana gratuita`,
          when: c.last_user_msg_at,
          status: 'pending',
          status_label: 'Pendiente de seguimiento',
        });
      }
    }
  }

  events.sort((a, b) => new Date(b.when || 0).getTime() - new Date(a.when || 0).getTime());
  return {
    reminders_sent: reminders24h + reminders2h,
    confirmed_attendance: confirmedAtt,
    followups_sent: followupsSent,
    pending_followups: pendingFollowups,
    events: events.slice(0, 25),
  };
}

function isSafePublicHttpsUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|\[?fe80:|\[?fc|\[?fd)/i.test(h)) return false;
    return h.includes('.');
  } catch {
    return false;
  }
}

function stripHtmlToReadableText(html) {
  const ogImgMatch = html.match(/<meta[^>]+(?:property|name)=["']og:image["'][^>]+content=["'](https:\/\/[^"']+)["']/i)
    || html.match(/<meta[^>]+content=["'](https:\/\/[^"']+)["'][^>]+(?:property|name)=["']og:image["']/i);
  const ogImage = ogImgMatch ? ogImgMatch[1].trim() : '';
  const cleaned = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 14000);
  return { text: cleaned, ogImage };
}

async function extractPropertyWithGemini(env, { sourceText = '', fileBase64 = '', mimeType = '', fallbackPhoto = '' }) {
  if (!env.GEMINI_API_KEY) throw new Error('Falta GEMINI_API_KEY en Cloudflare.');
  const rawModel = String(env.ARM_LLM_MODEL || '').trim().replace(/^models\//i, '');
  const models = [...new Set([rawModel || 'gemini-2.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-2.5-flash'])];

  const prompt = `Extraé los datos estructurados de esta propiedad o emprendimiento inmobiliario (aviso web o brochure PDF/imagen) para cargarlos en un CRM inmobiliario de Argentina/Paraguay.
Devolvé EXCLUSIVAMENTE un JSON válido (sin markdown ni texto extra) con estas claves exactas:
{
  "title": "Título comercial claro y conciso (máx 110 chars, ej: Depto 2 ambientes con balcón — Recoleta)",
  "operation": "venta | pozo | alquiler",
  "currency": "USD | ARS",
  "price": 0,
  "zone": "Barrio o ciudad (ej: Adrogué, Recoleta, Palermo)",
  "rooms": "Ambientes y m² si figuran (ej: 2 amb · 48 m²)",
  "down_payment_pct": 35,
  "installments": 36,
  "photo_url": "",
  "description": "Resumen objetivo de características reales, entrega, expensas, cochera y financiación (máx 420 chars). NO inventes datos ausentes."
}`;

  const parts = [{ text: prompt }];
  if (sourceText) parts.push({ text: `CONTENIDO DE LA PÁGINA:\n${sourceText}` });
  if (fileBase64) {
    const cleanB64 = String(fileBase64).replace(/^data:[^;]+;base64,/i, '').trim();
    parts.push({ inline_data: { mime_type: mimeType || 'application/pdf', data: cleanB64 } });
  }

  let lastErr = 'No se pudo analizar el documento.';
  for (const mdl of models) {
    try {
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:generateContent`,
        {
          method: 'POST',
          headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
          }),
        },
        14000
      );
      if (!res.ok) {
        lastErr = `Gemini ${res.status} (${mdl})`;
        continue;
      }
      const data = await res.json();
      const rawOut = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
      const cleanedJson = rawOut.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const parsed = JSON.parse(cleanedJson);
      const op = ['venta', 'pozo', 'alquiler'].includes(String(parsed.operation || '').toLowerCase())
        ? String(parsed.operation).toLowerCase()
        : 'venta';
      const cur = String(parsed.currency || '').toUpperCase() === 'ARS' ? 'ARS' : 'USD';
      const photoCandidate = sanitizeHttpsUrlList([parsed.photo_url, fallbackPhoto], 1)[0] || '';
      return {
        title: String(parsed.title || '').trim().slice(0, 150),
        operation: op,
        currency: cur,
        price: parseNumericBudget(parsed.price || 0),
        zone: String(parsed.zone || '').trim().slice(0, 80),
        rooms: String(parsed.rooms || '').trim().slice(0, 45),
        down_payment_pct: Math.min(80, Math.max(10, Math.round(Number(parsed.down_payment_pct) || 35))),
        installments: Math.min(120, Math.max(1, Math.round(Number(parsed.installments) || 36))),
        photo_url: photoCandidate,
        description: String(parsed.description || '').trim().slice(0, 480),
      };
    } catch (err) {
      lastErr = err?.message || lastErr;
    }
  }
  throw new Error(lastErr);
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await resolveInmoAuth(request, env);
    if (!auth.ok) {
      return json({
        ok: false,
        error: auth.error,
        ...(auth.code ? { code: auth.code, tenantName: auth.tenantName } : {}),
      }, auth.status);
    }

    const tenant = auth.tenant;
    const tid = encodeURIComponent(tenant.id);
    const inmoCfg = getInmoConfig(tenant);
    const url = new URL(request.url);
    const format = url.searchParams.get('format') || 'json';

    const nowIso = new Date().toISOString();
    const [convs, openHandoffs, appts, properties, recentMsgs] = await Promise.all([
      sbSafeGet(env, `arm_conversations?select=*&tenant_id=eq.${tid}&order=updated_at.desc&limit=120`),
      sbSafeGet(env, `arm_handoff_events?select=*&tenant_id=eq.${tid}&resolved_at=is.null&order=created_at.desc&limit=100`),
      sbSafeGet(env, `arm_appointments?select=id,customer_phone,customer_name,service_title,starts_at,status,professional_name,reminder_24h_sent_at,reminder_2h_sent_at,reminder_confirmed_at&tenant_id=eq.${tid}&starts_at=gte.${encodeURIComponent(nowIso)}&status=in.(pending,confirmed)&order=starts_at.asc&limit=80`),
      sbSafeGet(env, `arm_knowledge_items?select=id,external_sku_id,item_type,title,description,price,currency,stock_qty,metadata,media_urls,is_active&tenant_id=eq.${tid}&is_active=eq.true&order=title.asc&limit=120`),
      sbSafeGet(env, `arm_messages?select=conversation_id,sender_type,content,created_at&tenant_id=eq.${tid}&order=created_at.desc&limit=400`),
    ]);

    const lastHumanByConv = {};
    const userMsgsByConv = {};
    for (const m of recentMsgs) {
      if (!m?.conversation_id) continue;
      if (m.sender_type === 'human' && !lastHumanByConv[m.conversation_id]) {
        lastHumanByConv[m.conversation_id] = m.created_at;
      } else if (m.sender_type === 'user') {
        if (!userMsgsByConv[m.conversation_id]) userMsgsByConv[m.conversation_id] = [];
        if (userMsgsByConv[m.conversation_id].length < 8) {
          userMsgsByConv[m.conversation_id].push(String(m.content || '').slice(0, 200));
        }
      }
    }

    const contactIds = [...new Set(convs.map((c) => c.contact_id).filter((id) => isValidUuid(id)))];
    let contactsMap = {};
    if (contactIds.length > 0) {
      const contacts = await sbSafeGet(
        env,
        `arm_contacts?select=id,external_id,full_name,channel,customer_type,funnel_stage,smart_tags,last_interaction_at&tenant_id=eq.${tid}&id=in.(${contactIds.join(',')})`
      );
      contactsMap = Object.fromEntries(contacts.map((c) => [c.id, c]));
    }

    const handoffByConv = {};
    for (const h of openHandoffs) {
      if (!handoffByConv[h.conversation_id]) handoffByConv[h.conversation_id] = h;
    }

    const apptByPhone = {};
    for (const a of appts) {
      const p = String(a.customer_phone || '').replace(/\D/g, '').slice(-8);
      if (p && !apptByPhone[p]) apptByPhone[p] = a;
    }

    const deals = convs.map((c) => {
      const contact = contactsMap[c.contact_id] || null;
      const tail = String(contact?.external_id || '').replace(/\D/g, '').slice(-8);
      return projectConversationToDeal(c, contact, handoffByConv[c.id] || null, tail ? apptByPhone[tail] || null : null, inmoCfg, lastHumanByConv[c.id] || null);
    });

    // Exportar Ficha PDF de propiedad + plan de financiación para un lead puntual
    if (format === 'pdf') {
      const dealId = String(url.searchParams.get('dealId') || '').trim();
      const deal = deals.find((d) => d.id === dealId);
      if (!deal) return json({ ok: false, error: 'Oportunidad no encontrada.' }, 404);

      const propSku = String(url.searchParams.get('sku') || deal.property_sku || '').trim();
      const prop = properties.find((p) => p.external_sku_id === propSku || p.title === deal.property_title) || null;
      const downPct = Number(url.searchParams.get('downPct') || inmoCfg.default_down_payment_pct);
      const installments = Number(url.searchParams.get('installments') || inmoCfg.default_installments);
      const pdfBytes = buildPropertySheetPdf({
        tenantName: tenant.name || 'Inmobiliaria',
        deal,
        property: prop,
        downPct,
        installments,
        inmoCfg,
      });

      return new Response(pdfBytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="Ficha-${String(deal.name || 'Cliente').replace(/[^a-z0-9]+/gi, '-')}.pdf"`,
          ...CORS_HEADERS,
        },
      });
    }

    // Exportar Reporte PDF de Interés Real para Propietarios (?format=owner_pdf&sku=...)
    if (format === 'owner_pdf') {
      const sku = String(url.searchParams.get('sku') || '').trim();
      const prop = properties.find((p) => (p.external_sku_id === sku || p.id === sku) && p.item_type !== 'policy');
      if (!prop) return json({ ok: false, error: 'Propiedad no encontrada en la cartera.' }, 404);
      const stats = computePropertyAnalytics(prop, deals, userMsgsByConv);
      const pdfBytes = buildOwnerPropertyReportPdf({
        tenantName: tenant.name || 'Inmobiliaria',
        prop,
        stats,
      });
      return new Response(pdfBytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="Reporte-Propietario-${String(stats.sku || 'Unidad').replace(/[^a-z0-9]+/gi, '-')}.pdf"`,
          ...CORS_HEADERS,
        },
      });
    }

    const activeDeals = deals.filter((d) => d.stage !== 'descartado' && d.stage !== 'cerrado');
    const totalUsd = activeDeals.filter((d) => d.currency === 'USD').reduce((s, d) => s + (d.budget || 0), 0);
    const totalArs = activeDeals.filter((d) => d.currency === 'ARS').reduce((s, d) => s + (d.budget || 0), 0);
    const qualifiedCount = activeDeals.filter((d) => d.bant.qualified || ['calificado', 'visita', 'negociacion'].includes(d.stage)).length;
    const visitsCount = activeDeals.filter((d) => d.stage === 'visita' || Boolean(d.next_visit)).length;
    const vipCount = activeDeals.filter((d) => d.is_vip).length;
    const slaBreachedCount = activeDeals.filter((d) => d.sla?.breached).length;
    const qualRate = activeDeals.length > 0 ? Math.round((qualifiedCount / activeDeals.length) * 100) : 0;
    const activeProps = properties.filter((p) => p.item_type !== 'policy');
    const radar = computeRadarMatches(activeProps, deals);
    const propertyStats = Object.fromEntries(
      activeProps.map((p) => [p.external_sku_id || p.id, computePropertyAnalytics(p, deals, userMsgsByConv)])
    );

    const teamAnalytics = computeAiAndAdvisorAnalytics(deals, recentMsgs);
    const automations = computeAutomationsFeed(convs, contactsMap, appts);

    return json({
      ok: true,
      tenant: {
        id: tenant.id,
        slug: tenant.slug,
        name: tenant.name || tenant.slug,
        vertical: tenant.vertical || 'inmobiliaria',
      },
      config: inmoCfg,
      kpis: {
        active_count: activeDeals.length,
        total_usd: totalUsd,
        total_ars: totalArs,
        qualified_count: qualifiedCount,
        qualification_rate: qualRate,
        visits_count: visitsCount,
        vip_count: vipCount,
        sla_breached_count: slaBreachedCount,
        radar_pending_count: radar.pending_total,
        ai_pct: teamAnalytics.ai_metrics.ai_pct,
      },
      deals,
      properties: activeProps,
      property_stats: propertyStats,
      radar,
      ai_metrics: teamAnalytics.ai_metrics,
      advisor_stats: teamAnalytics.advisor_stats,
      funnel: teamAnalytics.funnel,
      automations,
    });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error cargando CRM inmobiliario' }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await resolveInmoAuth(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const body = await request.json();
    const { action } = body || {};
    if (!action) return json({ ok: false, error: 'Falta action' }, 400);

    const tenant = auth.tenant;
    const tid = encodeURIComponent(tenant.id);
    const inmoCfg = getInmoConfig(tenant);
    const nowIso = new Date().toISOString();

    // 1. Mover etapa en Kanban + disparar Meta CAPI automático al calificar o agendar visita
    if (action === 'move_stage') {
      const id = String(body.deal_id || '').trim();
      const nextStage = String(body.stage || '').trim();
      if (!isValidUuid(id) || !INMO_STAGES.includes(nextStage)) {
        return json({ ok: false, error: 'ID o etapa inválida.' }, 400);
      }

      const convs = await sbSafeGet(env, `arm_conversations?select=*&id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}&limit=1`);
      const conv = convs[0];
      if (!conv) return json({ ok: false, error: 'Oportunidad no encontrada.' }, 404);

      const contacts = isValidUuid(conv.contact_id)
        ? await sbSafeGet(env, `arm_contacts?select=*&id=eq.${encodeURIComponent(conv.contact_id)}&tenant_id=eq.${tid}&limit=1`)
        : [];
      const contact = contacts[0] || null;

      const prevSlots = conv.collected_slots && typeof conv.collected_slots === 'object' ? { ...conv.collected_slots } : {};
      const prevCrm = prevSlots.inmo_crm && typeof prevSlots.inmo_crm === 'object' ? { ...prevSlots.inmo_crm } : {};
      const capiEvents = Array.isArray(prevCrm.capi_events) ? [...prevCrm.capi_events] : [];

      let capiFired = null;
      const shouldFireLead = nextStage === 'calificado' && !capiEvents.some((e) => e.event_name === 'Lead');
      const shouldFireSchedule = nextStage === 'visita' && !capiEvents.some((e) => e.event_name === 'Schedule');

      if (shouldFireLead || shouldFireSchedule) {
        const evName = shouldFireSchedule ? 'Schedule' : 'Lead';
        const resCapi = await sendMetaCapiEvent(tenant, {
          eventName: evName,
          phone: contact?.external_id || '',
          fullName: prevCrm.client_name || contact?.full_name || '',
          value: parseNumericBudget(prevCrm.budget || prevSlots.presupuesto_usd || 0),
          currency: prevCrm.currency || prevSlots.moneda_presupuesto || 'USD',
          operation: prevCrm.operation || prevSlots.operacion || 'venta',
          zone: prevCrm.zone || prevSlots.zona_interes || '',
          propertyTitle: prevCrm.property_title || prevSlots.propiedad_interes || '',
        });
        if (resCapi.ok) {
          capiFired = { event_name: evName, event_id: resCapi.event_id, sent_at: resCapi.sent_at };
          capiEvents.push(capiFired);
        }
      }

      const nextSlots = {
        ...prevSlots,
        inmo_crm: {
          ...prevCrm,
          stage: nextStage,
          capi_events: capiEvents.slice(-8),
          stage_updated_at: nowIso,
        },
      };

      await Promise.all([
        sbReq(env, 'PATCH', `arm_conversations?id=eq.${encodeURIComponent(conv.id)}&tenant_id=eq.${tid}`, {
          collected_slots: nextSlots,
          updated_at: nowIso,
        }),
        contact?.id
          ? sbReq(env, 'PATCH', `arm_contacts?id=eq.${encodeURIComponent(contact.id)}&tenant_id=eq.${tid}`, {
              funnel_stage: mapStageToFunnel(nextStage),
              last_interaction_at: nowIso,
            }).catch(() => {})
          : Promise.resolve(),
      ]);

      return json({ ok: true, stage: nextStage, capi_fired: capiFired });
    }

    // 2. Actualizar ficha BANT / asesor / notas desde el Slide-Over Drawer
    if (action === 'update_deal') {
      const id = String(body.deal_id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID inválido.' }, 400);

      const convs = await sbSafeGet(env, `arm_conversations?select=*&id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}&limit=1`);
      const conv = convs[0];
      if (!conv) return json({ ok: false, error: 'Oportunidad no encontrada.' }, 404);

      const prevSlots = conv.collected_slots && typeof conv.collected_slots === 'object' ? { ...conv.collected_slots } : {};
      const prevCrm = prevSlots.inmo_crm && typeof prevSlots.inmo_crm === 'object' ? { ...prevSlots.inmo_crm } : {};

      const op = VALID_OPERATIONS.includes(body.operation) ? body.operation : (prevCrm.operation || 'venta');
      const currency = body.currency === 'ARS' ? 'ARS' : 'USD';
      const budget = parseNumericBudget(body.budget ?? prevCrm.budget ?? 0);
      const downPayment = parseNumericBudget(body.down_payment ?? prevCrm.down_payment ?? 0);
      const nextStage = INMO_STAGES.includes(body.stage) ? body.stage : (prevCrm.stage || 'calificando');
      const clientName = String(body.name || prevCrm.client_name || '').trim().slice(0, 120);

      const nextCrm = {
        ...prevCrm,
        client_name: clientName,
        stage: nextStage,
        operation: op,
        currency,
        budget,
        down_payment: downPayment,
        zone: String(body.zone ?? prevCrm.zone ?? '').trim().slice(0, 100),
        rooms: String(body.rooms ?? prevCrm.rooms ?? '').trim().slice(0, 60),
        timing: String(body.timing ?? prevCrm.timing ?? '').trim().slice(0, 80),
        authority: String(body.authority ?? prevCrm.authority ?? '').trim().slice(0, 80),
        property_sku: String(body.property_sku ?? prevCrm.property_sku ?? '').trim().slice(0, 60),
        property_title: String(body.property_title ?? prevCrm.property_title ?? '').trim().slice(0, 160),
        advisor: String(body.advisor ?? prevCrm.advisor ?? '').trim().slice(0, 80),
        notes: String(body.notes ?? prevCrm.notes ?? '').trim().slice(0, 1200),
        is_vip: Boolean(body.is_vip),
        updated_at: nowIso,
      };

      const nextSlots = {
        ...prevSlots,
        operacion: op,
        presupuesto_usd: budget > 0 ? `${currency} ${budget}` : '',
        moneda_presupuesto: currency,
        zona_interes: nextCrm.zone,
        tipologia_ambientes: nextCrm.rooms,
        plazo_compra: nextCrm.timing,
        decisor: nextCrm.authority,
        propiedad_interes: nextCrm.property_title,
        inmo_crm: nextCrm,
      };

      await Promise.all([
        sbReq(env, 'PATCH', `arm_conversations?id=eq.${encodeURIComponent(conv.id)}&tenant_id=eq.${tid}`, {
          collected_slots: nextSlots,
          updated_at: nowIso,
        }),
        isValidUuid(conv.contact_id)
          ? sbReq(env, 'PATCH', `arm_contacts?id=eq.${encodeURIComponent(conv.contact_id)}&tenant_id=eq.${tid}`, {
              ...(clientName ? { full_name: clientName } : {}),
              funnel_stage: mapStageToFunnel(nextStage),
              last_interaction_at: nowIso,
            }).catch(() => {})
          : Promise.resolve(),
      ]);

      const bant = computeBantScore(nextCrm, inmoCfg);
      return json({ ok: true, bant, stage: nextStage });
    }

    // 3. Crear oportunidad manual (ZonaProp, Argenprop, referido, oficina)
    if (action === 'create_deal') {
      const name = String(body.name || '').trim().slice(0, 120);
      const phone = String(body.phone || '').replace(/\D/g, '').slice(0, 30);
      if (!name) return json({ ok: false, error: 'Ingresá el nombre del interesado.' }, 400);

      const externalId = phone || `manual_${Date.now().toString(36)}`;
      let contact = null;
      if (phone) {
        const existing = await sbSafeGet(
          env,
          `arm_contacts?select=*&tenant_id=eq.${tid}&external_id=eq.${encodeURIComponent(phone)}&limit=1`
        );
        contact = existing[0] || null;
      }

      const op = VALID_OPERATIONS.includes(body.operation) ? body.operation : 'venta';
      const currency = body.currency === 'ARS' ? 'ARS' : 'USD';
      const budget = parseNumericBudget(body.budget || 0);
      const bant = computeBantScore({
        operation: op,
        budget,
        currency,
        zone: body.zone || '',
        rooms: body.rooms || '',
        timing: body.timing || '',
        authority: body.authority || '',
      }, inmoCfg);
      const initialStage = INMO_STAGES.includes(body.stage) ? body.stage : (bant.qualified ? 'calificado' : 'consulta');

      if (!contact) {
        const createdC = await sbReq(env, 'POST', 'arm_contacts', {
          tenant_id: tenant.id,
          channel: 'whatsapp',
          external_id: externalId,
          full_name: name,
          funnel_stage: mapStageToFunnel(initialStage),
          last_interaction_at: nowIso,
        });
        contact = createdC?.[0] || null;
      }
      if (!contact?.id) return json({ ok: false, error: 'No se pudo crear el contacto.' }, 500);

      const inmoCrm = {
        client_name: name,
        stage: initialStage,
        operation: op,
        currency,
        budget,
        down_payment: parseNumericBudget(body.down_payment || 0),
        zone: String(body.zone || '').trim().slice(0, 100),
        rooms: String(body.rooms || '').trim().slice(0, 60),
        timing: String(body.timing || '').trim().slice(0, 80),
        authority: String(body.authority || 'Titular / Decisor').trim().slice(0, 80),
        property_title: String(body.property_title || '').trim().slice(0, 160),
        advisor: String(body.advisor || '').trim().slice(0, 80),
        source: String(body.source || 'Portal / Manual').trim().slice(0, 50),
        notes: String(body.notes || '').trim().slice(0, 1200),
        is_vip: Boolean(body.is_vip),
        capi_events: [],
      };

      const createdConv = await sbReq(env, 'POST', 'arm_conversations', {
        tenant_id: tenant.id,
        contact_id: contact.id,
        status: 'ai_active',
        collected_slots: {
          operacion: op,
          presupuesto_usd: budget > 0 ? `${currency} ${budget}` : '',
          moneda_presupuesto: currency,
          zona_interes: inmoCrm.zone,
          tipologia_ambientes: inmoCrm.rooms,
          plazo_compra: inmoCrm.timing,
          decisor: inmoCrm.authority,
          propiedad_interes: inmoCrm.property_title,
          inmo_crm: inmoCrm,
        },
        updated_at: nowIso,
      });

      return json({ ok: true, deal_id: createdConv?.[0]?.id || null });
    }

    // 4. Alta rápida de propiedad en cartera (arm_knowledge_items)
    if (action === 'save_property') {
      const title = String(body.title || '').trim().slice(0, 160);
      const price = parseNumericBudget(body.price || 0);
      if (!title || price <= 0) return json({ ok: false, error: 'Completá título y valor numérico de la propiedad.' }, 400);

      const op = VALID_OPERATIONS.includes(body.operation) ? body.operation : 'venta';
      const currency = body.currency === 'ARS' ? 'ARS' : 'USD';
      const sku = String(body.sku || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24)
        || `PROP-${Date.now().toString(36).toUpperCase().slice(-5)}`;

      const created = await sbReq(env, 'POST', 'arm_knowledge_items', {
        tenant_id: tenant.id,
        external_sku_id: sku,
        item_type: 'product',
        title,
        description: String(body.description || '').trim().slice(0, 500),
        price,
        currency,
        stock_qty: 1,
        metadata: {
          operacion: op,
          zona: String(body.zone || '').trim().slice(0, 80),
          ambientes: String(body.rooms || '').trim().slice(0, 40),
          m2: String(body.m2 || '').trim().slice(0, 20),
          anticipo_pct: Number(body.down_payment_pct || inmoCfg.default_down_payment_pct),
          cuotas: Number(body.installments || inmoCfg.default_installments),
        },
        media_urls: sanitizeHttpsUrlList(Array.isArray(body.photo_urls) ? body.photo_urls : [body.photo_url], 4),
        is_active: true,
      });

      return json({ ok: true, property: created?.[0] || null });
    }

    // 5. Enviar Ficha y Plan de Financiación al WhatsApp del interesado en 1 clic
    if (action === 'send_property_wa') {
      const id = String(body.deal_id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID inválido.' }, 400);

      const convs = await sbSafeGet(env, `arm_conversations?select=*&id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}&limit=1`);
      const conv = convs[0];
      if (!conv) return json({ ok: false, error: 'Oportunidad no encontrada.' }, 404);

      const contacts = isValidUuid(conv.contact_id)
        ? await sbSafeGet(env, `arm_contacts?select=*&id=eq.${encodeURIComponent(conv.contact_id)}&tenant_id=eq.${tid}&limit=1`)
        : [];
      const contact = contacts[0] || null;
      if (!contact?.external_id || String(contact.external_id).startsWith('manual_')) {
        return json({ ok: false, error: 'Esta oportunidad no tiene un número de WhatsApp real cargado.' }, 400);
      }

      const deal = projectConversationToDeal(conv, contact, null, null, inmoCfg);
      const price = parseNumericBudget(body.price || deal.budget || 0);
      const currency = body.currency === 'ARS' ? 'ARS' : (deal.currency || 'USD');
      const downPct = Math.min(80, Math.max(10, Number(body.down_payment_pct || inmoCfg.default_down_payment_pct)));
      const installments = Math.min(120, Math.max(1, Number(body.installments || inmoCfg.default_installments)));
      const propTitle = String(body.property_title || deal.property_title || 'la unidad seleccionada').trim();
      const firstName = String(deal.name || '').split(/\s+/)[0] || '';

      let planBlock = '';
      if (price > 0 && deal.operation !== 'alquiler') {
        const anticipo = Math.round((price * downPct) / 100);
        const saldo = Math.max(0, price - anticipo);
        const cuota = Math.round(saldo / installments);
        const roiLine = deal.operation === 'pozo' && inmoCfg.pozo_roi_annual_pct > 0
          ? (() => {
              const inv = computePozoInvestorProjection(price, inmoCfg);
              return `\n• Renta estimada inversor (${inv.roiPct}% anual): *${fmtCurrencyVal(inv.monthlyRent, currency)}/mes* · Valor est. entrega (+${inv.appPct}%): *${fmtCurrencyVal(inv.estDeliveryVal, currency)}*`;
            })()
          : '';
        planBlock = `\n• Valor de referencia: *${fmtCurrencyVal(price, currency)}*\n• Anticipo estimado (${downPct}%): *${fmtCurrencyVal(anticipo, currency)}*\n• Financiación orientativa: *${installments} cuotas de ${fmtCurrencyVal(cuota, currency)}*${roiLine}`;
      } else if (price > 0) {
        const mv = computeRentalMoveIn(price, inmoCfg);
        planBlock = `\n• Alquiler mensual: *${fmtCurrencyVal(mv.base, currency)}*\n• Depósito (${mv.depM}m): ${fmtCurrencyVal(mv.deposit, currency)} · Honorarios (${mv.comM}m): ${fmtCurrencyVal(mv.commission, currency)}${mv.reports > 0 ? ` · Informes: ${fmtCurrencyVal(mv.reports, currency)}` : ''}\n• *Total estimado para ingresar: ${fmtCurrencyVal(mv.total, currency)}*`;
      }

      const msg = `Hola${firstName ? ` ${firstName}` : ''}, te compartimos desde *${tenant.name}* el resumen de *${propTitle}*:${planBlock}\n\nSi te cierra esta propuesta, decime qué día y horario te queda cómodo y coordinamos la visita presencial o por videollamada.`;
      const sent = await sendWaMessage(env, tenant, contact.external_id, msg);
      if (!sent.ok) return json({ ok: false, error: sent.error }, 502);

      await sbReq(env, 'POST', 'arm_messages', {
        tenant_id: tenant.id,
        conversation_id: conv.id,
        sender_type: 'human',
        content: msg,
        media_type: 'text',
      }).catch(() => {});

      return json({ ok: true });
    }

    // 6. Disparar evento manual a Meta Conversions API (Lead o Schedule)
    if (action === 'fire_capi_event') {
      const id = String(body.deal_id || '').trim();
      const evName = body.event_name === 'Schedule' ? 'Schedule' : 'Lead';
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID inválido.' }, 400);

      const convs = await sbSafeGet(env, `arm_conversations?select=*&id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}&limit=1`);
      const conv = convs[0];
      if (!conv) return json({ ok: false, error: 'Oportunidad no encontrada.' }, 404);
      const contacts = isValidUuid(conv.contact_id)
        ? await sbSafeGet(env, `arm_contacts?select=*&id=eq.${encodeURIComponent(conv.contact_id)}&tenant_id=eq.${tid}&limit=1`)
        : [];
      const contact = contacts[0] || null;
      const deal = projectConversationToDeal(conv, contact, null, null, inmoCfg);

      const resCapi = await sendMetaCapiEvent(tenant, {
        eventName: evName,
        phone: deal.phone,
        fullName: deal.name,
        value: deal.budget,
        currency: deal.currency,
        operation: deal.operation,
        zone: deal.zone,
        propertyTitle: deal.property_title,
        bantScore: deal.bant.score,
      });
      if (!resCapi.ok) {
        return json({ ok: false, error: resCapi.error || 'Meta CAPI no está activo o rechazó el evento.' }, 400);
      }

      const prevSlots = conv.collected_slots && typeof conv.collected_slots === 'object' ? { ...conv.collected_slots } : {};
      const prevCrm = prevSlots.inmo_crm && typeof prevSlots.inmo_crm === 'object' ? { ...prevSlots.inmo_crm } : {};
      const capiEvents = [...(Array.isArray(prevCrm.capi_events) ? prevCrm.capi_events : []), {
        event_name: evName,
        event_id: resCapi.event_id,
        sent_at: resCapi.sent_at,
      }].slice(-8);

      await sbReq(env, 'PATCH', `arm_conversations?id=eq.${encodeURIComponent(conv.id)}&tenant_id=eq.${tid}`, {
        collected_slots: { ...prevSlots, inmo_crm: { ...prevCrm, capi_events: capiEvents } },
        updated_at: nowIso,
      }).catch(() => {});

      return json({ ok: true, capi_event: resCapi });
    }

    // 7. Guardar configuración inmobiliaria (umbrales BANT + asesores + Meta CAPI)
    if (action === 'save_inmo_config') {
      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const prevInmo = prevCfg.inmo_config && typeof prevCfg.inmo_config === 'object' ? prevCfg.inmo_config : {};
      const prevCapi = prevInmo.meta_capi && typeof prevInmo.meta_capi === 'object' ? prevInmo.meta_capi : {};

      const advisorsDirectory = parseAdvisorsDirectory(body.advisors_csv || '');
      const advisors = advisorsDirectory.map((a) => a.name);

      const newToken = String(body.capi_access_token || '').trim();
      const nextInmo = {
        ...prevInmo,
        require_bant_for_visit: Boolean(body.require_bant_for_visit),
        min_budget_usd: Math.max(0, Math.round(Number(body.min_budget_usd) || 0)),
        min_rent_ars: Math.max(0, Math.round(Number(body.min_rent_ars) || 0)),
        default_down_payment_pct: Math.min(80, Math.max(10, Math.round(Number(body.default_down_payment_pct) || 35))),
        default_installments: Math.min(120, Math.max(1, Math.round(Number(body.default_installments) || 36))),
        rent_deposit_months: Math.min(3, Math.max(0, Number(body.rent_deposit_months ?? prevInmo.rent_deposit_months ?? 1))),
        rent_commission_months: Math.min(3, Math.max(0, Number(body.rent_commission_months ?? prevInmo.rent_commission_months ?? 1))),
        rent_reports_fee: Math.max(0, Math.round(Number(body.rent_reports_fee ?? prevInmo.rent_reports_fee ?? 35000))),
        rent_adjustment_label: String(body.rent_adjustment_label ?? prevInmo.rent_adjustment_label ?? 'ICL cuatrimestral').trim().slice(0, 60),
        pozo_roi_annual_pct: Math.min(25, Math.max(0, Number(body.pozo_roi_annual_pct ?? prevInmo.pozo_roi_annual_pct ?? 7.5))),
        pozo_appreciation_pct: Math.min(60, Math.max(0, Number(body.pozo_appreciation_pct ?? prevInmo.pozo_appreciation_pct ?? 18))),
        advisor_alert_whatsapp: String(body.advisor_alert_whatsapp ?? prevInmo.advisor_alert_whatsapp ?? '').replace(/\D/g, '').slice(0, 30),
        leadgen_wa_template: String(body.leadgen_wa_template ?? prevInmo.leadgen_wa_template ?? '').trim().slice(0, 80),
        leadgen_wa_template_lang: String(body.leadgen_wa_template_lang ?? prevInmo.leadgen_wa_template_lang ?? 'es_AR').trim().slice(0, 12),
        rent_income_ratio: Math.min(6, Math.max(1.5, Number(body.rent_income_ratio ?? prevInmo.rent_income_ratio ?? 3))),
        round_robin_enabled: body.round_robin_enabled !== undefined ? Boolean(body.round_robin_enabled) : (prevInmo.round_robin_enabled !== false),
        sla_minutes: Math.min(240, Math.max(5, Math.round(Number(body.sla_minutes ?? prevInmo.sla_minutes ?? 15)))),
        advisors_directory: advisorsDirectory,
        advisors,
        meta_capi: {
          enabled: Boolean(body.capi_enabled),
          pixel_id: String(body.capi_pixel_id || '').replace(/\D/g, '').trim(),
          access_token: newToken || prevCapi.access_token || '',
          test_event_code: String(body.capi_test_event_code || '').trim().slice(0, 40),
          updated_at: nowIso,
        },
        updated_at: nowIso,
      };

      const nextCfg = {
        ...prevCfg,
        inmo_config: nextInmo,
        ...(advisors.length > 0 ? { resources: advisors } : {}),
      };

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${tid}`, {
        agent_config: nextCfg,
        updated_at: nowIso,
      });

      return json({ ok: true, config: getInmoConfig({ ...tenant, agent_config: nextCfg }) });
    }

    // 8. Probar conexión a Meta Conversions API
    if (action === 'test_capi') {
      const testTenant = {
        ...tenant,
        agent_config: {
          ...(tenant.agent_config || {}),
          inmo_config: {
            ...(tenant.agent_config?.inmo_config || {}),
            meta_capi: {
              enabled: true,
              pixel_id: String(body.capi_pixel_id || '').replace(/\D/g, '').trim() || getMetaCapiConfig(tenant).pixel_id,
              access_token: String(body.capi_access_token || '').trim() || getMetaCapiConfig(tenant).access_token,
              test_event_code: String(body.capi_test_event_code || '').trim() || getMetaCapiConfig(tenant).test_event_code,
            },
          },
        },
      };
      const resCapi = await sendMetaCapiEvent(testTenant, {
        eventName: 'Lead',
        phone: '5491100000000',
        fullName: 'Prueba EskalApp CRM',
        value: 85000,
        currency: 'USD',
        operation: 'venta',
        zone: 'Test CAPI',
        bantScore: 100,
      });
      if (!resCapi.ok) {
        return json({ ok: false, error: resCapi.error || 'Error validando Meta CAPI.' }, 400);
      }
      return json({
        ok: true,
        note: `Conexión verificada: Meta recibió ${resCapi.events_received} evento de prueba (ID ${resCapi.event_id}).`,
      });
    }

    // 9. Enviar alerta estructurada al WhatsApp del asesor/broker con link wa.me directo (1 clic)
    if (action === 'alert_advisor_wa') {
      const id = String(body.deal_id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID inválido.' }, 400);

      const targetWa = String(body.advisor_phone || inmoCfg.advisor_alert_whatsapp || tenant.owner_whatsapp || '').replace(/\D/g, '');
      if (!targetWa) {
        return json({ ok: false, error: 'Cargá un WhatsApp de alertas en Config (o en owner_whatsapp) para avisar al asesor.' }, 400);
      }

      const convs = await sbSafeGet(env, `arm_conversations?select=*&id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}&limit=1`);
      const conv = convs[0];
      if (!conv) return json({ ok: false, error: 'Oportunidad no encontrada.' }, 404);
      const contacts = isValidUuid(conv.contact_id)
        ? await sbSafeGet(env, `arm_contacts?select=*&id=eq.${encodeURIComponent(conv.contact_id)}&tenant_id=eq.${tid}&limit=1`)
        : [];
      const contact = contacts[0] || null;
      const deal = projectConversationToDeal(conv, contact, null, null, inmoCfg);

      const cleanLeadPhone = String(deal.phone || '').replace(/\D/g, '');
      const waLink = cleanLeadPhone && !String(deal.phone).startsWith('manual_')
        ? `\n👉 Abrir WhatsApp del cliente: https://wa.me/${cleanLeadPhone}`
        : '';

      const lines = [
        `${deal.is_vip ? '⭐ *LEAD VIP' : '🏢 *RESUMEN DE LEAD'} — ${tenant.name}*`,
        `👤 *${deal.name}*${cleanLeadPhone ? ` · ${cleanLeadPhone}` : ''}`,
        `📌 Operación: *${String(deal.operation || '').toUpperCase()}* · Etapa: *${deal.stage}* · BANT *${deal.bant.score}%*`,
        deal.property_title ? `🏠 Interés: ${deal.property_title}` : '',
        deal.zone || deal.rooms ? `📍 Busca: ${[deal.zone, deal.rooms].filter(Boolean).join(' · ')}` : '',
        deal.budget > 0 ? `💰 Presupuesto: *${fmtCurrencyVal(deal.budget, deal.currency)}*${deal.down_payment > 0 ? ` (Anticipo: ${fmtCurrencyVal(deal.down_payment, deal.currency)})` : ''}` : '',
        deal.timing ? `⏱ Plazo: ${deal.timing}` : '',
        deal.notes ? `📝 Notas: ${deal.notes.slice(0, 220)}` : '',
        waLink,
      ].filter(Boolean).join('\n');

      const sent = await sendWaMessage(env, tenant, targetWa, lines);
      if (!sent.ok) return json({ ok: false, error: sent.error || 'No se pudo enviar el aviso al asesor.' }, 502);
      return json({ ok: true, sent_to: sent.resolvedTo || targetWa });
    }


    // 10. Radar de Cartera Dormida: enviar alerta personalizada por WhatsApp a un lead compatible
    if (action === 'send_radar_match') {
      const dealId = String(body.deal_id || '').trim();
      const sku = String(body.sku || '').trim();
      if (!isValidUuid(dealId) || !sku) return json({ ok: false, error: 'Falta deal_id o sku.' }, 400);

      const [convs, props] = await Promise.all([
        sbSafeGet(env, `arm_conversations?select=*&id=eq.${encodeURIComponent(dealId)}&tenant_id=eq.${tid}&limit=1`),
        sbSafeGet(env, `arm_knowledge_items?select=*&tenant_id=eq.${tid}&external_sku_id=eq.${encodeURIComponent(sku)}&is_active=eq.true&limit=1`),
      ]);
      const conv = convs[0];
      const prop = props[0];
      if (!conv || !prop) return json({ ok: false, error: 'Oportunidad o propiedad no encontrada.' }, 404);

      const contacts = isValidUuid(conv.contact_id)
        ? await sbSafeGet(env, `arm_contacts?select=*&id=eq.${encodeURIComponent(conv.contact_id)}&tenant_id=eq.${tid}&limit=1`)
        : [];
      const contact = contacts[0] || null;
      if (!contact?.external_id || String(contact.external_id).startsWith('manual_')) {
        return json({ ok: false, error: 'Este contacto no tiene número de WhatsApp real cargado.' }, 400);
      }

      const deal = projectConversationToDeal(conv, contact, null, null, inmoCfg);
      const firstName = String(deal.name || '').split(/\s+/)[0] || '';
      const pOp = inferPropOperation(prop);
      const pCur = prop.currency || (pOp === 'alquiler' ? 'ARS' : 'USD');
      const customNote = String(body.custom_note || '').trim();
      const msg = [
        `¡Hola${firstName ? ` ${firstName}` : ''}! Te escribo desde *${tenant.name}* porque acaba de ingresar una opción que coincide justo con lo que venías buscando:`,
        `🏠 *${prop.title}*`,
        `💰 Valor: *${fmtCurrencyVal(prop.price, pCur)}*${pOp === 'alquiler' ? ' / mes' : ''}`,
        prop.description ? `${String(prop.description).slice(0, 260)}` : '',
        customNote ? `\n${customNote}` : '',
        `\nSi querés que te pase la Ficha PDF completa o coordinar una visita antes de que se reserve, respondeme por acá.`,
      ].filter(Boolean).join('\n');

      const sent = await sendWaMessage(env, tenant, contact.external_id, msg);
      if (!sent.ok) return json({ ok: false, error: sent.error || 'Error enviando mensaje por WhatsApp.' }, 502);

      const prevSlots = conv.collected_slots && typeof conv.collected_slots === 'object' ? { ...conv.collected_slots } : {};
      const prevCrm = prevSlots.inmo_crm && typeof prevSlots.inmo_crm === 'object' ? { ...prevSlots.inmo_crm } : {};
      const nextRadarMap = { ...(prevCrm.radar_sent_skus || {}), [sku]: nowIso };

      await Promise.all([
        sbReq(env, 'POST', 'arm_messages', {
          tenant_id: tenant.id,
          conversation_id: conv.id,
          sender_type: 'human',
          content: msg,
          media_type: 'text',
        }).catch(() => {}),
        sbReq(env, 'PATCH', `arm_conversations?id=eq.${encodeURIComponent(conv.id)}&tenant_id=eq.${tid}`, {
          collected_slots: { ...prevSlots, inmo_crm: { ...prevCrm, radar_sent_skus: nextRadarMap } },
          updated_at: nowIso,
        }).catch(() => {}),
      ]);

      return json({ ok: true, sent_at: nowIso });
    }

    // 11. Carpeta Documental OCR de Alquileres: actualizar checklist, ingresos o estado
    if (action === 'update_rental_dossier') {
      const id = String(body.deal_id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID inválido.' }, 400);

      const convs = await sbSafeGet(env, `arm_conversations?select=*&id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}&limit=1`);
      const conv = convs[0];
      if (!conv) return json({ ok: false, error: 'Oportunidad no encontrada.' }, 404);

      const prevSlots = conv.collected_slots && typeof conv.collected_slots === 'object' ? { ...conv.collected_slots } : {};
      const prevCrm = prevSlots.inmo_crm && typeof prevSlots.inmo_crm === 'object' ? { ...prevSlots.inmo_crm } : {};
      const currentDossier = normalizeRentalDossier(prevCrm.rental_dossier, prevCrm.budget || 0, inmoCfg.rent_income_ratio);

      const incomingMap = new Map((Array.isArray(body.checklist) ? body.checklist : []).map((it) => [String(it.key || ''), Boolean(it.done)]));
      const nextChecklist = currentDossier.checklist.map((item) => {
        const nextDone = incomingMap.has(item.key) ? incomingMap.get(item.key) : item.done;
        return {
          ...item,
          done: nextDone,
          received_at: nextDone ? (item.received_at || nowIso) : null,
        };
      });

      const nextIncome = body.detected_income_ars !== undefined
        ? Math.max(0, Math.round(Number(body.detected_income_ars) || 0))
        : currentDossier.detected_income_ars;
      const nextStatus = ['pendiente', 'en_revision', 'aprobada', 'observada'].includes(body.status)
        ? body.status
        : (nextChecklist.every((x) => x.done) ? 'en_revision' : 'pendiente');

      const savedDossier = normalizeRentalDossier({
        checklist: nextChecklist,
        detected_income_ars: nextIncome,
        status: nextStatus,
        notes: body.notes !== undefined ? String(body.notes || '').trim().slice(0, 400) : currentDossier.notes,
        updated_at: nowIso,
      }, prevCrm.budget || 0, inmoCfg.rent_income_ratio);

      await sbReq(env, 'PATCH', `arm_conversations?id=eq.${encodeURIComponent(conv.id)}&tenant_id=eq.${tid}`, {
        collected_slots: { ...prevSlots, inmo_crm: { ...prevCrm, rental_dossier: savedDossier } },
        updated_at: nowIso,
      });

      return json({ ok: true, rental_dossier: savedDossier });
    }

    // 12. Pedir por WhatsApp únicamente los documentos faltantes de la Carpeta de Alquiler
    if (action === 'request_missing_docs_wa') {
      const id = String(body.deal_id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID inválido.' }, 400);

      const convs = await sbSafeGet(env, `arm_conversations?select=*&id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}&limit=1`);
      const conv = convs[0];
      if (!conv) return json({ ok: false, error: 'Oportunidad no encontrada.' }, 404);
      const contacts = isValidUuid(conv.contact_id)
        ? await sbSafeGet(env, `arm_contacts?select=*&id=eq.${encodeURIComponent(conv.contact_id)}&tenant_id=eq.${tid}&limit=1`)
        : [];
      const contact = contacts[0] || null;
      if (!contact?.external_id || String(contact.external_id).startsWith('manual_')) {
        return json({ ok: false, error: 'Este interesado no tiene número de WhatsApp real.' }, 400);
      }

      const deal = projectConversationToDeal(conv, contact, null, null, inmoCfg);
      const missing = (deal.rental_dossier?.checklist || []).filter((it) => !it.done);
      if (missing.length === 0) {
        return json({ ok: false, error: 'La carpeta ya tiene todos los documentos completos.' }, 400);
      }
      const firstName = String(deal.name || '').split(/\s+/)[0] || '';
      const bullets = missing.map((m) => `• ${m.label}`).join('\n');
      const msg = `Hola${firstName ? ` ${firstName}` : ''}, para terminar de armar tu carpeta de alquiler en *${tenant.name}* solo nos faltaría recibir por acá (foto clara o PDF):\n\n${bullets}\n\nApenas los mandes los sumamos a tu legajo para avanzar rápido.`;

      const sent = await sendWaMessage(env, tenant, contact.external_id, msg);
      if (!sent.ok) return json({ ok: false, error: sent.error || 'Error enviando pedido documental.' }, 502);

      await sbReq(env, 'POST', 'arm_messages', {
        tenant_id: tenant.id,
        conversation_id: conv.id,
        sender_type: 'human',
        content: msg,
        media_type: 'text',
      }).catch(() => {});

      return json({ ok: true, missing_count: missing.length });
    }

    // 13. Ruleta de Asesores manual (rotar lead al siguiente asesor disponible y avisarle por WA)
    if (action === 'assign_next_advisor') {
      const id = String(body.deal_id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID inválido.' }, 400);

      const convs = await sbSafeGet(env, `arm_conversations?select=*&id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}&limit=1`);
      const conv = convs[0];
      if (!conv) return json({ ok: false, error: 'Oportunidad no encontrada.' }, 404);
      const contacts = isValidUuid(conv.contact_id)
        ? await sbSafeGet(env, `arm_contacts?select=*&id=eq.${encodeURIComponent(conv.contact_id)}&tenant_id=eq.${tid}&limit=1`)
        : [];
      const contact = contacts[0] || null;
      const deal = projectConversationToDeal(conv, contact, null, null, inmoCfg);

      const picked = pickNextAdvisorForOperation(inmoCfg, deal.operation, deal.advisor);
      if (!picked?.advisor) {
        return json({ ok: false, error: 'Primero cargá al menos 1 asesor en Config (ej: Martín:54911...:venta, Sofía:54911...:alquiler).' }, 400);
      }

      const prevSlots = conv.collected_slots && typeof conv.collected_slots === 'object' ? { ...conv.collected_slots } : {};
      const prevCrm = prevSlots.inmo_crm && typeof prevSlots.inmo_crm === 'object' ? { ...prevSlots.inmo_crm } : {};
      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const prevInmo = prevCfg.inmo_config && typeof prevCfg.inmo_config === 'object' ? prevCfg.inmo_config : {};

      await Promise.all([
        sbReq(env, 'PATCH', `arm_conversations?id=eq.${encodeURIComponent(conv.id)}&tenant_id=eq.${tid}`, {
          collected_slots: { ...prevSlots, inmo_crm: { ...prevCrm, advisor: picked.advisor.name, advisor_assigned_at: nowIso } },
          updated_at: nowIso,
        }),
        sbReq(env, 'PATCH', `arm_tenants?id=eq.${tid}`, {
          agent_config: { ...prevCfg, inmo_config: { ...prevInmo, rr_index: picked.nextIndex } },
          updated_at: nowIso,
        }).catch(() => {}),
      ]);

      const notifyWa = picked.advisor.phone || inmoCfg.advisor_alert_whatsapp || tenant.owner_whatsapp || '';
      if (notifyWa) {
        const cleanLead = String(deal.phone || '').replace(/\D/g, '');
        const txt = `🔁 *LEAD ASIGNADO POR RULETA* (${picked.advisor.name})\n👤 *${deal.name}* (${String(deal.operation).toUpperCase()} · BANT ${deal.bant.score}%)\n${deal.budget > 0 ? `💰 ${fmtCurrencyVal(deal.budget, deal.currency)}` : ''}${deal.zone ? ` · 📍 ${deal.zone}` : ''}${cleanLead && !String(deal.phone).startsWith('manual_') ? `\n👉 https://wa.me/${cleanLead}` : ''}`;
        await sendWaMessage(env, tenant, notifyWa, txt).catch(() => {});
      }

      return json({ ok: true, advisor: picked.advisor.name });
    }

    // 14. Barrido SLA Anti-Lead Frío (alerta al broker + reasignación opcional de leads vencidos)
    if (action === 'run_sla_sweep') {
      const rotateOnBreach = Boolean(body.rotate_advisor);
      const brokerWa = String(inmoCfg.advisor_alert_whatsapp || tenant.owner_whatsapp || '').replace(/\D/g, '');
      const [convs, openHandoffs, recentMsgs] = await Promise.all([
        sbSafeGet(env, `arm_conversations?select=*&tenant_id=eq.${tid}&order=updated_at.desc&limit=80`),
        sbSafeGet(env, `arm_handoff_events?select=*&tenant_id=eq.${tid}&resolved_at=is.null&limit=80`),
        sbSafeGet(env, `arm_messages?select=conversation_id,sender_type,created_at&tenant_id=eq.${tid}&sender_type=eq.human&order=created_at.desc&limit=200`),
      ]);
      const handoffByConv = Object.fromEntries(openHandoffs.map((h) => [h.conversation_id, h]));
      const lastHumanByConv = {};
      for (const m of recentMsgs) {
        if (m.conversation_id && !lastHumanByConv[m.conversation_id]) lastHumanByConv[m.conversation_id] = m.created_at;
      }
      const contactIds = [...new Set(convs.map((c) => c.contact_id).filter((id) => isValidUuid(id)))];
      const contacts = contactIds.length
        ? await sbSafeGet(env, `arm_contacts?select=id,external_id,full_name,channel,funnel_stage&tenant_id=eq.${tid}&id=in.(${contactIds.join(',')})`)
        : [];
      const contactsMap = Object.fromEntries(contacts.map((c) => [c.id, c]));

      let escalatedCount = 0;
      let rotatedCount = 0;
      let curCfg = { ...inmoCfg };

      for (const c of convs) {
        const ct = contactsMap[c.contact_id] || null;
        const deal = projectConversationToDeal(c, ct, handoffByConv[c.id] || null, null, curCfg, lastHumanByConv[c.id] || null);
        if (!deal.sla?.breached) continue;
        const lastEscMs = deal.sla.escalated_at ? new Date(deal.sla.escalated_at).getTime() : 0;
        if (lastEscMs && (Date.now() - lastEscMs) < 30 * 60 * 1000) continue; // cooldown 30 min

        const prevSlots = c.collected_slots && typeof c.collected_slots === 'object' ? { ...c.collected_slots } : {};
        const prevCrm = prevSlots.inmo_crm && typeof prevSlots.inmo_crm === 'object' ? { ...prevSlots.inmo_crm } : {};
        let nextAdvisor = deal.advisor;
        let advisorPhone = '';

        if (rotateOnBreach && curCfg.advisors_directory.length >= 2) {
          const picked = pickNextAdvisorForOperation(curCfg, deal.operation, deal.advisor);
          if (picked?.advisor) {
            nextAdvisor = picked.advisor.name;
            advisorPhone = picked.advisor.phone || '';
            curCfg.rr_index = picked.nextIndex;
            rotatedCount++;
          }
        }

        await sbReq(env, 'PATCH', `arm_conversations?id=eq.${encodeURIComponent(c.id)}&tenant_id=eq.${tid}`, {
          collected_slots: { ...prevSlots, inmo_crm: { ...prevCrm, advisor: nextAdvisor, sla_escalated_at: nowIso } },
          updated_at: nowIso,
        }).catch(() => {});

        const targetWa = advisorPhone || brokerWa;
        if (targetWa) {
          const cleanLead = String(deal.phone || '').replace(/\D/g, '');
          const alertTxt = `🔥 *ALERTA SLA (${deal.sla.wait_min} min sin respuesta)* — ${tenant.name}\n👤 *${deal.name}* (${String(deal.operation).toUpperCase()} · BANT ${deal.bant.score}%)\n${deal.budget > 0 ? `💰 ${fmtCurrencyVal(deal.budget, deal.currency)} · ` : ''}Asesor: *${nextAdvisor || 'Sin asignar'}*${cleanLead && !String(deal.phone).startsWith('manual_') ? `\n👉 Responder ya: https://wa.me/${cleanLead}` : ''}`;
          await sendWaMessage(env, tenant, targetWa, alertTxt).catch(() => {});
        }
        escalatedCount++;
      }

      if (rotatedCount > 0) {
        const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
        const prevInmo = prevCfg.inmo_config && typeof prevCfg.inmo_config === 'object' ? prevCfg.inmo_config : {};
        await sbReq(env, 'PATCH', `arm_tenants?id=eq.${tid}`, {
          agent_config: { ...prevCfg, inmo_config: { ...prevInmo, rr_index: curCfg.rr_index } },
          updated_at: nowIso,
        }).catch(() => {});
      }

      return json({ ok: true, escalated_count: escalatedCount, rotated_count: rotatedCount });
    }


    // 15. Ingesta IA de Propiedad desde URL pública (web/portal) o Brochure PDF/Imagen (v54)
    if (action === 'extract_property_source') {
      const sourceUrl = String(body.source_url || '').trim();
      const fileBase64 = String(body.file_base64 || '').trim();
      const mimeType = String(body.mime_type || 'application/pdf').trim().toLowerCase();

      if (!sourceUrl && !fileBase64) {
        return json({ ok: false, error: 'Pegá una URL pública https:// o subí un brochure PDF/imagen.' }, 400);
      }

      if (sourceUrl) {
        if (!isSafePublicHttpsUrl(sourceUrl)) {
          return json({ ok: false, error: 'Ingresá una URL pública válida que comience con https://' }, 400);
        }
        let html = '';
        try {
          const res = await fetchWithTimeout(sourceUrl, {
            method: 'GET',
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EskalAppBot/1.0)' },
          }, 8000);
          if (!res.ok) {
            return json({ ok: false, error: `Ese sitio bloqueó la lectura directa (HTTP ${res.status}). Probá subir el brochure PDF o una captura de pantalla.` }, 422);
          }
          html = (await res.text()).slice(0, 120000);
        } catch {
          return json({ ok: false, error: 'No pudimos conectar con esa URL a tiempo. Probá subir el brochure PDF o captura.' }, 422);
        }
        const { text, ogImage } = stripHtmlToReadableText(html);
        if (text.length < 60) {
          return json({ ok: false, error: 'Esa página carga sus datos con protección anti-bot. Subí una captura o brochure PDF y la IA extrae todo al instante.' }, 422);
        }
        const extracted = await extractPropertyWithGemini(env, { sourceText: text, fallbackPhoto: ogImage });
        return json({ ok: true, extracted });
      }

      if (fileBase64.length > 6_200_000) {
        return json({ ok: false, error: 'El archivo supera el límite de 4.5 MB. Comprimilo o subí la página principal del brochure.' }, 400);
      }
      if (!/^(application\/pdf|image\/(jpeg|jpg|png|webp))$/.test(mimeType)) {
        return json({ ok: false, error: 'Formato soportado: PDF, JPG, PNG o WebP.' }, 400);
      }
      const extracted = await extractPropertyWithGemini(env, { fileBase64, mimeType });
      return json({ ok: true, extracted });
    }

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error en API inmobiliaria' }, 500);
  }
}
