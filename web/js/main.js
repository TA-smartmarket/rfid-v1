// Perakitan: sumber data -> parser -> store -> UI + 3D, dan panel sensor
// (grafik berat/raw/noise + sesi uji, sama dengan monitor.html).

import { LineSplitter, parseLine } from './protocol.js';
import { TrolleyStore, CHANGE_THRESHOLD_G } from './cart.js';
import { Catalog, parseCatalog, normalizeUid } from './catalog.js';
import { colorForUid, radiusForWeight } from './layout.js';
import { formatKg, formatSignedKg, formatAgo, formatRupiah, escapeHtml } from './format.js';
import { Dashboard } from './ui.js';
import { CalPanel } from './cal-panel.js';
import { createDiskLog } from './disk-log-ui.js';
import { createSensorPanel } from './monitor/sensor-panel.js';
import { icon } from './monitor/icons.js';
import { SerialSource, serialSupported } from './sources/serial.js';
import { DemoSource, DEMO_PRODUCTS } from './sources/demo.js';
import {
  wifiAddCommand, wifiDelCommand, mqttUserCommand, mqttHostCommand, redactCommand, createNetState, applyNetLine,
  netFeedback, netStatusRows, secretWarning,
} from './net-config.js';
import { WebSocketSource } from './sources/websocket.js';
import { checkServerSession, sameHostWsUrl } from './server-session.js';
import { eventsCsv, downloadText, stampForFile } from './export.js';

const KEY = {
  cart: 'smt.cart.v1',
  catalog: 'smt.catalog.local.v1',
  settings: 'smt.settings.v1',
};
const STALE_MS = 7000;   // TELEMETRY tiap 5 dtk, [SENSOR] tiap 1 dtk.

// localStorage bisa melempar (mode privat, diblokir); jangan sampai mematikan halaman.
const storage = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch { /* abaikan */ }
  },
};

const $ = (id) => document.getElementById(id);
const ui = new Dashboard();
const calPanel = new CalPanel($('calPanel'), { send: (cmd) => sendCommand(cmd) });
const splitter = new LineSplitter();
let store = TrolleyStore.fromJSON(storage.get(KEY.cart, null));
const netState = createNetState();   // Wi-Fi/MQTT ESP32 dari log [WIFI]/[MQTT].
const catalog = new Catalog(parseCatalog(storage.get(KEY.catalog, {})));
let source = null;
let scene = null;
let highlightUid = null;
let hoverUid = null;
let dirty = true;
const settings = {
  avoidReset: true, sound: false, compact: false, wsUrl: 'ws://localhost:8787/ws',
  ...storage.get(KEY.settings, {}),
};

