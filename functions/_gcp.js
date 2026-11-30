// v2.50 · Google Cloud con una cuenta de servicio (la usa el video con IA, Veo).
// Secreto en Cloudflare (Pages → Settings → Variables and Secrets): GCP_SA_JSON = el JSON ENTERO de la clave de la cuenta
// de servicio (con el rol "Vertex AI User"). Opcionales: GCP_PROJECT (si no, el project_id del JSON) y GCP_REGION
// (us-central1 de fábrica). El JSON se convierte en un token de 1 hora (JWT firmado RS256 con WebCrypto) que queda
// en memoria mientras dure. La clave privada nunca sale de este servidor ni se escribe en ningún registro.
let TOK = null;   // { token, exp, email }

const b64u = bytes => { let s = ''; const u = new Uint8Array(bytes); for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const b64uTxt = s => b64u(new TextEncoder().encode(s));
function pemADer(pem) {
  const b = String(pem).replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), s = atob(b), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u.buffer;
}

export function cuentaServicio(env) {
  try {
    const j = JSON.parse(String(env.GCP_SA_JSON || '').trim());
    if (j && j.client_email && j.private_key) {
      const proyecto = String(env.GCP_PROJECT || j.project_id || '').trim(), region = String(env.GCP_REGION || 'us-central1').trim();
      if (/^[a-z][a-z0-9-]{4,62}$/.test(proyecto) && /^[a-z]+-[a-z]+\d$/.test(region)) return { email: j.client_email, key: j.private_key, proyecto, region };
    }
  } catch (e) { }
  return null;
}
export const hayGcp = env => !!cuentaServicio(env);
export const olvidarToken = () => { TOK = null; };

export async function tokenGcp(env, ahora = Date.now()) {
  const sa = cuentaServicio(env); if (!sa) throw new Error('Falta la cuenta de servicio de Google Cloud.');
  if (TOK && TOK.email === sa.email && TOK.exp - 120000 > ahora) return TOK.token;
  const iat = Math.floor(ahora / 1000);
  const claims = { iss: sa.email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 };
  const base = `${b64uTxt(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64uTxt(JSON.stringify(claims))}`;
  let k;
  try { k = await crypto.subtle.importKey('pkcs8', pemADer(sa.key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']); }
  catch (e) { throw new Error('La clave de la cuenta de servicio no es válida (revisá que pegaste el JSON entero).'); }
  const jwt = base + '.' + b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k, new TextEncoder().encode(base)));
  let r;
  try {
    r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }).toString(), signal: AbortSignal.timeout(10000),
    });
  } catch (e) { throw new Error('No se pudo conectar con Google Cloud.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error(`Google Cloud no aceptó la cuenta de servicio (${r.status} ${String(d.error_description || d.error || '').slice(0, 120)})`);
  TOK = { token: d.access_token, exp: ahora + (Number(d.expires_in) || 3600) * 1000, email: sa.email };
  return TOK.token;
}
