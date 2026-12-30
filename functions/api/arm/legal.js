// API Módulo Estudio Jurídico (/api/arm/legal) — v50
// Exclusivo para estudios jurídicos (Salud + Laboral + escalable a cualquier fuero y jurisdicción argentina).
// Seguridad v49.1: timingSafeEqualStr, rate limit por IP, validación UUID/slug y tenant_id scoping total.

import {
  timingSafeEqualStr,
  isValidUuid,
  getClientIp,
  checkRateLimit,
  recordRateLimitHit,
  clearRateLimit,
} from './security.js';
import { isLegalTenant } from './service_profiles.js';
import {
  JURISDICTIONS,
  computeProceduralDeadline,
  getTodayArYmd,
  formatArYmd,
} from './legal-calendar.js';

const GRAPH_API_VERSION = 'v22.0';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key, x-arm-tenant',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};

const VALID_JURISDICTIONS = ['PJN_NACION', 'PBA_SCBA', 'CABA_CAYT', 'PROVINCIAL_OTRA', 'DIAS_CORRIDOS'];
const VALID_FUEROS = ['salud', 'laboral', 'civil_comercial', 'familia', 'danos', 'previsional', 'penal', 'otro'];
const VALID_CASE_STATUSES = ['admision', 'intercambio_previo', 'en_tramite', 'cautelar_vigente', 'sentencia', 'cerrado'];
const VALID_DOC_TYPES = [
  'cedula_electronica',
  'despacho_resolucion',
  'cautelar',
  'carta_documento',
  'orden_medica',
  'presupuesto_prestador',
  'audiencia',
  'prescripcion',
  'otro',
];

