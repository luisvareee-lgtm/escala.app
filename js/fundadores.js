// Programa Fundadores, "Sugerir una mejora" y la administración de la plataforma.
// La administración solo aparece para quien figure como admin en la base (la base vuelve a comprobarlo en cada acción).
import { esc, on, toast, waLink, confirmar, fmt } from './util.js';
import { P, PLAN_NOMBRE, planVencido } from './state.js';
import { api } from './api.js';
import { urlTiendaDe, PLANES, MARCA, RESERVADOS } from './marca.js';
import { RUBROS } from './rubro.js';
import { maestroAdminHtml } from './maestro_admin.js';
import { iaAdminHtml } from './ia_admin.js';

/* ---------- la prueba: cuántos días quedan y cómo decirlo ---------- */
export const SIN_VENC = 3650;   // más de 10 años = "sin vencimiento" (la base guarda una fecha lejana)
export const diasDe = t => t && t.trial_ends_at ? Math.ceil((new Date(t.trial_ends_at) - Date.now()) / 864e5) : 0;
const fechaLarga = s => new Date(s).toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });
// texto del botón de plan arriba del panel
export function chipPlan(t) {
  const d = diasDe(t);
  if (d > SIN_VENC) return t.fundador ? '⭐ Fundador' : 'Prueba sin vencimiento';
  if (d > 0) return (t.fundador ? '⭐ Fundador: ' : 'Prueba: ') + d + ' d';
  if (planVencido(t)) return PLAN_NOMBRE.base;   // plan pagado por transferencia que venció
  return PLAN_NOMBRE[t.plan] || t.plan;
}
// la frase de la prueba en Planes y en Ajustes
export function pruebaFrase(t) {
  const d = diasDe(t); if (d <= 0) return '';
  const cuanto = d > SIN_VENC ? 'tenés todo desbloqueado, sin fecha de vencimiento' : `te ${d === 1 ? 'queda' : 'quedan'} <b>${d} ${d === 1 ? 'día' : 'días'}</b> con todo desbloqueado (hasta el ${esc(fechaLarga(t.trial_ends_at))})`;
  return t.fundador
    ? `⭐ <b>Sos fundador de la plataforma</b>: ${cuanto}. Gracias por ayudarnos a mejorarla: contanos qué te falta con “Sugerir una mejora”. `
    : `Estás en la prueba gratis: ${cuanto}. `;
}

/* ---------- cupos de fundadores (portada y registro) ---------- */
export const cuposHtml = () => '<p class="fund-cupos" id="fund-cupos" hidden></p>';
export async function cargarCupos() {
  const el = document.getElementById('fund-cupos'); if (!el && !document.querySelector('.dias-prueba')) return;
  try {
    const c = await api.cupos(); if (!c) return;
    // los días de la prueba común salen de la configuración (Administración → Programa Fundadores)
    if (+c.prueba_dias > 0) document.querySelectorAll('.dias-prueba').forEach(s => { s.textContent = +c.prueba_dias; });
    // v2.40: el Programa Fundadores ya no se ofrece en la portada ni en el registro (el plan Gratis es la puerta de entrada)
  } catch (e) { }   // base sin la v2.17: no se muestra nada
}

/* ---------- "Sugerir una mejora" (cualquier comercio) ---------- */
const SG = { txt: '', enviando: false, ok: false, err: '' };
export function sugerirHtml() {
  return `<div class="modal-bg" data-act="p-cerrar-bg"><div class="modal" role="dialog" aria-modal="true" aria-label="Sugerir una mejora"><div class="view-title">💡 Sugerir una mejora</div>
    ${SG.ok ? `<p class="ok-box">¡Gracias! Leemos todas las sugerencias y nos ayudan a decidir qué hacer primero.</p><button class="btn btn-p" data-act="p-cerrar">Listo</button>`
    : `<p class="hint">¿Qué le falta a tu tienda o qué te costó usar? Contalo como se lo dirías a un amigo: lo lee la persona que arma la plataforma.</p>
    ${SG.err ? `<div class="err-box">${esc(SG.err)}</div>` : ''}
    <form data-submit="sg-enviar"><div class="fg"><label class="flabel" for="sg-t">Tu idea o problema</label><textarea class="fi" id="sg-t" name="texto" rows="5" maxlength="2000" required minlength="3" placeholder="Ej: me gustaría poder hacer cupones de descuento 2x1" data-input="sg-t">${esc(SG.txt)}</textarea></div>
    <div class="stack"><button class="btn btn-p" type="submit" ${SG.enviando ? 'disabled' : ''}>${SG.enviando ? 'Enviando…' : 'Enviar sugerencia'}</button><button type="button" class="btn btn-s" data-act="p-cerrar">Cancelar</button></div></form>`}
  </div></div>`;
}
on('p-sugerir', () => { Object.assign(SG, { txt: '', enviando: false, ok: false, err: '' }); P.modal = { tipo: 'sugerir' }; P.repintar(); setTimeout(() => { const t = document.getElementById('sg-t'); if (t) t.focus(); }, 50); });
on('sg-t', (d, el) => { SG.txt = el.value; });
on('sg-enviar', async (d, f) => {
  SG.txt = new FormData(f).get('texto') || ''; SG.enviando = true; SG.err = ''; P.repintar();
  try { await api.enviarSugerencia(SG.txt); SG.ok = true; }
  catch (e) { SG.err = /enviar_sugerencia|schema cache|does not exist/i.test(e.message) ? 'Esta opción se activa cuando se actualice la plataforma. Mientras tanto, escribinos desde Ayuda.' : e.message; }
  SG.enviando = false; P.repintar();
});

