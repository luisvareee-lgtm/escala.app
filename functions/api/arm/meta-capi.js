// Meta Conversions API (CAPI) — EskalApp ARM v52
// Envía eventos server-side verificados ("Lead" al calificar BANT, "Schedule" al agendar visita)
// para entrenar al algoritmo de Meta Ads a buscar compradores e inversores reales.
// Hashea datos personales con SHA-256 usando Web Crypto API nativa de Cloudflare Workers.

const GRAPH_VERSION = 'v22.0';

async function sha256Hex(value) {
  const clean = String(value || '').trim().toLowerCase();
  if (!clean) return '';
  const bytes = new TextEncoder().encode(clean);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function getMetaCapiConfig(tenant) {
  const cfg = tenant?.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  const capi = cfg.inmo_config?.meta_capi || cfg.meta_capi || {};
  const pixelId = String(capi.pixel_id || '').replace(/\D/g, '').trim();
  const accessToken = String(capi.access_token || '').trim();
  const testEventCode = String(capi.test_event_code || '').trim();
  const enabled = Boolean(capi.enabled && pixelId && accessToken);
  return {
    enabled,
    pixel_id: pixelId,
    access_token: accessToken,
    test_event_code: testEventCode,
    has_token: Boolean(accessToken),
    token_masked: accessToken ? `${accessToken.slice(0, 6)}...${accessToken.slice(-4)}` : '',
  };
}

export async function sendMetaCapiEvent(tenant, {
  eventName = 'Lead',
  eventId = '',
  phone = '',
  fullName = '',
  value = 0,
  currency = 'USD',
  operation = '',
  zone = '',
  propertyTitle = '',
  bantScore = 0,
  sourceUrl = 'https://eskalapp.com/arm-inmo',
} = {}) {
  const cfg = getMetaCapiConfig(tenant);
  if (!cfg.enabled) {
    return { ok: false, skipped: true, reason: 'capi_disabled' };
  }

  const digitsPhone = String(phone || '').replace(/\D/g, '');
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  const firstName = parts[0] || '';
  const lastName = parts.length > 1 ? parts.slice(1).join(' ') : '';

  const [phHash, fnHash, lnHash, countryHash] = await Promise.all([
    digitsPhone ? sha256Hex(digitsPhone) : Promise.resolve(''),
    firstName ? sha256Hex(firstName) : Promise.resolve(''),
    lastName ? sha256Hex(lastName) : Promise.resolve(''),
    sha256Hex(String(tenant?.country || 'ar').toLowerCase()),
  ]);

  const userData = {};
  if (phHash) userData.ph = [phHash];
  if (fnHash) userData.fn = [fnHash];
  if (lnHash) userData.ln = [lnHash];
  if (countryHash) userData.country = [countryHash];

  const finalEventId = eventId || `arm_${eventName.toLowerCase()}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const numericVal = Number(value);
  const safeVal = Number.isFinite(numericVal) && numericVal > 0 ? Math.round(numericVal) : 0;
  const safeCurrency = ['USD', 'ARS', 'PYG'].includes(String(currency || '').toUpperCase())
    ? String(currency).toUpperCase()
    : 'USD';

  const payload = {
    data: [
      {
        event_name: eventName,
        event_time: Math.floor(Date.now() / 1000),
        event_id: finalEventId,
        action_source: 'chat',
        event_source_url: sourceUrl,
        user_data: userData,
        custom_data: {
          ...(safeVal > 0 ? { value: safeVal, currency: safeCurrency } : {}),
          content_category: operation || 'real_estate',
          content_name: String(propertyTitle || zone || tenant?.name || 'Propiedad').slice(0, 120),
          bant_score: Number(bantScore || 0),
        },
      },
    ],
    ...(cfg.test_event_code ? { test_event_code: cfg.test_event_code } : {}),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(cfg.pixel_id)}/events?access_token=${encodeURIComponent(cfg.access_token)}`,
      {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
    const txt = await res.text();
    let parsed = {};
    try { parsed = txt ? JSON.parse(txt) : {}; } catch {}
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: parsed?.error?.message || txt.slice(0, 200),
      };
    }
    return {
      ok: true,
      event_id: finalEventId,
      event_name: eventName,
      events_received: parsed?.events_received ?? 1,
      sent_at: new Date().toISOString(),
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'Timeout consultando Meta CAPI' : (err?.message || 'Error de red Meta CAPI'),
    };
  } finally {
    clearTimeout(timer);
  }
}
