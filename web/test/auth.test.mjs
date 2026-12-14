// Login dashboard daring (bridge --server). Spec: docs/superpowers/specs/2026-12-14-dashboard-rfid-daring-design.md bagian 5.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  SESSION_COOKIE, SESSION_TTL_MS, createAccount, verifyPassword, signSession, readSession,
  parseCookies, createLoginLimiter, clientAddress, safeNext, createAuthGate,
} from '../tools/bridge/auth.mjs';
import { isServerCommand } from '../tools/bridge/mqtt-source.mjs';

const account = createAccount('faris', 'rahasia-123');
const DAY = 24 * 3600 * 1000;

test('auth: password di-hash scrypt dan diverifikasi tanpa menyimpan teks asli', () => {
  assert.equal(account.user, 'faris');
  assert.ok(!JSON.stringify(account).includes('rahasia-123'));
  assert.ok(verifyPassword(account, 'faris', 'rahasia-123'));
  assert.ok(!verifyPassword(account, 'faris', 'rahasia-124'));
  assert.ok(!verifyPassword(account, 'Faris', 'rahasia-123'));
  assert.ok(!verifyPassword(account, 'faris', ''));
  assert.throws(() => createAccount('faris', 'pendek'), /minimal 8/);
  assert.throws(() => createAccount('', 'rahasia-123'), /user/);
  const other = createAccount('faris', 'rahasia-123');
  assert.notEqual(other.salt, account.salt, 'salt acak');
  assert.notEqual(other.secret, account.secret, 'kunci HMAC acak');
});

test('auth: sesi bertanda tangan, kedaluwarsa 30 hari, dan batal bila diubah atau kunci diganti', () => {
  const now = 1_000_000;
  const token = signSession(account, now);
  assert.equal(readSession(account, token, now + 1000), 'faris');
  assert.equal(readSession(account, token, now + SESSION_TTL_MS - 1), 'faris');
  assert.equal(readSession(account, token, now + SESSION_TTL_MS + 1), null, 'kedaluwarsa');
  assert.equal(SESSION_TTL_MS, 30 * DAY);
  const [body, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ u: 'faris', e: now + 365 * DAY })).toString('base64url');
  assert.equal(readSession(account, `${forged}.${sig}`, now), null, 'isi diubah');
  assert.equal(readSession(account, `${body}.${sig.slice(0, -2)}AA`, now), null, 'tanda tangan diubah');
  assert.equal(readSession(createAccount('faris', 'rahasia-123'), token, now), null, 'akun dibuat ulang');
  for (const bad of [undefined, '', 'x', 'a.b.c', '.', `${body}.`]) assert.equal(readSession(account, bad, now), null);
});

test('auth: cookie, next aman, dan alamat klien di belakang Caddy', () => {
  assert.deepEqual(parseCookies('a=1; rfid_sesi=abc.def; b=x%20y'), { a: '1', rfid_sesi: 'abc.def', b: 'x y' });
  assert.deepEqual(parseCookies(undefined), {});
  assert.equal(safeNext('/monitor.html?x=1'), '/monitor.html?x=1');
  for (const bad of ['//evil.example', 'https://evil.example', '/\\evil', '', undefined, 'monitor.html']) {
    assert.equal(safeNext(bad), '/');
  }
  const req = (remote, xff) => ({ socket: { remoteAddress: remote }, headers: xff ? { 'x-forwarded-for': xff } : {} });
  assert.equal(clientAddress(req('127.0.0.1', '1.2.3.4, 5.6.7.8')), '5.6.7.8', 'nilai terakhir dari Caddy');
  assert.equal(clientAddress(req('127.0.0.1')), '127.0.0.1');
  assert.equal(clientAddress(req('9.9.9.9', '1.2.3.4')), '9.9.9.9', 'header dari luar loopback diabaikan');
});

