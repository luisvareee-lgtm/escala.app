// Motor ARM Core v2.5 - Comandas Automáticas (arm_orders) + Anti-Doble Respuesta en Ráfagas + Multi-Rubro Adaptativo + Calculadora Exacta
import {
  buildVerticalPromptSection,
  getVerticalProfile,
  getEnabledModules,
  analyzeConfirmationGuardrail,
} from './vertical-profiles.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PROCESSING_PREFIX = '[Procesando ';

function buildCandidateModels(env) {
  const rawModel = (env.ARM_LLM_MODEL || '').trim();
  const primaryModel = rawModel && !rawModel.includes('/') ? rawModel : 'gemini-3.5-flash-lite';
  return [...new Set([primaryModel, 'gemini-3.5-flash-lite', 'gemini-helium', 'gemini-3.6-flash'])];
}

function formatMoney(amount, currency = 'ARS') {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '$0';
  const hasDecimals = Math.abs(n % 1) > 0.001;
  const formatted = n.toLocaleString('es-AR', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: hasDecimals ? 2 : 0,
  });
  return currency === 'USD' ? `USD ${formatted}` : `$${formatted}`;
}

function getLocalDateTimeString(timezone) {
  const tz = timezone || 'America/Argentina/Buenos_Aires';
  try {
    return new Intl.DateTimeFormat('es-AR', {
      timeZone: tz,
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date());
  } catch {
    return new Date().toISOString();
  }
}

function computeBurstWaitMs(mediaType, rawText) {
  if (mediaType === 'audio') return 3500;
  if (mediaType && mediaType !== 'text') return 2500;
  const len = String(rawText || '').trim().length;
  if (len <= 45) return 2800;
  return 1400;
}

function buildToolDefinitions(tenant) {
  const config = tenant.agent_config || {};
  const modules = config.modules_enabled || {};
  const requiredSlots = Array.isArray(config.qualification?.required_slots)
    ? config.qualification.required_slots
    : [];
  const triggers = Array.isArray(config.handoff_triggers) ? config.handoff_triggers : [];

  const slotProperties = {};
  const slotKeys = [];
  for (const s of requiredSlots) {
    const key = String(s?.key || '').trim();
    if (!key) continue;
    slotKeys.push(key);
    slotProperties[key] = {
      type: 'string',
      description: s.label || `Dato requerido: ${key}`,
    };
  }

  slotProperties.pedido_actual = {
    type: 'string',
    description:
      'Estado vigente y actualizado del pedido o consulta del cliente (ej. "1 docena empanadas: 6 carne, 6 jyq"). Reemplazar completo cuando el cliente corrige cantidades.',
  };
  slotProperties.notas_adicionales = {
    type: 'string',
    description: 'Cualquier otro dato útil o preferencia que haya mencionado el cliente (ej. con cuánto abona si pide cambio).',
  };
  slotProperties.customer_name = {
    type: 'string',
    description: 'Nombre y/o apellido del cliente si lo mencionó.',
  };
  slotProperties.funnel_stage = {
    type: 'string',
    enum: ['nuevo', 'calificando', 'cotizado', 'derivado', 'vendido', 'frio'],
  };
  slotProperties.smart_tags = {
    type: 'array',
    items: { type: 'string' },
    description: 'Etiquetas cortas relevantes para CRM según el rubro y la consulta.',
  };

  const triggerCodes = triggers.map((t) => t.code).filter(Boolean).join(', ');
  const tools = [];

  if (modules.catalog_search !== false) {
    tools.push({
      type: 'function',
      function: {
        name: 'search_knowledge',
        description:
          'Busca productos, servicios, aranceles, precios reales, disponibilidad y políticas oficiales en la base de conocimiento del negocio. INVOCALA OBLIGATORIAMENTE antes de dar cualquier precio, disponibilidad o condición.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description:
                'Palabra clave principal a buscar. Dejar vacío "" para listar toda la base de ítems y políticas activas.',
            },
          },
          required: ['query'],
        },
      },
    });

    tools.push({
      type: 'function',
      function: {
        name: 'calculate_totals',
        description:
          'Calcula de forma exacta los subtotales por ítem y el total general de un presupuesto. INVOCALA OBLIGATORIAMENTE siempre que haya cantidades mayores a 1 o más de un producto antes de decir un total al cliente.',
        parameters: {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              description: 'Lista de ítems actuales del pedido con precio real obtenido de search_knowledge.',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string', description: 'Nombre y unidad exacta del catálogo.' },
                  quantity: { type: 'number', description: 'Cantidad pedida.' },
                  unit_price: { type: 'number', description: 'Precio unitario numérico real.' },
                },
                required: ['name', 'quantity', 'unit_price'],
              },
            },
            shipping_cost: {
              type: 'number',
              description: 'Costo de envío numérico si aplica (0 si no aplica o es gratis).',
            },
            discount_percent: {
              type: 'number',
              description: 'Porcentaje de descuento si aplica según política oficial (0 si no aplica).',
            },
            currency: {
              type: 'string',
              description: 'Moneda (ARS o USD).',
            },
          },
          required: ['items'],
        },
      },
    });
  }

  tools.push({
    type: 'function',
    function: {
      name: 'update_slots',
      description: `Guarda en la base los datos aportados por el cliente (${slotKeys.join(', ') || 'datos del caso'}, pedido_actual, nombre) y actualiza su etapa CRM. INVOCALA SIEMPRE que el cliente brinde o corrija cualquier dato.`,
      parameters: {
        type: 'object',
        properties: slotProperties,
      },
    },
  });

  if (modules.catalog_search !== false) {
    tools.push({
      type: 'function',
      function: {
        name: 'send_verified_media',
        description:
          'Marca imágenes verificadas de un ítem existente en la base para enviarlas al cliente. Nunca inventes URLs.',
        parameters: {
          type: 'object',
          properties: {
            external_sku_id: {
              type: 'string',
              description: 'Código external_sku_id devuelto por search_knowledge.',
            },
          },
          required: ['external_sku_id'],
        },
      },
    });
  }

  const enabledModules = getEnabledModules(tenant);
  if (enabledModules.catalog_search && enabledModules.kitchen_kds) {
    tools.push({
      type: 'function',
      function: {
        name: 'create_order',
        description:
          'Registra una comanda/pedido real en la pantalla de cocina (/arm-cocina). INVOCALA OBLIGATORIAMENTE cuando el cliente confirme explícitamente su pedido (después de recibir el resumen y responder que sí). NUNCA la invoques mientras todavía preguntás si confirma.',
        parameters: {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              description: 'Ítems confirmados del pedido con cantidades, gustos/variantes y precios reales.',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string', description: 'Nombre del producto y gustos/variante.' },
                  qty: { type: 'number', description: 'Cantidad pedida.' },
                  unit_price: { type: 'number', description: 'Precio unitario.' },
                  line_total: { type: 'number', description: 'Subtotal de la línea.' },
                  notes: { type: 'string', description: 'Detalle o gustos (ej: 6 carne, 6 jyq).' },
                },
                required: ['name', 'qty'],
              },
            },
            items_summary: {
              type: 'string',
              description: 'Resumen legible de todos los ítems y gustos.',
            },
            subtotal: { type: 'number', description: 'Subtotal numérico sin envío.' },
            shipping_cost: { type: 'number', description: 'Costo de envío numérico (0 si retira o es gratis).' },
            discount_amount: { type: 'number', description: 'Descuento numérico (0 si no aplica).' },
            total_amount: { type: 'number', description: 'Total final exacto.' },
            currency: { type: 'string', description: 'Moneda (ARS o USD).' },
            fulfillment_type: {
              type: 'string',
              enum: ['delivery', 'pickup', 'table', 'service'],
              description: 'delivery = envío a domicilio, pickup = retiro por el local.',
            },
            delivery_address: {
              type: 'string',
              description: 'Dirección exacta (calle, altura y barrio) si es delivery.',
            },
            payment_method: {
              type: 'string',
              enum: ['efectivo', 'transferencia', 'mercadopago', 'tarjeta', 'otro'],
            },
            payment_cash_with: {
              type: 'number',
              description: 'Con cuánto abona en efectivo si lo indicó (para calcular vuelto).',
            },
            notes: {
              type: 'string',
              description: 'Aclaraciones para cocina/reparto (gustos, timbre, horarios, etc.).',
            },
          },
          required: ['items_summary', 'total_amount', 'fulfillment_type', 'payment_method'],
        },
      },
    });
  }

  tools.push({
    type: 'function',
    function: {
      name: 'escalate_to_human',
      description:
        'Pausa la IA en esta conversación y dispara la alerta real al dueño/local. Para urgencias, reclamos o comprobantes de pago invocála de inmediato. Para pedidos confirmados o turnos (amarillo), invocála ÚNICAMENTE después de que el cliente haya confirmado explícitamente en su mensaje y tengas todos los datos mínimos del rubro; NUNCA la invoques en el mismo turno en que todavía preguntás si confirma.',
      parameters: {
        type: 'object',
        properties: {
          priority: {
            type: 'string',
            enum: ['rojo', 'amarillo'],
          },
          reason: {
            type: 'string',
            description: triggerCodes
              ? `Código corto del motivo. Preferí uno de: ${triggerCodes}.`
              : 'Motivo corto de la derivación.',
          },
          summary_3_lines: {
            type: 'string',
            description:
              'Resumen concreto en máximo 3 líneas para el local: quién es, qué necesita y por qué se deriva.',
          },
        },
        required: ['priority', 'reason', 'summary_3_lines'],
      },
    },
  });

  return { tools, allowedSlotKeys: [...new Set([...slotKeys, 'pedido_actual', 'notas_adicionales'])] };
}

