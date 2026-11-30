// Pantalla del importador (v2.5): varios archivos a la vez (CSV, Excel, PDF, chat de WhatsApp con fotos, fotos de proveedores),
// texto pegado, revisión producto por producto y cómo publicar (margen, unidad de venta, precio único o con escala, visible).
import { quizasEstreno } from './estreno.js';
import { api } from './api.js';
import { $, esc, fmt, on, toast, copiar, waLink } from './util.js';
import { P, can, precioArs, pausarFueraDeCupo, limiteDe } from './state.js';
import { urlTiendaDe } from './marca.js';
import { parsearLista, detectarTabla, tablaAProductos, leerArchivo, cruzar, CAMPOS, clave, deTextoDeFoto, nombreDeArchivo, deArchivoNombre, nombreCreible, ocr, usarTasas, infoOcr } from './importer.js';
import { redimensionar } from './img.js';
import { parsearPublicacion, listaCatalogo, unirCatalogos } from './publicacion.js';
import { buscarMaestro, enCache, decidir, completar, nombreDe, claveM, maestroApagado } from './maestro.js';
import { traerDeLaWeb, aFilas, enMoneda, traducirProductos, traducirLista, urlBusqueda, idiomaDe, queSePego, NOMBRE_IDIOMA, MAX_PRODUCTOS, MAX_FICHAS } from './webprov.js';
import { asisSwitch } from './asistente.js';

const UNIDADES = [['unidad', 'Unidad'], ['par', 'Par'], ['docena', 'Docena'], ['pack', 'Pack'], ['bulto', 'Bulto'], ['caja', 'Caja'], ['display', 'Display'], ['kg', 'Kilo (kg)'], ['gramos', 'Gramos'], ['litro', 'Litro'], ['metro', 'Metro'], ['m2', 'Metro cuadrado (m²)'], ['rollo', 'Rollo'], ['placa', 'Placa / Hoja'], ['bolsa', 'Bolsa'], ['bidon', 'Bidón / Balde'], ['set', 'Juego / Set']];
export const CON_CONTENIDO = ['pack', 'bulto', 'caja', 'display'];
const nuevoEstado = () => ({
  tablas: [],                 // [{archivo, filas, hojas, hoja, det, map, opts:{moneda,tipo,margen}}]
  pdfs: [],                   // v2.33: nombres de los PDF leídos (para avisar que no traen fotos)
  pdfTextos: [],              // v2.33.1: [{archivo, texto, fotos: Map(renglón → foto), descs: Map(renglón → descripción), idioma, trad, traducido}]
  pdfDesc: false,             // v2.33.1: importar también las descripciones que trae el PDF (lo decide el cliente)
  fotos: [],                  // [{uid, archivo, foto(Blob), url, texto, leyenda, fuente}]
  texto: '', fotoModo: 'producto',
  opts: { moneda: 'ars', tipo: 'costo', margen: null, escalas: 'publicar' },          // para texto pegado, fotos y WhatsApp (v2.44: escalas = 'publicar' | 'no')
  pub: null,                  // {margen, unidad, contenido, unico, visible, categoria}
  ed: {}, items: null, mostrar: 60, uso: {}, sinFotos: false, recorte: null, ocultarFaltan: false,
  destino: 'mis', nombre: '', msg: '', err: '', busy: false,
  // traer desde la web del proveedor (v2.18)
  web: { url: '', acepto: false, limpiar: true, desc: false, fotos: 'copiar', agotados: true, traducir: true, abierto: false, res: '', elegir: null, parcial: null }, webBusy: false, webCancel: false,
  restaurable: null, restauraVisto: false,
  ia: { leyendo: false, n: 0, de: 0, err: '' },          // v2.49: leer las fotos con IA
  dIA: { corriendo: false, n: 0, de: 0, err: '' },       // v2.49: escribir con IA las descripciones que faltan
});
const I = nuevoEstado();
// Aviso para los clientes después de actualizar la lista (sobrevive al reinicio del importador)
const AV = { texto: '', resumen: '', nuevos: [], bajan: [] };
export const resetImp = () => { I.fotos.forEach(f => f.url && URL.revokeObjectURL(f.url)); (I.pdfTextos || []).forEach(p => p.urls.forEach(u => URL.revokeObjectURL(u))); Object.assign(I, nuevoEstado()); };

const cot = () => Number(P.t.cotizacion_usd) > 0 ? Number(P.t.cotizacion_usd) : 1;
const pubDef = () => ({ margen: Math.round(Number(P.t.margen_1) * 100), unidad: 'unidad', contenido: '', unico: false, visible: true, categoria: '', agrupar: 'categoria' });

/* ---------- v2.49 · lo leído con IA de una foto → producto ---------- */
const REF = { PYG: 7500, BRL: 5.5 };
function deIA(x, c) {
  const mon = x.moneda || (I.opts.moneda === 'usd' ? 'USD' : 'ARS');
  const aUsd = v => mon === 'USD' ? v : mon === 'ARS' ? v / c : v / (Number((I.tasas || {})[mon]) > 0 ? Number(I.tasas[mon]) : REF[mon] || c);
  const ars = v => mon === 'ARS' ? Math.round(v) : Math.round(aUsd(v) * c), p = Number(x.precio) || 0;
  const d = { nombre: x.nombre, costo_usd: p > 0 ? Math.round(aUsd(p) * 10000) / 10000 : null, precio_ars: p > 0 ? ars(p) : null, iaLeido: true };
  if (x.detalle && x.detalle.length > 3) d.descripcion = x.detalle;
  if (x.escalas && x.escalas.length >= 2 && I.opts.escalas !== 'no') d.escalas = x.escalas.map(e => ({ q: e.q, p: ars(e.p) }));
  if (x.minimo > 1) d.minimo = x.minimo;
  return d;
}