test('auth: pembatas login 5 gagal per 15 menit per alamat', () => {
  const lim = createLoginLimiter();
  const t0 = 5_000_000;
  for (let i = 0; i < 5; ++i) {
    assert.ok(!lim.blocked('1.1.1.1', t0 + i));
    lim.fail('1.1.1.1', t0 + i);
  }
  assert.ok(lim.blocked('1.1.1.1', t0 + 10));
  assert.ok(!lim.blocked('2.2.2.2', t0 + 10), 'alamat lain tidak terpengaruh');
  assert.ok(!lim.blocked('1.1.1.1', t0 + 15 * 60 * 1000 + 10), 'jendela lewat');
  lim.fail('3.3.3.3', t0);
  lim.reset('3.3.3.3');
  assert.ok(!lim.blocked('3.3.3.3', t0));
});

test('auth: perintah yang boleh dari dashboard daring', () => {
  const hex = (t) => Buffer.from(t).toString('hex').toUpperCase();
  for (const ok of ['T', 'TARE', 'S', 'STATUS', 'PING', 'C', 'X', '207', '250.5', 'NET', 'WIFI LIST',
    `WIFI ADD ${hex('Lab Kampus')} ${hex('sandi-lab')}`, `WIFI ADD ${hex('Terbuka')}`, `WIFI DEL ${hex('Lab')}`]) {
    assert.ok(isServerCommand(ok), ok);
  }
  for (const bad of [`MQTT USER ${hex('a')} ${hex('b')}`, `MQTT HOST ${hex('x')} 1883`, 'CAL 207', 'H', 'R', 'RX T',
    'DEMO_REBOOT', 'WIFI ADD ZZ', `WIFI ADD ${hex('a'.repeat(33))}`, '', '1e5', '-5']) {
    assert.ok(!isServerCommand(bad), bad);
  }
});

// ---------- Gerbang HTTP ----------

function fakeReq({ method = 'GET', url = '/', cookie, body = '', remote = '127.0.0.1', headers = {} } = {}) {
  const req = new EventEmitter();
  Object.assign(req, { method, url, socket: { remoteAddress: remote },
    headers: { host: 'rfid.contoh.id', ...(cookie ? { cookie } : {}), ...headers } });
  setImmediate(() => { if (body) req.emit('data', Buffer.from(body)); req.emit('end'); });
  return req;
}
function fakeRes() {
  const res = { status: 0, headers: {}, body: '' };
  res.writeHead = (status, headers = {}) => { res.status = status; Object.assign(res.headers, headers); return res; };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.end = (b = '') => { res.body += b; res.ended = true; return res; };
  return res;
}

test('gerbang: tanpa sesi halaman diarahkan ke /login, API 401, aset login terbuka', async () => {
  let now = 10_000_000;
  const gate = createAuthGate({ account, now: () => now });
  for (const [url, status, location] of [
    ['/', 302, '/login?next=%2F'],
    ['/monitor.html?ws=auto', 302, '/login?next=%2Fmonitor.html%3Fws%3Dauto'],
    ['/js/main.js', 401],
    ['/api/log/open', 401],
    ['/api/sesi', 401],
  ]) {
    const res = fakeRes();
    assert.equal(await gate.handle(fakeReq({ url }), res), true, url);
    assert.equal(res.status, status, url);
    if (location) assert.equal(res.headers.Location, location);
  }
  for (const url of ['/login.html', '/js/login.js', '/css/login.css', '/vendor/monolith/colors.css', '/vendor/fonts/x.woff2']) {
    assert.equal(await gate.handle(fakeReq({ url }), fakeRes()), false, `${url} disajikan tanpa login`);
  }
  const loginPage = fakeReq({ url: '/login?next=%2F' });
  assert.equal(await gate.handle(loginPage, fakeRes()), false);
  assert.equal(loginPage.url, '/login.html?next=%2F', '/login dipetakan ke login.html');
});

