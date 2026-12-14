// Jembatan ESP32 sensor (USB serial) -> WebSocket, sekaligus menyajikan dashboard.
// Banyak layar (laptop, HP, TV) bisa melihat troli yang sama dari satu port USB.
//
//   node bridge.mjs --list                    daftar port serial
//   node bridge.mjs --port COM5               sambung ESP32 di COM5
//   node bridge.mjs --demo                    simulator firmware (tanpa hardware)
//   node bridge.mjs --mqtt                    baca broker MQTT tim (tanpa kabel); akun dari
//                                             MQTT_USER/MQTT_PASS atau mqtt.local.json
//   node bridge.mjs --mqtt --server           dashboard daring di server tim (di belakang Caddy),
//                                             wajib login; akun dibuat dengan node akun.mjs <user>
//   opsi: --baud 115200 --http 8787 --lan --allow-commands --nodered <url>
//         --mqtt-url mqtts://host:8883 --device TROLLEY_SENSOR_01
//
// Buka http://localhost:8787/?ws=auto
// --lan membuka akses dari jaringan lokal; perintah dari klien (TARE, CAL, ...) lalu
// dimatikan kecuali --allow-commands, karena siapa pun di jaringan bisa mengirimnya.
// --nodered https://host meneruskan data sensor ke flow Node-RED (lihat nodered.mjs).
// Bridge menulis log mentah ke logs/serial/ dan menyediakan /api/log (Sesi Uji, laporan bug).
// --server (14 Des 2026, spec 2026-12-14-dashboard-rfid-daring-design.md): hanya 127.0.0.1, semua halaman,
// /api, dan /ws memerlukan sesi login; perintah dibatasi isServerCommand() (MQTT, CAL, H, R ditolak).

import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { WebSocketServer } from 'ws';
import { createStaticHandler } from '../static.mjs';
import { createLogSink } from '../logsink.mjs';
import { createLogApi } from '../log-api.mjs';
import { redactCommand } from '../../js/net-config.js';
import { DEFAULT_MQTT_URL, NET_COMMAND_RE, connectMqtt, isServerCommand, mqttCredentials } from './mqtt-source.mjs';
import { clientAddress, createAuthGate } from './auth.mjs';
import { LineSplitter, parseLine } from '../../js/protocol.js';
import { createNoderedForwarder, noderedUrl, toNoderedItem } from './nodered.mjs';

const WEB_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const HISTORY_MAX = 5000;          // Baris event untuk klien yang baru bergabung.
const COMMAND_RE = /^[A-Z0-9_ .:-]{1,220}$/;   // WIFI ADD membawa argumen hex panjang.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
// Membedakan reconnect ke bridge yang sama dari bridge yang baru dijalankan ulang.
const SESSION_ID = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');

