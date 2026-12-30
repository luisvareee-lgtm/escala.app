// Webhook oficial de Mercado Pago -> Comandas /arm-cocina (v43)
// URL por comercio: https://eskalapp.com/api/arm/mp-webhook?tenant=<slug>
// Verifica el pago directamente contra la API oficial de Mercado Pago antes de mandar a cocina.

import { getMpSecrets, fetchMpPayment, verifyMpWebhookSignature, applyVerifiedMpPayment } from './mp-checkout.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function sbGet(env, path) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) throw new Error('Faltan credenciales de Supabase');
  const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!res.ok) throw new Error(`Supabase GET ${res.status}`);
  return res.json();
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  return json({
    ok: true,
    service: 'eskalapp-mp-webhook',
    tenant: url.searchParams.get('tenant') || null,
  });
}

export async function onRequestPost({ request, env }) {
  try {
    const url = new URL(request.url);
    const tenantSlug = String(url.searchParams.get('tenant') || '').trim();
    const rawBody = await request.text();
    let body = {};
    try { body = rawBody ? JSON.parse(rawBody) : {}; } catch {}

    const topic = String(body.type || body.topic || url.searchParams.get('type') || url.searchParams.get('topic') || '').toLowerCase();
    const dataId = String(
      body?.data?.id ||
      url.searchParams.get('data.id') ||
      url.searchParams.get('id') ||
      (typeof body.resource === 'string' && /\/payments\/(\d+)/.test(body.resource)
        ? body.resource.match(/\/payments\/(\d+)/)[1]
        : '')
    ).trim();

    // Ignorar eventos que no sean de pago (devolver 200 para que MP no reintente)
    if (!dataId || (topic && topic !== 'payment' && !topic.startsWith('payment.'))) {
      return json({ ok: true, ignored: true, topic: topic || 'unknown' });
    }

    if (!tenantSlug) {
      return json({ ok: false, error: 'Falta parámetro ?tenant=<slug> en la URL del webhook.' }, 400);
    }

    const tenants = (await sbGet(env, `arm_tenants?select=*&slug=eq.${encodeURIComponent(tenantSlug)}&is_active=eq.true&limit=1`)) || [];
    const tenant = tenants[0];
    if (!tenant) {
      return json({ ok: true, ignored: true, reason: 'tenant_not_found' });
    }

    const secrets = getMpSecrets(tenant);
    if (!secrets.enabled || !secrets.access_token) {
      return json({ ok: true, ignored: true, reason: 'mp_checkout_disabled' });
    }

    // Verificar firma criptográfica si el local configuró Clave secreta de Webhook
    if (secrets.webhook_secret) {
      const sig = await verifyMpWebhookSignature(request, secrets.webhook_secret, dataId);
      if (!sig.ok) {
        console.error('Firma MP inválida para', tenantSlug, sig.error || '');
        return json({ ok: false, error: 'Invalid webhook signature' }, 401);
      }
    }

    // Consultar el pago real directo a la API de Mercado Pago (fuente de verdad inalterable)
    const mpRes = await fetchMpPayment(secrets.access_token, dataId);
    if (!mpRes.ok || !mpRes.payment) {
      console.error('No se pudo consultar pago MP:', dataId, mpRes.error);
      return json({ ok: true, deferred: true, error: mpRes.error || 'fetch_failed' });
    }

    const payment = mpRes.payment;
    const extRef = String(payment.external_reference || '').trim();
    const [refSlug, orderId] = extRef.split('|');

    if (!orderId || refSlug !== tenant.slug) {
      return json({ ok: true, ignored: true, reason: 'external_reference_mismatch' });
    }

    const orders = (await sbGet(
      env,
      `arm_orders?select=*&id=eq.${encodeURIComponent(orderId)}&tenant_id=eq.${encodeURIComponent(tenant.id)}&limit=1`
    )) || [];
    const order = orders[0];
    if (!order) {
      return json({ ok: true, ignored: true, reason: 'order_not_found' });
    }

    const applied = await applyVerifiedMpPayment(env, tenant, order, payment);
    return json({
      ok: true,
      order_id: order.id,
      approved: Boolean(applied.approved),
      already_paid: Boolean(applied.already_paid),
      mp_status: payment.status,
    });
  } catch (err) {
    console.error('Error en mp-webhook:', err);
    return json({ ok: false, error: err.message || 'webhook_error' }, 500);
  }
}
