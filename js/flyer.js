// Estudio de flyers 9:16 (1080 x 1920) para Estados de WhatsApp e historias de Instagram.
// Todo se dibuja en el navegador con <canvas>: no sube nada a ningún servidor.
// Tres usos:  'reventa'  (tienda pública, marca blanca: NUNCA dibuja datos del comercio),
//             'comercio' (panel: con logo, nombre, enlace y WhatsApp de la tienda)  y  'demo' (portada).
import { esc, fmt, on, toast, store, debounce, copiar } from './util.js';
import { ESTILOS_PRO, CODIGOS, estiloDeCodigo, escenaIA } from './flyer_pro.js';
import { ESTILOS_AG, CLAVES_AG, CON_FICHA, TIPOS, tipoDeLook, FUENTES_CANVAS } from './flyer_agencia.js';
import { fichaAuto, fichaManual, esPerfume } from './ficha_flyer.js';
import { LOOKS, lookAuto, VIDEOS, COD_VIDEO, videoDeCodigo, DURACIONES, promptImagen, promptVideo } from './estudio_ia.js';
import { previa, parar, grabar, formatoVideo, W as VW, H as VH } from './shorts.js';
import { cuadroInicial, componer } from './video_ia.js';

export const ESTILOS = { oscuro: 'Oscuro elegante', claro: 'Claro minimalista', vibrante: 'Vibrante oferta' };
export const BADGES = ['🔥 En Stock', '✨ Nuevo Ingreso', '📦 Por Encargo', '⚡ Oferta'];
const W = 1080, H = 1920, FUENTE = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const HEX = /^#[0-9a-fA-F]{6}$/;

const F = { abierto: false, modo: 'reventa', items: [], marca: null, estilo: 'oscuro', badge: BADGES[0], precios: 'unico', pie: { nombre: '', wsp: '' }, fallos: 0, textos: [], puedeEscalas: false,
  // v2.37: pestaña Imagen/Video, estética, foto con IA y Shorts (solo en el panel)
  tab: 'img', rubro: 'otro', look: 'auto', iaCfg: null, ia: null, iaEstado: '', iaErr: '', vid: { estilo: 'retail-commercial', seg: 8, cod: '', prog: 0, res: null, err: '', modo: 'anim', mov: 'giro', iaEst: '', job: '', cupos: null } };
const lookDe = () => F.look === 'auto' ? lookAuto(F.rubro, F.items) : F.look;
const cache = new Map();   // url -> Promise<HTMLImageElement|null>

/* ---------- imágenes: se piden con permiso CORS; si el sitio de la foto no lo da, se usa un ícono (el canvas nunca queda bloqueado) ---------- */
function cargar(url) {
  if (!url || !/^(https:|blob:|data:image\/|\/)/.test(url)) return Promise.resolve(null);
  if (cache.has(url)) return cache.get(url);
  const p = new Promise(res => {
    const im = new Image(); let listo = false; const fin = v => { if (!listo) { listo = true; res(v); } };
    im.crossOrigin = 'anonymous'; im.onload = () => fin(im.naturalWidth > 1 ? im : null); im.onerror = () => fin(null);
    setTimeout(() => fin(null), 8000); im.src = url;
  });
  cache.set(url, p); return p;
}

/* ---------- colores ---------- */
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = h => { const [r, g, b] = rgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
const mezcla = (h, k) => '#' + rgb(h).map(x => Math.max(0, Math.min(255, Math.round(k < 0 ? x * (1 + k) : x + (255 - x) * k))).toString(16).padStart(2, '0')).join('');
function tema(estilo, color) {
  const c = HEX.test(color || '') ? color : null;
  if (estilo === 'claro') { const ac = c && lum(c) < 0.75 ? c : '#1d3a8a'; return { bg: ['#faf8f3', '#efece4'], fg: '#14161c', sub: '#5b6272', ac, onAc: lum(ac) > 0.6 ? '#14161c' : '#ffffff', precio: '#14161c', tile: '#ffffff', tileB: '#e3dfd4', tileFg: '#14161c' }; }
  if (estilo === 'vibrante') { const ac = c || '#ff2d55', b = c ? mezcla(c, -0.45) : '#ff8a00'; return { bg: [ac, b], fg: '#ffffff', sub: 'rgba(255,255,255,.86)', ac: '#ffe600', onAc: '#14161c', precio: '#14161c', precioBg: '#ffe600', tile: 'rgba(255,255,255,.16)', tileB: 'rgba(255,255,255,.35)', tileFg: '#ffffff' }; }
  const ac = c && lum(c) > 0.35 ? c : '#f5c451';
  return { bg: ['#0c1018', '#1b2233'], fg: '#ffffff', sub: 'rgba(255,255,255,.72)', ac, onAc: lum(ac) > 0.6 ? '#14161c' : '#ffffff', precio: '#ffd166', tile: 'rgba(255,255,255,.07)', tileB: 'rgba(255,255,255,.18)', tileFg: '#ffffff' };
}

/* ---------- utilidades de dibujo ---------- */
function rr(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2); ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else { ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
}
const fuente = (px, peso = 800, fam = FUENTE) => `${peso} ${px}px ${fam || FUENTE}`;
// TODO el texto del flyer pasa por acá: así se puede comprobar qué dice (y qué NO dice) la imagen.
function txt(ctx, s, x, y, o = {}) {
  s = String(s == null ? '' : s); if (!s) return 0;
  ctx.font = fuente(o.px || 40, o.peso, o.fam); ctx.fillStyle = o.color || '#fff'; ctx.textAlign = o.al || 'left'; ctx.textBaseline = o.base || 'alphabetic';
  if (o.max) { let px = o.px || 40; while (ctx.measureText(s).width > o.max && px > (o.min || 18)) { px -= 2; ctx.font = fuente(px, o.peso, o.fam); } }
  ctx.fillText(s, x, y); if (!o.mudo) F.textos.push(s); return ctx.measureText(s).width;
}
function renglones(ctx, s, px, peso, max, n, fam) {
  ctx.font = fuente(px, peso, fam); const pal = String(s || '').split(/\s+/).filter(Boolean), L = []; let a = '';
  for (const p of pal) { const t = a ? a + ' ' + p : p; if (ctx.measureText(t).width <= max || !a) a = t; else { L.push(a); a = p; } }
  if (a) L.push(a);
  if (L.length > n) { let u = L[n - 1]; while (u.length > 3 && ctx.measureText(u + '…').width > max) u = u.slice(0, -1); L.length = n; L[n - 1] = u.replace(/[\s,.;:-]+$/, '') + '…'; }
  return L;
}
function parrafo(ctx, s, x, y, o) { const L = renglones(ctx, s, o.px, o.peso, o.max, o.n || 2, o.fam); L.forEach((l, i) => txt(ctx, l, x, y + i * o.px * 1.16, { ...o, max: o.max, mudo: true })); F.textos.push(String(s)); return L.length * o.px * 1.16; }

// Foto normalizada: cuadradas llenan el marco; verticales/apaisadas van enteras sobre un fondo difuminado de la misma foto.
function foto(ctx, im, it, x, y, w, h, r, T) {
  ctx.save(); rr(ctx, x, y, w, h, r); ctx.clip();
  if (im) {
    const ri = im.naturalWidth / im.naturalHeight, rc = w / h, cubre = (a = 1) => { const s = Math.max(w / im.naturalWidth, h / im.naturalHeight) * a, dw = im.naturalWidth * s, dh = im.naturalHeight * s; ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh); };
    if (Math.abs(ri - rc) / rc < 0.22) cubre();
    else {
      ctx.fillStyle = T.tile; ctx.fillRect(x, y, w, h);
      if ('filter' in ctx) { ctx.filter = 'blur(38px) brightness(.82)'; cubre(1.25); ctx.filter = 'none'; }
      const s = Math.min(w / im.naturalWidth, h / im.naturalHeight), dw = im.naturalWidth * s, dh = im.naturalHeight * s;
      ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 40; ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh); ctx.shadowBlur = 0;
    }
  } else {
    const g = ctx.createLinearGradient(x, y, x + w, y + h); g.addColorStop(0, T.tile); g.addColorStop(1, T.tileB); ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    ctx.font = fuente(Math.round(Math.min(w, h) * 0.42), 400); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = T.fg; ctx.fillText(it.emoji || '📦', x + w / 2, y + h / 2 + 8);
  }
  ctx.restore();
  ctx.save(); rr(ctx, x, y, w, h, r); ctx.lineWidth = 3; ctx.strokeStyle = T.tileB; ctx.stroke(); ctx.restore();
}

