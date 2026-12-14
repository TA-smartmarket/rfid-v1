import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DemoFirmware, DEMO_PRODUCTS } from '../js/sources/demo.js';
import { LineSplitter, parseLine } from '../js/protocol.js';
import { TrolleyStore } from '../js/cart.js';

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const products = DEMO_PRODUCTS;

function pipeline({ seed = 1, auto = true, list = products, rng = mulberry32(seed) } = {}) {
  const splitter = new LineSplitter();
  const store = new TrolleyStore();
  const kinds = {};
  const events = {};
  const invalid = [];
  const notes = [];
  const order = [];   // Urutan event payload.
  const lines = [];
  const fw = new DemoFirmware({
    products: list, rng, auto, startMs: 0,
    emit: (text) => {
      for (const line of splitter.push(text)) {
        lines.push(line);
        const r = parseLine(line);
        kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
        if (r.kind === 'payload') order.push(r.payload.event);
        if (r.kind === 'invalid') invalid.push(r);
        if (r.kind === 'payload') {
          events[r.payload.event] = (events[r.payload.event] ?? 0) + 1;
          notes.push(...store.applyPayload(r.payload, fw?.now ?? 0));
        } else if (r.kind === 'sensor') {
          store.applySensor(r.sensor, fw?.now ?? 0);
        } else if (r.kind === 'boot') {
          notes.push(...store.markBoot());
        }
      }
    },
  });
  const run = (untilMs) => {
    for (let t = fw.now + 100; t <= untilMs; t += 100) fw.advance(t);
  };
  return { fw, store, kinds, events, invalid, notes, order, lines, run };
}

for (const seed of [1, 2, 3, 42]) {
  test(`demo seed ${seed}: 20 menit, keranjang web = keranjang simulator`, () => {
    const p = pipeline({ seed });
    p.run(20 * 60 * 1000);
    // Skenario terakhir diberi 15 detik untuk selesai: simulator mengubah fw.cart sebelum
    // event berat muncul (sama dengan tes Node-RED).
    p.fw.auto = false;
    p.run(20 * 60 * 1000 + 15000);
    assert.deepEqual(p.invalid, []);
    assert.ok(p.events.ITEM_ADDED > 10, 'ada barang masuk');
    assert.ok(p.events.ITEM_REMOVED > 3, 'ada barang keluar');
    // Barang keluar terutama tanpa scan (berat cocok), seperti alur normal di alat.
    const removed = p.lines.filter((l) => l.includes('"event":"ITEM_REMOVED"'));
    assert.ok(removed.filter((l) => l.includes('"match":"weight"')).length > removed.length / 2, 'keluar berat cocok');
    assert.ok(p.events.TELEMETRY >= 239);
    assert.ok(p.kinds.sensor >= 1199);
    const t = p.store.get('TROLLEY_SENSOR_01');
    assert.deepEqual(new Set(t.items.keys()), new Set(p.fw.cart.keys()));
    for (const [uid, g] of p.fw.cart) {
      assert.ok(Math.abs(t.items.get(uid).weightG - g) < 3, `berat ${uid}`);
    }
    // Tidak ada anomali yang tidak disengaja oleh skenario.
    const unexpected = p.notes.filter((n) =>
      ['DUPLICATE_UID', 'REMOVED_UNKNOWN', 'REMOVED_MISMATCH', 'SEQ_GAP', 'REBOOT', 'DUPLICATE'].includes(n.code));
    assert.deepEqual(unexpected, []);
  });
}

test('demo: perintah TARE, PING, STATUS, CAL, dan RX', () => {
  const p = pipeline({ auto: false });
  p.run(3000);
  p.fw.command('PING');
  p.fw.command('RX GET_STATUS');
  p.fw.command('TARE');
  p.fw.command('CAL abc');
  p.fw.command('CAL 174');
  p.fw.command('RX CAL 174');   // CAL tidak boleh dari server.
  assert.equal(p.events.PONG, 1);
  assert.equal(p.events.STATUS, 1);
  assert.equal(p.events.TARE_OK, 1);
  assert.equal(p.events.CALIBRATION_OK, 1);
});

test('demo: inisial, huruf kecil, dan alias seperti firmware', () => {
  const p = pipeline({ auto: false });
  p.run(3000);
  p.fw.command('s');
  p.fw.command('rx s');
  p.fw.command('Rx Ping');
  p.fw.command('t');
  p.run(5000);
  p.fw.command('rx t');
  p.fw.command('h');
  p.fw.command('207');
  p.fw.command('x');
  assert.equal(p.events.STATUS, 2);
  assert.equal(p.events.PONG, 1);
  assert.equal(p.events.TARE_OK, 2);
  assert.ok(p.lines.some((l) => l.includes('H bantuan')));
  assert.ok(p.lines.some((l) => l.includes('Perintah tidak dikenal')));
  assert.ok(p.lines.some((l) => l.includes('Tidak ada wizard')));
  assert.ok(!p.lines.some((l) => l.includes('CAL 174')));
});