/* ---------- v2.49 · agrupar la tienda por marca ---------- */
let MARCAS = null;   // las del catálogo maestro (se traen una vez)
const sinAc = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const GENERICOS = new Set('perfume perfumes fragancia crema cremas body splash mist set kit combo pack serum shampoo acondicionador labial labiales base mascara delineador gel aceite oleo locion jabon desodorante protector tonico agua eau de del la el los las y con para x edp edt parfum colonia decant mini nuevo nueva original zapatilla zapatillas remera remeras buzo campera pantalon jean cargador cable auricular auriculares funda estuche reloj cartera mochila billetera vaso termo botella mate perfumeria cosmetica maquillaje paleta sombras rubor polvo corrector esmalte unas mascarilla exfoliante limpiador hidratante tratamiento capilar spray brillo'.split(' '));
const titulo = t => t.split(/(\s+)/).map(w => w.length > 1 && w === w.toUpperCase() ? w.charAt(0) + w.slice(1).toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)).join('');
function grupos(items) {
  const marcas = (MARCAS || []).map(m => ({ m, k: ' ' + sinAc(m).replace(/[^a-z0-9]+/g, ' ').trim() + ' ' })).filter(x => x.k.trim().length >= 3).sort((a, b) => b.k.length - a.k.length);
  const prim = new Map(), primera = x => (sinAc(x.nombre).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).find(w => w.length >= 3 && !/^\d/.test(w) && !GENERICOS.has(w) && !/^\d+(ml|g|gr|kg|cm|oz)$/.test(w)) || '');
  items.forEach(x => { const w = primera(x); if (w) prim.set(w, (prim.get(w) || 0) + 1); });
  const out = new Map();
  items.forEach(x => {
    let g = (x.marca || '').trim();
    if (!g) { const n = ' ' + sinAc(x.nombre).replace(/[^a-z0-9]+/g, ' ').trim() + ' ', h = marcas.find(b => n.includes(b.k)); if (h) g = h.m; }
    if (!g) { const w = primera(x); if (w && prim.get(w) >= 2) { const orig = (String(x.nombre).match(new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i')) || [w])[0]; g = titulo(orig); } }
    out.set(x.uid, g ? titulo(g).slice(0, 60) : '');
  });
  return out;
}
async function traerMarcas() { if (MARCAS) return; MARCAS = []; MARCAS = await api.maestroMarcas(); if (I.pub && I.pub.agrupar === 'marca') refrescar(); }

/* ---------- arma la lista de productos a partir de todas las fuentes ---------- */
function procesar() {
  I.err = ''; if (!I.pub) I.pub = pubDef();
  if (I.opts.margen == null) I.opts.margen = Math.round(Number(P.t.margen_1) * 100);
  const c = cot(), out = [];
  I.tablas.forEach((tb, ti) => {
    tb.det = detectarTabla(tb.filas);
    if (!tb.map) { tb.map = { ...tb.det.map }; if (['Tiendanube', 'Shopify', 'WooCommerce'].includes(tb.det.plataforma)) Object.assign(tb.opts, { moneda: 'ars', tipo: 'venta' }); }
    if (tb.opts.margen == null) tb.opts.margen = Math.round(Number(P.t.margen_1) * 100);
    if (tb.map.nombre == null || (tb.map.precio == null && tb.map.costo == null)) return;
    const W = tb.web, k = W && W.monedaTabla === 'USD' && Number(W.cotProv) > 0 ? Number(W.cotProv) / c : 1;   // dólar al que le paga a ESE proveedor
    tablaAProductos(tb.det, tb.map, { ...tb.opts, cot: c, margen: Number(tb.opts.margen) / 100 })
      .filter(x => x.nombre).forEach((x, i) => {
        if (W && k !== 1 && x.costo_usd > 0) { x.costo_usd = Math.round(x.costo_usd * k * 10000) / 10000; x.precio_ars = Math.round(x.costo_usd * c); }
        const pw = W && W.elegidos && W.elegidos[i];
        const ft = tb.fotos && tb.hoja === 0 && tb.fotos[x._fila];
        if (ft && !tb.urls) tb.urls = new Map();
        if (ft && !tb.urls.has(x._fila)) tb.urls.set(x._fila, URL.createObjectURL(ft));
        out.push({ ...x, uid: pw ? 'w:' + W.host + ':' + (pw.url || pw.nombre) : 't' + ti + '-' + i, fuente: tb.archivo, ...(ft ? { foto: ft, fotoUrl: tb.urls.get(x._fila) } : {}), ...(W ? { web: W.fotos, imagen_url: W.fotos === 'no' ? null : x.imagen_url } : {}) });
      });
  });
  const ajuste = it => {      // texto / fotos: "el precio leído es mi costo / precio de venta / no usar"
    if (I.opts.tipo === 'ninguno') { it.costo_usd = null; it.precio_ars = null; }
    else if (I.opts.tipo === 'venta' && it.costo_usd > 0) { const k = 1 + Number(I.opts.margen) / 100; it.costo_usd = Math.round(it.costo_usd / k * 10000) / 10000; it.precio_ars = Math.round(it.precio_ars / k); }
    return it;
  };
  if (I.texto.trim()) parsearLista(I.texto, c, 'General', I.destino === 'comp' ? 'ars' : I.opts.moneda).forEach((x, i) => out.push(ajuste({ ...x, uid: 'x' + i, fuente: 'texto pegado' })));
  // v2.33.1: PDF → cada producto con la foto de su fila y (si el cliente quiere) su descripción; traducido si el PDF viene en otro idioma
  I.pdfTextos.forEach((p, k) => {
    const tr = p.traducido && p.trad;
    parsearLista(p.texto, c, 'General', I.destino === 'comp' ? 'ars' : I.opts.moneda, { lineas: true }).forEach((x, i) => {
      const ft = p.fotos.get(x._linea), d0 = p.descs.get(x._linea) || '';
      if (ft && !p.urls.has(x._linea)) p.urls.set(x._linea, URL.createObjectURL(ft));
      const it = { ...x, uid: 'p' + k + '-' + i, fuente: p.archivo + (tr && tr.nombres.get(x.nombre) ? ` · original: ${x.nombre}` : '') };
      delete it._linea;
      if (tr) { it.nombre = (tr.nombres.get(x.nombre) || x.nombre).slice(0, 160); if (x.categoria && tr.cats.get(x.categoria)) it.categoria = tr.cats.get(x.categoria).slice(0, 60); }
      if (I.pdfDesc && d0) it.descripcion = ((tr && tr.descs.get(d0)) || d0).slice(0, 1500);
      if (ft) { it.foto = ft; it.fotoUrl = p.urls.get(x._linea); }
      out.push(ajuste(it));
    });
  });
  // v2.44: capturas de un catálogo (WhatsApp Business, una tienda): cada renglón es un producto; varias capturas que se
  // superponen al deslizar cuentan cada producto una vez; la foto se agrega después
  const cats = new Map(); I.fotos.forEach(f => { const lc = !f.leyenda && f.texto ? listaCatalogo(f.texto) : []; if (lc.length >= 2) cats.set(f.uid, lc); });
  const enCat = new Set(unirCatalogos([...cats.values()]));
  I.fotos.forEach(f => {
    // v2.49: la foto ya se leyó con IA (lista: un producto por renglón; producto: su nombre y precio)
    if (f.ia && f.ia.productos.length && (f.ia.modo === 'lista' || f.ia.productos.length > 1) && !f.leyenda) {
      f.ia.productos.forEach((x, i) => out.push(ajuste({ ...deIA(x, c), uid: f.uid + '-ia' + i, fuente: f.archivo, categoria: 'General', variantes: [] })));
      return; }
    if (cats.has(f.uid)) { const usd = I.opts.moneda === 'usd', aP = v => usd ? Math.round(v * c) : v;
      cats.get(f.uid).forEach((x, i) => { if (!enCat.has(x)) return; out.push(ajuste({ nombre: x.nombre, costo_usd: usd ? x.precio : Math.round(x.precio / c * 10000) / 10000, precio_ars: aP(x.precio), categoria: x.categoria || 'General', variantes: [], ...(x.detalle ? { descripcion: x.detalle } : {}), ...(x.escalas && I.opts.escalas !== 'no' ? { escalas: x.escalas.map(e => ({ q: e.q, p: aP(e.p) })) } : {}), uid: f.uid + '-c' + i, fuente: f.archivo + ' · catálogo', revisar: x.cortado, cortado: x.cortado })); });
      return; }
    if (I.fotoModo === 'lista' && !f.leyenda) {   // la foto es una LISTA con varios productos
      parsearLista(f.texto, c, 'General', I.opts.moneda).forEach((x, i) => out.push(ajuste({ ...x, uid: f.uid + '-' + i, fuente: f.archivo })));
      return;
    }
    // cada foto = un producto: primero el texto que la acompaña (WhatsApp), después lo escrito en la foto, después el nombre del archivo
    let d = null;
    const pub = f.bruto ? parsearPublicacion(f.bruto) : null;   // v2.44: nombre limpio, escalas, descripción, variantes y mínimo
    if (pub && (pub.nombre || pub.precio)) {
      const usd = I.opts.moneda === 'usd', pr = pub.precio;
      d = { nombre: pub.nombre, costo_usd: pr > 0 ? (usd ? pr : Math.round(pr / c * 10000) / 10000) : null, precio_ars: pr > 0 ? (usd ? Math.round(pr * c) : pr) : null, descripcion: pub.descripcion || null, pub };
    }
    else if (f.leyenda) { const l = parsearLista(f.leyenda, c, 'General', I.opts.moneda).find(x => x.costo_usd > 0); if (l) d = { nombre: l.nombre, costo_usd: l.costo_usd, precio_ars: l.precio_ars, inferido: l.inferido }; else d = { ...deTextoDeFoto(f.leyenda, c, I.opts.moneda) }; }
    if (!d && f.ia && f.ia.productos.length) d = deIA(f.ia.productos[0], c);   // v2.49: leída con IA
    const dOcr = f.texto ? deTextoDeFoto(f.texto, c, I.opts.moneda, f.lineas) : null;
    if (dOcr && !nombreCreible(dOcr.nombre)) dOcr.nombre = '';   // manchas de la foto leídas como letras ("au Eo"): no es un nombre
    const dArch = deArchivoNombre(f.archivo, c, I.opts.moneda);   // "ZAPATILLA NIKE - PRECIO 70000.jpg"
    // el nombre del archivo dice "precio …": se escribió a propósito, así que gana a lo que se lea en la foto
    if (!d && dArch && dArch.explicito) d = { nombre: dArch.nombre || (dOcr && dOcr.nombre) || '', costo_usd: dArch.costo_usd, precio_ars: dArch.precio_ars };
    if (!d) d = dOcr || { nombre: '', costo_usd: null, precio_ars: null };
    if (!(d.costo_usd > 0) && dOcr && dOcr.costo_usd > 0) Object.assign(d, { costo_usd: dOcr.costo_usd, precio_ars: dOcr.precio_ars, inferido: dOcr.inferido });
    if (!(d.costo_usd > 0) && dArch && dArch.costo_usd > 0) Object.assign(d, { costo_usd: dArch.costo_usd, precio_ars: dArch.precio_ars });
    if (!d.nombre) d.nombre = (dOcr && dOcr.nombre) || (dArch && dArch.nombre) || nombreDeArchivo(f.archivo) || '';
    const px = d.pub; delete d.pub;
    const ia = d.iaLeido ? { escalas: d.escalas, minimo: d.minimo } : null; if (ia) { delete d.escalas; delete d.minimo; }
    const extra = ia ? { variantes: [], ...(ia.escalas ? { escalas: ia.escalas } : {}), ...(ia.minimo ? { minimo: ia.minimo } : {}) } : px ? { variantes: px.variantes || [], ...(px.escalas.length >= 2 && I.opts.escalas !== 'no' ? { escalas: px.escalas.map(e => ({ q: e.q, p: I.opts.moneda === 'usd' ? Math.round(e.p * c) : e.p })) } : {}), ...(px.minimo ? { minimo: px.minimo } : {}), ...(px.pvp ? { pvp: px.pvp } : {}), ...(px.unidad ? { unidad: px.unidad } : {}) } : { variantes: [] };
    out.push(ajuste({ ...d, ...extra, uid: f.uid, foto: f.foto, fotoUrl: f.url, captura: !!f.captura, categoria: 'General', fuente: f.fuente || 'foto', revisar: true }));
  });
  // ediciones hechas a mano en la revisión
  out.forEach(it => {
    const e = I.ed[it.uid]; if (!e) return;
    if (e.nombre != null) it.nombre = e.nombre;
    if (e.costoArs != null) { it.precio_ars = e.costoArs; it.costo_usd = e.costoArs > 0 ? Math.round(e.costoArs / c * 10000) / 10000 : null; it.inferido = false; }
    if (e.descripcion) { it.descripcion = e.descripcion; it.descIA = true; }
  });
  // v2.45 · catálogo maestro: lo que entró incompleto se completa (nombre cortado, marca, descripción, foto)
  out.forEach(x => {
    const e = I.ed[x.uid] || {}; if (e.sinMaestro || !(x.nombre || '').trim()) return;
    const orig = x.nombre, M = enCache(orig); if (!M || !M.length) return;
    const elegido = e.maestroId != null ? M.find(m => m.id === e.maestroId) : null;
    const d = elegido ? { tipo: 'seguro', m: elegido, opciones: M } : decidir(orig, M); if (!d) return;
    x.maestro = { tipo: d.tipo, opciones: d.opciones || [], orig };
    if (d.tipo === 'marca' && !x.marca) x.marca = d.marca;
    if (d.tipo !== 'seguro') return;
    const kc = claveM(nombreDe(d.m)), ko = claveM(orig), renom = !!elegido || !!x.cortado || (kc.startsWith(ko) && kc !== ko);
    const c = completar(x, d.m, renom && e.nombre == null);
    if (c.nombre) x.nombre = c.nombre; if (c.marca) x.marca = c.marca; if (c.descripcion) x.descripcion = c.descripcion;
    if (c.foto_url && !x.foto && !x.imagen_url) { x.imagen_url = c.foto_url; x.fotoMaestro = true; }
    Object.assign(x.maestro, { id: d.m.id, nombre: nombreDe(d.m), renombrado: !!c.nombre, completo: Object.keys(c) });
  });
  out.forEach(it => { const e = I.ed[it.uid]; if (e && e.descripcion) it.descripcion = e.descripcion; });
  const faltanM = out.filter(x => (x.nombre || '').trim() && !(I.ed[x.uid] || {}).sinMaestro && !enCache(x.nombre)).map(x => x.nombre);
  if (faltanM.length && !I.buscandoM && !maestroApagado()) { I.buscandoM = true; buscarMaestro(faltanM.slice(0, 900)).finally(() => { I.buscandoM = false; procesar(); refrescar(); }); }
  const rech = new Set(Object.entries(I.ed).filter(([, e]) => e.mismo === false).map(([u]) => u));
  let items = cruzar(out.filter(x => (x.nombre || '').trim() || x.foto), P.prods, rech);
  items.forEach(x => { if (x.duda && I.ed[x.uid] && I.ed[x.uid].mismo === true) x.duda = false; });
  const ult = new Map(); items.forEach((x, i) => { if (x.existente) ult.set(x.existente.id, i); });
  items = items.filter((x, i) => !x.existente || ult.get(x.existente.id) === i);
  items.forEach(x => {
    const e = I.ed[x.uid]; x.incluir = x.duda ? false : e && e.incluir != null ? e.incluir : x.costo_usd > 0 && !!(x.nombre || '').trim();
    // foto para la tienda: 'usar' | 'no'. Las capturas vienen en 'no' (tienen el precio del proveedor); se pueden recortar.
    if (x.foto) x.usoFoto = (e && e.usoFoto) || (I.sinFotos ? 'no' : x.captura ? 'no' : 'usar');
  });
  I.items = items.length ? items : null;
}
// v2.45 · lo que aportó el catálogo maestro (o las opciones para elegir)
function mLinea(x) {
  const m = x.maestro; if (!m) return '';
  if (m.id) return `<br><small class="imp-m">📚 Completado con el catálogo${m.renombrado ? ` (antes: “${esc(m.orig)}”)` : ''}${x.fotoMaestro ? ' · con foto' : ''} <button type="button" class="linkb" data-act="i-msin" data-u="${esc(x.uid)}">Deshacer</button></small>`;
  if (!m.opciones.length) return m.tipo === 'marca' ? '<br><small class="imp-m">📚 Marca del catálogo</small>' : '';
  return `<br><select class="fi fi-s imp-msel" data-change="i-mel" data-u="${esc(x.uid)}" aria-label="Elegir del catálogo maestro"><option value="">📚 ¿Es alguno de estos?</option>${m.opciones.map(o => `<option value="${o.id}">${esc(nombreDe(o))}</option>`).join('')}<option value="no">Ninguno</option></select>`;
}
on('i-msin', d => { I.ed[d.u] = { ...(I.ed[d.u] || {}), sinMaestro: true, maestroId: null }; procesar(); refrescar(); });
on('i-mel', (d, el) => { const e = I.ed[d.u] = { ...(I.ed[d.u] || {}) }; if (el.value === 'no') e.sinMaestro = true; else if (el.value) { e.maestroId = Number(el.value); e.sinMaestro = false; } procesar(); refrescar(); });
const listos = () => (I.items || []).filter(x => x.incluir && x.costo_usd > 0 && (x.nombre || '').trim());
const pv = costoUsd => precioArs(costoUsd, cot(), Number(I.pub.margen) / 100);
const etiquetaUnidad = (u, n) => { const b = (UNIDADES.find(x => x[0] === u) || ['', 'Unidad'])[1]; return CON_CONTENIDO.includes(u) && n ? `${b} x${n}` : b; };

/* ---------- LISTA VIVA: qué cambió respecto del catálogo ---------- */
const margenDe = p => p.margen_override != null ? Number(p.margen_override) : Number(P.t.margen_1);
const ventaDe = (p, costo) => precioArs(costo, cot(), margenDe(p));
const cambio = x => { const e = x.existente; if (!e || !(Number(e.costo_usd) > 0) || !(x.costo_usd > 0)) return 0; const d = (x.costo_usd - Number(e.costo_usd)) / Number(e.costo_usd); return Math.abs(d) < 0.005 ? 0 : d; };
export function diffLista() {
  const ok = listos(), upd = ok.filter(x => x.existente), suben = upd.filter(x => cambio(x) > 0), bajan = upd.filter(x => cambio(x) < 0);
  const tocados = new Set((I.items || []).filter(x => x.existente).map(x => x.existente.id)), activos = P.prods.filter(p => p.activo);
  // "no vinieron": solo tiene sentido si la lista cubre buena parte del catálogo
  const faltan = tocados.size >= 5 && tocados.size >= activos.length * 0.3 ? activos.filter(p => !tocados.has(p.id)) : [];
  const prom = L => L.length ? Math.round(L.reduce((a, x) => a + Math.abs(cambio(x)), 0) / L.length * 100) : 0;
  return { upd, suben, bajan, iguales: upd.length - suben.length - bajan.length, nuevos: ok.filter(x => !x.existente), faltan, dudas: (I.items || []).filter(x => x.duda), promSube: prom(suben), promBaja: prom(bajan) };
}
function vistaListaViva() {
  if (I.destino !== 'mis' || !I.items) return '';
  const D = diffLista(); if (!D.upd.length && !D.dudas.length) return '';
  return `<div class="lv" id="lv"><b>🔄 Lista viva · qué cambió respecto de tu catálogo</b>
    <div class="lv-n"><span class="lv-up">⬆️ <b>${D.suben.length}</b> subieron${D.suben.length ? ' (prom. +' + D.promSube + '%)' : ''}</span><span class="lv-dn">⬇️ <b>${D.bajan.length}</b> bajaron${D.bajan.length ? ' (prom. −' + D.promBaja + '%)' : ''}</span><span>＝ <b>${D.iguales}</b> sin cambio</span><span>🆕 <b>${D.nuevos.length}</b> nuevos</span>${D.faltan.length ? `<span>❓ <b>${D.faltan.length}</b> no vinieron</span>` : ''}</div>
    ${D.dudas.length ? `<p class="lv-duda">🤔 Hay ${D.dudas.length} ${D.dudas.length === 1 ? 'producto parecido' : 'productos parecidos'} a uno que ya tenés: decidí abajo si es el mismo.</p>` : ''}
    ${D.faltan.length ? `<details class="lv-f"><summary>Ver los ${D.faltan.length} que no vinieron en esta lista</summary><p class="hint">${esc(D.faltan.slice(0, 40).map(p => p.nombre).join(' · '))}${D.faltan.length > 40 ? ' y ' + (D.faltan.length - 40) + ' más' : ''}</p></details>
      <label class="chk"><input type="checkbox" data-change="i-faltan" ${I.ocultarFaltan ? 'checked' : ''}> Ocultarlos de mi tienda (el proveedor ya no los tiene)</label>` : ''}
    <p class="hint">Al cargar, tus precios de venta se recalculan con tu ganancia y te dejamos listo el aviso para tus clientes.</p></div>`;
}
function armarAviso(D, margenNuevos) {
  const t = P.t, L = [], top = (arr, f) => arr.slice(0, 12).map(f).concat(arr.length > 12 ? [`…y ${arr.length - 12} más`] : []);
  const pvN = x => precioArs(x.costo_usd, cot(), margenNuevos);
  L.push(`📢 *Lista actualizada · ${t.nombre}* (${new Date().toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })})`);
  const sube = D.suben.filter(x => ventaDe(x.existente, x.costo_usd) !== ventaDe(x.existente, x.existente.costo_usd)), baja = D.bajan.filter(x => ventaDe(x.existente, x.costo_usd) !== ventaDe(x.existente, x.existente.costo_usd));
  const lin = x => `• ${x.existente.nombre}: ${fmt(ventaDe(x.existente, x.existente.costo_usd))} → ${fmt(ventaDe(x.existente, x.costo_usd))}`;
  if (baja.length) L.push('', `⬇️ *Bajaron (${baja.length})*`, ...top(baja, lin));
  if (sube.length) L.push('', `⬆️ *Actualizaron precio (${sube.length})*`, ...top(sube, lin));
  if (D.nuevos.length) L.push('', `🆕 *Novedades (${D.nuevos.length})*`, ...top(D.nuevos, x => `• ${x.nombre.trim()}: ${fmt(pvN(x))}`));
  if (D.ocultos && D.ocultos.length) L.push('', `❌ *Sin stock por ahora (${D.ocultos.length})*: ${D.ocultos.slice(0, 10).map(p => p.nombre).join(', ')}${D.ocultos.length > 10 ? '…' : ''}`);
  if (L.length === 1) return '';
  L.push('', 'Mirá todos los precios y hacé tu pedido acá:', urlTiendaDe(t.slug));
  return L.join('\n');
}
const vistaAviso = () => AV.texto ? `<div class="lv lv-ok" id="lv-aviso"><b>📢 Avisales a tus clientes</b><p class="hint">${esc(AV.resumen)} Editá el mensaje si querés y compartilo en tus grupos, estados o lista de difusión.</p>
    <textarea class="fi" id="lv-txt" rows="9" data-input="lv-txt">${esc(AV.texto)}</textarea>
    <div class="lv-acc"><a class="btn btn-wa btn-sm" id="lv-wa" target="_blank" rel="noopener" href="${esc(waLink('', AV.texto))}">Compartir por WhatsApp</a><button class="btn btn-s btn-sm" data-act="lv-copiar">📋 Copiar</button><button class="btn-link" data-act="lv-cerrar">Listo, ocultar</button></div>
    ${AV.nuevos.length || AV.bajan.length ? `<div class="lv-fly"><b>📸 Promocionalos con un flyer</b><div class="lv-acc">${AV.nuevos.length ? `<button class="btn btn-p btn-sm" data-act="lv-flyer" data-k="nuevos">✨ Flyer con los nuevos (${Math.min(4, AV.nuevos.length)})</button>` : ''}${AV.bajan.length ? `<button class="btn btn-s btn-sm" data-act="lv-flyer" data-k="bajan">⚡ Flyer con los que bajaron (${Math.min(4, AV.bajan.length)})</button>` : ''}</div></div>` : ''}</div>` : '';
on('lv-txt', (d, el) => { AV.texto = el.value; const a = $('#lv-wa'); if (a) a.href = waLink('', AV.texto); });
on('lv-copiar', () => copiar(AV.texto));
on('lv-cerrar', () => { AV.texto = ''; AV.resumen = ''; AV.nuevos = []; AV.bajan = []; P.repintar(); });
on('lv-flyer', d => {
  const ids = d.k === 'bajan' ? AV.bajan : AV.nuevos.map(n => (P.prods.find(p => p.nombre === n) || {}).id).filter(Boolean);
  if (P.flyerDe) P.flyerDe(ids.slice(0, 4), d.k === 'bajan' ? '⚡ Oferta' : '✨ Nuevo Ingreso');
});
on('i-faltan', (d, el) => { I.ocultarFaltan = el.checked; });
on('i-mismo', d => { (I.ed[d.u] = I.ed[d.u] || {}).mismo = d.v === '1'; if (d.v === '1') I.ed[d.u].incluir = true; procesar(); P.repintar(); });

/* ---------- vista ---------- */
function vistaTablas() {
  return I.tablas.map((tb, ti) => !tb.det ? '' : tb.web ? vistaCatalogoWeb(tb, ti) : avisosTabla(tb, ti) + `<details class="card" style="margin-top:10px" ${tb.det.reconocido && tb.map.nombre != null ? '' : 'open'}><summary><b>${esc(tb.archivo)}</b> · ${tb.web ? 'web del proveedor (' + esc(tb.web.plataforma) + ')' : 'reconocido como ' + esc(tb.det.plataforma)}</summary>
    ${tb.hojas && tb.hojas.length > 1 ? `<div class="fg" style="margin-top:8px"><label class="flabel">Hoja</label><select class="fi" data-change="i-hoja" data-t="${ti}">${tb.hojas.map((h, i) => `<option value="${i}" ${tb.hoja === i ? 'selected' : ''}>${esc(h.nombre)} (${h.filas.length} filas)</option>`).join('')}</select></div>` : ''}
    <p class="hint" style="margin:6px 0">Revisá que cada dato esté en la columna correcta:</p>
    <div class="row2">${CAMPOS.map(([k, n]) => `<div class="fg"><label class="flabel">${n}</label><select class="fi" data-change="i-map" data-t="${ti}" data-k="${k}"><option value="">— no importar —</option>${tb.det.head.map((h, i) => `<option value="${i}" ${tb.map[k] === i ? 'selected' : ''}>${esc(h || 'Columna ' + (i + 1))}</option>`).join('')}</select></div>`).join('')}</div>
    <div class="row2"><div class="fg"><label class="flabel">Los precios están en</label><select class="fi" data-change="i-topt" data-t="${ti}" data-k="moneda"><option value="ars" ${tb.opts.moneda === 'ars' ? 'selected' : ''}>Pesos (ARS)</option><option value="usd" ${tb.opts.moneda === 'usd' ? 'selected' : ''}>Dólares (USD)</option><option value="brl" ${tb.opts.moneda === 'brl' ? 'selected' : ''}>Reales (R$)</option><option value="cny" ${tb.opts.moneda === 'cny' ? 'selected' : ''}>Yuanes (¥)</option><option value="eur" ${tb.opts.moneda === 'eur' ? 'selected' : ''}>Euros (€)</option></select></div>
    <div class="fg"><label class="flabel">Ese precio es</label><select class="fi" data-change="i-topt" data-t="${ti}" data-k="tipo"><option value="costo" ${tb.opts.tipo === 'costo' ? 'selected' : ''}>Mi costo (lo que pago)</option><option value="venta" ${tb.opts.tipo === 'venta' ? 'selected' : ''}>Mi precio de venta</option></select></div></div>
    ${tb.opts.tipo === 'venta' ? `<div class="fg"><label class="flabel">¿Qué ganancia tenía ese precio? (%) — la usamos para calcular tu costo</label><input class="fi" type="number" min="0" max="900" value="${esc(tb.opts.margen)}" data-input="i-topt" data-t="${ti}" data-k="margen"></div>` : ''}</details>`).join('');
}
// v2.31.1: lo que hay que ver aunque el detalle de columnas esté cerrado (fotos del Excel, hojas juntas, idioma)
function avisosTabla(tb, ti) {
  const nf = tb.fotos ? tb.fotos.filter(Boolean).length : 0;
  return (tb.bloques ? `<p class="hint" style="margin:10px 0 0">📑 <b>${esc(tb.archivo)}</b>: juntamos ${tb.hojas && tb.hojas.length > 2 ? `las ${tb.hojas.length - 1} hojas` : 'los bloques de la planilla'} en una sola lista${nf ? ` · 📸 con <b>${nf} ${nf === 1 ? 'foto sacada' : 'fotos sacadas'} del Excel</b>` : ''}.</p>` : '')
    + (tb.idioma && tb.idioma !== 'es' && !tb.traducida ? `<div class="warn-box" style="margin-top:8px">🌐 Los nombres de <b>${esc(tb.archivo)}</b> parecen estar en <b>${esc(NOMBRE_IDIOMA[tb.idioma] || tb.idioma)}</b>. <button type="button" class="btn btn-s btn-sm" data-act="i-trad" data-t="${ti}">Traducir al español</button> <span class="hint">Las marcas y los modelos pueden cambiar: revisalos.</span></div>` : '')
    + (tb.traducida ? `<p class="hint" style="margin:8px 0 0">🌐 Nombres de ${esc(tb.archivo)} traducidos al español. <button type="button" class="linkb" data-act="i-trad-x" data-t="${ti}">Volver al original</button></p>` : '');
}
function vistaOpcionesLectura() {
  if (!I.texto.trim() && !I.fotos.length) return '';
  const hayFotoSola = I.fotos.some(f => !f.leyenda);
  return `<div class="card" style="margin-top:10px"><b>Precios leídos de fotos, WhatsApp o texto</b>
    ${hayFotoSola ? `<div class="fg" style="margin-top:8px"><label class="flabel">Las fotos son…</label><select class="fi" data-change="i-fmodo"><option value="producto" ${I.fotoModo === 'producto' ? 'selected' : ''}>Una foto por producto (catálogo / canal del proveedor)</option><option value="lista" ${I.fotoModo === 'lista' ? 'selected' : ''}>Una lista de precios con muchos productos (captura de Excel o de una lista)</option></select></div>` : ''}
    <div class="row2"><div class="fg"><label class="flabel">El precio que aparece es</label><select class="fi" data-change="i-opt" data-k="tipo"><option value="costo" ${I.opts.tipo === 'costo' ? 'selected' : ''}>Lo que me cobra el proveedor (mi costo)</option><option value="venta" ${I.opts.tipo === 'venta' ? 'selected' : ''}>Un precio de venta</option><option value="ninguno" ${I.opts.tipo === 'ninguno' ? 'selected' : ''}>No usarlo: cargo el costo yo</option></select></div>
    <div class="fg"><label class="flabel">Números sin $ ni USD son</label><select class="fi" data-change="i-opt" data-k="moneda"><option value="ars" ${I.opts.moneda === 'ars' ? 'selected' : ''}>Pesos</option><option value="usd" ${I.opts.moneda === 'usd' ? 'selected' : ''}>Dólares</option></select></div></div>
    ${I.opts.tipo === 'venta' ? `<div class="fg"><label class="flabel">¿Qué ganancia tenía ese precio? (%)</label><input class="fi" type="number" min="0" max="900" value="${esc(I.opts.margen)}" data-input="i-opt" data-k="margen"></div>` : ''}
    ${(I.items || []).some(x => x.escalas) || I.opts.escalas === 'no' ? `<div class="fg"><label class="flabel">Los precios por cantidad de las publicaciones (10x · 20x · 50x…)</label><select class="fi" data-change="i-opt" data-k="escalas"><option value="publicar" ${I.opts.escalas !== 'no' ? 'selected' : ''}>Publicarlos tal cual en mi tienda</option><option value="no" ${I.opts.escalas === 'no' ? 'selected' : ''}>No usarlos: van mis márgenes</option></select></div>` : ''}
    ${iaHtml()}
    <p class="hint">Lo leído de una foto puede tener errores: los marcamos con 🔎 para que los revises.</p>
    ${I.fotos.some(f => f.foto) ? `<p class="hint">📸 <b>Fotos con el precio del proveedor:</b> sirven para leer tu costo, pero no para publicarlas (tu cliente vería ese precio). Las <b>capturas de pantalla</b> ya vienen en "Sin foto". En cada producto podés elegir <b>Usar foto</b>, <b>Sin foto</b> o <b>✂️ Recortar</b> solo el producto.</p>
    <label class="chk"><input type="checkbox" data-change="i-sinfotos" ${I.sinFotos ? 'checked' : ''}> No usar ninguna de estas imágenes como foto (solo leer nombre y costo)</label>` : ''}</div>`;
}
function vistaPublicar(nNuevos) {
  if (I.destino !== 'mis' || !nNuevos) return '';
  const u = I.pub;
  return `<div class="card" style="margin-top:10px"><b>Cómo publicar los ${nNuevos} productos nuevos</b>
    <div class="row2" style="margin-top:8px"><div class="fg"><label class="flabel">Tu ganancia sobre el costo (%)</label><input class="fi" type="number" min="0" max="900" value="${esc(u.margen)}" data-input="i-pub" data-k="margen"></div>
    <div class="fg"><label class="flabel">Categoría (si no viene en el archivo)</label><input class="fi" maxlength="60" value="${esc(u.categoria)}" placeholder="Ej: Perfumes" data-input="i-pub" data-k="categoria"></div></div>
    <div class="row2"><div class="fg"><label class="flabel">Se venden por</label><select class="fi" data-change="i-pub" data-k="unidad">${UNIDADES.map(([k, n]) => `<option value="${k}" ${u.unidad === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    ${CON_CONTENIDO.includes(u.unidad) ? `<div class="fg"><label class="flabel">¿Cuántas unidades trae cada ${esc(etiquetaUnidad(u.unidad).toLowerCase())}?</label><input class="fi" type="number" min="1" max="100000" value="${esc(u.contenido)}" placeholder="Ej: 12" data-input="i-pub" data-k="contenido"></div>` : '<div></div>'}</div>
    ${P.t.modalidad !== 'minorista' ? `<div class="fg"><label class="flabel">Precio mayorista</label><select class="fi" data-change="i-pub" data-k="unico"><option value="0" ${!u.unico ? 'selected' : ''}>Con descuento por cantidad</option><option value="1" ${u.unico ? 'selected' : ''}>Precio único (mismo precio sin importar la cantidad)</option></select></div>` : ''}
    <div class="fg"><label class="flabel">Organizar tu tienda</label><select class="fi" data-change="i-pub" data-k="agrupar"><option value="categoria" ${u.agrupar !== 'marca' ? 'selected' : ''}>Por categoría</option><option value="marca" ${u.agrupar === 'marca' ? 'selected' : ''}>Por marca</option></select>${u.agrupar === 'marca' ? gruposHtml() : ''}</div>
    ${descIAHtml()}
    <label class="chk"><input type="checkbox" data-change="i-pub" data-k="visible" ${u.visible ? 'checked' : ''}> Publicarlos ya en la tienda (si no, quedan ocultos para revisarlos)</label>
    <p class="hint">Los productos que ya existen solo actualizan su costo (y el stock o la foto si faltaban): no cambian cómo se publican.</p></div>`;
}
function fila(x) {
  const e = x.existente, estado = !(x.costo_usd > 0) ? '<span class="tag bad">falta el costo</span>' : I.destino !== 'mis' ? (e ? `<span class="tag ok">→ ${esc(e.nombre)}</span>` : '<span class="tag">no está en tu catálogo</span>') : x.duda ? `<span class="lv-q">¿Es “${esc(e.nombre)}”?<br><button class="btn btn-s btn-sm" data-act="i-mismo" data-u="${esc(x.uid)}" data-v="1">Sí, es el mismo</button> <button class="btn btn-s btn-sm" data-act="i-mismo" data-u="${esc(x.uid)}" data-v="0">No, es nuevo</button></span>`
    : e ? (() => { const c = cambio(x); return c ? `<span class="tag ${c > 0 ? 'warn' : 'ok'}">${c > 0 ? '⬆️ +' : '⬇️ −'}${Math.abs(Math.round(c * 100))}%</span><br><small class="muted">${fmt(ventaDe(e, e.costo_usd))} → <b>${fmt(ventaDe(e, x.costo_usd))}</b></small>` : '<span class="tag">sin cambio</span>'; })() + (x.aprox ? `<br><small class="muted">≈ ${esc(e.nombre)} <button class="btn-link" data-act="i-mismo" data-u="${esc(x.uid)}" data-v="0">no es</button></small>` : '')
    : '<span class="tag ok">nuevo</span>';
  const costoArs = x.costo_usd > 0 ? Math.round(x.costo_usd * cot()) : '';
  return `<tr class="${x.incluir ? '' : 'off'}"><td><input type="checkbox" aria-label="Incluir" data-change="i-inc" data-u="${esc(x.uid)}" ${x.incluir ? 'checked' : ''}></td>
    <td>${x.fotoUrl ? `<img class="imp-th${x.usoFoto === 'no' ? ' imp-th-no' : ''}" src="${esc(x.fotoUrl)}" alt=""><select class="imp-uso" aria-label="Foto para la tienda" data-change="i-uso" data-u="${esc(x.uid)}"><option value="usar" ${x.usoFoto === 'usar' ? 'selected' : ''}>Usar foto</option><option value="no" ${x.usoFoto === 'no' ? 'selected' : ''}>Sin foto</option><option value="recortar">✂️ Recortar…</option></select>${x.captura ? '<small class="muted">captura</small>' : ''}` : x.imagen_url ? `<img class="imp-th" src="${esc(x.imagen_url)}" alt="" loading="lazy">` : ''}</td>
    <td><input class="fi fi-s" maxlength="160" value="${esc(x.nombre || '')}" placeholder="Escribí el nombre" data-input="i-ed" data-u="${esc(x.uid)}" data-k="nombre">${x.iaLeido ? ' <span title="Leído con IA: revisalo igual">✨</span>' : x.revisar ? ' <span title="Leído de una foto: revisalo">🔎</span>' : ''}${x.descIA ? ' <small class="tag" title="' + esc(String(x.descripcion || '').slice(0, 300)) + '">📝 descripción IA</small>' : ''}${x.variantes && x.variantes.length ? '<br><small class="muted">' + esc(x.variantes.join(', ')) + '</small>' : ''}${mLinea(x)}${x.escalas ? `<br><small class="imp-esc">🔢 ${x.escalas.map((e, i) => `x${i === 0 && x.minimo ? x.minimo : e.q} ${fmt(e.p)}`).join(' · ')}</small>` : x.minimo ? `<br><small class="imp-esc">Desde ${x.minimo} u.</small>` : ''}${x.descripcion ? `<br><small class="muted imp-desc" title="${esc(x.descripcion)}">📝 ${esc(x.descripcion.length > 110 ? x.descripcion.slice(0, 110) + '…' : x.descripcion)}</small>` : ''}<br><small class="muted">${esc(x.fuente || '')}${x.activo === false ? ' · estaba oculto' : ''}</small></td>
    <td><input class="fi fi-s" type="number" min="0" step="any" value="${costoArs}" placeholder="$" data-input="i-ed" data-u="${esc(x.uid)}" data-k="costo" style="max-width:110px">${x.inferido ? '<br><small class="muted">número sin $: revisalo</small>' : ''}</td>
    ${I.destino === 'mis' ? `<td class="r">${x.costo_usd > 0 ? fmt(x.existente && !x.duda ? ventaDe(x.existente, x.costo_usd) : pv(x.costo_usd)) : '—'}</td>` : ''}<td>${estado}</td></tr>`;
}
function vistaRecorte() {
  const f = I.fotos.find(x => x.uid === I.recorte.uid); if (!f) return '';
  return `<div class="modal-bg"><div class="modal modal-ancho" role="dialog" aria-modal="true"><div class="view-title">✂️ Recortar la foto</div>
    <p class="hint">Arrastrá con el dedo o el mouse sobre la imagen para marcar <b>solo el producto</b> (dejá afuera el precio del proveedor y lo de WhatsApp).</p>
    <div id="rec-box" class="rec-box"><img id="rec-img" src="${esc(f.url)}" alt="" draggable="false"><div id="rec-sel" class="rec-sel"></div></div>
    <button class="btn btn-p" style="margin-top:10px" data-act="i-rec-ok" disabled>Usar este recorte</button><button class="btn btn-s" style="margin-top:8px" data-act="i-rec-no">Cancelar</button></div></div>`;
}
/* ---------- traer desde la web del proveedor (v2.18 · v2.19) ---------- */
const hace = ts => { const m = Math.round((Date.now() - ts) / 60000); return m < 2 ? 'recién' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} días`; };
function vistaRestaurar() {
  const R = I.restaurable; if (!R || I.tablas.some(t => t.web)) return '';
  const partes = (R.tablas || []).map(t => `${t.prods.length} de ${t.host}`);
  if (R.parcial && R.parcial.prods) partes.push(`${R.parcial.prods.length} de ${R.parcial.host} (lectura cortada)`);
  return `<div class="lv lv-ok" id="w-rest"><b>💾 Tenés productos leídos que todavía no cargaste</b><p class="hint" style="margin:4px 0">${esc(partes.join(' · '))} · guardado ${hace(R.ts)} en este navegador.</p>
    <div class="lv-acc"><button class="btn btn-p btn-sm" data-act="w-recuperar">Recuperar y seguir</button><button class="btn btn-s btn-sm" data-act="w-descartar">Descartar</button></div></div>`;
}
// v2.33 · v2.33.1: qué trajo cada PDF (fotos de cada fila, descripciones, idioma) y qué falta
function vistaPdf() {
  if (!I.pdfTextos || !I.pdfTextos.length) return '';
  const sinFotos = I.pdfTextos.filter(p => !p.fotos.size), conFotos = I.pdfTextos.filter(p => p.fotos.size), nDesc = I.pdfTextos.reduce((a, p) => a + p.descs.size, 0);
  const idioma = p => p.idioma && p.idioma !== 'es' && NOMBRE_IDIOMA[p.idioma] ? `<p class="hint imp-pdf-idioma" style="margin:6px 0 0">🌐 ${p.traducido ? `<b>${esc(p.archivo)}</b>: traducido del ${esc(NOMBRE_IDIOMA[p.idioma])} al español (los precios no cambian). <button type="button" class="linkb" data-act="i-pdf-orig" data-k="${I.pdfTextos.indexOf(p)}">Ver el original</button>`
    : `<b>${esc(p.archivo)}</b> parece estar en ${esc(NOMBRE_IDIOMA[p.idioma])}. <button type="button" class="btn btn-s btn-sm" data-act="i-pdf-trad" data-k="${I.pdfTextos.indexOf(p)}">Traducir al español</button>`}</p>` : '';
  return `<div class="lv imp-pdf" id="imp-pdf" role="note">
    ${conFotos.length ? `<b>📄 ${conFotos.length === 1 ? esc(conFotos[0].archivo) : conFotos.length + ' PDF'}: ${conFotos.reduce((a, p) => a + p.fotos.size, 0)} fotos sacadas del PDF, cada una con el producto de su fila</b><p class="hint" style="margin:4px 0 0">Revisalas en la lista: si alguna no corresponde, elegí “Sin foto”.</p>` : ''}
    ${sinFotos.length ? `<b${conFotos.length ? ' style="display:block;margin-top:8px"' : ''}>📄 ${sinFotos.length === 1 ? esc(sinFotos[0].archivo) : sinFotos.length + ' PDF'}: importamos nombres y precios, sin fotos</b><p class="hint" style="margin:4px 0 0">${sinFotos.some(p => p.ocr) ? 'Es un PDF escaneado (cada página es una foto), así que no hay fotos sueltas para sacar. ' : ''}Si tenés el Excel original (.xlsx) con las imágenes, o el chat de WhatsApp exportado (.zip), subilo también y traemos las fotos solas.</p>` : ''}
    ${nDesc ? `<label class="chk" style="margin-top:8px"><input type="checkbox" id="i-pdf-desc" data-change="i-pdf-desc" ${I.pdfDesc ? 'checked' : ''}> Importar también las descripciones del PDF (${nDesc} ${nDesc === 1 ? 'producto' : 'productos'})</label>` : ''}
    ${I.pdfTextos.map(idioma).join('')}</div>`;
}
function vistaElegir() {
  const E = I.web.elegir; if (!E) return '';
  const n = E.marcadas.length + (E.buscador && E.termino.trim() ? 1 : 0), es = E.nombresEs || {};
  return `<div class="lv wel" id="w-elegir"><b>Encontramos ${E.categorias.length} categorías en ${esc(E.host)}</b>
    <p class="hint" style="margin:4px 0">Elegí qué querés traer: es más rápido que leer toda la web y te llegan solo los productos que vendés.</p>
    ${E.buscador ? `<div class="fg"><label class="flabel" for="w-termino">Buscar en su web (una marca o un producto)</label><input class="fi" id="w-termino" data-asis="w-termino" data-input="w-termino" maxlength="80" value="${esc(E.termino)}" placeholder="Ej: Karseell"></div>` : ''}
    <div class="wel-cats">${E.categorias.map((c, i) => `<label class="chk" style="padding-left:${Math.min(c.nivel || 0, 3) * 18}px"><input type="checkbox" data-change="w-marcar" data-i="${i}" ${E.marcadas.includes(i) ? 'checked' : ''}> ${esc(es[c.nombre] || c.nombre)}${es[c.nombre] && es[c.nombre] !== c.nombre ? ` <small class="muted">(${esc(c.nombre)})</small>` : ''}</label>`).join('')}</div>
    <div class="lv-acc"><button class="btn btn-p btn-sm" data-act="w-elegido" ${n ? '' : 'disabled'}>Leer lo elegido${n ? ' (' + n + ')' : ''}</button><button class="btn btn-s btn-sm" data-act="w-todo">Leer toda la web (más lento)</button><button class="btn-link" data-act="w-elegir-no">cancelar</button></div></div>`;
}
const abrirWeb = () => { const W = I.web, u = String(W.pegarUrl || W.url || '').trim(); return u ? (/^https?:\/\//i.test(u) ? u : 'https://' + u) : ''; };
const linkWeb = () => { const a = abrirWeb(); return a ? ` → <a href="${esc(a)}" target="_blank" rel="noopener">abrir ${esc(a.replace(/^https?:\/\//, '').slice(0, 50))} ↗</a>` : ''; };
// dentro de "Traer desde la web": si la web no se dejó leer, lleva al recuadro único de pegar (abajo)
function vistaBloqueada() {
  if (!I.web.pegar) return '';
  return `<div class="lv wp-bloq" id="w-bloq"><b>🛡️ Esa web no deja que la lea un programa, pero la podés cargar igual</b>
    <p class="hint" style="margin:4px 0">Abrila en tu navegador${linkWeb()}, copiá la página (<b>Ctrl+A</b> y <b>Ctrl+C</b>) y pegala en el recuadro <b>📋 Pegar</b> de abajo. Reconocemos cada producto con su foto y su precio.</p>
    <div class="lv-acc"><button class="btn btn-s btn-sm" data-act="w-ir-pegar">📋 Ir al recuadro para pegar</button></div></div>`;
}
// Recuadro para pegar el texto de una lista (WhatsApp, mail, Excel). v2.33: ya no lee páginas web copiadas.
// Lo que se pega se reconoce solo (ver el evento 'paste' más abajo).
const SOLO_TABLAS = /\.(csv|tsv|xlsx|xlsm|xls|ods)$/i;
function vistaPegado() {
  if (!can('ocr')) return '<p class="hint imp-solo" id="pegar-box">En el plan Gratis cargás desde Excel o CSV. Leer fotos, PDF y chats de WhatsApp es parte del plan Pro.</p>';
  return `<div class="pegar-box" id="pegar-box"><label class="flabel" for="imp-t">📋 Pegar una lista</label>
    <textarea class="fi" id="imp-t" rows="3" data-asis="w-pegar" data-input="i-texto" placeholder="Pegá acá el texto de la lista que te mandó tu proveedor (uno por renglón: Perfume X 100ml $12.500)">${esc(I.texto)}</textarea>
    <p class="hint pegar-que">Texto de WhatsApp, mail o Excel: un producto por renglón, con su precio.</p>
    <details class="hint pegar-ayuda"><summary>¿Cómo traigo los productos de un canal o grupo de WhatsApp?</summary>
      <p><b>Grupo o chat:</b> en el celular abrí el grupo → ⋮ → Más → <b>Exportar chat</b> → <b>Incluir archivos</b> → guardalo y subí ese .zip arriba. Cada foto se une con su texto (nombre y precio).</p>
      <p><b>Canal:</b> WhatsApp no permite exportarlos ni leerlos desde afuera (tampoco con un enlace). Guardá las fotos del canal (mantené apretada la foto → Guardar) y subilas todas juntas: cada foto será un producto y leemos el precio escrito en la imagen. Si el canal tiene la lista escrita, copiala y pegala acá.</p></details></div>`;
}
function vistaWeb() {
  if (!can('ocr')) return vistaRestaurar();
  const W = I.web, listo = W.acepto && W.url.trim().length > 4, leidas = I.tablas.filter(t => t.web);
  return `${vistaRestaurar()}<details class="card web-prov" ${W.abierto || W.elegir ? 'open' : ''} data-asistente="web" id="web-prov"><summary data-act="w-abrir">🌐 <b>Traer productos desde la web del proveedor</b> <span class="tag ok">nuevo</span>${W.res ? `<br><small class="muted">${esc(W.res)}</small>` : ''}</summary>
    <p class="hint" style="margin:8px 0">Pegá el enlace de la tienda online de tu proveedor (la portada, “Productos”, una categoría o una búsqueda) y traemos nombre, costo, foto, categoría y, si querés, la descripción. Si la web está en otro idioma la traducimos, y si los precios están en dólares, reales o guaraníes los pasamos a tu moneda.</p>
    ${asisSwitch()}
    ${leidas.length ? `<p class="hint wp-leidas">✅ Ya leíste: ${esc(leidas.map(t => t.web.host + ' (' + t.web.prods.length + ')').join(' · '))}. <b>Para sumar otro proveedor o categoría</b>, pegá otro enlace y buscá de nuevo: lo leído se mantiene.</p>` : ''}
    <div class="fg"><label class="flabel" for="w-url">${leidas.length ? 'Otro enlace (otro proveedor o categoría)' : 'Enlace de la web del proveedor'}</label><input class="fi" id="w-url" data-asis="w-url" type="url" inputmode="url" autocomplete="off" maxlength="500" placeholder="https://tuproveedor.com/productos" value="${esc(W.url)}" data-input="w-url"></div>
    <div class="row2"><div class="fg"><label class="flabel" for="w-fotos">Fotos</label><select class="fi" id="w-fotos" data-asis="w-fotos" data-change="w-opt" data-k="fotos"><option value="copiar" ${W.fotos === 'copiar' ? 'selected' : ''}>Copiarlas a mi tienda (recomendado)</option><option value="enlace" ${W.fotos === 'enlace' ? 'selected' : ''}>Usar el enlace del proveedor</option><option value="no" ${W.fotos === 'no' ? 'selected' : ''}>Sin fotos</option></select></div>
    <div class="fg"><label class="flabel" for="w-limpiar">Nombres</label><select class="fi" id="w-limpiar" data-asis="w-limpiar" data-change="w-opt" data-k="limpiar"><option value="1" ${W.limpiar ? 'selected' : ''}>Ordenados y sin códigos</option><option value="0" ${!W.limpiar ? 'selected' : ''}>Como los tiene el proveedor</option></select></div></div>
    <label class="chk"><input type="checkbox" data-asis="w-trad" data-change="w-opt" data-k="traducir" ${W.traducir ? 'checked' : ''}> Traducir al español si la web está en portugués, inglés o chino</label>
    <label class="chk"><input type="checkbox" data-asis="w-desc" data-change="w-opt" data-k="desc" ${W.desc ? 'checked' : ''}> Traer también las descripciones (tarda más: abre cada producto)</label>
    <label class="chk"><input type="checkbox" data-asis="w-agot" data-change="w-opt" data-k="agotados" ${W.agotados ? 'checked' : ''}> Marcar como agotados los que el proveedor no tiene</label>
    <label class="chk web-ok"><input type="checkbox" data-asis="w-acepto" data-change="w-opt" data-k="acepto" ${W.acepto ? 'checked' : ''}><span>Soy cliente o revendedor de este proveedor y <b>tengo su permiso</b> para usar sus fotos y textos en mi tienda.</span></label>
    <button class="btn btn-p" style="margin-top:8px" data-act="w-traer" ${listo && !I.busy ? '' : 'disabled'}>🔎 Buscar productos</button>
    ${vistaElegir()}
    ${vistaBloqueada()}
    <details class="hint web-guia"><summary>¿Para qué sirve, cómo se usa y qué tener en cuenta?</summary>
      <p><b>Para qué sirve:</b> cargar en minutos el catálogo de uno o varios proveedores que venden por internet (de Argentina, Paraguay, Brasil, Estados Unidos…), sin tipear nada. Si ya tenés sus productos, actualiza tus costos y te muestra qué subió, qué bajó y qué hay de nuevo.</p>
      <p><b>Cómo se usa:</b> 1) Copiá el enlace de su web: la portada, “Productos”, una categoría o una búsqueda (por ejemplo, la página de una marca). 2) Tildá que tenés su permiso y tocá “Buscar productos”. 3) Si pegaste la portada, elegí las categorías que te interesan o buscá una marca. 4) En el panel del proveedor marcá qué categorías importar, revisá la moneda y el dólar al que le pagás. 5) Revisá la tabla, poné tu ganancia y cargá. Para sumar otro proveedor, pegá otro enlace: lo ya leído no se pierde.</p>
      <p><b>Monedas:</b> si la web muestra el precio en dólares (U$, US$) usamos ese, aunque también figure en reales o guaraníes. Si solo está en otra moneda, lo pasamos a dólares con la cotización que publica la propia web o con la de referencia del día. Después elegís a qué dólar le pagás a ese proveedor (oficial, blue, cripto/USDT o el tuyo) y tu costo en pesos queda exacto.</p>
      <p><b>Idioma:</b> si la web tiene versión en español la usamos; si no, traducimos nombres, categorías y descripciones al español (las marcas y los modelos no se traducen). Podés ver los nombres originales cuando quieras.</p>
      <p><b>No se pierde lo leído:</b> lo que vas encontrando se guarda en este navegador. Si se cierra sin querer, al volver a “Cargar o actualizar lista” te ofrecemos recuperarlo y seguir leyendo desde donde quedó.</p>
      <p><b>Qué tener en cuenta (Argentina)</b> · orientación general, no es asesoramiento legal:</p>
      <ul>
        <li><b>Fotos y textos tienen dueño</b> (Ley 11.723 de Propiedad Intelectual). Usalos solo si sos su cliente o revendedor y el proveedor está de acuerdo. Pedíselo por escrito: un WhatsApp alcanza para dejar constancia.</li>
        <li><b>Fotos con personas:</b> la imagen de una persona no se puede usar sin su consentimiento (art. 53 del Código Civil y Comercial). Preferí las fotos que muestran solo el producto.</li>
        <li><b>Marcas:</b> podés nombrar la marca del producto original que vendés, pero no presentarte como tienda oficial ni usar su logo como si fuera tuyo.</li>
        <li><b>Información veraz</b> (Ley 24.240 de Defensa del Consumidor): la foto, la traducción y la descripción tienen que corresponder a lo que entregás. Revisá precios y stock antes de publicar.</li>
        <li><b>Solo páginas públicas:</b> no entramos a catálogos con usuario y contraseña ni saltamos bloqueos o captchas (entrar sin permiso a un sistema restringido es delito: Ley 26.388). Respetamos las reglas del sitio para robots (robots.txt) y leemos despacio para no sobrecargarlo.</li>
      </ul>
      <p><b>Límites técnicos:</b> muchas webs tienen una protección anti-robots: se ven bien en tu navegador pero no dejan que las lea un programa. No la salteamos: en ese caso copiá la página desde tu navegador y pegala en el recuadro “📋 Pegar” (tu navegador ya la abrió, así que la cargás igual, con fotos y precios). Si la web pide iniciar sesión, pedile al proveedor la lista en Excel o PDF, o subí capturas de su catálogo. Los grandes portales (1688, Alibaba, AliExpress, Temu, Shein, Mercado Libre) no permiten leer su catálogo de forma automática: piden iniciar sesión y sus reglas lo prohíben. Traemos hasta ${MAX_PRODUCTOS} productos por vez (${MAX_FICHAS} en webs que hay que recorrer producto por producto): para más, usá el enlace de cada categoría. Los precios “a consultar” llegan sin costo y los completás en la tabla.</p>
      <p><b>¿Te falta la foto de algún producto?</b> En la ficha del producto tenés “Buscar la foto oficial”, “Traer foto y descripción desde un enlace” y una indicación lista para crear una imagen con IA.</p>
    </details></details>`;
}
/* panel de cada proveedor leído: idioma, moneda, dólar al que le pagás, categorías y búsqueda */
const catDe = p => (p.categoriaEs || p.categoria || '').trim() || 'Sin categoría';
const normal = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
function elegidosDe(w) {
  const q = normal(w.filtro.q).trim(), cats = w.filtro.cats;
  return w.prods.filter(p => (!cats || cats.includes(catDe(p))) && (!q || normal([p.nombreEs, p.nombre, p.marca, p.sku, catDe(p)].join(' ')).includes(q)));
}
const MON = { USD: 'dólares (USD)', ARS: 'pesos (ARS)', BRL: 'reales (R$)', PYG: 'guaraníes (Gs)', EUR: 'euros', CNY: 'yuanes', UYU: 'pesos uruguayos', CLP: 'pesos chilenos' };
const fnum = (n, d = 2) => Number(n).toLocaleString('es-AR', { maximumFractionDigits: d });
function vistaCatalogoWeb(tb, ti) {
  const w = tb.web, eleg = w.elegidos || [], usd = w.monedaTabla === 'USD';
  const cats = [...w.prods.reduce((m, p) => m.set(catDe(p), (m.get(catDe(p)) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1]);
  const mostrar = w.verCats ? cats : cats.slice(0, 30);
  const monedas = [...w.prods.reduce((m, p) => { const k = (w.forzar || p.moneda || '').toUpperCase(); if (p.precio > 0 && k) m.set(k, (m.get(k) || 0) + 1); return m; }, new Map())];
  const conv = monedas.filter(([m]) => m !== 'USD' && m !== 'ARS' && usd).map(([m]) => w.tasas && w.tasas[m] ? `${MON[m] || m} → dólares a ${fnum(w.tasas[m])} por dólar${w.tasasSitio && w.tasasSitio[m] ? ' (la cotización que publica la web)' : ' (referencia del día)'}` : `${MON[m] || m}: no tenemos la cotización, esos quedan sin costo`);
  const A = (CAMBIO && CAMBIO.ars) || {};
  const refs = [['Tu cotización', cot()], ['Oficial', A.oficial && A.oficial.venta], ['Blue', A.blue && A.blue.venta], ['Cripto / USDT', A.cripto && A.cripto.venta]].filter(r => r[1] > 0);
  const idioma = w.idioma && w.idioma !== 'es' ? (w.traducido ? `🌎 Traducido del ${NOMBRE_IDIOMA[w.idioma] || w.idioma} al español. <button class="btn-link" data-act="w-orig" data-t="${ti}">${w.original ? 'ver traducidos' : 'ver nombres originales'}</button>`
    : `🌎 Esta web está en ${NOMBRE_IDIOMA[w.idioma] || w.idioma}.${w.trAviso ? ' ' + esc(w.trAviso) : ''} <button class="btn btn-s btn-sm" data-act="w-traducir" data-t="${ti}">Traducir al español</button>`) : w.enEspanol ? '🌎 Usamos la versión en español de la web.' : '';
  return `<div class="card wcat" style="margin-top:10px" id="wcat-${ti}"><div class="imp-bar"><b>🌐 ${esc(w.host)}</b> <span class="tag">${esc(w.plataforma || 'web')}</span> <span class="tag ok">${eleg.length} de ${w.prods.length} para importar</span><span style="flex:1"></span>
      ${w.pendiente ? `<button class="btn btn-s btn-sm" data-act="w-seguir" data-t="${ti}" ${I.busy ? 'disabled' : ''}>▶️ Seguir leyendo</button>` : ''}<button class="btn btn-s btn-sm" data-act="w-quitar" data-t="${ti}" aria-label="Quitar ${esc(w.host)}">✕ Quitar</button></div>
    ${idioma ? `<p class="hint" style="margin:6px 0">${idioma}</p>` : ''}
    <div class="row2"><div class="fg"><label class="flabel" for="w-forzar-${ti}">Precios del proveedor</label><select class="fi" id="w-forzar-${ti}" data-asis="w-forzar" data-change="w-forzar" data-t="${ti}"><option value="" ${!w.forzar ? 'selected' : ''}>Automático: ${esc(monedas.map(([m, n]) => (MON[m] || m) + (monedas.length > 1 ? ' ' + n : '')).join(' · ') || 'sin precios')}</option>${['USD', 'ARS', 'BRL', 'PYG'].map(m => `<option value="${m}" ${w.forzar === m ? 'selected' : ''}>Todos en ${MON[m]}</option>`).join('')}</select></div>
    ${usd ? `<div class="fg"><label class="flabel" for="w-cot-${ti}">Dólar al que le pagás ($ por USD)</label><input class="fi" id="w-cot-${ti}" data-asis="w-cot" type="number" min="1" step="any" value="${esc(w.cotProv)}" data-input="w-cot" data-t="${ti}"></div>` : '<div></div>'}</div>
    ${usd && refs.length ? `<div class="chips-row">${refs.map(([n, v]) => `<button class="chipf ${Math.abs(Number(w.cotProv) - v) < 0.01 ? 'on' : ''}" data-act="w-cotref" data-t="${ti}" data-v="${v}">${esc(n)} <b>$${fnum(v, 0)}</b></button>`).join('')}</div>` : ''}
    ${usd ? `<p class="hint" style="margin:4px 0 8px">Tu tienda pasa los dólares a pesos a $${fnum(cot(), 0)} (Ajustes). Si a este proveedor le pagás a otro valor (cripto/USDT, blue…), ponelo acá: tu costo en pesos queda exacto.${conv.length ? ' Conversión: ' + esc(conv.join(' · ')) + '.' : ''}</p>` : conv.length ? `<p class="hint">${esc(conv.join(' · '))}</p>` : ''}
    <div class="flabel" style="margin-top:6px">Categorías (${cats.length}) · <button class="btn-link" data-act="w-cats" data-t="${ti}" data-v="1">todas</button> · <button class="btn-link" data-act="w-cats" data-t="${ti}" data-v="0">ninguna</button></div>
    <div class="chips-row">${mostrar.map(([c, n]) => `<button class="chipf ${!w.filtro.cats || w.filtro.cats.includes(c) ? 'on' : ''}" data-act="w-cat" data-t="${ti}" data-c="${esc(c)}">${esc(c)} <b>${n}</b></button>`).join('')}${cats.length > mostrar.length ? `<button class="btn-link" data-act="w-vercats" data-t="${ti}">y ${cats.length - mostrar.length} más…</button>` : ''}</div>
    <div class="fg" style="margin-top:8px"><label class="flabel" for="w-q-${ti}">Buscar en lo encontrado</label><input class="fi" id="w-q-${ti}" data-asis="w-q" data-input="w-q" data-t="${ti}" maxlength="80" value="${esc(w.filtro.q)}" placeholder="Ej: Karseell, perfume, iPhone"></div></div>`;
}
export function vistaImportar() {
  if (I.recorte) return vistaRecorte();
  if (!I.restauraVisto) { I.restauraVisto = true; buscarGuardado(); }
  const it = I.items, ok = listos(), nuevos = ok.filter(x => !x.existente), upd = ok.filter(x => x.existente);
  const sinCosto = (it || []).filter(x => !(x.costo_usd > 0)).length;
  const tabla = it ? `<div class="card" style="margin-top:10px"><div class="imp-bar"><b>${it.length} productos encontrados</b> · <span class="tag ok">${ok.length} elegidos</span>${I.destino === 'mis' ? ` <span class="tag">${nuevos.length} nuevos · ${upd.length} actualizan</span>` : ''}${sinCosto ? ` <span class="tag bad">${sinCosto} sin costo</span>` : ''}
      <span style="flex:1"></span><button class="btn btn-s btn-sm" data-act="i-todos" data-v="1">Elegir todos</button><button class="btn btn-s btn-sm" data-act="i-todos" data-v="0">Ninguno</button></div>
    <p class="hint">Tildá los que querés cargar. Podés corregir el nombre y el costo (en pesos) acá mismo.</p>
    <div class="prev tblw"><table class="tbl imp-tbl"><tr><th></th><th></th><th>Producto</th><th>Costo $</th>${I.destino === 'mis' ? '<th class="r">Venta</th>' : ''}<th></th></tr>${it.slice(0, I.mostrar).map(fila).join('')}</table></div>
    ${it.length > I.mostrar ? `<button class="btn btn-s" data-act="i-mas">Ver ${Math.min(200, it.length - I.mostrar)} más (de ${it.length - I.mostrar} que faltan)</button>` : ''}</div>` : '';
  const destino = `<div class="fg" style="margin-top:10px"><label class="flabel">¿Qué es esta lista?</label><select class="fi" data-change="i-dest"><option value="mis" ${I.destino === 'mis' ? 'selected' : ''}>Productos para vender (agregar / actualizar mi catálogo)</option><option value="prov" ${I.destino === 'prov' ? 'selected' : ''}>Lista de un proveedor (solo comparar costos)${can('proveedores') ? '' : ' 🔒 Pro'}</option><option value="comp" ${I.destino === 'comp' ? 'selected' : ''}>Precios de un competidor (referencia)${can('mercado') ? '' : ' 🔒 Pro'}</option></select></div>
    ${I.destino !== 'mis' ? `<div class="fg"><label class="flabel">${I.destino === 'prov' ? 'Nombre del proveedor' : 'Nombre del competidor'}</label><input class="fi" maxlength="60" value="${esc(I.nombre)}" data-input="i-nombre" placeholder="${I.destino === 'prov' ? 'Ej: Distribuidora Sur' : 'Ej: Tienda de la esquina'}"></div><p class="hint">Solo se cargan los que ya existen en tu catálogo (se cruzan por código o nombre).</p>` : ''}`;
  const hay = ok.length > 0 && (I.destino === 'mis' || (I.nombre.trim().length >= 2 && upd.length > 0 && can(I.destino === 'prov' ? 'proveedores' : 'mercado')));
  const fuentes = [...I.tablas.map(t => t.archivo), ...new Set(I.fotos.map(f => f.grupo || f.archivo))];
  return `<div class="modal-bg" data-act="p-cerrar-bg"><div class="modal modal-ancho" role="dialog" aria-modal="true"><div class="view-title">📥 Cargar o actualizar productos</div><div id="mm">${I.err ? `<div class="err-box">${esc(I.err)}</div>` : ''}${I.msg && !I.busy ? `<div class="ok-box">${esc(I.msg)}</div>` : ''}</div>${I.busy ? '' : vistaAviso()}
    <label class="drop" id="drop" for="i-file">📎 <b>Subí la lista de tu proveedor</b> (uno o varios archivos) o arrastrala acá<br><small>Si ya tenés productos cargados, comparamos y te mostramos qué subió, qué bajó y qué hay de nuevo · ${can('ocr') ? 'Fotos de productos (del canal o grupo del proveedor) · chat de WhatsApp exportado (.zip, con las fotos) · CSV de Tiendanube / Shopify / Empretienda · Excel · PDF · captura de una lista' : 'Excel o CSV (también el de Tiendanube / Shopify / Empretienda)'}</small>${fuentes.length ? `<br><small><b>Cargados:</b> ${esc(fuentes.slice(0, 6).join(' · '))}${fuentes.length > 6 ? ' y ' + (fuentes.length - 6) + ' más' : ''}</small> <button class="btn-link" data-act="i-limpiar">empezar de nuevo</button>` : ''}</label>
    <input id="i-file" type="file" hidden multiple data-change="i-file" accept="${can('ocr') ? '.csv,.tsv,.txt,.zip,.xlsx,.xlsm,.xls,.ods,.pdf,image/*' : '.csv,.tsv,.xlsx,.xlsm,.xls,.ods'}">
    ${vistaPdf()}
    ${vistaPegado()}
    ${I.busy ? `<div class="center" style="margin:10px 0"><span class="spin"></span><div class="hint" id="imp-prog">${esc(I.msg)}</div>${I.webBusy ? '<button class="btn btn-s btn-sm" style="margin-top:6px" data-act="w-cancelar">Detener y quedarme con lo leído</button>' : ''}</div>` : ''}
    ${vistaTablas()}${vistaOpcionesLectura()}${(I.items || I.texto || I.tablas.length || I.fotos.length) ? destino : ''}${vistaListaViva()}${vistaPublicar(nuevos.length)}${tabla}
    <button class="btn btn-p" style="margin-top:10px" data-act="i-ok" ${hay && !I.busy ? '' : 'disabled'}>${I.destino === 'mis' ? `Cargar ${ok.length} productos` : 'Cargar ' + upd.length + ' precios'}</button>
    <button class="btn btn-s" style="margin-top:8px" data-act="p-cerrar">Cerrar</button></div></div>`;
}

/* ---------- eventos ---------- */
const refrescar = () => P.repintar();
const progreso = m => { I.msg = m; const n = $('#imp-prog'); if (n) n.textContent = m; };
on('i-texto', (d, el) => { I.texto = el.value; clearTimeout(on.t); on.t = setTimeout(() => { procesar(); const pos = el.selectionStart; refrescar(); const n = $('#imp-t'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }, 500); });

// Captura de pantalla del celular (canal / grupo): por nombre o por forma (alta y angosta). Esa imagen trae el precio
// del proveedor y la interfaz de WhatsApp: sirve para LEER el costo, no para publicarla tal cual.
async function esCaptura(f) {
  if (/screenshot|captura|screen ?shot|pantallazo/i.test(f.name)) return true;
  try { const b = await createImageBitmap(f); const r = b.height / b.width; b.close && b.close(); return r >= 1.7; } catch (e) { return false; }
}
async function cargar(lista) {
  AV.texto = ''; AV.resumen = '';
  let files = [...(lista || [])]; if (!files.length) return;
  // v2.33: en Gratis se importa desde Excel o CSV; fotos, PDF y chats (OCR) desde el plan Pro.
  if (!can('ocr')) {
    const fuera = files.filter(f => !SOLO_TABLAS.test(f.name)); files = files.filter(f => SOLO_TABLAS.test(f.name));
    if (fuera.length) { I.err = `En el plan Gratis cargás desde Excel o CSV. Leer fotos, PDF y chats está en el plan Pro (${fuera.length === 1 ? fuera[0].name : fuera.length + ' archivos'} no se leyó).`; if (!files.length) { refrescar(); return; } }
  }
  I.busy = true; I.err = ''; refrescar();
  const errores = []; let n = 0;
  // v2.31.1: cotizaciones del día para listas en reales, yuanes o euros
  if (!I.tasas) { try { const c = await api.cambio(); I.tasas = (c && c.tasas) || {}; usarTasas(I.tasas); } catch (e) { I.tasas = {}; } }
  const imagenes = files.filter(f => /^image\//.test(f.type) || /\.(png|jpe?g|webp|bmp)$/i.test(f.name));
  for (const f of files) {
    n++;
    if (/\.pdf$/i.test(f.name) && !I.pdfs.includes(f.name)) I.pdfs.push(f.name);
    const esImg = imagenes.includes(f);
    progreso(esImg ? `Leyendo foto ${imagenes.indexOf(f) + 1} de ${imagenes.length}…` : `Leyendo ${f.name} (${n} de ${files.length})…`);
    try {
      if (esImg) {
        let texto = '';
        let lineas = null;
        try { texto = await ocr(f, () => { }); lineas = infoOcr().lineas; } catch (e) { errores.push(f.name + ': no se pudo leer el texto (' + e.message + '). La cargamos igual con su foto.'); }
        const cap = await esCaptura(f);
        I.fotos.push({ uid: 'f' + I.fotos.length + '-' + Date.now(), archivo: f.name, foto: f, url: URL.createObjectURL(f), texto, lineas, fuente: (cap ? 'captura ' : 'foto ') + f.name, captura: cap });
        if (cap) I.uso['f' + (I.fotos.length - 1)] = null;
        continue;
      }
      const r = await leerArchivo(f, progreso, { fotos: 2000, fotosPdf: true, achicar: b => redimensionar(b, 900, .82) });
      if (r.tipo === 'tabla') {
        // v2.31.1: moneda detectada en la planilla, fotos pegadas en el Excel e idioma de los nombres
        const tb = { archivo: f.name, filas: r.filas, hojas: r.hojas || null, hoja: 0, map: null, opts: { moneda: r.moneda && r.moneda !== 'ars' ? r.moneda : 'ars', tipo: 'costo', margen: null }, fotos: r.fotos || null, bloques: !!r.bloques };
        const det = detectarTabla(r.filas), nombres = det.map.nombre != null ? det.datos.slice(0, 300).map(x => String(x[det.map.nombre] || '')) : [];
        tb.idioma = nombres.length ? idiomaDe(nombres) : 'es';
        I.tablas.push(tb);
      }
      else if (r.tipo === 'productos') { const ult = new Map(); r.items.forEach((x, i) => { if (x.archivoFoto) ult.set(x.archivoFoto, i); });   // v2.44: la misma foto publicada dos veces = un producto (el texto más nuevo)
        r.items.forEach((x, i) => { if (x.archivoFoto && ult.get(x.archivoFoto) !== i) return; I.fotos.push({ uid: 'w' + I.fotos.length + '-' + i, archivo: x.archivoFoto || f.name, grupo: f.name, foto: x.foto || null, url: x.foto ? URL.createObjectURL(x.foto) : null, texto: '', leyenda: x.leyenda, bruto: x.bruto || '', fuente: 'WhatsApp ' + f.name }); }); }
      else if (/\.pdf$/i.test(f.name)) {   // v2.33.1: cada PDF por separado, con las fotos de su fila, sus descripciones y su idioma
        const texto = r.texto.slice(0, 400000), muestra = texto.split('\n').filter(l => /[A-Za-zÀ-ÿ一-鿿]{3,}/.test(l)).slice(0, 400);
        I.pdfTextos = I.pdfTextos.filter(p => p.archivo !== f.name);
        I.pdfTextos.push({ archivo: f.name, texto, fotos: (r.pdf && r.pdf.fotos) || new Map(), descs: (r.pdf && r.pdf.descs) || new Map(), urls: new Map(), idioma: idiomaDe(muestra), trad: null, traducido: false, ocr: !!r.ocr });
        if (r.ocr && r.total > r.paginas) errores.push(`${f.name}: es un PDF escaneado; leímos con OCR las primeras ${r.paginas} de ${r.total} páginas.`);
      }
      else { I.texto = (I.texto ? I.texto + '\n' : '') + r.texto.slice(0, 400000); if (r.ocr && r.total > r.paginas) errores.push(`${f.name}: es un PDF escaneado; leímos con OCR las primeras ${r.paginas} de ${r.total} páginas.`); }
    } catch (e) { errores.push(f.name + ': ' + e.message); }
  }
  // fotos de WhatsApp sin texto: leemos el precio escrito en la imagen
  const sinTexto = I.fotos.filter(x => x.foto && !x.leyenda && !x.texto && x.uid.startsWith('w'));
  for (let i = 0; i < sinTexto.length; i++) { progreso(`Leyendo el precio de las fotos sin texto: ${i + 1} de ${sinTexto.length}…`); try { sinTexto[i].texto = await ocr(sinTexto[i].foto, () => { }); } catch (e) { } }
  I.busy = false; I.msg = ''; procesar();
  if (errores.length) I.err = errores.slice(0, 4).join(' · ');
  else if (!I.items) I.err = 'No encontramos productos. Si es una planilla, elegí las columnas abajo.';
  refrescar();
}
on('i-file', (d, el) => { cargar(el.files); el.value = ''; });
document.addEventListener('dragover', e => { const z = e.target.closest && e.target.closest('#drop'); if (z) { e.preventDefault(); z.classList.add('over'); } });
document.addEventListener('dragleave', e => { const z = e.target.closest && e.target.closest('#drop'); if (z) z.classList.remove('over'); });
document.addEventListener('drop', e => { const z = e.target.closest && e.target.closest('#drop'); if (z) { e.preventDefault(); cargar(e.dataTransfer.files); } });
on('i-limpiar', () => { const d = I.destino; borrarGuardado(); resetImp(); I.destino = d; I.restauraVisto = true; refrescar(); });
// v2.31.1: traducir los nombres de una planilla (portugués, inglés, chino…) con el traductor de la app
on('i-trad', async (d, b) => {
  const tb = I.tablas[+d.t]; if (!tb) return; const det = detectarTabla(tb.filas), c = det.map.nombre; if (c == null) return;
  b.disabled = true; const hi = tb.filas.indexOf(det.datos[0]) - 1;
  try {
    const m = await traducirLista(det.datos.map(x => String(x[c] || '')), tb.idioma, (t, de) => api.traducir(t, de), x => progreso(x), 'Traduciendo los nombres');
    if (!m.size) throw new Error('El traductor no está disponible ahora. Probá más tarde.');
    tb.filasOrig = tb.filas; tb.filas = tb.filas.map((f, i) => i > hi && f[c] && m.get(String(f[c])) ? Object.assign([...f], { [c]: m.get(String(f[c])).slice(0, 160) }) : f); tb.traducida = true; tb.map = null;
    procesar(); refrescar(); toast(`🌐 Traducimos ${m.size} nombres`);
  } catch (e) { b.disabled = false; toast(e.message); }
});
on('i-pdf-desc', (d, el) => { I.pdfDesc = el.checked; procesar(); refrescar(); });
// v2.33.1: traducir un PDF de un proveedor de afuera: nombres, categorías y descripciones (los precios y los códigos no se tocan)
on('i-pdf-trad', async (d, b) => {
  const p = I.pdfTextos[+d.k]; if (!p) return;
  if (p.trad) { p.traducido = true; procesar(); refrescar(); return; }
  b.disabled = true;
  try {
    const L = parsearLista(p.texto, cot(), 'General', I.opts.moneda), descs = [...p.descs.values()];
    const tx = (lista, et) => traducirLista(lista, p.idioma, (t, de) => api.traducir(t, de), x => progreso(x), et);
    const nombres = await tx(L.map(x => x.nombre), 'Traduciendo los nombres');
    if (!nombres.size) throw new Error('El traductor no está disponible ahora. Probá más tarde.');
    const cats = await tx([...new Set(L.map(x => x.categoria).filter(c => c && c !== 'General'))], 'Traduciendo las categorías');
    const ds = descs.length ? await tx(descs, 'Traduciendo las descripciones') : new Map();
    p.trad = { nombres, cats, descs: ds }; p.traducido = true; I.msg = '';
    procesar(); refrescar(); toast(`🌐 Traducimos ${nombres.size} nombres${ds.size ? ' y ' + ds.size + ' descripciones' : ''}`);
  } catch (e) { b.disabled = false; I.msg = ''; toast(e.message); refrescar(); }
});
on('i-pdf-orig', d => { const p = I.pdfTextos[+d.k]; if (!p) return; p.traducido = false; procesar(); refrescar(); });
on('i-trad-x', d => { const tb = I.tablas[+d.t]; if (!tb || !tb.filasOrig) return; tb.filas = tb.filasOrig; tb.filasOrig = null; tb.traducida = false; tb.map = null; procesar(); refrescar(); });
on('i-hoja', (d, el) => { const tb = I.tablas[+d.t]; tb.hoja = +el.value; tb.filas = tb.hojas[tb.hoja].filas; tb.map = null; procesar(); refrescar(); });
on('i-map', (d, el) => { const tb = I.tablas[+d.t]; if (el.value === '') delete tb.map[d.k]; else tb.map[d.k] = +el.value; procesar(); refrescar(); });
on('i-topt', (d, el) => { I.tablas[+d.t].opts[d.k] = el.value; procesar(); if (d.k !== 'margen') refrescar(); else { clearTimeout(on.t2); on.t2 = setTimeout(refrescar, 600); } });
on('i-opt', (d, el) => { I.opts[d.k] = el.value; procesar(); if (d.k !== 'margen') refrescar(); else { clearTimeout(on.t2); on.t2 = setTimeout(refrescar, 600); } });
on('i-fmodo', (d, el) => { I.fotoModo = el.value; procesar(); refrescar(); });
on('i-dest', (d, el) => { I.destino = el.value; procesar(); refrescar(); });
on('i-nombre', (d, el) => { I.nombre = el.value; const b = $('[data-act=i-ok]'); if (b) b.disabled = !(el.value.trim().length >= 2 && listos().some(x => x.existente)); });
on('i-pub', (d, el) => {
  const v = el.type === 'checkbox' ? el.checked : el.value;
  I.pub[d.k] = d.k === 'unico' ? v === '1' : v;
  if (el.tagName === 'SELECT' || el.type === 'checkbox') refrescar();
  else if (d.k === 'margen') { clearTimeout(on.t3); on.t3 = setTimeout(refrescar, 600); }
});
on('i-inc', (d, el) => { (I.ed[d.u] = I.ed[d.u] || {}).incluir = el.checked; procesar(); refrescar(); if (String(d.u).startsWith('w:')) guardarPronto(); });
on('i-ed', (d, el) => {
  const e = (I.ed[d.u] = I.ed[d.u] || {});
  if (d.k === 'nombre') e.nombre = el.value; else e.costoArs = el.value === '' ? 0 : Number(el.value);
  if ((e.nombre || '').trim() && e.costoArs > 0 && e.incluir == null) e.incluir = true;
  if (String(d.u).startsWith('w:')) guardarPronto();
  clearTimeout(on.t4); on.t4 = setTimeout(() => { procesar(); const id = el.dataset.u, k = el.dataset.k, pos = el.selectionStart; refrescar(); const n = document.querySelector(`[data-input=i-ed][data-u="${CSS.escape(id)}"][data-k="${k}"]`); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (x) { } } }, 700);
});
on('i-sinfotos', (d, el) => { I.sinFotos = el.checked; Object.values(I.ed).forEach(e => { delete e.usoFoto; }); procesar(); refrescar(); });
on('i-uso', (d, el) => {
  if (el.value === 'recortar') { I.recorte = { uid: d.u }; refrescar(); return; }
  (I.ed[d.u] = I.ed[d.u] || {}).usoFoto = el.value; procesar(); refrescar();
});
on('i-rec-ok', async () => {
  const R = I.recorte, f = I.fotos.find(x => x.uid === R.uid), img = $('#rec-img');
  if (!f || !img || !R.sel || R.sel.w < 10 || R.sel.h < 10) { I.recorte = null; refrescar(); return; }
  const k = img.naturalWidth / img.clientWidth, c = document.createElement('canvas');
  c.width = Math.round(R.sel.w * k); c.height = Math.round(R.sel.h * k);
  c.getContext('2d').drawImage(img, R.sel.x * k, R.sel.y * k, c.width, c.height, 0, 0, c.width, c.height);
  const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.92));
  if (blob) { URL.revokeObjectURL(f.url); f.foto = new File([blob], 'recorte-' + f.archivo.replace(/\.[a-z]+$/i, '') + '.jpg', { type: 'image/jpeg' }); f.url = URL.createObjectURL(blob); (I.ed[f.uid] = I.ed[f.uid] || {}).usoFoto = 'usar'; }
  I.recorte = null; procesar(); refrescar();
});
on('i-rec-no', () => { I.recorte = null; refrescar(); });
// arrastrar para marcar el recorte (mouse o dedo)
document.addEventListener('pointerdown', e => {
  const box = e.target.closest && e.target.closest('#rec-box'); if (!box || !I.recorte) return;
  e.preventDefault(); const r0 = box.getBoundingClientRect(), x0 = e.clientX - r0.left, y0 = e.clientY - r0.top;
  const marco = $('#rec-sel');
  const mover = ev => {
    const x1 = Math.max(0, Math.min(r0.width, ev.clientX - r0.left)), y1 = Math.max(0, Math.min(r0.height, ev.clientY - r0.top));
    I.recorte.sel = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
    Object.assign(marco.style, { left: I.recorte.sel.x + 'px', top: I.recorte.sel.y + 'px', width: I.recorte.sel.w + 'px', height: I.recorte.sel.h + 'px', display: 'block' });
    const b = $('[data-act=i-rec-ok]'); if (b) b.disabled = !(I.recorte.sel.w >= 10 && I.recorte.sel.h >= 10);
  };
  const fin = () => { document.removeEventListener('pointermove', mover); document.removeEventListener('pointerup', fin); };
  document.addEventListener('pointermove', mover); document.addEventListener('pointerup', fin);
});
on('i-todos', d => { (I.items || []).forEach(x => { (I.ed[x.uid] = I.ed[x.uid] || {}).incluir = d.v === '1'; }); procesar(); refrescar(); if (I.tablas.some(t => t.web)) guardarPronto(); });
on('i-mas', () => { I.mostrar += 200; refrescar(); });

/* ---------- eventos: web del proveedor ---------- */
on('w-abrir', () => { I.web.abierto = !I.web.abierto; });
on('w-url', (d, el) => { I.web.url = el.value; const b = $('[data-act=w-traer]'); if (b) b.disabled = !(I.web.acepto && el.value.trim().length > 4) || I.busy; });
on('w-opt', (d, el) => {
  const W = I.web;
  if (d.k === 'fotos') W.fotos = el.value;
  else if (d.k === 'limpiar') W.limpiar = el.value === '1';
  else W[d.k] = !!el.checked;
  // lo ya leído se rearma al momento (sin volver a entrar a la web)
  const rearmar = ['fotos', 'limpiar', 'agotados', 'desc'].includes(d.k) && I.tablas.some(t => t.web);
  if (rearmar) { I.tablas.forEach(t => { if (t.web) armar(t); }); procesar(); guardarPronto(); }
  const b = $('[data-act=w-traer]'); if (b) b.disabled = !(W.acepto && W.url.trim().length > 4) || I.busy;
  if (rearmar) refrescar();
});
on('w-cancelar', () => { I.webCancel = true; progreso('Deteniendo… nos quedamos con lo que ya leímos.'); });
on('w-traer', () => leerWeb({}));

/* ---------- web del proveedor: lectura, traducción, moneda, guardado ---------- */
const BLOQUEADOS = /(^|\.)(1688|alibaba|aliexpress|taobao|tmall|temu|shein|mercadolibre|mercadolivre)\.[a-z.]+$/i;
let CAMBIO = null;
async function cambioRemoto() { if (!CAMBIO || !CAMBIO.ok) CAMBIO = await api.cambio(); return CAMBIO || { tasas: {}, ars: {} }; }
const monedaTabla = w => { if (w.forzar) return w.forzar === 'ARS' ? 'ARS' : 'USD'; const c = w.prods.filter(p => p.precio > 0); return c.filter(p => (p.moneda || 'ARS') !== 'ARS').length > c.length / 2 ? 'USD' : 'ARS'; };
function armar(tb) {
  const w = tb.web, W = I.web; w.fotos = W.fotos;
  w.elegidos = elegidosDe(w); w.monedaTabla = monedaTabla(w);
  const dest = w.monedaTabla, prods = w.original ? w.elegidos.map(p => ({ ...p, nombreEs: '', descripcionEs: '' })) : w.elegidos;
  tb.filas = aFilas(prods, { limpiar: W.limpiar, descripciones: W.desc, agotados: W.agotados, precio: p => enMoneda(w.forzar ? { ...p, moneda: w.forzar } : p, dest, w.tasas, cot()) });
  tb.opts = { ...(tb.opts || {}), moneda: dest === 'USD' ? 'usd' : 'ars', tipo: 'costo' }; tb.map = null;
}
function meter(w) {
  w.filtro = w.filtro || { cats: null, q: '' }; if (!(Number(w.cotProv) > 0)) w.cotProv = cot();
  let tb = I.tablas.find(t => t.web && t.web.host === w.host);
  if (tb) tb.web = w; else { tb = { archivo: 'web · ' + w.host, filas: [], hojas: null, hoja: 0, map: null, opts: { moneda: 'usd', tipo: 'costo', margen: null }, web: w }; I.tablas.push(tb); }
  armar(tb); return tb;
}
async function traducirWeb(w) {
  if (!I.web.traducir || !w.idioma || w.idioma === 'es' || !NOMBRE_IDIOMA[w.idioma]) return;
  const faltan = w.prods.filter(p => !p.nombreEs); if (!faltan.length) { w.traducido = true; return; }
  try { await traducirProductos(faltan, w.idioma, (t, de) => api.traducir(t, de), { descripciones: I.web.desc }, progreso); w.traducido = w.prods.some(p => p.nombreEs); w.trAviso = w.traducido ? '' : 'No se pudo traducir.'; }
  catch (e) { w.trAviso = e.message; if (w.prods.some(p => p.nombreEs)) w.traducido = true; }
}
// lo leído se guarda en este navegador: si se cierra sin querer, se recupera
const CLAVE = () => 'escala_imp_web_' + ((P.t && P.t.id) || '');
function guardar(parcial = null) {
  if (!P.t) return;
  const tablas = I.tablas.filter(t => t.web).map(t => { const w = t.web; return { host: w.host, url: w.url, plataforma: w.plataforma, prods: w.prods, idioma: w.idioma, enEspanol: w.enEspanol, traducido: w.traducido, trAviso: w.trAviso, forzar: w.forzar || '', tasas: w.tasas, tasasSitio: w.tasasSitio, cotProv: w.cotProv, filtro: w.filtro, original: !!w.original, pendiente: w.pendiente || null }; });
  if (!tablas.length && !parcial) { borrarGuardado(); return; }
  const ed = {}; Object.keys(I.ed).forEach(k => { if (k.startsWith('w:')) ed[k] = I.ed[k]; });
  const W = I.web, est = { v: 1, ts: Date.now(), web: { limpiar: W.limpiar, desc: W.desc, fotos: W.fotos, agotados: W.agotados, traducir: W.traducir, acepto: W.acepto }, tablas, ed, parcial };
  try { localStorage.setItem(CLAVE(), JSON.stringify(est)); }
  catch (e) {             // sin lugar: guardamos sin descripciones
    try { est.tablas.forEach(t => { t.prods = t.prods.map(p => ({ ...p, descripcion: '', descripcionEs: '' })); }); if (est.parcial) est.parcial.prods = est.parcial.prods.map(p => ({ ...p, descripcion: '' })); localStorage.setItem(CLAVE(), JSON.stringify(est)); } catch (e2) { }
  }
}
function guardarPronto() { clearTimeout(guardarPronto.t); guardarPronto.t = setTimeout(() => guardar(), 800); }
function borrarGuardado() { try { localStorage.removeItem(CLAVE()); } catch (e) { } I.restaurable = null; }
function buscarGuardado() {
  if (I.tablas.some(t => t.web)) return;
  try { const s = JSON.parse(localStorage.getItem(CLAVE()) || 'null'); if (s && s.v === 1 && ((s.tablas && s.tablas.length) || (s.parcial && s.parcial.prods && s.parcial.prods.length))) I.restaurable = s; } catch (e) { }
}
on('w-descartar', () => { borrarGuardado(); refrescar(); });
on('w-recuperar', () => recuperar(true));
async function recuperar(avisar) {
  const s = I.restaurable; if (!s) return;
  Object.assign(I.web, s.web || {}); I.ed = { ...(s.ed || {}), ...I.ed }; I.restaurable = null;
  await cambioRemoto();
  (s.tablas || []).forEach(t => meter({ ...t, fotos: I.web.fotos }));
  const pc = s.parcial;
  if (pc && pc.prods && pc.prods.length) {
    const tb = I.tablas.find(t => t.web && t.web.host === pc.host), ya = new Set(tb ? tb.web.prods.map(p => p.url || p.nombre) : []);
    const prods = (tb ? tb.web.prods : []).concat(pc.prods.filter(p => !ya.has(p.url || p.nombre)));
    meter({ ...(tb ? tb.web : { host: pc.host, url: pc.url, plataforma: pc.plataforma || 'web', idioma: idiomaDe(pc.prods.slice(0, 200).map(p => p.nombre + ' ' + (p.categoria || '')), pc.lang || ''), tasas: { ...((CAMBIO && CAMBIO.tasas) || {}), ...(pc.tasasSitio || {}) }, tasasSitio: pc.tasasSitio || {} }), prods, pendiente: { urls: pc.urls || null, todo: !!pc.todo, url: pc.url } });
  }
  if (!avisar) return;
  I.web.res = 'Recuperamos lo que habías leído.' + (pc ? ' La lectura de ' + pc.host + ' se había cortado: tocá “Seguir leyendo” en su panel.' : '');
  procesar(); refrescar(); guardar();
}
on('w-termino', (d, el) => { const E = I.web.elegir; if (!E) return; E.termino = el.value; const b = $('[data-act=w-elegido]'), n = E.marcadas.length + (E.buscador && el.value.trim() ? 1 : 0); if (b) { b.disabled = !n; b.textContent = 'Leer lo elegido' + (n ? ' (' + n + ')' : ''); } });
on('w-marcar', (d, el) => { const E = I.web.elegir; if (!E) return; const i = Number(d.i); E.marcadas = el.checked ? [...new Set([...E.marcadas, i])] : E.marcadas.filter(x => x !== i); const b = $('[data-act=w-elegido]'), n = E.marcadas.length + (E.buscador && E.termino.trim() ? 1 : 0); if (b) { b.disabled = !n; b.textContent = 'Leer lo elegido' + (n ? ' (' + n + ')' : ''); } });
on('w-elegir-no', () => { I.web.elegir = null; refrescar(); });
on('w-elegido', () => {
  const E = I.web.elegir; if (!E) return;
  const urls = E.marcadas.sort((a, b) => a - b).map(i => E.categorias[i]).filter(Boolean).map(c => ({ url: c.url, nombre: c.nombre }));
  if (E.buscador && E.termino.trim()) urls.unshift({ url: urlBusqueda(E.buscador, E.termino), nombre: '' });
  if (urls.length) leerWeb({ base: E.url, urls });
});
on('w-todo', () => { const E = I.web.elegir; if (E) leerWeb({ base: E.url, todo: true }); });
on('w-seguir', d => { const tb = I.tablas[Number(d.t)]; const w = tb && tb.web; if (!w || !w.pendiente) return; leerWeb({ base: w.pendiente.url || w.url, urls: w.pendiente.urls, todo: w.pendiente.todo, previos: new Map(w.prods.filter(p => p.url).map(p => [p.url, p])) }); });
on('w-quitar', d => { const tb = I.tablas[Number(d.t)]; if (!tb) return; I.tablas = I.tablas.filter(t => t !== tb); Object.keys(I.ed).forEach(k => { if (k.startsWith('w:' + tb.web.host + ':')) delete I.ed[k]; }); procesar(); refrescar(); guardar(); });
const conTabla = (d, fn) => { const tb = I.tablas[Number(d.t)]; if (!tb || !tb.web) return; fn(tb.web, tb); armar(tb); procesar(); refrescar(); guardarPronto(); };
on('w-cat', d => conTabla(d, w => { const todas = [...new Set(w.prods.map(catDe))], sel = w.filtro.cats || todas; w.filtro.cats = sel.includes(d.c) ? sel.filter(c => c !== d.c) : [...sel, d.c]; if (w.filtro.cats.length === todas.length) w.filtro.cats = null; }));
on('w-cats', d => conTabla(d, w => { w.filtro.cats = d.v === '1' ? null : []; }));
on('w-vercats', d => conTabla(d, w => { w.verCats = true; }));
on('w-orig', d => conTabla(d, w => { w.original = !w.original; }));
on('w-forzar', (d, el) => conTabla(d, w => { w.forzar = el.value; }));
on('w-cotref', d => conTabla(d, w => { w.cotProv = Number(d.v); }));
on('w-cot', (d, el) => { const tb = I.tablas[Number(d.t)]; if (!tb || !tb.web) return; const v = Number(el.value); if (!(v > 0)) return; tb.web.cotProv = v; clearTimeout(on.tc); on.tc = setTimeout(() => { procesar(); const pos = el.selectionStart, id = el.id; refrescar(); const n = document.getElementById(id); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (x) { } } guardarPronto(); }, 700); });
on('w-q', (d, el) => { const tb = I.tablas[Number(d.t)]; if (!tb || !tb.web) return; tb.web.filtro.q = el.value; clearTimeout(on.tq); on.tq = setTimeout(() => { armar(tb); procesar(); const pos = el.selectionStart, id = el.id; refrescar(); const n = document.getElementById(id); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (x) { } } guardarPronto(); }, 500); });
on('w-traducir', async d => {
  const tb = I.tablas[Number(d.t)]; if (!tb || !tb.web || I.busy) return;
  I.busy = true; I.err = ''; progreso('Traduciendo…'); refrescar();
  const antes = I.web.traducir; I.web.traducir = true; await traducirWeb(tb.web); I.web.traducir = antes;
  armar(tb); I.busy = false; I.msg = ''; procesar(); refrescar(); guardar();
});

// suma lo leído (o pegado) al panel de ese proveedor: sin repetir, con su moneda, traducido
async function sumarAlProveedor(r, pendiente) {
  const prev = I.tablas.find(t => t.web && t.web.host === r.host);
  let w;
  if (prev) { w = prev.web; const ya = new Set(w.prods.map(p => p.url || p.nombre)); r.productos.forEach(p => { if (!ya.has(p.url || p.nombre)) { w.prods.push(p); ya.add(p.url || p.nombre); } }); if (w.idioma === 'es' && r.idioma && r.idioma !== 'es') w.idioma = r.idioma; }
  else w = { host: r.host, url: r.url, plataforma: r.plataforma, prods: r.productos, idioma: r.idioma, enEspanol: r.enEspanol, tasasSitio: r.tasasSitio || {}, filtro: { cats: null, q: '' } };
  w.tasasSitio = { ...(w.tasasSitio || {}), ...(r.tasasSitio || {}) };
  w.tasas = { ...((CAMBIO && CAMBIO.tasas) || {}), ...w.tasasSitio };
  w.pendiente = pendiente || null;
  await traducirWeb(w);
  meter(w);
  return w;
}
// Recuadro de pegar: solo texto de una lista (v2.33).
on('w-ir-pegar', () => { const t = $('#imp-t'), b = $('#pegar-web'); if (b) b.open = true; if (t) { t.scrollIntoView({ block: 'center', behavior: 'smooth' }); t.focus(); } });
// v2.33: ya no se leen páginas web pegadas (riesgo de derechos de autor): lo que se pega en el recuadro se lee como texto de una lista.
on('w-pegado-ok', () => { const p = I.web.pegado; if (!p) return; I.web.acepto = true; pegarPagina(p); });
on('w-pegado-no', () => { I.web.pegado = null; refrescar(); });
async function pegarPagina(p) {
  const W = I.web; if (I.busy || !p) return;
  W.pegado = null;
  if (I.restaurable) await recuperar(false);
  I.busy = true; I.err = ''; progreso('Leyendo lo que pegaste…'); refrescar();
  let err = '';
  try {
    await cambioRemoto();
    const w = await sumarAlProveedor({ host: p.host, url: p.base, plataforma: 'copiada del navegador', productos: p.productos, idioma: p.idioma, enEspanol: false, tasasSitio: p.tasas }, null);
    const sinPrecio = p.productos.filter(x => !(x.precio > 0)).length;
    W.res = `Pegaste ${p.productos.length} productos de ${p.host}${p.como === 'texto' ? ' (sin fotos: la página se copió solo como texto)' : ''}` + (sinPrecio ? ` · ${sinPrecio} sin precio` : '') + `. Ya van ${w.prods.length}. Podés pegar otra página o categoría: se suman.`;
    W.abierto = true;
  } catch (e) { err = e.message; }
  I.busy = false; I.msg = ''; procesar(); I.err = err; refrescar(); guardar();
  const t = document.querySelector('.wcat:last-of-type'); if (!err && t) t.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
async function leerWeb(o) {
  const W = I.web; if (I.busy || !W.acepto) return;
  const url = String(o.base || W.url).trim(); if (url.length < 5) return;
  let host = ''; try { host = new URL(/^https?:/i.test(url) ? url : 'https://' + url).hostname; } catch (e) { }
  if (BLOQUEADOS.test(host)) { I.err = `${host} no permite leer su catálogo de forma automática: pide iniciar sesión, tiene bloqueos anti-robots y sus reglas para robots (robots.txt) lo prohíben. No lo salteamos. Alternativas: descargá su lista o tus pedidos en Excel, o sacá capturas de los productos y subilas acá arriba (leemos nombre y precio de cada imagen).`; refrescar(); return; }
  if (I.restaurable) await recuperar(false);      // no pisar lo guardado que todavía no recuperó
  AV.texto = ''; AV.resumen = '';
  let err = '', ultimo = 0;
  I.busy = true; I.webBusy = true; I.webCancel = false; I.err = ''; W.abierto = true; progreso('Abriendo la web del proveedor…'); refrescar();
  // lo que se va encontrando se guarda cada pocos segundos (por si se cierra el navegador)
  const parcial = prods => { if (Date.now() - ultimo < 3000 || !prods.length) return; ultimo = Date.now(); guardar({ host, url, plataforma: '', prods: prods.slice(0, MAX_PRODUCTOS), urls: o.urls || null, todo: !!o.todo }); };
  try {
    const [r] = await Promise.all([traerDeLaWeb(url, { descripciones: W.desc, cancelado: () => I.webCancel, urls: o.urls, todo: o.todo, previos: o.previos, parcial }, (u, x) => api.leerWeb(u, x), progreso), cambioRemoto()]);
    if (r.elegir) {
      W.elegir = { url: r.url, host: r.host, plataforma: r.plataforma, categorias: r.categorias, buscador: r.buscador, marcadas: [], termino: '', nombresEs: {} };
      const de = idiomaDe(r.categorias.map(c => c.nombre), r.lang);
      if (W.traducir && de !== 'es' && NOMBRE_IDIOMA[de]) { try { const m = await traducirLista(r.categorias.map(c => c.nombre), de, (t, l) => api.traducir(t, l), progreso, 'Traduciendo las categorías'); m.forEach((v, k) => { W.elegir.nombresEs[k] = v; }); } catch (e) { } }
    } else {
      if (!r.productos.length) { const e = new Error(r.aviso || `No encontramos productos en esa página${r.titulo ? ' (la web respondió «' + r.titulo + '»)' : ''}. Si en tu navegador se ven bien, usá “Copiar y pegar”: copiá la página y pegala en el recuadro 📋 Pegar (abajo). Si no, probá con el enlace de una categoría o de una búsqueda, o pedile al proveedor la lista en Excel o PDF.`); e.bloqueado = true; throw e; }
      W.elegir = null;
      await sumarAlProveedor(r, r.incompleta ? { urls: o.urls || null, todo: !!o.todo, url } : null);
      const sinPrecio = r.productos.filter(p => !(p.precio > 0)).length;
      W.res = `Última lectura: ${r.productos.length} productos de ${r.host} (${r.plataforma})` + (r.cortado ? ' · llegamos al máximo por vez: para el resto usá el enlace de cada categoría' : '') + (r.incompleta ? ' · quedó a medias: podés seguir leyendo desde su panel' : '') + (sinPrecio ? ` · ${sinPrecio} sin precio (completalos en la tabla)` : '') + (r.fallas ? ` · ${r.fallas} no se pudieron leer` : '') + (r.aviso ? ' · ' + r.aviso : '') + '.';
      W.url = ''; W.abierto = false;
    }
  } catch (e) { err = e.message; if (e.bloqueado || /anti-robots|Copiar y pegar/.test(err)) { W.pegar = true; W.pegarUrl = url; W.abierto = true; } }
  I.busy = false; I.webBusy = false; I.msg = ''; procesar(); I.err = err; refrescar();      // procesar() limpia el error: va después
  guardar();
  if (!I.err && !W.elegir) { const t = document.querySelector('.wcat:last-of-type') || document.querySelector('.imp-tbl'); if (t) t.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
// Antes de guardar: copia las fotos de la web del proveedor a la tienda (achicadas a WebP). Si alguna falla, queda el enlace.
async function copiarFotosWeb(items) {
  const L = items.filter(x => x.web === 'copiar' && x.imagen_url && !/\/storage\/v1\/object\/public\/fotos\//.test(x.imagen_url));
  let hechas = 0, fallas = 0; const cola = L.slice();
  const trabajar = async () => {
    while (cola.length) {
      const x = cola.shift();
      try {
        const b = await api.fotoWeb(x.imagen_url);
        const blob = await redimensionar(new File([b], 'foto', { type: b.type || 'image/jpeg' }));
        x.imagen_url = await api.subirFoto(P.t.id, blob, 'web-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8));
      } catch (e) { fallas++; }
      hechas++; progreso(`Copiando las fotos a tu tienda: ${hechas} de ${L.length}…`);
    }
  };
  await Promise.all([trabajar(), trabajar(), trabajar()]);
  return fallas;
}
async function subirFotos(items) {      // fotos de productos nuevos (achicadas a 900 px WebP), de a 3
  let hechas = 0;
  items = items.filter(x => x.foto && x.usoFoto === 'usar');
  const cola = items.slice();
  const trabajar = async () => {
    while (cola.length) {
      const x = cola.shift();
      try { const blob = await redimensionar(x.foto instanceof File ? x.foto : new File([x.foto], 'foto.jpg', { type: x.foto.type || 'image/jpeg' })); x.imagen_url = await api.subirFoto(P.t.id, blob, 'imp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)); }
      catch (e) { x.errorFoto = e.message; }
      hechas++; progreso(`Subiendo fotos: ${hechas} de ${items.length}…`);
    }
  };
  await Promise.all([trabajar(), trabajar(), trabajar()]);
}
on('i-ok', async () => {
  const ok = listos(), t = P.t; I.busy = true; I.err = ''; progreso('Guardando…'); refrescar();
  try {
    if (I.destino === 'mis') {
      const nuevos = ok.filter(x => !x.existente), upd = ok.filter(x => x.existente), u = I.pub;
      const DF = diffLista(), ocultar = I.ocultarFaltan ? DF.faltan : [];
      const fallasWeb = await copiarFotosWeb([...nuevos, ...upd.filter(x => !x.existente.imagen_url)]);
      await subirFotos(nuevos);
      const m = Number(u.margen) / 100, mOvr = Math.abs(m - Number(t.margen_1)) > 0.0001 ? m : null;
      const cont = CON_CONTENIDO.includes(u.unidad) && Number(u.contenido) >= 1 ? Math.floor(Number(u.contenido)) : null;
      const filas = nuevos.map(x => ({ tenant_id: t.id, nombre: x.nombre.trim().slice(0, 160), categoria: ((x.categoria && x.categoria !== 'General' ? x.categoria : u.categoria.trim()) || 'General').slice(0, 60), marca: x.marca || null, sku: x.sku || null, descripcion: x.descripcion || null, costo_usd: x.costo_usd, variantes: x.variantes || [], imagen_url: x.imagen_url || null, stock: x.stock != null ? x.stock : (x.agotado ? 0 : null), activo: u.visible && x.activo !== false, emoji: '📦', margen_override: mOvr, unidad: u.unidad, contenido: cont, precio_unico: !!u.unico }));
      // v2.44: lo leído de cada publicación (precios por cantidad tal cual, mínimo, precio sugerido y unidad)
      filas.forEach((f, i) => { const x = nuevos[i]; if (x.escalas) f.precios_cant = x.escalas; if (x.minimo > 1) f.minimo = Math.min(99999, x.minimo); if (x.pvp > 0) f.pvp_sugerido = x.pvp; if (x.unidad) f.unidad = x.unidad; });
      if (u.agrupar === 'marca') { const G = grupos(nuevos); filas.forEach((f, i) => { const g = G.get(nuevos[i].uid); if (g) { f.categoria = g; if (!f.marca) f.marca = g; } }); }   // v2.49
      const vistos = new Set(); filas.forEach(f => { if (!f.sku) return; const k = clave(f.sku); if (vistos.has(k) || P.prods.some(p => p.sku && clave(p.sku) === k)) f.sku = null; else vistos.add(k); });
      progreso('Guardando productos…');
      const fueraCupo = pausarFueraDeCupo(filas);   // v2.33: plan Gratis, hasta 50 publicados (100 las tiendas de antes de la v2.40)
      const usM = nuevos.filter(x => x.maestro && x.maestro.id).map(x => x.maestro.id); if (usM.length) api.maestroUsado(usM);   // v2.45
      // v2.49: lo que no estaba en el catálogo maestro y vino con descripción, como sugerencia (el administrador la revisa)
      // (con la marca y la categoría con las que se guardó: si se agrupó por marca, la sección es la marca y no va como categoría)
      const sug = nuevos.map((x, i) => [x, filas[i]]).filter(([x]) => !(x.maestro && x.maestro.id) && !x.cortado && (x.descripcion || '').trim().length >= 20).slice(0, 100)
        .map(([x, f]) => ({ nombre: x.nombre.trim(), marca: f.marca || null, categoria: [x.categoria, f.categoria].find(c => c && c !== 'General' && c !== f.marca) || null, descripcion: x.descripcion.trim(), origen: x.descIA ? 'ia' : 'tienda' }));
      if (sug.length) api.maestroSugerir(sug);
      if (filas.length) { try { await api.insertarProductos(filas); } catch (e) {   // base sin la migración 40: se guardan sin precios por cantidad propios ni mínimo
        if (!/precios_cant|minimo|migraci[oó]n 40/i.test(e.message)) throw e; filas.forEach(f => { delete f.precios_cant; delete f.minimo; }); await api.insertarProductos(filas); I.aviso40 = true; } }
      for (let i = 0; i < upd.length; i += 6) await Promise.all(upd.slice(i, i + 6).map(x => { const c = { costo_usd: x.costo_usd }; if (x.stock != null) c.stock = x.stock; else if (x.agotado) c.stock = 0; if (x.imagen_url && !x.existente.imagen_url) c.imagen_url = x.imagen_url; if (x.escalas && 'precios_cant' in x.existente) c.precios_cant = x.escalas; return api.guardarProducto(x.existente.id, c); }));
      for (let i = 0; i < ocultar.length; i += 6) await Promise.all(ocultar.slice(i, i + 6).map(p => api.guardarProducto(p.id, { activo: false })));
      DF.ocultos = ocultar;
      AV.nuevos = filas.filter(f => f.activo).map(f => f.nombre); AV.bajan = DF.bajan.map(x => x.existente.id);
      AV.texto = armarAviso(DF, m); AV.resumen = AV.texto ? `${DF.suben.length} subieron, ${DF.bajan.length} bajaron, ${DF.nuevos.length} nuevos${ocultar.length ? ', ' + ocultar.length + ' ocultos' : ''}.` : '';
      const sinFoto = nuevos.filter(x => x.errorFoto).length;
      I.msg = `Listo: ${filas.length} productos nuevos${u.visible ? '' : ' (ocultos, para revisar)'} y ${upd.length} actualizados${ocultar.length ? ' · ' + ocultar.length + ' ocultos' : ''}.${fueraCupo ? ` ${fueraCupo} quedaron pausados porque el plan Gratis publica hasta ${limiteDe(P.t)}: pasate a un plan pago para mostrarlos todos.` : ''}${sinFoto ? ' ' + sinFoto + ' fotos no se pudieron subir: agregalas desde cada producto.' : ''}${I.aviso40 ? ' Los precios por cantidad no se guardaron: falta correr la migración 40.' : ''}${fallasWeb ? ' ' + fallasWeb + (fallasWeb === 1 ? ' foto quedó' : ' fotos quedaron') + ' con el enlace del proveedor (no se pudieron copiar).' : ''}`;
    } else {
      const items = ok.filter(x => x.existente);
      for (let i = 0; i < items.length; i += 1000) {
        const lote = items.slice(i, i + 1000);
        if (I.destino === 'prov') await api.cargarOferta(I.nombre.trim(), lote.map(x => ({ product_id: x.existente.id, costo_usd: x.costo_usd, disponible: !x.agotado })));
        else await api.cargarRefs(I.nombre.trim(), lote.filter(x => x.precio_ars > 0).map(x => ({ product_id: x.existente.id, precio_ars: x.precio_ars })));
      }
      I.msg = `Listo: ${items.length} precios cargados (${I.nombre.trim()}).`;
    }
    P.prods = await api.misProductos(); try { P.provs = await api.misProveedores(); } catch (e) { }
    borrarGuardado();
    const m = I.msg, dest = I.destino, abierto = P.modal && P.modal.tipo === 'imp'; resetImp(); I.restauraVisto = true; I.msg = m; I.destino = dest; if (abierto) P.modal = { tipo: 'imp' };   // si lo cerró mientras guardaba, no lo reabrimos
    toast(m);
    if (dest === 'mis' && quizasEstreno()) { I.busy = false; P.repintar(); return; }   // v2.48: la primera carga de una tienda nueva termina en el estreno
  } catch (e) { I.err = e.message; }
  I.busy = false; refrescar();
});

/* ---------- v2.49 · leer las fotos con IA (listas en papel, boletas, capturas) ---------- */
const fotosParaIA = () => I.fotos.filter(f => f.foto && !f.leyenda && !f.bruto);
function iaHtml() {
  const L = fotosParaIA(); if (!L.length || !can('ocr')) return '';
  const hechas = L.filter(f => f.ia).length, A = I.ia;
  if (A.leyendo) return `<div class="imp-ia"><span class="spin"></span> Leyendo con IA: foto ${A.n} de ${A.de}…</div>`;
  return `<div class="imp-ia">${hechas ? `<b>✨ Leímos ${hechas === 1 ? 'la foto' : hechas + ' fotos'} con IA.</b> <button type="button" class="btn-link" data-act="i-ia-quitar">Volver a la lectura común</button>`
    : `<button type="button" class="btn btn-p btn-sm" data-act="i-ia-leer">✨ Leer ${L.length === 1 ? 'la foto' : 'las ' + L.length + ' fotos'} con IA</button><small class="muted">Más preciso con listas en papel, boletas y capturas, aunque estén torcidas o borrosas.</small>`}
    ${A.err ? `<div class="err-box" style="margin-top:6px">${esc(A.err)}</div>` : ''}</div>`;
}
const aDataUrl = b => new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => mal(new Error('No se pudo leer la foto.')); r.readAsDataURL(b); });
on('i-ia-leer', async () => {
  const L = fotosParaIA().filter(f => !f.ia); if (!L.length || I.ia.leyendo) return;
  Object.assign(I.ia, { leyendo: true, n: 0, de: L.length, err: '' }); refrescar();
  for (const f of L) {
    I.ia.n++; refrescar();
    try {
      const b = await redimensionar(f.foto, 1600, .85), d = await api.leerListaIA({ imagen: await aDataUrl(b), modo: I.fotoModo });
      f.ia = { modo: I.fotoModo, productos: Array.isArray(d.productos) ? d.productos : [] };
      if (!f.ia.productos.length) I.ia.err = `En “${f.archivo}” la IA no encontró productos con precio.`;
    } catch (e) { I.ia.err = e.message; if (/máximo|plan|activada|sesión/i.test(e.message)) break; }
  }
  I.ia.leyendo = false; procesar(); refrescar();
  const n = I.fotos.filter(f => f.ia).length; if (n) toast(`✨ Leímos ${n === 1 ? '1 foto' : n + ' fotos'} con IA`);
});
on('i-ia-quitar', () => { I.fotos.forEach(f => { delete f.ia; }); I.ia.err = ''; procesar(); refrescar(); });

/* ---------- v2.49 · cómo queda la tienda agrupada por marca ---------- */
function gruposHtml() {
  traerMarcas();
  const L = listos().filter(x => !x.existente); if (!L.length) return '';
  const G = grupos(L), cont = new Map(); let sin = 0;
  L.forEach(x => { const g = G.get(x.uid); if (g) cont.set(g, (cont.get(g) || 0) + 1); else sin++; });
  const top = [...cont.entries()].sort((a, b) => b[1] - a[1]);
  return `<p class="hint imp-grupos">${top.length ? `Quedan ${top.length} ${top.length === 1 ? 'marca' : 'marcas'}: ${top.slice(0, 8).map(([g, n]) => `<b>${esc(g)}</b> (${n})`).join(' · ')}${top.length > 8 ? ` y ${top.length - 8} más` : ''}.` : 'No reconocimos marcas en los nombres.'}${sin ? ` ${sin} sin marca reconocida van en su categoría.` : ''} En la tienda cada marca es una sección, con su banner.</p>`;
}

/* ---------- v2.49 · escribir con IA las descripciones que faltan (plan Eskala IA) ---------- */
const sinDesc = () => listos().filter(x => !x.existente && !(x.descripcion || '').trim());
function descIAHtml() {
  if (!can('fichas')) return '';
  const D = I.dIA, L = sinDesc(), hechas = (I.items || []).filter(x => x.descIA).length;
  if (D.corriendo) return `<div class="imp-ia"><span class="spin"></span> Escribiendo descripciones con IA: ${D.n} de ${D.de}…</div>`;
  if (!L.length && !hechas) return '';
  return `<div class="imp-ia">${L.length ? `<button type="button" class="btn btn-s btn-sm" data-act="i-desc-ia">✨ Escribir con IA las ${L.length === 1 ? 'descripción que falta' : Math.min(L.length, 30) + ' descripciones que faltan'}</button><small class="muted">Con el nombre y la marca, sin inventar medidas ni ingredientes. Después las podés cambiar en cada producto.</small>` : ''}
    ${hechas ? `<small class="muted">✓ ${hechas} ${hechas === 1 ? 'descripción escrita' : 'descripciones escritas'} con IA.</small>` : ''}${D.err ? `<div class="err-box" style="margin-top:6px">${esc(D.err)}</div>` : ''}</div>`;
}
on('i-desc-ia', async () => {
  const L = sinDesc().slice(0, 30), D = I.dIA; if (!L.length || D.corriendo) return;
  Object.assign(D, { corriendo: true, n: 0, de: L.length, err: '' }); refrescar();
  for (const x of L) {
    D.n++; refrescar();
    try { const r = await api.fichaIA({ nombre: x.nombre, marca: x.marca || '', categoria: x.categoria && x.categoria !== 'General' ? x.categoria : (I.pub.categoria || '') }); if (r && r.ficha) (I.ed[x.uid] = I.ed[x.uid] || {}).descripcion = r.ficha; }
    catch (e) { D.err = e.message; if (/máximo|plan|activad|sesión/i.test(e.message)) break; }
  }
  D.corriendo = false; procesar(); refrescar();
});
