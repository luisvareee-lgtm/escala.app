// Gráficos SVG sin librerías (tema claro/oscuro por variables CSS). Cada punto lleva data-tip para el tooltip.
import { esc } from './util.js';

const nice = m => {
  if (m <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(m)));
  const f = m / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
};
let gid = 0;

// Paleta semántica para visualización de datos (separada del cromo neutro del panel)
const TONO = {
  blue: 'var(--viz-blue, var(--c1))',
  indigo: 'var(--viz-indigo, var(--c5))',
  teal: 'var(--viz-teal, var(--c2))',
  pos: 'var(--viz-green, var(--green))',
  green: 'var(--viz-green, var(--green))',
  neg: 'var(--viz-rose, var(--red))',
  rose: 'var(--viz-rose, var(--red))',
  amber: 'var(--viz-amber, var(--amber))',
  slate: 'var(--viz-slate, var(--c6))'
};
const colorTono = t => !t ? TONO.blue : (TONO[t] || t);

// Reveal sincronizado con el viewport: las barras y curvas se animan justo cuando el usuario las ve
let vizObs = null, vizRaf = 0;
const sinMov = () => { try { return matchMedia('(prefers-reduced-motion:reduce)').matches; } catch (e) { return false; } };
function activarEl(el) {
  el.classList.remove('viz-pending');
  el.classList.add('viz-go');
}
export function observarGraficos() {
  const pend = document.querySelectorAll('.viz-pending');
  if (!pend.length) return;
  if (sinMov() || typeof IntersectionObserver === 'undefined') {
    pend.forEach(activarEl);
    return;
  }
  if (!vizObs) {
    vizObs = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        vizObs.unobserve(e.target);
        requestAnimationFrame(() => activarEl(e.target));
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -18px 0px' });
  }
  pend.forEach(el => {
    if (el.dataset.vizObs) return;
    el.dataset.vizObs = '1';
    vizObs.observe(el);
  });
}
function programarReveal() {
  if (vizRaf || typeof requestAnimationFrame === 'undefined') return;
  vizRaf = requestAnimationFrame(() => { vizRaf = 0; observarGraficos(); });
}

