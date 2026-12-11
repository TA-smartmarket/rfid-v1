// Klien log disk: mengirim baris Serial ke /api/log di serve.mjs per batch.
// Juga menyimpan baris 10 menit terakhir di memori untuk laporan bug, dari semua sumber.
// Murni terhadap DOM; fetch, jam, dan timer disuntikkan agar dapat dites dengan node --test.
// Spec: docs/superpowers/specs/2026-12-11-log-disk-dan-laporan-bug-design.md bagian 4 dan 7.

export const FLUSH_MS = 1000;
export const BATCH_MAX = 200;
export const HOLD_MAX = 5000;
export const RECENT_MS = 10 * 60 * 1000;

// Sumber yang ditulis ke disk. WebSocket tidak, agar beberapa layar tidak menulis log ganda.
export function shouldLog(source, { logDemo = false } = {}) {
  return source === 'serial' || (source === 'demo' && logDemo);
}

export function createLogClient({
  fetchFn = (...a) => fetch(...a), now = () => Date.now(),
  timers = { setInterval: (f, ms) => setInterval(f, ms), clearInterval: (h) => clearInterval(h) },
  endpoint = '/api/log', logDemo = false, onChange = () => {},
} = {}) {
  const st = {
    mode: 'off',          // off | on | error
    reason: 'belum tersambung',
    file: null, id: null, source: null, page: '',
    pending: [], dropped: 0, unsupported: false,
  };
  let generation = 0;     // Naik setiap koneksi baru; respons milik koneksi lama diabaikan.
  let recent = [];
  let timer = null;
  let flushing = null;
  let opening = null;

  const status = () => ({ mode: st.mode, reason: st.reason, file: st.file, pending: st.pending.length, dropped: st.dropped });
  const change = () => onChange(status());

  async function post(path, body) {
    const res = await fetchFn(`${endpoint}/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* bukan JSON, mis. 404 dari server statis */ }
    return { status: res.status, data };
  }

  function fail(reason) {
    st.mode = 'error';
    st.reason = reason;
  }

  function open() {
    if (opening) return opening;
    const gen = generation;
    opening = (async () => {
      try {
        const r = await post('open', { source: st.source, page: st.page, startedAt: now() });
        if (gen !== generation) return;
        if (r.status === 404) {
          st.unsupported = true;
          st.mode = 'off';
          st.reason = 'server tanpa /api/log; buka dashboard lewat node tools/serve.mjs';
          st.pending = [];
        } else if (r.status === 200 && r.data?.id) {
          Object.assign(st, { id: r.data.id, file: r.data.file, mode: 'on', reason: '' });
        } else {
          fail(r.data?.error ?? `server menjawab ${r.status}`);
        }
      } catch (err) {
        if (gen === generation) fail(`server tidak terjangkau: ${err.message}`);
      } finally {
        opening = null;
        if (gen === generation) change();
      }
    })();
    return opening;
  }

  function trimPending() {
    const extra = st.pending.length - HOLD_MAX;
    if (extra > 0) {
      st.pending.splice(0, extra);
      st.dropped += extra;
    }
  }

  async function flushOnce() {
    if (!st.source || st.unsupported) return;
    const gen = generation;
    if (!st.id) {
      await open();
      if (gen !== generation) return;
      if (!st.id) {
        trimPending();
        return;
      }
    }
    if (st.pending.length === 0) return;
    const batch = st.pending.slice(0, HOLD_MAX);
    const note = st.dropped
      ? [{ t: now(), dir: '#', text: `${st.dropped} baris dibuang karena log disk sempat gagal ditulis` }]
      : [];
    try {
      const r = await post('lines', { id: st.id, lines: [...note, ...batch] });
      if (gen !== generation) return;
      if (r.status === 200) {
        st.pending.splice(0, batch.length);
        st.dropped = 0;
        Object.assign(st, { file: r.data?.file ?? st.file, mode: 'on', reason: '' });
      } else if (r.status === 410) {
        st.id = null;   // Server dijalankan ulang: buka file baru pada flush berikutnya.
      } else {
        fail(r.data?.error ?? `server menjawab ${r.status}`);
      }
    } catch (err) {
      if (gen !== generation) return;
      fail(`server tidak terjangkau: ${err.message}`);
    }
    trimPending();
    change();
  }

  // Satu flush pada satu waktu.
  function flush() {
    flushing ??= flushOnce().finally(() => { flushing = null; });
    return flushing;
  }

  function stopTimer() {
    if (timer !== null) timers.clearInterval(timer);
    timer = null;
  }

  // Menutup koneksi sekarang (sinkron); baris tertahan dikembalikan untuk dikirim terakhir kali.
  function reset(reason) {
    stopTimer();
    generation += 1;
    const last = { id: st.id, lines: st.pending };
    Object.assign(st, { source: null, id: null, file: null, pending: [] });
    if (!st.unsupported) Object.assign(st, { mode: 'off', reason });
    return last;
  }

  async function saveFolder(path, body) {
    if (st.id) await flush();   // Pastikan baris terakhir sudah ada di file koneksi.
    let r;
    try {
      r = await post(path, body);
    } catch (err) {
      throw new Error(`server tidak terjangkau: ${err.message}`);
    }
    if (r.status === 404) throw new Error('server tanpa /api/log; buka dashboard lewat node tools/serve.mjs');
    if (r.status !== 200) throw new Error(r.data?.error ?? `server menjawab ${r.status}`);
    return r.data;
  }

  return {
    status,
    flush,

    // Dipanggil saat sumber tersambung. Sumber yang tidak dicatat tetap mengisi memori 10 menit.
    begin(source, page = '') {
      reset('sumber berganti');
      if (st.unsupported) {
        change();
        return;
      }
      if (!shouldLog(source, { logDemo })) {
        st.reason = `sumber ${source} tidak ditulis ke disk`;
        change();
        return;
      }
      Object.assign(st, { source, page, reason: 'membuka file…' });
      timer = timers.setInterval(() => { flush(); }, FLUSH_MS);
      flush();
    },

    // Dipanggil saat sumber putus.
    async end() {
      const last = reset('sumber putus');
      change();
      if (last.id && last.lines.length) {
        try { await post('lines', { id: last.id, lines: last.lines }); } catch { /* sumber sudah putus */ }
      }
    },

    // dir: '<' dari ESP32, '>' perintah ke ESP32.
    record(dir, text, t = now()) {
      const line = { t, dir, text };
      recent.push(line);
      if (t - recent[0].t > RECENT_MS + 60000) recent = recent.filter((l) => t - l.t <= RECENT_MS);
      if (!st.source || st.unsupported) return;
      st.pending.push(line);
      if (st.pending.length >= BATCH_MAX) flush();
    },

    recentLines(t = now()) {
      return recent.filter((l) => t - l.t <= RECENT_MS);
    },

    saveSession: (body) => saveFolder('session', body),
    saveBug: (body) => saveFolder('bug', body),
  };
}
