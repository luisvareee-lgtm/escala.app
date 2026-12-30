import { timingSafeEqualStr, isValidUuid, isValidSlug } from './security.js';
import { getEnabledModules } from './vertical-profiles.js';
import { sendAutoReviewGate, getAutoReviewPolicy } from './review-gate.js';
// API del Módulo de Comandas & Pedidos (/arm-cocina)
// Auth por ARM_PANEL_KEY (admin) o panel_key del negocio, igual que inbox.js y action.js
const GRAPH_API_VERSION = 'v22.0';

const DEFAULT_REVIEW_TEMPLATE =
  '¡Hola{nombre}! Gracias por elegirnos 🙌 Si tenés 10 segundos y nos contás en Google cómo te fue con la atención y tu pedido, nos ayudás un montón a seguir mejorando:\n\n{url}';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key',
};

const VALID_ORDER_STATUSES = [
  'pending_payment',
  'fraud_review',
  'kitchen',
  'ready',
  'out_for_delivery',
  'delivered',
  'cancelled',
];

const VALID_PAYMENT_STATUSES = [
  'pending',
  'proof_sent',
  'paid',
  'cash_on_delivery',
  'rejected',
];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function checkTenantAuth(request, env, rawTenant) {
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();
  const tenantKey = String(rawTenant?.panel_key || '').trim();
  const provided = String(request.headers.get('x-arm-key') || '').trim();

  if (!adminKey && !tenantKey) {
    return {
      ok: false,
      status: 500,
      error: 'Falta configurar ARM_PANEL_KEY en Cloudflare o panel_key en arm_tenants.',
    };
  }
  if (adminKey && timingSafeEqualStr(provided, adminKey)) return { ok: true, role: 'admin' };
  if (tenantKey && timingSafeEqualStr(provided, tenantKey)) return { ok: true, role: 'tenant' };

  return { ok: false, status: 401, error: 'Clave inválida para este negocio.' };
}

