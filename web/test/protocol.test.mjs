import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LineSplitter, parseLine, parseSensorLine, validatePayload,
  detectUptimeRollback, parseCalibrationFactor, KNOWN_EVENTS,
} from '../js/protocol.js';

// Format persis seperti sendToServerPlaceholder() di src/main.cpp.
const ADDED = '{"device_id":"TROLLEY_SENSOR_01","seq":2,"uptime_ms":15000,"event":"ITEM_ADDED",' +
  '"uid":"04AB12CD","weight_g":250.0,"delta_g":250.0,"stable":true,"calibrated":true,' +
  '"tared":true,"hx711_online":true,"simulated":true,"delivered":false,' +
  '"transport":"serial_placeholder"}';

test('LineSplitter menyambung potongan chunk', () => {
  const s = new LineSplitter();
  assert.deepEqual(s.push('{"a":'), []);
  assert.deepEqual(s.push('1}\n[SEN'), ['{"a":1}']);
  assert.deepEqual(s.push('SOR] x\r\n'), ['[SENSOR] x']);
});

test('LineSplitter menangani \\r\\n yang terbelah antar chunk', () => {
  const s = new LineSplitter();
  assert.deepEqual(s.push('satu\r'), []);
  assert.deepEqual(s.push('\ndua\n'), ['satu', 'dua']);
  assert.deepEqual(s.push('\r'), []);
  assert.deepEqual(s.push('tiga\n'), ['', 'tiga']);
});

test('LineSplitter membuang baris raksasa', () => {
  const s = new LineSplitter();
  const out = s.push('x'.repeat(5000));
  assert.equal(out.length, 1);
  assert.equal(s.buffer, '');
});

test('parseLine mengenali payload firmware', () => {
  const r = parseLine(ADDED);
  assert.equal(r.kind, 'payload');
  assert.equal(r.payload.uid, '04AB12CD');
  assert.equal(r.payload.delta_g, 250);
});

test('parseLine: JSON rusak dan payload tidak sah', () => {
  assert.equal(parseLine('{"device_id":').kind, 'invalid');
  const bad = parseLine('{"device_id":"X","seq":1,"event":"ITEM_ADDED","uid":"0A","delta_g":null}');
  assert.equal(bad.kind, 'invalid');
  assert.match(bad.error, /ITEM_ADDED/);
});

test('validatePayload menolak uid berbahaya', () => {
  const p = JSON.parse(ADDED);
  p.uid = '<img src=x>';
  assert.match(validatePayload(p), /uid/);
});

test('parseLine: log lain, banner boot, baris kosong', () => {
  assert.equal(parseLine('[TX-SIMULASI] Data sudah ditransfer').kind, 'log');
  assert.equal(parseLine('SMART MARKET - RC522 + HX711 - satu ESP32').kind, 'boot');
  assert.equal(parseLine('   ').kind, 'empty');
});

test('parseSensorLine dengan berat valid', () => {
  const s = parseSensorLine('[SENSOR] raw=227589, sampel=10/10, berat=0.174 kg, ' +
    'noise_pp=0.002 kg, stabil=ya, scan_pending=tidak');
  assert.deepEqual(s, { raw: 227589, weightG: 174, noiseG: 2, stable: true, scanPending: false });
});

test('parseSensorLine sebelum TARE', () => {
  const s = parseSensorLine('[SENSOR] raw=315925, sampel=10/10, berat=belum valid, stabil=tidak, scan_pending=tidak');
  assert.equal(s.weightG, null);
  assert.equal(s.stable, false);
  const w = parseSensorLine('[SENSOR] menunggu sampel, berat=belum valid, stabil=tidak, scan_pending=tidak');
  assert.equal(w.raw, null);
});

test('parseSensorLine berat negatif', () => {
  assert.equal(parseSensorLine('[SENSOR] raw=1, sampel=10/10, berat=-0.004 kg, noise_pp=0.001 kg, stabil=ya, scan_pending=ya').weightG, -4);
});