// Ikon Lucide lokal (Monolith hanya punya tema gelap, jadi tidak ada tombol tema).
for (const el of document.querySelectorAll('[data-icon]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));

// ---------- Grafik sensor + sesi uji ----------
const LOG_LEVEL = { danger: 'error', warn: 'warn', info: 'info' };
const panel = createSensorPanel({
  font: getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace',
  onLog: (glyph, level, text, t) => ui.log({ level: LOG_LEVEL[level] ?? 'info', code: 'SESI', message: text }, t),
  // Penanda grafik memakai nama produk bila UID terdaftar.
  labelUid: (uid) => {
    const info = catalog.lookup(uid);
    return info.known ? info.name : uid;
  },
  // Jurnal sesi ke logs/sesi/ lewat serve.mjs.
  onSessionStop: (info) => diskLog.saveSession(info),
});

// ---------- Log disk dan laporan bug (logs/ lewat serve.mjs) ----------
const diskLog = createDiskLog({
  chip: $('logChip'),
  notify: (level, message) => {
    ui.toast({ level, message });
    ui.log({ level, code: 'LOG', message });
  },
  getSource: () => source?.name ?? null,
  lookupName: (uid) => catalog.lookup(uid).name,
  getState: () => {
    const t = store.active;
    return {
      url: location.href,
      source: source?.name ?? null,
      connection: connectedText,
      sensor: { ...panel.state },
      trolley: t ? {
        deviceId: t.deviceId ?? null, itemCount: t.items.size, itemsWeightG: t.itemsWeightG,
        items: [...t.items.values()].map((i) => ({ uid: i.uid, weightG: i.weightG })),
        pending: t.pending ?? null,
      } : null,
      calWizard: calPanel.state,
      settings: { avoidReset: settings.avoidReset, sound: settings.sound },
    };
  },
});
$('btnBug').addEventListener('click', () => diskLog.openBugDialog());
setInterval(() => panel.tick(Date.now()), 500);

// ---------- Bunyi ----------
let audio = null;
function beep(kind) {
  if (!settings.sound) return;
  try {
    audio ??= new AudioContext();
    const tones = { add: [[880, 0.12]], remove: [[520, 0.12]], alert: [[300, 0.15], [300, 0.15]] }[kind];
    let at = audio.currentTime;
    for (const [hz, dur] of tones) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.15, at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(gain).connect(audio.destination);
      osc.start(at);
      osc.stop(at + dur);
      at += dur + 0.08;
    }
  } catch { /* audio tidak tersedia */ }
}

// ---------- Pipa data ----------
let replaying = false;   // Riwayat dari bridge sedang diputar ulang.
let replayCount = 0;
let lastBridgeId = null; // ID sesi bridge yang terakhir tersambung.
let replayRecords = true; // Catat payload replay ke CSV?

function handleNotes(notes) {
  if (replaying) {
    replayCount += notes.length;
    if (notes.length) dirty = true;
    return;
  }
  for (const n of notes) {
    ui.log(n);
    const toastCodes = ['ITEM_ADDED', 'ITEM_REMOVED', 'WEIGHT_CHANGED_UNPAIRED', 'REBOOT',
      'HX711_TIMEOUT', 'HX711_SATURATION', 'REMOVED_MISMATCH', 'REMOVED_UNKNOWN', 'DUPLICATE_UID',
      'TAG_TIMEOUT', 'RFID_BUSY', 'RFID_SCAN_UNVERIFIED', 'RFID_INVALID', 'RFID_OFFLINE',
      'REMOVAL_SCAN_NEEDED'];
    if (toastCodes.includes(n.code)) ui.toast(withProductName(n));
    if (n.code === 'ITEM_ADDED') beep('add');
    else if (n.code === 'ITEM_REMOVED') beep('remove');
    else if (n.level === 'error' || n.code === 'REMOVAL_SCAN_NEEDED') beep('alert');
  }
  if (notes.length) {
    dirty = true;
    saveCart();
  }
}

// Ganti UID dengan nama produk di pesan toast agar mudah dibaca.
function withProductName(note) {
  if (note.candidates) {
    let message = note.message;
    for (const uid of note.candidates) message = message.replace(uid, productLabel(uid));
    return { ...note, message };
  }
  if (!note.uid) return note;
  const info = catalog.lookup(note.uid);
  if (!info.known) return note;
  return { ...note, message: note.message.replace(note.uid, `${info.name} (${note.uid})`) };
}

// "Nama (UID)" bila terdaftar di katalog lokal, selain itu UID saja.
function productLabel(uid) {
  const info = catalog.lookup(uid);
  return info.known ? `${info.name} (${uid})` : uid;
}

function onData(text) {
  for (const line of splitter.push(text)) {
    diskLog.client.record('<', line);
    handleLine(line);
  }
}

function handleLine(line) {
  const now = Date.now();
  if (line.startsWith('[BRIDGE] REPLAY_')) {
    const start = /^\[BRIDGE\] REPLAY_START(?: id=(\w+) n=(\d+))?/.exec(line.trim());
    if (start) {
      replaying = true;
      replayCount = 0;
      panel.beginReplay();
      const id = start[1] ?? null;
      const count = start[2] === undefined ? Infinity : Number(start[2]);
      // - Reconnect ke bridge yang sama: riwayatnya lengkap -> susun ulang dari nol.
      // - Bridge dijalankan ulang (id baru): riwayatnya hanya event sesudah restart,
      //   yang belum pernah dilihat halaman ini -> terapkan di atas keranjang yang ada.
      // - Koneksi pertama: susun dari riwayat, kecuali riwayat kosong (pertahankan
      //   keranjang yang dipulihkan dari localStorage).
      const sameBridge = id !== null && id === lastBridgeId;
      const firstContact = lastBridgeId === null;
      if (sameBridge || (firstContact && count > 0)) store = new TrolleyStore();
      // Payload dari bridge yang sama sudah tercatat untuk CSV sebelum putus.
      replayRecords = !sameBridge;
      lastBridgeId = id;
    } else {
      replaying = false;
      panel.endReplay();
      ui.log({ level: 'info', code: 'REPLAY', message: `Riwayat bridge dimuat (${replayCount} catatan).` });
      saveCart();
    }
    dirty = true;
    return;
  }
  const r = parseLine(line);
  if (r.kind === 'empty') return;
  // Event barang sudah dicatat keranjang di bawah, jadi penanda dari panel tidak di-log lagi.
  panel.line(r, now);
  ui.consoleLine(line, r, now);
  calPanel.line(r, now);
  if (r.kind === 'log') showNetFeedback(netFeedback(line));
  if (r.kind === 'log' && applyNetLine(netState, line)) {
    renderNet();
    dirty = true;
  }

  if (r.kind === 'payload') {
    const p = r.payload;
    if (!replaying || replayRecords) {
      payloadRecords.push({ at: now, payload: p });
      if (payloadRecords.length > MAX_RECORDS) payloadRecords.splice(0, payloadRecords.length - MAX_RECORDS);
    }
    handleNotes(store.applyPayload(p, now));
    if (p.event === 'ITEM_ADDED') requestAnimationFrame(() => ui.flashItem(p.uid));
    dirty = true;
  } else if (r.kind === 'sensor') {
    store.applySensor(r.sensor, now);
    dirty = true;
  } else if (r.kind === 'boot') {
    handleNotes(store.markBoot());
  } else if (r.kind === 'invalid') {
    ui.log({ level: 'warn', code: 'INVALID', message: `Baris JSON diabaikan: ${r.error}.` }, now);
  }
}
const MAX_RECORDS = 20000;
const payloadRecords = [];   // Semua payload sesi ini, untuk ekspor CSV.

// ---------- Ekspor CSV ----------
$('btnExportCsv').addEventListener('click', () => {
  if (payloadRecords.length === 0) {
    ui.toast({ level: 'info', message: 'Belum ada payload untuk diekspor.' });
    return;
  }
  downloadText(`troli-events-${stampForFile()}.csv`,
    eventsCsv(payloadRecords, (uid) => catalog.lookup(uid).name), 'text/csv;charset=utf-8');
});

// ---------- Checkout / struk ----------
function openReceipt() {
  const t = store.active;
  if (!t || t.items.size === 0) {
    ui.toast({ level: 'info', message: 'Troli kosong, tidak ada yang di-checkout.' });
    return;
  }
  const items = t.itemList.map(itemViewModel);
  const total = items.reduce((a, i) => a + (i.price ?? 0), 0);
  const unpriced = items.filter((i) => i.price === null).length;
  const warnings = [];
  if (unpriced) warnings.push(`${unpriced} barang belum punya harga di katalog.`);
  if (t.hasDiscrepancy) warnings.push(`Berat terukur selisih ${formatSignedKg(t.discrepancyG)} dari barang terdaftar; periksa troli.`);
  if (t.counters.unpaired) warnings.push(`${t.counters.unpaired} perubahan berat tanpa scan selama sesi ini.`);
  const now = new Date();
  $('receipt').innerHTML =
    '<h2 id="receiptTitle">Smart Market</h2>' +
    `<div class="meta">${escapeHtml(t.deviceId)}<br>${now.toLocaleString('id-ID')}</div>` +
    '<table><thead><tr><th>Barang</th><th class="num">Berat</th><th class="num">Harga</th></tr></thead><tbody>' +
    items.map((i) => `<tr><td>${escapeHtml(i.name)}<br><small>${escapeHtml(i.uid)}</small></td>` +
      `<td class="num">${formatKg(i.weightG)}</td><td class="num">${i.price === null ? '—' : formatRupiah(i.price)}</td></tr>`).join('') +
    `</tbody><tfoot><tr><td>${items.length} barang</td><td class="num">${formatKg(t.itemsWeightG)}</td>` +
    `<td class="num">${formatRupiah(total)}</td></tr></tfoot></table>` +
    warnings.map((w) => `<p class="note">! ${escapeHtml(w)}</p>`).join('') +
    '<p class="note" style="color:var(--text-muted)">Prototipe: data dari ESP32 sensor (simulasi TX), bukan transaksi sah.</p>';
  $('receiptDialog').showModal();
}
$('btnCheckout').addEventListener('click', openReceipt);
$('receiptClose').addEventListener('click', () => $('receiptDialog').close());
$('receiptPrint').addEventListener('click', () => {
  document.body.classList.add('printing');
  window.print();
  document.body.classList.remove('printing');
});

// ---------- View model ----------
function itemViewModel(item) {
  const info = catalog.lookup(item.uid);
  const color = colorForUid(item.uid).hex;
  const v = catalog.verify(item.uid, item.weightG);
  const flag = !info.known
    ? '<div class="flag warn">Belum terdaftar di katalog</div>'
    : v.result === 'mismatch'
      ? `<div class="flag warn">! Beda ${formatSignedKg(v.diff)} dari nominal</div>`
      : v.result === 'ok' ? '<div class="flag ok">✓ Berat sesuai</div>' : '';
  return {
    uid: item.uid, name: info.name, known: info.known, price: info.price, weightG: item.weightG,
    color, radius: radiusForWeight(item.weightG), verify: v.result, verifyDiff: v.diff ?? 0,
    alert: v.result === 'mismatch',
    labelHtml:
      `<div class="name"><i style="background:${color}"></i><span>${escapeHtml(info.name)}</span></div>` +
      `<div class="meta"><span class="w">${formatKg(item.weightG)}</span><span class="uid">${escapeHtml(item.uid)}</span></div>` +
      flag,
  };
}

function trolleyViewModel(t, now) {
  if (!t) {
    return {
      deviceId: null, weightText: '—', fresh: false, subText: 'menunggu data dari esp32',
      chips: [], count: 0, totalPrice: 0, itemsWeightG: 0, discrepancyG: null, pending: null,
      trolleys: [], unknownPriceCount: 0,
    };
  }
  const s = t.status;
  const age = s.lastSeenAt ? now - s.lastSeenAt : Infinity;
  const fresh = age < STALE_MS;
  const items = t.itemList.map(itemViewModel);
  const priced = items.filter((i) => i.price !== null);
  const chip = (text, level, title) => ({ text, level, title });
  const chips = [
    chip(s.stable ? 'stabil' : 'bergerak', s.stable ? 'ok' : 'warn'),
    chip(s.calibrated === false ? 'belum kalibrasi' : 'kalibrasi', s.calibrated === false ? 'bad' : s.calibrated ? 'ok' : '',
      'Faktor kalibrasi tersimpan di NVS'),
    chip(s.tared === false ? 'perlu tare' : 'tare', s.tared === false ? 'bad' : s.tared ? 'ok' : '',
      'TARE wajib setiap boot saat platform kosong'),
    chip(s.hxOnline === false ? 'hx711 offline' : 'hx711', s.hxOnline === false ? 'bad' : s.hxOnline ? 'ok' : ''),
  ];
  if (s.noiseG !== null) chips.push(chip(`noise ${s.noiseG.toFixed(0)} g`, s.noiseG > 5 ? 'warn' : 'ok', 'Puncak-ke-puncak jendela 10 sampel'));
  if (t.counters.unpaired) chips.push(chip(`${t.counters.unpaired}× tanpa scan`, 'bad'));
  if (s.simulated) chips.push(chip(s.transport === 'serial_placeholder' ? 'tx simulasi' : 'simulasi', '', 'Payload simulated:true'));
  else if (s.transport === 'mqtt') {
    const w = netState.wifi;
    chips.push(chip(w.connected ? `wifi ${w.rssi} dBm` : 'wifi putus', w.connected ? 'ok' : 'warn', w.ssid ? `Wi-Fi ${w.ssid} · IP ${w.ip}` : 'Wi-Fi ESP32'));
    const mq = netState.mqtt;
    const mqText = { up: 'mqtt ✓', connecting: 'mqtt menyambung', down: 'mqtt putus', refused: 'mqtt ditolak broker', unset: 'mqtt belum diisi' }[mq.state] ?? 'mqtt';
    chips.push(chip(mq.queue ? `${mqText} · antrean ${mq.queue}` : mqText, mq.state === 'up' ? 'ok' : mq.state === 'refused' ? 'bad' : mq.state === 'unknown' ? '' : 'warn', 'Broker MQTT tim'));
  }

  let subText;
  if (!s.lastSeenAt) subText = 'menunggu data';
  else if (!fresh) subText = `tidak ada data ${formatAgo(age)}`;
  else if (s.weightG === null) subText = s.tared === false ? 'kosongkan platform lalu kirim TARE' : 'berat belum valid';
  else subText = `${s.stable ? 'stabil' : 'bergerak'} · diperbarui ${formatAgo(age)}`;

  let pending = null;
  if (t.pending?.mode === 'scan-out') {
    // Berat turun dan cocok dengan beberapa barang: firmware menunggu scan barang yang diangkat.
    const candidates = t.pending.candidates;
    pending = {
      uid: null, mode: 'scan-out', name: candidates.map(productLabel).join(' / ') || 'barang di troli',
      remainingMs: t.pendingRemaining(now), color: colorForUid(candidates[0] ?? '00').hex,
    };
  } else if (t.pending) {
    pending = {
      uid: t.pending.uid, mode: t.pending.mode, name: catalog.lookup(t.pending.uid).name,
      remainingMs: t.pendingRemaining(now), color: colorForUid(t.pending.uid).hex,
    };
  }

  return {
    deviceId: t.deviceId,
    weightText: formatKg(s.weightG),
    fresh, subText, chips, pending,
    count: items.length,
    totalPrice: priced.reduce((a, i) => a + i.price, 0),
    unknownPriceCount: items.length - priced.length,
    itemsWeightG: t.itemsWeightG,
    // Selama firmware meminta scan barang keluar, selisih itu wajar dan sementara.
    discrepancyG: t.hasDiscrepancy && t.pending?.mode !== 'scan-out' ? t.discrepancyG : null,
    trolleys: [...store.trolleys.keys()],
    items,
  };
}

// ---------- Render ----------
let lastRender = 0;
function render() {
  const now = Date.now();
  const t = store.active;
  const vm = trolleyViewModel(t, now);
  ui.renderTrolley(vm);
  ui.renderItems(vm.items ?? [], { highlightUid: highlightUid ?? hoverUid });
  $('eventCount').textContent = `${payloadRecords.length} payload tercatat`;
  if (scene) {
    const sceneItems = [...(vm.items ?? [])];
    // Beban tanpa tag ditampilkan sebagai bola abu transparan.
    if (vm.discrepancyG !== null && vm.discrepancyG >= CHANGE_THRESHOLD_G) {
      const g = Math.round(vm.discrepancyG / 10) * 10;
      sceneItems.push({
        uid: '__loose__', variant: 'loose', color: '#94a3b8', radius: radiusForWeight(g), alert: false,
        labelHtml: `<div class="name"><i style="background:#94a3b8"></i><span>Beban tanpa tag</span></div>` +
          `<div class="meta"><span class="w">${formatSignedKg(vm.discrepancyG)}</span><span class="uid">?</span></div>`,
      });
    }
    scene.update({
      items: sceneItems,
      pending: vm.pending,
      trolley: {
        html: `<span>${escapeHtml(vm.deviceId ?? 'troli offline')}</span>` +
          (vm.deviceId ? `<span class="w">${vm.weightText}</span>` : ''),
      },
    });
    scene.setHighlight(highlightUid ?? hoverUid);
  }
  const stale = source && t?.status.lastSeenAt && now - t.status.lastSeenAt > STALE_MS;
  if (stale && ui.el.conn.dataset.state === 'connected') ui.setConnection('stale', 'online · tidak ada data masuk');
  if (!stale && ui.el.conn.dataset.state === 'stale') ui.setConnection('connected', connectedText);
  dirty = false;
  lastRender = now;
}

function loop() {
  handleNotes(store.tick(Date.now()));
  // Hitung mundur & "x dtk lalu" butuh render berkala walau tanpa data.
  if (dirty || Date.now() - lastRender > 250) render();
  requestAnimationFrame(loop);
}

// ---------- Simpan ----------
let saveTimer = null;
function saveCart() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => storage.set(KEY.cart, store.toJSON()), 300);
}
function saveSettings() {
  storage.set(KEY.settings, settings);
}

