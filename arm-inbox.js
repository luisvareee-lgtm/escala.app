(function () {
  const state = {
    key: localStorage.getItem('arm_panel_key') || '',
    tenant: localStorage.getItem('arm_tenant_slug') || 'corralon-piloto-sur',
    operator: localStorage.getItem('arm_operator') || 'Luis',
    filter: 'handoff',
    conversations: [],
    selectedId: null,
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

  function showError(msg) {
    const bar = $('errorBar');
    const authErr = $('authError');
    if (!msg) {
      bar.classList.add('hidden');
      bar.textContent = '';
      authErr.classList.add('hidden');
      authErr.textContent = '';
      return;
    }
    if (!$('authGate').classList.contains('hidden')) {
      authErr.textContent = msg;
      authErr.classList.remove('hidden');
    } else {
      bar.textContent = msg;
      bar.classList.remove('hidden');
    }
  }

  function fmtTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  }

  async function apiRequest(path, options = {}) {
    const res = await fetch(path, options);
    const raw = await res.text();
    let data = null;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      throw new Error(
        `El endpoint ${path.split('?')[0]} devolvió formato inválido (HTTP ${res.status}). Verificá que functions/api/arm/inbox.js y action.js estén desplegados en esta rama.`
      );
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
      body: JSON.stringify(body),
    });
  }

  function isHumanNeeded(c) {
    return c.status !== 'ai_active' || Boolean(c.open_handoff);
  }

  function renderList() {
    const handoffConvs = state.conversations.filter(isHumanNeeded);
    const aiConvs = state.conversations.filter((c) => !isHumanNeeded(c));
    $('cntHandoff').textContent = handoffConvs.length;
    $('cntAi').textContent = aiConvs.length;

    let list = state.conversations;
    if (state.filter === 'handoff') list = handoffConvs;
    if (state.filter === 'ai') list = aiConvs;

    const box = $('convList');
    if (list.length === 0) {
      box.innerHTML = '<div class="empty">No hay conversaciones en esta vista.</div>';
      return;
    }

    box.innerHTML = list.map((c) => {
      const contact = c.contact || {};
      const name = contact.full_name
        ? `${contact.full_name} · ${contact.external_id}`
        : (contact.external_id || c.id.slice(0, 8));
      const prio = c.open_handoff?.priority;
      const badge = c.status !== 'ai_active'
        ? `<span class="pill ${prio === 'rojo' ? 'pill-red' : 'pill-amber'}">${prio === 'rojo' ? 'ROJO' : 'PAUSADO'}</span>`
        : '<span class="pill pill-green">IA</span>';
      const reason = c.open_handoff?.reason
        || Object.values(c.collected_slots || {}).slice(0, 2).join(' · ')
        || c.current_step
        || '';

      return `
        <div class="item ${state.selectedId === c.id ? 'selected' : ''}" data-id="${esc(c.id)}">
          <div class="item-top">
            <div class="item-name">${esc(name)}</div>
            ${badge}
          </div>
          <div class="item-sub">
            <span class="item-reason">${esc(reason)}</span>
            <span>${esc(fmtTime(c.updated_at))}</span>
          </div>
        </div>
      `;
    }).join('');

    box.querySelectorAll('.item').forEach((el) => {
      el.addEventListener('click', () => {
        selectConversation(el.dataset.id).catch((err) => showError(err.message));
      });
    });
  }

  async function loadList() {
    const data = await apiGet(`/api/arm/inbox?tenantSlug=${encodeURIComponent(state.tenant)}`);
    state.conversations = data.conversations || [];
    $('tenantBadge').textContent = data.tenant?.slug || state.tenant;
    renderList();
    showError('');
    return data;
  }

  async function selectConversation(id, silent = false) {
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

    const isPaused = conversation.status !== 'ai_active';
    const pill = $('chatStatusPill');
    pill.className = `pill ${isPaused ? 'pill-amber' : 'pill-green'}`;
    pill.textContent = isPaused ? 'Atención Humana (Pausado)' : 'Bot IA Activo';

    $('btnPause').classList.toggle('hidden', isPaused);
    $('btnResume').classList.toggle('hidden', !isPaused);

    const openHandoff = (handoffs || []).find((h) => !h.resolved_at);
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
    const wasAtBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 80;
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
    if (!silent || wasAtBottom) msgBox.scrollTop = msgBox.scrollHeight;
    showError('');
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
      await Promise.all([loadList(), selectConversation(state.selectedId, true)]);
    } catch (err) {
      showError(err.message);
    }
  }

  async function enterApp() {
    const btn = $('btnLogin');
    btn.disabled = true;
    btn.textContent = 'Conectando...';
    showError('');

    try {
      await loadList();
      localStorage.setItem('arm_panel_key', state.key);
      localStorage.setItem('arm_tenant_slug', state.tenant);
      localStorage.setItem('arm_operator', state.operator);

      $('authGate').classList.add('hidden');
      $('appMain').classList.remove('hidden');
      $('headerControls').classList.remove('hidden');

      if (state.timer) clearInterval(state.timer);
      state.timer = setInterval(() => {
        if (document.hidden) return;
        loadList().catch((err) => showError(err.message));
        if (state.selectedId) {
          selectConversation(state.selectedId, true).catch((err) => showError(err.message));
        }
      }, 8000);
    } catch (err) {
      showError(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Entrar al Inbox';
    }
  }

  function init() {
    const status = $('jsStatus');
    status.textContent = '✅ Panel listo — ingresá tu ARM_PANEL_KEY';
    status.classList.add('ok');

    $('loginForm').addEventListener('submit', (e) => {
      e.preventDefault();
      state.key = $('inpKey').value.trim();
      state.tenant = $('inpTenant').value.trim() || 'corralon-piloto-sur';
      state.operator = $('inpOperator').value.trim() || 'Luis';
      if (!state.key) {
        showError('Ingresá tu ARM_PANEL_KEY');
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
      loadList().catch((err) => showError(err.message));
      if (state.selectedId) {
        selectConversation(state.selectedId, true).catch((err) => showError(err.message));
      }
    });

    $('btnBackMobile').addEventListener('click', () => {
      $('sidebar').classList.remove('hidden-mobile');
      $('chatPane').classList.add('hidden-mobile');
    });

    $('btnPause').addEventListener('click', () => runAction('pause_bot'));
    $('btnResume').addEventListener('click', () => runAction('resume_bot'));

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
