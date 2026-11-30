// v2.38 · Los 5 estilos principales del Estudio Creativo, con acabado de agencia: luz de estudio, grano sutil,
// doble sombra (ambiente + contacto), pastillas de vidrio, títulos que se ajustan solos en 2 renglones y un pie
// de marca grande que se lee en un Estado de WhatsApp. Con foto IA, la escena va a sangre completa con viñeta.
// Se dibuja con el kit K de flyer.js (K.txt registra todo el texto que sale en la imagen).
// v2.46: Editorial, Lujo Oscuro y Catálogo Limpio suman la ficha (notas del perfume o 3 beneficios con íconos) si hay qué decir.
import { dibujarFicha, ALTO_FICHA, icono } from './ficha_flyer.js';

export const TIPOS = {
  serif: '"Fraunces", Georgia, "Times New Roman", serif',
  cond: '"Barlow Condensed", "Arial Narrow", "Roboto Condensed", Impact, sans-serif',
  sans: '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
};
// tipografía de títulos según la estética
export const tipoDeLook = look => ['beauty', 'moda', 'lujo'].includes(look) ? 'serif' : ['urbano', 'industrial', 'tech'].includes(look) ? 'cond' : 'sans';
export const FUENTES_CANVAS = ['700 40px "Fraunces"', '600 40px "Fraunces"', '800 40px "Barlow Condensed"', '700 40px "Barlow Condensed"', '800 40px "Plus Jakarta Sans"', '700 40px "Plus Jakarta Sans"'];

