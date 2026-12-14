// Resultado del negocio: lo que entró, lo que costó lo vendido, gastos, compras, cascada y ganancia neta.
// Más: rentabilidad por categoría, valor del stock, GMROI, productos más rentables, sin rotación, por agotarse y ventas por zona.
import { api } from './api.js';
import { $, esc, fmt, on, toast, confirmar } from './util.js';
import { P, precioArs, can, bloqueo, escalaDe, precioNivel } from './state.js';
import { barras, cascada, animarCifras } from './charts.js';
import { saldo, cobradoDe } from './monto.js';

const R = { per: 'mes', cargado: false, lim: 20, cat: '' };
export const CATS_GASTO = ['Mercadería', 'Envíos y fletes', 'Publicidad', 'Alquiler', 'Servicios', 'Sueldos', 'Comisiones', 'Impuestos', 'Packaging', 'Otros'];
export async function cargarGastos(forzar) {
  if (R.cargado && !forzar) return;
  try { P.gastos = await api.misGastos(); R.cargado = true; } catch (e) { P.gastos = P.gastos || []; R.cargado = true; toast(e.message); }
}
export const gastosCargados = () => R.cargado;
export const resetRes = () => Object.assign(R, { per: 'mes', cargado: false, lim: 20, cat: '' });

const PER = [['mes', 'Este mes'], ['pasado', 'Mes pasado'], ['30', 'Últimos 30 días'], ['anio', 'Este año'], ['todo', 'Todo']];
function rango() {
  const h = new Date(), y = h.getFullYear(), m = h.getMonth();
  if (R.per === 'mes') return [new Date(y, m, 1), new Date(y, m + 1, 1), 1];
  if (R.per === 'pasado') return [new Date(y, m - 1, 1), new Date(y, m, 1), 1];
  if (R.per === '30') { const a = new Date(h); a.setDate(a.getDate() - 29); a.setHours(0, 0, 0, 0); return [a, new Date(h.getTime() + 864e5), 1]; }
  if (R.per === 'anio') return [new Date(y, 0, 1), new Date(y + 1, 0, 1), m + 1];
  return [new Date(2000, 0, 1), new Date(h.getTime() + 864e5), null];
}
function rangoPrev() {
  const h = new Date(), y = h.getFullYear(), m = h.getMonth();
  if (R.per === 'mes') return [new Date(y, m - 1, 1), new Date(y, m, 1), 1];
  if (R.per === 'pasado') return [new Date(y, m - 2, 1), new Date(y, m - 1, 1), 1];
  if (R.per === '30') { const b = new Date(h); b.setDate(b.getDate() - 29); b.setHours(0, 0, 0, 0); const a = new Date(b); a.setDate(a.getDate() - 30); return [a, b, 1]; }
  if (R.per === 'anio') return [new Date(y - 1, 0, 1), new Date(y, 0, 1), m + 1];
  return null;
}
const enRango = (d, [a, b]) => { const x = new Date(d); return x >= a && x < b; };
const fechaG = g => new Date(g.fecha + 'T12:00:00');
const dec1 = n => (Math.round(n * 10) / 10).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function calcEn(rg) {
  const t = P.t, cot = Number(t.cotizacion_usd);
  const prodPor = new Map(P.prods.map(p => [p.id, p]));
  const ped = P.pedidos.filter(o => o.estado !== 'cancelado' && enRango(o.created_at, rg));
  const ids = new Set(ped.map(o => o.id));
  const items = P.items.filter(i => ids.has(i.order_id));
  let costo = 0, sinCosto = 0;
  const porProd = new Map(), porCatRent = new Map();
  for (const i of items) {
    const p = prodPor.get(i.product_id), cat = (p && p.categoria) || 'Otros';
    const cu = i.costo_unitario != null ? Number(i.costo_unitario) : p ? Number(p.costo_usd) * cot : null;
    if (cu == null) sinCosto++;
    const c = (cu || 0) * i.cantidad, vta = Number(i.subtotal); costo += c;
    const k = i.product_id || i.nombre_snapshot, x = porProd.get(k) || { label: i.nombre_snapshot, v: 0, u: 0, venta: 0 };
    x.venta += vta; x.v += vta - c; x.u += i.cantidad; porProd.set(k, x);
    const rc = porCatRent.get(cat) || { label: cat, venta: 0, costo: 0, v: 0, u: 0 };
    rc.venta += vta; rc.costo += c; rc.v += vta - c; rc.u += i.cantidad; porCatRent.set(cat, rc);
  }
  const envios = ped.reduce((s, o) => s + Number(o.envio_costo || 0), 0);
  const ventas = ped.reduce((s, o) => s + Number(o.total_ars), 0) - envios;      // solo productos
  const cobrado = ped.reduce((s, o) => s + cobradoDe(o), 0);   // v2.34: con las señas
  const porCobrar = ped.reduce((s, o) => s + saldo(o), 0);
  const comisiones = ped.reduce((s, o) => s + Number(o.comision_ars || 0), 0);
  const G = (P.gastos || []).filter(g => enRango(fechaG(g), rg));
  const gastos = G.filter(g => g.tipo === 'gasto').reduce((s, g) => s + Number(g.monto), 0);
  const compras = G.filter(g => g.tipo === 'compra').reduce((s, g) => s + Number(g.monto), 0);
  const ingresos = G.filter(g => g.tipo === 'ingreso').reduce((s, g) => s + Number(g.monto), 0);   // v2.30: cargados en Caja
  const fijos = rg[2] ? Number(t.gastos_fijos || 0) * rg[2] : 0;
  const bruta = ventas - costo, neta = bruta - comisiones - gastos - fijos;
  const salidas = gastos + compras + fijos;
  const porCat = new Map(); G.filter(g => g.tipo === 'gasto').forEach(g => porCat.set(g.categoria, (porCat.get(g.categoria) || 0) + Number(g.monto)));
  // zonas: localidad o método de envío
  const zonas = new Map(); ped.forEach(o => { const z = (o.localidad || o.envio_nombre || 'Sin dato').trim() || 'Sin dato'; const x = zonas.get(z) || { v: 0, n: 0 }; x.v += Number(o.total_ars); x.n++; zonas.set(z, x); });
  return { ped, ventas, envios, cobrado, porCobrar, costo, sinCosto, comisiones, gastos, compras, ingresos, fijos, bruta, neta, salidas, G, meses: rg[2],
    margen: ventas > 0 ? Math.round(neta / ventas * 100) : null,
    margenBruto: ventas > 0 ? Math.round(bruta / ventas * 100) : null,
    top: [...porProd.values()].sort((a, b) => b.v - a.v).slice(0, 8),
    rentCat: [...porCatRent.values()].map(x => ({ ...x, pct: x.venta > 0 ? Math.round(x.v / x.venta * 100) : 0 })).sort((a, b) => b.v - a.v).slice(0, 8),
    cats: [...porCat.entries()].map(([label, v]) => ({ label, v, pctV: ventas > 0 ? Math.round(v / ventas * 1000) / 10 : null })).sort((a, b) => b.v - a.v),
    zonas: [...zonas.entries()].map(([label, x]) => ({ label, v: x.v, sub: `${x.n} ped.`, tip: label + ' · ' + x.n + ' pedidos · ' + fmt(x.v) })).sort((a, b) => b.v - a.v).slice(0, 8) };
}

