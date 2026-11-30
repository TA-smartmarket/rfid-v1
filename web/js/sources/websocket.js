// Sumber data: WebSocket (ESP utama nanti, atau tools/bridge.mjs).
// Satu pesan boleh berisi satu atau beberapa baris; format sama dengan Serial.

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
  }

  start() {
    this.stopped = false;
    this.connect();
  }

  connect() {
    this.onStatus('connecting', this.url);
    let ws;
    try {
      ws = new WebSocket(this.url);
    } catch (err) {
      this.onStatus('error', `URL tidak sah: ${err.message}`);
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.retryMs = 1000;
      this.onStatus('connected', this.url);
    };
    ws.onmessage = (event) => {
      const text = typeof event.data === 'string' ? event.data : '';
      if (text) this.onData(text.endsWith('\n') ? text : `${text}\n`);
    };
    ws.onclose = () => {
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
    this.ws?.close();
    this.ws = null;
    this.onStatus('disconnected', 'Diputus.');
  }
}
