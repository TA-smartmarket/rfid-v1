import test from 'node:test';
import assert from 'node:assert/strict';
import { bugBundle, bugReadme, localIso, logText, payloadRecords, sessionReadme, sourceText } from '../js/report-files.js';
import { installConsoleCapture } from '../js/console-capture.js';

const T0 = new Date(2026, 11, 11, 16, 45, 0, 0).getTime();
const payload = (event, seq, extra = {}) => JSON.stringify({
  device_id: 'TROLLEY_SENSOR_01', seq, uptime_ms: 1000, event, uid: null, weight_g: 0, delta_g: null,
  stable: true, calibrated: true, tared: true, hx711_online: true, simulated: true, delivered: false,
  transport: 'serial_placeholder', ...extra,
});

test('report-files: logText sama dengan format file log', () => {
  const text = logText([{ t: T0, dir: '<', text: 'a\tb' }, { t: T0 + 5, dir: '>', text: 'T' }]);
  assert.equal(text, `${localIso(T0)}\t<\ta b\n${localIso(T0 + 5)}\t>\tT\n`);
  assert.match(localIso(T0), /^2026-12-11T16:45:00\.000[+-]\d{2}:\d{2}$/);
});

test('report-files: payloadRecords hanya mengambil payload sah dari ESP32', () => {
  const lines = [
    { t: T0, dir: '<', text: payload('TARE_OK', 1) },
    { t: T0 + 1, dir: '<', text: '[SENSOR] raw=1' },
    { t: T0 + 2, dir: '>', text: '{"bukan":"payload"}' },
    { t: T0 + 3, dir: '<', text: '{rusak' },
  ];
  const r = payloadRecords(lines);
  assert.equal(r.length, 1);
  assert.equal(r[0].payload.event, 'TARE_OK');
});

test('report-files: README sesi memuat data, ringkasan, dan tidak menyimpulkan lulus/gagal', () => {
  const session = { name: 'Drift kosong | 5 mnt', type: 'drift-kosong', refG: null, startedAt: T0, stoppedAt: T0 + 300000, stopReason: 'durasi' };
  const view = { head: 'drift kosong · 05:00', rows: [{ label: 'DRIFT BERAT', value: '+0.4 g' }], warnings: [{ code: 'celah', detail: 'ada celah data' }] };
  const md = sessionReadme(session, view, { typeLabel: 'drift kosong', source: 'serial', factor: -483.69, logFile: 'logs/serial/x.log' });
  assert.match(md, /^# Sesi uji: Drift kosong \| 5 mnt/);
  assert.match(md, /\| Durasi \| 300 detik \|/);
  assert.match(md, /\| Sumber data \| alat \(Serial\) \|/);
  assert.match(md, /\| Faktor kalibrasi \| -483\.69 counts\/g \|/);
  assert.match(md, /\| DRIFT BERAT \| \+0\.4 g \|/);
  assert.match(md, /## Peringatan\n\n- ada celah data \(`celah`\)/);
  assert.doesNotMatch(md, /object Object/);
  assert.match(md, /Belum diisi/);
  assert.doesNotMatch(md, /\bLULUS\b|\bGAGAL\b/);
  assert.match(sessionReadme(session, view, { source: 'demo' }), /simulasi \(demo\)/);
  assert.equal(sourceText(null), 'tidak tersambung');
});

test('report-files: laporan bug lengkap dengan state dan payload terakhir', () => {
  const lines = Array.from({ length: 25 }, (_, i) => ({ t: T0 + i, dir: '<', text: payload('TELEMETRY', i + 1) }));
  lines.push({ t: T0 + 100, dir: '>', text: 'T' });
  const b = bugBundle(
    { title: '  TARE ditolak terus  ', what: 'Klik T, ditolak', expected: '', steps: '1. C\n2. X' },
    { createdAt: T0 + 200, source: 'serial', logFile: 'logs/serial/a.log', page: 'http://localhost:8080/', userAgent: 'UA' },
    lines, { connection: 'online', weightG: 0 }, '',
  );
  assert.equal(b.title, 'TARE ditolak terus');
  assert.match(b.readme, /^# Bug: TARE ditolak terus/);
  assert.match(b.readme, /## Yang diharapkan\n\n_\(tidak diisi\)_/);
  assert.match(b.readme, /## Langkah sebelum bug\n\n1\. C\n2\. X/);
  assert.equal(b.log.split('\n').length - 1, 26);
  assert.match(b.eventsCsv, /TELEMETRY/);
  assert.equal(b.state.connection, 'online');
  assert.equal(b.state.lastPayloads.length, 20);
  assert.equal(b.state.lastPayloads.at(-1).seq, 25);
  assert.match(bugReadme({ title: 'x', what: '' }, { createdAt: T0 }), /log koneksi|Log koneksi/);
});

test('console-capture: error, promise, dan console.error; paling banyak 50 entri', () => {
  const listeners = {};
  const errors = [];
  const win = {
    addEventListener: (name, fn) => { listeners[name] = fn; },
    console: { error: (...a) => errors.push(a) },
  };
  const cap = installConsoleCapture(win, { now: () => T0 });
  listeners.error({ message: 'x is undefined', filename: 'main.js', lineno: 12 });
  listeners.unhandledrejection({ reason: new Error('gagal') });
  win.console.error('pesan', { a: 1 });
  assert.equal(errors.length, 1);   // console.error asli tetap dipanggil.
  const e = cap.entries();
  assert.deepEqual(e.map((x) => x.kind), ['error', 'promise', 'console.error']);
  assert.match(e[0].message, /x is undefined @ main\.js:12/);
  assert.match(e[2].message, /pesan \{"a":1\}/);
  for (let i = 0; i < 60; i += 1) win.console.error(`e${i}`);
  assert.equal(cap.entries().length, 50);
  assert.match(cap.text(), /\[console\.error\] e59\n$/);
});
