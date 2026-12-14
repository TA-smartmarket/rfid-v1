// Format tampilan. Firmware memakai gram; tampilan memakai kg tiga desimal (docs/firmware.md).

export function formatKg(grams, digits = 3) {
  if (grams === null || grams === undefined || !Number.isFinite(grams)) return '—';
  const kg = grams / 1000;
  // Hindari "-0.000".
  const fixed = (Math.abs(kg) < 0.5 * 10 ** -digits ? 0 : kg).toFixed(digits);
  return `${fixed} kg`;
}

export function formatSignedKg(grams, digits = 3) {
  if (!Number.isFinite(grams)) return '—';
  const text = formatKg(Math.abs(grams), digits);
  if (text.startsWith('0.000')) return text;
  return `${grams < 0 ? '−' : '+'}${text}`;
}

const rupiah = new Intl.NumberFormat('id-ID', {
  style: 'currency', currency: 'IDR', maximumFractionDigits: 0,
});

export function formatRupiah(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return rupiah.format(value);
}

export function formatClock(epochMs) {
  const d = new Date(epochMs);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatAgo(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1500) return 'baru saja';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} dtk lalu`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} mnt lalu`;
  return `${Math.round(m / 60)} jam lalu`;
}

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}
