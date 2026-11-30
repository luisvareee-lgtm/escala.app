// v2.50 · Video con IA (Estudio Pro): 6 segundos de la foto del producto en movimiento, 720p vertical, para Estados.
// POST { producto, imagen (dataURL 9:16 jpeg/png que arma el panel), mov, look } → controla el cupo y empieza el trabajo.
// GET ?job=… → mientras se hace: { estado: 'generando' }; al terminar devuelve el video (video/mp4) una sola vez por pedido.
// El panel le suma después 2 segundos de cierre con el precio y el logo (eso no tiene costo). El servidor no guarda videos.
// Si el motor no puede hacerlo (filtros, error, demora), el cupo vuelve. No recibe datos de clientes ni precios.
import { json, rpc, usuarioDeToken, mismoOrigen, esUuid } from '../_lib.js';
import { limpio } from '../_ia.js';
import { motores, iniciarVideo, estadoVideo, armarPrompt } from '../_video.js';

const MAX_IMG = 2_600_000;          // ~1,9 MB de imagen en base64 (el panel la manda de 720 x 1280)
const ESPERA_MAX = 420;             // segundos: más que esto, se da por perdido y el cupo vuelve
const MOVS = ['giro', 'acerca', 'ambiente'];
const LOOKS = ['industrial', 'urbano', 'moda', 'beauty', 'lujo', 'tech', 'hogar', 'gourmet', 'kids', 'natural', 'creativo', 'estudio'];
const fin = (env, job, ok, error) => rpc(env, 'svc_video_ia_fin', { p_job: job, p_ok: ok, p_error: error ? limpio(error).slice(0, 280) : null }).catch(() => { });

export async function onRequestPost({ request, env }) {
  try {
    if (!mismoOrigen(request, env)) return json({ error: 'Origen no permitido' }, 403);
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ ok: false, error: 'Falta configurar el servidor.' });
    if (!motores(env).length) return json({ sinIA: true, error: 'El video con IA todavía no está activado.' }, 503);
    const uid = await usuarioDeToken(env, request).catch(() => null);
    if (!uid) return json({ error: 'Iniciá sesión de nuevo.' }, 401);
    const b = await request.json().catch(() => ({}));
    if (!esUuid(b.producto)) return json({ error: 'Elegí un producto de tu tienda.' }, 400);
    const m = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.imagen || ''));
    if (!m) return json({ error: 'Falta la foto del producto.' }, 400);
    if (m[2].length > MAX_IMG) return json({ error: 'La foto es muy pesada. Probá con otra.' }, 413);
    const mov = MOVS.includes(b.mov) ? b.mov : 'giro', look = LOOKS.includes(b.look) ? b.look : 'estudio';
    let ctx;
    try { ctx = await rpc(env, 'svc_video_ia', { p_uid: uid, p_producto: b.producto }); }
    catch (e) { const t = e.message || 'No se pudo verificar tu cuenta.'; return json({ error: t }, /plan/i.test(t) ? 403 : /máximo|demanda|creándose/i.test(t) ? 429 : 400); }
    let ini;
    try { ini = await iniciarVideo(env, { imagen: m[2], mime: m[1], prompt: armarPrompt({ nombre: ctx.producto, mov, look }) }); }
    catch (e) {
      const t = String((e && e.message) || e); console.error('video-ia (empezar):', limpio(t));
      await fin(env, ctx.job, false, t);
      const cuota = /\b429\b|quota|RESOURCE_EXHAUSTED|rate.?limit/i.test(t);
      return json({ ok: false, error: cuota ? 'El servicio de video está saturado. Probá en unos minutos (tu cupo no se gastó).' : 'No se pudo empezar el video ahora. Probá de nuevo en un rato (tu cupo no se gastó).' });
    }
    await rpc(env, 'svc_video_ia_motor', { p_job: ctx.job, p_motor: ini.motor, p_op: ini.op, p_costo: ini.costo });
    return json({ ok: true, job: ctx.job, quedan: ctx.quedan, max_mes: ctx.max_mes });
  } catch (e) {
    console.error('video-ia fatal:', (e && e.stack) || e);
    return json({ ok: false, error: 'El video con IA no está disponible ahora.' });
  }
}

export async function onRequestGet({ request, env }) {
  try {
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ ok: false, error: 'Falta configurar el servidor.' });
    const uid = await usuarioDeToken(env, request).catch(() => null);
    if (!uid) return json({ error: 'Iniciá sesión de nuevo.' }, 401);
    const job = new URL(request.url).searchParams.get('job');
    if (!esUuid(job)) return json({ error: 'Falta el video.' }, 400);
    let j;
    try { j = await rpc(env, 'svc_video_ia_job', { p_uid: uid, p_job: job }); }
    catch (e) { return json({ error: 'No encontramos ese video.' }, 404); }
    if (j.estado === 'error') return json({ ok: false, estado: 'error', error: 'No se pudo crear este video. Probá de nuevo: tu cupo volvió.' });
    if (!j.op || !j.motor) {
      if (j.segundos > 120) { await fin(env, job, false, 'no empezó'); return json({ ok: false, estado: 'error', error: 'No se pudo crear este video. Probá de nuevo: tu cupo volvió.' }); }
      return json({ ok: true, estado: 'generando', segundos: j.segundos });
    }
    let st;
    try { st = await estadoVideo(env, j.motor, j.op); }
    catch (e) {
      console.error('video-ia (estado):', limpio(e && e.message));
      if (j.segundos > ESPERA_MAX && j.estado === 'generando') { await fin(env, job, false, e && e.message); return json({ ok: false, estado: 'error', error: 'El video tardó demasiado. Probá de nuevo: tu cupo volvió.' }); }
      return json({ ok: true, estado: 'generando', segundos: j.segundos });
    }
    if (st.error) {
      console.error('video-ia (falló):', j.motor, st.error);
      if (j.estado === 'generando') await fin(env, job, false, st.error);
      return json({ ok: false, estado: 'error', error: st.filtro ? 'Google no pudo animar esta foto (la frenaron sus filtros). Probá con otra foto o con la escena IA: tu cupo volvió.' : 'No se pudo crear este video. Probá de nuevo: tu cupo volvió.' });
    }
    if (!st.listo) {
      if (j.segundos > ESPERA_MAX && j.estado === 'generando') { await fin(env, job, false, 'demora'); return json({ ok: false, estado: 'error', error: 'El video tardó demasiado. Probá de nuevo: tu cupo volvió.' }); }
      return json({ ok: true, estado: 'generando', segundos: j.segundos });
    }
    if (j.estado === 'generando') await fin(env, job, true);
    return new Response(st.bytes, { headers: { 'content-type': 'video/mp4', 'cache-control': 'no-store', 'x-motor': j.motor } });
  } catch (e) {
    console.error('video-ia fatal (estado):', (e && e.stack) || e);
    return json({ ok: false, error: 'El video con IA no está disponible ahora.' });
  }
}
