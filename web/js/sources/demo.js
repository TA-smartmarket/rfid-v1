// Simulator firmware ESP32 sensor untuk mencoba web tanpa hardware.
// Mencetak baris persis seperti src/main.cpp: payload JSON, log [SENSOR], dan pesan lain.
// Logika event (stabil, ambang 20 g, timeout 10 dtk, busy) meniru serviceWeightEvents(),
// termasuk barang keluar dengan berat cocok, WAIT_TAG, dan scan konfirmasi.

import { fromHex, redactFirmwareCommand as redactFirmware } from '../net-config.js';

const DEVICE_ID = 'TROLLEY_SENSOR_01';
const THRESHOLD_G = 20;
const MATCH_TOLERANCE_G = 10;     // Toleransi berat cocok: max(10 g, 4% berat masuk), seperti firmware.
const MATCH_TOLERANCE_PCT = 0.04;
const matchTolerance = (addedG) => Math.max(MATCH_TOLERANCE_G, MATCH_TOLERANCE_PCT * Math.abs(addedG));
const CART_MAX = 32;
const MATCH_LABEL = {
  weight: 'berat cocok', scan_after: 'scan setelah angkat', scan_before: 'scan sebelum angkat', empty: 'platform kosong',
};
const tagName = (uid) => uid || 'tanpa-tag';   // Entri daftar beban tanpa tag memakai uid ''.
const STABLE_AFTER_MS = 1700;     // Jendela 10 sampel + STABLE_HOLD_MS.
const TAG_TIMEOUT_MS = 10000;
const LOG_INTERVAL_MS = 1000;
const TX_INTERVAL_MS = 5000;
const FACTOR = -483.69;           // Faktor kalibrasi tersimpan pada uji hardware.
const RAW_EMPTY = 227589;
// Auto-zero sederhana seperti trackDrift() firmware; hanya aktif bila drift disimulasikan.
const AUTO_ZERO_BAND_G = 10;
const DRIFT_TRACK_G_PER_S = 1;
const DRIFT_TRACK_MAX_DT_MS = 100;
// Wizard kalibrasi C, meniru serviceCalWizard() firmware.
const CAL_STEP_TIMEOUT_MS = 60000;
const CAL_LOAD_MIN_COUNTS = 25000;
const CAL_MIN_MASS_G = 10;
const CAL_WINDOW_MS = 1000;       // Jendela 10 sampel terisi ulang setelah beban berubah.
const CAL_HOLD_MS = 700;          // STABLE_HOLD_MS.
const DEMO_REFERENCE_G = 500;     // Beban acuan simulasi saat wizard langkah 2.

const f1 = (v) => v.toFixed(1);

// Satu-satunya daftar produk demo (dashboard, monitor, bridge --demo, tes): UID dan berat
// saja, tanpa nama dan harga, karena master produk bukan bagian node sensor.
// DE000001 dan DE000002 sengaja berselisih 10 g agar kasus berat ambigu ikut tersimulasi.
export const DEMO_PRODUCTS = Object.freeze([
  { uid: 'DE000001', weight_g: 85 }, { uid: 'DE000002', weight_g: 95 },
  { uid: 'DE000003', weight_g: 160 }, { uid: 'DE000004', weight_g: 225 },
  { uid: 'DE000005', weight_g: 330 }, { uid: 'DE000006', weight_g: 410 },
  { uid: 'DE000007', weight_g: 480 }, { uid: 'DE000008', weight_g: 620 },
  { uid: 'DE000009', weight_g: 650 }, { uid: 'DE00000A', weight_g: 920 },
  { uid: 'DE00000B', weight_g: 1005 }, { uid: 'DE00000C', weight_g: 1060 },
].map(Object.freeze));

