import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLine } from '../js/protocol.js';
import {
  createSensorState, applyLine, setConnection, toConnection, beginReplay, endReplay,
} from '../js/monitor/sensor-state.js';

// Payload dengan format sendToServerPlaceholder() di src/main.cpp.
function payload(event, fields = {}) {
  return JSON.stringify({
    device_id: 'TROLLEY_SENSOR_01', seq: 1, uptime_ms: 10000, event, uid: null,
    weight_g: 0, delta_g: null, stable: true, calibrated: true, tared: true,
    hx711_online: true, simulated: true, delivered: false, transport: 'serial_placeholder',
    ...fields,
  });
}

// Menjalankan beberapa baris berurutan; kembalikan state akhir dan semua penanda.
function run(lines, state = createSensorState(), startMs = 0) {
  const marks = [];
  let t = startMs;
  for (const line of lines) {
    t += 100;
    const r = applyLine(state, parseLine(line), t);
    state = r.state;
    marks.push(...r.marks);
  }
  return { state, marks };
}

const SENSOR_STABLE = '[SENSOR] raw=227589, sampel=10/10, berat=0.174 kg, noise_pp=0.002 kg, stabil=ya, scan_pending=tidak';
const SENSOR_PENDING = '[SENSOR] raw=227589, sampel=10/10, berat=0.174 kg, noise_pp=0.002 kg, stabil=ya, scan_pending=ya';
const kinds = (marks) => marks.map((m) => m.kind);

test('baris [SENSOR] mengisi raw, berat, noise, stabil, dan waktunya', () => {
  const r = applyLine(createSensorState(), parseLine(SENSOR_STABLE), 1234);
  assert.equal(r.state.raw, 227589);
  assert.equal(r.state.weightG, 174);
  assert.equal(r.state.noiseG, 2);
  assert.equal(r.state.stable, true);
  assert.equal(r.state.scanPending, false);
  assert.equal(r.state.lastSensorAt, 1234);
  assert.deepEqual(r.marks, []);
});

test('berat belum valid menjadi null', () => {
  const { state } = run(['[SENSOR] raw=315925, sampel=10/10, berat=belum valid, stabil=tidak, scan_pending=tidak']);
  assert.equal(state.raw, 315925);
  assert.equal(state.weightG, null);
  assert.equal(state.noiseG, null);
});

test('payload mengisi status perangkat; TELEMETRY tidak menjadi event', () => {
  const { state, marks } = run([payload('TELEMETRY', { calibrated: true, tared: false, hx711_online: true, uptime_ms: 7000 })]);
  assert.equal(state.deviceId, 'TROLLEY_SENSOR_01');
  assert.equal(state.calibrated, true);
  assert.equal(state.tared, false);
  assert.equal(state.hxOnline, true);
  assert.equal(state.lastUptimeMs, 7000);
  assert.equal(state.lastEvent, null);
  assert.deepEqual(marks, []);
});

test('STATUS dan PONG juga tidak menjadi event', () => {
  const { marks } = run([payload('STATUS'), payload('PONG', { seq: 2 })]);
  assert.deepEqual(marks, []);
});

test('RFID_SCAN membuat pending; ITEM_ADDED menyelesaikannya dan tercatat sebagai event', () => {
  const { state, marks } = run([
    payload('RFID_SCAN', { uid: '04AB12CD', seq: 1 }),
    SENSOR_PENDING,
    payload('ITEM_ADDED', { uid: '04AB12CD', seq: 2, uptime_ms: 12000, weight_g: 250, delta_g: 250 }),
  ]);
  assert.equal(state.pending, null);
  assert.deepEqual(state.lastEvent, { event: 'ITEM_ADDED', uid: '04AB12CD', deltaG: 250, at: 300 });
  assert.deepEqual(marks[1], {
    kind: 'event', t: 300, event: 'ITEM_ADDED', uid: '04AB12CD', deltaG: 250,
    weightG: 250, seq: 2, uptimeMs: 12000,
  });
  assert.deepEqual(kinds(marks), ['event', 'event']);
});

test('pending tetap ada selama [SENSOR] scan_pending=ya', () => {
  const { state } = run([payload('RFID_SCAN', { uid: 'AA11' }), SENSOR_PENDING, SENSOR_PENDING]);
  assert.deepEqual(state.pending, { uid: 'AA11', startedAt: 100 });
});

