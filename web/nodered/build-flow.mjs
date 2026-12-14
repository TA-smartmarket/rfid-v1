// Menyusun flow Node-RED "Smart Market · Sensor" menjadi smart-market-sensor.json.
//   node build-flow.mjs            lalu   node deploy.mjs   (lihat web/README.md)
// Ubah kode function di file ini, bukan di JSON hasilnya. Id node dibuat tetap
// (hash nama) supaya deploy ulang mengganti node yang sama.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const id = (name) => createHash('sha1').update(`smart-market-sensor:${name}`).digest('hex').slice(0, 16);
const TAB = id('tab');

const PROCESS = String.raw`// Masukan dari bridge.mjs --nodered: { source, items: [...] }.
// Format item: lihat web/tools/bridge/nodered.mjs di repo sensor.
const body = msg.payload;
if (!body || !Array.isArray(body.items)) return null;

const TZ = 'Asia/Jakarta';
const jam = (ms) => new Date(ms).toLocaleTimeString('id-ID', { timeZone: TZ, hour12: false });
const kg = (g) => (typeof g === 'number' ? (g / 1000).toFixed(3) + ' kg' : '—');
const QUIET = ['TELEMETRY', 'STATUS', 'PONG'];
const RESULT = ['ITEM_ADDED', 'ITEM_REMOVED', 'TAG_TIMEOUT', 'RFID_SCAN_UNVERIFIED', 'REMOVAL_SCAN_NEEDED'];
// Cara firmware memasangkan barang keluar (field match).
const MATCH = { weight: 'berat cocok', scan_after: 'scan setelah angkat', scan_before: 'scan sebelum angkat', empty: 'platform kosong' };

const st = flow.get('state') || { log: [], cart: [], sensor: null, status: null, rfid: null, source: null };
const chart = [];
let logChanged = false;
let cartChanged = false;

const source = String(body.source || 'tidak diketahui').slice(0, 40);
// Data demo dan data alat tidak dicampur. HTTP (serial:COMx) dan MQTT dari alat yang sama boleh bergantian
// tanpa mengosongkan troli (temuan audit 14 Des 2026).
const isDemo = (s) => s === 'demo';
if (!st.source || isDemo(st.source) !== isDemo(source)) {
    st.log = []; st.cart = []; st.sensor = null; st.status = null; st.rfid = null; st.boot = null;
    chart.push({ payload: [] });
    logChanged = cartChanged = true;
}
st.source = source;

function addLog(ts, event, p) {
    const uid = p && p.uid;
    const how = p && p.event === 'ITEM_REMOVED' && MATCH[p.match];
    st.log.unshift({
        Jam: jam(ts),
        Event: how ? event + ' · ' + how : event,
        UID: uid || '—',
        Delta: p ? kg(p.delta_g) : '—',
        Total: p ? kg(p.weight_g) : '—',
    });
    if (st.log.length > 50) st.log.length = 50;
    logChanged = true;
}

for (const it of body.items.slice(0, 500)) {
    if (!it || typeof it !== 'object') continue;
    const ts = Number.isFinite(it.ts) ? it.ts : Date.now();
    if (it.kind === 'sensor' && it.sensor) {
        st.sensor = it.sensor;
        if (typeof it.sensor.weightG === 'number') {
            chart.push({ topic: 'berat', payload: { x: ts, y: it.sensor.weightG / 1000 } });
        }
    } else if (it.kind === 'payload' && it.data && typeof it.data.event === 'string') {
        const p = it.data;
        // boot_id baru = ESP32 restart: daftar barang di RAM firmware hilang, jadi troli di sini ikut dikosongkan.
        if (typeof p.boot_id === 'string') {
            if (st.boot && st.boot !== p.boot_id) {
                if (st.cart.length) { st.cart = []; cartChanged = true; }
                addLog(ts, 'ESP32 RESTART (boot_id baru, perlu TARE)', null);
            }
            st.boot = p.boot_id;
        }
        // QoS 1 dan antrean firmware bisa mengirim ulang: buang duplikat (boot_id, seq).
        if (typeof p.boot_id === 'string' && Number.isInteger(p.seq)) {
            if (!st.seen || st.seen.boot !== p.boot_id) st.seen = { boot: p.boot_id, seqs: [] };
            if (st.seen.seqs.includes(p.seq)) continue;
            st.seen.seqs.push(p.seq);
            if (st.seen.seqs.length > 300) st.seen.seqs.shift();
        }
        st.status = { device: p.device_id, calibrated: p.calibrated, tared: p.tared, hx: p.hx711_online, seq: p.seq };
        if (!QUIET.includes(p.event)) addLog(ts, p.event, p);
        if (p.event === 'RFID_SCAN') st.rfid = { pending: true, uid: p.uid, ts };
        else if (RESULT.includes(p.event)) st.rfid = { pending: false, event: p.event, uid: p.uid, ts };
        if (p.event === 'ITEM_ADDED' && p.uid) {
            st.cart.push({ uid: p.uid, deltaG: p.delta_g, ts });
            cartChanged = true;
        } else if (p.event === 'ITEM_REMOVED' && p.uid) {
            const i = st.cart.findIndex((c) => c.uid === p.uid);
            if (i >= 0) { st.cart.splice(i, 1); cartChanged = true; }
        }
    } else if (it.kind === 'status' && typeof it.state === 'string') {
        if (st.online !== it.state) addLog(ts, 'ESP32 ' + it.state.toUpperCase(), null);
        st.online = it.state;
    } else if (it.kind === 'boot') {
        addLog(ts, 'ESP32 RESTART (perlu TARE)', null);
    }
}

flow.set('state', st);
flow.set('lastSeen', Date.now());

const s = st.sensor;
const stat = st.status;
let rfidText = '—';
if (s && s.scanPending && st.rfid && st.rfid.pending) rfidText = 'menunggu barang · ' + st.rfid.uid;
else if (st.rfid && !st.rfid.pending) rfidText = st.rfid.event + (st.rfid.uid ? ' · ' + st.rfid.uid : '') + ' · ' + jam(st.rfid.ts);

const out = new Array(13).fill(null);
out[0] = { payload: s && typeof s.weightG === 'number' ? kg(s.weightG) : 'belum valid' };
out[1] = { payload: s ? (s.stable ? 'ya' : 'tidak') : '—' };
out[2] = { payload: s ? kg(s.noiseG) : '—' };
out[3] = { payload: s && s.raw != null ? String(s.raw) : '—' };
out[4] = chart.length ? chart : null;
out[5] = { payload: source === 'demo' ? 'DEMO (simulator, bukan alat)' : source };
out[6] = { payload: stat ? stat.device + ' · seq ' + stat.seq : '—' };
out[7] = { payload: stat ? 'kalibrasi ' + (stat.calibrated ? 'ya' : 'BELUM') + ' · TARE ' + (stat.tared ? 'ya' : 'BELUM') : '—' };
out[8] = { payload: stat ? (stat.hx ? 'online' : 'OFFLINE') : '—' };
out[9] = { payload: rfidText };
if (logChanged) out[10] = { payload: st.log };
if (cartChanged) {
    let totalG = 0;
    const rows = st.cart.map((c, i) => {
        if (typeof c.deltaG === 'number') totalG += c.deltaG;
        return { No: i + 1, UID: c.uid, Berat: kg(c.deltaG), Masuk: jam(c.ts) };
    });
    out[11] = { payload: rows };
    out[12] = { payload: rows.length + ' barang · ' + kg(totalG) };
}
return out;`;

