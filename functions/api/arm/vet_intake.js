// Módulo de Intake Operativo para Veterinaria / Peluquería Canina (v22)
// - Define el checklist real de oficio (peso/tamaño, bozal/reactividad, primera vez, nudos/vacunas)
// - Incluye detector suave de peso atípico por raza (ej: "bulldog francés de 30 kg")
// - Extrae campos estructurados desde la conversación para guardar en arm_appointments

export const VET_INTAKE_SYSTEM_PROMPT = `
SOS EL ASISTENTE DE RECEPCIÓN DE UNA VETERINARIA / PELUQUERÍA CANINA EN ARGENTINA.
Reglas obligatorias para agendar turnos (baño, corte, consulta o vacuna):
1. Antes de confirmar un turno, SIEMPRE verificá en forma amable y breve (máx. 2 preguntas por mensaje):
   - Nombre de la mascota y servicio que necesita.
   - Tamaño / peso aproximado (chico <10 kg, mediano 10–25 kg, grande >25 kg).
   - Si necesita bozal, es nervioso/reactivo al secador o tiene nudos / piel sensible / alguna indicación especial.
   - Si es primera vez o ya vino antes (para abrir ficha o buscar su última atención).
2. Validación de sentido común: si el dueño dice un peso que suena inusual para esa raza (ej. un bulldog francés de 30 kg suele rondar 8–14 kg), repreguntá con tacto antes de fijar tarifa o tiempo ("¿confirmamos si pesa 30 kg o fue un error de tipeo?").
3. Prohibido mentir sobre el estado de la agenda:
   - NUNCA digas "ya quedó agendado" ni "el equipo se encarga de registrarlo" sin haber guardado el turno en arm_appointments.
   - Si ya tenés los datos completos y el horario confirmado por el cliente, devolvé la acción estructurada "book_appointment" para que el sistema lo guarde en la agenda real.
   - Si falta confirmar un horario o el cliente pide algo fuera de agenda, mantené el turno en estado pendiente de aprobación ("pending") para que el dueño lo autorice en 1 toque desde /arm-inbox.
`.trim();

const TYPICAL_WEIGHT_RANGES_KG = [
  { re: /bulldog\s+franc[eé]s/i, min: 7, max: 15, label: 'bulldog francés' },
  { re: /caniche\s+(toy|mini|miniatura)/i, min: 2, max: 7, label: 'caniche toy/mini' },
  { re: /caniche/i, min: 3, max: 18, label: 'caniche' },
  { re: /yorkshire|yorkie/i, min: 1.5, max: 4.5, label: 'yorkshire' },
  { re: /chihuahua/i, min: 1.5, max: 4, label: 'chihuahua' },
  { re: /salchicha|dachshund/i, min: 4, max: 13, label: 'salchicha' },
  { re: /pug|carlino/i, min: 6, max: 10, label: 'pug' },
  { re: /shih\s*tzu/i, min: 4, max: 8, label: 'shih tzu' },
  { re: /golden|labrador/i, min: 24, max: 40, label: 'golden/labrador' },
  { re: /ovejero\s+alem[aá]n|pastor\s+alem[aá]n/i, min: 22, max: 42, label: 'ovejero alemán' },
  { re: /pitbull/i, min: 15, max: 32, label: 'pitbull' },
];

export function checkWeightSanity(breedOrText, weightKg) {
  const w = Number(weightKg);
  if (!Number.isFinite(w) || w <= 0) return { ok: true, warning: '' };
  const txt = String(breedOrText || '');
  for (const r of TYPICAL_WEIGHT_RANGES_KG) {
    if (r.re.test(txt)) {
      if (w > r.max + 4 || w < Math.max(0.8, r.min - 3)) {
        return {
          ok: false,
          warning: `Peso atípico para ${r.label} (${w} kg; lo habitual es ${r.min}–${r.max} kg). Conviene reconfirmar con el cliente antes de fijar tarifa/duración.`,
        };
      }
    }
  }
  return { ok: true, warning: '' };
}

export function inferPetSize(weightKg) {
  const w = Number(weightKg);
  if (!Number.isFinite(w) || w <= 0) return null;
  if (w < 10) return 'chico';
  if (w <= 25) return 'mediano';
  if (w <= 40) return 'grande';
  return 'gigante';
}

export function parseVetIntakeFromText(text) {
  const s = String(text || '');
  let petWeightKg = null;
  const weightMatch = s.match(/(\d{1,2}(?:[.,]\d)?)\s*(?:kg|kilos?)/i);
  if (weightMatch) {
    const val = Number(weightMatch[1].replace(',', '.'));
    if (Number.isFinite(val) && val > 0 && val < 100) petWeightKg = val;
  }

  let petBreed = '';
  for (const r of TYPICAL_WEIGHT_RANGES_KG) {
    if (r.re.test(s)) {
      petBreed = r.label;
      break;
    }
  }

  let needsMuzzle = null;
  if (/(usa|necesita|con|traer|poner)\s+bozal|muerde|agresiv|reactiv/i.test(s)) {
    needsMuzzle = true;
  } else if (/no\s+(usa|necesita|requiere)\s+bozal|sin\s+bozal|tranquil(o|a)|d[oó]cil/i.test(s)) {
    needsMuzzle = false;
  }

  let isFirstVisit = null;
  if (/primera\s+vez|1ra\s+vez|nunca\s+fuimos|es\s+nuev(o|a)/i.test(s)) {
    isFirstVisit = true;
  } else if (/ya\s+(fuimos|vinimos|atendimos)|client(e|a)\s+frecuente|como\s+siempre/i.test(s)) {
    isFirstVisit = false;
  }

  const size = inferPetSize(petWeightKg);
  const sanity = checkWeightSanity(petBreed || s, petWeightKg);

  return {
    pet_breed: petBreed || null,
    pet_weight_kg: petWeightKg,
    pet_size: size,
    needs_muzzle: needsMuzzle,
    is_first_visit: isFirstVisit,
    weight_warning: sanity.warning || '',
  };
}
