import test from 'node:test';
import assert from 'node:assert/strict';
import { summaryView, formatDuration } from '../js/monitor/session-panel.js';
import { createSession, addSample, addMark, stopSession, summarize } from '../js/monitor/session.js';

test('formatDuration', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(59.9), '00:59');
  assert.equal(formatDuration(300), '05:00');
  assert.equal(formatDuration(3725), '1:02:05');
  assert.equal(formatDuration(-3), '00:00');
});

// 60 sampel tiap detik: berat naik 0,12 g/dtk, raw turun 0,12 x 483,69 = 58,0428 counts/dtk.
function driftSession({ type = 'drift-kosong', refG = null, factor = -483.69, stop = true } = {}) {
  const s = createSession({ id: 'x', name: 'uji', type, refG, factor, durationMs: 60000, startedAt: 0 });
  for (let i = 1; i <= 60; i++) {
    addSample(s, { t: i * 1000, raw: 227000 - i * 58.0428, weightG: i * 0.12, noiseG: 1, stable: true, scanPending: false });
  }
  addMark(s, { kind: 'event', t: 30500, event: 'WEIGHT_CHANGED_UNPAIRED', uid: null, deltaG: 20, weightG: 3, seq: 4, uptimeMs: 1 });
  if (stop) stopSession(s, { t: 60000, reason: 'durasi' });
  return s;
}

const row = (view, label) => view.rows.find((r) => r.label === label)?.value;

test('summaryView: sesi drift selesai', () => {
  const s = driftSession();
  const view = summaryView(s, summarize(s));
  assert.equal(view.head, 'drift kosong · 01:00 / 01:00 · 60 sampel · durasi tercapai');
  assert.equal(row(view, 'BERAT'), 'rata 3.7 g · sd 2.10 · min 0.1 · maks 7.2');
  // Jendela awal t 1..9 dtk (rata 0,6 g), akhir t 51..60 dtk (rata 6,66 g): drift 6,06 g dalam 1 menit.
  assert.equal(row(view, 'DRIFT BERAT'), '+6.1 g · +6.1 g/mnt');
  assert.equal(row(view, 'DRIFT RAW'), '+6.1 g · −2931 counts');
  assert.equal(row(view, 'NOISE'), 'rata 1.0 g · maks 1.0 g');
  assert.equal(row(view, 'AKURASI'), undefined);
  assert.equal(row(view, 'STABIL'), '100% · valid 100%');
  assert.equal(row(view, 'EVENT'), 'WEIGHT_CHANGED_UNPAIRED 1');
  assert.deepEqual(view.warnings.map((w) => w.code), ['event-palsu']);
});

test('summaryView: sesi berjalan memakai waktu sekarang, tanpa faktor raw dalam counts', () => {
  const s = driftSession({ factor: null, stop: false });
  const view = summaryView(s, summarize(s), 75000);
  assert.equal(view.head, 'drift kosong · 01:15 / 01:00 · 60 sampel · berjalan');
  assert.equal(row(view, 'DRIFT RAW'), '−2931 counts · faktor belum diketahui');
});

test('summaryView: akurasi dan data kurang', () => {
  const s = createSession({ id: 'a', name: 'akurasi', type: 'akurasi', refG: 174, factor: null, durationMs: null, startedAt: 0 });
  addSample(s, { t: 1000, raw: 1, weightG: 174.5, noiseG: null, stable: true, scanPending: false });
  addSample(s, { t: 2000, raw: 1, weightG: 173.9, noiseG: null, stable: false, scanPending: false });
  stopSession(s, { t: 2000, reason: 'manual' });
  const view = summaryView(s, summarize(s));
  assert.equal(view.head, 'akurasi beban · 00:02 · 2 sampel · dihentikan');
  assert.equal(row(view, 'AKURASI'), 'rata 174.5 g · error +0.5 g (+0.29%)');
  assert.equal(row(view, 'DRIFT BERAT'), '— · data kurang');
  assert.equal(row(view, 'DRIFT RAW'), '— · data kurang');
  assert.equal(row(view, 'NOISE'), '—');
  assert.equal(row(view, 'STABIL'), '50% · valid 100%');
  assert.equal(row(view, 'EVENT'), '—');
});

test('summaryView: belum ada sampel', () => {
  const s = createSession({ id: 'b', name: 'kosong', type: 'akurasi', refG: 100, factor: null, durationMs: null, startedAt: 0 });
  const view = summaryView(s, summarize(s), 0);
  assert.equal(row(view, 'BERAT'), 'belum ada sampel valid');
  assert.equal(row(view, 'AKURASI'), 'belum ada sampel stabil');
  assert.equal(row(view, 'STABIL'), '— · valid —');
});

test('summaryView: nilai kecil negatif tidak tampil sebagai -0.0', () => {
  const s = createSession({ id: 'c', name: 'nol', type: 'noise', refG: null, factor: null, durationMs: null, startedAt: 0 });
  addSample(s, { t: 1000, raw: 1, weightG: -0.04, noiseG: 0, stable: true, scanPending: false });
  addSample(s, { t: 2000, raw: 1, weightG: -0.02, noiseG: 0, stable: true, scanPending: false });
  const view = summaryView(s, summarize(s), 2000);
  assert.equal(row(view, 'BERAT'), 'rata 0.0 g · sd 0.01 · min 0.0 · maks 0.0');
});
