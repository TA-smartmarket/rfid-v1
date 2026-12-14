// Konsol ringkas di DOM, dipakai index.html dan monitor.html.
// Isi baris berasal dari formatConsoleLine() di console-format.js.

export class ConsoleView {
  constructor(el, { max = 800 } = {}) {
    this.el = el;
    this.max = max;
    this.rows = [];
    this.filter = { sensor: true, telemetry: true };   // true = sembunyikan
    el.addEventListener('click', (e) => this.toggleFrom(e.target));
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (!e.target.closest?.('.cl[data-json]')) return;
      e.preventDefault();
      this.toggleFrom(e.target);
    });
  }

  isHidden(row) {
    return row.hidden === 'tx' || (row.hidden !== null && this.filter[row.hidden] === true);
  }

  add(row) {
    if (!row || row.hidden === 'tx') return;   // [TX-SIMULASI] tidak pernah ditampilkan.
    this.rows.push(row);
    if (this.rows.length > this.max) this.rows.splice(0, this.rows.length - this.max);
    if (this.isHidden(row)) return;
    const atBottom = this.el.scrollTop + this.el.clientHeight >= this.el.scrollHeight - 20;
    this.el.append(rowElement(row));
    while (this.el.querySelectorAll('.cl').length > this.max) this.el.firstElementChild.remove();
    if (atBottom) this.el.scrollTop = this.el.scrollHeight;
  }

  setFilter(name, hide) {
    this.filter[name] = hide;
    this.rebuild();
  }

  rebuild() {
    this.el.textContent = '';
    for (const row of this.rows) if (!this.isHidden(row)) this.el.append(rowElement(row));
    this.el.scrollTop = this.el.scrollHeight;
  }

  clear() {
    this.rows = [];
    this.el.textContent = '';
  }

  // Klik baris payload membuka JSON mentah di bawahnya; klik lagi menutupnya.
  toggleFrom(target) {
    const line = target.closest?.('.cl[data-json]');
    if (!line || !this.el.contains(line)) return;
    const open = line.nextElementSibling?.classList.contains('cl-json');
    if (open) {
      line.nextElementSibling.remove();
    } else {
      const pre = document.createElement('pre');
      pre.className = 'cl-json';
      pre.textContent = line.json;
      line.after(pre);
    }
    line.setAttribute('aria-expanded', String(!open));
  }
}

function span(className, text) {
  const s = document.createElement('span');
  s.className = className;
  s.textContent = text;
  return s;
}

function rowElement(row) {
  const div = document.createElement('div');
  div.className = `cl lvl-${row.level}`;
  div.append(span('cl-time', row.time), span('cl-seq', row.seq));
  if (row.head) div.append(span('cl-head', row.head));
  if (row.body) div.append(span('cl-body', row.body));
  if (row.json) {
    div.dataset.json = '1';
    div.json = row.json;
    div.tabIndex = 0;
    div.setAttribute('role', 'button');
    div.setAttribute('aria-expanded', 'false');
    div.title = 'Klik untuk melihat JSON mentah';
  }
  return div;
}
