// v2.50 · Video con IA (Estudio Pro), lo que pasa en el navegador:
//  1) cuadroInicial: arma la foto de partida en 9:16 (720 x 1280) con la escena IA guardada o con la foto del producto
//     sobre su propio fondo desenfocado. Eso es lo que la IA anima (6 s).
//  2) componer: al video de la IA le suma la marca y el nombre arriba/abajo y 2 s de cierre con el precio, el logo y
//     "Pedilo por WhatsApp". Graba un MP4 de 8 s, 720 x 1280 (lo máximo que WhatsApp manda en HD), sin costo.
// Lo importante queda lejos del 15% de arriba y de abajo, que en Estados tapan la barra y la respuesta.
export const VW = 720, VH = 1280, SEG_IA = 6, SEG_CIERRE = 2;
const SANS = '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
const fuente = (px, peso = 800) => `${peso} ${Math.round(px)}px ${SANS}`;
const cl = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const tramo = (u, a, b) => cl((u - a) / (b - a));
const fluido = x => x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
const HEX = /^#[0-9a-fA-F]{6}$/;
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = h => { const [r, g, b] = rgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
const rgba = (h, a) => { const [r, g, b] = rgb(h); return `rgba(${r},${g},${b},${a})`; };
function rr(ctx, x, y, w, h, r) { r = Math.max(0, Math.min(r, w / 2, h / 2)); ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); }
function cubrir(ctx, im, x, y, w, h, zoom = 1) {
  const iw = im.videoWidth || im.naturalWidth || im.width, ih = im.videoHeight || im.naturalHeight || im.height; if (!iw || !ih) return;
  const k = Math.max(w / iw, h / ih) * zoom, dw = iw * k, dh = ih * k; ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}
function caber(ctx, im, x, y, w, h) {
  const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height; if (!iw || !ih) return;
  const k = Math.min(w / iw, h / ih), dw = iw * k, dh = ih * k; ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}
// texto que entra en el ancho (achica la letra) y, si hace falta, en 2 renglones
function renglones(ctx, s, max, px, peso, min = 26) {
  s = String(s || '').trim(); let p = px;
  for (; p >= min; p -= 2) {
    ctx.font = fuente(p, peso); if (ctx.measureText(s).width <= max) return { l: [s], px: p };
    const pal = s.split(/\s+/); let a = '', b = '';
    for (let i = 0; i < pal.length; i++) { const t = (a ? a + ' ' : '') + pal[i]; if (ctx.measureText(t).width <= max) a = t; else { b = pal.slice(i).join(' '); break; } }
    if (a && ctx.measureText(b).width <= max) return { l: [a, b], px: p };
  }
  ctx.font = fuente(min, peso); let c = s; while (c.length > 4 && ctx.measureText(c + '…').width > max) c = c.slice(0, -1);
  return { l: [c + '…'], px: min };
}
function texto(ctx, s, x, y, { px = 40, peso = 800, color = '#fff', al = 'center', a = 1, sombra = true } = {}) {
  if (a <= 0 || !s) return; ctx.save(); ctx.globalAlpha *= a; ctx.font = fuente(px, peso); ctx.textAlign = al; ctx.textBaseline = 'alphabetic';
  if (sombra) { ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 2; }
  ctx.fillStyle = color; ctx.fillText(s, x, y); ctx.restore();
}
function logoRedondo(ctx, logo, cx, cy, r, a = 1) {
  if (!logo || a <= 0) return; ctx.save(); ctx.globalAlpha *= a; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.clip(); caber(ctx, logo, cx - r * 0.82, cy - r * 0.82, r * 1.64, r * 1.64); ctx.restore();
}

