// Dashboard daring: halaman memeriksa /api/sesi sebelum membuka WebSocket (browser tidak dapat membaca 401 WebSocket).
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkServerSession } from '../js/server-session.js';

const loc = () => ({ pathname: '/monitor.html', search: '?ws=auto', assigned: null, assign(url) { this.assigned = url; } });
const reply = (status, body) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('sesi: mode server bila /api/sesi 200', async () => {
  const l = loc();
  assert.deepEqual(await checkServerSession({ fetchImpl: reply(200, { mode: 'server', user: 'faris' }), loc: l }),
    { mode: 'server', user: 'faris' });
  assert.equal(l.assigned, null);
});

test('sesi: 401 diarahkan ke /login dengan next', async () => {
  const l = loc();
  assert.deepEqual(await checkServerSession({ fetchImpl: reply(401), loc: l }), { mode: 'login' });
  assert.equal(l.assigned, '/login?next=%2Fmonitor.html%3Fws%3Dauto');
});

test('sesi: 404, jaringan gagal, atau isi aneh = mode laptop', async () => {
  for (const fetchImpl of [reply(404), async () => { throw new Error('offline'); }, reply(200, { mode: 'lain' }),
    async () => ({ status: 200, ok: true, json: async () => { throw new Error('bukan json'); } })]) {
    const l = loc();
    assert.deepEqual(await checkServerSession({ fetchImpl, loc: l }), { mode: 'lokal' });
    assert.equal(l.assigned, null);
  }
});
