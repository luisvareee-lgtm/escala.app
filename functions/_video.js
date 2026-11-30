// v2.50 · Motores del video con IA (Estudio Pro). Se prueban en orden y, si uno no está disponible, pasa al siguiente:
//   veo-lite  → Veo 3.1 Lite en Google Cloud (cuenta de servicio): 6 s, 720p, 9:16, sin sonido · ≈ US$0,18
//   veo-fast  → Veo 3.1 Fast en Google Cloud: lo mismo, más caro · ≈ US$0,48
//   omni      → Gemini Omni 1.1 Flash con la clave de Gemini (3 a 10 s, con sonido; se recorta a 6 s) · ≈ US$0,81
// VIDEO_MOTORES en Cloudflare (ej. "veo-lite,omni") cambia el orden o saca motores. Cada uso anota el costo del motor
// que lo hizo, así el gasto en Admin es el real. Todos los llamados tienen techo de tiempo.
import { cuentaServicio, hayGcp, tokenGcp } from './_gcp.js';
import { limpio } from './_ia.js';

export const SEG = 6;
export const MOTORES = {
  'veo-lite': { modelo: 'veo-3.1-lite-generate-001', costo: 0.18, nube: true },
  'veo-fast': { modelo: 'veo-3.1-fast-generate-001', costo: 0.48, nube: true },
  omni: { modelo: 'gemini-omni-1.1-flash', costo: 0.81, nube: false },
};
const claveGemini = env => String(env.GEMINI_API_KEY || '').trim();
export function motores(env) {
  const orden = String(env.VIDEO_MOTORES || 'veo-lite,veo-fast,omni').split(',').map(s => s.trim()).filter(k => MOTORES[k]);
  return [...new Set(orden)].filter(k => MOTORES[k].nube ? hayGcp(env) : !!claveGemini(env));
}

