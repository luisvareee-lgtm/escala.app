// Webhook oficial de Meta WhatsApp Cloud API -> Motor ARM Core v1 (con fallback 549 <-> 54 para Argentina)
import { runArmOrchestrator } from './core.js';

const GRAPH_API_VERSION = 'v22.0';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function verifyMetaSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret) return true; // Opcional en pruebas iniciales
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;

  const expectedHex = signatureHeader.slice(7);
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(appSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuffer = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  const actualHex = Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  return actualHex === expectedHex;
}

async function resolveTenantByPhoneId(env, phoneNumberId) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

  // 1) Busca el tenant asignado a ese Phone Number ID en Supabase (multi-tenant)
  if (baseUrl && serviceKey && phoneNumberId) {
    try {
      const qs = new URLSearchParams({
        select: 'slug,wa_access_token',
        wa_phone_number_id: `eq.${phoneNumberId}`,
        is_active: 'eq.true',
        limit: '1',
      });
      const res = await fetch(`${baseUrl}/rest/v1/arm_tenants?${qs}`, {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
        },
      });
      if (res.ok) {
        const rows = await res.json();
        if (rows?.[0]?.slug) {
          return {
            tenantSlug: rows[0].slug,
            accessToken: rows[0].wa_access_token || env.WA_ACCESS_TOKEN,
          };
        }
      }
    } catch {
      // Si todavía no se creó la columna wa_phone_number_id, cae al tenant por defecto
    }
  }

  // 2) Respaldo para el piloto inicial
  return {
    tenantSlug: env.WA_DEFAULT_TENANT_SLUG || 'corralon-piloto-sur',
    accessToken: env.WA_ACCESS_TOKEN,
  };
}

async function waGraphPost(phoneNumberId, accessToken, payload) {
  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const text = await res.text();
  if (!res.ok) {
    console.error(`Meta Graph API error (${res.status}):`, text);
    return { ok: false, status: res.status, text };
  }

  return { ok: true, status: res.status, text };
}

async function sendWaMessage(phoneNumberId, accessToken, toNumber, messagePayload) {
  let result = await waGraphPost(phoneNumberId, accessToken, {
    messaging_product: 'whatsapp',
    to: toNumber,
    ...messagePayload,
  });

  // Fallback automático de Argentina (549... <-> 54...) ante rechazo 400 de Meta
  if (!result.ok && result.status === 400) {
    let altNumber = null;
    if (toNumber.startsWith('549')) {
      altNumber = '54' + toNumber.slice(3);
    } else if (toNumber.startsWith('54')) {
      altNumber = '549' + toNumber.slice(2);
    }

    if (altNumber) {
      result = await waGraphPost(phoneNumberId, accessToken, {
        messaging_product: 'whatsapp',
        to: altNumber,
        ...messagePayload,
      });
      if (result.ok) {
        return { ok: true, resolvedTo: altNumber };
      }
    }
  }

  return { ok: result.ok, resolvedTo: toNumber };
}

function extractIncomingText(msg) {
  if (msg.type === 'text') return msg.text?.body?.trim() || '';
  if (msg.type === 'button') return msg.button?.text?.trim() || '';
  if (msg.type === 'interactive') {
    return (
      msg.interactive?.button_reply?.title ||
      msg.interactive?.list_reply?.title ||
      ''
    ).trim();
  }
  if (msg.type === 'audio') {
    return '[El cliente envió una nota de voz. Avisale amablemente que por ahora solo podés leer mensajes escritos y pedile que te lo escriba en dos líneas.]';
  }
  if (msg.type === 'image' || msg.type === 'document') {
    const caption = msg[msg.type]?.caption?.trim();
    return caption
      ? `[El cliente adjuntó un archivo/imagen con el texto: "${caption}". Si parece un comprobante o lista compleja, evaluá derivar a humano.]`
      : '[El cliente envió una imagen o documento sin texto. Si es un comprobante de pago o una lista de materiales en foto, avisale que se lo pasás a un asesor humano y usá escalate_to_human.]';
  }
  return '';
}

async function processWhatsAppMessage(env, phoneNumberId, msg) {
  const userMessage = extractIncomingText(msg);
  if (!userMessage || !msg.from) return;

  const { tenantSlug, accessToken } = await resolveTenantByPhoneId(env, phoneNumberId);
  if (!accessToken) {
    console.error('Falta WA_ACCESS_TOKEN en Cloudflare o en el tenant');
    return;
  }

  // Marca el mensaje como leído (doble tilde azul)
  await waGraphPost(phoneNumberId, accessToken, {
    messaging_product: 'whatsapp',
    status: 'read',
    message_id: msg.id,
  }).catch(() => {});

  const result = await runArmOrchestrator(env, {
    tenantSlug,
    channel: 'whatsapp',
    externalUserId: msg.from,
    waMessageId: msg.id,
    userMessage,
  });

  if (result.skipped) return;

  let targetTo = msg.from;

  // Envía cada burbuja con pausa humana de 1.2 segundos
  for (let i = 0; i < result.bubbles.length; i++) {
    if (i > 0) await sleep(1200);
    const sent = await sendWaMessage(phoneNumberId, accessToken, targetTo, {
      type: 'text',
      text: { body: result.bubbles[i] },
    });
    if (sent.resolvedTo) targetTo = sent.resolvedTo;
  }

  // Envía fotos verificadas si el agente llamó a send_verified_media
  for (const mediaUrl of result.mediaUrls || []) {
    await sleep(600);
    await sendWaMessage(phoneNumberId, accessToken, targetTo, {
      type: 'image',
      image: { link: mediaUrl },
    });
  }
}

// GET: Verificación inicial del Webhook desde Meta Developers
export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');

  if (mode === 'subscribe' && token && token === env.WA_VERIFY_TOKEN) {
    return new Response(challenge, { status: 200 });
  }

  return new Response('Forbidden', { status: 403 });
}

// POST: Recepción de mensajes entrantes de WhatsApp
export async function onRequestPost(context) {
  const { request, env } = context;
  const rawBody = await request.text();

  const sig = request.headers.get('x-hub-signature-256');
  const isValid = await verifyMetaSignature(rawBody, sig, env.WA_APP_SECRET);
  if (!isValid) {
    return new Response('Invalid signature', { status: 401 });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response('Bad Request', { status: 400 });
  }

  if (payload.object !== 'whatsapp_business_account') {
    return new Response('Ignored', { status: 200 });
  }

  const tasks = [];
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      const messages = value?.messages || [];

      for (const msg of messages) {
        tasks.push(
          processWhatsAppMessage(env, phoneNumberId, msg).catch((err) => {
            console.error('Error procesando mensaje WA:', err);
          })
        );
      }
    }
  }

  if (tasks.length > 0) {
    context.waitUntil(Promise.all(tasks));
  }

  // Responder 200 inmediato evita timeouts y reintentos de Meta
  return new Response('OK', { status: 200 });
}
