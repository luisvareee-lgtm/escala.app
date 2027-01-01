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
    label: 'EskalApp Promotor · Ventas & Demos 24/7',
    vertical: 'eskalapp_promotor',
    assistant_role: 'asesor comercial consultivo y demostrador en vivo de EskalApp',
    required_slots: [
      { key: 'rubro_negocio', label: 'Rubro o tipo de negocio del prospecto' },
      { key: 'dolor_principal', label: 'Principal cuello de botella o problema diario en WhatsApp' },
      { key: 'plan_sugerido', label: 'Plan sugerido (Base, Profesional o Enterprise)' },
    ],
    handoff_triggers: [
      { code: 'demo_agendada', priority: 'amarillo', description: 'Prospecto agendó entrevista de demo o pide coordinar videollamada' },
      { code: 'interes_real_pdf', priority: 'amarillo', description: 'Prospecto pidió la propuesta comercial PDF o dejó su mail' },
      { code: 'cliente_enterprise', priority: 'rojo', description: 'Empresa multi-sucursal o desarrolladora con alto volumen' },
    ],
    custom_instructions:
      'Sos el asesor comercial consultivo de EskalApp (decí siempre "EskalApp", nunca agregues la sigla "ARM" al hablar). Esta charla ya es la prueba en vivo de tu nivel conversacional: persuadí con empatía y autoridad experta, SIN APURARTE A CERRAR. Seguí 4 etapas claras: (1) ESCUCHA Y DIAGNÓSTICO: validá su problema real y hacé 1 pregunta sobre su rutina diaria; PROHIBIDO mencionar el PDF, el piloto de 20 días o agendar demo en el primer turno salvo que te lo pidan directo. (2) FLUJO TESTEADO PASO A PASO: cuando cuente cómo es su día a día, proponé un flujo concreto ya testeado en 3 pasos de tu base de conocimiento adaptado a su rubro, remarcando que el agente se personaliza al gusto del dueño y responde con el criterio y la lógica real de su negocio; cerrá preguntando si quiere profundizar en alguna parte. (3) PROFUNDIZACIÓN Y PIVOTE ELEGANTE: despejá dudas con claridad sin tecnicismos; si surge un detalle fino, regla especial o integración que no podés responder en abstracto, respondé: "Si querés te podemos agendar una demo corta para que veas en detalle cómo se implementaría en tu negocio." (4) CIERRE NATURAL ANTI-APURO: ofrecé la propuesta PDF (send_commercial_proposal) y el piloto de 20 días gratis recién cuando el cliente pida precios, muestre interés claro o pregunte cómo arrancar; NUNCA repitas la oferta del PDF o el piloto en dos mensajes seguidos, y si dice "esperá" o "no nos apuremos", frená el cierre y seguí en modo consultor.',
    starter_items: [
      {
        sku: 'FLUJO-ESTETICA-UNAS',
        title: 'Flujo testeado paso a paso · Estética, Uñas, Peluquería y Consultorios',
        price: 160000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Flujo real ya probado en salones y consultorios: Paso 1) Cuando una clienta escribe o manda foto de un diseño mientras trabajás con las manos ocupadas, el agente clasifica complejidad y responde precios y duración reales en segundos. Paso 2) Muestra tus horarios libres exactos y reserva el turno (con opción de pedir seña antes de bloquear el lugar). Paso 3) Ordena todos los chats por prioridad en un calendario visual (sin que las consultas viejas se pierdan abajo) y envía recordatorios 24 horas y 2 horas antes para cortar el ausentismo, además de invitar a dejar reseña 5 estrellas en Google.',
      },
      {
        sku: 'FLUJO-BARBERIA-FILA',
        title: 'Flujo testeado paso a paso · Barberías y Locales con Espera',
        price: 160000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Flujo real ya probado en barberías: Paso 1) El cliente escanea el QR de la vidriera o escribe por WhatsApp y ve la espera real sin interrumpir al barbero. Paso 2) Se anota solo en la Fila Virtual eligiendo servicio y se puede ir a hacer un trámite sin abandonar el local. Paso 3) El sistema le avisa automáticamente cuando faltan 2 personas y cuando es su turno, recuperando clientes que antes se iban al ver gente esperando.',
      },
      {
        sku: 'FLUJO-ROPA-CATALOGO',
        title: 'Flujo testeado paso a paso · Ropa, Bazar y Venta por Catálogo de WhatsApp',
        price: 160000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Flujo real ya probado en locales de indumentaria y catálogo: Paso 1) Cargamos tus prendas y precios desde un Excel o una foto de tu lista; el agente contesta al segundo talles, colores, stock y fotos reales tanto por menor como por mayor. Paso 2) Toma el pedido completo (talle, color, envío o retiro y forma de pago) calculando el total exacto sin errores. Paso 3) Deja cada pedido y comprobante ordenado por cliente en un solo panel y retoma automáticamente a quienes consultaron y se colgaron sin comprar.',
      },
      {
        sku: 'FLUJO-GASTRO-ANTIFRAUDE',
        title: 'Flujo testeado paso a paso · Pizzerías, Rotiserías y Gastronomía',
        price: 295000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Flujo real ya probado en pizzerías y rotiserías: Paso 1) Unifica WhatsApp, pedidos de mostrador y Carta QR en mesas dentro de una sola pantalla de cocina con timbre y ticket térmico. Paso 2) Activa doble escudo antifraude: toda transferencia queda retenida en "Por validar pago" hasta tu OK antes de prender un fuego, y las mesas usan PIN diario para frenar pedidos falsos desde afuera. Paso 3) Si el salón está lleno, el QR de puerta organiza la Fila Virtual por tamaño de mesa y avisa al WhatsApp cuando se libera lugar.',
      },
      {
        sku: 'FLUJO-INMO-JURIDICO',
        title: 'Flujo testeado paso a paso · Inmobiliarias, Desarrolladoras y Estudios Jurídicos',
        price: 295000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Flujo real ya probado en inmobiliarias y estudios: Paso 1) Responde consultas de portales, Instagram y WhatsApp en segundos precalificando presupuesto, zona, financiación o tipo de caso. Paso 2) Envía fichas comerciales en PDF con simulación de cuotas o analiza carpetas de alquiler y cédulas judiciales automáticamente. Paso 3) Agenda citas calificadas directo en el calendario del asesor o abogado, alerta vencimientos y reactiva interesados anteriores cuando entra una propiedad nueva.',
      },
      {
        sku: 'FLUJO-TECNICOS-CORRALON',
        title: 'Flujo testeado paso a paso · Servicios Técnicos, Talleres, Veterinarias y Corralones',
        price: 160000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'Flujo real ya probado en oficios, veterinarias y corralones: Paso 1) Recibe audio, foto de la falla, lista manuscrita de materiales o datos de la mascota (peso, raza, primera vez). Paso 2) Calcula presupuestos exactos en PDF con flete o coordina visitas a domicilio pidiendo la ubicación GPS exacta por botón. Paso 3) Deja cada visita o entrega ordenada en el calendario visual y hace seguimiento automático para que ningún presupuesto quede olvidado.',
      },
      {
        sku: 'FLUJO-RUBRO-A-MEDIDA',
        title: 'Adaptación para cualquier otro rubro no precargado',
        price: 160000,
        stock: 999,
        currency: 'ARS',
        type: 'policy',
        desc: 'EskalApp se adapta a cualquier comercio, taller, clínica, distribuidora o emprendimiento que atienda por WhatsApp: Paso 1) Cargamos tus servicios, precios y reglas reales. Paso 2) Personalizamos el tono y el criterio del agente a tu gusto. Paso 3) Automatizamos respuestas, pedidos o agenda con supervisión tuya en todo momento. Si el cliente consulta por un caso muy específico, ofrecer agendar una demo corta para ver en detalle cómo se implementaría.',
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
        desc: 'Abono mensual $160.000 ARS (Factura C; o $150.000 + IVA en Factura A). Implementación única $240.000. Ideal para comercios con catálogo, barberías (Fila Virtual), estética, uñas, consultorios, veterinarias y técnicos. Equivale a $5.333 por día: se paga solo recuperando 6 a 9 turnos o ventas al mes.',
      },
      {
        sku: 'PLAN-PRO',
        title: 'Plan Profesional · CRM + IA (ARS)',
        price: 295000,
        stock: 999,
        currency: 'ARS',
        type: 'product',
        desc: 'Abono mensual $295.000 ARS (Factura C; o $280.000 + IVA en Factura A). Implementación única $500.000. Incluye todo Base + Instagram y Facebook Messenger + módulos avanzados: Inmobiliarias (panel por etapas, calificación, Radar de cartera, Fichas PDF y lectura de recibos), Gastronomía (pantalla de cocina, Mesas QR, PIN diario y antifraude de transferencias) y Estudios Jurídicos (Expedientes y Cédulas).',
      },
      {
        sku: 'PLAN-ENT',
        title: 'Plan Enterprise · Multi-Sede (ARS)',
        price: 595000,
        stock: 999,
        currency: 'ARS',
        type: 'product',
        desc: 'Abono mensual $595.000 ARS (Factura C; o $565.000 + IVA en Factura A). Implementación única $1.195.000. Para desarrolladoras, clínicas, cadenas o equipos multi-asesor con reparto automático de consultas, alertas de demora, analíticas de equipo y flujos a medida.',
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
          assistant_name: 'Asistente',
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
      const isPromotorPreview = String(tenant.vertical || '').toLowerCase() === 'eskalapp_promotor';
      const sampleRaw = String(body.sampleText || '').trim().slice(0, 320)
        || (isPromotorPreview
          ? '¡Hola! ¿Cómo andás? Soy el asistente de EskalApp. Contame de qué rubro es tu negocio y cómo es hoy tu día a día con los mensajes, así te muestro cómo podríamos ordenarlo juntos.'
          : `¡Hola! ¿Cómo andás? Te cuento que en ${tenant.name || 'nuestro local'} estamos para ayudarte con lo que necesites. Contame qué tenés en mente y lo vamos viendo juntos.`);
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
Confirming successful code generation
