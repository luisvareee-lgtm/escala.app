// v2.50.1 · Completar de a muchos, desde el catálogo maestro, las descripciones que faltan (en perfumería: las notas de
// salida, corazón y fondo). Se busca cada producto sin descripción (con la marca adelante si el nombre no la trae),
// los seguros vienen marcados y los dudosos se revisan. Solo se llena lo vacío: nunca pisa lo que escribió el dueño.
import { api } from './api.js';
import { esc, on, toast } from './util.js';
import { P } from './state.js';
import { buscarMaestro, decidir, conMarca, nombreDe, maestroError } from './maestro.js';

const MM = { estado: '', filas: [], sin: 0, total: 0, err: '', aplicando: false };
export const sinDescripcion = () => (P.prods || []).filter(p => !String(p.descripcion || '').trim());

export async function abrirMaeMasivo() {
  const L = sinDescripcion(); if (!L.length) return;
  Object.assign(MM, { estado: 'buscando', filas: [], sin: 0, total: L.length, err: '', aplicando: false });
  P.modal = { tipo: 'mae-masivo' }; P.repintar();
  const q = L.map(p => conMarca(p.nombre, p.marca)), R = await buscarMaestro(q, { forzar: true });
  const filas = []; let sin = 0;
  L.forEach((p, i) => {
    const M = R.get(q[i]) || [], d = decidir(q[i], M);
    const op = M.filter(x => x.puntaje >= 0.6 && String(x.descripcion || '').trim().length >= 10).slice(0, 3);
    const seguro = !!(d && d.tipo === 'seguro' && d.m.puntaje >= 0.9 && String(d.m.descripcion || '').trim().length >= 10);   // de a muchos, más exigente
    if (!seguro && !op.length) { sin++; return; }
    const m = seguro ? d.m : op[0];
    filas.push({ id: p.id, nombre: p.nombre, op: seguro ? [m, ...op.filter(x => x.id !== m.id)].slice(0, 3) : op, sel: 0, on: seguro, seguro });
  });
  filas.sort((a, b) => (b.seguro - a.seguro) || a.nombre.localeCompare(b.nombre));
  Object.assign(MM, { estado: 'listo', filas, sin, err: !filas.length ? maestroError() : '' });
  if (P.modal && P.modal.tipo === 'mae-masivo') P.repintar();
}

const corta = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
export function maeMasivoHtml() {
  const F = MM.filas, n = F.filter(f => f.on).length, seg = F.filter(f => f.seguro).length;
  const cuerpo = MM.estado === 'buscando' ? `<p class="hint"><span class="spin"></span> Buscando tus ${MM.total} productos sin descripción en el catálogo…</p>`
    : MM.err ? `<div class="err-box">No pudimos buscar en el catálogo: ${esc(MM.err)}</div>`
    : !F.length ? `<p class="hint">No encontramos en el catálogo ninguno de tus ${MM.total} productos sin descripción. Para esos podés usar <b>✨ Escribir la ficha con IA</b> en cada producto.</p>`
    : `<p class="hint">Encontramos <b>${F.length}</b> de tus <b>${MM.total}</b> productos sin descripción: <b>${seg}</b> seguros (ya marcados) y <b>${F.length - seg}</b> para revisar. Se completa la descripción y la marca, si falta.</p>
      <div class="mm-acc"><button type="button" class="linkb" data-act="mm-todos" data-v="1">Marcar todos</button> · <button type="button" class="linkb" data-act="mm-todos" data-v="0">Desmarcar todos</button></div>
      <div class="mm-lista">${F.map((f, i) => { const m = f.op[f.sel]; return `<div class="mm-fila${f.on ? ' on' : ''}">
        <input type="checkbox" id="mm-${i}" data-change="mm-on" data-i="${i}" ${f.on ? 'checked' : ''}>
        <label for="mm-${i}"><b>${esc(f.nombre)}</b>${f.seguro ? '' : ' <span class="tag warn">revisar</span>'}<small>→ ${esc(nombreDe(m))}${m.marca ? ` · ${esc(m.marca)}` : ''}</small><small class="mm-desc">${esc(corta(m.descripcion, 150))}</small></label>
        ${!f.seguro && f.op.length > 1 ? `<select class="fi fi-s" data-change="mm-op" data-i="${i}" aria-label="Elegí cuál es">${f.op.map((x, k) => `<option value="${k}" ${k === f.sel ? 'selected' : ''}>${esc(corta(nombreDe(x), 60))}</option>`).join('')}</select>` : ''}
      </div>`; }).join('')}</div>
      ${MM.sin ? `<p class="hint">${MM.sin === 1 ? '1 no está' : MM.sin + ' no están'} en el catálogo: para ${MM.sin === 1 ? 'ese' : 'esos'}, <b>✨ Escribir la ficha con IA</b> en cada producto.</p>` : ''}`;
  return `<div class="modal-bg" data-act="p-cerrar-bg"><div class="modal modal-ancho" role="dialog" aria-modal="true" aria-label="Completar descripciones desde el catálogo">
    <div class="view-title">📚 Completar descripciones desde el catálogo</div>${cuerpo}
    <div class="stack" style="margin-top:12px">${F.length ? `<button class="btn btn-p" data-act="mm-aplicar" ${!n || MM.aplicando ? 'disabled' : ''}>${MM.aplicando ? '<span class="spin"></span> Completando…' : `Completar ${n} ${n === 1 ? 'descripción' : 'descripciones'}`}</button>` : ''}
      <button class="btn btn-s" data-act="p-cerrar">${F.length ? 'Cancelar' : 'Cerrar'}</button></div></div></div>`;
}
on('mm-abrir', () => abrirMaeMasivo());
on('mm-on', (d, el) => { const f = MM.filas[+d.i]; if (f) { f.on = el.checked; P.repintar(); } });
on('mm-op', (d, el) => { const f = MM.filas[+d.i]; if (f) { f.sel = Math.max(0, Math.min(f.op.length - 1, +el.value || 0)); f.on = true; P.repintar(); } });
on('mm-todos', d => { MM.filas.forEach(f => { f.on = d.v === '1'; }); P.repintar(); });
on('mm-aplicar', async () => {
  const L = MM.filas.filter(f => f.on); if (!L.length || MM.aplicando) return;
  MM.aplicando = true; P.repintar(); let hechos = 0;
  try {
    for (let i = 0; i < L.length; i += 500) {
      const lote = L.slice(i, i + 500).map(f => { const m = f.op[f.sel]; return { id: f.id, descripcion: m.descripcion, marca: m.marca || '', mid: m.id }; });
      hechos += Number(await api.productosCompletar(lote)) || 0;
      lote.forEach(x => { const p = P.prods.find(y => y.id === x.id); if (p && !String(p.descripcion || '').trim()) { p.descripcion = x.descripcion.slice(0, 2000); if (!String(p.marca || '').trim() && x.marca) p.marca = x.marca.slice(0, 60); } });
    }
    toast(`📚 Completamos ${hechos} ${hechos === 1 ? 'descripción' : 'descripciones'}`); P.modal = null;
  } catch (e) { toast(e.message); }
  MM.aplicando = false; P.repintar();
});
