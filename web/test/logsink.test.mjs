import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogSink, formatLogLine, localIso, slugify, MAX_LOG_BYTES } from '../tools/logsink.mjs';

const T0 = new Date(2026, 11, 11, 16, 30, 12, 345).getTime();

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'logsink-'));
  const root = join(base, 'logs');
  let clock = T0;
  const sink = createLogSink({ root, now: () => clock });
  return { base, root, sink, advance: (ms) => { clock += ms; return clock; }, done: () => rmSync(base, { recursive: true, force: true }) };
}

test('logsink: localIso berzona dan bermilidetik; slug aman', () => {
  assert.match(localIso(T0), /^2026-12-11T16:30:12\.345[+-]\d{2}:\d{2}$/);
  assert.equal(slugify('Drift Kosong 5 mnt!', 'x'), 'drift-kosong-5-mnt');
  assert.equal(slugify('../../etc/passwd', 'x'), 'etc-passwd');
  assert.equal(slugify('Café TARE ditolak', 'x'), 'cafe-tare-ditolak');
  assert.equal(slugify('###', 'bug'), 'bug');
  assert.equal(slugify('a'.repeat(80), 'x').length, 40);
  assert.equal(formatLogLine({ t: T0, dir: '>', text: 'T\r\nX' }), `${localIso(T0)}\t>\tT X\n`);
  assert.equal(formatLogLine({ t: T0, dir: '??', text: 'a' }).split('\t')[1], '<');
});

test('logsink: openConnection membuat file per koneksi dengan header, appendLines menambah baris', () => {
  const s = setup();
  try {
    const a = s.sink.openConnection({ source: 'serial', page: 'http://localhost:8080/', startedAt: T0 });
    assert.equal(a.file, 'logs/serial/2026-12-11/163012_serial.log');
    const b = s.sink.openConnection({ source: 'serial', startedAt: T0 });
    assert.equal(b.file, 'logs/serial/2026-12-11/163012_serial-2.log');
    const r = s.sink.appendLines(a.id, [{ t: T0 + 1, dir: '<', text: '{"event":"TARE_OK"}' }, { t: T0 + 2, dir: '>', text: 'T' }]);
    assert.equal(r.written, 2);
    const text = readFileSync(join(s.base, a.file), 'utf8');
    assert.match(text, /^# SMART MARKET log Serial · sumber=serial/);
    assert.match(text, /\t<\t\{"event":"TARE_OK"\}\n/);
    assert.match(text, /\t>\tT\n$/);
    assert.equal(s.sink.appendLines('tidak-ada', []), null);
    assert.ok(existsSync(join(s.root, 'README.md')));
    assert.equal(s.sink.openConnection({ source: '../x' }).file.includes('_lain'), true);
  } finally { s.done(); }
});

test('logsink: file diganti setelah batas ukuran', () => {
  const s = setup();
  try {
    const a = s.sink.openConnection({ source: 'serial', startedAt: T0 });
    const big = 'x'.repeat(4000);
    const perBatch = 500;
    let last;
    for (let i = 0; i * perBatch * 4000 < MAX_LOG_BYTES + 4000 * perBatch; i += 1) {
      last = s.sink.appendLines(a.id, Array.from({ length: perBatch }, (_, k) => ({ t: T0 + i * perBatch + k, dir: '<', text: big })));
    }
    assert.match(last.file, /163012_serial_bagian2\.log$/);
    const second = readFileSync(join(s.base, last.file), 'utf8');
    assert.match(second, /^# lanjutan dari logs\/serial\/2026-12-11\/163012_serial\.log/);
  } finally { s.done(); }
});

test('logsink: writeSession menulis jurnal dan potongan log sesuai rentang waktu', () => {
  const s = setup();
  try {
    const a = s.sink.openConnection({ source: 'serial', startedAt: T0 });
    s.sink.appendLines(a.id, [
      { t: T0 + 1000, dir: '<', text: 'sebelum' },
      { t: T0 + 5000, dir: '<', text: 'dalam-1' },
      { t: T0 + 8000, dir: '>', text: 'C' },
      { t: T0 + 20000, dir: '<', text: 'sesudah' },
    ]);
    s.advance(10000);
    const r = s.sink.writeSession({
      name: 'Drift kosong', type: 'drift-kosong', readme: '# Sesi\n', csv: 'a,b\n',
      png: Buffer.from([0x89, 0x50]), startedAt: T0 + 4000, stoppedAt: T0 + 10000,
    });
    assert.equal(r.folder, 'logs/sesi/2026-12-11_163022_drift-kosong');
    assert.equal(r.logLines, 2);
    const dir = join(s.base, r.folder);
    assert.deepEqual(readdirSync(dir).sort(), ['README.md', 'grafik.png', 'serial.log', 'sesi.csv']);
    const log = readFileSync(join(dir, 'serial.log'), 'utf8');
    assert.match(log, /dalam-1/);
    assert.match(log, /\t>\tC/);
    assert.doesNotMatch(log, /sebelum|sesudah/);
    const again = s.sink.writeSession({ name: 'Drift kosong', readme: '#', startedAt: T0, stoppedAt: T0 + 10000 });
    assert.equal(again.folder, 'logs/sesi/2026-12-11_163022_drift-kosong-2');
  } finally { s.done(); }
});

test('logsink: writeBug menulis lima file', () => {
  const s = setup();
  try {
    const r = s.sink.writeBug({ title: 'TARE ditolak terus', readme: '# Bug\n', log: 'l\n', eventsCsv: 'e\n', state: { a: 1 }, consoleText: '' });
    assert.equal(r.folder, 'logs/bug/2026-12-11_163012_tare-ditolak-terus');
    const dir = join(s.base, r.folder);
    assert.deepEqual(readdirSync(dir).sort(), ['README.md', 'console.txt', 'events.csv', 'serial.log', 'state.json']);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')), { a: 1 });
  } finally { s.done(); }
});
