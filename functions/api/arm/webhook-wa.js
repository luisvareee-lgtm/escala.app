import { timingSafeEqualStr, stripInjectedControlTags } from './security.js';
// Webhook oficial de Meta WhatsApp Cloud API -> ARM Core v2.10 (Documentos PDF Presupuestos + Fila Virtual) (Multi-Rubro + Multimodal + Debounce + Timeouts estrictos + Fallback rápido a texto)
import { runArmOrchestrator } from './core.js';
import { cleanTextForSpeech, shouldSendAsVoice, synthesizeSpeech, uploadWaMedia } from './tts.js';
import { enqueueAndWaitForBurst, releaseTurnLock } from './debounce.js';

const GRAPH_API_VERSION = 'v22.0';
const MAX_MEDIA_BYTES = 7 * 1024 * 1024; // 7 MB límite seguro para Cloudflare Workers
const TEXT_DEBOUNCE_MS = 5000;  // 5s para agrupar listas escritas en varios mensajes
const MEDIA_DEBOUNCE_MS = 350;  // 350ms para audios/fotos (arranca casi al instante)
const TTS_TIMEOUT_MS = 5500;    // Si ElevenLabs tarda >5.5s, sale en texto al toque
const UPLOAD_TIMEOUT_MS = 4500; // Si subir el audio a Meta tarda >4.5s, sale en texto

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

function withTimeout(promise, timeoutMs, fallbackValue) {
  let timer;
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallbackValue), timeoutMs);
  });
  return Promise.race([
    Promise.resolve(promise).catch((err) => ({ ok: false, error: err?.message || 'exception' })),
    timeoutPromise,
  ]).finally(() => clearTimeout(timer));
}

function normalizeMimeType(mime, fallback = 'audio/ogg') {
  const clean = String(mime || fallback).split(';')[0].trim().toLowerCase();
  return clean || fallback;
}