for (const event of ['ITEM_REMOVED', 'TAG_TIMEOUT', 'HX711_SATURATION', 'HX711_TIMEOUT']) {
  test(`pending dibatalkan oleh ${event}`, () => {
    const { state } = run([payload('RFID_SCAN', { uid: 'AA11' }), payload(event, { uid: 'AA11', seq: 2, delta_g: event === 'ITEM_REMOVED' ? -100 : null })]);
    assert.equal(state.pending, null);
  });
}

test('pending dibatalkan oleh [SENSOR] scan_pending=tidak', () => {
  const { state } = run([payload('RFID_SCAN', { uid: 'AA11' }), SENSOR_STABLE]);
  assert.equal(state.pending, null);
});

test('RFID_BUSY tidak mengganti pending pertama', () => {
  const { state } = run([payload('RFID_SCAN', { uid: 'AA11' }), payload('RFID_BUSY', { uid: 'BB22', seq: 2 })]);
  assert.equal(state.pending.uid, 'AA11');
  assert.equal(state.lastEvent.event, 'RFID_BUSY');
});

test('saturasi dibuat oleh event dan dipulihkan oleh log firmware', () => {
  let { state } = run([payload('HX711_SATURATION')]);
  assert.equal(state.fault, 'saturation');
  ({ state } = run(['[HX711] Pulih dari saturasi. Kosongkan platform lalu TARE.'], state));
  assert.equal(state.fault, null);
});

test('timeout HX711 dibuat oleh event dan dipulihkan oleh log Sampel diterima', () => {
  let { state } = run([payload('HX711_TIMEOUT')]);
  assert.equal(state.fault, 'timeout');
  ({ state } = run(['[HX711] Sampel diterima.'], state));
  assert.equal(state.fault, null);
});

test('log lain tidak memulihkan fault', () => {
  const { state } = run([payload('HX711_SATURATION'), '[HX711] SATURASI (raw=8388607). Cek wiring A+/A-/E+/E-/GND dan beban; setelah pulih, TARE ulang.']);
  assert.equal(state.fault, 'saturation');
});

test('banner boot: penanda restart, TARE batal, pending dan fault dihapus', () => {
  const { state, marks } = run([
    payload('HX711_SATURATION', { seq: 1 }),
    payload('RFID_SCAN', { uid: 'AA11', seq: 2 }),
    SENSOR_PENDING,
    'SMART MARKET - RC522 + HX711 - satu ESP32',
  ]);
  assert.deepEqual(kinds(marks), ['event', 'event', 'restart']);
  assert.equal(state.tared, false);
  assert.equal(state.weightG, null);
  assert.equal(state.pending, null);
  assert.equal(state.fault, null);
});

test('banner boot lalu payload uptime kecil hanya satu restart', () => {
  const { marks } = run([
    payload('TELEMETRY', { uptime_ms: 60000 }),
    'SMART MARKET - RC522 + HX711 - satu ESP32',
    payload('TELEMETRY', { seq: 1, uptime_ms: 5000 }),
  ]);
  assert.deepEqual(kinds(marks), ['restart']);
});

test('uptime mundur tanpa banner tetap terdeteksi restart', () => {
  const { state, marks } = run([
    payload('TELEMETRY', { uptime_ms: 60000 }),
    payload('TELEMETRY', { seq: 1, uptime_ms: 5000, tared: false }),
  ]);
  assert.deepEqual(kinds(marks), ['restart']);
  assert.equal(state.lastUptimeMs, 5000);
  assert.equal(state.tared, false);
});

test('TARE_OK dan CALIBRATION_OK menghasilkan event dan penanda segmen', () => {
  const { marks } = run([payload('TARE_OK'), payload('CALIBRATION_OK', { seq: 2 })]);
  assert.deepEqual(kinds(marks), ['event', 'tare', 'event', 'cal']);
  assert.equal(marks[0].event, 'TARE_OK');
  assert.equal(marks[2].event, 'CALIBRATION_OK');
});

test('faktor diambil dari log [CAL OK] dan bertahan setelah baris lain', () => {
  const { state } = run([
    '*** [CAL OK] Faktor=-483.690000 counts/g; tersimpan=ya ***',
    SENSOR_STABLE,
    '[TX-SIMULASI] Data sudah ditransfer ke ESP utama (SIMULASI; hanya Serial Monitor).',
  ]);
  assert.equal(state.factor, -483.69);
});

