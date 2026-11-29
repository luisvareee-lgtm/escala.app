// v2.42 · Portada: "Tu tienda en menos de 2 minutos". (v2.42.1: sin el selector de estilos por rubro)
const PASOS = [['00:20', 'Cuenta y estilo de tu rubro'], ['01:00', 'Subís tu PDF, Excel o foto'], ['01:35', 'Precio único o mayorista automático'], ['02:00', '¡Listo! Compartís en WhatsApp']];
export const rapidoHtml = () => `<section class="lp-sec lp-rapido" id="rapido"><h2>Tu tienda en menos de 2 minutos</h2>
  <ol class="lp-crono">${PASOS.map(([t, x], i) => `<li style="--i:${i}"><time>${t}</time><b>${x}</b></li>`).join('')}</ol></section>`;
