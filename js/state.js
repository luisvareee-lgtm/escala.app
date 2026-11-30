// Estado compartido del panel y reglas de plan (espejo de las del servidor: la verdad siempre la decide la base de datos).
export const P = { t: null, tab: 'resumen', prods: [], pedidos: [], items: [], carritos: [], eventos: [], revs: [], provs: [], modal: null, repintar: () => { } };
export const RANK = { base: 0, pro: 1, api: 2 };
// Plan pagado por transferencia: vale hasta plan_hasta + 3 días de tolerancia (igual que plan_efectivo en la base).
// v2.33: sin plan pago vigente (prueba terminada, plan vencido o suscripción pausada/cancelada) la tienda queda en Gratis.
export const TOLERANCIA_DIAS = 3;
export const planVencido = t => !!(t && t.plan !== 'base' && t.plan_hasta && t.suscripcion_estado !== 'activa' && new Date(t.plan_hasta).getTime() + TOLERANCIA_DIAS * 864e5 < Date.now());
const suscCortada = t => t.plan !== 'base' && !t.plan_hasta && (t.suscripcion_estado === 'pausada' || t.suscripcion_estado === 'cancelada');
export const planEf = t => (t.trial_ends_at && new Date(t.trial_ends_at) > new Date()) ? 'api' : (planVencido(t) || suscCortada(t)) ? 'base' : (t.plan || 'base');
// v2.40 · Plan Gratis: publica hasta 50 productos (las tiendas de antes de la v2.40, 100). Espejo de limite_productos en la
// base, que es la que decide. Después de la prueba (o de que venza un plan pago) hay 7 días de gracia sin límite.
export const LIMITE_GRATIS = 50;
export const limiteDe = t => t && Number(t.limite_productos_override) > 0 ? Number(t.limite_productos_override) : LIMITE_GRATIS;
const DIA_MS = 864e5;
export const graciaHasta = t => { const L = [t && t.trial_ends_at && new Date(t.trial_ends_at).getTime(), t && t.plan_hasta && new Date(t.plan_hasta).getTime() + 3 * DIA_MS].filter(x => x > 0); return L.length ? new Date(Math.max(...L) + 7 * DIA_MS) : null; };
export const enGracia = t => { const g = graciaHasta(t); return !!(g && g > new Date()); };
export const limiteProductos = t => planEf(t) === 'base' && !enGracia(t) ? limiteDe(t) : null;
// ids de los productos que se ven en la tienda con el límite (los primeros publicados, como en la base)
// Antes de cargar varios de una: los que no entran en el plan Gratis se guardan pausados (la base hace lo mismo). Devuelve cuántos.
export function pausarFueraDeCupo(filas) {
  const lim = limiteProductos(P.t); if (lim == null) return 0;
  let libres = lim - (P.prods || []).filter(p => p.activo).length, n = 0;
  filas.forEach(f => { if (f.activo === false) return; if (libres > 0) { libres--; return; } f.activo = false; n++; });
  return n;
}
export function idsEnCupo(t, prods) {
  const lim = limiteProductos(t); if (lim == null) return null;
  return new Set(prods.filter(p => p.activo).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id))).slice(0, lim).map(p => p.id));
}
// v2.33: Gratis (base) = catálogo de hasta 100 productos con 1 precio, carga Excel/CSV y pedidos por WhatsApp. Todo lo demás, desde el plan Pro.
const MIN = { importar: 0, escalas: 1, pdf: 1, ocr: 1, presupuestos: 1, caja: 1, cobranzas: 1, resultado: 1, push: 1, flyers: 1, sinmarca: 1, dominio: 2, hibrido: 1, pixel: 1, usd: 1, dashboard: 1, usuarios: 2, fichas: 2, auditor: 2, flyerIA: 1, shorts: 1, videoIA: 1, carritos: 1, seguimiento: 1, stock: 1, multinivel: 1, proveedores: 1, mercado: 1, webhook: 2 };
export const can = f => RANK[planEf(P.t)] >= (MIN[f] ?? 9);
export const PLAN_NOMBRE = { base: 'Gratis', pro: 'Pro', api: 'Eskala IA' };
// Herramienta bloqueada en el plan actual: tarjeta con el botón para ver planes (mismo formato en todo el panel).
export const bloqueo = (titulo, texto, f = 'pro') => `<div class="locked" data-bloqueo="${f}"><b>${titulo}</b><p style="margin:6px 0">${texto}</p><span class="tag warn">🔒 Plan ${MIN[f] >= 2 ? PLAN_NOMBRE.api : PLAN_NOMBRE.pro}</span><br><button class="btn btn-p btn-sm lock-cta" data-act="p-planes" data-p="${MIN[f] >= 2 ? 'api' : 'pro'}">Ver planes y activar</button></div>`;
// Flyers en Gratis: 3 por mes. Se cuentan en este navegador (es una prueba; no hay datos que proteger).
export const FLYERS_GRATIS = 3;
const flyKey = () => 'flyers:' + (P.t && P.t.id) + ':' + new Date().toISOString().slice(0, 7);
export const flyersUsados = () => { try { return Number(localStorage.getItem(flyKey())) || 0; } catch (e) { return 0; } };
export function usarFlyer() {
  if (can('flyers')) return true;
  const n = flyersUsados(); if (n >= FLYERS_GRATIS) return false;
  try { localStorage.setItem(flyKey(), String(n + 1)); } catch (e) { }
  return true;
}
export const aviso = f => can(f) ? '' : ' <span class="tag warn">🔒 ' + (MIN[f] >= 2 ? 'Eskala IA' : 'Pro') + '</span>';
// mismo cálculo que la base de datos (solo para mostrar; el pedido siempre lo calcula el servidor)
// precio de venta en pesos enteros, redondeado hacia arriba a la decena. El round() saca los centavos que deja pasar
// un costo en pesos a dólares y de vuelta ($70.000 → 70.000,04): si no, quedaba $105.010 en vez de $105.000.
export const precioArs = (costo, cot, margen) => Math.ceil(Math.round(Number(costo) * Number(cot) * (1 + Number(margen))) / 10) * 10;

