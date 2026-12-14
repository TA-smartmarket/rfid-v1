import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createNoderedForwarder, noderedUrl, toNoderedItem, NODERED_PATH,
} from '../tools/bridge/nodered.mjs';
import { DemoFirmware, DEMO_PRODUCTS } from '../js/sources/demo.js';
import { LineSplitter, parseSensorLine } from '../js/protocol.js';

const PAYLOAD = '{"device_id":"TROLLEY_SENSOR_01","seq":2,"uptime_ms":15000,"event":"ITEM_ADDED","uid":"04AB12CD","weight_g":250.0,"delta_g":250.0,"stable":true,"calibrated":true,"tared":true,"hx711_online":true,"simulated":true,"delivered":false,"transport":"serial_placeholder"}';
const SENSOR = '[SENSOR] raw=227589, sampel=10/10, berat=0.174 kg, noise_pp=0.002 kg, stabil=ya, scan_pending=tidak';

test('noderedUrl: URL tanpa path dilengkapi endpoint flow, URL lengkap dipertahankan', () => {
  assert.equal(noderedUrl('https://nr.example.com'), `https://nr.example.com${NODERED_PATH}`);
  assert.equal(noderedUrl('https://nr.example.com/'), `https://nr.example.com${NODERED_PATH}`);
  assert.equal(noderedUrl('http://10.0.0.5:1880/lain'), 'http://10.0.0.5:1880/lain');
  assert.throws(() => noderedUrl('ws://nr.example.com'), /http/);
  assert.throws(() => noderedUrl('bukan url'));
});

test('toNoderedItem: payload, [SENSOR], dan banner dikirim; log manusia tidak', () => {
  const p = toNoderedItem(PAYLOAD, 1000);
  assert.equal(p.kind, 'payload');
  assert.equal(p.ts, 1000);
  assert.equal(p.data.event, 'ITEM_ADDED');
  assert.equal(p.data.delta_g, 250);

  const s = toNoderedItem(SENSOR, 2000);
  assert.deepEqual(s, {
    kind: 'sensor', ts: 2000,
    sensor: { raw: 227589, weightG: 174, noiseG: 2, stable: true, scanPending: false },
  });

  assert.deepEqual(toNoderedItem('SMART MARKET - RC522 + HX711 - satu ESP32', 3), { kind: 'boot', ts: 3 });
  assert.equal(toNoderedItem('[TX-SIMULASI] Data sudah ditransfer ke ESP utama', 4), null);
  assert.equal(toNoderedItem('{"rusak":', 5), null);
  assert.equal(toNoderedItem('', 6), null);
});

function fakeFetch() {
  const calls = [];
  let fail = false;
  let pending = null;
  const fn = (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    if (pending) return pending.promise;
    if (fail) return Promise.reject(new Error('ECONNREFUSED'));
    return Promise.resolve({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) });
  };
  return {
    fn,
    calls,
    setFail(v) { fail = v; },
    hold() {
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      pending = { promise, release: () => { pending = null; resolve({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) }); } };
      return pending;
    },
  };
}

const item = (kind, ts) => ({ kind, ts });

test('forwarder: kirim batch {source, items} dan abaikan null', async () => {
  const f = fakeFetch();
  const fw = createNoderedForwarder({ url: 'https://x/y', source: 'serial:COM5', fetchFn: f.fn, log: () => {} });
  fw.push(item('sensor', 1));
  fw.push(null);
  fw.push(item('payload', 2));
  await fw.flush();
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0].body, { source: 'serial:COM5', items: [item('sensor', 1), item('payload', 2)] });
  await fw.flush();
  assert.equal(f.calls.length, 1, 'antrean kosong tidak mengirim apa pun');
  assert.equal(fw.stats().sent, 2);
});

