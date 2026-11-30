// Sesi uji: merekam sampel [SENSOR] dan penanda, lalu menghitung ringkasan.
// Murni: waktu dioper dari luar. Berbeda dengan sensor-state, objek sesi diubah
// di tempat, karena sesi 30 menit berisi ±1.800 sampel dan tidak perlu disalin
// setiap detik.

export const SESSION_TYPES = {
  'drift-kosong': { label: 'drift kosong', needsRef: false },
  'drift-berbeban': { label: 'drift berbeban', needsRef: true },
  akurasi: { label: 'akurasi beban', needsRef: true },
  noise: { label: 'noise diam', needsRef: false },
  bebas: { label: 'bebas', needsRef: false },
};

export const STOP_REASONS = new Set(['manual', 'durasi', 'terhenti']);

const isEmpty = (v) => v === null || v === undefined || v === '';
const isPositive = (v) => Number.isFinite(v) && v > 0;

// Mengembalikan pesan untuk ditampilkan di form, atau null jika konfigurasi sah.
// refG, factor, dan durationMs berupa angka atau kosong (null/undefined/'').
export function validateConfig({ name, type, refG, factor, durationMs }) {
  if (typeof name !== 'string' || name.trim() === '') return 'nama sesi wajib diisi';
  const info = SESSION_TYPES[type];
  if (!info) return 'jenis sesi tidak dikenal';
  if (isEmpty(refG)) {
    if (info.needsRef) return `beban acuan wajib diisi untuk ${info.label}`;
  } else if (!isPositive(refG)) {
    return 'beban acuan harus lebih dari 0 g';
  }
  if (!isEmpty(factor) && !(Number.isFinite(factor) && factor !== 0)) {
    return 'faktor harus angka selain 0';
  }
  if (!isEmpty(durationMs) && !isPositive(durationMs)) return 'durasi harus lebih dari 0';
  return null;
}

export function createSession({ id, name, type, refG, factor, durationMs, startedAt }) {
  const error = validateConfig({ name, type, refG, factor, durationMs });
  if (error) throw new Error(error);
  return {
    id,
    name: name.trim(),
    type,
    refG: isEmpty(refG) ? null : refG,
    factor: isEmpty(factor) ? null : factor,
    durationMs: isEmpty(durationMs) ? null : durationMs,
    startedAt,
    stoppedAt: null,
    stopReason: null,
    samples: [],   // { t, raw, weightG, noiseG, stable, scanPending }
    marks: [],     // penanda dari sensor-state: event, restart, tare, cal, putus, sambung
  };
}

export const isActive = (session) => session.stoppedAt === null;

// Sampel dan penanda sesudah sesi berhenti diabaikan; hasil boolean memberi tahu pemanggil.
export function addSample(session, { t, raw, weightG, noiseG, stable, scanPending }) {
  if (!isActive(session)) return false;
  session.samples.push({ t, raw, weightG, noiseG, stable, scanPending });
  return true;
}

export function addMark(session, mark) {
  if (!isActive(session)) return false;
  session.marks.push({ ...mark });
  return true;
}

export function shouldAutoStop(session, nowMs) {
  return isActive(session) && session.durationMs !== null &&
    nowMs - session.startedAt >= session.durationMs;
}

export function stopSession(session, { t, reason }) {
  if (!STOP_REASONS.has(reason)) throw new Error(`alasan berhenti tidak dikenal: ${reason}`);
  if (!isActive(session)) return false;
  session.stoppedAt = t;
  session.stopReason = reason;
  return true;
}

// ---------- Ringkasan ----------