const CAL_ORDER = ['CAL_STARTED', 'CAL_ZERO_OK', 'CAL_LOAD_OK', 'CALIBRATION_OK'];
const wizardEvents = (p) => p.order.filter((e) => e.startsWith('CAL') || e === 'TARE_OK');

test('demo: wizard C sampai CALIBRATION_OK, urutan event sama dengan firmware', () => {
  const p = pipeline({ auto: false });
  p.run(3000);
  p.fw.command('c');
  assert.equal(p.fw.cal.step, 1);
  p.run(5000);
  assert.equal(p.fw.cal.step, 2);
  p.fw.scenarioAdd();                 // Langkah 2: beban acuan 500 g.
  p.run(8000);
  assert.equal(p.fw.cal.step, 3);
  p.fw.command('abc');                // Massa tidak valid: tetap di langkah 3.
  p.fw.command('5');
  assert.equal(p.fw.cal.step, 3);
  p.fw.command('500');
  assert.equal(p.fw.cal, null);
  assert.deepEqual(wizardEvents(p), CAL_ORDER);
  const factor = Number(/Faktor=(-?[\d.]+)/.exec(p.lines.findLast((l) => l.includes('[CAL OK]')))[1]);
  assert.ok(Math.abs(factor - -483.69) < 0.01, `faktor ${factor}`);
  p.run(15000);                       // Beban acuan diangkat otomatis.
  assert.equal(p.fw.referenceG, 0);
  assert.equal(p.events.WEIGHT_CHANGED_UNPAIRED, undefined);
  assert.ok(p.fw.stable && Math.abs(p.fw.cleanWeightG) < 1);
  assert.deepEqual(p.invalid, []);
});

test('demo: wizard batal dengan X, perintah ditolak, dan timeout 60 detik', () => {
  const p = pipeline({ auto: false });
  p.run(3000);
  p.fw.command('C');
  p.fw.command('t');
  p.fw.command('rx t');
  p.fw.command('CAL 207');
  p.fw.command('500');                // Langkah 1: belum waktunya massa.
  assert.equal(p.events.TARE_OK, undefined);
  assert.ok(p.lines.some((l) => l.includes('Wizard berjalan')));
  assert.ok(p.lines.some((l) => l.includes('Massa baru diminta pada langkah 3')));
  p.fw.command('x');
  assert.equal(p.events.CAL_ABORTED, 1);
  assert.ok(p.fw.tared && p.fw.cal === null);
  p.run(6000);
  p.fw.command('T');
  assert.equal(p.events.TARE_OK, 1);
  p.run(9000);
  p.fw.command('c');
  p.run(80000);
  assert.equal(p.events.CAL_ABORTED, 2);
  assert.ok(p.lines.some((l) => l.includes('60 detik')));
  assert.equal(p.events.CALIBRATION_OK, undefined);
});

test('demo: scan selama wizard tidak dipasangkan', () => {
  const p = pipeline({ auto: false });
  p.run(3000);
  p.fw.command('c');
  p.fw.scan('AA11');
  assert.equal(p.events.RFID_SCAN_UNVERIFIED, 1);
  assert.equal(p.fw.pending, null);
});

test('demo: scan saat belum stabil, busy, timeout, unpaired', () => {
  const p = pipeline({ auto: false });
  p.run(3000);
  p.fw.scenarioUnpaired();
  p.fw.scan('AA11');                  // belum stabil
  p.run(6000);
  assert.equal(p.events.WEIGHT_CHANGED_UNPAIRED, 1);
  assert.equal(p.events.RFID_SCAN_UNVERIFIED, 1);
  p.fw.scan('AA11');
  p.fw.scan('BB22');
  assert.equal(p.events.RFID_BUSY, 1);
  p.run(17000);
  assert.equal(p.events.TAG_TIMEOUT, 1);
  assert.equal(p.store.get('TROLLEY_SENSOR_01').pending, null);
});