const DEFAULT_CHECKLISTS_BY_FUERO = {
  salud: [
    { key: 'dni_credencial', label: 'DNI y credencial de obra social / prepaga', done: false, expires_at: '' },
    { key: 'orden_medica', label: 'Orden médica vigente (con diagnóstico y fundamento)', done: false, expires_at: '' },
    { key: 'historia_clinica', label: 'Resumen de historia clínica y estudios respaldatorios', done: false, expires_at: '' },
    { key: 'cud', label: 'CUD vigente (Certificado Único de Discapacidad, si aplica)', done: false, expires_at: '' },
    { key: 'presupuesto', label: 'Presupuesto actualizado del prestador / insumo', done: false, expires_at: '' },
    { key: 'intimacion_previa', label: 'Reclamo previo / negativa o silencio de la obra social', done: false, expires_at: '' },
  ],
  laboral: [
    { key: 'dni_cuil', label: 'DNI y constancia de CUIL', done: false, expires_at: '' },
    { key: 'recibos', label: 'Últimos recibos de sueldo / alta AFIP (si está registrado)', done: false, expires_at: '' },
    { key: 'intercambio_tg', label: 'Intercambio telegráfico (TCL / Cartas Documento enviadas y recibidas)', done: false, expires_at: '' },
    { key: 'certificados_med', label: 'Certificados médicos / licencias / resoluciones de Servicio Médico o ART', done: false, expires_at: '' },
    { key: 'testigos_prueba', label: 'Datos de testigos y prueba documental (mails, chats, recibos)', done: false, expires_at: '' },
  ],
  civil_comercial: [
    { key: 'dni_poder', label: 'DNI y documentación base del reclamo / contrato', done: false, expires_at: '' },
    { key: 'intimacion', label: 'Carta documento / intimación fehaciente previa', done: false, expires_at: '' },
    { key: 'prueba_dano', label: 'Presupuestos, facturas o informes técnicos de respaldo', done: false, expires_at: '' },
  ],
  familia: [
    { key: 'partidas', label: 'DNI y partidas (nacimiento / matrimonio / unión convivencial)', done: false, expires_at: '' },
    { key: 'ingresos_gastos', label: 'Acreditación de gastos e ingresos / cuota alimentaria', done: false, expires_at: '' },
  ],
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sbReq(env, method, path, body = null) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) throw new Error('Faltan credenciales de Supabase en Cloudflare.');
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
    headers.Prefer = 'return=representation';
  }
  const res = await fetchWithTimeout(`${baseUrl}/rest/v1/${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  }, 8500);
  const txt = await res.text();
  if (!res.ok) {
    if (res.status === 404 || txt.includes('42P01') || txt.includes('PGRST205')) {
      throw new Error('Falta ejecutar supabase/013_arm_legal_cases.sql en el SQL Editor de Supabase.');
    }
    throw new Error(`Supabase ${method} ${res.status}: ${txt.slice(0, 220)}`);
  }
  return txt ? JSON.parse(txt) : [];
}

async function sbSafeGet(env, path) {
  try {
    const r = await sbReq(env, 'GET', path);
    return Array.isArray(r) ? r : [];
  } catch (err) {
    if (String(err.message || '').includes('013_arm_legal_cases.sql')) throw err;
    return [];
  }
}

async function resolveLegalAuth(request, env) {
  const bucket = `panel_auth:${getClientIp(request)}`;
  const rl = checkRateLimit(bucket, 15, 10 * 60 * 1000);
  if (!rl.allowed) {
    return { ok: false, status: 429, error: `Demasiados intentos fallidos. Probá en ${Math.ceil(rl.retryAfterSec / 60)} min.` };
  }

  const providedKey = String(request.headers.get('x-arm-key') || '').trim();
  const requestedSlug = String(request.headers.get('x-arm-tenant') || '').trim();
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();
  if (!providedKey) return { ok: false, status: 401, error: 'Falta clave de acceso (x-arm-key).' };

  const isAdmin = Boolean(adminKey && timingSafeEqualStr(providedKey, adminKey));
  let tenant = null;

  if (isAdmin) {
    if (requestedSlug) {
      const rows = await sbSafeGet(env, `arm_tenants?select=*&slug=eq.${encodeURIComponent(requestedSlug)}&limit=1`);
      tenant = rows[0] || null;
    }
    if (!tenant) {
      const rows = await sbSafeGet(env, 'arm_tenants?select=*&is_active=eq.true&order=updated_at.desc&limit=1');
      tenant = rows[0] || null;
    }
  } else {
    const rows = await sbSafeGet(env, `arm_tenants?select=*&panel_key=eq.${encodeURIComponent(providedKey)}&limit=1`);
    tenant = rows[0] || null;
  }

  if (!tenant) {
    recordRateLimitHit(bucket, 10 * 60 * 1000);
    return { ok: false, status: 403, error: 'Clave inválida o estudio no encontrado.' };
  }
  clearRateLimit(bucket);

  if (!isLegalTenant(tenant)) {
    return { ok: false, status: 403, error: `El módulo Expedientes y Plazos solo corresponde a estudios jurídicos (rubro actual: "${tenant.vertical || 'general'}").` };
  }
  return { ok: true, isAdmin, tenant };
}

function getLegalConfig(tenant) {
  const cfg = tenant?.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
  const lc = cfg.legal_config && typeof cfg.legal_config === 'object' ? cfg.legal_config : {};
  return {
    default_jurisdiction: VALID_JURISDICTIONS.includes(lc.default_jurisdiction) ? lc.default_jurisdiction : 'PJN_NACION',
    partner_name: String(lc.partner_name || '').trim().slice(0, 80),
    partner_whatsapp: String(lc.partner_whatsapp || tenant?.owner_whatsapp || '').replace(/\D/g, '').slice(0, 30),
    lawyers: Array.isArray(lc.lawyers) ? lc.lawyers.slice(0, 20) : [],
    custom_holidays: Array.isArray(lc.custom_holidays)
      ? lc.custom_holidays.map((h) => String(h || '').trim()).filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(h)).slice(0, 40)
      : [],
  };
}

function buildArCandidates(toPhone) {
  const clean = String(toPhone || '').replace(/\D/g, '');
  if (!clean) return [];
  const list = [clean];
  if (clean.startsWith('549')) {
    list.push('54' + clean.slice(3));
    if (clean.startsWith('54911') && clean.length === 13) list.push('541115' + clean.slice(5));
  } else if (clean.startsWith('541115') && clean.length === 14) {
    list.push('54911' + clean.slice(6), '5411' + clean.slice(6));
  } else if (clean.startsWith('54')) {
    list.push('549' + clean.slice(2));
    if (clean.startsWith('5411') && clean.length === 12) list.push('541115' + clean.slice(4));
  }
  return [...new Set(list)];
}

async function sendWaLegalAlert(env, tenant, toPhone, bodyText) {
  const phoneNumberId = String(tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID || '').trim();
  const accessToken = String(tenant.wa_access_token || env.WA_ACCESS_TOKEN || '').trim();
  const candidates = buildArCandidates(toPhone);
  if (!phoneNumberId || !accessToken || candidates.length === 0) {
    return { ok: false, error: 'Falta teléfono o credenciales de WhatsApp.' };
  }
  for (const cand of candidates) {
    try {
      const res = await fetchWithTimeout(
        `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: cand,
            type: 'text',
            text: { body: bodyText },
          }),
        },
        6500
      );
      const txt = await res.text();
      if (res.ok) return { ok: true, resolvedTo: cand };
      if (!(res.status === 400 && txt.includes('131030'))) return { ok: false, error: txt.slice(0, 180) };
    } catch (err) {
      return { ok: false, error: err?.message || 'timeout' };
    }
  }
  return { ok: false, error: 'all_candidates_failed' };
}

