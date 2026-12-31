import { getEnabledModules, resolveVerticalKey } from './vertical-profiles.js';
import {
  timingSafeEqualStr,
  isValidUuid,
  isValidSlug,
  getClientIp,
  checkRateLimit,
  recordRateLimitHit,
  clearRateLimit,
} from './security.js';

// API del Panel de Handoff e Inbox (Auth por panel_key del tenant o ARM_PANEL_KEY admin)

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key, x-arm-tenant',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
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

  if (adminKey && timingSafeEqualStr(provided, adminKey)) {
    return { ok: true, role: 'admin' };
  }

  if (tenantKey && timingSafeEqualStr(provided, tenantKey)) {
    return { ok: true, role: 'tenant' };
  }

  return { ok: false, status: 401, error: 'Clave inválida para este negocio.' };
}

async function sbGet(env, path) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) {
    throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en Cloudflare.');
  }
  const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Supabase GET ${res.status}: ${text.slice(0, 180)}`);
  return text ? JSON.parse(text) : [];
}

async function sbPatch(env, path, body) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) return null;
  const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
    method: 'PATCH',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(body),
  });
  return res.ok;
}

function getAutoArchiveHours(rawTenant) {
  const cfg = rawTenant?.agent_config && typeof rawTenant.agent_config === 'object' ? rawTenant.agent_config : {};
  const custom = Number(cfg.auto_archive_hours);
  if (Number.isFinite(custom) && custom >= 6 && custom <= 720) return Math.round(custom);
  const full = `${rawTenant?.vertical || ''} ${rawTenant?.name || ''} ${rawTenant?.slug || ''}`.toLowerCase();
  if (/jur[ií]dic|abogad|derecho|legal|corral|ferret|veterin|odont|clinic|salud|estet|tecnic|taller|servic|inmobil|propiedad/.test(full)) {
    return 48;
  }
  return 24;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request, env }) {
  try {
    const authBucket = `panel_auth:${getClientIp(request)}`;
    const rl = checkRateLimit(authBucket, 15, 10 * 60 * 1000);
    if (!rl.allowed) {
      return json({
        ok: false,
        error: `Demasiados intentos de acceso fallidos. Esperá ${Math.ceil(rl.retryAfterSec / 60)} min.`,
      }, 429);
    }

    const url = new URL(request.url);
    const tenantSlug = (url.searchParams.get('tenantSlug') || env.WA_DEFAULT_TENANT_SLUG || 'corralon-piloto-sur').trim();
    const conversationId = (url.searchParams.get('conversationId') || '').trim();

    if (!isValidSlug(tenantSlug)) {
      return json({ ok: false, error: 'Slug de negocio inválido.' }, 400);
    }
    if (conversationId && !isValidUuid(conversationId)) {
      return json({ ok: false, error: 'ID de conversación inválido.' }, 400);
    }

    const tenants = await sbGet(
      env,
      `arm_tenants?select=*&slug=eq.${encodeURIComponent(tenantSlug)}&limit=1`
    );
    const rawTenant = tenants[0];

    if (!rawTenant) {
      const provided = String(request.headers.get('x-arm-key') || '').trim();
      const adminKey = String(env.ARM_PANEL_KEY || '').trim();
      if (adminKey && timingSafeEqualStr(provided, adminKey)) {
        return json({ ok: false, error: `Tenant no encontrado: ${tenantSlug}` }, 404);
      }
      recordRateLimitHit(authBucket, 10 * 60 * 1000);
      return json({ ok: false, error: 'Clave o slug de negocio inválido.' }, 401);
    }

    const auth = checkTenantAuth(request, env, rawTenant);
    if (!auth.ok) {
      if (auth.status === 401 || auth.status === 403) recordRateLimitHit(authBucket, 10 * 60 * 1000);
      return json({ ok: false, error: auth.error }, auth.status);
    }
    clearRateLimit(authBucket);

    const cfg = rawTenant.agent_config && typeof rawTenant.agent_config === 'object'
      ? rawTenant.agent_config
      : {};

    const tenant = {
      id: rawTenant.id,
      slug: rawTenant.slug,
      name: rawTenant.name || rawTenant.slug,
      vertical: rawTenant.vertical || null,
      vertical_key: resolveVerticalKey(rawTenant.vertical),
      modules: getEnabledModules(rawTenant),
      wa_phone_number_id: rawTenant.wa_phone_number_id || null,
      owner_whatsapp: rawTenant.owner_whatsapp || null,
      is_active: rawTenant.is_active,
      auto_archive_hours: getAutoArchiveHours(rawTenant),
      access_role: auth.role,
      voice_config: {
        mode: cfg.modules_enabled?.voice_replies || 'off',
        provider: cfg.tone?.tts_provider || env.TTS_PROVIDER || 'elevenlabs',
        voice: cfg.tone?.tts_voice || '',
        model: cfg.tone?.tts_model || env.ELEVENLABS_MODEL_ID || 'eleven_flash_v2_5',
        profile: cfg.tone?.voice_profile || 'calido_proactivo',
        stability: cfg.tone?.tts_stability ?? null,
        style: cfg.tone?.tts_style ?? null,
        speed: cfg.tone?.tts_speed ?? null,
        sales_style: cfg.tone?.style || '',
        instructions: cfg.tone?.tts_instructions || '',
      },
      review_config: {
        google_review_url: cfg.review_config?.google_review_url || cfg.reviews?.google_review_url || '',
        message_template: cfg.review_config?.message_template || cfg.reviews?.message_template || '',
      },
      social_config: (() => {
        const sc = cfg.social_channels && typeof cfg.social_channels === 'object' ? cfg.social_channels : {};
        const tok = String(rawTenant.meta_page_access_token || sc.page_access_token || '').trim();
        return {
          ig_account_id: String(rawTenant.ig_account_id || sc.ig_account_id || '').trim(),
          fb_page_id: String(rawTenant.fb_page_id || sc.fb_page_id || '').trim(),
          has_page_token: Boolean(tok),
          token_masked: tok ? `${tok.slice(0, 6)}...${tok.slice(-4)}` : '',
          comments_enabled: sc.comments_enabled !== false,
          comment_keywords: Array.isArray(sc.comment_keywords) ? sc.comment_keywords : [],
          public_comment_reply: String(sc.public_comment_reply || '').trim(),
        };
      })(),
    };

    if (conversationId) {
      const convs = await sbGet(
        env,
        `arm_conversations?select=*&id=eq.${encodeURIComponent(conversationId)}&tenant_id=eq.${tenant.id}&limit=1`
      );
      const conversation = convs[0];
      if (!conversation) {
        return json({ ok: false, error: 'Conversación no encontrada en este tenant.' }, 404);
      }

      const tid = encodeURIComponent(tenant.id);
      const [contacts, messages, handoffs] = await Promise.all([
        isValidUuid(conversation.contact_id)
          ? sbGet(env, `arm_contacts?select=*&id=eq.${encodeURIComponent(conversation.contact_id)}&tenant_id=eq.${tid}&limit=1`)
          : Promise.resolve([]),
        sbGet(env, `arm_messages?select=id,sender_type,content,media_type,media_url,created_at&conversation_id=eq.${encodeURIComponent(conversation.id)}&tenant_id=eq.${tid}&order=created_at.asc&limit=200`),
        sbGet(env, `arm_handoff_events?select=*&conversation_id=eq.${encodeURIComponent(conversation.id)}&tenant_id=eq.${tid}&order=created_at.desc&limit=10`),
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
      sbGet(env, `arm_conversations?select=*&tenant_id=eq.${encodeURIComponent(tenant.id)}&order=updated_at.desc&limit=80`),
      sbGet(env, `arm_handoff_events?select=*&tenant_id=eq.${encodeURIComponent(tenant.id)}&resolved_at=is.null&order=created_at.desc&limit=100`),
    ]);

    const handoffByConv = {};
    for (const h of openHandoffs) {
      if (!handoffByConv[h.conversation_id]) handoffByConv[h.conversation_id] = h;
    }

    // Auto-archivado por inactividad (24 hs atención rápida / 48 hs agenda, corralón y estudio jurídico)
    // Conserva todos los registros intactos para Resultados, Asesor IA y cooldown de reseñas.
    const autoArchiveMs = tenant.auto_archive_hours * 60 * 60 * 1000;
    const nowMs = Date.now();
    const staleIds = [];
    for (const c of conversations) {
      if (c.status !== 'ai_active') continue;
      if (handoffByConv[c.id]) continue;
      const lastMs = new Date(c.updated_at || c.created_at || 0).getTime();
      if (Number.isFinite(lastMs) && (nowMs - lastMs) >= autoArchiveMs && isValidUuid(c.id)) {
        staleIds.push(c.id);
        c.status = 'closed';
      }
    }
    if (staleIds.length > 0) {
      await sbPatch(
        env,
        `arm_conversations?tenant_id=eq.${encodeURIComponent(tenant.id)}&id=in.(${staleIds.slice(0, 40).join(',')})`,
        { status: 'closed' }
      ).catch(() => {});
    }

    const contactIds = [...new Set(conversations.map((c) => c.contact_id).filter((id) => isValidUuid(id)))];
    let contactsMap = {};
    if (contactIds.length > 0) {
      const contacts = await sbGet(
        env,
        `arm_contacts?select=id,external_id,full_name,channel,customer_type,funnel_stage,smart_tags,last_interaction_at&tenant_id=eq.${encodeURIComponent(tenant.id)}&id=in.(${contactIds.join(',')})`
      );
      contactsMap = Object.fromEntries(contacts.map((c) => [c.id, c]));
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