function formatWhatsAppText(text) {
  // WhatsApp usa *negrita* simple, no **negrita** de Markdown
  return String(text || '').replace(/\*\*([^*\n]+)\*\*/g, '*$1*');
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

function getSupabaseConfig(env) {
  return {
    baseUrl: (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, ''),
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || '',
  };
}

async function sbGet(env, path) {
  const { baseUrl, serviceKey } = getSupabaseConfig(env);
  if (!baseUrl || !serviceKey) return null;
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/rest/v1/${path}`,
      {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
        },
      },
      5000
    );
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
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

async function resolveTenantByPhoneId(env, phoneNumberId) {
  const defaultSlug = env.WA_DEFAULT_TENANT_SLUG || 'corralon-piloto-sur';

  try {
    if (phoneNumberId) {
      const qs = new URLSearchParams({
        select: 'id,slug,wa_access_token,owner_whatsapp',
        wa_phone_number_id: `eq.${phoneNumberId}`,
        is_active: 'eq.true',
        limit: '1',
      });
      const rows = await sbGet(env, `arm_tenants?${qs}`);
      if (rows?.[0]?.slug) {
        return {
          tenantId: rows[0].id,
          tenantSlug: rows[0].slug,
          accessToken: rows[0].wa_access_token || env.WA_ACCESS_TOKEN,
          ownerWhatsapp: rows[0].owner_whatsapp || null,
        };
      }
    }

    const qsFallback = new URLSearchParams({
      select: 'id,slug,wa_access_token,owner_whatsapp',
      slug: `eq.${defaultSlug}`,
      limit: '1',
    });
    const fallbackRows = await sbGet(env, `arm_tenants?${qsFallback}`);
    if (fallbackRows?.[0]?.slug) {
      return {
        tenantId: fallbackRows[0].id,
        tenantSlug: fallbackRows[0].slug,
        accessToken: fallbackRows[0].wa_access_token || env.WA_ACCESS_TOKEN,
        ownerWhatsapp: fallbackRows[0].owner_whatsapp || null,
      };
    }
  } catch {
    // Fallback al tenant por defecto
  }

  return {
    tenantId: null,
    tenantSlug: defaultSlug,
    accessToken: env.WA_ACCESS_TOKEN,
    ownerWhatsapp: null,
  };
}

async function downloadWaMedia(mediaId, accessToken, fallbackMime) {
  try {
    const metaRes = await fetchWithTimeout(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/${mediaId}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      5500
    );
    if (!metaRes.ok) {
      console.error(`Meta media metadata error (${metaRes.status}):`, await metaRes.text());
      return { ok: false, error: 'metadata_failed' };
    }

    const meta = await metaRes.json();
    if (!meta?.url) return { ok: false, error: 'no_url' };
    if (meta.file_size && Number(meta.file_size) > MAX_MEDIA_BYTES) {
      return { ok: false, error: 'too_large' };
    }

    const binRes = await fetchWithTimeout(
      meta.url,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      6500
    );
    if (!binRes.ok) {
      console.error(`Meta media download error (${binRes.status})`);
      return { ok: false, error: 'download_failed' };
    }

    const buffer = await binRes.arrayBuffer();
    if (buffer.byteLength > MAX_MEDIA_BYTES) {
      return { ok: false, error: 'too_large' };
    }

    return {
      ok: true,
      mimeType: normalizeMimeType(meta.mime_type, fallbackMime),
      base64: arrayBufferToBase64(buffer),
    };
  } catch (err) {
    console.error('Error descargando media de Meta:', err?.name === 'AbortError' ? 'timeout' : err);
    return { ok: false, error: err?.name === 'AbortError' ? 'timeout' : 'exception' };
  }
}

async function waGraphPost(phoneNumberId, accessToken, payload, timeoutMs = 6000) {
  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`;
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
      timeoutMs
    );

    const text = await res.text();
    if (!res.ok) {
      console.error(`Meta Graph API error (${res.status}) to=${payload.to || 'read'}:`, text);
      return { ok: false, status: res.status, text };
    }

    return { ok: true, status: res.status, text };
  } catch (err) {
    console.error('Meta Graph API exception:', err?.name === 'AbortError' ? 'timeout' : err);
    return { ok: false, status: 0, text: err?.message || 'timeout' };
  }
}

async function sendTypingIndicator(phoneNumberId, accessToken, messageId) {
  if (!messageId) return;
  await waGraphPost(
    phoneNumberId,
    accessToken,
    {
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: messageId,
      typing_indicator: {
        type: 'text',
      },
    },
    3500
  ).catch(() => {});
}

function buildRecipientCandidates(toNumber) {
  const clean = String(toNumber || '').replace(/\D/g, '');
  const list = [clean];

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
      recipient_type: 'individual',
      to: candidate,
      ...messagePayload,
    });

    if (result.ok) {
      return { ok: true, resolvedTo: candidate };
    }

    if (!(result.status === 400 && result.text.includes('131030'))) {
      return { ok: false, resolvedTo: toNumber, status: result.status, errorText: result.text };
    }
  }

  return { ok: false, resolvedTo: toNumber, errorText: 'all_candidates_failed' };
}

