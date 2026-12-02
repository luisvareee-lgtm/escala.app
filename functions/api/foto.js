// v2.54 · Fotos de otros sitios para el flyer, los shorts y el video.
// Muchas fotos de productos están en la web del proveedor (las trajo el importador). El navegador no deja dibujarlas
// en un flyer si ese sitio no lo permite (CORS) y el producto salía con un ícono. Esta función trae la foto desde el
// servidor y la entrega desde eskalapp.com.
// No es un "proxy" abierto: solo trae fotos que ya son de un producto de alguna tienda o del catálogo maestro (lo
// verifica la base), solo https a dominios públicos, solo imágenes y hasta 8 MB. Queda en la caché un día.
import { rpc, urlSegura } from '../_lib.js';

const MAX = 8 * 1024 * 1024;
const err = (status, msg) => new Response(msg, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

export async function onRequestGet({ request, env, waitUntil }) {
  try {
    const u = new URL(request.url).searchParams.get('u') || '';
    if (!urlSegura(u) || u.length > 2000) return err(400, 'Dirección de foto inválida.');
    // desde otra web, no (la foto se pide desde el panel o la tienda)
    const sitio = request.headers.get('sec-fetch-site');
    if (sitio && !['same-origin', 'same-site', 'none'].includes(sitio)) return err(403, 'No autorizado.');
    const cache = caches.default, clave = new Request(new URL(request.url).origin + '/api/foto?u=' + encodeURIComponent(u));
    const enCache = await cache.match(clave);
    if (enCache) return enCache;
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return err(503, 'Falta configurar el servidor.');
    let ok = false;
    try { ok = await rpc(env, 'svc_foto_ok', { p_url: u }) === true; } catch (e) { return err(503, 'Falta actualizar la base (migración 51).'); }
    if (!ok) return err(404, 'Esa foto no es de ningún producto.');
    let r;
    try {
      r = await fetch(u, { headers: { accept: 'image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8', 'user-agent': 'Mozilla/5.0 (compatible; Eskalapp/2.54; +https://eskalapp.com)' },
        redirect: 'follow', signal: AbortSignal.timeout(10000), cf: { cacheTtl: 86400, cacheEverything: true } });
    } catch (e) { return err(504, 'El sitio de la foto no respondió.'); }
    const tipo = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!r.ok || !/^image\/(jpeg|png|webp|gif|avif)$/.test(tipo)) return err(502, 'El sitio no devolvió una foto.');
    const largo = Number(r.headers.get('content-length') || 0);
    if (largo > MAX) return err(413, 'La foto es demasiado grande.');
    const res = new Response(r.body, { status: 200, headers: {
      'content-type': tipo, 'cache-control': 'public, max-age=86400', 'access-control-allow-origin': '*',
      'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'", ...(largo ? { 'content-length': String(largo) } : {}) } });
    if (largo && typeof waitUntil === 'function') waitUntil(cache.put(clave, res.clone()).catch(() => null));
    return res;
  } catch (e) {
    return err(500, 'No pudimos traer la foto.');
  }
}
