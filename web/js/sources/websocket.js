// Sumber data: WebSocket (ESP utama nanti, atau tools/bridge.mjs).
// Satu pesan boleh berisi satu atau beberapa baris; format sama dengan Serial.

// Jabat tangan yang menggantung (jaringan seluler) diputus lalu diulang.
const HANDSHAKE_TIMEOUT_MS = 8000;

export class WebSocketSource {
  constructor({ url, onData, onStatus }) {
    this.name = 'websocket';
    this.url = url;
    this.onData = onData;
    this.onStatus = onStatus;
    this.ws = null;
    this.stopped = false;
    this.retryMs = 1000;
    this.retryTimer = null;
    // Ponsel dibuka lagi atau internet kembali: langsung sambung, tidak menunggu jeda coba ulang (sampai 15 detik).
    this.wake = () => {
      if (this.stopped || this.retryTimer === null || globalThis.document?.visibilityState === 'hidden') return;
      clearTimeout(this.retryTimer);
      this.retryMs = 1000;
      this.connect();
    };
  }

  start() {
    this.stopped = false;
    globalThis.document?.addEventListener('visibilitychange', this.wake);
    globalThis.addEventListener?.('online', this.wake);
    this.connect();
  }

  connect() {
    this.retryTimer = null;
    this.onStatus('connecting', this.url);
    let ws;
    try {
      ws = new WebSocket(this.url);
    } catch (err) {
      this.onStatus('error', `URL tidak sah: ${err.message}`);
      return;
    }
    this.ws = ws;
    const handshake = setTimeout(() => ws.close(), HANDSHAKE_TIMEOUT_MS);
    ws.onopen = () => {
      clearTimeout(handshake);
      this.retryMs = 1000;
      this.onStatus('connected', this.url);
    };
    ws.onmessage = (event) => {
      const text = typeof event.data === 'string' ? event.data : '';
      if (text) this.onData(text.endsWith('\n') ? text : `${text}\n`);
    };
    ws.onclose = () => {
      clearTimeout(handshake);
      this.ws = null;
      if (this.stopped) return;
      this.onStatus('connecting', `Terputus; coba lagi dalam ${Math.round(this.retryMs / 1000)} dtk`);
      this.retryTimer = setTimeout(() => this.connect(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 15000);
    };
    ws.onerror = () => { /* onclose menyusul */ };
  }

  async send(command) {
    if (this.ws?.readyState !== WebSocket.OPEN) throw new Error('WebSocket belum terhubung.');
    this.ws.send(command);
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    globalThis.document?.removeEventListener('visibilitychange', this.wake);
    globalThis.removeEventListener?.('online', this.wake);
    this.ws?.close();
    this.ws = null;
    this.onStatus('disconnected', 'Diputus.');
  }
}
