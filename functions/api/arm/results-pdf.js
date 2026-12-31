// Generador de Reporte de Resultados Operativos en PDF 1.4 (puro JS, 0 dependencias) — v44
// Compatible con Cloudflare Pages Workers. Usa WinAnsiEncoding con escapes octales (\ooo) -> offsets xref exactos.

const WINANSI_EXTRA = {
  0x2013: 0x96,
  0x2014: 0x97,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x20ac: 0x80,
};

function pdfEscape(str) {
  const s = String(str ?? '');
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (WINANSI_EXTRA[code] !== undefined) {
      out += '\\' + WINANSI_EXTRA[code].toString(8).padStart(3, '0');
    } else if (code === 0x5c) {
      out += '\\\\';
    } else if (code === 0x28) {
      out += '\\(';
    } else if (code === 0x29) {
      out += '\\)';
    } else if (code >= 0x20 && code <= 0x7e) {
      out += s[i];
    } else if (code >= 0xa0 && code <= 0xff) {
      out += '\\' + code.toString(8).padStart(3, '0');
    } else if (code === 0x0a || code === 0x0d || code === 0x09) {
      out += ' ';
    }
  }
  return out;
}

function estimateTextWidth(text, fontSize = 10, isBold = false) {
  const s = String(text ?? '');
  let units = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if ('ilIj1.,:;|! \''.includes(ch)) units += 0.28;
    else if ('fjt()-/'.includes(ch)) units += 0.36;
    else if ('mwMW@%'.includes(ch)) units += 0.82;
    else if (ch >= 'A' && ch <= 'Z') units += 0.66;
    else if (ch >= '0' && ch <= '9') units += 0.56;
    else units += 0.54;
  }
  return units * fontSize * (isBold ? 1.05 : 1.0);
}

