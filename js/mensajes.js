// v2.47 · Mensajes de WhatsApp de los pedidos: cada momento del pedido tiene su mensaje listo, con los datos del pedido
// puestos (nombre, número, total, alias y titular, entrega, seguimiento). Para que no suene a robot: saluda según la hora,
// usa el nombre de pila y cada mensaje tiene 2 o 3 formas de decirlo que se van turnando entre pedidos.
// El comercio cambia cualquier texto en "✏️ Mis mensajes" (se guarda en tenants.mensajes_wa) y puede volver al original.
// Eskalapp no manda nada solo: abre el chat con el texto escrito y la persona toca Enviar. Las decisiones (confirmar,
// dar por bueno un pago, cancelar) siempre las toma alguien del comercio.
import { api } from './api.js';
import { $, esc, on, toast, fmtArs } from './util.js';
import { P } from './state.js';
import { esUsd, sena, saldo, enMoneda, totalTxt } from './monto.js';

// qué mensajes hay, en el orden en que aparecen en "Mis mensajes"
export const MSJ = [
  ['recibido', '📥 Pedido recibido', 'Lo primero que le contestás cuando entra un pedido.'],
  ['pago_ok', '💵 Pago recibido', 'Cuando marcás el pedido como cobrado.'],
  ['cobro', '⏰ Recordar el pago', 'Si pasó un día y todavía no está cobrado.'],
  ['sena', '🤝 Seña recibida', 'Cuando registrás una seña.'],
  ['confirmado', '✅ Confirmado', ''],
  ['en_espera', '⏸️ En espera', ''],
  ['listo', '🎁 Listo para entregar', ''],
  ['parcial', '📦 Llegó una parte', ''],
  ['despachado', '🚚 Despachado', ''],
  ['entregado', '📦 Entregado', ''],
  ['cancelado', '⚪ Cancelado', ''],
  ['nuevo', '💬 Escribir', 'El botón 💬 de cada pedido, para cualquier otra cosa.'],
];
export const TITULO = Object.fromEntries(MSJ.map(([k, t]) => [k, t]));
// las palabras entre llaves que se cambian por los datos del pedido
export const VARS = [
  ['saludo', 'Buen día / Buenas tardes / Buenas noches'], ['nombre', 'Nombre de pila del cliente'], ['pedido', 'Número de pedido (#123)'],
  ['total', 'Total del pedido'], ['pago', 'Cómo pagar: alias y titular, efectivo o link (según lo que eligió)'], ['falta', 'Lo que falta pagar'],
  ['entrega', 'Cómo lo recibe (y el detalle del envío)'], ['seguimiento', 'N° de seguimiento'], ['tienda', 'Nombre de tu tienda'],
];

