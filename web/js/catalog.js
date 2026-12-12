// Pemetaan UID -> produk untuk uji: hanya katalog lokal yang didaftarkan dari UI dan
// disimpan di browser. Master produk (nama, harga) dikelola di luar node sensor.

import { CHANGE_THRESHOLD_G } from './cart.js';

export function normalizeUid(uid) {
  return String(uid ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase();
}

function cleanEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) return null;
  const entry = { name };
  const price = Number(raw.price);
  if (Number.isFinite(price) && price >= 0) entry.price = price;
  const weight = Number(raw.weight_g);
  if (Number.isFinite(weight) && weight > 0) entry.weight_g = weight;
  const tol = Number(raw.tolerance_g);
  if (Number.isFinite(tol) && tol > 0) entry.tolerance_g = tol;
  return entry;
}

// Menerima objek {UID: entry} atau {products: {UID: entry}}.
export function parseCatalog(data) {
  const source = data && typeof data === 'object' && data.products ? data.products : data;
  const map = new Map();
  if (!source || typeof source !== 'object') return map;
  for (const [uid, raw] of Object.entries(source)) {
    const key = normalizeUid(uid);
    const entry = cleanEntry(raw);
    if (key && entry) map.set(key, entry);
  }
  return map;
}

export class Catalog {
  constructor(local = new Map()) {
    this.local = local;
  }

  get(uid) {
    return this.local.get(normalizeUid(uid)) ?? null;
  }

  lookup(uid) {
    const entry = this.get(uid);
    if (!entry) return { known: false, name: 'Produk tidak dikenal', price: null, nominalG: null };
    return {
      known: true, name: entry.name, price: entry.price ?? null,
      nominalG: entry.weight_g ?? null, toleranceG: entry.tolerance_g ?? null,
    };
  }

  setLocal(uid, raw) {
    const key = normalizeUid(uid);
    const entry = cleanEntry(raw);
    if (!key || !entry) return false;
    this.local.set(key, entry);
    return true;
  }

  deleteLocal(uid) {
    return this.local.delete(normalizeUid(uid));
  }

  // Cek berat terukur terhadap berat nominal produk.
  // 'ok' | 'mismatch' | 'unknown' (tidak ada berat nominal)
  verify(uid, measuredG) {
    const info = this.lookup(uid);
    if (!info.nominalG) return { result: 'unknown' };
    const tolerance = info.toleranceG ?? Math.max(CHANGE_THRESHOLD_G, info.nominalG * 0.1);
    const diff = Math.abs(measuredG) - info.nominalG;
    return { result: Math.abs(diff) <= tolerance ? 'ok' : 'mismatch', diff, tolerance };
  }

  // Bentuk yang disimpan di localStorage.
  localToJSON() {
    return Object.fromEntries(this.local);
  }

  // Bentuk file ekspor; parseCatalog() menerimanya kembali saat impor.
  exportJSON() {
    return { products: this.localToJSON() };
  }
}
