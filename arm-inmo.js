(function () {
  function sGet(k, fb = '') { try { return localStorage.getItem(k) || fb; } catch { return fb; } }
  function sSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

  const $ = (id) => document.getElementById(id);
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  const setText = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
  const toggleHidden = (id, hide) => { const el = $(id); if (el) el.classList.toggle('hidden', Boolean(hide)); };

  function esc(s) {
    const map = { '&': '\x26amp;', '<': '\x26lt;', '>': '\x26gt;', '"': '\x26quot;', "'": '\x26#39;' };
    return String(s ?? '').replace(/[&<>"']/g, (ch) => map[ch]);
  }

  const SVG = {
    star: '<svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
    clock: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    cal: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
    file: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
    check: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    arrowRight: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>',
    camera: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>',
    radar: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>',
    chart: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>',
    send: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>',
    close: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    inbox: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
  };

  const STAGES = [
    { key: 'consulta', label: 'Consulta', short: 'Consulta', accent: 'accent-consulta', next: 'calificando' },
    { key: 'calificando', label: 'Calificando BANT', short: 'BANT', accent: 'accent-calificando', next: 'calificado' },
    { key: 'calificado', label: 'Calificado', short: 'Calificado', accent: 'accent-calificado', next: 'visita' },
    { key: 'visita', label: 'Visita Agendada', short: 'Visita', accent: 'accent-visita', next: 'negociacion' },
    { key: 'negociacion', label: 'Negociación', short: 'Reserva', accent: 'accent-negociacion', next: 'cerrado' },
    { key: 'cerrado', label: 'Cerrado / Vendido', short: 'Cerrado', accent: 'accent-cerrado', next: '', secondary: true },
    { key: 'descartado', label: 'Seguimiento', short: 'Seguim.', accent: 'accent-descartado', next: '', secondary: true },
  ];

  const OP_LABELS = {
    venta: { text: 'Venta', cls: 'op-venta' },
    pozo: { text: 'Pozo', cls: 'op-pozo' },
    alquiler: { text: 'Alquiler', cls: 'op-alquiler' },
    tasacion: { text: 'Tasación', cls: 'op-tasacion' },
  };

  const state = {
    key: sGet('arm_panel_key', ''),
    tenant: sGet('arm_tenant_slug', ''),
    theme: document.documentElement.getAttribute('data-theme') || sGet('arm_theme', 'dark'),
    opFilter: 'all',
    viewMode: 'kanban',
    onlyVip: false,
    onlyBant: false,
    onlySla: false,
    showClosed: false,
    search: '',
    mobileStage: 'consulta',
    drawerTab: 'bant',
    tenantMeta: null,
    config: null,
    deals: [],
    properties: [],
    propertyStats: {},
    radar: { pending_total: 0, by_property: {}, top_matches: [] },
    aiMetrics: { ai_messages: 0, human_messages: 0, total_outbound: 0, ai_pct: 100 },
    advisorStats: [],
    funnel: {},
    automations: { reminders_sent: 0, confirmed_attendance: 0, followups_sent: 0, pending_followups: 0, events: [] },
    radarSelectedSku: 'all',
    selectedDealId: null,
    dragDealId: null,
    navCollapsed: sGet('arm_nav_collapsed', '0') === '1',
    firstLoaded: false,
    timer: null,
  };


  function applyInmoNavCollapsed(collapsed, persist = true) {
    state.navCollapsed = Boolean(collapsed);
    const bodyEl = $('appBody');
    if (bodyEl) bodyEl.classList.toggle('nav-collapsed', state.navCollapsed);
    if (persist) sSet('arm_nav_collapsed', state.navCollapsed ? '1' : '0');
    const colBtn = $('btnNavCollapseDesktop');
    if (colBtn) colBtn.setAttribute('data-tip', state.navCollapsed ? 'Expandir barra ([)' : 'Colapsar menú ([)');
    setTimeout(() => {
      moveSegIndicator('opSegControl', 'opSegIndicator');
      moveSegIndicator('viewSegControl', 'viewSegIndicator');
    }, 220);
  }
  function openMobileInmoNav() {
    $('inmoNavSidebar')?.classList.add('open-mobile');
    $('navMobileBackdrop')?.classList.add('open');
  }
  function closeMobileInmoNav() {
    $('inmoNavSidebar')?.classList.remove('open-mobile');
    $('navMobileBackdrop')?.classList.remove('open');
  }
  function toggleInmoNav() {
    if (window.innerWidth <= 860) {
      if ($('inmoNavSidebar')?.classList.contains('open-mobile')) closeMobileInmoNav();
      else openMobileInmoNav();
    } else {
      applyInmoNavCollapsed(!state.navCollapsed, true);
    }
  }

  function openModal(id) {
    const el = $(id);
    if (el) el.classList.add('open');
  }
  function closeModal(id) {
    const el = $(id);
    if (el) el.classList.remove('open');
  }
  function isModalOpen(id) {
    const el = $(id);
    return Boolean(el && el.classList.contains('open'));
  }

  function applyTheme(next, persist = true) {
    const t = next === 'light' ? 'light' : 'dark';
    state.theme = t;
    document.documentElement.setAttribute('data-theme', t);
    if (persist) sSet('arm_theme', t);
    const meta = $('metaThemeColor');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f4f6f9' : '#05060a');
    toggleHidden('iconSun', t !== 'dark');
    toggleHidden('iconMoon', t === 'dark');
  }

  function showToast(msg, type = 'info', ttl = 4200) {
    if (!msg) return;
    const stack = $('toastStack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="btn-ghost btn-sm" style="padding:3px;">${SVG.close}</button>`;
    el.querySelector('button')?.addEventListener('click', () => el.remove());
    stack.appendChild(el);
    if (ttl > 0) setTimeout(() => { if (el.isConnected) el.remove(); }, ttl);
  }

  function fmtMoney(n, cur = 'USD') {
    const val = Math.round(Number(n) || 0);
    const s = val.toLocaleString('es-AR');
    return cur === 'USD' ? `USD ${s}` : `$${s}`;
  }

  function getInitials(name) {
    const clean = String(name || '').trim();
    if (!clean) return 'LD';
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return clean.slice(0, 2).toUpperCase();
  }

  function fmtRel(iso) {
    if (!iso) return '';
    const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
    if (mins < 1) return 'ahora';
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h`;
    return `${Math.floor(hrs / 24)}d`;
  }

  function animateValue(elId, targetNum, formatter) {
    const el = $(elId);
    if (!el) return;
    const end = Math.round(Number(targetNum) || 0);
    const prev = Number(el.dataset.numVal || 0);
    el.dataset.numVal = String(end);
    if (prev === end && el.textContent.trim() !== '') {
      el.textContent = formatter(end);
      return;
    }
    const startMs = performance.now();
    const dur = 420;
    const tick = (now) => {
      const p = Math.min(1, (now - startMs) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      const cur = Math.round(prev + (end - prev) * eased);
      el.textContent = formatter(cur);
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function moveSegIndicator(containerId, indicatorId) {
    const wrap = $(containerId);
    const ind = $(indicatorId);
    if (!wrap || !ind) return;
    const active = wrap.querySelector('.seg-btn.active');
    if (!active) return;
    ind.style.width = `${active.offsetWidth}px`;
    ind.style.transform = `translateX(${active.offsetLeft - 3}px)`;
  }

  function renderKanbanSkeleton() {
    const grid = $('kanbanGrid');
    if (!grid) return;
    grid.innerHTML = STAGES.filter((s) => !s.secondary).map((s) => `
      <section class="k-col">
        <div class="k-col-accent ${s.accent}"></div>
        <div class="k-col-head">
          <div class="k-col-top">
            <span class="k-col-title">${esc(s.label)}</span>
            <span class="k-col-count">-</span>
          </div>
          <div class="k-col-vol">Sincronizando...</div>
        </div>
        <div class="k-col-list">
          <div class="skel-card"></div>
          <div class="skel-card" style="opacity:0.65;"></div>
        </div>
      </section>
    `).join('');
  }

  async function apiInmo(path, options = {}) {
    const headers = {
      'x-arm-key': state.key,
      ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(path, { ...options, headers });
    const raw = await res.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch {}
    if (!res.ok || !data.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.code = data.code || '';
      err.tenantName = data.tenantName || '';
      throw err;
    }
    return data;
  }

  function getFilteredDeals() {
    const q = state.search.toLowerCase();
    return (state.deals || []).filter((d) => {
      if (!state.showClosed && (d.stage === 'cerrado' || d.stage === 'descartado')) return false;
      if (state.opFilter !== 'all' && d.operation !== state.opFilter) return false;
      if (state.onlyVip && !d.is_vip) return false;
      if (state.onlyBant && (d.bant?.score || 0) < 70) return false;
      if (state.onlySla && !d.sla?.breached) return false;
      if (q) {
        const hay = [d.name, d.phone, d.zone, d.rooms, d.property_title, d.advisor, d.notes, d.operation].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderKpis(kpis) {
    const k = kpis || {};
    animateValue('kpiUsd', k.total_usd || 0, (v) => fmtMoney(v, 'USD'));
    setText('kpiArs', `Alquileres: ${fmtMoney(k.total_ars || 0, 'ARS')} · ${k.active_count || 0} oport.`);
    animateValue('kpiQual', k.qualified_count || 0, (v) => String(v));
    setText('kpiQualRate', `${k.qualification_rate || 0}% tasa de calificación`);
    const bar = $('kpiQualBar');
    if (bar) bar.style.width = `${Math.min(100, Number(k.qualification_rate || 0))}%`;
    animateValue('kpiVisits', k.visits_count || 0, (v) => String(v));
    animateValue('kpiVip', k.vip_count || 0, (v) => String(v));

    const capi = state.config?.meta_capi || {};
    const capiBtn = $('btnCapiStatus');
    if (capiBtn) {
      capiBtn.classList.toggle('on', Boolean(capi.enabled));
      setText('capiStatusTxt', capi.enabled ? 'Meta CAPI Activo' : 'Meta CAPI: Off');
    }

    const slaCnt = Number(k.sla_breached_count || 0);
    setText('slaChipCnt', String(slaCnt));
    $('chipSla')?.classList.toggle('sla-alert', slaCnt > 0);
    toggleHidden('btnRunSlaSweep', slaCnt === 0);
    setText('radarTopCnt', String(k.radar_pending_count || 0));
    setText('navActiveDealsPill', String(k.active_count || 0));
    setText('navRadarPill', String(k.radar_pending_count || 0));
    setText('navVipPill', String(k.vip_count || 0));
    setText('navPropsPill', String((state.properties || []).length));
    setText('navAiPctPill', `${state.aiMetrics?.ai_pct ?? 100}%`);
    setText('navAutoPill', String((state.automations?.events || []).length));
    const daysPipe = [0, 0, 0, 0, 0, 0, 0];
    const daysVisits = [0, 0, 0, 0, 0, 0, 0];
    const daysVip = [0, 0, 0, 0, 0, 0, 0];
    const nowMs = Date.now();
    for (const d of state.deals || []) {
      const ageD = Math.floor((nowMs - new Date(d.updated_at || d.created_at || nowMs).getTime()) / 86400000);
      const idx = Math.max(0, Math.min(6, 6 - ageD));
      daysPipe[idx] += 1;
      if (d.stage === 'visita' || d.next_visit) daysVisits[idx] += 1;
      if (d.is_vip) daysVip[idx] += 1;
    }
    if ($('spkPipeline')) $('spkPipeline').innerHTML = buildMiniSparkline(daysPipe, '#dfc06c');
    if ($('spkVisits')) $('spkVisits').innerHTML = buildMiniSparkline(daysVisits, '#3b82f6');
    if ($('spkVip')) $('spkVip').innerHTML = buildMiniSparkline(daysVip, '#10b981');
    const slaNav = $('navSlaPill');
    if (slaNav) {
      slaNav.textContent = String(slaCnt);
      slaNav.classList.toggle('hidden', slaCnt === 0);
      slaNav.classList.toggle('hot', slaCnt > 0);
    }
  }

  function buildDealCardHtml(d, idx) {
    const op = OP_LABELS[d.operation] || OP_LABELS.venta;
    const b = d.bant || { score: 0, b: false, a: false, n: false, t: false, meets_threshold: true };
    const stObj = STAGES.find((s) => s.key === d.stage);
    const hasCapi = Array.isArray(d.capi_events) && d.capi_events.length > 0;
    const budgetStr = d.budget > 0
      ? `${fmtMoney(d.budget, d.currency)}${d.operation === 'alquiler' ? '/mes' : ''}`
      : (d.operation === 'tasacion' ? 'Tasación solicitada' : 'Presupuesto a definir');

    return `
      <article class="deal-card ${d.is_vip ? 'vip' : ''} ${d.sla?.breached ? 'sla-hot' : ''}" draggable="true" data-id="${esc(d.id)}" style="animation-delay:${Math.min(idx * 26, 200)}ms;">
        <div class="d-top">
          <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
            <span class="op-tag ${op.cls}">${esc(op.text)}</span>
            ${d.is_vip ? `<span class="vip-tag">${SVG.star} VIP</span>` : ''}
          </div>
          <span class="d-time">${esc(fmtRel(d.updated_at))}</span>
        </div>

        <div class="d-name">${esc(d.name)}</div>
        <div class="d-meta">
          ${esc([d.zone, d.rooms].filter(Boolean).join(' · ') || d.property_title || d.phone || 'Consulta entrante')}
        </div>
        <div class="d-budget">${esc(budgetStr)}</div>

        <div class="bant-row" title="Budget · Authority · Need · Timing">
          <div class="bant-pills">
            <span class="bant-seg ${b.b ? (b.meets_threshold ? 'on' : 'warn') : ''}">B</span>
            <span class="bant-seg ${b.a ? 'on' : ''}">A</span>
            <span class="bant-seg ${b.n ? 'on' : ''}">N</span>
            <span class="bant-seg ${b.t ? 'on' : ''}">T</span>
          </div>
          <span class="bant-pct">${b.score || 0}%</span>
        </div>

        <div class="d-foot">
          <div class="d-badges">
            ${d.advisor ? `<span class="mini-pill"><span class="adv-avatar">${esc(getInitials(d.advisor))}</span>${esc(d.advisor)}</span>` : ''}
            ${d.sla?.breached ? `<span class="mini-pill sla">${SVG.clock} SLA ${d.sla.wait_min}m</span>` : ''}
            ${d.next_visit ? `<span class="mini-pill visit">${SVG.cal} Visita</span>` : ''}
            ${d.operation === 'alquiler' && (d.rental_dossier?.done_count || 0) > 0 ? `<span class="mini-pill capi">${SVG.file} ${d.rental_dossier.done_count}/${d.rental_dossier.total_count}</span>` : ''}
            ${hasCapi ? `<span class="mini-pill capi">${SVG.check} CAPI</span>` : ''}
          </div>
          ${stObj?.next
            ? `<button type="button" class="d-adv-btn" data-adv-id="${esc(d.id)}" data-next="${esc(stObj.next)}" title="Avanzar a siguiente etapa">${SVG.arrowRight}</button>`
            : ''}
        </div>
      </article>
    `;
  }

  function renderWorkspace() {
    const filtered = getFilteredDeals();
    const visibleStages = state.showClosed ? STAGES : STAGES.filter((s) => !s.secondary);

    const mBar = $('mobileStageBar');
    if (mBar) {
      if (!visibleStages.some((s) => s.key === state.mobileStage)) state.mobileStage = visibleStages[0].key;
      mBar.innerHTML = visibleStages.map((s) => {
        const cnt = filtered.filter((d) => d.stage === s.key).length;
        return `<button type="button" class="m-stage-btn ${state.mobileStage === s.key ? 'active' : ''}" data-mstage="${esc(s.key)}">${esc(s.label)} (${cnt})</button>`;
      }).join('');
      mBar.querySelectorAll('.m-stage-btn').forEach((b) => {
        b.addEventListener('click', () => {
          state.mobileStage = b.dataset.mstage;
          renderWorkspace();
        });
      });
    }

    const isKanban = state.viewMode === 'kanban';
    toggleHidden('kanbanSection', !isKanban);
    toggleHidden('tableSection', isKanban);

    if (isKanban) {
      const grid = $('kanbanGrid');
      if (!grid) return;
      grid.classList.toggle('show-closed', state.showClosed);
      grid.innerHTML = visibleStages.map((s) => {
        const colDeals = filtered.filter((d) => d.stage === s.key);
        const colUsd = colDeals.filter((d) => d.currency === 'USD').reduce((a, b) => a + (b.budget || 0), 0);
        const colArs = colDeals.filter((d) => d.currency === 'ARS').reduce((a, b) => a + (b.budget || 0), 0);
        const volParts = [];
        if (colUsd > 0) volParts.push(fmtMoney(colUsd, 'USD'));
        if (colArs > 0) volParts.push(fmtMoney(colArs, 'ARS'));
        const isMobileHidden = state.mobileStage !== s.key;
        return `
          <section class="k-col ${isMobileHidden ? 'm-hidden' : ''}" data-stage="${esc(s.key)}">
            <div class="k-col-accent ${s.accent}"></div>
            <div class="k-col-head">
              <div class="k-col-top">
                <span class="k-col-title">${esc(s.label)}</span>
                <span class="k-col-count">${colDeals.length}</span>
              </div>
              <div class="k-col-vol">${volParts.length ? esc(volParts.join(' · ')) : 'Sin volumen asignado'}</div>
            </div>
            <div class="k-col-list">
              ${colDeals.length ? colDeals.map((d, idx) => buildDealCardHtml(d, idx)).join('') : `<div class="k-empty">${SVG.inbox}<span>Arrastrá una tarjeta aquí</span></div>`}
            </div>
          </section>
        `;
      }).join('');

      grid.querySelectorAll('.deal-card').forEach((card) => {
        card.addEventListener('dragstart', (e) => {
          state.dragDealId = card.dataset.id;
          card.classList.add('dragging');
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', card.dataset.id);
          }
        });
        card.addEventListener('dragend', () => {
          card.classList.remove('dragging');
          state.dragDealId = null;
          grid.querySelectorAll('.k-col.drag-over').forEach((c) => c.classList.remove('drag-over'));
        });
        card.addEventListener('click', (e) => {
          if (e.target.closest('.d-adv-btn')) return;
          openDealDrawer(card.dataset.id);
        });
      });

      grid.querySelectorAll('.d-adv-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          moveDealStage(btn.dataset.advId, btn.dataset.next);
        });
      });

      grid.querySelectorAll('.k-col').forEach((col) => {
        col.addEventListener('dragover', (e) => {
          e.preventDefault();
          col.classList.add('drag-over');
        });
        col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
        col.addEventListener('drop', (e) => {
          e.preventDefault();
          col.classList.remove('drag-over');
          const id = state.dragDealId || (e.dataTransfer && e.dataTransfer.getData('text/plain'));
          if (id && col.dataset.stage) moveDealStage(id, col.dataset.stage);
        });
      });
    } else {
      const tbody = $('execTableBody');
      if (!tbody) return;
      if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:28px;">No hay oportunidades con los filtros actuales.</td></tr>';
        return;
      }
      tbody.innerHTML = filtered.map((d) => {
        const op = OP_LABELS[d.operation] || OP_LABELS.venta;
        const budgetStr = d.budget > 0 ? fmtMoney(d.budget, d.currency) : '-';
        return `
          <tr data-id="${esc(d.id)}">
            <td><strong>${esc(d.name)}</strong>${d.is_vip ? ` <span class="vip-tag">${SVG.star} VIP</span>` : ''}<div style="font-size:11px;color:var(--muted);margin-top:2px;">${esc(d.phone || d.source)}</div></td>
            <td><span class="op-tag ${op.cls}">${esc(op.text)}</span></td>
            <td>${esc([d.zone, d.rooms].filter(Boolean).join(' · ') || d.property_title || '-')}</td>
            <td><strong style="color:var(--gold);">${esc(budgetStr)}</strong></td>
            <td><strong>${d.bant?.score || 0}%</strong></td>
            <td>
              <select class="btn-sm tbl-stage-sel" data-id="${esc(d.id)}" style="padding:4px 7px;font-size:11.5px;">
                ${STAGES.map((s) => `<option value="${esc(s.key)}" ${d.stage === s.key ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}
              </select>
            </td>
            <td>${d.advisor ? `<span class="mini-pill"><span class="adv-avatar">${esc(getInitials(d.advisor))}</span>${esc(d.advisor)}</span>` : '<span style="color:var(--muted);">-</span>'}</td>
            <td><button type="button" class="btn-ghost btn-sm tbl-open-dr" data-id="${esc(d.id)}">Abrir</button></td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('tr[data-id]').forEach((tr) => {
        tr.addEventListener('click', (e) => {
          if (e.target.closest('select')) return;
          openDealDrawer(tr.dataset.id);
        });
      });
      tbody.querySelectorAll('.tbl-stage-sel').forEach((sel) => {
        sel.addEventListener('change', () => moveDealStage(sel.dataset.id, sel.value));
      });
    }
  }

  async function moveDealStage(dealId, nextStage) {
    const deal = state.deals.find((d) => d.id === dealId);
    if (!deal || deal.stage === nextStage) return;
    const prevStage = deal.stage;
    deal.stage = nextStage;
    renderWorkspace();
    if (state.selectedDealId === dealId) {
      if ($('drStage')) $('drStage').value = nextStage;
      renderDrawerStepper(deal);
    }

    try {
      const res = await apiInmo('/api/arm/inmo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'move_stage', deal_id: dealId, stage: nextStage }),
      });
      const stLabel = STAGES.find((s) => s.key === nextStage)?.label || nextStage;
      if (res.capi_fired) {
        deal.capi_events = [...(deal.capi_events || []), res.capi_fired];
        showToast(`Movido a ${stLabel} · Evento "${res.capi_fired.event_name}" enviado a Meta CAPI.`, 'success', 4800);
      } else {
        showToast(`Movido a ${stLabel}.`, 'success', 2600);
      }
      loadBoard(true);
    } catch (err) {
      deal.stage = prevStage;
      renderWorkspace();
      showToast(err.message, 'error');
    }
  }

  function setDrawerTab(tabKey) {
    state.drawerTab = tabKey || 'bant';
    document.querySelectorAll('#drTabsBar .dr-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.drtab === state.drawerTab);
    });
    document.querySelectorAll('.drawer-body .dr-pane').forEach((p) => {
      p.classList.toggle('hidden', p.dataset.drpane !== state.drawerTab);
    });
  }

  function renderDrawerStepper(deal) {
    const box = $('drStageStepper');
    if (!box || !deal) return;
    const mainStages = STAGES.filter((s) => !s.secondary);
    const curIdx = mainStages.findIndex((s) => s.key === deal.stage);
    box.innerHTML = mainStages.map((s, idx) => {
      const cls = idx === curIdx ? 'current' : (curIdx > idx ? 'passed' : '');
      return `<button type="button" class="step-pill ${cls}" data-step="${esc(s.key)}">${esc(s.short)}</button>`;
    }).join('');
    box.querySelectorAll('.step-pill').forEach((b) => {
      b.addEventListener('click', () => moveDealStage(deal.id, b.dataset.step));
    });
  }

  function refreshDrawerPlanPreview() {
    const box = $('drPlanPreview');
    const deal = state.deals.find((d) => d.id === state.selectedDealId);
    if (!box || !deal) return;

    const selSku = $('drSimPropSel')?.value || '';
    const prop = state.properties.find((p) => p.external_sku_id === selSku);
    const price = Number(prop?.price || $('drBudget')?.value || deal.budget || 0);
    const cur = prop?.currency || $('drCurrency')?.value || deal.currency || 'USD';
    const op = $('drOp')?.value || deal.operation || 'venta';
    const pct = Math.min(80, Math.max(10, Number($('drSimDownPct')?.value || 35)));
    const inst = Math.min(120, Math.max(1, Number($('drSimInst')?.value || 36)));

    if (!price) {
      box.textContent = 'Cargá un presupuesto o seleccioná una propiedad de la cartera para simular el plan.';
      return;
    }
    const cfg = state.config || {};
    if (op === 'alquiler') {
      const depM = Number(cfg.rent_deposit_months ?? 1);
      const comM = Number(cfg.rent_commission_months ?? 1);
      const rep = Math.round(Number(cfg.rent_reports_fee ?? 35000));
      const dep = Math.round(price * depM);
      const com = Math.round(price * comM);
      const totalIn = price + dep + com + rep;
      box.innerHTML = `Alquiler: <b>${esc(fmtMoney(price, cur))}/mes</b> · Depósito (${depM}m): ${esc(fmtMoney(dep, cur))} · Hon. (${comM}m): ${esc(fmtMoney(com, cur))}${rep > 0 ? ` · Inf.: ${esc(fmtMoney(rep, cur))}` : ''}<br/><b style="color:var(--emerald-ink);">Total estimado para ingresar: ${esc(fmtMoney(totalIn, cur))}</b>`;
      return;
    }
    const anticipo = Math.round((price * pct) / 100);
    const saldo = Math.max(0, price - anticipo);
    const cuota = Math.round(saldo / inst);
    let roiHtml = '';
    if (op === 'pozo' && Number(cfg.pozo_roi_annual_pct) > 0) {
      const roiPct = Number(cfg.pozo_roi_annual_pct || 7.5);
      const appPct = Number(cfg.pozo_appreciation_pct || 18);
      const monthlyR = Math.round((price * roiPct) / 100 / 12);
      const estEnd = Math.round(price * (1 + appPct / 100));
      roiHtml = `<br/><span style="color:var(--emerald-ink);">Inversor (${roiPct}% ROI): ~<b>${esc(fmtMoney(monthlyR, cur))}/mes</b> · Entrega (+${appPct}%): <b>${esc(fmtMoney(estEnd, cur))}</b></span>`;
    }
    box.innerHTML = `Valor: <b>${esc(fmtMoney(price, cur))}</b> · Anticipo (${pct}%): <b style="color:var(--gold);">${esc(fmtMoney(anticipo, cur))}</b><br/>Saldo: ${esc(fmtMoney(saldo, cur))} en <b>${inst} cuotas de ${esc(fmtMoney(cuota, cur))}</b>${roiHtml}`;
  }

  function refreshIncomeRatioPreview() {
    const box = $('drIncomeRatioBox');
    const deal = state.deals.find((d) => d.id === state.selectedDealId);
    if (!box || !deal) return;
    const rent = Number($('drBudget')?.value || deal.budget || 0);
    const inc = Number($('drDossierIncome')?.value || 0);
    const target = Number(state.config?.rent_income_ratio || 3);
    if (!rent || !inc) {
      box.textContent = `Referencia requerida: ingresos demostrables de al menos ${target}x el valor del alquiler.`;
      box.style.color = 'var(--muted)';
      return;
    }
    const ratio = (inc / rent).toFixed(1);
    const ok = Number(ratio) >= target;
    box.innerHTML = ok
      ? `Ingresos verificados: <b>${ratio}x</b> el alquiler (${esc(fmtMoney(inc, 'ARS'))}) — <b>Cumple criterio ≥${target}x</b>`
      : `Ingresos verificados: <b>${ratio}x</b> el alquiler (${esc(fmtMoney(inc, 'ARS'))}) — <b>Debajo del mínimo ${target}x</b> (evaluar co-titular o caución)`;
    box.style.color = ok ? 'var(--emerald-ink)' : 'var(--amber-ink)';
  }

  function renderDrawerDossier(d) {
    const dos = d.rental_dossier || { checklist: [], done_count: 0, total_count: 4, detected_income_ars: 0, status: 'pendiente' };
    const listEl = $('drDossierList');
    setText('drDossierBadge', dos.status === 'aprobada' ? 'OK' : `${dos.done_count}/${dos.total_count}`);
    if ($('drDossierIncome')) $('drDossierIncome').value = dos.detected_income_ars || '';
    if ($('drDossierStatus')) $('drDossierStatus').value = dos.status || 'pendiente';
    if (listEl) {
      listEl.innerHTML = (dos.checklist || []).map((it) => `
        <label class="dossier-row">
          <input type="checkbox" class="dr-doc-chk" data-key="${esc(it.key)}" ${it.done ? 'checked' : ''} />
          <div style="flex:1;min-width:0;">
            <div style="font-weight:600;color:${it.done ? 'var(--emerald-ink)' : 'var(--text)'};">${esc(it.label)}</div>
            ${it.snippet ? `<div style="font-size:11px;color:var(--muted);margin-top:2px;">OCR: ${esc(it.snippet)}</div>` : ''}
          </div>
        </label>
      `).join('');
    }
    refreshIncomeRatioPreview();
  }

  function buildMatchRingSvg(pct) {
    const r = 17;
    const c = 2 * Math.PI * r;
    const offset = c * (1 - Math.min(100, Math.max(0, Number(pct) || 0)) / 100);
    const stroke = pct >= 80 ? 'var(--emerald)' : 'var(--gold)';
    return `
      <div class="match-ring">
        <svg width="44" height="44" viewBox="0 0 44 44">
          <circle cx="22" cy="22" r="${r}" fill="none" stroke="var(--border)" stroke-width="3.5" />
          <circle cx="22" cy="22" r="${r}" fill="none" stroke="${stroke}" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" />
        </svg>
        <span class="match-ring-val" style="color:${stroke};">${pct}%</span>
      </div>
    `;
  }

  function renderRadarModal() {
    const sel = $('radarPropSel');
    const box = $('radarListBox');
    if (!sel || !box) return;
    const byProp = state.radar?.by_property || {};
    const propEntries = Object.values(byProp);
    sel.innerHTML = `<option value="all">Todas las propiedades (${state.radar?.total_matches || 0} cruces · ${state.radar?.pending_total || 0} nuevos)</option>` +
      propEntries.map((p) => `<option value="${esc(p.sku)}" ${state.radarSelectedSku === p.sku ? 'selected' : ''}>${esc(p.title)} (${p.total_matches} cruces · ${p.pending_matches} nuevos)</option>`).join('');
    if (state.radarSelectedSku !== 'all' && !byProp[state.radarSelectedSku]) state.radarSelectedSku = 'all';
    sel.value = state.radarSelectedSku;

    const list = state.radarSelectedSku === 'all'
      ? (state.radar?.top_matches || [])
      : (byProp[state.radarSelectedSku]?.matches || []);
    setText('radarMatchCountBadge', `${list.length} coincidencia${list.length === 1 ? '' : 's'}`);

    if (!list.length) {
      box.innerHTML = `<div class="k-empty">${SVG.radar}<span>Sin cruces compatibles todavía. A medida que entren consultas o sumes propiedades en cartera, el Radar las vinculará automáticamente.</span></div>`;
      return;
    }

    box.innerHTML = list.map((m) => `
      <div style="background:var(--surface-elevated);border:1px solid ${m.already_sent ? 'var(--border)' : 'var(--gold-border)'};border-radius:13px;padding:11px 13px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:11px;flex:1;min-width:220px;">
          ${buildMatchRingSvg(m.match_score)}
          <div style="min-width:0;flex:1;">
            <div style="font-size:13.5px;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span>${esc(m.deal_name)}</span>
              ${m.is_vip ? `<span class="vip-tag">${SVG.star} VIP</span>` : ''}
              <span class="mini-pill">hace ${m.days_idle}d</span>
            </div>
            <div style="font-size:12px;color:var(--gold);font-weight:600;margin-top:2px;">${esc(m.property_title)} · ${esc(fmtMoney(m.property_price, m.property_currency))}</div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:5px;">
              ${(m.reasons || []).map((r) => `<span class="mini-pill">${esc(r)}</span>`).join('')}
            </div>
          </div>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <button type="button" class="btn-ghost btn-sm radar-open-deal" data-id="${esc(m.deal_id)}">Ficha</button>
          <button type="button" class="${m.already_sent ? 'btn-sm' : 'btn-emerald btn-sm'} radar-send-wa" data-deal="${esc(m.deal_id)}" data-sku="${esc(m.sku)}" ${m.already_sent ? 'disabled' : ''}>
            ${m.already_sent ? `${SVG.check} Enviado` : `${SVG.send} Enviar WA`}
          </button>
        </div>
      </div>
    `).join('');

    box.querySelectorAll('.radar-open-deal').forEach((b) => {
      b.addEventListener('click', () => {
        closeModal('radarBackdrop');
        closeModal('analyticsBackdrop');
        closeModal('autoBackdrop');
        closeMobileInmoNav();
        openDealDrawer(b.dataset.id);
      });
    });

    box.querySelectorAll('.radar-send-wa').forEach((b) => {
      b.addEventListener('click', async () => {
        b.disabled = true;
        b.textContent = 'Enviando...';
        try {
          await apiInmo('/api/arm/inmo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'send_radar_match', deal_id: b.dataset.deal, sku: b.dataset.sku }),
          });
          showToast('Propiedad enviada por WhatsApp al interesado compatible.', 'success');
          await loadBoard(true);
          renderRadarModal();
        } catch (err) {
          showToast(err.message, 'error', 5500);
          b.disabled = false;
          b.innerHTML = `${SVG.send} Enviar WA`;
        }
      });
    });
  }

  function openDealDrawer(dealId) {
    const d = state.deals.find((x) => x.id === dealId);
    if (!d) return;
    state.selectedDealId = d.id;

    setText('drAvatar', getInitials(d.name));
    setText('drTitle', d.name);
    setText('drSub', `${d.phone || 'Sin WhatsApp'} · ${d.source || 'WhatsApp'}${d.next_visit ? ` · Visita: ${new Date(d.next_visit.starts_at).toLocaleString('es-AR')}` : ''}`);
    setText('drBantBadge', `${d.bant?.score || 0}%`);

    if ($('drName')) $('drName').value = d.name || '';
    if ($('drStage')) $('drStage').value = d.stage || 'consulta';
    if ($('drOp')) $('drOp').value = d.operation || 'venta';
    if ($('drCurrency')) $('drCurrency').value = d.currency || 'USD';
    if ($('drBudget')) $('drBudget').value = d.budget || '';
    if ($('drDown')) $('drDown').value = d.down_payment || '';
    if ($('drZone')) $('drZone').value = d.zone || '';
    if ($('drRooms')) $('drRooms').value = d.rooms || '';
    if ($('drTiming')) $('drTiming').value = d.timing || '';
    if ($('drAuthority')) $('drAuthority').value = d.authority || '';
    if ($('drAdvisor')) $('drAdvisor').value = d.advisor || '';
    if ($('drPropTitle')) $('drPropTitle').value = d.property_title || '';
    if ($('drNotes')) $('drNotes').value = d.notes || '';
    if ($('drVip')) $('drVip').checked = Boolean(d.is_vip);

    const simSel = $('drSimPropSel');
    if (simSel) {
      simSel.innerHTML = '<option value="">Usar presupuesto del lead</option>' +
        state.properties.map((p) => `<option value="${esc(p.external_sku_id)}" ${p.external_sku_id === d.property_sku ? 'selected' : ''}>${esc(p.title)} (${esc(fmtMoney(p.price, p.currency))})</option>`).join('');
    }
    if ($('drSimDownPct')) $('drSimDownPct').value = String(state.config?.default_down_payment_pct || 35);
    if ($('drSimInst')) $('drSimInst').value = String(state.config?.default_installments || 36);
    refreshDrawerPlanPreview();

    const evs = Array.isArray(d.capi_events) ? d.capi_events : [];
    setText('drCapiCnt', String(evs.length));
    const capiLog = $('drCapiLog');
    if (capiLog) {
      capiLog.innerHTML = evs.length
        ? evs.map((e) => `<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">${SVG.check} <b>${esc(e.event_name)}</b> <span style="color:var(--muted);">(${new Date(e.sent_at).toLocaleString('es-AR')})</span></div>`).join('')
        : 'Todavía no se dispararon eventos a Meta Ads para este contacto.';
    }

    renderDrawerStepper(d);
    renderDrawerDossier(d);
    setDrawerTab('bant');

    const bd = $('dealDrawerBackdrop');
    if (bd) bd.classList.add('open');
  }

  function closeDealDrawer() {
    const bd = $('dealDrawerBackdrop');
    if (bd) bd.classList.remove('open');
    state.selectedDealId = null;
  }


  function inferPropertyOperation(p) {
    const metaOp = String(p?.metadata?.operacion || '').toLowerCase().trim();
    if (OP_LABELS[metaOp]) return metaOp;
    const txt = `${p?.title || ''} ${p?.description || ''}`.toLowerCase();
    if (/alquil|contrato\s+24|icl|expensas.*garant/.test(txt)) return 'alquiler';
    if (/pozo|entrega\s+\d|cuotas\s+en\s+usd|en\s+construcci/.test(txt)) return 'pozo';
    if (/tasac/.test(txt)) return 'tasacion';
    return 'venta';
  }

  function buildMiniSparkline(values, color) {
    const arr = Array.isArray(values) && values.length >= 2 ? values : [0, 1, 1, 2, 2, 3];
    const W = 78, H = 26, px = 3, py = 3;
    const maxV = Math.max(1, ...arr);
    const pts = arr.map((v, i) => [
      px + (i / (arr.length - 1)) * (W - px * 2),
      H - py - (Math.max(0, v) / maxV) * (H - py * 2),
    ]);
    const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const areaD = `${lineD} L${pts[pts.length - 1][0].toFixed(1)},${H} L${pts[0][0].toFixed(1)},${H} Z`;
    const gid = `sp_${Math.random().toString(36).slice(2, 7)}`;
    return `
      <svg viewBox="0 0 ${W} ${H}" style="width:78px;height:26px;overflow:visible;" aria-hidden="true">
        <defs>
          <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${color}" stop-opacity="0.32"/>
            <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#${gid})"/>
        <path d="${lineD}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `;
  }

  function renderPropertiesList() {
    const box = $('propsListBox');
    if (!box) return;
    if (!state.properties.length) {
      box.innerHTML = '<div style="font-size:12.5px;color:var(--muted);text-align:center;padding:18px;">Todavía no hay propiedades cargadas en la cartera.</div>';
      return;
    }
    box.innerHTML = state.properties.map((p) => {
      const op = OP_LABELS[inferPropertyOperation(p)] || OP_LABELS.venta;
      const sku = p.external_sku_id || p.id;
      const pst = state.propertyStats?.[sku] || { consultations: 0, qualified: 0, visits: 0 };
      const rad = state.radar?.by_property?.[sku] || { total_matches: 0, pending_matches: 0 };
      const convPct = pst.consultations > 0 ? Math.round((pst.qualified / pst.consultations) * 100) : 0;
      return `
        <div style="background:var(--surface-elevated);border:1px solid var(--border);border-radius:13px;padding:12px 14px;display:flex;flex-direction:column;gap:9px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
            <div style="flex:1;min-width:180px;">
              <div style="font-size:13.5px;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="op-tag ${op.cls}">${esc(op.text)}</span>
                <span>${esc(p.title)}</span>
                ${Array.isArray(p.media_urls) && p.media_urls.length ? `<span class="mini-pill capi">${SVG.camera} Foto</span>` : ''}
              </div>
              <div style="font-size:12px;color:var(--muted);margin-top:3px;line-height:1.4;">${esc(p.description || '')}</div>
            </div>
            <div style="font-size:14.5px;font-weight:800;color:var(--gold);white-space:nowrap;">${esc(fmtMoney(p.price, p.currency))}</div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--border);">
            <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:170px;">
              <span class="mini-pill">${pst.consultations} cons. · ${pst.qualified} BANT · ${pst.visits} vis.</span>
              <div class="kpi-bar" style="max-width:74px;margin:0;"><span style="width:${convPct}%;"></span></div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn-emerald-soft btn-sm prop-open-radar" data-sku="${esc(sku)}">${SVG.radar}<span>Radar (${rad.total_matches})</span></button>
              <button type="button" class="btn-gold btn-sm prop-owner-pdf" data-sku="${esc(sku)}">${SVG.chart}<span>Reporte Propietario PDF</span></button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    box.querySelectorAll('.prop-open-radar').forEach((b) => {
      b.addEventListener('click', () => {
        state.radarSelectedSku = b.dataset.sku || 'all';
        closeModal('propsBackdrop');
        renderRadarModal();
        openModal('radarBackdrop');
      });
    });

    box.querySelectorAll('.prop-owner-pdf').forEach((b) => {
      b.addEventListener('click', async () => {
        const sku = b.dataset.sku;
        b.disabled = true;
        b.textContent = 'Generando...';
        try {
          const res = await fetch(`/api/arm/inmo?format=owner_pdf&sku=${encodeURIComponent(sku)}`, {
            headers: { 'x-arm-key': state.key, ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}) },
          });
          if (!res.ok) throw new Error(`Error generando reporte (${res.status})`);
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `Reporte-Propietario-${sku}.pdf`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 3000);
          showToast('Reporte PDF para propietario descargado.', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          b.disabled = false;
          b.innerHTML = `${SVG.chart}<span>Reporte Propietario PDF</span>`;
        }
      });
    });
  }

  async function loadBoard(silent = false) {
    if (!state.firstLoaded && !silent) renderKanbanSkeleton();
    const data = await apiInmo('/api/arm/inmo');
    state.firstLoaded = true;
    state.tenantMeta = data.tenant || null;
    state.config = data.config || {};
    state.deals = data.deals || [];
    state.properties = data.properties || [];
    state.radar = data.radar || { pending_total: 0, by_property: {}, top_matches: [] };
    state.propertyStats = data.property_stats || {};
    state.aiMetrics = data.ai_metrics || { ai_messages: 0, human_messages: 0, total_outbound: 0, ai_pct: 100 };
    state.advisorStats = data.advisor_stats || [];
    state.funnel = data.funnel || {};
    state.automations = data.automations || { reminders_sent: 0, confirmed_attendance: 0, followups_sent: 0, pending_followups: 0, events: [] };

    setText('tenantTitle', `${data.tenant?.name || state.tenant} · CRM`);
    setText('syncLabel', `Actualizado ${new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}`);
    renderKpis(data.kpis);
    renderWorkspace();
    renderPropertiesList();

    if (!isModalOpen('cfgBackdrop')) {
      const c = state.config;
      if ($('cfgReqBant')) $('cfgReqBant').checked = c.require_bant_for_visit !== false;
      if ($('cfgMinUsd')) $('cfgMinUsd').value = String(c.min_budget_usd || 40000);
      if ($('cfgMinArs')) $('cfgMinArs').value = String(c.min_rent_ars || 250000);
      if ($('cfgDownPct')) $('cfgDownPct').value = String(c.default_down_payment_pct || 35);
      if ($('cfgInst')) $('cfgInst').value = String(c.default_installments || 36);
      if ($('cfgAdvisors')) {
        const dir = Array.isArray(c.advisors_directory) ? c.advisors_directory : [];
        $('cfgAdvisors').value = dir.length
          ? dir.map((a) => [a.name, a.phone, a.specialty && a.specialty !== 'todos' ? a.specialty : ''].filter(Boolean).join(':')).join(', ')
          : (c.advisors || []).join(', ');
      }
      if ($('cfgRentDep')) $('cfgRentDep').value = String(c.rent_deposit_months ?? 1);
      if ($('cfgRentCom')) $('cfgRentCom').value = String(c.rent_commission_months ?? 1);
      if ($('cfgRentRep')) $('cfgRentRep').value = String(c.rent_reports_fee ?? 35000);
      if ($('cfgRentAdj')) $('cfgRentAdj').value = c.rent_adjustment_label || 'ICL cuatrimestral';
      if ($('cfgPozoRoi')) $('cfgPozoRoi').value = String(c.pozo_roi_annual_pct ?? 7.5);
      if ($('cfgPozoApp')) $('cfgPozoApp').value = String(c.pozo_appreciation_pct ?? 18);
      if ($('cfgAlertWa')) $('cfgAlertWa').value = c.advisor_alert_whatsapp || '';
      if ($('cfgLeadTpl')) $('cfgLeadTpl').value = c.leadgen_wa_template || '';
      if ($('cfgRrEnabled')) $('cfgRrEnabled').checked = c.round_robin_enabled !== false;
      if ($('cfgSlaMin')) $('cfgSlaMin').value = String(c.sla_minutes ?? 15);
      if ($('cfgIncomeRatio')) $('cfgIncomeRatio').value = String(c.rent_income_ratio ?? 3);
      if ($('cfgCapiEn')) $('cfgCapiEn').checked = Boolean(c.meta_capi?.enabled);
      if ($('cfgPixel')) $('cfgPixel').value = c.meta_capi?.pixel_id || '';
      if ($('cfgTestCode')) $('cfgTestCode').value = c.meta_capi?.test_event_code || '';
    }

    if (!silent) {
      requestAnimationFrame(() => {
        moveSegIndicator('opSegControl', 'opSegIndicator');
        moveSegIndicator('viewSegControl', 'viewSegIndicator');
      });
    }
  }

  async function enterApp() {
    const btn = $('btnLogin');
    if (btn) { btn.disabled = true; btn.textContent = 'Conectando...'; }
    toggleHidden('authError', true);

    try {
      await loadBoard(false);
      sSet('arm_panel_key', state.key);
      if (state.tenant) sSet('arm_tenant_slug', state.tenant);

      toggleHidden('authGate', true);
      toggleHidden('disabledCard', true);
      toggleHidden('appBody', false);
      toggleHidden('liveDot', false);
      toggleHidden('btnToggleNavSidebar', false);
      applyInmoNavCollapsed(state.navCollapsed, false);
      toggleHidden('btnCapiStatus', false);
      toggleHidden('btnOpenRadar', false);
      toggleHidden('btnOpenProps', false);
      toggleHidden('btnOpenNewDeal', false);
      toggleHidden('btnOpenConfig', false);

      requestAnimationFrame(() => {
        moveSegIndicator('opSegControl', 'opSegIndicator');
        moveSegIndicator('viewSegControl', 'viewSegIndicator');
      });

      if (state.timer) clearInterval(state.timer);
      state.timer = setInterval(() => {
        if (!document.hidden) loadBoard(true).catch(() => {});
      }, 12000);
    } catch (err) {
      if (err.code === 'module_disabled') {
        toggleHidden('authGate', true);
        toggleHidden('appBody', true);
        setText('disabledTitle', `${err.tenantName || state.tenant} · Módulo inactivo`);
        setText('disabledSub', err.message);
        toggleHidden('disabledCard', false);
      } else {
        const errEl = $('authError');
        if (errEl) { errEl.textContent = err.message; errEl.classList.remove('hidden'); }
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Abrir Tablero CRM'; }
    }
  }


  function csvCell(v) {
    const s = String(v ?? '').replace(/\r?\n/g, ' ').trim();
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function exportDealsCsv() {
    const list = getFilteredDeals();
    if (!list.length) return showToast('No hay oportunidades en la vista actual para exportar.', 'info');
    const headers = ['Nombre', 'WhatsApp', 'Canal', 'Operacion', 'Etapa', 'Moneda', 'Presupuesto', 'Anticipo', 'Zona', 'Tipologia', 'Score BANT %', 'VIP', 'Asesor', 'Propiedad', 'Plazo', 'Ultima actividad', 'Notas'];
    const rows = list.map((d) => [
      d.name, d.phone, d.source || d.channel, d.operation, d.stage, d.currency,
      d.budget || 0, d.down_payment || 0, d.zone, d.rooms, d.bant?.score || 0,
      d.is_vip ? 'SI' : 'NO', d.advisor, d.property_title, d.timing,
      d.updated_at ? new Date(d.updated_at).toLocaleString('es-AR') : '', d.notes,
    ].map(csvCell).join(';'));
    const csv = '\uFEFF' + [headers.join(';'), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Leads-${(state.tenant || 'inmobiliaria').replace(/[^a-z0-9-]+/gi, '-')}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    showToast(`Exportados ${list.length} registros a CSV (listo para Excel y Google Sheets).`, 'success');
  }

  function renderAnalyticsModal() {
    const ai = state.aiMetrics || { ai_messages: 0, human_messages: 0, total_outbound: 0, ai_pct: 100 };
    const pct = Math.min(100, Math.max(0, Number(ai.ai_pct ?? 100)));
    const r = 38;
    const c = 2 * Math.PI * r;
    const offset = c * (1 - pct / 100);
    const donutEl = $('anAiDonutWrap');
    if (donutEl) {
      donutEl.innerHTML = `
        <svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true">
          <circle cx="48" cy="48" r="${r}" fill="none" stroke="var(--border-strong)" stroke-width="8" />
          <circle cx="48" cy="48" r="${r}" fill="none" stroke="var(--emerald)" stroke-width="8" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" />
        </svg>
        <div class="donut-center">
          <div class="donut-pct">${pct}%</div>
          <div class="donut-sub">IA Auto</div>
        </div>
      `;
    }
    setText(
      'anAiBreakdown',
      ai.total_outbound > 0
        ? `${ai.ai_messages} respuestas resueltas automáticamente por la IA frente a ${ai.human_messages} intervenciones humanas (${ai.total_outbound} mensajes salientes analizados).`
        : 'Todavía no hay mensajes salientes en este tablero. A medida que atienda la IA se actualiza automáticamente.'
    );
    const f = state.funnel || {};
    const fBox = $('anFunnelBadges');
    if (fBox) {
      fBox.innerHTML = [
        ['Consulta', f.consulta || 0],
        ['BANT', f.calificando || 0],
        ['Calificado', f.calificado || 0],
        ['Cita', f.visita || 0],
        ['Reserva', f.negociacion || 0],
        ['Cerrado', f.cerrado || 0],
      ].map(([lbl, n]) => `<span class="mini-pill"><b>${n}</b> ${esc(lbl)}</span>`).join('');
    }

    const advBox = $('anAdvisorBars');
    if (advBox) {
      const list = state.advisorStats || [];
      const maxLeads = Math.max(1, ...list.map((a) => a.leads || 0));
      advBox.innerHTML = list.length
        ? list.map((a) => {
            const w = Math.max(6, Math.round(((a.leads || 0) / maxLeads) * 100));
            return `
              <div class="adv-bar-row">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <div style="display:flex;align-items:center;gap:7px;font-size:13px;font-weight:700;">
                    <span class="adv-avatar">${esc(getInitials(a.name))}</span>
                    <span>${esc(a.name)}</span>
                    ${a.sla_breached > 0 ? `<span class="mini-pill sla">${a.sla_breached} SLA</span>` : ''}
                  </div>
                  <div style="font-size:12px;color:var(--text-soft);">
                    <b>${a.leads}</b> leads · <b>${a.qualified}</b> BANT · <b>${a.visits}</b> citas${a.volume_usd > 0 ? ` · <b style="color:var(--gold);">${esc(fmtMoney(a.volume_usd, 'USD'))}</b>` : ''}
                  </div>
                </div>
                <div class="adv-bar-track"><div class="adv-bar-fill" style="width:${w}%;"></div></div>
              </div>
            `;
          }).join('')
        : '<div class="k-empty">Todavía no hay oportunidades asignadas a asesores.</div>';
    }
  }

  function renderAutomationsModal() {
    const au = state.automations || { reminders_sent: 0, confirmed_attendance: 0, followups_sent: 0, pending_followups: 0, events: [] };
    setText('autoKpiRem', String(au.reminders_sent || 0));
    setText('autoKpiConf', String(au.confirmed_attendance || 0));
    setText('autoKpiFol', String(au.followups_sent || 0));
    setText('autoKpiPend', String(au.pending_followups || 0));

    const box = $('autoEventsList');
    if (!box) return;
    const evs = au.events || [];
    if (!evs.length) {
      box.innerHTML = '<div class="k-empty">Sin recordatorios ni seguimientos registrados todavía. Cuando se agenden citas o entren consultas aparecerán acá.</div>';
      return;
    }
    box.innerHTML = evs.map((ev) => {
      const cls = ev.status === 'confirmed' || ev.status === 'sent' ? 'capi' : (ev.status === 'pending' ? 'visit' : '');
      const whenTxt = ev.when ? new Date(ev.when).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
      return `
        <div style="background:var(--surface-elevated);border:1px solid var(--border);border-radius:11px;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div style="min-width:190px;flex:1;">
            <div style="font-size:13px;font-weight:700;">${esc(ev.title)} <span style="font-size:11.5px;color:var(--muted);font-weight:500;">· ${esc(whenTxt)}</span></div>
            <div style="font-size:12px;color:var(--muted);margin-top:2px;">${esc(ev.subtitle)}</div>
          </div>
          <span class="mini-pill ${cls}">${esc(ev.status_label)}</span>
        </div>
      `;
    }).join('');
  }

  function applyExtractedPropertyToForm(ex) {
    if (!ex) return;
    if ($('apTitle') && ex.title) $('apTitle').value = ex.title;
    if ($('apOp') && ex.operation) $('apOp').value = ex.operation;
    if ($('apCurr') && ex.currency) $('apCurr').value = ex.currency;
    if ($('apPrice') && ex.price > 0) $('apPrice').value = String(ex.price);
    if ($('apZone') && ex.zone) $('apZone').value = ex.zone;
    if ($('apRooms') && ex.rooms) $('apRooms').value = ex.rooms;
    if ($('apPhotoUrl') && ex.photo_url) $('apPhotoUrl').value = ex.photo_url;
    if ($('apDesc') && ex.description) $('apDesc').value = ex.description;
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(new Error('No se pudo leer el archivo.'));
      r.readAsDataURL(file);
    });
  }

  function init() {
    applyTheme(state.theme, false);
    on('btnThemeToggle', 'click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark', true));
    on('btnToggleNavSidebar', 'click', toggleInmoNav);
    on('btnNavCollapseDesktop', 'click', () => applyInmoNavCollapsed(!state.navCollapsed, true));
    on('navMobileBackdrop', 'click', closeMobileInmoNav);
    on('navInmoBoard', 'click', () => {
      closeMobileInmoNav();
      state.onlyVip = false; state.onlySla = false;
      $('chipVip')?.classList.remove('active');
      $('chipSla')?.classList.remove('active');
      renderWorkspace();
    });
    on('navRadar', 'click', () => { closeMobileInmoNav(); $('btnOpenRadar')?.click(); });
    on('navProps', 'click', () => { closeMobileInmoNav(); $('btnOpenProps')?.click(); });
    on('navNewDeal', 'click', () => { closeMobileInmoNav(); $('btnOpenNewDeal')?.click(); });
    on('navConfig', 'click', () => { closeMobileInmoNav(); $('btnOpenConfig')?.click(); });
    on('navFilterVip', 'click', () => { closeMobileInmoNav(); $('chipVip')?.click(); });
    on('navFilterSla', 'click', () => { closeMobileInmoNav(); $('chipSla')?.click(); });
    on('navAnalytics', 'click', () => { closeMobileInmoNav(); renderAnalyticsModal(); openModal('analyticsBackdrop'); });
    on('btnCloseAnalytics', 'click', () => closeModal('analyticsBackdrop'));
    on('analyticsBackdrop', 'click', (e) => { if (e.target === $('analyticsBackdrop')) closeModal('analyticsBackdrop'); });

    on('navAutomations', 'click', () => { closeMobileInmoNav(); renderAutomationsModal(); openModal('autoBackdrop'); });
    on('btnCloseAuto', 'click', () => closeModal('autoBackdrop'));
    on('autoBackdrop', 'click', (e) => { if (e.target === $('autoBackdrop')) closeModal('autoBackdrop'); });
    on('btnRunAutoNow', 'click', async () => {
      const btn = $('btnRunAutoNow');
      if (btn) { btn.disabled = true; btn.textContent = 'Ejecutando...'; }
      try {
        const res = await apiInmo('/api/arm/cron-automations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tenantSlug: state.tenant || '' }),
        });
        const t = res.totals || {};
        showToast(`Barrido OK: ${t.reminders_sent || 0} recordatorios · ${t.followups_sent || 0} seguimientos · ${t.expired_holds || 0} vencidos.`, 'success', 5500);
        await loadBoard(true);
        renderAutomationsModal();
      } catch (err) {
        showToast(err.message, 'error', 6000);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Ejecutar barrido ahora'; }
      }
    });

    on('navExportCsv', 'click', () => { closeMobileInmoNav(); exportDealsCsv(); });
    on('btnExportCsv', 'click', exportDealsCsv);

    // Ingesta IA de Propiedades por URL o Brochure PDF
    on('btnExtractPropUrl', 'click', async () => {
      const urlVal = $('apImportUrl')?.value?.trim() || '';
      if (!urlVal) return showToast('Pegá una URL https:// de un desarrollo o aviso.', 'info');
      const btn = $('btnExtractPropUrl');
      const stEl = $('apImportStatus');
      if (btn) { btn.disabled = true; btn.textContent = 'Leyendo...'; }
      if (stEl) { stEl.classList.remove('hidden'); stEl.textContent = 'Analizando contenido web con IA...'; }
      try {
        const r = await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'extract_property_source', source_url: urlVal }),
        });
        applyExtractedPropertyToForm(r.extracted);
        if (stEl) stEl.textContent = 'Datos extraídos. Revisá los campos y tocá "+ Sumar a cartera".';
        showToast('Propiedad leída con IA desde la URL.', 'success');
      } catch (err) {
        if (stEl) stEl.textContent = err.message;
        showToast(err.message, 'error', 6000);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Leer URL'; }
      }
    });

    on('btnExtractPropFile', 'click', () => $('inpPropBrochure')?.click());
    on('inpPropBrochure', 'change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      const btn = $('btnExtractPropFile');
      const stEl = $('apImportStatus');
      if (btn) { btn.disabled = true; btn.textContent = 'Leyendo...'; }
      if (stEl) { stEl.classList.remove('hidden'); stEl.textContent = `Extrayendo datos de "${file.name}" con IA...`; }
      try {
        const b64 = await readFileAsBase64(file);
        const r = await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'extract_property_source', file_base64: b64, mime_type: file.type || 'application/pdf' }),
        });
        applyExtractedPropertyToForm(r.extracted);
        if (stEl) stEl.textContent = 'Brochure leído. Revisá los datos y tocá "+ Sumar a cartera".';
        showToast('Brochure procesado con IA.', 'success');
      } catch (err) {
        if (stEl) stEl.textContent = err.message;
        showToast(err.message, 'error', 6000);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Subir PDF / Foto'; }
      }
    });
    on('btnRefreshNow', 'click', () => loadBoard(true).then(() => showToast('Tablero actualizado.', 'info', 2000)).catch((e) => showToast(e.message, 'error')));

    on('loginForm', 'submit', (e) => {
      e.preventDefault();
      state.tenant = $('inpTenant')?.value?.trim() || '';
      state.key = $('inpKey')?.value?.trim() || '';
      enterApp();
    });

    // Animated segmented controls
    document.querySelectorAll('#opSegControl .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        document.querySelectorAll('#opSegControl .seg-btn').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        state.opFilter = b.dataset.op || 'all';
        moveSegIndicator('opSegControl', 'opSegIndicator');
        renderWorkspace();
      });
    });

    document.querySelectorAll('#viewSegControl .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        document.querySelectorAll('#viewSegControl .seg-btn').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        state.viewMode = b.dataset.view || 'kanban';
        moveSegIndicator('viewSegControl', 'viewSegIndicator');
        renderWorkspace();
      });
    });

    document.querySelectorAll('#drTabsBar .dr-tab').forEach((b) => {
      b.addEventListener('click', () => setDrawerTab(b.dataset.drtab || 'bant'));
    });

    window.addEventListener('resize', () => {
      moveSegIndicator('opSegControl', 'opSegIndicator');
      moveSegIndicator('viewSegControl', 'viewSegIndicator');
    });

    on('chipVip', 'click', () => {
      state.onlyVip = !state.onlyVip;
      $('chipVip')?.classList.toggle('active', state.onlyVip);
      renderWorkspace();
    });
    on('chipBant', 'click', () => {
      state.onlyBant = !state.onlyBant;
      $('chipBant')?.classList.toggle('active', state.onlyBant);
      renderWorkspace();
    });
    on('chipSla', 'click', () => {
      state.onlySla = !state.onlySla;
      $('chipSla')?.classList.toggle('active', state.onlySla);
      renderWorkspace();
    });
    on('chipClosed', 'click', () => {
      state.showClosed = !state.showClosed;
      $('chipClosed')?.classList.toggle('active', state.showClosed);
      renderWorkspace();
    });
    on('inpSearch', 'input', (e) => {
      state.search = e.target.value.trim();
      renderWorkspace();
    });

    on('btnRunSlaSweep', 'click', async () => {
      const btn = $('btnRunSlaSweep');
      if (btn) { btn.disabled = true; btn.textContent = 'Chequeando...'; }
      try {
        const rotate = window.confirm('¿Querés además rotar automáticamente los leads vencidos al siguiente asesor en la ruleta? (Cancelar = solo enviar alerta al broker)');
        const r = await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'run_sla_sweep', rotate_advisor: rotate }),
        });
        showToast(`SLA procesado: ${r.escalated_count || 0} alertas enviadas · ${r.rotated_count || 0} reasignados.`, 'success', 5000);
        loadBoard(true);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg><span>Alertar SLA</span>';
        }
      }
    });

    // Radar Modal
    on('btnOpenRadar', 'click', () => {
      state.radarSelectedSku = 'all';
      renderRadarModal();
      openModal('radarBackdrop');
    });
    on('btnCloseRadar', 'click', () => closeModal('radarBackdrop'));
    on('radarBackdrop', 'click', (e) => { if (e.target === $('radarBackdrop')) closeModal('radarBackdrop'); });
    on('radarPropSel', 'change', (e) => {
      state.radarSelectedSku = e.target.value || 'all';
      renderRadarModal();
    });

    // Drawer listeners
    on('btnCloseDrawer', 'click', closeDealDrawer);
    on('dealDrawerBackdrop', 'click', (e) => { if (e.target === $('dealDrawerBackdrop')) closeDealDrawer(); });
    ['drSimPropSel', 'drSimDownPct', 'drSimInst', 'drBudget', 'drCurrency', 'drOp'].forEach((id) => {
      on(id, 'input', refreshDrawerPlanPreview);
      on(id, 'change', refreshDrawerPlanPreview);
    });
    on('drDossierIncome', 'input', refreshIncomeRatioPreview);

    on('btnRotateAdvisor', 'click', async () => {
      if (!state.selectedDealId) return;
      const btn = $('btnRotateAdvisor');
      if (btn) btn.disabled = true;
      try {
        const r = await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'assign_next_advisor', deal_id: state.selectedDealId }),
        });
        if ($('drAdvisor')) $('drAdvisor').value = r.advisor || '';
        showToast(`Asignado por ruleta a ${r.advisor} (aviso enviado).`, 'success');
        loadBoard(true);
      } catch (err) {
        showToast(err.message, 'error', 5500);
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    on('btnSaveDossier', 'click', async () => {
      if (!state.selectedDealId) return;
      const btn = $('btnSaveDossier');
      if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
      try {
        const checklist = Array.from(document.querySelectorAll('#drDossierList .dr-doc-chk')).map((c) => ({
          key: c.dataset.key,
          done: Boolean(c.checked),
        }));
        await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_rental_dossier',
            deal_id: state.selectedDealId,
            checklist,
            detected_income_ars: Number($('drDossierIncome')?.value || 0),
            status: $('drDossierStatus')?.value || 'pendiente',
          }),
        });
        showToast('Carpeta documental de alquiler guardada.', 'success');
        await loadBoard(true);
        const refreshed = state.deals.find((x) => x.id === state.selectedDealId);
        if (refreshed) renderDrawerDossier(refreshed);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Guardar carpeta'; }
      }
    });

    on('btnAskMissingDocsWa', 'click', async () => {
      if (!state.selectedDealId) return;
      const btn = $('btnAskMissingDocsWa');
      if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }
      try {
        const r = await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'request_missing_docs_wa', deal_id: state.selectedDealId }),
        });
        showToast(`Pedido enviado por WhatsApp (${r.missing_count} docs faltantes).`, 'success');
      } catch (err) {
        showToast(err.message, 'error', 5500);
      } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = `${SVG.send}<span>Pedir faltantes WA</span>`; }
      }
    });

    on('dealEditForm', 'submit', async (e) => {
      e.preventDefault();
      if (!state.selectedDealId) return;
      const btn = $('btnSaveDeal');
      if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
      try {
        const r = await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_deal',
            deal_id: state.selectedDealId,
            name: $('drName')?.value?.trim() || '',
            stage: $('drStage')?.value || 'calificando',
            operation: $('drOp')?.value || 'venta',
            currency: $('drCurrency')?.value || 'USD',
            budget: Number($('drBudget')?.value || 0),
            down_payment: Number($('drDown')?.value || 0),
            zone: $('drZone')?.value?.trim() || '',
            rooms: $('drRooms')?.value?.trim() || '',
            timing: $('drTiming')?.value?.trim() || '',
            authority: $('drAuthority')?.value?.trim() || '',
            advisor: $('drAdvisor')?.value?.trim() || '',
            property_title: $('drPropTitle')?.value?.trim() || '',
            notes: $('drNotes')?.value?.trim() || '',
            is_vip: Boolean($('drVip')?.checked),
          }),
        });
        setText('drBantBadge', `${r.bant?.score || 0}%`);
        showToast('Ficha BANT actualizada.', 'success');
        await loadBoard(true);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Guardar ficha'; }
      }
    });

    on('btnDownloadSheetPdf', 'click', async () => {
      if (!state.selectedDealId) return;
      const btn = $('btnDownloadSheetPdf');
      if (btn) { btn.disabled = true; btn.textContent = 'Generando PDF...'; }
      try {
        const qs = new URLSearchParams({
          format: 'pdf',
          dealId: state.selectedDealId,
          sku: $('drSimPropSel')?.value || '',
          downPct: $('drSimDownPct')?.value || '35',
          installments: $('drSimInst')?.value || '36',
        });
        const res = await fetch(`/api/arm/inmo?${qs.toString()}`, {
          headers: { 'x-arm-key': state.key, ...(state.tenant ? { 'x-arm-tenant': state.tenant } : {}) },
        });
        if (!res.ok) throw new Error(`Error generando PDF (${res.status})`);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Ficha-${($('drName')?.value || 'Cliente').replace(/[^a-z0-9]+/gi, '-')}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
        showToast('Ficha comercial PDF descargada.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Descargar Ficha PDF'; }
      }
    });

    on('btnSendSheetWa', 'click', async () => {
      if (!state.selectedDealId) return;
      const btn = $('btnSendSheetWa');
      if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }
      const selSku = $('drSimPropSel')?.value || '';
      const prop = state.properties.find((p) => p.external_sku_id === selSku);
      try {
        await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'send_property_wa',
            deal_id: state.selectedDealId,
            property_title: prop?.title || $('drPropTitle')?.value?.trim() || '',
            price: prop?.price || Number($('drBudget')?.value || 0),
            currency: prop?.currency || $('drCurrency')?.value || 'USD',
            down_payment_pct: Number($('drSimDownPct')?.value || 35),
            installments: Number($('drSimInst')?.value || 36),
          }),
        });
        showToast('Plan y ficha enviados por WhatsApp.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = `${SVG.send}<span>Enviar plan por WA</span>`; }
      }
    });

    on('btnAlertAdvisorWa', 'click', async () => {
      if (!state.selectedDealId) return;
      const btn = $('btnAlertAdvisorWa');
      if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }
      try {
        await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'alert_advisor_wa', deal_id: state.selectedDealId }),
        });
        showToast('Ficha + link directo wa.me enviados al WhatsApp del asesor.', 'success');
      } catch (err) {
        showToast(err.message, 'error', 5500);
      } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = `${SVG.send}<span>Avisar asesor + wa.me</span>`; }
      }
    });

    const fireManualCapi = async (eventName, btnId) => {
      if (!state.selectedDealId) return;
      const btn = $(btnId);
      if (btn) btn.disabled = true;
      try {
        const r = await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'fire_capi_event', deal_id: state.selectedDealId, event_name: eventName }),
        });
        showToast(`Evento "${eventName}" enviado a Meta CAPI (ID ${r.capi_event?.event_id || ''}).`, 'success');
        await loadBoard(true);
        openDealDrawer(state.selectedDealId);
        setDrawerTab('capi');
      } catch (err) {
        showToast(err.message, 'error', 5500);
      } finally {
        if (btn) btn.disabled = false;
      }
    };
    on('btnFireCapiLead', 'click', () => fireManualCapi('Lead', 'btnFireCapiLead'));
    on('btnFireCapiSched', 'click', () => fireManualCapi('Schedule', 'btnFireCapiSched'));

    // New Deal Modal
    on('btnOpenNewDeal', 'click', () => openModal('newDealBackdrop'));
    on('btnCloseNewDeal', 'click', () => closeModal('newDealBackdrop'));
    on('btnCancelNewDeal', 'click', () => closeModal('newDealBackdrop'));
    on('newDealBackdrop', 'click', (e) => { if (e.target === $('newDealBackdrop')) closeModal('newDealBackdrop'); });
    on('newDealForm', 'submit', async (e) => {
      e.preventDefault();
      const btn = $('btnSaveNewDeal');
      if (btn) { btn.disabled = true; btn.textContent = 'Creando...'; }
      try {
        await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'create_deal',
            name: $('ndName')?.value?.trim() || '',
            phone: $('ndPhone')?.value?.trim() || '',
            operation: $('ndOp')?.value || 'venta',
            currency: $('ndCurr')?.value || 'USD',
            budget: Number($('ndBudget')?.value || 0),
            zone: $('ndZone')?.value?.trim() || '',
            rooms: $('ndRooms')?.value?.trim() || '',
            timing: $('ndTiming')?.value?.trim() || '',
            source: $('ndSource')?.value?.trim() || 'Manual',
            property_title: $('ndProp')?.value?.trim() || '',
            is_vip: Boolean($('ndVip')?.checked),
          }),
        });
        $('newDealForm').reset();
        closeModal('newDealBackdrop');
        showToast('Oportunidad creada en el tablero.', 'success');
        loadBoard(true);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Crear oportunidad'; }
      }
    });

    // Properties Modal
    on('btnOpenProps', 'click', () => { toggleHidden('addPropForm', true); openModal('propsBackdrop'); });
    on('btnToggleAddProp', 'click', () => {
      const f = $('addPropForm');
      if (f) {
        f.classList.toggle('hidden');
        if (!f.classList.contains('hidden')) $('apTitle')?.focus();
      }
    });
    on('btnCloseProps', 'click', () => closeModal('propsBackdrop'));
    on('propsBackdrop', 'click', (e) => { if (e.target === $('propsBackdrop')) closeModal('propsBackdrop'); });
    on('addPropForm', 'submit', async (e) => {
      e.preventDefault();
      const btn = $('btnSaveProp');
      if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
      try {
        await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'save_property',
            title: $('apTitle')?.value?.trim() || '',
            operation: $('apOp')?.value || 'venta',
            currency: $('apCurr')?.value || 'USD',
            price: Number($('apPrice')?.value || 0),
            zone: $('apZone')?.value?.trim() || '',
            rooms: $('apRooms')?.value?.trim() || '',
            description: $('apDesc')?.value?.trim() || '',
            photo_url: $('apPhotoUrl')?.value?.trim() || '',
          }),
        });
        $('addPropForm').reset();
        toggleHidden('addPropForm', true);
        showToast('Propiedad agregada a la cartera oficial.', 'success');
        loadBoard(true);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '+ Sumar a cartera'; }
      }
    });

    // Config & Meta CAPI Modal
    const openCfg = () => { toggleHidden('cfgCapiDiag', true); openModal('cfgBackdrop'); };
    on('btnOpenConfig', 'click', openCfg);
    on('btnCapiStatus', 'click', openCfg);
    on('btnCloseCfg', 'click', () => closeModal('cfgBackdrop'));
    on('btnCancelCfg', 'click', () => closeModal('cfgBackdrop'));
    on('cfgBackdrop', 'click', (e) => { if (e.target === $('cfgBackdrop')) closeModal('cfgBackdrop'); });

    on('btnTestCapi', 'click', async () => {
      const btn = $('btnTestCapi');
      const diag = $('cfgCapiDiag');
      if (btn) { btn.disabled = true; btn.textContent = 'Probando...'; }
      if (diag) { diag.classList.remove('hidden'); diag.style.color = 'var(--muted)'; diag.textContent = 'Enviando evento de prueba a Meta Graph API...'; }
      try {
        const r = await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'test_capi',
            capi_pixel_id: $('cfgPixel')?.value?.trim() || '',
            capi_access_token: $('cfgCapiToken')?.value?.trim() || '',
            capi_test_event_code: $('cfgTestCode')?.value?.trim() || '',
          }),
        });
        if (diag) { diag.style.color = 'var(--emerald-ink)'; diag.textContent = r.note || 'Meta CAPI OK'; }
        showToast('Conexión con Meta CAPI verificada.', 'success');
      } catch (err) {
        if (diag) { diag.style.color = 'var(--rose-ink)'; diag.textContent = err.message; }
        showToast(err.message, 'error', 5500);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Probar Meta CAPI'; }
      }
    });

    on('inmoCfgForm', 'submit', async (e) => {
      e.preventDefault();
      const btn = $('btnSaveCfg');
      if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
      try {
        await apiInmo('/api/arm/inmo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'save_inmo_config',
            require_bant_for_visit: Boolean($('cfgReqBant')?.checked),
            min_budget_usd: Number($('cfgMinUsd')?.value || 40000),
            min_rent_ars: Number($('cfgMinArs')?.value || 250000),
            default_down_payment_pct: Number($('cfgDownPct')?.value || 35),
            default_installments: Number($('cfgInst')?.value || 36),
            advisors_csv: $('cfgAdvisors')?.value?.trim() || '',
            rent_deposit_months: Number($('cfgRentDep')?.value ?? 1),
            rent_commission_months: Number($('cfgRentCom')?.value ?? 1),
            rent_reports_fee: Number($('cfgRentRep')?.value ?? 35000),
            rent_adjustment_label: $('cfgRentAdj')?.value?.trim() || 'ICL cuatrimestral',
            pozo_roi_annual_pct: Number($('cfgPozoRoi')?.value ?? 7.5),
            pozo_appreciation_pct: Number($('cfgPozoApp')?.value ?? 18),
            advisor_alert_whatsapp: $('cfgAlertWa')?.value?.trim() || '',
            leadgen_wa_template: $('cfgLeadTpl')?.value?.trim() || '',
            round_robin_enabled: Boolean($('cfgRrEnabled')?.checked),
            sla_minutes: Number($('cfgSlaMin')?.value || 15),
            rent_income_ratio: Number($('cfgIncomeRatio')?.value || 3),
            capi_enabled: Boolean($('cfgCapiEn')?.checked),
            capi_pixel_id: $('cfgPixel')?.value?.trim() || '',
            capi_access_token: $('cfgCapiToken')?.value?.trim() || '',
            capi_test_event_code: $('cfgTestCode')?.value?.trim() || '',
          }),
        });
        if ($('cfgCapiToken')) $('cfgCapiToken').value = '';
        closeModal('cfgBackdrop');
        showToast('Configuración BANT, Ruleta y Meta CAPI guardada.', 'success');
        loadBoard(true);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Guardar configuración'; }
      }
    });

    // Keyboard shortcuts: "/" focuses search, Escape closes drawer/modals
    document.addEventListener('keydown', (e) => {
      const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
      if (!inField && e.key === '[') {
        e.preventDefault();
        toggleInmoNav();
        return;
      }
      if (e.key === '/' && !inField) {
        e.preventDefault();
        $('inpSearch')?.focus();
      } else if (e.key === 'Escape') {
        closeDealDrawer();
        closeModal('newDealBackdrop');
        closeModal('propsBackdrop');
        closeModal('cfgBackdrop');
        closeModal('radarBackdrop');
      }
    });

    if (state.tenant && $('inpTenant')) $('inpTenant').value = state.tenant;
    if (state.key && $('inpKey')) $('inpKey').value = state.key;
    if (state.key) enterApp();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
