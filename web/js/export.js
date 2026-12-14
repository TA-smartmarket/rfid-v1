// Ekspor data sesi untuk laporan/analisis. Murni.

export function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  // Cegah formula injection saat dibuka di Excel.
  const safe = /^[=+\-@\t\r]/.test(text) && !/^-?\d/.test(text) ? `'${text}` : text;
  return /[",\r\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows, columns) {
  const head = columns.map((c) => csvCell(c.label)).join(',');
  const body = rows.map((r) => columns.map((c) => csvCell(c.get(r))).join(','));
  // BOM agar Excel membaca UTF-8 dengan benar.
  return `﻿${[head, ...body].join('\r\n')}\r\n`;
}

export const isoLocal = (ms) => {
  const d = new Date(ms);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
};

// records: [{ at, payload }]; lookupName(uid) -> nama produk
export function eventsCsv(records, lookupName) {
  return toCsv(records, [
    { label: 'waktu_lokal', get: (r) => isoLocal(r.at) },
    { label: 'device_id', get: (r) => r.payload.device_id },
    { label: 'seq', get: (r) => r.payload.seq },
    { label: 'uptime_ms', get: (r) => r.payload.uptime_ms },
    { label: 'event', get: (r) => r.payload.event },
    { label: 'uid', get: (r) => r.payload.uid },
    { label: 'produk', get: (r) => (r.payload.uid ? lookupName(r.payload.uid) : '') },
    { label: 'weight_g', get: (r) => r.payload.weight_g },
    { label: 'delta_g', get: (r) => r.payload.delta_g },
    { label: 'stable', get: (r) => r.payload.stable },
    { label: 'calibrated', get: (r) => r.payload.calibrated },
    { label: 'tared', get: (r) => r.payload.tared },
    { label: 'hx711_online', get: (r) => r.payload.hx711_online },
  ]);
}

export function downloadText(filename, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function stampForFile(ms = Date.now()) {
  return isoLocal(ms).slice(0, 19).replace(/[: ]/g, '-');
}
