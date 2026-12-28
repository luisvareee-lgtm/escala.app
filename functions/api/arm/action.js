// Acciones humanas del Panel de Handoff: send_reply, pause_bot, resume_bot
const GRAPH_API_VERSION = 'v22.0';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value || '').trim()
  );
}

function checkAuth(request, env) {
  const expected = String(env.ARM_PANEL_KEY || '').trim();
  if (!expected) {
    return {
      ok: false,
      status: 500,
      error: 'Falta configurar ARM_PANEL_KEY en Cloudflare (Vista previa) y reintentar el deploy.',
    };
  }
  const provided = String(request.headers.get('x-arm-key') || '').trim();
  if (!provided || provided !== expected) {
    return { ok: false, status: 401, error: 'ARM_PANEL_KEY incorrecta.' };
  }
  return { ok: true };
}

async function sbReq(env, method, path, body = null) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) {
    throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en Cloudflare (Vista previa).');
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
  if (!res.ok) throw new Error(`Supabase ${method} ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

function buildRecipientCandidates(toNumber) {
  const clean = String(toNumber || '').replace(/\D/g, '');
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
  let lastError = '';
  let isNotAllowed = false;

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
    if (res.status === 400 && text.includes('131030')) {
      isNotAllowed = true;
      continue;
    }
    return { ok: false, error: lastError };
  }

  if (isNotAllowed) {
    return {
      ok: false,
      error: `Número ${toNumber} no autorizado en el sandbox de Meta (#131030). Si es un chat ficticio de prueba, respondé sobre tu propio WhatsApp real.`,
    };
  }

  return { ok: false, error: lastError || 'Error enviando mensaje a Meta' };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost({ request, env }) {
  const auth = checkAuth(request, env);
  if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

  try {
    const body = await request.json();
    const { action, conversationId, text, operatorId } = body || {};

    if (!conversationId || !action) {
      return json({ ok: false, error: 'Faltan action o conversationId' }, 400);
    }

    const convs = await sbReq(
      env,
      'GET',
      `arm_conversations?select=*&id=eq.${encodeURIComponent(conversationId)}&limit=1`
    );
    const conv = convs?.[0];
    if (!conv) return json({ ok: false, error: 'Conversación no encontrada' }, 404);

    const nowIso = new Date().toISOString();

    if (action === 'pause_bot') {
      await sbReq(env, 'PATCH', `arm_conversations?id=eq.${conv.id}`, {
        status: 'human_paused',
        updated_at: nowIso,
      });
      return json({ ok: true, status: 'human_paused' });
    }

    if (action === 'resume_bot') {
      const handoffPatch = { resolved_at: nowIso };
      if (isUuid(operatorId)) {
        handoffPatch.resolved_by = operatorId.trim();
      }

      await Promise.all([
        sbReq(env, 'PATCH', `arm_conversations?id=eq.${conv.id}`, {
          status: 'ai_active',
          updated_at: nowIso,
        }),
        sbReq(
          env,
          'PATCH',
          `arm_handoff_events?conversation_id=eq.${conv.id}&resolved_at=is.null`,
          handoffPatch
        ),
      ]);
      return json({ ok: true, status: 'ai_active' });
    }

    if (action === 'send_reply') {
      const cleanText = String(text || '').trim();
      if (!cleanText) return json({ ok: false, error: 'El mensaje no puede estar vacío' }, 400);

      const [tenants, contacts] = await Promise.all([
        sbReq(env, 'GET', `arm_tenants?select=*&id=eq.${conv.tenant_id}&limit=1`),
        sbReq(env, 'GET', `arm_contacts?select=id,external_id,full_name&id=eq.${conv.contact_id}&limit=1`),
      ]);
      const tenant = tenants?.[0];
      const contact = contacts?.[0];
      if (!tenant || !contact) {
        return json({ ok: false, error: 'No se encontró el tenant o contacto de la conversación' }, 404);
      }

      const phoneNumberId = tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID;
      const accessToken = tenant.wa_access_token || env.WA_ACCESS_TOKEN;
      if (!phoneNumberId || !accessToken) {
        return json({ ok: false, error: 'Falta wa_phone_number_id en arm_tenants o WA_ACCESS_TOKEN en Cloudflare.' }, 500);
      }

      const sent = await sendWaText(phoneNumberId, accessToken, contact.external_id, cleanText);
      if (!sent.ok) {
        return json({ ok: false, error: sent.error }, 502);
      }

      await sbReq(env, 'POST', 'arm_messages', {
        tenant_id: conv.tenant_id,
        conversation_id: conv.id,
        wa_message_id: sent.waMessageId,
        sender_type: 'human',
        content: cleanText,
        media_type: 'text',
      });

      await sbReq(env, 'PATCH', `arm_conversations?id=eq.${conv.id}`, {
        status: 'human_paused',
        updated_at: nowIso,
      });

      return json({ ok: true, wa_message_id: sent.waMessageId, status: 'human_paused' });
    }

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error ejecutando acción' }, 500);
  }
}
