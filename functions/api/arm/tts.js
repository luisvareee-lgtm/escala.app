// Motor TTS (ElevenLabs + OpenAI fallback) + Upload Media Meta WA — v54.3
// Normalización fonética rioplatense ("Escaláp", sin sigla "ARM")
// Exports exactos requeridos por webhook-wa.js y action.js:
// cleanTextForSpeech, shouldSendAsVoice, synthesizeSpeech, uploadWaMedia (+ VOICE_PROFILES, normalizeBrandPronunciation, shouldReplyWithVoice)

const GRAPH_API_VERSION = 'v22.0';

export const VOICE_PROFILES = {
  calido_proactivo: {
    stability: 0.48,
    similarity_boost: 0.78,
    style: 0.22,
    speed: 1.0,
    instructions: 'Hablá en español rioplatense cálido, cercano, pausado y consultivo, como un asesor de confianza.',
  },
  ejecutivo_sobrio: {
    stability: 0.64,
    similarity_boost: 0.80,
    style: 0.10,
    speed: 0.98,
    instructions: 'Hablá en español rioplatense profesional, claro, sobrio y sereno, con dicción precisa.',
  },
  cercano_barrio: {
    stability: 0.42,
    similarity_boost: 0.76,
    style: 0.28,
    speed: 1.02,
    instructions: 'Hablá en español rioplatense amigable, ágil y natural, como atendiendo en un comercio de confianza.',
  },
  personalizado: {
    stability: 0.50,
    similarity_boost: 0.78,
    style: 0.18,
    speed: 1.0,
    instructions: 'Hablá en español rioplatense natural, claro y cordial.',
  },
};

function clampNumber(val, min, max, fallback) {
  if (val === '' || val === null || val === undefined) return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(max, Math.max(min, n)) * 100) / 100;
}

/**
 * Normaliza marcas, siglas y abreviaturas para que ElevenLabs y OpenAI TTS
 * las pronuncien de forma natural en español rioplatense.
 */
export function normalizeBrandPronunciation(rawText) {
  let t = String(rawText || '');

  // 1. Marca EskalApp: evitar lectura inglesa ("Scal-app arm") -> español claro ("Escaláp")
  t = t.replace(/\bEskalApp\s+ARM\b/gi, 'Escaláp');
  t = t.replace(/\bEskalApp\b/gi, 'Escaláp');
  t = t.replace(/\beskalapp\.com\b/gi, 'escaláp punto com');
  t = t.replace(/\beskalapp\.app\b/gi, 'escaláp punto ap');

  // 2. Siglas técnicas que suenan robóticas en nota de voz
  t = t.replace(/\b(?:el\s+)?sistema\s+ARM\b/gi, 'el sistema');
  t = t.replace(/\bARM\b/g, 'el sistema');
  t = t.replace(/\bCRM\b/g, 'panel de clientes');
  t = t.replace(/\bKDS\b/g, 'pantalla de cocina');
  t = t.replace(/\bOCR\b/g, 'lectura automática');
  t = t.replace(/\bBANT\b/g, 'calificación');
  t = t.replace(/\bSLA\b/g, 'tiempo de respuesta');
  t = t.replace(/\bCSV\b/g, 'planilla');
  t = t.replace(/\bAPI\b/g, 'conexión oficial');
  t = t.replace(/\bPDF\b/g, 'pe de efe');
  t = t.replace(/\bQR\b/g, 'cu erre');
  t = t.replace(/\bWSP\b/gi, 'WhatsApp');
  t = t.replace(/\bWA\b/g, 'WhatsApp');
  t = t.replace(/\bIG\b/g, 'Instagram');
  t = t.replace(/\bFB\b/g, 'Facebook');
  t = t.replace(/\b24\/7\b/g, 'las veinticuatro horas');
  t = t.replace(/\bIA\b/g, 'inteligencia artificial');

  // 3. Monedas y unidades frecuentes
  t = t.replace(/\bARS\b/g, 'pesos');
  t = t.replace(/\bUSD\b/g, 'dólares');
  t = t.replace(/\bU\$S\b/gi, 'dólares');
  t = t.replace(/\bUS\$/gi, 'dólares ');
  t = t.replace(/(\d+)\s*hs\b/gi, '$1 horas');
  t = t.replace(/(\d+)\s*min\b/gi, '$1 minutos');
  t = t.replace(/(\d+)\s*m²/gi, '$1 metros cuadrados');
  t = t.replace(/(\d+)\s*m2\b/gi, '$1 metros cuadrados');
  t = t.replace(/(\d+)\s*km\b/gi, '$1 kilómetros');
  t = t.replace(/(\d+)\s*kg\b/gi, '$1 kilos');
  t = t.replace(/(\d+)\s*h\b/g, '$1 horas');

  // 4. Palabras que suelen sonar forzadas en TTS
  t = t.replace(/\bchusmees\b/gi, 'mires tranquilo');
  t = t.replace(/\bchequees\b/gi, 'revises');

  return t;
}

