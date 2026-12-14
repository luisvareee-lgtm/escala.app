// Pedidos por etapas: nuevo → confirmado → (en espera) → despachado → entregado, con cobro aparte,
// seguimiento, nota interna, remito para imprimir y mensajes de WhatsApp listos para cada etapa.
import { api } from './api.js';
import { $, esc, fmt, on, toast, normWsp, waLink, confirmar, store } from './util.js';
import { P } from './state.js';
import { imprimir } from './catalogo.js';
import { promoTxt, promosDelPedido } from './promo.js';
import { esUsd, sena, saldo, enMoneda, totalTxt, totalPanel, datosPago, cuantoFalta, MEDIO_USD, MEDIO_COBRO } from './monto.js';
import { fmtArs, fmtUsd } from './util.js';
import { puedeCobrar } from './usuarios.js';
import { texto, siguiente, sinResponder, anotar, TITULO } from './mensajes.js';
// v2.25: cada renglón muestra su precio de lista y la promo va aparte (sumada por producto, aunque tenga varios talles)
const bruto = i => Number(i.subtotal) + (Number(i.descuento) || 0);
// v2.26: el descuento general del pedido (cupón o descuento por monto)
const descFilas = (o, fila) => (+o.descuento_monto > 0 ? fila('Descuento por monto', '−' + fmt(o.descuento_monto)) : '') + (o.cupon_codigo ? fila(`Cupón ${esc(o.cupon_codigo)}`, +o.descuento_cupon > 0 ? '−' + fmt(o.descuento_cupon) : 'envío gratis') : '');
const promoFilas = (it, fila) => promosDelPedido(it).map(x => fila(`${esc(promoTxt(x.promo) || 'Promo')} · ${esc(x.nombre)}`, '−' + fmt(x.d))).join('');
const WA_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>';

export const ETAPA = {
  nuevo: ['', 'Nuevo', ''], confirmado: ['', 'Confirmado', 'ok'], en_espera: ['', 'En espera', 'warn'], listo: ['', 'Listo para entregar', 'ok'],
  despachado: ['', 'Despachado', 'ok'], entregado: ['', 'Entregado', 'ok'], cancelado: ['', 'Cancelado', 'bad']
};
const CAMINO = ['nuevo', 'confirmado', 'despachado', 'entregado'];
const FILTROS = [['todos', 'Todos'], ['nuevo', 'Nuevos'], ['por_cobrar', 'Por cobrar'], ['confirmado', 'Confirmados'], ['en_espera', 'En espera'], ['listo', 'Listos'], ['despachado', 'Despachados'], ['entregado', 'Entregados'], ['cancelado', 'Cancelados']];
const F = { filtro: 'todos', q: '', lim: 100, vista: store.get('ped:vista', 'lista') === 'tablero' ? 'tablero' : 'lista' };
export const resetPed = () => Object.assign(F, { filtro: 'todos', q: '', lim: 100 });
// v2.48 · Resumen lleva directo a los pedidos sin responder o por cobrar
export const filtrarPedidos = k => { Object.assign(F, { filtro: FILTROS.some(f => f[0] === k) ? k : 'todos', q: '', lim: 100, vista: 'lista' }); };

