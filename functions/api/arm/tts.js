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

async function callElevenLabs(apiKey, voiceId, modelId, text, outputFormat, includeSpeed = true, timeoutMs = TTS_TIMEOUT_MS) {
  // Calibración v52.5: en eleven_flash_v2_5 style debe ser 0 y stability ~0.58 para evitar muletillas ("eh"),
  // distorsiones fonéticas y cortes en la última sílaba; sin optimize_streaming_latency porque descargamos el audio completo.
  const isFastModel = /flash|turbo/i.test(modelId);
  const voiceSettings = {
    stability: isFastModel ? 0.58 : 0.50,
    similarity_boost: 0.78,
    style: isFastModel ? 0.0 : 0.15,
    use_speaker_boost: true,
  };
  if (includeSpeed) voiceSettings.speed = 0.97;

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
    // Flash v2.5 responde en <1s en español vs 4-7s de multilingual_v2
    const modelId = env.ELEVENLABS_MODEL_ID || 'eleven_flash_v2_5';

    try {
      let res = await callElevenLabs(env.ELEVENLABS_API_KEY, voiceId, modelId, text, 'opus_48000_64', true, TTS_TIMEOUT_MS);
      if (res.ok) {
        return {
          ok: true,
          buffer: await res.arrayBuffer(),
          mimeType: 'audio/ogg',
          filename: 'nota-voz.ogg',
          isVoiceNote: true,
        };
      }

      if (res.status === 400 || res.status === 403 || res.status === 422) {
        // Fallback rápido a mp3 con timeout corto (3.5s) para no colgar Cloudflare
        res = await callElevenLabs(env.ELEVENLABS_API_KEY, voiceId, modelId, text, 'mp3_44100_128', false, 3500);
        if (res.ok) {
          return {
            ok: true,
            buffer: await res.arrayBuffer(),
            mimeType: 'audio/mpeg',
            filename: 'nota-voz.mp3',
            isVoiceNote: false,
          };
        }
      }

      return { ok: false, error: `ElevenLabs ${res.status}: ${(await res.text()).slice(0, 180)}` };
    } catch (err) {
      return { ok: false, error: err.name === 'AbortError' ? 'ElevenLabs timeout (>5s)' : err.message };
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
              'Hablá en español argentino rioplatense (Buenos Aires), con tono cálido, amigable, tranquilo y consultivo —como un buen asesor de confianza, sin apurar ni sonar robótico— haciendo pausas naturales en las comas y al mencionar precios u horarios.',
            response_format: 'opus',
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
        mimeType: 'audio/ogg',
        filename: 'nota-voz.ogg',
        isVoiceNote: true,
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
