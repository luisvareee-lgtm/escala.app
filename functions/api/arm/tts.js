// Generación de notas de voz rápidas y claras con timeout seguro (ElevenLabs Flash v2.5 / OpenAI)
// v23: Usa eleven_flash_v2_5 por defecto (~5x más rápido que multilingual_v2, con soporte nativo 'es'),
//      baja timeouts a 5s para evitar cortes en Cloudflare y caer a texto al instante si ElevenLabs demora.
const GRAPH_API_VERSION = 'v22.0';
const TTS_TIMEOUT_MS = 6000;
const UPLOAD_TIMEOUT_MS = 4500;

async function fetchWithTimeout(url, options, timeoutMs = TTS_TIMEOUT_MS) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

const UNITS = ['', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'];
const UNITS_APOCOPE = ['', 'un', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'];
const TEENS = [
  'diez', 'once', 'doce', 'trece', 'catorce', 'quince',
  'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve',
];
const TWENTIES = [
  'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro',
  'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve',
];
const TWENTIES_APOCOPE = [
  'veinte', 'veintiún', 'veintidós', 'veintitrés', 'veinticuatro',
  'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve',
];
const TENS = [
  '', '', 'veinte', 'treinta', 'cuarenta', 'cincuenta',
  'sesenta', 'setenta', 'ochenta', 'noventa',
];
const HUNDREDS = [
  '', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos',
  'seiscientos', 'setecientos', 'ochocientos', 'novecientos',
];

function underThousandToWords(n, apocope = false) {
  if (n === 0) return '';
  if (n === 100) return 'cien';

  const parts = [];
  const h = Math.floor(n / 100);
  const rem = n % 100;

  if (h > 0) parts.push(HUNDREDS[h]);

  if (rem > 0) {
    if (rem < 10) {
      parts.push((apocope ? UNITS_APOCOPE : UNITS)[rem]);
    } else if (rem < 20) {
      parts.push(TEENS[rem - 10]);
    } else if (rem < 30) {
      parts.push((apocope ? TWENTIES_APOCOPE : TWENTIES)[rem - 20]);
    } else {
      const t = Math.floor(rem / 10);
      const u = rem % 10;
      if (u === 0) {
        parts.push(TENS[t]);
      } else {
        parts.push(`${TENS[t]} y ${(apocope ? UNITS_APOCOPE : UNITS)[u]}`);
      }
    }
  }

  return parts.join(' ');
}

export function numberToSpanishWords(num, apocope = false) {
  const n = Math.floor(Number(num));
  if (!Number.isFinite(n) || n < 0 || n > 999999999) return String(num);
  if (n === 0) return 'cero';

  const parts = [];
  const millions = Math.floor(n / 1000000);
  const thousands = Math.floor((n % 1000000) / 1000);
  const rest = n % 1000;

  if (millions > 0) {
    parts.push(millions === 1 ? 'un millón' : `${underThousandToWords(millions, true)} millones`);
  }
  if (thousands > 0) {
    parts.push(thousands === 1 ? 'mil' : `${underThousandToWords(thousands, true)} mil`);
  }
  if (rest > 0) {
    parts.push(underThousandToWords(rest, apocope));
  }

  return parts.join(' ');
}

function formatMoneyForSpeech(intDigits, decDigits, currencyWord = 'pesos') {
  const intVal = parseInt(String(intDigits).replace(/\./g, ''), 10);
  if (!Number.isFinite(intVal)) return `${intDigits} ${currencyWord}`;

  const isExactMillions = intVal >= 1000000 && intVal % 1000000 === 0;
  const words = numberToSpanishWords(intVal, true);
  const singularUnit = currencyWord === 'dólares' ? 'dólar' : 'peso';
  const unit = intVal === 1 ? singularUnit : (isExactMillions ? `de ${currencyWord}` : currencyWord);

  if (decDigits && parseInt(decDigits, 10) > 0) {
    const decVal = parseInt(decDigits.length === 1 ? `${decDigits}0` : decDigits, 10);
    return `${words} ${unit} con ${numberToSpanishWords(decVal, false)}`;
  }
  return `${words} ${unit}`;
}

export function cleanTextForSpeech(bubbles) {
  let text = (bubbles || []).join('. ');

  text = text
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[*_~`#]/g, '')
    .replace(/\(\s*[A-Z]{2,6}-[A-Z0-9-]{2,}\s*\)/g, '')
    .replace(/\b[A-Z]{2,6}-[A-Z0-9-]{2,}\b/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '');

  text = text.replace(
    /\b0?(\d{1,2}):00\s*(?:-|a|hasta)\s*0?(\d{1,2}):00(?:\s*hs?\.?)?\b/gi,
    'de $1 a $2 horas'
  );
  text = text.replace(/\b0?(\d{1,2}):30(?:\s*hs?\.?)?\b/gi, '$1 y media');
  text = text.replace(/\b0?(\d{1,2}):15(?:\s*hs?\.?)?\b/gi, '$1 y cuarto');
  text = text.replace(/\b0?(\d{1,2}):45(?:\s*hs?\.?)?\b/gi, '$1 y cuarenta y cinco');
  text = text.replace(/\b0?(\d{1,2}):00(?:\s*hs?\.?)?\b/gi, '$1 horas');

  text = text.replace(
    /\b(?:USD|US\$|U\$S)\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\b/gi,
    (_, intPart, decPart) => formatMoneyForSpeech(intPart, decPart, 'dólares')
  );

  text = text.replace(
    /\$\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?(?:\s*ARS)?\b/gi,
    (_, intPart, decPart) => formatMoneyForSpeech(intPart, decPart, 'pesos')
  );

  text = text.replace(/\b(\d{1,3}(?:\.\d{3})+)\b/g, (m) => {
    const val = parseInt(m.replace(/\./g, ''), 10);
    return Number.isFinite(val) && val <= 999999999 ? numberToSpanishWords(val, false) : m.replace(/\./g, '');
  });

  // Reemplazos fonéticos anti-errores de TTS en español argentino (evita "chusmees" -> "choferes")
  text = text
    .replace(/\bchusmees\b/gi, 'mires')
    .replace(/\bchusmear\b/gi, 'mirar')
    .replace(/\bchusme[aá]s\b/gi, 'mirás')
    .replace(/\bchequees\b/gi, 'revises')
    .replace(/\bchequear\b/gi, 'revisar')
    .replace(/\bPDF\b/g, 'pe de efe')
    .replace(/\bWhatsApp\b/gi, 'guasap')
    .replace(/\bCABA\b/g, 'Capital')
    .replace(/\bICL\b/g, 'índice de alquiler')
    .replace(/\bUVA\b/g, 'uva')
    .replace(/\bROI\b/g, 'retorno anual')
    .replace(/\b1\s*m[3³]\b/gi, 'un metro cúbico')
    .replace(/\b(\d+)\s*m[3³]\b/gi, '$1 metros cúbicos')
    .replace(/\b1\s*m[2²]\b/gi, 'un metro cuadrado')
    .replace(/\b(\d+)\s*m[2²]\b/gi, '$1 metros cuadrados')
    .replace(/\b(\d+)\s*amb\.?\b/gi, '$1 ambientes')
    .replace(/\b(\d+(?:[.,]\d+)?)\s*%/g, '$1 por ciento')
    .replace(/\bc\/\s*/gi, 'con ')
    .replace(/\bs\/\s*/gi, 'sin ')
    .replace(/\b1\s*kg\.?\b/gi, 'un kilo')
    .replace(/\b(\d+)\s*kg\.?\b/gi, '$1 kilos')
    .replace(/\b(\d+)\s*(?:grs|gr)\.?\b/gi, '$1 gramos')
    .replace(/\b(\d+)\s*cm\.?\b/gi, '$1 centímetros')
    .replace(/\b(\d+)\s*mm\.?\b/gi, '$1 milímetros')
    .replace(/\b(\d+)\s*(?:lts|lt)\.?\b/gi, '$1 litros')
    .replace(/\bhs\.?\b/gi, 'horas')
    .replace(/\bARS\b/g, 'pesos')
    .replace(/\bUSD\b/g, 'dólares')
    .replace(/\b(?:x|X)\s*(\d+)/g, 'por $1')
    .replace(/[•·—–]/g, ', ')
    .replace(/(?:^|\n)\s*[-*]\s+/g, ', ')
    .replace(/\n+/g, '. ')
    .replace(/\s*,\s*,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .replace(/\.{2,}/g, '.')
    .replace(/\.\s*,/g, '.')
    .trim();

  if (text && !/[.?!…]$/.test(text)) {
    text += '.';
  }

  return text;
}

export function shouldSendAsVoice({ mode, incomingMediaType, bubbles }) {
  if (!mode || mode === 'off') return false;
  if (mode === 'mirror' && incomingMediaType !== 'audio') return false;

  const fullText = cleanTextForSpeech(bubbles);
  if (!fullText || fullText.length > 480) return false;

  const raw = (bubbles || []).join(' ');
  const priceCount = (raw.match(/(?:\$|USD|US\$|U\$S)\s?\d/gi) || []).length;
  if (/https?:\/\/|cbu|cvu|alias/i.test(raw) || priceCount >= 3) return false;

  return true;
}

export const VOICE_PROFILES = {
  calido_proactivo: {
    label: 'Cálido y proactivo (equilibrado para todos los rubros)',
    stability_fast: 0.52,
    stability_multi: 0.44,
    similarity_boost: 0.80,
    style_multi: 0.18,
    speed: 0.96,
    openai_instructions:
      'Hablá en español argentino rioplatense (Buenos Aires), con voz cálida, cercana, amable y sonrisa natural —como una asesora comercial con experiencia que escucha y ayuda sin apurar— con pausas suaves en las comas y entonación conversacional.',
  },
  ejecutivo_sobrio: {
    label: 'Ejecutivo y sobrio (inmobiliaria, desarrolladoras y estudio jurídico)',
    stability_fast: 0.60,
    stability_multi: 0.52,
    similarity_boost: 0.82,
    style_multi: 0.10,
    speed: 0.95,
    openai_instructions:
      'Hablá en español argentino rioplatense (Buenos Aires), con voz serena, cálida, profesional y confiable, tono consultivo y pausado al explicar cifras, plazos y detalles importantes.',
  },
  cercano_barrio: {
    label: 'Cercano y ágil (gastronomía, barbería, estética y comercio)',
    stability_fast: 0.48,
    stability_multi: 0.40,
    similarity_boost: 0.78,
    style_multi: 0.22,
    speed: 0.99,
    openai_instructions:
      'Hablá en español argentino rioplatense (Buenos Aires), con voz simpática, ágil, cercana y súper natural de mostrador, como alguien con buena onda que atiende un local de barrio.',
  },
};

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(max, Math.max(min, n)) * 100) / 100;
}

function resolveElevenVoiceSettings(voiceConfig = {}, modelId = 'eleven_flash_v2_5') {
  const isFastModel = /flash|turbo/i.test(modelId);
  const profileKey = VOICE_PROFILES[voiceConfig.profile] ? voiceConfig.profile : 'calido_proactivo';
  const preset = VOICE_PROFILES[profileKey];

  const defaultStability = isFastModel ? preset.stability_fast : preset.stability_multi;
  const stability = voiceConfig.stability !== undefined && voiceConfig.stability !== null && voiceConfig.stability !== ''
    ? clampNum(voiceConfig.stability, 0.30, 0.85, defaultStability)
    : defaultStability;

  const rawStyle = voiceConfig.style !== undefined && voiceConfig.style !== null && voiceConfig.style !== ''
    ? clampNum(voiceConfig.style, 0.0, 0.45, preset.style_multi)
    : preset.style_multi;
  // En Flash/Turbo v2.5 mantenemos style en 0.0 para evitar muletillas/distorsiones; en Multilingual v2 aplica calidez plena
  const style = isFastModel ? 0.0 : rawStyle;

  const speed = voiceConfig.speed !== undefined && voiceConfig.speed !== null && voiceConfig.speed !== ''
    ? clampNum(voiceConfig.speed, 0.85, 1.15, preset.speed)
    : preset.speed;

  return {
    stability,
    similarity_boost: preset.similarity_boost,
    style,
    use_speaker_boost: true,
    speed,
  };
}

async function callElevenLabs(apiKey, voiceId, modelId, text, outputFormat, voiceConfig = {}, includeSpeed = true, timeoutMs = TTS_TIMEOUT_MS) {
  const isFastModel = /flash|turbo/i.test(modelId);
  const settings = resolveElevenVoiceSettings(voiceConfig, modelId);
  const voiceSettings = {
    stability: settings.stability,
    similarity_boost: settings.similarity_boost,
    style: settings.style,
    use_speaker_boost: true,
  };
  if (includeSpeed) voiceSettings.speed = settings.speed;

  const payload = {
    text,
    model_id: modelId,
    voice_settings: voiceSettings,
  };

  if (isFastModel) {
    payload.language_code = 'es';
  }

  return fetchWithTimeout(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=${outputFormat}`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: /^mp3/i.test(outputFormat) ? 'audio/mpeg' : 'audio/ogg',
      },
      body: JSON.stringify(payload),
    },
    timeoutMs
  );
}

