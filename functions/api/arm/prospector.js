// API del Módulo Prospector (/arm-prospector) — Exclusivo Admin (ARM_PANEL_KEY)
// v17c: Cero concurrencia excesiva (1 conexión saliente a la vez para evitar HTTP 502 en Cloudflare Workers),
// timeouts estrictos en cada fetch, análisis rápido con Gemini y respaldo heurístico de dolores sobre reseñas.

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key',
};

const VERTICAL_SEARCH_TERMS = {
  gastronomia: ['rotisería', 'pizzería empanadas'],
  corralon: ['corralón de materiales', 'ferretería'],
  veterinaria: ['veterinaria', 'peluquería canina'],
  bazar: ['bazar hogar', 'regalería'],
  estetica: ['centro de estética', 'consultorio odontológico'],
  servicios: ['servicio técnico electrodomésticos', 'reparación aire acondicionado'],
};

const VALID_PAIN_TAGS = ['atencion', 'reclamos', 'calidad', 'demoras', 'retencion', 'visitas'];
const VALID_VISIT_STATUSES = ['to_visit', 'visited', 'demo_sent', 'closed', 'discarded'];

const PAIN_KEYWORDS = {
  atencion: /mal(a)? atenci[oó]n|mal trato|maleducad|p[eé]sim(a|o) atenci[oó]n|no contestan|no responden|no atienden|soberbi|desagradable|desatend|ignor/i,
  reclamos: /reclam|estaf|robaron|falt(a|aron|ante)|equivoc|error en el pedido|cobr(aron|o) de m[aá]s|devoluci[oó]n|queja|no se hicieron cargo/i,
  calidad: /mala calidad|horrible|feo|crudo|fr[ií]o|quemad|vencid|rot(o|a)|fallad|mal estado|incomible|baja calidad|p[eé]sim(a|o)/i,
  demoras: /demor|tard(an|aron|ó|o)|espera|hora(s)? de espera|lento|lenta|nunca lleg[oó]|atras(o|ado)/i,
  retencion: /no vuelvo|no volver[ií]a|no recomend|no compr(en|o)|nunca m[aá]s|perdieron un cliente|no vayan|eviten/i,
  visitas: /turno|desorganiz|desorden|fila|cola|sin aviso|cancel(aron|ó)|me hicieron ir|local cerrado|horario/i,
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

function translatePlacesError(status, rawBody) {
  let message = '';
  try {
    const parsed = JSON.parse(rawBody);
    message = String(parsed?.error?.message || '');
  } catch {
    message = String(rawBody || '').slice(0, 220);
  }

  const lower = message.toLowerCase();
  if (lower.includes('has not been used') || lower.includes('is disabled') || lower.includes('places-backend')) {
    return `Google Cloud rechazó la consulta (${status}): habilitá "Places API (New)" en Biblioteca de APIs (la "Places API" vieja no sirve). Detalle: ${message}`;
  }
  if (lower.includes('billing')) {
    return `Google Cloud requiere facturación activa en el proyecto para usar Places API (New). Detalle: ${message}`;
  }
  if (lower.includes('referer') || lower.includes('referrer') || lower.includes('blocked')) {
    return `La API key tiene restricción de sitios web (HTTP referrer) o de API que bloquea a Cloudflare. En Google Cloud dejá "Restricciones de aplicación" en "Ninguna" y solo restringí la API a "Places API (New)". Detalle: ${message}`;
  }
  if (lower.includes('api key not valid') || (status === 400 && lower.includes('key'))) {
    return `La GOOGLE_PLACES_API_KEY guardada en Cloudflare es inválida o tiene espacios extra. Detalle: ${message}`;
  }
  return `Google Places API (${status}): ${message || 'Error desconocido'}`;
}

async function runSinglePlacesQuery(apiKey, textQuery, verticalKey, maxResults) {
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
  if (!res.ok) {
    throw new Error(translatePlacesError(res.status, raw));
  }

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

async function searchPlacesForVertical(apiKey, zoneQuery, verticalKey, maxResults = 6) {
  const terms = VERTICAL_SEARCH_TERMS[verticalKey] || [verticalKey];
  const collected = [];
  const errors = [];
  const seen = new Set();

  // Ejecución secuencial: nunca dispara más de 1 conexión simultánea en Cloudflare Workers
  for (const term of terms) {
    if (collected.length >= maxResults) break;
    const needed = Math.min(10, Math.max(3, maxResults - collected.length + 1));
    try {
      const batch = await runSinglePlacesQuery(apiKey, `${term} en ${zoneQuery}`, verticalKey, needed);
      for (const p of batch) {
        if (!seen.has(p.place_id) && collected.length < maxResults) {
          seen.add(p.place_id);
          collected.push(p);
        }
      }
    } catch (err) {
      errors.push(err.name === 'AbortError' ? 'Timeout consultando Google Places (>6.5s).' : (err.message || String(err)));
      // Si es error de clave/permiso/billing, cortar enseguida sin reintentar más términos
      if (/Google Cloud|API key|facturación|habilitá/i.test(errors[errors.length - 1])) {
        break;
      }
    }
  }

  return { places: collected, errors };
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

function computeHeuristicBaseline(p) {
  const count = Number(p.user_rating_count || 0);
  const rating = p.rating !== null ? Number(p.rating) : 0;
  const lowReviews = (p.sample_reviews || []).filter((r) => r.rating > 0 && r.rating <= 3);
  const painTags = detectPainTagsFromReviews(p.sample_reviews || []);

  let segment = 'C';
  let score = 48;

  if (count <= 5) {
    segment = 'B';
    score = (p.has_hours || p.has_phone) ? 65 : 54;
    if (rating > 0 && rating <= 3.7) score = 76;
  } else if ((count >= 15 && rating > 0 && rating <= 4.35) || lowReviews.length >= 2 || painTags.length >= 2) {
    segment = 'A';
    score = 78 + Math.min(18, lowReviews.length * 5 + painTags.length * 3);
  } else if (lowReviews.length === 1 || painTags.length === 1) {
    segment = 'A';
    score = 73;
  } else {
    segment = 'C';
    score = count >= 40 ? 58 : 50;
  }

  const moduleByVertical = {
    gastronomia: 'WhatsApp + Comandas (/arm-cocina)',
    corralon: 'Presupuestos + Visión listas',
    veterinaria: 'Agenda turnos + Recordatorios',
    estetica: 'Agenda turnos + Recordatorios',
    bazar: 'Catálogo WhatsApp + Comprobantes',
    servicios: 'Pre-calificación + Visitas',
  };

  let diag = '';
  if (segment === 'B') {
    diag = count === 0
      ? 'Sin reseñas todavía pero activo en Maps: perfil virgen para arrancar con WhatsApp y motor de reseñas.'
      : (rating > 0 && rating <= 3.7
          ? `Solo ${count} reseñas y promedio ${rating.toFixed(1)}★: con pocas reseñas positivas automáticas revierte su imagen rápido.`
          : `Negocio nuevo o con pocas reseñas (${count}, ${rating ? rating.toFixed(1) + '★' : 'sin puntaje'}): atiende bien pero desaprovecha el pedido automático de reseñas.`);
  } else if (segment === 'A') {
    const dolores = painTags.length ? `Dolores detectados en reseñas: ${painTags.join(', ')}.` : `Desequilibrio de puntaje (${rating ? rating.toFixed(1) + '★' : 's/d'} en ${count} reseñas).`;
    diag = `${dolores} Alta oportunidad de cierre por urgencia operativa.`;
  } else {
    diag = `Reputación sólida (${rating ? rating.toFixed(1) + '★' : 's/d'} en ${count} reseñas): conviene entrar por ahorro de tiempo y automatización operativa.`;
  }

  return {
    segment,
    score: Math.max(10, Math.min(99, Math.round(score))),
    pain_tags: painTags,
    ai_diagnosis: diag,
    ai_pitch: segment === 'B'
      ? `Vi que ${p.name} tiene pocas reseñas en Google Maps; armé un prototipo de WhatsApp que atiende consultas y pide reseñas automáticas para subir rápido.`
      : `Vi la ficha de ${p.name} en Google Maps y armé una demo adaptada a su rubro para responder consultas/audios y ordenar pedidos sin perder clientes.`,
    recommended_module: moduleByVertical[p.vertical_key] || 'Inbox WhatsApp + Reseñas Google',
  };
}

async function analyzeBatchWithGemini(env, places) {
  if (!env.GEMINI_API_KEY || places.length === 0) return {};

  const compactInput = places.slice(0, 8).map((p) => ({
    place_id: p.place_id,
    name: p.name,
    vertical: p.vertical_key,
    rating: p.rating,
    reviews_count: p.user_rating_count,
    has_hours: p.has_hours,
    has_phone: p.has_phone,
    reviews: (p.sample_reviews || []).slice(0, 4).map((r) => `[${r.rating}★] ${String(r.text || '').slice(0, 170)}`),
  }));

  const prompt = `Sos analista comercial B2B para EskalApp ARM (agentes WhatsApp IA, comandas /arm-cocina, lectura de comprobantes/listas y reseñas Google).
Analizá estos comercios y devolvé SOLO JSON válido:
{"results":[{"place_id":"...","segment":"A|B|C","score":0,"pain_tags":[],"ai_diagnosis":"...","ai_pitch":"...","recommended_module":"..."}]}
Reglas:
- pain_tags solo de: ["atencion","reclamos","calidad","demoras","retencion","visitas"]. [] si no hay evidencia.
- segment: "A" dolor comprobado (quejas o <=4.3 con >=15 reseñas), "B" 0 a 5 reseñas, "C" estable (4.4-5.0 con volumen).
- ai_diagnosis: máximo 2 líneas concretas en español rioplatense basadas en las reseñas reales.
- ai_pitch: 1 frase directa para decirle al dueño en el mostrador.
Comercios:
${JSON.stringify(compactInput)}`;

  const primary = (env.ARM_LLM_MODEL && !env.ARM_LLM_MODEL.includes('/'))
    ? env.ARM_LLM_MODEL.trim()
    : 'gemini-3.5-flash-lite';

  try {
    const bodyPayload = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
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
      7000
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
        segment: ['A', 'B', 'C'].includes(item.segment) ? item.segment : null,
        score: Number.isFinite(Number(item.score)) ? Math.max(1, Math.min(100, Math.round(Number(item.score)))) : null,
        pain_tags: [...new Set(tags)],
        ai_diagnosis: String(item.ai_diagnosis || '').trim(),
        ai_pitch: String(item.ai_pitch || '').trim(),
        recommended_module: String(item.recommended_module || '').trim(),
      };
    }
    return map;
  } catch {
    // Si Gemini tarda >7s o está saturado, el respaldo heurístico ya cubre todo sin colgar Cloudflare
    return {};
  }
}

function buildStats(prospects) {
  const pains = { atencion: 0, reclamos: 0, calidad: 0, demoras: 0, retencion: 0, visitas: 0 };
  const segments = { A: 0, B: 0, C: 0 };
  let toVisit = 0;

  for (const p of prospects || []) {
    if (segments[p.segment] !== undefined) segments[p.segment]++;
    if (p.visit_status === 'to_visit') toVisit++;
    for (const tag of p.pain_tags || []) {
      if (pains[tag] !== undefined) pains[tag]++;
    }
  }
  return { total: (prospects || []).length, to_visit: toVisit, segments, pains };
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

    const prospects = (await sbReq(env, 'GET', path)) || [];
    const stats = buildStats(prospects);

    return json({
      ok: true,
      hasPlacesKey: Boolean(String(env.GOOGLE_PLACES_API_KEY || '').trim()),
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

    // 1. Escanear zona (recomendado 1 rubro por llamada desde el frontend para máxima velocidad)
    if (action === 'scan_zone') {
      const placesKey = String(env.GOOGLE_PLACES_API_KEY || '').trim();
      if (!placesKey) {
        return json(
          {
            ok: false,
            error: 'Falta configurar GOOGLE_PLACES_API_KEY en Cloudflare Pages (Configuración -> Variables y secretos) y reintentar la implementación.',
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

      // Búsqueda secuencial por rubro para evitar saturar conexiones en Cloudflare
      for (const v of requestedVerticals) {
        const resObj = await searchPlacesForVertical(placesKey, zoneQuery, v, maxPerVertical);
        for (const p of resObj.places || []) {
          if (!uniqueMap.has(p.place_id)) uniqueMap.set(p.place_id, p);
        }
        for (const e of resObj.errors || []) {
          if (e && !allErrors.includes(e)) allErrors.push(e);
        }
        if (allErrors.some((e) => /Google Cloud|API key|facturación|habilitá/i.test(e))) {
          break;
        }
      }

      const uniquePlaces = Array.from(uniqueMap.values());

      if (uniquePlaces.length === 0) {
        if (allErrors.length > 0) {
          return json({ ok: false, error: allErrors[0] }, 400);
        }
        return json({
          ok: true,
          scannedCount: 0,
          prospects: [],
          stats: buildStats([]),
          note: `Google Places respondió sin resultados para "${zoneQuery}". Probá acortar la zona (ej: "Burzaco, Buenos Aires").`,
        });
      }

      // Análisis IA en 1 sola llamada rápida (máx 8 comercios por request) + respaldo heurístico
      const aiMap = await analyzeBatchWithGemini(env, uniquePlaces);

      const nowIso = new Date().toISOString();
      const rowsToUpsert = uniquePlaces.map((p) => {
        const base = computeHeuristicBaseline(p);
        const ai = aiMap[p.place_id] || {};
        const mergedTags = [...new Set([...(ai.pain_tags || []), ...(base.pain_tags || [])])];
        return {
          place_id: p.place_id,
          name: p.name,
          vertical_key: p.vertical_key,
          zone_label: zoneQuery,
          address: p.address || null,
          phone: p.phone || null,
          website: p.website || null,
          google_maps_url: p.google_maps_url || null,
          google_review_url: p.google_review_url || null,
          rating: p.rating,
          user_rating_count: p.user_rating_count,
          has_hours: p.has_hours,
          has_phone: p.has_phone,
          segment: ai.segment || base.segment,
          score: ai.score ?? base.score,
          pain_tags: mergedTags,
          ai_diagnosis: ai.ai_diagnosis || base.ai_diagnosis,
          ai_pitch: ai.ai_pitch || base.ai_pitch,
          recommended_module: ai.recommended_module || base.recommended_module,
          sample_reviews: p.sample_reviews,
          scanned_at: nowIso,
          updated_at: nowIso,
        };
      });

      const saved = await sbReq(
        env,
        'POST',
        'arm_prospects?on_conflict=place_id',
        rowsToUpsert,
        { Prefer: 'resolution=merge-duplicates,return=representation' }
      );

      const sorted = (saved || []).sort((a, b) => (b.score || 0) - (a.score || 0));
      return json({
        ok: true,
        scannedCount: sorted.length,
        aiAnalyzed: Object.keys(aiMap).length,
        prospects: sorted,
        stats: buildStats(sorted),
        warning: allErrors.length > 0 ? allErrors[0] : null,
      });
    }

    // 2. Actualizar estado de visita o notas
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
      return json({ ok: true, prospect: updated?.[0] || null });
    }

    // 3. Eliminar prospecto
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
