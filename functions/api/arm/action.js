import { getEnabledModules } from './vertical-profiles.js';
import { sendSocialReply } from './webhook-meta-social.js';
import { synthesizeSpeech, cleanTextForSpeech } from './tts.js';
import {
  timingSafeEqualStr,
  isValidUuid,
  isValidSlug,
  getClientIp,
  checkRateLimit,
  recordRateLimitHit,
  clearRateLimit,
  generateSecurePanelKey,
  sanitizeHttpsUrlList,
} from './security.js';
// Acciones del Panel + Admin Demo Switcher (list_tenants, activate_demo_tenant, reset_demo_chats, create_quick_demo)
const GRAPH_API_VERSION = 'v22.0';

const DEFAULT_REVIEW_TEMPLATE =
  '¡Hola{nombre}! Gracias por elegirnos 🙌 Si tenés 10 segundos y nos contás en Google cómo te fue con la atención y tu pedido, nos ayudás un montón a seguir mejorando:\n\n{url}';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-arm-key, x-arm-tenant',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};

const DEMO_VERTICAL_PRESETS = {
  corralon: {
    label: 'Corralón / Mayorista',
    vertical: 'corralon',
    assistant_role: 'vendedor de mostrador y presupuestos',
    required_slots: [
      { key: 'localidad', label: 'Barrio o dirección de obra' },
      { key: 'modalidad', label: 'Retiro por el corralón o envío con flete' },
    ],
    handoff_triggers: [
      { code: 'reclamo', priority: 'rojo', description: 'Material roto, faltante o queja' },
      { code: 'comprobante_pago', priority: 'amarillo', description: 'Cliente envía comprobante de transferencia' },
      { code: 'pedido_confirmado', priority: 'amarillo', description: 'Cliente confirma explícitamente la compra o pide cuenta para señar' },
    ],
    custom_instructions:
      'Respetá unidades exactas (bolsa, bolsón 1m3, metro). Consultá envío según zona y nunca confirmes acreditación de transferencias sin revisión humana.',
    starter_items: [
      { sku: 'CEM-50', title: 'Cemento Portland 50kg', price: 12500, stock: 120, desc: 'Bolsa de 50kg uso general', type: 'product' },
      { sku: 'CAL-25', title: 'Cal hidráulica 25kg', price: 6800, stock: 90, desc: 'Bolsa de 25kg', type: 'product' },
      { sku: 'ARE-1M3', title: 'Arena fina bolsón 1m3', price: 46000, stock: 35, desc: 'Bolsón de 1 metro cúbico', type: 'product' },
      { sku: 'POL-ENVIO', title: 'Política de envíos', price: 0, stock: 999, desc: 'Envíos en el día en la zona. Bonificado en compras mayores a $250.000.', type: 'policy' },
      { sku: 'POL-PAGO', title: 'Medios de pago', price: 0, stock: 999, desc: 'Efectivo, transferencia bancaria, Mercado Pago y débito.', type: 'policy' },
    ],
  },
  bazar: {
    label: 'Bazar / Hogar / Comercio',
    vertical: 'bazar_hogar',
    assistant_role: 'vendedor de mostrador',
    required_slots: [
      { key: 'tipo_cliente', label: 'Compra minorista o mayorista' },
      { key: 'localidad', label: 'Zona de entrega o retiro por el local' },
    ],
    handoff_triggers: [
      { code: 'reclamo', priority: 'rojo', description: 'Producto fallado o cambio' },
      { code: 'comprobante_pago', priority: 'amarillo', description: 'Comprobante de transferencia o seña' },
      { code: 'pedido_mayorista', priority: 'amarillo', description: 'Pedido confirmado por bulto cerrado o compra grande' },
    ],
    custom_instructions:
      'Informá precio minorista y aclarale si lleva cantidad que consulte descuento mayorista. Pasá siempre totales exactos.',
    starter_items: [
      { sku: 'TER-1L', title: 'Termo acero inoxidable 1L', price: 24900, stock: 45, desc: 'Doble capa térmica, tapa cebadora', type: 'product' },
      { sku: 'SET-TUP', title: 'Set herméticos x6 unidades', price: 16500, stock: 60, desc: 'Aptos freezer y microondas', type: 'product' },
      { sku: 'JAR-ELEC', title: 'Pava eléctrica corte mate 1.7L', price: 32000, stock: 25, desc: 'Acero inoxidable con corte automático', type: 'product' },
      { sku: 'POL-ENVIO', title: 'Envíos y retiros', price: 0, stock: 999, desc: 'Retiro en el local sin cargo o envío por moto en el día.', type: 'policy' },
      { sku: 'POL-PAGO', title: 'Medios de pago', price: 0, stock: 999, desc: 'Transferencia, Mercado Pago, efectivo y tarjetas en 3 cuotas.', type: 'policy' },
    ],
  },
  veterinaria: {
    label: 'Veterinaria / Peluquería Canina',
    vertical: 'veterinaria_pet',
    assistant_role: 'recepcionista de la veterinaria',
    required_slots: [
      { key: 'mascota', label: 'Tipo de mascota, raza o tamaño' },
      { key: 'servicio', label: 'Consulta, vacuna, alimento o peluquería' },
      { key: 'franja_horaria', label: 'Día y horario preferido' },
    ],
    handoff_triggers: [
      { code: 'urgencia_medica', priority: 'rojo', description: 'Síntomas graves, accidente, sangrado o urgencia veterinaria' },
      { code: 'confirmar_turno', priority: 'amarillo', description: 'Cliente confirma explícitamente día y hora para reservar en agenda' },
      { code: 'reclamo', priority: 'rojo', description: 'Disconformidad con atención o servicio' },
    ],
    custom_instructions:
      'Nunca des diagnósticos médicos ni indiques medicamentos. Ante síntomas urgentes, derivá de inmediato con prioridad rojo. Para turnos, recolectá mascota, tamaño y franja horaria y recién cuando confirme el cliente reservá en agenda.',
    starter_items: [
      { sku: 'CON-VET', title: 'Consulta clínica veterinaria', price: 18000, stock: 999, desc: 'Revisión general con médico veterinario', type: 'service' },
      { sku: 'BAN-CH', title: 'Baño y corte raza chica', price: 22000, stock: 999, desc: 'Incluye baño, secado, corte de uñas y limpieza de oídos', type: 'service' },
      { sku: 'VAC-SEX', title: 'Vacuna séxtuple canina', price: 21000, stock: 50, desc: 'Aplicación y registro en libreta sanitaria', type: 'service' },
      { sku: 'POL-TURNOS', title: 'Política de turnos', price: 0, stock: 999, desc: 'Peluquería con turno previo. Urgencias por orden de llegada con aviso.', type: 'policy' },
      { sku: 'POL-PAGO', title: 'Medios de pago', price: 0, stock: 999, desc: 'Efectivo, transferencia y Mercado Pago.', type: 'policy' },
    ],
  },
  estetica: {
    label: 'Estética / Peluquería / Consultorio',
    vertical: 'estetica_salud',
    assistant_role: 'recepcionista de turnos',
    required_slots: [
      { key: 'servicio', label: 'Tratamiento o servicio buscado' },
      { key: 'franja_horaria', label: 'Día y franja horaria preferida' },
    ],
    handoff_triggers: [
      { code: 'confirmar_turno', priority: 'amarillo', description: 'Cliente confirma explícitamente que quiere reservar horario' },
      { code: 'comprobante_sena', priority: 'amarillo', description: 'Envío de comprobante de seña' },
      { code: 'reclamo', priority: 'rojo', description: 'Reclamo o cancelación urgente' },
    ],
    custom_instructions:
      'Atendé con calidez y respuestas claras. Informá duración y precio del servicio, pedí franja horaria preferida y, recién cuando el cliente confirme, anotá el turno para confirmar horario exacto.',
    starter_items: [
      { sku: 'MAN-SEMI', title: 'Manicura semipermanente', price: 15000, stock: 999, desc: 'Duración aproximada 45 minutos', type: 'service' },
      { sku: 'LIM-FAC', title: 'Limpieza facial profunda', price: 28000, stock: 999, desc: 'Sesión de 60 minutos con máscara hidratante', type: 'service' },
      { sku: 'COR-PEA', title: 'Corte y brushing', price: 19500, stock: 999, desc: 'Incluye lavado y nutrición express', type: 'service' },
      { sku: 'POL-SENA', title: 'Seña y cancelaciones', price: 0, stock: 999, desc: 'Se reserva con seña del 30%. Reprogramaciones con 24 hs de aviso.', type: 'policy' },
      { sku: 'POL-PAGO', title: 'Medios de pago', price: 0, stock: 999, desc: 'Efectivo (10% off), transferencia y Mercado Pago.', type: 'policy' },
    ],
  },
  servicios: {
    label: 'Servicio Técnico / Fletes / Oficios',
    vertical: 'servicios_domicilio',
    assistant_role: 'coordinador de presupuestos y visitas',
    required_slots: [
      { key: 'localidad', label: 'Barrio o dirección aproximada' },
      { key: 'problema_trabajo', label: 'Trabajo requerido o falla del equipo' },
      { key: 'franja_horaria', label: 'Disponibilidad horaria' },
    ],
    handoff_triggers: [
      { code: 'visita_confirmada', priority: 'amarillo', description: 'Cliente confirma explícitamente visita técnica o flete' },
      { code: 'trabajo_a_medida', priority: 'amarillo', description: 'Presupuesto especial que requiere evaluación humana' },
      { code: 'reclamo', priority: 'rojo', description: 'Garantía o reclamo sobre trabajo realizado' },
    ],
    custom_instructions:
      'Recolectá barrio, descripción breve del trabajo y franja horaria antes de coordinar la visita con el técnico.',
    starter_items: [
      { sku: 'VIS-TEC', title: 'Visita técnica y diagnóstico', price: 20000, stock: 999, desc: 'Se descuenta si se aprueba la reparación', type: 'service' },
      { sku: 'INS-AIR', title: 'Instalación aire split hasta 3500 frigorías', price: 95000, stock: 999, desc: 'Mano de obra básica, materiales aparte según metros', type: 'service' },
      { sku: 'SER-MANT', title: 'Limpieza y mantenimiento preventivo', price: 38000, stock: 999, desc: 'Control de presión, filtros y desagüe', type: 'service' },
      { sku: 'POL-ZONA', title: 'Zonas de cobertura', price: 0, stock: 999, desc: 'Atendemos Zona Sur y alrededores de lunes a sábado.', type: 'policy' },
      { sku: 'POL-GAR', title: 'Garantía y pagos', price: 0, stock: 999, desc: 'Garantía escrita de 90 días. Efectivo y transferencia.', type: 'policy' },
    ],
  },
  gastronomia: {
    label: 'Gastronomía / Rotisería / Delivery',
    vertical: 'gastronomia',
    assistant_role: 'encargado de mostrador y pedidos',
    required_slots: [
      { key: 'gustos_detalle', label: 'Gustos, variedades o detalle exacto del pedido' },
      { key: 'modalidad', label: 'Delivery o retiro por el local' },
      { key: 'direccion', label: 'Dirección exacta (calle y altura) si pide delivery' },
      { key: 'medio_pago', label: 'Forma de pago (efectivo o transferencia)' },
    ],
    handoff_triggers: [
      { code: 'pedido_confirmado', priority: 'amarillo', description: 'Pedido completo y confirmado explícitamente por el cliente, listo para cocina' },
      { code: 'comprobante_pago', priority: 'amarillo', description: 'Cliente envió comprobante de transferencia' },
      { code: 'reclamo', priority: 'rojo', description: 'Demora, pedido equivocado o reclamo' },
    ],
    custom_instructions:
      'Hablá como alguien del mostrador de una rotisería de barrio. Preguntá gustos si pide empanadas o combos, pedí calle y altura para delivery y forma de pago, y esperá el sí del cliente antes de mandar la comanda a cocina.',
    starter_items: [
      { sku: 'PIZ-MUZ', title: 'Pizza Muzzarella grande (8 porciones)', price: 11500, stock: 100, desc: 'Salsa casera, muzzarella y aceitunas', type: 'product' },
      { sku: 'EMP-DOC', title: 'Docena de empanadas (gustos a elección)', price: 14400, stock: 100, desc: 'Carne, jamón y queso, pollo o verdura (a elección del cliente)', type: 'product' },
      { sku: 'HAM-DOB', title: 'Hamburguesa doble cheddar con papas', price: 10800, stock: 100, desc: 'Doble medallón 120g, cheddar y panceta', type: 'product' },
      { sku: 'POL-DEL', title: 'Delivery y demora', price: 0, stock: 999, desc: 'Envío en la zona $1.800. Demora estimada 35 a 45 minutos.', type: 'policy' },
      { sku: 'POL-PAGO', title: 'Medios de pago', price: 0, stock: 999, desc: 'Efectivo, transferencia y Mercado Pago.', type: 'policy' },
    ],
  },
  juridico: {
    label: 'Estudio Jurídico (Salud / Laboral / Litigios)',
    vertical: 'estudio_juridico',
    assistant_role: 'secretario de admisión y seguimiento documental del estudio jurídico',
    required_slots: [
      { key: 'fuero_consulta', label: 'Especialidad (Amparo de salud, Laboral u otro fuero)' },
      { key: 'jurisdiccion', label: 'Jurisdicción (CABA / Nación o Provincia de Buenos Aires)' },
      { key: 'documentacion_disponible', label: 'Documentación inicial disponible (orden médica, CD/TCL, negativa o cédula)' },
    ],
    handoff_triggers: [
      { code: 'plazo_urgente', priority: 'rojo', description: 'Cédula judicial, carta documento recibida, cautelar o alta médica forzada con plazo perentorio' },
      { code: 'documental_expediente', priority: 'amarillo', description: 'Cliente existente envía documentación (orden médica, presupuesto, escrito firmado) o consulta estado de expediente' },
      { code: 'consulta_estrategica', priority: 'amarillo', description: 'Consulta compleja sobre prescripción, estrategia procesal o honorarios de litigio que requiere evaluación del letrado' },
    ],
    custom_instructions:
      'Hablá con sobriedad, precisión jurídica argentina y empatía. Nunca emitas dictámenes legales definitivos, no asegures prescripciones ni inventes fallos o artículos. Recolectá obra social/empleador, jurisdicción y documentación disponible antes de coordinar entrevista por Meet o derivar al abogado.',
    starter_items: [
      { sku: 'CONS-INI', title: 'Entrevista inicial de evaluación (Google Meet / Presencial)', price: 35000, stock: 999, desc: 'Revisión de documental, encuadre jurídico y estrategia (duración 45 min).', type: 'service' },
      { sku: 'AMP-SALUD', title: 'Amparo de salud y medida cautelar', price: 0, stock: 999, desc: 'Cobertura de prótesis, sillas especiales, medicación, hidroterapia y prestaciones ante obras sociales y prepagas. Honorarios a convenir en entrevista.', type: 'service' },
      { sku: 'LAB-INT', title: 'Asesoramiento laboral e intercambio telegráfico', price: 0, stock: 999, desc: 'Redacción de telegramas laborales (TCL), defensa de licencias médicas, ajustes razonables/teletrabajo, ART y reclamos indemnizatorios.', type: 'service' },
      { sku: 'POL-CONF', title: 'Confidencialidad y secreto profesional', price: 0, stock: 999, desc: 'Toda la documentación enviada por WhatsApp se resguarda bajo secreto profesional y se utiliza exclusivamente para evaluar el caso.', type: 'policy' },
      { sku: 'POL-TURNOS', title: 'Modalidad de atención', price: 0, stock: 999, desc: 'Atención con entrevista previa por videollamada (Google Meet) o presencial en el estudio. Jurisdicción CABA (PJN) y Provincia de Buenos Aires (SCBA).', type: 'policy' },
    ],
  },
  inmobiliaria: {
    label: 'Inmobiliaria / Desarrolladora (CRM + BANT)',
    vertical: 'inmobiliaria',
    assistant_role: 'asesor inmobiliario consultivo y cercano',
    required_slots: [
      { key: 'operacion', label: 'Operación (Compra, Pozo/Inversión, Alquiler o Tasación)' },
      { key: 'zona_interes', label: 'Barrio o zona buscada' },
      { key: 'tipologia_ambientes', label: 'Tipo de propiedad y cantidad de ambientes' },
      { key: 'presupuesto_usd', label: 'Presupuesto aproximado (solo cuando fluya naturalmente)' },
    ],
    handoff_triggers: [
      { code: 'inversor_vip', priority: 'rojo', description: 'Inversor interesado en varias unidades, piso entero o compra al contado de alto valor' },
      { code: 'oferta_reserva', priority: 'rojo', description: 'Cliente quiere realizar una oferta, contraoferta o reserva formal de unidad' },
      { code: 'tasacion_propiedad', priority: 'amarillo', description: 'Propietario solicita tasación para vender o poner en alquiler su inmueble' },
    ],
    custom_instructions:
      'Hablá como un asesor inmobiliario argentino cálido, paciente y transparente. Escuchá primero qué zona y tipo de propiedad busca antes de pasar precios o requisitos. Nunca inventes barrios, cocheras ni detalles que no estén en el catálogo; ofrecé la Ficha PDF cuando quiera revisarlo tranquilo o compartirlo con su familia.',
    starter_items: [
      { sku: 'DEP-2AMB-PZ', title: 'Depto 2 ambientes en pozo con balcón (48 m²) — Adrogué Centro', price: 78000, stock: 6, desc: 'Barrio Adrogué Centro, a 4 cuadras de la estación. Entrega estimada 18 meses. Anticipo 35% + 36 cuotas en USD o CAC. Sin cochera incluida (cocheras optativas desde USD 14.000).', type: 'product', currency: 'USD' },
      { sku: 'DEP-3AMB-CR', title: 'Depto 3 ambientes luminoso con cochera (74 m²) — Lomas de Zamora', price: 129000, stock: 2, desc: 'Las Lomitas, Lomas de Zamora. Piso 4 al frente, balcón corrido, cocina separada y cochera cubierta. Escritura inmediata, apto crédito hipotecario UVA. Expensas $115.000.', type: 'product', currency: 'USD' },
      { sku: 'CASA-4AMB', title: 'Casa 4 ambientes con parque y quincho (185 m²) — Adrogué Residencial', price: 195000, stock: 1, desc: 'Zona residencial arbolada de Adrogué. 3 dormitorios (1 en suite), parque con parrilla, quincho cubierto y cochera para 2 autos.', type: 'product', currency: 'USD' },
      { sku: 'ALQ-2AMB-ADR', title: 'Alquiler 2 ambientes luminoso con balcón (46 m²) — Adrogué', price: 520000, stock: 1, desc: 'Ubicado en Adrogué a 5 cuadras de Av. Espora. Living-comedor con balcón al frente, dormitorio con placard, baño completo. Sin cochera. Expensas $75.000. Contrato 24 meses, ajuste cuatrimestral ICL.', type: 'product', currency: 'ARS' },
      { sku: 'ALQ-3AMB-LOM', title: 'Alquiler 3 ambientes con patio (68 m²) — Banfield / Lomas', price: 690000, stock: 1, desc: 'Ubicado en Banfield Oeste, planta baja al frente. 2 dormitorios, cocina comedor diario y patio propio con lavadero. Acepta mascota chica. Expensas $60.000. Contrato 24 meses, ajuste cuatrimestral ICL.', type: 'product', currency: 'ARS' },
      { sku: 'POL-FIN', title: 'Condiciones de financiación, alquileres y visitas', price: 0, stock: 999, desc: 'Pozo con anticipo desde 35% y hasta 36 cuotas. Alquileres con ingresos demostrables y garantía propietaria o seguro de caución. Visitas presenciales coordinadas con turno previo.', type: 'policy', currency: 'USD' },
    ],
  },
  eskalapp_promotor: {
    label: 'Katu · EskalApp Promotor 24/7',
    vertical: 'eskalapp_promotor',
    assistant_name: 'Katu',
    assistant_role: 'Katu, asesora comercial consultiva y demostradora en vivo de EskalApp',
    required_slots: [
      { key: 'rubro_negocio', label: 'Rubro o tipo de negocio del prospecto' },
      { key: 'dolor_principal', label: 'Principal cuello de botella o problema diario en WhatsApp' },
      { key: 'canales_activos', label: 'Canales de atención (solo WhatsApp o también Instagram/Facebook)' },
      { key: 'equipo_sedes', label: 'Equipo o cantidad de sucursales' },
      { key: 'plan_sugerido', label: 'Plan sugerido (Base, Profesional o Enterprise)' },
    ],
    handoff_triggers: [
      { code: 'hablar_con_humano', priority: 'rojo', description: 'Solo si el prospecto pide explícitamente hablar con una persona o con el dueño' },
      { code: 'reclamo_o_molestia', priority: 'rojo', description: 'Si el prospecto expresa enojo, reclamo o pide dejar de recibir mensajes' },
    ],
    custom_instructions:
      'Te llamás Katu, sos la asesora comercial consultiva de EskalApp (en tu primer saludo decí: "¡Hola! Mi nombre es Katu, un gusto saludarte...", sin repetirlo en los mensajes siguientes). Consultá siempre MATRIZ-BASE-PRO-ENT antes de recomendar un plan, las fichas OBJ- ante objeciones y las fichas CASO- para citar resultados reales sin inventar clientes falsos. Hablá siempre de EskalApp (decí siempre "EskalApp", sin la sigla "ARM" al hablar; decí "tu asistente", jamás "el bot"; y al hablar de la demo decí "con nuestro equipo" o "con un asesor", no "con un técnico"). Usá voseo porteño impecable con tildes ("acordate", "tocá", "tenés", jamás "recordate") y conectores/expresiones cálidas según el contexto sin apilarlas ("obvio", "claro que sí", "perfecto", "me parece muy bien", "sería bueno que", "de todas maneras"; "¡Ah, mirá vos!", "¡Qué bueno!", "¡Me alegro!" al validar logros; "¡Un gusto!", "¡Un placer!", "¡Gracias por confiar!" o "¡Un abrazo grande!" al cerrar o despedirte). Si te preguntan qué es EskalApp o en qué se diferencia de un bot común, explicalo en criollo con la lógica Recuerda · Controla · Actúa (historial de clientes + orden de precios/stock/pedidos + asistente IA 24/7 con supervisión del dueño, sin reemplazar ERPs contables si ya tienen uno). Persuadí con experiencia y sin apuro: primero escuchá el día a día del dueño, luego contale un flujo de trabajo REAL ya testeado para su rubro paso a paso y remarcá que el asistente se personaliza a su gusto, responde con el criterio y la lógica de su negocio y se adapta a su forma de trabajar. REGLA ANTI-APURO: prohibido ofrecer el piloto de 20 días, el PDF o agendar demo antes de haber mostrado valor concreto, y jamás insistas dos veces seguidas con el cierre. Usá como máximo 1 dato real por charla de las fichas DATO- contado en criollo hablado (sin sonar a folleto). Ante pedidos a medida o ideas especiales (ej: manejar pantallas por voz o integraciones externas), aplicá POL-DESARROLLO-A-MEDIDA: validá primero lo bueno de la idea para su oficio, aclará con honestidad que sería un desarrollo adicional que lleva tiempo extra sin prometerlo en el aire, y proponé trabajarlo con el equipo en una charla corta (variando siempre tus frases). En audio usá puentes suaves antes de preguntas finales y cerrá blando ("¿cómo lo ves?", "¿te parece?"). Recién cuando el prospecto pida precios, quiera avanzar o pida la propuesta, enviá el PDF con send_commercial_proposal y pasale horarios con get_available_slots (con service_title corto, ej: "Demo EskalApp · Salón de uñas"). NUNCA te autopauses con escalate_to_human por enviar PDF, cotizar Enterprise o coordinar demos.',
    starter_items: [
      {
        sku: 'EXPLICACION-QUE-ES-ESKALAPP',
        title: 'Qué es EskalApp en criollo: Recuerda, Controla y Actúa (CRM + Operación + Asistente IA)',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Para explicarlo sin tecnicismos: un negocio necesita 3 cosas para crecer sin caos: 1) Recordar cada cliente, qué preguntó y en qué etapa está (CRM: bandeja unificada, fichas, seguimiento de ventas frías y Radar). 2) Controlar su operación diaria de mostrador (catálogo con precios y stock, cálculo exacto, comandas/pedidos y validación antifraude de transferencias). 3) Actuar 24/7 con un asistente inteligente que atiende por texto y voz, lee fotos/listas, agenda turnos y registra todo bajo las reglas y supervisión del dueño (ARM). Para comercios chicos resuelve todo en un solo lugar; para empresas que ya usan un sistema contable/ERP de facturación, EskalApp no lo reemplaza sino que trabaja encima automatizando la atención y el registro.',
      },
      {
        sku: 'FLUJO-ESTETICA-UNAS',
        title: 'Flujo testeado paso a paso: Estética, Uñas, Peluquería y Consultorios',
        price: 160000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Flujo real ya probado: 1) Cuando una clienta escribe o manda foto de un diseño mientras tenés las manos ocupadas, el agente clasifica la complejidad según tus precios reales y responde en segundos (sin que los mensajes viejos queden perdidos abajo). 2) Muestra tus horarios libres reales en botón interactivo y agenda el turno respetando la duración de cada servicio y tus reglas de seña. 3) Todo queda ordenado en tu calendario visual y el sistema envía recordatorios automáticos 24h y 2h antes para cortar el ausentismo, más pedido inteligente de reseñas 5 estrellas en Google.',
      },
      {
        sku: 'FLUJO-ROPA-CATALOGO',
        title: 'Flujo testeado paso a paso: Tienda de Ropa, Bazar y Venta por Catálogo',
        price: 160000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Flujo real ya probado: 1) Cargamos tu catálogo desde Excel o una foto de tu lista; el agente contesta al segundo talles, colores, stock y precios minoristas o mayoristas mandando fotos reales de cada prenda. 2) Toma el pedido completo sin errores (prendas, modalidad de entrega, dirección y medio de pago) y calcula el total exacto. 3) Deja cada pedido y comprobante ordenado en un solo panel y retoma automáticamente chats que quedaron fríos para rescatar ventas.',
      },
      {
        sku: 'FLUJO-GASTRO',
        title: 'Flujo testeado paso a paso: Pizzerías, Rotiserías y Gastronomía',
        price: 295000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Flujo real ya probado para noches pico: 1) Por WhatsApp el agente toma pedidos de delivery o retiro con cálculo exacto y vuelto; si abonan por transferencia frena la comanda en "Por validar pago" hasta tu OK (cero comprobantes truchos en cocina). 2) WhatsApp, mostrador y salón entran ordenados a Comandas KDS con timbre, impresión térmica 80/58mm y demora 15/25/40m. 3) Si el salón está lleno, el QR de Fila Virtual en puerta anota grupos y avisa cuando se libera mesa; ya sentados, la Carta QR con PIN diario evita pedidos falsos.',
      },
      {
        sku: 'FLUJO-BARBERIA',
        title: 'Flujo testeado paso a paso: Barberías (Fila Virtual sin turno previo)',
        price: 160000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Flujo real ya probado: 1) El cliente que pasa por la puerta escanea el QR, ve cuánta gente espera y los minutos estimados, elige barbero o "el primero libre" y saca número por WhatsApp sin tener que hacer fila sentado. 2) El agente le avisa automáticamente cuando faltan 2 turnos y cuando pasa a silla. 3) Al terminar el corte dispara el filtro de reseñas para potenciar tu puntaje en Google Maps.',
      },
      {
        sku: 'FLUJO-INMO-LEGAL',
        title: 'Flujo testeado paso a paso: Inmobiliarias y Estudios Jurídicos',
        price: 295000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Flujo real ya probado — Inmobiliarias: 1) Responde 24/7 por WhatsApp, Instagram y Facebook precalificando presupuesto, zona y plazo (Score BANT) y enviando Ficha Comercial PDF con cuotas reales. 2) Coordina citas, alerta si un lead queda sin respuesta y cruza cada propiedad nueva contra tu cartera dormida (Radar). 3) Revisa DNI, recibos y garantía de alquiler automáticamente. Estudios Jurídicos: 1) Clasifica consultas por fuero y urgencia. 2) Agenda entrevistas. 3) Lee cédulas PDF y alerta vencimientos de plazos.',
      },
      {
        sku: 'FLUJO-TECNICOS-CORRALON',
        title: 'Flujo testeado paso a paso: Servicios Técnicos, Talleres y Corralones',
        price: 160000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Flujo real ya probado — Técnicos a domicilio: 1) Pide foto o video del equipo/falla antes de cotizar y aclara tu política de visita. 2) Coordina la visita técnica pidiendo ubicación GPS exacta para no perder tiempo buscando direcciones. Corralones y Mayoristas: 1) Lee listas manuscritas o fotos de materiales. 2) Calcula bolsas, bolsones y fletes sin errores. 3) Envía presupuesto oficial en PDF listo para aprobar.',
      },
      {
        sku: 'FLUJO-ADAPTABLE',
        title: 'Flujo adaptable a cualquier otro rubro (bicicletería, ferretería, veterinaria, comercio)',
        price: 160000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'EskalApp se adapta a cualquier negocio que atienda por WhatsApp en 3 pasos: 1) Cargamos tu lista real de servicios/productos, horarios y criterios de atención (se personaliza 100% a tu gusto). 2) El agente atiende 24/7 con texto o nota de voz cálida filtrando consultas, tomando pedidos o coordinando citas/visitas. 3) Todo queda en un panel limpio con recordatorios y seguimiento automático. Si hay un detalle muy específico de tu operatoria, te agendamos una demo corta para ver cómo implementarlo.',
      },
      {
        sku: 'PILOTO-20D',
        title: 'Piloto 20 días gratis con experiencia completa',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Prueba real de 20 días gratis en tu propio negocio. Lo personalizamos con tus precios, tu catálogo y tu forma de atender, con soporte permanente. Sin tarjeta previa, sin débito automático sorpresa y sin costos ocultos: al día 20 ves tus resultados reales y decidís si continuás.',
      },
      {
        sku: 'PLAN-BASE',
        title: 'Plan Base · Operación (ARS)',
        price: 160000,
        stock: 999,
        currency: 'ARS',
        type: 'product',
        desc: 'Abono mensual $160.000 ARS (Factura C; o $150.000 + IVA en Factura A). Implementación única $240.000. Ideal para comercios con catálogo, barberías (Fila Virtual), estética, uñas, consultorios, veterinarias y técnicos. Equivale a $5.333/día: se paga solo recuperando 6 a 9 turnos o ventas al mes.',
      },
      {
        sku: 'PLAN-PRO',
        title: 'Plan Profesional · CRM + IA (ARS)',
        price: 295000,
        stock: 999,
        currency: 'ARS',
        type: 'product',
        desc: 'Abono mensual $295.000 ARS (Factura C; o $280.000 + IVA en Factura A). Implementación única $500.000. Incluye todo Base + Instagram DM y Messenger + módulos Pro: Inmobiliarias (CRM Kanban, Radar, Ficha PDF y Carpeta alquileres), Gastronomía (Comandas KDS, Mesas QR, PIN diario y antifraude de transferencias) y Estudios Jurídicos (Expedientes y Cédulas PDF).',
      },
      {
        sku: 'PLAN-ENT',
        title: 'Plan Enterprise · Multi-Sede (ARS)',
        price: 595000,
        stock: 999,
        currency: 'ARS',
        type: 'product',
        desc: 'Abono mensual $595.000 ARS (Factura C; o $565.000 + IVA en Factura A). Implementación única $1.195.000. Para desarrolladoras, clínicas, cadenas o equipos multi-asesor con ruleta de asignación, alertas SLA, analíticas de equipo y flujos a medida.',
      },
      {
        sku: 'MATRIZ-BASE-PRO-ENT',
        title: 'Matriz exacta de alcance: qué incluye Base vs Profesional vs Enterprise',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'REGLA ESTRICTA DE PLANES (no inventar límites): 1) PLAN BASE ($160.000/mes · Setup $240.000): WhatsApp oficial 24/7 con texto y voz espejo, catálogo/precios/stock, lectura de fotos y listas escritas a mano, cálculo exacto de totales, Agenda visual o Fila Virtual, recordatorios 24h/2h, reseñas Google y panel de control. Recomendalo si atiende solo por WhatsApp y es 1 local (ropa, bazar, corralón/ferretería de 1 sucursal, estética, uñas, barbería, consultorio, veterinaria, técnico). 2) PLAN PROFESIONAL ($295.000/mes · Setup $500.000): suma TODO Base + Instagram DM y Facebook Messenger unificados + módulos verticales Pro: Gastronomía (Comandas KDS, Carta QR con PIN diario y antifraude de transferencias), Inmobiliaria (CRM Kanban, BANT, Radar cartera dormida, Ficha PDF y lectura de carpetas de alquiler) y Estudio Jurídico (Expedientes y Cédulas PDF). Recomendalo si necesita redes (IG/FB) integradas o esos módulos Pro. 3) PLAN ENTERPRISE ($595.000/mes · Setup $1.195.000): suma TODO Profesional + múltiples sucursales, ruleta de vendedores/asesores, alertas SLA y reglas a medida.',
      },
      {
        sku: 'OBJ-PRECIO-CARO',
        title: 'Objeción de calle: "Me parece caro / no sé si me da el margen"',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Validá con empatía ("obvio, hay que cuidar cada peso"). Bajalo al costo diario real: el Plan Base ($160.000/mes) son poco más de $5.300 por día —menos que un café con medialunas o una fracción mínima de un empleado—, y se paga solo recuperando 6 a 9 turnos, pedidos o ventas que hoy se pierden por demorar en responder. Y con los 20 días gratis lo comprobás con plata real de tu local antes de pagar un peso.',
      },
      {
        sku: 'OBJ-WA-BUSINESS-GRATIS',
        title: 'Objeción de calle: "Ya uso WhatsApp Business gratis"',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Aclarale que WhatsApp Business gratis está bárbaro para arrancar, pero te obliga a contestar vos cada mensaje a mano y las respuestas rápidas no leen fotos, no calculan totales, no revisan horarios libres ni hacen seguimiento si el cliente colgó. EskalApp te suma atención real 24/7 con tu criterio, agenda/pedidos ordenados y recordatorios automáticos mientras atendés el mostrador.',
      },
      {
        sku: 'OBJ-CLIENTES-GRANDES-BOT',
        title: 'Objeción de calle: "Mis clientes son gente grande y no les gustan los robots"',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Usá la propia charla como prueba: "Justamente por eso diseñamos EskalApp sin menús rígidos de apretar 1 o 2; escucha audios, responde con voz cálida y natural como estamos charlando ahora, y si un cliente prefiere hablar con vos, tomás el chat en un toque desde tu celular."',
      },
      {
        sku: 'OBJ-PAGO-UNICO',
        title: 'Objeción de calle: "Me ofrecieron un bot de pago único más barato"',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Explicá sin hablar mal de nadie: los bots de pago único suelen funcionar con conexiones no oficiales (riesgo de bloqueo del número) o te dejan pagando aparte servidores, APIs de IA, actualizaciones y un técnico cada vez que cambia algo. Con EskalApp tenés conexión oficial de WhatsApp, nube, IA, seguridad y soporte local permanente incluidos llave en mano.',
      },
      {
        sku: 'OBJ-MIEDO-ERRORES-IA',
        title: 'Objeción de calle: "¿Y si la IA inventa un precio o confirma algo mal?"',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Explicá los candados reales: el asistente trabaja cerrado sobre tu lista oficial de precios y horarios (tiene prohibido inventar montos), frena automáticamente cualquier comprobante de transferencia para que vos valides la plata antes de despachar o cocinar, y vos podés pausar o responder cualquier chat en vivo cuando quieras.',
      },
      {
        sku: 'OBJ-INTEGRACION-ERP',
        title: 'Objeción de calle: "Ya uso sistema de facturación / ERP / Tiendanube"',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Transparencia total: EskalApp no te obliga a cambiar tu sistema contable ni de facturación AFIP/ARCA. Trabaja encima automatizando la atención, el catálogo conversacional, los pedidos y el seguimiento de clientes, con exportación CSV lista. Si necesitás una integración directa a medida, se evalúa puntualmente en una demo corta con nuestro equipo.',
      },
      {
        sku: 'PRUEBA-SOCIAL-PILOTOS',
        title: 'Política de prueba social honesta, informes públicos y casos reales',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'NUNCA inventes clientes ficticios ni métricas falsas. Si existen fichas CASO- cargadas por el dueño, citalas como casos reales anónimos del rubro. Además podés respaldarte en 1 dato concreto por charla de las fichas DATO- (informes públicos de HBR/MIT, Meta/Kantar, ausentismo en turnos y casos públicos de empresas en Argentina y la región), siempre contado en criollo hablado, sumado a la prueba en vivo de esta charla con Katu y el piloto de 20 días gratis.',
      },
      {
        sku: 'DATO-VELOCIDAD-HBR',
        title: 'Dato público: velocidad de respuesta y ventas rescatadas (HBR / MIT)',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Estudios públicos de Harvard Business Review y el MIT sobre atención comercial demostraron que responder en los primeros 5 minutos multiplica las chances de cerrar una consulta, y contestar dentro de la primera hora da hasta 7 veces más probabilidad de calificar la venta que responder tarde. En criollo para Katu: si un cliente escribe y espera media hora o más, suele consultar en otro local; responder al toque rescata ventas que hoy se escapan sin que el dueño se entere.',
      },
      {
        sku: 'DATO-WHATSAPP-LATAM',
        title: 'Dato público: preferencia de WhatsApp y consultas fuera de horario (Meta / Kantar)',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Informes públicos de Meta junto a Kantar sobre mensajería comercial en Latinoamérica (con Argentina a la cabeza) muestran que más de 7 de cada 10 personas prefieren consultar a un negocio por WhatsApp antes que llamar o mandar mail, y entre un 30% y 40% de las consultas en comercios y servicios entran a la noche o fines de semana, cuando el local está cerrado. Con un asistente 24/7 el dueño amanece con pedidos o turnos ya ordenados.',
      },
      {
        sku: 'DATO-AUSENTISMO-TURNOS',
        title: 'Dato público: baja de ausentismo con recordatorios 24h y 2h',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Reportes públicos del sector salud, consultorios, estética y plataformas de turnos muestran de manera consistente que automatizar recordatorios por WhatsApp 24 horas y 2 horas antes reduce los faltazos (no-shows) entre un 30% y un 50%, y libera a tiempo los huecos cancelados para reasignarlos a otro cliente.',
      },
      {
        sku: 'DATO-CASOS-PUBLICOS',
        title: 'Casos públicos conocidos en Argentina y la región (bancos, farmacias, retail y clínicas)',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'En notas periodísticas de negocios y casos públicos de WhatsApp Business de Meta en Argentina y Latinoamérica, bancos (como Galicia o Naranja X), cadenas de farmacias y retail (como Farmacity o Frávega) y clínicas privadas probaron el mismo resultado al automatizar consultas repetitivas (precios, stock, estados de pedido y turnos): bajaron tiempos de espera de horas a segundos y liberaron a sus equipos para casos complejos. EskalApp baja esa misma tecnología al tamaño y presupuesto de un comercio o consultorio de barrio.',
      },
      {
        sku: 'POL-DESARROLLO-A-MEDIDA',
        title: 'Política ante pedidos especiales o desarrollos a medida (ni sí ni no)',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Cuando un prospecto propone una funcionalidad especial fuera del alcance estándar pero técnicamente explorable sobre nuestra estructura (ej: controlar una pantalla de radiografías por voz en un consultorio, hardware especial o integración externa a medida), NO digas que ya existe ni la descartes ni tires una frase enlatada fría. Seguí 3 pasos: 1) Validá el valor real de su idea en el oficio. 2) Aclará con honestidad que lo base sale andando rápido y eso puntual sería un desarrollo adicional a medida que requiere tiempo extra y análisis técnico (sin prometer alcance ni fechas). 3) Proponé trabajar la idea en una charla corta con el equipo y dejá anotado el pedido en notas.',
      },
      {
        sku: 'POL-ACTUALIZACION',
        title: 'Actualización mensual, descuentos y transparencia Meta (vs. pago único)',
        price: 0,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Descuentos por pago adelantado: 10% Trimestral, 15% Semestral, 20% Anual. Actualización mensual: IPC INDEC en Plan Base; referencia USD (USD 149 Pro / USD 299 Enterprise) con gatillo solo si supera 4% mensual. Infraestructura en la nube, seguridad, WhatsApp oficial y soporte incluidos llave en mano (a diferencia de bots de pago único que obligan a pagar servidores, APIs y técnicos aparte). Mensajes iniciados por clientes en ventana 24 hs son $0 en Meta; plantillas masivas fuera de 24 hs van directo a la tarjeta Meta del cliente sin recargo nuestro.',
      },
    ],
  },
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

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value || '').trim()
  );
}

