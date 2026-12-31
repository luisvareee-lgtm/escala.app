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

  async function copyToClipboard(text) {
    const str = String(text || '').trim();
    if (!str) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(str);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function buildWhatsAppUrl(phone, text) {
    const digits = String(phone || '').replace(/\D+/g, '');
    if (digits.length < 8) return '';
    let normalized = digits;
    if (normalized.startsWith('0')) normalized = normalized.slice(1);
    if (!normalized.startsWith('54')) normalized = '549' + normalized;
    return `https://wa.me/${normalized}?text=${encodeURIComponent(String(text || ''))}`;
  }

  const PAIN_LABELS = {
    atencion: 'Atención',
    reclamos: 'Reclamos',
    calidad: 'Calidad',
    demoras: 'Demoras',
    retencion: 'Retención',
    visitas: 'Visitas/Turnos',
  };

    const SKILL_LABELS = {
    kitchen_kds: 'Comandas /arm-cocina',
    vision_lists: 'Visión listas/comprobantes',
    appointments: 'Agenda turnos',
    reputation_recovery: 'Recuperador + Reseñas',
    sales_closer: 'Cierre comercial',
    faq_onboarding: 'FAQ clientes nuevos',
    owner_copilot: 'Copiloto dueño',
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
    navCollapsed: storageGet('arm_nav_collapsed', '0') === '1',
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

  // Selección táctica Top 6: 4 Seg. A sin churn + 2 Seg. B sin churn (completa por score sin churn)
  function pickTacticalTop6(list) {
    const clean = list.filter((p) => !p.expert?.churn_warning);
    const segA = clean.filter((p) => p.segment === 'A').sort((a, b) => (b.score || 0) - (a.score || 0));
    const segB = clean.filter((p) => p.segment === 'B').sort((a, b) => (b.score || 0) - (a.score || 0));

    const picked = [];
    const usedIds = new Set();

    for (const item of segA.slice(0, 4)) {
      picked.push(item);
      usedIds.add(item.id);
    }
    for (const item of segB.slice(0, 2)) {
      if (picked.length < 6 && !usedIds.has(item.id)) {
        picked.push(item);
        usedIds.add(item.id);
      }
    }

    // Completar hasta 6 priorizando sin churn, luego el resto por score
    const restClean = clean.filter((p) => !usedIds.has(p.id)).sort((a, b) => (b.score || 0) - (a.score || 0));
    for (const item of restClean) {
      if (picked.length >= 6) break;
      picked.push(item);
      usedIds.add(item.id);
    }
    if (picked.length < 6) {
      const restAll = list.filter((p) => !usedIds.has(p.id)).sort((a, b) => (b.score || 0) - (a.score || 0));
      for (const item of restAll) {
        if (picked.length >= 6) break;
        picked.push(item);
      }
    }
    return picked;
  }


  function applyProspNavCollapsed(collapsed, persist = true) {
    state.navCollapsed = Boolean(collapsed);
    const bodyEl = $('appBody');
    if (bodyEl) bodyEl.classList.toggle('nav-collapsed', state.navCollapsed);
    if (persist) storageSet('arm_nav_collapsed', state.navCollapsed ? '1' : '0');
    const colBtn = $('btnNavCollapseDesktop');
    if (colBtn) colBtn.setAttribute('data-tip', state.navCollapsed ? 'Expandir barra ([)' : 'Colapsar menú ([)');
  }
  function openMobileProspNav() {
    $('prospNavSidebar')?.classList.add('open-mobile');
    $('navMobileBackdrop')?.classList.add('open');
  }
  function closeMobileProspNav() {
    $('prospNavSidebar')?.classList.remove('open-mobile');
    $('navMobileBackdrop')?.classList.remove('open');
  }
  function toggleProspNav() {
    if (window.innerWidth <= 860) {
      if ($('prospNavSidebar')?.classList.contains('open-mobile')) closeMobileProspNav();
      else openMobileProspNav();
    } else {
      applyProspNavCollapsed(!state.navCollapsed, true);
    }
  }

  function renderStats() {
    const st = state.stats || { total: 0, segments: { A: 0, B: 0, C: 0 }, pains: {}, pending_ai_upgrade: 0 };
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
    setText('navProspAllPill', String(st.total || 0));
    setText('navSegAPill', String(st.segments?.A || 0));
    setText('navSegBPill', String(st.segments?.B || 0));
    setText('navSegCPill', String(st.segments?.C || 0));

    const pendingAi = Number(st.pending_ai_upgrade || 0);
    setText('cntPendingAi', String(pendingAi));
    toggleHidden('btnUpgradeBatch', pendingAi === 0);
  }

  function renderCards() {
    const grid = $('cardsGrid');
    if (!grid) return;

    let baseList = [...state.prospects];
    if (state.statusFilter !== 'all') {
      baseList = baseList.filter((p) => p.visit_status === state.statusFilter);
    }

    let list = baseList;
    if (state.segFilter === 'top6') {
      list = pickTacticalTop6(baseList);
      const cntA = list.filter((p) => p.segment === 'A').length;
      const cntB = list.filter((p) => p.segment === 'B').length;
      const cntC = list.filter((p) => p.segment === 'C').length;
      setText(
        'mixNote',
        list.length
          ? `Mix táctico sugerido para salir hoy (${cntA} urgencia · ${cntB} blindaje${cntC ? ` · ${cntC} líder` : ''}) — prioriza Fit ARM + Caja evitando alertas de churn.`
          : ''
      );
      toggleHidden('mixNote', list.length === 0);
    } else {
      toggleHidden('mixNote', true);
      if (['A', 'B', 'C'].includes(state.segFilter)) {
        list = baseList.filter((p) => p.segment === state.segFilter);
      }
    }

    if (list.length === 0) {
      grid.innerHTML = '<div class="empty-state">No hay comercios en esta vista. Elegí una zona arriba y tocá <b>Escanear zona</b>.</div>';
      return;
    }

    grid.innerHTML = list.map((p) => {
      const ex = p.expert || {};
      const starGap = ex.star_gap || {};
      const evidence = ex.evidence_quote || null;

      const archBadgeClass = p.segment === 'A'
        ? 'badge-rose'
        : (p.segment === 'B' ? 'badge-amber' : 'badge-emerald');
      const archLabel = ex.archetype_label || (p.segment === 'A' ? 'Dolor operativo' : (p.segment === 'B' ? 'Blindaje' : 'Líder'));

      const painHtml = (p.pain_tags || [])
        .map((t) => `<span class="badge ${t === 'calidad' ? 'badge-amber' : 'badge-rose'}">${esc(PAIN_LABELS[t] || t)}</span>`)
        .join('');

      const ratingStr = p.rating !== null && p.rating !== undefined
        ? `${Number(p.rating).toFixed(1)} ★ (${p.user_rating_count || 0})`
        : `Sin puntaje (${p.user_rating_count || 0})`;

      const counterPitch = ex.counter_pitch || p.ai_pitch || '';
      const whatsappPitch = ex.whatsapp_pitch || '';
      const waHref = buildWhatsAppUrl(p.phone, whatsappPitch);

      return `
        <article class="pcard seg-${esc(p.segment || 'B')} ${ex.churn_warning ? 'has-churn' : ''}">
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

          <div class="metrics-strip">
            <div class="metric-pill">
              <span class="metric-k">Fit ARM</span>
              <span class="metric-v">${esc(ex.fit_score ?? 0)} / 40</span>
            </div>
            <div class="metric-pill">
              <span class="metric-k">Caja / Tráfico</span>
              <span class="metric-v">${esc(ex.capacity_score ?? 0)} / 25</span>
            </div>
            <div class="metric-pill highlight" title="${esc(starGap.label || '')}">
              <span class="metric-k">Brecha 5★</span>
              <span class="metric-v">${esc(starGap.short_badge || ratingStr)}</span>
            </div>
          </div>

          <div class="badges-row">
            <span class="badge ${archBadgeClass}">${esc(archLabel)}</span>
            <span class="badge">${esc(ratingStr)}</span>
            ${p.recommended_module ? `<span class="badge badge-blue">${esc(p.recommended_module)}</span>` : ''}
            ${ex.customization ? '<span class="badge badge-emerald">Personalizado</span>' : ''}${ex.council ? '<span class="badge badge-violet">Consejo 6x listo</span>' : (ex.ai_upgraded ? '<span class="badge badge-violet">IA v19</span>' : '')}
            ${painHtml}
          </div>

          ${ex.churn_warning ? `
            <div class="churn-banner">
              <b>Alerta Churn (${esc(ex.churn_penalty || -12)} pts):</b> ${esc(ex.churn_reason || 'Posible problema de calidad de producto.')}
            </div>
          ` : ''}

          ${evidence ? `
            <div class="evidence-box ${evidence.kind === 'praise' ? 'praise' : ''}">
              <div class="evidence-head">
                ${evidence.kind === 'praise' ? 'Elogio en mano' : 'Prueba en mano'}
                ${evidence.rating ? ` · ${esc(evidence.rating)}★` : ''}${evidence.when ? ` · ${esc(evidence.when)}` : ''}
              </div>
              “${esc(evidence.text)}”
            </div>
          ` : ''}

          <div class="diag-box">${esc(p.ai_diagnosis || '')}</div>

          <div class="script-card script-counter">
            <div class="script-head">
              <span class="script-title">Guión Mostrador (15 seg)</span>
              <button type="button" class="btn-ghost btn-xs btn-copy-counter" data-id="${esc(p.id)}">Copiar</button>
            </div>
            <div>${esc(counterPitch)}</div>
          </div>

          ${whatsappPitch ? `
            <div class="script-card script-wa">
              <div class="script-head">
                <span class="script-title">Mensaje WhatsApp (3 líneas)</span>
                <div class="script-btns">
                  <button type="button" class="btn-ghost btn-xs btn-copy-wa" data-id="${esc(p.id)}">Copiar</button>
                  ${waHref ? `<a href="${esc(waHref)}" target="_blank" rel="noopener" class="btn-link btn-xs">Abrir WA</a>` : ''}
                </div>
              </div>
              <div>${esc(whatsappPitch)}</div>
            </div>
          ` : ''}

          ${ex.council ? `
            <details class="council-box" open>
              <summary>
                <span>Consejo 6x · ${esc(ex.council.winning_model || 'Agente a medida')}</span>
                <span class="badge badge-violet">Consenso ${esc(ex.council.consensus_level || 'Alto')}</span>
              </summary>
              <div class="council-body">
                <div>${esc(ex.council.consensus_summary || '')}</div>
                <div class="badges-row">
                  ${(ex.council.recommended_skills || []).map((sk) => `<span class="badge badge-blue">${esc(SKILL_LABELS[sk] || sk)}</span>`).join('')}
                  <span class="badge badge-emerald">${esc((ex.council.knowledge_items || []).length)} ítems listos para Demo</span>
                </div>
                ${(ex.council.votes || []).length ? `
                  <div class="council-votes">
                    ${(ex.council.votes || []).map((v) => `
                      <div class="vote-item">
                        <div class="vote-head">
                          <span>${esc(v.label || v.role)}</span>
                          <span class="vote-weight">${esc(v.weight || 3)}/5</span>
                        </div>
                        <div class="vote-txt">${esc(v.insight || '')}</div>
                      </div>
                    `).join('')}
                  </div>
                ` : ''}
                ${(ex.council.public_sources || []).length ? `
                  <div class="council-sources">
                    <b>Fuentes públicas ingeridas (${esc(ex.council.public_sources.length)}):</b>
                    ${ex.council.public_sources.slice(0, 3).map((s) => `<span>· ${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a>` : esc(s.title || '')}</span>`).join('')}
                  </div>
                ` : ''}
              </div>
            </details>
          ` : ''}

          ${ex.top_objection ? `
            <details class="obj-box">
              <summary>
                <span>Objeción probable #1</span>
                <span style="font-size:11px;color:var(--muted);">Ver respuesta ▾</span>
              </summary>
              <div class="obj-body">
                <div><b>Dueño:</b> “${esc(ex.top_objection)}”</div>
                <div><b>Respuesta:</b> ${esc(ex.objection_reply || '')}</div>
              </div>
            </details>
          ` : ''}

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
              <button type="button" class="btn-violet btn-sm btn-council" data-id="${esc(p.id)}" title="Correr Consejo de 6 Especialistas + Ingesta Pública (Web/Redes)">${ex.council ? 'Re-votar' : 'Consejo IA'}</button>
              <button type="button" class="btn-sm btn-customize" data-id="${esc(p.id)}" title="Relevar y aplicar personalización operativa con el dueño">${ex.customization ? 'Editar ficha' : 'Personalizar'}</button>
              <button type="button" class="btn-emerald btn-sm btn-create-demo" data-id="${esc(p.id)}">${ex.council ? 'Demo Pre-entrenada' : 'Crear Demo 30s'}</button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('.btn-copy-counter').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const p = state.prospects.find((x) => x.id === btn.dataset.id);
        if (!p) return;
        const ok = await copyToClipboard(p.expert?.counter_pitch || p.ai_pitch || '');
        showToast(ok ? 'Guión de mostrador copiado.' : 'No se pudo copiar.', ok ? 'success' : 'error', 2000);
      });
    });

    grid.querySelectorAll('.btn-copy-wa').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const p = state.prospects.find((x) => x.id === btn.dataset.id);
        if (!p) return;
        const ok = await copyToClipboard(p.expert?.whatsapp_pitch || '');
        showToast(ok ? 'Mensaje de WhatsApp copiado.' : 'No se pudo copiar.', ok ? 'success' : 'error', 2000);
      });
    });

    grid.querySelectorAll('.btn-council').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        btn.disabled = true;
        btn.textContent = 'Analizando 6x...';
        try {
          const res = await apiPost('/api/arm/prospector', { action: 'run_council', id });
          if (res.prospect) {
            const idx = state.prospects.findIndex((x) => x.id === id);
            if (idx >= 0) state.prospects[idx] = res.prospect;
          }
          const itemsCnt = (res.council?.knowledge_items || []).length;
          showToast(`Consejo listo: ${res.council?.winning_model || 'Blueprint generado'} (${itemsCnt} ítems ingeridos).`, 'success', 4200);
          renderCards();
        } catch (err) {
          showToast(err.message, 'error', 6500);
          btn.disabled = false;
          btn.textContent = 'Consejo IA';
        }
      });
    });

    grid.querySelectorAll('.btn-customize').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = state.prospects.find((x) => x.id === btn.dataset.id);
        if (p) openCustomModal(p);
      });
    });

    grid.querySelectorAll('.btn-reanalyze').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        btn.disabled = true;
        btn.textContent = '...';
        try {
          const res = await apiPost('/api/arm/prospector', { action: 'reanalyze_prospect', id });
          if (res.prospect) {
            const idx = state.prospects.findIndex((x) => x.id === id);
            if (idx >= 0) state.prospects[idx] = res.prospect;
          }
          showToast('Guión experto actualizado con Gemini.', 'success', 2600);
          await loadProspects();
        } catch (err) {
          showToast(err.message, 'error', 5000);
          btn.disabled = false;
          btn.textContent = 'IA';
        }
      });
    });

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
          const council = p.expert?.council || null;
          const injectedItems = Array.isArray(council?.knowledge_items) ? council.knowledge_items : [];
          const res = await apiPost('/api/arm/action', {
            action: 'create_quick_demo',
            name: p.name,
            verticalKey: p.vertical_key || 'bazar',
            voiceMode: council?.recommended_voice_mode || 'mirror',
            googleReviewUrl: p.google_review_url || '',
            items: injectedItems,
            activateNow: true,
          });
          storageSet('arm_tenant_slug', res.tenant.slug);
          if (p.expert?.customization) {
            await apiPost('/api/arm/prospector', {
              action: 'save_customization',
              id: p.id,
              tenantSlug: res.tenant.slug,
              applyToTenant: true,
              customization: p.expert.customization,
            }).catch(() => {});
          }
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


  function openCustomModal(prospect) {
    if (!prospect) return;
    const ex = prospect.expert || {};
    const c = ex.customization || {};
    const v = String(prospect.vertical_key || '').toLowerCase();
    const defaultMode = (v === 'servicios' || v === 'eventos') ? 'on_site' : 'in_shop';

    if ($('custProspectId')) $('custProspectId').value = prospect.id;
    setText('customModalTitle', `Personalizar · ${prospect.name}`);
    setText(
      'customModalSub',
      ex.linked_tenant_slug
        ? `Vinculado a tenant "${ex.linked_tenant_slug}" — los cambios se aplican directo al agente.`
        : 'Relevá los datos con el dueño; al crear la Demo se aplicarán automáticamente.'
    );
    if ($('custServiceMode')) $('custServiceMode').value = c.service_mode || defaultMode;
    const isBarberGuess = /barber/i.test(`${prospect.name || ''} ${prospect.category || ''}`);
    if ($('custQueueMode')) $('custQueueMode').value = String(c.queue_mode !== undefined ? Boolean(c.queue_mode) : isBarberGuess);
    if ($('custAvgMin')) $('custAvgMin').value = String(c.avg_service_min || 25);
    if ($('custFeePolicy')) $('custFeePolicy').value = c.visit_fee_policy || 'catalog_defined';
    if ($('custResources')) $('custResources').value = Array.isArray(c.resources) ? c.resources.join(', ') : '';
    if ($('custHours')) $('custHours').value = c.business_hours_summary || '';
    if ($('custDepositAmount')) $('custDepositAmount').value = c.deposit_amount || '';
    if ($('custVoiceMode')) $('custVoiceMode').value = c.voice_mode || ex.council?.recommended_voice_mode || 'mirror';
    if ($('custDepositUrl')) $('custDepositUrl').value = c.deposit_payment_url || '';
    if ($('custReviewUrl')) $('custReviewUrl').value = c.google_review_url || prospect.google_review_url || '';
    if ($('custCalWebhook')) $('custCalWebhook').value = c.calendar_webhook_url || '';
    if ($('custFlowId')) $('custFlowId').value = c.whatsapp_flow_id || '';
    if ($('custFlowCta')) $('custFlowCta').value = c.whatsapp_flow_cta || '';
    if ($('custFlowMode')) $('custFlowMode').value = c.whatsapp_flow_mode === 'published' ? 'published' : 'draft';
    const defScr = v === 'estetica' || v === 'salud' ? 'SALUD_INTAKE' : (v === 'servicios' ? 'TECNICO_INTAKE' : 'VET_INTAKE');
    if ($('custFlowScreen')) $('custFlowScreen').value = c.whatsapp_flow_screen || defScr;
    if ($('custIgId')) $('custIgId').value = c.ig_account_id || '';
    if ($('custFbId')) $('custFbId').value = c.fb_page_id || '';
    if ($('custInstructions')) $('custInstructions').value = c.custom_instructions || '';

    toggleHidden('customModalBackdrop', false);
  }

  function closeCustomModal() {
    toggleHidden('customModalBackdrop', true);
  }

  async function submitCustomization(applyToTenant = false) {
    const id = $('custProspectId')?.value?.trim();
    if (!id) return;
    const btn = applyToTenant ? $('btnSaveCustomApply') : $('btnSaveCustomOnly');
    const prevTxt = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }

    try {
      const res = await apiPost('/api/arm/prospector', {
        action: 'save_customization',
        id,
        applyToTenant,
        customization: {
          service_mode: $('custServiceMode')?.value || 'in_shop',
          queue_mode: $('custQueueMode')?.value === 'true',
          avg_service_min: Number($('custAvgMin')?.value || 25),
          visit_fee_policy: $('custFeePolicy')?.value || 'catalog_defined',
          resources_text: $('custResources')?.value || '',
          business_hours_summary: $('custHours')?.value?.trim() || '',
          deposit_amount: $('custDepositAmount')?.value?.trim() || '',
          voice_mode: $('custVoiceMode')?.value || 'mirror',
          deposit_payment_url: $('custDepositUrl')?.value?.trim() || '',
          google_review_url: $('custReviewUrl')?.value?.trim() || '',
          calendar_webhook_url: $('custCalWebhook')?.value?.trim() || '',
          whatsapp_flow_id: $('custFlowId')?.value?.trim() || '',
          whatsapp_flow_cta: $('custFlowCta')?.value?.trim() || '',
          whatsapp_flow_mode: $('custFlowMode')?.value || 'draft',
          whatsapp_flow_screen: $('custFlowScreen')?.value?.trim() || '',
          ig_account_id: $('custIgId')?.value?.trim() || '',
          fb_page_id: $('custFbId')?.value?.trim() || '',
          custom_instructions: $('custInstructions')?.value?.trim() || '',
        },
      });
      if (res.prospect) {
        const idx = state.prospects.findIndex((x) => x.id === id);
        if (idx >= 0) state.prospects[idx] = res.prospect;
      }
      closeCustomModal();
      renderCards();
      if (applyToTenant && res.appliedToTenant) {
        showToast(`Personalización aplicada en vivo al agente "${res.appliedToTenant}".`, 'success', 4500);
      } else if (applyToTenant) {
        showToast('Ficha guardada. Tocá "Demo Pre-entrenada" para crear el agente con esta personalización.', 'info', 5000);
      } else {
        showToast('Ficha de personalización guardada en el prospecto.', 'success', 3200);
      }
    } catch (err) {
      showToast(err.message, 'error', 6000);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = prevTxt; }
    }
  }

  async function loadProspects() {
    const data = await apiGet('/api/arm/prospector');
    state.prospects = data.prospects || [];
    state.stats = data.stats || null;
    const hasKey = Boolean(data.hasSearchKey ?? data.hasPlacesKey);
    toggleHidden('missingKeyWarn', hasKey);
    if (data.provider === 'serper') {
      setText('providerBadge', 'Serper.dev');
      toggleHidden('providerBadge', false);
    } else if (data.provider === 'google_places') {
      setText('providerBadge', 'Google Places');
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
      toggleHidden('btnToggleNavSidebar', false);
      applyProspNavCollapsed(state.navCollapsed, false);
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
    on('btnToggleNavSidebar', 'click', toggleProspNav);
    on('btnNavCollapseDesktop', 'click', () => applyProspNavCollapsed(!state.navCollapsed, true));
    on('navMobileBackdrop', 'click', closeMobileProspNav);
    const selectSegFromNav = (seg) => {
      closeMobileProspNav();
      const tab = document.querySelector(`.stab[data-seg="${seg}"]`);
      if (tab) tab.click();
    };
    on('navProspHome', 'click', () => selectSegFromNav('all'));
    on('navSegTop6', 'click', () => selectSegFromNav('top6'));
    on('navSegA', 'click', () => selectSegFromNav('A'));
    on('navSegB', 'click', () => selectSegFromNav('B'));
    on('navSegC', 'click', () => selectSegFromNav('C'));
    document.addEventListener('keydown', (e) => {
      if (e.key === '[' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        toggleProspNav();
      } else if (e.key === 'Escape') {
        closeMobileProspNav();
        closeCustomModal();
      }
    });
    on('btnCloseCustomModal', 'click', closeCustomModal);
    on('btnCancelCustomModal', 'click', closeCustomModal);
    on('customModalBackdrop', 'click', (e) => { if (e.target === $('customModalBackdrop')) closeCustomModal(); });
    on('customForm', 'submit', (e) => { e.preventDefault(); submitCustomization(false); });
    on('btnSaveCustomApply', 'click', () => submitCustomization(true));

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

    on('btnUpgradeBatch', 'click', async () => {
      const btn = $('btnUpgradeBatch');
      if (!btn) return;
      const oldHtml = btn.innerHTML;
      btn.disabled = true;
      btn.textContent = 'Enriqueciendo con IA...';
      try {
        const res = await apiPost('/api/arm/prospector', { action: 'reanalyze_batch' });
        showToast(res.note || 'Prospectos enriquecidos.', 'success', 4500);
        await loadProspects();
      } catch (err) {
        showToast(err.message, 'error', 6500);
      } finally {
        btn.disabled = false;
        btn.innerHTML = oldHtml;
        renderStats();
      }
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
          showToast(`Escaneo experto completo: ${totalScanned} comercios analizados.`, 'success', 5000);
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
