// Grafik satu seri terhadap waktu (canvas 2D): crosshair + tooltip,
// penanda event dengan ikon + label (warna tidak pernah satu-satunya pembeda).
//
// Tanpa opsi, perilakunya sama dengan dashboard 3D: berat dalam gram, label sumbu kg,
// tiga penanda barang. monitor.html memakai opsi unit, format, yRange, markers, dan font.

import { formatKg, formatClock, escapeHtml } from './format.js';

const MAX_POINTS = 4000;

// role dan ink: nama variabel CSS (diawali --) atau warna langsung.
export const DEFAULT_MARKERS = {
  ITEM_ADDED: { glyph: '+', role: '--status-good', ink: '#ffffff', label: 'Barang masuk' },
  ITEM_REMOVED: { glyph: '−', role: '--status-serious', ink: '#0b0b0b', label: 'Barang keluar' },
  WEIGHT_CHANGED_UNPAIRED: { glyph: '!', role: '--status-critical', ink: '#ffffff', label: 'Berubah tanpa scan' },
  REMOVAL_SCAN_NEEDED: { glyph: '?', role: '--status-warn', ink: '--text-on-accent', label: 'Minta scan' },
};

export const DEFAULT_FONT = 'system-ui, sans-serif';

export function defaultFormat(g) {
  return g === null ? 'berat belum valid' : formatKg(g);
}

// Jumlah desimal label sumbu sesuai jarak antargaris (step 0,5 -> 1; 0,05 -> 2).
export function axisDecimals(step) {
  if (step >= 1) return 0;
  return Math.min(3, Math.ceil(-Math.log10(step) - 1e-9));
}

// unit 'kg': nilai dalam gram, label dalam kg (perilaku lama).
// Unit lain: nilai apa adanya; unit kosong berarti tanpa akhiran.
export function axisLabel(v, step, unit = 'kg') {
  if (unit === 'kg') return `${(v / 1000).toFixed(step < 100 ? 2 : 1)} kg`;
  const text = (Object.is(v, -0) ? 0 : v).toFixed(axisDecimals(step));
  return unit ? `${text} ${unit}` : text;
}

// Rentang sumbu Y lama: selalu memuat 0..100 g, ruang 8% di atas (dan di bawah bila negatif).
export function defaultYRange(values) {
  let lo = Math.min(0, ...values);
  let hi = Math.max(100, ...values);
  const span = hi - lo;
  hi += span * 0.08;
  lo -= lo < 0 ? span * 0.08 : 0;
  return { lo, hi };
}

// Rentang yang mengikuti data, misalnya raw HX711 sekitar 227.000 counts.
// minSpan mencegah noise kecil terlihat seperti lonjakan besar.
export function fitYRange({ includeZero = false, minSpan = 1 } = {}) {
  return (values) => {
    let lo = values.length ? Math.min(...values) : 0;
    let hi = values.length ? Math.max(...values) : minSpan;
    if (includeZero) {
      lo = Math.min(lo, 0);
      hi = Math.max(hi, 0);
    }
    if (hi - lo < minSpan) {
      if (includeZero && lo === 0) {
        hi = minSpan;
      } else if (includeZero && hi === 0) {
        lo = -minSpan;
      } else {
        const mid = (lo + hi) / 2;
        lo = mid - minSpan / 2;
        hi = mid + minSpan / 2;
      }
    }
    const pad = (hi - lo) * 0.08;
    return { lo: includeZero && lo === 0 ? 0 : lo - pad, hi: includeZero && hi === 0 ? 0 : hi + pad };
  };
}

export function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

// Jarak label waktu. Jendela sampai 15 menit sama dengan perilaku lama; rentang sesi
// yang lebih panjang memakai jarak lebih lebar agar label tidak bertumpuk.
export function pickTick(spanMs) {
  if (spanMs <= 120000) return 30000;
  if (spanMs <= 300000) return 60000;
  if (spanMs <= 900000) return 300000;
  if (spanMs <= 3600000) return 600000;
  if (spanMs <= 3 * 3600000) return 1800000;
  return 3600000;
}