/* ---------- kit de acabado ---------- */
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const rgba = (h, a) => { const [r, g, b] = rgb(h); return `rgba(${r},${g},${b},${a})`; };
function radial(ctx, x, y, r0, r1, stops) { const g = ctx.createRadialGradient(x, y, r0, x, y, r1); stops.forEach(([p, c]) => g.addColorStop(p, c)); return g; }
function lineal(ctx, x0, y0, x1, y1, stops) { const g = ctx.createLinearGradient(x0, y0, x1, y1); stops.forEach(([p, c]) => g.addColorStop(p, c)); return g; }
let GRANO = null;
function grano(ctx, W, H, a = 0.05) {
  try {
    if (!GRANO) { const c = document.createElement('canvas'); c.width = c.height = 180; const x = c.getContext('2d'), d = x.createImageData(180, 180);
      let s = 1234567; for (let i = 0; i < d.data.length; i += 4) { s = (s * 1103515245 + 12345) >>> 0; const v = s >>> 24; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
      x.putImageData(d, 0, 0); GRANO = c; }
    ctx.save(); ctx.globalAlpha = a; ctx.globalCompositeOperation = 'overlay'; ctx.fillStyle = ctx.createPattern(GRANO, 'repeat'); ctx.fillRect(0, 0, W, H); ctx.restore();
  } catch (e) { /* sin grano: no pasa nada */ }
}
function cubrir(ctx, im, x, y, w, h, zoom = 1, fx = 0.5, fy = 0.5) {
  const s = Math.max(w / im.naturalWidth, h / im.naturalHeight) * zoom, dw = im.naturalWidth * s, dh = im.naturalHeight * s;
  ctx.drawImage(im, x + (w - dw) * fx, y + (h - dh) * fy, dw, dh);
}
const blancos = new WeakMap();
function fondoBlanco(im) {
  if (!im) return false; if (blancos.has(im)) return blancos.get(im); let r = false;
  try { const c = document.createElement('canvas'); c.width = c.height = 24; const x = c.getContext('2d'); x.drawImage(im, 0, 0, 24, 24); const d = x.getImageData(0, 0, 24, 24).data; let n = 0, ok = 0;
    for (let i = 0; i < 24; i++) for (const [px, py] of [[i, 0], [i, 23], [0, i], [23, i]]) { const k = (py * 24 + px) * 4; n++; if (Math.min(d[k], d[k + 1], d[k + 2]) > 232 && Math.max(d[k], d[k + 1], d[k + 2]) - Math.min(d[k], d[k + 1], d[k + 2]) < 16) ok++; }
    r = ok / n > 0.85; } catch (e) { r = false; }
  blancos.set(im, r); return r;
}
// sombra de contacto (elipse) + sombra de ambiente
function sombraContacto(ctx, cx, y, w, a = 0.32) {
  ctx.save(); ctx.translate(cx, y); ctx.scale(1, 0.16); ctx.fillStyle = radial(ctx, 0, 0, 4, w / 2, [[0, `rgba(0,0,0,${a})`], [0.55, `rgba(0,0,0,${a * 0.35})`], [1, 'rgba(0,0,0,0)']]);
  ctx.beginPath(); ctx.arc(0, 0, w / 2, 0, Math.PI * 2); ctx.fill(); ctx.restore();
}
// el producto: con fondo blanco se funde en la escena; si no, va en una tarjeta redondeada con doble sombra
export function productoAg(ctx, K, im, it, x, y, w, h, o = {}) {
  if (!im) { ctx.save(); ctx.font = K.fuente(Math.round(Math.min(w, h) * 0.45), 400); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(it.emoji || '📦', x + w / 2, y + h / 2); ctx.restore(); return { x, y, w, h }; }
  const s = Math.min(w / im.naturalWidth, h / im.naturalHeight), dw = im.naturalWidth * s, dh = im.naturalHeight * s, cx = x + (w - dw) / 2, cy = y + (h - dh) / 2;
  sombraContacto(ctx, x + w / 2, cy + dh + 6, dw * 1.05, o.oscuro ? 0.6 : 0.3);
  if (fondoBlanco(im) && !o.oscuro) { ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.drawImage(im, cx, cy, dw, dh); ctx.restore(); }
  else {
    const r = Math.min(dw, dh) * 0.06;
    ctx.save(); ctx.shadowColor = o.oscuro ? 'rgba(0,0,0,.65)' : 'rgba(20,20,30,.28)'; ctx.shadowBlur = 90; ctx.shadowOffsetY = 44; K.rr(ctx, cx, cy, dw, dh, r); ctx.fillStyle = '#fff'; ctx.fill(); ctx.restore();
    ctx.save(); K.rr(ctx, cx, cy, dw, dh, r); ctx.clip(); ctx.drawImage(im, cx, cy, dw, dh); ctx.restore();
  }
  return { x: cx, y: cy, w: dw, h: dh };
}
// pastilla de vidrio (texto corto: etiqueta, descuento)
export function vidrio(ctx, K, s, x, y, o = {}) {
  if (!s) return 0; const px = o.px || 34, fam = o.fam || TIPOS.sans; ctx.font = K.fuente(px, 800, fam);
  const w = ctx.measureText(s).width + px * 1.4, h = px * 1.9, x0 = o.al === 'center' ? x - w / 2 : o.al === 'right' ? x - w : x;
  ctx.save(); K.rr(ctx, x0, y, w, h, h / 2); ctx.fillStyle = o.bg || 'rgba(255,255,255,.16)'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = o.bd || 'rgba(255,255,255,.42)'; ctx.stroke(); ctx.restore();
  K.txt(ctx, s, x0 + w / 2, y + h * 0.65, { px, peso: 800, color: o.fg || '#fff', al: 'center', fam }); return h;
}
// título en hasta 2 renglones equilibrados, achicando la letra hasta que entre (sin cortes "MIEL Y LECH…")
export function titulo(ctx, K, s, x, y, o) {
  const orig = String(s || '').replace(/\s+/g, ' ').trim(); s = o.mayus ? orig.toUpperCase() : orig; const fam = o.fam || TIPOS.sans, peso = o.peso || 800, max = o.max, n = o.n || 2, lh = o.lh || 1.08;
  const pal = s.split(' '); let px = o.px || 90, L = [s];
  for (; px >= (o.min || 36); px -= 2) {
    ctx.font = K.fuente(px, peso, fam);
    if (ctx.measureText(s).width <= max) { L = [s]; break; }
    if (n >= 2 && pal.length > 1) {   // el mejor corte: el que deja los dos renglones más parejos
      let mejor = null;
      for (let i = 1; i < pal.length; i++) { const a = pal.slice(0, i).join(' '), b = pal.slice(i).join(' '), wa = ctx.measureText(a).width, wb = ctx.measureText(b).width;
        if (wa <= max && wb <= max && (!mejor || Math.max(wa, wb) < mejor.m)) mejor = { a, b, m: Math.max(wa, wb) }; }
      if (mejor) { L = [mejor.a, mejor.b]; break; }
    }
  }
  // nombres muy largos: antes que cortar con "…", un tercer renglón con la letra mínima
  if (px < (o.min || 36)) { px = o.min || 36; ctx.font = K.fuente(px, peso, fam); L = K.renglones(ctx, s, px, peso, max, n + 1, fam); }
  const alto = px * lh;
  L.forEach((l, i) => K.txt(ctx, l, x, y + i * alto, { px, peso, color: o.color, al: o.al || 'left', fam, mudo: true }));
  K.F.textos.push(orig); return { px, renglones: L.length, alto: L.length * alto };
}
// precio: o la tabla de precios por cantidad en tarjeta, o el precio grande con el de antes tachado
export function precioAg(ctx, K, it, x, y, P, o = {}) {
  const e = it.escalas, al = o.al || 'left', w = o.w || 900;
  if (K.F.precios === 'escalas' && K.hayEsc(e)) {
    const qs = K.escMuestra(e), k = qs.length, tq = qs[k - 1], g = 14, cw = (w - g * (k - 1)) / k, h = o.hEsc || 168, x0 = al === 'center' ? x - w / 2 : x;
    qs.forEach((q, i) => {
      const cx = x0 + i * (cw + g), mejor = q === tq;
      ctx.save(); K.rr(ctx, cx, y, cw, h, 26); ctx.fillStyle = mejor ? P.ac : P.tarjeta; ctx.fill(); if (!mejor) { ctx.lineWidth = 1.5; ctx.strokeStyle = P.borde; ctx.stroke(); } ctx.restore();
      K.txt(ctx, 'x' + q + (q === tq ? '+' : ''), cx + cw / 2, y + h * 0.36, { px: Math.round(h * 0.2), peso: 700, color: mejor ? P.onAc : P.sub, al: 'center', fam: TIPOS.sans });
      K.txt(ctx, K.fmt(e[q]), cx + cw / 2, y + h * 0.76, { px: Math.round(h * 0.27), peso: 800, color: mejor ? P.onAc : P.fg, al: 'center', fam: TIPOS.sans, max: cw - 16 });
    });
    return h;
  }
  const pr = K.precioDe(it), an = K.antesDe(it), px = o.px || 132; let yy = y + px * 0.86;
  if (an) {
    const w0 = K.txt(ctx, 'Antes ' + an, x, y + px * 0.3, { px: Math.round(px * 0.3), peso: 600, color: P.sub, al, fam: TIPOS.sans });
    ctx.save(); ctx.fillStyle = P.sub; ctx.fillRect(al === 'center' ? x - w0 / 2 - 4 : x - 4, y + px * 0.2, w0 + 8, 3); ctx.restore(); yy += px * 0.38;
  }
  if (pr.pre) { K.txt(ctx, pr.pre, x, yy - px * 0.92, { px: Math.round(px * 0.26), peso: 700, color: P.sub, al, fam: TIPOS.sans }); }
  K.txt(ctx, pr.p, x, yy, { px, peso: 800, color: P.precio || P.fg, al, fam: TIPOS.sans, max: w });
  if (pr.nota) K.txt(ctx, pr.nota, x, yy + px * 0.4, { px: Math.round(px * 0.24), peso: 600, color: P.sub, al, fam: TIPOS.sans });
  return yy - y + (pr.nota ? px * 0.45 : 10);
}
// pie de marca (un 40 % más grande que el de antes): logo redondo + nombre + enlace corto + WhatsApp
export function pieAg(ctx, K, S, P, y) {
  const F = K.F, M = 84, W = S.W;
  ctx.save(); ctx.fillStyle = P.linea || 'rgba(127,127,127,.25)'; ctx.fillRect(M, y, W - M * 2, 2); ctx.restore();
  if (F.modo === 'comercio' && F.marca) {
    const m = F.marca, L = 156, ly = y + 34; let x = M;
    if (S.logo) { ctx.save(); ctx.beginPath(); ctx.arc(x + L / 2, ly + L / 2, L / 2, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.clip(); const s = Math.min(L / S.logo.naturalWidth, L / S.logo.naturalHeight) * 0.86; ctx.drawImage(S.logo, x + (L - S.logo.naturalWidth * s) / 2, ly + (L - S.logo.naturalHeight * s) / 2, S.logo.naturalWidth * s, S.logo.naturalHeight * s); ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.arc(x + L / 2, ly + L / 2, L / 2, 0, Math.PI * 2); ctx.lineWidth = 2; ctx.strokeStyle = P.linea || 'rgba(127,127,127,.3)'; ctx.stroke(); ctx.restore(); x += L + 34; }
    K.txt(ctx, m.nombre, x, y + 96, { px: 60, peso: 800, color: P.fg, max: W - M - x, fam: S.fam.t });
    if (m.url) K.txt(ctx, String(m.url).replace(/^https?:\/\//, '').replace(/\/$/, ''), x, y + 150, { px: 40, peso: 700, color: P.sub, max: W - M - x, fam: TIPOS.sans });
    if (m.wsp) K.txt(ctx, 'WhatsApp ' + m.wsp, x, y + 200, { px: 40, peso: 700, color: P.sub, max: W - M - x, fam: TIPOS.sans });
  } else if (F.modo === 'demo') {
    K.txt(ctx, 'Tu marca, tu enlace y tu WhatsApp van acá', W / 2, y + 130, { px: 48, peso: 700, color: P.sub, al: 'center', max: W - M * 2, fam: TIPOS.sans });
  } else {
    const n = F.pie.nombre.trim(), w = F.pie.wsp.trim();
    if (n) K.txt(ctx, n, W / 2, y + (w ? 104 : 140), { px: 70, peso: 800, color: P.fg, al: 'center', max: W - M * 2, fam: S.fam.t });
    if (w) K.txt(ctx, 'WhatsApp ' + w, W / 2, y + (n ? 180 : 140), { px: 52, peso: 700, color: n ? P.sub : P.fg, al: 'center', max: W - M * 2, fam: TIPOS.sans });
    if (!n && !w) K.txt(ctx, 'Consultame por mensaje', W / 2, y + 140, { px: 52, peso: 700, color: P.sub, al: 'center', fam: TIPOS.sans });
  }
}
const PIE = 270;   // alto reservado para el pie
// foto IA a sangre completa con viñeta cinematográfica arriba y abajo
function escena(ctx, S, fuerte = 0.88) {
  const { W, H } = S; cubrir(ctx, S.ia, 0, 0, W, H);
  ctx.fillStyle = lineal(ctx, 0, 0, 0, H * 0.3, [[0, 'rgba(0,0,0,.6)'], [1, 'rgba(0,0,0,0)']]); ctx.fillRect(0, 0, W, H * 0.3);
  ctx.fillStyle = lineal(ctx, 0, H * 0.42, 0, H, [[0, 'rgba(0,0,0,0)'], [0.4, `rgba(0,0,0,${fuerte * 0.62})`], [1, `rgba(0,0,0,${fuerte})`]]); ctx.fillRect(0, H * 0.42, W, H * 0.58);
  ctx.fillStyle = radial(ctx, W / 2, H / 2, H * 0.35, H * 0.8, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,.35)']]); ctx.fillRect(0, 0, W, H);
}
const OSCURO = { fg: '#ffffff', sub: 'rgba(255,255,255,.78)', precio: '#ffffff', tarjeta: 'rgba(255,255,255,.12)', borde: 'rgba(255,255,255,.3)', linea: 'rgba(255,255,255,.28)' };
// 2 a 4 productos: tarjetas parejas
function grilla(ctx, K, S, P, y0, y1, o = {}) {
  const its = S.its, n = its.length, M = 84, gap = 32, cw = (S.W - M * 2 - gap) / 2, filas = Math.ceil(n / 2), alto = (y1 - y0 - gap * (filas - 1)) / filas;
  // v2.51: con 2 productos (una fila) las fotos pueden ser más altas y el bloque va centrado: no queda medio flyer vacío
  const fh = Math.min(alto - 210, filas === 1 ? cw * 1.75 : cw); if (filas === 1) y0 += Math.max(0, (alto - fh - 210) / 2);
  its.forEach((it, i) => {
    const f = Math.floor(i / 2), sola = i === n - 1 && n % 2 === 1, x = sola ? (S.W - cw) / 2 : M + (i % 2) * (cw + gap), top = y0 + f * (alto + gap);
    productoAg(ctx, K, S.ims[i], it, x + 10, top, cw - 20, fh - 20, o);
    if (it.pct > 0) vidrio(ctx, K, '-' + it.pct + '%', x + cw - 10, top + 10, { al: 'right', px: 30, bg: P.ac, bd: 'rgba(255,255,255,.4)', fg: P.onAc });
    titulo(ctx, K, it.nombre, x + cw / 2, top + fh + 46, { px: 40, min: 26, max: cw - 10, n: 2, al: 'center', color: P.fg, fam: S.fam.t, peso: S.fam.t === TIPOS.serif ? 700 : 800 });
    const pr = K.precioDe(it); K.txt(ctx, (pr.pre ? pr.pre + ' ' : '') + pr.p, x + cw / 2, top + fh + 172, { px: 58, peso: 800, color: P.precio || P.fg, al: 'center', fam: TIPOS.sans, max: cw - 10 });
  });
}
const pesoT = S => S.fam.t === TIPOS.serif ? 700 : 800;
// v2.46 · la ficha va justo arriba del pie; si el precio ocupa ese lugar (nombre muy largo + tabla), no se dibuja
function ficha(ctx, K, S, P, desde) {
  if (!S.ficha) return; const y = S.H - PIE - ALTO_FICHA - 16;
  if (desde > y + 8) { K.F.fichaFuera = true; return; }
  // sobre la escena IA (oscura) los íconos y las etiquetas van en blanco: el color de la marca puede no leerse
  dibujarFicha(ctx, K, S.ficha, 70, S.W - 70, y, S.ia ? { ...P, ac: '#ffffff', tarjeta: 'rgba(255,255,255,.14)', borde: 'rgba(255,255,255,.3)' } : P, S.fam);
}

/* ---------- los 5 estilos ---------- */
export const ESTILOS_AG = {
  editorial: {
    nombre: 'Editorial', ico: '✨', desc: 'Póster limpio de revista: mucho aire, luz de estudio y tipografía elegante.', cod: 'minimalposter-pt',
    dibujar(ctx, K, S) {
      const { W, H } = S, it = S.its[0], ac = S.color || '#8a6f5a', uno = S.its.length === 1, ia = uno && S.ia;
      const P = ia ? { ...OSCURO, ac, onAc: K.lum(ac) > 0.6 ? '#111' : '#fff' } : { fg: '#17130f', sub: 'rgba(23,19,15,.6)', precio: '#17130f', ac, onAc: K.lum(ac) > 0.6 ? '#111' : '#fff', tarjeta: 'rgba(255,255,255,.7)', borde: 'rgba(23,19,15,.12)', linea: 'rgba(23,19,15,.14)' };
      if (ia) escena(ctx, S);
      else { const base = K.mezcla(ac, 0.9); ctx.fillStyle = lineal(ctx, 0, 0, 0, H, [[0, K.mezcla(base, 0.5)], [1, K.mezcla(base, -0.06)]]); ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = radial(ctx, W / 2, 620, 60, 900, [[0, 'rgba(255,255,255,.85)'], [1, 'rgba(255,255,255,0)']]); ctx.fillRect(0, 0, W, H); grano(ctx, W, H, 0.06); }
      vidrio(ctx, K, K.F.badge, W / 2, 96, { al: 'center', px: 32, bg: ia ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.65)', bd: ia ? 'rgba(255,255,255,.4)' : 'rgba(23,19,15,.12)', fg: P.fg });
      if (!uno) { grilla(ctx, K, S, P, 240, H - PIE - 60); pieAg(ctx, K, S, P, H - PIE); return; }
      const fi = S.ficha, yt = fi ? (ia ? 1150 : 1040) : 1290;
      if (!ia) productoAg(ctx, K, S.ims[0], it, 150, fi ? 210 : 240, W - 300, fi ? 700 : 900);
      const t = titulo(ctx, K, it.nombre, W / 2, yt, { px: fi ? 80 : 92, min: 44, max: W - 180, n: 2, al: 'center', color: P.fg, fam: S.fam.t, peso: pesoT(S) });
      ctx.fillStyle = P.ac; ctx.fillRect(W / 2 - 50, yt + t.alto - t.px * 0.4, 100, 5);
      const hp = precioAg(ctx, K, it, W / 2, yt + t.alto + 20, P, { al: 'center', px: fi ? 104 : 120, w: W - 180, hEsc: fi ? 150 : 168 });
      ficha(ctx, K, S, P, yt + t.alto + 20 + hp + 24);
      if (it.pct > 0) vidrio(ctx, K, '-' + it.pct + '%', W - 90, 96, { al: 'right', px: 32, bg: P.ac, bd: 'rgba(255,255,255,.4)', fg: P.onAc });
      pieAg(ctx, K, S, P, H - PIE);
    },
    prompt: (n, x) => `Fotografía publicitaria editorial vertical (9:16) del producto de la foto adjunta${n}, como portada de revista: mucho espacio negativo, luz de estudio suave y direccional, composición centrada y elegante${x}.`
  },
  ofertapro: {
    nombre: 'Oferta Pro', ico: '🔥', desc: 'Impacto comercial moderno: el producto arriba y la oferta clara en una tarjeta.', cod: 'herooffer-minimal',
    dibujar(ctx, K, S) {
      const { W, H } = S, it = S.its[0], ac = S.color || '#e11d48', onAc = K.lum(ac) > 0.6 ? '#111' : '#fff', uno = S.its.length === 1, ia = uno && S.ia, card = 1110;
      if (ia) escena(ctx, S, 0.6);
      else { ctx.fillStyle = lineal(ctx, 0, 0, W, H, [[0, K.mezcla(ac, -0.62)], [1, K.mezcla(ac, -0.28)]]); ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = radial(ctx, W / 2, 560, 40, 620, [[0, rgba(K.mezcla(ac, 0.35), 0.55)], [1, rgba(ac, 0)]]); ctx.fillRect(0, 0, W, card); grano(ctx, W, H, 0.07); }
      vidrio(ctx, K, K.F.badge, 84, 90, { px: 32 });
      if (!uno) { grilla(ctx, K, S, { ...OSCURO, ac: '#fff', onAc: '#111' }, 230, H - PIE - 60, { oscuro: true }); pieAg(ctx, K, S, OSCURO, H - PIE); return; }
      if (!ia) productoAg(ctx, K, S.ims[0], it, 130, 200, W - 260, card - 280, { oscuro: true });
      // tarjeta de la oferta (vidrio claro sobre la foto IA, blanca sin IA)
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 60; K.rr(ctx, 40, card, W - 80, H - card - 40, 56); ctx.fillStyle = ia ? 'rgba(255,255,255,.9)' : '#ffffff'; ctx.fill(); ctx.restore();
      const P = { fg: '#121216', sub: 'rgba(18,18,22,.58)', precio: '#121216', ac, onAc, tarjeta: '#f4f4f5', borde: 'rgba(0,0,0,.08)', linea: 'rgba(0,0,0,.1)' };
      let y = card + 70;
      if (it.pct > 0) { vidrio(ctx, K, '-' + it.pct + '% OFF', 104, y - 34, { px: 34, bg: '#121216', bd: '#121216', fg: '#fff' }); y += 64; }
      const t = titulo(ctx, K, it.nombre, 104, y + 40, { px: 64, min: 36, max: W - 208, n: 2, color: P.fg, fam: S.fam.t, peso: pesoT(S) }); y += t.alto + 20;
      const hp = precioAg(ctx, K, it, 104, y, P, { px: 112, w: W - 208 });
      y += hp + 26; const bh = 92, bw = W - 208;
      if (y + bh < H - 40 - 230) { ctx.save(); K.rr(ctx, 104, y, bw, bh, 46); ctx.fillStyle = ac; ctx.fill(); ctx.restore(); K.txt(ctx, 'Pedilo por WhatsApp  →', 104 + bw / 2, y + 60, { px: 38, peso: 800, color: onAc, al: 'center', fam: TIPOS.sans }); }
      pieAg(ctx, K, S, P, H - 40 - 250);
    },
    prompt: (n, x) => `Imagen publicitaria vertical (9:16) estilo campaña de oferta del producto de la foto adjunta${n}: el producto grande y protagonista en la mitad de arriba, iluminación comercial con contraste, fondo profundo y limpio${x}. La parte de abajo, despejada.`
  },
  lujo: {
    nombre: 'Lujo Oscuro', ico: '💎', desc: 'Premium de alto contraste: fondo profundo, luz cálida y reflejo.',
    dibujar(ctx, K, S) {
      const { W, H } = S, it = S.its[0], oro = S.color && K.lum(S.color) > 0.3 ? S.color : '#d4af37', uno = S.its.length === 1, ia = uno && S.ia;
      const P = { fg: '#f6efe2', sub: 'rgba(246,239,226,.7)', precio: oro, ac: oro, onAc: '#111', tarjeta: 'rgba(255,255,255,.06)', borde: rgba(oro, 0.4), linea: rgba(oro, 0.35) };
      if (ia) escena(ctx, S, 0.92);
      else { ctx.fillStyle = '#09080a'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = radial(ctx, W / 2, 380, 20, 1000, [[0, rgba(K.mezcla(oro, 0.3), 0.32)], [0.5, rgba(oro, 0.06)], [1, 'rgba(0,0,0,0)']]); ctx.fillRect(0, 0, W, H); grano(ctx, W, H, 0.08); }
      K.txt(ctx, String(K.F.badge || '').replace(/^[^\wÁÉÍÓÚÑáéíóúñ]+\s*/u, '').toUpperCase(), W / 2, 150, { px: 30, peso: 700, color: P.precio, al: 'center', fam: TIPOS.sans });
      if (!uno) { grilla(ctx, K, S, P, 230, H - PIE - 60, { oscuro: true }); pieAg(ctx, K, S, P, H - PIE); return; }
      const fi = S.ficha, yt = fi ? (ia ? 1150 : 1040) : 1300;
      if (!ia) { ctx.fillStyle = radial(ctx, W / 2, fi ? 880 : 1110, 10, 420, [[0, rgba(oro, 0.22)], [1, rgba(oro, 0)]]); ctx.fillRect(0, fi ? 670 : 900, W, 420);   // brillo cálido sobre el piso
        productoAg(ctx, K, S.ims[0], it, 180, fi ? 230 : 260, W - 360, fi ? 640 : 820, { oscuro: true }); }
      const t = titulo(ctx, K, it.nombre, W / 2, yt, { px: fi ? 74 : 84, min: 42, max: W - 200, n: 2, al: 'center', color: P.fg, fam: TIPOS.serif, peso: 600 });
      ctx.fillStyle = P.precio; ctx.fillRect(W / 2 - 40, yt + t.alto - t.px * 0.42, 80, 2);
      const hp = precioAg(ctx, K, it, W / 2, yt + t.alto + 16, P, { al: 'center', px: fi ? 96 : 108, w: W - 200, hEsc: fi ? 150 : 168 });
      ficha(ctx, K, S, P, yt + t.alto + 16 + hp + 24);
      if (it.pct > 0) vidrio(ctx, K, '-' + it.pct + '%', W - 90, 100, { al: 'right', px: 30, bg: 'rgba(0,0,0,.3)', bd: rgba(oro, 0.6), fg: P.precio });
      pieAg(ctx, K, S, P, H - PIE);
    },
    prompt: (n, x) => `Fotografía de lujo vertical (9:16) del producto de la foto adjunta${n}: fondo oscuro profundo, luz cálida tipo spot, reflejos sutiles, superficies de vidrio o piedra negra, alto contraste y elegancia${x}.`
  },
  catalogo: {
    nombre: 'Catálogo Limpio', ico: '🤍', desc: 'Minimalista blanco y neutro: el producto nítido y el precio claro.', cod: 'cleanflyer',
    dibujar(ctx, K, S) {
      const { W, H } = S, it = S.its[0], ac = S.color || '#1f2937', uno = S.its.length === 1, ia = uno && S.ia;
      const P = ia ? { ...OSCURO, ac, onAc: K.lum(ac) > 0.6 ? '#111' : '#fff' } : { fg: '#111827', sub: '#6b7280', precio: '#111827', ac, onAc: K.lum(ac) > 0.6 ? '#111' : '#fff', tarjeta: '#ffffff', borde: '#e5e7eb', linea: '#e5e7eb' };
      if (ia) escena(ctx, S);
      else { ctx.fillStyle = radial(ctx, W / 2, 640, 80, 1300, [[0, '#ffffff'], [1, '#ecebe8']]); ctx.fillRect(0, 0, W, H); grano(ctx, W, H, 0.035); }
      vidrio(ctx, K, K.F.badge, 84, 90, { px: 32, bg: ia ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.85)', bd: ia ? 'rgba(255,255,255,.4)' : '#e5e7eb', fg: P.fg });
      if (!uno) { grilla(ctx, K, S, P, 230, H - PIE - 60); pieAg(ctx, K, S, P, H - PIE); return; }
      const fi = S.ficha, yt = fi ? (ia ? 1150 : 1040) : 1250;
      if (!ia) productoAg(ctx, K, S.ims[0], it, 120, fi ? 200 : 220, W - 240, fi ? 700 : 900);
      if (it.pct > 0) vidrio(ctx, K, '-' + it.pct + '%', W - 84, 90, { al: 'right', px: 32, bg: '#111827', bd: '#111827', fg: '#fff' });
      const t = titulo(ctx, K, it.nombre, 84, yt, { px: fi ? 70 : 76, min: 40, max: W - 168, n: 2, color: P.fg, fam: S.fam.t, peso: pesoT(S) });
      const hp = precioAg(ctx, K, it, 84, yt + t.alto + 10, P, { px: fi ? 104 : 124, w: W - 168, hEsc: fi ? 150 : 168 });
      ficha(ctx, K, S, P, yt + t.alto + 10 + hp + 24);
      pieAg(ctx, K, S, P, H - PIE);
    },
    prompt: (n, x) => `Foto de producto de catálogo, vertical (9:16), del producto de la foto adjunta${n}: estudio blanco/neutro sin costuras, luz suave de softbox, sombra de contacto natural, nítida y con colores fieles${x}.`
  },
  urbano: {
    nombre: 'Urbano / Bold', ico: '⚡', desc: 'Alto impacto para moda, calzado, tech y ferretería: letra condensada y color fuerte.',
    dibujar(ctx, K, S) {
      const { W, H } = S, it = S.its[0], ac = S.color && K.lum(S.color) > 0.25 ? S.color : '#f59e0b', onAc = K.lum(ac) > 0.6 ? '#111' : '#fff', uno = S.its.length === 1, ia = uno && S.ia;
      const P = { ...OSCURO, ac, onAc };
      if (ia) escena(ctx, S, 0.9);
      else { ctx.fillStyle = lineal(ctx, 0, 0, 0, H, [[0, '#17181c'], [1, '#0b0c0e']]); ctx.fillRect(0, 0, W, H);
        const p1 = String(it.nombre || '').split(/\s+/)[0].toUpperCase();   // palabra gigante de fondo
        ctx.save(); ctx.globalAlpha = 0.07; ctx.font = K.fuente(400, 800, TIPOS.cond); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(p1, W / 2, 900); ctx.restore();
        ctx.save(); ctx.translate(W / 2, 760); ctx.rotate(-0.18); ctx.fillStyle = lineal(ctx, -W, 0, W, 0, [[0, rgba(ac, 0)], [0.5, rgba(ac, 0.85)], [1, rgba(ac, 0)]]); ctx.fillRect(-W, -90, W * 2, 180); ctx.restore(); grano(ctx, W, H, 0.09); }
      vidrio(ctx, K, K.F.badge, 84, 90, { px: 32, fam: TIPOS.sans });
      if (!uno) { grilla(ctx, K, S, P, 230, H - PIE - 60, { oscuro: true }); pieAg(ctx, K, S, P, H - PIE); return; }
      if (!ia) { ctx.save(); ctx.translate(W / 2, 700); ctx.rotate(-0.05); ctx.translate(-W / 2, -700); productoAg(ctx, K, S.ims[0], it, 130, 230, W - 260, 900, { oscuro: true }); ctx.restore(); }
      const t = titulo(ctx, K, it.nombre, 84, 1300, { px: 124, min: 60, max: W - 168, n: 2, color: '#fff', fam: TIPOS.cond, peso: 800, mayus: true, lh: 0.96 });
      // precio en pastilla del color fuerte
      const pr = K.precioDe(it), e = it.escalas;
      if (K.F.precios === 'escalas' && K.hayEsc(e)) precioAg(ctx, K, it, 84, 1300 + t.alto + 10, P, { w: W - 168 });
      else { const s = (pr.pre ? pr.pre + ' ' : '') + pr.p; ctx.font = K.fuente(118, 800, TIPOS.cond); const pw = ctx.measureText(s).width + 70, py = 1300 + t.alto + 10;
        ctx.save(); ctx.translate(84, py); ctx.rotate(-0.03); K.rr(ctx, 0, 0, pw, 150, 18); ctx.fillStyle = ac; ctx.fill(); ctx.restore();
        K.txt(ctx, s, 84 + 35, py + 118, { px: 118, peso: 800, color: onAc, fam: TIPOS.cond, max: W - 240 });
        if (K.antesDe(it)) K.txt(ctx, 'ANTES ' + K.antesDe(it), 84 + pw + 30, py + 100, { px: 40, peso: 700, color: 'rgba(255,255,255,.7)', fam: TIPOS.cond }); }
      if (it.pct > 0) vidrio(ctx, K, '-' + it.pct + '%', W - 84, 90, { al: 'right', px: 34, bg: ac, bd: ac, fg: onAc, fam: TIPOS.cond });
      pieAg(ctx, K, S, P, H - PIE);
    },
    prompt: (n, x) => `Imagen publicitaria vertical (9:16) de alto impacto del producto de la foto adjunta${n}: estética urbana/streetwear, contraste fuerte, luz dura lateral, fondo oscuro con textura, energía de campaña deportiva${x}.`
  },
};

/* ---------- v2.51 · Estudio Pro: 3 estilos de campaña ---------- */
// sobre fondo oscuro, una foto de fondo blanco no va en tarjeta: se apoya en un disco de luz (queda integrada a la escena)
function productoLuz(ctx, K, im, it, x, y, w, h, ac) {
  if (!im || !fondoBlanco(im)) return productoAg(ctx, K, im, it, x, y, w, h, { oscuro: true });
  const s = Math.min(w / im.naturalWidth, h / im.naturalHeight) * 0.92, dw = im.naturalWidth * s, dh = im.naturalHeight * s, cx = x + w / 2, cy = y + h / 2, R = Math.max(dw, dh) * 0.62;
  ctx.fillStyle = radial(ctx, cx, cy, R * 0.15, R, [[0, '#ffffff'], [0.55, K.mezcla(ac, 0.82)], [0.82, rgba(K.mezcla(ac, 0.4), 0.35)], [1, rgba(ac, 0)]]); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip(); ctx.globalCompositeOperation = 'multiply'; ctx.drawImage(im, cx - dw / 2, cy - dh / 2, dw, dh); ctx.restore();
  return { x: cx - dw / 2, y: cy - dh / 2, w: dw, h: dh };
}
// marca del producto en mayúsculas espaciadas (MONTALE · LATTAFA), como firma de campaña
function firma(ctx, K, s, x, y, color, al = 'center', px = 28) {
  s = String(s || '').trim().toUpperCase(); if (!s) return 0;
  const esp = s.split('').join(' '); K.txt(ctx, esp, x, y, { px, peso: 800, color, al, fam: TIPOS.sans, mudo: true }); K.F.textos.push(s); return px;
}
// columna de la ficha (notas o beneficios) uno debajo del otro; devuelve hasta dónde llegó
function columnaFicha(ctx, K, f, x, y, w, alto, P, fam, o = {}) {
  if (!f || !f.L || !f.L.length) return y;
  const n = Math.min(3, f.L.length), paso = Math.min(o.paso || 300, alto / n), notas = f.tipo === 'notas', r = o.r || 34, xt = x + r * 2 + 26;
  if (notas) { ctx.save(); ctx.strokeStyle = P.linea || P.borde; ctx.lineWidth = 2; ctx.setLineDash([2, 10]); ctx.beginPath(); ctx.moveTo(x + r, y + r); ctx.lineTo(x + r, y + paso * (n - 1) + r); ctx.stroke(); ctx.restore(); }
  f.L.slice(0, n).forEach((it, i) => {
    const yy = y + i * paso;
    ctx.save(); ctx.beginPath(); ctx.arc(x + r, yy + r, r, 0, Math.PI * 2); ctx.fillStyle = P.tarjeta || 'rgba(255,255,255,.12)'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = P.ac; ctx.stroke(); ctx.restore();
    icono(ctx, notas ? 'gota' : it.ico, x + r, yy + r, r * 0.62, P.ac);
    let ty = yy + (notas ? 22 : r + 12);
    if (notas) { K.txt(ctx, String(it.k || '').toUpperCase(), xt, ty, { px: 26, peso: 800, color: P.ac, fam: TIPOS.sans }); ty += 46; }
    const px = o.px || 36, L = K.renglones(ctx, it.v, px, notas ? 600 : 700, w - (xt - x), notas ? 3 : 2, fam.p);
    L.forEach((l, j) => K.txt(ctx, l, xt, ty + j * px * 1.2, { px, peso: notas ? 600 : 700, color: P.fg, fam: fam.p, mudo: true }));
    K.F.textos.push((notas ? it.k + ': ' : '') + it.v);
  });
  return y + paso * n;
}
function botonPedir(ctx, K, x, y, w, h, P, txt = 'Pedilo por WhatsApp') {
  ctx.save(); K.rr(ctx, x, y, w, h, h / 2); ctx.fillStyle = P.ac; ctx.fill(); ctx.restore();
  K.txt(ctx, txt, x + w / 2, y + h * 0.63, { px: Math.round(h * 0.38), peso: 800, color: P.onAc, al: 'center', fam: TIPOS.sans, max: w - 30 });
}
Object.assign(ESTILOS_AG, {
  campana: {
    nombre: 'Campaña', ico: '📣', desc: 'Aviso de marca: titular arriba, el producto grande y una banda con las notas o 3 beneficios.', cod: 'campana',
    dibujar(ctx, K, S) {
      const { W, H } = S, it = S.its[0], ac = S.color || '#db2777', onAc = K.lum(ac) > 0.6 ? '#111' : '#fff', uno = S.its.length === 1, ia = uno && S.ia, fi = S.ficha;
      const P = ia ? { ...OSCURO, ac: '#ffffff', onAc: '#111' } : { fg: '#15121b', sub: 'rgba(21,18,27,.6)', precio: '#15121b', ac, onAc, tarjeta: '#ffffff', borde: 'rgba(21,18,27,.1)', linea: 'rgba(21,18,27,.14)' };
      if (ia) escena(ctx, S, 0.8);
      else {
        ctx.fillStyle = lineal(ctx, 0, 0, 0, H, [[0, K.mezcla(ac, 0.94)], [0.55, K.mezcla(ac, 0.84)], [1, K.mezcla(ac, 0.7)]]); ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = radial(ctx, W / 2, 800, 30, 560, [[0, 'rgba(255,255,255,.96)'], [0.6, 'rgba(255,255,255,.5)'], [1, 'rgba(255,255,255,0)']]); ctx.fillRect(0, 0, W, H);
        ctx.save(); ctx.strokeStyle = rgba(ac, 0.22); ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(W / 2, 800, 440, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(W / 2, 800, 500, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
        grano(ctx, W, H, 0.05);
      }
      if (!uno) { vidrio(ctx, K, K.F.badge, W / 2, 90, { al: 'center', px: 32, bg: ia ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.8)', bd: P.borde, fg: P.fg }); grilla(ctx, K, S, P, 230, H - PIE - 60); pieAg(ctx, K, S, P, H - PIE); return; }
      let y = 118;
      if (firma(ctx, K, it.marca, W / 2, y, ia ? 'rgba(255,255,255,.85)' : ac)) y += 24;
      const t = titulo(ctx, K, it.nombre, W / 2, y + 74, { px: 86, min: 46, max: W - 150, n: 2, al: 'center', color: P.fg, fam: S.fam.t, peso: pesoT(S) });
      const yPrecio = H - PIE - 190, yBanda = fi ? yPrecio - 50 - (ALTO_FICHA + 44) : yPrecio, yProd = y + 74 + t.alto;
      if (!ia) productoAg(ctx, K, S.ims[0], it, 150, yProd, W - 300, yBanda - yProd - 40);
      vidrio(ctx, K, K.F.badge, W - 70, yProd + 6, { al: 'right', px: 30, bg: ia ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.85)', bd: P.borde, fg: P.fg });
      if (it.pct > 0) vidrio(ctx, K, '-' + it.pct + '%', 70, yProd + 6, { px: 30, bg: ac, bd: ac, fg: onAc });
      if (fi) {
        ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.18)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 12; K.rr(ctx, 56, yBanda, W - 112, ALTO_FICHA + 44, 40);
        ctx.fillStyle = ia ? 'rgba(10,10,14,.55)' : 'rgba(255,255,255,.94)'; ctx.fill(); ctx.restore();
        dibujarFicha(ctx, K, fi, 80, W - 80, yBanda + 22, ia ? { ...P, ac: '#ffffff', tarjeta: 'rgba(255,255,255,.14)', borde: 'rgba(255,255,255,.3)' } : P, S.fam);
      }
      if (K.F.precios === 'escalas' && K.hayEsc(it.escalas)) precioAg(ctx, K, it, 84, yPrecio + 10, P, { w: W - 168, hEsc: 150 });
      else { precioAg(ctx, K, it, 84, yPrecio, P, { px: 104, w: 560 }); botonPedir(ctx, K, W - 84 - 380, yPrecio + 40, 380, 96, ia ? { ac: '#ffffff', onAc: '#111' } : P, 'Pedilo  →'); }
      pieAg(ctx, K, S, P, H - PIE);
    },
    prompt: (n, x) => `Imagen publicitaria vertical (9:16) de campaña del producto de la foto adjunta${n}: el producto grande y centrado, apoyado sobre una superficie con luz de estudio suave, fondo limpio del color de la marca con un halo de luz detrás${x}. Dejá libres el cuarto de arriba (titular) y el tercio de abajo (beneficios y precio).`
  },
  notas: {
    nombre: 'Notas en columna', ico: '🌸', desc: 'Perfumería de campaña: el producto a un lado y, al otro, las notas (o los beneficios) en columna.', cod: 'notas',
    dibujar(ctx, K, S) {
      const { W, H } = S, it = S.its[0], base = S.color || '#7c3aed', uno = S.its.length === 1, ia = uno && S.ia, fi = S.ficha;
      const ac = K.lum(base) > 0.42 ? base : K.mezcla(base, 0.5);
      const P = { fg: '#f8f4ee', sub: 'rgba(248,244,238,.7)', precio: '#ffffff', ac, onAc: K.lum(ac) > 0.6 ? '#111' : '#fff', tarjeta: 'rgba(255,255,255,.08)', borde: 'rgba(255,255,255,.22)', linea: rgba(ac, 0.55) };
      if (ia) escena(ctx, S, 0.9);
      else {
        ctx.fillStyle = lineal(ctx, 0, 0, W, H, [[0, K.mezcla(base, -0.78)], [1, '#0a0a0e']]); ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = radial(ctx, 330, 900, 20, 720, [[0, rgba(ac, 0.42)], [0.55, rgba(ac, 0.1)], [1, 'rgba(0,0,0,0)']]); ctx.fillRect(0, 0, W, H);
        grano(ctx, W, H, 0.08);
      }
      if (!uno) { grilla(ctx, K, S, P, 230, H - PIE - 60, { oscuro: true }); pieAg(ctx, K, S, P, H - PIE); return; }
      let y = 140;
      if (firma(ctx, K, it.marca || K.F.badge, W / 2, y, ac, 'center', 28)) y += 30;
      const t = titulo(ctx, K, it.nombre, W / 2, y + 70, { px: 78, min: 42, max: W - 160, n: 2, al: 'center', color: P.fg, fam: TIPOS.serif, peso: 600 });
      ctx.fillStyle = ac; ctx.fillRect(W / 2 - 40, y + 70 + t.alto - t.px * 0.38, 80, 3);
      const top = y + 70 + t.alto + 30, fin = H - PIE - 230;
      if (fi) {
        if (!ia) productoLuz(ctx, K, S.ims[0], it, 40, top, 520, fin - top, ac);
        else { ctx.save(); K.rr(ctx, 560, top - 10, W - 600, fin - top, 36); ctx.fillStyle = 'rgba(8,8,12,.55)'; ctx.fill(); ctx.restore(); }
        columnaFicha(ctx, K, fi, 590, top + 40, W - 590 - 60, fin - top - 60, P, S.fam, { paso: 300 });
      } else if (!ia) productoLuz(ctx, K, S.ims[0], it, 150, top, W - 300, fin - top, ac);
      if (it.pct > 0) vidrio(ctx, K, '-' + it.pct + '%', W - 84, 90, { al: 'right', px: 30, bg: 'rgba(0,0,0,.3)', bd: rgba(ac, 0.6), fg: '#fff' });
      precioAg(ctx, K, it, W / 2, fin + 30, P, { al: 'center', px: 108, w: W - 200, hEsc: 150 });
      pieAg(ctx, K, S, P, H - PIE);
    },
    prompt: (n, x) => `Fotografía de perfumería de lujo vertical (9:16) del producto de la foto adjunta${n}: el producto a la izquierda, sobre una superficie oscura con reflejo, luz cálida lateral y bruma suave; la mitad derecha oscura y despejada para el texto${x}.`
  },
  columna: {
    nombre: 'Columna de color', ico: '🧩', desc: 'Moderno y ordenado: una columna del color de tu marca con el precio y los datos, y el producto grande al lado.', cod: 'columna',
    dibujar(ctx, K, S) {
      const { W, H } = S, it = S.its[0], ac = S.color || '#0f766e', onAc = K.lum(ac) > 0.6 ? '#111' : '#fff', uno = S.its.length === 1, ia = uno && S.ia, fi = S.ficha;
      const C = 400, cfg = onAc === '#fff' ? { fg: '#ffffff', sub: 'rgba(255,255,255,.78)' } : { fg: '#111111', sub: 'rgba(17,17,17,.7)' };
      const Pc = { fg: cfg.fg, sub: cfg.sub, precio: cfg.fg, ac: cfg.fg, onAc: ac, tarjeta: 'rgba(255,255,255,.14)', borde: 'rgba(255,255,255,.35)', linea: 'rgba(255,255,255,.35)' };
      const P = { fg: '#121214', sub: 'rgba(18,18,20,.6)', precio: '#121214', ac, onAc, tarjeta: '#f4f4f5', borde: 'rgba(0,0,0,.08)', linea: 'rgba(0,0,0,.12)' };
      ctx.fillStyle = radial(ctx, W * 0.66, 700, 60, 1100, [[0, '#ffffff'], [1, '#ebeae6']]); ctx.fillRect(0, 0, W, H);
      if (!uno) {   // combo: banda de color arriba y los productos en grilla
        ctx.fillStyle = lineal(ctx, 0, 0, W, 0, [[0, ac], [1, K.mezcla(ac, -0.25)]]); ctx.fillRect(0, 0, W, 250);
        K.txt(ctx, String(K.F.badge || 'Elegí el tuyo').replace(/^[^\wÁÉÍÓÚÑáéíóúñ]+\s*/u, '').toUpperCase(), 84, 150, { px: 64, peso: 800, color: onAc, fam: TIPOS.cond });
        grilla(ctx, K, S, P, 320, H - PIE - 60); pieAg(ctx, K, S, P, H - PIE); return;
      }
      if (ia) { ctx.save(); ctx.beginPath(); ctx.rect(C, 0, W - C, H - PIE); ctx.clip(); cubrir(ctx, S.ia, C, 0, W - C, H - PIE); ctx.restore(); }
      ctx.fillStyle = lineal(ctx, 0, 0, 0, H - PIE, [[0, ac], [1, K.mezcla(ac, -0.3)]]); ctx.fillRect(0, 0, C, H - PIE); grano(ctx, C, H - PIE, 0.06);
      let y = 96;
      vidrio(ctx, K, K.F.badge, 56, y, { px: 28, bg: 'rgba(255,255,255,.18)', bd: 'rgba(255,255,255,.4)', fg: Pc.fg }); y += 140;
      if (firma(ctx, K, it.marca, 56, y, Pc.sub, 'left', 26)) y += 60;
      // precio en la columna (o la tabla, abajo a lo ancho)
      const esc = K.F.precios === 'escalas' && K.hayEsc(it.escalas), pr = K.precioDe(it), an = K.antesDe(it);
      if (!esc) {
        if (an) { const w0 = K.txt(ctx, 'Antes ' + an, 56, y, { px: 32, peso: 600, color: Pc.sub, fam: TIPOS.sans }); ctx.fillStyle = Pc.sub; ctx.fillRect(52, y - 11, w0 + 8, 3); y += 40; }
        if (pr.pre) { K.txt(ctx, pr.pre, 56, y + 6, { px: 30, peso: 700, color: Pc.sub, fam: TIPOS.sans }); y += 30; }
        K.txt(ctx, pr.p, 56, y + 96, { px: 104, peso: 800, color: Pc.fg, fam: TIPOS.cond, max: C - 90 }); y += 150;
        if (it.pct > 0) { vidrio(ctx, K, '-' + it.pct + '% OFF', 56, y, { px: 30, bg: '#ffffff', bd: '#ffffff', fg: '#111' }); y += 90; }
      }
      if (fi) columnaFicha(ctx, K, fi, 56, y + 30, C - 90, H - PIE - y - 160, Pc, S.fam, { r: 28, px: 30, paso: 250 });
      if (!ia) productoAg(ctx, K, S.ims[0], it, C + 50, 150, W - C - 100, 1000);
      const t = titulo(ctx, K, it.nombre, C + 56, 1300, { px: 72, min: 40, max: W - C - 100, n: 2, color: ia ? '#ffffff' : P.fg, fam: S.fam.t, peso: pesoT(S) });
      if (esc) precioAg(ctx, K, it, C + 56, 1300 + t.alto + 10, P, { w: W - C - 100, hEsc: 140 });
      else botonPedir(ctx, K, C + 56, Math.min(1300 + t.alto + 20, H - PIE - 130), Math.min(460, W - C - 100), 96, P);
      pieAg(ctx, K, S, P, H - PIE);
    },
    prompt: (n, x) => `Foto de producto vertical (9:16) del producto de la foto adjunta${n}: el producto grande sobre la derecha, fondo de estudio claro y limpio, luz suave con sombra de contacto natural${x}. El tercio izquierdo, liso y despejado.`
  },
});
export const CLAVES_AG = Object.keys(ESTILOS_AG);
export const CON_FICHA = ['editorial', 'lujo', 'catalogo', 'campana', 'notas', 'columna'];   // v2.46: los estilos que dibujan la ficha
