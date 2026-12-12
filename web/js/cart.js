// State troli yang direkonstruksi dari event firmware.
// Firmware tidak menyimpan isi keranjang, jadi sumber kebenarannya ada di sini.
// Murni: waktu lokal (`now`) dioper dari luar agar bisa dites.

import { detectUptimeRollback } from './protocol.js';

export const CHANGE_THRESHOLD_G = 20;   // Sama dengan firmware.
export const TAG_TIMEOUT_MS = 10000;    // Sama dengan firmware.
export const MATCH_TOLERANCE_G = 10;    // Sama dengan firmware: max(10 g, 4% berat masuk).
export const MATCH_TOLERANCE_PCT = 0.04;
const PENDING_GRACE_MS = 2500;          // Cadangan jika TAG_TIMEOUT tidak sampai.

// Selisih berat keluar terhadap berat masuk yang masih dianggap barang yang sama.
export function matchTolerance(weightG = 0) {
  return Math.max(MATCH_TOLERANCE_G, MATCH_TOLERANCE_PCT * Math.abs(weightG));
}

// Cara firmware memasangkan barang keluar (field match).
const MATCH_LABEL = {
  weight: 'berat cocok', scan_after: 'scan setelah angkat', scan_before: 'scan sebelum angkat',
  empty: 'platform kosong',
};
const matchSuffix = (match) => (MATCH_LABEL[match] ? `, ${MATCH_LABEL[match]}` : '');

function note(level, code, message, extra = {}) {
  return { level, code, message, ...extra };
}

export class TrolleyState {
  constructor(deviceId) {
    this.deviceId = deviceId;
    this.items = new Map();          // uid -> { uid, weightG, addedAt, seq, order }
    this.nextOrder = 1;
    this.pending = null;             // { uid, mode: 'add'|'remove'|'scan-out', startedAt, candidates? }
    this.status = {
      weightG: null, stable: false, calibrated: null, tared: null,
      hxOnline: null, noiseG: null, lastSeq: null, lastUptimeMs: null,
      lastSeenAt: null, simulated: null, transport: null, lastBootId: null,
    };
    this.counters = { unpaired: 0, timeouts: 0, reboots: 0, invalid: 0 };
    this.version = 0;               // Naik setiap state berubah (untuk render).
  }

  get itemList() {
    return [...this.items.values()].sort((a, b) => a.order - b.order);
  }

  get itemsWeightG() {
    let sum = 0;
    for (const item of this.items.values()) sum += item.weightG;
    return sum;
  }

  // Berat terukur dikurangi jumlah berat barang terdaftar.
  // null jika berat belum valid atau belum stabil.
  get discrepancyG() {
    if (this.status.weightG === null || !this.status.stable) return null;
    return this.status.weightG - this.itemsWeightG;
  }

  get hasDiscrepancy() {
    const d = this.discrepancyG;
    return d !== null && Math.abs(d) >= CHANGE_THRESHOLD_G;
  }

  // UID barang di keranjang yang berat masuknya cocok dengan penurunan dropG (positif).
  removalCandidates(dropG) {
    return this.itemList.filter((i) => Math.abs(dropG - i.weightG) <= matchTolerance(i.weightG)).map((i) => i.uid);
  }

  pendingRemaining(now) {
    if (!this.pending) return 0;
    return Math.max(0, TAG_TIMEOUT_MS - (now - this.pending.startedAt));
  }

  markReboot(reason) {
    this.counters.reboots += 1;
    this.pending = null;
    this.status.lastSeq = null;
    this.status.lastUptimeMs = null;
    this.status.tared = false;
    this.status.weightG = null;
    this.status.stable = false;
    this.version += 1;
    return note('warn', 'REBOOT',
      `ESP32 ${this.deviceId} restart (${reason}). Kosongkan platform lalu TARE ulang; ` +
      'isi keranjang di web dipertahankan.');
  }

  // Dari log [SENSOR] tiap 1 detik: berat live di antara TELEMETRY.
  applySensor(sensor, now) {
    this.status.lastSeenAt = now;
    if (sensor.weightG !== null) this.status.weightG = sensor.weightG;
    else this.status.weightG = null;
    this.status.stable = sensor.stable;
    if (sensor.noiseG !== null) this.status.noiseG = sensor.noiseG;
    this.version += 1;
  }