export function calcularResultado() {
  const M = calcEn(rango()), rp = rangoPrev();
  M.prev = rp ? calcEn(rp) : null;
  return M;
}

function stock() {
  const t = P.t, cot = Number(t.cotizacion_usd), con = P.prods.filter(p => p.activo && p.stock != null && p.stock > 0);
  let c = 0, min = 0, may = 0, u = 0;
  for (const p of con) {
    c += Number(p.costo_usd) * cot * p.stock; u += p.stock;
    min += precioNivel(t, p, 1, false, can('escalas')) * p.stock;   // v2.43: respeta el precio de venta fijo
    { const e = escalaDe(t, p.escala || null, p.categoria); may += precioNivel(t, p, p.precio_unico ? 1 : e.niveles[e.niveles.length - 1].q, true, can('escalas')) * p.stock; }   // v2.43: al mejor precio de su escala
  }
  const hace60 = Date.now() - 60 * 864e5, vendidos = new Set();
  const recientes = new Set(P.pedidos.filter(o => o.estado !== 'cancelado' && new Date(o.created_at) >= hace60).map(o => o.id));
  P.items.forEach(i => { if (recientes.has(i.order_id) && i.product_id) vendidos.add(i.product_id); });
  const viejo = p => new Date(p.created_at) < hace60;
  const sinRot = P.prods.filter(p => p.activo && !vendidos.has(p.id) && viejo(p) && (p.stock == null || p.stock > 0));
  const umbral = Math.max(3, Number(t.aviso_stock || 0));
  const agot = P.prods.filter(p => p.activo && p.stock != null && p.stock <= umbral).sort((a, b) => a.stock - b.stock);
  const inmov = sinRot.filter(p => p.stock).reduce((s, p) => s + Number(p.costo_usd) * cot * p.stock, 0);
  return { n: con.length, u, c, min, may, sinRot, agot, umbral, inmov, inmovPct: c > 0 ? Math.round(inmov / c * 100) : 0 };
}

