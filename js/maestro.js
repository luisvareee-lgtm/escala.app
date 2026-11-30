// v2.45 · Catálogo maestro: completa lo que entra incompleto (un nombre cortado de una captura, la marca, la descripción,
// la foto) con la base propia de Eskalapp. Nunca precios. Solo se usa lo que coincide de verdad:
//   · "seguro": un solo producto muy parecido → nombre completo (si el original venía cortado), marca, descripción y foto
//   · "marca": varios parecidos de la misma marca (Body Splash Victoria's Secret…) → solo la marca, y se ofrece elegir
import { api } from './api.js';
import { tituloLindo } from './importer.js';

export const claveM = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const palabras = t => (claveM(t).match(/[a-z]{3,}/g) || []).length;
const CACHE = new Map();   // clave del nombre → [coincidencias] (por visita)
let apagado = false;        // base sin la migración 41: no se vuelve a intentar
// v2.50.1 · un error pasajero (muchas búsquedas seguidas, la red) ya no apaga el catálogo toda la visita: se pausa
// 5 minutos para el importador (que busca solo) y el botón "Completar" puede reintentar y muestra el motivo.
let pausaHasta = 0, ultimoError = '';

// busca los que falten (de a 300) y devuelve Map(nombre → [coincidencias]). o.forzar: reintenta aunque esté en pausa.
export async function buscarMaestro(nombres, o = {}) {
  ultimoError = '';
  const pend = [...new Set(nombres.map(n => String(n || '').trim()).filter(n => claveM(n).length >= 4 && !CACHE.has(claveM(n))))];
  if (apagado || (!o.forzar && Date.now() < pausaHasta)) pend.length = 0;
  for (let i = 0; i < pend.length; i += 300) {
    const lote = pend.slice(i, i + 300);
    try {
      const r = await api.maestroBuscar(lote);
      lote.forEach(n => CACHE.set(claveM(n), []));
      (r || []).forEach(x => { const n = lote[x.i - 1]; if (n != null) CACHE.get(claveM(n)).push(x); });
    } catch (e) {
      const m = String((e && e.message) || '');
      if (/maestro_buscar|schema cache|does not exist|PGRST202/i.test(m)) apagado = true; else pausaHasta = Date.now() + 5 * 60e3;
      ultimoError = m || 'No se pudo consultar el catálogo.'; break;
    }
  }
  const out = new Map(); nombres.forEach(n => { const k = claveM(n); if (CACHE.has(k)) out.set(n, CACHE.get(k)); });
  return out;
}
export const enCache = n => CACHE.get(claveM(n)) || null;
export const maestroApagado = () => apagado || Date.now() < pausaHasta;
export const maestroError = () => ultimoError;
// v2.50.1 · se busca con la marca adelante si el nombre no la trae ("YARA ROSA 100ML" + Lattafa → "Lattafa YARA ROSA 100ML")
export const conMarca = (nombre, marca) => {
  const n = String(nombre || '').trim(), m = String(marca || '').trim();
  return m && claveM(m).length >= 2 && !(' ' + claveM(n) + ' ').includes(' ' + claveM(m) + ' ') ? (m + ' ' + n).slice(0, 200) : n;
};

export function decidir(nombre, M) {
  if (!M || !M.length) return null;
  const a = M[0], b = M[1];
  if (palabras(nombre) >= 2 && a.puntaje >= 0.8 && (!b || a.puntaje - b.puntaje >= 0.06)) return { tipo: 'seguro', m: a, opciones: M };
  if (a.puntaje >= 0.55 && a.marca && M.every(x => x.marca === a.marca)) return { tipo: 'marca', marca: a.marca, opciones: M.filter(x => x.puntaje >= 0.6) };
  return a.puntaje >= 0.6 ? { tipo: 'opciones', opciones: M.filter(x => x.puntaje >= 0.6) } : null;
}
// "BODY SPLASH Victoria's Secret - 250ML ROMANTIC" → "Body Splash Victoria's Secret 250ml Romantic" (la marca queda como está)
export const nombreDe = m => {
  const n = String(m.nombre || '').replace(/\s+-\s+/g, ' ').replace(/\s+/g, ' ').trim(), marca = String(m.marca || '').toUpperCase();
  if (n === n.toUpperCase()) return tituloLindo(n);
  return n.split(' ').map(w => /^\d+(ML|GR?|KG|CM|MM|L)$/i.test(w) ? w.toLowerCase() : /^[A-ZÁÉÍÓÚÑ]{4,}$/.test(w) && w !== marca ? w.charAt(0) + w.slice(1).toLowerCase() : w).join(' ');
};
// lo que se completa de un producto (x: {nombre, marca, descripcion, foto/imagen_url, cortado/revisar}) con una coincidencia segura
export function completar(x, m, renombrar) {
  const c = {};
  if (renombrar) c.nombre = nombreDe(m).slice(0, 160);
  if (!x.marca && m.marca) c.marca = m.marca.slice(0, 60);
  if (!x.descripcion && m.descripcion) c.descripcion = m.descripcion.slice(0, 1500);
  if (m.foto_url) c.foto_url = m.foto_url;
  return c;
}
