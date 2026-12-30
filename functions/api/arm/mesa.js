// API Carta QR por Mesa + Asistente Recomendador + Capa Antifraude 🔐 (/api/arm/mesa) — v38
// Candados de seguridad activos en cada pedido de mesa:
//  1) Token HMAC SHA-256 firmado por (tenant.id + slug + mesa) + PIN diario opcional de 4 dígitos
//  2) Recálculo 100% en servidor desde arm_knowledge_items (jamás confía en precios enviados por el cliente)
//  3) Anti-ráfaga (cooldown por mesa) para frenar spam o chicos tocando varias veces
//  4) Umbrales configurables de exceso (monto máximo, total de platos, máximo unidades del mismo ítem)
//  5) Cuarentena en 'fraud_review' (NO entra a cocina) + Alerta inmediata por WhatsApp al encargado

import {
  getMpSecrets,
  getMpPublicStatus,
  testMpAccessToken,
  createMpPreference,
  fetchMpPayment,
  applyVerifiedMpPayment,
} from './mp-checkout.js';
import {
  timingSafeEqualStr,
  isValidUuid,
  isValidSlug,
  getClientIp,
  checkRateLimit,
  recordRateLimitHit,
  clearRateLimit,
  sanitizePublicTableOrder,
} from './security.js';

const GRAPH_API_VERSION = 'v22.0';
const AR_OFFSET_MS = -3 * 60 * 60 * 1000;
const GASTRO_HINT_RE = /gastron|bodeg|restaur|\bbar\b|cervec|parrill|pizz|rotis|cantin|burger|hamburg|cafe|cafeter|empanad/i;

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

async function fetchWithTimeout(url, options = {}, timeoutMs = 7000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function getTodayArStartIso() {
  const shifted = new Date(Date.now() + AR_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, '0');
  const y = shifted.getUTCFullYear();
  const m = pad(shifted.getUTCMonth() + 1);
  const d = pad(shifted.getUTCDate());
  return `${y}-${m}-${d}T00:00:00-03:00`;
}

function fmtMoney(n, currency = 'ARS') {
  const val = Number(n);
  if (!Number.isFinite(val)) return '$0';
  const formatted = Math.round(val).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return currency === 'USD' ? `USD ${formatted}` : `$${formatted}`;
}

export function isTableMenuAllowed(tenant) {
  if (!tenant) return false;
  const v = String(tenant.vertical || tenant.vertical_key || '').toLowerCase().trim();
  const full = `${v} ${tenant.name || ''} ${tenant.slug || ''}`.toLowerCase();
  const mods = tenant.modules && typeof tenant.modules === 'object' ? tenant.modules : {};
  const cfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  if (mods.kitchen_kds === true || cfg.table_guardrails?.enabled === true) return true;
  return GASTRO_HINT_RE.test(full);
}


// ===========================================================================
// SALÓN (MOZO/CUENTA) + CAJA POR TURNO + CUPONES + CLIENTES FRECUENTES (v51)
// ===========================================================================
const AR_OFFSET_MS = -3 * 60 * 60 * 1000;

function getArWeekdayNow() {
  return new Date(Date.now() + AR_OFFSET_MS).getUTCDay();
}

function getActiveSalonCalls(tenant) {
  const cfg = tenant?.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  const list = Array.isArray(cfg.salon_calls) ? cfg.salon_calls : [];
  const cutoff = Date.now() - 4 * 60 * 60 * 1000;
  return list
    .filter((c) => c && !c.resolved_at && new Date(c.created_at || 0).getTime() >= cutoff)
    .slice(0, 25);
}

function getTenantCoupons(tenant) {
  const cfg = tenant?.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  const list = Array.isArray(cfg.coupons) ? cfg.coupons : [];
  return list.filter((c) => c && c.code).slice(0, 40);
}

function evaluateCouponForOrder(tenant, rawCode, subtotal) {
  const code = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!code) return { valid: false, error: 'Ingresá un código de cupón.' };
  const coupons = getTenantCoupons(tenant);
  const c = coupons.find((x) => String(x.code || '').toUpperCase() === code);
  if (!c) return { valid: false, error: 'Cupón inexistente.' };
  if (c.active === false) return { valid: false, error: 'Este cupón ya no está activo.' };

  const validDays = Array.isArray(c.valid_days) ? c.valid_days.map(Number) : [];
  if (validDays.length > 0 && !validDays.includes(getArWeekdayNow())) {
    const names = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
    return {
      valid: false,
      error: `Este cupón aplica solo los días: ${validDays.map((d) => names[d] || '').filter(Boolean).join(', ')}.`,
    };
  }

  const maxUses = Number(c.max_uses || 0);
  const used = Number(c.used_count || 0);
  if (maxUses > 0 && used >= maxUses) {
    return { valid: false, error: 'Este cupón ya alcanzó el límite de usos.' };
  }

  const minAmt = Number(c.min_amount || 0);
  const sub = Number(subtotal || 0);
  if (minAmt > 0 && sub < minAmt) {
    return { valid: false, error: `Requiere un consumo mínimo de ${fmtMoney(minAmt)}.` };
  }

  const val = Number(c.value || 0);
  let discount = 0;
  if (c.discount_type === 'fixed') {
    discount = Math.min(sub, Math.max(0, Math.round(val)));
  } else {
    const pct = Math.min(80, Math.max(1, val));
    discount = Math.min(sub, Math.round((sub * pct) / 100));
  }
  const finalTotal = Math.max(0, sub - discount);
  return {
    valid: true,
    coupon: c,
    code,
    discount_amount: discount,
    final_total: finalTotal,
    label: c.discount_type === 'fixed' ? `${fmtMoney(val)} off` : `${val}% off`,
  };
}

function computeCashRegisterView(tenant, recentOrders) {
  const cfg = tenant?.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  const reg = cfg.cash_register && typeof cfg.cash_register === 'object' ? cfg.cash_register : {};
  const cur = reg.current_shift && typeof reg.current_shift === 'object' ? reg.current_shift : null;
  const history = Array.isArray(reg.history) ? reg.history.slice(0, 15) : [];

  if (!cur || !cur.opened_at) {
    return { is_open: false, current_shift: null, history };
  }

  const openedMs = new Date(cur.opened_at).getTime();
  let cashSales = 0;
  let transferSales = 0;
  let mpSales = 0;
  let cardSales = 0;
  let ordersCount = 0;

  for (const o of recentOrders || []) {
    if (o.order_status === 'cancelled' || o.order_status === 'fraud_review') continue;
    const ms = new Date(o.created_at || 0).getTime();
    if (!Number.isFinite(ms) || ms < openedMs) continue;
    const amt = Number(o.total_amount || 0);
    if (amt <= 0) continue;
    ordersCount++;
    const pm = String(o.payment_method || 'efectivo').toLowerCase();
    if (pm.includes('mercado')) mpSales += amt;
    else if (pm.includes('transf')) transferSales += amt;
    else if (pm.includes('tarj')) cardSales += amt;
    else cashSales += amt;
  }

  const movements = Array.isArray(cur.movements) ? cur.movements : [];
  const cashOut = movements.reduce((acc, m) => acc + (Number(m.amount) || 0), 0);
  const openingCash = Number(cur.opening_cash || 0);
  const expectedCash = Math.max(0, openingCash + cashSales - cashOut);
  const totalSales = cashSales + transferSales + mpSales + cardSales;

  return {
    is_open: true,
    current_shift: {
      ...cur,
      opening_cash: openingCash,
      cash_sales: cashSales,
      transfer_sales: transferSales,
      mp_sales: mpSales,
      card_sales: cardSales,
      total_sales: totalSales,
      cash_out: cashOut,
      expected_cash: expectedCash,
      orders_count: ordersCount,
      movements: movements.slice(-15),
    },
    history,
  };
}

