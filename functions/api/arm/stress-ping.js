// Endpoint protegido para pruebas de estrés (1 turno sintético por request)
import { runArmOrchestrator } from './core.js';

export async function onRequestPost({ request, env }) {
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();
  const provided = String(request.headers.get('x-arm-key') || '').trim();
  if (!adminKey || provided !== adminKey) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), { status: 401 });
  }

  const started = Date.now();
  try {
    const body = await request.json();
    const tenantSlug = body.tenantSlug || 'corralon-piloto-sur';
    const userId = body.userId || `549110000${Math.floor(1000 + Math.random() * 9000)}`;
    const message = body.message || 'Hola, cuánto sale la bolsa de cemento y hacen envío a Burzaco?';

    const result = await runArmOrchestrator(env, {
      tenantSlug,
      channel: 'whatsapp',
      externalUserId: userId,
      waMessageId: `stress_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      userMessage: message,
      mediaType: 'text',
      mediaAttachment: null,
    });

    return new Response(
      JSON.stringify({
        ok: true,
        ms: Date.now() - started,
        bubblesCount: (result.bubbles || []).length,
        skipped: Boolean(result.skipped),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, ms: Date.now() - started, error: err.message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
