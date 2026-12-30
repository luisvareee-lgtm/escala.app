// API del Módulo Prospector (/arm-prospector) — Exclusivo Admin (ARM_PANEL_KEY)
// v19 (Edición Experta):
// - Scoring separado en 4 ejes: Fit ARM (0-40), Recencia/Abandono (0-20), Caja/Tráfico (0-25), Alerta Churn (0 a -20)
// - Brecha Matemática de Estrellas (cantidad exacta de reseñas 5★ para subir de escalón o blindar)
// - 4 Arquetipos comerciales sin mencionar "bot" ni "IA" (Hemorragia, Brecha, Blindaje, Saturación)
// - Bloque "Prueba en mano" (cita textual real) + Guión Mostrador (15s) + WhatsApp (3 líneas) + Objeción #1
// - Cero cambios de esquema SQL (empaqueta metadata experta dentro de ai_pitch con prefijo __ARM_V19__:)

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key',
};

const V19_PREFIX = '__ARM_V19__:';

const VERTICAL_SEARCH_TERMS = {
  gastronomia: ['rotisería', 'pizzería empanadas'],
  corralon: ['corralón de materiales', 'ferretería'],
  veterinaria: ['veterinaria', 'peluquería canina'],
  bazar: ['bazar hogar', 'regalería'],
  estetica: ['barbería peluquería', 'centro de estética', 'consultorio odontológico'],
  servicios: ['servicio técnico electrodomésticos', 'reparación aire acondicionado'],
};

const VERTICAL_TICKET_WEIGHT = {
  estetica: 8,
  corralon: 8,
  veterinaria: 7,
  servicios: 6,
  gastronomia: 5,
  bazar: 5,
  general: 4,
};

const VALID_PAIN_TAGS = ['atencion', 'reclamos', 'calidad', 'demoras', 'retencion', 'visitas'];
const VALID_VISIT_STATUSES = ['to_visit', 'visited', 'demo_sent', 'closed', 'discarded'];

const PAIN_KEYWORDS = {
  atencion: /mal(a)? atenci[oó]n|mal trato|maleducad|p[eé]sim(a|o) atenci[oó]n|no contestan|no responden|no atienden|whatsapp|tel[eé]fono|soberbi|desagradable|desatend|ignor/i,
  reclamos: /reclam|estaf|robaron|falt(a|aron|ante)|equivoc|error en el pedido|cobr(aron|o) de m[aá]s|devoluci[oó]n|queja|no se hicieron cargo/i,
  calidad: /mala calidad|horrible|feo|crudo|fr[ií]o|quemad|vencid|rot(o|a)|fallad|mal estado|incomible|baja calidad|truch|asqueros/i,
  demoras: /demor|tard(an|aron|ó|o)|espera|hora(s)? de espera|lento|lenta|nunca lleg[oó]|atras(o|ado)/i,
  retencion: /no vuelvo|no volver[ií]a|no recomend|no compr(en|o)|nunca m[aá]s|perdieron un cliente|no vayan|eviten/i,
  visitas: /turno|desorganiz|desorden|fila|cola|sin aviso|cancel(aron|ó)|me hicieron ir|local cerrado|horario|presupuesto/i,
};

const HIGH_FIT_SIGNAL_RE = /whatsapp|tel[eé]fono|llam[eé]|no contestan|no responden|no atienden|tardan en responder|turno|reprogram|presupuesto|pedido perdido|nunca confirm|sin aviso|demor(a|aron|ó)|entrega|delivery|comprobante/i;
const CHURN_QUALITY_RE = /crudo|quemad|vencid|incomible|asqueros|estaf|robaron|truch|mala calidad|p[eé]sima calidad|mal estado|podrid|intoxic|horrible la comida/i;

const ARCHETYPE_LABELS = {
  A1_HEMORRAGIA: 'Hemorragia Operativa',
  A2_BRECHA: 'Brecha de Reputación',
  B_BLINDAJE: 'Blindaje / Potencial',
  C_SATURACION: 'Líder Saturado',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 7000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function getActiveProvider(env) {
  const serperKey = String(env.SERPER_API_KEY || '').trim();
  if (serperKey) return { provider: 'serper', apiKey: serperKey };
  const googleKey = String(env.GOOGLE_PLACES_API_KEY || '').trim();
  if (googleKey) return { provider: 'google_places', apiKey: googleKey };
  return { provider: 'none', apiKey: '' };
}

function checkAdminAuth(request, env) {
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();
  const provided = String(request.headers.get('x-arm-key') || '').trim();
  if (!adminKey) {
    return { ok: false, status: 500, error: 'Falta configurar ARM_PANEL_KEY en Cloudflare.' };
  }
  if (!provided || provided !== adminKey) {
    return { ok: false, status: 403, error: 'Acceso exclusivo de administrador (ARM_PANEL_KEY).' };
  }
  return { ok: true };
}

async function sbReq(env, method, path, body = null, extraHeaders = {}) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) {
    throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en Cloudflare.');
  }
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    ...extraHeaders,
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
    if (!headers.Prefer) headers.Prefer = 'return=representation';
  }
  const res = await fetchWithTimeout(
    `${baseUrl}/rest/v1/${path}`,
    {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    },
    7000
  );
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 404 || text.includes('42P01') || text.includes('PGRST205')) {
      throw new Error('Falta crear la tabla arm_prospects en Supabase. Ejecutá supabase/005_arm_prospects.sql en el SQL Editor.');
    }
    throw new Error(`Supabase ${method} ${res.status}: ${text.slice(0, 260)}`);
  }
  return text ? JSON.parse(text) : null;
}

// ===========================================================================
// EMPAQUETADO SIN MIGRACIÓN SQL (dentro de ai_pitch)
// ===========================================================================
function unpackExpertPitch(rawPitch) {
  const str = String(rawPitch || '').trim();
  if (!str.startsWith(V19_PREFIX)) {
    return {
      isV19: false,
      counter_pitch: str,
      whatsapp_pitch: '',
      top_objection: '',
      objection_reply: '',
      archetype: '',
      evidence_quote_text: '',
      churn_warning: null,
      churn_reason: '',
      ai_upgraded: false,
      council: null,
      customization: null,
      linked_tenant_slug: '',
    };
  }
  try {
    const parsed = JSON.parse(str.slice(V19_PREFIX.length));
    return {
      isV19: true,
      counter_pitch: String(parsed.counter_pitch || '').trim(),
      whatsapp_pitch: String(parsed.whatsapp_pitch || '').trim(),
      top_objection: String(parsed.top_objection || '').trim(),
      objection_reply: String(parsed.objection_reply || '').trim(),
      archetype: String(parsed.archetype || '').trim(),
      evidence_quote_text: String(parsed.evidence_quote_text || '').trim(),
      churn_warning: typeof parsed.churn_warning === 'boolean' ? parsed.churn_warning : null,
      churn_reason: String(parsed.churn_reason || '').trim(),
      ai_upgraded: Boolean(parsed.ai_upgraded),
      council: parsed.council && typeof parsed.council === 'object' ? parsed.council : null,
      customization: parsed.customization && typeof parsed.customization === 'object' ? parsed.customization : null,
      linked_tenant_slug: String(parsed.linked_tenant_slug || '').trim(),
    };
  } catch {
    return {
      isV19: false,
      counter_pitch: str,
      whatsapp_pitch: '',
      top_objection: '',
      objection_reply: '',
      archetype: '',
      evidence_quote_text: '',
      churn_warning: null,
      churn_reason: '',
      ai_upgraded: false,
      council: null,
      customization: null,
      linked_tenant_slug: '',
    };
  }
}

function packExpertPitch(payload) {
  return V19_PREFIX + JSON.stringify({
    counter_pitch: String(payload.counter_pitch || '').trim(),
    whatsapp_pitch: String(payload.whatsapp_pitch || '').trim(),
    top_objection: String(payload.top_objection || '').trim(),
    objection_reply: String(payload.objection_reply || '').trim(),
    archetype: String(payload.archetype || '').trim(),
    evidence_quote_text: String(payload.evidence_quote_text || '').trim(),
    churn_warning: typeof payload.churn_warning === 'boolean' ? payload.churn_warning : null,
    churn_reason: String(payload.churn_reason || '').trim(),
    ai_upgraded: Boolean(payload.ai_upgraded),
    council: payload.council && typeof payload.council === 'object' ? payload.council : null,
    customization: payload.customization && typeof payload.customization === 'object' ? payload.customization : null,
    linked_tenant_slug: String(payload.linked_tenant_slug || '').trim(),
  });
}

// ===========================================================================
// MOTOR EXPERTO DETERMINÍSTICO: BRECHA 5★ + 4 EJES + EVIDENCIA + GUIONES
// ===========================================================================
function calculateStarGap(ratingRaw, countRaw) {
  const count = Math.max(0, Number(countRaw || 0));
  const rating = ratingRaw !== null && ratingRaw !== undefined && ratingRaw !== ''
    ? Number(ratingRaw)
    : null;

  if (count === 0 || rating === null || !Number.isFinite(rating) || rating <= 0) {
    return {
      mode: 'bootstrap',
      current_rating: null,
      target_rating: 4.8,
      reviews_needed: 5,
      short_badge: 'Arranque: +5 reseñas 5★',
      label: 'Con 5 reseñas iniciales de 5★ activa visibilidad real en búsquedas de la zona.',
    };
  }

  // Pocas reseñas y puntaje bueno -> riesgo de caída brusca (Blindaje)
  if (count <= 5 && rating >= 4.4) {
    const dropIfOneStar = ((count * rating + 1) / (count + 1)).toFixed(1);
    return {
      mode: 'shield',
      current_rating: Number(rating.toFixed(1)),
      target_rating: Number(rating.toFixed(1)),
      reviews_needed: 8,
      short_badge: 'Blindaje: +8 reseñas 5★',
      label: `Hoy 1 sola reseña de 1★ los baja de ${rating.toFixed(1)}★ a ${dropIfOneStar}★; con +8 reseñas 5★ blindan la ficha.`,
    };
  }

  // Puntaje bajo o desequilibrado (< 4.4)
  if (rating < 4.4) {
    let target = 4.4;
    let needed = Math.ceil((count * (target - rating)) / (5 - target));
    // Si la brecha a 4.4 es demasiado grande por volumen alto y rating muy bajo, proponer escalón intermedio alcanzable
    if (needed > 80 && rating < 4.0) {
      target = Math.min(4.4, Number((Math.ceil((rating + 0.35) * 10) / 10).toFixed(1)));
      needed = Math.ceil((count * (target - rating)) / (5 - target));
    }
    needed = Math.max(1, needed);
    return {
      mode: 'climb',
      current_rating: Number(rating.toFixed(1)),
      target_rating: target,
      reviews_needed: needed,
      short_badge: `Meta ${target.toFixed(1)}★: +${needed} de 5★`,
      label: `Necesita ${needed} reseñas de 5★ para pasar de ${rating.toFixed(1)}★ a ${target.toFixed(1)}★ (sobre ${count} reseñas).`,
    };
  }

  // Entre 4.4 y 4.69 -> salto a líder local (4.7★)
  if (rating < 4.7) {
    const target = 4.7;
    const needed = Math.max(1, Math.ceil((count * (target - rating)) / (5 - target)));
    return {
      mode: 'top_tier',
      current_rating: Number(rating.toFixed(1)),
      target_rating: target,
      reviews_needed: needed,
      short_badge: `Meta 4.7★: +${needed} de 5★`,
      label: `Con ${needed} reseñas de 5★ salta de ${rating.toFixed(1)}★ a 4.7★ y domina el ranking local.`,
    };
  }

  // Líder consolidado (>= 4.7 y > 5 reseñas)
  return {
    mode: 'leader',
    current_rating: Number(rating.toFixed(1)),
    target_rating: Number(rating.toFixed(1)),
    reviews_needed: 0,
    short_badge: `Líder ${rating.toFixed(1)}★`,
    label: `Reputación consolidada (${rating.toFixed(1)}★ en ${count} reseñas): enfoque comercial por ahorro de tiempo operativo.`,
  };
}