test('forwarder: gagal -> data diantrekan dengan urutan tetap, coba lagi setelah jeda, log sekali', async () => {
  const f = fakeFetch();
  const logs = [];
  let now = 0;
  const fw = createNoderedForwarder({ url: 'https://x/y', source: 'demo', fetchFn: f.fn, now: () => now, log: (m) => logs.push(m) });
  f.setFail(true);
  fw.push(item('payload', 1));
  await fw.flush();
  fw.push(item('payload', 2));
  await fw.flush();                       // masih dalam jeda: tidak mencoba
  assert.equal(f.calls.length, 1);
  now = 3000;
  await fw.flush();                       // gagal lagi, tetapi tidak log ulang
  assert.equal(f.calls.length, 2);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /Gagal kirim/);
  f.setFail(false);
  now = 6000;
  await fw.flush();
  assert.deepEqual(f.calls[2].body.items, [item('payload', 1), item('payload', 2)]);
  assert.match(logs[1], /Tersambung lagi/);
  assert.equal(fw.stats().failing, false);
});

test('forwarder: HTTP error (mis. 404 flow belum dideploy) dianggap gagal', async () => {
  const f = fakeFetch();
  const logs = [];
  const fn = (url, init) => {
    f.calls.push(init);
    return Promise.resolve({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) });
  };
  const fw = createNoderedForwarder({ url: 'https://x/y', source: 'demo', fetchFn: fn, log: (m) => logs.push(m) });
  fw.push(item('payload', 1));
  await fw.flush();
  assert.match(logs[0], /HTTP 404/);
  assert.equal(fw.stats().queued, 1);
});

test('forwarder: antrean penuh membuang [SENSOR] terlama dulu, event dipertahankan', async () => {
  const f = fakeFetch();
  const fw = createNoderedForwarder({ url: 'https://x/y', source: 'demo', fetchFn: f.fn, log: () => {} });
  fw.push(item('payload', 0));
  for (let i = 1; i <= 600; i++) fw.push(item('sensor', i));
  const st = fw.stats();
  assert.equal(st.queued, 500);
  assert.equal(st.dropped, 101);
  for (let i = 0; i < 5; i++) await fw.flush();
  const sent = f.calls.flatMap((c) => c.body.items);
  assert.deepEqual(sent[0], item('payload', 0));
  assert.deepEqual(sent[1], item('sensor', 102));
  assert.deepEqual(sent.at(-1), item('sensor', 600));
});

test('forwarder: push selama request berjalan tidak menggeser batch yang sedang dikirim', async () => {
  const f = fakeFetch();
  const fw = createNoderedForwarder({ url: 'https://x/y', source: 'demo', fetchFn: f.fn, log: () => {} });
  fw.push(item('payload', 1));
  const held = f.hold();
  const inflight = fw.flush();
  fw.push(item('payload', 2));
  await fw.flush();                       // sedang mengirim: tidak membuat request kedua
  assert.equal(f.calls.length, 1);
  held.release();
  await inflight;
  await fw.flush();
  assert.deepEqual(f.calls.map((c) => c.body.items), [[item('payload', 1)], [item('payload', 2)]]);
});

// ---------- Flow Node-RED (web/nodered/smart-market-sensor.json) ----------

const flowNodes = JSON.parse(readFileSync(new URL('../nodered/smart-market-sensor.json', import.meta.url)));
const fnNode = (name) => flowNodes.find((n) => n.type === 'function' && n.name === name);

// Menjalankan kode function node seperti Node-RED, dengan context flow tiruan.
function nodeRedFunction(name, context) {
  const node = fnNode(name);
  const run = new Function('msg', 'flow', 'node', node.func);
  const flow = { get: (k) => context[k], set: (k, v) => { context[k] = v; } };
  return (msg) => run(msg, flow, { warn() {}, error() {} });
}

function outputsByLabel(name, result) {
  const labels = fnNode(name).outputLabels;
  return Object.fromEntries(labels.map((l, i) => [l, result[i]]));
}

