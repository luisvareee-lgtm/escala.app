// v2.49 · Administración del catálogo maestro: cargarlo desde un CSV y revisar lo que sugieren los comercios
// (lo que importaron con descripción y no estaba en el catálogo). Nada llega a otras tiendas sin tu aprobación.
import { api } from './api.js';
import { esc, on, toast, confirmar } from './util.js';
import { P } from './state.js';

const MA = { tot: null, sugs: null, cargando: false, err: '', csv: null, subiendo: false, n: 0, msg: '' };
async function cargar() {
  if (MA.cargando) return; MA.cargando = true;
  try { const [t, s] = await Promise.all([api.maestroTotales(), api.maestroSugerencias(60)]); MA.tot = t; MA.sugs = s; MA.err = ''; }
  catch (e) { MA.err = /maestro_|function|schema/i.test(e.message) ? 'Falta correr la migración 46 en Supabase.' : e.message; MA.sugs = MA.sugs || []; }
  MA.cargando = false; P.repintar();
}

// CSV con comillas, saltos de línea adentro de las celdas, coma o punto y coma
export function leerCsv(txt) {
  txt = String(txt || '').replace(/^﻿/, '');
  const sep = (txt.split('\n')[0].match(/;/g) || []).length > (txt.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const filas = []; let f = [], c = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (q) { if (ch === '"') { if (txt[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { f.push(c); c = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && txt[i + 1] === '\n') i++; f.push(c); filas.push(f); f = []; c = ''; }
    else c += ch;
  }
  if (c || f.length) { f.push(c); filas.push(f); }
  return filas.filter(r => r.some(x => String(x).trim()));
}
const COL = { nombre: /^(nombre(_canonico)?|producto|name|titulo)$/, marca: /^(marca|brand)$/, rubro: /^rubro$/, categoria: /^(categoria|category)$/, descripcion: /^(descripcion|description|detalle)$/, foto_url: /^(foto(_url)?|imagen(_url)?|image(_url)?)$/ };
export function aCatalogo(filas) {
  const h = (filas[0] || []).map(x => String(x).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')), idx = {};
  Object.entries(COL).forEach(([k, rx]) => { const i = h.findIndex(x => rx.test(x)); if (i >= 0) idx[k] = i; });
  if (idx.nombre == null) return { error: 'El CSV necesita una columna “nombre” (o “nombre_canonico”).', filas: [] };
  const out = []; let malas = 0;
  for (const r of filas.slice(1)) {
    const o = {}; Object.entries(idx).forEach(([k, i]) => { const v = String(r[i] == null ? '' : r[i]).trim(); if (v) o[k] = v; });
    if (!o.nombre || o.nombre.length < 2) { malas++; continue; }
    if (o.foto_url && !/^https:\/\//.test(o.foto_url)) delete o.foto_url;
    out.push(o);
  }
  return { filas: out, malas, columnas: Object.keys(idx) };
}

export function maestroAdminHtml() {
  if (!P.esAdmin) return '';
  if (!MA.tot && !MA.cargando && !MA.err) cargar();
  const t = MA.tot || {}, S = MA.sugs || [];
  return `<div class="cc adm" id="adm-maestro"><h3>📚 Catálogo maestro ${MA.tot ? `<small class="muted">${Number(t.catalogo).toLocaleString('es-AR')} productos · ${Number(t.con_foto || 0).toLocaleString('es-AR')} con foto</small>` : ''}</h3>
    <p class="hint">Completa el nombre, la marca, la descripción y la foto de lo que importan los comercios. Los precios nunca están acá.</p>
    ${MA.err ? `<div class="err-box">${esc(MA.err)}</div>` : ''}
    <div class="ma-csv"><label class="btn btn-s btn-sm" for="ma-file">📄 Cargar un CSV</label><input id="ma-file" type="file" accept=".csv,.txt,text/csv" hidden data-change="ma-csv">
      <small class="muted">Columnas: nombre, marca, rubro, categoria, descripcion y foto_url (https). Si el producto ya está, completa lo que le falta.</small></div>
    ${MA.csv ? (MA.csv.error ? `<div class="err-box">${esc(MA.csv.error)}</div>` : `<div class="ok-box ma-prev"><span><b>${MA.csv.filas.length.toLocaleString('es-AR')}</b> productos en ${esc(MA.csv.archivo)}${MA.csv.malas ? ` · ${MA.csv.malas} sin nombre (no van)` : ''} · columnas: ${esc(MA.csv.columnas.join(', '))}</span>
      ${MA.subiendo ? `<span><span class="spin"></span> Cargando ${MA.n.toLocaleString('es-AR')} de ${MA.csv.filas.length.toLocaleString('es-AR')}…</span>` : `<button type="button" class="btn btn-p btn-sm" data-act="ma-subir">Cargar al catálogo</button>`}</div>`) : ''}
    ${MA.msg ? `<p class="hint">${esc(MA.msg)}</p>` : ''}
    <h4 class="ma-h">💡 Sugerencias de los comercios ${t.pendientes ? `<span class="tag warn">${t.pendientes}</span>` : ''}</h4>
    ${MA.cargando && !MA.sugs ? '<p class="hint"><span class="spin"></span> Cargando…</p>' : S.length ? `<div class="ma-sugs">${S.map(s => `<div class="ma-sug" id="ma-s-${s.id}">
      <div class="ma-sug-t"><b>${esc(s.nombre)}</b><small class="muted">${[s.marca, s.categoria].filter(Boolean).map(esc).join(' · ') || 'sin marca ni categoría'} · ${s.origen === 'ia' ? '✨ escrita con IA' : 'del archivo del comercio'}${s.veces > 1 ? ` · la mandaron ${s.veces} tiendas` : ''}</small></div>
      ${s.descripcion ? `<details><summary>Descripción</summary><p class="ma-desc">${esc(s.descripcion)}</p></details>` : ''}
      <div class="ma-acc"><button type="button" class="btn btn-p btn-sm" data-act="ma-ok" data-id="${s.id}">✓ Aprobar</button><button type="button" class="btn btn-s btn-sm" data-act="ma-no" data-id="${s.id}">✕ Descartar</button></div></div>`).join('')}</div>`
      : '<p class="hint">No hay sugerencias pendientes.</p>'}
  </div>`;
}
on('ma-csv', async (d, el) => {
  const f = el.files && el.files[0]; el.value = ''; if (!f) return;
  if (f.size > 20e6) { MA.csv = { error: 'El archivo es muy grande (hasta 20 MB).' }; return P.repintar(); }
  const r = aCatalogo(leerCsv(await f.text())); MA.csv = { ...r, archivo: f.name }; MA.msg = ''; P.repintar();
});
on('ma-subir', async () => {
  const C = MA.csv; if (!C || !C.filas.length || MA.subiendo) return;
  MA.subiendo = true; MA.n = 0; P.repintar(); let ok = 0;
  try { for (let i = 0; i < C.filas.length; i += 500) { ok += Number(await api.maestroLote(C.filas.slice(i, i + 500))) || 0; MA.n = Math.min(C.filas.length, i + 500); P.repintar(); } MA.msg = `Listo: ${ok.toLocaleString('es-AR')} productos cargados o completados.`; MA.csv = null; toast('Catálogo actualizado'); }
  catch (e) { MA.msg = `Se cargaron ${ok.toLocaleString('es-AR')}. Error: ${e.message}`; }
  MA.subiendo = false; MA.tot = null; cargar();
});
const resolver = async (d, b, si) => {
  b.disabled = true;
  try { await api.maestroResolver(Number(d.id), si); MA.sugs = (MA.sugs || []).filter(s => String(s.id) !== String(d.id)); if (MA.tot) { MA.tot.pendientes = Math.max(0, MA.tot.pendientes - 1); if (si) MA.tot.catalogo++; } toast(si ? 'Sumado al catálogo' : 'Descartada'); }
  catch (e) { b.disabled = false; toast(e.message); }
  P.repintar();
};
on('ma-ok', (d, b) => resolver(d, b, true));
on('ma-no', (d, b) => { if (confirmar(b, '¿Descartar? Tocá de nuevo')) resolver(d, b, false); });
