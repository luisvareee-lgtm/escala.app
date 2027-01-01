(function () {
  const DEFAULT_REVIEW_TEMPLATE =
    '¡Hola{nombre}! Gracias por elegirnos 🙌 Si tenés 10 segundos y nos contás en Google cómo te fue con la atención y tu pedido, nos ayudás un montón a seguir mejorando:\n\n{url}';

  const ICONS = {
    mic: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/></svg>',
    file: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>',
    checks: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 6 7 17 2 12"/><polyline points="22 10 13 19 11 17"/></svg>',
    clock: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    shield: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    bell: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
    receipt: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/></svg>',
    spark: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/></svg>',
    play: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
    check: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    close: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    trend: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>',
  };

  function storageGet(key, fallback = '') {
    try {
      return localStorage.getItem(key) || fallback;
    } catch {
      return fallback;
    }
  }

  function storageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {}
  }

  function storageRemove(key) {
    try {
      localStorage.removeItem(key);
    } catch {}
  }

  const $ = (id) => document.getElementById(id);
  const on = (id, eventName, handler, opts) => {
    const el = $(id);
    if (el) el.addEventListener(eventName, handler, opts);
  };
  const setText = (id, value) => {
    const el = $(id);
    if (el) el.textContent = value;
  };
  const toggleHidden = (id, hide) => {
    const el = $(id);
    if (el) el.classList.toggle('hidden', Boolean(hide));
  };

  const state = {
    key: storageGet('arm_panel_key', ''),
    tenant: storageGet('arm_tenant_slug', 'corralon-piloto-sur'),
    operator: storageGet('arm_operator', 'Luis'),
    theme: document.documentElement.getAttribute('data-theme') || storageGet('arm_theme', 'dark'),
    accessRole: 'tenant',
    filter: 'handoff',
    channelFilter: 'all',
    search: '',
    conversations: [],
    selectedId: null,
    selectedConv: null,
    selectedContact: null,
    selectedHandoff: null,
    selectedHandoffs: [],
    navCollapsed: storageGet('arm_nav_collapsed', '0') === '1',
    agView: storageGet('arm_ag_view', 'week'),
    agAnchorDate: new Date().toISOString().slice(0, 10),
    agSelectedDay: new Date().toISOString().slice(0, 10),
    agAppointments: [],
    lastMsgSignature: '',
    voiceConfig: { mode: 'off', provider: 'elevenlabs', voice: '', instructions: '' },
    reviewConfig: { google_review_url: '', message_template: '' },
    modules: {},
    demoTenants: [],
    demoPhoneNumberId: '',
    voicesLoaded: false,
    parsedCatalog: [],
    timer: null,
  };

  function applyTheme(theme, persist = true) {
    const next = theme === 'light' ? 'light' : 'dark';
    state.theme = next;
    document.documentElement.setAttribute('data-theme', next);
    if (persist) storageSet('arm_theme', next);

    const meta = $('metaThemeColor');
    if (meta) meta.setAttribute('content', next === 'light' ? '#ffffff' : '#0b0c0f');

    const isDark = next === 'dark';
    toggleHidden('iconSun', !isDark);
    toggleHidden('iconMoon', isDark);

    const btn = $('btnThemeToggle');
    if (btn) btn.setAttribute('title', isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
  }

  function esc(s) {
    const map = {
      '&': '\x26amp;',
      '<': '\x26lt;',
      '>': '\x26gt;',
      '"': '\x26quot;',
      "'": '\x26#39;',
    };
    return String(s ?? '').replace(/[&<>"']/g, (ch) => map[ch]);
  }

  function extractReviewConfig(tenantObj) {
    if (!tenantObj || typeof tenantObj !== 'object') return null;
    const direct = tenantObj.review_config;
    const fromConfig = tenantObj.config && tenantObj.config.review_config;
    const fromSettings = tenantObj.settings && tenantObj.settings.review_config;
    const raw = direct || fromConfig || fromSettings || null;
    const url = String(
      (raw && raw.google_review_url) ||
      tenantObj.google_review_url ||
      ''
    ).trim();
    const tpl = String((raw && raw.message_template) || '').trim();
    if (!raw && !url) return null;
    return { google_review_url: url, message_template: tpl };
  }

  function showBootError(err) {
    const msg = err?.message || String(err || 'Error desconocido al iniciar el panel');
    const status = $('jsStatus');
    if (status) {
      status.textContent = 'Error al inicializar el panel';
      status.classList.remove('ok');
    }
    const authErr = $('authError');
    if (authErr) {
      authErr.textContent = `Error de arranque: ${msg}`;
      authErr.classList.remove('hidden');
    }
  }

  function showToast(msg, type = 'info', ttl = 4200) {
    if (!msg) return;
    const gate = $('authGate');
    if (gate && !gate.classList.contains('hidden') && type === 'error') {
      const authErr = $('authError');
      if (authErr) {
        authErr.textContent = msg;
        authErr.classList.remove('hidden');
      }
      return;
    }

    const stack = $('toastStack');
    if (!stack) return;

    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="toast-close" aria-label="Cerrar">✕</button>`;
    const closeBtn = el.querySelector('.toast-close');
    if (closeBtn) closeBtn.addEventListener('click', () => el.remove());
    stack.appendChild(el);

    if (ttl > 0) {
      setTimeout(() => {
        if (el.isConnected) {
          el.style.opacity = '0';
          el.style.transform = 'translateY(-6px)';
          el.style.transition = 'opacity 0.18s ease, transform 0.18s ease';
          setTimeout(() => el.remove(), 180);
        }
      }, ttl);
    }
  }

  function clearAuthError() {
    const authErr = $('authError');
    if (!authErr) return;
    authErr.classList.add('hidden');
    authErr.textContent = '';
  }

  function fmtTime(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  }

  function fmtRelativeTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
    if (diffMin < 1) return 'ahora';
    if (diffMin < 60) return `${diffMin}m`;
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return fmtTime(iso);
    return d.toLocaleDateString('es-AR', { day: '2-digit', month: 'short' });
  }

  function fmtDateDivider(iso) {
    const d = new Date(iso);
    const today = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    if (d.toDateString() === today.toDateString()) return 'Hoy';
    if (d.toDateString() === yesterday.toDateString()) return 'Ayer';
    return d.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
  }

  function formatMsgHtml(rawText) {
    let text = String(rawText || '')
      .replace(/\s*\[(?:q_way|q_cancel|q_status|q_barber|slot_iso|confirm_ap|change_ap|rem_ok|rem_resched|res_pick|tbl_ok|tbl_more|tbl_help|wa_flow_submit):[^\]]+\]/gi, '')
      .replace(/\s*\[(?:rev_good|rev_bad)\]/gi, '')
      .trim();
    let tagHtml = '';

    if (/^🎤\s*\[Audio transcrito\]:\s*/i.test(text)) {
      text = text.replace(/^🎤\s*\[Audio transcrito\]:\s*/i, '').trim();
      tagHtml = `<div class="msg-tag">${ICONS.mic}<span>Audio transcrito</span></div>`;
    } else if (/^🖼️\s*\[Archivo analizado[^\]]*\]:?\s*/i.test(text)) {
      text = text.replace(/^🖼️\s*\[Archivo analizado[^\]]*\]:?\s*/i, '').trim();
      tagHtml = `<div class="msg-tag">${ICONS.file}<span>Archivo analizado</span></div>`;
    }

    let safe = esc(text);
    safe = safe.replace(
      /(https?:\/\/[^\s<]+)/gi,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
    );
    safe = safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    safe = safe.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s.,!?:;)]|$)/g, '$1<strong>$2</strong>');
    safe = safe.replace(/(^|[\s(])_([^_\n]+)_(?=[\s.,!?:;)]|$)/g, '$1<em>$2</em>');

    return `${tagHtml}<div>${safe}</div>`;
  }

  function isSimulatedNumber(externalId) {
    const clean = String(externalId || '').replace(/\D/g, '');
    return clean.startsWith('549110000') || clean.startsWith('54110000');
  }

  function hasPlaceholderVoiceId(voiceId) {
    return /PEGA_ACA/i.test(String(voiceId || ''));
  }

  function getAvatarColor(seed) {
    const palette = ['#334155', '#0f766e', '#4338ca', '#9f1239', '#15803d', '#1d4ed8'];
    const str = String(seed || '0');
    let hash = 0;
    for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) | 0;
    return palette[Math.abs(hash) % palette.length];
  }

  function getInitials(contact) {
    const name = String(contact?.full_name || '').trim();
    if (name && !/^(cliente|usuario|user|sin nombre)$/i.test(name)) {
      const parts = name.split(/\s+/).slice(0, 2);
      return parts.map((p) => p[0]?.toUpperCase() || '').join('');
    }
    const digits = String(contact?.external_id || '').replace(/\D/g, '');
    return digits.slice(-2) || 'WA';
  }

  function updateVoiceButton() {
    const btn = $('btnVoiceConfig');
    const lbl = $('voiceMenuLabel') || btn;
    if (!lbl) return;
    const vc = state.voiceConfig || {};
    const modeLabels = { off: 'Solo texto', mirror: 'Espejo', always: 'Siempre' };

    if (hasPlaceholderVoiceId(vc.voice)) {
      lbl.textContent = 'Voz: revisar Voice ID';
      if (btn) btn.classList.add('warn-item');
    } else {
      lbl.textContent = `Voz: ${modeLabels[vc.mode] || 'Solo texto'}`;
      if (btn) btn.classList.remove('warn-item');
    }
    const navPill = $('navVoicePill');
    if (navPill) {
      const shortLbl = { off: 'Texto', mirror: 'Espejo', always: 'Voz' }[vc.mode] || 'Texto';
      navPill.textContent = shortLbl;
      navPill.classList.toggle('on', vc.mode === 'mirror' || vc.mode === 'always');
    }
  }

  function updateReviewHeaderButton() {
    const lbl = $('reviewMenuLabel') || $('btnReviewConfig');
    if (!lbl) return;
    const hasUrl = Boolean(String(state.reviewConfig?.google_review_url || '').trim());
    lbl.textContent = hasUrl ? 'Reseñas (configurado)' : 'Reseñas de Google';
    toggleHidden('navReviewPill', !hasUrl);
  }

  const AGENDA_VERTICALS = new Set(['veterinaria', 'estetica', 'servicios', 'salud', 'odontologia', 'alquileres', 'eventos', 'estudio_juridico', 'juridico', 'abogados', 'legal', 'inmobiliaria', 'inmobiliarias', 'real_estate', 'desarrolladora', 'eskalapp_promotor', 'promotor']);
  const NON_AGENDA_RE = /gastron|pizz|rotis|empanad|restaur|corral|ferret|bazar|hogar|mayorist/i;
  const AGENDA_HINT_RE = /veterin|peluq|canin|mascota|pet|odont|dent|clinic|medic|consultor|salud|estet|depil|spa|cancha|futbol|padel|peloter|salon|alquiler|event|catering|music|show|servic|tecnic|taller|plomer|electr|aire|reparac|jur[ií]dic|abogad|derecho|legal|inmobil|propiedad|desarrollador|real\s*estate/i;

  function detectPanelVerticalProfile() {
    const mods = state.modules || {};
    const v = String(state.tenantVertical || '').toLowerCase().trim();
    const label = `${v} ${state.tenantName || ''} ${state.tenant || ''}`.toLowerCase();

    if (v === 'eskalapp_promotor' || /eskalapp[_\s-]*(promot|showroom|ventas)|promotor[_\s-]*eskalapp/.test(label)) {
      return 'promotor';
    }
    if (mods.legal_cases === true || /jur[ií]dic|abogad|derecho|amparo|letrad|legal/.test(label)) {
      return 'juridico';
    }
    if (mods.inmo_crm === true || /inmobil|propiedad|bienes\s+ra[ií]ces|real\s*estate|desarrollador|martiller/.test(label)) {
      return 'inmobiliaria';
    }
    if (mods.kitchen_kds === true || /gastron|bodeg|restaur|\bbar\b|cervec|parrill|pizz|rotis|cantin|burger|hamburg|empanad/.test(label)) {
      return 'gastronomia';
    }
    if (mods.virtual_queue === true || /barber|barber[ií]a/.test(label)) {
      return 'barberia';
    }
    if (/veterin|peluq.*canin|canin|mascota|\bpet\b/.test(label)) {
      return 'veterinaria';
    }
    if (/odont|dent|clinic|medic|consultor|salud|kinesi|psico/.test(label)) {
      return 'salud';
    }
    if (/estet|u[ñn]as|manicur|depil|spa|peluquer|cosmet/.test(label)) {
      return 'estetica';
    }
    if (/corral|ferret|material|construc|pinturer|sanitario/.test(label)) {
      return 'corralon';
    }
    if (/tecnic|t[eé]cnic|taller|plomer|electr|aire|reparac|gasist|servic/.test(label)) {
      return 'tecnicos';
    }
    if (/cancha|futbol|padel|peloter|salon|event|alquiler/.test(label)) {
      return 'alquileres';
    }
    return 'comercio';
  }

  const QUICK_REPLIES_BY_PROFILE = {
    barberia: [
      { label: 'Ya te atiendo', text: '¡Hola! Ya te respondo personalmente por acá, decime.' },
      { label: 'Pasá ahora', text: '¡Ya se liberó un sillón! Si estás cerca podés pasar directo.' },
      { label: 'Demora actual', text: 'Ahora estamos con un poco de espera, apenas se libere un lugar te aviso por acá.' },
      { label: 'Pedir nombre', text: '¿Cómo es tu nombre así te anoto en la fila y te aviso cuando falten 2?' },
    ],
    estetica: [
      { label: 'Ya te respondo', text: '¡Hola! Apenas me desocupo de una clienta te respondo por acá.' },
      { label: 'Cotizar diseño', text: 'Vi la foto que mandaste, te confirmo el valor y la duración estimada del turno:' },
      { label: 'Seña confirmada', text: '¡Recibí tu comprobante! Ya quedó firme tu turno en agenda.' },
      { label: 'Pedir foto ref.', text: '¿Me pasás una foto de referencia del diseño o servicio que estás buscando?' },
    ],
    gastronomia: [
      { label: 'Pago confirmado', text: '¡Recibí el comprobante! Tu pedido ya pasó a cocina, te avisamos apenas salga.' },
      { label: 'Demora cocina', text: 'Estamos con bastante movimiento en cocina, la demora estimada es de unos 40 minutos.' },
      { label: 'Pedir dirección', text: '¿Me confirmás calle, altura, entre calles y cómo vas a abonar?' },
      { label: 'En camino', text: '¡Tu pedido ya salió con el repartidor! En unos minutos llega.' },
    ],
    veterinaria: [
      { label: 'Tomo la consulta', text: '¡Hola! Ya reviso tu mensaje personalmente para ayudarte con tu mascota.' },
      { label: 'Datos mascota', text: '¿Me pasás el nombre de tu mascota, peso aproximado y si necesita bozal?' },
      { label: 'Turno confirmado', text: '¡Listo! Ya te dejé el turno agendado, te esperamos.' },
      { label: 'Acercate ya', text: 'Por los síntomas que contás, lo mejor es que te acerques cuanto antes para revisarlo.' },
    ],
    salud: [
      { label: 'Desde recepción', text: '¡Hola! Ya reviso tu consulta desde recepción y te respondo enseguida.' },
      { label: 'Obra social y DNI', text: '¿Me pasás tu nombre completo, DNI y si te atendés particular o por obra social?' },
      { label: 'Turno agendado', text: '¡Listo! Tu turno ya quedó registrado. Recordá traer DNI y credencial.' },
    ],
    tecnicos: [
      { label: 'Tomo el caso', text: '¡Hola! Ya veo tu consulta personalmente para coordinar la visita.' },
      { label: 'Foto etiqueta', text: '¿Me mandás una foto de la etiqueta del equipo o del código de error?' },
      { label: 'Dirección y franja', text: '¿Me pasás tu dirección exacta o ubicación y qué franja horaria te queda cómoda?' },
      { label: 'En camino', text: 'El técnico ya está saliendo hacia tu domicilio, en unos minutos llega.' },
    ],
    corralon: [
      { label: 'Armo presupuesto', text: 'Estoy revisando tu lista de materiales, en unos minutos te paso el presupuesto actualizado.' },
      { label: 'Chequeo stock', text: 'Déjame confirmar stock en depósito y te aviso enseguida.' },
      { label: 'Coordinar flete', text: '¿Me pasás la localidad y dirección de la obra para cotizar el flete?' },
      { label: 'Pago recibido', text: '¡Recibí el comprobante! Ya paso el pedido a depósito para preparar el envío.' },
    ],
    alquileres: [
      { label: 'Ya te respondo', text: '¡Hola! Ya chequeo disponibilidad y te respondo enseguida.' },
      { label: 'Seña confirmada', text: '¡Recibí la seña! Ya quedó bloqueada tu reserva.' },
      { label: 'Consultar fecha', text: '¿Para qué día, horario y cantidad aproximada de personas estás buscando?' },
    ],
    inmobiliaria: [
      { label: 'Enviar ficha PDF', text: 'Te paso ahora la ficha comercial y el plan de financiación actualizado de la unidad:' },
      { label: 'Confirmar visita', text: '¿Te queda cómodo que coordinemos una visita presencial esta semana para conocer la propiedad?' },
      { label: 'Requisitos alquiler', text: 'Para alquilar solicitamos DNI, demostración de ingresos y garantía propietaria o seguro de caución.' },
      { label: 'Tasación sin cargo', text: 'Con gusto coordinamos una tasación profesional de tu propiedad. ¿En qué barrio y calle se encuentra?' },
    ],
    juridico: [
      { label: 'Tomo la consulta', text: 'Hola, ya reviso tu mensaje y la documentación personalmente para darte una devolución precisa.' },
      { label: 'Pedir documental', text: 'Para avanzar con el análisis necesitaremos foto o PDF de la orden médica vigente, credencial y reclamo/negativa previa (o cartas documento si es laboral).' },
      { label: 'Coordinar Meet', text: 'Si te parece, coordinamos una entrevista por Google Meet para repasar el expediente y definir estrategia.' },
      { label: 'Recibido en carpeta', text: 'Recibida la documentación, ya la sumamos a tu carpeta y te avisamos apenas tengamos novedades del juzgado.' },
    ],
    promotor: [
      { label: 'Piloto 20 días', text: '¡Hola! Si querés activamos el piloto de 20 días gratis con tus precios reales y lo ves andando en tu propio negocio sin compromiso.' },
      { label: 'Coordinar demo', text: '¿Te queda bien una videollamada de 15 minutos hoy o mañana para mostrarte el panel y dejar armado tu agente?' },
      { label: 'Enviar propuesta', text: 'Ahí te comparto el resumen con los planes Base ($160.000), Profesional ($295.000) y Enterprise ($595.000) + 20 días gratis. ¿Querés que te lo mande también por mail?' },
    ],
    comercio: [
      { label: 'Ya te atiendo', text: '¡Hola! Ya tomo tu consulta personalmente por acá.' },
      { label: 'Chequeo stock', text: 'Déjame confirmar stock en el local y te respondo en 1 minuto.' },
      { label: 'Pago recibido', text: '¡Recibí tu comprobante! Ya estamos preparando tu pedido.' },
    ],
  };

  const DEFAULT_REVIEW_BY_PROFILE = {
    barberia: '¡Hola{nombre}! Gracias por pasar por el local 🙌 Si tenés 10 segundos y nos contás en Google cómo te quedó el corte y la atención, nos ayudás un montón:\n\n{url}',
    estetica: '¡Hola{nombre}! Gracias por visitarnos 🙌 Si tenés 10 segundos y nos contás en Google cómo te fue con tu turno y la atención, nos ayudás un montón:\n\n{url}',
    veterinaria: '¡Hola{nombre}! Gracias por confiarnos a tu mascota 🙌 Si tenés 10 segundos y nos contás en Google cómo fue la atención, nos ayudás un montón:\n\n{url}',
    salud: '¡Hola{nombre}! Gracias por tu visita 🙌 Si tenés 10 segundos y nos dejás tu opinión en Google sobre la atención, nos ayudás un montón:\n\n{url}',
    tecnicos: '¡Hola{nombre}! Gracias por elegirnos 🙌 Si tenés 10 segundos y nos contás en Google cómo resultó el servicio técnico, nos ayudás un montón:\n\n{url}',
    alquileres: '¡Hola{nombre}! Gracias por venir 🙌 Si tenés 10 segundos y nos contás en Google cómo la pasaron, nos ayudás un montón:\n\n{url}',
    juridico: 'Hola{nombre}, muchas gracias por la confianza depositada en el estudio. Si querés dejarnos una breve reseña en Google sobre la atención y el acompañamiento en tu caso, nos ayudaría mucho:\n\n{url}',
    inmobiliaria: 'Hola{nombre}, muchas gracias por visitarnos y confiar en nuestro equipo. Si tenés 10 segundos y nos dejás tu opinión en Google sobre la atención y el asesoramiento recibido, nos ayuda muchísimo:\n\n{url}',
  };

  function getDefaultReviewTemplate() {
    const prof = detectPanelVerticalProfile();
    return DEFAULT_REVIEW_BY_PROFILE[prof] || DEFAULT_REVIEW_TEMPLATE;
  }

  function renderQuickRepliesForVertical() {
    const box = $('quickReplies');
    if (!box) return;
    const prof = detectPanelVerticalProfile();
    const list = QUICK_REPLIES_BY_PROFILE[prof] || QUICK_REPLIES_BY_PROFILE.comercio;
    box.innerHTML = list
      .map((item) => `<button type="button" class="qr-chip" data-text="${esc(item.text)}">${esc(item.label)}</button>`)
      .join('');
    box.querySelectorAll('.qr-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const input = $('replyInput');
        if (!input) return;
        input.value = chip.dataset.text || '';
        autoResizeComposer();
        input.focus();
      });
    });

    // Adaptar también el placeholder del modal Catálogo al rubro actual
    const catTa = $('txtCatalogRaw');
    if (catTa) {
      const catHints = {
        barberia: 'CORTE;Corte clásico;17000;;999;Corte a máquina y tijera · 25 min;service;ARS',
        estetica: 'UNAS-N1;Kapping / Esmaltado Nivel 1;18000;;999;Color liso o francesita · 45 min;service;ARS',
        gastronomia: 'PRI-MILA;Milanesa Napolitana;24500;;999;Con papas fritas para compartir;product;ARS',
        veterinaria: 'BANO-CH;Baño y corte perro chico;25000;;999;Hasta 10 kg · 60 min;service;ARS',
        tecnicos: 'VIS-DIAG;Visita técnica a domicilio;20000;;999;Diagnóstico en zona;service;ARS',
        corralon: 'CEM-50KG;Cemento Loma Negra 50kg;11500;10500;200;Bolsa 50kg;product;ARS',
        juridico: 'CONS-INI;Entrevista inicial de evaluación (Meet);35000;;999;Análisis de documental y encuadre legal · 45 min;service;ARS',
        inmobiliaria: 'DEP-2AMB;Depto 2 amb en pozo con balcón (48m2);78000;;4;Anticipo 35% + 36 cuotas · Entrega 18 meses;product;USD',
        promotor: 'CASO-ESTETICA-01;Caso real: Salón de uñas en Adrogué;0;;999;Antes perdían consultas entre turnos; con recordatorios 24h/2h bajaron el ausentismo y ordenaron la agenda en 15 días.;policy;ARS',
      };
      catTa.placeholder = catHints[prof] || 'sku;titulo;precio;precio_mayorista;stock;descripcion;tipo';
    }
  }

  function isAgendaTenant() {
    const mods = state.modules || {};
    const v = String(state.tenantVertical || '').toLowerCase().trim();
    const label = `${v} ${state.tenantName || ''} ${state.tenant || ''}`;
    if (mods.kitchen_kds === true || NON_AGENDA_RE.test(v)) return false;
    // Barberías y locales en modo Fila Virtual pura no muestran "Agenda" programada
    if (mods.virtual_queue === true || /barber|barber[ií]a/i.test(label)) return false;
    if (mods.appointments === true) return true;
    if (AGENDA_VERTICALS.has(v)) return true;
    return AGENDA_HINT_RE.test(label);
  }

  const NON_QUEUE_RE = /corral|ferret|bazar|hogar|mayorist/i;
  const QUEUE_HINT_RE = /barber|peluquer[ií]a(?!\s*canina)|estet|manicur|u[ñn]as|depil|sal[oó]n|spa|gastron|bodeg|restaur|\bbar\b|cervec|parrill|pizz|cantin/i;

  function isQueueTenant() {
    const mods = state.modules || {};
    const v = String(state.tenantVertical || '').toLowerCase().trim();
    const label = `${v} ${state.tenantName || ''} ${state.tenant || ''}`;
    if (NON_QUEUE_RE.test(v)) return false;
    if (mods.virtual_queue === true) return true;
    return QUEUE_HINT_RE.test(label);
  }

  const TABLE_MENU_HINT_RE = /gastron|bodeg|restaur|\bbar\b|cervec|parrill|pizz|rotis|cantin|burger|hamburg|cafe|cafeter|empanad/i;

  function isTableMenuTenant() {
    const mods = state.modules || {};
    const v = String(state.tenantVertical || '').toLowerCase().trim();
    const label = `${v} ${state.tenantName || ''} ${state.tenant || ''}`;
    if (mods.kitchen_kds === true) return true;
    return TABLE_MENU_HINT_RE.test(label);
  }

  function updateModuleButtons() {
    const mods = state.modules || {};
    const showAgenda = isAgendaTenant();
    const showQueue = isQueueTenant();
    const showTables = isTableMenuTenant();
    toggleHidden('btnGoKitchen', !Boolean(mods.kitchen_kds));
    toggleHidden('btnGoAgenda', !showAgenda);
    toggleHidden('btnAgendaMenu', !showAgenda);
    toggleHidden('btnGoQueue', !showQueue);
    toggleHidden('btnQueueMenu', !showQueue);
    toggleHidden('btnGoTables', !showTables);
    toggleHidden('btnTablesMenu', !showTables);
    const showLegal = detectPanelVerticalProfile() === 'juridico';
    toggleHidden('btnGoLegal', !showLegal);
    toggleHidden('btnLegalMenu', !showLegal);
    const showInmo = detectPanelVerticalProfile() === 'inmobiliaria';
    toggleHidden('btnGoInmo', !showInmo);
    toggleHidden('btnInmoMenu', !showInmo);
    const showResults = state.accessRole === 'admin' || Boolean(state.resultsEnabled);
    toggleHidden('btnGoResults', !showResults);
    toggleHidden('btnResultsMenu', !showResults);
    // Sincronizar Sidebar Lateral Linear (todos los rubros)
    toggleHidden('navGoKitchen', !Boolean(mods.kitchen_kds));
    toggleHidden('navGoAgenda', !showAgenda);
    toggleHidden('navGoQueue', !showQueue);
    toggleHidden('navGoTables', !showTables);
    toggleHidden('navGoLegal', !showLegal);
    toggleHidden('navGoInmo', !showInmo);
    toggleHidden('navGoResults', !showResults);
    toggleHidden('navAdminGroup', state.accessRole !== 'admin');
    renderQuickRepliesForVertical();
    applyVerticalUxTheme();
  }

  function updateChatReviewButton() {
    const btn = $('btnSendReview');
    if (!btn) return;
    const alreadySent = Boolean(state.selectedConv?.collected_slots?.review_requested_at);
    btn.style.color = alreadySent ? 'var(--emerald)' : 'var(--amber)';
    btn.title = alreadySent ? 'Reseña ya enviada (tocar para reenviar)' : 'Pedir reseña en Google';
  }

  function closeMoreMenu() {
    toggleHidden('moreMenu', true);
    const btn = $('btnMoreMenu');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function openMobileChat() {
    const pane = $('chatPane');
    if (pane) pane.classList.add('open-mobile');
  }

  function closeMobileChat() {
    const pane = $('chatPane');
    if (pane) pane.classList.remove('open-mobile');
  }

  function autoResizeComposer() {
    const ta = $('replyInput');
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 112)}px`;
  }

  async function apiRequest(path, options = {}) {
    const res = await fetch(path, options);
    const raw = await res.text();
    let data = null;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      throw new Error(`Respuesta inválida en ${path.split('?')[0]} (HTTP ${res.status}).`);
    }
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Error HTTP ${res.status}`);
    }
    return data;
  }

  function apiGet(path) {
    return apiRequest(path, {
      method: 'GET',
      headers: { 'x-arm-key': state.key },
    });
  }

  function apiPost(path, body) {
    return apiRequest(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-arm-key': state.key,
      },
      body: JSON.stringify({ tenantSlug: state.tenant, ...body }),
    });
  }

  // --- Parser numérico y de listas ---
  function parseArgentineNumber(raw) {
    let s = String(raw ?? '').replace(/[^0-9.,-]/g, '').trim();
    if (!s) return null;
    const hasComma = s.includes(',');
    const hasDot = s.includes('.');
    if (hasComma && hasDot) {
      s = s.lastIndexOf(',') > s.lastIndexOf('.')
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
    } else if (hasComma) {
      const parts = s.split(',');
      s = parts[1] && parts[1].length <= 2 ? s.replace(',', '.') : s.replace(/,/g, '');
    } else if (hasDot) {
      const parts = s.split('.');
      if (parts.length > 2 || (parts[1] && parts[1].length === 3)) {
        s = s.replace(/\./g, '');
      }
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  function parseQuickDemoLines(rawText) {
    const lines = String(rawText || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const items = [];
    for (const line of lines) {
      if (/[;\t,-]/.test(line)) {
        const sep = line.includes(';') ? ';' : (line.includes('\t') ? '\t' : (line.includes('-') ? '-' : ','));
        const parts = line.split(sep).map((s) => s.trim()).filter(Boolean);
        if (!parts[0]) continue;
        items.push({
          title: parts[0],
          price: parts[1] ? parseArgentineNumber(parts[1]) : null,
          description: parts.slice(2).join(' · '),
          item_type: 'product',
        });
      } else {
        const m = line.match(/^(.+?)\s+\$?\s*([\d.,]+)$/);
        if (m) {
          items.push({
            title: m[1].trim(),
            price: parseArgentineNumber(m[2]),
            description: '',
            item_type: 'product',
          });
        } else {
          items.push({ title: line, price: null, description: '', item_type: 'product' });
        }
      }
    }
    return items;
  }

  // --- Admin Demo Switcher ---
  function setDemoModalTab(tab) {
    const isList = tab === 'list';
    const tList = $('tabDemoList');
    const tCreate = $('tabDemoCreate');
    if (tList) tList.classList.toggle('active', isList);
    if (tCreate) tCreate.classList.toggle('active', !isList);
    toggleHidden('demoListPane', !isList);
    toggleHidden('demoCreateForm', isList);
  }

  function switchActiveTenantView(nextSlug) {
    state.tenant = nextSlug;
    storageSet('arm_tenant_slug', nextSlug);
    state.selectedId = null;
    state.selectedConv = null;
    state.selectedContact = null;
    state.selectedHandoff = null;
    state.lastMsgSignature = '';
    // Limpiar configs del negocio anterior para no arrastrar datos cruzados
    state.reviewConfig = { google_review_url: '', message_template: '' };
    state.voiceConfig = { mode: 'off', provider: 'elevenlabs', voice: '', instructions: '' };
    state.modules = {};
    state.resultsEnabled = false;
    state.resultsCheckSlug = '';
    updateReviewHeaderButton();
    updateVoiceButton();
    updateModuleButtons();
    toggleHidden('activeChat', true);
    toggleHidden('emptyChat', false);
    closeMobileChat();
  }

  function renderDemoTenants() {
    const box = $('demoTenantList');
    if (!box) return;
    const phoneInput = $('inpDemoPhoneId');
    const phoneId = (phoneInput ? phoneInput.value.trim() : '') || state.demoPhoneNumberId;

    if (!state.demoTenants.length) {
      box.innerHTML = '<div class="field-hint">No se encontraron negocios en Supabase.</div>';
      return;
    }

    box.innerHTML = state.demoTenants.map((t) => {
      const isLive = Boolean(t.wa_phone_number_id && (!phoneId || t.wa_phone_number_id === phoneId));
      const isViewing = t.slug === state.tenant;
      return `
        <div class="demo-card ${isLive ? 'live' : ''}">
          <div class="demo-card-info">
            <div class="demo-card-name">
              <span>${esc(t.name || t.slug)}</span>
              ${isLive ? '<span class="badge badge-emerald">En vivo WA</span>' : ''}
              ${isViewing ? '<span class="badge badge-blue">Abierto</span>' : ''}
            </div>
            <div class="demo-card-sub">${esc(t.slug)} · ${esc(t.vertical || 'general')}</div>
          </div>
          <div class="demo-card-actions">
            <button type="button" class="btn-ghost btn-sm btn-reset-demo" data-slug="${esc(t.slug)}">Reiniciar</button>
            <button type="button" class="${isLive ? 'btn-emerald' : 'btn-primary'} btn-sm btn-activate-demo" data-slug="${esc(t.slug)}">
              ${isLive ? 'Ver panel' : 'Activar'}
            </button>
          </div>
        </div>
      `;
    }).join('');

    box.querySelectorAll('.btn-activate-demo').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const slug = btn.dataset.slug;
        btn.disabled = true;
        btn.textContent = 'Activando...';
        try {
          await apiPost('/api/arm/action', {
            action: 'activate_demo_tenant',
            targetSlug: slug,
            phoneNumberId: phoneInput ? phoneInput.value.trim() : '',
          });
          switchActiveTenantView(slug);
          await loadList();
          closeDemoModal();
          showToast(`Línea demo apuntada a "${slug}".`, 'success');
        } catch (err) {
          showToast(err.message, 'error', 6500);
          btn.disabled = false;
          btn.textContent = 'Activar';
        }
      });
    });

    box.querySelectorAll('.btn-reset-demo').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const slug = btn.dataset.slug;
        btn.disabled = true;
        btn.textContent = '...';
        try {
          const res = await apiPost('/api/arm/action', {
            action: 'reset_demo_chats',
            targetSlug: slug,
          });
          showToast(`Reiniciado (${res.closedCount} chats cerrados).`, 'success');
          if (slug === state.tenant) {
            switchActiveTenantView(slug);
            await loadList();
          }
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Reiniciar';
        }
      });
    });
  }

  async function openDemoModal() {
    closeMoreMenu();
    setDemoModalTab('list');
    toggleHidden('demoModalBackdrop', false);
    const listBox = $('demoTenantList');
    if (listBox) listBox.innerHTML = '<div class="field-hint">Cargando negocios...</div>';
    try {
      const res = await apiPost('/api/arm/action', { action: 'list_tenants' });
      state.demoTenants = res.tenants || [];
      state.demoPhoneNumberId = res.demoPhoneNumberId || '';
      const phoneInput = $('inpDemoPhoneId');
      if (phoneInput && !phoneInput.value.trim() && state.demoPhoneNumberId) {
        phoneInput.value = state.demoPhoneNumberId;
      }
      const vertSel = $('selNewDemoVertical');
      if (vertSel && Array.isArray(res.presets) && res.presets.length > 0) {
        const prevVal = vertSel.value;
        vertSel.innerHTML = res.presets
          .map((p) => `<option value="${esc(p.key)}">${esc(p.label)}</option>`)
          .join('');
        if (prevVal && res.presets.some((p) => p.key === prevVal)) {
          vertSel.value = prevVal;
        }
      }
      renderDemoTenants();
    } catch (err) {
      if (listBox) listBox.innerHTML = `<div class="warn-box">${esc(err.message)}</div>`;
    }
  }

  function closeDemoModal() {
    toggleHidden('demoModalBackdrop', true);
  }

  // --- Modal Reseñas ---
  function renderReviewPreview() {
    const urlEl = $('inpReviewUrl');
    const tplEl = $('inpReviewTemplate');
    const previewEl = $('reviewPreviewBox');
    if (!previewEl) return;
    const url = (urlEl ? urlEl.value.trim() : '') || 'https://g.page/r/tu-negocio/review';
    const tpl = (tplEl ? tplEl.value.trim() : '') || getDefaultReviewTemplate();
    let msg = tpl.replace(/\s*\{nombre\}/gi, ' Juan');
    msg = /\{url\}/i.test(msg) ? msg.replace(/\{url\}/gi, url) : `${msg}\n\n${url}`;
    previewEl.textContent = msg;
  }

  function openReviewModal() {
    closeMoreMenu();
    const urlEl = $('inpReviewUrl');
    const tplEl = $('inpReviewTemplate');
    if (urlEl) urlEl.value = state.reviewConfig?.google_review_url || '';
    if (tplEl) tplEl.value = state.reviewConfig?.message_template || '';
    renderReviewPreview();
    toggleHidden('reviewModalBackdrop', false);

    fetch('/api/arm/review-gate', {
      headers: { 'x-arm-key': state.key, ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}) },
    })
      .then((r) => r.json())
      .then((d) => {
        if (!d || !d.ok || !d.auto_review) return;
        const p = d.auto_review;
        if ($('chkAutoReviewEnabled')) $('chkAutoReviewEnabled').checked = Boolean(p.enabled);
        if ($('inpReviewCooldownDays')) $('inpReviewCooldownDays').value = String(p.cooldown_days || 60);
        if ($('autoReviewPolicyHint')) {
          $('autoReviewPolicyHint').textContent = p.is_clinical
            ? 'En rubros clínicos/veterinarios viene apagado por defecto para evitar envíos tras consultas sensibles. Podés activarlo si trabajás turnos de rutina.'
            : 'Siempre usa el filtro de 2 botones (Excelente / Se puede mejorar). Se bloquea automáticamente si hubo un reclamo o alerta roja.';
        }
      })
      .catch(() => {});
  }

  function closeReviewModal() {
    toggleHidden('reviewModalBackdrop', true);
  }

  // --- Modal Catálogo ---
  function splitDelimitedLine(line, delimiter) {
    const cols = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    return cols;
  }

  function normHeader(h) {
    return String(h || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  function parseCatalogText(rawText) {
    const lines = String(rawText || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) return [];

    const first = lines[0];
    const delimiter = first.includes('\t')
      ? '\t'
      : ((first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',');

    const headerCols = splitDelimitedLine(first, delimiter).map(normHeader);
    const knownKeys = new Set([
      'sku', 'codigo', 'external_sku_id', 'titulo', 'title', 'nombre', 'producto',
      'precio', 'price', 'precio_mayorista', 'mayorista', 'stock', 'stock_qty',
      'descripcion', 'description', 'tipo', 'item_type', 'moneda', 'currency', 'categoria', 'imagen', 'foto', 'media_url', 'media_urls', 'image_url', 'video', 'video_url', 'modelo_3d',
    ]);
    const hasHeader = headerCols.some((h) => knownKeys.has(h));
    const startIdx = hasHeader ? 1 : 0;

    const findIdx = (aliases, fallback) => {
      if (!hasHeader) return fallback;
      for (const a of aliases) {
        const idx = headerCols.indexOf(a);
        if (idx !== -1) return idx;
      }
      return -1;
    };

    const idxSku = findIdx(['sku', 'external_sku_id', 'codigo', 'id'], 0);
    const idxTitle = findIdx(['titulo', 'title', 'nombre', 'producto', 'servicio', 'item'], 1);
    const idxPrice = findIdx(['precio', 'price', 'valor', 'lista'], 2);
    const idxWholesale = findIdx(['precio_mayorista', 'mayorista', 'wholesale_price'], 3);
    const idxStock = findIdx(['stock', 'stock_qty', 'cantidad', 'disponible'], 4);
    const idxDesc = findIdx(['descripcion', 'description', 'detalle', 'notas'], 5);
    const idxType = findIdx(['tipo', 'item_type'], 6);
    const idxCurr = findIdx(['moneda', 'currency'], -1);
    const idxCat = findIdx(['categoria', 'category', 'rubro'], -1);
    const idxMin = findIdx(['minimo_mayorista', 'wholesale_min_qty', 'minimo'], -1);
    const idxImg = findIdx(['imagen', 'foto', 'media_url', 'media_urls', 'image_url'], -1);
    const idxVid = findIdx(['video', 'video_url'], -1);
    const idx3d = findIdx(['modelo_3d', 'model_3d_url'], -1);

    const parsed = [];
    for (let i = startIdx; i < lines.length; i++) {
      const cols = splitDelimitedLine(lines[i], delimiter);
      const title = idxTitle >= 0 ? (cols[idxTitle] || '').trim() : '';
      if (!title) continue;

      parsed.push({
        external_sku_id: idxSku >= 0 ? (cols[idxSku] || '').trim() : '',
        title,
        price: idxPrice >= 0 ? parseArgentineNumber(cols[idxPrice]) : null,
        wholesale_price: idxWholesale >= 0 ? parseArgentineNumber(cols[idxWholesale]) : null,
        stock_qty: idxStock >= 0 ? parseArgentineNumber(cols[idxStock]) : null,
        description: idxDesc >= 0 ? (cols[idxDesc] || '').trim() : '',
        item_type: idxType >= 0 && cols[idxType] ? cols[idxType].trim().toLowerCase() : 'product',
        currency: idxCurr >= 0 && cols[idxCurr] ? cols[idxCurr].trim().toUpperCase() : 'ARS',
        category: idxCat >= 0 ? (cols[idxCat] || '').trim() : '',
        wholesale_min_qty: idxMin >= 0 ? (cols[idxMin] || '').trim() : '',
        ...((() => {
          const urls = [];
          if (idxImg >= 0 && cols[idxImg]) {
            String(cols[idxImg]).split('|').map((u) => u.trim()).filter((u) => /^https?:\/\//i.test(u)).forEach((u) => urls.push(u));
          }
          if (idxVid >= 0 && cols[idxVid] && /^https?:\/\//i.test(cols[idxVid].trim())) urls.push(cols[idxVid].trim());
          if (idx3d >= 0 && cols[idx3d] && /^https?:\/\//i.test(cols[idx3d].trim())) urls.push(cols[idx3d].trim());
          return urls.length ? { media_urls: [...new Set(urls)] } : {};
        })()),
        is_active: true,
      });
    }
    return parsed;
  }

  function renderCatalogPreview() {
    const rawEl = $('txtCatalogRaw');
    const items = parseCatalogText(rawEl ? rawEl.value : '');
    state.parsedCatalog = items;
    setText('catalogParseSummary', `Vista previa (${items.length} ítems)`);
    const importBtn = $('btnImportCatalog');
    if (importBtn) importBtn.disabled = items.length === 0;

    const box = $('catalogPreviewBox');
    if (!box) return;
    if (items.length === 0) {
      box.innerHTML = '<div class="field-hint">Pegá filas arriba o subí un CSV para previsualizar.</div>';
      return;
    }

    const head = '<div class="cat-row head"><span>SKU</span><span>Título</span><span>Precio</span><span>Stock</span></div>';
    const rows = items.slice(0, 25).map((it) => `
      <div class="cat-row">
        <span>${esc(it.external_sku_id || 'AUTO')}</span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(it.title)}</span>
        <span>${it.price !== null ? '$' + esc(it.price.toLocaleString('es-AR')) : '-'}</span>
        <span>${it.stock_qty !== null ? esc(it.stock_qty) : '-'}</span>
      </div>
    `).join('');
    const extra = items.length > 25 ? `<div class="field-hint" style="margin-top:6px;">... y ${items.length - 25} ítems más.</div>` : '';
    box.innerHTML = head + rows + extra;
  }

  function resetKatuTrainerForm() {
    if ($('inpKatuItemSku')) $('inpKatuItemSku').value = '';
    if ($('inpKatuItemTitle')) $('inpKatuItemTitle').value = '';
    if ($('txtKatuItemDesc')) $('txtKatuItemDesc').value = '';
    setText('katuTrainerHint', 'Se guarda directo en la memoria activa de Katu sin borrar otras fichas.');
  }

  function renderKatuActiveChips(items) {
    const box = $('katuActiveList');
    if (!box) return;
    const active = (Array.isArray(items) ? items : []).filter((i) => i && i.is_active !== false);
    if (!active.length) {
      box.innerHTML = '<span class="field-hint" style="margin:0;">Todavía no hay fichas cargadas.</span>';
      return;
    }
    box.innerHTML = active
      .slice(0, 40)
      .map((it, idx) => {
        const sku = String(it.external_sku_id || 'ITEM').trim();
        const tag = sku.startsWith('CASO-') ? 'CASO' : (sku.startsWith('OBJ-') ? 'OBJ' : (sku.startsWith('FLUJO-') ? 'FLUJO' : 'BASE'));
        return `<button type="button" class="qr-chip" data-katu-idx="${idx}" title="${esc(it.title || sku)}"><b>${esc(tag)}</b> · ${esc(String(it.title || sku).slice(0, 32))}</button>`;
      })
      .join('');
    box.querySelectorAll('[data-katu-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const it = active[Number(btn.dataset.katuIdx)];
        if (!it) return;
        const sku = String(it.external_sku_id || '').trim();
        const sel = $('selKatuItemType');
        if (sel) {
          if (sku.startsWith('CASO-')) sel.value = 'CASO';
          else if (sku.startsWith('OBJ-')) sel.value = 'OBJ';
          else if (sku.startsWith('FLUJO-')) sel.value = 'FLUJO';
          else sel.value = 'POL';
        }
        if ($('inpKatuItemSku')) $('inpKatuItemSku').value = sku;
        if ($('inpKatuItemTitle')) $('inpKatuItemTitle').value = String(it.title || '');
        if ($('txtKatuItemDesc')) $('txtKatuItemDesc').value = String(it.description || '');
        setText('katuTrainerHint', `Editando ficha ${sku || it.title} · Tocá "Guardar ficha en Katu" para actualizar.`);
      });
    });
  }

  async function saveSingleKatuTrainingItem() {
    const typePrefix = ($('selKatuItemType') ? $('selKatuItemType').value : 'OBJ') || 'OBJ';
    const title = String($('inpKatuItemTitle')?.value || '').trim();
    const desc = String($('txtKatuItemDesc')?.value || '').trim();
    const existingSku = String($('inpKatuItemSku')?.value || '').trim();
    if (!title || desc.length < 10) {
      showToast('Completá un título corto y una respuesta o resultado concreto.', 'error');
      return;
    }
    const slugPart = title
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .toUpperCase()
      .slice(0, 24) || String(Date.now()).slice(-6);
    const sku = existingSku || `${typePrefix}-${slugPart}`;
    const btn = $('btnSaveKatuItem');
    if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
    try {
      await apiPost('/api/arm/action', {
        action: 'import_catalog',
        deactivateMissing: false,
        items: [{
          external_sku_id: sku,
          title,
          description: desc,
          price: 0,
          stock_qty: 999,
          item_type: 'policy',
          currency: 'ARS',
          is_active: true,
        }],
      });
      showToast(`Ficha ${sku} guardada en el cerebro de Katu.`, 'success');
      resetKatuTrainerForm();
      await openCatalogModal();
    } catch (err) {
      showToast(err.message, 'error', 6500);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Guardar ficha en Katu'; }
    }
  }

  async function openCatalogModal() {
    closeMoreMenu();
    const isProm = detectPanelVerticalProfile() === 'promotor';
    toggleHidden('catalogOcrStatus', true);
    toggleHidden('katuTrainerBox', !isProm);
    toggleHidden('catalogModalBackdrop', false);
    setText('catalogCurrentCount', 'Consultando...');
    renderCatalogPreview();
    try {
      const res = await apiPost('/api/arm/action', { action: 'list_catalog' });
      const items = res.items || [];
      const activeCount = items.filter((i) => i.is_active !== false).length;
      setText('catalogCurrentCount', isProm ? `${activeCount} fichas activas de Katu` : `${activeCount} ítems activos`);
      if (isProm) renderKatuActiveChips(items);
    } catch (err) {
      setText('catalogCurrentCount', 'Sin datos');
      showToast(err.message, 'error');
    }
  }

  function closeCatalogModal() {
    toggleHidden('catalogModalBackdrop', true);
  }

  function compressImageToBase64(file, maxSide = 1400, quality = 0.85) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Formato de imagen no soportado.'));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxSide || h > maxSide) {
            if (w >= h) { h = Math.round((h * maxSide) / w); w = maxSide; }
            else { w = Math.round((w * maxSide) / h); h = maxSide; }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve({
            base64: dataUrl.replace(/^data:[^;]+;base64,/i, ''),
            mimeType: 'image/jpeg',
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function downloadCsvTemplate() {
    const vFull = `${state.tenantVertical || ''} ${state.tenantName || ''} ${state.tenant || ''}`.toLowerCase();
    let rows = [
      'sku;titulo;precio;precio_mayorista;stock;descripcion;tipo;moneda;imagen',
      'CEM-50KG;Cemento Loma Negra 50kg (bolsa);11500;10500;200;Bolsa 50kg uso general obra;product;ARS;',
      'CAL-25KG;Cal hidraulica Milagro 25kg (bolsa);7800;7200;150;Bolsa 25kg para revoque y mezcla;product;ARS;',
      'ARE-FIN;Arena fina bolson 1m3;38000;35000;50;Bolson de 1 metro cubico con descarga;product;ARS;',
      'PIE-PAR;Piedra partida 6-20 bolson 1m3;52000;48000;40;Bolson 1m3 para hormigon;product;ARS;',
      'HIE-06;Hierro aletado 6mm (barra 12m);6900;6400;120;Barra de 12 metros acero construccion;product;ARS;',
      'HIE-08;Hierro aletado 8mm (barra 12m);11200;10500;120;Barra de 12 metros acero construccion;product;ARS;',
      'HIE-10;Hierro aletado 10mm (barra 12m);17400;16500;80;Barra de 12 metros acero construccion;product;ARS;',
      'MAL-15;Malla Sima 15x15 4.2mm (2x5m);41000;38500;45;Paño electrosoldado 2m x 5m;product;ARS;',
      'LAD-H12;Ladrillo hueco 12x18x33 (unidad);460;420;5000;Ladrillo ceramico hueco del 12;product;ARS;',
      'HID-10;Hidrofugo Ceresita 10kg (balde);24500;22800;35;Impermeabilizante en pasta 10kg;product;ARS;',
      'PEG-30;Pegamento Klaukol Impermeable 30kg;14900;13800;90;Bolsa 30kg ceramicos y azulejos;product;ARS;',
      'POL-FLETE;Politica de fletes y validez;0;0;999;Envio gratis en zona sur desde $350000. Presupuestos validos 24 hs. Retiro en corralon sin cargo;policy;ARS;',
    ];
    if (/barber|barber[ií]a/.test(vFull)) {
      rows = [
        'sku;titulo;precio;precio_mayorista;stock;descripcion;tipo;moneda;imagen',
        'CORTE-CL;Corte de pelo;17000;;999;Corte a maquina y tijera · 25 min aprox;service;ARS;',
        'CORTE-BARB;Corte + Barba;22000;;999;Corte completo mas perfilado y toalla caliente · 40 min;service;ARS;',
        'BARBA-SOLA;Perfilado de barba;9500;;999;Perfilado con navaja y maquina · 15 min;service;ARS;',
        'CORTE-NINO;Corte nino (hasta 10 anos);14000;;999;Corte infantil · 20 min;service;ARS;',
        'POL-FILA;Modalidad de atencion;0;;999;Atencion por orden de llegada con fila virtual por WhatsApp. Efectivo y transferencia;policy;ARS;',
      ];
    } else if (/estet|u[ñn]as|manicur|peluquer|depil|spa/.test(vFull) && !/canin|mascota|veterin/.test(vFull)) {
      rows = [
        'sku;titulo;precio;precio_mayorista;stock;descripcion;tipo;moneda;imagen',
        'UNAS-N1;Esmaltado / Kapping Nivel 1 (Liso o Francesita);18000;;999;Duracion 45 min. Color liso o francesita clasica;service;ARS;',
        'UNAS-N2;Nail Art Nivel 2 (Diseno simple / 2 unas);22000;;999;Duracion 60 min. Incluye brillo o 2 unas decoradas;service;ARS;',
        'UNAS-N3;Nail Art Nivel 3 (Intermedio / Mano alzada);27000;;999;Duracion 75 min. Mano alzada, chrome o baby boomer;service;ARS;',
        'UNAS-N4;Nail Art Nivel 4 (Complejo / 3D / Strass);34000;;999;Duracion 90 min. Diseno complejo 3D, encapsulado o strass;service;ARS;',
        'RET-MAT;Retiro de material anterior;5000;;999;Adicional 15 min si trae kapping o esculpidas de otro salon;service;ARS;',
        'POL-SENA;Politica de sena y tolerancia;0;;999;Tolerancia 15 min. Valor de disenos por foto orientativo, se confirma en mesa;policy;ARS;',
      ];
    } else if (/veterin|canin|mascota|pet/.test(vFull)) {
      rows = [
        'sku;titulo;precio;precio_mayorista;stock;descripcion;tipo;moneda;imagen',
        'BANO-CH;Bano y corte perro chico (hasta 10kg);25000;;999;Duracion 60 min. Incluye corte de unas y oidos;service;ARS;',
        'BANO-MED;Bano y corte perro mediano (10 a 25kg);35000;;999;Duracion 60 min. Incluye desenredado basico;service;ARS;',
        'CONS-VET;Consulta veterinaria clinica;22000;;999;Duracion 30 min. Atencion clinica general;service;ARS;',
      ];
    } else if (/inmobil|propiedad|bienes\s+ra[ií]ces|real\s*estate|desarrollador|martiller/.test(vFull)) {
      rows = [
        'sku;titulo;precio;precio_mayorista;stock;descripcion;tipo;moneda;imagen',
        'DEP-2AMB-PZ;Depto 2 ambientes en pozo con balcon (48m2);78000;;6;Anticipo 35% + 36 cuotas en USD o CAC. Entrega 18 meses;product;USD;',
        'DEP-3AMB-CR;Depto 3 ambientes con cochera - Apto Credito (74m2);129000;;2;Escritura inmediata, balcon corrido, bajas expensas;product;USD;',
        'CASA-4AMB;Casa 4 ambientes con parque y quincho (185m2);195000;;1;3 dormitorios (1 en suite), parrilla y cochera doble;product;USD;',
        'ALQ-2AMB;Alquiler 2 ambientes moderno con balcon;520000;;1;Expensas $75000. Ajuste cuatrimestral ICL. Garantia propietaria o caucion;product;ARS;',
        'POL-FIN;Financiacion y visitas;0;;999;Unidades en pozo desde 35% de anticipo y cuotas. Visitas con turno previo confirmado;policy;USD;',
      ];
    } else if (/jur[ií]dic|abogad|derecho|amparo|letrad|legal/.test(vFull)) {
      rows = [
        'sku;titulo;precio;precio_mayorista;stock;descripcion;tipo;moneda;imagen',
        'CONS-INI;Entrevista inicial de evaluacion (Google Meet);35000;;999;Revision de documental y encuadre juridico (45 min);service;ARS;',
        'AMP-SAL;Amparo de salud y medida cautelar;0;;999;Cobertura de protesis, sillas, medicacion, hidroterapia y prestaciones ante obras sociales y prepagas;service;ARS;',
        'LAB-TCL;Asesoramiento laboral e intercambio telegrafico;0;;999;Redaccion de telegramas (TCL), licencias medicas, teletrabajo, ART y despidos;service;ARS;',
        'POL-CONF;Confidencialidad y secreto profesional;0;;999;Documentacion resguardada bajo secreto profesional exclusivamente para evaluacion del caso;policy;ARS;',
        'POL-JUR;Jurisdicciones y modalidad;0;;999;Litigios en CABA (PJN) y Provincia de Buenos Aires (SCBA). Entrevistas por Meet o presenciales con turno;policy;ARS;',
      ];
    } else if (/gastron|bodeg|restaur|\bbar\b|cervec|parrill|pizz|rotis|cantin|burger/.test(vFull)) {
      rows = [
        'sku;titulo;precio;precio_mayorista;stock;descripcion;tipo;moneda;imagen',
        'ENT-EMP;Empanadas cortadas a cuchillo (x2);4800;;999;Fritas o al horno. Carne, jamon y queso o verdura;product;ARS;',
        'ENT-PROV;Provoleta a la parrilla con oregano;11500;;999;Queso provolone fundido con tomates secos y rucula;product;ARS;',
        'PRI-MILA;Milanesa Napolitana para compartir;24500;;999;Ternera XXL con salsa fileto, muzzarella y papas fritas;product;ARS;',
        'PRI-PARR;Parrillada completa para 2;42000;;999;Asado, vacio, chorizo, morcilla, pollo y guarnicion;product;ARS;',
        'PAS-SORR;Sorrentinos de jamon y queso;16800;;999;Caseros con salsa fileto, rosa o estofado;product;ARS;',
        'BEB-MAL;Vino Malbec Reserva 750ml;19500;;999;Bodega seleccionada de Mendoza;product;ARS;',
        'BEB-PIN;Pinta cerveza artesanal tirada;5900;;999;IPA, Honey, Golden o Porter bien fria;product;ARS;',
        'BEB-AGU;Agua mineral o gaseosa 500ml;3200;;999;Con o sin gas;product;ARS;',
        'POS-FLAN;Flan casero mixto;6200;;999;Con dulce de leche y crema chantilly;product;ARS;',
      ];
    } else if (/tecnic|aire|helader|plomer|electr|reparac|servic/.test(vFull)) {
      rows = [
        'sku;titulo;precio;precio_mayorista;stock;descripcion;tipo;moneda;imagen',
        'VIS-DIAG;Visita tecnica y diagnostico a domicilio;20000;;999;Visita en zona. Revisar politica fija o descontable;service;ARS;',
        'CARGA-GAS;Carga de gas refrigerante orientativa;65000;;999;Valor orientativo, presupuesto final revisando el equipo;service;ARS;',
      ];
    }
    const csv = rows.join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plantilla-catalogo-${state.tenant}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // --- Conversaciones y mensajes ---
  function getChannelMeta(ch) {
    const norm = String(ch || 'whatsapp').toLowerCase();
    if (norm === 'instagram') return { code: 'IG', cls: 'ch-ig', name: 'Instagram DM' };
    if (norm === 'messenger' || norm === 'facebook') return { code: 'FB', cls: 'ch-fb', name: 'Messenger' };
    return { code: 'WA', cls: 'ch-wa', name: 'WhatsApp' };
  }

  function isArchivedConv(c) {
    return c.status === 'closed';
  }

  function isHumanNeeded(c) {
    if (isArchivedConv(c)) return false;
    return c.status !== 'ai_active' || Boolean(c.open_handoff);
  }

  function matchesSearch(c, term) {
    if (!term) return true;
    const q = term.toLowerCase();
    const hay = [
      c.contact?.full_name,
      c.contact?.external_id,
      c.open_handoff?.reason,
      c.open_handoff?.summary_3_lines,
      c.current_step,
      ...Object.values(c.collected_slots || {}),
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  }

  function renderList() {
    const activeConvs = state.conversations.filter((c) => !isArchivedConv(c));
    const archivedConvs = state.conversations.filter(isArchivedConv);
    const handoffConvs = activeConvs.filter(isHumanNeeded);
    const aiConvs = activeConvs.filter((c) => !isHumanNeeded(c));

    setText('cntHandoff', String(handoffConvs.length));
    const navPill = $('navInboxPill');
    if (navPill) {
      navPill.textContent = String(handoffConvs.length);
      navPill.classList.toggle('hidden', handoffConvs.length === 0);
      navPill.classList.toggle('hot', handoffConvs.length > 0);
    }
    setText('cntAi', String(aiConvs.length));
    setText('cntAll', String(activeConvs.length));
    setText('cntArchived', String(archivedConvs.length));

    const hasSocial = state.conversations.some((c) => {
      const ch = String(c.contact?.channel || 'whatsapp').toLowerCase();
      return ch === 'instagram' || ch === 'messenger' || ch === 'facebook';
    });
    toggleHidden('channelFilterBar', !hasSocial);

    let list = activeConvs;
    if (state.filter === 'handoff') list = handoffConvs;
    if (state.filter === 'ai') list = aiConvs;
    if (state.filter === 'archived') list = archivedConvs;
    if (state.channelFilter !== 'all') {
      list = list.filter((c) => String(c.contact?.channel || 'whatsapp').toLowerCase() === state.channelFilter);
    }
    list = list.filter((c) => matchesSearch(c, state.search));

    const box = $('convList');
    if (!box) return;
    if (list.length === 0) {
      box.innerHTML = '<div class="empty">No hay conversaciones en esta vista.</div>';
      return;
    }

    box.innerHTML = list.map((c) => {
      const contact = c.contact || {};
      const name = contact.full_name && !/^(cliente|usuario)$/i.test(contact.full_name)
        ? contact.full_name
        : (contact.external_id || c.id.slice(0, 8));
      const prio = c.open_handoff?.priority;
      const isUrgent = prio === 'rojo';
      const isClosed = isArchivedConv(c);
      const isPaused = c.status === 'human_paused';
      const dotClass = isClosed ? '' : (isUrgent ? 'urgent' : (isPaused ? 'paused' : ''));

      const badgeHtml = isClosed
        ? '<span class="badge">Archivado</span>'
        : (isPaused
            ? `<span class="badge ${isUrgent ? 'badge-rose' : 'badge-amber'}">${isUrgent ? 'Urgente' : 'Pausado'}</span>`
            : (c.open_handoff ? `<span class="badge ${isUrgent ? 'badge-rose' : 'badge-amber'}">${isUrgent ? 'Urgente' : 'Aviso'}</span>` : ''));

      const reason = c.open_handoff?.reason
        || Object.entries(c.collected_slots || {})
          .filter(([k]) => k !== 'review_requested_at')
          .map(([, v]) => v)
          .slice(0, 2)
          .join(' · ')
        || contact.external_id
        || '';

      return `
        <div class="item ${state.selectedId === c.id ? 'selected' : ''}" data-id="${esc(c.id)}">
          <div class="avatar" style="background:${getAvatarColor(contact.external_id || c.id)}">
            ${esc(getInitials(contact))}
            <span class="avatar-dot ${dotClass}"></span>
          </div>
          <div class="item-body">
            <div class="item-top">
              <div class="item-name" style="display:flex;align-items:center;gap:5px;"><span class="ch-pill ${getChannelMeta(contact.channel).cls}">${getChannelMeta(contact.channel).code}</span><span style="overflow:hidden;text-overflow:ellipsis;">${esc(name)}</span></div>
              <span class="item-time">${esc(fmtRelativeTime(c.updated_at))}</span>
            </div>
            <div class="item-sub">
              <span class="item-reason">${esc(reason)}</span>
              ${badgeHtml}
            </div>
          </div>
        </div>
      `;
    }).join('');

    box.querySelectorAll('.item').forEach((el) => {
      el.addEventListener('click', () => {
        selectConversation(el.dataset.id).catch((err) => showToast(err.message, 'error'));
      });
    });
  }

  async function loadList() {
    const data = await apiGet(`/api/arm/inbox?tenantSlug=${encodeURIComponent(state.tenant)}`);
    state.conversations = data.conversations || [];
    state.accessRole = data.tenant?.access_role || 'tenant';
    setText('tenantBadge', data.tenant?.name || data.tenant?.slug || state.tenant);

    const isAdmin = state.accessRole === 'admin';
    setText('roleBadge', isAdmin ? 'Admin' : 'Operador');
    toggleHidden('roleBadge', false);
    toggleHidden('btnDemoSwitcher', !isAdmin);
    toggleHidden('btnGoProspector', !isAdmin);

    state.modules = data.tenant?.modules || {};
    state.tenantVertical = String(data.tenant?.vertical || data.tenant?.vertical_key || '').toLowerCase().trim();
    state.tenantName = data.tenant?.name || data.tenant?.slug || state.tenant;
    if (isAdmin) {
      updateModuleButtons();
    } else {
      updateModuleButtons();
      if (state.resultsCheckSlug !== state.tenant) {
        state.resultsCheckSlug = state.tenant;
        fetch('/api/arm/results?check=1', {
          headers: { 'x-arm-key': state.key, ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}) },
        })
          .then((r) => r.json())
          .then((d) => {
            if (d && d.ok) {
              state.resultsEnabled = Boolean(d.enabled);
              updateModuleButtons();
            }
          })
          .catch(() => {});
      }
    }

    if (data.tenant?.voice_config) {
      state.voiceConfig = data.tenant.voice_config;
      updateVoiceButton();
    }
    const parsedReview = extractReviewConfig(data.tenant);
    if (parsedReview) {
      state.reviewConfig = parsedReview;
      updateReviewHeaderButton();
    }
    if (data.tenant?.social_config) {
      state.socialConfig = data.tenant.social_config;
      const connected = Boolean(state.socialConfig.ig_account_id || state.socialConfig.fb_page_id);
      setText('socialMenuLabel', connected ? 'Redes IG / FB (activo)' : 'Redes IG / FB');
      toggleHidden('navSocialPill', !connected);
    }
    setText('syncLabel', `Actualizado ${fmtTime(new Date().toISOString())}`);
    renderList();
    return data;
  }

  function renderMessages(messages, { forceScroll = false } = {}) {
    const msgBox = $('messagesBox');
    if (!msgBox) return;
    const wasAtBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 100;

    const html = [];
    let lastDateKey = '';
    let lastSender = '';

    for (const m of messages || []) {
      const dateKey = m.created_at ? new Date(m.created_at).toDateString() : '';
      if (dateKey && dateKey !== lastDateKey) {
        html.push(`<div class="date-divider">${esc(fmtDateDivider(m.created_at))}</div>`);
        lastDateKey = dateKey;
        lastSender = '';
      }

      const role = m.sender_type === 'human' ? 'human' : (m.sender_type === 'ai' ? 'ai' : 'user');
      const label = role === 'human' ? 'Vos' : (role === 'ai' ? 'Asistente' : '');
      const parts = role === 'ai'
        ? String(m.content || '').split(/\|\|\|?/).map((s) => s.trim()).filter(Boolean)
        : [m.content || ''];

      for (const part of parts) {
        const grouped = lastSender === role;
        lastSender = role;
        const metaParts = [label, fmtTime(m.created_at)].filter(Boolean).join(' · ');
        const checkSvg = role !== 'user' ? ICONS.checks : '';
        html.push(`
          <div class="msg ${role} ${grouped ? 'grouped' : ''}">
            ${formatMsgHtml(part)}
            <div class="msg-meta"><span>${esc(metaParts)}</span>${checkSvg}</div>
          </div>
        `);
      }
    }

    msgBox.innerHTML = html.join('') || '<div class="empty">Sin mensajes aún.</div>';
    if (forceScroll || wasAtBottom) {
      msgBox.scrollTop = msgBox.scrollHeight;
      toggleHidden('btnScrollBottom', true);
    }
  }


  // --- Linear Left Sidebar & Right Client Profile Drawer (v53.3) ---
  function applyNavCollapsed(collapsed, persist = true) {
    state.navCollapsed = Boolean(collapsed);
    const mainEl = $('appMain');
    if (mainEl) mainEl.classList.toggle('nav-collapsed', state.navCollapsed);
    if (persist) storageSet('arm_nav_collapsed', state.navCollapsed ? '1' : '0');
    const colBtn = $('btnNavCollapseDesktop');
    if (colBtn) colBtn.setAttribute('data-tip', state.navCollapsed ? 'Expandir barra ([)' : 'Colapsar menú ([)');
    setTimeout(moveInboxTabIndicator, 220);
  }

  function openMobileNavDrawer() {
    $('appNavSidebar')?.classList.add('open-mobile');
    $('navMobileBackdrop')?.classList.add('open');
  }

  function closeMobileNavDrawer() {
    $('appNavSidebar')?.classList.remove('open-mobile');
    $('navMobileBackdrop')?.classList.remove('open');
  }

  function toggleNavSidebar() {
    if (window.innerWidth <= 860) {
      if ($('appNavSidebar')?.classList.contains('open-mobile')) closeMobileNavDrawer();
      else openMobileNavDrawer();
    } else {
      applyNavCollapsed(!state.navCollapsed, true);
    }
  }

  function renderContactDrawer() {
    const conv = state.selectedConv;
    const contact = state.selectedContact;
    const openHandoff = state.selectedHandoff;
    if (!conv || !contact) return;

    const hasRealName = contact.full_name && !/^(cliente|usuario|sin nombre)$/i.test(contact.full_name);
    const titleStr = hasRealName ? contact.full_name : (contact.external_id || conv.id.slice(0, 8));
    const chMeta = getChannelMeta(contact.channel);
    const avatarEl = $('cdAvatar');
    if (avatarEl) {
      avatarEl.textContent = getInitials(contact);
      avatarEl.style.background = getAvatarColor(contact.external_id || conv.id);
    }
    setText('cdTitle', titleStr);
    const pillEl = $('cdChannelPill');
    if (pillEl) {
      pillEl.className = `ch-pill ${chMeta.cls}`;
      pillEl.textContent = chMeta.code;
    }
    setText('cdPhoneText', contact.external_id || 'Sin teléfono');

    const cleanDigits = String(contact.external_id || '').replace(/\D/g, '');
    const waLnk = $('lnkCdWaDirect');
    if (waLnk) {
      const showWa = chMeta.code === 'WA' && cleanDigits.length >= 8 && !isSimulatedNumber(cleanDigits);
      waLnk.href = showWa ? `https://wa.me/${cleanDigits}` : '#';
      waLnk.classList.toggle('hidden', !showWa);
    }

    const isClosed = conv.status === 'closed';
    const isPaused = conv.status === 'human_paused';
    const stBadge = $('cdStatusBadge');
    if (stBadge) {
      stBadge.className = `badge ${isClosed ? '' : (isPaused ? 'badge-amber' : 'badge-emerald')}`;
      stBadge.textContent = isClosed ? 'Archivado' : (isPaused ? 'Atención humana' : 'Bot activo');
    }
    const toggleBtn = $('btnCdToggleBot');
    if (toggleBtn) {
      toggleBtn.textContent = isClosed ? 'Reabrir chat' : (isPaused ? 'Activar bot' : 'Pausar bot');
      toggleBtn.className = isPaused || isClosed ? 'btn-emerald btn-sm' : 'btn-amber btn-sm';
    }
    toggleHidden('lnkCdOpenInmo', detectPanelVerticalProfile() !== 'inmobiliaria');

    // Open handoff card
    const hCard = $('cdHandoffCard');
    if (hCard) {
      if (openHandoff) {
        const isRed = String(openHandoff.priority || '').toLowerCase() === 'rojo';
        hCard.className = `handoff-box ${isRed ? '' : 'amber'}`;
        setText('cdHandoffText', `${openHandoff.reason || 'Derivación'}\n${openHandoff.summary_3_lines || ''}`.trim());
        hCard.classList.remove('hidden');
      } else {
        hCard.classList.add('hidden');
      }
    }

    // Editable profile form (avoid clobbering while user is actively typing inside the drawer)
    const activeEl = document.activeElement;
    const editingDrawer = activeEl && $('contactProfileForm')?.contains(activeEl);
    if (!editingDrawer) {
      if ($('cdFullName')) $('cdFullName').value = hasRealName ? contact.full_name : '';
      if ($('cdFunnelStage')) $('cdFunnelStage').value = contact.funnel_stage || 'nuevo';
      if ($('cdCustomerType')) $('cdCustomerType').value = contact.customer_type || '';
      const tagsArr = Array.isArray(contact.smart_tags) ? contact.smart_tags : [];
      if ($('cdSmartTags')) $('cdSmartTags').value = tagsArr.join(', ');
      if ($('cdMemorySummary')) $('cdMemorySummary').value = contact.memory_summary || '';
      const tagsPrev = $('cdTagsPreview');
      if (tagsPrev) {
        tagsPrev.innerHTML = tagsArr.map((t) => `<span class="badge badge-blue">${esc(t)}</span>`).join('');
      }
    }

    // Structured captured slots (hide bulky nested objects like inmo_crm / rental_dossier)
    const rawSlots = conv.collected_slots && typeof conv.collected_slots === 'object' ? conv.collected_slots : {};
    const flatSlots = Object.entries(rawSlots).filter(([k, v]) => {
      if (v === null || v === undefined || typeof v === 'object') return false;
      if (/^(booking_|active_appointment|pending_appointment|flow_completed|advisor_alerted)/i.test(k)) return false;
      return String(v).trim() !== '';
    });
    setText('cdSlotsCount', String(flatSlots.length));
    const slotsGrid = $('cdSlotsGrid');
    if (slotsGrid) {
      slotsGrid.innerHTML = flatSlots.length
        ? flatSlots.map(([k, v]) => {
            const niceVal = k === 'review_requested_at' ? fmtTime(v) : String(v);
            return `
              <div class="cd-slot-card">
                <span class="cd-slot-k">${esc(k.replace(/_/g, ' '))}</span>
                <span class="cd-slot-v">${esc(niceVal)}</span>
              </div>
            `;
          }).join('')
        : '<div style="grid-column:1/-1;font-size:12px;color:var(--muted);">Aún no hay datos capturados en esta conversación.</div>';
    }

    // Handoff history timeline
    const hList = $('cdHandoffsList');
    if (hList) {
      const hs = Array.isArray(state.selectedHandoffs) ? state.selectedHandoffs : [];
      hList.innerHTML = hs.length
        ? hs.slice(0, 8).map((h) => {
            const resolved = Boolean(h.resolved_at);
            return `
              <div style="background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:7px 9px;display:flex;flex-direction:column;gap:3px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <strong style="color:var(--text);font-size:12px;">${esc(h.reason || 'Derivación')}</strong>
                  <span class="badge ${resolved ? 'badge-emerald' : (h.priority === 'rojo' ? 'badge-rose' : 'badge-amber')}">${resolved ? 'Resuelto' : (h.priority === 'rojo' ? 'Urgente' : 'Abierto')}</span>
                </div>
                ${h.summary_3_lines ? `<div style="font-size:11.5px;color:var(--muted);line-height:1.38;">${esc(h.summary_3_lines)}</div>` : ''}
                <div style="font-size:10.5px;color:var(--muted);">${esc(fmtRelativeTime(h.created_at))}</div>
              </div>
            `;
          }).join('')
        : 'Sin derivaciones registradas en este chat.';
    }
  }

  function openContactDrawer() {
    if (!state.selectedId) return showToast('Seleccioná una conversación primero.', 'info', 2200);
    renderContactDrawer();
    $('contactDrawerBackdrop')?.classList.add('open');
  }

  function closeContactDrawer() {
    $('contactDrawerBackdrop')?.classList.remove('open');
  }

  async function selectConversation(id, silent = false) {
    const changed = state.selectedId !== id;
    state.selectedId = id;
    renderList();

    if (!silent) openMobileChat();

    const data = await apiGet(
      `/api/arm/inbox?tenantSlug=${encodeURIComponent(state.tenant)}&conversationId=${encodeURIComponent(id)}`
    );
    const { conversation, contact, messages, handoffs } = data;

    const openHandoff = (handoffs || []).find((h) => !h.resolved_at) || null;
    state.selectedConv = conversation;
    state.selectedContact = contact;
    state.selectedHandoff = openHandoff;
    state.selectedHandoffs = Array.isArray(handoffs) ? handoffs : [];
    updateChatReviewButton();
    if ($('contactDrawerBackdrop')?.classList.contains('open')) renderContactDrawer();

    toggleHidden('emptyChat', true);
    toggleHidden('activeChat', false);

    const hasRealName = contact?.full_name && !/^(cliente|usuario)$/i.test(contact.full_name);
    const chMeta = getChannelMeta(contact?.channel);
    const chPill = $('chatChannelPill');
    if (chPill) {
      chPill.className = `ch-pill ${chMeta.cls}`;
      chPill.textContent = chMeta.code;
    }
    const replyInp = $('replyInput');
    if (replyInp) replyInp.placeholder = `Escribir respuesta por ${chMeta.name}...`;
    setText('chatTitle', hasRealName ? contact.full_name : (contact?.external_id || conversation.id));
    toggleHidden('chatTestPill', !isSimulatedNumber(contact?.external_id));

    const isClosed = conversation.status === 'closed';
    const isPaused = conversation.status === 'human_paused';
    const dotEl = $('chatStatusDot');
    if (dotEl) dotEl.className = `inline-dot ${isPaused ? 'paused' : ''}`;
    setText(
      'chatSublineText',
      isClosed
        ? `Archivado · ${contact?.external_id || ''}`
        : (isPaused
            ? `Atención humana · ${contact?.external_id || ''}`
            : `Bot activo · ${contact?.external_id || ''}`)
    );

    toggleHidden('btnPause', isPaused || isClosed);
    toggleHidden('btnResume', isClosed || (!isPaused && !openHandoff));
    const resumeBtn = $('btnResume');
    if (resumeBtn && !isClosed) {
      resumeBtn.textContent = (!isPaused && openHandoff) ? 'Resolver aviso' : 'Activar bot';
    }
    const archBtn = $('btnArchive');
    if (archBtn) {
      archBtn.classList.remove('hidden');
      archBtn.dataset.mode = isClosed ? 'unarchive' : 'archive';
      archBtn.textContent = isClosed ? 'Reabrir' : 'Archivar';
      archBtn.title = isClosed
        ? 'Volver a mover esta conversación a la bandeja activa'
        : 'Archivar chat (se conserva en historial y Resultados)';
    }

    const slots = Object.entries(conversation.collected_slots || {})
      .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '');

    const infoStrip = $('infoStrip');
    if (infoStrip) {
      infoStrip.classList.toggle('hidden', !openHandoff && slots.length === 0);
      if (changed) infoStrip.open = false;
    }

    const ctxBadge = $('contextBadge');
    const hBox = $('handoffBox');
    if (openHandoff) {
      const isRed = String(openHandoff.priority || '').toLowerCase() === 'rojo';
      if (ctxBadge) {
        ctxBadge.className = `badge ${isRed ? 'badge-rose' : 'badge-amber'}`;
        ctxBadge.textContent = isRed ? 'Urgente' : 'Derivado';
        ctxBadge.classList.remove('hidden');
      }
      setText('contextSummaryText', openHandoff.reason || 'Requiere atención humana');

      if (hBox) {
        hBox.className = `handoff-box ${isRed ? '' : 'amber'}`;
        hBox.textContent = `${openHandoff.reason || 'Derivación'}\n${openHandoff.summary_3_lines || ''}`.trim();
        hBox.classList.remove('hidden');
      }
    } else {
      toggleHidden('contextBadge', true);
      toggleHidden('handoffBox', true);
      setText(
        'contextSummaryText',
        `${slots.length} ${slots.length === 1 ? 'dato capturado' : 'datos capturados'}`
      );
    }

    const slotsWrap = $('slotsWrap');
    if (slotsWrap) {
      slotsWrap.innerHTML = slots
        .map(([k, v]) => {
          if (k === 'review_requested_at') {
            return `<span class="slot-chip"><b>Reseña pedida</b>${esc(fmtTime(v))}</span>`;
          }
          return `<span class="slot-chip"><b>${esc(k.replace(/_/g, ' '))}</b>${esc(v)}</span>`;
        })
        .join('');
    }

    const msgList = Array.isArray(messages) ? messages : [];
    const lastMsg = msgList.length ? msgList[msgList.length - 1] : null;
    const sig = `${conversation.id}:${msgList.length}:${lastMsg ? lastMsg.id : ''}`;
    if (!silent || changed || sig !== state.lastMsgSignature) {
      renderMessages(msgList, { forceScroll: changed || !silent });
      state.lastMsgSignature = sig;
    }
  }

  function appendOptimisticBubble(text) {
    const msgBox = $('messagesBox');
    if (!msgBox) return null;
    const el = document.createElement('div');
    el.className = 'msg human optimistic';
    el.innerHTML = `${formatMsgHtml(text)}<div class="msg-meta"><span>Enviando...</span>${ICONS.clock}</div>`;
    msgBox.appendChild(el);
    msgBox.scrollTop = msgBox.scrollHeight;
    return el;
  }

  async function runAction(action, extra = {}) {
    if (!state.selectedId) return;
    try {
      const res = await apiPost('/api/arm/action', {
        action,
        conversationId: state.selectedId,
        operatorName: state.operator,
        ...extra,
      });

      if (action === 'pause_bot') showToast('Bot pausado en este chat.', 'info');
      if (action === 'resume_bot') {
        showToast(res?.resolved_only ? 'Aviso marcado como resuelto.' : 'Bot reactivado.', 'success');
      }
      if (action === 'archive_chat') showToast('Chat archivado (conservado en Archivados y Resultados).', 'info');
      if (action === 'unarchive_chat') showToast('Chat reabierto en bandeja activa.', 'success');
      if (action === 'send_review_request') showToast('Link de reseña enviado por WhatsApp.', 'success');

      if (action === 'archive_chat') {
        closeMobileChat();
        state.selectedId = null;
        toggleHidden('activeChat', true);
        toggleHidden('emptyChat', false);
        await loadList();
        return;
      }

      await Promise.all([loadList(), selectConversation(state.selectedId, true)]);
    } catch (err) {
      showToast(err.message, 'error', 7000);
      throw err;
    }
  }

  // --- Modal Voz ---
  const VOICE_UI_PRESETS = {
    calido_proactivo: { stability_fast: 0.52, stability_multi: 0.44, style: 0.18, speed: 0.96, sales: 'cálido, cercano, proactivo y consultivo' },
    ejecutivo_sobrio: { stability_fast: 0.60, stability_multi: 0.52, style: 0.10, speed: 0.95, sales: 'cálido, sereno, profesional y consultivo' },
    cercano_barrio: { stability_fast: 0.48, stability_multi: 0.40, style: 0.22, speed: 0.99, sales: 'cercano, simpático, ágil y resolutivo' },
  };

  function syncVoiceSliderLabels() {
    if ($('rngVoiceStability')) setText('lblVoiceStability', Number($('rngVoiceStability').value).toFixed(2));
    if ($('rngVoiceSpeed')) setText('lblVoiceSpeed', Number($('rngVoiceSpeed').value).toFixed(2));
    if ($('rngVoiceStyle')) setText('lblVoiceStyle', Number($('rngVoiceStyle').value).toFixed(2));
  }

  function applyVoicePresetToSliders(profileKey) {
    const p = VOICE_UI_PRESETS[profileKey];
    if (!p) return;
    const isMulti = ($('selVoiceModel')?.value || '').includes('multilingual');
    if ($('rngVoiceStability')) $('rngVoiceStability').value = String(isMulti ? p.stability_multi : p.stability_fast);
    if ($('rngVoiceSpeed')) $('rngVoiceSpeed').value = String(p.speed);
    if ($('rngVoiceStyle')) $('rngVoiceStyle').value = String(p.style);
    if ($('inpSalesStyle')) $('inpSalesStyle').value = p.sales;
    syncVoiceSliderLabels();
  }

  function syncVoiceModalFields() {
    const providerEl = $('selVoiceProvider');
    const voiceEl = $('inpVoiceId');
    const isOpenAi = Boolean(providerEl && providerEl.value === 'openai');
    const isMulti = ($('selVoiceModel')?.value || '').includes('multilingual');
    toggleHidden('voiceInstructionsWrap', !isOpenAi);
    toggleHidden('voiceModelWrap', isOpenAi);
    toggleHidden('voiceTuningSliders', isOpenAi);
    toggleHidden('voiceStyleSliderWrap', isOpenAi || !isMulti);
    toggleHidden('voicePlaceholderWarn', !voiceEl || !hasPlaceholderVoiceId(voiceEl.value));
    syncVoiceSliderLabels();
  }

  async function openVoiceModal() {
    closeMoreMenu();
    const vc = state.voiceConfig || {};
    const prof = vc.profile || 'calido_proactivo';
    const mdl = vc.model || 'eleven_flash_v2_5';
    const pDef = VOICE_UI_PRESETS[prof] || VOICE_UI_PRESETS.calido_proactivo;
    const isMulti = mdl.includes('multilingual');

    if ($('selVoiceMode')) $('selVoiceMode').value = vc.mode || 'off';
    if ($('selVoiceProvider')) $('selVoiceProvider').value = vc.provider || 'elevenlabs';
    if ($('inpVoiceId')) $('inpVoiceId').value = vc.voice || '';
    if ($('selVoiceProfile')) $('selVoiceProfile').value = prof;
    if ($('selVoiceModel')) $('selVoiceModel').value = mdl;
    if ($('rngVoiceStability')) $('rngVoiceStability').value = String(vc.stability ?? (isMulti ? pDef.stability_multi : pDef.stability_fast));
    if ($('rngVoiceSpeed')) $('rngVoiceSpeed').value = String(vc.speed ?? pDef.speed);
    if ($('rngVoiceStyle')) $('rngVoiceStyle').value = String(vc.style ?? pDef.style);
    if ($('inpSalesStyle')) $('inpSalesStyle').value = vc.sales_style || pDef.sales;
    if ($('inpVoiceInstructions')) $('inpVoiceInstructions').value = vc.instructions || '';
    if ($('inpVoicePreviewText') && !$('inpVoicePreviewText').value.trim()) {
      const profRubro = detectPanelVerticalProfile();
      const samples = {
        inmobiliaria: '¡Hola! ¿Cómo andás? Mirá, te cuento rápido qué opciones reales tenemos hoy y, si te parece, vemos cuál se acerca más a lo que buscás.',
        gastronomia: '¡Hola! ¿Cómo andás? Hoy tenemos todo saliendo calentito de cocina. Contame qué te tentó y si querés envío o retiro.',
        barberia: '¡Hola! ¿Cómo andás? Si querés te digo cuánta espera hay ahora y te anoto en la fila así no perdés tiempo esperando sentado.',
        juridico: 'Hola, ¿cómo estás? Gracias por escribirnos. Contame brevemente tu consulta así te oriento sobre qué documentación conviene tener a mano.',
      };
      $('inpVoicePreviewText').value = samples[profRubro] || `¡Hola! ¿Cómo andás? Qué bueno que nos escribiste. Contame qué estás buscando y lo vemos juntos.`;
    }
    syncVoiceModalFields();
    toggleHidden('voiceModalBackdrop', false);

    const providerVal = $('selVoiceProvider') ? $('selVoiceProvider').value : 'elevenlabs';
    if (!state.voicesLoaded && providerVal === 'elevenlabs') {
      state.voicesLoaded = true;
      try {
        const res = await apiPost('/api/arm/action', { action: 'list_voices' });
        if (Array.isArray(res.voices) && res.voices.length > 0) {
          const sel = $('selVoicePreset');
          if (sel) {
            sel.innerHTML = '<option value="">— Elegir una voz de tu cuenta —</option>' +
              res.voices.map((v) => `<option value="${esc(v.id)}">${esc(v.name)} (${esc(v.category || 'voz')})</option>`).join('');
            if (vc.voice) sel.value = vc.voice;
            toggleHidden('voicePresetWrap', false);
          }
        } else if (res.note) {
          setText('voiceListHint', res.note);
        }
      } catch {}
    }
  }


  // --- Motor de Vista Previa de Voz Studio (Web Audio API + Raw Binary MP3 · 100% Android/iOS/Desktop) ---
  const vpEngine = {
    ctx: null,
    buffer: null,
    source: null,
    playing: false,
    startedAt: 0,
    offset: 0,
    rafId: null,
  };

  function fmtSec(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function ensureAudioContextUnlocked() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!vpEngine.ctx) vpEngine.ctx = new AC();
    if (vpEngine.ctx.state === 'suspended') {
      vpEngine.ctx.resume().catch(() => {});
    }
    return vpEngine.ctx;
  }

  function updateVpUi(curSec, durSec, isPlaying) {
    const card = $('voicePlayerCard');
    if (card) card.classList.toggle('playing', Boolean(isPlaying));
    toggleHidden('vpIconPlay', Boolean(isPlaying));
    toggleHidden('vpIconPause', !isPlaying);
    setText('vpTimeLabel', `${fmtSec(curSec)} / ${fmtSec(durSec)}`);
    const fill = $('vpProgressFill');
    if (fill) {
      const pct = durSec > 0 ? Math.min(100, Math.max(0, (curSec / durSec) * 100)) : 0;
      fill.style.width = `${pct.toFixed(1)}%`;
    }
  }

  function stopVpAudio(resetOffset = true) {
    if (vpEngine.rafId) { cancelAnimationFrame(vpEngine.rafId); vpEngine.rafId = null; }
    if (vpEngine.source) {
      try { vpEngine.source.onended = null; vpEngine.source.stop(); } catch {}
      vpEngine.source = null;
    }
    if (vpEngine.playing && vpEngine.ctx && !resetOffset) {
      vpEngine.offset = Math.min(vpEngine.buffer?.duration || 0, Math.max(0, vpEngine.ctx.currentTime - vpEngine.startedAt));
    } else if (resetOffset) {
      vpEngine.offset = 0;
    }
    vpEngine.playing = false;
    updateVpUi(vpEngine.offset, vpEngine.buffer?.duration || 0, false);
  }

  function startVpAudio(fromSec = null) {
    const ctx = ensureAudioContextUnlocked();
    if (!ctx || !vpEngine.buffer) return false;
    stopVpAudio(false);
    const dur = vpEngine.buffer.duration || 0;
    let startPos = fromSec !== null ? fromSec : vpEngine.offset;
    if (startPos >= dur - 0.08) startPos = 0;
    const src = ctx.createBufferSource();
    src.buffer = vpEngine.buffer;
    src.connect(ctx.destination);
    vpEngine.source = src;
    vpEngine.startedAt = ctx.currentTime - startPos;
    vpEngine.offset = startPos;
    vpEngine.playing = true;

    src.onended = () => {
      if (vpEngine.source === src) {
        vpEngine.source = null;
        vpEngine.playing = false;
        vpEngine.offset = 0;
        if (vpEngine.rafId) { cancelAnimationFrame(vpEngine.rafId); vpEngine.rafId = null; }
        updateVpUi(0, dur, false);
      }
    };

    try {
      src.start(0, startPos);
    } catch {
      vpEngine.playing = false;
      return false;
    }

    const tick = () => {
      if (!vpEngine.playing || !vpEngine.ctx) return;
      const cur = Math.min(dur, Math.max(0, vpEngine.ctx.currentTime - vpEngine.startedAt));
      updateVpUi(cur, dur, true);
      vpEngine.rafId = requestAnimationFrame(tick);
    };
    tick();
    return true;
  }

  function moveInboxTabIndicator() {
    const bar = $('sidebarTabsBar');
    const ind = $('sidebarTabsIndicator');
    if (!bar || !ind) return;
    const active = bar.querySelector('.tab.active');
    if (!active) return;
    ind.style.width = `${active.offsetWidth}px`;
    ind.style.transform = `translateX(${active.offsetLeft - 3}px)`;
  }

  function buildDemandSparklineSvg(daysArr) {
    const list = Array.isArray(daysArr) ? daysArr : [];
    if (list.length < 2) return '';
    const W = 260;
    const H = 44;
    const padX = 8;
    const padY = 6;
    const maxVal = Math.max(1, ...list.map((d) => Number(d.count) || 0));
    const pts = list.map((d, i) => {
      const x = padX + (i / (list.length - 1)) * (W - padX * 2);
      const y = H - padY - ((Number(d.count) || 0) / maxVal) * (H - padY * 2);
      return [x, y];
    });
    const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const areaD = `${lineD} L${pts[pts.length - 1][0].toFixed(1)},${H} L${pts[0][0].toFixed(1)},${H} Z`;
    const dots = pts.map((p) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.6" fill="#10b981" stroke="var(--surface)" stroke-width="1.2"/>`).join('');
    return `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:46px;overflow:visible;" aria-hidden="true">
        <defs>
          <linearGradient id="armSpkGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#10b981" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#10b981" stop-opacity="0.0"/>
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#armSpkGrad)"/>
        <path d="${lineD}" fill="none" stroke="#10b981" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        ${dots}
      </svg>
    `;
  }

  function closeVoiceModal() {
    stopVpAudio(true);
    const player = $('voicePreviewPlayer');
    if (player) { try { player.pause(); } catch {} }
    toggleHidden('voiceModalBackdrop', true);
  }

  function openSocialModal() {
    closeMoreMenu();
    const sc = state.socialConfig || {};
    if ($('inpSocWebhookUrl')) $('inpSocWebhookUrl').value = `${location.origin}/api/arm/webhook-meta-social`;
    if ($('inpSocIgId')) $('inpSocIgId').value = sc.ig_account_id || '';
    if ($('inpSocFbId')) $('inpSocFbId').value = sc.fb_page_id || '';
    if ($('inpSocToken')) $('inpSocToken').value = '';
    setText('socTokenStatus', sc.has_page_token ? `(guardado: ${sc.token_masked})` : '(sin cargar)');
    if ($('chkSocCommentsEn')) $('chkSocCommentsEn').checked = sc.comments_enabled !== false;
    if ($('inpSocKeywords')) $('inpSocKeywords').value = (sc.comment_keywords || []).join(', ');
    if ($('inpSocPublicReply')) $('inpSocPublicReply').value = sc.public_comment_reply || '';
    const igPill = $('socIgStatePill');
    if (igPill) {
      const ok = Boolean(sc.ig_account_id);
      igPill.textContent = ok ? 'Conectado' : 'Sin vincular';
      igPill.className = ok ? 'badge badge-emerald' : 'badge';
    }
    const fbPill = $('socFbStatePill');
    if (fbPill) {
      const ok = Boolean(sc.fb_page_id);
      fbPill.textContent = ok ? 'Conectado' : 'Sin vincular';
      fbPill.className = ok ? 'badge badge-emerald' : 'badge';
    }
    toggleHidden('socialModalBackdrop', false);
  }

  function closeSocialModal() {
    toggleHidden('socialModalBackdrop', true);
  }

  async function enterApp() {
    const btn = $('btnLogin');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Conectando...';
    }
    clearAuthError();

    try {
      await loadList();
      storageSet('arm_panel_key', state.key);
      storageSet('arm_tenant_slug', state.tenant);
      storageSet('arm_operator', state.operator);

      toggleHidden('authGate', true);
      toggleHidden('appMain', false);
      toggleHidden('headerControls', false);
      toggleHidden('liveBadge', false);
      toggleHidden('btnToggleNavSidebar', false);
      applyNavCollapsed(state.navCollapsed, false);
      requestAnimationFrame(moveInboxTabIndicator);

      if (state.timer) clearInterval(state.timer);
      state.timer = setInterval(() => {
        if (document.hidden) return;
        loadList().catch(() => {});
        if (state.selectedId) {
          selectConversation(state.selectedId, true).catch(() => {});
        }
      }, 7000);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Entrar al Inbox';
      }
    }
  }

  function setupMobileSwipeBack() {
    const pane = $('chatPane');
    if (!pane) return;
    let startX = 0;
    let startY = 0;
    let tracking = false;

    pane.addEventListener('touchstart', (e) => {
      if (window.innerWidth > 860 || !pane.classList.contains('open-mobile')) return;
      const t = e.touches[0];
      if (t && t.clientX <= 36) {
        startX = t.clientX;
        startY = t.clientY;
        tracking = true;
      }
    }, { passive: true });

    pane.addEventListener('touchend', (e) => {
      if (!tracking) return;
      tracking = false;
      const t = e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - startX;
      const dy = Math.abs(t.clientY - startY);
      if (dx > 75 && dy < 60) closeMobileChat();
    }, { passive: true });
  }


  // =========================================================================
  // AGENDA EMBEBIDA EN /arm-inbox (v25 — sin salir del panel)
  // =========================================================================

  const VERTICAL_AGENDA_VOCAB = {
    promotor: {
      nav: 'Demos',
      modalTitle: 'Agenda de demos y entrevistas',
      subtitle: 'Entrevistas de 15 min agendadas automáticamente por tu Agente Promotor',
      singular: 'demo',
      plural: 'demos',
      newBtn: 'Nueva demo',
      saveBtn: 'Guardar demo',
      clientPh: 'Nombre del comerciante / dueño *',
      servicePh: 'Rubro y objetivo de la demo *',
      waPhrase: 'tu entrevista de demo con EskalApp',
      emptyHint: 'Cuando un prospecto agende entrevista desde el QR o redes aparecerá acá al instante.',
    },
    inmobiliaria: {
      nav: 'Citas',
      modalTitle: 'Agenda de citas',
      subtitle: 'Citas presenciales, recorridos y videollamadas conectadas a WhatsApp',
      singular: 'cita',
      plural: 'citas',
      newBtn: 'Nueva cita',
      saveBtn: 'Guardar cita',
      clientPh: 'Nombre del interesado *',
      servicePh: 'Propiedad o motivo de la cita *',
      waPhrase: 'tu cita',
      emptyHint: 'Cuando un interesado coordine una cita por WhatsApp aparecerá acá al instante.',
    },
    juridico: {
      nav: 'Citas y entrevistas',
      modalTitle: 'Agenda de citas',
      subtitle: 'Entrevistas por Google Meet y citas presenciales del estudio',
      singular: 'cita',
      plural: 'citas',
      newBtn: 'Nueva cita',
      saveBtn: 'Guardar cita',
      clientPh: 'Nombre del cliente / consultante *',
      servicePh: 'Motivo (ej: Entrevista amparo / Laboral) *',
      waPhrase: 'tu cita',
      emptyHint: 'Cuando un consultante agende una cita o entrevista por WhatsApp aparecerá acá al instante.',
    },
    tecnicos: {
      nav: 'Visitas técnicas',
      modalTitle: 'Agenda de visitas',
      subtitle: 'Visitas técnicas a domicilio y relevamientos coordinados',
      singular: 'visita',
      plural: 'visitas',
      newBtn: 'Nueva visita',
      saveBtn: 'Guardar visita',
      clientPh: 'Nombre del cliente *',
      servicePh: 'Equipo o trabajo a realizar *',
      waPhrase: 'la visita técnica',
      emptyHint: 'Cuando un cliente coordine una visita técnica por WhatsApp aparecerá acá al instante.',
    },
    alquileres: {
      nav: 'Reservas',
      modalTitle: 'Agenda de reservas',
      subtitle: 'Bloqueos de espacios, canchas y eventos confirmados',
      singular: 'reserva',
      plural: 'reservas',
      newBtn: 'Nueva reserva',
      saveBtn: 'Guardar reserva',
      clientPh: 'Nombre de quien reserva *',
      servicePh: 'Espacio, cancha o evento *',
      waPhrase: 'tu reserva',
      emptyHint: 'Cuando un cliente confirme una reserva por WhatsApp aparecerá acá al instante.',
    },
    default: {
      nav: 'Turnos',
      modalTitle: 'Agenda de turnos',
      subtitle: 'Turnos confirmados en tiempo real desde WhatsApp y Google Calendar',
      singular: 'turno',
      plural: 'turnos',
      newBtn: 'Nuevo turno',
      saveBtn: 'Guardar turno',
      clientPh: 'Nombre del cliente *',
      servicePh: 'Servicio o consulta *',
      waPhrase: 'tu turno',
      emptyHint: 'Cuando un cliente elija horario por WhatsApp aparecerá acá al instante.',
    },
  };

  function getAgendaVocab() {
    const prof = detectPanelVerticalProfile();
    return VERTICAL_AGENDA_VOCAB[prof] || VERTICAL_AGENDA_VOCAB.default;
  }

  function applyVerticalUxTheme() {
    const prof = detectPanelVerticalProfile();
    document.documentElement.setAttribute('data-vertical', prof);
    const v = getAgendaVocab();
    setText('navAgendaLabel', v.nav);
    const isProm = prof === 'promotor';
    setText('navCatalogLabel', isProm ? 'Base Katu' : 'Catálogo');
    setText('menuCatalogLabel', isProm ? 'Entrenar Katu' : 'Catálogo');
    setText('catalogModalTitle', isProm ? 'Entrenamiento y Base de Katu' : 'Catálogo del negocio');
    const navCatEl = $('navCatalog');
    if (navCatEl) navCatEl.setAttribute('data-tip', isProm ? 'Entrenamiento y Prueba Social de Katu' : 'Catálogo y Precios');
    setText('menuAgendaLabel', v.modalTitle);
    setText('agendaModalTitle', v.modalTitle);
    setText('agendaModalSub', v.subtitle);
    setText('agNewBtnLabel', v.newBtn);
    if ($('btnAgSave')) $('btnAgSave').textContent = v.saveBtn;
    if ($('agCustomer')) $('agCustomer').placeholder = v.clientPh;
    if ($('agService')) $('agService').placeholder = v.servicePh;
    const navAg = $('navGoAgenda');
    if (navAg) navAg.setAttribute('data-tip', v.modalTitle);
  }

  function renderAgendaSparkline(list) {
    const strip = $('agSparkStrip');
    const wrap = $('agSparkSvgWrap');
    if (!strip || !wrap) return;
    const v = getAgendaVocab();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const buckets = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(today.getTime() + i * 86400000);
      buckets.push({ key: d.toISOString().slice(0, 10), count: 0 });
    }
    const map = new Map(buckets.map((b) => [b.key, b]));
    let upcoming7 = 0;
    for (const ap of list || []) {
      if (ap.status === 'cancelled' || ap.status === 'no_show') continue;
      const key = new Date(ap.starts_at).toISOString().slice(0, 10);
      if (map.has(key)) {
        map.get(key).count += 1;
        upcoming7 += 1;
      }
    }
    setText('agSparkTitle', `${v.nav} · próximos 7 días`);
    setText('agSparkSummary', upcoming7 > 0 ? `${upcoming7} ${upcoming7 === 1 ? v.singular : v.plural} en agenda activa` : `Sin ${v.plural} activas en los próximos 7 días`);
    const W = 150, H = 34, px = 6, py = 5;
    const maxV = Math.max(1, ...buckets.map((b) => b.count));
    const pts = buckets.map((b, i) => [
      px + (i / (buckets.length - 1)) * (W - px * 2),
      H - py - (b.count / maxV) * (H - py * 2),
    ]);
    const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const areaD = `${lineD} L${pts[pts.length - 1][0].toFixed(1)},${H} L${pts[0][0].toFixed(1)},${H} Z`;
    wrap.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:34px;overflow:visible;" aria-hidden="true">
        <defs>
          <linearGradient id="agSpkGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--v-accent)" stop-opacity="0.32"/>
            <stop offset="100%" stop-color="var(--v-accent)" stop-opacity="0"/>
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#agSpkGrad)"/>
        <path d="${lineD}" fill="none" stroke="var(--v-accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        ${pts.map((p, idx) => buckets[idx].count > 0 ? `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.6" fill="var(--v-accent)"/>` : '').join('')}
      </svg>
    `;
    toggleHidden('agSparkStrip', false);
  }

  function buildAgWaReminder(phone, ap) {
    const digits = String(phone || '').replace(/\D+/g, '');
    if (digits.length < 8) return '';
    let n = digits.startsWith('0') ? digits.slice(1) : digits;
    if (!n.startsWith('54')) n = '549' + n;
    const dt = new Date(ap.starts_at);
    const fecha = dt.toLocaleString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const v = getAgendaVocab();
    const msg = `Hola ${ap.customer_name}, te recordamos ${v.waPhrase} en ${state.tenantName || 'nuestro equipo'} (${ap.service_title}) el ${fecha}. ¿Confirmás asistencia?`;
    return `https://wa.me/${n}?text=${encodeURIComponent(msg)}`;
  }

  async function apiAgenda(path, options = {}) {
    const headers = {
      'x-arm-key': state.key,
      ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(path, { ...options, headers });
    const raw = await res.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch {}
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function localYmd(d) {
    const dt = d instanceof Date ? d : new Date(d);
    const pad = (n) => String(n).padStart(2, '0');
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  }

  function parseYmdLocal(ymd) {
    const [y, m, d] = String(ymd || '').split('-').map(Number);
    if (!y || !m || !d) return new Date();
    return new Date(y, m - 1, d, 12, 0, 0);
  }

  function getMondayOfWeek(d) {
    const base = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0);
    const dow = base.getDay(); // 0=Dom..6=Sab
    const diff = dow === 0 ? -6 : (1 - dow);
    base.setDate(base.getDate() + diff);
    return base;
  }

  function openNewAgendaFormForDate(ymd) {
    const f = $('agCreateForm');
    if (f) f.classList.remove('hidden');
    if ($('agStart') && ymd) {
      $('agStart').value = `${ymd}T10:00`;
    }
    $('agCustomer')?.focus();
  }

  function buildAgendaCardHtml(ap) {
    const dt = new Date(ap.starts_at);
    const whenStr = dt.toLocaleString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const waUrl = buildAgWaReminder(ap.customer_phone, ap);
    const borderColor = ap.status === 'confirmed' ? 'var(--emerald)' : (ap.status === 'pending' ? 'var(--amber)' : (ap.status === 'cancelled' || ap.status === 'no_show' ? 'var(--rose)' : 'var(--blue)'));
    const initials = String(ap.customer_name || 'CL').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || 'CL';
    return `
      <div class="ag-card" style="border-left:3px solid ${borderColor};">
        <div class="ag-card-left">
          <div class="ag-avatar">${esc(initials)}</div>
          <div style="min-width:0;flex:1;">
            <div style="font-size:13.5px;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span>${esc(whenStr)}</span>
              <span style="color:var(--muted);font-weight:500;">·</span>
              <span>${esc(ap.customer_name)}</span>
              ${ap.reminder_confirmed_at ? '<span class="badge badge-emerald">Asistencia OK</span>' : ''}${ap.reminder_24h_sent_at ? '<span class="badge badge-blue">Rec. 24h</span>' : ''}${ap.reminder_2h_sent_at ? '<span class="badge badge-blue">Rec. 2h</span>' : ''}
            </div>
            <div style="font-size:12px;color:var(--muted);margin-top:3px;line-height:1.4;">
              ${ap.professional_name ? `<span style="color:var(--v-accent);font-weight:600;">${esc(ap.professional_name)} · </span>` : ''}${esc(ap.service_title)} (${esc(ap.duration_min || 30)} min)${ap.notes ? ` · ${esc(ap.notes)}` : ''}
            </div>
            ${(ap.pet_name || ap.pet_weight_kg || ap.needs_muzzle !== null || ap.is_first_visit !== null) ? `
              <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;">
                ${ap.pet_name ? `<span class="badge badge-blue">${esc(ap.pet_name)}</span>` : ''}
                ${ap.pet_weight_kg ? `<span class="badge">${esc(ap.pet_weight_kg)} kg</span>` : ''}
                ${ap.needs_muzzle === true ? `<span class="badge badge-rose">Bozal</span>` : ''}
                ${ap.is_first_visit === true ? `<span class="badge badge-amber">1ra vez</span>` : (ap.is_first_visit === false ? `<span class="badge badge-emerald">Frecuente</span>` : '')}
              </div>
            ` : ''}
          </div>
        </div>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
          ${waUrl ? `<a href="${esc(waUrl)}" target="_blank" rel="noopener" class="btn-ghost btn-sm" style="text-decoration:none;border:1px solid var(--border);border-radius:8px;padding:5px 9px;font-size:11.5px;">Recordar WA</a>` : ''}
          <select class="btn-sm ag-st-sel" data-id="${esc(ap.id)}" style="padding:5px 8px;font-size:11.5px;">
            <option value="pending" ${ap.status === 'pending' ? 'selected' : ''}>Pendiente</option>
            <option value="confirmed" ${ap.status === 'confirmed' ? 'selected' : ''}>Confirmado</option>
            <option value="completed" ${ap.status === 'completed' ? 'selected' : ''}>Completado</option>
            <option value="cancelled" ${ap.status === 'cancelled' ? 'selected' : ''}>Cancelado</option>
            <option value="no_show" ${ap.status === 'no_show' ? 'selected' : ''}>Ausente</option>
          </select>
        </div>
      </div>
    `;
  }

  function wireAgendaStatusSelects(container) {
    if (!container) return;
    container.querySelectorAll('.ag-st-sel').forEach((sel) => {
      sel.addEventListener('change', async () => {
        try {
          const upRes = await apiAgenda('/api/arm/agenda', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'update_appointment', id: sel.dataset.id, status: sel.value }),
          });
          showToast(
            upRes?.review_sent
              ? 'Atención completada y encuesta de reseña enviada por WhatsApp.'
              : `${getAgendaVocab().singular[0].toUpperCase() + getAgendaVocab().singular.slice(1)} actualizada.`,
            'success'
          );
          loadEmbeddedAgenda();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  function syncAgendaViewUi() {
    const view = state.agView || 'week';
    document.querySelectorAll('#agViewSeg .ag-view-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.agview === view);
    });
    toggleHidden('agRangeSel', view !== 'list');
    toggleHidden('agCalNavBar', view === 'list');
  }

  function renderAgendaBody(list) {
    const body = $('agListBody');
    if (!body) return;
    const v = getAgendaVocab();
    const view = state.agView || 'week';
    const todayYmd = localYmd(new Date());

    // Group appointments by YYYY-MM-DD
    const byDay = new Map();
    for (const ap of list || []) {
      const k = localYmd(ap.starts_at);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(ap);
    }

    if (view === 'list') {
      if (!list.length) {
        body.innerHTML = `<div class="ag-empty"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg><div>Sin ${esc(v.plural)} en este rango.<br/>${esc(v.emptyHint)}</div></div>`;
        return;
      }
      body.innerHTML = list.map(buildAgendaCardHtml).join('');
      wireAgendaStatusSelects(body);
      return;
    }

    const anchor = parseYmdLocal(state.agAnchorDate || todayYmd);

    if (view === 'week') {
      const monday = getMondayOfWeek(anchor);
      const sunday = new Date(monday.getTime() + 6 * 86400000);
      const fmtShort = (d) => d.toLocaleDateString('es-AR', { day: '2-digit', month: 'short' });
      setText('agCalPeriodLabel', `${fmtShort(monday)} – ${fmtShort(sunday)} · ${sunday.getFullYear()}`);

      const wdNames = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
      const colsHtml = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(monday.getTime() + i * 86400000);
        const ymd = localYmd(d);
        const dayItems = (byDay.get(ymd) || []).slice().sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
        const isToday = ymd === todayYmd;
        colsHtml.push(`
          <div class="cal-wcol ${isToday ? 'is-today' : ''}">
            <div class="cal-wcol-head">
              <div class="cal-wcol-day">
                <span class="cal-wcol-wd">${wdNames[i]}</span>
                <span class="cal-wcol-num">${d.getDate()}</span>
              </div>
              <button type="button" class="btn-ghost cal-wcol-add" data-add-ymd="${ymd}" title="${esc(v.newBtn)}">+</button>
            </div>
            <div class="cal-wcol-list">
              ${dayItems.length
                ? dayItems.map((ap) => {
                    const hm = new Date(ap.starts_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
                    return `
                      <div class="cal-wcard st-${esc(ap.status)}" data-pick-ymd="${ymd}" title="${esc(ap.customer_name)} · ${esc(ap.service_title)}">
                        <span class="cal-wcard-time">${esc(hm)}</span>
                        <span class="cal-wcard-name">${esc(ap.customer_name)}</span>
                        <span class="cal-wcard-srv">${esc(ap.service_title)}</span>
                      </div>
                    `;
                  }).join('')
                : '<div style="font-size:11px;color:var(--muted);opacity:0.55;margin:auto;text-align:center;">Libre</div>'}
            </div>
          </div>
        `);
      }

      const selYmd = state.agSelectedDay || todayYmd;
      const selItems = byDay.get(selYmd) || [];
      const selDateLabel = parseYmdLocal(selYmd).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });

      body.innerHTML = `
        <div class="cal-week-grid">${colsHtml.join('')}</div>
        <div class="cal-day-detail">
          <div class="cal-day-detail-head">
            <div style="font-size:13px;font-weight:700;text-transform:capitalize;">${esc(selDateLabel)} <span class="badge" style="margin-left:5px;">${selItems.length} ${selItems.length === 1 ? v.singular : v.plural}</span></div>
            <button type="button" class="btn-primary btn-sm" id="btnAgAddSelectedDay">+ ${esc(v.newBtn)} este día</button>
          </div>
          <div id="agDayDetailCards" style="display:flex;flex-direction:column;gap:8px;">
            ${selItems.length ? selItems.map(buildAgendaCardHtml).join('') : `<div style="font-size:12px;color:var(--muted);">Sin ${esc(v.plural)} para esta fecha.</div>`}
          </div>
        </div>
      `;

      body.querySelectorAll('.cal-wcol-add').forEach((b) => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          openNewAgendaFormForDate(b.dataset.addYmd);
        });
      });
      body.querySelectorAll('.cal-wcard').forEach((c) => {
        c.addEventListener('click', () => {
          state.agSelectedDay = c.dataset.pickYmd;
          renderAgendaBody(list);
        });
      });
      $('btnAgAddSelectedDay')?.addEventListener('click', () => openNewAgendaFormForDate(selYmd));
      wireAgendaStatusSelects($('agDayDetailCards'));
      return;
    }

    // MONTH VIEW
    const year = anchor.getFullYear();
    const month = anchor.getMonth();
    const monthStart = new Date(year, month, 1, 12, 0, 0);
    setText('agCalPeriodLabel', monthStart.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' }));

    const gridStart = getMondayOfWeek(monthStart);
    const cellsHtml = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart.getTime() + i * 86400000);
      const ymd = localYmd(d);
      const otherMonth = d.getMonth() !== month;
      const isToday = ymd === todayYmd;
      const isSel = ymd === (state.agSelectedDay || todayYmd);
      const dayItems = (byDay.get(ymd) || []).slice().sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
      const chips = dayItems.slice(0, 2).map((ap) => {
        const hm = new Date(ap.starts_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
        const first = String(ap.customer_name || 'Cliente').split(/\s+/)[0];
        return `<div class="cal-ev-chip st-${esc(ap.status)}">${esc(hm)} ${esc(first)}</div>`;
      }).join('');
      const extra = dayItems.length > 2 ? `<div class="cal-ev-more">+${dayItems.length - 2} más</div>` : '';
      cellsHtml.push(`
        <div class="cal-day ${otherMonth ? 'other-month' : ''} ${isToday ? 'is-today' : ''} ${isSel ? 'selected' : ''}" data-cal-ymd="${ymd}">
          <div class="cal-day-top">
            <span class="cal-day-num">${d.getDate()}</span>
            ${dayItems.length ? `<span class="cal-day-cnt">${dayItems.length}</span>` : ''}
          </div>
          <div class="cal-events-mini">${chips}${extra}</div>
        </div>
      `);
    }

    const selYmd = state.agSelectedDay || todayYmd;
    const selItems = byDay.get(selYmd) || [];
    const selDateLabel = parseYmdLocal(selYmd).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });

    body.innerHTML = `
      <div class="cal-month-wrap">
        <div class="cal-weekdays">
          <div class="cal-wd">Lun</div><div class="cal-wd">Mar</div><div class="cal-wd">Mié</div>
          <div class="cal-wd">Jue</div><div class="cal-wd">Vie</div><div class="cal-wd">Sáb</div><div class="cal-wd">Dom</div>
        </div>
        <div class="cal-month-grid">${cellsHtml.join('')}</div>
        <div class="cal-day-detail">
          <div class="cal-day-detail-head">
            <div style="font-size:13px;font-weight:700;text-transform:capitalize;">${esc(selDateLabel)} <span class="badge" style="margin-left:5px;">${selItems.length} ${selItems.length === 1 ? v.singular : v.plural}</span></div>
            <button type="button" class="btn-primary btn-sm" id="btnAgAddSelectedDay">+ ${esc(v.newBtn)} este día</button>
          </div>
          <div id="agDayDetailCards" style="display:flex;flex-direction:column;gap:8px;">
            ${selItems.length ? selItems.map(buildAgendaCardHtml).join('') : `<div style="font-size:12px;color:var(--muted);">Sin ${esc(v.plural)} agendadas en esta fecha.</div>`}
          </div>
        </div>
      </div>
    `;

    body.querySelectorAll('.cal-day').forEach((cell) => {
      cell.addEventListener('click', () => {
        state.agSelectedDay = cell.dataset.calYmd;
        renderAgendaBody(list);
      });
    });
    $('btnAgAddSelectedDay')?.addEventListener('click', () => openNewAgendaFormForDate(selYmd));
    wireAgendaStatusSelects($('agDayDetailCards'));
  }

  async function loadEmbeddedAgenda() {
    const body = $('agListBody');
    if (!body) return;
    syncAgendaViewUi();
    body.innerHTML = '<div style="padding:20px;text-align:center;color:var(--muted);font-size:13px;">Cargando agenda...</div>';

    const view = state.agView || 'week';
    const range = $('agRangeSel')?.value || 'week';
    const st = $('agStatusSel')?.value || 'all';
    const now = new Date();
    const qs = [];

    if (view === 'month') {
      const anchor = parseYmdLocal(state.agAnchorDate || localYmd(now));
      const mStart = getMondayOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1, 0, 0, 0));
      const mEnd = new Date(mStart.getTime() + 43 * 86400000);
      qs.push(`from=${encodeURIComponent(mStart.toISOString())}`, `to=${encodeURIComponent(mEnd.toISOString())}`);
    } else if (view === 'week') {
      const anchor = parseYmdLocal(state.agAnchorDate || localYmd(now));
      const wStart = getMondayOfWeek(anchor);
      const wEnd = new Date(wStart.getTime() + 7 * 86400000);
      qs.push(`from=${encodeURIComponent(wStart.toISOString())}`, `to=${encodeURIComponent(wEnd.toISOString())}`);
    } else if (range === 'today') {
      const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      const e = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
      qs.push(`from=${encodeURIComponent(s.toISOString())}`, `to=${encodeURIComponent(e.toISOString())}`);
    } else if (range === 'week') {
      const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      const e = new Date(s.getTime() + 7 * 86400000);
      qs.push(`from=${encodeURIComponent(s.toISOString())}`, `to=${encodeURIComponent(e.toISOString())}`);
    }
    if (st !== 'all') qs.push(`status=${encodeURIComponent(st)}`);

    try {
      const data = await apiAgenda(`/api/arm/agenda${qs.length ? '?' + qs.join('&') : ''}`);
      state.calendarFeedUrl = data.tenant?.calendar_feed_url || '';
      const wf = data.tenant?.whatsapp_flow || null;
      const vTxt = `${data.tenant?.vertical || ''} ${state.tenantVertical || ''} ${state.tenantName || ''}`.toLowerCase();
      const defScreen = /odont|dent|clinic|medic|consultor|salud/.test(vTxt)
        ? 'SALUD_INTAKE'
        : (/tecnic|taller|plomer|electr|aire|reparac|servic/.test(vTxt) ? 'TECNICO_INTAKE' : 'VET_INTAKE');
      if ($('agFlowId')) $('agFlowId').value = wf?.flow_id || '';
      if ($('agFlowMode')) $('agFlowMode').value = wf?.mode === 'published' ? 'published' : 'draft';
      if ($('agFlowScreen')) $('agFlowScreen').value = wf?.screen || defScreen;
      if ($('agFlowCta')) $('agFlowCta').value = wf?.flow_cta || 'Completar datos';
      setText('agFlowBtnLabel', wf?.flow_id ? `Flow (${wf.mode === 'draft' ? 'Borrador' : 'Activo'})` : 'Flow');

      const resources = Array.isArray(data.tenant?.resources) ? data.tenant.resources : [];
      const resSel = $('agResourceSel');
      if (resSel) {
        if (resources.length >= 2) {
          const prevVal = resSel.value || 'all';
          resSel.innerHTML = '<option value="all">Todos los recursos</option>' +
            resources.map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join('');
          resSel.value = resources.includes(prevVal) ? prevVal : 'all';
          toggleHidden('agResourceSel', false);
        } else {
          toggleHidden('agResourceSel', true);
        }
      }
      const selectedResFilter = resSel && !resSel.classList.contains('hidden') ? resSel.value : 'all';
      const allList = data.appointments || [];
      const list = selectedResFilter !== 'all'
        ? allList.filter((ap) => String(ap.professional_name || '') === selectedResFilter)
        : allList;
      state.agAppointments = list;

      const v = getAgendaVocab();
      applyVerticalUxTheme();
      setText('agStatsBadge', `${list.length} ${list.length === 1 ? v.singular : v.plural} · ${data.stats?.confirmed || 0} conf.`);
      toggleHidden('agVetFields', !/veterin|peluq|canin|mascota|pet/i.test(`${data.tenant?.vertical || ''} ${state.tenantVertical || ''} ${state.tenantName || ''}`));
      renderAgendaSparkline(allList);
      renderAgendaBody(list);
    } catch (err) {
      body.innerHTML = `<div style="padding:16px;color:#fda4af;font-size:12.5px;">${esc(err.message)}</div>`;
    }
  }

  function openAgendaModal() {
    toggleHidden('moreMenu', true);
    toggleHidden('agendaModalBackdrop', false);
    const d = new Date();
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    const pad = (n) => String(n).padStart(2, '0');
    if ($('agStart') && !$('agStart').value) {
      $('agStart').value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
    }
    loadEmbeddedAgenda();
  }

  function closeAgendaModal() {
    toggleHidden('agendaModalBackdrop', true);
  }


  // =========================================================================
  // FILA VIRTUAL EMBEBIDA EN /arm-inbox (v34 — 100% desde el celular, sin TV)
  // =========================================================================
  let queueRefreshTimer = null;

  async function apiQueue(path, options = {}) {
    const headers = {
      'x-arm-key': state.key,
      ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(path, { ...options, headers });
    const raw = await res.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch {}
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function openPrintableDoorQr(tenantName, qrLink) {
    if (!qrLink) {
      showToast('Primero cargá el número de WhatsApp del local en "Configurar fila".', 'info', 4500);
      return;
    }
    const qrSrc = `https://api.qrserver.com/v1/create-qr-code/?size=360x360&margin=12&data=${encodeURIComponent(qrLink)}`;
    const win = window.open('', '_blank', 'width=680,height=860');
    if (!win) return showToast('Permití ventanas emergentes para imprimir el cartel.', 'info');
    win.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Cartel QR - ${esc(tenantName)}</title>
      <style>
        body{font-family:-apple-system,Segoe UI,sans-serif;text-align:center;padding:44px 28px;color:#111;margin:0;}
        .box{max-width:520px;margin:0 auto;border:3px solid #111;border-radius:20px;padding:34px 26px;}
        h1{margin:0 0 8px;font-size:32px;letter-spacing:-0.02em;}
        p.sub{margin:0 0 22px;font-size:18px;color:#444;}
        img{width:290px;height:290px;margin:8px auto 18px;display:block;}
        .steps{text-align:left;background:#f4f4f5;border-radius:12px;padding:16px 20px;font-size:16px;line-height:1.55;}
        .foot{margin-top:18px;font-size:13px;color:#666;}
        @media print{button{display:none!important;}}
      </style></head><body>
      <div class="box">
        <h1>${esc(tenantName)}</h1>
        <p class="sub">Sacá tu número desde WhatsApp y esperá donde quieras</p>
        <img src="${qrSrc}" alt="QR WhatsApp" />
        <div class="steps">
          <strong>1.</strong> Escaneá este QR con tu cámara para ver cuánta espera hay.<br/>
          <strong>2.</strong> Si te sirve el tiempo, tocá <em>Anotarme por WhatsApp</em> y dale <em>Enviar</em>.<br/>
          <strong>3.</strong> Esperá donde quieras: te avisamos por WhatsApp cuando falten 2 turnos y cuando te toque pasar.
        </div>
        <div class="foot">Sin bajar aplicaciones · Seguí tu turno desde el celular</div>
        <button onclick="window.print()" style="margin-top:20px;padding:10px 22px;font-size:15px;font-weight:700;border-radius:10px;border:none;background:#111;color:#fff;cursor:pointer;">Imprimir cartel</button>
      </div></body></html>`);
    win.document.close();
  }

  async function loadEmbeddedQueue(silent = false) {
    const body = $('qListBody');
    if (!body) return;
    if (!silent) {
      body.innerHTML = '<div style="padding:18px;text-align:center;color:var(--muted);font-size:13px;">Cargando fila en vivo...</div>';
    }

    try {
      const data = await apiQueue('/api/arm/queue');
      const cfg = data.queue_config || {};
      const isRest = cfg.profile === 'restaurant_waitlist';
      const stats = data.stats || {};
      const tickets = data.tickets || [];
      state.queueProfile = cfg.profile || 'barber';
      state.queueDoorUrl = data.door_url || '';
      state.queueQrLink = data.door_url || data.wa_qr_link || '';
      state.queueTvUrl = data.tv_url || '';

      setText('queueModalTitle', isRest ? 'Lista de espera · Mesas' : 'Fila virtual');
      setText(
        'qStatsBadge',
        `${stats.waiting_count || 0} ${isRest ? 'grupos' : 'esp.'} · ~${stats.est_wait_min || 0}m`
      );
      const callBtn = $('btnQCallNext');
      if (callBtn && !callBtn.disabled) {
        callBtn.innerHTML = `${ICONS.play}<span>${isRest ? 'Llamar siguiente mesa' : 'Llamar siguiente'}</span>`;
      }

      // Poblar selector de sillas / tamaños de mesa
      const barbers = Array.isArray(cfg.barbers) ? cfg.barbers : [];
      const bSel = $('qBarberSel');
      const wSel = $('qWalkinBarber');
      if (bSel) {
        const prev = bSel.value || 'Todos';
        bSel.innerHTML = `<option value="Todos">${isRest ? 'Todas las mesas' : 'Todas las sillas'}</option>` +
          barbers.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
        bSel.value = barbers.includes(prev) ? prev : 'Todos';
      }
      if (wSel) {
        wSel.innerHTML = `<option value="Cualquiera">${isRest ? 'Cualquier mesa' : 'El primero libre'}</option>` +
          barbers.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
      }
      if ($('qWalkinService') && ! $('qWalkinService').value.trim()) {
        $('qWalkinService').value = isRest ? 'Mesa' : 'Corte';
      }

      // Poblar form de config (si no está abierto editándose)
      if ($('qCfgForm') && $('qCfgForm').classList.contains('hidden')) {
        if ($('qCfgEnabled')) $('qCfgEnabled').checked = cfg.enabled !== false;
        if ($('qCfgProfile')) $('qCfgProfile').value = isRest ? 'restaurant_waitlist' : 'barber';
        if ($('qCfgBarbers')) $('qCfgBarbers').value = barbers.join(', ');
        if ($('qCfgAvgMin')) $('qCfgAvgMin').value = String(cfg.avg_service_min || (isRest ? 12 : 25));
        if ($('qCfgNotifyAhead')) $('qCfgNotifyAhead').value = String(cfg.notify_when_ahead || 2);
        if ($('qCfgWaNum')) $('qCfgWaNum').value = cfg.public_wa_number || '';
        if ($('qCfgAutoReview')) $('qCfgAutoReview').checked = cfg.auto_review_on_complete !== false;
      }

      // TV opcional + vista previa puerta
      const tvLnk = $('lnkQTvScreen');
      if (tvLnk) {
        if (state.queueTvUrl) {
          tvLnk.href = state.queueTvUrl;
          tvLnk.classList.remove('hidden');
        } else {
          tvLnk.classList.add('hidden');
        }
      }
      const doorLnk = $('lnkQDoorPreview');
      if (doorLnk) {
        if (state.queueDoorUrl) {
          doorLnk.href = state.queueDoorUrl;
          doorLnk.classList.remove('hidden');
        } else {
          doorLnk.classList.add('hidden');
        }
      }

      // QR puerta (apunta a /arm-fila en vivo para que el cliente vea la espera antes de anotarse!)
      const qrImg = $('qQrImg');
      if (qrImg) {
        if (state.queueQrLink) {
          qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(state.queueQrLink)}`;
          qrImg.classList.remove('hidden');
          setText(
            'qQrHint',
            cfg.public_wa_number
              ? `Listo (WA ${cfg.public_wa_number}). Al escanear en la puerta ven la espera en vivo y se anotan en 1 toque por WhatsApp.`
              : 'QR de espera en vivo listo. Cargá tu número de WhatsApp en "Configurar" para activar el botón de anotarse.'
          );
        } else {
          qrImg.classList.add('hidden');
        }
      }

      const selectedBarber = bSel ? bSel.value : 'Todos';
      const activeChairs = tickets.filter((t) => {
        if (t.status !== 'called' && t.status !== 'in_chair') return false;
        if (selectedBarber !== 'Todos' && t.assigned_barber && t.assigned_barber.toLowerCase() !== selectedBarber.toLowerCase()) return false;
        return true;
      });

      const waiting = tickets.filter((t) => {
        if (t.status !== 'waiting') return false;
        if (selectedBarber !== 'Todos') {
          const pref = String(t.barber_preference || 'Cualquiera');
          if (pref !== 'Cualquiera' && pref.toLowerCase() !== selectedBarber.toLowerCase()) return false;
        }
        return true;
      });

      const html = [];

      if (activeChairs.length > 0) {
        html.push('<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--emerald-ink);">En silla / Llamados ahora</div>');
        for (const t of activeChairs) {
          html.push(`
            <div style="background:var(--emerald-soft);border:1px solid rgba(16,185,129,0.4);border-radius:11px;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <div>
                <div style="font-size:14.5px;font-weight:700;">#${esc(t.ticket_number)} · ${esc(t.customer_name)}</div>
                <div style="font-size:12px;color:var(--text-soft);margin-top:2px;">
                  Silla: <b>${esc(t.assigned_barber || 'Disponible')}</b> · ${esc(t.service_title || 'Corte')}
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn-emerald btn-sm q-btn-complete" data-id="${esc(t.id)}">${ICONS.check}<span>Terminar</span></button>
                <button type="button" class="btn-ghost btn-sm q-btn-noshow" data-id="${esc(t.id)}" style="border:1px solid var(--border);">No vino</button>
              </div>
            </div>
          `);
        }
      }

      html.push(`<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--muted);margin-top:${activeChairs.length ? '4px' : '0'};">Esperando en fila (${waiting.length})</div>`);

      if (waiting.length === 0) {
        html.push('<div style="padding:20px;text-align:center;color:var(--muted);font-size:13px;border:1px dashed var(--border);border-radius:10px;">Sin personas esperando ahora. Cuando alguien escriba por WhatsApp o escanee el QR aparecerá acá al instante.</div>');
      } else {
        for (let i = 0; i < waiting.length; i++) {
          const t = waiting[i];
          const minAgo = Math.max(0, Math.round((Date.now() - new Date(t.created_at).getTime()) / 60000));
          html.push(`
            <div style="background:var(--surface-elevated);border:1px solid var(--border);border-radius:10px;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <div style="min-width:170px;flex:1;">
                <div style="font-size:13.5px;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <span>#${esc(t.ticket_number)} · ${esc(t.customer_name)}</span>
                  ${t.on_the_way_at ? '<span class="badge badge-emerald">En camino</span>' : ''}
                  ${t.notified_near_at && !t.on_the_way_at ? '<span class="badge badge-amber">Avisado</span>' : ''}
                  ${t.source === 'walkin' ? '<span class="badge">Local</span>' : ''}
                </div>
                <div style="font-size:12px;color:var(--muted);margin-top:2px;">
                  Con: <b>${esc(t.barber_preference || 'Cualquiera')}</b> · ${esc(t.service_title || 'Corte')} · hace ${minAgo} min
                </div>
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn-primary btn-sm q-btn-call" data-id="${esc(t.id)}">Llamar</button>
                <button type="button" class="btn-ghost btn-sm q-btn-cancel" data-id="${esc(t.id)}" title="Quitar de la fila">✕</button>
              </div>
            </div>
          `);
        }
      }

      body.innerHTML = html.join('');

      body.querySelectorAll('.q-btn-complete').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            const res = await apiQueue('/api/arm/queue', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'complete_ticket', id: btn.dataset.id }),
            });
            showToast(
              res.review_sent ? 'Corte finalizado y encuesta de reseña enviada por WhatsApp.' : 'Corte finalizado.',
              'success'
            );
            loadEmbeddedQueue(true);
          } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      });

      body.querySelectorAll('.q-btn-noshow').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            await apiQueue('/api/arm/queue', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'no_show_ticket', id: btn.dataset.id }),
            });
            showToast('Marcado como ausente. Se avanzaron los avisos.', 'info');
            loadEmbeddedQueue(true);
          } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      });

      body.querySelectorAll('.q-btn-call').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            const res = await apiQueue('/api/arm/queue', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'call_ticket',
                id: btn.dataset.id,
                barber_name: $('qBarberSel')?.value || 'Todos',
              }),
            });
            showToast(
              res.wa_notified
                ? `Llamado #${res.ticket?.ticket_number} por WhatsApp.`
                : `Llamado #${res.ticket?.ticket_number}.`,
              'success'
            );
            loadEmbeddedQueue(true);
          } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      });

      body.querySelectorAll('.q-btn-cancel').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            await apiQueue('/api/arm/queue', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'cancel_ticket', id: btn.dataset.id }),
            });
            showToast('Turno quitado de la fila.', 'info');
            loadEmbeddedQueue(true);
          } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      });
    } catch (err) {
      body.innerHTML = `<div style="padding:16px;color:#fda4af;font-size:12.5px;">${esc(err.message)}</div>`;
    }
  }

  function openQueueModal() {
    toggleHidden('moreMenu', true);
    toggleHidden('queueModalBackdrop', false);
    loadEmbeddedQueue(false);
    if (queueRefreshTimer) clearInterval(queueRefreshTimer);
    queueRefreshTimer = setInterval(() => {
      if (!document.hidden && $('queueModalBackdrop') && !$('queueModalBackdrop').classList.contains('hidden')) {
        loadEmbeddedQueue(true);
      }
    }, 8000);
  }

  function closeQueueModal() {
    toggleHidden('queueModalBackdrop', true);
    if (queueRefreshTimer) {
      clearInterval(queueRefreshTimer);
      queueRefreshTimer = null;
    }
  }


  // =========================================================================
  // MESAS QR + CAPA ANTIFRAUDE EMBEBIDA EN /arm-inbox (v38)
  // =========================================================================
  let tablesRefreshTimer = null;

  async function apiMesa(path, options = {}) {
    const headers = {
      'x-arm-key': state.key,
      ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(path, { ...options, headers });
    const raw = await res.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch {}
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function updateSelectedTableQr() {
    const sel = $('tblQrSelect');
    const links = state.tableLinks || [];
    const chosen = links.find((l) => String(l.mesa) === String(sel?.value)) || links[0];
    if (!chosen) return;
    const img = $('tblQrImg');
    if (img) img.src = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(chosen.url)}`;
    const openLnk = $('lnkTblOpenSelected');
    if (openLnk) openLnk.href = chosen.url;
    state.selectedTableUrl = chosen.url;
  }

  function openPrintableTableQrs(tenantName, links, guardrails) {
    if (!links || !links.length) return showToast('Todavía no hay mesas configuradas.', 'info');
    const win = window.open('', '_blank', 'width=860,height=920');
    if (!win) return showToast('Permití ventanas emergentes para imprimir los QRs.', 'info');
    const cards = links.map((l) => {
      const qr = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=8&data=${encodeURIComponent(l.url)}`;
      return `
        <div class="card">
          <div class="shop">${esc(tenantName)}</div>
          <div class="mesa">MESA ${esc(l.mesa)}</div>
          <img src="${qr}" alt="QR Mesa ${esc(l.mesa)}" />
          <div class="hint">Escaneá para ver la carta y pedir directo a cocina</div>
          ${guardrails?.require_pin ? `<div class="pin">Pedí el PIN del día al mozo</div>` : ''}
        </div>
      `;
    }).join('');
    win.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>QRs de Mesas - ${esc(tenantName)}</title>
      <style>
        body{font-family:-apple-system,Segoe UI,sans-serif;margin:0;padding:20px;color:#111;}
        .toolbar{margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;}
        .grid{display:grid;grid-template-columns:repeat(2,1fr);gap:16px;}
        .card{border:2px solid #111;border-radius:14px;padding:18px;text-align:center;break-inside:avoid;}
        .shop{font-size:14px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#444;}
        .mesa{font-size:28px;font-weight:800;margin:4px 0 10px;}
        img{width:190px;height:190px;display:block;margin:0 auto 10px;}
        .hint{font-size:13px;color:#333;}
        .pin{margin-top:6px;font-size:11.5px;font-weight:700;color:#7c2d12;}
        @media print{.toolbar{display:none!important;}}
      </style></head><body>
      <div class="toolbar">
        <strong>${esc(tenantName)} — ${links.length} carteles QR de mesas</strong>
        <button onclick="window.print()" style="padding:8px 16px;font-weight:700;border-radius:8px;border:none;background:#111;color:#fff;cursor:pointer;">Imprimir A4</button>
      </div>
      <div class="grid">${cards}</div>
    </body></html>`);
    win.document.close();
  }


  function renderTblSalonCalls() {
    const box = $('tblSalonCallsBox');
    if (!box) return;
    const calls = state.salonCalls || [];
    toggleHidden('tblSalonCallsBox', calls.length === 0);
    if (!calls.length) { box.innerHTML = ''; return; }
    box.innerHTML = calls.map((c) => {
      const isBill = c.type === 'bill';
      return `
        <div style="background:${isBill ? 'var(--amber-soft)' : 'var(--blue-soft)'};border:1px solid ${isBill ? 'rgba(245,158,11,0.45)' : 'rgba(59,130,246,0.45)'};border-radius:9px;padding:8px 11px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="font-size:12.5px;font-weight:700;">${isBill ? ICONS.receipt : ICONS.bell}<span>Mesa ${esc(c.mesa)} · ${esc(c.reason)}</span></span>
          <button type="button" class="btn-emerald btn-sm tbl-resolve-call" data-id="${esc(c.id)}">${ICONS.check}<span>Atendido</span></button>
        </div>
      `;
    }).join('');
    box.querySelectorAll('.tbl-resolve-call').forEach((b) => {
      b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          await apiMesa('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'resolve_salon_call', call_id: b.dataset.id }),
          });
          state.salonCalls = state.salonCalls.filter((x) => x.id !== b.dataset.id);
          renderTblSalonCalls();
          showToast('Llamado de salón atendido.', 'success');
        } catch (err) { showToast(err.message, 'error'); b.disabled = false; }
      });
    });
  }

  function renderTblCashBox() {
    const box = $('tblCashContent');
    const badge = $('tblCashBadge');
    if (!box) return;
    const reg = state.cashRegister || { is_open: false, current_shift: null, history: [] };
    const fmtArs = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('es-AR');

    if (badge) {
      badge.className = reg.is_open ? 'badge badge-emerald' : 'badge';
      badge.textContent = reg.is_open ? `Abierta · ${reg.current_shift?.name || 'Turno'}` : 'Caja cerrada';
    }

    const html = [];
    if (!reg.is_open) {
      html.push(`
        <form id="frmOpenShift" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;background:var(--surface);padding:9px;border-radius:8px;border:1px solid var(--border);">
          <input id="inpShiftName" type="text" value="Turno Noche" placeholder="Nombre del turno" required />
          <input id="inpShiftOpening" type="number" min="0" step="1000" value="0" placeholder="Fondo inicial efectivo ($)" required />
          <div style="grid-column:1/-1;display:flex;justify-content:flex-end;">
            <button type="submit" class="btn-emerald btn-sm">Abrir caja del turno</button>
          </div>
        </form>
      `);
    } else {
      const s = reg.current_shift;
      html.push(`
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;">
          <div style="background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:8px 10px;">
            <div style="font-size:11px;color:var(--muted);">Efectivo esperado en cajón</div>
            <div style="font-size:18px;font-weight:800;color:var(--emerald-ink);">${esc(fmtArs(s.expected_cash))}</div>
            <div style="font-size:11px;color:var(--muted);">Fondo ${esc(fmtArs(s.opening_cash))} + Efec ${esc(fmtArs(s.cash_sales))} - Retiros ${esc(fmtArs(s.cash_out))}</div>
          </div>
          <div style="background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:8px 10px;">
            <div style="font-size:11px;color:var(--muted);">Total turno (${s.orders_count || 0} comandas)</div>
            <div style="font-size:18px;font-weight:800;">${esc(fmtArs(s.total_sales))}</div>
            <div style="font-size:11px;color:var(--muted);">Transf ${esc(fmtArs(s.transfer_sales))} · MP ${esc(fmtArs(s.mp_sales))}</div>
          </div>
        </div>
        <form id="frmCashOut" style="display:flex;gap:6px;flex-wrap:wrap;">
          <input id="inpCashOutAmt" type="number" min="1" placeholder="Retiro/gasto $" style="width:120px;" required />
          <input id="inpCashOutReason" type="text" placeholder="Motivo (ej: hielo, proveedor)" style="flex:1;min-width:130px;" required />
          <button type="submit" class="btn-sm">+ Retiro</button>
        </form>
        <form id="frmCloseShift" style="display:flex;gap:6px;flex-wrap:wrap;border-top:1px solid var(--border);padding-top:8px;">
          <input id="inpShiftCounted" type="number" min="0" placeholder="Efectivo contado al cierre ($)" style="flex:1;min-width:150px;" required />
          <button type="submit" class="btn-primary btn-sm">Cerrar y arquear turno</button>
        </form>
      `);
    }

    const hist = Array.isArray(reg.history) ? reg.history.slice(0, 5) : [];
    if (hist.length) {
      html.push('<div style="font-size:11px;font-weight:700;color:var(--muted);margin-top:2px;">ÚLTIMOS CIERRES</div>');
      for (const h of hist) {
        const diff = Number(h.difference || 0);
        const diffTxt = diff === 0 ? 'Cuadra exacto' : (diff > 0 ? `+${fmtArs(diff)} sobrante` : `${fmtArs(diff)} faltante`);
        const diffClr = diff === 0 ? 'var(--emerald-ink)' : (diff > 0 ? 'var(--blue-ink)' : 'var(--rose-ink)');
        html.push(`
          <div style="font-size:11.5px;background:var(--surface);border:1px solid var(--border);border-radius:7px;padding:6px 9px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <span><b>${esc(h.name)}</b> · Total ${esc(fmtArs(h.total_sales))} (${h.orders_count || 0} ped.)</span>
            <b style="color:${diffClr};">${esc(diffTxt)}</b>
          </div>
        `);
      }
    }

    box.innerHTML = html.join('');

    const fOpen = $('frmOpenShift');
    if (fOpen) {
      fOpen.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await apiMesa('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'open_cash_shift',
              shift_name: $('inpShiftName')?.value?.trim() || 'Turno Noche',
              opening_cash: Number($('inpShiftOpening')?.value || 0),
              operator_name: state.operator,
            }),
          });
          showToast('Turno de caja abierto.', 'success');
          loadEmbeddedTables(true);
        } catch (err) { showToast(err.message, 'error'); }
      });
    }

    const fOut = $('frmCashOut');
    if (fOut) {
      fOut.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await apiMesa('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'add_cash_movement',
              amount: Number($('inpCashOutAmt')?.value || 0),
              reason: $('inpCashOutReason')?.value?.trim() || 'Gasto',
            }),
          });
          showToast('Retiro de caja registrado.', 'success');
          loadEmbeddedTables(true);
        } catch (err) { showToast(err.message, 'error'); }
      });
    }

    const fClose = $('frmCloseShift');
    if (fClose) {
      fClose.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!window.confirm('¿Confirmar cierre y arqueo de este turno de caja?')) return;
        try {
          const r = await apiMesa('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'close_cash_shift',
              counted_cash: Number($('inpShiftCounted')?.value || 0),
              operator_name: state.operator,
            }),
          });
          const diff = Number(r.closed_shift?.difference || 0);
          showToast(diff === 0 ? 'Turno cerrado: la caja cuadra exacta.' : `Turno cerrado con diferencia de ${fmtArs(diff)}.`, diff === 0 ? 'success' : 'info', 5500);
          loadEmbeddedTables(true);
        } catch (err) { showToast(err.message, 'error'); }
      });
    }
  }

  function renderTblLoyaltyBox() {
    const cList = $('tblCouponsList');
    const uList = $('tblCustomersList');
    if (!cList || !uList) return;
    const fmtArs = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('es-AR');
    const coupons = state.tenantCoupons || [];
    const activeCoupons = coupons.filter((c) => c.active !== false);

    if (!coupons.length) {
      cList.innerHTML = '<div style="font-size:12px;color:var(--muted);">Sin cupones creados aún (ej: MARTES15 para levantar días tranquilos).</div>';
    } else {
      const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
      cList.innerHTML = coupons.map((c) => {
        const benefit = c.discount_type === 'fixed' ? `${fmtArs(c.value)} off` : `${c.value}% off`;
        const daysTxt = Array.isArray(c.valid_days) && c.valid_days.length
          ? c.valid_days.map((d) => dayNames[d] || '').filter(Boolean).join(', ')
          : 'Todos los días';
        return `
          <div style="background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:7px 10px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;opacity:${c.active === false ? '0.6' : '1'};">
            <div style="font-size:12px;">
              <b>${esc(c.code)}</b> · ${esc(benefit)}
              <span style="color:var(--muted);"> · ${esc(daysTxt)} · Usos: ${c.used_count || 0}${c.max_uses ? `/${c.max_uses}` : ''}</span>
            </div>
            <div style="display:flex;gap:5px;">
              <button type="button" class="btn-sm cpn-toggle-btn" data-code="${esc(c.code)}">${c.active === false ? 'Activar' : 'Pausar'}</button>
              <button type="button" class="btn-ghost btn-sm cpn-del-btn" data-code="${esc(c.code)}" style="color:var(--rose-ink);">✕</button>
            </div>
          </div>
        `;
      }).join('');
      cList.querySelectorAll('.cpn-toggle-btn').forEach((b) => {
        b.addEventListener('click', async () => {
          try {
            await apiMesa('/api/arm/mesa', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'toggle_coupon', code: b.dataset.code }),
            });
            loadEmbeddedTables(true);
          } catch (err) { showToast(err.message, 'error'); }
        });
      });
      cList.querySelectorAll('.cpn-del-btn').forEach((b) => {
        b.addEventListener('click', async () => {
          if (!window.confirm(`¿Eliminar el cupón ${b.dataset.code}?`)) return;
          try {
            await apiMesa('/api/arm/mesa', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'delete_coupon', code: b.dataset.code }),
            });
            loadEmbeddedTables(true);
          } catch (err) { showToast(err.message, 'error'); }
        });
      });
    }

    const custs = state.frequentCustomers || [];
    if (!custs.length) {
      uList.innerHTML = '<div style="font-size:12px;color:var(--muted);">Todavía no hay historial de clientes con teléfono o nombre registrado.</div>';
    } else {
      uList.innerHTML = custs.slice(0, 15).map((u) => {
        const inactive = u.days_inactive >= 20;
        const defaultCode = activeCoupons[0]?.code || '';
        return `
          <div style="background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:7px 10px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div style="font-size:12px;">
              <b>${esc(u.name)}</b> · ${u.orders_count} ped. · ${esc(fmtArs(u.total_spent))}
              <span class="badge ${inactive ? 'badge-amber' : ''}" style="margin-left:4px;">hace ${u.days_inactive}d</span>
            </div>
            ${u.phone && defaultCode
              ? `<button type="button" class="btn-emerald btn-sm cust-send-cpn" data-phone="${esc(u.phone)}" data-name="${esc(u.name)}" data-code="${esc(defaultCode)}">Enviar ${esc(defaultCode)}</button>`
              : ''}
          </div>
        `;
      }).join('');
      uList.querySelectorAll('.cust-send-cpn').forEach((b) => {
        b.addEventListener('click', async () => {
          if (!window.confirm(`¿Enviar el cupón ${b.dataset.code} por WhatsApp a ${b.dataset.name}?`)) return;
          b.disabled = true;
          try {
            await apiMesa('/api/arm/mesa', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'send_coupon_wa',
                customer_phone: b.dataset.phone,
                customer_name: b.dataset.name,
                coupon_code: b.dataset.code,
              }),
            });
            showToast(`Cupón ${b.dataset.code} enviado a ${b.dataset.name}.`, 'success');
          } catch (err) { showToast(err.message, 'error'); }
          finally { b.disabled = false; }
        });
      });
    }
  }

  async function loadEmbeddedTables(silent = false) {
    const body = $('tblListBody');
    if (!body) return;
    if (!silent) {
      body.innerHTML = '<div style="padding:18px;text-align:center;color:var(--muted);font-size:13px;">Cargando mesas y alertas...</div>';
    }

    try {
      const data = await apiMesa('/api/arm/mesa');
      const g = data.guardrails || {};
      const st = data.stats || {};
      state.tableGuardrails = g;
      state.tableLinks = data.table_links || [];

      const badge = $('tblStatsBadge');
      if (badge) {
        if (st.flagged_count > 0) {
          badge.className = 'badge badge-rose';
          badge.innerHTML = `${ICONS.shield}<span>${st.flagged_count} alerta${st.flagged_count === 1 ? '' : 's'} · ${st.active_count || 0} act.</span>`;
        } else {
          badge.className = 'badge badge-emerald';
          badge.textContent = `${st.active_count || 0} activos · ${st.today_total || 0} hoy`;
        }
      }

      // Poblar selector de QRs y preview Mesa 1
      const sel = $('tblQrSelect');
      if (sel && state.tableLinks.length > 0) {
        const prev = sel.value || '1';
        sel.innerHTML = state.tableLinks.map((l) => `<option value="${esc(l.mesa)}">Mesa ${esc(l.mesa)}</option>`).join('');
        sel.value = state.tableLinks.some((l) => String(l.mesa) === String(prev)) ? prev : state.tableLinks[0].mesa;
        updateSelectedTableQr();
      }
      const p1 = $('lnkTblPreview1');
      if (p1 && state.tableLinks[0]) {
        p1.href = state.tableLinks[0].url;
        p1.classList.remove('hidden');
      }

      // Poblar form seguridad si está cerrado
      if ($('tblCfgForm') && $('tblCfgForm').classList.contains('hidden')) {
        if ($('tblCfgEnabled')) $('tblCfgEnabled').checked = g.enabled !== false;
        if ($('tblCfgCount')) $('tblCfgCount').value = String(g.table_count || 12);
        if ($('tblCfgMaxAmt')) $('tblCfgMaxAmt').value = String(g.max_order_amount || 120000);
        if ($('tblCfgMaxItems')) $('tblCfgMaxItems').value = String(g.max_total_items || 8);
        if ($('tblCfgMaxSame')) $('tblCfgMaxSame').value = String(g.max_same_item_qty || 4);
        if ($('tblCfgCooldown')) $('tblCfgCooldown').value = String(g.cooldown_minutes ?? 2);
        if ($('tblCfgPin')) $('tblCfgPin').value = g.daily_pin || '2026';
        if ($('tblCfgReqPin')) $('tblCfgReqPin').checked = Boolean(g.require_pin);
        if ($('tblCfgPrepay')) $('tblCfgPrepay').checked = Boolean(g.require_prepayment);
        if ($('tblCfgReqPayWa')) $('tblCfgReqPayWa').checked = Boolean(data.require_payment_before_kitchen);
        if ($('tblCfgAlertWa')) $('tblCfgAlertWa').value = g.alert_whatsapp || '';
        if ($('tblCfgPayUrl')) $('tblCfgPayUrl').value = g.payment_url || '';
        if ($('tblCfgAlias')) $('tblCfgAlias').value = g.payment_alias || '';
        if ($('tblCfgHolder')) $('tblCfgHolder').value = g.payment_holder || '';
        if ($('tblCfgPubWa')) $('tblCfgPubWa').value = g.public_wa_number || '';
      }

      const mp = data.mp_checkout || {};
      state.mpWebhookUrl = mp.webhook_url || '';
      if ($('tblMpWebhookUrl')) $('tblMpWebhookUrl').value = state.mpWebhookUrl;
      const mpBadge = $('tblMpStatusBadge');
      if (mpBadge) {
        if (mp.active) {
          mpBadge.className = 'badge badge-emerald';
          mpBadge.textContent = mp.is_sandbox ? `Activo Sandbox (${mp.access_token_masked})` : `Activo (${mp.access_token_masked})`;
        } else if (mp.has_access_token) {
          mpBadge.className = 'badge badge-amber';
          mpBadge.textContent = `Pausado (${mp.access_token_masked})`;
        } else {
          mpBadge.className = 'badge';
          mpBadge.textContent = 'Sin configurar';
        }
      }
      if ($('tblMpForm') && $('tblMpForm').classList.contains('hidden')) {
        if ($('tblMpEnabled')) $('tblMpEnabled').checked = Boolean(mp.enabled);
      }

      state.salonCalls = data.salon_calls || [];
      state.cashRegister = data.cash_register || { is_open: false, current_shift: null, history: [] };
      state.tenantCoupons = data.coupons || [];
      state.frequentCustomers = data.frequent_customers || [];
      renderTblSalonCalls();
      renderTblCashBox();
      renderTblLoyaltyBox();

      const flagged = data.flagged_orders || [];
      const curFlt = state.tableOrderFilter || 'all';
      const allNonFlagged = (data.orders || []).filter((o) => o.order_status !== 'fraud_review' && o.fraud_status !== 'flagged');
      const pendingPay = allNonFlagged.filter((o) => o.order_status === 'pending_payment');
      const orders = allNonFlagged.filter((o) => {
        if (curFlt === 'pending_payment') return o.order_status === 'pending_payment';
        if (curFlt === 'table') return o.fulfillment_type === 'table';
        if (curFlt === 'delivery') return o.fulfillment_type !== 'table';
        return true;
      });

      const html = [];

      if (flagged.length > 0) {
        html.push('<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--rose-ink);">Retenidos por Antifraude (NO entraron a cocina)</div>');
        for (const o of flagged) {
          const reasons = Array.isArray(o.fraud_reasons) ? o.fraud_reasons.join(' · ') : 'Superó umbral de seguridad';
          html.push(`
            <div style="background:var(--rose-soft);border:1px solid rgba(244,63,94,0.45);border-radius:11px;padding:11px 12px;display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <div style="font-size:14px;font-weight:700;color:var(--rose-ink);">Mesa ${esc(o.table_number || '?')} · Pedido #${esc(o.order_number || '')} · $${esc(Math.round(Number(o.total_amount || 0)).toLocaleString('es-AR'))}</div>
                <span class="badge badge-rose">RETENIDO</span>
              </div>
              <div style="font-size:12.5px;color:var(--text);">${esc(o.items_summary || '')}</div>
              <div style="font-size:11.5px;color:var(--amber-ink);"><b>Motivo:</b> ${esc(reasons)}</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn-emerald btn-sm tbl-btn-approve" data-id="${esc(o.id)}">${ICONS.check}<span>Aprobar → Cocina</span></button>
                <button type="button" class="btn-ghost btn-sm tbl-btn-reject" data-id="${esc(o.id)}" style="border:1px solid rgba(244,63,94,0.4);color:var(--rose-ink);">${ICONS.close}<span>Rechazar</span></button>
              </div>
            </div>
          `);
        }
      }

      if (pendingPay.length > 0 && curFlt === 'all') {
        html.push(`<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--amber-ink);">Por validar pago — Todavía NO entraron a cocina (${pendingPay.length})</div>`);
      }

      html.push(`<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--muted);margin-top:${flagged.length ? '4px' : '0'};">Comandas de hoy (${orders.length})</div>`);

      if (orders.length === 0) {
        html.push('<div style="padding:18px;text-align:center;color:var(--muted);font-size:13px;border:1px dashed var(--border);border-radius:10px;">Sin comandas en esta vista todavía hoy.</div>');
      } else {
        const statusLabels = {
          pending_payment: 'Por validar pago',
          kitchen: 'En cocina',
          ready: 'Listo',
          delivered: 'Entregado',
          cancelled: 'Descartado',
        };
        for (const o of orders.slice(0, 40)) {
          const isPendingPay = o.order_status === 'pending_payment';
          const isCancelled = o.order_status === 'cancelled';
          const badgeCls = isPendingPay
            ? 'badge-amber'
            : (o.order_status === 'kitchen' ? 'badge-blue' : (o.order_status === 'ready' || o.order_status === 'delivered' ? 'badge-emerald' : 'badge-rose'));
          const originLabel = o.fulfillment_type === 'table'
            ? `Mesa ${o.table_number || '?'}`
            : (o.fulfillment_type === 'pickup' ? 'Retiro' : 'Delivery');
          const payLabel = o.payment_method ? ` · ${o.payment_method}` : '';
          html.push(`
            <div style="background:var(--surface-elevated);border:1px solid ${isPendingPay ? 'rgba(245,158,11,0.45)' : 'var(--border)'};border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;opacity:${isCancelled ? '0.62' : '1'};">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
                <div style="flex:1;min-width:180px;">
                  <div style="font-size:13.5px;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <span>#${esc(o.order_number || '')} · ${esc(originLabel)}</span>
                    <span class="badge ${badgeCls}">${esc(statusLabels[o.order_status] || o.order_status)}</span>
                    ${o.payment_status === 'proof_sent' ? '<span class="badge badge-emerald">Comprobante enviado</span>' : ''}
                    ${o.fraud_status === 'approved' ? '<span class="badge badge-blue">Validado</span>' : ''}
                  </div>
                  <div style="font-size:12px;color:var(--text-soft);margin-top:3px;">
                    ${esc(o.items_summary || '')} · <b>$${esc(Math.round(Number(o.total_amount || 0)).toLocaleString('es-AR'))}</b>${esc(payLabel)}
                  </div>
                  ${o.delivery_address ? `<div style="font-size:11.5px;color:var(--muted);margin-top:2px;">${esc(o.delivery_address)}${o.customer_phone ? ` · ${esc(o.customer_phone)}` : ''}</div>` : ''}
                </div>
                <select class="btn-sm tbl-st-sel" data-id="${esc(o.id)}" style="padding:5px 7px;font-size:11.5px;">
                  <option value="pending_payment" ${o.order_status === 'pending_payment' ? 'selected' : ''}>Por validar pago</option>
                  <option value="kitchen" ${o.order_status === 'kitchen' ? 'selected' : ''}>En cocina</option>
                  <option value="ready" ${o.order_status === 'ready' ? 'selected' : ''}>Listo</option>
                  <option value="delivered" ${o.order_status === 'delivered' ? 'selected' : ''}>Entregado</option>
                  <option value="cancelled" ${o.order_status === 'cancelled' ? 'selected' : ''}>Descartado</option>
                </select>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
                ${isPendingPay ? `<button type="button" class="btn-emerald btn-sm tbl-btn-valpay" data-id="${esc(o.id)}">${ICONS.check}<span>Confirmar pago → Cocina</span></button>` : ''}
                ${!isCancelled ? `<button type="button" class="btn-ghost btn-sm tbl-btn-discard" data-id="${esc(o.id)}" style="border:1px solid rgba(245,158,11,0.4);color:var(--amber-ink);">${ICONS.close}<span>Descartar</span></button>` : ''}
                <button type="button" class="btn-ghost btn-sm tbl-btn-delete" data-id="${esc(o.id)}" style="border:1px solid rgba(244,63,94,0.35);color:var(--rose-ink);">Eliminar</button>
              </div>
            </div>
          `);
        }
      }

      body.innerHTML = html.join('');

      body.querySelectorAll('.tbl-btn-approve').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            await apiMesa('/api/arm/mesa', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'approve_fraud_order', id: btn.dataset.id, operator_name: state.operator }),
            });
            showToast('Pedido aprobado y enviado a cocina.', 'success');
            loadEmbeddedTables(true);
          } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      });

      body.querySelectorAll('.tbl-btn-reject').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            await apiMesa('/api/arm/mesa', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'reject_fraud_order', id: btn.dataset.id, operator_name: state.operator }),
            });
            showToast('Pedido sospechoso rechazado y cancelado.', 'info');
            loadEmbeddedTables(true);
          } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      });

      body.querySelectorAll('.tbl-btn-valpay').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            await apiMesa('/api/arm/mesa', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'validate_payment_to_kitchen', id: btn.dataset.id }),
            });
            showToast('Pago confirmado: comanda enviada a cocina.', 'success');
            loadEmbeddedTables(true);
          } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      });

      body.querySelectorAll('.tbl-btn-discard').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!window.confirm('¿Descartar/cancelar esta comanda para que no se prepare?')) return;
          btn.disabled = true;
          try {
            await apiMesa('/api/arm/mesa', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'discard_order', id: btn.dataset.id }),
            });
            showToast('Comanda descartada.', 'info');
            loadEmbeddedTables(true);
          } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      });

      body.querySelectorAll('.tbl-btn-delete').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!window.confirm('¿Eliminar definitivamente esta comanda de la base?')) return;
          btn.disabled = true;
          try {
            await apiMesa('/api/arm/mesa', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'delete_order', id: btn.dataset.id }),
            });
            showToast('Comanda eliminada.', 'info');
            loadEmbeddedTables(true);
          } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      });

      body.querySelectorAll('.tbl-st-sel').forEach((sel) => {
        sel.addEventListener('change', async () => {
          try {
            await apiMesa('/api/arm/mesa', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'update_table_order_status', id: sel.dataset.id, status: sel.value }),
            });
            showToast('Estado de mesa actualizado.', 'success');
            loadEmbeddedTables(true);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      body.innerHTML = `<div style="padding:16px;color:#fda4af;font-size:12.5px;">${esc(err.message)}</div>`;
    }
  }

  function openTablesModal() {
    toggleHidden('moreMenu', true);
    toggleHidden('tablesModalBackdrop', false);
    loadEmbeddedTables(false);
    if (tablesRefreshTimer) clearInterval(tablesRefreshTimer);
    tablesRefreshTimer = setInterval(() => {
      if (!document.hidden && $('tablesModalBackdrop') && !$('tablesModalBackdrop').classList.contains('hidden')) {
        loadEmbeddedTables(true);
      }
    }, 9000);
  }

  function closeTablesModal() {
    toggleHidden('tablesModalBackdrop', true);
    if (tablesRefreshTimer) {
      clearInterval(tablesRefreshTimer);
      tablesRefreshTimer = null;
    }
  }


  // =========================================================================
  // MÓDULO RESULTADOS OPERATIVOS Y REPORTE PDF EMBEBIDO EN /arm-inbox (v44)
  // =========================================================================
  async function apiResults(path, options = {}) {
    const headers = {
      'x-arm-key': state.key,
      ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(path, { ...options, headers });
    const raw = await res.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch {}
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function renderResultsBody(report) {
    const body = $('resBody');
    if (!body || !report) return;
    const showMoney = Boolean($('chkResShowMoney')?.checked);
    const html = [];

    // 0. Donut SVG % Automatizado por IA (indicador ejecutivo de autonomía)
    const activeTotal = (state.conversations || []).length;
    const aiManaged = (state.conversations || []).filter((c) => c.status === 'ai_active' && !c.open_handoff).length;
    const reportAiCard = (report.summary_cards || []).find((c) => /auto|ia|resuelt/i.test(String(c.label || '')));
    const parsedReportPct = reportAiCard ? Number(String(reportAiCard.value || '').replace(/[^\d]/g, '')) : NaN;
    const aiAutoPct = Number.isFinite(parsedReportPct) && parsedReportPct > 0 && parsedReportPct <= 100
      ? parsedReportPct
      : (activeTotal > 0 ? Math.round((aiManaged / activeTotal) * 100) : 100);
    const dR = 28, dC = 2 * Math.PI * dR, dOff = dC * (1 - aiAutoPct / 100);
    html.push(`
      <div class="studio-card" style="display:flex;align-items:center;gap:14px;padding:12px 14px;">
        <div style="position:relative;width:68px;height:68px;flex-shrink:0;display:grid;place-items:center;">
          <svg width="68" height="68" viewBox="0 0 68 68" style="transform:rotate(-90deg);" aria-hidden="true">
            <circle cx="34" cy="34" r="${dR}" fill="none" stroke="var(--border-strong)" stroke-width="6.5" />
            <circle cx="34" cy="34" r="${dR}" fill="none" stroke="var(--v-accent)" stroke-width="6.5" stroke-linecap="round" stroke-dasharray="${dC.toFixed(1)}" stroke-dashoffset="${dOff.toFixed(1)}" />
          </svg>
          <span style="position:absolute;font-size:15px;font-weight:800;color:var(--strong);">${aiAutoPct}%</span>
        </div>
        <div style="flex:1;min-width:0;">
          <div style="font-size:13px;font-weight:700;color:var(--strong);">Autonomía del agente IA</div>
          <div style="font-size:12px;color:var(--muted);margin-top:2px;line-height:1.4;">Porcentaje de conversaciones gestionadas sin intervención manual directa (${aiManaged} de ${activeTotal} chats actuales).</div>
        </div>
      </div>
    `);

    // 1. Resumen general (2x2)
    const cards = report.summary_cards || [];
    if (cards.length) {
      html.push('<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--muted);">Resumen operativo</div>');
      html.push('<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;">');
      for (const c of cards) {
        html.push(`
          <div class="studio-card">
            <div class="studio-kpi-head">
              <span style="font-size:11px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:0.04em;">${esc(c.label)}</span>
              <span class="studio-kpi-icon">${ICONS.trend}</span>
            </div>
            <div style="font-size:22px;font-weight:800;color:var(--strong);letter-spacing:-0.02em;line-height:1.2;margin:4px 0 2px;">${esc(c.value)}</div>
            <div style="font-size:11.5px;color:var(--muted);">${esc(c.detail)}</div>
          </div>
        `);
      }
      html.push('</div>');
    }

    // 2. Comparativo Antes vs. Después
    const ba = report.before_after || [];
    if (ba.length) {
      html.push('<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--muted);margin-top:2px;">Antes vs. Después (Línea base)</div>');
      html.push('<div style="background:var(--surface-elevated);border:1px solid var(--border);border-radius:10px;overflow:hidden;">');
      for (let i = 0; i < ba.length; i++) {
        const r = ba[i];
        html.push(`
          <div style="padding:9px 11px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;${i > 0 ? 'border-top:1px solid var(--border);' : ''}">
            <span style="font-size:12.5px;font-weight:600;">${esc(r.label)}</span>
            <span style="font-size:12px;">
              <span style="color:var(--muted);">${esc(r.before)}</span>
              <span style="margin:0 5px;color:var(--muted);">→</span>
              <b style="color:var(--emerald-ink);">${esc(r.after)}</b>
            </span>
          </div>
        `);
      }
      html.push('</div>');
    }

    // 3. Métricas del rubro
    const vm = report.vertical_metrics || [];
    if (vm.length) {
      html.push(`<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--muted);margin-top:2px;">Indicadores · ${esc(report.vertical_label)}</div>`);
      html.push('<div style="display:flex;flex-direction:column;gap:7px;">');
      for (const m of vm) {
        html.push(`
          <div style="background:var(--surface-elevated);border:1px solid var(--border);border-radius:10px;padding:9px 11px;display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
            <div style="min-width:0;flex:1;">
              <div style="font-size:13px;font-weight:600;">${esc(m.label)}</div>
              ${m.detail ? `<div style="font-size:11.5px;color:var(--muted);margin-top:2px;">${esc(m.detail)}</div>` : ''}
            </div>
            <div style="font-size:14.5px;font-weight:800;color:var(--text);white-space:nowrap;">${esc(m.value)}</div>
          </div>
        `);
      }
      html.push('</div>');
    }

    // 4. Reputación y satisfacción
    const rm = report.reputation_metrics || [];
    if (rm.length) {
      html.push('<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--muted);margin-top:2px;">Satisfacción y reputación</div>');
      html.push('<div style="background:var(--surface-elevated);border:1px solid var(--border);border-radius:10px;overflow:hidden;">');
      for (let i = 0; i < rm.length; i++) {
        const m = rm[i];
        html.push(`
          <div style="padding:8px 11px;display:flex;justify-content:space-between;align-items:center;gap:8px;${i > 0 ? 'border-top:1px solid var(--border);' : ''}">
            <span style="font-size:12.5px;color:var(--text-soft);">${esc(m.label)}</span>
            <b style="font-size:12.5px;white-space:nowrap;">${esc(m.value)}</b>
          </div>
        `);
      }
      html.push('</div>');
    }

    // 5. Estimación en pesos (SOLO opt-in)
    if (showMoney && report.money_estimate?.items?.length) {
      html.push('<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--emerald-ink);margin-top:2px;">Estimación orientativa en pesos</div>');
      html.push('<div style="background:var(--emerald-soft);border:1px solid rgba(16,185,129,0.35);border-radius:10px;overflow:hidden;">');
      for (let i = 0; i < report.money_estimate.items.length; i++) {
        const m = report.money_estimate.items[i];
        html.push(`
          <div style="padding:9px 11px;display:flex;justify-content:space-between;align-items:center;gap:8px;${i > 0 ? 'border-top:1px solid rgba(16,185,129,0.22);' : ''}">
            <span style="font-size:12.5px;font-weight:600;">${esc(m.label)}</span>
            <b style="font-size:14px;color:var(--emerald-ink);white-space:nowrap;">${esc(m.value)}</b>
          </div>
        `);
      }
      html.push('</div>');
    }

    // 4a. Desglose por Canal (WhatsApp · Instagram · Messenger + Comentarios/Historias)
    const chb = report.channel_breakdown;
    if (chb && chb.total > 0) {
      html.push('<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--muted);margin-top:2px;">Consultas por canal</div>');
      const rows = [
        { code: 'WA', cls: 'ch-wa', label: 'WhatsApp', count: chb.whatsapp?.count || 0, pct: chb.whatsapp?.pct || 0, color: 'var(--emerald)' },
        { code: 'IG', cls: 'ch-ig', label: 'Instagram DM', count: chb.instagram?.count || 0, pct: chb.instagram?.pct || 0, color: '#ec4899' },
        { code: 'FB', cls: 'ch-fb', label: 'Messenger', count: chb.messenger?.count || 0, pct: chb.messenger?.pct || 0, color: 'var(--blue)' },
      ];
      const orgTags = [];
      if (chb.from_comments > 0) orgTags.push(`<span class="badge badge-blue">${chb.from_comments} desde comentarios</span>`);
      if (chb.from_stories > 0) orgTags.push(`<span class="badge badge-amber">${chb.from_stories} desde historias IG</span>`);
      html.push(`
        <div style="background:var(--surface-elevated);border:1px solid var(--border);border-radius:10px;padding:10px 11px;display:flex;flex-direction:column;gap:8px;">
          ${rows.map((r) => `
            <div style="display:flex;flex-direction:column;gap:4px;">
              <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;">
                <span style="display:flex;align-items:center;gap:6px;"><span class="ch-pill ${r.cls}">${r.code}</span><b>${r.label}</b></span>
                <span><b>${r.count}</b> <span style="color:var(--muted);">(${r.pct}%)</span></span>
              </div>
              <div style="height:5px;border-radius:999px;background:var(--surface);overflow:hidden;">
                <div style="height:100%;width:${Math.max(r.count > 0 ? 4 : 0, r.pct)}%;background:${r.color};border-radius:999px;"></div>
              </div>
            </div>
          `).join('')}
          ${orgTags.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;padding-top:4px;border-top:1px solid var(--border);">${orgTags.join('')}</div>` : ''}
        </div>
      `);
    }

    // 4b. Patrón de Demanda (Días y Franjas Pico + Top platos)
    const pk = report.peak_map;
    if (pk && pk.total_events > 0) {
      html.push('<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--muted);margin-top:2px;">Días y horas pico</div>');
      const barsHtml = (pk.days || []).map((d) => `
        <div style="display:flex;flex-direction:column;align-items:center;gap:4px;flex:1;">
          <div style="font-size:10.5px;font-weight:700;color:var(--text-soft);">${d.count}</div>
          <div style="width:100%;max-width:26px;height:44px;background:var(--surface);border-radius:6px;display:flex;align-items:flex-end;overflow:hidden;border:1px solid var(--border);">
            <div style="width:100%;height:${Math.max(8, d.pct)}%;background:${d.day === pk.busiest_day ? 'var(--emerald)' : 'rgba(59,130,246,0.65)'};border-radius:4px 4px 0 0;"></div>
          </div>
          <div style="font-size:10.5px;color:var(--muted);">${esc(d.day)}</div>
        </div>
      `).join('');
      const topHtml = Array.isArray(report.top_items) && report.top_items.length
        ? `<div style="font-size:11.5px;color:var(--text-soft);border-top:1px solid var(--border);padding-top:6px;"><b>Más pedidos:</b> ${report.top_items.map((t) => `${esc(t.name)} (${t.qty})`).join(' · ')}</div>`
        : '';
      const sparkSvg = buildDemandSparklineSvg(pk.days || []);
      html.push(`
        <div class="studio-card" style="display:flex;flex-direction:column;gap:9px;">
          <div style="font-size:12px;color:var(--text-soft);">Fuerte: <b>${esc(pk.busiest_day)}</b> · Tranquilo: <b>${esc(pk.slowest_day)}</b> · Pico: <b>${esc(pk.peak_slot)}</b></div>
          ${sparkSvg}
          <div style="display:flex;gap:6px;align-items:flex-end;">${barsHtml}</div>
          ${topHtml}
        </div>
      `);
    }

    // 4c. Asesor Comercial IA (adaptado al rubro · día a día + incluido en el PDF)
    const adv = report.ai_advisor;
    if (adv && Array.isArray(adv.recommendations) && adv.recommendations.length > 0) {
      html.push('<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#c084fc;margin-top:2px;">Asesor Comercial IA</div>');
      html.push(`
        <div style="background:var(--surface-elevated);border:1px solid rgba(168,85,247,0.38);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:7px;">
          ${adv.headline ? `<div style="font-size:12.5px;font-weight:700;color:var(--text);">${esc(adv.headline)}</div>` : ''}
          ${adv.recommendations.map((r, i) => `
            <div style="background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:8px 10px;">
              <div style="font-size:12.5px;font-weight:700;color:#d8b4fe;">${i + 1}. ${esc(r.title)}</div>
              <div style="font-size:12px;color:var(--text-soft);margin-top:2px;line-height:1.4;">${esc(r.action)}</div>
            </div>
          `).join('')}
        </div>
      `);
    }

    body.innerHTML = html.join('');
  }

  function updateResAdminGateUi(enabled) {
    state.resultsEnabled = Boolean(enabled);
    const isAdmin = state.accessRole === 'admin';
    toggleHidden('resAdminGateBox', !isAdmin);
    if (!isAdmin) return;
    const btn = $('btnResToggleOwnerVis');
    const hint = $('resAdminGateHint');
    if (btn) {
      btn.textContent = enabled ? 'Ocultar al dueño' : 'Habilitar al dueño';
      btn.className = enabled ? 'btn-ghost btn-sm' : 'btn-emerald btn-sm';
      if (enabled) btn.style.border = '1px solid var(--border-strong)';
      else btn.style.border = '';
    }
    if (hint) {
      hint.textContent = enabled
        ? 'Habilitado: el dueño ya puede ver "Resultados" y descargar su PDF desde su propio panel.'
        : 'Oculto para el comercio. Habilitalo cuando quieras que el dueño consulte sus resultados en su panel.';
    }
  }

  async function loadEmbeddedResults(silent = false) {
    const body = $('resBody');
    if (!body) return;
    const days = Number(state.resultsDays || 90);
    if (!silent) {
      body.innerHTML = '<div style="padding:22px;text-align:center;color:var(--muted);font-size:13px;">Calculando métricas del período...</div>';
    }
    try {
      const data = await apiResults(`/api/arm/results?days=${days}`);
      const report = data.report;
      state.lastResultsReport = report;

      setText('resVerticalBadge', report.vertical_label || 'Operación');
      setText('resPeriodLabel', report.period?.label || `Últimos ${days} días`);
      updateResAdminGateUi(report.enabled_for_owner);

      const b = report.baseline || {};
      if ($('resBaselineForm') && $('resBaselineForm').classList.contains('hidden')) {
        if ($('resBaseRatingInit')) $('resBaseRatingInit').value = b.initial_google_rating ?? '';
        if ($('resBaseRevInit')) $('resBaseRevInit').value = b.initial_google_reviews ?? '';
        if ($('resBaseRatingCur')) $('resBaseRatingCur').value = b.current_google_rating ?? '';
        if ($('resBaseRevCur')) $('resBaseRevCur').value = b.current_google_reviews ?? '';
        if ($('resBaseRespMin')) $('resBaseRespMin').value = b.before_response_min ?? '';
        if ($('resBaseWaitMin')) $('resBaseWaitMin').value = b.before_wait_min ?? '';
        if ($('resBaseNoShow')) $('resBaseNoShow').value = b.before_noshow_pct ?? '';
        if ($('resBaseTicket')) $('resBaseTicket').value = b.avg_ticket_ars ?? '';
      }

      renderResultsBody(report);
    } catch (err) {
      body.innerHTML = `<div style="padding:16px;color:#fda4af;font-size:12.5px;">${esc(err.message)}</div>`;
    }
  }

  function openResultsModal() {
    toggleHidden('moreMenu', true);
    toggleHidden('resultsModalBackdrop', false);
    if (!state.resultsDays) state.resultsDays = 90;
    loadEmbeddedResults(false);
  }

  function closeResultsModal() {
    toggleHidden('resultsModalBackdrop', true);
  }


  // =========================================================================
  // MÓDULO ESTUDIO JURÍDICO — EXPEDIENTES, CÉDULAS PDF Y PLAZOS (v50)
  // =========================================================================
  async function apiLegal(path, options = {}) {
    const headers = {
      'x-arm-key': state.key,
      ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(path, { ...options, headers });
    const raw = await res.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch {}
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
      reader.readAsDataURL(file);
    });
  }

  function renderLegalBody() {
    const body = $('legListBody');
    if (!body) return;
    const tab = state.legalTab || 'deadlines';
    const cases = state.legalCases || [];
    const deadlines = state.legalDeadlines || [];
    const caseById = new Map(cases.map((c) => [c.id, c]));
    const html = [];

    if (tab === 'deadlines') {
      const pendingVal = deadlines.filter((d) => d.status === 'pending_validation');
      const active = deadlines.filter((d) => d.status === 'active');
      const done = deadlines.filter((d) => d.status === 'completed').slice(0, 12);

      if (pendingVal.length === 0 && active.length === 0 && done.length === 0) {
        body.innerHTML = '<div style="padding:20px;text-align:center;color:var(--muted);font-size:13px;border:1px dashed var(--border);border-radius:10px;">Sin vencimientos ni cédulas cargadas todavía. Tocá <b>+ Leer cédula / PDF</b> arriba para analizar un proveído o carta documento.</div>';
        return;
      }

      const renderDlCard = (d) => {
        const linkedCase = d.case_id ? caseById.get(d.case_id) : null;
        const isPend = d.status === 'pending_validation';
        const isDone = d.status === 'completed';
        const sb = d.summary_4_blocks && typeof d.summary_4_blocks === 'object' ? d.summary_4_blocks : {};
        const bdown = Array.isArray(d.computation_breakdown) ? d.computation_breakdown : [];
        const badgeCls = isDone ? 'badge-emerald' : (isPend ? 'badge-amber' : 'badge-blue');
        const badgeTxt = isDone ? 'Presentado' : (isPend ? 'Falta validar letrado' : 'Validado');
        return `
          <div style="background:var(--surface-elevated);border:1px solid ${isPend ? 'rgba(245,158,11,0.45)' : 'var(--border)'};border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:7px;opacity:${isDone ? '0.68' : '1'};">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
              <div style="flex:1;min-width:180px;">
                <div style="font-size:13.5px;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <span>${esc(d.title)}</span>
                  <span class="badge ${badgeCls}">${esc(badgeTxt)}</span>
                  ${d.is_urgent ? '<span class="badge badge-rose">Urgente</span>' : ''}
                </div>
                <div style="font-size:12px;color:var(--text-soft);margin-top:3px;">
                  Vence: <b>${esc(d.due_date)}</b> · ${esc(d.jurisdiction)}${d.assigned_lawyer ? ` · ${esc(d.assigned_lawyer)}` : ''}
                </div>
                ${linkedCase ? `<div style="font-size:11.5px;color:var(--muted);margin-top:2px;">Expte. ${esc(linkedCase.case_number || 's/n')} — ${esc(linkedCase.caratula)}</div>` : ''}
                ${d.grace_deadline_label ? `<div style="font-size:11.5px;color:var(--amber-ink);margin-top:3px;">Gracia: ${esc(d.grace_deadline_label)}</div>` : ''}
              </div>
            </div>
            ${sb.que_resolvio || sb.accion_exigida ? `
              <div style="font-size:11.5px;background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:7px 9px;display:flex;flex-direction:column;gap:3px;line-height:1.4;">
                ${sb.que_resolvio ? `<div><b>Resolvió:</b> ${esc(sb.que_resolvio)}</div>` : ''}
                ${sb.accion_exigida ? `<div><b>Acción:</b> ${esc(sb.accion_exigida)}</div>` : ''}
                ${sb.documentacion_requerida ? `<div><b>Documental:</b> ${esc(sb.documentacion_requerida)}</div>` : ''}
                ${sb.apercibimiento ? `<div><b>Apercibimiento:</b> ${esc(sb.apercibimiento)}</div>` : ''}
              </div>
            ` : ''}
            ${bdown.length ? `<div style="font-size:11px;color:var(--muted);line-height:1.35;">${bdown.map((l) => esc(l)).join('<br/>')}</div>` : ''}
            <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
              ${isPend ? `<button type="button" class="btn-emerald btn-sm leg-dl-val" data-id="${esc(d.id)}">${ICONS.check}<span>Validar cómputo</span></button>` : ''}
              ${!isDone ? `<button type="button" class="btn-primary btn-sm leg-dl-done" data-id="${esc(d.id)}">${ICONS.check}<span>Escrito presentado</span></button>` : ''}
              <button type="button" class="btn-ghost btn-sm leg-dl-del" data-id="${esc(d.id)}" style="border:1px solid rgba(244,63,94,0.35);color:var(--rose-ink);">Eliminar</button>
            </div>
          </div>
        `;
      };

      if (pendingVal.length) {
        html.push(`<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--amber-ink);">Pendientes de validación del letrado (${pendingVal.length})</div>`);
        pendingVal.forEach((d) => html.push(renderDlCard(d)));
      }
      if (active.length) {
        html.push(`<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--muted);margin-top:4px;">Vencimientos activos (${active.length})</div>`);
        active.forEach((d) => html.push(renderDlCard(d)));
      }
      if (done.length) {
        html.push(`<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--muted);margin-top:4px;">Cumplidos recientes (${done.length})</div>`);
        done.forEach((d) => html.push(renderDlCard(d)));
      }
    } else {
      if (cases.length === 0) {
        body.innerHTML = '<div style="padding:20px;text-align:center;color:var(--muted);font-size:13px;border:1px dashed var(--border);border-radius:10px;">Sin expedientes cargados todavía. Tocá <b>+ Nuevo expediente</b> arriba para abrir una carpeta de Salud o Laboral.</div>';
        return;
      }
      for (const c of cases) {
        const list = Array.isArray(c.checklist) ? c.checklist : [];
        const okCount = list.filter((x) => x.done).length;
        const checklistHtml = list.map((it, idx) => `
          <label style="display:flex;align-items:flex-start;gap:7px;font-size:12px;color:${it.done ? 'var(--muted)' : 'var(--text)'};text-decoration:${it.done ? 'line-through' : 'none'};cursor:pointer;">
            <input type="checkbox" class="leg-chk-doc" data-case="${esc(c.id)}" data-idx="${idx}" ${it.done ? 'checked' : ''} style="margin-top:2px;" />
            <span>${esc(it.label)}</span>
          </label>
        `).join('');

        html.push(`
          <div style="background:var(--surface-elevated);border:1px solid var(--border);border-radius:10px;padding:11px 12px;display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
              <div style="flex:1;min-width:190px;">
                <div style="font-size:13.5px;font-weight:700;">${esc(c.caratula)}</div>
                <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">
                  Expte. ${esc(c.case_number || 'Pre-judicial')} · ${esc(String(c.fuero || '').toUpperCase())} · ${esc(c.jurisdiction)}${c.court_name ? ` · ${esc(c.court_name)}` : ''}
                </div>
                <div style="font-size:12px;color:var(--text-soft);margin-top:2px;">
                  Cliente: <b>${esc(c.client_name)}</b>${c.counterparty ? ` · Contraparte: ${esc(c.counterparty)}` : ''}
                </div>
              </div>
              <select class="btn-sm leg-case-st" data-id="${esc(c.id)}" style="padding:5px 7px;font-size:11.5px;">
                <option value="admision" ${c.status === 'admision' ? 'selected' : ''}>Admisión</option>
                <option value="intercambio_previo" ${c.status === 'intercambio_previo' ? 'selected' : ''}>Intercambio previo</option>
                <option value="en_tramite" ${c.status === 'en_tramite' ? 'selected' : ''}>En trámite</option>
                <option value="cautelar_vigente" ${c.status === 'cautelar_vigente' ? 'selected' : ''}>Cautelar vigente</option>
                <option value="sentencia" ${c.status === 'sentencia' ? 'selected' : ''}>Sentencia</option>
                <option value="cerrado" ${c.status === 'cerrado' ? 'selected' : ''}>Cerrado</option>
              </select>
            </div>
            <div style="background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:5px;">
              <div style="font-size:11px;font-weight:700;color:var(--muted);">CHECKLIST DOCUMENTAL (${okCount}/${list.length})</div>
              ${checklistHtml}
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
              ${c.client_phone && okCount < list.length ? `<button type="button" class="btn-emerald btn-sm leg-case-remind" data-id="${esc(c.id)}">Pedir faltantes por WA</button>` : ''}
              <button type="button" class="btn-sm leg-case-dossier" data-id="${esc(c.id)}">Copiar ficha completa</button>
              <button type="button" class="btn-ghost btn-sm leg-case-del" data-id="${esc(c.id)}" style="border:1px solid rgba(244,63,94,0.35);color:var(--rose-ink);">Eliminar</button>
            </div>
          </div>
        `);
      }
    }

    body.innerHTML = html.join('');

    body.querySelectorAll('.leg-dl-val').forEach((b) => {
      b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'validate_deadline', id: b.dataset.id, operator_name: state.operator }),
          });
          showToast('Cómputo validado y confirmado.', 'success');
          loadEmbeddedLegal(true);
        } catch (err) { showToast(err.message, 'error'); b.disabled = false; }
      });
    });

    body.querySelectorAll('.leg-dl-done').forEach((b) => {
      b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'complete_deadline', id: b.dataset.id }),
          });
          showToast('Marcado como Escrito presentado.', 'success');
          loadEmbeddedLegal(true);
        } catch (err) { showToast(err.message, 'error'); b.disabled = false; }
      });
    });

    body.querySelectorAll('.leg-dl-del').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!window.confirm('¿Eliminar este vencimiento?')) return;
        try {
          await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete_deadline', id: b.dataset.id }),
          });
          showToast('Vencimiento eliminado.', 'info');
          loadEmbeddedLegal(true);
        } catch (err) { showToast(err.message, 'error'); }
      });
    });

    body.querySelectorAll('.leg-chk-doc').forEach((chk) => {
      chk.addEventListener('change', async () => {
        const c = (state.legalCases || []).find((x) => x.id === chk.dataset.case);
        if (!c || !Array.isArray(c.checklist)) return;
        const idx = Number(chk.dataset.idx);
        const nextList = c.checklist.map((item, i) => i === idx ? { ...item, done: Boolean(chk.checked) } : item);
        c.checklist = nextList;
        try {
          await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'update_case', id: c.id, checklist: nextList }),
          });
          renderLegalBody();
        } catch (err) { showToast(err.message, 'error'); }
      });
    });

    body.querySelectorAll('.leg-case-st').forEach((sel) => {
      sel.addEventListener('change', async () => {
        try {
          await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'update_case', id: sel.dataset.id, status: sel.value }),
          });
          showToast('Estado procesal actualizado.', 'success');
        } catch (err) { showToast(err.message, 'error'); }
      });
    });

    body.querySelectorAll('.leg-case-remind').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!window.confirm('¿Enviar recordatorio por WhatsApp al cliente con los documentos pendientes?')) return;
        b.disabled = true;
        try {
          const r = await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'send_client_doc_reminder', case_id: b.dataset.id }),
          });
          showToast(`Recordatorio enviado (${r.pending_count} ítems pendientes).`, 'success');
        } catch (err) { showToast(err.message, 'error'); }
        finally { b.disabled = false; }
      });
    });

    body.querySelectorAll('.leg-case-dossier').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          const r = await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'compile_case_dossier', case_id: b.dataset.id }),
          });
          await navigator.clipboard.writeText(r.dossier || '');
          showToast('Ficha completa del expediente copiada al portapapeles.', 'success');
        } catch (err) { showToast(err.message, 'error'); }
      });
    });

    body.querySelectorAll('.leg-case-del').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!window.confirm('¿Eliminar este expediente y sus vencimientos asociados?')) return;
        try {
          await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete_case', id: b.dataset.id }),
          });
          showToast('Expediente eliminado.', 'info');
          loadEmbeddedLegal(true);
        } catch (err) { showToast(err.message, 'error'); }
      });
    });
  }

  async function loadEmbeddedLegal(silent = false) {
    const body = $('legListBody');
    if (!body) return;
    if (!silent) {
      body.innerHTML = '<div style="padding:18px;text-align:center;color:var(--muted);font-size:13px;">Cargando expedientes y plazos...</div>';
    }
    try {
      const data = await apiLegal('/api/arm/legal');
      state.legalCases = data.cases || [];
      state.legalDeadlines = data.deadlines || [];
      state.legalConfig = data.config || {};
      const st = data.stats || {};

      const badge = $('legStatsBadge');
      if (badge) {
        if (st.urgent_72h > 0) {
          badge.className = 'badge badge-rose';
          badge.textContent = `${st.urgent_72h} vence ≤72h · ${st.cases_active || 0} exp.`;
        } else if (st.pending_validation > 0) {
          badge.className = 'badge badge-amber';
          badge.textContent = `${st.pending_validation} por validar · ${st.cases_active || 0} exp.`;
        } else {
          badge.className = 'badge badge-emerald';
          badge.textContent = `${st.deadlines_open || 0} plazos · ${st.cases_active || 0} exp.`;
        }
      }

      const sel = $('legPdfCaseSel');
      if (sel) {
        const prev = sel.value || '';
        sel.innerHTML = '<option value="">Sin vincular a expediente</option>' +
          state.legalCases.map((c) => `<option value="${esc(c.id)}">${esc(c.case_number ? `${c.case_number} · ` : '')}${esc(c.caratula.slice(0, 48))}</option>`).join('');
        if (prev) sel.value = prev;
      }

      const cfg = state.legalConfig;
      if ($('legCfgForm') && $('legCfgForm').classList.contains('hidden')) {
        if ($('legCfgJuris')) $('legCfgJuris').value = cfg.default_jurisdiction || 'PJN_NACION';
        if ($('legCfgPartnerName')) $('legCfgPartnerName').value = cfg.partner_name || '';
        if ($('legCfgPartnerWa')) $('legCfgPartnerWa').value = cfg.partner_whatsapp || '';
        if ($('legCfgLawyers')) $('legCfgLawyers').value = (cfg.lawyers || []).join(', ');
        if ($('legCfgHolidays')) $('legCfgHolidays').value = (cfg.custom_holidays || []).join(', ');
      }
      if ($('legPdfJuris') && cfg.default_jurisdiction) $('legPdfJuris').value = cfg.default_jurisdiction;
      if ($('legCaseJuris') && cfg.default_jurisdiction) $('legCaseJuris').value = cfg.default_jurisdiction;

      renderLegalBody();
    } catch (err) {
      body.innerHTML = `<div style="padding:16px;color:#fda4af;font-size:12.5px;">${esc(err.message)}</div>`;
    }
  }

  function openLegalModal() {
    toggleHidden('moreMenu', true);
    toggleHidden('legalModalBackdrop', false);
    if (!state.legalTab) state.legalTab = 'deadlines';
    loadEmbeddedLegal(false);
  }

  function closeLegalModal() {
    toggleHidden('legalModalBackdrop', true);
  }

  function init() {
    try {
      applyTheme(state.theme, false);

      on('btnThemeToggle', 'click', () => {
        applyTheme(state.theme === 'dark' ? 'light' : 'dark', true);
      });

      // Linear Left Sidebar Navigation
      on('btnToggleNavSidebar', 'click', toggleNavSidebar);
      on('btnNavCollapseDesktop', 'click', () => applyNavCollapsed(!state.navCollapsed, true));
      on('navMobileBackdrop', 'click', closeMobileNavDrawer);
      on('navInbox', 'click', () => {
        closeMobileNavDrawer();
        closeMobileChat();
      });
      on('navGoAgenda', 'click', () => { closeMobileNavDrawer(); openAgendaModal(); });
      on('navGoQueue', 'click', () => { closeMobileNavDrawer(); openQueueModal(); });
      on('navGoTables', 'click', () => { closeMobileNavDrawer(); openTablesModal(); });
      on('navGoLegal', 'click', () => { closeMobileNavDrawer(); openLegalModal(); });
      on('navGoResults', 'click', () => { closeMobileNavDrawer(); openResultsModal(); });
      on('navCatalog', 'click', () => { closeMobileNavDrawer(); openCatalogModal(); });
      on('navReviews', 'click', () => { closeMobileNavDrawer(); openReviewModal(); });
      on('navExportContactsCsv', 'click', () => {
        closeMobileNavDrawer();
        const convs = state.conversations || [];
        if (!convs.length) return showToast('No hay conversaciones para exportar todavía.', 'info');
        const cell = (v) => {
          const s = String(v ?? '').replace(/\r?\n/g, ' ').trim();
          return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const headers = ['Nombre', 'Contacto', 'Canal', 'Estado', 'Etapa', 'Derivacion', 'Datos capturados', 'Ultima actualizacion'];
        const rows = convs.map((c) => {
          const ct = c.contact || {};
          const slotStr = Object.entries(c.collected_slots || {})
            .filter(([k, v]) => v !== null && v !== undefined && typeof v !== 'object' && !/^booking_|active_appointment/.test(k))
            .map(([k, v]) => `${k}: ${v}`)
            .join(' | ');
          return [
            ct.full_name || 'Sin nombre',
            ct.external_id || '',
            ct.channel || 'whatsapp',
            c.status || '',
            ct.funnel_stage || '',
            c.open_handoff?.reason || '',
            slotStr,
            c.updated_at ? new Date(c.updated_at).toLocaleString('es-AR') : '',
          ].map(cell).join(';');
        });
        const csv = '\uFEFF' + [headers.join(';'), ...rows].join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Contactos-${(state.tenant || 'eskalapp').replace(/[^a-z0-9-]+/gi, '-')}-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
        showToast(`Exportados ${convs.length} contactos a CSV (Excel / Google Sheets).`, 'success');
      });
      on('navVoice', 'click', () => { closeMobileNavDrawer(); openVoiceModal(); });
      on('navSocial', 'click', () => { closeMobileNavDrawer(); openSocialModal(); });
      on('navDemos', 'click', () => { closeMobileNavDrawer(); openDemoModal(); });
      on('navLogout', 'click', () => $('btnLogout')?.click());

      // Right Client Profile Slide-Over Drawer
      on('btnToggleContactDrawer', 'click', openContactDrawer);
      on('btnCloseContactDrawer', 'click', closeContactDrawer);
      on('contactDrawerBackdrop', 'click', (e) => {
        if (e.target === $('contactDrawerBackdrop')) closeContactDrawer();
      });
      on('btnCdCopyPhone', 'click', async () => {
        const phone = state.selectedContact?.external_id;
        if (!phone) return;
        try {
          await navigator.clipboard.writeText(phone);
          showToast(`Contacto copiado: ${phone}`, 'info', 2200);
        } catch {}
      });
      on('btnCdToggleBot', 'click', () => {
        const st = state.selectedConv?.status;
        if (st === 'closed') runAction('unarchive_chat').catch(() => {});
        else if (st === 'human_paused') runAction('resume_bot').catch(() => {});
        else runAction('pause_bot').catch(() => {});
      });
      on('btnCdReview', 'click', () => {
        closeContactDrawer();
        $('btnSendReview')?.click();
      });
      on('btnCdResolveHandoff', 'click', () => runAction('resume_bot').catch(() => {}));
      on('cdSmartTags', 'input', (e) => {
        const tags = String(e.target.value || '').split(/[,;]+/).map((s) => s.trim()).filter(Boolean).slice(0, 12);
        const prev = $('cdTagsPreview');
        if (prev) prev.innerHTML = tags.map((t) => `<span class="badge badge-blue">${esc(t)}</span>`).join('');
      });
      on('contactProfileForm', 'submit', async (e) => {
        e.preventDefault();
        if (!state.selectedId) return;
        const btn = $('btnSaveContactProfile');
        if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
        try {
          const res = await apiPost('/api/arm/action', {
            action: 'update_contact_profile',
            conversationId: state.selectedId,
            fullName: $('cdFullName')?.value?.trim() || '',
            funnelStage: $('cdFunnelStage')?.value || 'nuevo',
            customerType: $('cdCustomerType')?.value?.trim() || '',
            smartTagsCsv: $('cdSmartTags')?.value?.trim() || '',
            memorySummary: $('cdMemorySummary')?.value?.trim() || '',
          });
          if (res.contact) {
            state.selectedContact = { ...(state.selectedContact || {}), ...res.contact };
          }
          showToast('Ficha del cliente guardada y sincronizada con la IA.', 'success');
          await Promise.all([loadList(), selectConversation(state.selectedId, true)]);
          renderContactDrawer();
        } catch (err) {
          showToast(err.message, 'error', 6000);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Guardar ficha'; }
        }
      });

      on('btnGoAgenda', 'click', openAgendaModal);
      on('btnGoQueue', 'click', openQueueModal);
      on('btnGoTables', 'click', openTablesModal);
      on('btnGoLegal', 'click', openLegalModal);
      on('btnLegalMenu', 'click', openLegalModal);
      on('btnCloseLegalModal', 'click', closeLegalModal);
      on('legalModalBackdrop', 'click', (e) => { if (e.target === $('legalModalBackdrop')) closeLegalModal(); });
      on('btnLegRefresh', 'click', () => loadEmbeddedLegal(false));

      const toggleLegPanel = (targetId) => {
        ['legPdfBox', 'legCaseForm', 'legCfgForm'].forEach((id) => {
          const el = $(id);
          if (!el) return;
          if (id === targetId) el.classList.toggle('hidden');
          else el.classList.add('hidden');
        });
        const sc = $('legScrollArea');
        if (sc) sc.scrollTop = 0;
      };
      on('btnLegTogglePdf', 'click', () => toggleLegPanel('legPdfBox'));
      on('btnLegToggleNewCase', 'click', () => toggleLegPanel('legCaseForm'));
      on('btnLegToggleCfg', 'click', () => toggleLegPanel('legCfgForm'));
      on('btnLegCaseCancel', 'click', () => toggleHidden('legCaseForm', true));
      on('btnLegCfgCancel', 'click', () => toggleHidden('legCfgForm', true));
      on('btnLegDlCancel', 'click', () => {
        toggleHidden('legSaveDlForm', true);
        state.lastParsedLegal = null;
      });

      document.querySelectorAll('.leg-tab-btn').forEach((b) => {
        b.addEventListener('click', () => {
          state.legalTab = b.dataset.tab || 'deadlines';
          document.querySelectorAll('.leg-tab-btn').forEach((x) => {
            x.classList.toggle('btn-primary', (x.dataset.tab || 'deadlines') === state.legalTab);
          });
          renderLegalBody();
        });
      });

      on('btnLegAnalyzePdf', 'click', async () => {
        const file = $('inpLegPdfFile')?.files?.[0];
        if (!file) return showToast('Seleccioná un PDF o foto de cédula/documento primero.', 'info');
        const btn = $('btnLegAnalyzePdf');
        const stEl = $('legPdfStatus');
        if (btn) { btn.disabled = true; btn.textContent = 'Analizando...'; }
        if (stEl) { stEl.classList.remove('hidden'); stEl.textContent = 'Leyendo documento y aplicando reglas procesales...'; }
        try {
          const dataUrl = await fileToBase64(file);
          const res = await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'analyze_pdf_cedula',
              file_name: file.name,
              mime_type: file.type || 'application/pdf',
              base64_data: dataUrl,
              override_jurisdiction: $('legPdfJuris')?.value || '',
            }),
          });
          const ex = res.extracted || {};
          const comp = res.computation || {};
          state.lastParsedLegal = { extracted: ex, computation: comp };

          if ($('legDlTitle')) $('legDlTitle').value = ex.titulo_corto || file.name.replace(/\.[^.]+$/, '');
          if ($('legDlDueDate')) $('legDlDueDate').value = comp.due_date || '';
          if ($('legDlDays')) $('legDlDays').value = String(ex.plazo_dias || 5);
          if ($('legDlLawyer')) $('legDlLawyer').value = state.legalConfig?.partner_name || '';
          if ($('legDlGraceBox')) $('legDlGraceBox').textContent = `Plazo de gracia: ${comp.grace_deadline_label || 'Verificar según jurisdicción'}`;
          if ($('legDlBreakdownBox')) $('legDlBreakdownBox').textContent = (comp.breakdown || []).join('\n');

          const sb = ex.resumen_4_bloques || {};
          if ($('legDlSummaryBox')) {
            $('legDlSummaryBox').innerHTML = [
              sb.que_resolvio ? `<div><b>Qué resolvió:</b> ${esc(sb.que_resolvio)}</div>` : '',
              sb.accion_exigida ? `<div><b>Acción exigida:</b> ${esc(sb.accion_exigida)}</div>` : '',
              sb.documentacion_requerida ? `<div><b>Documental:</b> ${esc(sb.documentacion_requerida)}</div>` : '',
              sb.apercibimiento ? `<div><b>Apercibimiento:</b> ${esc(sb.apercibimiento)}</div>` : '',
            ].filter(Boolean).join('') || 'Documento analizado.';
          }

          if ($('legDlValidateNow')) $('legDlValidateNow').checked = false;
          toggleHidden('legSaveDlForm', false);
          if (stEl) stEl.textContent = 'Listo: revisá el cómputo y guardalo en tu agenda de vencimientos.';
        } catch (err) {
          if (stEl) stEl.textContent = err.message;
          showToast(err.message, 'error', 6000);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Analizar y computar'; }
        }
      });

      on('legSaveDlForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnLegDlSave');
        if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
        const parsed = state.lastParsedLegal || {};
        const ex = parsed.extracted || {};
        const comp = parsed.computation || {};
        try {
          await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'create_deadline',
              case_id: $('legPdfCaseSel')?.value || null,
              title: $('legDlTitle')?.value?.trim() || '',
              doc_type: ex.doc_type || 'cedula_electronica',
              jurisdiction: comp.jurisdiction || $('legPdfJuris')?.value || 'PJN_NACION',
              is_urgent: Boolean(ex.es_urgente),
              notified_at: comp.notified_ymd || '',
              days_term: Number($('legDlDays')?.value || 5),
              due_date: $('legDlDueDate')?.value || '',
              grace_deadline_label: comp.grace_deadline_label || '',
              computation_breakdown: comp.breakdown || [],
              summary_4_blocks: ex.resumen_4_bloques || {},
              assigned_lawyer: $('legDlLawyer')?.value?.trim() || '',
              validated_immediately: Boolean($('legDlValidateNow')?.checked),
              operator_name: state.operator,
            }),
          });
          toggleHidden('legSaveDlForm', true);
          toggleHidden('legPdfBox', true);
          state.lastParsedLegal = null;
          showToast('Vencimiento procesal guardado.', 'success');
          loadEmbeddedLegal(true);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Guardar vencimiento'; }
        }
      });

      on('legCaseForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnLegCaseSave');
        if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
        try {
          await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'create_case',
              caratula: $('legCaseCaratula')?.value?.trim() || '',
              case_number: $('legCaseNumber')?.value?.trim() || '',
              court_name: $('legCaseCourt')?.value?.trim() || '',
              fuero: $('legCaseFuero')?.value || 'salud',
              jurisdiction: $('legCaseJuris')?.value || 'PJN_NACION',
              client_name: $('legCaseClient')?.value?.trim() || '',
              client_phone: $('legCasePhone')?.value?.trim() || '',
              client_dni: $('legCaseDni')?.value?.trim() || '',
              counterparty: $('legCaseCounterparty')?.value?.trim() || '',
              assigned_lawyer: $('legCaseLawyer')?.value?.trim() || '',
              notes: $('legCaseNotes')?.value?.trim() || '',
            }),
          });
          $('legCaseForm').reset();
          toggleHidden('legCaseForm', true);
          state.legalTab = 'cases';
          document.querySelectorAll('.leg-tab-btn').forEach((x) => {
            x.classList.toggle('btn-primary', (x.dataset.tab || '') === 'cases');
          });
          showToast('Expediente creado con checklist documental del fuero.', 'success');
          loadEmbeddedLegal(true);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Crear expediente'; }
        }
      });

      on('legCfgForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnLegCfgSave');
        if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
        try {
          await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'save_legal_config',
              default_jurisdiction: $('legCfgJuris')?.value || 'PJN_NACION',
              partner_name: $('legCfgPartnerName')?.value?.trim() || '',
              partner_whatsapp: $('legCfgPartnerWa')?.value?.trim() || '',
              lawyers_csv: $('legCfgLawyers')?.value?.trim() || '',
              custom_holidays_csv: $('legCfgHolidays')?.value?.trim() || '',
            }),
          });
          toggleHidden('legCfgForm', true);
          showToast('Configuración procesal guardada.', 'success');
          loadEmbeddedLegal(true);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Guardar configuración'; }
        }
      });

      on('btnLegRunAlerts', 'click', async () => {
        const btn = $('btnLegRunAlerts');
        if (btn) btn.disabled = true;
        try {
          const r = await apiLegal('/api/arm/legal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'run_deadline_alerts' }),
          });
          showToast(`Alertas enviadas: ${r.alerts_sent || 0} letrado · ${r.partner_escalations || 0} escaladas al socio.`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) btn.disabled = false;
        }
      });

      on('btnGoResults', 'click', openResultsModal);
      on('btnResultsMenu', 'click', openResultsModal);
      on('btnCloseResultsModal', 'click', closeResultsModal);
      on('resultsModalBackdrop', 'click', (e) => { if (e.target === $('resultsModalBackdrop')) closeResultsModal(); });
      on('btnResRefresh', 'click', () => loadEmbeddedResults(false));
      on('btnResGenAdvisor', 'click', async () => {
        const btn = $('btnResGenAdvisor');
        if (btn) { btn.disabled = true; btn.textContent = 'Analizando...'; }
        try {
          const days = Number(state.resultsDays || 90);
          const r = await apiResults('/api/arm/results', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'generate_ai_advisor', days }),
          });
          if (state.lastResultsReport && r.advisor) {
            state.lastResultsReport.ai_advisor = r.advisor;
            renderResultsBody(state.lastResultsReport);
          }
          showToast(r.cached ? 'Mostrando sugerencias generadas recientemente.' : 'Sugerencias del Asesor IA actualizadas (incluidas en el PDF).', 'success');
        } catch (err) {
          showToast(err.message, 'error', 5500);
        } finally {
          if (btn) { btn.disabled = false; btn.innerHTML = `${ICONS.spark}<span>Asesor IA</span>`; }
        }
      });
      on('btnResToggleBaseline', 'click', () => {
        const el = $('resBaselineForm');
        if (el) el.classList.toggle('hidden');
      });
      on('btnResBaseCancel', 'click', () => toggleHidden('resBaselineForm', true));
      on('chkResShowMoney', 'change', () => {
        if (state.lastResultsReport) renderResultsBody(state.lastResultsReport);
      });
      document.querySelectorAll('.res-days-btn').forEach((b) => {
        b.addEventListener('click', () => {
          state.resultsDays = Number(b.dataset.days || 90);
          document.querySelectorAll('.res-days-btn').forEach((x) => {
            x.classList.toggle('btn-primary', Number(x.dataset.days) === state.resultsDays);
          });
          loadEmbeddedResults(false);
        });
      });
      on('btnResToggleOwnerVis', 'click', async () => {
        const btn = $('btnResToggleOwnerVis');
        const nextEnabled = !state.resultsEnabled;
        if (btn) btn.disabled = true;
        try {
          const res = await apiResults('/api/arm/results', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'set_visibility', enabled: nextEnabled }),
          });
          updateResAdminGateUi(res.enabled);
          showToast(
            res.enabled
              ? 'Módulo Resultados habilitado en el panel del dueño.'
              : 'Módulo Resultados ocultado para el dueño.',
            'success'
          );
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) btn.disabled = false;
        }
      });
      on('resBaselineForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnResBaseSave');
        if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
        try {
          await apiResults('/api/arm/results', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'save_baseline',
              initial_google_rating: $('resBaseRatingInit')?.value?.trim() || '',
              initial_google_reviews: $('resBaseRevInit')?.value?.trim() || '',
              current_google_rating: $('resBaseRatingCur')?.value?.trim() || '',
              current_google_reviews: $('resBaseRevCur')?.value?.trim() || '',
              before_response_min: $('resBaseRespMin')?.value?.trim() || '',
              before_wait_min: $('resBaseWaitMin')?.value?.trim() || '',
              before_noshow_pct: $('resBaseNoShow')?.value?.trim() || '',
              avg_ticket_ars: $('resBaseTicket')?.value?.trim() || '',
            }),
          });
          toggleHidden('resBaselineForm', true);
          showToast('Ficha Día 0 guardada.', 'success');
          loadEmbeddedResults(true);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Guardar Ficha Día 0'; }
        }
      });
      on('btnResDownloadPdf', 'click', async () => {
        const btn = $('btnResDownloadPdf');
        const days = Number(state.resultsDays || 90);
        const showMoney = $('chkResShowMoney')?.checked ? '1' : '0';
        if (btn) { btn.disabled = true; btn.textContent = 'Generando PDF...'; }
        try {
          const res = await fetch(`/api/arm/results?format=pdf&days=${days}&showMoney=${showMoney}`, {
            headers: {
              'x-arm-key': state.key,
              ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}),
            },
          });
          if (!res.ok) {
            const errTxt = await res.text();
            let errMsg = `HTTP ${res.status}`;
            try { errMsg = JSON.parse(errTxt).error || errMsg; } catch {}
            throw new Error(errMsg);
          }
          const blob = await res.blob();
          const dlUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = dlUrl;
          a.download = `Resultados-${state.tenant || 'negocio'}-${days}d.pdf`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(dlUrl), 3000);
          showToast('Reporte PDF descargado.', 'success');
        } catch (err) {
          showToast(err.message, 'error', 5500);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Descargar reporte PDF'; }
        }
      });
      on('btnTablesMenu', 'click', openTablesModal);
      on('btnCloseTablesModal', 'click', closeTablesModal);
      on('tablesModalBackdrop', 'click', (e) => { if (e.target === $('tablesModalBackdrop')) closeTablesModal(); });
      on('btnTblRefresh', 'click', () => loadEmbeddedTables(false));
      document.querySelectorAll('.tbl-flt-btn').forEach((b) => {
        b.addEventListener('click', () => {
          state.tableOrderFilter = b.dataset.flt || 'all';
          document.querySelectorAll('.tbl-flt-btn').forEach((x) => {
            x.classList.toggle('btn-primary', (x.dataset.flt || 'all') === state.tableOrderFilter);
          });
          loadEmbeddedTables(true);
        });
      });
      const toggleTblPanel = (targetId) => {
        ['tblQrBox', 'tblCfgForm', 'tblMpForm', 'tblCashBox', 'tblLoyaltyBox'].forEach((id) => {
          const el = $(id);
          if (!el) return;
          if (id === targetId) el.classList.toggle('hidden');
          else el.classList.add('hidden');
        });
        const sc = $('tblScrollArea');
        if (sc) sc.scrollTop = 0;
      };
      on('btnTblToggleQr', 'click', () => toggleTblPanel('tblQrBox'));
      on('btnTblToggleCfg', 'click', () => toggleTblPanel('tblCfgForm'));
      on('btnTblCfgCancel', 'click', () => toggleHidden('tblCfgForm', true));
      on('btnTblToggleMp', 'click', () => toggleTblPanel('tblMpForm'));
      on('btnTblMpCancel', 'click', () => toggleHidden('tblMpForm', true));
      on('btnTblToggleCash', 'click', () => toggleTblPanel('tblCashBox'));
      on('btnTblToggleLoyalty', 'click', () => toggleTblPanel('tblLoyaltyBox'));
      on('btnTblLoyaltyClose', 'click', () => toggleHidden('tblLoyaltyBox', true));
      on('tblCouponForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnCpnSave');
        if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
        const days = Array.from(document.querySelectorAll('.cpn-day-chk:checked')).map((c) => Number(c.value));
        try {
          await apiMesa('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'save_coupon',
              code: $('inpCpnCode')?.value?.trim() || '',
              discount_type: $('selCpnType')?.value || 'percent',
              value: Number($('inpCpnVal')?.value || 10),
              min_amount: Number($('inpCpnMin')?.value || 0),
              max_uses: Number($('inpCpnMaxUses')?.value || 0),
              valid_days: days,
            }),
          });
          $('tblCouponForm').reset();
          showToast('Cupón guardado.', 'success');
          loadEmbeddedTables(true);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Guardar cupón'; }
        }
      });
      on('btnTblMpCopyWh', 'click', async () => {
        if (!state.mpWebhookUrl) return;
        try {
          await navigator.clipboard.writeText(state.mpWebhookUrl);
          showToast('URL de Webhook de Mercado Pago copiada.', 'success');
        } catch {
          window.prompt('Copiá la URL de Webhook:', state.mpWebhookUrl);
        }
      });
      on('btnTblMpTest', 'click', async () => {
        const btn = $('btnTblMpTest');
        const diag = $('tblMpDiagBox');
        if (btn) { btn.disabled = true; btn.textContent = 'Probando...'; }
        if (diag) {
          diag.classList.remove('hidden');
          diag.style.color = 'var(--muted)';
          diag.textContent = 'Consultando API de Mercado Pago...';
        }
        try {
          const res = await fetch('/api/arm/mesa', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-arm-key': state.key,
              ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}),
            },
            body: JSON.stringify({
              action: 'test_mp_connection',
              access_token: $('tblMpToken')?.value?.trim() || '',
            }),
          });
          const data = await res.json();
          if (diag) {
            diag.style.color = data.ok ? 'var(--emerald-ink)' : 'var(--rose-ink)';
            diag.textContent = data.ok
              ? `Conectado a Mercado Pago: ${data.nickname || data.email || 'Cuenta OK'} (ID ${data.user_id} · ${data.is_sandbox ? 'Sandbox/Prueba' : 'Producción'})`
              : (data.error || 'No se pudo validar el token.');
          }
          showToast(data.ok ? 'Conexión con Mercado Pago verificada.' : 'Token rechazado por Mercado Pago.', data.ok ? 'success' : 'error');
        } catch (err) {
          if (diag) {
            diag.style.color = 'var(--rose-ink)';
            diag.textContent = err.message;
          }
          showToast(err.message, 'error');
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Probar conexión'; }
        }
      });
      on('tblMpForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnTblMpSave');
        if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
        try {
          await apiMesa('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'save_mp_config',
              enabled: Boolean($('tblMpEnabled')?.checked),
              access_token: $('tblMpToken')?.value?.trim() || '',
              webhook_secret: $('tblMpSecret')?.value?.trim() || '',
            }),
          });
          if ($('tblMpToken')) $('tblMpToken').value = '';
          if ($('tblMpSecret')) $('tblMpSecret').value = '';
          toggleHidden('tblMpForm', true);
          showToast('Configuración de Mercado Pago guardada.', 'success');
          loadEmbeddedTables(true);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Guardar Mercado Pago'; }
        }
      });
      on('tblQrSelect', 'change', updateSelectedTableQr);
      on('btnTblCopyLink', 'click', async () => {
        if (!state.selectedTableUrl) return;
        try {
          await navigator.clipboard.writeText(state.selectedTableUrl);
          showToast('Enlace QR de mesa copiado.', 'success');
        } catch {
          window.prompt('Copiá este enlace:', state.selectedTableUrl);
        }
      });
      on('btnTblPrintAll', 'click', () => openPrintableTableQrs(state.tenantName || state.tenant, state.tableLinks, state.tableGuardrails));
      on('btnTblRotPin', 'click', () => {
        const pin = String(Math.floor(1000 + Math.random() * 9000));
        if ($('tblCfgPin')) $('tblCfgPin').value = pin;
      });
      on('tblCfgForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnTblCfgSave');
        if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
        try {
          await apiMesa('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'save_table_config',
              enabled: Boolean($('tblCfgEnabled')?.checked),
              table_count: Number($('tblCfgCount')?.value || 12),
              max_order_amount: Number($('tblCfgMaxAmt')?.value || 120000),
              max_total_items: Number($('tblCfgMaxItems')?.value || 8),
              max_same_item_qty: Number($('tblCfgMaxSame')?.value || 4),
              cooldown_minutes: Number($('tblCfgCooldown')?.value ?? 2),
              daily_pin: $('tblCfgPin')?.value?.trim() || '2026',
              require_pin: Boolean($('tblCfgReqPin')?.checked),
              require_prepayment: Boolean($('tblCfgPrepay')?.checked),
              require_payment_before_kitchen: Boolean($('tblCfgReqPayWa')?.checked),
              alert_whatsapp: $('tblCfgAlertWa')?.value?.trim() || '',
              payment_url: $('tblCfgPayUrl')?.value?.trim() || '',
              payment_alias: $('tblCfgAlias')?.value?.trim() || '',
              payment_holder: $('tblCfgHolder')?.value?.trim() || '',
              public_wa_number: $('tblCfgPubWa')?.value?.trim() || '',
            }),
          });
          toggleHidden('tblCfgForm', true);
          showToast('Reglas antifraude y mesas guardadas.', 'success');
          loadEmbeddedTables(true);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Guardar seguridad'; }
        }
      });
      on('btnQueueMenu', 'click', openQueueModal);
      on('btnCloseQueueModal', 'click', closeQueueModal);
      on('queueModalBackdrop', 'click', (e) => { if (e.target === $('queueModalBackdrop')) closeQueueModal(); });
      on('qBarberSel', 'change', () => loadEmbeddedQueue(true));
      on('btnQRefresh', 'click', () => loadEmbeddedQueue(false));
      const toggleQueuePanel = (targetId) => {
        ['qWalkinForm', 'qQrBox', 'qCfgForm'].forEach((id) => {
          const el = $(id);
          if (!el) return;
          if (id === targetId) el.classList.toggle('hidden');
          else el.classList.add('hidden');
        });
        const sc = $('qScrollArea');
        if (sc) sc.scrollTop = 0;
      };
      on('btnQToggleWalkin', 'click', () => toggleQueuePanel('qWalkinForm'));
      on('btnQWalkinCancel', 'click', () => toggleHidden('qWalkinForm', true));
      on('btnQToggleQr', 'click', () => toggleQueuePanel('qQrBox'));
      on('btnQToggleCfg', 'click', () => toggleQueuePanel('qCfgForm'));
      on('btnQCfgCancel', 'click', () => toggleHidden('qCfgForm', true));

      on('btnQCallNext', 'click', async () => {
        const btn = $('btnQCallNext');
        if (btn) { btn.disabled = true; btn.textContent = 'Llamando...'; }
        try {
          const res = await apiQueue('/api/arm/queue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'call_next',
              barber_name: $('qBarberSel')?.value || 'Todos',
            }),
          });
          const nearTxt = res.near_notified_count ? ` (+${res.near_notified_count} avisado que faltan pocos)` : '';
          showToast(
            `¡Llamado #${res.ticket?.ticket_number} (${res.ticket?.customer_name})!${nearTxt}`,
            'success',
            4500
          );
          loadEmbeddedQueue(true);
        } catch (err) {
          showToast(err.message, 'error', 4500);
        } finally {
          if (btn) { btn.disabled = false; btn.innerHTML = `${ICONS.play}<span>Llamar siguiente</span>`; }
        }
      });

      on('qWalkinForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnQWalkinSave');
        if (btn) { btn.disabled = true; btn.textContent = 'Anotando...'; }
        try {
          const res = await apiQueue('/api/arm/queue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'add_walkin',
              customer_name: $('qWalkinName')?.value?.trim() || '',
              customer_phone: $('qWalkinPhone')?.value?.trim() || '',
              barber_preference: $('qWalkinBarber')?.value || 'Cualquiera',
              service_title: $('qWalkinService')?.value?.trim() || 'Corte',
            }),
          });
          if ($('qWalkinName')) $('qWalkinName').value = '';
          if ($('qWalkinPhone')) $('qWalkinPhone').value = '';
          toggleHidden('qWalkinForm', true);
          showToast(`Anotado en fila: Turno #${res.ticket?.ticket_number}.`, 'success');
          loadEmbeddedQueue(true);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Sumar a la fila'; }
        }
      });

      on('qCfgForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnQCfgSave');
        if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
        try {
          await apiQueue('/api/arm/queue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'save_queue_config',
              enabled: Boolean($('qCfgEnabled')?.checked),
              profile: $('qCfgProfile')?.value || 'barber',
              barbers_text: $('qCfgBarbers')?.value || '',
              avg_service_min: Number($('qCfgAvgMin')?.value || 25),
              notify_when_ahead: Number($('qCfgNotifyAhead')?.value || 2),
              public_wa_number: $('qCfgWaNum')?.value?.trim() || '',
              auto_review_on_complete: Boolean($('qCfgAutoReview')?.checked),
            }),
          });
          toggleHidden('qCfgForm', true);
          showToast('Configuración de Fila Virtual guardada.', 'success');
          loadEmbeddedQueue(true);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Guardar configuración'; }
        }
      });

      on('btnQCopyQrLink', 'click', async () => {
        if (!state.queueQrLink) return showToast('Cargá el WhatsApp del local en Configurar fila.', 'info');
        try {
          await navigator.clipboard.writeText(state.queueQrLink);
          showToast('Enlace de fila copiado.', 'success');
        } catch {
          window.prompt('Copiá este enlace:', state.queueQrLink);
        }
      });

      on('btnQPrintQr', 'click', () => openPrintableDoorQr(state.tenantName || state.tenant, state.queueQrLink));

      on('btnQResetToday', 'click', async () => {
        if (!window.confirm('¿Reiniciar y vaciar la fila de hoy?')) return;
        try {
          await apiQueue('/api/arm/queue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'reset_today_queue' }),
          });
          showToast('Fila de hoy reiniciada.', 'info');
          loadEmbeddedQueue(true);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      on('btnAgendaMenu', 'click', openAgendaModal);
      on('btnCloseAgendaModal', 'click', closeAgendaModal);
      on('btnAgRefresh', 'click', loadEmbeddedAgenda);
      on('btnAgRunAuto', 'click', async () => {
        const btn = $('btnAgRunAuto');
        if (btn) { btn.disabled = true; btn.textContent = 'Ejecutando...'; }
        try {
          const data = await apiAgenda('/api/arm/cron-automations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tenantSlug: state.tenant || '' }),
          });
          const t = data.totals || {};
          showToast(
            `Listo: ${t.reminders_sent || 0} recordatorios, ${t.followups_sent || 0} seguimientos, ${t.expired_holds || 0} vencidos.`,
            'success',
            5000
          );
          loadEmbeddedAgenda();
        } catch (err) {
          showToast(err.message, 'error', 5000);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Recordatorios'; }
        }
      });
      on('agRangeSel', 'change', loadEmbeddedAgenda);
      document.querySelectorAll('#agViewSeg .ag-view-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextView = btn.dataset.agview || 'list';
          if (state.agView === nextView) return;
          state.agView = nextView;
          storageSet('arm_ag_view', nextView);
          loadEmbeddedAgenda();
        });
      });
      on('btnAgCalToday', 'click', () => {
        const today = localYmd(new Date());
        state.agAnchorDate = today;
        state.agSelectedDay = today;
        loadEmbeddedAgenda();
      });
      on('btnAgCalPrev', 'click', () => {
        const cur = parseYmdLocal(state.agAnchorDate || localYmd(new Date()));
        if (state.agView === 'month') cur.setMonth(cur.getMonth() - 1, 1);
        else cur.setDate(cur.getDate() - 7);
        state.agAnchorDate = localYmd(cur);
        state.agSelectedDay = state.agAnchorDate;
        loadEmbeddedAgenda();
      });
      on('btnAgCalNext', 'click', () => {
        const cur = parseYmdLocal(state.agAnchorDate || localYmd(new Date()));
        if (state.agView === 'month') cur.setMonth(cur.getMonth() + 1, 1);
        else cur.setDate(cur.getDate() + 7);
        state.agAnchorDate = localYmd(cur);
        state.agSelectedDay = state.agAnchorDate;
        loadEmbeddedAgenda();
      });
      on('agStatusSel', 'change', loadEmbeddedAgenda);
      on('agResourceSel', 'change', loadEmbeddedAgenda);
      on('btnAgCopyCal', 'click', async () => {
        if (!state.calendarFeedUrl) {
          showToast('Todavía no se generó el link de calendario. Tocá Actualizar primero.', 'info');
          return;
        }
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(state.calendarFeedUrl);
            showToast('Link .ics copiado. Pegalo en Google Calendar → Otros calendarios → Desde URL.', 'success', 6000);
          } else {
            window.prompt('Copiá este link para Google Calendar (Otros calendarios → Desde URL):', state.calendarFeedUrl);
          }
        } catch {
          window.prompt('Copiá este link para Google Calendar:', state.calendarFeedUrl);
        }
      });
      on('btnAgToggleNew', 'click', () => {
        const f = $('agCreateForm');
        if (f) f.classList.toggle('hidden');
      });
      on('btnAgFlowToggle', 'click', () => {
        const f = $('agFlowForm');
        if (f) f.classList.toggle('hidden');
        const phoneEl = $('agFlowTestPhone');
        if (phoneEl && !phoneEl.value.trim()) {
          const guess = state.selectedContact?.external_id || state.conversations?.[0]?.contact?.external_id || '';
          if (guess) phoneEl.value = guess;
        }
      });
      on('btnAgFlowTest', 'click', async () => {
        const btn = $('btnAgFlowTest');
        const diag = $('agFlowDiagBox');
        const toPhone = $('agFlowTestPhone')?.value?.trim() || '';
        if (!toPhone) {
          showToast('Escribí tu número de WhatsApp (ej: 5491126050224) para probar el envío.', 'error');
          return;
        }
        if (btn) { btn.disabled = true; btn.textContent = 'Probando...'; }
        if (diag) {
          diag.classList.remove('hidden');
          diag.style.color = 'var(--muted)';
          diag.textContent = 'Consultando a Meta Graph API...';
        }
        try {
          const res = await fetch('/api/arm/agenda', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-arm-key': state.key,
              ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}),
            },
            body: JSON.stringify({
              action: 'test_flow',
              to_phone: toPhone,
              flow_id: $('agFlowId')?.value?.trim() || '',
              mode: $('agFlowMode')?.value || 'draft',
              screen: $('agFlowScreen')?.value?.trim() || '',
              flow_cta: $('agFlowCta')?.value?.trim() || 'Completar datos',
            }),
          });
          const data = await res.json();
          if (diag) {
            diag.style.color = data.ok ? 'var(--emerald-ink)' : 'var(--rose-ink)';
            diag.textContent = data.ok ? data.note : (data.error || 'Error desconocido de Meta');
          }
          showToast(data.ok ? 'Flow enviado por WhatsApp.' : 'Meta rechazó el Flow (mirá el detalle en rojo).', data.ok ? 'success' : 'error', 5500);
        } catch (err) {
          if (diag) {
            diag.style.color = 'var(--rose-ink)';
            diag.textContent = err.message;
          }
          showToast(err.message, 'error', 5500);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Probar envío WA'; }
        }
      });
      on('btnAgFlowCancel', 'click', () => toggleHidden('agFlowForm', true));
      on('agFlowForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnAgFlowSave');
        if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
        try {
          const res = await apiAgenda('/api/arm/agenda', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'save_flow_config',
              flow_id: $('agFlowId')?.value?.trim() || '',
              mode: $('agFlowMode')?.value || 'draft',
              screen: $('agFlowScreen')?.value?.trim() || '',
              flow_cta: $('agFlowCta')?.value?.trim() || 'Completar datos',
            }),
          });
          toggleHidden('agFlowForm', true);
          showToast(
            res.whatsapp_flow
              ? `Flow guardado en "${res.tenant_slug}" (${res.whatsapp_flow.mode === 'draft' ? 'Borrador' : 'Publicado'}).`
              : 'WhatsApp Flow desactivado.',
            'success',
            4500
          );
          loadEmbeddedAgenda();
        } catch (err) {
          showToast(err.message, 'error', 5500);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Guardar Flow'; }
        }
      });
      on('btnAgCancelNew', 'click', () => toggleHidden('agCreateForm', true));
      on('agendaModalBackdrop', 'click', (e) => {
        if (e.target === $('agendaModalBackdrop')) closeAgendaModal();
      });
      on('agCreateForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnAgSave');
        if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
        try {
          const res = await apiAgenda('/api/arm/agenda', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'create_appointment',
              customer_name: $('agCustomer').value.trim(),
              customer_phone: $('agPhone').value.trim(),
              service_title: $('agService').value.trim(),
              starts_at: new Date($('agStart').value).toISOString(),
              duration_min: Number($('agDuration').value || 60),
              notes: $('agNotes').value.trim(),
              pet_name: $('agPetName') ? $('agPetName').value.trim() : '',
              pet_weight_kg: $('agPetWeight') ? $('agPetWeight').value.trim() : '',
              needs_muzzle: $('agMuzzle') && $('agMuzzle').value !== '' ? $('agMuzzle').value === 'true' : null,
              is_first_visit: $('agFirstVisit') && $('agFirstVisit').value !== '' ? $('agFirstVisit').value === 'true' : null,
            }),
          });
          ['agCustomer','agPhone','agService','agNotes','agPetName','agPetWeight'].forEach((id) => { if ($(id)) $(id).value = ''; });
          toggleHidden('agCreateForm', true);
          showToast(res.weight_warning ? `Turno guardado. Ojo: ${res.weight_warning}` : `${getAgendaVocab().singular[0].toUpperCase() + getAgendaVocab().singular.slice(1)} registrada en agenda.`, 'success');
          loadEmbeddedAgenda();
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Guardar turno'; }
        }
      });

      const status = $('jsStatus');
      if (status) {
        status.textContent = 'Listo para ingresar';
        status.classList.add('ok');
      }

      on('btnMoreMenu', 'click', (e) => {
        e.stopPropagation();
        const menu = $('moreMenu');
        if (!menu) return;
        const hidden = menu.classList.toggle('hidden');
        const btn = $('btnMoreMenu');
        if (btn) btn.setAttribute('aria-expanded', String(!hidden));
      });

      document.addEventListener('click', (e) => {
        const menu = $('moreMenu');
        const btn = $('btnMoreMenu');
        if (menu && !menu.contains(e.target) && e.target !== btn) {
          closeMoreMenu();
        }
      });

      on('chatHeaderMeta', 'click', async () => {
        const phone = state.selectedContact?.external_id;
        if (!phone || !navigator.clipboard) return;
        try {
          await navigator.clipboard.writeText(phone);
          showToast(`Número copiado: ${phone}`, 'info', 2200);
        } catch {}
      });

      const msgBox = $('messagesBox');
      if (msgBox) {
        msgBox.addEventListener('scroll', () => {
          const dist = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight;
          toggleHidden('btnScrollBottom', dist < 160);
        }, { passive: true });
      }
      on('btnScrollBottom', 'click', () => {
        if (msgBox) msgBox.scrollTop = msgBox.scrollHeight;
      });

      setupMobileSwipeBack();

      on('loginForm', 'submit', (e) => {
        e.preventDefault();
        state.key = $('inpKey') ? $('inpKey').value.trim() : '';
        state.tenant = ($('inpTenant') ? $('inpTenant').value.trim() : '') || 'corralon-piloto-sur';
        state.operator = ($('inpOperator') ? $('inpOperator').value.trim() : '') || 'Luis';
        if (!state.key) return showToast('Ingresá tu clave de acceso', 'error');
        enterApp();
      });

      on('btnLogout', 'click', () => {
        storageRemove('arm_panel_key');
        if (state.timer) clearInterval(state.timer);
        location.reload();
      });

      on('btnRefresh', 'click', () => {
        closeMoreMenu();
        loadList()
          .then(() => showToast('Bandeja actualizada.', 'info', 2000))
          .catch((err) => showToast(err.message, 'error'));
        if (state.selectedId) {
          selectConversation(state.selectedId, true).catch(() => {});
        }
      });

      // Modales Demo
      on('btnDemoSwitcher', 'click', openDemoModal);
      on('btnCloseDemoModal', 'click', closeDemoModal);
      on('btnCancelDemoCreate', 'click', () => setDemoModalTab('list'));
      on('tabDemoList', 'click', () => setDemoModalTab('list'));
      on('tabDemoCreate', 'click', () => setDemoModalTab('create'));
      on('demoModalBackdrop', 'click', (e) => {
        if (e.target === $('demoModalBackdrop')) closeDemoModal();
      });

      on('demoCreateForm', 'submit', async (e) => {
        e.preventDefault();
        const name = $('inpNewDemoName') ? $('inpNewDemoName').value.trim() : '';
        if (!name) return;

        const googleReviewUrl = $('inpNewDemoReview') ? $('inpNewDemoReview').value.trim() : '';
        const btn = $('btnCreateQuickDemo');
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Creando...';
        }
        try {
          const items = parseQuickDemoLines($('inpNewDemoItems') ? $('inpNewDemoItems').value : '');
          const res = await apiPost('/api/arm/action', {
            action: 'create_quick_demo',
            name,
            verticalKey: $('selNewDemoVertical') ? $('selNewDemoVertical').value : 'bazar',
            voiceMode: $('selNewDemoVoice') ? $('selNewDemoVoice').value : 'mirror',
            googleReviewUrl,
            phoneNumberId: $('inpDemoPhoneId') ? $('inpDemoPhoneId').value.trim() : '',
            items,
            activateNow: true,
          });

          if ($('inpNewDemoName')) $('inpNewDemoName').value = '';
          if ($('inpNewDemoItems')) $('inpNewDemoItems').value = '';
          if ($('inpNewDemoReview')) $('inpNewDemoReview').value = '';
          switchActiveTenantView(res.tenant.slug);

          // Hidratar review_config inmediatamente desde la respuesta o el formulario
          const createdReview = extractReviewConfig(res.tenant);
          if (createdReview && createdReview.google_review_url) {
            state.reviewConfig = createdReview;
          } else if (googleReviewUrl) {
            // Respaldo: guardar también vía update_review_config si create_quick_demo no devolvió el campo
            try {
              const savedRev = await apiPost('/api/arm/action', {
                action: 'update_review_config',
                googleReviewUrl,
                messageTemplate: '',
              });
              state.reviewConfig = savedRev.review_config || { google_review_url: googleReviewUrl, message_template: '' };
            } catch {
              state.reviewConfig = { google_review_url: googleReviewUrl, message_template: '' };
            }
          }
          updateReviewHeaderButton();

          await loadList();
          closeDemoModal();
          showToast(`"${res.tenant.name}" activado (${res.itemsCreated} ítems).`, 'success');
        } catch (err) {
          showToast(err.message, 'error', 7000);
        } finally {
          if (btn) {
            btn.disabled = false;
            btn.textContent = 'Crear y activar';
          }
        }
      });

      // Modal Voz
      on('btnVoiceConfig', 'click', openVoiceModal);
      on('btnSocialConfig', 'click', openSocialModal);
      on('btnCloseSocialModal', 'click', closeSocialModal);
      on('btnCancelSocialModal', 'click', closeSocialModal);
      on('socialModalBackdrop', 'click', (e) => { if (e.target === $('socialModalBackdrop')) closeSocialModal(); });
      on('btnCopySocWebhook', 'click', async () => {
        const u = $('inpSocWebhookUrl')?.value || '';
        if (!u) return;
        try {
          await navigator.clipboard.writeText(u);
          showToast('Webhook URL copiada para Meta Developers.', 'success');
        } catch {
          window.prompt('Copiá la Webhook URL:', u);
        }
      });
      on('socialConfigForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnSaveSocial');
        if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
        try {
          const res = await apiPost('/api/arm/action', {
            action: 'update_social_config',
            igAccountId: $('inpSocIgId')?.value?.trim() || '',
            fbPageId: $('inpSocFbId')?.value?.trim() || '',
            pageAccessToken: $('inpSocToken')?.value?.trim() || '',
            commentsEnabled: Boolean($('chkSocCommentsEn')?.checked),
            commentKeywordsCsv: $('inpSocKeywords')?.value?.trim() || '',
            publicCommentReply: $('inpSocPublicReply')?.value?.trim() || '',
          });
          state.socialConfig = res.social_config;
          const connected = Boolean(res.social_config?.ig_account_id || res.social_config?.fb_page_id);
          setText('socialMenuLabel', connected ? 'Redes IG / FB (activo)' : 'Redes IG / FB');
          toggleHidden('navSocialPill', !connected);
          closeSocialModal();
          showToast('Configuración de Instagram, Messenger y Comentarios guardada.', 'success');
        } catch (err) {
          showToast(err.message, 'error', 6500);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Guardar redes'; }
        }
      });
      on('btnCloseVoiceModal', 'click', closeVoiceModal);
      on('btnCancelVoiceModal', 'click', closeVoiceModal);
      on('voiceModalBackdrop', 'click', (e) => {
        if (e.target === $('voiceModalBackdrop')) closeVoiceModal();
      });

      on('selVoiceProvider', 'change', syncVoiceModalFields);
      on('selVoiceModel', 'change', () => {
        const pKey = $('selVoiceProfile')?.value || 'calido_proactivo';
        if (VOICE_UI_PRESETS[pKey]) applyVoicePresetToSliders(pKey);
        syncVoiceModalFields();
      });
      on('selVoiceProfile', 'change', (e) => {
        if (VOICE_UI_PRESETS[e.target.value]) applyVoicePresetToSliders(e.target.value);
        syncVoiceModalFields();
      });
      ['rngVoiceStability', 'rngVoiceSpeed', 'rngVoiceStyle'].forEach((id) => {
        on(id, 'input', () => {
          if ($('selVoiceProfile')) $('selVoiceProfile').value = 'personalizado';
          syncVoiceSliderLabels();
        });
      });
      on('inpVoiceId', 'input', syncVoiceModalFields);
      on('selVoicePreset', 'change', (e) => {
        if (e.target.value && $('inpVoiceId')) {
          $('inpVoiceId').value = e.target.value;
          syncVoiceModalFields();
        }
      });
      on('btnClearVoiceId', 'click', () => {
        if ($('inpVoiceId')) $('inpVoiceId').value = '';
        if ($('selVoicePreset')) $('selVoicePreset').value = '';
        syncVoiceModalFields();
      });

      on('btnVpPlayToggle', 'click', () => {
        if (vpEngine.playing) {
          stopVpAudio(false);
        } else if (vpEngine.buffer) {
          startVpAudio();
        }
      });

      on('vpProgressTrack', 'click', (e) => {
        if (!vpEngine.buffer) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
        const targetSec = ratio * (vpEngine.buffer.duration || 0);
        startVpAudio(targetSec);
      });

      on('btnPreviewVoice', 'click', async () => {
        // Desbloquear AudioContext SINCRÓNICAMENTE dentro del toque del usuario (clave en Chrome Android e iOS Safari)
        const ctx = ensureAudioContextUnlocked();
        stopVpAudio(true);

        const btn = $('btnPreviewVoice');
        if (btn) { btn.disabled = true; btn.innerHTML = '<span>Generando...</span>'; }
        try {
          const response = await fetch('/api/arm/action', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-arm-key': state.key,
            },
            body: JSON.stringify({
              tenantSlug: state.tenant,
              action: 'preview_voice',
              rawAudio: true,
              ttsProvider: $('selVoiceProvider')?.value || 'elevenlabs',
              ttsVoice: $('inpVoiceId')?.value?.trim() || '',
              ttsModel: $('selVoiceModel')?.value || 'eleven_flash_v2_5',
              voiceProfile: $('selVoiceProfile')?.value || 'calido_proactivo',
              ttsStability: $('rngVoiceStability')?.value ?? '',
              ttsStyle: $('rngVoiceStyle')?.value ?? '',
              ttsSpeed: $('rngVoiceSpeed')?.value ?? '',
              ttsInstructions: $('inpVoiceInstructions')?.value?.trim() || '',
              sampleText: $('inpVoicePreviewText')?.value?.trim() || '',
            }),
          });

          const ct = String(response.headers.get('content-type') || '').toLowerCase();
          if (!response.ok || ct.includes('application/json')) {
            let errData = {};
            try { errData = await response.json(); } catch {}
            throw new Error(errData.error || `Error generando audio (HTTP ${response.status})`);
          }

          const arrayBuf = await response.arrayBuffer();
          if (!arrayBuf || arrayBuf.byteLength < 256) {
            throw new Error('El servidor devolvió un audio vacío. Verificá ELEVENLABS_API_KEY y Voice ID.');
          }

          const kb = Math.max(1, Math.round(arrayBuf.byteLength / 1024));
          const mdlHdr = response.headers.get('x-voice-model') || $('selVoiceModel')?.value || $('selVoiceProvider')?.value || 'TTS';
          const shortMdl = /multilingual/i.test(mdlHdr) ? 'Multilingual v2' : (/flash/i.test(mdlHdr) ? 'Flash v2.5' : mdlHdr);
          setText('vpMetaLabel', `MP3 · ${kb} KB · ${shortMdl}`);

          let playedViaWebAudio = false;
          if (ctx && typeof ctx.decodeAudioData === 'function') {
            try {
              const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
              vpEngine.buffer = decoded;
              vpEngine.offset = 0;
              toggleHidden('voicePreviewPlayer', true);
              toggleHidden('voicePlayerCard', false);
              updateVpUi(0, decoded.duration || 0, false);
              playedViaWebAudio = startVpAudio(0);
              if (playedViaWebAudio) {
                showToast(`Reproduciendo (${shortMdl} · ${kb} KB).`, 'success', 2600);
              }
            } catch {}
          }

          if (!playedViaWebAudio) {
            // Fallback seguro solo si el dispositivo no soporta Web Audio decodeAudioData
            const blob = new Blob([arrayBuf], { type: 'audio/mpeg' });
            if (state.previewAudioUrl) { try { URL.revokeObjectURL(state.previewAudioUrl); } catch {} }
            state.previewAudioUrl = URL.createObjectURL(blob);
            toggleHidden('voicePlayerCard', true);
            const player = $('voicePreviewPlayer');
            if (player) {
              player.src = state.previewAudioUrl;
              player.classList.remove('hidden');
              player.load();
              try { await player.play(); } catch { showToast('Audio listo: tocá Play para escucharlo.', 'info', 3500); }
            }
          }
        } catch (err) {
          showToast(err.message, 'error', 6500);
        } finally {
          if (btn) { btn.disabled = false; btn.innerHTML = `${ICONS.play}<span>Generar y escuchar</span>`; }
        }
      });

      on('voiceConfigForm', 'submit', async (e) => {
        e.preventDefault();
        const saveBtn = $('btnSaveVoice');
        const voiceVal = $('inpVoiceId') ? $('inpVoiceId').value.trim() : '';
        if (hasPlaceholderVoiceId(voiceVal)) {
          return showToast('Reemplazá el Voice ID de ejemplo o tocá "Usar global".', 'error');
        }
        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.textContent = 'Guardando...';
        }
        try {
          const res = await apiPost('/api/arm/action', {
            action: 'update_voice_config',
            voiceMode: $('selVoiceMode') ? $('selVoiceMode').value : 'off',
            ttsProvider: $('selVoiceProvider') ? $('selVoiceProvider').value : 'elevenlabs',
            ttsVoice: voiceVal,
            ttsModel: $('selVoiceModel') ? $('selVoiceModel').value : 'eleven_flash_v2_5',
            voiceProfile: $('selVoiceProfile') ? $('selVoiceProfile').value : 'calido_proactivo',
            ttsStability: $('rngVoiceStability') ? $('rngVoiceStability').value : '',
            ttsStyle: $('rngVoiceStyle') ? $('rngVoiceStyle').value : '',
            ttsSpeed: $('rngVoiceSpeed') ? $('rngVoiceSpeed').value : '',
            salesStyle: $('inpSalesStyle') ? $('inpSalesStyle').value.trim() : '',
            ttsInstructions: $('inpVoiceInstructions') ? $('inpVoiceInstructions').value.trim() : '',
          });
          state.voiceConfig = res.voice_config;
          updateVoiceButton();
          closeVoiceModal();
          showToast('Voz y perfil comercial guardados.', 'success');
        } catch (err) {
          showToast(err.message, 'error', 6500);
        } finally {
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Guardar';
          }
        }
      });

      // Modal Reseñas
      on('btnReviewConfig', 'click', openReviewModal);
      on('btnCloseReviewModal', 'click', closeReviewModal);
      on('btnCancelReviewModal', 'click', closeReviewModal);
      on('reviewModalBackdrop', 'click', (e) => {
        if (e.target === $('reviewModalBackdrop')) closeReviewModal();
      });
      on('inpReviewUrl', 'input', renderReviewPreview);
      on('inpReviewTemplate', 'input', renderReviewPreview);

      on('reviewConfigForm', 'submit', async (e) => {
        e.preventDefault();
        const btn = $('btnSaveReview');
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Guardando...';
        }
        try {
          const res = await apiPost('/api/arm/action', {
            action: 'update_review_config',
            googleReviewUrl: $('inpReviewUrl') ? $('inpReviewUrl').value.trim() : '',
            messageTemplate: $('inpReviewTemplate') ? $('inpReviewTemplate').value.trim() : '',
          });
          state.reviewConfig = res.review_config;
          await fetch('/api/arm/review-gate', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-arm-key': state.key,
              ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}),
            },
            body: JSON.stringify({
              enabled: Boolean($('chkAutoReviewEnabled')?.checked),
              cooldown_days: Number($('inpReviewCooldownDays')?.value || 60),
            }),
          }).catch(() => {});
          updateReviewHeaderButton();
          closeReviewModal();
          showToast('Reseñas y envío automático guardados.', 'success');
        } catch (err) {
          showToast(err.message, 'error', 6500);
        } finally {
          if (btn) {
            btn.disabled = false;
            btn.textContent = 'Guardar';
          }
        }
      });

      on('btnSendReview', 'click', async () => {
        if (!state.selectedId) return;
        const btn = $('btnSendReview');

        // Si en memoria local aparece vacío, refrescar del backend antes de abrir el modal
        if (!String(state.reviewConfig?.google_review_url || '').trim()) {
          if (btn) btn.disabled = true;
          try { await loadList(); } catch {} finally { if (btn) btn.disabled = false; }
        }

        if (!String(state.reviewConfig?.google_review_url || '').trim()) {
          showToast('Primero cargá el link de Google Reviews.', 'info');
          openReviewModal();
          return;
        }

        const isRedHandoff = state.selectedHandoff &&
          String(state.selectedHandoff.priority || '').toLowerCase() === 'rojo';
        if (isRedHandoff && !window.confirm('Esta conversación tiene una alerta urgente abierta. ¿Querés pedir reseña igual?')) {
          return;
        }

        if (state.selectedConv?.collected_slots?.review_requested_at &&
            !window.confirm('Ya se le envió el link de reseña a este cliente. ¿Reenviar?')) {
          return;
        }

        if (btn) btn.disabled = true;
        try {
          await runAction('send_review_request');
        } catch {} finally {
          if (btn) btn.disabled = false;
          updateChatReviewButton();
        }
      });

      // Modal Catálogo
      on('btnCatalogModal', 'click', openCatalogModal);
      on('btnCloseCatalogModal', 'click', closeCatalogModal);
      on('btnCancelCatalogModal', 'click', closeCatalogModal);
      on('catalogModalBackdrop', 'click', (e) => {
        if (e.target === $('catalogModalBackdrop')) closeCatalogModal();
      });
      on('btnDownloadCsvTpl', 'click', downloadCsvTemplate);
      on('btnPickCsvFile', 'click', () => {
        const inp = $('inpCsvFile');
        if (inp) inp.click();
      });
      on('btnScanCatalogPhoto', 'click', () => {
        const inp = $('inpCatalogPhoto');
        if (inp) inp.click();
      });
      on('inpCatalogPhoto', 'change', async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const btn = $('btnScanCatalogPhoto');
        const stEl = $('catalogOcrStatus');
        if (btn) { btn.disabled = true; btn.textContent = 'Leyendo foto...'; }
        if (stEl) {
          stEl.classList.remove('hidden');
          stEl.textContent = 'Analizando imagen con Gemini Vision para extraer servicios y precios...';
        }
        try {
          const { base64, mimeType } = await compressImageToBase64(file);
          const res = await fetch('/api/arm/catalog-ocr', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-arm-key': state.key,
              ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}),
            },
            body: JSON.stringify({ imageBase64: base64, mimeType }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);

          const ta = $('txtCatalogRaw');
          if (ta) {
            const existing = ta.value.trim();
            if (!existing) {
              ta.value = data.csvText;
            } else {
              const extraLines = String(data.csvText || '').split('\n').slice(1).filter(Boolean);
              ta.value = `${existing}\n${extraLines.join('\n')}`;
            }
          }
          renderCatalogPreview();
          const noteSuffix = data.notes ? ` · ${data.notes}` : '';
          if (stEl) {
            stEl.textContent = `Listo: se leyeron ${data.count} ítems de la foto${noteSuffix}. Revisalos abajo y tocá "Importar catálogo".`;
          }
          showToast(`Se leyeron ${data.count} ítems de la foto. Revisá y tocá Importar catálogo.`, 'success', 5500);
        } catch (err) {
          if (stEl) stEl.textContent = `Error: ${err.message}`;
          showToast(err.message, 'error', 6500);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Leer foto de lista'; }
        }
      });
      on('inpCsvFile', 'change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        if ($('txtCatalogRaw')) $('txtCatalogRaw').value = await file.text();
        renderCatalogPreview();
        e.target.value = '';
      });
      on('txtCatalogRaw', 'input', renderCatalogPreview);
      on('btnSaveKatuItem', 'click', saveSingleKatuTrainingItem);
      on('btnResetKatuItem', 'click', resetKatuTrainerForm);

      on('catalogImportForm', 'submit', async (e) => {
        e.preventDefault();
        if (state.parsedCatalog.length === 0) return;
        const btn = $('btnImportCatalog');
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Importando...';
        }
        try {
          const res = await apiPost('/api/arm/action', {
            action: 'import_catalog',
            items: state.parsedCatalog,
            deactivateMissing: Boolean($('chkDeactivateMissing') && $('chkDeactivateMissing').checked),
          });
          showToast(`Catálogo: ${res.created} nuevos, ${res.updated} actualizados.`, 'success');
          if ($('txtCatalogRaw')) $('txtCatalogRaw').value = '';
          renderCatalogPreview();
          await openCatalogModal();
        } catch (err) {
          showToast(err.message, 'error', 7000);
        } finally {
          if (btn) {
            btn.disabled = state.parsedCatalog.length === 0;
            btn.textContent = 'Importar catálogo';
          }
        }
      });

      document.addEventListener('keydown', (e) => {
        const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
        if (!inField && e.key === '/') {
          e.preventDefault();
          $('searchInput')?.focus();
          return;
        }
        if (!inField && e.key === '[') {
          e.preventDefault();
          toggleNavSidebar();
          return;
        }
        if (!inField && e.key.toLowerCase() === 'i' && state.selectedId) {
          e.preventDefault();
          if ($('contactDrawerBackdrop')?.classList.contains('open')) closeContactDrawer();
          else openContactDrawer();
          return;
        }
        if (e.key === 'Escape') {
          closeMoreMenu();
          closeMobileNavDrawer();
          closeContactDrawer();
          if ($('demoModalBackdrop') && !$('demoModalBackdrop').classList.contains('hidden')) closeDemoModal();
          if ($('voiceModalBackdrop') && !$('voiceModalBackdrop').classList.contains('hidden')) closeVoiceModal();
          if ($('socialModalBackdrop') && !$('socialModalBackdrop').classList.contains('hidden')) closeSocialModal();
          if ($('reviewModalBackdrop') && !$('reviewModalBackdrop').classList.contains('hidden')) closeReviewModal();
          if ($('catalogModalBackdrop') && !$('catalogModalBackdrop').classList.contains('hidden')) closeCatalogModal();
        }
      });

      on('btnBackMobile', 'click', closeMobileChat);
      on('btnPause', 'click', () => runAction('pause_bot').catch(() => {}));
      on('btnResume', 'click', () => runAction('resume_bot').catch(() => {}));
      on('btnArchive', 'click', () => {
        const mode = $('btnArchive')?.dataset?.mode || 'archive';
        runAction(mode === 'unarchive' ? 'unarchive_chat' : 'archive_chat').catch(() => {});
      });

      on('searchInput', 'input', (e) => {
        state.search = e.target.value.trim();
        renderList();
      });

      const quickReplies = $('quickReplies');
      if (quickReplies) {
        quickReplies.querySelectorAll('.qr-chip').forEach((chip) => {
          chip.addEventListener('click', () => {
            const input = $('replyInput');
            if (!input) return;
            input.value = chip.dataset.text || '';
            autoResizeComposer();
            input.focus();
          });
        });
      }

      on('replyInput', 'input', autoResizeComposer);
      on('replyInput', 'keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          const form = $('replyForm');
          if (form) form.requestSubmit();
        }
      });

      on('replyForm', 'submit', async (e) => {
        e.preventDefault();
        const input = $('replyInput');
        if (!input) return;
        const text = input.value.trim();
        if (!text) return;

        input.value = '';
        autoResizeComposer();
        const sendBtn = $('btnSend');
        if (sendBtn) sendBtn.disabled = true;
        const tempEl = appendOptimisticBubble(text);

        try {
          await runAction('send_reply', { text });
        } catch {
          if (tempEl) tempEl.remove();
          input.value = text;
          autoResizeComposer();
        } finally {
          if (sendBtn) sendBtn.disabled = false;
        }
      });

      document.querySelectorAll('.ch-tab[data-ch]').forEach((b) => {
        b.addEventListener('click', () => {
          document.querySelectorAll('.ch-tab[data-ch]').forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
          state.channelFilter = b.dataset.ch;
          renderList();
        });
      });

      document.querySelectorAll('.tab[data-filter]').forEach((t) => {
        t.addEventListener('click', () => {
          document.querySelectorAll('.tab[data-filter]').forEach((x) => x.classList.remove('active'));
          t.classList.add('active');
          state.filter = t.dataset.filter;
          moveInboxTabIndicator();
          renderList();
        });
      });
      window.addEventListener('resize', moveInboxTabIndicator);

      if (state.key) {
        if ($('inpKey')) $('inpKey').value = state.key;
        if ($('inpTenant')) $('inpTenant').value = state.tenant;
        if ($('inpOperator')) $('inpOperator').value = state.operator;
        enterApp();
      }
    } catch (err) {
      showBootError(err);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