test('flow: setiap output function tersambung ke widget dengan urutan label yang benar', () => {
  const proc = fnNode('Olah data sensor');
  assert.equal(proc.wires.length, proc.outputs);
  assert.equal(proc.outputLabels.length, proc.outputs);
  const byId = new Map(flowNodes.map((n) => [n.id, n]));
  const target = (i) => byId.get(proc.wires[i][0]);
  const labelOf = Object.fromEntries(proc.outputLabels.map((l, i) => [l, target(i)]));
  assert.equal(labelOf.berat.label, 'Berat');
  assert.equal(labelOf.grafik.type, 'ui-chart');
  assert.equal(labelOf.log.type, 'ui-table');
  assert.equal(labelOf.troli.type, 'ui-table');
  assert.equal(labelOf.total.label, 'Total');
  const httpIn = flowNodes.find((n) => n.type === 'http in');
  assert.equal(httpIn.url, NODERED_PATH);
  assert.equal(httpIn.method, 'post');
});


function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Simulator firmware -> bridge (forwarder) -> function Node-RED, dengan waktu virtual.
async function runPipeline({ seed, minutes, source = 'demo', context = {} }) {
  const process = nodeRedFunction('Olah data sensor', context);
  const last = {};
  const chartPoints = [];
  const fetchFn = async (url, init) => {
    const out = outputsByLabel('Olah data sensor', process({ payload: JSON.parse(init.body) }));
    for (const [k, v] of Object.entries(out)) {
      if (v === null) continue;
      if (k === 'grafik') chartPoints.push(...v);
      else last[k] = v.payload;
    }
    return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) };
  };
  let now = 0;
  const fwd = createNoderedForwarder({ url: 'https://x/y', source, fetchFn, now: () => now, log: () => {} });
  const splitter = new LineSplitter();
  const sim = new DemoFirmware({
    products: DEMO_PRODUCTS, rng: mulberry32(seed), auto: true, startMs: 0,
    emit: (text) => { for (const l of splitter.push(text)) fwd.push(toNoderedItem(l, now)); },
  });
  // Skenario terakhir diberi 15 detik untuk selesai: simulator mengubah sim.cart saat
  // scan, sedangkan ITEM_REMOVED baru muncul beberapa detik kemudian.
  const endMs = minutes * 60_000;
  for (now = 100; now <= endMs + 15_000; now += 100) {
    if (now === endMs) sim.auto = false;
    sim.advance(now);
    if (now % 500 === 0) await fwd.flush();
  }
  await fwd.flush();
  return { sim, last, chartPoints, context };
}

for (const seed of [1, 7]) {
  test(`flow: demo seed ${seed} 10 menit, isi troli Node-RED = isi troli simulator`, async () => {
    const { sim, last, chartPoints } = await runPipeline({ seed, minutes: 10 });
    const rows = last.troli;
    assert.ok(rows.length > 0, 'ada barang di troli');
    assert.deepEqual(new Set(rows.map((r) => r.UID)), new Set(sim.cart.keys()));
    assert.equal(rows.length, sim.cart.size);
    // Node-RED tidak lagi menerima katalog: troli hanya berisi UID, berat, dan jam masuk.
    let totalG = 0;
    for (const r of rows) {
      assert.deepEqual(Object.keys(r), ['No', 'UID', 'Berat', 'Masuk']);
      const g = Number(r.Berat.replace(' kg', '')) * 1000;
      assert.ok(Math.abs(g - sim.cart.get(r.UID)) < 3, `berat ${r.UID}`);
      totalG += g;
    }
    assert.match(last.total, new RegExp(`^${rows.length} barang · \\d+\\.\\d{3} kg$`));
    // Tiap baris dan total dibulatkan ke 1 g, jadi selisih maksimal 0,5 g per baris + 0,5 g.
    assert.ok(Math.abs(Number(last.total.split(' · ')[1].replace(' kg', '')) * 1000 - totalG) <= rows.length * 0.5 + 0.5, last.total);
    assert.ok(last.log.every((r) => !('Produk' in r)));
    assert.equal(last.sumber, 'DEMO (simulator, bukan alat)');
    assert.match(last.perangkat, /^TROLLEY_SENSOR_01 · seq \d+$/);
    assert.equal(last.kalibrasi, 'kalibrasi ya · TARE ya');
    assert.equal(last.hx711, 'online');
    assert.match(last.berat, /^-?\d+\.\d{3} kg$/);
    assert.ok(last.log.length > 0 && last.log.length <= 50);
    assert.ok(last.log.every((r) => !['TELEMETRY', 'STATUS', 'PONG'].includes(r.Event)));
    // Grafik: satu titik per log [SENSOR] (~1/detik), x memakai waktu bridge.
    assert.ok(chartPoints.length > 550, `titik grafik ${chartPoints.length}`);
    assert.ok(chartPoints.every((m) => m.payload.length === 0 || (Number.isFinite(m.payload.x) && Number.isFinite(m.payload.y))));
  });
}