export class DemoFirmware {
  // driftGPerMin: pergeseran titik nol load cell (g/menit), mis. karena aliran udara.
  // Bawaan 0 menghasilkan keluaran yang sama persis dengan simulator sebelumnya.
  constructor({ emit, products = [], rng = Math.random, auto = true, startMs = 0, driftGPerMin = 0 }) {
    this.emit = emit;               // (text) => void, teks berakhiran \n
    this.wifiNets = [];             // Simulasi NVS trolley_net (SSID saja).
    this.mqttUser = '';
    this.mqttHost = '103-155-224-184.sslip.io:8883';
    this.products = products;       // [{ uid, weight_g }]
    this.rng = rng;
    this.auto = auto;
    this.bootMs = startMs;
    this.now = startMs;
    this.seq = 0;
    this.loadG = 0;                 // Beban fisik sebenarnya di platform.
    this.tareG = 0;
    this.tared = true;              // Demo dimulai sudah kalibrasi + TARE.
    this.calibrated = true;
    this.lastChangeMs = startMs - STABLE_AFTER_MS;
    this.baselineG = null;
    this.pending = null;            // { uid, referenceG, at }
    this.items = [];                // Daftar barang firmware: [{ uid, addedG }]
    this.removalWait = null;        // WAIT_TAG: { dropG, at, candidates: [uid] }
    this.recentAuto = null;         // Keluar lewat berat cocok: { uid, weightG, at }
    this.reAdd = null;              // Setelah scan konfirmasi: barang yang sama boleh masuk lagi.
    this.cart = new Map();          // uid -> berat yang diletakkan (untuk skenario)
    this.looseG = 0;                // Beban tanpa tag (skenario unpaired)
    this.queue = [];                // [{ at, run }]
    this.nextActionMs = startMs + 2500;
    this.lastLogMs = startMs;
    this.lastTxMs = startMs;
    this.noiseG = 0;
    this.driftGPerMin = driftGPerMin;
    this.driftG = 0;                // Drift fisik yang sudah terkumpul; terlihat di raw.
    this.zeroG = 0;                 // Koreksi auto-zero sejak TARE terakhir.
    this.lastAdvanceMs = startMs;
    this.lastDtMs = 0;
    this.cal = null;                // Wizard kalibrasi: { step, at, ... } atau null.
    this.referenceG = 0;            // Beban acuan wizard di platform.
    this.calLoadOnPlatform = false; // Seperti firmware: angkat beban acuan tanpa alarm.
    this.newBootId();
    this.boot();
  }

  line(text) {
    this.emit(`${text}\n`);
  }

  boot() {
    this.line('');
    this.line('SMART MARKET - RC522 + HX711 - satu ESP32');
    this.line('TX: Serial + MQTT lewat Wi-Fi. RX: topik MQTT cmd, atau RX ... di Serial (simulasi).');
    this.line(`Jaringan: boot_id=${this.bootId}; ${this.wifiNets.length} jaringan Wi-Fi tersimpan; broker ${this.mqttHost}; akun ${this.mqttUser ? 'ada' : 'belum diisi'}.`);
    this.line(`Kalibrasi tersimpan: ${this.calibrated ? 'ada' : 'belum ada'}. TARE tetap wajib setelah boot.`);
    this.line('RC522 VersionReg=0xB2; komunikasi awal=terdeteksi');
    this.line('[DEMO] Data ini dari simulator di browser, bukan hardware.');
  }

  get uptime() {
    return Math.max(0, Math.round(this.now - this.bootMs));
  }

  get weightValid() {
    return this.calibrated && this.tared;
  }

  get stable() {
    return this.weightValid && this.now - this.lastChangeMs >= STABLE_AFTER_MS;
  }

  // Berat terbaca tanpa noise: beban + drift, dikurangi TARE dan koreksi auto-zero.
  get cleanWeightG() {
    return this.loadG + this.driftG - this.tareG - this.zeroG;
  }

  // Berat terbaca (dengan noise kecil) relatif terhadap TARE.
  get weightG() {
    return this.cleanWeightG + this.noiseG;
  }

  get rawCounts() {
    return Math.round(RAW_EMPTY + (this.loadG + this.driftG) * FACTOR);
  }

  payload(event, uid = null, delta = null, match = null) {
    this.seq += 1;
    const w = this.weightValid ? f1(this.weightG) : 'null';
    const d = delta !== null && this.weightValid ? f1(delta) : 'null';
    const u = uid ? `"${uid}"` : 'null';
    const m = match ? `"${match}"` : 'null';
    this.line(`{"device_id":"${DEVICE_ID}","boot_id":"${this.bootId}","seq":${this.seq},"uptime_ms":${this.uptime},` +
      `"event":"${event}","uid":${u},"weight_g":${w},"delta_g":${d},"match":${m},` +
      `"stable":${this.stable},"calibrated":${this.calibrated},"tared":${this.tared},` +
      '"hx711_online":true,"simulated":false,"transport":"mqtt"}');
  }

  changeLoad(deltaG) {
    this.loadG += deltaG;
    this.lastChangeMs = this.now;
  }

  // ---- Aksi fisik (dipakai skenario otomatis dan tombol demo) ----

