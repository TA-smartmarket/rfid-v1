import test from 'node:test';
import assert from 'node:assert/strict';
import { TrolleyState, TrolleyStore } from '../js/cart.js';

let seq = 0;
let uptime = 10000;
function pl(event, extra = {}) {
  seq += 1;
  uptime += 500;
  return {
    device_id: 'TROLLEY_SENSOR_01', seq, uptime_ms: uptime, event, uid: null,
    weight_g: 0, delta_g: null, stable: true, calibrated: true, tared: true,
    hx711_online: true, simulated: true, delivered: false, transport: 'serial_placeholder',
    ...extra,
  };
}
function fresh() {
  seq = 0;
  uptime = 10000;
  return new TrolleyState('TROLLEY_SENSOR_01');
}
const codes = (notes) => notes.map((n) => n.code);

test('scan lalu masuk lalu keluar', () => {
  const t = fresh();
  t.apply(pl('RFID_SCAN', { uid: 'AA01' }), 0);
  assert.equal(t.pending.mode, 'add');
  assert.deepEqual(codes(t.apply(pl('ITEM_ADDED', { uid: 'AA01', weight_g: 174, delta_g: 174 }), 2000)),
    ['ITEM_ADDED']);
  assert.equal(t.pending, null);
  assert.equal(t.items.get('AA01').weightG, 174);
  assert.equal(t.itemsWeightG, 174);

  t.apply(pl('RFID_SCAN', { uid: 'AA01', weight_g: 174 }), 3000);
  assert.equal(t.pending.mode, 'remove');
  assert.deepEqual(codes(t.apply(pl('ITEM_REMOVED', { uid: 'AA01', weight_g: 0, delta_g: -172 }), 5000)),
    ['ITEM_REMOVED']);
  assert.equal(t.items.size, 0);
});

test('keluar dengan berat jauh berbeda diberi peringatan', () => {
  const t = fresh();
  t.apply(pl('ITEM_ADDED', { uid: 'AA01', weight_g: 174, delta_g: 174 }), 0);
  const n = t.apply(pl('ITEM_REMOVED', { uid: 'AA01', weight_g: -250, delta_g: -424 }), 1);
  assert.deepEqual(codes(n), ['ITEM_REMOVED', 'REMOVED_MISMATCH']);
});

test('keluar tanpa pernah masuk', () => {
  const t = fresh();
  assert.deepEqual(codes(t.apply(pl('ITEM_REMOVED', { uid: 'BB', delta_g: -50 }), 0)), ['REMOVED_UNKNOWN']);
});

test('UID ganda memperbarui berat dan memberi peringatan', () => {
  const t = fresh();
  t.apply(pl('ITEM_ADDED', { uid: 'AA01', delta_g: 100 }), 0);
  assert.deepEqual(codes(t.apply(pl('ITEM_ADDED', { uid: 'AA01', delta_g: 120 }), 1)), ['DUPLICATE_UID']);
  assert.equal(t.items.size, 1);
  assert.equal(t.items.get('AA01').weightG, 120);
});

test('urutan item dipertahankan', () => {
  const t = fresh();
  for (const uid of ['C3', 'A1', 'B2']) t.apply(pl('ITEM_ADDED', { uid, delta_g: 50 }), 0);
  assert.deepEqual(t.itemList.map((i) => i.uid), ['C3', 'A1', 'B2']);
});

test('TAG_TIMEOUT dan RFID_BUSY', () => {
  const t = fresh();
  t.apply(pl('RFID_SCAN', { uid: 'AA' }), 0);
  assert.deepEqual(codes(t.apply(pl('RFID_BUSY', { uid: 'BB' }), 100)), ['RFID_BUSY']);
  assert.equal(t.pending.uid, 'AA');
  t.apply(pl('TAG_TIMEOUT', { uid: 'AA' }), 10000);
  assert.equal(t.pending, null);
  assert.equal(t.counters.timeouts, 1);
});

