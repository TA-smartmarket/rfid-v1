// Log disk di halaman: chip LOG DISK, dialog Laporkan bug, dan penyimpanan jurnal Sesi Uji.
// Dipakai index.html dan monitor.html. Logika murni ada di log-client.js dan report-files.js.

import { createLogClient } from './log-client.js';
import { installConsoleCapture } from './console-capture.js';
import { bugBundle, sessionReadme } from './report-files.js';
import { sessionCsv } from './monitor/session-export.js';

const MODE_TEXT = { on: 'aktif', off: 'mati', error: 'error' };

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// chip: elemen chip LOG DISK. notify(level, message): toast/log halaman ('info' | 'warn' | 'error').
// getSource(): nama sumber aktif atau null. getState(): snapshot untuk state.json.
// lookupName(uid): nama produk untuk events.csv.
export function createDiskLog({ chip, notify, getSource, getState, lookupName = () => '' }) {
  const capture = installConsoleCapture(window);
  const logDemo = new URLSearchParams(location.search).has('log');
  const client = createLogClient({ logDemo, onChange: renderChip });
  let dialog = null;

  function renderChip(s) {
    if (!chip) return;
    chip.textContent = `LOG DISK · ${MODE_TEXT[s.mode]}`;
    chip.dataset.mode = s.mode;
    const extra = s.pending ? ` · ${s.pending} baris tertahan` : '';
    chip.title = s.mode === 'on' ? `Menulis ${s.file}` : `${s.reason}${extra}`;
  }
  renderChip(client.status());

  async function saveSession({ session, view, typeLabel, factor, makePng }) {
    let pngBase64 = '';
    try {
      pngBase64 = await blobToBase64(await makePng());
    } catch { /* Jurnal tetap disimpan tanpa grafik. */ }
    const body = {
      name: session.name, type: session.type, csv: sessionCsv(session), pngBase64,
      startedAt: session.startedAt, stoppedAt: session.stoppedAt,
      readme: sessionReadme(session, view, {
        typeLabel, source: getSource(), factor, logFile: client.status().file, page: location.href,
      }),
    };
    try {
      const r = await client.saveSession(body);
      notify('info', `Jurnal sesi tersimpan di ${r.folder} (${r.logLines} baris log).`);
    } catch (err) {
      notify('warn', `Jurnal sesi tidak tersimpan ke disk: ${err.message}`);
    }
  }

  function buildDialog() {
    const d = document.createElement('dialog');
    d.className = 'bug-dialog';
    d.setAttribute('aria-labelledby', 'bugDialogTitle');
    d.innerHTML = `
      <form method="dialog" novalidate>
        <h2 class="kicker" id="bugDialogTitle">LAPORKAN BUG</h2>
        <p class="hint">Disimpan ke <code>logs/bug/</code> bersama log Serial 10 menit terakhir dan status dashboard.
          Tidak dikirim ke mana pun.</p>
        <label class="bug-field"><span class="label">JUDUL SINGKAT</span>
          <input class="input" name="title" maxlength="60" required placeholder="mis. TARE ditolak terus"></label>
        <label class="bug-field"><span class="label">APA YANG TERJADI</span>
          <textarea class="input" name="what" rows="3" required></textarea></label>
        <label class="bug-field"><span class="label">YANG DIHARAPKAN</span>
          <textarea class="input" name="expected" rows="2"></textarea></label>
        <label class="bug-field"><span class="label">LANGKAH SEBELUM BUG</span>
          <textarea class="input" name="steps" rows="3" placeholder="1. ...&#10;2. ..."></textarea></label>
        <p class="bug-status" role="status" aria-live="polite"></p>
        <div class="bug-actions">
          <button class="btn ghost" type="button" data-bug="cancel">Batal</button>
          <button class="btn primary" type="submit">Simpan laporan</button>
        </div>
      </form>`;
    document.body.append(d);
    const form = d.querySelector('form');
    const statusEl = d.querySelector('.bug-status');
    d.querySelector('[data-bug="cancel"]').addEventListener('click', () => d.close());
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const report = {
        title: String(f.get('title') ?? '').trim(), what: String(f.get('what') ?? ''),
        expected: String(f.get('expected') ?? ''), steps: String(f.get('steps') ?? ''),
      };
      if (!report.title || !report.what.trim()) {
        statusEl.textContent = 'Judul dan "apa yang terjadi" wajib diisi.';
        statusEl.dataset.level = 'warn';
        return;
      }
      statusEl.textContent = 'Menyimpan…';
      statusEl.dataset.level = 'info';
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        const ctx = {
          createdAt: Date.now(), source: getSource(), logFile: client.status().file,
          page: location.href, userAgent: navigator.userAgent,
        };
        const lines = client.recentLines();
        const r = await client.saveBug(bugBundle(report, ctx, lines, getState(), capture.text(), lookupName));
        let copied = false;
        try {
          await navigator.clipboard.writeText(r.folder);
          copied = true;
        } catch { /* Clipboard bisa ditolak browser; path tetap ditampilkan. */ }
        d.close();
        form.reset();
        statusEl.textContent = '';
        notify('info', `Bug tersimpan di ${r.folder}${copied ? ' (path disalin)' : ''}. Tempel path ini ke Claude.`);
      } catch (err) {
        statusEl.textContent = err.message;
        statusEl.dataset.level = 'error';
      } finally {
        submit.disabled = false;
      }
    });
    return d;
  }

  return {
    client,
    saveSession,
    openBugDialog() {
      dialog ??= buildDialog();
      dialog.querySelector('.bug-status').textContent = '';
      dialog.showModal();
      dialog.querySelector('[name="title"]').focus();
    },
  };
}