async function notifyOwnerIfNewHandoff(env, { tenant, phoneNumberId, accessToken, externalUserId, appOrigin, startedAtIso }) {
  if (!tenant.ownerWhatsapp || !tenant.tenantId) return;

  try {
    const contacts = await sbGet(
      env,
      `arm_contacts?select=id,full_name,external_id&tenant_id=eq.${tenant.tenantId}&external_id=eq.${encodeURIComponent(externalUserId)}&limit=1`
    );
    const contact = contacts?.[0];
    if (!contact) return;

    const convs = await sbGet(
      env,
      `arm_conversations?select=id,status,collected_slots&tenant_id=eq.${tenant.tenantId}&contact_id=eq.${contact.id}&order=updated_at.desc&limit=1`
    );
    const conv = convs?.[0];
    if (!conv) return;

    const handoffs = await sbGet(
      env,
      `arm_handoff_events?select=id,priority,reason,summary_3_lines,created_at&conversation_id=eq.${conv.id}&resolved_at=is.null&created_at=gte.${encodeURIComponent(startedAtIso)}&order=created_at.desc&limit=1`
    );
    const handoff = handoffs?.[0];
    if (!handoff) return;

    const priorityEmoji = String(handoff.priority || '').toLowerCase() === 'rojo' ? '🔴 ROJO' : '🟡 AMARILLO';
    const slots = conv.collected_slots && typeof conv.collected_slots === 'object' ? conv.collected_slots : {};
    const slotLines = Object.entries(slots)
      .filter(([k, v]) => k !== 'review_requested_at' && v !== null && v !== undefined && String(v).trim() !== '')
      .map(([k, v]) => `• ${k}: ${v}`)
      .join('\n');

    const lines = [
      `🚨 *DERIVACIÓN ${priorityEmoji}* — ${tenant.tenantSlug}`,
      `👤 *Cliente:* ${contact.full_name ? `${contact.full_name} (${contact.external_id})` : contact.external_id}`,
      `📌 *Motivo:* ${handoff.reason || 'Requiere atención humana'}`,
      handoff.summary_3_lines ? `📝 *Resumen:*\n${handoff.summary_3_lines}` : null,
      slotLines ? `📦 *Datos capturados:*\n${slotLines}` : null,
      appOrigin ? `🔗 *Panel:* ${appOrigin}/arm-inbox.html` : null,
    ].filter(Boolean);

    await sendWaMessage(phoneNumberId, accessToken, tenant.ownerWhatsapp, {
      type: 'text',
      text: { body: lines.join('\n\n') },
    });
  } catch (err) {
    console.error('Error enviando alerta al dueño:', err);
  }
}

