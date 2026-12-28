import { runArmOrchestrator } from './core.js';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-test-secret',
};

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders });
}

export async function onRequestPost(context) {
  try {
    const { request, env } = context;

    const secret = request.headers.get('x-arm-test-secret');
    if (!env.ARM_TEST_SECRET || secret !== env.ARM_TEST_SECRET) {
      return Response.json({ error: 'No autorizado' }, { status: 401, headers: corsHeaders });
    }

    const body = await request.json();
    const { tenantSlug, externalUserId, message } = body || {};

    if (!tenantSlug || !externalUserId || !message) {
      return Response.json(
        { error: 'Faltan campos: tenantSlug, externalUserId, message' },
        { status: 400, headers: corsHeaders }
      );
    }

    const result = await runArmOrchestrator(env, {
      tenantSlug,
      externalUserId,
      userMessage: message,
      channel: 'whatsapp',
    });

    return Response.json(result, { status: 200, headers: corsHeaders });
  } catch (err) {
    console.error('[ARM TEST ERROR]', err);
    return Response.json(
      { error: err?.message || 'Error interno en ARM' },
      { status: 500, headers: corsHeaders }
    );
  }
}
