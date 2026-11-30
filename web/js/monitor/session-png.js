// Ekspor PNG sesi untuk laporan: judul, ringkasan teks, dan tiga kanvas grafik yang
// sedang menampilkan rentang sesi, digambar ulang di kanvas offscreen berlatar --c-bg-0.
// Warna dan font dibaca dari token CSS, jadi tidak ada kode warna di sini.

import { isoLocal } from '../export.js';

function token(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// Pecah teks per kata agar muat di lebar maxWidth (piksel kanvas).
function wrap(ctx, text, maxWidth) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// view: hasil summaryView(); charts: [{ caption, canvas }]; legend: ['+ barang masuk', ...].
export async function sessionPng({ title, view, charts, legend = [], exportedAt = Date.now() }) {
  await document.fonts.ready;
  const scale = charts[0].canvas.width / Math.max(1, charts[0].canvas.clientWidth) || 1;
  const px = (n) => Math.round(n * scale);
  const pad = px(24);
  const width = Math.max(...charts.map((c) => c.canvas.width)) + pad * 2;
  const inner = width - pad * 2;
  const mono = token('--font-mono') || 'monospace';
  const display = token('--font-display') || mono;
  const color = {
    bg: token('--c-bg-0'), strong: token('--text-strong'), body: token('--text-body'),
    muted: token('--text-muted'), line: token('--border-default'), warn: token('--status-warn'),
  };

  // Susun daftar perintah gambar dulu untuk mengetahui tinggi total.
  const measure = document.createElement('canvas').getContext('2d');
  const ops = [];
  let y = pad;
  const text = (str, font, fill, size, gap = 6) => {
    measure.font = font;
    for (const line of wrap(measure, str, inner)) {
      y += px(size);
      ops.push({ kind: 'text', str: line, font, fill, x: pad, y });
      y += px(gap);
    }
  };
  text(title, `bold ${px(20)}px ${display}`, color.strong, 20, 4);
  text(view.head, `${px(13)}px ${mono}`, color.body, 13, 10);
  for (const r of view.rows) text(`${r.label.padEnd(12, ' ')}${r.value}`, `${px(12)}px ${mono}`, color.body, 12, 5);
  for (const w of view.warnings) text(`✕ ${w.code} · ${w.detail}`, `${px(12)}px ${mono}`, color.warn, 12, 5);
  y += px(10);
  for (const c of charts) {
    ops.push({ kind: 'rule', y });
    y += px(14);
    text(c.caption, `500 ${px(11)}px ${mono}`, color.muted, 11, 6);
    ops.push({ kind: 'image', canvas: c.canvas, x: pad, y });
    y += c.canvas.height + px(8);
  }
  if (legend.length) text(`penanda · ${legend.join(' · ')}`, `${px(11)}px ${mono}`, color.body, 11, 6);
  text(`diekspor ${isoLocal(exportedAt)} · monitor sensor smart market`, `${px(11)}px ${mono}`, color.muted, 11, 0);
  const height = y + pad;

  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  ctx.fillStyle = color.bg;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'alphabetic';
  for (const op of ops) {
    if (op.kind === 'text') {
      ctx.font = op.font;
      ctx.fillStyle = op.fill;
      ctx.fillText(op.str, op.x, op.y);
    } else if (op.kind === 'rule') {
      ctx.fillStyle = color.line;
      ctx.fillRect(pad, op.y, inner, Math.max(1, px(1)));
    } else {
      ctx.drawImage(op.canvas, op.x, op.y);
    }
  }
  return new Promise((resolve, reject) => {
    out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG gagal dibuat'))), 'image/png');
  });
}

export function downloadBlob(filename, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