function isRecentReview(whenStr) {
  const s = String(whenStr || '').toLowerCase();
  if (!s) return false;
  if (/hoy|ayer|hora|minuto|d[ií]a|semana|today|yesterday|hour|day|week/i.test(s)) return true;
  if (/un mes|1 mes|2 meses|3 meses|a month|1 month|2 months|3 months/i.test(s)) return true;
  return false;
}

function detectPainTagsFromReviews(reviews = []) {
  const found = new Set();
  for (const r of reviews) {
    const isNegativeOrMixed = Number(r.rating || 0) <= 3;
    const txt = String(r.text || '');
    if (!txt) continue;
    for (const [tag, regex] of Object.entries(PAIN_KEYWORDS)) {
      if ((isNegativeOrMixed || tag === 'demoras' || tag === 'visitas') && regex.test(txt)) {
        found.add(tag);
      }
    }
  }
  return Array.from(found);
}

function pickBestEvidenceQuote(reviews = [], preferredText = '') {
  const list = Array.isArray(reviews) ? reviews.filter((r) => String(r?.text || '').trim().length >= 12) : [];
  if (list.length === 0) {
    if (preferredText) {
      return { rating: 0, when: '', text: preferredText.slice(0, 220), kind: 'pain' };
    }
    return null;
  }

  // Si Gemini señaló una cita que matchea con una reseña real, usar esa con su metadata
  if (preferredText) {
    const needle = preferredText.slice(0, 28).toLowerCase();
    const matched = list.find((r) => String(r.text || '').toLowerCase().includes(needle));
    if (matched) {
      return {
        rating: Number(matched.rating || 0),
        when: String(matched.when || ''),
        text: String(matched.text || '').slice(0, 220),
        kind: Number(matched.rating || 0) <= 3 ? 'pain' : 'praise',
      };
    }
  }

  // Priorizar reseña negativa (<=3★) con señal operativa resoluble y reciente
  const rankedLow = list
    .filter((r) => Number(r.rating || 0) > 0 && Number(r.rating || 0) <= 3)
    .map((r) => {
      let w = 10;
      if (HIGH_FIT_SIGNAL_RE.test(r.text || '')) w += 20;
      if (isRecentReview(r.when)) w += 12;
      if (Number(r.rating) === 1 || Number(r.rating) === 2) w += 4;
      if (CHURN_QUALITY_RE.test(r.text || '') && !HIGH_FIT_SIGNAL_RE.test(r.text || '')) w -= 6;
      return { r, w };
    })
    .sort((a, b) => b.w - a.w);

  if (rankedLow.length > 0) {
    const best = rankedLow[0].r;
    return {
      rating: Number(best.rating || 0),
      when: String(best.when || ''),
      text: String(best.text || '').slice(0, 220),
      kind: 'pain',
    };
  }

  // Si no hay negativas textuales, devolver mejor elogio reciente como "Elogio en mano"
  const rankedHigh = list
    .filter((r) => Number(r.rating || 0) >= 4)
    .sort((a, b) => (isRecentReview(b.when) ? 1 : 0) - (isRecentReview(a.when) ? 1 : 0));

  if (rankedHigh.length > 0) {
    const best = rankedHigh[0];
    return {
      rating: Number(best.rating || 0),
      when: String(best.when || ''),
      text: String(best.text || '').slice(0, 220),
      kind: 'praise',
    };
  }

  return null;
}

function computeExpertScoring(p, existingTags = [], aiOverrides = {}) {
  const count = Number(p.user_rating_count || 0);
  const rating = p.rating !== null && p.rating !== undefined && p.rating !== '' ? Number(p.rating) : null;
  const reviews = Array.isArray(p.sample_reviews) ? p.sample_reviews : [];
  const detectedTags = detectPainTagsFromReviews(reviews);
  const painTags = [...new Set([...(existingTags || []), ...detectedTags].filter((t) => VALID_PAIN_TAGS.includes(t)))];

  const lowReviews = reviews.filter((r) => Number(r.rating || 0) > 0 && Number(r.rating || 0) <= 3);
  const recentLowReviews = lowReviews.filter((r) => isRecentReview(r.when));
  const highFitReviews = lowReviews.filter((r) => HIGH_FIT_SIGNAL_RE.test(String(r.text || '')));
  const qualityComplaintReviews = lowReviews.filter((r) => CHURN_QUALITY_RE.test(String(r.text || '')));
  const ownerNeverReplies = reviews.length >= 2 && reviews.every((r) => r.owner_replied === false);

  // 1. FIT ARM (0-40 pts): Dolores 100% resolubles por WhatsApp + Comandas + Agenda + Reseñas
  let fitScore = 8;
  if (painTags.includes('atencion')) fitScore += 11;
  if (painTags.includes('demoras')) fitScore += 9;
  if (painTags.includes('visitas')) fitScore += 9;
  if (painTags.includes('reclamos')) fitScore += 5;
  if (painTags.includes('retencion') && (painTags.includes('atencion') || painTags.includes('demoras') || painTags.includes('visitas'))) {
    fitScore += 5;
  }
  if (highFitReviews.length >= 1) fitScore += 7;
  if (highFitReviews.length >= 2) fitScore += 5;
  // Brecha de puntaje también suma Fit (motor de reseñas)
  if (count >= 15 && rating !== null && rating <= 4.3) fitScore += 6;
  if (count <= 5 && (p.has_hours || p.has_phone)) fitScore += 10;
  fitScore = Math.max(5, Math.min(40, Math.round(fitScore)));

  // 2. RECENCIA Y ABANDONO DEL DUEÑO (0-20 pts)
  let recencyScore = 4;
  if (recentLowReviews.length >= 2) recencyScore += 12;
  else if (recentLowReviews.length === 1) recencyScore += 8;
  else if (lowReviews.length >= 1) recencyScore += 4;
  if (ownerNeverReplies) recencyScore += 4;
  if (count <= 5 && reviews.some((r) => isRecentReview(r.when))) recencyScore += 6;
  recencyScore = Math.max(0, Math.min(20, Math.round(recencyScore)));

  // 3. CAPACIDAD DE PAGO / TRÁFICO (0-25 pts)
  let capacityScore = VERTICAL_TICKET_WEIGHT[p.vertical_key] || 4;
  if (count >= 150) capacityScore += 12;
  else if (count >= 50) capacityScore += 10;
  else if (count >= 20) capacityScore += 8;
  else if (count >= 8) capacityScore += 5;
  else if (count >= 1) capacityScore += 3;
  if (p.has_phone) capacityScore += 2;
  if (p.has_hours) capacityScore += 2;
  if (p.website) capacityScore += 2;
  capacityScore = Math.max(3, Math.min(25, Math.round(capacityScore)));

  // 4. ALERTA DE CHURN / DOLOR NO RESOLVIBLE (0 a -20 pts)
  const hasOperationalFix = painTags.includes('atencion') || painTags.includes('demoras') || painTags.includes('visitas') || highFitReviews.length > 0;
  let churnPenalty = 0;
  let churnWarning = false;
  let churnReason = '';

  if (qualityComplaintReviews.length >= 2 || (painTags.includes('calidad') && !hasOperationalFix && lowReviews.length >= 2)) {
    churnPenalty = -20;
    churnWarning = true;
    churnReason = 'Quejas repetidas de calidad/producto: la automatización no corrige fallas del producto (riesgo alto de baja).';
  } else if (qualityComplaintReviews.length === 1 && !hasOperationalFix) {
    churnPenalty = -12;
    churnWarning = true;
    churnReason = 'Queja focalizada en calidad del producto sin dolor operativo claro: validar bien antes de ofrecer.';
  } else if (aiOverrides.churn_warning === true) {
    churnPenalty = -14;
    churnWarning = true;
    churnReason = aiOverrides.churn_reason || 'Señal de riesgo de retención por problemas de calidad no resolubles solo con WhatsApp.';
  }

  // Segmento y Arquetipo
  const starGap = calculateStarGap(rating, count);
  let segment = 'C';
  let archetype = 'C_SATURACION';

  if (count <= 5) {
    segment = 'B';
    archetype = 'B_BLINDAJE';
  } else if (
    (count >= 15 && rating !== null && rating <= 4.35) ||
    lowReviews.length >= 2 ||
    highFitReviews.length >= 1 ||
    (painTags.length >= 1 && (painTags.includes('atencion') || painTags.includes('demoras') || painTags.includes('visitas')))
  ) {
    segment = 'A';
    archetype = (highFitReviews.length >= 1 || painTags.includes('atencion') || painTags.includes('demoras') || painTags.includes('visitas'))
      ? 'A1_HEMORRAGIA'
      : 'A2_BRECHA';
  } else {
    segment = 'C';
    archetype = 'C_SATURACION';
  }

  if (aiOverrides.archetype && ARCHETYPE_LABELS[aiOverrides.archetype]) {
    archetype = aiOverrides.archetype;
    if (archetype.startsWith('A')) segment = 'A';
    else if (archetype === 'B_BLINDAJE') segment = 'B';
    else segment = 'C';
  }

  const aiFineTune = Number.isFinite(Number(aiOverrides.fit_adjustment))
    ? Math.max(-6, Math.min(6, Math.round(Number(aiOverrides.fit_adjustment))))
    : 0;

  const totalScore = Math.max(
    10,
    Math.min(99, Math.round(15 + fitScore + recencyScore + capacityScore + churnPenalty + aiFineTune))
  );

  const evidenceQuote = pickBestEvidenceQuote(reviews, aiOverrides.evidence_quote_text || '');

  return {
    segment,
    score: totalScore,
    pain_tags: painTags,
    fit_score: fitScore,
    recency_score: recencyScore,
    capacity_score: capacityScore,
    churn_penalty: churnPenalty,
    churn_warning: churnWarning,
    churn_reason: churnReason,
    owner_never_replies: ownerNeverReplies,
    archetype,
    archetype_label: ARCHETYPE_LABELS[archetype] || 'Oportunidad',
    star_gap: starGap,
    evidence_quote: evidenceQuote,
  };
}

