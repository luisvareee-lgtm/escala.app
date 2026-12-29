(function () {
  function storageGet(key, fallback = '') {
    try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
  }
  const $ = (id) => document.getElementById(id);
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  const setText = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
  const toggleHidden = (id, hide) => { const el = $(id); if (el) el.classList.toggle('hidden', Boolean(hide)); };

  function esc(s) {
    const map = { '&': '\x26amp;', '<': '\x26lt;', '>': '\x26gt;', '"': '\x26quot;', "'": '\x26#39;' };
    return String(s ?? '').replace(/[&<>"']/g, (ch) => map[ch]);
  }

  function showToast(msg, type = 'info', ttl = 3800) {
    const stack = $('toastStack');
    if (!stack || !msg) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => { if (el.isConnected) el.remove(); }, ttl);
  }

  function buildWaReminderUrl(phone, tenantName, ap) {
    const digits = String(phone || '').replace(/\D+/g, '');
    if (digits.length < 8) return '';
    let n = digits.startsWith('0') ? digits.slice(1) : digits;
    if (!n.startsWith('54')) n = '549' + n;
    const dt = new Date(ap.starts_at);
    const fecha = dt.toLocaleString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const msg = `Hola ${ap.customer_name}, te recordamos tu turno en ${tenantName} para "${ap.service_title}" el ${fecha}. ¿Nos confirmás asistencia?`;
    return `https://wa.me/${n}?text=${encodeURIComponent(msg)}`;
  }

  const state = {
    key: storageGet('arm_panel_key', ''),
    tenantSlug: storageGet('arm_tenant_slug', ''),
    tenant: null,
    appointments: [],
    range: 'week',
    status: 'all',
  };

  async function apiReq(path, options = {}) {
    const headers = {
      'x-arm-key': state.key,
      ...(state.tenantSlug ? { 'x-arm-tenant': state.tenantSlug } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(path, { ...options, headers });
    const raw = await res.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch {}
    if (!res.ok || !data.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.moduleDisabled = Boolean(data.moduleDisabled);
      throw err;
    }
    return data;
  }

  function getRangeParams() {
    const now = new Date();
    if (state.range === 'today') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
      return `from=${encodeURIComponent(start.toISOString())}&to=${encodeURIComponent(end.toISOString())}`;
    }
    if (state.range === 'week') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      const end = new Date(start.getTime() + 7 * 86400000);
      return `from=${encodeURIComponent(start.toISOString())}&to=${encodeURIComponent(end.toISOString())}`;
    }
    return '';
  }

  function renderList() {
    const listEl = $('agendaList');
    if (!listEl) return;
    if (!state.appointments.length) {
      listEl.innerHTML = '<div class="card" style="text-align:center;color:var(--muted);">No hay turnos cargados en este rango.</div>';
      return;
    }
    listEl.innerHTML = state.appointments.map((ap) => {
      const dt = new Date(ap.starts_at);
      const whenStr = dt.toLocaleString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      const waUrl = buildWaReminderUrl(ap.customer_phone, state.tenant?.name || 'nuestro local', ap);
      return `
        <article class="ap-card st-${esc(ap.status)}">
          <div>
            <div class="ap-title">${esc(whenStr)} · ${esc(ap.customer_name)}</div>
            <div class="ap-sub">
              ${esc(ap.service_title)} (${esc(ap.duration_min || 30)} min)
              ${ap.professional_name ? ` · ${esc(ap.professional_name)}` : ''}
              ${ap.notes ? ` · ${esc(ap.notes)}` : ''}
            </div>
            ${(ap.pet_name || ap.pet_breed || ap.pet_weight_kg || ap.needs_muzzle !== null || ap.is_first_visit !== null) ? `
              <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:6px;">
                ${ap.pet_name ? `<span class="badge badge-blue">Mascota: ${esc(ap.pet_name)}</span>` : ''}
                ${ap.pet_breed ? `<span class="badge">${esc(ap.pet_breed)}</span>` : ''}
                ${ap.pet_weight_kg ? `<span class="badge">${esc(ap.pet_weight_kg)} kg${ap.pet_size ? ` (${esc(ap.pet_size)})` : ''}</span>` : ''}
                ${ap.needs_muzzle === true ? `<span class="badge badge-rose">Requiere bozal</span>` : (ap.needs_muzzle === false ? `<span class="badge badge-emerald">Sin bozal</span>` : '')}
                ${ap.is_first_visit === true ? `<span class="badge badge-amber">Primera vez</span>` : (ap.is_first_visit === false ? `<span class="badge badge-emerald">Frecuente</span>` : '')}
                ${ap.special_notes ? `<span class="badge">${esc(ap.special_notes)}</span>` : ''}
              </div>
            ` : ''}
          </div>
          <div class="ap-actions">
            ${waUrl ? `<a href="${esc(waUrl)}" target="_blank" rel="noopener" class="btn-link btn-sm">Recordar WA</a>` : ''}
            <select class="btn-sm sel-ap-status" data-id="${esc(ap.id)}">
              <option value="pending" ${ap.status === 'pending' ? 'selected' : ''}>Pendiente</option>
              <option value="confirmed" ${ap.status === 'confirmed' ? 'selected' : ''}>Confirmado</option>
              <option value="completed" ${ap.status === 'completed' ? 'selected' : ''}>Completado</option>
              <option value="cancelled" ${ap.status === 'cancelled' ? 'selected' : ''}>Cancelado</option>
              <option value="no_show" ${ap.status === 'no_show' ? 'selected' : ''}>Ausente</option>
            </select>
          </div>
        </article>
      `;
    }).join('');

    listEl.querySelectorAll('.sel-ap-status').forEach((sel) => {
      sel.addEventListener('change', async () => {
        try {
          const createdRes = await apiReq('/api/arm/agenda', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'update_appointment', id: sel.dataset.id, status: sel.value }),
          });
          showToast('Estado actualizado.', 'success', 2000);
          await loadAgenda();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  async function loadAgenda() {
    const qsParts = [];
    const r = getRangeParams();
    if (r) qsParts.push(r);
    if (state.status !== 'all') qsParts.push(`status=${encodeURIComponent(state.status)}`);
    const qs = qsParts.length ? `?${qsParts.join('&')}` : '';

    try {
      const data = await apiReq(`/api/arm/agenda${qs}`);
      state.tenant = data.tenant;
      state.appointments = data.appointments || [];
      setText('tenantBadge', `${data.tenant.name} · ${data.tenant.vertical}`);
      toggleHidden('tenantBadge', false);
      toggleHidden('blockedView', true);
      toggleHidden('appBody', false);
      toggleHidden('vetFields', String(data.tenant.vertical || '').toLowerCase() !== 'veterinaria');

      setText('stTotal', String(data.stats?.total || 0));
      setText('stConfirmed', String(data.stats?.confirmed || 0));
      setText('stPending', String(data.stats?.pending || 0));
      setText('stCompleted', String(data.stats?.completed || 0));
      renderList();
    } catch (err) {
      toggleHidden('appBody', true);
      setText('blockedMsg', err.message);
      toggleHidden('blockedView', false);
    }
  }

  function init() {
    if (!state.key) {
      setText('blockedMsg', 'Ingresá primero desde /arm-inbox para seleccionar tu comercio.');
      toggleHidden('blockedView', false);
      return;
    }

    // Default datetime-local = próxima hora en punto
    const d = new Date();
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    const pad = (n) => String(n).padStart(2, '0');
    const localIso = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
    if ($('inpStart')) $('inpStart').value = localIso;

    on('selRange', 'change', (e) => { state.range = e.target.value; loadAgenda(); });
    on('selStatus', 'change', (e) => { state.status = e.target.value; loadAgenda(); });
    on('btnRefresh', 'click', () => loadAgenda());

    on('createForm', 'submit', async (e) => {
      e.preventDefault();
      const btn = $('btnCreate');
      btn.disabled = true;
      btn.textContent = 'Agendando...';
      try {
        await apiReq('/api/arm/agenda', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'create_appointment',
            customer_name: $('inpCustomer').value.trim(),
            customer_phone: $('inpPhone').value.trim(),
            service_title: $('inpService').value.trim(),
            starts_at: new Date($('inpStart').value).toISOString(),
            duration_min: Number($('selDuration').value || 30),
            professional_name: $('inpPro').value.trim(),
            notes: $('inpNotes').value.trim(),
            pet_name: $('inpPetName') ? $('inpPetName').value.trim() : '',
            pet_breed: $('inpPetBreed') ? $('inpPetBreed').value.trim() : '',
            pet_weight_kg: $('inpPetWeight') ? $('inpPetWeight').value.trim() : '',
            needs_muzzle: $('selMuzzle') && $('selMuzzle').value !== '' ? $('selMuzzle').value === 'true' : null,
            is_first_visit: $('selFirstVisit') && $('selFirstVisit').value !== '' ? $('selFirstVisit').value === 'true' : null,
            special_notes: $('inpSpecial') ? $('inpSpecial').value.trim() : '',
          }),
        });
        ['inpCustomer','inpPhone','inpService','inpNotes','inpPetName','inpPetBreed','inpPetWeight','inpSpecial'].forEach((id) => { if ($(id)) $(id).value = ''; });
        if ($('selMuzzle')) $('selMuzzle').value = '';
        if ($('selFirstVisit')) $('selFirstVisit').value = '';
        showToast(createdRes.weight_warning ? `Turno agendado. Ojo: ${createdRes.weight_warning}` : 'Turno agendado en la agenda real.', createdRes.weight_warning ? 'info' : 'success', createdRes.weight_warning ? 7000 : 3500);
        await loadAgenda();
      } catch (err) {
        showToast(err.message, 'error', 5500);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Agendar turno';
      }
    });

    loadAgenda();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
