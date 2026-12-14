// Tienda pública: catálogo, modo minorista/mayorista/híbrido, carrito, pedido y ticket por WhatsApp.
import { api, sb } from './api.js';
import { $, esc, fmt, on, toast, copiar, normWsp, waLink, soloDigitos, store, debounce, monedaVista, enUsd, fmtArs, fmtUsd } from './util.js';
import { htmlCatalogo, imprimir, htmlPresupuesto } from './catalogo.js';
import { MARCA } from './marca.js';
import { origenDe } from './origen.js';
import { abrirFlyer } from './flyer.js';
import { promoOk, promoTxt, promoDesc, promoPartes, promoFalta, promosDelPedido, montoDesc, montoEscalon, montoTxt, cuponDesc, cuponTxt } from './promo.js';
import { tiraCierreHtml } from './cuenta.js';
import { rubroDe as rubroTienda, palabra, pareceTalle, losArt, conArt, ese } from './rubro.js';
import { anuncioHtml, heroHtml, beneficiosHtml, testimoniosHtml, popupHtml, firmaPopup, secOn, iniciarCarrusel, comprarCardHtml, comprarModalHtml, faqHtml, efectosOn, menosMovimiento, vitrinasCfg, vitrinaProds, catFotoCfg, catTilesHtml, rubrosCfg, claveCat, rubroDe, rubrosHtml, rubroCabHtml, lookDe, banners as bannersLista } from './bloques.js';
import { fxTienda } from './fx.js';
import { estiloDe, tokensEstilo, presetDe, heroCfg, catbanCfg, destacadosOn, top3, estrella, cuentaHasta, relojTxt, destacados, planBanners, fotoBanner } from './estilos.js';

const S = { ref: null, slug: '', tienda: null, prods: [], cart: [], may: null, codigo: '', cat: 'Todas', q: '', limite: 60, sel: {}, vista: 'cat', pay: 'transferencia', env: null, pedirCodigo: false, enviando: false, ultimo: null, fly: [], rubro: null, foco: null, niveles: null, orden: 'dest', ct: {}, entregas: [], entregaVer: null };
// v2.55 · Iconografía SVG monocromática (15px, trazo 1.6) para interfaz editorial de tienda
const svgI = (d, sz = 15) => `<svg class="ui-ico" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICO = {
  cart: svgI('<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>'),
  search: svgI('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>'),
  doc: svgI('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>'),
  book: svgI('<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>'),
  check: svgI('<polyline points="20 6 9 17 4 12"/>', 14),
  flyer: svgI('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>'),
  grid: svgI('<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>', 14),
  list: svgI('<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>', 14),
  trash: svgI('<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>', 15),
  msg: svgI('<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>'),
  box: svgI('<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>', 14),
  tag: svgI('<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/>', 14),
  truck: svgI('<rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>', 14),
  sun: svgI('<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'),
  moon: svgI('<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>'),
  lock: svgI('<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>', 14),
  repeat: svgI('<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>', 14),
  briefcase: svgI('<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>', 14)
};

// Vista previa (v2.26): la tienda dentro del panel del comercio. No guarda carrito, no cuenta visitas y no manda pedidos;
// el panel le pasa lo que se está editando y le pide ir a una pantalla o resaltar una parte.
const PREVIA = (() => { try { return new URLSearchParams(location.search).get('vista') === 'previa' && window.parent !== window; } catch (e) { return false; } })();
const pagoUi = k => (k === 'link' && S.tienda.mp_activo ? ['💳', 'Mercado Pago', 'Tarjeta, débito o dinero en cuenta · pagás online ahora'] : PAGO[k]);
// medios de pago que la tienda tiene prendidos (panel: Tienda → Cobros y envíos → Medios de pago); si la base es vieja, los tres
const pagos = () => { const a = S.tienda && Array.isArray(S.tienda.pagos_activos) && S.tienda.pagos_activos.length ? S.tienda.pagos_activos : null; return Object.keys(PAGO).filter(k => !a || a.includes(k)); };
// v2.34 · tienda en dólares o USDT. La vista pública trae usd_modo / usd_cot / usd_medios (ya filtrados por plan);
// la vista previa del panel, las columnas que el comercio está editando.
function usdCfg() {
  const t = S.tienda || {};
  if (S.previa && 'tienda_usd' in t) {
    const medios = [String(t.usd_cuenta || '').trim() ? 'usd_transferencia' : '', t.usdt_wallet && t.usdt_red ? 'usdt' : '', t.usd_pesos ? 'ars_transferencia' : '', t.usd_efectivo ? 'usd_efectivo' : ''].filter(Boolean);
    const cot = Number(t.usd_cotizacion || t.cotizacion_usd) || 0;
    return {
      modo: t.tienda_usd && t.tienda_usd !== 'no' && medios.length && cot > 0 ? t.tienda_usd : 'no',
      cot,
      medios,
      red: t.usdt_red,
      mostrarCot: t.usd_mostrar_cot === true
    };
  }
  return {
    modo: t.usd_modo || 'no',
    cot: Number(t.usd_cot) || 0,
    medios: Array.isArray(t.usd_medios) ? t.usd_medios : [],
    red: t.usdt_red,
    mostrarCot: t.usd_mostrar_cot === true
  };
}
// en qué moneda ve los precios este cliente: "solo" = dólares; "boton" = lo que eligió (empieza en pesos)
function aplicarMoneda() {
  const c = usdCfg();
  if (c.modo === 'no' || !(c.cot > 0)) S.usd = false;
  else if (c.modo === 'solo') S.usd = true;
  else if (c.modo === 'niveles') S.usd = pedidoUsd();   // v2.43: si el pedido llega a un precio en dólares, va todo en dólares
  else if (S.usd == null) S.usd = store.get('usd:' + S.slug, false) === true;
  monedaVista(S.usd ? { cot: c.cot } : null);
}
const PAGO_USD = { usd_transferencia: ['🏦', 'Transferencia en dólares', 'A una cuenta en dólares: te pasamos los datos en el ticket'], usdt: ['🪙', 'USDT', 'Te pasamos la billetera en el ticket. Revisá la red antes de enviar'], usd_efectivo: ['💵', 'Dólares en efectivo', 'Lo coordinamos por WhatsApp'], ars_transferencia: ['🏦', 'Transferencia en pesos', 'Al dólar del día de la tienda: te pasamos el alias y el total en pesos'] };
const pagoUsdUi = k => k === 'usdt' && usdCfg().red ? ['🪙', `USDT (red ${usdCfg().red})`, PAGO_USD.usdt[2]] : PAGO_USD[k];
const usdTog = () => usdCfg().modo !== 'boton' ? '' : `<div class="mon-tog" role="group" aria-label="Moneda de los precios"><button type="button" data-act="st-mon" data-m="ars" class="${S.usd ? '' : 'on'}" aria-pressed="${!S.usd}">$</button><button type="button" data-act="st-mon" data-m="usd" class="${S.usd ? 'on' : ''}" aria-pressed="${!!S.usd}">US$</button></div>`;
const usdNota = () => {
  if (!S.usd) return '';
  const c = usdCfg();
  if (c.modo === 'niveles') return `<div class="usd-nota" role="note">💵 Tu pedido llegó al precio en dólares: se paga todo en dólares${c.mostrarCot ? ` · <b>US$ 1 = ${fmtArs(c.cot)}</b>` : ''}</div>`;
  return `<div class="usd-nota" role="note">💵 Precios en dólares${c.mostrarCot ? ` · cotización de la tienda: <b>US$ 1 = ${fmtArs(c.cot)}</b>` : ''}</div>`;
};
const PAGO = { transferencia: ['🏦', 'Transferencia bancaria', 'Te pasamos alias / CBU en el ticket'], efectivo: ['💵', 'Efectivo / contra entrega', 'Lo coordinamos por WhatsApp'], link: ['📲', 'Link de pago (tarjeta / Mercado Pago)', 'Te lo enviamos por WhatsApp'] };

/* ---------- modo y precios (la base de datos ya calculó los precios; acá solo se elige cuál mostrar) ---------- */
const vista = () => { const m = S.tienda.modalidad; return m === 'minorista' ? 'min' : m === 'mayorista' ? 'may' : (S.may ? 'may' : 'min'); };
// v2.43 · escalas a medida: cada producto trae sus niveles [{q, p, u, n}] (x1 · x3 · x6 · x12 o los de su escala;
// u = ese nivel se cobra en dólares; n = su nombre). Con una base vieja, los x1 · x3 · x6 · x12 de siempre.
const esTicketAlto = p => !!(p && p.es_ticket_alto === true);
function tramos(p) {
  if (vista() !== 'may') return null;
  const src = S.tienda.modalidad === 'mayorista' ? p : (S.may && S.may.get(p.id));
  if (!src) return null;
  const uno = +src.precio_1, L = Array.isArray(src.niveles) && src.niveles.length > 1 ? src.niveles.map(n => ({ q: +n.q, p: +n.p, u: !!n.u, n: n.n || null }))
    : src.precio_3 != null ? [1, 3, 6, 12].map(q => ({ q, p: +src['precio_' + q], u: false, n: null })) : null;
  const ta = esTicketAlto(p) || esTicketAlto(src);
  // precio único o ticket alto (o sin escalas cargadas): el mismo precio para cualquier cantidad, y se muestra como uno solo
  if (p.precio_unico || ta || !L) { const n = { q: 1, p: uno, u: false, n: null }; return { 1: uno, L: [n], top: n, unico: true, ticketAlto: ta }; }
  const mn = minP(p); if (mn > 1 && mn < L[1].q) L[0] = { ...L[0], q: mn };   // v2.44: "se vende desde 10": el primer precio es el de 10
  return { 1: L[0].p, L, top: L[L.length - 1] };
}
// v2.44 · compra mínima del producto ("+10 unidades"): se agrega de a esa cantidad y el carrito no deja seguir con menos
const minP = p => Math.max(1, Math.floor(+(p && p.minimo_prod) || 1));
const minNota = p => minP(p) > 1 ? `<div class="flat-note min-p">Se vende desde ${minP(p)} u.</div>` : '';
const faltaMin = () => { const v = new Set(); return S.cart.map(l => prod(l.id)).filter(p => p && !v.has(p.id) && v.add(p.id) && qtyDe(p.id) < minP(p)); };
const nivelEn = (t, q) => { let r = t.L[0]; t.L.forEach(n => { if ((q || 0) >= n.q) r = n; }); return r; };   // el nivel alcanzado con q unidades
const sigNivel = (t, q) => t.L.find((n, i) => i > 0 && n.q > (q || 0)) || null;   // el próximo precio por cantidad (nunca el x1)
const hayEsc = t => !!t && !t.unico && t.L.length > 1 && t.top.p < t[1];
const topTxt = t => 'x' + t.top.q + '+';
// un precio por cantidad: los niveles en dólares se muestran en dólares aunque el resto del pedido vaya en pesos
const fmtN = n => n && n.u && !S.usd && usdCfg().cot > 0 ? fmtUsd(n.p / usdCfg().cot) : fmt(n.p);
function pedidoUsd() {
  if (usdCfg().modo !== 'niveles' || vista() !== 'may') return false;
  return S.cart.some(l => { const p = prod(l.id), t = p && tramos(p); return !!t && !t.unico && nivelEn(t, qtyEsc(p)).u; });
}
// al sumar o sacar unidades: si cruzó el nivel en dólares, se repinta toda la tienda en la otra moneda
function monedaCambio() {
  if (usdCfg().modo !== 'niveles' || !(usdCfg().cot > 0)) return false;
  const u = pedidoUsd(); if (u === !!S.usd) return false;
  const y = window.scrollY; pintar(); if (S.det) pintarDet(); try { window.scrollTo(0, y); } catch (e) { }   // la ficha abierta queda abierta
  toast(u ? '💵 Llegaste al precio en dólares: todo tu pedido va en dólares' : 'Tu pedido volvió a pesos'); return true;
}
// "por caja x12", "por kg"… (vacío si se vende por unidad)
const UNI = { par: 'par', docena: 'docena', pack: 'pack', bulto: 'bulto', caja: 'caja', display: 'display', kg: 'kg', gramos: 'gramo', litro: 'litro', metro: 'metro', m2: 'm²', rollo: 'rollo', placa: 'placa', bolsa: 'bolsa', bidon: 'bidón', set: 'juego' };
export const unidadTxt = (u, n) => !u || u === 'unidad' || !UNI[u] ? '' : UNI[u] + (n && ['pack', 'bulto', 'caja', 'display'].includes(u) ? ' x' + n : '');
const porUnidad = p => { const u = unidadTxt(p.unidad, p.contenido); return u ? `<div class="flat-note">por ${esc(u)}</div>` : ''; };
const unidad = (p, q) => { const t = tramos(p); if (!t) return +p.precio_1; return nivelEn(t, q).p; };
const qtyDe = id => S.cart.filter(l => l.id === id).reduce((a, l) => a + l.qty, 0);
const prod = id => S.prods.find(p => p.id === id);
// Escalas acumulables (mismo criterio que el servidor): se cuentan por producto, sumando la misma familia/categoría o todo el carrito.
// Los productos con precio único común no suman ni restan; los de ticket alto (es_ticket_alto) mantienen precio único pero SÍ suman unidades a su familia.
const FAMILIA_NOM = { PERFUMES: 'Perfumes Árabes', SKINCARE: 'Skincare & Cuidado personal', VAPES: 'Vapes & Pods' };
const famDe = p => { const f = String((p && p.familia_escala) || '').trim().toUpperCase(); return FAMILIA_NOM[f] ? f : ''; };
const sumaEscala = o => !!o && (!o.precio_unico || esTicketAlto(o));
const grupoModo = () => (S.tienda.escala_grupo === 'categoria' || S.tienda.escala_grupo === 'carrito' ? S.tienda.escala_grupo : 'producto');
const grupoDe = p => { const m = grupoModo(); if (m === 'categoria') { const f = famDe(p); return f ? 'f:' + f : claveCat(S.tienda.diseno, p.categoria); } return m === 'carrito' ? '*' : 'p:' + p.id; };
// nombre del grupo "por categoría": el rubro configurado, la familia de escala o la categoría del producto
const nombreCat = p => { const k = claveCat(S.tienda.diseno, p.categoria), r = k.startsWith('r:') ? rubroDe(S.tienda.diseno, k.slice(2)) : null; if (r && r.titulo) return r.titulo; const f = famDe(p); return f ? FAMILIA_NOM[f] : p.categoria || 'la categoría'; };
const qtyEsc = p => { if (!p) return 0; if (p.precio_unico && !esTicketAlto(p)) return qtyDe(p.id); const k = grupoDe(p); return S.cart.reduce((a, l) => { const o = prod(l.id); return o && sumaEscala(o) && grupoDe(o) === k ? a + l.qty : a; }, 0); };
// " de Cuidado facial" / " (cualquier producto)" / "" para los mensajes
const grupoTxt = p => { const m = grupoModo(); return m === 'categoria' ? ' de ' + esc(nombreCat(p)) : m === 'carrito' ? ' de cualquier producto' : ''; };
// "Tu ganancia": lo que gana el cliente que revende (solo en lista mayorista y si la tienda lo activó)
const ganOn = () => !!S.tienda.reventa_activa && vista() === 'may';
const pvpDe = p => +p.pvp_sugerido > 0 ? +p.pvp_sugerido : Math.ceil(unidad(p, 1) * (1 + (+S.tienda.reventa_margen || 0.6)) / 10) * 10;
function ganHtml(p) {
  if (!ganOn()) return '';
  const u = unidad(p, Math.max(1, qtyEsc(p))), pv = pvpDe(p), g = pv - u; if (!(g > 0)) return '';
  return `<div class="gan"><span>🏷️ Vendelo a <b>${fmt(pv)}</b></span><span class="gan-g">💰 Ganás <b>${fmt(g)}</b> c/u · ${Math.round(g / u * 100)}%</span></div>`;
}
function ganCarrito() {
  if (!ganOn()) return '';
  const L = lineas(), inv = L.reduce((a, l) => a + l.sub, 0), fac = L.reduce((a, l) => a + pvpDe(l.p) * l.qty, 0), g = fac - inv; if (!(g > 0) || !inv) return '';
  return `<div class="gan gan-tot"><div class="srow"><span>Vendiendo todo al precio sugerido</span><span class="v">${fmt(fac)}</span></div><div class="srow tot"><span>💰 Tu ganancia estimada</span><span class="v">+${fmt(g)} · ${Math.round(g / inv * 100)}%</span></div></div>`;
}
function lineas() {
  return S.cart.map((l, i) => { const p = prod(l.id); if (!p) return null; const q = qtyEsc(p); const pu = unidad(p, q); return { i, p, vr: l.vr, qty: l.qty, pu, sub: pu * l.qty, base: +p.precio_1 * l.qty }; }).filter(Boolean);
}
// promo por cantidad (v2.25): solo al público (en la lista mayorista mandan las escalas). Se cuentan todas las unidades del producto.
const promoAplica = p => !!p && vista() === 'min' && promoOk(p.promo);
function promosCarrito() {
  const q = new Map(); S.cart.forEach(l => { const p = prod(l.id); if (promoAplica(p)) q.set(p.id, (q.get(p.id) || 0) + l.qty); });
  return [...q].map(([id, n]) => { const p = prod(id); return { p, q: n, d: promoDesc(p.promo, unidad(p, n), n), falta: promoFalta(p.promo, n) }; });
}
function totales() {
  const L = lineas(), PR = promosCarrito(), promo = PR.reduce((a, x) => a + x.d, 0), total = L.reduce((a, l) => a + l.sub, 0) - promo;
  // descuento general (v2.26): el cupón o el descuento por monto, el que más le conviene al cliente (igual que el pedido)
  const dmx = vista() === 'min' ? montoDesc(S.tienda.desc_monto, total) : 0, c = S.cupon && S.cupon.ok ? S.cupon : null;
  const conDesc = new Set(PR.filter(x => x.d > 0).map(x => x.p.id)), falta = c && total < +c.minimo ? +c.minimo - total : 0;
  const base = c && c.tipo !== 'envio' ? L.filter(l => !l.p.con_desc && !conDesc.has(l.p.id)).reduce((a, l) => a + l.sub, 0) : 0;
  const dcx = c && !falta ? cuponDesc(c, base) : 0, gana = dcx > 0 && dcx > dmx, dc = gana ? dcx : 0, dm = gana ? 0 : dmx;
  return { n: L.reduce((a, l) => a + l.qty, 0), total, ahorro: L.reduce((a, l) => a + (l.base - l.sub), 0), promo, PR, dm, dc, final: total - dc - dm,
    cupon: c, cuponFalta: falta, cuponSinBase: !!c && c.tipo !== 'envio' && !falta && base <= 0, cuponPierde: dcx > 0 && !gana, envioCupon: !!c && c.tipo === 'envio' && !falta };
}
const envios = () => Array.isArray(S.tienda.envios) ? S.tienda.envios : [];
const envioSel = () => envios().find(e => e.id === S.env) || null;
// mismo criterio que el servidor (el servidor recalcula y es el que cobra)
const costoEnvio = (e, total) => !e ? 0 : S.cupon && S.cupon.ok && S.cupon.tipo === 'envio' && !(totales().cuponFalta > 0) ? 0 : e.tipo !== 'retiro' && +S.tienda.envio_gratis_desde > 0 && total >= +S.tienda.envio_gratis_desde ? 0 : +e.costo || 0;
// v2.53 · "a coordinar": con costo 0, la moto, el correo y "a coordinar" se cotizan aparte (no son gratis)
const aCoord = x => !!x && (x.tipo === 'acordar' || x.tipo === 'correo' || x.tipo === 'moto');
// v2.53 · envíos por zona: la moto / cadete "solo AMBA" aparece si el código postal es de CABA o GBA (1000 a 1999, o "C…")
export function zonaAmba(cp, prov) {
  const c = String(cp || '').toUpperCase().replace(/\s/g, '');
  if (/^C\d{4}/.test(c)) return true;
  const m = c.match(/\d{4}/); if (m) { const n = +m[0]; return n >= 1000 && n <= 1999; }
  const p = String(prov || '').trim(); if (!p) return null;
  return /^(caba|capital|ciudad)/i.test(p) ? true : /^buenos aires$/i.test(p) ? null : false;
}
const valCo = n => { const e = document.querySelector(`#co-form [name=${n}]`); return e ? e.value : ((S.coMemo || {})[n] || ''); };
const enZona = x => x.zona !== 'amba' || zonaAmba(valCo('cp'), valCo('provincia')) !== false;
const enviosCo = () => envios().filter(enZona);
const ENV_ICO = { retiro: '🏪', envio: '🚚', moto: '🛵', correo: '📮', acordar: '💬' };
// v2.39 · compra mínima por monto y/o unidades (mismo criterio que el servidor, minimo_falta). En híbrido, solo para la
// lista mayorista (como siempre); en minorista y mayorista, para todo pedido. Con los dos cargados alcanza con uno, salvo "los dos".
const minimoCfg = () => {
  if (!(vista() === 'may' || S.tienda.modalidad === 'minorista')) return null;
  const m = Math.max(0, +S.tienda.compra_minima || 0), u = Math.max(0, Math.floor(+S.tienda.compra_minima_unidades || 0));
  return m > 0 || u > 0 ? { m, u, ambos: S.tienda.compra_minima_modo === 'ambos' && m > 0 && u > 0 } : null;
};
const uTxt = n => n + (n === 1 ? ' unidad' : ' unidades');
// v2.39.1: los productos exentos (se venden desde 1 unidad) no piden mínimo ni suman para llegar (igual que el servidor)
function minimoDe(T) {
  const c = minimoCfg(); if (!c) return null;
  if (S.cart.length && lineas().some(l => l.p && l.p.exento_minimo)) {
    const L = lineas().filter(l => !(l.p && l.p.exento_minimo)); if (!L.length) return null;
    T = { total: L.reduce((a, l) => a + (+l.sub || 0), 0), n: L.reduce((a, l) => a + (+l.qty || 0), 0) };
  }
  const fm = c.m ? Math.max(0, c.m - T.total) : 0, fu = c.u ? Math.max(0, c.u - T.n) : 0, dos = c.m > 0 && c.u > 0;
  const ok = dos ? (c.ambos ? !fm && !fu : !fm || !fu) : !fm && !fu;
  const pm = c.m ? T.total / c.m * 100 : 0, pu = c.u ? T.n / c.u * 100 : 0;
  return { ok, req: dos ? `${fmt(c.m)} ${c.ambos ? 'y' : 'o'} ${uTxt(c.u)}` : c.m ? fmt(c.m) : uTxt(c.u),
    falta: [fm ? fmt(fm) : '', fu ? uTxt(fu) : ''].filter(Boolean).join(c.ambos ? ' y ' : ' o '),
    sing: !fm && fu === 1,
    pct: Math.min(100, Math.round(dos ? (c.ambos ? Math.min(pm, pu) : Math.max(pm, pu)) : pm || pu)) };
}
const minimoChip = () => { const c = minimoCfg(); return !c ? '' : c.m && c.u ? `mínimo ${fmt(c.m)} ${c.ambos ? 'y' : 'o'} ${uTxt(c.u)}` : c.m ? 'mínimo ' + fmt(c.m) : 'mínimo ' + uTxt(c.u); };
// v2.39.1 · la pastilla de portada (al público) dice la condición real
const minimoPastilla = () => { const c = minimoCfg();
  return !c ? `${ICO.box} Comprás desde 1 unidad · sin mínimo` : c.m && c.u ? `${ICO.box} Mínimo: ${uTxt(c.u)} ${c.ambos ? 'y' : 'o'} ${fmt(c.m)}` : c.u ? `${ICO.box} Compra mínima: ${uTxt(c.u)}${c.u > 1 ? ' surtidas' : ''}` : `${ICO.box} Compra mínima: ${fmt(c.m)}`; };
function pista() {
  if (vista() !== 'may' || !S.tienda.escalas_activas) return null;
  let mejor = null; const visto = {};
  S.cart.forEach(l => {
    const p = prod(l.id); const t = p && tramos(p); if (!t || t.unico) return;
    const k = grupoDe(p); if (visto[k]) return; visto[k] = 1;
    const q = qtyEsc(p), sn = sigNivel(t, q); if (!sn) return; const nx = sn.q;
    const idxSn = t.L.indexOf(sn), prevQ = idxSn > 1 ? t.L[idxSn - 1].q : 0;
    // lo que baja todo lo que ya está en el grupo + las unidades que faltan (tomando este producto de referencia)
    let ahorro = 0;
    S.cart.forEach(m => { const o = prod(m.id), to = o && tramos(o); if (to && !to.unico && grupoDe(o) === k) ahorro += Math.max(0, unidad(o, q) - unidad(o, nx)) * m.qty; });
    if (!(ahorro > 0)) return;
    const falta = nx - q; ahorro += falta * Math.max(0, unidad(p, q) - sn.p);
    const m = grupoModo(), de = m === 'categoria' ? 'de ' + nombreCat(p) : m === 'carrito' ? 'de cualquier producto' : 'de ' + p.nombre;
    if (!mejor || falta < mejor.falta) mejor = { falta, nombre: p.nombre, de, ahorro, q, nx, prevQ };
  });
  return mejor;
}
// v2.31: en la demo el carrito va aparte (no se mezcla con una compra real en la misma tienda)
const claveCart = slug => (S.demo ? 'cart:demo:' : 'cart:') + slug;
const guardarCarrito = () => { if (!S.previa) store.set(claveCart(S.slug), S.cart); };

