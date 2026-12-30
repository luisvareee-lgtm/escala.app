// Motor Procesal Determinístico Argentino (Cómputo de Plazos, Días de Nota, Ferias y Gracia) — v50
// La IA NUNCA calcula vencimientos: extrae los parámetros del PDF y este motor computa las fechas exactas.
// Soporta PJN_NACION (Ac. 31/2011 CSJN + art. 124/152 CPCCN), PBA_SCBA (Ac. 4013 SCBA + art. 124 CPCC PBA),
// CABA_CAYT (CCAyT) y DIAS_CORRIDOS (cartas documento / intimaciones / vigencias de órdenes médicas).

export const JURISDICTIONS = {
  PJN_NACION: {
    code: 'PJN_NACION',
    label: 'Justicia Nacional / Federal (PJN)',
    grace_hours: 2,
    grace_text: '2 primeras horas de despacho (07:30 a 09:30 hs · Art. 124 CPCCN)',
    uses_nota_days: false,
    rule_ref: 'Acordada 31/2011 CSJN y arts. 124 / 152 CPCCN',
  },
  PBA_SCBA: {
    code: 'PBA_SCBA',
    label: 'Provincia de Buenos Aires (SCBA)',
    grace_hours: 4,
    grace_text: '4 primeras horas de despacho (08:00 a 12:00 hs · Art. 124 CPCC PBA, Ley 13.708)',
    uses_nota_days: true,
    rule_ref: 'Acuerdo 4013 SCBA (días de nota martes/viernes) y art. 124 CPCC PBA',
  },
  CABA_CAYT: {
    code: 'CABA_CAYT',
    label: 'Justicia CABA (CCAyT / Penal / Rel. Consumo)',
    grace_hours: 2,
    grace_text: '2 primeras horas de despacho (09:00 a 11:00 hs)',
    uses_nota_days: false,
    rule_ref: 'Código CCAyT CABA',
  },
  PROVINCIAL_OTRA: {
    code: 'PROVINCIAL_OTRA',
    label: 'Otra Jurisdicción Provincial',
    grace_hours: 2,
    grace_text: '2 primeras horas (verificar código procesal local)',
    uses_nota_days: false,
    rule_ref: 'Código procesal local (confirmar plazo de gracia)',
  },
  DIAS_CORRIDOS: {
    code: 'DIAS_CORRIDOS',
    label: 'Días corridos (CD / Intimación / Vigencia)',
    grace_hours: 0,
    grace_text: 'Sin plazo de gracia judicial (plazo corrido)',
    uses_nota_days: false,
    rule_ref: 'Cómputo en días corridos (art. 6 CCyCN)',
  },
};

const NATIONAL_HOLIDAYS = new Set([
  // 2026
  '2026-01-01',
  '2026-02-16', '2026-02-17',
  '2026-03-23', '2026-03-24',
  '2026-04-02', '2026-04-03',
  '2026-05-01', '2026-05-25',
  '2026-06-15', '2026-06-20',
  '2026-07-09', '2026-07-10',
  '2026-08-17',
  '2026-10-12',
  '2026-11-16', // Día del Empleado Judicial
  '2026-11-23',
  '2026-12-07', '2026-12-08', '2026-12-25',
  // 2027
  '2027-01-01',
  '2027-02-08', '2027-02-09',
  '2027-03-24',
  '2027-03-26',
  '2027-04-02',
  '2027-05-01', '2027-05-25',
  '2027-06-17', '2027-06-20', '2027-06-21',
  '2027-07-09',
  '2027-08-16',
  '2027-10-11', '2027-10-12',
  '2027-11-16', // Día del Empleado Judicial
  '2027-11-22',
  '2027-12-08', '2027-12-25',
]);

const DEFAULT_FAIR_RANGES = [
  ['2026-01-01', '2026-01-31'],
  ['2026-07-20', '2026-07-31'],
  ['2027-01-01', '2027-01-31'],
  ['2027-07-19', '2027-07-30'],
];

const WEEKDAYS_ES = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function parseYmd(dateStr) {
  const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d, 12, 0, 0));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}

