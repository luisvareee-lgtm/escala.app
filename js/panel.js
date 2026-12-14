// Panel del comerciante (shell + productos + pedidos + carritos). Los demás módulos viven en archivos propios.
import { api, modoEquipo } from './api.js';
import { usuariosHtml, resetUsuarios, catalogoEquipo, deRol, rolNombre, sinAccesoHtml, ROLES } from './usuarios.js';
import { $, esc, fmt, on, toast, copiar, normWsp, waLink, store, confirmar } from './util.js';
import { P, can, aviso, bloqueo, usarFlyer, flyersUsados, FLYERS_GRATIS, planEf, PLAN_NOMBRE, precioArs, limiteProductos, idsEnCupo, pausarFueraDeCupo, limiteDe, escalaDe, escalaProd, preciosPropios, precioNivel, escalasPropias, cantidades } from './state.js';
import { vistaResumen, refrescarStats } from './dash.js';
import { vistaImportar, resetImp } from './imp_ui.js';
import { vistaCatalogo } from './catalogo.js';
import { vistaPrecios } from './precios.js';
import { vistaEquipo } from './equipo.js';
import { vistaAjustes, resetAj, NIV_DEF, modoDe, escalasForm, resetEscalas } from './ajustes.js';
import { redimensionar } from './img.js';
import { fichaDesdeEnlace, promptFoto, limpiarNombre } from './webprov.js';
import { vistaPedidos, modalPedido, resetPed } from './pedidos.js';
import { modalMensajes } from './mensajes.js';
import { estrenoHtml, quizasEstreno, esEjemplo } from './estreno.js';
import { vistaResultado, cargarGastos, resetRes, gastosCargados } from './resultado.js';
import { vistaCaja, resetCaja } from './caja.js';
import { vistaPresupuestos, resetPresu, cargarPresupuestos, presusCargados } from './presupuestos.js';
import { resetDis } from './diseno.js';
import { vistaInteligente, avisosInteligentes, resetInt, irIA } from './inteligencia.js';
import { auditorViejo } from './auditor.js';
import { guiaHtml, ayudaHtml, arranqueHtml } from './guia.js';
import { urlTiendaDe, MARCA } from './marca.js';
import { planesHtml, avisoPlan } from './planes.js';
import { demoPendienteHtml, filasDemo, descartarDemo } from './demo.js';
import { buscarMaestro, nombreDe, claveM, decidir, conMarca, maestroError } from './maestro.js';
import { maeMasivoHtml, sinDescripcion } from './mae_masivo.js';
import { hayPromo, promoSecHtml, promoDe, promoChip, usarPrecio, propiaDe } from './promo_ui.js';
import { vistaTiendaTab, trasPintarTienda, irSeccion, resetTT } from './tienda_tab.js';
import { promosModal, usarPrecioPromo } from './promos_hub.js';
import { abrirFlyer, completarDesc } from './flyer.js';
import { recepcionModal } from './recepcion.js';
import { activarApp, instalarHtml } from './instalar.js';
import { vistaProductos, setAyudas, modalMasivo, modalBorrar, resetProd, limpiarSel } from './productos.js';
import { vistaAdmin, resetAdmin, esAdmin, chipPlan, sugerirHtml } from './fundadores.js';
import { avisosHtml, resetAvisos } from './avisos.js';
import { seMuestra, vistaSimple, vistaCard, tipVistaHtml, escondidas } from './vista.js';
import { initTalles, tallesHtml, tallesDatos, presetsHtml, parseVars, resumenTalles, guiaCardHtml, campoVar } from './talles.js';
import { RUBROS, rubroDe } from './rubro.js';

const Q = { q: '', lim: 60, filtro: 'todos', pq: '', stop: null, fly: null, sbq: '', sbMob: false, prevTab: '' };
let salirFn = () => { };
export const setSalir = f => { salirFn = f; };
const urlTienda = () => urlTiendaDe(P.t.slug);