export async function synthesizeSpeech(env, text, voiceConfig = {}) {
  const provider = String(voiceConfig.provider || env.TTS_PROVIDER || 'elevenlabs').toLowerCase();

  if (provider === 'elevenlabs') {
    if (!env.ELEVENLABS_API_KEY) return { ok: false, error: 'Falta ELEVENLABS_API_KEY' };
    const voiceId = voiceConfig.voice || env.ELEVENLABS_VOICE_ID;
    if (!voiceId) return { ok: false, error: 'Falta ELEVENLABS_VOICE_ID' };
    const preferredModel = String(voiceConfig.model || env.ELEVENLABS_MODEL_ID || 'eleven_flash_v2_5').trim();
    const isMulti = /multilingual/i.test(preferredModel);
    const firstTimeout = isMulti ? (voiceConfig.preferMp3 ? 7200 : 5400) : TTS_TIMEOUT_MS;

    const preferMp3 = Boolean(voiceConfig.preferMp3);
    const extractValidAudio = async (res, fallbackMime, filename, isVoiceNote, mdl) => {
      const ct = String(res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('application/json') || ct.includes('text/')) {
        return { ok: false, error: `ElevenLabs devolvió respuesta de texto (${ct}): ${(await res.text()).slice(0, 160)}` };
      }
      const buf = await res.arrayBuffer();
      if (!buf || buf.byteLength < 256) {
        return { ok: false, error: `Audio vacío recibido de ElevenLabs (${buf?.byteLength || 0} bytes).` };
      }
      return {
        ok: true,
        buffer: buf,
        mimeType: ct.startsWith('audio/') ? ct.split(';')[0].trim() : fallbackMime,
        filename,
        isVoiceNote,
        modelUsed: mdl,
      };
    };

    const tryModel = async (mdl, tout) => {
      if (preferMp3) {
        let res = await callElevenLabs(env.ELEVENLABS_API_KEY, voiceId, mdl, text, 'mp3_44100_128', voiceConfig, true, tout);
        if (res.ok) {
          const parsed = await extractValidAudio(res, 'audio/mpeg', 'prueba-voz.mp3', false, mdl);
          if (parsed.ok) return parsed;
        }
        if (res.status === 400 || res.status === 403 || res.status === 422) {
          res = await callElevenLabs(env.ELEVENLABS_API_KEY, voiceId, mdl, text, 'mp3_44100_128', voiceConfig, false, 4500);
          if (res.ok) {
            const parsed = await extractValidAudio(res, 'audio/mpeg', 'prueba-voz.mp3', false, mdl);
            if (parsed.ok) return parsed;
          }
          res = await callElevenLabs(env.ELEVENLABS_API_KEY, voiceId, mdl, text, 'mp3_22050_32', voiceConfig, false, 4000);
          if (res.ok) {
            const parsed = await extractValidAudio(res, 'audio/mpeg', 'prueba-voz.mp3', false, mdl);
            if (parsed.ok) return parsed;
          }
        }
        return { ok: false, error: `ElevenLabs ${res.status} (${mdl}): ${(await res.text()).slice(0, 180)}` };
      }

      let res = await callElevenLabs(env.ELEVENLABS_API_KEY, voiceId, mdl, text, 'opus_48000_64', voiceConfig, true, tout);
      if (res.ok) {
        return {
          ok: true,
          buffer: await res.arrayBuffer(),
          mimeType: 'audio/ogg',
          filename: 'nota-voz.ogg',
          isVoiceNote: true,
          modelUsed: mdl,
        };
      }
      if (res.status === 400 || res.status === 403 || res.status === 422) {
        res = await callElevenLabs(env.ELEVENLABS_API_KEY, voiceId, mdl, text, 'mp3_44100_128', voiceConfig, false, 3500);
        if (res.ok) {
          return {
            ok: true,
            buffer: await res.arrayBuffer(),
            mimeType: 'audio/mpeg',
            filename: 'nota-voz.mp3',
            isVoiceNote: false,
            modelUsed: mdl,
          };
        }
      }
      return { ok: false, error: `ElevenLabs ${res.status} (${mdl}): ${(await res.text()).slice(0, 180)}` };
    };

    try {
      const first = await tryModel(preferredModel, firstTimeout);
      if (first.ok) return first;
      // Si eligieron Multilingual v2 y falló, respaldar automáticamente en Flash v2.5 para no perder el audio
      if (isMulti) {
        const fb = await tryModel('eleven_flash_v2_5', 3500);
        if (fb.ok) return fb;
      }
      return first;
    } catch (err) {
      if (isMulti) {
        try {
          const fb = await tryModel('eleven_flash_v2_5', 3500);
          if (fb.ok) return fb;
        } catch {}
      }
      return { ok: false, error: err.name === 'AbortError' ? 'ElevenLabs timeout' : err.message };
    }
  }

  if (provider === 'openai') {
    if (!env.OPENAI_API_KEY) return { ok: false, error: 'Falta OPENAI_API_KEY' };
    try {
      const res = await fetchWithTimeout(
        'https://api.openai.com/v1/audio/speech',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.OPENAI_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts',
            voice: voiceConfig.voice || 'ash',
            input: text,
            instructions:
              voiceConfig.instructions ||
              (VOICE_PROFILES[voiceConfig.profile]?.openai_instructions || VOICE_PROFILES.calido_proactivo.openai_instructions),
            response_format: voiceConfig.preferMp3 ? 'mp3' : 'opus',
          }),
        },
        TTS_TIMEOUT_MS
      );

      if (!res.ok) {
        return { ok: false, error: `OpenAI TTS ${res.status}: ${(await res.text()).slice(0, 180)}` };
      }

      return {
        ok: true,
        buffer: await res.arrayBuffer(),
        mimeType: voiceConfig.preferMp3 ? 'audio/mpeg' : 'audio/ogg',
        filename: voiceConfig.preferMp3 ? 'prueba-voz.mp3' : 'nota-voz.ogg',
        isVoiceNote: !voiceConfig.preferMp3,
      };
    } catch (err) {
      return { ok: false, error: err.name === 'AbortError' ? 'OpenAI TTS timeout (>5s)' : err.message };
    }
  }

  return { ok: false, error: `TTS_PROVIDER no soportado: ${provider}` };
}

export async function uploadWaMedia(phoneNumberId, accessToken, { buffer, mimeType, filename }) {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mimeType);
  form.append('file', new Blob([buffer], { type: mimeType }), filename);

  try {
    const res = await fetchWithTimeout(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/media`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
      },
      UPLOAD_TIMEOUT_MS
    );

    const text = await res.text();
    if (!res.ok) {
      console.error(`Meta media upload error (${res.status}):`, text);
      return { ok: false, error: text };
    }

    const parsed = JSON.parse(text);
    return parsed?.id ? { ok: true, mediaId: parsed.id } : { ok: false, error: 'Sin media_id' };
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? 'Meta upload timeout (>4.5s)' : err.message };
  }
}