function buildFrequentCustomers(orders90d) {
  const byKey = new Map();
  for (const o of orders90d || []) {
    if (o.order_status === 'cancelled' || o.order_status === 'fraud_review') continue;
    const phone = String(o.customer_phone || '').replace(/\D/g, '');
    const name = String(o.customer_name || '').trim();
    if (!phone && (!name || /^mesa\s*\d+$/i.test(name))) continue;
    const key = phone || `name:${name.toLowerCase()}`;
    const prev = byKey.get(key) || {
      name: name || 'Cliente',
      phone: phone || '',
      orders_count: 0,
      total_spent: 0,
      last_order_at: o.created_at,
    };
    prev.orders_count += 1;
    prev.total_spent += Number(o.total_amount || 0);
    if (name && !/^mesa\s*\d+$/i.test(name) && (prev.name === 'Cliente' || /^mesa\s*\d+$/i.test(prev.name))) {
      prev.name = name;
    }
    if (new Date(o.created_at || 0).getTime() > new Date(prev.last_order_at || 0).getTime()) {
      prev.last_order_at = o.created_at;
    }
    byKey.set(key, prev);
  }
  const nowMs = Date.now();
  return [...byKey.values()]
    .map((c) => ({
      ...c,
      days_inactive: Math.max(0, Math.floor((nowMs - new Date(c.last_order_at || nowMs).getTime()) / 86400000)),
    }))
    .sort((a, b) => b.orders_count - a.orders_count || b.total_spent - a.total_spent)
    .slice(0, 40);
}

export function getTableGuardrails(tenant) {
  const cfg = tenant?.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  const tg = cfg.table_guardrails && typeof cfg.table_guardrails === 'object' ? cfg.table_guardrails : {};
  return {
    enabled: tg.enabled !== false,
    table_count: Math.min(80, Math.max(1, Math.round(Number(tg.table_count) || 12))),
    require_pin: Boolean(tg.require_pin),
    daily_pin: String(tg.daily_pin || '2026').replace(/\D/g, '').slice(0, 6) || '2026',
    max_order_amount: Math.min(5000000, Math.max(10000, Math.round(Number(tg.max_order_amount) || 120000))),
    max_total_items: Math.min(40, Math.max(2, Math.round(Number(tg.max_total_items) || 8))),
    max_same_item_qty: Math.min(20, Math.max(1, Math.round(Number(tg.max_same_item_qty) || 4))),
    cooldown_minutes: Math.min(30, Math.max(0, Math.round(Number(tg.cooldown_minutes ?? 2)))),
    require_prepayment: Boolean(tg.require_prepayment),
    payment_url: String(tg.payment_url || cfg.deposit_payment_url || '').trim(),
    payment_alias: String(tg.payment_alias || '').trim().slice(0, 120),
    payment_holder: String(tg.payment_holder || '').trim().slice(0, 120),
    public_wa_number: String(tg.public_wa_number || cfg.virtual_queue?.public_wa_number || '').replace(/\D/g, '').slice(0, 30),
    alert_whatsapp: String(tg.alert_whatsapp || tenant?.owner_whatsapp || '').replace(/\D/g, ''),
  };
}

export async function computeTableToken(tenant, tableNumber, env) {
  const secret = String(env.ARM_PANEL_KEY || env.SUPABASE_SERVICE_ROLE_KEY || 'eskalapp-mesa').trim();
  const cleanMesa = String(tableNumber || '').trim().toUpperCase();
  const raw = `mesa:${tenant.id}:${tenant.slug}:${cleanMesa}:${secret}`;
  const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 24);
}

function getReviewUrl(tenant) {
  return String(
    tenant?.review_config?.google_review_url ||
    tenant?.agent_config?.review_config?.google_review_url ||
    tenant?.google_review_url ||
    ''
  ).trim();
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
      throw new Error('Falta ejecutar supabase/011_arm_table_qr_antifraud.sql en el SQL Editor de Supabase.');
    }
    throw new Error(`Supabase ${method} ${res.status}: ${text.slice(0, 260)}`);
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

async function sendOwnerWhatsAppAlert(env, tenant, toPhone, textBody) {
  const phoneNumberId = String(tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID || '').trim();
  const accessToken = String(tenant.wa_access_token || env.WA_ACCESS_TOKEN || '').trim();
  if (!phoneNumberId || !accessToken || !toPhone) return { ok: false, reason: 'missing_wa_config' };

  for (const candidate of buildArCandidates(toPhone)) {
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
            type: 'text',
            text: { body: textBody },
          }),
        },
        6000
      );
      const txt = await res.text();
      if (res.ok) return { ok: true, resolvedTo: candidate };
      if (!(res.status === 400 && txt.includes('131030'))) {
        return { ok: false, status: res.status, error: txt.slice(0, 180) };
      }
    } catch (err) {
      return { ok: false, error: err?.name === 'AbortError' ? 'timeout' : err?.message };
    }
  }
  return { ok: false, reason: 'all_candidates_failed' };
}

async function resolvePublicTableAccess(env, slug, mesa, token) {
  const cleanSlug = String(slug || '').trim();
  const cleanMesa = String(mesa || '').trim().slice(0, 20);
  const cleanToken = String(token || '').trim();
  if (!cleanSlug || !isValidSlug(cleanSlug) || !cleanMesa || !/^[a-z0-9_-]{1,20}$/i.test(cleanMesa) || !cleanToken) {
    return { ok: false, status: 400, error: 'Escaneá el código QR oficial de tu mesa.' };
  }

  const rows = (await sbReq(env, 'GET', `arm_tenants?slug=eq.${encodeURIComponent(cleanSlug)}&is_active=eq.true&limit=1`)) || [];
  const tenant = rows[0];
  if (!tenant) return { ok: false, status: 404, error: 'Local no encontrado.' };

  const expected = await computeTableToken(tenant, cleanMesa, env);
  if (!timingSafeEqualStr(cleanToken, expected)) {
    return { ok: false, status: 403, error: 'Código QR inválido o adulterado. Pedí asistencia al mozo.' };
  }

  const guardrails = getTableGuardrails(tenant);
  if (!guardrails.enabled) {
    return { ok: false, status: 403, error: 'Los pedidos por QR de mesa están pausados temporalmente en este local.' };
  }

  return { ok: true, tenant, mesa: cleanMesa, guardrails };
}

async function resolvePanelAuth(request, env) {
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
  if (!isTableMenuAllowed(tenant)) {
    return { ok: false, status: 403, error: `La Carta QR por Mesa no corresponde al rubro "${tenant.vertical || 'general'}".` };
  }
  return { ok: true, isAdmin, tenant };
}

