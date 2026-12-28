// Webhook oficial de Meta WhatsApp Cloud API -> Motor ARM Core v1
import { runArmOrchestrator } from './core.js';

const GRAPH_API_VERSION = 'v22.0';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function verifyMetaSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret) return true;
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
      // Fallback al tenant por defecto
    }
  }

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
    console.error(`Meta Graph API error (${res.status}) to=${payload.to || 'read'}:`, text);
    return { ok: false, status: res.status, text };
  }

  return { ok: true, status: res.status, text };
}

function buildRecipientCandidates(toNumber) {
  const clean = String(toNumber || '').replace(/\D/g, '');
  const list = [clean];

  // Variantes de Argentina en sandbox de Meta: 54911... <-> 5411... <-> 541115...
  if (clean.startsWith('549')) {
    list.push('54' + clean.slice(3));
    if (clean.startsWith('54911') && clean.length === 13) {
      list.push('541115' + clean.slice(5));
    }
  } else if (clean.startsWith('541115') && clean.length === 14) {
    list.push('54911' + clean.slice(6));
    list.push('5411' + clean.slice(6));
  } else if (clean.startsWith('54')) {
    list.push('549' + clean.slice(2));
    if (clean.startsWith('5411') && clean.length === 12) {
      list.push('541115' + clean.slice(4));
    }
  }

  return [...new Set(list)];
}

async function sendWaMessage(phoneNumberId, accessToken, toNumber, messagePayload) {
  const candidates = buildRecipientCandidates(toNumber);

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const result = await waGraphPost(phoneNumberId, accessToken, {
      messaging_product: 'whatsapp',
      to: candidate,
      ...messagePayload,
    });

    if (result.ok) {
      return { ok: true, resolvedTo: candidate };
    }

    // Solo prueba variantes de formato si el rechazo es 131030 (lista de autorizados)
    if (!(result.status === 400 && result.text.includes('131030'))) {
      return { ok: false, resolvedTo: toNumber };
    }
  }

  return { ok: false, resolvedTo: toNumber };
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

  for (let i = 0; i < result.bubbles.length; i++) {
    if (i > 0) await sleep(1200);
    const sent = await sendWaMessage(phoneNumberId, accessToken, targetTo, {
      type: 'text',
      text: { body: result.bubbles[i] },
    });
    if (sent.ok && sent.resolvedTo) targetTo = sent.resolvedTo;
  }

  for (const mediaUrl of result.mediaUrls || []) {
    await sleep(600);
    await sendWaMessage(phoneNumberId, accessToken, targetTo, {
      type: 'image',
      image: { link: mediaUrl },
    });
  }
}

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

  return new Response('OK', { status: 200 });
}