// v2.56 · Iconografía SVG monocromática (15px, trazo 1.6) para el panel retráctil
const pSvg = (d, sz = 15) => `<svg class="ps-ico" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const PICO = {
  resumen: pSvg('<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>'),
  productos: pSvg('<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>'),
  pedidos: pSvg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>'),
  presupuestos: pSvg('<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>'),
  caja: pSvg('<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>'),
  asistente: pSvg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M4.93 4.93l2.12 2.12m9.9 9.9 2.12 2.12M2 12h3m14 0h3M4.93 19.07l2.12-2.12m9.9-9.9 2.12-2.12"/>'),
  precios: pSvg('<polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/>'),
  resultado: pSvg('<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>'),
  equipo: pSvg('<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'),
  carritos: pSvg('<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>'),
  tienda: pSvg('<path d="M3 9l2-5h14l2 5"/><path d="M3 9v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9"/><path d="M9 21v-7h6v7"/>'),
  ajustes: pSvg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
  admin: pSvg('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>'),
  sidebar: pSvg('<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/>'),
  search: pSvg('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>', 14),
  plus: pSvg('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>', 14),
  external: pSvg('<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>', 14),
  help: pSvg('<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>'),
  logout: pSvg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>'),
  menu: pSvg('<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>'),
  sun: pSvg('<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'),
  moon: pSvg('<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>'),
  upload: pSvg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>', 14),
  doc: pSvg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>', 14),
  image: pSvg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>', 14),
  book: pSvg('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>', 14),
  spark: pSvg('<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>', 14),
  layers: pSvg('<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>', 14),
  close: pSvg('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', 15),
  chev: pSvg('<polyline points="6 9 12 15 18 9"/>', 13),
  work: pSvg('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>', 15)
};

const TABS_BASE = [
  ['resumen', 'Resumen'], ['productos', 'Productos'], ['pedidos', 'Pedidos'],
  ['presupuestos', 'Presupuestos'], ['caja', 'Caja'], ['asistente', 'Asistente'],
  ['precios', 'Precios'], ['resultado', 'Resultado'], ['equipo', 'Revendedores'],
  ['carritos', 'Carritos'], ['tienda', 'Tienda'], ['ajustes', 'Ajustes']
];
const TABS_ADMIN = [['admin', 'Admin']];
const TAB_SUB = {
  resumen: 'Indicadores clave y actividad reciente de tu tienda.',
  productos: 'Catálogo, costos, escalas de precio y stock.',
  pedidos: 'Seguimiento de órdenes, cobros y entregas.',
  presupuestos: 'Cotizaciones enviadas y conversión a pedido.',
  caja: 'Movimientos diarios por medio de pago.',
  asistente: 'Seguimiento de clientes, cobranzas y reposición.',
  precios: 'Proveedores, referencias de mercado y ajuste masivo.',
  resultado: 'Ingresos, gastos operativos y margen neto.',
  equipo: 'Enlaces de atribución y comisiones de revendedores.',
  carritos: 'Pedidos sin finalizar disponibles para seguimiento.',
  tienda: 'Portada, cobros, envíos y diseño público.',
  ajustes: 'Cotización, escalas de precio, equipo e integraciones.',
  admin: 'Tiendas, pruebas, fundadores y catálogo maestro.'
};
const SB_OPER = ['resumen', 'pedidos', 'productos', 'tienda'];
const SB_WORK = ['presupuestos', 'caja', 'asistente', 'resultado', 'precios', 'equipo', 'carritos'];
const SB_SYS = ['ajustes', 'admin'];
const wsAbierto = () => {
  const g = store.get('ps:ws', null);
  return g === null ? !vistaSimple() : g === true;
};
// v2.35 · alguien del equipo ve solo las secciones de su rol (sin vista simple ni "Más herramientas")
const tabs = () => P.miembro ? TABS_BASE.filter(([k]) => deRol(k)) : (P.esAdmin ? TABS_BASE.concat(TABS_ADMIN) : TABS_BASE).filter(([k]) => seMuestra(k));
const todasTabs = () => P.miembro ? TABS_BASE.filter(([k]) => deRol(k)) : P.esAdmin ? TABS_BASE.concat(TABS_ADMIN) : TABS_BASE;
const nuevosCount = () => P.pedidos.filter(o => (o.etapa || 'nuevo') === 'nuevo' && o.estado !== 'cancelado').length;
const nuevos = () => nuevosCount() > 0;
const sbCol = () => store.get('ps:col', false) === true;
const panelTema = () => store.get('ps:tema', 'dark') === 'light' ? 'light' : 'dark';

// v2.33: este navegador es del dueño de la tienda → sus visitas no suman en las estadísticas (cookie sin datos personales,
// compartida con los subdominios de las tiendas: nombre.eskalapp.com)
function marcarDueno(slug) {
  try {
    const d = String(MARCA.DOMINIO || '').toLowerCase(), h = location.hostname.toLowerCase();
    const dom = d && (h === d || h.endsWith('.' + d)) ? '; domain=' + d : '';
    document.cookie = 'esk_dueno=' + encodeURIComponent(slug) + dom + '; path=/; max-age=31536000; samesite=lax' + (location.protocol === 'https:' ? '; secure' : '');
  } catch (e) { }
}
export async function mostrarPanel(app) {
  app.innerHTML = '<div class="page center" style="padding-top:80px"><span class="spin"></span></div>';
  try { P.t = await api.miTienda(); } catch (e) { app.innerHTML = `<div class="page"><div class="err-box">${esc(e.message)}</div></div>`; return; }
  P.miembro = null; modoEquipo(null); resetUsuarios();
  if (!P.t) {
    // v2.35 · sin tienda propia: ¿es parte de un equipo? (si la invitaron con este email, se une sola)
    let m = null; try { m = await api.equipoPanel(); } catch (e) { m = null; }
    if (!m) return 'sin-tienda';
    if (m.pausado || m.sin_plan) { app.innerHTML = sinAccesoHtml(m); return 'equipo'; }
    P.miembro = { rol: m.rol, nombre: m.nombre || '', email: m.email || '' }; P.t = m.t; modoEquipo(m.rol);
  }
  activarApp(); marcarDueno(P.t.slug);
  P.esAdmin = await esAdmin(); resetAdmin();
  // #/panel?tab=pedidos abre directo esa sección (lo usa el aviso de pedido nuevo)
  const qs = new URLSearchParams(location.hash.split('?')[1] || ''), qt = qs.get('tab'), qp = qs.get('pedido');
  Object.assign(P, { tab: todasTabs().some(t => t[0] === qt) ? qt : P.miembro ? todasTabs()[0][0] : 'resumen', modal: null }); Object.assign(Q, { q: '', lim: 60, filtro: 'todos', pq: '' }); resetProd(); resetAj(); resetImp(); resetPed(); resetRes(); resetCaja(); resetPresu(); P.presus = []; resetDis(); resetInt(); irIA(qs.get('ia')); resetAvisos(); P.gastos = [];
  P.repintar = pintar; P.recargarPedidos = recargarPedidos; P.flyerDe = flyerDe; P.irSeccion = irSeccion; Q.fly = null; resetTT();
  setAyudas({ precioDe: p => { const pr = preciosDe(p.costo_usd, p.margen_override, p); return precioFinal(p, P.t.modalidad === 'mayorista' ? pr[1] : pr.min); }, flyerDe, fila: filaProd, abrirCombo });
  // v2.30: precios de lista de un producto (presupuestos): al público y por cantidad (L = niveles de su escala), con combo y oferta
  P.preciosProd = p => finales(p, preciosDe(p.costo_usd, p.margen_override, p));
  usarPrecioPromo(p => { const pr = preciosDe(p.costo_usd, p.margen_override, p); return precioFinal(p, pr.min); });   // promos: precio al público
  // v2.35 · Ventas y Depósito no tienen costos: usan los precios de venta que manda la base
  if (P.miembro && P.miembro.rol !== 'admin') P.preciosProd = p => { const a = +p.precio_1 || 0, o = { 1: a, 3: +(p.precio_3 ?? a), 6: +(p.precio_6 ?? a), 12: +(p.precio_12 ?? a), min: a };
    o.L = Array.isArray(p.niveles) && p.niveles.length ? p.niveles.map(n => ({ q: +n.q, p: +n.p, n: n.n || null })) : [1, 3, 6, 12].filter((q, i, A) => i === 0 || o[q] < o[A[i - 1]]).map(q => ({ q, p: o[q] }));
    o.L.forEach(n => { o[n.q] = n.p; }); o.top = o.L[o.L.length - 1]; return o; };
  await cargar();
  if (P.tab === 'caja' || P.tab === 'resultado') await cargarGastos(); if (P.tab === 'presupuestos') await cargarPresupuestos();
  if (qp) { const o = P.pedidos.find(x => x.id === qp); if (o) { P.tab = 'pedidos'; P.modal = { tipo: 'ped', o, items: P.items.filter(i => i.order_id === o.id) }; } }
  // v2.48 · recién creada la tienda: directo a "Subí tu lista" (una sola vez, si todavía tiene solo los de ejemplo)
  let altaImp = 0; try { altaImp = Number(localStorage.getItem('alta:importar')) || 0; localStorage.removeItem('alta:importar'); } catch (e) { }
  if (altaImp && Date.now() - altaImp < 10 * 6e4 && !P.miembro && !qp && !P.prods.some(p => !esEjemplo(p))) { P.tab = 'productos'; resetImp(); P.modal = { tipo: 'imp' }; }
  if (Q.stop) Q.stop();
  Q.stop = api.escucharPedidos(P.t.id, async () => { toast('Pedido nuevo'); await recargarPedidos(); if (P.modal || document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { Q.pendiente = true; return; } pintar(); });
  pintar();
}
async function cargar() {
  if (P.miembro) {   // v2.35 · el equipo carga solo lo de su rol (productos y renglones sin costos para Ventas y Depósito)
    const r = await Promise.allSettled([api.misProductos(), api.pedidosTodos(), api.itemsTodos()]);
    [P.prods, P.pedidos, P.items] = r.map(x => x.value || []);
    Object.assign(P, { carritos: [], revs: [], provs: [], uso: {}, promos: null, cupones: null });
    const f = r.find(x => x.status === 'rejected'); if (f) toast(f.reason.message);
    return;
  }
  const r = await Promise.allSettled([api.misProductos(), api.pedidosTodos(), api.itemsTodos(), api.misCarritos(), api.misRevendedores(), api.misProveedores(), api.usoHerramientas()]);
  [P.prods, P.pedidos, P.items, P.carritos, P.revs, P.provs, P.uso] = r.map(x => x.value || []);
  if (Array.isArray(P.uso)) P.uso = {};
  const f = r.find(x => x.status === 'rejected'); if (f) toast(f.reason.message);
  // v2.26: Promociones y cupones (null = la base todavía no tiene la migración 21)
  const [pr, cu] = await Promise.allSettled([api.misPromos(), api.misCupones()]);
  P.promos = pr.status === 'fulfilled' ? pr.value || [] : null; P.cupones = cu.status === 'fulfilled' ? cu.value || [] : null;
}
async function recargarPedidos() { try { [P.pedidos, P.items] = await Promise.all([api.pedidosTodos(), api.itemsTodos()]); P.t = await api.miTienda() || P.t; P.prods = await api.misProductos(); } catch (e) { } }

function tabLabel(k) {
  const f = todasTabs().find(x => x[0] === k);
  return f ? f[1] : 'Panel';
}

function sidebarNavHtml() {
  const all = new Map(todasTabs()), q = String(Q.sbq || '').toLowerCase().trim();
  const nPed = nuevosCount(), nCar = Array.isArray(P.carritos) ? P.carritos.filter(c => !c.recontactado).length : 0;
  const coincide = k => !q || (all.get(k) || '').toLowerCase().includes(q) || (TAB_SUB[k] || '').toLowerCase().includes(q);
  const btnItem = (k, extraCls = '', idx = null) => {
    const nom = all.get(k), on_ = P.tab === k;
    const cnt = k === 'pedidos' && nPed ? nPed : k === 'carritos' && nCar ? nCar : 0;
    const st = idx != null ? ` style="--i:${idx}"` : '';
    return `<button type="button" class="ps-it${on_ ? ' on' : ''}${extraCls ? ' ' + extraCls : ''}"${st} role="tab" aria-selected="${on_}" data-act="p-tab" data-k="${k}" data-sbtip="${esc(nom)}" title="${esc(nom)}">${PICO[k] || ''}<span class="ps-it-tx">${esc(nom)}</span>${cnt ? `<span class="ps-cnt${k === 'pedidos' ? ' ps-cnt-live' : ''}" aria-label="${cnt} pendientes">${cnt}</span>` : ''}</button>`;
  };
  let html = '';
  const oper = SB_OPER.filter(k => all.has(k) && coincide(k));
  if (oper.length) {
    html += `<div class="ps-grp"><div class="ps-glbl">Operación</div>${oper.map(k => btnItem(k)).join('')}</div>`;
  }
  const workAll = SB_WORK.filter(k => all.has(k));
  const work = workAll.filter(coincide);
  if (work.length) {
    const enWork = workAll.includes(P.tab);
    const abierto = !!q || enWork || wsAbierto();
    const ocultas = !P.miembro && escondidas().length > 0;
    html += `<div class="ps-grp ps-drop${abierto ? ' open' : ''}" id="ps-work-drop">
      <button type="button" class="ps-drop-hd${enWork && !abierto ? ' on' : ''}" data-act="ps-ws-toggle" aria-expanded="${abierto}" aria-controls="ps-work-list" data-sbtip="Espacio de trabajo" title="Espacio de trabajo">
        <span class="ps-drop-ico">${PICO.work}</span>
        <span class="ps-drop-tx">Espacio de trabajo</span>
        <span class="ps-drop-n">${work.length}</span>
        <span class="ps-drop-ch">${PICO.chev}</span>
      </button>
      <div class="ps-drop-body" id="ps-work-list">
        <div class="ps-drop-in">
          ${work.map((k, idx) => btnItem(k, 'ps-it-sub', idx)).join('')}
          ${ocultas && !q ? `<button type="button" class="ps-it ps-it-sub ps-it-pin" style="--i:${work.length}" data-act="vista-set" data-v="completa" title="Mantener abierto siempre">${PICO.layers}<span class="ps-it-tx">Fijar siempre abierto</span></button>` : ''}
        </div>
      </div>
    </div>`;
  }
  if (q) {
    const sysQ = SB_SYS.filter(k => all.has(k) && coincide(k));
    if (sysQ.length) {
      html += `<div class="ps-grp"><div class="ps-glbl">Sistema</div>${sysQ.map(k => btnItem(k)).join('')}</div>`;
    }
  }
  return html || '<p class="ps-empty">Sin secciones con ese nombre.</p>';
}

function sidebarSysHtml() {
  const all = new Map(todasTabs());
  const sys = SB_SYS.filter(k => all.has(k));
  if (!sys.length) return '';
  return `<div class="ps-sys" aria-label="Configuración y sistema">
    <div class="ps-glbl ps-glbl-sys">Sistema</div>
    ${sys.map(k => {
      const nom = all.get(k), on_ = P.tab === k;
      return `<button type="button" class="ps-it ps-it-sys${on_ ? ' on' : ''}" role="tab" aria-selected="${on_}" data-act="p-tab" data-k="${k}" data-sbtip="${esc(nom)}" title="${esc(nom)}">${PICO[k] || ''}<span class="ps-it-tx">${esc(nom)}</span></button>`;
    }).join('')}
  </div>`;
}

function sidebarHtml(t) {
  const ini = esc(String(t.nombre || 'E').trim().charAt(0).toUpperCase());
  const col = sbCol();
  return `<aside class="ps-side" aria-label="Navegación del panel">
    <div class="ps-brand">
      <div class="ps-ws" title="${esc(t.nombre)}">
        ${t.logo_url ? `<img class="ps-logo" src="${esc(t.logo_url)}" alt="">` : `<span class="ps-mono" aria-hidden="true">${ini}</span>`}
        <span class="ps-ws-nm">${esc(t.nombre)}</span>
      </div>
      <button type="button" class="ps-col-btn" data-act="ps-col" aria-expanded="${!col}" aria-label="${col ? 'Expandir barra lateral' : 'Retraer barra lateral'}" title="${col ? 'Expandir (Ctrl+B)' : 'Retraer (Ctrl+B)'}">${PICO.sidebar}</button>
      <button type="button" class="ps-mob-x" data-act="ps-mob-cerrar" aria-label="Cerrar menú">${PICO.close}</button>
    </div>
    <div class="ps-srch-w">${PICO.search}<input class="ps-srch" id="ps-sbq" type="search" value="${esc(Q.sbq || '')}" placeholder="Ir a sección…" data-input="ps-sbq" aria-label="Filtrar secciones" autocomplete="off"></div>
    <nav class="ps-nav" id="ps-nav" role="tablist" aria-orientation="vertical">${sidebarNavHtml()}</nav>
    ${sidebarSysHtml()}
    <div class="ps-foot">
      ${P.miembro
        ? `<div class="ps-plan ps-plan-ro" title="Tu rol en el equipo">${PICO.equipo}<span class="ps-it-tx">${esc(rolNombre(P.miembro.rol))}</span></div>`
        : `<button type="button" class="ps-it ps-plan" data-act="p-planes" data-sbtip="${esc(chipPlan(t))}" title="Ver planes">${PICO.spark}<span class="ps-it-tx">${esc(chipPlan(t))}</span></button>`}
      <button type="button" class="ps-it" data-act="p-ayuda" data-sbtip="Ayuda" title="Ayuda">${PICO.help}<span class="ps-it-tx">Ayuda</span></button>
      <button type="button" class="ps-it ps-it-out" data-act="p-salir" data-sbtip="Salir" title="Cerrar sesión">${PICO.logout}<span class="ps-it-tx">Salir</span></button>
    </div>
  </aside><div class="ps-bd" data-act="ps-mob-cerrar" aria-hidden="true"></div>`;
}

function pintar() {
  // v2.30: si se llegó a Caja, Resultado o Presupuestos desde la ayuda o la guía, se cargan sus datos y se vuelve a pintar
  if ((P.tab === 'caja' || P.tab === 'resultado') && !gastosCargados()) cargarGastos().then(pintar);
  if (P.tab === 'presupuestos' && !presusCargados()) cargarPresupuestos().then(pintar);
  if (P.miembro && !deRol(P.tab)) { P.tab = todasTabs()[0][0]; P.modal = null; }
  const t = P.t, col = sbCol(), tema = panelTema(), nomTab = tabLabel(P.tab), subTab = TAB_SUB[P.tab] || '';
  const tabCambio = Q.prevTab && Q.prevTab !== P.tab; Q.prevTab = P.tab;
  const cuerpo = P.miembro && P.tab === 'resumen' ? vistaResumen(urlTienda()) : P.miembro && P.tab === 'productos' && P.miembro.rol !== 'admin' ? catalogoEquipo() : { resumen: () => tipVistaHtml() + demoPendienteHtml() + arranqueHtml(urlTienda()) + guiaHtml(urlTienda()) + avisosInteligentes() + vistaResumen(urlTienda()), asistente: vistaInteligente, productos, pedidos: () => avisosHtml('pedidos') + vistaPedidos(), resultado: vistaResultado, caja: vistaCaja, presupuestos: vistaPresupuestos, precios: vistaPrecios, equipo: vistaEquipo, carritos, tienda: vistaTiendaTab, ajustes: () => vistaCard() + vistaAjustes() + usuariosHtml() + guiaCardHtml() + avisosHtml('ajustes') + instalarHtml(), admin: () => P.esAdmin ? vistaAdmin() : vistaResumen(urlTienda()) }[P.tab]();
  const foco = document.activeElement && document.activeElement.id;
  $('#root').innerHTML = `<div id="app" class="panel-shell${col ? ' sb-col' : ''}${Q.sbMob ? ' sb-mob-open' : ''}" data-panel-theme="${tema}">
    ${sidebarHtml(t)}
    <div class="ps-wrap">
      <header class="ps-top">
        <div class="ps-top-l">
          <button type="button" class="ps-icon-btn ps-mob-btn" data-act="ps-mob" aria-label="Abrir menú">${PICO.menu}</button>
          <nav class="ps-crumb" aria-label="Ubicación"><span>${esc(t.nombre)}</span><span class="ps-sep" aria-hidden="true">›</span><b>${esc(nomTab)}</b></nav>
        </div>
        <div class="ps-top-r">
          <button type="button" class="ps-icon-btn" data-act="ps-tema" aria-label="${tema === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}" title="${tema === 'dark' ? 'Tema claro' : 'Tema oscuro'}">${tema === 'dark' ? PICO.sun : PICO.moon}</button>
          <button type="button" class="ps-store-btn" data-act="p-ver-tienda" title="Abrir tu tienda pública"><span>Ver tienda</span>${PICO.external}</button>
        </div>
      </header>
      <main class="ps-main">
        <div class="page wide ps-page${tabCambio ? ' ps-view-in' : ''}">
          <header class="ps-head">
            <h1>${esc(nomTab)}</h1>
            ${subTab ? `<p>${esc(subTab)}</p>` : ''}
          </header>
          ${P.miembro ? '' : avisoPlan()}${cuerpo}
        </div>
      </main>
    </div>
    ${navMovil()}
    <button id="ayuda-fab" data-act="p-ayuda" aria-label="Ayuda">${PICO.help}<span>Ayuda</span></button>
  </div>${P.modal ? modal() : ''}`;
  if (foco) { const n = document.getElementById(foco); if (n && n.focus) { n.focus(); try { n.setSelectionRange(n.value.length, n.value.length); } catch (e) { } } }
  trasPintarTienda();
}

const NAV = [['resumen', 'resumen', 'Inicio'], ['productos', 'productos', 'Productos'], ['pedidos', 'pedidos', 'Pedidos'], ['tienda', 'tienda', 'Tienda']];
const MAS = [['presupuestos', 'presupuestos', 'Presupuestos', 'Armalo, mandalo por WhatsApp y pasalo a pedido'], ['caja', 'caja', 'Caja', 'Lo que entró y salió: efectivo y transferencia'], ['asistente', 'asistente', 'Asistente', 'Seguimiento de clientes, cobranzas y reposición'], ['resultado', 'resultado', 'Resultado y gastos', 'Ganancia neta, gastos, compras y stock'], ['precios', 'precios', 'Precios', 'Proveedores, mercado y ajuste masivo'], ['equipo', 'equipo', 'Revendedores', 'Enlaces con comisión'], ['carritos', 'carritos', 'Carritos sin cerrar', 'Recontactá por WhatsApp'], ['ajustes', 'ajustes', 'Ajustes', 'Precios, cobro, accesos, integraciones y plan']];
function navMovil() {
  const pend = nuevos(), enMas = MAS.some(m => m[0] === P.tab) || P.tab === 'admin';
  return `<nav id="pnav" aria-label="Secciones">${NAV.filter(([k]) => deRol(k)).map(([k, ic, n]) => `<button class="${P.tab === k ? 'on' : ''}" data-act="p-tab" data-k="${k}"${P.tab === k ? ' aria-current="page"' : ''}><span class="i">${PICO[ic]}</span>${n}${k === 'pedidos' && pend ? '<span class="dot" aria-label="hay pedidos nuevos"></span>' : ''}</button>`).join('')}<button class="${enMas || Q.sbMob ? 'on' : ''}" data-act="ps-mob"><span class="i">${PICO.menu}</span>Menú</button></nav>`;
}
function menuMas() {
  return `<div class="modal-bg" data-act="p-cerrar-bg"><div class="modal" role="dialog" aria-modal="true" aria-label="Más secciones"><div class="view-title">Secciones</div><div class="menu-list">${MAS.filter(([k]) => P.miembro ? deRol(k) : seMuestra(k)).map(([k, ic, n, d]) => `<button data-act="p-tab" data-k="${k}"><span class="i">${PICO[ic]}</span><span>${n}<small>${d}</small></span></button>`).join('')}
    ${P.esAdmin ? `<button data-act="p-tab" data-k="admin"><span class="i">${PICO.admin}</span><span>Admin<small>Tiendas, pruebas, fundadores y sugerencias</small></span></button>` : ''}
    ${P.miembro ? '' : vistaSimple() ? `<button data-act="p-herr" id="mas-vista"><span class="i">${PICO.plus}</span><span>Más herramientas<small>Caja, presupuestos, asistente, resultado, revendedores…</small></span></button>` : `<button data-act="vista-set" data-v="simple" id="mas-vista"><span class="i">${PICO.layers}</span><span>Vista simple<small>Solo lo esencial para vender</small></span></button>`}
    <button data-act="p-ayuda"><span class="i">${PICO.help}</span><span>Ayuda<small>Buscá una solución o escribinos</small></span></button>
    <button data-act="p-sugerir"><span class="i">${PICO.spark}</span><span>Sugerir una mejora<small>Contanos qué te falta</small></span></button>
    <button data-act="p-ver-tienda"><span class="i">${PICO.external}</span><span>Ver mi tienda<small>Como la ven tus clientes</small></span></button>
    <button data-act="p-salir"><span class="i">${PICO.logout}</span><span>Salir<small>Cerrar sesión en este dispositivo</small></span></button></div>
    <button class="btn btn-s" style="margin-top:12px" data-act="p-cerrar">Cerrar</button></div></div>`;
}
on('p-menu', () => { Q.sbMob = true; const app = $('#app.panel-shell'); if (app) app.classList.add('sb-mob-open'); else { P.modal = { tipo: 'mas' }; pintar(); } });
on('ps-mob', () => { Q.sbMob = !Q.sbMob; const app = $('#app.panel-shell'); if (app) app.classList.toggle('sb-mob-open', Q.sbMob); });
on('ps-mob-cerrar', () => { Q.sbMob = false; const app = $('#app.panel-shell'); if (app) app.classList.remove('sb-mob-open'); });
on('ps-col', () => {
  const nuevo = !sbCol(); store.set('ps:col', nuevo);
  const app = $('#app.panel-shell'); if (app) app.classList.toggle('sb-col', nuevo);
  const b = document.querySelector('.ps-col-btn'); if (b) { b.setAttribute('aria-expanded', String(!nuevo)); b.title = nuevo ? 'Expandir (Ctrl+B)' : 'Retraer (Ctrl+B)'; }
});
on('ps-tema', (d, b) => {
  const nuevo = panelTema() === 'dark' ? 'light' : 'dark'; store.set('ps:tema', nuevo);
  const app = $('#app.panel-shell'); if (app) app.setAttribute('data-panel-theme', nuevo);
  if (b) { b.innerHTML = nuevo === 'dark' ? PICO.sun : PICO.moon; b.title = nuevo === 'dark' ? 'Tema claro' : 'Tema oscuro'; b.setAttribute('aria-label', nuevo === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'); }
});
on('ps-sbq', (d, el) => { Q.sbq = el.value; const nav = $('#ps-nav'); if (nav) nav.innerHTML = sidebarNavHtml(); });
on('ps-ws-toggle', () => {
  const app = $('#app.panel-shell');
  // Si el sidebar está retraído en desktop, abrir el modal de herramientas para acceso inmediato sin desacomodar el ancho
  if (app && (app.classList.contains('sb-col') || document.body.classList.contains('vp-dock')) && window.innerWidth >= 760) {
    P.modal = { tipo: 'herr' }; pintar(); return;
  }
  const box = document.getElementById('ps-work-drop');
  if (!box) return;
  const open = !box.classList.contains('open');
  box.classList.toggle('open', open);
  const hd = box.querySelector('.ps-drop-hd');
  if (hd) hd.setAttribute('aria-expanded', String(open));
  store.set('ps:ws', open);
});
// Efecto spotlight sutil (solo escritorio con mouse y sin reduced-motion) sobre tarjetas y KPIs del panel
if (typeof matchMedia === 'function' && matchMedia('(hover:hover) and (pointer:fine)').matches) {
  let spRaf = 0, spEv = null;
  document.addEventListener('pointermove', e => {
    const el = e.target && e.target.closest && e.target.closest('#app.panel-shell :is(.cc,.kpi,.ia-aviso,.plan-aviso,.m-stat)');
    if (!el) return;
    spEv = [el, e.clientX, e.clientY];
    if (spRaf) return;
    spRaf = requestAnimationFrame(() => {
      spRaf = 0;
      if (!spEv) return;
      const [t, cx, cy] = spEv, r = t.getBoundingClientRect();
      t.style.setProperty('--mx', Math.round(cx - r.left) + 'px');
      t.style.setProperty('--my', Math.round(cy - r.top) + 'px');
    });
  }, { passive: true });
}
document.addEventListener('keydown', e => {
  const app = document.getElementById('app'); if (!app || !app.classList.contains('panel-shell')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b' && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '')) {
    e.preventDefault(); const b = app.querySelector('.ps-col-btn'); if (b) b.click();
  }
  if (e.key === 'Escape' && Q.sbMob) { Q.sbMob = false; app.classList.remove('sb-mob-open'); }
});
// v2.33 · "Más herramientas": abre una herramienta escondida (queda en la barra mientras la usás) o pasa a la vista completa
function menuHerr() {
  const esc_ = escondidas();
  const L = MAS.filter(([k]) => SB_WORK.includes(k) && (!P.miembro || deRol(k)));
  return `<div class="modal-bg" data-act="p-cerrar-bg"><div class="modal" role="dialog" aria-modal="true" aria-label="Espacio de trabajo"><div class="view-title">Espacio de trabajo</div><p class="hint" style="margin:-4px 0 10px">Todas tus herramientas operativas y de análisis en un solo lugar.</p><div class="menu-list" id="herr-list">${L.map(([k, ic, n, d]) => `<button class="${P.tab === k ? 'on' : ''}" data-act="p-tab" data-k="${k}"><span class="i">${PICO[ic]}</span><span>${n}<small>${d}</small></span></button>`).join('')}
    ${esc_.length ? `<button data-act="vista-set" data-v="completa" id="herr-completa"><span class="i">${PICO.layers}</span><span>Mantener siempre desplegado<small>Mostrar el espacio de trabajo abierto en la barra lateral</small></span></button>` : ''}</div>
    <button class="btn btn-s" style="margin-top:12px" data-act="p-cerrar">Cerrar</button></div></div>`;
}
on('p-herr', () => { Q.sbMob = false; P.modal = { tipo: 'herr' }; pintar(); });
on('dm-descartar', () => { descartarDemo(); pintar(); });
on('dm-cargar', async (d, b) => {
  b.disabled = true;
  try {
    b.textContent = 'Cargando…';
    const f = await filasDemo(P.t, (bl, n) => api.subirFoto(P.t.id, bl, n)), oc = f.filter(x => x.activo === false).length, fz = pausarFueraDeCupo(f); if (f.length) { try { await api.insertarProductos(f); } catch (e) { if (!/precios_cant|minimo|migraci[oó]n 40/i.test(e.message)) throw e; f.forEach(x => { delete x.precios_cant; delete x.minimo; }); await api.insertarProductos(f); } }
    descartarDemo(); P.prods = await api.misProductos();
    toast(f.length + ' productos cargados' + (oc ? ` · ${oc} ocultos para completar` : '') + (fz ? ` · ${fz} pausados (plan Gratis: hasta ${limiteDe(P.t)})` : '')); P.tab = 'productos'; pintar();
  }
  catch (e) { b.disabled = false; toast(e.message); }
});
on('p-ver-tienda', () => { window.open(urlTienda(), '_blank', 'noopener'); });

/* ---------- productos ---------- */
let CUPO = null;   // v2.33: ids que se ven en la tienda con el plan Gratis (null = sin límite)
function cupoHtml() {
  const lim = limiteProductos(P.t); if (lim == null) return '';
  const pub = (P.prods || []).filter(p => p.activo).length;
  if (pub < Math.round(lim * 0.8)) return '';   // v2.33: el aviso aparece al acercarse al tope (desde 80 de 100)
  return `<p class="cupo-g${pub > lim ? ' warn' : ''}" id="cupo-g">Plan ${esc(PLAN_NOMBRE.base)}: <b>${Math.min(pub, lim)} de ${lim}</b> productos publicados${pub > lim ? ` · tenés ${pub} publicados y tu tienda muestra los primeros ${lim}` : pub >= lim ? ' · los que cargues ahora quedan pausados' : ''}. <button type="button" class="linkb" data-act="p-planes" data-p="pro">Publicar todos</button></p>`;
}
function productos() {
  CUPO = idsEnCupo(P.t, P.prods || []);
  return `${cupoHtml()}<div class="ps-bar-acc"><button class="btn btn-p btn-sm" data-act="p-nuevo">${PICO.plus}<span>Nuevo producto</span></button><button class="btn btn-s btn-sm" data-act="p-importar">${PICO.upload}<span>Cargar o actualizar lista</span></button>${can('pdf') ? `<button class="btn btn-s btn-sm" data-act="p-catalogo">${PICO.doc}<span>Catálogo PDF</span></button>` : ''}<button class="btn btn-s btn-sm${Q.fly ? ' on' : ''}" data-act="pf-modo" id="pf-modo">${PICO.image}<span>Crear flyer</span></button>${!P.miembro && sinDescripcion().length ? `<button class="btn btn-s btn-sm" data-act="mm-abrir" title="Las busca en el catálogo de Eskalapp">${PICO.book}<span>Completar descripciones (${sinDescripcion().length})</span></button>` : ''}</div>
  ${Q.fly ? `<div class="pf-bar" id="pf-bar"><span>${Q.fly.length ? `<b>${Q.fly.length}</b> ${Q.fly.length === 1 ? 'producto elegido' : 'productos elegidos'} (hasta 4)` : 'Tocá de 1 a 4 productos para tu flyer'}</span><button class="btn btn-p btn-sm" data-act="pf-crear" ${Q.fly.length ? '' : 'disabled'}>${PICO.image}<span>Armar flyer</span></button><button class="btn btn-s btn-sm" data-act="pf-modo">Cancelar</button></div>` : ''}
  ${vistaProductos(!!Q.fly)}`;
}
const usd = n => 'USD ' + (Math.round(Number(n) * 100) / 100).toLocaleString('es-AR', { maximumFractionDigits: 2 });
// Precios que ve el comprador (mismo cálculo que el servidor; el pedido siempre lo recalcula la base).
// v2.43: cada producto con su escala (la de su categoría, una elegida o la general) y su precio de venta fijo, si tiene.
// Devuelve { min (al público), 1, 3, 6, 12 (llevando esa cantidad), L: [{q, p, n}] (los niveles de su escala), top, esc }.
// En Gratis o con precio único, un solo nivel (igual que la base).
function preciosDe(costo, ovr, x = {}) {
  const t = P.t, ce = can('escalas'), p = { ...x, costo_usd: Number(costo) || 0, margen_override: ovr == null || ovr === '' ? null : Number(ovr) };
  const en = (q, may) => precioNivel(t, p, q, may, ce), esc = escalaProd(t, p);
  const o = { min: en(1, false), 1: en(1, true), 3: en(3, true), 6: en(6, true), 12: en(12, true), esc };
  o.L = ce && !p.precio_unico ? esc.niveles.map(n => ({ q: +n.q, p: en(+n.q, true), n: n.n || null })) : [{ q: 1, p: o[1], n: null }];
  o.L.forEach(n => { o[n.q] = n.p; }); o.top = o.L[o.L.length - 1];
  return o;
}
// lo mismo con el combo y la oferta aplicados
function finales(p, pr) {
  const o = {}; Object.keys(pr).forEach(k => { if (/^\d+$|^min$/.test(k)) o[k] = precioFinal(p, pr[k]); });
  o.L = pr.L.map(n => ({ ...n, p: precioFinal(p, n.p) })); o.top = o.L[o.L.length - 1]; o.esc = pr.esc; return o;
}
// el nivel en dólares (tienda en modo "en dólares desde…")
const usdDesde = esc => P.t.tienda_usd === 'niveles' && esc && esc.usd_desde != null ? +esc.usd_desde : null;
const cotPublico = () => Number(P.t.usd_cotizacion) > 0 ? Number(P.t.usd_cotizacion) : Number(P.t.cotizacion_usd) || 0;
const enUsd = n => { const c = cotPublico(); return c > 0 ? 'US$ ' + (Math.round(n / c * 100) / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''; };
// mismo cálculo que la base: primero el descuento del combo y después la oferta vigente (redondeado a $10)
const conDesc = (x, pct) => !(Number(pct) > 0) || x == null ? x : Math.ceil(x * (1 - Math.min(90, Number(pct)) / 100) / 10) * 10;
const ofertaVig = p => Number(p.oferta_pct) > 0 && (!p.oferta_desde || new Date(p.oferta_desde) <= new Date()) && (!p.oferta_hasta || new Date(p.oferta_hasta) > new Date()) ? Number(p.oferta_pct) : 0;
const precioFinal = (p, x) => conDesc(conDesc(x, p.combo_desc), ofertaVig(p));
const hayV216 = () => (P.prods || []).some(p => 'oferta_pct' in p);
const diaLocal = iso => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('sv'); };
const finDia = v => v ? new Date(v + 'T23:59:59').toISOString() : null, inicioDia = v => v ? new Date(v + 'T00:00:00').toISOString() : null;
const UNIDADES_P = [['unidad', 'Unidad'], ['par', 'Par'], ['docena', 'Docena'], ['pack', 'Pack'], ['bulto', 'Bulto'], ['caja', 'Caja'], ['display', 'Display'], ['kg', 'Kilo (kg)'], ['gramos', 'Gramos'], ['litro', 'Litro'], ['metro', 'Metro'], ['m2', 'Metro cuadrado (m²)'], ['rollo', 'Rollo'], ['placa', 'Placa / Hoja'], ['bolsa', 'Bolsa'], ['bidon', 'Bidón / Balde'], ['set', 'Juego / Set']];
function filaProd(p, extra) {
  const pr = finales(p, preciosDe(p.costo_usd, p.margen_override, p)), may = P.t.modalidad !== 'minorista';
  const of = Number(p.oferta_pct) > 0 ? (ofertaVig(p) ? `-${Math.round(p.oferta_pct)}% hasta ${new Date(p.oferta_hasta).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric' })}` : p.oferta_desde && new Date(p.oferta_desde) > new Date() ? `-${Math.round(p.oferta_pct)}% desde ${new Date(p.oferta_desde).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric' })}` : '') : '';
  const det = [Array.isArray(p.combo) && p.combo.length ? `combo de ${p.combo.reduce((a, c) => a + (+c.cant || 0), 0)} u.` : '', of, promoChip(p), p.categoria, p.unidad && p.unidad !== 'unidad' ? 'por ' + p.unidad + (p.contenido ? ' x' + p.contenido : '') : '', p.precio_unico ? 'precio único' : '', p.escena_ia_url ? 'escena IA' : '', Number(p.precio_fijo) > 0 ? 'precio fijo' : '', preciosPropios(p) ? 'precios por cantidad propios' : p.escala && p.escala !== 'def' && pr.esc.id ? 'escala ' + pr.esc.nombre : '', Number(p.minimo) > 1 ? 'desde ' + p.minimo + ' u.' : '', P.t.modo_stock === 'mixto' && p.a_pedido ? 'por encargo' : '', usd(p.costo_usd), p.margen_override != null ? 'margen propio ' + Math.round(p.margen_override * 100) + '%' : '', p.stock_talles ? resumenTalles(p) : p.stock != null ? (p.stock > 0 ? 'stock ' + p.stock : 'sin stock') : '', p.activo ? '' : 'oculto'].filter(Boolean).join(' · ');
  const sel = Q.fly && Q.fly.includes(p.id), fuera = CUPO && p.activo && !CUPO.has(p.id);
  return `<div class="prow${p.activo ? '' : ' off'}${fuera ? ' fuera' : ''}${sel ? ' sel' : ''}" data-act="${Q.fly ? 'pf-sel' : 'p-editar'}" data-id="${p.id}" role="button" tabindex="0" aria-label="${Q.fly ? 'Elegir' : 'Editar'} ${esc(p.nombre)}"${Q.fly ? ` aria-pressed="${!!sel}"` : ''}>
    ${Q.fly ? `<span class="pf-chk" aria-hidden="true">${sel ? '✓' : ''}</span>` : ''}<span class="th">${p.imagen_url ? `<img src="${esc(p.imagen_url)}" alt="" loading="lazy">` : esc(p.emoji)}</span>
    <span style="min-width:0"><div class="nm">${esc(p.nombre)}</div><div class="ds">${fuera ? `<span class="tag warn">No se ve: plan Gratis (hasta ${limiteDe(P.t)})</span> ` : ''}${esc(det)}</div>${extra || ''}</span>
    <span class="pr">${fmt(P.t.modalidad === 'mayorista' ? pr[1] : pr.min)}${may && pr.L.length > 1 ? `<small>x${pr.top.q}: ${fmt(pr.top.p)}</small>` : ''}</span></div>`;
}
/* ---------- flyers del comercio (con su marca) ---------- */
// Los precios que se estampan dependen de cómo vende la tienda: mayorista/híbrida → escalas; minorista → un solo precio.
function itemFlyer(p) {
  const b = preciosDe(p.costo_usd, p.margen_override, p), m = P.t.modalidad, may = m !== 'minorista', pr = finales(p, b);
  const base = m === 'mayorista' ? b[1] : b.min, precio = m === 'mayorista' ? pr[1] : pr.min;
  return { id: p.id, nombre: p.nombre, categoria: p.categoria, marca: p.marca || '', desc: p.descripcion || '', escena: p.escena_ia_url || '', img: p.imagen_url || '', emoji: p.emoji, precio, antes: precio < base ? base : 0, pct: Math.round(ofertaVig(p) || 0),
    escalas: may && pr.L.length > 1 ? Object.fromEntries(pr.L.filter((n, i, A) => i === 0 || n.p < A[i - 1].p).map(n => [n.q, n.p])) : null, min: m === 'hibrido' ? pr.min : 0 };   // v2.43: un nivel que no baja el precio (por el precio fijo) no se estampa
}
const encargoP = p => P.t.modo_stock === 'encargo' || (P.t.modo_stock === 'mixto' && !!p.a_pedido);
function flyerDe(ids, badge) {
  const L = ids.map(id => P.prods.find(p => p.id === id)).filter(Boolean).slice(0, 4); if (!L.length) { toast('Elegí al menos un producto'); return; }
  const t = P.t;
  abrirFlyer({ modo: 'comercio', items: L.map(itemFlyer), badge: badge || (L.every(p => ofertaVig(p)) ? '⚡ Oferta' : L.every(encargoP) ? '📦 Por Encargo' : '🔥 En Stock'),
    marca: { nombre: t.nombre, logo: t.logo_url || '', color: t.color, url: urlTienda().replace(/^https?:\/\//, '').replace(/\/$/, ''), wsp: '+' + t.whatsapp },
    // v2.37: estética según el rubro; foto con IA y Shorts (el dueño) · v2.50: video con IA desde Pro, con sus cupos
    rubro: rubroDe(t, P.prods), ia: P.miembro ? null : { foto: can('flyerIA'), video: can('shorts'), videoIA: can('videoIA'), crear: d => api.flyerIA(d), guardar: guardarEscena,
      videoEmpezar: d => api.videoIA(d), videoEstado: j => api.videoIAEstado(j), cupos: () => api.iaMisCupos(),
      sugerir: can('fichas') ? d => api.fichaIA({ ...d, modo: 'beneficios' }) : null } });
  // v2.46: sin descripción, se busca en el catálogo maestro (para las notas del perfume o los beneficios del flyer)
  if (L.length === 1 && !L[0].descripcion) { const q = conMarca(L[0].nombre, L[0].marca); buscarMaestro([q]).then(M => { const r = decidir(q, M.get(q)); if (r && r.tipo === 'seguro' && r.m.descripcion) completarDesc(0, r.m.descripcion); }).catch(() => { }); }
}
// v2.46 · la escena IA queda guardada en el producto: se sube a tus fotos y se anota en el producto
async function guardarEscena(it, blob) {
  const p = P.prods.find(x => x.id === it.id); if (!p) return '';
  const url = await api.subirFoto(P.t.id, blob, 'escena-' + p.id);
  const r = await api.guardarProducto(p.id, { escena_ia_url: url });
  Object.assign(p, r || { escena_ia_url: url }); return url;
}
on('pf-modo', () => { Q.fly = Q.fly ? null : []; pintar(); });
on('pf-sel', d => { if (!Q.fly) return; const i = Q.fly.indexOf(d.id); if (i >= 0) Q.fly.splice(i, 1); else if (Q.fly.length >= 4) { toast('Un flyer lleva hasta 4 productos'); return; } else Q.fly.push(d.id); pintar(); });
on('pf-crear', () => {
  if (!Q.fly || !Q.fly.length) return;
  if (!usarFlyer()) { toast(`Usaste tus ${FLYERS_GRATIS} flyers de prueba de este mes: se renuevan el 1°. Con ${PLAN_NOMBRE.pro} son ilimitados.`); return; }
  if (!can('flyers')) toast(`Flyer de prueba ${flyersUsados()} de ${FLYERS_GRATIS} este mes`);
  flyerDe(Q.fly);
});

function carritos() {
  if (!can('carritos')) return '<div class="locked"><b>Carritos abandonados</b><p style="margin:6px 0">Recontactá por WhatsApp a quienes dejaron productos sin comprar.</p><span class="tag warn">Plan Pro</span><br><button class="btn btn-p btn-sm lock-cta" data-act="p-planes" data-p="pro">Ver planes y activar</button></div>';
  return `<div class="card">${P.carritos.map(c => { const it = (c.items || []).map(i => `${esc(i.q)}× ${esc(i.n)}`).join(', '); const msg = `Hola ${c.nombre}, vimos que dejaste productos en tu carrito en ${P.t.nombre}. ¿Querés que te ayudemos a cerrar el pedido?`;
    return `<div class="srow" style="align-items:flex-start"><span>${esc(c.nombre)} · ${fmt(c.total_ars)}${c.recontactado ? ' <span class="tag ok">contactado</span>' : ''}<br><small class="muted">${it}</small></span><span style="display:flex;gap:6px"><a class="btn btn-wa btn-sm" target="_blank" rel="noopener" data-act="p-recont" data-id="${c.id}" href="${esc(waLink(normWsp(c.whatsapp), msg))}">WhatsApp</a><button class="btn btn-s btn-sm" data-act="p-delcar" data-id="${c.id}" aria-label="Descartar">✕</button></span></div>`; }).join('') || '<p class="muted">Sin carritos pendientes.</p>'}</div>`;
}

/* ---------- modales ---------- */
function modal() {
  const m = P.modal;
  if (m.tipo === 'mas') return menuMas();
  if (m.tipo === 'herr') return menuHerr();
  if (m.tipo === 'ayuda') return ayudaHtml();
  if (m.tipo === 'sugerir') return sugerirHtml();
  if (m.tipo === 'planes') return planesHtml(m);
  if (m.tipo === 'imp') return vistaImportar();
  if (m.tipo === 'cat') return vistaCatalogo();
  if (String(m.tipo).startsWith('ph-')) return promosModal(m);
  if (m.tipo === 'prod') {
    const p = m.p || {}, foto = m.foto !== undefined ? m.foto : p.imagen_url;
    if (!m.combo) m.combo = Array.isArray(p.combo) ? p.combo.map(c => ({ id: c.id, cant: +c.cant || 1 })) : [];
    if (!m.pc) m.pc = preciosPropios(p) ? p.precios_cant.map(x => ({ q: +x.q, p: +x.p })) : [];   // v2.44: precios por cantidad propios (borrador)
    initTalles(m, p);
    const porT = m.porTalle && m.vars.length && (P.t.modo_stock || 'stock') !== 'encargo' && !(m.combo || []).length;
    return `<div class="modal-bg" data-act="p-cerrar-bg"><div class="modal" role="dialog" aria-modal="true"><div class="view-title">${p.id ? 'Editar producto' : 'Nuevo producto'}</div><div id="mm"></div>
    <form data-submit="p-prod">
    <div class="fg"><label class="flabel">Nombre</label><input class="fi" name="nombre" value="${esc(p.nombre || '')}" maxlength="160" required></div>
    <div class="row2"><div class="fg"><label class="flabel">Categoría</label><input class="fi" name="categoria" value="${esc(p.categoria || 'General')}" maxlength="60" required data-input="p-prev"></div><div class="fg"><label class="flabel">Código / SKU</label><input class="fi" name="sku" value="${esc(p.sku || '')}" maxlength="60"></div></div>
    <div class="row2"><div class="fg"><label class="flabel">Costo en USD</label><input class="fi" name="costo_usd" type="number" step="any" min="0" value="${p.costo_usd != null ? Number(p.costo_usd) : ''}" data-input="p-prev" required${(m.combo || []).length ? ' readonly title="En un combo, el costo es la suma de lo que trae"' : ''}></div><div class="fg"><label class="flabel">Marca</label><input class="fi" name="marca" value="${esc(p.marca || '')}" maxlength="60"></div></div>
    <div class="row2"><div class="fg"><label class="flabel">Se vende por</label><select class="fi" name="unidad" data-change="p-uni">${UNIDADES_P.map(([k, n]) => `<option value="${k}" ${(p.unidad || 'unidad') === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    <div class="fg" id="p-cont" ${['pack', 'bulto', 'caja', 'display'].includes(p.unidad) ? '' : 'hidden'}><label class="flabel">Unidades que trae</label><input class="fi" name="contenido" type="number" min="1" max="100000" value="${p.contenido || ''}" placeholder="Ej: 12"></div></div>
    ${P.t.modalidad !== 'minorista' && can('escalas') ? `<div class="fg"><label class="flabel"><input type="checkbox" name="precio_unico" data-change="p-prev" ${p.precio_unico ? 'checked' : ''}> Precio único (sin descuento por cantidad)</label></div>` : p.precio_unico ? '<input type="hidden" name="precio_unico" value="on">' : ''}
    ${(m.pc || []).length ? '' : escalaSel(p)}
    ${pcHtml(p)}
    <div class="fg tl-box"><label class="flabel" for="p-vars">${esc(campoVar().campo)} (separados por coma)</label><input class="fi" id="p-vars" name="variantes" value="${esc(m.vars.join(', '))}" data-input="p-vars" placeholder="${esc(campoVar().ej)}"><div id="p-pre">${presetsHtml(m.vars)}</div><div id="p-tl">${tallesHtml(m)}</div></div>
    <div class="fg"><span class="flabel">Foto</span><div id="foto-box">${fotoHtml(foto)}</div></div>
    <div class="row2"><div class="fg"><label class="flabel">Emoji (si no hay foto)</label><input class="fi" name="emoji" value="${esc(p.emoji || '📦')}" maxlength="4"></div><div class="fg"><label class="flabel">Stock (vacío = sin control)${can('stock') ? '' : ' <small class="muted">· se descuenta solo desde el plan Pro</small>'}</label><input class="fi" name="stock" type="number" min="0" value="${p.stock != null ? p.stock : ''}"${(m.combo || []).length ? ' disabled title="El stock de un combo sale de lo que trae"' : porT ? ' disabled title="Se calcula solo: es la suma de los talles"' : ''}></div></div>
    <div class="row2"><div class="fg"><label class="flabel">Margen propio % (vacío = el general)</label><input class="fi" name="margen_propio" type="number" min="0" max="900" step="any" value="${p.margen_override != null ? Math.round(Number(p.margen_override) * 10000) / 100 : ''}" data-input="p-prev" placeholder="General: ${Math.round(Number(P.t.margen_1) * 100)}%"></div>
    ${'escalas' in P.t ? `<div class="fg"><label class="flabel" for="p-pf">Precio de venta fijo $ (opcional)</label><input class="fi" id="p-pf" name="precio_fijo" type="number" min="1" step="any" inputmode="decimal" value="${Number(p.precio_fijo) > 0 ? Number(p.precio_fijo) : ''}" data-input="p-prev" placeholder="Vacío = automático"></div>` : '<div></div>'}</div>
    ${(P.t.modo_stock || 'stock') !== 'stock' ? `<div class="fg">${P.t.modo_stock === 'mixto' ? `<label class="flabel"><input type="checkbox" name="a_pedido" ${p.a_pedido ? 'checked' : ''}> Por encargo (no lo tengo en stock: lo compro cuando me lo piden)</label>` : '<div class="hint">Tu tienda trabaja por encargo: este producto se vende aunque no tengas stock.</div>'}
      <label class="flabel" for="p-dem" style="margin-top:6px">Demora propia en días (vacío = ${Number(P.t.demora_encargo || 7)})</label><input class="fi" id="p-dem" name="demora_dias" type="number" min="1" max="120" value="${p.demora_dias || ''}"></div>` : ''}
    ${P.t.modalidad !== 'minorista' ? `<div class="fg"><label class="flabel" for="p-pvp">Precio sugerido de venta al público $ (opcional)</label><input class="fi" id="p-pvp" name="pvp_sugerido" type="number" min="0" step="any" value="${p.pvp_sugerido != null ? Number(p.pvp_sugerido) : ''}" placeholder="Vacío = lo calcula la app"><div class="hint">Es a cuánto puede venderlo tu cliente revendedor. Se usa en “Tu ganancia” (Tienda → Cobros y envíos).</div></div>` : ''}
    <div class="flabel">Así lo ve tu cliente</div><div class="pprev" id="pprev">${prevHtml(p.costo_usd, p.margen_override, p)}</div>
    <div class="fg"><label class="flabel">Descripción</label><textarea class="fi" name="descripcion" rows="2" maxlength="2000">${esc(p.descripcion || '')}</textarea>${fichaBtn()}${maeBtn()}<div id="p-ficha" aria-live="polite"></div><div id="p-mae" aria-live="polite"></div></div>
    ${hayV216() ? `<details class="pm-sec"${Number(p.oferta_pct) > 0 ? ' open' : ''}><summary>Oferta con fechas</summary>
      <div class="row2"><div class="fg"><label class="flabel" for="p-ofp">Descuento %</label><input class="fi" id="p-ofp" name="oferta_pct" type="number" min="1" max="90" step="any" value="${Number(p.oferta_pct) > 0 ? Number(p.oferta_pct) : ''}" placeholder="Ej: 15" data-input="p-cb-prev"></div>
      <div class="fg"><label class="flabel" for="p-ofh">Hasta el (incluido)</label><input class="fi" id="p-ofh" name="oferta_hasta" type="date" value="${diaLocal(p.oferta_hasta)}"></div></div>
      <div class="fg"><label class="flabel" for="p-ofd">Desde el (vacío = ya)</label><input class="fi" id="p-ofd" name="oferta_desde" type="date" value="${diaLocal(p.oferta_desde)}"></div>
      <div class="hint">Mientras dure, la tienda muestra el precio tachado y la etiqueta -%. Al terminar vuelve sola al precio normal. Vacío = sin oferta.</div></details>
    <details class="pm-sec" id="pm-cb"${(m.combo || []).length ? ' open' : ''}><summary>Combo: este producto incluye otros</summary><div id="p-cb">${comboHtml()}</div></details>` : ''}
    ${hayPromo() && !(m.combo || []).length ? promoSecHtml(p) : ''}
    ${hayExento(p) ? `<div class="fg"><input type="hidden" name="exento_campo" value="1"><label class="flabel"><input type="checkbox" name="exento_minimo" ${p.exento_minimo ? 'checked' : ''}> Se vende desde 1 unidad, sin la compra mínima de la tienda</label><div class="hint">Para una línea que vendés suelta. No pide el mínimo y tampoco suma para llegar al mínimo de los demás productos.</div></div>` : ''}
    <div class="fg"><label class="flabel"><input type="checkbox" name="activo" ${p.activo === false ? '' : 'checked'}> Visible en la tienda</label></div>
    <button class="btn btn-p" type="submit">Guardar</button>${p.id ? '<button type="button" class="btn btn-s" style="margin-top:8px;color:var(--red)" data-act="p-borrar" data-id="' + p.id + '">Eliminar producto</button>' : ''}<button type="button" class="btn btn-s" style="margin-top:8px" data-act="p-cerrar">Cancelar</button></form></div></div>`;
  }
  if (m.tipo === 'masivo') return modalMasivo(m);
  if (m.tipo === 'mae-masivo') return maeMasivoHtml();   // v2.50.1
  if (m.tipo === 'borrar-masivo') return modalBorrar();
  if (m.tipo === 'ped') return modalPedido(m);
  if (m.tipo === 'msj') return modalMensajes();
  if (m.tipo === 'estreno') return estrenoHtml(urlTienda());
  if (m.tipo === 'rec') return recepcionModal();
  return '';
}
function prevHtml(costo, ovr, x = {}) {
  if (!(Number(costo) > 0) && !(Number(x.precio_fijo) > 0) && !preciosPropios(x)) return '<div style="grid-column:1/-1"><small>Cargá el costo para ver los precios</small></div>';
  const pr = preciosDe(costo, ovr, x);
  if (P.t.modalidad === 'minorista') return `<div style="grid-column:1/-1"><small>Precio de venta</small><b>${fmt(pr.min)}</b></div>`;
  if (pr.L.length < 2) return `<div style="grid-column:1/-1"><small>Precio de venta (cualquier cantidad)</small><b>${fmt(pr[1])}</b></div>`;
  const ud = usdDesde(pr.esc), mn = Number(x.minimo) > 1 ? Number(x.minimo) : 0, nom = pr.esc.id ? `<div class="pp-esc" style="grid-column:1/-1"><small>${pr.esc.id === 'p' ? 'Sus precios por cantidad' : 'Escala ' + esc(pr.esc.nombre)}${mn ? ` · se vende desde ${mn} u.` : ''}</small></div>` : mn ? `<div class="pp-esc" style="grid-column:1/-1"><small>Se vende desde ${mn} u.</small></div>` : '';
  return nom + pr.L.map((n, i) => `<div${ud != null && n.q >= ud ? ' class="pp-usd"' : ''}><small>x${i === 0 && mn ? mn : n.q}${n === pr.top ? '+' : ''}${n.n ? ' · ' + esc(n.n) : ''}</small><b>${ud != null && n.q >= ud ? enUsd(n.p) : fmt(n.p)}</b></div>`).join('') + (P.t.modalidad === 'hibrido' ? `<div style="grid-column:1/-1"><small>Minorista (público)</small><b>${fmt(pr.min)}</b></div>` : '');
}
// v2.43 · qué escala usa el producto (solo si la tienda armó escalas propias)
function escalaSel(p) {
  const L = escalasPropias(P.t); if (P.t.modalidad === 'minorista' || !can('escalas') || !L.length) return '';
  const q = e => e.niveles.map(n => 'x' + n.q).join(' · '), g = escalaDe(P.t, 'def', null), auto = escalaDe(P.t, null, p.categoria);
  return `<div class="fg"><label class="flabel" for="p-esc">Escala de precios</label><select class="fi" id="p-esc" name="escala" data-change="p-prev">
    <option value="" ${!p.escala ? 'selected' : ''}>Según la categoría (${esc(auto.id ? auto.nombre : 'General')})</option>
    <option value="def" ${p.escala === 'def' ? 'selected' : ''}>General · ${q(g)}</option>
    ${L.map(e => `<option value="${esc(e.id)}" ${p.escala === e.id ? 'selected' : ''}>${esc(e.nombre)} · ${q(e)}</option>`).join('')}</select></div>`;
}
// v2.44 · precios por cantidad propios del producto (se escriben tal cual) y compra mínima
const pcLimpio = () => { const L = (P.modal && P.modal.pc || []).map(x => ({ q: Math.floor(Number(x.q)), p: Math.round(Number(x.p) * 100) / 100 })); return L.length >= 2 ? L : null; };
function pcHtml(p) {
  if (!('precios_cant' in p) && !(P.prods || []).some(x => 'precios_cant' in x)) return '';   // base sin la migración 40
  const L = P.modal.pc || [], may = P.t.modalidad !== 'minorista' && can('escalas');
  return `<details class="pm-sec" id="pm-pc"${L.length || p.minimo ? ' open' : ''}><summary>Precios por cantidad y compra mínima</summary><div id="p-pcb">${pcCuerpo(p, L, may)}</div></details>`;
}
function pcCuerpo(p, L, may) {
  const fila = (x, i) => `<div class="pc-f"><span class="esc-q">${i === 0 ? '<b>x1</b>' : `<b>x</b><input class="fi" type="number" min="2" max="99999" step="1" inputmode="numeric" value="${x.q || ''}" data-input="pc-set" data-i="${i}" data-k="q" aria-label="Desde cuántas unidades">`}</span><span class="pc-p"><b>$</b><input class="fi" type="number" min="1" step="any" inputmode="decimal" value="${x.p || ''}" data-input="pc-set" data-i="${i}" data-k="p" aria-label="Precio por unidad"></span>${i > 1 || (i === 1 && L.length > 2) ? `<button type="button" class="esc-x" data-act="pc-quitar" data-i="${i}" aria-label="Quitar">✕</button>` : '<span></span>'}</div>`;
  return `${may ? (L.length ? `<div class="esc-t">${L.map(fila).join('')}</div><div class="pc-acc">${L.length < 8 ? '<button type="button" class="btn btn-s btn-sm" data-act="pc-mas">+ Precio</button>' : ''}<button type="button" class="linkb" data-act="pc-borrar">Usar la escala de la tienda</button></div>` : `<p class="hint">Escribí los precios tal cual (por ejemplo 10x $7.000 · 20x $6.700): mandan sobre la escala y los márgenes.</p><button type="button" class="btn btn-s btn-sm" data-act="pc-crear">Escribir sus precios por cantidad</button>`) : ''}
    <div class="fg" style="margin-top:10px"><label class="flabel" for="p-min">Se vende desde (unidades)</label><input class="fi" id="p-min" name="minimo" type="number" min="2" max="99999" step="1" inputmode="numeric" value="${p.minimo || ''}" placeholder="Vacío = desde 1" data-input="p-prev"></div>`;
}
const pcPintar = () => { const b = $('#p-pcb'), f = document.querySelector('form[data-submit=p-prod]'); if (!b) return; const p = { ...(P.modal.p || {}), minimo: f && f.minimo ? f.minimo.value : (P.modal.p || {}).minimo }; b.innerHTML = pcCuerpo(p, P.modal.pc, P.t.modalidad !== 'minorista' && can('escalas')); on_prev(); };
const on_prev = () => { const f = document.querySelector('form[data-submit=p-prod]'), bx = $('#pprev'); if (!f || !bx) return; const mp = f.margen_propio.value; bx.innerHTML = prevHtml(f.costo_usd.value, mp === '' ? null : Number(mp) / 100, datosForm(f)); };
on('pc-crear', () => { const f = document.querySelector('form[data-submit=p-prod]'), pr = f ? preciosDe(f.costo_usd.value, null, datosForm(f)) : null; const x1 = pr && pr[1] > 0 ? pr[1] : 0; P.modal.pc = [{ q: 1, p: x1 || '' }, { q: 10, p: x1 ? Math.round(x1 * 0.9 / 10) * 10 : '' }]; pcPintar(); });
on('pc-mas', () => { const L = P.modal.pc, a = L[L.length - 1]; L.push({ q: Math.min(99999, (+a.q || 1) * 2), p: +a.p ? Math.round(+a.p * 0.95 / 10) * 10 : '' }); pcPintar(); });
on('pc-quitar', d => { P.modal.pc.splice(+d.i, 1); pcPintar(); });
on('pc-borrar', () => { P.modal.pc = []; pcPintar(); });
on('pc-set', (d, el) => { const x = P.modal.pc[+d.i]; if (!x) return; x[d.k] = el.value; on_prev(); });
// lo que está escrito en el formulario del producto, para la vista previa
const datosForm = f => ({ ...(P.modal && P.modal.p || {}), precios_cant: pcLimpio(), minimo: f.minimo ? f.minimo.value : (P.modal && P.modal.p || {}).minimo, categoria: f.categoria.value.trim(), precio_fijo: f.precio_fijo ? f.precio_fijo.value : null, escala: f.escala ? f.escala.value || null : (P.modal && P.modal.p || {}).escala, precio_unico: f.precio_unico ? (f.precio_unico.type === 'hidden' || f.precio_unico.checked) : false });
const fotoHtml = foto => `${foto ? `<img src="${esc(foto)}" alt="Foto actual" style="height:84px;border-radius:10px;display:block;margin-bottom:8px">` : ''}<label class="filebtn">${foto ? 'Cambiar foto' : 'Subir foto'}<input type="file" accept="image/*" data-change="p-foto"></label>${foto ? ' <button type="button" class="btn btn-s btn-sm" data-act="p-nofoto">Quitar</button>' : ''}<div class="hint" style="margin-top:4px">La achicamos automáticamente para que cargue rápido.</div>${fotoAlt()}`;
// sin foto propia: buscar la oficial, traerla de un enlace (marca o proveedor) o pedirla a una IA (v2.18)
const fotoAlt = () => `<details class="foto-alt" data-asistente="foto"><summary>¿No tenés foto? Buscala o traela de la web</summary>
  <div class="foto-alt-b"><a class="btn btn-s btn-sm" data-act="p-fbuscar" href="https://www.google.com/search?tbm=isch" target="_blank" rel="noopener">Buscar foto oficial</a><a class="btn btn-s btn-sm" data-act="p-fficha" href="https://www.google.com/search" target="_blank" rel="noopener">Buscar ficha técnica</a><button type="button" class="btn btn-s btn-sm" data-act="p-fprompt">Indicación para crearla con IA</button></div>
  <label class="flabel" for="p-wurl" style="margin-top:8px">Traer foto y descripción desde un enlace</label>
  <div class="foto-alt-r"><input class="fi" id="p-wurl" data-asis="p-wurl" type="url" inputmode="url" autocomplete="off" maxlength="500" placeholder="Página del producto (marca o proveedor) o enlace de la foto"><button type="button" class="btn btn-p btn-sm" data-act="p-wtraer">Traer</button></div>
  <p class="hint">Primero buscá la página oficial de la marca o la de tu proveedor, copiá su enlace y pegalo acá. Usá fotos ajenas solo si te autorizan. Si creás la foto con IA, tiene que mostrar el producto real: aclará “imagen ilustrativa”.</p></details>`;