async function supabaseRest(env, table, { method = 'GET', params = null, body = null, prefer = null } = {}) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!baseUrl || !serviceKey) {
    throw new Error('Faltan variables SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en Cloudflare');
  }

  const queryStr = params ? `?${new URLSearchParams(params).toString()}` : '';
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };
  if (prefer) headers.Prefer = prefer;

  const res = await fetch(`${baseUrl}/rest/v1/${table}${queryStr}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const err = new Error(data?.message || `Supabase error ${res.status}`);
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }

  return data;
}

async function isSupersededByNewerUserMessage(env, conversationId, currentMsgId) {
  if (!currentMsgId) return false;
  try {
    const rows = await supabaseRest(env, 'arm_messages', {
      params: {
        select: 'id',
        conversation_id: `eq.${conversationId}`,
        sender_type: 'eq.user',
        order: 'created_at.desc,id.desc',
        limit: '1',
      },
    });
    const latestId = rows?.[0]?.id || null;
    return Boolean(latestId && latestId !== currentMsgId);
  } catch {
    return false;
  }
}

async function waitForInFlightMediaAndCheckSupersede(env, conversationId, currentMsgId) {
  // Si otro mensaje multimedia reciente (<15s) sigue transcribiéndose, esperamos hasta ~5s
  // para responder una sola vez con todo el contexto completo.
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const recent = await supabaseRest(env, 'arm_messages', {
        params: {
          select: 'id,content,created_at',
          conversation_id: `eq.${conversationId}`,
          sender_type: 'eq.user',
          order: 'created_at.desc,id.desc',
          limit: '5',
        },
      });
      if (!Array.isArray(recent) || recent.length === 0) return { superseded: false };

      if (currentMsgId && recent[0].id !== currentMsgId) {
        return { superseded: true };
      }

      const nowMs = Date.now();
      const hasPendingMedia = recent.some((m) => {
        if (!String(m.content || '').startsWith(PROCESSING_PREFIX)) return false;
        const ageMs = nowMs - new Date(m.created_at).getTime();
        return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 15000;
      });

      if (!hasPendingMedia) return { superseded: false };
      await sleep(850);
    } catch {
      return { superseded: false };
    }
  }

  const supersededAfterWait = await isSupersededByNewerUserMessage(env, conversationId, currentMsgId);
  return { superseded: supersededAfterWait };
}

async function revertSoftHandoff(env, conversationId, contactId, lastHandoff, lastOrderId = null) {
  const nowIso = new Date().toISOString();
  await supabaseRest(env, 'arm_conversations', {
    method: 'PATCH',
    params: { id: `eq.${conversationId}` },
    body: { status: 'ai_active', updated_at: nowIso },
  }).catch(() => {});

  await supabaseRest(env, 'arm_contacts', {
    method: 'PATCH',
    params: { id: `eq.${contactId}` },
    body: { funnel_stage: 'cotizado' },
  }).catch(() => {});

  if (lastHandoff?.id) {
    await supabaseRest(env, 'arm_handoff_events', {
      method: 'DELETE',
      params: { id: `eq.${lastHandoff.id}` },
    }).catch(() => {});
  }

  if (lastOrderId) {
    await supabaseRest(env, 'arm_orders', {
      method: 'DELETE',
      params: { id: `eq.${lastOrderId}` },
    }).catch(() => {});
  }
}

async function analyzeIncomingMedia(env, tenant, media, candidateQueue) {
  const config = tenant.agent_config || {};
  const modules = config.modules_enabled || {};
  const guardrails = config.guardrails || {};
  const isAudio = media.type === 'audio';
  const caption = String(media.caption || '').trim();

  if (media.error === 'too_large') {
    return {
      text: isAudio
        ? '[El cliente envió un audio demasiado largo/pesado para procesarlo. Pedile amablemente que te lo resuma por escrito o en un audio más corto.]'
        : '[El cliente envió un archivo demasiado pesado (>7MB). Pedile que mande una captura más liviana o te escriba los datos.]',
      ok: false,
    };
  }

  if (!media.base64) {
    return {
      text: isAudio
        ? '[El cliente envió un audio pero no se pudo descargar. Pedile amablemente que te lo escriba en dos líneas.]'
        : caption
          ? `[El cliente adjuntó un archivo con texto "${caption}" pero no se pudo descargar la imagen. Evaluá pedir reenvío o derivar a humano.]`
          : '[El cliente envió una imagen/documento que no se pudo descargar. Pedile que la reenvíe o te escriba el detalle.]',
      ok: false,
    };
  }

  if (isAudio && modules.audio_transcription === false) {
    return {
      text: '[El cliente envió una nota de voz, pero la transcripción está desactivada para este negocio. Pedile amablemente que lo escriba.]',
      ok: false,
    };
  }

  if (!isAudio && modules.vision_lists_and_receipts === false) {
    return {
      text: caption
        ? `[El cliente adjuntó un archivo con el texto: "${caption}". La lectura automática de imágenes está desactivada; si es comprobante o lista compleja, derivá a humano.]`
        : '[El cliente envió una imagen o documento sin texto. La lectura automática está desactivada; derivá a un asesor humano si requiere revisión.]',
      ok: false,
    };
  }

  const cleanMime = String(media.mimeType || (isAudio ? 'audio/ogg' : 'image/jpeg'))
    .split(';')[0]
    .trim()
    .toLowerCase();

  const prompt = isAudio
    ? `Transcribí con máxima fidelidad al español argentino este audio de WhatsApp enviado por un cliente a "${tenant.name}" (rubro: ${tenant.vertical || 'general'}). Respetá exactamente cantidades, productos, barrios y modismos locales sin inventar palabras. Si está vacío o es completamente inaudible, respondé exactamente "[AUDIO_INAUDIBLE]". Devolvé únicamente la transcripción.`
    : `Analizá esta imagen o documento enviado por WhatsApp a "${tenant.name}" (rubro: ${tenant.vertical || 'general'}).
1) Clasificá el tipo: LISTA_PEDIDO, COMPROBANTE_PAGO, PRODUCTO_O_RECLAMO, DOCUMENTO u OTRO.
2) Si es una lista (incluso manuscrita), transcribí cada ítem y cantidad con precisión.
3) Si es un comprobante de transferencia/pago, extraé: monto, fecha/hora, emisor, destinatario/CBU/alias y número de operación (recordando que el modo es "${guardrails.receipt_vision_mode || 'pre_validate_only'}": solo pre-validación, nunca confirmar acreditación).
4) Si es foto de un producto, rotura o problema, describí objetivamente lo visible.
No inventes texto borroso; marcá "[ilegible]" si algo no se distingue. Respondé en texto plano y conciso.`;

  for (const model of candidateQueue) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    try {
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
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
                { inline_data: { mime_type: cleanMime, data: media.base64 } },
              ],
            },
          ],
          generationConfig: { temperature: 0.1 },
        }),
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const json = await res.json();
        const extracted = (json.candidates?.[0]?.content?.parts || [])
          .map((p) => p.text || '')
          .join('')
          .trim();

        if (extracted) {
          if (isAudio) {
            return {
              text:
                extracted === '[AUDIO_INAUDIBLE]'
                  ? '🎤 [Audio recibido: inaudible o sin voz clara. Pedile amablemente que lo repita o lo escriba.]'
                  : `🎤 [Audio transcrito]: ${extracted}`,
              ok: true,
              modelUsed: model,
            };
          }
          const header = caption
            ? `🖼️ [Archivo analizado · texto del cliente: "${caption}"]`
            : '🖼️ [Archivo analizado]';
          return {
            text: `${header}:\n${extracted}`,
            ok: true,
            modelUsed: model,
          };
        }
      } else {
        console.error('Gemini media error:', model, res.status, (await res.text()).slice(0, 220));
        if (![400, 404, 429, 503].includes(res.status)) {
          break;
        }
      }
    } catch (err) {
      clearTimeout(timeoutId);
      console.error('Gemini media exception:', model, err.name || err.message);
      continue;
    }
  }

  return {
    text: isAudio
      ? '[El cliente envió un audio, pero el servicio de transcripción falló temporalmente. Pedile amablemente que te lo escriba en dos líneas.]'
      : caption
        ? `[El cliente envió una imagen/documento con el texto "${caption}", pero no pudo analizarse visualmente en este momento. Evaluá responder por el texto o derivar a humano.]`
        : '[El cliente envió una imagen/documento sin texto y no pudo analizarse en este momento. Avisale que se lo pasás a alguien del local y usá escalate_to_human.]',
    ok: false,
  };
}

async function executeArmTool(env, toolName, args, ctx) {
  ctx.toolsCalled.push({ name: toolName, args });

  if (toolName === 'search_knowledge') {
    const rawQuery = String(args.query || '').trim();
    const words = rawQuery
      .toLowerCase()
      .split(/\s+/)
      .map((w) => w.replace(/[^a-z0-9áéíóúñ_-]/gi, ''))
      .filter((w) => w.length >= 3)
      .slice(0, 4);

    const params = {
      select: 'external_sku_id,item_type,title,description,price,currency,stock_qty,metadata,media_urls',
      tenant_id: `eq.${ctx.tenantId}`,
      is_active: 'eq.true',
      limit: '15',
    };

    if (words.length > 0) {
      const clauses = words.map(
        (w) => `title.ilike.*${w}*,description.ilike.*${w}*,external_sku_id.ilike.*${w}*`
      );
      params.or = `(${clauses.join(',')})`;
    }

    const items = await supabaseRest(env, 'arm_knowledge_items', { params });
    if (!items || items.length === 0) {
      return JSON.stringify({
        found: false,
        message:
          'No se encontraron ítems para esa búsqueda en el catálogo oficial. Si ya revisaste toda la base (query "") y esa categoría o producto no existe, decile claramente al cliente que no trabajan ese producto/categoría. PROHIBIDO inventar opciones o decir "tenemos lo clásico".',
      });
    }
    return JSON.stringify({ found: true, items });
  }

  if (toolName === 'calculate_totals') {
    const rawItems = Array.isArray(args.items) ? args.items : [];
    const currency = String(args.currency || 'ARS').trim().toUpperCase() || 'ARS';
    const shipping = Number(args.shipping_cost);
    const shippingCost = Number.isFinite(shipping) && shipping > 0 ? shipping : 0;
    const discPct = Number(args.discount_percent);
    const discountPercent = Number.isFinite(discPct) && discPct > 0 ? Math.min(discPct, 100) : 0;

    const breakdown = [];
    let subtotal = 0;

    for (const it of rawItems) {
      const qty = Number(it?.quantity);
      const price = Number(it?.unit_price);
      if (!Number.isFinite(qty) || !Number.isFinite(price) || qty <= 0 || price < 0) continue;
      const lineTotal = Math.round(qty * price * 100) / 100;
      subtotal += lineTotal;
      breakdown.push({
        name: String(it?.name || 'Ítem').trim(),
        quantity: qty,
        unit_price: price,
        unit_price_formatted: formatMoney(price, currency),
        line_total: lineTotal,
        line_total_formatted: formatMoney(lineTotal, currency),
      });
    }

    const discountAmount = Math.round(subtotal * (discountPercent / 100) * 100) / 100;
    const grandTotal = Math.round((subtotal - discountAmount + shippingCost) * 100) / 100;

    ctx.lastCalculation = {
      currency,
      breakdown,
      subtotal,
      discountAmount,
      shippingCost,
      grandTotal,
    };

    return JSON.stringify({
      ok: true,
      currency,
      breakdown,
      subtotal,
      subtotal_formatted: formatMoney(subtotal, currency),
      discount_amount: discountAmount,
      discount_formatted: formatMoney(discountAmount, currency),
      shipping_cost: shippingCost,
      shipping_formatted: formatMoney(shippingCost, currency),
      grand_total: grandTotal,
      grand_total_formatted: formatMoney(grandTotal, currency),
    });
  }

  if (toolName === 'update_slots') {
    const incomingSlots = {};
    for (const key of ctx.allowedSlotKeys) {
      const val = args[key];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        incomingSlots[key] = typeof val === 'string' ? val.trim() : val;
      }
    }

    const mergedSlots = { ...ctx.collectedSlots, ...incomingSlots };
    ctx.collectedSlots = mergedSlots;

    await supabaseRest(env, 'arm_conversations', {
      method: 'PATCH',
      params: { id: `eq.${ctx.conversationId}` },
      body: {
        collected_slots: mergedSlots,
        updated_at: new Date().toISOString(),
      },
    });

    const contactUpdate = { last_interaction_at: new Date().toISOString() };
    if (args.customer_name) { contactUpdate.full_name = String(args.customer_name).trim(); ctx.contactName = contactUpdate.full_name; }
    const customerType = args.tipo_cliente || args.customer_type;
    if (customerType) contactUpdate.customer_type = String(customerType).trim();
    if (args.funnel_stage) contactUpdate.funnel_stage = args.funnel_stage;
    if (Array.isArray(args.smart_tags) && args.smart_tags.length > 0) {
      contactUpdate.smart_tags = args.smart_tags;
    }

    await supabaseRest(env, 'arm_contacts', {
      method: 'PATCH',
      params: { id: `eq.${ctx.contactId}` },
      body: contactUpdate,
    });

    return JSON.stringify({ ok: true, collected_slots: mergedSlots });
  }

  if (toolName === 'send_verified_media') {
    const sku = String(args.external_sku_id || '').trim();
    const rows = await supabaseRest(env, 'arm_knowledge_items', {
      params: {
        select: 'title,media_urls',
        tenant_id: `eq.${ctx.tenantId}`,
        external_sku_id: `eq.${sku}`,
        limit: '1',
      },
    });

    const item = rows?.[0];
    if (!item || !item.media_urls || item.media_urls.length === 0) {
      return JSON.stringify({
        sent: false,
        message: 'Este ítem todavía no tiene fotos cargadas en el sistema.',
      });
    }

    ctx.mediaQueue.push(...item.media_urls);
    return JSON.stringify({ sent: true, count: item.media_urls.length, title: item.title });
  }

  if (toolName === 'create_order') {
    if (!ctx.kitchenKdsEnabled) {
      return JSON.stringify({
        ok: false,
        note: 'El módulo de comandas de cocina no está activo para este negocio. Continuá con escalate_to_human.',
      });
    }
    const paymentMethodRaw = String(args.payment_method || ctx.collectedSlots?.medio_pago || 'efectivo').toLowerCase();
    const paymentMethod = /transf|cbu|alias/.test(paymentMethodRaw)
      ? 'transferencia'
      : (/mercado|mp|qr/.test(paymentMethodRaw)
          ? 'mercadopago'
          : (/tarj|deb|cred/.test(paymentMethodRaw) ? 'tarjeta' : (/efec|cash/.test(paymentMethodRaw) ? 'efectivo' : 'otro')));

    const isCash = paymentMethod === 'efectivo';
    const fulfillmentRaw = String(args.fulfillment_type || ctx.collectedSlots?.modalidad || 'delivery').toLowerCase();
    const fulfillmentType = /retir|local|pick/.test(fulfillmentRaw)
      ? 'pickup'
      : (/mesa|salon/.test(fulfillmentRaw) ? 'table' : (/serv|turno|visita/.test(fulfillmentRaw) ? 'service' : 'delivery'));

    const fallbackItemLabel = String(args.items_summary || ctx.collectedSlots?.pedido_actual || 'Pedido').trim();
    const rawItems = Array.isArray(args.items) && args.items.length > 0
      ? args.items.map((it) => {
          const rawName = String(it?.name || '').trim();
          const cleanName = !rawName || /^(ítem|item|producto)$/i.test(rawName) ? fallbackItemLabel : rawName;
          return {
          name: cleanName,
          qty: Number(it?.qty || it?.quantity || 1) || 1,
          unit_price: Number(it?.unit_price) || 0,
          line_total: Number(it?.line_total) || (Number(it?.qty || 1) * (Number(it?.unit_price) || 0)),
          notes: String(it?.notes || '').trim(),
          };
        })
      : (ctx.lastCalculation?.breakdown || []).map((b) => ({
          name: b.name,
          qty: b.quantity,
          unit_price: b.unit_price,
          line_total: b.line_total,
          notes: '',
        }));

    const subtotal = Number.isFinite(Number(args.subtotal))
      ? Number(args.subtotal)
      : (ctx.lastCalculation?.subtotal ?? Number(args.total_amount || 0));
    const shippingCost = Number.isFinite(Number(args.shipping_cost))
      ? Number(args.shipping_cost)
      : (ctx.lastCalculation?.shippingCost ?? 0);
    const discountAmount = Number.isFinite(Number(args.discount_amount))
      ? Number(args.discount_amount)
      : (ctx.lastCalculation?.discountAmount ?? 0);
    const totalAmount = Number.isFinite(Number(args.total_amount)) && Number(args.total_amount) > 0
      ? Number(args.total_amount)
      : (ctx.lastCalculation?.grandTotal ?? Math.max(0, subtotal - discountAmount + shippingCost));
    const cashWith = Number.isFinite(Number(args.payment_cash_with)) && Number(args.payment_cash_with) > 0
      ? Number(args.payment_cash_with)
      : null;

    const itemsSummary = String(
      args.items_summary ||
      ctx.collectedSlots?.pedido_actual ||
      rawItems.map((i) => `${i.qty}x ${i.name}`).join(', ')
    ).trim();

    const extraNotes = [
      String(args.notes || '').trim(),
      ctx.collectedSlots?.gustos_detalle ? `Gustos: ${ctx.collectedSlots.gustos_detalle}` : '',
    ].filter(Boolean).join(' · ');

    try {
      const createdOrderRows = await supabaseRest(env, 'arm_orders', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          tenant_id: ctx.tenantId,
          conversation_id: ctx.conversationId,
          contact_id: ctx.contactId,
          customer_name: ctx.contactName || null,
          customer_phone: ctx.externalUserId || null,
          items: rawItems,
          items_summary: itemsSummary,
          subtotal,
          shipping_cost: shippingCost,
          discount_amount: discountAmount,
          total_amount: totalAmount,
          currency: String(args.currency || ctx.lastCalculation?.currency || 'ARS').toUpperCase(),
          fulfillment_type: fulfillmentType,
          delivery_address: String(args.delivery_address || ctx.collectedSlots?.direccion || ctx.collectedSlots?.localidad || '').trim() || null,
          payment_method: paymentMethod,
          payment_cash_with: cashWith,
          payment_status: isCash ? 'cash_on_delivery' : 'pending',
          order_status: isCash ? 'kitchen' : 'pending_payment',
          notes: extraNotes || null,
          updated_at: new Date().toISOString(),
        },
      });
      const orderRow = Array.isArray(createdOrderRows) ? createdOrderRows[0] : null;
      ctx.lastOrderId = orderRow?.id || null;
      ctx.lastOrderNumber = orderRow?.order_number || null;

      return JSON.stringify({
        ok: true,
        order_number: orderRow?.order_number || null,
        order_status: orderRow?.order_status || (isCash ? 'kitchen' : 'pending_payment'),
        payment_status: orderRow?.payment_status || (isCash ? 'cash_on_delivery' : 'pending'),
        instruction: isCash
          ? `Comanda #${orderRow?.order_number || ''} enviada directo a cocina (pago en efectivo contra entrega). Avisale al cliente con naturalidad.`
          : `Comanda #${orderRow?.order_number || ''} creada en "Por validar pago". Si todavía no envió comprobante, pasale los datos de pago del catálogo y pedile el comprobante para mandarlo a cocina.`,
      });
    } catch (err) {
      return JSON.stringify({
        ok: false,
        note: `No se pudo registrar en arm_orders (${err.message}). Continuá normalmente con escalate_to_human.`,
      });
    }
  }

  if (toolName === 'escalate_to_human') {
    const priority = args.priority === 'rojo' ? 'rojo' : 'amarillo';
    const reason = String(args.reason || 'derivacion_agente');
    const summary = String(args.summary_3_lines || '');

    ctx.escalated = true;

    await supabaseRest(env, 'arm_conversations', {
      method: 'PATCH',
      params: { id: `eq.${ctx.conversationId}` },
      body: {
        status: 'human_paused',
        updated_at: new Date().toISOString(),
      },
    });

    await supabaseRest(env, 'arm_contacts', {
      method: 'PATCH',
      params: { id: `eq.${ctx.contactId}` },
      body: { funnel_stage: 'derivado' },
    });

    const createdHandoff = await supabaseRest(env, 'arm_handoff_events', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        tenant_id: ctx.tenantId,
        conversation_id: ctx.conversationId,
        priority,
        reason,
        summary_3_lines: summary,
      },
    });

    ctx.lastHandoff = {
      id: Array.isArray(createdHandoff) ? createdHandoff[0]?.id || null : null,
      priority,
      reason,
    };

    // Sincronización automática con /arm-cocina:
    // 1) Si llegó comprobante de pago, marcar orden pendiente como proof_sent
    if (ctx.kitchenKdsEnabled && /comprobante|pago|sena|seña/i.test(reason)) {
      try {
        const pendingOrders = await supabaseRest(env, 'arm_orders', {
          params: {
            select: 'id,order_number',
            conversation_id: `eq.${ctx.conversationId}`,
            order_status: 'eq.pending_payment',
            order: 'created_at.desc',
            limit: '1',
          },
        });
        if (pendingOrders?.[0]?.id) {
          await supabaseRest(env, 'arm_orders', {
            method: 'PATCH',
            params: { id: `eq.${pendingOrders[0].id}` },
            body: { payment_status: 'proof_sent', updated_at: new Date().toISOString() },
          });
        }
      } catch {}
    }

    // 2) Si es pedido confirmado y el modelo olvidó llamar create_order, crear comanda de respaldo automática
    if (ctx.kitchenKdsEnabled && /pedido_confirmado|pedido_mayorista/i.test(reason) && !ctx.lastOrderId) {
      try {
        const recentOrders = await supabaseRest(env, 'arm_orders', {
          params: {
            select: 'id,created_at',
            conversation_id: `eq.${ctx.conversationId}`,
            order_status: 'in.(pending_payment,kitchen,ready,out_for_delivery)',
            order: 'created_at.desc',
            limit: '1',
          },
        });
        const hasVeryRecent = recentOrders?.[0] &&
          (Date.now() - new Date(recentOrders[0].created_at).getTime() < 10 * 60 * 1000);

        if (!hasVeryRecent) {
          const payRaw = String(ctx.collectedSlots?.medio_pago || 'efectivo').toLowerCase();
          const paymentMethod = /transf|cbu|alias/.test(payRaw)
            ? 'transferencia'
            : (/mercado|mp/.test(payRaw) ? 'mercadopago' : 'efectivo');
          const isCash = paymentMethod === 'efectivo';
          const modRaw = String(ctx.collectedSlots?.modalidad || 'delivery').toLowerCase();
          const fulfillmentType = /retir|local/.test(modRaw) ? 'pickup' : 'delivery';
          const fallbackItems = (ctx.lastCalculation?.breakdown || []).map((b) => ({
            name: b.name,
            qty: b.quantity,
            unit_price: b.unit_price,
            line_total: b.line_total,
            notes: '',
          }));
          const createdFallback = await supabaseRest(env, 'arm_orders', {
            method: 'POST',
            prefer: 'return=representation',
            body: {
              tenant_id: ctx.tenantId,
              conversation_id: ctx.conversationId,
              contact_id: ctx.contactId,
              customer_name: ctx.contactName || null,
              customer_phone: ctx.externalUserId || null,
              items: fallbackItems,
              items_summary: String(ctx.collectedSlots?.pedido_actual || summary || 'Pedido confirmado').trim(),
              subtotal: ctx.lastCalculation?.subtotal ?? 0,
              shipping_cost: ctx.lastCalculation?.shippingCost ?? 0,
              discount_amount: ctx.lastCalculation?.discountAmount ?? 0,
              total_amount: ctx.lastCalculation?.grandTotal ?? 0,
              currency: ctx.lastCalculation?.currency || 'ARS',
              fulfillment_type: fulfillmentType,
              delivery_address: String(ctx.collectedSlots?.direccion || ctx.collectedSlots?.localidad || '').trim() || null,
              payment_method: paymentMethod,
              payment_status: isCash ? 'cash_on_delivery' : 'pending',
              order_status: isCash ? 'kitchen' : 'pending_payment',
              notes: ctx.collectedSlots?.gustos_detalle ? `Gustos: ${ctx.collectedSlots.gustos_detalle}` : (ctx.collectedSlots?.notas_adicionales || null),
              updated_at: new Date().toISOString(),
            },
          });
          ctx.lastOrderId = Array.isArray(createdFallback) ? createdFallback[0]?.id || null : null;
          ctx.lastOrderNumber = Array.isArray(createdFallback) ? createdFallback[0]?.order_number || null : null;
        }
      } catch {}
    }

    const profile = getVerticalProfile(ctx.tenantVertical);
    const orderTag = ctx.lastOrderNumber ? ` (Comanda #${ctx.lastOrderNumber} ya cargada en el panel).` : '';
    return JSON.stringify({
      ok: true,
      status: 'human_paused',
      order_number: ctx.lastOrderNumber || null,
      instruction: `Derivación registrada con éxito.${orderTag} ${profile.cierreDerivacion}`,
    });
  }

  return JSON.stringify({ error: `Herramienta desconocida: ${toolName}` });
}