/* ---------- barra de escalas: cuánto falta para el próximo precio y cuánto se ahorra ---------- */
// q = unidades que cuentan para la escala (las del producto o, si la tienda lo eligió, las de su categoría o todo el carrito)
function escala(p) {
  const t = tramos(p); if (!hayEsc(t) || !S.tienda.escalas_activas) return null;
  const q = qtyEsc(p), sn = sigNivel(t, q), nx = sn ? sn.q : null, pu = unidad(p, Math.max(1, q)), ni = t.L.indexOf(nivelEn(t, q));
  const pos = posEn(t, q);
  // ahorro de todo lo que suma en el grupo frente al precio x1
  const k = grupoDe(p); let ahorro = 0;
  S.cart.forEach(l => { const o = prod(l.id), to = o && tramos(o); if (to && !to.unico && grupoDe(o) === k) ahorro += Math.max(0, to[1] - unidad(o, q)) * l.qty; });
  return { t, q, nx, sn, falta: nx ? nx - q : 0, pu, pn: nx ? sn.p : pu, pnTxt: sn ? fmtN(sn) : fmt(pu), ahorro, ni, nivel: Math.round(ni / (t.L.length - 1) * 3), pos: Math.round(pos) };
}
// dónde va la barra: las marcas de cada nivel quedan repartidas en partes iguales (x1 al principio, el mejor al final)
function posEn(t, q) {
  const L = t.L, k = L.length - 1; if (q >= L[k].q) return 100;
  for (let i = 0; i < k; i++) if (q < L[i + 1].q) { const a = i === 0 ? 0 : L[i].q, w = L[i + 1].q - a; return (i + Math.max(0, q - a) / w) / k * 100; }
  return 0;
}
const marcas = t => t.L.slice(1).map((n, i, A) => [n, (i + 1) / A.length * 100]);
function vibrar(pat) {
  if (!efectosOn(S.tienda && S.tienda.diseno)) return;
  try { if (navigator.vibrate) navigator.vibrate(pat); } catch (e) { }
}
const CHISPAS = [0, 60, 120, 180, 240, 300].map(a => `<i class="gb-sp" style="--a:${a}deg"></i>`).join('');
function escalaHtml(p, compacta) {
  const e = escala(p); if (!e || (compacta && !e.q)) return '';
  const q = e.q, u = e.falta === 1 ? '1 unidad' : e.falta + ' unidades', gr = grupoTxt(p), m = grupoModo();
  const msg = !e.nx ? `${ICO.check} Mejor precio alcanzado${m === 'producto' ? '' : gr}${e.ahorro > 0 ? ` · Ahorrás <b>${fmt(e.ahorro)}</b>` : ''}`
    : !q ? `Llevando ${e.nx} pagás <b>${e.pnTxt}</b> c/u${m === 'categoria' ? ` · <small>podés combinar productos${gr}</small>` : m === 'carrito' ? ' · <small>podés combinar cualquier producto</small>' : ''}`
    : `Te ${e.falta === 1 ? 'falta' : 'faltan'} <b>${u}</b>${gr} para el precio x${e.nx}${e.sn === e.t.top ? '+' : ''} · ${e.pnTxt} c/u${e.sn.u && !S.usd ? ' <small>(todo el pedido en dólares)</small>' : ''}${e.ahorro > 0 ? ` · ya ahorrás <b>${fmt(e.ahorro)}</b>` : ''}`;
  S.escPrev = S.escPrev || {};
  const ek = (compacta ? 'c:' : 'd:') + grupoDe(p), prev = S.escPrev[ek];
  const from = prev ? prev.pos : e.pos, subio = !!prev && e.ni > prev.ni && e.ni >= 1, avanzo = !!prev && e.pos > prev.pos;
  const esMax = e.ni >= e.t.L.length - 1;
  S.escPrev[ek] = { pos: e.pos, ni: e.ni };
  if (!compacta && S.det === p.id) {
    if (subio) vibrar(esMax ? [35, 25, 50, 25, 115] : [30, 28, 65]);
    else if (avanzo) vibrar(12);
  }
  const cls = `esc-bar lvl${e.nivel}${subio ? ' esc-hit' + (esMax ? ' esc-max' : '') : avanzo ? ' esc-step' : ''}`;
  const ms = marcas(e.t);
  return `<div class="${cls}" data-falta="${e.falta}" role="status"><div class="esc-msg">${msg}</div><div class="esc-track" aria-hidden="true"><i style="--from:${from}%;--to:${e.pos}%;width:${e.pos}%"></i>${ms.map(([n, x], idx) => `<span class="${q >= n.q ? 'ok' : ''}${subio && idx + 1 === e.ni ? ' pop' : ''}" style="left:${x.toFixed(1)}%">x${n.q}${n.u ? ' US$' : ''}</span>`).join('')}</div></div>`;
}
// aclaración en la ficha cuando las escalas se suman entre productos
const escNota = p => { const t = tramos(p), m = grupoModo(); if (!t || t.unico || m === 'producto') return ''; return `<div class="flat-note">${t.L.map(n => 'x' + n.q).join(' · ')} ${m === 'categoria' ? 'sumando todos los productos' + grupoTxt(p) : 'sumando todo lo que lleves en el carrito'}</div>`; };
// "Tu ganancia estimada de reventa" para lo que lleva de un producto
function ganQty(p) {
  const q = qtyDe(p.id); if (!ganOn() || !q) return '';
  const g = (pvpDe(p) - unidad(p, qtyEsc(p))) * q; return g > 0 ? `<div class="gan-badge">💰 Tu ganancia estimada de reventa: <b>+${fmt(g)}</b></div>` : '';
}

/* ---------- cierre de pedidos (lo configura el comercio; el servidor es el que manda) ---------- */
const cierre = () => { const c = S.tienda.cierre_at ? new Date(S.tienda.cierre_at).getTime() : 0; return c ? { at: c, cerrado: Date.now() >= c, pausa: S.tienda.cierre_modo === 'pausar', texto: String(S.tienda.cierre_texto || '').trim() } : null; };
const pausado = () => { const c = cierre(); return !!(c && c.cerrado && c.pausa); };
const d2 = n => String(n).padStart(2, '0');
export function faltaTxt(ms) {
  const s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return d > 0 ? `${d2(d)}d ${d2(h)}h ${d2(m)}m` : `${d2(h)}h ${d2(m)}m ${d2(s % 60)}s`;
}
// la tira con el reloj (días · horas · min · seg, corre cada segundo) vive en cuenta.js
function cierreHtml() {
  const c = cierre(); if (!c) return '';
  return tiraCierreHtml({ at: c.at, estado: !c.cerrado ? 'abierto' : c.pausa ? 'pausa' : 'tanda', texto: c.texto });
}
// al llegar a cero: se cambia la tira y se repinta (en pausa el carrito ya no deja continuar)
document.addEventListener('cuenta-fin', e => {
  if (!S.tienda || !e.target.closest('#st-cierre')) return;
  if (S.vista === 'co') { const t = document.getElementById('st-cierre'); if (t) t.outerHTML = cierreHtml(); repintarCo(); } else pintar();
});

/* ---------- flyers para revender (marca blanca): solo en la lista mayorista ---------- */
const flyOn = () => vista() === 'may';
const itemFlyer = p => ({ nombre: p.nombre, img: p.imagen_url || '', emoji: p.emoji, precio: pvpDe(p) });   // solo nombre, foto y precio de venta: nada del comercio ni del costo
const badgeFlyer = L => L.every(p => p.a_pedido) ? '📦 Por Encargo' : '🔥 En Stock';
function crearFlyer(ids) { const L = ids.map(prod).filter(Boolean); if (L.length) abrirFlyer({ modo: 'reventa', items: L.map(itemFlyer), badge: badgeFlyer(L) }); }
// foto en CSS (para el fondo difuminado): solo https y sin caracteres que rompan la regla
const cssUrl = u => /^https:\/\//.test(u || '') ? `--img:url('${encodeURI(decodeURI(u)).replace(/['()\\]/g, c => '%' + c.charCodeAt(0).toString(16))}')` : '';
const cssImg = u => { try { return cssUrl(u); } catch (e) { return ''; } };

/* ---------- marca del comercio: color, tema, logo ---------- */
const HEX = /^#[0-9a-fA-F]{6}$/;
// v2.41 · estilo de lujo del rubro: todos los colores, el radio, la foto y la tipografía salen del estilo (un solo modo)
let tokPrev = [];
function marca() {
  const t = S.tienda, root = document.documentElement, es = estiloDe(t.diseno), tk = es ? tokensEstilo(es) : null;
  tokPrev.forEach(k => root.style.removeProperty(k)); tokPrev = [];
  if (tk) { root.setAttribute('data-theme', tk.p.modo); Object.entries(tk.v).forEach(([k, v]) => root.style.setProperty(k, v)); tokPrev = Object.keys(tk.v); return tk.css; }
  const c = HEX.test(t.color || '') ? t.color : '#1d4ba8';
  const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255, osc = x => Math.round(x * 0.82);
  const ac2 = '#' + [r, g, b].map(x => osc(x).toString(16).padStart(2, '0')).join('');
  const pref = lookDe(t.diseno).modo ? temaPref() : null;      // lo que eligió el cliente con ☀️/🌙 manda sobre el tema de la tienda
  if (pref) root.setAttribute('data-theme', pref); else if (t.tema === 'oscuro') root.setAttribute('data-theme', 'dark'); else if (t.tema === 'claro') root.setAttribute('data-theme', 'light'); else root.removeAttribute('data-theme');
  return `--ac:${c};--ac2:${ac2};--acs:color-mix(in srgb, ${c} 14%, transparent);--on-ac:${lum > 0.62 ? '#0A0F1F' : '#FFFFFF'}`;
}

/* ---------- modo claro / oscuro que elige el cliente (se recuerda en su navegador, por tienda) ---------- */
const temaPref = () => { const v = store.get('tema:' + S.slug, null); return v === 'dark' || v === 'light' ? v : null; };
const oscuro = () => { const a = document.documentElement.getAttribute('data-theme'); if (a) return a === 'dark'; try { return matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { return false; } };
const temaBtn = () => `<button type="button" class="hdr-pill tema-btn" data-act="st-tema" aria-label="${oscuro() ? 'Pasar a modo claro' : 'Pasar a modo oscuro'}" title="${oscuro() ? 'Modo claro' : 'Modo oscuro'}">${oscuro() ? ICO.sun : ICO.moon}</button>`;
on('st-tema', () => {
  const nuevo = oscuro() ? 'light' : 'dark'; store.set('tema:' + S.slug, nuevo); document.documentElement.setAttribute('data-theme', nuevo);
  document.querySelectorAll('[data-act=st-tema]').forEach(b => { b.outerHTML = temaBtn(); });
});

/* ---------- Meta Pixel (solo si el plan lo incluye y el comercio cargó su ID) ---------- */
function cargarPixel(id) {
  if (!id || window.fbq || !/^\d{5,20}$/.test(id)) return;
  const n = window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
  n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
  const s = document.createElement('script'); s.async = true; s.src = 'https://connect.facebook.net/en_US/fbevents.js'; document.head.appendChild(s);
  window.fbq('init', id); window.fbq('track', 'PageView');
}
/* ---------- Google Analytics 4 (v2.33: desde el plan Pro, si el comercio cargó su ID G-…; nunca en la vista previa ni en la demo) ---------- */
function cargarGa4(id) {
  if (!id || window.gtag || !/^G-[A-Z0-9]{6,16}$/.test(id)) return;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag('js', new Date()); window.gtag('config', id);
  const s = document.createElement('script'); s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id); document.head.appendChild(s);
}
const GA4 = { ViewContent: 'view_item', AddToCart: 'add_to_cart', InitiateCheckout: 'begin_checkout', Purchase: 'purchase' };
const ga4Datos = (n, d) => {
  const o = { currency: d.currency || 'ARS' };
  if (d.value != null) o.value = Number(d.value) || 0;
  if (d.content_name) o.items = [{ item_id: (d.content_ids || [])[0] || d.content_name, item_name: d.content_name }];
  if (d.transaction_id) o.transaction_id = String(d.transaction_id);
  return o;
};
// Etapas de la visita para las estadísticas del panel (v2.33)
const ETAPA = { ViewContent: 'vio', AddToCart: 'carrito', Purchase: 'pedido' };
const evento = (n, d = {}) => {
  if (S.previa || S.demo) return;
  if (ETAPA[n]) etapa(ETAPA[n]);
  const fb = Object.assign({}, d); delete fb.transaction_id;
  try { if (window.fbq) window.fbq('track', n, fb); } catch (e) { }
  try { if (window.gtag && GA4[n]) window.gtag('event', GA4[n], ga4Datos(n, d)); } catch (e) { }
};

/* ---------- Estadísticas anónimas (v2.33): cada navegador cuenta 1 vez por día y por etapa: entró → miró → carrito → pedido ----------
   Se guarda solo de dónde llegó (Instagram, WhatsApp, Google…); nada de la persona. Ni la vista previa ni la demo cuentan. */
const ETAPAS = ['visita', 'vio', 'carrito', 'pedido'];
const esDueno = () => { try { return document.cookie.split(/;\s*/).includes('esk_dueno=' + encodeURIComponent(S.slug)); } catch (e) { return false; } };
function etapa(e) {
  if (!S.slug || S.previa || S.demo || esDueno()) return;
  const i = ETAPAS.indexOf(e); if (i < 0) return;
  const hoy = new Date().toLocaleDateString('sv'), k = 'vis:' + S.slug;
  let m = store.get(k, null);
  if (!m || m.d !== hoy || !Array.isArray(m.e)) m = { d: hoy, o: origenDe(location.href, document.referrer, navigator.userAgent, location.host), e: [] };
  const nuevas = ETAPAS.slice(0, i + 1).filter(x => !m.e.includes(x)); if (!nuevas.length) return;
  m.e = m.e.concat(nuevas); store.set(k, m);
  api.visita(S.slug, m.o, nuevas).catch(() => { });
}
const verProd = id => { marcarAct('v', id); const p = prod(id); if (p) evento('ViewContent', { content_name: p.nombre, content_ids: [p.id] }); };

/* ---------- entrada ---------- */
// v2.39 · Enlace viejo de una tienda que cambió el suyo: mismo camino, con el enlace nuevo (subdominio, /t/… o ?t=…)
async function aEnlaceNuevo(slug) {
  const n = await api.slugActual(slug); if (!n || n === slug) return false;
  const u = new URL(location.href), h = u.hostname.split('.');
  if (u.searchParams.get('t') === slug) u.searchParams.set('t', n);
  else if (u.pathname.startsWith('/t/' + slug)) u.pathname = '/t/' + n + u.pathname.slice(3 + slug.length);
  else if (h[0] === slug && h.length > 2) { h[0] = n; u.hostname = h.join('.'); }
  else return false;
  location.replace(u.toString()); return true;
}
export async function mostrarTienda(slug, app) {
  app.innerHTML = '<div class="page center" style="padding-top:80px"><span class="spin"></span></div>';
  S.slug = slug;
  try {
    S.tienda = await api.tienda(slug);
    if (!S.tienda && await aEnlaceNuevo(slug)) return;   // v2.39: la tienda cambió de enlace → se va sola al nuevo
    if (!S.tienda) { app.innerHTML = '<div class="page center"><h2>Esta tienda no existe o está pausada</h2><p class="muted" style="margin:10px 0 18px">Revisá el enlace que te pasaron.</p><a class="btn btn-p btn-sm" href="/">Ir al inicio</a></div>'; return; }
    S.prods = await api.productos(slug);
    // carruseles "Nuevos ingresos" / "Más vendidos": el orden lo da el servidor (si la base todavía no lo tiene, quedan automáticos)
    const hc = heroCfg(S.tienda.diseno), modos = [...new Set(vitrinasCfg(S.tienda.diseno).map(v => v.modo).filter(m => m === 'nuevos' || m === 'vendidos').concat(hc && hc.top3 ? ['vendidos'] : []))];
    S.vitSrv = {}; await Promise.all(modos.map(async m => { try { S.vitSrv[m] = await api.vitrinaIds(slug, m); } catch (e) { S.vitSrv[m] = null; } }));
  } catch (e) { app.innerHTML = '<div class="page"><div class="err-box">' + esc(e.message) + '</div></div>'; return; }
  S.previa = PREVIA;
  // v2.31 · …?demo: la tienda real prestada como demo (con permiso de la dueña). El pedido no se manda ni se guarda.
  S.demo = false;
  try { if (!PREVIA && new URLSearchParams(location.search).has('demo')) S.demo = await api.tiendaDemo(slug); } catch (e) { S.demo = false; }
  S.cart = S.previa ? [] : (store.get(claveCart(slug), []) || []).filter(l => l && prod(l.id));
  // v2.29: vista elegida (tarjetas o pedido rápido), aviso de pedido sin terminar y el último pedido de este celular
  S.vmodo = store.get('vm:' + slug, 'tarj') === 'tabla' ? 'tabla' : 'tarj'; S.avisoCart = !S.previa && S.cart.length > 0; S.ultOculto = false;
  S.ult = S.previa || S.demo ? null : store.get('ult:' + slug, null);
  try { const cp = new URLSearchParams(location.search).get('cupon'); if (cp && /^[A-Za-z0-9_-]{3,20}$/.test(cp)) S.cuponPend = cp.toUpperCase(); } catch (e) { }
  try { const pg = new URLSearchParams(location.search).get('pago'); S.avisoPago = ({ ok: '✅ ¡Gracias! Estamos confirmando tu pago con Mercado Pago. El comercio te avisa por WhatsApp.', pendiente: '⏳ Tu pago quedó pendiente. Cuando se acredite, el comercio lo confirma.', error: 'El pago no se completó. Podés volver a intentar o coordinar por WhatsApp.' })[pg] || ''; } catch (e) { S.avisoPago = ''; }
  try { const r = new URLSearchParams(location.search).get('r'); if (r && /^[A-Za-z0-9_-]{8,64}$/.test(r)) store.set('ref:' + slug, { r, ts: Date.now() }); const g = store.get('ref:' + slug, null); S.ref = g && g.r && Date.now() - g.ts < 30 * 864e5 ? g.r : null; } catch (e) { S.ref = null; }   // la atribución al revendedor vence a los 30 días
  S.may = null; S.codigo = ''; S.vista = 'cat'; S.cat = 'Todas'; S.q = ''; S.limite = 60; S.pedirCodigo = false; S.vit = null; S.rubro = null; S.marcaF = 'Todas'; S.foco = null; S.niveles = null; S.gamiPrev = null; S.escPrev = {}; S.progPrev = null; S.orden = 'dest';
  if (!S.previa && !S.demo) { cargarPixel(S.tienda.pixel_id); cargarGa4(S.tienda.ga4_id); etapa('visita'); }
  if (S.demo && S.tienda.modalidad === 'hibrido') { try { const lista = await api.listaMayoristaDemo(slug); S.may = new Map(lista.map(r => [r.producto_id, r])); } catch (e) { } }
  document.title = S.tienda.nombre;
  // v2.30: …/t/tienda?presupuesto=… abre el presupuesto que te mandaron (sin costos; se puede aceptar y bajar en PDF)
  S.presu = null; S.presuTok = null;
  try { const pt = new URLSearchParams(location.search).get('presupuesto'); if (pt && /^[a-f0-9]{32,80}$/.test(pt) && !S.previa) { S.presuTok = pt; S.vista = 'presu'; try { S.presu = await api.verPresupuesto(pt); } catch (e) { S.presu = null; } } } catch (e) { }
  pintar();
  cargarEntregas(slug);
  if (S.previa) { if (S.prevMsg) aplicarPrevia(S.prevMsg); try { window.parent.postMessage({ t: 'eskalapp-previa-lista' }, location.origin); } catch (e) { } }
}
/* ---------- vista previa dentro del panel ---------- */
const FOCO = { anuncios: '.st-anuncio', banners: '.hx, .st-heros', hero: '.hx', catban: '#cats', destacados: 'section.vt', rubros: '#rubros', vitrinas: 'section.vt', catfoto: '#cats', categorias: '#cats', efectos: '#pgrid', productos: '#pgrid',
  beneficios: '.st-benef', comprar: '.st-howto', faq: '.st-faq', testimonios: '.st-testi', estilo: '#hdr', cierre: '#st-cierre', envios: '#store-banner' };
function irPrevia(v) {
  S.det = null; const pd = $('#pdet-root'); if (pd) pd.innerHTML = '';
  const disp = S.prods.filter(p => !p.agotado), muestra = disp.find(p => promoAplica(p)) || disp[0] || S.prods[0];
  if (v === 'inicio' || v === 'categoria') {
    S.vista = 'cat'; S.rubro = null; S.cat = 'Todas';
    if (v === 'categoria') { const c = [...new Set(disp.map(p => p.categoria))]; S.cat = c.includes(muestra && muestra.categoria) ? muestra.categoria : c[0] || 'Todas'; }
    pintar(); if (v === 'categoria') { const e = $('#search-row'); if (e) e.scrollIntoView(); } else window.scrollTo(0, 0); return;
  }
  if (v === 'producto') { S.vista = 'cat'; pintar(); if (muestra) { S.det = muestra.id; pintarDet(); } return; }
  if (!S.cart.length && muestra) S.cart.push({ id: muestra.id, vr: (muestra.variantes || [])[selVar(muestra)] || '', qty: promoAplica(muestra) ? Math.max(2, +muestra.promo.desde || 2) : 1 });
  S.vista = v === 'checkout' && S.cart.length ? 'co' : S.cart.length ? 'cart' : 'cat'; pintar(); window.scrollTo(0, 0);
}
function focoPrevia(k, otra) {
  if (k === 'popup') { S.popForzar = true; const r = $('#pop-root'); if (r) r.innerHTML = ''; pintarPopup(); return; }
  if (S.vista !== 'cat' || S.det) irPrevia('inicio');
  const el = document.querySelector(FOCO[k] || '#__nada'); if (!el) { if (!otra) setTimeout(() => focoPrevia(k, true), 450); return; }   // puede llegar justo antes que el cambio que la crea
  el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.remove('prev-foco'); void el.offsetWidth; el.classList.add('prev-foco');
  setTimeout(() => el.classList.remove('prev-foco'), 1900);
}
async function aplicarPrevia(m) {
  if (m.recargar) { try { const t = await api.tienda(S.slug); if (t) S.tienda = Object.assign(t, S.borrador || {}); S.prods = await api.productos(S.slug); S.cart = S.cart.filter(l => prod(l.id)); } catch (e) { } }
  if (m.tienda) { S.borrador = m.tienda; Object.assign(S.tienda, m.tienda); }
  if (m.ir) irPrevia(m.ir);
  else if (m.tienda || m.recargar) { pintar(); if (S.det) pintarDet(); }
  if (m.foco) setTimeout(() => focoPrevia(m.foco), 80);
}
if (PREVIA) window.addEventListener('message', e => {
  if (e.origin !== location.origin || e.source !== window.parent) return;
  const m = e.data; if (!m || m.t !== 'eskalapp-previa') return;
  if (!S.tienda) { S.prevMsg = Object.assign(S.prevMsg || {}, m); return; }   // todavía cargando: se aplica al terminar
  aplicarPrevia(m);
});

/* ---------- pantallas ---------- */
function pintar() {
  aplicarMoneda();
  const app = $('#root'), m = vista(), T = totales();
  const st = marca(), L = lookDe(S.tienda.diseno), c = L.compacto && S.vista === 'cat';
  const es = estiloDe(S.tienda.diseno);
  app.innerHTML = `<div id="app" data-m="${m}"${es ? ` data-estilo="${es}" data-fx="${presetDe(es).fx}"` : ''} class="${fxOn() ? 'fx' : ''}${L.compacto ? ' compacto' : ''}" style="${st}">
    <div id="hdr"${L.compacto ? ' class="hdr-c"' : ''}><div class="hdr-store" style="display:flex;gap:8px;align-items:center;font-weight:800;color:var(--t1);font-size:.95rem">${S.tienda.logo_url ? `<img src="${esc(S.tienda.logo_url)}" alt="" style="height:28px;border-radius:6px">` : ''}${L.compacto ? `<span class="hdr-nm">${esc(S.tienda.nombre)}${S.tienda.eslogan ? `<small>${esc(S.tienda.eslogan)}</small>` : ''}</span>` : esc(S.tienda.nombre)}</div>
      <div class="hdr-acc">${L.modo && !es ? temaBtn() : ''}${c && secOn(S.tienda.diseno, 'comprar') ? `<button type="button" class="hdr-pill" data-act="st-comprar">${ICO.book}<span>Cómo comprar</span></button>` : ''}${c ? `<button type="button" class="hdr-pill" data-act="st-pdf">${ICO.doc}<span>Lista PDF</span></button>` : ''}${usdTog()}<button id="cart-fab" data-act="st-ir" data-v="cart" aria-label="Carrito">${fabHtml(T)}</button></div></div>
    ${demoBarra()}${cierreHtml()}${anuncioHtml(S.tienda.diseno)}${usdNota()}<div id="content">${S.vista === 'cat' ? pantallaCat() : S.vista === 'presu' ? pantallaPresu() : S.vista === 'cart' ? pantallaCarrito() : S.vista === 'co' ? pantallaCheckout() : pantallaOk()}</div>${firmaGratis()}</div>`;
  if (S.vista === 'cat') { pintarGrid(); pintarBarra(); pintarFlybar(); pintarPopup(); iniciarCarrusel(app); iniciarHero(app); iniciarVitrina(); iniciarEntregas(); fxTienda(); }
}