/**
 * Limpia texto o array de burbujas para síntesis de voz limpia y fluida.
 */
export function cleanTextForSpeech(input, { maxChars = 1150 } = {}) {
  const joined = Array.isArray(input)
    ? input.map((b) => String(b || '').trim()).filter(Boolean).join('. ')
    : String(input || '').trim();

  if (!joined) return '';

  let s = joined;

  // Quitar URLs y markdown
  s = s.replace(/https?:\/\/\S+/gi, '');
  s = s.replace(/[*_~`#>]/g, '');
  // Quitar emojis y pictografías Unicode
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{FE0F}\u{200D}]/gu, ' ');
  // Convertir saltos de línea / viñetas en pausas suaves
  s = s.replace(/^\s*[-•▪▫✔✅⚡👉🔸🔹]+\s*/gmu, '');
  s = s.replace(/\s*\n+\s*/g, '. ');
  s = s.replace(/\s*[—–|]+\s*/g, ', ');
  s = s.replace(/\(([^)]{1,60})\)/g, ', $1,');

  // Normalizar pronunciación de marca, siglas y unidades
  s = normalizeBrandPronunciation(s);

  // Limpiar signos duplicados y espacios
  s = s.replace(/\.\s*\./g, '.');
  s = s.replace(/,\s*,/g, ',');
  s = s.replace(/\.\s*,/g, '.');
  s = s.replace(/,\s*\./g, '.');
  s = s.replace(/\s{2,}/g, ' ').trim();

  if (s.length > maxChars) {
    const cut = s.slice(0, maxChars);
    const lastStop = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('?'), cut.lastIndexOf('!'));
    s = (lastStop > maxChars * 0.6 ? cut.slice(0, lastStop + 1) : cut).trim();
  }

  return s;
}

/**
 * Decide si la respuesta de WhatsApp debe salir como nota de voz.
 * Firma exacta usada por webhook-wa.js: shouldSendAsVoice({ mode, incomingMediaType, bubbles })
 */
export function shouldSendAsVoice({
  mode = 'off',
  voiceMode = null,
  incomingMediaType = 'text',
  bubbles = [],
} = {}) {
  const cleanMode = String(mode ?? voiceMode ?? 'off').toLowerCase().trim();
  if (cleanMode === 'off') return false;
  if (cleanMode === 'mirror' && incomingMediaType !== 'audio') return false;
  if (cleanMode !== 'always' && cleanMode !== 'mirror') return false;

  const list = Array.isArray(bubbles) ? bubbles : [bubbles];
  const raw = list.map((b) => String(b || '').trim()).filter(Boolean).join('\n');
  if (raw.length < 8 || raw.length > 1300) return false;

  // Excepción inteligente: si trae links, CBU/CVU/Alias o 3+ precios, conviene texto claro
  if (/https?:\/\/\S+|wa\.me\/\S+/i.test(raw)) return false;
  if (/\b(?:cbu|cvu|alias)\b|\b\d{22}\b/i.test(raw)) return false;
  const priceHits = raw.match(/(?:\$|USD|U\$S|US\$|ARS)\s*\d[\d.,]*/gi) || [];
  if (priceHits.length >= 3) return false;

  return true;
}

/**
 * Alias de compatibilidad.
 */
export function shouldReplyWithVoice({
  voiceMode = 'off',
  incomingMediaType = 'text',
  textLength = 0,
  hasInteractive = false,
  hasDocument = false,
  hasLocation = false,
} = {}) {
  const mode = String(voiceMode || 'off').toLowerCase();
  if (mode === 'off') return false;
  if (hasInteractive || hasDocument || hasLocation) return false;
  if (textLength < 8 || textLength > 1300) return false;
  if (mode === 'always') return true;
  if (mode === 'mirror') return incomingMediaType === 'audio';
  return false;
}

async function fetchTtsWithTimeout(url, options, timeoutMs = 14000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function requestElevenLabsAudio(apiKey, voiceId, outputFormat, bodyPayload) {
  const isOpus = String(outputFormat || '').startsWith('opus');
  const mimeType = isOpus ? 'audio/ogg' : 'audio/mpeg';
  const filename = isOpus ? 'voice.ogg' : 'voice.mp3';
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=${encodeURIComponent(outputFormat)}`;

  const res = await fetchTtsWithTimeout(url, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: mimeType,
    },
    body: JSON.stringify(bodyPayload),
  }, 14000);

  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    return { ok: false, status: res.status, error: `ElevenLabs HTTP ${res.status}: ${errTxt.slice(0, 180)}` };
  }

  const buffer = await res.arrayBuffer();
  if (!buffer || buffer.byteLength < 256) {
    return { ok: false, status: 502, error: 'ElevenLabs devolvió un audio vacío.' };
  }

  return {
    ok: true,
    buffer,
    mimeType,
    filename,
    isVoiceNote: isOpus,
    provider: 'elevenlabs',
    modelUsed: bodyPayload.model_id,
  };
}

