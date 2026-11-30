// Pestañas "Tienda" (estilos), "Ajustes" (precios, cobro, integraciones), accesos y plan.
import { datosHtml } from './planes.js';
import { api } from './api.js';
import { esc, fmt, on, toast, $, copiar } from './util.js';
import { P, can, aviso, planEf, PLAN_NOMBRE, limiteDe, cantidades, escalasPropias } from './state.js';
import { redimensionar } from './img.js';
import { asisSwitch } from './asistente.js';
import { pruebaFrase } from './fundadores.js';
import { vistaSimple, avanzadas } from './vista.js';
import { MARCA, urlTiendaDe, RESERVADOS } from './marca.js';
import { previaSync } from './vista_previa.js';
import { RUBROS, inferirRubro, queAdapta } from './rubro.js';

const S = { integ: undefined, color: null, tema: null, eslogan: null, nombre: null, usd: null, logo: undefined, msg: '', err: '' };
export const resetAj = () => { Object.assign(S, { integ: undefined, color: null, tema: null, eslogan: null, nombre: null, usd: null, logo: undefined, msg: '', err: '' }); resetEscalas(); };
const v = k => S[k] !== null && S[k] !== undefined ? S[k] : (k === 'usd' ? P.t.mostrar_usd : k === 'logo' ? P.t.logo_url : P.t[k]);
const msgs = () => (S.err ? `<div class="err-box">${esc(S.err)}</div>` : '') + (S.msg ? `<div class="ok-box">${esc(S.msg)}</div>` : '');

// v2.26: los datos de la tarjeta 🎨 Estilo de la pestaña Tienda (el color y el fondo los dan las paletas de diseno.js)
export function estiloCampos() {
  const logo = S.logo !== undefined ? S.logo : P.t.logo_url;
  return `${msgs()}<div class="fg"><label class="flabel" for="aj-nom">Nombre visible</label><input class="fi" id="aj-nom" maxlength="60" value="${esc(v('nombre'))}" data-input="aj-s" data-k="nombre"></div>
  <div class="fg"><label class="flabel" for="aj-esl">Frase corta (opcional)</label><input class="fi" id="aj-esl" maxlength="90" value="${esc(v('eslogan') || '')}" data-input="aj-s" data-k="eslogan" placeholder="Ej: Perfumería mayorista en Posadas"></div>
  <div class="fg"><span class="flabel">Logo</span>${logo ? `<img src="${esc(logo)}" alt="Logo actual" style="height:48px;border-radius:8px;display:block;margin-bottom:6px">` : ''}<label class="filebtn">🖼️ ${logo ? 'Cambiar logo' : 'Subir logo'}<input type="file" accept="image/*" data-change="aj-logo" aria-label="Subir logo"></label>${logo ? ' <button class="btn btn-s btn-sm" data-act="aj-nologo">Quitar logo</button>' : ''}</div>
  ${can('usd') ? `<div class="fg"><label class="flabel"><input type="checkbox" data-change="aj-usd" ${v('usd') ? 'checked' : ''}> Mostrar también el precio en dólares</label></div>` : ''}`;
}
export const estiloSucio = () => ['nombre', 'eslogan', 'usd'].some(k => S[k] !== null && S[k] !== undefined) || S.logo !== undefined;
export const borradorEstilo = () => ({ nombre: String(v('nombre') || '').trim() || P.t.nombre, eslogan: String(v('eslogan') || '').trim() || null, logo_url: S.logo !== undefined ? S.logo : P.t.logo_url, mostrar_usd: !!v('usd') && can('usd') });
export const estiloAviso = (m, e) => { S.msg = m || ''; S.err = e || ''; };
export const resetEstilo = () => Object.assign(S, { color: null, tema: null, eslogan: null, nombre: null, usd: null, logo: undefined });
on('aj-s', (d, el) => { S[d.k] = el.value; previaSync(); });
on('aj-color', d => { S.color = d.c; P.repintar(); });
on('aj-colorp', (d, el) => { S.color = el.value; clearTimeout(on.tc); on.tc = setTimeout(() => P.repintar(), 250); });
on('aj-tema', d => { S.tema = d.k; P.repintar(); });
on('aj-usd', (d, el) => { S.usd = el.checked; previaSync(); });
on('aj-nologo', () => { S.logo = null; P.repintar(); });
on('aj-logo', async (d, el) => {
  try { const f = el.files[0]; if (!f) return; const b = await redimensionar(f, 400); S.logo = await api.subirFoto(P.t.id, b, 'logo-' + Date.now()); S.err = ''; } catch (e) { S.err = e.message; }
  P.repintar();
});
on('aj-guardar-estilo', async () => {
  const c = { nombre: (v('nombre') || '').trim(), eslogan: (v('eslogan') || '').trim() || null, color: v('color'), tema: v('tema'), mostrar_usd: !!v('usd') && can('usd'), logo_url: S.logo !== undefined ? S.logo : P.t.logo_url };
  try { P.t = await api.guardarTienda(P.t.id, c) || P.t; resetAj(); S.msg = '¡Estilo guardado! Ya lo ven tus clientes.'; } catch (e) { S.err = e.message; }
  P.repintar(); window.scrollTo(0, 0);
});


