// Parser keluaran Serial firmware ESP32 sensor (lihat docs/firmware.md bagian 4).
// Murni: tanpa DOM, bisa dites dengan node --test.

export const KNOWN_EVENTS = new Set([
  'RFID_SCAN', 'RFID_SCAN_UNVERIFIED', 'RFID_BUSY', 'RFID_INVALID', 'RFID_OFFLINE',
  'ITEM_ADDED', 'ITEM_REMOVED', 'WEIGHT_CHANGED_UNPAIRED', 'TAG_TIMEOUT', 'REMOVAL_SCAN_NEEDED',
  'HX711_TIMEOUT', 'HX711_SATURATION',
  'TELEMETRY', 'STATUS', 'PONG', 'TARE_OK', 'CALIBRATION_OK',
  'CAL_STARTED', 'CAL_ZERO_OK', 'CAL_LOAD_OK', 'CAL_ABORTED',
]);

const MAX_LINE = 2048;  // Baris lebih panjang dianggap sampah (mis. baud salah).

// Memotong aliran teks menjadi baris utuh; potongan terakhir disimpan.
export class LineSplitter {
  constructor() {
    this.buffer = '';
  }

  push(chunk) {
    this.buffer += chunk;
    const lines = [];
    let index;
    while ((index = this.buffer.search(/\r\n|\r|\n/)) >= 0) {
      const sep = this.buffer[index] === '\r' && this.buffer[index + 1] === '\n' ? 2 : 1;
      // "\r" di akhir chunk bisa jadi awal "\r\n"; tunggu chunk berikutnya.
      if (this.buffer[index] === '\r' && index === this.buffer.length - 1) break;
      lines.push(this.buffer.slice(0, index));
      this.buffer = this.buffer.slice(index + sep);
    }
    if (this.buffer.length > MAX_LINE) {
      lines.push(this.buffer);
      this.buffer = '';
    }
    return lines;
  }

  flush() {
    const rest = this.buffer;
    this.buffer = '';
    return rest ? [rest] : [];
  }
}

// Cara pencocokan barang masuk/keluar (field match). Log firmware lama tidak memilikinya.
export const MATCH_VALUES = new Set(['scan_before', 'scan_after', 'weight', 'empty']);

const isNullableNumber = (v) => v === null || (typeof v === 'number' && Number.isFinite(v));
const isNullableString = (v) => v === null || typeof v === 'string';

// Mengembalikan pesan kesalahan, atau null jika payload sah.
export function validatePayload(p) {
  if (p === null || typeof p !== 'object' || Array.isArray(p)) return 'bukan objek';
  if (typeof p.device_id !== 'string' || p.device_id === '') return 'device_id tidak ada';
  if (typeof p.event !== 'string' || p.event === '') return 'event tidak ada';
  if (!Number.isInteger(p.seq) || p.seq < 0) return 'seq tidak sah';
  if (!isNullableString(p.uid ?? null)) return 'uid tidak sah';
  if (p.uid && !/^[0-9A-F]{2,20}$/i.test(p.uid)) return 'format uid tidak sah';
  if (!isNullableNumber(p.weight_g ?? null)) return 'weight_g tidak sah';
  if (!isNullableNumber(p.delta_g ?? null)) return 'delta_g tidak sah';
  if (p.match !== undefined && p.match !== null && !MATCH_VALUES.has(p.match)) return 'match tidak sah';
  if (p.boot_id !== undefined && !/^[0-9A-F]{8}$/i.test(p.boot_id)) return 'boot_id tidak sah';
  if ((p.event === 'ITEM_ADDED' || p.event === 'ITEM_REMOVED') &&
      (!p.uid || typeof p.delta_g !== 'number')) {
    return `${p.event} tanpa uid/delta_g`;
  }
  return null;
}

// uptime_ms yang mundur lebih dari 1 detik berarti ESP32 restart. Toleransi 1 detik
// menampung payload yang tiba sedikit tidak berurutan.
const REBOOT_UPTIME_SLACK_MS = 1000;

export function detectUptimeRollback(prevUptimeMs, uptimeMs) {
  if (!Number.isFinite(prevUptimeMs) || !Number.isFinite(uptimeMs)) return false;
  return uptimeMs + REBOOT_UPTIME_SLACK_MS < prevUptimeMs;
}

// *** [CAL OK] Faktor=-483.690000 counts/g; tersimpan=ya ***
const CAL_OK_RE = /\[CAL OK\] Faktor=(-?\d+(?:\.\d+)?) counts\/g/;

// Faktor counts/g dari log CAL firmware, atau null untuk baris lain.
export function parseCalibrationFactor(line) {
  const m = CAL_OK_RE.exec(line);
  return m ? Number(m[1]) : null;
}

// [SENSOR] raw=227589, sampel=10/10, berat=0.012 kg, noise_pp=0.001 kg, stabil=ya, scan_pending=tidak
const SENSOR_RE = /^\[SENSOR\]/;

export function parseSensorLine(line) {
  if (!SENSOR_RE.test(line)) return null;
  const raw = /raw=(-?\d+)/.exec(line);
  const weight = /berat=(-?\d+(?:\.\d+)?) kg/.exec(line);
  const noise = /noise_pp=(-?\d+(?:\.\d+)?) kg/.exec(line);
  const stable = /stabil=(ya|tidak)/.exec(line);
  const pending = /scan_pending=(ya|tidak)/.exec(line);
  return {
    raw: raw ? Number(raw[1]) : null,
    weightG: weight ? Math.round(Number(weight[1]) * 1000 * 10) / 10 : null,
    noiseG: noise ? Math.round(Number(noise[1]) * 1000 * 10) / 10 : null,
    stable: stable ? stable[1] === 'ya' : false,
    scanPending: pending ? pending[1] === 'ya' : false,
  };
}

// Klasifikasi satu baris keluaran serial.
//   { kind: 'payload', payload }
//   { kind: 'sensor', sensor }
//   { kind: 'boot' }              banner firmware sesudah reset
//   { kind: 'invalid', error, line }
//   { kind: 'log', line }
export function parseLine(rawLine) {
  const line = rawLine.trim();
  if (line === '') return { kind: 'empty' };
  if (line.startsWith('{')) {
    let payload;
    try {
      payload = JSON.parse(line);
    } catch {
      return { kind: 'invalid', error: 'JSON rusak', line };
    }
    const error = validatePayload(payload);
    if (error) return { kind: 'invalid', error, line };
    return { kind: 'payload', payload };
  }
  const sensor = parseSensorLine(line);
  if (sensor) return { kind: 'sensor', sensor, line };
  if (line.startsWith('SMART MARKET')) return { kind: 'boot', line };
  return { kind: 'log', line };
}
