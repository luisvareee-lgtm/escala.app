// API del Panel de Handoff e Inbox (GET lista de chats o detalle de una conversación)

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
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
    return {
      ok: false,
      status: 401,
      error: 'ARM_PANEL_KEY incorrecta.',
    };
  }
  return { ok: true };
}

async function sbGet(env, path) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) {
    throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en Cloudflare (Vista previa).');
  }
  const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Supabase GET ${res.status}: ${text}`);
  return text ? JSON.parse(text) : [];
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request, env }) {
  const auth = checkAuth(request, env);
  if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

  try {
    const url = new URL(request.url);
    const tenantSlug = (url.searchParams.get('tenantSlug') || env.WA_DEFAULT_TENANT_SLUG || 'corralon-piloto-sur').trim();
    const conversationId = (url.searchParams.get('conversationId') || '').trim();

    const tenants = await sbGet(
      env,
      `arm_tenants?select=*&slug=eq.${encodeURIComponent(tenantSlug)}&limit=1`
    );
    const rawTenant = tenants[0];
    if (!rawTenant) {
      return json({ ok: false, error: `Tenant no encontrado: ${tenantSlug}` }, 404);
    }

    const cfg = rawTenant.agent_config && typeof rawTenant.agent_config === 'object'
      ? rawTenant.agent_config
      : {};

    const tenant = {
      id: rawTenant.id,
      slug: rawTenant.slug,
      wa_phone_number_id: rawTenant.wa_phone_number_id || null,
      owner_whatsapp: rawTenant.owner_whatsapp || null,
      is_active: rawTenant.is_active,
      voice_config: {
        mode: cfg.modules_enabled?.voice_replies || 'off',
        provider: cfg.tone?.tts_provider || 'elevenlabs',
        voice: cfg.tone?.tts_voice || '',
        instructions: cfg.tone?.tts_instructions || '',
      },
    };

    if (conversationId) {
      const convs = await sbGet(
        env,
        `arm_conversations?select=*&id=eq.${encodeURIComponent(conversationId)}&tenant_id=eq.${tenant.id}&limit=1`
      );
      const conversation = convs[0];
      if (!conversation) {
        return json({ ok: false, error: 'Conversación no encontrada' }, 404);
      }

      const [contacts, messages, handoffs] = await Promise.all([
        sbGet(env, `arm_contacts?select=*&id=eq.${conversation.contact_id}&limit=1`),
        sbGet(env, `arm_messages?select=id,sender_type,content,media_type,media_url,created_at&conversation_id=eq.${conversation.id}&order=created_at.asc&limit=200`),
        sbGet(env, `arm_handoff_events?select=*&conversation_id=eq.${conversation.id}&order=created_at.desc&limit=10`),
      ]);

      return json({
        ok: true,
        tenant,
        conversation,
        contact: contacts[0] || null,
        messages,
        handoffs,
      });
    }

    const [conversations, openHandoffs] = await Promise.all([
      sbGet(env, `arm_conversations?select=*&tenant_id=eq.${tenant.id}&order=updated_at.desc&limit=60`),
      sbGet(env, `arm_handoff_events?select=*&tenant_id=eq.${tenant.id}&resolved_at=is.null&order=created_at.desc&limit=100`),
    ]);

    const contactIds = [...new Set(conversations.map((c) => c.contact_id).filter(Boolean))];
    let contactsMap = {};
    if (contactIds.length > 0) {
      const contacts = await sbGet(
        env,
        `arm_contacts?select=id,external_id,full_name,customer_type,funnel_stage,smart_tags,last_interaction_at&id=in.(${contactIds.join(',')})`
      );
      contactsMap = Object.fromEntries(contacts.map((c) => [c.id, c]));
    }

    const handoffByConv = {};
    for (const h of openHandoffs) {
      if (!handoffByConv[h.conversation_id]) handoffByConv[h.conversation_id] = h;
    }

    const items = conversations.map((c) => ({
      ...c,
      contact: contactsMap[c.contact_id] || null,
      open_handoff: handoffByConv[c.id] || null,
    }));

    return json({ ok: true, tenant, conversations: items });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error interno en inbox' }, 500);
  }
}