// ---------- Sumber data ----------
let connectedText = '';
// Dashboard daring (bridge.mjs --server): akun dan KELUAR tampil, akun broker hanya lewat kabel USB.
let serverMode = false;
function enterServerMode(user) {
  serverMode = true;
  $('accountUser').textContent = user;
  $('accountBox').hidden = false;
  $('brokerConfig').hidden = true;
  // Alamat tersimpan (bawaan ws://localhost) menunjuk ke perangkat pembuka, misalnya ponsel, bukan ke server.
  settings.wsUrl = sameHostWsUrl();
  $('optWsUrl').value = settings.wsUrl;
}

function onStatus(state, detail) {
  // WebSocket putus di mode server: mungkin sesi habis; /api/sesi 401 mengarahkan ke /login.
  if (serverMode && state === 'connecting' && String(detail ?? '').startsWith('Terputus')) checkServerSession();
  panel.connection(state, Date.now());   // penanda putus/sambung untuk grafik dan sesi
  const label = { serial: 'serial', demo: 'demo', websocket: 'websocket' }[source?.name] ?? 'sumber';
  const text = state === 'connected' ? `${label} · online · ${detail}`
    : state === 'connecting' ? `${label} · menyambung${detail ? ` · ${detail}` : ''}`
      : state === 'error' ? `${label} · error · ${detail}`
        : `offline${detail ? ` · ${detail}` : ''}`;
  if (state === 'connected') connectedText = text;
  if (state === 'connected') diskLog.client.begin(source?.name, location.href);
  else if (state === 'disconnected' || state === 'error') diskLog.client.end();
  ui.setConnection(state, text);
  const active = state === 'connected' || state === 'connecting';
  $('btnStop').classList.toggle('hidden', !active);
  $('demoTools').classList.toggle('hidden', !(active && source?.name === 'demo'));
  if (state === 'disconnected' || state === 'error') {
    for (const l of splitter.flush()) {
      diskLog.client.record('<', l);
      handleLine(l);
    }
    if (state === 'disconnected' && source && source.name !== 'websocket') source = null;
  }
  ui.log({ level: state === 'error' ? 'error' : 'info', code: 'CONN', message: text });
}