function buildHeuristicScripts(p, metrics) {
  const name = p.name || 'el local';
  const count = Number(p.user_rating_count || 0);
  const ratingStr = p.rating !== null && p.rating !== undefined ? `${Number(p.rating).toFixed(1)}★` : 'sin puntaje';
  const gap = metrics.star_gap;
  const v = p.vertical_key || 'general';

  const moduleByVertical = {
    gastronomia: 'Pedidos WhatsApp + Comandas (/arm-cocina)',
    corralon: 'Presupuestos rápidos + Lectura de listas',
    veterinaria: 'Agenda de turnos + Recordatorios',
    estetica: 'Agenda de turnos + Recordatorios',
    bazar: 'Catálogo WhatsApp + Comprobantes',
    servicios: 'Pre-calificación + Coordinación de visitas',
  };

  let counterPitch = '';
  let whatsappPitch = '';
  let topObjection = '';
  let objectionReply = '';

  if (metrics.archetype === 'A1_HEMORRAGIA') {
    counterPitch = `Estuve viendo que en ${name} tienen muy buen movimiento en Google Maps, pero en reseñas recientes un par de clientes comentaron que en hora pico cuesta que les confirmen rápido. El problema no es ese cliente: es el que lee eso antes de escribir y elige otro local. ¿Te muestro en 1 minuto en tu propio WhatsApp cómo ordenarlo sin sumar empleados?`;
    whatsappPitch = `Hola, ¿cómo están? Vi la ficha de ${name} en Google Maps (${ratingStr} en ${count} reseñas) y noté un par de comentarios recientes sobre demoras o respuesta en horarios pico.\nArmé un prototipo concreto para su rubro que atiende consultas/audios al instante y pide reseñas automáticas a clientes conformes (con ${gap.reviews_needed} opiniones de 5★ ya saltan a ${gap.target_rating}★).\n¿Te paso un video de 40 segundos para que lo veas funcionando?`;
    topObjection = 'Ya tengo a alguien atendiendo el WhatsApp en el mostrador.';
    objectionReply = 'Justamente no es para reemplazarla, sino para sacarle de encima las horas pico, las preguntas repetidas de precios/horarios y que a nadie le quede un mensaje colgado después de hora.';
  } else if (metrics.archetype === 'A2_BRECHA') {
    counterPitch = `Vi que ${name} tiene buena trayectoria en la zona con ${count} reseñas en Maps, hoy en ${ratingStr}. Hice la cuenta exacta: con solo ${gap.reviews_needed} clientes conformes dejando su opinión automática suben a ${gap.target_rating}★ y pasan arriba de casi toda la competencia del barrio. ¿Te muestro en 1 minuto cómo automatizar eso desde su WhatsApp?`;
    whatsappPitch = `Hola, ¿cómo están? Vi la ficha de ${name} en Maps (${ratingStr} con ${count} reseñas).\nHice el cálculo y con ${gap.reviews_needed} clientes conformes dejando su opinión suben directo a ${gap.target_rating}★ — la mayoría de los que se van contentos no opinan si no les llega el link al momento.\nArmé una demo rápida para ${name} para que lo prueben desde el celu, ¿te la muestro?`;
    topObjection = 'La gente de acá ya nos conoce, no miran tanto Google Maps.';
    objectionReply = 'Los clientes fijos ya te conocen, el tema es el cliente nuevo que busca en el celular "cerca de mí": elige casi siempre entre los 3 primeros arriba de 4.4★.';
  } else if (metrics.archetype === 'B_BLINDAJE') {
    if (count === 0) {
      counterPitch = `Vi que ${name} figura en Google Maps pero todavía sin reseñas. Eso les deja la ficha invisible frente a otros locales de la zona, aunque atiendan mejor. Si después de cada venta sale automático un pedido amable de opinión desde su WhatsApp, en 30 días despegan en las búsquedas del barrio. ¿Te muestro en 1 minuto cómo queda?`;
      whatsappPitch = `Hola, ¿cómo están? Vi que ${name} está cargado en Google Maps pero todavía con 0 reseñas.\nArmé un prototipo simple para su WhatsApp que responde consultas frecuentes y envía el link directo de reseñas después de cada venta para empezar a aparecer primero en la zona.\n¿Te puedo mandar una prueba rápida para que la veas?`;
    } else {
      counterPitch = `Vi que en ${name} tienen ${ratingStr} pero con solo ${count} reseñas. El riesgo de eso es que mañana un cliente de mal humor deja 1★ y les tira el promedio abajo de golpe. Si automatizás el pedido de reseñas después de cada atención, en un mes blindás la ficha y aparecés primero en el barrio. ¿Te muestro cómo en 1 minuto?`;
      whatsappPitch = `Hola, ¿cómo están? Vi que ${name} tiene muy buen puntaje en Maps (${ratingStr}), pero al tener solo ${count} reseñas cualquier mala opinión les puede desplomar el promedio.\nArmé una demo pensada para su rubro que agiliza el WhatsApp y blinda su ficha sumando reseñas de clientes conformes.\n¿Querés que te muestre cómo funciona en 1 minuto?`;
    }
    topObjection = 'Somos chicos todavía, no necesitamos gastar en sistemas.';
    objectionReply = 'Justamente cuando estás creciendo es cuando más rinde: sale menos que perder 2 ventas al mes y te arma una vidriera de 5★ en Google que te trae clientes sin pagar publicidad.';
  } else {
    counterPitch = `Se nota que en ${name} trabajan excelente por las ${count} reseñas y ${ratingStr} que tienen. Lo que suele pasar con tanto movimiento es que el WhatsApp se vuelve un cuello de botella repitiendo precios, horarios o coordinando pedidos a mano. ¿Cuánto tiempo por día se les va en responder siempre lo mismo?`;
    whatsappPitch = `Hola, ¿cómo están? Vi las ${count} reseñas (${ratingStr}) de ${name} en Google Maps — excelente reputación en la zona.\nCon ese volumen, solemos ayudar a negocios del rubro a liberar horas del mostrador respondiendo consultas, audios y comprobantes desde su propio WhatsApp.\nArmé una demo con el perfil de ${name}, ¿te la comparto para que la chusmees?`;
    topObjection = 'Nos arreglamos bien como estamos, no queremos complicarnos.';
    objectionReply = 'No cambia cómo trabajan ustedes ni les saca el control: se conecta al mismo número, responde lo repetitivo en segundos y cualquier caso especial te lo frena y te avisa al instante.';
  }

  // Ajuste sutil por rubro para objeción si es veterinaria/estética o corralón
  if (v === 'corralon') {
    topObjection = 'Acá los clientes mandan listas escritas a mano o piden cosas muy técnicas.';
    objectionReply = 'Justamente lee fotos de listas manuscritas, calcula totales con tu lista real y si algo requiere asesoramiento técnico frena y te lo pasa a vos con todo resumido.';
  } else if (v === 'veterinaria' || v === 'estetica') {
    topObjection = 'Los turnos los prefiero manejar yo para que no se superpongan.';
    objectionReply = 'El sistema respeta tus horarios exactos, evita dobles turnos y manda recordatorios automáticos para bajar los ausentes, pero vos siempre mantenés el control de la agenda.';
  }

  let diag = '';
  if (metrics.churn_warning) {
    diag = `⚠️ Alerta Churn: ${metrics.churn_reason}`;
  } else if (metrics.archetype === 'A1_HEMORRAGIA') {
    diag = `Fit alto (${metrics.fit_score}/40): dolores operativos visibles (${metrics.pain_tags.join(', ') || 'respuesta/demoras'}). ${gap.label}`;
  } else if (metrics.archetype === 'A2_BRECHA') {
    diag = `Oportunidad de brecha rápida: ${gap.label}`;
  } else if (metrics.archetype === 'B_BLINDAJE') {
    diag = `${gap.label}`;
  } else {
    diag = `${gap.label}`;
  }

  return {
    ai_diagnosis: diag,
    counter_pitch: counterPitch,
    whatsapp_pitch: whatsappPitch,
    top_objection: topObjection,
    objection_reply: objectionReply,
    recommended_module: moduleByVertical[v] || 'WhatsApp + Motor de Reseñas',
  };
}

function enrichProspect(row) {
  const unpacked = unpackExpertPitch(row.ai_pitch);
  const metrics = computeExpertScoring(row, row.pain_tags || [], {
    archetype: unpacked.archetype,
    evidence_quote_text: unpacked.evidence_quote_text,
    churn_warning: unpacked.churn_warning,
    churn_reason: unpacked.churn_reason,
  });
  const fallback = buildHeuristicScripts(row, metrics);

  const counterPitch = unpacked.counter_pitch || fallback.counter_pitch;
  const whatsappPitch = unpacked.whatsapp_pitch || fallback.whatsapp_pitch;
  const topObjection = unpacked.top_objection || fallback.top_objection;
  const objectionReply = unpacked.objection_reply || fallback.objection_reply;

  return {
    ...row,
    segment: metrics.segment,
    score: metrics.score,
    pain_tags: metrics.pain_tags,
    ai_diagnosis: row.ai_diagnosis || fallback.ai_diagnosis,
    ai_pitch: counterPitch,
    recommended_module: row.recommended_module || fallback.recommended_module,
    expert: {
      fit_score: metrics.fit_score,
      recency_score: metrics.recency_score,
      capacity_score: metrics.capacity_score,
      churn_penalty: metrics.churn_penalty,
      churn_warning: metrics.churn_warning,
      churn_reason: metrics.churn_reason,
      owner_never_replies: metrics.owner_never_replies,
      archetype: metrics.archetype,
      archetype_label: metrics.archetype_label,
      star_gap: metrics.star_gap,
      evidence_quote: metrics.evidence_quote,
      counter_pitch: counterPitch,
      whatsapp_pitch: whatsappPitch,
      top_objection: topObjection,
      objection_reply: objectionReply,
      ai_upgraded: unpacked.ai_upgraded,
      council: unpacked.council || null,
      customization: unpacked.customization || null,
      linked_tenant_slug: unpacked.linked_tenant_slug || '',
    },
  };
}