function wrapText(text, maxWidthPt, fontSize = 9.5, isBold = false) {
  const raw = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return [''];
  const words = raw.split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const candidate = cur ? `${cur} ${w}` : w;
    if (estimateTextWidth(candidate, fontSize, isBold) <= maxWidthPt) {
      cur = candidate;
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

function slugPart(str) {
  return String(str || 'Negocio')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'Negocio';
}

function formatArDateNow() {
  const d = new Date(Date.now() - 3 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

export function buildResultsPdfBuffer(report, { showMoney = false } = {}) {
  const PAGE_W = 595;
  const PAGE_H = 842;
  const ML = 38;
  const MR = 38;
  const CONTENT_W = PAGE_W - ML - MR; // 519 pt

  const tenantName = String(report?.tenant?.name || 'Negocio').slice(0, 48);
  const verticalLabel = String(report?.vertical_label || 'Operación comercial');
  const periodLabel = String(report?.period?.label || 'Últimos 90 días');
  const dateStr = formatArDateNow();

  const pages = [];
  let cmds = [];
  let y = PAGE_H;

  const pushText = (text, x, yPos, { size = 10, bold = false, rgb = '0.10 0.11 0.14', align = 'left' } = {}) => {
    const clean = String(text ?? '').trim();
    if (!clean) return;
    let drawX = x;
    if (align === 'right') drawX = x - estimateTextWidth(clean, size, bold);
    else if (align === 'center') drawX = x - estimateTextWidth(clean, size, bold) / 2;
    const font = bold ? '/F2' : '/F1';
    cmds.push(`${rgb} rg BT ${font} ${size} Tf ${drawX.toFixed(1)} ${yPos.toFixed(1)} Td (${pdfEscape(clean)}) Tj ET`);
  };

  const drawRect = (x, yBottom, w, h, fillRgb = null, strokeRgb = null, lineWidth = 0.6) => {
    if (fillRgb && strokeRgb) {
      cmds.push(`${fillRgb} rg ${strokeRgb} RG ${lineWidth} w ${x.toFixed(1)} ${yBottom.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re B`);
    } else if (fillRgb) {
      cmds.push(`${fillRgb} rg ${x.toFixed(1)} ${yBottom.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`);
    } else if (strokeRgb) {
      cmds.push(`${strokeRgb} RG ${lineWidth} w ${x.toFixed(1)} ${yBottom.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re S`);
    }
  };

  const drawLine = (x1, y1, x2, y2, strokeRgb = '0.84 0.86 0.89', lineWidth = 0.6) => {
    cmds.push(`${strokeRgb} RG ${lineWidth} w ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S`);
  };

  const ensureSpace = (neededH) => {
    if (y - neededH < 56) {
      pages.push(cmds);
      cmds = [];
      drawRect(0, PAGE_H - 44, PAGE_W, 44, '0.08 0.11 0.16');
      pushText(`${tenantName} — Reporte de Resultados (${periodLabel})`, ML, PAGE_H - 28, { size: 10.5, bold: true, rgb: '1 1 1' });
      y = PAGE_H - 64;
    }
  };

  const drawSectionTitle = (title) => {
    ensureSpace(34);
    pushText(title.toUpperCase(), ML, y - 10, { size: 9, bold: true, rgb: '0.08 0.36 0.26' });
    drawLine(ML, y - 16, ML + CONTENT_W, y - 16, '0.82 0.88 0.85', 0.9);
    y -= 24;
  };

  // --- Encabezado Página 1 ---
  drawRect(0, PAGE_H - 92, PAGE_W, 92, '0.08 0.11 0.16');
  drawRect(0, PAGE_H - 96, PAGE_W, 4, '0.06 0.64 0.45');
  pushText(tenantName, ML, PAGE_H - 40, { size: 19, bold: true, rgb: '1 1 1' });
  pushText(`REPORTE DE RESULTADOS OPERATIVOS · ${verticalLabel}`, ML, PAGE_H - 60, { size: 9, rgb: '0.76 0.82 0.88' });
  pushText(periodLabel, PAGE_W - MR, PAGE_H - 40, { size: 11, bold: true, rgb: '0.45 0.90 0.72', align: 'right' });
  pushText(`Emitido: ${dateStr}`, PAGE_W - MR, PAGE_H - 58, { size: 8.8, rgb: '0.82 0.86 0.90', align: 'right' });
  pushText(showMoney ? 'Vista: Operativa + Estimación $' : 'Vista: Solo métricas operativas', PAGE_W - MR, PAGE_H - 73, { size: 8.2, rgb: '0.68 0.73 0.80', align: 'right' });
  y = PAGE_H - 114;

  // --- 1. Resumen Operativo General (4 cajas en 2x2) ---
  drawSectionTitle('1. Resumen Operativo General');
  const summaryCards = Array.isArray(report?.summary_cards) ? report.summary_cards.slice(0, 4) : [];
  const gap = 10;
  const cardW = (CONTENT_W - gap) / 2;
  const cardH = 54;

  for (let row = 0; row < 2; row++) {
    ensureSpace(cardH + 10);
    for (let col = 0; col < 2; col++) {
      const item = summaryCards[row * 2 + col];
      if (!item) continue;
      const cx = ML + col * (cardW + gap);
      drawRect(cx, y - cardH, cardW, cardH, '0.96 0.97 0.98', '0.85 0.87 0.90', 0.6);
      pushText(String(item.label || '').slice(0, 42), cx + 10, y - 16, { size: 8.2, bold: true, rgb: '0.40 0.43 0.48' });
      pushText(String(item.value || '0').slice(0, 28), cx + 10, y - 34, { size: 15.5, bold: true, rgb: '0.07 0.36 0.26' });
      pushText(String(item.detail || '').slice(0, 52), cx + 10, y - 47, { size: 7.8, rgb: '0.45 0.48 0.54' });
    }
    y -= (cardH + 9);
  }
  y -= 6;

  // --- 2. Comparativo Antes vs. Después (Línea Base Día 0) ---
  const beforeAfter = Array.isArray(report?.before_after) ? report.before_after : [];
  if (beforeAfter.length > 0) {
    drawSectionTitle('2. Comparativo Antes vs. Después (Línea Base Día 0)');
    ensureSpace(26 + beforeAfter.length * 24);
    drawRect(ML, y - 22, CONTENT_W, 22, '0.12 0.16 0.22');
    pushText('INDICADOR', ML + 10, y - 14, { size: 8.2, bold: true, rgb: '1 1 1' });
    pushText('ANTES (DÍA 0)', ML + 230, y - 14, { size: 8.2, bold: true, rgb: '1 1 1' });
    pushText('ACTUAL', ML + 365, y - 14, { size: 8.2, bold: true, rgb: '1 1 1' });
    y -= 22;

    for (let i = 0; i < beforeAfter.length; i++) {
      const r = beforeAfter[i];
      ensureSpace(24);
      if (i % 2 === 1) drawRect(ML, y - 22, CONTENT_W, 22, '0.97 0.98 0.99');
      drawLine(ML, y - 22, ML + CONTENT_W, y - 22, '0.89 0.90 0.92', 0.5);
      pushText(String(r.label || '').slice(0, 38), ML + 10, y - 14, { size: 8.8, bold: true });
      pushText(String(r.before || 'Sin dato').slice(0, 24), ML + 230, y - 14, { size: 8.8, rgb: '0.45 0.48 0.54' });
      pushText(String(r.after || '-').slice(0, 26), ML + 365, y - 14, { size: 8.8, bold: true, rgb: '0.07 0.36 0.26' });
      y -= 22;
    }
    y -= 12;
  }

  // --- 3. Métricas Específicas del Rubro ---
  const vMetrics = Array.isArray(report?.vertical_metrics) ? report.vertical_metrics : [];
  if (vMetrics.length > 0) {
    drawSectionTitle(`3. Rendimiento Operativo · ${verticalLabel}`);
    for (let i = 0; i < vMetrics.length; i++) {
      const m = vMetrics[i];
      const detailLines = m.detail ? wrapText(m.detail, CONTENT_W - 180, 8.2, false) : [];
      const rowH = Math.max(24, 14 + detailLines.length * 10);
      ensureSpace(rowH + 4);
      if (i % 2 === 1) drawRect(ML, y - rowH, CONTENT_W, rowH, '0.97 0.98 0.99');
      drawLine(ML, y - rowH, ML + CONTENT_W, y - rowH, '0.89 0.90 0.92', 0.5);
      pushText(String(m.label || '').slice(0, 48), ML + 10, y - 14, { size: 9, bold: true });
      pushText(String(m.value || '-').slice(0, 28), ML + CONTENT_W - 10, y - 14, { size: 9.5, bold: true, rgb: '0.07 0.36 0.26', align: 'right' });
      for (let li = 0; li < detailLines.length; li++) {
        pushText(detailLines[li], ML + 10, y - 24 - li * 10, { size: 8, rgb: '0.45 0.48 0.54' });
      }
      y -= rowH;
    }
    y -= 12;
  }

  // --- 4. Reputación y Seguridad ---
  const repMetrics = Array.isArray(report?.reputation_metrics) ? report.reputation_metrics : [];
  if (repMetrics.length > 0) {
    drawSectionTitle('4. Reputación, Satisfacción y Seguridad');
    for (let i = 0; i < repMetrics.length; i++) {
      const m = repMetrics[i];
      ensureSpace(24);
      if (i % 2 === 1) drawRect(ML, y - 22, CONTENT_W, 22, '0.97 0.98 0.99');
      drawLine(ML, y - 22, ML + CONTENT_W, y - 22, '0.89 0.90 0.92', 0.5);
      pushText(String(m.label || '').slice(0, 56), ML + 10, y - 14, { size: 8.8 });
      pushText(String(m.value || '-').slice(0, 28), ML + CONTENT_W - 10, y - 14, { size: 9, bold: true, rgb: '0.10 0.11 0.14', align: 'right' });
      y -= 22;
    }
    y -= 12;
  }

  // --- 4a. Desglose por Canal (WhatsApp · Instagram · Messenger) ---
  const chb = report?.channel_breakdown;
  if (chb && chb.total > 0) {
    drawSectionTitle('Distribución de Consultas por Canal');
    const chRows = [
      ['WhatsApp Business', `${chb.whatsapp?.count || 0} (${chb.whatsapp?.pct || 0}%)`],
      ['Instagram DM & Historias', `${chb.instagram?.count || 0} (${chb.instagram?.pct || 0}%)`],
      ['Facebook Messenger', `${chb.messenger?.count || 0} (${chb.messenger?.pct || 0}%)`],
    ];
    if (chb.from_comments > 0 || chb.from_stories > 0) {
      chRows.push([
        'Origen orgánico en redes (Comentarios -> DM / Historias)',
        `${chb.from_comments || 0} coment. · ${chb.from_stories || 0} historias`,
      ]);
    }
    for (let i = 0; i < chRows.length; i++) {
      ensureSpace(22);
      if (i % 2 === 1) drawRect(ML, y - 20, CONTENT_W, 20, '0.97 0.98 0.99');
      drawLine(ML, y - 20, ML + CONTENT_W, y - 20, '0.89 0.90 0.92', 0.5);
      pushText(chRows[i][0], ML + 10, y - 13, { size: 8.6 });
      pushText(chRows[i][1], ML + CONTENT_W - 10, y - 13, { size: 8.8, bold: true, rgb: '0.10 0.11 0.14', align: 'right' });
      y -= 20;
    }
    y -= 10;
  }

  // --- 4b. Mapa de Demanda y Sugerencias del Asesor IA ---
  const pk = report?.peak_map;
  if (pk && pk.total_events > 0) {
    drawSectionTitle('Patrón de Demanda (Días y Franjas Pico)');
    const daySummary = (pk.days || []).map((d) => `${d.day}: ${d.count}`).join('  |  ');
    const peakLines = [
      `Día más fuerte: ${pk.busiest_day}   ·   Día más tranquilo: ${pk.slowest_day}   ·   Franja pico: ${pk.peak_slot}`,
      `Distribución: ${daySummary}`,
    ];
    if (Array.isArray(report?.top_items) && report.top_items.length > 0) {
      peakLines.push(`Más pedidos: ${report.top_items.map((t) => `${t.name} (${t.qty})`).join(', ')}`);
    }
    for (const pl of peakLines) {
      const wrapped = wrapText(pl, CONTENT_W - 14, 8.4, false);
      ensureSpace(wrapped.length * 11 + 6);
      for (const wl of wrapped) {
        pushText(wl, ML + 8, y - 10, { size: 8.4, rgb: '0.24 0.27 0.32' });
        y -= 11;
      }
    }
    y -= 8;
  }

  const adv = report?.ai_advisor;
  if (adv && Array.isArray(adv.recommendations) && adv.recommendations.length > 0) {
    drawSectionTitle('Sugerencias del Asesor Comercial');
    if (adv.headline) {
      const hLines = wrapText(adv.headline, CONTENT_W - 16, 8.8, true);
      ensureSpace(hLines.length * 11 + 10);
      for (const hl of hLines) {
        pushText(hl, ML + 8, y - 10, { size: 8.8, bold: true, rgb: '0.07 0.36 0.26' });
        y -= 11;
      }
      y -= 4;
    }
    for (let i = 0; i < adv.recommendations.length; i++) {
      const r = adv.recommendations[i];
      const aLines = wrapText(r.action || '', CONTENT_W - 22, 8.2, false);
      const boxH = 16 + aLines.length * 10 + 6;
      ensureSpace(boxH + 4);
      drawRect(ML, y - boxH, CONTENT_W, boxH, '0.96 0.97 0.98', '0.86 0.88 0.91', 0.5);
      pushText(`${i + 1}. ${String(r.title || '').slice(0, 68)}`, ML + 10, y - 13, { size: 8.8, bold: true, rgb: '0.10 0.11 0.14' });
      for (let li = 0; li < aLines.length; li++) {
        pushText(aLines[li], ML + 10, y - 24 - li * 10, { size: 8.1, rgb: '0.32 0.35 0.40' });
      }
      y -= (boxH + 5);
    }
    y -= 6;
  }

  // --- 5. Impacto Económico Estimado (OPT-IN exclusivamente) ---
  const moneyItems = showMoney && Array.isArray(report?.money_estimate?.items) ? report.money_estimate.items : [];
  if (moneyItems.length > 0) {
    drawSectionTitle('5. Estimación de Impacto en Pesos (Opcional)');
    for (let i = 0; i < moneyItems.length; i++) {
      const m = moneyItems[i];
      ensureSpace(26);
      drawRect(ML, y - 24, CONTENT_W, 24, i === 0 ? '0.91 0.97 0.94' : '0.97 0.98 0.99', '0.80 0.88 0.84', 0.5);
      pushText(String(m.label || '').slice(0, 54), ML + 10, y - 15, { size: 9, bold: i === 0 });
      pushText(String(m.value || '-').slice(0, 28), ML + CONTENT_W - 10, y - 15, { size: 9.8, bold: true, rgb: '0.07 0.36 0.26', align: 'right' });
      y -= 26;
    }
    const disc = wrapText(
      'Nota: Estimación orientativa calculada únicamente con las operaciones registradas en este panel y el ticket promedio cargado por el negocio. No accede ni reemplaza la caja contable del local.',
      CONTENT_W - 16,
      7.8,
      false
    );
    ensureSpace(disc.length * 10 + 14);
    for (let li = 0; li < disc.length; li++) {
      pushText(disc[li], ML + 6, y - 10 - li * 10, { size: 7.8, rgb: '0.45 0.48 0.54' });
    }
    y -= (disc.length * 10 + 14);
  }

  pages.push(cmds);

  // Pie de página en todas las páginas y ensamblado PDF 1.4
  const totalPages = pages.length;
  const pageStreams = pages.map((pCmds, idx) => {
    const footer = [
      `0.85 0.87 0.90 RG 0.5 w ${ML} 36 m ${PAGE_W - MR} 36 l S`,
      `0.46 0.49 0.54 rg BT /F1 7.8 Tf ${ML} 22 Td (${pdfEscape(`Datos exclusivos del panel privado de ${tenantName} · Emitido ${dateStr}`)}) Tj ET`,
      `0.46 0.49 0.54 rg BT /F1 7.8 Tf ${(PAGE_W - MR - 52).toFixed(1)} 22 Td (${pdfEscape(`Página ${idx + 1} de ${totalPages}`)}) Tj ET`,
    ];
    return [...pCmds, ...footer].join('\n');
  });

  const pageObjIds = pageStreams.map((_, i) => 5 + i * 2);
  const objects = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${totalPages} >>\nendobj\n`,
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`,
    `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n`,
  ];

  for (let i = 0; i < pageStreams.length; i++) {
    const pId = 5 + i * 2;
    const cId = 6 + i * 2;
    const stream = pageStreams[i];
    objects.push(
      `${pId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${cId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }

  const xrefPos = pdf.length;
  pdf += `xref\n0 ${offsets.length}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) {
    bytes[i] = pdf.charCodeAt(i) & 0x7f;
  }

  const filename = `Resultados-${slugPart(tenantName)}-${report?.period?.days || 90}d.pdf`;
  return { buffer: bytes, filename };
}
