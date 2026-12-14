import test from 'node:test';
import assert from 'node:assert/strict';
import {
  placeColumn, splitSides, clampBox, pinFromPixels, pinToPixels, nearestSide, leaderPath,
} from '../js/labels.js';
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

test('kartu tersemat: dijepit di dalam overlay dan disimpan sebagai fraksi', () => {
  assert.deepEqual(clampBox(-50, 900, 160, 40, 800, 600), { x: 6, y: 554 });
  assert.deepEqual(clampBox(300, 200, 160, 40, 800, 600), { x: 300, y: 200 });
  const pin = pinFromPixels(400, 300, 160, 40, 800, 600);
  assert.deepEqual(pin, { fx: 0.5, fy: 0.5 });
  // Overlay mengecil: posisi ikut skala lalu tetap dijepit agar kartu terlihat utuh.
  assert.deepEqual(pinToPixels(pin, 160, 40, 400, 300), { x: 200, y: 150 });
  assert.deepEqual(pinToPixels({ fx: 0.95, fy: 0.95 }, 160, 40, 400, 300), { x: 234, y: 254 });
  assert.deepEqual(pinFromPixels(10, 10, 160, 40, 0, 0), { fx: 0, fy: 0 }, 'overlay belum berukuran');
});

test('garis penunjuk: sisi terdekat dan bentuk siku sama dengan penataan kolom', () => {
  const box = { x: 100, y: 80, w: 160, h: 40 };
  assert.equal(nearestSide(400, box), 'left');
  assert.equal(nearestSide(150, box), 'right');
  assert.equal(nearestSide(230, box), 'left', 'bola di bawah kartu: tepi terdekat');
  assert.equal(leaderPath({ x: 400, y: 200, r: 10 }, box, 'left'), 'M390.0,200.0 L272.0,100.0 L260.0,100.0');
  assert.equal(leaderPath({ x: 50, y: 200, r: 10 }, box, 'right'), 'M60.0,200.0 L88.0,100.0 L100.0,100.0');
});
