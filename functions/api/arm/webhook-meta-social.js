import { timingSafeEqualStr, stripInjectedControlTags } from './security.js';
// Webhook Omnicanal Meta (Instagram DM + Facebook Messenger) -> ARM Core v3.8 (Fase 4 + Historias IG Visuales - v36)
// Conecta IG DM y FB Messenger al MISMO cerebro (core.js), misma agenda (arm_appointments) y mismo /arm-inbox
// sin mezclar rubros ni requerir plataformas externas.

import { runArmOrchestrator } from './core.js';

const GRAPH_API_VERSION = 'v22.0';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function verifyMetaSignature(rawBody, signatureHeader, appSecret, requireSecret = false) {
  if (!appSecret) {
    if (requireSecret) return false;
    console.warn('[SECURITY] WA_APP_SECRET no configurado en Cloudflare Pages: activalo para validar firmas de Meta.');
    return true;
  }
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;

  const expectedHex = signatureHeader.slice(7).trim().toLowerCase();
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

  return timingSafeEqualStr(actualHex, expectedHex);
}

async function sbGet(env, path) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) return null;
  try {
    const res = await fetchWithTimeout(`${baseUrl}/rest/v1/${path}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    }, 5000);
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

async function resolveTenantBySocialId(env, channel, recipientId) {
  const defaultSlug = env.WA_DEFAULT_TENANT_SLUG || 'corralon-piloto-sur';
  const col = channel === 'instagram' ? 'ig_account_id' : 'fb_page_id';

  try {
    if (recipientId) {
      // 1) Buscar por columna dedicada (si se corrió 009_arm_omnichannel_flows.sql)
      const direct = await sbGet(
        env,
        `arm_tenants?select=id,slug,meta_page_access_token,agent_config&${col}=eq.${encodeURIComponent(recipientId)}&is_active=eq.true&limit=1`
      );
      if (direct?.[0]?.slug) {
        const sc = direct[0].agent_config?.social_channels || {};
        return {
          tenantId: direct[0].id,
          tenantSlug: direct[0].slug,
          socialConfig: sc,
          accessToken:
            direct[0].meta_page_access_token ||
            sc.page_access_token ||
            env.META_PAGE_ACCESS_TOKEN ||
            env.WA_ACCESS_TOKEN,
        };
      }

      // 2) Respaldo: buscar en agent_config.social_channels (si aún no se corrió 009 SQL)
      const allActive = (await sbGet(env, 'arm_tenants?select=id,slug,agent_config&is_active=eq.true&limit=50')) || [];
      const matched = allActive.find((t) => {
        const sc = t.agent_config?.social_channels || {};
        return String(sc[col] || '').trim() === String(recipientId).trim();
      });
      if (matched) {
        const sc = matched.agent_config?.social_channels || {};
        return {
          tenantId: matched.id,
          tenantSlug: matched.slug,
          socialConfig: sc,
          accessToken:
            sc.page_access_token ||
            env.META_PAGE_ACCESS_TOKEN ||
            env.WA_ACCESS_TOKEN,
        };
      }
    }
  } catch {}

  return {
    tenantId: null,
    tenantSlug: defaultSlug,
    socialConfig: {},
    accessToken: env.META_PAGE_ACCESS_TOKEN || env.WA_ACCESS_TOKEN || '',
  };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function downloadSocialAttachment(url, fallbackMime = 'image/jpeg') {
  try {
    const res = await fetchWithTimeout(url, { method: 'GET' }, 6000);
    if (!res.ok) return { ok: false, error: `http_${res.status}` };
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 6 * 1024 * 1024) return { ok: false, error: 'too_large' };
    const mime = String(res.headers.get('content-type') || fallbackMime).split(';')[0].trim().toLowerCase();
    return { ok: true, mimeType: mime || fallbackMime, base64: arrayBufferToBase64(buf) };
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'timeout' : 'exception' };
  }
}

function translateSocialReplyPayload(rawPayload, fallbackTitle = '') {
  const id = String(rawPayload || '').trim();
  const title = String(fallbackTitle || '').trim();
  if (id.startsWith('slot|')) return `Elijo el horario ${title} [slot_iso:${id.slice(5).trim()}]`;
  if (id.startsWith('confirm_ap|')) return `Confirmo mi turno [confirm_ap:${id.slice(11).trim()}]`;
  if (id.startsWith('change_ap|')) return `Prefiero elegir otro horario [change_ap:${id.slice(10).trim()}]`;
  if (id.startsWith('rem_ok|')) return `Confirmo asistencia [rem_ok:${id.slice(7).trim()}]`;
  if (id.startsWith('rem_resched|')) return `Necesito reprogramar mi turno [rem_resched:${id.slice(12).trim()}]`;
  if (id.startsWith('res|')) return `Elijo ${id.slice(4).trim() || title} [res_pick:${id.slice(4).trim() || title}]`;
  if (id.startsWith('rev_good|')) return 'Excelente atención [rev_good]';
  if (id.startsWith('rev_bad|')) return 'Se puede mejorar [rev_bad]';
  return title || id;
}

// Convierte payloads interactivos de core.js (WhatsApp format) a Quick Replies / texto nativo de Instagram DM & Messenger
function convertInteractiveForSocial(interactive) {
  if (!interactive || typeof interactive !== 'object') return null;

  // 1) Botones rápidos (Confirmar turno / Cambiar horario / Reseñas) -> Quick Replies nativos
  if (interactive.type === 'button') {
    const btns = Array.isArray(interactive.action?.buttons) ? interactive.action.buttons : [];
    const quickReplies = btns
      .slice(0, 13)
      .map((b) => ({
        content_type: 'text',
        title: String(b?.reply?.title || '').slice(0, 20),
        payload: String(b?.reply?.id || '').slice(0, 200),
      }))
      .filter((q) => q.title && q.payload);

    return {
      text: String(interactive.body?.text || 'Elegí una opción:').replace(/\*/g, ''),
      ...(quickReplies.length ? { quick_replies: quickReplies } : {}),
    };
  }

  // 2) Lista de horarios o recursos -> Quick Replies nativos (hasta 10 chips tocables dentro de IG DM / Messenger)
  if (interactive.type === 'list') {
    const sections = Array.isArray(interactive.action?.sections) ? interactive.action.sections : [];
    const quickReplies = [];
    for (const sec of sections) {
      const dayPrefix = String(sec.title || '').split(' ')[0]; // ej: "Mié"
      for (const row of sec.rows || []) {
        if (quickReplies.length >= 10) break;
        const isSlot = String(row.id || '').startsWith('slot|');
        const label = isSlot
          ? `${dayPrefix} ${String(row.title || '').replace(/\s*hs$/i, '')}`.trim().slice(0, 20)
          : String(row.title || '').slice(0, 20);
        quickReplies.push({
          content_type: 'text',
          title: label,
          payload: String(row.id || '').slice(0, 200),
        });
      }
    }
    return {
      text: String(interactive.body?.text || 'Tocá una opción disponible:').replace(/\*/g, ''),
      ...(quickReplies.length ? { quick_replies: quickReplies } : {}),
    };
  }

  // 3) CTA URL (seña Mercado Pago o link Google Reviews) -> Texto limpio con enlace directo clickeable
  if (interactive.type === 'cta_url') {
    const url = String(interactive.action?.parameters?.url || '').trim();
    const label = String(interactive.action?.parameters?.display_text || 'Abrir enlace').trim();
    const body = String(interactive.body?.text || '').replace(/\*/g, '').trim();
    return {
      text: `${body}\n\n👉 ${label}: ${url}`.trim(),
    };
  }

  return null;
}

export async function sendSocialReply(accessToken, recipientId, messageObj) {
  if (!accessToken || !recipientId || !messageObj) return { ok: false, error: 'missing_params' };
  try {
    const res = await fetchWithTimeout(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/me/messages?access_token=${encodeURIComponent(accessToken)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: { id: recipientId },
          messaging_type: 'RESPONSE',
          message: messageObj,
        }),
      },
      6000
    );
    const txt = await res.text();
    if (!res.ok) {
      console.error(`Meta Social Send error (${res.status}):`, txt.slice(0, 220));
      return { ok: false, status: res.status, error: txt.slice(0, 220) };
    }
    let parsed = {};
    try { parsed = txt ? JSON.parse(txt) : {}; } catch {}
    return { ok: true, messageId: parsed?.message_id || null };
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'timeout' : err?.message };
  }
}

export async function sendPrivateReplyToComment(accessToken, commentId, bodyText) {
  if (!accessToken || !commentId || !bodyText) return { ok: false, error: 'missing_params' };
  try {
    const res = await fetchWithTimeout(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/me/messages?access_token=${encodeURIComponent(accessToken)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: { comment_id: String(commentId).trim() },
          message: { text: String(bodyText).slice(0, 1000) },
        }),
      },
      6500
    );
    const txt = await res.text();
    if (!res.ok) {
      console.error(`Meta Private Reply error (${res.status}):`, txt.slice(0, 220));
      return { ok: false, status: res.status, error: txt.slice(0, 220) };
    }
    let parsed = {};
    try { parsed = txt ? JSON.parse(txt) : {}; } catch {}
    return { ok: true, messageId: parsed?.message_id || null };
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'timeout' : err?.message };
  }
}

export async function replyPublicComment(accessToken, channel, commentId, replyText) {
  const cleanText = String(replyText || '').trim();
  if (!accessToken || !commentId || !cleanText) return { ok: false, skipped: true };
  const edge = channel === 'instagram' ? 'replies' : 'comments';
  try {
    const res = await fetchWithTimeout(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(commentId)}/${edge}?access_token=${encodeURIComponent(accessToken)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: cleanText.slice(0, 300) }),
      },
      6000
    );
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

function normCommentText(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function shouldTriggerCommentDm(commentText, socialConfig = {}) {
  if (socialConfig.comments_enabled === false) return false;
  const clean = normCommentText(commentText);
  if (!clean) return false;

  const keywords = Array.isArray(socialConfig.comment_keywords)
    ? socialConfig.comment_keywords.map(normCommentText).filter(Boolean)
    : [];

  if (keywords.length > 0) {
    return keywords.some((kw) => clean.includes(kw));
  }

  // Sin palabras clave fijas: ignorar comentarios de solo emojis o <2 letras; activar en consultas/interés real
  const alphaOnly = clean.replace(/[^a-z0-9]/g, '');
  if (alphaOnly.length < 2) return false;
  return true;
}

async function processSocialComment(env, channel, entryId, change) {
  const field = String(change?.field || '').toLowerCase();
  const val = change?.value || {};
  let commentId = '';
  let commentText = '';
  let fromId = '';
  let fromName = '';

  if (channel === 'instagram' && field === 'comments') {
    commentId = String(val.id || '').trim();
    commentText = String(val.text || '').trim();
    fromId = String(val.from?.id || '').trim();
    fromName = String(val.from?.username || '').trim();
  } else if (channel === 'messenger' && field === 'feed' && val.item === 'comment' && val.verb === 'add') {
    commentId = String(val.comment_id || '').trim();
    commentText = String(val.message || '').trim();
    fromId = String(val.from?.id || '').trim();
    fromName = String(val.from?.name || '').trim();
  } else {
    return;
  }

  if (!commentId || !commentText || !fromId) return;
  if (fromId === String(entryId || '').trim()) return; // Anti-eco propio

  const tenant = await resolveTenantBySocialId(env, channel, entryId);
  const sc = tenant.socialConfig || {};
  if (!tenant.accessToken) return;
  if (fromId === String(sc.ig_account_id || '').trim() || fromId === String(sc.fb_page_id || '').trim()) return;

  if (!shouldTriggerCommentDm(commentText, sc)) return;

  const cleanComment = stripInjectedControlTags(commentText);
  const channelLabel = channel === 'instagram' ? 'Instagram' : 'Facebook';
  const authorHint = fromName ? ` (${channel === 'instagram' ? '@' : ''}${fromName})` : '';
  const promptInput = `[Comentario en publicación/reel de ${channelLabel}${authorHint}]: ${cleanComment}`;

  let result;
  try {
    result = await runArmOrchestrator(env, {
      tenantSlug: tenant.tenantSlug,
      channel,
      externalUserId: fromId,
      waMessageId: `comment_${commentId}`,
      userMessage: promptInput,
      mediaType: 'text',
      skipBurstWait: true,
    });
  } catch (err) {
    console.error(`Error procesando comentario (${channel}):`, err);
    return;
  }

  if (!result || result.skipped) return;

  // Meta Private Reply admite 1 mensaje privado por comentario: consolidamos las burbujas en un DM claro
  const bubbles = Array.isArray(result.bubbles)
    ? result.bubbles.map((b) => String(b || '').replace(/\*\*/g, '').trim()).filter(Boolean)
    : [];
  const dmText = bubbles.join('\n\n').trim()
    || '¡Hola! Gracias por tu comentario. Te escribo por privado para pasarte toda la info, ¿qué estás buscando exactamente?';

  const dmRes = await sendPrivateReplyToComment(tenant.accessToken, commentId, dmText);

  // Si está configurada una respuesta pública corta (ej. "¡Te escribí por privado!"), publicarla en el post
  const publicAck = String(sc.public_comment_reply || '').trim();
  if (dmRes.ok && publicAck) {
    await replyPublicComment(tenant.accessToken, channel, commentId, publicAck).catch(() => {});
  }
}

async function processSocialEvent(env, channel, entryId, event) {
  // Ignorar ecos propios, lecturas y entregas
  if (!event || event.message?.is_echo || event.delivery || event.read || event.reaction) return;

  const senderId = String(event.sender?.id || '').trim();
  const recipientId = String(event.recipient?.id || entryId || '').trim();
  if (!senderId || senderId === recipientId) return;

  let userText = '';
  let mediaType = 'text';
  let mediaAttachment = null;
  let msgId = String(event.message?.mid || event.postback?.mid || '').trim() || null;

  if (event.postback?.payload) {
    userText = translateSocialReplyPayload(event.postback.payload, event.postback.title || '');
  } else if (event.message?.quick_reply?.payload) {
    userText = translateSocialReplyPayload(event.message.quick_reply.payload, event.message.text || '');
  } else if (event.message?.text) {
    userText = stripInjectedControlTags(String(event.message.text).trim());
  }

  // Soportar fotos, audios y RESPUESTAS A HISTORIAS DE INSTAGRAM (reply_to.story.url / story_mention / share)
  const attachments = Array.isArray(event.message?.attachments) ? event.message.attachments : [];
  const firstAtt = attachments.find((a) => ['image', 'audio'].includes(a?.type) && a?.payload?.url);
  const storyReplyUrl = String(event.message?.reply_to?.story?.url || '').trim();
  const storyAtt = !firstAtt
    ? attachments.find((a) => ['story_mention', 'share', 'ig_reel'].includes(a?.type) && a?.payload?.url)
    : null;

  if (firstAtt) {
    mediaType = firstAtt.type;
    const dl = await downloadSocialAttachment(
      firstAtt.payload.url,
      firstAtt.type === 'audio' ? 'audio/mp4' : 'image/jpeg'
    );
    mediaAttachment = {
      type: firstAtt.type,
      mimeType: dl.ok ? dl.mimeType : (firstAtt.type === 'audio' ? 'audio/mp4' : 'image/jpeg'),
      base64: dl.ok ? dl.base64 : null,
      caption: userText,
      error: dl.ok ? null : dl.error,
    };
  } else if (storyReplyUrl || storyAtt?.payload?.url) {
    const storyUrl = storyReplyUrl || storyAtt.payload.url;
    const dl = await downloadSocialAttachment(storyUrl, 'image/jpeg');
    const isVisualStory = dl.ok && (dl.mimeType.startsWith('image/') || dl.mimeType === 'application/octet-stream');
    const prefix = storyReplyUrl
      ? '[Respondió a una Historia de Instagram]'
      : '[Compartió una Historia / Publicación de Instagram]';
    if (isVisualStory) {
      mediaType = 'image';
      mediaAttachment = {
        type: 'image',
        mimeType: dl.mimeType.startsWith('image/') ? dl.mimeType : 'image/jpeg',
        base64: dl.base64,
        caption: `${prefix}${userText ? ` ${userText}` : ''}`.trim(),
        error: null,
      };
    } else {
      userText = `${prefix}${userText ? `: ${userText}` : ' (video o enlace de historia)'}`.trim();
    }
  }

  if (!userText && !mediaAttachment) return;

  const tenant = await resolveTenantBySocialId(env, channel, recipientId);
  if (!tenant.accessToken) {
    console.error(`Falta META_PAGE_ACCESS_TOKEN para ${channel} (${tenant.tenantSlug})`);
    return;
  }

  let result;
  try {
    result = await runArmOrchestrator(env, {
      tenantSlug: tenant.tenantSlug,
      channel, // 'instagram' | 'messenger'
      externalUserId: senderId,
      waMessageId: msgId,
      userMessage: userText,
      mediaType,
      mediaAttachment,
      skipBurstWait: true,
    });
  } catch (err) {
    console.error(`Error en runArmOrchestrator (${channel}):`, err);
    await sendSocialReply(tenant.accessToken, senderId, {
      text: 'Dame un minutito que se me trabó el sistema, ya te respondo bien 👍',
    });
    return;
  }

  if (!result || result.skipped) return;

  const bubbles = Array.isArray(result.bubbles)
    ? result.bubbles.map((b) => String(b || '').replace(/\*\*/g, '').trim()).filter(Boolean)
    : [];

  for (let i = 0; i < bubbles.length; i++) {
    if (i > 0) await sleep(450);
    await sendSocialReply(tenant.accessToken, senderId, { text: bubbles[i] });
  }

  const socialInteractive = convertInteractiveForSocial(result.interactivePayload);
  if (socialInteractive) {
    if (bubbles.length > 0) await sleep(300);
    await sendSocialReply(tenant.accessToken, senderId, socialInteractive);
  }

  const socialSecondary = convertInteractiveForSocial(result.secondaryInteractivePayload);
  if (socialSecondary) {
    await sleep(300);
    await sendSocialReply(tenant.accessToken, senderId, socialSecondary);
  }

  for (const mediaUrl of result.mediaUrls || []) {
    await sleep(350);
    await sendSocialReply(tenant.accessToken, senderId, {
      attachment: { type: 'image', payload: { url: mediaUrl, is_reusable: true } },
    });
  }
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');
  const expected = env.META_SOCIAL_VERIFY_TOKEN || env.WA_VERIFY_TOKEN;

  if (mode === 'subscribe' && token && expected && token === expected) {
    return new Response(challenge, { status: 200 });
  }
  return new Response('Forbidden', { status: 403 });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const rawBody = await request.text();
  const sig = request.headers.get('x-hub-signature-256');
  const appSecret = env.META_SOCIAL_APP_SECRET || env.WA_APP_SECRET;

  const isValid = await verifyMetaSignature(rawBody, sig, appSecret, env.WA_REQUIRE_SIGNATURE === 'true');
  if (!isValid) return new Response('Invalid signature', { status: 401 });

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response('Bad Request', { status: 400 });
  }

  const obj = String(payload.object || '').toLowerCase();
  if (obj !== 'instagram' && obj !== 'page') {
    return new Response('Ignored', { status: 200 });
  }

  const channel = obj === 'instagram' ? 'instagram' : 'messenger';
  const tasks = [];

  for (const entry of payload.entry || []) {
    const entryId = entry.id || '';
    const messagingList = Array.isArray(entry.messaging) ? entry.messaging : [];
    for (const ev of messagingList) {
      tasks.push(
        processSocialEvent(env, channel, entryId, ev).catch((err) => {
          console.error(`Error procesando ${channel}:`, err);
        })
      );
    }
    const changesList = Array.isArray(entry.changes) ? entry.changes : [];
    for (const ch of changesList) {
      tasks.push(
        processSocialComment(env, channel, entryId, ch).catch((err) => {
          console.error(`Error procesando comentario ${channel}:`, err);
        })
      );
    }
  }

  if (tasks.length > 0) {
    context.waitUntil(Promise.all(tasks));
  }

  return new Response('OK', { status: 200 });
}