/* ---------- administración de la plataforma ---------- */
const AD = { tiendas: null, sugs: null, cfg: null, pagos: [], err: '', f: 'todas', q: '', cargando: false, planDe: '', pf: null, trDe: '', slDe: '', nd: false };
// v2.31: tiendas que prestaron la suya como demo (permiso de la dueña) y cuáles salen en la portada
const demoDe = x => (AD.demos && AD.demos.get(x.slug)) || null;
const demoTag = x => { const d = demoDe(x); return !d || !d.demo_activa ? '' : d.demo_portada ? '<span class="tag ok">🎬 En la portada</span>' : '<span class="tag">🎬 Prestó su tienda</span>'; };
const demoBtn = x => { const d = demoDe(x); if (!d || !d.demo_activa) return ''; const s = esc(x.slug);
  return d.demo_portada ? `<button class="btn btn-s btn-sm" data-act="ad-demo" data-s="${s}" data-v="0">Sacar de la portada</button><a class="btn btn-s btn-sm" href="${esc(urlTiendaDe(x.slug, '?demo'))}" target="_blank" rel="noopener">Ver demo</a>`
    : `<button class="btn btn-p btn-sm" data-act="ad-demo" data-s="${s}" data-v="1">🎬 Mostrar en la portada</button><a class="btn btn-s btn-sm" href="${esc(urlTiendaDe(x.slug, '?demo'))}" target="_blank" rel="noopener">Ver demo</a>`; };