test('flow: sumber berganti (demo -> alat) mengosongkan log, troli, dan grafik', async () => {
  const context = {};
  await runPipeline({ seed: 1, minutes: 3, context });
  assert.ok(context.state.cart.length + context.state.log.length > 0);
  const process = nodeRedFunction('Olah data sensor', context);
  const out = outputsByLabel('Olah data sensor', process({
    payload: { source: 'serial:COM5', items: [toNoderedItem(SENSOR, 1)] },
  }));
  assert.deepEqual(out.log.payload, []);
  assert.deepEqual(out.troli.payload, []);
  assert.deepEqual(out.grafik[0].payload, [], 'pesan pertama mengosongkan grafik');
  assert.deepEqual(out.grafik[1].payload, { x: 1, y: 0.174 });
  assert.equal(out.sumber.payload, 'serial:COM5');
  assert.equal(out.berat.payload, '0.174 kg');
});

test('flow: body tidak sah diabaikan tanpa error', () => {
  const process = nodeRedFunction('Olah data sensor', {});
  assert.equal(process({ payload: 'teks' }), null);
  assert.equal(process({ payload: { items: 'bukan array' } }), null);
  const out = process({ payload: { source: 'demo', items: [null, 5, { kind: 'payload', data: {} }] } });
  assert.equal(out[0].payload, 'belum valid');
});

test('flow: tombol reset hanya mengosongkan tampilan', () => {
  const context = { state: { log: [{ Event: 'ITEM_ADDED' }], cart: [{ uid: 'A' }], source: 'demo' } };
  const reset = nodeRedFunction('Reset tampilan', context);
  const out = reset({ payload: '' });
  assert.deepEqual(out.map((m) => m.payload), [[], [], '0 barang · 0.000 kg', []]);
  assert.deepEqual(context.state.cart, []);
  assert.equal(context.state.source, 'demo');
});

test('flow: watchdog membedakan data baru dan data basi', () => {
  const context = {};
  const tick = nodeRedFunction('Cek data masuk', context);
  assert.match(tick({}).payload, /belum ada data/);
  context.lastSeen = Date.now();
  assert.match(tick({}).payload, /^online · data \d dtk lalu$/);
  context.lastSeen = Date.now() - 60_000;
  assert.match(tick({}).payload, /^TIDAK ADA DATA sejak \d{2}\.\d{2}\.\d{2}$/);
});

