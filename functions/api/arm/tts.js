// Debounce anti-ráfaga y candado por conversación sobre Supabase (Cloudflare stateless)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sbFetch(env, path, options = {}) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) {
    throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY');
  }

  const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Supabase debounce ${res.status}: ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

export async function enqueueAndWaitForBurst(env, {
  tenantKey,
  externalUserId,
  waMessageId,
  messageText = '',
  mediaType = 'text',
  mediaPayload = null,
  debounceMs = 6000,
}) {
  const inserted = await sbFetch(env, 'arm_inbound_buffer?on_conflict=wa_message_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({
      tenant_key: String(tenantKey),
      external_user_id: String(externalUserId),
      wa_message_id: waMessageId || null,
      message_text: String(messageText || '').trim(),
      media_type: mediaType || 'text',
      media_payload: mediaPayload || null,
    }),
  });

  const myRow = Array.isArray(inserted) ? inserted[0] : null;
  if (!myRow?.id) {
    return { shouldProcess: false, reason: 'duplicate_wa_message_id' };
  }

  if (debounceMs > 0) {
    await sleep(debounceMs);
  }

  for (let attempt = 0; attempt < 18; attempt++) {
    const res = await sbFetch(env, 'rpc/arm_claim_inbound_batch', {
      method: 'POST',
      body: JSON.stringify({
        p_tenant_key: String(tenantKey),
        p_external_user_id: String(externalUserId),
        p_my_id: myRow.id,
        p_lock_ttl_seconds: 18,
      }),
    });

    if (res?.status === 'claimed') {
      const msgs = Array.isArray(res.messages) ? res.messages : [];
      const combinedText = msgs
        .map((m) => String(m.message_text || '').trim())
        .filter(Boolean)
        .join('\n');

      const lastMediaMsg = [...msgs].reverse().find((m) => m.media_type && m.media_type !== 'text');

      return {
        shouldProcess: true,
        lockKey: res.lock_key,
        lockToken: res.lock_token,
        batchCount: msgs.length,
        combinedText,
        latestWaMessageId: msgs.at(-1)?.wa_message_id || waMessageId,
        mediaType: lastMediaMsg ? lastMediaMsg.media_type : 'text',
        mediaPayload: lastMediaMsg ? lastMediaMsg.media_payload : null,
      };
    }

    if (res?.status === 'busy') {
      await sleep(800);
      continue;
    }

    return { shouldProcess: false, reason: res?.status || 'superseded' };
  }

  // Fallback seguro: nunca descartar una nota de voz o mensaje en silencio por timeout de candado
  console.warn('Debounce lock_timeout: procesando mensaje individual sin esperar más');
  await sbFetch(env, `arm_inbound_buffer?id=eq.${myRow.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ processed_at: new Date().toISOString() }),
  }).catch(() => {});

  return {
    shouldProcess: true,
    lockKey: null,
    lockToken: null,
    batchCount: 1,
    combinedText: String(messageText || '').trim(),
    latestWaMessageId: waMessageId,
    mediaType: mediaType || 'text',
    mediaPayload: mediaPayload || null,
  };
}

export async function releaseTurnLock(env, lockKey, lockToken) {
  if (!lockKey || !lockToken) return;
  try {
    await sbFetch(env, 'rpc/arm_release_turn_lock', {
      method: 'POST',
      body: JSON.stringify({
        p_lock_key: lockKey,
        p_lock_token: lockToken,
      }),
    });
  } catch (err) {
    console.error('Error liberando lock de turno:', err.message);
  }
}
