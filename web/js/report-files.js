// Isi file jurnal Sesi Uji dan laporan bug untuk /api/log. Murni: tanpa DOM dan tanpa Date.now().
// Spec: docs/superpowers/specs/2026-12-11-log-disk-dan-laporan-bug-design.md bagian 7.

import { eventsCsv, isoLocal } from './export.js';
import { parseLine } from './protocol.js';

const SOURCE_TEXT = { serial: 'alat (Serial)', demo: 'simulasi (demo)', websocket: 'WebSocket (bridge)' };
export const sourceText = (source) => SOURCE_TEXT[source] ?? (source || 'tidak tersambung');

const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const pad = (n, w = 2) => String(n).padStart(w, '0');

// Waktu lokal ISO dengan zona, sama dengan logsink.mjs (file server tidak dapat diimpor browser).
export function localIso(ms) {
  const d = new Date(ms);
  const off = -d.getTimezoneOffset();
  return `${isoLocal(ms).replace(' ', 'T')}${off >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

// Baris memori [{ t, dir, text }] menjadi teks dengan format file log.
export function logText(lines) {
  return lines.map((l) => `${localIso(l.t)}\t${l.dir}\t${String(l.text).replace(/[\r\n\t]+/g, ' ')}\n`).join('');
}

// Payload JSON di baris memori, untuk events.csv dan state.json.
export function payloadRecords(lines) {
  const out = [];
  for (const l of lines) {
    if (l.dir !== '<' || !String(l.text).trimStart().startsWith('{')) continue;
    const r = parseLine(l.text);
    if (r.kind === 'payload') out.push({ at: l.t, payload: r.payload });
  }
  return out;
}

// session: objek sesi (session.js); view: summaryView(); meta: { source, factor, logFile, page }.
export function sessionReadme(session, view, { typeLabel = session.type, source = null, factor = null, logFile = null, page = '' } = {}) {
  const durationS = session.stoppedAt ? Math.round((session.stoppedAt - session.startedAt) / 1000) : null;
  const rows = [
    ['Jenis', typeLabel],
    ['Mulai', localIso(session.startedAt)],
    ['Selesai', session.stoppedAt ? localIso(session.stoppedAt) : '—'],
    ['Durasi', durationS === null ? '—' : `${durationS} detik`],
    ['Alasan berhenti', session.stopReason ?? '—'],
    ['Beban acuan', session.refG ? `${session.refG} g` : '—'],
    ['Faktor kalibrasi', Number.isFinite(factor) && factor !== 0 ? `${factor} counts/g` : 'belum diketahui'],
    ['Sumber data', sourceText(source)],
    ['Log koneksi', logFile ?? 'tidak ditulis ke disk'],
    ['Halaman', page || '—'],
  ];
  const lines = [
    `# Sesi uji: ${session.name}`,
    '',
    `Ringkasan dashboard: ${view.head}`,
    '',
    '| Data | Nilai |',
    '| --- | --- |',
    ...rows.map(([k, v]) => `| ${k} | ${cell(v)} |`),
    '',
    '## Ringkasan otomatis',
    '',
    '| Metrik | Nilai |',
    '| --- | --- |',
    ...view.rows.map((r) => `| ${cell(r.label)} | ${cell(r.value)} |`),
    '',
  ];
  // Peringatan dari summarize(): { code, detail }.
  const warn = (w) => (typeof w === 'string' ? w : `${w.detail ?? ''}${w.code ? ` (\`${w.code}\`)` : ''}`);
  if (view.warnings?.length) lines.push('## Peringatan', '', ...view.warnings.map((w) => `- ${warn(w)}`), '');
  lines.push(
    '## Kesimpulan',
    '',
    'Belum diisi. File ini hanya mencatat data; lulus atau gagal ditulis pemilik atau Claude di',
    '`docs/status-dan-uji.md`, dengan folder ini sebagai bukti.',
    '',
    '## File',
    '',
    '- `sesi.csv`: sampel sesi.',
    '- `grafik.png`: grafik berat, raw, dan noise.',
    '- `serial.log`: baris log Serial selama sesi, dipotong server dari log koneksi.',
    '',
  );
  return lines.join('\n');
}

// report: { title, what, expected, steps }; ctx: { createdAt, source, logFile, page, userAgent }.
export function bugReadme(report, ctx) {
  const section = (title, text) => [`## ${title}`, '', text?.trim() ? text.trim() : '_(tidak diisi)_', ''];
  return [
    `# Bug: ${report.title.trim()}`,
    '',
    '| Data | Nilai |',
    '| --- | --- |',
    `| Waktu | ${localIso(ctx.createdAt)} |`,
    `| Sumber data | ${cell(sourceText(ctx.source))} |`,
    `| Log koneksi | ${cell(ctx.logFile ?? 'tidak ditulis ke disk')} |`,
    `| Halaman | ${cell(ctx.page)} |`,
    `| Browser | ${cell(ctx.userAgent)} |`,
    '',
    ...section('Apa yang terjadi', report.what),
    ...section('Yang diharapkan', report.expected),
    ...section('Langkah sebelum bug', report.steps),
    '## File',
    '',
    '- `serial.log`: baris Serial 10 menit terakhir dari memori dashboard (`<` dari ESP32, `>` perintah).',
    '- `events.csv`: payload JSON di rentang yang sama.',
    '- `state.json`: snapshot status dashboard saat laporan dibuat.',
    '- `console.txt`: error console browser yang tertangkap.',
    '',
    'Untuk Claude: baca file ini, lalu `serial.log` dan `state.json`; coba reproduksi dengan',
    '`python test/host/run.py` atau simulator `web/js/sources/demo.js`.',
    '',
  ].join('\n');
}

// Isi lengkap body POST /api/log/bug.
export function bugBundle(report, ctx, lines, state, consoleText, lookupName = () => '') {
  const records = payloadRecords(lines);
  return {
    title: report.title.trim().slice(0, 60),
    readme: bugReadme(report, ctx),
    log: logText(lines),
    eventsCsv: eventsCsv(records, lookupName),
    state: { ...state, lastPayloads: records.slice(-20).map((r) => ({ at: localIso(r.at), ...r.payload })) },
    consoleText,
  };
}