test('RFID_INVALID dan RFID_OFFLINE dikenali tanpa mengubah keranjang', () => {
  const t = fresh();
  t.apply(pl('RFID_SCAN', { uid: 'AA' }), 0);
  const invalid = t.apply(pl('RFID_INVALID', { uid: '08112233' }), 100);
  assert.deepEqual(codes(invalid), ['RFID_INVALID']);
  assert.equal(invalid[0].level, 'warn');
  assert.equal(t.pending.uid, 'AA');
  const offline = t.apply(pl('RFID_OFFLINE'), 200);
  assert.deepEqual(codes(offline), ['RFID_OFFLINE']);
  assert.equal(offline[0].level, 'error');
  assert.equal(t.itemList.length, 0);
});

test('pending kedaluwarsa di sisi web jika TAG_TIMEOUT hilang', () => {
  const t = fresh();
  t.apply(pl('RFID_SCAN', { uid: 'AA' }), 0);
  assert.equal(t.pendingRemaining(4000), 6000);
  assert.deepEqual(t.tick(11000), []);
  assert.deepEqual(codes(t.tick(13000)), ['PENDING_EXPIRED']);
});

test('restart terdeteksi dari uptime mundur', () => {
  const t = fresh();
  t.apply(pl('ITEM_ADDED', { uid: 'AA', delta_g: 100 }), 0);
  t.apply(pl('RFID_SCAN', { uid: 'BB' }), 0);
  const n = t.apply({ ...pl('TELEMETRY', { tared: false, weight_g: null }), seq: 1, uptime_ms: 5000 }, 1);
  assert.deepEqual(codes(n), ['REBOOT']);
  assert.equal(t.pending, null);
  assert.equal(t.items.size, 1, 'keranjang dipertahankan');
  assert.equal(t.status.tared, false);
});

test('payload ganda diabaikan dan seq terlewat dilaporkan', () => {
  const t = fresh();
  const p = pl('TELEMETRY');
  t.apply(p, 0);
  assert.deepEqual(codes(t.apply(p, 1)), ['DUPLICATE']);
  seq += 3;
  assert.deepEqual(codes(t.apply(pl('TELEMETRY'), 2)), ['SEQ_GAP']);
});

test('selisih berat terukur vs barang terdaftar', () => {
  const t = fresh();
  t.apply(pl('ITEM_ADDED', { uid: 'AA', weight_g: 100, delta_g: 100 }), 0);
  assert.equal(t.hasDiscrepancy, false);
  t.apply(pl('WEIGHT_CHANGED_UNPAIRED', { weight_g: 400, delta_g: 300 }), 1);
  assert.equal(t.discrepancyG, 300);
  assert.equal(t.hasDiscrepancy, true);
  assert.equal(t.counters.unpaired, 1);
  t.applySensor({ weightG: 405, stable: false, noiseG: 3 }, 2);
  assert.equal(t.discrepancyG, null, 'tidak stabil -> tidak dinilai');
});

test('HX711 error membatalkan pending', () => {
  const t = fresh();
  t.apply(pl('RFID_SCAN', { uid: 'AA' }), 0);
  assert.deepEqual(codes(t.apply(pl('HX711_SATURATION', { uid: 'AA', weight_g: null }), 1)), ['HX711_SATURATION']);
  assert.equal(t.pending, null);
  assert.equal(t.status.weightG, null);
});

test('serialisasi keranjang', () => {
  const t = fresh();
  t.apply(pl('ITEM_ADDED', { uid: 'AA', delta_g: 100 }), 5);
  t.apply(pl('ITEM_ADDED', { uid: 'BB', delta_g: 200 }), 6);
  const back = TrolleyState.fromJSON(JSON.parse(JSON.stringify(t)));
  assert.deepEqual(back.itemList.map((i) => [i.uid, i.weightG]), [['AA', 100], ['BB', 200]]);
  back.apply(pl('ITEM_ADDED', { uid: 'CC', delta_g: 1 }), 7);
  assert.equal(back.items.get('CC').order, 3);
  assert.equal(TrolleyState.fromJSON({ deviceId: 'X', items: [{ uid: 1 }, null] }).items.size, 0);
});