async function synthesizeWithElevenLabs(env, speechText, opts = {}) {
  const apiKey = String(env.ELEVENLABS_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, error: 'Falta ELEVENLABS_API_KEY en Cloudflare.' };
  }

  const rawVoiceId = String(opts.voice || '').trim();
  const isPlaceholderVoice = !rawVoiceId || /tu_voice|reemplaz|placeholder|ejemplo/i.test(rawVoiceId);
  const voiceId = (!isPlaceholderVoice ? rawVoiceId : String(env.ELEVENLABS_VOICE_ID || 'EXAVITQu4vr4xnSDxMaL')).trim();
  const requestedModel = String(opts.model || env.ELEVENLABS_MODEL_ID || 'eleven_flash_v2_5').trim();
  const allowedModels = ['eleven_flash_v2_5', 'eleven_multilingual_v2', 'eleven_turbo_v2_5'];
  const modelId = allowedModels.includes(requestedModel) ? requestedModel : 'eleven_flash_v2_5';

  const profileKey = VOICE_PROFILES[opts.profile] ? opts.profile : 'calido_proactivo';
  const baseProf = VOICE_PROFILES[profileKey];

  const stability = clampNumber(opts.stability, 0.30, 0.85, baseProf.stability);
  const style = clampNumber(opts.style, 0.0, 0.45, baseProf.style);
  const speed = clampNumber(opts.speed, 0.85, 1.15, baseProf.speed);

  const preferMp3 = opts.preferMp3 === true;
  // Para WhatsApp usamos opus_48000_64 (nota de voz con onda); para el reproductor del panel usamos mp3
  const outputFormat = preferMp3
    ? 'mp3_44100_128'
    : String(opts.outputFormat || env.ELEVENLABS_OUTPUT_FORMAT || 'opus_48000_64').trim();

  const bodyPayload = {
    text: speechText,
    model_id: modelId,
    voice_settings: {
      stability,
      similarity_boost: baseProf.similarity_boost,
      style,
      use_speaker_boost: true,
      speed,
    },
  };

  // language_code 'es' refuerza fonética española en Flash v2.5 y Turbo v2.5 (no soportado en Multilingual v2)
  if (modelId === 'eleven_flash_v2_5' || modelId === 'eleven_turbo_v2_5') {
    bodyPayload.language_code = 'es';
  }

  try {
    const firstTry = await requestElevenLabsAudio(apiKey, voiceId, outputFormat, bodyPayload);
    if (firstTry.ok) return firstTry;

    // Fallback automático a MP3 si el plan de ElevenLabs rechaza opus_48000_64
    if (!preferMp3 && outputFormat.startsWith('opus') && (firstTry.status === 400 || firstTry.status === 403)) {
      return await requestElevenLabsAudio(apiKey, voiceId, 'mp3_44100_128', bodyPayload);
    }
    return firstTry;
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'Timeout generando audio en ElevenLabs.' : (err?.message || 'Error ElevenLabs'),
    };
  }
}

