// Grafik sensor (berat, raw, noise) dan sesi uji. Dipakai monitor.html dan index.html.
// Halaman pemanggil memegang sumber data, parser, log, dan konsol; modul ini menerima
// baris yang sudah diparse. Elemen dicari lewat id yang sama di kedua halaman:
// chartWeight/Raw/Noise, tipWeight/Raw/Noise, chartWindows, chartMode, btnLive,
// id form sesi (session-panel.js), dan opsional liveRaw/liveNoise untuk angka terkini.

import { WeightChart, fitYRange } from '../chart.js';
import { formatClock } from '../format.js';
import {
  createSensorState, applyLine, setConnection, toConnection, beginReplay, endReplay,
} from './sensor-state.js';
import { MONITOR_MARKERS, markToChartEvent, sessionChartData } from './status-view.js';
import { GAP_MS, isActive, summarize, SESSION_TYPES } from './session.js';
import { createSessionPanel, formatDuration, summaryView } from './session-panel.js';
import { sessionFileBase } from './session-export.js';
import { sessionPng, downloadBlob } from './session-png.js';

// Data live selalu masuk ke buffer ini (16 menit, cukup untuk jendela 15 menit)
// supaya grafik live bisa dipulihkan setelah melihat satu sesi.
const LIVE_KEEP_MS = 16 * 60000;
const SERIES = ['weight', 'raw', 'noise'];

