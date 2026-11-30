// Render panel samping. Menerima view model; tidak menyimpan state bisnis.

import { formatKg, formatSignedKg, formatRupiah, formatClock, escapeHtml } from './format.js';
import { icon } from './monitor/icons.js';

const $ = (id) => document.getElementById(id);
const ICON = { success: '✓', warn: '!', error: '✕', info: '·' };
const MAX_LOG = 300;
const MAX_CONSOLE = 800;

export class Dashboard {
  constructor() {
    this.el = {
      conn: $('conn'), connText: $('connText'), trolleyId: $('trolleyId'), trolleySelect: $('trolleySelect'),
      liveWeight: $('liveWeight'), liveSub: $('liveSub'), chips: $('chips'),
      sumCount: $('sumCount'), sumPrice: $('sumPrice'), sumWeight: $('sumWeight'),
      discrepancy: $('discrepancy'), pendingBox: $('pendingBox'),
      items: $('items'), itemsEmpty: $('itemsEmpty'), stageEmpty: $('stageEmpty'),
      log: $('log'), logBadge: $('logBadge'), console: $('console'), toasts: $('toasts'),
      catalogBody: $('catalogBody'),
    };
    this.itemsSignature = '';
    this.chipsSignature = '';
    this.unreadAlerts = 0;
    this.logVisible = true;
    this.consoleFilter = { hideSensor: true, hideJson: false };
    this.consoleLines = [];
  }

  setConnection(state, text) {
    this.el.conn.dataset.state = state;
    this.el.connText.textContent = text;
  }

  // ---- Kartu troli ----
  renderTrolley(vm) {
    const { el } = this;
    el.trolleyId.textContent = vm.deviceId ?? '—';
    el.liveWeight.textContent = vm.weightText;
    el.liveWeight.classList.toggle('stale', !vm.fresh);
    el.liveSub.textContent = vm.subText;

    const chipsSig = JSON.stringify(vm.chips);
    if (chipsSig !== this.chipsSignature) {
      this.chipsSignature = chipsSig;
      el.chips.innerHTML = vm.chips.map((c) =>
        `<li class="${c.level}" title="${escapeHtml(c.title ?? '')}">${escapeHtml(c.text)}</li>`).join('');
    }
    el.sumCount.textContent = String(vm.count);
    el.sumPrice.textContent = formatRupiah(vm.totalPrice);
    el.sumPrice.title = vm.unknownPriceCount ? `${vm.unknownPriceCount} barang tanpa harga tidak dihitung` : '';
    el.sumWeight.textContent = formatKg(vm.itemsWeightG);

    if (vm.discrepancyG !== null) {
      el.discrepancy.classList.remove('hidden');
      el.discrepancy.innerHTML =
        icon('triangle-alert', 16) +
        `<div><b>selisih ${formatSignedKg(vm.discrepancyG)}</b> antara berat terukur dan barang terdaftar · ` +
        (vm.discrepancyG > 0
          ? 'ada beban tanpa scan di troli, atau TARE perlu diulang'
          : 'ada barang keluar tanpa scan, atau titik nol bergeser') + '</div>';
    } else {
      el.discrepancy.classList.add('hidden');
    }

    if (vm.pending) {
      const p = vm.pending;
      el.pendingBox.classList.remove('hidden');
      const pct = Math.max(0, Math.min(100, (p.remainingMs / 10000) * 100));
      el.pendingBox.innerHTML =
        `<div><b>${p.mode === 'remove' ? 'Angkat' : 'Masukkan'}</b> ${escapeHtml(p.name)} ` +
        `<code>${escapeHtml(p.uid)}</code> · ${Math.ceil(p.remainingMs / 1000)} dtk</div>` +
        `<div class="bar"><i style="width:${pct}%"></i></div>`;
    } else {
      el.pendingBox.classList.add('hidden');
    }

    const opts = vm.trolleys;
    el.trolleySelect.classList.toggle('hidden', opts.length < 2);
    const optSig = opts.join('|');
    if (el.trolleySelect.dataset.sig !== optSig) {
      el.trolleySelect.dataset.sig = optSig;
      el.trolleySelect.innerHTML = opts.map((id) => `<option>${escapeHtml(id)}</option>`).join('');
    }
    if (vm.deviceId) el.trolleySelect.value = vm.deviceId;
  }

