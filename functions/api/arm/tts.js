// Generación de notas de voz (OpenAI OGG/Opus o ElevenLabs MP3) + subida a Meta Media API
const GRAPH_API_VERSION = 'v22.0';

export function cleanTextForSpeech(bubbles) {
  return (bubbles || [])
    .join('. ')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[*_~`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function shouldSendAsVoice({ mode, incomingMediaType, bubbles }) {
  if (!mode || mode === 'off') return false;
  if (mode === 'mirror' && incomingMediaType !== 'audio') return false;

  const fullText = cleanTextForSpeech(bubbles);
  if (!fullText || fullText.length > 480) return false;

  // Si contiene links, CBU/alias o más de 3 montos de dinero, mejor texto para que el cliente lo lea
  const raw = (bubbles || []).join(' ');
  const priceCount = (raw.match(/\$\s?\d/g) || []).length;
  if (/https?:\/\/|cbu|cvu|alias/i.test(raw) || priceCount >= 3) return false;

  return true;
}

export async function synthesizeSpeech(env, text, voiceConfig = {}) {
  const provider = String(voiceConfig.provider || env.TTS_PROVIDER || 'openai').toLowerCase();

  // Opción 1: OpenAI -> devuelve OGG/Opus nativo (aparece como nota de voz real en WhatsApp)
  if (provider === 'openai') {
    if (!env.OPENAI_API_KEY) return { ok: false, error: 'Falta OPENAI_API_KEY' };

    const res = await fetch('https://api.openai.com/v1/audio/speech', {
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
          'Hablá en español argentino rioplatense (Buenos Aires), tono cercano, práctico y natural como una nota de voz real de WhatsApp, sin sonar robótico ni locutor.',
        response_format: 'opus',
      }),
    });

    if (!res.ok) {
      return { ok: false, error: `OpenAI TTS ${res.status}: ${await res.text()}` };
    }

    return {
      ok: true,
      buffer: await res.arrayBuffer(),
      mimeType: 'audio/ogg',
      filename: 'nota-voz.ogg',
    };
  }

  // Opción 2: ElevenLabs -> ideal si clonás la voz del dueño del negocio
  if (provider === 'elevenlabs') {
    if (!env.ELEVENLABS_API_KEY) return { ok: false, error: 'Falta ELEVENLABS_API_KEY' };
    const voiceId = voiceConfig.voice || env.ELEVENLABS_VOICE_ID;
    if (!voiceId) return { ok: false, error: 'Falta ELEVENLABS_VOICE_ID' };

    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': env.ELEVENLABS_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text,
          model_id: 'eleven_flash_v2_5',
          language_code: 'es',
          voice_settings: { stability: 0.45, similarity_boost: 0.78 },
        }),
      }
    );

    if (!res.ok) {
      return { ok: false, error: `ElevenLabs ${res.status}: ${await res.text()}` };
    }

    return {
      ok: true,
      buffer: await res.arrayBuffer(),
      mimeType: 'audio/mpeg',
      filename: 'nota-voz.mp3',
    };
  }

  return { ok: false, error: `TTS_PROVIDER no soportado: ${provider}` };
}

export async function uploadWaMedia(phoneNumberId, accessToken, { buffer, mimeType, filename }) {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mimeType);
  form.append('file', new Blob([buffer], { type: mimeType }), filename);

  const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });

  const text = await res.text();
  if (!res.ok) {
    console.error(`Meta media upload error (${res.status}):`, text);
    return { ok: false, error: text };
  }

  const parsed = JSON.parse(text);
  return parsed?.id ? { ok: true, mediaId: parsed.id } : { ok: false, error: 'Sin media_id' };
}
