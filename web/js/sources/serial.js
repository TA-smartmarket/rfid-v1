// Sumber data: port USB ESP32 lewat Web Serial API (Chrome/Edge, localhost/HTTPS).
// Antarmuka sumber: { name, start(), send(cmd), stop() } + callback onData/onStatus.

export const serialSupported = () => typeof navigator !== 'undefined' && 'serial' in navigator;

export class SerialSource {
  constructor({ onData, onStatus, baudRate = 115200, avoidReset = true }) {
    this.name = 'serial';
    this.onData = onData;
    this.onStatus = onStatus;
    this.baudRate = baudRate;
    this.avoidReset = avoidReset;
    this.port = null;
    this.reader = null;
    this.readDone = null;
    this.stopping = false;
    this.handleDisconnect = (event) => {
      if (event.target === this.port) {
        this.onStatus('disconnected', 'Kabel USB dicabut / port hilang.');
        this.cleanup();
      }
    };
  }

  // reuseGranted: pakai port yang izinnya sudah diberikan (tanpa dialog).
  async start({ reuseGranted = false } = {}) {
    if (!serialSupported()) throw new Error('Browser ini tidak mendukung Web Serial. Pakai Chrome/Edge desktop.');
    this.onStatus('connecting', 'Memilih port…');
    if (reuseGranted) {
      const ports = await navigator.serial.getPorts();
      if (ports.length === 0) throw new Error('Belum ada port yang pernah diizinkan.');
      this.port = ports[0];
    } else {
      this.port = await navigator.serial.requestPort();
    }
    try {
      await this.port.open({ baudRate: this.baudRate, bufferSize: 16384 });
    } catch (err) {
      this.port = null;
      // Port COM hanya bisa dibuka satu aplikasi. Dua pemegang yang paling sering: bridge dan Serial Monitor.
      throw new Error(`Port tidak bisa dibuka (${err.message.replace(/\.$/, '')}). Biasanya port sedang dipakai aplikasi lain:\n` +
        '· bridge.mjs masih berjalan → jangan pakai tombol Serial; buka http://localhost:8787/?ws=auto atau klik WebSocket\n' +
        '· Serial Monitor PlatformIO/Arduino masih terbuka → tutup, lalu coba lagi');
    }
    if (this.avoidReset) {
      // Rangkaian auto-reset DevKit menarik EN ke LOW saat RTS=1 dan DTR=0.
      // Driver bisa mengubah dua sinyal satu per satu, jadi lewati keadaan itu:
      // lepas RTS dulu (DTR tetap 1), baru lepas DTR.
      try {
        await this.port.setSignals({ dataTerminalReady: true, requestToSend: false });
        await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
      } catch { /* Tidak semua driver mendukung. */ }
    }
    navigator.serial.addEventListener('disconnect', this.handleDisconnect);
    this.stopping = false;
    const info = this.port.getInfo?.() ?? {};
    const vid = info.usbVendorId ? `VID ${info.usbVendorId.toString(16).padStart(4, '0')}` : 'port';
    this.onStatus('connected', `${vid} @ ${this.baudRate} baud`);
    this.readDone = this.readLoop();
  }

  async readLoop() {
    // Error non-fatal (framing/parity/break, mis. log bootloader 74880 baud saat
    // ESP32 reboot) mengganti port.readable dengan stream baru: baca lagi.
    while (this.port?.readable && !this.stopping) {
      const decoder = new TextDecoderStream();
      const piped = this.port.readable.pipeTo(decoder.writable).catch(() => {});
      this.reader = decoder.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          if (value) this.onData(value);
        }
      } catch (err) {
        if (!this.stopping) this.onData(`\n[WEB] Gangguan serial non-fatal (${err.name}); lanjut membaca.\n`);
      } finally {
        this.reader.releaseLock();
        this.reader = null;
        await piped;
      }
    }
    if (!this.stopping && this.port) {
      this.onStatus('error', 'Port tidak bisa dibaca lagi. Sambungkan ulang.');
      await this.cleanup();
    }
  }

  async send(command) {
    if (!this.port?.writable) throw new Error('Serial belum terhubung.');
    const writer = this.port.writable.getWriter();
    try {
      await writer.write(new TextEncoder().encode(`${command}\n`));
    } finally {
      writer.releaseLock();
    }
  }

  async stop() {
    this.stopping = true;
    try {
      await this.reader?.cancel();
    } catch { /* abaikan */ }
    await this.readDone;
    await this.cleanup();
    this.onStatus('disconnected', 'Diputus.');
  }

  async cleanup() {
    navigator.serial?.removeEventListener('disconnect', this.handleDisconnect);
    const port = this.port;
    this.port = null;
    try {
      await port?.close();
    } catch { /* sudah tertutup */ }
  }
}