  // Mengembalikan true bila scan memulai penantian berat (RFID_SCAN).
  scan(uid) {
    this.line(`\n*** [RFID TERBACA] UID=${uid} ***`);
    if (this.removalWait) {
      // WAIT_TAG: scan kandidat mengeluarkan barang; UID lain menutup penurunan lalu diproses biasa.
      if (this.removalWait.candidates.includes(uid)) {
        const { dropG } = this.removalWait;
        this.removalWait = null;
        this.itemRemoved(uid, dropG, 'scan_after');
        return false;
      }
      this.line(`[RFID] UID=${uid} tidak cocok dengan berat yang turun; penurunan dicatat tanpa pasangan.`);
      this.closeRemovalWait();
    }
    if (!this.pending && this.recentAuto && this.now - this.recentAuto.at < TAG_TIMEOUT_MS &&
        this.recentAuto.uid === uid) {
      this.reAdd = { ...this.recentAuto, at: this.now };
      this.recentAuto = null;
      this.line(`[RFID] UID=${uid} sudah keluar (berat cocok); scan dianggap konfirmasi.`);
      return false;
    }
    if (this.pending) {
      this.payload('RFID_BUSY', uid);
      this.line('[RFID] Selesaikan scan sebelumnya; tag baru tidak menggantinya.');
      return false;
    }
    if (!this.stable || this.baselineG === null) {
      this.payload('RFID_SCAN_UNVERIFIED', uid);
      this.line('[RFID] UID terbaca. Tunggu kalibrasi, TARE, dan berat stabil; angkat tag lalu scan ulang.');
      return false;
    }
    this.pending = { uid, referenceG: this.weightG, at: this.now };
    this.payload('RFID_SCAN', uid);
    this.line('[RFID] Masukkan/keluarkan barang dalam 10 detik; satu barang saja.');
    return true;
  }

  // ---- Daftar barang firmware (cartAdd/cartRemove/cartClear di src/main.cpp) ----

  listAdd(uid, addedG) {
    const existing = uid ? this.items.find((i) => i.uid === uid) : null;   // Beban tanpa tag tidak digabung.
    if (existing) {
      existing.addedG = addedG;
      this.line(`[KERANJANG] UID=${uid} sudah ada di daftar; berat diperbarui.`);
    } else if (this.items.length >= CART_MAX) {
      this.line(`[KERANJANG] Daftar penuh (${CART_MAX} barang); UID=${uid} tidak disimpan, ` +
        'keluarnya tanpa scan tidak dapat dicocokkan.');
    } else {
      this.items.push({ uid, addedG });
    }
  }

  listRemove(uid) {
    const i = this.items.findIndex((x) => x.uid === uid);
    if (i >= 0) this.items.splice(i, 1);
    else this.line(`[KERANJANG] UID=${uid} tidak ada di daftar barang.`);
  }

  listClear(reason) {
    if (this.items.length === 0) return;
    this.line(`[KERANJANG] ${reason}; daftar barang dikosongkan (${this.items.length} barang).`);
    this.items = [];
  }

  printList() {
    const list = this.items.map((i) => `${tagName(i.uid)} ${f1(i.addedG)} g`).join(', ');
    this.line(`[KERANJANG] ${this.items.length} barang${list ? `: ${list}` : ''}`);
  }

  itemRemoved(uid, deltaG, match) {
    this.line(`\n*** [ITEM_REMOVED] UID=${uid} | berkurang=${(-deltaG / 1000).toFixed(3)} kg | ` +
      `${MATCH_LABEL[match]} | total=${(this.cleanWeightG / 1000).toFixed(3)} kg ***`);
    this.payload('ITEM_REMOVED', uid, deltaG, match);
    this.listRemove(uid);
  }

  removeLoose() {
    const i = this.items.findIndex((x) => x.uid === '');
    if (i >= 0) this.items.splice(i, 1);
  }

  closeRemovalWait() {
    const { dropG, candidates } = this.removalWait;
    this.removalWait = null;
    if (candidates.includes('')) this.removeLoose();   // Anggap beban tanpa tag yang keluar.
    this.payload('WEIGHT_CHANGED_UNPAIRED', null, dropG);
  }

  // Kenaikan tanpa scan: barang yang dimasukkan lagi setelah scan konfirmasi menjadi ITEM_ADDED,
  // selain itu UNPAIRED dan dicatat sebagai beban tanpa tag (handleRise() firmware).
  handleRise(deltaG) {
    const r = this.reAdd;
    if (r && this.now - r.at < TAG_TIMEOUT_MS && Math.abs(deltaG - r.weightG) <= matchTolerance(r.weightG)) {
      this.reAdd = null;
      this.line(`\n*** [ITEM_ADDED] UID=${r.uid} | bertambah=${(deltaG / 1000).toFixed(3)} kg | ` +
        `total=${(this.cleanWeightG / 1000).toFixed(3)} kg (dimasukkan lagi) ***`);
      this.payload('ITEM_ADDED', r.uid, deltaG, 'scan_before');
      this.listAdd(r.uid, deltaG);
      return;
    }
    this.payload('WEIGHT_CHANGED_UNPAIRED', null, deltaG);
    this.listAdd('', deltaG);
  }

  // Platform kosong: barang yang masih tercatat dikeluarkan dengan match "empty" (sweepEmptyPlatform()).
  sweepEmpty() {
    let removed = 0;
    for (const item of [...this.items].reverse()) {
      if (!item.uid) continue;
      this.itemRemoved(item.uid, -item.addedG, 'empty');
      removed += 1;
    }
    this.items = [];
    this.line(`[KERANJANG] Platform kosong; daftar barang dikosongkan (${removed} barang dikeluarkan).`);
  }

