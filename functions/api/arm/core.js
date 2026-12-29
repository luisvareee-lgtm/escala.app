// Motor ARM Core v2.9 (Agenda Auto-Picker + Zero Silence) - Audios rápidos (sin doble debounce) + Agenda real (arm_appointments) + Intake Veterinaria + Comandas (arm_orders)
import {
  buildVerticalPromptSection,
  getVerticalProfile,
  getEnabledModules,
  analyzeConfirmationGuardrail,
} from './vertical-profiles.js';
import {
  VET_INTAKE_SYSTEM_PROMPT,
  checkWeightSanity,
  inferPetSize,
} from './vet_intake.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PROCESSING_PREFIX = '[Procesando ';
const APPOINTMENT_VERTICALS = new Set(['veterinaria', 'estetica', 'servicios']);

const NON_AGENDA_RE = /gastron|pizz|rotis|empanad|restaur|corral|ferret|bazar|hogar|mayorist/i;
const AGENDA_HINT_RE = /veterin|peluq|canin|mascota|pet|estet|salud|odont|clinic|medic|consultor|servic|tecnic|taller/i;

function isAppointmentsEnabled(tenant) {
  if (!tenant) return false;
  const vertical = String(tenant.vertical || '').toLowerCase().trim();
  const nameAndSlug = `${tenant.name || ''} ${tenant.slug || ''}`;
  // Candado estricto: nunca activar en gastronomía, corralón ni bazar
  if (NON_AGENDA_RE.test(vertical) || (getEnabledModules(tenant)?.kitchen_kds === true)) return false;
  if (APPOINTMENT_VERTICALS.has(vertical)) return true;
  if (AGENDA_HINT_RE.test(vertical) || AGENDA_HINT_RE.test(nameAndSlug)) return true;
  const rawMods = tenant.modules && typeof tenant.modules === 'object' ? tenant.modules : {};
  if (rawMods.appointments === true) return true;
  return tenant.agent_config?.modules_enabled?.appointments === true;
}

function isVetTenant(tenant) {
  if (!tenant) return false;
  const txt = `${tenant.vertical || ''} ${tenant.name || ''} ${tenant.slug || ''}`;
  return /veterin|peluq|canin|mascota|pet/i.test(txt);
}


// ===========================================================================
// AGENDA REAL: LECTURA DE DISPONIBILIDAD + LISTA INTERACTIVA DE WHATSAPP (v24)
// ===========================================================================
const AR_OFFSET_MS = -3 * 60 * 60 * 1000; // America/Argentina/Buenos_Aires (-03:00, sin DST)
const DAY_SHORT_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DAY_KEYS_MAP = [
  ['domingo', 'dom', 'sunday', 'sun', '0'],
  ['lunes', 'lun', 'monday', 'mon', '1'],
  ['martes', 'mar', 'tuesday', 'tue', '2'],
  ['miercoles', 'miércoles', 'mie', 'mié', 'wednesday', 'wed', '3'],
  ['jueves', 'jue', 'thursday', 'thu', '4'],
  ['viernes', 'vie', 'friday', 'fri', '5'],
  ['sabado', 'sábado', 'sab', 'sáb', 'saturday', 'sat', '6'],
];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toArgentinaDateParts(utcMs) {
  const shifted = new Date(utcMs + AR_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    dow: shifted.getUTCDay(), // 0=Dom ... 6=Sáb
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function makeArgentinaIso(year, month, day, hour, minute) {
  return `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:00-03:00`;
}

function parseTimeRangeList(val) {
  if (!val) return [];
  if (typeof val === 'string') {
    const low = val.toLowerCase();
    if (/cerrado|closed|off|no\s*abre|sin\s*atenci/.test(low)) return [];
    const ranges = [];
    const re = /(\d{1,2})(?::(\d{2}))?\s*(?:a|-|–|hasta)\s*(\d{1,2})(?::(\d{2}))?/gi;
    let m;
    while ((m = re.exec(val)) !== null) {
      const sh = Number(m[1]);
      const sm = Number(m[2] || 0);
      const eh = Number(m[3]);
      const em = Number(m[4] || 0);
      if (sh >= 0 && sh <= 23 && eh >= 0 && eh <= 24 && (eh * 60 + em) > (sh * 60 + sm)) {
        ranges.push([sh * 60 + sm, eh * 60 + em]);
      }
    }
    return ranges;
  }
  if (typeof val === 'object') {
    if (val.closed === true || val.is_open === false || val.open === false) return [];
    if (typeof val.open === 'string' && typeof val.close === 'string') {
      return parseTimeRangeList(`${val.open}-${val.close}`);
    }
    if (typeof val.start === 'string' && typeof val.end === 'string') {
      return parseTimeRangeList(`${val.start}-${val.end}`);
    }
  }
  return [];
}

function getBusinessWindowsForDay(businessHours, dow) {
  const bh = businessHours && typeof businessHours === 'object' ? businessHours : {};
  const keysForDay = DAY_KEYS_MAP[dow] || [];

  // 1. Buscar clave directa por día en business_hours o business_hours.schedule / days
  const containers = [bh, bh.schedule, bh.days, bh.hours].filter((c) => c && typeof c === 'object');
  for (const obj of containers) {
    for (const [k, v] of Object.entries(obj)) {
      const normK = String(k || '').toLowerCase().trim();
      if (keysForDay.includes(normK)) {
        return parseTimeRangeList(v);
      }
    }
  }

  // 2. Buscar texto general tipo "Lunes a Viernes 9 a 18, Sábados 9 a 13"
  const rawSummary = String(bh.summary || bh.text || bh.label || '').trim();
  if (rawSummary) {
    const parsed = parseTimeRangeList(rawSummary);
    if (parsed.length > 0) {
      if (dow === 0 && !/domingo/i.test(rawSummary)) return [];
      return parsed;
    }
  }

  // 3. Fallback sensato para comercios en Argentina (Lun-Vie 9-19, Sáb 9-14, Dom cerrado)
  if (dow === 0) return [];
  if (dow === 6) return [[9 * 60, 14 * 60]];
  return [[9 * 60, 19 * 60]];
}

function computeAvailableSlots(tenant, bookedAppointments, { daysAhead = 4, durationMin = 60, preferredPeriod = 'any', maxSlots = 10 } = {}) {
  const bh = tenant?.agent_config?.business_hours || {};
  const safeDuration = Math.min(180, Math.max(20, Math.round(Number(durationMin) || 60)));
  const stepMin = safeDuration >= 60 ? 60 : (safeDuration >= 45 ? 45 : 30);
  const safeDays = Math.min(7, Math.max(1, Math.round(Number(daysAhead) || 4)));
  const safeMax = Math.min(10, Math.max(1, Math.round(Number(maxSlots) || 10)));

  const nowMs = Date.now();
  const minStartMs = nowMs + 45 * 60 * 1000; // al menos 45 min de anticipación
  const activeBooked = (bookedAppointments || [])
    .filter((ap) => ap && ap.status !== 'cancelled' && ap.status !== 'no_show' && ap.starts_at)
    .map((ap) => {
      const s = new Date(ap.starts_at).getTime();
      const e = s + (Number(ap.duration_min || 30) * 60000);
      return { s, e };
    })
    .filter((b) => Number.isFinite(b.s));

  const slots = [];
  const todayAr = toArgentinaDateParts(nowMs);
  const baseMiddayUtc = Date.UTC(todayAr.year, todayAr.month - 1, todayAr.day, 15, 0, 0); // mediodía AR

  for (let d = 0; d < safeDays && slots.length < safeMax; d++) {
    const dayParts = toArgentinaDateParts(baseMiddayUtc + d * 86400000);
    const windows = getBusinessWindowsForDay(bh, dayParts.dow);
    if (windows.length === 0) continue;

    const dayLabel = `${DAY_SHORT_ES[dayParts.dow]} ${pad2(dayParts.day)}/${pad2(dayParts.month)}`;
    let perDayCount = 0;
    const perDayCap = safeDays <= 2 ? 6 : 4; // repartir opciones en varios días

    for (const [startMin, endMin] of windows) {
      for (let m = startMin; m + safeDuration <= endMin; m += stepMin) {
        if (slots.length >= safeMax || perDayCount >= perDayCap) break;

        const hh = Math.floor(m / 60);
        const mm = m % 60;
        if (preferredPeriod === 'manana' && hh >= 13) continue;
        if (preferredPeriod === 'tarde' && hh < 13) continue;

        const iso = makeArgentinaIso(dayParts.year, dayParts.month, dayParts.day, hh, mm);
        const slotStartMs = new Date(iso).getTime();
        const slotEndMs = slotStartMs + safeDuration * 60000;

        if (slotStartMs < minStartMs) continue;
        const collides = activeBooked.some((b) => slotStartMs < b.e && slotEndMs > b.s);
        if (collides) continue;

        slots.push({
          id: `slot|${iso}`,
          starts_at_iso: iso,
          day_label: dayLabel,
          time_label: `${pad2(hh)}:${pad2(mm)} hs`,
          description: `${dayLabel} · Disponible (${safeDuration} min)`,
        });
        perDayCount++;
      }
    }
  }

  return slots;
}

function buildWhatsAppSlotsInteractive(tenantName, serviceLabel, slots) {
  if (!Array.isArray(slots) || slots.length === 0) return null;
  const limited = slots.slice(0, 10);

  const byDay = new Map();
  for (const s of limited) {
    if (!byDay.has(s.day_label)) byDay.set(s.day_label, []);
    byDay.get(s.day_label).push({
      id: String(s.id).slice(0, 200),
      title: String(s.time_label).slice(0, 24),
      description: String(s.description || 'Disponible').slice(0, 72),
    });
  }

  const sections = [];
  for (const [dayTitle, rows] of byDay.entries()) {
    sections.push({
      title: String(dayTitle).slice(0, 24),
      rows,
    });
  }

  const cleanService = String(serviceLabel || '').trim();
  const bodyText = cleanService
    ? `Tocá el botón para elegir el horario de ${cleanService} en ${tenantName}:`
    : `Tocá el botón para elegir el día y horario que mejor te quede en ${tenantName}:`;

  return {
    type: 'list',
    header: { type: 'text', text: 'Horarios disponibles' },
    body: { text: bodyText.slice(0, 1000) },
    footer: { text: 'Confirmación instantánea en agenda' },
    action: {
      button: 'Elegir horario',
      sections,
    },
  };
}

function buildCandidateModels(env) {
  const rawModel = (env.ARM_LLM_MODEL || '').trim();
  const primaryModel = rawModel && !rawModel.includes('/') ? rawModel : 'gemini-2.5-flash-lite';
  return [...new Set([primaryModel, 'gemini-2.5-flash-lite', 'gemini-2.5-flash'])].slice(0, 2);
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
  // v2.6: tiempos reducidos para no desperdiciar ventana de Cloudflare en audios
  if (mediaType === 'audio') return 600;
  if (mediaType && mediaType !== 'text') return 800;
  const len = String(rawText || '').trim().length;
  if (len <= 45) return 1800;
  return 900;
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
      'Estado vigente y actualizado del pedido o consulta del cliente. Reemplazar completo cuando el cliente corrige cantidades.',
  };
  slotProperties.notas_adicionales = {
    type: 'string',
    description: 'Cualquier otro dato útil o preferencia que haya mencionado el cliente.',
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

  // Herramienta exclusiva de Gastronomía (Comandas /arm-cocina)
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

  // Herramienta exclusiva de Agenda (/arm-agenda): SOLO Veterinaria, Estética/Salud y Servicios Técnicos
  const hasAppointments = isAppointmentsEnabled(tenant);
  if (hasAppointments) {
    const isVet = isVetTenant(tenant);
    const apProps = {
      customer_name: { type: 'string', description: 'Nombre del cliente/tutor.' },
      service_title: { type: 'string', description: 'Servicio exacto (ej: Baño y corte, Consulta clínica, Vacuna).' },
      starts_at_iso: {
        type: 'string',
        description: 'Fecha y hora exacta en formato ISO 8601 con zona Argentina -03:00 (ej: 2026-12-30T16:30:00-03:00).',
      },
      duration_min: { type: 'number', description: 'Duración estimada en minutos (30, 45, 60 o 90).' },
      notes: { type: 'string', description: 'Observaciones adicionales.' },
    };

    if (isVet) {
      apProps.pet_name = { type: 'string', description: 'Nombre de la mascota.' };
      apProps.pet_breed = { type: 'string', description: 'Raza o especie (ej: Bulldog francés, Mestizo, Gato).' };
      apProps.pet_weight_kg = { type: 'number', description: 'Peso aproximado en kg.' };
      apProps.needs_muzzle = { type: 'boolean', description: 'true si usa bozal o es reactivo/nervioso, false si es tranquilo.' };
      apProps.is_first_visit = { type: 'boolean', description: 'true si es primera vez, false si ya vino antes.' };
      apProps.special_notes = { type: 'string', description: 'Nudos, piel sensible, vacunas o indicaciones especiales.' };
      apProps.weight_confirmed_by_user = { type: 'boolean', description: 'true solo si ya repreguntaste y el cliente reconfirmó un peso atípico.' };
    }

    tools.push({
      type: 'function',
      function: {
        name: 'get_available_slots',
        description:
          'Consulta la agenda REAL del negocio (/arm-agenda) y devuelve horarios libres según días y horarios de atención, enviando además un botón interactivo "Elegir horario" por WhatsApp. INVOCALA OBLIGATORIAMENTE antes de proponer días u horarios al cliente. NUNCA inventes disponibilidad.',
        parameters: {
          type: 'object',
          properties: {
            service_title: { type: 'string', description: 'Servicio solicitado (ej: Baño y corte, Consulta).' },
            duration_min: { type: 'number', description: 'Duración estimada en minutos (30, 45, 60 o 90).' },
            days_ahead: { type: 'number', description: 'Cantidad de días hacia adelante a consultar (por defecto 4, máx 7).' },
            preferred_period: {
              type: 'string',
              enum: ['any', 'manana', 'tarde'],
              description: 'Filtrar por mañana (<13hs), tarde (>=13hs) o cualquiera (any).',
            },
          },
          required: [],
        },
      },
    });

    tools.push({
      type: 'function',
      function: {
        name: 'book_appointment',
        description:
          'Guarda un turno o visita REAL en la agenda del negocio (/arm-agenda) y verifica disponibilidad horaria. INVOCALA OBLIGATORIAMENTE cuando el cliente haya confirmado día, hora y los datos mínimos del servicio. NUNCA digas que quedó agendado sin invocar esta herramienta primero. Si devuelve ok:true, NO llames escalate_to_human.',
        parameters: {
          type: 'object',
          properties: apProps,
          required: ['customer_name', 'service_title', 'starts_at_iso'],
        },
      },
    });
  }

  tools.push({
    type: 'function',
    function: {
      name: 'escalate_to_human',
      description:
        'Pausa la IA en esta conversación y dispara la alerta real al dueño/local. Úsala para urgencias, reclamos o comprobantes de pago. Si el negocio tiene book_appointment activo y el turno ya quedó guardado en agenda, NO invoques escalate_to_human.',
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

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);

  try {
    const res = await fetch(`${baseUrl}/rest/v1/${table}${queryStr}`, {
      method,
      signal: controller.signal,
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
  } finally {
    clearTimeout(timer);
  }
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
  for (let attempt = 0; attempt < 4; attempt++) {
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
        return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 12000;
      });

      if (!hasPendingMedia) return { superseded: false };
      await sleep(750);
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
    ? `Transcribí con máxima fidelidad al español argentino este audio de WhatsApp enviado por un cliente a "${tenant.name}" (rubro: ${tenant.vertical || 'general'}). Respetá exactamente cantidades, productos, pesos, barrios y modismos locales sin inventar palabras. Si está vacío o es completamente inaudible, respondé exactamente "[AUDIO_INAUDIBLE]". Devolvé únicamente la transcripción.`
    : `Analizá esta imagen o documento enviado por WhatsApp a "${tenant.name}" (rubro: ${tenant.vertical || 'general'}).
1) Clasificá el tipo: LISTA_PEDIDO, COMPROBANTE_PAGO, PRODUCTO_O_RECLAMO, DOCUMENTO u OTRO.
2) Si es una lista (incluso manuscrita), transcribí cada ítem y cantidad con precisión.
3) Si es un comprobante de transferencia/pago, extraé: monto, fecha/hora, emisor, destinatario/CBU/alias y número de operación (recordando que el modo es "${guardrails.receipt_vision_mode || 'pre_validate_only'}": solo pre-validación, nunca confirmar acreditación).
4) Si es foto de un producto, rotura o problema, describí objetivamente lo visible.
No inventes texto borroso; marcá "[ilegible]" si algo no se distingue. Respondé en texto plano y conciso.`;

  for (const model of candidateQueue) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 7000);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    const genConfig = { temperature: 0.1 };
    if (/2\.5/.test(model)) {
      genConfig.thinkingConfig = { thinkingBudget: 0 };
    }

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
          generationConfig: genConfig,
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
          'No se encontraron ítems para esa búsqueda en el catálogo oficial. Si ya revisaste toda la base (query "") y esa categoría o producto no existe, decile claramente al cliente que no trabajan ese producto/categoría.',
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

  // NUEVA HERRAMIENTA v24: Leer disponibilidad real de arm_appointments + armar Lista Interactiva WhatsApp
  if (toolName === 'get_available_slots') {
    if (!ctx.appointmentsEnabled) {
      return JSON.stringify({ ok: false, note: 'El módulo de agenda no corresponde a este rubro.' });
    }

    const serviceTitle = String(args.service_title || ctx.collectedSlots?.pedido_actual || '').trim();
    const durationMin = Math.min(180, Math.max(20, Math.round(Number(args.duration_min) || 60)));
    const daysAhead = Math.min(7, Math.max(1, Math.round(Number(args.days_ahead) || 4)));
    const preferredPeriod = ['manana', 'tarde', 'any'].includes(args.preferred_period)
      ? args.preferred_period
      : 'any';

    const nowIso = new Date().toISOString();
    let booked = [];
    try {
      booked = (await supabaseRest(env, 'arm_appointments', {
        params: {
          select: 'id,starts_at,duration_min,status',
          tenant_id: `eq.${ctx.tenantId}`,
          starts_at: `gte.${nowIso}`,
          order: 'starts_at.asc',
          limit: '150',
        },
      })) || [];
    } catch (err) {
      console.error('Error leyendo arm_appointments:', err.message);
    }

    const slots = computeAvailableSlots(ctx.tenant, booked, {
      daysAhead,
      durationMin,
      preferredPeriod,
      maxSlots: 10,
    });

    if (slots.length === 0) {
      return JSON.stringify({
        ok: true,
        available_count: 0,
        slots: [],
        instruction: 'No hay horarios libres en esa ventana. Preguntale al cliente si prefiere probar otra franja o más días adelante.',
      });
    }

    ctx.interactivePayload = buildWhatsAppSlotsInteractive(ctx.tenant?.name || 'el local', serviceTitle, slots);

    return JSON.stringify({
      ok: true,
      available_count: slots.length,
      interactive_button_queued: true,
      slots: slots.map((s) => ({
        day: s.day_label,
        time: s.time_label,
        starts_at_iso: s.starts_at_iso,
      })),
      instruction:
        'Se enviará automáticamente el botón interactivo "Elegir horario" con estos turnos reales debajo de tu respuesta. Mencioná brevemente 2 o 3 opciones destacadas e invitá al cliente a tocar el botón "Elegir horario" (o decirte cuál prefiere). NO invoques escalate_to_human.',
    });
  }

  // NUEVA HERRAMIENTA v2.6: Agendamiento real en arm_appointments (solo rubros con agenda)
  if (toolName === 'book_appointment') {
    if (!ctx.appointmentsEnabled) {
      return JSON.stringify({
        ok: false,
        note: 'El módulo de agenda no corresponde a este rubro.',
      });
    }

    const isVet = isVetTenant(ctx.tenant);
    const customerName = String(args.customer_name || ctx.contactName || 'Cliente').trim().slice(0, 120);
    const serviceTitle = String(args.service_title || 'Turno').trim().slice(0, 140);
    const startsAtRaw = String(args.starts_at_iso || '').trim();
    const durationMin = Math.min(240, Math.max(15, Math.round(Number(args.duration_min) || 45)));

    const startMs = new Date(startsAtRaw).getTime();
    if (!Number.isFinite(startMs)) {
      return JSON.stringify({
        ok: false,
        error: 'Fecha/hora inválida. Enviá starts_at_iso en formato ISO 8601 con zona -03:00 (ej: 2026-12-30T16:30:00-03:00).',
      });
    }

    // Chequeo suave de peso atípico en Veterinaria antes de agendar
    const weightNum = Number(args.pet_weight_kg);
    const weightKg = Number.isFinite(weightNum) && weightNum > 0 ? weightNum : null;
    if (isVet && weightKg && args.weight_confirmed_by_user !== true) {
      const sanity = checkWeightSanity(args.pet_breed || serviceTitle, weightKg);
      if (!sanity.ok) {
        return JSON.stringify({
          ok: false,
          needs_weight_confirmation: true,
          warning: sanity.warning,
          instruction: 'NO agendes todavía: repreguntá con tacto al cliente si el peso es correcto o fue un error de tipeo/audio antes de cerrar el turno.',
        });
      }
    }

    const endMs = startMs + durationMin * 60000;
    const winFrom = new Date(startMs - 6 * 3600000).toISOString();
    const winTo = new Date(endMs + 6 * 3600000).toISOString();

    try {
      const nearby = (await supabaseRest(env, 'arm_appointments', {
        params: {
          select: 'id,customer_name,service_title,starts_at,duration_min,status',
          tenant_id: `eq.${ctx.tenantId}`,
          starts_at: `gte.${winFrom}`,
        },
      })) || [];

      const conflict = nearby.find((ap) => {
        if (ap.status === 'cancelled' || ap.status === 'no_show') return false;
        const s = new Date(ap.starts_at).getTime();
        const e = s + (Number(ap.duration_min || 30) * 60000);
        return startMs < e && endMs > s;
      });

      if (conflict) {
        return JSON.stringify({
          ok: false,
          conflict: true,
          message: `Esa franja ya está ocupada (${conflict.service_title}). Ofrecele al cliente otro horario cercano disponible.`,
        });
      }

      const nowIso = new Date().toISOString();
      const apRow = {
        tenant_id: ctx.tenantId,
        customer_name: customerName,
        customer_phone: ctx.externalUserId || null,
        service_title: serviceTitle,
        starts_at: new Date(startMs).toISOString(),
        duration_min: durationMin,
        status: 'confirmed',
        source: 'whatsapp',
        notes: String(args.notes || '').trim().slice(0, 400) || null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      if (isVet) {
        apRow.pet_name = String(args.pet_name || '').trim().slice(0, 80) || null;
        apRow.pet_breed = String(args.pet_breed || '').trim().slice(0, 80) || null;
        apRow.pet_weight_kg = weightKg;
        apRow.pet_size = inferPetSize(weightKg);
        apRow.needs_muzzle = typeof args.needs_muzzle === 'boolean' ? args.needs_muzzle : null;
        apRow.is_first_visit = typeof args.is_first_visit === 'boolean' ? args.is_first_visit : null;
        apRow.special_notes = String(args.special_notes || '').trim().slice(0, 300) || null;
        apRow.conversation_id = ctx.conversationId;
      }

      const created = await supabaseRest(env, 'arm_appointments', {
        method: 'POST',
        prefer: 'return=representation',
        body: apRow,
      });

      const saved = Array.isArray(created) ? created[0] : apRow;
      ctx.lastAppointmentId = saved?.id || null;
      ctx.interactivePayload = null;

      await supabaseRest(env, 'arm_contacts', {
        method: 'PATCH',
        params: { id: `eq.${ctx.contactId}` },
        body: { full_name: customerName, funnel_stage: 'vendido', last_interaction_at: nowIso },
      }).catch(() => {});

      return JSON.stringify({
        ok: true,
        appointment_id: saved?.id || null,
        starts_at: apRow.starts_at,
        instruction:
          'Turno guardado con éxito en la agenda real (/arm-agenda). Confirmale al cliente de forma clara día, hora y servicio. NO invoques escalate_to_human ni pauses el bot.',
      });
    } catch (err) {
      return JSON.stringify({
        ok: false,
        error: `No se pudo guardar en arm_appointments (${err.message}). Si faltan correr los SQL 006/007 en Supabase, avisá al equipo con escalate_to_human.`,
      });
    }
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

    // Candado v24: si el negocio tiene Agenda Real activa, PROHIBIDO pausar el bot para "confirmar turno"
    if (ctx.appointmentsEnabled && priority !== 'rojo' && /turno|agenda|horario|cita|peluquer/i.test(`${reason} ${summary}`)) {
      return JSON.stringify({
        ok: false,
        blocked: true,
        instruction: ctx.lastAppointmentId
          ? 'El turno YA quedó guardado en la agenda real (/arm-agenda). NO derives ni pauses el bot: simplemente confirmale día y hora al cliente.'
          : 'NO derives a humano para confirmar turnos. Usá "get_available_slots" para mostrar horarios reales con el botón interactivo, o "book_appointment" si el cliente ya eligió día y hora.',
      });
    }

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
  const hasAppointments = isAppointmentsEnabled(tenant);
  const isVet = isVetTenant(tenant);
  const verticalSection = buildVerticalPromptSection(tenant);

  const vetSection = isVet ? `\n${VET_INTAKE_SYSTEM_PROMPT}\n` : '';
  const agendaRule = hasAppointments
    ? '4. AGENDA REAL + BOTÓN INTERACTIVO ACTIVOS:\n   - ANTES de ofrecer días u horarios, llamá SIEMPRE a "get_available_slots" (nunca inventes horarios ni digas "te escriben para confirmar"). Eso envía automáticamente un botón "Elegir horario" en WhatsApp.\n   - Cuando el cliente toque un horario del botón (llega con [slot_iso:...]) o te confirme un día y hora concretos con los datos mínimos del servicio, llamá OBLIGATORIAMENTE a "book_appointment" usando ese starts_at_iso exacto.\n   - NUNCA digas "ya quedó agendado" sin haber recibido ok:true de "book_appointment", y NUNCA llames a "escalate_to_human" para agendar o confirmar turnos normales (solo para urgencias médicas/reclamos rojos).'
    : (hasKitchenKds
        ? '4. Cuando el cliente confirme explícitamente su pedido (después de ver el resumen y responder que sí), ejecutá primero "create_order" con el detalle exacto, dirección, forma de pago y total, y luego "escalate_to_human". NUNCA ejecutes "create_order" ni "escalate_to_human" en el mismo turno en que todavía preguntás si confirma.'
        : '4. NUNCA le digas al cliente que ya cerrás o pasás el pedido si NO ejecutaste "escalate_to_human". Y para pedidos o turnos, NO ejecutes "escalate_to_human" hasta que el cliente haya dicho explícitamente que confirma.');

  const voiceSection = voiceEligible
    ? `
MODO NOTA DE VOZ ACTIVO (CRÍTICO PARA SONAR HUMANO):
- El cliente espera una respuesta que se va a convertir en nota de voz real.
- Cuando respondas consultas generales, horarios, stock o 1 solo precio (sin links ni CBU):
  * Escribí UNA SOLA burbuja fluida (sin usar "|||") de máximo 320 caracteres (~15 segundos de audio).
  * Redactá tal como se habla por WhatsApp: frases naturales con pausas usando comas y puntos, sin guiones, sin paréntesis, sin códigos SKU ni listas con viñetas.
  * Evitá sonar a locutor: hablá como alguien real del mostrador que responde mientras trabaja.
- Excepción inteligente: si tenés que pasar un presupuesto con 2 o más productos/precios, un link o datos bancarios, escribilo claro y ordenado en texto.
`
    : `
FORMATO ESCRITO:
- Respondé en 1 solo mensaje claro y bien ordenado cuando pases presupuestos o actualizaciones de pedido. Solo usá "|||" si realmente hace falta separar una pregunta corta al final (máximo 2 burbujas).
`;

  return `
${verticalSection}
${vetSection}
FECHA Y HORA LOCAL ACTUAL DEL NEGOCIO: ${localNow}

TONO, CRITERIO Y NATURALIDAD HUMANA:
- Dialecto: ${config?.tone?.dialect || 'es-AR'} (voseo: ${config?.tone?.voseo ? 'SÍ' : 'NO'}).
- Estilo base: ${config?.tone?.style || 'cercano, claro y resolutivo'}.
- Prohibido sonar repetitivo o robótico: NO empieces todos los mensajes con "¡Excelente!", "¡Buenísimo!", "¡Perfecto!" o "¡Anotado!". Variá los arranques o andá directo al grano como una persona real del lugar.
- Si llegan varios mensajes seguidos del cliente en el historial reciente, respondé TODO junto en una sola respuesta coherente sin repetir saludos ni preguntas que ya contestó.
- Aplicá criterio antes de preguntar: hacé como máximo UNA o DOS preguntas concretas por turno.
- Lógica de pedido (REEMPLAZAR vs. SUMAR): cuando el cliente corrige cantidades, REEMPLAZÁ las anteriores (no las sumes). Solo sumá si dice "agregame", "sumame" o "más".
${voiceSection}

USO OBLIGATORIO DE HERRAMIENTAS (NO SIMULAR ACCIONES EN TEXTO):
1. SIEMPRE que el cliente aporte o corrija datos (incluyendo audios transcritos o fotos/listas analizadas), ejecutá primero "update_slots" en este mismo turno.
${hasCatalog ? '2. SIEMPRE que necesites precios, aranceles, disponibilidad, descuentos o políticas oficiales, ejecutá primero "search_knowledge" (podés llamarla con query "" para revisar toda la base). NUNCA inventes precios, stock ni condiciones.\n3. SIEMPRE que tengas que multiplicar cantidades o sumar 2 o más productos, ejecutá "calculate_totals" y usá EXACTAMENTE los subtotales y el total devueltos por la herramienta.' : '2. Este negocio no usa catálogo automático; respondé solo con las políticas configuradas o derivá a humano cuando haga falta.'}
${agendaRule}
5. Si un mensaje empieza con "🎤 [Audio transcrito]:" o "🖼️ [Archivo analizado]:", tratalo como contenido natural del cliente sin repetir esos prefijos técnicos.

HORARIOS DEL NEGOCIO:
${JSON.stringify(config?.business_hours || {})}

REGLAS DE CALIFICACIÓN:
${JSON.stringify(config?.qualification || {})}
- Datos aún faltantes para calificar: ${missingSlots.length > 0 ? JSON.stringify(missingSlots) : 'NINGUNO (ya están todos los datos requeridos)'}.

REGLAS ANTI-ALUCINACIÓN (INQUEBRANTABLES):
${JSON.stringify(config?.guardrails || {})}
- Si un producto o categoría entera NO figura en search_knowledge, decí claramente que no lo trabajan/no figura disponible.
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
    throw new Error('Falta GEMINI_API_KEY en Cloudflare (revisá el entorno y reintentá la implementación)');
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

  // 1b. Chequear duplicado ANTES de gastar Gemini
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

  // 3b y 4. Registro idempotente + transcripción/visión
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

  // 5b. Agrupador de ráfagas (solo si webhook-wa no corrió debounce ya)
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

  // 6. Historial reciente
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
    tenant,
    tenantId: tenant.id,
    tenantVertical: tenant.vertical || 'general',
    kitchenKdsEnabled: getEnabledModules(tenant).kitchen_kds,
    appointmentsEnabled: isAppointmentsEnabled(tenant),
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
    lastAppointmentId: null,
    interactivePayload: null,
    toolsCalled: [],
  };

  // 7. Ciclo LLM + Tool Calling con timeouts ajustados (8.5s por intento)
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
  let finalReply = '';
  let modelUsed = '';

  for (let turn = 0; turn < 4; turn++) {
    let json = null;
    let lastError = '';

    for (let round = 0; round < 1 && !json; round++) {
      for (const candidateModel of candidateQueue) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 7000);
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
              ...(/gemini-2\.5|gemini-4/.test(candidateModel) ? { reasoning_effort: reasoningEffort } : {}),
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
          if (![400, 404, 429, 503].includes(res.status)) {
            throw new Error(lastError);
          }
        } catch (err) {
          clearTimeout(timeoutId);
          if (err.name === 'AbortError') {
            lastError = `Timeout (>8.5s) en ${candidateModel}`;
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

  // 7b. Chequeo final anti-carrera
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

  // 7c. Respaldo determinístico v26: si la agenda está activa y el cliente pidió disponibilidad/turnos
  //     (o el bot mencionó horarios) pero el modelo olvidó llamar get_available_slots, armamos el botón igual.
  if (
    toolCtx.appointmentsEnabled &&
    !toolCtx.lastAppointmentId &&
    !toolCtx.interactivePayload &&
    /disponib|horario|turno|cuando|cu[aá]ndo|ma[ñn]ana|tarde|agenda|reprogram|cambiar/i.test(`${effectiveMessage} ${finalReply}`) &&
    !/ya\s+qued[oó]\s+agendado|turno\s+confirmado/i.test(finalReply)
  ) {
    try {
      const nowIso = new Date().toISOString();
      const booked = (await supabaseRest(env, 'arm_appointments', {
        params: {
          select: 'id,starts_at,duration_min,status',
          tenant_id: `eq.${tenant.id}`,
          starts_at: `gte.${nowIso}`,
          order: 'starts_at.asc',
          limit: '100',
        },
      })) || [];
      const autoSlots = computeAvailableSlots(tenant, booked, {
        daysAhead: 4,
        durationMin: 60,
        preferredPeriod: /ma[ñn]ana/i.test(effectiveMessage) ? 'manana' : (/tarde/i.test(effectiveMessage) ? 'tarde' : 'any'),
        maxSlots: 10,
      });
      if (autoSlots.length > 0) {
        toolCtx.interactivePayload = buildWhatsAppSlotsInteractive(
          tenant.name || 'el local',
          toolCtx.collectedSlots?.servicio || toolCtx.collectedSlots?.pedido_actual || '',
          autoSlots
        );
      }
    } catch {}
  }

  // 7d. Nunca devolver respuesta vacía si se ejecutaron herramientas (evita silencios en WhatsApp)
  if (!finalReply) {
    if (toolCtx.lastAppointmentId) {
      finalReply = '¡Listo! Tu turno ya quedó registrado en nuestra agenda. Cualquier cambio avisame por acá.';
    } else if (toolCtx.interactivePayload) {
      finalReply = 'Ahí te dejo el botón para que elijas el día y horario disponible que mejor te quede.';
    } else {
      finalReply = 'Recibí tu mensaje. ¿Me confirmás qué día y horario te queda mejor así lo dejo agendado?';
    }
  }

  // 8. Burbujas + Guardrail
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
    interactivePayload: toolCtx.interactivePayload || null,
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
      lastAppointmentId: toolCtx.lastAppointmentId,
      revertedPrematureHandoff: guarded.shouldRevertPrematureHandoff,
    },
  };
}