test('detectUptimeRollback: mundur lebih dari 1000 ms dianggap restart', () => {
  assert.equal(detectUptimeRollback(15000, 2000), true);
  assert.equal(detectUptimeRollback(15000, 13999), true);
  assert.equal(detectUptimeRollback(15000, 14000), false);   // Tepat 1000 ms: masih toleransi.
  assert.equal(detectUptimeRollback(15000, 15000), false);
  assert.equal(detectUptimeRollback(15000, 20000), false);
});

test('detectUptimeRollback: nilai yang bukan angka tidak pernah restart', () => {
  assert.equal(detectUptimeRollback(null, 0), false);
  assert.equal(detectUptimeRollback(15000, null), false);
  assert.equal(detectUptimeRollback(15000, undefined), false);
  assert.equal(detectUptimeRollback(NaN, 0), false);
  assert.equal(detectUptimeRollback('15000', 0), false);
});

test('parseCalibrationFactor membaca faktor dari baris [CAL OK]', () => {
  // Format printf firmware: "\n*** [CAL OK] Faktor=%.6f counts/g; tersimpan=%s ***\n"
  assert.equal(parseCalibrationFactor('*** [CAL OK] Faktor=-483.690000 counts/g; tersimpan=ya ***'), -483.69);
  assert.equal(parseCalibrationFactor('*** [CAL OK] Faktor=512.250000 counts/g; tersimpan=tidak (RAM saja) ***'), 512.25);
});

test('parseCalibrationFactor: baris lain menghasilkan null', () => {
  assert.equal(parseCalibrationFactor('*** [CAL DITOLAK] Beban belum stabil atau selisih raw tidak valid. ***'), null);
  assert.equal(parseCalibrationFactor('*** [TARE OK] Offset=227589 counts. Tunggu pembacaan stabil lagi. ***'), null);
  assert.equal(parseCalibrationFactor('*** [CAL OK] Faktor=nan counts/g; tersimpan=ya ***'), null);
  assert.equal(parseCalibrationFactor(''), null);
});

test('KNOWN_EVENTS memuat event wizard kalibrasi; payload wizard sah', () => {
  for (const e of ['CAL_STARTED', 'CAL_ZERO_OK', 'CAL_LOAD_OK', 'CAL_ABORTED', 'CALIBRATION_OK']) {
    assert.ok(KNOWN_EVENTS.has(e), e);
    const line = JSON.stringify({ ...JSON.parse(ADDED), event: e, uid: null, weight_g: null, delta_g: null });
    assert.equal(parseLine(line).kind, 'payload', e);
  }
});

test('validatePayload: field match opsional, null, atau tiga nilai sah', () => {
  const base = JSON.parse(ADDED);
  assert.equal(validatePayload(base), null, 'log lama tanpa match');
  for (const match of [null, 'scan_before', 'scan_after', 'weight']) {
    assert.equal(validatePayload({ ...base, match }), null, String(match));
  }
  assert.equal(validatePayload({ ...base, match: 'tebak' }), 'match tidak sah');
  assert.equal(validatePayload({ ...base, match: 1 }), 'match tidak sah');
});

test('REMOVAL_SCAN_NEEDED dikenal dan sah tanpa uid', () => {
  assert.ok(KNOWN_EVENTS.has('REMOVAL_SCAN_NEEDED'));
  const line = '{"device_id":"TROLLEY_SENSOR_01","seq":8,"uptime_ms":17304,"event":"REMOVAL_SCAN_NEEDED",' +
    '"uid":null,"weight_g":95.0,"delta_g":-85.0,"match":null,"stable":true,"calibrated":true,"tared":true,' +
    '"hx711_online":true,"simulated":true,"delivered":false,"transport":"serial_placeholder"}';
  const r = parseLine(line);
  assert.equal(r.kind, 'payload');
  assert.equal(r.payload.event, 'REMOVAL_SCAN_NEEDED');
  assert.equal(r.payload.delta_g, -85);
});