const MQTT_ADAPT = String.raw`// Pesan MQTT smartmarket/trolley/<device>/{event,log,status} -> body yang sama dengan bridge.
const kind = String(msg.topic).split('/')[3];
const text = String(msg.payload);
const ts = Date.now();
let item = null;
if (kind === 'event') {
    try { item = { kind: 'payload', ts, data: JSON.parse(text) }; } catch (e) { return null; }
} else if (kind === 'log') {
    // Aturan sama dengan parseSensorLine() di web/js/protocol.js: sebelum TARE firmware menulis
    // "berat=belum valid" tanpa noise_pp, dan sebelum sampel penuh "menunggu sampel" tanpa raw.
    if (!/^\[SENSOR\]/.test(text)) return null;
    const grams = (re) => { const m = re.exec(text); return m ? Math.round(Number(m[1]) * 1000 * 10) / 10 : null; };
    const raw = /raw=(-?\d+)/.exec(text);
    item = { kind: 'sensor', ts, sensor: {
        raw: raw ? Number(raw[1]) : null,
        weightG: grams(/berat=(-?\d+(?:\.\d+)?) kg/),
        noiseG: grams(/noise_pp=(-?\d+(?:\.\d+)?) kg/),
        stable: /stabil=ya/.test(text),
        scanPending: /scan_pending=ya/.test(text),
    } };
} else if (kind === 'status') {
    try { item = { kind: 'status', ts, state: JSON.parse(text).state }; } catch (e) { return null; }
}
return item ? { payload: { source: 'mqtt', items: [item] } } : null;`;

