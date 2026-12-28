(function () {
  const DEFAULT_REVIEW_TEMPLATE =
    '¡Hola{nombre}! Gracias por elegirnos 🙌 Si tenés 10 segundos y nos contás en Google cómo te fue con la atención y tu pedido, nos ayudás un montón a seguir mejorando:\n\n{url}';

  const ICONS = {
    mic: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/></svg>',
    file: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>',
    checks: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 6 7 17 2 12"/><polyline points="22 10 13 19 11 17"/></svg>',
    clock: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  };

  const state = {
    key: localStorage.getItem('arm_panel_key') || '',
    tenant: localStorage.getItem('arm_tenant_slug') || 'corralon-piloto-sur',
    operator: localStorage.getItem('arm_operator') || 'Luis',
    theme: document.documentElement.getAttribute('data-theme') || 'dark',
    accessRole: 'tenant',
    filter: 'handoff',
    search: '',
    conversations: [],
    selectedId: null,
    selectedConv: null,
    selectedContact: null,
    selectedHandoff: null,
    lastMsgSignature: '',
    voiceConfig: { mode: 'off', provider: 'elevenlabs', voice: '', instructions: '' },
    reviewConfig: { google_review_url: '', message_template: '' },
    demoTenants: [],
    demoPhoneNumberId: '',
    voicesLoaded: false,
    parsedCatalog: [],
    timer: null,
  };

  const $ = (id) => document.getElementById(id);

  function applyTheme(theme, persist = true) {
    const next = theme === 'light' ? 'light' : 'dark';
    state.theme = next;
    document.documentElement.setAttribute('data-theme', next);
    if (persist) {
      try { localStorage.setItem('arm_theme', next); } catch {}
    }

    const meta = $('metaThemeColor');
    if (meta) meta.setAttribute('content', next === 'light' ? '#ffffff' : '#0b0c0f');

    const isDark = next === 'dark';
    $('iconSun')?.classList.toggle('hidden', !isDark);
    $('iconMoon')?.classList.toggle('hidden', isDark);
    $('btnThemeToggle')?.setAttribute('title', isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
  }

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&')
      .replace(/</g, '<')
      .replace(/>/g, '>')
      .replace(/"/g, '"')
      .replace(/'/g, ''');
  }

  function showToast(msg, type = 'info', ttl = 4200) {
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
        if (el.isConnected) {
          el.style.opacity = '0';
          el.style.transform = 'translateY(-6px)';
          el.style.transition = 'opacity 0.18s ease, transform 0.18s ease';
          setTimeout(() => el.remove(), 180);
        }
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
    return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  }

  function fmtRelativeTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
    if (diffMin < 1) return 'ahora';
    if (diffMin < 60) return `${diffMin}m`;
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return fmtTime(iso);
    return d.toLocaleDateString('es-AR', { day: '2-digit', month: 'short' });
  }

  function fmtDateDivider(iso) {
    const d = new Date(iso);
    const today = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    if (d.toDateString() === today.toDateString()) return 'Hoy';
    if (d.toDateString() === yesterday.toDateString()) return 'Ayer';
    return d.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
  }

  function formatMsgHtml(rawText) {
    let text = String(rawText || '');
    let tagHtml = '';

    if (/^🎤\s*\[Audio transcrito\]:\s*/i.test(text)) {
      text = text.replace(/^🎤\s*\[Audio transcrito\]:\s*/i, '').trim();
      tagHtml = `<div class="msg-tag">${ICONS.mic}<span>Audio transcrito</span></div>`;
    } else if (/^🖼️\s*\[Archivo analizado[^\]]*\]:?\s*/i.test(text)) {
      text = text.replace(/^🖼️\s*\[Archivo analizado[^\]]*\]:?\s*/i, '').trim();
      tagHtml = `<div class="msg-tag">${ICONS.file}<span>Archivo analizado</span></div>`;
    }

    let safe = esc(text);
    safe = safe.replace(
      /(https?:\/\/[^\s<]+)/gi,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
    );
    safe = safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    safe = safe.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s.,!?:;)]|$)/g, '$1<strong>$2</strong>');
    safe = safe.replace(/(^|[\s(])_([^_\n]+)_(?=[\s.,!?:;)]|$)/g, '$1<em>$2</em>');

    return `${tagHtml}<div>${safe}</div>`;
  }

  function isSimulatedNumber(externalId) {
    const clean = String(externalId || '').replace(/\D/g, '');
    return clean.startsWith('549110000') || clean.startsWith('54110000');
  }

  function hasPlaceholderVoiceId(voiceId) {
    return /PEGA_ACA/i.test(String(voiceId || ''));
  }

  function getAvatarColor(seed) {
    const palette = ['#334155', '#0f766e', '#4338ca', '#9f1239', '#15803d', '#1d4ed8'];
    const str = String(seed || '0');
    let hash = 0;
    for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) | 0;
    return palette[Math.abs(hash) % palette.length];
  }

  function getInitials(contact) {
    const name = String(contact?.full_name || '').trim();
    if (name && !/^(cliente|usuario|user|sin nombre)$/i.test(name)) {
      const parts = name.split(/\s+/).slice(0, 2);
      return parts.map((p) => p[0]?.toUpperCase() || '').join('');
    }
    const digits = String(contact?.external_id || '').replace(/\D/g, '');
    return digits.slice(-2) || 'WA';
  }

  function updateVoiceButton() {
    const btn = $('btnVoiceConfig');
    const lbl = $('voiceMenuLabel');
    const vc = state.voiceConfig || {};
    const modeLabels = { off: 'Solo texto', mirror: 'Espejo', always: 'Siempre' };

    if (hasPlaceholderVoiceId(vc.voice)) {
      lbl.textContent = 'Voz: revisar Voice ID';
      btn.classList.add('warn-item');
    } else {
      lbl.textContent = `Voz: ${modeLabels[vc.mode] || 'Solo texto'}`;
      btn.classList.remove('warn-item');
    }
  }

  function updateReviewHeaderButton() {
    const hasUrl = Boolean(String(state.reviewConfig?.google_review_url || '').trim());
    $('reviewMenuLabel').textContent = hasUrl ? 'Reseñas (configurado)' : 'Reseñas de Google';
  }

  function updateChatReviewButton() {
    const btn = $('btnSendReview');
    const alreadySent = Boolean(state.selectedConv?.collected_slots?.review_requested_at);
    btn.style.color = alreadySent ? 'var(--emerald)' : 'var(--amber)';
    btn.title = alreadySent ? 'Reseña ya enviada (tocar para reenviar)' : 'Pedir reseña en Google';
  }

  function closeMoreMenu() {
    $('moreMenu').classList.add('hidden');
    $('btnMoreMenu').setAttribute('aria-expanded', 'false');
  }

  function openMobileChat() {
    $('chatPane').classList.add('open-mobile');
  }

  function closeMobileChat() {
    $('chatPane').classList.remove('open-mobile');
  }

  function autoResizeComposer() {
    const ta = $('replyInput');
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 112)}px`;
  }

  async function apiRequest(path, options = {}) {
    const res = await fetch(path, options);
    const raw = await res.text();
    let data = null;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      throw new Error(`Respuesta inválida en ${path.split('?')[0]} (HTTP ${res.status}).`);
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

  // --- Parser numérico y de listas ---
  function parseArgentineNumber(raw) {
    let s = String(raw ?? '').replace(/[^0-9.,-]/g, '').trim();
    if (!s) return null;
    const hasComma = s.includes(',');
    const hasDot = s.includes('.');
    if (hasComma && hasDot) {
      s = s.lastIndexOf(',') > s.lastIndexOf('.')
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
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

  function parseQuickDemoLines(rawText) {
    const lines = String(rawText || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const items = [];
    for (const line of lines) {
      if (/[;\t,-]/.test(line)) {
        const sep = line.includes(';') ? ';' : (line.includes('\t') ? '\t' : (line.includes('-') ? '-' : ','));
        const parts = line.split(sep).map((s) => s.trim()).filter(Boolean);
        if (!parts[0]) continue;
        items.push({
          title: parts[0],
          price: parts[1] ? parseArgentineNumber(parts[1]) : null,
          description: parts.slice(2).join(' · '),
          item_type: 'product',
        });
      } else {
        const m = line.match(/^(.+?)\s+\$?\s*([\d.,]+)$/);
        if (m) {
          items.push({
            title: m[1].trim(),
            price: parseArgentineNumber(m[2]),
            description: '',
            item_type: 'product',
          });
        } else {
          items.push({ title: line, price: null, description: '', item_type: 'product' });
        }
      }
    }
    return items;
  }

  // --- Admin Demo Switcher ---
  function setDemoModalTab(tab) {
    const isList = tab === 'list';
    $('tabDemoList').classList.toggle('active', isList);
    $('tabDemoCreate').classList.toggle('active', !isList);
    $('demoListPane').classList.toggle('hidden', !isList);
    $('demoCreateForm').classList.toggle('hidden', isList);
  }

  function switchActiveTenantView(nextSlug) {
    state.tenant = nextSlug;
    localStorage.setItem('arm_tenant_slug', nextSlug);
    state.selectedId = null;
    state.selectedConv = null;
    state.selectedContact = null;
    state.selectedHandoff = null;
    state.lastMsgSignature = '';
    $('activeChat').classList.add('hidden');
    $('emptyChat').classList.remove('hidden');
    closeMobileChat();
  }

  function renderDemoTenants() {
    const box = $('demoTenantList');
    const phoneId = $('inpDemoPhoneId').value.trim() || state.demoPhoneNumberId;
    if (!state.demoTenants.length) {
      box.innerHTML = '<div class="field-hint">No se encontraron negocios en Supabase.</div>';
      return;
    }

    box.innerHTML = state.demoTenants.map((t) => {
      const isLive = Boolean(t.wa_phone_number_id && (!phoneId || t.wa_phone_number_id === phoneId));
      const isViewing = t.slug === state.tenant;
      return `
        <div class="demo-card ${isLive ? 'live' : ''}">
          <div class="demo-card-info">
            <div class="demo-card-name">
              <span>${esc(t.name || t.slug)}</span>
              ${isLive ? '<span class="badge badge-emerald">En vivo WA</span>' : ''}
              ${isViewing ? '<span class="badge badge-blue">Abierto</span>' : ''}
            </div>
            <div class="demo-card-sub">${esc(t.slug)} · ${esc(t.vertical || 'general')}</div>
          </div>
          <div class="demo-card-actions">
            <button type="button" class="btn-ghost btn-sm btn-reset-demo" data-slug="${esc(t.slug)}">Reiniciar</button>
            <button type="button" class="${isLive ? 'btn-emerald' : 'btn-primary'} btn-sm btn-activate-demo" data-slug="${esc(t.slug)}">
              ${isLive ? 'Ver panel' : 'Activar'}
            </button>
          </div>
        </div>
      `;
    }).join('');

    box.querySelectorAll('.btn-activate-demo').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const slug = btn.dataset.slug;
        btn.disabled = true;
        btn.textContent = 'Activando...';
        try {
          await apiPost('/api/arm/action', {
            action: 'activate_demo_tenant',
            targetSlug: slug,
            phoneNumberId: $('inpDemoPhoneId').value.trim(),
          });
          switchActiveTenantView(slug);
          await loadList();
          closeDemoModal();
          showToast(`Línea demo apuntada a "${slug}".`, 'success');
        } catch (err) {
          showToast(err.message, 'error', 6500);
          btn.disabled = false;
          btn.textContent = 'Activar';
        }
      });
    });

    box.querySelectorAll('.btn-reset-demo').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const slug = btn.dataset.slug;
        btn.disabled = true;
        btn.textContent = '...';
        try {
          const res = await apiPost('/api/arm/action', {
            action: 'reset_demo_chats',
            targetSlug: slug,
          });
          showToast(`Reiniciado (${res.closedCount} chats cerrados).`, 'success');
          if (slug === state.tenant) {
            switchActiveTenantView(slug);
            await loadList();
          }
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Reiniciar';
        }
      });
    });
  }

  async function openDemoModal() {
    closeMoreMenu();
    setDemoModalTab('list');
    $('demoModalBackdrop').classList.remove('hidden');
    $('demoTenantList').innerHTML = '<div class="field-hint">Cargando negocios...</div>';
    try {
      const res = await apiPost('/api/arm/action', { action: 'list_tenants' });
      state.demoTenants = res.tenants || [];
      state.demoPhoneNumberId = res.demoPhoneNumberId || '';
      if (!$('inpDemoPhoneId').value.trim() && state.demoPhoneNumberId) {
        $('inpDemoPhoneId').value = state.demoPhoneNumberId;
      }
      renderDemoTenants();
    } catch (err) {
      $('demoTenantList').innerHTML = `<div class="warn-box">${esc(err.message)}</div>`;
    }
  }

  function closeDemoModal() {
    $('demoModalBackdrop').classList.add('hidden');
  }

  // --- Modal Reseñas ---
  function renderReviewPreview() {
    const url = $('inpReviewUrl').value.trim() || 'https://g.page/r/tu-negocio/review';
    const tpl = $('inpReviewTemplate').value.trim() || DEFAULT_REVIEW_TEMPLATE;
    let msg = tpl.replace(/\s*\{nombre\}/gi, ' Juan');
    msg = /\{url\}/i.test(msg) ? msg.replace(/\{url\}/gi, url) : `${msg}\n\n${url}`;
    $('reviewPreviewBox').textContent = msg;
  }

  function openReviewModal() {
    closeMoreMenu();
    $('inpReviewUrl').value = state.reviewConfig?.google_review_url || '';
    $('inpReviewTemplate').value = state.reviewConfig?.message_template || '';
    renderReviewPreview();
    $('reviewModalBackdrop').classList.remove('hidden');
  }

  function closeReviewModal() {
    $('reviewModalBackdrop').classList.add('hidden');
  }

  // --- Modal Catálogo ---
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
    $('catalogParseSummary').textContent = `Vista previa (${items.length} ítems)`;
    $('btnImportCatalog').disabled = items.length === 0;

    const box = $('catalogPreviewBox');
    if (items.length === 0) {
      box.innerHTML = '<div class="field-hint">Pegá filas arriba o subí un CSV para previsualizar.</div>';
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
    closeMoreMenu();
    $('catalogModalBackdrop').classList.remove('hidden');
    $('catalogCurrentCount').textContent = 'Consultando...';
    renderCatalogPreview();
    try {
      const res = await apiPost('/api/arm/action', { action: 'list_catalog' });
      const activeCount = (res.items || []).filter((i) => i.is_active !== false).length;
      $('catalogCurrentCount').textContent = `${activeCount} ítems activos`;
    } catch (err) {
      $('catalogCurrentCount').textContent = 'Sin datos';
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

  // --- Conversaciones y mensajes ---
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
    ].filter(Boolean).join(' ').toLowerCase();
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
      box.innerHTML = '<div class="empty">No hay conversaciones en esta vista.</div>';
      return;
    }

    box.innerHTML = list.map((c) => {
      const contact = c.contact || {};
      const name = contact.full_name && !/^(cliente|usuario)$/i.test(contact.full_name)
        ? contact.full_name
        : (contact.external_id || c.id.slice(0, 8));
      const prio = c.open_handoff?.priority;
      const isUrgent = prio === 'rojo';
      const isPaused = c.status !== 'ai_active';
      const dotClass = isUrgent ? 'urgent' : (isPaused ? 'paused' : '');

      const badgeHtml = isPaused
        ? `<span class="badge ${isUrgent ? 'badge-rose' : 'badge-amber'}">${isUrgent ? 'Urgente' : 'Pausado'}</span>`
        : (c.open_handoff ? '<span class="badge badge-rose">Alerta</span>' : '');

      const reason = c.open_handoff?.reason
        || Object.entries(c.collected_slots || {})
          .filter(([k]) => k !== 'review_requested_at')
          .map(([, v]) => v)
          .slice(0, 2)
          .join(' · ')
        || contact.external_id
        || '';

      return `
        <div class="item ${state.selectedId === c.id ? 'selected' : ''}" data-id="${esc(c.id)}">
          <div class="avatar" style="background:${getAvatarColor(contact.external_id || c.id)}">
            ${esc(getInitials(contact))}
            <span class="avatar-dot ${dotClass}"></span>
          </div>
          <div class="item-body">
            <div class="item-top">
              <div class="item-name">${esc(name)}</div>
              <span class="item-time">${esc(fmtRelativeTime(c.updated_at))}</span>
            </div>
            <div class="item-sub">
              <span class="item-reason">${esc(reason)}</span>
              ${badgeHtml}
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
    state.accessRole = data.tenant?.access_role || 'tenant';
    $('tenantBadge').textContent = data.tenant?.name || data.tenant?.slug || state.tenant;

    const isAdmin = state.accessRole === 'admin';
    const roleBadge = $('roleBadge');
    roleBadge.textContent = isAdmin ? 'Admin' : 'Operador';
    roleBadge.classList.remove('hidden');
    $('btnDemoSwitcher').classList.toggle('hidden', !isAdmin);

    if (data.tenant?.voice_config) {
      state.voiceConfig = data.tenant.voice_config;
      updateVoiceButton();
    }
    if (data.tenant?.review_config) {
      state.reviewConfig = data.tenant.review_config;
      updateReviewHeaderButton();
    }
    $('syncLabel').textContent = `Actualizado ${fmtTime(new Date().toISOString())}`;
    renderList();
    return data;
  }

  function renderMessages(messages, { forceScroll = false } = {}) {
    const msgBox = $('messagesBox');
    const wasAtBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 100;

    const html = [];
    let lastDateKey = '';
    let lastSender = '';

    for (const m of messages || []) {
      const dateKey = m.created_at ? new Date(m.created_at).toDateString() : '';
      if (dateKey && dateKey !== lastDateKey) {
        html.push(`<div class="date-divider">${esc(fmtDateDivider(m.created_at))}</div>`);
        lastDateKey = dateKey;
        lastSender = '';
      }

      const role = m.sender_type === 'human' ? 'human' : (m.sender_type === 'ai' ? 'ai' : 'user');
      const label = role === 'human' ? 'Vos' : (role === 'ai' ? 'Asistente' : '');
      const parts = role === 'ai'
        ? String(m.content || '').split(/\|\|\|?/).map((s) => s.trim()).filter(Boolean)
        : [m.content || ''];

      for (const part of parts) {
        const grouped = lastSender === role;
        lastSender = role;
        const metaParts = [label, fmtTime(m.created_at)].filter(Boolean).join(' · ');
        const checkSvg = role !== 'user' ? ICONS.checks : '';
        html.push(`
          <div class="msg ${role} ${grouped ? 'grouped' : ''}">
            ${formatMsgHtml(part)}
            <div class="msg-meta"><span>${esc(metaParts)}</span>${checkSvg}</div>
          </div>
        `);
      }
    }

    msgBox.innerHTML = html.join('') || '<div class="empty">Sin mensajes aún.</div>';
    if (forceScroll || wasAtBottom) {
      msgBox.scrollTop = msgBox.scrollHeight;
      $('btnScrollBottom').classList.add('hidden');
    }
  }

  async function selectConversation(id, silent = false) {
    const changed = state.selectedId !== id;
    state.selectedId = id;
    renderList();

    if (!silent) {
      openMobileChat();
    }

    const data = await apiGet(
      `/api/arm/inbox?tenantSlug=${encodeURIComponent(state.tenant)}&conversationId=${encodeURIComponent(id)}`
    );
    const { conversation, contact, messages, handoffs } = data;

    const openHandoff = (handoffs || []).find((h) => !h.resolved_at) || null;
    state.selectedConv = conversation;
    state.selectedContact = contact;
    state.selectedHandoff = openHandoff;
    updateChatReviewButton();

    $('emptyChat').classList.add('hidden');
    $('activeChat').classList.remove('hidden');

    const hasRealName = contact?.full_name && !/^(cliente|usuario)$/i.test(contact.full_name);
    $('chatTitle').textContent = hasRealName ? contact.full_name : (contact?.external_id || conversation.id);
    $('chatTestPill').classList.toggle('hidden', !isSimulatedNumber(contact?.external_id));

    const isPaused = conversation.status !== 'ai_active';
    $('chatStatusDot').className = `inline-dot ${isPaused ? 'paused' : ''}`;
    $('chatSublineText').textContent = isPaused
      ? `Atención humana · ${contact?.external_id || ''}`
      : `Bot activo · ${contact?.external_id || ''}`;

    $('btnPause').classList.toggle('hidden', isPaused);
    $('btnResume').classList.toggle('hidden', !isPaused && !openHandoff);

    const slots = Object.entries(conversation.collected_slots || {})
      .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '');

    const infoStrip = $('infoStrip');
    infoStrip.classList.toggle('hidden', !openHandoff && slots.length === 0);
    if (changed) infoStrip.open = false;

    const ctxBadge = $('contextBadge');
    if (openHandoff) {
      const isRed = String(openHandoff.priority || '').toLowerCase() === 'rojo';
      ctxBadge.className = `badge ${isRed ? 'badge-rose' : 'badge-amber'}`;
      ctxBadge.textContent = isRed ? 'Urgente' : 'Derivado';
      ctxBadge.classList.remove('hidden');
      $('contextSummaryText').textContent = openHandoff.reason || 'Requiere atención humana';

      const hBox = $('handoffBox');
      hBox.className = `handoff-box ${isRed ? '' : 'amber'}`;
      hBox.textContent = `${openHandoff.reason || 'Derivación'}\n${openHandoff.summary_3_lines || ''}`.trim();
      hBox.classList.remove('hidden');
    } else {
      ctxBadge.classList.add('hidden');
      $('handoffBox').classList.add('hidden');
      $('contextSummaryText').textContent = `${slots.length} ${slots.length === 1 ? 'dato capturado' : 'datos capturados'}`;
    }

    $('slotsWrap').innerHTML = slots
      .map(([k, v]) => {
        if (k === 'review_requested_at') {
          return `<span class="slot-chip"><b>Reseña pedida</b>${esc(fmtTime(v))}</span>`;
        }
        return `<span class="slot-chip"><b>${esc(k.replace(/_/g, ' '))}</b>${esc(v)}</span>`;
      })
      .join('');

    const lastId = messages?.at(-1)?.id || '';
    const sig = `${conversation.id}:${(messages || []).length}:${lastId}`;
    if (!silent || changed || sig !== state.lastMsgSignature) {
      renderMessages(messages, { forceScroll: changed || !silent });
      state.lastMsgSignature = sig;
    }
  }

  function appendOptimisticBubble(text) {
    const msgBox = $('messagesBox');
    const el = document.createElement('div');
    el.className = 'msg human optimistic';
    el.innerHTML = `${formatMsgHtml(text)}<div class="msg-meta"><span>Enviando...</span>${ICONS.clock}</div>`;
    msgBox.appendChild(el);
    msgBox.scrollTop = msgBox.scrollHeight;
    return el;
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

      if (action === 'pause_bot') showToast('Bot pausado en este chat.', 'info');
      if (action === 'resume_bot') showToast('Bot reactivado.', 'success');
      if (action === 'send_review_request') showToast('Link de reseña enviado por WhatsApp.', 'success');

      await Promise.all([loadList(), selectConversation(state.selectedId, true)]);
    } catch (err) {
      showToast(err.message, 'error', 7000);
      throw err;
    }
  }

  // --- Modal Voz ---
  function syncVoiceModalFields() {
    const provider = $('selVoiceProvider').value;
    $('voiceInstructionsWrap').classList.toggle('hidden', provider !== 'openai');
    $('voicePlaceholderWarn').classList.toggle('hidden', !hasPlaceholderVoiceId($('inpVoiceId').value));
  }

  async function openVoiceModal() {
    closeMoreMenu();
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
      } catch {}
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
        loadList().catch(() => {});
        if (state.selectedId) {
          selectConversation(state.selectedId, true).catch(() => {});
        }
      }, 7000);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Entrar al Inbox';
    }
  }

  function setupMobileSwipeBack() {
    const pane = $('chatPane');
    let startX = 0;
    let startY = 0;
    let tracking = false;

    pane.addEventListener('touchstart', (e) => {
      if (window.innerWidth > 860 || !pane.classList.contains('open-mobile')) return;
      const t = e.touches[0];
      if (t.clientX <= 36) {
        startX = t.clientX;
        startY = t.clientY;
        tracking = true;
      }
    }, { passive: true });

    pane.addEventListener('touchend', (e) => {
      if (!tracking) return;
      tracking = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - startX;
      const dy = Math.abs(t.clientY - startY);
      if (dx > 75 && dy < 60) {
        closeMobileChat();
      }
    }, { passive: true });
  }

  function init() {
    // Sincronizar ícono del tema inicial
    applyTheme(state.theme, false);

    $('btnThemeToggle').addEventListener('click', () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark', true);
    });

    const status = $('jsStatus');
    status.textContent = 'Listo para ingresar';
    status.classList.add('ok');

    // Menú desplegable
    $('btnMoreMenu').addEventListener('click', (e) => {
      e.stopPropagation();
      const hidden = $('moreMenu').classList.toggle('hidden');
      $('btnMoreMenu').setAttribute('aria-expanded', String(!hidden));
    });
    document.addEventListener('click', (e) => {
      if (!$('moreMenu').contains(e.target) && e.target !== $('btnMoreMenu')) {
        closeMoreMenu();
      }
    });

    // Copiar teléfono tocando el título del chat
    $('chatHeaderMeta').addEventListener('click', async () => {
      const phone = state.selectedContact?.external_id;
      if (!phone || !navigator.clipboard) return;
      try {
        await navigator.clipboard.writeText(phone);
        showToast(`Número copiado: ${phone}`, 'info', 2200);
      } catch {}
    });

    // Botón flotante para bajar al último mensaje
    const msgBox = $('messagesBox');
    const scrollFab = $('btnScrollBottom');
    msgBox.addEventListener('scroll', () => {
      const dist = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight;
      scrollFab.classList.toggle('hidden', dist < 160);
    }, { passive: true });
    scrollFab.addEventListener('click', () => {
      msgBox.scrollTop = msgBox.scrollHeight;
    });

    setupMobileSwipeBack();

    $('loginForm').addEventListener('submit', (e) => {
      e.preventDefault();
      state.key = $('inpKey').value.trim();
      state.tenant = $('inpTenant').value.trim() || 'corralon-piloto-sur';
      state.operator = $('inpOperator').value.trim() || 'Luis';
      if (!state.key) return showToast('Ingresá tu clave de acceso', 'error');
      enterApp();
    });

    $('btnLogout').addEventListener('click', () => {
      localStorage.removeItem('arm_panel_key');
      if (state.timer) clearInterval(state.timer);
      location.reload();
    });

    $('btnRefresh').addEventListener('click', () => {
      closeMoreMenu();
      loadList()
        .then(() => showToast('Bandeja actualizada.', 'info', 2000))
        .catch((err) => showToast(err.message, 'error'));
      if (state.selectedId) {
        selectConversation(state.selectedId, true).catch(() => {});
      }
    });

    // Modales
    $('btnDemoSwitcher').addEventListener('click', openDemoModal);
    $('btnCloseDemoModal').addEventListener('click', closeDemoModal);
    $('btnCancelDemoCreate').addEventListener('click', () => setDemoModalTab('list'));
    $('tabDemoList').addEventListener('click', () => setDemoModalTab('list'));
    $('tabDemoCreate').addEventListener('click', () => setDemoModalTab('create'));
    $('demoModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('demoModalBackdrop')) closeDemoModal();
    });

    $('demoCreateForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('inpNewDemoName').value.trim();
      if (!name) return;

      const btn = $('btnCreateQuickDemo');
      btn.disabled = true;
      btn.textContent = 'Creando...';
      try {
        const items = parseQuickDemoLines($('inpNewDemoItems').value);
        const res = await apiPost('/api/arm/action', {
          action: 'create_quick_demo',
          name,
          verticalKey: $('selNewDemoVertical').value,
          voiceMode: $('selNewDemoVoice').value,
          googleReviewUrl: $('inpNewDemoReview').value.trim(),
          phoneNumberId: $('inpDemoPhoneId').value.trim(),
          items,
          activateNow: true,
        });

        $('inpNewDemoName').value = '';
        $('inpNewDemoItems').value = '';
        $('inpNewDemoReview').value = '';
        switchActiveTenantView(res.tenant.slug);
        await loadList();
        closeDemoModal();
        showToast(`"${res.tenant.name}" activado (${res.itemsCreated} ítems).`, 'success');
      } catch (err) {
        showToast(err.message, 'error', 7000);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Crear y activar';
      }
    });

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
        return showToast('Reemplazá el Voice ID de ejemplo o tocá "Usar global".', 'error');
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
        showToast('Voz actualizada.', 'success');
      } catch (err) {
        showToast(err.message, 'error', 6500);
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Guardar';
      }
    });

    $('btnReviewConfig').addEventListener('click', openReviewModal);
    $('btnCloseReviewModal').addEventListener('click', closeReviewModal);
    $('btnCancelReviewModal').addEventListener('click', closeReviewModal);
    $('reviewModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('reviewModalBackdrop')) closeReviewModal();
    });
    $('inpReviewUrl').addEventListener('input', renderReviewPreview);
    $('inpReviewTemplate').addEventListener('input', renderReviewPreview);

    $('reviewConfigForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('btnSaveReview');
      btn.disabled = true;
      btn.textContent = 'Guardando...';
      try {
        const res = await apiPost('/api/arm/action', {
          action: 'update_review_config',
          googleReviewUrl: $('inpReviewUrl').value.trim(),
          messageTemplate: $('inpReviewTemplate').value.trim(),
        });
        state.reviewConfig = res.review_config;
        updateReviewHeaderButton();
        closeReviewModal();
        showToast('Reseñas configuradas.', 'success');
      } catch (err) {
        showToast(err.message, 'error', 6500);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Guardar';
      }
    });

    $('btnSendReview').addEventListener('click', async () => {
      if (!state.selectedId) return;
      if (!String(state.reviewConfig?.google_review_url || '').trim()) {
        showToast('Primero cargá el link de Google Reviews.', 'info');
        openReviewModal();
        return;
      }

      const isRedHandoff = state.selectedHandoff &&
        String(state.selectedHandoff.priority || '').toLowerCase() === 'rojo';
      if (isRedHandoff && !window.confirm('Esta conversación tiene una alerta urgente abierta. ¿Querés pedir reseña igual?')) {
        return;
      }

      if (state.selectedConv?.collected_slots?.review_requested_at &&
          !window.confirm('Ya se le envió el link de reseña a este cliente. ¿Reenviar?')) {
        return;
      }

      const btn = $('btnSendReview');
      btn.disabled = true;
      try {
        await runAction('send_review_request');
      } catch {} finally {
        btn.disabled = false;
        updateChatReviewButton();
      }
    });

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
        showToast(`Catálogo: ${res.created} nuevos, ${res.updated} actualizados.`, 'success');
        $('txtCatalogRaw').value = '';
        renderCatalogPreview();
        await openCatalogModal();
      } catch (err) {
        showToast(err.message, 'error', 7000);
      } finally {
        btn.disabled = state.parsedCatalog.length === 0;
        btn.textContent = 'Importar catálogo';
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeMoreMenu();
        if (!$('demoModalBackdrop').classList.contains('hidden')) closeDemoModal();
        if (!$('voiceModalBackdrop').classList.contains('hidden')) closeVoiceModal();
        if (!$('reviewModalBackdrop').classList.contains('hidden')) closeReviewModal();
        if (!$('catalogModalBackdrop').classList.contains('hidden')) closeCatalogModal();
      }
    });

    $('btnBackMobile').addEventListener('click', closeMobileChat);
    $('btnPause').addEventListener('click', () => runAction('pause_bot').catch(() => {}));
    $('btnResume').addEventListener('click', () => runAction('resume_bot').catch(() => {}));

    $('searchInput').addEventListener('input', (e) => {
      state.search = e.target.value.trim();
      renderList();
    });

    $('quickReplies').querySelectorAll('.qr-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const input = $('replyInput');
        input.value = chip.dataset.text || '';
        autoResizeComposer();
        input.focus();
      });
    });

    $('replyInput').addEventListener('input', autoResizeComposer);
    $('replyInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        $('replyForm').requestSubmit();
      }
    });

    $('replyForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('replyInput');
      const text = input.value.trim();
      if (!text) return;

      input.value = '';
      autoResizeComposer();
      $('btnSend').disabled = true;
      const tempEl = appendOptimisticBubble(text);

      try {
        await runAction('send_reply', { text });
      } catch {
        tempEl.remove();
        input.value = text;
        autoResizeComposer();
      } finally {
        $('btnSend').disabled = false;
      }
    });

    document.querySelectorAll('.tab[data-filter]').forEach((t) => {
      t.addEventListener('click', () => {
        document.querySelectorAll('.tab[data-filter]').forEach((x) => x.classList.remove('active'));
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
