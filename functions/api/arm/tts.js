// Generación de notas de voz claras con timeout seguro (ElevenLabs Multilingual v2 / OpenAI)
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

export function cleanTextForSpeech(bubbles) {
  let text = (bubbles || []).join('. ');

  text = text
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[*_~`#]/g, '')
    .replace(/\(\s*[A-Z]{2,6}-[A-Z0-9-]{2,}\s*\)/g, '')
    .replace(/\b[A-Z]{2,6}-[A-Z0-9-]{2,}\b/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '');

  text = text.replace(
    /\b0?(\d{1,2}):00\s*(?:-|a|hasta)\s*0?(\d{1,2}):00\b/gi,
    'de $1 a $2 horas'
  );
  text = text.replace(/\b0?(\d{1,2}):00\s*hs?\.?\b/gi, '$1 horas');

  text = text.replace(
    /\$\s?(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?(?:\s*ARS)?\b/gi,
    (_, intPart, decPart) => {
      const cleanInt = intPart.replace(/\./g, '');
      return decPart ? `${cleanInt} pesos con ${decPart}` : `${cleanInt} pesos`;
    }
  );
  text = text.replace(
    /\$\s?(\d+)(?:,(\d{1,2}))?(?:\s*ARS)?\b/gi,
    (_, intPart, decPart) =>
      decPart ? `${intPart} pesos con ${decPart}` : `${intPart} pesos`
  );

  text = text.replace(/\b(\d{1,3}(?:\.\d{3})+)\b/g, (m) => m.replace(/\./g, ''));

  text = text
    .replace(/\b1\s*m3\b/gi, '1 metro cúbico')
    .replace(/\b(\d+)\s*m3\b/gi, '$1 metros cúbicos')
    .replace(/\b1\s*m2\b/gi, '1 metro cuadrado')
    .replace(/\b(\d+)\s*m2\b/gi, '$1 metros cuadrados')
    .replace(/\b1\s*kg\.?\b/gi, '1 kilo')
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
    stability: 0.58,
    similarity_boost: 0.78,
    style: 0.0,
    use_speaker_boost: true,
  };
  if (includeSpeed) voiceSettings.speed = 0.97;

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