/* ---------- 1) foto de partida, 9:16 ---------- */
export function cuadroInicial({ escena, img, color }) {
  const c = document.createElement('canvas'); c.width = VW; c.height = VH; const ctx = c.getContext('2d');
  const col = HEX.test(color || '') ? color : '#1f2937';
  if (escena) { cubrir(ctx, escena, 0, 0, VW, VH); }
  else if (img) {
    ctx.fillStyle = '#0d0f14'; ctx.fillRect(0, 0, VW, VH);
    ctx.save(); ctx.filter = 'blur(38px) saturate(1.15)'; cubrir(ctx, img, -80, -80, VW + 160, VH + 160, 1.25); ctx.restore();
    const g = ctx.createLinearGradient(0, 0, 0, VH); g.addColorStop(0, 'rgba(0,0,0,.25)'); g.addColorStop(0.55, rgba(col, 0.18)); g.addColorStop(1, 'rgba(0,0,0,.55)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, VW, VH);
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 60; ctx.shadowOffsetY = 26;
    caber(ctx, img, VW * 0.12, VH * 0.27, VW * 0.76, VH * 0.4); ctx.restore();   // deja libre la franja del nombre y el precio
  } else { ctx.fillStyle = col; ctx.fillRect(0, 0, VW, VH); }
  return c.toDataURL('image/jpeg', 0.9);
}

/* ---------- 2) video final: IA (6 s) + cierre (2 s) ---------- */
// D = { nombre, precio, pre, antes, logo, marca:{nombre,url}, color, badge }
export function dibujar(ctx, D, t, video, ultimo) {
  const col = HEX.test(D.color || '') ? D.color : '#7c3aed', onCol = lum(col) > 0.62 ? '#111' : '#fff', corte = D.corte || SEG_IA;
  // fondo: el video (o su último cuadro ya congelado en el cierre)
  if (t < corte && video && video.readyState >= 2) cubrir(ctx, video, 0, 0, VW, VH);
  else if (ultimo) ctx.drawImage(ultimo, 0, 0, VW, VH);
  else { ctx.fillStyle = '#0d0f14'; ctx.fillRect(0, 0, VW, VH); }
  const u = cl(t / corte);
  // arriba: logo + nombre de la tienda (a partir del 16% de alto)
  const aTop = fluido(tramo(t, 0.25, 0.9)) * (1 - tramo(t, corte - 0.5, corte));
  if (aTop > 0 && D.marca && D.marca.nombre) {
    ctx.save(); ctx.globalAlpha = aTop; ctx.font = fuente(28, 800); const w = ctx.measureText(D.marca.nombre).width + (D.logo ? 74 : 36);
    const x = (VW - w) / 2, y = 205; ctx.fillStyle = 'rgba(0,0,0,.42)'; rr(ctx, x, y, w, 56, 28); ctx.fill();
    if (D.logo) logoRedondo(ctx, D.logo, x + 30, y + 28, 21);
    texto(ctx, D.marca.nombre, x + (D.logo ? 60 : 18), y + 38, { px: 28, al: 'left', sombra: false }); ctx.restore();
  }
  if (D.badge && aTop > 0) {
    ctx.save(); ctx.globalAlpha = fluido(tramo(t, 0.9, 1.4)) * (1 - tramo(t, corte - 0.5, corte)); ctx.font = fuente(26, 900);
    const w = ctx.measureText(D.badge).width + 34; ctx.fillStyle = col; rr(ctx, (VW - w) / 2, 276, w, 46, 23); ctx.fill();
    texto(ctx, D.badge, VW / 2, 308, { px: 26, peso: 900, color: onCol, sombra: false }); ctx.restore();
  }
  // abajo: nombre y precio sobre un degradé (terminan antes del 15% de abajo)
  const aBajo = fluido(tramo(t, 0.6, 1.3)) * (1 - tramo(t, corte - 0.45, corte));
  if (aBajo > 0) {
    const g = ctx.createLinearGradient(0, 760, 0, VH); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.72)');
    ctx.save(); ctx.globalAlpha = aBajo; ctx.fillStyle = g; ctx.fillRect(0, 760, VW, VH - 760);
    // el bloque termina en y = 1080 (antes del 15% de abajo): nombre (1 o 2 renglones) y, debajo, el precio
    const R = renglones(ctx, D.nombre, VW - 120, 46, 800), alto = (R.l.length - 1) * R.px * 1.08, y0 = (D.precio ? 986 : 1060) - alto + (1 - aBajo) * 24;
    R.l.forEach((l, i) => texto(ctx, l, VW / 2, y0 + i * R.px * 1.08, { px: R.px }));
    if (D.precio) {
      const aP = fluido(tramo(t, 1.2, 1.8)), yl = y0 + alto; ctx.font = fuente(50, 900); const s = (D.pre ? D.pre + ' ' : '') + D.precio, w = ctx.measureText(s).width + 56;
      ctx.globalAlpha = aBajo * aP; ctx.fillStyle = col; rr(ctx, (VW - w) / 2, yl + 18, w, 76, 38); ctx.fill();
      texto(ctx, s, VW / 2, yl + 74, { px: 50, peso: 900, color: onCol, sombra: false });
    }
    ctx.restore();
  }
  // cierre (2 s): el último cuadro desenfocado, el logo, el precio grande y el botón para pedir
  const aC = fluido(tramo(t, corte - 0.35, corte + 0.25));
  if (aC > 0) {
    ctx.save(); ctx.globalAlpha = aC;
    if (ultimo) { ctx.filter = 'blur(22px)'; ctx.drawImage(ultimo, -40, -40, VW + 80, VH + 80); ctx.filter = 'none'; }
    const g = ctx.createLinearGradient(0, 0, 0, VH); g.addColorStop(0, 'rgba(0,0,0,.55)'); g.addColorStop(0.5, rgba(col, 0.42)); g.addColorStop(1, 'rgba(0,0,0,.7)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, VW, VH);
    const e = fluido(tramo(t, corte, corte + 0.6)), sube = (1 - e) * 30;
    let y = 400;
    if (D.logo) { logoRedondo(ctx, D.logo, VW / 2, y, 74, e); y += 132; } else y += 40;
    if (D.marca && D.marca.nombre) { texto(ctx, D.marca.nombre, VW / 2, y + sube, { px: 34, peso: 800, a: e }); y += 70; }
    const R = renglones(ctx, D.nombre, VW - 140, 40, 700, 24); R.l.forEach(l => { texto(ctx, l, VW / 2, y + sube, { px: R.px, peso: 700, color: 'rgba(255,255,255,.88)', a: e }); y += R.px * 1.15; });
    y += 30;
    if (D.precio) {
      const eP = fluido(tramo(t, corte + 0.2, corte + 0.8)), esc = 0.86 + 0.14 * eP;
      if (D.antes) { texto(ctx, D.antes, VW / 2, y + 8, { px: 32, peso: 700, color: 'rgba(255,255,255,.7)', a: eP }); ctx.save(); ctx.globalAlpha = eP * 0.8; ctx.font = fuente(32, 700); const w = ctx.measureText(D.antes).width; ctx.fillStyle = '#fff'; ctx.fillRect(VW / 2 - w / 2, y - 3, w, 3); ctx.restore(); y += 30; }
      ctx.save(); ctx.translate(VW / 2, y + 60); ctx.scale(esc, esc); texto(ctx, (D.pre ? D.pre + ' ' : '') + D.precio, 0, 0, { px: 88, peso: 900, a: eP }); ctx.restore(); y += 110;
    }
    const eB = fluido(tramo(t, corte + 0.5, corte + 1.1));
    if (eB > 0) {
      ctx.save(); ctx.globalAlpha = aC * eB; ctx.font = fuente(34, 900); const s = '💬 Pedilo por WhatsApp', w = ctx.measureText(s).width + 70;
      ctx.fillStyle = '#25d366'; rr(ctx, (VW - w) / 2, y + 10, w, 80, 40); ctx.fill(); texto(ctx, s, VW / 2, y + 63, { px: 34, peso: 900, color: '#062e16', sombra: false });
      if (D.marca && D.marca.url) texto(ctx, D.marca.url, VW / 2, y + 140, { px: 28, peso: 700, color: 'rgba(255,255,255,.9)' });
      ctx.restore();
    }
    ctx.restore();
  }
  return u;
}

export const formatoMp4 = () => {
  if (typeof MediaRecorder === 'undefined') return null;
  return ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => { try { return MediaRecorder.isTypeSupported(t); } catch (e) { return false; } }) || null;
};
// Graba en tiempo real (8 s). alAvanzar(0..1). Devuelve { blob, tipo, ext }.
export async function componer(blobIA, D, alAvanzar) {
  const tipo = formatoMp4(), c = document.createElement('canvas'); c.width = VW; c.height = VH;
  if (!tipo || !c.captureStream) throw new Error('Este navegador no puede armar videos. Probá con Chrome actualizado (en el celular o la compu).');
  const ctx = c.getContext('2d'), v = document.createElement('video'), url = URL.createObjectURL(blobIA);
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  try {
    await new Promise((ok, mal) => { v.onloadeddata = ok; v.onerror = () => mal(new Error('No se pudo abrir el video de la IA.')); setTimeout(() => mal(new Error('El video de la IA no cargó.')), 15000); });
    const corte = Math.min(SEG_IA, isFinite(v.duration) && v.duration > 1 ? v.duration - 0.05 : SEG_IA), total = corte + SEG_CIERRE;
    const ult = document.createElement('canvas'); ult.width = VW; ult.height = VH; const uctx = ult.getContext('2d'); let congelado = false;
    const D2 = { ...D, corte };
    const stream = c.captureStream(30), rec = new MediaRecorder(stream, { mimeType: tipo, videoBitsPerSecond: 4000000 }), partes = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) partes.push(e.data); };
    const fin = new Promise(r => { rec.onstop = r; });
    dibujar(ctx, D2, 0, v, null); rec.start(500); await v.play().catch(() => { });
    const t0 = performance.now();
    await new Promise(res => {
      const paso = () => {
        const t = (performance.now() - t0) / 1000;
        if (!congelado && v.readyState >= 2 && t < corte) cubrir(uctx, v, 0, 0, VW, VH);   // guarda el último cuadro visto
        if (!congelado && t >= corte) { congelado = true; try { v.pause(); } catch (e) { } }
        dibujar(ctx, D2, Math.min(t, total - 0.001), congelado ? null : v, ult);
        if (alAvanzar) alAvanzar(cl(t / total));
        if (t >= total) return res();
        requestAnimationFrame(paso);
      };
      requestAnimationFrame(paso);
    });
    rec.stop(); await fin; stream.getTracks().forEach(x => x.stop());
    const base = tipo.split(';')[0], blob = new Blob(partes, { type: base });
    if (!blob.size) throw new Error('El video salió vacío. Probá de nuevo sin cambiar de pestaña.');
    return { blob, tipo: base, ext: base.includes('mp4') ? 'mp4' : 'webm' };
  } finally { URL.revokeObjectURL(url); }
}