// ---------- prompts: movimiento elegido + ambiente según la estética del rubro ----------
const AMBIENTE = {
  lujo: 'Delicate mist and a few floating petals drift slowly around it while warm golden light glints softly',
  beauty: 'Tiny water droplets and soft ripples move gently around it on a clean light marble surface with airy pastel light',
  moda: 'Fabric in the background moves gently in a soft breeze while natural window light shifts slowly',
  urbano: 'Neon reflections slide slowly across the scene and a light haze drifts in the background',
  tech: 'Cool LED light streaks slide slowly across the glossy surface while subtle particles float',
  gourmet: 'Steam rises gently and warm light flickers softly while small fresh ingredients settle around it',
  hogar: 'Soft morning sunlight moves slowly across the scene and dust motes float in the air',
  industrial: 'A few sparks drift softly in the dark background while a hard side light moves slowly across the metal',
  kids: 'Soft pastel confetti and small bubbles float slowly around it with cheerful even light',
  natural: 'Leaves sway softly in a light breeze and dappled sunlight moves slowly over the scene',
  creativo: 'Paper shapes drift slowly in the background with soft daylight',
  estudio: 'Soft bokeh lights drift slowly in the background and a gentle light sweep crosses the product',
};
const MOV = {
  giro: 'The camera makes a slow, smooth orbit of about 20 degrees around the product, with a soft studio key light and a gentle light sweep across its surface',
  acerca: 'The camera makes a slow cinematic push-in toward the product with subtle parallax in the background, and soft reflections glide over it',
  ambiente: '',
};
const REGLAS = 'Vertical 9:16 video, one continuous shot, no cuts. The product stays exactly as in the image: same shape, colors, proportions, label and printed text, always sharp, centered and fully visible. Do not add any text, letters, numbers, prices, logos or watermarks. No people, no hands, no faces. Slow, steady, elegant motion for a premium product ad.';
export const NEGATIVO = 'text, letters, captions, subtitles, numbers, watermark, logo, people, hands, face, distorted label, warped product, extra products, camera shake, fast motion, cuts, flicker';
export function armarPrompt({ nombre, mov, look }) {
  const amb = AMBIENTE[look] || AMBIENTE.estudio, m = MOV[mov] != null ? MOV[mov] : MOV.giro;
  const prod = String(nombre || 'the product').replace(/[\r\n"]+/g, ' ').slice(0, 120);
  return `Premium commercial shot of the product in the image ("${prod}"). ${m ? m + '. ' : ''}${amb}. ${REGLAS}`;
}

// ---------- utilidades ----------
const conTecho = (p, ms, quien) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${quien} no respondió a tiempo`)), ms))]);
async function pedir(url, init, quien, ms = 20000) {
  let r; try { r = await conTecho(fetch(url, init), ms, quien); } catch (e) { throw Object.assign(new Error(`${quien}: ${limpio(e && e.message)}`), { red: true }); }
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : {}; } catch (e) { d = null; }
  if (!r.ok) throw Object.assign(new Error(`${quien} ${r.status}: ${limpio((d && d.error && (d.error.message || d.error.status)) || t)}`), { status: r.status });
  if (!d) throw new Error(`${quien} devolvió algo que no es JSON`);
  return d;
}
export function b64aBytes(b64) { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
// busca el video en cualquier parte de la respuesta: { bytesBase64Encoded | data } o { gcsUri | uri }
export function buscarVideo(o, prof = 0) {
  if (!o || typeof o !== 'object' || prof > 8) return null;
  if (typeof o.bytesBase64Encoded === 'string') return { b64: o.bytesBase64Encoded };
  if ((o.type === 'video' || /^video\//.test(o.mime_type || o.mimeType || '')) && (o.data || o.uri || o.gcsUri)) return o.data ? { b64: o.data } : { uri: o.uri || o.gcsUri };
  if (typeof o.gcsUri === 'string') return { uri: o.gcsUri };
  for (const v of Array.isArray(o) ? o : Object.values(o)) { const r = buscarVideo(v, prof + 1); if (r) return r; }
  return null;
}
const filtrado = d => {
  const r = (d && d.response) || {}, n = Number(r.raiMediaFilteredCount || 0);
  return n > 0 || (Array.isArray(r.raiMediaFilteredReasons) && r.raiMediaFilteredReasons.length > 0);
};

// ---------- Veo en Google Cloud ----------
const urlVeo = (sa, modelo, accion) => `https://${sa.region}-aiplatform.googleapis.com/v1/projects/${sa.proyecto}/locations/${sa.region}/publishers/google/models/${modelo}:${accion}`;
async function veoIniciar(env, m, { imagen, mime, prompt }) {
  const sa = cuentaServicio(env), tok = await tokenGcp(env);
  const d = await pedir(urlVeo(sa, m.modelo, 'predictLongRunning'), {
    method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' },
    body: JSON.stringify({ instances: [{ prompt, image: { bytesBase64Encoded: imagen, mimeType: mime } }],
      parameters: { aspectRatio: '9:16', durationSeconds: SEG, resolution: '720p', sampleCount: 1, generateAudio: false, negativePrompt: NEGATIVO } }),
  }, 'Veo');
  if (!d.name) throw new Error('Veo no devolvió el trabajo');
  return d.name;
}
async function veoEstado(env, m, op) {
  const sa = cuentaServicio(env), tok = await tokenGcp(env);
  const d = await pedir(urlVeo(sa, m.modelo, 'fetchPredictOperation'), {
    method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' }, body: JSON.stringify({ operationName: op }),
  }, 'Veo', 45000);
  if (!d.done) return { listo: false };
  if (d.error) return { error: limpio(d.error.message || 'error de Veo'), filtro: /safety|policy|responsible|filtered|prohibited/i.test(d.error.message || '') };
  const v = buscarVideo(d.response);
  if (!v) return { error: filtrado(d) ? 'filtrado' : 'sin video', filtro: filtrado(d) };
  if (v.b64) return { listo: true, bytes: b64aBytes(v.b64) };
  // si el video quedó en Cloud Storage (gs://bucket/objeto), se baja con el mismo token
  const g = /^gs:\/\/([^/]+)\/(.+)$/.exec(v.uri || '');
  if (!g) return { error: 'ubicación de video desconocida' };
  const r = await conTecho(fetch(`https://storage.googleapis.com/storage/v1/b/${g[1]}/o/${encodeURIComponent(g[2])}?alt=media`, { headers: { authorization: 'Bearer ' + tok } }), 45000, 'Cloud Storage');
  if (!r.ok) return { error: `Cloud Storage ${r.status}` };
  return { listo: true, bytes: new Uint8Array(await r.arrayBuffer()) };
}

// ---------- Gemini Omni (clave de Gemini, API de interacciones en segundo plano) ----------
const API_G = 'https://generativelanguage.googleapis.com/v1beta';
async function omniIniciar(env, m, { imagen, mime, prompt }) {
  const d = await pedir(`${API_G}/interactions`, {
    method: 'POST', headers: { 'x-goog-api-key': claveGemini(env), 'content-type': 'application/json' },
    body: JSON.stringify({ model: m.modelo, background: true, store: true,
      input: [{ type: 'image', data: imagen, mime_type: mime }, { type: 'text', text: prompt + ` Length: about ${SEG} seconds. No music, soft ambient sound only.` }],
      response_format: { type: 'video', aspect_ratio: '9:16', resolution: '720p', delivery: 'uri' } }),
  }, 'Omni');
  const id = d.id || d.name; if (!id) throw new Error('Omni no devolvió el trabajo');
  return String(id).replace(/^interactions\//, '');
}
async function omniEstado(env, m, id) {
  const d = await pedir(`${API_G}/interactions/${encodeURIComponent(id)}`, { headers: { 'x-goog-api-key': claveGemini(env) } }, 'Omni', 30000);
  const st = String(d.status || d.state || '').toLowerCase();
  if (/fail|cancel|error/.test(st)) return { error: limpio((d.error && d.error.message) || st), filtro: /safety|policy|block/i.test(JSON.stringify(d.error || '')) };
  const v = buscarVideo(d.steps || d.outputs || d);
  if (!v) return { listo: false };
  if (v.b64) return { listo: true, bytes: b64aBytes(v.b64) };
  const f = /files\/([\w-]+)/.exec(v.uri || ''); if (!f) return { error: 'ubicación de video desconocida' };
  const meta = await pedir(`${API_G}/files/${f[1]}`, { headers: { 'x-goog-api-key': claveGemini(env) } }, 'Omni', 20000);
  if (/FAILED/i.test(meta.state || '')) return { error: 'el archivo del video falló' };
  if (meta.state && !/ACTIVE/i.test(meta.state)) return { listo: false };
  const r = await conTecho(fetch(`${API_G}/files/${f[1]}:download?alt=media`, { headers: { 'x-goog-api-key': claveGemini(env) } }), 45000, 'Omni');
  if (!r.ok) return { error: `descarga ${r.status}` };
  return { listo: true, bytes: new Uint8Array(await r.arrayBuffer()) };
}

// ---------- lo que usa la función ----------
export async function iniciarVideo(env, datos) {
  const fallas = [];
  for (const k of motores(env)) {
    const m = MOTORES[k];
    try { const op = await (m.nube ? veoIniciar : omniIniciar)(env, m, datos); return { motor: k, op, costo: m.costo }; }
    catch (e) { fallas.push(`${k}: ${limpio(e && e.message)}`); }
  }
  throw new Error(fallas.length ? fallas.join(' | ') : 'sin motores de video configurados');
}
export async function estadoVideo(env, motor, op) {
  const m = MOTORES[motor]; if (!m) return { error: 'motor desconocido' };
  return (m.nube ? veoEstado : omniEstado)(env, m, op);
}