const fmtS = n => n < 0 ? '−' + fmt(-n) : fmt(n);
const fila = (t, v, cls = '', tip = '') => `<div class="srow ${cls}"${tip ? ` title="${esc(tip)}"` : ''}><span>${t}</span><span class="v">${v}</span></div>`;
const deltaRes = (a, b, inv = false) => {
  if (b == null || Math.abs(b) < 1) return '';
  const p = Math.round((a - b) / Math.abs(b) * 100);
  const bueno = inv ? p < 0 : p > 0, malo = inv ? p > 0 : p < 0;
  return ` · <span class="kpi-d ${bueno ? 'pos' : malo ? 'neg' : ''}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p)}%</span>`;
};

function cascadaResultado(M) {
  if (!(M.ventas > 0)) return '<p class="muted">Sin ventas en este período para armar la cascada.</p>';
  const pc = v => Math.round(v / M.ventas * 100);
  const pasos = [
    { label: 'Ventas', v: M.ventas, tipo: 'base', pct: 100, tip: 'Ventas de productos (sin envíos): ' + fmt(M.ventas) },
    { label: 'Costo mercadería', v: M.costo, tipo: 'menos', pct: pc(M.costo), tip: 'Costo de lo vendido: −' + fmt(M.costo) + ' (' + pc(M.costo) + '%)' },
    { label: 'Ganancia bruta', v: M.bruta, tipo: 'sub', pct: pc(M.bruta), tip: 'Margen bruto: ' + fmtS(M.bruta) + ' (' + pc(M.bruta) + '%)' },
  ];
  if (M.comisiones > 0) pasos.push({ label: 'Comisiones', v: M.comisiones, tipo: 'menos', pct: pc(M.comisiones), tip: 'Comisiones a revendedores: −' + fmt(M.comisiones) });
  if (M.gastos > 0) pasos.push({ label: 'Gastos variables', v: M.gastos, tipo: 'menos', pct: pc(M.gastos), tip: 'Gastos cargados: −' + fmt(M.gastos) + ' (' + pc(M.gastos) + '%)' });
  if (M.fijos > 0) pasos.push({ label: 'Gastos fijos', v: M.fijos, tipo: 'menos', pct: pc(M.fijos), tip: 'Gastos fijos de Ajustes: −' + fmt(M.fijos) + ' (' + pc(M.fijos) + '%)' });
  pasos.push({ label: 'Ganancia neta', v: M.neta, tipo: 'tot', pct: pc(M.neta), tip: 'Resultado final: ' + fmtS(M.neta) + ' (' + pc(M.neta) + '%)' });
  return cascada(pasos, fmt);
}