const WATCHDOG = String.raw`// Menandai bila data (MQTT atau bridge) berhenti masuk.
const seen = flow.get('lastSeen');
if (!seen) return { payload: 'belum ada data · cek ESP32 (MQTT) atau bridge --nodered' };
const age = Math.round((Date.now() - seen) / 1000);
const jam = new Date(seen).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false });
return { payload: age <= 5 ? 'online · data ' + age + ' dtk lalu' : 'TIDAK ADA DATA sejak ' + jam };`;

const RESET = String.raw`// Tombol "Reset troli & log": hanya tampilan Node-RED, tidak mengirim perintah ke ESP32.
const st = flow.get('state');
if (st) {
    st.log = [];
    st.cart = [];
    flow.set('state', st);
}
return [{ payload: [] }, { payload: [] }, { payload: '0 barang · 0.000 kg' }, { payload: [] }];`;

const INFO = `Data sensor RFID + load cell (ESP32 sensor troli).

Sumber utama: topik MQTT smartmarket/trolley/+/event|log|status (ESP32 lewat Wi-Fi).
Cadangan tanpa Wi-Fi, dari laptop yang tercolok ESP32:
    cd web/tools/bridge
    node bridge.mjs --port COM5 --nodered ${'https://nodered.103-155-224-184.sslip.io'}

Dashboard: /dashboard/rfid
Endpoint: POST /smart-market/sensor, body { source, items } (web/tools/bridge/nodered.mjs).
State disimpan di context flow (memori), hilang bila Node-RED restart.`;

// ---------- Konfigurasi dashboard (global) ----------
const BASE = id('ui-base');
const THEME = id('ui-theme');
const PAGE = id('ui-page');
const G = {
  berat: id('g-berat'),
  status: id('g-status'),
  troli: id('g-troli'),
  grafik: id('g-grafik'),
  log: id('g-log'),
};

const configs = [
  {
    id: BASE, type: 'ui-base', name: 'Smart Market', path: '/dashboard', appIcon: '',
    includeClientData: true, acceptsClientConfig: ['ui-notification', 'ui-control'],
    showPathInSidebar: false, headerContent: 'page', navigationStyle: 'default', titleBarStyle: 'default',
    showReconnectNotification: true, notificationDisplayTime: 1, showDisconnectNotification: true, allowInstall: false,
  },
  {
    id: THEME, type: 'ui-theme', name: 'Smart Market',
    colors: { surface: '#ffffff', primary: '#0d74ce', bgPage: '#f4f5f7', groupBg: '#ffffff', groupOutline: '#d9d9e0' },
    sizes: { density: 'default', pagePadding: '12px', groupGap: '12px', groupBorderRadius: '6px', widgetGap: '12px' },
  },
  {
    id: PAGE, type: 'ui-page', name: 'RFID + Load Cell', ui: BASE, path: '/rfid', icon: 'scale-balance',
    layout: 'grid', theme: THEME,
    breakpoints: [
      { name: 'Default', px: '0', cols: '3' }, { name: 'Tablet', px: '576', cols: '6' },
      { name: 'Small Desktop', px: '768', cols: '9' }, { name: 'Desktop', px: '1024', cols: '12' },
    ],
    order: 1, className: '', visible: 'true', disabled: 'false',
  },
  ...[
    [G.berat, 'Berat live', 6, 1],
    [G.status, 'Status sensor', 6, 2],
    [G.troli, 'Isi troli', 12, 3],
    [G.grafik, 'Grafik berat · 5 menit terakhir', 12, 4],
    [G.log, 'Log event (50 terakhir)', 12, 5],
  ].map(([gid, name, width, order]) => ({
    id: gid, type: 'ui-group', name, page: PAGE, width: String(width), height: '1', order,
    showTitle: true, className: '', visible: 'true', disabled: 'false', groupType: 'default',
  })),
];

