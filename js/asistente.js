// Ayuda en cada campo: al tocar un campo del alta de la tienda, de Ajustes o de Envíos aparece debajo un recuadro
// que explica para qué sirve, con un ejemplo. Cada comercio lo activa o desactiva (se recuerda en este dispositivo).
// Solo actúa dentro de contenedores marcados con data-asistente="alta" | "ajustes" | "envios".
import { esc, fmt, on, store } from './util.js';
import { MARCA } from './marca.js';

const CLAVE = 'escala:asistente';
export const asisOn = () => store.get(CLAVE, true) !== false;
export const asisSwitch = () => `<label class="asis-sw"><input type="checkbox" data-change="asis-on" ${asisOn() ? 'checked' : ''}> 💡 Ayuda en cada campo: qué poner y para qué sirve</label>`;

const precio = (usd, cot, m) => Math.ceil(Math.round(usd * cot * (1 + m)) / 10) * 10;   // igual que precio_ars en la base
const num = v => { const n = Number(String(v || '').replace(',', '.')); return isFinite(n) ? n : 0; };
const margen = (n, qi) => c => {
  if (qi != null && num(c.val('q' + qi)) >= 2) n = Math.floor(num(c.val('q' + qi)));   // v2.43: la cantidad que eligió
  const cot = num(c.val('cotizacion_usd')) || 1000, m = num(c.el.value) / 100;
  return `Un producto que te cuesta USD 10, con el dólar a ${fmt(cot)}, te cuesta ${fmt(10 * cot)}. Con ${Math.round(m * 100)}% lo vendés a ${fmt(precio(10, cot, m))}${n === 1 ? ' la unidad' : ` c/u llevando ${n} o más`}.`;
};