export function vistaResultado() {
  if (!can('resultado')) return bloqueo('Resultado del negocio', 'Tu ganancia real: ventas, costo de la mercadería y gastos del mes.', 'resultado');
  const M = calcularResultado(), S = stock(), hoy = new Date().toISOString().slice(0, 10), pv = M.prev;
  const GL = M.G.filter(g => !R.cat || g.categoria === R.cat);
  const gmroi = S.c > 0 && M.bruta > 0 && M.meses ? (M.bruta / M.meses * 12) / S.c : null;
  animarCifras(`res:${P.t.id}:${R.per}:${R.cat}:${M.ped.length}:${M.G.length}`, '.ps-page');
  return `<div class="seg an-in" role="group" aria-label="Período" style="--st:0;margin-bottom:12px;flex-wrap:wrap">${PER.map(([k, n]) => `<button class="${R.per === k ? 'on' : ''}" data-act="r-per" data-k="${k}">${n}</button>`).join('')}</div>
  <div class="kpis an-in" style="--st:1"><div class="kpi"><small>Vendiste (productos)</small><b data-num="${Math.round(M.ventas)}" data-fmt="ars">${fmt(M.ventas)}</b><i>${M.ped.length} ${M.ped.length === 1 ? 'pedido' : 'pedidos'}${M.envios ? ' · + ' + fmt(M.envios) + ' env.' : ''}${pv ? deltaRes(M.ventas, pv.ventas) : ''}</i></div>
    <div class="kpi"><small>Ganancia neta</small><b class="${M.neta < 0 ? 'neg' : 'pos'}" data-num="${Math.round(M.neta)}" data-fmt="ars">${fmtS(M.neta)}</b><i>${M.margen == null ? 'sin ventas' : M.margen + '% margen neto'}${pv ? deltaRes(M.neta, pv.neta) : ''}</i></div>
    <div class="kpi"><small>Cobrado</small><b data-num="${Math.round(M.cobrado)}" data-fmt="ars">${fmt(M.cobrado)}</b><i>${fmt(M.porCobrar)} por cobrar${pv ? deltaRes(M.cobrado, pv.cobrado) : ''}</i></div>
    <div class="kpi"><small>Salidas (gastos, fijos y compras)</small><b data-num="${Math.round(M.salidas)}" data-fmt="ars">${fmt(M.salidas)}</b><i>${M.G.filter(g => g.tipo !== 'ingreso').length} ${M.G.filter(g => g.tipo !== 'ingreso').length === 1 ? 'mov.' : 'movs.'}${pv ? deltaRes(M.salidas, pv.salidas, true) : ''}</i></div></div>
  <div class="cc an-in" style="--st:2"><h3>Cascada de rentabilidad</h3>${cascadaResultado(M)}</div>
  <div class="grid2 an-in" style="--st:3"><div class="cc"><h3>Estado de resultado</h3>
    ${fila('Ventas de productos', fmt(M.ventas))}
    ${fila('− Costo de lo vendido', fmt(M.costo), '', 'Costo de cada producto al momento de la venta')}
    ${fila('<b>= Ganancia bruta</b>', '<b>' + fmtS(M.bruta) + '</b>' + (M.margenBruto != null ? ` <small class="muted">(${M.margenBruto}%)</small>` : ''))}
    ${M.comisiones ? fila('− Comisiones a revendedores', fmt(M.comisiones)) : ''}
    ${fila('− Gastos cargados', fmt(M.gastos))}
    ${M.fijos ? fila('− Gastos fijos (de Ajustes)', fmt(M.fijos), '', 'El gasto fijo mensual que cargaste en Ajustes, por cada mes del período') : ''}
    ${fila('<b>= Ganancia neta</b>', `<b class="${M.neta < 0 ? 'neg' : 'pos'}">${fmtS(M.neta)}</b>`, 'tot')}
    <p class="hint" style="margin-top:6px">Los envíos cobrados (${fmt(M.envios)}) no cuentan como ganancia: se los pagás al transporte. Las compras de mercadería (${fmt(M.compras)}) tampoco se restan acá, porque el costo de lo vendido ya incluye la mercadería${M.sinCosto ? `. ${M.sinCosto} líneas sin costo conocido (producto borrado)` : ''}.</p></div>
  <div class="cc"><h3>Caja del período</h3>
    ${fila('Entró (pedidos cobrados)', fmt(M.cobrado))}
    ${M.ingresos ? fila('Otros ingresos (cargados en Caja)', fmt(M.ingresos)) : ''}
    ${fila('Salió en compras', fmt(M.compras))}
    ${fila('Salió en gastos' + (M.fijos ? ' y fijos' : ''), fmt(M.gastos + M.fijos))}
    ${M.comisiones ? fila('Comisiones', fmt(M.comisiones)) : ''}
    ${fila('<b>Diferencia</b>', `<b class="${M.cobrado + M.ingresos - M.compras - M.gastos - M.fijos - M.comisiones < 0 ? 'neg' : 'pos'}">${fmtS(M.cobrado + M.ingresos - M.compras - M.gastos - M.fijos - M.comisiones)}</b>`, 'tot')}
    <p class="hint" style="margin-top:6px">Es la plata que entró menos la que salió. Si compraste mercadería para stock, la caja baja aunque el negocio gane.</p>
    <button class="btn btn-s btn-sm" style="margin-top:8px" data-act="p-tab" data-k="caja">Ver caja día por día</button></div></div>
  <div class="cc an-in" style="--st:4"><h3>Cargar gasto o compra</h3><div id="gm"></div>
    <form data-submit="r-gasto" class="gasto-f">
      <div class="seg" role="group" aria-label="Tipo"><label><input type="radio" name="tipo" value="gasto" checked> Gasto</label><label><input type="radio" name="tipo" value="compra"> Compra de mercadería</label></div>
      <div class="row2"><div class="fg"><label class="flabel" for="g-con">Concepto</label><input class="fi" id="g-con" name="concepto" maxlength="120" required placeholder="Ej: Publicidad en Instagram"></div>
      <div class="fg"><label class="flabel" for="g-mon">Monto $</label><input class="fi" id="g-mon" name="monto" type="number" min="1" step="any" required inputmode="decimal"></div></div>
      <div class="row2"><div class="fg"><label class="flabel" for="g-cat">Categoría</label><select class="fi" id="g-cat" name="categoria">${CATS_GASTO.map(c => `<option>${c}</option>`).join('')}</select></div>
      <div class="fg"><label class="flabel" for="g-fec">Fecha</label><input class="fi" id="g-fec" name="fecha" type="date" value="${hoy}" max="${hoy}" required></div></div>
      <div class="row2"><div class="fg"><label class="flabel" for="g-prov">Proveedor (opcional)</label><input class="fi" id="g-prov" name="proveedor" maxlength="80"></div>
      <div class="fg"><span class="flabel">¿Cómo lo pagaste?</span><div class="seg" role="radiogroup" aria-label="Medio"><label><input type="radio" name="medio" value="efectivo" checked> Efectivo</label><label><input type="radio" name="medio" value="transferencia"> Transferencia</label></div></div></div>
      <button class="btn btn-p btn-sm" type="submit">Guardar</button></form></div>
  <div class="grid2 an-in" style="--st:5"><div class="cc"><h3>Gastos por categoría</h3>${barras(M.cats.map(c => ({ label: c.label, v: c.v, sub: c.pctV != null ? dec1(c.pctV) + '% vtas' : '', tip: c.label + ' · ' + fmt(c.v) + (c.pctV != null ? ' · ' + dec1(c.pctV) + '% de ventas' : '') })), fmt, 'neg')}</div>
  <div class="cc"><h3>Movimientos ${R.cat ? '· ' + esc(R.cat) + ' <button class="tag" data-act="r-cat" data-c="">✕</button>' : ''}</h3>
    ${GL.slice(0, R.lim).map(g => `<div class="srow"><span>${esc(g.concepto)}<br><small class="muted">${g.tipo === 'compra' ? 'Compra' : g.tipo === 'ingreso' ? 'Ingreso' : 'Gasto'} · ${fechaG(g).toLocaleDateString('es-AR')} · <button class="linkb" data-act="r-cat" data-c="${esc(g.categoria)}">${esc(g.categoria)}</button>${g.proveedor ? ' · ' + esc(g.proveedor) : ''}</small></span><span style="display:flex;gap:6px;align-items:center"><span class="v${g.tipo === 'ingreso' ? ' pos' : ''}">${g.tipo === 'ingreso' ? '+' : ''}${fmt(g.monto)}</span><button class="btn btn-s btn-sm" data-act="r-del" data-id="${g.id}" aria-label="Borrar ${esc(g.concepto)}">✕</button></span></div>`).join('') || '<p class="muted">Sin gastos ni compras en este período.</p>'}
    ${GL.length > R.lim ? `<button class="btn btn-s btn-sm" data-act="r-mas">Ver más (${GL.length - R.lim})</button>` : ''}</div></div>
  <div class="grid2 an-in" style="--st:6"><div class="cc"><h3>Rentabilidad por categoría</h3>${barras(M.rentCat.map(x => ({ label: x.label, v: Math.max(0, x.v), sub: x.pct + '% mg', tip: `${x.label} · venta ${fmt(x.venta)} · costo ${fmt(x.costo)} · ganancia ${fmtS(x.v)} (${x.pct}% margen)` })), fmt, 'pos')}</div>
  <div class="cc"><h3>Más rentables</h3>${barras(M.top.map(x => ({ label: x.label, v: Math.max(0, x.v), sub: x.venta > 0 ? Math.round(x.v / x.venta * 100) + '% mg' : '', tip: x.label + ' · ' + x.u + ' u. · ganancia ' + fmt(x.v) + ' de ' + fmt(x.venta) })), fmt, 'pos')}</div></div>
  <div class="cc an-in" style="--st:7"><h3>Ventas por zona</h3>${barras(M.zonas, fmt, 'teal')}</div>
  <div class="cc an-in" style="--st:7"><h3>Valor y eficiencia del stock</h3>${S.n ? `<div class="kpis kpis3"><div class="kpi"><small>Al costo</small><b>${fmt(S.c)}</b><i>${S.u} unidades · ${S.n} productos</i></div><div class="kpi"><small>A precio minorista</small><b>${fmt(S.min)}</b><i>si vendés todo al público</i></div>${P.t.modalidad !== 'minorista' ? `<div class="kpi"><small>A precio mayorista x12</small><b>${fmt(S.may)}</b><i>vendiendo por cantidad</i></div>` : ''}<div class="kpi"><small>Capital inmovilizado (60+ d)</small><b class="${S.inmovPct >= 30 ? 'neg' : ''}">${fmt(S.inmov)}</b><i>${S.inmovPct}% del stock al costo</i></div>${gmroi != null ? `<div class="kpi" title="Ganancia bruta anualizada dividida por el valor del stock al costo"><small>Retorno sobre stock (GMROI)</small><b class="${gmroi >= 2 ? 'pos' : ''}">${dec1(gmroi)}×</b><i>por cada $1 en stock al año</i></div>` : ''}</div>` : '<p class="muted">Cargá el stock en tus productos para ver cuánto vale tu mercadería.</p>'}</div>
  <div class="grid2 an-in" style="--st:8"><div class="cc"><h3>Por agotarse (${S.umbral} o menos)</h3>${S.agot.slice(0, 8).map(p => `<div class="srow" data-act="p-editar" data-id="${p.id}" role="button" tabindex="0" style="cursor:pointer"><span>${esc(p.nombre)}</span><span class="v ${p.stock <= 0 ? 'neg' : ''}">${p.stock <= 0 ? 'agotado' : p.stock}</span></div>`).join('') || '<p class="muted">Sin alertas (o sin control de stock).</p>'}</div>
  <div class="cc"><h3>Sin ventas en 60 días</h3>${S.sinRot.length ? `<p class="hint" style="margin-bottom:6px">${S.sinRot.length} productos${S.inmov ? ' · ' + fmt(S.inmov) + ' inmovilizados al costo (' + S.inmovPct + '%)' : ''}. Probá una oferta o un combo.</p>` + S.sinRot.slice(0, 8).map(p => `<div class="srow" data-act="p-editar" data-id="${p.id}" role="button" tabindex="0" style="cursor:pointer"><span>${esc(p.nombre)}</span><span class="v">${p.stock != null ? p.stock + ' u.' : ''}</span></div>`).join('') : '<p class="muted">Todo lo que tiene más de 60 días se vendió al menos una vez.</p>'}</div></div>`;
}