const etapaDe = o => o.etapa || (o.estado === 'cancelado' ? 'cancelado' : 'nuevo');
const porCobrar = o => o.estado === 'pendiente' && etapaDe(o) !== 'cancelado';
const pasa = (o, k) => k === 'todos' || (k === 'por_cobrar' ? porCobrar(o) : etapaDe(o) === k);
export const badgeEtapa = o => { const [, n, c] = ETAPA[etapaDe(o)]; return `<span class="tag ${c}">${n}</span>`; };
// v2.34: con seña dice cuánto falta
const badgeCobro = o => o.estado === 'cobrado' ? '<span class="tag ok">Cobrado</span>' : o.estado === 'pendiente' ? (sena(o) > 0 ? `<span class="tag warn">Seña · falta ${enMoneda(o, saldo(o))}</span>` : '<span class="tag warn">Por cobrar</span>') : '';
const fecha = d => new Date(d).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
const hora = d => new Date(d).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// ---- semáforo de urgencia: cuánto lleva esperando un pedido abierto frente a lo prometido ----
const DIA = 864e5, ABIERTAS = ['nuevo', 'confirmado', 'en_espera', 'listo'];
export function urgencia(o) {
  const e = etapaDe(o); if (!ABIERTAS.includes(e) || o.estado === 'cancelado') return null;
  const d = Math.floor((Date.now() - new Date(o.created_at)) / DIA), t = P.t, modo = t.modo_stock || 'stock';
  let plazo = 0;   // días prometidos (solo si el pedido es por encargo)
  if (modo === 'encargo') plazo = Number(t.demora_encargo) || 7;
  else if (modo === 'mixto') { const pp = new Map(P.prods.map(p => [p.id, p])); P.items.forEach(i => { if (i.order_id !== o.id) return; const p = pp.get(i.product_id); if (p && p.a_pedido) plazo = Math.max(plazo, Number(p.demora_dias) || Number(t.demora_encargo) || 7); }); }
  if (e === 'listo') { const h = (o.historial || []).filter(x => x.etapa === 'listo').pop(), dl = h ? Math.floor((Date.now() - new Date(h.at)) / DIA) : 0; return { n: dl >= 5 ? 'r' : dl >= 2 ? 'a' : 'v', d: dl, txt: dl === 0 ? 'listo hoy' : `listo hace ${dl} d`, tip: 'Días desde que llegó la mercadería sin entregar' }; }
  if (plazo) return { n: d > plazo ? 'r' : d >= plazo * 0.6 ? 'a' : 'v', d, txt: `día ${d} de ${plazo}`, tip: d > plazo ? `Pasaron los ${plazo} días que le prometiste` : `Prometiste ${plazo} días` };
  return { n: d >= 5 ? 'r' : d >= 2 ? 'a' : 'v', d, txt: d === 0 ? 'hoy' : `hace ${d} d`, tip: 'Días desde que entró el pedido sin despachar' };
}
const semHtml = o => { const u = urgencia(o); return u ? `<span class="sem sem-${u.n}" title="${esc(u.tip)}"><i aria-hidden="true"></i>${u.txt}</span>` : ''; };
const esperando = () => P.pedidos.filter(o => o.estado !== 'cancelado' && ['nuevo', 'confirmado', 'en_espera'].includes(etapaDe(o)) && (etapaDe(o) === 'en_espera' || o.comprado_at));
function tablero(L) {
  const cols = ['nuevo', 'confirmado', 'en_espera', 'listo', 'despachado'].filter(k => k !== 'en_espera' || L.some(o => etapaDe(o) === k) || (P.t.modo_stock || 'stock') !== 'stock');
  const uPor = new Map();
  (P.items || []).forEach(i => uPor.set(i.order_id, (uPor.get(i.order_id) || 0) + (Number(i.cantidad) || 0)));
  return `<div class="kb an-in" style="--st:1" role="list">${cols.map(k => {
    const os = L.filter(o => etapaDe(o) === k);
    const sum = os.reduce((s, o) => s + (Number(o.total_ars) || 0), 0);
    const cards = os.slice(0, 40).map((o, idx) => {
      const u = urgencia(o), un = uPor.get(o.id) || 0, sr = sinResponder(o);
      const meta = [un ? `${un} u.` : '', o.envio_nombre || (o.modalidad_precio === 'mayorista' ? 'Mayorista' : 'Minorista')].filter(Boolean).join(' · ');
      return `<button type="button" class="kb-card" data-act="p-pedido" data-id="${o.id}" data-urg="${u ? u.n : ''}" style="--i:${idx}">
        <span class="kb-top"><span class="kb-num">#${o.numero}</span><span class="kb-n">${esc(o.cliente_nombre)}</span>${semHtml(o)}</span>
        <span class="kb-mid"><strong class="kb-tot">${totalTxt(o)}</strong>${badgeCobro(o)}</span>
        <span class="kb-foot"><span class="kb-meta">${esc(meta)}${sr ? ' · <em class="kb-sr">Sin responder</em>' : ''}${o.proxima_tanda && ABIERTAS.includes(k) ? ' · <em class="kb-sr">Próx. tanda</em>' : ''}</span><span class="kb-go" aria-hidden="true">→</span></span>
      </button>`;
    }).join('');
    return `<section class="kb-col" data-etapa="${k}" role="listitem" aria-label="${ETAPA[k][1]}">
      <header class="kb-hd"><div class="kb-ht"><span class="kb-dot" aria-hidden="true"></span><h4>${ETAPA[k][1]}</h4><b class="kb-cnt">${os.length}</b></div>${sum > 0 ? `<div class="kb-sum">${fmt(sum)}</div>` : ''}</header>
      <div class="kb-body">${cards || '<div class="kb-empty">Sin pedidos</div>'}${os.length > 40 ? `<p class="muted" style="margin-top:4px">y ${os.length - 40} más (usá la lista)</p>` : ''}</div>
    </section>`;
  }).join('')}</div>`;
}
on('pd-vista', d => { F.vista = d.v === 'tablero' ? 'tablero' : 'lista'; store.set('ped:vista', F.vista); P.repintar(); });