// onLog(glyph, level, text, t): pesan sesi untuk log halaman ('info' | 'warn' | 'danger').
// labelUid(uid): teks pengganti UID pada penanda grafik, mis. nama produk.
// onSessionStop({ session, view, typeLabel, factor, makePng }): sesi berhenti; makePng() -> Promise<Blob>
// menggambar grafik sesi tanpa mengunduh, lalu kembali ke tampilan sebelumnya.
export function createSensorPanel({ onLog, font = undefined, labelUid = (uid) => uid, onSessionStop = null }) {
  const $ = (id) => document.getElementById(id);
  let state = createSensorState();
  let replaying = false;

  const gram = (label) => (v) => (v === null ? `${label} belum valid` : `${v.toFixed(1)} g`);
  const base = { unit: '', markers: MONITOR_MARKERS, ...(font ? { font } : {}) };
  const charts = {
    weight: new WeightChart({
      ...base, canvas: $('chartWeight'), tooltip: $('tipWeight'),
      format: gram('berat'), yRange: fitYRange({ includeZero: true, minSpan: 10 }),
    }),
    raw: new WeightChart({
      ...base, canvas: $('chartRaw'), tooltip: $('tipRaw'),
      format: (v) => (v === null ? 'raw belum ada' : `${v} counts`), yRange: fitYRange({ minSpan: 500 }),
    }),
    noise: new WeightChart({
      ...base, canvas: $('chartNoise'), tooltip: $('tipNoise'),
      format: gram('noise'), yRange: fitYRange({ includeZero: true, minSpan: 5 }),
    }),
  };
  const allCharts = Object.values(charts);
  const windowButtons = [...$('chartWindows').querySelectorAll('[data-window]')];
  for (const b of windowButtons) {
    b.addEventListener('click', () => {
      for (const other of windowButtons) other.setAttribute('aria-pressed', String(other === b));
      for (const c of allCharts) c.setWindow(Number(b.dataset.window));
    });
  }
  const pressed = windowButtons.find((b) => b.getAttribute('aria-pressed') === 'true');
  if (pressed) for (const c of allCharts) c.setWindow(Number(pressed.dataset.window));

  // ---------- Live vs sesi ----------
  const live = { weight: [], raw: [], noise: [], events: [] };
  let viewing = null;   // sesi yang tampil di grafik; null = live

  const trim = (list, now) => {
    while (list.length && list[0].t < now - LIVE_KEEP_MS) list.shift();
  };

  function plotPoints(t, values) {
    for (const key of SERIES) {
      live[key].push({ t, g: values[key] });
      trim(live[key], t);
      if (!viewing) charts[key].addPoint(values[key], t);
    }
  }

  function plotEvent(type, text, t) {
    live.events.push({ type, text, t });
    trim(live.events, t);
    if (!viewing) for (const c of allCharts) c.addEvent(type, text, t);
  }

  function fillCharts(series, events) {
    for (const key of SERIES) {
      charts[key].clear();
      for (const p of series[key]) charts[key].addPoint(p.g, p.t);
      for (const e of events) charts[key].addEvent(e.type, e.text, e.t);
    }
  }

  function showLive() {
    viewing = null;
    fillCharts(live, live.events);
    for (const c of allCharts) c.setRange(null);
    for (const b of windowButtons) b.disabled = false;
    $('btnLive').hidden = true;
    renderMode(Date.now());
  }

  function showSession(session) {
    viewing = session;
    const data = sessionChartData(session, GAP_MS, labelUid);
    fillCharts(data.series, data.events);
    for (const c of allCharts) c.setRange(data.range);
    for (const b of windowButtons) b.disabled = true;
    $('btnLive').hidden = false;
    renderMode(Date.now());
    return data;
  }
  $('btnLive').addEventListener('click', showLive);

  // PNG grafik sesi. restore: kembali ke tampilan sebelumnya (dipakai saat menyimpan otomatis).
  async function sessionPngBlob(session, view, { restore = false } = {}) {
    const before = viewing;
    const data = showSession(session);
    for (const c of allCharts) c.draw();   // gambar sekarang, jangan tunggu frame berikutnya
    // Keterangan hanya untuk jenis penanda yang muncul di sesi ini.
    const legend = [...new Set(data.events.map((e) => e.type))]
      .map((type) => `${MONITOR_MARKERS[type].glyph} ${MONITOR_MARKERS[type].label}`);
    try {
      return await sessionPng({
        title: `SESI · ${session.name}`,
        view,
        legend,
        charts: [
          { caption: 'BERAT (g)', canvas: charts.weight.canvas },
          { caption: 'RAW (counts)', canvas: charts.raw.canvas },
          { caption: 'NOISE_PP (g)', canvas: charts.noise.canvas },
        ],
      });
    } finally {
      if (restore) {
        if (before && before !== session) showSession(before);
        else if (!before) showLive();
      }
    }
  }

  async function exportPng(session, view) {
    try {
      downloadBlob(`${sessionFileBase(session)}.png`, await sessionPngBlob(session, view));
    } catch (err) {
      onLog('!', 'danger', `png gagal · ${err.message}`);
    }
  }

  const sessions = createSessionPanel({
    getFactor: () => state.factor,
    onLog,
    // Sesi yang masih merekam ditampilkan lewat grafik live.
    onShow: (s) => (s && !isActive(s) ? showSession(s) : showLive()),
    onExportPng: exportPng,
    onStop: (session) => {
      if (!onSessionStop) return;
      const view = summaryView(session, summarize(session), Date.now());
      onSessionStop({
        session, view, typeLabel: SESSION_TYPES[session.type]?.label ?? session.type, factor: state.factor,
        makePng: () => sessionPngBlob(session, view, { restore: true }),
      });
    },
  });

  // Teks di kepala grafik: live, sedang merekam, atau rentang sesi yang dibuka.
  function renderMode(now) {
    let text = 'live';
    if (viewing) {
      text = `sesi · ${viewing.name} · ${formatClock(viewing.startedAt)}–${formatClock(viewing.stoppedAt ?? now)}`;
    } else if (sessions.active) {
      text = `● merekam · ${sessions.active.name} · ${formatDuration((now - sessions.active.startedAt) / 1000)}`;
    }
    const el = $('chartMode');
    if (el.textContent !== text) el.textContent = text;
    el.dataset.recording = String(Boolean(sessions.active) && !viewing);
  }

  function handleMarks(marks) {
    sessions.addMarks(marks);
    for (const m of marks) {
      const e = markToChartEvent(m, labelUid);
      if (e) plotEvent(e.type, e.text, m.t);
      if (m.kind === 'putus') plotPoints(m.t, { weight: null, raw: null, noise: null });   // celah garis
    }
  }

  function renderLiveValues() {
    const raw = $('liveRaw');
    const noise = $('liveNoise');
    if (raw) raw.textContent = state.raw === null ? '—' : String(Math.round(state.raw));
    if (noise) noise.textContent = state.noiseG === null ? '—' : `${state.noiseG.toFixed(1)} g`;
  }

  return {
    get state() { return state; },
    charts,
    sessions,
    // Riwayat bridge tidak membawa waktu asli: state disusun ulang, tanpa penanda dan titik.
    beginReplay() {
      replaying = true;
      state = beginReplay(state);
    },
    endReplay() {
      replaying = false;
      state = endReplay(state);
    },
    // parsed = parseLine(line). Mengembalikan penanda agar halaman bisa mencatatnya di log.
    line(parsed, now) {
      if (parsed.kind === 'empty') return [];
      const r = applyLine(state, parsed, now);
      state = r.state;
      if (replaying) return [];
      handleMarks(r.marks);
      if (parsed.kind === 'sensor') {
        sessions.addSample({ t: now, ...parsed.sensor });
        plotPoints(now, { weight: parsed.sensor.weightG, raw: parsed.sensor.raw, noise: parsed.sensor.noiseG });
      }
      return r.marks;
    },
    // sourceStatus dari sources/*.js: 'connected' | 'connecting' | 'disconnected' | 'error'.
    connection(sourceStatus, now) {
      const connection = toConnection(sourceStatus);
      const r = setConnection(state, connection, now);
      state = r.state;
      handleMarks(r.marks);
      return { connection, marks: r.marks };
    },
    tick(now) {
      sessions.tick(now);
      renderMode(now);
      renderLiveValues();
    },
    // Warna diambil ulang dari CSS (mis. setelah ganti tema).
    redraw() {
      for (const c of allCharts) c.dirty = true;
    },
  };
}