function buildSystemPrompt(tenant, memorySummary, collectedSlots, { voiceEligible = false } = {}) {
  const config = tenant.agent_config || {};
  const requiredSlots = Array.isArray(config?.qualification?.required_slots)
    ? config.qualification.required_slots
    : [];
  const missingSlots = requiredSlots.filter(
    (s) => !collectedSlots || !collectedSlots[s.key] || String(collectedSlots[s.key]).trim() === ''
  );
  const localNow = getLocalDateTimeString(config?.business_hours?.timezone);
  const enabledModules = getEnabledModules(tenant);
  const hasCatalog = enabledModules.catalog_search;
  const hasKitchenKds = enabledModules.kitchen_kds;
  const verticalSection = buildVerticalPromptSection(tenant);

  const voiceSection = voiceEligible
    ? `
MODO NOTA DE VOZ ACTIVO (CRÍTICO PARA SONAR HUMANO):
- El cliente espera una respuesta que se va a convertir en nota de voz real.
- Cuando respondas consultas generales, horarios, stock o 1 solo precio (sin links ni CBU):
  * Escribí UNA SOLA burbuja fluida (sin usar "|||") de máximo 320 caracteres (~15 segundos de audio).
  * Redactá tal como se habla por WhatsApp: frases naturales con pausas usando comas y puntos, sin guiones, sin paréntesis, sin códigos SKU ni listas con viñetas.
  * Evitá sonar a locutor: hablá como alguien real del mostrador que responde mientras trabaja.
- Excepción inteligente: si tenés que pasar un presupuesto con 2 o más productos/precios, un link o datos bancarios, escribilo claro y ordenado en texto (el sistema detectará varios precios y lo enviará escrito automáticamente para que el cliente pueda leer los números sin perderse).
`
    : `
FORMATO ESCRITO:
- Respondé en 1 solo mensaje claro y bien ordenado cuando pases presupuestos o actualizaciones de pedido. Solo usá "|||" si realmente hace falta separar una pregunta corta al final (máximo 2 burbujas).
`;

  return `
${verticalSection}

FECHA Y HORA LOCAL ACTUAL DEL NEGOCIO: ${localNow}

TONO, CRITERIO Y NATURALIDAD HUMANA:
- Dialecto: ${config?.tone?.dialect || 'es-AR'} (voseo: ${config?.tone?.voseo ? 'SÍ' : 'NO'}).
- Estilo base: ${config?.tone?.style || 'cercano, claro y resolutivo'}.
- Prohibido sonar repetitivo o robótico: NO empieces todos los mensajes con "¡Excelente!", "¡Buenísimo!", "¡Perfecto!" o "¡Anotado!". Variá los arranques o andá directo al grano como una persona real del lugar.
- Si llegan varios mensajes seguidos del cliente en el historial reciente, respondé TODO junto en una sola respuesta coherente sin repetir saludos ni preguntas que ya contestó en el segundo mensaje.
- Aplicá criterio antes de preguntar: hacé como máximo UNA pregunta concreta por turno (o agrupá brevemente los 2-3 datos que falten antes de confirmar). Si el cliente está armando o corrigiendo una lista de productos, no lo interrumpas con preguntas innecesarias hasta cerrar el pedido.
- Si el cliente responde algo mínimo como "Ok" o "Dale" después de un presupuesto, no le vuelvas a recitar los mismos precios desde cero: confirmá en una línea y avanzá al siguiente paso puntual.
- Lógica de pedido (REEMPLAZAR vs. SUMAR): cuando el cliente corrige ("son 3 de arena, 2 cal, 2 cemento" o "cambiame a..."), REEMPLAZÁ las cantidades anteriores de esos ítems (no las sumes). Solo sumá si dice "agregame", "sumame" o "más". Actualizá siempre "pedido_actual" con update_slots.
- Respetá exactamente las unidades del catálogo (si en la base dice "bolsón 1m3", nunca digas "bolsa").
${voiceSection}

USO OBLIGATORIO DE HERRAMIENTAS (NO SIMULAR ACCIONES EN TEXTO):
1. SIEMPRE que el cliente aporte o corrija datos (incluyendo audios transcritos o fotos/listas analizadas), ejecutá primero "update_slots" en este mismo turno.
${hasCatalog ? '2. SIEMPRE que necesites precios, aranceles, disponibilidad, descuentos o políticas oficiales, ejecutá primero "search_knowledge" (podés llamarla con query "" para revisar toda la base). NUNCA inventes precios, stock ni condiciones.\n3. SIEMPRE que tengas que multiplicar cantidades o sumar 2 o más productos, ejecutá "calculate_totals" y usá EXACTAMENTE los subtotales y el total devueltos por la herramienta. NUNCA sumes de memoria.' : '2. Este negocio no usa catálogo automático; respondé solo con las políticas configuradas o derivá a humano cuando haga falta.'}
${hasKitchenKds ? '4. Cuando el cliente confirme explícitamente su pedido (después de ver el resumen y responder que sí), ejecutá primero "create_order" con el detalle exacto, dirección, forma de pago y total, y luego "escalate_to_human". NUNCA ejecutes "create_order" ni "escalate_to_human" en el mismo turno en que todavía preguntás si confirma.' : '4. NUNCA le digas al cliente que ya cerrás o pasás el pedido si NO ejecutaste "escalate_to_human". Y para pedidos o turnos, NO ejecutes "escalate_to_human" hasta que el cliente haya dicho explícitamente que confirma.'}
5. Si un mensaje empieza con "🎤 [Audio transcrito]:" o "🖼️ [Archivo analizado]:", tratalo como contenido natural del cliente sin repetir esos prefijos técnicos.

HORARIOS DEL NEGOCIO:
${JSON.stringify(config?.business_hours || {})}

REGLAS DE CALIFICACIÓN:
${JSON.stringify(config?.qualification || {})}
- Datos aún faltantes para calificar: ${missingSlots.length > 0 ? JSON.stringify(missingSlots) : 'NINGUNO (ya están todos los datos requeridos)'}.
- Si ask_before_price es true y todavía faltan datos requeridos, pedí máximo 1 dato faltante de forma natural ANTES de cerrar una cotización definitiva.

REGLAS ANTI-ALUCINACIÓN (INQUEBRANTABLES):
${JSON.stringify(config?.guardrails || {})}
- Si un producto o categoría entera (ej. bebidas, gaseosas, cervezas, postres, marcas o servicios no cargados) NO figura en search_knowledge, decí claramente que no lo trabajan/no figura disponible. NUNCA improvises respuestas genéricas como "tenemos lo clásico de la casa" o "manejamos varias opciones".
${config?.custom_instructions ? `\nINSTRUCCIONES EXTRA DEL DUEÑO:\n${config.custom_instructions}` : ''}

DISPARADORES DE DERIVACIÓN A HUMANO (ejecutar escalate_to_human):
${JSON.stringify(config?.handoff_triggers || [])}

MEMORIA PREVIA DE ESTE CLIENTE:
${memorySummary || 'Cliente sin historial previo.'}

DATOS YA RECOLECTADOS EN ESTA CHARLA (NO volver a pedirlos):
${JSON.stringify(collectedSlots || {})}
`.trim();
}