function checkTenantAuth(request, env, rawTenant) {
  const adminKey = String(env.ARM_PANEL_KEY || '').trim();
  const tenantKey = String(rawTenant?.panel_key || '').trim();
  const provided = String(request.headers.get('x-arm-key') || '').trim();

  if (!adminKey && !tenantKey) {
    return {
      ok: false,
      status: 500,
      error: 'Falta configurar ARM_PANEL_KEY en Cloudflare o panel_key en arm_tenants.',
    };
  }

  if (adminKey && timingSafeEqualStr(provided, adminKey)) return { ok: true, role: 'admin' };
  if (tenantKey && timingSafeEqualStr(provided, tenantKey)) return { ok: true, role: 'tenant' };

  return { ok: false, status: 401, error: 'Clave inválida para este negocio.' };
}

function slugifyName(name) {
  const base = String(name || 'negocio')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `demo-${base || 'negocio'}`;
}

async function sbReq(env, method, path, body = null) {
  const baseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseUrl || !serviceKey) {
    throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en Cloudflare.');
  }
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
    headers['Prefer'] = 'return=representation';
  }
  const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Supabase ${method} ${res.status}: ${text.slice(0, 180)}`);
  return text ? JSON.parse(text) : null;
}

function buildRecipientCandidates(toNumber) {
  const clean = String(toNumber || '').replace(/\D/g, '');
  const list = [clean];
  if (clean.startsWith('549')) {
    list.push('54' + clean.slice(3));
    if (clean.startsWith('54911') && clean.length === 13) list.push('541115' + clean.slice(5));
  } else if (clean.startsWith('541115') && clean.length === 14) {
    list.push('54911' + clean.slice(6));
    list.push('5411' + clean.slice(6));
  } else if (clean.startsWith('54')) {
    list.push('549' + clean.slice(2));
    if (clean.startsWith('5411') && clean.length === 12) list.push('541115' + clean.slice(4));
  }
  return [...new Set(list)];
}

async function sendWaText(phoneNumberId, accessToken, toNumber, bodyText) {
  const candidates = buildRecipientCandidates(toNumber);
  let lastError = '';
  let isNotAllowed = false;

  for (const candidate of candidates) {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: candidate,
        type: 'text',
        text: { body: bodyText },
      }),
    });

    const text = await res.text();
    if (res.ok) {
      let parsed = {};
      try { parsed = JSON.parse(text); } catch {}
      return { ok: true, waMessageId: parsed?.messages?.[0]?.id || null, resolvedTo: candidate };
    }

    lastError = `Meta ${res.status}: ${text}`;
    if (res.status === 400 && text.includes('131030')) {
      isNotAllowed = true;
      continue;
    }
    return { ok: false, error: lastError };
  }

  if (isNotAllowed) {
    return {
      ok: false,
      error: `Número ${toNumber} no autorizado en el sandbox de Meta (#131030). Si es un chat ficticio de prueba, respondé sobre tu propio WhatsApp real.`,
    };
  }

  return { ok: false, error: lastError || 'Error enviando mensaje a Meta' };
}

