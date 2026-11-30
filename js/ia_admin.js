// v2.50 · Administración del gasto de IA: cuánto se gastó hoy y en 30 días (por herramienta, por motor de video y las
// tiendas que más usan), el interruptor de gasto por día y los cupos de cada plan (se guardan en la base).
import { api } from './api.js';
import { esc, on, toast } from './util.js';
import { P } from './state.js';

const IA = { d: null, cargando: false, err: '', guardando: false };
const usd = n => 'US$ ' + (Number(n) || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NOMBRES = { video: '🎬 Videos', foto: '🖼️ Fotos', lista: '📄 Listas leídas', ayuda: '💬 Ayuda', ficha: '📝 Fichas' };
const MOTOR = { 'veo-lite': 'Veo Lite (Google Cloud)', 'veo-fast': 'Veo Fast (respaldo)', omni: 'Gemini Omni (respaldo)' };
async function cargar() {
  if (IA.cargando) return; IA.cargando = true;
  try { IA.d = await api.adminIA(); IA.err = ''; }
  catch (e) { IA.err = /admin_ia|function|schema/i.test(e.message) ? 'Falta correr la migración 47 en Supabase.' : e.message; }
  IA.cargando = false; P.repintar();
}
const total = o => Object.values(o || {}).reduce((s, x) => s + (Number(x.usd) || 0), 0);
const lineas = o => Object.entries(o || {}).map(([k, x]) => `${NOMBRES[k] || esc(k)} ${x.n}`).join(' · ') || 'sin usos';

export function iaAdminHtml() {
  if (!P.esAdmin) return '';
  if (!IA.d && !IA.cargando && !IA.err) cargar();
  const d = IA.d; if (!d) return `<div class="cc adm" id="adm-ia"><h3>🤖 Gasto de IA</h3>${IA.err ? `<div class="err-box">${esc(IA.err)}</div>` : '<p class="hint"><span class="spin"></span> Cargando…</p>'}</div>`;
  const C = d.cupos || {}, hoyVF = ['video', 'foto'].reduce((s, k) => s + (Number(((d.hoy || {})[k] || {}).usd) || 0), 0), lim = Number(C.gasto_dia_usd) || 40;
  const pct = Math.min(100, Math.round(hoyVF / lim * 100)), resp = Object.keys(d.motores || {}).filter(k => k !== 'veo-lite' && d.motores[k] > 0);
  const celda = (k, s) => `<td><input class="fi fi-s" type="number" min="0" max="1000" step="1" inputmode="numeric" value="${esc((C[k] || {})[s] ?? '')}" data-k="${k}" data-s="${s}" aria-label="${esc((NOMBRES[k] || k) + ' ' + s)}"></td>`;
  return `<div class="cc adm" id="adm-ia"><h3>🤖 Gasto de IA</h3>
    ${IA.err ? `<div class="err-box">${esc(IA.err)}</div>` : ''}
    <div class="ia-res">
      <div><span class="flabel">Hoy</span><b>${usd(total(d.hoy))}</b><small class="muted">${lineas(d.hoy)}</small></div>
      <div><span class="flabel">Últimos 30 días</span><b>${usd(total(d.mes))}</b><small class="muted">${lineas(d.mes)}</small></div>
    </div>
    <div class="fg"><span class="flabel">Videos y fotos de hoy contra el máximo por día</span>
      <div class="ia-barra${pct >= 80 ? ' alta' : ''}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
      <small class="muted">${usd(hoyVF)} de ${usd(lim)}. Si se llega, los videos y fotos con IA esperan a mañana (el resto sigue andando).</small></div>
    <p class="hint">🎬 Videos de 30 días: ${Object.entries(d.motores || {}).map(([k, n]) => `${esc(MOTOR[k] || k)} ${n}`).join(' · ') || 'ninguno todavía'}${d.errores ? ` · ${d.errores} no se pudieron hacer (el cupo volvió)` : ''}</p>
    ${resp.length ? `<div class="warn-box">⚠️ Se usaron motores de respaldo, más caros (${resp.map(k => esc(MOTOR[k] || k)).join(', ')}). Revisá que Veo Lite siga activo en Google Cloud.</div>` : ''}
    ${(d.top || []).length ? `<details><summary>Tiendas que más gastaron (30 días)</summary><ol class="ia-top">${d.top.map(x => `<li>${esc(x.tienda)} <small class="muted">/${esc(x.slug)}</small> · ${usd(x.usd)}</li>`).join('')}</ol></details>` : ''}
    <details class="ia-cupos"><summary>⚙️ Cupos de cada plan y máximo por día</summary>
      <div class="tw"><table class="ia-tabla"><thead><tr><th></th><th>Prueba</th><th>Pro / día</th><th>Pro / mes</th><th>Eskala IA / día</th><th>Eskala IA / mes</th></tr></thead>
      <tbody>${['video', 'foto', 'lista'].map(k => `<tr><th>${NOMBRES[k]}</th>${['prueba', 'pro_dia', 'pro_mes', 'ia_dia', 'ia_mes'].map(s => celda(k, s)).join('')}</tr>`).join('')}</tbody></table></div>
      <div class="fg"><span class="flabel">Uso justo de ayuda y fichas (US$ por mes)</span><div class="ia-uj">${[['gratis', 'Gratis'], ['prueba', 'Prueba'], ['pro', 'Pro'], ['ia', 'Eskala IA']].map(([s, n]) => `<label>${n}<input class="fi fi-s" type="number" min="0" max="100" step="0.1" value="${esc((C.texto_usd || {})[s] ?? '')}" data-k="texto_usd" data-s="${s}"></label>`).join('')}</div></div>
      <div class="fg"><label class="flabel" for="ia-dia">Gasto máximo por día en videos y fotos (US$)</label><input class="fi fi-s" id="ia-dia" type="number" min="1" max="5000" step="1" value="${esc(lim)}" data-k="gasto_dia_usd"></div>
      <p class="hint">Si cambiás los cupos de un plan pago, cambiá también el texto de los planes y avisá a tus clientes con 30 días.</p>
      <button type="button" class="btn btn-p btn-sm" data-act="ia-guardar" ${IA.guardando ? 'disabled' : ''}>${IA.guardando ? '<span class="spin"></span> Guardando…' : 'Guardar cupos'}</button>
    </details>
  </div>`;
}
on('ia-guardar', async () => {
  const p = {}; document.querySelectorAll('#adm-ia [data-k]').forEach(el => {
    const v = String(el.value).trim(); if (v === '') return; const k = el.dataset.k, s = el.dataset.s;
    if (!s) p[k] = Number(v); else (p[k] = p[k] || {})[s] = Number(v);
  });
  IA.guardando = true; P.repintar();
  try { const c = await api.adminIAGuardar(p); if (IA.d) IA.d.cupos = c; toast('Cupos guardados'); }
  catch (e) { toast(e.message); }
  IA.guardando = false; P.repintar();
});
