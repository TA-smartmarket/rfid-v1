// Menangkap error console browser untuk laporan bug (paling banyak 50 entri terakhir).
// win: objek window (atau tiruan saat dites). Dipasang sekali saat halaman dimuat.

export const MAX_CONSOLE_ENTRIES = 50;

export function installConsoleCapture(win, { now = () => Date.now(), max = MAX_CONSOLE_ENTRIES } = {}) {
  const entries = [];
  const add = (kind, message) => {
    entries.push({ t: now(), kind, message: String(message).slice(0, 2000) });
    if (entries.length > max) entries.splice(0, entries.length - max);
  };
  win.addEventListener?.('error', (e) => add('error', `${e.message ?? e} @ ${e.filename ?? '?'}:${e.lineno ?? '?'}`));
  win.addEventListener?.('unhandledrejection', (e) => add('promise', e.reason?.stack ?? e.reason ?? 'unhandledrejection'));
  const original = win.console?.error;
  if (typeof original === 'function') {
    win.console.error = (...args) => {
      add('console.error', args.map((a) => (a instanceof Error ? a.stack ?? a.message : typeof a === 'string' ? a : safeJson(a))).join(' '));
      original.apply(win.console, args);
    };
  }
  return {
    entries: () => entries.slice(),
    text: () => entries.map((e) => `${new Date(e.t).toISOString()} [${e.kind}] ${e.message}`).join('\n') + (entries.length ? '\n' : ''),
  };
}

function safeJson(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
