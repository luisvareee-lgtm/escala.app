// v2.42 · Portada: "Tu tienda en menos de 2 minutos" y el selector de estilos por rubro con vista previa en vivo
// (usa los mismos 16 estilos de la tienda: js/estilos.js).
import { esc, fmt, on, $ } from './util.js';
import { PRESETS_RUBRO, presetDe, tokensEstilo } from './estilos.js';

const CORTO = { perfumeria: 'Perfumería', cosmetica: 'Cosmética', indumentaria: 'Indumentaria', bijouterie: 'Bijouterie', hogar: 'Hogar', electro: 'Electro', kiosco: 'Kiosco', alimentos: 'Almacén',
  mascotas: 'Mascotas', jugueteria: 'Juguetería', libreria: 'Librería', ferreteria: 'Ferretería', construccion: 'Construcción', autopartes: 'Repuestos', gastronomia: 'Gastronomía', otro: 'Otro rubro' };
const PRIMEROS = ['perfumeria', 'cosmetica', 'indumentaria', 'electro', 'ferreteria', 'hogar'];
// tienda de ejemplo por rubro: nombre y 3 productos [nombre, marca, precio]
const EJ = {
  perfumeria: ['Maison Noir', [['Khamrah 100 ml', 'Lattafa', 48900], ['Club de Nuit Intense', 'Armaf', 52500], ['Yara Rosa 100 ml', 'Lattafa', 41900]]],
  cosmetica: ['Rosa Seda', [['Sérum vitamina C', 'Sadoer', 8900], ['Parches de colágeno', 'Sadoer', 4600], ['Labial doble matte', 'Kobeleen', 2900]]],
  indumentaria: ['Lookbook', [['Remera oversize', 'Básicos', 14900], ['Jean wide leg', 'Denim', 32900], ['Buzo frisa', 'Básicos', 27500]]],
  bijouterie: ['Champagne', [['Aros argolla dorados', 'Acero', 6900], ['Collar perlas', 'Plata 925', 18500], ['Pulsera tejida', 'Acero', 5400]]],
  hogar: ['Casa Nórdica', [['Set de 6 vasos', 'Vidrio', 12900], ['Manta tejida', 'Algodón', 24500], ['Organizador bambú', 'Bambú', 9800]]],
  electro: ['Tech Graphite', [['Auriculares inalámbricos', 'Pro Audio', 23900], ['Cargador 20 W', 'Rápido', 8900], ['Parlante bluetooth', 'Pro Audio', 31500]]],
  kiosco: ['Express', [['Alfajor triple x12', 'Clásico', 9600], ['Gaseosa 1,5 L', 'Cola', 2300], ['Chicles x20', 'Menta', 3100]]],
  alimentos: ['Mercado Fresco', [['Yerba 1 kg', 'Barbacuá', 4900], ['Aceite de oliva 500 ml', 'Extra virgen', 8700], ['Fideos 500 g', 'Semola', 1300]]],
  mascotas: ['Botánico Pet', [['Alimento adulto 15 kg', 'Premium', 46900], ['Piedras sanitarias 4 kg', 'Natural', 5900], ['Juguete mordillo', 'Resistente', 3900]]],
  jugueteria: ['Lúdico', [['Bloques x100', 'Construí', 15900], ['Peluche oso 40 cm', 'Suave', 12500], ['Rompecabezas 500', 'Clásico', 9900]]],
  libreria: ['Papel & Tinta', [['Cuaderno A4 rayado', 'Tapa dura', 5900], ['Set 12 lápices', 'Colores', 3400], ['Agenda 2027', 'Semanal', 11900]]],
  ferreteria: ['Industrial Pro', [['Taladro percutor 650 W', 'Pro', 64900], ['Set 40 puntas', 'Acero', 12900], ['Cinta métrica 5 m', 'Pro', 4900]]],
  construccion: ['Obra & Diseño', [['Porcellanato 60x60', 'Gris', 18900], ['Pegamento 30 kg', 'Flex', 9900], ['Pastina 1 kg', 'Blanca', 2900]]],
  autopartes: ['Racing', [['Pastillas de freno', 'Delanteras', 28900], ['Filtro de aceite', 'Original', 7900], ['Lámpara H7 LED', 'Alta', 15900]]],
  gastronomia: ['Bistró', [['Picada para 2', 'De la casa', 18900], ['Pizza de muzzarella', 'A la piedra', 12500], ['Vino malbec', 'Mendoza', 9900]]],
  otro: ['Estudio', [['Producto destacado', 'Tu marca', 15900], ['Combo de 3', 'Tu marca', 39900], ['Novedad', 'Tu marca', 9900]]],
};
const LE = { k: 'perfumeria', todos: false, n: 0 };
const DESC = [[3, 0.92], [6, 0.85], [12, 0.78]];   // ejemplo de precio por cantidad: -8 % · -15 % · -22 %
const r100 = v => Math.round(v / 100) * 100;

// ---- ⏱️ menos de 2 minutos ----
const PASOS = [['00:20', 'Cuenta y estilo de tu rubro'], ['01:00', 'Subís tu PDF, Excel o foto'], ['01:35', 'Precio único o mayorista automático'], ['02:00', '¡Listo! Compartís en WhatsApp']];
export const rapidoHtml = () => `<section class="lp-sec lp-rapido" id="rapido"><h2>Tu tienda en menos de 2 minutos</h2>
  <ol class="lp-crono">${PASOS.map(([t, x], i) => `<li style="--i:${i}"><time>${t}</time><b>${x}</b></li>`).join('')}</ol></section>`;