// v2.33: plan Gratis: firma discreta al pie (en los planes pagos, sin marca).
const firmaGratis = () => S.tienda.plan_gratis ? `<p class="st-firma"><a href="${esc((MARCA.DOMINIO ? 'https://' + MARCA.DOMINIO : location.origin) + '/?ref=firma')}" target="_blank" rel="noopener">Creado gratis con ${esc(MARCA.NOMBRE)}</a></p>` : '';
const fabHtml = T => (lookDe(S.tienda.diseno).compacto ? `${ICO.cart}<span class="fab-tx">Mi pedido</span>` : ICO.cart) + (T.n ? `<span id="cart-n">${T.n}</span>` : '');

/* ---------- ofertas y combos (los precios ya vienen con el descuento desde la base) ---------- */
const DIAS_C = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
function hastaTxt(iso) {
  const d = new Date(iso); if (!iso || isNaN(d)) return ''; const h = new Date(), m = new Date(h.getFullYear(), h.getMonth(), h.getDate() + 1);
  const ig = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  return ig(d, h) ? 'termina hoy' : ig(d, m) ? 'termina mañana' : `hasta el ${DIAS_C[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`;
}
const ofPct = p => Math.round(Number(p.oferta_pct) || 0);
const comboTxt = p => Array.isArray(p.combo_items) && p.combo_items.length ? p.combo_items.map(c => `${+c.cant}× ${c.nombre}`).join(' · ') : '';
// precio tachado (lo que salía sin la oferta / comprando cada cosa por separado) y aclaraciones
const tachado = (p, ahora) => +p.precio_lista > +ahora ? ` <s class="was">${fmt(p.precio_lista)}</s>` : '';
function ofertaNota(p) {
  const o = ofPct(p), c = comboTxt(p);
  return `${o ? `<div class="of-nota">🏷️ Oferta -${o}% · ${esc(hastaTxt(p.oferta_hasta))}</div>` : ''}${promoAplica(p) ? `<div class="promo-chip">🎁 ${esc(promoTxt(p.promo))}</div>` : ''}${c ? `<div class="cb-inc">🧩 Incluye: ${esc(c)}</div>` : ''}`;
}
// recuadro de la ficha: "Comprá más, pagá menos"
function promoBox(p) {
  if (!promoAplica(p)) return '';
  const u = unidad(p, 1), pt = promoPartes(p.promo, u); if (!pt) return '';
  const q = qtyDe(p.id), d = promoDesc(p.promo, u, q), f = promoFalta(p.promo, q);
  return `<div class="promo-box"><div class="pb-h">🎁 Comprá más, pagá menos</div><div class="pb-r"><span class="pb-n">${pt[0]}</span><span class="pb-t">${esc(pt[1])}${pt[3] ? `<small>${esc(pt[3])}</small>` : ''}</span><b class="pb-v">${esc(pt[2])}</b></div>
    ${(p.variantes || []).length > 1 ? `<div class="pb-s">Podés combinar ${palP(p).w === 'talle' ? 'talles o colores' : palP(p).ws}: todos suman.</div>` : ''}${d > 0 ? `<div class="pb-ok">✓ Con lo que tenés en el carrito ahorrás ${fmt(d)}${f ? ` · sumá ${f} más y ahorrás todavía más` : ''}</div>` : q > 0 && f ? `<div class="pb-s">Tenés ${q} en el carrito: sumá ${f} más.</div>` : ''}</div>`;
}
/* ---------- combos con talles (v2.25): el cliente elige el talle de cada producto que trae ---------- */
const compsTalle = p => (Array.isArray(p.combo_items) ? p.combo_items : []).map(c => ({ c, q: c.id ? prod(c.id) : null })).filter(x => x.q && (x.q.variantes || []).length);
const pideTalles = p => !!p && compsTalle(p).length > 0;
const ctSel = p => (S.ct[p.id] = S.ct[p.id] || {});
function ctCompleto(p) { const s = ctSel(p); return compsTalle(p).every(({ c, q }) => { const a = s[q.id] || []; for (let k = 0; k < +c.cant; k++) if (a[k] == null) return false; return true; }); }
function ctDatos(p) {   // [{id, v, n}] y el texto "Zapa urbana 38, 40 · Sandalia 37" (igual que lo arma la base)
  const s = ctSel(p), out = [], txt = [];
  compsTalle(p).forEach(({ c, q }) => {
    const a = (s[q.id] || []).slice(0, +c.cant), n = new Map(); a.forEach(v => n.set(v, (n.get(v) || 0) + 1));
    const orden = [...n].sort((x, y) => q.variantes.indexOf(x[0]) - q.variantes.indexOf(y[0]));
    orden.forEach(([v, k]) => out.push({ id: q.id, v, n: k })); txt.push(q.nombre + ' ' + orden.map(([v, k]) => v + (k > 1 ? ' x' + k : '')).join(', '));
  });
  return { ct: out, vr: txt.join(' · ') };
}
function ctHtml(p) {
  const s = ctSel(p);
  return `<div class="flabel" style="margin-top:10px">Elegí ${losArt(talleSi(palabra(rubroT(), compsTalle(p).flatMap(x => x.q.variantes || []))))}</div><div class="ct-box">${compsTalle(p).map(({ c, q }) => Array.from({ length: +c.cant }, (_, k) => `<div class="ct-row"><span class="ct-n">${esc(q.nombre)}${+c.cant > 1 ? ` <small>(${k + 1} de ${+c.cant})</small>` : ''}</span><div class="vars">${q.variantes.map((v, i) => { const ag = varAgot(q, v), on_ = (s[q.id] || [])[k] === v; return `<button class="vchip${on_ ? ' on' : ''}${ag ? ' agot' : ''}" data-act="st-ct" data-id="${p.id}" data-c="${q.id}" data-k="${k}" data-i="${i}"${ag ? ` disabled aria-disabled="true" aria-label="${esc(v)} sin stock"` : ` aria-pressed="${on_}"`}>${esc(v)}</button>`; }).join('')}</div></div>`).join('')).join('')}</div>`;
}

/* ---------- visitas y "al carrito" por producto (para el panel del comercio) ----------
   Visita = abrió la ficha. Al carrito = lo agregó. Cada navegador cuenta 1 vez por producto y por día; se mandan juntas cada pocos segundos. */
