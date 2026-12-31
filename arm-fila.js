(function () {
  function esc(s) {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(s ?? '').replace(/[&<>"']/g, (ch) => map[ch]);
  }

  function init() {
    const qs = new URLSearchParams(window.location.search);
    const slug = (qs.get('slug') || '').trim();
    const token = (qs.get('token') || '').trim();
    let selectedOption = '';
    let currentTenant = null;

    const elName = document.getElementById('shopName');
    const elSub = document.getElementById('shopSub');
    const elWait = document.getElementById('valWaiting');
    const elWaitLbl = document.getElementById('lblWaiting');
    const elEta = document.getElementById('valEta');
    const elHint = document.getElementById('joinHint');
    const elBtn = document.getElementById('btnJoinWa');
    const elOptsBox = document.getElementById('optsBox');
    const elOptsTitle = document.getElementById('optsTitle');
    const elOptsGrid = document.getElementById('optsGrid');
    const elActiveBox = document.getElementById('activeBox');
    const elActiveTitle = document.getElementById('activeTitle');
    const elActiveList = document.getElementById('activeList');

    function updateWaButton() {
      if (!elBtn) return;
      const elBtnLabel = document.getElementById('btnJoinWaLabel') || elBtn;
      if (!currentTenant || !currentTenant.public_wa_number) {
        elBtn.classList.add('disabled');
        elBtn.setAttribute('href', '#');
        elBtnLabel.textContent = 'WhatsApp del local no configurado aún';
        return;
      }
      const isRest = currentTenant.profile === 'restaurant_waitlist';
      const baseMsg = isRest
        ? 'Hola, quiero anotarme en la lista de espera para mesa'
        : 'Hola, quiero sacar número para la fila';
      const fullMsg = selectedOption ? `${baseMsg} (Opción: ${selectedOption})` : baseMsg;
      elBtn.setAttribute('href', `https://wa.me/${currentTenant.public_wa_number}?text=${encodeURIComponent(fullMsg)}`);
      elBtn.classList.remove('disabled');
      elBtnLabel.textContent = selectedOption
        ? `Anotarme por WhatsApp (${selectedOption})`
        : (isRest ? 'Anotarme para mesa por WhatsApp' : 'Sacar número por WhatsApp');
    }

    function renderOptions(tenant, stats) {
      if (!elOptsBox || !elOptsGrid) return;
      const opts = Array.isArray(tenant.barbers) ? tenant.barbers : [];
      if (opts.length < 2) {
        elOptsBox.style.display = 'none';
        return;
      }
      const isRest = tenant.profile === 'restaurant_waitlist';
      if (elOptsTitle) {
        elOptsTitle.textContent = isRest
          ? '¿Para cuántas personas?'
          : '¿Con quién preferís atenderte?';
      }

      const list = isRest
        ? opts.map((o) => ({ id: o, name: o, cnt: Number(stats.per_barber?.[o] || 0) }))
        : [
            { id: 'Cualquiera', name: 'El primero libre', cnt: Number(stats.waiting_count || 0) },
            ...opts.map((o) => ({ id: o, name: o, cnt: Number(stats.per_barber?.[o] || 0) })),
          ];

      if (!selectedOption && list.length > 0) {
        selectedOption = list[0].id;
      }

      elOptsBox.style.display = 'flex';
      elOptsGrid.innerHTML = list.map((item) => `
        <button type="button" class="opt-btn ${selectedOption === item.id ? 'active' : ''}" data-opt="${esc(item.id)}">
          <span class="opt-name">${esc(item.name)}</span>
          <span class="opt-sub">${item.cnt === 0 ? 'Sin espera' : `${item.cnt} esperando`}</span>
        </button>
      `).join('');

      elOptsGrid.querySelectorAll('.opt-btn').forEach((b) => {
        b.addEventListener('click', () => {
          selectedOption = b.dataset.opt || '';
          elOptsGrid.querySelectorAll('.opt-btn').forEach((x) => {
            x.classList.toggle('active', x.dataset.opt === selectedOption);
          });
          updateWaButton();
        });
      });
    }

    async function poll() {
      if (!slug || !token) {
        if (elName) elName.textContent = 'Enlace incompleto';
        if (elSub) elSub.textContent = 'Escaneá el QR de la puerta del local.';
        return;
      }
      try {
        const res = await fetch(
          `/api/arm/queue?public=1&slug=${encodeURIComponent(slug)}&token=${encodeURIComponent(token)}`,
          { cache: 'no-store' }
        );
        const raw = await res.text();
        let data = null;
        try { data = raw ? JSON.parse(raw) : null; } catch {}
        if (!res.ok || !data || !data.ok) {
          throw new Error((data && data.error) || `Error HTTP ${res.status}`);
        }

        currentTenant = data.tenant || {};
        const stats = data.stats || {};
        const isRest = currentTenant.profile === 'restaurant_waitlist';
        const notifyN = currentTenant.notify_when_ahead || 2;

        document.title = `Fila — ${currentTenant.name || 'EskalApp'}`;
        if (elName) elName.textContent = currentTenant.name || 'Fila de espera';
        if (elSub) {
          elSub.textContent = isRest
            ? 'Lista de espera de mesas'
            : 'Atención por orden de llegada';
        }

        if (elWait) elWait.textContent = String(stats.waiting_count || 0);
        if (elWaitLbl) {
          elWaitLbl.textContent = isRest
            ? (stats.waiting_count === 1 ? 'Grupo esperando' : 'Grupos esperando')
            : (stats.waiting_count === 1 ? 'Persona esperando' : 'Personas esperando');
        }
        if (elEta) {
          elEta.textContent = stats.waiting_count === 0 ? 'Libre' : `~${stats.est_wait_min || 5} min`;
        }
        const ringEl = document.getElementById('etaRingFill');
        if (ringEl) {
          const mins = stats.waiting_count === 0 ? 0 : Number(stats.est_wait_min || 5);
          const ratio = Math.min(1, Math.max(0.08, mins / 60));
          ringEl.setAttribute('stroke-dashoffset', (100.5 * (1 - ratio)).toFixed(1));
          ringEl.setAttribute('stroke', mins >= 40 ? '#f59e0b' : '#10b981');
        }
        if (elHint) {
          elHint.textContent = isRest
            ? `No hace falta hacer fila en la vereda: anotate y te avisamos por WhatsApp cuando falten ${notifyN} grupos y cuando tu mesa esté lista.`
            : `No hace falta esperar sentado: anotate y te avisamos por WhatsApp cuando falten ${notifyN} turnos y cuando te toque pasar.`;
        }

        renderOptions(currentTenant, stats);
        updateWaButton();

        const active = (data.tickets || []).filter((t) => t.status === 'called' || t.status === 'in_chair');
        if (elActiveBox && elActiveList) {
          if (active.length > 0) {
            elActiveBox.style.display = 'flex';
            if (elActiveTitle) elActiveTitle.textContent = isRest ? 'Mesas llamadas ahora' : 'En silla ahora';
            elActiveList.innerHTML = active.map((t) => `
              <div class="chair-line">
                <span><strong>#${esc(t.ticket_number)}</strong> · ${esc(t.first_name)}</span>
                <span style="color:#6ee7b7;font-size:12px;">${esc(t.assigned_barber || '')}</span>
              </div>
            `).join('');
          } else {
            elActiveBox.style.display = 'none';
          }
        }
      } catch (err) {
        if (elName && elName.textContent === 'Cargando fila...') {
          elName.textContent = 'No se pudo cargar la fila';
        }
        if (elSub) elSub.textContent = err?.message || 'Error de conexión';
      }
    }

    poll();
    setInterval(poll, 8000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
