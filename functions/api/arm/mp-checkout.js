import { timingSafeEqualStr } from './security.js';
// Módulo Opcional Mercado Pago Checkout Pro + Verificación de Pagos (v43)
// Aislado exclusivamente para rubros gastronómicos (Mesas QR / Bares / Bodegones / Restaurantes).
// Cada negocio usa su propio Access Token (APP_USR-...) en agent_config.mp_checkout;
// las credenciales NUNCA se devuelven en texto plano al navegador.

const MP_API_BASE = 'https://api.mercadopago.com';
const GRAPH_API_VERSION = 'v22.0';

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function maskToken(tok) {
  const s = String(tok || '').trim();
  if (!s) return '';
  if (s.length <= 12) return '••••' + s.slice(-4);
  return `${s.slice(0, 8)}••••${s.slice(-4)}`;
}

export function getMpSecrets(tenant) {
  const raw = tenant?.agent_config?.mp_checkout;
  const mp = raw && typeof raw === 'object' ? raw : {};
  const accessToken = String(mp.access_token || '').trim();
  const webhookSecret = String(mp.webhook_secret || '').trim();
  return {
    enabled: Boolean(mp.enabled && accessToken),
    raw_enabled: Boolean(mp.enabled),
    access_token: accessToken,
    webhook_secret: webhookSecret,
    is_sandbox: /^TEST-/i.test(accessToken),
  };
}

export function getMpPublicStatus(tenant, origin = '') {
  const s = getMpSecrets(tenant);
  const webhookUrl = origin && tenant?.slug
    ? `${origin}/api/arm/mp-webhook?tenant=${encodeURIComponent(tenant.slug)}`
    : '';
  return {
    enabled: s.raw_enabled,
    active: s.enabled,
    has_access_token: Boolean(s.access_token),
    access_token_masked: maskToken(s.access_token),
    has_webhook_secret: Boolean(s.webhook_secret),
    is_sandbox: s.is_sandbox,
    webhook_url: webhookUrl,
  };
}

export async function testMpAccessToken(accessToken) {
  const tok = String(accessToken || '').trim();
  if (!tok) return { ok: false, error: 'Ingresá un Access Token de Mercado Pago (APP_USR-... o TEST-...).' };

  try {
    const res = await fetchWithTimeout(`${MP_API_BASE}/users/me`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tok}` },
    }, 7000);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: `Mercado Pago rechazó el token (HTTP ${res.status}): ${data?.message || 'verificá que sea el Access Token de producción o prueba.'}`,
      };
    }
    return {
      ok: true,
      user_id: data.id || null,
      nickname: data.nickname || '',
      email: data.email || '',
      site_id: data.site_id || 'MLA',
      is_sandbox: /^TEST-/i.test(tok),
    };
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'Timeout consultando Mercado Pago.' : err.message };
  }
}

export async function createMpPreference(accessToken, {
  tenant,
  order,
  items = [],
  mesa = '',
  backBaseUrl,
  webhookUrl,
}) {
  const tok = String(accessToken || '').trim();
  if (!tok) return { ok: false, error: 'missing_mp_token' };

  const isSandbox = /^TEST-/i.test(tok);
  const safeCurrency = String(order.currency || 'ARS').toUpperCase() === 'USD' ? 'USD' : 'ARS';

  const mpItems = (Array.isArray(items) && items.length > 0)
    ? items.map((it) => ({
        id: String(it.sku || it.name || 'ITEM').slice(0, 60),
        title: String(it.name || 'Consumo').slice(0, 200),
        quantity: Math.max(1, Math.round(Number(it.qty) || 1)),
        unit_price: Math.round(Number(it.unit_price || 0) * 100) / 100,
        currency_id: safeCurrency,
      }))
    : [{
        id: `ORD-${order.order_number || order.id}`,
        title: `Pedido #${order.order_number || ''} · ${tenant.name || 'Local'}`,
        quantity: 1,
        unit_price: Math.round(Number(order.total_amount || 0) * 100) / 100,
        currency_id: safeCurrency,
      }];

  const sep = backBaseUrl.includes('?') ? '&' : '?';
  const successUrl = `${backBaseUrl}${sep}order_id=${encodeURIComponent(order.id)}&mp_status=approved`;
  const pendingUrl = `${backBaseUrl}${sep}order_id=${encodeURIComponent(order.id)}&mp_status=pending`;
  const failureUrl = `${backBaseUrl}${sep}order_id=${encodeURIComponent(order.id)}&mp_status=failure`;

  const descriptor = String(tenant.name || 'ESKALAPP')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 ]+/g, '')
    .trim()
    .slice(0, 16) || 'CONSUMO';

  const payload = {
    items: mpItems,
    external_reference: `${tenant.slug}|${order.id}`,
    statement_descriptor: descriptor,
    notification_url: webhookUrl,
    back_urls: {
      success: successUrl,
      pending: pendingUrl,
      failure: failureUrl,
    },
    auto_return: 'approved',
    metadata: {
      tenant_slug: tenant.slug,
      order_id: order.id,
      order_number: order.order_number || null,
      mesa: String(mesa || ''),
    },
  };

  try {
    const res = await fetchWithTimeout(`${MP_API_BASE}/checkout/preferences`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tok}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }, 8000);

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: data?.message || `Mercado Pago HTTP ${res.status}`,
      };
    }

    const checkoutUrl = isSandbox
      ? (data.sandbox_init_point || data.init_point || '')
      : (data.init_point || data.sandbox_init_point || '');

    return {
      ok: Boolean(checkoutUrl),
      preference_id: data.id || null,
      checkout_url: checkoutUrl,
      is_sandbox: isSandbox,
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'Timeout creando pago en Mercado Pago' : err.message,
    };
  }
}

