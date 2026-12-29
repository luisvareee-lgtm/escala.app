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

  const PAIN_LABELS = {
    atencion: 'Atención',
    reclamos: 'Reclamos',
    calidad: 'Calidad',
    demoras: 'Demoras',
    retencion: 'Retención',
    visitas: 'Visitas/Turnos',
  };

  const VERTICAL_LABELS = {
    gastronomia: 'Gastronomía',
    corralon: 'Corralón',
    veterinaria: 'Veterinaria',
    bazar: 'Bazar',
    estetica: 'Estética/Salud',
    servicios: 'Servicios',
    general: 'General',
  };

  const state = {
    key: storageGet('arm_panel_key', ''),
    theme: document.documentElement.getAttribute('data-theme') || storageGet('arm_theme', 'dark'),
    prospects: [],
    stats: null,
    segFilter: 'top6',
    statusFilter: 'to_visit',
    selectedVerticals: new Set(['gastronomia', 'corralon', 'veterinaria']),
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

  function showToast(msg, type = 'info', ttl = 4200) {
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
    el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="btn-ghost btn-sm" style="padding:2px 6px;">✕</button>`;
    el.querySelector('button')?.addEventListener('click', () => el.remove());
    stack.appendChild(el);
    if (ttl > 0) setTimeout(() => { if (el.isConnected) el.remove(); }, ttl);
  }

  async function apiRequest(path, options = {}) {
    const res = await fetch(path, options);
    const raw = await res.text();
    let data = null;
    try { data = raw ? JSON.parse(raw) : {}; } catch {
      const snippet = String(raw || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
      throw new Error(`HTTP ${res.status} en ${path}${snippet ? `: ${snippet}` : ''}`);
    }
    if (!res.ok || !data.ok) throw new Error(data.error || `Error HTTP ${res.status}`);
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
      body: JSON.stringify(body),
    });
  }

  function renderStats() {
    const st = state.stats || { total: 0, segments: { A: 0, B: 0, C: 0 }, pains: {} };
    setText('pAtencion', String(st.pains?.atencion || 0));
    setText('pReclamos', String(st.pains?.reclamos || 0));
    setText('pDemoras', String(st.pains?.demoras || 0));
    setText('pRetencion', String(st.pains?.retencion || 0));
    setText('pVisitas', String(st.pains?.visitas || 0));
    setText('pCalidad', String(st.pains?.calidad || 0));

    setText('cntAll', String(st.total || 0));
    setText('cntA', String(st.segments?.A || 0));
    setText('cntB', String(st.segments?.B || 0));
    setText('cntC', String(st.segments?.C || 0));
  }

  function renderCards() {
    const grid = $('cardsGrid');
    if (!grid) return;

    let list = [...state.prospects];
    if (state.statusFilter !== 'all') {
      list = list.filter((p) => p.visit_status === state.statusFilter);
    }
    if (state.segFilter === 'top6') {
      list = list.slice(0, 6);
    } else if (['A', 'B', 'C'].includes(state.segFilter)) {
      list = list.filter((p) => p.segment === state.segFilter);
    }

    if (list.length === 0) {
      grid.innerHTML = '<div class="empty-state">No hay comercios en esta vista. Elegí una zona arriba y tocá <b>Escanear zona</b>.</div>';
      return;
    }

    grid.innerHTML = list.map((p) => {
      const segBadge = p.segment === 'A'
        ? '<span class="badge badge-rose">Seg. A · Dolor</span>'
        : (p.segment === 'B'
            ? '<span class="badge badge-amber">Seg. B · Potencial</span>'
            : '<span class="badge badge-emerald">Seg. C · Estable</span>');

      const painHtml = (p.pain_tags || [])
        .map((t) => `<span class="badge badge-rose">${esc(PAIN_LABELS[t] || t)}</span>`)
        .join('');

      const ratingStr = p.rating !== null && p.rating !== undefined
        ? `${Number(p.rating).toFixed(1)} ★ (${p.user_rating_count || 0})`
        : `Sin puntaje (${p.user_rating_count || 0})`;

      return `
        <article class="pcard seg-${esc(p.segment || 'B')}">
          <div class="pcard-top">
            <div>
              <div class="pcard-title">${esc(p.name)}</div>
              <div class="pcard-sub">${esc(VERTICAL_LABELS[p.vertical_key] || p.vertical_key)} · ${esc(p.address || p.zone_label || '')}</div>
            </div>
            <div class="score-pill">
              <span class="score-num">${esc(p.score ?? 50)}</span>
              <span class="score-lbl">Score</span>
            </div>
          </div>

          <div class="badges-row">
            ${segBadge}
            <span class="badge">${esc(ratingStr)}</span>
            ${p.recommended_module ? `<span class="badge badge-blue">${esc(p.recommended_module)}</span>` : ''}
            ${painHtml}
          </div>

          <div class="diag-box">${esc(p.ai_diagnosis || '')}</div>
          ${p.ai_pitch ? `<div class="pitch-box"><b>Gancho:</b> ${esc(p.ai_pitch)}</div>` : ''}

          <div class="pcard-footer">
            <select class="btn-sm status-sel" data-id="${esc(p.id)}">
              <option value="to_visit" ${p.visit_status === 'to_visit' ? 'selected' : ''}>Por visitar</option>
              <option value="visited" ${p.visit_status === 'visited' ? 'selected' : ''}>Visitado</option>
              <option value="demo_sent" ${p.visit_status === 'demo_sent' ? 'selected' : ''}>Demo enviada</option>
              <option value="closed" ${p.visit_status === 'closed' ? 'selected' : ''}>Cerrado</option>
              <option value="discarded" ${p.visit_status === 'discarded' ? 'selected' : ''}>Descartado</option>
            </select>

            <div class="pcard-actions">
              ${p.google_maps_url ? `<a href="${esc(p.google_maps_url)}" target="_blank" rel="noopener" class="btn-link btn-ghost btn-sm">Maps</a>` : ''}
              <button type="button" class="btn-emerald btn-sm btn-create-demo" data-id="${esc(p.id)}">Crear Demo 30s</button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('.status-sel').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const id = sel.dataset.id;
        const visit_status = sel.value;
        try {
          await apiPost('/api/arm/prospector', { action: 'update_prospect', id, visit_status });
          const target = state.prospects.find((x) => x.id === id);
          if (target) target.visit_status = visit_status;
          showToast('Estado guardado.', 'success', 2000);
          renderCards();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    grid.querySelectorAll('.btn-create-demo').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const p = state.prospects.find((x) => x.id === btn.dataset.id);
        if (!p) return;
        btn.disabled = true;
        btn.textContent = 'Creando...';
        try {
          const res = await apiPost('/api/arm/action', {
            action: 'create_quick_demo',
            name: p.name,
            verticalKey: p.vertical_key || 'bazar',
            voiceMode: 'mirror',
            googleReviewUrl: p.google_review_url || '',
            items: [],
            activateNow: true,
          });
          storageSet('arm_tenant_slug', res.tenant.slug);
          await apiPost('/api/arm/prospector', {
            action: 'update_prospect',
            id: p.id,
            visit_status: 'demo_sent',
          }).catch(() => {});
          showToast(`Demo "${res.tenant.name}" activada. Abriendo Inbox...`, 'success', 2500);
          setTimeout(() => { window.location.href = '/arm-inbox'; }, 700);
        } catch (err) {
          showToast(err.message, 'error', 6000);
          btn.disabled = false;
          btn.textContent = 'Crear Demo 30s';
        }
      });
    });
  }

  async function loadProspects() {
    const data = await apiGet('/api/arm/prospector');
    state.prospects = data.prospects || [];
    state.stats = data.stats || null;
    const hasKey = Boolean(data.hasSearchKey ?? data.hasPlacesKey);
    toggleHidden('missingKeyWarn', hasKey);
    if (data.provider === 'serper') {
      setText('providerBadge', 'Motor: Serper.dev');
      toggleHidden('providerBadge', false);
    } else if (data.provider === 'google_places') {
      setText('providerBadge', 'Motor: Google Places');
      toggleHidden('providerBadge', false);
    } else {
      toggleHidden('providerBadge', true);
    }
    renderStats();
    renderCards();
  }

  async function enterApp() {
    const btn = $('btnLogin');
    if (btn) { btn.disabled = true; btn.textContent = 'Verificando...'; }
    const errEl = $('authError');
    if (errEl) errEl.classList.add('hidden');

    try {
      await loadProspects();
      storageSet('arm_panel_key', state.key);
      toggleHidden('authGate', true);
      toggleHidden('appBody', false);
    } catch (err) {
      showToast(err.message, 'error', 6500);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Entrar al Prospector'; }
    }
  }

  function init() {
    applyTheme(state.theme, false);
    const status = $('jsStatus');
    if (status) { status.textContent = 'Listo para ingresar'; status.classList.add('ok'); }

    on('btnThemeToggle', 'click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark', true));

    on('loginForm', 'submit', (e) => {
      e.preventDefault();
      state.key = $('inpKey').value.trim();
      if (!state.key) return showToast('Ingresá tu ARM_PANEL_KEY.', 'error');
      enterApp();
    });

    document.querySelectorAll('.vchip[data-v]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const v = chip.dataset.v;
        if (state.selectedVerticals.has(v)) {
          if (state.selectedVerticals.size === 1) return;
          state.selectedVerticals.delete(v);
          chip.classList.remove('active');
        } else {
          state.selectedVerticals.add(v);
          chip.classList.add('active');
        }
      });
    });

    on('scanForm', 'submit', async (e) => {
      e.preventDefault();
      const zoneQuery = $('inpZone').value.trim();
      if (!zoneQuery) return;
      const verticals = Array.from(state.selectedVerticals);
      const maxPerVertical = Number($('selMaxPerVertical').value || 4);
      const btn = $('btnScan');
      btn.disabled = true;
      toggleHidden('scanErrorBanner', true);

      let totalScanned = 0;
      const errors = [];

      try {
        for (let i = 0; i < verticals.length; i++) {
          const v = verticals[i];
          const label = VERTICAL_LABELS[v] || v;
          btn.textContent = `Escaneando ${label} (${i + 1}/${verticals.length})...`;
          try {
            const res = await apiPost('/api/arm/prospector', {
              action: 'scan_zone',
              zoneQuery,
              verticals: [v],
              maxPerVertical,
            });
            totalScanned += Number(res.scannedCount || 0);
            if (res.warning) errors.push(`${label}: ${res.warning}`);
            await loadProspects();
          } catch (err) {
            errors.push(`${label}: ${err.message}`);
            // Si falta clave/permiso/billing en Google Cloud, frenar el resto para no repetir el error
            if (/SERPER_API_KEY|créditos|Google Cloud|API key|facturación|habilitá|GOOGLE_PLACES_API_KEY|arm_prospects/i.test(err.message)) {
              break;
            }
          }
        }

        if (errors.length > 0) {
          setText('scanErrorBanner', errors.join(' | '));
          toggleHidden('scanErrorBanner', false);
        }
        if (totalScanned > 0) {
          showToast(`Escaneo completo: ${totalScanned} comercios analizados.`, 'success', 5000);
        } else if (errors.length > 0) {
          showToast(errors[0], 'error', 8500);
        } else {
          showToast(`Sin resultados nuevos para "${zoneQuery}".`, 'info', 5000);
        }
      } finally {
        btn.disabled = false;
        btn.textContent = 'Escanear zona';
      }
    });

    document.querySelectorAll('.stab[data-seg]').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.stab[data-seg]').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        state.segFilter = tab.dataset.seg;
        renderCards();
      });
    });

    on('selStatusFilter', 'change', (e) => {
      state.statusFilter = e.target.value;
      renderCards();
    });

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
