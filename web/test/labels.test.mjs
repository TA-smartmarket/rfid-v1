import test from 'node:test';
import assert from 'node:assert/strict';
import { placeColumn, splitSides } from '../js/labels.js';
import { hslToHex, colorForUid } from '../js/layout.js';

test('placeColumn: tidak tumpang tindih dan tetap di dalam batas', () => {
  const entries = Array.from({ length: 8 }, (_, i) => ({ id: `L${i}`, y: 200 + (i % 3), h: 40 }));
  const ys = placeColumn(entries, 0, 500, 6);
  const sorted = [...ys.values()].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] - sorted[i - 1] >= 46 - 1e-9);
  assert.ok(sorted[0] - 20 >= 0);
  assert.ok(sorted.at(-1) + 20 <= 500);
});

test('placeColumn: label yang sudah renggang tidak dipindah', () => {
  const ys = placeColumn([{ id: 'a', y: 100, h: 30 }, { id: 'b', y: 300, h: 30 }], 0, 600);
  assert.equal(ys.get('a'), 100);
  assert.equal(ys.get('b'), 300);
});

test('placeColumn: dekat batas bawah didorong ke atas', () => {
  const ys = placeColumn([{ id: 'a', y: 590, h: 40 }, { id: 'b', y: 595, h: 40 }], 0, 600, 0);
  assert.equal(ys.get('b'), 580);
  assert.equal(ys.get('a'), 540);
});

test('splitSides menyeimbangkan sisi kiri/kanan', () => {
  const pts = Array.from({ length: 9 }, (_, i) => ({ x: i, y: 0 }));
  const { left, right } = splitSides(pts, 100);   // semua di kiri tengah
  assert.ok(Math.abs(left.length - right.length) <= 2);
  assert.equal(left.length + right.length, 9);
  // Yang dipindah ke kanan adalah titik paling kanan.
  assert.ok(Math.min(...right.map((p) => p.x)) > Math.max(...left.map((p) => p.x)));
});

test('hslToHex', () => {
  assert.equal(hslToHex(0, 100, 50), '#ff0000');
  assert.equal(hslToHex(120, 100, 50), '#00ff00');
  assert.equal(hslToHex(240, 100, 50), '#0000ff');
  assert.match(colorForUid('04AB12CD').hex, /^#[0-9a-f]{6}$/);
});
