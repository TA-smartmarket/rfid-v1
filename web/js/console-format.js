// Konsol ringkas: satu baris per kejadian (spec 2026-12-11 bagian 5.1).
// Murni: tanpa DOM dan tanpa Date.now(); waktu dikirim pemanggil.
import { formatClock, formatKg, formatSignedKg } from './format.js';

const LEVEL_BY_EVENT = new Map([
  ...['ITEM_ADDED', 'ITEM_REMOVED', 'TARE_OK', 'CALIBRATION_OK'].map((e) => [e, 'ok']),
  ...['RFID_INVALID', 'RFID_BUSY', 'RFID_SCAN_UNVERIFIED', 'TAG_TIMEOUT', 'CAL_ABORTED',
    'REMOVAL_SCAN_NEEDED'].map((e) => [e, 'warn']),
  ...['WEIGHT_CHANGED_UNPAIRED', 'HX711_TIMEOUT', 'HX711_SATURATION', 'RFID_OFFLINE'].map((e) => [e, 'error']),
]);

// ok | warn | error | info
export function levelOf(event) {
  return LEVEL_BY_EVENT.get(event) ?? 'info';
}

const CAL_TEXT = {
  CAL_STARTED: 'langkah 1/3 · kosongkan platform',
  CAL_ZERO_OK: 'langkah 2/3 · taruh beban acuan',
  CAL_LOAD_OK: 'langkah 3/3 · ketik massa (g)',
  CAL_ABORTED: 'kalibrasi dibatalkan',
  CALIBRATION_OK: 'kalibrasi selesai',
};

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Detail singkat satu payload, mis. "04AB12CD · +0.250 kg → 0.250 kg".
export function payloadDetail(p) {
  const parts = [];
  if (CAL_TEXT[p.event]) parts.push(CAL_TEXT[p.event]);
  if (p.uid) parts.push(p.uid);
  if (p.event === 'REMOVAL_SCAN_NEEDED') parts.push('scan barang yang diangkat');
  if (p.match === 'weight') parts.push('berat cocok');
  else if (p.match === 'scan_after') parts.push('scan setelah angkat');
  else if (p.match === 'empty') parts.push('platform kosong');
  if (isNum(p.delta_g)) parts.push(`${formatSignedKg(p.delta_g)} → ${formatKg(p.weight_g)}`);
  else if (isNum(p.weight_g)) parts.push(formatKg(p.weight_g));
  else if (!CAL_TEXT[p.event]) parts.push('berat belum valid');
  if (p.event === 'TELEMETRY' || p.event === 'STATUS') {
    parts.push(p.stable ? 'stabil' : 'belum stabil');
    parts.push(p.tared ? 'tare ✓' : 'tare ✗');
    if (p.calibrated === false) parts.push('belum kalibrasi');
    if (p.hx711_online === false) parts.push('HX711 offline');
  }
  return parts.join(' · ');
}

// Satu baris konsol dari baris Serial.
// parsed: hasil parseLine(). echo: perintah yang dikirim dari web (parsed diabaikan).
// hidden: 'tx' (tidak pernah tampil), 'sensor' atau 'telemetry' (bisa disembunyikan), atau null.
// Mengembalikan null untuk baris kosong.
export function formatConsoleLine(text, parsed, atMs, { echo = false } = {}) {
  const time = formatClock(atMs);
  const base = { time, seq: '', head: '', body: '', level: 'info', hidden: null, json: null };
  if (echo) return { ...base, kind: 'echo', seq: '>', head: text.trim(), level: 'echo' };
  if (!parsed || parsed.kind === 'empty' || !text.trim()) return null;
  if (parsed.kind === 'payload') {
    const p = parsed.payload;
    return {
      ...base, kind: 'payload', seq: `#${p.seq}`, head: p.event, body: payloadDetail(p),
      level: levelOf(p.event), hidden: p.event === 'TELEMETRY' ? 'telemetry' : null,
      json: JSON.stringify(p, null, 2),
    };
  }
  if (parsed.kind === 'sensor') return { ...base, kind: 'sensor', body: text.trim(), level: 'muted', hidden: 'sensor' };
  if (text.startsWith('[TX-SIMULASI]')) return { ...base, kind: 'tx', body: text.trim(), hidden: 'tx' };
  if (parsed.kind === 'boot') return { ...base, kind: 'boot', body: text.trim(), level: 'sys' };
  if (parsed.kind === 'invalid') return { ...base, kind: 'invalid', body: text.trim(), level: 'warn' };
  // Penanda *** ... *** dari firmware dibuang agar konsol lebih mudah dibaca.
  return { ...base, kind: 'log', body: text.trim().replace(/^\*{3}\s*|\s*\*{3}$/g, '') };
}
