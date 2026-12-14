import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SESSION_TYPES, validateConfig, createSession, addSample, addMark,
  shouldAutoStop, stopSession, isActive, summarize,
} from '../js/monitor/session.js';

const base = { name: 'uji 1', type: 'drift-kosong', refG: null, factor: null, durationMs: null };
const sample = (t, weightG = 0) => ({ t, raw: 227589, weightG, noiseG: 1, stable: true, scanPending: false });

// ---------- validateConfig ----------

test('validateConfig menerima konfigurasi minimal dan kolom opsional kosong', () => {
  assert.equal(validateConfig(base), null);
  assert.equal(validateConfig({ ...base, refG: '', factor: undefined, durationMs: '' }), null);
  assert.equal(validateConfig({ ...base, type: 'akurasi', refG: 174, factor: -483.69, durationMs: 300000 }), null);
});

test('validateConfig: nama dan jenis', () => {
  assert.equal(validateConfig({ ...base, name: '   ' }), 'nama sesi wajib diisi');
  assert.equal(validateConfig({ ...base, name: undefined }), 'nama sesi wajib diisi');
  assert.equal(validateConfig({ ...base, type: 'kalibrasi' }), 'jenis sesi tidak dikenal');
});

test('validateConfig: beban acuan wajib untuk jenis needsRef', () => {
  for (const [type, info] of Object.entries(SESSION_TYPES)) {
    const msg = validateConfig({ ...base, type, refG: null });
    if (info.needsRef) assert.equal(msg, `beban acuan wajib diisi untuk ${info.label}`);
    else assert.equal(msg, null);
  }
});

test('validateConfig: beban acuan, faktor, dan durasi yang diisi harus sah', () => {
  assert.equal(validateConfig({ ...base, refG: 0 }), 'beban acuan harus lebih dari 0 g');
  assert.equal(validateConfig({ ...base, refG: -5 }), 'beban acuan harus lebih dari 0 g');
  assert.equal(validateConfig({ ...base, type: 'akurasi', refG: NaN }), 'beban acuan harus lebih dari 0 g');
  assert.equal(validateConfig({ ...base, factor: 0 }), 'faktor harus angka selain 0');
  assert.equal(validateConfig({ ...base, factor: Infinity }), 'faktor harus angka selain 0');
  assert.equal(validateConfig({ ...base, durationMs: 0 }), 'durasi harus lebih dari 0');
  assert.equal(validateConfig({ ...base, durationMs: -1000 }), 'durasi harus lebih dari 0');
});

// ---------- createSession ----------

test('createSession menormalkan kolom kosong menjadi null dan memangkas nama', () => {
  const s = createSession({ ...base, id: 's1', name: '  drift pagi ', refG: '', startedAt: 1000 });
  assert.equal(s.name, 'drift pagi');
  assert.equal(s.refG, null);
  assert.equal(s.factor, null);
  assert.equal(s.durationMs, null);
  assert.equal(s.stoppedAt, null);
  assert.equal(isActive(s), true);
  assert.deepEqual(s.samples, []);
  assert.deepEqual(s.marks, []);
});

test('createSession menolak konfigurasi tidak sah', () => {
  assert.throws(() => createSession({ ...base, type: 'akurasi', id: 's1', startedAt: 0 }),
    /beban acuan wajib diisi/);
});

// ---------- perekaman ----------

test('addSample dan addMark menyimpan salinan selama sesi aktif', () => {
  const s = createSession({ ...base, id: 's1', startedAt: 0 });
  const mark = { kind: 'tare', t: 500 };
  assert.equal(addSample(s, sample(1000)), true);
  assert.equal(addMark(s, mark), true);
  mark.t = 999;
  assert.equal(s.samples.length, 1);
  assert.deepEqual(s.marks, [{ kind: 'tare', t: 500 }]);
});

test('addSample hanya menyimpan field sampel', () => {
  const s = createSession({ ...base, id: 's1', startedAt: 0 });
  addSample(s, { ...sample(1000), extra: 'x' });
  assert.deepEqual(Object.keys(s.samples[0]), ['t', 'raw', 'weightG', 'noiseG', 'stable', 'scanPending']);
});

