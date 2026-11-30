// v2.46 · Ficha editorial del flyer: las notas de un perfume (Salida · Corazón · Fondo) o hasta 3 beneficios con su
// ícono, sacados de la descripción del producto (o del catálogo maestro). Si no hay nada que decir, no se dibuja nada:
// el flyer queda limpio (producto, nombre y precio), nunca con íconos vacíos.
// Los íconos son vectores dibujados en el canvas (gota, brillo, escudo, rayo, hoja, reloj, check): nada de imágenes de afuera.

const sinAcento = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu;
const NOTA = /^(?:notas?\s+(?:de\s+)?)?(salida|coraz[oó]n|fondo|base|top|heart|cabeza)\s*:\s*(.+)$/i;
const ETQ = { salida: 'Salida', top: 'Salida', cabeza: 'Salida', corazon: 'Corazón', heart: 'Corazón', fondo: 'Fondo', base: 'Fondo' };
const MAX = 34;   // lo que entra en 2 renglones de una columna
const CONECTOR = /\s+(de|del|y|e|o|con|para|el|la|los|las|a|al|en|sin|por|que|tu|su|sus|tus)$/i;

// la descripción en pedazos: renglones, y dentro de cada renglón lo separado por " · ", " • ", " | " o " — "
export function pedazos(desc) {
  return String(desc || '').replace(/\r/g, '').split('\n')
    .flatMap(l => l.split(/\s+[·•|]\s+|\s+[—–]\s+|^\s*[•·\-*✓✔✅]\s*|(?<=[.;])\s+(?=notas?\s+de\s)/i))
    .map(x => x.replace(EMOJI, '').replace(/^[\s•·\-*✓✔✅]+/, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
}
// "Salida: mandarina, bergamota y pomelo · Corazón: … · Fondo: …" → [{k:'Salida', v:'mandarina, bergamota y pomelo'}, …]
export function notasDe(desc) {
  const out = [], visto = new Set();
  for (const s of pedazos(desc)) {
    const m = NOTA.exec(s); if (!m) continue;
    const k = ETQ[sinAcento(m[1])]; if (!k || visto.has(k)) continue;
    visto.add(k); out.push({ k, v: m[2].replace(/[.;]+$/, '').trim() });
  }
  const orden = ['Salida', 'Corazón', 'Fondo'];
  return out.sort((a, b) => orden.indexOf(a.k) - orden.indexOf(b.k)).slice(0, 3);
}
// una frase corta que entre en la columna: corta en la coma o en "y"/"con"/"para", o en la última palabra que entra
export function corto(s, max = MAX) {
  s = String(s || '').replace(/[.!;:]+$/, '').trim(); if (s.length <= max) return s;
  const m = /^(.{10,}?)(?:,|\s+y\s+|\s+con\s+|\s+para\s+|\s+que\s+)/.exec(s);
  if (m && m[1].length <= max) return m[1].trim();
  let t = s.slice(0, max + 1).replace(/\s+\S*$/, '');
  while (CONECTOR.test(t)) t = t.replace(CONECTOR, '');
  return t.length >= 8 ? t : '';
}
const JUNK = /\$|precio|env[ií]o|stock|https?:|www\.|\.com|whats|consult|unidades?\s+m[ií]nim|por mayor|insp\.?\s|inspirad|\bped[ií](lo|la|los|las)?\b|compr[aá]|aprovech|escrib|oferta|descuento|promo|lleg[oó]|ingreso/i;
// hasta 3 beneficios: viñetas o pedazos cortos de la descripción (sin repetir el nombre del producto ni hablar de precios)
export function beneficiosDe(desc, nombre) {
  const nom = new Set((sinAcento(nombre).match(/[a-z0-9]{3,}/g) || []));
  const out = [];
  for (const s0 of pedazos(desc)) {
    if (out.length >= 3) break;
    if (NOTA.test(s0) || JUNK.test(s0) || s0.length < 4) continue;
    const s = /^notas?\s*:/i.test(s0) ? '' : s0; if (!s) continue;
    if (s.length > 90) continue;   // un párrafo, no un beneficio
    const pal = sinAcento(s).match(/[a-z0-9]{3,}/g) || [];
    if (pal.length && pal.every(p => nom.has(p))) continue;   // "Body Splash 250ml": repite el nombre
    const c = corto(s, 28); if (!c || out.some(x => sinAcento(x) === sinAcento(c))) continue;
    out.push(c.charAt(0).toUpperCase() + c.slice(1));
  }
  return out;
}
// "Notas: ámbar gris, azafrán, resina de abeto y cedro" (una sola lista) → 3 notas sueltas, con la gota
export function listaNotas(desc) {
  const s = pedazos(desc).find(x => /^notas?(\s+olfativas)?\s*:/i.test(x)); if (!s) return [];
  return s.replace(/^[^:]+:\s*/, '').split(/,\s*|\s+y\s+/).map(x => x.trim()).filter(x => x.length >= 3 && x.length <= MAX).slice(0, 3).map(x => x.charAt(0).toUpperCase() + x.slice(1));
}
const PERFUME = /perfum|fragan|eau de|\bedp\b|\bedt\b|parfum|colonia|body splash|body mist|extrait|\boud\b|lattafa|armaf|maison|afnan|rasasi/i;
export const esPerfume = (it, look) => PERFUME.test(String(it && it.nombre || '') + ' ' + String(it && it.categoria || '')) || (look === 'lujo' && /notas?|salida|coraz/i.test(String(it && it.desc || '')));

// el ícono de cada beneficio, por sus palabras
const ICONOS = [
  ['reloj', /duraci|dura\b|durar|hora|\b\d+\s*h\b|larga|bateri|mah\b|autonom|todo el d[ií]a/],
  ['rayo', /rapid|carga|potenc|energ|watt|\b\d+\s*w\b|turbo|usb|bluetooth|inalambr|veloc|intens/],
  ['gota', /hidrat|agua|humect|serum|aceite|liquid|nutri|crema|gel|piel|fragan|aroma|perfum|notas?/],
  ['brillo', /brill|lumin|glow|ilumin|radiant|aclara|manchas|lujo|premium|elegan|exclusiv/],
  ['hoja', /natural|vegan|organ|hierb|plant|aloe|te verde|fresc|cruelty|eco|biodegrad/],
  ['escudo', /protec|garant|resist|segur|barrera|antibac|impermeab|durab|original|testead|dermatol|hipoaler|repara|firmeza|calidad/],
];
export const iconoDe = s => { const t = sinAcento(s); const m = ICONOS.find(([, r]) => r.test(t)); return m ? m[0] : 'check'; };

// la ficha que sale sola de un producto: { tipo: 'notas' | 'beneficios', L: [{ k, v, ico }] } o null (flyer limpio)
export function fichaAuto(it, look) {
  const d = String(it && it.desc || '');
  const n = notasDe(d);
  if (n.length >= 2) return { tipo: 'notas', L: n.map(x => ({ ...x, ico: 'gota' })) };
  const b = beneficiosDe(d, it && it.nombre);
  if (b.length >= 2) return { tipo: 'beneficios', L: b.map(v => ({ k: '', v, ico: iconoDe(v) })) };
  const ln = listaNotas(d);
  if (ln.length >= 2) return { tipo: 'beneficios', L: ln.map(v => ({ k: '', v, ico: 'gota' })) };
  return null;
}
// lo que escribió el comercio en los 3 campos (vacíos = no va)
export function fichaManual(tipo, vals) {
  const K = ['Salida', 'Corazón', 'Fondo'];
  const L = (vals || []).map((v, i) => ({ k: tipo === 'notas' ? K[i] : '', v: String(v || '').replace(EMOJI, '').replace(/\s+/g, ' ').trim().slice(0, 60), ico: tipo === 'notas' ? 'gota' : iconoDe(v) })).filter(x => x.v);
  return L.length ? { tipo, L } : null;
}

/* ---------- dibujo ---------- */
export function icono(ctx, tipo, cx, cy, r, color) {
  const u = r / 10; ctx.save(); ctx.translate(cx, cy); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = Math.max(2, u * 1.25); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  if (tipo === 'gota') { ctx.moveTo(0, -6 * u); ctx.bezierCurveTo(3.5 * u, -1.5 * u, 5 * u, 1 * u, 5 * u, 2.6 * u); ctx.arc(0, 2.6 * u, 5 * u, 0, Math.PI); ctx.bezierCurveTo(-5 * u, 1 * u, -3.5 * u, -1.5 * u, 0, -6 * u); ctx.stroke(); }
  else if (tipo === 'brillo') { const e = (x, y, R) => { ctx.moveTo(x, y - R); ctx.quadraticCurveTo(x, y, x + R, y); ctx.quadraticCurveTo(x, y, x, y + R); ctx.quadraticCurveTo(x, y, x - R, y); ctx.quadraticCurveTo(x, y, x, y - R); }; e(-1 * u, 0.8 * u, 5.4 * u); e(4 * u, -4 * u, 2.2 * u); ctx.fill(); }
  else if (tipo === 'escudo') { ctx.moveTo(0, -6 * u); ctx.lineTo(5 * u, -4 * u); ctx.lineTo(5 * u, 0); ctx.quadraticCurveTo(5 * u, 4.6 * u, 0, 6.4 * u); ctx.quadraticCurveTo(-5 * u, 4.6 * u, -5 * u, 0); ctx.lineTo(-5 * u, -4 * u); ctx.closePath(); ctx.stroke(); ctx.beginPath(); ctx.moveTo(-2.2 * u, 0.2 * u); ctx.lineTo(-0.4 * u, 2 * u); ctx.lineTo(2.6 * u, -1.6 * u); ctx.stroke(); }
  else if (tipo === 'rayo') { ctx.moveTo(1.2 * u, -6.4 * u); ctx.lineTo(-4 * u, 1 * u); ctx.lineTo(-0.2 * u, 1 * u); ctx.lineTo(-1.2 * u, 6.4 * u); ctx.lineTo(4 * u, -1 * u); ctx.lineTo(0.2 * u, -1 * u); ctx.closePath(); ctx.fill(); }
  else if (tipo === 'hoja') { ctx.moveTo(-5 * u, 5 * u); ctx.quadraticCurveTo(-5.4 * u, -5.4 * u, 5.4 * u, -5.4 * u); ctx.quadraticCurveTo(5.4 * u, 5 * u, -5 * u, 5 * u); ctx.stroke(); ctx.beginPath(); ctx.moveTo(-5 * u, 5 * u); ctx.lineTo(2 * u, -2 * u); ctx.stroke(); }
  else if (tipo === 'reloj') { ctx.arc(0, 0, 5.6 * u, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, -3.2 * u); ctx.lineTo(0, 0); ctx.lineTo(2.6 * u, 1.6 * u); ctx.stroke(); }
  else { ctx.moveTo(-4.4 * u, 0.4 * u); ctx.lineTo(-1.2 * u, 3.6 * u); ctx.lineTo(4.6 * u, -3.4 * u); ctx.stroke(); }
  ctx.restore();
}
// la fila de la ficha: 3 columnas (o 2) entre x0 y x1, desde y; P = paleta del estilo, fam = tipografías
export const ALTO_FICHA = 210;
// la letra más grande con la que el texto entra entero en n renglones (sin "…")
function entra(ctx, K, s, max, n, peso, fam) {
  for (const px of [32, 30, 28, 26]) { const L = K.renglones(ctx, s, px, peso, max, n, fam); if (!L.some(l => l.endsWith('…'))) return { px, L }; }
  return { px: 26, L: K.renglones(ctx, s, 26, peso, max, n, fam) };
}
export function dibujarFicha(ctx, K, f, x0, x1, y, P, fam) {
  if (!f || !f.L || !f.L.length) return 0;
  const n = f.L.length, w = (x1 - x0) / n, ac = P.ac || P.fg;
  ctx.save(); ctx.strokeStyle = P.borde || P.linea || 'rgba(127,127,127,.3)'; ctx.lineWidth = 1.5;
  for (let i = 1; i < n; i++) { ctx.beginPath(); ctx.moveTo(x0 + w * i, y + 18); ctx.lineTo(x0 + w * i, y + ALTO_FICHA - 18); ctx.stroke(); }
  ctx.restore();
  f.L.forEach((it, i) => {
    const cx = x0 + w * i + w / 2;
    if (f.tipo === 'notas') {
      K.txt(ctx, it.k.toUpperCase(), cx, y + 46, { px: 26, peso: 800, color: ac, al: 'center', fam: fam.p });
      ctx.save(); ctx.fillStyle = ac; ctx.fillRect(cx - 18, y + 62, 36, 2); ctx.restore();
      const { px, L } = entra(ctx, K, it.v, w - 30, 3, 600, fam.p);
      L.forEach((l, j) => K.txt(ctx, l, cx, y + 106 + j * px * 1.18, { px, peso: 600, color: P.fg, al: 'center', fam: fam.p, mudo: true }));
      K.F.textos.push(it.k + ': ' + it.v);
    } else {
      const r = 40, cy = y + 52;
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = P.tarjeta || 'rgba(255,255,255,.12)'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = ac; ctx.stroke(); ctx.restore();
      icono(ctx, it.ico, cx, cy, r * 0.62, ac);
      const { px, L } = entra(ctx, K, it.v, w - 26, 2, 700, fam.p);
      L.forEach((l, j) => K.txt(ctx, l, cx, y + 136 + j * px * 1.18, { px, peso: 700, color: P.fg, al: 'center', fam: fam.p, mudo: true }));
      K.F.textos.push(it.v);
    }
  });
  return ALTO_FICHA;
}
