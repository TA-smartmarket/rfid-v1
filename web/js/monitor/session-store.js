// Penyimpanan sesi uji di localStorage (atau objek lain dengan getItem/setItem/removeItem).
// Tidak pernah menghapus sesi secara otomatis: data uji untuk laporan hanya hilang
// bila pengguna menghapusnya sendiri.

import { stopSession } from './session.js';

export const MAX_SESSIONS = 20;
const INDEX_KEY = 'monitor.sessions';
const itemKey = (id) => `monitor.session.${id}`;
const FORMAT_VERSION = 1;

// Sampel disimpan sebagai array [t, raw, weightG, noiseG, stable, scanPending]
// dengan boolean 1/0; sesi 30 menit sekitar 70 KB.
const packSample = (s) => [s.t, s.raw, s.weightG, s.noiseG, s.stable ? 1 : 0, s.scanPending ? 1 : 0];
const unpackSample = ([t, raw, weightG, noiseG, stable, scanPending]) =>
  ({ t, raw, weightG, noiseG, stable: stable === 1, scanPending: scanPending === 1 });

function pack(session) {
  return JSON.stringify({ v: FORMAT_VERSION, ...session, samples: session.samples.map(packSample) });
}

function unpack(text) {
  const data = JSON.parse(text);
  if (data?.v !== FORMAT_VERSION || !Array.isArray(data.samples)) return null;
  const { v, ...session } = data;
  return { ...session, samples: data.samples.map(unpackSample) };
}

// Cukup untuk menampilkan daftar sesi tanpa memuat sampelnya.
const meta = (s) => ({
  id: s.id, name: s.name, type: s.type, startedAt: s.startedAt, stoppedAt: s.stoppedAt, stopReason: s.stopReason,
});

// storage boleh null (mis. localStorage diblokir browser); semua operasi lalu gagal
// dengan pesan di `lastError` tanpa melempar exception.
export function createSessionStore(storage) {
  const store = { lastError: null };

  const fail = (message) => {
    store.lastError = message;
    return false;
  };

  function readIndex() {
    if (!storage) throw new Error('penyimpanan browser tidak tersedia');
    const text = storage.getItem(INDEX_KEY);
    if (text === null) return [];
    const list = JSON.parse(text);
    if (!Array.isArray(list)) throw new Error('indeks sesi rusak');
    return list;
  }

  store.list = () => {
    try {
      return readIndex().slice().sort((a, b) => b.startedAt - a.startedAt);
    } catch (err) {
      fail(err.message);
      return [];
    }
  };

  store.load = (id) => {
    try {
      if (!storage) throw new Error('penyimpanan browser tidak tersedia');
      const text = storage.getItem(itemKey(id));
      return text === null ? null : unpack(text);
    } catch (err) {
      fail(`sesi ${id} tidak bisa dibaca: ${err.message}`);
      return null;
    }
  };

  store.save = (session) => {
    let index;
    try {
      index = readIndex();
    } catch (err) {
      return fail(err.message);
    }
    const existing = index.findIndex((m) => m.id === session.id);
    if (existing < 0 && index.length >= MAX_SESSIONS) {
      return fail(`penyimpanan penuh: hapus sesi lama (maks. ${MAX_SESSIONS})`);
    }
    const next = index.slice();
    if (existing < 0) next.push(meta(session));
    else next[existing] = meta(session);
    try {
      storage.setItem(itemKey(session.id), pack(session));
    } catch (err) {
      return fail(`gagal menyimpan sesi: ${err.name ?? err.message}`);
    }
    try {
      storage.setItem(INDEX_KEY, JSON.stringify(next));
    } catch (err) {
      // Sesi baru tanpa entri indeks tidak akan pernah tampil; bersihkan salinannya.
      if (existing < 0) {
        try { storage.removeItem(itemKey(session.id)); } catch { /* tetap laporkan error asal */ }
      }
      return fail(`gagal menyimpan indeks sesi: ${err.name ?? err.message}`);
    }
    store.lastError = null;
    return true;
  };

  store.remove = (id) => {
    try {
      const index = readIndex();
      storage.setItem(INDEX_KEY, JSON.stringify(index.filter((m) => m.id !== id)));
      storage.removeItem(itemKey(id));
      store.lastError = null;
      return true;
    } catch (err) {
      return fail(`gagal menghapus sesi: ${err.message}`);
    }
  };

  // Sesi yang masih aktif saat tab ditutup ditandai 'terhenti'. Waktu berhentinya
  // adalah sampel terakhir yang sempat tersimpan, bukan waktu halaman dibuka lagi.
  store.recoverActive = () => {
    const recovered = [];
    for (const m of store.list()) {
      if (m.stoppedAt !== null) continue;
      const session = store.load(m.id);
      if (!session) continue;
      stopSession(session, { t: session.samples.at(-1)?.t ?? session.startedAt, reason: 'terhenti' });
      if (store.save(session)) recovered.push(session.id);
    }
    return recovered;
  };

  return store;
}