// ---- v2.43 · escalas a medida (espejo de escala_de / margen_nivel / precio_nivel de la base) ----
// La general: x1 · x3 · x6 · x12 (o las cantidades que eligió la tienda) con los márgenes de Ajustes.
export const cantidades = t => Array.isArray(t.escala_cant) && t.escala_cant.length === 3 ? t.escala_cant.map(Number) : [3, 6, 12];
export const escalaGeneral = t => { const c = cantidades(t); return { id: null, nombre: 'General', usd_desde: t.usd_desde ?? null, niveles: [{ q: 1, m: +t.margen_1 }, { q: c[0], m: +t.margen_3 }, { q: c[1], m: +t.margen_6 }, { q: c[2], m: +t.margen_12 }] }; };
export const escalasPropias = t => Array.isArray(t.escalas) ? t.escalas : [];
// prioridad: la elegida en el producto → la de su categoría → la general ('def' = la general a mano)
export function escalaDe(t, esc, cat) {
  const L = escalasPropias(t);
  const e = (esc && esc !== 'def' && L.find(x => x.id === esc)) || (esc !== 'def' && L.find(x => Array.isArray(x.cats) && x.cats.includes(cat || '')));
  return e || escalaGeneral(t);
}
export function margenNivel(t, esc, qty, may, ovr, conEscalas) {
  const m1 = +esc.niveles[0].m, o = ovr == null || ovr === '' ? null : +ovr;
  if (!may) return o != null ? o : m1;
  let b = m1; if (conEscalas) esc.niveles.forEach(n => { if ((qty || 1) >= +n.q) b = +n.m; });
  return Math.max(Math.min(+t.margen_piso || 0, b), b + (o != null ? o - m1 : 0));
}
// v2.44: precios por cantidad propios del producto ([{q, p}], los de una publicación de WhatsApp): mandan sobre la escala
export const preciosPropios = p => Array.isArray(p && p.precios_cant) && p.precios_cant.length >= 2 ? p.precios_cant : null;
export function escalaProd(t, p) {
  const pc = preciosPropios(p);
  return pc ? { id: 'p', nombre: 'Propia', usd_desde: null, niveles: pc.map(x => ({ q: +x.q, m: 0 })) } : escalaDe(t, p.escala || null, p.categoria);
}
// precio (antes de ofertas y combos) llevando qty unidades. p: { costo_usd, margen_override, precio_fijo, precio_unico, escala, categoria, precios_cant }
export function precioNivel(t, p, qty, may, conEscalas) {
  const pc = preciosPropios(p);
  if (pc) { if (!may || !conEscalas || p.precio_unico) return +pc[0].p; let r = +pc[0].p; pc.forEach(x => { if ((qty || 1) >= +x.q) r = +x.p; }); return r; }
  const c = Number(p.costo_usd) || 0, pf = Number(p.precio_fijo) > 0 ? Number(p.precio_fijo) : 0, esc = escalaDe(t, p.escala || null, p.categoria);
  if (pf && (!may || (qty || 1) <= 1 || !conEscalas || c <= 0 || p.precio_unico)) return pf;
  const v = precioArs(c, t.cotizacion_usd, margenNivel(t, esc, p.precio_unico ? 1 : qty, may, p.margen_override, conEscalas));
  return pf ? Math.min(pf, v) : v;
}
