// Login dashboard daring untuk bridge.mjs --server (di belakang Caddy).
// Spec: docs/superpowers/specs/2026-12-14-dashboard-rfid-daring-design.md bagian 5.
// Satu akun. Password di-hash scrypt; sesi berupa cookie bertanda tangan HMAC-SHA256 tanpa state di server.

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'rfid_sesi';
export const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
export const MIN_PASSWORD = 8;
const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 64;
const MAX_LOGIN_BODY = 4096;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
// Boleh dibuka tanpa login: halaman login dan aset tampilannya saja.
const PUBLIC_PREFIXES = ['/vendor/monolith/', '/vendor/fonts/'];
const PUBLIC_PATHS = new Set(['/login.html', '/js/login.js', '/css/login.css']);

const hashOf = (password, salt) => scryptSync(String(password), Buffer.from(salt, 'hex'), KEY_LEN, SCRYPT);

export function createAccount(user, password) {
  if (typeof user !== 'string' || !/^[A-Za-z0-9_.-]{1,32}$/.test(user)) {
    throw new Error('Nama user hanya huruf, angka, _ . - (1-32 karakter).');
  }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    throw new Error(`Password minimal ${MIN_PASSWORD} karakter.`);
  }
  const salt = randomBytes(16).toString('hex');
  return {
    user,
    salt,
    hash: hashOf(password, salt).toString('hex'),
    // Kunci HMAC sesi. Akun dibuat ulang -> kunci baru -> semua sesi lama batal.
    secret: randomBytes(32).toString('hex'),
    created: new Date().toISOString(),
  };
}

const sameText = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

export function verifyPassword(account, user, password) {
  if (typeof password !== 'string' || password === '') return false;
  const expected = Buffer.from(account.hash, 'hex');
  const actual = hashOf(password, account.salt);
  const passOk = actual.length === expected.length && timingSafeEqual(actual, expected);
  return sameText(user, account.user) && passOk;
}

const mac = (account, body) => createHmac('sha256', Buffer.from(account.secret, 'hex')).update(body).digest('base64url');

export function signSession(account, nowMs) {
  const body = Buffer.from(JSON.stringify({ u: account.user, e: nowMs + SESSION_TTL_MS })).toString('base64url');
  return `${body}.${mac(account, body)}`;
}

// Mengembalikan nama user bila token sah dan belum kedaluwarsa, selain itu null.
export function readSession(account, token, nowMs) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  if (!sameText(mac(account, parts[0]), parts[1])) return null;
  try {
    const { u, e } = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    return u === account.user && Number.isFinite(e) && nowMs < e ? u : null;
  } catch {
    return null;
  }
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch { /* cookie rusak diabaikan */ }
  }
  return out;
}

// Hanya path relatif di situs ini; selain itu ke beranda (mencegah open redirect).
export function safeNext(next) {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') ? next : '/';
}

// Di belakang Caddy semua koneksi datang dari loopback; alamat asli ada di nilai terakhir X-Forwarded-For.
// Header dari koneksi bukan loopback diabaikan karena dapat dipalsukan klien.
export function clientAddress(req) {
  const remote = req.socket?.remoteAddress ?? '';
  const xff = req.headers?.['x-forwarded-for'];
  if (!LOOPBACK.has(remote) || typeof xff !== 'string' || !xff.trim()) return remote;
  return xff.split(',').map((s) => s.trim()).filter(Boolean).pop() ?? remote;
}

export function createLoginLimiter({ max = 5, windowMs = 15 * 60 * 1000, maxAddresses = 10000 } = {}) {
  const fails = new Map();   // alamat -> waktu kegagalan dalam jendela
  const recent = (ip, now) => (fails.get(ip) ?? []).filter((t) => now - t < windowMs);
  return {
    blocked(ip, now) {
      return recent(ip, now).length >= max;
    },
    fail(ip, now) {
      if (!fails.has(ip) && fails.size >= maxAddresses) {
        for (const [k, list] of fails) if (!list.some((t) => now - t < windowMs)) fails.delete(k);
        if (fails.size >= maxAddresses) fails.delete(fails.keys().next().value);
      }
      fails.set(ip, [...recent(ip, now), now]);
    },
    reset(ip) {
      fails.delete(ip);
    },
  };
}

const cookieHeader = (value, maxAgeS) =>
  `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeS}`;

function readForm(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (c) => {
      if (tooLarge) return;
      size += c.length;
      if (size > MAX_LOGIN_BODY) {
        tooLarge = true;
        reject(Object.assign(new Error('body terlalu besar'), { status: 413 }));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (!tooLarge) resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))); });
    req.on('error', reject);
  });
}

const isPage = (path) => path === '/' || path.endsWith('.html') || !/\.[a-z0-9]+$/i.test(path);

// handle(req, res): true bila gerbang sudah menjawab; false bila request boleh diteruskan ke handler lain
// (/login dipetakan ke /login.html lewat req.url). checkUpgrade(req): untuk handshake WebSocket /ws.
export function createAuthGate({ account, now = Date.now, limiter = createLoginLimiter() }) {
  const userOf = (req) => readSession(account, parseCookies(req.headers.cookie)[SESSION_COOKIE], now());
  const redirect = (res, status, location, extra = {}) => {
    res.writeHead(status, { Location: location, 'Cache-Control': 'no-store', ...extra });
    res.end();
    return true;
  };

  async function login(req, res) {
    let form;
    try {
      form = await readForm(req);
    } catch (err) {
      res.writeHead(err.status ?? 400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Permintaan tidak sah');
      return true;
    }
    const next = safeNext(form.get('next') ?? undefined);
    const back = (flag) => `/login?${flag}=1&next=${encodeURIComponent(next)}`;
    const ip = clientAddress(req);
    const t = now();
    if (limiter.blocked(ip, t)) return redirect(res, 303, back('tunggu'));
    if (!verifyPassword(account, form.get('user') ?? '', form.get('password') ?? '')) {
      limiter.fail(ip, t);
      return redirect(res, 303, back('gagal'));
    }
    limiter.reset(ip);
    return redirect(res, 303, next, {
      'Set-Cookie': cookieHeader(signSession(account, t), Math.round(SESSION_TTL_MS / 1000)),
    });
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    if (path === '/login' && req.method === 'POST') return login(req, res);
    if (path === '/logout' && req.method === 'POST') return redirect(res, 303, '/login', { 'Set-Cookie': cookieHeader('', 0) });
    if (path === '/login') {
      req.url = `/login.html${url.search}`;
      return false;
    }
    if (PUBLIC_PATHS.has(path) || PUBLIC_PREFIXES.some((p) => path.startsWith(p))) return false;
    const user = userOf(req);
    if (user && path === '/api/sesi') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ mode: 'server', user }));
      return true;
    }
    if (user) return false;
    if (!path.startsWith('/api/') && (req.method === 'GET' || req.method === 'HEAD') && isPage(path)) {
      return redirect(res, 302, `/login?next=${encodeURIComponent(path + url.search)}`);
    }
    res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('Perlu login');
    return true;
  }

  // Origin wajib sama dengan Host agar halaman situs lain tidak dapat membuka WebSocket atas nama pengguna.
  function checkUpgrade(req) {
    if (!userOf(req)) return { ok: false, status: 401 };
    let originHost = null;
    try {
      originHost = new URL(req.headers.origin).host;
    } catch { /* Origin kosong atau rusak */ }
    return originHost && originHost === req.headers.host ? { ok: true } : { ok: false, status: 403 };
  }

  return { handle, checkUpgrade };
}