async function sbReq(env, method, path, body = null) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) {
    throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en Cloudflare.');
  }
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
    headers['Prefer'] = 'return=representation';
  }
  const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 404 || text.includes('42P01') || text.includes('PGRST205')) {
      throw new Error('Falta crear la tabla arm_orders en Supabase. Ejecutá supabase/004_arm_orders.sql en el SQL Editor.');
    }
    throw new Error(`Supabase ${method} ${res.status}: ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

function buildRecipientCandidates(toNumber) {
  const clean = String(toNumber || '').replace(/\D/g, '');
  if (!clean) return [];
  const list = [clean];
  if (clean.startsWith('549')) {
    list.push('54' + clean.slice(3));
    if (clean.startsWith('54911') && clean.length === 13) list.push('541115' + clean.slice(5));
  } else if (clean.startsWith('541115') && clean.length === 14) {
    list.push('54911' + clean.slice(6));
    list.push('5411' + clean.slice(6));
  } else if (clean.startsWith('54')) {
    list.push('549' + clean.slice(2));
    if (clean.startsWith('5411') && clean.length === 12) list.push('541115' + clean.slice(4));
  }
  return [...new Set(list)];
}

async function sendWaText(phoneNumberId, accessToken, toNumber, bodyText) {
  const candidates = buildRecipientCandidates(toNumber);
  if (candidates.length === 0) {
    return { ok: false, skipped: true, error: 'Pedido sin teléfono de WhatsApp' };
  }

  let lastError = '';
  for (const candidate of candidates) {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: candidate,
        type: 'text',
        text: { body: bodyText },
      }),
    });
    const text = await res.text();
    if (res.ok) {
      let parsed = {};
      try { parsed = JSON.parse(text); } catch {}
      return { ok: true, waMessageId: parsed?.messages?.[0]?.id || null, resolvedTo: candidate };
    }
    lastError = `Meta ${res.status}: ${text}`;
    if (res.status === 400 && text.includes('131030')) continue;
    return { ok: false, error: lastError };
  }
  return { ok: false, error: lastError || 'No se pudo enviar aviso por WhatsApp' };
}

async function sendWaInteractive(phoneNumberId, accessToken, toNumber, interactivePayload) {
  const candidates = buildRecipientCandidates(toNumber);
  if (candidates.length === 0) {
    return { ok: false, skipped: true, error: 'Pedido sin teléfono de WhatsApp' };
  }

  let lastError = '';
  for (const candidate of candidates) {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: candidate,
        type: 'interactive',
        interactive: interactivePayload,
      }),
    });
    const text = await res.text();
    if (res.ok) {
      let parsed = {};
      try { parsed = JSON.parse(text); } catch {}
      return { ok: true, waMessageId: parsed?.messages?.[0]?.id || null, resolvedTo: candidate };
    }
    lastError = `Meta ${res.status}: ${text}`;
    if (res.status === 400 && text.includes('131030')) continue;
    return { ok: false, error: lastError };
  }
  return { ok: false, error: lastError || 'No se pudo enviar interactivo por WhatsApp' };
}

function buildTableCheckinInteractive(tenant, order) {
  const mesaTag = order.table_number ? ` en Mesa ${order.table_number}` : ' en tu mesa';
  return {
    type: 'button',
    body: {
      text: `¡Hola! ¿Está todo bien${mesaTag} en ${tenant.name || 'nuestro local'}? Si necesitás algo o querés sumar bebidas, postre o algo más de la carta, tocá abajo:`,
    },
    action: {
      buttons: [
        { type: 'reply', reply: { id: `tbl_ok|${order.id}`, title: 'Todo bien' } },
        { type: 'reply', reply: { id: `tbl_more|${order.id}`, title: 'Pedir algo más' } },
        { type: 'reply', reply: { id: `tbl_help|${order.id}`, title: 'Necesito al mozo' } },
      ],
    },
  };
}

function buildReviewGateInteractive(tenant) {
  return {
    type: 'button',
    body: {
      text: `¡Gracias por elegir ${tenant.name || 'nuestro local'}! ¿Cómo la pasaste hoy?`,
    },
    action: {
      buttons: [
        { type: 'reply', reply: { id: 'rev_good|1', title: 'Excelente' } },
        { type: 'reply', reply: { id: 'rev_bad|1', title: 'Se puede mejorar' } },
      ],
    },
  };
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

function buildReviewSnippet(template, fullName, reviewUrl) {
  const rawName = String(fullName || '').trim();
  const isGeneric = !rawName || /^(cliente|usuario|user|sin nombre|mostrador)$/i.test(rawName);
  const firstName = isGeneric ? '' : rawName.split(/\s+/)[0];
  const base = String(template || '').trim() || DEFAULT_REVIEW_TEMPLATE;
  let msg = base.replace(/\s*\{nombre\}/gi, firstName ? ` ${firstName}` : '');
  msg = /\{url\}/i.test(msg) ? msg.replace(/\{url\}/gi, reviewUrl) : `${msg}\n\n${reviewUrl}`;
  return msg.trim();
}

function buildStatusNotificationText(tenant, order, nextStatus, { approvedPayment = false, includeReview = false } = {}) {
  const num = `#${order.order_number || ''}`;
  const fType = String(order.fulfillment_type || '').toLowerCase();
  const isPickup = fType === 'pickup';
  const isTable = fType === 'table';
  const mesaTxt = order.table_number ? ` para Mesa ${order.table_number}` : '';
  const vertical = String(tenant.vertical || '').toLowerCase();
  const isFood = /gastro|rotis|food|comid|pizz|empanad|rest|helad|burger|bodeg|parrill|bar/.test(vertical) || isTable;
  const prepLabel = isFood ? 'en cocina' : 'en preparación';
  const addr = String(order.delivery_address || '').trim();

  if (nextStatus === 'kitchen') {
    const tail = isTable
      ? 'salga para tu mesa'
      : (isPickup ? 'esté listo para retirar' : 'salga para allá');
    if (approvedPayment) {
      return `¡Pago confirmado! Tu pedido ${num}${mesaTxt} ya entró ${prepLabel}. Te avisamos apenas ${tail}.`;
    }
    return `¡Listo! Tu pedido ${num}${mesaTxt} ya está ${prepLabel}. Te avisamos apenas ${tail}.`;
  }

  if (nextStatus === 'ready') {
    if (isTable) {
      return `¡Tu pedido ${num} ya está listo y está por llegar a tu mesa! Esperamos que lo disfrutes.`;
    }
    if (isPickup) {
      return `¡Tu pedido ${num} ya está listo! Podés pasar a retirarlo por ${tenant.name || 'el local'}.`;
    }
    return `¡Tu pedido ${num} ya salió de preparación y está listo para despacho! En minutos sale el envío.`;
  }

  if (nextStatus === 'out_for_delivery') {
    let msg = `¡Salió tu pedido ${num}! Ya está en camino${addr ? ` hacia ${addr}` : ''}.`;
    const cashWith = Number(order.payment_cash_with);
    const total = Number(order.total_amount);
    if (order.payment_method === 'efectivo' && Number.isFinite(cashWith) && cashWith > total && total > 0) {
      const change = cashWith - total;
      msg += ` El repartidor lleva ${formatMoney(change, order.currency)} de vuelto (sobre ${formatMoney(cashWith, order.currency)}).`;
    }
    return msg;
  }

  if (nextStatus === 'delivered') {
    const cfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
    const reviewUrl = String(cfg.review_config?.google_review_url || cfg.reviews?.google_review_url || '').trim();
    if (includeReview && reviewUrl) {
      return buildReviewSnippet(cfg.review_config?.message_template || cfg.reviews?.message_template, order.customer_name, reviewUrl);
    }
    return `¡Pedido ${num} entregado! Muchas gracias por elegir ${tenant.name || 'nuestro local'}.`;
  }

  if (nextStatus === 'cancelled') {
    return `Tu pedido ${num} fue cancelado. Si querés volver a armarlo o tenés alguna duda, escribinos por acá.`;
  }

  return '';
}

