(function () {
  const state = {
    key: localStorage.getItem('arm_panel_key') || '',
    tenant: localStorage.getItem('arm_tenant_slug') || 'corralon-piloto-sur',
    operator: localStorage.getItem('arm_operator') || 'Luis',
    filter: 'handoff',
    search: '',
    conversations: [],
    selectedId: null,
    lastMsgCount: 0,
    voiceConfig: { mode: 'off', provider: 'elevenlabs', voice: '', instructions: '' },
    voicesLoaded: false,
    parsedCatalog: [],
    timer: null,
  };

  const $ = (id) => document.getElementById(id);

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&' + 'amp;')
      .replace(/</g, '&' + 'lt;')
      .replace(/>/g, '&' + 'gt;')
      .replace(/"/g, '&' + 'quot;')
      .replace(/'/g, '&' + '#39;');
  }

  function showToast(msg, type = 'info', ttl = 5500) {
    if (!msg) return;
    if (!$('authGate').classList.contains('hidden') && type === 'error') {
      const authErr = $('authError');
      authErr.textContent = msg;
      authErr.classList.remove('hidden');
      return;
    }

    const stack = $('toastStack');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="toast-close" aria-label="Cerrar">✕</button>`;
    el.querySelector('.toast-close').addEventListener('click', () => el.remove());
    stack.appendChild(el);

    if (ttl > 0) {
      setTimeout(() => {
        if (el.isConnected) el.remove();
      }, ttl);
    }
  }

  function clearAuthError() {
    const authErr = $('authError');
    authErr.classList.add('hidden');
    authErr.textContent = '';
  }

  function fmtTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  }

  function isSimulatedNumber(externalId) {
    const clean = String(externalId || '').replace(/\D/g, '');
    return clean.startsWith('549110000') || clean.startsWith('54110000');
  }

  function hasPlaceholderVoiceId(voiceId) {
    return /PEGA_ACA/i.test(String(voiceId || ''));
  }

  function updateVoiceButton() {
    const btn = $('btnVoiceConfig');
    const vc = state.voiceConfig || {};
    const modeLabels = { off: 'Solo texto', mirror: 'Espejo', always: 'Siempre' };
    const label = modeLabels[vc.mode] || 'Solo texto';

    if (hasPlaceholderVoiceId(vc.voice)) {
      btn.textContent = '⚠️ Voz: revisar ID';
      btn.classList.add('btn-voice-warn');
      btn.classList.remove('btn-ghost');
    } else {
      btn.textContent = `🎙️ Voz: ${label}`;
      btn.classList.remove('btn-voice-warn');
      btn.classList.add('btn-ghost');
    }
  }

  function getInitials(contact) {
    const name = String(contact?.full_name || '').trim();
    if (name && name.toLowerCase() !== 'cliente') {
      const parts = name.split(/\s+/).slice(0, 2);
      return parts.map((p) => p[0]?.toUpperCase() || '').join('');
    }
    const digits = String(contact?.external_id || '').replace(/\D/g, '');
    return digits.slice(-2) || 'WA';
  }

  async function apiRequest(path, options = {}) {
    const res = await fetch(path, options);
    const raw = await res.text();
    let data = null;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      throw new Error(`El endpoint ${path.split('?')[0]} devolvió respuesta inválida (HTTP ${res.status}).`);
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

  // Parser flexible de CSV / TSV (Excel y Google Sheets en español)
  function parseArgentineNumber(raw) {
    let s = String(raw ?? '').replace(/[^0-9.,-]/g, '').trim();
    if (!s) return null;
    const hasComma = s.includes(',');
    const hasDot = s.includes('.');
    if (hasComma && hasDot) {
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        s = s.replace(/,/g, '');
      }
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
      'descripcion', 'description', 'tipo', 'item_type', 'moneda', 'currency', 'categoria',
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
        is_active: true,
      });
    }
    return parsed;
  }

  function renderCatalogPreview() {
    const items = parseCatalogText($('txtCatalogRaw').value);
    state.parsedCatalog = items;
    $('catalogParseSummary').textContent = `Vista previa (${items.length} ítems detectados)`;
    $('btnImportCatalog').disabled = items.length === 0;

    const box = $('catalogPreviewBox');
    if (items.length === 0) {
      box.innerHTML = '<div class="field-hint">Pegá filas arriba o subí un CSV para previsualizar antes de guardar.</div>';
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

  async function openCatalogModal() {
    $('catalogModalBackdrop').classList.remove('hidden');
    $('catalogCurrentCount').textContent = 'Consultando catálogo actual...';
    renderCatalogPreview();
    try {
      const res = await apiPost('/api/arm/action', { action: 'list_catalog' });
      const activeCount = (res.items || []).filter((i) => i.is_active !== false).length;
      $('catalogCurrentCount').textContent = `${activeCount} ítems activos en este negocio`;
    } catch (err) {
      $('catalogCurrentCount').textContent = 'No se pudo consultar el total actual';
      showToast(err.message, 'error');
    }
  }

  function closeCatalogModal() {
    $('catalogModalBackdrop').classList.add('hidden');
  }

  function downloadCsvTemplate() {
    const csv = [
      'sku;titulo;precio;precio_mayorista;stock;descripcion;tipo;moneda',
      'CEM-50KG;Cemento Loma Negra 50kg;11500;10200;120;Bolsa 50kg uso general;product;ARS',
      'ARE-BOL;Arena fina bolson 1m3;38000;34500;40;Bolson 1 metro cubico;product;ARS',
      'POL-FLETE;Politica de fletes;0;0;999;Envio gratis zona sur desde $250000;policy;ARS',
    ].join('\n');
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

  function isHumanNeeded(c) {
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
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  }

  function renderList() {
    const handoffConvs = state.conversations.filter(isHumanNeeded);
    const aiConvs = state.conversations.filter((c) => !isHumanNeeded(c));

    $('cntHandoff').textContent = handoffConvs.length;
    $('cntAi').textContent = aiConvs.length;
    $('cntAll').textContent = state.conversations.length;

    let list = state.conversations;
    if (state.filter === 'handoff') list = handoffConvs;
    if (state.filter === 'ai') list = aiConvs;
    list = list.filter((c) => matchesSearch(c, state.search));

    const box = $('convList');
    if (list.length === 0) {
      box.innerHTML = '<div class="empty">No hay conversaciones que coincidan con este filtro.</div>';
      return;
    }

    box.innerHTML = list.map((c) => {
      const contact = c.contact || {};
      const name = contact.full_name
        ? `${contact.full_name} · ${contact.external_id}`
        : (contact.external_id || c.id.slice(0, 8));
      const prio = c.open_handoff?.priority;
      const isUrgent = prio === 'rojo';
      const isPaused = c.status !== 'ai_active';
      const avatarClass = isUrgent ? 'urgent' : (isPaused ? 'paused' : 'ai');

      const statusBadge = isPaused
        ? `<span class="pill ${isUrgent ? 'pill-red' : 'pill-amber'}">${isUrgent ? 'ROJO' : 'PAUSADO'}</span>`
        : (c.open_handoff
          ? '<span class="pill pill-red">ALERTA</span>'
          : '<span class="pill pill-green">IA</span>');

      const testBadge = isSimulatedNumber(contact.external_id)
        ? '<span class="pill pill-muted">TEST</span>'
        : '';

      const reason = c.open_handoff?.reason
        || Object.values(c.collected_slots || {}).slice(0, 2).join(' · ')
        || c.current_step
        || '';

      return `
        <div class="item ${state.selectedId === c.id ? 'selected' : ''}" data-id="${esc(c.id)}">
          <div class="avatar ${avatarClass}">${esc(getInitials(contact))}</div>
          <div class="item-body">
            <div class="item-top">
              <div class="item-name">${esc(name)}</div>
              <div class="item-badges">${testBadge}${statusBadge}</div>
            </div>
            <div class="item-sub">
              <span class="item-reason">${esc(reason)}</span>
              <span>${esc(fmtTime(c.updated_at))}</span>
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
    $('tenantBadge').textContent = data.tenant?.slug || state.tenant;

    const roleBadge = $('roleBadge');
    roleBadge.textContent = data.tenant?.access_role === 'admin' ? 'Admin' : 'Cliente';
    roleBadge.classList.remove('hidden');

    if (data.tenant?.voice_config) {
      state.voiceConfig = data.tenant.voice_config;
      updateVoiceButton();
    }
    $('syncLabel').textContent = `Actualizado ${fmtTime(new Date().toISOString())}`;
    renderList();
    return data;
  }

  async function selectConversation(id, silent = false) {
    const changed = state.selectedId !== id;
    state.selectedId = id;
    renderList();
    if (!silent) {
      $('sidebar').classList.add('hidden-mobile');
      $('chatPane').classList.remove('hidden-mobile');
    }

    const data = await apiGet(
      `/api/arm/inbox?tenantSlug=${encodeURIComponent(state.tenant)}&conversationId=${encodeURIComponent(id)}`
    );
    const { conversation, contact, messages, handoffs } = data;

    $('emptyChat').classList.add('hidden');
    $('activeChat').classList.remove('hidden');

    const title = contact?.full_name
      ? `${contact.full_name} (${contact.external_id})`
      : (contact?.external_id || conversation.id);
    $('chatTitle').textContent = title;
    $('chatTestPill').classList.toggle('hidden', !isSimulatedNumber(contact?.external_id));

    const isPaused = conversation.status !== 'ai_active';
    const openHandoff = (handoffs || []).find((h) => !h.resolved_at);

    const pill = $('chatStatusPill');
    pill.className = `pill ${isPaused ? 'pill-amber' : 'pill-green'}`;
    pill.textContent = isPaused ? 'Atención Humana (Pausado)' : 'Bot IA Activo';

    $('btnPause').classList.toggle('hidden', isPaused);
    $('btnResume').classList.toggle('hidden', !isPaused && !openHandoff);

    const slots = Object.entries(conversation.collected_slots || {})
      .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '');

    $('infoStrip').classList.toggle('hidden', !openHandoff && slots.length === 0);

    const hBox = $('handoffBox');
    if (openHandoff) {
      hBox.classList.remove('hidden');
      hBox.textContent = `🚨 [${(openHandoff.priority || 'amarillo').toUpperCase()}] ${openHandoff.reason || ''}\n${openHandoff.summary_3_lines || ''}`;
    } else {
      hBox.classList.add('hidden');
    }

    $('slotsWrap').innerHTML = slots
      .map(([k, v]) => `<span class="slot-chip"><b>${esc(k)}:</b> ${esc(v)}</span>`)
      .join('');

    const msgBox = $('messagesBox');
    const totalMsgs = (messages || []).length;
    if (!silent || changed || totalMsgs !== state.lastMsgCount) {
      const wasAtBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 90;
      const html = [];
      for (const m of messages || []) {
        const role = m.sender_type === 'human' ? 'human' : (m.sender_type === 'ai' ? 'ai' : 'user');
        const label = role === 'human' ? 'Asesor' : (role === 'ai' ? 'IA' : 'Cliente');
        const parts = role === 'ai'
          ? String(m.content || '').split('||').map((s) => s.trim()).filter(Boolean)
          : [m.content || ''];
        for (const part of parts) {
          html.push(`
            <div class="msg ${role}">
              ${esc(part)}
              <div class="msg-meta">${label} · ${esc(fmtTime(m.created_at))}</div>
            </div>
          `);
        }
      }
      msgBox.innerHTML = html.join('') || '<div class="empty">Sin mensajes aún.</div>';
      state.lastMsgCount = totalMsgs;
      if (changed || !silent || wasAtBottom) msgBox.scrollTop = msgBox.scrollHeight;
    }
  }

  async function runAction(action, extra = {}) {
    if (!state.selectedId) return;
    try {
      await apiPost('/api/arm/action', {
        action,
        conversationId: state.selectedId,
        operatorName: state.operator,
        ...extra,
      });

      if (action === 'pause_bot') showToast('Bot pausado: ahora atendés en modo humano.', 'info');
      if (action === 'resume_bot') showToast('Handoff cerrado y bot IA reactivado.', 'success');
      if (action === 'send_reply') showToast('Respuesta enviada al WhatsApp del cliente.', 'success');

      await Promise.all([loadList(), selectConversation(state.selectedId, true)]);
    } catch (err) {
      showToast(err.message, 'error', 7500);
    }
  }

  function syncVoiceModalFields() {
    const provider = $('selVoiceProvider').value;
    $('voiceInstructionsWrap').classList.toggle('hidden', provider !== 'openai');
    $('voicePlaceholderWarn').classList.toggle('hidden', !hasPlaceholderVoiceId($('inpVoiceId').value));
  }

  async function openVoiceModal() {
    const vc = state.voiceConfig || {};
    $('selVoiceMode').value = vc.mode || 'off';
    $('selVoiceProvider').value = vc.provider || 'elevenlabs';
    $('inpVoiceId').value = vc.voice || '';
    $('inpVoiceInstructions').value = vc.instructions || '';
    syncVoiceModalFields();
    $('voiceModalBackdrop').classList.remove('hidden');

    if (!state.voicesLoaded && $('selVoiceProvider').value === 'elevenlabs') {
      state.voicesLoaded = true;
      try {
        const res = await apiPost('/api/arm/action', { action: 'list_voices' });
        if (Array.isArray(res.voices) && res.voices.length > 0) {
          const sel = $('selVoicePreset');
          sel.innerHTML = '<option value="">— Elegir una voz de tu cuenta —</option>' +
            res.voices.map((v) => `<option value="${esc(v.id)}">${esc(v.name)} (${esc(v.category || 'voz')})</option>`).join('');
          if (vc.voice) sel.value = vc.voice;
          $('voicePresetWrap').classList.remove('hidden');
        } else if (res.note) {
          $('voiceListHint').textContent = res.note;
        }
      } catch {
        // Degrada silenciosamente a entrada manual
      }
    }
  }

  function closeVoiceModal() {
    $('voiceModalBackdrop').classList.add('hidden');
  }

  async function enterApp() {
    const btn = $('btnLogin');
    btn.disabled = true;
    btn.textContent = 'Conectando...';
    clearAuthError();

    try {
      await loadList();
      localStorage.setItem('arm_panel_key', state.key);
      localStorage.setItem('arm_tenant_slug', state.tenant);
      localStorage.setItem('arm_operator', state.operator);

      $('authGate').classList.add('hidden');
      $('appMain').classList.remove('hidden');
      $('headerControls').classList.remove('hidden');
      $('liveBadge').classList.remove('hidden');

      if (state.timer) clearInterval(state.timer);
      state.timer = setInterval(() => {
        if (document.hidden) return;
        loadList().catch((err) => showToast(err.message, 'error'));
        if (state.selectedId) {
          selectConversation(state.selectedId, true).catch((err) => showToast(err.message, 'error'));
        }
      }, 8000);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Entrar al Inbox';
    }
  }

  function init() {
    const status = $('jsStatus');
    status.textContent = '✅ Panel listo — ingresá tu clave de acceso';
    status.classList.add('ok');

    $('loginForm').addEventListener('submit', (e) => {
      e.preventDefault();
      state.key = $('inpKey').value.trim();
      state.tenant = $('inpTenant').value.trim() || 'corralon-piloto-sur';
      state.operator = $('inpOperator').value.trim() || 'Luis';
      if (!state.key) {
        showToast('Ingresá tu clave de acceso', 'error');
        return;
      }
      enterApp();
    });

    $('btnLogout').addEventListener('click', () => {
      localStorage.removeItem('arm_panel_key');
      if (state.timer) clearInterval(state.timer);
      location.reload();
    });

    $('btnRefresh').addEventListener('click', () => {
      loadList()
        .then(() => showToast('Bandeja actualizada.', 'info', 2200))
        .catch((err) => showToast(err.message, 'error'));
      if (state.selectedId) {
        selectConversation(state.selectedId, true).catch((err) => showToast(err.message, 'error'));
      }
    });

    // Modal de Voz
    $('btnVoiceConfig').addEventListener('click', openVoiceModal);
    $('btnCloseVoiceModal').addEventListener('click', closeVoiceModal);
    $('btnCancelVoiceModal').addEventListener('click', closeVoiceModal);
    $('voiceModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('voiceModalBackdrop')) closeVoiceModal();
    });

    $('selVoiceProvider').addEventListener('change', syncVoiceModalFields);
    $('inpVoiceId').addEventListener('input', syncVoiceModalFields);
    $('selVoicePreset').addEventListener('change', (e) => {
      if (e.target.value) {
        $('inpVoiceId').value = e.target.value;
        syncVoiceModalFields();
      }
    });
    $('btnClearVoiceId').addEventListener('click', () => {
      $('inpVoiceId').value = '';
      $('selVoicePreset').value = '';
      syncVoiceModalFields();
    });

    $('voiceConfigForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = $('btnSaveVoice');
      const voiceVal = $('inpVoiceId').value.trim();
      if (hasPlaceholderVoiceId(voiceVal)) {
        showToast('Reemplazá el texto PEGA_ACA... por un Voice ID real o tocá "Usar global".', 'error');
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = 'Guardando...';
      try {
        const res = await apiPost('/api/arm/action', {
          action: 'update_voice_config',
          voiceMode: $('selVoiceMode').value,
          ttsProvider: $('selVoiceProvider').value,
          ttsVoice: voiceVal,
          ttsInstructions: $('inpVoiceInstructions').value.trim(),
        });
        state.voiceConfig = res.voice_config;
        updateVoiceButton();
        closeVoiceModal();
        showToast('Configuración de voz guardada en Supabase.', 'success');
      } catch (err) {
        showToast(err.message, 'error', 7000);
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Guardar cambios';
      }
    });

    // Modal de Catálogo
    $('btnCatalogModal').addEventListener('click', openCatalogModal);
    $('btnCloseCatalogModal').addEventListener('click', closeCatalogModal);
    $('btnCancelCatalogModal').addEventListener('click', closeCatalogModal);
    $('catalogModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('catalogModalBackdrop')) closeCatalogModal();
    });
    $('btnDownloadCsvTpl').addEventListener('click', downloadCsvTemplate);
    $('btnPickCsvFile').addEventListener('click', () => $('inpCsvFile').click());
    $('inpCsvFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      $('txtCatalogRaw').value = await file.text();
      renderCatalogPreview();
      e.target.value = '';
    });
    $('txtCatalogRaw').addEventListener('input', renderCatalogPreview);

    $('catalogImportForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.parsedCatalog.length === 0) return;
      const btn = $('btnImportCatalog');
      btn.disabled = true;
      btn.textContent = 'Importando...';
      try {
        const res = await apiPost('/api/arm/action', {
          action: 'import_catalog',
          items: state.parsedCatalog,
          deactivateMissing: $('chkDeactivateMissing').checked,
        });
        showToast(
          `Catálogo actualizado: ${res.created} nuevos, ${res.updated} actualizados${res.deactivated ? `, ${res.deactivated} desactivados` : ''}.`,
          'success',
          6500
        );
        $('txtCatalogRaw').value = '';
        renderCatalogPreview();
        await openCatalogModal();
      } catch (err) {
        showToast(err.message, 'error', 7500);
      } finally {
        btn.disabled = state.parsedCatalog.length === 0;
        btn.textContent = 'Importar / Actualizar catálogo';
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!$('voiceModalBackdrop').classList.contains('hidden')) closeVoiceModal();
        if (!$('catalogModalBackdrop').classList.contains('hidden')) closeCatalogModal();
      }
    });

    $('btnBackMobile').addEventListener('click', () => {
      $('sidebar').classList.remove('hidden-mobile');
      $('chatPane').classList.add('hidden-mobile');
    });

    $('btnPause').addEventListener('click', () => runAction('pause_bot'));
    $('btnResume').addEventListener('click', () => runAction('resume_bot'));

    $('searchInput').addEventListener('input', (e) => {
      state.search = e.target.value.trim();
      renderList();
    });

    $('searchInput').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.target.value = '';
        state.search = '';
        renderList();
      }
    });

    $('quickReplies').querySelectorAll('.qr-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const input = $('replyInput');
        input.value = chip.dataset.text || '';
        input.focus();
      });
    });

    $('replyForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('replyInput');
      const text = input.value.trim();
      if (!text) return;
      $('btnSend').disabled = true;
      try {
        await runAction('send_reply', { text });
        input.value = '';
      } finally {
        $('btnSend').disabled = false;
      }
    });

    $('replyInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        $('replyForm').requestSubmit();
      }
    });

    document.querySelectorAll('.tab').forEach((t) => {
      t.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
        t.classList.add('active');
        state.filter = t.dataset.filter;
        renderList();
      });
    });

    if (state.key) {
      $('inpKey').value = state.key;
      $('inpTenant').value = state.tenant;
      $('inpOperator').value = state.operator;
      enterApp();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