on('ad-demo', async d => {
  const orden = d.v === '1' ? [...(AD.demos || new Map()).values()].filter(x => x.demo_portada).length + 1 : null;
  try { await api.adminDemoPortada(d.s, d.v === '1', orden); toast(d.v === '1' ? '🎬 Ya aparece en la portada' : 'La sacaste de la portada'); } catch (e) { toast(e.message); }
  await recargarTiendas();
});
export const resetAdmin = () => Object.assign(AD, { tiendas: null, sugs: null, cfg: null, pagos: [], err: '', f: 'todas', q: '', cargando: false, planDe: '', pf: null, trDe: '' });
export async function esAdmin() { try { return !!(await api.esAdmin()); } catch (e) { return false; } }
async function cargarAdmin() {
  AD.cargando = true; AD.err = '';
  try { let dm; [AD.tiendas, AD.sugs, AD.cfg, AD.pagos, dm] = await Promise.all([api.adminTiendas(), api.adminSugerencias(), api.cupos(), api.adminPagos().catch(() => []), api.adminDemos()]); AD.demos = new Map((dm || []).map(x => [x.slug, x])); }
  catch (e) { AD.err = e.message; }
  AD.cargando = false; P.repintar();
}
const hace = s => {
  if (!s) return 'nunca';
  const d = Math.floor((Date.now() - new Date(s)) / 864e5);
  return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`;
};
const fechaCorta = s => s ? new Date(s).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';
/* ---------- cobros (v2.23) ---------- */
const DIA = 864e5;
const precioPlan = id => (PLANES.find(p => p.id === id) || {}).precio || 0;
const ANUAL = (() => { const n = Number(MARCA.ANUAL_MESES); return n > 0 && n < 12 ? n : 0; })();
const montoDe = (plan, meses) => plan === 'base' ? 0 : meses === 12 && ANUAL ? precioPlan(plan) * ANUAL : precioPlan(plan) * meses;
const diasHasta = x => x.plan_hasta ? Math.ceil((new Date(x.plan_hasta) - Date.now()) / DIA) : null;
const porTransf = x => x.plan !== 'base' && !!x.plan_hasta && x.suscripcion_estado !== 'activa';
// paga = tiene un plan pago vigente (suscripción activa, o pago anotado y no vencido)
const paga = x => x.plan !== 'base' && (x.suscripcion_estado === 'activa' || (x.plan_hasta ? !planVencido(x) : !!x.ultimo_pago));
const venceEn = (x, n) => porTransf(x) && diasHasta(x) >= 0 && diasHasta(x) <= n;
const vencido = x => porTransf(x) && diasHasta(x) < 0;
// cuánto aporta por mes (si pagó varios meses juntos, el prorrateo de su último pago)
const mensual = x => { const u = x.ultimo_pago; return u && u.plan === x.plan && u.meses > 0 && Number(u.monto) > 0 ? Number(u.monto) / u.meses : precioPlan(x.plan); };
const mesDe = d => { const f = new Date(d); return f.getFullYear() * 12 + f.getMonth(); };
// hasta cuándo quedaría pago (mismo cálculo que admin_plan en la base)
function hastaPrevio(x, plan, meses) {
  if (plan === 'base' || !meses) return null;
  const ahora = Date.now(), te = x.trial_ends_at ? new Date(x.trial_ends_at).getTime() : 0;
  const desde = new Date(Math.max(ahora, x.plan === plan && x.plan_hasta ? new Date(x.plan_hasta).getTime() : ahora, te && te < ahora + 60 * DIA ? te : ahora));
  desde.setMonth(desde.getMonth() + meses); return desde;
}
function estadoDe(x) {
  const d = diasDe(x);
  if (x.suscripcion_estado === 'activa') return ['ok', 'Pagando ' + (PLAN_NOMBRE[x.plan] || x.plan)];
  if (porTransf(x)) {
    const n = diasHasta(x), nom = PLAN_NOMBRE[x.plan] || x.plan;
    if (planVencido(x)) return ['bad', `${nom} · venció el ${fechaCorta(x.plan_hasta)}`];
    if (n < 0) return ['warn', `${nom} · venció (tolerancia)`];
    if (n <= 5) return ['warn', `${nom} · vence ${n === 0 ? 'hoy' : n === 1 ? 'mañana' : `en ${n} días`}`];
    if (d <= 0) return ['ok', `Pagando ${nom} · hasta ${fechaCorta(x.plan_hasta)}`];
  }
  if (d > SIN_VENC) return ['ok', 'Prueba sin vencimiento'];
  if (d > 0) return ['', `Prueba: ${d} ${d === 1 ? 'día' : 'días'}`];
  return x.plan === 'base' ? ['', 'Gratis · prueba vencida'] : ['warn', `${PLAN_NOMBRE[x.plan] || x.plan} · prueba vencida`];
}
const inactiva = x => !(x.pedidos_30d > 0) && (!x.ultimo_ingreso || Date.now() - new Date(x.ultimo_ingreso) > 14 * 864e5);
const FILTROS = [
  ['todas', 'Todas', () => true],
  ['demos', '🧪 Demos internas', x => x.es_demo],
  ['fundadores', '⭐ Fundadores', x => x.fundador],
  ['prueba', 'En prueba', x => diasDe(x) > 0 && x.suscripcion_estado !== 'activa'],
  ['vencida', 'Prueba vencida', x => diasDe(x) <= 0 && x.suscripcion_estado !== 'activa'],
  ['pagando', 'Pagando', paga],
  ['vencen', 'Vencen en 5 días', x => venceEn(x, 5)],
  ['vencidos', 'Vencidos', vencido],
  ['pausadas', '⏸ Pausadas', x => x.estado !== 'activo'],
  ['sinprod', 'Sin cargar productos', x => (x.productos || 0) <= 4],
  ['inactivas', 'Inactivas', inactiva]
];

export function vistaAdmin() {
  if (!AD.tiendas && !AD.cargando && !AD.err) { cargarAdmin(); }
  if (!AD.tiendas) return `<div class="cc"><h3>🛡️ Administración</h3>${AD.err ? `<div class="err-box">${esc(AD.err)}</div><button class="btn btn-s" data-act="ad-recargar">Reintentar</button>` : '<p class="hint"><span class="spin"></span> Cargando tiendas…</p>'}</div>`;
  const L = AD.tiendas, c = AD.cfg || {}, fund = L.filter(x => x.fundador).length;
  const act7 = L.filter(x => x.ultimo_ingreso && Date.now() - new Date(x.ultimo_ingreso) < 7 * 864e5).length;
  const conPed = L.filter(x => x.pedidos > 0).length, pagan = L.filter(paga).length;
  const fn = (FILTROS.find(f => f[0] === AD.f) || FILTROS[0])[2], q = AD.q.trim().toLowerCase();
  const V = L.filter(fn).filter(x => !q || [x.nombre, x.slug, x.email, x.whatsapp].some(s => String(s || '').toLowerCase().includes(q)));
  const nuevas = (AD.sugs || []).filter(s => s.estado === 'nueva').length;
  return `<div class="cc adm"><div class="adm-top"><h3>🛡️ Administración de la plataforma</h3><button class="btn btn-s btn-sm" data-act="ad-recargar">↻ Actualizar</button></div>
    <p class="hint">Solo vos ves esta sección. Cada acción la vuelve a comprobar la base de datos.</p>
    ${AD.err ? `<div class="err-box">${esc(AD.err)}</div>` : ''}
    <div class="adm-kpis">
      <div><b>${L.length}</b><span>tiendas</span></div>
      <div><b>${fund}</b><span>fundadores${c.total != null ? ` de ${c.total} · quedan ${c.quedan}` : ''}</span></div>
      <div><b>${act7}</b><span>entraron en 7 días</span></div>
      <div><b>${conPed}</b><span>con pedidos</span></div>
      <div><b>${pagan}</b><span>pagando</span></div>
    </div>
    <form data-submit="ad-config" class="adm-cfg"><b>Programa Fundadores</b>
      <label>Lugares<input class="fi" name="cupos" type="number" min="0" max="1000" value="${c.total ?? 20}" required></label>
      <label>Días gratis del fundador<input class="fi" name="dias" type="number" min="1" max="3650" value="${c.dias ?? 180}" required></label>
      <label>Días de la prueba común<input class="fi" name="prueba" type="number" min="1" max="365" value="${c.prueba_dias ?? 7}" required></label>
      <button class="btn btn-p btn-sm" type="submit">Guardar</button></form>
    <p class="hint">Las tiendas nuevas son fundadoras solas mientras queden lugares. Para sumar una tienda que ya existe, tocá “⭐ Hacer fundador” en su ficha.</p>
  </div>
  ${cobrosHtml(L)}
  ${demoNuevaHtml()}
  ${iaAdminHtml()}${maestroAdminHtml()}
  <div class="cc adm"><div class="adm-filtros">${FILTROS.map(([k, n, f]) => `<button type="button" class="pill ${AD.f === k ? 'on' : ''}" data-act="ad-f" data-k="${k}" aria-pressed="${AD.f === k}">${n} <small>${L.filter(f).length}</small></button>`).join('')}</div>
    <input class="fi" placeholder="Buscar por nombre, enlace, email o WhatsApp" value="${esc(AD.q)}" data-input="ad-q" aria-label="Buscar tiendas" id="ad-q">
    <div class="adm-lista">${V.map(filaTienda).join('') || '<p class="hint">No hay tiendas con ese filtro.</p>'}</div></div>
  <div class="cc adm" id="adm-sugs"><h3>💡 Sugerencias ${nuevas ? `<span class="tag ok">${nuevas} nuevas</span>` : ''}</h3>
    ${(AD.sugs || []).map(filaSug).join('') || '<p class="hint">Todavía no llegó ninguna. Los comercios las mandan desde Ayuda o desde el menú “Más”.</p>'}</div>`;
}
function cobrosHtml(L) {
  const P2 = L.filter(paga), pro = P2.filter(x => x.plan === 'pro').length, api = P2.filter(x => x.plan === 'api').length, base = P2.filter(x => x.plan === 'base').length;
  const mrr = P2.reduce((a, x) => a + mensual(x), 0), hoy = mesDe(Date.now());
  const pg = AD.pagos || [], este = pg.filter(p => mesDe(p.created_at) === hoy).reduce((a, p) => a + Number(p.monto), 0), ant = pg.filter(p => mesDe(p.created_at) === hoy - 1).reduce((a, p) => a + Number(p.monto), 0);
  const v5 = L.filter(x => venceEn(x, 5)).length, ven = L.filter(vencido).length, ult = pg.slice(0, 6);
  const mes = new Date().toLocaleDateString('es-AR', { month: 'long' });
  return `<div class="cc adm" id="adm-cobros"><h3>💰 Cobros</h3>
    <div class="adm-kpis">
      <div><b>${P2.length}</b><span>pagando${P2.length ? ` · Pro ${pro} · IA ${api}` : ''}</span></div>
      <div><b>${fmt(mrr)}</b><span>facturación mensual estimada</span></div>
      <div><b>${fmt(este)}</b><span>cobrado en ${esc(mes)}${ant ? ` · mes pasado ${fmt(ant)}` : ''}</span></div>
      <button type="button" class="adm-kpi-btn${v5 ? ' warn' : ''}" data-act="ad-f" data-k="vencen"><b>${v5}</b><span>vencen en 5 días</span></button>
      <button type="button" class="adm-kpi-btn${ven ? ' bad' : ''}" data-act="ad-f" data-k="vencidos"><b>${ven}</b><span>vencidos</span></button>
    </div>
    ${ult.length ? `<details class="adm-pagos"><summary>Últimos cobros anotados</summary>${ult.map(p => `<div class="adm-pago"><span>${esc(fechaCorta(p.created_at))}</span><b>${esc(p.nombre)}</b><span>${esc(PLAN_NOMBRE[p.plan] || p.plan)} · ${p.meses ? p.meses + (p.meses === 1 ? ' mes' : ' meses') : 'sin vencimiento'} · ${esc(p.medio)}</span><b>${fmt(p.monto)}</b></div>`).join('')}</details>` : '<p class="hint">Cuando anotes un pago con “💳 Activar plan” en la ficha de una tienda, se suma acá.</p>'}
  </div>`;
}
function recordarHtml(x) {
  if (!x.whatsapp || !(venceEn(x, 5) || vencido(x))) return '';
  const nom = PLAN_NOMBRE[x.plan] || x.plan, datos = [MARCA.PAGO_ALIAS && 'alias ' + MARCA.PAGO_ALIAS, MARCA.PAGO_CBU && 'CBU/CVU ' + MARCA.PAGO_CBU].filter(Boolean).join(' o ');
  const txt = `Hola ${x.nombre}, ¿cómo estás? Te escribo de ${MARCA.NOMBRE}: tu plan ${nom} ${vencido(x) ? 'venció' : 'vence'} el ${new Date(x.plan_hasta).toLocaleDateString('es-AR')}. Para renovarlo podés transferir ${fmt(precioPlan(x.plan))}${datos ? ' al ' + datos : ''} y mandarme el comprobante por acá. ¡Gracias!`;
  return `<a class="btn btn-wa btn-sm" target="_blank" rel="noopener" href="${esc(waLink(x.whatsapp, txt))}">📲 Recordar vencimiento</a>`;
}
function planForm(x) {
  const f = AD.pf || {}, plan = f.plan || (x.plan !== 'base' ? x.plan : 'pro'), meses = f.meses != null ? f.meses : 1, h = hastaPrevio(x, plan, meses), s = esc(x.slug);
  const op = (v, t, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${t}</option>`;
  return `<form class="adm-cfg adm-plan" data-submit="ad-plan" data-s="${s}"><b>💳 Activar o renovar el plan de ${esc(x.nombre)}</b>
    <label>Plan<select class="fi" name="plan" data-change="ad-pf" data-k="plan">${op('pro', 'Pro', plan)}${op('api', 'Eskala IA', plan)}${op('base', 'Gratis (sin cobro)', plan)}</select></label>
    <label>Período<select class="fi" name="meses" data-change="ad-pf" data-k="meses">${op(1, '1 mes', meses)}${op(3, '3 meses', meses)}${op(6, '6 meses', meses)}${op(12, ANUAL ? `12 meses (anual: paga ${ANUAL})` : '12 meses', meses)}${op(0, 'Sin vencimiento', meses)}</select></label>
    <label>Monto cobrado ($)<input class="fi" name="monto" type="number" min="0" step="1" value="${Math.round(montoDe(plan, meses))}" required></label>
    <label>Medio<select class="fi" name="medio">${op('transferencia', 'Transferencia', 'transferencia')}${op('efectivo', 'Efectivo', '')}${op('mercadopago', 'Mercado Pago', '')}${op('otro', 'Otro', '')}</select></label>
    <label>Nota (opcional)<input class="fi" name="nota" maxlength="200" placeholder="Ej: comprobante del 12/11"></label>
    <p class="hint" style="width:100%;margin:0">${plan === 'base' ? `Pasa al plan Gratis: publica hasta ${(AD.tiendas || []).find(y => y.slug === x.slug)?.limite_gratis || 50} productos y no se anota ningún cobro.` : h ? `Queda pago hasta el <b>${esc(h.toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' }))}</b>. Después tiene 3 días de tolerancia y, si no renueva, pasa sola a Gratis.` : 'Queda activo sin fecha de vencimiento.'}</p>
    <button class="btn btn-p btn-sm" type="submit">Anotar pago y activar</button><button class="btn btn-s btn-sm" type="button" data-act="ad-plan-x">Cancelar</button></form>`;
}
function filaTienda(x) {
  const [tono, est] = estadoDe(x), d = diasDe(x), s = esc(x.slug);
  const wsp = x.whatsapp ? waLink(x.whatsapp, `Hola ${x.nombre}, te escribo de la plataforma de tu tienda.`) : '';
  return `<div class="adm-t" data-slug="${s}">
    <div class="adm-h"><b>${esc(x.nombre)}</b>${x.es_demo ? '<span class="tag warn">🧪 Demo interna</span>' : ''}${x.fundador ? '<span class="tag ok">⭐ Fundador</span>' : ''}<span class="tag ${tono}">${esc(est)}</span>${x.estado !== 'activo' ? '<span class="tag warn">Suspendida</span>' : ''}${x.sugerencias ? `<span class="tag">💡 ${x.sugerencias}</span>` : ''}${demoTag(x)}</div>
    <div class="adm-m"><a href="${esc(urlTiendaDe(x.slug))}" target="_blank" rel="noopener">/${s}</a> · <span class="sel">${x.es_demo ? 'cuenta interna de la demo' : esc(x.email || 'sin email')}</span>${wsp ? ` · <a href="${esc(wsp)}" target="_blank" rel="noopener">WhatsApp</a>` : ''} · alta ${esc(fechaCorta(x.created_at))} · ${esc(x.rubro || '')} · ${esc(x.modalidad || '')}</div>
    ${x.ultimo_pago ? `<div class="adm-m">💳 Último pago: ${fmt(x.ultimo_pago.monto)} (${esc(PLAN_NOMBRE[x.ultimo_pago.plan] || x.ultimo_pago.plan)}, ${x.ultimo_pago.meses ? x.ultimo_pago.meses + (x.ultimo_pago.meses === 1 ? ' mes' : ' meses') : 'sin vencimiento'}) el ${esc(fechaCorta(x.ultimo_pago.fecha))}${x.plan_hasta ? ` · pago hasta ${esc(fechaCorta(x.plan_hasta))}` : ''}</div>` : x.plan_hasta ? `<div class="adm-m">💳 Pago hasta ${esc(fechaCorta(x.plan_hasta))}</div>` : ''}
    ${x.limite_gratis != null ? `<div class="adm-m adm-lim">📦 En Gratis publica hasta <select class="fi fi-sm" data-change="ad-lim" data-s="${s}" aria-label="Límite del plan Gratis de ${esc(x.nombre)}">${[...new Set([50, 100, 200, 500, +x.limite_gratis])].sort((a, b) => a - b).map(n => `<option value="${n}" ${+x.limite_gratis === n ? 'selected' : ''}>${n}</option>`).join('')}</select> productos · hoy publica ${x.publicados}</div>` : ''}
    <div class="adm-u">📦 ${x.productos} productos · 🧾 ${x.pedidos} pedidos (${x.pedidos_30d} en 30 días) · 🕒 entró ${esc(hace(x.ultimo_ingreso))}${x.ultimo_pedido ? ` · último pedido ${esc(hace(x.ultimo_pedido))}` : ''}</div>
    <div class="adm-acc">
      <button class="btn btn-s btn-sm" data-act="ad-prueba" data-s="${s}" data-a="sumar" data-n="30">+30 días</button>
      <button class="btn btn-s btn-sm" data-act="ad-prueba" data-s="${s}" data-a="desde_hoy" data-n="180">6 meses desde hoy</button>
      ${d > SIN_VENC ? '' : `<button class="btn btn-s btn-sm" data-act="ad-prueba" data-s="${s}" data-a="sin_vencimiento">Sin vencimiento</button>`}
      ${d > 0 ? `<button class="btn btn-s btn-sm" data-act="ad-prueba" data-s="${s}" data-a="terminar">Terminar prueba</button>` : ''}
      <button class="btn btn-s btn-sm" data-act="ad-fund" data-s="${s}" data-v="${x.fundador ? '0' : '1'}">${x.fundador ? 'Quitar fundador' : '⭐ Hacer fundador'}</button>
      <button class="btn btn-p btn-sm" data-act="ad-plan-abrir" data-s="${s}">💳 Activar plan</button>
      ${recordarHtml(x)}${demoBtn(x)}
      <button class="btn btn-s btn-sm" data-act="ad-estado" data-s="${s}" data-v="${x.estado === 'activo' ? '0' : '1'}">${x.estado === 'activo' ? '⏸ Pausar tienda' : '▶️ Reactivar tienda'}</button>
      ${x.es_demo ? `<button class="btn btn-p btn-sm" data-act="ad-como" data-s="${s}">✏️ Entrar a editar como dueño</button>` : ''}
      <button class="btn btn-s btn-sm" data-act="ad-sl-abrir" data-s="${s}">🔗 Enlace</button>
      <button class="btn btn-s btn-sm" data-act="ad-tr-abrir" data-s="${s}">🤝 ${x.es_demo ? 'Transferir a cliente' : 'Transferir'}</button>
      ${x.es_demo ? `<button class="btn btn-s btn-sm adm-borrar" data-act="ad-demo-borrar" data-s="${s}">🗑 Borrar demo</button>` : ''}
    </div>${AD.planDe === x.slug ? planForm(x) : ''}${AD.trDe === x.slug ? trForm(x) : ''}${AD.slDe === x.slug ? slForm(x) : ''}</div>`;
}
const ESTADOS_SG = [['nueva', 'Nueva'], ['vista', 'Vista'], ['hecha', 'Hecha']];
function filaSug(s) {
  const wsp = s.whatsapp ? waLink(s.whatsapp, `Hola ${s.nombre}, gracias por tu sugerencia: "${String(s.texto).slice(0, 80)}".`) : '';
  return `<div class="adm-s ${s.estado}"><div class="adm-h"><b>${esc(s.nombre)}</b>${s.fundador ? '<span class="tag ok">⭐</span>' : ''}<small class="muted">${esc(fechaCorta(s.created_at))}</small>
    <select class="fi fi-sm" data-change="ad-sg" data-id="${esc(s.id)}" aria-label="Estado de la sugerencia">${ESTADOS_SG.map(([k, n]) => `<option value="${k}" ${s.estado === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    <p>${esc(s.texto)}</p>${wsp ? `<a class="linkb" href="${esc(wsp)}" target="_blank" rel="noopener">Responder por WhatsApp</a>` : ''}</div>`;
}
on('ad-recargar', () => { AD.tiendas = null; AD.err = ''; cargarAdmin(); P.repintar(); });
on('ad-f', d => { AD.f = d.k; P.repintar(); });
on('ad-q', (d, el) => { AD.q = el.value; P.repintar(); const i = document.getElementById('ad-q'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } });
const recargarTiendas = async () => { try { let dm; [AD.tiendas, AD.cfg, dm] = await Promise.all([api.adminTiendas(), api.cupos(), api.adminDemos()]); AD.demos = new Map((dm || []).map(x => [x.slug, x])); } catch (e) { AD.err = e.message; } P.repintar(); };
on('ad-prueba', async (d, b) => {
  if (d.a === 'terminar' && !confirmar(b, '¿Terminar la prueba? Tocá de nuevo')) return;
  b.disabled = true;
  try { await api.adminPrueba(d.s, d.a, d.n ? +d.n : null); toast({ sumar: '+30 días sumados ✓', desde_hoy: 'Prueba de 6 meses desde hoy ✓', sin_vencimiento: 'Prueba sin vencimiento ✓', terminar: 'Prueba terminada' }[d.a] || 'Listo ✓'); }
  catch (e) { toast(e.message); }
  await recargarTiendas();
});
on('ad-fund', async (d, b) => {
  if (d.v === '0' && !confirmar(b, '¿Quitar fundador? Tocá de nuevo')) return;
  b.disabled = true;
  try { await api.adminFundador(d.s, d.v === '1'); toast(d.v === '1' ? '⭐ Ahora es fundador' : 'Ya no es fundador'); } catch (e) { toast(e.message); }
  await recargarTiendas();
});
// v2.39.2 · 🧪 Demos en paralelo: cada una con su cuenta interna (la crea el servidor). Se editan "como dueño" en otra
// pestaña (tu sesión de admin no se toca) y se transfieren al cliente cuando la compra.
function demoNuevaHtml() {
  if (!AD.nd) return `<div class="cc adm adm-nd"><div class="adm-nd-h"><div><h3>🧪 Tiendas demo</h3><p class="hint">Armá tiendas de muestra para mostrarle a un comercio, todas las que quieras y sin crear emails. Cuando te la compra, la transferís a su cuenta.</p></div><button class="btn btn-p btn-sm" data-act="ad-nd">+ Nueva tienda demo</button></div></div>`;
  const w = P.t && P.t.whatsapp ? P.t.whatsapp : '';
  return `<form class="cc adm adm-nd" data-submit="ad-nd-crear"><h3>🧪 Nueva tienda demo</h3>
    <div class="row2"><div class="fg"><label class="flabel" for="nd-n">Nombre</label><input class="fi" id="nd-n" name="nombre" maxlength="60" required minlength="2" placeholder="Ej: Perfumes Oriente" data-input="nd-nom"></div>
      <div class="fg"><label class="flabel" for="nd-s">Enlace</label><input class="fi" id="nd-s" name="slug" maxlength="30" required autocomplete="off" spellcheck="false" placeholder="perfumes-oriente" data-input="nd-slug" aria-describedby="nd-m"></div></div>
    <p class="hint" id="nd-m" aria-live="polite">Letras minúsculas, números y guiones.</p>
    <div class="row2"><div class="fg"><label class="flabel" for="nd-r">Rubro</label><select class="fi" id="nd-r" name="rubro">${Object.entries(RUBROS).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('')}</select></div>
      <div class="fg"><label class="flabel" for="nd-w">WhatsApp de la demo</label><input class="fi" id="nd-w" name="whatsapp" type="tel" inputmode="tel" required value="${esc(w)}" placeholder="11 2345-6789"></div></div>
    <label class="chk"><input type="checkbox" name="mayor"><span><b>📦 Con precios por mayor</b><br><small class="muted">Si no, arranca al público (un precio por unidad), como toda tienda nueva.</small></span></label>
    <p class="hint">Queda con un año de prueba con todo desbloqueado y no ocupa lugar de fundador. Al transferirla, la prueba del cliente arranca de nuevo.</p>
    <div class="adm-nd-b"><button class="btn btn-p btn-sm" type="submit" id="nd-go">Crear demo</button><button class="btn btn-s btn-sm" type="button" data-act="ad-nd-x">Cancelar</button></div></form>`;
}
const SLN = { t: 0, tocado: false };
on('ad-nd', () => { AD.nd = true; P.repintar(); setTimeout(() => { const i = document.getElementById('nd-n'); if (i) i.focus(); }, 30); });
on('ad-nd-x', () => { AD.nd = false; SLN.tocado = false; P.repintar(); });
const ndMsg = (ok, txt) => { const m = document.getElementById('nd-m'); if (m) { m.textContent = txt; m.className = 'hint ' + (ok ? 'ok-t' : 'err-t'); } };
function ndVer(v) {
  clearTimeout(SLN.t);
  if (!/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(v)) return ndMsg(false, 'De 3 a 30 letras minúsculas, números o guiones (sin guion al principio ni al final).');
  if (RESERVADOS.includes(v)) return ndMsg(false, 'Ese enlace está reservado.');
  ndMsg(false, 'Revisando…');
  SLN.t = setTimeout(async () => { try { const r = await api.slugDisponible(v); const i = document.getElementById('nd-s'); if (!i || i.value !== v) return; ndMsg(!!r.ok, r.ok ? '✓ Libre: ' + urlTiendaDe(v) : r.motivo || 'No se puede usar.'); } catch (e) { ndMsg(false, e.message); } }, 350);
}
on('nd-nom', (d, el) => { if (SLN.tocado) return; const i = document.getElementById('nd-s'); if (!i) return; i.value = slLimpio(el.value).replace(/-$/, ''); if (i.value) ndVer(i.value); });
on('nd-slug', (d, el) => { SLN.tocado = true; const v = slLimpio(el.value); if (v !== el.value) el.value = v; ndVer(v); });
on('ad-nd-crear', async (d, f) => {
  const fd = new FormData(f), b = document.getElementById('nd-go'), slug = slLimpio(fd.get('slug')).replace(/-$/, '');
  b.disabled = true; b.textContent = 'Creando…';
  try {
    await api.adminCrearDemo({ nombre: String(fd.get('nombre')).trim(), slug, rubro: fd.get('rubro'), whatsapp: String(fd.get('whatsapp') || '').replace(/\D/g, ''), modalidad: fd.get('mayor') === 'on' ? 'mayorista' : 'minorista' });
    toast('🧪 Demo creada: ' + urlTiendaDe(slug)); AD.nd = false; SLN.tocado = false; AD.f = 'demos';
  } catch (e) { ndMsg(false, /admin-demo|404|Failed/i.test(e.message) ? 'Falta subir functions/api/admin-demo.js o correr la migración 35.' : e.message); b.disabled = false; b.textContent = 'Crear demo'; return; }
  await recargarTiendas();
});
// v2.40 · límite del plan Gratis de una tienda (las de antes de la v2.40 quedaron con 100; las nuevas, 50)
on('ad-lim', async (d, el) => {
  el.disabled = true;
  try { await api.adminLimiteGratis(d.s, Number(el.value)); toast(`✓ En Gratis publica hasta ${el.value}`); } catch (e) { toast(/admin_limite_gratis|schema cache/i.test(e.message) ? 'Falta correr la migración 36 (v2.40) en Supabase.' : e.message); }
  await recargarTiendas();
});
on('ad-demo-borrar', async (d, b) => {
  if (!confirmar(b, '¿Borrar la demo con todo? Tocá de nuevo')) return;
  b.disabled = true;
  try { await api.adminBorrarDemo(d.s); toast('🗑 Demo borrada'); } catch (e) { toast(e.message); b.disabled = false; return; }
  await recargarTiendas();
});
// ✏️ Entrar a editar como dueño: el pase (de un solo uso) pasa a la pestaña nueva por el almacenamiento del navegador, no por la dirección
on('ad-como', async (d, b) => {
  const w = window.open('about:blank', '_blank');   // se abre ya (si se abre después de esperar, el navegador la bloquea)
  b.disabled = true;
  try {
    const r = await api.adminPaseDemo(d.s);
    try { localStorage.setItem('esk:como-pase', JSON.stringify({ token: r.token, slug: d.s, at: Date.now() })); } catch (e) { }
    if (w) w.location.href = location.pathname + '#/como-dueno'; else toast('Permití las ventanas emergentes para entrar a la demo.');
  } catch (e) { if (w) w.close(); toast(e.message); }
  b.disabled = false;
});

// v2.39 · 🔗 Cambiar el enlace de una tienda (tenga o no pedidos). El viejo sigue llevando a la tienda.
const SLV = { t: 0 };
function slForm(x) {
  return `<form class="adm-cfg adm-plan adm-sl" data-submit="ad-sl" data-s="${esc(x.slug)}"><b>🔗 Cambiar el enlace de “${esc(x.nombre)}”</b>
    <label>Enlace nuevo<input class="fi" name="slug" maxlength="30" required autocomplete="off" spellcheck="false" value="${esc(x.slug)}" data-input="ad-sl-ver" data-s="${esc(x.slug)}" aria-describedby="ad-sl-m"></label>
    <p class="hint" id="ad-sl-m" style="width:100%;margin:0" aria-live="polite">Letras minúsculas, números y guiones. El enlace viejo (/${esc(x.slug)}) va a seguir llevando a la tienda: no se rompen QR ni flyers ya compartidos.</p>
    <button class="btn btn-p btn-sm" type="submit" id="ad-sl-go" disabled>Cambiar enlace</button><button class="btn btn-s btn-sm" type="button" data-act="ad-sl-x">Cancelar</button></form>`;
}
const slLimpio = v => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-/, '').slice(0, 30);
on('ad-sl-abrir', d => { AD.slDe = AD.slDe === d.s ? '' : d.s; AD.planDe = ''; AD.trDe = ''; P.repintar(); setTimeout(() => { const i = document.querySelector('.adm-sl [name=slug]'); if (i) { i.focus(); i.select(); } }, 30); });
on('ad-sl-x', () => { AD.slDe = ''; P.repintar(); });
on('ad-sl-ver', (d, el) => {
  const v = slLimpio(el.value); if (v !== el.value) el.value = v;
  const m = document.getElementById('ad-sl-m'), go = document.getElementById('ad-sl-go'); clearTimeout(SLV.t);
  const pinta = (okk, txt) => { if (m) { m.textContent = txt; m.className = 'hint ' + (okk ? 'ok-t' : 'err-t'); } if (go) go.disabled = !okk; };
  if (v === d.s) return pinta(false, 'Es el enlace de hoy.');
  if (!/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(v)) return pinta(false, 'De 3 a 30 letras minúsculas, números o guiones (sin guion al principio ni al final).');
  if (RESERVADOS.includes(v)) return pinta(false, 'Ese enlace está reservado.');
  pinta(false, 'Revisando…');
  SLV.t = setTimeout(async () => { try { const r = await api.slugDisponible(v, d.s); const i = document.querySelector('.adm-sl [name=slug]'); if (!i || i.value !== v) return; pinta(!!r.ok, r.ok ? '✓ Libre: ' + urlTiendaDe(v) : r.motivo || 'No se puede usar.'); } catch (e) { pinta(false, /slug_disponible|schema cache/i.test(e.message) ? 'Falta correr la migración 33 (v2.39) en Supabase.' : e.message); } }, 350);
});
on('ad-sl', async (d, f) => {
  const v = slLimpio(new FormData(f).get('slug')), b = f.querySelector('[type=submit]');
  if (!v || v === d.s) return;
  if (!confirmar(b, 'Tocá de nuevo para cambiarlo')) return;
  b.disabled = true;
  try { await api.adminCambiarSlug(d.s, v); toast('🔗 Enlace cambiado: ' + urlTiendaDe(v)); AD.slDe = ''; }
  catch (e) { toast(e.message); b.disabled = false; b.dataset.seguro = ''; b.classList.remove('confirmando'); if (b.dataset.orig) b.textContent = b.dataset.orig; return; }
  await recargarTiendas();
});

// v2.39 · 🤝 Transferir: armás una tienda (o una demo) y se la pasás a su dueña. Confirmación en dos toques.
function trForm(x) {
  return `<form class="adm-cfg adm-plan adm-tr" data-submit="ad-tr" data-s="${esc(x.slug)}"><b>🤝 Pasar “${esc(x.nombre)}” a otra cuenta</b>
    <label>Email de la cuenta nueva<input class="fi" name="email" type="email" required maxlength="120" autocomplete="off" spellcheck="false" placeholder="la cuenta que va a ser la dueña"></label>
    <label>WhatsApp de la dueña <small class="muted">(opcional)</small><input class="fi" name="whatsapp" type="tel" inputmode="tel" maxlength="20" autocomplete="off" placeholder="11 2345-6789" value="${esc(x.whatsapp || '')}"></label>
    <label class="chk" style="width:100%"><input type="checkbox" name="reiniciar" checked><span>Reiniciar la prueba gratis desde hoy</span></label>
    <p class="hint" style="width:100%;margin:0">La cuenta tiene que existir: pedile que se registre con ese email, sin crear tienda. Se pasan todos los productos, pedidos y ajustes; la cuenta actual deja de verla.</p>
    <button class="btn btn-p btn-sm" type="submit">Transferir</button><button class="btn btn-s btn-sm" type="button" data-act="ad-tr-x">Cancelar</button></form>`;
}
on('ad-tr-abrir', d => { AD.trDe = AD.trDe === d.s ? '' : d.s; AD.planDe = ''; AD.slDe = ''; P.repintar(); setTimeout(() => { const i = document.querySelector('.adm-tr [name=email]'); if (i) i.focus(); }, 30); });
on('ad-tr-x', () => { AD.trDe = ''; P.repintar(); });
on('ad-tr', async (d, f) => {
  const fd = new FormData(f), b = f.querySelector('[type=submit]'), em = String(fd.get('email') || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { toast('Escribí un email válido'); return; }
  if (!confirmar(b, 'Tocá de nuevo para transferir')) return;
  b.disabled = true;
  try {
    const x0 = (AD.tiendas || []).find(x => x.slug === d.s) || {}, w = String(fd.get('whatsapp') || '').replace(/\D/g, ''), w2 = w && w !== String(x0.whatsapp || '') ? w : null;
    // demo interna: por el servidor, que además borra su cuenta interna (v2.39.2)
    const r = x0.es_demo ? await api.adminTransferirDemo(d.s, em, fd.get('reiniciar') === 'on', w2) : await api.adminTransferir(d.s, em, fd.get('reiniciar') === 'on', w2);
    toast(`✓ Transferida${r && r.trial_ends_at ? ' · prueba hasta el ' + new Date(r.trial_ends_at).toLocaleDateString('es-AR') : ''}`);
    AD.trDe = '';
  } catch (e) {
    toast(/admin_transferir|schema cache/i.test(e.message) ? 'Falta correr la migración 33 (v2.39) en Supabase.' : e.message);
    b.disabled = false; b.dataset.seguro = ''; b.classList.remove('confirmando'); if (b.dataset.orig) b.textContent = b.dataset.orig;   // el próximo intento vuelve a pedir confirmación
    return;
  }
  await recargarTiendas();
});
on('ad-plan-abrir', d => { AD.planDe = AD.planDe === d.s ? '' : d.s; AD.pf = null; AD.trDe = ''; AD.slDe = ''; P.repintar(); });
on('ad-plan-x', () => { AD.planDe = ''; AD.pf = null; P.repintar(); });
on('ad-pf', (d, el) => { AD.pf = Object.assign({}, AD.pf || {}, { [d.k]: d.k === 'meses' ? Number(el.value) : el.value }); if (d.k === 'plan' && !AD.pf.plan) AD.pf.plan = 'pro'; P.repintar(); });
on('ad-plan', async (d, f) => {
  const fd = new FormData(f), b = f.querySelector('[type=submit]'); if (b) b.disabled = true;
  try {
    const r = await api.adminPlan(d.s, fd.get('plan'), Number(fd.get('meses')), Number(fd.get('monto') || 0), fd.get('medio'), (fd.get('nota') || '').trim() || null);
    toast(r && r.plan_hasta ? `✓ ${PLAN_NOMBRE[r.plan]} activo hasta el ${new Date(r.plan_hasta).toLocaleDateString('es-AR')}` : `✓ ${PLAN_NOMBRE[r && r.plan] || 'Plan'} activo`);
    AD.planDe = ''; AD.pf = null;
    try { AD.pagos = await api.adminPagos(); } catch (e) { }
  } catch (e) { toast(/admin_plan|schema cache/i.test(e.message) ? 'Falta correr la migración v2.23 en Supabase.' : e.message); if (b) b.disabled = false; return; }
  await recargarTiendas();
});
on('ad-estado', async (d, b) => {
  if (d.v === '0' && !confirmar(b, '¿Pausar? Sus clientes no la van a ver. Tocá de nuevo')) return;
  b.disabled = true;
  try { await api.adminEstado(d.s, d.v === '1'); toast(d.v === '1' ? '▶️ Tienda reactivada' : '⏸ Tienda pausada'); } catch (e) { toast(/admin_estado|schema cache/i.test(e.message) ? 'Falta correr la migración v2.23 en Supabase.' : e.message); }
  await recargarTiendas();
});
on('ad-config', async (d, f) => {
  const fd = new FormData(f);
  try { AD.cfg = await api.adminConfig(+fd.get('cupos'), +fd.get('dias'), +fd.get('prueba')); toast('Guardado ✓'); } catch (e) { toast(e.message); }
  P.repintar();
});
on('ad-sg', async (d, el) => {
  try { await api.adminSugEstado(d.id, el.value); const s = (AD.sugs || []).find(x => x.id === d.id); if (s) s.estado = el.value; P.repintar(); } catch (e) { toast(e.message); }
});