export function vistaPedidos() {
  const q = F.q.trim().toLowerCase();
  const L = P.pedidos.filter(o => pasa(o, F.filtro) && (!q || o.cliente_nombre.toLowerCase().includes(q) || String(o.numero) === q.replace('#', '') || (o.seguimiento || '').toLowerCase().includes(q) || (o.cliente_dni || '').includes(q.replace(/\D/g, '') || '§')));
  const n = k => P.pedidos.filter(o => pasa(o, k)).length;
  const rv = new Map(P.revs.map(r => [r.id, r.nombre]));
  const esp = esperando().length, tab = F.vista === 'tablero';
  const cab = `${esp && !(P.miembro && P.miembro.rol === 'ventas') ? `<div class="rec-aviso"><span>Tenés <b>${esp} ${esp === 1 ? 'pedido esperando' : 'pedidos esperando'}</b> mercadería.</span><button class="btn btn-p btn-sm" data-act="rc-abrir">Llegó mercadería</button></div>` : ''}
  <div class="ped-vista" role="group" aria-label="Cómo ver los pedidos"><button class="chipf" data-act="ms-abrir" title="Los mensajes de WhatsApp de tus pedidos">Mis mensajes</button><button class="chipf ${tab ? '' : 'on'}" data-act="pd-vista" data-v="lista" aria-pressed="${!tab}">Lista</button><button class="chipf ${tab ? 'on' : ''}" data-act="pd-vista" data-v="tablero" aria-pressed="${tab}">Tablero</button></div>`;
  if (tab) return cab + `<input class="fi" id="oq" placeholder="Buscar por cliente, N° de pedido o seguimiento…" data-input="pd-q" value="${esc(F.q)}" aria-label="Buscar pedido" style="margin-bottom:10px">` + tablero(P.pedidos.filter(o => pasa(o, 'todos') && (!q || o.cliente_nombre.toLowerCase().includes(q) || String(o.numero) === q.replace('#', ''))));
  return cab + `<div class="ped-filtros" role="tablist" aria-label="Filtrar pedidos">${FILTROS.map(([k, t]) => { const c = n(k); return (k === 'todos' || c) ? `<button class="chipf ${F.filtro === k ? 'on' : ''}" data-act="pd-filtro" data-k="${k}">${t}${k !== 'todos' ? ` <b>${c}</b>` : ''}</button>` : ''; }).join('')}</div>
  <input class="fi" id="oq" placeholder="Buscar por cliente, N° de pedido o seguimiento…" data-input="pd-q" value="${esc(F.q)}" aria-label="Buscar pedido" style="margin-bottom:10px">
  <div class="card ped-list an-in" style="--st:1">${L.slice(0, F.lim).map(o => `<div class="srow ped-row" data-etapa="${etapaDe(o)}" style="cursor:pointer" data-act="p-pedido" data-id="${o.id}" role="button" tabindex="0"><span>#${o.numero} · ${esc(o.cliente_nombre)}${o.sub_revendedor_id ? ` <span class="tag">${esc(rv.get(o.sub_revendedor_id) || 'revendedor')}</span>` : ''}<br><span class="ped-tags">${badgeEtapa(o)} ${badgeCobro(o)}${sinResponder(o) ? ' <span class="tag warn">Sin responder</span>' : ''}${o.proxima_tanda && ABIERTAS.includes(etapaDe(o)) ? ' <span class="tag warn">Próxima tanda</span>' : ''} ${semHtml(o)}${o.envio_nombre ? ` <small class="muted">· ${esc(o.envio_nombre)}</small>` : ''}</span><small class="muted"> · ${fecha(o.created_at)}${o.nota ? ' · con nota' : ''}</small></span><span class="v">${totalTxt(o)}${waMini(o)}</span></div>`).join('') || '<p class="muted">Sin pedidos para mostrar.</p>'}${L.length > F.lim ? `<button class="btn btn-s btn-sm" data-act="pd-mas">Ver más (${L.length - F.lim})</button>` : ''}</div>`;
}

