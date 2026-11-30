// v2.44 · Una publicación de WhatsApp (o de un canal) leída por partes: el nombre limpio, los precios por cantidad,
// la descripción, las variantes (colores, talles), la compra mínima y el precio de venta sugerido.
//   "*COMBO CARGADOR PATA ARGENTINA* 🇦🇷 / Cable C a L ✅ / 10x $7.000c/u / 20x $6.700 c/u …"
//   → { nombre: 'Combo Cargador Pata Argentina · Cable C a L', escalas: [{q:1,p:7000},{q:20,p:6700}…], minimo: 10 }
// Sin red ni dependencias raras: se usa igual en la portada (demo) y en el panel (importador).
import { tituloLindo } from './importer.js';

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}‍︎️⃣•▪▫●○■□★☆✔✖➔➡⬅⬆⬇→←⇒➜➔➖➕]/gu;
const INVIS = /[‎‏‪-‮﻿­]/g;
// lo que vende pero no describe (va afuera)
const PUBLI = /(escrib[ií]nos|hac[eé] tu pedido|consult(a|á|ar|ame|anos|en)\b|stock (disponible|limitado|inmediato)|env[ií]os? a todo|ideal (para )?(duplicar|revend|reventa|comercio)|para reventa|a mayor cantidad,? menor precio|no dejes pasar|aprovech[aeé]|vuelan|se viene el|producto del momento|oportunidad|al mejor precio|mejor precio|ya estamos tomando|tomando pedidos|precios? (por cantidad|mayoristas?|especial(es)?)\s*:?\s*$|lista de precios|precios por mayor|precio especial x)/i;
const ENCABEZA = /^(nuevo\s+ingreso|ingreso|nuevo|nueva|nuevos|llegaron|lleg[oó]|ingresaron|oferta|ofert[oó]n|promo(ci[oó]n)?|liquidaci[oó]n|novedad(es)?|reposici[oó]n|repusimos|disponible ya|ya disponible|en stock|stock)\b[\s:!.-]*/i;
const ADORNO = /\s*\b(de la (mejor|m[aá]xima) calidad|de (primera|excelente|muy buena) calidad|excelente calidad|calidad premium|s[uú]per calidad|premium|al por mayor|por mayor|mayorista)\b\s*/gi;
const UNIDADES = { docena: 12, docenas: 12, par: 1, pares: 1 };
const CORTE = /\s+\b(variedad de|varios|surtid[oa]s?|talles? del|disponible en|disponibles en|en todos los|colores?)\b.*$/i;

