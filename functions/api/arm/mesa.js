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
          `arm_orders?select=id,order_number,order_status,payment_status,fraud_status,total_amount,currency,items_summary,created_at&id=eq.${encodeURIComponent(orderId)}&tenant_id=eq.${encodeURIComponent(tenant.id)}&fulfillment_type=eq.table&table_number=eq.${encodeURIComponent(mesa)}&limit=1`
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

    const orders = (await sbReq(
      env,
      'GET',
      `arm_orders?select=*&tenant_id=eq.${encodeURIComponent(tenant.id)}&created_at=gte.${encodeURIComponent(todayStart)}&order=created_at.desc&limit=120`
    )) || [];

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
      },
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

      const createdRows = await sbReq(env, 'POST', 'arm_orders', {
        tenant_id: tenant.id,
        customer_name: customerName,
        customer_phone: String(body.customer_phone || '').replace(/\D/g, '').slice(0, 30) || null,
        items: verifiedItems,
        items_summary: itemsSummary,
        subtotal,
        shipping_cost: 0,
        discount_amount: 0,
        total_amount: subtotal,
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
        notes: [generalNotes ? `Nota mesa: ${generalNotes}` : '', `QR Mesa ${mesa}`].filter(Boolean).join(' · '),
        updated_at: nowIso,
      });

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
        const pref = await createMpPreference(mpSecrets.access_token, {
          tenant,
          order,
          items: verifiedItems,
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
          id: order?.id,
          order_number: order?.order_number,
          order_status: orderStatus,
          payment_status: paymentStatus,
          fraud_flagged: isFlagged,
          total_amount: subtotal,
          currency,
          items_summary: itemsSummary,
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

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error en API de mesas' }, 500);
  }
}