// ===========================================================================
// PROVEEDOR 1: SERPER.DEV (sin tarjeta ni Google Cloud Billing)
// ===========================================================================
function translateSerperError(status, rawBody) {
  let msg = '';
  try {
    const parsed = JSON.parse(rawBody);
    msg = String(parsed?.message || parsed?.error || '');
  } catch {
    msg = String(rawBody || '').slice(0, 200);
  }
  if (status === 401 || status === 403) {
    return `Serper.dev rechazó la clave SERPER_API_KEY (${status}). Verificá que copiaste bien la API Key desde serper.dev/api-key y reintentá la implementación en Cloudflare.`;
  }
  if (/credit|quota|limit|balance/i.test(msg)) {
    return `Serper.dev indicó que se agotaron los créditos de la cuenta: ${msg}`;
  }
  return `Serper.dev (${status}): ${msg || 'Error consultando Google Maps'}`;
}

async function runSerperMapsSingle(apiKey, textQuery, verticalKey) {
  const endpoints = ['https://google.serper.dev/maps', 'https://google.serper.dev/places'];
  let rawPlaces = [];

  for (let i = 0; i < endpoints.length; i++) {
    const endpoint = endpoints[i];
    const payload = endpoint.endsWith('/places')
      ? { q: textQuery, gl: 'ar', hl: 'es', num: 10 }
      : { q: textQuery, gl: 'ar', hl: 'es' };

    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
      6500
    );

    const raw = await res.text();
    if (!res.ok) {
      throw new Error(translateSerperError(res.status, raw));
    }

    let parsed = {};
    try { parsed = JSON.parse(raw); } catch {}
    rawPlaces = Array.isArray(parsed.places) ? parsed.places : [];
    if (rawPlaces.length > 0) break;
  }

  return rawPlaces.map((p) => {
    const rawPlaceId = String(p.placeId || p.place_id || '').trim();
    const cid = String(p.cid || '').trim();
    const fid = String(p.fid || '').trim();
    const stableId = rawPlaceId || (cid ? `cid:${cid}` : (fid ? `fid:${fid}` : ''));

    const name = String(p.title || p.name || 'Sin nombre').trim();
    const address = String(p.address || '').trim();
    const phone = String(p.phoneNumber || p.phone || '').trim();
    const website = String(p.website || '').trim();
    const ratingVal = p.rating !== undefined && p.rating !== null && p.rating !== ''
      ? Number(p.rating)
      : null;
    const rating = Number.isFinite(ratingVal) ? ratingVal : null;
    const ratingCount = Number(p.ratingCount ?? p.reviewsCount ?? p.userRatingCount ?? 0) || 0;

    const hoursObj = p.openingHours || p.hours || null;
    const hasHours = Boolean(
      hoursObj && (Array.isArray(hoursObj) ? hoursObj.length > 0 : Object.keys(hoursObj).length > 0)
    );

    const mapsUrl = rawPlaceId
      ? `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(rawPlaceId)}`
      : (cid
          ? `https://maps.google.com/?cid=${encodeURIComponent(cid)}`
          : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${address}`)}`);

    const reviewUrl = rawPlaceId
      ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(rawPlaceId)}`
      : (cid ? `https://maps.google.com/?cid=${encodeURIComponent(cid)}` : '');

    return {
      place_id: stableId,
      name,
      vertical_key: verticalKey,
      address,
      phone,
      website,
      google_maps_url: mapsUrl,
      google_review_url: reviewUrl,
      rating,
      user_rating_count: ratingCount,
      has_hours: hasHours,
      has_phone: Boolean(phone),
      sample_reviews: [],
      _cid: cid,
      _fid: fid,
      _rawPlaceId: rawPlaceId,
    };
  }).filter((p) => p.place_id);
}

async function fetchSerperReviewsForPlace(apiKey, place) {
  const idPayload = place._cid
    ? { cid: place._cid }
    : (place._fid ? { fid: place._fid } : (place._rawPlaceId ? { placeId: place._rawPlaceId } : null));

  if (!idPayload) return [];

  try {
    const res = await fetchWithTimeout(
      'https://google.serper.dev/reviews',
      {
        method: 'POST',
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...idPayload,
          gl: 'ar',
          hl: 'es',
        }),
      },
      5000
    );
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data.reviews) ? data.reviews : [];
    return list.slice(0, 5).map((r) => ({
      rating: Number(r.rating || 0),
      text: String(r.snippet || r.text || '').trim().slice(0, 240),
      when: String(r.date || r.relativeDate || '').trim(),
      author: String(r.user?.name || r.author || '').trim(),
      owner_replied: Boolean(r.response || r.ownerResponse || r.reply),
    })).filter((r) => r.text || r.rating > 0);
  } catch {
    return [];
  }
}

async function searchWithSerperForVertical(apiKey, zoneQuery, verticalKey, maxResults = 6) {
  const terms = VERTICAL_SEARCH_TERMS[verticalKey] || [verticalKey];
  const collected = [];
  const errors = [];
  const seen = new Set();

  for (const term of terms) {
    if (collected.length >= maxResults) break;
    try {
      const batch = await runSerperMapsSingle(apiKey, `${term} en ${zoneQuery}`, verticalKey);
      for (const p of batch) {
        if (!seen.has(p.place_id) && collected.length < maxResults) {
          seen.add(p.place_id);
          collected.push(p);
        }
      }
    } catch (err) {
      errors.push(err.name === 'AbortError' ? 'Timeout consultando Serper.dev (>6.5s).' : (err.message || String(err)));
      if (/SERPER_API_KEY|créditos/i.test(errors[errors.length - 1])) break;
    }
  }

  const candidatesForReviews = collected
    .filter((p) => p.user_rating_count > 0)
    .sort((a, b) => {
      const aPri = (a.rating !== null && a.rating <= 4.4 ? 0 : 1) + (a.user_rating_count <= 5 ? 0 : 0.5);
      const bPri = (b.rating !== null && b.rating <= 4.4 ? 0 : 1) + (b.user_rating_count <= 5 ? 0 : 0.5);
      return aPri - bPri;
    })
    .slice(0, 5);

  for (const place of candidatesForReviews) {
    place.sample_reviews = await fetchSerperReviewsForPlace(apiKey, place);
  }

  return { places: collected, errors };
}

// ===========================================================================
// PROVEEDOR 2 (RESPALDO): GOOGLE PLACES API (NEW)
// ===========================================================================
function translatePlacesError(status, rawBody) {
  let message = '';
  try {
    const parsed = JSON.parse(rawBody);
    message = String(parsed?.error?.message || '');
  } catch {
    message = String(rawBody || '').slice(0, 220);
  }
  if (status === 403 || /billing/i.test(message)) {
    return `Google Places API (${status}): ${message || 'Permiso denegado'}. Sugerencia: usá SERPER_API_KEY (gratis en serper.dev sin tarjeta).`;
  }
  return `Google Places API (${status}): ${message || 'Error desconocido'}`;
}