// Keluaran 5 menit dengan produk tetap (bukan DEMO_PRODUCTS, supaya edit daftar demo tidak
// mengubah hash). Hash direkam ulang 12 Desember 2026 karena simulator meniru aturan keluar
// baru (berat cocok, WAIT_TAG, field match, beban lepas 30–60 g); tes skenario simulator di
// bawah lulus lebih dulu. Hash lama (26 November 2026): b29a9659…504269f9.
// Direkam ulang lagi 12 Desember 2026 (MQTT): payload memuat boot_id dan transport mqtt, tanpa
// [TX-SIMULASI]; boot_id memakai satu angka acak sehingga urutan acak bergeser. Direkam ulang
// lagi setelah uji cepat ens6: toleransi max(10 g, 4%), beban tanpa tag, sapu platform kosong.
// Isi keluaran (sebelum MQTT): 18 ITEM_ADDED, 11 ITEM_REMOVED berat cocok, 2 ITEM_REMOVED scan dulu,
// 5 WEIGHT_CHANGED_UNPAIRED, 4 TAG_TIMEOUT.
const FIXED_PRODUCTS = [{ uid: 'AA000001', weight_g: 250 }, { uid: 'AA000002', weight_g: 174 }, { uid: 'AA000003', weight_g: 600 }];
const GOLDEN_SHA256 = 'd08c8468f76c9991909c6e3aad8f992c7aed8b4d6d0b1a9b62f6d89b0969231b';

function demoOutput(extra = {}) {
  let out = '';
  const fw = new DemoFirmware({
    products: FIXED_PRODUCTS, rng: mulberry32(1), auto: true, startMs: 0,
    emit: (t) => { out += t; }, ...extra,
  });
  for (let t = 100; t <= 5 * 60 * 1000; t += 100) fw.advance(t);
  return out;
}
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

test('demo: tanpa drift, keluaran deterministik dan sama dengan driftGPerMin 0', () => {
  assert.equal(sha256(demoOutput()), GOLDEN_SHA256);
  assert.equal(sha256(demoOutput({ driftGPerMin: 0 })), GOLDEN_SHA256);
});

test('demo: drift menggeser raw, auto-zero menahan berat kosong dekat 0', () => {
  const splitter = new LineSplitter();
  const sensors = [];
  const fw = new DemoFirmware({
    products: FIXED_PRODUCTS, rng: mulberry32(7), auto: false, startMs: 0, driftGPerMin: 6,
    emit: (text) => {
      for (const line of splitter.push(text)) {
        const r = parseLine(line);
        if (r.kind === 'sensor') sensors.push(r.sensor);
      }
    },
  });
  for (let t = 100; t <= 5 * 60 * 1000; t += 100) fw.advance(t);
  const first = sensors[2];          // log [SENSOR] tiap detik, jadi ini t = 3 dtk
  const last = sensors.at(-1);       // t = 300 dtk
  // 6 g/menit x (300 - 3) dtk / 60 = 29,7 g; raw = RAW_EMPTY + gram x (-483,69).
  assert.ok(Math.abs((last.raw - first.raw) / -483.69 - 29.7) < 0.5, `raw ${first.raw} -> ${last.raw}`);
  for (const s of sensors.slice(2)) assert.ok(Math.abs(s.weightG) <= 2, `berat ${s.weightG}`);
});

test('demo: reboot terdeteksi oleh store', () => {
  const p = pipeline({ auto: false });
  p.run(6000);
  p.fw.scenarioAdd(products[1]);
  p.run(12000);
  p.fw.command('DEMO_REBOOT');
  p.run(18000);
  const t = p.store.get('TROLLEY_SENSOR_01');
  assert.ok(p.notes.some((n) => n.code === 'REBOOT'));
  assert.equal(t.items.size, 1);
  assert.equal(t.status.tared, false);
  assert.equal(t.status.weightG, null);
});

// rng tetap 0,5: berat barang = weight_g persis dan tanpa noise.
const exact = (list) => pipeline({ auto: false, list, rng: () => 0.5 });
const payloadsOf = (p, event) => p.lines.filter((l) => l.includes(`"event":"${event}"`)).map((l) => JSON.parse(l));