// t = título · d = explicación · ej = ejemplo (texto o función que recibe el contexto del formulario)
const AYUDA = {
  // --- alta de la tienda ---
  'alta:nombre': { t: 'Nombre del negocio', d: 'Es lo que ven tus clientes arriba de la tienda y en el ticket que te llega por WhatsApp. Lo podés cambiar cuando quieras en Tienda → Estilo.', ej: 'Bazar Luna · Perfumería Central' },
  'alta:slug': { t: 'Tu enlace', d: 'Es la dirección de tu tienda, la que vas a compartir en Instagram, en tus Estados y por WhatsApp. Se arma sola con el nombre: minúsculas, sin espacios ni acentos. Cuanto más corto, mejor.', ej: () => { const d = String(MARCA.DOMINIO || '').trim().toLowerCase().replace(/^www\./, ''); return d ? 'bazar-luna.' + d : '/t/bazar-luna'; } },
  'alta:whatsapp': { t: 'WhatsApp donde recibís pedidos', d: 'Cuando un cliente confirma la compra, se le abre WhatsApp con el pedido listo para mandártelo a este número. Poné el código de área sin el 0 y el número sin el 15.', ej: '11 2345-6789 (AMBA) · 351 555-1234 (Córdoba)' },
  'alta:rubro': { t: 'Rubro', d: 'Sirve para cargarte 4 productos de ejemplo y que veas enseguida cómo queda la tienda. Después los borrás o los reemplazás importando tu lista.' },
  modalidad: { t: '¿Cómo vendés?', d: '<b>Al público:</b> un precio por unidad. <b>Por mayor:</b> precios por cantidad (x1 · x3 · x6 · x12 o las cantidades que quieras) para todos. <b>Las dos (Híbrido):</b> el público ve el precio por unidad y tus revendedores entran con “Soy revendedor” (con código, si querés). Lo cambiás cuando quieras en Ajustes.', ej: 'Si recién empezás, elegí Al público: los precios por mayor se prenden después con un toque.' },
  pxm: { t: 'Precios por mayor', d: 'Apagado: un solo precio por unidad. Prendido: tus clientes pagan menos llevando más unidades (x3 · x6 · x12 o las cantidades que elijas) y la tienda les muestra cuánto les falta para el próximo precio. Tus precios de hoy no cambian: se usan los márgenes que ya tenés.', ej: 'Prendelo si le vendés a revendedores o si querés que lleven más de una unidad.' },
  pxm_privada: { t: 'Lista aparte para revendedores', d: 'El público ve tu precio por unidad, con tus promos (3x2, 2da al 50 %…). Tus revendedores tocan “Soy revendedor” y ven los precios por mayor, con tu compra mínima. Si querés que entren solo con tu permiso, poné un código de acceso mayorista en Opciones avanzadas.', ej: 'Vendés por Instagram al público y también a revendedoras.' },
  modo_stock: { t: 'Cómo trabajás con la mercadería', d: '<b>Tengo stock:</b> vendés lo que tenés. <b>Por encargo:</b> juntás los pedidos y después le comprás al proveedor; el cliente ve “llega en N días”. <b>Las dos:</b> marcás producto por producto cuáles son por encargo.' },
  // --- Ajustes · Datos y precios ---
  'ajustes:nombre': { t: 'Nombre de la tienda', d: 'Es lo que ven tus clientes arriba de la tienda, en el ticket que te llega por WhatsApp y en tus flyers. Cambiarlo no cambia tu enlace.', ej: 'Bazar Luna · Perfumería Central' },
  'ajustes:slug': { t: 'Tu enlace', d: 'La dirección de tu tienda. Se puede cambiar mientras todavía no tengas pedidos. El enlace viejo sigue llevando a la tienda, así no se rompe nada de lo que ya compartiste. Minúsculas, números y guiones; cuanto más corto, mejor.', ej: 'bazarluna · perfumeria-central' },
  'ajustes:whatsapp': { t: 'WhatsApp de pedidos', d: 'El número al que te llegan los pedidos y los avisos. Va con el código de país y el 9 adelante, sin espacios ni guiones.', ej: '5491123456789' },
  demora_encargo: { t: 'Demora de los productos por encargo', d: 'Cuántos días tarda en llegar un producto por encargo desde que se confirma el pedido. El cliente lo ve antes de comprar: “por encargo · llega en N días”.', ej: '7 si tu proveedor entrega en una semana.' },
  cotizacion_usd: { t: 'Cotización del dólar', d: 'Los costos se guardan en dólares y con este número se pasan a pesos. Si el dólar se mueve, cambiás solo esto y todo el catálogo se actualiza de una.', ej: c => { const cot = num(c.el.value) || 1000; return `Un costo de USD 10 con el dólar a ${fmt(cot)} = ${fmt(10 * cot)} de costo en pesos.`; } },
  m1: { t: 'Margen x1 (precio por unidad)', d: 'Lo que le sumás al costo cuando llevan 1 o 2 unidades. Con los precios por mayor apagados, es el único margen que se usa.', ej: margen(1) },
  m3: { t: 'Margen del primer precio por cantidad', d: 'Se paga desde la cantidad de al lado (x3 de siempre). Tiene que ser igual o menor que el de 1 unidad.', ej: margen(3, 0) },
  m6: { t: 'Margen del segundo precio por cantidad', d: 'Desde la cantidad de al lado (x6 de siempre). Igual o menor que el anterior.', ej: margen(6, 1) },
  m12: { t: 'Margen de tu mejor precio', d: 'Desde la cantidad de al lado o más (x12 de siempre). Igual o menor que el anterior.', ej: margen(12, 2) },
  q0: { t: 'Desde cuántas unidades', d: 'Desde esta cantidad se paga este precio. Van de menor a mayor: x3 · x6 · x12 de siempre, o x2 · x5 · x10, o las que quieras.', ej: 'Para otras cantidades en una categoría (x3 · x6 · x8 · x10), usá “Otras cantidades para algunas categorías o productos”.' },
  q1: { t: 'Desde cuántas unidades', d: 'Mayor que la de la izquierda y menor que la de la derecha.' },
  q2: { t: 'Desde cuántas unidades (tu mejor precio)', d: 'Desde esta cantidad o más se paga tu mejor precio.' },
  escala_grupo: { t: 'Cómo se suman las unidades para los precios por cantidad', d: '<b>Por producto:</b> cada producto cuenta por separado (3 del mismo = precio x3). <b>Por categoría:</b> se suman los productos de la misma categoría. <b>Todo el carrito:</b> se suma cualquier producto. Sumar facilita llegar al descuento y suele subir el ticket. El stock se sigue controlando producto por producto y los de precio único no suman.', ej: 'Por categoría: 2 sérums + 4 cremas de “Cuidado facial” = 6 unidades → los 6 pasan al precio x6.' },
  margen_piso: { t: 'Margen mínimo', d: 'Un piso de seguridad: cuando el sistema te sugiere bajar un precio para competir (referencias de mercado) o un producto tiene su margen propio, nunca baja de este porcentaje sobre el costo.', ej: 'Con 10%, un producto que te cuesta $10.000 nunca se sugiere por debajo de $11.000.' },
  compra_minima: { t: 'Compra mínima: monto', d: 'El total mínimo del pedido. Si el carrito no llega, el botón de continuar se bloquea y le dice cuánto le falta. Con la lista aparte para revendedores, se aplica solo a ellos. 0 = sin mínimo.', ej: '50000' },
  compra_minima_unidades: { t: 'Compra mínima: unidades', d: 'La cantidad mínima de unidades del pedido (sumando todos los productos). Se puede usar sola o junto con el monto. 0 = sin mínimo.', ej: '6 (por ejemplo, media docena surtida)' },
  compra_minima_modo: { t: 'Monto y unidades juntos', d: '<b>Alcanza con uno:</b> el pedido pasa si llega al monto o a las unidades. <b>Los dos:</b> tiene que llegar al monto y también a las unidades.', ej: '$30.000 o 6 unidades: le sirve tanto al que lleva pocos productos caros como al que lleva muchos baratos.' },
  gastos_fijos: { t: 'Gastos fijos del mes', d: 'Lo que pagás todos los meses sí o sí: alquiler, internet, publicidad, sueldos. Se usa en “Resultado” para calcular cuánto tenés que vender para no perder. No lo ve nadie más.' },
  alias_cobro: { t: 'Alias / CBU', d: 'Aparece en el ticket cuando el cliente elige pagar por transferencia. Si lo dejás vacío, el ticket dice “pasámelo por acá” y se lo mandás vos por WhatsApp.', ej: 'bazar.luna.mp' },
  pixel_id: { t: 'Meta Pixel', d: 'El número de tu píxel de Meta (Facebook / Instagram) para medir las visitas y compras que vienen de tus anuncios. Si no hacés publicidad paga, dejalo vacío.', ej: 'Lo encontrás en el Administrador de eventos de Meta (15 o 16 números).' },
  ga4_id: { t: 'Google Analytics 4', d: 'El ID de tu propiedad de Google Analytics 4, para ver tus visitas y ventas también en Google (y medir tus anuncios de Google). Si no usás Google Analytics, dejalo vacío: las estadísticas de tu panel andan igual.', ej: 'G-AB12CD34EF · lo encontrás en Analytics → Administrar → Flujos de datos.' },
  webhook_url: { t: 'Webhook', d: 'Para conectar tu tienda con otras herramientas (n8n, Make, un CRM): cada pedido nuevo se envía a esta dirección. Si no sabés qué es, dejalo vacío; no hace falta para vender.' },
  codigo: { t: 'Código de acceso mayorista', d: 'Con la lista aparte para revendedores, lo ingresan para ver los precios por mayor. Sin código, cualquiera entra con un clic. Compartilo solo con quienes te compran para revender.', ej: 'LUNA2026 (mínimo 6 letras o números)' },
  // --- Tienda · Cobros y envíos ---
  'en-n': { t: 'Nombre de la entrega', d: 'Cómo la ve tu cliente al confirmar el pedido. Que se entienda dónde y cómo recibe.', ej: 'Retiro en el local · Moto zona sur · Correo a sucursal' },
  'en-t': { t: 'Tipo de entrega', d: '<b>Retiro:</b> no pide dirección ni suma envío. <b>Envío, moto o correo:</b> pide la dirección y suma el costo. <b>A coordinar:</b> la dirección es opcional y el costo lo arreglan por WhatsApp.' },
  'en-c': { t: 'Costo del envío', d: 'Se suma solo al total del pedido; el comprador no lo puede cambiar. En correo o “a coordinar” podés dejar 0 y cotizarlo aparte.', ej: '1500' },
  'en-d': { t: 'Detalle', d: 'Lo que el cliente ve debajo del nombre: zonas, días, horarios o demora.', ej: 'Lunes a viernes de 10 a 18 · a todo el país en 3 a 6 días' },
  'dc-': { t: 'Datos que le pedís al cliente', d: 'Además de nombre y WhatsApp. <b>Obligatorio:</b> no puede confirmar sin completarlo. <b>Opcional:</b> puede dejarlo vacío. <b>No pedir:</b> no aparece.', ej: 'DNI y código postal obligatorios si despachás por correo.' },
  'en-pago': { t: 'Medios de pago', d: 'Los que tildes son los que tu cliente puede elegir al confirmar el pedido. Apagá los que no aceptás para que nadie elija uno que no te sirve. Tiene que quedar al menos uno.', ej: 'Si solo cobrás por transferencia, dejá tildada solo “Transferencia bancaria”.' },
  'en-pds': { t: 'Pedir siempre la dirección', d: 'Normalmente la dirección se pide solo cuando el cliente elige un envío. Prendido, se pide también cuando retira en el local: sirve para facturar o para tener la dirección de tus clientes.' },
  'en-gr': { t: 'Envío gratis desde', d: 'A partir de este total, el envío no se cobra (el retiro siempre es sin cargo). Sirve para que sumen productos. 0 = nunca.', ej: '60000' },
  'en-av': { t: '¡Últimas unidades!', d: 'Cuando el stock de un producto baja a este número, la tarjeta muestra “¡Últimas N!”. Genera urgencia sin mentir. 0 = no mostrar.', ej: '3' },
  'en-rev': { t: 'Mostrar “Tu ganancia”', d: 'En la lista mayorista, cada producto le muestra a tu revendedor a cuánto lo puede vender y cuánto gana. Ayuda a que se anime a llevar más.' },
  'en-revm': { t: 'Recargo sugerido para la reventa', d: 'El porcentaje que se suma a tu precio x1 para calcular el “Vendelo a $…”. Si un producto tiene su precio sugerido cargado, se usa ese.', ej: '60' },
  // --- Importar · Traer desde la web del proveedor (v2.18) ---
  'w-url': { t: 'Enlace de la web del proveedor', d: 'La dirección de la tienda online de tu proveedor, copiada del navegador. Puede ser la portada (te mostramos sus categorías para elegir), la sección “Productos”, una categoría o una búsqueda de su web. Sirven webs de Argentina, Paraguay, Brasil o de otros países. Tiene que ser una página pública: si para ver precios hay que iniciar sesión, no se puede leer y conviene pedirle la lista en Excel o PDF.', ej: 'https://tuproveedor.com.ar/productos/maquillaje' },
  'w-fotos': { t: 'Qué hacemos con las fotos', d: '<b>Copiarlas a mi tienda:</b> se guardan en tu tienda, más livianas, y no se rompen si el proveedor las cambia (recomendado). <b>Usar el enlace del proveedor:</b> es más rápido, pero si él borra o cambia la foto, tu producto queda sin foto. <b>Sin fotos:</b> solo nombre, costo y categoría.' },
  'w-limpiar': { t: 'Nombres ordenados', d: 'Sacamos el código del proveedor del nombre (queda guardado como Código / SKU, así la próxima vez que leas su web se actualizan los costos solos), pasamos a minúscula lo que viene todo en MAYÚSCULAS, ponemos las tildes más comunes y escribimos bien las medidas.', ej: '“SD01454 SERUM ACIDO HIALURONICO 30ML” → “Sérum ácido hialurónico 30 ml” (código SD01454)' },
  'w-desc': { t: 'Descripciones', d: 'Traemos el texto de cada producto y le sacamos lo que es del proveedor: teléfonos, enlaces, precios, redes y condiciones de venta. Tarda más porque hay que abrir cada producto de a uno (unos minutos en catálogos grandes).' },
  'w-agot': { t: 'Agotados del proveedor', d: 'Si el proveedor marca un producto sin stock, en tu tienda queda agotado (stock 0) y nadie te lo pide. A los demás no les tocamos el stock.' },
  'w-acepto': { t: 'Permiso del proveedor', d: 'Las fotos y los textos de una web tienen dueño (Ley 11.723). Usalos solo si sos cliente o revendedor y el proveedor está de acuerdo: pedíselo por escrito, un WhatsApp alcanza. Queda registrado que lo aceptaste y qué sitio leíste.' },
  'w-trad': { t: 'Traducir al español', d: 'Si la web está en portugués, inglés o chino, traducimos nombres, categorías y descripciones. Las marcas, modelos y medidas quedan como están. Si la web tiene versión en español, usamos esa directamente. Siempre podés ver los nombres originales.', ej: '“Caixa de Som Portátil JBL” → “Caja de sonido portátil JBL”' },
  'w-termino': { t: 'Buscar en la web del proveedor', d: 'Escribí una marca o un producto y usamos el buscador de su propia web: te traemos solo esos resultados. Podés combinarlo con categorías.', ej: 'Karseell' },
  'w-forzar': { t: 'Moneda de los precios', d: 'Lo detectamos solo: si la web muestra el precio en dólares (U$, US$) usamos ese aunque también figure en reales o guaraníes. Si ves que está mal (por ejemplo, tomó guaraníes como dólares), elegí acá la moneda correcta.' },
  'w-cot': { t: 'Dólar al que le pagás a este proveedor', d: 'Tu tienda pasa los dólares a pesos con la cotización de Ajustes. Si a este proveedor le pagás a otro valor (cripto/USDT, blue, transferencia), ponelo acá: el costo en pesos de sus productos se calcula con ese dólar y tu ganancia se suma encima.', ej: 'Tu cotización 1570, pero al proveedor le pagás en USDT a 1670 → poné 1670' },
  'w-q': { t: 'Buscar en lo encontrado', d: 'Filtra los productos leídos de este proveedor por nombre, marca, código o categoría. Solo se importan los que quedan a la vista (y que estén tildados en la tabla).', ej: 'perfume' },
  'w-pegar': { t: 'Pegar una lista', d: 'Pegá el texto de la lista que te mandó tu proveedor (WhatsApp, mail o Excel): un producto por renglón, con su precio. Si la tenés en archivo (Excel, CSV, PDF, fotos o el chat exportado en .zip), subilo arriba.', ej: 'Perfume X 100ml $12.500' },
  'p-wurl': { t: 'Foto y descripción desde un enlace', d: 'Pegá el enlace de la página del producto en la web oficial de la marca o en la de tu proveedor, o el enlace directo de una foto. Traemos la foto (achicada) y, si el campo está vacío, la descripción y la marca. Usá fotos ajenas solo con permiso.', ej: 'https://marca.com.ar/producto/serum-hialuronico-30ml' }
};

