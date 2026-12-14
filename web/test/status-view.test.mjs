import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MONITOR_MARKERS, markToChartEvent, describeMark, chipStates, formatSignedG, STALE_MS, sessionChartData,
} from '../js/monitor/status-view.js';
import { GAP_MS } from '../js/monitor/session.js';
import { createSensorState } from '../js/monitor/sensor-state.js';

const ev = (event, extra = {}) => ({ kind: 'event', t: 0, event, uid: null, deltaG: null, weightG: 0, seq: 1, uptimeMs: 0, ...extra });

test('formatSignedG', () => {
  assert.equal(formatSignedG(161.6), '+161.6 g');
  assert.equal(formatSignedG(-20), '−20.0 g');
  assert.equal(formatSignedG(0.04), '0.0 g');
  assert.equal(formatSignedG(-0.04), '0.0 g');
  assert.equal(formatSignedG(null), '—');
});

test('penanda grafik: setiap jenis di spec 7.1 punya glyph dan label', () => {
  const glyphs = Object.values(MONITOR_MARKERS).map((m) => m.glyph).sort();
  assert.deepEqual(glyphs, ['!', '+', '?', 'C', 'R', 'S', 'T', 'X', '·', '−'].sort());
  for (const m of Object.values(MONITOR_MARKERS)) {
    assert.ok(m.label && m.role.startsWith('--') && m.ink.startsWith('--'));
  }
});

test('markToChartEvent/sessionChartData: labelUid mengganti UID, tanpa tag tetap', () => {
  const name = (uid) => (uid === 'AA01' ? 'Indomie Goreng' : uid);
  assert.deepEqual(markToChartEvent(ev('ITEM_REMOVED', { uid: 'AA01', deltaG: -85 }), name), { type: 'ITEM_REMOVED', text: 'Indomie Goreng −85.0 g' });
  assert.deepEqual(markToChartEvent(ev('WEIGHT_CHANGED_UNPAIRED', { deltaG: 30 }), name), { type: 'WEIGHT_CHANGED_UNPAIRED', text: 'tanpa tag +30.0 g' });
  const session = { startedAt: 0, stoppedAt: 2000, samples: [], marks: [ev('ITEM_ADDED', { uid: 'AA01', deltaG: 85, t: 1000 })] };
  assert.equal(sessionChartData(session, GAP_MS, name).events[0].text, 'Indomie Goreng +85.0 g');
  assert.equal(sessionChartData(session, GAP_MS).events[0].text, 'AA01 +85.0 g');
});

test('markToChartEvent: event barang, fault, tare, cal, restart, putus', () => {
  assert.deepEqual(markToChartEvent(ev('ITEM_ADDED', { uid: 'AA01', deltaG: 250 })), { type: 'ITEM_ADDED', text: 'AA01 +250.0 g' });
  assert.deepEqual(markToChartEvent(ev('WEIGHT_CHANGED_UNPAIRED', { deltaG: -20 })), { type: 'WEIGHT_CHANGED_UNPAIRED', text: 'tanpa tag −20.0 g' });
  assert.deepEqual(markToChartEvent(ev('HX711_SATURATION')), { type: 'SATURATION', text: '' });
  assert.deepEqual(markToChartEvent(ev('HX711_TIMEOUT')), { type: 'HX_TIMEOUT', text: '' });
  assert.deepEqual(markToChartEvent({ kind: 'tare', t: 0 }), { type: 'TARE', text: '' });
  assert.deepEqual(markToChartEvent({ kind: 'cal', t: 0 }), { type: 'CAL', text: '' });
  assert.deepEqual(markToChartEvent({ kind: 'restart', t: 0 }), { type: 'RESTART', text: 'tare perlu diulang' });
  assert.deepEqual(markToChartEvent({ kind: 'putus', t: 0 }), { type: 'OFFLINE', text: '' });
  // Sudah terwakili tare/cal, atau memang tidak digambar.
  for (const e of ['TARE_OK', 'CALIBRATION_OK', 'RFID_SCAN', 'TAG_TIMEOUT', 'RFID_BUSY']) assert.equal(markToChartEvent(ev(e)), null);
  assert.equal(markToChartEvent({ kind: 'sambung', t: 0 }), null);
  for (const m of [ev('ITEM_REMOVED'), ev('HX711_TIMEOUT'), { kind: 'restart' }]) {
    assert.ok(MONITOR_MARKERS[markToChartEvent(m).type]);
  }
});

