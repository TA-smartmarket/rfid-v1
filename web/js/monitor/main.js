// Perakitan monitor.html: sumber data -> parser -> panel sensor (grafik + sesi uji),
// chip, angka live, log event, dan konsol. Grafik dan sesi ada di sensor-panel.js
// (dipakai juga oleh index.html); logika yang bisa dites ada di modul murni.

import { LineSplitter, parseLine } from '../protocol.js';
import { CHANGE_THRESHOLD_G, TAG_TIMEOUT_MS } from '../cart.js';
import { formatClock, formatAgo, escapeHtml } from '../format.js';
import { SerialSource, serialSupported } from '../sources/serial.js';
import { DemoSource, DEMO_PRODUCTS } from '../sources/demo.js';
import { WebSocketSource } from '../sources/websocket.js';
import { checkServerSession, sameHostWsUrl } from '../server-session.js';
import { redactCommand } from '../net-config.js';
import { describeMark, chipStates, formatSignedG } from './status-view.js';
import { createSensorPanel } from './sensor-panel.js';
import { icon } from './icons.js';
import { ConsoleView } from '../console-view.js';
import { formatConsoleLine } from '../console-format.js';
import { CalPanel } from '../cal-panel.js';
import { createDiskLog } from '../disk-log-ui.js';

const MAX_LOG = 200;
const MAX_CONSOLE = 400;

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const splitter = new LineSplitter();
let source = null;
let replaying = false;
let replayLines = 0;
let wsUrl = 'ws://localhost:8787/ws';

for (const b of document.querySelectorAll('[data-icon]')) b.insertAdjacentHTML('afterbegin', icon(b.dataset.icon));

// ---------- Log event ----------
let logCount = 0;
function logLine(glyph, level, text, at = Date.now()) {
  const li = document.createElement('li');
  li.dataset.level = level;
  li.innerHTML = `<span class="time">${formatClock(at)}</span><span class="glyph" aria-hidden="true">${escapeHtml(glyph)}</span><span class="text">${escapeHtml(text)}</span>`;
  const list = $('logList');
  list.prepend(li);
  while (list.children.length > MAX_LOG) list.lastElementChild.remove();
  logCount += 1;
  $('logCount').textContent = `${logCount} baris`;
}

function logMarks(marks) {
  for (const m of marks) {
    const line = describeMark(m);
    if (line) logLine(line.glyph, line.level, line.text, m.t);
  }
}

// ---------- Grafik + sesi uji ----------
$('sessionPanel').hidden = false;
$('layout').classList.remove('no-session');
const font = getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace';
const panel = createSensorPanel({
  onLog: logLine, font,
  onSessionStop: (info) => diskLog.saveSession(info),   // Jurnal sesi ke logs/sesi/ lewat serve.mjs.
});

// ---------- Log disk dan laporan bug (logs/ lewat serve.mjs) ----------
const LOG_GLYPH = { info: ['·', 'info'], warn: ['!', 'warn'], error: ['!', 'danger'] };
const diskLog = createDiskLog({
  chip: $('logChip'),
  notify: (level, message) => logLine(...(LOG_GLYPH[level] ?? LOG_GLYPH.info), message),
  getSource: () => source?.name ?? null,
  lookupName: () => '',   // monitor.html tidak memuat katalog produk.
  getState: () => ({
    url: location.href,
    source: source?.name ?? null,
    connection: $('connText').textContent,
    sensor: { ...panel.state },
    calWizard: calPanel.state,
  }),
});
$('btnBug').addEventListener('click', () => diskLog.openBugDialog());

// ---------- Konsol ----------
// Satu baris per kejadian (console-format.js); klik baris event membuka JSON mentah.
const consoleView = new ConsoleView($('consoleOut'), { max: MAX_CONSOLE });
consoleView.filter.sensor = $('hideSensor').checked;
consoleView.filter.telemetry = $('hideTelemetry').checked;
$('hideSensor').addEventListener('change', (e) => consoleView.setFilter('sensor', e.target.checked));
$('hideTelemetry').addEventListener('change', (e) => consoleView.setFilter('telemetry', e.target.checked));
const calPanel = new CalPanel($('calPanel'), { send: (cmd) => sendCommand(cmd) });

// ---------- Baris dari sumber ----------
function handleLine(line) {
  const now = Date.now();
  if (line.startsWith('[BRIDGE] REPLAY_START')) {
    replaying = true;
    replayLines = 0;
    panel.beginReplay();
    return;
  }
  if (line.startsWith('[BRIDGE] REPLAY_END')) {
    replaying = false;
    panel.endReplay();
    logLine('·', 'info', `riwayat bridge dimuat · ${replayLines} baris`, now);
    render();
    return;
  }
  const parsed = parseLine(line);
  if (parsed.kind === 'empty') return;
  const marks = panel.line(parsed, now);
  calPanel.line(parsed, now);
  if (replaying) {
    replayLines += 1;
    return;
  }
  consoleView.add(formatConsoleLine(line, parsed, now));
  logMarks(marks);
  if (parsed.kind === 'invalid') logLine('!', 'warn', `baris JSON diabaikan · ${parsed.error}`, now);
}