const num = v => Math.max(0, Math.round(Number(v) || 0));
// v2.43 · escalas a medida: it.escalas = { cantidad: precio } (x1 · x3 · x6 · x12 o las que eligió la tienda)
const escQs = e => e ? Object.keys(e).map(Number).filter(q => q > 0).sort((a, b) => a - b) : [];
const escTop = e => { const q = escQs(e); return q[q.length - 1] || 1; };
const hayEsc = e => !!e && escQs(e).length > 1 && e[escTop(e)] < e[1];
const escMuestra = e => { const q = escQs(e); return q.length <= 4 ? q : [q[0], ...q.slice(-3)]; };   // en el flyer entran hasta 4: el x1 y los 3 mejores
const conEscalas = it => F.precios === 'escalas' && hayEsc(it.escalas);
function precioDe(it) {   // texto principal y aclaración
  if (F.precios === 'desde' && hayEsc(it.escalas)) { const tq = escTop(it.escalas); return { p: fmt(it.escalas[tq]), pre: 'Desde', nota: `llevando ${tq} u. o más` }; }
  if (F.precios === 'minorista' && it.min > 0) return { p: fmt(it.min), pre: '', nota: '' };
  return { p: fmt(num(it.precio)), pre: '', nota: '' };
}
function etiquetaPrecio(ctx, T, s, cx, y, px, pre) {
  ctx.font = fuente(px, 900); const w = ctx.measureText(s).width;
  if (T.precioBg) { ctx.save(); ctx.fillStyle = T.precioBg; rr(ctx, cx - w / 2 - px * 0.32, y - px * 0.92, w + px * 0.64, px * 1.22, px * 0.24); ctx.fill(); ctx.restore(); }
  if (pre) txt(ctx, pre, cx - w / 2 - (T.precioBg ? px * 0.32 : 0), y - px * (T.precioBg ? 1.08 : 0.98), { px: Math.round(px * 0.3), peso: 700, color: T.sub });
  txt(ctx, s, cx, y, { px, peso: 900, color: T.precio, al: 'center' });
}
// ofertas: el "-15%" sobre la foto y el precio de antes tachado
function sticker(ctx, pct, x, y, r) {
  if (!(pct > 0)) return;
  ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = '#e11d48'; ctx.shadowColor = 'rgba(0,0,0,.28)'; ctx.shadowBlur = 18; ctx.fill(); ctx.restore();
  txt(ctx, '-' + pct + '%', x, y + r * 0.2, { px: Math.round(r * 0.6), peso: 900, color: '#fff', al: 'center', max: r * 1.7 });
  txt(ctx, 'OFERTA', x, y + r * 0.58, { px: Math.round(r * 0.24), peso: 800, color: 'rgba(255,255,255,.92)', al: 'center', mudo: true });
}
function tachar(ctx, T, s, cx, y, px) {
  const w = txt(ctx, s, cx, y, { px, peso: 700, color: T.sub, al: 'center' });
  ctx.save(); ctx.fillStyle = T.sub; ctx.fillRect(cx - w / 2 - 4, y - px * 0.34, w + 8, Math.max(3, Math.round(px * 0.08))); ctx.restore();
}
const antesDe = it => (F.precios === 'unico' || F.precios === 'minorista') && Number(it.antes) > num(it.precio) ? fmt(it.antes) : '';
function tablaEscalas(ctx, T, e, x, y, w, h) {
  const qs = escMuestra(e), k = qs.length, g = Math.round(w * 0.022), cw = (w - g * (k - 1)) / k, tq = qs[k - 1];
  qs.forEach((n, i) => {
    const cx = x + i * (cw + g), mejor = n === tq;
    ctx.save(); rr(ctx, cx, y, cw, h, h * 0.16); ctx.fillStyle = mejor ? T.ac : T.tile; ctx.fill(); if (!mejor) { ctx.lineWidth = 2; ctx.strokeStyle = T.tileB; ctx.stroke(); } ctx.restore();
    txt(ctx, 'x' + n + (n === tq ? '+' : ''), cx + cw / 2, y + h * 0.36, { px: Math.round(h * 0.25), peso: 700, color: mejor ? T.onAc : T.sub, al: 'center' });
    txt(ctx, fmt(e[n]), cx + cw / 2, y + h * 0.78, { px: Math.round(h * 0.31), peso: 900, color: mejor ? T.onAc : T.tileFg, al: 'center', max: cw - 14 });
  });
}


// Pie del flyer: comercio = su marca; reventa = solo el contacto que escribe el revendedor (nunca datos del comercio); demo = aviso.
// o.M = margen, o.fam = tipografía, o.compacto = pie bajo (formato 4:5 o franjas de cine)
function dibujarPie(ctx, T, logo, py, o = {}) {
  const M = o.M || 90, k = o.compacto ? 0.72 : 1, fam = o.fam, f = (px, peso, color, extra) => ({ px: Math.round(px * k), peso, color, fam, ...extra });
  ctx.fillStyle = T.tileB; ctx.fillRect(M, py - 6, W - M * 2, 3);
  if (F.modo === 'comercio' && F.marca) {
    const m = F.marca; let x = M;
    const L = Math.round(120 * k), ly = py + Math.round(34 * k);
    if (logo) { ctx.save(); rr(ctx, x, ly, L, L, 28 * k); ctx.clip(); ctx.fillStyle = '#fff'; ctx.fillRect(x, ly, L, L); const s = Math.min(L / logo.naturalWidth, L / logo.naturalHeight); ctx.drawImage(logo, x + (L - logo.naturalWidth * s) / 2, ly + (L - logo.naturalHeight * s) / 2, logo.naturalWidth * s, logo.naturalHeight * s); ctx.restore(); x += L + 30 * k; }
    txt(ctx, m.nombre, x, py + 84 * k, f(54, 800, T.fg, { max: W - M - x }));
    const l2 = [m.url ? '🛒 ' + m.url : '', m.wsp ? '📲 ' + m.wsp : ''].filter(Boolean).join('   ');
    txt(ctx, l2, x, py + 142 * k, f(36, 600, T.sub, { max: W - M - x }));
  } else if (F.modo === 'demo') {
    txt(ctx, 'Tu marca, tu enlace y tu WhatsApp van acá', W / 2, py + 100 * k, f(40, 700, T.sub, { al: 'center', max: W - M * 2 }));
  } else {
    const n = F.pie.nombre.trim(), w = F.pie.wsp.trim();
    if (n) txt(ctx, n, W / 2, py + (w ? 84 : 110) * k, f(58, 800, T.fg, { al: 'center', max: W - M * 2 }));
    if (w) txt(ctx, '📲 ' + w, W / 2, py + (n ? 150 : 110) * k, f(44, 700, n ? T.sub : T.fg, { al: 'center', max: W - M * 2 }));
    if (!n && !w) txt(ctx, 'Consultame por mensaje 💬', W / 2, py + 110 * k, f(44, 700, T.sub, { al: 'center' }));
  }
}

// lo que los estilos publicitarios (flyer_pro.js) usan del estudio
const K = { txt, rr, parrafo, renglones, foto, sticker, tachar, precioDe, antesDe, fuente, mezcla, lum, num, fmt, F, pie: dibujarPie, hayEsc, escMuestra };