test('describeMark: baris log bergaya log, tanpa duplikat tare/cal', () => {
  assert.deepEqual(describeMark(ev('ITEM_ADDED', { uid: 'AA01', deltaG: 250 })), { glyph: '+', level: 'ok', text: 'ITEM_ADDED · AA01 · +250.0 g' });
  assert.deepEqual(describeMark(ev('RFID_SCAN', { uid: 'AA01' })), { glyph: '→', level: 'info', text: 'RFID_SCAN · AA01' });
  assert.equal(describeMark(ev('HX711_SATURATION')).level, 'danger');
  assert.equal(describeMark(ev('TAG_TIMEOUT', { uid: 'AA01' })).level, 'warn');
  assert.equal(describeMark(ev('DEMO_UNKNOWN')).glyph, '·');
  assert.equal(describeMark({ kind: 'restart', t: 0 }).text, 'restart esp32 · tare perlu diulang');
  assert.equal(describeMark({ kind: 'putus', t: 0 }).text, 'sumber putus');
  assert.equal(describeMark({ kind: 'sambung', t: 0 }).text, 'sumber tersambung');
  assert.equal(describeMark({ kind: 'tare', t: 0 }), null);
  assert.equal(describeMark({ kind: 'cal', t: 0 }), null);
});

const chip = (r, key) => r.chips.find((c) => c.key === key);

test('chipStates: belum ada data', () => {
  const r = chipStates(createSensorState(), 0);
  assert.equal(r.stale, true);
  assert.deepEqual(r.chips.map((c) => c.label), ['STABIL', 'KALIBRASI', 'TARE', 'HX711']);
  assert.deepEqual(chip(r, 'stable'), { key: 'stable', label: 'STABIL', value: 'belum valid', tone: 'warn' });
  assert.equal(chip(r, 'calibrated').tone, 'idle');
  assert.equal(chip(r, 'hx711').value, '—');
});

test('chipStates: online dan segar, lalu basi setelah STALE_MS', () => {
  const s = {
    ...createSensorState(), connection: 'online', weightG: 174, stable: true,
    calibrated: true, tared: false, hxOnline: true, lastSensorAt: 1000,
  };
  const r = chipStates(s, 1000 + STALE_MS);
  assert.equal(r.stale, false);
  assert.deepEqual(r.chips.map((c) => `${c.value}/${c.tone}`), ['ya/ok', 'ada/ok', 'belum/danger', 'ok/ok']);
  assert.equal(chipStates(s, 1001 + STALE_MS).stale, true);
  assert.equal(chipStates({ ...s, connection: 'connecting' }, 1000).stale, true);
  assert.equal(chip(chipStates({ ...s, stable: false }, 1000), 'stable').value, 'tidak');
});

test('sessionChartData: garis putus pada penanda putus dan celah > 3 dtk', () => {
  const sample = (t, w) => ({ t, raw: 1000 + w, weightG: w, noiseG: 1, stable: true, scanPending: false });
  const session = {
    startedAt: 0, stoppedAt: 20000,
    samples: [sample(1000, 1), sample(2000, 2), sample(3000, 3), sample(10000, 4), sample(11000, 5)],
    marks: [
      { kind: 'putus', t: 3500 }, { kind: 'sambung', t: 9500 },
      { kind: 'tare', t: 10500 }, ev('ITEM_ADDED', { t: 11000, uid: 'AA01', deltaG: 250 }),
    ],
  };
  const d = sessionChartData(session, GAP_MS);
  assert.deepEqual(d.series.weight.map((p) => [p.t, p.g]), [[1000, 1], [2000, 2], [3000, 3], [3500, null], [6500, null], [10000, 4], [11000, 5]]);
  assert.deepEqual(d.series.raw.map((p) => p.g), [1001, 1002, 1003, null, null, 1004, 1005]);
  assert.deepEqual(d.events.map((e) => [e.type, e.t]), [['OFFLINE', 3500], ['TARE', 10500], ['ITEM_ADDED', 11000]]);
  assert.deepEqual(d.range, { start: 0, end: 20000 });
});

test('sessionChartData: sesi tanpa sampel tetap punya rentang', () => {
  const d = sessionChartData({ startedAt: 5000, stoppedAt: null, samples: [], marks: [] }, GAP_MS);
  assert.deepEqual(d.range, { start: 5000, end: 6000 });
  assert.deepEqual(d.series.weight, []);
});

test('chipStates: fault HX711 lebih penting daripada hx711_online', () => {
  const s = { ...createSensorState(), hxOnline: true };
  assert.equal(chip(chipStates({ ...s, fault: 'saturation' }, 0), 'hx711').value, 'saturasi');
  assert.equal(chip(chipStates({ ...s, fault: 'timeout' }, 0), 'hx711').value, 'timeout');
  assert.deepEqual(chip(chipStates({ ...s, hxOnline: false }, 0), 'hx711'), { key: 'hx711', label: 'HX711', value: 'offline', tone: 'danger' });
});

test('markToChartEvent dan describeMark: REMOVAL_SCAN_NEEDED', () => {
  const m = ev('REMOVAL_SCAN_NEEDED', { deltaG: -85 });
  assert.deepEqual(markToChartEvent(m), { type: 'REMOVAL_SCAN_NEEDED', text: '−85.0 g · scan' });
  assert.equal(MONITOR_MARKERS.REMOVAL_SCAN_NEEDED.label, 'minta scan');
  const line = describeMark(m);
  assert.equal(line.glyph, '?');
  assert.equal(line.level, 'warn');
});