// ---------- Node di dalam tab ----------
const text = (key, group, order, label, x, y, big = false) => ({
  id: id(key), type: 'ui-text', z: TAB, group, order, width: 0, height: 0, name: '', label,
  format: '{{msg.payload}}', layout: 'row-spread', style: big, font: 'Helvetica',
  fontSize: big ? 28 : 16, color: big ? '#111111' : '#717171', wrapText: false, className: '',
  value: 'payload', valueType: 'msg', x, y, wires: [],
});
const table = (key, group, label, maxrows, x, y) => ({
  id: id(key), type: 'ui-table', z: TAB, group, name: '', label, order: 2, width: 0, height: 0,
  maxrows, passthru: false, autocols: true, showSearch: false, deselect: true, selectionType: 'none',
  columns: [], mobileBreakpoint: 'sm', mobileBreakpointType: 'defaults', action: 'replace', className: '',
  x, y, wires: [[]],
});

const outputs = [
  text('t-berat', G.berat, 1, 'Berat', 760, 60, true),
  text('t-stabil', G.berat, 2, 'Stabil', 760, 100),
  text('t-noise', G.berat, 3, 'Noise p-p', 760, 140),
  text('t-raw', G.berat, 4, 'Raw HX711', 760, 180),
  {
    id: id('chart'), type: 'ui-chart', z: TAB, group: G.grafik, name: '', label: 'Berat (kg)', order: 1,
    chartType: 'line', category: 'topic', categoryType: 'msg', xAxisLabel: '', xAxisProperty: 'x',
    xAxisPropertyType: 'property', xAxisType: 'time', xAxisFormat: '', xAxisFormatType: 'auto',
    xmin: '', xmax: '', yAxisLabel: 'kg', yAxisProperty: 'y', yAxisPropertyType: 'property', ymin: '', ymax: '',
    bins: 10, action: 'append', stackSeries: false, pointShape: 'circle', pointRadius: 2, showLegend: false,
    removeOlder: 5, removeOlderUnit: '60', removeOlderPoints: '600',
    colors: ['#0d74ce', '#d62728', '#ff7f0e', '#2ca02c', '#a347e1', '#d62728', '#ff9896', '#9467bd', '#c5b0d5'],
    textColor: ['#666666'], textColorDefault: true, gridColor: ['#e5e5e5'], gridColorDefault: true,
    width: '12', height: '6', className: '', interpolation: 'linear', x: 760, y: 220, wires: [[]],
  },
  text('t-sumber', G.status, 2, 'Sumber data', 760, 260),
  text('t-device', G.status, 3, 'Perangkat', 760, 300),
  text('t-kal', G.status, 4, 'Kalibrasi', 760, 340),
  text('t-hx', G.status, 5, 'HX711', 760, 380),
  text('t-rfid', G.status, 6, 'RFID', 760, 420),
  table('tbl-log', G.log, '', 10, 760, 460),
  table('tbl-troli', G.troli, '', 0, 760, 500),
  text('t-total', G.troli, 1, 'Total', 760, 540),
];