test('demo: barang keluar tanpa scan dengan berat cocok, lalu scan konfirmasi', () => {
  const A = { uid: 'AA000001', weight_g: 100 };
  const B = { uid: 'AA000002', weight_g: 300 };
  const p = exact([A, B]);
  p.run(4000);
  p.fw.scenarioAdd(A);
  p.run(9000);
  p.fw.scenarioAdd(B);
  p.run(14000);
  assert.deepEqual(p.fw.items.map((i) => i.uid), ['AA000001', 'AA000002']);
  p.fw.scenarioRemove('AA000001');
  p.run(18000);
  const [removed] = payloadsOf(p, 'ITEM_REMOVED');
  assert.deepEqual([removed.uid, removed.delta_g, removed.match], ['AA000001', -100, 'weight']);
  assert.ok(p.lines.some((l) => l.includes('| berat cocok |')));
  const t = p.store.get('TROLLEY_SENSOR_01');
  assert.deepEqual([...t.items.keys()], ['AA000002']);
  const scans = p.events.RFID_SCAN;
  p.fw.scan('AA000001');
  p.run(30000);
  assert.equal(p.events.RFID_SCAN, scans, 'scan konfirmasi tidak mengirim RFID_SCAN');
  assert.equal(p.events.TAG_TIMEOUT, undefined);
  assert.ok(p.lines.some((l) => l.includes('scan dianggap konfirmasi')));
  assert.equal(payloadsOf(p, 'ITEM_ADDED')[0].match, 'scan_before');
  assert.ok(payloadsOf(p, 'TELEMETRY').every((x) => x.match === null));
});

test('demo: berat cocok dengan dua barang meminta scan; scan susulan mengeluarkan barang', () => {
  const A = { uid: 'AA000001', weight_g: 85 };
  const B = { uid: 'AA000002', weight_g: 90 };
  const p = exact([A, B]);
  p.run(4000);
  p.fw.scenarioAdd(A);
  p.run(9000);
  p.fw.scenarioAdd(B);
  p.run(14000);
  p.fw.scenarioRemove('AA000001');
  p.run(16000);
  assert.equal(p.events.REMOVAL_SCAN_NEEDED, 1);
  const t = p.store.get('TROLLEY_SENSOR_01');
  assert.equal(t.pending.mode, 'scan-out');
  assert.deepEqual(t.pending.candidates, ['AA000001', 'AA000002']);
  assert.ok(p.lines.some((l) => l.includes('cocok dengan 2 barang: AA000001 (85.0 g) AA000002 (90.0 g)')));
  p.run(20000);   // Skenario menempelkan barang yang diangkat ke reader.
  const [removed] = payloadsOf(p, 'ITEM_REMOVED');
  assert.deepEqual([removed.uid, removed.delta_g, removed.match], ['AA000001', -85, 'scan_after']);
  assert.equal(t.pending, null);
  assert.deepEqual([...t.items.keys()], ['AA000002']);
  assert.equal(p.events.WEIGHT_CHANGED_UNPAIRED, undefined);
});

test('demo: WAIT_TAG habis, UID lain, perintah S, dan TARE mengosongkan daftar', () => {
  const A = { uid: 'AA000001', weight_g: 85 };
  const B = { uid: 'AA000002', weight_g: 90 };
  const p = exact([A, B]);
  p.run(4000);
  p.fw.scenarioAdd(A);
  p.run(9000);
  p.fw.scenarioAdd(B);
  p.run(14000);
  p.fw.command('S');
  assert.ok(p.lines.some((l) => l === '[KERANJANG] 2 barang: AA000001 85.0 g, AA000002 90.0 g'));
  // Barang diangkat tanpa skenario (tidak ada scan susulan): 10 detik lalu unpaired.
  p.fw.changeLoad(-85);
  p.fw.cart.delete('AA000001');
  p.run(17000);
  assert.ok(p.fw.removalWait);
  p.fw.command('T');
  assert.equal(p.events.TARE_OK, undefined, 'TARE ditolak selama WAIT_TAG');
  p.run(28000);
  assert.equal(p.events.WEIGHT_CHANGED_UNPAIRED, 1);
  assert.equal(p.fw.removalWait, null);
  // UID lain saat WAIT_TAG: penurunan unpaired, lalu scan menunggu barang masuk.
  p.fw.changeLoad(-90);
  p.fw.cart.delete('AA000002');
  p.fw.listAdd('AA000003', 90);
  p.run(31000);
  assert.ok(p.fw.removalWait);
  p.fw.scan('BB000001');
  assert.equal(p.events.WEIGHT_CHANGED_UNPAIRED, 2);
  assert.equal(p.fw.pending.uid, 'BB000001');
  p.run(45000);
  // Platform kosong: sisa daftar (dua barang yang keluar tanpa pasangan + AA000003) disapu.
  assert.equal(p.fw.items.length, 0);
  assert.ok(p.lines.some((l) => l === '[KERANJANG] Platform kosong; daftar barang dikosongkan (3 barang dikeluarkan).'));
  // Barang yang masih tercatat dikirim sebagai ITEM_REMOVED match "empty" agar keranjang konsumen bersih.
  assert.deepEqual(payloadsOf(p, 'ITEM_REMOVED').filter((x) => x.match === 'empty').map((x) => x.uid).sort(),
    ['AA000001', 'AA000002', 'AA000003']);
  p.fw.listAdd('CC000001', 50);
  p.fw.command('T');
  assert.equal(p.events.TARE_OK, 1);
  assert.equal(p.fw.items.length, 0);
  assert.ok(p.lines.some((l) => l === '[KERANJANG] TARE; daftar barang dikosongkan (1 barang).'));
});

