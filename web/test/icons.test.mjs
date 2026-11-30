import test from 'node:test';
import assert from 'node:assert/strict';
import { icon, ICON_NAMES } from '../js/monitor/icons.js';

test('icons: sepuluh ikon spec 5.1 + empat ikon index.html', () => {
  assert.deepEqual([...ICON_NAMES].sort(), [
    'circle-check', 'download', 'maximize', 'message-square-text', 'play', 'refresh-cw', 'rotate-ccw',
    'shopping-cart', 'square', 'terminal', 'trash-2', 'triangle-alert', 'usb', 'wifi',
  ]);
});

test('icons: svg dekoratif dengan ukuran yang diminta', () => {
  for (const name of ICON_NAMES) {
    const svg = icon(name, 20);
    assert.match(svg, /^<svg [^>]*viewBox="0 0 24 24"[^>]*>.+<\/svg>$/);
    assert.match(svg, /aria-hidden="true"/);
    assert.match(svg, /width="20" height="20"/);
  }
  assert.match(icon('usb'), /width="16"/);
});

test('icons: nama tidak dikenal melempar error', () => {
  assert.throws(() => icon('trash'), /ikon tidak dikenal: trash/);
});