const BROKER = id('mqtt-broker');
const nodes = [
  // Kredensial broker tidak ada di file ini; deploy.mjs mengisinya dari NR_MQTT_USER/NR_MQTT_PASS.
  {
    id: BROKER, type: 'mqtt-broker', name: 'Broker tim smartmarket', broker: '103-155-224-184.sslip.io', port: '8883',
    clientid: '', autoConnect: true, usetls: true, tls: '', protocolVersion: '4', keepalive: '60',
    cleansession: true, birthTopic: '', closeTopic: '', willTopic: '', sessionExpiry: '',
  },
  // Tiga langganan terpisah, bukan +/+: topik cmd dapat berisi WIFI ADD dengan password (hex).
  ...[['mqtt-in', 'event', 160], ['mqtt-in-log', 'log', 200], ['mqtt-in-status', 'status', 240]].map(([key, kind, y]) => ({
    id: id(key), type: 'mqtt in', z: TAB, name: `smartmarket/trolley/+/${kind}`, topic: `smartmarket/trolley/+/${kind}`,
    qos: '1', datatype: 'utf8', broker: BROKER, nl: false, rap: true, rh: 0, inputs: 0, x: 170, y,
    wires: [[id('mqtt-adapt')]],
  })),
  {
    id: id('mqtt-adapt'), type: 'function', z: TAB, name: 'MQTT ke item', func: MQTT_ADAPT, outputs: 1,
    timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [], x: 400, y: 160, wires: [[id('process')]],
  },
  { id: TAB, type: 'tab', label: 'Smart Market · RFID', disabled: false, info: INFO, env: [] },
  {
    id: id('comment'), type: 'comment', z: TAB, name: 'Data dari MQTT dan bridge.mjs --nodered (lihat info tab)',
    info: INFO, x: 230, y: 20, wires: [],
  },
  {
    id: id('http-in'), type: 'http in', z: TAB, name: 'POST /smart-market/sensor', url: '/smart-market/sensor',
    method: 'post', upload: false, skipBodyParsing: false, swaggerDoc: '', x: 170, y: 120,
    wires: [[id('ok'), id('process')]],
  },
  {
    id: id('ok'), type: 'change', z: TAB, name: 'balas ok',
    rules: [{ t: 'set', p: 'payload', pt: 'msg', to: 'ok', tot: 'str' }],
    action: '', property: '', from: '', to: '', reg: false, x: 380, y: 60, wires: [[id('http-out')]],
  },
  {
    id: id('http-out'), type: 'http response', z: TAB, name: '', statusCode: '200', headers: {},
    x: 540, y: 60, wires: [],
  },
  {
    id: id('process'), type: 'function', z: TAB, name: 'Olah data sensor', func: PROCESS,
    outputs: outputs.length, timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [],
    outputLabels: ['berat', 'stabil', 'noise', 'raw', 'grafik', 'sumber', 'perangkat', 'kalibrasi', 'hx711', 'rfid', 'log', 'troli', 'total'],
    x: 420, y: 300, wires: outputs.map((n) => [n.id]),
  },
  ...outputs,
  {
    id: id('tick'), type: 'inject', z: TAB, name: 'tiap 2 dtk', props: [{ p: 'payload' }],
    repeat: '2', crontab: '', once: true, onceDelay: '1', topic: '', payload: '', payloadType: 'date',
    x: 170, y: 600, wires: [[id('watchdog')]],
  },
  {
    id: id('watchdog'), type: 'function', z: TAB, name: 'Cek data masuk', func: WATCHDOG, outputs: 1,
    timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [], x: 400, y: 600, wires: [[id('t-koneksi')]],
  },
  text('t-koneksi', G.status, 1, 'Data masuk', 760, 600),
  {
    id: id('btn-reset'), type: 'ui-button', z: TAB, group: G.troli, name: '', label: 'Reset troli & log',
    order: 3, width: 0, height: 0, emulateClick: false, tooltip: 'Hanya mengosongkan tampilan Node-RED',
    color: '', bgcolor: '', className: '', icon: 'broom', iconPosition: 'left', payload: '', payloadType: 'str',
    topic: 'reset', topicType: 'str', buttonColor: '', textColor: '', iconColor: '', enableClick: true,
    enablePointerdown: false, pointerdownPayload: '', pointerdownPayloadType: 'str', enablePointerup: false,
    pointerupPayload: '', pointerupPayloadType: 'str', x: 170, y: 680, wires: [[id('reset')]],
  },
  {
    id: id('reset'), type: 'function', z: TAB, name: 'Reset tampilan', func: RESET, outputs: 4,
    timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [],
    outputLabels: ['log', 'troli', 'total', 'grafik'],
    x: 400, y: 680, wires: [[id('tbl-log')], [id('tbl-troli')], [id('t-total')], [id('chart')]],
  },
];

const flow = [...nodes, ...configs];
writeFileSync(process.argv[2] ?? new URL('./smart-market-sensor.json', import.meta.url), `${JSON.stringify(flow, null, 2)}\n`);
console.log(`${flow.length} node, tab ${TAB}`);