// ---- mensajes de WhatsApp por etapa (v2.47: los textos viven en mensajes.js y el comercio los puede cambiar) ----
const mensaje = (o, k) => texto(o, k);
export const mensajePedido = mensaje;
// v2.46 · contacto directo con el cliente, a la vista (en la lista y arriba del pedido)
// v2.47: si hay un mensaje pendiente (por ejemplo, contestar un pedido nuevo), el 💬 de la lista ya lo trae escrito
const waMini = o => { if (!normWsp(o.cliente_whatsapp)) return ''; const k = siguiente(o) || 'nuevo';
  return `<a class="ped-wa-mini" data-act="pd-wa" data-id="${o.id}" data-k="${k}" target="_blank" rel="noopener" href="${esc(waLink(normWsp(o.cliente_whatsapp), mensaje(o, k)))}" aria-label="WhatsApp de ${esc(o.cliente_nombre)}${k !== 'nuevo' ? ': ' + esc(TITULO[k]) : ''}" title="${k !== 'nuevo' ? esc(TITULO[k]) : 'Escribirle por WhatsApp'}">${WA_SVG}</a>`; };
on('pd-wa', d => { const o = P.pedidos.find(x => x.id === d.id); if (o && d.k !== 'nuevo') anotar(o, d.k).then(() => setTimeout(() => P.repintar(), 300)); });   // abre WhatsApp sin abrir el pedido
// el próximo mensaje, escrito y editable antes de mandarlo
const AYUDA = {
  recibido: 'Cuando te llegue el comprobante, tocá “Marcar cobrado”. Si algo no está en stock, editá el mensaje antes de mandarlo.',
  cobro: 'Te lo sugerimos porque pasó un día y el pedido sigue sin cobrar.',
};
function sigHtml(o, avisar) {
  const k = siguiente(o, avisar); if (!k || !normWsp(o.cliente_whatsapp)) return '';
  const t = mensaje(o, k);
  return `<div class="ped-sig" id="ped-sig"><div class="flabel">Mensaje sugerido · ${esc(TITULO[k])}</div>
    <textarea class="fi" id="pd-sig-t" rows="${Math.min(9, Math.max(3, t.split('\n').length + 1))}" maxlength="1500" data-input="pd-sig-t" aria-label="Mensaje para ${esc(o.cliente_nombre)}">${esc(t)}</textarea>
    <div class="ped-acc"><a class="btn btn-wa btn-sm" id="pd-sig-a" data-act="pd-sig" data-id="${o.id}" data-k="${k}" target="_blank" rel="noopener" href="${esc(waLink(normWsp(o.cliente_whatsapp), t))}">Mandar por WhatsApp</a><button type="button" class="btn btn-s btn-sm" data-act="pd-sig-no" data-id="${o.id}" data-k="${k}">Ya lo mandé / omitir</button></div>
    ${AYUDA[k] ? `<p class="hint">${AYUDA[k]}</p>` : ''}</div>`;
}
on('pd-sig-t', (d, el) => { const a = $('#pd-sig-a'), o = P.modal && P.modal.o; if (a && o) a.href = waLink(normWsp(o.cliente_whatsapp), el.value); });
const yaMandado = async d => { const o = P.pedidos.find(x => x.id === d.id) || (P.modal && P.modal.o); if (!o) return; await anotar(o, d.k); if (P.modal && P.modal.tipo === 'ped' && P.modal.o && P.modal.o.id === o.id) P.modal = Object.assign({}, P.modal, { o, avisar: null }); setTimeout(() => P.repintar(), 300); };
on('pd-sig', d => { yaMandado(d); });   // el enlace abre WhatsApp; acá se anota
on('pd-sig-no', d => { yaMandado(d); });
const wa = (o, k, txt, cls = 'btn-wa') => `<a class="btn ${cls}" target="_blank" rel="noopener" href="${esc(waLink(normWsp(o.cliente_whatsapp), mensaje(o, k)))}">${txt}</a>`;