// Penanda yang tampil di rentang waktu [t0, t1] dan dikenal oleh tabel penanda.
export function visibleMarkers(events, t0, t1, markers = DEFAULT_MARKERS) {
  return events.filter((e) => e.t >= t0 && e.t <= t1 && markers[e.type]);
}

export function markerTooltipText(def, text) {
  return text ? `${def.label} · ${text}` : def.label;
}

export class WeightChart {
  constructor({
    canvas, tooltip, windowMs = 120000,
    unit = 'kg', format = defaultFormat, yRange = defaultYRange,
    markers = DEFAULT_MARKERS, font = DEFAULT_FONT,
  }) {
    this.canvas = canvas;
    this.tooltip = tooltip;
    this.windowMs = windowMs;
    this.unit = unit;
    this.format = format;
    this.yRange = yRange;
    this.markers = markers;
    this.font = font;
    this.range = null;     // { start, end } saat menampilkan sesi penuh
    this.points = [];      // { t, g } t = Date.now()
    this.events = [];      // { t, type, text }
    this.hoverX = null;
    this.dirty = true;
    this.ctx = canvas.getContext('2d');
    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      this.hoverX = e.clientX - r.left;
      this.dirty = true;
    });
    canvas.addEventListener('pointerleave', () => {
      this.hoverX = null;
      this.tooltip.hidden = true;
      this.dirty = true;
    });
    new ResizeObserver(() => { this.dirty = true; }).observe(canvas);
    const loop = () => {
      // Gambar ulang tiap 250 ms agar sumbu waktu bergeser walau tanpa data.
      if (this.dirty || performance.now() - (this.lastDraw ?? 0) > 250) this.draw();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  setWindow(ms) {
    this.windowMs = ms;
    this.dirty = true;
  }

  // Bekukan sumbu waktu pada rentang sesi; null kembali ke jendela bergeser.
  setRange(range) {
    this.range = range && range.end > range.start ? { start: range.start, end: range.end } : null;
    this.dirty = true;
  }

  addPoint(g, t = Date.now()) {
    if (g === null || !Number.isFinite(g)) {
      this.points.push({ t, g: null });     // Celah garis saat nilai tidak valid.
    } else {
      this.points.push({ t, g });
    }
    if (this.points.length > MAX_POINTS) this.points.splice(0, this.points.length - MAX_POINTS);
    this.dirty = true;
  }

  addEvent(type, text, t = Date.now()) {
    if (!this.markers[type]) return;
    this.events.push({ t, type, text });
    if (this.events.length > 500) this.events.shift();
    this.dirty = true;
  }

  clear() {
    this.points = [];
    this.events = [];
    this.dirty = true;
  }

  draw() {
    this.dirty = false;
    this.lastDraw = performance.now();
    const { canvas, ctx } = this;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const css = getComputedStyle(canvas);
    const v = (name) => css.getPropertyValue(name).trim();
    const color = (ref) => (ref.startsWith('--') ? v(ref) : ref);
    const font = `11px ${this.font}`;
    const pad = { l: 52, r: 12, t: 12, b: 22 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;
    const t1 = this.range ? this.range.end : Date.now();
    const spanMs = this.range ? this.range.end - this.range.start : this.windowMs;
    const t0 = t1 - spanMs;
    const visible = this.points.filter((p) => p.t >= t0 - 2000 && (!this.range || p.t <= t1 + 2000));
    const values = visible.filter((p) => p.g !== null).map((p) => p.g);
    let { lo, hi } = this.yRange(values);
    const step = niceStep((hi - lo) / 4);
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const x = (t) => pad.l + ((t - t0) / spanMs) * pw;
    const y = (g) => pad.t + (1 - (g - lo) / (hi - lo)) * ph;

    // Grid dan sumbu (resesif).
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;
    for (let g = lo; g <= hi + 1e-9; g += step) {
      const yy = Math.round(y(g)) + 0.5;
      ctx.strokeStyle = g === 0 ? v('--chart-axis') : v('--chart-grid');
      ctx.beginPath();
      ctx.moveTo(pad.l, yy);
      ctx.lineTo(w - pad.r, yy);
      ctx.stroke();
      ctx.fillStyle = v('--text-muted');
      ctx.textAlign = 'right';
      ctx.fillText(axisLabel(g, step, this.unit), pad.l - 6, yy);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const tick = pickTick(spanMs);
    for (let t = Math.ceil(t0 / tick) * tick; t <= t1; t += tick) {
      const text = formatClock(t).slice(0, tick >= 60000 ? 5 : 8);
      let xx = x(t);
      // Rentang sesi biasanya berakhir tepat di tepi kanan; jaga label tetap utuh
      // untuk ekspor PNG. Jendela live dibiarkan seperti dashboard 3D.
      if (this.range) xx = Math.min(xx, w - ctx.measureText(text).width / 2 - 1);
      ctx.fillStyle = v('--text-muted');
      ctx.fillText(text, xx, h - 6);
    }

    // Garis seri, 2px, putus saat nilai tidak valid.
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.l, pad.t - 4, pw, ph + 8);
    ctx.clip();
    ctx.strokeStyle = v('--series-1');
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    let drawing = false;
    for (const p of visible) {
      if (p.g === null) {
        drawing = false;
        continue;
      }
      if (!drawing) ctx.moveTo(x(p.t), y(p.g));
      else ctx.lineTo(x(p.t), y(p.g));
      drawing = true;
    }
    ctx.stroke();
    ctx.restore();

    // Penanda event di garis dasar atas grafik.
    const markers = visibleMarkers(this.events, t0, t1, this.markers);
    for (const e of markers) {
      const m = this.markers[e.type];
      const xx = x(e.t);
      ctx.strokeStyle = color(m.role);
      ctx.globalAlpha = 0.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(xx, pad.t + 10);
      ctx.lineTo(xx, pad.t + ph);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.fillStyle = color(m.role);
      ctx.beginPath();
      ctx.arc(xx, pad.t + 5, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = v('--surface-1');
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.fillStyle = color(m.ink);
      ctx.font = `bold ${font}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(m.glyph, xx, pad.t + 5.5);
      ctx.font = font;
    }

    // Crosshair + tooltip.
    if (this.hoverX !== null && this.hoverX >= pad.l && this.hoverX <= w - pad.r) {
      const t = t0 + ((this.hoverX - pad.l) / pw) * spanMs;
      let nearest = null;
      for (const p of visible) {
        if (nearest === null || Math.abs(p.t - t) < Math.abs(nearest.t - t)) nearest = p;
      }
      if (nearest) {
        const xx = Math.round(x(nearest.t)) + 0.5;
        ctx.strokeStyle = v('--text-muted');
        ctx.beginPath();
        ctx.moveTo(xx, pad.t);
        ctx.lineTo(xx, pad.t + ph);
        ctx.stroke();
        if (nearest.g !== null) {
          ctx.fillStyle = v('--series-1');
          ctx.beginPath();
          ctx.arc(xx, y(nearest.g), 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = v('--surface-1');
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.lineWidth = 1;
        }
        const near = markers.filter((e) => Math.abs(x(e.t) - this.hoverX) < 10);
        this.tooltip.hidden = false;
        this.tooltip.innerHTML =
          `<div class="tt-time">${formatClock(nearest.t)}</div>` +
          `<div class="tt-value">${escapeHtml(this.format(nearest.g))}</div>` +
          near.map((e) => {
            const m = this.markers[e.type];
            const bg = m.role.startsWith('--') ? `var(${m.role})` : m.role;
            return `<div class="tt-event"><span class="glyph" style="background:${bg}">${m.glyph}</span>${escapeHtml(markerTooltipText(m, e.text))}</div>`;
          }).join('');
        const tw = this.tooltip.offsetWidth;
        const left = xx + 12 + tw > w ? xx - 12 - tw : xx + 12;
        this.tooltip.style.transform = `translate(${left}px, ${pad.t}px)`;
      }
    }
  }
}