test('demo: beban tanpa tag tidak mengeluarkan barang lain; masuk lagi setelah konfirmasi = ITEM_ADDED', () => {
  const A = { uid: 'AA000001', weight_g: 85 };
  const p = exact([A]);
  p.run(4000);
  p.fw.scenarioAdd(A);
  p.run(9000);
  p.fw.changeLoad(84);   // Barang lain masuk tanpa scan (beban tanpa tag 84 g).
  p.run(12000);
  assert.equal(p.events.WEIGHT_CHANGED_UNPAIRED, 1);
  p.fw.changeLoad(-84);  // Beban tanpa tag diangkat: dua kandidat (A dan tanpa tag) -> minta scan.
  p.run(15000);
  assert.equal(p.events.REMOVAL_SCAN_NEEDED, 1);
  assert.ok(p.lines.some((l) => l.includes('tanpa-tag (84.0 g)')));
  p.run(27000);          // Tanpa scan: UNPAIRED, beban tanpa tag yang dianggap keluar.
  assert.equal(p.events.WEIGHT_CHANGED_UNPAIRED, 2);
  assert.equal(p.events.ITEM_REMOVED, undefined, 'A tetap di troli');
  assert.deepEqual(p.fw.items.map((i) => i.uid), ['AA000001']);
  p.fw.scenarioRemove('AA000001');
  p.run(31000);
  p.fw.scan('AA000001');  // Konfirmasi, lalu barang dimasukkan lagi.
  p.fw.changeLoad(85);
  p.fw.cart.set('AA000001', 85);
  p.run(35000);
  const added = payloadsOf(p, 'ITEM_ADDED');
  assert.equal(added.length, 2);
  assert.deepEqual([added[1].uid, added[1].match], ['AA000001', 'scan_before']);
  assert.ok(p.lines.some((l) => l.includes('(dimasukkan lagi)')));
});

test('demo: perintah dari jaringan (RX = topik cmd) mengikuti firmware 14 Des 2026', () => {
  const p = pipeline({ auto: false });
  const hex = (t) => [...new TextEncoder().encode(t)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  p.run(3000);
  p.fw.command(`WIFI ADD ${hex('HP')} ${hex('pw12345678')}`);
  p.run(5000);
  p.fw.command(`RX WIFI DEL ${hex('HP')}`);
  assert.deepEqual(p.fw.wifiNets, ['HP']);
  assert.ok(p.lines.some((l) => l.includes('[WIFI] Ditolak dari jaringan: "HP" sedang dipakai')));
  p.fw.command(`RX WIFI ADD ${hex('Lab')} ${hex('sandi-lab')}`);
  assert.deepEqual(p.fw.wifiNets, ['HP', 'Lab']);
  assert.ok(p.lines.some((l) => l === '[RX-SIMULASI] Perintah ESP utama: WIFI ADD (argumen disensor) (input Serial Monitor).'));
  assert.ok(!p.lines.some((l) => l.includes(hex('sandi-lab'))));
  p.fw.command(`RX MQTT HOST ${hex('evil.example')} 1883`);
  assert.ok(p.lines.some((l) => l.includes('[NET] Perintah MQTT hanya diterima dari Serial lokal')));
  p.fw.command('RX CAL 207');
  assert.ok(p.lines.some((l) => l.includes('CAL <gram> hanya dari Serial lokal')));
  p.fw.command('RX H');
  assert.ok(p.lines.some((l) => l.includes('Perintah tidak dikenal atau hanya dari Serial lokal: H')));
  p.fw.command('rx c');
  assert.equal(p.fw.cal.step, 1);
  p.run(8000);
  p.fw.scenarioAdd();
  p.run(14000);
  assert.equal(p.fw.cal.step, 3);
  p.fw.command('rx 5');
  assert.ok(p.lines.some((l) => l.startsWith('[CAL] Massa tidak valid: 5.')));
  p.fw.command('rx 500');
  assert.equal(p.fw.cal, null);
  assert.deepEqual(wizardEvents(p).filter((e) => e !== 'TARE_OK'), CAL_ORDER);
  p.fw.command('rx x');
  assert.ok(p.lines.some((l) => l.includes('Tidak ada wizard')));
  assert.deepEqual(p.invalid, []);
});