function inferMenuCategory(item) {
  const metaCat = String(item?.metadata?.category || item?.metadata?.categoria || '').trim();
  if (metaCat) return metaCat;
  const txt = `${item?.title || ''} ${item?.description || ''}`.toLowerCase();
  if (/empanad|rabas|provolet|papas|bastones|entrada|picada|bruschet|tortilla/.test(txt)) return 'Entradas';
  if (/milanesa|suprema|bife|asado|parrill|vacio|bondiola|entraña|matambre|pollo|hamburg/.test(txt)) return 'Principales y Parrilla';
  if (/fideos|raviol|ñoqui|sorrentin|tallar|lasag|pasta|pizza/.test(txt)) return 'Pastas y Pizzas';
  if (/vino|malbec|cerveza|pinta|gaseosa|coca|agua|limonada|fernet|trago|aperol|gin|bebida/.test(txt)) return 'Bebidas y Vinos';
  if (/flan|budin|tiramis|helado|chocotorta|postre|brownie|panqueque|cafe/.test(txt)) return 'Postres y Café';
  return 'Carta';
}

async function fetchActiveMenuItems(env, tenantId) {
  const rows = (await sbReq(
    env,
    'GET',
    `arm_knowledge_items?select=id,external_sku_id,item_type,title,description,price,currency,stock_qty,metadata,media_urls&tenant_id=eq.${encodeURIComponent(tenantId)}&is_active=eq.true&order=title.asc&limit=180`
  )) || [];

  return rows
    .filter((r) => {
      const t = String(r.item_type || 'product').toLowerCase();
      if (t === 'policy' || t === 'faq') return false;
      const p = Number(r.price);
      if (!Number.isFinite(p) || p <= 0) return false;
      if (r.stock_qty !== null && r.stock_qty !== undefined && Number(r.stock_qty) <= 0) return false;
      return true;
    })
    .map((r) => {
      const urls = Array.isArray(r.media_urls)
        ? r.media_urls.map((u) => String(u || '').trim()).filter((u) => /^https?:\/\//i.test(u))
        : [];
      const videoUrl = urls.find((u) => /\.(?:mp4|webm|mov)(?:\?|$)/i.test(u)) || '';
      const model3dUrl = urls.find((u) => /\.(?:glb|gltf|usdz)(?:\?|$)/i.test(u)) || '';
      const imageUrl = urls.find((u) => u !== videoUrl && u !== model3dUrl) || '';
      return {
        id: r.id,
        sku: String(r.external_sku_id || r.id),
        title: String(r.title || '').trim(),
        description: String(r.description || '').trim(),
        price: Number(r.price),
        currency: String(r.currency || 'ARS').toUpperCase(),
        category: inferMenuCategory(r),
        image_url: imageUrl,
        video_url: videoUrl,
        model_3d_url: model3dUrl,
      };
    });
}

async function askMenuSommelier(env, tenant, menuItems, question) {
  const cleanQ = String(question || '').trim().slice(0, 320);
  if (!cleanQ) return 'Contame qué te gustaría comer o tomar y te recomiendo directo de nuestra carta.';
  if (!env.GEMINI_API_KEY) {
    const top = menuItems.slice(0, 3).map((m) => `${m.title} (${fmtMoney(m.price, m.currency)})`).join(', ');
    return top
      ? `Hoy te recomiendo probar: ${top}. Tocá "+" en el plato que quieras para sumarlo a tu pedido.`
      : 'Consultá nuestra carta arriba y tocá "+" en los platos que quieras pedir.';
  }

  const compactMenu = menuItems.slice(0, 60).map((m) => ({
    cat: m.category,
    plato: m.title,
    precio: fmtMoney(m.price, m.currency),
    desc: m.description.slice(0, 110),
  }));

  const prompt = `Atendés las consultas de la carta de "${tenant.name}" en Buenos Aires, Argentina.
Un cliente sentado en su mesa te pregunta: "${cleanQ}"

Carta disponible hoy (única fuente permitida):
${JSON.stringify(compactMenu)}

Reglas estrictas:
1. Recomendá únicamente platos o bebidas que figuren en la carta de arriba, con sus precios reales.
2. Nunca inventes platos, precios ni opciones sin TACC o alérgenos que no estén escritos; si pregunta por eso, decile que lo confirme con el mozo antes de pedir.
3. Hablá como un mozo real de Buenos Aires: cálido, directo y cotidiano. Evitá palabras acartonadas como "maridaje" o "degustar", no uses paréntesis aclaratorios repetitivos y respondé en 2 o 3 líneas cortas.`;

  const rawModel = String(env.ARM_LLM_MODEL || '').trim().replace(/^models\//i, '').trim();
  const candidates = [...new Set([
    rawModel && !rawModel.includes('/') ? rawModel : '',
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash-lite',
  ].filter(Boolean))];

  for (const model of candidates) {
    try {
      const genConfig = { temperature: 0.35 };
      if (/2\.5/.test(model)) genConfig.thinkingConfig = { thinkingBudget: 0 };
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'x-goog-api-key': env.GEMINI_API_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: genConfig,
          }),
        },
        8000
      );
      if (!res.ok) {
        if ([400, 404, 429, 503].includes(res.status)) continue;
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      const txt = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
      if (txt) return txt;
    } catch {
      continue;
    }
  }
  const top = menuItems.slice(0, 3).map((m) => `${m.title} (${fmtMoney(m.price, m.currency)})`).join(', ');
  return top
    ? `Algunas opciones muy pedidas hoy: ${top}.`
    : 'Explorá la carta y sumá tus platos con el botón "+".';
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const isPublic = url.searchParams.get('public') === '1';

    // 1) Vista pública del comensal (/arm-mesa)
    if (isPublic) {
      const access = await resolvePublicTableAccess(
        env,
        url.searchParams.get('slug'),
        url.searchParams.get('mesa'),
        url.searchParams.get('token')
      );
      if (!access.ok) return json({ ok: false, error: access.error }, access.status);

      const { tenant, mesa, guardrails } = access;
      const orderId = String(url.searchParams.get('order_id') || '').trim();

      // Polling liviano de estado de un pedido ya enviado (anti-IDOR: estrictamente atado a ESTA mesa)
      if (orderId) {
        if (!isValidUuid(orderId)) return json({ ok: false, error: 'ID de pedido inválido.' }, 400);
        const rows = (await sbReq(
          env,
          'GET',
          `arm_orders?select=id,order_number,order_status,payment_status,fraud_status,subtotal,discount_amount,total_amount,currency,items_summary,items,notes,created_at&id=eq.${encodeURIComponent(orderId)}&tenant_id=eq.${encodeURIComponent(tenant.id)}&fulfillment_type=eq.table&table_number=eq.${encodeURIComponent(mesa)}&limit=1`
        )) || [];
        const ord = rows[0];
        if (!ord) return json({ ok: false, error: 'Pedido no encontrado en esta mesa.' }, 404);
        return json({ ok: true, order: sanitizePublicTableOrder(ord) });
      }

      const menu = await fetchActiveMenuItems(env, tenant.id);
      const categories = [...new Set(menu.map((m) => m.category))];

      return json({
        ok: true,
        tenant: {
          name: tenant.name,
          slug: tenant.slug,
          vertical: tenant.vertical || 'gastronomia',
        },
        mesa,
        security: {
          require_pin: guardrails.require_pin,
          require_prepayment: guardrails.require_prepayment,
          mp_checkout_enabled: getMpSecrets(tenant).enabled,
          has_active_coupons: getTenantCoupons(tenant).some((c) => c.active !== false),
        },
        payment_url: guardrails.payment_url || '',
        payment_alias: guardrails.payment_alias || '',
        payment_holder: guardrails.payment_holder || '',
        public_wa_number: guardrails.public_wa_number || '',
        google_review_url: getReviewUrl(tenant),
        categories,
        menu,
      });
    }

    // 2) Vista autenticada del encargado en /arm-inbox -> Mesas QR
    const auth = await resolvePanelAuth(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const tenant = auth.tenant;
    const guardrails = getTableGuardrails(tenant);
    const todayStart = getTodayArStartIso();
    const since90dIso = new Date(Date.now() - 90 * 86400000).toISOString();

    const [ordersRaw, orders90dRaw] = await Promise.all([
      sbReq(
        env,
        'GET',
        `arm_orders?select=*&tenant_id=eq.${encodeURIComponent(tenant.id)}&created_at=gte.${encodeURIComponent(todayStart)}&order=created_at.desc&limit=120`
      ).catch(() => []),
      sbReq(
        env,
        'GET',
        `arm_orders?select=customer_name,customer_phone,total_amount,order_status,created_at&tenant_id=eq.${encodeURIComponent(tenant.id)}&created_at=gte.${encodeURIComponent(since90dIso)}&order=created_at.desc&limit=500`
      ).catch(() => []),
    ]);
    const orders = ordersRaw || [];
    const salonCalls = getActiveSalonCalls(tenant);
    const cashRegister = computeCashRegisterView(tenant, orders);
    const coupons = getTenantCoupons(tenant);
    const frequentCustomers = buildFrequentCustomers(orders90dRaw || []);

    const flaggedOrders = orders.filter((o) => o.order_status === 'fraud_review' || o.fraud_status === 'flagged');
    const pendingPaymentOrders = orders.filter((o) => o.order_status === 'pending_payment' && o.fraud_status !== 'flagged');
    const activeOrders = orders.filter((o) => !['cancelled', 'delivered', 'fraud_review'].includes(o.order_status) && o.fraud_status !== 'flagged');

    const origin = new URL(request.url).origin;
    const tableLinks = [];
    for (let i = 1; i <= guardrails.table_count; i++) {
      const tok = await computeTableToken(tenant, String(i), env);
      tableLinks.push({
        mesa: String(i),
        url: `${origin}/arm-mesa?slug=${encodeURIComponent(tenant.slug)}&mesa=${i}&token=${tok}`,
      });
    }

    return json({
      ok: true,
      tenant: {
        id: tenant.id,
        slug: tenant.slug,
        name: tenant.name,
        vertical: tenant.vertical || 'gastronomia',
      },
      guardrails,
      mp_checkout: getMpPublicStatus(tenant, origin),
      require_payment_before_kitchen: Boolean(tenant.agent_config?.require_payment_before_kitchen),
      stats: {
        flagged_count: flaggedOrders.length,
        pending_payment_count: pendingPaymentOrders.length,
        active_count: activeOrders.length,
        today_total: orders.length,
        salon_calls_count: salonCalls.length,
      },
      salon_calls: salonCalls,
      cash_register: cashRegister,
      coupons,
      frequent_customers: frequentCustomers,
      flagged_orders: flaggedOrders,
      pending_payment_orders: pendingPaymentOrders,
      orders,
      table_links: tableLinks,
    });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error en API de mesas' }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const { action } = body || {};
    if (!action) return json({ ok: false, error: 'Falta action' }, 400);

    // -----------------------------------------------------------------------
    // A) ACCIONES PÚBLICAS DEL COMENSAL (validadas por HMAC token de mesa)
    // -----------------------------------------------------------------------
    if (action === 'ask_sommelier') {
      const access = await resolvePublicTableAccess(env, body.slug, body.mesa, body.token);
      if (!access.ok) return json({ ok: false, error: access.error }, access.status);
      const menu = await fetchActiveMenuItems(env, access.tenant.id);
      const reply = await askMenuSommelier(env, access.tenant, menu, body.question);
      return json({ ok: true, reply });
    }

    if (action === 'submit_table_feedback') {
      const access = await resolvePublicTableAccess(env, body.slug, body.mesa, body.token);
      if (!access.ok) return json({ ok: false, error: access.error }, access.status);
      const { tenant, mesa, guardrails } = access;
      const rating = body.rating === 'good' ? 'good' : 'bad';
      const comment = String(body.comment || '').trim().slice(0, 400);

      if (rating === 'good') {
        return json({
          ok: true,
          google_review_url: getReviewUrl(tenant),
        });
      }

      // Alerta privada al encargado para resolver en la mesa antes de que se vayan
      if (guardrails.alert_whatsapp) {
        const msg = [
          `🟡 *FEEDBACK EN SALÓN — Mesa ${mesa}* (${tenant.name})`,
          comment ? `📝 Comentario: "${comment}"` : 'El comensal indicó que algo se puede mejorar.',
          'Acercate a la mesa para resolverlo antes de que se retiren.',
        ].join('\n');
        await sendOwnerWhatsAppAlert(env, tenant, guardrails.alert_whatsapp, msg).catch(() => {});
      }
      return json({ ok: true, notified: Boolean(guardrails.alert_whatsapp) });
    }

    if (action === 'place_order') {
      const access = await resolvePublicTableAccess(env, body.slug, body.mesa, body.token);
      if (!access.ok) return json({ ok: false, error: access.error }, access.status);

      const { tenant, mesa, guardrails } = access;

      // CANDADO 1: PIN diario de mesa con límite anti fuerza bruta y comparación en tiempo constante
      if (guardrails.require_pin) {
        const pinBucket = `pin:${tenant.id}:${mesa}:${getClientIp(request)}`;
        const rl = checkRateLimit(pinBucket, 8, 10 * 60 * 1000);
        if (!rl.allowed) {
          return json({
            ok: false,
            pin_error: true,
            error: `Demasiados intentos de PIN incorrectos. Probá de nuevo en ${Math.ceil(rl.retryAfterSec / 60)} min o avisale al mozo.`,
          }, 429);
        }
        const providedPin = String(body.pin || '').replace(/\D/g, '').trim();
        if (!providedPin || !timingSafeEqualStr(providedPin, guardrails.daily_pin)) {
          recordRateLimitHit(pinBucket, 10 * 60 * 1000);
          return json({
            ok: false,
            pin_error: true,
            error: 'El código PIN del día es incorrecto. Pedíselo al mozo o miralo en el pizarrón.',
          }, 403);
        }
        clearRateLimit(pinBucket);
      }

      // CANDADO 2: Recálculo 100% en servidor desde arm_knowledge_items
      const rawCart = Array.isArray(body.items) ? body.items : [];
      if (rawCart.length === 0) {
        return json({ ok: false, error: 'Agregá al menos un plato o bebida antes de enviar.' }, 400);
      }

      const menu = await fetchActiveMenuItems(env, tenant.id);
      const byId = new Map(menu.map((m) => [String(m.id), m]));
      const bySku = new Map(menu.map((m) => [String(m.sku).toLowerCase(), m]));

      const verifiedItems = [];
      let totalQty = 0;
      let maxSingleQty = 0;
      let subtotal = 0;
      let currency = 'ARS';

      for (const reqIt of rawCart.slice(0, 30)) {
        const qty = Math.round(Number(reqIt?.qty));
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const catalogItem = byId.get(String(reqIt.id || '')) || bySku.get(String(reqIt.sku || '').toLowerCase());
        if (!catalogItem) {
          return json({ ok: false, error: 'Uno de los productos elegidos ya no está disponible. Recargá la carta.' }, 400);
        }
        const safeQty = Math.min(99, qty);
        const lineTotal = Math.round(safeQty * catalogItem.price * 100) / 100;
        subtotal += lineTotal;
        totalQty += safeQty;
        if (safeQty > maxSingleQty) maxSingleQty = safeQty;
        currency = catalogItem.currency || currency;

        verifiedItems.push({
          sku: catalogItem.sku,
          name: catalogItem.title,
          qty: safeQty,
          unit_price: catalogItem.price,
          line_total: lineTotal,
          notes: String(reqIt.notes || '').trim().slice(0, 120),
        });
      }

      if (verifiedItems.length === 0 || totalQty <= 0) {
        return json({ ok: false, error: 'El pedido no contiene ítems válidos.' }, 400);
      }

      // CANDADO 3 y 4: Evaluación Antifraude 🔐 (excesos + velocidad anómala)
      const fraudReasons = [];

      if (subtotal > guardrails.max_order_amount) {
        fraudReasons.push(
          `Monto excede el tope seguro (${fmtMoney(subtotal, currency)} > ${fmtMoney(guardrails.max_order_amount, currency)})`
        );
      }
      if (totalQty > guardrails.max_total_items) {
        fraudReasons.push(`Cantidad total inusual (${totalQty} ítems > límite ${guardrails.max_total_items})`);
      }
      if (maxSingleQty > guardrails.max_same_item_qty) {
        const heavy = verifiedItems.find((i) => i.qty === maxSingleQty);
        fraudReasons.push(`Demasiadas unidades de un mismo ítem (${maxSingleQty}x ${heavy?.name || 'ítem'} > máx ${guardrails.max_same_item_qty})`);
      }

      // Anti-ráfaga: chequear si hubo otro pedido reciente en la misma mesa dentro del cooldown
      if (guardrails.cooldown_minutes > 0) {
        const sinceIso = new Date(Date.now() - guardrails.cooldown_minutes * 60000).toISOString();
        const recentSameTable = (await sbReq(
          env,
          'GET',
          `arm_orders?select=id,created_at&tenant_id=eq.${encodeURIComponent(tenant.id)}&table_number=eq.${encodeURIComponent(mesa)}&created_at=gte.${encodeURIComponent(sinceIso)}&order_status=neq.cancelled&limit=3`
        ).catch(() => [])) || [];

        if (recentSameTable.length >= 1) {
          fraudReasons.push(`Pedido repetido muy rápido en Mesa ${mesa} (menos de ${guardrails.cooldown_minutes} min desde el anterior)`);
        }
      }

      const isFlagged = fraudReasons.length > 0;
      const customerName = String(body.customer_name || `Mesa ${mesa}`).trim().slice(0, 80) || `Mesa ${mesa}`;
      const payRaw = String(body.payment_method || 'efectivo').toLowerCase();
      const paymentMethod = ['efectivo', 'mercadopago', 'transferencia', 'tarjeta'].includes(payRaw) ? payRaw : 'efectivo';
      const generalNotes = String(body.notes || '').trim().slice(0, 300);
      const itemsSummary = verifiedItems.map((i) => `${i.qty}x ${i.name}`).join(', ');
      const clientFp = String(body.client_fingerprint || request.headers.get('cf-connecting-ip') || '').slice(0, 80);

      const mpSecrets = getMpSecrets(tenant);
      const wantsMpCheckout = mpSecrets.enabled && (paymentMethod === 'mercadopago' || guardrails.require_prepayment);

      // CANDADO 5: Si está marcado como sospechoso/excesivo -> CUARENTENA ('fraud_review'), NO entra a cocina
      // Si eligió Mercado Pago Checkout Pro -> queda en 'pending_payment' hasta acreditación verificada por API de MP
      const orderStatus = isFlagged
        ? 'fraud_review'
        : ((guardrails.require_prepayment || wantsMpCheckout) ? 'pending_payment' : 'kitchen');
      const paymentStatus = (guardrails.require_prepayment || wantsMpCheckout) ? 'pending' : 'cash_on_delivery';
      const nowIso = new Date().toISOString();

      let appliedCoupon = null;
      let discountAmount = 0;
      let finalTotal = subtotal;
      const rawCoupon = String(body.coupon_code || '').trim();
      if (rawCoupon) {
        const evalC = evaluateCouponForOrder(tenant, rawCoupon, subtotal);
        if (!evalC.valid) {
          return json({ ok: false, error: evalC.error }, 400);
        }
        appliedCoupon = evalC;
        discountAmount = evalC.discount_amount;
        finalTotal = evalC.final_total;
      }

      const createdRows = await sbReq(env, 'POST', 'arm_orders', {
        tenant_id: tenant.id,
        customer_name: customerName,
        customer_phone: String(body.customer_phone || '').replace(/\D/g, '').slice(0, 30) || null,
        items: verifiedItems,
        items_summary: itemsSummary,
        subtotal,
        shipping_cost: 0,
        discount_amount: discountAmount,
        total_amount: finalTotal,
        currency,
        fulfillment_type: 'table',
        delivery_address: `Mesa ${mesa}`,
        table_number: mesa,
        payment_method: paymentMethod,
        payment_status: paymentStatus,
        order_status: orderStatus,
        fraud_status: isFlagged ? 'flagged' : 'clean',
        fraud_reasons: fraudReasons,
        client_fingerprint: clientFp || null,
        notes: [
          generalNotes ? `Nota mesa: ${generalNotes}` : '',
          appliedCoupon ? `Cupón ${appliedCoupon.code} (-${fmtMoney(discountAmount, currency)})` : '',
          `QR Mesa ${mesa}`,
        ].filter(Boolean).join(' · '),
        updated_at: nowIso,
      });

      if (appliedCoupon) {
        const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
        const nextCoupons = getTenantCoupons(tenant).map((c) =>
          String(c.code || '').toUpperCase() === appliedCoupon.code
            ? { ...c, used_count: (Number(c.used_count) || 0) + 1 }
            : c
        );
        await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
          agent_config: { ...prevCfg, coupons: nextCoupons },
          updated_at: nowIso,
        }).catch(() => {});
      }

      const order = Array.isArray(createdRows) ? createdRows[0] : createdRows;

      // Disparar alerta inmediata por WhatsApp al local si hubo sospecha/exceso 🔐
      if (isFlagged && guardrails.alert_whatsapp) {
        const origin = new URL(request.url).origin;
        const alertLines = [
          `🔐 *ALERTA ANTIFRAUDE — MESA ${mesa}* (${tenant.name})`,
          `🧾 *Pedido #${order?.order_number || ''}* · Total: *${fmtMoney(subtotal, currency)}*`,
          `🍽️ *Detalle:* ${itemsSummary.slice(0, 260)}`,
          `⚠️ *Motivo:* ${fraudReasons.join(' | ')}`,
          `⛔ *Estado:* RETENIDO (NO entró a cocina). Verificá Mesa ${mesa} y aprobá o rechazá en ${origin}/arm-inbox`,
        ];
        await sendOwnerWhatsAppAlert(env, tenant, guardrails.alert_whatsapp, alertLines.join('\n')).catch(() => {});
      }

      let mpCheckoutUrl = '';
      let mpPreferenceError = '';
      if (wantsMpCheckout && order?.id) {
        const origin = new URL(request.url).origin;
        const backBaseUrl = `${origin}/arm-mesa?slug=${encodeURIComponent(tenant.slug)}&mesa=${encodeURIComponent(mesa)}&token=${encodeURIComponent(body.token)}`;
        const webhookUrl = `${origin}/api/arm/mp-webhook?tenant=${encodeURIComponent(tenant.slug)}`;
        const mpItemsToSend = discountAmount > 0
          ? [{ sku: `MESA-${mesa}`, name: `Mesa ${mesa} · Pedido #${order.order_number || ''} (desc. ${appliedCoupon?.code || ''})`, qty: 1, unit_price: finalTotal }]
          : verifiedItems;
        const pref = await createMpPreference(mpSecrets.access_token, {
          tenant,
          order: { ...order, total_amount: finalTotal },
          items: mpItemsToSend,
          mesa,
          backBaseUrl,
          webhookUrl,
        });
        if (pref.ok && pref.checkout_url) {
          mpCheckoutUrl = pref.checkout_url;
        } else {
          mpPreferenceError = pref.error || 'No se pudo generar el pago de Mercado Pago';
          console.error('Error creando preferencia MP:', mpPreferenceError);
        }
      }

      return json({
        ok: true,
        order: {
          ...sanitizePublicTableOrder({
            ...(order || {}),
            order_status: orderStatus,
            payment_status: paymentStatus,
            subtotal,
            discount_amount: discountAmount,
            total_amount: finalTotal,
            currency,
            items_summary: itemsSummary,
            items: verifiedItems,
          }),
          fraud_flagged: isFlagged,
        },
        mp_checkout_url: mpCheckoutUrl,
        mp_error: mpPreferenceError || null,
        payment_url: guardrails.payment_url || '',
        payment_alias: guardrails.payment_alias || '',
        payment_holder: guardrails.payment_holder || '',
        public_wa_number: guardrails.public_wa_number || '',
        google_review_url: getReviewUrl(tenant),
        message: isFlagged && !mpCheckoutUrl
          ? `Recibimos tu pedido #${order?.order_number || ''} en Mesa ${mesa}. Por el volumen o monto, el encargado lo confirmará en un instante antes de pasarlo a cocina.`
          : (mpCheckoutUrl
              ? `Pedido #${order?.order_number || ''} listo para pagar. Tocá el botón de Mercado Pago y apenas se acredite entra directo a cocina.`
              : (guardrails.require_prepayment
                  ? `Pedido #${order?.order_number || ''} registrado para Mesa ${mesa}. Aboná para enviarlo directo a cocina.`
                  : `¡Listo! Tu pedido #${order?.order_number || ''} ya entró directo a cocina para Mesa ${mesa}.`)),
      });
    }

    if (action === 'verify_mp_payment') {
      const access = await resolvePublicTableAccess(env, body.slug, body.mesa, body.token);
      if (!access.ok) return json({ ok: false, error: access.error }, access.status);

      const { tenant, mesa } = access;
      const orderId = String(body.order_id || '').trim();
      const paymentId = String(body.payment_id || '').replace(/\D/g, '').trim();
      if (!isValidUuid(orderId)) return json({ ok: false, error: 'ID de pedido inválido.' }, 400);

      // Seguridad v49 (anti-IDOR): exigir que el pedido pertenezca a ESTA mesa y jamás devolver campos privados (select=*)
      const rows = (await sbReq(
        env,
        'GET',
        `arm_orders?select=*&id=eq.${encodeURIComponent(orderId)}&tenant_id=eq.${encodeURIComponent(tenant.id)}&fulfillment_type=eq.table&table_number=eq.${encodeURIComponent(mesa)}&limit=1`
      )) || [];
      const order = rows[0];
      if (!order) return json({ ok: false, error: 'Pedido no encontrado en esta mesa.' }, 404);

      if (order.payment_status === 'paid') {
        return json({ ok: true, approved: true, already_paid: true, order: sanitizePublicTableOrder(order) });
      }

      const secrets = getMpSecrets(tenant);
      if (!secrets.enabled || !secrets.access_token || !paymentId) {
        return json({ ok: true, approved: false, order: sanitizePublicTableOrder(order) });
      }

      const mpRes = await fetchMpPayment(secrets.access_token, paymentId);
      if (!mpRes.ok || !mpRes.payment) {
        return json({ ok: true, approved: false, order: sanitizePublicTableOrder(order), note: mpRes.error || '' });
      }

      const applied = await applyVerifiedMpPayment(env, tenant, order, mpRes.payment);
      if (!applied.ok) {
        return json({ ok: false, error: applied.error || 'Pago no válido' }, 400);
      }

      return json({
        ok: true,
        approved: Boolean(applied.approved),
        mp_status: mpRes.payment.status,
        order: sanitizePublicTableOrder(applied.order || order),
      });
    }

    if (action === 'call_waiter' || action === 'request_bill') {
      const access = await resolvePublicTableAccess(env, body.slug, body.mesa, body.token);
      if (!access.ok) return json({ ok: false, error: access.error }, access.status);

      const { tenant, mesa, guardrails } = access;
      const rlKey = `salon:${tenant.id}:${mesa}:${action}`;
      const rl = checkRateLimit(rlKey, 2, 60 * 1000);
      if (!rl.allowed) {
        return json({ ok: true, already_sent: true, message: 'Ya enviamos tu aviso al salón, enseguida se acercan a tu mesa.' });
      }
      recordRateLimitHit(rlKey, 60 * 1000);

      const isBill = action === 'request_bill';
      const reason = isBill
        ? `Pide la cuenta · ${String(body.payment_method || 'en mesa').slice(0, 40)}`
        : String(body.reason || 'Asistencia en mesa').trim().slice(0, 120);
      const nowIso = new Date().toISOString();
      const callId = `sc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const existingCalls = getActiveSalonCalls(tenant);
      const newCall = {
        id: callId,
        mesa: String(mesa),
        type: isBill ? 'bill' : 'waiter',
        reason,
        payment_method: isBill ? String(body.payment_method || 'efectivo').slice(0, 30) : '',
        created_at: nowIso,
        resolved_at: null,
      };
      const nextCalls = [newCall, ...existingCalls].slice(0, 25);

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: { ...prevCfg, salon_calls: nextCalls },
        updated_at: nowIso,
      });

      if (guardrails.alert_whatsapp) {
        const icon = isBill ? '🧾' : '🔔';
        const txt = `${icon} *SALÓN — MESA ${mesa}* (${tenant.name})\n${reason}`;
        await sendOwnerWhatsAppAlert(env, tenant, guardrails.alert_whatsapp, txt).catch(() => {});
      }

      return json({
        ok: true,
        call: newCall,
        message: isBill
          ? `¡Listo! Ya avisamos que Mesa ${mesa} pide la cuenta (${body.payment_method || 'en mesa'}).`
          : `¡Listo! Ya avisamos al mozo en Mesa ${mesa}. Enseguida se acercan.`,
      });
    }

    if (action === 'validate_coupon') {
      const access = await resolvePublicTableAccess(env, body.slug, body.mesa, body.token);
      if (!access.ok) return json({ ok: false, error: access.error }, access.status);
      const evalC = evaluateCouponForOrder(access.tenant, body.code, Number(body.subtotal || 0));
      if (!evalC.valid) return json({ ok: false, error: evalC.error }, 400);
      return json({
        ok: true,
        code: evalC.code,
        label: evalC.label,
        discount_amount: evalC.discount_amount,
        final_total: evalC.final_total,
      });
    }

    // -----------------------------------------------------------------------
    // B) ACCIONES AUTENTICADAS DEL PANEL (/arm-inbox -> Mesas QR)
    // -----------------------------------------------------------------------
    const auth = await resolvePanelAuth(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const tenant = auth.tenant;
    const guardrails = getTableGuardrails(tenant);
    const nowIso = new Date().toISOString();

    if (action === 'approve_fraud_order') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de pedido inválido.' }, 400);
      const nextStatus = guardrails.require_prepayment ? 'pending_payment' : 'kitchen';
      const updated = await sbReq(
        env,
        'PATCH',
        `arm_orders?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`,
        {
          order_status: nextStatus,
          fraud_status: 'approved',
          approved_by: String(body.operator_name || 'Encargado').trim().slice(0, 60),
          approved_at: nowIso,
          updated_at: nowIso,
        }
      );
      return json({ ok: true, order: updated?.[0] || null });
    }

    if (action === 'reject_fraud_order') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de pedido inválido.' }, 400);
      const updated = await sbReq(
        env,
        'PATCH',
        `arm_orders?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`,
        {
          order_status: 'cancelled',
          fraud_status: 'rejected',
          approved_by: String(body.operator_name || 'Encargado').trim().slice(0, 60),
          approved_at: nowIso,
          updated_at: nowIso,
        }
      );
      return json({ ok: true, order: updated?.[0] || null });
    }

    if (action === 'validate_payment_to_kitchen') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de pedido inválido.' }, 400);
      const updated = await sbReq(
        env,
        'PATCH',
        `arm_orders?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`,
        {
          order_status: 'kitchen',
          payment_status: 'paid',
          updated_at: nowIso,
        }
      );
      return json({ ok: true, order: updated?.[0] || null });
    }

    if (action === 'discard_order') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de pedido inválido.' }, 400);
      const updated = await sbReq(
        env,
        'PATCH',
        `arm_orders?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`,
        {
          order_status: 'cancelled',
          updated_at: nowIso,
        }
      );
      return json({ ok: true, order: updated?.[0] || null });
    }

    if (action === 'delete_order') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de pedido inválido.' }, 400);
      await sbReq(
        env,
        'DELETE',
        `arm_orders?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`
      );
      return json({ ok: true });
    }

    if (action === 'update_table_order_status') {
      const id = String(body.id || '').trim();
      const status = String(body.status || '').trim();
      if (!isValidUuid(id) || !['pending_payment', 'kitchen', 'ready', 'delivered', 'cancelled'].includes(status)) {
        return json({ ok: false, error: 'Parámetros inválidos.' }, 400);
      }
      const updated = await sbReq(
        env,
        'PATCH',
        `arm_orders?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`,
        { order_status: status, updated_at: nowIso }
      );
      return json({ ok: true, order: updated?.[0] || null });
    }

    if (action === 'save_table_config') {
      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const nextGuardrails = {
        enabled: body.enabled !== false,
        table_count: Math.min(80, Math.max(1, Math.round(Number(body.table_count) || 12))),
        require_pin: Boolean(body.require_pin),
        daily_pin: String(body.daily_pin || '2026').replace(/\D/g, '').slice(0, 6) || '2026',
        max_order_amount: Math.min(5000000, Math.max(10000, Math.round(Number(body.max_order_amount) || 120000))),
        max_total_items: Math.min(40, Math.max(2, Math.round(Number(body.max_total_items) || 8))),
        max_same_item_qty: Math.min(20, Math.max(1, Math.round(Number(body.max_same_item_qty) || 4))),
        cooldown_minutes: Math.min(30, Math.max(0, Math.round(Number(body.cooldown_minutes ?? 2)))),
        require_prepayment: Boolean(body.require_prepayment),
        payment_url: String(body.payment_url || '').trim().slice(0, 300),
        payment_alias: String(body.payment_alias || '').trim().slice(0, 120),
        payment_holder: String(body.payment_holder || '').trim().slice(0, 120),
        public_wa_number: String(body.public_wa_number || '').replace(/\D/g, '').slice(0, 30),
        alert_whatsapp: String(body.alert_whatsapp || '').replace(/\D/g, '').slice(0, 30),
      };

      const nextCfg = {
        ...prevCfg,
        table_guardrails: nextGuardrails,
        ...(body.require_payment_before_kitchen !== undefined
          ? { require_payment_before_kitchen: Boolean(body.require_payment_before_kitchen) }
          : {}),
      };

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: nextCfg,
        updated_at: nowIso,
      });

      return json({ ok: true, guardrails: nextGuardrails });
    }

    if (action === 'save_mp_config') {
      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const prevMp = prevCfg.mp_checkout && typeof prevCfg.mp_checkout === 'object' ? prevCfg.mp_checkout : {};

      const newTok = String(body.access_token || '').trim();
      const newSec = String(body.webhook_secret || '').trim();
      const clearTok = Boolean(body.clear_token);
      const clearSec = Boolean(body.clear_secret);

      const finalTok = clearTok ? '' : (newTok || String(prevMp.access_token || '').trim());
      const finalSec = clearSec ? '' : (newSec || String(prevMp.webhook_secret || '').trim());
      const enabled = Boolean(body.enabled) && Boolean(finalTok);

      const nextCfg = {
        ...prevCfg,
        mp_checkout: {
          enabled,
          access_token: finalTok,
          webhook_secret: finalSec,
          updated_at: nowIso,
        },
      };

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: nextCfg,
        updated_at: nowIso,
      });

      const origin = new URL(request.url).origin;
      return json({
        ok: true,
        mp_checkout: getMpPublicStatus({ ...tenant, agent_config: nextCfg }, origin),
      });
    }

    if (action === 'test_mp_connection') {
      const secrets = getMpSecrets(tenant);
      const tokToTest = String(body.access_token || '').trim() || secrets.access_token;
      const result = await testMpAccessToken(tokToTest);
      return json(result, result.ok ? 200 : 200);
    }

    if (action === 'resolve_salon_call') {
      const callId = String(body.call_id || '').trim();
      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const list = Array.isArray(prevCfg.salon_calls) ? prevCfg.salon_calls : [];
      const nextCalls = list.map((c) => (c && c.id === callId ? { ...c, resolved_at: nowIso } : c));
      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: { ...prevCfg, salon_calls: nextCalls },
        updated_at: nowIso,
      });
      return json({ ok: true });
    }

    if (action === 'open_cash_shift') {
      const shiftName = String(body.shift_name || 'Turno Noche').trim().slice(0, 60);
      const openingCash = Math.max(0, Math.round(Number(body.opening_cash || 0)));
      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const prevReg = prevCfg.cash_register && typeof prevCfg.cash_register === 'object' ? prevCfg.cash_register : {};
      const nextReg = {
        ...prevReg,
        current_shift: {
          id: `sh_${Date.now().toString(36)}`,
          name: shiftName,
          opened_at: nowIso,
          opened_by: String(body.operator_name || 'Encargado').trim().slice(0, 60),
          opening_cash: openingCash,
          movements: [],
        },
      };
      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: { ...prevCfg, cash_register: nextReg },
        updated_at: nowIso,
      });
      return json({ ok: true, cash_register: computeCashRegisterView({ ...tenant, agent_config: { ...prevCfg, cash_register: nextReg } }, []) });
    }

    if (action === 'add_cash_movement') {
      const amount = Math.max(1, Math.round(Number(body.amount || 0)));
      const reason = String(body.reason || 'Retiro / gasto de caja').trim().slice(0, 100);
      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const prevReg = prevCfg.cash_register && typeof prevCfg.cash_register === 'object' ? prevCfg.cash_register : {};
      if (!prevReg.current_shift?.opened_at) return json({ ok: false, error: 'Abrí primero un turno de caja.' }, 400);
      const cur = prevReg.current_shift;
      const nextMovs = [...(Array.isArray(cur.movements) ? cur.movements : []), { amount, reason, at: nowIso }].slice(-30);
      const nextReg = { ...prevReg, current_shift: { ...cur, movements: nextMovs } };
      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: { ...prevCfg, cash_register: nextReg },
        updated_at: nowIso,
      });
      return json({ ok: true });
    }

    if (action === 'close_cash_shift') {
      const countedCash = Math.max(0, Math.round(Number(body.counted_cash || 0)));
      const closeNotes = String(body.notes || '').trim().slice(0, 200);
      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const prevReg = prevCfg.cash_register && typeof prevCfg.cash_register === 'object' ? prevCfg.cash_register : {};
      if (!prevReg.current_shift?.opened_at) return json({ ok: false, error: 'No hay turno abierto para cerrar.' }, 400);

      const sinceShift = prevReg.current_shift.opened_at;
      const shiftOrders = (await sbReq(
        env,
        'GET',
        `arm_orders?select=total_amount,payment_method,order_status,created_at&tenant_id=eq.${encodeURIComponent(tenant.id)}&created_at=gte.${encodeURIComponent(sinceShift)}&limit=400`
      ).catch(() => [])) || [];

      const calc = computeCashRegisterView(tenant, shiftOrders);
      const cur = calc.current_shift;
      const diff = countedCash - cur.expected_cash;
      const closedRecord = {
        id: cur.id,
        name: cur.name,
        opened_at: cur.opened_at,
        closed_at: nowIso,
        closed_by: String(body.operator_name || 'Encargado').trim().slice(0, 60),
        opening_cash: cur.opening_cash,
        cash_sales: cur.cash_sales,
        transfer_sales: cur.transfer_sales,
        mp_sales: cur.mp_sales,
        card_sales: cur.card_sales,
        total_sales: cur.total_sales,
        cash_out: cur.cash_out,
        expected_cash: cur.expected_cash,
        counted_cash: countedCash,
        difference: diff,
        orders_count: cur.orders_count,
        notes: closeNotes,
      };

      const nextHistory = [closedRecord, ...(Array.isArray(prevReg.history) ? prevReg.history : [])].slice(0, 30);
      const nextReg = { current_shift: null, history: nextHistory };

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: { ...prevCfg, cash_register: nextReg },
        updated_at: nowIso,
      });
      return json({ ok: true, closed_shift: closedRecord });
    }

    if (action === 'save_coupon') {
      const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20);
      if (code.length < 3) return json({ ok: false, error: 'El código debe tener al menos 3 letras o números (ej: MARTES15).' }, 400);
      const discountType = body.discount_type === 'fixed' ? 'fixed' : 'percent';
      const val = discountType === 'fixed'
        ? Math.min(500000, Math.max(100, Math.round(Number(body.value) || 0)))
        : Math.min(80, Math.max(1, Math.round(Number(body.value) || 10)));
      const minAmount = Math.max(0, Math.round(Number(body.min_amount || 0)));
      const maxUses = Math.max(0, Math.round(Number(body.max_uses || 0)));
      const validDays = Array.isArray(body.valid_days)
        ? body.valid_days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        : [];

      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const list = getTenantCoupons(tenant);
      const existing = list.find((c) => String(c.code || '').toUpperCase() === code);
      const nextItem = {
        code,
        discount_type: discountType,
        value: val,
        min_amount: minAmount,
        max_uses: maxUses,
        valid_days: validDays,
        active: body.active !== false,
        used_count: Number(existing?.used_count || 0),
        updated_at: nowIso,
      };
      const nextList = existing
        ? list.map((c) => (String(c.code || '').toUpperCase() === code ? nextItem : c))
        : [nextItem, ...list].slice(0, 40);

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: { ...prevCfg, coupons: nextList },
        updated_at: nowIso,
      });
      return json({ ok: true, coupons: nextList });
    }

    if (action === 'toggle_coupon' || action === 'delete_coupon') {
      const code = String(body.code || '').trim().toUpperCase();
      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const list = getTenantCoupons(tenant);
      const nextList = action === 'delete_coupon'
        ? list.filter((c) => String(c.code || '').toUpperCase() !== code)
        : list.map((c) => (String(c.code || '').toUpperCase() === code ? { ...c, active: c.active === false } : c));
      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: { ...prevCfg, coupons: nextList },
        updated_at: nowIso,
      });
      return json({ ok: true, coupons: nextList });
    }

    if (action === 'send_coupon_wa') {
      const toPhone = String(body.customer_phone || '').replace(/\D/g, '');
      const custName = String(body.customer_name || '').trim().split(/\s+/)[0] || '';
      const code = String(body.coupon_code || '').trim().toUpperCase();
      if (!toPhone || !code) return json({ ok: false, error: 'Falta teléfono o código de cupón.' }, 400);
      const coupon = getTenantCoupons(tenant).find((c) => String(c.code || '').toUpperCase() === code);
      if (!coupon) return json({ ok: false, error: 'Cupón no encontrado.' }, 404);
      const benefit = coupon.discount_type === 'fixed' ? `${fmtMoney(coupon.value)} de descuento` : `${coupon.value}% de descuento`;
      const msg = `¡Hola${custName ? ` ${custName}` : ''}! Te extrañamos por *${tenant.name}* 🍽️ Te regalamos el cupón *${coupon.code}* con *${benefit}* para usar desde la carta en tu mesa o en tu próximo pedido por acá.${coupon.min_amount > 0 ? ` Aplica en pedidos desde ${fmtMoney(coupon.min_amount)}.` : ''}`;
      await sendOwnerWhatsAppAlert(env, tenant, toPhone, msg);
      return json({ ok: true });
    }

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error en API de mesas' }, 500);
  }
}
