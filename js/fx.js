// v2.42.1 · Movimiento de la tienda: arrastre con el mouse (siempre) y efectos con impacto (solo con "efectos" prendidos
// y si la persona no pidió "reducir movimiento"): carruseles con profundidad, entrada escalonada e inclinación 3D.
const mm = q => { try { return matchMedia(q).matches; } catch (e) { return false; } };
const conFx = () => { const a = document.querySelector('#app'); return !!a && a.classList.contains('fx') && !mm('(prefers-reduced-motion: reduce)'); };

/* ---------- 1) Arrastrar con el mouse todo lo que se desliza de costado ---------- */
let arr = null, sinClick = false;
const deslizable = el => {
  for (let e = el; e && e.id !== 'app' && e !== document.body; e = e.parentElement) {
    const o = getComputedStyle(e).overflowX;
    if ((o === 'auto' || o === 'scroll') && e.scrollWidth > e.clientWidth + 2) return e;
  }
  return null;
};
document.addEventListener('pointerdown', e => {
  if (e.pointerType !== 'mouse' || e.button !== 0 || !e.target.closest || !e.target.closest('#app')) return;
  if (e.target.closest('input, select, textarea, .modal')) return;
  const sc = deslizable(e.target); if (!sc) return;
  arr = { sc, x: e.clientX, l: sc.scrollLeft, mov: false, id: e.pointerId, v: 0, t: performance.now(), ux: e.clientX };
});
document.addEventListener('pointermove', e => {
  if (!arr || e.pointerId !== arr.id) return;
  const dx = e.clientX - arr.x;
  if (!arr.mov) {
    if (Math.abs(dx) < 6) return;
    arr.mov = true; arr.sc.classList.add('arrastrando'); arr.sc.style.scrollSnapType = 'none'; arr.sc.style.scrollBehavior = 'auto';
  }
  const ahora = performance.now(); arr.v = (e.clientX - arr.ux) / Math.max(1, ahora - arr.t); arr.t = ahora; arr.ux = e.clientX;
  arr.sc.scrollLeft = arr.l - dx;
});
const soltar = () => {
  if (!arr) return; const { sc, mov, v } = arr; arr = null;
  if (!mov) return;
  sinClick = true; setTimeout(() => { sinClick = false; }, 60);
  sc.classList.remove('arrastrando'); sc.style.scrollBehavior = '';
  // sigue un poco por inercia y después se acomoda en la tarjeta más cercana
  const destino = sc.scrollLeft - v * 220, r = sc.getBoundingClientRect(), pad = parseFloat(getComputedStyle(sc).paddingLeft) || 0;
  let mejor = null;
  [...sc.children].forEach(c => { const x = sc.scrollLeft + c.getBoundingClientRect().left - r.left - pad; if (mejor === null || Math.abs(x - destino) < Math.abs(mejor - destino)) mejor = x; });
  sc.style.scrollSnapType = '';
  sc.scrollTo({ left: mejor === null ? destino : mejor, behavior: mm('(prefers-reduced-motion: reduce)') ? 'auto' : 'smooth' });
};
document.addEventListener('pointerup', soltar); document.addEventListener('pointercancel', soltar);
document.addEventListener('click', e => { if (sinClick) { sinClick = false; e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener('dragstart', e => { if (e.target.closest && e.target.closest('#app') && e.target.tagName === 'IMG') e.preventDefault(); });

/* ---------- 2) Carruseles con profundidad: las tarjetas de los costados se achican y se apagan ---------- */
function profundidad(tr) {
  if (tr._fx) return; tr._fx = true;
  let pend = false;
  const upd = () => {
    pend = false; if (!tr.isConnected) return;
    const T = tr.getBoundingClientRect(); if (!T.width) return;
    if (tr.scrollWidth <= tr.clientWidth + 4) { [...tr.children].forEach(c => ['--vs', '--vo', '--px'].forEach(k => c.style.removeProperty(k))); return; }   // si entra todo, nada
    const cx = T.left + T.width / 2, mitad = T.width / 2;
    [...tr.children].forEach(c => {
      const r = c.getBoundingClientRect(), rel = (r.left + r.width / 2 - cx) / mitad, borde = Math.min(1, Math.max(0, (Math.abs(rel) - 0.7) / 0.4));
      c.style.setProperty('--vs', (1 - 0.08 * borde).toFixed(3)); c.style.setProperty('--vo', (1 - 0.5 * borde).toFixed(3)); c.style.setProperty('--px', (-rel * 9).toFixed(1) + 'px');
    });
  };
  const pedir = () => { if (!pend) { pend = true; requestAnimationFrame(upd); } };
  tr.addEventListener('scroll', pedir, { passive: true }); addEventListener('resize', pedir, { passive: true }); upd();
}

/* ---------- 3) Entrada escalonada (una sola vez por sección) ---------- */
let io = null;
function entrada(sec) {
  if (sec._in) return; sec._in = true;
  [...sec.querySelectorAll('.vt-card, .cb-ban')].forEach((c, i) => c.style.setProperty('--k', i));
  if (typeof IntersectionObserver === 'undefined') return;
  if (!io) io = new IntersectionObserver(es => es.forEach(en => {
    if (!en.isIntersecting) return; const s = en.target; io.unobserve(s);
    s.classList.remove('fx-pre'); s.classList.add('fx-in');
    setTimeout(() => { s.classList.remove('fx-in'); s.classList.add('fx-ok'); }, 1700);   // después no se repite (al filtrar, por ejemplo)
  }), { rootMargin: '0px 0px -12% 0px', threshold: 0.15 });
  sec.classList.add('fx-pre'); io.observe(sec);
}

/* ---------- 4) Inclinación 3D al pasar el mouse ---------- */
let incl = null;
document.addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse' || arr) return;
  const c = e.target.closest && e.target.closest('#app.fx .cb-ban, #app.fx .vt-card');
  if (incl && incl !== c) { incl.style.removeProperty('--rx'); incl.style.removeProperty('--ry'); incl = null; }
  if (!c || !conFx()) return;
  const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
  c.style.setProperty('--rx', (-y * 7).toFixed(2) + 'deg'); c.style.setProperty('--ry', (x * 9).toFixed(2) + 'deg'); incl = c;
}, { passive: true });

export function fxTienda() {
  const app = document.querySelector('#app'); if (!app || !conFx()) return;
  app.querySelectorAll('.vt-track, .cb-track').forEach(profundidad);
  app.querySelectorAll('section.vt, #cats.cbw').forEach(entrada);
}
