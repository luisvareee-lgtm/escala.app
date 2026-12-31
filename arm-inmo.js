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

  const STAGES = [
    { key: 'consulta', label: 'Consulta', accent: 'accent-consulta', next: 'calificando' },
    { key: 'calificando', label: 'Calificando BANT', accent: 'accent-calificando', next: 'calificado' },
    { key: 'calificado', label: 'Calificado', accent: 'accent-calificado', next: 'visita' },
    { key: 'visita', label: 'Visita Agendada', accent: 'accent-visita', next: 'negociacion' },
    { key: 'negociacion', label: 'Negociación / Reserva', accent: 'accent-negociacion', next: 'cerrado' },
    { key: 'cerrado', label: 'Cerrado / Vendido', accent: 'accent-cerrado', next: '', secondary: true },
    { key: 'descartado', label: 'Seguimiento / Desc.', accent: 'accent-descartado', next: '', secondary: true },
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
    radar: { pending_total: 0, by_property: {}, top_matches: [] },
    propertyStats: {},
    radarSelectedSku: 'all',
    search: '',
    mobileStage: 'consulta',
    tenantMeta: null,
    config: null,
    deals: [],
    properties: [],
    selectedDealId: null,
    dragDealId: null,
    timer: null,
  };

  function applyTheme(next, persist = true) {
    const t = next === 'light' ? 'light' : 'dark';
    state.theme = t;
    document.documentElement.setAttribute('data-theme', t);
    if (persist) sSet('arm_theme', t);
    const meta = $('metaThemeColor');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f4f6f9' : '#06070b');
    toggleHidden('iconSun', t !== 'dark');
    toggleHidden('iconMoon', t === 'dark');
  }

  function showToast(msg, type = 'info', ttl = 4200) {
    if (!msg) return;
    const stack = $('toastStack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="btn-ghost btn-sm" style="padding:2px 6px;">✕</button>`;
    el.querySelector('button')?.addEventListener('click', () => el.remove());
    stack.appendChild(el);
    if (ttl > 0) setTimeout(() => { if (el.isConnected) el.remove(); }, ttl);
  }

  function fmtMoney(n, cur = 'USD') {
    const val = Math.round(Number(n) || 0);
    const s = val.toLocaleString('es-AR');
    return cur === 'USD' ? `USD ${s}` : `$${s}`;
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

  function moveSegIndicator(containerId, indicatorId) {
    const wrap = $(containerId);
    const ind = $(indicatorId);
    if (!wrap || !ind) return;
    const active = wrap.querySelector('.seg-btn.active');
    if (!active) return;
    ind.style.width = `${active.offsetWidth}px`;
    ind.style.transform = `translateX(${active.offsetLeft - 3}px)`;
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
    setText('kpiUsd', fmtMoney(k.total_usd || 0, 'USD'));
    setText('kpiArs', `Alquileres: ${fmtMoney(k.total_ars || 0, 'ARS')} · ${k.active_count || 0} oport.`);
    setText('kpiQual', String(k.qualified_count || 0));
    setText('kpiQualRate', `${k.qualification_rate || 0}% tasa de calificación`);
    const bar = $('kpiQualBar');
    if (bar) bar.style.width = `${Math.min(100, Number(k.qualification_rate || 0))}%`;
    setText('kpiVisits', String(k.visits_count || 0));
    setText('kpiVip', String(k.vip_count || 0));

    const capi = state.config?.meta_capi || {};
    const capiBtn = $('btnCapiStatus');
    if (capiBtn) {
      capiBtn.classList.toggle('on', Boolean(capi.enabled));
      setText('capiStatusTxt', capi.enabled ? '● Meta CAPI ON' : 'Meta CAPI: Off');
    }
    const slaCnt = Number(k.sla_breached_count || 0);
    setText('slaChipCnt', String(slaCnt));
    $('chipSla')?.classList.toggle('sla-alert', slaCnt > 0);
    toggleHidden('btnRunSlaSweep', slaCnt === 0);
    setText('radarTopCnt', String(k.radar_pending_count || 0));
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
      <article class="deal-card ${d.is_vip ? 'vip' : ''}" draggable="true" data-id="${esc(d.id)}" style="animation-delay:${Math.min(idx * 28, 220)}ms;">
        <div class="d-top">
          <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
            <span class="op-tag ${op.cls}">${esc(op.text)}</span>
            ${d.is_vip ? '<span class="vip-tag">★ VIP</span>' : ''}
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
            ${d.advisor ? `<span class="mini-pill">${esc(d.advisor)}</span>` : ''}
            ${d.sla?.breached ? `<span class="mini-pill sla">🔥 SLA ${d.sla.wait_min}m</span>` : ''}
            ${d.next_visit ? `<span class="mini-pill visit">Visita</span>` : ''}
            ${d.operation === 'alquiler' && (d.rental_dossier?.done_count || 0) > 0 ? `<span class="mini-pill capi">📄 ${d.rental_dossier.done_count}/${d.rental_dossier.total_count}</span>` : ''}
            ${hasCapi ? `<span class="mini-pill capi">CAPI ✓</span>` : ''}
          </div>
          ${stObj?.next
            ? `<button type="button" class="d-adv-btn" data-adv-id="${esc(d.id)}" data-next="${esc(stObj.next)}" title="Avanzar a siguiente etapa">→</button>`
            : ''}
        </div>
      </article>
    `;
  }

  function renderWorkspace() {
    const filtered = getFilteredDeals();
    const visibleStages = state.showClosed ? STAGES : STAGES.filter((s) => !s.secondary);

    // Mobile stage pill strip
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
              ${colDeals.length ? colDeals.map((d, idx) => buildDealCardHtml(d, idx)).join('') : '<div class="k-empty">Arrastrá una tarjeta aquí</div>'}
            </div>
          </section>
        `;
      }).join('');

      // Wire Drag & Drop + Click + Quick Advance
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
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:26px;">No hay oportunidades con los filtros actuales.</td></tr>';
        return;
      }
      tbody.innerHTML = filtered.map((d) => {
        const op = OP_LABELS[d.operation] || OP_LABELS.venta;
        const budgetStr = d.budget > 0 ? fmtMoney(d.budget, d.currency) : '-';
        return `
          <tr data-id="${esc(d.id)}">
            <td><strong>${esc(d.name)}</strong>${d.is_vip ? ' <span class="vip-tag">★ VIP</span>' : ''}<div style="font-size:11px;color:var(--muted);">${esc(d.phone || d.source)}</div></td>
            <td><span class="op-tag ${op.cls}">${esc(op.text)}</span></td>
            <td>${esc([d.zone, d.rooms].filter(Boolean).join(' · ') || d.property_title || '-')}</td>
            <td><strong style="color:var(--gold);">${esc(budgetStr)}</strong></td>
            <td><strong>${d.bant?.score || 0}%</strong></td>
            <td>
              <select class="btn-sm tbl-stage-sel" data-id="${esc(d.id)}" style="padding:4px 7px;font-size:11.5px;">
                ${STAGES.map((s) => `<option value="${esc(s.key)}" ${d.stage === s.key ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}
              </select>
            </td>
            <td>${esc(d.advisor || '-')}</td>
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
      ? `✓ Ingresos verificados: <b>${ratio}x</b> el alquiler (${esc(fmtMoney(inc, 'ARS'))}) — <b>Cumple criterio ≥${target}x</b>`
      : `⚠ Ingresos verificados: <b>${ratio}x</b> el alquiler (${esc(fmtMoney(inc, 'ARS'))}) — <b>Debajo del mínimo ${target}x</b> (evaluar co-titular o caución)`;
    box.style.color = ok ? 'var(--emerald-ink)' : 'var(--amber-ink)';
  }

  function renderDrawerDossier(d) {
    const dos = d.rental_dossier || { checklist: [], done_count: 0, total_count: 4, detected_income_ars: 0, status: 'pendiente' };
    const listEl = $('drDossierList');
    const isRent = d.operation === 'alquiler' || dos.done_count > 0;
    toggleHidden('drDossierSection', !isRent);
    setText('drDossierBadge', dos.status === 'aprobada' ? '✓ Carpeta aprobada' : `${dos.done_count}/${dos.total_count} docs`);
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

  function renderRadarModal() {
    const sel = $('radarPropSel');
    const box = $('radarListBox');
    if (!sel || !box) return;
    const byProp = state.radar?.by_property || {};
    const propEntries = Object.values(byProp);
    sel.innerHTML = `<option value="all">Todas las propiedades (${state.radar?.total_matches || 0} cruces · ${state.radar?.pending_total || 0} sin enviar)</option>` +
      propEntries.map((p) => `<option value="${esc(p.sku)}" ${state.radarSelectedSku === p.sku ? 'selected' : ''}>${esc(p.title)} (${p.total_matches} cruces · ${p.pending_matches} nuevos)</option>`).join('');
    if (state.radarSelectedSku !== 'all' && !byProp[state.radarSelectedSku]) state.radarSelectedSku = 'all';
    sel.value = state.radarSelectedSku;

    const list = state.radarSelectedSku === 'all'
      ? (state.radar?.top_matches || [])
      : (byProp[state.radarSelectedSku]?.matches || []);
    setText('radarMatchCountBadge', `${list.length} coincidencia${list.length === 1 ? '' : 's'}`);

    if (!list.length) {
      box.innerHTML = '<div style="text-align:center;padding:24px;color:var(--muted);font-size:13px;border:1px dashed var(--border);border-radius:12px;">Sin cruces compatibles todavía. A medida que entren consultas o sumes propiedades en cartera, el Radar las vinculará automáticamente.</div>';
      return;
    }

    box.innerHTML = list.map((m) => `
      <div style="background:var(--surface-elevated);border:1px solid ${m.already_sent ? 'var(--border)' : 'var(--gold-border)'};border-radius:12px;padding:11px 13px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <div style="flex:1;min-width:210px;">
          <div style="font-size:13.5px;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span>${esc(m.deal_name)}</span>
            ${m.is_vip ? '<span class="vip-tag">★ VIP</span>' : ''}
            <span class="mini-pill capi">${m.match_score}% match</span>
            <span class="mini-pill">hace ${m.days_idle}d</span>
          </div>
          <div style="font-size:12px;color:var(--gold);font-weight:600;margin-top:3px;">${esc(m.property_title)} · ${esc(fmtMoney(m.property_price, m.property_currency))}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:5px;">
            ${(m.reasons || []).map((r) => `<span class="mini-pill">${esc(r)}</span>`).join('')}
          </div>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <button type="button" class="btn-ghost btn-sm radar-open-deal" data-id="${esc(m.deal_id)}">Ver ficha</button>
          <button type="button" class="${m.already_sent ? 'btn-sm' : 'btn-emerald btn-sm'} radar-send-wa" data-deal="${esc(m.deal_id)}" data-sku="${esc(m.sku)}" ${m.already_sent ? 'disabled' : ''}>
            ${m.already_sent ? '✓ Enviado' : 'Enviar por WA'}
          </button>
        </div>
      </div>
    `).join('');

    box.querySelectorAll('.radar-open-deal').forEach((b) => {
      b.addEventListener('click', () => {
        toggleHidden('radarBackdrop', true);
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
          b.textContent = 'Enviar por WA';
        }
      });
    });
  }

  function openDealDrawer(dealId) {
    const d = state.deals.find((x) => x.id === dealId);
    if (!d) return;
    state.selectedDealId = d.id;

    setText('drTitle', d.name);
    setText('drSub', `${d.phone || 'Sin WhatsApp'} · ${d.source || 'WhatsApp'}${d.next_visit ? ` · Visita: ${new Date(d.next_visit.starts_at).toLocaleString('es-AR')}` : ''}`);
    setText('drBantBadge', `Score BANT ${d.bant?.score || 0}%`);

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

    const capiLog = $('drCapiLog');
    if (capiLog) {
      const evs = Array.isArray(d.capi_events) ? d.capi_events : [];
      capiLog.innerHTML = evs.length
        ? evs.map((e) => `<div>✓ <b>${esc(e.event_name)}</b> enviado (${new Date(e.sent_at).toLocaleString('es-AR')})</div>`).join('')
        : 'Todavía no se dispararon eventos a Meta Ads para este contacto.';
    }

    renderDrawerDossier(d);
    const bd = $('dealDrawerBackdrop');
    if (bd) bd.classList.add('open');
  }

  function closeDealDrawer() {
    const bd = $('dealDrawerBackdrop');
    if (bd) bd.classList.remove('open');
    state.selectedDealId = null;
  }

  function renderPropertiesList() {
    const box = $('propsListBox');
    if (!box) return;
    if (!state.properties.length) {
      box.innerHTML = '<div style="font-size:12.5px;color:var(--muted);text-align:center;padding:14px;">Todavía no hay propiedades cargadas en la cartera.</div>';
      return;
    }
    box.innerHTML = state.properties.map((p) => {
      const op = OP_LABELS[p.metadata?.operacion || 'venta'] || OP_LABELS.venta;
      const sku = p.external_sku_id || p.id;
      const pst = state.propertyStats?.[sku] || { consultations: 0, qualified: 0, visits: 0 };
      const rad = state.radar?.by_property?.[sku] || { total_matches: 0, pending_matches: 0 };
      return `
        <div style="background:var(--surface-elevated);border:1px solid var(--border);border-radius:12px;padding:11px 13px;display:flex;flex-direction:column;gap:8px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
            <div style="flex:1;min-width:180px;">
              <div style="font-size:13.5px;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="op-tag ${op.cls}">${esc(op.text)}</span>
                <span>${esc(p.title)}</span>
                ${Array.isArray(p.media_urls) && p.media_urls.length ? '<span class="mini-pill capi">📷 Foto</span>' : ''}
              </div>
              <div style="font-size:12px;color:var(--muted);margin-top:3px;">${esc(p.description || '')}</div>
            </div>
            <div style="font-size:14.5px;font-weight:800;color:var(--gold);white-space:nowrap;">${esc(fmtMoney(p.price, p.currency))}</div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding-top:7px;border-top:1px solid var(--border);">
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              <span class="mini-pill">${pst.consultations} cons. · ${pst.qualified} BANT · ${pst.visits} vis.</span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn-sm prop-open-radar" data-sku="${esc(sku)}" style="border-color:rgba(16,185,129,0.4);color:var(--emerald-ink);">🎯 Radar (${rad.total_matches})</button>
              <button type="button" class="btn-gold btn-sm prop-owner-pdf" data-sku="${esc(sku)}">📊 Reporte Propietario PDF</button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    box.querySelectorAll('.prop-open-radar').forEach((b) => {
      b.addEventListener('click', () => {
        state.radarSelectedSku = b.dataset.sku || 'all';
        toggleHidden('propsBackdrop', true);
        renderRadarModal();
        toggleHidden('radarBackdrop', false);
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
          b.textContent = '📊 Reporte Propietario PDF';
        }
      });
    });
  }

  async function loadBoard(silent = false) {
    const data = await apiInmo('/api/arm/inmo');
    state.tenantMeta = data.tenant || null;
    state.config = data.config || {};
    state.deals = data.deals || [];
    state.properties = data.properties || [];
    state.radar = data.radar || { pending_total: 0, by_property: {}, top_matches: [] };
    state.propertyStats = data.property_stats || {};

    setText('tenantTitle', `${data.tenant?.name || state.tenant} · CRM`);
    setText('syncLabel', `Actualizado ${new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}`);
    renderKpis(data.kpis);
    renderWorkspace();
    renderPropertiesList();

    if ($('cfgBackdrop') && $('cfgBackdrop').classList.contains('hidden')) {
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
      if ($('cfgRrEnabled')) $('cfgRrEnabled').checked = c.round_robin_enabled !== false;
      if ($('cfgSlaMin')) $('cfgSlaMin').value = String(c.sla_minutes ?? 15);
      if ($('cfgIncomeRatio')) $('cfgIncomeRatio').value = String(c.rent_income_ratio ?? 3);
      if ($('cfgRentDep')) $('cfgRentDep').value = String(c.rent_deposit_months ?? 1);
      if ($('cfgRentCom')) $('cfgRentCom').value = String(c.rent_commission_months ?? 1);
      if ($('cfgRentRep')) $('cfgRentRep').value = String(c.rent_reports_fee ?? 35000);
      if ($('cfgRentAdj')) $('cfgRentAdj').value = c.rent_adjustment_label || 'ICL cuatrimestral';
      if ($('cfgPozoRoi')) $('cfgPozoRoi').value = String(c.pozo_roi_annual_pct ?? 7.5);
      if ($('cfgPozoApp')) $('cfgPozoApp').value = String(c.pozo_appreciation_pct ?? 18);
      if ($('cfgAlertWa')) $('cfgAlertWa').value = c.advisor_alert_whatsapp || '';
      if ($('cfgLeadTpl')) $('cfgLeadTpl').value = c.leadgen_wa_template || '';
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

  function init() {
    applyTheme(state.theme, false);
    on('btnThemeToggle', 'click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark', true));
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
        if (btn) { btn.disabled = false; btn.textContent = '⚡ Alertar SLA'; }
      }
    });

    // Radar Modal
    on('btnOpenRadar', 'click', () => {
      state.radarSelectedSku = 'all';
      renderRadarModal();
      toggleHidden('radarBackdrop', false);
    });
    on('btnCloseRadar', 'click', () => toggleHidden('radarBackdrop', true));
    on('radarBackdrop', 'click', (e) => { if (e.target === $('radarBackdrop')) toggleHidden('radarBackdrop', true); });
    on('radarPropSel', 'change', (e) => {
      state.radarSelectedSku = e.target.value || 'all';
      renderRadarModal();
    });

    // Rotate Advisor button inside Drawer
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

    // Rental Dossier OCR actions
    on('drDossierIncome', 'input', refreshIncomeRatioPreview);
    on('drOp', 'change', () => {
      toggleHidden('drDossierSection', $('drOp')?.value !== 'alquiler');
      refreshIncomeRatioPreview();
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
        const r = await apiInmo('/api/arm/inmo', {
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
        if (btn) { btn.disabled = false; btn.textContent = 'Pedir faltantes WA'; }
      }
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

    // Drawer listeners
    on('btnCloseDrawer', 'click', closeDealDrawer);
    on('dealDrawerBackdrop', 'click', (e) => { if (e.target === $('dealDrawerBackdrop')) closeDealDrawer(); });
    ['drSimPropSel', 'drSimDownPct', 'drSimInst', 'drBudget', 'drCurrency', 'drOp'].forEach((id) => {
      on(id, 'input', refreshDrawerPlanPreview);
      on(id, 'change', refreshDrawerPlanPreview);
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
        setText('drBantBadge', `Score BANT ${r.bant?.score || 0}%`);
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
        if (btn) { btn.disabled = false; btn.textContent = 'Enviar plan por WA'; }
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
      } catch (err) {
        showToast(err.message, 'error', 5500);
      } finally {
        if (btn) btn.disabled = false;
      }
    };
    on('btnAlertAdvisorWa', 'click', async () => {
      if (!state.selectedDealId) return;
      const btn = $('btnAlertAdvisorWa');
      if (btn) { btn.disabled = true; btn.textContent = 'Enviando aviso...'; }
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
        if (btn) { btn.disabled = false; btn.textContent = '📲 Enviar ficha + link wa.me al asesor'; }
      }
    });
        on('btnFireCapiLead', 'click', () => fireManualCapi('Lead', 'btnFireCapiLead'));
    on('btnFireCapiSched', 'click', () => fireManualCapi('Schedule', 'btnFireCapiSched'));

    // New Deal Modal
    on('btnOpenNewDeal', 'click', () => toggleHidden('newDealBackdrop', false));
    on('btnCloseNewDeal', 'click', () => toggleHidden('newDealBackdrop', true));
    on('btnCancelNewDeal', 'click', () => toggleHidden('newDealBackdrop', true));
    on('newDealBackdrop', 'click', (e) => { if (e.target === $('newDealBackdrop')) toggleHidden('newDealBackdrop', true); });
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
        toggleHidden('newDealBackdrop', true);
        showToast('Oportunidad creada en el tablero.', 'success');
        loadBoard(true);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Crear oportunidad'; }
      }
    });

    // Properties Modal
    on('btnOpenProps', 'click', () => toggleHidden('propsBackdrop', false));
    on('btnCloseProps', 'click', () => toggleHidden('propsBackdrop', true));
    on('propsBackdrop', 'click', (e) => { if (e.target === $('propsBackdrop')) toggleHidden('propsBackdrop', true); });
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
        showToast('Propiedad agregada a la cartera oficial.', 'success');
        loadBoard(true);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '+ Sumar a cartera'; }
      }
    });

    // Config & Meta CAPI Modal
    const openCfg = () => { toggleHidden('cfgCapiDiag', true); toggleHidden('cfgBackdrop', false); };
    on('btnOpenConfig', 'click', openCfg);
    on('btnCapiStatus', 'click', openCfg);
    on('btnCloseCfg', 'click', () => toggleHidden('cfgBackdrop', true));
    on('btnCancelCfg', 'click', () => toggleHidden('cfgBackdrop', true));
    on('cfgBackdrop', 'click', (e) => { if (e.target === $('cfgBackdrop')) toggleHidden('cfgBackdrop', true); });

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
        toggleHidden('cfgBackdrop', true);
        toggleHidden('radarBackdrop', true);
        showToast('Configuración BANT y Meta CAPI guardada.', 'success');
        loadBoard(true);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Guardar configuración'; }
      }
    });

    // Keyboard shortcuts: "/" focuses search, Escape closes drawer/modals
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        $('inpSearch')?.focus();
      } else if (e.key === 'Escape') {
        closeDealDrawer();
        toggleHidden('newDealBackdrop', true);
        toggleHidden('propsBackdrop', true);
        toggleHidden('cfgBackdrop', true);
      }
    });

    if (state.tenant && $('inpTenant')) $('inpTenant').value = state.tenant;
    if (state.key && $('inpKey')) $('inpKey').value = state.key;
    if (state.key) enterApp();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
