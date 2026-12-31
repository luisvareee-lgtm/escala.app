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

function projectConversationToDeal(conv, contact, openHandoff, upcomingAppt, inmoCfg) {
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
    const [convs, openHandoffs, appts, properties] = await Promise.all([
      sbSafeGet(env, `arm_conversations?select=*&tenant_id=eq.${tid}&order=updated_at.desc&limit=120`),
      sbSafeGet(env, `arm_handoff_events?select=*&tenant_id=eq.${tid}&resolved_at=is.null&order=created_at.desc&limit=100`),
      sbSafeGet(env, `arm_appointments?select=id,customer_phone,customer_name,service_title,starts_at,status,professional_name&tenant_id=eq.${tid}&starts_at=gte.${encodeURIComponent(nowIso)}&status=in.(pending,confirmed)&order=starts_at.asc&limit=80`),
      sbSafeGet(env, `arm_knowledge_items?select=id,external_sku_id,item_type,title,description,price,currency,stock_qty,metadata,media_urls,is_active&tenant_id=eq.${tid}&is_active=eq.true&order=title.asc&limit=120`),
    ]);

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
      return projectConversationToDeal(c, contact, handoffByConv[c.id] || null, tail ? apptByPhone[tail] || null : null, inmoCfg);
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

    const activeDeals = deals.filter((d) => d.stage !== 'descartado' && d.stage !== 'cerrado');
    const totalUsd = activeDeals.filter((d) => d.currency === 'USD').reduce((s, d) => s + (d.budget || 0), 0);
    const totalArs = activeDeals.filter((d) => d.currency === 'ARS').reduce((s, d) => s + (d.budget || 0), 0);
    const qualifiedCount = activeDeals.filter((d) => d.bant.qualified || ['calificado', 'visita', 'negociacion'].includes(d.stage)).length;
    const visitsCount = activeDeals.filter((d) => d.stage === 'visita' || Boolean(d.next_visit)).length;
    const vipCount = activeDeals.filter((d) => d.is_vip).length;
    const qualRate = activeDeals.length > 0 ? Math.round((qualifiedCount / activeDeals.length) * 100) : 0;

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
      },
      deals,
      properties: properties.filter((p) => p.item_type !== 'policy'),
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

      const advisors = String(body.advisors_csv || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 20);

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

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error en API inmobiliaria' }, 500);
  }
}