  // Berat turun tanpa scan: satu kandidat keluar otomatis, beberapa minta scan, nol unpaired.
  handleDrop(deltaG) {
    const candidates = this.items.filter((i) => Math.abs(-deltaG - i.addedG) <= matchTolerance(i.addedG));
    if (candidates.length === 1 && !candidates[0].uid) {
      this.removeLoose();   // Hanya beban tanpa tag yang cocok: tetap tanpa pasangan.
      this.payload('WEIGHT_CHANGED_UNPAIRED', null, deltaG);
    } else if (candidates.length === 1) {
      const { uid, addedG } = candidates[0];
      this.itemRemoved(uid, deltaG, 'weight');
      this.recentAuto = { uid, weightG: addedG, at: this.now };
    } else if (candidates.length >= 2) {
      this.removalWait = { dropG: deltaG, at: this.now, candidates: candidates.map((i) => i.uid) };
      this.payload('REMOVAL_SCAN_NEEDED', null, deltaG);
      this.line(`[RFID] Berat turun ${f1(-deltaG)} g; cocok dengan ${candidates.length} barang:` +
        `${candidates.map((i) => ` ${tagName(i.uid)} (${f1(i.addedG)} g)`).join('')}. ` +
        'Scan barang yang barusan diangkat dalam 10 detik.');
    } else {
      this.payload('WEIGHT_CHANGED_UNPAIRED', null, deltaG);
    }
  }

  later(delayMs, run) {
    this.queue.push({ at: this.now + delayMs, run });
  }

  pickProduct() {
    const free = this.products.filter((p) => !this.cart.has(p.uid));
    if (free.length === 0 || this.rng() < 0.1) {
      const uid = `04${Math.floor(this.rng() * 0xffffff).toString(16).toUpperCase().padStart(6, '0')}`;
      return { uid, weight_g: 80 + Math.round(this.rng() * 700) };
    }
    return free[Math.floor(this.rng() * free.length)];
  }

  // Scan lalu letakkan barang. Mengembalikan UID.
  scenarioAdd(product = this.pickProduct()) {
    if (this.cal) return this.placeReference();
    const grams = product.weight_g * (0.97 + this.rng() * 0.06);
    if (this.scan(product.uid)) {
      this.later(1200, () => {
        this.cart.set(product.uid, grams);
        this.changeLoad(grams);
      });
    }
    return product.uid;
  }

  // Alur normal: angkat tanpa scan. Bila firmware meminta scan (berat cocok dengan beberapa
  // barang), barang yang masih di tangan ditempel ke reader. scanFirst meniru alur lama.
  scenarioRemove(uid = [...this.cart.keys()][Math.floor(this.rng() * this.cart.size)], { scanFirst = false } = {}) {
    if (this.referenceG > 0) return this.liftReference();
    if (!uid || !this.cart.has(uid)) return null;
    if (scanFirst) {
      if (this.scan(uid)) {
        this.later(1200, () => {
          this.changeLoad(-this.cart.get(uid));
          this.cart.delete(uid);
        });
      }
      return uid;
    }
    this.changeLoad(-this.cart.get(uid));
    this.cart.delete(uid);
    this.later(STABLE_AFTER_MS + 800, () => {
      if (this.removalWait?.candidates.includes(uid)) this.scan(uid);
    });
    return uid;
  }

  scenarioUnpaired() {
    if (this.looseG > 0) {
      this.changeLoad(-this.looseG);
      this.looseG = 0;
    } else {
      // Di bawah berat produk demo (>= 77 g) agar tidak pernah dianggap barang dengan berat cocok.
      this.looseG = 30 + Math.round(this.rng() * 30);
      this.changeLoad(this.looseG);
    }
  }

  scenarioTimeout() {
    const p = this.pickProduct();
    this.scan(p.uid);
    return p.uid;
  }

  autoStep() {
    const r = this.rng();
    if (this.cart.size > 0 && (r < 0.25 || this.cart.size >= 10)) {
      this.scenarioRemove(undefined, { scanFirst: this.rng() < 0.15 });
    }
    else if (r < 0.32) this.scenarioUnpaired();
    else if (r < 0.38) this.scenarioTimeout();
    else this.scenarioAdd();
  }

  newBootId() {
    this.bootId = Math.floor(this.rng() * 0xffffffff).toString(16).toUpperCase().padStart(8, '0');
  }