function onData(text) {
  for (const line of splitter.push(text)) {
    diskLog.client.record('<', line);
    handleLine(line);
  }
  render();
}

// ---------- Tampilan ----------
const fmtInt = (v) => (v === null ? '—' : String(Math.round(v)));
function render() {
  const now = Date.now();
  const s = panel.state;
  const { stale, chips } = chipStates(s, now);
  const list = $('chips');
  list.classList.toggle('stale', stale);
  list.innerHTML = chips.map((c) => `<li class="chip" data-tone="${c.tone}"><span class="dot" aria-hidden="true"></span><span class="label">${c.label}</span><span class="value">${escapeHtml(c.value)}</span></li>`).join('');

  $('deviceId').textContent = s.deviceId ?? '—';
  $('weightValue').textContent = s.weightG === null ? '—' : (s.weightG / 1000).toFixed(3);
  let sub = 'belum ada data';
  if (s.lastSensorAt !== null) {
    const age = `diperbarui ${formatAgo(now - s.lastSensorAt)}`;
    sub = s.weightG === null ? `berat belum valid · perlu kalibrasi dan TARE · ${age}` : `${s.stable ? 'stabil' : 'bergerak'} · ${age}`;
  }
  $('weightSub').textContent = sub;
  $('statRaw').textContent = fmtInt(s.raw);
  $('statNoise').textContent = s.noiseG === null ? '—' : `${s.noiseG.toFixed(1)} g`;
  $('statFactor').textContent = s.factor === null ? '—' : `${s.factor.toFixed(2)} counts/g`;

  const e = s.lastEvent;
  let lastText = 'event terakhir · —';
  if (e) {
    const parts = [e.event, e.uid, e.deltaG === null ? null : formatSignedG(e.deltaG)].filter(Boolean);
    lastText = `event terakhir · ${parts.join(' · ')} · ${e.at === null ? 'dari riwayat bridge' : formatClock(e.at)}`;
  }
  $('lastEvent').textContent = lastText;

  const pending = $('pendingLine');
  // Permintaan scan keluar disembunyikan bila event penutupnya hilang (cadangan 2,5 dtk).
  const scanOut = s.pending?.mode === 'scan-out' && now - s.pending.startedAt <= TAG_TIMEOUT_MS + 2500;
  const showPending = Boolean(s.pending) && (s.pending.mode !== 'scan-out' || scanOut);
  if (showPending) {
    const left = Math.max(0, Math.ceil((TAG_TIMEOUT_MS - (now - s.pending.startedAt)) / 1000));
    pending.textContent = scanOut
      ? `berat turun · scan barang yang diangkat · ${left} dtk`
      : `scan ${s.pending.uid ?? ''} · menunggu perubahan berat · ${left} dtk`;
  } else if (s.scanPending) {
    pending.textContent = 'scan menunggu perubahan berat';
  }
  pending.hidden = !showPending && !s.scanPending;
  panel.tick(now);
}
setInterval(render, 500);

// ---------- Sumber data ----------
const SOURCE_LABEL = { serial: 'serial', demo: 'demo', websocket: 'websocket' };
function onStatus(status, detail) {
  const label = SOURCE_LABEL[source?.name] ?? 'sumber';
  const { connection: conn, marks } = panel.connection(status, Date.now());
  logMarks(marks);
  const text = status === 'connected' ? `${label} · online · ${detail ?? ''}`
    : status === 'connecting' ? `${label} · menyambung · ${detail ?? ''}`
      : status === 'error' ? `${label} · error · ${detail ?? ''}`
        : `offline${detail ? ` · ${detail}` : ''}`;
  $('conn').dataset.state = status === 'error' ? 'error' : conn;
  $('connText').textContent = text.toLowerCase().replace(/ · $/, '');
  const active = status === 'connected' || status === 'connecting';
  $('btnStop').hidden = !active;
  $('demoBar').hidden = !(active && source?.name === 'demo');
  if (status === 'connected') diskLog.client.begin(source?.name, location.href);
  else if (status === 'disconnected' || status === 'error') diskLog.client.end();
  if (status === 'disconnected' || status === 'error') {
    for (const l of splitter.flush()) {
      diskLog.client.record('<', l);
      handleLine(l);
    }
    if (status === 'disconnected' && source && source.name !== 'websocket') source = null;
  }
  render();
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
  try {
    if (kind === 'serial') {
      source = new SerialSource({ onData, onStatus });
      await source.start();
    } else if (kind === 'demo') {
      source = new DemoSource({
        onData, onStatus, products: DEMO_PRODUCTS,
        auto: $('demoAuto').checked, driftGPerMin: Number($('demoDrift').value) || 0,
      });
      source.start();
    } else if (kind === 'websocket') {
      source = new WebSocketSource({ url: wsUrl, onData, onStatus });
      source.start();
    }
  } catch (err) {
    source = null;
    if (err?.name === 'NotFoundError') return;   // dialog pemilihan port ditutup
    $('conn').dataset.state = 'error';
    $('connText').textContent = `error · ${err.message}`;
    showNotice('TIDAK BISA MENYAMBUNG', err.message);
  }
}