function extractIncomingPayload(msg) {
  if (msg.type === 'text') {
    return { text: stripInjectedControlTags(msg.text?.body?.trim() || ''), mediaMeta: null };
  }
  if (msg.type === 'button') {
    return { text: stripInjectedControlTags(msg.button?.text?.trim() || ''), mediaMeta: null };
  }
  if (msg.type === 'interactive') {
    // Fase 4: Respuesta de formulario nativo WhatsApp Flows (nfm_reply)
    if (msg.interactive?.type === 'nfm_reply' && msg.interactive?.nfm_reply?.response_json) {
      const rawJson = String(msg.interactive.nfm_reply.response_json || '').trim();
      try {
        const parsed = JSON.parse(rawJson);
        const cleanEntries = Object.entries(parsed)
          .filter(([k, v]) => k !== 'flow_token' && v !== null && v !== undefined && String(v).trim() !== '')
          .map(([k, v]) => `${k}: ${v}`)
          .join(', ');
        return {
          text: `📋 Formulario completado (${cleanEntries}) [wa_flow_submit:${rawJson}]`,
          mediaMeta: null,
        };
      } catch {
        return { text: `📋 Formulario completado [wa_flow_submit:${rawJson}]`, mediaMeta: null };
      }
    }

    const listReply = msg.interactive?.list_reply;
    const btnReply = msg.interactive?.button_reply;
    const replyId = String(listReply?.id || btnReply?.id || '').trim();
    const title = String(listReply?.title || btnReply?.title || '').trim();
    const desc = String(listReply?.description || '').trim();

    if (replyId.startsWith('slot|')) {
      const slotIso = replyId.slice(5).trim();
      const label = desc ? `${title} (${desc})` : title;
      return {
        text: `Elijo el horario ${label} [slot_iso:${slotIso}]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('confirm_ap|')) {
      const apId = replyId.slice(11).trim();
      return {
        text: `Confirmo mi turno [confirm_ap:${apId}]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('change_ap|')) {
      const apId = replyId.slice(10).trim();
      return {
        text: `Prefiero elegir otro horario [change_ap:${apId}]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('rem_ok|')) {
      const apId = replyId.slice(7).trim();
      return {
        text: `Confirmo asistencia [rem_ok:${apId}]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('rem_resched|')) {
      const apId = replyId.slice(12).trim();
      return {
        text: `Necesito reprogramar mi turno [rem_resched:${apId}]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('res|')) {
      const resourceName = replyId.slice(4).trim() || title;
      return {
        text: `Elijo ${resourceName} [res_pick:${resourceName}]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('rev_good|')) {
      return {
        text: `Excelente atención [rev_good]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('rev_bad|')) {
      return {
        text: `Se puede mejorar [rev_bad]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('tbl_ok|')) {
      const oId = replyId.slice(7).trim();
      return {
        text: `Todo bien en la mesa [tbl_ok:${oId}]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('tbl_more|')) {
      const oId = replyId.slice(9).trim();
      return {
        text: `Quiero pedir algo más de la carta [tbl_more:${oId}]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('tbl_help|')) {
      const oId = replyId.slice(9).trim();
      return {
        text: `Necesito al mozo en la mesa [tbl_help:${oId}]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('q_barber|')) {
      const bName = replyId.slice(9).trim() || title || 'Cualquiera';
      return {
        text: `Quiero anotarme en la fila con ${bName} [q_barber:${bName}]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('q_status|')) {
      const tId = replyId.slice(9).trim();
      return {
        text: `Quiero ver mi posición en la fila [q_status:${tId}]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('q_way|')) {
      const tId = replyId.slice(6).trim();
      return {
        text: `Voy en camino [q_way:${tId}]`,
        mediaMeta: null,
      };
    }
    if (replyId.startsWith('q_cancel|')) {
      const tId = replyId.slice(9).trim();
      return {
        text: `Salgo de la fila [q_cancel:${tId}]`,
        mediaMeta: null,
      };
    }

    return { text: title, mediaMeta: null };
  }
  if (msg.type === 'audio' && msg.audio?.id) {
    return {
      text: '',
      mediaMeta: {
        id: msg.audio.id,
        type: 'audio',
        mimeType: normalizeMimeType(msg.audio.mime_type, 'audio/ogg'),
        caption: '',
      },
    };
  }
  if (msg.type === 'image' && msg.image?.id) {
    return {
      text: '',
      mediaMeta: {
        id: msg.image.id,
        type: 'image',
        mimeType: normalizeMimeType(msg.image.mime_type, 'image/jpeg'),
        caption: msg.image.caption?.trim() || '',
      },
    };
  }
  if (msg.type === 'document' && msg.document?.id) {
    const mime = normalizeMimeType(msg.document.mime_type, 'application/octet-stream');
    const caption = msg.document.caption?.trim() || '';
    if (mime === 'application/pdf' || mime.startsWith('image/')) {
      return {
        text: '',
        mediaMeta: {
          id: msg.document.id,
          type: 'document',
          mimeType: mime,
          caption,
          filename: msg.document.filename || '',
        },
      };
    }
    return {
      text: caption
        ? `[El cliente envió el documento "${msg.document.filename || 'archivo'}" con el texto: "${caption}". Si requiere revisión manual, derivá a un asesor humano.]`
        : `[El cliente envió el documento "${msg.document.filename || 'archivo'}" en un formato no legible automáticamente. Avisale que se lo pasás a un asesor humano y usá escalate_to_human.]`,
      mediaMeta: null,
    };
  }

  if (msg.type === 'location' && msg.location) {
    const lat = msg.location.latitude;
    const lng = msg.location.longitude;
    const name = String(msg.location.name || '').trim();
    const addr = String(msg.location.address || '').trim();
    const mapsLink = (lat !== undefined && lng !== undefined)
      ? `https://maps.google.com/?q=${lat},${lng}`
      : '';
    const detail = [name, addr].filter(Boolean).join(' — ');
    return {
      text: `📍 [Ubicación GPS compartida]: ${detail ? `${detail} ` : ''}${mapsLink}`.trim(),
      mediaMeta: null,
    };
  }

  return { text: '', mediaMeta: null };
}

async function processWhatsAppMessage(env, phoneNumberId, msg, appOrigin) {
  const { text, mediaMeta } = extractIncomingPayload(msg);
  if ((!text && !mediaMeta) || !msg.from) return;

  const tenant = await resolveTenantByPhoneId(env, phoneNumberId);
  if (!tenant.accessToken) {
    console.error('Falta WA_ACCESS_TOKEN en Cloudflare o en el tenant');
    return;
  }

  // Marca como leído sin bloquear el arranque del flujo
  waGraphPost(
    phoneNumberId,
    tenant.accessToken,
    {
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: msg.id,
    },
    3500
  ).catch(() => {});

  // 1. Debounce anti-ráfaga + candado por conversación en Supabase
  let burst = null;
  try {
    burst = await enqueueAndWaitForBurst(env, {
      tenantKey: tenant.tenantSlug,
      externalUserId: msg.from,
      waMessageId: msg.id,
      messageText: text,
      mediaType: mediaMeta ? mediaMeta.type : 'text',
      mediaPayload: mediaMeta,
      debounceMs: mediaMeta ? MEDIA_DEBOUNCE_MS : TEXT_DEBOUNCE_MS,
    });
  } catch (err) {
    console.error('Debounce no disponible (revisá el SQL en Supabase), sigo en modo directo:', err.message);
  }

  if (burst && !burst.shouldProcess) {
    return;
  }

  const finalUserText = burst ? burst.combinedText : text;
  const finalWaMessageId = burst ? burst.latestWaMessageId : msg.id;
  const activeMediaMeta = burst ? burst.mediaPayload : mediaMeta;
  const activeMediaType = activeMediaMeta ? activeMediaMeta.type : (burst ? burst.mediaType : 'text');

  try {
    let mediaAttachment = null;
    if (activeMediaMeta?.id) {
      // Muestra "escribiendo..." sin esperar respuesta HTTP
      sendTypingIndicator(phoneNumberId, tenant.accessToken, finalWaMessageId);

      const downloaded = await downloadWaMedia(
        activeMediaMeta.id,
        tenant.accessToken,
        activeMediaMeta.mimeType
      );
      console.log('[WA MEDIA] Descargado:', {
        type: activeMediaMeta.type,
        ok: downloaded.ok,
        mime: downloaded.mimeType,
        error: downloaded.error,
      });
      mediaAttachment = {
        type: activeMediaMeta.type,
        mimeType: normalizeMimeType(downloaded.mimeType, activeMediaMeta.mimeType),
        base64: downloaded.ok ? downloaded.base64 : null,
        caption: activeMediaMeta.caption || '',
        error: downloaded.ok ? null : downloaded.error,
      };
    }

    const startedAtIso = new Date(Date.now() - 5000).toISOString();

    let result;
    try {
      result = await runArmOrchestrator(env, {
        tenantSlug: tenant.tenantSlug,
        channel: 'whatsapp',
        externalUserId: msg.from,
        waMessageId: finalWaMessageId,
        userMessage: finalUserText,
        mediaType: activeMediaType,
        mediaAttachment,
        skipBurstWait: Boolean(burst),
        onTyping: () => sendTypingIndicator(phoneNumberId, tenant.accessToken, finalWaMessageId),
      });
    } catch (err) {
      console.error('Error en runArmOrchestrator:', err);
      await sendWaMessage(phoneNumberId, tenant.accessToken, msg.from, {
        type: 'text',
        text: { body: 'Dame un minutito que se me trabó el sistema, ya te respondo bien 👍' },
      });
      return;
    }

    if (!result || result.skipped) return;

    const bubbles = Array.isArray(result.bubbles)
      ? result.bubbles.map((b) => String(b || '').trim()).filter(Boolean)
      : [];

    if (bubbles.length === 0 && !result.interactivePayload && !result.locationPayload && !result.documentPayload) {
      console.warn('[WA] runArmOrchestrator devolvió respuesta vacía para', msg.from);
      return;
    }

    let targetTo = msg.from;
    let sentVoice = false;

    if (
      bubbles.length > 0 &&
      shouldSendAsVoice({
        mode: result.voiceConfig?.mode,
        incomingMediaType: activeMediaType,
        bubbles,
      })
    ) {
      const speechText = cleanTextForSpeech(bubbles);
      // Timeout estricto en TTS y upload: si ElevenLabs o Meta demoran, cae a texto enseguida
      const tts = await withTimeout(
        synthesizeSpeech(env, speechText, result.voiceConfig),
        TTS_TIMEOUT_MS,
        { ok: false, error: 'tts_timeout' }
      );

      if (tts?.ok) {
        const uploaded = await withTimeout(
          uploadWaMedia(phoneNumberId, tenant.accessToken, tts),
          UPLOAD_TIMEOUT_MS,
          { ok: false, error: 'upload_timeout' }
        );
        if (uploaded?.ok) {
          const sent = await sendWaMessage(phoneNumberId, tenant.accessToken, targetTo, {
            type: 'audio',
            audio: {
              id: uploaded.mediaId,
              ...(tts.isVoiceNote ? { voice: true } : {}),
            },
          });
          if (sent.ok) {
            sentVoice = true;
            if (sent.resolvedTo) targetTo = sent.resolvedTo;
          } else {
            console.error('Fallback a texto (sendWaMessage audio falló)');
          }
        } else {
          console.error('Fallback a texto (uploadWaMedia falló):', uploaded?.error);
        }
      } else {
        console.error('Fallback a texto (TTS falló/timeout):', tts?.error);
      }
    }

    if (!sentVoice) {
      for (let i = 0; i < bubbles.length; i++) {
        if (i > 0) {
          sendTypingIndicator(phoneNumberId, tenant.accessToken, finalWaMessageId);
          await sleep(650);
        }
        const sent = await sendWaMessage(phoneNumberId, tenant.accessToken, targetTo, {
          type: 'text',
          text: { body: formatWhatsAppText(bubbles[i]) },
        });
        if (sent.ok && sent.resolvedTo) targetTo = sent.resolvedTo;
      }
    }

    // Enviar mensaje interactivo nativo (Flow, Lista de horarios, Botones o Ubicación GPS)
    if (result.interactivePayload) {
      if (bubbles.length > 0) await sleep(300);
      let sentInteractive = await sendWaMessage(phoneNumberId, tenant.accessToken, targetTo, {
        type: 'interactive',
        interactive: result.interactivePayload,
      });

      // Si falló un Flow con flow_action_payload, reintentar 1 vez en formato mínimo (Meta abre la primera pantalla por defecto)
      if (!sentInteractive.ok && result.interactivePayload?.type === 'flow' && result.interactivePayload?.action?.parameters?.flow_action_payload) {
        const minimalFlow = JSON.parse(JSON.stringify(result.interactivePayload));
        delete minimalFlow.action.parameters.flow_action_payload;
        sentInteractive = await sendWaMessage(phoneNumberId, tenant.accessToken, targetTo, {
          type: 'interactive',
          interactive: minimalFlow,
        });
      }

      if (sentInteractive.ok && sentInteractive.resolvedTo) {
        targetTo = sentInteractive.resolvedTo;
      } else if (!sentInteractive.ok) {
        console.error(
          'No se pudo enviar mensaje interactivo:',
          result.interactivePayload?.type,
          sentInteractive.status,
          sentInteractive.errorText || ''
        );
        // Respaldo: si el Flow no pudo enviarse, nunca dejar al cliente mirando "botón de abajo" sin botón
        if (result.interactivePayload?.type === 'flow') {
          await sendWaMessage(phoneNumberId, tenant.accessToken, targetTo, {
            type: 'text',
            text: {
              body: 'El formulario rápido no cargó en este momento, pero lo resolvemos directo por acá: pasame los datos por texto o audio y te muestro los horarios disponibles.',
            },
          });
        }
      }
    }

    // Segundo interactivo opcional (ej: botón CTA URL "Pagar seña" justo después de confirmar/pre-reservar)
    if (result.secondaryInteractivePayload) {
      await sleep(300);
      await sendWaMessage(phoneNumberId, tenant.accessToken, targetTo, {
        type: 'interactive',
        interactive: result.secondaryInteractivePayload,
      });
    }

    // Enviar pin nativo de ubicación del local (si el turno quedó confirmado y el tenant cargó coordenadas)
    if (result.locationPayload && result.locationPayload.latitude && result.locationPayload.longitude) {
      await sleep(300);
      await sendWaMessage(phoneNumberId, tenant.accessToken, targetTo, {
        type: 'location',
        location: {
          latitude: Number(result.locationPayload.latitude),
          longitude: Number(result.locationPayload.longitude),
          name: String(result.locationPayload.name || tenant.tenantSlug || 'Ubicación').slice(0, 100),
          address: String(result.locationPayload.address || '').slice(0, 200),
        },
      });
    }

    // Enviar documento PDF adjunto (ej: Presupuesto oficial de Corralón generado en vivo)
    if (result.documentPayload?.buffer) {
      await sleep(300);
      const uploadedDoc = await withTimeout(
        uploadWaMedia(phoneNumberId, tenant.accessToken, {
          buffer: result.documentPayload.buffer,
          mimeType: result.documentPayload.mimeType || 'application/pdf',
          filename: result.documentPayload.filename || 'Presupuesto.pdf',
        }),
        6500,
        { ok: false, error: 'pdf_upload_timeout' }
      );
      if (uploadedDoc?.ok && uploadedDoc.mediaId) {
        const sentDoc = await sendWaMessage(phoneNumberId, tenant.accessToken, targetTo, {
          type: 'document',
          document: {
            id: uploadedDoc.mediaId,
            filename: result.documentPayload.filename || 'Presupuesto.pdf',
            ...(result.documentPayload.caption ? { caption: result.documentPayload.caption } : {}),
          },
        });
        if (sentDoc.ok && sentDoc.resolvedTo) targetTo = sentDoc.resolvedTo;
        else if (!sentDoc.ok) console.error('Error enviando PDF por WA:', sentDoc.status, sentDoc.errorText || '');
      } else {
        console.error('No se pudo subir PDF a Meta:', uploadedDoc?.error || 'unknown');
      }
    }

    for (const mediaUrl of result.mediaUrls || []) {
      await sleep(450);
      await sendWaMessage(phoneNumberId, tenant.accessToken, targetTo, {
        type: 'image',
        image: { link: mediaUrl },
      });
    }

    await notifyOwnerIfNewHandoff(env, {
      tenant,
      phoneNumberId,
      accessToken: tenant.accessToken,
      externalUserId: msg.from,
      appOrigin,
      startedAtIso,
    });
  } finally {
    if (burst?.lockKey) {
      await releaseTurnLock(env, burst.lockKey, burst.lockToken);
    }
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
  const appOrigin = new URL(request.url).origin;

  const sig = request.headers.get('x-hub-signature-256');
  const isValid = await verifyMetaSignature(rawBody, sig, env.WA_APP_SECRET, env.WA_REQUIRE_SIGNATURE === 'true');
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
          processWhatsAppMessage(env, phoneNumberId, msg, appOrigin).catch((err) => {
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