async function synthesizeWithOpenAI(env, speechText, opts = {}) {
  const apiKey = String(env.OPENAI_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, error: 'Falta OPENAI_API_KEY en Cloudflare.' };
  }

  const profileKey = VOICE_PROFILES[opts.profile] ? opts.profile : 'calido_proactivo';
  const baseProf = VOICE_PROFILES[profileKey];

  const allowedVoices = ['alloy', 'ash', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer'];
  const rawVoice = String(opts.voice || env.OPENAI_TTS_VOICE || 'coral').trim().toLowerCase();
  const voice = allowedVoices.includes(rawVoice) ? rawVoice : 'coral';
  const model = String(env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts').trim();
  const speed = clampNumber(opts.speed, 0.85, 1.15, baseProf.speed);
  const preferMp3 = opts.preferMp3 === true;
  const responseFormat = preferMp3 ? 'mp3' : 'opus';
  const isOpus = responseFormat === 'opus';
  const mimeType = isOpus ? 'audio/ogg' : 'audio/mpeg';
  const filename = isOpus ? 'voice.ogg' : 'voice.mp3';
  const instructions = String(opts.instructions || baseProf.instructions || '').trim().slice(0, 420);

  const payload = {
    model,
    voice,
    input: speechText,
    response_format: responseFormat,
    speed,
    ...(model.includes('gpt-4o') && instructions ? { instructions } : {}),
  };

  try {
    const res = await fetchTtsWithTimeout('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }, 14000);

    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      return { ok: false, error: `OpenAI TTS HTTP ${res.status}: ${errTxt.slice(0, 180)}` };
    }

    const buffer = await res.arrayBuffer();
    if (!buffer || buffer.byteLength < 256) {
      return { ok: false, error: 'OpenAI TTS devolvió un audio vacío.' };
    }

    return {
      ok: true,
      buffer,
      mimeType,
      filename,
      isVoiceNote: isOpus,
      provider: 'openai',
      modelUsed: `${model}:${voice}`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'Timeout generando audio en OpenAI.' : (err?.message || 'Error OpenAI TTS'),
    };
  }
}

/**
 * Genera audio hablado (ElevenLabs por defecto con fallback opcional a OpenAI).
 * Aplica siempre cleanTextForSpeech para asegurar pronunciación limpia de EskalApp ("Escaláp").
 */
export async function synthesizeSpeech(env, rawText, opts = {}) {
  const speechText = cleanTextForSpeech(rawText);
  if (!speechText) {
    return { ok: false, error: 'Texto vacío para síntesis de voz.' };
  }

  const preferredProvider = String(opts.provider || env.TTS_PROVIDER || 'elevenlabs').toLowerCase().trim();

  if (preferredProvider === 'openai') {
    const primary = await synthesizeWithOpenAI(env, speechText, opts);
    if (primary.ok) return primary;
    if (env.ELEVENLABS_API_KEY) {
      return synthesizeWithElevenLabs(env, speechText, opts);
    }
    return primary;
  }

  const primary = await synthesizeWithElevenLabs(env, speechText, opts);
  if (primary.ok) return primary;
  if (env.OPENAI_API_KEY) {
    return synthesizeWithOpenAI(env, speechText, opts);
  }
  return primary;
}

/**
 * Sube un archivo binario (nota de voz OGG/MP3 o documento PDF) a Meta WhatsApp Cloud API /media.
 * Firma exacta usada por webhook-wa.js: uploadWaMedia(phoneNumberId, accessToken, { buffer, mimeType, filename })
 */
export async function uploadWaMedia(phoneNumberId, accessToken, media = {}) {
  const phoneId = String(phoneNumberId || '').trim();
  const token = String(accessToken || '').trim();
  const rawBuf = media?.buffer;

  if (!phoneId || !token) {
    return { ok: false, error: 'Faltan phoneNumberId o accessToken para subir media a Meta.' };
  }

  const byteLen = rawBuf?.byteLength || rawBuf?.length || 0;
  if (!rawBuf || byteLen < 16) {
    return { ok: false, error: 'Buffer de media vacío o inválido.' };
  }

  const mimeType = String(media.mimeType || 'audio/ogg').split(';')[0].trim().toLowerCase() || 'audio/ogg';
  const defaultExt = mimeType === 'application/pdf'
    ? 'pdf'
    : (mimeType === 'audio/mpeg' ? 'mp3' : 'ogg');
  const filename = String(media.filename || `media.${defaultExt}`).trim() || `media.${defaultExt}`;

  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mimeType);
  form.append('file', new Blob([rawBuf], { type: mimeType }), filename);

  try {
    const res = await fetchTtsWithTimeout(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(phoneId)}/media`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: form,
      },
      9000
    );

    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {}

    if (!res.ok || !data?.id) {
      return {
        ok: false,
        error: `Meta media upload HTTP ${res.status}: ${(data?.error?.message || text || '').slice(0, 180)}`,
      };
    }

    return {
      ok: true,
      mediaId: String(data.id),
      mimeType,
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'Timeout subiendo archivo a Meta.' : (err?.message || 'Error subiendo archivo a Meta'),
    };
  }
}
