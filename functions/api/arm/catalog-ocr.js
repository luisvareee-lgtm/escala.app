// Lector de Fotos de Listas de Precios y Placas IG -> CSV (/api/arm/catalog-ocr) — v36
// Permite al dueño del negocio subir una foto de su cartel, placa de Instagram o imagen de diseño con precios
// y convertirla automáticamente en filas CSV listas para revisar e importar en /arm-inbox.

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key, x-arm-tenant',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sbGet(env, path) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) throw new Error('Faltan credenciales de Supabase en Cloudflare.');
  const res = await fetchWithTimeout(`${baseUrl}/rest/v1/${path}`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  }, 6000);
  const txt = await res.text();
  if (!res.ok) throw new Error(`Supabase GET ${res.status}: ${txt.slice(0, 180)}`);
  return txt ? JSON.parse(txt) : [];
}

async function resolveAuthAndTenant(request, env) {
  const providedKey = String(request.headers.get('x-arm-key') || '').trim();
  const requestedSlug = String(request.headers.get('x-arm-tenant') || '').trim();
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();

  if (!providedKey) return { ok: false, status: 401, error: 'Falta clave de acceso (x-arm-key).' };

  const isAdmin = Boolean(adminKey && providedKey === adminKey);
  let tenant = null;

  if (isAdmin) {
    if (requestedSlug) {
      const rows = await sbGet(env, `arm_tenants?select=id,slug,name,vertical&slug=eq.${encodeURIComponent(requestedSlug)}&limit=1`);
      tenant = rows?.[0] || null;
    }
    if (!tenant) {
      const rows = await sbGet(env, 'arm_tenants?select=id,slug,name,vertical&is_active=eq.true&order=updated_at.desc&limit=1');
      tenant = rows?.[0] || null;
    }
  } else {
    const rows = await sbGet(env, `arm_tenants?select=id,slug,name,vertical&panel_key=eq.${encodeURIComponent(providedKey)}&limit=1`);
    tenant = rows?.[0] || null;
  }

  if (!tenant) return { ok: false, status: 403, error: 'Clave inválida o negocio no encontrado.' };
  return { ok: true, tenant };
}