const limpiar = l => String(l || '').replace(INVIS, '').replace(/[*_~`]+/g, ' ').replace(EMOJI, ' ').replace(/[‼❗❕!¡]+/g, m => m.length > 1 ? ' ' : m).replace(/\s+/g, ' ').trim();
// "7.000" "7000" "7.000,50" "24.500" "1.000" → número
const num = s => { s = String(s).trim(); if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.')); if (/^\d+,\d{1,2}$/.test(s)) return Number(s.replace(',', '.')); if (/^\d+(\.\d{1,2})?$/.test(s) && !/^\d{1,3}\.\d{3}$/.test(s)) return Number(s); return Number(s.replace(/[.,]/g, '')); };
const N = '(\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:,\\d{1,2})?)';
const UNI = '(unidad(?:es)?|unid\\.?|uds?\\.?|u\\.?|docenas?|pares?|packs?|cajas?|bultos?|combos?|kits?|sets?|juegos?|paquetes?|rollos?|frascos?|metros?|kg|kilos?)';

// un renglón con precio por cantidad → { q, p, uni, cu } o null
function renglonEscala(l) {
  const s = l.toLowerCase().replace(/^[-–—•*·\s]+/, '').replace(/\s+/g, ' ');
  let m;
  // "10x $7.000" · "+5 x $27.000 c/u" · "1x30.000" · "500 o más x $3.100" · "+5 unidades → $18.000" · "1 docena $35.000" · "+5 combos — $28.000"
  m = s.match(new RegExp(`^(?:\\+|m[aá]s de |desde |llevando |a partir de )?\\s*${N}\\s*(?:o m[aá]s)?\\s*${UNI}?\\s*(?:o m[aá]s)?\\s*(?:x|→|->|=>|:|=|-|–|—|a|por)?\\s*\\$?\\s*${N}\\s*(?:pesos|ars)?\\s*(c\\/u|cada un[oa]|c\\/\\s*u|x u(?:nidad)?)?`, 'i'));
  if (m) { const q = num(m[1]), p = num(m[3]); if (q >= 1 && q <= 100000 && p >= 50 && (s.includes('$') || /x|→|->|—|–|pesos|c\/u/.test(s) || m[2])) return { q, p, uni: (m[2] || '').replace(/\.$/, ''), cu: !!m[4] }; }
  // "X unidad $30.000" · "por unidad $30.000" · "Por par $4.000 c/u" · "unidad: $5.000"
  m = s.match(new RegExp(`^(?:x|por|precio por|la|el)?\\s*(unidad|par|docena|pack|caja|combo|kit)\\s*(?:suelt[oa])?\\s*[:\\-–—→]?\\s*\\$\\s*${N}\\s*(c\\/u)?`, 'i'));
  if (m) return { q: 1, p: num(m[2]), uni: m[1], cu: !!m[3], suelto: true };
  // "7.500 pesos llevando 10 unidades" · "$7.500 c/u llevando 10"
  m = s.match(new RegExp(`^\\$?\\s*${N}\\s*(?:pesos|ars)?\\s*(?:c\\/u)?\\s*(?:llevando|comprando|x|por|desde)\\s*(?:\\+)?${N}\\s*${UNI}?`, 'i'));
  if (m && /llevando|comprando|desde/.test(s)) { const p = num(m[1]), q = num(m[2]); if (q >= 1 && p >= 50) return { q, p, uni: m[3] || '', cu: true }; }
  return null;
}
const precioSuelto = l => { const m = l.match(new RegExp(`\\$\\s*${N}`)); return m ? num(m[1]) : null; };
const sugerido = l => { const m = l.toLowerCase().match(new RegExp(`(?:se venden?|se puede vender|venta al p[uú]blico|precio sugerido|pvp|lo vend[eé]s)\\s*(?:en|a|de)?\\s*(?:hasta)?\\s*\\$?\\s*${N}`)); return m ? num(m[1]) : null; };
const TALLES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'XXXXL'];

export function parsearPublicacion(texto) {
  const crudos = String(texto || '').replace(INVIS, '').split(/\r?\n/);
  const L = crudos.map(limpiar);
  const out = { nombre: '', escalas: [], precio: null, minimo: null, descripcion: '', variantes: [], pvp: null, unidad: null, extra: [] };
  const filas = [], usadas = new Set();
  L.forEach((l, i) => { if (!l) return; const e = renglonEscala(l); if (e) { filas.push({ ...e, i }); usadas.add(i); } });
  // unidades: docenas, pares, combos… la que más se repite manda; un renglón suelto de otra unidad va a la descripción
  const cuenta = {}; filas.forEach(f => { const u = (f.uni || '').replace(/s$/, '').replace(/^(unidade|unid|ud|u)$/, 'unidad'); f.u = u || 'unidad'; cuenta[f.u] = (cuenta[f.u] || 0) + 1; });
  let uni = Object.keys(cuenta).sort((a, b) => cuenta[b] - cuenta[a])[0] || null;
  let esc = filas;
  if (uni === 'docena') {
    const suelta = filas.find(f => f.u !== 'docena' && f.q === 1), docs = filas.filter(f => f.u === 'docena');
    if (suelta && docs.every(d => d.p < suelta.p)) {   // "X unidad $30.000 · 1 docena $13.000 c/u": el precio es por unidad, llevando docenas
      esc = [suelta, ...docs.map(d => ({ ...d, q: d.q * 12 }))]; uni = 'unidad';
    } else { esc = docs; filas.filter(f => f.u !== 'docena').forEach(f => { out.extra.push(crudos[f.i]); }); out.unidad = 'docena'; }
  } else if (uni && uni !== 'unidad' && uni !== 'combo' && uni !== 'kit' && uni !== 'set' && uni !== 'juego') {
    out.unidad = { par: 'par', pack: 'pack', caja: 'caja', bulto: 'bulto', rollo: 'rollo', metro: 'metro', kg: 'kg', kilo: 'kg' }[uni] || null;
  }
  esc = esc.slice().sort((a, b) => a.q - b.q).filter((f, k, A) => k === 0 || f.q > A[k - 1].q);
  // precios por cantidad de verdad: bajan (o se mantienen) al llevar más
  if (esc.length && esc.every((f, k) => k === 0 || f.p <= esc[k - 1].p)) {
    if (esc[0].q > 1) out.minimo = esc[0].q;
    out.escalas = esc.map((f, k) => ({ q: k === 0 ? 1 : f.q, p: f.p })).slice(0, 8);
    out.precio = esc[0].p;
  } else if (esc.length) { out.precio = esc[0].p; }
  // el nombre: el primer renglón con letras que no es precio ni publicidad
  let iNom = -1;
  for (let i = 0; i < L.length; i++) {
    if (!L[i] || usadas.has(i) || sugerido(L[i]) != null) continue;
    let n = L[i].replace(ENCABEZA, '').replace(ENCABEZA, '');
    if (PUBLI.test(n) && !/\p{L}{3,}.*\p{L}{3,}.*\p{L}{3,}/u.test(n.replace(PUBLI, ''))) continue;
    if (/^(colores?|talles?|medidas?|tama[nñ]os?|incluye|contiene|disponibles?)\b/i.test(n)) continue;
    if (!(n.match(/\p{L}{2,}/gu) || []).length || (n.match(/\p{L}/gu) || []).length < 4) continue;
    iNom = i; break;
  }
  if (iNom >= 0) {
    let n = L[iNom].replace(ENCABEZA, '').replace(ENCABEZA, '').replace(/^(en stock|stock inmediato)\b\s*/i, '');
    const pIn = n.match(new RegExp(`\\s*[-–—:]?\\s*\\$\\s*${N}\\s*(?:c\\/u)?\\s*$`));   // "Crema Celimax 50ml $7.300": el precio va aparte
    if (pIn) { if (out.precio == null) out.precio = num(pIn[1]); n = n.slice(0, pIn.index); }
    const corte = n.match(CORTE); if (corte) { out.extra.push(corte[0].trim()); n = n.replace(CORTE, ''); }
    n = tituloLindo(n.replace(ADORNO, ' ').replace(/\s*[–—-]\s*$/, '').replace(/\s+/g, ' ').trim());
    // un segundo renglón corto que completa el nombre ("Cable C a L") se suma; si es publicidad o descripción, no
    const sig = L[iNom + 1] || '';
    if (sig && !usadas.has(iNom + 1) && sig.length <= 26 && !PUBLI.test(sig) && !/[.!?]$/.test(sig) && !/^(colores?|talles?|incluye|disponibles?|excelente|ideal|calidad|precios?)\b/i.test(sig) && !/\$|\d{3}/.test(sig) && /[*]/.test(crudos[iNom] || '')) { n = n + ' · ' + tituloLindo(sig); usadas.add(iNom + 1); }
    out.nombre = n.slice(0, 120);
    usadas.add(iNom);
  }
  // variantes: "COLORES DISPONIBLES:" + renglones · "Disponible 3/4 y soquetes" · "talles del S al XXXL"
  for (let i = 0; i < L.length; i++) {
    const l = L[i]; if (!l || usadas.has(i)) continue;
    const enc = l.match(/^(colores?|talles?|modelos?|fragancias?|aromas?|sabores?|medidas?)(\s+disponibles?)?\s*:\s*(.*)$/i);
    if (enc) {
      usadas.add(i); let v = enc[3] ? enc[3].split(/\s*[,/|]\s*|\s+y\s+/) : [];
      if (!v.filter(Boolean).length) for (let k = i + 1; k < L.length && L[k] && !renglonEscala(L[k]) && !PUBLI.test(L[k]) && L[k].length <= 24; k++) { v.push(L[k]); usadas.add(k); }
      out.variantes.push(...v.map(x => x.trim()).filter(x => x && x.length <= 30));
      continue;
    }
    const disp = l.match(/^disponibles?\s+(?:en\s+)?(.{2,40})$/i);
    if (disp && !PUBLI.test(l)) { out.variantes.push(...disp[1].split(/\s*,\s*|\s+y\s+/).map(x => x.trim()).filter(Boolean).map(x => x.charAt(0).toUpperCase() + x.slice(1))); usadas.add(i); }
  }
  const tl = (out.extra.join(' ') + ' ' + L.join(' ')).match(/talles?\s+(?:del?\s+)?(xxs|xs|s|m|l|xl|xxl|xxxl)\s+(?:al?|hasta)\s+(xxs|xs|s|m|l|xl|xxl|xxxl|xxxxl)\b/i);
  if (tl && !out.variantes.length) { const a = TALLES.indexOf(tl[1].toUpperCase()), b = TALLES.indexOf(tl[2].toUpperCase()); if (a >= 0 && b > a) out.variantes = TALLES.slice(a, b + 1); }
  out.variantes = [...new Set(out.variantes)].slice(0, 30);
  // precio de venta sugerido ("Se venden en hasta 45.000 cada combo") y un precio suelto si no hubo escalas
  L.forEach((l, i) => { if (usadas.has(i)) return; const s = sugerido(l); if (s) { out.pvp = s; usadas.add(i); } });
  if (out.precio == null) L.forEach((l, i) => { if (out.precio == null && !usadas.has(i) && !PUBLI.test(l)) { const p = precioSuelto(l); if (p >= 50) { out.precio = p; usadas.add(i); } } });
  // la descripción: lo que queda y describe (sin publicidad, sin precios)
  const desc = [];
  crudos.forEach((c, i) => {
    const l = L[i]; if (!l || usadas.has(i) || PUBLI.test(l) || /\$\s*\d/.test(l)) return;
    if (/^(precios?|lista de precios)\b/i.test(l)) return;
    desc.push(l.replace(/^[-–—•*·\s]+/, ''));
  });
  const oracion = x => x !== x.toUpperCase() || !/\p{L}{4}/u.test(x) ? x : (x.charAt(0) + x.slice(1).toLowerCase()).replace(/\b(xxs|xs|xl|xxl|xxxl|xxxxl)\b/gi, m => m.toUpperCase()).replace(/\b(del?|al) (s|m|l)\b/g, (m, a, b) => a + ' ' + b.toUpperCase());
  out.descripcion = [...desc, ...out.extra].map(oracion).join('\n').slice(0, 1500);
  return out;
}

// v2.44 · Captura de un catálogo (el de WhatsApp Business, una tienda online, una lista en el celular). Cada producto es
// un bloque: el nombre, a veces una línea de detalle ("3x AirPods…" o "3x $16.000 c/u…") y el precio ("95.000,00 ARS").
// Las miniaturas son muy chicas para usarlas de foto: salen los nombres y los precios; la foto se agrega después.
const MONEDA = '(?:ars|php|\\$|pesos|ar\\$|uyu|clp|mxn|cop|pen)';
const PRECIO_EN = new RegExp(`(?:^|\\s)\\$?\\s*${N}\\s*${MONEDA}\\s*$`, 'i');
const PRECIO_SOLO = new RegExp(`^(?:\\$|ars|precio:?)?\\s*${N}\\s*${MONEDA}?$`, 'i');
const CABECERA = /^\d{1,2}:\d{2}\b|cat[aá]logo|^[<←‹«€]\s|buscas algo m[aá]s|env[ií]a un mensaje|agendame|ver mis estados/i;
// lo que el lector agrega por los botones y los bordes: "+", "SP", "ar" al final; "si", "E", "Ti Tí Tun]" al principio
function lineaCat(l) {
  l = String(l || '').replace(INVIS, '').replace(/\s+/g, ' ').trim();
  l = l.replace(/(\.{2,3}|…)\s+\S{1,3}$/u, '$1').replace(/\s+[+|]$/, '').trim();
  l = l.replace(/^(?:(?!\d{1,4}x\b)(?:[^\s]{1,2}|(?![A-Z0-9]{3}\b)[^\s]{3})\s+){1,3}(?=[\p{Lu}\d$])/u, '').replace(/^.{0,14}\]\s*/, '');
  return l.replace(/\b(COMBO|C[OÓ]MO|PACK|KIT|PROMO|OFERTA)\s*\+\s*(\d{1,3})\b/gi, '$1 #$2').trim();
}
const nombreLimpio = n => /^[\p{L}\d\s|.,'’&/()+\-ºª°%:#…$]+$/u.test(n) && (n.match(/\p{L}{3,}/gu) || []).length >= 1 && (n.match(/\p{L}/gu) || []).length >= 4;
const detalleTramo = d => { const m = d.match(new RegExp(`^(\\d{1,4})\\s*x\\s*\\$\\s*${N}`, 'i')); return m ? { q: num(m[1]), p: num(m[2]) } : null; };
export function listaCatalogo(texto) {
  const L = String(texto || '').split(/\r?\n/).map(lineaCat).filter(Boolean);
  let categoria = '', bloque = [];
  const out = [];
  const crudo = String(texto || '').split(/\r?\n/).map(x => x.replace(INVIS, '').trim()).filter(Boolean);
  const cabR = crudo.slice(0, 8).map(x => x.match(/^[<←‹«€]\s*(\p{L}[\p{L}\s]{2,40}?)(?:\s+\S{1,3})*$/u)).find(Boolean);
  if (cabR && !/cat[aá]logo/i.test(cabR[1])) categoria = cabR[1].trim();
  for (const l of L) {
    if (categoria && l.toLowerCase() === categoria.toLowerCase()) continue;
    const cab = l.match(/^[<←‹«]\s*(\p{L}[\p{L}\s]{2,40})$/u);
    if (cab && !out.length) { if (!/cat[aá]logo/i.test(cab[1])) categoria = cab[1].trim(); bloque = []; continue; }
    const m = l.match(PRECIO_EN) || l.match(PRECIO_SOLO);
    if (!m || !(num(m[1]) >= 100)) { if (!CABECERA.test(l)) bloque.push(l); continue; }
    const p = num(m[1]), B = bloque.filter(x => nombreLimpio(x) || detalleTramo(x)); bloque = [];
    if (!B.length) continue;
    // las dos últimas líneas: nombre + detalle ("3x AirPods…"); si el detalle es un precio por cantidad, es una escala
    let nombre = B[B.length - 1], det = '';
    if (B.length >= 2 && (/^\d{1,4}\s*x\b/i.test(B[B.length - 1]) || /(\.{3}|…)$/.test(B[B.length - 1]) && !/(\.{3}|…)$/.test(B[B.length - 2]) || B.length >= 2 && /^\d{1,4}\s*x\b/i.test(B[B.length - 1]))) { nombre = B[B.length - 2]; det = B[B.length - 1]; }
    const cortado = /(\.{2,3}|…)$/.test(nombre), sinPuntos = x => x.replace(/\s*(\.{2,3}|…)$/, '…').replace(/…$/, '').trim();
    const tr = det ? detalleTramo(det) : null;
    out.push({ nombre: tituloLindo(sinPuntos(nombre).replace(/\s*\|\s*/g, ' ').replace(/\s+/g, ' ')).slice(0, 120), precio: p, cortado,
      detalle: det && !tr ? sinPuntos(det) : '', escalas: tr && tr.p < p ? [{ q: 1, p }, { q: tr.q, p: tr.p }] : null, categoria });
  }
  // el mismo nombre cortado en productos distintos: se distinguen con su detalle o con un número
  const vez = {}, tot = {}; out.forEach(x => { tot[x.nombre.toLowerCase()] = (tot[x.nombre.toLowerCase()] || 0) + 1; });
  out.forEach(x => { const k = x.nombre.toLowerCase(); if (tot[k] < 2 && !x.cortado) return; if (x.detalle) { x.nombre = (x.nombre + ' · ' + x.detalle).slice(0, 120); x.detalle = ''; } });
  const tot2 = {}; out.forEach(x => { tot2[x.nombre.toLowerCase()] = (tot2[x.nombre.toLowerCase()] || 0) + 1; });
  out.forEach(x => { const k = x.nombre.toLowerCase(); if (tot2[k] > 1) { vez[k] = (vez[k] || 0) + 1; if (vez[k] > 1) x.nombre += ' (' + vez[k] + ')'; } });
  return out;
}
// varias capturas del mismo catálogo (se superponen al deslizar): cada producto una vez
export function unirCatalogos(listas) {
  const visto = new Map(), out = [];
  listas.forEach(L => { const aca = new Map(); L.forEach(x => { const k = x.nombre.toLowerCase().replace(/ \(\d+\)$/, '') + '|' + x.precio; const n = (aca.get(k) || 0) + 1; aca.set(k, n); if (n > (visto.get(k) || 0)) { visto.set(k, n); out.push(x); } }); });
  return out;
}