async function stopSource() {
  if (!source) return;
  const s = source;
  source = null;
  await s.stop().catch(() => {});
}

function showNotice(title, text) {
  $('noticeTitle').textContent = title;
  $('noticeText').textContent = text;
  $('noticeDialog').showModal();
}

async function startSource(kind) {
  await stopSource();
  Object.assign(netState, createNetState());   // Status jaringan sumber lama (misalnya demo) tidak berlaku.
  renderNet();
  try {
    if (kind === 'serial') {
      source = new SerialSource({ onData, onStatus, avoidReset: settings.avoidReset });
      await source.start();
    } else if (kind === 'demo') {
      source = new DemoSource({
        onData, onStatus, products: DEMO_PRODUCTS, auto: $('demoAuto').checked, driftGPerMin: Number($('demoDrift').value) || 0,
      });
      source.start();
    } else if (kind === 'websocket') {
      source = new WebSocketSource({ url: settings.wsUrl, onData, onStatus });
      source.start();
    }
  } catch (err) {
    source = null;
    if (err?.name === 'NotFoundError') {
      ui.setConnection('disconnected', 'Pemilihan port dibatalkan');
      return;
    }
    ui.setConnection('error', err.message);
    showNotice('TIDAK BISA MENYAMBUNG', err.message);
  }
}