// los textos originales: varias formas de decir lo mismo (separadas por una línea con ---)
export const DEF = {
  recibido: [
    '¡{saludo} {nombre}! Gracias por tu pedido {pedido} 🙌\n{entrega}\n{pago}\n¡Gracias por elegirnos!',
    '¡{saludo} {nombre}! Ya me llegó tu pedido {pedido}, muchas gracias 😊\n{entrega}\n{pago}',
    '¡{saludo} {nombre}! ¿Cómo estás? Recibimos tu pedido {pedido} 🙌\n{entrega}\n{pago}\nCualquier cosa me escribís por acá.',
  ],
  pago_ok: [
    '¡Recibido {nombre}! Ya quedó anotado el pago de tu pedido {pedido}. ¡Gracias! 🙌',
    'Listo {nombre}, pago recibido ✅ Seguimos con tu pedido {pedido}.',
  ],
  cobro: [
    '¡{saludo} {nombre}! Te escribo por tu pedido {pedido}. {falta}\n{pago}\nAvisame cuando lo mandes así lo dejo anotado 😊',
    '¡{saludo} {nombre}! ¿Pudiste hacer el pago del pedido {pedido}? {falta}\n{pago}',
  ],
  sena: ['¡Gracias {nombre}! Recibí tu seña para el pedido {pedido}. {falta} Te aviso cuando esté listo.'],
  confirmado: [
    '¡{saludo} {nombre}! Tu pedido {pedido} está confirmado ✅ Te aviso cuando salga.',
    '¡{saludo} {nombre}! Confirmado tu pedido {pedido}. Apenas salga te escribo.',
  ],
  en_espera: ['{saludo} {nombre}, tu pedido {pedido} quedó en espera unos días. Te aviso apenas esté listo. ¡Gracias por la paciencia!'],
  listo: ['¡{saludo} {nombre}! 📦 Ya tenemos listo tu pedido {pedido}. {falta}\n{entrega}\n¿Coordinamos?'],
  parcial: ['¡{saludo} {nombre}! Ya llegó una parte de tu pedido {pedido}. Apenas esté completo te aviso para coordinar la entrega.'],
  despachado: [
    '¡{saludo} {nombre}! Tu pedido {pedido} ya salió 🚚\n{entrega}\n{seguimiento}',
    '¡{saludo} {nombre}! Ya despachamos tu pedido {pedido} 🚚\n{seguimiento}',
  ],
  entregado: [
    '¡{saludo} {nombre}! ¿Te llegó bien el pedido {pedido}? Gracias por tu compra en {tienda} 🙌',
    '¡{saludo} {nombre}! ¿Todo bien con tu pedido {pedido}? Cualquier cosa me escribís. ¡Gracias por elegirnos!',
  ],
  cancelado: ['{saludo} {nombre}, tu pedido {pedido} quedó cancelado. Cualquier consulta, escribime.'],
  nuevo: ['¡{saludo} {nombre}! Te escribo por tu pedido {pedido}.'],
};
export const original = k => (DEF[k] || ['']).join('\n---\n');
const propio = k => { const m = P.t && P.t.mensajes_wa; return m && typeof m[k] === 'string' && m[k].trim() ? m[k] : null; };
const formas = txt => String(txt).split(/\n\s*-{3,}\s*\n/).map(x => x.trim()).filter(Boolean);

export function saludo(d = new Date()) { const h = d.getHours(); return h < 12 ? 'Buen día' : h < 20 ? 'Buenas tardes' : 'Buenas noches'; }
const envioDe = (o, t) => (Array.isArray(t.envios) ? t.envios : []).find(e => e.nombre === o.envio_nombre);
function entrega(o, t) {
  const e = envioDe(o, t), L = [];
  if (o.envio_nombre) L.push(e && e.tipo === 'retiro' ? `📍 ${o.envio_nombre}${e.detalle ? ': ' + e.detalle : ''}` : `🚚 ${o.envio_nombre}${e && e.detalle ? ': ' + e.detalle : ''}`);
  if (o.proxima_tanda) L.push('Entra en la próxima tanda de pedidos.');
  return L.join('\n');
}
function pago(o, t) {
  if (o.estado !== 'pendiente') return '';
  const s = sena(o), monto = s > 0 ? enMoneda(o, saldo(o)) : totalTxt(o);
  if (esUsd(o)) {
    if (o.medio_usd === 'usdt' && t.usdt_wallet) return `Para pagar con USDT (red ${t.usdt_red}):\n${t.usdt_wallet}\nTotal: ${monto}`;
    if (o.medio_usd === 'usd_transferencia' && t.usd_cuenta) return `Para transferir en dólares:\n${t.usd_cuenta}\nTotal: ${monto}`;
    if (o.medio_usd === 'ars_transferencia') { const ars = fmtArs(s > 0 ? saldo(o) : o.total_ars); return t.alias_cobro
      ? `Te paso los datos para la transferencia en pesos 👇\nAlias: ${t.alias_cobro}${t.titular_cobro ? '\nA nombre de ' + t.titular_cobro : ''}\nTotal: ${monto} = ${ars} (US$ 1 = ${fmtArs(o.cotizacion_cobro)})\nCuando puedas, mandame el comprobante así lo dejo anotado.`
      : `El total es ${monto} = ${ars} en pesos (US$ 1 = ${fmtArs(o.cotizacion_cobro)}). Ahora te paso los datos para la transferencia.`; }
    return `El total es ${monto}.`;
  }
  if (o.medio_pago === 'transferencia') return t.alias_cobro
    ? `Te paso los datos para la transferencia 👇\nAlias: ${t.alias_cobro}${t.titular_cobro ? '\nA nombre de ' + t.titular_cobro : ''}\nTotal: ${monto}\nCuando puedas, mandame el comprobante así lo dejo anotado.`
    : `El total es ${monto}. Ahora te paso los datos para la transferencia.`;
  if (o.medio_pago === 'efectivo') return `El total es ${monto} y lo abonás en efectivo cuando lo recibís.`;
  if (o.medio_pago === 'link') return `El total es ${monto}. Si no llegaste a pagarlo, avisame y te paso el link de pago.`;
  return `El total es ${monto}.`;
}
function falta(o) {
  if (o.estado !== 'pendiente') return '';
  const s = sena(o); return s > 0 ? `Te faltan ${enMoneda(o, saldo(o))}.` : `El total es ${totalTxt(o)}.`;
}
export function valores(o, t = P.t, ahora = new Date()) {
  const n = String(o.cliente_nombre || '').trim().split(/\s+/)[0] || '';
  return { saludo: saludo(ahora), nombre: n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : '', pedido: '#' + o.numero, total: totalTxt(o), pago: pago(o, t), falta: falta(o),
    entrega: entrega(o, t), seguimiento: o.seguimiento ? 'Seguimiento: ' + o.seguimiento : '', tienda: t.nombre || '' };
}
// el texto final: la forma que le toca a este pedido, con sus datos; los renglones que quedan vacíos se van
export function llenar(plantilla, v) {
  const L = [];
  for (const l of String(plantilla).replace(/\r/g, '').split('\n')) {
    const r = l.replace(/\{(\w+)\}/g, (m, k) => k in v ? v[k] : m);
    if (!r.trim() && l.trim()) continue;   // el renglón era solo un dato que este pedido no tiene
    L.push(r.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([!?.,])/g, '$1').replace(/[ \t]+$/, ''));
  }
  return L.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