test('sesudah stopSession, sampel dan penanda diabaikan', () => {
  const s = createSession({ ...base, id: 's1', startedAt: 0 });
  addSample(s, sample(1000));
  assert.equal(stopSession(s, { t: 2000, reason: 'manual' }), true);
  assert.equal(addSample(s, sample(3000)), false);
  assert.equal(addMark(s, { kind: 'putus', t: 3000 }), false);
  assert.equal(s.samples.length, 1);
  assert.equal(s.marks.length, 0);
  assert.equal(s.stoppedAt, 2000);
  assert.equal(s.stopReason, 'manual');
  assert.equal(isActive(s), false);
});

test('stopSession kedua tidak mengubah waktu dan alasan berhenti', () => {
  const s = createSession({ ...base, id: 's1', startedAt: 0 });
  stopSession(s, { t: 2000, reason: 'durasi' });
  assert.equal(stopSession(s, { t: 5000, reason: 'terhenti' }), false);
  assert.equal(s.stoppedAt, 2000);
  assert.equal(s.stopReason, 'durasi');
});

test('stopSession menolak alasan yang tidak dikenal', () => {
  const s = createSession({ ...base, id: 's1', startedAt: 0 });
  assert.throws(() => stopSession(s, { t: 1, reason: 'selesai' }), /alasan berhenti/);
  assert.equal(isActive(s), true);
});

// ---------- berhenti otomatis ----------

test('shouldAutoStop benar tepat saat durasi tercapai', () => {
  const s = createSession({ ...base, id: 's1', startedAt: 10000, durationMs: 300000 });
  assert.equal(shouldAutoStop(s, 309999), false);
  assert.equal(shouldAutoStop(s, 310000), true);
  assert.equal(shouldAutoStop(s, 400000), true);
  stopSession(s, { t: 310000, reason: 'durasi' });
  assert.equal(shouldAutoStop(s, 400000), false);
});

test('shouldAutoStop selalu salah tanpa durasi', () => {
  const s = createSession({ ...base, id: 's1', startedAt: 0 });
  assert.equal(shouldAutoStop(s, 10 * 60 * 60 * 1000), false);
});

// ---------- summarize ----------