  // Meniru netHandleCommand() firmware (14 Des 2026): dari jaringan (RX/topik cmd) NET dan WIFI diterima,
  // kecuali ADD/DEL untuk jaringan yang sedang dipakai; MQTT hanya dari Serial lokal. Password tidak dicetak.
  netCommand(cmd, fromServer) {
    const [head, sub, a1, a2] = cmd.split(/\s+/);
    if (fromServer && head === 'MQTT') {
      this.line('[NET] Perintah MQTT hanya diterima dari Serial lokal');
      return;
    }
    // Simulator menganggap jaringan pertama yang tersimpan sedang dipakai.
    const active = (ssid) => fromServer && this.wifiNets[0] === ssid;
    const connect = () => this.later(1500, () => {
      if (!this.wifiNets.length) return;
      this.line(`[WIFI] Terhubung "${this.wifiNets[0]}" IP 192.168.1.50 RSSI -58 dBm`);
      if (this.mqttUser) this.line(`[MQTT] Terhubung ke ${this.mqttHost}`);
    });
    if (head === 'NET') {
      if (this.wifiNets.length) this.line(`[WIFI] Terhubung "${this.wifiNets[0]}" IP 192.168.1.50 RSSI -58 dBm`);
      else this.line('[WIFI] Status: tidak terhubung; 0/3 jaringan tersimpan');
      if (this.mqttUser) this.line(`[MQTT] Status: ${this.wifiNets.length ? 'terhubung' : 'putus'}; host ${this.mqttHost}; user "${this.mqttUser}"; antrean 0`);
      else this.line(`[MQTT] Status: akun broker belum diisi; host ${this.mqttHost}`);
    } else if (head === 'WIFI' && sub === 'LIST') {
      this.line(`[WIFI] Tersimpan ${this.wifiNets.length}/3 jaringan`);
      this.wifiNets.forEach((s, i) => this.line(`[WIFI] Jaringan ${i + 1} hex=${[...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()} "${s}"`));
    } else if (head === 'WIFI' && (sub === 'ADD' || sub === 'DEL') && fromHex(a1 ?? 'X') && active(fromHex(a1))) {
      const verb = sub === 'ADD' ? 'ubah' : 'hapus';
      this.line(`[WIFI] Ditolak dari jaringan: "${fromHex(a1)}" sedang dipakai; ${verb} lewat Serial lokal`);
    } else if (head === 'WIFI' && sub === 'ADD' && fromHex(a1 ?? 'X')) {
      const ssid = fromHex(a1);
      if (!this.wifiNets.includes(ssid)) {
        if (this.wifiNets.length >= 3) {
          this.line('[WIFI] Ditolak: sudah 3 jaringan tersimpan; hapus salah satu dulu');
          return;
        }
        this.wifiNets.push(ssid);
      }
      this.line(`[WIFI] Disimpan "${ssid}" (${this.wifiNets.length}/3); menyambung ulang`);
      connect();
    } else if (head === 'WIFI' && sub === 'DEL' && fromHex(a1 ?? 'X')) {
      const ssid = fromHex(a1);
      this.wifiNets = this.wifiNets.filter((s) => s !== ssid);
      this.line(`[WIFI] Dihapus "${ssid}" (${this.wifiNets.length}/3)`);
    } else if (head === 'MQTT' && sub === 'USER' && fromHex(a1 ?? 'X') && a2) {
      this.mqttUser = fromHex(a1);
      this.line(`[MQTT] Akun disimpan: user "${this.mqttUser}"`);
      connect();
    } else if (head === 'MQTT' && sub === 'HOST' && fromHex(a1 ?? 'X') && Number(a2) > 0) {
      this.mqttHost = `${fromHex(a1)}:${Number(a2)}`;
      this.line(`[MQTT] Broker disimpan: ${this.mqttHost}`);
    } else {
      this.line('[NET] Format: WIFI ADD <ssid-hex> <pass-hex> | WIFI DEL <ssid-hex> | WIFI LIST | MQTT USER <user-hex> <pass-hex> | MQTT HOST <host-hex> <port> | NET');
    }
  }

  reboot() {
    this.newBootId();
    this.bootMs = this.now;
    this.seq = 0;
    this.tared = false;
    this.pending = null;
    this.items = [];
    this.removalWait = null;
    this.recentAuto = null;
    this.reAdd = null;
    this.baselineG = null;
    this.cal = null;
    this.boot();
  }

  // ---- Perintah serial, meniru serviceSerial() dan handleCommand() ----

  command(rawText) {
    const text = rawText.trim().toUpperCase();   // Huruf kecil diterima: t = T.
    if (!text) return;
    if (text.startsWith('RX ')) {
      const cmd = text.slice(3).trim();
      this.line(`[RX-SIMULASI] Perintah ESP utama: ${redactFirmware(cmd)} (input Serial Monitor).`);
      this.handle(cmd, true);
    } else {
      this.handle(text, false);
    }
  }

