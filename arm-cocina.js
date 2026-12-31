(function () {
  function storageGet(key, fallback = '') {
    try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
  }
  function storageSet(key, value) {
    try { localStorage.setItem(key, value); } catch {}
  }

  const $ = (id) => document.getElementById(id);
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  const setText = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
  const toggleHidden = (id, hide) => { const el = $(id); if (el) el.classList.toggle('hidden', Boolean(hide)); };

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

  const SVG = {
    close: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    check: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    clock: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    shield: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    bell: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
    receipt: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z"/><path d="M8 7h8"/><path d="M8 11h8"/></svg>',
    star: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
  };

  const state = {
    navCollapsed: storageGet('arm_nav_collapsed', '0') === '1',
    key: storageGet('arm_panel_key', ''),
    tenant: storageGet('arm_tenant_slug', 'corralon-piloto-sur'),
    theme: document.documentElement.getAttribute('data-theme') || storageGet('arm_theme', 'dark'),
    soundOn: storageGet('arm_kitchen_sound', '0') === '1',
    autoPrint: storageGet('arm_kitchen_autoprint', '0') === '1',
    paperWidth: storageGet('arm_paper_width', '80'),
    mobileCol: 'kitchen',
    tenantMeta: null,
    orders: [],
    salonCalls: [],
    knownIds: new Set(),
    knownProofIds: new Set(),
    knownCallIds: new Set(),
    initialized: false,
    timer: null,
    lastFollowupSweepAt: 0,
    audioCtx: null,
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
  }

  function showToast(msg, type = 'info', ttl = 4000) {
    if (!msg) return;
    const gate = $('authGate');
    if (gate && !gate.classList.contains('hidden') && type === 'error') {
      const errEl = $('authError');
      if (errEl) { errEl.textContent = msg; errEl.classList.remove('hidden'); }
      return;
    }
    const stack = $('toastStack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="btn-ghost btn-sm" style="padding:2px 5px;">${SVG.close}</button>`;
    el.querySelector('button')?.addEventListener('click', () => el.remove());
    stack.appendChild(el);
    if (ttl > 0) setTimeout(() => { if (el.isConnected) el.remove(); }, ttl);
  }

  function fmtMoney(n, currency = 'ARS') {
    const val = Number(n);
    if (!Number.isFinite(val)) return '$0';
    const hasDec = Math.abs(val % 1) > 0.001;
    const str = val.toLocaleString('es-AR', {
      minimumFractionDigits: hasDec ? 2 : 0,
      maximumFractionDigits: hasDec ? 2 : 0,
    });
    return currency === 'USD' ? `USD ${str}` : `$${str}`;
  }

  function fmtElapsed(iso) {
    const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
    if (mins < 1) return { label: '0 min', cls: 'ok', mins: 0 };
    if (mins < 60) return { label: `${mins} min`, cls: mins >= 25 ? 'late' : (mins >= 15 ? 'warn' : 'ok'), mins };
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return { label: `${h}h ${m}m`, cls: 'late', mins };
  }

  function parseEtaTag(notes) {
    const m = String(notes || '').match(/\[ETA:(\d{1,3})m\|(\d{2}:\d{2})\]/);
    return m ? { mins: Number(m[1]), clock: m[2] } : null;
  }

  function renderSalonCallsBanner() {
    const appBody = $('kdsMainContent') || $('appBody');
    if (!appBody) return;
    let bar = $('salonCallsBanner');
    const calls = state.salonCalls || [];
    if (!calls.length) {
      if (bar) bar.remove();
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'salonCallsBanner';
      bar.className = 'salon-call-bar';
      appBody.insertBefore(bar, appBody.firstChild);
    }
    bar.innerHTML = calls.map((c) => {
      const isBill = c.type === 'bill';
      const el = fmtElapsed(c.created_at);
      return `
        <div style="background:${isBill ? 'rgba(245,158,11,0.16)' : 'rgba(59,130,246,0.16)'};border:1px solid ${isBill ? 'rgba(245,158,11,0.55)' : 'rgba(59,130,246,0.55)'};border-radius:10px;padding:9px 12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div style="font-size:13px;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            ${isBill ? SVG.receipt : SVG.bell}<span>Mesa ${esc(c.mesa)} · <span style="font-weight:600;">${esc(c.reason)}</span>
            <span style="font-size:11.5px;opacity:0.75;margin-left:6px;">(${esc(el.label)})</span>
          </div>
          <button type="button" class="btn-emerald btn-sm resolve-salon-btn" data-call="${esc(c.id)}">${SVG.check}<span>Atendido</span></button>
        </div>
      `;
    }).join('');
    bar.querySelectorAll('.resolve-salon-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          await apiPost('/api/arm/orders', { action: 'resolve_salon_call', call_id: b.dataset.call });
          state.salonCalls = state.salonCalls.filter((x) => x.id !== b.dataset.call);
          renderSalonCallsBanner();
          showToast('Llamado de salón marcado como atendido.', 'success');
        } catch (err) {
          showToast(err.message, 'error');
          b.disabled = false;
        }
      });
    });
  }

  function fmtDateTime(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleString('es-AR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  // Timbre nativo con Web Audio API (sin depender de MP3 externos)
  function playChime(urgent = false) {
    if (!state.soundOn) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!state.audioCtx) state.audioCtx = new AudioCtx();
      if (state.audioCtx.state === 'suspended') state.audioCtx.resume();

      const now = state.audioCtx.currentTime;
      const notes = urgent ? [880, 1174, 880] : [659, 880];
      notes.forEach((freq, idx) => {
        const osc = state.audioCtx.createOscillator();
        const gain = state.audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.16);
        gain.gain.setValueAtTime(0.001, now + idx * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.22, now + idx * 0.16 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.34);
        osc.connect(gain);
        gain.connect(state.audioCtx.destination);
        osc.start(now + idx * 0.16);
        osc.stop(now + idx * 0.16 + 0.36);
      });
    } catch {}
  }


  function applyCocinaNavCollapsed(collapsed, persist = true) {
    state.navCollapsed = Boolean(collapsed);
    const bodyEl = $('appBody');
    if (bodyEl) bodyEl.classList.toggle('nav-collapsed', state.navCollapsed);
    if (persist) storageSet('arm_nav_collapsed', state.navCollapsed ? '1' : '0');
    const colBtn = $('btnNavCollapseDesktop');
    if (colBtn) colBtn.setAttribute('data-tip', state.navCollapsed ? 'Expandir barra ([)' : 'Colapsar menú ([)');
  }
  function openMobileCocinaNav() {
    $('cocinaNavSidebar')?.classList.add('open-mobile');
    $('navMobileBackdrop')?.classList.add('open');
  }
  function closeMobileCocinaNav() {
    $('cocinaNavSidebar')?.classList.remove('open-mobile');
    $('navMobileBackdrop')?.classList.remove('open');
  }
  function toggleCocinaNav() {
    if (window.innerWidth <= 860) {
      if ($('cocinaNavSidebar')?.classList.contains('open-mobile')) closeMobileCocinaNav();
      else openMobileCocinaNav();
    } else {
      applyCocinaNavCollapsed(!state.navCollapsed, true);
    }
  }

  function updateControlButtons() {
    const soundBtn = $('btnSoundToggle');
    if (soundBtn) soundBtn.classList.toggle('btn-active', state.soundOn);
    setText('soundLabel', state.soundOn ? 'Timbre ON' : 'Timbre OFF');

    const printBtn = $('btnAutoPrint');
    if (printBtn) printBtn.classList.toggle('btn-active', state.autoPrint);
    setText('autoPrintLabel', state.autoPrint ? 'Auto-Print ON' : 'Auto-Print OFF');

    const sel = $('selPaperWidth');
    if (sel) sel.value = state.paperWidth;
    const sp = $('navKdsSoundPill');
    if (sp) { sp.textContent = state.soundOn ? 'ON' : 'OFF'; sp.classList.toggle('on', state.soundOn); }
    const pp = $('navKdsPrintPill');
    if (pp) { pp.textContent = state.autoPrint ? 'ON' : 'OFF'; pp.classList.toggle('on', state.autoPrint); }
  }

  function applyMobileColumnVisibility() {
    document.querySelectorAll('.col[data-col]').forEach((col) => {
      col.classList.toggle('mobile-hidden', col.dataset.col !== state.mobileCol);
    });
    document.querySelectorAll('.mtab[data-col]').forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.col === state.mobileCol);
    });
  }

  async function apiRequest(path, options = {}) {
    const res = await fetch(path, options);
    const raw = await res.text();
    let data = null;
    try { data = raw ? JSON.parse(raw) : {}; } catch {
      throw new Error(`Respuesta inválida en ${path} (HTTP ${res.status})`);
    }
    if (!res.ok || !data.ok) {
      const err = new Error(data.error || `Error HTTP ${res.status}`);
      err.code = data.code || '';
      err.tenantName = data.tenant_name || '';
      throw err;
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

  // Render y disparo de impresión térmica (80mm / 58mm)
  function printOrderTicket(order) {
    const box = $('thermalTicket');
    if (!box || !order) return;

    box.className = state.paperWidth === '58' ? 'width-58' : '';
    const isPickup = order.fulfillment_type === 'pickup';
    const isTable = order.fulfillment_type === 'table';
    const banner = isPickup ? 'RETIRO EN LOCAL' : (order.fulfillment_type === 'table' ? `MESA ${order.table_number || 'SALÓN'}` : 'DELIVERY');

    const itemsArr = Array.isArray(order.items) && order.items.length > 0 ? order.items : [];
    const itemsHtml = itemsArr.length > 0
      ? itemsArr.map((it) => `
          <div class="tk-item">
            <div class="tk-row">
              <span class="tk-bold">${esc(it.qty || 1)}x ${esc(it.name || '')}</span>
              <span>${it.line_total ? esc(fmtMoney(it.line_total, order.currency)) : ''}</span>
            </div>
            ${it.notes ? `<div>  * ${esc(it.notes)}</div>` : ''}
          </div>
        `).join('')
      : `<div class="tk-item tk-bold">${esc(order.items_summary || '')}</div>`;

    const cashWith = Number(order.payment_cash_with);
    const total = Number(order.total_amount || 0);
    const changeHtml = order.payment_method === 'efectivo' && Number.isFinite(cashWith) && cashWith > total
      ? `<div class="tk-row tk-bold"><span>Abona con:</span><span>${esc(fmtMoney(cashWith, order.currency))}</span></div>
         <div class="tk-row tk-bold"><span>LLEVAR VUELTO:</span><span>${esc(fmtMoney(cashWith - total, order.currency))}</span></div>`
      : '';

    const payBadge = order.payment_status === 'paid'
      ? 'PAGADO'
      : (order.payment_status === 'cash_on_delivery' ? 'COBRAR EN EFECTIVO' : 'PAGO PENDIENTE');

    box.innerHTML = `
      <div class="tk-center tk-bold">${esc(state.tenantMeta?.name || state.tenant)}</div>
      <div class="tk-center tk-big">COMANDA #${esc(order.order_number)}</div>
      <div class="tk-center">${esc(fmtDateTime(order.created_at))}</div>
      <div class="tk-banner">${banner}</div>
      <div><b>Cliente:</b> ${esc(order.customer_name || 'Sin nombre')}</div>
      ${order.customer_phone ? `<div><b>Tel:</b> ${esc(order.customer_phone)}</div>` : ''}
      ${order.delivery_address ? `<div><b>Dir:</b> ${esc(order.delivery_address)}</div>` : ''}
      <div class="tk-sep"></div>
      ${itemsHtml}
      ${order.notes ? `<div class="tk-sep"></div><div class="tk-bold">NOTAS: ${esc(order.notes)}</div>` : ''}
      <div class="tk-sep"></div>
      ${Number(order.shipping_cost) > 0 ? `<div class="tk-row"><span>Envío:</span><span>${esc(fmtMoney(order.shipping_cost, order.currency))}</span></div>` : ''}
      <div class="tk-row tk-big"><span>TOTAL</span><span>${esc(fmtMoney(total, order.currency))}</span></div>
      <div class="tk-row"><span>Pago (${esc(order.payment_method)}):</span><span class="tk-bold">${payBadge}</span></div>
      ${changeHtml}
      <div class="tk-sep"></div>
      <div class="tk-center">EskalApp ARM · Comanda automática</div>
    `;

    apiPost('/api/arm/orders', { action: 'mark_printed', orderId: order.id }).catch(() => {});
    setTimeout(() => window.print(), 80);
  }

  function paymentLabel(order) {
    const methodMap = {
      efectivo: 'Efectivo',
      transferencia: 'Transferencia',
      mercadopago: 'Mercado Pago',
      tarjeta: 'Tarjeta',
      otro: 'Otro',
    };
    const m = methodMap[order.payment_method] || order.payment_method || 'Pago';
    if (order.payment_status === 'paid') return { text: `${m} · Pagado`, cls: 'badge-emerald' };
    if (order.payment_status === 'proof_sent') return { text: 'Comprobante recibido', cls: 'badge-amber' };
    if (order.payment_status === 'cash_on_delivery') return { text: `${m} · Cobrar`, cls: 'badge-blue' };
    if (order.payment_status === 'rejected') return { text: `${m} · Rechazado`, cls: 'badge-rose' };
    return { text: `${m} · Pendiente`, cls: 'badge-amber' };
  }

  function buildCardHtml(order) {
    const elapsed = fmtElapsed(order.created_at);
    const isOpen = ['pending_payment', 'fraud_review', 'kitchen', 'ready', 'out_for_delivery'].includes(order.order_status);
    const isPickup = order.fulfillment_type === 'pickup';
    const isTable = order.fulfillment_type === 'table';
    const pay = paymentLabel(order);

    const itemsArr = Array.isArray(order.items) && order.items.length > 0 ? order.items : [];
    const itemsHtml = itemsArr.length > 0
      ? itemsArr.map((it) => `
          <div>
            <div class="item-line">
              <span><span class="item-qty">${esc(it.qty || 1)}x</span>${esc(it.name || '')}</span>
              ${it.line_total ? `<span>${esc(fmtMoney(it.line_total, order.currency))}</span>` : ''}
            </div>
            ${it.notes ? `<div class="item-note">${esc(it.notes)}</div>` : ''}
          </div>
        `).join('')
      : `<div>${esc(order.items_summary || 'Sin detalle')}</div>`;

    const cashWith = Number(order.payment_cash_with);
    const total = Number(order.total_amount || 0);
    const changeHtml = order.payment_method === 'efectivo' && Number.isFinite(cashWith) && cashWith > total && total > 0
      ? `<div class="cash-change">Abona con ${esc(fmtMoney(cashWith, order.currency))} · Llevar ${esc(fmtMoney(cashWith - total, order.currency))} de vuelto</div>`
      : '';

    const hasReviewUrl = Boolean(String(state.tenantMeta?.review_config?.google_review_url || '').trim());

    let actionsHtml = '';
    if (order.order_status === 'fraud_review') {
      actionsHtml = `
        <button type="button" class="btn-emerald btn-sm grow act-btn" data-act="approve_payment_and_kitchen" data-id="${esc(order.id)}">${SVG.check}<span>Aprobar → Cocina</span></button>
        <button type="button" class="btn-rose btn-sm act-btn" data-act="discard_order" data-id="${esc(order.id)}" title="Rechazar y cancelar sin mandar a cocina">Descartar</button>
        <button type="button" class="btn-ghost btn-sm act-btn" data-act="delete_order" data-id="${esc(order.id)}" title="Eliminar comanda definitivamente">Eliminar</button>
      `;
    } else if (order.order_status === 'pending_payment') {
      actionsHtml = `
        <button type="button" class="btn-emerald btn-sm grow act-btn" data-act="approve_payment_and_kitchen" data-id="${esc(order.id)}">Aprobar pago → Cocina</button>
        <button type="button" class="btn-rose btn-sm act-btn" data-act="discard_order" data-id="${esc(order.id)}" title="Descartar pedido impago para que no entre a cocina">Descartar</button>
        <button type="button" class="btn-ghost btn-sm act-btn" data-act="delete_order" data-id="${esc(order.id)}" title="Eliminar comanda definitivamente">Eliminar</button>
      `;
    } else if (order.order_status === 'kitchen') {
      const nextAct = (isPickup || isTable) ? 'ready' : 'out_for_delivery';
      const nextLabel = isTable
        ? (order.table_number ? `Mesa ${esc(order.table_number)} lista / Despachar` : 'Listo / Despachado')
        : (isPickup ? 'Listo p/ retirar' : 'Salió delivery');
      const curEta = parseEtaTag(order.notes);
      actionsHtml = `
        <div style="width:100%;display:flex;gap:5px;align-items:center;margin-bottom:4px;flex-wrap:wrap;">
          <span style="font-size:11px;opacity:0.75;">Demora:</span>
          ${[15, 25, 40].map((m) => `<button type="button" class="btn-sm eta-btn ${curEta?.mins === m ? 'btn-emerald' : 'btn-ghost'}" data-id="${esc(order.id)}" data-mins="${m}" style="padding:3px 8px;font-size:11px;border:1px solid var(--border);">${m}m</button>`).join('')}
          ${curEta ? `<span style="font-size:11px;color:var(--emerald-ink);font-weight:700;margin-left:auto;">Sale ~${esc(curEta.clock)}</span>` : ''}
        </div>
        <button type="button" class="btn-blue btn-sm grow act-btn" data-act="${nextAct}" data-id="${esc(order.id)}">${nextLabel}</button>
        <button type="button" class="btn-sm print-btn" data-id="${esc(order.id)}" title="Imprimir ticket térmico">Imprimir</button>
        <button type="button" class="btn-rose btn-sm act-btn" data-act="discard_order" data-id="${esc(order.id)}" title="Descartar / cancelar comanda">Descartar</button>
        <button type="button" class="btn-ghost btn-sm act-btn" data-act="delete_order" data-id="${esc(order.id)}" title="Eliminar comanda">Eliminar</button>
      `;
    } else if (order.order_status === 'ready' || order.order_status === 'out_for_delivery') {
      const doneLbl = isTable ? 'Servido en mesa' : 'Entregado';
      const checkinSent = order.notified_status === 'checkin_sent' || order.notified_status === 'review_sent';
      actionsHtml = `
        <button type="button" class="btn-emerald btn-sm grow act-btn" data-act="delivered" data-id="${esc(order.id)}">${doneLbl}</button>
        ${isTable && order.customer_phone && !checkinSent
          ? `<button type="button" class="btn-blue btn-sm act-btn" data-act="table_checkin" data-id="${esc(order.id)}" title="Preguntar por WhatsApp si está todo bien y ofrecer carta">¿Todo bien?</button>`
          : ''}
        ${hasReviewUrl && order.customer_phone
          ? `<button type="button" class="btn-amber btn-sm act-btn" data-act="delivered_review" data-id="${esc(order.id)}" title="Cerrar y pedir reseña en Google">${SVG.star}<span>Reseña</span></button>`
          : ''}
        <button type="button" class="btn-sm print-btn" data-id="${esc(order.id)}">Ticket</button>
        <button type="button" class="btn-ghost btn-sm act-btn" data-act="delete_order" data-id="${esc(order.id)}" title="Eliminar comanda">Eliminar</button>
      `;
    } else {
      actionsHtml = `
        <button type="button" class="btn-ghost btn-sm print-btn" data-id="${esc(order.id)}">Reimprimir ticket</button>
        <button type="button" class="btn-rose btn-sm act-btn" data-act="delete_order" data-id="${esc(order.id)}" title="Eliminar comanda definitivamente">Eliminar</button>
      `;
    }

    const cardClasses = [
      'order-card',
      (order.order_status === 'fraud_review' || (order.payment_status === 'proof_sent' && order.order_status === 'pending_payment')) ? 'proof-alert' : '',
      isOpen && elapsed.cls === 'late' ? 'delayed' : '',
    ].filter(Boolean).join(' ');

    return `
      <article class="${cardClasses}">
        <div class="card-top">
          <span class="order-num">
            #${esc(order.order_number)}
            ${order.printed_at ? '<span class="badge">Impreso</span>' : ''}
          </span>
          <span class="elapsed ${isOpen ? elapsed.cls : ''}" ${isOpen ? `style="display:inline-flex;align-items:center;gap:4px;font-weight:700;padding:2px 8px;border-radius:999px;background:${elapsed.cls === 'late' ? 'rgba(244,63,94,0.22)' : (elapsed.cls === 'warn' ? 'rgba(245,158,11,0.22)' : 'rgba(16,185,129,0.20)')};color:${elapsed.cls === 'late' ? '#fda4af' : (elapsed.cls === 'warn' ? '#fcd34d' : '#6ee7b7')};"` : ''}>${isOpen ? `${SVG.clock}<span>${esc(elapsed.label)}</span>` : esc(fmtDateTime(order.created_at))}</span>
        </div>

        <div class="badges-row">
          <span class="badge ${isPickup ? 'badge-blue' : ''}">${isPickup ? 'Retira en local' : (order.fulfillment_type === 'table' ? `Mesa ${esc(order.table_number || '')}`.trim() : 'Delivery')}</span>
          <span class="badge ${pay.cls}">${esc(pay.text)}</span>
          ${order.order_status === 'fraud_review' ? '<span class="badge badge-rose">${SVG.shield}<span>Retenido Antifraude</span></span>' : ''}
          ${order.order_status === 'cancelled' ? '<span class="badge badge-rose">Descartado</span>' : ''}
        </div>
        ${order.order_status === 'fraud_review' && Array.isArray(order.fraud_reasons) && order.fraud_reasons.length
          ? `<div class="cash-change" style="color:var(--rose-ink);">${SVG.shield}<span>${esc(order.fraud_reasons.join(' · '))}</span></div>`
          : ''}

        <div class="items-box">
          ${itemsHtml}
          ${order.notes && order.notes.replace(/\s*·?\s*\[ETA:[^\]]+\]/g, '').trim() ? `<div class="item-note">Nota: ${esc(order.notes.replace(/\s*·?\s*\[ETA:[^\]]+\]/g, '').trim())}</div>` : ''}
        </div>

        <div class="meta-block">
          <div class="meta-row">
            <span>${esc(order.customer_name || 'Cliente')}</span>
            <span>${esc(order.customer_phone || '')}</span>
          </div>
          ${order.delivery_address ? `<div class="meta-row"><strong>${esc(order.delivery_address)}</strong></div>` : ''}
          ${Number(order.shipping_cost) > 0 ? `<div class="meta-row"><span>Envío</span><span>${esc(fmtMoney(order.shipping_cost, order.currency))}</span></div>` : ''}
          <div class="total-row">
            <span>Total</span>
            <span>${esc(fmtMoney(total, order.currency))}</span>
          </div>
          ${changeHtml}
        </div>

        <div class="card-actions">${actionsHtml}</div>
      </article>
    `;
  }

  function renderBoard(stats) {
    const pending = state.orders.filter((o) => o.order_status === 'pending_payment' || o.order_status === 'fraud_review');
    const kitchen = state.orders.filter((o) => o.order_status === 'kitchen');
    const out = state.orders.filter((o) => o.order_status === 'ready' || o.order_status === 'out_for_delivery');
    const done = state.orders.filter((o) => o.order_status === 'delivered' || o.order_status === 'cancelled');

    setText('stPending', String(pending.length));
    setText('stKitchen', String(kitchen.length));
    setText('navKdsKitchenPill', String(kitchen.length));
    setText('stOut', String(out.length));
    setText('stSales', fmtMoney(stats?.total_sales_today || 0));
    setText(
      'stSalesBreakdown',
      `Efec ${fmtMoney(stats?.cash_today || 0)} · Transf ${fmtMoney(stats?.transfer_today || 0)}`
    );

    setText('cntPending', String(pending.length));
    setText('cntKitchen', String(kitchen.length));
    setText('cntOut', String(out.length));
    setText('cntDone', String(done.length));

    setText('mtPending', String(pending.length));
    setText('mtKitchen', String(kitchen.length));
    setText('mtOut', String(out.length));
    setText('mtDone', String(done.length));

    const fillCol = (id, list, emptyText) => {
      const el = $(id);
      if (!el) return;
      el.innerHTML = list.length
        ? list.map((ord) => {
            try { return buildCardHtml(ord); }
            catch (e) { return `<div class="col-empty">Error mostrando comanda #${esc(ord?.order_number || '')}: ${esc(e?.message || '')}</div>`; }
          }).join('')
        : `<div class="col-empty">${emptyText}</div>`;
    };

    fillCol('colPending', pending, 'Sin pagos pendientes de validar.');
    fillCol('colKitchen', kitchen, 'Cocina libre por ahora.');
    fillCol('colOut', out, 'Sin envíos ni retiros pendientes.');
    fillCol('colDone', done, 'Todavía no hay entregas cerradas hoy.');

    document.querySelectorAll('.print-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const order = state.orders.find((o) => o.id === btn.dataset.id);
        if (order) printOrderTicket(order);
      });
    });

    document.querySelectorAll('.act-btn').forEach((btn) => {
      btn.addEventListener('click', () => handleOrderAction(btn, btn.dataset.id, btn.dataset.act));
    });

    document.querySelectorAll('.eta-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mins = Number(btn.dataset.mins || 25);
        btn.disabled = true;
        try {
          const res = await apiPost('/api/arm/orders', {
            action: 'set_order_eta',
            orderId: btn.dataset.id,
            eta_minutes: mins,
            notifyCustomer: true,
          });
          showToast(`Demora fijada en ${mins} min (listo aprox. ${res.eta_ready_at || ''}).`, 'success');
          await loadOrders();
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      });
    });

    renderSalonCallsBanner();
  }

  async function handleOrderAction(btn, orderId, act) {
    if (act === 'cancel' && !window.confirm('¿Cancelar este pedido y avisar al cliente?')) return;
    if (act === 'discard_order' && !window.confirm('¿Descartar esta comanda para que no se prepare en cocina?')) return;
    if (act === 'delete_order' && !window.confirm('¿Eliminar definitivamente esta comanda de la base de datos?')) return;

    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '...';

    try {
      let payload = null;
      if (act === 'approve_payment_and_kitchen') {
        payload = { action: 'approve_payment_and_kitchen', orderId, notifyCustomer: true };
      } else if (act === 'discard_order') {
        payload = { action: 'discard_order', orderId, notifyCustomer: false };
      } else if (act === 'delete_order') {
        payload = { action: 'delete_order', orderId };
      } else if (act === 'table_checkin') {
        payload = { action: 'table_checkin', orderId };
      } else if (act === 'delivered_review') {
        payload = { action: 'update_status', orderId, order_status: 'delivered', notifyCustomer: true, includeReview: true };
      } else if (act === 'cancel') {
        payload = { action: 'update_status', orderId, order_status: 'cancelled', notifyCustomer: true };
      } else {
        payload = { action: 'update_status', orderId, order_status: act, notifyCustomer: true };
      }

      const res = await apiPost('/api/arm/orders', payload);
      if (act === 'delete_order') {
        showToast('Comanda eliminada definitivamente.', 'info');
      } else if (act === 'discard_order') {
        showToast('Comanda descartada (no se enviará a cocina).', 'info');
      } else if (res.notifyError) {
        showToast(`Pedido actualizado (aviso WA: ${res.notifyError})`, 'info', 5000);
      } else if (act === 'approve_payment_and_kitchen') {
        showToast(`Aprobado — Comanda #${res.order?.order_number || ''} enviada a cocina.`, 'success');
        if (state.autoPrint && res.order && !res.order.printed_at) printOrderTicket(res.order);
      } else if (act === 'table_checkin') {
        showToast(res.notified ? 'Se preguntó por WhatsApp si está todo bien y se ofreció la carta.' : 'La mesa no tiene WhatsApp vinculado.', res.notified ? 'success' : 'info');
      } else if (act === 'delivered_review') {
        showToast('Entregado + link de reseña enviado por WhatsApp.', 'success');
      } else {
        showToast(res.notified ? 'Estado actualizado y cliente avisado por WhatsApp.' : 'Estado actualizado.', 'success');
      }

      await loadOrders();
    } catch (err) {
      showToast(err.message, 'error', 6000);
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  async function loadOrders() {
    const data = await apiGet(`/api/arm/orders?tenantSlug=${encodeURIComponent(state.tenant)}&scope=today`);
    state.tenantMeta = data.tenant || null;
    state.orders = data.orders || [];
    state.salonCalls = data.salon_calls || [];
    setText('tenantTitle', `${data.tenant?.name || state.tenant} · Comandas`);

    if (state.initialized) {
      let hasNewOrder = false;
      let hasNewProof = false;
      let orderToAutoPrint = null;

      for (const o of state.orders) {
        if (!state.knownIds.has(o.id)) {
          state.knownIds.add(o.id);
          if (o.order_status === 'fraud_review') { hasNewProof = true; }
          if (['pending_payment', 'kitchen'].includes(o.order_status)) {
            hasNewOrder = true;
            if (o.order_status === 'kitchen' && !o.printed_at && !orderToAutoPrint) {
              orderToAutoPrint = o;
            }
          }
        }
        if (o.payment_status === 'proof_sent' && !state.knownProofIds.has(o.id)) {
          state.knownProofIds.add(o.id);
          hasNewProof = true;
        }
      }

      let hasNewSalonCall = false;
      for (const sc of state.salonCalls) {
        if (!state.knownCallIds.has(sc.id)) {
          state.knownCallIds.add(sc.id);
          hasNewSalonCall = true;
        }
      }

      if (hasNewProof) {
        playChime(true);
        showToast('Llegó un comprobante de transferencia para validar.', 'info', 5000);
      } else if (hasNewSalonCall) {
        playChime(true);
        showToast('Llamado de salón: una mesa solicita al mozo o la cuenta.', 'info', 5500);
      } else if (hasNewOrder) {
        playChime(false);
        showToast('Entró una nueva comanda.', 'success', 4000);
      }

      if (state.autoPrint && orderToAutoPrint) {
        printOrderTicket(orderToAutoPrint);
      }
    } else {
      state.orders.forEach((o) => {
        state.knownIds.add(o.id);
        if (o.payment_status === 'proof_sent') state.knownProofIds.add(o.id);
      });
      state.salonCalls.forEach((sc) => state.knownCallIds.add(sc.id));
      state.initialized = true;
    }

    renderBoard(data.stats);
  }

  async function enterApp() {
    const btn = $('btnLogin');
    if (btn) { btn.disabled = true; btn.textContent = 'Conectando...'; }
    const errEl = $('authError');
    if (errEl) errEl.classList.add('hidden');

    try {
      await loadOrders();
      storageSet('arm_panel_key', state.key);
      storageSet('arm_tenant_slug', state.tenant);

      toggleHidden('authGate', true);
      toggleHidden('appBody', false);
      toggleHidden('liveDot', false);
      toggleHidden('btnToggleNavSidebar', false);
      applyCocinaNavCollapsed(state.navCollapsed, false);
      toggleHidden('btnNewManual', false);
      toggleHidden('btnSoundToggle', false);
      toggleHidden('btnAutoPrint', false);
      toggleHidden('selPaperWidth', false);

      applyMobileColumnVisibility();
      updateControlButtons();

      if (state.timer) clearInterval(state.timer);
      state.timer = setInterval(() => {
        if (!document.hidden) {
          loadOrders().catch(() => {});
          if (Date.now() - state.lastFollowupSweepAt >= 60000) {
            state.lastFollowupSweepAt = Date.now();
            apiPost('/api/arm/orders', { action: 'run_table_followups' }).catch(() => {});
          }
        }
      }, 5000);
    } catch (err) {
      if (err.code === 'module_disabled') {
        if (state.timer) clearInterval(state.timer);
        toggleHidden('authGate', true);
        toggleHidden('appBody', true);
        setText('tenantTitle', `${err.tenantName || state.tenant}`);
        setText('disabledTitle', `Comandas no activo en "${err.tenantName || state.tenant}"`);
        setText('disabledSub', err.message || 'Este módulo opcional corresponde solo a negocios de gastronomía.');
        toggleHidden('moduleDisabledCard', false);
      } else {
        showToast(err.message, 'error', 7000);
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Abrir Comandas'; }
    }
  }

  function init() {
    applyTheme(state.theme, false);
    const status = $('jsStatus');
    if (status) { status.textContent = 'Listo para ingresar'; status.classList.add('ok'); }

    on('btnThemeToggle', 'click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark', true));
    on('btnToggleNavSidebar', 'click', toggleCocinaNav);
    on('btnNavCollapseDesktop', 'click', () => applyCocinaNavCollapsed(!state.navCollapsed, true));
    on('navMobileBackdrop', 'click', closeMobileCocinaNav);
    on('navKdsHome', 'click', closeMobileCocinaNav);
    on('navKdsManual', 'click', () => { closeMobileCocinaNav(); $('btnNewManual')?.click(); });
    on('navKdsSound', 'click', () => { closeMobileCocinaNav(); $('btnSoundToggle')?.click(); });
    on('navKdsPrint', 'click', () => { closeMobileCocinaNav(); $('btnAutoPrint')?.click(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === '[' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        toggleCocinaNav();
      } else if (e.key === 'Escape') {
        closeMobileCocinaNav();
        toggleHidden('manualBackdrop', true);
      }
    });
    on('btnRefreshNow', 'click', () => {
      loadOrders()
        .then(() => showToast('Comandas actualizadas.', 'info', 1800))
        .catch((err) => showToast(err.message, 'error'));
    });

    on('btnSoundToggle', 'click', () => {
      state.soundOn = !state.soundOn;
      storageSet('arm_kitchen_sound', state.soundOn ? '1' : '0');
      updateControlButtons();
      if (state.soundOn) {
        playChime(false);
        showToast('Timbre activado para nuevas comandas.', 'success', 2500);
      }
    });

    on('btnAutoPrint', 'click', () => {
      state.autoPrint = !state.autoPrint;
      storageSet('arm_kitchen_autoprint', state.autoPrint ? '1' : '0');
      updateControlButtons();
      showToast(
        state.autoPrint ? 'Auto-impresión activada al entrar pedidos a cocina.' : 'Auto-impresión desactivada.',
        'info',
        2600
      );
    });

    on('selPaperWidth', 'change', (e) => {
      state.paperWidth = e.target.value === '58' ? '58' : '80';
      storageSet('arm_paper_width', state.paperWidth);
      showToast(`Formato de ticket: ${state.paperWidth}mm`, 'info', 2000);
    });

    document.querySelectorAll('.mtab[data-col]').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.mobileCol = tab.dataset.col;
        applyMobileColumnVisibility();
      });
    });

    // Modal manual
    on('btnNewManual', 'click', () => toggleHidden('manualBackdrop', false));
    on('btnCloseManual', 'click', () => toggleHidden('manualBackdrop', true));
    on('btnCancelManual', 'click', () => toggleHidden('manualBackdrop', true));
    on('manualBackdrop', 'click', (e) => {
      if (e.target === $('manualBackdrop')) toggleHidden('manualBackdrop', true);
    });

    on('manualOrderForm', 'submit', async (e) => {
      e.preventDefault();
      const btn = $('btnSaveManual');
      if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
      try {
        const res = await apiPost('/api/arm/orders', {
          action: 'create_manual_order',
          customer_name: $('mName').value.trim(),
          customer_phone: $('mPhone').value.trim(),
          items_summary: $('mItems').value.trim(),
          fulfillment_type: $('mFulfillment').value,
          delivery_address: $('mAddress').value.trim(),
          total_amount: Number($('mTotal').value || 0),
          shipping_cost: Number($('mShipping').value || 0),
          payment_method: $('mPayMethod').value,
          payment_cash_with: $('mCashWith').value.trim() ? Number($('mCashWith').value) : null,
          notes: $('mNotes').value.trim(),
        });
        $('manualOrderForm').reset();
        toggleHidden('manualBackdrop', true);
        showToast(`Comanda #${res.order?.order_number || ''} cargada.`, 'success');
        await loadOrders();
        if (state.autoPrint && res.order) printOrderTicket(res.order);
      } catch (err) {
        showToast(err.message, 'error', 6000);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Mandar a cocina'; }
      }
    });

    on('loginForm', 'submit', (e) => {
      e.preventDefault();
      state.tenant = $('inpTenant').value.trim() || 'corralon-piloto-sur';
      state.key = $('inpKey').value.trim();
      if (!state.key) return showToast('Ingresá tu clave de acceso.', 'error');
      enterApp();
    });

    if ($('inpTenant')) $('inpTenant').value = state.tenant;
    if (state.key) {
      if ($('inpKey')) $('inpKey').value = state.key;
      enterApp();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