const ACT = { v: new Set(), c: new Set(), t: null };
function marcarAct(tipo, id) {
  if (!id || !S.slug || S.previa || S.demo || esDueno()) return;
  const hoy = new Date().toLocaleDateString('sv'), k = 'act:' + S.slug;
  let m = store.get(k, null); if (!m || m.d !== hoy) m = { d: hoy, v: [], c: [] };
  if (m[tipo].includes(id)) return;
  m[tipo].push(id); if (m[tipo].length > 500) m[tipo] = m[tipo].slice(-500); store.set(k, m);
  ACT[tipo].add(id); clearTimeout(ACT.t); ACT.t = setTimeout(enviarAct, 4000);
}
function enviarAct() {
  clearTimeout(ACT.t); if (!ACT.v.size && !ACT.c.size) return;
  const v = [...ACT.v], c = [...ACT.c]; ACT.v.clear(); ACT.c.clear();
  api.actividad(S.slug, v, c).catch(() => { });
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') enviarAct(); });

/* ---------- efectos de movimiento (el comercio los prende o apaga en Tienda → Diseño) ---------- */
const fxOn = () => efectosOn(S.tienda.diseno) && !menosMovimiento();
// las tarjetas aparecen suaves la primera vez que entran en pantalla (no se repite al agregar al carrito)
let obsFx = null;
function revelar() {
  if (!fxOn() || typeof IntersectionObserver === 'undefined') return;
  S.vistos = S.vistos || new Set();
  if (!obsFx) obsFx = new IntersectionObserver(es => {
    es.filter(e => e.isIntersecting).forEach((e, i) => {
      const el = e.target; obsFx.unobserve(el); S.vistos.add(el.dataset.id);
      el.style.transitionDelay = Math.min(i, 5) * 60 + 'ms'; el.classList.remove('rv');
      setTimeout(() => { el.style.transitionDelay = ''; }, 900);
    });
  }, { rootMargin: '0px 0px -6% 0px' });
  obsFx.disconnect(); document.querySelectorAll('.pcard.rv').forEach(el => obsFx.observe(el));
}
// el carrito "salta" y un +1 sube desde el botón
function golpe(btn) {
  if (!fxOn()) return;
  ['#cart-fab', '#cartbar'].forEach(q => { const e = $(q); if (e) { e.classList.remove('bump'); void e.offsetWidth; e.classList.add('bump'); } });
  if (btn && btn.getBoundingClientRect) {
    const r = btn.getBoundingClientRect(), m = document.createElement('span');
    m.className = 'fx-mas'; m.textContent = '+1'; m.setAttribute('aria-hidden', 'true');
    m.style.left = Math.round(r.left + r.width / 2) + 'px'; m.style.top = Math.round(r.top) + 'px';
    ($('#app') || document.body).appendChild(m); setTimeout(() => m.remove(), 800);   // dentro de #app: toma el color de la tienda
  }
}

/* ---------- carrusel de productos ("vitrina"): arriba del catálogo, pasa solo y se desliza ---------- */
function vtCard(p) {
  const t = tramos(p), q = qtyDe(p.id), escalas = hayEsc(t) && S.tienda.escalas_activas;
  const precio = escalas ? `<b>${fmtN(t.top)}</b><small class="vt-pq">c/u llevando ${t.top.q} o más</small><small>Por unidad: ${fmt(t[1])}</small>`   // v2.43: grande el mejor precio
    : `<b>${fmt(t ? t[1] : p.precio_1)}${!t || vista() === 'min' || S.tienda.modalidad === 'mayorista' ? tachado(p, t ? t[1] : p.precio_1) : ''}</b>`;
  return `<article class="vt-card${q ? ' in-cart' : ''}" data-id="${p.id}"><div class="vt-img${p.imagen_url ? ' con-img' : ''}" data-act="st-ver" data-id="${p.id}" role="button" tabindex="0" aria-label="Ver ${esc(p.nombre)}"${p.imagen_url ? ` style="${cssImg(p.imagen_url)}"` : ''}>${p.imagen_url ? `<img src="${esc(p.imagen_url)}" alt="" loading="lazy">` : conPlaca(p) ? placaHtml(p) : `<span class="vt-em">${esc(p.emoji)}</span>`}${ofPct(p) ? `<span class="badge badge-of">-${ofPct(p)}%</span>` : ''}${comboTxt(p) ? '<span class="badge badge-cat badge-cb">🧩 Combo</span>' : ''}<span class="vt-q"${q ? '' : ' hidden'}>${q} u</span></div>
    <div class="vt-tx"><div class="vt-n" data-act="st-ver" data-id="${p.id}">${esc(p.nombre)}</div><div class="vt-p">${precio}</div><button class="vt-add" data-act="st-add" data-id="${p.id}" aria-label="Agregar ${esc(p.nombre)}">+ Agregar</button></div></article>`;
}
// v2.41 · sin carruseles cargados, el estilo de lujo suma uno de destacados (6 a 8 con foto, de distintas categorías)
function vitrinasStore() {
  const d = S.tienda.diseno, L = vitrinasCfg(d);
  if (L.length || (d && Array.isArray(d.vitrinas) && d.vitrinas.length) || !destacadosOn(d)) return L;
  return [{ titulo: '⭐ Destacados', modo: 'dest', ids: [], categoria: '', pos: 'arriba' }];
}
function vitrinasHtml(pos) {
  const L = vitrinasStore(); if (!L.length) return '';
  if (!S.vit) S.vit = L.map(cfg => (cfg.modo === 'dest' ? destacados(S.prods) : vitrinaProds(cfg, S.prods, Math.random, (S.vitSrv || {})[cfg.modo])).map(p => p.id));   // se eligen una vez por visita (no cambian al agregar)
  return L.map((cfg, i) => {
    if (cfg.pos !== pos) return '';
    const P_ = (S.vit[i] || []).map(prod).filter(p => p && !p.agotado); if (P_.length < 2) return '';
    return `<section class="vt" id="${i ? 'vitrina-' + i : 'vitrina'}" data-vi="${i}" aria-roledescription="carrusel" aria-label="${esc(cfg.titulo)}"><div class="vt-h"><h3>${tituloTx(cfg.titulo)}</h3><div class="vt-nav"><button class="vt-b" data-act="vt-mov" data-d="-1" aria-label="Ver anteriores">‹</button><button class="vt-b" data-act="vt-mov" data-d="1" aria-label="Ver siguientes">›</button></div></div><div class="vt-track">${P_.map(vtCard).join('')}</div></section>`;
  }).join('');
}
let vtTimers = [];
function iniciarVitrina() {
  vtTimers.forEach(clearInterval); vtTimers = [];
  document.querySelectorAll('section.vt').forEach((sec, k) => {
    const tr = sec.querySelector('.vt-track'); if (!tr) return;
    const paso = () => { const c = tr.querySelector('.vt-card'); return c ? c.getBoundingClientRect().width + 12 : 180; };
    sec._mover = d => {
      const max = tr.scrollWidth - tr.clientWidth - 4;
      if (d > 0 && tr.scrollLeft >= max) tr.scrollTo({ left: 0, behavior: 'smooth' });
      else if (d < 0 && tr.scrollLeft <= 4) tr.scrollTo({ left: max, behavior: 'smooth' });
      else tr.scrollBy({ left: d * paso(), behavior: 'smooth' });
    };
    if (!fxOn() || tr.scrollWidth <= tr.clientWidth + 4) return;     // sin efectos (o si entra todo): se mueve solo a mano
    let encima = false, tocado = 0, visible = true;
    sec.addEventListener('mouseenter', () => { encima = true; }); sec.addEventListener('mouseleave', () => { encima = false; });
    ['pointerdown', 'touchstart', 'focusin', 'wheel'].forEach(ev => sec.addEventListener(ev, () => { tocado = Date.now(); }, { passive: true }));
    if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver(es => { visible = es[0].isIntersecting; }).observe(sec);
    // cada carrusel pasa a su ritmo (desfasados, para que no se muevan todos juntos)
    const t = setInterval(() => {
      if (!tr.isConnected) { clearInterval(t); return; }
      if (encima || document.hidden || !visible || Date.now() - tocado < 8000) return;   // se frena si la persona lo está usando
      sec._mover(1);
    }, 3500 + k * 700);
    vtTimers.push(t);
  });
}
on('vt-mov', (d, b) => { const sec = b.closest('section.vt'); if (sec && sec._mover) sec._mover(+d.d); });

/* ---------- carrusel de entregas reales (capturas de WhatsApp · solo elitemayorista) ---------- */
const ENTREGAS_CFG = {
  slug: 'elitemayorista',
  bucket: 'product-images',
  carpeta: 'elitemayorista/testimonios',
  titulo: 'Pedidos entregados · Clientes reales',
  badge: 'A pedido · 4 días hábiles',
  // Plan B opcional: si preferís listar los archivos a mano en vez de habilitar el listado de la carpeta
  // en Supabase Storage, pegá acá los nombres exactos (ej: '01.jpg', '02.webp') o URLs completas https://...
  manuales: []
};
let entTimer = null;

function inyectarCssEntregas() {
  if (document.getElementById('entregas-css')) return;
  const st = document.createElement('style');
  st.id = 'entregas-css';
  st.textContent = `
.ent-sec{margin:10px 14px 14px;padding:14px;border-radius:var(--rs,10px);background:var(--bg2);border:1px solid var(--bd)}
.ent-h{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap}
.ent-hl{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.ent-h h3{margin:0;font-family:'Plus Jakarta Sans','Inter',system-ui,sans-serif;font-size:.9rem;font-weight:700;letter-spacing:-.01em;color:var(--t1);line-height:1.2;display:inline-flex;align-items:center;gap:6px}
.ent-pill{display:inline-flex;align-items:center;gap:4px;font-size:.7rem;font-weight:600;padding:3px 8px;border-radius:6px;background:color-mix(in srgb,var(--ac) 9%,var(--bg2));border:1px solid color-mix(in srgb,var(--ac) 24%,var(--bd));color:var(--ac);white-space:nowrap}
.ent-nav{display:flex;gap:6px;flex-shrink:0}
.ent-b{width:28px;height:28px;border-radius:8px;border:1px solid var(--bd);background:var(--bg2);color:var(--t1);font-size:1rem;line-height:1;cursor:pointer;display:grid;place-items:center;padding:0;transition:border-color .15s,color .15s}
.ent-b:hover{border-color:var(--ac);color:var(--ac)}
.ent-track{display:flex;gap:10px;overflow-x:auto;scroll-snap-type:x mandatory;scroll-behavior:smooth;-webkit-overflow-scrolling:touch;scrollbar-width:none;padding-bottom:2px}
.ent-track::-webkit-scrollbar{display:none}
.ent-card{position:relative;flex:0 0 148px;height:212px;border-radius:8px;overflow:hidden;border:1px solid var(--bd);background:var(--bg3);cursor:pointer;scroll-snap-align:start;padding:0;transition:border-color .15s ease,transform .18s ease}
.ent-card:hover{border-color:var(--bd2);transform:translateY(-1px)}
.ent-card img{width:100%;height:100%;object-fit:cover;object-position:top center;display:block}
.ent-tag{position:absolute;left:6px;bottom:6px;display:inline-flex;align-items:center;gap:3px;font-size:.66rem;font-weight:600;padding:3px 7px;border-radius:6px;background:rgba(20,20,18,.82);color:#fff;backdrop-filter:blur(4px);pointer-events:none}
.ent-lb-bg{position:fixed;inset:0;z-index:9999;background:rgba(16,16,14,.88);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px}
.ent-lb{position:relative;max-width:94vw;max-height:90vh;display:flex;flex-direction:column;align-items:center;gap:10px}
.ent-lb img{max-width:92vw;max-height:78vh;border-radius:10px;object-fit:contain;box-shadow:0 16px 48px rgba(0,0,0,.45);background:#141412}
.ent-lb-bar{display:flex;align-items:center;gap:12px;color:#fff;font-size:.82rem;font-weight:600;font-variant-numeric:tabular-nums}
.ent-lb-btn{width:38px;height:38px;border-radius:8px;border:1px solid rgba(255,255,255,.24);background:rgba(20,20,18,.78);color:#fff;font-size:1.2rem;cursor:pointer;display:grid;place-items:center;padding:0}
.ent-lb-btn:hover{background:rgba(255,255,255,.16)}
.ent-lb-x{position:fixed;top:14px;right:14px;width:40px;height:40px;border-radius:8px;border:1px solid rgba(255,255,255,.24);background:rgba(20,20,18,.84);color:#fff;font-size:1.3rem;cursor:pointer;display:grid;place-items:center;padding:0}
@media(min-width:640px){.ent-card{flex:0 0 176px;height:248px}.ent-sec{padding:16px}}
`;
  document.head.appendChild(st);
}

function urlEntregaDe(item) {
  const s = String(item || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  const path = s.includes('/') ? s : (ENTREGAS_CFG.carpeta + '/' + s);
  try { return sb.storage.from(ENTREGAS_CFG.bucket).getPublicUrl(path).data.publicUrl; } catch (e) { return ''; }
}

async function cargarEntregas(slug) {
  S.entregas = []; S.entregaVer = null;
  if (slug !== ENTREGAS_CFG.slug) return;
  let urls = [];
  try {
    if (sb && sb.storage) {
      const { data, error } = await sb.storage.from(ENTREGAS_CFG.bucket).list(ENTREGAS_CFG.carpeta, {
        limit: 30,
        sortBy: { column: 'name', order: 'asc' }
      });
      if (!error && Array.isArray(data)) {
        urls = data
          .filter(f => f && f.name && !f.name.startsWith('.') && /\.(jpe?g|png|webp|avif)$/i.test(f.name))
          .map(f => urlEntregaDe(f.name))
          .filter(Boolean);
      }
    }
  } catch (e) { }
  if (!urls.length && Array.isArray(ENTREGAS_CFG.manuales) && ENTREGAS_CFG.manuales.length) {
    urls = ENTREGAS_CFG.manuales.map(urlEntregaDe).filter(Boolean);
  }
  if (S.slug !== slug || !urls.length) return;
  S.entregas = urls;
  const slot = $('#entregas-slot');
  if (slot && S.vista === 'cat') {
    inyectarCssEntregas();
    slot.innerHTML = entregasInnerHtml();
    iniciarEntregas();
  }
}

function entregasInnerHtml() {
  if (S.slug !== ENTREGAS_CFG.slug || !Array.isArray(S.entregas) || !S.entregas.length) return '';
  inyectarCssEntregas();
  return `<section class="ent-sec" id="entregas-sec" aria-roledescription="carrusel" aria-label="${esc(ENTREGAS_CFG.titulo)}">
    <div class="ent-h">
      <div class="ent-hl"><h3>${ICO.msg}<span>${esc(ENTREGAS_CFG.titulo)}</span></h3><span class="ent-pill">${ICO.check}<span>${esc(ENTREGAS_CFG.badge)}</span></span></div>
      <div class="ent-nav"><button type="button" class="ent-b" data-act="ent-mov" data-d="-1" aria-label="Ver entregas anteriores">‹</button><button type="button" class="ent-b" data-act="ent-mov" data-d="1" aria-label="Ver siguientes entregas">›</button></div>
    </div>
    <div class="ent-track">${S.entregas.map((u, i) => `<button type="button" class="ent-card" data-act="ent-ver" data-i="${i}" aria-label="Ampliar entrega ${i + 1} de ${S.entregas.length}"><img src="${esc(u)}" alt="Pedido entregado a cliente ${i + 1}" loading="lazy" decoding="async"><span class="ent-tag">${ICO.check}<span>Entregado</span></span></button>`).join('')}</div>
  </section>`;
}

const entregasSlotHtml = () => S.slug === ENTREGAS_CFG.slug ? `<div id="entregas-slot">${entregasInnerHtml()}</div>` : '';

function iniciarEntregas() {
  if (entTimer) { clearInterval(entTimer); entTimer = null; }
  const sec = $('#entregas-sec'); if (!sec) return;
  const tr = sec.querySelector('.ent-track'); if (!tr) return;
  const paso = () => { const c = tr.querySelector('.ent-card'); return c ? c.getBoundingClientRect().width + 10 : 160; };
  sec._mover = d => {
    const max = tr.scrollWidth - tr.clientWidth - 4;
    if (max <= 0) return;
    if (d > 0 && tr.scrollLeft >= max) tr.scrollTo({ left: 0, behavior: 'smooth' });
    else if (d < 0 && tr.scrollLeft <= 4) tr.scrollTo({ left: max, behavior: 'smooth' });
    else tr.scrollBy({ left: d * paso(), behavior: 'smooth' });
  };
  if (menosMovimiento()) return;
  let encima = false, tocado = 0, visible = true;
  sec.addEventListener('mouseenter', () => { encima = true; });
  sec.addEventListener('mouseleave', () => { encima = false; });
  ['pointerdown', 'touchstart', 'focusin', 'wheel'].forEach(ev => sec.addEventListener(ev, () => { tocado = Date.now(); }, { passive: true }));
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver(es => { visible = es[0].isIntersecting; }).observe(sec);
  entTimer = setInterval(() => {
    if (!tr.isConnected) { clearInterval(entTimer); entTimer = null; return; }
    if (encima || document.hidden || !visible || S.entregaVer !== null || Date.now() - tocado < 6000) return;
    if (tr.scrollWidth <= tr.clientWidth + 4) return;
    sec._mover(1);
  }, 2800);
}

function pintarEntregaLb() {
  const r = $('#entregas-lb-root'); if (!r) return;
  const i = S.entregaVer, L = S.entregas || [];
  if (i === null || !L[i]) { r.innerHTML = ''; return; }
  r.innerHTML = `<div class="ent-lb-bg" data-act="ent-lb-bg" role="dialog" aria-modal="true" aria-label="Captura de pedido entregado">
    <button type="button" class="ent-lb-x" data-act="ent-lb-x" aria-label="Cerrar">×</button>
    <div class="ent-lb">
      <img src="${esc(L[i])}" alt="Pedido entregado ${i + 1} de ${L.length}">
      <div class="ent-lb-bar">
        ${L.length > 1 ? '<button type="button" class="ent-lb-btn" data-act="ent-lb-nav" data-d="-1" aria-label="Anterior">‹</button>' : ''}
        <span>${i + 1} / ${L.length} · ✓ Pedido entregado</span>
        ${L.length > 1 ? '<button type="button" class="ent-lb-btn" data-act="ent-lb-nav" data-d="1" aria-label="Siguiente">›</button>' : ''}
      </div>
    </div>
  </div>`;
}

on('ent-mov', (d, b) => { const sec = b.closest('#entregas-sec'); if (sec && sec._mover) sec._mover(+d.d); });
on('ent-ver', d => { const i = +d.i; if (S.entregas && S.entregas[i]) { S.entregaVer = i; pintarEntregaLb(); } });
on('ent-lb-x', () => { S.entregaVer = null; pintarEntregaLb(); });
on('ent-lb-bg', (d, b, e) => { if (e.target === b) { S.entregaVer = null; pintarEntregaLb(); } });
on('ent-lb-nav', d => {
  const L = S.entregas || []; if (S.entregaVer === null || !L.length) return;
  S.entregaVer = (S.entregaVer + (+d.d) + L.length) % L.length;
  pintarEntregaLb();
});
document.addEventListener('keydown', e => {
  if (S.entregaVer === null) return;
  if (e.key === 'Escape') { S.entregaVer = null; pintarEntregaLb(); }
  else if (e.key === 'ArrowRight' && S.entregas.length > 1) { S.entregaVer = (S.entregaVer + 1) % S.entregas.length; pintarEntregaLb(); }
  else if (e.key === 'ArrowLeft' && S.entregas.length > 1) { S.entregaVer = (S.entregaVer - 1 + S.entregas.length) % S.entregas.length; pintarEntregaLb(); }
});

function pintarPopup() {
  const d = S.tienda.diseno, k = 'pop:' + S.slug, f = firmaPopup(d), r = $('#pop-root');
  if (!r || !f) return;
  if (S.previa ? !S.popForzar : (S.popVisto || store.get(k, '') === f)) return;   // en la vista previa, solo cuando se edita la ventana
  const h = popupHtml(d); if (!h) return;
  r.innerHTML = h; S.popVisto = true; S.popForzar = false; if (!S.previa) store.set(k, f);
}
on('st-pop-cerrar', () => { const r = $('#pop-root'); if (r) r.innerHTML = ''; });
on('st-pop-bg', (d, b, e) => { if (e.target === b) { const r = $('#pop-root'); if (r) r.innerHTML = ''; } });
on('st-pop-copiar', d => copiar(d.v));
on('st-pop-usar', d => { S.cuponPend = String(d.v || '').toUpperCase(); S.cupon = null; const r = $('#pop-root'); if (r) r.innerHTML = ''; toast(`🎟️ Cupón ${S.cuponPend} listo: se aplica al confirmar tu pedido`); });
const cerrarComprar = () => { const r = $('#pop-root'); if (r) r.innerHTML = ''; };
on('st-comprar', () => { const r = $('#pop-root'); if (r) { r.innerHTML = comprarModalHtml(S.tienda.diseno, S.tienda); const b = r.querySelector('[data-act=st-comprar-cerrar]'); if (b) b.focus(); } });
on('st-comprar-cerrar', cerrarComprar);
on('st-comprar-bg', (d, b, e) => { if (e.target === b) cerrarComprar(); });
// botón de un banner de portada: a un rubro, a una categoría, a todo el catálogo o (sin destino) baja a los productos
on('st-hero', d => {
  const ir = String(d.ir || ''), rb = rubrosCfg(S.tienda.diseno, S.prods);
  if (ir.startsWith('r:') && rb && rb.lista.some(r => r.id === ir.slice(2))) return entrarRubro(ir.slice(2));
  if (ir === 'todo' && rb) return entrarRubro('*');
  if (ir.startsWith('c:') && S.prods.some(p => p.categoria === ir.slice(2))) {
    const c = ir.slice(2), r = rb && rb.lista.find(x => x.cats.includes(c));
    if (rb) return entrarRubro(r ? r.id : '*', c);
    S.cat = c; S.limite = 60; pintarGrid();
  }
  const e = $('#search-row'); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
// banners de rubro: entrar a uno (o a todo el catálogo con "*") y volver a la portada
function aRubros() {
  const e = $('#rubros'); if (!e) return;
  const tope = [...document.querySelectorAll('#hdr, #search-row')].filter(x => getComputedStyle(x).position === 'sticky').reduce((a, x) => a + x.offsetHeight, 0) + 6;
  window.scrollTo({ top: Math.max(0, e.getBoundingClientRect().top + window.scrollY - tope), behavior: menosMovimiento() ? 'auto' : 'smooth' });
}
function entrarRubro(id, cat) {
  const venia = S.rubro; S.rubro = id; S.cat = cat || 'Todas'; S.limite = 60;
  try { if (venia === null) history.pushState({ rb: id }, ''); else history.replaceState({ rb: id }, ''); } catch (e) { }   // el "atrás" del celular vuelve a la portada
  pintarGrid(); aRubros();
}
function volverRubros() { S.rubro = null; S.cat = 'Todas'; S.limite = 60; pintarGrid(); aRubros(); }
on('st-rubro', d => {
  if (d.r) return entrarRubro(d.r);
  if (history.state && history.state.rb) { try { history.back(); return; } catch (e) { } }
  volverRubros();
});
window.addEventListener('popstate', () => { if (S.tienda && S.vista === 'cat' && S.rubro !== null && $('#rubros')) volverRubros(); });
function banner() {
  const aviso = S.avisoPago ? `<div class="ok-box" role="status" style="margin:12px 16px">${esc(S.avisoPago)}</div>` : '';
  const t = S.tienda, m = vista();
  let chips = m === 'min' ? `<span class="chip">${minimoPastilla()}</span>`
    : `<span class="chip">${ICO.box}<span>${t.escalas_activas ? 'Precios por volumen' + qsTienda() + (grupoModo() === 'categoria' ? ' · sumando la misma categoría' : grupoModo() === 'carrito' ? ' · sumando todo el carrito' : '') : 'Lista mayorista'}${minimoChip() ? ' · ' + minimoChip() : ''}</span></span>`;
  if (t.modalidad === 'hibrido') chips += S.may ? `<button class="chip" data-act="may-salir">${ICO.check}<span>Lista mayorista activa · Salir</span></button>` : `<button class="chip" data-act="may-abrir">${ICO.briefcase}<span>Acceso Mayorista</span></button>`;
  const caja = S.pedirCodigo && !S.may ? `<form data-submit="may-codigo" id="gremio-box"><input class="fi" name="codigo" placeholder="Código de revendedor" autocomplete="off" aria-label="Código de revendedor" required><button class="btn btn-p btn-sm" type="submit">Activar</button></form><div class="ferr" id="may-err" hidden></div>` : '';
  if (t.modo_stock === 'encargo') chips += `<span class="chip">${ICO.box}<span>Por encargo · llega en ${+t.demora_encargo || 7} días</span></span>`;
  if (m === 'min' && t.desc_monto && t.desc_monto.escalones) chips += `<span class="chip">${ICO.tag}<span>${esc(montoTxt(t.desc_monto).replace(/^s/, 'S'))}</span></span>`;
  if (S.cuponPend) chips += `<span class="chip">${ICO.tag}<span>Cupón ${esc(S.cuponPend)}: se aplica al confirmar</span></span>`;
  if (+t.envio_gratis_desde > 0 && envios().some(e => e.tipo !== 'retiro')) chips += `<span class="chip">${ICO.truck}<span>Envío gratis desde ${fmt(t.envio_gratis_desde)}</span></span>`;
  chips += `<button class="chip" data-act="st-pdf">${ICO.doc}<span>Lista de precios (PDF)</span></button>`;
  // encabezado compacto: el nombre va arriba y "Cómo comprar" y el PDF quedan como botones chicos
  if (lookDe(t.diseno).compacto) return aviso + heroSec() + `<div id="store-banner" class="sb-c"><div class="banner-row">${chips.replace(/<button class="chip" data-act="st-pdf">[\s\S]*?<\/button>/, '')}</div>${caja}</div>` + beneficiosHtml(t.diseno);
  const hx = heroSec(), conNombre = /class="hx-s hx-(top|conf)/.test(hx);   // v2.41: si el hero ya muestra el nombre, no se repite abajo
  return aviso + hx + `<div id="store-banner"${conNombre ? ' class="sb-hx"' : ''}>${conNombre ? '' : `<div class="banner-name">${esc(t.nombre)}</div><div class="banner-sub">${esc(t.eslogan || '')}</div>`}<div class="banner-row">${chips}</div>${caja}</div>` + beneficiosHtml(t.diseno) + comprarCardHtml(t.diseno);
}
/* ---------- v2.41 · placa tipográfica (producto sin foto), hero interactivo y banners de categoría ---------- */
// sin foto: con estilo de lujo (o si el producto tiene el 📦 de siempre) va una placa con la marca o categoría y el nombre
const conPlaca = p => !p.imagen_url && (!!estiloDe(S.tienda.diseno) || !p.emoji || p.emoji === '📦');
const placaHtml = (p, chica) => `<div class="pplaca${chica ? ' chica' : ''}" aria-hidden="true">${chica ? `<b>${esc(String(p.nombre || '?').trim().charAt(0).toUpperCase())}</b>` : `<small>${esc(p.marca || p.categoria || S.tienda.nombre)}</small><b>${esc(String(p.nombre || '').slice(0, 48))}</b>`}</div>`;
function precioCorto(p) {
  const t = tramos(p), b = t ? t[1] : +p.precio_1, may = hayEsc(t) && S.tienda.escalas_activas && vista() === 'may';
  if (may) return `${fmtN(t.top)} <small>c/u llevando ${t.top.q}+ · por unidad ${fmt(b)}</small>`;   // v2.43: grande el mejor precio
  return `${fmt(b)}${!t || vista() === 'min' || S.tienda.modalidad === 'mayorista' ? tachado(p, b) : ''}`;
}
// " x1 · x3 · x6 · x12" si todos los productos usan las mismas cantidades (si no, nada: cada uno muestra las suyas)
function qsTienda() {
  const f = new Set(); for (const p of S.prods || []) { const t = tramos(p); if (t && !t.unico) f.add(t.L.map(n => n.q).join(' · x')); if (f.size > 1) return ''; }
  return f.size === 1 ? ' x' + [...f][0] : '';
}
// "+": suma directo; si hay que elegir talle, color o tamaño, abre la ficha
const masAct = p => (p.variantes || []).length > 1 ? 'st-ver' : 'st-add';
// v2.42.1: el titular entra palabra por palabra y cada parte de la diapositiva a su turno (--k)
// el texto del título va aparte del emoji del principio (el brillo dorado se aplica solo a las letras)
const tituloTx = t => { const m = /^((?:\p{Extended_Pictographic}|\uFE0F|\u200D)+\s*)/u.exec(String(t || '')), e = m ? m[1] : ''; return `${esc(e)}<span class="tx">${esc(String(t || '').slice(e.length))}</span>`; };
const palabras = t => esc(t).split(/\s+/).filter(Boolean).map((w, i) => `<span class="w" style="--k:${i}">${w}</span>`).join(' ');
const relojHtml = ms => relojTxt(ms).split(' · ').map(x => `<b>${x}</b>`).join(' · ');
function heroSec() {
  const d = S.tienda.diseno, h = heroCfg(d); if (!h) return heroHtml(d);
  const tit = h.titulo || S.tienda.nombre, sub = h.texto || S.tienda.eslogan || '', L = [];
  bannersLista(d).forEach(b => L.push(['ban', `<div class="hx-s hx-ban${b.imagen ? ' con-img' : ''}${d.destello === true ? ' hx-brillo' : ''}">${b.imagen ? `<img class="hx-foto" src="${esc(b.imagen)}" alt="" loading="lazy">` : ''}<div class="hx-btx">${b.titulo ? `<h2>${palabras(b.titulo)}</h2>` : ''}${b.texto ? `<p style="--k:2">${esc(b.texto)}</p>` : ''}${b.boton ? `<button class="btn btn-p btn-sm" style="--k:3" data-act="st-hero" data-ir="${esc(b.ir || '')}">${esc(b.boton)}</button>` : ''}</div></div>`]));
  if (h.top3) {
    const T = top3(S.prods, (S.vitSrv || {}).vendidos), real = T.length && ((S.vitSrv || {}).vendidos || []).includes(T[0].id);
    if (T.length) L.push(['top', `<div class="hx-s hx-top"><div class="hx-cab"><small>${real ? '🔥 Lo más pedido' : '✨ Para empezar'}</small><h2>${palabras(tit)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>
      <ol class="hx-rows">${T.map((p, k) => `<li class="hx-row" style="--k:${k}"><button type="button" class="hx-th" data-act="st-ver" data-id="${p.id}" aria-label="Ver ${esc(p.nombre)}">${p.imagen_url ? `<img src="${esc(p.imagen_url)}" alt="" loading="lazy">` : placaHtml(p, true)}</button><span class="hx-rt" data-act="st-ver" data-id="${p.id}"><b>${esc(p.nombre)}</b><span>${precioCorto(p)}</span></span><button type="button" class="hx-mas" data-act="${masAct(p)}" data-id="${p.id}" aria-label="Agregar ${esc(p.nombre)}">+</button></li>`).join('')}</ol></div>`]);
  }
  if (h.estrella) {
    const p = estrella(S.prods, h);
    if (p) { const fin = cuentaHasta(p), o = ofPct(p);
      L.push(['star', `<div class="hx-s hx-star${p.imagen_url ? ' con-img' : ''}"${p.imagen_url ? ` style="${cssImg(p.imagen_url)}"` : ''}><span class="hx-badge">${o ? `🏷️ Oferta -${o}%` : '⭐ Producto estrella'}</span>${fin ? `<div class="hx-cdw" role="timer" aria-label="La oferta termina pronto"><small>Termina en</small><span class="hx-cd" data-hasta="${fin}">${relojHtml(fin - Date.now())}</span><small class="hx-cdl">días · hs · min · seg</small></div>` : ''}
        <div class="hx-sfoto" data-act="st-ver" data-id="${p.id}">${p.imagen_url ? `<img class="hx-foto" src="${esc(p.imagen_url)}" alt="${esc(p.nombre)}" loading="lazy">` : placaHtml(p)}</div>
        <div class="hx-glass"><b>${esc(p.nombre)}</b><div class="hx-pr">${precioCorto(p)}</div><button type="button" class="btn btn-p hx-cta" data-act="${masAct(p)}" data-id="${p.id}">${masAct(p) === 'st-ver' ? 'Elegir y agregar' : '+ Agregar al pedido'}</button></div></div>`]); }
  }
  if (h.confianza) {
    const B = secOn(d, 'beneficios') ? (d.beneficios || []).filter(x => x && x.texto).slice(0, 3) : [], R = secOn(d, 'testimonios') ? (d.testimonios || []).filter(x => x && x.texto).slice(0, 3) : [];
    if (B.length || R.length) L.push(['conf', `<div class="hx-s hx-conf"><div class="hx-cab"><small>Comprá con confianza</small><h2>${palabras(S.tienda.nombre)}</h2></div>${B.length ? `<ul class="hx-ben">${B.map((x, k) => `<li style="--k:${k}"><span aria-hidden="true">${esc(x.icono || '✓')}</span>${esc(x.texto)}</li>`).join('')}</ul>` : ''}${R.length ? `<div class="hx-rev">${R.map((x, k) => `<figure style="--k:${k}"><blockquote>“${esc(x.texto)}”</blockquote><figcaption>${esc(x.nombre || 'Cliente')}${x.lugar ? ' · ' + esc(x.lugar) : ''}</figcaption></figure>`).join('')}</div>` : ''}</div>`]);
  }
  if (!L.length) return '';
  const n = L.length;
  return `<section class="hx" aria-roledescription="carrusel" aria-label="Lo destacado de ${esc(S.tienda.nombre)}"><div class="hx-track">${L.map(([k, x], i) => x.replace('<div class="hx-s', `<div role="group" aria-roledescription="diapositiva" aria-label="${i + 1} de ${n}" data-k="${k}" class="hx-s`)).join('')}</div>
    ${n > 1 ? `<div class="hx-nav"><button type="button" class="hx-b" data-act="hx-mov" data-d="-1" aria-label="Anterior">‹</button><button type="button" class="hx-b" data-act="hx-mov" data-d="1" aria-label="Siguiente">›</button></div><div class="hx-prog" aria-hidden="true"><i style="width:${100 / n}%"></i></div>` : ''}</section>`;
}
let hxT = null, hxR = null;
function iniciarHero(root) {
  clearInterval(hxT); clearInterval(hxR);
  const sec = root && root.querySelector('.hx'); if (!sec) return;
  const tr = sec.querySelector('.hx-track'), n = tr.children.length, bar = sec.querySelector('.hx-prog i');
  const act = () => Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth)), slides = [...tr.children];
  let pend = false;
  const pintarHx = () => {
    pend = false; const i = act(), W = tr.clientWidth, L = tr.scrollLeft;
    if (bar) bar.style.width = ((i + 1) / n * 100) + '%';
    // la que llega entra con su animación apenas se asoma un tercio; la que se va la conserva hasta salir del todo (sin parpadeos)
    const f = L / Math.max(1, W); slides.forEach((s, k) => { const vis = 1 - Math.abs(k - f); if (vis >= 0.3) s.classList.add('on'); else if (vis <= 0.02) s.classList.remove('on'); });
    slides.forEach((s, k) => s.style.setProperty('--sx', (k * W - L).toFixed(1)));             // paralaje: la foto va más lenta que el texto
  };
  tr.addEventListener('scroll', () => { if (!pend) { pend = true; requestAnimationFrame(pintarHx); } }, { passive: true });
  pintarHx();
  sec._ir = d => tr.scrollTo({ left: ((act() + d + n) % n) * tr.clientWidth, behavior: menosMovimiento() ? 'auto' : 'smooth' });
  const cds = [...sec.querySelectorAll('.hx-cd')];
  if (cds.length) { const tick = () => { if (!sec.isConnected) { clearInterval(hxR); return; } cds.forEach(c => { const v = relojTxt(+c.dataset.hasta - Date.now()).split(' · '), B = c.querySelectorAll('b'); v.forEach((x, k) => { const b = B[k]; if (b && b.textContent !== x) { b.textContent = x; b.classList.remove('tk'); void b.offsetWidth; b.classList.add('tk'); } }); }); }; hxR = setInterval(tick, 1000); }
  // pasa solo únicamente en la compu (con mouse) y con efectos; en el celular, nunca: se desliza con el dedo
  let fina = false; try { fina = matchMedia('(hover:hover) and (pointer:fine)').matches; } catch (e) { }
  if (n < 2 || !fina || !fxOn()) return;
  let encima = false, tocado = 0;
  sec.addEventListener('mouseenter', () => { encima = true; }); sec.addEventListener('mouseleave', () => { encima = false; });
  ['pointerdown', 'focusin', 'wheel'].forEach(ev => sec.addEventListener(ev, () => { tocado = Date.now(); }, { passive: true }));
  hxT = setInterval(() => { if (!tr.isConnected) { clearInterval(hxT); return; } if (encima || document.hidden || Date.now() - tocado < 12000) return; sec._ir(1); }, 6500);
}
on('hx-mov', (d, b) => { const s = b.closest('.hx'); if (s && s._ir) s._ir(+d.d); });
function catBanHtml(plan, cb) {
  const m = plan.tipo === 'marca', sel = m ? S.marcaF : S.cat, act = m ? 'st-marca' : 'st-cat';
  const nom = v => (cb.nombres && cb.nombres[v]) || v;   // v2.42.1: el comercio le pone el título que quiera a cada banner
  const ban = ([v, n], k) => { const img = fotoBanner(plan.tipo, v, S.prods, cb.imgs), on_ = sel === v;
    return `<button type="button" class="cb-ban${on_ ? ' on' : ''}${img ? ' con-img' : ''}" style="--k:${k}" data-act="${act}" data-c="${esc(v)}" aria-pressed="${on_}">${img ? `<img src="${esc(img)}" alt="" loading="lazy" draggable="false">` : `<span class="cb-placa" aria-hidden="true">${esc(nom(v))}</span>`}<span class="cb-gl"><b>${esc(nom(v))}</b><small>${n} ${n === 1 ? 'producto' : 'productos'}</small></span></button>`; };
  const todos = sel === 'Todas' || !sel;
  return `<div class="cb-h"><h3>${tituloTx(cb.titulo || (m ? 'Comprá por marca' : 'Comprá por categoría'))}</h3>${todos ? '' : `<button type="button" class="linkb" data-act="${act}" data-c="Todas">Ver todo</button>`}</div><div class="cb-track n${Math.min(plan.banners.length, 6)}">${plan.banners.map(ban).join('')}</div>${plan.pills.length ? `<div class="cb-pills" role="group" aria-label="Más categorías"><button type="button" class="pill ${todos ? 'on' : ''}" data-act="st-cat" data-c="Todas">✨ Todo · ${S.prods.length}</button>${plan.pills.map(([c, k]) => `<button type="button" class="pill ${S.cat === c ? 'on' : ''}" data-act="st-cat" data-c="${esc(c)}">${esc(nom(c))} · ${k}</button>`).join('')}</div>` : ''}`;
}
const ORDEN = [['dest', 'Destacados'], ['menor', 'Menor precio'], ['mayor', 'Mayor precio'], ['az', 'A – Z']];
function pantallaCat() {
  const c = lookDe(S.tienda.diseno).compacto, n = totales().n;
  return `${avisosCompra()}${banner()}${entregasSlotHtml()}${vitrinasHtml('arriba')}<div id="sr-sent" aria-hidden="true"></div><div id="search-row"${c ? ' class="sr-c"' : ''}><div class="srch-wrap"><span class="srch-ico">${ICO.search}</span><input class="fi" id="srch" data-input="st-q" placeholder="Buscar producto…" value="${esc(S.q)}" aria-label="Buscar producto"></div>${c ? `<button type="button" class="sr-cart" data-act="st-ir" data-v="cart" aria-label="Mi pedido">${ICO.cart}<span id="sr-n">${n || ''}</span></button>` : ''}</div>
    ${c ? `<div class="catalog-meta" id="cmeta"><span id="cm-n"></span><label class="cm-ord">Ordenar <select class="fi" data-change="st-orden" aria-label="Ordenar productos">${ORDEN.map(([k, t]) => `<option value="${k}" ${S.orden === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>` : ''}
    <div id="rubros"></div><div id="cats"></div><div id="vmodo"></div><div id="pgrid"></div><div id="mas"></div>${vitrinasHtml('abajo')}${testimoniosHtml(S.tienda.diseno)}${faqHtml(S.tienda.diseno)}<div id="pdet-root"></div><div id="pop-root"></div><div id="entregas-lb-root"></div><div class="cart-fixed"><div id="flybar" hidden></div><div id="cartbar" hidden></div></div><div class="cart-esp"></div>`;
}
on('st-orden', (d, el) => { S.orden = ORDEN.some(o => o[0] === el.value) ? el.value : 'dest'; S.limite = 60; pintarGrid(); });
// encabezado compacto: la fila del buscador se esconde al bajar y vuelve apenas se sube
let ultY = 0;
window.addEventListener('scroll', () => {
  const sr = document.querySelector('#search-row.sr-c'); if (!sr) return;
  // v2.42.1: se esconde solo si ya quedó pegada arriba (si todavía está en su lugar, al subirse tapaba las fichas de arriba)
  const y = window.scrollY, abajo = y > ultY + 6, arriba = y < ultY - 4, sn = $('#sr-sent'), pegada = !!sn && sn.getBoundingClientRect().top < -2;
  if (!pegada) sr.classList.remove('oculta');
  else if (abajo && document.activeElement !== $('#srch')) sr.classList.add('oculta'); else if (arriba) sr.classList.remove('oculta');
  if (abajo || arriba) ultY = y;
}, { passive: true });
function pintarGrid() {
  const d = S.tienda.diseno, L = lookDe(d), q = S.q.toLowerCase().trim();
  // banners de rubro: portada ("Seleccioná la categoría"), adentro de un rubro o "todo el catálogo"
  const rb = rubrosCfg(d, S.prods);
  if (!rb) S.rubro = null; else if (S.rubro && S.rubro !== '*' && !rb.lista.some(r => r.id === S.rubro)) S.rubro = null;
  const rAct = rb && S.rubro && S.rubro !== '*' ? rb.lista.find(r => r.id === S.rubro) : null;
  const portada = !!rb && S.rubro === null && !q;
  const rbe = $('#rubros');
  if (rbe) rbe.innerHTML = !rb ? '' : portada ? rubrosHtml(rb, S.prods, S.prods.length) : S.rubro !== null ? rubroCabHtml(rAct, S.prods, S.cat) : '';
  const cats = ['Todas', ...new Set(S.prods.map(p => p.categoria))];
  const cf = catFotoCfg(d), ce = $('#cats'), trk = ce.querySelector('.ct-track, .cb-track'), xs = trk ? trk.scrollLeft : 0;
  const cb = !rb && catbanCfg(d), plan = cb ? planBanners(S.prods) : null;
  if (!plan || plan.tipo !== 'marca') S.marcaF = 'Todas';
  ce.hidden = !secOn(d, 'categorias') || (!!rb && S.rubro !== '*'); ce.classList.toggle('ct', !!cf && !plan); ce.classList.toggle('cbw', !!plan);
  ce.innerHTML = rb && S.rubro !== '*' ? '' : plan ? catBanHtml(plan, cb) : cf && cats.length > 2 ? catTilesHtml(cf, cats.slice(1), S.prods, S.cat)
    : cats.map(c => `<button class="pill ${c === S.cat ? 'on' : ''}" data-act="st-cat" data-c="${esc(c)}">${esc(c)}</button>`).join('');
  if (xs) { const tr = ce.querySelector('.ct-track, .cb-track'); if (tr) tr.scrollLeft = xs; }   // no vuelve al principio al elegir una
  const g = $('#pgrid'), cm = $('#cmeta');
  if (portada) { g.innerHTML = ''; $('#mas').innerHTML = ''; if (cm) cm.hidden = true; return; }
  const base = rAct ? S.prods.filter(p => rAct.cats.includes(p.categoria)) : S.prods;
  let lista = base.filter(p => (S.cat === 'Todas' || p.categoria === S.cat) && (!S.marcaF || S.marcaF === 'Todas' || p.marca === S.marcaF) && (!q || p.nombre.toLowerCase().includes(q) || (p.marca || '').toLowerCase().includes(q) || p.categoria.toLowerCase().includes(q)));
  // orden (encabezado compacto): al ordenar por precio o A–Z se unifica "Todo el rubro" usando el precio visible destacado de cada tarjeta
  const precioDe = p => { const t = tramos(p); if (!t) return +p.precio_1 || 0; return hayEsc(t) && S.tienda.escalas_activas ? (+t.top.p || 0) : (+t[1] || 0); };
  const cmp = { menor: (a, b) => precioDe(a) - precioDe(b), mayor: (a, b) => precioDe(b) - precioDe(a), az: (a, b) => String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es') }[S.orden];
  const separar = rAct && S.cat === 'Todas' && rAct.cats.length > 1 && !q && S.orden === 'dest';
  if (cmp || separar) { const ix = p => separar ? rAct.cats.indexOf(p.categoria) : 0; lista = lista.map((p, i) => [p, i]).sort((a, b) => (ix(a[0]) - ix(b[0])) || (cmp ? cmp(a[0], b[0]) : 0) || a[1] - b[1]).map(x => x[0]); }
  if (cm) { cm.hidden = false; const n = $('#cm-n'); if (n) n.textContent = `Mostrando ${lista.length} ${lista.length === 1 ? 'producto' : 'productos'}`; }
  const m = vista(), esc_ = S.tienda.escalas_activas;
  // v2.29 · ⚡ Pedido rápido: en la lista mayorista, una fila por producto para cargar cantidades sin scrollear fotos
  const vmEl = $('#vmodo'), conTabla = m === 'may' && S.prods.length >= 6, tabla = conTabla && S.vmodo === 'tabla';
  if (vmEl) vmEl.innerHTML = conTabla ? `<div class="vm-sw" role="group" aria-label="Cómo ver los productos"><button type="button" data-act="st-vmodo" data-v="tarj" class="${tabla ? '' : 'on'}" aria-pressed="${!tabla}">${ICO.grid}<span>Tarjetas</span></button><button type="button" data-act="st-vmodo" data-v="tabla" class="${tabla ? 'on' : ''}" aria-pressed="${tabla}">${ICO.list}<span>Pedido rápido</span></button></div>` : '';
  g.classList.toggle('ptabla', tabla);
  if (tabla && lista.length) { g.innerHTML = `<div class="tr-cab" aria-hidden="true"><span>Producto</span><span>Precio</span><span>Cantidad</span></div>` + lista.slice(0, S.limite).map(filaTabla).join(''); $('#mas').innerHTML = lista.length > S.limite ? `<div class="more"><button class="btn btn-s" data-act="st-mas">Ver más (${lista.length - S.limite} restantes)</button></div>` : ''; return; }
  if (!lista.length) { g.innerHTML = `<div style="grid-column:1/-1" class="empty"><div class="ico">${ICO.search}</div><p>No encontramos productos${rAct ? ' en ' + esc(rAct.titulo) : ''}.</p>${rAct && q ? '<button class="btn btn-s btn-sm" style="margin-top:8px" data-act="st-rubro" data-r="*">Buscar en todo el catálogo</button>' : ''}</div>`; $('#mas').innerHTML = ''; return; }
  const verCat = S.cat === 'Todas' && cats.length > 2 && !L.limpia && !separar;   // la etiqueta de categoría solo suma si hay varias
  let previa = null;
  g.innerHTML = lista.slice(0, S.limite).map(p => {
    const t = tramos(p), qty = qtyDe(p.id), qe = qtyEsc(p), vi = selVar(p), vars = p.variantes || [];
    const div = separar && p.categoria !== previa ? `<div class="pg-div"><b>${esc(p.categoria)}</b><span>${lista.filter(x => x.categoria === p.categoria).length} productos</span></div>` : ''; previa = p.categoria;
    const usd = n => S.tienda.mostrar_usd && S.tienda.cotizacion_usd && !enUsd() ? `<div class="flat-note">≈ USD ${(n / S.tienda.cotizacion_usd).toFixed(2).replace('.', ',')}</div>` : '';
    const limpio = L.limpia && m === 'may' && hayEsc(t) && esc_;
    const hoy = limpio && qty && t.L[1] && qe >= t.L[1].q && unidad(p, qe) < t[1];
    const precio = (limpio ? `${porUnidad(p)}<div class="price-clean"><div class="pc-l">Precio supermayorista</div><div class="pc-p">${fmtN(t.top)} <small>c/u</small></div><div class="pc-q">llevando ${t.top.q} o más</div><div class="pc-1">Precio por 1 unidad: ${fmt(t[1])}</div>${hoy ? `<div class="pc-hoy">${ICO.check}<span>En tu pedido: ${fmt(unidad(p, qe))} c/u</span></div>` : ''}</div>`
      : m === 'min' || !t ? `<div><span class="retail-price">${fmt(p.precio_1)}</span>${tachado(p, p.precio_1)}${porUnidad(p)}${minNota(p)}${usd(+p.precio_1)}</div>`
      : t.unico ? `<div><span class="retail-price">${fmt(t[1])}</span>${m === 'may' && S.tienda.modalidad === 'mayorista' ? tachado(p, t[1]) : ''}${porUnidad(p)}<div class="flat-note">${t.ticketAlto ? 'precio mayorista único · suma para la escala' : 'precio mayorista único'}</div>${minNota(p)}${usd(t[1])}</div>`
      : esc_ && precioMay(p, t, qe) ? `<div>${precioMay(p, t, qe, S.tienda.modalidad === 'mayorista')}${UNI_MAY.includes(p.unidad) && !p.contenido ? '' : porUnidad(p)}${minNota(p)}${usd(t.top.p)}</div>`
      : esc_ ? `<div><span class="retail-price">${fmt(t[1])}</span>${porUnidad(p)}${usd(t[1])}</div>`
      : `<div><span class="retail-price">${fmt(t[1])}</span>${porUnidad(p)}<div class="flat-note">precio mayorista</div>${usd(t[1])}</div>`) + ofertaNota(p);
    const enFly = S.fly.includes(p.id);
    const ctrl = p.agotado ? '<button class="qadd" disabled>Agotado</button>' : qty > 0
      ? `<button class="qbtn" data-act="st-dec" data-id="${p.id}" aria-label="Quitar uno">−</button><span class="qnum">${qty}</span>${L.limpia ? '<span class="q-en">en pedido</span>' : ''}<button class="qbtn" data-act="st-add" data-id="${p.id}" aria-label="Agregar uno">+</button>`
      : `<button class="qadd" data-act="st-add" data-id="${p.id}">${L.limpia ? '+ Agregar al pedido' : '+ Agregar'}</button>`;
    const rv = fxOn() && typeof IntersectionObserver !== 'undefined' && !(S.vistos && S.vistos.has(p.id)) ? ' rv' : '';
    const flyIco = '';   // v2.39: el flyer para revender va en la ficha del producto y al terminar el pedido
    return `${div}<div class="pcard${qty ? ' in-cart' : ''}${rv}${L.limpia ? ' limpia' : ''}" data-id="${p.id}"><div class="pimg${p.imagen_url ? ' con-img' : ' noimg'}" data-act="st-ver" data-id="${p.id}" role="button" tabindex="0" aria-label="Ver ${esc(p.nombre)}" style="cursor:pointer;${p.imagen_url ? cssImg(p.imagen_url) : conPlaca(p) ? '' : 'background:linear-gradient(145deg,var(--acs),transparent 70%),var(--bg2)'}">${p.imagen_url ? `<img src="${esc(p.imagen_url)}" alt="${esc(p.nombre)}" loading="lazy">` : ''}${comboTxt(p) ? '<span class="badge badge-cat badge-cb">🧩 Combo</span>' : verCat ? `<span class="badge badge-cat">${esc(p.categoria)}</span>` : ''}${ofPct(p) ? `<span class="badge badge-of">-${ofPct(p)}%</span>` : ''}${qty ? `<span class="badge badge-qty">${qty} u</span>` : ''}${p.agotado ? '<span class="badge badge-out">Sin stock</span>' : p.a_pedido && S.tienda.modo_stock === 'mixto' ? `<span class="badge badge-enc">Por encargo · llega en ${+p.demora_dias} días</span>` : p.ultimas ? `<span class="badge badge-low">¡Últimas ${+p.ultimas}!</span>` : ''}${p.imagen_url ? '' : conPlaca(p) ? placaHtml(p) : `<div class="pimg-emoji">${esc(p.emoji)}</div>`}${flyIco}</div>
      <div class="pbody"><div class="pname" data-act="st-ver" data-id="${p.id}">${esc(p.nombre)}</div>${vars.length ? `<div class="vars" role="group" aria-label="Variante">${chipsVar(p, vi)}</div>` : ''}${vars.length > 1 && !p.agotado ? `<button class="mx-link" data-act="st-ver" data-id="${p.id}" data-mx="1">▦ Cargar varias opciones a la vez</button>` : ''}${precio}${gamiOn() ? '' : escalaHtml(p, true)}${ganHtml(p)}<div class="pqty">${ctrl}</div></div></div>`;
  }).join('');
  $('#mas').innerHTML = lista.length > S.limite ? `<div class="more"><button class="btn btn-s" data-act="st-mas">Ver más (${lista.length - S.limite} restantes)</button></div>` : '';
  revelar(); fxTienda();
}
// una fila del pedido rápido: mini foto, nombre y código, opción en línea, el mejor precio por cantidad (y x1 chico) y − [cantidad] +
function filaTabla(p) {
  const t = tramos(p), vars = p.variantes || [], vi = selVar(p), vr = vars[vi] || '', qv = vr ? qtyVar(p.id, vr) : qtyDe(p.id), tot = qtyDe(p.id);
  const escalas = S.tienda.escalas_activas && hayEsc(t);
  const pr = escalas ? `<b>${fmtN(t.top)}</b><small>c/u ${topTxt(t)} · x1 ${fmt(t[1])}</small>` : `<b>${fmt(t ? t[1] : p.precio_1)}</b><small>${t && t.ticketAlto ? 'precio único · suma escala' : t && t.unico ? 'precio único' : 'c/u'}</small>`;
  const img = p.imagen_url ? `<span class="tr-img"><img src="${esc(p.imagen_url)}" alt="" loading="lazy" decoding="async"></span>` : `<span class="tr-img tr-em">${esc(p.emoji || '📦')}</span>`;
  const sel = vars.length ? `<select class="tr-var" data-change="st-tvar" data-id="${p.id}" aria-label="${esc(palP(p).w)} de ${esc(p.nombre)}">${vars.map((v, i) => `<option value="${i}" ${i === vi ? 'selected' : ''} ${varAgot(p, v) ? 'disabled' : ''}>${esc(v)}${varAgot(p, v) ? ' · sin stock' : ''}</option>`).join('')}</select>` : '';
  const q = p.agotado ? '<span class="tr-agot">Agotado</span>' : pideTalles(p) ? `<button type="button" class="btn btn-s btn-sm" data-act="st-ver" data-id="${p.id}">Elegir</button>`
    : `<div class="tr-q"><button type="button" class="qbtn" data-act="st-tq" data-id="${p.id}" data-d="-1" aria-label="Quitar uno de ${esc(p.nombre)}" ${qv ? '' : 'disabled'}>−</button><input class="tr-in" type="number" inputmode="numeric" min="0" max="9999" value="${qv || ''}" placeholder="0" data-change="st-tqin" data-id="${p.id}" aria-label="Cantidad de ${esc(p.nombre)}${vr ? ' ' + esc(vr) : ''}"><button type="button" class="qbtn" data-act="st-tq" data-id="${p.id}" data-d="1" aria-label="Sumar uno de ${esc(p.nombre)}">+</button></div>`;
  return `<div class="tr-f${tot ? ' in' : ''}" data-id="${p.id}">${img}<div class="tr-n"><b data-act="st-ver" data-id="${p.id}">${esc(p.nombre)}</b>${p.sku ? `<small>#${esc(p.sku)}</small>` : ''}${sel}${vars.length && tot > qv ? `<small class="tr-tot">${tot} u. en total</small>` : ''}</div><div class="tr-p">${pr}</div>${q}</div>`;
}
// pone una cantidad exacta (desde la tabla) y vuelve a dejar el foco donde estaba
function ponerCant(p, vr, q) {
  q = Math.max(0, Math.min(9999, Math.floor(+q || 0)));
  if (vr && q > 0 && varAgot(p, vr)) return toast(agotTxt(p));
  const l = S.cart.find(x => x.id === p.id && x.vr === vr), antes = l ? l.qty : 0;
  if (q > 0) { const otros = qtyDe(p.id) - antes; if (q + otros < minP(p)) { q = minP(p) - otros; toast(`Se vende desde ${minP(p)} u.`); } }   // v2.44
  if (!q) { if (l) S.cart = S.cart.filter(x => x !== l); } else if (l) l.qty = q; else S.cart.push({ id: p.id, vr, qty: q });
  S.foco = p.id; guardarCarrito(); if (q > antes) { evento('AddToCart', { content_name: p.nombre }); marcarAct('c', p.id); }
  const a = document.activeElement, k = a && a.dataset && a.dataset.id ? `[data-id="${a.dataset.id}"]${a.dataset.act ? `[data-act="${a.dataset.act}"][data-d="${a.dataset.d}"]` : a.dataset.change ? `[data-change="${a.dataset.change}"]` : ''}` : '';
  refrescar();
  if (k) { const e = document.querySelector('#pgrid ' + k); if (e && !e.disabled) { e.focus(); if (e.select) e.select(); } }
}
on('st-vmodo', d => { S.vmodo = d.v === 'tabla' ? 'tabla' : 'tarj'; store.set('vm:' + S.slug, S.vmodo); S.limite = 60; pintarGrid(); });
on('st-tvar', (d, el) => { const p = prod(d.id); if (!p) return; S.sel[d.id] = +el.value; pintarGrid(); const e = document.querySelector(`#pgrid [data-change="st-tqin"][data-id="${d.id}"]`); if (e) e.focus(); });
on('st-tq', d => { const p = prod(d.id); if (!p || p.agotado) return; const vr = (p.variantes || [])[selVar(p)] || ''; ponerCant(p, vr, (vr ? qtyVar(p.id, vr) : qtyDe(p.id)) + Number(d.d)); });
on('st-tqin', (d, el) => { const p = prod(d.id); if (!p || p.agotado) return; const vr = (p.variantes || [])[selVar(p)] || ''; ponerCant(p, vr, el.value); });

/* ---------- v2.29 · pedido sin terminar y "Repetir mi último pedido" (todo queda en este celular) ---------- */
const ultDisp = () => { const u = S.ult; if (!u || !Array.isArray(u.items)) return []; return u.items.filter(l => { const p = prod(l.id), v = p && p.variantes || []; return p && !p.agotado && (l.vr ? v.includes(l.vr) && !varAgot(p, l.vr) : !v.length); }); };
const cuando = ts => { const d = Math.floor((Date.now() - ts) / 864e5); return d < 1 ? 'hoy' : d === 1 ? 'ayer' : d < 30 ? `hace ${d} días` : new Date(ts).toLocaleDateString('es-AR'); };
function avisosCompra() {
  if (S.previa) return '';
  if (S.avisoCart && S.cart.length) { const T = totales(); return `<div class="st-ret"><span>${ICO.cart} <b>Tenés un pedido sin terminar</b> · ${T.n} u. · ${fmt(T.final)}</span><button type="button" class="btn btn-p btn-sm" data-act="st-ir" data-v="cart">Seguir con mi pedido</button><button type="button" class="st-ret-x" data-act="st-ret-x" aria-label="Cerrar el aviso">✕</button></div>`; }
  const L = !S.cart.length && !S.ultOculto ? ultDisp() : [];
  return L.length ? `<div class="st-ret"><span>${ICO.repeat} <b>¿Repetís tu último pedido?</b> · ${cuando(S.ult.at)} · ${L.length} ${L.length === 1 ? 'producto' : 'productos'}</span><button type="button" class="btn btn-s btn-sm" data-act="st-repetir">Repetir</button><button type="button" class="st-ret-x" data-act="st-ret-x" aria-label="Cerrar el aviso">✕</button></div>` : '';
}
on('st-ret-x', () => { S.avisoCart = false; S.ultOculto = true; pintar(); });
on('st-repetir', () => {
  const todos = (S.ult && S.ult.items) || [], L = ultDisp(), no = todos.length - L.length;
  if (!L.length) return toast('Los productos de tu último pedido ya no están disponibles.');
  L.forEach(l => { const nl = JSON.parse(JSON.stringify(l)), simple = Object.keys(nl).every(k => ['id', 'vr', 'qty'].includes(k)); const ex = simple && S.cart.find(x => x.id === nl.id && x.vr === nl.vr && Object.keys(x).length === 3); if (ex) ex.qty += nl.qty; else S.cart.push(nl); });
  S.avisoCart = false; guardarCarrito();
  toast(`🔁 Agregamos ${L.length} ${L.length === 1 ? 'producto' : 'productos'} con los precios de hoy${no ? ` · ${no} ya no ${no === 1 ? 'está disponible' : 'están disponibles'}` : ''}`);
  ir('cart');
});

/* ---------- v2.30 · presupuesto que te mandó la tienda ---------- */
const fechaAr = d => d ? new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('es-AR') : '';
function pantallaPresu() {
  const v = S.presu;
  if (!v) return `<div class="page"><div class="empty"><div class="ico">📝</div><p><b>Este presupuesto ya no está disponible.</b></p><p class="muted">Puede que la tienda lo haya anulado. Escribile para pedir uno nuevo.</p>
    <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:12px"><a class="btn btn-wa btn-sm" target="_blank" rel="noopener" href="${esc(waLink(normWsp(S.tienda.whatsapp), 'Hola! Quería pedirte un presupuesto.'))}">💬 Escribir por WhatsApp</a><button class="btn btn-s btn-sm" data-act="ps-tienda">Ver la tienda</button></div></div></div>`;
  const est = v.estado === 'convertido' ? ['conv', '🧾 Ya es un pedido'] : v.estado === 'aceptado' ? ['ok', '✅ Aceptado'] : v.vencido ? ['venc', '⌛ Vencido'] : ['env', v.vence ? 'Válido hasta el ' + fechaAr(v.vence) : 'Presupuesto'];
  const puede = !v.vencido && (v.estado === 'borrador' || v.estado === 'enviado');
  return `<div class="page ps"><div class="ps-cab"><div><div class="view-title" style="margin:0">Presupuesto N° ${esc(v.numero)}</div><small class="muted">Para ${esc(v.cliente)} · ${esc(fechaAr(v.fecha))}</small></div><span class="pr-est ${est[0]}">${esc(est[1])}</span></div>
    <div class="ps-ls">${(v.items || []).map(x => `<div class="ps-l"><span><span><b>${esc(x.nombre)}</b>${x.variante ? `<span class="muted"> · ${esc(x.variante)}</span>` : ''}</span><small class="muted">${esc(x.cantidad)} × ${fmt(x.precio_unitario)}</small></span><b>${fmt(x.subtotal)}</b></div>`).join('')}
      ${Number(v.envio_costo) > 0 ? `<div class="ps-l"><span>🚚 Envío${v.envio_nombre ? ' · ' + esc(v.envio_nombre) : ''}</span><b>${fmt(v.envio_costo)}</b></div>` : ''}
      <div class="ps-l ps-tot"><span>Total</span><b>${fmt(v.total)}</b></div></div>
    ${v.nota ? `<p class="ps-nota">${esc(v.nota)}</p>` : ''}
    ${v.vencido ? '<div class="ps-av">⌛ Este presupuesto venció: los precios pueden haber cambiado. Escribile a la tienda y te mandan uno nuevo.</div>' : ''}
    ${v.estado === 'aceptado' || v.estado === 'convertido' ? '<div class="ps-av ok">✅ ¡Listo! La tienda ya sabe que lo aceptaste y te escribe para coordinar el pago y la entrega.</div>' : ''}
    <div class="ps-acc">${puede ? '<button class="btn btn-p" data-act="ps-aceptar">✅ Aceptar presupuesto</button>' : ''}
      <a class="btn btn-wa" target="_blank" rel="noopener" href="${esc(waLink(normWsp(S.tienda.whatsapp), `Hola! Te escribo por el presupuesto N° ${v.numero}${v.vencido ? ': venció, ¿me mandás uno actualizado?' : '.'}`))}">💬 Consultar por WhatsApp</a>
      <button class="btn btn-s" data-act="ps-pdf">📄 Descargar PDF</button><button class="btn btn-s" data-act="ps-tienda">Ver la tienda</button></div></div>`;
}
on('ps-tienda', () => { S.vista = 'cat'; try { history.replaceState(history.state, '', location.pathname); } catch (e) { } pintar(); window.scrollTo(0, 0); });
on('ps-pdf', () => { if (S.presu) imprimir(htmlPresupuesto(S.presu)); });
on('ps-aceptar', async (d, b) => {
  b.disabled = true;
  try {
    await api.aceptarPresupuesto(S.presuTok); S.presu.estado = 'aceptado'; pintar();
    window.open(waLink(normWsp(S.tienda.whatsapp), `¡Hola! Acepto el presupuesto N° ${S.presu.numero} por ${fmt(S.presu.total)}. ¿Cómo seguimos con el pago y la entrega?`), '_blank', 'noopener');
  } catch (e) { b.disabled = false; toast(e.message); if (/venció/.test(e.message)) { S.presu.vencido = true; pintar(); } }
});

/* ---------- talles sin stock (ropa y calzado) ---------- */
const agotSet = p => new Set(Array.isArray(p.talles_agotados) ? p.talles_agotados : []);
const varAgot = (p, v) => agotSet(p).has(v);
// v2.27: las palabras siguen lo que vende la tienda (talle en ropa, tono en cosmética, sabor en almacén…)
let RT = { k: '', r: 'otro' };
const rubroT = () => { const k = (S.tienda && S.tienda.rubro) + ':' + (S.prods || []).length; if (RT.k !== k) RT = { k, r: rubroTienda(S.tienda, S.prods) }; return RT.r; };
const TALLE = { w: 'talle', ws: 'talles', el: 'el' }, talleSi = W => W.w === 'número' ? TALLE : W;   // en la tienda, 38 o 40 también son "talles"
const palP = p => talleSi(palabra(rubroT(), p && p.variantes));
const agotTxt = p => `${ese(palP(p))} no tiene stock`;
function selVar(p) {
  const v = p.variantes || [], s = S.sel[p.id], ag = agotSet(p);
  if (s != null && v[s] !== undefined && !ag.has(v[s])) return s;
  const i = v.findIndex(x => !ag.has(x)); return i < 0 ? 0 : i;
}
const chipsVar = (p, vi) => (p.variantes || []).map((v, i) => { const ag = varAgot(p, v); return `<button class="vchip ${vi === i && !ag ? 'on' : ''}${ag ? ' agot' : ''}" data-act="st-var" data-id="${p.id}" data-i="${i}"${ag ? ` disabled aria-disabled="true" title="Sin stock" aria-label="${esc(v)} sin stock"` : ''}>${esc(v)}</button>`; }).join('');
const guiaHtml = p => (p.variantes || []).length && S.tienda.guia_talles && (rubroT() === 'indumentaria' || pareceTalle(p.variantes)) ? `<details class="guia-t"><summary>📏 Guía de talles</summary><div class="guia-t-in">${esc(S.tienda.guia_talles)}</div></details>` : '';
/* ---------- barra del pedido con niveles (1u · 3u · 6u · 12u+): vibra, se sacude y avisa al desbloquear uno ---------- */
// v2.33: cada tienda puede cambiar los nombres en Ajustes (diseno.niveles); si no, los de siempre
const NIV_DEF = ['Inicial', 'Mayorista', 'Especial', '🏆 Super'];
const nivelesNom = () => { const n = S.tienda && S.tienda.diseno && S.tienda.diseno.niveles; return Array.isArray(n) && n.length === 4 && n.every(x => typeof x === 'string' && x.trim()) ? n : NIV_DEF; };
// v2.43: los niveles son los de la escala del producto; cada uno con su nombre, o el de Ajustes (4 niveles) o uno de estos
const NOM_N = { 2: ['Inicial', '🏆 Super'], 3: ['Inicial', 'Mayorista', '🏆 Super'], 5: ['Inicial', 'Mayorista', 'Especial', 'Premium', '🏆 Super'], 6: ['Inicial', 'Mayorista', 'Especial', 'Premium', 'Distribuidor', '🏆 Super'] };
const niveles = t => { const k = t.L.length, d = k === 4 ? nivelesNom() : NOM_N[k] || NIV_DEF; return t.L.map((n, i) => [n.q, n.n || d[i] || 'x' + n.q, n]); };
const gamiOn = () => lookDe(S.tienda.diseno).barra && vista() === 'may' && !!S.tienda.escalas_activas;
const nivelDe = e => e.ni;
// el producto que se muestra: el último que tocó el cliente; si ese no tiene escala, el último del carrito que sí tenga
function focoEsc() {
  const ids = [S.foco, ...S.cart.map(l => l.id).reverse()];
  for (const id of ids) { const p = prod(id), e = p && escala(p); if (e && e.q > 0) return { p, e }; }
  // Si solo hay productos de ticket alto en el carrito, mostrar el avance de la escala de su familia sin cotizar descuento sobre el equipo
  for (const id of ids) {
    const p = prod(id); if (!p || !esTicketAlto(p) || grupoModo() === 'producto') continue;
    const k = grupoDe(p), ref = S.prods.find(o => !o.agotado && grupoDe(o) === k && hayEsc(tramos(o)));
    const e = ref && escala(ref); if (e && e.q > 0) return { p: ref, e, soloTicketAlto: true };
  }
  return null;
}
const deGrupo = p => { const m = grupoModo(); return m === 'categoria' ? 'de ' + nombreCat(p) : m === 'carrito' ? 'de cualquier producto' : 'de ' + p.nombre; };
let gbT = 0;
function celebrar(cb, esMax) {
  vibrar(esMax ? [35, 25, 50, 25, 115] : [30, 28, 65]);
  clearTimeout(gbT);
  gbT = setTimeout(() => {
    const x = cb.querySelector('.gb-pill'); if (x) x.remove();
    cb.classList.remove('gb-shake', 'gb-max');
  }, 2500);
  if (!fxOn()) return;
  cb.classList.remove('gb-shake', 'gb-max', 'gb-step');
  void cb.offsetWidth;
  cb.classList.add('gb-shake');
  if (esMax) cb.classList.add('gb-max');
}
function pintarGami(cb, T) {
  const me = minimoDe(T), f = focoEsc(), mini = !!store.get('gbmini:' + S.slug, false);
  // niveles ya alcanzados al entrar (no se festejan de nuevo)
  if (!S.niveles) { S.niveles = {}; S.cart.forEach(l => { const p = prod(l.id), e = p && escala(p); if (e) S.niveles[grupoDe(p)] = nivelDe(e); }); }
  const prevG = S.gamiPrev;
  const minOkNuevo = !!me && me.ok && !!prevG && prevG.minOk === false;
  let msg, track = '', nivel = -1, subio = false, esMax = false, avanzo = false, pillTxt = '', pct = 0, grpKey = '';
  if (f) {
    const { p, e } = f, k = grupoDe(p), antes = S.niveles[k] === undefined ? -1 : S.niveles[k];
    const N = niveles(e.t), k2 = N.length - 1, corto = N.length > 4;
    grpKey = k;
    pct = Number(posEn(e.t, e.q).toFixed(1));
    const fromPct = prevG && prevG.k === k ? prevG.pct : pct;
    nivel = nivelDe(e); subio = nivel > antes && nivel >= 1; esMax = nivel >= k2; S.niveles[k] = nivel;
    avanzo = !!prevG && prevG.k === k && pct > prevG.pct;
    const limNom = s => String(s || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
    const nomAct = limNom(N[nivel] && N[nivel][1]);
    if (subio) pillTxt = esMax ? `Mejor precio ${nomAct} activo` : `Precio ${nomAct} desbloqueado`;
    msg = e.nx ? `Sumá <b>${e.falta} u.</b> más ${esc(deGrupo(p))} y desbloqueá el precio ${esc(limNom(N[nivel + 1][1]))}${f.soloTicketAlto ? '' : ' · <b>' + e.pnTxt + ' c/u</b>'}${e.sn.u && !S.usd ? ' <small>· en dólares</small>' : ''}`
      : `${ICO.check} Precio ${esc(limNom(N[k2][1]))} activo${e.ahorro > 0 ? ` · ahorrás <b>${fmt(e.ahorro)}</b>` : ''} ${esc(deGrupo(p).replace(/^de /, 'en '))}`;
    track = `<div class="gb-track" aria-hidden="true"><div class="gb-rail"><i style="--from:${fromPct}%;--to:${pct}%;width:${pct}%"></i></div>${N.map(([n, nm, nv], i) => `<span class="gb-cp${e.q >= n ? ' ok' : ''}${subio && i === nivel ? ' pop' : ''}" style="left:${(i / k2 * 100).toFixed(2)}%"><b>${subio && i === nivel ? CHISPAS : ''}</b><small>${n}u${i === k2 ? '+' : ''}${corto ? (nv.u ? ' US$' : '') : ' · ' + esc(limNom(nm))}</small></span>`).join('')}</div>`;
  } else msg = me && !me.ok ? `Te ${me.sing ? 'falta' : 'faltan'} <b>${me.falta}</b> para la compra mínima` : 'Tu pedido está listo para enviar';
  if (!subio && minOkNuevo) pillTxt = 'Compra mínima cubierta';
  S.gamiPrev = { k: grpKey, pct, minOk: me ? !!me.ok : null };
  const objetivo = subio || minOkNuevo;
  const mcTxt = me ? (me.ok ? `${ICO.check} Mínimo cubierto` : `${me.sing ? 'Falta' : 'Faltan'} ${me.falta} para el mínimo`) : '';
  cb.className = `gami lvl${f ? f.e.nivel : 0}${mini ? ' mini' : ''}${!objetivo && avanzo ? ' gb-step' : ''}`;
  cb.innerHTML = `<div class="gb-top"><div class="gb-msg" role="status">${msg}</div><button type="button" class="gb-tg" data-act="gb-min" aria-expanded="${!mini}">${mini ? '▴ Ver escala' : '▾ Minimizar'}</button></div>${track}
    <div class="gb-foot"><span class="gb-tot"><b>${T.n} u.</b> · ${fmt(T.total)}</span>${mcTxt ? `<span class="gb-mc${me.ok ? ' ok' : ''}${minOkNuevo ? ' pop' : ''}">${mcTxt}</span>` : ''}<span class="gb-go">Ver pedido →</span></div>${objetivo ? `<span class="gb-pill" role="status">${ICO.check}<span>${esc(pillTxt)}</span></span>` : ''}`;
  if (objetivo) celebrar(cb, subio && esMax);
  else if (avanzo) {
    vibrar(12);
    if (fxOn()) { clearTimeout(gbT); gbT = setTimeout(() => cb.classList.remove('gb-step'), 700); }
  }
}
on('gb-min', () => { store.set('gbmini:' + S.slug, !store.get('gbmini:' + S.slug, false)); pintarBarra(); });
function pintarBarra() {
  const T = totales(), cb = $('#cartbar'); if (!cb) return;
  cb.hidden = T.n === 0; const app = $('#app'), gami = !!T.n && gamiOn(); if (app) app.classList.toggle('gb-on', gami);
  if (!T.n) return;
  const h = pista(), me = minimoDe(T);
  cb.setAttribute('data-act', 'st-ir'); cb.dataset.v = 'cart';
  if (gami) return pintarGami(cb, T);
  cb.className = '';
  cb.innerHTML = `<div class="cb-main"><div class="cb-t">${T.n} u. · ${fmt(T.total)}</div><div class="cb-h">${h ? `Sumá ${h.falta} u. más${grupoModo() === 'producto' ? '' : ' ' + esc(h.de)} y ahorrá ${fmt(h.ahorro)}` : (me && !me.ok ? `${me.sing ? 'Falta' : 'Faltan'} ${me.falta} para el mínimo` : 'Listo para finalizar')}</div></div><div class="cb-go">Ver carrito →</div>`;
}
function pintarFlybar() {
  const fb = $('#flybar'); if (!fb) return;
  S.fly = S.fly.filter(prod); const n = S.fly.length; fb.hidden = !n || !flyOn(); if (fb.hidden) return;
  fb.innerHTML = `<div class="fb-t">${n === 1 ? '1 producto elegido' : n + ' productos elegidos'}<small>${n < 4 ? 'Podés sumar hasta 4' : 'Máximo 4 por flyer'}</small></div><button class="btn btn-p btn-sm" data-act="fly-crear">${ICO.flyer}<span>Crear Flyer</span></button><button class="fb-x" data-act="fly-limpiar" aria-label="Quitar selección">✕</button>`;
}
on('fly-sel', d => {
  const i = S.fly.indexOf(d.id);
  if (i >= 0) S.fly.splice(i, 1); else if (S.fly.length >= 4) { toast('Un flyer lleva hasta 4 productos'); return; } else S.fly.push(d.id);
  pintarGrid(); pintarFlybar();
});
on('fly-crear', () => crearFlyer(S.fly));
// v2.39: después de un pedido mayorista, el flyer marca blanca con lo que compró (hasta 4 productos)
on('fly-pedido', () => { const u = S.ultimo; if (u && u.fly && u.fly.length) crearFlyer(u.fly); });
on('fly-uno', d => { S.det = null; pintarDet(); crearFlyer([d.id]); });
on('fly-limpiar', () => { S.fly = []; pintarGrid(); pintarFlybar(); });
const pctTxt = v => String(Math.round(+v * 100) / 100).replace('.', ',');
function progItem(key, cls, txt, pct, ok, hit) {
  S.progPrev = S.progPrev || {};
  const prev = S.progPrev[key];
  const from = prev ? prev.pct : pct;
  const logro = !!prev && (hit != null ? hit : (ok && !prev.ok));
  const avanzo = !!prev && pct > prev.pct;
  S.progPrev[key] = { pct, ok: !!ok, val: hit };
  if (logro) vibrar([30, 28, 65]);
  else if (avanzo) vibrar(12);
  return `<div class="prog ${cls}${logro ? ' prog-hit' : avanzo ? ' prog-step' : ''}"><div class="prog-t">${txt}</div><div class="bar"><i style="--from:${from}%;--to:${pct}%;width:${pct}%"></i></div></div>`;
}
function barrasDesc(T) {
  let h = ''; const eg = +S.tienda.envio_gratis_desde;
  if (eg > 0 && envios().some(e => e.activo !== false && e.tipo !== 'retiro') && !T.envioCupon) {
    const ok = T.final >= eg, p = Math.min(100, Math.round(T.final / eg * 100));
    h += progItem('env', 'prog-env' + (ok ? ' ok' : ''), ok ? `${ICO.truck} Tenés envío gratis` : `${ICO.truck} Te faltan <span>${fmt(eg - T.final)}</span> para el envío gratis`, p, ok);
  }
  const m = vista() === 'min' && S.tienda.desc_monto ? montoEscalon(S.tienda.desc_monto, T.total) : null;
  if (m && (m.act || m.sig)) {
    const tx = m.act && T.dm > 0 ? `${ICO.tag} ${pctTxt(m.act.pct)} % off en todo tu pedido${m.sig ? ` · Te faltan <span>${fmt(m.sig.desde - T.total)}</span> para ${pctTxt(m.sig.pct)} %` : ''}`
      : m.act ? `${ICO.tag} Ya llegaste al ${pctTxt(m.act.pct)} % off por monto${T.dc ? ' (tu cupón te conviene más)' : ''}` : `${ICO.tag} Te faltan <span>${fmt(m.sig.desde - T.total)}</span> para ${pctTxt(m.sig.pct)} % off en todo tu pedido`;
    const p = m.sig ? Math.min(100, Math.round(T.total / m.sig.desde * 100)) : 100;
    const prevM = S.progPrev && S.progPrev.monto, pctAct = m.act ? +m.act.pct : 0;
    const logroM = !!prevM && pctAct > (prevM.pctAct || 0);
    h += progItem('monto', 'prog-monto' + (m.act ? ' ok' : ''), tx, p, !!m.act, logroM);
    if (S.progPrev && S.progPrev.monto) S.progPrev.monto.pctAct = pctAct;
  }
  return h;
}
function bloquesProgreso(T) {
  let h = barrasDesc(T); const th = pista(), me = minimoDe(T);
  if (th) { const base = th.prevQ || 0, pct = Math.max(0, Math.min(100, Math.round((th.q - base) / Math.max(1, th.nx - base) * 100))); h += progItem('th', '', `Sumá <span>${th.falta} u. más</span> ${esc(th.de)} y ahorrá <span>${fmt(th.ahorro)}</span>`, pct, false); }
  if (me) h += progItem('min', 'prog-min ' + (me.ok ? 'ok' : 'warn'), me.ok ? `${ICO.check} Superaste la compra mínima (${me.req})` : `Te ${me.sing ? 'falta' : 'faltan'} <span>${me.falta}</span> para llegar al mínimo de ${me.req}`, me.pct, me.ok);
  return h;
}
function pantallaCarrito() {
  const L = lineas();
  if (!L.length) { const U = S.previa ? [] : ultDisp(); return `<div class="page"><button class="back" data-act="st-ir" data-v="cat">← Seguir comprando</button><div class="empty"><div class="ico">${ICO.cart}</div><p>Todavía no agregaste productos.</p>${U.length ? `<button type="button" class="btn btn-s btn-sm" style="margin-top:12px" data-act="st-repetir">${ICO.repeat} Repetir mi último pedido (${U.length} ${U.length === 1 ? 'producto' : 'productos'})</button>` : ''}</div></div>`; }
  const T = totales(), me = minimoDe(T), fm = faltaMin(), bloq = (me && !me.ok) || fm.length > 0, pau = pausado(), visto = {};
  // barra de escala una vez por grupo (producto, categoría o carrito) y ganancia una vez por producto
  const extra = l => { const k = grupoDe(l.p), bar = visto[k] ? '' : escalaHtml(l.p, true); visto[k] = 1; if (visto['g' + l.p.id]) return bar; visto['g' + l.p.id] = 1; return bar + ganQty(l.p); };
  const ult = new Map(); L.forEach((l, k) => ult.set(l.p.id, k));
  const prRow = (l, k) => { if (ult.get(l.p.id) !== k) return ''; const x = T.PR.find(y => y.p.id === l.p.id); if (!x) return '';
    const masTalles = (l.p.variantes || []).length > 1 ? ` (de cualquier ${palP(l.p).w})` : '';
    return x.d > 0 ? `<div class="cpromo"><span>🎁 ${esc(promoTxt(l.p.promo))}${x.falta ? `<small>Sumá ${x.falta} más${masTalles} y ahorrás todavía más</small>` : ''}</span><b>−${fmt(x.d)}</b></div>`
      : x.falta ? `<div class="cpromo off"><span>🎁 Sumá ${x.falta} más${masTalles}: ${esc(promoTxt(l.p.promo))}</span></div>` : ''; };
  return `<div class="page"><button class="back" data-act="st-ir" data-v="cat">← Seguir comprando</button><div class="view-title">Mi pedido</div>${bloquesProgreso(T)}
    ${L.map((l, k) => `${extra(l)}<div class="citem">${l.p.imagen_url ? `<img class="citem-img" src="${esc(l.p.imagen_url)}" alt="" loading="lazy" decoding="async">` : `<div class="citem-em">${esc(l.p.emoji || '📦')}</div>`}<div class="citem-inf"><div class="citem-nm">${esc(l.p.nombre)}${l.vr ? ' · ' + esc(l.vr) : ''}</div><div class="citem-pr">${fmt(l.pu)} c/u · <b>${fmt(l.sub)}</b></div></div><div class="citem-ctrl"><button class="qbtn" data-act="st-lq" data-i="${l.i}" data-d="-1" aria-label="Quitar uno">−</button><span class="qnum">${l.qty}</span><button class="qbtn" data-act="st-lq" data-i="${l.i}" data-d="1" aria-label="Agregar uno">+</button><button type="button" class="cdel" data-act="st-lx" data-i="${l.i}" aria-label="Sacar ${esc(l.p.nombre)} del pedido" title="Sacar del pedido">${ICO.trash}</button></div></div>${prRow(l, k)}`).join('')}
    <button type="button" class="c-mas" data-act="st-ir" data-v="cat">＋ Agregar más productos</button>
    <div class="card"><div class="srow"><span>Unidades</span><span class="v">${T.n}</span></div>${T.ahorro > 0 ? `<div class="srow"><span>Ahorro por volumen</span><span class="v save">-${fmt(T.ahorro)}</span></div>` : ''}${T.promo > 0 ? `<div class="srow"><span>Promos</span><span class="v save">-${fmt(T.promo)}</span></div>` : ''}${descRows(T)}<div class="srow tot"><span>Total productos</span><span class="v">${fmt(T.final)}</span></div>${envios().length ? '<div class="hint" style="margin-top:6px">El envío lo elegís en el próximo paso.</div>' : ''}</div>${ganCarrito()}
    <button class="btn btn-p" ${bloq || pau ? 'disabled' : ''} data-act="st-ir" data-v="co">${pau ? `${ICO.lock} Pedidos cerrados por ahora` : fm.length ? `${esc(fm[0].nombre)}: desde ${minP(fm[0])} u.` : bloq ? (me.sing ? 'Falta ' : 'Faltan ') + me.falta + ' para el mínimo' : 'Continuar →'}</button></div>`;
}
// "¿Tenés un cupón?" (v2.26): se valida al tocar Aplicar y de nuevo al confirmar el pedido
function cuponMsg(T) {
  const c = S.cupon; if (!c) return S.cuponPend ? `<div class="hint">🎟️ Tenés el cupón ${esc(S.cuponPend)}: tocá Aplicar.</div>` : '';
  if (c.err) return `<div class="cup-err">${esc(c.err)}</div>`;
  const nota = T.cuponFalta ? `Es para compras desde ${fmt(c.minimo)}: te faltan ${fmt(T.cuponFalta)}.` : T.cuponSinBase ? 'No se suma a productos que ya tienen descuento (promo, oferta o combo).'
    : T.cuponPierde ? 'Tu pedido ya tiene un descuento por monto que te conviene más: el cupón no se usa.' : c.primera_compra ? 'Es para tu primera compra: lo confirmamos al enviar el pedido.' : '';
  return `<div class="cup-ok">🎟️ <b>${esc(c.codigo)}</b> · ${esc(cuponTxt(c))}${T.dc ? ` · <b>-${fmt(T.dc)}</b>` : T.envioCupon ? ' · aplicado' : ''}</div>${nota ? `<div class="hint">${esc(nota)}</div>` : ''}`;
}
function cuponUi() {
  if (!S.tienda.hay_cupones && !S.cupon && !S.cuponPend) return '';
  const T = totales(), ok = S.cupon && S.cupon.ok;
  return `<div class="fg cup-box"><label class="flabel" for="co-cup">¿Tenés un cupón de descuento?</label><div class="cup-r"><input class="fi" id="co-cup" maxlength="20" autocomplete="off" autocapitalize="characters" value="${esc(S.cupon ? S.cupon.codigo : S.cuponPend || '')}" placeholder="Ej: HOLA10" ${ok ? 'readonly' : ''} aria-describedby="cup-msg"><button type="button" class="btn btn-s btn-sm" data-act="${ok ? 'st-cup-quitar' : 'st-cup'}">${ok ? 'Quitar' : 'Aplicar'}</button></div><div id="cup-msg" aria-live="polite">${cuponMsg(T)}</div></div>`;
}
async function aplicarCupon(cod) {
  cod = String(cod || '').trim().toUpperCase(); if (!cod) return;
  const w = document.querySelector('#co-form [name=whatsapp]'), wsp = w ? soloDigitos(w.value) : '';
  try { const r = await api.cuponVer(S.slug, cod, wsp.length >= 8 ? wsp : null); S.cupon = Object.assign({ ok: true }, r); S.cuponPend = ''; }
  catch (e) { S.cupon = { codigo: cod, err: e.message }; }
  repintarCo();
}
on('st-cup', () => { const i = $('#co-cup'); aplicarCupon(i && i.value); });
on('st-cup-quitar', () => { S.cupon = null; S.cuponPend = ''; repintarCo(); });
function pantallaCheckout() {
  if (S.cuponPend && !S.cupon && !S.cupAuto) { S.cupAuto = true; setTimeout(() => aplicarCupon(S.cuponPend), 0); }
  if (!S.cart.length || pausado()) { S.vista = 'cart'; return pantallaCarrito(); }
  if (!pagos().includes(S.pay)) S.pay = pagos()[0];   // si el comercio apagó el que estaba elegido
  const mu = usdCfg().medios; if (S.usd && !mu.includes(S.payUsd)) S.payUsd = mu[0];
  return `<div class="page"><button class="back" data-act="st-ir" data-v="cart">← Volver al carrito</button><div class="view-title">Tus datos</div><div id="co-err"></div>
    <form data-submit="st-pedir" id="co-form">
      <div class="fg"><label class="flabel" for="co-nom">Nombre completo</label><input class="fi" id="co-nom" name="nombre" data-input="st-contacto" maxlength="80" required></div>
      <div class="fg"><label class="flabel" for="co-wsp">Tu WhatsApp</label><input class="fi" id="co-wsp" name="whatsapp" type="tel" inputmode="tel" placeholder="11 2345-6789" data-input="st-contacto" required></div>
      ${camposExtra()}
      ${envioUi()}${direccionUi()}
      ${S.usd ? `<div class="fg"><label class="flabel">Cómo pagás en dólares</label>${mu.map(k => { const [i, n, d] = pagoUsdUi(k); return `<button type="button" class="opt ${S.payUsd === k ? 'on' : ''}" data-act="st-payusd" data-p="${k}"><span class="opt-ico">${i}</span><span class="opt-tx"><div class="opt-nm">${n}</div><div class="opt-ds">${d}</div></span><span class="radio"></span></button>`; }).join('')}
        <p class="hint usd-aviso">El total en dólares sale de la cotización que fijó la tienda (US$ 1 = ${fmtArs(usdCfg().cot)}). Las cotizaciones cambian: este precio vale para este pedido.</p></div>`
      : `<div class="fg"><label class="flabel">Medio de pago</label>${pagos().map(k => { const [i, n, d] = pagoUi(k); return `<button type="button" class="opt ${S.pay === k ? 'on' : ''}" data-act="st-pay" data-p="${k}"><span class="opt-ico">${i}</span><span class="opt-tx"><div class="opt-nm">${n}</div><div class="opt-ds">${d}</div></span><span class="radio"></span></button>`; }).join('')}</div>`}
      ${tandaUi()}${encargoUi()}${notaUi()}
      ${cuponUi()}${resumenCo()}
      <button class="btn btn-p" type="submit" id="co-go">Confirmar pedido</button></form></div>`;
}
const PROVINCIAS = ['Buenos Aires', 'CABA', 'Catamarca', 'Chaco', 'Chubut', 'Córdoba', 'Corrientes', 'Entre Ríos', 'Formosa', 'Jujuy', 'La Pampa', 'La Rioja', 'Mendoza', 'Misiones', 'Neuquén', 'Río Negro', 'Salta', 'San Juan', 'San Luis', 'Santa Cruz', 'Santa Fe', 'Santiago del Estero', 'Tierra del Fuego', 'Tucumán'];
const pide = k => { const c = S.tienda.datos_checkout || { localidad: 'opcional' }; return c[k] || 'no'; };
// v2.39 · 📍 Dirección por partes. Aparece sola cuando el cliente elige un envío (no con retiro) o si la tienda la pide
// siempre: 'oblig' = hay que completarla · 'opc' = a coordinar, opcional · null = no se muestra.
function dirModo() {
  if (S.tienda.pedir_direccion_siempre) return 'oblig';
  const e = envios().length ? envioSel() : null;
  return !e || e.tipo === 'retiro' ? null : e.tipo === 'acordar' ? 'opc' : 'oblig';
}
function direccionUi() {
  const m = dirModo(); if (!m) return '';
  const ob = m === 'oblig', e = envioSel(), correo = !!(e && e.tipo === 'correo' && ob), op = ' <small class="muted">(opcional)</small>';
  const nec = k => pide(k) === 'obligatorio' || (correo && (k === 'provincia' || k === 'cp')) || (k === 'cp' && !!(e && e.zona === 'amba' && ob));   // la moto por zona necesita el CP   // el correo necesita provincia y CP
  return `<fieldset class="co-dir" id="co-dirb"><legend>📍 Dirección de entrega${ob ? '' : op}</legend>
    <div class="fg"><label class="flabel" for="co-calle">Calle y altura</label><input class="fi" id="co-calle" name="calle" maxlength="120" autocomplete="address-line1" placeholder="Ej: Av. Mitre 1234" ${ob ? 'required minlength="5"' : ''}></div>
    <div class="row2"><div class="fg"><label class="flabel" for="co-piso">Piso / depto${op}</label><input class="fi" id="co-piso" name="piso" maxlength="40" autocomplete="address-line2" placeholder="Ej: 3° B"></div>
      <div class="fg"><label class="flabel" for="co-loc">Localidad${ob ? '' : op}</label><input class="fi" id="co-loc" name="localidad" maxlength="80" autocomplete="address-level2" placeholder="Barrio / ciudad" ${ob ? 'required' : ''}></div></div>
    <div class="row2"><div class="fg"><label class="flabel" for="co-prov">Provincia${nec('provincia') ? '' : op}</label><select class="fi" id="co-prov" name="provincia" data-change="st-zona" autocomplete="address-level1" ${nec('provincia') ? 'required' : ''}><option value="">Elegí…</option>${PROVINCIAS.map(p => `<option>${p}</option>`).join('')}</select></div>
      <div class="fg"><label class="flabel" for="co-cp">Cód. postal${nec('cp') ? '' : op}</label><input class="fi" id="co-cp" name="cp" data-input="st-zona" maxlength="8" placeholder="Ej: 1846" autocomplete="postal-code" ${nec('cp') ? 'required' : ''}></div></div>
    <div class="fg"><label class="flabel" for="co-ref">Referencias${op}</label><input class="fi" id="co-ref" name="referencias" maxlength="160" placeholder="Entre calles, timbre, horario para recibir"></div></fieldset>`;
}
function camposExtra() {
  const lab = (k, t) => `${t}${pide(k) === 'opcional' ? ' <small class="muted">(opcional)</small>' : ''}`, req = k => pide(k) === 'obligatorio' ? 'required' : '';
  let h = '';
 if (pide('dni') !== 'no') h += `<div class="fg"><label class="flabel" for="co-dni">${lab('dni', 'DNI')}</label><input class="fi" id="co-dni" name="dni" inputmode="numeric" maxlength="14" placeholder="Solo números" ${req('dni')}></div>`;
  if (dirModo()) return h;   // localidad, provincia y CP van dentro de la dirección
  if (pide('localidad') !== 'no') h += `<div class="fg"><label class="flabel" for="co-loc">${lab('localidad', 'Localidad')}</label><input class="fi" id="co-loc" name="localidad" maxlength="80" placeholder="Barrio / ciudad" ${req('localidad')}></div>`;
  if (pide('provincia') !== 'no' || pide('cp') !== 'no') {
    h += '<div class="row2">';
    if (pide('provincia') !== 'no') h += `<div class="fg"><label class="flabel" for="co-prov">${lab('provincia', 'Provincia')}</label><select class="fi" id="co-prov" name="provincia" data-change="st-zona" ${req('provincia')}><option value="">Elegí…</option>${PROVINCIAS.map(p => `<option>${p}</option>`).join('')}</select></div>`;
    if (pide('cp') !== 'no') h += `<div class="fg"><label class="flabel" for="co-cp">${lab('cp', 'Código postal')}</label><input class="fi" id="co-cp" name="cp" data-input="st-zona" maxlength="8" placeholder="Ej: 1846" autocomplete="postal-code" ${req('cp')}></div>`;
    h += '</div>';
  }
  return h;
}
const tandaUi = () => { const c = cierre(); return c && c.cerrado && !c.pausa ? `<div class="enc-note enc-co" id="co-tanda">📦 La ronda de pedidos ya cerró: este pedido entra en la <b>próxima tanda</b>.${c.texto ? ' ' + esc(c.texto) : ''}</div>` : ''; };
function encargoUi() {
  const L = lineas().filter(l => l.p.a_pedido); if (!L.length) return '';
  const max = Math.max(...L.map(l => +l.p.demora_dias || 0));
  return `<div class="enc-note enc-co">📦 ${S.tienda.modo_stock === 'encargo' ? 'Trabajamos por encargo' : (L.length === 1 ? '1 producto es por encargo' : L.length + ' productos son por encargo')}: tu pedido llega en hasta <b>${max} días</b> desde que lo confirmamos.</div>`;
}
const notaUi = () => pide('nota') !== 'no' ? `<div class="fg"><label class="flabel" for="co-nota">Aclaraciones para el vendedor${pide('nota') === 'opcional' ? ' <small class="muted">(opcional)</small>' : ''}</label><textarea class="fi" id="co-nota" name="nota" rows="2" maxlength="300" placeholder="Ej: horario de entrega, quién recibe, referencias..." ${pide('nota') === 'obligatorio' ? 'required' : ''}></textarea></div>` : '';
function envioUi() {
  const L = enviosCo(); if (!envios().length) return '';
  if (S.env && !L.some(x => x.id === S.env)) S.env = null;   // v2.53: la moto no llega a ese código postal
  if (!envioSel()) S.env = L.length === 1 ? L[0].id : null;
  S.zonaK = L.map(x => x.id).join();
  const T = totales(), e = envioSel();
  return `<div class="fg"><span class="flabel" id="env-lbl">¿Cómo lo recibís?</span><div role="radiogroup" aria-labelledby="env-lbl">${L.map(x => { const c = costoEnvio(x, T.final); return `<button type="button" role="radio" aria-checked="${S.env === x.id}" class="opt ${S.env === x.id ? 'on' : ''}" data-act="st-env" data-e="${esc(x.id)}"><span class="opt-ico">${ENV_ICO[x.tipo] || '🚚'}</span><span class="opt-tx"><div class="opt-nm">${esc(x.nombre)}</div><div class="opt-ds">${aCoord(x) && !c && !(+S.tienda.envio_gratis_desde > 0 && totales().final >= +S.tienda.envio_gratis_desde) ? 'Costo a coordinar' : c ? fmt(c) : x.tipo === 'retiro' ? 'Sin cargo' : 'Gratis'}${x.detalle ? ' · ' + esc(x.detalle) : ''}${x.zona === 'amba' ? ' · Solo CABA y GBA' : ''}</div></span><span class="radio"></span></button>`; }).join('')}</div></div>
`;
}
const descRows = T => `${T.dm > 0 ? `<div class="srow"><span>🎁 Descuento por monto</span><span class="v save">-${fmt(T.dm)}</span></div>` : ''}${T.dc > 0 ? `<div class="srow"><span>🎟️ Cupón ${esc(T.cupon.codigo)}</span><span class="v save">-${fmt(T.dc)}</span></div>` : ''}`;
function resumenCo() {
  const T = totales(), e = envioSel(), c = costoEnvio(e, T.final);
  if (!envios().length) return `<div class="card">${T.dm || T.dc ? `<div class="srow"><span>Productos</span><span class="v">${fmt(T.total)}</span></div>${descRows(T)}` : ''}<div class="srow tot"><span>Total</span><span class="v">${fmt(T.final)}</span></div>${enPesos(T.final)}</div>`;
  return `<div class="card"><div class="srow"><span>Productos</span><span class="v">${fmt(T.total)}</span></div>${descRows(T)}<div class="srow"><span>Envío</span><span class="v">${e ? (c ? fmt(c) : e.tipo === 'retiro' ? 'Sin cargo' : aCoord(e) && !+e.costo ? 'A coordinar' : 'Gratis') : '—'}</span></div><div class="srow tot"><span>Total</span><span class="v">${fmt(T.final + c)}</span></div>${enPesos(T.final + c)}</div>`;
}
const cp0 = i => { const p = prod(i.producto_id); return !!(p && Array.isArray(i.talles) && i.talles.length); };
const ctTxt = i => { const L = []; (i.talles || []).forEach(x => { const q = prod(x.id), n = q ? q.nombre : 'Producto', o = L.find(y => y.n === n); const v = x.v + (+x.n > 1 ? ' x' + x.n : ''); o ? o.v.push(v) : L.push({ n, v: [v] }); }); return L.map(o => o.n + ' ' + o.v.join(', ')).join(' · '); };
// v2.52 · pagando en pesos una tienda en dólares: el total en pesos, a la cotización de la tienda
const enPesos = ars => S.usd && S.payUsd === 'ars_transferencia' ? `<div class="srow co-ars"><span>A transferir en pesos</span><span class="v">${fmtArs(ars)}</span></div>` : '';
const totalTk = r => r.moneda === 'USD' && r.total_usd != null ? fmtUsd(r.total_usd) : fmt(r.total);
export const dirTexto = c => !c.calle ? '' : [c.calle + (c.piso ? ', ' + c.piso : ''), c.localidad, c.provincia, c.cp ? 'CP ' + c.cp : ''].filter(Boolean).join(' · ') + (c.referencias ? ' · Ref.: ' + c.referencias : '');
function ticket(r, cliente) {
  const ubic = [cliente.localidad, cliente.provincia, cliente.cp ? 'CP ' + cliente.cp : ''].filter(Boolean).join(' · '), dir = dirTexto(cliente);
  let t = `*PEDIDO N° ${r.numero}* · ${r.tienda}\nCliente: ${cliente.nombre}${cliente.dni ? '\nDNI: ' + cliente.dni : ''}\nWhatsApp: ${cliente.whatsapp}\n${dir ? '📍 Dirección: ' + dir + '\n' : ubic ? 'Ubicación: ' + ubic + '\n' : ''}${S.tienda.modalidad === 'minorista' ? '' : 'Modalidad: ' + (r.modo === 'mayorista' ? 'Mayorista' : 'Minorista') + '\n'}\nDetalle:\n`;
  r.items.forEach(i => { const u = unidadTxt(i.unidad, i.contenido); t += `• ${i.cantidad} × ${i.nombre}${i.variante ? ' (' + i.variante + ')' : i.talles && cp0(i) ? ' (' + ctTxt(i) + ')' : ''}${u ? ' [' + u + ']' : ''} · ${fmt(i.precio_unitario)} c/${u || 'u'} = ${fmt(+i.subtotal + (+i.descuento || 0))}\n`; const cp = prod(i.producto_id), ct = cp ? comboTxt(cp) : ''; if (ct) t += `   ↳ trae: ${ct.replace(/ · /g, ', ')}\n`; });
  promosDelPedido(r.items, i => i.nombre).forEach(x => { t += `🎁 ${promoTxt(x.promo) || 'Promo'} · ${x.nombre}: -${fmt(x.d)}\n`; });
  if (+r.descuento_monto > 0) t += `🎁 Descuento por monto: -${fmt(r.descuento_monto)}\n`;
  if (r.cupon) t += +r.descuento_cupon > 0 ? `🎟️ Cupón ${r.cupon}: -${fmt(r.descuento_cupon)}\n` : r.cupon_envio ? `🎟️ Cupón ${r.cupon}: envío gratis\n` : '';
  if (r.envio) {
    const e = envioSel(), gratis = +S.tienda.envio_gratis_desde > 0 && +r.subtotal >= +S.tienda.envio_gratis_desde;
    const env = +r.envio_costo ? fmt(r.envio_costo) : e && e.tipo === 'retiro' ? 'sin cargo' : aCoord(e) && !gratis ? 'a coordinar' : 'gratis';
    t += `\nEntrega: ${r.envio}${cliente.direccion ? ' · ' + cliente.direccion : ''}\nProductos: ${fmt(r.subtotal)} · Envío: ${env}\n`;
  }
  if (r.moneda === 'USD') {
    t += `\nPago: ${(pagoUsdUi(r.medio_usd) || [])[1] || r.medio_usd}\n`;
    if (r.medio_usd === 'usd_transferencia') t += `Cuenta en dólares: ${r.usd_cuenta || 'pasámela por acá'}\n`;
    if (r.medio_usd === 'usdt') t += `Billetera USDT (red ${r.usdt_red}): ${r.usdt_wallet}\n`;
    if (r.medio_usd === 'ars_transferencia') t += `Total en pesos: ${fmtArs(r.total)}\nAlias/CBU: ${r.alias_cobro || 'pasámelo por acá'}\n${r.alias_cobro && r.titular_cobro ? `A nombre de: ${r.titular_cobro}\n` : ''}`;
    t += `Cotización de la tienda: US$ 1 = ${fmtArs(r.cotizacion)}\n`;
  } else {
    t += `\nPago: ${PAGO[S.pay] ? pagoUi(S.pay)[1] : S.pay}\n`;
    if (S.pay === 'transferencia') t += `Alias/CBU: ${r.alias_cobro || 'pasámelo por acá'}\n${r.alias_cobro && r.titular_cobro ? `A nombre de: ${r.titular_cobro}\n` : ''}`;
  }
  if (cliente.nota) t += `Aclaraciones: ${cliente.nota}\n`;
  { const enc = lineas().filter(l => l.p.a_pedido); if (enc.length) t += `Por encargo: llega en hasta ${Math.max(...enc.map(l => +l.p.demora_dias || 0))} días\n`; }
  if (r.proxima_tanda) t += `Entra en la próxima tanda de pedidos\n`;
  { const e = envioSel(); if (r.envio && !+r.envio_costo && aCoord(e) && !(+S.tienda.envio_gratis_desde > 0 && +r.subtotal >= +S.tienda.envio_gratis_desde)) return t + `*TOTAL: ${totalTk(r)}* (sin el envío)`; }
  return t + `*TOTAL: ${totalTk(r)}*`;
}
function pantallaOk() {
  const u = S.ultimo; if (!u) return '';
  if (u.demo) return `<div class="page"><div class="center"><div class="ok-ring">🎬</div><h2 style="font-size:1.4rem">¡Pedido de prueba armado!</h2><p class="muted" style="margin:6px 0 14px">En la tienda real, acá tu cliente toca “Enviar por WhatsApp” y a ${esc(S.tienda.nombre)} le llega este ticket, con el total ya calculado. <b>En la demo no se mandó ni se guardó nada.</b></p></div>
    <pre class="demo-tk">${esc(u.tk)}</pre>
    <div class="stack"><a class="btn btn-p" href="${esc(urlRegistro())}">Crear mi tienda gratis</a><button class="btn btn-s" data-act="st-ir" data-v="cat">Seguir mirando la demo</button></div></div>`;
  return `<div class="page"><div class="center"><div class="ok-ring">✅</div><h2 style="font-size:1.4rem">¡Pedido registrado!</h2><p class="muted" style="margin:6px 0 18px">N° <b>${esc(u.r.numero)}</b> · ${totalTk(u.r)}. Falta un paso: enviá el ticket por WhatsApp para que ${esc(S.tienda.nombre)} lo confirme.</p>${u.r.proxima_tanda ? '<p class="enc-note enc-co" id="ok-tanda">📦 Tu pedido entra en la próxima tanda.</p>' : ''}</div>
    <div class="stack">${u.mp ? `<a class="btn btn-p" id="mp-pagar" href="${esc(u.mp)}" rel="noopener">💳 Pagar ahora con Mercado Pago</a>` : ''}${u.mpError ? `<div class="err-box">${esc(u.mpError)} Podés coordinar el pago por WhatsApp.</div>` : ''}<a class="btn btn-wa" href="${esc(u.link)}" target="_blank" rel="noopener">📲 Enviar ticket por WhatsApp</a><pre class="ticket">${esc(u.tk)}</pre>
    <button class="btn btn-s" data-act="st-copiar">Copiar ticket</button>${u.fly && u.fly.length ? `<button class="btn btn-s" data-act="fly-pedido">${ICO.flyer}<span>Flyer para revender ${u.fly.length === 1 ? 'este producto' : 'estos productos'}</span></button>` : ''}<button class="btn btn-s" data-act="st-ir" data-v="cat">Seguir comprando</button></div>
    ${pagoUsdBox(u.r)}
    <p class="hint center" style="margin-top:12px">Si WhatsApp no se abrió solo, tu navegador bloqueó la ventana: usá el botón verde.</p></div>`;
}

// v2.34 · los datos para pagar en dólares o USDT, a mano y con botón de copiar
function pagoUsdBox(r) {
  if (!r || r.moneda !== 'USD') return '';
  const dato = r.medio_usd === 'usdt' ? r.usdt_wallet : r.medio_usd === 'usd_transferencia' ? r.usd_cuenta : r.medio_usd === 'ars_transferencia' ? r.alias_cobro || '' : '';
  return `<div class="cc usd-pago" style="margin-top:14px;text-align:left"><b>${esc((pagoUsdUi(r.medio_usd) || [])[1] || '')}</b>
    ${dato ? `<p class="usd-dato" id="usd-dato">${esc(dato)}</p><button class="btn btn-s btn-sm" data-act="st-copiar-usd">Copiar ${r.medio_usd === 'usdt' ? 'la billetera' : r.medio_usd === 'ars_transferencia' ? 'el alias' : 'los datos'}</button>` : '<p class="muted">Lo coordinan por WhatsApp.</p>'}
    ${r.medio_usd === 'usdt' ? `<p class="hint">Enviá solo USDT por la red <b>${esc(r.usdt_red)}</b>. Si usás otra red, el envío se puede perder.</p>` : ''}
    ${r.medio_usd === 'ars_transferencia' && r.alias_cobro && r.titular_cobro ? `<p class="hint">A nombre de ${esc(r.titular_cobro)}</p>` : ''}
    <p class="hint">Total: <b>${fmtUsd(r.total_usd)}</b>${r.medio_usd === 'ars_transferencia' ? ` = <b>${fmtArs(r.total)}</b> a transferir` : ''} · cotización de la tienda: US$ 1 = ${fmtArs(r.cotizacion)}</p></div>`;
}
on('st-copiar-usd', () => { const u = S.ultimo; if (u && u.r) copiar(u.r.medio_usd === 'usdt' ? u.r.usdt_wallet : u.r.medio_usd === 'ars_transferencia' ? u.r.alias_cobro : u.r.usd_cuenta); });

/* ---------- v2.31 · demo con la tienda real ---------- */
// el registro está en el sitio principal (si la tienda abre en su subdominio, se va al dominio de Eskalapp)
const urlRegistro = () => (MARCA.DOMINIO ? 'https://' + MARCA.DOMINIO : location.origin) + '/#/registro';
function demoBarra() {
  if (!S.demo) return '';
  return `<div class="demo-bar" role="note"><span>🎬 <b>Demo de Eskalapp</b> con la tienda real de ${esc(S.tienda.nombre)}. Armá un pedido de prueba: <b>no se manda ni se guarda</b>.</span><a class="btn btn-sm demo-bar-b" href="${esc(urlRegistro())}">Crear mi tienda gratis</a></div>`;
}
// el mismo ticket que le llega a la tienda, armado con los precios que ve el cliente (sin pasar por el servidor)
function pedidoDemo(cliente) {
  const T = totales(), e = envioSel(), env = costoEnvio(e, T.final);
  const items = lineas().map(l => ({ producto_id: l.p.id, nombre: l.p.nombre, variante: l.vr || '', talles: (S.cart[l.i] || {}).ct, cantidad: l.qty, precio_unitario: l.pu, subtotal: l.sub, unidad: l.p.unidad, contenido: l.p.contenido }));
  const r = { numero: 'DEMO', tienda: S.tienda.nombre, modo: vista() === 'may' ? 'mayorista' : 'minorista', items, total: T.final + env, subtotal: T.final, descuento_monto: T.dm, cupon: T.cupon ? T.cupon.codigo : null, descuento_cupon: T.dc,
    envio: e ? e.nombre : null, envio_costo: env, alias_cobro: S.tienda.alias_cobro || '', whatsapp: S.tienda.whatsapp };
  let tk = ''; try { tk = ticket(r, cliente); } catch (er) { tk = `*PEDIDO DE PRUEBA* · ${S.tienda.nombre}\nTotal: ${fmt(r.total)}`; }
  S.ultimo = { r, tk, link: null, demo: true }; S.cart = []; S.cupon = null; S.cuponPend = ''; guardarCarrito();
  S.vista = 'ok'; pintar(); window.scrollTo(0, 0);
}

/* ---------- acciones ---------- */
const ir = v => { if (v === 'cart') S.avisoCart = false; if (v === 'co' && S.vista !== 'co' && S.cart.length) evento('InitiateCheckout', { num_items: S.cart.reduce((a, l) => a + l.qty, 0) }); S.vista = v; S.det = null; pintar(); window.scrollTo(0, 0); };
on('st-ir', d => ir(d.v));
on('st-q', (d, el) => { S.q = el.value; S.limite = 60; pintarGrid(); });
on('st-cat', d => { S.cat = d.c; S.limite = 60; pintarGrid(); });
on('st-marca', d => { S.marcaF = d.c || 'Todas'; S.limite = 60; pintarGrid(); });
on('st-mas', () => { S.limite += 60; pintarGrid(); });
on('st-var', d => { const p = prod(d.id); if (p && varAgot(p, (p.variantes || [])[+d.i])) return toast(agotTxt(p)); S.sel[d.id] = +d.i; pintarGrid(); pintarDet(); });
on('st-add', (d, b) => {
  const p = prod(d.id); if (!p || p.agotado) return;
  if (pideTalles(p)) { verProd(p.id); S.det = p.id; pintarDet(); return; }   // combo con talles: se eligen en la ficha
  const vr = (p.variantes || [])[selVar(p)] || '';
  if (vr && varAgot(p, vr)) return toast(agotTxt(p));
  const ex = S.cart.find(l => l.id === p.id && l.vr === vr), mn = minP(p), nuevo = !qtyDe(p.id) && mn > 1;
  ex ? ex.qty++ : S.cart.push({ id: p.id, vr, qty: nuevo ? mn : 1 }); S.foco = p.id;
  if (nuevo) toast(`Se vende desde ${mn} u.: agregamos ${mn}`);
  guardarCarrito(); evento('AddToCart', { content_name: p.nombre }); marcarAct('c', p.id); refrescar(); golpe(b);
});
on('st-dec', d => {
  const p = prod(d.id), vr = (p.variantes || [])[selVar(p)] || '';
  const l = S.cart.find(x => x.id === d.id && x.vr === vr) || S.cart.find(x => x.id === d.id); if (!l) return;
  l.qty--; if (l.qty < 1) S.cart = S.cart.filter(x => x !== l);
  if (p && qtyDe(p.id) && qtyDe(p.id) < minP(p)) { S.cart = S.cart.filter(x => x.id !== p.id); toast(`Se vende desde ${minP(p)} u.: lo sacamos del pedido`); }
  S.foco = d.id; guardarCarrito(); refrescar();
});
on('st-lx', d => { const l = S.cart[+d.i]; if (!l) return; const p = prod(l.id); S.cart.splice(+d.i, 1); guardarCarrito(); pintar(); toast(`Sacamos ${p ? p.nombre : 'el producto'} del pedido`); });
on('st-lq', d => { const l = S.cart[+d.i]; if (!l) return; l.qty += +d.d; if (l.qty < 1) S.cart.splice(+d.i, 1); guardarCarrito(); pintar(); });
function refrescar() { if (monedaCambio()) return; const T = totales(); const f = $('#cart-fab'); if (f) f.innerHTML = fabHtml(T); const sn = $('#sr-n'); if (sn) sn.textContent = T.n || ''; pintarGrid(); pintarBarra(); pintarDet(); pintarVitrina(); }
// en el carrusel solo se actualiza el "N u" (así no salta de lugar mientras la persona agrega)
function pintarVitrina() { document.querySelectorAll('section.vt .vt-card').forEach(c => { const q = qtyDe(c.dataset.id), b = c.querySelector('.vt-q'); c.classList.toggle('in-cart', !!q); if (b) { b.hidden = !q; b.textContent = q + ' u'; } }); }
// v2.43 · mayorista por escalas: grande el mejor precio ("c/u llevando 10 o más") y abajo, discreto, el precio por unidad.
// null si no hay escalas que mostrar (precio único, plan Gratis o todos los niveles iguales).
const UNI_MAY = ['docena', 'par', 'pack', 'caja', 'bulto', 'display'];   // se nombran en el precio: "la docena llevando…"
function precioMay(p, t, qe, tach) {
  if (!hayEsc(t) || !S.tienda.escalas_activas) return null;
  const enPed = qtyDe(p.id) > 0;
  const hoy = qe >= t.L[1].q && unidad(p, qe) < t[1] ? `<div class="desde-hoy">${ICO.check}<span>${enPed ? 'En tu pedido' : 'Con tu escala'}: <b>${fmtN(nivelEn(t, qe))}</b> c/u</span></div>` : '';
  const u = UNI_MAY.includes(p.unidad) ? p.unidad : '', ue = u ? (/[aeiou]$/.test(u) ? u + 's' : u + 'es') : '', art = /^(docena|caja)$/.test(u) ? 'la' : 'el';   // v2.44: "la docena llevando 10 docenas o más"
  return `<div class="pmay"><span class="retail-price">${fmtN(t.top)}</span><span class="pmay-q">${u ? art + ' ' + u : 'c/u'} llevando ${t.top.q}${u ? ' ' + ue : ''} o más</span></div><div class="desde-may">Por ${u || 'unidad'}: <b>${fmt(t[1])}</b>${tach ? tachado(p, t[1]) : ''}</div>${hoy}`;
}
// v2.39 · descripción editorial: párrafos, viñetas, "Dato: valor" como ficha técnica y notas de perfume (Salida · Corazón · Fondo)
const NOTAS = /^(notas?\s+de\s+)?(salida|corazón|corazon|fondo|top|heart|base)\b/i;
export function descripcionHtml(txt) {
  const L = String(txt || '').replace(/\r/g, '').split('\n').map(x => x.trim()).filter(Boolean); if (!L.length) return '';
  const notas = [], specs = [], prosa = []; let lista = [];
  const cerrar = () => { if (lista.length) { prosa.push(`<ul class="pd-ul">${lista.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`); lista = []; } };
  L.forEach(l => {
    const m = /^([^:]{2,28}):\s*(.+)$/.exec(l.replace(/^[•·\-*]\s*/, ''));
    if (m && NOTAS.test(m[1].trim())) { cerrar(); notas.push([m[1].trim().replace(/^notas?\s+de\s+/i, ''), m[2]]); return; }
    if (/^[•·\-*✓✔]\s*/.test(l)) { const x = l.replace(/^[•·\-*✓✔]\s*/, ''); const k = /^([^:]{2,28}):\s*(.+)$/.exec(x); if (k && !/[.!?]$/.test(k[1])) { cerrar(); specs.push([k[1], k[2]]); } else lista.push(x); return; }
    if (m && l.length < 90 && !/[.!?]\s/.test(m[1])) { cerrar(); specs.push([m[1].trim(), m[2]]); return; }
    cerrar(); prosa.push(`<p>${esc(l)}</p>`);
  });
  cerrar();
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  return `<div class="pdet-desc">${prosa.join('')}${notas.length ? `<div class="pd-notas">${notas.map(([k, v]) => `<div><small>${esc(cap(k))}</small><span>${esc(v)}</span></div>`).join('')}</div>` : ''}${specs.length ? `<dl class="pd-specs">${specs.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}</div>`;
}
/* ---------- ficha de producto (foto grande, descripción, variantes y escalas) ---------- */
function pintarDet() {
  const r = $('#pdet-root'); if (!r) return;
  const p = S.det && prod(S.det); if (!p) { r.innerHTML = ''; return; }
  const t = tramos(p), qty = qtyDe(p.id), qe = qtyEsc(p), vi = selVar(p), vars = p.variantes || [], matriz = vars.length > 1 && !p.agotado;
  // v2.39: el precio por unidad manda; la tabla por cantidad queda en la barra, el carrito y "Cómo comprar"
  const pm = t && precioMay(p, t, qe, S.tienda.modalidad === 'mayorista');
  const precios = pm ? `<div class="pdet-precio">${pm}${UNI_MAY.includes(p.unidad) && !p.contenido ? '' : porUnidad(p)}${minNota(p)}${escNota(p)}</div>` : t && S.tienda.escalas_activas && !t.unico ? `<div class="pdet-precio"><span class="retail-price">${fmt(t[1])}</span>${porUnidad(p)}${escNota(p)}</div>` : `<div class="retail-price" style="margin:8px 0">${fmt(t ? t[1] : p.precio_1)}</div>${porUnidad(p)}${t && t.unico ? `<div class="flat-note">${t.ticketAlto ? 'precio mayorista único · suma unidades para la escala de su familia' : 'precio mayorista único: el mismo para cualquier cantidad'}</div>` : ''}`;
  const metaDet = [];
  if (p.categoria) metaDet.push(p.categoria);
  if (p.marca && p.marca.trim().toLowerCase() !== String(p.categoria || '').trim().toLowerCase()) metaDet.push(p.marca);
  if (p.sku) metaDet.push('Cód. ' + p.sku);
  const entra = !r.querySelector('.modal');   // v2.41: la animación de entrada solo al abrir (no cada vez que cambia la cantidad)
  r.innerHTML = `<div class="modal-bg${entra ? ' entra' : ''}" data-act="st-det-bg"><div class="modal pdet-modal" role="dialog" aria-modal="true" aria-label="${esc(p.nombre)}">
    <div class="pdet-img${p.imagen_url ? ' con-img' : ' noimg'}"${p.imagen_url ? ` style="${cssImg(p.imagen_url)}"` : ''}>${p.imagen_url ? `<img src="${esc(p.imagen_url)}" alt="${esc(p.nombre)}">` : conPlaca(p) ? placaHtml(p) : esc(p.emoji)}</div>
    <div class="view-title pdet-title">${esc(p.nombre)}</div><div class="muted pdet-meta">${esc(metaDet.join(' · '))}</div>
    ${p.descripcion ? descripcionHtml(p.descripcion) : ''}
    ${precios}${p.precio_lista && (!t || t.unico || vista() === 'min') ? `<div class="was-l">Antes ${comboTxt(p) ? '(comprando cada uno por separado)' : ''} <s>${fmt(p.precio_lista)}</s></div>` : ''}${ofertaNota(p)}${promoBox(p)}${p.a_pedido ? `<div class="enc-note">${ICO.box} Por encargo: llega en ${+p.demora_dias} días desde que confirmás el pedido.</div>` : ''}
    ${matriz ? `<div class="flabel" style="margin-top:10px">Elegí cuántas de cada una${tramos(p) && !tramos(p).unico ? ' <small class="muted">(todas suman para el precio por cantidad)</small>' : ''}</div><div class="mx" id="mx">${vars.map((v, i) => { const n = qtyVar(p.id, v); if (varAgot(p, v) && !n) return `<div class="mx-row agot"><span class="mx-n">${esc(v)}</span><span class="mx-sin">Sin stock</span></div>`; return `<div class="mx-row${n ? ' on' : ''}"><span class="mx-n">${esc(v)}</span><button class="qbtn" data-act="st-vq" data-id="${p.id}" data-i="${i}" data-d="-1" aria-label="Quitar uno de ${esc(v)}" ${n ? '' : 'disabled'}>−</button><input class="fi mx-q" inputmode="numeric" data-change="st-vset" data-id="${p.id}" data-i="${i}" value="${n}" aria-label="Cantidad de ${esc(v)}"><button class="qbtn" data-act="st-vq" data-id="${p.id}" data-i="${i}" data-d="1" aria-label="Agregar uno de ${esc(v)}">+</button></div>`; }).join('')}</div><div class="mx-tot">${qty ? `<b>${qty} u.</b> en total · ${fmt(unidad(p, qe))} c/u · <b>${fmt(unidad(p, qe) * qty)}</b>` : 'Todavía no sumaste ninguna.'}</div>`
      : vars.length ? `<div class="flabel" style="margin-top:10px">Elegí una opción</div><div class="vars">${chipsVar(p, vi)}</div>` : ''}${guiaHtml(p)}${pideTalles(p) && !p.agotado ? ctHtml(p) : ''}
    ${escalaHtml(p)}${ganQty(p) || ganHtml(p)}
    ${p.agotado ? '<button class="btn btn-s" disabled>Sin stock</button>' : matriz ? '' : pideTalles(p) ? ctBtn(p, qty) : `<div class="pdet-act">${qty ? `<div class="pdet-step"><button class="qbtn" data-act="st-dec" data-id="${p.id}" aria-label="Quitar uno">−</button><span class="qnum">${qty}</span></div>` : ''}<button class="btn btn-p" data-act="st-add" data-id="${p.id}">${qty ? '+ Agregar otro' : '+ Agregar al pedido'}</button></div>`}
    ${flyOn() ? `<button class="linkb pdet-fly" data-act="fly-uno" data-id="${p.id}">${ICO.flyer}<span>Flyer para revender</span></button>` : ''}
    ${qty ? `<button class="btn btn-s" style="margin-top:8px" data-act="st-ir" data-v="cart">Ver carrito (${totales().n} u.)</button>` : ''}
    <button class="btn btn-s" style="margin-top:8px" data-act="st-det-cerrar">Seguir mirando</button></div></div>`;
}
const ctBtn = (p, qty) => `<button class="btn btn-p" style="width:100%" data-act="st-add-ct" data-id="${p.id}" ${ctCompleto(p) ? '' : 'disabled'}>${ctCompleto(p) ? '+ Agregar combo al carrito' : `Elegí ${losArt(talleSi(palabra(rubroT(), compsTalle(p).flatMap(x => x.q.variantes || []))))} para agregarlo`}</button>${qty ? `<div class="hint" style="margin-top:6px">Ya tenés ${qty} en el carrito.</div>` : ''}`;
on('st-ct', d => {
  const p = prod(d.id), q = prod(d.c); if (!p || !q) return; const v = (q.variantes || [])[+d.i]; if (v === undefined) return;
  if (varAgot(q, v)) return toast(agotTxt(q));
  const s = ctSel(p); (s[q.id] = s[q.id] || [])[+d.k] = v; pintarDet();
});
on('st-add-ct', d => {
  const p = prod(d.id); if (!p || p.agotado) return; if (!ctCompleto(p)) return toast(`Elegí ${conArt(talleSi(palabra(rubroT(), compsTalle(p).flatMap(x => x.q.variantes || []))))} de cada producto del combo`);
  const { ct, vr } = ctDatos(p), ex = S.cart.find(l => l.id === p.id && l.vr === vr);
  ex ? ex.qty++ : S.cart.push({ id: p.id, vr, qty: 1, ct }); S.foco = p.id;
  guardarCarrito(); evento('AddToCart', { content_name: p.nombre }); marcarAct('c', p.id); refrescar(); toast('🧩 Combo agregado · ' + vr);
});
on('st-ver', d => { verProd(d.id); S.det = d.id; pintarDet(); if (d.mx) { const m = $('#mx'); if (m) m.scrollIntoView({ block: 'center' }); } });
// matriz de variantes: cada opción con su cantidad; todas suman para la escala del producto
const qtyVar = (id, vr) => { const l = S.cart.find(x => x.id === id && x.vr === vr); return l ? l.qty : 0; };
function setVar(id, i, n) {
  const p = prod(id); if (!p || p.agotado) return; const vr = (p.variantes || [])[+i]; if (vr === undefined) return;
  if (varAgot(p, vr) && Number(n) > qtyVar(id, vr)) return toast(agotTxt(p));
  n = Math.max(0, Math.min(9999, Math.round(Number(n) || 0)));
  const l = S.cart.find(x => x.id === id && x.vr === vr), antes = l ? l.qty : 0;
  if (!n) S.cart = S.cart.filter(x => x !== l); else if (l) l.qty = n; else S.cart.push({ id, vr, qty: n });
  if (n > antes) evento('AddToCart', { content_name: p.nombre }); S.foco = id;
  guardarCarrito(); refrescar();
}
on('st-vq', d => setVar(d.id, d.i, qtyVar(d.id, (prod(d.id).variantes || [])[+d.i]) + +d.d));
on('st-vset', (d, el) => setVar(d.id, d.i, String(el.value).replace(/\D/g, '')));
on('st-det-cerrar', () => { S.det = null; pintarDet(); });
// v2.41 · en el celular, las ventanas de la tienda se cierran deslizándolas hacia abajo (desde arriba de todo)
let arr = null;
document.addEventListener('touchstart', e => { const m = e.target.closest && e.target.closest('#app .modal'); arr = m && m.scrollTop <= 0 && innerWidth < 640 ? { m, y: e.touches[0].clientY, dy: 0 } : null; }, { passive: true });
document.addEventListener('touchmove', e => { if (!arr) return; arr.dy = e.touches[0].clientY - arr.y; if (arr.dy > 0 && arr.m.scrollTop <= 0) { arr.m.classList.add('arrastre'); arr.m.style.transform = `translateY(${arr.dy}px)`; } }, { passive: true });
document.addEventListener('touchend', () => {
  if (!arr) return; const { m, dy } = arr; arr = null; m.classList.remove('arrastre'); m.style.transform = '';
  if (dy > 110) { const bg = m.closest('.modal-bg'); if (bg) bg.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
}, { passive: true });
on('st-det-bg', (d, b, e) => { if (e.target === b) { S.det = null; pintarDet(); } });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.det) { S.det = null; pintarDet(); } });
const CAMPOS = ['nombre', 'whatsapp', 'localidad', 'direccion', 'dni', 'provincia', 'cp', 'nota', 'calle', 'piso', 'referencias'];
// Lo escrito se recuerda aunque el campo se oculte (v2.39: elegir retiro esconde la dirección y volver a envío la trae)
function repintarCo() { const v = S.coMemo || (S.coMemo = {}); CAMPOS.forEach(n => { const e = document.querySelector(`#co-form [name=${n}]`); if (e) v[n] = e.value; }); pintar(); CAMPOS.forEach(n => { const e = document.querySelector(`#co-form [name=${n}]`); if (e && v[n]) e.value = v[n]; }); }
on('st-pay', d => { S.pay = d.p; repintarCo(); });
on('st-payusd', d => { S.payUsd = d.p; repintarCo(); });
on('st-mon', d => { S.usd = d.m === 'usd'; store.set('usd:' + S.slug, S.usd); pintar(); toast(S.usd ? '💵 Precios en dólares' : 'Precios en pesos'); });
on('st-env', d => { S.env = d.e; repintarCo(); });
// v2.53 · al escribir el código postal (o elegir la provincia), aparece o se va la moto "solo AMBA"
on('st-zona', (d, el) => {
  if (!envios().some(x => x.zona === 'amba') || enviosCo().map(x => x.id).join() === S.zonaK) return;
  const id = el.id, pos = el.selectionStart; repintarCo();
  const n = document.getElementById(id); if (n) { n.focus(); try { if (pos != null) n.setSelectionRange(pos, pos); } catch (e) { } }
});

on('may-abrir', async () => { if (S.demo) { try { const lista = await api.listaMayoristaDemo(S.slug); S.may = new Map(lista.map(r => [r.producto_id, r])); pintar(); toast('💼 Lista mayorista activada'); } catch (e) { toast(e.message); } return; }
  if (S.tienda.requiere_codigo) { S.pedirCodigo = true; pintar(); const i = document.querySelector('#gremio-box input'); if (i) i.focus(); } else await activarMay(null); });
on('may-codigo', async (d, f) => { await activarMay(new FormData(f).get('codigo')); });
on('may-salir', () => { S.may = null; S.codigo = ''; S.pedirCodigo = false; pintar(); toast('Volviste a precios minoristas'); });
async function activarMay(codigo) {
  try {
    const lista = await api.listaMayorista(S.slug, codigo);
    S.may = new Map(lista.map(r => [r.producto_id, r])); S.codigo = codigo || ''; S.pedirCodigo = false; pintar(); toast('💼 Lista mayorista activada');
  } catch (e) { const er = $('#may-err'); if (er) { er.textContent = e.message; er.hidden = false; } else toast(e.message); }
}

const subirCarrito = debounce(async (nombre, wsp) => {
  if (S.previa || S.demo || !S.tienda.carritos_activos || soloDigitos(wsp).length < 8 || !S.cart.length) return;
  try { const T = totales(); await api.guardarCarrito(S.slug, nombre || 'Cliente', wsp, lineas().map(l => ({ n: l.p.nombre, v: l.vr, q: l.qty })), T.total); } catch (e) { }
}, 1500);
on('st-contacto', () => { const f = $('#co-form'); if (f) subirCarrito(f.nombre.value.trim(), f.whatsapp.value.trim()); });

on('st-pedir', async (d, f) => {
  if (S.enviando) return;
  const val = n => f[n] ? String(f[n].value || '').trim() : '';
  const cliente = { nombre: val('nombre'), whatsapp: val('whatsapp'), localidad: val('localidad') };
  ['dni', 'provincia', 'cp', 'nota', 'calle', 'piso', 'referencias'].forEach(k => { if (val(k)) cliente[k] = val(k); });   // v2.39: dirección por partes
  if (envios().length) {
    if (!envioSel()) { $('#co-err').innerHTML = '<div class="err-box">Elegí cómo querés recibir el pedido.</div>'; window.scrollTo(0, 0); return; }
    if (!enZona(envioSel())) { S.env = null; repintarCo(); $('#co-err').innerHTML = '<div class="err-box">La moto / cadete llega solo a CABA y GBA. Elegí otra forma de envío.</div>'; window.scrollTo(0, 0); return; }
    cliente.envio = S.env;
  }
  const items = S.cart.map(l => l.ct ? { producto_id: l.id, variante: '', cantidad: l.qty, talles: l.ct } : { producto_id: l.id, variante: l.vr, cantidad: l.qty });
  if (S.cupon && S.cupon.ok) cliente.cupon = S.cupon.codigo;
  if (S.previa) { $('#co-err').innerHTML = '<div class="ok-box">👁 Vista previa: así lo ve tu cliente. Desde acá no se envían pedidos.</div>'; window.scrollTo(0, 0); return; }
  if (S.demo) { pedidoDemo(cliente); return; }
  const btn = $('#co-go'); S.enviando = true; btn.disabled = true; btn.textContent = 'Enviando…';
  try {
    const r = S.usd ? await api.crearPedidoUsd(S.slug, cliente, items, vista() === 'may' ? 'mayorista' : 'minorista', S.codigo, S.payUsd, S.ref)
      : await api.crearPedido(S.slug, cliente, items, vista() === 'may' ? 'mayorista' : 'minorista', S.codigo, S.pay, S.ref);
    const tk = ticket(r, cliente), link = waLink(normWsp(r.whatsapp), tk);
    if (!S.previa) { const u = { at: Date.now(), items: S.cart.map(l => JSON.parse(JSON.stringify(l))) }; store.set('ult:' + S.slug, u); S.ult = u; }
    S.coMemo = {};
    S.ultimo = { r, tk, link, fly: flyOn() ? [...new Set(S.cart.map(l => l.id))].filter(id => prod(id)).slice(0, 4) : [] }; S.cart = []; S.cupon = null; S.cuponPend = ''; S.cupAuto = false; guardarCarrito(); evento('Purchase', r.moneda === 'USD' ? { value: r.total_usd, currency: 'USD', transaction_id: r.numero || r.id } : { value: r.total, currency: 'ARS', transaction_id: r.numero || r.id });
    if (!S.usd && S.pay === 'link' && S.tienda.mp_activo) {   // link de pago de Mercado Pago (el monto lo calcula el servidor)
      try { S.ultimo.mp = (await api.mpPreferencia(S.slug, r.id)).init_point; } catch (e) { S.ultimo.mpError = e.message; }
    }
    S.vista = 'ok'; pintar(); window.scrollTo(0, 0);
    if (!S.ultimo.mp) { try { window.open(link, '_blank', 'noopener'); } catch (e) { } }
  } catch (e) {
    $('#co-err').innerHTML = `<div class="err-box">${esc(e.message)}</div>`; window.scrollTo(0, 0);
    btn.disabled = false; btn.textContent = 'Confirmar pedido';
  } finally { S.enviando = false; }
});
on('st-copiar', () => copiar(S.ultimo.tk));

// v2.29 · PDF: en la lista por menor se descarga con los precios oficiales; en la mayorista además el revendedor
// arma su propia lista (su precio de compra según cuántas lleva + su % de ganancia, redondeado a $100, con su nombre y WhatsApp)
function gruposPdf(precioDe, conSku) {
  const g = new Map();
  S.prods.filter(p => !p.agotado).forEach(p => { const tr = tramos(p); const l = g.get(p.categoria) || []; l.push({ sku: conSku ? p.sku : '', nombre: p.nombre, variantes: p.variantes, stock: '—', precio: precioDe(p, tr) }); g.set(p.categoria, l); });
  return [...g.entries()].sort((a, b) => String(a[0] || '').localeCompare(String(b[0] || ''))).map(([cat, filas]) => ({ cat, filas: filas.sort((a, b) => a.nombre.localeCompare(b.nombre)) }));
}
const NOTA_PDF_ARS = 'Precios en pesos argentinos, sujetos a cambio sin previo aviso.';
const notaPdf = () => enUsd() ? `Precios en dólares estadounidenses (US$ 1 = ${fmtArs(usdCfg().cot)}, cotización de la tienda), sujetos a cambio sin previo aviso.` : NOTA_PDF_ARS;
function pdfOficial() { const t = S.tienda; imprimir(htmlCatalogo({ nombre: t.nombre, logo: t.logo_url, color: t.color, eslogan: t.eslogan, titulo: vista() === 'may' ? 'Lista mayorista' : 'Lista de precios', grupos: gruposPdf((p, tr) => tr ? tr[1] : +p.precio_1, true), conStock: false, nota: notaPdf() })); }
const redondeo = (u, pct) => Math.ceil(u * (1 + pct / 100) / 100) * 100;
const baseDe = (p, tr, b) => { if (!tr) return +p.precio_1; return nivelEn(tr, b).p; };   // v2.43: el precio llevando b unidades (con la escala de cada producto)
// las cantidades para elegir: las del producto más común de la tienda (x1 · x3 · x6 · x12 o las que eligió)
const basesRev = () => { const c = new Map(); S.prods.forEach(p => { const t = tramos(p); if (hayEsc(t)) { const k = t.L.map(n => n.q).join(','); c.set(k, (c.get(k) || 0) + 1); } }); const m = [...c.entries()].sort((a, b) => b[1] - a[1])[0]; return m ? m[0].split(',').map(Number) : [1]; };
// catálogo PDF con los precios del revendedor: desde el plan Pro (en Gratis queda la lista de precios de la tienda)
const revOk = () => vista() === 'may' && !S.tienda.plan_gratis;
function revCfg() { const c = store.get('rev:' + S.slug, null) || {}, B = basesRev(); return { base: B.includes(+c.base) ? +c.base : (S.tienda.escalas_activas ? B[B.length - 1] : 1), pct: Number.isFinite(+c.pct) && c.pct !== '' ? Math.max(0, Math.min(500, +c.pct)) : 50, nombre: String(c.nombre || '').slice(0, 60), wsp: String(c.wsp || '').slice(0, 30) }; }
function pintarRev() {
  let r = $('#rev-root'); if (!r) { r = document.createElement('div'); r.id = 'rev-root'; document.body.appendChild(r); }
  if (!S.rev) { r.innerHTML = ''; return; }
  const c = S.rev, ej = S.prods.find(p => !p.agotado && tramos(p)) || S.prods.find(p => !p.agotado), tr = ej && tramos(ej), u = ej ? baseDe(ej, tr, c.base) : 0;
  const bases = S.tienda.escalas_activas && S.prods.some(p => { const t = tramos(p); return t && !t.unico; });
  r.innerHTML = `<div class="modal-bg" data-act="rev-bg"><div class="modal rev-m" role="dialog" aria-modal="true" aria-labelledby="rev-t">
    <div class="view-title" id="rev-t" style="margin-bottom:4px">Lista de precios en PDF</div>
    <button type="button" class="btn btn-s" style="width:100%" data-act="rev-oficial">Descargar con los precios de ${esc(S.tienda.nombre)}</button>
    <div class="rev-sep"><span>o</span></div>
    <div class="rev-box"><b class="rev-box-t">${ICO.briefcase}<span>Soy revendedor</span></b><p class="muted">Armá tu propia lista para tus clientes: con tu ganancia sumada, tu nombre y tu WhatsApp. No aparece el nombre de ${esc(S.tienda.nombre)}.</p>
    ${bases ? `<div class="flabel">Tu precio de compra</div><div class="rev-ch" role="group" aria-label="Tu precio de compra">${basesRev().map((n, i, B) => `<button type="button" class="chipf${c.base === n ? ' on' : ''}" data-act="rev-base" data-n="${n}" aria-pressed="${c.base === n}">x${n}${i === B.length - 1 ? '+' : ''}</button>`).join('')}</div>` : ''}
    <label class="flabel" for="rev-pct">Tu ganancia (%)</label><div class="rev-ch"><input id="rev-pct" class="fi rev-pct" type="number" inputmode="numeric" min="0" max="500" step="1" value="${c.pct}" data-change="rev-pct">${[30, 50, 80].map(n => `<button type="button" class="chipf${c.pct === n ? ' on' : ''}" data-act="rev-p" data-n="${n}">+${n}%</button>`).join('')}</div>
    <label class="flabel" for="rev-nom">Tu nombre o el de tu negocio</label><input id="rev-nom" class="fi" maxlength="60" value="${esc(c.nombre)}" placeholder="Ej: Cosmética Sofi" data-change="rev-nom">
    <label class="flabel" for="rev-wsp">Tu WhatsApp (opcional)</label><input id="rev-wsp" class="fi" inputmode="tel" maxlength="30" value="${esc(c.wsp)}" placeholder="Ej: 11 2345 6789" data-change="rev-wsp">
    ${ej ? `<div class="rev-ej" id="rev-ej">Ejemplo · ${esc(ej.nombre)}: lo comprás a <b>${fmt(u)}</b> y en tu lista sale <b>${fmt(redondeo(u, c.pct))}</b> <small class="muted">(redondeado a $100)</small></div>` : ''}
    <button type="button" class="btn btn-p" style="width:100%;margin-top:10px" data-act="rev-gen">${ICO.doc}<span>Generar mi lista en PDF</span></button></div>
    <button type="button" class="btn btn-s" style="margin-top:8px;width:100%" data-act="rev-x">Cerrar</button></div></div>`;
}
function revGuardar() { if (S.rev) store.set('rev:' + S.slug, S.rev); }
function revLeer() { const v = id => { const e = $('#' + id); return e ? e.value : null; }; if (!S.rev) return; const pc = v('rev-pct'); if (pc !== null) S.rev.pct = Math.max(0, Math.min(500, Math.round(+pc || 0))); const n = v('rev-nom'); if (n !== null) S.rev.nombre = n.trim().slice(0, 60); const w = v('rev-wsp'); if (w !== null) S.rev.wsp = w.trim().slice(0, 30); }
function revRepintar(foco) { revLeer(); revGuardar(); pintarRev(); const e = foco && $('#' + foco); if (e) { e.focus(); try { const n = e.value.length; e.setSelectionRange && e.type !== 'number' && e.setSelectionRange(n, n); } catch { /* */ } } }
on('st-pdf', () => { if (!revOk()) return pdfOficial(); S.rev = revCfg(); pintarRev(); const b = $('#rev-root [data-act="rev-oficial"]'); if (b) b.focus(); });
on('rev-oficial', () => { S.rev = null; pintarRev(); pdfOficial(); });
on('rev-base', d => { revLeer(); S.rev.base = +d.n; revRepintar(); });
on('rev-p', d => { revLeer(); S.rev.pct = +d.n; revGuardar(); pintarRev(); });
on('rev-pct', () => revRepintar('rev-pct'));
on('rev-nom', () => { revLeer(); revGuardar(); });
on('rev-wsp', () => { revLeer(); revGuardar(); });
on('rev-gen', () => {
  revLeer(); revGuardar(); const c = S.rev;
  const grupos = gruposPdf((p, tr) => redondeo(baseDe(p, tr, c.base), c.pct), false);
  S.rev = null; pintarRev();
  imprimir(htmlCatalogo({ nombre: c.nombre || 'Lista de precios', logo: '', color: '#334155', eslogan: c.wsp ? 'Pedidos por WhatsApp: ' + c.wsp : '', titulo: 'Lista de precios', grupos, conStock: false, conSku: false, nota: notaPdf() }));
});
on('rev-x', () => { S.rev = null; pintarRev(); });
on('rev-bg', (d, b, e) => { if (e.target === b) { S.rev = null; pintarRev(); } });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.rev) { S.rev = null; pintarRev(); } });
// el ejemplo se actualiza mientras escribe el %, sin repintar (así no pierde el foco)
document.addEventListener('input', e => {
  if (!S.rev || !e.target || e.target.id !== 'rev-pct') return;
  const pct = Math.max(0, Math.min(500, Math.round(+e.target.value || 0))), ej = S.prods.find(p => !p.agotado && tramos(p)) || S.prods.find(p => !p.agotado), box = $('#rev-ej'); if (!ej || !box) return;
  const bs = box.querySelectorAll('b'); if (bs[1]) bs[1].textContent = fmt(redondeo(baseDe(ej, tramos(ej), S.rev.base), pct));
  document.querySelectorAll('#rev-root [data-act="rev-p"]').forEach(b => b.classList.toggle('on', +b.dataset.n === pct));
});