  handle(cmd, fromServer) {
    if (/^(WIFI|MQTT)(\s|$)|^NET$/.test(cmd)) {
      this.netCommand(cmd, fromServer);
      return;
    }
    const isTare = cmd === 'T' || cmd === 'TARE';
    const isWizard = cmd === 'C';
    const isOldCal = cmd.startsWith('CAL ');
    if (cmd === 'S' || cmd === 'STATUS' || cmd === 'GET_STATUS') {
      this.payload('STATUS');
      this.printList();
    } else if (cmd === 'PING') {
      this.payload('PONG');
    } else if ((cmd === 'H' || cmd === 'HELP') && !fromServer) {
      this.line('Perintah (huruf besar/kecil sama): H bantuan | S status | T tare | C kalibrasi | X batal | R cek RFID');
      this.line('Alias: HELP, STATUS, TARE, RFID; CAL <gram> = kalibrasi cara lama (T dulu saat kosong).');
      this.line('RX simulasi ESP utama: RX PING | RX S | RX T');
      this.line('Kalibrasi C: kosongkan platform, tunggu tik; taruh beban acuan, tunggu 2 tik; ketik massanya dalam gram.');
      this.line('Barang masuk: scan lalu taruh. Barang keluar: angkat saja; bila berbunyi 2 bip ' +
        '(berat cocok dengan beberapa barang), scan barang yang diangkat.');
      this.line('[DEMO] Tambahan simulator: DEMO_REBOOT. Tombol tambah barang saat langkah 2 = beban acuan 500 g.');
    } else if ((cmd === 'R' || cmd === 'RFID') && !fromServer) {
      this.line('[RFID] Chip klon RC522 (VersionReg=0xB2); tes tulis-baca SPI OK; antena ON; gain 33 dB.');
    } else if (cmd === 'X') {
      if (this.cal) this.abortCal('dibatalkan dengan X', true);
      else this.line('[CAL] Tidak ada wizard kalibrasi yang berjalan.');
    } else if (cmd === 'DEMO_REBOOT' && !fromServer) {
      this.reboot();
    } else if (isOldCal && fromServer) {
      this.line('[CMD] CAL <gram> hanya dari Serial lokal; dari jaringan pakai wizard C');
    } else if (this.cal && (isTare || isWizard || isOldCal)) {
      this.line('[CAL] Wizard berjalan; ketik massa pada langkah 3 atau X untuk batal.');
    } else if (isTare) {
      this.tare();
    } else if (isWizard) {
      this.startCal();
    } else if (isOldCal) {
      this.calibrateKnownMass(cmd.slice(4));
    } else if (this.cal && this.cal.step === 3) {
      this.calMass(cmd);
    } else if (this.cal && Number.isFinite(Number(cmd))) {
      this.line('[CAL] Massa baru diminta pada langkah 3; tunggu tik dan 2 tik dulu.');
    } else if (fromServer) {
      this.line(`[CMD] Perintah tidak dikenal atau hanya dari Serial lokal: ${cmd}`);
    } else {
      this.line('[CMD] Perintah tidak dikenal. Ketik H.');
    }
  }

  tare() {
    if (this.pending || this.removalWait || this.now - this.lastChangeMs < STABLE_AFTER_MS) {
      this.line('\n*** [TARE DITOLAK] Tunggu sampel penuh, berat diam, dan scan selesai. ***');
      return;
    }
    this.tareG = this.loadG + this.driftG;
    this.zeroG = 0;
    this.tared = true;
    this.calLoadOnPlatform = false;
    this.listClear('TARE');
    this.baselineG = null;
    this.lastChangeMs = this.now;
    this.line(`\n*** [TARE OK] Offset=${this.rawCounts} counts. Tunggu pembacaan stabil lagi. ***`);
    this.payload('TARE_OK');
  }

  // Kalibrasi cara lama: CAL <gram> setelah TARE.
  calibrateKnownMass(text) {
    const g = text.trim() === '' ? NaN : Number(text);
    if (!Number.isFinite(g) || g <= 0 || !this.tared || this.pending || this.removalWait) {
      this.line('\n*** [CAL DITOLAK] Ketik C untuk kalibrasi terpandu, atau T saat platform kosong, ' +
        'taruh beban, tunggu diam, lalu CAL <gram>. ***');
      return;
    }
    this.finishCalibration(FACTOR);
  }

  finishCalibration(factor) {
    this.calibrated = true;
    this.calLoadOnPlatform = true;
    this.baselineG = null;
    this.lastChangeMs = this.now;
    this.line(`\n*** [CAL OK] Faktor=${factor.toFixed(6)} counts/g; tersimpan=ya ***`);
    this.payload('CALIBRATION_OK');
  }

  // ---- Wizard kalibrasi C (spec 2026-12-11) ----

  startCal() {
    if (this.pending || this.removalWait) {
      this.line('[CAL DITOLAK] Wizard belum bisa dimulai: tunggu sampel penuh, HX711 terbaca, dan scan selesai.');
      return false;
    }
    this.cal = {
      step: 1, at: this.now, zeroRaw: 0, zeroG: 0, loadRaw: 0,
      saved: { tared: this.tared, tareG: this.tareG, zeroG: this.zeroG },
    };
    this.tared = false;
    this.calLoadOnPlatform = false;
    this.baselineG = null;
    this.line('\n*** [CAL] Langkah 1/3: kosongkan platform, lepas tangan, tunggu diam. X = batal. ***');
    this.payload('CAL_STARTED');
    return true;
  }