function integraciones() {
  if (!can('webhook')) return `<details class="cc aj-integ" id="integ-box"><summary><b>🔌 Integraciones</b> <small class="muted">Mercado Pago en el carrito, webhooks y aviso por email</small></summary><p class="hint" style="margin-top:8px">Mercado Pago en el carrito, webhooks para n8n / WhatsApp API y aviso de pedidos nuevos por email están en el plan ${esc(PLAN_NOMBRE.api)}. Durante la prueba gratis las tenés desbloqueadas.</p></details>`;
  if (S.integ === undefined) { S.integ = null; const fin = () => { const el = $('#integ-box'); if (el) el.outerHTML = integraciones(); }; api.estadoIntegraciones().then(x => { S.integ = x; fin(); }).catch(e => { S.integ = { error: e.message }; fin(); }); }
  const g = S.integ;
  if (!g) return '<div class="cc" id="integ-box"><h3>🔌 Integraciones</h3><p class="hint"><span class="spin"></span> Cargando…</p></div>';
  if (g.error) return `<div class="cc"><h3>🔌 Integraciones</h3><div class="err-box">${esc(g.error)}</div></div>`;
  return `<div class="cc" id="integ"><h3>🔌 Integraciones</h3>
  <div class="fg"><label class="flabel">💳 Mercado Pago — ${g.mp_configurado ? '<b style="color:var(--green)">conectado</b>' : 'sin conectar'}</label>
  <p class="hint">Tus clientes pagan online y la plata entra directo a TU cuenta de Mercado Pago. ${esc(MARCA.NOMBRE)} no cobra comisión por venta. Cuando el pago se aprueba, el pedido pasa solo a “cobrado” y se descuenta el stock.
  Dónde sacar el Access Token: developers.mercadopago.com → Tus integraciones → tu aplicación → Credenciales de producción (los nombres pueden variar). Se guarda protegido en el servidor (ni desde el panel se puede leer) y nunca se vuelve a mostrar.</p>
  <form data-submit="ig-mp" style="display:flex;gap:6px;flex-wrap:wrap"><input class="fi" name="token" type="password" autocomplete="off" placeholder="APP_USR-… o TEST-…" style="flex:1;min-width:200px" aria-label="Access Token de Mercado Pago"><button class="btn btn-p btn-sm" type="submit">${g.mp_configurado ? 'Reemplazar' : 'Conectar'}</button>${g.mp_configurado ? '<button class="btn btn-s btn-sm" type="button" data-act="ig-mp-quitar">Desconectar</button>' : ''}</form></div>
  <div class="fg"><label class="flabel">🔔 Webhook de pedidos nuevos</label>
  <p class="hint">Cada pedido nuevo se envía a tu URL (n8n, Make, Evolution API, tu CRM…) en formato JSON, firmado. Guardá la URL en “Datos y precios”. Para verificar que viene de ${esc(MARCA.NOMBRE)}: HMAC-SHA256 de <code>timestamp + "." + cuerpo</code> con esta clave, comparado con la cabecera <code>X-Escala-Signature</code>.</p>
  <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><code id="ig-sec" style="word-break:break-all;font-size:.72rem;flex:1;min-width:200px">${esc(g.webhook_secret)}</code><button class="btn btn-s btn-sm" type="button" data-act="ig-copiar" data-v="${esc(g.webhook_secret)}">Copiar</button><button class="btn btn-s btn-sm" type="button" data-act="ig-secreto-nuevo">Regenerar</button></div>
  <button class="btn btn-s btn-sm" type="button" style="margin-top:8px" data-act="ig-probar" ${g.webhook_url ? '' : 'disabled'}>${g.webhook_url ? 'Enviar evento de prueba' : 'Guardá primero la URL del webhook'}</button></div>
  <form data-submit="ig-notif" class="fg"><label class="flabel">✉️ Aviso de pedido nuevo por email</label>
  <input class="fi" name="email" type="email" value="${esc(g.email || '')}" placeholder="tu@email.com" maxlength="120" aria-label="Email para avisos">
  <label style="display:flex;gap:6px;align-items:center;margin:8px 0"><input type="checkbox" name="notif" ${g.notif_email ? 'checked' : ''}> Avisarme cada pedido nuevo</label>
  <button class="btn btn-s btn-sm" type="submit">Guardar aviso</button></form></div>`;
}
const recargarInteg = async (r) => { S.integ = r; P.repintar(); };
on('ig-mp', async (d, f) => {
  const tk = new FormData(f).get('token').trim(); if (!tk) { S.err = 'Pegá tu Access Token.'; return P.repintar(); }
  try { await recargarInteg(await api.guardarIntegraciones(tk)); S.err = ''; S.msg = 'Mercado Pago conectado. Probalo con un pedido de prueba.'; } catch (e) { S.err = e.message; }
  P.repintar(); window.scrollTo(0, 0);
});
on('ig-mp-quitar', async () => { try { await recargarInteg(await api.guardarIntegraciones(null, true)); S.msg = 'Mercado Pago desconectado.'; S.err = ''; } catch (e) { S.err = e.message; } P.repintar(); });
on('ig-secreto-nuevo', async () => { try { await recargarInteg(await api.guardarIntegraciones(null, false, true)); S.msg = 'Generamos una clave nueva: actualizala en tu receptor de webhooks.'; S.err = ''; } catch (e) { S.err = e.message; } P.repintar(); });
on('ig-copiar', d => import('./util.js').then(u => u.copiar(d.v)));
on('ig-probar', async () => { try { const r = await api.probarWebhook(); S.err = r.ok ? '' : 'Tu servidor respondió ' + (r.status || r.error || 'con error') + '.'; S.msg = r.ok ? 'Evento de prueba entregado (respuesta ' + r.status + ').' : ''; } catch (e) { S.err = e.message; S.msg = ''; } P.repintar(); window.scrollTo(0, 0); });
on('ig-notif', async (d, f) => {
  const fd = new FormData(f), email = (fd.get('email') || '').trim(), notif = fd.get('notif') === 'on';
  if (notif && !email) { S.err = 'Poné un email para recibir los avisos.'; return P.repintar(); }
  try { P.t = await api.guardarTienda(P.t.id, { email_contacto: email || null, notif_email: notif }) || P.t; S.integ = undefined; S.msg = 'Aviso guardado.'; S.err = ''; } catch (e) { S.err = e.message; }
  P.repintar();
});

// v2.33 · Los avisos del plan Pro aparecen solo cuando se intenta activar algo que el plan no incluye (escalas, lista aparte)
const upg = que => `<div class="plan-aviso aj-upg" role="status"><span>⭐ ${que} es parte del plan <b>${esc(PLAN_NOMBRE.pro)}</b>. Lo activás cuando quieras y tus precios de hoy no cambian.</span><button type="button" class="btn btn-p btn-sm" data-act="p-planes" data-p="pro">Ver ${esc(PLAN_NOMBRE.pro)}</button></div>`;

