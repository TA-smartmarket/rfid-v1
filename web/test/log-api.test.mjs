import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogSink } from '../tools/logsink.mjs';
import { createLogApi } from '../tools/log-api.mjs';

async function withServer(fn, { maxBody } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'logapi-'));
  const sink = createLogSink({ root: join(base, 'logs') });
  const api = createLogApi({ sink, ...(maxBody ? { maxBody } : {}) });
  const server = createServer(async (req, res) => {
    if (!(await api(req, res))) res.writeHead(404).end('statis');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, raw = false) => fetch(`${url}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw ? body : JSON.stringify(body),
  });
  try {
    await fn({ url, post, base, sink });
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(base, { recursive: true, force: true });
  }
}

test('log-api: open lalu lines menulis ke file koneksi', () => withServer(async ({ post, base }) => {
  const open = await post('/api/log/open', { source: 'serial', page: 'http://localhost:8080/', startedAt: Date.now() });
  assert.equal(open.status, 200);
  const { id, file } = await open.json();
  assert.match(file, /^logs\/serial\/\d{4}-\d{2}-\d{2}\/\d{6}_serial\.log$/);
  const r = await post('/api/log/lines', { id, lines: [{ t: Date.now(), dir: '<', text: 'halo' }, { t: Date.now(), dir: '>', text: 'T' }] });
  assert.deepEqual((await r.json()).written, 2);
  const text = readFileSync(join(base, file), 'utf8');
  assert.match(text, /\t<\thalo\n/);
  assert.match(text, /\t>\tT\n/);
}));

test('log-api: kode galat 400, 404, 405, 410, 413', () => withServer(async ({ url, post }) => {
  assert.equal((await post('/api/log/open', '{rusak', true)).status, 400);
  assert.equal((await post('/api/log/open', [1, 2])).status, 400);
  assert.equal((await post('/api/log/open', {})).status, 400);
  assert.equal((await post('/api/log/lines', { id: 'x', lines: 'bukan-array' })).status, 400);
  assert.equal((await post('/api/log/lines', { id: 'tidak-dikenal', lines: [] })).status, 410);
  assert.equal((await post('/api/log/hapus', {})).status, 404);
  assert.equal((await fetch(`${url}/api/log/open`)).status, 405);
  assert.equal((await post('/api/log/bug', { title: 'x'.repeat(61), readme: '#' })).status, 400);
  const res = await fetch(`${url}/index.html`);
  assert.equal(await res.text(), 'statis');   // Bukan /api/log/: diteruskan ke penyaji statis.
}));

test('log-api: body terlalu besar 413', () => withServer(async ({ post }) => {
  const r = await post('/api/log/bug', { title: 'a', readme: 'x'.repeat(5000) });
  assert.equal(r.status, 413);
}, { maxBody: 1024 }));

test('log-api: session dan bug mengembalikan folder; path dari klien diabaikan', () => withServer(async ({ post, base }) => {
  const now = Date.now();
  const s = await post('/api/log/session', {
    name: '../../luar', type: 'drift-kosong', readme: '# Sesi\n', csv: 'a\n',
    pngBase64: Buffer.from('png').toString('base64'), startedAt: now - 1000, stoppedAt: now,
  });
  assert.equal(s.status, 200);
  const { folder } = await s.json();
  assert.match(folder, /^logs\/sesi\/\d{4}-\d{2}-\d{2}_\d{6}_luar$/);
  assert.equal(readFileSync(join(base, folder, 'grafik.png'), 'utf8'), 'png');
  const b = await post('/api/log/bug', { title: 'Wizard macet', readme: '# Bug\n', log: 'l\n', state: { ok: true } });
  const bug = await b.json();
  assert.match(bug.folder, /^logs\/bug\/.+_wizard-macet$/);
  assert.equal((await post('/api/log/bug', { title: 'x', readme: '#', state: 'bukan-objek' })).status, 400);
}));

test('log-api: menolak alamat bukan loopback', async () => {
  const sink = createLogSink({ root: join(tmpdir(), 'tidak-dipakai') });
  const api = createLogApi({ sink });
  let status = 0;
  const res = { headersSent: false, writeHead: (s) => { status = s; }, end: () => {} };
  const req = { url: '/api/log/open', method: 'POST', socket: { remoteAddress: '192.168.1.20' } };
  assert.equal(await api(req, res), true);
  assert.equal(status, 403);
  assert.equal(await api({ url: '/index.html', method: 'GET', socket: { remoteAddress: '192.168.1.20' } }, res), false);
});
