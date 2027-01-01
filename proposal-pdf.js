// Generador nativo de Propuesta Comercial PDF A4 + Envío por Email (Resend) — v54.2
// 100% compatible con Cloudflare Pages Functions (cero dependencias externas)

function pdfEscape(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapLines(text, maxChars = 78) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (test.length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function buildEskalappProposalPdf({
  prospectName = 'Emprendedor / Comercio',
  businessVertical = 'Tu negocio',
  recommendedPlan = 'Profesional',
  painSummary = '',
  contactWhatsapp = '',
  website = 'eskalapp.com',
} = {}) {
  const ops = [];
  const W = 595;
  const H = 842;
  const ML = 42;
  const CW = W - ML * 2;

  const rect = (x, yy, w, h, fillRgb, strokeRgb = null, strokeW = 0.6) => {
    ops.push('q');
    ops.push(`${fillRgb} rg`);
    if (strokeRgb) ops.push(`${strokeRgb} RG ${strokeW} w`);
    ops.push(`${x} ${yy} ${w} ${h} re ${strokeRgb ? 'B' : 'f'}`);
    ops.push('Q');
  };

  const txt = (str, x, yy, { size = 9.5, bold = false, rgb = '0.12 0.14 0.18' } = {}) => {
    ops.push('q');
    ops.push(`${rgb} rg`);
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${x} ${yy} Tm (${pdfEscape(str)}) Tj ET`);
    ops.push('Q');
  };

  const normRec = /enter/i.test(recommendedPlan)
    ? 'Enterprise'
    : (/base/i.test(recommendedPlan) ? 'Base' : 'Profesional');

  const dateAr = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10).split('-').reverse().join('/');
  const cleanProspect = String(prospectName || 'Tu negocio').trim().slice(0, 52);
  const cleanVert = String(businessVertical || 'Comercio / Servicios').trim().slice(0, 48);

  // 1. Header ejecutivo (Obsidiana + línea Esmeralda)
  rect(0, H - 96, W, 96, '0.06 0.07 0.10');
  rect(0, H - 99, W, 3, '0.06 0.72 0.50');
  txt('ESKALAPP ARM', ML, H - 36, { size: 17, bold: true, rgb: '0.98 0.99 1.0' });
  txt('PROPUESTA COMERCIAL  |  ATENCION INTELIGENTE 24/7 Y CRM', ML, H - 55, { size: 9, bold: true, rgb: '0.43 0.91 0.72' });
  txt(`Fecha: ${dateAr}   |   Preparado para: ${cleanProspect} (${cleanVert})`, ML, H - 76, { size: 8.5, rgb: '0.78 0.81 0.86' });

  let y = H - 118;

  // 2. Banner Piloto 20 días gratis
  rect(ML, y - 48, CW, 48, '0.91 0.98 0.95', '0.06 0.72 0.50', 1.0);
  txt('PROBALO 20 DIAS GRATIS CON LA EXPERIENCIA COMPLETA', ML + 12, y - 19, { size: 10.5, bold: true, rgb: '0.04 0.36 0.25' });
  txt('Lo configuramos con tus precios, tu catalogo y tu estilo de atencion. Sin tarjeta, sin compromiso y sin costos ocultos.', ML + 12, y - 35, { size: 8.5, rgb: '0.13 0.24 0.20' });
  y -= 64;

  // 3. Personalización + Dolor detectado
  txt('UN AGENTE QUE SE ADAPTA A TU NEGOCIO', ML, y, { size: 10, bold: true, rgb: '0.06 0.07 0.10' });
  y -= 14;
  const introText = painSummary
    ? `Atendemos el desafio clave de tu rubro (${cleanVert}): ${painSummary}. Nuestro agente se personaliza a tu gusto, responde con criterio y logica real de tu negocio, y vos mantenes el control total en todo momento.`
    : `No es un bot rigido con respuestas genericas: lo personalizamos a tu gusto para que responda con el criterio, el tono calido y la logica real de tu negocio, organizando pedidos, citas y clientes mientras vos trabajas.`;
  for (const line of wrapLines(introText, 92).slice(0, 3)) {
    txt(line, ML, y, { size: 8.7, rgb: '0.24 0.27 0.33' });
    y -= 12.5;
  }
  y -= 6;

  // 4. Tabla de 3 planes en ARS (resaltando el plan sugerido)
  txt(`PLANES MENSUALES EN PESOS (ARS)  -  SUGERIDO PARA TU RUBRO: ${normRec.toUpperCase()}`, ML, y, { size: 9.5, bold: true, rgb: '0.06 0.07 0.10' });
  y -= 12;

  const colW = (CW - 16) / 3;
  const cardH = 152;
  const cards = [
    {
      key: 'Base',
      name: 'BASE · OPERACION',
      price: '$160.000 / mes',
      setup: 'Implementacion: $240.000',
      ideal: 'Comercios, barberias, estetica, consultorios, vet y tecnicos',
      bullets: [
        '- WhatsApp oficial 24/7 + voz calida',
        '- Catalogo, precios y calculo exacto',
        '- Agenda visual / Fila Virtual',
        '- Recordatorios 24h/2h + Resenas',
        '- Panel simple + Exportar CSV',
      ],
    },
    {
      key: 'Profesional',
      name: 'PROFESIONAL · CRM + IA',
      price: '$295.000 / mes',
      setup: 'Implementacion: $500.000',
      ideal: 'Inmobiliarias, estudios juridicos y gastronomia con salon/delivery',
      bullets: [
        '- Todo Base + Instagram y Messenger',
        '- CRM Kanban, Radar y Fichas PDF',
        '- Comandas KDS, Mesas QR y Antifraude',
        '- Lectura de comprobantes y PDFs',
        '- Seguimiento de ventas frias',
      ],
    },
    {
      key: 'Enterprise',
      name: 'ENTERPRISE · MULTI-SEDE',
      price: '$595.000 / mes',
      setup: 'Implementacion: $1.195.000',
      ideal: 'Desarrolladoras, clinicas, cadenas o equipos con varios asesores',
      bullets: [
        '- Todo Profesional + Multi-sucursal',
        '- Ruleta de asesores y alertas SLA',
        '- Analiticas de equipo + Autonomia IA',
        '- Flujos y reglas a medida',
        '- Soporte prioritario dedicado',
      ],
    },
  ];

  cards.forEach((c, idx) => {
    const cx = ML + idx * (colW + 8);
    const isRec = c.key === normRec;
    rect(cx, y - cardH, colW, cardH, isRec ? '0.96 0.99 0.98' : '0.98 0.98 0.99', isRec ? '0.06 0.72 0.50' : '0.84 0.86 0.90', isRec ? 1.3 : 0.7);
    if (isRec) {
      rect(cx, y - 16, colW, 16, '0.06 0.72 0.50');
      txt('RECOMENDADO PARA VOS', cx + 8, y - 11.5, { size: 7.2, bold: true, rgb: '1 1 1' });
    }
    let cy = y - (isRec ? 30 : 18);
    txt(c.name, cx + 8, cy, { size: 8.4, bold: true, rgb: '0.06 0.07 0.10' });
    cy -= 17;
    txt(c.price, cx + 8, cy, { size: 12.2, bold: true, rgb: isRec ? '0.04 0.45 0.31' : '0.10 0.12 0.16' });
    cy -= 12;
    txt(c.setup, cx + 8, cy, { size: 7.4, rgb: '0.40 0.44 0.50' });
    cy -= 12;
    for (const il of wrapLines(c.ideal, 29).slice(0, 2)) {
      txt(il, cx + 8, cy, { size: 7.2, bold: true, rgb: '0.24 0.28 0.35' });
      cy -= 9.5;
    }
    cy -= 4;
    for (const b of c.bullets) {
      txt(b, cx + 8, cy, { size: 7.2, rgb: '0.22 0.25 0.30' });
      cy -= 10.2;
    }
  });

  y -= cardH + 14;
  txt('Valores en Factura C. Empresas que requieran Factura A: neto + 21% IVA. Descuentos adelantados: 10% Trimestral | 15% Semestral | 20% Anual.', ML, y, { size: 7.8, rgb: '0.35 0.39 0.45' });
  y -= 20;

  // 5. Dos columnas: Qué incluye vs. Transparencia (qué no incluye)
  const halfW = (CW - 12) / 2;
  const boxH = 148;
  rect(ML, y - boxH, halfW, boxH, '0.97 0.98 0.99', '0.85 0.87 0.91', 0.7);
  rect(ML + halfW + 12, y - boxH, halfW, boxH, '0.99 0.98 0.97', '0.90 0.85 0.78', 0.7);

  let ly = y - 16;
  txt('QUE INCLUYE TU ABONO (LLAVE EN MANO)', ML + 10, ly, { size: 8.5, bold: true, rgb: '0.04 0.40 0.28' });
  ly -= 14;
  const incItems = [
    '- Servidores y nube 100% gestionados por nosotros.',
    '- Conexion oficial con WhatsApp (sin riesgo de bloqueo).',
    '- Personalizacion de tono, catalogo y reglas de tu rubro.',
    '- Panel Command Center para celular y computadora.',
    '- Recordatorios, seguimiento y filtro de resenas Google.',
    '- Actualizaciones de seguridad y soporte local directo.',
  ];
  for (const it of incItems) {
    for (const l of wrapLines(it, 43)) {
      txt(l, ML + 10, ly, { size: 7.8, rgb: '0.20 0.23 0.28' });
      ly -= 10.8;
    }
    ly -= 2;
  }

  let ry = y - 16;
  const rx = ML + halfW + 22;
  txt('TRANSPARENCIA TOTAL (SIN COSTOS OCULTOS)', rx, ry, { size: 8.5, bold: true, rgb: '0.56 0.35 0.04' });
  ry -= 14;
  const excItems = [
    '- No incluye inversion publicitaria en Meta o Google Ads.',
    '- Mensajes iniciados por tus clientes (24 hs) son $0 en Meta.',
    '- Campanas o plantillas fuera de 24 hs se abonan directo a Meta sin recargo nuestro.',
    '- No incluye desarrollo de apps moviles nativas ni integraciones externas a medida (se cotizan aparte).',
    '- Sin contratos de permanencia: exportas tu base CSV cuando quieras.',
  ];
  for (const it of excItems) {
    for (const l of wrapLines(it, 43)) {
      txt(l, rx, ry, { size: 7.8, rgb: '0.26 0.24 0.22' });
      ry -= 10.8;
    }
    ry -= 2;
  }

  y -= boxH + 16;

  // 6. Cláusula de actualización y Próximo Paso
  rect(ML, y - 62, CW, 62, '0.96 0.97 0.99', '0.84 0.86 0.91', 0.7);
  txt('POLITICA DE ACTUALIZACION MENSUAL CLARA', ML + 10, y - 15, { size: 8.5, bold: true, rgb: '0.08 0.10 0.15' });
  txt('- Plan Base: ajuste mensual automatico el dia 1 segun ultimo IPC publicado por INDEC.', ML + 10, y - 30, { size: 7.9, rgb: '0.24 0.27 0.33' });
  txt('- Planes Profesional y Enterprise: referencia en dolares (USD 149 / USD 299) con ajuste el dia 1 solo si la variacion supera el 4%.', ML + 10, y - 43, { size: 7.9, rgb: '0.24 0.27 0.33' });
  txt('- Programa Primeros Clientes: consulta por bonificacion en implementacion y 90 dias de precio congelado.', ML + 10, y - 55, { size: 7.9, bold: true, rgb: '0.04 0.42 0.29' });

  y -= 80;

  // 7. Pie / CTA
  rect(ML, y - 44, CW, 44, '0.06 0.07 0.10');
  txt('PROXIMO PASO: AGENDEMOS 15 MINUTOS Y ACTIVAMOS TUS 20 DIAS GRATIS', ML + 12, y - 18, { size: 9.2, bold: true, rgb: '0.43 0.91 0.72' });
  const footLine = `${website}${contactWhatsapp ? `   |   WhatsApp: +${String(contactWhatsapp).replace(/\D/g, '')}` : ''}   |   Soporte local permanente en Argentina`;
  txt(footLine, ML + 12, y - 33, { size: 8.2, rgb: '0.84 0.87 0.92' });

  const stream = ops.join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >> endobj`,
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj',
    `6 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj + '\n';
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

  const buffer = new TextEncoder().encode(pdf);
  const safeSlug = String(businessVertical || 'Comercio')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28) || 'Negocio';

  return {
    buffer,
    mimeType: 'application/pdf',
    filename: `Propuesta-EskalApp-ARM-${safeSlug}.pdf`,
    caption: `Propuesta Comercial EskalApp ARM (${normRec}) · Piloto de 20 días gratis`,
  };
}

export async function sendProposalByEmail(env, {
  toEmail = '',
  prospectName = 'Emprendedor',
  businessVertical = 'tu negocio',
  recommendedPlan = 'Profesional',
  pdfBytes = null,
  filename = 'Propuesta-EskalApp-ARM.pdf',
} = {}) {
  const cleanEmail = String(toEmail || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
    return { ok: false, reason: 'invalid_email' };
  }
  const apiKey = String(env.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, reason: 'missing_resend_key' };
  }
  const fromEmail = String(env.RESEND_FROM_EMAIL || 'EskalApp ARM <hola@eskalapp.com>').trim();
  const safeName = String(prospectName || '').trim() || 'Hola';

  const payload = {
    from: fromEmail,
    to: [cleanEmail],
    subject: `Propuesta Comercial EskalApp ARM para ${businessVertical} (20 días gratis)`,
    html: `
      <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;color:#111827;line-height:1.55;">
        <h2 style="margin:0 0 10px;color:#0f172a;">Hola ${safeName},</h2>
        <p>Tal como conversamos por WhatsApp, te adjuntamos la <strong>Propuesta Comercial de EskalApp ARM</strong> personalizada para <strong>${businessVertical}</strong> (Plan sugerido: <strong>${recommendedPlan}</strong>).</p>
        <p style="background:#ecfdf5;border-left:3px solid #10b981;padding:10px 14px;border-radius:6px;">
          <strong>Piloto de 20 días gratis con la experiencia completa:</strong> lo configuramos con tus precios, tu catálogo y tu forma de atender, sin compromiso ni costos ocultos.
        </p>
        <p>Si querés avanzar o coordinar una demo de 15 minutos en vivo, simplemente respondé este correo o escribinos directo por WhatsApp.</p>
        <p style="color:#6b7280;font-size:13px;margin-top:20px;">Equipo EskalApp ARM · eskalapp.com</p>
      </div>
    `,
    ...(pdfBytes
      ? {
          attachments: [
            {
              filename,
              content: bytesToBase64(pdfBytes),
            },
          ],
        }
      : {}),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const txt = await res.text();
    if (!res.ok) return { ok: false, reason: `resend_${res.status}`, detail: txt.slice(0, 160) };
    return { ok: true, to: cleanEmail };
  } catch (err) {
    return { ok: false, reason: err?.name === 'AbortError' ? 'timeout' : (err?.message || 'network_error') };
  } finally {
    clearTimeout(timer);
  }
}