// v2.39 · "Precios por mayor" prendido / apagado. Usa la modalidad de siempre, así que no cambia ningún precio:
// apagado = minorista (un precio por unidad) · prendido = mayorista (precios por cantidad para todos: x3 · x6 · x12 o las que elijas)
// · prendido + "lista aparte para revendedores" = híbrido (el público ve el precio por unidad; los revendedores, por mayor).
export const modoDe = (pxm, priv) => pxm ? (priv ? 'hibrido' : 'mayorista') : 'minorista';
const qsTxt = () => { const q = cantidades(P.t); return `llevando ${q[0]}, ${q[1]} o ${q[2]} unidades pagan menos (x${q.join(' · x')})`; };
const PXM_TXT = { minorista: 'Apagado: un solo precio por unidad para todos.', get mayorista() { return 'Prendido: ' + qsTxt() + '.'; }, hibrido: 'Prendido, con lista aparte: el público ve tu precio por unidad y tus revendedores, los precios por mayor.' };
const CMIN_H = { minorista: 'Se aplica a todos los pedidos. Con 0 en los dos, se compra desde 1 unidad.', mayorista: 'Se aplica a todos los pedidos.', hibrido: 'Se aplica solo a la lista de revendedores: el público compra sin mínimo.' };
const modoForm = () => { const a = $('#aj-pxm'), b = $('#aj-priv'); return modoDe(!!(a && a.checked), b ? b.checked : P.t.modalidad === 'hibrido'); };
function pintarModo() {   // muestra u oculta lo de "por mayor" sin repintar (no se pierde lo que ya escribiste)
  const m = modoForm(), may = $('#aj-may'), h = $('#aj-cmin-h'), x = $('#aj-pxm-txt');
  if (may) may.hidden = m === 'minorista';
  if (h) h.textContent = CMIN_H[m];
  if (x) x.textContent = PXM_TXT[m];
}
on('aj-pxm', (d, el) => {
  const box = $('#aj-upg-mod');
  if (el.checked && !can('escalas')) { el.checked = false; if (box) box.innerHTML = upg('Vender con precios por mayor (tus clientes ven cuánto les falta para pagar menos y llevan más)'); return; }
  if (box) box.innerHTML = ''; pintarModo();
});
on('aj-priv', (d, el) => {
  const box = $('#aj-upg-priv');
  if (el.checked && !can('hibrido')) { el.checked = false; if (box) box.innerHTML = upg('La lista aparte para revendedores'); return; }
  if (box) box.innerHTML = ''; pintarModo();
});
on('aj-cmin', () => { const a = Number(($('#aj-cmm') || {}).value) > 0, b = Number(($('#aj-cmu') || {}).value) > 0, x = $('#aj-cmo'); if (x) x.hidden = !(a && b); });
on('aj-ir-codigo', () => {
  const f = $('#aj-cod'); if (!f) return;
  const dd = f.closest('details'); if (dd) dd.open = true; f.hidden = false;
  f.scrollIntoView({ block: 'center' }); const i = f.querySelector('[name=codigo]'); if (i) i.focus();
});

// Nombres de los niveles de precio (v2.33): se ven en la barra del pedido de la tienda ("desbloqueá el precio Mayorista").
export const NIV_DEF = ['Inicial', 'Mayorista', 'Especial', '🏆 Super'];
// v2.43: las cantidades se eligen (x3 · x6 · x12 de siempre, o x2 · x5 · x10…), así que las etiquetas siguen a las del formulario
const qForm = () => { const c = cantidades(P.t); return [0, 1, 2].map(i => { const e = document.querySelector(`#aj [name=q${i}]`); return e && Number(e.value) >= 2 ? Math.floor(Number(e.value)) : c[i]; }); };
const NIV_PRESETS = { may: () => NIV_DEF, min: q => ['Unidad', ...q.map(n => 'Pack x' + n)] };
export const nivelesDe = t => { const n = t && t.diseno && t.diseno.niveles; return Array.isArray(n) && n.length === 4 && n.every(x => typeof x === 'string' && x.trim()) ? n : NIV_DEF; };
const etiq = q => ['x1', 'x' + q[0], 'x' + q[1], 'x' + q[2] + '+'];
const nivelesHtml = t => { const n = nivelesDe(t), q = cantidades(t);
  return `<div class="fg" id="aj-niv"><label class="flabel">Cómo se llama cada precio por cantidad</label><div class="niv-in">${etiq(q).map((k, i) => `<label><small class="aj-nl">${k}</small><input class="fi" name="niv${i}" maxlength="20" required value="${esc(n[i])}" aria-label="Nombre del precio ${i + 1}"></label>`).join('')}</div>
    <p class="hint">Se ven en la barra del pedido de tu tienda: “desbloqueá el precio ${esc(n[1])}”. Rápido: <button type="button" class="linkb" data-act="aj-niv" data-k="may">Inicial · Mayorista · Especial · Super</button> o <button type="button" class="linkb" id="aj-niv-min" data-act="aj-niv" data-k="min">${NIV_PRESETS.min(q).join(' · ')}</button></p></div>`; };
on('aj-niv', d => { const f = NIV_PRESETS[d.k]; if (!f) return; f(qForm()).forEach((v, i) => { const e = document.querySelector(`#aj-niv [name=niv${i}]`); if (e) e.value = v; }); });
on('aj-q', () => { const q = qForm(); document.querySelectorAll('#aj-niv .aj-nl').forEach((e, i) => { e.textContent = etiq(q)[i]; }); const b = $('#aj-niv-min'); if (b) b.textContent = NIV_PRESETS.min(q).join(' · '); });