// Curva suave monótona (Catmull-Rom acotada para no generar rebotes falsos por debajo de 0 ni sobre el máximo)
function curva(coords, minY, maxY) {
  const n = coords.length;
  if (!n) return '';
  if (n === 1) return `M${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
  if (n === 2) return `M${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)} L${coords[1][0].toFixed(1)} ${coords[1][1].toFixed(1)}`;
  const clamp = y => Math.max(minY, Math.min(maxY, y));
  let d = `M${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)], p1 = coords[i], p2 = coords[i + 1], p3 = coords[Math.min(n - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = clamp(p1[1] + (p2[1] - p0[1]) / 6);
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = clamp(p2[1] - (p3[1] - p1[1]) / 6);
    d += ` C${c1x.toFixed(1)} ${c1y.toFixed(1)},${c2x.toFixed(1)} ${c2y.toFixed(1)},${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

export function linea(pts, o = {}) {   // pts: [{x:'12/10', v:123, tip:'...'}], o.ref?: {v, label}, o.color?: string
  programarReveal();
  const W = 520, H = o.h || 180, L = 8, R = 8, T = 14, B = 24, n = pts.length;
  const col = colorTono(o.color || o.tono || 'blue');
  const refV = o.ref && o.ref.v > 0 ? o.ref.v : 0;
  const max = nice(Math.max(...pts.map(p => p.v), refV, 1));
  const X = i => L + (n < 2 ? (W - L - R) / 2 : i * (W - L - R) / (n - 1));
  const Y = v => T + (H - T - B) * (1 - v / max);
  const coords = pts.map((p, i) => [X(i), Y(p.v)]);
  const path = curva(coords, T, H - B);
  const area = n ? `${path} L${X(n - 1).toFixed(1)} ${(H - B).toFixed(1)} L${X(0).toFixed(1)} ${(H - B).toFixed(1)} Z` : '';
  const id = 'cg' + (++gid);
  const grid = [0, 0.5, 1].map(f => {
    const y = Y(max * f).toFixed(1);
    return `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="var(--bd)" stroke-dasharray="3 3"/><text x="${L}" y="${(Number(y) - 3).toFixed(1)}">${esc((o.fmt || String)(Math.round(max * f)))}</text>`;
  }).join('');
  let refHtml = '';
  if (refV > 0 && refV <= max) {
    const ry = Y(refV).toFixed(1);
    refHtml = `<line class="ln-ref" x1="${L}" x2="${W - R}" y1="${ry}" y2="${ry}" stroke="var(--viz-amber, var(--amber))" stroke-width="1.2" stroke-dasharray="4 3"/><text class="ln-ref-t" x="${W - R}" y="${(Number(ry) - 3).toFixed(1)}" text-anchor="end">${esc(o.ref.label || 'Referencia')}</text>`;
  }
  const paso = Math.max(1, Math.ceil(n / 6));
  const lab = pts.map((p, i) => i % paso === 0 || (i === n - 1 && (n - 1) % paso >= paso / 2) ? `<text x="${X(i).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${esc(p.x)}</text>` : '').join('');
  const rDot = n > 45 ? 2.4 : 3.5;
  const dots = pts.map((p, i) => {
    const cx = X(i).toFixed(1), cy = Y(p.v).toFixed(1);
    return `<g class="pt-g"><line class="pt-guide" x1="${cx}" x2="${cx}" y1="${T}" y2="${H - B}"/><circle class="pt-halo" cx="${cx}" cy="${cy}" r="8" fill="var(--ln-c)"/><circle class="pt-hit" cx="${cx}" cy="${cy}" r="11" fill="transparent" data-tip="${esc(p.tip)}"/><circle class="pt" tabindex="0" cx="${cx}" cy="${cy}" r="${rDot}" fill="var(--bg2)" stroke="var(--ln-c)" stroke-width="2" data-tip="${esc(p.tip)}"/></g>`;
  }).join('');
  return `<svg class="chart ln viz-pending" style="--ln-c:${col}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label || 'Gráfico de línea')}"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${col}" stop-opacity=".20"/><stop offset="100%" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>${grid}${refHtml}<path class="ln-area" d="${area}" fill="url(#${id})"/><path class="ln-line" d="${path}" pathLength="1" fill="none" stroke="var(--ln-c)" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"/>${dots}${lab}</svg>`;
}

export function barras(items, fmt, opt) {  // items: [{label, v, tip, sub?, color?}], opt?: 'blue'|'indigo'|'teal'|'pos'|'neg'|{tono}
  programarReveal();
  const max = Math.max(...items.map(i => i.v), 1);
  const defCol = colorTono(typeof opt === 'string' ? opt : opt && (opt.tono || opt.color));
  return items.length
    ? `<div class="hbar-list viz-pending" style="--bar-c:${defCol}">${items.map((i, idx) => {
      const cero = !(Number(i.v) > 0);
      const w = cero ? 0 : Math.max(3, Math.round(i.v / max * 100));
      const rowCol = i.color ? `--bar-c:${colorTono(i.color)};` : '';
      return `<div class="hbar${cero ? ' hbar-zero' : ''}" style="${rowCol}--i:${idx}" data-tip="${esc(i.tip || i.label)}"><span class="n" title="${esc(i.label)}">${esc(i.label)}</span><span class="tr"><i style="--w:${w}%;width:${w}%"></i></span><span class="hbar-v"><b>${esc(fmt(i.v))}</b>${i.sub ? `<small class="sub">${esc(i.sub)}</small>` : ''}</span></div>`;
    }).join('')}</div>`
    : '<p class="muted">Sin datos en este período.</p>';
}

export function dona(items, fmt, sel, clic = true) {  // items: [{label, v}]
  const tot = items.reduce((a, i) => a + i.v, 0); if (!tot) return '<p class="muted">Sin datos en este período.</p>';
  const R = 54, r = 36, cx = 70, cy = 70; let a0 = -Math.PI / 2;
  const seg = items.map((it, i) => {
    const a1 = a0 + it.v / tot * Math.PI * 2, big = a1 - a0 > Math.PI ? 1 : 0;
    const f = a => [cx + R * Math.cos(a), cy + R * Math.sin(a)], g = a => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    const full = it.v === tot, p1 = f(a0), p2 = f(full ? a0 + 3.14 : a1), p3 = g(full ? a0 + 3.14 : a1), p4 = g(a0);
    const d = full ? `M${cx - R} ${cy}a${R} ${R} 0 1 0 ${2 * R} 0a${R} ${R} 0 1 0 ${-2 * R} 0M${cx - r} ${cy}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0` : `M${p1} A${R} ${R} 0 ${big} 1 ${p2} L${p3} A${r} ${r} 0 ${big} 0 ${p4} Z`;
    a0 = a1;
    return `<path class="seg-d" tabindex="0" d="${d}" fill="var(--c${i % 6 + 1})" fill-rule="evenodd" opacity="${sel && sel !== it.label ? .32 : 1}"${clic ? ` data-act="d-cat" data-c="${esc(it.label)}"` : ''} data-tip="${esc(it.label + ': ' + fmt(it.v) + ' (' + Math.round(it.v / tot * 100) + '%)')}"/>`;
  }).join('');
  const tx = fmt(tot), fs = tx.length > 10 ? 8.5 : tx.length > 8 ? 10 : 11;   // el total entra siempre en el centro
  return `<div class="dona-wrap"><svg class="chart dona-svg" viewBox="0 0 140 140" role="img" aria-label="Gráfico de torta: total ${esc(tx)}">${seg}<text x="70" y="67" text-anchor="middle" style="font-size:7.5px;fill:var(--t3)">Total</text><text x="70" y="80" text-anchor="middle" style="font-size:${fs}px;font-weight:700;fill:var(--t1)">${esc(tx)}</text></svg>
  <div class="leg v">${items.map((it, i) => `<span${clic ? ` data-act="d-cat" data-c="${esc(it.label)}" role="button" tabindex="0"` : ''} style="opacity:${sel && sel !== it.label ? .45 : 1}"><i style="background:var(--c${i % 6 + 1})"></i>${esc(it.label)}<strong class="lv"><b>${esc(fmt(it.v))}</b><em>${Math.round(it.v / tot * 100)}%</em></strong></span>`).join('')}</div></div>`;
}

// Cascada visual (Waterfall) para el Estado de resultado: muestra cómo se achica el 100% de las ventas hasta la ganancia neta
export function cascada(pasos, fmt) {  // pasos: [{label, v, tipo:'base'|'menos'|'sub'|'tot', pct?, tip?}]
  programarReveal();
  if (!pasos || !pasos.length) return '';
  const max = Math.max(...pasos.map(p => Math.abs(p.v)), 1);
  let acum = 0;
  return `<div class="wf viz-pending">${pasos.map((p, idx) => {
    const val = Number(p.v) || 0;
    let left = 0, width = 0, cls = p.tipo || 'base';
    if (p.tipo === 'base' || p.tipo === 'sub' || p.tipo === 'tot') {
      acum = val;
      left = 0;
      width = Math.min(100, Math.abs(val) / max * 100);
      if (val < 0) cls += ' neg';
    } else if (p.tipo === 'menos') {
      const prev = Math.max(0, acum);
      const next = Math.max(0, acum - Math.abs(val));
      left = Math.min(100, next / max * 100);
      width = Math.min(100 - left, Math.max(0, (prev - next) / max * 100));
      if (width < 1.5 && Math.abs(val) > 0) { width = Math.min(100, Math.abs(val) / max * 100); left = Math.max(0, left - width); }
      acum -= Math.abs(val);
    }
    const wCss = Math.max(val === 0 ? 0 : 1.5, Math.round(width * 10) / 10);
    const lCss = Math.max(0, Math.min(98.5, Math.round(left * 10) / 10));
    const txtV = p.tipo === 'menos' ? '−' + fmt(Math.abs(val)) : (val < 0 ? '−' + fmt(-val) : fmt(val));
    const pctTxt = p.pct != null ? p.pct + '%' : '';
    return `<div class="wf-row wf-${cls}" style="--i:${idx}"${p.tip ? ` data-tip="${esc(p.tip)}"` : ''}>
      <span class="wf-l">${esc(p.label)}</span>
      <span class="wf-tr"><i style="left:${lCss}%;--w:${wCss}%;width:${wCss}%"></i></span>
      <span class="wf-v"><b>${esc(txtV)}</b>${pctTxt ? `<small>${esc(pctTxt)}</small>` : ''}</span>
    </div>`;
  }).join('')}</div>`;
}

// Count-up sobrio para cifras KPI (respeta prefers-reduced-motion y evita re-animar con la misma clave)
let ultKey = '';
const formCifra = (v, tipo) => {
  if (tipo === 'pct') return Math.round(v) + '%';
  if (tipo === 'dec1') return (Math.round(v * 10) / 10).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (tipo === 'int') return Math.round(v).toLocaleString('es-AR');
  const s = v < 0 ? '−' : '';
  return s + '$' + Math.round(Math.abs(v)).toLocaleString('es-AR');
};
export function animarCifras(key, scope) {
  programarReveal();
  if (key && key === ultKey) return;
  ultKey = key || '';
  if (sinMov()) return;
  requestAnimationFrame(() => {
    const root = typeof scope === 'string' ? document.querySelector(scope) : (scope || document);
    if (!root) return;
    const els = [...root.querySelectorAll('[data-num]')];
    if (!els.length) return;
    const t0 = performance.now(), dur = 360;
    const items = els.map(el => ({ el, to: Number(el.dataset.num), tipo: el.dataset.fmt || 'ars', fin: el.textContent })).filter(x => isFinite(x.to) && x.to !== 0);
    if (!items.length) return;
    const paso = now => {
      const p = Math.min(1, (now - t0) / dur), ease = 1 - Math.pow(1 - p, 3);
      for (const x of items) {
        if (!x.el.isConnected) continue;
        x.el.textContent = p < 1 ? formCifra(x.to * ease, x.tipo) : x.fin;
      }
      if (p < 1) requestAnimationFrame(paso);
    };
    requestAnimationFrame(paso);
  });
}