test('gerbang: login, cookie sesi, /api/sesi, logout, dan pembatas', async () => {
  let now = 20_000_000;
  const gate = createAuthGate({ account, now: () => now });
  const form = (user, password, next = '/monitor.html') =>
    new URLSearchParams({ user, password, next }).toString();

  let res = fakeRes();
  await gate.handle(fakeReq({ method: 'POST', url: '/login', body: form('faris', 'salah-sekali') }), res);
  assert.equal(res.status, 303);
  assert.equal(res.headers.Location, '/login?gagal=1&next=%2Fmonitor.html');
  assert.ok(!res.headers['Set-Cookie']);

  res = fakeRes();
  await gate.handle(fakeReq({ method: 'POST', url: '/login', body: form('faris', 'rahasia-123') }), res);
  assert.equal(res.status, 303);
  assert.equal(res.headers.Location, '/monitor.html');
  const cookie = res.headers['Set-Cookie'];
  assert.match(cookie, new RegExp(`^${SESSION_COOKIE}=[^;]+; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000$`));
  const sesi = cookie.split(';')[0];

  assert.equal(await gate.handle(fakeReq({ url: '/index.html', cookie: sesi }), fakeRes()), false, 'halaman terbuka');
  assert.equal(await gate.handle(fakeReq({ url: '/api/log/open', cookie: sesi }), fakeRes()), false, 'API terbuka');
  res = fakeRes();
  assert.equal(await gate.handle(fakeReq({ url: '/api/sesi', cookie: sesi }), res), true);
  assert.deepEqual(JSON.parse(res.body), { mode: 'server', user: 'faris' });

  res = fakeRes();
  await gate.handle(fakeReq({ method: 'POST', url: '/logout', cookie: sesi }), res);
  assert.equal(res.status, 303);
  assert.equal(res.headers.Location, '/login');
  assert.match(res.headers['Set-Cookie'], /^rfid_sesi=; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=0$/);

  now += SESSION_TTL_MS + 1;
  res = fakeRes();
  await gate.handle(fakeReq({ url: '/', cookie: sesi }), res);
  assert.equal(res.status, 302, 'sesi kedaluwarsa');

  // 5 kali gagal dari satu alamat (lewat Caddy) -> password benar pun ditolak sementara.
  const xff = { 'x-forwarded-for': '7.7.7.7' };
  for (let i = 0; i < 5; ++i) {
    await gate.handle(fakeReq({ method: 'POST', url: '/login', body: form('faris', 'x'), headers: xff }), fakeRes());
  }
  res = fakeRes();
  await gate.handle(fakeReq({ method: 'POST', url: '/login', body: form('faris', 'rahasia-123'), headers: xff }), res);
  assert.equal(res.headers.Location, '/login?tunggu=1&next=%2Fmonitor.html');
  assert.ok(!res.headers['Set-Cookie']);
  res = fakeRes();
  await gate.handle(fakeReq({ method: 'POST', url: '/login', body: form('faris', 'rahasia-123', '//evil.example') }), res);
  assert.equal(res.headers.Location, '/', 'next ke situs lain diabaikan; alamat lain tidak diblokir');
});

test('gerbang: body login terlalu besar ditolak', async () => {
  const gate = createAuthGate({ account });
  const res = fakeRes();
  await gate.handle(fakeReq({ method: 'POST', url: '/login', body: 'x'.repeat(5000) }), res);
  assert.equal(res.status, 413);
});

test('gerbang: handshake WebSocket butuh sesi dan Origin yang sama', () => {
  const now = 30_000_000;
  const gate = createAuthGate({ account, now: () => now });
  const sesi = `${SESSION_COOKIE}=${signSession(account, now)}`;
  const up = (cookie, origin) => ({ socket: { remoteAddress: '127.0.0.1' },
    headers: { host: 'rfid.contoh.id', ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) } });
  assert.deepEqual(gate.checkUpgrade(up(sesi, 'https://rfid.contoh.id')), { ok: true });
  assert.deepEqual(gate.checkUpgrade(up(undefined, 'https://rfid.contoh.id')), { ok: false, status: 401 });
  assert.deepEqual(gate.checkUpgrade(up(sesi, 'https://evil.example')), { ok: false, status: 403 });
  assert.deepEqual(gate.checkUpgrade(up(sesi)), { ok: false, status: 403 });
});