  // Mengembalikan daftar notifikasi untuk log/UI.
  apply(p, now) {
    const notes = [];
    const s = this.status;

    // Firmware MQTT: boot_id berubah = ESP32 restart (lebih andal daripada uptime mundur).
    if (typeof p.boot_id === 'string') {
      if (s.lastBootId !== null && p.boot_id !== s.lastBootId) notes.push(this.markReboot('boot_id berubah'));
      s.lastBootId = p.boot_id;
    }
    if (s.lastUptimeMs !== null && typeof p.uptime_ms === 'number') {
      if (detectUptimeRollback(s.lastUptimeMs, p.uptime_ms)) {
        notes.push(this.markReboot('uptime mundur'));
      } else if (p.seq === s.lastSeq) {
        return [note('info', 'DUPLICATE', `Payload seq ${p.seq} ganda diabaikan.`)];
      }
    }
    if (s.lastSeq !== null && p.seq > s.lastSeq + 1) {
      notes.push(note('warn', 'SEQ_GAP',
        `${p.seq - s.lastSeq - 1} payload terlewat (seq ${s.lastSeq} → ${p.seq}).`));
    }
    s.lastSeq = p.seq;
    if (typeof p.uptime_ms === 'number') s.lastUptimeMs = p.uptime_ms;
    s.lastSeenAt = now;
    s.weightG = p.weight_g ?? null;
    s.stable = Boolean(p.stable);
    if (typeof p.calibrated === 'boolean') s.calibrated = p.calibrated;
    if (typeof p.tared === 'boolean') s.tared = p.tared;
    if (typeof p.hx711_online === 'boolean') s.hxOnline = p.hx711_online;
    if (typeof p.simulated === 'boolean') s.simulated = p.simulated;
    if (typeof p.transport === 'string') s.transport = p.transport;

    const uid = p.uid ?? null;
    switch (p.event) {
      case 'RFID_SCAN': {
        const mode = this.items.has(uid) ? 'remove' : 'add';
        this.pending = { uid, mode, startedAt: now };
        notes.push(note('info', p.event, mode === 'remove'
          ? `Tag ${uid} discan; barang ini ada di keranjang, angkat untuk mengeluarkan.`
          : `Tag ${uid} discan; masukkan barang dalam 10 detik.`, { uid }));
        break;
      }
      case 'RFID_SCAN_UNVERIFIED':
        notes.push(note('warn', p.event,
          `Tag ${uid} terbaca, tetapi berat belum siap (kalibrasi/TARE/stabil).`, { uid }));
        break;
      case 'RFID_BUSY':
        notes.push(note('warn', p.event,
          `Tag ${uid} ditolak: selesaikan scan ${this.pending?.uid ?? 'sebelumnya'} dulu.`, { uid }));
        break;
      case 'RFID_INVALID':
        notes.push(note('warn', p.event,
          `Tag ${uid} ditolak: UID tidak valid sebagai identitas barang (alasan di Konsol).`, { uid }));
        break;
      case 'RFID_OFFLINE':
        notes.push(note('error', p.event, 'RC522 tidak merespons. Cek kabel reader RFID.'));
        break;
      case 'TAG_TIMEOUT':
        this.counters.timeouts += 1;
        this.pending = null;
        notes.push(note('warn', p.event, `Scan ${uid} kedaluwarsa tanpa perubahan berat.`, { uid }));
        break;
      case 'ITEM_ADDED': {
        this.pending = null;
        const existing = this.items.get(uid);
        if (existing) {
          notes.push(note('warn', 'DUPLICATE_UID',
            `UID ${uid} sudah ada di keranjang. Mungkin barang sebelumnya keluar tanpa scan; ` +
            'berat diperbarui.', { uid }));
          existing.weightG = p.delta_g;
          existing.seq = p.seq;
        } else {
          this.items.set(uid, {
            uid, weightG: p.delta_g, addedAt: now, seq: p.seq, order: this.nextOrder++,
          });
          notes.push(note('success', p.event, `Masuk: ${uid} (+${p.delta_g.toFixed(1)} g).`, { uid }));
        }
        break;
      }
      case 'ITEM_REMOVED': {
        this.pending = null;
        const item = this.items.get(uid);
        const removedG = Math.abs(p.delta_g);
        if (!item) {
          notes.push(note('warn', 'REMOVED_UNKNOWN',
            `Keluar: ${uid} (−${removedG.toFixed(1)} g${matchSuffix(p.match)}), ` +
            'tetapi UID ini tidak tercatat di keranjang.', { uid }));
          break;
        }
        this.items.delete(uid);
        notes.push(note('success', p.event,
          `Keluar: ${uid} (−${removedG.toFixed(1)} g${matchSuffix(p.match)}).`, { uid, match: p.match ?? null }));
        // match "empty": delta = berat masuk (platform kosong), jadi tidak pernah selisih.
        if (Math.abs(removedG - item.weightG) > matchTolerance(item.weightG)) {
          notes.push(note('warn', 'REMOVED_MISMATCH',
            `Berat keluar ${removedG.toFixed(1)} g beda dari saat masuk ${item.weightG.toFixed(1)} g. ` +
            'Mungkin barang lain ikut terangkat.', { uid }));
        }
        break;
      }
      case 'REMOVAL_SCAN_NEEDED': {
        const dropG = Math.abs(p.delta_g ?? 0);
        const candidates = this.removalCandidates(dropG);
        this.pending = { uid: null, mode: 'scan-out', startedAt: now, deltaG: p.delta_g ?? null, candidates };
        notes.push(note('warn', p.event,
          `Berat turun ${dropG.toFixed(1)} g; cocok dengan ${candidates.length} barang` +
          `${candidates.length ? `: ${candidates.join(', ')}` : ''}. Scan barang yang barusan diangkat.`,
          { candidates }));
        break;
      }
      case 'WEIGHT_CHANGED_UNPAIRED':
        if (this.pending?.mode === 'scan-out') this.pending = null;
        this.counters.unpaired += 1;
        notes.push(note('error', p.event,
          `Berat berubah ${p.delta_g > 0 ? '+' : ''}${(p.delta_g ?? 0).toFixed(1)} g tanpa scan tag.`));
        break;
      case 'HX711_TIMEOUT':
      case 'HX711_SATURATION':
        this.pending = null;
        notes.push(note('error', p.event, p.event === 'HX711_TIMEOUT'
          ? 'HX711 tidak mengirim sampel. Cek kabel, lalu TARE ulang.'
          : 'HX711 saturasi. Cek wiring/beban, lalu TARE ulang.'));
        break;
      case 'TARE_OK':
        notes.push(note('success', p.event, 'TARE berhasil. Tunggu berat stabil.'));
        break;
      case 'CALIBRATION_OK':
        notes.push(note('success', p.event, 'Kalibrasi berhasil disimpan.'));
        break;
      case 'PONG':
        notes.push(note('info', p.event, 'PONG diterima.'));
        break;
      case 'TELEMETRY':
      case 'STATUS':
        break;
      default:
        notes.push(note('info', 'UNKNOWN_EVENT', `Event tidak dikenal: ${p.event}`));
    }
    this.version += 1;
    return notes;
  }