test('TrolleyStore memisahkan troli dan meneruskan log sensor', () => {
  seq = 0;
  const store = new TrolleyStore();
  store.applySensor({ weightG: 5, stable: true, noiseG: 1 }, 0);  // Belum ada perangkat: diabaikan.
  assert.equal(store.trolleys.size, 0);
  store.applyPayload(pl('ITEM_ADDED', { uid: 'AA', delta_g: 10 }), 0);
  store.applyPayload({ ...pl('ITEM_ADDED', { uid: 'BB', delta_g: 20 }), device_id: 'T2' }, 0);
  assert.equal(store.activeId, 'TROLLEY_SENSOR_01');
  assert.equal(store.trolleys.size, 2);
  store.applySensor({ weightG: 33, stable: true, noiseG: 1 }, 1);
  assert.equal(store.get('T2').status.weightG, 33);
  const back = TrolleyStore.fromJSON(JSON.parse(JSON.stringify(store)));
  assert.equal(back.trolleys.size, 2);
  assert.equal(back.activeId, 'TROLLEY_SENSOR_01');
  assert.equal(TrolleyStore.fromJSON(null).activeId, null);
});

test('keluar berat cocok: pesan menyebut cara pencocokan', () => {
  const t = fresh();
  t.apply(pl('ITEM_ADDED', { uid: '14C03ECE', delta_g: 373, match: 'scan_before' }), 0);
  const n = t.apply(pl('ITEM_REMOVED', { uid: '14C03ECE', delta_g: -377.8, match: 'weight' }), 1);
  assert.deepEqual(codes(n), ['ITEM_REMOVED']);
  assert.equal(n[0].message, 'Keluar: 14C03ECE (−377.8 g, berat cocok).');
  assert.equal(n[0].match, 'weight');
  assert.equal(t.items.size, 0);
  t.apply(pl('ITEM_ADDED', { uid: 'AA01', delta_g: 100 }), 2);
  assert.match(t.apply(pl('ITEM_REMOVED', { uid: 'AA01', delta_g: -100, match: 'scan_after' }), 3)[0].message,
    /scan setelah angkat\)\.$/);
  t.apply(pl('ITEM_ADDED', { uid: 'AA01', delta_g: 100 }), 4);
  assert.match(t.apply(pl('ITEM_REMOVED', { uid: 'AA01', delta_g: -100, match: 'scan_before' }), 5)[0].message,
    /scan sebelum angkat\)\.$/);
});

test('matchTolerance 10 g sama dengan firmware; REMOVED_MISMATCH di atasnya', () => {
  const t = fresh();
  t.apply(pl('ITEM_ADDED', { uid: 'AA01', delta_g: 100 }), 0);
  assert.deepEqual(codes(t.apply(pl('ITEM_REMOVED', { uid: 'AA01', delta_g: -110 }), 1)), ['ITEM_REMOVED']);
  t.apply(pl('ITEM_ADDED', { uid: 'AA01', delta_g: 100 }), 2);
  assert.deepEqual(codes(t.apply(pl('ITEM_REMOVED', { uid: 'AA01', delta_g: -110.5 }), 3)),
    ['ITEM_REMOVED', 'REMOVED_MISMATCH']);
});