// ---- 🎨 elegí tu rubro y mirá tu tienda ----
const placa = (n, m) => `<div class="pplaca"><small>${esc(m)}</small><b>${esc(n)}</b></div>`;
const chica = n => `<div class="pplaca chica"><b>${esc(n.charAt(0))}</b></div>`;
function barra() {
  const n = LE.n, prox = DESC.find(([q]) => n < q), base = EJ[LE.k][1][0][2];
  if (!n) return '<span>Tocá <b>+</b> y mirá cómo baja el precio</span>';
  const act = [...DESC].reverse().find(([q]) => n >= q);
  return `<span><b>${n} ${n === 1 ? 'unidad' : 'unidades'}</b>${act ? ` · ya pagás ${fmt(r100(base * act[1]))} c/u` : ''}</span>${prox ? `<span>Sumá ${prox[0] - n} y pagás <b>${fmt(r100(base * prox[1]))}</b> c/u</span>` : '<span>🏆 ¡Mejor precio!</span>'}<i style="width:${Math.min(100, n / 12 * 100)}%"></i>`;
}
function telefono() {
  const k = LE.k, p = presetDe(k), tk = tokensEstilo(k), [nom, L] = EJ[k];
  return `<div class="lpe-tel" data-estilo="${k}" data-fx="${p.fx}" style="${tk.css}">
    <div class="lpe-hdr"><b>${esc(nom)}</b><span class="lpe-cart" aria-hidden="true">🛒<i id="lpe-n"${LE.n ? '' : ' hidden'}>${LE.n}</i></span></div>
    <div class="lpe-hx"><div class="hx-cab"><small>✨ Lo más pedido</small><h2>${esc(nom)}</h2></div>
      <ol class="hx-rows">${L.map(([n, , pr]) => `<li class="hx-row"><span class="hx-th">${chica(n)}</span><span class="hx-rt"><b>${esc(n)}</b><span>${fmt(pr)}</span></span><button type="button" class="hx-mas" data-act="lpe-mas" aria-label="Agregar ${esc(n)}">+</button></li>`).join('')}</ol></div>
    <div class="lpe-grid">${L.slice(0, 2).map(([n, m, pr]) => `<div class="lpe-card"><div class="lpe-img">${placa(n, m)}</div><span>${fmt(pr)}</span><button type="button" class="lpe-add" data-act="lpe-mas">+ Agregar</button></div>`).join('')}</div>
    <div class="lpe-barra" id="lpe-barra" aria-live="polite">${barra()}</div></div>`;
}
const pills = () => (LE.todos ? Object.keys(PRESETS_RUBRO) : PRIMEROS).map(k => `<button type="button" class="pill${LE.k === k ? ' on' : ''}" data-act="lpe-rubro" data-k="${k}" aria-pressed="${LE.k === k}">${CORTO[k]}</button>`).join('')
  + (LE.todos ? '' : `<button type="button" class="pill lpe-mas10" data-act="lpe-todos">y ${Object.keys(PRESETS_RUBRO).length - PRIMEROS.length} rubros más</button>`);
const ctaHtml = () => `<a class="btn btn-p lpe-cta" href="?rubro=${LE.k}#/registro" data-act="lpe-crear" data-k="${LE.k}">Crear mi tienda de ${esc(CORTO[LE.k])} con este estilo →</a><small class="lpe-nom">${esc(presetDe(LE.k).nombre)}</small>`;
export const estilosLpHtml = () => `<section class="lp-sec lp-estilos" id="estilos"><h2>Elegí tu rubro y mirá tu tienda</h2>
  <div class="lpe-pills" role="group" aria-label="Rubro">${pills()}</div>
  <div class="lpe-in"><div id="lpe-tel">${telefono()}</div><div class="lpe-pie" id="lpe-pie">${ctaHtml()}</div></div></section>`;
const repintar = () => { const t = $('#lpe-tel'), c = $('#lpe-pie'), g = document.querySelector('.lpe-pills'); if (t) t.innerHTML = telefono(); if (c) c.innerHTML = ctaHtml(); if (g) g.innerHTML = pills(); };
on('lpe-rubro', d => { if (!PRESETS_RUBRO[d.k]) return; LE.k = d.k; LE.n = 0; repintar(); });
on('lpe-todos', () => { LE.todos = true; repintar(); });
on('lpe-mas', (d, b) => {
  LE.n = Math.min(99, LE.n + 1); const br = $('#lpe-barra'), n = $('#lpe-n');
  if (br) { br.innerHTML = barra(); br.classList.remove('lpe-up'); void br.offsetWidth; if (DESC.some(([q]) => q === LE.n)) br.classList.add('lpe-up'); }
  if (n) { n.hidden = false; n.textContent = LE.n; }
  if (b) { b.classList.remove('lpe-ok'); void b.offsetWidth; b.classList.add('lpe-ok'); }
});
// el rubro viaja al registro: "Armemos tu tienda" lo deja elegido (y la tienda nace con su estilo)
on('lpe-crear', d => { try { localStorage.setItem('alta:rubro', JSON.stringify({ k: d.k, at: Date.now() })); } catch (e) { } });
