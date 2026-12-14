import test from 'node:test';
import assert from 'node:assert/strict';
import {
  axisLabel, axisDecimals, defaultYRange, fitYRange, niceStep, pickTick,
  visibleMarkers, markerTooltipText, defaultFormat, DEFAULT_MARKERS, DEFAULT_FONT,
} from '../js/chart.js';
import { formatKg } from '../js/format.js';

const close = (a, b) => Math.abs(a - b) < 1e-9;
const assertRange = (r, lo, hi) => assert.ok(close(r.lo, lo) && close(r.hi, hi), `${JSON.stringify(r)} != ${lo}..${hi}`);

test('chart: bawaan sama dengan dashboard 3D', () => {
  assert.equal(axisLabel(500, 100), '0.5 kg');
  assert.equal(axisLabel(50, 50), '0.05 kg');
  assert.equal(axisLabel(1000, 500), '1.0 kg');
  assert.equal(axisLabel(-20, 10), '-0.02 kg');
  assert.equal(defaultFormat(null), 'berat belum valid');
  assert.equal(defaultFormat(250), formatKg(250));
  assert.equal(DEFAULT_FONT, 'system-ui, sans-serif');
  assert.deepEqual(Object.keys(DEFAULT_MARKERS),
    ['ITEM_ADDED', 'ITEM_REMOVED', 'WEIGHT_CHANGED_UNPAIRED', 'REMOVAL_SCAN_NEEDED']);
  assert.deepEqual(DEFAULT_MARKERS.REMOVAL_SCAN_NEEDED,
    { glyph: '?', role: '--status-warn', ink: '--text-on-accent', label: 'Minta scan' });
  assert.deepEqual(DEFAULT_MARKERS.ITEM_REMOVED, { glyph: '−', role: '--status-serious', ink: '#0b0b0b', label: 'Barang keluar' });
});

test('chart: rentang Y bawaan memuat 0..100 g dengan ruang 8%', () => {
  assertRange(defaultYRange([]), 0, 108);
  assertRange(defaultYRange([250]), 0, 270);
  assertRange(defaultYRange([-50, 30]), -62, 112);
});

test('chart: jarak label waktu sampai 15 menit sama dengan perilaku lama', () => {
  assert.equal(pickTick(60000), 30000);
  assert.equal(pickTick(120000), 30000);
  assert.equal(pickTick(300000), 60000);
  assert.equal(pickTick(900000), 300000);
  assert.equal(pickTick(30 * 60000), 600000);
  assert.equal(pickTick(2 * 3600000), 1800000);
  assert.equal(pickTick(24 * 3600000), 3600000);
});

test('chart: label sumbu untuk unit selain kg', () => {
  assert.equal(axisLabel(227600, 200, ''), '227600');
  assert.equal(axisLabel(2.5, 0.5, 'g'), '2.5 g');
  assert.equal(axisLabel(-0, 1, 'g'), '0 g');
  assert.equal(axisLabel(0.05, 0.05, ''), '0.05');
  assert.deepEqual([1, 0.5, 0.2, 0.1, 0.05, 0.01, 0.001, 0.0001].map(axisDecimals), [0, 1, 1, 1, 2, 2, 3, 3]);
});

test('chart: fitYRange mengikuti data', () => {
  assertRange(fitYRange()([227000, 227500]), 226960, 227540);
  assertRange(fitYRange({ minSpan: 100 })([1000, 1000]), 942, 1058);
  assertRange(fitYRange()([]), -0.08, 1.08);
  // noise_pp: selalu dari 0, minimal 5 g.
  assertRange(fitYRange({ includeZero: true, minSpan: 5 })([0.5, 2]), 0, 5.4);
  // berat kosong yang turun sedikit: 0 tetap di tepi atas.
  assertRange(fitYRange({ includeZero: true, minSpan: 10 })([-3, -1]), -10.8, 0);
  assertRange(fitYRange({ includeZero: true, minSpan: 10 })([-3, 250]), -3 - 20.24, 250 + 20.24);
});

test('chart: niceStep', () => {
  assert.deepEqual([27, 3, 0.3, 120, 10].map(niceStep), [50, 5, 0.5, 200, 10]);
});

test('chart: penanda baru lewat tabel markers, dengan label tooltip', () => {
  const MONITOR = {
    ...DEFAULT_MARKERS,
    TARE: { glyph: 'T', role: '--status-info', ink: '--text-on-accent', label: 'TARE' },
    RESTART: { glyph: 'R', role: '--status-danger', ink: '--text-on-accent', label: 'Restart ESP32' },
  };
  const events = [
    { t: 100, type: 'ITEM_ADDED', text: 'AA01 +250 g' },
    { t: 200, type: 'TARE', text: '' },
    { t: 300, type: 'RESTART', text: 'uptime mundur' },
    { t: 400, type: 'TARE', text: '' },
  ];
  assert.deepEqual(visibleMarkers(events, 150, 350, MONITOR).map((e) => e.type), ['TARE', 'RESTART']);
  // Tanpa tabel monitor, jenis baru tidak ditampilkan.
  assert.deepEqual(visibleMarkers(events, 0, 1000).map((e) => e.type), ['ITEM_ADDED']);
  assert.equal(markerTooltipText(MONITOR.TARE, ''), 'TARE');
  assert.equal(markerTooltipText(MONITOR.RESTART, 'uptime mundur'), 'Restart ESP32 · uptime mundur');
  assert.equal(markerTooltipText(DEFAULT_MARKERS.ITEM_ADDED, 'Teh +0.250 kg'), 'Barang masuk · Teh +0.250 kg');
});
