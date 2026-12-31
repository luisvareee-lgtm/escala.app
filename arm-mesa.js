(function () {
  const SVG = {
    clock: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    check: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  };

  function esc(s) {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(s ?? '').replace(/[&<>"']/g, (ch) => map[ch]);
  }

  function fmtMoney(n, currency = 'ARS') {
    const val = Number(n);
    if (!Number.isFinite(val)) return '$0';
    const str = Math.round(val).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return currency === 'USD' ? `USD ${str}` : `$${str}`;
  }

  function getClientFingerprint() {
    try {
      let id = localStorage.getItem('arm_mesa_fp');
      if (!id) {
        id = 'fp_' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
        localStorage.setItem('arm_mesa_fp', id);
      }
      return id;
    } catch {
      return 'fp_anon';
    }
  }

  function init() {
    const qs = new URLSearchParams(window.location.search);
    const slug = (qs.get('slug') || '').trim();
    const mesa = (qs.get('mesa') || '').trim();
    const token = (qs.get('token') || '').trim();
    const returnOrderId = (qs.get('order_id') || '').trim();
    const returnPaymentId = (qs.get('payment_id') || qs.get('collection_id') || '').trim();
    const returnMpStatus = (qs.get('mp_status') || qs.get('status') || '').trim().toLowerCase();

    const state = {
      tenant: null,
      menu: [],
      categories: [],
      activeCat: 'Todas',
      search: '',
      cart: new Map(), // id -> qty
      security: { require_pin: false, require_prepayment: false, mp_checkout_enabled: false, has_active_coupons: false },
      appliedCoupon: null,
      mpCheckoutUrl: '',
      paymentUrl: '',
      paymentAlias: '',
      paymentHolder: '',
      publicWaNumber: '',
      reviewUrl: '',
      activeOrder: null,
      pollTimer: null,
      checkinTimer: null,
      checkinDismissed: false,
    };

    const $ = (id) => document.getElementById(id);
    const show = (id, on) => { const el = $(id); if (el) el.classList.toggle('hidden', !on); };

    function renderCategories() {
      const bar = $('catBar');
      if (!bar) return;
      const cats = ['Todas', ...state.categories];
      bar.innerHTML = cats.map((c) => `
        <button type="button" class="cat-chip ${state.activeCat === c ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>
      `).join('');
      bar.querySelectorAll('.cat-chip').forEach((b) => {
        b.addEventListener('click', () => {
          state.activeCat = b.dataset.cat || 'Todas';
          renderCategories();
          renderMenu();
        });
      });
    }

    function updateCartBar() {
      let count = 0;
      let total = 0;
      let currency = 'ARS';
      for (const [id, qty] of state.cart.entries()) {
        const it = state.menu.find((m) => String(m.id) === String(id));
        if (!it || qty <= 0) continue;
        count += qty;
        total += qty * it.price;
        currency = it.currency || currency;
      }
      const inMenu = !$('menuView').classList.contains('hidden');
      show('cartBar', inMenu && count > 0);
      if ($('cartCountLabel')) $('cartCountLabel').textContent = `Ver pedido (${count})`;
      if ($('cartTotalLabel')) $('cartTotalLabel').textContent = fmtMoney(total, currency);
    }

    function changeQty(id, delta) {
      const cur = state.cart.get(id) || 0;
      const next = Math.max(0, Math.min(30, cur + delta));
      if (next === 0) state.cart.delete(id);
      else state.cart.set(id, next);
      renderMenu();
      updateCartBar();
    }

    function renderMenu() {
      const listEl = $('menuList');
      if (!listEl) return;
      const q = state.search.toLowerCase();
      const filtered = state.menu.filter((m) => {
        if (state.activeCat !== 'Todas' && m.category !== state.activeCat) return false;
        if (q && !`${m.title} ${m.description} ${m.category}`.toLowerCase().includes(q)) return false;
        return true;
      });

      if (filtered.length === 0) {
        listEl.innerHTML = '<div style="text-align:center;color:var(--muted);padding:32px 0;font-size:13.5px;">No hay platos en esta categoría o búsqueda.</div>';
        return;
      }

      listEl.innerHTML = filtered.map((m, idx) => {
        const qty = state.cart.get(String(m.id)) || 0;
        const ctrl = qty === 0
          ? `<button type="button" class="step-btn add-only btn-add" data-id="${esc(m.id)}">+ Agregar</button>`
          : `<div class="qty-stepper">
               <button type="button" class="step-btn btn-dec" data-id="${esc(m.id)}">−</button>
               <span class="step-qty">${qty}</span>
               <button type="button" class="step-btn btn-inc" data-id="${esc(m.id)}">+</button>
             </div>`;
        const hasMedia = Boolean(m.image_url || m.video_url || m.model_3d_url);
        const mediaTag = m.video_url ? 'Video' : (m.model_3d_url ? '3D' : '');
        const thumbHtml = hasMedia
          ? `<div class="dish-thumb-wrap btn-open-dish" data-id="${esc(m.id)}">
               ${m.image_url
                 ? `<img class="dish-img" src="${esc(m.image_url)}" alt="${esc(m.title)}" loading="lazy" />`
                 : `<video class="dish-img" src="${esc(m.video_url)}" muted playsinline preload="metadata"></video>`}
               ${mediaTag ? `<span class="media-pill">${mediaTag}</span>` : ''}
             </div>`
          : '';
        return `
          <article class="dish-card" style="animation-delay:${Math.min(idx * 22, 180)}ms;">
            ${thumbHtml}
            <div class="dish-info">
              <div class="dish-name btn-open-dish" data-id="${esc(m.id)}" style="cursor:pointer;">${esc(m.title)}</div>
              ${m.description ? `<div class="dish-desc btn-open-dish" data-id="${esc(m.id)}" style="cursor:pointer;">${esc(m.description)}</div>` : ''}
              <div class="dish-bottom">
                <span class="dish-price">${esc(fmtMoney(m.price, m.currency))}</span>
                ${ctrl}
              </div>
            </div>
          </article>
        `;
      }).join('');

      listEl.querySelectorAll('.btn-add, .btn-inc').forEach((b) => {
        b.addEventListener('click', () => changeQty(b.dataset.id, 1));
      });
      listEl.querySelectorAll('.btn-dec').forEach((b) => {
        b.addEventListener('click', () => changeQty(b.dataset.id, -1));
      });
      listEl.querySelectorAll('.btn-open-dish').forEach((el) => {
        el.addEventListener('click', () => openDishModal(el.dataset.id));
      });
    }

    let activeDishId = null;
    function openDishModal(id) {
      const m = state.menu.find((x) => String(x.id) === String(id));
      if (!m) return;
      activeDishId = String(m.id);
      if ($('dishModalTitle')) $('dishModalTitle').textContent = m.title;
      if ($('dishModalDesc')) $('dishModalDesc').textContent = m.description || 'Disponible en carta.';
      if ($('dishModalPrice')) $('dishModalPrice').textContent = fmtMoney(m.price, m.currency);

      const mediaWrap = $('dishMediaWrap');
      if (mediaWrap) {
        if (m.video_url) {
          mediaWrap.innerHTML = `<video class="dish-preview-media" src="${esc(m.video_url)}" ${m.image_url ? `poster="${esc(m.image_url)}"` : ''} controls autoplay muted loop playsinline></video>`;
          show('dishMediaWrap', true);
        } else if (m.image_url) {
          mediaWrap.innerHTML = `<img class="dish-preview-media" src="${esc(m.image_url)}" alt="${esc(m.title)}" />`;
          show('dishMediaWrap', true);
        } else {
          mediaWrap.innerHTML = '';
          show('dishMediaWrap', false);
        }
      }

      const btn3d = $('btnDish3d');
      if (btn3d) {
        if (m.model_3d_url) {
          btn3d.href = m.model_3d_url;
          show('btnDish3d', true);
        } else {
          show('btnDish3d', false);
        }
      }
      show('dishBackdrop', true);
    }

    function closeDishModal() {
      const mediaWrap = $('dishMediaWrap');
      if (mediaWrap) mediaWrap.innerHTML = '';
      show('dishBackdrop', false);
    }

    function computeCartSubtotal() {
      let total = 0;
      let currency = 'ARS';
      for (const [id, qty] of state.cart.entries()) {
        const it = state.menu.find((m) => String(m.id) === String(id));
        if (it && qty > 0) {
          total += qty * it.price;
          currency = it.currency || currency;
        }
      }
      return { total, currency };
    }

    function refreshCheckoutTotal() {
      const { total, currency } = computeCartSubtotal();
      const c = state.appliedCoupon;
      const finalAmt = c ? Math.max(0, total - (Number(c.discount_amount) || 0)) : total;
      if ($('checkoutTotalLabel')) {
        $('checkoutTotalLabel').textContent = c ? `Total (cupón ${c.code} -${fmtMoney(c.discount_amount, currency)})` : 'Total';
      }
      if ($('checkoutTotal')) $('checkoutTotal').textContent = fmtMoney(finalAmt, currency);
    }

    function openCheckout() {
      const box = $('checkoutItems');
      if (!box) return;
      let currency = 'ARS';
      const rows = [];
      for (const [id, qty] of state.cart.entries()) {
        const it = state.menu.find((m) => String(m.id) === String(id));
        if (!it || qty <= 0) continue;
        const line = qty * it.price;
        currency = it.currency || currency;
        rows.push(`
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:13.5px;">
            <span><b>${qty}x</b> ${esc(it.title)}</span>
            <span>${esc(fmtMoney(line, currency))}</span>
          </div>
        `);
      }
      box.innerHTML = rows.join('');
      if ($('checkoutTitle')) $('checkoutTitle').textContent = `Pedido · Mesa ${mesa}`;
      state.appliedCoupon = null;
      if ($('inpCouponCode')) $('inpCouponCode').value = '';
      show('couponStatusMsg', false);
      show('couponFieldWrap', Boolean(state.security.has_active_coupons));
      refreshCheckoutTotal();
      show('pinFieldWrap', Boolean(state.security.require_pin));
      show('checkoutErr', false);
      show('checkoutBackdrop', true);
    }

    function applyOrderStatusView(order, customMsg = '') {
      state.activeOrder = order;
      show('menuView', false);
      show('cartBar', false);
      show('orderDoneView', true);

      const st = order.order_status;
      const titles = {
        fraud_review: 'En verificación del encargado',
        pending_payment: 'Pendiente de pago',
        kitchen: 'En preparación en cocina',
        ready: '¡Listo! Ya sale a tu mesa',
        delivered: 'Entregado en tu mesa',
        cancelled: 'Pedido cancelado',
      };
      if ($('ordCodeLabel')) $('ordCodeLabel').textContent = `Mesa ${mesa} · Pedido #${order.order_number || ''}`;
      if ($('ordStatusTitle')) $('ordStatusTitle').textContent = titles[st] || 'Pedido recibido';
      const stepRank = st === 'delivered' ? 4 : (st === 'ready' ? 3 : (st === 'kitchen' ? 2 : (st === 'cancelled' ? 0 : 1)));
      document.querySelectorAll('#ordStepper .step-item').forEach((el) => {
        const n = Number(el.dataset.step || 0);
        el.classList.toggle('done', stepRank > n);
        el.classList.toggle('active', stepRank === n);
      });

      const etaEl = $('ordEtaPill');
      if (etaEl) {
        if (order.eta_ready_at && (st === 'kitchen' || st === 'pending_payment')) {
          etaEl.innerHTML = `${SVG.clock}<span>Listo aprox. a las ${esc(order.eta_ready_at)} (${esc(order.eta_minutes)} min)</span>`;
          show('ordEtaPill', true);
        } else {
          show('ordEtaPill', false);
        }
      }

      const linesEl = $('ordTicketLines');
      if (linesEl) {
        const arr = Array.isArray(order.items) && order.items.length > 0 ? order.items : [];
        if (arr.length > 0) {
          linesEl.innerHTML = arr.map((it) => `
            <div class="dt-row">
              <span><b>${esc(it.qty || 1)}x</b> ${esc(it.name || '')}</span>
              <span>${esc(fmtMoney(it.line_total || (it.unit_price * (it.qty || 1)), order.currency))}</span>
            </div>
          `).join('');
          show('ordSummaryTxt', false);
        } else {
          linesEl.innerHTML = '';
          if ($('ordSummaryTxt')) $('ordSummaryTxt').textContent = order.items_summary || '';
          show('ordSummaryTxt', true);
        }
      }
      const discEl = $('ordDiscountRow');
      if (discEl) {
        if (Number(order.discount_amount) > 0) {
          discEl.innerHTML = `<span>Descuento ${order.coupon_code ? `(${esc(order.coupon_code)})` : ''}</span><span>-${esc(fmtMoney(order.discount_amount, order.currency))}</span>`;
          show('ordDiscountRow', true);
        } else {
          show('ordDiscountRow', false);
        }
      }
      if ($('ordTotalTxt')) $('ordTotalTxt').textContent = fmtMoney(order.total_amount, order.currency);

      const paySt = order.payment_status || '';
      const msgEl = $('ordMessageBox');
      if (msgEl) {
        if (st === 'fraud_review') {
          msgEl.className = 'alert-box alert-warn';
          msgEl.textContent = customMsg || 'Por el volumen o monto, el encargado está validando este pedido en tu mesa antes de pasarlo a cocina.';
        } else if (st === 'cancelled') {
          msgEl.className = 'alert-box alert-err';
          msgEl.textContent = 'Este pedido fue cancelado por el local. Consultá con el mozo si necesitás ayuda.';
        } else if (st === 'pending_payment' && paySt === 'proof_sent') {
          msgEl.className = 'alert-box alert-ok';
          msgEl.textContent = '¡Comprobante recibido! El encargado lo está validando para pasarlo directo a cocina.';
          if ($('ordStatusTitle')) $('ordStatusTitle').textContent = 'Comprobante en validación';
        } else if (st === 'pending_payment') {
          msgEl.className = 'alert-box alert-warn';
          msgEl.textContent = customMsg || 'Aboná abajo y enviá el comprobante por WhatsApp para que el encargado lo pase a cocina.';
        } else {
          msgEl.className = 'alert-box alert-ok';
          const paidTag = paySt === 'paid' ? 'Pago confirmado. ' : '';
          msgEl.textContent = customMsg || (st === 'ready' ? '¡Tu pedido ya está listo y está por llegar a tu mesa! Esperamos que lo disfrutes.' : (st === 'delivered' ? '¡Pedido servido! Esperamos que lo disfrutes.' : `${paidTag}Tu pedido está confirmado y en marcha.`));
        }
      }

      const isAlreadyPaid = paySt === 'paid';
      const hasAnyPayOption = Boolean(state.mpCheckoutUrl || state.paymentUrl || state.paymentAlias || state.publicWaNumber);
      show('payMesaBox', hasAnyPayOption && !isAlreadyPaid && st !== 'cancelled');

      const mpBtn = $('btnMpCheckout');
      if (mpBtn) {
        if (state.mpCheckoutUrl) {
          mpBtn.href = state.mpCheckoutUrl;
          mpBtn.textContent = `Pagar ahora con Mercado Pago · ${fmtMoney(order.total_amount, order.currency)}`;
          show('btnMpCheckout', true);
        } else {
          show('btnMpCheckout', false);
        }
      }

      const payBtn = $('btnPayLink');
      if (payBtn) {
        if (state.paymentUrl && !state.mpCheckoutUrl) {
          payBtn.href = state.paymentUrl;
          show('btnPayLink', true);
        } else {
          show('btnPayLink', false);
        }
      }

      if (state.paymentAlias) {
        if ($('txtPayAlias')) $('txtPayAlias').textContent = state.paymentAlias;
        if ($('txtPayHolder')) {
          $('txtPayHolder').textContent = state.paymentHolder || '';
          show('txtPayHolder', Boolean(state.paymentHolder));
        }
        show('aliasPayBox', true);
      } else {
        show('aliasPayBox', false);
      }

      const waBtn = $('btnSendProofWa');
      if (waBtn && state.publicWaNumber) {
        const proofText = `Hola, envío comprobante del Pedido #${order.order_number || ''} de Mesa ${mesa} por ${fmtMoney(order.total_amount, order.currency)}`;
        waBtn.href = `https://wa.me/${state.publicWaNumber}?text=${encodeURIComponent(proofText)}`;
        show('btnSendProofWa', true);
        show('payWaHint', true);
      } else {
        show('btnSendProofWa', false);
        show('payWaHint', false);
      }

      if (!state.checkinDismissed) {
        if (st === 'delivered') {
          show('tableCheckinBox', true);
        } else if (st === 'ready' && !state.checkinTimer) {
          state.checkinTimer = setTimeout(() => {
            if (!state.checkinDismissed) show('tableCheckinBox', true);
          }, 8 * 60 * 1000);
        }
      }
    }

    function startOrderPolling(orderId) {
      if (state.pollTimer) clearInterval(state.pollTimer);
      state.pollTimer = setInterval(async () => {
        if (document.hidden || !orderId) return;
        try {
          const res = await fetch(
            `/api/arm/mesa?public=1&slug=${encodeURIComponent(slug)}&mesa=${encodeURIComponent(mesa)}&token=${encodeURIComponent(token)}&order_id=${encodeURIComponent(orderId)}`,
            { cache: 'no-store' }
          );
          const data = await res.json();
          if (data.ok && data.order) {
            applyOrderStatusView(data.order);
            if (data.order.order_status === 'delivered' || data.order.order_status === 'cancelled') {
              clearInterval(state.pollTimer);
            }
          }
        } catch {}
      }, 9000);
    }

    async function loadMenu() {
      if (!slug || !mesa || !token) {
        show('fatalBox', true);
        $('fatalBox').textContent = 'Enlace incompleto. Escaneá el código QR oficial ubicado en tu mesa.';
        show('menuView', false);
        return;
      }
      try {
        const res = await fetch(
          `/api/arm/mesa?public=1&slug=${encodeURIComponent(slug)}&mesa=${encodeURIComponent(mesa)}&token=${encodeURIComponent(token)}`,
          { cache: 'no-store' }
        );
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);

        state.tenant = data.tenant;
        state.menu = data.menu || [];
        state.categories = data.categories || [];
        state.security = data.security || { require_pin: false, require_prepayment: false };
        state.paymentUrl = data.payment_url || '';
        state.paymentAlias = data.payment_alias || '';
        state.paymentHolder = data.payment_holder || '';
        state.publicWaNumber = data.public_wa_number || '';
        state.reviewUrl = data.google_review_url || '';

        document.title = `Carta — ${state.tenant?.name || 'Mesa'}`;
        if ($('shopTitle')) $('shopTitle').textContent = state.tenant?.name || 'Carta';
        if ($('mesaSubtitle')) {
          $('mesaSubtitle').textContent = `Mesa ${mesa} · Pedido directo a cocina`;
        }

        const paySel = $('selPayMethod');
        if (paySel && state.security.mp_checkout_enabled) {
          const mpOpt = paySel.querySelector('option[value="mercadopago"]');
          if (mpOpt) mpOpt.textContent = 'Mercado Pago online · pasa directo a cocina';
          if (state.security.require_prepayment) paySel.value = 'mercadopago';
        }

        renderCategories();
        renderMenu();
        updateCartBar();

        // Si el cliente vuelve desde Mercado Pago con ?order_id=... restaurar su pedido y verificar pago al instante
        if (returnOrderId) {
          try {
            let ordData = null;
            if (returnPaymentId) {
              const vRes = await fetch('/api/arm/mesa', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'verify_mp_payment',
                  slug,
                  mesa,
                  token,
                  order_id: returnOrderId,
                  payment_id: returnPaymentId,
                }),
              });
              ordData = await vRes.json();
            } else {
              const oRes = await fetch(
                `/api/arm/mesa?public=1&slug=${encodeURIComponent(slug)}&mesa=${encodeURIComponent(mesa)}&token=${encodeURIComponent(token)}&order_id=${encodeURIComponent(returnOrderId)}`,
                { cache: 'no-store' }
              );
              ordData = await oRes.json();
            }
            if (ordData?.ok && ordData.order) {
              const customReturnMsg = ordData.approved
                ? '¡Pago aprobado por Mercado Pago! Tu pedido ya entró directo a cocina.'
                : (returnMpStatus === 'failure'
                    ? 'El pago no se completó. Podés reintentar o elegir otra forma de pago.'
                    : '');
              applyOrderStatusView(ordData.order, customReturnMsg);
              startOrderPolling(ordData.order.id);
            }
          } catch {}
        }
      } catch (err) {
        show('fatalBox', true);
        $('fatalBox').textContent = err.message || 'No se pudo cargar la carta.';
        show('menuView', false);
      }
    }

    // Listeners
    if ($('inpSearch')) {
      $('inpSearch').addEventListener('input', (e) => {
        state.search = e.target.value.trim();
        renderMenu();
      });
    }
    if ($('btnOpenCheckout')) $('btnOpenCheckout').addEventListener('click', openCheckout);
    if ($('btnCloseDish')) $('btnCloseDish').addEventListener('click', closeDishModal);
    if ($('dishBackdrop')) {
      $('dishBackdrop').addEventListener('click', (e) => {
        if (e.target === $('dishBackdrop')) closeDishModal();
      });
    }
    if ($('btnDishAdd')) {
      $('btnDishAdd').addEventListener('click', () => {
        if (activeDishId) changeQty(activeDishId, 1);
        closeDishModal();
      });
    }
    if ($('btnCloseCheckout')) $('btnCloseCheckout').addEventListener('click', () => show('checkoutBackdrop', false));
    if ($('checkoutBackdrop')) {
      $('checkoutBackdrop').addEventListener('click', (e) => {
        if (e.target === $('checkoutBackdrop')) show('checkoutBackdrop', false);
      });
    }

    if ($('checkoutForm')) {
      $('checkoutForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('btnSubmitOrder');
        show('checkoutErr', false);
        if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }

        const items = [];
        for (const [id, qty] of state.cart.entries()) {
          if (qty > 0) items.push({ id, qty });
        }

        try {
          const res = await fetch('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'place_order',
              slug,
              mesa,
              token,
              pin: $('inpTablePin')?.value?.trim() || '',
              customer_name: $('inpDinerName')?.value?.trim() || `Mesa ${mesa}`,
              payment_method: $('selPayMethod')?.value || 'efectivo',
              notes: $('inpOrderNotes')?.value?.trim() || '',
              coupon_code: state.appliedCoupon?.code || '',
              client_fingerprint: getClientFingerprint(),
              items,
            }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);

          state.cart.clear();
          renderMenu();
          show('checkoutBackdrop', false);
          state.mpCheckoutUrl = data.mp_checkout_url || '';
          if (data.payment_url !== undefined) state.paymentUrl = data.payment_url || state.paymentUrl;
          if (data.payment_alias !== undefined) state.paymentAlias = data.payment_alias || state.paymentAlias;
          if (data.payment_holder !== undefined) state.paymentHolder = data.payment_holder || state.paymentHolder;
          if (data.public_wa_number !== undefined) state.publicWaNumber = data.public_wa_number || state.publicWaNumber;
          applyOrderStatusView(data.order, data.message);
          if (data.order?.id) startOrderPolling(data.order.id);
        } catch (err) {
          show('checkoutErr', true);
          $('checkoutErr').textContent = err.message;
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Enviar pedido a cocina'; }
        }
      });
    }

    if ($('btnCopyAlias')) {
      $('btnCopyAlias').addEventListener('click', async () => {
        if (!state.paymentAlias) return;
        const btn = $('btnCopyAlias');
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(state.paymentAlias);
          } else {
            const ta = document.createElement('textarea');
            ta.value = state.paymentAlias;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
          }
          btn.textContent = '¡Copiado!';
          setTimeout(() => { btn.textContent = 'Copiar'; }, 2000);
        } catch {
          window.prompt('Copiá el Alias / CBU:', state.paymentAlias);
        }
      });
    }

    if ($('btnOrderMore')) {
      $('btnOrderMore').addEventListener('click', () => {
        show('orderDoneView', false);
        show('menuView', true);
        updateCartBar();
      });
    }

    // Asistente recomendador IA
    if ($('btnOpenAi')) $('btnOpenAi').addEventListener('click', () => show('aiBackdrop', true));
    if ($('btnCloseAi')) $('btnCloseAi').addEventListener('click', () => show('aiBackdrop', false));
    if ($('aiBackdrop')) {
      $('aiBackdrop').addEventListener('click', (e) => {
        if (e.target === $('aiBackdrop')) show('aiBackdrop', false);
      });
    }

    async function askAi(question) {
      const box = $('aiReplyBox');
      const btn = $('btnAskAi');
      if (box) box.textContent = 'Consultando la carta...';
      if (btn) btn.disabled = true;
      try {
        const res = await fetch('/api/arm/mesa', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'ask_sommelier', slug, mesa, token, question }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'No pude responder ahora.');
        if (box) box.textContent = data.reply;
      } catch (err) {
        if (box) box.textContent = err.message;
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    document.querySelectorAll('.qp-btn').forEach((b) => {
      b.addEventListener('click', () => askAi(b.dataset.q || ''));
    });
    if ($('aiForm')) {
      $('aiForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = $('inpAiQuestion');
        const q = inp?.value?.trim() || '';
        if (!q) return;
        inp.value = '';
        askAi(q);
      });
    }

    // Check-in post-servicio en mesa
    if ($('btnCheckinOk')) {
      $('btnCheckinOk').addEventListener('click', () => {
        state.checkinDismissed = true;
        show('tableCheckinBox', false);
        const box = $('reviewGateBox');
        if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
    if ($('btnCheckinMore')) {
      $('btnCheckinMore').addEventListener('click', () => {
        show('orderDoneView', false);
        show('menuView', true);
        updateCartBar();
      });
    }
    if ($('btnCheckinHelp')) {
      $('btnCheckinHelp').addEventListener('click', async () => {
        const btn = $('btnCheckinHelp');
        if (btn) { btn.disabled = true; btn.textContent = 'Avisando...'; }
        try {
          await fetch('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'submit_table_feedback',
              slug,
              mesa,
              token,
              rating: 'bad',
              comment: 'El cliente pidió asistencia del mozo desde la mesa.',
            }),
          });
          state.checkinDismissed = true;
          show('tableCheckinBox', false);
          show('revDoneMsg', true);
          $('revDoneMsg').textContent = 'Ya le avisamos al encargado, en un momento se acercan a tu mesa.';
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Necesito al mozo'; }
        }
      });
    }

    // Barra de salón (Llamar al mozo + Pedir la cuenta) y Cupón en Checkout (v51)
    function showSalonBanner(msg, isErr = false) {
      const box = $('salonFeedbackBox');
      if (!box) return;
      box.className = isErr ? 'alert-box alert-err' : 'alert-box alert-ok';
      box.textContent = msg;
      show('salonFeedbackBox', true);
      setTimeout(() => show('salonFeedbackBox', false), 7000);
    }

    if ($('btnCallWaiter')) $('btnCallWaiter').addEventListener('click', () => show('waiterBackdrop', true));
    if ($('btnCloseWaiter')) $('btnCloseWaiter').addEventListener('click', () => show('waiterBackdrop', false));
    if ($('waiterBackdrop')) {
      $('waiterBackdrop').addEventListener('click', (e) => {
        if (e.target === $('waiterBackdrop')) show('waiterBackdrop', false);
      });
    }
    document.querySelectorAll('.waiter-opt-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          const res = await fetch('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'call_waiter', slug, mesa, token, reason: b.dataset.reason || 'Asistencia en mesa' }),
          });
          const data = await res.json();
          show('waiterBackdrop', false);
          showSalonBanner(data.message || 'Ya avisamos al mozo.', !res.ok);
        } catch {
          showSalonBanner('No se pudo enviar el aviso. Probá de nuevo.', true);
        } finally {
          b.disabled = false;
        }
      });
    });

    if ($('btnRequestBill')) $('btnRequestBill').addEventListener('click', () => show('billBackdrop', true));
    if ($('btnCloseBill')) $('btnCloseBill').addEventListener('click', () => show('billBackdrop', false));
    if ($('billBackdrop')) {
      $('billBackdrop').addEventListener('click', (e) => {
        if (e.target === $('billBackdrop')) show('billBackdrop', false);
      });
    }
    document.querySelectorAll('.bill-opt-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        const pay = b.dataset.pay || 'Efectivo';
        b.disabled = true;
        try {
          const res = await fetch('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'request_bill', slug, mesa, token, payment_method: pay }),
          });
          const data = await res.json();
          show('billBackdrop', false);
          showSalonBanner(data.message || 'Ya avisamos que pedís la cuenta.', !res.ok);
          if (/transferencia|mercado/i.test(pay) && state.activeOrder) {
            show('menuView', false);
            show('orderDoneView', true);
            const pBox = $('payMesaBox');
            if (pBox) pBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        } catch {
          showSalonBanner('No se pudo enviar el pedido de cuenta.', true);
        } finally {
          b.disabled = false;
        }
      });
    });

    if ($('btnApplyCoupon')) {
      $('btnApplyCoupon').addEventListener('click', async () => {
        const code = $('inpCouponCode')?.value?.trim().toUpperCase() || '';
        const msgEl = $('couponStatusMsg');
        if (!code) return;
        const btn = $('btnApplyCoupon');
        btn.disabled = true;
        btn.textContent = '...';
        try {
          const sub = computeCartSubtotal().total;
          const res = await fetch('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'validate_coupon', slug, mesa, token, code, subtotal: sub }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || 'Cupón inválido');
          state.appliedCoupon = data;
          if (msgEl) {
            msgEl.style.color = 'var(--accent-dark)';
            msgEl.innerHTML = `<span style="display:inline-flex;align-items:center;gap:5px;">${SVG.check}<span>Cupón ${esc(data.code)} aplicado (${esc(data.label)} · -${esc(fmtMoney(data.discount_amount))})</span></span>`;
            show('couponStatusMsg', true);
          }
          refreshCheckoutTotal();
        } catch (err) {
          state.appliedCoupon = null;
          if (msgEl) {
            msgEl.style.color = '#b91c1c';
            msgEl.textContent = err.message;
            show('couponStatusMsg', true);
          }
          refreshCheckoutTotal();
        } finally {
          btn.disabled = false;
          btn.textContent = 'Aplicar';
        }
      });
    }

    // Filtro de reseñas Google
    if ($('btnRevGood')) {
      $('btnRevGood').addEventListener('click', async () => {
        show('reviewGateBtns', false);
        show('revBadForm', false);
        const box = $('revDoneMsg');
        show('revDoneMsg', true);
        if (state.reviewUrl) {
          box.innerHTML = `¡Qué alegría! Si nos dejás 5 estrellas en Google nos ayudás un montón:<br/><br/><a href="${esc(state.reviewUrl)}" target="_blank" rel="noopener" class="btn-primary">Dejar reseña en Google</a>`;
        } else {
          box.textContent = '¡Muchas gracias por tu valoración! Nos alegra que la estén pasando excelente.';
        }
      });
    }

    if ($('btnRevBad')) {
      $('btnRevBad').addEventListener('click', () => {
        show('revBadForm', true);
      });
    }

    if ($('revBadForm')) {
      $('revBadForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('btnSendBadRev');
        if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }
        try {
          await fetch('/api/arm/mesa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'submit_table_feedback',
              slug,
              mesa,
              token,
              rating: 'bad',
              comment: $('txtRevComment')?.value?.trim() || '',
            }),
          });
          show('reviewGateBtns', false);
          show('revBadForm', false);
          show('revDoneMsg', true);
          $('revDoneMsg').textContent = 'Gracias por avisarnos. Ya le notificamos al encargado de salón para acercarse a tu mesa.';
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Avisar al encargado en privado'; }
        }
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        show('checkoutBackdrop', false);
        show('aiBackdrop', false);
        closeDishModal();
        show('waiterBackdrop', false);
        show('billBackdrop', false);
      }
    });

    loadMenu();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