export function modalPedido(m) {
  const o = m.o, it = m.items || [], rv = P.revs.find(r => r.id === o.sub_revendedor_id), e = etapaDe(o), canc = e === 'cancelado';
  const sub = it.reduce((s, i) => s + Number(i.subtotal), 0) - (+o.descuento_monto || 0) - (+o.descuento_cupon || 0), env = Number(o.envio_costo || 0);
  const idx = CAMINO.indexOf(e === 'en_espera' || e === 'listo' ? 'confirmado' : e);
  const pasos = CAMINO.map((k, i) => `<li class="${canc ? '' : i < idx ? 'hecho' : i === idx ? (e === 'en_espera' ? 'espera' : 'actual') : ''}"><span>${i + 1}</span>${i === idx && e === 'en_espera' ? 'En espera' : i === idx && e === 'listo' ? 'Listo' : ETAPA[k][1]}</li>`).join('');
  const sig = canc || e === 'entregado' ? [] : e === 'nuevo' ? ['confirmado', 'en_espera'] : e === 'confirmado' ? ['despachado', 'en_espera'] : e === 'en_espera' ? ['listo', 'confirmado', 'despachado'] : e === 'listo' ? ['despachado', 'entregado'] : ['entregado'];
  const hist = (o.historial || []).map(h => `<li>${ETAPA[h.etapa] ? ETAPA[h.etapa][1] : esc(h.etapa)} <small class="muted">${hora(h.at)}</small></li>`).join('');
  return `<div class="modal-bg" data-act="p-cerrar-bg"><div class="modal" role="dialog" aria-modal="true" aria-label="Pedido ${o.numero}"><div class="view-title">Pedido #${o.numero} ${badgeEtapa(o)} ${badgeCobro(o)}${o.proxima_tanda ? ' <span class="tag warn">Próxima tanda</span>' : ''}</div>${semHtml(o) ? `<p style="margin:-4px 0 6px">${semHtml(o)}</p>` : ''}<div id="mm"></div>
  <ol class="ped-pasos${canc ? ' canc' : ''}">${pasos}</ol>
  <p class="ped-cli"><b>${esc(o.cliente_nombre)}</b> ${normWsp(o.cliente_whatsapp) ? wa(o, 'nuevo', 'WhatsApp', 'btn-wa btn-sm ped-wa-top') : ''}<br><span class="muted">+${esc(o.cliente_whatsapp)}${o.cliente_dni ? ' · DNI/CUIT ' + esc(o.cliente_dni) : ''}</span><br><span class="muted">${esc(o.modalidad_precio)} · pago: ${esc(o.medio_pago)} · ${hora(o.created_at)}</span>
  ${o.envio_nombre ? `<br>Entrega: ${esc(o.envio_nombre)}${o.direccion ? ' · ' + esc(o.direccion) : ''}` : o.direccion ? `<br>Dirección: ${esc(o.direccion)}` : ''}${ubic(o) ? `<br>${esc(ubic(o))}` : ''}${o.entrega_referencias ? `<br>Referencias: ${esc(o.entrega_referencias)}` : ''}
  ${o.nota_cliente ? `<br>Aclaración: <i>${esc(o.nota_cliente)}</i>` : ''}
  ${rv ? `<br><span class="tag">Vendió: ${esc(rv.nombre)} · comisión ${fmt(o.comision_ars)}</span>` : ''}</p>
  <div class="card" style="margin-top:8px">${it.map(i => `<div class="srow"><span>${i.cantidad} × ${esc(i.nombre_snapshot)}${i.variante ? ' (' + esc(i.variante) + ')' : ''}${i.recibido_at ? ' <span class="tag ok">llegó</span>' : ''}</span><span class="v">${fmt(bruto(i))}</span></div>`).join('')}
  ${promoFilas(it, (a, b) => `<div class="srow ped-promo"><span>${a}</span><span class="v save">${b}</span></div>`)}${descFilas(o, (a, b) => `<div class="srow ped-promo"><span>${a}</span><span class="v save">${b}</span></div>`)}
  ${env || o.envio_nombre ? `<div class="srow"><span class="muted">Productos</span><span class="v">${fmt(sub)}</span></div><div class="srow"><span class="muted">Envío${o.envio_nombre ? ' · ' + esc(o.envio_nombre) : ''}</span><span class="v">${env ? fmt(env) : 'Gratis'}</span></div>` : ''}
  <div class="srow tot"><span>Total</span><span class="v">${totalPanel(o)}</span></div>
  ${esUsd(o) ? `<div class="srow ped-usd"><span class="muted">En dólares · ${MEDIO_USD[o.medio_usd] || ''}</span><span class="v muted">US$ 1 = ${fmtArs(o.cotizacion_cobro)}</span></div>` : ''}
  ${sena(o) > 0 ? `<div class="srow ped-sena"><span>Seña${o.sena_at ? ' · ' + fecha(o.sena_at) : ''}${o.sena_medio ? ' · ' + (MEDIO_COBRO[o.sena_medio] || '') : ''}</span><span class="v">−${montoPanel(o, sena(o))}</span></div>
  ${o.estado === 'pendiente' ? `<div class="srow tot ped-saldo"><span>Falta cobrar</span><span class="v">${montoPanel(o, saldo(o))}</span></div>` : ''}` : ''}</div>
  ${sig.length ? `<div class="flabel" style="margin-top:6px">Pasar a</div><div class="ped-acc">${sig.map(k => `<button class="btn ${k === 'en_espera' ? 'btn-s' : 'btn-p'} btn-sm" data-act="pd-etapa" data-id="${o.id}" data-e="${k}">${ETAPA[k][1]}</button>`).join('')}</div>` : ''}
  ${m.avisar && ETAPA[m.avisar] ? `<div class="ok-box" style="margin:8px 0">Listo: ${ETAPA[m.avisar][1].toLowerCase()}.</div>` : m.avisar === 'sena' ? '<div class="ok-box" style="margin:8px 0">Seña guardada.</div>' : m.avisar === 'pago_ok' ? '<div class="ok-box" style="margin:8px 0">Cobro registrado.</div>' : ''}
  ${sigHtml(o, m.avisar)}
  ${o.estado === 'pendiente' && !canc && puedeCobrar() ? `<button class="btn btn-p" style="margin-top:8px" data-act="p-estado" data-id="${o.id}" data-e="cobrado">${sena(o) > 0 ? 'Cobrar el saldo (' + enMoneda(o, saldo(o)) + ')' : 'Marcar cobrado'}</button>
  ${senaForm(o, m)}` : ''}${canc && sena(o) > 0 && puedeCobrar() ? `<p class="hint" style="margin-top:8px">Este pedido cancelado tiene una seña de ${enMoneda(o, sena(o))}. Si se la devolviste: <button class="btn btn-s btn-sm" data-act="pd-sena-x" data-id="${o.id}">Devolví la seña</button></p>` : ''}
  <form data-submit="pd-datos" data-id="${o.id}" style="margin-top:10px">
    <div class="fg"><label class="flabel" for="pd-seg">N° de seguimiento / guía</label><input class="fi" id="pd-seg" name="seguimiento" maxlength="120" value="${esc(o.seguimiento || '')}" placeholder="Ej: Andreani 3600012345" ${canc ? 'disabled' : ''}></div>
    <div class="fg"><label class="flabel" for="pd-nota">Nota interna (no la ve el cliente)</label><textarea class="fi" id="pd-nota" name="nota" rows="2" maxlength="500" placeholder="Ej: entrega después de las 18 h" ${canc ? 'disabled' : ''}>${esc(o.nota || '')}</textarea></div>
    ${canc ? '' : '<button class="btn btn-s btn-sm" type="submit">Guardar seguimiento y nota</button>'}
  </form>
  <details class="ped-wa"><summary>Mensajes de WhatsApp listos</summary><div class="ped-acc">${wa(o, 'nuevo', 'Escribir', 'btn-s btn-sm')}${!canc ? wa(o, 'recibido', TITULO.recibido, 'btn-s btn-sm') : ''}${o.estado === 'cobrado' ? wa(o, 'pago_ok', TITULO.pago_ok, 'btn-s btn-sm') : ''}${o.estado === 'pendiente' ? wa(o, 'cobro', sena(o) > 0 ? 'Pedir el saldo' : 'Pedir el pago', 'btn-s btn-sm') : ''}${o.estado === 'pendiente' && sena(o) > 0 ? wa(o, 'sena', 'Gracias por la seña', 'btn-s btn-sm') : ''}${['confirmado', 'en_espera', 'listo', 'despachado', 'entregado', 'cancelado'].filter(k => k === e || (!canc && k !== 'cancelado')).map(k => wa(o, k, ETAPA[k][1], 'btn-s btn-sm')).join('')}</div><p class="hint"><button type="button" class="linkb" data-act="ms-abrir">Editar mis mensajes</button></p></details>
  ${hist ? `<details class="ped-wa"><summary>Historial</summary><ul class="ped-hist">${hist}</ul></details>` : ''}
  <button class="btn btn-s" style="margin-top:8px" data-act="pd-remito">Imprimir remito</button>
  ${canc || !puedeCobrar() ? '' : `<button class="btn btn-s" style="margin-top:8px;color:var(--red)" data-act="pd-etapa" data-id="${o.id}" data-e="cancelado">Cancelar pedido${o.estado === 'cobrado' ? ' (devuelve stock)' : ''}</button>`}
  <button class="btn btn-s" style="margin-top:8px" data-act="p-cerrar">Cerrar</button></div></div>`;
}