function getTodayStartIso(timezone = 'America/Argentina/Buenos_Aires') {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    // Argentina UTC-3 fijo (sin DST)
    return new Date(`${y}-${m}-${d}T00:00:00-03:00`).toISOString();
  } catch {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return now.toISOString();
  }
}

function toNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const tenantSlug = (url.searchParams.get('tenantSlug') || env.WA_DEFAULT_TENANT_SLUG || 'corralon-piloto-sur').trim();
    const scope = (url.searchParams.get('scope') || 'today').trim();

    const tenants = await sbReq(
      env,
      'GET',
      `arm_tenants?select=*&slug=eq.${encodeURIComponent(tenantSlug)}&limit=1`
    );
    const rawTenant = tenants?.[0];
    if (!rawTenant) {
      return json({ ok: false, error: `Tenant no encontrado: ${tenantSlug}` }, 404);
    }

    const auth = checkTenantAuth(request, env, rawTenant);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const modules = getEnabledModules(rawTenant);
    if (!modules.kitchen_kds) {
      return json(
        {
          ok: false,
          code: 'module_disabled',
          tenant_name: rawTenant.name || rawTenant.slug,
          error: 'El módulo de Comandas/Cocina no está habilitado para este rubro.',
        },
        403
      );
    }

    const cfg = rawTenant.agent_config && typeof rawTenant.agent_config === 'object'
      ? rawTenant.agent_config
      : {};
    const todayStartIso = getTodayStartIso(cfg.business_hours?.timezone);

    let query = `arm_orders?select=*&tenant_id=eq.${rawTenant.id}&order=created_at.desc&limit=120`;
    if (scope === 'active') {
      query = `arm_orders?select=*&tenant_id=eq.${rawTenant.id}&order_status=in.(pending_payment,fraud_review,kitchen,ready,out_for_delivery)&order=created_at.asc&limit=100`;
    }

    const orders = (await sbReq(env, 'GET', query)) || [];
    const todayStartMs = new Date(todayStartIso).getTime();

    const stats = {
      pending_payment: 0,
      kitchen: 0,
      ready_or_delivery: 0,
      delivered_today: 0,
      total_sales_today: 0,
      cash_today: 0,
      transfer_today: 0,
    };

    for (const o of orders) {
      const createdMs = new Date(o.created_at).getTime();
      const isToday = Number.isFinite(createdMs) && createdMs >= todayStartMs;

      if (o.order_status === 'pending_payment' || o.order_status === 'fraud_review') stats.pending_payment++;
      if (o.order_status === 'kitchen') stats.kitchen++;
      if (o.order_status === 'ready' || o.order_status === 'out_for_delivery') stats.ready_or_delivery++;
      if (o.order_status === 'delivered' && isToday) stats.delivered_today++;

      if (isToday && !['cancelled', 'pending_payment', 'fraud_review'].includes(o.order_status)) {
        const amt = toNum(o.total_amount, 0);
        stats.total_sales_today += amt;
        if (String(o.payment_method || '').toLowerCase() === 'efectivo') {
          stats.cash_today += amt;
        } else {
          stats.transfer_today += amt;
        }
      }
    }

    // Filtrar entregados/cancelados viejos en la vista "today" manteniendo siempre los activos aunque sean de anoche
    const visibleOrders = scope === 'today'
      ? orders.filter((o) => {
          const isOpen = ['pending_payment', 'fraud_review', 'kitchen', 'ready', 'out_for_delivery'].includes(o.order_status);
          const createdMs = new Date(o.created_at).getTime();
          return isOpen || (Number.isFinite(createdMs) && createdMs >= todayStartMs);
        })
      : orders;

    return json({
      ok: true,
      tenant: {
        id: rawTenant.id,
        slug: rawTenant.slug,
        name: rawTenant.name || rawTenant.slug,
        vertical: rawTenant.vertical || 'general',
        access_role: auth.role,
        review_config: {
          google_review_url: cfg.review_config?.google_review_url || cfg.reviews?.google_review_url || '',
          message_template: cfg.review_config?.message_template || cfg.reviews?.message_template || '',
        },
      },
      orders: visibleOrders,
      salon_calls: (Array.isArray(cfg.salon_calls) ? cfg.salon_calls : []).filter(
        (c) => c && !c.resolved_at && new Date(c.created_at || 0).getTime() >= Date.now() - 4 * 60 * 60 * 1000
      ).slice(0, 20),
      stats,
    });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error cargando comandas' }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const { action, tenantSlug, orderId } = body || {};
    if (!action) return json({ ok: false, error: 'Falta action' }, 400);

    const requestedSlug = String(tenantSlug || env.WA_DEFAULT_TENANT_SLUG || '').trim();
    if (!isValidSlug(requestedSlug)) return json({ ok: false, error: 'tenantSlug inválido' }, 400);

    const tenants = await sbReq(
      env,
      'GET',
      `arm_tenants?select=*&slug=eq.${encodeURIComponent(requestedSlug)}&limit=1`
    );
    const tenant = tenants?.[0];
    if (!tenant) return json({ ok: false, error: 'Negocio no encontrado.' }, 404);

    const auth = checkTenantAuth(request, env, tenant);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const modules = getEnabledModules(tenant);
    if (!modules.kitchen_kds) {
      return json(
        {
          ok: false,
          code: 'module_disabled',
          error: 'El módulo de Comandas/Cocina no está habilitado para este negocio.',
        },
        403
      );
    }

    const nowIso = new Date().toISOString();

    // 1. Crear pedido manual desde mostrador / teléfono
    if (action === 'create_manual_order') {
      const itemsSummary = String(body.items_summary || '').trim();
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (!itemsSummary && rawItems.length === 0) {
        return json({ ok: false, error: 'Ingresá al menos un ítem o detalle del pedido.' }, 400);
      }

      const paymentMethod = String(body.payment_method || 'efectivo').toLowerCase();
      const isTransferPending = ['transferencia', 'mercadopago'].includes(paymentMethod) && body.payment_status === 'pending';
      const paymentStatus = VALID_PAYMENT_STATUSES.includes(body.payment_status)
        ? body.payment_status
        : (paymentMethod === 'efectivo' ? 'cash_on_delivery' : 'paid');
      const orderStatus = isTransferPending ? 'pending_payment' : 'kitchen';

      const subtotal = toNum(body.subtotal, toNum(body.total_amount, 0));
      const shippingCost = toNum(body.shipping_cost, 0);
      const totalAmount = toNum(body.total_amount, subtotal + shippingCost);
      const cashWith = body.payment_cash_with !== undefined && body.payment_cash_with !== null && String(body.payment_cash_with).trim() !== ''
        ? toNum(body.payment_cash_with, null)
        : null;

      const created = await sbReq(env, 'POST', 'arm_orders', {
        tenant_id: tenant.id,
        customer_name: String(body.customer_name || 'Cliente mostrador').trim(),
        customer_phone: String(body.customer_phone || '').replace(/\D/g, '') || null,
        items: rawItems,
        items_summary: itemsSummary || rawItems.map((i) => `${i.qty || 1}x ${i.name}`).join(', '),
        subtotal,
        shipping_cost: shippingCost,
        discount_amount: 0,
        total_amount: totalAmount,
        currency: String(body.currency || 'ARS').toUpperCase(),
        fulfillment_type: ['delivery', 'pickup', 'table', 'service'].includes(body.fulfillment_type)
          ? body.fulfillment_type
          : 'delivery',
        delivery_address: String(body.delivery_address || '').trim() || null,
        payment_method: paymentMethod,
        payment_cash_with: cashWith,
        payment_status: paymentStatus,
        order_status: orderStatus,
        notes: String(body.notes || '').trim() || null,
        updated_at: nowIso,
      });

      return json({ ok: true, order: created?.[0] || null });
    }

    // 1b. Seguimiento automático de mesas: +10 min check-in/carta y +20 min reseña (sin duplicados)
    if (action === 'run_table_followups') {
      const phoneNumberId = tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID;
      const accessToken = tenant.wa_access_token || env.WA_ACCESS_TOKEN;
      if (!phoneNumberId || !accessToken) {
        return json({ ok: true, checkins_sent: 0, reviews_sent: 0, skipped: 'no_wa_credentials' });
      }

      const cfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const reviewUrl = String(cfg.review_config?.google_review_url || cfg.reviews?.google_review_url || '').trim();
      const since3h = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();

      const recentTables = (await sbReq(
        env,
        'GET',
        `arm_orders?select=*&tenant_id=eq.${tenant.id}&fulfillment_type=eq.table&order_status=in.(ready,delivered)&created_at=gte.${encodeURIComponent(since3h)}&order=updated_at.asc&limit=30`
      ).catch(() => [])) || [];

      const nowMs = Date.now();
      let checkinsSent = 0;
      let reviewsSent = 0;

      for (const ord of recentTables) {
        if (!ord.customer_phone) continue;
        const lastMs = new Date(ord.updated_at || ord.created_at).getTime();
        if (!Number.isFinite(lastMs)) continue;
        const minsSinceUpdate = (nowMs - lastMs) / 60000;

        // Etapa 1: 10 min después de "Listo / Despachado" -> preguntar si está todo bien + ofrecer carta
        if ((ord.notified_status === 'ready' || ord.notified_status === 'delivered') && minsSinceUpdate >= 10 && checkinsSent < 4) {
          const sent = await sendWaInteractive(phoneNumberId, accessToken, ord.customer_phone, buildTableCheckinInteractive(tenant, ord));
          if (sent.ok) {
            await sbReq(env, 'PATCH', `arm_orders?id=eq.${ord.id}&tenant_id=eq.${tenant.id}`, {
              notified_status: 'checkin_sent',
              updated_at: nowIso,
            }).catch(() => {});
            checkinsSent++;
          }
          continue;
        }

        // Etapa 2: 20 min después del check-in -> pedir reseña con filtro inteligente + cooldown 60d
        if (ord.notified_status === 'checkin_sent' && reviewUrl && minsSinceUpdate >= 20 && reviewsSent < 4) {
          const revRes = await sendAutoReviewGate(env, tenant, {
            customerPhone: ord.customer_phone,
            conversationId: ord.conversation_id || null,
            contextType: 'restaurant_table',
          }).catch(() => ({ sent: false }));
          await sbReq(env, 'PATCH', `arm_orders?id=eq.${ord.id}&tenant_id=eq.${tenant.id}`, {
            notified_status: revRes.sent ? 'review_sent' : 'review_skipped',
            updated_at: nowIso,
          }).catch(() => {});
          if (revRes.sent) reviewsSent++;
        }
      }

      // Etapa 3: Delivery / Retiro entregados hace >= delivery_delay_min (default 30 min) -> filtro de reseña automático con cooldown
      const autoPol = getAutoReviewPolicy(tenant);
      if (autoPol.enabled && reviewUrl && reviewsSent < 4) {
        const recentDelivered = (await sbReq(
          env,
          'GET',
          `arm_orders?select=*&tenant_id=eq.${tenant.id}&fulfillment_type=in.(delivery,pickup)&order_status=eq.delivered&created_at=gte.${encodeURIComponent(since3h)}&order=updated_at.asc&limit=25`
        ).catch(() => [])) || [];

        for (const ord of recentDelivered) {
          if (reviewsSent >= 4) break;
          if (!ord.customer_phone) continue;
          if (ord.notified_status === 'review_sent' || ord.notified_status === 'review_skipped') continue;
          const delivMs = new Date(ord.updated_at || ord.created_at).getTime();
          if (!Number.isFinite(delivMs)) continue;
          const minsAfterDeliv = (nowMs - delivMs) / 60000;
          if (minsAfterDeliv < autoPol.delivery_delay_min) continue;

          const revRes = await sendAutoReviewGate(env, tenant, {
            customerPhone: ord.customer_phone,
            conversationId: ord.conversation_id || null,
            contextType: 'restaurant_delivery',
          }).catch(() => ({ sent: false }));
          await sbReq(env, 'PATCH', `arm_orders?id=eq.${ord.id}&tenant_id=eq.${tenant.id}`, {
            notified_status: revRes.sent ? 'review_sent' : 'review_skipped',
            updated_at: nowIso,
          }).catch(() => {});
          if (revRes.sent) reviewsSent++;
        }
      }

      return json({ ok: true, checkins_sent: checkinsSent, reviews_sent: reviewsSent });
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

    // Acciones sobre un pedido existente
    if (!isValidUuid(orderId)) return json({ ok: false, error: 'orderId inválido' }, 400);

    const rows = await sbReq(
      env,
      'GET',
      `arm_orders?select=*&id=eq.${encodeURIComponent(orderId)}&tenant_id=eq.${tenant.id}&limit=1`
    );
    const order = rows?.[0];
    if (!order) return json({ ok: false, error: 'Pedido no encontrado en este negocio.' }, 404);

    if (action === 'mark_printed') {
      const updated = await sbReq(env, 'PATCH', `arm_orders?id=eq.${order.id}&tenant_id=eq.${tenant.id}`, {
        printed_at: nowIso,
        updated_at: nowIso,
      });
      return json({ ok: true, order: updated?.[0] || order });
    }

    if (action === 'discard_order') {
      const discardPatch = {
        order_status: 'cancelled',
        updated_at: nowIso,
      };
      if ('fraud_status' in order && (order.order_status === 'fraud_review' || order.fraud_status === 'flagged')) {
        discardPatch.fraud_status = 'rejected';
      }
      if (order.payment_status === 'pending' || order.payment_status === 'proof_sent') {
        discardPatch.payment_status = 'rejected';
      }

      let waResult = { ok: false, skipped: true };
      if (body.notifyCustomer === true && order.customer_phone) {
        const msgText = buildStatusNotificationText(tenant, order, 'cancelled');
        const phoneNumberId = tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID;
        const accessToken = tenant.wa_access_token || env.WA_ACCESS_TOKEN;
        if (msgText && phoneNumberId && accessToken) {
          if (nextStatus === 'delivered' && includeReview) {
            waResult = await sendWaInteractive(phoneNumberId, accessToken, order.customer_phone, buildReviewGateInteractive(tenant));
            if (!waResult.ok) {
              waResult = await sendWaText(phoneNumberId, accessToken, order.customer_phone, msgText);
            }
          } else {
            waResult = await sendWaText(phoneNumberId, accessToken, order.customer_phone, msgText);
          }
        }
      }

      const updated = await sbReq(env, 'PATCH', `arm_orders?id=eq.${order.id}&tenant_id=eq.${tenant.id}`, discardPatch);
      return json({
        ok: true,
        order: updated?.[0] || { ...order, ...discardPatch },
        notified: Boolean(waResult.ok),
      });
    }

    if (action === 'delete_order') {
      await sbReq(env, 'DELETE', `arm_orders?id=eq.${order.id}&tenant_id=eq.${tenant.id}`);
      return json({ ok: true, deletedId: order.id });
    }

    if (action === 'table_checkin') {
      const phoneNumberId = tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID;
      const accessToken = tenant.wa_access_token || env.WA_ACCESS_TOKEN;
      if (!order.customer_phone || !phoneNumberId || !accessToken) {
        return json({ ok: true, notified: false, order });
      }
      const sent = await sendWaInteractive(phoneNumberId, accessToken, order.customer_phone, buildTableCheckinInteractive(tenant, order));
      if (sent.ok) {
        await sbReq(env, 'PATCH', `arm_orders?id=eq.${order.id}&tenant_id=eq.${tenant.id}`, {
          notified_status: 'checkin_sent',
          updated_at: nowIso,
        }).catch(() => {});
      }
      return json({
        ok: true,
        notified: Boolean(sent.ok),
        notifyError: sent.ok ? null : sent.error,
        order: { ...order, notified_status: sent.ok ? 'checkin_sent' : order.notified_status },
      });
    }

    if (action === 'set_order_eta') {
      const mins = Math.min(120, Math.max(5, Math.round(Number(body.eta_minutes) || 25)));
      const readyMs = Date.now() + mins * 60000 - 3 * 60 * 60 * 1000;
      const readyDt = new Date(readyMs);
      const hh = String(readyDt.getUTCHours()).padStart(2, '0');
      const mm = String(readyDt.getUTCMinutes()).padStart(2, '0');
      const readyClock = `${hh}:${mm}`;
      const etaTag = `[ETA:${mins}m|${readyClock}]`;
      const prevNotes = String(order.notes || '').replace(/\s*·?\s*\[ETA:\d{1,3}m\|\d{2}:\d{2}\]/g, '').trim();
      const nextNotes = [prevNotes, etaTag].filter(Boolean).join(' · ');

      const updated = await sbReq(env, 'PATCH', `arm_orders?id=eq.${order.id}&tenant_id=eq.${tenant.id}`, {
        notes: nextNotes,
        updated_at: nowIso,
      });

      let notified = false;
      if (body.notifyCustomer && order.customer_phone) {
        const phoneNumberId = tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID;
        const accessToken = tenant.wa_access_token || env.WA_ACCESS_TOKEN;
        if (phoneNumberId && accessToken) {
          const isTbl = order.fulfillment_type === 'table';
          const etaTxt = isTbl
            ? `Tu pedido #${order.order_number || ''} en Mesa ${order.table_number || ''} ya está marchando en cocina: estará listo aprox. a las ${readyClock} (${mins} min).`
            : `Tu pedido #${order.order_number || ''} ya está en preparación: saldrá aprox. a las ${readyClock} (${mins} min).`;
          const sent = await sendWaText(phoneNumberId, accessToken, order.customer_phone, etaTxt);
          notified = Boolean(sent.ok);
        }
      }

      return json({
        ok: true,
        eta_minutes: mins,
        eta_ready_at: readyClock,
        notified,
        order: updated?.[0] || { ...order, notes: nextNotes },
      });
    }

    if (action === 'update_payment') {
      const nextPayment = String(body.payment_status || '').trim();
      if (!VALID_PAYMENT_STATUSES.includes(nextPayment)) {
        return json({ ok: false, error: `payment_status inválido: ${nextPayment}` }, 400);
      }
      const updated = await sbReq(env, 'PATCH', `arm_orders?id=eq.${order.id}&tenant_id=eq.${tenant.id}`, {
        payment_status: nextPayment,
        updated_at: nowIso,
      });
      return json({ ok: true, order: updated?.[0] || order });
    }

    if (action === 'approve_payment_and_kitchen' || action === 'update_status') {
      const approvedPayment = action === 'approve_payment_and_kitchen';
      const nextStatus = approvedPayment ? 'kitchen' : String(body.order_status || '').trim();
      if (!VALID_ORDER_STATUSES.includes(nextStatus)) {
        return json({ ok: false, error: `order_status inválido: ${nextStatus}` }, 400);
      }

      const patch = {
        order_status: nextStatus,
        updated_at: nowIso,
      };
      if (approvedPayment) {
        patch.payment_status = 'paid';
        if ('fraud_status' in order && (order.order_status === 'fraud_review' || order.fraud_status === 'flagged')) {
          patch.fraud_status = 'approved';
          if ('approved_at' in order) patch.approved_at = nowIso;
        }
      } else if (nextStatus === 'delivered' && order.payment_status === 'cash_on_delivery') {
        patch.payment_status = 'paid';
      }

      let waResult = { ok: false, skipped: true };
      const shouldNotify = body.notifyCustomer !== false;
      const includeReview = Boolean(body.includeReview);

      if (shouldNotify && order.customer_phone) {
        const msgText = buildStatusNotificationText(tenant, order, nextStatus, {
          approvedPayment,
          includeReview,
        });
        const phoneNumberId = tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID;
        const accessToken = tenant.wa_access_token || env.WA_ACCESS_TOKEN;

        if (msgText && phoneNumberId && accessToken) {
          waResult = await sendWaText(phoneNumberId, accessToken, order.customer_phone, msgText);
          if (waResult.ok) {
            patch.notified_status = (nextStatus === 'delivered' && includeReview) ? 'review_sent' : nextStatus;

            if (order.conversation_id) {
              await sbReq(env, 'POST', 'arm_messages', {
                tenant_id: tenant.id,
                conversation_id: order.conversation_id,
                wa_message_id: waResult.waMessageId,
                sender_type: 'human',
                content: msgText,
                media_type: 'text',
              }).catch(() => {});

              // Si se incluyó reseña al marcar entregado, registrar marca en collected_slots
              if (nextStatus === 'delivered' && includeReview) {
                const convRows = await sbReq(
                  env,
                  'GET',
                  `arm_conversations?select=collected_slots&id=eq.${encodeURIComponent(order.conversation_id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}&limit=1`
                ).catch(() => null);
                const prevSlots = convRows?.[0]?.collected_slots && typeof convRows[0].collected_slots === 'object'
                  ? convRows[0].collected_slots
                  : {};
                await sbReq(env, 'PATCH', `arm_conversations?id=eq.${encodeURIComponent(order.conversation_id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`, {
                  collected_slots: { ...prevSlots, review_requested_at: nowIso },
                  updated_at: nowIso,
                }).catch(() => {});
              }
            }
          }
        }
      }

      // Al aprobar pago o entregar, resolver alertas amarillas abiertas de la conversación y reactivar bot al entregar
      if (order.conversation_id && (approvedPayment || nextStatus === 'delivered')) {
        await sbReq(
          env,
          'PATCH',
          `arm_handoff_events?conversation_id=eq.${encodeURIComponent(order.conversation_id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}&resolved_at=is.null&priority=neq.rojo`,
          { resolved_at: nowIso }
        ).catch(() => {});

        if (nextStatus === 'delivered') {
          await sbReq(env, 'PATCH', `arm_conversations?id=eq.${encodeURIComponent(order.conversation_id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`, {
            status: 'ai_active',
            updated_at: nowIso,
          }).catch(() => {});
        }
      }

      const updated = await sbReq(env, 'PATCH', `arm_orders?id=eq.${order.id}&tenant_id=eq.${tenant.id}`, patch);
      return json({
        ok: true,
        order: updated?.[0] || { ...order, ...patch },
        notified: Boolean(waResult.ok),
        notifyError: waResult.ok || waResult.skipped ? null : waResult.error,
      });
    }

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error en orders API' }, 500);
  }
}