// qué ayuda corresponde al campo: por nombre, por id (sin el número de fila) o por su acción
function claveDe(el) {
  if (el.dataset && el.dataset.asis) return el.dataset.asis;
  if (el.name) return el.name;
  const id = (el.id || '').replace(/\d+$/, '');
  if (/^dc-/.test(id)) return 'dc-';
  return id || (el.dataset && (el.dataset.change || el.dataset.input)) || '';
}
function ayudaDe(el, zona) { const k = claveDe(el); return k ? AYUDA[zona + ':' + k] || AYUDA[k] || null : null; }
// dónde va el recuadro: debajo de la fila (para no romper las grillas de 2 columnas) o del campo
// (nunca adentro de un <label>: en las listas de casillas va debajo de la lista entera)
const anclaDe = el => el.closest('.row2, .dc-grid, .pg-list, .aj-slug-in') || el.closest('.fg') || el.closest('label') || el;

let caja = null;
export function quitarAsistente() { if (caja) { caja.remove(); caja = null; } }
function mostrar(el, zona) {
  const a = ayudaDe(el, zona); if (!a) return quitarAsistente();
  const cont = el.closest('[data-asistente]');
  const c = { el, val: n => { const f = cont.querySelector(`[name="${n}"]`); return f ? f.value : ''; } };
  let ej = '';
  try { ej = String((typeof a.ej === 'function' ? a.ej(c) : a.ej) || ''); } catch (e) { ej = ''; }
  const html = `<div class="asis-h"><b>💡 ${esc(a.t)}</b><button type="button" class="asis-x" data-act="asis-off" aria-label="Apagar la ayuda en cada campo">No mostrar más</button></div><p>${a.d}</p>${ej ? `<p class="asis-ej"><span>Ejemplo:</span> ${esc(ej)}</p>` : ''}`;
  const ancla = anclaDe(el);
  if (!caja || !caja.isConnected) { caja = document.createElement('div'); caja.className = 'asis'; caja.setAttribute('role', 'note'); caja.setAttribute('aria-live', 'polite'); }
  if (caja.previousElementSibling !== ancla) ancla.after(caja);
  caja.innerHTML = html;
}
// El recuadro se mueve recién cuando termina el toque o el clic: si se moviera en el mismo momento, lo que está
// debajo saltaría y el clic caería en otro lado (por ejemplo, en "Guardar"). Además el campo tocado queda quieto en pantalla.
let pend = null, apretado = false;
function programar(fn, el) {
  const tarea = () => {
    if (pend !== tarea) return; pend = null;
    const y0 = el && el.isConnected ? el.getBoundingClientRect().top : null;
    fn();
    if (y0 !== null && el.isConnected) { const d = el.getBoundingClientRect().top - y0; if (Math.abs(d) > 1) window.scrollBy(0, d); }
  };
  pend = tarea;
  if (!apretado) setTimeout(tarea, 0);
}
const soltar = () => { apretado = false; if (pend) setTimeout(pend, 0); };
document.addEventListener('pointerdown', () => { apretado = true; }, true);
document.addEventListener('pointerup', soltar, true);
document.addEventListener('pointercancel', soltar, true);
document.addEventListener('keydown', () => { apretado = false; }, true);   // por si un clic quedó sin soltar
document.addEventListener('focusin', e => {
  const el = e.target;
  if (!el || !el.closest) return;
  if (el.closest('.asis') || el.matches('[data-change="asis-on"]')) return;   // el propio recuadro o el interruptor
  const cont = el.closest('[data-asistente]');
  if (!cont || !asisOn()) { if (caja) programar(quitarAsistente, null); return; }
  if (!el.matches('input, select, textarea')) return;    // botones: el recuadro queda donde está
  const zona = cont.dataset.asistente;
  programar(() => { if (el.isConnected && asisOn()) mostrar(el, zona); }, el);
});
const sincronizar = v => document.querySelectorAll('[data-change="asis-on"]').forEach(x => { x.checked = v; });
on('asis-on', (d, el) => { store.set(CLAVE, !!el.checked); sincronizar(!!el.checked); if (!el.checked) quitarAsistente(); });
on('asis-off', () => { store.set(CLAVE, false); sincronizar(false); quitarAsistente(); });
