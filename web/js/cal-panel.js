// Panel wizard kalibrasi C di konsol (index.html dan monitor.html).
// Status dibaca dari event firmware lewat cal-wizard.js; perintah dikirim lewat send().
import { applyCalLine, calWizardView, createCalWizard } from './cal-wizard.js';

export class CalPanel {
  // root: elemen kosong yang akan diisi. send: (perintah) => void.
  constructor(root, { send, now = () => Date.now() }) {
    this.root = root;
    this.send = send;
    this.now = now;
    this.state = createCalWizard();
    this.timer = null;
    root.classList.add('cal-panel');
    root.hidden = true;
    root.setAttribute('role', 'status');
    root.innerHTML = `
      <div class="cal-head">
        <span class="kicker">KALIBRASI</span>
        <span class="cal-step"></span>
      </div>
      <p class="cal-instr"></p>
      <form class="cal-form" novalidate>
        <label class="cal-mass">
          <span class="label">MASSA (g)</span>
          <input class="input" type="number" inputmode="decimal" min="10" step="any"
            placeholder="contoh 500" aria-label="Massa beban acuan dalam gram">
        </label>
        <button class="btn primary sm" type="submit">Kirim</button>
        <button class="btn ghost sm" type="button" data-cal="cancel">Batal (X)</button>
      </form>`;
    this.el = {
      step: root.querySelector('.cal-step'),
      instr: root.querySelector('.cal-instr'),
      form: root.querySelector('.cal-form'),
      mass: root.querySelector('.cal-mass'),
      input: root.querySelector('input'),
      submit: root.querySelector('button[type="submit"]'),
      cancel: root.querySelector('[data-cal="cancel"]'),
    };
    this.el.form.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = this.el.input.value.trim();
      if (!value || Number(value) < 10) {
        this.el.input.setCustomValidity('Isi massa beban acuan dalam gram, minimal 10 g.');
        this.el.input.reportValidity();
        return;
      }
      this.el.input.setCustomValidity('');
      this.send(value);
      this.el.input.value = '';
    });
    this.el.input.addEventListener('input', () => this.el.input.setCustomValidity(''));
    this.el.cancel.addEventListener('click', () => this.send('X'));
  }

  // parsed: hasil parseLine() untuk setiap baris dari sumber data.
  line(parsed, atMs = this.now()) {
    const next = applyCalLine(this.state, parsed, atMs);
    if (next === this.state) return;
    this.state = next;
    this.render();
  }

  render() {
    const v = calWizardView(this.state, this.now());
    const r = this.root;
    const wasActive = r.dataset.active === 'true';
    r.hidden = !v.visible;
    r.dataset.active = String(v.active);
    r.dataset.result = v.result ?? '';
    this.el.step.textContent = v.title;
    this.el.instr.textContent = v.active ? v.instruction : (v.message ?? '');
    this.el.form.hidden = !v.active;
    this.el.mass.hidden = !v.massEnabled;
    this.el.submit.hidden = !v.massEnabled;
    this.el.input.disabled = !v.massEnabled;
    if (v.massEnabled && !wasActive) this.el.input.value = '';
    if (v.massEnabled && document.activeElement?.tagName !== 'INPUT') this.el.input.focus({ preventScroll: true });
    // Perbarui berkala selama panel tampil (pengaman 65 detik dan pesan hasil).
    if (v.visible && !this.timer) this.timer = setInterval(() => this.render(), 1000);
    if (!v.visible && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