$('btnSerial').addEventListener('click', () => {
  if (!serialSupported()) {
    showNotice('WEB SERIAL TIDAK TERSEDIA',
      'Gunakan Google Chrome atau Microsoft Edge versi desktop, dan buka halaman lewat http://localhost (bukan file://). ' +
      'Sebagai alternatif, coba Mode Demo atau WebSocket.');
    return;
  }
  startSource('serial');
});
$('btnDemo').addEventListener('click', () => startSource('demo'));
$('btnWs').addEventListener('click', () => {
  if (serverMode) {
    startSource('websocket');
    return;
  }
  const url = prompt('URL WebSocket ESP utama / bridge:', settings.wsUrl);
  if (!url) return;
  settings.wsUrl = url.trim();
  $('optWsUrl').value = settings.wsUrl;
  saveSettings();
  startSource('websocket');
});
$('btnStop').addEventListener('click', stopSource);

// Kontrol demo.
for (const b of document.querySelectorAll('[data-demo]')) {
  b.addEventListener('click', () => {
    const fw = source?.name === 'demo' ? source.firmware : null;
    if (!fw) return;
    const action = b.dataset.demo;
    if (action === 'add') fw.scenarioAdd();
    else if (action === 'remove') {
      if (fw.scenarioRemove() === null) ui.toast({ level: 'info', message: 'Troli demo masih kosong.' });
    } else if (action === 'unpaired') fw.scenarioUnpaired();
    else if (action === 'timeout') fw.scenarioTimeout();
    else if (action === 'reboot') fw.command('DEMO_REBOOT');
  });
}
$('demoAuto').addEventListener('change', (e) => source?.setAuto?.(e.target.checked));
$('demoDrift').addEventListener('change', (e) => source?.setDrift?.(Number(e.target.value) || 0));

