// State sensor untuk monitor.html, disusun dari keluaran parseLine().
// Murni: waktu (`nowMs`) dioper dari luar, state lama tidak diubah.
// Setiap pemanggilan mengembalikan state baru dan daftar penanda (`marks`)
// untuk grafik dan sesi uji.

import { detectUptimeRollback, parseCalibrationFactor } from '../protocol.js';

// Payload rutin; tidak dicatat sebagai event.
const ROUTINE_EVENTS = new Set(['TELEMETRY', 'STATUS', 'PONG']);
// Event yang membuat firmware membatalkan atau menyelesaikan scan yang menunggu.
// WEIGHT_CHANGED_UNPAIRED menutup permintaan scan barang keluar (mode scan-out).
const PENDING_END_EVENTS = new Set([
  'ITEM_ADDED', 'ITEM_REMOVED', 'TAG_TIMEOUT', 'HX711_SATURATION', 'HX711_TIMEOUT',
  'WEIGHT_CHANGED_UNPAIRED',
]);
const FAULT_BY_EVENT = { HX711_SATURATION: 'saturation', HX711_TIMEOUT: 'timeout' };
// Log firmware yang menandakan HX711 kembali mengirim sampel normal.
const FAULT_CLEAR_LOGS = ['[HX711] Pulih dari saturasi', '[HX711] Sampel diterima.'];

export function createSensorState() {
  return {
    connection: 'offline',     // 'online' | 'connecting' | 'offline'
    raw: null,
    weightG: null,
    noiseG: null,
    stable: false,
    scanPending: false,
    lastSensorAt: null,
    calibrated: null,          // null = belum ada payload sejak halaman dibuka
    tared: null,
    hxOnline: null,
    deviceId: null,
    lastUptimeMs: null,
    fault: null,               // null | 'saturation' | 'timeout'
    pending: null,             // { uid, startedAt }
    lastEvent: null,           // { event, uid, deltaG, at }
    factor: null,              // counts/g dari log [CAL OK]
  };
}

// Status dari sources/*.js ('connected', 'connecting', 'disconnected', 'error').
export function toConnection(sourceStatus) {
  if (sourceStatus === 'connected') return 'online';
  if (sourceStatus === 'connecting') return 'connecting';
  return 'offline';
}

export function setConnection(state, status, nowMs) {
  if (status === state.connection) return { state, marks: [] };
  const marks = [];
  if (status === 'online') marks.push({ kind: 'sambung', t: nowMs });
  else if (state.connection === 'online') marks.push({ kind: 'putus', t: nowMs });
  return { state: { ...state, connection: status }, marks };
}

function markRestart(s, marks, nowMs) {
  marks.push({ kind: 'restart', t: nowMs });
  s.tared = false;
  s.weightG = null;
  s.noiseG = null;
  s.stable = false;
  s.scanPending = false;
  s.pending = null;
  s.fault = null;
}

function applySensor(s, sensor, nowMs) {
  s.raw = sensor.raw;
  s.weightG = sensor.weightG;
  s.noiseG = sensor.noiseG;
  s.stable = sensor.stable;
  s.scanPending = sensor.scanPending;
  s.lastSensorAt = nowMs;
  // scan_pending di [SENSOR] hanya untuk scan yang menunggu berat, bukan permintaan scan keluar.
  if (!sensor.scanPending && s.pending?.mode !== 'scan-out') s.pending = null;
}

function applyPayload(s, p, marks, nowMs) {
  if (detectUptimeRollback(s.lastUptimeMs, p.uptime_ms)) markRestart(s, marks, nowMs);
  s.deviceId = p.device_id;
  if (typeof p.uptime_ms === 'number') s.lastUptimeMs = p.uptime_ms;
  if (typeof p.calibrated === 'boolean') s.calibrated = p.calibrated;
  if (typeof p.tared === 'boolean') s.tared = p.tared;
  if (typeof p.hx711_online === 'boolean') s.hxOnline = p.hx711_online;

  const { event } = p;
  if (ROUTINE_EVENTS.has(event)) return;
  const uid = p.uid ?? null;
  const deltaG = p.delta_g ?? null;
  s.lastEvent = { event, uid, deltaG, at: nowMs };
  marks.push({
    kind: 'event', t: nowMs, event, uid, deltaG,
    weightG: p.weight_g ?? null, seq: p.seq, uptimeMs: p.uptime_ms ?? null,
  });

  if (event === 'RFID_SCAN') s.pending = { uid, startedAt: nowMs };
  else if (event === 'REMOVAL_SCAN_NEEDED') s.pending = { uid: null, mode: 'scan-out', startedAt: nowMs };
  else if (PENDING_END_EVENTS.has(event)) s.pending = null;
  if (FAULT_BY_EVENT[event]) s.fault = FAULT_BY_EVENT[event];
  if (event === 'TARE_OK') marks.push({ kind: 'tare', t: nowMs });
  if (event === 'CALIBRATION_OK') marks.push({ kind: 'cal', t: nowMs });
}

function applyLog(s, line) {
  const factor = parseCalibrationFactor(line);
  if (factor !== null) s.factor = factor;
  if (FAULT_CLEAR_LOGS.some((prefix) => line.startsWith(prefix))) s.fault = null;
}

// Riwayat bridge (REPLAY_START..REPLAY_END) tidak membawa waktu asli. State disusun
// ulang dari riwayat; pemanggil membuang penanda selama replay. Faktor tidak ada di
// riwayat (hanya payload dan banner), jadi nilai lama dipertahankan.
export function beginReplay(state) {
  return { ...createSensorState(), connection: state.connection, factor: state.factor };
}

// Waktu event dari riwayat tidak diketahui (at: null). Scan yang menunggu juga tidak
// punya waktu mulai yang benar, jadi tidak ditampilkan sebagai hitung mundur.
export function endReplay(state) {
  return {
    ...state,
    lastEvent: state.lastEvent && { ...state.lastEvent, at: null },
    pending: null,
  };
}

// parsed: keluaran parseLine() dari protocol.js.
export function applyLine(state, parsed, nowMs) {
  const s = { ...state };
  const marks = [];
  switch (parsed.kind) {
    case 'sensor':
      applySensor(s, parsed.sensor, nowMs);
      break;
    case 'payload':
      applyPayload(s, parsed.payload, marks, nowMs);
      break;
    case 'boot':
      markRestart(s, marks, nowMs);
      // Payload pertama sesudah boot pasti ber-uptime kecil; jangan dihitung restart kedua.
      s.lastUptimeMs = null;
      break;
    case 'log':
      applyLog(s, parsed.line);
      break;
    default:
      return { state, marks };   // 'empty' dan 'invalid' tidak mengubah apa pun.
  }
  return { state: s, marks };
}
