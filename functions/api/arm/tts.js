// Generación de notas de voz claras con timeout seguro (ElevenLabs Multilingual v2 / OpenAI)
// Incluye conversión de montos a palabras en español para evitar trabas en precios (ej. $14.400)
const GRAPH_API_VERSION = 'v22.0';
const TTS_TIMEOUT_MS = 9000;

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

  // Horarios claros: "18:00 a 22:30" / "20:00 hs"
  text = text.replace(
    /\b0?(\d{1,2}):00\s*(?:-|a|hasta)\s*0?(\d{1,2}):00\b/gi,
    'de $1 a $2 horas'
  );
  text = text.replace(/\b0?(\d{1,2}):30\s*hs?\.?\b/gi, '$1 y media');
  text = text.replace(/\b0?(\d{1,2}):00\s*hs?\.?\b/gi, '$1 horas');

  // Dólares: "USD 120", "U$S 1.500", "US$ 90"
  text = text.replace(
    /\b(?:USD|US\$|U\$S)\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\b/gi,
    (_, intPart, decPart) => formatMoneyForSpeech(intPart, decPart, 'dólares')
  );

  // Pesos con punto de miles o sin punto: "$14.400", "$ 45.000,50 ARS", "$20000"
  text = text.replace(
    /\$\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?(?:\s*ARS)?\b/gi,
    (_, intPart, decPart) => formatMoneyForSpeech(intPart, decPart, 'pesos')
  );

  // Números grandes con separador de miles fuera de moneda (evita leer "14 punto 400")
  text = text.replace(/\b(\d{1,3}(?:\.\d{3})+)\b/g, (m) => {
    const val = parseInt(m.replace(/\./g, ''), 10);
    return Number.isFinite(val) && val <= 999999999 ? numberToSpanishWords(val, false) : m.replace(/\./g, '');
  });

  text = text
    .replace(/\b1\s*m3\b/gi, 'un metro cúbico')
    .replace(/\b(\d+)\s*m3\b/gi, '$1 metros cúbicos')
    .replace(/\b1\s*m2\b/gi, 'un metro cuadrado')
    .replace(/\b(\d+)\s*m2\b/gi, '$1 metros cuadrados')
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
    .replace(/\n+/g, '. ')
    .replace(/\s+/g, ' ')
    .replace(/\.{2,}/g, '.')
    .trim();

  return text;
}

export function shouldSendAsVoice({ mode, incomingMediaType, bubbles }) {
  if (!mode || mode === 'off') return false;
  if (mode === 'mirror' && incomingMediaType !== 'audio') return false;

  const fullText = cleanTextForSpeech(bubbles);
  if (!fullText || fullText.length > 420) return false;

  const raw = (bubbles || []).join(' ');
  const priceCount = (raw.match(/\$\s?\d/g) || []).length;
  if (/https?:\/\/|cbu|cvu|alias/i.test(raw) || priceCount >= 2) return false;

  return true;
}

async function callElevenLabs(apiKey, voiceId, modelId, text, outputFormat, includeSpeed = true) {
  const voiceSettings = {
    stability: 0.62,
    similarity_boost: 0.78,
    style: 0.0,
    use_speaker_boost: true,
  };
  if (includeSpeed) voiceSettings.speed = 0.96;

  const payload = {
    text,
    model_id: modelId,
    voice_settings: voiceSettings,
  };

  if (/flash|turbo/i.test(modelId)) {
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
    TTS_TIMEOUT_MS
  );
}

export async function synthesizeSpeech(env, text, voiceConfig = {}) {
  const provider = String(voiceConfig.provider || env.TTS_PROVIDER || 'elevenlabs').toLowerCase();

  if (provider === 'elevenlabs') {
    if (!env.ELEVENLABS_API_KEY) return { ok: false, error: 'Falta ELEVENLABS_API_KEY' };
    const voiceId = voiceConfig.voice || env.ELEVENLABS_VOICE_ID;
    if (!voiceId) return { ok: false, error: 'Falta ELEVENLABS_VOICE_ID' };
    const modelId = env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2';

    try {
      let res = await callElevenLabs(env.ELEVENLABS_API_KEY, voiceId, modelId, text, 'opus_48000_64', true);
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
        res = await callElevenLabs(env.ELEVENLABS_API_KEY, voiceId, modelId, text, 'mp3_44100_128', false);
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

      return { ok: false, error: `ElevenLabs ${res.status}: ${await res.text()}` };
    } catch (err) {
      return { ok: false, error: err.name === 'AbortError' ? 'ElevenLabs timeout (>9s)' : err.message };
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
              'Hablá en español argentino rioplatense (Buenos Aires), tono cercano, claro y pausado al decir precios, horarios y cantidades.',
            response_format: 'opus',
          }),
        },
        TTS_TIMEOUT_MS
      );

      if (!res.ok) {
        return { ok: false, error: `OpenAI TTS ${res.status}: ${await res.text()}` };
      }

      return {
        ok: true,
        buffer: await res.arrayBuffer(),
        mimeType: 'audio/ogg',
        filename: 'nota-voz.ogg',
        isVoiceNote: true,
      };
    } catch (err) {
      return { ok: false, error: err.name === 'AbortError' ? 'OpenAI TTS timeout (>9s)' : err.message };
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
      8000
    );

    const text = await res.text();
    if (!res.ok) {
      console.error(`Meta media upload error (${res.status}):`, text);
      return { ok: false, error: text };
    }

    const parsed = JSON.parse(text);
    return parsed?.id ? { ok: true, mediaId: parsed.id } : { ok: false, error: 'Sin media_id' };
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? 'Meta upload timeout (>8s)' : err.message };
  }
}
