// Jembatan ESP32 sensor (USB serial) -> WebSocket, sekaligus menyajikan dashboard.
// Banyak layar (laptop, HP, TV) bisa melihat troli yang sama dari satu port USB.
//
//   node bridge.mjs --list                    daftar port serial
//   node bridge.mjs --port COM5               sambung ESP32 di COM5
//   node bridge.mjs --demo                    simulator firmware (tanpa hardware)
//   opsi: --baud 115200 --http 8787 --lan --allow-commands --nodered <url>
//
// Buka http://localhost:8787/?ws=auto
// --lan membuka akses dari jaringan lokal; perintah dari klien (TARE, CAL, ...) lalu
// dimatikan kecuali --allow-commands, karena siapa pun di jaringan bisa mengirimnya.
// --nodered https://host meneruskan data sensor ke flow Node-RED (lihat nodered.mjs).

import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { WebSocketServer } from 'ws';
import { createStaticHandler } from '../static.mjs';
import { LineSplitter, parseLine } from '../../js/protocol.js';
import { parseCatalog } from '../../js/catalog.js';
import { catalogItem, createNoderedForwarder, noderedUrl, toNoderedItem } from './nodered.mjs';

const WEB_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const HISTORY_MAX = 5000;          // Baris event untuk klien yang baru bergabung.
const COMMAND_RE = /^[A-Z0-9_ .:-]{1,60}$/;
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
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (opt.help) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 13).join('\n').replace(/^\/\/ ?/gm, ''));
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

if (!opt.demo && !opt.port) {
  console.error('Pilih --port COMx atau --demo. Lihat port dengan --list.');
  process.exit(1);
}

const commandsAllowed = !opt.lan || opt['allow-commands'];
const loadCatalog = () => parseCatalog(JSON.parse(readFileSync(resolve(WEB_ROOT, 'catalog.json'), 'utf8')));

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
  // Katalog dikirim ulang tiap menit agar nama produk muncul lagi setelah Node-RED restart.
  const sendCatalog = () => {
    try {
      nodered.push(catalogItem(loadCatalog(), Date.now()));
    } catch (e) {
      console.error(`[nodered] catalog.json tidak terbaca: ${e.message}`);
    }
  };
  sendCatalog();
  setInterval(sendCatalog, 60_000);
  setInterval(() => nodered.flush(), 500);
  console.log(`[nodered] Meneruskan data ke ${url}`);
}

const history = [];      // Baris payload + banner boot, untuk direplay.
let lastSensor = null;   // Log [SENSOR] terakhir saja.
const splitter = new LineSplitter();

// ---------- HTTP + WebSocket ----------
const server = createServer(createStaticHandler(WEB_ROOT));
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });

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
  for (const l of lines) {
    remember(l);
    nodered?.push(toNoderedItem(l, ts));
  }
  broadcast(`${lines.join('\n')}\n`);
}

let writeCommand = () => {};

wss.on('connection', (ws, req) => {
  const who = req.socket.remoteAddress;
  console.log(`[ws] klien tersambung: ${who} (total ${wss.clients.size})`);
  // Replay agar klien baru bisa menyusun ulang isi keranjang. Penanda START/END
  // memberi tahu klien untuk mulai dari keranjang kosong (juga saat reconnect).
  const replay = [`[BRIDGE] REPLAY_START id=${SESSION_ID} n=${history.length}`, ...history];
  if (lastSensor) replay.push(lastSensor);
  replay.push('[BRIDGE] REPLAY_END');
  ws.send(`${replay.join('\n')}\n`);
  ws.send(`[BRIDGE] ${opt.demo ? 'demo' : opt.port} · perintah ${commandsAllowed ? 'diizinkan' : 'dimatikan (mode LAN)'}\n`);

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
    console.log(`[ws] ${who} -> ${cmd}`);
    broadcast(`> ${cmd}\n`);
    writeCommand(cmd);
  });
  ws.on('close', () => console.log(`[ws] klien putus: ${who} (sisa ${wss.clients.size})`));
});

// ---------- Sumber data ----------
if (opt.demo) {
  const { DemoFirmware } = await import('../../js/sources/demo.js');
  const catalog = loadCatalog();
  const products = [...catalog].filter(([, e]) => e.weight_g >= 20).map(([uid, e]) => ({ uid, weight_g: e.weight_g }));
  const fw = new DemoFirmware({ emit: onDeviceData, products, startMs: performance.now() });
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
const host = opt.lan ? '0.0.0.0' : '127.0.0.1';
const httpPort = Number(opt.http);
server.listen(httpPort, host, () => {
  console.log(`Dashboard: http://localhost:${httpPort}/?ws=auto`);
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
