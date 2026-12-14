// Panel sesi uji monitor.html: form, Mulai/Stop, berhenti otomatis, ringkasan live,
// penyimpanan berkala, daftar sesi, dan pemulihan sesi yang terhenti.
// summaryView() murni dan dites; createSessionPanel() menyentuh DOM.

import {
  SESSION_TYPES, validateConfig, createSession, addSample, addMark, shouldAutoStop,
  stopSession, isActive, summarize,
} from './session.js';
import { createSessionStore, MAX_SESSIONS } from './session-store.js';
import { sessionCsv, summaryCsv, sessionFileBase } from './session-export.js';
import { formatSignedG } from './status-view.js';
import { formatClock, escapeHtml } from '../format.js';
import { downloadText, stampForFile } from '../export.js';
import { icon } from './icons.js';

const SAVE_EVERY_MS = 5000;
const STOP_TEXT = { manual: 'dihentikan', durasi: 'durasi tercapai', terhenti: 'terhenti' };

export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const mm = pad(Math.floor((s % 3600) / 60));
  return h ? `${h}:${mm}:${pad(s % 60)}` : `${mm}:${pad(s % 60)}`;
}

// Hindari "-0.0" untuk nilai kecil negatif.
const f1 = (v) => (v === null ? '—' : (Math.abs(v) < 0.05 ? 0 : v).toFixed(1));
const pct = (v) => (v === null ? '—' : `${Math.round(v)}%`);
const signedInt = (v) => `${v < 0 ? '−' : '+'}${Math.abs(Math.round(v))}`;
const perMin = (v) => (v === null ? null : formatSignedG(v).replace(/ g$/, ' g/mnt'));

// Ringkasan siap tampil. nowMs hanya dipakai untuk sesi yang masih berjalan.
export function summaryView(session, sum, nowMs = null) {
  const active = isActive(session);
  const elapsedS = active && nowMs !== null ? (nowMs - session.startedAt) / 1000 : sum.durationS;
  const total = session.durationMs === null ? '' : ` / ${formatDuration(session.durationMs / 1000)}`;
  const status = active ? 'berjalan' : STOP_TEXT[session.stopReason] ?? 'berhenti';
  const head = `${SESSION_TYPES[session.type]?.label ?? session.type} · ${formatDuration(elapsedS)}${total} · ${sum.samples} sampel · ${status}`;

  const w = sum.weight;
  const rows = [];
  rows.push({
    label: 'BERAT',
    value: w.n === 0 ? 'belum ada sampel valid'
      : `rata ${f1(w.mean)} g · sd ${w.sd === null ? '—' : w.sd.toFixed(2)} · min ${f1(w.min)} · maks ${f1(w.max)}`,
  });
  rows.push({
    label: 'DRIFT BERAT',
    value: w.driftG === null ? '— · data kurang' : `${formatSignedG(w.driftG)} · ${perMin(w.driftGPerMin) ?? '—'}`,
  });
  let rawText = '— · data kurang';
  if (sum.raw.driftCounts !== null) {
    rawText = sum.raw.driftG === null
      ? `${signedInt(sum.raw.driftCounts)} counts · faktor belum diketahui`
      : `${formatSignedG(sum.raw.driftG)} · ${signedInt(sum.raw.driftCounts)} counts`;
  }
  rows.push({ label: 'DRIFT RAW', value: rawText });
  rows.push({ label: 'NOISE', value: sum.noise.n === 0 ? '—' : `rata ${f1(sum.noise.mean)} g · maks ${f1(sum.noise.max)} g` });
  if (sum.accuracy) {
    const a = sum.accuracy;
    rows.push({
      label: 'AKURASI',
      value: a.n === 0 ? 'belum ada sampel stabil'
        : `rata ${f1(a.meanG)} g · error ${formatSignedG(a.errorG)} (${a.errorPct < 0 ? '−' : '+'}${Math.abs(a.errorPct).toFixed(2)}%)`,
    });
  }
  rows.push({ label: 'STABIL', value: `${pct(sum.stablePct)} · valid ${pct(sum.validPct)}` });
  const events = Object.entries(sum.events).map(([k, n]) => `${k} ${n}`);
  rows.push({ label: 'EVENT', value: events.length ? events.join(' · ') : '—' });
  return { head, rows, warnings: sum.warnings };
}

// Nilai kosong menjadi null; teks yang bukan angka menjadi NaN agar ditolak validateConfig().
const numberOrNull = (text) => (text.trim() === '' ? null : Number(text));

function safeLocalStorage() {
  try {
    const s = window.localStorage;
    s.getItem('monitor.sessions');
    return s;
  } catch {
    return null;
  }
}