  // Kondisi terpenuhi sejak jendela terisi ulang (atau sejak langkah dimulai) selama 700 ms.
  calHeld() {
    return this.now - Math.max(this.cal.at, this.lastChangeMs + CAL_WINDOW_MS) >= CAL_HOLD_MS;
  }

  serviceCal() {
    const c = this.cal;
    if (!c) return;
    if (this.now - c.at >= CAL_STEP_TIMEOUT_MS) {
      this.abortCal('tidak ada kemajuan selama 60 detik', true);
      return;
    }
    if (c.step === 1 && this.calHeld()) {
      c.zeroRaw = this.rawCounts;
      c.zeroG = this.loadG + this.driftG;
      c.step = 2;
      c.at = this.now;
      this.line(`\n*** [CAL] Langkah 2/3: nol=${c.zeroRaw} counts. Taruh beban acuan, lepas tangan, tunggu diam. ***`);
      this.payload('CAL_ZERO_OK');
      this.listClear('Nol wizard kalibrasi');
    } else if (c.step === 2 && Math.abs(this.rawCounts - c.zeroRaw) >= CAL_LOAD_MIN_COUNTS && this.calHeld()) {
      c.loadRaw = this.rawCounts;
      c.step = 3;
      c.at = this.now;
      this.line(`\n*** [CAL] Langkah 3/3: beban=${c.loadRaw} counts. Ketik massa beban acuan dalam gram, contoh: 500 ***`);
      this.payload('CAL_LOAD_OK');
    }
  }

  calMass(text) {
    const g = Number(text);
    if (!Number.isFinite(g) || g < CAL_MIN_MASS_G) {
      this.line(`[CAL] Massa tidak valid: ${text}. Ketik massa beban acuan dalam gram ` +
        `(minimal ${CAL_MIN_MASS_G} g), contoh: 500`);
      return;
    }
    const c = this.cal;
    this.cal = null;
    this.tareG = c.zeroG;           // Nol dari langkah 1: tidak perlu TARE ulang.
    this.zeroG = 0;
    this.tared = true;
    this.finishCalibration((c.loadRaw - c.zeroRaw) / g);
    this.liftReferenceLater();
  }

  abortCal(reason, restore) {
    const c = this.cal;
    if (!c) return;
    this.cal = null;
    if (restore) {
      this.tared = c.saved.tared;
      this.tareG = c.saved.tareG;
      this.zeroG = c.saved.zeroG;
      this.calLoadOnPlatform = true;
    }
    this.baselineG = null;
    this.lastChangeMs = this.now;
    this.line(`\n*** [CAL] Dibatalkan: ${reason}. Faktor lama tetap dipakai. ***`);
    this.payload('CAL_ABORTED');
    this.liftReferenceLater();
  }

  // Tombol demo "tambah barang" saat langkah 2: letakkan beban acuan 500 g.
  placeReference() {
    if (!this.cal || this.cal.step !== 2 || this.referenceG > 0) return null;
    this.referenceG = DEMO_REFERENCE_G;
    this.changeLoad(this.referenceG);
    this.line(`[DEMO] Beban acuan ${DEMO_REFERENCE_G} g diletakkan.`);
    return 'REFERENCE';
  }

  liftReference() {
    if (this.referenceG <= 0) return null;
    this.changeLoad(-this.referenceG);
    this.line(`[DEMO] Beban acuan ${this.referenceG} g diangkat.`);
    this.referenceG = 0;
    return 'REFERENCE';
  }

  // Seperti pengguna sungguhan: beban acuan diangkat beberapa detik setelah wizard selesai.
  liftReferenceLater() {
    if (this.referenceG > 0) this.later(3000, () => this.liftReference());
  }

  // ---- Loop utama, dipanggil berkala dengan waktu sekarang (ms) ----

  advance(now) {
    this.now = now;
    this.lastDtMs = now - this.lastAdvanceMs;
    this.lastAdvanceMs = now;
    if (this.driftGPerMin !== 0) this.driftG += (this.driftGPerMin * this.lastDtMs) / 60000;
    this.noiseG = (this.rng() - 0.5) * 2;

    const due = this.queue.filter((q) => q.at <= now);
    this.queue = this.queue.filter((q) => q.at > now);
    for (const q of due) q.run();

    this.serviceCal();
    this.serviceEvents();

    if (this.auto && now >= this.nextActionMs && !this.pending && !this.removalWait && !this.cal &&
        this.queue.length === 0) {
      this.autoStep();
      this.nextActionMs = now + 4500 + this.rng() * 3500;
    }
    if (now - this.lastLogMs >= LOG_INTERVAL_MS) {
      this.lastLogMs = now;
      const raw = this.rawCounts;
      const berat = this.weightValid
        ? `berat=${(this.weightG / 1000).toFixed(3)} kg, noise_pp=${(this.stable ? 0.002 : 0.04).toFixed(3)} kg, `
        : 'berat=belum valid, ';
      this.line(`[SENSOR] raw=${raw}, sampel=10/10, ${berat}stabil=${this.stable ? 'ya' : 'tidak'}, ` +
        `scan_pending=${this.pending ? 'ya' : 'tidak'}`);
    }
    if (now - this.lastTxMs >= TX_INTERVAL_MS) {
      this.lastTxMs = now;
      this.payload('TELEMETRY');
    }
  }