async function runSingleGooglePlacesQuery(apiKey, textQuery, verticalKey, maxResults) {
  const res = await fetchWithTimeout(
    'https://places.googleapis.com/v1/places:searchText',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': [
          'places.id',
          'places.displayName',
          'places.formattedAddress',
          'places.nationalPhoneNumber',
          'places.websiteUri',
          'places.googleMapsUri',
          'places.rating',
          'places.userRatingCount',
          'places.regularOpeningHours',
          'places.reviews',
        ].join(','),
      },
      body: JSON.stringify({
        textQuery,
        languageCode: 'es',
        regionCode: 'AR',
        maxResultCount: Math.min(Math.max(Number(maxResults) || 4, 1), 10),
      }),
    },
    6500
  );

  const raw = await res.text();
  if (!res.ok) throw new Error(translatePlacesError(res.status, raw));

  let parsed = {};
  try { parsed = JSON.parse(raw); } catch {}
  const places = Array.isArray(parsed.places) ? parsed.places : [];

  return places.map((p) => {
    const placeId = String(p.id || '').trim();
    const reviews = Array.isArray(p.reviews)
      ? p.reviews.slice(0, 5).map((r) => ({
          rating: Number(r.rating || 0),
          text: String(r.text?.text || r.originalText?.text || '').trim().slice(0, 240),
          when: String(r.relativePublishTimeDescription || '').trim(),
          author: String(r.authorAttribution?.displayName || '').trim(),
          owner_replied: false,
        })).filter((r) => r.text || r.rating > 0)
      : [];

    return {
      place_id: placeId,
      name: String(p.displayName?.text || 'Sin nombre').trim(),
      vertical_key: verticalKey,
      address: String(p.formattedAddress || '').trim(),
      phone: String(p.nationalPhoneNumber || '').trim(),
      website: String(p.websiteUri || '').trim(),
      google_maps_url: String(p.googleMapsUri || '').trim(),
      google_review_url: placeId ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}` : '',
      rating: typeof p.rating === 'number' ? p.rating : null,
      user_rating_count: Number(p.userRatingCount || 0),
      has_hours: Boolean(p.regularOpeningHours?.weekdayDescriptions?.length),
      has_phone: Boolean(String(p.nationalPhoneNumber || '').trim()),
      sample_reviews: reviews,
    };
  }).filter((p) => p.place_id);
}

async function searchWithGoogleForVertical(apiKey, zoneQuery, verticalKey, maxResults = 6) {
  const terms = VERTICAL_SEARCH_TERMS[verticalKey] || [verticalKey];
  const collected = [];
  const errors = [];
  const seen = new Set();

  for (const term of terms) {
    if (collected.length >= maxResults) break;
    const needed = Math.min(10, Math.max(3, maxResults - collected.length + 1));
    try {
      const batch = await runSingleGooglePlacesQuery(apiKey, `${term} en ${zoneQuery}`, verticalKey, needed);
      for (const p of batch) {
        if (!seen.has(p.place_id) && collected.length < maxResults) {
          seen.add(p.place_id);
          collected.push(p);
        }
      }
    } catch (err) {
      errors.push(err.name === 'AbortError' ? 'Timeout consultando Google Places (>6.5s).' : (err.message || String(err)));
      if (/Google Places API \(403\)|SERPER_API_KEY/i.test(errors[errors.length - 1])) break;
    }
  }

  return { places: collected, errors };
}

// ===========================================================================
// GEMINI EXPERTO (Diagnóstico consultivo + Guión Mostrador + WA + Objeción #1)
// ===========================================================================
async function analyzeBatchWithGemini(env, places) {
  if (!env.GEMINI_API_KEY || places.length === 0) return {};

  const compactInput = places.slice(0, 6).map((p) => {
    const gap = calculateStarGap(p.rating, p.user_rating_count);
    return {
      place_id: p.place_id,
      name: p.name,
      vertical: p.vertical_key,
      rating: p.rating,
      reviews_count: p.user_rating_count,
      star_gap: gap.short_badge,
      star_gap_detail: gap.label,
      has_hours: p.has_hours,
      has_phone: p.has_phone,
      reviews: (p.sample_reviews || []).slice(0, 4).map((r) => `[${r.rating}★ ${r.when || ''}] ${String(r.text || '').slice(0, 170)}`),
    };
  });

  const prompt = `Sos director comercial B2B consultivo de EskalApp ARM (automatización de WhatsApp, comandas /arm-cocina, lectura de listas/comprobantes, agenda y motor de reseñas de Google).
Analizá estos comercios de Argentina y devolvé SOLO JSON válido:
{"results":[{"place_id":"...","archetype":"A1_HEMORRAGIA|A2_BRECHA|B_BLINDAJE|C_SATURACION","pain_tags":[],"fit_adjustment":0,"churn_warning":false,"churn_reason":"","evidence_quote_text":"","ai_diagnosis":"...","counter_pitch":"...","whatsapp_pitch":"...","top_objection":"...","objection_reply":"...","recommended_module":"..."}]}

Reglas estrictas:
1. PROHIBIDO usar las palabras "chatbot", "bot" o "inteligencia artificial" / "IA" dentro de counter_pitch y whatsapp_pitch. Hablá de resultados concretos: responder al instante, confirmar pedidos/turnos, evitar mensajes perdidos y subir reseñas.
2. Estructura de counter_pitch (guión hablado de 15 seg en el mostrador, tono cercano rioplatense): Elogio real -> Evidencia neutral (sin atacar al dueño) -> Costo invisible -> Micro-prueba de 1 minuto.
3. whatsapp_pitch: exactamente 3 líneas cortas listas para mandar por WhatsApp usando el nombre del local y su brecha exacta de estrellas si aplica.
4. top_objection + objection_reply: la objeción más probable del dueño según su rubro y una respuesta corta, empática y consultiva.
5. pain_tags solo de: ["atencion","reclamos","calidad","demoras","retencion","visitas"]. [] si no hay evidencia en las reseñas.
6. churn_warning: true SOLO si las reseñas muestran fallas repetidas de mala calidad del producto/estafa que un sistema de atención no arregla.
7. evidence_quote_text: copiá textual (máx 150 caracteres) la reseña más útil para llevar en mano; "" si no hay reseñas con texto.
8. fit_adjustment: entero de -6 a +6 según cuán vendible sea hoy.

Comercios:
${JSON.stringify(compactInput)}`;

  const primary = (env.ARM_LLM_MODEL && !env.ARM_LLM_MODEL.includes('/'))
    ? env.ARM_LLM_MODEL.trim()
    : 'gemini-3.5-flash-lite';

  try {
    const bodyPayload = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.25,
        responseMimeType: 'application/json',
      },
    };
    if (/2\.5/.test(primary)) {
      bodyPayload.generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(primary)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': env.GEMINI_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(bodyPayload),
      },
      9500
    );

    if (!res.ok) return {};
    const data = await res.json();
    const rawText = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    if (!rawText) return {};

    const cleanJson = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleanJson);
    const list = Array.isArray(parsed.results) ? parsed.results : [];
    const map = {};
    for (const item of list) {
      if (!item?.place_id) continue;
      const tags = Array.isArray(item.pain_tags)
        ? item.pain_tags.map((t) => String(t).toLowerCase()).filter((t) => VALID_PAIN_TAGS.includes(t))
        : [];
      map[item.place_id] = {
        archetype: ARCHETYPE_LABELS[item.archetype] ? item.archetype : '',
        pain_tags: [...new Set(tags)],
        fit_adjustment: Number.isFinite(Number(item.fit_adjustment)) ? Number(item.fit_adjustment) : 0,
        churn_warning: typeof item.churn_warning === 'boolean' ? item.churn_warning : null,
        churn_reason: String(item.churn_reason || '').trim(),
        evidence_quote_text: String(item.evidence_quote_text || '').trim().slice(0, 180),
        ai_diagnosis: String(item.ai_diagnosis || '').trim(),
        counter_pitch: String(item.counter_pitch || '').trim(),
        whatsapp_pitch: String(item.whatsapp_pitch || '').trim(),
        top_objection: String(item.top_objection || '').trim(),
        objection_reply: String(item.objection_reply || '').trim(),
        recommended_module: String(item.recommended_module || '').trim(),
      };
    }
    return map;
  } catch {
    return {};
  }
}

function buildPersistRow(p, zoneQuery, ai = {}, nowIso = new Date().toISOString()) {
  const aiUpgraded = Boolean(ai && (ai.counter_pitch || ai.whatsapp_pitch));
  const mergedInputTags = [...new Set([...(ai.pain_tags || []), ...(p.pain_tags || [])])];
  const metrics = computeExpertScoring(p, mergedInputTags, {
    archetype: ai.archetype || '',
    evidence_quote_text: ai.evidence_quote_text || '',
    churn_warning: ai.churn_warning,
    churn_reason: ai.churn_reason || '',
    fit_adjustment: ai.fit_adjustment || 0,
  });
  const fallback = buildHeuristicScripts(p, metrics);

  const existingUnpacked = unpackExpertPitch(p.ai_pitch);
  const packedPitch = packExpertPitch({
    counter_pitch: ai.counter_pitch || fallback.counter_pitch,
    whatsapp_pitch: ai.whatsapp_pitch || fallback.whatsapp_pitch,
    top_objection: ai.top_objection || fallback.top_objection,
    objection_reply: ai.objection_reply || fallback.objection_reply,
    archetype: metrics.archetype,
    evidence_quote_text: ai.evidence_quote_text || metrics.evidence_quote?.text || '',
    churn_warning: metrics.churn_warning,
    churn_reason: metrics.churn_reason,
    ai_upgraded: aiUpgraded,
    council: ai.council || existingUnpacked.council || null,
    customization: existingUnpacked.customization || null,
    linked_tenant_slug: existingUnpacked.linked_tenant_slug || '',
  });

  return {
    place_id: p.place_id,
    name: p.name,
    vertical_key: p.vertical_key || 'general',
    zone_label: zoneQuery || p.zone_label || '',
    address: p.address || null,
    phone: p.phone || null,
    website: p.website || null,
    google_maps_url: p.google_maps_url || null,
    google_review_url: p.google_review_url || null,
    rating: p.rating,
    user_rating_count: Number(p.user_rating_count || 0),
    has_hours: Boolean(p.has_hours),
    has_phone: Boolean(p.has_phone),
    segment: metrics.segment,
    score: metrics.score,
    pain_tags: metrics.pain_tags,
    ai_diagnosis: ai.ai_diagnosis || fallback.ai_diagnosis,
    ai_pitch: packedPitch,
    recommended_module: ai.recommended_module || fallback.recommended_module,
    sample_reviews: Array.isArray(p.sample_reviews) ? p.sample_reviews : [],
    scanned_at: p.scanned_at || nowIso,
    updated_at: nowIso,
  };
}


// ===========================================================================
// V20: INGESTA PÚBLICA (OSINT LIVIANO) + CONSEJO DE 6 ESPECIALISTAS
// ===========================================================================
const SKILL_CATALOG = {
  kitchen_kds: 'Comandas /arm-cocina',
  vision_lists: 'Lectura de listas y comprobantes',
  appointments: 'Agenda de turnos y recordatorios',
  reputation_recovery: 'Recuperador + Motor de reseñas',
  sales_closer: 'Cierre comercial y seguimiento',
  faq_onboarding: 'Guía clientes nuevos (FAQ)',
  owner_copilot: 'Copiloto del dueño',
};

function stripHtmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

async function gatherPublicContext(env, row) {
  const serperKey = String(env.SERPER_API_KEY || '').trim();
  const zoneShort = String(row.zone_label || '').split(',')[0].trim();
  const sources = [];
  let websiteSnippet = '';

  // 1. Búsqueda pública dirigida en Serper (web + redes sociales indexadas) — 1 crédito
  if (serperKey) {
    const q = `"${row.name}" ${zoneShort} instagram OR facebook OR precios OR turnos OR menu OR whatsapp`.trim();
    try {
      const res = await fetchWithTimeout(
        'https://google.serper.dev/search',
        {
          method: 'POST',
          headers: {
            'X-API-KEY': serperKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ q, gl: 'ar', hl: 'es', num: 6 }),
        },
        5500
      );
      if (res.ok) {
        const data = await res.json();
        const organic = Array.isArray(data.organic) ? data.organic : [];
        for (const item of organic.slice(0, 5)) {
          const title = String(item.title || '').trim();
          const url = String(item.link || '').trim();
          const snippet = String(item.snippet || '').trim().slice(0, 240);
          if (title || snippet) {
            sources.push({ title: title.slice(0, 90), url, snippet });
          }
        }
      }
    } catch {}
  }

  // 2. Lectura liviana del sitio web propio si existe (evitando muros de login de IG/FB)
  const webUrl = String(row.website || '').trim();
  if (webUrl && /^https?:\/\//i.test(webUrl) && !/instagram\.com|facebook\.com|wa\.me/i.test(webUrl)) {
    try {
      const res = await fetchWithTimeout(
        webUrl,
        {
          method: 'GET',
          headers: { 'User-Agent': 'EskalAppBot/1.0 (+https://eskalapp.com)' },
        },
        3500
      );
      if (res.ok) {
        const ct = String(res.headers.get('content-type') || '');
        if (ct.includes('text/html') || ct.includes('text/plain')) {
          const rawHtml = await res.text();
          websiteSnippet = stripHtmlToText(rawHtml).slice(0, 1400);
          if (websiteSnippet.length > 60 && !sources.some((s) => s.url === webUrl)) {
            sources.unshift({
              title: 'Sitio web oficial',
              url: webUrl,
              snippet: websiteSnippet.slice(0, 220),
            });
          }
        }
      }
    } catch {}
  }

  return { sources: sources.slice(0, 5), websiteSnippet };
}

function buildHeuristicCouncil(row, enriched, publicCtx) {
  const v = row.vertical_key || 'general';
  const ex = enriched.expert || {};
  const gap = ex.star_gap || {};
  const pains = row.pain_tags || [];
  const hasSocial = publicCtx.sources.some((s) => /instagram|facebook/i.test(s.url || s.title || ''));

  let winningModel = 'Agente Comercial + Motor de Reseñas';
  let coreSkill = 'sales_closer';
  if (v === 'gastronomia') {
    winningModel = 'Agente Tomador de Pedidos + Cocina (/arm-cocina)';
    coreSkill = 'kitchen_kds';
  } else if (v === 'corralon') {
    winningModel = 'Agente Presupuestador + Lectura de Listas';
    coreSkill = 'vision_lists';
  } else if (v === 'veterinaria' || v === 'estetica') {
    winningModel = 'Agente Recepcionista + Agenda de Turnos';
    coreSkill = 'appointments';
  }

  const skills = [...new Set([
    coreSkill,
    'reputation_recovery',
    'faq_onboarding',
    pains.includes('reclamos') || pains.includes('atencion') ? 'owner_copilot' : 'sales_closer',
  ])];

  const votes = [
    {
      role: 'psicologia',
      label: 'Psicología del Cliente',
      weight: 4,
      skill_voted: 'reputation_recovery',
      insight: pains.includes('atencion')
        ? 'Priorizar tono cálido y confirmación inmediata para bajar fricción en horas pico.'
        : 'Mantener respuestas humanas, cortas y empáticas sin sonar robótico.',
    },
    {
      role: 'recuperador',
      label: 'Recuperador de Clientes',
      weight: enriched.segment === 'A' ? 5 : 4,
      skill_voted: 'reputation_recovery',
      insight: gap.short_badge
        ? `Activar pedido automático de reseñas a clientes conformes (${gap.short_badge}) y escalar reclamos al dueño.`
        : 'Detectar enojo temprano y frenar fugas antes de que lleguen a Google Maps.',
    },
    {
      role: 'comercial',
      label: 'Experto Comercial',
      weight: 5,
      skill_voted: coreSkill,
      insight: `Enfocar el agente en ${SKILL_CATALOG[coreSkill] || coreSkill} para convertir consultas en ventas sin demoras.`,
    },
    {
      role: 'researcher',
      label: 'Researcher Clientes Nuevos',
      weight: 4,
      skill_voted: 'faq_onboarding',
      insight: 'Pre-cargar horarios, ubicación, medios de pago y preguntas frecuentes de primera visita.',
    },
    {
      role: 'marketing',
      label: 'Marketing Digital y Redes',
      weight: 3,
      skill_voted: 'sales_closer',
      insight: hasSocial
        ? 'Se detectó presencia pública en redes: alinear promos y consultas que llegan desde Instagram/Facebook.'
        : 'Baja huella digital en redes: usar WhatsApp + Google Maps como vidriera principal de captación.',
    },
    {
      role: 'ux_conversacional',
      label: 'Diseño / UX Conversacional',
      weight: 4,
      skill_voted: coreSkill,
      insight: 'Usar menús cortos de 3 opciones, audios espejo y confirmaciones claras de pedido o turno.',
    },
  ];

  const knowledgeItems = [
    {
      title: `Información y ubicación de ${row.name}`,
      price: null,
      description: `Rubro: ${v}. Dirección: ${row.address || row.zone_label || 'Consultar'}. Teléfono público: ${row.phone || 'Consultar'}.`,
      item_type: 'faq',
    },
    {
      title: 'Regla de atención y tiempos de respuesta',
      price: null,
      description: 'Responder al instante con tono cercano, confirmar siempre demoras estimadas y nunca dejar una consulta sin cierre.',
      item_type: 'policy',
    },
    {
      title: 'Protocolo ante reclamos o faltantes',
      price: null,
      description: 'Pedir disculpas sin discutir, solicitar foto o detalle del pedido y escalar de inmediato al dueño para resolución rápida.',
      item_type: 'policy',
    },
    {
      title: 'Motor de reseñas en Google Maps',
      price: null,
      description: `Cuando un cliente confirma que quedó conforme, agradecer y compartir el link de reseñas (${gap.short_badge || 'subir reputación'}).`,
      item_type: 'policy',
    },
  ];

  if (publicCtx.sources.length > 0) {
    knowledgeItems.push({
      title: 'Contexto público detectado en Web / Redes',
      price: null,
      description: publicCtx.sources.slice(0, 2).map((s) => `${s.title}: ${s.snippet}`).join(' | ').slice(0, 320),
      item_type: 'faq',
    });
  }

  return {
    winning_model: winningModel,
    consensus_level: 'Alto',
    consensus_summary: `El consejo prioriza ${winningModel} con recuperación de reseñas y guía para clientes nuevos.`,
    recommended_skills: skills,
    recommended_voice_mode: 'mirror',
    tone_guidelines: 'Tono rioplatense cercano, respuestas breves en máximo 3 líneas, confirmación explícita de pedidos/turnos.',
    votes,
    public_sources: publicCtx.sources,
    knowledge_items: knowledgeItems,
    generated_at: new Date().toISOString(),
    ai_powered: false,
  };
}

async function runCouncilWithGemini(env, row, enriched, publicCtx) {
  if (!env.GEMINI_API_KEY) return null;

  const dossier = {
    name: row.name,
    vertical: row.vertical_key,
    address: row.address,
    phone: row.phone,
    website: row.website,
    rating: row.rating,
    reviews_count: row.user_rating_count,
    star_gap: enriched.expert?.star_gap?.label || '',
    pain_tags: row.pain_tags || [],
    reviews: (row.sample_reviews || []).slice(0, 5).map((r) => `[${r.rating}★ ${r.when || ''}] ${String(r.text || '').slice(0, 170)}`),
    public_web_and_social: publicCtx.sources.map((s) => `${s.title} (${s.url}): ${s.snippet}`),
    website_excerpt: publicCtx.websiteSnippet.slice(0, 900),
  };

  const prompt = `Sos el Orquestador del Consejo de 6 Especialistas de EskalApp ARM.
Evaluá este dossier público real de un comercio en Argentina, hacé votar a los 6 especialistas y devolvé SOLO JSON válido con esta estructura exacta:
{
  "winning_model": "Nombre concreto del modelo de agente ganador",
  "consensus_level": "Alto|Medio|Mixto",
  "consensus_summary": "Resumen ejecutivo de 1-2 líneas del veredicto del consejo",
  "recommended_skills": ["kitchen_kds|vision_lists|appointments|reputation_recovery|sales_closer|faq_onboarding|owner_copilot"],
  "recommended_voice_mode": "mirror|text|always",
  "tone_guidelines": "Reglas concretas de tono y comportamiento en WhatsApp (máx 2 líneas)",
  "votes": [
    {"role":"psicologia","label":"Psicología del Cliente","weight":1,"skill_voted":"...","insight":"1 línea concreta"},
    {"role":"recuperador","label":"Recuperador de Clientes","weight":1,"skill_voted":"...","insight":"1 línea concreta"},
    {"role":"comercial","label":"Experto Comercial","weight":1,"skill_voted":"...","insight":"1 línea concreta"},
    {"role":"researcher","label":"Researcher Clientes Nuevos","weight":1,"skill_voted":"...","insight":"1 línea concreta"},
    {"role":"marketing","label":"Marketing Digital y Redes","weight":1,"skill_voted":"...","insight":"1 línea concreta"},
    {"role":"ux_conversacional","label":"Diseño / UX Conversacional","weight":1,"skill_voted":"...","insight":"1 línea concreta"}
  ],
  "knowledge_items": [
    {"title":"...", "price": null, "description":"...", "item_type":"product|faq|policy"}
  ]
}

Reglas estrictas:
1. weight es un entero del 1 al 5 según urgencia de esa área para este local puntual.
2. skill_voted y recommended_skills SOLO pueden usar claves de esta lista: kitchen_kds, vision_lists, appointments, reputation_recovery, sales_closer, faq_onboarding, owner_copilot.
3. knowledge_items: generá entre 4 y 6 ítems reales y listos para cargar en la memoria del agente (servicios/productos detectados en web/redes/reseñas, horarios/ubicación, FAQ para clientes nuevos y regla anti-queja específica basada en sus reseñas reales). No inventes precios que no figuren en el dossier (dejá price: null si no aparece).
4. Todo en español rioplatense claro, concreto y accionable.

Dossier:
${JSON.stringify(dossier)}`;

  const primary = (env.ARM_LLM_MODEL && !env.ARM_LLM_MODEL.includes('/'))
    ? env.ARM_LLM_MODEL.trim()
    : 'gemini-3.5-flash-lite';

  try {
    const bodyPayload = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.25,
        responseMimeType: 'application/json',
      },
    };
    if (/2\.5/.test(primary)) {
      bodyPayload.generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(primary)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': env.GEMINI_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(bodyPayload),
      },
      11000
    );
    if (!res.ok) return null;

    const data = await res.json();
    const rawText = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    if (!rawText) return null;

    const cleanJson = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleanJson);
    if (!parsed || !parsed.winning_model) return null;

    const validSkills = Object.keys(SKILL_CATALOG);
    const recSkills = Array.isArray(parsed.recommended_skills)
      ? [...new Set(parsed.recommended_skills.filter((s) => validSkills.includes(s)))]
      : [];

    const votes = Array.isArray(parsed.votes)
      ? parsed.votes.slice(0, 6).map((v) => ({
          role: String(v.role || '').trim(),
          label: String(v.label || v.role || 'Especialista').trim(),
          weight: Math.max(1, Math.min(5, Math.round(Number(v.weight) || 3))),
          skill_voted: validSkills.includes(v.skill_voted) ? v.skill_voted : (recSkills[0] || 'sales_closer'),
          insight: String(v.insight || '').trim().slice(0, 200),
        }))
      : [];

    const knowledgeItems = Array.isArray(parsed.knowledge_items)
      ? parsed.knowledge_items.slice(0, 7).map((it) => ({
          title: String(it.title || '').trim().slice(0, 120),
          price: Number.isFinite(Number(it.price)) && Number(it.price) > 0 ? Number(it.price) : null,
          description: String(it.description || '').trim().slice(0, 320),
          item_type: ['product', 'faq', 'policy'].includes(it.item_type) ? it.item_type : 'faq',
        })).filter((it) => it.title)
      : [];

    return {
      winning_model: String(parsed.winning_model || '').trim().slice(0, 120),
      consensus_level: ['Alto', 'Medio', 'Mixto'].includes(parsed.consensus_level) ? parsed.consensus_level : 'Alto',
      consensus_summary: String(parsed.consensus_summary || '').trim().slice(0, 280),
      recommended_skills: recSkills.length ? recSkills : ['reputation_recovery', 'faq_onboarding'],
      recommended_voice_mode: ['mirror', 'text', 'always'].includes(parsed.recommended_voice_mode) ? parsed.recommended_voice_mode : 'mirror',
      tone_guidelines: String(parsed.tone_guidelines || '').trim().slice(0, 240),
      votes,
      public_sources: publicCtx.sources,
      knowledge_items: knowledgeItems,
      generated_at: new Date().toISOString(),
      ai_powered: true,
    };
  } catch {
    return null;
  }
}

function buildStats(prospects) {
  const pains = { atencion: 0, reclamos: 0, calidad: 0, demoras: 0, retencion: 0, visitas: 0 };
  const segments = { A: 0, B: 0, C: 0 };
  let toVisit = 0;
  let churnFlagged = 0;
  let pendingAiUpgrade = 0;

  for (const p of prospects || []) {
    if (segments[p.segment] !== undefined) segments[p.segment]++;
    if (p.visit_status === 'to_visit') toVisit++;
    if (p.expert?.churn_warning) churnFlagged++;
    if (!p.expert?.ai_upgraded) pendingAiUpgrade++;
    for (const tag of p.pain_tags || []) {
      if (pains[tag] !== undefined) pains[tag]++;
    }
  }
  return {
    total: (prospects || []).length,
    to_visit: toVisit,
    churn_flagged: churnFlagged,
    pending_ai_upgrade: pendingAiUpgrade,
    segments,
    pains,
  };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = checkAdminAuth(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const url = new URL(request.url);
    const zone = (url.searchParams.get('zone') || '').trim();
    const segment = (url.searchParams.get('segment') || '').trim();
    const status = (url.searchParams.get('status') || '').trim();

    let path = 'arm_prospects?select=*&order=score.desc,scanned_at.desc&limit=150';
    if (zone) path += `&zone_label=ilike.*${encodeURIComponent(zone)}*`;
    if (['A', 'B', 'C'].includes(segment)) path += `&segment=eq.${segment}`;
    if (VALID_VISIT_STATUSES.includes(status)) path += `&visit_status=eq.${status}`;

    const rawRows = (await sbReq(env, 'GET', path)) || [];
    const prospects = rawRows
      .map(enrichProspect)
      .sort((a, b) => (b.score || 0) - (a.score || 0));

    const stats = buildStats(prospects);
    const active = getActiveProvider(env);

    return json({
      ok: true,
      version: 'v34',
      provider: active.provider,
      hasSearchKey: active.provider !== 'none',
      hasPlacesKey: active.provider !== 'none',
      prospects,
      stats,
    });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error cargando prospectos' }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = checkAdminAuth(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const body = await request.json();
    const { action } = body || {};
    if (!action) return json({ ok: false, error: 'Falta action' }, 400);

    // 1. Escanear zona con Serper.dev (o Google Places) + Gemini Experto
    if (action === 'scan_zone') {
      const { provider, apiKey } = getActiveProvider(env);
      if (provider === 'none') {
        return json(
          {
            ok: false,
            error: 'Falta configurar SERPER_API_KEY en Cloudflare Pages (registrate gratis sin tarjeta en serper.dev).',
          },
          400
        );
      }

      const zoneQuery = String(body.zoneQuery || '').trim();
      if (!zoneQuery) {
        return json({ ok: false, error: 'Ingresá una zona o barrio para escanear (ej: Burzaco, Buenos Aires).' }, 400);
      }

      const requestedVerticals = Array.isArray(body.verticals) && body.verticals.length > 0
        ? body.verticals.filter((v) => VERTICAL_SEARCH_TERMS[v]).slice(0, 3)
        : ['gastronomia'];

      const maxPerVertical = Math.min(Math.max(Number(body.maxPerVertical) || 4, 2), 8);

      const uniqueMap = new Map();
      const allErrors = [];

      for (const v of requestedVerticals) {
        const resObj = provider === 'serper'
          ? await searchWithSerperForVertical(apiKey, zoneQuery, v, maxPerVertical)
          : await searchWithGoogleForVertical(apiKey, zoneQuery, v, maxPerVertical);

        for (const p of resObj.places || []) {
          if (!uniqueMap.has(p.place_id)) uniqueMap.set(p.place_id, p);
        }
        for (const e of resObj.errors || []) {
          if (e && !allErrors.includes(e)) allErrors.push(e);
        }
        if (allErrors.some((e) => /SERPER_API_KEY|créditos|Google Places API \(403\)/i.test(e))) {
          break;
        }
      }

      const uniquePlaces = Array.from(uniqueMap.values());
      if (uniquePlaces.length === 0) {
        if (allErrors.length > 0) return json({ ok: false, error: allErrors[0] }, 400);
        return json({
          ok: true,
          provider,
          scannedCount: 0,
          prospects: [],
          stats: buildStats([]),
          note: `Sin resultados para "${zoneQuery}". Probá acortar la zona (ej: "Burzaco, Buenos Aires").`,
        });
      }

      const aiMap = await analyzeBatchWithGemini(env, uniquePlaces);
      const nowIso = new Date().toISOString();
      const rowsToUpsert = uniquePlaces.map((p) => buildPersistRow(p, zoneQuery, aiMap[p.place_id] || {}, nowIso));

      const saved = await sbReq(
        env,
        'POST',
        'arm_prospects?on_conflict=place_id',
        rowsToUpsert,
        { Prefer: 'resolution=merge-duplicates,return=representation' }
      );

      const enriched = (saved || []).map(enrichProspect).sort((a, b) => (b.score || 0) - (a.score || 0));
      return json({
        ok: true,
        provider,
        scannedCount: enriched.length,
        aiAnalyzed: Object.keys(aiMap).length,
        prospects: enriched,
        stats: buildStats(enriched),
        warning: allErrors.length > 0 ? allErrors[0] : null,
      });
    }

    // 2. Re-analizar 1 prospecto guardado con Gemini Experto (0 créditos de Serper)
    if (action === 'reanalyze_prospect') {
      const id = String(body.id || '').trim();
      if (!id) return json({ ok: false, error: 'Falta id del prospecto.' }, 400);

      const rows = (await sbReq(env, 'GET', `arm_prospects?id=eq.${encodeURIComponent(id)}&limit=1`)) || [];
      const row = rows[0];
      if (!row) return json({ ok: false, error: 'Prospecto no encontrado.' }, 404);

      const aiMap = await analyzeBatchWithGemini(env, [row]);
      const ai = aiMap[row.place_id] || {};
      const nowIso = new Date().toISOString();
      const rebuilt = buildPersistRow(row, row.zone_label, ai, nowIso);

      const updated = await sbReq(
        env,
        'PATCH',
        `arm_prospects?id=eq.${encodeURIComponent(id)}`,
        {
          segment: rebuilt.segment,
          score: rebuilt.score,
          pain_tags: rebuilt.pain_tags,
          ai_diagnosis: rebuilt.ai_diagnosis,
          ai_pitch: rebuilt.ai_pitch,
          recommended_module: rebuilt.recommended_module,
          updated_at: nowIso,
        }
      );

      return json({
        ok: true,
        aiAnalyzed: Object.keys(aiMap).length,
        prospect: updated?.[0] ? enrichProspect(updated[0]) : enrichProspect(row),
      });
    }

    // 3. Enriquecer lote de guardados (hasta 6 pendientes de guión IA v19, 0 créditos de Serper)
    if (action === 'reanalyze_batch') {
      const rows = (await sbReq(env, 'GET', 'arm_prospects?select=*&visit_status=eq.to_visit&order=score.desc&limit=40')) || [];
      const targets = rows
        .filter((r) => !unpackExpertPitch(r.ai_pitch).ai_upgraded)
        .slice(0, 6);

      if (targets.length === 0) {
        return json({ ok: true, upgradedCount: 0, note: 'Todos los prospectos por visitar ya tienen guión experto v19.' });
      }

      const aiMap = await analyzeBatchWithGemini(env, targets);
      const nowIso = new Date().toISOString();
      let upgradedCount = 0;

      for (const row of targets) {
        const ai = aiMap[row.place_id] || {};
        const rebuilt = buildPersistRow(row, row.zone_label, ai, nowIso);
        await sbReq(
          env,
          'PATCH',
          `arm_prospects?id=eq.${encodeURIComponent(row.id)}`,
          {
            segment: rebuilt.segment,
            score: rebuilt.score,
            pain_tags: rebuilt.pain_tags,
            ai_diagnosis: rebuilt.ai_diagnosis,
            ai_pitch: rebuilt.ai_pitch,
            recommended_module: rebuilt.recommended_module,
            updated_at: nowIso,
          }
        );
        upgradedCount++;
      }

      return json({
        ok: true,
        upgradedCount,
        aiAnalyzed: Object.keys(aiMap).length,
        note: `Se actualizaron ${upgradedCount} prospectos con análisis experto (0 créditos de Serper).`,
      });
    }


    // 3b. Ejecutar Consejo de 6 Especialistas + Ingesta Pública (bajo demanda por tarjeta)
    if (action === 'run_council') {
      const id = String(body.id || '').trim();
      if (!id) return json({ ok: false, error: 'Falta id del prospecto.' }, 400);

      const rows = (await sbReq(env, 'GET', `arm_prospects?id=eq.${encodeURIComponent(id)}&limit=1`)) || [];
      const row = rows[0];
      if (!row) return json({ ok: false, error: 'Prospecto no encontrado.' }, 404);

      const enriched = enrichProspect(row);
      const publicCtx = await gatherPublicContext(env, row);
      const aiCouncil = await runCouncilWithGemini(env, row, enriched, publicCtx);
      const council = aiCouncil || buildHeuristicCouncil(row, enriched, publicCtx);

      const unpacked = unpackExpertPitch(row.ai_pitch);
      const packed = packExpertPitch({
        counter_pitch: unpacked.counter_pitch || enriched.expert?.counter_pitch || '',
        whatsapp_pitch: unpacked.whatsapp_pitch || enriched.expert?.whatsapp_pitch || '',
        top_objection: unpacked.top_objection || enriched.expert?.top_objection || '',
        objection_reply: unpacked.objection_reply || enriched.expert?.objection_reply || '',
        archetype: unpacked.archetype || enriched.expert?.archetype || '',
        evidence_quote_text: unpacked.evidence_quote_text || enriched.expert?.evidence_quote?.text || '',
        churn_warning: unpacked.churn_warning,
        churn_reason: unpacked.churn_reason || '',
        ai_upgraded: unpacked.ai_upgraded,
        council,
        customization: unpacked.customization || null,
        linked_tenant_slug: unpacked.linked_tenant_slug || '',
      });

      const nowIso = new Date().toISOString();
      const updated = await sbReq(
        env,
        'PATCH',
        `arm_prospects?id=eq.${encodeURIComponent(id)}`,
        {
          ai_pitch: packed,
          recommended_module: council.winning_model || row.recommended_module,
          updated_at: nowIso,
        }
      );

      return json({
        ok: true,
        council,
        prospect: updated?.[0] ? enrichProspect(updated[0]) : enrichProspect({ ...row, ai_pitch: packed }),
      });
    }


    // 3c. Ficha de Personalización en Visita (v30): guarda operatoria relevada con el dueño y la aplica al tenant demo si existe
    if (action === 'save_customization') {
      const id = String(body.id || '').trim();
      if (!id) return json({ ok: false, error: 'Falta id del prospecto.' }, 400);

      const rows = (await sbReq(env, 'GET', `arm_prospects?id=eq.${encodeURIComponent(id)}&limit=1`)) || [];
      const row = rows[0];
      if (!row) return json({ ok: false, error: 'Prospecto no encontrado.' }, 404);

      const rawCust = body.customization && typeof body.customization === 'object' ? body.customization : {};
      const resources = Array.isArray(rawCust.resources)
        ? rawCust.resources.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 10)
        : String(rawCust.resources_text || '')
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
            .slice(0, 10);

      const customization = {
        service_mode: ['in_shop', 'on_site', 'hybrid'].includes(rawCust.service_mode) ? rawCust.service_mode : 'in_shop',
        queue_mode: rawCust.queue_mode === true || rawCust.queue_mode === 'true',
        avg_service_min: Math.min(120, Math.max(10, Number(rawCust.avg_service_min) || 25)),
        visit_fee_policy: ['catalog_defined', 'fixed_fee', 'deductible', 'free_quote', 'deposit_required'].includes(rawCust.visit_fee_policy)
          ? rawCust.visit_fee_policy
          : 'catalog_defined',
        resources,
        business_hours_summary: String(rawCust.business_hours_summary || '').trim().slice(0, 160),
        deposit_payment_url: String(rawCust.deposit_payment_url || '').trim().slice(0, 300),
        deposit_amount: String(rawCust.deposit_amount || '').trim().slice(0, 60),
        google_review_url: String(rawCust.google_review_url || row.google_review_url || '').trim().slice(0, 300),
        calendar_webhook_url: String(rawCust.calendar_webhook_url || '').trim().slice(0, 300),
        whatsapp_flow_id: String(rawCust.whatsapp_flow_id || '').trim().slice(0, 80),
        whatsapp_flow_cta: String(rawCust.whatsapp_flow_cta || '').trim().slice(0, 20),
        whatsapp_flow_mode: rawCust.whatsapp_flow_mode === 'draft' ? 'draft' : 'published',
        whatsapp_flow_screen: String(rawCust.whatsapp_flow_screen || '').trim().slice(0, 60),
        ig_account_id: String(rawCust.ig_account_id || '').trim().slice(0, 80),
        fb_page_id: String(rawCust.fb_page_id || '').trim().slice(0, 80),
        voice_mode: ['mirror', 'always', 'off'].includes(rawCust.voice_mode) ? rawCust.voice_mode : 'mirror',
        custom_instructions: String(rawCust.custom_instructions || '').trim().slice(0, 600),
        updated_at: new Date().toISOString(),
      };

      const unpacked = unpackExpertPitch(row.ai_pitch);
      const enriched = enrichProspect(row);
      let linkedSlug = String(body.tenantSlug || unpacked.linked_tenant_slug || '').trim();
      let appliedToTenant = null;

      // Si se solicita aplicar en vivo al tenant demo (o buscarlo por slug/nombre)
      if (body.applyToTenant) {
        let tenantRow = null;
        if (linkedSlug) {
          const found = (await sbReq(env, 'GET', `arm_tenants?select=*&slug=eq.${encodeURIComponent(linkedSlug)}&limit=1`)) || [];
          tenantRow = found[0] || null;
        }
        if (!tenantRow && row.name) {
          const foundByName = (await sbReq(env, 'GET', `arm_tenants?select=*&name=ilike.${encodeURIComponent(row.name)}&order=updated_at.desc&limit=1`)) || [];
          tenantRow = foundByName[0] || null;
        }

        if (tenantRow) {
          linkedSlug = tenantRow.slug;
          const prevCfg = tenantRow.agent_config && typeof tenantRow.agent_config === 'object' ? tenantRow.agent_config : {};
          const nextCfg = {
            ...prevCfg,
            service_mode: customization.service_mode,
            queue_mode: Boolean(customization.queue_mode),
            virtual_queue: {
              ...(prevCfg.virtual_queue || {}),
              avg_service_min: customization.avg_service_min || 25,
            },
            visit_fee_policy: customization.visit_fee_policy,
            resources: customization.resources,
            deposit_payment_url: customization.deposit_payment_url || prevCfg.deposit_payment_url || '',
            deposit_amount: customization.deposit_amount || prevCfg.deposit_amount || '',
            calendar_webhook_url: customization.calendar_webhook_url || prevCfg.calendar_webhook_url || '',
            whatsapp_flow: customization.whatsapp_flow_id
              ? {
                  ...(prevCfg.whatsapp_flow || {}),
                  flow_id: customization.whatsapp_flow_id,
                  flow_cta: customization.whatsapp_flow_cta || 'Completar datos',
                  mode: customization.whatsapp_flow_mode || 'draft',
                  screen: customization.whatsapp_flow_screen || prevCfg.whatsapp_flow?.screen || 'VET_INTAKE',
                }
              : (prevCfg.whatsapp_flow || null),
            social_channels: {
              ...(prevCfg.social_channels || {}),
              ...(customization.ig_account_id ? { ig_account_id: customization.ig_account_id } : {}),
              ...(customization.fb_page_id ? { fb_page_id: customization.fb_page_id } : {}),
            },
            custom_instructions: customization.custom_instructions || prevCfg.custom_instructions || '',
            business_hours: {
              ...(prevCfg.business_hours || {}),
              ...(customization.business_hours_summary ? { summary: customization.business_hours_summary } : {}),
            },
            modules_enabled: {
              ...(prevCfg.modules_enabled || {}),
              voice_replies: customization.voice_mode,
              virtual_queue: Boolean(customization.queue_mode),
            },
            review_config: {
              ...(prevCfg.review_config || {}),
              ...(customization.google_review_url ? { google_review_url: customization.google_review_url } : {}),
            },
          };

          await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenantRow.id)}`, {
            agent_config: nextCfg,
            updated_at: new Date().toISOString(),
          });
          appliedToTenant = tenantRow.slug;
        }
      }

      const packed = packExpertPitch({
        counter_pitch: unpacked.counter_pitch || enriched.expert?.counter_pitch || '',
        whatsapp_pitch: unpacked.whatsapp_pitch || enriched.expert?.whatsapp_pitch || '',
        top_objection: unpacked.top_objection || enriched.expert?.top_objection || '',
        objection_reply: unpacked.objection_reply || enriched.expert?.objection_reply || '',
        archetype: unpacked.archetype || enriched.expert?.archetype || '',
        evidence_quote_text: unpacked.evidence_quote_text || enriched.expert?.evidence_quote?.text || '',
        churn_warning: unpacked.churn_warning,
        churn_reason: unpacked.churn_reason || '',
        ai_upgraded: unpacked.ai_upgraded,
        council: unpacked.council || null,
        customization,
        linked_tenant_slug: linkedSlug,
      });

      const nowIso = new Date().toISOString();
      const updated = await sbReq(
        env,
        'PATCH',
        `arm_prospects?id=eq.${encodeURIComponent(id)}`,
        {
          ai_pitch: packed,
          google_review_url: customization.google_review_url || row.google_review_url,
          updated_at: nowIso,
        }
      );

      return json({
        ok: true,
        appliedToTenant,
        customization,
        prospect: updated?.[0] ? enrichProspect(updated[0]) : enrichProspect({ ...row, ai_pitch: packed }),
      });
    }

    // 4. Actualizar estado de visita o notas
    if (action === 'update_prospect') {
      const id = String(body.id || '').trim();
      if (!id) return json({ ok: false, error: 'Falta id del prospecto.' }, 400);

      const patch = { updated_at: new Date().toISOString() };
      if (body.visit_status !== undefined) {
        if (!VALID_VISIT_STATUSES.includes(body.visit_status)) {
          return json({ ok: false, error: 'visit_status inválido.' }, 400);
        }
        patch.visit_status = body.visit_status;
      }
      if (body.notes !== undefined) {
        patch.notes = String(body.notes || '').trim();
      }

      const updated = await sbReq(env, 'PATCH', `arm_prospects?id=eq.${encodeURIComponent(id)}`, patch);
      return json({ ok: true, prospect: updated?.[0] ? enrichProspect(updated[0]) : null });
    }

    // 5. Eliminar prospecto
    if (action === 'delete_prospect') {
      const id = String(body.id || '').trim();
      if (!id) return json({ ok: false, error: 'Falta id del prospecto.' }, 400);
      await sbReq(env, 'DELETE', `arm_prospects?id=eq.${encodeURIComponent(id)}`);
      return json({ ok: true });
    }

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error en prospector API' }, 500);
  }
}
