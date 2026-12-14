// Ekspor sesi uji monitor.html ke CSV. Murni.
// Terpisah dari export.js supaya dashboard 3D tidak ikut memuat modul monitor.

import { toCsv, isoLocal, stampForFile } from '../export.js';
import { formatClock } from '../format.js';
import { SESSION_TYPES, summarize } from './session.js';

// Nama file tanpa ekstensi: sesi-<nama>-<waktu mulai>.
export function sessionFileBase(session) {
  const slug = session.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tanpa-nama';
  return `sesi-${slug}-${stampForFile(session.startedAt)}`;
}

// TARE_OK/CALIBRATION_OK sudah tercatat sebagai event, jadi penanda tare/cal tidak ditulis lagi.
const markLabel = (m) => (m.kind === 'event' ? m.event : m.kind === 'tare' || m.kind === 'cal' ? null : m.kind);
const bit = (v) => (v ? 1 : 0);

// Satu baris per sampel. Kolom event berisi event dan penanda yang tiba sesudah
// sampel sebelumnya sampai sampel ini; penanda sesudah sampel terakhir masuk ke baris terakhir.
export function sessionCsv(session) {
  const { samples, startedAt } = session;
  const labels = samples.map(() => []);
  for (const m of session.marks) {
    const label = markLabel(m);
    if (label === null || samples.length === 0) continue;
    let i = samples.findIndex((s) => s.t >= m.t);
    if (i < 0) i = samples.length - 1;
    labels[i].push(label);
  }
  const rows = samples.map((s, i) => ({ ...s, event: labels[i].join(';') }));
  return toCsv(rows, [
    { label: 't_s', get: (r) => (r.t - startedAt) / 1000 },
    { label: 'jam', get: (r) => formatClock(r.t) },
    { label: 'raw', get: (r) => r.raw },
    { label: 'berat_g', get: (r) => r.weightG },
    { label: 'noise_g', get: (r) => r.noiseG },
    { label: 'stabil', get: (r) => bit(r.stable) },
    { label: 'scan_pending', get: (r) => bit(r.scanPending) },
    { label: 'event', get: (r) => r.event },
  ]);
}

const round = (v, digits) => (Number.isFinite(v) ? Number(v.toFixed(digits)) : null);

// Satu baris per sesi, untuk tabel hasil pengujian di laporan.
export function summaryCsv(sessions) {
  const rows = sessions.map((session) => ({ session, sum: summarize(session) }));
  const g = (pick) => (r) => round(pick(r), 3);
  const pct = (pick) => (r) => round(pick(r), 2);
  return toCsv(rows, [
    { label: 'nama', get: (r) => r.session.name },
    { label: 'jenis', get: (r) => SESSION_TYPES[r.session.type]?.label ?? r.session.type },
    { label: 'mulai', get: (r) => isoLocal(r.session.startedAt).slice(0, 19) },
    { label: 'durasi_s', get: (r) => round(r.sum.durationS, 1) },
    { label: 'alasan_berhenti', get: (r) => r.session.stopReason },
    { label: 'beban_acuan_g', get: (r) => r.session.refG },
    { label: 'faktor_counts_per_g', get: (r) => r.session.factor },
    { label: 'sampel', get: (r) => r.sum.samples },
    { label: 'valid_pct', get: pct((r) => r.sum.validPct) },
    { label: 'stabil_pct', get: pct((r) => r.sum.stablePct) },
    { label: 'berat_rata_g', get: g((r) => r.sum.weight.mean) },
    { label: 'berat_sd_g', get: g((r) => r.sum.weight.sd) },
    { label: 'berat_min_g', get: g((r) => r.sum.weight.min) },
    { label: 'berat_maks_g', get: g((r) => r.sum.weight.max) },
    { label: 'drift_berat_g', get: g((r) => r.sum.weight.driftG) },
    { label: 'laju_drift_g_per_mnt', get: g((r) => r.sum.weight.driftGPerMin) },
    { label: 'drift_raw_counts', get: (r) => round(r.sum.raw.driftCounts, 1) },
    { label: 'drift_raw_g', get: g((r) => r.sum.raw.driftG) },
    { label: 'noise_rata_g', get: g((r) => r.sum.noise.mean) },
    { label: 'noise_maks_g', get: g((r) => r.sum.noise.max) },
    { label: 'akurasi_rata_g', get: g((r) => r.sum.accuracy?.meanG) },
    { label: 'error_g', get: g((r) => r.sum.accuracy?.errorG) },
    { label: 'error_pct', get: pct((r) => r.sum.accuracy?.errorPct) },
    { label: 'event', get: (r) => Object.entries(r.sum.events).map(([k, n]) => `${k}=${n}`).join(';') },
    { label: 'peringatan', get: (r) => r.sum.warnings.map((w) => w.code).join(';') },
  ]);
}