const WINDOW_MS = 10000;          // Jendela awal/akhir untuk drift.
const MIN_WINDOW_SAMPLES = 5;
export const GAP_MS = 3000;       // Selang antarsampel di atas ini dianggap celah.
const SEGMENT_MARKS = new Set(['tare', 'cal', 'restart']);
const DRIFT_TYPES = new Set(['drift-kosong', 'drift-berbeban']);

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function sampleSd(xs) {
  if (xs.length < 2) return null;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

// Rata-rata akhir − rata-rata awal. points: [{ t, v }] berurutan waktu.
function windowDrift(points, start, end) {
  if (end - start < 2 * WINDOW_MS) return null;
  const first = points.filter((p) => p.t >= start && p.t < start + WINDOW_MS).map((p) => p.v);
  const last = points.filter((p) => p.t > end - WINDOW_MS && p.t <= end).map((p) => p.v);
  if (first.length < MIN_WINDOW_SAMPLES || last.length < MIN_WINDOW_SAMPLES) return null;
  return mean(last) - mean(first);
}

// Celah dihitung juga dari awal sesi ke sampel pertama dan dari sampel terakhir ke akhir.
function findGaps(samples, start, end) {
  const times = [start, ...samples.map((s) => s.t), end];
  const gaps = [];
  for (let i = 1; i < times.length; i++) {
    const d = times[i] - times[i - 1];
    if (d > GAP_MS) gaps.push(d);
  }
  return gaps;
}

export function summarize(session) {
  const { samples, marks, startedAt } = session;
  const end = session.stoppedAt ?? samples.at(-1)?.t ?? startedAt;

  // Segmen berat: berat dinolkan ulang oleh TARE/CAL/restart, jadi statistik berat
  // dimulai dari penanda terakhir. Raw tidak terpengaruh dan memakai seluruh sesi.
  const segmentStartT = marks
    .filter((m) => SEGMENT_MARKS.has(m.kind))
    .reduce((t, m) => Math.max(t, m.t), startedAt);

  const valid = samples.filter((s) => Number.isFinite(s.weightG));
  const segment = valid.filter((s) => s.t >= segmentStartT);
  const weights = segment.map((s) => s.weightG);
  const weightDrift = windowDrift(segment.map((s) => ({ t: s.t, v: s.weightG })), segmentStartT, end);
  const segmentMin = (end - segmentStartT) / 60000;

  const rawPoints = samples.filter((s) => Number.isFinite(s.raw)).map((s) => ({ t: s.t, v: s.raw }));
  const rawDrift = windowDrift(rawPoints, startedAt, end);

  const noise = samples.map((s) => s.noiseG).filter(Number.isFinite);

  let accuracy = null;
  if (session.refG !== null) {
    const stableWeights = segment.filter((s) => s.stable).map((s) => s.weightG);
    const meanG = mean(stableWeights);
    const errorG = meanG === null ? null : meanG - session.refG;
    accuracy = {
      n: stableWeights.length,
      meanG,
      errorG,
      errorPct: errorG === null ? null : (errorG / session.refG) * 100,
    };
  }

  const events = {};
  for (const m of marks) {
    if (m.kind === 'event') events[m.event] = (events[m.event] ?? 0) + 1;
  }

  const warnings = [];
  const count = (kind) => marks.filter((m) => m.kind === kind).length;
  if (count('restart')) warnings.push({ code: 'restart', detail: `esp restart ${count('restart')}×` });
  if (events.HX711_SATURATION) warnings.push({ code: 'saturasi', detail: `saturasi hx711 ${events.HX711_SATURATION}×` });
  if (events.HX711_TIMEOUT) warnings.push({ code: 'timeout', detail: `timeout hx711 ${events.HX711_TIMEOUT}×` });
  const gaps = findGaps(samples, startedAt, end);
  if (gaps.length) {
    warnings.push({
      code: 'celah',
      detail: `${gaps.length} celah data, terpanjang ${Math.round(Math.max(...gaps) / 1000)} dtk`,
    });
  }
  if (count('tare')) warnings.push({ code: 'tare-di-tengah', detail: 'tare di tengah sesi; berat dihitung dari tare terakhir' });
  if (count('cal')) warnings.push({ code: 'cal-di-tengah', detail: 'kalibrasi di tengah sesi; berat dihitung dari kalibrasi terakhir' });
  if (session.stopReason === 'terhenti') warnings.push({ code: 'terhenti', detail: 'sesi terhenti karena tab ditutup' });
  if (weightDrift === null || rawDrift === null) {
    warnings.push({ code: 'sampel-kurang', detail: 'data kurang untuk menghitung drift (butuh ≥ 20 dtk dan ≥ 5 sampel per jendela 10 dtk)' });
  }
  if (DRIFT_TYPES.has(session.type) && events.WEIGHT_CHANGED_UNPAIRED) {
    warnings.push({ code: 'event-palsu', detail: `${events.WEIGHT_CHANGED_UNPAIRED} perubahan berat tanpa scan` });
  }

  return {
    durationS: (end - startedAt) / 1000,
    samples: samples.length,
    validPct: samples.length ? (valid.length / samples.length) * 100 : null,
    stablePct: valid.length ? (valid.filter((s) => s.stable).length / valid.length) * 100 : null,
    segmentStartT,
    weight: {
      n: weights.length,
      mean: mean(weights),
      sd: sampleSd(weights),
      min: weights.length ? Math.min(...weights) : null,
      max: weights.length ? Math.max(...weights) : null,
      driftG: weightDrift,
      driftGPerMin: weightDrift === null || segmentMin <= 0 ? null : weightDrift / segmentMin,
    },
    raw: {
      n: rawPoints.length,
      driftCounts: rawDrift,
      driftG: rawDrift === null || session.factor === null ? null : rawDrift / session.factor,
    },
    noise: {
      n: noise.length,
      mean: mean(noise),
      max: noise.length ? Math.max(...noise) : null,
    },
    accuracy,
    events,
    warnings,
  };
}