// ---- combo: qué trae, cuántos de cada uno, descuento y cómo queda el precio ----
const cbProd = id => (P.prods || []).find(p => p.id === id);
const precioX1 = p => { const pr = preciosDe(p.costo_usd, p.margen_override, p); return precioFinal(p, P.t.modalidad === 'mayorista' ? pr[1] : pr.min); };
usarPrecio(() => {   // precio al público con lo que está escrito en el formulario (costo, margen propio y la oferta vigente)
  const f = document.querySelector('form[data-submit=p-prod]'); if (!f || !(Number(f.costo_usd.value) > 0 || (f.precio_fijo && Number(f.precio_fijo.value) > 0))) return 0;
  const mp = f.margen_propio.value; return precioFinal({ ...(P.modal && P.modal.p || {}), combo_desc: 0 }, preciosDe(f.costo_usd.value, mp === '' ? null : Number(mp) / 100, datosForm(f)).min);
});
function comboPrev() {
  const L = (P.modal && P.modal.combo || []).map(c => ({ p: cbProd(c.id), c })).filter(x => x.p); if (!L.length) return '';
  const f = document.querySelector('form[data-submit=p-prod]'), desc = f && f.combo_desc ? Number(f.combo_desc.value) || 0 : Number((P.modal.p || {}).combo_desc) || 0;
  const sep = L.reduce((a, x) => a + precioX1(x.p) * x.c.cant, 0), costo = L.reduce((a, x) => a + Number(x.p.costo_usd) * x.c.cant, 0);
  const pr = preciosDe(costo, null), base = P.t.modalidad === 'mayorista' ? pr[1] : pr.min, combo = conDesc(base, desc);
  return `<div class="cb-prev"><span>Por separado: <s>${fmt(sep)}</s></span><span>Combo: <b>${fmt(combo)}</b>${sep > combo ? ` <small>(ahorran ${fmt(sep - combo)})</small>` : ''}</span></div>`;
}
function comboHtml() {
  const m = P.modal || {}, L = m.combo || [], q = (m.cbq || '').toLowerCase().trim(), yo = (m.p || {}).id;
  const res = q ? (P.prods || []).filter(p => p.id !== yo && !(Array.isArray(p.combo) && p.combo.length) && !L.some(c => c.id === p.id) && [p.nombre, p.sku, p.categoria].join(' ').toLowerCase().includes(q)).slice(0, 6) : [];
  return `<p class="hint" style="margin-bottom:6px">Armalo con productos que ya tenés. El costo y el stock salen de lo que trae: al vender un combo se descuenta el stock de cada producto. Si alguno tiene talles, tu cliente elige el talle de cada uno.</p>
    ${L.map((c, i) => { const p = cbProd(c.id); return `<div class="cb-it"><span class="cb-n">${esc(p ? p.nombre : 'Producto borrado')}</span><input class="fi cb-q" type="number" min="1" max="99" value="${c.cant}" data-input="p-cb-cant" data-i="${i}" aria-label="Cantidad de ${esc(p ? p.nombre : '')}"><button type="button" class="btn btn-s btn-sm" data-act="p-cb-del" data-i="${i}" aria-label="Quitar">✕</button></div>`; }).join('')}
    ${L.length < 10 ? `<input class="fi" id="p-cbq" data-input="p-cb-q" placeholder="Buscar producto para sumar al combo…" value="${esc(m.cbq || '')}" autocomplete="off" aria-label="Buscar producto para el combo">
      <div class="dz-vt-res" id="p-cb-res">${res.map(p => `<button type="button" data-act="p-cb-add" data-id="${p.id}">${p.imagen_url ? `<img src="${esc(p.imagen_url)}" alt="">` : `<span>${esc(p.emoji || '📦')}</span>`}<span>${esc(p.nombre)}</span></button>`).join('')}</div>` : ''}
    ${L.length ? `<div class="fg" style="margin-top:8px"><label class="flabel" for="p-cbd">Descuento del combo % (frente a comprarlos por separado)</label><input class="fi" id="p-cbd" name="combo_desc" type="number" min="0" max="90" step="any" value="${Number((m.p || {}).combo_desc) || ''}" placeholder="Ej: 10" data-input="p-cb-prev"></div><div id="p-cb-pv">${comboPrev()}</div>` : ''}`;
}
function pintarCombo() {
  const b = $('#p-cb'); if (!b) return; b.innerHTML = comboHtml();
  const f = document.querySelector('form[data-submit=p-prod]'), L = (P.modal.combo || []).map(c => ({ p: cbProd(c.id), c })).filter(x => x.p);
  if (f && f.costo_usd) { f.costo_usd.readOnly = L.length > 0; if (L.length) { f.costo_usd.value = Math.round(L.reduce((a, x) => a + Number(x.p.costo_usd) * x.c.cant, 0) * 10000) / 10000; } }
  if (f && f.stock) { f.stock.disabled = L.length > 0; if (L.length) f.stock.value = ''; }
}
on('p-cb-q', (d, el) => { P.modal.cbq = el.value; const pos = el.selectionStart; pintarCombo(); const i = $('#p-cbq'); if (i) { i.focus(); try { i.setSelectionRange(pos, pos); } catch (e) { } } });
on('p-cb-add', d => { const L = P.modal.combo = P.modal.combo || []; if (L.length < 10 && !L.some(c => c.id === d.id)) L.push({ id: d.id, cant: 1 }); P.modal.cbq = ''; pintarCombo(); const i = $('#p-cbq'); if (i) i.focus(); });
on('p-cb-del', d => { (P.modal.combo || []).splice(+d.i, 1); pintarCombo(); });
on('p-cb-cant', (d, el) => { const c = (P.modal.combo || [])[+d.i]; if (c) { c.cant = Math.max(1, Math.min(99, Math.floor(Number(el.value) || 1))); const v = $('#p-cb-pv'); if (v) v.innerHTML = comboPrev(); const f = document.querySelector('form[data-submit=p-prod]'); if (f && f.costo_usd && f.costo_usd.readOnly) pintarCombo(); } });
on('p-cb-prev', () => { const v = $('#p-cb-pv'); if (v) v.innerHTML = comboPrev(); });
// desde la lista: "Armar combo" con los productos seleccionados
function abrirCombo(ids) {
  const L = ids.map(cbProd).filter(p => p && !(Array.isArray(p.combo) && p.combo.length)).slice(0, 10);
  if (L.length < 2) { toast('Elegí al menos 2 productos (que no sean combos) para armar un combo'); return; }
  const nombre = ('Combo ' + L.map(p => p.nombre.split(' ').slice(0, 3).join(' ')).join(' + ')).slice(0, 160);
  P.modal = { tipo: 'prod', p: { nombre, categoria: L[0].categoria, emoji: '🧩', activo: true, combo_desc: 10, imagen_url: L.find(p => p.imagen_url) ? L.find(p => p.imagen_url).imagen_url : null }, combo: L.map(p => ({ id: p.id, cant: 1 })) };
  pintar(); pintarCombo(); const d = $('#pm-cb'); if (d) { d.open = true; d.scrollIntoView({ block: 'nearest' }); }
}
const mm = (t, ok) => { const e = $('#mm'); if (e) e.innerHTML = `<div class="${ok ? 'ok-box' : 'err-box'}">${esc(t)}</div>`; };

