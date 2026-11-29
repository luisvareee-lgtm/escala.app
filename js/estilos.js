// v2.41 · Estilos de lujo por rubro (16), hero interactivo, banners de categoría automáticos y carrusel de destacados.
// Lo usan la tienda pública, la vista previa del panel y el editor de Tienda. Sin DOM: se puede probar con node.

// [nombre, modo, fondo, superficie, texto, acento, texto sobre acento, borde, tipografía de títulos, radio, proporción de foto, efecto]
export const PRESETS_RUBRO = {
  perfumeria: ['Noir Dorado', 'dark', '#0E0D0C', '#181614', '#F5F1EA', '#C9A25B', '#0E0D0C', '#2A2621', 'Fraunces', 14, '4/5', 'kenburns'],
  cosmetica: ['Marfil & Rosa Seda', 'light', '#FAF6F2', '#FFFFFF', '#261E1C', '#A45549', '#FFFFFF', '#EADFD6', 'Fraunces', 18, '4/5', 'pan'],
  indumentaria: ['Editorial Lookbook', 'light', '#FFFFFF', '#F7F7F5', '#111111', '#111111', '#FFFFFF', '#E5E5E2', 'Fraunces', 4, '3/4', 'fade'],
  bijouterie: ['Joyería Champagne', 'light', '#FBF9F5', '#FFFFFF', '#1F1B16', '#8B6928', '#FFFFFF', '#EAE3D5', 'Fraunces', 12, '1/1', 'shimmer'],
  hogar: ['Nórdico Cálido', 'light', '#F5F2EC', '#FFFFFF', '#22241F', '#566B54', '#FFFFFF', '#E2DDD2', 'Fraunces', 16, '4/5', 'pan'],
  electro: ['Tech Graphite', 'dark', '#0B0E14', '#141923', '#F1F5F9', '#38BDF8', '#08121E', '#232C3D', 'Plus Jakarta Sans', 14, '1/1', 'glow'],
  kiosco: ['Express Vibrante', 'light', '#FFFDF9', '#FFFFFF', '#1C1917', '#C83E20', '#FFFFFF', '#EFE6DA', 'Barlow Condensed', 14, '1/1', 'shimmer'],
  alimentos: ['Mercado Fresco', 'light', '#FAF7F0', '#FFFFFF', '#1F261D', '#2E6B46', '#FFFFFF', '#E4DEC9', 'Fraunces', 16, '1/1', 'fade'],
  mascotas: ['Botánico Amigable', 'light', '#F6FAF7', '#FFFFFF', '#1B2620', '#1E7A65', '#FFFFFF', '#DCE9E1', 'Plus Jakarta Sans', 18, '1/1', 'fade'],
  jugueteria: ['Lúdico Boutique', 'light', '#FFFBF5', '#FFFFFF', '#1F2433', '#2B6CB0', '#FFFFFF', '#E9E3D7', 'Plus Jakarta Sans', 18, '1/1', 'fade'],
  libreria: ['Papel & Tinta', 'light', '#F8F7F4', '#FFFFFF', '#1A2233', '#274C77', '#FFFFFF', '#E3E0D8', 'Fraunces', 10, '1/1', 'fade'],
  ferreteria: ['Industrial Pro', 'dark', '#111315', '#1B1F23', '#F4F5F6', '#F59E0B', '#111315', '#2B3138', 'Barlow Condensed', 8, '1/1', 'glow'],
  construccion: ['Arquitectura & Obra', 'light', '#F2F1EE', '#FFFFFF', '#1C1E21', '#B54D14', '#FFFFFF', '#DDDAD3', 'Barlow Condensed', 8, '4/3', 'fade'],
  autopartes: ['Racing Carbono', 'dark', '#0D0F12', '#161A20', '#F3F4F6', '#EF4444', '#0D0F12', '#262C36', 'Barlow Condensed', 8, '1/1', 'shimmer'],
  gastronomia: ['Bistró Nocturno', 'dark', '#14100E', '#1F1815', '#FAF5EE', '#D97724', '#14100E', '#332822', 'Fraunces', 16, '4/3', 'kenburns'],
  otro: ['Estudio Contemporáneo', 'light', '#F8FAFC', '#FFFFFF', '#0F172A', '#2563EB', '#FFFFFF', '#E2E8F0', 'Plus Jakarta Sans', 14, '1/1', 'fade'],
};
export const FX_TXT = { kenburns: 'acercamiento lento de la foto', pan: 'paneo suave', fade: 'aparición suave', shimmer: 'brillo que recorre', glow: 'resplandor del acento' };
const FUENTE = { Fraunces: "'Fraunces',Georgia,serif", 'Plus Jakarta Sans': "'Plus Jakarta Sans',system-ui,sans-serif", 'Barlow Condensed': "'Barlow Condensed','Arial Narrow',sans-serif" };

