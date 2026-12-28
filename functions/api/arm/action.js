// Acciones del Panel: send_reply, pause_bot, resume_bot, update_voice_config, list_voices, list_catalog, import_catalog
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

function checkTenantAuth(request, env, rawTenant) {
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();
  const tenantKey = String(rawTenant?.panel_key || '').trim();
  const provided = String(request.headers.get('x-arm-key') || '').trim();

  if (!adminKey && !tenantKey) {
    return {
      ok: false,
      status: 500,
      error: 'Falta configurar ARM_PANEL_KEY en Cloudflare o panel_key en arm_tenants.',
    };
  }

  if (adminKey && provided === adminKey) return { ok: true, role: 'admin' };
  if (tenantKey && provided === tenantKey) return { ok: true, role: 'tenant' };

  return { ok: false, status: 401, error: 'Clave inválida para este negocio.' };
}

async function sbReq(env, method, path, body = null) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) {
    throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en Cloudflare.');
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

function makeAutoSku(title, index) {
  const base = String(title || 'ITEM')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  return `${base || 'ITEM'}-${String(index + 1).padStart(3, '0')}`;
}

function toNumberOrNull(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const { action, conversationId, text, operatorId } = body || {};

    if (!action) {
      return json({ ok: false, error: 'Falta action' }, 400);
    }

    const requestedSlug = String(body.tenantSlug || env.WA_DEFAULT_TENANT_SLUG || '').trim();
    const isConvAction = ['pause_bot', 'resume_bot', 'send_reply'].includes(action);

    let conv = null;
    let tenant = null;

    if (isConvAction) {
      if (!conversationId) return json({ ok: false, error: 'Falta conversationId' }, 400);
      const convs = await sbReq(
        env,
        'GET',
        `arm_conversations?select=*&id=eq.${encodeURIComponent(conversationId)}&limit=1`
      );
      conv = convs?.[0];
      if (!conv) return json({ ok: false, error: 'Conversación no encontrada' }, 404);

      const tenants = await sbReq(env, 'GET', `arm_tenants?select=*&id=eq.${conv.tenant_id}&limit=1`);
      tenant = tenants?.[0];
      if (!tenant) return json({ ok: false, error: 'Tenant de la conversación no encontrado' }, 404);

      if (requestedSlug && requestedSlug !== tenant.slug) {
        return json({ ok: false, error: 'La conversación no pertenece a este negocio.' }, 403);
      }
    } else {
      if (!requestedSlug) return json({ ok: false, error: 'Falta tenantSlug' }, 400);
      const tenants = await sbReq(
        env,
        'GET',
        `arm_tenants?select=*&slug=eq.${encodeURIComponent(requestedSlug)}&limit=1`
      );
      tenant = tenants?.[0];
      if (!tenant) return json({ ok: false, error: 'Clave o negocio inválido.' }, 401);
    }

    const auth = checkTenantAuth(request, env, tenant);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    // 1. Listar voces guardadas en ElevenLabs
    if (action === 'list_voices') {
      if (!env.ELEVENLABS_API_KEY) {
        return json({ ok: true, voices: [], restricted: true, note: 'Falta ELEVENLABS_API_KEY en Cloudflare.' });
      }
      try {
        const res = await fetch('https://api.elevenlabs.io/v1/voices', {
          headers: { 'xi-api-key': env.ELEVENLABS_API_KEY },
        });
        if (!res.ok) {
          return json({
            ok: true,
            voices: [],
            restricted: true,
            note: 'Tu clave de ElevenLabs está restringida solo a Texto a Voz (seguro). Pegá el Voice ID manualmente o dejalo vacío para usar la voz global.',
          });
        }
        const data = await res.json();
        const voices = (data.voices || []).map((v) => ({
          id: v.voice_id,
          name: v.name,
          category: v.category || '',
        }));
        return json({ ok: true, voices, restricted: false });
      } catch {
        return json({ ok: true, voices: [], restricted: true });
      }
    }

    // 2. Guardar configuración de voz del tenant
    if (action === 'update_voice_config') {
      const allowedModes = ['off', 'mirror', 'always'];
      const cleanMode = allowedModes.includes(body.voiceMode) ? body.voiceMode : 'off';
      const cleanProvider = ['elevenlabs', 'openai'].includes(body.ttsProvider) ? body.ttsProvider : 'elevenlabs';
      const cleanVoice = String(body.ttsVoice || '').trim();
      const cleanInstructions = String(body.ttsInstructions || '').trim();

      const currentConfig = tenant.agent_config && typeof tenant.agent_config === 'object'
        ? tenant.agent_config
        : {};

      const nextModules = {
        ...(currentConfig.modules_enabled || {}),
        voice_replies: cleanMode,
      };
      const nextTone = {
        ...(currentConfig.tone || {}),
        tts_provider: cleanProvider,
      };

      if (cleanVoice) nextTone.tts_voice = cleanVoice;
      else delete nextTone.tts_voice;

      if (cleanInstructions) nextTone.tts_instructions = cleanInstructions;
      else delete nextTone.tts_instructions;

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${tenant.id}`, {
        agent_config: {
          ...currentConfig,
          modules_enabled: nextModules,
          tone: nextTone,
        },
        updated_at: new Date().toISOString(),
      });

      return json({
        ok: true,
        voice_config: {
          mode: cleanMode,
          provider: cleanProvider,
          voice: cleanVoice,
          instructions: cleanInstructions,
        },
      });
    }

    // 3. Listar catálogo actual del tenant
    if (action === 'list_catalog') {
      const items = await sbReq(
        env,
        'GET',
        `arm_knowledge_items?select=id,external_sku_id,item_type,title,description,price,currency,stock_qty,metadata,is_active&tenant_id=eq.${tenant.id}&order=is_active.desc,title.asc&limit=300`
      );
      return json({ ok: true, items: items || [] });
    }

    // 4. Importar o actualizar catálogo masivo (CSV / Excel pegado)
    if (action === 'import_catalog') {
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        return json({ ok: false, error: 'No se recibieron ítems válidos para importar.' }, 400);
      }
      if (rawItems.length > 300) {
        return json({ ok: false, error: 'Máximo 300 ítems por carga. Dividí el archivo en tandas.' }, 400);
      }

      const existing = await sbReq(
        env,
        'GET',
        `arm_knowledge_items?select=id,external_sku_id,title,metadata&tenant_id=eq.${tenant.id}&limit=1000`
      );

      const bySku = new Map();
      const byTitle = new Map();
      for (const row of existing || []) {
        if (row.external_sku_id) bySku.set(String(row.external_sku_id).trim().toLowerCase(), row);
        if (row.title) byTitle.set(String(row.title).trim().toLowerCase(), row);
      }

      const toInsert = [];
      const touchedIds = new Set();
      let updated = 0;

      for (let i = 0; i < rawItems.length; i++) {
        const it = rawItems[i] || {};
        const title = String(it.title || '').trim();
        if (!title) continue;

        const sku = String(it.external_sku_id || '').trim() || makeAutoSku(title, i);
        const match = bySku.get(sku.toLowerCase()) || byTitle.get(title.toLowerCase()) || null;

        const price = toNumberOrNull(it.price);
        const stockQty = toNumberOrNull(it.stock_qty);
        const wholesalePrice = toNumberOrNull(it.wholesale_price);
        const isActive = it.is_active === false ? false : true;

        const nextMetadata = {
          ...(match?.metadata && typeof match.metadata === 'object' ? match.metadata : {}),
        };
        if (wholesalePrice !== null) nextMetadata.precio_mayorista = wholesalePrice;
        if (it.wholesale_min_qty !== undefined && it.wholesale_min_qty !== null && String(it.wholesale_min_qty).trim() !== '') {
          nextMetadata.minimo_mayorista = toNumberOrNull(it.wholesale_min_qty) ?? String(it.wholesale_min_qty).trim();
        }
        if (it.category && String(it.category).trim()) {
          nextMetadata.categoria = String(it.category).trim();
        }

        const payload = {
          external_sku_id: sku,
          item_type: String(it.item_type || 'product').trim().toLowerCase() || 'product',
          title,
          description: String(it.description || '').trim(),
          price,
          currency: String(it.currency || 'ARS').trim().toUpperCase() || 'ARS',
          stock_qty: stockQty !== null ? Math.round(stockQty) : null,
          metadata: nextMetadata,
          is_active: isActive,
        };

        if (match) {
          await sbReq(env, 'PATCH', `arm_knowledge_items?id=eq.${match.id}&tenant_id=eq.${tenant.id}`, payload);
          touchedIds.add(match.id);
          updated++;
        } else {
          toInsert.push({
            tenant_id: tenant.id,
            media_urls: [],
            ...payload,
          });
        }
      }

      let created = 0;
      if (toInsert.length > 0) {
        const inserted = await sbReq(env, 'POST', 'arm_knowledge_items', toInsert);
        created = Array.isArray(inserted) ? inserted.length : toInsert.length;
      }

      let deactivated = 0;
      if (body.deactivateMissing === true && Array.isArray(existing)) {
        const missingIds = existing
          .filter((row) => !touchedIds.has(row.id) && row.item_type !== 'policy')
          .map((row) => row.id);
        if (missingIds.length > 0) {
          await sbReq(
            env,
            'PATCH',
            `arm_knowledge_items?tenant_id=eq.${tenant.id}&id=in.(${missingIds.join(',')})`,
            { is_active: false }
          );
          deactivated = missingIds.length;
        }
      }

      return json({
        ok: true,
        created,
        updated,
        deactivated,
        total: created + updated,
      });
    }

    // 5. Acciones de conversación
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

      const contacts = await sbReq(
        env,
        'GET',
        `arm_contacts?select=id,external_id,full_name&id=eq.${conv.contact_id}&limit=1`
      );
      const contact = contacts?.[0];
      if (!contact) {
        return json({ ok: false, error: 'No se encontró el contacto de la conversación' }, 404);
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