export function texto(o, k, t = P.t, ahora = new Date()) {
  const L = formas(propio(k) || original(k)); if (!L.length) return '';
  return llenar(L[(Number(o.numero) || 0) % L.length], valores(o, t, ahora));
}

// cuál es el próximo mensaje que conviene mandar (o null)
const etapaDe = o => o.etapa || (o.estado === 'cancelado' ? 'cancelado' : 'nuevo');
const HORA = 36e5;
export function siguiente(o, avisar) {
  const av = o.avisos || {}, e = etapaDe(o), hace = k => av[k] ? (Date.now() - new Date(av[k])) / HORA : Infinity;
  if (avisar && TITULO[avisar] && !av[avisar]) return avisar;
  if (e === 'cancelado') return null;
  if (e === 'nuevo' && !av.recibido) return 'recibido';
  if (o.estado === 'pendiente' && av.recibido && hace('recibido') >= 24 && hace('cobro') >= 48) return 'cobro';
  if ((e === 'despachado' || e === 'entregado') && !av[e]) return e;
  return null;
}
export const sinResponder = o => etapaDe(o) === 'nuevo' && !(o.avisos || {}).recibido && o.estado !== 'cancelado';
// anota que ese mensaje ya se abrió para mandar (lo ven todos los del equipo)
export async function anotar(o, k) {
  if (!o || !TITULO[k] || !('avisos' in o)) return;
  const avisos = Object.assign({}, o.avisos || {}, { [k]: new Date().toISOString() });
  o.avisos = avisos;
  try { await api.actualizarPedido(o.id, { avisos }); } catch (e) { /* si falla, solo se pierde la marca */ }
}