on('r-per', d => { R.per = d.k; R.lim = 20; P.repintar(); });
on('r-cat', d => { R.cat = R.cat === d.c || !d.c ? '' : d.c; P.repintar(); });
on('r-mas', () => { R.lim += 40; P.repintar(); });
on('r-gasto', async (d, f) => {
  const fd = new FormData(f), b = f.querySelector('button[type=submit]');
  const g = { tenant_id: P.t.id, tipo: fd.get('tipo') === 'compra' ? 'compra' : 'gasto', concepto: String(fd.get('concepto') || '').trim(), monto: Math.round(Number(fd.get('monto')) * 100) / 100,
    categoria: fd.get('tipo') === 'compra' ? 'Mercadería' : String(fd.get('categoria') || 'Otros'), fecha: fd.get('fecha'), proveedor: String(fd.get('proveedor') || '').trim() || null };
  if (fd.get('medio')) g.medio = fd.get('medio') === 'transferencia' ? 'transferencia' : 'efectivo';   // v2.30 (Caja)
  if (!g.concepto || !(g.monto > 0)) { $('#gm').innerHTML = '<div class="err-box">Completá el concepto y un monto mayor a cero.</div>'; return; }
  b.disabled = true;
  try { await api.guardarGasto(null, g); await cargarGastos(true); toast('Guardado'); P.repintar(); }
  catch (e) { b.disabled = false; $('#gm').innerHTML = `<div class="err-box">${esc(e.message)}</div>`; }
});
on('r-del', async (d, b) => {
  if (!confirmar(b, '¿Borrar?')) return;
  try { await api.borrarGasto(d.id); P.gastos = P.gastos.filter(g => g.id !== d.id); P.repintar(); } catch (e) { toast(e.message); }
});