const { values: opt } = parseArgs({
  options: {
    port: { type: 'string' },
    baud: { type: 'string', default: '115200' },
    http: { type: 'string', default: '8787' },
    demo: { type: 'boolean', default: false },
    list: { type: 'boolean', default: false },
    lan: { type: 'boolean', default: false },
    'allow-commands': { type: 'boolean', default: false },
    nodered: { type: 'string' },
    mqtt: { type: 'boolean', default: false },
    server: { type: 'boolean', default: false },
    'mqtt-url': { type: 'string' },
    device: { type: 'string', default: 'TROLLEY_SENSOR_01' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (opt.help) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 15).join('\n').replace(/^\/\/ ?/gm, ''));
  process.exit(0);
}

if (opt.list) {
  const { SerialPort } = await import('serialport');
  const ports = await SerialPort.list();
  if (ports.length === 0) console.log('Tidak ada port serial. Cek kabel USB dan driver CP210x/CH340.');
  for (const p of ports) {
    console.log(`${p.path}\t${p.manufacturer ?? ''}\tVID ${p.vendorId ?? '-'} PID ${p.productId ?? '-'}`);
  }
  process.exit(0);
}

if (!opt.demo && !opt.port && !opt.mqtt) {
  console.error('Pilih --port COMx, --demo, atau --mqtt. Lihat port dengan --list.');
  process.exit(1);
}

// ---------- Mode server: dashboard daring dengan login ----------
let gate = null;
if (opt.server) {
  if (!opt.mqtt) {
    console.error('--server hanya bersama --mqtt (dashboard daring membaca broker).');
    process.exit(1);
  }
  let account;
  try {
    account = JSON.parse(readFileSync(new URL('./auth.local.json', import.meta.url), 'utf8'));
  } catch {
    console.error('Akun dashboard belum ada. Buat dulu: node akun.mjs <user>');
    process.exit(1);
  }
  gate = createAuthGate({ account });
}

// Mode server: semua klien sudah login, jadi perintah diizinkan (tetap dibatasi isServerCommand).
const commandsAllowed = opt.server || !opt.lan || opt['allow-commands'];

// ---------- Node-RED (opsional) ----------
let nodered = null;
if (opt.nodered) {
  let url;
  try {
    url = noderedUrl(opt.nodered);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  nodered = createNoderedForwarder({ url, source: opt.demo ? 'demo' : `serial:${opt.port}` });
  setInterval(() => nodered.flush(), 500);
  console.log(`[nodered] Meneruskan data ke ${url}`);
}

const history = [];      // Baris payload + banner boot, untuk direplay.
let lastSensor = null;   // Log [SENSOR] terakhir saja.
const splitter = new LineSplitter();

// ---------- HTTP + WebSocket ----------
const serveStatic = createStaticHandler(WEB_ROOT);
const LOG_ROOT = resolve(process.env.LOG_DIR ?? resolve(WEB_ROOT, '..', 'logs'));
const sink = createLogSink({ root: LOG_ROOT });
const logApi = createLogApi({ sink, onError: (err) => console.error(`[log] ${err.message}`) });
const sourceName = opt.mqtt ? 'mqtt' : opt.demo ? 'demo' : 'serial';
const logConn = sink.openConnection({ source: sourceName, page: `bridge ${opt.mqtt ? 'mqtt' : opt.demo ? 'demo' : opt.port}` });
// Satu-satunya pencatat log disk untuk sumber bridge; dashboard lewat WebSocket tidak mencatat ulang.
const logRaw = (dir, lines) => {
  try {
    sink.appendLines(logConn.id, lines.map((text) => ({ t: Date.now(), dir, text })));
  } catch (err) {
    console.error(`[log] ${err.message}`);
  }
};
const server = createServer(async (req, res) => {
  if (gate && await gate.handle(req, res)) return;
  if (await logApi(req, res)) return;
  await serveStatic(req, res);
});
const wss = new WebSocketServer({
  server, path: '/ws', maxPayload: 1024,
  // Browser tidak dapat membaca status 401 WebSocket; dashboard memeriksa /api/sesi sendiri.
  verifyClient: gate ? (info, done) => {
    const r = gate.checkUpgrade(info.req);
    done(r.ok, r.status);
  } : undefined,
});

function broadcast(text) {
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(text);
  }
}

function remember(line) {
  const r = parseLine(line);
  if (r.kind === 'sensor') {
    lastSensor = line;
  } else if (r.kind === 'payload' || r.kind === 'boot') {
    history.push(line);
    if (history.length > HISTORY_MAX) history.splice(0, history.length - HISTORY_MAX);
  }
}

function onDeviceData(text) {
  const lines = splitter.push(text);
  if (lines.length === 0) return;
  const ts = Date.now();
  logRaw('<', lines);
  for (const l of lines) {
    remember(l);
    nodered?.push(toNoderedItem(l, ts));
  }
  broadcast(`${lines.join('\n')}\n`);
}

let writeCommand = () => {};

wss.on('connection', (ws, req) => {
  // Di belakang Caddy alamat soket selalu loopback; alamat asli dari X-Forwarded-For.
  const who = opt.server ? clientAddress(req) : req.socket.remoteAddress;
  console.log(`[ws] klien tersambung: ${who} (total ${wss.clients.size})`);
  // Replay agar klien baru bisa menyusun ulang isi keranjang. Penanda START/END
  // memberi tahu klien untuk mulai dari keranjang kosong (juga saat reconnect).
  const replay = [`[BRIDGE] REPLAY_START id=${SESSION_ID} n=${history.length}`, ...history];
  if (lastSensor) replay.push(lastSensor);
  replay.push('[BRIDGE] REPLAY_END');
  ws.send(`${replay.join('\n')}\n`);
  ws.send(`[BRIDGE] ${sourceName === 'serial' ? opt.port : sourceName} · perintah ${commandsAllowed ? 'diizinkan' : 'dimatikan (mode LAN)'}\n`);

  ws.on('message', (data) => {
    const cmd = String(data).trim().toUpperCase();
    if (!commandsAllowed) {
      ws.send('[BRIDGE] Perintah ditolak: bridge berjalan dengan --lan tanpa --allow-commands.\n');
      return;
    }
    if (!COMMAND_RE.test(cmd)) {
      ws.send('[BRIDGE] Perintah tidak sah.\n');
      return;
    }
    if (opt.server && !isServerCommand(cmd)) {
      ws.send('[BRIDGE] Perintah ini tidak tersedia di dashboard daring (MQTT, CAL <gram>, H, R hanya lewat kabel USB).\n');
      return;
    }
    // Mode laptop: kredensial Wi-Fi/broker hanya boleh dikirim dari laptop yang memegang ESP32.
    if (!opt.server && NET_COMMAND_RE.test(cmd) && !LOOPBACK.has(who)) {
      ws.send('[BRIDGE] Perintah WIFI/MQTT/NET hanya dari laptop ini.\n');
      return;
    }
    const safe = redactCommand(cmd);
    console.log(`[ws] ${who} -> ${safe}`);
    logRaw('>', [safe]);
    broadcast(`> ${safe}\n`);
    writeCommand(cmd);
  });
  ws.on('close', () => console.log(`[ws] klien putus: ${who} (sisa ${wss.clients.size})`));
});

// ---------- Sumber data ----------
if (opt.mqtt) {
  const creds = mqttCredentials(process.env, () => {
    try {
      return JSON.parse(readFileSync(new URL('./mqtt.local.json', import.meta.url), 'utf8'));
    } catch {
      return null;
    }
  });
  if (!creds) {
    console.error('Akun broker belum ada. Isi MQTT_USER dan MQTT_PASS, atau web/tools/bridge/mqtt.local.json berisi {"user": "...", "pass": "..."}.');
    process.exit(1);
  }
  const url = opt['mqtt-url'] ?? creds.url ?? DEFAULT_MQTT_URL;
  const mq = await connectMqtt({ url, user: creds.user, pass: creds.pass, onLine: (line) => onDeviceData(`${line}\n`) });
  writeCommand = (cmd) => {
    // Sejak 14 Des 2026 firmware menerima wizard dan WIFI/NET dari topik cmd; MQTT, CAL, H, R tidak.
    if (!isServerCommand(cmd)) {
      broadcast('[BRIDGE] Lewat broker hanya T, S, PING, C, X, massa, NET, dan WIFI LIST/ADD/DEL; ' +
        'perintah lain lewat kabel USB.\n');
      return;
    }
    mq.publishCommand(opt.device, cmd);
  };
  console.log(`[mqtt] Perintah dashboard dikirim ke topik cmd ${opt.device}.`);
} else if (opt.demo) {
  const { DemoFirmware, DEMO_PRODUCTS } = await import('../../js/sources/demo.js');
  const fw = new DemoFirmware({ emit: onDeviceData, products: DEMO_PRODUCTS, startMs: performance.now() });
  setInterval(() => fw.advance(performance.now()), 100);
  writeCommand = (cmd) => fw.command(cmd);
  console.log('[demo] Simulator firmware berjalan.');
} else {
  const { SerialPort } = await import('serialport');
  let port = null;
  const open = () => {
    port = new SerialPort({ path: opt.port, baudRate: Number(opt.baud), autoOpen: false, hupcl: false });
    port.open((err) => {
      if (err) {
        console.error(`[serial] Gagal membuka ${opt.port}: ${err.message}. Tutup Serial Monitor lain. Coba lagi 3 dtk.`);
        setTimeout(open, 3000);
        return;
      }
      // Auto-reset DevKit: EN LOW saat RTS=1 dan DTR=0. Lepas RTS dulu, baru DTR,
      // agar keadaan itu tidak terlewati walau driver mengubah sinyal satu per satu.
      port.set({ dtr: true, rts: false }, () => port.set({ dtr: false, rts: false }, () => {}));
      console.log(`[serial] ${opt.port} terbuka @ ${opt.baud} baud.`);
      broadcast(`[BRIDGE] Serial ${opt.port} terhubung.\n`);
    });
    port.on('data', (buf) => onDeviceData(buf.toString('utf8')));
    port.on('close', () => {
      console.error('[serial] Port tertutup. Menyambung ulang dalam 3 dtk.');
      broadcast('[BRIDGE] Serial terputus; menyambung ulang.\n');
      setTimeout(open, 3000);
    });
    port.on('error', (e) => console.error(`[serial] ${e.message}`));
  };
  open();
  writeCommand = (cmd) => {
    if (port?.isOpen) port.write(`${cmd}\n`);
  };
}

// ---------- Mulai ----------
// Mode server selalu 127.0.0.1: akses dari luar hanya lewat Caddy (HTTPS).
const host = opt.lan && !opt.server ? '0.0.0.0' : '127.0.0.1';
const httpPort = Number(opt.http);
server.listen(httpPort, host, () => {
  console.log(`Dashboard: http://localhost:${httpPort}/?ws=auto`);
  if (opt.server) console.log('Mode server: login wajib; buka lewat Caddy, misalnya https://rfid.103-155-224-184.sslip.io/?ws=auto');
  if (opt.lan) {
    for (const list of Object.values(networkInterfaces())) {
      for (const a of list ?? []) {
        if (a.family === 'IPv4' && !a.internal) console.log(`  LAN:     http://${a.address}:${httpPort}/?ws=auto`);
      }
    }
  }
  console.log(`Perintah dari dashboard: ${commandsAllowed ? 'diizinkan' : 'dimatikan (tambah --allow-commands)'}`);
});
server.on('error', (e) => {
  console.error(`HTTP gagal: ${e.message}`);
  process.exit(1);
});