/* ---------- acciones ---------- */
on('p-tab', async d => { Q.sbMob = false; if (d.k !== P.tab) limpiarSel(); if (d.k === 'resumen') refrescarStats(); P.tab = d.k; P.modal = null; Q.q = ''; Q.pq = ''; if (d.k === 'resultado' || d.k === 'caja') await cargarGastos(); if (d.k === 'presupuestos') await cargarPresupuestos(); pintar(); window.scrollTo(0, 0); });
on('p-salir', async () => { if (Q.stop) Q.stop(); Q.stop = null; await api.salir(); salirFn(); });
on('p-copiar', d => copiar(d.v));
on('p-cerrar', () => { P.modal = null; Q.pendiente = false; pintar(); });
on('p-cerrar-bg', (d, b, e) => { if (e.target === b) { P.modal = null; pintar(); } });
on('p-nuevo', () => { P.modal = { tipo: 'prod', p: null }; pintar(); });
on('p-editar', d => { P.modal = { tipo: 'prod', p: P.prods.find(p => p.id === d.id) }; pintar(); });
on('p-importar', () => { resetImp(); P.modal = { tipo: 'imp' }; pintar(); });
on('p-catalogo', () => { if (!can('pdf')) { toast(`El catálogo PDF para revendedores está en ${PLAN_NOMBRE.pro}`); P.modal = { tipo: 'planes', plan: 'pro', periodo: 'mes', transf: '' }; pintar(); return; } P.modal = { tipo: 'cat' }; pintar(); });
on('p-pedido', async d => {
  const o = P.pedidos.find(x => x.id === d.id); if (!o) return;
  try { const items = P.items.filter(i => i.order_id === o.id); P.modal = { tipo: 'ped', o, items: items.length ? items : await api.itemsPedido(o.id) }; pintar(); } catch (e) { toast(e.message); }
});
on('p-estado', async (d, b) => {
  if (d.e === 'cancelado' && !confirmar(b, '¿Cancelar el pedido? Tocá de nuevo')) return;
  try {
    await api.estadoPedido(d.id, d.e); await recargarPedidos();
    const o = P.pedidos.find(x => x.id === d.id);
    if (o && P.modal && P.modal.tipo === 'ped') P.modal = Object.assign({}, P.modal, { o, avisar: d.e === 'cobrado' ? 'pago_ok' : null }); else P.modal = null;
    pintar(); toast(d.e === 'cobrado' ? 'Cobro registrado' : 'Pedido actualizado');
  } catch (e) { mm(e.message); }
});
on('p-foto', async (d, el) => {
  try { const f = el.files[0]; if (!f) return; const box = $('#foto-box'); if (box) box.insertAdjacentHTML('afterbegin', '<p class="hint" id="foto-sub"><span class="spin"></span> Subiendo…</p>'); const b = await redimensionar(f, 900); P.modal.foto = await api.subirFoto(P.t.id, b, (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()))); const bx = $('#foto-box'); if (bx) bx.innerHTML = fotoHtml(P.modal.foto); } catch (e) { const s2 = $('#foto-sub'); if (s2) s2.remove(); mm(e.message); }
});
const formProd = () => document.querySelector('form[data-submit=p-prod]');
const busqueda = () => { const f = formProd(); const marca = f && f.marca ? f.marca.value.trim() : ''; const n = limpiarNombre(f && f.nombre ? f.nombre.value : '', marca).nombre; return [n, marca && !n.toLowerCase().includes(marca.toLowerCase()) ? marca : ''].filter(Boolean).join(' '); };
on('p-fbuscar', (d, el) => { el.href = 'https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(busqueda() + ' producto'); });
on('p-fficha', (d, el) => { el.href = 'https://www.google.com/search?q=' + encodeURIComponent(busqueda() + ' ficha técnica características'); });
on('p-fprompt', () => { const f = formProd(); copiar(promptFoto(f && f.nombre ? f.nombre.value : '', f && f.marca ? f.marca.value.trim() : '')); toast('Indicación copiada: pegala en ChatGPT o Gemini (si tenés una foto del producto, adjuntala)'); });
on('p-wtraer', async (d, b) => {
  const inp = $('#p-wurl'), url = inp ? inp.value.trim() : ''; if (!url) { mm('Pegá el enlace de la página del producto o de la foto.'); return; }
  b.disabled = true; const t0 = b.textContent; b.innerHTML = '<span class="spin"></span>';
  try {
    const r = await fichaDesdeEnlace(url, (u, x) => api.leerWeb(u, x));
    const hecho = [];
    if (r.imagen) { const bl = await api.fotoWeb(r.imagen); const w = await redimensionar(new File([bl], 'foto', { type: bl.type || 'image/jpeg' }), 900); P.modal.foto = await api.subirFoto(P.t.id, w, (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()))); hecho.push('la foto'); }
    const f = formProd();
    if (f && r.descripcion && f.descripcion && !f.descripcion.value.trim()) { f.descripcion.value = r.descripcion; hecho.push('la descripción'); }
    if (f && r.marca && f.marca && !f.marca.value.trim()) { f.marca.value = r.marca.slice(0, 60); hecho.push('la marca'); }
    const bx = $('#foto-box'); if (bx && r.imagen) bx.innerHTML = fotoHtml(P.modal.foto);
    mm(hecho.length ? 'Listo: trajimos ' + hecho.join(', ').replace(/, ([^,]*)$/, ' y $1') + '. Revisalo y tocá Guardar.' : 'La página no tenía datos nuevos para este producto (la descripción que ya escribiste no se cambia).', true);
  } catch (e) { mm(e.message); }
  if (b.isConnected) { b.disabled = false; b.textContent = t0; }
});
// v2.36 · Fichas comerciales con IA (Eskala IA): escribe la descripción con lo que ya está en el formulario.
// v2.45 · catálogo maestro: completar marca, descripción y foto (y el nombre, si estaba cortado); el administrador aporta
const maeBtn = () => `<div class="ficha-ia"><button type="button" class="btn btn-s btn-sm" data-act="p-mae">Completar desde el catálogo</button>${P.esAdmin ? '<button type="button" class="btn btn-s btn-sm" data-act="p-mae-aportar">Aportar al catálogo maestro</button>' : ''}</div>`;
on('p-mae', async () => {
  const f = document.querySelector('form[data-submit=p-prod]'), bx = $('#p-mae'); if (!f || !bx) return;
  const n = f.nombre.value.trim(); if (claveM(n).length < 4) { bx.innerHTML = '<p class="hint">Escribí el nombre primero.</p>'; return; }
  bx.innerHTML = '<p class="hint">Buscando…</p>';
  const q = conMarca(n, f.marca.value);   // v2.50.1: con la marca adelante si el nombre no la trae
  const L = ((await buscarMaestro([q], { forzar: true })).get(q) || []).filter(m => m.puntaje >= 0.5); P.modal.mae = L;
  bx.innerHTML = L.length ? `<div class="mae-l">${L.map((m, i) => `<div class="mae-o">${m.foto_url ? `<img src="${esc(m.foto_url)}" alt="">` : ''}<span><b>${esc(nombreDe(m))}</b><small>${esc([m.marca, m.categoria].filter(Boolean).join(' · '))}${m.descripcion ? ' · con descripción' : ''}${m.foto_url ? ' · con foto' : ''}</small></span><button type="button" class="btn btn-p btn-sm" data-act="p-mae-usar" data-i="${i}">Usar</button></div>`).join('')}</div>` : maestroError() ? `<div class="err-box">No pudimos buscar en el catálogo: ${esc(maestroError())}</div>` : '<p class="hint">No lo encontramos en el catálogo. Si lo conocés, escribilo con la marca y el nombre del perfume (sin el tamaño).</p>';
});
on('p-mae-usar', d => {
  const m = (P.modal.mae || [])[+d.i], f = document.querySelector('form[data-submit=p-prod]'); if (!m || !f) return;
  const kn = claveM(nombreDe(m)), ko = claveM(f.nombre.value);
  if (kn.startsWith(ko) && kn !== ko) f.nombre.value = nombreDe(m).slice(0, 160);   // el nombre venía cortado
  if (m.marca && !f.marca.value.trim()) f.marca.value = m.marca.slice(0, 60);
  if (m.descripcion && !f.descripcion.value.trim()) { f.descripcion.value = m.descripcion.slice(0, 2000); f.descripcion.rows = 6; }
  const sinFoto = P.modal.foto !== undefined ? !P.modal.foto : !(P.modal.p || {}).imagen_url;
  if (m.foto_url && sinFoto) { P.modal.foto = m.foto_url; const fb = $('#foto-box'); if (fb) fb.innerHTML = fotoHtml(m.foto_url); }
  const bx = $('#p-mae'); if (bx) bx.innerHTML = '<p class="ok-box">Listo: completamos lo que faltaba. Revisalo y guardá.</p>';
  api.maestroUsado([m.id]);
});
on('p-mae-aportar', async () => {
  const f = document.querySelector('form[data-submit=p-prod]'), bx = $('#p-mae'); if (!f || !bx) return;
  const foto = P.modal.foto !== undefined ? P.modal.foto : (P.modal.p || {}).imagen_url;
  try { await api.maestroGuardar({ nombre: f.nombre.value.trim(), marca: f.marca.value.trim(), categoria: f.categoria.value.trim(), rubro: P.t.rubro || '', descripcion: f.descripcion.value.trim(), foto_url: foto && /^https:\/\//.test(foto) ? foto : '' }); bx.innerHTML = '<p class="ok-box">Sumado al catálogo maestro (sin precios). Ya lo pueden usar todas las tiendas.</p>'; }
  catch (e) { bx.innerHTML = `<div class="err-box">${esc(e.message)}</div>`; }
});
const fichaBtn = () => `<div class="ficha-ia"><button type="button" class="btn btn-s btn-sm" data-act="p-ficha">Escribir ficha con IA${can('fichas') ? '' : ' <span class="tag warn">Eskala IA</span>'}</button>${can('fichas') ? '<span class="hint">Usa el nombre, la marca, las opciones y lo que ya escribiste. La revisás antes de guardar.</span>' : ''}</div>`;
const fichaPrev = t => `<div class="ficha-prev"><div class="ficha-tx">${esc(t)}</div><div class="ficha-bts"><button type="button" class="btn btn-p btn-sm" data-act="p-ficha-usar">Usar esta</button><button type="button" class="btn btn-s btn-sm" data-act="p-ficha" data-otra="1">Otra versión</button><button type="button" class="btn btn-s btn-sm" data-act="p-ficha-no">Descartar</button></div><p class="hint">Revisala antes de guardar: la IA usa solo los datos que cargaste, pero el producto lo conocés vos.</p></div>`;
on('p-ficha', async (d, b) => {
  const f = formProd(), box = $('#p-ficha'); if (!f || !box) return;
  if (!can('fichas')) { box.innerHTML = `<div class="locked" style="margin-top:8px"><b>Fichas comerciales con IA</b><p style="margin:6px 0">Escribe la descripción de cada producto a partir de los datos cargados.</p><span class="tag warn">Plan Eskala IA</span><br><button type="button" class="btn btn-p btn-sm lock-cta" data-act="p-planes" data-p="api">Ver planes y activar</button></div>`; return; }
  const nombre = f.nombre.value.trim(); if (nombre.length < 3) { mm('Escribí primero el nombre del producto.'); return; }
  const u = f.unidad, cont = $('#p-cont');
  const datos = { nombre, marca: f.marca.value.trim(), categoria: f.categoria.value.trim(), variantes: parseVars(f.variantes.value), unidad: u ? u.options[u.selectedIndex].text : '',
    contenido: cont && !cont.hidden && f.contenido ? f.contenido.value : '', actual: f.descripcion.value.trim(), anterior: d.otra ? (P.modal.fichaIA || '') : '' };
  const bs = [...document.querySelectorAll('[data-act=p-ficha]')]; bs.forEach(x => { x.disabled = true; });
  box.innerHTML = `<p class="hint ficha-esp"><span class="spin"></span> ${d.otra ? 'Escribiendo otra versión…' : 'Escribiendo la ficha…'}</p>`;
  try { const r = await api.fichaIA(datos); P.modal.fichaIA = r.ficha; const bx = $('#p-ficha'); if (bx) bx.innerHTML = fichaPrev(r.ficha); }
  catch (e) { const bx = $('#p-ficha'); if (bx) bx.innerHTML = `<div class="err-box" style="margin-top:8px">${esc(e.message)}</div>`; }
  bs.forEach(x => { if (x.isConnected) x.disabled = false; });
});
on('p-ficha-usar', () => { const f = formProd(), bx = $('#p-ficha'); if (!f || !P.modal.fichaIA) return; f.descripcion.value = P.modal.fichaIA; f.descripcion.rows = 7; if (bx) bx.innerHTML = ''; mm('Listo: la ficha quedó en la descripción. Revisala y tocá Guardar.', true); f.descripcion.focus(); });
on('p-ficha-no', () => { const bx = $('#p-ficha'); if (bx) bx.innerHTML = ''; });
on('p-nofoto', () => { P.modal.foto = null; const bx = $('#foto-box'); if (bx) bx.innerHTML = fotoHtml(null); });
// v2.39.1 · "desde 1 unidad, sin mínimo": se ofrece si la tienda tiene compra mínima (o el producto ya está exento) y la base tiene la migración 34
const hayExento = p => (P.prods || []).some(x => 'exento_minimo' in x) && (p.exento_minimo || Number(P.t.compra_minima) > 0 || Number(P.t.compra_minima_unidades) > 0);
on('p-prev', () => { const f = document.querySelector('form[data-submit=p-prod]'), bx = $('#pprev'); if (!f || !bx) return; const mp = f.margen_propio.value; bx.innerHTML = prevHtml(f.costo_usd.value, mp === '' ? null : Number(mp) / 100, datosForm(f)); const t = $('#pr-t'); if (t) t.dispatchEvent(new Event('change', { bubbles: true })); });
on('p-uni', (d, el) => { const c = $('#p-cont'); if (c) c.hidden = !['pack', 'bulto', 'caja', 'display'].includes(el.value); });
on('p-prod', async (d, f) => {
  const fd = new FormData(f), st = fd.get('stock'), mp = fd.get('margen_propio');
  const v = parseVars(fd.get('variantes'));
  const p0 = P.modal.p || {}, foto = P.modal.foto !== undefined ? P.modal.foto : (p0.imagen_url || null);
  const datos = { nombre: fd.get('nombre').trim(), categoria: fd.get('categoria').trim() || 'General', sku: fd.get('sku').trim() || null, marca: fd.get('marca').trim() || null, descripcion: fd.get('descripcion').trim() || null, costo_usd: Number(fd.get('costo_usd')), variantes: v, imagen_url: foto || null, emoji: (fd.get('emoji') || '📦').trim() || '📦', stock: st === '' ? null : Math.max(0, Math.floor(Number(st))), margen_override: mp === '' ? null : (p0.margen_override != null && Math.abs(Number(mp) - Math.round(Number(p0.margen_override) * 10000) / 100) < 0.005 ? Number(p0.margen_override) : Number(mp) / 100), activo: fd.get('activo') === 'on' };
  datos.unidad = fd.get('unidad') || 'unidad';
  if ((P.t.modo_stock || 'stock') === 'mixto') datos.a_pedido = fd.get('a_pedido') === 'on';
  if (fd.has('demora_dias')) datos.demora_dias = Number(fd.get('demora_dias')) >= 1 ? Math.min(120, Math.floor(Number(fd.get('demora_dias')))) : null;
  if (fd.has('pvp_sugerido')) datos.pvp_sugerido = Number(fd.get('pvp_sugerido')) > 0 ? Math.round(Number(fd.get('pvp_sugerido')) * 100) / 100 : null;
  datos.contenido = ['pack', 'bulto', 'caja', 'display'].includes(datos.unidad) && Number(fd.get('contenido')) >= 1 ? Math.floor(Number(fd.get('contenido'))) : null;
  datos.precio_unico = fd.get('precio_unico') === 'on';
  if (fd.has('precio_fijo')) datos.precio_fijo = Number(fd.get('precio_fijo')) >= 1 ? Math.round(Number(fd.get('precio_fijo')) * 100) / 100 : null;   // v2.43
  if (fd.has('escala')) datos.escala = fd.get('escala') || null;
  if (fd.has('minimo')) {   // v2.44: precios por cantidad propios y compra mínima
    const pc = pcLimpio();
    if (pc && (pc.some((x, i) => !(x.p >= 1) || !(x.q >= 1) || (i > 0 && (x.q <= pc[i - 1].q || x.p > pc[i - 1].p))))) { const mm = $('#mm'); if (mm) mm.innerHTML = '<div class="err-box">Precios por cantidad: las cantidades van de menor a mayor y el precio no puede subir al llevar más.</div>'; return; }
    datos.precios_cant = pc; const mn = Math.floor(Number(fd.get('minimo'))); datos.minimo = mn >= 2 ? Math.min(99999, mn) : null;
  }
  if (fd.has('exento_campo')) datos.exento_minimo = fd.get('exento_minimo') === 'on';   // v2.39.1
  tallesDatos(P.modal, fd, datos);
  if (hayV216()) {
    const op = Number(fd.get('oferta_pct')), oh = fd.get('oferta_hasta'), od = fd.get('oferta_desde');
    if (op > 0) {
      if (op > 90) return mm('El descuento de la oferta va de 1 a 90 %.');
      if (!oh || new Date(oh + 'T23:59:59') <= new Date()) return mm('Poné hasta qué día dura la oferta (hoy o más adelante).');
      if (od && od > oh) return mm('La oferta tiene que empezar antes de terminar.');
      Object.assign(datos, { oferta_pct: Math.round(op * 100) / 100, oferta_hasta: finDia(oh), oferta_desde: inicioDia(od) });
    } else Object.assign(datos, { oferta_pct: null, oferta_hasta: null, oferta_desde: null });
    const cb = (P.modal.combo || []).filter(c => c.id && c.id !== p0.id);
    if (cb.length) {
      if (cb.reduce((a, c) => a + c.cant, 0) < 2) return mm('Un combo tiene que traer al menos 2 unidades.');
      datos.combo = cb.map(c => ({ id: c.id, cant: Math.max(1, Math.min(99, Math.floor(c.cant))) })); datos.combo_desc = Math.max(0, Math.min(90, Number(fd.get('combo_desc')) || 0));
      datos.precio_unico = true; datos.stock = null;
    } else { datos.combo = null; datos.combo_desc = 0; }
  }
  // promo propia del producto (v2.26: vive en Promociones; un combo no lleva porque ya tiene su descuento)
  const conPromo = hayPromo() && !datos.combo && !!document.querySelector('#pm-pr'); let promoNueva = null;
  if (conPromo) { try { promoNueva = promoDe(fd); } catch (e) { return mm(e.message); } }
  try {
    const id = p0.id; if (!id) datos.tenant_id = P.t.id;
    const g = await api.guardarProducto(id, datos), pid = id || (g && g.id), antes = id ? propiaDe(p0) : null;
    if (conPromo && pid && JSON.stringify(antes ? antes.regla : null) !== JSON.stringify(promoNueva)) { await api.promoProducto(pid, promoNueva); P.promos = await api.misPromos(); }
    P.prods = await api.misProductos(); auditorViejo(); P.modal = null; pintar(); toast(g && datos.activo && g.activo === false ? `Se guardó pausado: el plan Gratis publica hasta ${limiteDe(P.t)} productos` : 'Producto guardado');
  } catch (e) { mm(/stock_talles/.test(e.message) ? 'Para guardar el stock por talle falta correr la migración v2.24 en Supabase.' : /promo/.test(e.message) ? 'Revisá la promo por cantidad (o corré la migración v2.25 en Supabase).' : e.message); }
});
on('p-borrar', async (d, b) => { if (!confirmar(b, '¿Eliminar? Tocá de nuevo para confirmar')) return; try { await api.borrarProducto(d.id); P.prods = await api.misProductos(); auditorViejo(); P.modal = null; pintar(); toast('Eliminado'); } catch (e) { mm(e.message); } });
on('p-guardar', async (d, f) => {
  const fd = new FormData(f), b = $('#aj-go'); b.disabled = true;
  const m = n => { const x = fd.get('m' + n); return x === null || String(x).trim() === '' ? Number(P.t['margen_' + n]) : Number(x) / 100; };   // vacío = el que ya tenía
  const c = { whatsapp: String(fd.get('whatsapp')).replace(/\D/g, ''), cotizacion_usd: Number(fd.get('cotizacion_usd')), compra_minima: Math.max(0, Math.round(Number(fd.get('compra_minima')) || 0)), margen_1: m(1), margen_3: m(3), margen_6: m(6), margen_12: m(12) };
  // v2.39: "Precios por mayor" (prendido/apagado) + "Lista aparte para revendedores" = la modalidad de siempre
  if (fd.has('pxm_campo')) { const on = fd.get('pxm') === 'on', priv = fd.has('pxm_priv_campo') ? fd.get('pxm_privada') === 'on' : P.t.modalidad === 'hibrido'; c.modalidad = modoDe(on, priv); }
  else if (fd.get('modalidad')) c.modalidad = fd.get('modalidad');
  if (fd.has('compra_minima_unidades')) { c.compra_minima_unidades = Math.max(0, Math.min(100000, Math.floor(Number(fd.get('compra_minima_unidades')) || 0))); c.compra_minima_modo = fd.get('compra_minima_modo') === 'ambos' ? 'ambos' : 'cualquiera'; }
  if (fd.has('nombre')) { const n = String(fd.get('nombre')).trim(); if (n.length >= 2) c.nombre = n.slice(0, 60); }   // v2.39: el nombre también se cambia desde Ajustes
  if (fd.has('gastos_fijos')) c.gastos_fijos = Number(fd.get('gastos_fijos') || 0);
  if (fd.has('margen_piso')) c.margen_piso = Number(fd.get('margen_piso') || 0) / 100;
  if (fd.has('alias_cobro')) c.alias_cobro = String(fd.get('alias_cobro')).trim() || null;   // v2.39: el alias pasó a Tienda → Cobros y envíos
  if (RUBROS[fd.get('rubro')]) c.rubro = fd.get('rubro');
  if (fd.has('escala_grupo')) c.escala_grupo = ['categoria', 'carrito'].includes(fd.get('escala_grupo')) ? fd.get('escala_grupo') : 'producto';
  const mal = msg => { $('#aj-m').innerHTML = `<div class="err-box">${esc(msg)}</div>`; b.disabled = false; window.scrollTo(0, 0); };
  if (fd.has('q0')) {   // v2.43: cantidades de los precios por mayor (x3 · x6 · x12 o las que elija)
    const q = [0, 1, 2].map(i => Math.floor(Number(fd.get('q' + i))));
    if (!(q[0] >= 2 && q[0] < q[1] && q[1] < q[2] && q[2] <= 9999)) return mal('Las cantidades van de menor a mayor, desde 2 (por ejemplo x3 · x6 · x12).');
    c.escala_cant = q;
    const u = P.t.usd_desde, k = cantidades(P.t).indexOf(+u);
    if (u != null && +u !== 1 && !q.includes(+u)) c.usd_desde = k >= 0 ? q[k] : null;   // "en dólares desde" sigue al mismo nivel
  }
  if (!(c.margen_1 >= c.margen_3 && c.margen_3 >= c.margen_6 && c.margen_6 >= c.margen_12)) return mal('Los márgenes van de mayor a menor: llevando más, se paga menos.');
  const ef = escalasForm(); if (ef.err) return mal(ef.err); if (ef.v) c.escalas = ef.v;
  if (fd.has('niv0')) {   // v2.33: nombres de los niveles (vacíos o iguales a los de siempre = se quitan)
    const n = [0, 1, 2, 3].map(i => String(fd.get('niv' + i) || '').replace(/[<>\r\n\t]/g, '').trim().slice(0, 20)), d = Object.assign({}, P.t.diseno || {});
    if (n.every(Boolean) && JSON.stringify(n) !== JSON.stringify(NIV_DEF)) d.niveles = n; else delete d.niveles;
    if (JSON.stringify(d) !== JSON.stringify(P.t.diseno || {})) c.diseno = d;
  }
  c.modo_stock = fd.get('modo_stock') || 'stock'; c.demora_encargo = Math.max(1, Math.min(120, Math.floor(Number(fd.get('demora_encargo')) || 7)));
  if (can('pixel')) c.pixel_id = (fd.get('pixel_id') || '').trim() || null;
  if (can('pixel') && 'ga4_id' in P.t) {   // v2.33: Google Analytics 4
    const g = String(fd.get('ga4_id') || '').trim().toUpperCase();
    if (g && !/^G-[A-Z0-9]{6,16}$/.test(g)) { $('#aj-m').innerHTML = '<div class="err-box">El ID de Google Analytics 4 empieza con G- y sigue con letras y números (por ejemplo G-AB12CD34EF). Lo encontrás en Analytics → Administrar → Flujos de datos.</div>'; b.disabled = false; window.scrollTo(0, 0); return; }
    c.ga4_id = g || null;
  }
  if (can('webhook')) c.webhook_url = (fd.get('webhook_url') || '').trim() || null;
  try { P.t = await api.guardarTienda(P.t.id, c) || P.t; resetEscalas(); toast('Cambios guardados'); pintar(); }
  catch (e) { $('#aj-m').innerHTML = `<div class="err-box">${esc(e.message)}</div>`; b.disabled = false; window.scrollTo(0, 0); }
});
on('p-codigo', async (d, f) => {
  const c = new FormData(f).get('codigo').trim();
  try { await api.setCodigo(c); P.t = await api.miTienda(); toast('Código guardado'); pintar(); } catch (e) { $('#cod-m').innerHTML = `<div class="err-box">${esc(e.message)}</div>`; }
});
on('p-codigo-off', async () => { try { await api.setCodigo(null); P.t = await api.miTienda(); toast('Código quitado'); pintar(); } catch (e) { toast(e.message); } });
on('p-recont', async d => { try { await api.marcarCarrito(d.id); const c = P.carritos.find(x => x.id === d.id); if (c) c.recontactado = true; setTimeout(pintar, 300); } catch (e) { } });
on('p-delcar', async (d, b) => { if (!confirmar(b, '¿Borrar?')) return; try { await api.borrarCarrito(d.id); P.carritos = await api.misCarritos(); pintar(); } catch (e) { toast(e.message); } });
