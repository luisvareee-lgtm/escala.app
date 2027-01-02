// Motor TTS (ElevenLabs + OpenAI fallback) + Upload Media Meta WA — v55.5
// Normalización fonética rioplatense ("Escaláp", sin sigla "ARM")
// Exports exactos requeridos por webhook-wa.js y action.js:
// cleanTextForSpeech, shouldSendAsVoice, synthesizeSpeech, uploadWaMedia (+ VOICE_PROFILES, normalizeBrandPronunciation, shouldReplyWithVoice)

const GRAPH_API_VERSION = 'v22.0';

export const VOICE_PROFILES = {
  calido_proactivo: {
    stability: 0.40,
    similarity_boost: 0.78,
    style: 0.30,
    speed: 0.96,
    instructions: 'Hablá en español rioplatense bien natural, cálido y relajado —como mandando un audio de WhatsApp a un colega— respetando las pausas de los puntos suspensivos y sin apurar las frases.',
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

const ES_UNITS = ['', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'];
const ES_UNITS_APOC = ['', 'un', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'];
const ES_TEENS = [
  'diez', 'once', 'doce', 'trece', 'catorce', 'quince',
  'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve',
];
const ES_TWENTIES = [
  'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro',
  'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve',
];
const ES_TWENTIES_APOC = [
  'veinte', 'veintiún', 'veintidós', 'veintitrés', 'veinticuatro',
  'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve',
];
const ES_TENS = ['', '', 'veinte', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const ES_HUNDREDS = [
  '', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos',
  'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos',
];

function threeDigitsToSpanish(n, apocopate = false) {
  const num = Math.floor(Number(n) || 0);
  if (num <= 0) return '';
  if (num === 100) return 'cien';

  const h = Math.floor(num / 100);
  const rem = num % 100;
  const parts = [];
  if (h > 0) parts.push(ES_HUNDREDS[h]);

  if (rem > 0) {
    if (rem < 10) {
      parts.push((apocopate ? ES_UNITS_APOC : ES_UNITS)[rem]);
    } else if (rem < 20) {
      parts.push(ES_TEENS[rem - 10]);
    } else if (rem < 30) {
      parts.push((apocopate ? ES_TWENTIES_APOC : ES_TWENTIES)[rem - 20]);
    } else {
      const d = Math.floor(rem / 10);
      const u = rem % 10;
      if (u === 0) parts.push(ES_TENS[d]);
      else parts.push(`${ES_TENS[d]} y ${(apocopate ? ES_UNITS_APOC : ES_UNITS)[u]}`);
    }
  }
  return parts.join(' ');
}

function intToSpanishWords(n, apocopate = false) {
  const num = Math.floor(Number(n));
  if (!Number.isFinite(num) || num < 0) return String(n);
  if (num === 0) return 'cero';
  if (num >= 1000000000) return String(num);

  const millions = Math.floor(num / 1000000);
  const thousands = Math.floor((num % 1000000) / 1000);
  const rest = num % 1000;
  const parts = [];

  if (millions > 0) {
    parts.push(millions === 1 ? 'un millón' : `${threeDigitsToSpanish(millions, true)} millones`);
  }
  if (thousands > 0) {
    parts.push(thousands === 1 ? 'mil' : `${threeDigitsToSpanish(thousands, true)} mil`);
  }
  if (rest > 0) {
    parts.push(threeDigitsToSpanish(rest, apocopate));
  }
  return parts.join(' ');
}

function parseArMoneyNumber(rawNum, hasK = false) {
  const s = String(rawNum || '').trim();
  if (!s) return null;

  if (hasK) {
    const normalized = s.replace(',', '.');
    const val = Number(normalized);
    if (!Number.isFinite(val)) return null;
    return { intPart: Math.round(val * 1000), decPart: null };
  }

  let intStr = s;
  let decPart = null;

  if (/^\d{1,3}(?:\.\d{3})*,\d{1,2}$/.test(s) || /^\d+,\d{1,2}$/.test(s)) {
    const [i, d] = s.split(',');
    intStr = i.replace(/\./g, '');
    decPart = d;
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(s)) {
    intStr = s.replace(/\./g, '');
  } else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(s)) {
    const [i, d] = s.split('.');
    intStr = i.replace(/,/g, '');
    decPart = d || null;
  } else if (/^\d+\.\d{1,2}$/.test(s)) {
    const [i, d] = s.split('.');
    intStr = i;
    decPart = d;
  } else if (/^\d+$/.test(s)) {
    intStr = s;
  } else {
    return null;
  }

  const intPart = Number(intStr);
  if (!Number.isFinite(intPart)) return null;
  return { intPart, decPart };
}

function formatMoneyToSpanishSpeech(rawNum, currency, hasK = false) {
  const parsed = parseArMoneyNumber(rawNum, hasK);
  if (!parsed) return `${rawNum} ${currency === 'USD' ? 'dólares' : 'pesos'}`;

  const { intPart, decPart } = parsed;
  const words = intToSpanishWords(intPart, true);
  const isMillionExact = intPart >= 1000000 && intPart % 1000000 === 0;
  const singular = intPart === 1;
  const unit = currency === 'USD'
    ? (singular ? 'dólar' : 'dólares')
    : (singular ? 'peso' : 'pesos');
  const prep = isMillionExact ? 'de ' : '';

  if (decPart && Number(decPart) > 0) {
    const decWords = intToSpanishWords(Number(decPart), false);
    return `${words} ${prep}${unit} con ${decWords}`;
  }
  return `${words} ${prep}${unit}`;
}

const MONTHS_ES = [
  '', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

const DAYS_ABBR_ES = {
  lun: 'lunes',
  mar: 'martes',
  mie: 'miércoles',
  mié: 'miércoles',
  jue: 'jueves',
  vie: 'viernes',
  sab: 'sábado',
  sáb: 'sábado',
  dom: 'domingo',
};

function formatTimeToSpanishSpeech(hourRaw, minRaw, includePeriod = true) {
  const h = Number(hourRaw);
  const m = Number(minRaw);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }

  const h12 = h % 12;
  const hWord = h12 === 0 ? 'doce' : (h12 === 1 ? 'una' : intToSpanishWords(h12, false));

  let minPart = '';
  if (m === 15) minPart = ' y cuarto';
  else if (m === 30) minPart = ' y media';
  else if (m > 0) minPart = ` y ${intToSpanishWords(m, false)}`;

  let period = '';
  if (includePeriod) {
    if (h === 12) period = ' del mediodía';
    else if (h >= 1 && h <= 5) period = ' de la madrugada';
    else if (h >= 6 && h <= 11) period = ' de la mañana';
    else if (h >= 13 && h <= 19) period = ' de la tarde';
    else period = ' de la noche';
  }

  return {
    spoken: `${hWord}${minPart}${period}`,
    isOne: h12 === 1,
  };
}

function normalizeTimesAndDatesForSpeech(rawText) {
  let t = String(rawText || '');

  // 1. Días abreviados con fecha (ej: "Sáb 02/01" -> "sábado dos de enero")
  t = t.replace(/\b(Lun|Mar|Mi[eé]|Jue|Vie|S[aá]b|Dom)\.?\s+(\d{1,2})\/(\d{1,2})\b/gi, (full, dayAbbr, ddStr, mmStr) => {
    const dd = Number(ddStr);
    const mm = Number(mmStr);
    if (dd < 1 || dd > 31 || mm < 1 || mm > 12) return full;
    const dayFull = DAYS_ABBR_ES[String(dayAbbr).toLowerCase()] || dayAbbr;
    const dayWord = dd === 1 ? 'primero' : intToSpanishWords(dd, false);
    return `${dayFull} ${dayWord} de ${MONTHS_ES[mm]}`;
  });

  // 2. Rangos horarios (ej: "de 09:00 a 19:00 hs" -> "de nueve de la mañana a siete de la tarde")
  t = t.replace(
    /\bde\s+(\d{1,2}):(\d{2})(?:\s*(?:horas?|hs|h)\b)?\s+a\s+(\d{1,2}):(\d{2})(?:\s*(?:horas?|hs|h)\b)?/gi,
    (full, h1, m1, h2, m2) => {
      const a = formatTimeToSpanishSpeech(h1, m1, true);
      const b = formatTimeToSpanishSpeech(h2, m2, true);
      if (!a || !b) return full;
      return `de ${a.spoken} a ${b.spoken}`;
    }
  );

  // 3. "a las HH:MM [hs/horas]" -> natural argentino (y corrige "a las 13:00" -> "a la una de la tarde")
  t = t.replace(
    /\ba\s+las?\s+(\d{1,2}):(\d{2})(?:\s*(?:horas?|hs|h)\b)?(\s+(?:de\s+la\s+(?:mañana|tarde|noche|madrugada)|del\s+mediod[ií]a))?/gi,
    (full, hh, mm, existingPeriod) => {
      const res = formatTimeToSpanishSpeech(hh, mm, !existingPeriod);
      if (!res) return full;
      const art = res.isOne ? 'a la ' : 'a las ';
      return `${art}${res.spoken}${existingPeriod || ''}`;
    }
  );

  // 4. Horarios sueltos "09:00 hs", "16:30 horas", "09:00" -> "nueve de la mañana", "cuatro y media de la tarde"
  t = t.replace(
    /\b(\d{1,2}):(\d{2})(?:\s*(?:horas?|hs|h)\b)?(\s+(?:de\s+la\s+(?:mañana|tarde|noche|madrugada)|del\s+mediod[ií]a))?/gi,
    (full, hh, mm, existingPeriod) => {
      const res = formatTimeToSpanishSpeech(hh, mm, !existingPeriod);
      if (!res) return full;
      return `${res.spoken}${existingPeriod || ''}`;
    }
  );

  return t;
}

/**
 * Normaliza marcas, precios, siglas y abreviaturas para que ElevenLabs y OpenAI TTS
 * los pronuncien en español rioplatense natural (sin leer "$" como "dólares").
 */
export function normalizeBrandPronunciation(rawText) {
  let t = String(rawText || '');

  // 1. Dominios y marca EskalApp (dominios primero para no quedar "Escaláp.com")
  t = t.replace(/\beskalapp\.com\b/gi, 'escaláp punto com');
  t = t.replace(/\beskalapp\.app\b/gi, 'escaláp punto ap');
  t = t.replace(/\bEskalApp\s+ARM\b/gi, 'Escaláp');
  t = t.replace(/\bEskalApp\b/gi, 'Escaláp');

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
  t = t.replace(/\bPDF\b/gi, 'pe de efe');
  t = t.replace(/\bQR\b/gi, 'cuérre');
  t = t.replace(/\bWSP\b/gi, 'WhatsApp');
  t = t.replace(/\bWA\b/g, 'WhatsApp');
  t = t.replace(/\bIG\b/g, 'Instagram');
  t = t.replace(/\bFB\b/g, 'Facebook');
  t = t.replace(/\b24\/7\b/g, 'las veinticuatro horas');
  t = t.replace(/\bIA\b/g, 'inteligencia artificial');

  // 3. Frecuencias con barra ("$160.000/mes" -> "... por mes")
  t = t.replace(/(\S)\s*\/\s*mes\b/gi, '$1 por mes');
  t = t.replace(/(\S)\s*\/\s*d[ií]a\b/gi, '$1 por día');
  t = t.replace(/(\S)\s*\/\s*hora\b/gi, '$1 por hora');
  t = t.replace(/(\S)\s*\/\s*a[ñn]o\b/gi, '$1 por año');
  t = t.replace(/(\S)\s*\/\s*semana\b/gi, '$1 por semana');

  // 4. Montos en dólares explícitos: USD 149, U$S 120.000, US$ 299, 149 USD -> en palabras
  t = t.replace(
    /\b(?:USD|U\$S|US\$)\s*(\d(?:[\d.,]*\d)?)(k)?(?:\s*(?:dólares|dolares|dólar|dolar)\b)?/gi,
    (_, num, k) => formatMoneyToSpanishSpeech(num, 'USD', Boolean(k))
  );
  t = t.replace(
    /\b(\d(?:[\d.,]*\d)?)(k)?\s*(?:USD|U\$S|US\$)\b/gi,
    (_, num, k) => formatMoneyToSpanishSpeech(num, 'USD', Boolean(k))
  );

  // 5. Montos en pesos con signo "$": evita que ElevenLabs pronuncie "$" como "dólares" o "dolalero"
  t = t.replace(
    /\$\s*(\d(?:[\d.,]*\d)?)(k)?(?:\s*(?:ARS|pesos|peso)\b)?/gi,
    (_, num, k) => formatMoneyToSpanishSpeech(num, 'ARS', Boolean(k))
  );

  // 6. Montos en pesos sin signo "$": "160.000 ARS", "295.000 pesos" -> en palabras
  t = t.replace(
    /\b(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+)(k)?\s*(?:ARS|pesos)\b/gi,
    (_, num, k) => formatMoneyToSpanishSpeech(num, 'ARS', Boolean(k))
  );

  // 6b. Horarios y fechas abreviadas en español rioplatense natural (evita '09 00 horas')
  t = normalizeTimesAndDatesForSpeech(t);

  // 7. Remanentes de monedas y unidades frecuentes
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
  t = t.replace(/(\d+)\s*h\b/gi, '$1 horas');

  // 8. Palabras, marca conversacional y giros forzados en TTS rioplatense
  // Lookahead explícito con vocales acentuadas: en JS, \b considera "ó" como límite y rompía "el botón" -> "tu asistenteón"
  t = t.replace(/\bel\s+bot(?![a-zA-ZáéíóúñüÁÉÍÓÚÑÜ0-9_])/gi, 'el asistente');
  t = t.replace(/\bun\s+bot(?![a-zA-ZáéíóúñüÁÉÍÓÚÑÜ0-9_])/gi, 'un asistente');
  t = t.replace(/\bpara\s+que\s+lo\s+pruebes\b/gi, 'para que lo puedas probar');
  t = t.replace(/\brecord[aá]te\b/gi, 'acordate');
  t = t.replace(/\bchusmees\b/gi, 'veas tranquilo');
  t = t.replace(/\bchusmeen\b/gi, 'miren');
  t = t.replace(/\bchusmean\b/gi, 'miran');
  t = t.replace(/\bchusmeando\b/gi, 'mirando');
  t = t.replace(/\bchusmear\b/gi, 'mirar');
  t = t.replace(/\bchequees\b/gi, 'revises');
  t = t.replace(/\bsin\s+volverse\s+loco\b/gi, 'sin complicarse');
  t = t.replace(/\bsin\s+volverte\s+loco\b/gi, 'sin complicarte');
  t = t.replace(/\bsin\s+que\s+le\s+erres(?:\s+en\s+nada)?\b/gi, 'sin equivocarte');
  t = t.replace(/\ble\s+erres\b/gi, 'te equivoques');
  t = t.replace(/\bcomprar\s+posta\b/gi, 'comprar de verdad');
  t = t.replace(/\bposta\b/gi, 'de verdad');
  t = t.replace(/\b[ií]tem\s+por\s+[ií]tem\b/gi, 'producto por producto');
  t = t.replace(/^\s*¡?Uf[!,.]*\s+/i, '');

  // 9. Refuerzo de tildes en voseo rioplatense (evita acentuación plana o neutra en ElevenLabs)
  t = t.replace(/\b([Tt])oca(?=\s+(?:el|la|en|ac[aá]|abajo|ese|esa)\b)/g, (_, c) => `${c}ocá`);
  t = t.replace(/(^|[.!?]\s+|,\s+)([Mm])ira(?=[,.!\s]|$)/g, (_, pre, c) => `${pre}${c}irá`);
  t = t.replace(/\b([Qq])ueres\b/g, (_, c) => `${c}uerés`);
  t = t.replace(/\b([Tt])enes\b/g, (_, c) => `${c}enés`);
  t = t.replace(/\b([Pp])odes\b/g, (_, c) => `${c}odés`);
  t = t.replace(/\b([Ss])abes\b/g, (_, c) => `${c}abés`);
  t = t.replace(/\b([Vv])endes\b/g, (_, c) => `${c}endés`);
  t = t.replace(/\b([Aa])tendes\b/g, (_, c) => `${c}tendés`);
  t = t.replace(/\b([Rr])espondes\b/g, (_, c) => `${c}espondés`);
  t = t.replace(/\b([Mm])anejas\b/g, (_, c) => `${c}anejás`);
  t = t.replace(/\b([Tt])rabajas\b/g, (_, c) => `${c}rabajás`);
  t = t.replace(/\b([Cc])obras\b/g, (_, c) => `${c}obrás`);
  t = t.replace(/\b([Uu])sas\b/g, (_, c) => `${c}sás`);
  t = t.replace(/\b([Bb])uscas\b/g, (_, c) => `${c}uscás`);
  t = t.replace(/\b([Nn])ecesitas\b/g, (_, c) => `${c}ecesitás`);
  t = t.replace(/\b([Pp])edis\b/g, (_, c) => `${c}edís`);
  t = t.replace(/\b([Rr])ecibis\b/g, (_, c) => `${c}ecibís`);
  t = t.replace(/\b([Pp])referis\b/g, (_, c) => `${c}referís`);
  t = t.replace(/\b([Aa])rmas(?=\s+(?:hoy|con|tu|tus|el|la|los|las|todo|eso)\b)/g, (_, c) => `${c}rmás`);

  // 10. Suavizar puntos secos tras reacciones cortas y micro-frases para ligar la entonación porteña
  t = t.replace(
    /(^|[.!?]\s+)(¡?(?:[Aa]h,\s*)?(?:[Qq]u[eé]\s+bueno|[Cc]laro(?:\s+que\s+s[ií])?|[Oo]bvio|[Pp]erfecto|[Tt]otalmente|[Gg]enial(?:,\s*me\s+alegro)?|[Mm]e\s+alegro|[Mm]e\s+parece\s+muy\s+bien|[Nn]o,\s*para\s+nada|[Mm]ir[aá](?:\s+vos)?|[Aa]h,\s*mir[aá]\s+vos|[Bb]ueno|[Tt]e\s+re\s+entiendo))([.!])\s+(?=[A-ZÁÉÍÓÚÑa-záéíóúñ])/g,
    (full, pre, expr, punct) => `${pre}${expr}${punct === '!' ? '!' : ','} `
  );
  // Evitar cortes secos de 2 palabras antes de "las veinticuatro horas" o después de "Mirá."
  t = t.replace(/\b([Mm]irá)\.\s+/g, '$1, ');
  t = t.replace(/\b(al\s+toque)\.\s+(las\s+veinticuatro\s+horas)\b/gi, '$1, $2');

  // 11. Pronunciación de fuentes, naturalidad porteña ("Meet" en vez de "Google Meet") y anti-duplicación
  t = t.replace(/\bKantar\b/gi, 'Kántar');
  t = t.replace(/\bGartner\b/gi, 'Gártner');
  t = t.replace(/\bGoogle\s+Meet\b/gi, 'Meet');
  t = t.replace(/\bpas[aá]mel[oa]\s+por\s+mail\b/gi, 'me pasás tu mail');
  t = t.replace(/\b([Cc]laro),\s+(te\s+(?:re\s+)?entiendo),\s+claro\b/g, '$1, $2,');
  t = t.replace(/\b([Oo]bvio),\s+(te\s+(?:re\s+)?entiendo),\s+obvio\b/g, '$1, $2,');
  t = t.replace(/\b([Cc]laro)\s*,\s*claro\b/g, '$1');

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

  // Normalizar muletillas largas ("mmm" -> "mm", "ehhh" -> "eh") para evitar deletreo en TTS
  s = s.replace(/\b[mM]{3,}\b/g, 'mm');
  s = s.replace(/\b[eE]h{2,}\b/g, 'eh');

  // Proteger pausas naturales ("..." o "..") antes de limpiar signos duplicados
  s = s.replace(/\.{2,}/g, ' __PAUSA__ ');
  s = s.replace(/\.\s*\./g, '.');
  s = s.replace(/,\s*,/g, ',');
  s = s.replace(/\.\s*,/g, '.');
  s = s.replace(/,\s*\./g, '.');
  s = s.replace(/\s*__PAUSA__\s*/g, '... ');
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
