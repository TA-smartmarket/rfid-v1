// Pemetaan state dan penanda sensor ke tampilan monitor: chip status, baris log,
// dan penanda grafik. Murni, tanpa DOM.

export const STALE_MS = 3000;   // [SENSOR] datang tiap 1 dtk.

const ink = '--text-on-accent';
export const MONITOR_MARKERS = {
  ITEM_ADDED: { glyph: '+', role: '--status-ok', ink, label: 'barang masuk' },
  ITEM_REMOVED: { glyph: '−', role: '--status-warn', ink, label: 'barang keluar' },
  WEIGHT_CHANGED_UNPAIRED: { glyph: '!', role: '--status-danger', ink, label: 'berubah tanpa scan' },
  REMOVAL_SCAN_NEEDED: { glyph: '?', role: '--status-warn', ink, label: 'minta scan' },
  TARE: { glyph: 'T', role: '--status-info', ink, label: 'tare' },
  CAL: { glyph: 'C', role: '--status-info', ink, label: 'kalibrasi' },
  SATURATION: { glyph: 'S', role: '--status-danger', ink, label: 'saturasi hx711' },
  HX_TIMEOUT: { glyph: 'X', role: '--status-danger', ink, label: 'timeout hx711' },
  RESTART: { glyph: 'R', role: '--status-warn', ink, label: 'restart esp32' },
  OFFLINE: { glyph: '·', role: '--text-muted', ink, label: 'sumber putus' },
};

const ITEM_EVENTS = new Set(['ITEM_ADDED', 'ITEM_REMOVED', 'WEIGHT_CHANGED_UNPAIRED']);
const EVENT_MARKER = { HX711_SATURATION: 'SATURATION', HX711_TIMEOUT: 'HX_TIMEOUT' };
const MARK_MARKER = { tare: 'TARE', cal: 'CAL', restart: 'RESTART', putus: 'OFFLINE' };

export function formatSignedG(g) {
  if (!Number.isFinite(g)) return '—';
  const text = Math.abs(g).toFixed(1);
  if (text === '0.0') return '0.0 g';
  return `${g < 0 ? '−' : '+'}${text} g`;
}

// Penanda grafik dari satu mark sensor-state; null bila tidak digambar.
// TARE_OK/CALIBRATION_OK sudah diwakili mark `tare`/`cal`, jadi event-nya dilewati.
// labelUid(uid) boleh mengganti UID dengan nama produk.
export function markToChartEvent(mark, labelUid = (uid) => uid) {
  if (mark.kind === 'event') {
    if (ITEM_EVENTS.has(mark.event)) {
      const who = mark.uid ? labelUid(mark.uid) : 'tanpa tag';
      return { type: mark.event, text: `${who} ${formatSignedG(mark.deltaG)}` };
    }
    if (mark.event === 'REMOVAL_SCAN_NEEDED') {
      return { type: mark.event, text: `${formatSignedG(mark.deltaG)} · scan` };
    }
    const type = EVENT_MARKER[mark.event];
    return type ? { type, text: '' } : null;
  }
  const type = MARK_MARKER[mark.kind];
  return type ? { type, text: mark.kind === 'restart' ? 'tare perlu diulang' : '' } : null;
}

// Data tiga grafik untuk satu sesi tersimpan. Garis diputus (titik null) pada penanda
// `putus` dan pada selang antarsampel > gapMs, sama dengan aturan peringatan `celah`.
export function sessionChartData(session, gapMs, labelUid = undefined) {
  const items = [
    ...session.samples.map((s) => ({ t: s.t, sample: s })),
    ...session.marks.filter((m) => m.kind === 'putus').map((m) => ({ t: m.t, sample: null })),
  ].sort((a, b) => a.t - b.t);
  const series = { weight: [], raw: [], noise: [] };
  const push = (t, s) => {
    series.weight.push({ t, g: s ? s.weightG : null });
    series.raw.push({ t, g: s ? s.raw : null });
    series.noise.push({ t, g: s ? s.noiseG : null });
  };
  let prevT = null;
  for (const item of items) {
    if (item.sample === null) {
      push(item.t, null);
      continue;
    }
    if (prevT !== null && item.t - prevT > gapMs) push((prevT + item.t) / 2, null);
    push(item.t, item.sample);
    prevT = item.t;
  }
  const events = [];
  for (const m of session.marks) {
    const e = markToChartEvent(m, labelUid);
    if (e) events.push({ ...e, t: m.t });
  }
  const end = session.stoppedAt ?? session.samples.at(-1)?.t ?? session.startedAt;
  // setRange butuh rentang > 0; sesi tanpa sampel tetap diberi 1 detik.
  return { series, events, range: { start: session.startedAt, end: Math.max(end, session.startedAt + 1000) } };
}