  // Cadangan jika TAG_TIMEOUT hilang (mis. port terputus).
  tick(now) {
    if (this.pending && now - this.pending.startedAt > TAG_TIMEOUT_MS + PENDING_GRACE_MS) {
      const { uid, mode } = this.pending;
      this.pending = null;
      this.version += 1;
      if (mode === 'scan-out') {
        return [note('warn', 'PENDING_EXPIRED', 'Permintaan scan barang keluar dianggap selesai tanpa event.')];
      }
      return [note('warn', 'PENDING_EXPIRED', `Scan ${uid} dianggap selesai tanpa event.`, { uid })];
    }
    return [];
  }

  removeManually(uid) {
    if (!this.items.delete(uid)) return [];
    this.version += 1;
    return [note('info', 'MANUAL_REMOVE', `${uid} dihapus manual dari keranjang web.`, { uid })];
  }

  clear() {
    this.items.clear();
    this.pending = null;
    this.nextOrder = 1;
    this.version += 1;
  }

  toJSON() {
    return { deviceId: this.deviceId, items: this.itemList, nextOrder: this.nextOrder };
  }

  static fromJSON(data) {
    const t = new TrolleyState(data.deviceId);
    for (const item of data.items ?? []) {
      if (typeof item?.uid !== 'string' || !Number.isFinite(item.weightG)) continue;
      t.items.set(item.uid, {
        uid: item.uid, weightG: item.weightG, addedAt: item.addedAt ?? 0,
        seq: item.seq ?? null, order: item.order ?? t.nextOrder,
      });
      t.nextOrder = Math.max(t.nextOrder, (item.order ?? 0) + 1);
    }
    if (Number.isInteger(data.nextOrder)) t.nextOrder = Math.max(t.nextOrder, data.nextOrder);
    return t;
  }
}

// Beberapa troli dibedakan dengan device_id.
export class TrolleyStore {
  constructor() {
    this.trolleys = new Map();
    this.activeId = null;
    this.lastDeviceId = null;  // Tujuan log [SENSOR] yang tidak membawa device_id.
  }

  get(deviceId) {
    let t = this.trolleys.get(deviceId);
    if (!t) {
      t = new TrolleyState(deviceId);
      this.trolleys.set(deviceId, t);
      if (this.activeId === null) this.activeId = deviceId;
    }
    return t;
  }

  get active() {
    return this.activeId === null ? null : this.trolleys.get(this.activeId) ?? null;
  }

  applyPayload(p, now) {
    this.lastDeviceId = p.device_id;
    const t = this.get(p.device_id);
    return t.apply(p, now).map((n) => ({ ...n, deviceId: p.device_id }));
  }

  applySensor(sensor, now) {
    if (this.lastDeviceId === null) return;
    this.get(this.lastDeviceId).applySensor(sensor, now);
  }

  markBoot() {
    if (this.lastDeviceId === null) return [];
    const n = this.get(this.lastDeviceId).markReboot('banner boot');
    return [{ ...n, deviceId: this.lastDeviceId }];
  }

  tick(now) {
    const notes = [];
    for (const t of this.trolleys.values()) {
      for (const n of t.tick(now)) notes.push({ ...n, deviceId: t.deviceId });
    }
    return notes;
  }

  toJSON() {
    return { activeId: this.activeId, trolleys: [...this.trolleys.values()].map((t) => t.toJSON()) };
  }

  static fromJSON(data) {
    const store = new TrolleyStore();
    for (const td of data?.trolleys ?? []) {
      if (typeof td?.deviceId !== 'string') continue;
      store.trolleys.set(td.deviceId, TrolleyState.fromJSON(td));
    }
    if (store.trolleys.has(data?.activeId)) store.activeId = data.activeId;
    else store.activeId = store.trolleys.keys().next().value ?? null;
    return store;
  }
}