// ---------- Perintah ----------
async function sendCommand(cmd) {
  const text = cmd.trim().toUpperCase().startsWith('CAL ') ? `CAL ${cmd.trim().slice(4).trim()}` : cmd.trim().toUpperCase();
  if (!text) return;
  if (!source) {
    ui.toast({ level: 'warn', message: 'Belum terhubung ke ESP32.' });
    return;
  }
  if (['T', 'TARE', 'RX T', 'RX TARE'].includes(text)) {
    const t = store.active;
    if (t?.items.size && !confirm(`Masih ada ${t.items.size} barang tercatat di troli. TARE hanya boleh saat platform kosong. Lanjutkan?`)) return;
  }
  // Perintah WIFI ADD / MQTT USER tidak pernah ditulis utuh (password).
  const safe = redactCommand(text);
  ui.consoleLine(safe, null, Date.now(), { echo: true });
  diskLog.client.record('>', safe);
  try {
    await source.send(text);
  } catch (err) {
    ui.toast({ level: 'error', message: err.message });
  }
}
$('cmdForm').addEventListener('submit', (e) => {
  e.preventDefault();
  sendCommand($('cmdInput').value);
  $('cmdInput').value = '';
});
for (const b of document.querySelectorAll('[data-cmd]')) b.addEventListener('click', () => sendCommand(b.dataset.cmd));

// ---------- Konsol ----------
$('consoleHideSensor').addEventListener('change', (e) => ui.setConsoleFilter('sensor', e.target.checked));
$('consoleHideTelemetry').addEventListener('change', (e) => ui.setConsoleFilter('telemetry', e.target.checked));
$('consoleClear').addEventListener('click', () => ui.clearConsole());

// ---------- Tab (pola ARIA tabs dengan panah) ----------
const tabs = [...document.querySelectorAll('[role="tab"]')];
function selectTab(tab) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  }
  ui.setLogVisible(tab.id === 'tabLog');
  if (tab.id === 'tabConsole') ui.rebuildConsole();
}
for (const t of tabs) {
  t.addEventListener('click', () => selectTab(t));
  t.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(t);
    const next = e.key === 'ArrowRight' ? tabs[(i + 1) % tabs.length]
      : e.key === 'ArrowLeft' ? tabs[(i - 1 + tabs.length) % tabs.length] : null;
    if (next) {
      next.focus();
      selectTab(next);
    }
  });
}

// ---------- Daftar barang ----------
$('items').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-action]');
  if (btn) {
    const uid = btn.dataset.uid;
    if (btn.dataset.action === 'product') openProductDialog(uid);
    else if (btn.dataset.action === 'remove' && confirm(`Hapus ${catalog.lookup(uid).name} (${uid}) dari keranjang web? Firmware tidak diubah.`)) {
      handleNotes(store.active.removeManually(uid));
    }
    return;
  }
  const li = e.target.closest('li[data-uid]');
  if (li) {
    highlightUid = highlightUid === li.dataset.uid ? null : li.dataset.uid;
    dirty = true;
  }
});
$('items').addEventListener('pointerover', (e) => {
  const li = e.target.closest('li[data-uid]');
  hoverUid = li?.dataset.uid ?? null;
  dirty = true;
});
$('items').addEventListener('pointerleave', () => {
  hoverUid = null;
  dirty = true;
});
$('btnClear').addEventListener('click', () => {
  const t = store.active;
  if (!t || t.items.size === 0) return;
  if (!confirm('Kosongkan daftar barang di web? Ini tidak mengubah ESP32 atau beban di platform.')) return;
  t.clear();
  ui.log({ level: 'info', code: 'CLEAR', message: `Keranjang web ${t.deviceId} dikosongkan.` });
  saveCart();
  dirty = true;
});
$('trolleySelect').addEventListener('change', (e) => {
  store.activeId = e.target.value;
  saveCart();
  dirty = true;
});