/* ---------- ✏️ Mis mensajes ---------- */
const M = { k: 'recibido', borr: {}, msg: '', err: '' };
const ejemplo = () => {
  const e = (Array.isArray(P.t.envios) ? P.t.envios : []).find(x => x.tipo !== 'retiro' && x.activo !== false);
  return { numero: 4479, cliente_nombre: 'Luis Varela', total_ars: 156066, medio_pago: 'transferencia', estado: 'pendiente', etapa: 'nuevo', envio_nombre: e ? e.nombre : '', seguimiento: 'Andreani 3600012345', sena_ars: 0, avisos: {} };
};
const actual = k => k in M.borr ? M.borr[k] : (propio(k) || original(k));
export function modalMensajes() {
  const k = M.k, txt = actual(k), cambiado = !!(k in M.borr ? M.borr[k].trim() && M.borr[k].trim() !== original(k) : propio(k));
  const L = formas(txt), ej = ejemplo();
  return `<div class="modal-bg" data-act="p-cerrar-bg"><div class="modal" role="dialog" aria-modal="true" aria-label="Mis mensajes"><div class="view-title">✏️ Mis mensajes de WhatsApp</div>
  <p class="hint">Así salen los mensajes de tus pedidos. Las palabras entre llaves se cambian solas por los datos de cada pedido.</p>
  <div class="ms-lista" role="tablist">${MSJ.map(([c, t]) => `<button type="button" class="chipf ${c === k ? 'on' : ''}" data-act="ms-k" data-k="${c}" role="tab" aria-selected="${c === k}">${t}${(c in M.borr ? M.borr[c].trim() !== original(c) : propio(c)) ? ' ✏️' : ''}</button>`).join('')}</div>
  <div class="fg"><label class="flabel" for="ms-t">${esc(TITULO[k])}${MSJ.find(x => x[0] === k)[2] ? ` <small class="muted">· ${esc(MSJ.find(x => x[0] === k)[2])}</small>` : ''}</label>
  <textarea class="fi" id="ms-t" rows="8" maxlength="1500" data-input="ms-t">${esc(txt)}</textarea>
  <p class="hint">Podés escribir varias formas de decirlo separadas por una línea con <b>---</b>: se van turnando entre pedidos.</p>
  <div class="ms-vars">${VARS.map(([v, d]) => `<button type="button" class="pill" data-act="ms-var" data-v="${v}" title="${esc(d)}">{${v}}</button>`).join('')}</div></div>
  <div class="ms-prev"><div class="flabel">Así le llega (ejemplo${L.length > 1 ? ` · forma 1 de ${L.length}` : ''})</div><div class="ms-burbuja" id="ms-prev">${esc(L.length ? llenar(L[0], valores(ej)) : '')}</div></div>
  ${M.err ? `<div class="err-box">${esc(M.err)}</div>` : M.msg ? `<div class="ok-box">${esc(M.msg)}</div>` : ''}
  <div class="ped-acc"><button type="button" class="btn btn-p" data-act="ms-guardar">Guardar mis mensajes</button>${cambiado ? '<button type="button" class="btn btn-s" data-act="ms-orig">↩️ Volver al original</button>' : ''}</div>
  <button class="btn btn-s" style="margin-top:8px" data-act="p-cerrar">Cerrar</button></div></div>`;
}
const vistaPrevia = () => { const el = $('#ms-prev'); if (!el) return; const L = formas(actual(M.k)); el.textContent = L.length ? llenar(L[0], valores(ejemplo())) : ''; };
on('ms-abrir', () => { Object.assign(M, { k: 'recibido', borr: {}, msg: '', err: '' }); P.modal = { tipo: 'msj' }; P.repintar(); });
on('ms-k', d => { M.k = d.k; M.msg = ''; M.err = ''; P.repintar(); });
on('ms-t', (d, el) => { M.borr[M.k] = el.value; M.msg = ''; vistaPrevia(); });
on('ms-var', d => {
  const el = $('#ms-t'); if (!el) return; const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? a, ins = '{' + d.v + '}';
  el.value = el.value.slice(0, a) + ins + el.value.slice(b); el.focus(); el.setSelectionRange(a + ins.length, a + ins.length); M.borr[M.k] = el.value; vistaPrevia();
});
on('ms-orig', () => { M.borr[M.k] = original(M.k); M.msg = ''; P.repintar(); });
on('ms-guardar', async (d, b) => {
  if (!('mensajes_wa' in P.t)) { M.err = 'Para guardar tus mensajes falta actualizar la base (migración 45).'; return P.repintar(); }
  const m = Object.assign({}, P.t.mensajes_wa || {});
  for (const [k, v] of Object.entries(M.borr)) {
    const s = String(v || '').replace(/\r/g, '').trim();
    if (!s || s === original(k)) delete m[k]; else if (s.length > 1500) { M.err = 'Cada mensaje puede tener hasta 1.500 letras.'; return P.repintar(); } else m[k] = s;
  }
  b.disabled = true;
  try { P.t = await api.guardarTienda(P.t.id, { mensajes_wa: Object.keys(m).length ? m : null }) || P.t; M.borr = {}; M.err = ''; M.msg = 'Guardado. Los próximos mensajes salen así.'; toast('Mensajes guardados'); }
  catch (e) { M.err = e.message; M.msg = ''; }
  P.repintar();
});
