// Penulis log ke disk untuk serve.mjs (dan kelak bridge.mjs). Tanpa dependensi dan tanpa HTTP.
// Semua nama file dibuat di sini; pemanggil tidak pernah memberi path.
// Spec: docs/superpowers/specs/2026-12-11-log-disk-dan-laporan-bug-design.md

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

export const MAX_LOG_BYTES = 20 * 1024 * 1024;
const SOURCES = ['serial', 'demo', 'websocket', 'mqtt'];

const pad = (n, w = 2) => String(n).padStart(w, '0');

// Waktu lokal ISO dengan milidetik dan zona, mis. 2026-12-11T16:30:12.345+07:00.
// Urutan teksnya sama dengan urutan waktu selama zona tidak berubah.
export function localIso(ms) {
  const d = new Date(ms);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:` +
    `${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}` +
    `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}
export const dateStamp = (ms) => localIso(ms).slice(0, 10);
export const timeStamp = (ms) => localIso(ms).slice(11, 19).replaceAll(':', '');

// Huruf kecil a-z0-9 dan tanda hubung, paling panjang 40 karakter.
export function slugify(text, fallback) {
  const slug = String(text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return slug || fallback;
}

// Satu baris log harus tetap satu baris.
const oneLine = (text) => String(text ?? '').replace(/[\r\n\t]+/g, ' ');

export function formatLogLine({ t, dir, text }) {
  const d = dir === '>' || dir === '#' ? dir : '<';
  return `${localIso(t)}\t${d}\t${oneLine(text)}\n`;
}

const ROOT_README = `# Log uji SMART MARKET

Folder ini ditulis dashboard web lewat \`web/tools/serve.mjs\` dan diabaikan git.

- \`serial/<tanggal>/<jam>_<sumber>.log\`: log Serial mentah per koneksi. Format baris: waktu, TAB, arah
  (\`<\` dari ESP32, \`>\` perintah ke ESP32, \`#\` catatan), TAB, teks.
- \`sesi/<tanggal>_<jam>_<nama>/\`: jurnal Sesi Uji (README.md, sesi.csv, grafik.png, serial.log).
- \`bug/<tanggal>_<jam>_<judul>/\`: laporan bug (README.md, serial.log, events.csv, state.json, console.txt).

Tidak ada penghapusan otomatis. Hapus folder lama sendiri bila tidak diperlukan.
`;

export function createLogSink({ root, now = () => Date.now() }) {
  const conns = new Map();   // id -> { path, stem, dir, part, bytes, source }
  const repoRoot = join(root, '..');
  const rel = (p) => relative(repoRoot, p).split(sep).join('/');

  function ensureRoot() {
    mkdirSync(root, { recursive: true });
    const readme = join(root, 'README.md');
    if (!existsSync(readme)) writeFileSync(readme, ROOT_README);
  }

  // Folder baru dengan akhiran -2, -3, ... bila nama sudah dipakai.
  function uniqueDir(parent, name) {
    mkdirSync(parent, { recursive: true });
    let dir = join(parent, name);
    for (let i = 2; existsSync(dir); i += 1) dir = join(parent, `${name}-${i}`);
    mkdirSync(dir);
    return dir;
  }

  function writeHeader(path, lines) {
    const text = lines.map((l) => `# ${oneLine(l)}\n`).join('');
    writeFileSync(path, text);
    return Buffer.byteLength(text);
  }

  // Baris log dengan waktu di antara from dan to (ms), dari semua file koneksi pada tanggal itu.
  // File diurutkan menurut nama (jam mulai); baris dalam file sudah urut waktu.
  function sliceLog(from, to) {
    const lo = localIso(from);
    const hi = localIso(to);
    const out = [];
    for (const date of [...new Set([dateStamp(from), dateStamp(to)])].sort()) {
      const dir = join(root, 'serial', date);
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir).filter((n) => n.endsWith('.log')).sort()) {
        for (const line of readFileSync(join(dir, name), 'utf8').split('\n')) {
          const ts = line.slice(0, line.indexOf('\t'));
          if (ts && ts >= lo && ts <= hi) out.push(line);
        }
      }
    }
    return out.length ? `${out.join('\n')}\n` : '';
  }

  return {
    root,

    openConnection({ source, page = '', startedAt = now() } = {}) {
      ensureRoot();
      const src = SOURCES.includes(source) ? source : 'lain';
      const dir = join(root, 'serial', dateStamp(startedAt));
      mkdirSync(dir, { recursive: true });
      let stem = `${timeStamp(startedAt)}_${src}`;
      for (let i = 2; existsSync(join(dir, `${stem}.log`)); i += 1) stem = `${timeStamp(startedAt)}_${src}-${i}`;
      const path = join(dir, `${stem}.log`);
      const bytes = writeHeader(path, [
        `SMART MARKET log Serial · sumber=${src} · mulai=${localIso(startedAt)}`,
        `halaman=${page}`,
        'format: waktu<TAB>arah<TAB>teks; arah < dari ESP32, > perintah ke ESP32, # catatan',
      ]);
      const id = randomUUID();
      conns.set(id, { path, stem, dir, part: 1, bytes, source: src });
      return { id, file: rel(path) };
    },

    // null bila id tidak dikenal (mis. server dijalankan ulang).
    appendLines(id, lines) {
      const c = conns.get(id);
      if (!c) return null;
      const text = lines.map(formatLogLine).join('');
      const size = Buffer.byteLength(text);
      if (c.bytes + size > MAX_LOG_BYTES && c.bytes > 0) {
        const previous = rel(c.path);
        c.part += 1;
        c.path = join(c.dir, `${c.stem}_bagian${c.part}.log`);
        c.bytes = writeHeader(c.path, [`lanjutan dari ${previous} (batas ${MAX_LOG_BYTES} byte)`]);
      }
      appendFileSync(c.path, text);
      c.bytes += size;
      return { written: lines.length, file: rel(c.path) };
    },

    sliceLog,

    writeSession({ name, type, readme, csv = '', png = null, startedAt, stoppedAt }) {
      ensureRoot();
      const t = stoppedAt ?? now();
      const dir = uniqueDir(join(root, 'sesi'), `${dateStamp(t)}_${timeStamp(t)}_${slugify(name || type, 'sesi')}`);
      writeFileSync(join(dir, 'README.md'), readme);
      if (csv) writeFileSync(join(dir, 'sesi.csv'), csv);
      if (png) writeFileSync(join(dir, 'grafik.png'), png);
      const log = Number.isFinite(startedAt) ? sliceLog(startedAt, t) : '';
      writeFileSync(join(dir, 'serial.log'), log || '# Tidak ada baris log Serial di rentang sesi ini.\n');
      return { folder: rel(dir), logLines: log ? log.split('\n').length - 1 : 0 };
    },

    writeBug({ title, readme, log = '', eventsCsv = '', state = {}, consoleText = '' }) {
      ensureRoot();
      const t = now();
      const dir = uniqueDir(join(root, 'bug'), `${dateStamp(t)}_${timeStamp(t)}_${slugify(title, 'bug')}`);
      writeFileSync(join(dir, 'README.md'), readme);
      writeFileSync(join(dir, 'serial.log'), log || '# Tidak ada baris log di memori dashboard.\n');
      writeFileSync(join(dir, 'events.csv'), eventsCsv);
      writeFileSync(join(dir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`);
      writeFileSync(join(dir, 'console.txt'), consoleText || '(tidak ada error console)\n');
      return { folder: rel(dir) };
    },

    // Untuk pengujian.
    connectionPath(id) {
      return conns.get(id)?.path ?? null;
    },
  };
}

// Ukuran file, untuk pengujian.
export const fileSize = (path) => statSync(path).size;
