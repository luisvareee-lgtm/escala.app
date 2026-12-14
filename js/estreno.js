// v2.48 · Estreno: cuando la tienda nueva ya tiene sus productos, una pantalla de festejo con la tienda en vivo (vista de
// celular), el enlace para copiar y compartir, el "Kit para tu WhatsApp Business" y, si quedaron, sacar los de ejemplo.
// El Kit también vive en Resumen → "Tu enlace para clientes".
import { api } from './api.js';
import { esc, on, toast, copiar, waLink, store } from './util.js';
import { P } from './state.js';

// los 4 productos de ejemplo se crean en la misma operación que la tienda (misma hora exacta)
export const esEjemplo = p => P.t && p.created_at && Math.abs(new Date(p.created_at) - new Date(P.t.created_at)) < 2;
const leerN = k => { try { return Number(localStorage.getItem(k)) || 0; } catch (e) { return 0; } };
const tiempoTxt = ms => { const s = Math.max(1, Math.round(ms / 1000)); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min' + (s % 60 ? ' ' + (s % 60) + ' s' : ''); };
const clave = () => 'estreno:' + (P.t && P.t.id);
export const estrenoVisto = () => !!store.get(clave(), false);

// el estreno sale una vez, después de la primera carga de productos de una tienda nueva (de hasta 3 días)
export function quizasEstreno() {
  const t = P.t; if (!t || P.miembro || estrenoVisto()) return false;
  if (Date.now() - new Date(t.created_at || 0) > 3 * 864e5) return false;
  if (!P.prods.some(p => !esEjemplo(p))) return false;
  store.set(clave(), Date.now()); P.modal = { tipo: 'estreno' }; return true;
}
export const abrirEstreno = () => { store.set(clave(), store.get(clave(), Date.now())); P.modal = { tipo: 'estreno' }; P.repintar(); };

/* ---------- Kit para tu WhatsApp Business ---------- */
export function textosKit(url, t = P.t) {
  const may = t && t.modalidad === 'mayorista', hib = t && t.modalidad === 'hibrido';
  return {
    bienvenida: `¡Hola! 👋 Gracias por escribir a ${t.nombre}.\nAcá tenés todos los productos con los precios actualizados${may ? ' (más barato llevando más)' : ''}: ${url}\nArmás tu pedido en un minuto y me llega por este chat. 🛍️`,
    lista: `Te paso la lista con todos los precios 👉 ${url}\nElegís lo que quieras${hib ? ' (si revendés, pedime el código de acceso mayorista)' : ''} y el pedido me llega armado por acá 🙌`,
  };
}
const K = { bienvenida: null, lista: null };
export function kitHtml(url, abierto) {
  const d = textosKit(url), v = k => K[k] != null ? K[k] : d[k];
  const caja = (k, tit, donde) => `<div class="kit-c"><div class="kit-h"><b>${tit}</b><button type="button" class="btn btn-s btn-sm" data-act="kit-copiar" data-k="${k}">Copiar</button></div>
    <textarea class="fi" rows="4" maxlength="500" data-input="kit-txt" data-k="${k}" aria-label="${esc(tit)}">${esc(v(k))}</textarea><small class="muted">${donde}</small></div>`;
  return `<details class="kit"${abierto ? ' open' : ''}><summary>Kit para tu WhatsApp Business</summary>
    <p class="hint">Dos textos para que tus clientes lleguen a la tienda solos. Cambialos si querés y copialos.</p>
    ${caja('bienvenida', 'Mensaje de bienvenida (y de ausencia)', 'En WhatsApp Business: Herramientas para la empresa → Mensaje de bienvenida (y Mensaje de ausencia).')}
    ${caja('lista', 'Respuesta rápida /lista', 'En WhatsApp Business: Herramientas para la empresa → Respuestas rápidas → atajo “lista”. Cuando te pregunten precios, escribís /lista.')}
  </details>`;
}
on('kit-txt', (d, el) => { K[d.k] = el.value; });
on('kit-copiar', (d, b) => { const el = b.closest('.kit-c').querySelector('textarea'); copiar(el.value); });

/* ---------- pantalla de estreno ---------- */
export function estrenoHtml(url) {
  const t = P.t, t0 = leerN('alta:t0'), fin = store.get(clave(), 0) || Date.now();
  const dur = t0 && fin > t0 && fin - t0 < 36e5 ? tiempoTxt(fin - t0) : '';
  const reales = P.prods.filter(p => !esEjemplo(p)).length, ej = P.prods.filter(esEjemplo);
  const previa = `/t/${encodeURIComponent(t.slug)}?vista=previa`;
  return `<div class="modal-bg" data-act="p-cerrar-bg"><div class="modal estreno" role="dialog" aria-modal="true" aria-label="Tu tienda está online">
    <div class="est-top"><div class="est-conf" aria-hidden="true"><svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="var(--green)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg></div><h2>¡Tu tienda está online${dur ? ` en ${dur}` : ''}!</h2>
    <p>${reales} ${reales === 1 ? 'producto' : 'productos'} con precio, foto y carrito. Los pedidos te llegan a tu WhatsApp.</p></div>
    <div class="est-grid">
      <div class="est-cel" aria-label="Así la ven tus clientes"><div class="est-marco"><iframe src="${esc(previa)}" title="Tu tienda, como la ven tus clientes" loading="lazy"></iframe></div></div>
      <div class="est-acc">
        <div class="flabel">Tu enlace</div>
        <div class="est-link"><span>${esc(url)}</span><button type="button" class="btn btn-s btn-sm" data-act="p-copiar" data-v="${esc(url)}">Copiar</button></div>
        <a class="btn btn-wa" target="_blank" rel="noopener" data-act="g-compartir" href="${esc(waLink('', '¡Mirá mi tienda online! Hacé tu pedido acá: ' + url))}">Compartir por WhatsApp</a>
        <a class="btn btn-s" href="${esc(url)}" target="_blank" rel="noopener">Ver mi tienda</a>
        ${ej.length ? `<div class="est-ej"><span>Quedaron ${ej.length} productos de ejemplo.</span><button type="button" class="btn btn-s btn-sm" data-act="est-ej">Sacarlos</button></div>` : ''}
        ${kitHtml(url, true)}
      </div>
    </div>
    <button class="btn btn-p" style="margin-top:12px" data-act="p-cerrar">Seguir en mi panel</button></div></div>`;
}
on('est-ej', async (d, b) => {
  const ej = P.prods.filter(esEjemplo); if (!ej.length) return; b.disabled = true;
  try { for (const p of ej) await api.borrarProducto(p.id); P.prods = P.prods.filter(p => !esEjemplo(p)); toast(`Sacamos ${ej.length} productos de ejemplo`); }
  catch (e) { b.disabled = false; toast(e.message); }
  P.repintar();
});