export async function fetchMpPayment(accessToken, paymentId) {
  const tok = String(accessToken || '').trim();
  const pid = String(paymentId || '').replace(/[^\d]/g, '').trim();
  if (!tok || !pid) return { ok: false, error: 'Falta access_token o payment_id.' };

  try {
    const res = await fetchWithTimeout(`${MP_API_BASE}/v1/payments/${encodeURIComponent(pid)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tok}` },
    }, 7500);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status, error: data?.message || `MP HTTP ${res.status}` };
    }
    return { ok: true, payment: data };
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'Timeout consultando pago en MP' : err.message };
  }
}

export async function verifyMpWebhookSignature(request, webhookSecret, dataId) {
  const secret = String(webhookSecret || '').trim();
  if (!secret) return { ok: true, skipped: true };

  const xSignature = String(request.headers.get('x-signature') || '').trim();
  const xRequestId = String(request.headers.get('x-request-id') || '').trim();
  if (!xSignature) return { ok: false, error: 'Falta header x-signature' };

  const parts = {};
  for (const seg of xSignature.split(',')) {
    const [k, v] = seg.split('=').map((x) => String(x || '').trim());
    if (k && v) parts[k] = v;
  }

  if (!parts.ts || !parts.v1) return { ok: false, error: 'Formato x-signature inválido' };

  const manifestParts = [];
  if (dataId) manifestParts.push(`id:${String(dataId).toLowerCase()}`);
  if (xRequestId) manifestParts.push(`request-id:${xRequestId}`);
  manifestParts.push(`ts:${parts.ts}`);
  const manifest = `${manifestParts.join(';')};`;

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(manifest));
    const expectedHex = Array.from(new Uint8Array(sigBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    return { ok: timingSafeEqualStr(expectedHex, parts.v1.toLowerCase()) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function sbPatch(env, path, body) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  const res = await fetchWithTimeout(`${baseUrl}/rest/v1/${path}`, {
    method: 'PATCH',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify(body),
  }, 6500);
  const txt = await res.text();
  if (!res.ok) throw new Error(`Supabase PATCH ${res.status}: ${txt.slice(0, 200)}`);
  return txt ? JSON.parse(txt) : [];
}

async function sendWaPaidConfirmation(env, tenant, toPhone, textBody) {
  const phoneNumberId = String(tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID || '').trim();
  const accessToken = String(tenant.wa_access_token || env.WA_ACCESS_TOKEN || '').trim();
  const clean = String(toPhone || '').replace(/\D/g, '');
  if (!phoneNumberId || !accessToken || !clean) return;

  const candidates = [clean];
  if (clean.startsWith('549')) candidates.push('54' + clean.slice(3));
  else if (clean.startsWith('54')) candidates.push('549' + clean.slice(2));

  for (const cand of [...new Set(candidates)]) {
    try {
      const res = await fetchWithTimeout(
        `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: cand,
            type: 'text',
            text: { body: textBody },
          }),
        },
        5000
      );
      if (res.ok) return;
      const txt = await res.text();
      if (!(res.status === 400 && txt.includes('131030'))) return;
    } catch {
      return;
    }
  }
}

export async function applyVerifiedMpPayment(env, tenant, order, payment) {
  if (!order || !payment) return { ok: false, error: 'Datos incompletos.' };

  const expectedRef = `${tenant.slug}|${order.id}`;
  const actualRef = String(payment.external_reference || '').trim();
  if (actualRef && actualRef !== expectedRef) {
    return { ok: false, error: 'El pago de Mercado Pago no corresponde a este pedido.' };
  }

  const mpStatus = String(payment.status || '').toLowerCase();
  if (mpStatus !== 'approved') {
    return { ok: true, approved: false, mp_status: mpStatus, order };
  }

  const paidAmount = Number(payment.transaction_amount || 0);
  const expectedAmount = Number(order.total_amount || 0);
  if (expectedAmount > 0 && paidAmount < expectedAmount * 0.99) {
    return {
      ok: false,
      error: `Monto acreditado ($${paidAmount}) menor al total del pedido ($${expectedAmount}).`,
    };
  }

  // Idempotencia: si ya estaba pagado, no duplicar acciones ni mensajes
  if (order.payment_status === 'paid') {
    return { ok: true, approved: true, already_paid: true, order };
  }

  const nowIso = new Date().toISOString();
  const mpTag = `MP #${payment.id}`;
  const prevNotes = String(order.notes || '').trim();
  const nextNotes = prevNotes.includes(mpTag)
    ? prevNotes
    : [prevNotes, `${mpTag} aprobado`].filter(Boolean).join(' · ');

  const nextOrderStatus = ['pending_payment', 'fraud_review'].includes(order.order_status)
    ? 'kitchen'
    : order.order_status;

  const patch = {
    payment_method: 'mercadopago',
    payment_status: 'paid',
    order_status: nextOrderStatus,
    notes: nextNotes,
    updated_at: nowIso,
  };

  if ('fraud_status' in order && (order.order_status === 'fraud_review' || order.fraud_status === 'flagged')) {
    patch.fraud_status = 'approved';
    if ('approved_by' in order) patch.approved_by = 'MercadoPago API';
    if ('approved_at' in order) patch.approved_at = nowIso;
  }

  const updatedRows = await sbPatch(
    env,
    `arm_orders?id=eq.${encodeURIComponent(order.id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`,
    patch
  );
  const updatedOrder = updatedRows?.[0] || { ...order, ...patch };

  if (order.customer_phone) {
    const mesaTxt = order.table_number ? ` (Mesa ${order.table_number})` : '';
    const msg = `¡Pago aprobado por Mercado Pago! Tu pedido #${order.order_number || ''}${mesaTxt} ya entró directo a cocina. Te avisamos apenas salga.`;
    await sendWaPaidConfirmation(env, tenant, order.customer_phone, msg).catch(() => {});
  }

  return {
    ok: true,
    approved: true,
    already_paid: false,
    payment_id: payment.id,
    order: updatedOrder,
  };
}