export const presetDe = k => {
  const p = PRESETS_RUBRO[k]; if (!p) return null;
  const [nombre, modo, bg, bg2, t1, ac, acT, bd, fuente, rad, ratio, fx] = p;
  return { k, nombre, modo, bg, bg2, t1, ac, acT, bd, fuente, rad, ratio, fx, tema: modo === 'dark' ? 'oscuro' : 'claro' };
};
export const presetDeRubro = r => presetDe(PRESETS_RUBRO[r] ? r : 'otro');
// el estilo de lujo aplicado (solo si el comercio lo aplicó o la tienda nació con él)
export const estiloDe = d => (d && typeof d.estilo === 'string' && PRESETS_RUBRO[d.estilo] ? d.estilo : null);

// ---- colores: mezcla y contraste (WCAG) ----
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const hex = a => '#' + a.map(x => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('').toUpperCase();
export const mezcla = (a, b, w) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v * w + y[i] * (1 - w))); };
const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
export const luz = h => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contraste = (a, b) => { const x = luz(a), y = luz(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
// texto secundario: lo más suave posible sin bajar del mínimo de contraste sobre el fondo y la superficie
function suave(t1, bg, bg2, w, min) {
  for (let k = w; k <= 1.0001; k += 0.02) { const c = mezcla(t1, bg, k); if (contraste(c, bg) >= min && contraste(c, bg2) >= min) return c; }
  return t1;
}
// los tokens CSS del estilo (los mismos nombres que usa toda la tienda)
export function tokensEstilo(k) {
  const p = presetDe(k); if (!p) return null;
  const osc = p.modo === 'dark';
  const v = {
    '--bg': p.bg, '--bg2': p.bg2, '--bg3': mezcla(p.bd, p.bg, 0.55), '--bd': p.bd, '--bd2': mezcla(p.t1, p.bd, 0.2),
    '--t1': p.t1, '--t2': suave(p.t1, p.bg, p.bg2, 0.74, 6), '--t3': suave(p.t1, p.bg, p.bg2, 0.6, 4.6),
    '--ac': p.ac, '--ac2': mezcla(p.ac, osc ? '#FFFFFF' : '#000000', 0.84), '--acs': `color-mix(in srgb, ${p.ac} 14%, transparent)`, '--on-ac': p.acT,
    '--hdr': `color-mix(in srgb, ${p.bg} 90%, transparent)`,
    '--shadow': osc ? '0 1px 0 rgba(255,255,255,.05) inset,0 12px 32px rgba(0,0,0,.55)' : '0 1px 2px rgba(20,16,10,.05),0 4px 12px rgba(20,16,10,.05),0 14px 34px rgba(20,16,10,.07)',
    '--r': p.rad + 'px', '--rs': Math.max(4, Math.round(p.rad * 0.65)) + 'px', '--img-ratio': p.ratio, '--font-h': FUENTE[p.fuente] || FUENTE['Plus Jakarta Sans'],
  };
  return { p, v, css: Object.entries(v).map(([a, b]) => `${a}:${b}`).join(';') };
}

// ---- lo que se prende solo con el estilo de lujo (y el comercio puede apagar) ----
const txt = (v, n) => String(v || '').trim().slice(0, n);
// hero interactivo: prendido si el comercio lo prendió, o si la tienda tiene estilo de lujo y no lo apagó
export function heroCfg(d) {
  const h = d && d.hero && typeof d.hero === 'object' ? d.hero : null;
  const on = h && typeof h.activo === 'boolean' ? h.activo : !!estiloDe(d);
  if (!on) return null;
  const s = k => !h || h[k] !== false;
  return { top3: s('top3'), estrella: s('estrella'), confianza: s('confianza'), titulo: txt(h && h.titulo, 60), texto: txt(h && h.texto, 120), prod: h && typeof h.prod === 'string' ? h.prod : '' };
}
export function catbanCfg(d) {
  const c = d && d.catban && typeof d.catban === 'object' ? d.catban : null;
  const on = c && typeof c.activo === 'boolean' ? c.activo : !!estiloDe(d);
  const obj = k => (c && c[k] && typeof c[k] === 'object' ? c[k] : {});
  return on ? { imgs: obj('imgs'), nombres: obj('nombres'), titulo: txt(c && c.titulo, 40) } : null;
}
export const destacadosOn = d => (d && typeof d.destacados === 'boolean' ? d.destacados : !!estiloDe(d));

const vende = p => p && !p.agotado && p.activo !== false;
// Top 3: los más vendidos (si el servidor los manda); si no, los primeros con foto (las ofertas primero)
export function top3(prods, vendidos) {
  const m = new Map(prods.map(p => [p.id, p])), L = [];
  (Array.isArray(vendidos) ? vendidos : []).forEach(id => { const p = m.get(id); if (vende(p) && L.length < 3) L.push(p); });
  if (L.length < 3) prods.filter(p => vende(p) && p.imagen_url && !L.includes(p)).sort((a, b) => (Number(b.oferta_pct) || 0) - (Number(a.oferta_pct) || 0)).forEach(p => { if (L.length < 3) L.push(p); });
  return L.length === 3 ? L : [];
}
// producto estrella: el elegido; si no, la mejor oferta vigente (con foto primero). Sin oferta ni elegido, no hay
export function estrella(prods, cfg, ahora = Date.now()) {
  const vig = p => Number(p.oferta_pct) > 0 && (!p.oferta_hasta || new Date(p.oferta_hasta).getTime() > ahora);
  const el = cfg && cfg.prod ? prods.find(p => p.id === cfg.prod && vende(p)) : null; if (el) return el;
  const L = prods.filter(p => vende(p) && vig(p)).sort((a, b) => (b.imagen_url ? 1 : 0) - (a.imagen_url ? 1 : 0) || Number(b.oferta_pct) - Number(a.oferta_pct));
  return L[0] || null;
}
// cuenta regresiva: solo si la oferta tiene fecha de fin y todavía no llegó
export const cuentaHasta = (p, ahora = Date.now()) => { const t = p && Number(p.oferta_pct) > 0 && p.oferta_hasta ? new Date(p.oferta_hasta).getTime() : 0; return t > ahora ? t : 0; };
export function relojTxt(ms) {
  const s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), x = s % 60, z = n => String(n).padStart(2, '0');
  return `${z(d)} · ${z(h)} · ${z(m)} · ${z(x)}`;
}
// carrusel de destacados automático: 6 a 8 productos con foto, de distintas categorías (uno de cada una por turno)
export function destacados(prods, azar = Math.random) {
  const por = new Map(); prods.filter(p => vende(p) && p.imagen_url).forEach(p => { if (!por.has(p.categoria)) por.set(p.categoria, []); por.get(p.categoria).push(p); });
  const grupos = [...por.values()].map(a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(azar() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; });
  const L = []; for (let i = 0; L.length < 8 && grupos.some(g => g[i]); i++) grupos.forEach(g => { if (g[i] && L.length < 8) L.push(g[i]); });
  return L.length >= 6 ? L : [];
}
// banners de categoría: 2 a 6 → todas como banner; 7 o más → las 5 con más productos y el resto en pastillas;
// una sola categoría con 3 marcas o más → banners por marca. Nunca agrupa por su cuenta (eso lo decide el comercio con "Banners de rubro").
export function planBanners(prods) {
  const act = prods.filter(p => p.activo !== false), cuenta = k => { const m = new Map(); act.forEach(p => { const v = String(p[k] || '').trim(); if (v) m.set(v, (m.get(v) || 0) + 1); }); return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es')); };
  const cats = cuenta('categoria');
  if (cats.length === 1) { const mk = cuenta('marca'); return mk.length >= 3 ? { tipo: 'marca', banners: mk.slice(0, 6), pills: [] } : null; }
  if (cats.length < 2) return null;
  if (cats.length <= 6) return { tipo: 'cat', banners: cats, pills: [] };
  return { tipo: 'cat', banners: cats.slice(0, 5), pills: cats.slice(5).sort((a, b) => a[0].localeCompare(b[0], 'es')) };
}
// foto de un banner: la propia del comercio, o la primera foto real de sus productos
export function fotoBanner(tipo, v, prods, imgs) {
  const own = imgs && typeof imgs[v] === 'string' && /^https:\/\/[^\s"'<>]+$/.test(imgs[v]) ? imgs[v] : '';
  if (own) return own;
  const L = prods.filter(p => (tipo === 'marca' ? p.marca === v : p.categoria === v) && p.imagen_url && p.activo !== false);
  return ((L.find(p => !p.agotado) || L[0]) || {}).imagen_url || '';
}
