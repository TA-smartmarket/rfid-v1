import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, addSample, addMark, stopSession } from '../js/monitor/session.js';
import { createSessionStore, MAX_SESSIONS } from '../js/monitor/session-store.js';

// Pengganti localStorage. failOn: nama kunci (atau 'all') yang membuat setItem melempar error.
class FakeStorage {
  constructor() {
    this.map = new Map();
    this.failOn = null;
  }

  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }

  setItem(k, v) {
    if (this.failOn === 'all' || this.failOn === k) {
      const err = new Error('quota');
      err.name = 'QuotaExceededError';
      throw err;
    }
    this.map.set(k, String(v));
  }

  removeItem(k) { this.map.delete(k); }
}

function makeSession(id, startedAt = 0, { stop = true } = {}) {
  const s = createSession({ id, name: `uji ${id}`, type: 'akurasi', refG: 174, factor: -483.69, durationMs: 300000, startedAt });
  addSample(s, { t: startedAt + 1000, raw: 227589, weightG: 174.2, noiseG: 1, stable: true, scanPending: false });
  addSample(s, { t: startedAt + 2000, raw: null, weightG: null, noiseG: null, stable: false, scanPending: true });
  addMark(s, { kind: 'event', t: startedAt + 1500, event: 'RFID_SCAN', uid: 'AA11', deltaG: null, weightG: 174, seq: 3, uptimeMs: 9000 });
  addMark(s, { kind: 'tare', t: startedAt + 1600 });
  if (stop) stopSession(s, { t: startedAt + 3000, reason: 'manual' });
  return s;
}

test('save lalu load mengembalikan sesi yang sama persis', () => {
  const store = createSessionStore(new FakeStorage());
  const s = makeSession('a');
  assert.equal(store.save(s), true);
  assert.equal(store.lastError, null);
  assert.deepEqual(store.load('a'), s);
});

test('sampel disimpan sebagai array ringkas dengan boolean 1/0', () => {
  const storage = new FakeStorage();
  createSessionStore(storage).save(makeSession('a'));
  const raw = JSON.parse(storage.getItem('monitor.session.a'));
  assert.equal(raw.v, 1);
  assert.deepEqual(raw.samples, [[1000, 227589, 174.2, 1, 1, 0], [2000, null, null, null, 0, 1]]);
});

test('list mengembalikan metadata, terbaru dulu', () => {
  const store = createSessionStore(new FakeStorage());
  store.save(makeSession('lama', 1000));
  store.save(makeSession('baru', 5000));
  assert.deepEqual(store.list().map((m) => m.id), ['baru', 'lama']);
  assert.deepEqual(store.list()[0], {
    id: 'baru', name: 'uji baru', type: 'akurasi', startedAt: 5000, stoppedAt: 8000, stopReason: 'manual',
  });
});

test('menyimpan ulang sesi yang sama tidak menggandakan indeks', () => {
  const store = createSessionStore(new FakeStorage());
  const s = makeSession('a', 0, { stop: false });
  store.save(s);
  stopSession(s, { t: 9000, reason: 'durasi' });
  store.save(s);
  assert.equal(store.list().length, 1);
  assert.equal(store.list()[0].stoppedAt, 9000);
  assert.equal(store.list()[0].stopReason, 'durasi');
  assert.equal(store.load('a').stopReason, 'durasi');
});

test(`batas ${MAX_SESSIONS} sesi: sesi baru ditolak, tidak ada yang dihapus, sesi lama tetap bisa diperbarui`, () => {
  const storage = new FakeStorage();
  const store = createSessionStore(storage);
  for (let i = 0; i < MAX_SESSIONS; i++) assert.equal(store.save(makeSession(`s${i}`, i * 10000)), true);
  const keysBefore = [...storage.map.keys()];

  assert.equal(store.save(makeSession('baru', 999999)), false);
  assert.equal(store.lastError, `penyimpanan penuh: hapus sesi lama (maks. ${MAX_SESSIONS})`);
  assert.deepEqual([...storage.map.keys()], keysBefore);
  assert.equal(store.list().length, MAX_SESSIONS);

  const s0 = store.load('s0');
  s0.name = 'diganti';
  assert.equal(store.save(s0), true);
  assert.equal(store.lastError, null);
});

test('setItem yang melempar error: save gagal tanpa exception, data lama utuh', () => {
  const storage = new FakeStorage();
  const store = createSessionStore(storage);
  store.save(makeSession('a'));
  storage.failOn = 'all';
  assert.doesNotThrow(() => assert.equal(store.save(makeSession('b', 5000)), false));
  assert.equal(store.lastError, 'gagal menyimpan sesi: QuotaExceededError');
  assert.deepEqual(store.list().map((m) => m.id), ['a']);
  assert.notEqual(store.load('a'), null);
});

test('gagal menulis indeks: salinan sesi baru dibersihkan', () => {
  const storage = new FakeStorage();
  const store = createSessionStore(storage);
  storage.failOn = 'monitor.sessions';
  assert.equal(store.save(makeSession('a')), false);
  assert.equal(store.lastError, 'gagal menyimpan indeks sesi: QuotaExceededError');
  assert.equal(storage.getItem('monitor.session.a'), null);
});

test('storage null: semua operasi gagal dengan pesan, tanpa exception', () => {
  const store = createSessionStore(null);
  assert.deepEqual(store.list(), []);
  assert.equal(store.lastError, 'penyimpanan browser tidak tersedia');
  assert.equal(store.save(makeSession('a')), false);
  assert.equal(store.load('a'), null);
  assert.equal(store.remove('a'), false);
  assert.deepEqual(store.recoverActive(), []);
});

test('remove hanya menghapus sesi yang diminta', () => {
  const store = createSessionStore(new FakeStorage());
  store.save(makeSession('a'));
  store.save(makeSession('b', 5000));
  assert.equal(store.remove('a'), true);
  assert.deepEqual(store.list().map((m) => m.id), ['b']);
  assert.equal(store.load('a'), null);
  assert.notEqual(store.load('b'), null);
});

test('JSON rusak di storage tidak membuat error', () => {
  const storage = new FakeStorage();
  storage.map.set('monitor.sessions', '{rusak');
  storage.map.set('monitor.session.x', '{rusak');
  const store = createSessionStore(storage);
  assert.deepEqual(store.list(), []);
  assert.ok(store.lastError);
  assert.equal(store.load('x'), null);
});

test('recoverActive menandai sesi aktif sebagai terhenti pada sampel terakhir', () => {
  const store = createSessionStore(new FakeStorage());
  store.save(makeSession('selesai'));
  store.save(makeSession('aktif', 10000, { stop: false }));
  assert.deepEqual(store.recoverActive(), ['aktif']);
  const s = store.load('aktif');
  assert.equal(s.stopReason, 'terhenti');
  assert.equal(s.stoppedAt, 12000);              // sampel terakhir, bukan waktu reload
  assert.equal(store.load('selesai').stopReason, 'manual');
  assert.deepEqual(store.recoverActive(), []);   // pemanggilan kedua tidak berbuat apa-apa
});
