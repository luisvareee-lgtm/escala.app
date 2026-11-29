// v2.38 · Shorts 9:16 (1080 x 1920) de 5, 10 o 15 segundos para Estados, Reels y TikTok, con acabado de agencia.
// Se animan y se graban en el navegador (canvas + MediaRecorder): no se sube nada y no tiene costo por video.
// Con foto IA (V.ia) la escena va a pantalla completa en los 4 estilos, con cámara en movimiento (Ken Burns, paneo,
// barrido de luz). Sin foto IA, el fondo se arma con la propia foto del producto (ampliada y desenfocada, con viñeta
// y un brillo del color de la marca) y el producto va en un marco editorial con sombra profunda.
// cuadro(ctx, V, t) dibuja el segundo t: es puro (mismo t → mismo dibujo), así la vista previa y la grabación coinciden.
// V = { its:[{nombre, precio, pre, antes, pct}], ims:[Image|null], ia, logo, marca:{nombre,url,wsp}, color, estilo, seg, badge, fam:{t,p} }
export const W = 1080, H = 1920;
const SANS = '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
const fuente = (px, peso = 800, fam = SANS) => `${peso} ${Math.round(px)}px ${fam || SANS}`;
const cl = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const tramo = (u, a, b) => cl((u - a) / (b - a));
const suave = x => x * x * (3 - 2 * x);
const fluido = x => x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);                       // ~ cubic-bezier(.16,1,.3,1)
const vaiven = x => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;    // entra y sale suave
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mezcla = (h, k) => '#' + rgb(h).map(x => Math.max(0, Math.min(255, Math.round(k < 0 ? x * (1 + k) : x + (255 - x) * k))).toString(16).padStart(2, '0')).join('');
const lum = h => { const [r, g, b] = rgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
const rgba = (h, a) => { const [r, g, b] = rgb(h); return `rgba(${r},${g},${b},${a})`; };
const HEX = /^#[0-9a-fA-F]{6}$/;
function rr(ctx, x, y, w, h, r) { r = Math.max(0, Math.min(r, w / 2, h / 2)); ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); }
let TEXTOS = [];
function txt(ctx, s, x, y, o = {}) {
  s = String(s == null ? '' : s); if (!s || (o.a ?? 1) <= 0) return 0;
  let px = o.px || 48; ctx.font = fuente(px, o.peso, o.fam); ctx.textAlign = o.al || 'left'; ctx.textBaseline = 'alphabetic';
  if (o.max) while (ctx.measureText(s).width > o.max && px > 18) { px -= 2; ctx.font = fuente(px, o.peso, o.fam); }
  ctx.save(); ctx.globalAlpha *= o.a ?? 1; if (o.esp && 'letterSpacing' in ctx) ctx.letterSpacing = o.esp + 'px';
  ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = o.sombra === false ? 0 : 24; ctx.fillStyle = o.color || '#fff'; ctx.fillText(s, x, y); ctx.restore(); TEXTOS.push(s); return ctx.measureText(s).width;
}
// renglones equilibrados (hasta 2) achicando la letra hasta que entren
function lineas(ctx, s, fam, peso, px, min, max) {
  s = String(s || '').replace(/\s+/g, ' ').trim(); const pal = s.split(' ');
  for (; px >= min; px -= 2) { ctx.font = fuente(px, peso, fam); if (ctx.measureText(s).width <= max) return { px, L: [s] };
    let m = null; for (let i = 1; i < pal.length; i++) { const a = pal.slice(0, i).join(' '), b = pal.slice(i).join(' '), wa = ctx.measureText(a).width, wb = ctx.measureText(b).width; if (wa <= max && wb <= max && (!m || Math.max(wa, wb) < m.w)) m = { L: [a, b], w: Math.max(wa, wb) }; }
    if (m) return { px, L: m.L }; }
  return { px: min, L: [s.length > 40 ? s.slice(0, 38) + '…' : s] };
}
// texto que sube desde una máscara (aparece sin "saltar")
function revela(ctx, p, x, y, alto, dibujar) {
  if (p <= 0) return; const e = fluido(p);
  ctx.save(); ctx.beginPath(); ctx.rect(0, y - alto, W, alto * 1.35); ctx.clip(); ctx.translate(0, (1 - e) * alto * 0.9); ctx.globalAlpha = cl(p * 1.6); dibujar(); ctx.restore();
}
function titulo(ctx, V, s, x, y, p, o = {}) {
  const fam = V.fam.t, peso = /Fraunces/.test(fam) ? 700 : 800, cond = /Barlow/.test(fam);
  const r = lineas(ctx, cond ? String(s).toUpperCase() : s, fam, peso, o.px || (cond ? 118 : 84), 40, o.max || W - 180), lh = r.px * (cond ? 0.98 : 1.1);
  r.L.forEach((l, i) => revela(ctx, cl(p * 1.2 - i * 0.2), x, y + i * lh, lh, () => txt(ctx, l, x, y + i * lh, { px: r.px, peso, fam, al: o.al, color: o.color })));
  return r.L.length * lh;
}
function precioDe(it) { return (it.pre ? it.pre + ' ' : '') + it.precio; }
function cubrir(ctx, im, x, y, w, h, zoom = 1, fx = 0.5, fy = 0.5) {
  const s = Math.max(w / im.naturalWidth, h / im.naturalHeight) * zoom, dw = im.naturalWidth * s, dh = im.naturalHeight * s;
  ctx.drawImage(im, x + (w - dw) * fx, y + (h - dh) * fy, dw, dh);
}
// fondo desenfocado hecho con la misma foto (se achica mucho y se vuelve a agrandar: funciona en todos los navegadores)
const borrosas = new WeakMap();
function borrosa(im) {
  if (borrosas.has(im)) return borrosas.get(im);
  let c = null; try { c = document.createElement('canvas'); c.width = 27; c.height = 48; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; cubrir(x, im, 0, 0, 27, 48, 1.4); } catch (e) { c = null; }
  borrosas.set(im, c); return c;
}
function atmosfera(ctx, V, im, t, ac) {
  ctx.fillStyle = mezcla(ac, -0.75); ctx.fillRect(0, 0, W, H);
  const b = im && borrosa(im);
  if (b) { ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; const k = 1.15 + 0.06 * Math.sin(t * 0.6); ctx.globalAlpha = 0.9; ctx.drawImage(b, (W - W * k) / 2, (H - H * k) / 2, W * k, H * k); ctx.restore(); }
  ctx.fillStyle = 'rgba(8,8,12,.45)'; ctx.fillRect(0, 0, W, H);
  const g = ctx.createRadialGradient(W * 0.5, H * 0.38, 40, W * 0.5, H * 0.38, 900); g.addColorStop(0, rgba(mezcla(ac, 0.2), 0.42)); g.addColorStop(1, rgba(ac, 0)); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  vineta(ctx, 0.55);
}
function vineta(ctx, a = 0.5) {
  const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.78); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${a})`); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}
function degradeAbajo(ctx, desde = 0.5, a = 0.85) {
  const g = ctx.createLinearGradient(0, H * desde, 0, H); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.45, `rgba(0,0,0,${a * 0.6})`); g.addColorStop(1, `rgba(0,0,0,${a})`); ctx.fillStyle = g; ctx.fillRect(0, H * desde, W, H * (1 - desde));
  const g2 = ctx.createLinearGradient(0, 0, 0, H * 0.22); g2.addColorStop(0, 'rgba(0,0,0,.45)'); g2.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H * 0.22);
}
// el producto en un marco editorial limpio con sombra profunda
function marco(ctx, im, it, cx, cy, maxW, maxH, k = 1) {
  if (!im) { ctx.save(); ctx.font = fuente(Math.min(maxW, maxH) * 0.5, 400); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(it.emoji || '📦', cx, cy); ctx.restore(); return; }
  const s = Math.min(maxW / im.naturalWidth, maxH / im.naturalHeight) * k, w = im.naturalWidth * s, h = im.naturalHeight * s, x = cx - w / 2, y = cy - h / 2, r = Math.min(w, h) * 0.05;
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 120; ctx.shadowOffsetY = 50; rr(ctx, x, y, w, h, r); ctx.fillStyle = '#fff'; ctx.fill(); ctx.restore();
  ctx.save(); rr(ctx, x, y, w, h, r); ctx.clip(); ctx.drawImage(im, x, y, w, h); ctx.restore();
  ctx.save(); rr(ctx, x, y, w, h, r); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.stroke(); ctx.restore();
}
function vidrio(ctx, s, x, y, a, o = {}) {
  if (!s || a <= 0) return; ctx.save(); ctx.globalAlpha = a; const px = o.px || 34; ctx.font = fuente(px, 800); const w = ctx.measureText(s).width + px * 1.4, h = px * 1.9, x0 = o.al === 'right' ? x - w : o.al === 'center' ? x - w / 2 : x;
  rr(ctx, x0, y, w, h, h / 2); ctx.fillStyle = o.bg || 'rgba(255,255,255,.14)'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = o.bd || 'rgba(255,255,255,.4)'; ctx.stroke();
  ctx.fillStyle = o.fg || '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillText(s, x0 + w / 2, y + h * 0.65); ctx.restore(); TEXTOS.push(s);
}
function precioPill(ctx, V, it, x, y, p, ac, o = {}) {
  if (p <= 0) return; const s = precioDe(it), e = fluido(p), px = o.px || 96; ctx.save(); ctx.font = fuente(px, 800);
  const w = ctx.measureText(s).width + px * 0.9, h = px * 1.42, x0 = o.al === 'center' ? x - w / 2 : x;
  ctx.globalAlpha = cl(p * 1.5); ctx.translate(0, (1 - e) * 40);
  rr(ctx, x0, y, w * (0.6 + 0.4 * e), h, h / 2); ctx.fillStyle = o.bg || '#ffffff'; ctx.fill();
  ctx.fillStyle = o.fg || '#111'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.globalAlpha = cl((p - 0.2) * 2); ctx.fillText(s, x0 + w / 2, y + h * 0.7); ctx.restore(); TEXTOS.push(s);
  if (it.antes && p > 0.5) txt(ctx, 'Antes ' + it.antes, o.al === 'center' ? x : x0 + 8, y + h + 56, { px: 38, peso: 600, color: 'rgba(255,255,255,.72)', al: o.al || 'left', a: tramo(p, 0.5, 1) });
}
const imgDe = (V, i) => (V.ia && V.its.length === 1) ? V.ia : null;

/* ---------- los 4 estilos ---------- */
const ESTILOS = {
  // Primer plano: dos planos macro con paneo lento y fundido al plano general, texto mínimo abajo
  'detail-closeup'(ctx, V, it, im, u, ac, t) {
    const ia = imgDe(V), foto = ia || im;
    const plano = (z, fx, fy, a) => { if (a <= 0) return; ctx.save(); ctx.globalAlpha = a; if (foto) cubrir(ctx, foto, 0, 0, W, H, z, fx, fy); ctx.restore(); };
    if (ia) { const z = 1.04 + 0.1 * suave(tramo(u, 0.5, 1)); ctx.save(); cubrir(ctx, ia, 0, 0, W, H, z); ctx.restore(); }
    else { atmosfera(ctx, V, im, t, ac); ctx.save(); const k = 0.94 + 0.06 * suave(tramo(u, 0.5, 1)); marco(ctx, im, it, W / 2, 840, W - 200, 1050, k); ctx.restore(); }
    const f1 = 1 - suave(tramo(u, 0.22, 0.32)), f2 = suave(tramo(u, 0.2, 0.3)) * (1 - suave(tramo(u, 0.44, 0.56)));
    plano(2.3 - 0.25 * tramo(u, 0, 0.3), 0.2 + 0.25 * tramo(u, 0, 0.3), 0.3, f1);
    plano(2.0 - 0.2 * tramo(u, 0.2, 0.56), 0.78 - 0.2 * tramo(u, 0.2, 0.56), 0.62, f2);
    degradeAbajo(ctx, 0.52, 0.85);
    const p = tramo(u, 0.55, 0.78); if (p > 0) { ctx.save(); ctx.fillStyle = rgba('#ffffff', 0.85 * fluido(p)); ctx.fillRect(90, H - 520, 120 * fluido(p), 4); ctx.restore(); }
    const h = titulo(ctx, V, it.nombre, 90, H - 420, tramo(u, 0.58, 0.8));
    revela(ctx, tramo(u, 0.72, 0.92), 90, H - 420 + h + 70, 100, () => txt(ctx, precioDe(it), 90, H - 420 + h + 70, { px: 92, peso: 800, color: '#fff' }));
  },
  // Comercial rápido: cortes con easing fluido, precio en pastilla, etiqueta sobria y barra de pedido elegante
  'retail-commercial'(ctx, V, it, im, u, ac, t) {
    const ia = imgDe(V), corte = u < 0.34 ? 0 : u < 0.67 ? 1 : 2, uu = corte === 0 ? u / 0.34 : corte === 1 ? (u - 0.34) / 0.33 : (u - 0.67) / 0.33, golpe = 1 + 0.06 * (1 - fluido(cl(uu * 3)));
    ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(golpe, golpe); ctx.translate(-W / 2, -H / 2);
    if (ia) cubrir(ctx, ia, 0, 0, W, H, [1.08, 1.45, 1.12][corte] + 0.04 * uu, [0.5, 0.42, 0.5][corte], [0.5, 0.46, 0.5][corte]);
    else { atmosfera(ctx, V, im, t, ac); if (corte === 0) marco(ctx, im, it, W / 2 + (1 - fluido(uu)) * W * 0.8, 820, W - 220, 1000); else if (corte === 1) { if (im) { ctx.save(); cubrir(ctx, im, 0, 0, W, H, 1.12 + 0.06 * uu, 0.5, 0.42); ctx.restore(); } } else marco(ctx, im, it, W / 2, 760, W - 300, 860, 0.96 + 0.04 * uu); }
    ctx.restore();
    degradeAbajo(ctx, 0.48, 0.88);
    vidrio(ctx, V.badge, 84, 96, fluido(tramo(u, 0.04, 0.16)));
    if (it.pct > 0) vidrio(ctx, '-' + it.pct + '% OFF', W - 84, 96, fluido(tramo(u, 0.36, 0.46)), { al: 'right', bg: 'rgba(17,17,20,.72)', bd: 'rgba(255,255,255,.25)' });
    if (corte >= 1) titulo(ctx, V, it.nombre, 90, H - 640, corte === 1 ? tramo(uu, 0.1, 0.6) : 1);
    if (corte === 2) {
      const lig = lum(ac) > 0.75; precioPill(ctx, V, it, 90, H - 450, tramo(uu, 0.05, 0.4), ac, { bg: lig ? '#111114' : '#ffffff', fg: lig ? '#fff' : '#111114', px: 92 });
      const b = fluido(tramo(uu, 0.35, 0.7)); if (b > 0) { ctx.save(); ctx.globalAlpha = b; ctx.translate(0, (1 - b) * 140); rr(ctx, 90, H - 230, W - 180, 120, 60); ctx.fillStyle = ac; ctx.fill(); ctx.restore();
        txt(ctx, 'Pedilo por WhatsApp  →', W / 2, H - 152 + (1 - b) * 140, { px: 44, peso: 800, al: 'center', color: lum(ac) > 0.6 ? '#111' : '#fff', a: b, sombra: false }); }
    }
  },
  // Estudio editorial: foco con empuje lento, barrido de luz diagonal, etiqueta de vidrio y tipografía limpia
  'tabletop-ad'(ctx, V, it, im, u, ac, t) {
    const ia = imgDe(V), k = 1 + 0.12 * vaiven(u);
    if (ia) { ctx.save(); cubrir(ctx, ia, 0, 0, W, H, k, 0.5, 0.45); ctx.restore(); }
    else { atmosfera(ctx, V, im, t, ac); marco(ctx, im, it, W / 2, 800, W - 240, 960, 0.92 + 0.08 * vaiven(u)); }
    const b = tramo(u, 0.25, 0.6); if (b > 0 && b < 1) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.translate(-500 + b * (W + 1000), 0); ctx.rotate(0.35);
      const g = ctx.createLinearGradient(-180, 0, 180, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,.2)'); g.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = g; ctx.fillRect(-180, -400, 360, H + 800); ctx.restore(); }
    degradeAbajo(ctx, 0.55, 0.82);
    vidrio(ctx, V.badge, W / 2, 110, fluido(tramo(u, 0.1, 0.25)), { al: 'center' });
    const h = titulo(ctx, V, it.nombre, W / 2, H - 470, tramo(u, 0.35, 0.6), { al: 'center' });
    revela(ctx, tramo(u, 0.55, 0.75), W / 2, H - 470 + h + 60, 100, () => txt(ctx, precioDe(it), W / 2, H - 470 + h + 60, { px: 96, peso: 800, al: 'center' }));
    if (it.antes) txt(ctx, 'Antes ' + it.antes, W / 2, H - 470 + h + 130, { px: 38, peso: 600, al: 'center', color: 'rgba(255,255,255,.72)', a: tramo(u, 0.7, 0.85) });
  },
  // Lanzamiento: dos paneles se abren como un telón y revelan el producto con un destello suave
  unboxing(ctx, V, it, im, u, ac, t) {
    const ia = imgDe(V), abre = vaiven(tramo(u, 0.14, 0.46));
    if (ia) { ctx.save(); cubrir(ctx, ia, 0, 0, W, H, 1.14 - 0.1 * fluido(tramo(u, 0.14, 0.9))); ctx.restore(); }
    else { atmosfera(ctx, V, im, t, ac); marco(ctx, im, it, W / 2, 820, W - 220, 980, 0.9 + 0.1 * fluido(tramo(u, 0.2, 0.8))); }
    degradeAbajo(ctx, 0.55, 0.85);
    const fl = tramo(u, 0.3, 0.55); if (fl > 0 && fl < 1) { const g = ctx.createRadialGradient(W / 2, H * 0.42, 10, W / 2, H * 0.42, 900); g.addColorStop(0, `rgba(255,255,255,${0.55 * Math.sin(fl * Math.PI)})`); g.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
    txt(ctx, 'NUEVO INGRESO', W / 2, 300, { px: 34, peso: 800, al: 'center', esp: 10, a: fluido(tramo(u, 0.48, 0.62)) });
    const h = titulo(ctx, V, it.nombre, W / 2, H - 480, tramo(u, 0.55, 0.8), { al: 'center' });
    precioPill(ctx, V, it, W / 2, H - 480 + h + 10, tramo(u, 0.7, 0.9), ac, { al: 'center', bg: 'rgba(255,255,255,.95)', fg: '#111', px: 84 });
    if (abre < 1) {   // los paneles (encima de todo)
      const pw = W / 2 * (1 - abre), col = mezcla(ac, -0.7);
      for (const lado of [0, 1]) { ctx.save(); const x = lado ? W - pw : 0; const g = ctx.createLinearGradient(lado ? W : 0, 0, lado ? W - W / 2 : W / 2, 0); g.addColorStop(0, col); g.addColorStop(1, mezcla(ac, -0.55)); ctx.fillStyle = g; ctx.fillRect(x, 0, pw, H);
        ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(lado ? W - pw : pw - 2, 0, 2, H); ctx.restore(); }
      txt(ctx, V.marca && V.marca.nombre ? V.marca.nombre : 'Lanzamiento', W / 2, H / 2, { px: 64, peso: 700, al: 'center', fam: V.fam.t, a: 1 - tramo(u, 0.1, 0.22) });
    }
  },
};

// placa final: degradé editorial, logo real, nombre con la letra del look, enlace grande y pastilla sobria de WhatsApp
function cierre(ctx, V, u, ac) {
  const a = fluido(tramo(u, 0, 0.4)), m = V.marca || {};
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, mezcla(ac, -0.78)); g.addColorStop(1, mezcla(ac, -0.5)); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const r = ctx.createRadialGradient(W / 2, H * 0.36, 30, W / 2, H * 0.36, 820); r.addColorStop(0, rgba(mezcla(ac, 0.2), 0.35)); r.addColorStop(1, rgba(ac, 0)); ctx.fillStyle = r; ctx.fillRect(0, 0, W, H);
  vineta(ctx, 0.5); let y = 560;
  if (V.logo) { const L = 300, k = 0.9 + 0.1 * a; ctx.save(); ctx.globalAlpha = a; ctx.translate(W / 2, y); ctx.scale(k, k);
    ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 60; ctx.beginPath(); ctx.arc(0, 0, L / 2, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.shadowColor = 'transparent'; ctx.clip();
    const s = Math.min(L / V.logo.naturalWidth, L / V.logo.naturalHeight) * 0.86; ctx.drawImage(V.logo, -V.logo.naturalWidth * s / 2, -V.logo.naturalHeight * s / 2, V.logo.naturalWidth * s, V.logo.naturalHeight * s); ctx.restore(); y += 280; }
  else y += 120;
  revela(ctx, tramo(u, 0.1, 0.45), W / 2, y, 120, () => txt(ctx, m.nombre || 'Mi tienda', W / 2, y, { px: 92, peso: /Fraunces/.test(V.fam.t) ? 700 : 800, fam: V.fam.t, al: 'center', max: W - 160 }));
  if (m.url) txt(ctx, String(m.url).replace(/^https?:\/\//, '').replace(/\/$/, ''), W / 2, y + 110, { px: 54, peso: 700, al: 'center', max: W - 160, color: 'rgba(255,255,255,.92)', a: fluido(tramo(u, 0.25, 0.55)) });
  const b = fluido(tramo(u, 0.35, 0.7)); if (b > 0) { ctx.save(); ctx.globalAlpha = b; const pw = W - 280, py = y + 200; rr(ctx, 140, py, pw, 124, 62); ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.stroke(); ctx.restore();
    txt(ctx, m.wsp ? 'WhatsApp ' + m.wsp : 'Pedí por WhatsApp', W / 2, y + 280, { px: 46, peso: 800, al: 'center', max: pw - 60, a: b }); }
  txt(ctx, 'Pedí desde el enlace', W / 2, H - 220, { px: 36, peso: 600, al: 'center', color: 'rgba(255,255,255,.66)', a: b });
}

// cuánto dura cada parte: la tarjeta final ocupa 1,5 s (5 s) a 2,5 s (15 s); el resto se reparte entre los productos
export function tiempos(seg, n) { const fin = seg <= 5 ? 1.5 : seg <= 10 ? 2 : 2.5; return { fin, cada: (seg - fin) / Math.max(1, n) }; }
export function cuadro(ctx, V, t) {
  t = cl(Number(t) || 0, 0, V.seg - 0.001);   // el reloj de requestAnimationFrame puede venir unos ms antes del arranque
  if (!V.fam) V.fam = { t: SANS, p: SANS };
  TEXTOS = []; const ac = HEX.test(V.color || '') ? V.color : '#7c3aed', n = Math.min(V.its.length, 4), T = tiempos(V.seg, n), dib = ESTILOS[V.estilo] || ESTILOS['retail-commercial'];
  ctx.save(); ctx.clearRect(0, 0, W, H);
  if (t >= V.seg - T.fin) cierre(ctx, V, (t - (V.seg - T.fin)) / T.fin, ac);
  else { const i = Math.min(n - 1, Math.floor(t / T.cada)), u = (t - i * T.cada) / T.cada; dib(ctx, V, V.its[i], V.ims[i], cl(u), ac, t);
    if (u < 0.08 && i > 0) { ctx.fillStyle = `rgba(0,0,0,${0.85 * (1 - u / 0.08)})`; ctx.fillRect(0, 0, W, H); } }       // fundido entre productos
  if (t < 0.25) { ctx.fillStyle = `rgba(0,0,0,${1 - t / 0.25})`; ctx.fillRect(0, 0, W, H); }                                     // entra desde negro
  ctx.restore(); return TEXTOS.slice();
}

/* ---------- vista previa y grabación ---------- */
let anim = 0;
export function previa(canvas, V) {
  parar(); const ctx = canvas.getContext('2d'), t0 = performance.now();
  const paso = now => { const t = (Math.max(0, now - t0) / 1000) % V.seg; const tx = cuadro(ctx, V, t); canvas.dataset.t = t.toFixed(2); canvas.setAttribute('aria-label', 'Vista previa del video: ' + tx.join(' · ')); anim = requestAnimationFrame(paso); };
  anim = requestAnimationFrame(paso);
}
export function parar() { if (anim) cancelAnimationFrame(anim); anim = 0; }
export const formatoVideo = () => {
  if (typeof MediaRecorder === 'undefined') return null;
  return ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(t => { try { return MediaRecorder.isTypeSupported(t); } catch (e) { return false; } }) || null;
};
// Graba el video en tiempo real (tarda lo mismo que dura). alAvanzar(0..1). Devuelve { blob, tipo, ext }.
export async function grabar(canvas, V, alAvanzar) {
  const tipo = formatoVideo(); if (!tipo || !canvas.captureStream) throw new Error('Este navegador no puede crear videos. Probá con Chrome actualizado (en el celular o la compu).');
  parar(); const ctx = canvas.getContext('2d'), stream = canvas.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: tipo, videoBitsPerSecond: 8000000 }), partes = [];
  rec.ondataavailable = e => { if (e.data && e.data.size) partes.push(e.data); };
  const fin = new Promise(r => { rec.onstop = r; });
  cuadro(ctx, V, 0); rec.start(500);
  const t0 = performance.now();
  await new Promise(res => {
    const paso = () => { const t = (performance.now() - t0) / 1000; cuadro(ctx, V, Math.min(t, V.seg - 0.001)); if (alAvanzar) alAvanzar(cl(t / V.seg)); if (t >= V.seg) return res(); anim = requestAnimationFrame(paso); };
    anim = requestAnimationFrame(paso);
  });
  rec.stop(); await fin; stream.getTracks().forEach(x => x.stop()); anim = 0;
  const base = tipo.split(';')[0], blob = new Blob(partes, { type: base });
  if (!blob.size) throw new Error('El video salió vacío. Probá de nuevo sin cambiar de pestaña mientras se graba.');
  return { blob, tipo: base, ext: base.includes('mp4') ? 'mp4' : 'webm' };
}
