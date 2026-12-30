(function () {
  function esc(s) {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(s ?? '').replace(/[&<>"']/g, (ch) => map[ch]);
  }

  function init() {
    const qs = new URLSearchParams(window.location.search);
    const slug = (qs.get('slug') || '').trim();
    const token = (qs.get('token') || '').trim();

    function updateClock() {
      const d = new Date();
      const el = document.getElementById('tvClock');
      if (el) el.textContent = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
    }
    updateClock();
    setInterval(updateClock, 10000);

    async function poll() {
      const elTitle = document.getElementById('tvTitle');
      const elSub = document.getElementById('tvSub');
      const elActive = document.getElementById('tvActive');
      const elWaitTitle = document.getElementById('tvWaitTitle');
      const elWaiting = document.getElementById('tvWaiting');
      const elQrWrap = document.getElementById('tvQrWrap');
      const elQrImg = document.getElementById('tvQrImg');

      if (!slug || !token) {
        if (elSub) elSub.textContent = 'Faltan parámetros slug y token en la URL.';
        return;
      }
      try {
        const res = await fetch(
          `/api/arm/queue?public=1&slug=${encodeURIComponent(slug)}&token=${encodeURIComponent(token)}`,
          { cache: 'no-store' }
        );
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);

        const isRest = data.tenant?.profile === 'restaurant_waitlist';
        if (elTitle) elTitle.textContent = data.tenant?.name || 'Fila en vivo';
        if (elSub) {
          elSub.textContent = `${data.stats?.waiting_count || 0} ${isRest ? 'grupos ' : ''}esperando · Espera aprox. ${data.stats?.est_wait_min || 0} min`;
        }

        const list = data.tickets || [];
        const active = list.filter((t) => t.status === 'called' || t.status === 'in_chair');
        const waiting = list.filter((t) => t.status === 'waiting').slice(0, 6);

        if (elActive) {
          elActive.innerHTML = active.length
            ? active.map((t) => `
                <div class="chair-card">
                  <div>
                    <div class="chair-name">${esc(t.first_name)}</div>
                    <div class="chair-barber">${isRest ? 'Mesa' : 'Silla'}: ${esc(t.assigned_barber || 'Disponible')}</div>
                  </div>
                  <div class="chair-num">#${esc(t.ticket_number)}</div>
                </div>
              `).join('')
            : '<div style="color:var(--muted);font-size:20px;padding:24px 0;">Aguardando el próximo llamado...</div>';
        }

        if (elWaitTitle) elWaitTitle.textContent = `Próximos en fila (${data.stats?.waiting_count || 0})`;
        if (elWaiting) {
          elWaiting.innerHTML = waiting.length
            ? waiting.map((t) => `
                <div class="wait-row">
                  <div><span class="wait-num">#${esc(t.ticket_number)}</span><span>${esc(t.first_name)}</span></div>
                  <span style="font-size:15px;color:var(--muted);">${esc(t.barber_preference || 'Cualquiera')}</span>
                </div>
              `).join('')
            : '<div style="color:var(--muted);font-size:17px;">Sin espera en este momento.</div>';
        }

        const doorUrl = `${window.location.origin}/arm-fila?slug=${encodeURIComponent(slug)}&token=${encodeURIComponent(token)}`;
        if (elQrImg && elQrWrap) {
          elQrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=6&data=${encodeURIComponent(doorUrl)}`;
          elQrWrap.style.display = 'flex';
        }
      } catch (err) {
        if (elSub) elSub.textContent = err?.message || 'Error consultando la fila';
      }
    }

    poll();
    setInterval(poll, 6000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