// ---------- Katalog / dialog produk ----------
function openProductDialog(uid = '') {
  const form = $('productForm');
  const key = normalizeUid(uid);
  const entry = key ? catalog.get(key) : null;
  form.uid.value = key;
  form.uid.readOnly = Boolean(key);
  form.name.value = entry?.name ?? '';
  form.price.value = entry?.price ?? '';
  const measured = store.active?.items.get(key)?.weightG;
  form.weight_g.value = entry?.weight_g ?? (measured ? Math.round(measured) : '');
  $('productHint').textContent = measured
    ? `Berat terukur saat masuk: ${formatKg(measured)}.`
    : 'UID dapat disalin dari log [RFID TERBACA] di tab Konsol.';
  $('productDelete').classList.toggle('hidden', !catalog.local.has(key));
  $('productDialog').showModal();
  (key ? form.name : form.uid).focus();
}
$('productDialog').addEventListener('close', () => {
  const dlg = $('productDialog');
  const form = $('productForm');
  const uid = normalizeUid(form.uid.value);
  if (dlg.returnValue === 'save' && uid) {
    const ok = catalog.setLocal(uid, {
      name: form.name.value,
      price: form.price.value === '' ? undefined : Number(form.price.value),
      weight_g: form.weight_g.value === '' ? undefined : Number(form.weight_g.value),
    });
    if (ok) {
      storage.set(KEY.catalog, catalog.localToJSON());
      ui.log({ level: 'success', code: 'CATALOG', message: `Produk ${form.name.value.trim()} (${uid}) disimpan di browser ini.` });
    }
  } else if (dlg.returnValue === 'delete' && uid) {
    catalog.deleteLocal(uid);
    storage.set(KEY.catalog, catalog.localToJSON());
  }
  dlg.returnValue = '';
  ui.itemsSignature = '';
  ui.renderCatalog(catalog);
  dirty = true;
});
$('btnAddProduct').addEventListener('click', () => openProductDialog(''));
$('catalogBody').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-uid]');
  if (tr) openProductDialog(tr.dataset.uid);
});
$('catalogBody').addEventListener('keydown', (e) => {
  const tr = e.target.closest('tr[data-uid]');
  if (tr && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    openProductDialog(tr.dataset.uid);
  }
});
$('btnExport').addEventListener('click', () => {
  const blob = new Blob([`${JSON.stringify(catalog.exportJSON(), null, 2)}\n`], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'katalog-lokal.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('importFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const parsed = parseCatalog(JSON.parse(await file.text()));
    for (const [uid, entry] of parsed) catalog.local.set(uid, entry);
    storage.set(KEY.catalog, catalog.localToJSON());
    ui.renderCatalog(catalog);
    ui.itemsSignature = '';
    dirty = true;
    ui.toast({ level: 'success', message: `${parsed.size} produk diimpor.` });
  } catch (err) {
    showNotice('IMPOR GAGAL', `File bukan JSON katalog yang sah (${err.message}).`);
  }
});

// ---------- Wi-Fi dan broker ESP32 (perintah WIFI/MQTT/NET, argumen hex) ----------
function renderNet() {
  $('netStatus').innerHTML = netStatusRows(netState).map((r) =>
    `<div><dt>${r.label}</dt><dd>${escapeHtml(r.value)}</dd><dd class="net-result" data-tone="${r.tone}">${r.text}</dd></div>`).join('');
  $('netList').innerHTML = netState.networks.map((s) =>
    `<li><span>${escapeHtml(s)}</span><button class="btn sm" type="button" data-ssid="${escapeHtml(s)}">Hapus</button></li>`).join('') ||
    '<li class="hint">daftar jaringan belum dibaca · klik cek koneksi</li>';
}
function sendNetCommand(result) {
  if (result.error) {
    ui.toast({ level: 'warn', message: result.error });
    return false;
  }
  sendCommand(result.command);
  return true;
}
// Hasil simpan tampil di bawah tombol. Password tetap di kolom sampai ESP32 benar-benar tersambung,
// supaya yang ditolak bisa dilihat (LIHAT) dan diperbaiki tanpa mengetik ulang dari nol.
const NET_FORMS = {
  wifi: { result: 'wifiResult', pass: 'netPass', saving: false },
  mqtt: { result: 'mqttResult', pass: 'mqttPass', saving: false },
};
function showNetFeedback(f) {
  if (!f) return;
  const form = NET_FORMS[f.target];
  $(form.result).textContent = f.text;
  $(form.result).dataset.tone = f.tone;
  if (f.tone === 'ok' && form.saving) {
    form.saving = false;
    $(form.pass).value = '';
    setReveal(form.pass, false);
  }
}
function setReveal(id, shown) {
  const button = document.querySelector(`[data-reveal="${id}"]`);
  $(id).type = shown ? 'text' : 'password';
  button.textContent = shown ? 'SEMBUNYI' : 'LIHAT';
  button.setAttribute('aria-pressed', String(shown));
}
for (const button of document.querySelectorAll('[data-reveal]')) {
  button.addEventListener('click', () => setReveal(button.dataset.reveal, $(button.dataset.reveal).type === 'password'));
}
function saveNetForm(target, result) {
  const fail = (text) => showNetFeedback({ target, tone: 'bad', text });
  if (result.error) return fail(result.error);
  if (!source) return fail('DASHBOARD BELUM TERSAMBUNG KE ESP32 · KLIK SERIAL DULU');
  const warning = secretWarning($(NET_FORMS[target].pass).value);
  if (warning && !confirm(`${warning} Mungkin terbawa saat menyalin. Tetap simpan?`)) return undefined;
  NET_FORMS[target].saving = true;
  showNetFeedback({ target, tone: 'wait', text: 'MENGIRIM KE ESP32…' });
  return sendCommand(result.command);
}
$('btnWifiSave').addEventListener('click', () => {
  const ssid = $('netSsid').value;
  // Password kosong menimpa password lama dengan "jaringan terbuka".
  if (ssid && !$('netPass').value && !confirm(`Password Wi-Fi kosong. Simpan "${ssid}" sebagai jaringan tanpa password?`)) return;
  saveNetForm('wifi', wifiAddCommand(ssid, $('netPass').value));
});
for (const [input, button] of [['netPass', 'btnWifiSave'], ['mqttPass', 'btnMqttSave']]) {
  $(input).addEventListener('keydown', (e) => { if (e.key === 'Enter') $(button).click(); });
}
$('btnNetStatus').addEventListener('click', async () => {
  await sendCommand('NET');
  await sendCommand('WIFI LIST');
});
$('netList').addEventListener('click', (e) => {
  const ssid = e.target.closest('button[data-ssid]')?.dataset.ssid;
  if (ssid !== undefined && confirm(`Hapus jaringan "${ssid}" dari ESP32?`)) sendNetCommand(wifiDelCommand(ssid));
});
$('btnMqttSave').addEventListener('click', () => saveNetForm('mqtt', mqttUserCommand($('mqttUser').value.trim(), $('mqttPass').value)));
$('btnMqttHost').addEventListener('click', () => sendNetCommand(mqttHostCommand($('mqttHost').value.trim(), $('mqttPort').value)));
renderNet();