const ubic = o => [o.localidad, o.provincia, o.codigo_postal ? 'CP ' + o.codigo_postal : ''].filter(Boolean).join(' · ');
function remito(o, it) {
  const t = P.t, sub = it.reduce((s, i) => s + Number(i.subtotal), 0) - (+o.descuento_monto || 0) - (+o.descuento_cupon || 0), env = Number(o.envio_costo || 0);
  return `<div class="catp remito" style="--pc:${esc(t.color)}"><div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><div><h1>${esc(t.nombre)}</h1><div>WhatsApp +${esc(t.whatsapp)}</div></div>
  <div style="text-align:right"><b style="font-size:16px">REMITO · Pedido #${o.numero}</b><div>${hora(o.created_at)}</div><div>${ETAPA[etapaDe(o)][1]} · ${o.estado === 'cobrado' ? 'Cobrado' : o.estado === 'pendiente' ? 'Pendiente de cobro' : 'Cancelado'}</div></div></div>
  <h2>Cliente</h2><div><b>${esc(o.cliente_nombre)}</b> · +${esc(o.cliente_whatsapp)}${o.cliente_dni ? ' · DNI/CUIT ' + esc(o.cliente_dni) : ''}${ubic(o) ? ' · ' + esc(ubic(o)) : ''}</div>${o.nota_cliente ? `<div>Aclaraciones: ${esc(o.nota_cliente)}</div>` : ''}
  ${o.envio_nombre ? `<div>Entrega: ${esc(o.envio_nombre)}${o.direccion ? ' · ' + esc(o.direccion) : ''}${o.seguimiento ? ' · Seguimiento: ' + esc(o.seguimiento) : ''}</div>` : o.direccion ? `<div>Dirección: ${esc(o.direccion)}</div>` : ''}${o.entrega_referencias ? `<div>Referencias: ${esc(o.entrega_referencias)}</div>` : ''}
  <h2>Detalle</h2><table><thead><tr><th>Cant.</th><th>Producto</th><th class="r">Unitario</th><th class="r">Subtotal</th></tr></thead><tbody>
  ${it.map(i => `<tr><td>${i.cantidad}</td><td>${esc(i.nombre_snapshot)}${i.variante ? ' (' + esc(i.variante) + ')' : ''}</td><td class="r">${fmt(i.precio_unitario)}</td><td class="r">${fmt(bruto(i))}</td></tr>`).join('')}
  ${promoFilas(it, (a, b) => `<tr><td></td><td>${a}</td><td></td><td class="r">${b}</td></tr>`)}${descFilas(o, (a, b) => `<tr><td></td><td>${a}</td><td></td><td class="r">${b}</td></tr>`)}
  ${o.envio_nombre ? `<tr><td></td><td>Productos</td><td></td><td class="r">${fmt(sub)}</td></tr><tr><td></td><td>Envío · ${esc(o.envio_nombre)}</td><td></td><td class="r">${env ? fmt(env) : 'Gratis'}</td></tr>` : ''}
  <tr><td></td><td><b>TOTAL</b></td><td></td><td class="r"><b>${fmt(o.total_ars)}</b></td></tr>${esUsd(o) ? `<tr><td></td><td><b>TOTAL EN DÓLARES</b> (US$ 1 = ${fmtArs(o.cotizacion_cobro)})</td><td></td><td class="r"><b>${fmtUsd(o.total_usd)}</b></td></tr>` : ''}${sena(o) > 0 ? `<tr><td></td><td>Seña recibida</td><td></td><td class="r">−${enMoneda(o, sena(o))}</td></tr>${o.estado === 'pendiente' ? `<tr><td></td><td><b>SALDO</b></td><td></td><td class="r"><b>${enMoneda(o, saldo(o))}</b></td></tr>` : ''}` : ''}</tbody></table>
  <p style="margin-top:8px">Pago: ${esUsd(o) ? esc((MEDIO_USD[o.medio_usd] || '').replace(/^\S+ /, '')) : esc(o.medio_pago)}${o.estado === 'pendiente' ? esc(datosPago(o, t).replace(/^ /, ' · ')) : ''}</p>
  <div style="display:flex;justify-content:space-between;margin-top:40px;gap:20px"><div style="border-top:1px solid #999;flex:1;padding-top:4px">Recibí conforme · Firma</div><div style="border-top:1px solid #999;flex:1;padding-top:4px">Aclaración y DNI</div></div></div>`;
}

