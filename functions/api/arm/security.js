// Módulo Central de Seguridad EskalApp ARM (v49)
// - Comparación en tiempo constante (anti timing-attack) para claves, tokens HMAC y firmas
// - Validación estricta de UUID, slugs y sanitización anti-inyección de filtros PostgREST
// - Verificación de titularidad de teléfono (anti-IDOR entre clientes)
// - Limpieza de etiquetas internas falsificadas en mensajes de texto plano
// - Headers de seguridad HTTP y CORS controlado por origen

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
const ALLOWED_ORIGIN_RE = /^https:\/\/(?:[a-z0-9-]+\.)?(?:eskalapp\.com|pages\.dev)$|^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

// Etiquetas internas que SOLO puede emitir el webhook cuando Meta entrega un botón/lista/flow real
const INTERNAL_CONTROL_TAG_RE = /\[(?:q_way|q_cancel|q_status|q_barber|slot_iso|confirm_ap|change_ap|rem_ok|rem_resched|res_pick|tbl_ok|tbl_more|tbl_help|wa_flow_submit):[^\]]*\]|\[(?:rev_good|rev_bad)\]/gi;

// Límite liviano en memoria por isolate contra fuerza bruta de claves o PIN diario
const _failBucket = new Map();

export function timingSafeEqualStr(a, b) {
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  if (!sa || !sb) return false;
  const enc = new TextEncoder();
  const ba = enc.encode(sa);
  const bb = enc.encode(sb);
  const maxLen = Math.max(ba.length, bb.length);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (ba[i] || 0) ^ (bb[i] || 0);
  }
  return diff === 0;
}

export function isValidUuid(value) {
  return UUID_RE.test(String(value || '').trim());
}

export function isValidSlug(value) {
  return SLUG_RE.test(String(value || '').trim());
}

export function sanitizePostgrestToken(value, maxLen = 80) {
  return String(value ?? '')
    .replace(/[*(),."'\\;%]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function stripInjectedControlTags(text) {
  return String(text ?? '')
    .replace(INTERNAL_CONTROL_TAG_RE, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function canonicalPhoneTail(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 7) return digits;
  // En Argentina un mismo celular puede figurar como 54911..., 5411... o 541115...
  // Normalizamos a los últimos 10 dígitos (código de área + número local sin 15/9)
  if (digits.startsWith('549') && digits.length >= 12) return digits.slice(3);
  if (digits.startsWith('54') && digits.length === 14 && digits.slice(4, 6) === '15') {
    return digits.slice(2, 4) + digits.slice(6);
  }
  if (digits.startsWith('54') && digits.length >= 11) return digits.slice(2);
  return digits.slice(-10);
}

export function phonesMatch(phoneA, phoneB) {
  const a = canonicalPhoneTail(phoneA);
  const b = canonicalPhoneTail(phoneB);
  if (!a || !b || a.length < 7 || b.length < 7) return false;
  return a === b || a.slice(-8) === b.slice(-8);
}

export function getClientIp(request) {
  return String(
    request?.headers?.get('cf-connecting-ip') ||
    request?.headers?.get('x-forwarded-for')?.split(',')[0] ||
    'unknown'
  ).trim().slice(0, 64);
}

export function checkRateLimit(bucketKey, maxAttempts = 12, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const entry = _failBucket.get(bucketKey);
  if (!entry || now > entry.resetAt) {
    return { allowed: true, remaining: maxAttempts, retryAfterSec: 0 };
  }
  if (entry.count >= maxAttempts) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  return { allowed: true, remaining: maxAttempts - entry.count, retryAfterSec: 0 };
}

export function recordRateLimitHit(bucketKey, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  // Limpieza oportunista para evitar crecimiento de memoria
  if (_failBucket.size > 400) {
    for (const [k, v] of _failBucket.entries()) {
      if (now > v.resetAt) _failBucket.delete(k);
    }
  }
  const entry = _failBucket.get(bucketKey);
  if (!entry || now > entry.resetAt) {
    _failBucket.set(bucketKey, { count: 1, resetAt: now + windowMs });
  } else {
    entry.count += 1;
  }
}

export function clearRateLimit(bucketKey) {
  _failBucket.delete(bucketKey);
}

export function getSecurityCorsHeaders(request, methods = 'GET, POST, OPTIONS', extraHeaders = 'Content-Type, x-arm-key, x-arm-tenant') {
  const origin = String(request?.headers?.get('Origin') || '').trim();
  const allowedOrigin = origin && ALLOWED_ORIGIN_RE.test(origin)
    ? origin
    : 'https://eskalapp.com';

  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': extraHeaders,
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
  };
}

export function extractOrderEtaInfo(notes) {
  const m = String(notes || '').match(/\[ETA:(\d{1,3})m\|(\d{2}:\d{2})\]/);
  if (!m) return { eta_minutes: null, eta_ready_at: '' };
  return { eta_minutes: Number(m[1]), eta_ready_at: m[2] };
}

export function sanitizePublicTableOrder(ord) {
  if (!ord) return null;
  const eta = extractOrderEtaInfo(ord.notes);
  const safeItems = Array.isArray(ord.items)
    ? ord.items.slice(0, 40).map((it) => ({
        qty: Math.max(1, Math.round(Number(it.qty) || 1)),
        name: String(it.name || '').slice(0, 120),
        unit_price: Number(it.unit_price || 0),
        line_total: Number(it.line_total || 0),
      }))
    : [];
  const couponMatch = String(ord.notes || '').match(/Cupón\s+([A-Z0-9_-]{2,24})/i);
  return {
    id: ord.id,
    order_number: ord.order_number,
    order_status: ord.order_status,
    payment_status: ord.payment_status,
    fraud_status: ord.fraud_status,
    subtotal: ord.subtotal ?? ord.total_amount,
    discount_amount: Number(ord.discount_amount || 0),
    coupon_code: couponMatch ? couponMatch[1].toUpperCase() : '',
    total_amount: ord.total_amount,
    currency: ord.currency,
    items_summary: ord.items_summary,
    items: safeItems,
    eta_minutes: eta.eta_minutes,
    eta_ready_at: eta.eta_ready_at,
    created_at: ord.created_at,
  };
}

export function generateSecurePanelKey(prefix = 'pk') {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${hex}`;
}

export function sanitizeHttpsUrlList(urls, maxCount = 4) {
  if (!Array.isArray(urls)) return [];
  const clean = [];
  for (const raw of urls) {
    const u = String(raw || '').trim();
    if (/^https:\/\/[^\s"'<>]+$/i.test(u)) {
      clean.push(u.slice(0, 500));
    }
    if (clean.length >= maxCount) break;
  }
  return [...new Set(clean)];
}
