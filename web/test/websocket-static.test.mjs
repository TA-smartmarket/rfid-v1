// Dashboard daring di ponsel (15 Des 2026): sambung ulang cepat dan file statis yang dapat di-cache.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { sameHostWsUrl } from '../js/server-session.js';
import { WebSocketSource } from '../js/sources/websocket.js';
import { createStaticHandler } from '../tools/static.mjs';

test('websocket: alamat mengikuti host halaman', () => {
  assert.equal(sameHostWsUrl({ protocol: 'https:', host: 'rfid.contoh.id' }), 'wss://rfid.contoh.id/ws');
  assert.equal(sameHostWsUrl({ protocol: 'http:', host: 'localhost:8787' }), 'ws://localhost:8787/ws');
});

test('websocket: halaman dibuka lagi = langsung sambung; jabat tangan menggantung diputus', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const made = [];
  class FakeWebSocket {
    constructor() { this.readyState = 0; made.push(this); }
    close() { this.readyState = 3; this.onclose?.(); }
  }
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  const before = { WebSocket: globalThis.WebSocket, document: globalThis.document };
  Object.assign(globalThis, { WebSocket: FakeWebSocket, document: doc });
  t.after(() => Object.assign(globalThis, before));
  const source = new WebSocketSource({ url: 'ws://x/ws', onData() {}, onStatus() {} });
  source.start();
  t.mock.timers.tick(7999);
  assert.equal(made[0].readyState, 0);
  t.mock.timers.tick(1);
  assert.equal(made[0].readyState, 3, 'jabat tangan diputus sesudah 8 detik');
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(made.length, 1, 'layar mati tidak memicu sambungan');
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(made.length, 2, 'layar menyala langsung menyambung');
  doc.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(1000);
  assert.equal(made.length, 2, 'tidak ada sambungan ganda');
  made[1].readyState = 1;
  made[1].onopen();
  t.mock.timers.tick(60000);
  assert.equal(made[1].readyState, 1, 'sambungan yang sudah terbuka tidak diputus');
  await source.stop();
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(made.length, 2, 'sesudah dihentikan tidak menyambung lagi');
});

test('file statis: ETag menjawab 304, vendor di-cache, kode selalu dicek', async (t) => {
  const server = createServer(createStaticHandler(fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const get = (path, headers) => fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers });
  const first = await get('/js/main.js');
  const etag = first.headers.get('etag');
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-cache');
  for (const tag of [etag, `W/${etag}`, etag.replace(/"$/, '-gzip"')]) {
    const again = await get('/js/main.js', { 'If-None-Match': tag });
    assert.equal(again.status, 304, tag);
    assert.equal(await again.text(), '');
  }
  assert.equal((await get('/js/main.js', { 'If-None-Match': '"lain"' })).status, 200);
  assert.match((await get('/vendor/three/three.module.min.js')).headers.get('cache-control'), /max-age=604800/);
});
