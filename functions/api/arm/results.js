import { timingSafeEqualStr } from './security.js';
// Módulo de Resultados Operativos y Reporte Trimestral (/api/arm/results) — v44
// - Activable por negocio desde el panel Admin (apagado por defecto en cada alta nueva).
// - Visible para el dueño dentro de su propio /arm-inbox una vez habilitado.
// - Métricas operativas por defecto; estimación en pesos opcional (opt-in del dueño).
// - Cero migración SQL: usa agent_config.analytics_report y agent_config.analytics_baseline + tablas existentes.

import { buildResultsPdfBuffer } from './results-pdf.js';

const AR_OFFSET_MS = -3 * 60 * 60 * 1000;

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
  if (!res.ok) throw new Error(`Supabase ${method} ${res.status}: ${txt.slice(0, 220)}`);
  return txt ? JSON.parse(txt) : [];
}

async function sbSafeGet(env, path) {
  try {
    const res = await sbReq(env, 'GET', path);
    return Array.isArray(res) ? res : [];
  } catch {
    return [];
  }
}

async function resolveAuthAndTenant(request, env) {
  const providedKey = String(request.headers.get('x-arm-key') || '').trim();
  const requestedSlug = String(request.headers.get('x-arm-tenant') || '').trim();
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();
  if (!providedKey) return { ok: false, status: 401, error: 'Falta clave de acceso (x-arm-key).' };

  const isAdmin = Boolean(adminKey && timingSafeEqualStr(providedKey, adminKey));
  let tenant = null;

  if (isAdmin) {
    if (requestedSlug) {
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

  if (!tenant) return { ok: false, status: 403, error: 'Clave inválida o negocio no encontrado.' };
  return { ok: true, isAdmin, tenant };
}

function isAnalyticsEnabled(tenant) {
  const cfg = tenant?.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  if (cfg.analytics_report && typeof cfg.analytics_report.enabled === 'boolean') {
    return cfg.analytics_report.enabled;
  }
  return cfg.modules_enabled?.analytics_report === true;
}

function getBaseline(tenant) {
  const cfg = tenant?.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  const b = cfg.analytics_baseline && typeof cfg.analytics_baseline === 'object' ? cfg.analytics_baseline : {};
  return {
    start_date: String(b.start_date || '').trim().slice(0, 20),
    initial_google_rating: b.initial_google_rating !== undefined && b.initial_google_rating !== null && b.initial_google_rating !== '' ? Number(b.initial_google_rating) : null,
    initial_google_reviews: b.initial_google_reviews !== undefined && b.initial_google_reviews !== null && b.initial_google_reviews !== '' ? Math.round(Number(b.initial_google_reviews)) : null,
    current_google_rating: b.current_google_rating !== undefined && b.current_google_rating !== null && b.current_google_rating !== '' ? Number(b.current_google_rating) : null,
    current_google_reviews: b.current_google_reviews !== undefined && b.current_google_reviews !== null && b.current_google_reviews !== '' ? Math.round(Number(b.current_google_reviews)) : null,
    before_response_min: b.before_response_min !== undefined && b.before_response_min !== null && b.before_response_min !== '' ? Number(b.before_response_min) : null,
    before_wait_min: b.before_wait_min !== undefined && b.before_wait_min !== null && b.before_wait_min !== '' ? Number(b.before_wait_min) : null,
    before_noshow_pct: b.before_noshow_pct !== undefined && b.before_noshow_pct !== null && b.before_noshow_pct !== '' ? Number(b.before_noshow_pct) : null,
    avg_ticket_ars: b.avg_ticket_ars !== undefined && b.avg_ticket_ars !== null && b.avg_ticket_ars !== '' ? Math.round(Number(b.avg_ticket_ars)) : null,
    show_money_default: Boolean(b.show_money_default),
  };
}

function detectReportCategory(tenant, { ordersCount, appointmentsCount, queueCount }) {
  const full = `${tenant?.vertical || ''} ${tenant?.name || ''} ${tenant?.slug || ''}`.toLowerCase();
  const cfg = tenant?.agent_config || {};
  if (/gastron|bodeg|restaur|\bbar\b|cervec|parrill|pizz|rotis|cantin|burger|hamburg|empanad/.test(full) || ordersCount > 0) {
    return { key: 'gastronomia', label: 'Gastronomía · Bodegón / Bar' };
  }
  if (cfg.queue_mode === true || /barber|barber[ií]a/.test(full) || queueCount > 0) {
    return { key: 'fila_virtual', label: 'Barbería · Fila Virtual' };
  }
  if (/corral|ferret|material|construc|pinturer|sanitario/.test(full)) {
    return { key: 'corralon', label: 'Corralón · Materiales' };
  }
  if (/veterin|canin|mascota|pet|estet|u[ñn]as|peluquer|odont|clinic|salud|tecnic|reparac|servic|cancha|peloter/.test(full) || appointmentsCount > 0) {
    return { key: 'agenda', label: 'Turnos y Servicios' };
  }
  return { key: 'comercio', label: 'Comercio y Atención WA' };
}

function isOutOfHoursAr(isoStr) {
  const ms = new Date(isoStr).getTime();
  if (!Number.isFinite(ms)) return false;
  const shifted = new Date(ms + AR_OFFSET_MS);
  const h = shifted.getUTCHours();
  const dow = shifted.getUTCDay(); // 0 = Domingo
  return dow === 0 || h >= 21 || h < 9;
}

function fmtMoney(n) {
  const v = Math.round(Number(n) || 0);
  return '$' + v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function fmtDurationSec(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '-';
  if (sec < 60) return `${Math.round(sec)} seg`;
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  return `${(m / 60).toFixed(1).replace('.', ',')} hs`;
}

function fmtPct(part, total) {
  if (!total || total <= 0) return '0%';
  return `${Math.round((part / total) * 100)}%`;
}

function median(arr) {
  if (!arr.length) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function buildTenantReport(env, tenant, days = 90) {
  const safeDays = [7, 30, 90].includes(Number(days)) ? Number(days) : 90;
  const periodLabel = safeDays === 90
    ? 'Trimestre · Últimos 90 días'
    : (safeDays === 30 ? 'Mensual · Últimos 30 días' : 'Semanal · Últimos 7 días');
  const sinceIso = new Date(Date.now() - safeDays * 86400000).toISOString();
  const tid = encodeURIComponent(tenant.id);

  // Consultar todas las fuentes en paralelo (con fallback limpio si una tabla opcional no existe)
  const [convs, msgs, handoffs, orders, appointments, queueTickets] = await Promise.all([
    sbSafeGet(env, `arm_conversations?select=id,status,collected_slots,created_at,updated_at&tenant_id=eq.${tid}&created_at=gte.${encodeURIComponent(sinceIso)}&limit=1000`),
    sbSafeGet(env, `arm_messages?select=id,conversation_id,sender_type,media_type,content,created_at&tenant_id=eq.${tid}&created_at=gte.${encodeURIComponent(sinceIso)}&order=created_at.asc&limit=2500`),
    sbSafeGet(env, `arm_handoff_events?select=id,conversation_id,priority,reason,resolved_at,created_at&tenant_id=eq.${tid}&created_at=gte.${encodeURIComponent(sinceIso)}&limit=600`),
    sbSafeGet(env, `arm_orders?select=id,order_number,fulfillment_type,table_number,order_status,payment_method,payment_status,fraud_status,total_amount,created_at,updated_at&tenant_id=eq.${tid}&created_at=gte.${encodeURIComponent(sinceIso)}&limit=1000`),
    sbSafeGet(env, `arm_appointments?select=id,status,source,reminder_confirmed_at,starts_at,created_at&tenant_id=eq.${tid}&created_at=gte.${encodeURIComponent(sinceIso)}&limit=1000`),
    sbSafeGet(env, `arm_queue_tickets?select=id,status,source,on_the_way_at,called_at,completed_at,review_sent_at,created_at&tenant_id=eq.${tid}&created_at=gte.${encodeURIComponent(sinceIso)}&limit=1000`),
  ]);

  const baseline = getBaseline(tenant);
  const category = detectReportCategory(tenant, {
    ordersCount: orders.length,
    appointmentsCount: appointments.length,
    queueCount: queueTickets.length,
  });

  // --- Métricas transversales de WhatsApp / Mensajería ---
  const totalConvs = convs.length;
  const outOfHoursConvs = convs.filter((c) => isOutOfHoursAr(c.created_at)).length;
  const handoffConvIds = new Set(handoffs.map((h) => h.conversation_id).filter(Boolean));
  const autonomousConvs = Math.max(0, totalConvs - handoffConvIds.size);
  const autonomyPct = totalConvs > 0 ? Math.round((autonomousConvs / totalConvs) * 100) : 0;

  let userMsgCount = 0;
  let aiMsgCount = 0;
  let audioCount = 0;
  let imageDocCount = 0;
  let revGoodCount = 0;
  let revBadCount = 0;

  // Tiempo de respuesta (primer mensaje usuario -> primera respuesta IA por conversación)
  const firstUserByConv = new Map();
  const responseSecs = [];
  for (const m of msgs) {
    const tMs = new Date(m.created_at).getTime();
    if (m.sender_type === 'user') {
      userMsgCount++;
      if (m.media_type === 'audio') audioCount++;
      if (m.media_type === 'image' || m.media_type === 'document') imageDocCount++;
      const txt = String(m.content || '');
      if (/\[rev_good\]|\[tbl_ok:/i.test(txt)) revGoodCount++;
      if (/\[rev_bad\]/i.test(txt)) revBadCount++;
      if (m.conversation_id && !firstUserByConv.has(m.conversation_id) && Number.isFinite(tMs)) {
        firstUserByConv.set(m.conversation_id, tMs);
      }
    } else if (m.sender_type === 'ai') {
      aiMsgCount++;
      const uMs = firstUserByConv.get(m.conversation_id);
      if (uMs && Number.isFinite(tMs) && tMs >= uMs) {
        const diffSec = (tMs - uMs) / 1000;
        if (diffSec <= 600) responseSecs.push(diffSec);
        firstUserByConv.delete(m.conversation_id);
      }
    }
  }

  const medianRespSec = median(responseSecs);
  // Estimación conservadora de horas ahorradas: ~3 min por conversación autónoma + 1.5 min por conversación asistida
  const savedMinutes = Math.round(autonomousConvs * 3 + Math.min(totalConvs, handoffConvIds.size) * 1.5 + queueTickets.length * 1.5);
  const savedHours = Math.round((savedMinutes / 60) * 10) / 10;

  const privateComplaintsContained = handoffs.filter((h) =>
    /feedback_mejora|atencion_mesa|reclamo|queja/i.test(String(h.reason || ''))
  ).length + revBadCount;

  const reviewsRequestedConvs = convs.filter((c) => Boolean(c.collected_slots?.review_requested_at)).length
    + queueTickets.filter((t) => Boolean(t.review_sent_at)).length;

  // --- Métricas específicas por rubro ---
  const verticalMetrics = [];
  const moneyItems = [];
  let currentWaitOrDispatchMin = null;
  let currentNoShowPct = null;

  if (category.key === 'gastronomia') {
    const validOrders = orders.filter((o) => !['cancelled', 'fraud_review'].includes(o.order_status));
    const tableOrders = validOrders.filter((o) => o.fulfillment_type === 'table');
    const waOrders = validOrders.filter((o) => o.fulfillment_type !== 'table');
    const paidOrders = validOrders.filter((o) => o.payment_status === 'paid' || o.order_status === 'delivered');
    const mpPaid = validOrders.filter((o) => o.payment_method === 'mercadopago' && o.payment_status === 'paid');

    const fraudFlagged = orders.filter((o) => o.order_status === 'fraud_review' || o.fraud_status === 'flagged' || o.fraud_status === 'rejected');
    const fraudRejected = orders.filter((o) => o.fraud_status === 'rejected' || (o.order_status === 'cancelled' && o.fraud_status === 'flagged'));
    const fraudSavedArs = fraudRejected.reduce((acc, o) => acc + (Number(o.total_amount) || 0), 0);

    const dispatchMins = orders
      .filter((o) => ['ready', 'out_for_delivery', 'delivered'].includes(o.order_status) && o.updated_at && o.created_at)
      .map((o) => (new Date(o.updated_at).getTime() - new Date(o.created_at).getTime()) / 60000)
      .filter((m) => Number.isFinite(m) && m >= 2 && m <= 180);
    currentWaitOrDispatchMin = median(dispatchMins);

    verticalMetrics.push(
      {
        label: 'Comandas gestionadas en el período',
        value: `${validOrders.length}`,
        detail: `${waOrders.length} por WhatsApp (delivery/retiro) · ${tableOrders.length} desde Carta QR en mesa`,
      },
      {
        label: 'Tiempo típico de despacho / preparación',
        value: currentWaitOrDispatchMin ? `${Math.round(currentWaitOrDispatchMin)} min` : 'Sin datos suficientes',
        detail: 'Mediana desde ingreso de comanda hasta estado Listo / Entregado',
      },
      {
        label: 'Pedidos retenidos por control antifraude',
        value: `${fraudFlagged.length}`,
        detail: fraudRejected.length > 0 ? `${fraudRejected.length} descartados antes de llegar a cocina` : 'Ningún pedido falso ingresó a cocina',
      },
      {
        label: 'Pagos validados digitalmente',
        value: `${paidOrders.length}`,
        detail: mpPaid.length > 0 ? `Incluye ${mpPaid.length} acreditados automático vía Mercado Pago API` : 'Validados en panel sin errores de caja',
      }
    );

    if (queueTickets.length > 0) {
      const qCompleted = queueTickets.filter((t) => t.status === 'completed').length;
      verticalMetrics.push({
        label: 'Grupos gestionados en Lista de espera de mesas',
        value: `${queueTickets.length}`,
        detail: `${qCompleted} mesas sentadas sin fila en la vereda`,
      });
    }

    const totalChannelArs = validOrders.reduce((acc, o) => acc + (Number(o.total_amount) || 0), 0);
    const avgTicketReal = validOrders.length > 0 ? Math.round(totalChannelArs / validOrders.length) : (baseline.avg_ticket_ars || 0);
    moneyItems.push(
      { label: 'Volumen canalizado en comandas (WhatsApp + Mesas QR)', value: fmtMoney(totalChannelArs) },
      { label: 'Ticket promedio registrado en el sistema', value: avgTicketReal > 0 ? fmtMoney(avgTicketReal) : 'Cargar en Ficha Día 0' },
      { label: 'Mercadería protegida por antifraude (pedidos falsos frenados)', value: fmtMoney(fraudSavedArs) }
    );
  } else if (category.key === 'fila_virtual') {
    const waTickets = queueTickets.filter((t) => t.source === 'whatsapp');
    const walkinTickets = queueTickets.filter((t) => t.source !== 'whatsapp');
    const completed = queueTickets.filter((t) => t.status === 'completed');
    const noShows = queueTickets.filter((t) => t.status === 'no_show');
    const onTheWay = queueTickets.filter((t) => Boolean(t.on_the_way_at));

    const waitMins = queueTickets
      .filter((t) => t.called_at && t.created_at)
      .map((t) => (new Date(t.called_at).getTime() - new Date(t.created_at).getTime()) / 60000)
      .filter((m) => Number.isFinite(m) && m >= 1 && m <= 240);
    const svcMins = queueTickets
      .filter((t) => t.completed_at && t.called_at)
      .map((t) => (new Date(t.completed_at).getTime() - new Date(t.called_at).getTime()) / 60000)
      .filter((m) => Number.isFinite(m) && m >= 5 && m <= 120);

    currentWaitOrDispatchMin = median(waitMins);
    const avgSvc = median(svcMins);
    const finishedTotal = completed.length + noShows.length;
    currentNoShowPct = finishedTotal > 0 ? Math.round((noShows.length / finishedTotal) * 100) : 0;

    verticalMetrics.push(
      {
        label: 'Turnos en fila virtual atendidos',
        value: `${completed.length} / ${queueTickets.length}`,
        detail: `${waTickets.length} anotados solos por WhatsApp · ${walkinTickets.length} walk-in en local`,
      },
      {
        label: 'Espera promedio real en fila',
        value: currentWaitOrDispatchMin ? `${Math.round(currentWaitOrDispatchMin)} min` : 'Sin datos aún',
        detail: avgSvc ? `Duración media por silla: ${Math.round(avgSvc)} min` : 'Medido desde ingreso a fila hasta llamado',
      },
      {
        label: 'Clientes que confirmaron "Voy en camino"',
        value: `${onTheWay.length}`,
        detail: 'Esperaron fuera del local y llegaron a tiempo al sillón',
      },
      {
        label: 'Ausentes (no se presentaron al llamado)',
        value: `${noShows.length} (${currentNoShowPct}%)`,
        detail: 'Lugares liberados automáticamente sin frenar la silla',
      }
    );

    if (baseline.avg_ticket_ars) {
      moneyItems.push(
        { label: `Atenciones completadas en fila (${completed.length} x ${fmtMoney(baseline.avg_ticket_ars)})`, value: fmtMoney(completed.length * baseline.avg_ticket_ars) },
        { label: `Clientes retenidos que confirmaron "Voy en camino" (${onTheWay.length})`, value: fmtMoney(onTheWay.length * baseline.avg_ticket_ars) }
      );
    } else {
      moneyItems.push({ label: 'Cargá tu valor promedio de corte en "Ficha Día 0" para estimar en pesos', value: 'Pendiente' });
    }
  } else if (category.key === 'agenda') {
    const waAps = appointments.filter((a) => a.source === 'whatsapp');
    const confirmedAps = appointments.filter((a) => ['confirmed', 'completed'].includes(a.status));
    const remConfirmed = appointments.filter((a) => Boolean(a.reminder_confirmed_at));
    const noShows = appointments.filter((a) => a.status === 'no_show');
    const evalTotal = confirmedAps.length + noShows.length;
    currentNoShowPct = evalTotal > 0 ? Math.round((noShows.length / evalTotal) * 100) : 0;

    verticalMetrics.push(
      {
        label: 'Turnos / visitas agendados en el período',
        value: `${appointments.length}`,
        detail: `${waAps.length} cerrados de forma automática por WhatsApp · ${confirmedAps.length} confirmados/completados`,
      },
      {
        label: 'Asistencias reconfirmadas por recordatorio automático',
        value: `${remConfirmed.length}`,
        detail: 'Confirmados en 1 toque antes del turno (24 hs / 2 hs)',
      },
      {
        label: 'Tasa real de ausentismo registrada',
        value: `${currentNoShowPct}%`,
        detail: `${noShows.length} ausentes sobre ${evalTotal} turnos cerrados`,
      },
      {
        label: 'Audios y fotos analizados automáticamente',
        value: `${audioCount + imageDocCount}`,
        detail: `${audioCount} notas de voz transcriptas · ${imageDocCount} fotos/documentos leídos`,
      }
    );

    if (baseline.avg_ticket_ars) {
      moneyItems.push(
        { label: `Turnos agendados solos por WhatsApp (${waAps.length} x ${fmtMoney(baseline.avg_ticket_ars)})`, value: fmtMoney(waAps.length * baseline.avg_ticket_ars) },
        { label: `Turnos asegurados por recordatorio (${remConfirmed.length})`, value: fmtMoney(remConfirmed.length * baseline.avg_ticket_ars) }
      );
    } else {
      moneyItems.push({ label: 'Cargá el valor promedio de tu turno/visita en "Ficha Día 0" para estimar en pesos', value: 'Pendiente' });
    }
  } else if (category.key === 'corralon') {
    const quotedConvs = convs.filter((c) => Boolean(c.collected_slots?.pedido_actual)).length;
    verticalMetrics.push(
      {
        label: 'Consultas y presupuestos procesados',
        value: `${totalConvs}`,
        detail: `${quotedConvs} listas con materiales identificados y calculados`,
      },
      {
        label: 'Fotos de listas manuscritas / documentos leídos',
        value: `${imageDocCount}`,
        detail: 'Interpretados con glosario de obra y cruce de catálogo',
      },
      {
        label: 'Audios de clientes / albañiles transcriptos',
        value: `${audioCount}`,
        detail: 'Respondidos sin tener que escuchar audios largos en mostrador',
      },
      {
        label: 'Consultas atendidas fuera de horario comercial',
        value: `${outOfHoursConvs}`,
        detail: 'Presupuestos respondidos a la noche o domingos',
      }
    );

    if (baseline.avg_ticket_ars) {
      const estClosed = Math.max(1, Math.round(quotedConvs * 0.35));
      moneyItems.push(
        { label: `Presupuestos armados en el período (${quotedConvs} listas)`, value: fmtMoney(quotedConvs * baseline.avg_ticket_ars) },
        { label: `Estimación conservadora de cierre (35% · ${estClosed} obras)`, value: fmtMoney(estClosed * baseline.avg_ticket_ars) }
      );
    } else {
      moneyItems.push({ label: 'Cargá un ticket promedio de obra en "Ficha Día 0" para estimar en pesos', value: 'Pendiente' });
    }
  } else {
    verticalMetrics.push(
      {
        label: 'Conversaciones totales gestionadas',
        value: `${totalConvs}`,
        detail: `${userMsgCount} mensajes recibidos · ${aiMsgCount} respuestas enviadas`,
      },
      {
        label: 'Audios y fotos procesados',
        value: `${audioCount + imageDocCount}`,
        detail: `${audioCount} audios · ${imageDocCount} fotos/comprobantes`,
      },
      {
        label: 'Consultas atendidas fuera de horario',
        value: `${outOfHoursConvs}`,
        detail: 'Atención continua de 21 hs a 09 hs y domingos',
      }
    );
    if (baseline.avg_ticket_ars) {
      moneyItems.push({
        label: `Demanda fuera de horario atendida (${outOfHoursConvs} chats · est. 25% cierre)`,
        value: fmtMoney(Math.round(outOfHoursConvs * 0.25) * baseline.avg_ticket_ars),
      });
    }
  }

  // --- Comparativo Antes vs. Después ---
  const beforeAfter = [];
  if (baseline.before_response_min !== null || medianRespSec !== null) {
    beforeAfter.push({
      label: 'Tiempo de primera respuesta WA',
      before: baseline.before_response_min !== null ? `${baseline.before_response_min} min` : 'Sin registrar',
      after: medianRespSec !== null ? fmtDurationSec(medianRespSec) : 'Instantáneo',
    });
  }
  if (baseline.initial_google_rating !== null || baseline.current_google_rating !== null) {
    const bStar = baseline.initial_google_rating !== null
      ? `${baseline.initial_google_rating.toFixed(1)}★ (${baseline.initial_google_reviews ?? '?'} res.)`
      : 'Sin registrar';
    const aStar = baseline.current_google_rating !== null
      ? `${baseline.current_google_rating.toFixed(1)}★ (${baseline.current_google_reviews ?? '?'} res.)`
      : 'Cargar en Ficha';
    beforeAfter.push({ label: 'Reputación en Google Maps', before: bStar, after: aStar });
  }
  if (baseline.before_wait_min !== null || currentWaitOrDispatchMin !== null) {
    beforeAfter.push({
      label: category.key === 'gastronomia' ? 'Tiempo de despacho de cocina' : 'Tiempo de espera en local',
      before: baseline.before_wait_min !== null ? `${baseline.before_wait_min} min` : 'Sin registrar',
      after: currentWaitOrDispatchMin !== null ? `${Math.round(currentWaitOrDispatchMin)} min` : 'En medición',
    });
  }
  if (baseline.before_noshow_pct !== null || currentNoShowPct !== null) {
    beforeAfter.push({
      label: 'Tasa de ausentismo (no se presentaron)',
      before: baseline.before_noshow_pct !== null ? `${baseline.before_noshow_pct}%` : 'Sin registrar',
      after: currentNoShowPct !== null ? `${currentNoShowPct}%` : 'En medición',
    });
  }

  const totalFeedback = revGoodCount + revBadCount;
  const satPct = totalFeedback > 0 ? fmtPct(revGoodCount, totalFeedback) : 'Sin respuestas aún';

  const reputationMetrics = [
    { label: 'Encuestas de satisfacción positivas ("Excelente")', value: `${revGoodCount} (${satPct})` },
    { label: 'Reclamos / mejoras contenidos en privado antes de Google', value: `${privateComplaintsContained}` },
    { label: 'Solicitudes de reseña enviadas a clientes', value: `${reviewsRequestedConvs}` },
    { label: 'Audios y fotos resueltos automáticamente', value: `${audioCount + imageDocCount}` },
  ];

  const summaryCards = [
    {
      label: 'Consultas atendidas',
      value: String(totalConvs),
      detail: `${aiMsgCount} respuestas automáticas`,
    },
    {
      label: 'Fuera de horario',
      value: String(outOfHoursConvs),
      detail: `${fmtPct(outOfHoursConvs, totalConvs)} del total (noche y dom.)`,
    },
    {
      label: 'Autonomía operativa',
      value: `${autonomyPct}%`,
      detail: `${autonomousConvs} sin intervención humana`,
    },
    {
      label: 'Tiempo ahorrado est.',
      value: `${savedHours} hs`,
      detail: medianRespSec !== null ? `Resp. media: ${fmtDurationSec(medianRespSec)}` : 'Menos carga en mostrador',
    },
  ];

  return {
    tenant: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name || tenant.slug,
      vertical: tenant.vertical || 'general',
    },
    vertical_key: category.key,
    vertical_label: category.label,
    period: {
      days: safeDays,
      label: periodLabel,
      since_iso: sinceIso,
    },
    enabled_for_owner: isAnalyticsEnabled(tenant),
    baseline,
    summary_cards: summaryCards,
    before_after: beforeAfter,
    vertical_metrics: verticalMetrics,
    reputation_metrics: reputationMetrics,
    money_estimate: {
      has_data: moneyItems.length > 0,
      items: moneyItems,
    },
  };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await resolveAuthAndTenant(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const url = new URL(request.url);
    const enabled = isAnalyticsEnabled(auth.tenant);

    // Chequeo ultra-rápido para que arm-inbox.js sepa si mostrar el botón Resultados al dueño
    if (url.searchParams.get('check') === '1') {
      return json({
        ok: true,
        enabled,
        is_admin: auth.isAdmin,
        tenant_slug: auth.tenant.slug,
      });
    }

    if (!auth.isAdmin && !enabled) {
      return json({ ok: false, error: 'El módulo Resultados todavía no está habilitado para este negocio.' }, 403);
    }

    const days = Number(url.searchParams.get('days') || 90);
    const showMoney = url.searchParams.get('showMoney') === '1';
    const format = String(url.searchParams.get('format') || 'json').toLowerCase();

    const report = await buildTenantReport(env, auth.tenant, days);

    if (format === 'pdf') {
      const { buffer, filename } = buildResultsPdfBuffer(report, { showMoney });
      return new Response(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'no-store',
          ...CORS_HEADERS,
        },
      });
    }

    return json({
      ok: true,
      is_admin: auth.isAdmin,
      report,
    });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error calculando resultados' }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await resolveAuthAndTenant(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const body = await request.json();
    const { action } = body || {};
    if (!action) return json({ ok: false, error: 'Falta action' }, 400);

    const tenant = auth.tenant;
    const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
    const nowIso = new Date().toISOString();

    // 1. Solo Admin: encender o apagar el módulo Resultados para el dueño de este negocio
    if (action === 'set_visibility') {
      if (!auth.isAdmin) {
        return json({ ok: false, error: 'Solo el administrador puede habilitar o pausar este módulo.' }, 403);
      }
      const enabled = Boolean(body.enabled);
      const nextCfg = {
        ...prevCfg,
        modules_enabled: {
          ...(prevCfg.modules_enabled || {}),
          analytics_report: enabled,
        },
        analytics_report: {
          ...(prevCfg.analytics_report || {}),
          enabled,
          updated_at: nowIso,
        },
      };

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: nextCfg,
        updated_at: nowIso,
      });

      return json({ ok: true, enabled });
    }

    // 2. Guardar Línea Base (Ficha Día 0) — Admin o Dueño si el módulo está habilitado
    if (action === 'save_baseline') {
      if (!auth.isAdmin && !isAnalyticsEnabled(tenant)) {
        return json({ ok: false, error: 'El módulo Resultados no está habilitado.' }, 403);
      }
      const numOrNull = (v, min, max) => {
        if (v === '' || v === null || v === undefined) return null;
        const n = Number(String(v).replace(',', '.'));
        if (!Number.isFinite(n)) return null;
        return Math.min(max, Math.max(min, n));
      };

      const nextBaseline = {
        start_date: String(body.start_date || '').trim().slice(0, 20),
        initial_google_rating: numOrNull(body.initial_google_rating, 1, 5),
        initial_google_reviews: numOrNull(body.initial_google_reviews, 0, 500000),
        current_google_rating: numOrNull(body.current_google_rating, 1, 5),
        current_google_reviews: numOrNull(body.current_google_reviews, 0, 500000),
        before_response_min: numOrNull(body.before_response_min, 0, 10000),
        before_wait_min: numOrNull(body.before_wait_min, 0, 600),
        before_noshow_pct: numOrNull(body.before_noshow_pct, 0, 100),
        avg_ticket_ars: numOrNull(body.avg_ticket_ars, 0, 100000000),
        show_money_default: Boolean(body.show_money_default),
        updated_at: nowIso,
      };

      const nextCfg = {
        ...prevCfg,
        analytics_baseline: nextBaseline,
      };

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: nextCfg,
        updated_at: nowIso,
      });

      return json({ ok: true, baseline: nextBaseline });
    }

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error guardando configuración de Resultados' }, 500);
  }
}