$('btnSerial').addEventListener('click', () => {
  if (!serialSupported()) {
    showNotice('WEB SERIAL TIDAK TERSEDIA',
      'Pakai Chrome atau Edge desktop dan buka lewat http://localhost, bukan file://. Alternatif: Demo, atau WebSocket ke bridge.');
    return;
  }
  startSource('serial');
});
$('btnDemo').addEventListener('click', () => startSource('demo'));
$('btnWs').addEventListener('click', () => {
  const url = prompt('URL WebSocket bridge:', wsUrl);
  if (!url) return;
  wsUrl = url.trim();
  startSource('websocket');
});
$('btnStop').addEventListener('click', stopSource);

// ---------- Kontrol demo ----------
for (const b of document.querySelectorAll('[data-demo]')) {
  b.addEventListener('click', () => {
    const fw = source?.name === 'demo' ? source.firmware : null;
    if (!fw) return;
    const action = b.dataset.demo;
    if (action === 'add') fw.scenarioAdd();
    else if (action === 'remove' && fw.scenarioRemove() === null) logLine('·', 'info', 'platform demo masih kosong');
    else if (action === 'unpaired') fw.scenarioUnpaired();
    else if (action === 'timeout') fw.scenarioTimeout();
    else if (action === 'reboot') fw.command('DEMO_REBOOT');
  });
}
$('demoAuto').addEventListener('change', (e) => source?.setAuto?.(e.target.checked));
$('demoDrift').addEventListener('change', (e) => source?.setDrift?.(Number(e.target.value) || 0));

// ---------- Perintah ----------
async function sendCommand(raw) {
  const trimmed = raw.trim();
  const text = /^cal /i.test(trimmed) ? `CAL ${trimmed.slice(4).trim()}` : trimmed.toUpperCase();
  if (!text) return;
  if (!source) {
    logLine('!', 'warn', 'belum tersambung ke sumber data');
    return;
  }
  const w = panel.state.weightG;
  if (['T', 'TARE', 'RX T', 'RX TARE'].includes(text) && w !== null && Math.abs(w) >= CHANGE_THRESHOLD_G
    && !confirm(`Berat terbaca ${w.toFixed(1)} g. TARE hanya boleh saat platform kosong. Lanjutkan?`)) return;
  // Perintah WIFI ADD / MQTT USER tidak pernah ditampilkan atau dicatat utuh (password), sama dengan index.html.
  const safe = redactCommand(text);
  consoleView.add(formatConsoleLine(safe, null, Date.now(), { echo: true }));
  diskLog.client.record('>', safe);
  try {
    await source.send(text);
  } catch (err) {
    logLine('!', 'danger', `perintah gagal · ${err.message}`);
  }
}
$('cmdForm').addEventListener('submit', (e) => {
  e.preventDefault();
  sendCommand($('cmdInput').value);
  $('cmdInput').value = '';
});
for (const b of document.querySelectorAll('[data-cmd]')) b.addEventListener('click', () => sendCommand(b.dataset.cmd));

// ---------- Mulai ----------
render();
if (params.has('demo')) {
  startSource('demo');
} else if (params.get('ws')) {
  // ?ws=auto: halaman disajikan bridge, WebSocket di host yang sama.
  const ws = params.get('ws');
  wsUrl = ws === 'auto' ? sameHostWsUrl() : ws;
  // Dashboard daring: tanpa sesi login, /api/sesi mengarahkan ke /login (halaman ini tanpa tombol KELUAR).
  if (ws === 'auto') checkServerSession().then((s) => { if (s.mode !== 'login') startSource('websocket'); });
  else startSource('websocket');
} else {
  // Dashboard daring dibuka tanpa ?ws=auto: tetap sambungkan sendiri.
  checkServerSession().then((s) => {
    if (s.mode !== 'server' || source) return;
    wsUrl = sameHostWsUrl();
    startSource('websocket');
  });
}

// Untuk debug dan uji dari console browser.
window.smartMonitor = {
  get state() { return panel.state; },
  get source() { return source; },
  charts: panel.charts,
  sessions: panel.sessions,
  handleLine: (line) => { handleLine(line); render(); },
  setDrift: (gPerMin) => {
    $('demoDrift').value = String(gPerMin);
    source?.setDrift?.(gPerMin);
  },
};