const EVENT_LEVEL = {
  ITEM_ADDED: 'ok', ITEM_REMOVED: 'ok', TARE_OK: 'ok', CALIBRATION_OK: 'ok', RFID_SCAN: 'info',
  WEIGHT_CHANGED_UNPAIRED: 'warn', TAG_TIMEOUT: 'warn', RFID_BUSY: 'warn', RFID_SCAN_UNVERIFIED: 'warn',
  RFID_INVALID: 'warn', REMOVAL_SCAN_NEEDED: 'warn', HX711_SATURATION: 'danger', HX711_TIMEOUT: 'danger', RFID_OFFLINE: 'danger',
};
const EVENT_GLYPH = {
  ITEM_ADDED: '+', ITEM_REMOVED: '−', WEIGHT_CHANGED_UNPAIRED: '!', TARE_OK: 'T', CALIBRATION_OK: 'C',
  HX711_SATURATION: 'S', HX711_TIMEOUT: 'X', RFID_SCAN: '→', RFID_BUSY: '✕', TAG_TIMEOUT: '✕',
  REMOVAL_SCAN_NEEDED: '?',
};

// Baris log event; null untuk mark yang sudah terwakili baris lain.
export function describeMark(mark) {
  switch (mark.kind) {
    case 'event': {
      const parts = [mark.event];
      if (mark.uid) parts.push(mark.uid);
      if (mark.deltaG !== null && mark.deltaG !== undefined) parts.push(formatSignedG(mark.deltaG));
      return { glyph: EVENT_GLYPH[mark.event] ?? '·', level: EVENT_LEVEL[mark.event] ?? 'info', text: parts.join(' · ') };
    }
    case 'restart': return { glyph: 'R', level: 'warn', text: 'restart esp32 · tare perlu diulang' };
    case 'putus': return { glyph: '·', level: 'warn', text: 'sumber putus' };
    case 'sambung': return { glyph: '✓', level: 'info', text: 'sumber tersambung' };
    default: return null;   // tare, cal: sudah tercatat sebagai TARE_OK/CALIBRATION_OK.
  }
}

function stableChip(s) {
  if (s.weightG === null) return { value: 'belum valid', tone: 'warn' };
  return s.stable ? { value: 'ya', tone: 'ok' } : { value: 'tidak', tone: 'warn' };
}

function flagChip(flag, yes, no) {
  if (flag === null) return { value: '—', tone: 'idle' };
  return flag ? { value: yes, tone: 'ok' } : { value: no, tone: 'danger' };
}

function hxChip(s) {
  if (s.fault === 'saturation') return { value: 'saturasi', tone: 'danger' };
  if (s.fault === 'timeout') return { value: 'timeout', tone: 'danger' };
  return flagChip(s.hxOnline, 'ok', 'offline');
}

// stale: data tidak lagi segar, chip ditampilkan redup tanpa mengubah nilainya.
export function chipStates(state, nowMs) {
  const stale = state.connection !== 'online' || state.lastSensorAt === null
    || nowMs - state.lastSensorAt > STALE_MS;
  return {
    stale,
    chips: [
      { key: 'stable', label: 'STABIL', ...stableChip(state) },
      { key: 'calibrated', label: 'KALIBRASI', ...flagChip(state.calibrated, 'ada', 'belum') },
      { key: 'tared', label: 'TARE', ...flagChip(state.tared, 'ok', 'belum') },
      { key: 'hx711', label: 'HX711', ...hxChip(state) },
    ],
  };
}
