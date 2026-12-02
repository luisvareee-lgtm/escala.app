// v2.49 · Leer con IA una foto de una lista de precios (en papel, una boleta, una captura de WhatsApp o de Excel) o la
// foto de un producto con su precio escrito. Desde el plan Pro: 40 fotos por día (Eskala IA, 150).
// Devuelve [{ nombre, precio, moneda, detalle, minimo, escalas }]. No inventa: lo que no se lee, no va.
// No recibe datos de clientes: solo la imagen.
import { json, rpc, usuarioDeToken, mismoOrigen } from '../_lib.js';
import { hayGemini, leerImagen, limpio } from '../_ia.js';

const MAX = 3_000_000;   // ~2,2 MB de imagen en base64 (el panel la manda achicada a 1600 px)
export function armarLectura(modo, ctx) {
  const sistema = [
    'Leés imágenes de comercios argentinos y paraguayos: listas de precios de proveedores (impresas, a mano, en Excel, capturas de WhatsApp), boletas y fotos de productos con el precio escrito.',
    'Devolvé SOLO un JSON: un arreglo de productos. Cada producto: {"nombre": texto, "precio": número o null, "moneda": "ARS" | "USD" | "PYG" | "BRL" | "", "detalle": texto, "minimo": número o null, "escalas": [{"q": número, "p": número}]}.',
    'nombre: tal cual está escrito (marca, modelo, medida o presentación), sin el precio, sin códigos internos, sin emojis. Corregí solo errores evidentes de lectura (letras partidas), nunca cambies la marca ni el modelo.',
    'Si la lista está en portugués (proveedores de Paraguay o Brasil) u otro idioma, escribí nombre y detalle en español traduciendo SOLO las palabras comunes (Branco → Blanco, Laranja → Naranja, Unissex → Unisex, Feminino → Femenino, Condicionador → Acondicionador, Tratamento → Tratamiento). Nunca traduzcas marcas, nombres de fragancias, líneas ni modelos (Lattafa, Yara, Khamrah, Karseell, Club de Nuit).',
    'Capturas del catálogo de WhatsApp Business: si un producto tiene un precio tachado y otro sin tachar, el precio es el que NO está tachado. Si un producto aparece cortado en el borde de arriba o de abajo (sin nombre completo y sin precio), no lo incluyas. Si el nombre termina en "…" o "..." y el resto se lee en el envase de la foto, completalo; si no, dejalo como está.',
    'precio: el número del precio unitario de ese renglón, sin separadores de miles ($ 12.500 → 12500; 3,40 → 3.4; US$ 1.250,50 → 1250.5). Si hay precio por cantidad (x10 $7.000, 20 o más a $4.000) ponelos en escalas y el de menor cantidad en precio.',
    'moneda: según el símbolo o el encabezado de la lista (US$, U$S, USD, dólares → USD; Gs, ₲, guaraníes → PYG; R$ → BRL; $ solo → ARS); si no se ve, "".',
    'detalle: lo que acompaña al producto (variantes, colores, talles, contenido) en pocas palabras, o "".',
    'minimo: si dice compra mínima o "desde N unidades", N; si no, null.',
    'No incluyas totales, subtotales, fechas, teléfonos, direcciones, nombres de vendedores ni títulos. No inventes productos ni precios que no estén en la imagen.',
    modo === 'producto' ? 'Esta imagen es de UN producto: devolvé un arreglo con un solo elemento.' : 'Puede haber muchos productos: devolvé todos, en el orden en que aparecen (hasta 300).',
  ].join('\n');
  return { sistema, usuario: ctx && ctx.rubro ? `Rubro de la tienda: ${String(ctx.rubro).slice(0, 30)}. Leé la imagen.` : 'Leé la imagen.' };
}
const num = v => { const n = typeof v === 'number' ? v : Number(String(v == null ? '' : v).replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return isFinite(n) && n > 0 && n < 1e10 ? Math.round(n * 100) / 100 : null; };
const txt = (v, n) => String(v == null ? '' : v).replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, n);
export function limpiarLectura(t, modo) {
  let a; try { a = JSON.parse(String(t || '').replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch (e) { return []; }
  if (a && !Array.isArray(a) && Array.isArray(a.productos)) a = a.productos;
  if (!Array.isArray(a)) return [];
  const out = [];
  for (const x of a.slice(0, 300)) {
    if (!x || typeof x !== 'object') continue;
    const nombre = txt(x.nombre, 160).replace(/\s*[-–:]?\s*(\$|US\$|U\$S|USD|Gs\.?)\s*[\d.,]+\s*$/i, '').trim();
    if (nombre.length < 2 || /^(total|subtotal|precio|lista|productos?)$/i.test(nombre)) continue;
    const mon = ['ARS', 'USD', 'PYG', 'BRL'].includes(String(x.moneda || '').toUpperCase()) ? String(x.moneda).toUpperCase() : '';
    const esc = (Array.isArray(x.escalas) ? x.escalas : []).map(e => ({ q: Math.round(num(e && e.q) || 0), p: num(e && e.p) })).filter(e => e.q >= 1 && e.p).sort((a, b) => a.q - b.q).slice(0, 6);
    out.push({ nombre, precio: num(x.precio), moneda: mon, detalle: txt(x.detalle, 200), minimo: Math.round(num(x.minimo) || 0) || null, escalas: esc.length >= 2 ? esc : [] });
  }
  return modo === 'producto' ? out.slice(0, 1) : out;
}
export async function onRequestPost({ request, env }) {
  try {
    if (!mismoOrigen(request, env)) return json({ error: 'Origen no permitido' }, 403);
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: 'Falta configurar el servidor.' }, 500);
    if (!hayGemini(env)) return json({ sinIA: true, error: 'La lectura con IA todavía no está activada.' }, 503);
    const uid = await usuarioDeToken(env, request).catch(() => null);
    if (!uid) return json({ error: 'Iniciá sesión de nuevo.' }, 401);
    const b = await request.json().catch(() => ({}));
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.imagen || ''));
    if (!m) return json({ error: 'Mandá una foto (JPG, PNG o WEBP).' }, 400);
    if (m[2].length > MAX) return json({ error: 'La foto es muy pesada. Probá con una más chica.' }, 413);
    const modo = b.modo === 'producto' ? 'producto' : 'lista';
    let ctx;
    try { ctx = await rpc(env, 'svc_leer_lista', { p_uid: uid }); }
    catch (e) { const t = e.message || 'No se pudo verificar tu cuenta.'; return json({ error: t }, /plan/i.test(t) ? 403 : /máximo/i.test(t) ? 429 : 400); }
    let r;
    try { r = await leerImagen(env, armarLectura(modo, ctx), { tipo: m[1], datos: m[2] }); }
    catch (e) { return json({ ok: false, error: 'La IA no pudo leer la foto ahora. Probá de nuevo en un rato.', detalle: limpio(e && e.message) }); }
    const productos = limpiarLectura(r.txt, modo);
    return json({ ok: true, productos, modelo: r.modelo });
  } catch (e) {
    return json({ ok: false, error: 'No se pudo leer la foto. Probá de nuevo.' });
  }
}