  serviceEvents() {
    if (this.pending && this.now - this.pending.at >= TAG_TIMEOUT_MS) {
      this.payload('TAG_TIMEOUT', this.pending.uid);
      this.pending = null;
      this.line('[RFID] Waktu habis; tidak ada perubahan berat stabil yang cocok.');
    }
    if (this.removalWait && this.now - this.removalWait.at >= TAG_TIMEOUT_MS) {
      this.line('[RFID] Waktu habis; barang yang diangkat tidak discan.');
      this.closeRemovalWait();
    }
    if (!this.stable) return;
    // Tanpa noise agar event demo tidak bergantung pada acak.
    const w = this.cleanWeightG;
    if (this.baselineG === null) {
      this.baselineG = w;
      this.line('[SISTEM] Berat acuan siap. Scan satu tag, lalu ubah beban.');
      return;
    }
    if (this.calLoadOnPlatform && !this.pending) {
      this.baselineG = w;
      if (Math.abs(w) < THRESHOLD_G) this.calLoadOnPlatform = false;
      return;
    }
    const reference = this.pending ? this.pending.referenceG : this.baselineG;
    const delta = w - reference;
    if (Math.abs(delta) < THRESHOLD_G) {
      if (!this.pending && !this.removalWait) {
        this.baselineG = w;   // Versi sederhana trackDrift().
        if (this.driftGPerMin !== 0) this.autoZero(w);
        if (this.items.length && Math.abs(w) < THRESHOLD_G) this.sweepEmpty();
      }
      return;
    }
    const savedNoise = this.noiseG;
    this.noiseG = 0;
    if (this.pending) {
      const uid = this.pending.uid;
      if (delta > 0) {
        this.line(`\n*** [ITEM_ADDED] UID=${uid} | bertambah=${(delta / 1000).toFixed(3)} kg | ` +
          `total=${(w / 1000).toFixed(3)} kg ***`);
        this.payload('ITEM_ADDED', uid, delta, 'scan_before');
        this.listAdd(uid, delta);
      } else {
        this.itemRemoved(uid, delta, 'scan_before');
      }
      this.pending = null;
    } else {
      if (this.removalWait) this.closeRemovalWait();   // Perubahan baru menutup penurunan sebelumnya.
      if (delta < 0) this.handleDrop(delta);
      else this.handleRise(delta);
    }
    this.noiseG = savedNoise;
    this.baselineG = w;
  }

  // Geser titik nol maksimal 1 g/detik saat platform praktis kosong, seperti
  // auto-zero di trackDrift() firmware. Berat acuan ikut digeser agar delta tetap.
  autoZero(w) {
    if (Math.abs(w) > AUTO_ZERO_BAND_G || Math.abs(this.baselineG) > AUTO_ZERO_BAND_G) return;
    const maxStep = (DRIFT_TRACK_G_PER_S * Math.min(this.lastDtMs, DRIFT_TRACK_MAX_DT_MS)) / 1000;
    const step = Math.max(-maxStep, Math.min(maxStep, w));
    this.zeroG += step;
    this.baselineG -= step;
  }
}

// Pembungkus sebagai sumber data dengan antarmuka yang sama seperti SerialSource.
export class DemoSource {
  constructor({ onData, onStatus, products, auto = true, driftGPerMin = 0 }) {
    this.name = 'demo';
    this.onData = onData;
    this.onStatus = onStatus;
    this.products = products;
    this.auto = auto;
    this.driftGPerMin = driftGPerMin;
    this.timer = null;
    this.firmware = null;
  }

  start() {
    const t0 = performance.now();
    this.firmware = new DemoFirmware({
      emit: this.onData, products: this.products, auto: this.auto, startMs: t0,
      driftGPerMin: this.driftGPerMin,
    });
    this.timer = setInterval(() => this.firmware.advance(performance.now()), 100);
    this.onStatus('connected', 'Simulator firmware di browser');
  }

  setAuto(on) {
    this.auto = on;
    if (this.firmware) {
      this.firmware.auto = on;
      this.firmware.nextActionMs = performance.now() + 800;
    }
  }

  // Drift titik nol untuk mencoba sesi uji drift tanpa hardware.
  setDrift(gPerMin) {
    this.driftGPerMin = gPerMin;
    if (this.firmware) this.firmware.driftGPerMin = gPerMin;
  }

  async send(command) {
    this.firmware?.command(command);
  }

  async stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.firmware = null;
    this.onStatus('disconnected', 'Demo dihentikan.');
  }
}