test('flow: keluar berat cocok dan minta scan tampil di log; troli berkurang', () => {
  const context = {};
  const process = nodeRedFunction('Olah data sensor', context);
  const pay = (seq, fields) => toNoderedItem(JSON.stringify({
    device_id: 'TROLLEY_SENSOR_01', seq, uptime_ms: 1000 * seq, uid: null, weight_g: 0, delta_g: null, match: null,
    stable: true, calibrated: true, tared: true, hx711_online: true, simulated: true, delivered: false,
    transport: 'serial_placeholder', ...fields,
  }), seq);
  process({ payload: { source: 'serial:COM5', items: [
    pay(1, { event: 'ITEM_ADDED', uid: '10111213', weight_g: 85, delta_g: 85, match: 'scan_before' }),
    pay(2, { event: 'ITEM_ADDED', uid: '20212223', weight_g: 180, delta_g: 95, match: 'scan_before' }),
  ] } });
  const ask = outputsByLabel('Olah data sensor', process({ payload: { source: 'serial:COM5', items: [
    pay(3, { event: 'REMOVAL_SCAN_NEEDED', weight_g: 95, delta_g: -85 }),
  ] } }));
  assert.equal(ask.log.payload[0].Event, 'REMOVAL_SCAN_NEEDED');
  assert.match(ask.rfid.payload, /^REMOVAL_SCAN_NEEDED · /);
  const out = outputsByLabel('Olah data sensor', process({ payload: { source: 'serial:COM5', items: [
    pay(4, { event: 'ITEM_REMOVED', uid: '10111213', weight_g: 95, delta_g: -85, match: 'scan_after' }),
    pay(5, { event: 'ITEM_REMOVED', uid: '20212223', weight_g: 0, delta_g: -95, match: 'weight' }),
  ] } }));
  assert.deepEqual(out.log.payload.slice(0, 2).map((r) => r.Event),
    ['ITEM_REMOVED · berat cocok', 'ITEM_REMOVED · scan setelah angkat']);
  assert.deepEqual(out.troli.payload, []);
  assert.equal(out.total.payload, '0 barang · 0.000 kg');
});

test('flow MQTT: event, log [SENSOR], status diubah ke item; duplikat boot_id+seq dibuang', () => {
  const adapt = nodeRedFunction('MQTT ke item', {});
  const context = {};
  const process = nodeRedFunction('Olah data sensor', context);
  const ev = (seq, event, extra = {}) => JSON.stringify({
    device_id: 'TROLLEY_SENSOR_01', boot_id: '1A2B3C4D', seq, uptime_ms: seq * 1000, event, uid: '04AB12CD',
    weight_g: 85, delta_g: 85, match: 'scan_before', stable: true, calibrated: true, tared: true,
    hx711_online: true, simulated: false, transport: 'mqtt', ...extra,
  });
  const run = (topic, payload) => {
    const m = adapt({ topic: `smartmarket/trolley/TROLLEY_SENSOR_01/${topic}`, payload });
    return m ? outputsByLabel('Olah data sensor', process(m)) : null;
  };
  run('event', ev(1, 'ITEM_ADDED'));
  const dup = run('event', ev(1, 'ITEM_ADDED'));   // Kiriman ulang QoS 1.
  assert.equal(context.state.cart.length, 1);
  assert.equal(dup.troli, null, 'duplikat tidak mengubah troli');
  const s = run('log', '[SENSOR] raw=-60000, sampel=10/10, berat=0.085 kg, noise_pp=0.002 kg, stabil=ya, scan_pending=tidak');
  assert.equal(s.berat.payload, '0.085 kg');
  assert.equal(adapt({ topic: 'smartmarket/trolley/TROLLEY_SENSOR_01/log', payload: '[RFID] lain' }), null);
  assert.equal(adapt({ topic: 'smartmarket/trolley/TROLLEY_SENSOR_01/cmd', payload: 'T' }), null);
  const off = run('status', '{"device_id":"TROLLEY_SENSOR_01","boot_id":"1A2B3C4D","state":"offline"}');
  assert.equal(off.log.payload[0].Event, 'ESP32 OFFLINE');
  assert.equal(off.sumber.payload, 'mqtt');
  const broker = flowNodes.find((n) => n.type === 'mqtt-broker');
  assert.ok(broker && broker.usetls && broker.port === '8883' && !('credentials' in broker));
  // Tiga langganan terpisah: topik cmd (dapat berisi WIFI ADD dengan password hex) tidak ikut diterima.
  const topics = flowNodes.filter((n) => n.type === 'mqtt in').map((n) => n.topic).sort();
  assert.deepEqual(topics, ['smartmarket/trolley/+/event', 'smartmarket/trolley/+/log', 'smartmarket/trolley/+/status']);
});