function buildLegalVisionCandidates(env) {
  const clean = (v) => String(v || '').trim().replace(/^models\//i, '').trim();
  const candidates = [
    clean(env.ARM_VISION_MODEL),
    clean(env.ARM_LLM_MODEL),
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash-lite',
  ].filter((m) => m && !m.includes('/'));
  return [...new Set(candidates)];
}

async function analyzeLegalDocumentWithGemini(env, { base64Data, mimeType, fileName, defaultJurisdiction }) {
  if (!env.GEMINI_API_KEY) throw new Error('Falta GEMINI_API_KEY en Cloudflare.');

  const candidateModels = buildLegalVisionCandidates(env);

  const prompt = `Sos un prosecretario / procurador jurídico senior en Argentina (fuero Salud, Laboral, Civil y Comercial, PJN y PBA SCBA).
Analizá el documento adjunto ("${fileName || 'documento'}") y devolvé ÚNICAMENTE un JSON válido (sin markdown ni texto extra).

REGLAS ESTRICTAS DE RIGOR JURÍDICO:
1. NUNCA inventes fallos, jurisprudencia, artículos ni fechas que no figuren en el documento. Si un dato no figura, dejalo en null o "".
2. NUNCA calcules la fecha de vencimiento vos mismo si el plazo está expresado en días (ej. "traslado por 5 días", "intímase por 48 horas", "cúmplase en 3 días"): devolvé el número exacto en "plazo_dias" y "tipo_plazo" ("habiles" o "corridos") para que el motor procesal determinístico haga el cómputo.
3. Si el documento indica una fecha límite expresa (ej. audiencia el 14/05/2027, orden médica válida hasta 31/12/2026, presupuesto válido 15 días), extraela en "fecha_vencimiento_explicita" (YYYY-MM-DD).
4. Detectá si la jurisdicción corresponde a "PJN_NACION" (Juzgado Nacional o Federal, Civil y Comercial Federal, CNAT, CSJN), "PBA_SCBA" (Provincia de Buenos Aires, Depto. Judicial Lomas de Zamora, Quilmes, La Plata, Morón, San Isidro, SCBA, Tribunal de Trabajo), "CABA_CAYT" (Ciudad de Buenos Aires) o "${defaultJurisdiction}".
5. Detectá "es_urgente": true solo si el proveído o cédula habilita días y horas inhábiles, dice "carácter urgente", "medida cautelar" de cumplimiento inmediato o "habilítese feria".

Esquema JSON exacto requerido:
{
  "doc_type": "cedula_electronica | despacho_resolucion | cautelar | carta_documento | orden_medica | presupuesto_prestador | audiencia | prescripcion | otro",
  "titulo_corto": "Resumen de 5 a 10 palabras (ej: Traslado contestación demanda / Cautelar cobertura hidroterapia)",
  "expediente": "Número de expediente si figura (ej: 11950/2026) o vacío",
  "caratula": "Carátula si figura (ej: VARELA c/ DASUTeN s/ AMPARO DE SALUD) o vacío",
  "juzgado": "Juzgado, Tribunal o Sala si figura o vacío",
  "jurisdiccion_sugerida": "PJN_NACION | PBA_SCBA | CABA_CAYT | PROVINCIAL_OTRA | DIAS_CORRIDOS",
  "fuero_sugerido": "salud | laboral | civil_comercial | familia | danos | previsional | penal | otro",
  "fecha_notificacion": "YYYY-MM-DD fecha de disponibilidad/emisión/recepción si figura, sino null",
  "hora_notificacion": 12,
  "plazo_dias": 5,
  "tipo_plazo": "habiles | corridos",
  "es_urgente": false,
  "fecha_vencimiento_explicita": "YYYY-MM-DD si hay fecha fija de audiencia o vencimiento expreso, sino null",
  "resumen_4_bloques": {
    "que_resolvio": "Qué dispuso el juez o qué surge concretamente del documento (2 a 3 líneas claras)",
    "accion_exigida": "Qué escrito, mail, oficio o gestión concreta debe hacer el estudio o el cliente",
    "documentacion_requerida": "Qué documentos, órdenes médicas, presupuestos, firmas o constancias se requieren",
    "apercibimiento": "Consecuencia o apercibimiento en caso de incumplimiento (o 'No especificado expresamente')"
  }
}`;

  let lastError = 'No se pudo analizar el documento con Gemini.';

  for (const model of candidateModels) {
    try {
      const genConfig = {
        temperature: 0.1,
        responseMimeType: 'application/json',
      };
      if (/2\.5/.test(model)) {
        genConfig.thinkingConfig = { thinkingBudget: 0 };
      }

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
                  { inline_data: { mime_type: mimeType || 'application/pdf', data: base64Data } },
                ],
              },
            ],
            generationConfig: genConfig,
          }),
        },
        24000
      );

      const txt = await res.text();
      if (!res.ok) {
        lastError = `Gemini Vision ${res.status} (${model}): ${txt.slice(0, 220)}`;
        if ([400, 404, 429, 503].includes(res.status)) continue;
        throw new Error(lastError);
      }

      const parsedResp = JSON.parse(txt);
      const rawOut = (parsedResp.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
      const cleanJson = rawOut.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleanJson);
      return { ...parsed, _model_used: model };
    } catch (err) {
      if (err?.name === 'AbortError') {
        lastError = `Timeout (>24s) analizando PDF con ${model}`;
        continue;
      }
      lastError = err?.message || lastError;
      if (!/Gemini Vision (?:401|403)/.test(lastError)) continue;
      throw err;
    }
  }

  throw new Error(lastError);
}