export function toYmd(dt) {
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function formatArYmd(ymd) {
  const dt = parseYmd(ymd);
  if (!dt) return String(ymd || '');
  const wd = WEEKDAYS_ES[dt.getUTCDay()];
  return `${wd} ${pad2(dt.getUTCDate())}/${pad2(dt.getUTCMonth() + 1)}/${dt.getUTCFullYear()}`;
}

export function addDaysUtc(dt, days) {
  return new Date(dt.getTime() + days * 86400000);
}

export function getTodayArYmd() {
  const shifted = new Date(Date.now() - 3 * 60 * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

function isInJudicialFair(ymd, includeFairs = true) {
  if (!includeFairs) return false;
  for (const [start, end] of DEFAULT_FAIR_RANGES) {
    if (ymd >= start && ymd <= end) return true;
  }
  return false;
}

export function isBusinessDay(dt, { customHolidays = [], includeFairs = true } = {}) {
  const dow = dt.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const ymd = toYmd(dt);
  if (NATIONAL_HOLIDAYS.has(ymd)) return false;
  if (isInJudicialFair(ymd, includeFairs)) return false;
  if (Array.isArray(customHolidays) && customHolidays.includes(ymd)) return false;
  return true;
}

function nextBusinessDay(dt, opts) {
  let cur = addDaysUtc(dt, 1);
  let guard = 0;
  while (!isBusinessDay(cur, opts) && guard < 90) {
    cur = addDaysUtc(cur, 1);
    guard++;
  }
  return cur;
}

function sameOrNextBusinessDay(dt, opts) {
  let cur = new Date(dt.getTime());
  let guard = 0;
  while (!isBusinessDay(cur, opts) && guard < 90) {
    cur = addDaysUtc(cur, 1);
    guard++;
  }
  return cur;
}

function nextPbaNotaDay(dt, opts) {
  let cur = addDaysUtc(dt, 1);
  let guard = 0;
  while (guard < 60) {
    const dow = cur.getUTCDay();
    if (dow === 2 || dow === 5) {
      return sameOrNextBusinessDay(cur, opts);
    }
    cur = addDaysUtc(cur, 1);
    guard++;
  }
  return nextBusinessDay(dt, opts);
}

export function computeProceduralDeadline({
  jurisdiction = 'PJN_NACION',
  notifiedDateYmd,
  notifiedHour = 12,
  daysTerm = 5,
  termUnit = 'habiles',
  isUrgent = false,
  customHolidays = [],
  includeFairs = true,
} = {}) {
  const jKey = JURISDICTIONS[jurisdiction] ? jurisdiction : 'PJN_NACION';
  const jMeta = JURISDICTIONS[jKey];
  const baseDt = parseYmd(notifiedDateYmd) || parseYmd(getTodayArYmd());
  const cleanDays = Math.min(180, Math.max(1, Math.round(Number(daysTerm) || 5)));
  const cleanHolidays = (Array.isArray(customHolidays) ? customHolidays : [])
    .map((h) => String(h || '').trim())
    .filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(h));
  const opts = { customHolidays: cleanHolidays, includeFairs: includeFairs && !isUrgent };

  const breakdown = [];
  breakdown.push(`Jurisdicción: ${jMeta.label} (${jMeta.rule_ref})`);

  if (jKey === 'DIAS_CORRIDOS' || termUnit === 'corridos') {
    const dueDt = addDaysUtc(baseDt, cleanDays);
    const dueYmd = toYmd(dueDt);
    breakdown.push(`Inicio / notificación: ${formatArYmd(toYmd(baseDt))}`);
    breakdown.push(`Cómputo: +${cleanDays} días corridos`);
    breakdown.push(`Vencimiento: ${formatArYmd(dueYmd)}`);
    return {
      jurisdiction: jKey,
      notified_ymd: toYmd(baseDt),
      perfected_ymd: toYmd(baseDt),
      first_day_ymd: toYmd(addDaysUtc(baseDt, 1)),
      due_date: dueYmd,
      grace_date: null,
      grace_deadline_label: 'Sin plazo de gracia judicial (plazo corrido)',
      breakdown,
    };
  }

  let perfectedDt;
  const hourNum = Number(notifiedHour);
  const afterBusinessHours = Number.isFinite(hourNum) && (hourNum >= 20 || hourNum < 7);

  if (jMeta.uses_nota_days && !isUrgent) {
    perfectedDt = nextPbaNotaDay(baseDt, opts);
    breakdown.push(`Disponible en domicilio electrónico: ${formatArYmd(toYmd(baseDt))}`);
    breakdown.push(`Perfeccionamiento (día de nota mar/vie · Ac. 4013 SCBA): ${formatArYmd(toYmd(perfectedDt))}`);
  } else {
    if (!isBusinessDay(baseDt, opts) || (afterBusinessHours && !isUrgent)) {
      perfectedDt = nextBusinessDay(baseDt, opts);
      breakdown.push(
        `Ingreso ${afterBusinessHours ? 'fuera de horario hábil' : 'en día inhábil'}: ${formatArYmd(toYmd(baseDt))} → perfecciona ${formatArYmd(toYmd(perfectedDt))}`
      );
    } else {
      perfectedDt = baseDt;
      breakdown.push(
        `Notificación perfeccionada${isUrgent ? ' (carácter urgente)' : ''}: ${formatArYmd(toYmd(perfectedDt))}`
      );
    }
  }

  let cur = nextBusinessDay(perfectedDt, opts);
  const firstDayYmd = toYmd(cur);
  let counted = 1;

  while (counted < cleanDays) {
    cur = nextBusinessDay(cur, opts);
    counted++;
  }

  const dueYmd = toYmd(cur);
  const graceDt = nextBusinessDay(cur, opts);
  const graceYmd = toYmd(graceDt);
  const graceLabel = `${formatArYmd(graceYmd)} · ${jMeta.grace_text}`;

  breakdown.push(`Día 1 del plazo: ${formatArYmd(firstDayYmd)}`);
  breakdown.push(`Plazo: ${cleanDays} día${cleanDays === 1 ? '' : 's'} hábil${cleanDays === 1 ? '' : 'es'}${opts.includeFairs ? ' (descontando fines de semana, feriados y ferias)' : ' (habilitación de feria/urgente)'}`);
  breakdown.push(`Vencimiento ordinario: ${formatArYmd(dueYmd)}`);
  breakdown.push(`Plazo de gracia: ${graceLabel}`);

  return {
    jurisdiction: jKey,
    notified_ymd: toYmd(baseDt),
    perfected_ymd: toYmd(perfectedDt),
    first_day_ymd: firstDayYmd,
    due_date: dueYmd,
    grace_date: graceYmd,
    grace_deadline_label: graceLabel,
    breakdown,
  };
}