// ---------- Pengaturan ----------
$('optAvoidReset').checked = settings.avoidReset;
$('optSound').checked = settings.sound;
$('optCompact').checked = settings.compact;
$('optWsUrl').value = settings.wsUrl;
$('optAvoidReset').addEventListener('change', (e) => { settings.avoidReset = e.target.checked; saveSettings(); });
$('optSound').addEventListener('change', (e) => {
  settings.sound = e.target.checked;
  saveSettings();
  if (settings.sound) beep('add');
});
$('optCompact').addEventListener('change', (e) => {
  settings.compact = e.target.checked;
  if (scene) scene.compactLabels = settings.compact;
  saveSettings();
});
$('optWsUrl').addEventListener('change', (e) => { settings.wsUrl = e.target.value.trim(); saveSettings(); });

// ---------- 3D ----------
async function initScene() {
  try {
    const { TrolleyScene, webglAvailable } = await import('./scene.js');
    if (!webglAvailable()) throw new Error('WebGL tidak tersedia');
    scene = new TrolleyScene({
      container: $('stage'),
      overlay: $('overlay'),
      onHover: (uid) => {
        hoverUid = uid && uid !== '__loose__' ? uid : null;
        dirty = true;
      },
      onSelect: (uid) => {
        if (uid === '__loose__') return;
        highlightUid = highlightUid === uid ? null : uid;
        ui.scrollToItem(uid);
        dirty = true;
      },
    });
    scene.compactLabels = settings.compact;
  } catch (err) {
    $('stageEmpty').innerHTML = `<h2>TAMPILAN 3D TIDAK TERSEDIA</h2><p>${escapeHtml(err.message.toLowerCase())} · daftar barang di samping tetap berfungsi</p>`;
    $('stageEmpty').classList.remove('hidden');
    console.error(err);
  }
}

$('toolReset').addEventListener('click', () => scene?.resetView());
$('toolRotate').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  scene?.setAutoRotate(on);
});
$('toolLabels').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  if (scene) scene.showLabels = on;
});
$('toolFull').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else $('stage').requestFullscreen?.();
});

// ---------- Mulai ----------
ui.log({ level: 'info', code: 'START', message: 'dashboard siap · pilih Serial, Demo, atau WebSocket' });
if (store.trolleys.size) {
  const n = [...store.trolleys.values()].reduce((a, t) => a + t.items.size, 0);
  if (n) ui.log({ level: 'info', code: 'RESTORE', message: `${n} barang dipulihkan dari sesi sebelumnya.` });
}
ui.renderCatalog(catalog);
await initScene();
requestAnimationFrame(loop);

// Parameter URL: ?demo=1 langsung menjalankan simulator (untuk presentasi/uji).
const params = new URLSearchParams(location.search);
if (params.has('kiosk')) {
  // Layar TV: tanpa kontrol, label penuh, putar otomatis pelan.
  document.body.classList.add('kiosk');
  scene?.setAutoRotate(true);
}
if (params.has('demo')) startSource('demo');
else if (params.get('ws')) {
  // ?ws=auto: halaman disajikan oleh tools/bridge, WebSocket di host yang sama.
  const ws = params.get('ws');
  settings.wsUrl = ws === 'auto' ? sameHostWsUrl() : ws;
  $('optWsUrl').value = settings.wsUrl;
  if (ws === 'auto') {
    checkServerSession().then((s) => {
      if (s.mode === 'server') enterServerMode(s.user);
      if (s.mode !== 'login') startSource('websocket');
    });
  } else {
    startSource('websocket');
  }
} else {
  // Dashboard daring dibuka tanpa ?ws=auto (misalnya tepat sesudah login): tetap sambungkan sendiri.
  checkServerSession().then((s) => {
    if (s.mode !== 'server') return;
    enterServerMode(s.user);
    if (!source) startSource('websocket');
  });
}

// Untuk debug dari console browser.
window.smartMarket = { get store() { return store; }, get source() { return source; }, catalog: () => catalog, panel, handleLine };
