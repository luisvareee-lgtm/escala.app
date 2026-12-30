// Generador liviano de Presupuestos en PDF 1.4 (puro JS, 0 dependencias externas) — v37
// Compatible con Cloudflare Pages Workers, WhatsApp Cloud API (type: "document") y todos los lectores PDF.
// Usa WinAnsiEncoding con escapes octales (\ooo) para que el stream sea 100% ASCII y los offsets xref sean exactos.

const WINANSI_EXTRA = {
  0x2013: 0x96, // en-dash
  0x2014: 0x97, // em-dash
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95, // bullet
  0x20ac: 0x80, // euro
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
    // Otros emojis/caracteres fuera de WinAnsi se omiten limpiamente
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

function wrapText(text, maxWidthPt, fontSize = 10, isBold = false) {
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
      // Si una palabra sola supera maxWidthPt, cortarla
      if (estimateTextWidth(w, fontSize, isBold) > maxWidthPt) {
        let part = '';
        for (const ch of w) {
          if (estimateTextWidth(part + ch, fontSize, isBold) > maxWidthPt && part) {
            lines.push(part);
            part = ch;
          } else {
            part += ch;
          }
        }
        cur = part;
      } else {
        cur = w;
      }
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

function fmtMoney(amount, currency = 'ARS') {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '$0';
  const hasDec = Math.abs(n % 1) > 0.001;
  const fixed = hasDec ? n.toFixed(2) : Math.round(n).toString();
  const [intPart, decPart] = fixed.split('.');
  const withDots = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const numStr = decPart ? `${withDots},${decPart}` : withDots;
  return currency === 'USD' ? `USD ${numStr}` : `$${numStr}`;
}

function fmtQty(q) {
  const n = Number(q);
  if (!Number.isFinite(n)) return '1';
  return Math.abs(n % 1) > 0.001 ? n.toFixed(2).replace('.', ',') : String(Math.round(n));
}

function formatArgentinaNow() {
  const arMs = Date.now() - 3 * 60 * 60 * 1000;
  const d = new Date(arMs);
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  const timeStr = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} hs`;
  const codeDay = `${pad(d.getUTCDate())}${pad(d.getUTCMonth() + 1)}`;
  const rand = String(Math.floor(1000 + (Date.now() % 9000)));
  return { dateStr, timeStr, quoteNumber: `PRE-${codeDay}-${rand}` };
}

function slugFilePart(str) {
  return String(str || 'Presupuesto')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'Local';
}

export function buildQuotePdfBuffer({
  tenantName = 'Corralón',
  tenantVertical = 'corralon',
  customerName = '',
  customerPhone = '',
  deliveryZone = '',
  validityHours = 24,
  currency = 'ARS',
  items = [],
  subtotal = 0,
  discountAmount = 0,
  shippingCost = 0,
  grandTotal = 0,
  notes = '',
}) {
  const { dateStr, timeStr, quoteNumber } = formatArgentinaNow();
  const safeCurrency = String(currency || 'ARS').toUpperCase() === 'USD' ? 'USD' : 'ARS';
  const safeValidity = Math.min(720, Math.max(1, Math.round(Number(validityHours) || 24)));
  const validityLabel = safeValidity >= 24 && safeValidity % 24 === 0
    ? `${safeValidity / 24} ${safeValidity === 24 ? 'día' : 'días'} (${safeValidity} hs)`
    : `${safeValidity} hs`;

  const PAGE_W = 595;
  const PAGE_H = 842;
  const ML = 40;
  const MR = 40;
  const CONTENT_W = PAGE_W - ML - MR; // 515 pt

  // Columnas tabla: Cant | Descripción | Unitario | Subtotal
  const COL_QTY_X = ML + 8;
  const COL_DESC_X = ML + 58;
  const COL_DESC_W = 278;
  const COL_UNIT_RIGHT = ML + 422;
  const COL_SUB_RIGHT = ML + CONTENT_W - 10;

  const pages = [];
  let cmds = [];
  let y = PAGE_H;

  const pushText = (text, x, yPos, { size = 10, bold = false, rgb = '0.10 0.11 0.14', align = 'left' } = {}) => {
    const clean = String(text ?? '').trim();
    if (!clean) return;
    let drawX = x;
    if (align === 'right') {
      drawX = x - estimateTextWidth(clean, size, bold);
    } else if (align === 'center') {
      drawX = x - estimateTextWidth(clean, size, bold) / 2;
    }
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

  const drawTableHeader = (yTop) => {
    const h = 24;
    drawRect(ML, yTop - h, CONTENT_W, h, '0.12 0.16 0.22');
    const ty = yTop - 16;
    pushText('CANT.', COL_QTY_X, ty, { size: 8.5, bold: true, rgb: '1 1 1' });
    pushText('DESCRIPCIÓN / MATERIAL', COL_DESC_X, ty, { size: 8.5, bold: true, rgb: '1 1 1' });
    pushText('UNITARIO', COL_UNIT_RIGHT, ty, { size: 8.5, bold: true, rgb: '1 1 1', align: 'right' });
    pushText('SUBTOTAL', COL_SUB_RIGHT, ty, { size: 8.5, bold: true, rgb: '1 1 1', align: 'right' });
    return yTop - h;
  };

  const startFirstPage = () => {
    cmds = [];
    // Encabezado oscuro corporativo
    drawRect(0, PAGE_H - 96, PAGE_W, 96, '0.08 0.11 0.16');
    // Barra de acento verde esmeralda debajo del header
    drawRect(0, PAGE_H - 100, PAGE_W, 4, '0.06 0.64 0.45');

    pushText(String(tenantName || 'Corralón').slice(0, 44), ML, PAGE_H - 44, {
      size: 20,
      bold: true,
      rgb: '1 1 1',
    });
    const subVertical = /corral|ferret|construc/i.test(`${tenantVertical} ${tenantName}`)
      ? 'PRESUPUESTO DE MATERIALES · Atención oficial por WhatsApp'
      : 'PRESUPUESTO OFICIAL · Atención por WhatsApp';
    pushText(subVertical, ML, PAGE_H - 64, { size: 9.5, rgb: '0.76 0.81 0.87' });

    // Datos del presupuesto a la derecha
    pushText(`N° ${quoteNumber}`, PAGE_W - MR, PAGE_H - 42, {
      size: 12,
      bold: true,
      rgb: '0.45 0.90 0.72',
      align: 'right',
    });
    pushText(`${dateStr} · ${timeStr}`, PAGE_W - MR, PAGE_H - 59, {
      size: 9,
      rgb: '0.84 0.88 0.92',
      align: 'right',
    });
    pushText(`Validez: ${validityLabel}`, PAGE_W - MR, PAGE_H - 74, {
      size: 8.5,
      rgb: '0.72 0.77 0.84',
      align: 'right',
    });

    // Tarjeta de datos del cliente y entrega
    const metaTop = PAGE_H - 116;
    const metaH = 56;
    drawRect(ML, metaTop - metaH, CONTENT_W, metaH, '0.96 0.97 0.98', '0.85 0.87 0.90', 0.7);

    const clientLabel = String(customerName || 'Cliente').trim().slice(0, 42);
    const phoneLabel = customerPhone ? String(customerPhone).trim() : 'Vía WhatsApp';
    const zoneLabel = String(deliveryZone || 'A confirmar (retiro o flete)').trim().slice(0, 48);

    pushText('CLIENTE:', ML + 12, metaTop - 20, { size: 8, bold: true, rgb: '0.42 0.45 0.50' });
    pushText(clientLabel, ML + 60, metaTop - 20, { size: 9.5, bold: true });
    pushText('WHATSAPP:', ML + 12, metaTop - 39, { size: 8, bold: true, rgb: '0.42 0.45 0.50' });
    pushText(phoneLabel, ML + 68, metaTop - 39, { size: 9 });

    pushText('ENTREGA / ZONA:', ML + 265, metaTop - 20, { size: 8, bold: true, rgb: '0.42 0.45 0.50' });
    pushText(zoneLabel, ML + 265, metaTop - 36, { size: 9.2 });

    y = drawTableHeader(metaTop - metaH - 16);
  };

  const startContinuationPage = () => {
    pages.push(cmds);
    cmds = [];
    drawRect(0, PAGE_H - 46, PAGE_W, 46, '0.08 0.11 0.16');
    pushText(`${String(tenantName || 'Corralón').slice(0, 40)} — Presupuesto N° ${quoteNumber} (cont.)`, ML, PAGE_H - 29, {
      size: 11,
      bold: true,
      rgb: '1 1 1',
    });
    y = drawTableHeader(PAGE_H - 64);
  };

  startFirstPage();

  const safeItems = Array.isArray(items) ? items : [];
  for (let i = 0; i < safeItems.length; i++) {
    const it = safeItems[i] || {};
    const qty = fmtQty(it.quantity ?? it.qty ?? 1);
    const name = String(it.name || 'Material').trim();
    const unitPrice = Number(it.unit_price ?? 0);
    const lineTotal = Number(it.line_total ?? (Number(it.quantity || 1) * unitPrice));

    const wrapped = wrapText(name, COL_DESC_W, 9.5, false);
    const rowH = Math.max(24, wrapped.length * 13 + 10);

    if (y - rowH < 95) {
      startContinuationPage();
    }

    if (i % 2 === 1) {
      drawRect(ML, y - rowH, CONTENT_W, rowH, '0.97 0.98 0.99');
    }
    drawLine(ML, y - rowH, ML + CONTENT_W, y - rowH, '0.89 0.90 0.92', 0.5);

    const firstLineY = y - 15;
    pushText(qty, COL_QTY_X, firstLineY, { size: 9.5, bold: true });
    for (let li = 0; li < wrapped.length; li++) {
      pushText(wrapped[li], COL_DESC_X, firstLineY - li * 13, { size: 9.5 });
    }
    pushText(fmtMoney(unitPrice, safeCurrency), COL_UNIT_RIGHT, firstLineY, { size: 9.5, align: 'right' });
    pushText(fmtMoney(lineTotal, safeCurrency), COL_SUB_RIGHT, firstLineY, { size: 9.5, bold: true, align: 'right' });

    y -= rowH;
  }

  // Bloque de Totales (verificar espacio)
  const calcSubtotal = Number.isFinite(Number(subtotal)) && Number(subtotal) > 0
    ? Number(subtotal)
    : safeItems.reduce((acc, it) => acc + Number(it.line_total ?? (Number(it.quantity || 1) * Number(it.unit_price || 0))), 0);
  const calcDisc = Number.isFinite(Number(discountAmount)) && Number(discountAmount) > 0 ? Number(discountAmount) : 0;
  const calcShip = Number.isFinite(Number(shippingCost)) && Number(shippingCost) > 0 ? Number(shippingCost) : 0;
  const calcGrand = Number.isFinite(Number(grandTotal)) && Number(grandTotal) > 0
    ? Number(grandTotal)
    : Math.max(0, calcSubtotal - calcDisc + calcShip);

  const noteText = String(notes || '').trim();
  const noteLines = noteText ? wrapText(noteText, CONTENT_W - 24, 8.8, false) : [];
  const disclaimerLines = wrapText(
    `Presupuesto orientativo válido por ${validityLabel}. Precios en ${safeCurrency} sujetos a modificación sin previo aviso y a verificación de stock al momento de la confirmación/pago.`,
    CONTENT_W - 24,
    8.2,
    false
  );
  const totalsNeedH = 92 + (calcDisc > 0 ? 18 : 0) + (noteLines.length ? noteLines.length * 12 + 26 : 0) + disclaimerLines.length * 11 + 30;

  if (y - totalsNeedH < 52) {
    startContinuationPage();
  }

  y -= 14;
  const totBoxW = 240;
  const totBoxX = ML + CONTENT_W - totBoxW;

  pushText('Subtotal:', totBoxX + 10, y - 12, { size: 9.5, rgb: '0.35 0.38 0.43' });
  pushText(fmtMoney(calcSubtotal, safeCurrency), COL_SUB_RIGHT, y - 12, { size: 9.5, bold: true, align: 'right' });
  y -= 18;

  if (calcDisc > 0) {
    pushText('Descuento:', totBoxX + 10, y - 12, { size: 9.5, rgb: '0.06 0.55 0.38' });
    pushText(`-${fmtMoney(calcDisc, safeCurrency)}`, COL_SUB_RIGHT, y - 12, {
      size: 9.5,
      bold: true,
      rgb: '0.06 0.55 0.38',
      align: 'right',
    });
    y -= 18;
  }

  pushText('Flete / Envío:', totBoxX + 10, y - 12, { size: 9.5, rgb: '0.35 0.38 0.43' });
  pushText(calcShip > 0 ? fmtMoney(calcShip, safeCurrency) : 'A confirmar / Retiro', COL_SUB_RIGHT, y - 12, {
    size: 9.2,
    bold: calcShip > 0,
    align: 'right',
  });
  y -= 24;

  // Barra TOTAL destacada
  drawRect(totBoxX, y - 30, totBoxW, 30, '0.08 0.11 0.16');
  pushText('TOTAL', totBoxX + 12, y - 19, { size: 11, bold: true, rgb: '0.68 0.94 0.82' });
  pushText(fmtMoney(calcGrand, safeCurrency), COL_SUB_RIGHT, y - 19, { size: 13, bold: true, rgb: '1 1 1', align: 'right' });
  y -= 44;

  // Notas / Faltantes (si hay)
  if (noteLines.length > 0) {
    const nBoxH = noteLines.length * 12 + 24;
    drawRect(ML, y - nBoxH, CONTENT_W, nBoxH, '0.99 0.97 0.92', '0.90 0.82 0.60', 0.6);
    pushText('OBSERVACIONES / ACLARACIONES:', ML + 12, y - 14, { size: 8, bold: true, rgb: '0.52 0.38 0.08' });
    for (let li = 0; li < noteLines.length; li++) {
      pushText(noteLines[li], ML + 12, y - 27 - li * 12, { size: 8.8, rgb: '0.28 0.22 0.08' });
    }
    y -= (nBoxH + 12);
  }

  // Cláusula de validez
  const dBoxH = disclaimerLines.length * 11 + 14;
  drawRect(ML, y - dBoxH, CONTENT_W, dBoxH, '0.96 0.97 0.98', '0.86 0.88 0.91', 0.5);
  for (let li = 0; li < disclaimerLines.length; li++) {
    pushText(disclaimerLines[li], ML + 12, y - 14 - li * 11, { size: 8.2, rgb: '0.40 0.43 0.48' });
  }

  pages.push(cmds);

  // Agregar pie de página a todas las páginas y ensamblar PDF 1.4
  const totalPages = pages.length;
  const pageStreams = pages.map((pCmds, idx) => {
    const footer = [
      `0.86 0.88 0.91 RG 0.5 w ${ML} 38 m ${PAGE_W - MR} 38 l S`,
      `0.48 0.50 0.55 rg BT /F1 8 Tf ${ML} 24 Td (${pdfEscape(`${tenantName} · Presupuesto ${quoteNumber} · Emitido ${dateStr}`)}) Tj ET`,
      `0.48 0.50 0.55 rg BT /F1 8 Tf ${(PAGE_W - MR - 55).toFixed(1)} 24 Td (${pdfEscape(`Página ${idx + 1} de ${totalPages}`)}) Tj ET`,
    ];
    return [...pCmds, ...footer].join('\n');
  });

  // Objetos PDF:
  // 1: Catalog, 2: Pages, 3: Font F1 (Helvetica), 4: Font F2 (Helvetica-Bold)
  // Luego por cada página i: (5 + i*2) = Page, (6 + i*2) = Contents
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

  const filename = `Presupuesto-${slugFilePart(tenantName)}-${quoteNumber}.pdf`;
  const caption = `📄 Presupuesto ${quoteNumber} — Total: ${fmtMoney(calcGrand, safeCurrency)} (válido ${validityLabel}). Listo para reenviar o aprobar.`;

  return {
    ok: true,
    buffer: bytes,
    mimeType: 'application/pdf',
    filename,
    caption,
    quoteNumber,
    grandTotal: calcGrand,
  };
}