function cleanCsvCell(v) {
  return String(v ?? '')
    .replace(/[\r\n;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugSku(title, idx) {
  const base = String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 12);
  return `${base || 'ITEM'}-${String(idx + 1).padStart(2, '0')}`;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await resolveAuthAndTenant(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    if (!env.GEMINI_API_KEY) {
      return json({ ok: false, error: 'Falta GEMINI_API_KEY en Cloudflare Pages.' }, 500);
    }

    const body = await request.json();
    const rawBase64 = String(body.imageBase64 || '').replace(/^data:[^;]+;base64,/i, '').trim();
    const mimeType = String(body.mimeType || 'image/jpeg').split(';')[0].trim().toLowerCase() || 'image/jpeg';

    if (!rawBase64 || rawBase64.length < 100) {
      return json({ ok: false, error: 'Falta la imagen a analizar.' }, 400);
    }
    if (rawBase64.length > 7_000_000) {
      return json({ ok: false, error: 'La imagen es demasiado pesada. Probá con una foto más liviana.' }, 400);
    }

    const tenant = auth.tenant;
    const prompt = `Analizá esta imagen de lista de precios, placa de Instagram, carta, cartel o foto de diseño con precio escrito para el negocio "${tenant.name}" (rubro: ${tenant.vertical || 'general'}) en Argentina.

Devolvé ÚNICAMENTE JSON válido con este formato exacto:
{
  "items": [
    {
      "sku": "CODIGO-CORTO",
      "title": "Nombre claro del servicio, diseño o producto",
      "price": 18000,
      "description": "Duración, qué incluye, nivel de diseño o aclaración visible en la imagen",
      "item_type": "service|product|policy",
      "currency": "ARS"
    }
  ],
  "notes": "Aclaración breve si hubo texto borroso o condiciones generales (ej. solo efectivo / seña)"
}

Reglas estrictas:
1. Extraé TODOS los servicios, combos, diseños o productos visibles con su precio numérico limpio (sin puntos de miles ni símbolo $: ej. "$18.500" -> 18500; si dice "18k" -> 18000).
2. Si un ítem tiene precio "desde $X" o rango, poné el valor base numérico en price y aclará el rango/condición en description.
3. Si la imagen es una foto de un diseño (ej. uñas, peinado, torta, mueble) con un precio escrito encima, generá un ítem descriptivo con ese diseño y precio (si es uñas/estética incluí en description el nivel estimado: Nivel 1/2/3/4 y duración estimada).
4. Si la imagen trae políticas importantes al pie (ej. "seña $5.000", "10% OFF efectivo", "efectivo/transferencia"), agregalas como un ítem extra con item_type: "policy" y price: 0.
5. NO inventes precios que no estén visibles en la imagen; si un ítem no tiene precio claro dejá price: null.
6. Máximo 50 ítems.`;

    const models = [...new Set([
      (env.ARM_LLM_MODEL && !env.ARM_LLM_MODEL.includes('/')) ? env.ARM_LLM_MODEL.trim() : 'gemini-2.5-flash',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
    ])].slice(0, 2);

    let parsed = null;
    let lastErr = '';

    for (const model of models) {
      const genConfig = {
        temperature: 0.1,
        responseMimeType: 'application/json',
      };
      if (/2\.5/.test(model)) {
        genConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      try {
        const res = await fetchWithTimeout(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'x-goog-api-key': env.GEMINI_API_KEY,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    { text: prompt },
                    { inline_data: { mime_type: mimeType, data: rawBase64 } },
                  ],
                },
              ],
              generationConfig: genConfig,
            }),
          },
          13000
        );

        if (!res.ok) {
          lastErr = `Gemini ${res.status}: ${(await res.text()).slice(0, 180)}`;
          continue;
        }

        const data = await res.json();
        const rawText = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
        if (!rawText) continue;

        const clean = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        parsed = JSON.parse(clean);
        break;
      } catch (err) {
        lastErr = err?.name === 'AbortError' ? 'Timeout leyendo la imagen (>13s)' : err.message;
      }
    }

    if (!parsed || !Array.isArray(parsed.items)) {
      return json({
        ok: false,
        error: lastErr || 'No se pudieron leer ítems en esa imagen. Probá con una captura más nítida.',
      }, 422);
    }

    const items = parsed.items
      .slice(0, 50)
      .map((it, idx) => {
        const title = cleanCsvCell(it?.title || '');
        if (!title) return null;
        const rawPrice = Number(it?.price);
        const price = Number.isFinite(rawPrice) && rawPrice >= 0 ? Math.round(rawPrice) : null;
        const sku = cleanCsvCell(it?.sku || '') || slugSku(title, idx);
        const desc = cleanCsvCell(it?.description || '');
        const itemType = ['product', 'service', 'policy', 'faq'].includes(String(it?.item_type || '').toLowerCase())
          ? String(it.item_type).toLowerCase()
          : 'service';
        const currency = String(it?.currency || 'ARS').toUpperCase() === 'USD' ? 'USD' : 'ARS';
        return { sku, title, price, description: desc, item_type: itemType, currency };
      })
      .filter(Boolean);

    if (items.length === 0) {
      return json({
        ok: false,
        error: 'No detecté servicios ni precios legibles en la imagen. Asegurate de que el texto se lea bien.',
      }, 422);
    }

    const csvLines = [
      'sku;titulo;precio;precio_mayorista;stock;descripcion;tipo;moneda',
      ...items.map((it) => [
        it.sku,
        it.title,
        it.price !== null ? String(it.price) : '',
        '',
        '999',
        it.description,
        it.item_type,
        it.currency,
      ].join(';')),
    ];

    return json({
      ok: true,
      count: items.length,
      items,
      csvText: csvLines.join('\n'),
      notes: String(parsed.notes || '').trim(),
    });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error procesando la imagen de catálogo' }, 500);
  }
}