// v2.38 · las tipografías de diseño (Fraunces, Barlow Condensed, Plus Jakarta Sans) tienen que estar cargadas antes de dibujar
let FUENTES = null;
function fuentes() {
  if (!FUENTES) FUENTES = (async () => { try { if (!document.fonts) return; await Promise.race([Promise.all(FUENTES_CANVAS.map(f => document.fonts.load(f))).then(() => document.fonts.ready), new Promise(r => setTimeout(r, 2500))]); } catch (e) { } })();
  return FUENTES;
}
// los códigos: los 5 estilos nuevos, los de antes (/luxury, /ugc…) y los clásicos (/oscuro, /claro, /vibrante)
const ALIAS = { 'minimalposter-pt': 'editorial', minimalposter: 'editorial', 'herooffer-minimal': 'ofertapro', herooffer: 'ofertapro', 'oferta-pro': 'ofertapro', oferta: 'ofertapro', cleanflyer: 'catalogo', 'catalogo-limpio': 'catalogo', 'lujo-oscuro': 'lujo', bold: 'urbano', 'urbano-bold': 'urbano' };
function codigoAEstilo(v) {
  const k = String(v || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^\//, '').replace(/\s+/g, '-');
  if (ALIAS[k]) return ALIAS[k]; if (ESTILOS_AG[k] || ESTILOS[k]) return k; return estiloDeCodigo(k);
}
// estilo de arranque: el que se usó la última vez o el que mejor le queda a la estética del rubro
function estiloInicial() {
  const g = store.get('fly:estilo2', ''); if (ESTILOS_AG[g] || ESTILOS[g] || ESTILOS_PRO[g]) return g;
  const lk = lookDe(); if (F.items.length && F.items.every(i => i.pct > 0)) return 'ofertapro';
  return ['urbano', 'industrial', 'tech'].includes(lk) ? 'urbano' : lk === 'lujo' ? 'lujo' : ['beauty', 'moda'].includes(lk) ? 'editorial' : 'catalogo';
}

/* ---------- el flyer ---------- */
export async function dibujar(canvas) {
  const ctx = canvas.getContext('2d'), its = F.items.slice(0, 4), T = tema(F.estilo, F.modo === 'comercio' && F.marca ? F.marca.color : null);
  const ims = await Promise.all(its.map(it => cargar(it.img)));
  const logo = F.modo === 'comercio' && F.marca ? await cargar(F.marca.logo) : null;
  F.textos = []; F.fallos = its.filter((it, i) => it.img && !ims[i]).length;
  // estilos publicitarios (/productworld, /luxury, /metaads…): cada uno arma su propia composición
  await fuentes();
  const ag = ESTILOS_AG[F.estilo], pro = !ag && ESTILOS_PRO[F.estilo], ia = its.length === 1 ? F.ia : null, alto = pro && pro.alto && !ia ? pro.alto : H;
  if (canvas.height !== alto) canvas.height = alto;
  canvas.style.aspectRatio = W + ' / ' + alto;
  if (ag) {   // v2.38: los 5 estilos principales, con la tipografía según la estética
    const lk = lookDe(), tipo = F.estilo === 'urbano' ? 'cond' : F.estilo === 'lujo' ? 'serif' : tipoDeLook(lk);
    const color = F.modo === 'comercio' && F.marca && HEX.test(F.marca.color || '') ? F.marca.color : LOOKS[lk].color;
    F.fichaFuera = false;   // v2.46: la ficha (notas o beneficios) solo con un producto, en el panel y en los estilos que la dibujan
    const ficha = its.length === 1 && F.modo === 'comercio' && CON_FICHA.includes(F.estilo) ? F.ficha : null;
    ctx.save(); ag.dibujar(ctx, K, { W, H, its, ims, logo, color, ia, ficha, fam: { t: TIPOS[tipo], p: TIPOS.sans } }); ctx.restore();
    return terminar(canvas);
  }
  if (pro || ia) {
    const color = F.modo === 'comercio' && F.marca && HEX.test(F.marca.color || '') ? F.marca.color : null;
    const quien = F.modo === 'comercio' && F.marca ? F.marca.nombre : F.modo === 'demo' ? 'Tu marca' : (F.pie.nombre.trim() || 'Mis recomendados');
    const S = { W, H: alto, its, ims, logo, color, quien, ia };
    // con foto IA: los estilos que la usan a su manera (póster, oferta héroe, flyer limpio) y el resto, texto sobre la escena
    ctx.save(); if (ia && !(pro && pro.conIA)) escenaIA(ctx, K, S); else pro.dibujar(ctx, K, S); ctx.restore();
    return terminar(canvas);
  }
  const g = ctx.createLinearGradient(0, 0, W * 0.35, H); g.addColorStop(0, T.bg[0]); g.addColorStop(1, T.bg[1]); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // brillo suave arriba
  const gl = ctx.createRadialGradient(W * 0.85, 120, 20, W * 0.85, 120, 760); gl.addColorStop(0, F.estilo === 'claro' ? 'rgba(0,0,0,.05)' : 'rgba(255,255,255,.13)'); gl.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = gl; ctx.fillRect(0, 0, W, 900);

  const M = 90; let y = 170;
  if (F.badge) {
    ctx.font = fuente(44, 800); const bw = ctx.measureText(F.badge).width + 72;
    ctx.save(); rr(ctx, M, y, bw, 92, 46); ctx.fillStyle = T.ac; ctx.fill(); ctx.restore();
    txt(ctx, F.badge, M + 36, y + 62, { px: 44, peso: 800, color: T.onAc });
  }
  y = 310;
  const pieAlto = 250, fin = H - pieAlto - 40;

  if (its.length === 1) {
    const it = its[0], lado = W - M * 2, esc_ = conEscalas(it);
    const fh = esc_ ? 800 : 880;
    foto(ctx, ims[0], it, M, y, lado, fh, 54, T); sticker(ctx, it.pct, M + lado - 110, y + 110, 92); y += fh + 84;
    y += parrafo(ctx, it.nombre, M, y, { px: 70, peso: 800, color: T.fg, max: lado, n: 2 });
    if (esc_) { txt(ctx, 'Precio por cantidad', M, y + 28, { px: 36, peso: 600, color: T.sub }); tablaEscalas(ctx, T, it.escalas, M, y + 56, lado, 190); }
    else { const pr = precioDe(it), an = antesDe(it), yp = Math.min(y + (an ? 250 : 190), fin - 40); if (an) tachar(ctx, T, 'Antes ' + an, W / 2, yp - 186, 56); etiquetaPrecio(ctx, T, pr.p, W / 2, yp, 168, pr.pre); if (pr.nota) txt(ctx, pr.nota, W / 2, Math.min(yp + 72, fin), { px: 40, peso: 600, color: T.sub, al: 'center' }); }
  } else {
    const cols = 2, filas = Math.ceil(its.length / 2), gap = 40, cw = (W - M * 2 - gap) / cols, alto = (fin - y - gap * (filas - 1)) / filas, conAntes = its.some(antesDe);   // con "Antes $…" la foto se achica un poco para que entre
    its.forEach((it, i) => {
      const f = Math.floor(i / 2), sola = i === its.length - 1 && its.length % 2 === 1;
      const x = sola ? (W - cw) / 2 : M + (i % 2) * (cw + gap), cy = y + f * (alto + gap), esc_ = conEscalas(it);
      const texto = esc_ ? 250 : conAntes ? 280 : 220, fh = Math.min(alto - texto, filas === 1 ? 640 : cw), top = cy + (filas === 1 ? (alto - fh - texto) / 2 : 0);
      foto(ctx, ims[i], it, x, top, cw, fh, 40, T); sticker(ctx, it.pct, x + cw - 66, top + 66, 54);
      let ty = top + fh + 54;
      parrafo(ctx, it.nombre, x + cw / 2, ty, { px: 38, peso: 700, color: T.fg, max: cw - 8, n: 2, al: 'center' }); ty += 38 * 1.16 * 2;   // siempre dos renglones: los precios quedan alineados
      if (esc_) {
        const e = it.escalas, qs = escMuestra(e), tq = qs[qs.length - 1], cel = (q, cx2, yy) => txt(ctx, `x${q}${q === tq ? '+' : ''} ${fmt(e[q])}`, cx2, yy, { px: 32, peso: 800, color: q === tq ? (T.precioBg ? T.ac : T.precio) : T.tileFg, al: 'center', max: cw / 2 - 10 });
        for (let j = 0; j < qs.length; j += 2) { const yy = ty + 26 + (j / 2) * 46; if (j + 1 < qs.length) { cel(qs[j], x + cw * 0.25, yy); cel(qs[j + 1], x + cw * 0.75, yy); } else cel(qs[j], x + cw / 2, yy); }
      } else { const pr = precioDe(it), an = antesDe(it); etiquetaPrecio(ctx, T, (pr.pre ? pr.pre + ' ' : '') + pr.p, x + cw / 2, ty + 62, pr.pre ? 58 : 72, ''); if (an) tachar(ctx, T, 'Antes ' + an, x + cw / 2, ty + 112, 30); }
    });
  }

  // ---- pie ----
  dibujarPie(ctx, T, logo, H - pieAlto);
  terminar(canvas);
}
function terminar(canvas) {
  canvas.setAttribute('aria-label', 'Flyer: ' + F.textos.join(' · ')); canvas.dataset.listo = String(Date.now()); canvas.dataset.fallos = String(F.fallos);
  const fn = document.getElementById('fl-fi-nota'); if (fn) fn.textContent = F.fichaFuera ? 'Con este nombre y este precio la ficha no entra: el flyer va sin ella.' : '';
  const nota = document.getElementById('fl-nota');
  if (nota) nota.textContent = F.fallos ? `${F.fallos === 1 ? 'Una foto no se pudo usar' : F.fallos + ' fotos no se pudieron usar'} en la imagen (el sitio donde está guardada no lo permite). Va con un ícono en su lugar.` : '';
}
const redibujar = debounce(() => { const c = document.getElementById('fl-canvas'); if (c) dibujar(c); }, 140);

/* ---------- ventana ---------- */
function raiz() { let r = document.getElementById('flyer-root'); if (!r) { r = document.createElement('div'); r.id = 'flyer-root'; document.body.appendChild(r); } return r; }
function pintar() {
  const r = raiz(); if (!F.abierto) { parar(); r.innerHTML = ''; return; }
  const rev = F.modo === 'reventa', com = F.modo === 'comercio', varios = F.items.length > 1, ia = com && F.iaCfg, video = ia && F.tab === 'video';
  const chips = (act, lista, sel) => lista.map(([v, t]) => `<button type="button" class="pill ${sel === v ? 'on' : ''}" data-act="${act}" data-v="${esc(v)}" aria-pressed="${sel === v}">${esc(t)}</button>`).join('');
  const tabs = ia ? `<div class="fl-tabs" role="tablist">${[['img', 'Flyer'], ['video', 'Video (Short)']].map(([k, t]) => `<button type="button" role="tab" class="${F.tab === k ? 'on' : ''}" aria-selected="${F.tab === k}" data-act="fl-tab" data-v="${k}">${t}</button>`).join('')}</div>` : '';
  r.innerHTML = `<div class="modal-bg" data-act="fl-bg"><div class="modal modal-ancho fl" role="dialog" aria-modal="true" aria-label="Estudio creativo">
    <div class="view-title">${video ? 'Video para Estados, Reels y TikTok' : `${varios ? `Flyer con ${F.items.length} productos` : 'Flyer del producto'}`}</div>
    ${tabs}${video ? videoHtml(chips) : `<div class="fl-grid"><div class="fl-prev"><canvas id="fl-canvas" width="${W}" height="${H}" role="img" aria-label="Flyer"></canvas><p class="hint" id="fl-nota" role="status"></p></div>
    <div class="fl-ctrl">
      <div class="fg"><span class="flabel">Elegí un estilo</span><div class="fl-cards">${CLAVES_AG.map(k => `<button type="button" class="fl-card ${F.estilo === k ? 'on' : ''}" data-act="fl-estilo" data-v="${k}" aria-pressed="${F.estilo === k}"><b>${esc(ESTILOS_AG[k].nombre)}</b><small>${esc(ESTILOS_AG[k].desc)}</small></button>`).join('')}</div>
        ${ESTILOS_AG[F.estilo] ? '' : `<p class="hint fl-desc">Estilo elegido por código: <b>${esc((ESTILOS_PRO[F.estilo] || {}).nombre || ESTILOS[F.estilo] || F.estilo)}</b>.</p>`}</div>
      ${ia ? iaHtml() : ''}
      ${com && !varios ? fichaHtml() : ''}
      ${rev || F.modo === 'demo' ? `<div class="fg"><span class="flabel">${rev ? 'Tu precio de venta al público' : 'Precio que muestra'}</span>${F.items.map((it, i) => `<label class="fl-precio"><span>${esc(it.nombre)}</span><span class="fl-pin"><i>$</i><input class="fi" inputmode="numeric" data-input="fl-precio" data-i="${i}" value="${num(it.precio)}" aria-label="Precio de ${esc(it.nombre)}"></span></label>`).join('')}${rev ? '<p class="hint">Es el precio que ven tus clientes. Lo que te cuesta a vos no aparece.</p>' : ''}</div>` : ''}
      ${rev ? `<div class="fg"><span class="flabel">Tu contacto al pie <small class="muted">(opcional)</small></span><input class="fi" data-input="fl-pie" data-k="nombre" maxlength="40" placeholder="Tu nombre o el de tu emprendimiento" value="${esc(F.pie.nombre)}" aria-label="Tu nombre o marca"><input class="fi" style="margin-top:6px" data-input="fl-pie" data-k="wsp" maxlength="24" inputmode="tel" placeholder="Tu WhatsApp" value="${esc(F.pie.wsp)}" aria-label="Tu WhatsApp"></div>` : ''}
      ${avanzadoHtml(chips, com)}
      <div class="stack"><button class="btn btn-wa" data-act="fl-compartir">Compartir en WhatsApp / Instagram</button><button class="btn btn-s" data-act="fl-bajar">Descargar imagen PNG</button><button class="btn btn-s" data-act="fl-cerrar">Cerrar</button></div>
    </div></div>`}</div></div>`;
  if (video) arrancarPrevia(); else { parar(); dibujar(document.getElementById('fl-canvas')); }
}
// ⚙️ lo avanzado, cerrado de entrada: estética, etiqueta, qué precio mostrar, códigos y el prompt para otra IA
function avanzadoHtml(chips, com) {
  const lk = lookDe();
  return `<details class="fl-av"${F.av ? ' open' : ''}><summary data-act="fl-av">Personalizar estilo, estética o código</summary>
    <div class="fg"><span class="flabel">Estética <small class="muted">· sale sola según tu rubro</small></span><div class="fl-chips">${chips('fl-look', [['auto', 'Auto: ' + LOOKS[lookAuto(F.rubro, F.items)].n], ...Object.entries(LOOKS).map(([k, L]) => [k, L.n])], F.look)}</div></div>
    <div class="fg"><span class="flabel">Etiqueta</span><div class="fl-chips">${chips('fl-badge', [...BADGES.map(b => [b, b]), ['', 'Sin etiqueta']], F.badge)}</div></div>
    ${com && F.puedeEscalas ? `<div class="fg"><span class="flabel">Qué precio mostrar</span><div class="fl-chips">${chips('fl-precios', [['escalas', 'Tabla de precios por cantidad'], ['desde', 'Desde $… (el mejor precio)'], ...(F.items.some(i => i.min > 0) ? [['minorista', 'Precio minorista']] : [['unico', 'Solo precio x1']])], F.precios)}</div></div>` : ''}
    <div class="fg"><span class="flabel">Código de estilo</span><input class="fi fl-cod" id="fl-cod" placeholder="/minimalposter-pt, /herooffer-minimal, /cleanflyer, /luxury…" data-input="fl-cod" aria-label="Código de estilo" autocomplete="off" autocapitalize="none" value="${esc(F.cod || '')}">
      <p class="hint">Códigos: /minimalposter-pt · /herooffer-minimal · /cleanflyer · ${CODIGOS.filter(k => !['minimalposter', 'herooffer', 'cleanflyer'].includes(k)).map(k => '/' + k).join(' · ')} · /oscuro · /claro · /vibrante</p></div>
    <div class="fg"><span class="flabel">Prompt para otra IA <small class="muted">(ChatGPT, Gemini…)</small></span><textarea class="fi" id="fl-prompt" rows="5" readonly aria-label="Prompt para IA">${esc(promptImagen(ESTILOS_AG[F.estilo] || ESTILOS_PRO[F.estilo], lk, F.items))}</textarea><button type="button" class="btn btn-s btn-sm" data-act="fl-prompt">Copiar prompt</button></div>
  </details>`;
}
on('fl-av', (d, el) => { F.av = !el.parentElement.open; });

/* ---------- v2.37/v2.38 · foto con IA ---------- */
function iaHtml() {
  const c = F.iaCfg, ocupado = F.iaEstado === 'creando';
  if (F.items.length > 1) return c.foto ? `<div class="fl-iabox"><p class="hint">La foto con IA se hace de a un producto: armá el flyer con uno solo.</p></div>` : '';
  const it0 = F.items[0];
  // v2.46: con una escena guardada se puede usar aunque el plan ya no incluya fotos IA (ya está hecha, no gasta nada)
  if (!c.foto && !(it0 && it0.escena)) return `<div class="fl-iabox"><button type="button" class="btn btn-p fl-ia-main" data-act="fl-ia">Transformar foto con IA <span class="tag warn">Plan Pro</span></button>${F.iaErr ? `<p class="hint">${esc(F.iaErr)}</p>` : ''}</div>`;
  const it = F.items[0], guardada = !!(it && it.escena);
  const subir = F.iaSubir ? `<label class="btn btn-s btn-sm fl-subir">Subir foto para esta escena<input type="file" accept="image/*" hidden data-change="fl-ia-subir"></label>` : '';
  return `<div class="fl-iabox">
    ${F.ia && !ocupado ? `<p class="hint fl-iaok">${F.iaDe === 'guardada' ? '✓ Escena IA guardada de este producto: no gasta fotos IA.' : F.iaDe === 'nueva' && guardada ? '✓ Foto creada con IA y guardada en el producto: los próximos flyers y videos la usan sin gastar otra.' : '✓ Foto creada con IA. Tu precio, tu logo y tu enlace van encima.'}</p>
      ${F.iaGuardando ? '<p class="hint"><span class="spin"></span> Guardando la escena en el producto…</p>' : F.iaGuardaErr ? `<p class="hint">${esc(F.iaGuardaErr)}</p>` : ''}
      <div class="fl-iabts"><button type="button" class="btn btn-p btn-sm" data-act="fl-tab" data-v="video">Hacer video con esta foto</button><button type="button" class="btn btn-s btn-sm" data-act="fl-ia-bajar">Guardar solo la foto IA</button></div>
      <div class="fl-iabts">${c.foto ? `<button type="button" class="btn btn-s btn-sm" data-act="fl-ia">Otra versión${guardada ? ' <small>(usa 1 foto IA)</small>' : ''}</button>` : ''}<button type="button" class="btn btn-s btn-sm" data-act="fl-ia-quitar">✕ Usar la foto original</button></div>`
    : `${guardada && !ocupado ? `<button type="button" class="btn btn-p fl-ia-main" data-act="fl-ia-guardada">Usar la escena IA guardada</button><p class="hint">Ya la hiciste para este producto: no gasta fotos IA.</p>` : ''}
      ${c.foto ? `<button type="button" class="btn ${guardada && !ocupado ? 'btn-s btn-sm' : 'btn-p'} fl-ia-main" data-act="fl-ia" ${ocupado ? 'disabled' : ''}>${ocupado ? '<span class="spin"></span> Transformando la foto… (unos 20 s)' : guardada ? 'Hacer una escena nueva' : 'Transformar foto con IA'}</button>
      ${guardada && !ocupado ? '' : `<p class="hint">${F.fotoSubida ? 'Usa la foto que subiste' : 'Usa tu foto real'}, la estética <b>${esc(LOOKS[lookDe()].n)}</b> y el estilo elegido.</p>`}` : ''}`}
    ${F.iaErr ? `<div class="err-box" style="margin-top:6px">${esc(F.iaErr)}</div>${subir}` : ''}
  </div>`;
}
function fotoParaIA(im) {
  const k = Math.min(1, 1024 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
  c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.9);   // tira error si el sitio de la foto no da permiso
}
on('fl-ia', async () => {
  if (!F.iaCfg || F.iaEstado === 'creando') return;
  if (!F.iaCfg.foto) { F.iaErr = 'Transformar fotos con IA es desde el plan Pro (5 por mes; con Eskala IA, 5 por día): escenas de estudio con tu producto real, listas para Estados y anuncios.'; pintar(); return; }
  const it = F.items[0], im = F.fotoSubida || await cargar(it.img); let foto = '';
  try { if (!im) throw 0; foto = fotoParaIA(im); }
  catch (e) { F.iaSubir = true; F.iaErr = it.img || F.fotoSubida ? 'Esta foto está guardada en el sitio del proveedor y el navegador no la deja usar. Subí la foto acá abajo y la transformamos (no cambia la foto del producto).' : 'El producto no tiene foto: subila acá abajo y la transformamos.'; pintar(); return; }
  F.iaEstado = 'creando'; F.iaErr = ''; F.iaSubir = false; pintar();
  try {
    const d = await F.iaCfg.crear({ foto, prompt: promptImagen(ESTILOS_AG[F.estilo] || ESTILOS_PRO[F.estilo], lookDe(), F.items) });
    const nueva = await new Promise((ok, mal) => { const x = new Image(); x.onload = () => ok(x); x.onerror = () => mal(new Error('La imagen llegó dañada. Probá de nuevo.')); x.src = d.imagen; });
    F.ia = nueva; F.iaUrl = d.imagen; F.iaDe = 'nueva'; toast('Foto transformada');
    guardarEscena(it, nueva);
  } catch (e) { F.iaErr = e.message || 'No se pudo crear la foto.'; }
  F.iaEstado = ''; if (F.abierto) pintar();
});
// v2.46 · la escena queda guardada en el producto (achicada a 1080 px, en webp): los próximos flyers y Shorts la usan sin gastar otra
function escenaBlob(im) {
  const k = Math.min(1, 1080 / im.naturalWidth, 1920 / im.naturalHeight), c = document.createElement('canvas');
  c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return new Promise((ok, mal) => c.toBlob(b => b && b.type === 'image/webp' ? ok(b) : c.toBlob(j => j ? ok(j) : mal(new Error('sin imagen')), 'image/jpeg', 0.9), 'image/webp', 0.9));
}
async function guardarEscena(it, im) {
  if (!F.iaCfg || !F.iaCfg.guardar || !it || !it.id) return;
  F.iaGuardando = true; F.iaGuardaErr = '';
  try { const url = await F.iaCfg.guardar(it, await escenaBlob(im)); if (url) { it.escena = url; cache.set(url, Promise.resolve(im)); } }
  catch (e) { F.iaGuardaErr = 'No se pudo guardar la escena en el producto: si la querés conservar, descargala con el botón Guardar.'; }
  F.iaGuardando = false; if (F.abierto && F.items[0] === it) pintar();
}
async function usarGuardada() {
  const it = F.items[0]; if (!it || !it.escena) return;
  const im = await cargar(it.escena);
  if (!im) { it.escena = ''; F.iaErr = ''; if (F.abierto) pintar(); return; }   // la escena ya no está: se ofrece hacer otra
  if (F.items[0] !== it || F.iaEstado === 'creando') return;
  F.ia = im; F.iaUrl = it.escena; F.iaDe = 'guardada'; if (F.abierto) pintar();
}
on('fl-ia-guardada', () => usarGuardada());
on('fl-ia-subir', (d, el) => {
  const f = el.files && el.files[0]; if (!f) return; if (!/^image\//.test(f.type)) { toast('Elegí una imagen'); return; }
  const url = URL.createObjectURL(f), x = new Image();
  x.onload = () => { F.fotoSubida = x; F.iaErr = ''; F.iaSubir = false; pintar(); acts_ia(); };
  x.onerror = () => { toast('No se pudo leer esa imagen'); }; x.src = url;
});
const acts_ia = () => { const b = document.querySelector('[data-act=fl-ia]'); if (b) b.click(); };
on('fl-ia-bajar', () => { if (!F.iaUrl) return; const a = document.createElement('a'); a.href = F.iaUrl; if (!/^data:/.test(F.iaUrl)) { a.target = '_blank'; a.rel = 'noopener'; } a.download = 'foto-ia-' + (F.items[0].nombre || 'producto').normalize('NFD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 30) + (/image\/jpe?g/.test(F.iaUrl.slice(0, 30)) ? '.jpg' : '.png'); document.body.appendChild(a); a.click(); a.remove(); toast('Foto guardada ✓'); });
on('fl-ia-quitar', () => { F.ia = null; F.iaUrl = ''; F.iaDe = ''; pintar(); });

/* ---------- v2.46 · ficha del flyer: notas del perfume o 3 beneficios ---------- */
const ETQ_NOTAS = ['Salida', 'Corazón', 'Fondo'];
function fichaHtml() {
  const f = F.ficha, notas = F.fiTipo === 'notas', c = F.iaCfg || {}, ocupado = F.fiEstado === 'creando', sirve = CON_FICHA.includes(F.estilo);
  const tit = f ? `${f.tipo === 'notas' ? 'Notas del perfume' : 'Beneficios'} en el flyer (${f.L.length})` : 'Sumar notas o beneficios al flyer';
  const campos = [0, 1, 2].map(i => `<label class="fl-fi-c">${notas ? `<small>${ETQ_NOTAS[i]}</small>` : `<small>${i + 1}</small>`}<input class="fi" data-input="fl-fi" data-i="${i}" maxlength="60" value="${esc(F.fiVals[i] || '')}" placeholder="${notas ? ['bergamota, limón', 'jazmín, rosa', 'vainilla, ámbar'][i] : ['Hidrata 24 h', 'Textura liviana', 'Apto piel sensible'][i]}" aria-label="${notas ? 'Nota de ' + ETQ_NOTAS[i].toLowerCase() : 'Beneficio ' + (i + 1)}"></label>`).join('');
  return `<details class="fl-fi"${F.fiAb ? ' open' : ''}><summary data-act="fl-fiab">${tit}</summary>
    <div class="fl-chips">${[['beneficios', 'Beneficios'], ['notas', 'Notas del perfume']].map(([v, t]) => `<button type="button" class="pill ${F.fiTipo === v ? 'on' : ''}" data-act="fl-fitipo" data-v="${v}" aria-pressed="${F.fiTipo === v}">${t}</button>`).join('')}</div>
    <div class="fl-fi-cs">${campos}</div>
    ${!notas && c.sugerir ? `<button type="button" class="btn btn-s btn-sm" data-act="fl-fiia" ${ocupado ? 'disabled' : ''}>${ocupado ? '<span class="spin"></span> Pensando…' : 'Sugerir 3 beneficios con IA'}</button>` : ''}
    ${F.fiErr ? `<div class="err-box" style="margin-top:6px">${esc(F.fiErr)}</div>` : ''}
    <p class="hint">${sirve ? (notas ? 'Salen de la descripción (o del catálogo). ' : '') + 'Dejalos vacíos y el flyer queda limpio, sin íconos.' : 'Se ven en los estilos Editorial, Lujo Oscuro y Catálogo Limpio.'}</p>
    <p class="hint" id="fl-fi-nota" role="status"></p>
  </details>`;
}
function fichaInicial() {
  const it = F.items[0], a = it ? fichaAuto(it, lookDe()) : null;
  F.ficha = a; F.fiTipo = a ? a.tipo : esPerfume(it, lookDe()) ? 'notas' : 'beneficios';
  F.fiVals = ['', '', '']; if (a) a.L.forEach((x, i) => { const k = a.tipo === 'notas' ? ETQ_NOTAS.indexOf(x.k) : i; if (k >= 0) F.fiVals[k] = x.v; });
  F.fiEdit = false; F.fiErr = ''; F.fiEstado = '';
}
// el panel completa la descripción (del catálogo maestro) después de abrir: si todavía no se tocó la ficha, se arma con eso
export function completarDesc(i, desc) {
  const it = F.items[i]; if (!F.abierto || !it || it.desc || !desc) return;
  it.desc = desc; if (F.fiEdit || F.items.length !== 1) return; fichaInicial(); if (F.ficha) pintar();
}
on('fl-fiab', (d, el) => { F.fiAb = !el.parentElement.open; });
on('fl-fitipo', d => { F.fiTipo = d.v === 'notas' ? 'notas' : 'beneficios'; F.ficha = fichaManual(F.fiTipo, F.fiVals); F.fiEdit = true; F.fiAb = true; pintar(); });
on('fl-fi', (d, el) => { F.fiVals[+d.i] = el.value; F.fiEdit = true; F.ficha = fichaManual(F.fiTipo, F.fiVals); redibujar(); });
on('fl-fiia', async () => {
  const c = F.iaCfg, it = F.items[0]; if (!c || !c.sugerir || !it || F.fiEstado === 'creando') return;
  F.fiEstado = 'creando'; F.fiErr = ''; F.fiAb = true; pintar();
  try {
    const d = await c.sugerir({ nombre: it.nombre, marca: it.marca || '', categoria: it.categoria || '', actual: it.desc || '' });
    const L = (d && d.beneficios || []).slice(0, 3); if (L.length < 2) throw new Error('No salieron beneficios útiles. Escribilos vos o probá de nuevo.');
    F.fiTipo = 'beneficios'; F.fiVals = [0, 1, 2].map(i => L[i] || ''); F.fiEdit = true; F.ficha = fichaManual('beneficios', F.fiVals);
  } catch (e) { F.fiErr = e.message || 'No se pudo sugerir.'; }
  F.fiEstado = ''; if (F.abierto) pintar();
});
on('fl-look', d => { F.look = d.v; store.set('fly:look', d.v); pintar(); });
on('fl-tab', d => { F.tab = d.v === 'video' ? 'video' : 'img'; pintar(); });

/* ---------- v2.37 · Shorts 9:16 (v2.50: de 8 s, animados o con IA) ---------- */
const MOVS = { giro: { n: 'Giro lento', ico: '', desc: 'La cámara rodea el producto con luz de estudio.' },
  acerca: { n: 'Acercamiento', ico: '', desc: 'La cámara se acerca despacio, con reflejos.' },
  ambiente: { n: 'Ambiente', ico: '', desc: '' } };
const AMB = { lujo: 'bruma y pétalos', beauty: 'gotas de agua', moda: 'tela con brisa', urbano: 'neón y humo', tech: 'luces LED', gourmet: 'vapor y luz cálida',
  hogar: 'luz de mañana', industrial: 'chispas', kids: 'burbujas y confeti', natural: 'hojas y sol', creativo: 'papeles que flotan', estudio: 'luces suaves' };
const puedeIA = () => !!(F.iaCfg && F.iaCfg.videoIA && F.items.length === 1 && F.items[0].id);
const mmss = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
function cuposTxt() {
  const k = F.vid.cupos && F.vid.cupos.video; if (!k) return '';
  if (F.vid.cupos.plan === 'prueba') return k.quedan > 0 ? `En la prueba tenés ${k.max_mes === 1 ? '1 video con IA' : k.max_mes + ' videos con IA'}.` : 'Ya usaste el video con IA de la prueba.';
  return k.quedan > 0 ? `Te quedan <b>${k.max_mes - k.mes}</b> de ${k.max_mes} este mes${k.max_dia - k.hoy < k.max_mes - k.mes ? ` (hoy, ${Math.max(0, k.max_dia - k.hoy)})` : ''}.` : k.mes >= k.max_mes ? `Usaste los ${k.max_mes} del mes: se liberan a los 30 días de cada uno.` : 'Por hoy llegaste al máximo: mañana seguimos.';
}
function videoIAHtml() {
  const V = F.vid, it = F.items[0], look = lookDe(), ocupado = !!V.iaEst, seg = V.iaT0 ? Math.round((Date.now() - V.iaT0) / 1000) : 0;
  if (!it.img && !it.escena && !F.ia) return '<p class="hint">Para animarlo con IA, el producto necesita una foto.</p>';
  return `<div class="fg"><span class="flabel">Movimiento</span><div class="fl-cards fl-cards-v">${Object.entries(MOVS).map(([k, m]) => `<button type="button" class="fl-card ${V.mov === k ? 'on' : ''}" data-act="fl-vmov" data-v="${k}" aria-pressed="${V.mov === k}" ${ocupado ? 'disabled' : ''}><b>${esc(m.n)}</b><small>${esc(m.desc || `Efectos de ${LOOKS[look].n}: ${AMB[look] || AMB.estudio}.`)}</small></button>`).join('')}</div></div>
    <p class="hint">6 s de tu producto en movimiento + 2 s de cierre con tu precio y tu logo. Tarda 1 o 2 minutos.</p>
    ${F.ia ? '<p class="hint fl-iaok">Parte de tu escena IA: queda más profesional.</p>' : F.iaCfg.foto ? '<p class="hint">Tip: para que quede más profesional, primero transformá la foto con IA en la pestaña <b>Flyer</b> (usa 1 foto IA): el video parte de esa escena.</p>' : ''}
    ${V.cupos ? `<p class="hint fl-cupo">${cuposTxt()}</p>` : ''}
    ${V.err ? `<div class="err-box">${esc(V.err)}</div>` : ''}
    ${V.res ? `<div class="ok-box fl-vok">Video con IA listo (8 s, .${V.res.ext}).</div>` : ''}
    <div class="stack">${V.iaEst === 'armando' ? '<button class="btn btn-p" disabled><span class="spin"></span> Armando el cierre…</button>'
      : ocupado ? `<button class="btn btn-p" disabled><span class="spin"></span> Creando tu video… <span id="fl-viat">${mmss(seg)}</span></button><small class="muted">Podés cerrar el estudio: sigue haciéndose y lo retomás al volver.</small>`
      : V.res ? `<button class="btn btn-wa" data-act="fl-vcomp">Compartir el video</button><button class="btn btn-s" data-act="fl-vbajar">Descargar video</button><button class="btn btn-s" data-act="fl-viacrear">Crear otro</button>`
      : `<button class="btn btn-p" data-act="fl-viacrear">Crear video con IA</button>`}
      <button class="btn btn-s" data-act="fl-cerrar">Cerrar</button></div>`;
}
function videoHtml(chips) {
  const V = F.vid, c = F.iaCfg, fmtOk = !!formatoVideo(), ocupado = V.prog > 0 && V.prog < 1, est = VIDEOS[V.estilo], ia = V.modo === 'ia' && puedeIA();
  const modos = c && c.video ? `<div class="fl-modo" role="group" aria-label="Tipo de video">${[['anim', 'Animado', 'gratis, al instante'], ['ia', 'Con IA', 'movimiento real']].map(([k, t, s]) => `<button type="button" class="${(ia ? 'ia' : 'anim') === k ? 'on' : ''}" data-act="fl-vmodo" data-v="${k}" aria-pressed="${(ia ? 'ia' : 'anim') === k}" ${ocupado || V.iaEst ? 'disabled' : ''}><b>${t}</b><small>${s}</small></button>`).join('')}</div>` : '';
  const prev = ia ? `<div class="fl-prev">${V.res && V.url ? `<video class="fl-vres" src="${esc(V.url)}" autoplay loop muted playsinline controls aria-label="Video con IA"></video>`
      : `<div class="fl-vstill">${V.cuadro ? `<img src="${esc(V.cuadro)}" alt="Foto de partida del video">` : '<div class="fl-vph" aria-hidden="true"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg></div>'}${V.iaEst ? `<div class="fl-vover"><span class="spin"></span><b>${V.iaEst === 'armando' ? 'Armando el cierre…' : 'La IA está animando tu producto…'}</b></div>` : ''}</div>`}
      <p class="hint">${V.res ? 'Así queda: 8 s, listo para Estados, Reels y TikTok.' : 'Esta es la foto que la IA va a animar.'}</p>${V.iaEst === 'armando' ? `<div class="fl-barra"><i style="width:${Math.round((V.prog2 || 0) * 100)}%"></i></div>` : ''}</div>`
    : `<div class="fl-prev"><canvas id="fl-video" width="${VW}" height="${VH}" role="img" aria-label="Vista previa del video"></canvas>
      <p class="hint">${ocupado ? `<b>Grabando… ${Math.round(V.prog * V.seg)} de ${V.seg} s.</b> No cambies de pestaña.` : 'Vista previa en movimiento.'}</p>${ocupado ? `<div class="fl-barra"><i style="width:${Math.round(V.prog * 100)}%"></i></div>` : ''}</div>`;
  return `<div class="fl-grid">${prev}
    <div class="fl-ctrl">
      ${modos}
      ${V.modo === 'ia' && !puedeIA() ? `<p class="hint">${c && c.videoIA ? 'El video con IA es de un producto por vez: abrí el estudio con uno solo.' : 'El video con IA es desde el plan <b>Pro</b>.'}</p>` : ''}
      ${ia ? videoIAHtml() : `
      <div class="fg"><span class="flabel">Elegí un estilo</span><div class="fl-cards fl-cards-v">${COD_VIDEO.map(k => `<button type="button" class="fl-card ${V.estilo === k ? 'on' : ''}" data-act="fl-vest" data-v="${k}" aria-pressed="${V.estilo === k}"><b>${esc(VIDEOS[k].n)}</b><small>${esc(VIDEOS[k].desc)}</small></button>`).join('')}</div></div>
      ${DURACIONES.length > 1 ? `<div class="fg"><span class="flabel">Duración</span><div class="fl-dur" role="group" aria-label="Duración">${DURACIONES.map(n => `<button type="button" class="${V.seg === n ? 'on' : ''}" data-act="fl-vseg" data-v="${n}" aria-pressed="${V.seg === n}">${n}s</button>`).join('')}</div></div>` : ''}
      ${F.ia && F.items.length === 1 ? '<p class="hint fl-iaok">Usa tu foto transformada con IA, a pantalla completa.</p>' : c.foto && F.items.length === 1 ? '<p class="hint">Tip: con <b>Transformar foto con IA</b> (pestaña Flyer) el video usa la escena a pantalla completa.</p>' : ''}
      ${V.err ? `<div class="err-box">${esc(V.err)}</div>` : ''}
      ${V.res ? `<div class="ok-box fl-vok">Video listo (${V.seg} s, .${V.res.ext}).</div>` : ''}
      <div class="stack">${!c.video ? `<p class="hint">Crear el video es desde el plan <b>Pro</b>.</p>`
        : !fmtOk ? '<p class="hint">Este navegador no puede crear videos. Probá con Chrome actualizado.</p>'
        : V.res ? `<button class="btn btn-wa" data-act="fl-vcomp">Compartir el video</button><button class="btn btn-s" data-act="fl-vbajar">Descargar video</button><button class="btn btn-s" data-act="fl-vgrabar">Crear de nuevo</button>`
        : `<button class="btn btn-p" data-act="fl-vgrabar" ${ocupado ? 'disabled' : ''}>${ocupado ? '<span class="spin"></span> Grabando…' : `Crear video (tarda ${V.seg} s)`}</button>`}
        <button class="btn btn-s" data-act="fl-cerrar">Cerrar</button></div>
      <details class="fl-av"${F.avV ? ' open' : ''}><summary data-act="fl-avv">Personalizar estética, etiqueta o código</summary>
        <div class="fg"><span class="flabel">Estética</span><div class="fl-chips">${chips('fl-look', [['auto', 'Auto: ' + LOOKS[lookAuto(F.rubro, F.items)].n], ...Object.entries(LOOKS).map(([k, L]) => [k, L.n])], F.look)}</div></div>
        <div class="fg"><span class="flabel">Etiqueta</span><div class="fl-chips">${chips('fl-badge', [...BADGES.map(b => [b, b]), ['', 'Sin etiqueta']], F.badge)}</div></div>
        <div class="fg"><span class="flabel">Código de video</span><input class="fi fl-cod" id="fl-vcod" placeholder="/detail-closeup, /retail-commercial, /tabletop-ad, /unboxing" data-input="fl-vcod" aria-label="Código de estilo de video" autocomplete="off" autocapitalize="none" value="${esc(V.cod)}"></div>
        <div class="fg"><span class="flabel">Prompt para una IA de video <small class="muted">(Veo, Sora, Kling…)</small></span><textarea class="fi" id="fl-vprompt" rows="5" readonly aria-label="Prompt para IA de video">${esc(promptVideo(V.estilo, lookDe(), F.items, V.seg))}</textarea><button type="button" class="btn btn-s btn-sm" data-act="fl-vprompt">Copiar prompt</button></div>
      </details>`}
    </div></div>`;
}
// ---- v2.50 · video con IA ----
function cargarCupos(forzar) {
  const c = F.iaCfg; if (!c || !c.cupos || (F.vid.cupos && !forzar)) return;
  c.cupos().then(r => { if (r && r.video) { F.vid.cupos = r; if (F.abierto && F.tab === 'video') pintar(); } }).catch(() => { });
}
const colorVideo = () => F.marca && HEX.test(F.marca.color || '') ? F.marca.color : LOOKS[lookDe()].color;
async function prepararIA() {
  cargarCupos();
  if (F.vid.iaEst === 'generando' && !F.vid.poll) esperarVideo();
  if (F.vid.cuadro || F.vid.res) return;
  const it = F.items[0], img = await cargar(it.img);
  if (!F.abierto || F.items[0] !== it) return;
  F.vid.cuadro = cuadroInicial({ escena: F.ia || null, img, color: colorVideo() }); if (F.tab === 'video' && F.vid.modo === 'ia') pintar();
}
on('fl-vmodo', d => { if (F.vid.iaEst || (F.vid.prog > 0 && F.vid.prog < 1)) return; F.vid.modo = d.v === 'ia' ? 'ia' : 'anim'; nuevoVideo(); pintar(); });
on('fl-vmov', d => { if (F.vid.iaEst || !MOVS[d.v]) return; F.vid.mov = d.v; store.set('fly:vmov', d.v); nuevoVideo(); pintar(); });
on('fl-viacrear', async () => {
  const c = F.iaCfg, it = F.items[0]; if (!puedeIA() || F.vid.iaEst) return;
  nuevoVideo(); F.vid.iaEst = 'empezando'; F.vid.iaT0 = Date.now(); pintar();
  try {
    const img = await cargar(it.img); if (!F.ia && !img) throw new Error('Para animarlo con IA, el producto necesita una foto.');
    F.vid.cuadro = cuadroInicial({ escena: F.ia || null, img, color: colorVideo() });
    const d = await c.videoEmpezar({ producto: it.id, imagen: F.vid.cuadro, mov: F.vid.mov, look: lookDe() });
    Object.assign(F.vid, { job: d.job, iaEst: 'generando', iaT0: Date.now() });
    if (F.vid.cupos && F.vid.cupos.video) { F.vid.cupos.video.mes++; F.vid.cupos.video.hoy++; F.vid.cupos.video.quedan = Math.max(0, Number(d.quedan) || 0); }
    store.set('fly:vjob', { job: d.job, prod: it.id, t: Date.now() });
    if (F.abierto) pintar(); esperarVideo();
  } catch (e) { F.vid.iaEst = ''; F.vid.err = e.message || 'No se pudo empezar el video.'; if (F.abierto) pintar(); }
});
async function esperarVideo() {
  const job = F.vid.job; if (!job || F.vid.poll) return; F.vid.poll = true;
  const reloj = setInterval(() => { const el = document.getElementById('fl-viat'); if (el && F.vid.iaT0) el.textContent = mmss((Date.now() - F.vid.iaT0) / 1000); }, 1000);
  try {
    while (F.vid.job === job && F.vid.iaEst === 'generando') {
      await new Promise(r => setTimeout(r, ESPERA_VIDEO));
      if (F.vid.job !== job || !F.abierto) return;   // se cerró el estudio: se retoma al volver
      let d; try { d = await F.iaCfg.videoEstado(job); }
      catch (e) { store.set('fly:vjob', null); F.vid.iaEst = ''; F.vid.job = ''; F.vid.err = e.message || 'No se pudo crear el video.'; cargarCupos(true); if (F.abierto) pintar(); return; }
      if (d && d.estado === 'listo' && d.blob) { store.set('fly:vjob', null); await armarVideo(d.blob); return; }
    }
  } finally { clearInterval(reloj); F.vid.poll = false; }
}
async function armarVideo(blob) {
  F.vid.iaEst = 'armando'; F.vid.prog2 = 0; if (F.abierto) pintar();
  try {
    await fuentes(); const V = await datosVideo(), x = V.its[0]; let ult = 0;
    F.vid.res = await componer(blob, { nombre: x.nombre, precio: x.precio, pre: x.pre, antes: x.antes, logo: V.logo, marca: V.marca, color: V.color, badge: F.badge }, p => {
      F.vid.prog2 = p; if (p - ult > 0.08) { ult = p; const b = document.querySelector('.fl-prev .fl-barra i'); if (b) b.style.width = Math.round(p * 100) + '%'; } });
    if (F.vid.url) URL.revokeObjectURL(F.vid.url); F.vid.url = URL.createObjectURL(F.vid.res.blob); toast('Video con IA listo');
  } catch (e) { F.vid.err = e.message || 'No se pudo armar el video.'; }
  F.vid.iaEst = ''; F.vid.job = ''; if (F.abierto) pintar();
}
on('fl-avv', (d, el) => { F.avV = !el.parentElement.open; });
async function datosVideo() {
  const its = F.items.slice(0, 4), ims = await Promise.all(its.map(it => cargar(it.img)));
  const logo = F.marca ? await cargar(F.marca.logo) : null, col = F.marca && HEX.test(F.marca.color || '') ? F.marca.color : LOOKS[lookDe()].color;
  return { its: its.map(it => { const pr = precioDe(it); return { nombre: it.nombre, emoji: it.emoji, precio: pr.p, pre: pr.pre, antes: antesDe(it), pct: it.pct }; }), ims,
    ia: its.length === 1 ? F.ia : null, logo, marca: F.marca, color: col, estilo: F.vid.estilo, seg: F.vid.seg, badge: F.badge, fam: { t: TIPOS[tipoDeLook(lookDe())], p: TIPOS.sans } };
}
async function arrancarPrevia() {
  if (F.vid.modo === 'ia' && puedeIA()) { parar(); prepararIA(); return; }
  await fuentes(); const V = await datosVideo(), c = document.getElementById('fl-video'); if (c && F.tab === 'video' && !(F.vid.prog > 0 && F.vid.prog < 1)) previa(c, V);
}
const nuevoVideo = () => { F.vid.res = null; F.vid.err = ''; if (F.vid.url) { URL.revokeObjectURL(F.vid.url); F.vid.url = ''; } };
const ESPERA_VIDEO = 6000;
on('fl-vest', d => { F.vid.estilo = d.v; F.vid.cod = ''; nuevoVideo(); store.set('fly:vest', d.v); pintar(); });
on('fl-vcod', (d, el) => { F.vid.cod = el.value; const k = videoDeCodigo(el.value); if (!k || k === F.vid.estilo) return; F.vid.estilo = k; nuevoVideo(); F.avV = true; pintar(); const i = document.getElementById('fl-vcod'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } });
on('fl-vseg', d => { F.vid.seg = DURACIONES.includes(+d.v) ? +d.v : 10; nuevoVideo(); pintar(); });
on('fl-vprompt', () => { const t = document.getElementById('fl-vprompt'); if (t) { copiar(t.value); try { t.select(); } catch (e) { } } });
on('fl-vgrabar', async () => {
  if (!F.iaCfg || !F.iaCfg.video || (F.vid.prog > 0 && F.vid.prog < 1)) return;
  await fuentes(); const V = await datosVideo(); F.vid.res = null; F.vid.err = ''; F.vid.prog = 0.001; pintar(); parar();
  const c = document.getElementById('fl-video'); let ult = 0;
  try { F.vid.res = await grabar(c, V, p => { F.vid.prog = p; if (p - ult > 0.1) { ult = p; const h = c.parentElement.querySelector('.hint'); if (h) h.innerHTML = `<b>Grabando… ${Math.round(p * V.seg)} de ${V.seg} s.</b> No cambies de pestaña.`; const b = c.parentElement.querySelector('.fl-barra i'); if (b) b.style.width = Math.round(p * 100) + '%'; } }); toast('Video listo'); }
  catch (e) { F.vid.err = e.message || 'No se pudo crear el video.'; }
  F.vid.prog = 0; if (F.abierto) pintar();
});
const nombreVideo = () => 'video-' + (F.items[0].nombre || 'producto').normalize('NFD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 30) + '.' + F.vid.res.ext;
function bajarVideo() { const a = document.createElement('a'); a.href = URL.createObjectURL(F.vid.res.blob); a.download = nombreVideo(); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000); }
on('fl-vbajar', () => { if (F.vid.res) { bajarVideo(); toast('Video descargado ✓'); } });
on('fl-vcomp', async () => {
  if (!F.vid.res) return; const f = new File([F.vid.res.blob], nombreVideo(), { type: F.vid.res.tipo });
  try { if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  bajarVideo(); toast('Tu navegador no comparte videos directo: lo descargamos. Subilo a tu Estado o historia.');
});

// cfg: { modo, items:[{nombre, img, emoji, precio, escalas:{cantidad: precio}|null, min}], marca:{nombre, logo, color, url, wsp}, badge }
export function abrirFlyer(cfg) {
  const items = (cfg.items || []).filter(Boolean).slice(0, 4); if (!items.length) { toast('Elegí al menos un producto'); return; }
  F.abierto = true; F.modo = cfg.modo || 'reventa'; F.items = items.map(i => ({ ...i }));
  F.marca = F.modo === 'comercio' ? cfg.marca || null : null;   // en marca blanca los datos del comercio ni siquiera entran al estudio
  F.puedeEscalas = F.modo === 'comercio' && items.some(i => hayEsc(i.escalas));
  F.precios = F.puedeEscalas ? 'escalas' : 'unico';
  F.badge = cfg.badge !== undefined && (cfg.badge === '' || BADGES.includes(cfg.badge)) ? cfg.badge : BADGES[0];
  F.cod = '';
  // v2.37: rubro para la estética, y en el panel la foto con IA y los videos (cfg.ia = { foto, video, crear })
  F.rubro = cfg.rubro || 'otro'; F.iaCfg = F.modo === 'comercio' && cfg.ia ? cfg.ia : null; F.tab = 'img'; F.ia = null; F.iaEstado = ''; F.iaErr = '';
  F.look = store.get('fly:look', 'auto'); if (F.look !== 'auto' && !LOOKS[F.look]) F.look = 'auto';
  if (F.vid.url) URL.revokeObjectURL(F.vid.url);
  F.vid = { estilo: VIDEOS[store.get('fly:vest', '')] ? store.get('fly:vest', '') : 'retail-commercial', seg: 8, cod: '', prog: 0, res: null, err: '',
    modo: 'anim', mov: MOVS[store.get('fly:vmov', '')] ? store.get('fly:vmov', '') : 'giro', iaEst: '', job: '', cupos: null, cuadro: '', url: '', poll: false };
  // v2.50: si quedó un video con IA haciéndose para este producto (se cerró el estudio), se retoma al abrir la pestaña Video
  const pj = store.get('fly:vjob', null);
  if (F.iaCfg && F.iaCfg.videoIA && items.length === 1 && pj && pj.prod === items[0].id && Date.now() - pj.t < 8 * 60e3) Object.assign(F.vid, { modo: 'ia', job: pj.job, iaEst: 'generando', iaT0: pj.t });
  F.estilo = estiloInicial(); F.av = false; F.avV = false; F.fotoSubida = null; F.iaUrl = ''; F.iaSubir = false; F.iaDe = ''; F.iaGuardando = false; F.iaGuardaErr = '';
  F.fiAb = false; fichaInicial();
  const g = store.get('fly:pie', null); F.pie = { nombre: g && typeof g.nombre === 'string' ? g.nombre.slice(0, 40) : '', wsp: g && typeof g.wsp === 'string' ? g.wsp.slice(0, 24) : '' };
  pintar();
  if (F.iaCfg && F.items.length === 1 && F.items[0].escena) usarGuardada();   // v2.46: la escena IA guardada sale sola
}
export const flyerAbierto = () => F.abierto;
const cerrar = () => { if ((F.vid.prog > 0 && F.vid.prog < 1) || F.vid.iaEst === 'armando') return; F.abierto = false; pintar(); };
on('fl-cerrar', cerrar);
on('fl-bg', (d, b, e) => { if (e.target === b) cerrar(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && F.abierto) cerrar(); });
on('fl-estilo', d => { F.estilo = d.v; F.cod = ''; store.set('fly:estilo2', d.v); pintar(); });
on('fl-cod', (d, el) => {
  F.cod = el.value; const k = codigoAEstilo(el.value); if (!k || k === F.estilo) return;
  F.estilo = k; store.set('fly:estilo2', k); F.av = true; pintar();
  const i = document.getElementById('fl-cod'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
});
on('fl-prompt', () => { const t = document.getElementById('fl-prompt'); if (!t) return; copiar(t.value); try { t.select(); } catch (e) { } });
on('fl-badge', d => { F.badge = d.v; F.vid.res = null; pintar(); });
on('fl-precios', d => { F.precios = d.v; pintar(); });
on('fl-precio', (d, el) => { const it = F.items[+d.i]; if (it) { it.precio = num(String(el.value).replace(/\D/g, '')); redibujar(); } });
on('fl-pie', (d, el) => { F.pie[d.k] = el.value; store.set('fly:pie', F.pie); redibujar(); });

const aBlob = () => new Promise((res, rej) => { const c = document.getElementById('fl-canvas'); try { c.toBlob(b => b ? res(b) : rej(new Error('sin imagen')), 'image/png'); } catch (e) { rej(e); } });
const nombreArchivo = () => 'flyer-' + (F.items[0].nombre || 'producto').normalize('NFD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 30) + '.png';
function bajar(blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombreArchivo(); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
on('fl-bajar', async () => { try { await dibujar(document.getElementById('fl-canvas')); bajar(await aBlob()); toast('Imagen descargada ✓'); } catch (e) { toast('No se pudo generar la imagen. Probá con otro navegador.'); } });
on('fl-compartir', async () => {
  let blob; try { await dibujar(document.getElementById('fl-canvas')); blob = await aBlob(); } catch (e) { toast('No se pudo generar la imagen. Probá con otro navegador.'); return; }
  const f = new File([blob], nombreArchivo(), { type: 'image/png' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  bajar(blob); toast('Tu navegador no comparte imágenes directo: la descargamos. Subila a tu Estado o historia.');
});