test('baris kosong dan JSON rusak tidak mengubah state', () => {
  const before = createSensorState();
  for (const line of ['   ', '{"device_id":']) {
    const r = applyLine(before, parseLine(line), 100);
    assert.equal(r.state, before);
    assert.deepEqual(r.marks, []);
  }
});

test('applyLine tidak mengubah state masukan', () => {
  const before = createSensorState();
  const snapshot = structuredClone(before);
  applyLine(before, parseLine(SENSOR_STABLE), 100);
  applyLine(before, parseLine(payload('RFID_SCAN', { uid: 'AA11' })), 200);
  assert.deepEqual(before, snapshot);
});

test('setConnection: sambung dan putus hanya saat status berubah', () => {
  let s = createSensorState();
  let r = setConnection(s, 'connecting', 10);
  assert.deepEqual(r.marks, []);
  r = setConnection(r.state, 'online', 20);
  assert.deepEqual(r.marks, [{ kind: 'sambung', t: 20 }]);
  assert.deepEqual(setConnection(r.state, 'online', 25).marks, []);
  r = setConnection(r.state, 'connecting', 30);
  assert.deepEqual(r.marks, [{ kind: 'putus', t: 30 }]);
  r = setConnection(r.state, 'offline', 40);
  assert.deepEqual(r.marks, []);
  assert.equal(r.state.connection, 'offline');
});

test('toConnection memetakan status sumber data', () => {
  assert.equal(toConnection('connected'), 'online');
  assert.equal(toConnection('connecting'), 'connecting');
  assert.equal(toConnection('disconnected'), 'offline');
  assert.equal(toConnection('error'), 'offline');
});

test('replay bridge: state disusun ulang dari riwayat, faktor dan koneksi dipertahankan', () => {
  let state = run(['*** [CAL OK] Faktor=-483.690000 counts/g; tersimpan=ya ***', payload('STATUS', { uptime_ms: 90000 })]).state;
  state = setConnection(state, 'online', 0).state;
  state = beginReplay(state);
  assert.equal(state.factor, -483.69);
  assert.equal(state.connection, 'online');
  assert.equal(state.lastUptimeMs, null);
  // Riwayat dimulai dari uptime kecil; tanpa beginReplay ini terbaca sebagai restart.
  const r = run([
    payload('TARE_OK', { uptime_ms: 5000 }),
    payload('RFID_SCAN', { uid: 'AA01', uptime_ms: 6000 }),
    payload('ITEM_ADDED', { uid: 'AA01', delta_g: 250, uptime_ms: 8000 }),
    payload('RFID_SCAN', { uid: 'BB02', uptime_ms: 9000 }),
    SENSOR_PENDING,
  ], state, 1000);
  assert.ok(!r.marks.some((m) => m.kind === 'restart'));
  const after = endReplay(r.state);
  assert.equal(after.tared, true);
  assert.equal(after.lastUptimeMs, 9000);
  assert.equal(after.scanPending, true);
  assert.equal(after.pending, null);
  assert.deepEqual(after.lastEvent, { event: 'RFID_SCAN', uid: 'BB02', deltaG: null, at: null });
});

test('replay bridge kosong: endReplay aman tanpa event', () => {
  const s = endReplay(beginReplay(createSensorState()));
  assert.equal(s.lastEvent, null);
  assert.equal(s.pending, null);
});

test('REMOVAL_SCAN_NEEDED: pending scan-out bertahan walau scan_pending=tidak', () => {
  const { state, marks } = run([payload('REMOVAL_SCAN_NEEDED', { delta_g: -85 }), SENSOR_STABLE, SENSOR_STABLE]);
  assert.deepEqual(state.pending, { uid: null, mode: 'scan-out', startedAt: 100 });
  assert.equal(marks.filter((m) => m.kind === 'event')[0].event, 'REMOVAL_SCAN_NEEDED');
});

for (const [event, fields] of [['ITEM_REMOVED', { uid: 'AA11', delta_g: -85, match: 'scan_after' }],
  ['WEIGHT_CHANGED_UNPAIRED', { delta_g: -85 }]]) {
  test(`pending scan-out ditutup oleh ${event}`, () => {
    const { state } = run([payload('REMOVAL_SCAN_NEEDED', { delta_g: -85 }), payload(event, { seq: 2, ...fields })]);
    assert.equal(state.pending, null);
  });
}
