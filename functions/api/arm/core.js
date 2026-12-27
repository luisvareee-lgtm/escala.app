// Motor ARM Core v1 - Cloudflare Pages Functions (Gemini API + Fallback + Debug de Tools)

const ARM_TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'search_knowledge',
      description:
        'Busca productos, precios reales, stock, precios mayoristas y políticas (fletes, pagos, horarios) en la base oficial del negocio. INVOCALA OBLIGATORIAMENTE antes de dar cualquier precio, stock o condición de entrega.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'Palabra clave a buscar (ej: cemento, arena, ladrillo, flete, pago). Dejar vacío "" para listar todo el catálogo y políticas.',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_slots',
      description:
        'Guarda en la base de datos los datos que el cliente informó (tipo_cliente, zona_entrega, lista_o_cantidad, nombre) y actualiza su etapa CRM. INVOCALA SIEMPRE que el cliente aporte cualquier dato nuevo.',
      parameters: {
        type: 'object',
        properties: {
          tipo_cliente: {
            type: 'string',
            description: 'Si es particular, obra, albañil, constructora o mayorista.',
          },
          zona_entrega: {
            type: 'string',
            description: 'Localidad de entrega o si retira por el local.',
          },
          lista_o_cantidad: {
            type: 'string',
            description: 'Resumen de materiales y cantidades solicitadas.',
          },
          notas_adicionales: {
            type: 'string',
            description: 'Cualquier otro dato útil del cliente.',
          },
          customer_name: {
            type: 'string',
            description: 'Nombre del cliente si lo mencionó.',
          },
          funnel_stage: {
            type: 'string',
            enum: ['nuevo', 'calificando', 'cotizado', 'derivado', 'vendido', 'frio'],
          },
          smart_tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Etiquetas cortas para CRM (ej: ["obra", "burzaco", "cemento"]).',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_verified_media',
      description:
        'Marca fotos verificadas de un producto existente en la base para enviarlas al cliente. Nunca inventes URLs.',
      parameters: {
        type: 'object',
        properties: {
          external_sku_id: {
            type: 'string',
            description: 'Código external_sku_id devuelto por search_knowledge (ej: CEM-50KG).',
          },
        },
        required: ['external_sku_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'escalate_to_human',
      description:
        'Pausa la IA en esta conversación y crea la alerta real para el dueño/vendedor humano. INVOCALA OBLIGATORIAMENTE ante reclamos, pedidos grandes, descuentos fuera de lista, comprobantes o dudas fuera de la base.',
      parameters: {
        type: 'object',
        properties: {
          priority: {
            type: 'string',
            enum: ['rojo', 'amarillo'],
          },
          reason: {
            type: 'string',
            description: 'Motivo corto de la derivación (ej: reclamo_entrega, pedido_grande).',
          },
          summary_3_lines: {
            type: 'string',
            description:
              'Resumen concreto en máximo 3 líneas para el dueño: quién es, qué necesita y por qué se deriva.',
          },
        },
        required: ['priority', 'reason', 'summary_3_lines'],
      },
    },
  },
];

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
      limit: '10',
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
        message: 'No se encontraron ítems exactos en la base. Probá con query "" para ver todo o NO inventes precios.',
      });
    }
    return JSON.stringify({ found: true, items });
  }

  if (toolName === 'update_slots') {
    const incomingSlots = {};
    for (const key of ['tipo_cliente', 'zona_entrega', 'lista_o_cantidad', 'notas_adicionales']) {
      if (args[key]) incomingSlots[key] = args[key];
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
    if (args.customer_name) contactUpdate.full_name = args.customer_name;
    if (args.tipo_cliente) contactUpdate.customer_type = args.tipo_cliente;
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

  if (toolName === 'escalate_to_human') {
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

    await supabaseRest(env, 'arm_handoff_events', {
      method: 'POST',
      body: {
        tenant_id: ctx.tenantId,
        conversation_id: ctx.conversationId,
        priority: args.priority === 'rojo' ? 'rojo' : 'amarillo',
        reason: String(args.reason || 'derivacion_agente'),
        summary_3_lines: String(args.summary_3_lines || ''),
      },
    });

    return JSON.stringify({
      ok: true,
      status: 'human_paused',
      instruction:
        'Derivación registrada con éxito. Ahora despedite amablemente avisando que ya pasaste el caso con el resumen a un asesor del equipo.',
    });
  }

  return JSON.stringify({ error: `Herramienta desconocida: ${toolName}` });
}

function buildSystemPrompt(tenantName, config, memorySummary, collectedSlots) {
  const maxBubbles = config?.tone?.max_bubbles ?? 3;

  return `
Sos ${config?.assistant_name || 'el asistente'}, ${config?.assistant_role || 'asesor comercial'} de "${tenantName}".

TONO Y FORMATO:
- Dialecto: ${config?.tone?.dialect || 'es-AR'} (voseo: ${config?.tone?.voseo ? 'SÍ' : 'NO'}).
- Estilo: ${config?.tone?.style || 'cercano, claro y humano'}.
- Escribí como una persona real en WhatsApp: mensajes breves, naturales, sin bloques largos ni menús numerados.
- Dividí tu respuesta en 1 a ${maxBubbles} burbujas cortas separándolas EXACTAMENTE con "|||" (sin comillas).

USO OBLIGATORIO DE HERRAMIENTAS (NO SIMULAR ACCIONES EN TEXTO):
1. SIEMPRE que el cliente mencione tipo de compra, zona, materiales o cantidades, debés ejecutar primero la herramienta "update_slots" en este mismo turno.
2. SIEMPRE que necesites cotizar, revisar precios mayoristas, stock o fletes, debés ejecutar primero "search_knowledge" (podés llamarla con query "" para ver todo el catálogo y la política de fletes). NUNCA inventes precios ni condiciones.
3. NUNCA le digas al cliente "te derivo / te paso con un vendedor humano" si NO ejecutaste primero la herramienta "escalate_to_human". Si el caso cumple un handoff_trigger, ejecutá "escalate_to_human" ANTES de escribir tu respuesta final.

HORARIOS DEL NEGOCIO:
${JSON.stringify(config?.business_hours || {})}

REGLAS DE CALIFICACIÓN (CRÍTICO):
${JSON.stringify(config?.qualification || {})}
- Si ask_before_price es true y faltan datos de required_slots, preguntá máximo 1 o 2 datos de forma amable ANTES de dar una cotización final.
- Cuando ya tengas los datos requeridos (tipo_cliente, zona_entrega y lista_o_cantidad), consultá "search_knowledge", calculá el presupuesto real aplicando precio_mayorista si corresponde e informá si aplica flete sin cargo.

REGLAS ANTI-ALUCINACIÓN (INQUEBRANTABLES):
${JSON.stringify(config?.guardrails || {})}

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
      'Falta GEMINI_API_KEY en Cloudflare (revisá el entorno Vista previa y reintentá la implementación)'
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

  // 4. Guardar mensaje entrante (idempotente)
  try {
    await supabaseRest(env, 'arm_messages', {
      method: 'POST',
      body: {
        tenant_id: tenant.id,
        conversation_id: conversation.id,
        wa_message_id: input.waMessageId || null,
        sender_type: 'user',
        content: input.userMessage,
        media_type: 'text',
      },
    });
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

  await supabaseRest(env, 'arm_conversations', {
    method: 'PATCH',
    params: { id: `eq.${conversation.id}` },
    body: {
      last_user_msg_at: new Date().toISOString(),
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

  // 6. Historial reciente (últimos 15 mensajes)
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
    .filter((m) => m.content)
    .map((m) => ({
      role: m.sender_type === 'user' ? 'user' : 'assistant',
      content: m.content,
    }));

  const systemPrompt = buildSystemPrompt(
    tenant.name,
    tenant.agent_config || {},
    contact.memory_summary || '',
    conversation.collected_slots || {}
  );

  const messages = [{ role: 'system', content: systemPrompt }, ...historyMessages];

  const toolCtx = {
    tenantId: tenant.id,
    contactId: contact.id,
    conversationId: conversation.id,
    collectedSlots: conversation.collected_slots || {},
    mediaQueue: [],
    escalated: false,
    toolsCalled: [],
  };

  // 7. Ciclo LLM + Tool Calling rápido (reasoning minimal + timeout 12s + fallback sticky)
  const rawModel = (env.ARM_LLM_MODEL || '').trim();
  const primaryModel = rawModel && !rawModel.includes('/') ? rawModel : 'gemini-3.5-flash-lite';
  let candidateQueue = [...new Set([primaryModel, 'gemini-3.5-flash-lite', 'gemini-helium', 'gemini-3.6-flash'])];
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

  let finalReply = '';
  let modelUsed = '';

  for (let turn = 0; turn < 5; turn++) {
    let json = null;
    let lastError = '';

    for (const candidateModel of candidateQueue) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);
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
            temperature: 0.2,
            reasoning_effort: reasoningEffort,
            messages,
            tools: ARM_TOOL_DEFINITIONS,
            tool_choice: 'auto',
          }),
        });

        clearTimeout(timeoutId);

        if (res.ok) {
          json = await res.json();
          modelUsed = candidateModel;
          // Deja primero el modelo que respondió bien para las siguientes rondas
          candidateQueue = [candidateModel, ...candidateQueue.filter((m) => m !== candidateModel)];
          break;
        }

        lastError = `Gemini error (${res.status}) en ${candidateModel}: ${await res.text()}`;
        if (res.status !== 503 && res.status !== 429) {
          throw new Error(lastError);
        }
      } catch (err) {
        clearTimeout(timeoutId);
        if (err.name === 'AbortError') {
          lastError = `Timeout (>12s) en ${candidateModel}`;
          continue;
        }
        throw err;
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

  // 8. Dividir en burbujas cortas y guardar respuesta
  const maxBubbles = tenant.agent_config?.tone?.max_bubbles ?? 3;
  const bubbles = finalReply
    .split('|||')
    .map((b) => b.trim())
    .filter(Boolean)
    .slice(0, maxBubbles);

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
      body: { last_ai_msg_at: new Date().toISOString() },
    });
  }

  return {
    skipped: false,
    conversationId: conversation.id,
    status: toolCtx.escalated ? 'human_paused' : 'ai_active',
    bubbles,
    mediaUrls: toolCtx.mediaQueue,
    collectedSlots: toolCtx.collectedSlots,
    debug: {
      modelUsed,
      toolsCalled: toolCtx.toolsCalled,
    },
  };
}