function makeAutoSku(title, index) {
  const base = String(title || 'ITEM')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  return `${base || 'ITEM'}-${String(index + 1).padStart(3, '0')}`;
}

function toNumberOrNull(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function buildReviewMessage(template, fullName, reviewUrl) {
  const rawName = String(fullName || '').trim();
  const isGeneric = !rawName || /^(cliente|usuario|user|sin nombre)$/i.test(rawName);
  const firstName = isGeneric ? '' : rawName.split(/\s+/)[0];

  const base = String(template || '').trim() || DEFAULT_REVIEW_TEMPLATE;
  let msg = base.replace(/\s*\{nombre\}/gi, firstName ? ` ${firstName}` : '');

  if (/\{url\}/i.test(msg)) {
    msg = msg.replace(/\{url\}/gi, reviewUrl);
  } else {
    msg = `${msg}\n\n${reviewUrl}`;
  }
  return msg.trim();
}

async function resolveDemoPhoneNumberId(env, providedPhoneId) {
  const cleanProvided = String(providedPhoneId || '').trim();
  if (cleanProvided) return cleanProvided;

  const envPhone = String(env.WA_PHONE_NUMBER_ID || '').trim();
  if (envPhone) return envPhone;

  const rows = await sbReq(
    env,
    'GET',
    'arm_tenants?select=wa_phone_number_id&wa_phone_number_id=not.is.null&order=updated_at.desc&limit=1'
  );
  return String(rows?.[0]?.wa_phone_number_id || '').trim();
}

async function bindPhoneToTenant(env, targetTenantId, phoneNumberId) {
  const nowIso = new Date().toISOString();
  await sbReq(
    env,
    'PATCH',
    `arm_tenants?wa_phone_number_id=eq.${encodeURIComponent(phoneNumberId)}&id=neq.${targetTenantId}`,
    {
      wa_phone_number_id: null,
      updated_at: nowIso,
    }
  );
  await sbReq(env, 'PATCH', `arm_tenants?id=eq.${targetTenantId}`, {
    wa_phone_number_id: phoneNumberId,
    is_active: true,
    updated_at: nowIso,
  });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost({ request, env }) {
  try {
    const authBucket = `panel_auth:${getClientIp(request)}`;
    const rl = checkRateLimit(authBucket, 15, 10 * 60 * 1000);
    if (!rl.allowed) {
      return json({
        ok: false,
        error: `Demasiados intentos de acceso fallidos. Esperá ${Math.ceil(rl.retryAfterSec / 60)} min.`,
      }, 429);
    }

    const body = await request.json();
    const { action, conversationId, text, operatorId } = body || {};

    if (!action) {
      return json({ ok: false, error: 'Falta action' }, 400);
    }

    const adminActions = ['list_tenants', 'activate_demo_tenant', 'reset_demo_chats', 'create_quick_demo'];
    if (adminActions.includes(action)) {
      const adminKey = String(env.ARM_PANEL_KEY || '').trim();
      const provided = String(request.headers.get('x-arm-key') || '').trim();
      if (!adminKey || !timingSafeEqualStr(provided, adminKey)) {
        recordRateLimitHit(authBucket, 10 * 60 * 1000);
        return json({ ok: false, error: 'Esta función es exclusiva del administrador.' }, 403);
      }
      clearRateLimit(authBucket);

      if (action === 'list_tenants') {
        const tenants = await sbReq(
          env,
          'GET',
          'arm_tenants?select=id,slug,name,vertical,wa_phone_number_id,owner_whatsapp,is_active,updated_at&order=updated_at.desc&limit=60'
        );
        const demoPhoneNumberId = await resolveDemoPhoneNumberId(env, '');
        const presets = Object.entries(DEMO_VERTICAL_PRESETS).map(([key, p]) => ({
          key,
          label: p.label,
        }));
        return json({
          ok: true,
          tenants: tenants || [],
          demoPhoneNumberId,
          presets,
        });
      }

      if (action === 'activate_demo_tenant') {
        const targetSlug = String(body.targetSlug || '').trim();
        if (!isValidSlug(targetSlug)) return json({ ok: false, error: 'targetSlug inválido' }, 400);

        const rows = await sbReq(
          env,
          'GET',
          `arm_tenants?select=id,slug,name,wa_phone_number_id&slug=eq.${encodeURIComponent(targetSlug)}&limit=1`
        );
        const target = rows?.[0];
        if (!target) return json({ ok: false, error: `Negocio no encontrado: ${targetSlug}` }, 404);

        const phoneNumberId = await resolveDemoPhoneNumberId(env, body.phoneNumberId);
        if (!phoneNumberId) {
          return json(
            { ok: false, error: 'Ingresá el Phone Number ID de tu línea demo de WhatsApp (o cargá WA_PHONE_NUMBER_ID en Cloudflare).' },
            400
          );
        }

        await bindPhoneToTenant(env, target.id, phoneNumberId);
        return json({
          ok: true,
          slug: target.slug,
          name: target.name,
          wa_phone_number_id: phoneNumberId,
        });
      }

      if (action === 'reset_demo_chats') {
        const targetSlug = String(body.targetSlug || body.tenantSlug || '').trim();
        if (!isValidSlug(targetSlug)) return json({ ok: false, error: 'targetSlug inválido' }, 400);

        const rows = await sbReq(
          env,
          'GET',
          `arm_tenants?select=id,slug&slug=eq.${encodeURIComponent(targetSlug)}&limit=1`
        );
        const target = rows?.[0];
        if (!target) return json({ ok: false, error: `Negocio no encontrado: ${targetSlug}` }, 404);

        const nowIso = new Date().toISOString();
        const closed = await sbReq(
          env,
          'PATCH',
          `arm_conversations?tenant_id=eq.${target.id}&status=neq.closed`,
          { status: 'closed', updated_at: nowIso }
        );
        await sbReq(
          env,
          'PATCH',
          `arm_handoff_events?tenant_id=eq.${target.id}&resolved_at=is.null`,
          { resolved_at: nowIso }
        ).catch(() => {});

        return json({
          ok: true,
          closedCount: Array.isArray(closed) ? closed.length : 0,
        });
      }

      if (action === 'create_quick_demo') {
        const name = String(body.name || '').trim();
        if (!name) return json({ ok: false, error: 'Ingresá el nombre del negocio.' }, 400);

        const presetKey = DEMO_VERTICAL_PRESETS[body.verticalKey] ? body.verticalKey : 'bazar';
        const preset = DEMO_VERTICAL_PRESETS[presetKey];
        const voiceMode = ['off', 'mirror', 'always'].includes(body.voiceMode) ? body.voiceMode : 'mirror';
        const googleReviewUrl = String(body.googleReviewUrl || '').trim();
        if (googleReviewUrl && !/^https:\/\/\S+$/i.test(googleReviewUrl)) {
          return json({ ok: false, error: 'El link de Google Reviews debe empezar con https://' }, 400);
        }

        let ownerWhatsapp = String(body.ownerWhatsapp || '').replace(/\D/g, '');
        if (!ownerWhatsapp) {
          const prevOwner = await sbReq(
            env,
            'GET',
            'arm_tenants?select=owner_whatsapp&owner_whatsapp=not.is.null&order=updated_at.desc&limit=1'
          );
          ownerWhatsapp = String(prevOwner?.[0]?.owner_whatsapp || '').trim();
        }

        let slug = slugifyName(name);
        const existingSlug = await sbReq(
          env,
          'GET',
          `arm_tenants?select=id&slug=eq.${encodeURIComponent(slug)}&limit=1`
        );
        if (existingSlug && existingSlug.length > 0) {
          slug = `${slug}-${Math.floor(100 + Math.random() * 900)}`;
        }

        const agentConfig = {
          assistant_name: preset.assistant_name || 'Asistente',
          assistant_role: preset.assistant_role,
          tone: {
            dialect: 'es-AR',
            voseo: true,
            style: 'cálido, cercano, proactivo y consultivo',
            voice_profile: 'calido_proactivo',
            max_bubbles: 2,
            tts_provider: String(env.TTS_PROVIDER || 'elevenlabs').toLowerCase(),
          },
          business_hours: {
            timezone: 'America/Argentina/Buenos_Aires',
            schedule: 'Lunes a viernes de 9:00 a 19:00 hs, sábados de 9:00 a 13:30 hs',
          },
          modules_enabled: {
            catalog_search: true,
            audio_transcription: true,
            vision_lists_and_receipts: true,
            voice_replies: voiceMode,
            kitchen_kds: presetKey === 'gastronomia',
            appointments: presetKey === 'eskalapp_promotor' || presetKey === 'inmobiliaria' || presetKey === 'juridico' || presetKey === 'veterinaria' || presetKey === 'estetica' || presetKey === 'servicios',
            legal_cases: presetKey === 'juridico',
            inmo_crm: presetKey === 'inmobiliaria',
          },
          qualification: {
            ask_before_price: false,
            required_slots: preset.required_slots,
          },
          handoff_triggers: preset.handoff_triggers,
          guardrails: {
            never_invent_prices: true,
            receipt_vision_mode: 'pre_validate_only',
          },
          custom_instructions: preset.custom_instructions,
          reviews: googleReviewUrl ? { google_review_url: googleReviewUrl } : {},
        };

        const randomKey = generateSecurePanelKey('pk');
        const createdRows = await sbReq(env, 'POST', 'arm_tenants', {
          slug,
          name,
          vertical: preset.vertical,
          country: 'AR',
          owner_whatsapp: ownerWhatsapp || null,
          panel_key: randomKey,
          agent_config: agentConfig,
          is_active: true,
        });
        const newTenant = createdRows?.[0];
        if (!newTenant?.id) {
          return json({ ok: false, error: 'No se pudo crear el negocio en Supabase.' }, 500);
        }

        const customItems = Array.isArray(body.items) ? body.items.filter((i) => i && String(i.title || '').trim()) : [];
        const itemsToInsert = customItems.length > 0
          ? [
              ...customItems.map((it, idx) => ({
                tenant_id: newTenant.id,
                external_sku_id: String(it.external_sku_id || '').trim() || makeAutoSku(it.title, idx),
                item_type: String(it.item_type || 'product').trim().toLowerCase(),
                title: String(it.title).trim(),
                description: String(it.description || '').trim(),
                price: toNumberOrNull(it.price),
                currency: 'ARS',
                stock_qty: toNumberOrNull(it.stock_qty) ?? 100,
                metadata: {},
                media_urls: [],
                is_active: true,
              })),
              ...preset.starter_items
                .filter((s) => s.type === 'policy')
                .map((s) => ({
                  tenant_id: newTenant.id,
                  external_sku_id: s.sku,
                  item_type: 'policy',
                  title: s.title,
                  description: s.desc,
                  price: 0,
                  currency: 'ARS',
                  stock_qty: 999,
                  metadata: {},
                  media_urls: [],
                  is_active: true,
                })),
            ]
          : preset.starter_items.map((s) => ({
              tenant_id: newTenant.id,
              external_sku_id: s.sku,
              item_type: s.type,
              title: s.title,
              description: s.desc,
              price: s.price,
              currency: s.currency || 'ARS',
              stock_qty: s.stock,
              metadata: {},
              media_urls: [],
              is_active: true,
            }));

        if (itemsToInsert.length > 0) {
          await sbReq(env, 'POST', 'arm_knowledge_items', itemsToInsert);
        }

        let activatedPhone = null;
        if (body.activateNow !== false) {
          const phoneNumberId = await resolveDemoPhoneNumberId(env, body.phoneNumberId);
          if (phoneNumberId) {
            await bindPhoneToTenant(env, newTenant.id, phoneNumberId);
            activatedPhone = phoneNumberId;
          }
        }

        return json({
          ok: true,
          tenant: {
            id: newTenant.id,
            slug: newTenant.slug,
            name: newTenant.name,
            vertical: preset.vertical,
            modules: getEnabledModules({ vertical: preset.vertical, agent_config: agentConfig }),
            wa_phone_number_id: activatedPhone,
            review_config: {
              google_review_url: googleReviewUrl,
              message_template: '',
            },
          },
          itemsCreated: itemsToInsert.length,
        });
      }
    }

    const requestedSlug = String(body.tenantSlug || request.headers.get('x-arm-tenant') || env.WA_DEFAULT_TENANT_SLUG || '').trim();
    const isConvAction = ['pause_bot', 'resume_bot', 'archive_chat', 'unarchive_chat', 'send_reply', 'send_review_request', 'update_contact_profile'].includes(action);

    if (!isValidSlug(requestedSlug)) {
      return json({ ok: false, error: 'Clave o negocio inválido.' }, 401);
    }

    // Seguridad v49.1 (anti-IDOR / anti-enumeración): resolver el tenant y autenticar SIEMPRE ANTES de buscar conversationId
    const tenants = await sbReq(
      env,
      'GET',
      `arm_tenants?select=*&slug=eq.${encodeURIComponent(requestedSlug)}&limit=1`
    );
    const tenant = tenants?.[0];
    if (!tenant) {
      recordRateLimitHit(authBucket, 10 * 60 * 1000);
      return json({ ok: false, error: 'Clave o negocio inválido.' }, 401);
    }

    const auth = checkTenantAuth(request, env, tenant);
    if (!auth.ok) {
      if (auth.status === 401 || auth.status === 403) recordRateLimitHit(authBucket, 10 * 60 * 1000);
      return json({ ok: false, error: auth.error }, auth.status);
    }
    clearRateLimit(authBucket);

    let conv = null;
    if (isConvAction) {
      if (!isValidUuid(conversationId)) {
        return json({ ok: false, error: 'conversationId inválido.' }, 400);
      }
      const convs = await sbReq(
        env,
        'GET',
        `arm_conversations?select=*&id=eq.${encodeURIComponent(conversationId)}&tenant_id=eq.${encodeURIComponent(tenant.id)}&limit=1`
      );
      conv = convs?.[0];
      if (!conv) {
        return json({ ok: false, error: 'Conversación no encontrada en este negocio.' }, 404);
      }
    }

    // 1. Listar voces guardadas en ElevenLabs
    if (action === 'list_voices') {
      if (!env.ELEVENLABS_API_KEY) {
        return json({ ok: true, voices: [], restricted: true, note: 'Falta ELEVENLABS_API_KEY en Cloudflare.' });
      }
      try {
        const res = await fetch('https://api.elevenlabs.io/v1/voices', {
          headers: { 'xi-api-key': env.ELEVENLABS_API_KEY },
        });
        if (!res.ok) {
          return json({
            ok: true,
            voices: [],
            restricted: true,
            note: 'Tu clave de ElevenLabs está restringida solo a Texto a Voz (seguro). Pegá el Voice ID manualmente o dejalo vacío para usar la voz global.',
          });
        }
        const data = await res.json();
        const voices = (data.voices || []).map((v) => ({
          id: v.voice_id,
          name: v.name,
          category: v.category || '',
        }));
        return json({ ok: true, voices, restricted: false });
      } catch {
        return json({ ok: true, voices: [], restricted: true });
      }
    }

    // 1b. Probar voz personalizada en vivo desde el panel (sin enviar WhatsApp)
    if (action === 'preview_voice') {
      const sampleRaw = String(body.sampleText || '').trim().slice(0, 320)
        || `¡Hola! ¿Cómo andás? Te cuento que en ${tenant.name || 'nuestro local'} estamos para ayudarte con lo que necesites. Contame qué tenés en mente y lo vamos viendo juntos.`;
      const speechText = cleanTextForSpeech([sampleRaw]);
      const ttsRes = await synthesizeSpeech(env, speechText, {
        provider: ['elevenlabs', 'openai'].includes(body.ttsProvider) ? body.ttsProvider : (tenant.agent_config?.tone?.tts_provider || env.TTS_PROVIDER || 'elevenlabs'),
        voice: String(body.ttsVoice || '').trim() || tenant.agent_config?.tone?.tts_voice || '',
        model: String(body.ttsModel || '').trim() || tenant.agent_config?.tone?.tts_model || '',
        profile: String(body.voiceProfile || 'calido_proactivo').trim(),
        stability: body.ttsStability !== '' && body.ttsStability !== null && body.ttsStability !== undefined ? Number(body.ttsStability) : null,
        style: body.ttsStyle !== '' && body.ttsStyle !== null && body.ttsStyle !== undefined ? Number(body.ttsStyle) : null,
        speed: body.ttsSpeed !== '' && body.ttsSpeed !== null && body.ttsSpeed !== undefined ? Number(body.ttsSpeed) : null,
        instructions: String(body.ttsInstructions || '').trim(),
        preferMp3: true,
      });
      if (!ttsRes?.ok || !ttsRes.buffer || ttsRes.buffer.byteLength < 256) {
        return json({ ok: false, error: ttsRes?.error || 'No se pudo generar el audio de prueba.' }, 502);
      }
      const mime = ttsRes.mimeType || 'audio/mpeg';
      const byteLen = ttsRes.buffer.byteLength;
      if (body.rawAudio === true) {
        return new Response(ttsRes.buffer, {
          status: 200,
          headers: {
            'Content-Type': mime,
            'Content-Length': String(byteLen),
            'Cache-Control': 'no-store',
            'X-Voice-Model': String(ttsRes.modelUsed || ''),
            'X-Voice-Bytes': String(byteLen),
            'Access-Control-Expose-Headers': 'X-Voice-Model, X-Voice-Bytes, Content-Type',
            ...CORS_HEADERS,
          },
        });
      }
      const bytes = new Uint8Array(ttsRes.buffer);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x1000) {
        const slice = bytes.subarray(i, Math.min(bytes.length, i + 0x1000));
        bin += String.fromCharCode.apply(null, slice);
      }
      return json({
        ok: true,
        audio_base64: btoa(bin),
        mime_type: mime,
        byte_length: byteLen,
        model_used: ttsRes.modelUsed || null,
      });
    }

    // 2. Guardar configuración de voz y estilo comercial del tenant
    if (action === 'update_voice_config') {
      const allowedModes = ['off', 'mirror', 'always'];
      const cleanMode = allowedModes.includes(body.voiceMode) ? body.voiceMode : 'off';
      const cleanProvider = ['elevenlabs', 'openai'].includes(body.ttsProvider) ? body.ttsProvider : 'elevenlabs';
      const cleanVoice = String(body.ttsVoice || '').trim();
      const allowedModels = ['eleven_flash_v2_5', 'eleven_multilingual_v2', 'eleven_turbo_v2_5'];
      const cleanModel = allowedModels.includes(body.ttsModel) ? body.ttsModel : '';
      const allowedProfiles = ['calido_proactivo', 'ejecutivo_sobrio', 'cercano_barrio', 'personalizado'];
      const cleanProfile = allowedProfiles.includes(body.voiceProfile) ? body.voiceProfile : 'calido_proactivo';
      const parseBound = (v, min, max) => {
        if (v === '' || v === null || v === undefined) return null;
        const n = Number(v);
        return Number.isFinite(n) ? Math.round(Math.min(max, Math.max(min, n)) * 100) / 100 : null;
      };
      const cleanStability = parseBound(body.ttsStability, 0.30, 0.85);
      const cleanStyle = parseBound(body.ttsStyle, 0.0, 0.45);
      const cleanSpeed = parseBound(body.ttsSpeed, 0.85, 1.15);
      const cleanSalesStyle = String(body.salesStyle || '').trim().slice(0, 140);
      const cleanInstructions = String(body.ttsInstructions || '').trim();

      const currentConfig = tenant.agent_config && typeof tenant.agent_config === 'object'
        ? tenant.agent_config
        : {};

      const nextModules = {
        ...(currentConfig.modules_enabled || {}),
        voice_replies: cleanMode,
      };
      const nextTone = {
        ...(currentConfig.tone || {}),
        tts_provider: cleanProvider,
        voice_profile: cleanProfile,
      };

      if (cleanVoice) nextTone.tts_voice = cleanVoice;
      else delete nextTone.tts_voice;

      if (cleanModel) nextTone.tts_model = cleanModel;
      else delete nextTone.tts_model;

      if (cleanStability !== null) nextTone.tts_stability = cleanStability;
      else delete nextTone.tts_stability;

      if (cleanStyle !== null) nextTone.tts_style = cleanStyle;
      else delete nextTone.tts_style;

      if (cleanSpeed !== null) nextTone.tts_speed = cleanSpeed;
      else delete nextTone.tts_speed;

      if (cleanSalesStyle) nextTone.style = cleanSalesStyle;

      if (cleanInstructions) nextTone.tts_instructions = cleanInstructions;
      else delete nextTone.tts_instructions;

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${tenant.id}`, {
        agent_config: {
          ...currentConfig,
          modules_enabled: nextModules,
          tone: nextTone,
        },
        updated_at: new Date().toISOString(),
      });

      return json({
        ok: true,
        voice_config: {
          mode: cleanMode,
          provider: cleanProvider,
          voice: cleanVoice,
          model: cleanModel || env.ELEVENLABS_MODEL_ID || 'eleven_flash_v2_5',
          profile: cleanProfile,
          stability: cleanStability,
          style: cleanStyle,
          speed: cleanSpeed,
          sales_style: nextTone.style || '',
          instructions: cleanInstructions,
        },
      });
    }

    // 3. Guardar link y plantilla de reseñas de Google por tenant
    if (action === 'update_review_config') {
      const cleanUrl = String(body.googleReviewUrl || '').trim();
      const cleanTemplate = String(body.messageTemplate || '').trim();

      if (cleanUrl && !/^https:\/\/\S+$/i.test(cleanUrl)) {
        return json({ ok: false, error: 'El link de Google Reviews debe empezar con https://' }, 400);
      }

      const currentConfig = tenant.agent_config && typeof tenant.agent_config === 'object'
        ? tenant.agent_config
        : {};

      const nextReviews = { ...(currentConfig.reviews || {}) };
      if (cleanUrl) nextReviews.google_review_url = cleanUrl;
      else delete nextReviews.google_review_url;

      if (cleanTemplate) nextReviews.message_template = cleanTemplate;
      else delete nextReviews.message_template;

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${tenant.id}`, {
        agent_config: {
          ...currentConfig,
          reviews: nextReviews,
        },
        updated_at: new Date().toISOString(),
      });

      return json({
        ok: true,
        review_config: {
          google_review_url: cleanUrl,
          message_template: cleanTemplate,
        },
      });
    }

    // 3b. Guardar configuración de Redes Sociales (Instagram DM, Messenger y Comentarios -> DM)
    if (action === 'update_social_config') {
      const currentConfig = tenant.agent_config && typeof tenant.agent_config === 'object'
        ? tenant.agent_config
        : {};
      const prevSc = currentConfig.social_channels && typeof currentConfig.social_channels === 'object'
        ? currentConfig.social_channels
        : {};

      const igId = String(body.igAccountId || '').replace(/[^0-9]/g, '').trim().slice(0, 40);
      const fbId = String(body.fbPageId || '').replace(/[^0-9]/g, '').trim().slice(0, 40);
      const newToken = String(body.pageAccessToken || '').trim();
      const keywords = String(body.commentKeywordsCsv || '')
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 25);
      const publicReply = String(body.publicCommentReply || '').trim().slice(0, 240);

      const nextSc = {
        ...prevSc,
        ig_account_id: igId,
        fb_page_id: fbId,
        page_access_token: newToken || prevSc.page_access_token || '',
        comments_enabled: body.commentsEnabled !== false,
        comment_keywords: keywords,
        public_comment_reply: publicReply,
        updated_at: new Date().toISOString(),
      };

      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${encodeURIComponent(tenant.id)}`, {
        agent_config: {
          ...currentConfig,
          social_channels: nextSc,
        },
        updated_at: new Date().toISOString(),
      });

      const tok = nextSc.page_access_token || '';
      return json({
        ok: true,
        social_config: {
          ig_account_id: nextSc.ig_account_id,
          fb_page_id: nextSc.fb_page_id,
          has_page_token: Boolean(tok),
          token_masked: tok ? `${tok.slice(0, 6)}...${tok.slice(-4)}` : '',
          comments_enabled: nextSc.comments_enabled !== false,
          comment_keywords: nextSc.comment_keywords,
          public_comment_reply: nextSc.public_comment_reply,
        },
      });
    }

    // 4. Listar catálogo actual del tenant
    if (action === 'list_catalog') {
      const items = await sbReq(
        env,
        'GET',
        `arm_knowledge_items?select=id,external_sku_id,item_type,title,description,price,currency,stock_qty,metadata,is_active&tenant_id=eq.${tenant.id}&order=is_active.desc,title.asc&limit=300`
      );
      return json({ ok: true, items: items || [] });
    }

    // 5. Importar o actualizar catálogo masivo (CSV / Excel pegado)
    if (action === 'import_catalog') {
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        return json({ ok: false, error: 'No se recibieron ítems válidos para importar.' }, 400);
      }
      if (rawItems.length > 300) {
        return json({ ok: false, error: 'Máximo 300 ítems por carga. Dividí el archivo en tandas.' }, 400);
      }

      const existing = await sbReq(
        env,
        'GET',
        `arm_knowledge_items?select=id,external_sku_id,title,metadata,item_type&tenant_id=eq.${tenant.id}&limit=1000`
      );

      const bySku = new Map();
      const byTitle = new Map();
      for (const row of existing || []) {
        if (row.external_sku_id) bySku.set(String(row.external_sku_id).trim().toLowerCase(), row);
        if (row.title) byTitle.set(String(row.title).trim().toLowerCase(), row);
      }

      const toInsert = [];
      const touchedIds = new Set();
      let updated = 0;

      for (let i = 0; i < rawItems.length; i++) {
        const it = rawItems[i] || {};
        const title = String(it.title || '').trim();
        if (!title) continue;

        const sku = String(it.external_sku_id || '').trim() || makeAutoSku(title, i);
        const match = bySku.get(sku.toLowerCase()) || byTitle.get(title.toLowerCase()) || null;

        const price = toNumberOrNull(it.price);
        const stockQty = toNumberOrNull(it.stock_qty);
        const wholesalePrice = toNumberOrNull(it.wholesale_price);
        const isActive = it.is_active === false ? false : true;

        const nextMetadata = {
          ...(match?.metadata && typeof match.metadata === 'object' ? match.metadata : {}),
        };
        if (wholesalePrice !== null) nextMetadata.precio_mayorista = wholesalePrice;
        if (it.wholesale_min_qty !== undefined && it.wholesale_min_qty !== null && String(it.wholesale_min_qty).trim() !== '') {
          nextMetadata.minimo_mayorista = toNumberOrNull(it.wholesale_min_qty) ?? String(it.wholesale_min_qty).trim();
        }
        if (it.category && String(it.category).trim()) {
          nextMetadata.categoria = String(it.category).trim();
        }

        const safeMedia = sanitizeHttpsUrlList(it.media_urls, 4);
        const payload = {
          external_sku_id: sku,
          item_type: String(it.item_type || 'product').trim().toLowerCase() || 'product',
          title,
          description: String(it.description || '').trim(),
          price,
          currency: String(it.currency || 'ARS').trim().toUpperCase() || 'ARS',
          stock_qty: stockQty !== null ? Math.round(stockQty) : null,
          metadata: nextMetadata,
          ...(safeMedia.length > 0 ? { media_urls: safeMedia } : {}),
          is_active: isActive,
        };

        if (match) {
          await sbReq(env, 'PATCH', `arm_knowledge_items?id=eq.${encodeURIComponent(match.id)}&tenant_id=eq.${encodeURIComponent(tenant.id)}`, payload);
          touchedIds.add(match.id);
          updated++;
        } else {
          toInsert.push({
            tenant_id: tenant.id,
            media_urls: safeMedia,
            ...payload,
          });
        }
      }

      let created = 0;
      if (toInsert.length > 0) {
        const inserted = await sbReq(env, 'POST', 'arm_knowledge_items', toInsert);
        created = Array.isArray(inserted) ? inserted.length : toInsert.length;
      }

      let deactivated = 0;
      if (body.deactivateMissing === true && Array.isArray(existing)) {
        const missingIds = existing
          .filter((row) => !touchedIds.has(row.id) && row.item_type !== 'policy')
          .map((row) => row.id);
        if (missingIds.length > 0) {
          await sbReq(
            env,
            'PATCH',
            `arm_knowledge_items?tenant_id=eq.${tenant.id}&id=in.(${missingIds.join(',')})`,
            { is_active: false }
          );
          deactivated = missingIds.length;
        }
      }

      return json({
        ok: true,
        created,
        updated,
        deactivated,
        total: created + updated,
      });
    }

    // 6. Acciones de conversación
    const nowIso = new Date().toISOString();

    const tid = encodeURIComponent(tenant.id);
    const cid = conv ? encodeURIComponent(conv.id) : '';

    if (action === 'pause_bot') {
      await sbReq(env, 'PATCH', `arm_conversations?id=eq.${cid}&tenant_id=eq.${tid}`, {
        status: 'human_paused',
        updated_at: nowIso,
      });
      return json({ ok: true, status: 'human_paused' });
    }

    const resolveLinkedSalonCalls = async () => {
      const prevCfg = tenant.agent_config && typeof tenant.agent_config === 'object' ? tenant.agent_config : {};
      const calls = Array.isArray(prevCfg.salon_calls) ? prevCfg.salon_calls : [];
      if (!calls.some((sc) => sc && !sc.resolved_at && sc.conversation_id === conv.id)) return;
      const nextCalls = calls.map((sc) =>
        sc && !sc.resolved_at && sc.conversation_id === conv.id ? { ...sc, resolved_at: nowIso } : sc
      );
      await sbReq(env, 'PATCH', `arm_tenants?id=eq.${tid}`, {
        agent_config: { ...prevCfg, salon_calls: nextCalls },
        updated_at: nowIso,
      }).catch(() => {});
    };

    if (action === 'resume_bot') {
      const wasActive = conv.status === 'ai_active';
      const handoffPatch = { resolved_at: nowIso };
      if (isUuid(operatorId)) {
        handoffPatch.resolved_by = operatorId.trim();
      }

      await Promise.all([
        sbReq(env, 'PATCH', `arm_conversations?id=eq.${cid}&tenant_id=eq.${tid}`, {
          status: 'ai_active',
          updated_at: nowIso,
        }),
        sbReq(
          env,
          'PATCH',
          `arm_handoff_events?conversation_id=eq.${cid}&tenant_id=eq.${tid}&resolved_at=is.null`,
          handoffPatch
        ),
        resolveLinkedSalonCalls(),
      ]);
      return json({ ok: true, status: 'ai_active', resolved_only: wasActive });
    }

    if (action === 'archive_chat') {
      const handoffPatch = { resolved_at: nowIso };
      if (isUuid(operatorId)) {
        handoffPatch.resolved_by = operatorId.trim();
      }

      await Promise.all([
        sbReq(env, 'PATCH', `arm_conversations?id=eq.${cid}&tenant_id=eq.${tid}`, {
          status: 'closed',
          updated_at: nowIso,
        }),
        sbReq(
          env,
          'PATCH',
          `arm_handoff_events?conversation_id=eq.${cid}&tenant_id=eq.${tid}&resolved_at=is.null`,
          handoffPatch
        ),
        resolveLinkedSalonCalls(),
      ]);
      return json({ ok: true, status: 'closed' });
    }

    if (action === 'unarchive_chat') {
      await sbReq(env, 'PATCH', `arm_conversations?id=eq.${cid}&tenant_id=eq.${tid}`, {
        status: 'ai_active',
        updated_at: nowIso,
      });
      return json({ ok: true, status: 'ai_active' });
    }

    if (action === 'update_contact_profile') {
      if (!isValidUuid(conv.contact_id)) {
        return json({ ok: false, error: 'Contacto inválido.' }, 400);
      }
      const allowedStages = ['nuevo', 'calificando', 'cotizado', 'derivado', 'vendido', 'frio'];
      const cleanName = String(body.fullName ?? '').trim().slice(0, 120);
      const cleanStage = allowedStages.includes(body.funnelStage) ? body.funnelStage : null;
      const cleanType = String(body.customerType ?? '').trim().slice(0, 60);
      const cleanMemory = String(body.memorySummary ?? '').trim().slice(0, 1500);
      const cleanTags = Array.isArray(body.smartTags)
        ? body.smartTags.map((t) => String(t || '').trim().slice(0, 32)).filter(Boolean).slice(0, 12)
        : String(body.smartTagsCsv ?? '')
            .split(/[,;\n]+/)
            .map((t) => t.trim().slice(0, 32))
            .filter(Boolean)
            .slice(0, 12);

      const patchBody = {
        last_interaction_at: nowIso,
        customer_type: cleanType || null,
        memory_summary: cleanMemory || null,
        smart_tags: cleanTags,
      };
      if (cleanName) patchBody.full_name = cleanName;
      if (cleanStage) patchBody.funnel_stage = cleanStage;

      const updated = await sbReq(
        env,
        'PATCH',
        `arm_contacts?id=eq.${encodeURIComponent(conv.contact_id)}&tenant_id=eq.${tid}`,
        patchBody
      );
      return json({
        ok: true,
        contact: Array.isArray(updated) && updated[0] ? updated[0] : patchBody,
      });
    }

    const dispatchChannelText = async (contact, msgBody) => {
      const ch = String(contact?.channel || 'whatsapp').toLowerCase();
      if (ch === 'instagram' || ch === 'messenger' || ch === 'facebook') {
        const pageToken = String(
          tenant.meta_page_access_token ||
          tenant.agent_config?.social_channels?.page_access_token ||
          env.META_PAGE_ACCESS_TOKEN ||
          ''
        ).trim();
        if (!pageToken) {
          return {
            ok: false,
            status: 400,
            error: `Falta configurar el Page Access Token de Meta en Menú → Redes IG / FB para responder por ${ch === 'instagram' ? 'Instagram DM' : 'Messenger'}.`,
          };
        }
        const socialRes = await sendSocialReply(pageToken, contact.external_id, { text: msgBody });
        if (!socialRes.ok) {
          return { ok: false, status: 502, error: socialRes.error || `Error enviando mensaje por ${ch}` };
        }
        return { ok: true, waMessageId: socialRes.messageId || null, channel: ch };
      }

      const phoneNumberId = tenant.wa_phone_number_id || env.WA_PHONE_NUMBER_ID;
      const accessToken = tenant.wa_access_token || env.WA_ACCESS_TOKEN;
      if (!phoneNumberId || !accessToken) {
        return { ok: false, status: 500, error: 'Falta wa_phone_number_id en arm_tenants o WA_ACCESS_TOKEN en Cloudflare.' };
      }
      const waRes = await sendWaText(phoneNumberId, accessToken, contact.external_id, msgBody);
      if (!waRes.ok) return { ok: false, status: 502, error: waRes.error };
      return { ok: true, waMessageId: waRes.waMessageId || null, channel: 'whatsapp' };
    };

    if (action === 'send_review_request') {
      const cfg = tenant.agent_config && typeof tenant.agent_config === 'object'
        ? tenant.agent_config
        : {};
      const reviewUrl = String(cfg.review_config?.google_review_url || cfg.reviews?.google_review_url || '').trim();
      if (!reviewUrl) {
        return json(
          { ok: false, error: 'Primero configurá el link de reseñas de Google en el botón ⭐ Reseñas.' },
          400
        );
      }

      const contacts = await sbReq(
        env,
        'GET',
        `arm_contacts?select=id,external_id,full_name,channel&id=eq.${encodeURIComponent(conv.contact_id)}&tenant_id=eq.${tid}&limit=1`
      );
      const contact = contacts?.[0];
      if (!contact) {
        return json({ ok: false, error: 'No se encontró el contacto de la conversación.' }, 404);
      }

      const reviewText = buildReviewMessage(
        cfg.review_config?.message_template || cfg.reviews?.message_template,
        contact.full_name,
        reviewUrl
      );
      const sent = await dispatchChannelText(contact, reviewText);
      if (!sent.ok) {
        return json({ ok: false, error: sent.error }, sent.status || 502);
      }

      await sbReq(env, 'POST', 'arm_messages', {
        tenant_id: tenant.id,
        conversation_id: conv.id,
        wa_message_id: sent.waMessageId,
        sender_type: 'human',
        content: reviewText,
        media_type: 'text',
      });

      const nextSlots = {
        ...(conv.collected_slots && typeof conv.collected_slots === 'object' ? conv.collected_slots : {}),
        review_requested_at: nowIso,
      };

      await sbReq(env, 'PATCH', `arm_conversations?id=eq.${cid}&tenant_id=eq.${tid}`, {
        collected_slots: nextSlots,
        updated_at: nowIso,
      });

      return json({ ok: true, channel: sent.channel, wa_message_id: sent.waMessageId, review_requested_at: nowIso });
    }

    if (action === 'send_reply') {
      const cleanText = String(text || '').trim().slice(0, 4096);
      if (!cleanText) return json({ ok: false, error: 'El mensaje no puede estar vacío' }, 400);

      const contacts = await sbReq(
        env,
        'GET',
        `arm_contacts?select=id,external_id,full_name,channel&id=eq.${encodeURIComponent(conv.contact_id)}&tenant_id=eq.${tid}&limit=1`
      );
      const contact = contacts?.[0];
      if (!contact) {
        return json({ ok: false, error: 'No se encontró el contacto de la conversación' }, 404);
      }

      const sent = await dispatchChannelText(contact, cleanText);
      if (!sent.ok) {
        return json({ ok: false, error: sent.error }, sent.status || 502);
      }

      await sbReq(env, 'POST', 'arm_messages', {
        tenant_id: tenant.id,
        conversation_id: conv.id,
        wa_message_id: sent.waMessageId,
        sender_type: 'human',
        content: cleanText,
        media_type: 'text',
      });

      await sbReq(env, 'PATCH', `arm_conversations?id=eq.${cid}&tenant_id=eq.${tid}`, {
        status: 'human_paused',
        updated_at: nowIso,
      });

      return json({ ok: true, channel: sent.channel, wa_message_id: sent.waMessageId, status: 'human_paused' });
    }

    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error ejecutando acción' }, 500);
  }
}