const mm = (t, ok) => { const e = $('#mm'); if (e) e.innerHTML = `<div class="${ok ? 'ok-box' : 'err-box'}">${esc(t)}</div>`; };
async function refrescar(id, extra) {
  await P.recargarPedidos();
  const o = P.pedidos.find(x => x.id === id);
  if (o && P.modal && P.modal.tipo === 'ped') P.modal = Object.assign({}, P.modal, { o, items: P.items.filter(i => i.order_id === id).length ? P.items.filter(i => i.order_id === id) : P.modal.items }, extra || {});
  P.repintar();
}

on('pd-filtro', d => { F.filtro = d.k; F.lim = 100; P.repintar(); });
on('pd-q', (d, el) => { F.q = el.value; P.repintar(); });
on('pd-mas', () => { F.lim += 100; P.repintar(); });
on('pd-etapa', async (d, b) => {
  if (d.e === 'cancelado' && !confirmar(b, '¿Cancelar el pedido? Tocá de nuevo')) return;
  b.disabled = true;
  try { await api.actualizarPedido(d.id, { etapa: d.e }); await refrescar(d.id, { avisar: d.e }); toast(ETAPA[d.e][1]); }
  catch (e) { b.disabled = false; mm(e.message); }
});
on('pd-datos', async (d, f) => {
  const fd = new FormData(f);
  try { await api.actualizarPedido(d.id, { seguimiento: String(fd.get('seguimiento') || '').trim() || null, nota: String(fd.get('nota') || '').trim() || null }); await refrescar(d.id); toast('Guardado'); }
  catch (e) { mm(e.message); }
});
// ---- v2.34 · seña: el cliente pagó una parte; queda el saldo ----
const montoPanel = (o, ars) => esUsd(o) ? `${enMoneda(o, ars)} <small class="muted">≈ ${fmtArs(ars)}</small>` : fmtArs(ars);
function senaForm(o, m) {
  const s = sena(o), usd = esUsd(o), val = s ? (usd ? (s / Number(o.cotizacion_cobro)).toFixed(2) : Math.round(s)) : '';
  const medios = usd ? ['usd', 'usdt', 'efectivo', 'transferencia'] : ['transferencia', 'efectivo'];
  const def = o.sena_medio || (usd ? (o.medio_usd === 'usdt' ? 'usdt' : o.medio_usd === 'ars_transferencia' ? 'transferencia' : 'usd') : o.medio_pago === 'efectivo' ? 'efectivo' : 'transferencia');
  return `<details class="ped-sena-f"${m && m.sena ? ' open' : ''}><summary>${s ? 'Cambiar o quitar la seña' : 'Registrar una seña (pago parcial)'}</summary>
    <form data-submit="pd-sena" data-id="${o.id}"><div class="row2"><div class="fg"><label class="flabel" for="pd-sm">Cuánto te pagó ${usd ? '(US$)' : '($)'}</label><input class="fi" id="pd-sm" name="monto" type="number" min="0" step="${usd ? '0.01' : '1'}" inputmode="decimal" value="${val}" required></div>
    <div class="fg"><label class="flabel" for="pd-smed">Con qué pagó</label><select class="fi" id="pd-smed" name="medio">${medios.map(k => `<option value="${k}" ${def === k ? 'selected' : ''}>${MEDIO_COBRO[k]}</option>`).join('')}</select></div></div>
    <p class="hint">Queda en la Caja el día que la cargás. Cuando te pague el resto, tocá “Cobrar el saldo”.</p>
    <div class="ped-acc"><button class="btn btn-p btn-sm" type="submit">Guardar seña</button>${s ? `<button type="button" class="btn btn-s btn-sm" data-act="pd-sena-x" data-id="${o.id}">Quitar la seña</button>` : ''}</div></form></details>`;
}
on('pd-sena', async (d, f) => {
  const o = P.pedidos.find(x => x.id === d.id); if (!o) return;
  const v = Number(String(new FormData(f).get('monto') || '').replace(',', '.'));
  if (!(v >= 0)) return mm('Poné cuánto te pagó.');
  const ars = esUsd(o) ? Math.round(v * Number(o.cotizacion_cobro) * 100) / 100 : Math.round(v);
  try { await api.actualizarPedido(d.id, { sena_ars: ars, sena_medio: ars > 0 ? String(new FormData(f).get('medio') || '') || null : null }); await refrescar(d.id, ars > 0 ? { avisar: 'sena' } : null); toast(ars > 0 ? 'Seña guardada' : 'Seña quitada'); }
  catch (e) { mm(e.message); }
});
on('pd-sena-x', async (d, b) => {
  if (!confirmar(b, '¿Quitar la seña? Tocá de nuevo')) return;
  try { await api.actualizarPedido(d.id, { sena_ars: 0, sena_medio: null }); await refrescar(d.id); toast('Seña quitada'); } catch (e) { mm(e.message); }
});
on('pd-remito', () => { const m = P.modal; if (m && m.tipo === 'ped') imprimir(remito(m.o, m.items || [])); });
Investigating trailing text causing script execution errors