test('flow: nama RFID di Node-RED; endpoint HTTP tetap (14 Des 2026)', () => {
  assert.equal(flowNodes.find((n) => n.type === 'tab').label, 'Smart Market · RFID');
  const page = flowNodes.find((n) => n.type === 'ui-page');
  assert.equal(page.name, 'RFID + Load Cell');
  assert.equal(page.path, '/rfid');
  assert.equal(flowNodes.find((n) => n.type === 'http in').url, '/smart-market/sensor');
});

test('flow: HTTP dan MQTT bergantian tidak mengosongkan troli; boot_id baru mengosongkan troli', () => {
  const context = {};
  const adapt = nodeRedFunction('MQTT ke item', {});
  const process = nodeRedFunction('Olah data sensor', context);
  const ev = (boot, seq, event) => ({
    device_id: 'TROLLEY_SENSOR_01', boot_id: boot, seq, uptime_ms: seq * 1000, event, uid: '04AB12CD',
    weight_g: 85, delta_g: 85, match: 'scan_before', stable: true, calibrated: true, tared: true,
    hx711_online: true, simulated: false, transport: 'mqtt',
  });
  const topic = (k) => `smartmarket/trolley/TROLLEY_SENSOR_01/${k}`;
  process({ payload: { source: 'serial:COM5', items: [{ kind: 'payload', ts: 1, data: ev('B1', 1, 'ITEM_ADDED') }] } });
  assert.equal(context.state.cart.length, 1);
  process(adapt({ topic: topic('log'), payload: SENSOR }));
  assert.equal(context.state.cart.length, 1, 'sumber mqtt sesudah serial (alat yang sama) tidak mengosongkan troli');
  process({ payload: { source: 'serial:COM5', items: [{ kind: 'payload', ts: 2, data: ev('B1', 2, 'STATUS') }] } });
  assert.equal(context.state.cart.length, 1);
  const out = outputsByLabel('Olah data sensor', process(adapt({ topic: topic('event'), payload: JSON.stringify(ev('B2', 1, 'STATUS')) })));
  assert.equal(context.state.cart.length, 0, 'ESP32 restart: daftar barang firmware hilang');
  assert.deepEqual(out.troli.payload, []);
  assert.ok(out.log.payload.some((r) => r.Event === 'ESP32 RESTART (boot_id baru, perlu TARE)'));
});

test('flow MQTT: log [SENSOR] sebelum TARE tetap diterima (berat null, raw ada)', () => {
  // Ditemukan 14 Des 2026: regex lama mewajibkan "berat=X kg, noise_pp=", sehingga log sebelum
  // TARE dibuang dan chip data menampilkan TIDAK ADA DATA walau ESP32 publish tiap detik.
  const adapt = nodeRedFunction('MQTT ke item', {});
  const topic = 'smartmarket/trolley/TROLLEY_SENSOR_01/log';
  const line = '[SENSOR] raw=54632, sampel=10/10, berat=belum valid, stabil=tidak, scan_pending=tidak';
  const m = adapt({ topic, payload: line });
  assert.ok(m, 'baris belum valid tidak boleh dibuang');
  assert.deepEqual(m.payload.items[0].sensor, parseSensorLine(line));
  const w = adapt({ topic, payload: '[SENSOR] menunggu sampel, berat=belum valid, stabil=tidak, scan_pending=tidak' });
  assert.equal(w.payload.items[0].sensor.raw, null);
  const v = adapt({ topic, payload: '[SENSOR] raw=-60000, sampel=10/10, berat=-0.004 kg, noise_pp=0.001 kg, stabil=ya, scan_pending=ya' });
  assert.deepEqual(v.payload.items[0].sensor, { raw: -60000, weightG: -4, noiseG: 1, stable: true, scanPending: true });
  const context = {};
  const out = outputsByLabel('Olah data sensor', nodeRedFunction('Olah data sensor', context)(m));
  assert.equal(out.berat.payload, 'belum valid');
  assert.ok(Number.isFinite(context.lastSeen), 'lastSeen diperbarui sehingga watchdog tidak menandai kosong');
});
