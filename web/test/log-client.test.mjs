import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogClient, shouldLog, BATCH_MAX, HOLD_MAX, RECENT_MS } from '../js/log-client.js';

// Server tiruan: mencatat request; jawaban dapat diatur per endpoint.
function fakeServer() {
  const calls = [];
  const replies = { open: () => [200, { id: 'c1', file: 'logs/serial/2026-12-11/163012_serial.log' }], lines: (b) => [200, { ok: true, written: b.lines.length }] };
  let online = true;
  const fetchFn = async (url, init) => {
    if (!online) throw new Error('ECONNREFUSED');
    const path = url.split('/').pop();
    const body = JSON.parse(init.body);
    calls.push({ path, body });
    const [status, data] = (replies[path] ?? (() => [404, null]))(body);
    return { status, json: async () => { if (data === null) throw new Error('bukan json'); return data; } };
  };
  return { calls, replies, fetchFn, setOnline: (v) => { online = v; } };
}

function setup(opts = {}) {
  const srv = fakeServer();
  let clock = 1_000_000;
  const intervals = [];
  const changes = [];
  const client = createLogClient({
    fetchFn: srv.fetchFn,
    now: () => clock,
    timers: { setInterval: (f) => { intervals.push(f); return intervals.length; }, clearInterval: () => {} },
    onChange: (s) => changes.push(s),
    ...opts,
  });
  const tick = async () => { await intervals.at(-1)?.(); await client.flush(); };
  return { srv, client, changes, tick, advance: (ms) => { clock += ms; } };
}

test('log-client: sumber yang dicatat', () => {
  assert.equal(shouldLog('serial'), true);
  assert.equal(shouldLog('websocket'), false);
  assert.equal(shouldLog('demo'), false);
  assert.equal(shouldLog('demo', { logDemo: true }), true);
});

test('log-client: begin membuka file, record dikirim per batch tiap flush', async () => {
  const s = setup();
  s.client.begin('serial', 'http://localhost:8080/');
  await s.client.flush();
  assert.equal(s.client.status().mode, 'on');
  assert.match(s.client.status().file, /163012_serial\.log$/);
  s.client.record('<', 'baris 1');
  s.client.record('>', 'T');
  await s.tick();
  const lines = s.srv.calls.filter((c) => c.path === 'lines').flatMap((c) => c.body.lines);
  assert.deepEqual(lines.map((l) => [l.dir, l.text]), [['<', 'baris 1'], ['>', 'T']]);
  assert.equal(s.srv.calls[0].body.source, 'serial');
});

test('log-client: 200 baris memicu pengiriman tanpa menunggu timer', async () => {
  const s = setup();
  s.client.begin('serial');
  await s.client.flush();
  for (let i = 0; i < BATCH_MAX; i += 1) s.client.record('<', `b${i}`);
  await s.client.flush();
  assert.equal(s.srv.calls.filter((c) => c.path === 'lines').at(-1).body.lines.length, BATCH_MAX);
});

test('log-client: websocket tidak ditulis, tetapi tetap masuk memori 10 menit', async () => {
  const s = setup();
  s.client.begin('websocket');
  s.client.record('<', 'x');
  await s.client.flush();
  assert.equal(s.srv.calls.length, 0);
  assert.equal(s.client.status().mode, 'off');
  assert.equal(s.client.recentLines().length, 1);
});

test('log-client: 404 menonaktifkan log disk (halaman dibuka lewat bridge)', async () => {
  const s = setup();
  s.srv.replies.open = () => [404, null];
  s.client.begin('serial');
  await s.client.flush();
  s.client.record('<', 'x');
  await s.tick();
  assert.equal(s.client.status().mode, 'off');
  assert.match(s.client.status().reason, /serve\.mjs/);
  assert.equal(s.srv.calls.filter((c) => c.path === 'lines').length, 0);
});

test('log-client: 410 membuka file baru lalu mengirim ulang', async () => {
  const s = setup();
  s.client.begin('serial');
  await s.client.flush();
  let restarted = true;
  s.srv.replies.lines = (b) => (restarted ? (restarted = false, [410, { error: 'id' }]) : [200, { written: b.lines.length }]);
  s.client.record('<', 'setelah restart');
  await s.tick();
  await s.tick();
  const opens = s.srv.calls.filter((c) => c.path === 'open').length;
  const sent = s.srv.calls.filter((c) => c.path === 'lines').at(-1);
  assert.equal(opens, 2);
  assert.equal(sent.body.lines.at(-1).text, 'setelah restart');
  assert.equal(s.client.status().pending, 0);
});

test('log-client: server mati menahan baris, membuang di atas batas, lalu mencatat jumlahnya', async () => {
  const s = setup();
  s.client.begin('serial');
  await s.client.flush();
  s.srv.setOnline(false);
  for (let i = 0; i < HOLD_MAX + 30; i += 1) s.client.record('<', `b${i}`);
  await s.tick();
  assert.equal(s.client.status().mode, 'error');
  assert.equal(s.client.status().pending, HOLD_MAX);
  assert.equal(s.client.status().dropped, 30);
  s.srv.setOnline(true);
  await s.tick();
  const sent = s.srv.calls.filter((c) => c.path === 'lines').at(-1).body.lines;
  assert.equal(sent[0].dir, '#');
  assert.match(sent[0].text, /^30 baris dibuang/);
  assert.equal(sent[1].text, 'b30');
  assert.equal(s.client.status().mode, 'on');
  assert.equal(s.client.status().dropped, 0);
});

test('log-client: end mengirim sisa baris; koneksi baru membuka file baru', async () => {
  const s = setup();
  s.client.begin('serial');
  await s.client.flush();
  s.client.record('<', 'terakhir');
  await s.client.end();
  assert.equal(s.srv.calls.at(-1).body.lines[0].text, 'terakhir');
  assert.equal(s.client.status().mode, 'off');
  s.client.begin('serial');
  await s.client.flush();
  assert.equal(s.srv.calls.filter((c) => c.path === 'open').length, 2);
});

test('log-client: memori hanya menyimpan 10 menit terakhir', () => {
  const s = setup();
  s.client.record('<', 'lama');
  s.advance(RECENT_MS + 1000);
  s.client.record('<', 'baru');
  assert.deepEqual(s.client.recentLines().map((l) => l.text), ['baru']);
});

test('log-client: saveBug mengembalikan folder; 404 memberi pesan serve.mjs', async () => {
  const s = setup();
  s.srv.replies.bug = () => [200, { folder: 'logs/bug/2026-12-11_170233_x' }];
  assert.deepEqual(await s.client.saveBug({ title: 'x' }), { folder: 'logs/bug/2026-12-11_170233_x' });
  s.srv.replies.bug = () => [404, null];
  await assert.rejects(s.client.saveBug({ title: 'x' }), /serve\.mjs/);
  s.srv.replies.session = () => [500, { error: 'gagal menulis log: disk penuh' }];
  await assert.rejects(s.client.saveSession({}), /disk penuh/);
});