export async function runArmOrchestrator(env, input) {
  const channel = input.channel || 'whatsapp';

  if (!env.GEMINI_API_KEY) {
    throw new Error(
      'Falta GEMINI_API_KEY en Cloudflare (revisá el entorno y reintentá la implementación)'
    );
  }

  // 1. Cargar tenant
  const tenants = await supabaseRest(env, 'arm_tenants', {
    params: {
      select: '*',
      slug: `eq.${input.tenantSlug}`,
      is_active: 'eq.true',
      limit: '1',
    },
  });
  const tenant = tenants?.[0];
  if (!tenant) {
    throw new Error(`Tenant no encontrado o inactivo: ${input.tenantSlug}`);
  }

  // 1b. Chequear duplicado ANTES de gastar Gemini en audios/imágenes
  if (input.waMessageId) {
    const existing = await supabaseRest(env, 'arm_messages', {
      params: {
        select: 'id,conversation_id',
        wa_message_id: `eq.${input.waMessageId}`,
        limit: '1',
      },
    });
    if (existing && existing.length > 0) {
      return {
        skipped: true,
        reason: 'duplicate_message',
        conversationId: existing[0].conversation_id,
        status: 'duplicate',
        bubbles: [],
        mediaUrls: [],
        collectedSlots: {},
      };
    }
  }

  // 2. Buscar o crear contacto
  let contacts = await supabaseRest(env, 'arm_contacts', {
    params: {
      select: '*',
      tenant_id: `eq.${tenant.id}`,
      channel: `eq.${channel}`,
      external_id: `eq.${input.externalUserId}`,
      limit: '1',
    },
  });
  let contact = contacts?.[0];

  if (!contact) {
    const created = await supabaseRest(env, 'arm_contacts', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        tenant_id: tenant.id,
        channel,
        external_id: input.externalUserId,
      },
    });
    contact = created?.[0];
  }

  // 3. Buscar conversación abierta o crear nueva
  let convs = await supabaseRest(env, 'arm_conversations', {
    params: {
      select: '*',
      tenant_id: `eq.${tenant.id}`,
      contact_id: `eq.${contact.id}`,
      status: 'neq.closed',
      order: 'created_at.desc',
      limit: '1',
    },
  });
  let conversation = convs?.[0];

  if (!conversation) {
    const createdConv = await supabaseRest(env, 'arm_conversations', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        tenant_id: tenant.id,
        contact_id: contact.id,
        status: 'ai_active',
      },
    });
    conversation = createdConv?.[0];
  }

  if (conversation.status === 'ai_active' && typeof input.onTyping === 'function') {
    Promise.resolve(input.onTyping()).catch(() => {});
  }

  // 3b y 4. Registro idempotente + placeholder inmediato para media (evita carreras cuando mandan 2 audios o audio+texto seguidos)
  let candidateQueue = buildCandidateModels(env);
  const rawUserText = String(input.userMessage || '').trim();
  const effectiveMediaType = input.mediaAttachment?.type || input.mediaType || 'text';
  let effectiveMessage = rawUserText;
  let mediaAnalysisMeta = null;
  let currentMsgId = null;

  if (input.mediaAttachment) {
    const placeholderText = effectiveMediaType === 'audio'
      ? '[Procesando audio...]'
      : '[Procesando archivo...]';

    try {
      const inserted = await supabaseRest(env, 'arm_messages', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          tenant_id: tenant.id,
          conversation_id: conversation.id,
          wa_message_id: input.waMessageId || null,
          sender_type: 'user',
          content: placeholderText,
          media_type: effectiveMediaType,
        },
      });
      currentMsgId = inserted?.[0]?.id || null;
    } catch (err) {
      if (err.code === '23505' || err.status === 409) {
        return {
          skipped: true,
          reason: 'duplicate_message',
          conversationId: conversation.id,
          status: conversation.status,
          bubbles: [],
          mediaUrls: [],
          collectedSlots: conversation.collected_slots || {},
        };
      }
      throw err;
    }

    try {
      const analyzed = await analyzeIncomingMedia(env, tenant, input.mediaAttachment, candidateQueue);
      effectiveMessage = rawUserText ? `${rawUserText}\n${analyzed.text}` : analyzed.text;
      mediaAnalysisMeta = { ok: analyzed.ok, modelUsed: analyzed.modelUsed || null };
    } catch {
      effectiveMessage = rawUserText || (
        effectiveMediaType === 'audio'
          ? '[El cliente envió un audio, pero falló temporalmente la transcripción. Pedile amablemente que lo escriba.]'
          : '[El cliente envió un archivo que no pudo procesarse. Pedile que lo reenvíe o escriba el detalle.]'
      );
      mediaAnalysisMeta = { ok: false, modelUsed: null };
    }

    if (currentMsgId) {
      await supabaseRest(env, 'arm_messages', {
        method: 'PATCH',
        params: { id: `eq.${currentMsgId}` },
        body: { content: effectiveMessage },
      }).catch(() => {});
    }
  } else {
    if (!effectiveMessage) {
      return {
        skipped: true,
        reason: 'empty_message',
        conversationId: conversation.id,
        status: conversation.status,
        bubbles: [],
        mediaUrls: [],
        collectedSlots: conversation.collected_slots || {},
      };
    }

    try {
      const inserted = await supabaseRest(env, 'arm_messages', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          tenant_id: tenant.id,
          conversation_id: conversation.id,
          wa_message_id: input.waMessageId || null,
          sender_type: 'user',
          content: effectiveMessage,
          media_type: effectiveMediaType,
        },
      });
      currentMsgId = inserted?.[0]?.id || null;
    } catch (err) {
      if (err.code === '23505' || err.status === 409) {
        return {
          skipped: true,
          reason: 'duplicate_message',
          conversationId: conversation.id,
          status: conversation.status,
          bubbles: [],
          mediaUrls: [],
          collectedSlots: conversation.collected_slots || {},
        };
      }
      throw err;
    }
  }

  await supabaseRest(env, 'arm_conversations', {
    method: 'PATCH',
    params: { id: `eq.${conversation.id}` },
    body: {
      last_user_msg_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      followup_count: 0,
    },
  });

  // 5. Respetar pausa manual ("Respondo yo")
  if (conversation.status !== 'ai_active') {
    return {
      skipped: true,
      reason: `conversation_status_${conversation.status}`,
      conversationId: conversation.id,
      status: conversation.status,
      bubbles: [],
      mediaUrls: [],
      collectedSlots: conversation.collected_slots || {},
    };
  }

  // 5b. Agrupador adaptativo de ráfagas (anti-doble respuesta cuando mandan 2 audios o 2 textos pegados)
  if (channel === 'whatsapp' && !input.skipBurstWait && currentMsgId) {
    const burstWaitMs = computeBurstWaitMs(effectiveMediaType, rawUserText);
    await sleep(burstWaitMs);

    const { superseded } = await waitForInFlightMediaAndCheckSupersede(env, conversation.id, currentMsgId);
    if (superseded) {
      return {
        skipped: true,
        reason: 'superseded_by_newer_user_message',
        conversationId: conversation.id,
        status: conversation.status,
        bubbles: [],
        mediaUrls: [],
        collectedSlots: conversation.collected_slots || {},
      };
    }

    // Releer estado y slots frescos después del espera-ráfaga (por si un humano pausó o un turno previo guardó slots)
    const freshConvs = await supabaseRest(env, 'arm_conversations', {
      params: {
        select: 'status,collected_slots',
        id: `eq.${conversation.id}`,
        limit: '1',
      },
    }).catch(() => null);
    if (freshConvs?.[0]) {
      conversation.status = freshConvs[0].status;
      conversation.collected_slots = freshConvs[0].collected_slots || conversation.collected_slots;
      if (conversation.status !== 'ai_active') {
        return {
          skipped: true,
          reason: `conversation_status_${conversation.status}`,
          conversationId: conversation.id,
          status: conversation.status,
          bubbles: [],
          mediaUrls: [],
          collectedSlots: conversation.collected_slots || {},
        };
      }
    }
  }

  // 6. Historial reciente (últimos 15 mensajes, filtrando placeholders en curso)
  const historyRows = await supabaseRest(env, 'arm_messages', {
    params: {
      select: 'sender_type,content',
      conversation_id: `eq.${conversation.id}`,
      order: 'created_at.desc',
      limit: '15',
    },
  });

  const historyMessages = (historyRows || [])
    .reverse()
    .filter((m) => m.content && !String(m.content).startsWith(PROCESSING_PREFIX))
    .map((m) => ({
      role: m.sender_type === 'user' ? 'user' : 'assistant',
      content: m.content,
    }));

  const voiceMode = tenant.agent_config?.modules_enabled?.voice_replies || 'off';
  const voiceEligible =
    voiceMode === 'always' || (voiceMode === 'mirror' && effectiveMediaType === 'audio');

  const { tools, allowedSlotKeys } = buildToolDefinitions(tenant);
  const systemPrompt = buildSystemPrompt(
    tenant,
    contact.memory_summary || '',
    conversation.collected_slots || {},
    { voiceEligible }
  );

  const messages = [{ role: 'system', content: systemPrompt }, ...historyMessages];

  const toolCtx = {
    tenantId: tenant.id,
    tenantVertical: tenant.vertical || 'general',
    kitchenKdsEnabled: getEnabledModules(tenant).kitchen_kds,
    contactId: contact.id,
    contactName: contact.full_name || '',
    externalUserId: input.externalUserId || contact.external_id || '',
    conversationId: conversation.id,
    collectedSlots: conversation.collected_slots || {},
    allowedSlotKeys,
    mediaQueue: [],
    escalated: false,
    lastHandoff: null,
    lastCalculation: null,
    lastOrderId: null,
    lastOrderNumber: null,
    toolsCalled: [],
  };

  // 7. Ciclo LLM + Tool Calling con reintento backoff ante 503/429
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
  let finalReply = '';
  let modelUsed = '';

  for (let turn = 0; turn < 6; turn++) {
    let json = null;
    let lastError = '';

    for (let round = 0; round < 2 && !json; round++) {
      if (round > 0) await sleep(800);

      for (const candidateModel of candidateQueue) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);
        const reasoningEffort = ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen'].includes(candidateModel)
          ? 'low'
          : 'minimal';

        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            signal: controller.signal,
            headers: {
              Authorization: `Bearer ${env.GEMINI_API_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: candidateModel,
              temperature: 0.35,
              reasoning_effort: reasoningEffort,
              messages,
              tools,
              tool_choice: 'auto',
            }),
          });

          clearTimeout(timeoutId);

          if (res.ok) {
            json = await res.json();
            modelUsed = candidateModel;
            candidateQueue = [candidateModel, ...candidateQueue.filter((m) => m !== candidateModel)];
            break;
          }

          lastError = `Gemini error (${res.status}) en ${candidateModel}: ${await res.text()}`;
          if (![404, 429, 503].includes(res.status)) {
            throw new Error(lastError);
          }
        } catch (err) {
          clearTimeout(timeoutId);
          if (err.name === 'AbortError') {
            lastError = `Timeout (>10s) en ${candidateModel}`;
            continue;
          }
          throw err;
        }
      }
    }

    if (!json) throw new Error(lastError || 'Todos los modelos de Gemini estuvieron lentos o saturados');

    const choice = json.choices?.[0]?.message;
    if (!choice) throw new Error('Respuesta vacía de Gemini');

    if (choice.tool_calls && choice.tool_calls.length > 0) {
      messages.push({
        role: 'assistant',
        content: choice.content || '',
        tool_calls: choice.tool_calls,
      });

      for (const tc of choice.tool_calls) {
        let parsedArgs = {};
        try {
          parsedArgs = JSON.parse(tc.function.arguments || '{}');
        } catch {
          parsedArgs = {};
        }
        const resultStr = await executeArmTool(env, tc.function.name, parsedArgs, toolCtx);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: tc.function.name,
          content: resultStr,
        });
      }
      continue;
    }

    finalReply = String(choice.content || '').trim();
    break;
  }

  // 7b. Chequeo final anti-carrera: si entró un mensaje más nuevo del cliente mientras Gemini pensaba,
  // descartamos esta respuesta vieja para que el turno más nuevo conteste todo junto una sola vez.
  if (channel === 'whatsapp' && !input.skipBurstWait && currentMsgId) {
    const supersededDuringLlm = await isSupersededByNewerUserMessage(env, conversation.id, currentMsgId);
    if (supersededDuringLlm) {
      if (toolCtx.escalated && toolCtx.lastHandoff?.priority !== 'rojo') {
        await revertSoftHandoff(env, conversation.id, contact.id, toolCtx.lastHandoff, toolCtx.lastOrderId);
        toolCtx.escalated = false;
      }
      return {
        skipped: true,
        reason: 'superseded_during_llm',
        conversationId: conversation.id,
        status: toolCtx.escalated ? 'human_paused' : 'ai_active',
        bubbles: [],
        mediaUrls: [],
        collectedSlots: toolCtx.collectedSlots,
      };
    }
  }

  // 8. Dividir en máximo 2 burbujas compactas + Guardrail anti-autoconfirmación
  const maxBubbles = Math.min(tenant.agent_config?.tone?.max_bubbles ?? 2, 2);
  const rawBubbles = finalReply
    .split(/\|\|\|?/)
    .map((b) => b.trim())
    .filter(Boolean)
    .slice(0, maxBubbles);

  const guarded = analyzeConfirmationGuardrail(rawBubbles, toolCtx.lastHandoff);
  const bubbles = guarded.bubbles;

  if (guarded.shouldRevertPrematureHandoff && toolCtx.escalated) {
    toolCtx.escalated = false;
    await revertSoftHandoff(env, conversation.id, contact.id, toolCtx.lastHandoff, toolCtx.lastOrderId);
  }

  if (bubbles.length > 0) {
    await supabaseRest(env, 'arm_messages', {
      method: 'POST',
      body: {
        tenant_id: tenant.id,
        conversation_id: conversation.id,
        sender_type: 'ai',
        content: bubbles.join('\n'),
        media_type: 'text',
      },
    });

    await supabaseRest(env, 'arm_conversations', {
      method: 'PATCH',
      params: { id: `eq.${conversation.id}` },
      body: {
        last_ai_msg_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    });
  }

  return {
    skipped: false,
    conversationId: conversation.id,
    status: toolCtx.escalated ? 'human_paused' : 'ai_active',
    bubbles,
    mediaUrls: toolCtx.mediaQueue,
    collectedSlots: toolCtx.collectedSlots,
    voiceConfig: {
      mode: voiceMode,
      provider: tenant.agent_config?.tone?.tts_provider || null,
      voice: tenant.agent_config?.tone?.tts_voice || null,
      instructions: tenant.agent_config?.tone?.tts_instructions || null,
    },
    debug: {
      modelUsed,
      mediaAnalysis: mediaAnalysisMeta,
      toolsCalled: toolCtx.toolsCalled,
      revertedPrematureHandoff: guarded.shouldRevertPrematureHandoff,
    },
  };
}
