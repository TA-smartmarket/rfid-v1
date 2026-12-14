import test from 'node:test';
import assert from 'node:assert/strict';
import { formatConsoleLine, levelOf, payloadDetail } from '../js/console-format.js';
import { parseLine } from '../js/protocol.js';
import { formatClock } from '../js/format.js';

const T = new Date(2026, 11, 11, 13, 5, 21).getTime();
const base = {
  device_id: 'TROLLEY_SENSOR_01', seq: 147, uptime_ms: 711229, uid: null, weight_g: 0, delta_g: null,
  stable: true, calibrated: true, tared: true, hx711_online: true,
  simulated: true, delivered: false, transport: 'serial_placeholder',
};
const json = (fields) => JSON.stringify({ ...base, ...fields });
const fmt = (line) => formatConsoleLine(line, parseLine(line), T);

test('console-format: payload jadi satu baris waktu · #seq · EVENT · detail', () => {
  const r = fmt(json({ event: 'ITEM_ADDED', seq: 149, uid: '04AB12CD', weight_g: 250, delta_g: 250 }));
  assert.equal(r.kind, 'payload');
  assert.equal(r.time, formatClock(T));
  assert.deepEqual([r.seq, r.head, r.level, r.hidden], ['#149', 'ITEM_ADDED', 'ok', null]);
  assert.equal(r.body, '04AB12CD · +0.250 kg → 0.250 kg');
  assert.equal(JSON.parse(r.json).uid, '04AB12CD');
});

test('console-format: TELEMETRY ringkas dan dapat disembunyikan', () => {
  const r = fmt(json({ event: 'TELEMETRY' }));
  assert.equal(r.body, '0.000 kg · stabil · tare ✓');
  assert.equal(r.hidden, 'telemetry');
  const off = fmt(json({ event: 'STATUS', weight_g: null, stable: false, tared: false, calibrated: false, hx711_online: false }));
  assert.equal(off.body, 'berat belum valid · belum stabil · tare ✗ · belum kalibrasi · HX711 offline');
  assert.equal(off.hidden, null);
});

test('console-format: level warna per event', () => {
  for (const e of ['ITEM_ADDED', 'ITEM_REMOVED', 'TARE_OK', 'CALIBRATION_OK']) assert.equal(levelOf(e), 'ok');
  for (const e of ['RFID_INVALID', 'RFID_BUSY', 'RFID_SCAN_UNVERIFIED', 'TAG_TIMEOUT', 'CAL_ABORTED', 'REMOVAL_SCAN_NEEDED']) {
    assert.equal(levelOf(e), 'warn');
  }
  for (const e of ['WEIGHT_CHANGED_UNPAIRED', 'HX711_TIMEOUT', 'HX711_SATURATION', 'RFID_OFFLINE']) assert.equal(levelOf(e), 'error');
  for (const e of ['RFID_SCAN', 'TELEMETRY', 'STATUS', 'PONG', 'CAL_STARTED']) assert.equal(levelOf(e), 'info');
});

test('console-format: event wizard menyebut langkahnya', () => {
  const wiz = (event) => payloadDetail({ ...base, event, weight_g: null, tared: false });
  assert.equal(wiz('CAL_STARTED'), 'langkah 1/3 · kosongkan platform');
  assert.equal(wiz('CAL_ZERO_OK'), 'langkah 2/3 · taruh beban acuan');
  assert.equal(wiz('CAL_LOAD_OK'), 'langkah 3/3 · ketik massa (g)');
  assert.equal(wiz('CAL_ABORTED'), 'kalibrasi dibatalkan');
  assert.equal(payloadDetail({ ...base, event: 'WEIGHT_CHANGED_UNPAIRED', weight_g: -100, delta_g: -100 }),
    '−0.100 kg → -0.100 kg');
});

test('console-format: [TX-SIMULASI] selalu tersembunyi, [SENSOR] dapat disembunyikan', () => {
  const tx = fmt('[TX-SIMULASI] Data sudah ditransfer ke ESP utama (SIMULASI; hanya Serial Monitor).');
  assert.equal(tx.hidden, 'tx');
  const s = fmt('[SENSOR] raw=227589, sampel=10/10, berat=0.174 kg, noise_pp=0.002 kg, stabil=ya, scan_pending=tidak');
  assert.deepEqual([s.kind, s.hidden, s.level], ['sensor', 'sensor', 'muted']);
});

test('console-format: log, banner boot, JSON rusak, baris kosong, gema perintah', () => {
  const log = fmt('*** [TARE OK] Offset=227589 counts. Tunggu pembacaan stabil lagi. ***');
  assert.deepEqual([log.kind, log.level, log.seq, log.head], ['log', 'info', '', '']);
  assert.equal(log.body, '[TARE OK] Offset=227589 counts. Tunggu pembacaan stabil lagi.');
  assert.equal(fmt('SMART MARKET - RC522 + HX711 - satu ESP32').level, 'sys');
  assert.equal(fmt('{"event":').level, 'warn');
  assert.equal(fmt('   '), null);
  const echo = formatConsoleLine(' T ', null, T, { echo: true });
  assert.deepEqual([echo.kind, echo.seq, echo.head, echo.hidden], ['echo', '>', 'T', null]);
});

test('console-format: keluar berat cocok dan minta scan', () => {
  const removed = fmt(json({ event: 'ITEM_REMOVED', uid: '14C03ECE', weight_g: 215.6, delta_g: -377.8, match: 'weight' }));
  assert.equal(removed.body, '14C03ECE · berat cocok · −0.378 kg → 0.216 kg');
  const after = fmt(json({ event: 'ITEM_REMOVED', uid: '10111213', weight_g: 95, delta_g: -85, match: 'scan_after' }));
  assert.match(after.body, /^10111213 · scan setelah angkat · /);
  const ask = fmt(json({ event: 'REMOVAL_SCAN_NEEDED', weight_g: 95, delta_g: -85, match: null }));
  assert.equal(ask.level, 'warn');
  assert.equal(ask.body, 'scan barang yang diangkat · −0.085 kg → 0.095 kg');
});
