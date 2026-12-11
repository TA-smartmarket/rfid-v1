// Meneruskan keluaran serial ESP32 sensor ke Node-RED lewat HTTP POST.
// Dipakai bridge.mjs dengan opsi --nodered <url>. Flow penerimanya ada di
// web/nodered/smart-market-sensor.json (endpoint POST /smart-market/sensor).
//
// Body yang dikirim: { source, items: [item, ...] }
//   source: 'serial:COM5' | 'demo'
//   item:   { kind: 'sensor',  ts, sensor }    hasil parseSensorLine(), berat dalam gram
//           { kind: 'payload', ts, data }      payload JSON firmware (docs/firmware.md bagian 4)
//           { kind: 'boot',    ts }            banner boot (ESP32 restart)
//           { kind: 'catalog', ts, data }      { UID: { name, price, weight_g } } dari catalog.json
// ts adalah Date.now() laptop bridge saat baris diterima.

import { parseLine } from '../../js/protocol.js';

export const NODERED_PATH = '/smart-market/sensor';
const BATCH_MAX = 100;
const QUEUE_MAX = 500;
const RETRY_MS = 3000;
const TIMEOUT_MS = 5000;

// URL tanpa path (mis. https://host) dilengkapi dengan endpoint bawaan flow.
export function noderedUrl(input) {
  const url = new URL(input);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`URL Node-RED harus http(s): ${input}`);
  }
  if (url.pathname === '/' || url.pathname === '') url.pathname = NODERED_PATH;
  return url.href;
}

// Satu baris serial menjadi item untuk Node-RED; null untuk baris yang tidak dikirim
// (log manusia seperti [TX-SIMULASI], JSON rusak, baris kosong).
export function toNoderedItem(line, ts) {
  const r = parseLine(line);
  if (r.kind === 'payload') return { kind: 'payload', ts, data: r.payload };
  if (r.kind === 'sensor') return { kind: 'sensor', ts, sensor: r.sensor };
  if (r.kind === 'boot') return { kind: 'boot', ts };
  return null;
}

export function catalogItem(catalog, ts) {
  const data = {};
  for (const [uid, e] of catalog) {
    data[uid] = { name: e.name, price: e.price ?? null, weight_g: e.weight_g ?? null };
  }
  return { kind: 'catalog', ts, data };
}

export function createNoderedForwarder({
  url,
  source,
  fetchFn = globalThis.fetch,
  now = Date.now,
  log = (m) => console.log(m),
}) {
  let queue = [];
  let sending = false;
  let failing = false;
  let retryAt = 0;
  let sent = 0;
  let dropped = 0;

  // Saat antrean penuh (Node-RED tidak bisa dihubungi), sampel [SENSOR] terlama
  // dibuang lebih dulu supaya event barang masuk/keluar bertahan selama mungkin.
  function trim() {
    while (queue.length > QUEUE_MAX) {
      const i = queue.findIndex((x) => x.kind === 'sensor');
      queue.splice(i >= 0 ? i : 0, 1);
      dropped++;
    }
  }

  function push(item) {
    if (!item) return;
    queue.push(item);
    trim();
  }

  async function flush() {
    if (sending || queue.length === 0 || now() < retryAt) return;
    sending = true;
    // Batch dikeluarkan dari antrean dulu; push() selama request tidak menggesernya.
    const batch = queue.splice(0, BATCH_MAX);
    try {
      const res = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ source, items: batch }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await res.arrayBuffer().catch(() => {});
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      sent += batch.length;
      if (failing) log(`[nodered] Tersambung lagi; ${queue.length} item tersisa di antrean.`);
      failing = false;
    } catch (e) {
      queue = batch.concat(queue);
      trim();
      retryAt = now() + RETRY_MS;
      if (!failing) {
        log(`[nodered] Gagal kirim ke ${url}: ${e.message}. Coba lagi tiap ${RETRY_MS / 1000} dtk; data diantrekan.`);
      }
      failing = true;
    } finally {
      sending = false;
    }
  }

  return {
    push,
    flush,
    stats: () => ({ queued: queue.length, sent, dropped, failing }),
  };
}