  // ---- Daftar barang ----
  renderItems(items, { highlightUid }) {
    const { el } = this;
    const sig = JSON.stringify(items.map((i) => [i.uid, i.name, i.weightG, i.price, i.verify, i.known]));
    if (sig !== this.itemsSignature) {
      this.itemsSignature = sig;
      el.items.innerHTML = items.map((i) => {
        const verify = i.verify === 'ok'
          ? '<span class="verify ok">✓ sesuai nominal</span>'
          : i.verify === 'mismatch'
            ? `<span class="verify mismatch">! beda ${formatSignedKg(i.verifyDiff)} dari nominal</span>`
            : '';
        return `<li class="item" data-uid="${escapeHtml(i.uid)}">` +
          `<span class="swatch" style="background:${i.color}" aria-hidden="true"></span>` +
          `<span class="nm${i.known ? '' : ' unknown'}">${escapeHtml(i.name)}</span>` +
          `<span class="wt">${formatKg(i.weightG)}</span>` +
          `<span class="sub"><code>${escapeHtml(i.uid)}</code>${verify}` +
          '<span class="row-actions">' +
          `<button class="link" data-action="product" data-uid="${escapeHtml(i.uid)}" type="button">${i.known ? 'Ubah' : 'Daftarkan'}</button>` +
          `<button class="link" data-action="remove" data-uid="${escapeHtml(i.uid)}" type="button" aria-label="Hapus ${escapeHtml(i.name)} dari keranjang web">Hapus</button>` +
          '</span></span>' +
          `<span class="pr">${i.price === null ? '—' : formatRupiah(i.price)}</span>` +
          '</li>';
      }).join('');
    }
    for (const li of el.items.children) li.classList.toggle('active', li.dataset.uid === highlightUid);
    el.itemsEmpty.classList.toggle('hidden', items.length > 0);
    el.stageEmpty.classList.toggle('hidden', items.length > 0);
  }

  flashItem(uid) {
    const li = [...this.el.items.children].find((x) => x.dataset.uid === uid);
    if (!li) return;
    li.classList.remove('flash');
    void li.offsetWidth;
    li.classList.add('flash');
  }

  scrollToItem(uid) {
    const li = [...this.el.items.children].find((x) => x.dataset.uid === uid);
    li?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---- Log event ----
  log(note, time = Date.now()) {
    const li = document.createElement('li');
    li.className = note.level;
    li.innerHTML = `<time>${formatClock(time)}</time><span class="ic" aria-label="${note.level}">${ICON[note.level] ?? '·'}</span>` +
      `<span>${escapeHtml(note.message)}${note.deviceId ? ` <span class="dev">${escapeHtml(note.deviceId)}</span>` : ''}</span>`;
    this.el.log.prepend(li);
    while (this.el.log.children.length > MAX_LOG) this.el.log.lastElementChild.remove();
    if (!this.logVisible && (note.level === 'error' || note.level === 'warn')) {
      this.unreadAlerts += 1;
      this.el.logBadge.textContent = String(this.unreadAlerts);
      this.el.logBadge.classList.remove('hidden');
    }
  }

  setLogVisible(visible) {
    this.logVisible = visible;
    if (visible) {
      this.unreadAlerts = 0;
      this.el.logBadge.classList.add('hidden');
    }
  }

  toast(note) {
    const div = document.createElement('div');
    div.className = `toast ${note.level}`;
    div.textContent = note.message;
    this.el.toasts.prepend(div);
    while (this.el.toasts.children.length > 3) this.el.toasts.lastElementChild.remove();
    setTimeout(() => {
      div.classList.add('out');
      setTimeout(() => div.remove(), 350);
    }, note.level === 'error' ? 6000 : 3500);
  }

  // ---- Konsol serial mentah ----
  consoleLine(text, kind) {
    this.consoleLines.push({ text, kind });
    if (this.consoleLines.length > MAX_CONSOLE) this.consoleLines.splice(0, this.consoleLines.length - MAX_CONSOLE);
    if (this.isConsoleHidden(kind)) return;
    const c = this.el.console;
    const atBottom = c.scrollTop + c.clientHeight >= c.scrollHeight - 20;
    c.append(this.consoleSpan(text, kind));
    while (c.childNodes.length > MAX_CONSOLE) c.firstChild.remove();
    if (atBottom) c.scrollTop = c.scrollHeight;
  }

  isConsoleHidden(kind) {
    return (kind === 'sensor' && this.consoleFilter.hideSensor) ||
      (kind === 'payload' && this.consoleFilter.hideJson);
  }

  consoleSpan(text, kind) {
    const span = document.createElement('span');
    span.className = { payload: 'json', sensor: 'muted', tx: 'tx', boot: 'sys', invalid: 'sys' }[kind] ?? '';
    span.textContent = `${text}\n`;
    return span;
  }

  rebuildConsole() {
    const c = this.el.console;
    c.textContent = '';
    for (const l of this.consoleLines) if (!this.isConsoleHidden(l.kind)) c.append(this.consoleSpan(l.text, l.kind));
    c.scrollTop = c.scrollHeight;
  }

  clearConsole() {
    this.consoleLines = [];
    this.el.console.textContent = '';
  }

  // ---- Katalog ----
  renderCatalog(catalog) {
    const keys = new Set([...catalog.base.keys(), ...catalog.local.keys()]);
    const rows = [...keys].sort().map((uid) => {
      const e = catalog.get(uid);
      return `<tr data-uid="${escapeHtml(uid)}" tabindex="0"><td><code>${escapeHtml(uid)}</code>` +
        `${catalog.local.has(uid) ? '<span class="local">LOKAL</span>' : ''}</td>` +
        `<td>${escapeHtml(e.name)}</td><td class="num">${e.weight_g ? `${e.weight_g} g` : '—'}</td>` +
        `<td class="num">${e.price === undefined ? '—' : formatRupiah(e.price)}</td></tr>`;
    });
    this.el.catalogBody.innerHTML = rows.join('') ||
      '<tr><td colspan="4">katalog kosong</td></tr>';
  }
}