test('REMOVAL_SCAN_NEEDED: pending scan-out dengan kandidat, selesai saat ITEM_REMOVED', () => {
  const t = fresh();
  t.apply(pl('ITEM_ADDED', { uid: '10111213', delta_g: 85 }), 0);
  t.apply(pl('ITEM_ADDED', { uid: '20212223', delta_g: 95 }), 1);
  t.apply(pl('ITEM_ADDED', { uid: '30313233', delta_g: 400 }), 2);
  const n = t.apply(pl('REMOVAL_SCAN_NEEDED', { weight_g: 495, delta_g: -85 }), 1000);
  assert.deepEqual(codes(n), ['REMOVAL_SCAN_NEEDED']);
  assert.equal(n[0].level, 'warn');
  assert.deepEqual(n[0].candidates, ['10111213', '20212223']);
  assert.match(n[0].message, /^Berat turun 85\.0 g; cocok dengan 2 barang: 10111213, 20212223\. Scan barang/);
  assert.equal(t.pending.mode, 'scan-out');
  assert.equal(t.pending.uid, null);
  assert.deepEqual(t.pending.candidates, ['10111213', '20212223']);
  assert.equal(t.pendingRemaining(4000), 7000);
  t.apply(pl('ITEM_REMOVED', { uid: '10111213', delta_g: -85, match: 'scan_after' }), 3000);
  assert.equal(t.pending, null);
  assert.deepEqual(t.itemList.map((i) => i.uid), ['20212223', '30313233']);
});

test('REMOVAL_SCAN_NEEDED: UNPAIRED menutup pending; scan UID lain memulai pending baru', () => {
  const t = fresh();
  t.apply(pl('ITEM_ADDED', { uid: '10111213', delta_g: 85 }), 0);
  t.apply(pl('ITEM_ADDED', { uid: '20212223', delta_g: 95 }), 1);
  t.apply(pl('REMOVAL_SCAN_NEEDED', { delta_g: -85 }), 1000);
  t.apply(pl('WEIGHT_CHANGED_UNPAIRED', { delta_g: -85 }), 2000);
  assert.equal(t.pending, null);
  assert.equal(t.counters.unpaired, 1);
  assert.equal(t.items.size, 2, 'barang tetap; dihapus manual');
  t.apply(pl('REMOVAL_SCAN_NEEDED', { delta_g: -95 }), 3000);
  t.apply(pl('WEIGHT_CHANGED_UNPAIRED', { delta_g: -95 }), 4000);
  t.apply(pl('RFID_SCAN', { uid: '30313233' }), 4001);
  assert.equal(t.pending.mode, 'add');
  assert.equal(t.pending.uid, '30313233');
});

test('REMOVAL_SCAN_NEEDED: cadangan tick bila event penutup hilang', () => {
  const t = fresh();
  t.apply(pl('ITEM_ADDED', { uid: 'AA01', delta_g: 85 }), 0);
  t.apply(pl('ITEM_ADDED', { uid: 'AA02', delta_g: 86 }), 1);
  t.apply(pl('REMOVAL_SCAN_NEEDED', { delta_g: -85 }), 1000);
  assert.deepEqual(t.tick(12000), []);
  const n = t.tick(13600);
  assert.deepEqual(codes(n), ['PENDING_EXPIRED']);
  assert.match(n[0].message, /barang keluar/);
  assert.equal(t.pending, null);
});

test('matchTolerance max(10 g, 4%) dan match empty dari platform kosong', () => {
  const t = fresh();
  t.apply(pl('ITEM_ADDED', { uid: 'BB01', delta_g: 400 }), 0);
  assert.deepEqual(codes(t.apply(pl('ITEM_REMOVED', { uid: 'BB01', delta_g: -415.5, match: 'weight' }), 1)), ['ITEM_REMOVED']);
  t.apply(pl('ITEM_ADDED', { uid: 'BB01', delta_g: 400 }), 2);
  assert.deepEqual(codes(t.apply(pl('ITEM_REMOVED', { uid: 'BB01', delta_g: -416.5 }), 3)), ['ITEM_REMOVED', 'REMOVED_MISMATCH']);
  t.apply(pl('ITEM_ADDED', { uid: '14C03ECE', delta_g: 397.1 }), 4);
  const n = t.apply(pl('ITEM_REMOVED', { uid: '14C03ECE', delta_g: -397.1, match: 'empty' }), 5);
  assert.equal(n[0].message, 'Keluar: 14C03ECE (−397.1 g, platform kosong).');
  assert.equal(t.items.size, 0);
});