const close = (actual, expected, msg) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${msg ?? ''} ${actual} != ${expected}`);
const codes = (summary) => summary.warnings.map((w) => w.code);

// Sesi mulai t=0, satu sampel per detik pada t = i*1000 (i = 1..n), berhenti di stopT.
function build({ type = 'drift-kosong', refG = null, factor = null, n, point, marks = [], stopT = n * 1000, reason = 'manual', times }) {
  const s = createSession({ ...base, type, refG, factor, id: 's', startedAt: 0 });
  const ts = times ?? Array.from({ length: n }, (_, k) => (k + 1) * 1000);
  ts.forEach((t, k) => {
    addSample(s, { t, raw: 300000, weightG: 0, noiseG: 1, stable: true, scanPending: false, ...point(k + 1, t) });
  });
  for (const m of marks) addMark(s, m);
  if (stopT !== null) stopSession(s, { t: stopT, reason });
  return s;
}

test('summarize: statistik dan drift dari deret linier (dihitung tangan)', () => {
  // berat = 0,5*i g; raw = 300000 + 100*i; noise berulang 1, 2, 0.
  const s = build({ n: 60, point: (i) => ({ weightG: 0.5 * i, raw: 300000 + 100 * i, noiseG: i % 3 }) });
  const r = summarize(s);
  assert.equal(r.durationS, 60);
  assert.equal(r.samples, 60);
  assert.equal(r.validPct, 100);
  assert.equal(r.stablePct, 100);
  assert.equal(r.weight.n, 60);
  close(r.weight.mean, 15.25, 'mean');
  close(r.weight.sd, Math.sqrt(305) / 2, 'sd');     // sd sampel 1..60 = akar(60*61/12)
  assert.equal(r.weight.min, 0.5);
  assert.equal(r.weight.max, 30);
  // Jendela awal [0, 10000): i = 1..9, rata-rata 2,5 g. Jendela akhir (50000, 60000]: i = 51..60, 27,75 g.
  close(r.weight.driftG, 25.25, 'drift berat');
  close(r.weight.driftGPerMin, 25.25, 'laju');      // segmen 60 dtk = 1 menit
  close(r.raw.driftCounts, 5050, 'drift raw');      // 100 * (55,5 - 5)
  assert.equal(r.raw.driftG, null);                 // faktor tidak diketahui
  close(r.noise.mean, 1, 'noise mean');
  assert.equal(r.noise.max, 2);
  assert.equal(r.accuracy, null);
  assert.deepEqual(r.events, {});
  assert.deepEqual(r.warnings, []);
});

test('summarize: drift raw dalam gram memakai faktor, termasuk faktor negatif', () => {
  const point = (i) => ({ raw: 300000 + 100 * i });
  close(summarize(build({ n: 60, point, factor: 100 })).raw.driftG, 50.5);
  close(summarize(build({ n: 60, point, factor: -50 })).raw.driftG, -101);
});

test('summarize: TARE di tengah memulai segmen berat baru, raw tetap seluruh sesi', () => {
  // Sebelum TARE berat 100 g. Sesudah TARE (t=30500) dua sampel belum valid, lalu 2 g.
  const s = build({
    n: 60,
    marks: [{ kind: 'event', t: 30500, event: 'TARE_OK' }, { kind: 'tare', t: 30500 }],
    point: (i) => ({
      raw: 300000 + 10 * i,
      weightG: i <= 30 ? 100 : i <= 32 ? null : 2,
    }),
  });
  const r = summarize(s);
  assert.equal(r.segmentStartT, 30500);
  assert.equal(r.weight.n, 28);                    // i = 33..60
  assert.equal(r.weight.mean, 2);
  assert.equal(r.weight.sd, 0);
  assert.equal(r.weight.driftG, 0);                // jendela awal segmen berisi 8 sampel valid
  close(r.validPct, (58 / 60) * 100);
  close(r.raw.driftCounts, 505, 'raw tidak dipotong TARE');   // 10 * (55,5 - 5)
  assert.deepEqual(codes(r), ['tare-di-tengah']);
  assert.deepEqual(r.events, { TARE_OK: 1 });
});

test('summarize: restart dan CAL juga memulai segmen; yang terakhir dipakai', () => {
  const r = summarize(build({
    n: 60,
    point: () => ({}),
    marks: [{ kind: 'restart', t: 20500 }, { kind: 'cal', t: 25500 }],
  }));
  assert.equal(r.segmentStartT, 25500);
  assert.deepEqual(codes(r), ['restart', 'cal-di-tengah']);
});

test('summarize: berat null tidak masuk statistik; stablePct dari sampel valid', () => {
  // i kelipatan 4 tidak valid (10 dari 40). Tidak stabil: i valid <= 6, yaitu 1, 2, 3, 5, 6.
  const r = summarize(build({
    n: 40,
    point: (i) => ({ weightG: i % 4 === 0 ? null : 50, stable: !(i <= 6 && i % 4 !== 0) }),
  }));
  assert.equal(r.validPct, 75);
  close(r.stablePct, (25 / 30) * 100);
  assert.equal(r.weight.n, 30);
  assert.equal(r.weight.mean, 50);
});

test('summarize: akurasi dari sampel valid dan stabil terhadap beban acuan', () => {
  // 20 sampel stabil 175 g, 5 sampel tidak stabil 300 g (i kelipatan 5).
  const r = summarize(build({
    type: 'akurasi', refG: 174, n: 25,
    point: (i) => (i % 5 === 0 ? { weightG: 300, stable: false } : { weightG: 175 }),
  }));
  assert.equal(r.accuracy.n, 20);
  assert.equal(r.accuracy.meanG, 175);
  assert.equal(r.accuracy.errorG, 1);
  close(r.accuracy.errorPct, 100 / 174);
});

test('summarize: akurasi tanpa sampel stabil bernilai null', () => {
  const r = summarize(build({ type: 'akurasi', refG: 174, n: 25, point: () => ({ weightG: 175, stable: false }) }));
  assert.deepEqual(r.accuracy, { n: 0, meanG: null, errorG: null, errorPct: null });
});

test('summarize: celah lebih dari 3 detik dihitung, termasuk dari awal sesi', () => {
  const run = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => (a + k) * 1000);
  const times = [...run(1, 10), ...run(17, 25), ...run(29, 40)];   // celah 7 dtk dan 4 dtk
  const r = summarize(build({ n: times.length, times, stopT: 40000, point: () => ({}) }));
  assert.deepEqual(r.warnings.find((w) => w.code === 'celah'),
    { code: 'celah', detail: '2 celah data, terpanjang 7 dtk' });

  const late = summarize(build({ n: 36, times: run(5, 40), stopT: 40000, point: () => ({}) }));
  assert.equal(late.warnings.find((w) => w.code === 'celah').detail, '1 celah data, terpanjang 5 dtk');

  const every3s = Array.from({ length: 13 }, (_, k) => (k + 1) * 3000);
  const tight = summarize(build({ n: 13, times: every3s, stopT: 39000, point: () => ({}) }));
  assert.equal(codes(tight).includes('celah'), false);   // tepat 3 dtk bukan celah
});

test('summarize: sesi kurang dari 20 detik tidak punya drift', () => {
  const r = summarize(build({ n: 15, point: (i) => ({ weightG: i, raw: 300000 + i }) }));
  assert.equal(r.weight.driftG, null);
  assert.equal(r.weight.driftGPerMin, null);
  assert.equal(r.raw.driftCounts, null);
  assert.deepEqual(codes(r), ['sampel-kurang']);
});

test('summarize: jendela dengan kurang dari 5 sampel valid membuat drift null', () => {
  // 30 dtk; hanya i = 1..4 dan i >= 10 yang valid, jadi jendela awal berisi 4 sampel berat.
  const r = summarize(build({ n: 30, point: (i) => ({ weightG: i <= 4 || i >= 10 ? 1 : null }) }));
  assert.equal(r.weight.driftG, null);
  assert.notEqual(r.raw.driftCounts, null);   // raw tetap ada di semua sampel
  assert.ok(codes(r).includes('sampel-kurang'));
});

test('summarize: event dihitung per jenis; event-palsu hanya untuk sesi drift', () => {
  const marks = [
    { kind: 'event', t: 5000, event: 'WEIGHT_CHANGED_UNPAIRED' },
    { kind: 'event', t: 9000, event: 'WEIGHT_CHANGED_UNPAIRED' },
    { kind: 'event', t: 12000, event: 'ITEM_ADDED' },
    { kind: 'putus', t: 13000 },
  ];
  const drift = summarize(build({ n: 60, point: () => ({}), marks }));
  assert.deepEqual(drift.events, { WEIGHT_CHANGED_UNPAIRED: 2, ITEM_ADDED: 1 });
  assert.deepEqual(drift.warnings, [{ code: 'event-palsu', detail: '2 perubahan berat tanpa scan' }]);

  const loaded = summarize(build({ type: 'drift-berbeban', refG: 174, n: 60, point: () => ({}), marks }));
  assert.ok(codes(loaded).includes('event-palsu'));

  for (const type of ['akurasi', 'noise', 'bebas']) {
    const r = summarize(build({ type, refG: 174, n: 60, point: () => ({}), marks }));
    assert.equal(codes(r).includes('event-palsu'), false, type);
  }
});

test('summarize: peringatan saturasi, timeout, dan terhenti', () => {
  const r = summarize(build({
    n: 60, point: () => ({}), reason: 'terhenti',
    marks: [
      { kind: 'event', t: 5000, event: 'HX711_SATURATION' },
      { kind: 'event', t: 7000, event: 'HX711_TIMEOUT' },
      { kind: 'event', t: 9000, event: 'HX711_TIMEOUT' },
    ],
  }));
  assert.deepEqual(r.warnings, [
    { code: 'saturasi', detail: 'saturasi hx711 1×' },
    { code: 'timeout', detail: 'timeout hx711 2×' },
    { code: 'terhenti', detail: 'sesi terhenti karena tab ditutup' },
  ]);
});

test('summarize: sesi tanpa sampel tidak error', () => {
  const s = createSession({ ...base, id: 's', startedAt: 0 });
  stopSession(s, { t: 0, reason: 'manual' });
  const r = summarize(s);
  assert.equal(r.durationS, 0);
  assert.equal(r.samples, 0);
  assert.equal(r.validPct, null);
  assert.equal(r.stablePct, null);
  assert.deepEqual(r.weight, { n: 0, mean: null, sd: null, min: null, max: null, driftG: null, driftGPerMin: null });
  assert.deepEqual(r.noise, { n: 0, mean: null, max: null });
  assert.deepEqual(codes(r), ['sampel-kurang']);
});

test('summarize: sesi aktif memakai waktu sampel terakhir sebagai akhir', () => {
  const r = summarize(build({ n: 45, point: () => ({}), stopT: null }));
  assert.equal(r.durationS, 45);
});
