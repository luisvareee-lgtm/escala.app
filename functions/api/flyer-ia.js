// v2.37 · Foto publicitaria con IA para el flyer y los Shorts (plan Mayorista IA): Nano Banana arma la escena con la foto
// real del producto, en el estilo y la estética que eligió el comercio. El panel pone después el precio, el logo y el enlace.
// Hasta 15 por día por tienda (cada imagen tiene costo). No recibe datos de clientes: solo la foto del producto y el pedido.
import { json, rpc, usuarioDeToken, mismoOrigen } from '../_lib.js';
import { limpio, hayGemini, imagenGemini } from '../_ia.js';

const MAX_FOTO = 2_800_000;   // ~2 MB de imagen en base64 (el panel la manda achicada a 1024 px)
export const REGLAS = [
  'Reglas (no negociables): es una foto publicitaria para un comercio.',
  'De la imagen de referencia, tomá ÚNICAMENTE el objeto o envase físico principal del producto y recrealo en una fotografía publicitaria vertical 9:16 de estudio o campaña de altísima calidad: lente 50 mm u 85 mm, iluminación comercial real, profundidad de campo natural y espacio negativo limpio arriba y abajo para superponer tipografía.',
  'Mantené el producto idéntico: misma forma, colores, proporciones y la etiqueta impresa físicamente sobre el envase, sin cambiar sus textos.',
  'Eliminá por completo todo lo que venga pegado en la foto de referencia y no sea el producto: textos de catálogo del proveedor, infografías, íconos, viñetas, flechas, bordes, marcos, sellos, collages y textos en inglés, chino u otros idiomas.',
  'No agregues textos, letras, precios, logos, marcas ni marcas de agua. Sin personas reconocibles ni contenido para adultos.',
].join(' ');

export async function onRequestPost({ request, env }) {
  try {
    if (!mismoOrigen(request, env)) return json({ error: 'Origen no permitido' }, 403);
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ ok: false, error: 'Falta configurar el servidor.' });
    if (!hayGemini(env)) return json({ sinIA: true, error: 'La foto con IA todavía no está activada.' }, 503);
    const uid = await usuarioDeToken(env, request).catch(() => null);
    if (!uid) return json({ error: 'Iniciá sesión de nuevo.' }, 401);
    const b = await request.json().catch(() => ({}));
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.foto || ''));
    if (!m) return json({ error: 'Falta la foto del producto.' }, 400);
    if (m[2].length > MAX_FOTO) return json({ error: 'La foto es muy pesada. Probá con otra.' }, 413);
    const pedido = String(b.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 2500);
    if (pedido.length < 20) return json({ error: 'Falta el estilo de la foto.' }, 400);
    try { await rpc(env, 'svc_flyer_ia', { p_uid: uid }); }
    catch (e) { const msg = e.message || 'No se pudo verificar tu cuenta.'; return json({ error: msg }, /plan/i.test(msg) ? 403 : /máximo/i.test(msg) ? 429 : 400); }
    let img;
    try { img = await imagenGemini(env, pedido + '\n\n' + REGLAS, { tipo: m[1], datos: m[2] }); }
    catch (e) {
      const m = String((e && e.message) || e);
      console.error('flyer-ia:', m);   // el detalle técnico queda solo en el registro del servidor
      if (/\b429\b|quota|RESOURCE_EXHAUSTED|rate.?limit|billing/i.test(m)) return json({ ok: false, cuota: true, error: 'El servicio de escenas IA está temporalmente saturado, probá en unos minutos.' });
      return json({ ok: false, error: 'La IA no pudo crear la foto ahora. Probá de nuevo en un rato.', detalle: limpio(m).replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 140) });
    }
    return json({ ok: true, imagen: `data:${img.tipo};base64,${img.datos}`, modelo: img.modelo });
  } catch (e) {
    console.error('flyer-ia fatal:', (e && e.stack) || e);
    return json({ ok: false, error: 'La foto con IA no está disponible ahora.', detalle: limpio(e && e.message) });
  }
}
