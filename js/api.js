// Toda la comunicación con Supabase pasa por acá.
import { CONFIG } from './config.js';

// v2.28.1 · Enlaces del email (recuperar contraseña, confirmar cuenta). Antes el enlace volvía a "…/#/login" y Supabase
// le pegaba atrás "#access_token=…&type=recovery": quedaba "#/login#access_token=…", el navegador no lo reconocía y la
// persona caía en la portada sin poder poner la clave nueva. Acá se deja el fragmento limpio ANTES de crear el cliente
// (así también funcionan los emails que ya se mandaron) y se recuerda si era una recuperación o si el enlace venció.
export function leerEnlace() {
  const v = { recupero: false, error: '', desc: '' };
  try {
    let h = location.hash || '';
    const i = h.indexOf('#', 1);
    if (i > 0 && /(access_token|error|error_code)=/.test(h.slice(i))) { h = h.slice(i); history.replaceState(history.state, '', location.pathname + location.search + h); }
    const q = new URLSearchParams(h.replace(/^#/, '')), s = new URLSearchParams(location.search);
    v.recupero = q.get('type') === 'recovery' || s.get('clave') === 'nueva';
    v.error = q.get('error_code') || q.get('error') || s.get('error_code') || '';
    v.desc = q.get('error_description') || s.get('error_description') || '';
  } catch (e) { }
  return v;
}
export const ENLACE = leerEnlace();

// v2.39.2 · "Entrar a editar como dueño" (demos del admin): esa pestaña guarda su sesión aparte (sessionStorage),
// así la sesión del admin en las otras pestañas no se toca. Se cierra la pestaña y listo.
export const COMO_DUENO = (() => { try { return location.hash.indexOf('#/como-dueno') === 0 || sessionStorage.getItem('esk:como') === '1'; } catch (e) { return false; } })();
export const sb = (window.__SB_TEST__) ? window.__SB_TEST__
  : window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, COMO_DUENO
    ? { auth: { storage: window.sessionStorage, storageKey: 'esk-como-dueno', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } }
    : { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });

// v2.35 · equipo: Ventas y Depósito leen productos y renglones de pedidos SIN costos (por funciones de la base)
let ROL_EQUIPO = null;
export const modoEquipo = r => { ROL_EQUIPO = r || null; };
const sinCostos = () => ROL_EQUIPO === 'ventas' || ROL_EQUIPO === 'deposito';
const amable = m => {
  m = String(m || '');
  if (ROL_EQUIPO && /row-level security|permission denied/i.test(m)) return 'Tu rol no permite hacer esto. Pedíselo al dueño de la tienda.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Sin conexión. Revisá tu internet e intentá de nuevo.';
  if (/Invalid login credentials/i.test(m)) return 'Email o contraseña incorrectos.';
  if (/User already registered/i.test(m)) return 'Ese email ya tiene una cuenta. Iniciá sesión.';
  if (/Email not confirmed/i.test(m)) return 'Falta confirmar tu email. Revisá tu casilla (y spam).';
  if (/Password should be at least/i.test(m)) return 'La contraseña debe tener al menos 8 caracteres.';
  if (/should be different from the old password|same_password/i.test(m)) return 'Elegí una contraseña distinta a la anterior.';
  if (/Auth session missing|session_not_found|JWT expired/i.test(m)) return 'El enlace venció. Pedí uno nuevo en “Olvidé mi contraseña”.';
  if (/For security purposes|rate limit|over_email_send_rate_limit/i.test(m)) return 'Ya te mandamos un enlace hace poco. Esperá un minuto y probá de nuevo.';
  if (/rate limit|too many/i.test(m)) return 'Demasiados intentos. Esperá unos minutos.';
  if (/margenes_ordenados/.test(m)) return 'Los márgenes deben ir de mayor a menor: el de 1 unidad, el más alto; el de mayor cantidad, el más bajo.';
  if (/tenants_escala_cant_chk/.test(m)) return 'Las cantidades van de menor a mayor, desde 2 (por ejemplo x3 · x6 · x12).';
  if (/tenants_usd_desde_chk/.test(m)) return 'Elegí desde qué cantidad se cobra en dólares entre las de tu escala.';
  if (/tenants_escalas_chk/.test(m)) return 'Revisá tus escalas: cada una con nombre, cantidades de menor a mayor, márgenes de mayor a menor y cada categoría en una sola escala.';
  if (/products_precio_fijo_chk/.test(m)) return 'El precio de venta fijo tiene que ser mayor a $0.';
  if (/products_escala_chk/.test(m)) return 'Esa escala no existe. Elegí otra.';
  if (/products_precios_cant_chk/.test(m)) return 'Precios por cantidad: de 2 a 8, el primero desde 1 unidad, las cantidades de menor a mayor y el precio sin subir.';
  if (/products_minimo_chk/.test(m)) return 'La compra mínima del producto va de 2 a 99.999 unidades (vacío = desde 1).';
  if (/Could not find the '(precios_cant|minimo)' column|column .*(precios_cant|minimo).* does not exist/i.test(m)) return 'Falta correr la migración 40 en Supabase (precios por producto).';
  if (/column .*(escala_cant|usd_desde|escalas|precio_fijo).* does not exist|Could not find the '(escala_cant|usd_desde|escalas|precio_fijo|escala)' column/i.test(m)) return 'Falta correr la migración 39 en Supabase (escalas a medida).';
  if (/tenants_envios_chk/.test(m)) return 'Revisá los métodos de envío: cada uno necesita nombre (2 a 60 letras) y un costo válido.';
  if (/tenants_diseno_chk/.test(m)) return 'Revisá el diseño: algún texto es muy largo o la imagen no es un enlace https://.';
  if (/orders_nota_chk|orders_seg_chk/.test(m)) return 'La nota admite hasta 500 caracteres y el seguimiento hasta 120.';
  if (/violates check constraint/.test(m)) return 'Algún dato no es válido. Revisá los valores e intentá de nuevo.';
  return m;
};
const sinError = d => { if (d && d.error) throw new Error(d.error); return d; };
const ok = ({ data, error }) => { if (error) throw new Error(amable(error.message)); return data; };

// PostgREST devuelve como máximo 1000 filas por consulta: se pide por páginas para que "productos ilimitados" sea cierto.
async function todo(armar) {
  const PAG = 1000; let desde = 0; const out = [];
  for (;;) {
    const lote = ok(await armar().range(desde, desde + PAG - 1));
    out.push(...lote);
    if (lote.length < PAG) return out;
    desde += PAG;
  }
}

// Llama a una Pages Function del propio sitio (/api/...). Las que actúan por el comerciante llevan su sesión.
async function llamarFn(ruta, cuerpo, conSesion) {
  const h = { 'content-type': 'application/json' };
  if (conSesion) { const ses = (await sb.auth.getSession()).data.session; if (!ses || !ses.access_token) throw new Error('Iniciá sesión de nuevo.'); h.authorization = 'Bearer ' + ses.access_token; }
  let r; try { r = await fetch(ruta, { method: 'POST', headers: h, body: JSON.stringify(cuerpo) }); } catch (e) { throw new Error(amable('Failed to fetch')); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Error del servidor (' + r.status + ')');
  return d;
}

// v2.36.1 · Lee la respuesta de /api/ayuda y /api/ficha aunque no sea JSON (una página de error de Cloudflare)
// y arma un mensaje con lo que pasó, para saber qué arreglar sin abrir la consola.
async function leerIA(r, que) {
  const t = await r.text().catch(() => ''); let d = null;
  try { d = JSON.parse(t); } catch (e) { }
  if (!d) { console.warn(`/api (${que}) respondió ${r.status} sin JSON:`, t.slice(0, 300)); throw new Error(`No se pudo consultar ${que} (el servidor respondió ${r.status}${/cloudflare/i.test(t) ? ', página de error de Cloudflare' : ''}). Probá de nuevo.`); }
  if (d.ok === false || (!r.ok && !(r.status === 503 && d.sinIA))) {
    if (d.diag || d.detalle) console.warn(`/api (${que}) falló:`, d.detalle || '', d.diag || '');
    throw new Error((d.error || `No se pudo consultar ${que}. Probá de nuevo.`) + (d.detalle ? ` (detalle: ${d.detalle})` : ''));
  }
  return d;
}
export const api = {
  // ---- público (comprador)
  tienda: async slug => ok(await sb.from('v_tiendas_publicas').select('*').eq('slug', slug).maybeSingle()),
  slugActual: async slug => { try { return ok(await sb.rpc('slug_actual', { p_slug: slug })) || null; } catch (e) { return null; } },   // v2.39: enlace viejo → nuevo
  productos: slug => todo(() => sb.from('v_productos_publicos').select('*').eq('tienda', slug).order('categoria').order('nombre').order('id')),
  // carruseles "nuevos" / "más vendidos" (solo el orden) y medición de visitas / al carrito
  vitrinaIds: async (slug, modo) => (ok(await sb.rpc('vitrina_ids', { p_slug: slug, p_modo: modo })) || []).map(r => r.producto || r),
  actividad: async (slug, vistas, carrito) => { const { error } = await sb.rpc('registrar_actividad', { p_slug: slug, p_vistas: vistas, p_carrito: carrito }); if (error) throw new Error(error.message); },
  // v2.33: visita anónima por día y por origen (entró → miró → carrito → pedido)
  visita: async (slug, origen, etapas) => { const { error } = await sb.rpc('registrar_visita', { p_slug: slug, p_origen: origen, p_etapas: etapas }); if (error) throw new Error(error.message); },
  listaMayorista: async (slug, codigo) => {
    const filas = ok(await sb.rpc('catalogo_mayorista', { p_slug: slug, p_codigo: codigo || null })) || [];
    if (filas.length === 1 && !filas[0].producto_id) throw new Error('Código de revendedor incorrecto.');   // el servidor marca el error sin excepción
    return filas;
  },
  // v2.34 · pedido en dólares o USDT: el mismo cálculo en pesos, pasado a dólares con la cotización del comercio
  crearPedidoUsd: async (slug, cliente, items, modo, codigo, medio, ref) =>
    sinError(ok(await sb.rpc('crear_pedido_usd', { p_slug: slug, p_cliente: cliente, p_items: items, p_modo: modo, p_codigo: codigo || null, p_medio: medio, p_ref: ref || null }))),
  crearPedido: async (slug, cliente, items, modo, codigo, medio, ref) =>
    sinError(ok(await sb.rpc('crear_pedido', { p_slug: slug, p_cliente: cliente, p_items: items, p_modo: modo, p_codigo: codigo || null, p_medio: medio, p_ref: ref || null }))),
  guardarCarrito: async (slug, nombre, whatsapp, items, total) =>
    ok(await sb.rpc('guardar_carrito', { p_slug: slug, p_nombre: nombre, p_whatsapp: whatsapp, p_items: items, p_total: total })),

  // ---- cuenta
  onAuth: cb => sb.auth.onAuthStateChange((ev) => cb(ev)),
  session: async () => (await sb.auth.getSession()).data.session,
  registrar: async (email, password) => ok(await sb.auth.signUp({ email, password })),
  entrar: async (email, password) => ok(await sb.auth.signInWithPassword({ email, password })),
  // v2.34 · Ingreso con Google. El botón aparece solo si Google está activado en Supabase (Authentication → Providers).
  proveedores: async () => {
    if (!CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_ANON_KEY) return {};
    try { const r = await fetch(CONFIG.SUPABASE_URL.replace(/\/+$/, '') + '/auth/v1/settings', { headers: { apikey: CONFIG.SUPABASE_ANON_KEY } }); if (!r.ok) return {}; const j = await r.json(); return (j && j.external) || {}; } catch (e) { return {}; }
  },
  // v2.35 · Ayuda con IA: la pregunta, los artículos de ayuda parecidos y la pantalla (nada de clientes)
  ayudaIA: async (pregunta, arts, pantalla) => {
    const ses = (await sb.auth.getSession()).data.session; if (!ses || !ses.access_token) throw new Error('Iniciá sesión de nuevo.');
    let r; try { r = await fetch('/api/ayuda', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ses.access_token }, body: JSON.stringify({ pregunta, arts, pantalla }) }); } catch (e) { throw new Error(amable('Failed to fetch')); }
    const d = await leerIA(r, 'la ayuda');
    if (r.status === 503 && d.sinIA) return { sinIA: true };
    return d;
  },
  // v2.36 · Fichas comerciales con IA: los datos del producto que están en el formulario (nada de costos ni de clientes)
  fichaIA: async datos => {
    const ses = (await sb.auth.getSession()).data.session; if (!ses || !ses.access_token) throw new Error('Iniciá sesión de nuevo.');
    let r; try { r = await fetch('/api/ficha', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ses.access_token }, body: JSON.stringify(datos) }); } catch (e) { throw new Error(amable('Failed to fetch')); }
    const d = await leerIA(r, 'la ficha');
    if (r.status === 503 && d.sinIA) throw new Error('Las fichas con IA todavía no están activadas. Escribinos a soporte.');
    return d;
  },
  // v2.37 · Foto con IA para el flyer: la foto del producto (achicada) y el pedido de estilo; vuelve la imagen
  flyerIA: async datos => {
    const ses = (await sb.auth.getSession()).data.session; if (!ses || !ses.access_token) throw new Error('Iniciá sesión de nuevo.');
    let r; try { r = await fetch('/api/flyer-ia', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ses.access_token }, body: JSON.stringify(datos) }); } catch (e) { throw new Error(amable('Failed to fetch')); }
    const d = await leerIA(r, 'la foto con IA');
    if (r.status === 503 && d.sinIA) throw new Error('La foto con IA todavía no está activada. Escribinos a soporte.');
    if (!d.imagen) throw new Error('La IA no devolvió la foto. Probá de nuevo.');
    return d;
  },
  // v2.49 · Leer con IA una foto de una lista (o de un producto con su precio): vuelven los productos leídos
  leerListaIA: async datos => {
    const ses = (await sb.auth.getSession()).data.session; if (!ses || !ses.access_token) throw new Error('Iniciá sesión de nuevo.');
    let r; try { r = await fetch('/api/leer-lista', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ses.access_token }, body: JSON.stringify(datos) }); } catch (e) { throw new Error(amable('Failed to fetch')); }
    const d = await leerIA(r, 'la lectura con IA');
    if (r.status === 503 && d.sinIA) throw new Error('La lectura con IA todavía no está activada. Escribinos a soporte.');
    return d;
  },
  // v2.36 · Auditor comercial (lo calcula la base: el dueño y Administración, en Eskala IA)
  auditor: async () => ok(await sb.rpc('auditor_comercial')),
  auditorSemanal: async (tid, v) => { ok(await sb.from('tenants').update({ auditor_semanal: !!v }).eq('id', tid)); },
  entrarGoogle: async () => ok(await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + '/app#/panel', queryParams: { prompt: 'select_account' } } })),
  salir: async () => { await sb.auth.signOut(); },
  // sin "#" en la vuelta: Supabase agrega los datos de la sesión en el fragmento (y ?clave=nueva avisa que es para cambiar la clave)
  olvide: async email => ok(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname + '?clave=nueva' })),
  nuevaClave: async password => ok(await sb.auth.updateUser({ password })),

  // ---- comerciante (RLS: solo ve lo suyo)
  miTienda: async () => ok(await sb.from('tenants').select('*').maybeSingle()),
  // Programa Fundadores, sugerencias y administración (v2.17)
  cupos: async () => ok(await sb.rpc('fundadores_cupos')),
  esAdmin: async () => ok(await sb.rpc('es_admin')),
  enviarSugerencia: async texto => { ok(await sb.rpc('enviar_sugerencia', { p_texto: texto })); },
  adminTiendas: async () => ok(await sb.rpc('admin_tiendas')) || [],
  adminSugerencias: async () => ok(await sb.rpc('admin_sugerencias')) || [],
  adminPrueba: async (slug, accion, dias) => ok(await sb.rpc('admin_prueba', { p_slug: slug, p_accion: accion, p_dias: dias })),
  adminFundador: async (slug, valor) => ok(await sb.rpc('admin_fundador', { p_slug: slug, p_valor: valor })),
  adminConfig: async (cupos, dias, prueba) => ok(await sb.rpc('admin_config', { p_cupos: cupos, p_dias: dias, p_prueba: prueba })),
  // cobros de planes (v2.23)
  adminPlan: async (slug, plan, meses, monto, medio, nota) => ok(await sb.rpc('admin_plan', { p_slug: slug, p_plan: plan, p_meses: meses, p_monto: monto, p_medio: medio, p_nota: nota })),
  adminTransferir: async (slug, email, reiniciar, whatsapp) => ok(await sb.rpc('admin_transferir', { p_slug: slug, p_email: email, p_reiniciar_prueba: !!reiniciar, p_whatsapp: whatsapp || null })),   // v2.39
  // v2.39 · cambiar el enlace (slug): la dueña mientras no tenga pedidos; el admin, siempre. El viejo sigue llevando a la tienda.
  slugDisponible: async (slug, de) => ok(await sb.rpc('slug_disponible', de ? { p_slug: slug, p_de: de } : { p_slug: slug })) || { ok: false },
  cambiarSlug: async slug => ok(await sb.rpc('cambiar_slug', { p_slug: slug })),
  // v2.39.2 · demos en paralelo (la cuenta interna la crea el servidor; ver functions/api/admin-demo.js)
  adminCrearDemo: datos => llamarFn('/api/admin-demo', Object.assign({ accion: 'crear' }, datos), true).then(d => { if (d.ok === false) throw new Error(d.error); return d; }),
  adminLimiteGratis: async (slug, limite) => ok(await sb.rpc('admin_limite_gratis', { p_slug: slug, p_limite: limite })),   // v2.40
  adminTransferirDemo: (slug, email, reiniciar, whatsapp) => llamarFn('/api/admin-demo', { accion: 'transferir', slug, email, reiniciar: !!reiniciar, whatsapp: whatsapp || null }, true).then(d => { if (d.ok === false) throw new Error(d.error); return d; }),
  adminBorrarDemo: slug => llamarFn('/api/admin-demo', { accion: 'borrar', slug }, true).then(d => { if (d.ok === false) throw new Error(d.error); return d; }),
  adminPaseDemo: slug => llamarFn('/api/admin-demo', { accion: 'entrar', slug }, true).then(d => { if (d.ok === false || !d.token) throw new Error(d.error || 'No se pudo entrar.'); return d; }),
  entrarComoDueno: async token => {   // 'magiclink' (versiones de Supabase Auth anteriores) o 'email' (las nuevas)
    let { error } = await sb.auth.verifyOtp({ token_hash: token, type: 'magiclink' });
    if (error) ({ error } = await sb.auth.verifyOtp({ token_hash: token, type: 'email' }));
    if (error) throw new Error('El pase para entrar venció. Volvé a tocar "Entrar a editar" en Admin.');
  },
  adminCambiarSlug: async (slug, nuevo) => ok(await sb.rpc('admin_cambiar_slug', { p_slug: slug, p_nuevo: nuevo })),
  adminEstado: async (slug, activa) => ok(await sb.rpc('admin_estado', { p_slug: slug, p_activa: activa })),
  adminPagos: async () => ok(await sb.rpc('admin_pagos')) || [],
  // v2.31 · Demos con tiendas reales (con permiso de la dueña; la portada la elige el admin)
  tiendaDemo: async slug => { try { return !!ok(await sb.rpc('tienda_demo', { p_slug: slug })); } catch (e) { return false; } },
  listaMayoristaDemo: async slug => ok(await sb.rpc('catalogo_mayorista_demo', { p_slug: slug })) || [],
  // v2.45 · catálogo maestro: buscar (hasta 300 nombres), contar el uso y que el administrador sume o corrija
  maestroBuscar: async nombres => ok(await sb.rpc('maestro_buscar', { p_nombres: nombres })) || [],
  productosCompletar: async lista => ok(await sb.rpc('productos_completar', { p: lista })),   // v2.50.1
  maestroUsado: async ids => { try { await sb.rpc('maestro_usado', { p_ids: ids }); } catch (e) { } },
  maestroGuardar: async p => ok(await sb.rpc('maestro_guardar', { p })),
  // v2.49 · marcas del catálogo (para agrupar por marca), sugerencias de los comercios y carga por CSV (administrador)
  maestroMarcas: async () => { try { return ok(await sb.rpc('maestro_marcas')) || []; } catch (e) { return []; } },
  maestroSugerir: async p => { try { return ok(await sb.rpc('maestro_sugerir', { p })); } catch (e) { return 0; } },
  maestroSugerencias: async lim => ok(await sb.rpc('maestro_sugerencias', { p_limite: lim || 50 })) || [],
  maestroResolver: async (id, si, datos) => ok(await sb.rpc('maestro_resolver', { p_id: id, p_ok: !!si, p_datos: datos || null })),
  maestroLote: async filas => ok(await sb.rpc('maestro_guardar_lote', { p: filas })),
  maestroTotales: async () => ok(await sb.rpc('maestro_totales')),
  // v2.50 · Video con IA: empezar (foto 9:16 armada en el panel) y preguntar cómo va; al terminar vuelve el video
  videoIA: async datos => {
    const ses = (await sb.auth.getSession()).data.session; if (!ses || !ses.access_token) throw new Error('Iniciá sesión de nuevo.');
    let r; try { r = await fetch('/api/video-ia', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ses.access_token }, body: JSON.stringify(datos) }); } catch (e) { throw new Error(amable('Failed to fetch')); }
    const d = await leerIA(r, 'el video con IA');
    if (r.status === 503 && d.sinIA) throw new Error('El video con IA todavía no está activado. Escribinos a soporte.');
    if (!d.job) throw new Error('No se pudo empezar el video. Probá de nuevo.');
    return d;
  },
  videoIAEstado: async job => {
    const ses = (await sb.auth.getSession()).data.session; if (!ses || !ses.access_token) throw new Error('Iniciá sesión de nuevo.');
    let r; try { r = await fetch('/api/video-ia?job=' + encodeURIComponent(job), { headers: { authorization: 'Bearer ' + ses.access_token } }); } catch (e) { return { estado: 'generando', red: true }; }
    if (r.ok && /^video\//.test(r.headers.get('content-type') || '')) return { estado: 'listo', blob: await r.blob() };
    return leerIA(r, 'el video con IA');
  },
  iaMisCupos: async () => ok(await sb.rpc('ia_mis_cupos')),
  adminIA: async () => ok(await sb.rpc('admin_ia')),
  adminIAGuardar: async p => ok(await sb.rpc('admin_ia_guardar', { p })),
  demosPublicas: async () => { try { return ok(await sb.rpc('demos_publicas')) || []; } catch (e) { return []; } },
  adminDemos: async () => { try { return ok(await sb.rpc('admin_demos')) || []; } catch (e) { return []; } },
  adminDemoPortada: async (slug, valor, orden) => ok(await sb.rpc('admin_demo_portada', { p_slug: slug, p_valor: valor, p_orden: orden ?? null })),
  adminSugEstado: async (id, estado) => { ok(await sb.rpc('admin_sugerencia_estado', { p_id: id, p_estado: estado })); },
  crearTienda: async d => ok(await sb.rpc('crear_tienda', { p_slug: d.slug, p_nombre: d.nombre, p_rubro: d.rubro, p_whatsapp: d.whatsapp, p_modalidad: d.modalidad, p_plan: d.plan })),
  guardarTienda: async (id, cambios) => ok(await sb.from('tenants').update(cambios).eq('id', id).select().maybeSingle()),
  setCodigo: async c => ok(await sb.rpc('set_codigo_revendedor', { p_codigo: c || null })),
  misProductos: async () => sinCostos() ? ok(await sb.rpc('equipo_productos')) || [] : todo(() => sb.from('products').select('*').order('created_at', { ascending: false }).order('id')),
  guardarProducto: async (id, d) => id
    ? ok(await sb.from('products').update(d).eq('id', id).select().maybeSingle())
    : ok(await sb.from('products').insert(d).select().maybeSingle()),
  insertarProductos: async filas => { for (let i = 0; i < filas.length; i += 500) ok(await sb.from('products').insert(filas.slice(i, i + 500))); },
  borrarProducto: async id => ok(await sb.from('products').delete().eq('id', id)),
  // edición y borrado masivo (todo junto en la base: o se aplica a todos o a ninguno)
  editarMasivo: async (ids, cambios) => ok(await sb.rpc('editar_productos_masivo', { p_ids: ids, p_cambios: cambios })),
  borrarMasivo: async ids => ok(await sb.rpc('borrar_productos', { p_ids: ids })),
  promoMasivo: async (ids, promo) => ok(await sb.rpc('poner_promo', { p_ids: ids, p_promo: promo })),   // v2.25 (null = quitar)
  // v2.26: Promociones (por cantidad y por monto), cupones y la promo propia de un producto
  misPromos: async () => ok(await sb.from('promociones').select('*').order('created_at', { ascending: false })),
  guardarPromo: async (id, datos) => ok(id ? await sb.from('promociones').update(datos).eq('id', id).select().maybeSingle() : await sb.from('promociones').insert(datos).select().maybeSingle()),
  borrarPromo: async id => ok(await sb.from('promociones').delete().eq('id', id)),
  misCupones: async () => ok(await sb.from('cupones').select('*').order('created_at', { ascending: false })),
  // v2.30 · Presupuestos (el total y el número los pone la base) y el enlace público para tu cliente
  misPresupuestos: () => todo(() => sb.from('presupuestos').select('*').order('created_at', { ascending: false }).order('id')),
  guardarPresupuesto: async (id, d) => id ? ok(await sb.from('presupuestos').update(d).eq('id', id).select().maybeSingle()) : ok(await sb.from('presupuestos').insert(d).select().maybeSingle()),
  borrarPresupuesto: async id => ok(await sb.from('presupuestos').delete().eq('id', id)),
  presupuestoAPedido: async (id, medio) => ok(await sb.rpc('presupuesto_a_pedido', { p_id: id, p_medio: medio })),
  verPresupuesto: async token => ok(await sb.rpc('ver_presupuesto', { p_token: token })),
  aceptarPresupuesto: async token => ok(await sb.rpc('aceptar_presupuesto', { p_token: token })),
  guardarCupon: async (id, datos) => ok(id ? await sb.from('cupones').update(datos).eq('id', id).select().maybeSingle() : await sb.from('cupones').insert(datos).select().maybeSingle()),
  borrarCupon: async id => ok(await sb.from('cupones').delete().eq('id', id)),
  promoProducto: async (pid, regla) => ok(await sb.rpc('promo_producto', { p_pid: pid, p_regla: regla })),
  cuponVer: async (slug, codigo, wsp) => ok(await sb.rpc('cupon_ver', { p_slug: slug, p_codigo: codigo, p_wsp: wsp || null })),
  statsVistas: async dias => ok(await sb.rpc('estadisticas_vistas', { p_dias: dias })) || [],
  // v2.33: estadísticas del Resumen (en Gratis: visitas, más vistos; desde Pro: origen y embudo — el corte lo hace la base)
  statsTienda: async dias => ok(await sb.rpc('estadisticas_tienda', { p_dias: dias })),
  // v2.33: ¿la tienda ya usa estas herramientas? (para que la vista simple nunca esconda algo en uso)
  usoHerramientas: async () => {
    const hay = async (tabla, col) => { try { const { data, error } = await sb.from(tabla).select(col).limit(1); return !error && !!(data && data.length); } catch (e) { return false; } };
    const [presupuestos, gastos, seguimiento] = await Promise.all([hay('presupuestos', 'id'), hay('gastos', 'id'), hay('clientes_seguimiento', 'wsp')]);
    return { presupuestos, gastos, seguimiento };
  },
  misPedidos: async () => ok(await sb.from('orders').select('*').order('created_at', { ascending: false }).limit(300)),
  itemsPedido: async id => ok(await sb.from('order_items').select('*').eq('order_id', id)),
  estadoPedido: async (id, estado) => ok(await sb.from('orders').update({ estado }).eq('id', id).select().maybeSingle()),
  recibirMercaderia: async lineas => ok(await sb.rpc('recibir_mercaderia', { p_lineas: lineas })),
  actualizarPedido: async (id, cambios) => ok(await sb.from('orders').update(cambios).eq('id', id).select().maybeSingle()),
  misGastos: () => todo(() => sb.from('gastos').select('*').order('fecha', { ascending: false }).order('id')),
  guardarGasto: async (id, d) => id ? ok(await sb.from('gastos').update(d).eq('id', id).select().maybeSingle()) : ok(await sb.from('gastos').insert(d).select().maybeSingle()),
  borrarGasto: async id => ok(await sb.from('gastos').delete().eq('id', id)),
  misCarritos: async () => ok(await sb.from('carritos_pendientes').select('*').order('updated_at', { ascending: false })),
  marcarCarrito: async id => ok(await sb.from('carritos_pendientes').update({ recontactado: true }).eq('id', id)),
  borrarCarrito: async id => ok(await sb.from('carritos_pendientes').delete().eq('id', id)),
  ajustarCostos: async (pct, cat) => ok(await sb.rpc('ajustar_costos', { p_pct: pct, p_categoria: cat || null })),
  pedidosTodos: () => todo(() => sb.from('orders').select('*').order('created_at', { ascending: false }).order('id')),
  itemsTodos: async () => sinCostos() ? ok(await sb.rpc('equipo_items')) || [] : todo(() => sb.from('order_items').select('*').order('id', { ascending: false })),
  // v2.35 · Tu equipo (Eskala IA): invitar, cambiar el rol, pausar y quitar · al entrar, la persona se une sola por su email
  equipoPanel: async () => ok(await sb.rpc('equipo_panel')),
  equipoStock: async (id, stock) => ok(await sb.rpc('equipo_stock', { p_id: id, p_stock: stock })),
  misMiembros: async () => ok(await sb.from('tenant_miembros').select('*').order('created_at')),
  invitarMiembro: async (tenantId, email, nombre, rol) => ok(await sb.from('tenant_miembros').insert({ tenant_id: tenantId, email, nombre: nombre || null, rol }).select().maybeSingle()),
  editarMiembro: async (id, cambios) => ok(await sb.from('tenant_miembros').update(cambios).eq('id', id).select().maybeSingle()),
  quitarMiembro: async id => ok(await sb.from('tenant_miembros').delete().eq('id', id)),
  misRevendedores: async () => ok(await sb.from('sub_revendedores').select('*').order('created_at', { ascending: false }).order('id')),
  guardarRevendedor: async (id, d) => id ? ok(await sb.from('sub_revendedores').update(d).eq('id', id).select().maybeSingle()) : ok(await sb.from('sub_revendedores').insert(d).select().maybeSingle()),
  borrarRevendedor: async id => ok(await sb.from('sub_revendedores').delete().eq('id', id)),
  liquidar: async (id, v) => ok(await sb.from('orders').update({ comision_liquidada: v }).eq('id', id).select().maybeSingle()),
  misProveedores: () => todo(() => sb.from('product_suppliers').select('*').order('updated_at', { ascending: false }).order('id')),
  cargarOferta: async (prov, items) => ok(await sb.rpc('cargar_oferta_proveedor', { p_proveedor: prov, p_items: items })),
  aplicarProvMin: async ids => ok(await sb.rpc('aplicar_proveedor_minimo', { p_ids: ids })),
  cargarRefs: async (comp, items) => ok(await sb.rpc('cargar_refs_competencia', { p_competidor: comp, p_items: items })),
  analisis: async () => ok(await sb.rpc('analisis_precios')),
  aplicarMargen: async ids => ok(await sb.rpc('aplicar_margen_sugerido', { p_ids: ids })),
  async subirFoto(tenantId, blob, nombre) {
    const ruta = tenantId + '/' + nombre + '.webp';
    const r = await sb.storage.from('fotos').upload(ruta, blob, { contentType: blob.type || 'image/webp', upsert: true });
    if (r.error) throw new Error(amable(r.error.message));
    return sb.storage.from('fotos').getPublicUrl(ruta).data.publicUrl + '?v=' + Date.now();
  },
  eventos: async () => ok(await sb.from('tenant_events').select('*').order('created_at', { ascending: false }).limit(10)),

  // integraciones (plan Full API): Mercado Pago, webhook
  estadoIntegraciones: async () => ok(await sb.rpc('estado_integraciones')),
  guardarIntegraciones: async (token, quitar, nuevoSecreto) => ok(await sb.rpc('guardar_integraciones', { p_mp_token: token || null, p_quitar_mp: !!quitar, p_nuevo_secreto: !!nuevoSecreto })),
  probarWebhook: () => llamarFn('/api/webhook-test', {}, true),
  // leer la web pública de un proveedor (v2.18): texto/JSON de una página, o una foto como Blob
  leerWeb: (url, extra = {}) => llamarFn('/api/leer-web', { url, ...extra }, true),
  // traducción automática al español (v2.19) y cotizaciones de referencia (unidades por dólar)
  traducir: async (textos, de) => (await llamarFn('/api/traducir', { textos, de }, true)).textos || [],
  async cambio() { try { const r = await fetch('/api/cambio'); return await r.json(); } catch (e) { return { ok: false, tasas: {} }; } },
  async fotoWeb(url) {
    const ses = (await sb.auth.getSession()).data.session; if (!ses || !ses.access_token) throw new Error('Iniciá sesión de nuevo.');
    let r; try { r = await fetch('/api/leer-web', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ses.access_token }, body: JSON.stringify({ url, tipo: 'imagen' }) }); } catch (e) { throw new Error(amable('Failed to fetch')); }
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || 'No se pudo traer la foto (' + r.status + ')'); }
    const b = await r.blob(); if (!/^image\//.test(b.type)) throw new Error('Ese enlace no es una foto.');
    return b;
  },
  mpPreferencia: (slug, pedido) => llamarFn('/api/mp-preferencia', { slug, pedido }, false),
  // avisos de pedidos al celular (v2.23)
  async pushClave() {
    const ses = (await sb.auth.getSession()).data.session; if (!ses || !ses.access_token) throw new Error('Iniciá sesión de nuevo.');
    let r; try { r = await fetch('/api/push-clave', { headers: { authorization: 'Bearer ' + ses.access_token } }); } catch (e) { throw new Error(amable('Failed to fetch')); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.pub) throw new Error(d.error || 'No se pudo preparar el aviso (' + r.status + ')');
    return d.pub;
  },
  pushSuscribir: async (endpoint, p256dh, auth, disp) => ok(await sb.rpc('push_suscribir', { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_dispositivo: disp || null })),
  pushQuitar: async endpoint => ok(await sb.rpc('push_quitar', { p_endpoint: endpoint })),
  pushCuantos: async () => ok(await sb.rpc('push_cuantos')) || 0,
  pushPrueba: () => llamarFn('/api/push-prueba', {}, true),
  // seguimiento de clientes (v2.23): a quién le escribiste y cuándo
  segContactos: async () => ok(await sb.from('clientes_seguimiento').select('wsp,contactado_at,veces')) || [],
  segContactado: async wsp => ok(await sb.rpc('seguimiento_contactado', { p_wsp: wsp })),

  // pedidos en vivo (si Realtime está activo en el proyecto; si falla, el panel igual funciona)
  escucharPedidos(tenantId, cb) {
    try {
      const ch = sb.channel('pedidos-' + tenantId)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders', filter: 'tenant_id=eq.' + tenantId }, cb)
        .subscribe();
      return () => { try { sb.removeChannel(ch); } catch (e) { } };
    } catch (e) { return () => { }; }
  }
};