function diffDaysFromToday(ymd) {
  const today = new Date(`${getTodayArYmd()}T12:00:00Z`).getTime();
  const target = new Date(`${String(ymd || '').slice(0, 10)}T12:00:00Z`).getTime();
  if (!Number.isFinite(target)) return 999;
  return Math.round((target - today) / 86400000);
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await resolveLegalAuth(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const tenant = auth.tenant;
    const tid = encodeURIComponent(tenant.id);
    const legalCfg = getLegalConfig(tenant);

    const [cases, deadlines] = await Promise.all([
      sbSafeGet(env, `arm_legal_cases?select=*&tenant_id=eq.${tid}&order=updated_at.desc&limit=120`),
      sbSafeGet(env, `arm_legal_deadlines?select=*&tenant_id=eq.${tid}&status=in.(pending_validation,active,completed)&order=due_date.asc&limit=160`),
    ]);

    const openDeadlines = deadlines.filter((d) => d.status === 'pending_validation' || d.status === 'active');
    const pendingValidation = openDeadlines.filter((d) => d.status === 'pending_validation');
    const urgent72h = openDeadlines.filter((d) => diffDaysFromToday(d.due_date) <= 3);

    return json({
      ok: true,
      tenant: {
        id: tenant.id,
        slug: tenant.slug,
        name: tenant.name,
        vertical: tenant.vertical || 'estudio_juridico',
      },
      config: legalCfg,
      jurisdictions: Object.values(JURISDICTIONS).map((j) => ({
        code: j.code,
        label: j.label,
        grace_text: j.grace_text,
      })),
      stats: {
        cases_active: cases.filter((c) => c.status !== 'cerrado').length,
        pending_validation: pendingValidation.length,
        urgent_72h: urgent72h.length,
        deadlines_open: openDeadlines.length,
      },
      cases,
      deadlines,
    });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error cargando módulo jurídico' }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await resolveLegalAuth(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const body = await request.json();
    const { action } = body || {};
    if (!action) return json({ ok: false, error: 'Falta action' }, 400);

    const tenant = auth.tenant;
    const tid = encodeURIComponent(tenant.id);
    const legalCfg = getLegalConfig(tenant);
    const nowIso = new Date().toISOString();

    if (action === 'analyze_pdf_cedula') {
      const base64Data = String(body.base64_data || '').replace(/^data:[^;]+;base64,/, '').trim();
      const mimeType = String(body.mime_type || 'application/pdf').trim();
      const fileName = String(body.file_name || 'documento.pdf').trim().slice(0, 120);
      if (!base64Data || base64Data.length > 7_500_000) {
        return json({ ok: false, error: 'Archivo vacío o demasiado grande (máx. ~5 MB).' }, 400);
      }

      const extracted = await analyzeLegalDocumentWithGemini(env, {
        base64Data,
        mimeType,
        fileName,
        defaultJurisdiction: legalCfg.default_jurisdiction,
      });

      const docType = VALID_DOC_TYPES.includes(extracted.doc_type) ? extracted.doc_type : 'cedula_electronica';
      const chosenJuris = VALID_JURISDICTIONS.includes(body.override_jurisdiction)
        ? body.override_jurisdiction
        : (VALID_JURISDICTIONS.includes(extracted.jurisdiccion_sugerida)
            ? extracted.jurisdiccion_sugerida
            : legalCfg.default_jurisdiction);

      const termUnit = extracted.tipo_plazo === 'corridos' || ['carta_documento', 'orden_medica', 'presupuesto_prestador'].includes(docType)
        ? 'corridos'
        : 'habiles';

      let computation;
      if (extracted.fecha_vencimiento_explicita && /^\d{4}-\d{2}-\d{2}$/.test(extracted.fecha_vencimiento_explicita)) {
        const expDate = extracted.fecha_vencimiento_explicita;
        computation = {
          jurisdiction: chosenJuris,
          notified_ymd: extracted.fecha_notificacion || getTodayArYmd(),
          due_date: expDate,
          grace_deadline_label: docType === 'audiencia'
            ? 'Fecha fija de audiencia (sin plazo de gracia)'
            : 'Fecha límite expresa indicada en el documento',
          breakdown: [
            `Fecha expresa detectada en documento: ${formatArYmd(expDate)}`,
            'Requiere validación visual del letrado responsable antes de confirmar.',
          ],
        };
      } else {
        computation = computeProceduralDeadline({
          jurisdiction: chosenJuris,
          notifiedDateYmd: extracted.fecha_notificacion || getTodayArYmd(),
          notifiedHour: Number.isFinite(Number(extracted.hora_notificacion)) ? Number(extracted.hora_notificacion) : 12,
          daysTerm: Number(extracted.plazo_dias) || (docType === 'cautelar' ? 3 : 5),
          termUnit,
          isUrgent: Boolean(extracted.es_urgente),
          customHolidays: legalCfg.custom_holidays,
        });
      }

      return json({
        ok: true,
        extracted: {
          ...extracted,
          doc_type: docType,
          jurisdiccion_aplicada: computation.jurisdiction,
        },
        computation,
      });
    }

    if (action === 'recompute_deadline') {
      const computation = computeProceduralDeadline({
        jurisdiction: VALID_JURISDICTIONS.includes(body.jurisdiction) ? body.jurisdiction : legalCfg.default_jurisdiction,
        notifiedDateYmd: String(body.notified_date || getTodayArYmd()),
        notifiedHour: Number(body.notified_hour ?? 12),
        daysTerm: Number(body.days_term || 5),
        termUnit: body.term_unit === 'corridos' ? 'corridos' : 'habiles',
        isUrgent: Boolean(body.is_urgent),
        customHolidays: legalCfg.custom_holidays,
      });
      return json({ ok: true, computation });
    }

    if (action === 'create_case') {
      const caratula = String(body.caratula || '').trim().slice(0, 220);
      const clientName = String(body.client_name || '').trim().slice(0, 120);
      if (!caratula || !clientName) {
        return json({ ok: false, error: 'Completá Carátula y Nombre del cliente.' }, 400);
      }
      const fuero = VALID_FUEROS.includes(body.fuero) ? body.fuero : 'salud';
      const jurisdiction = VALID_JURISDICTIONS.includes(body.jurisdiction) && body.jurisdiction !== 'DIAS_CORRIDOS'
        ? body.jurisdiction
        : legalCfg.default_jurisdiction;
      const status = VALID_CASE_STATUSES.includes(body.status) ? body.status : 'admision';
      const baseChecklist = (DEFAULT_CHECKLISTS_BY_FUERO[fuero] || DEFAULT_CHECKLISTS_BY_FUERO.civil_comercial).map((x) => ({ ...x }));

      const created = await sbReq(env, 'POST', 'arm_legal_cases', {
        tenant_id: tenant.id,
        case_number: String(body.case_number || '').trim().slice(0, 60) || null,
        caratula,
        jurisdiction,
        fuero,
        court_name: String(body.court_name || '').trim().slice(0, 160) || null,
        client_name: clientName,
        client_phone: String(body.client_phone || '').replace(/\D/g, '').slice(0, 30) || null,
        client_dni: String(body.client_dni || '').trim().slice(0, 24) || null,
        counterparty: String(body.counterparty || '').trim().slice(0, 140) || null,
        assigned_lawyer: String(body.assigned_lawyer || legalCfg.partner_name || '').trim().slice(0, 80) || null,
        assigned_lawyer_phone: String(body.assigned_lawyer_phone || legalCfg.partner_whatsapp || '').replace(/\D/g, '').slice(0, 30) || null,
        status,
        checklist: baseChecklist,
        notes: String(body.notes || '').trim().slice(0, 1500) || null,
        updated_at: nowIso,
      });

      return json({ ok: true, case_row: created?.[0] || null });
    }

    if (action === 'update_case') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de expediente inválido.' }, 400);

      const patch = { updated_at: nowIso };
      if (body.status && VALID_CASE_STATUSES.includes(body.status)) patch.status = body.status;
      if (Array.isArray(body.checklist)) patch.checklist = body.checklist.slice(0, 30);
      if (body.notes !== undefined) patch.notes = String(body.notes || '').trim().slice(0, 1500);
      if (body.case_number !== undefined) patch.case_number = String(body.case_number || '').trim().slice(0, 60) || null;
      if (body.court_name !== undefined) patch.court_name = String(body.court_name || '').trim().slice(0, 160) || null;
      if (body.assigned_lawyer !== undefined) patch.assigned_lawyer = String(body.assigned_lawyer || '').trim().slice(0, 80) || null;

      const updated = await sbReq(
        env,
        'PATCH',
        `arm_legal_cases?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}`,
        patch
      );
      return json({ ok: true, case_row: updated?.[0] || null });
    }

    if (action === 'delete_case') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de expediente inválido.' }, 400);
      await sbReq(env, 'DELETE', `arm_legal_cases?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}`);
      return json({ ok: true });
    }

    if (action === 'create_deadline') {
      const title = String(body.title || '').trim().slice(0, 220);
      const dueDate = String(body.due_date || '').trim().slice(0, 10);
      if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
        return json({ ok: false, error: 'Falta título o fecha de vencimiento válida (YYYY-MM-DD).' }, 400);
      }

      const caseId = isValidUuid(body.case_id) ? String(body.case_id).trim() : null;
      const docType = VALID_DOC_TYPES.includes(body.doc_type) ? body.doc_type : 'cedula_electronica';
      const jurisdiction = VALID_JURISDICTIONS.includes(body.jurisdiction) ? body.jurisdiction : legalCfg.default_jurisdiction;
      const validatedNow = body.validated_immediately === true;

      const created = await sbReq(env, 'POST', 'arm_legal_deadlines', {
        tenant_id: tenant.id,
        case_id: caseId,
        title,
        doc_type: docType,
        jurisdiction,
        is_urgent: Boolean(body.is_urgent),
        notified_at: String(body.notified_at || '').trim().slice(0, 30) || null,
        days_term: body.days_term ? Math.round(Number(body.days_term)) : null,
        due_date: dueDate,
        grace_deadline_label: String(body.grace_deadline_label || '').trim().slice(0, 180) || null,
        computation_breakdown: Array.isArray(body.computation_breakdown) ? body.computation_breakdown.slice(0, 12) : [],
        summary_4_blocks: body.summary_4_blocks && typeof body.summary_4_blocks === 'object' ? body.summary_4_blocks : {},
        assigned_lawyer: String(body.assigned_lawyer || legalCfg.partner_name || '').trim().slice(0, 80) || null,
        assigned_lawyer_phone: String(body.assigned_lawyer_phone || legalCfg.partner_whatsapp || '').replace(/\D/g, '').slice(0, 30) || null,
        lawyer_validated_at: validatedNow ? nowIso : null,
        validated_by: validatedNow ? String(body.operator_name || 'Letrado').trim().slice(0, 80) : null,
        status: validatedNow ? 'active' : 'pending_validation',
        updated_at: nowIso,
      });

      return json({ ok: true, deadline: created?.[0] || null });
    }

    if (action === 'validate_deadline' || action === 'complete_deadline' || action === 'dismiss_deadline') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de vencimiento inválido.' }, 400);

      let patch = { updated_at: nowIso };
      if (action === 'validate_deadline') {
        patch = {
          status: 'active',
          lawyer_validated_at: nowIso,
          validated_by: String(body.operator_name || 'Letrado').trim().slice(0, 80),
          updated_at: nowIso,
        };
      } else if (action === 'complete_deadline') {
        patch = { status: 'completed', updated_at: nowIso };
      } else {
        patch = { status: 'dismissed', updated_at: nowIso };
      }

      const updated = await sbReq(
        env,
        'PATCH',
        `arm_legal_deadlines?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}`,
        patch
      );
      return json({ ok: true, deadline: updated?.[0] || null });
    }

    if (action === 'delete_deadline') {
      const id = String(body.id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de vencimiento inválido.' }, 400);
      await sbReq(env, 'DELETE', `arm_legal_deadlines?id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}`);
      return json({ ok: true });
    }

    if (action === 'send_client_doc_reminder') {
      const id = String(body.case_id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de expediente inválido.' }, 400);

      const rows = await sbSafeGet(env, `arm_legal_cases?select=*&id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}&limit=1`);
      const c = rows[0];
      if (!c) return json({ ok: false, error: 'Expediente no encontrado.' }, 404);
      if (!c.client_phone) return json({ ok: false, error: 'Este expediente no tiene WhatsApp del cliente cargado.' }, 400);

      const pendingItems = (Array.isArray(c.checklist) ? c.checklist : []).filter((it) => !it.done);
      if (pendingItems.length === 0) {
        return json({ ok: false, error: 'Toda la documental del checklist ya figura recibida.' }, 400);
      }

      const firstName = String(c.client_name || '').trim().split(/\s+/)[0] || '';
      const lines = [
        `Hola${firstName ? ` ${firstName}` : ''}, te escribimos del estudio *${tenant.name}* para avanzar con tu trámite${c.case_number ? ` (Expte. ${c.case_number})` : ''}.`,
        '',
        'Nos queda pendiente recibir esta documentación:',
        ...pendingItems.map((it, idx) => `${idx + 1}. ${it.label}${it.expires_at ? ` (vigencia ref.: ${it.expires_at})` : ''}`),
        '',
        'Podés mandarnos foto o PDF directo por este WhatsApp así lo sumamos a tu carpeta. Cualquier duda nos avisás.',
      ];

      const sent = await sendWaLegalAlert(env, tenant, c.client_phone, lines.join('\n'));
      if (!sent.ok) return json({ ok: false, error: sent.error || 'No se pudo enviar el recordatorio.' }, 502);
      return json({ ok: true, pending_count: pendingItems.length });
    }

    if (action === 'compile_case_dossier') {
      const id = String(body.case_id || '').trim();
      if (!isValidUuid(id)) return json({ ok: false, error: 'ID de expediente inválido.' }, 400);

      const [cRows, dRows] = await Promise.all([
        sbSafeGet(env, `arm_legal_cases?select=*&id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}&limit=1`),
        sbSafeGet(env, `arm_legal_deadlines?select=*&case_id=eq.${encodeURIComponent(id)}&tenant_id=eq.${tid}&order=due_date.asc&limit=40`),
      ]);
      const c = cRows[0];
      if (!c) return json({ ok: false, error: 'Expediente no encontrado.' }, 404);

      const checklist = Array.isArray(c.checklist) ? c.checklist : [];
      const okDocs = checklist.filter((x) => x.done);
      const pendDocs = checklist.filter((x) => !x.done);
      const openDl = dRows.filter((d) => d.status === 'pending_validation' || d.status === 'active');

      const dossierLines = [
        `FICHA DE EXPEDIENTE — ${c.caratula}`,
        `Estudio: ${tenant.name}`,
        `Expte.: ${c.case_number || 'En preparación / pre-judicial'} · Fuero: ${String(c.fuero || '').toUpperCase()} · Jurisdicción: ${JURISDICTIONS[c.jurisdiction]?.label || c.jurisdiction}`,
        c.court_name ? `Juzgado / Tribunal: ${c.court_name}` : null,
        `Cliente: ${c.client_name}${c.client_dni ? ` · DNI ${c.client_dni}` : ''}${c.client_phone ? ` · WA ${c.client_phone}` : ''}`,
        c.counterparty ? `Contraparte / Obra Social / Empleador: ${c.counterparty}` : null,
        `Estado procesal: ${c.status}${c.assigned_lawyer ? ` · Letrado responsable: ${c.assigned_lawyer}` : ''}`,
        '',
        `DOCUMENTAL RECIBIDA (${okDocs.length}):`,
        ...(okDocs.length ? okDocs.map((x) => `- [OK] ${x.label}${x.expires_at ? ` (vence ${x.expires_at})` : ''}`) : ['- Sin registros marcados aún']),
        '',
        `DOCUMENTAL PENDIENTE (${pendDocs.length}):`,
        ...(pendDocs.length ? pendDocs.map((x) => `- [FALTA] ${x.label}`) : ['- Completa']),
        '',
        `VENCIMIENTOS Y CÉDULAS ACTIVAS (${openDl.length}):`,
        ...(openDl.length
          ? openDl.map((d) => `- ${formatArYmd(d.due_date)} · ${d.title} [${d.status === 'pending_validation' ? 'SIN VALIDAR' : 'VALIDADO'}]${d.grace_deadline_label ? ` · Gracia: ${d.grace_deadline_label}` : ''}`)
          : ['- Sin vencimientos abiertos']),
        ...(c.notes ? ['', `NOTAS DEL LETRADO:\n${c.notes}`] : []),
      ].filter((line) => line !== null);

      return json({ ok: true, dossier: dossierLines.join('\n') });
    }

    if (action === 'run_deadline_alerts') {
      const openDeadlines = await sbSafeGet(
        env,
        `arm_legal_deadlines?select=*&tenant_id=eq.${tid}&status=in.(pending_validation,active)&order=due_date.asc&limit=60`
      );
      let alertsSent = 0;
      let partnerEscalations = 0;

      for (const dl of openDeadlines) {
        const daysLeft = diffDaysFromToday(dl.due_date);
        const lawyerPhone = dl.assigned_lawyer_phone || legalCfg.partner_whatsapp;
        const partnerPhone = legalCfg.partner_whatsapp;

        if (daysLeft <= 1 && partnerPhone && !dl.escalated_partner_at) {
          const msg = [
            `🚨 *ALERTA ROJA DE VENCIMIENTO — ${tenant.name}*`,
            `📌 *${dl.title}*`,
            `📅 Vence: *${formatArYmd(dl.due_date)}* (${daysLeft < 0 ? 'VENCIDO' : daysLeft === 0 ? 'HOY' : 'MAÑANA'})`,
            dl.grace_deadline_label ? `⏳ Plazo de gracia: ${dl.grace_deadline_label}` : '',
            dl.assigned_lawyer ? `👤 Asignado a: ${dl.assigned_lawyer}` : '',
            dl.status === 'pending_validation' ? '⚠️ El cómputo todavía figura SIN VALIDAR.' : '⚠️ Todavía no figura marcado como "Escrito presentado".',
          ].filter(Boolean).join('\n');
          const res = await sendWaLegalAlert(env, tenant, partnerPhone, msg);
          if (res.ok) {
            await sbReq(env, 'PATCH', `arm_legal_deadlines?id=eq.${encodeURIComponent(dl.id)}&tenant_id=eq.${tid}`, {
              escalated_partner_at: nowIso,
              updated_at: nowIso,
            }).catch(() => {});
            partnerEscalations++;
          }
          continue;
        }

        if (daysLeft <= 1 && lawyerPhone && !dl.alert_24h_sent_at) {
          const msg = [
            `⏰ *Recordatorio 24 hs — Vencimiento Judicial*`,
            `📌 *${dl.title}*`,
            `📅 Vence: *${formatArYmd(dl.due_date)}*`,
            dl.grace_deadline_label ? `⏳ Gracia: ${dl.grace_deadline_label}` : '',
            'Recordá marcar *"Escrito presentado"* en tu panel para evitar escalamiento al socio.',
          ].filter(Boolean).join('\n');
          const res = await sendWaLegalAlert(env, tenant, lawyerPhone, msg);
          if (res.ok) {
            await sbReq(env, 'PATCH', `arm_legal_deadlines?id=eq.${encodeURIComponent(dl.id)}&tenant_id=eq.${tid}`, {
              alert_24h_sent_at: nowIso,
              updated_at: nowIso,
            }).catch(() => {});
            alertsSent++;
          }
          continue;
        }

        if (daysLeft <= 3 && lawyerPhone && !dl.alert_72h_sent_at) {
          const msg = [
            `📋 *Aviso 72 hs — Próximo Vencimiento*`,
            `📌 *${dl.title}*`,
            `📅 Vence: *${formatArYmd(dl.due_date)}*`,
            dl.grace_deadline_label ? `⏳ Gracia: ${dl.grace_deadline_label}` : '',
          ].filter(Boolean).join('\n');
          const res = await sendWaLegalAlert(env, tenant, lawyerPhone, msg);
          if (res.ok) {
            await sbReq(env, 'PATCH', `arm_legal_deadlines?id=eq.${encodeURIComponent(dl.id)}&tenant_id=eq.${tid}`, {
              alert_72h_sent_at: nowIso,
              updated_at: nowIso,
            }).catch(() => {});
            alertsSent++;
          }
        }
      }

      return json({ ok: true, alerts_sent: alertsSent, partner_escalations: partnerEscalations });
    }

    if (action === 'save_legal_config') {
      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const customHolidays = String(body.custom_holidays_csv || '')
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s))
        .slice(0, 40);

      const lawyersRaw = String(body.lawyers_csv || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 20);

      const nextLegalCfg = {
        default_jurisdiction: VALID_JURISDICTIONS.includes(body.default_jurisdiction) && body.default_jurisdiction !== 'DIAS_CORRIDOS'
          ? body.default_jurisdiction
          : 'PJN_NACION',
        partner_name: String(body.partner_name || '').trim().slice(0, 80),
        partner_whatsapp: String(body.partner_whatsapp || '').replace(/\D/g, '').slice(0, 30),
        lawyers: lawyersRaw,
        custom_holidays: customHolidays,
        updated_at: nowIso,
      };

      const nextCfg = {
        ...prevCfg,
        legal_config: nextLegalCfg,
      };

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${tid}`, {
        agent_config: nextCfg,
        updated_at: nowIso,
      });

      return json({ ok: true, config: nextLegalCfg });
    }

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error en API jurídica' }, 500);
  }
}
