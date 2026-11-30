// Simulator firmware ESP32 sensor untuk mencoba web tanpa hardware.
// Mencetak baris persis seperti src/main.cpp: payload JSON, log [SENSOR], dan pesan lain.
// Logika event (stabil, ambang 20 g, timeout 10 dtk, busy) meniru serviceWeightEvents().

const DEVICE_ID = 'TROLLEY_SENSOR_01';
const THRESHOLD_G = 20;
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

const f1 = (v) => v.toFixed(1);

export class DemoFirmware {
  // driftGPerMin: pergeseran titik nol load cell (g/menit), mis. karena aliran udara.
  // Bawaan 0 menghasilkan keluaran yang sama persis dengan simulator sebelumnya.
  constructor({ emit, products = [], rng = Math.random, auto = true, startMs = 0, driftGPerMin = 0 }) {
    this.emit = emit;               // (text) => void, teks berakhiran \n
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
    this.boot();
  }

  line(text) {
    this.emit(`${text}\n`);
  }

  boot() {
    this.line('');
    this.line('SMART MARKET - RC522 + HX711 - satu ESP32');
    this.line('Seluruh TX/RX server pada versi ini adalah SIMULASI.');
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

  payload(event, uid = null, delta = null) {
    this.seq += 1;
    const w = this.weightValid ? f1(this.weightG) : 'null';
    const d = delta !== null && this.weightValid ? f1(delta) : 'null';
    const u = uid ? `"${uid}"` : 'null';
    this.line('[TX-SIMULASI] Data sudah ditransfer ke ESP utama (SIMULASI; hanya Serial Monitor).');
    this.line(`{"device_id":"${DEVICE_ID}","seq":${this.seq},"uptime_ms":${this.uptime},` +
      `"event":"${event}","uid":${u},"weight_g":${w},"delta_g":${d},` +
      `"stable":${this.stable},"calibrated":${this.calibrated},"tared":${this.tared},` +
      '"hx711_online":true,"simulated":true,"delivered":false,"transport":"serial_placeholder"}');
  }

  changeLoad(deltaG) {
    this.loadG += deltaG;
    this.lastChangeMs = this.now;
  }

  // ---- Aksi fisik (dipakai skenario otomatis dan tombol demo) ----

  scan(uid) {
    this.line(`\n*** [RFID TERBACA] UID=${uid} ***`);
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
    const grams = product.weight_g * (0.97 + this.rng() * 0.06);
    if (this.scan(product.uid)) {
      this.later(1200, () => {
        this.cart.set(product.uid, grams);
        this.changeLoad(grams);
      });
    }
    return product.uid;
  }

  scenarioRemove(uid = [...this.cart.keys()][Math.floor(this.rng() * this.cart.size)]) {
    if (!uid || !this.cart.has(uid)) return null;
    if (this.scan(uid)) {
      this.later(1200, () => {
        this.changeLoad(-this.cart.get(uid));
        this.cart.delete(uid);
      });
    }
    return uid;
  }

  scenarioUnpaired() {
    if (this.looseG > 0) {
      this.changeLoad(-this.looseG);
      this.looseG = 0;
    } else {
      this.looseG = 60 + Math.round(this.rng() * 150);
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
    if (this.cart.size > 0 && (r < 0.25 || this.cart.size >= 10)) this.scenarioRemove();
    else if (r < 0.32) this.scenarioUnpaired();
    else if (r < 0.38) this.scenarioTimeout();
    else this.scenarioAdd();
  }

  reboot() {
    this.bootMs = this.now;
    this.seq = 0;
    this.tared = false;
    this.pending = null;
    this.baselineG = null;
    this.boot();
  }

  // ---- Perintah serial, meniru handleCommand() ----

  command(rawText) {
    const text = rawText.trim();
    if (!text) return;
    if (text.startsWith('RX ')) {
      const cmd = text.slice(3).trim();
      this.line(`[RX-SIMULASI] Perintah ESP utama: ${cmd} (input Serial Monitor).`);
      this.handle(cmd, true);
    } else {
      this.handle(text, false);
    }
  }

  handle(cmd, fromServer) {
    if (cmd === 'STATUS' || cmd === 'GET_STATUS') {
      this.payload('STATUS');
    } else if (cmd === 'PING') {
      this.payload('PONG');
    } else if (cmd === 'HELP' && !fromServer) {
      this.line('HELP | STATUS | TARE | CAL <berat_gram>');
      this.line('RX PING | RX GET_STATUS | RX TARE');
      this.line('[DEMO] Tambahan simulator: DEMO_REBOOT');
    } else if (cmd === 'TARE') {
      if (this.pending || this.now - this.lastChangeMs < STABLE_AFTER_MS) {
        this.line('\n*** [TARE DITOLAK] Tunggu sampel penuh, berat diam, dan scan selesai. ***');
        return;
      }
      this.tareG = this.loadG + this.driftG;
      this.zeroG = 0;
      this.tared = true;
      this.baselineG = null;
      this.lastChangeMs = this.now;
      this.line(`\n*** [TARE OK] Offset=${this.rawCounts} counts. Tunggu pembacaan stabil lagi. ***`);
      this.payload('TARE_OK');
    } else if (cmd.startsWith('CAL ') && !fromServer) {
      const g = Number(cmd.slice(4));
      if (!Number.isFinite(g) || g <= 0 || !this.tared || this.pending) {
        this.line('\n*** [CAL DITOLAK] TARE saat kosong, taruh beban diketahui, tunggu diam, lalu ketik contoh: CAL 174 ***');
        return;
      }
      this.calibrated = true;
      this.lastChangeMs = this.now;
      this.line(`\n*** [CAL OK] Faktor=${FACTOR.toFixed(6)} counts/g; tersimpan=ya ***`);
      this.payload('CALIBRATION_OK');
    } else if (cmd === 'DEMO_REBOOT' && !fromServer) {
      this.reboot();
    } else {
      this.line('[CMD] Perintah tidak dikenal. Ketik HELP.');
    }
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

    this.serviceEvents();

    if (this.auto && now >= this.nextActionMs && !this.pending && this.queue.length === 0) {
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
    if (!this.stable) return;
    // Tanpa noise agar event demo tidak bergantung pada acak.
    const w = this.cleanWeightG;
    if (this.baselineG === null) {
      this.baselineG = w;
      this.line('[SISTEM] Berat acuan siap. Scan satu tag, lalu ubah beban.');
      return;
    }
    const reference = this.pending ? this.pending.referenceG : this.baselineG;
    const delta = w - reference;
    if (Math.abs(delta) < THRESHOLD_G) {
      if (!this.pending) {
        this.baselineG = w;   // Versi sederhana trackDrift().
        if (this.driftGPerMin !== 0) this.autoZero(w);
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
      }
      this.payload(delta > 0 ? 'ITEM_ADDED' : 'ITEM_REMOVED', uid, delta);
      this.pending = null;
    } else {
      this.payload('WEIGHT_CHANGED_UNPAIRED', null, delta);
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
