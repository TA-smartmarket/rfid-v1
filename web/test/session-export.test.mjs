import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, addSample, addMark, stopSession } from '../js/monitor/session.js';
import { sessionCsv, summaryCsv, sessionFileBase } from '../js/monitor/session-export.js';
import { formatClock } from '../js/format.js';

const BOM = '﻿';
const S = new Date(2026, 10, 26, 9, 0, 0).getTime();   // waktu lokal, agar nama file tetap
const lines = (csv) => {
  assert.ok(csv.startsWith(BOM));
  return csv.slice(1).trimEnd().split('\r\n');
};

function session({ name = 'uji', type = 'drift-kosong', refG = null, factor = null } = {}) {
  return createSession({ id: 'x', name, type, refG, factor, durationMs: null, startedAt: S });
}

test('sessionFileBase: nama dijadikan slug, ditambah waktu mulai', () => {
  assert.equal(sessionFileBase(session({ name: 'Drift Pagi #1' })), 'sesi-drift-pagi-1-2026-11-26-09-00-00');
  assert.equal(sessionFileBase(session({ name: '!!!' })), 'sesi-tanpa-nama-2026-11-26-09-00-00');
});

test('sessionCsv: satu baris per sampel, event ditempel ke sampel berikutnya', () => {
  const s = session();
  addSample(s, { t: S + 1000, raw: 227589, weightG: 174.2, noiseG: 1, stable: true, scanPending: false });
  addSample(s, { t: S + 2000, raw: null, weightG: null, noiseG: null, stable: false, scanPending: true });
  addSample(s, { t: S + 3000, raw: 227600, weightG: 175, noiseG: 2, stable: true, scanPending: false });
  addMark(s, { kind: 'restart', t: S + 500 });                          // sebelum sampel pertama
  addMark(s, { kind: 'event', t: S + 1500, event: 'RFID_SCAN' });
  addMark(s, { kind: 'event', t: S + 1600, event: 'TARE_OK' });
  addMark(s, { kind: 'tare', t: S + 1600 });                            // tidak ditulis ulang
  addMark(s, { kind: 'putus', t: S + 5000 });                           // sesudah sampel terakhir
  assert.deepEqual(lines(sessionCsv(s)), [
    't_s,jam,raw,berat_g,noise_g,stabil,scan_pending,event',
    `1,${formatClock(S + 1000)},227589,174.2,1,1,0,restart`,
    `2,${formatClock(S + 2000)},,,,0,1,"RFID_SCAN;TARE_OK"`,
    `3,${formatClock(S + 3000)},227600,175,2,1,0,putus`,
  ]);
});

test('sessionCsv: sesi tanpa sampel hanya berisi header', () => {
  const s = session();
  addMark(s, { kind: 'event', t: S + 100, event: 'TARE_OK' });
  assert.deepEqual(lines(sessionCsv(s)), ['t_s,jam,raw,berat_g,noise_g,stabil,scan_pending,event']);
});

test('summaryCsv: satu baris per sesi dengan kolom ringkasan dan peringatan', () => {
  // Sesi akurasi 25 dtk: 20 sampel stabil 175 g, 5 sampel tidak stabil 300 g.
  const a = session({ name: 'akurasi hp', type: 'akurasi', refG: 174, factor: -483.69 });
  for (let i = 1; i <= 25; i++) {
    const stable = i % 5 !== 0;
    addSample(a, { t: S + i * 1000, raw: 227589, weightG: stable ? 175 : 300, noiseG: 1, stable, scanPending: false });
  }
  addMark(a, { kind: 'event', t: S + 3000, event: 'ITEM_ADDED' });
  addMark(a, { kind: 'event', t: S + 4000, event: 'WEIGHT_CHANGED_UNPAIRED' });
  stopSession(a, { t: S + 25000, reason: 'manual' });

  const empty = session({ name: 'kosong' });
  stopSession(empty, { t: S, reason: 'durasi' });

  const [head, rowA, rowEmpty] = lines(summaryCsv([a, empty]));
  const cols = head.split(',');
  assert.deepEqual(cols, [
    'nama', 'jenis', 'mulai', 'durasi_s', 'alasan_berhenti', 'beban_acuan_g', 'faktor_counts_per_g',
    'sampel', 'valid_pct', 'stabil_pct', 'berat_rata_g', 'berat_sd_g', 'berat_min_g', 'berat_maks_g',
    'drift_berat_g', 'laju_drift_g_per_mnt', 'drift_raw_counts', 'drift_raw_g', 'noise_rata_g',
    'noise_maks_g', 'akurasi_rata_g', 'error_g', 'error_pct', 'event', 'peringatan',
  ]);
  const row = (text) => Object.fromEntries(text.split(',').map((v, i) => [cols[i], v]));

  const r = row(rowA);
  assert.equal(r.nama, 'akurasi hp');
  assert.equal(r.jenis, 'akurasi beban');
  assert.equal(r.mulai, '2026-11-26 09:00:00');
  assert.equal(r.durasi_s, '25');
  assert.equal(r.alasan_berhenti, 'manual');
  assert.equal(r.beban_acuan_g, '174');
  assert.equal(r.faktor_counts_per_g, '-483.69');
  assert.equal(r.sampel, '25');
  assert.equal(r.stabil_pct, '80');
  assert.equal(r.berat_rata_g, '200');       // (20*175 + 5*300) / 25
  assert.equal(r.akurasi_rata_g, '175');
  assert.equal(r.error_g, '1');
  assert.equal(r.error_pct, '0.57');          // 1 / 174 * 100, dibulatkan 2 desimal
  assert.equal(r.drift_raw_g, '0');
  assert.equal(r.event, '"ITEM_ADDED=1;WEIGHT_CHANGED_UNPAIRED=1"');
  assert.equal(r.peringatan, '');            // akurasi tidak menghasilkan event-palsu

  const e = row(rowEmpty);
  assert.equal(e.jenis, 'drift kosong');
  assert.equal(e.sampel, '0');
  assert.equal(e.berat_rata_g, '');
  assert.equal(e.error_g, '');
  assert.equal(e.peringatan, 'sampel-kurang');
});
