// v2.39.2 · 🛡️ Admin: tiendas demo en paralelo.
//   crear  → crea una cuenta interna (sin email real ni contraseña conocida) y su tienda demo.
//   entrar → devuelve un pase de un solo uso para abrir esa demo "como dueño" en otra pestaña.
//   transferir → la pasa a la cuenta del cliente (admin_transferir, con la sesión del admin) y borra la cuenta interna.
//   borrar → borra la demo entera (su cuenta interna, la tienda, sus productos y pedidos de prueba).
// Solo para el admin de la plataforma y solo con tiendas marcadas como demo interna (la base lo verifica).
// La clave de servicio (SUPABASE_SERVICE_ROLE_KEY) se usa solo acá, en el servidor; nunca sale hacia el navegador.
import { json, rpc, usuarioDeToken, mismoOrigen } from '../_lib.js';

const SLUG = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
const aleatorio = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(x => x.toString(16).padStart(2, '0')).join(''); };

// Llamada a la API de administración de usuarios de Supabase Auth (con la clave de servicio)
async function authAdmin(env, camino, cuerpo) {
  let r;
  try {
    r = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/${camino}`, {
      method: 'POST',
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(10000),
    });
  } catch (e) { throw new Error(e.name === 'TimeoutError' ? 'Supabase no respondió a tiempo. Probá de nuevo.' : 'No se pudo conectar con Supabase.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Supabase no dejó crear la cuenta interna de la demo (' + r.status + ').');
  return d;
}
async function borrarUsuario(env, id) {
  try { const r = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` }, signal: AbortSignal.timeout(8000) }); return r.ok; } catch (e) { return false; }
}
// Una función de la base con la sesión del propio admin (así la base verifica que es admin, como en el panel)
async function rpcComoAdmin(env, request, fn, args) {
  let r;
  try {
    r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: env.SUPABASE_ANON_KEY, authorization: request.headers.get('authorization') || '', 'content-type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(10000) });
  } catch (e) { throw new Error('La base de datos no respondió a tiempo. Probá de nuevo.'); }
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch (e) { d = t; }
  if (!r.ok) throw new Error((d && d.message) || 'No se pudo completar (' + r.status + ').');
  return d;
}

export async function onRequestPost({ request, env }) {
  try {
    if (!mismoOrigen(request, env)) return json({ error: 'Origen no permitido' }, 403);
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: 'Falta configurar el servidor: cargá SUPABASE_URL, SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY en Cloudflare.' }, 500);
    const uid = await usuarioDeToken(env, request).catch(() => null);
    if (!uid) return json({ error: 'Iniciá sesión de nuevo.' }, 401);
    const b = await request.json().catch(() => ({}));
    const slug = String(b.slug || '').trim().toLowerCase();
    if (!SLUG.test(slug)) return json({ error: 'El enlace tiene que tener de 3 a 30 letras minúsculas, números o guiones.' }, 400);

    if (b.accion === 'crear') {
      try { await rpc(env, 'svc_demo_validar', { p_uid: uid, p_slug: slug }); } catch (e) { return json({ error: e.message }, 400); }
      // cuenta interna: email que nadie usa y contraseña aleatoria que no se guarda en ningún lado
      const u = await authAdmin(env, 'users', { email: `demo.${slug}.${aleatorio(4)}@demos.eskalapp.com`, password: aleatorio(24), email_confirm: true, user_metadata: { demo_interna: true } });
      const id = u.id || (u.user && u.user.id);
      if (!id) return json({ error: 'Supabase no devolvió la cuenta interna de la demo.' }, 502);
      try {
        const r = await rpc(env, 'svc_crear_demo', { p_uid: uid, p_owner: id, p_slug: slug, p_nombre: String(b.nombre || '').slice(0, 60), p_rubro: String(b.rubro || 'otro'), p_whatsapp: String(b.whatsapp || ''), p_modalidad: String(b.modalidad || 'minorista') });
        return json({ ok: true, slug: r.slug });
      } catch (e) { await borrarUsuario(env, id); return json({ error: e.message }, 400); }   // no deja cuentas sueltas
    }

    if (b.accion === 'entrar') {
      let email;
      try { email = await rpc(env, 'svc_demo_dueno', { p_uid: uid, p_slug: slug }); } catch (e) { return json({ error: e.message }, 403); }
      const l = await authAdmin(env, 'generate_link', { type: 'magiclink', email });   // no manda ningún email: solo arma el pase
      const tk = l.hashed_token || (l.properties && l.properties.hashed_token);
      if (!tk) return json({ error: 'Supabase no devolvió el pase para entrar.' }, 502);
      return json({ ok: true, token: tk, slug });
    }
    if (b.accion === 'transferir') {
      let viejo;
      try { viejo = await rpc(env, 'svc_demo_owner', { p_uid: uid, p_slug: slug }); } catch (e) { return json({ error: e.message }, 403); }
      let r;
      try { r = await rpcComoAdmin(env, request, 'admin_transferir', { p_slug: slug, p_email: String(b.email || ''), p_reiniciar_prueba: b.reiniciar !== false, p_whatsapp: b.whatsapp ? String(b.whatsapp) : null }); }
      catch (e) { return json({ error: e.message }, 400); }
      // la cuenta interna quedó sin tienda: se borra (la base confirma que es interna y que ya no tiene tienda)
      let limpia = false; try { if (await rpc(env, 'svc_cuenta_sin_tienda', { p_owner: viejo })) limpia = await borrarUsuario(env, viejo); } catch (e) { }
      return json(Object.assign({ ok: true, cuenta_interna_borrada: limpia }, r || {}));
    }

    if (b.accion === 'borrar') {
      let o;
      try { o = await rpc(env, 'svc_demo_owner', { p_uid: uid, p_slug: slug }); } catch (e) { return json({ error: e.message }, 403); }
      if (!(await borrarUsuario(env, o))) return json({ error: 'Supabase no dejó borrar la demo. Probá de nuevo.' }, 502);
      return json({ ok: true, slug });   // al borrar la cuenta interna se borran la tienda, sus productos y sus pedidos (en cascada)
    }
    return json({ error: 'Acción desconocida.' }, 400);
  } catch (e) {
    return json({ ok: false, error: e.message || 'No se pudo completar. Probá de nuevo.' });   // 200: un 502 lo tapa Cloudflare
  }
}