const newId = (t) => `${t.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

// getFactor(): faktor dari log [CAL OK] terakhir, atau null.
// onLog(glyph, level, text): baris untuk log event.
// onShow(session | null): sesi yang dipilih berganti; main.js mengatur grafik.
// onExportPng(session, view): main.js menggambar grafik sesi lalu menyusun PNG.
// onStop(session): sesi berhenti (manual, durasi, atau terhenti); dipakai untuk menyimpan jurnal ke disk.
export function createSessionPanel({ getFactor, onLog, onShow, onExportPng, onStop = () => {} }) {
  const $ = (id) => document.getElementById(id);
  const store = createSessionStore(safeLocalStorage());
  let active = null;          // sesi yang sedang merekam (objek di memori)
  let shown = null;           // sesi yang ringkasannya tampil
  let lastSaveAt = 0;

  for (const [key, info] of Object.entries(SESSION_TYPES)) {
    $('sesType').insertAdjacentHTML('beforeend', `<option value="${key}">${escapeHtml(info.label)}</option>`);
  }

  function readConfig() {
    return {
      name: $('sesName').value,
      type: $('sesType').value,
      refG: numberOrNull($('sesRef').value),
      factor: numberOrNull($('sesFactor').value),
      durationMs: numberOrNull($('sesDur').value) === null ? null : numberOrNull($('sesDur').value) * 60000,
    };
  }

  // Hanya tulis bila berubah: #sesMsg adalah live region, jangan diumumkan ulang tiap tick.
  const setText = (id, text) => {
    if ($(id).textContent !== text) $(id).textContent = text;
  };

  function renderForm() {
    const busy = active !== null;
    const error = busy ? null : validateConfig(readConfig());
    for (const id of ['sesName', 'sesType', 'sesRef', 'sesDur', 'sesFactor']) $(id).disabled = busy;
    $('sesStart').disabled = busy || error !== null;
    $('sesStop').disabled = !busy;
    setText('sesMsg', busy ? 'merekam · tersimpan otomatis tiap 5 dtk' : error ?? 'siap direkam');
    $('sesMsg').dataset.level = error ? 'warn' : 'info';
    setText('sesRefLabel', SESSION_TYPES[$('sesType').value]?.needsRef ? 'BEBAN ACUAN (g) · WAJIB' : 'BEBAN ACUAN (g)');
    const factor = getFactor();
    $('sesFactor').placeholder = factor === null ? 'kosong · drift raw dalam counts' : `kosong · pakai ${factor.toFixed(2)}`;
    setText('sessionState', busy ? 'merekam' : 'siap');
  }

  function renderSummary(nowMs) {
    $('sumActions').hidden = !shown;
    if (!shown) {
      $('sumTitle').textContent = 'RINGKASAN';
      $('sumHead').textContent = 'belum ada sesi dipilih';
      $('sumRows').innerHTML = '';
      $('sumWarn').innerHTML = '';
      return;
    }
    const view = summaryView(shown, summarize(shown), nowMs);
    $('sumTitle').textContent = `RINGKASAN · ${shown.name}`;
    $('sumHead').textContent = view.head;
    $('sumRows').innerHTML = view.rows.map((r) => `<div><dt>${r.label}</dt><dd>${escapeHtml(r.value)}</dd></div>`).join('');
    $('sumWarn').innerHTML = view.warnings.map((w) => `<li data-code="${escapeHtml(w.code)}"><span class="glyph" aria-hidden="true">✕</span><span>${escapeHtml(w.code)} · ${escapeHtml(w.detail)}</span></li>`).join('');
  }

  function renderList() {
    const items = store.list();
    $('savedTitle').textContent = `TERSIMPAN · ${items.length}/${MAX_SESSIONS}`;
    $('csvAll').disabled = items.length === 0;
    $('savedList').innerHTML = items.length === 0 ? '<li class="empty">belum ada sesi tersimpan</li>' : items.map((m) => {
      const running = active?.id === m.id;
      const duration = m.stoppedAt === null ? '' : ` · ${formatDuration((m.stoppedAt - m.startedAt) / 1000)}`;
      const status = running ? 'berjalan' : STOP_TEXT[m.stopReason] ?? 'terhenti';
      const date = new Date(m.startedAt);
      const day = `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}`;
      return `<li data-id="${escapeHtml(m.id)}"${shown?.id === m.id ? ' aria-current="true"' : ''}>
        <button class="saved-open" type="button" data-action="open">
          <span class="saved-name">${escapeHtml(m.name)}</span>
          <span class="saved-meta">${escapeHtml(SESSION_TYPES[m.type]?.label ?? m.type)} · ${day} ${formatClock(m.startedAt).slice(0, 5)}${duration} · ${status}</span>
        </button>
        <button class="btn sm ghost icon-only" type="button" data-action="delete" aria-label="Hapus sesi ${escapeHtml(m.name)}"${running ? ' disabled' : ''}>${icon('trash-2', 14)}</button>
      </li>`;
    }).join('');
  }

  function showStoreError() {
    const warn = $('storeWarn');
    warn.hidden = store.lastError === null;
    if (store.lastError) warn.textContent = `${store.lastError} · ekspor sebelum menutup tab`;
  }

  function save(session, nowMs) {
    store.save(session);
    lastSaveAt = nowMs;
    showStoreError();
  }

  function stop(t, reason) {
    if (!active) return;
    stopSession(active, { t, reason });
    save(active, t);
    const s = summarize(active);
    onLog('✓', 'info', `sesi ${active.name} selesai · ${STOP_TEXT[reason]} · ${s.samples} sampel`, t);
    const stopped = active;
    active = null;
    renderForm();
    renderList();
    renderSummary(t);
    onStop(stopped);
  }

  function start() {
    const config = readConfig();
    if (config.factor === null) config.factor = getFactor();
    const now = Date.now();
    const error = validateConfig(config);
    if (error) {
      renderForm();
      return;
    }
    active = createSession({ ...config, id: newId(now), startedAt: now });
    shown = active;
    onShow(active);
    save(active, now);
    onLog('→', 'info', `sesi ${active.name} mulai · ${SESSION_TYPES[active.type].label}`, now);
    renderForm();
    renderList();
    renderSummary(now);
  }

  $('sessionForm').addEventListener('input', renderForm);
  $('sessionForm').addEventListener('change', renderForm);
  $('sessionForm').addEventListener('submit', (e) => {
    e.preventDefault();
    start();
  });
  $('sesStop').addEventListener('click', () => stop(Date.now(), 'manual'));

  $('savedList').addEventListener('click', (e) => {
    const button = e.target.closest('button[data-action]');
    const id = button?.closest('li[data-id]')?.dataset.id;
    if (!id) return;
    if (button.dataset.action === 'open') {
      shown = active?.id === id ? active : store.load(id);
      onShow(shown);
      showStoreError();
      renderList();
      renderSummary(Date.now());
    } else if (button.dataset.action === 'delete') {
      const name = store.list().find((m) => m.id === id)?.name ?? id;
      if (!confirm(`Hapus sesi "${name}"? Data sesi ini tidak bisa dikembalikan.`)) return;
      store.remove(id);
      if (shown?.id === id) {
        shown = null;
        onShow(null);
      }
      showStoreError();
      renderList();
      renderSummary(Date.now());
    }
  });

  // ---------- Ekspor ----------
  const CSV_TYPE = 'text/csv;charset=utf-8';
  $('sesCsv').addEventListener('click', () => {
    if (shown) downloadText(`${sessionFileBase(shown)}.csv`, sessionCsv(shown), CSV_TYPE);
  });
  $('sesPng').addEventListener('click', () => {
    if (shown) onExportPng(shown, summaryView(shown, summarize(shown), Date.now()));
  });
  $('csvAll').addEventListener('click', () => {
    const sessions = store.list()
      .map((m) => (active?.id === m.id ? active : store.load(m.id)))
      .filter(Boolean)
      .sort((a, b) => a.startedAt - b.startedAt);
    showStoreError();
    if (sessions.length) downloadText(`ringkasan-${stampForFile(Date.now())}.csv`, summaryCsv(sessions), CSV_TYPE);
  });

  // Tab ditutup saat merekam: minta konfirmasi, lalu simpan sebisanya.
  window.addEventListener('beforeunload', (e) => {
    if (!active) return;
    e.preventDefault();
    e.returnValue = '';
  });
  window.addEventListener('pagehide', () => {
    if (active) store.save(active);
  });

  for (const id of store.recoverActive()) {
    const s = store.load(id);
    onLog('!', 'warn', `sesi ${s?.name ?? id} terhenti karena tab ditutup · data sampai sampel terakhir tetap ada`);
  }
  showStoreError();
  renderForm();
  renderList();
  renderSummary(Date.now());

  return {
    get active() { return active; },
    get shown() { return shown; },
    store,
    addMarks(marks) {
      if (!active) return;
      for (const m of marks) addMark(active, m);
    },
    addSample(sample) {
      if (!active) return;
      if (shouldAutoStop(active, sample.t)) {
        stop(active.startedAt + active.durationMs, 'durasi');
        return;
      }
      addSample(active, sample);
    },
    // Dipanggil berkala: berhenti otomatis walau sumber putus, simpan tiap 5 dtk,
    // dan segarkan ringkasan live.
    tick(nowMs) {
      if (active && shouldAutoStop(active, nowMs)) stop(active.startedAt + active.durationMs, 'durasi');
      if (active && nowMs - lastSaveAt >= SAVE_EVERY_MS) save(active, nowMs);
      if (active && shown === active) renderSummary(nowMs);
      if (!active) renderForm();   // placeholder faktor mengikuti [CAL OK] terbaru
    },
  };
}