// ---- v2.43 · Escalas propias: otras cantidades (y márgenes) para algunas categorías o productos ----
// Borrador en memoria: se edita sin repintar todo y se guarda con "Guardar cambios". Márgenes en fracción (0,4 = 40 %).
const ES = { d: null };
export const resetEscalas = () => { ES.d = null; };
const escB = () => (ES.d = ES.d || JSON.parse(JSON.stringify(escalasPropias(P.t))).map(e => ({ ...e, cats: Array.isArray(e.cats) ? e.cats : [] })));
const pctN = x => Math.round(Number(x) * 1000) / 10;
const catsTienda = () => [...new Set((P.prods || []).map(p => String(p.categoria || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
const usdOpts = e => `<option value="">Nunca (siempre en pesos)</option>${e.niveles.slice(1).map(n => `<option value="${n.q}" ${+e.usd_desde === +n.q ? 'selected' : ''}>x${n.q}</option>`).join('')}`;
function escCard(e, i, L, cats) {
  const N = e.niveles, usd = P.t.tienda_usd === 'niveles' && can('usd');
  const filas = N.map((n, j) => `<div class="esc-f">
      <span class="esc-q">${j === 0 ? '<b>x1</b>' : `<b>x</b><input class="fi" type="number" min="2" max="9999" step="1" inputmode="numeric" value="${n.q}" data-input="es-set" data-i="${i}" data-j="${j}" data-k="q" aria-label="Cantidad del nivel ${j + 1}">`}</span>
      <input class="fi" type="number" min="0" max="900" step="any" inputmode="decimal" value="${pctN(n.m)}" data-input="es-set" data-i="${i}" data-j="${j}" data-k="m" aria-label="Margen % del nivel ${j + 1}">
      <input class="fi" maxlength="20" value="${esc(n.n || '')}" placeholder="${j === 0 ? 'Ej: Unidad' : 'Opcional'}" data-input="es-set" data-i="${i}" data-j="${j}" data-k="n" aria-label="Nombre del nivel ${j + 1}">
      ${j > 0 && N.length > 2 ? `<button type="button" class="esc-x" data-act="es-quitar-n" data-i="${i}" data-j="${j}" aria-label="Quitar el nivel x${n.q}">✕</button>` : '<span></span>'}</div>`).join('');
  const chips = cats.map(c => { const on = e.cats.includes(c), otra = L.find((x, k) => k !== i && x.cats.includes(c));
    return `<button type="button" class="chipf${on ? ' on' : ''}" data-act="es-cat" data-i="${i}" data-c="${esc(c)}" aria-pressed="${on}">${esc(c)}${otra && !on ? ` <small>· ${esc(otra.nombre || 'otra')}</small>` : ''}</button>`; }).join('');
  return `<div class="esc-card">
    <div class="esc-h"><input class="fi" maxlength="40" value="${esc(e.nombre || '')}" placeholder="Nombre (ej: Perfumes árabes)" data-input="es-set" data-i="${i}" data-k="nombre" aria-label="Nombre de la escala"><button type="button" class="linkb esc-del" data-act="es-borrar" data-i="${i}">Borrar</button></div>
    <div class="esc-t"><div class="esc-f esc-hd"><small>Desde</small><small>Margen %</small><small>Nombre</small><span></span></div>${filas}</div>
    ${N.length < 6 ? `<button type="button" class="btn btn-s btn-sm" data-act="es-mas-n" data-i="${i}">+ Nivel</button>` : ''}
    ${usd ? `<div class="fg" style="margin-top:10px"><label class="flabel" for="es-u${i}">En dólares desde</label><select class="fi" id="es-u${i}" data-change="es-usd" data-i="${i}">${usdOpts(e)}</select></div>` : ''}
    <div class="fg" style="margin-top:10px"><span class="flabel">Categorías que la usan${cats.length > 1 ? ` <button type="button" class="linkb" data-act="es-todas" data-i="${i}">Todas</button>` : ''}</span><div class="esc-cats">${chips || '<small class="muted">Todavía no cargaste productos.</small>'}</div></div>
  </div>`;
}
function escalasHtml() {
  const L = escB(), cats = catsTienda();
  return `<div id="aj-escs">${L.map((e, i) => escCard(e, i, L, cats)).join('')}${L.length < 12 ? `<button type="button" class="btn btn-s btn-sm" data-act="es-nueva">+ Nueva escala</button>` : ''}
    <p class="hint">${L.length ? 'Un producto también puede elegir la suya: Editar producto → Escala de precios.' : 'Ej: perfumes x3 · x6 · x12 y bijou x3 · x6 · x8 · x10.'}</p></div>`;
}
const escPintar = foco => { const b = $('#aj-escs'); if (!b) return; b.outerHTML = escalasHtml(); if (foco) { const e = document.querySelector(foco); if (e) e.focus(); } };
on('es-set', (d, el) => {
  const e = escB()[+d.i]; if (!e) return;
  if (d.k === 'nombre') { e.nombre = el.value; return; }
  const n = e.niveles[+d.j]; if (!n) return;
  if (d.k === 'n') { if (el.value.trim()) n.n = el.value; else delete n.n; return; }
  if (d.k === 'm') { n.m = Number(String(el.value).replace(',', '.')) / 100; return; }
  const viejo = n.q; n.q = Math.floor(Number(el.value)) || 0;
  if (+e.usd_desde === +viejo) e.usd_desde = n.q;   // "en dólares desde" sigue al mismo nivel
  const sel = $('#es-u' + d.i); if (sel) sel.innerHTML = usdOpts(e);
});
on('es-usd', (d, el) => { const e = escB()[+d.i]; if (e) { if (el.value) e.usd_desde = +el.value; else delete e.usd_desde; } });
on('es-mas-n', d => { const e = escB()[+d.i]; if (!e || e.niveles.length >= 6) return; const a = e.niveles[e.niveles.length - 1];
  e.niveles.push({ q: Math.min(9999, a.q * 2), m: Math.max(0, Math.round((a.m - 0.05) * 100) / 100) }); escPintar(); });
on('es-quitar-n', d => { const e = escB()[+d.i]; if (!e || e.niveles.length <= 2) return; const [x] = e.niveles.splice(+d.j, 1); if (+e.usd_desde === +x.q) delete e.usd_desde; escPintar(); });
on('es-cat', d => { const L = escB(), e = L[+d.i]; if (!e) return; const c = d.c;
  if (e.cats.includes(c)) e.cats = e.cats.filter(x => x !== c); else { L.forEach(x => { x.cats = x.cats.filter(y => y !== c); }); e.cats.push(c); }   // cada categoría, en una sola escala
  escPintar(); });
on('es-todas', d => { const L = escB(), e = L[+d.i]; if (!e) return; const cs = catsTienda(); L.forEach(x => { x.cats = x === e ? cs.slice() : []; }); escPintar(); });
on('es-nueva', () => { const L = escB(); if (L.length >= 12) return; const g = cantidades(P.t), t = P.t;
  let id; do { id = 'e' + Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, ''); } while (L.some(x => x.id === id));
  L.push({ id, nombre: '', niveles: [{ q: 1, m: +t.margen_1 }, { q: g[0], m: +t.margen_3 }, { q: g[1], m: +t.margen_6 }, { q: g[2], m: +t.margen_12 }], cats: [] });
  escPintar(`#aj-escs .esc-card:nth-of-type(${L.length}) [data-k=nombre]`); });
on('es-borrar', d => { escB().splice(+d.i, 1); escPintar(); });
const limpio = v => String(v || '').replace(/[<>\r\n\t]/g, '').trim();
// lo que se guarda (undefined = no tocó nada) o un error para mostrar
export function escalasForm() {
  if (ES.d == null) return {};
  const v = [];
  for (const [i, e] of ES.d.entries()) {
    const nom = limpio(e.nombre).slice(0, 40); if (!nom) return { err: `Ponele un nombre a la escala ${i + 1}.` };
    const N = e.niveles.map((n, j) => { const x = { q: j === 0 ? 1 : Math.floor(Number(n.q)), m: Math.round(Number(n.m) * 10000) / 10000 }, nn = limpio(n.n).slice(0, 20); if (nn) x.n = nn; return x; });
    if (N.some((n, j) => !(n.q >= 1 && n.q <= 9999) || (j > 0 && n.q <= N[j - 1].q))) return { err: `En “${nom}”, las cantidades van de menor a mayor (hasta 9999).` };
    if (N.some(n => !(n.m >= 0 && n.m <= 9))) return { err: `En “${nom}”, cada margen va de 0 a 900 %.` };
    if (N.some((n, j) => j > 0 && n.m > N[j - 1].m)) return { err: `En “${nom}”, los márgenes van de mayor a menor: llevando más, se paga menos.` };
    const x = { id: e.id, nombre: nom, niveles: N, cats: e.cats.slice(0, 200) };
    if (e.usd_desde != null && N.some((n, j) => j > 0 && n.q === +e.usd_desde)) x.usd_desde = +e.usd_desde;
    v.push(x);
  }
  return { v };
}

// Lo de "por mayor": márgenes x3 · x6 · x12, nombres de los niveles, lista aparte y cómo se suman las unidades.
// Queda en el formulario aunque esté apagado (oculto), así al prenderlo ya está todo como lo dejaste.
function pxmCampos(t, pc) {
  const m = t.modalidad, escOk = can('escalas');
  if (!escOk) return `<div class="aj-may" id="aj-may"${m === 'minorista' ? ' hidden' : ''}><p class="hint">Tus precios por cantidad se activan con el plan <b>${esc(PLAN_NOMBRE.pro)}</b>. Mientras tanto, tu tienda muestra un solo precio por unidad.</p><button type="button" class="btn btn-s btn-sm" data-act="p-planes" data-p="pro">Ver ${esc(PLAN_NOMBRE.pro)}</button></div>`;
  const q = cantidades(t), cq = 'escala_cant' in t;   // v2.43: con la migración 39, las cantidades también se eligen
  const marg = cq ? `<div class="fg"><span class="flabel">Precios por cantidad <small class="muted">(margen % sobre el costo, de mayor a menor)</small></span><div class="aj-m3 aj-mq">${[3, 6, 12].map((n, i) => `<div class="aj-nv"><label><small>Desde</small><span class="aj-q"><b>x</b><input class="fi" name="q${i}" type="number" min="2" max="9999" step="1" inputmode="numeric" value="${q[i]}" data-input="aj-q" aria-label="Cantidad del nivel ${i + 2}"></span></label><label><small>Margen %</small><input class="fi" name="m${n}" type="number" min="0" max="900" step="1" value="${pc(n)}" aria-label="Margen del nivel ${i + 2}"></label></div>`).join('')}</div><p class="hint">Ej: x2 · x5 · x10, o las cantidades que quieras.</p></div>`
    : `<div class="fg"><label class="flabel">Márgenes por cantidad % (de mayor a menor)</label><div class="aj-m3">${[3, 6, 12].map(n => `<label><small>x${n}${n === 12 ? ' o más' : ''}</small><input class="fi" name="m${n}" type="number" min="0" max="900" step="1" value="${pc(n)}" aria-label="Margen x${n}"></label>`).join('')}</div></div>`;
  const nE = 'escalas' in t ? escB().length : 0;
  const propias = 'escalas' in t ? `<details class="aj-avz aj-escd"${nE ? ' open' : ''}><summary>📐 Otras cantidades para algunas categorías o productos${nE ? ` <small class="muted">(${nE})</small>` : ''}</summary>${escalasHtml()}</details>` : '';
  const eg = 'escala_grupo' in t ? `<div class="fg"><label class="flabel" for="aj-eg">Cómo se suman las unidades para los precios por cantidad</label><select class="fi" id="aj-eg" name="escala_grupo">${[['producto', 'Por producto (cada producto por separado)'], ['categoria', 'Por categoría (se suman los productos de la misma categoría)'], ['carrito', 'Todo el carrito (se suma cualquier producto)']].map(([k, n]) => `<option value="${k}" ${(t.escala_grupo || 'producto') === k ? 'selected' : ''}>${n}</option>`).join('')}</select><div class="hint">Ej. por categoría: 2 sérums + 4 cremas de “Cuidado facial” = 6 unidades, y los 6 pasan al precio x6. Los productos con precio único no suman.</div></div>` : '';
  const priv = `<div class="fg"><input type="hidden" name="pxm_priv_campo" value="1"><label class="chk"><input type="checkbox" name="pxm_privada" id="aj-priv" data-change="aj-priv" ${m === 'hibrido' ? 'checked' : ''}><span><b>👥 Lista aparte para revendedores</b><br><small class="muted">El público ve tu precio por unidad (con tus promos) y tus revendedores tocan “Soy revendedor” para ver los precios por mayor.</small></span></label>
    <p class="hint">Si querés que entren solo con tu permiso, poné un <button type="button" class="linkb" data-act="aj-ir-codigo">código de acceso mayorista</button>.</p><div id="aj-upg-priv"></div></div>`;
  return `<div class="aj-may" id="aj-may"${m === 'minorista' ? ' hidden' : ''}>${marg}${nivelesHtml(t)}${propias}${avanzadas(priv + eg, '⚙️ Más opciones: lista aparte para revendedores y cómo se suman las unidades')}</div>`;
}
// v2.39 · Compra mínima por monto y/o por unidades (si la base todavía no tiene la migración 33, solo monto)
function minimoCampos(t) {
  const u = 'compra_minima_unidades' in t, mm = Number(t.compra_minima) || 0, mu = Number(t.compra_minima_unidades) || 0;
  return `<div class="fg aj-cmin" id="aj-cmin"><span class="flabel">🧺 Compra mínima <small class="muted">(0 = sin mínimo)</small></span>
    <div class="row2"><div class="fg"><label class="flabel" for="aj-cmm">Monto ($)</label><input class="fi" id="aj-cmm" name="compra_minima" type="number" min="0" step="1" inputmode="numeric" value="${mm}" data-input="aj-cmin"></div>
    ${u ? `<div class="fg"><label class="flabel" for="aj-cmu">Unidades</label><input class="fi" id="aj-cmu" name="compra_minima_unidades" type="number" min="0" max="100000" step="1" inputmode="numeric" value="${mu}" data-input="aj-cmin"></div>` : ''}</div>
    ${u ? `<div class="fg" id="aj-cmo"${mm > 0 && mu > 0 ? '' : ' hidden'}><label class="flabel" for="aj-cmmo">Con monto y unidades cargados</label><select class="fi" id="aj-cmmo" name="compra_minima_modo">${[['cualquiera', 'Alcanza con cumplir uno de los dos'], ['ambos', 'Tiene que cumplir los dos']].map(([k, n]) => `<option value="${k}" ${(t.compra_minima_modo || 'cualquiera') === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>` : ''}
    <p class="hint" id="aj-cmin-h">${CMIN_H[t.modalidad] || CMIN_H.minorista}</p></div>`;
}
// Campos que casi nadie toca: en vista simple quedan plegados (v2.23).
function camposPrecio(t, lock) {
  const piso = `<div class="fg"><label class="flabel">Margen mínimo que nunca querés perder (%)</label><input class="fi" name="margen_piso" type="number" min="0" max="900" value="${Math.round(Number(t.margen_piso) * 100)}"></div>`, gastos = `<div class="fg"><label class="flabel">Gastos fijos mensuales ($) — para el punto de equilibrio</label><input class="fi" name="gastos_fijos" type="number" min="0" value="${Number(t.gastos_fijos)}"></div>`, pixel = `<div class="fg"><label class="flabel">Meta Pixel ID${aviso('pixel')}</label><input class="fi" name="pixel_id" value="${esc(t.pixel_id || '')}" inputmode="numeric"${lock('pixel')}></div>`, hook = `<div class="fg"><label class="flabel">Webhook (https://…)${aviso('webhook')}</label><input class="fi" name="webhook_url" value="${esc(t.webhook_url || '')}" type="url"${lock('webhook')}></div>`;
  // v2.33: Google Analytics 4 al lado del Meta Pixel (si la base ya tiene la columna)
  const ga4 = 'ga4_id' in t ? `<div class="fg"><label class="flabel" for="aj-ga4">Google Analytics 4 (ID G-…)${aviso('pixel')}</label><input class="fi" id="aj-ga4" name="ga4_id" value="${esc(t.ga4_id || '')}" placeholder="G-AB12CD34EF" autocomplete="off" spellcheck="false" maxlength="18"${lock('pixel')}></div>` : '';
  const tec = pixel + ga4 + hook;
  if (!vistaSimple()) return piso + gastos + (can('pixel') ? tec : avanzadas(tec, '⚙️ Integraciones: Meta Pixel, Google Analytics y webhooks', true));
  return avanzadas(piso + gastos + tec);
}

// v2.39 · Tu enlace: se cambia desde acá mientras la tienda no tenga pedidos (después, desde Admin). Los enlaces viejos siguen andando.
const SL = { v: null, ok: null, msg: '', t: 0 };
const slugLimpio = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-/, '').slice(0, 30);
function enlaceCard(t) {
  if (!('slug' in t)) return '';
  const sinPedidos = !(P.pedidos || []).length, url = urlTiendaDe(t.slug);
  return `<div class="cc aj-enlace" data-asistente="ajustes"><h3>🔗 Tu enlace</h3><p class="aj-url"><span class="sel">${esc(url)}</span> <button type="button" class="btn btn-s btn-sm" data-act="aj-url-copiar">Copiar</button></p>
    ${sinPedidos ? `<form data-submit="aj-slug" class="aj-slug-f"><label class="flabel" for="aj-slug">Cambiarlo (mientras no tengas pedidos)</label><div class="aj-slug-in"><input class="fi" id="aj-slug" name="slug" maxlength="30" autocomplete="off" spellcheck="false" value="${esc(t.slug)}" data-input="aj-slug-ver" aria-describedby="aj-slug-m"><button class="btn btn-s btn-sm" type="submit" id="aj-slug-go">Cambiar</button></div>
      <p class="hint" id="aj-slug-m" aria-live="polite">Letras minúsculas, números y guiones (3 a 30). El enlace viejo te va a seguir llevando al nuevo.</p></form>`
    : '<p class="hint">Tus clientes ya compran con este enlace. Si necesitás cambiarlo, pedíselo a Eskalapp desde la ayuda: el enlace viejo va a seguir llevando al nuevo.</p>'}</div>`;
}
on('aj-url-copiar', () => copiar(urlTiendaDe(P.t.slug)));
on('aj-slug-ver', (d, el) => {
  const s = slugLimpio(el.value); if (s !== el.value) el.value = s;
  const m = $('#aj-slug-m'), go = $('#aj-slug-go'); clearTimeout(SL.t);
  const pinta = (ok, txt) => { if (m) { m.textContent = txt; m.className = 'hint ' + (ok ? 'ok-t' : 'err-t'); } if (go) go.disabled = !ok; };
  if (s === P.t.slug) return pinta(true, 'Es tu enlace de hoy.');
  if (!/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(s)) return pinta(false, 'Tiene que tener de 3 a 30 letras minúsculas, números o guiones (sin guion al principio ni al final).');
  if (RESERVADOS.includes(s)) return pinta(false, 'Ese enlace está reservado. Probá con otro.');
  pinta(false, 'Revisando…');
  SL.t = setTimeout(async () => { try { const r = await api.slugDisponible(s); if (($('#aj-slug') || {}).value !== s) return; pinta(!!r.ok, r.ok ? `✓ Libre: ${urlTiendaDe(s)}` : r.motivo || 'Ese enlace ya está usado.'); } catch (e) { pinta(false, e.message); } }, 350);
});
on('aj-slug', async (d, f) => {
  const s = slugLimpio(new FormData(f).get('slug')); if (!s || s === P.t.slug) return;
  const go = $('#aj-slug-go'); if (go) go.disabled = true;
  try { await api.cambiarSlug(s); P.t = await api.miTienda() || P.t; toast('🔗 Listo: tu enlace nuevo es ' + urlTiendaDe(P.t.slug)); P.repintar(); }
  catch (e) { const m = $('#aj-slug-m'); if (m) { m.textContent = e.message; m.className = 'hint err-t'; } if (go) go.disabled = false; }
});

export function vistaAjustes() {
  const t = P.t, pc = n => Math.round(Number(t['margen_' + n]) * 100), ef = planEf(t), m = t.modalidad;
  const dias = t.trial_ends_at ? Math.ceil((new Date(t.trial_ends_at) - Date.now()) / 864e5) : 0;
  const lock = f => can(f) ? '' : ' disabled';
  // v2.39: el plan en una tarjeta corta; la comparación completa está en "Ver planes y comparar"
  const plan = `<div class="cc aj-plan"><div class="aj-plan-h"><div><small class="muted">Tu plan</small><h3>📦 ${esc(PLAN_NOMBRE[dias > 0 ? t.plan : ef] || PLAN_NOMBRE[t.plan])}</h3></div><button class="btn btn-p btn-sm" data-act="p-planes">Ver planes y comparar</button></div>${dias > 0 ? `<p class="ok-box">${pruebaFrase(t)}</p>` : ''}
  <p class="hint">0% de comisión por venta en todos los planes. ${esc(PLAN_NOMBRE.base)} publica hasta ${limiteDe(P.t)} productos, gratis para siempre.</p></div>${datosHtml()}`;
  const cod = `<form data-submit="p-codigo" class="aj-mas-b" id="aj-cod" data-asistente="ajustes"${m !== 'hibrido' && !t.codigo_hash ? ' hidden' : ''}><h3>🔑 Código de acceso mayorista</h3><p class="hint" style="margin:4px 0 8px">Para la lista aparte de revendedores: lo ingresan para ver los precios por mayor. Sin código, entran con un toque. Se guarda protegido (no se puede leer ni desde el panel).</p><div id="cod-m"></div><input class="fi" name="codigo" placeholder="Nuevo código (mín. 6 letras/números)" autocomplete="off" style="margin-bottom:8px" aria-label="Código de acceso mayorista"><button class="btn btn-s" type="submit">${t.codigo_hash ? 'Cambiar código' : 'Activar código'}</button>${t.codigo_hash ? '<button type="button" class="btn btn-s" style="margin-top:8px" data-act="p-codigo-off">Quitar código</button>' : ''}</form>`;
  const mas = `<details class="cc aj-mas"${!vistaSimple() && m === 'hibrido' ? ' open' : ''}><summary><b>⚙️ Opciones avanzadas</b> <small class="muted">Código de acceso mayorista y tienda demo</small></summary><div class="aj-mas-in">${cod}${demoCard(t)}</div></details>`;
  return `<div id="aj-m">${msgs()}</div><div class="grid2"><form data-submit="p-guardar" class="cc" id="aj" data-asistente="ajustes">
  <h3>⚙️ Datos y precios</h3>${asisSwitch()}
  <div class="fg"><label class="flabel" for="aj-nombre">Nombre de la tienda</label><input class="fi" id="aj-nombre" name="nombre" maxlength="60" required minlength="2" value="${esc(t.nombre || '')}"></div>
  <div class="fg"><label class="flabel">WhatsApp (con 549…)</label><input class="fi" name="whatsapp" value="${esc(t.whatsapp)}" inputmode="numeric" required></div>
  ${rubroCampo(t)}
  <div class="fg"><label class="flabel" for="aj-ms">¿Cómo trabajás con la mercadería?</label><select class="fi" id="aj-ms" name="modo_stock">${[['stock', 'Tengo stock'], ['encargo', 'Por encargo (compro después de recibir el pedido)'], ['mixto', 'Las dos (algunos productos por encargo)']].map(([k, n]) => `<option value="${k}" ${(t.modo_stock || 'stock') === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
  <div class="fg"><label class="flabel" for="aj-dem">Demora de los productos por encargo (días)</label><input class="fi" id="aj-dem" name="demora_encargo" type="number" min="1" max="120" value="${Number(t.demora_encargo || 7)}"><div class="hint">Tu cliente lo ve antes de comprar: “por encargo · llega en N días”.</div></div>
  <div class="fg"><label class="flabel">Cotización del dólar ($)</label><input class="fi" name="cotizacion_usd" type="number" step="0.01" min="1" value="${Number(t.cotizacion_usd)}" required><div class="hint">Pasa tus costos en dólares a pesos. Es la misma para toda la tienda.</div></div>
  <div class="fg"><label class="flabel" for="aj-m1">Margen % sobre el costo (precio por unidad)</label><input class="fi" id="aj-m1" name="m1" type="number" min="0" max="900" step="1" value="${pc(1)}" required></div>
  <div class="fg aj-pxm"><input type="hidden" name="pxm_campo" value="1"><label class="aj-sw aj-pxm-sw"><input type="checkbox" role="switch" name="pxm" id="aj-pxm" data-change="aj-pxm" ${m !== 'minorista' ? 'checked' : ''}><span><b>📦 Precios por mayor</b><small id="aj-pxm-txt">${PXM_TXT[m] || PXM_TXT.minorista}</small></span></label><div id="aj-upg-mod"></div></div>
  ${pxmCampos(t, pc)}
  ${can('escalas') ? '' : [3, 6, 12].map(n => `<input type="hidden" name="m${n}" value="${pc(n)}">`).join('')}
  ${minimoCampos(t)}
  ${camposPrecio(t, lock)}
  <button class="btn btn-p" type="submit" id="aj-go">Guardar cambios</button></form>
  <div>${enlaceCard(t)}${vistaSimple() ? avanzadas(integraciones(), '🔌 Integraciones (Mercado Pago, webhooks, email)') : integraciones()}${mas}${plan}</div></div>`;
}

// v2.31: prestar la tienda como demo de Eskalapp (permiso de la dueña). La portada la elige el admin.
const urlDemo = t => urlTiendaDe(t.slug, '?demo');
function demoCard(t) {
  if (t.demo_activa === undefined) return '';   // la base todavía no tiene la migración 24
  return `<div class="aj-demo aj-mas-b"><h3>🎬 Prestar mi tienda como demo</h3>
    <p class="hint" style="margin:4px 0 10px">Eskalapp la puede mostrar como ejemplo real a otros comercios, con un enlace especial. En la demo se ve tu tienda tal cual (también la lista mayorista, sin código) y se puede armar un pedido de prueba, pero <b>esos pedidos no te llegan ni se guardan</b>. Lo apagás cuando quieras.</p>
    <label class="aj-sw"><input type="checkbox" data-change="aj-demo" ${t.demo_activa ? 'checked' : ''}> <span>${t.demo_activa ? 'Sí, presto mi tienda como demo' : 'No, mi tienda no es demo'}</span></label>
    ${t.demo_activa ? `<div class="aj-demo-l"><span class="sel">${esc(urlDemo(t))}</span><button type="button" class="btn btn-s btn-sm" data-act="aj-demo-copiar">Copiar</button><a class="btn btn-s btn-sm" href="${esc(urlDemo(t))}" target="_blank" rel="noopener">Ver la demo</a></div>${t.demo_portada ? '<p class="ok-box" style="margin-top:8px">⭐ Aparece en la portada de Eskalapp como tienda real funcionando. ¡Gracias!</p>' : ''}` : ''}</div>`;
}
on('aj-demo', async (d, el) => {
  const v = !!el.checked; el.disabled = true;
  try { P.t = await api.guardarTienda(P.t.id, { demo_activa: v }) || P.t; toast(v ? '🎬 Tu tienda ya se puede ver como demo' : 'Listo: tu tienda ya no es demo'); }
  catch (e) { toast(/demo_activa/.test(e.message) ? 'Falta actualizar la base: corré la migración 24 en Supabase.' : e.message); }
  P.repintar();
});
on('aj-demo-copiar', () => copiar(urlDemo(P.t)));

// v2.27: ¿Qué vendés? Decide las herramientas (talles en ropa, tonos en cosmética, sabores en almacén) y las promos sugeridas.
function rubroCampo(t) {
  const r = RUBROS[t.rubro] ? t.rubro : 'otro', inf = r === 'otro' ? inferirRubro(P.prods) : null;
  return `<div class="fg"><label class="flabel" for="aj-rub">¿Qué vendés?</label><select class="fi" id="aj-rub" name="rubro" data-change="aj-rub-que">${Object.entries(RUBROS).map(([k, n]) => `<option value="${k}" ${r === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <div class="hint" id="aj-rub-que">${esc(queAdapta(r))} También cambian las promos que te sugerimos.</div>
    ${inf ? `<div class="aj-sug">💡 Por tus productos parece <b>${esc(RUBROS[inf])}</b>. <button type="button" class="btn btn-s btn-sm" data-act="aj-rubro" data-k="${inf}">Usar ${esc(RUBROS[inf])}</button></div>` : ''}</div>`;
}
on('aj-rub-que', (d, el) => { const q = $('#aj-rub-que'); if (q) q.textContent = queAdapta(el.value) + ' También cambian las promos que te sugerimos.'; });
on('aj-rubro', async d => {
  if (!RUBROS[d.k]) return;
  try { P.t = await api.guardarTienda(P.t.id, { rubro: d.k }) || P.t; toast(`Listo: tu tienda es de ${RUBROS[d.k]}`); P.repintar(); } catch (e) { toast(e.message); }
});
