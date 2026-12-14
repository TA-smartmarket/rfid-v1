import test from 'node:test';
import assert from 'node:assert/strict';
import { Catalog, parseCatalog, normalizeUid } from '../js/catalog.js';
import { layoutItems, radiusForWeight, colorForUid, restingHeight, BASKET } from '../js/layout.js';
import { formatKg, formatSignedKg, formatRupiah, escapeHtml } from '../js/format.js';

test('normalizeUid', () => {
  assert.equal(normalizeUid('04:ab:12:cd'), '04AB12CD');
  assert.equal(normalizeUid(null), '');
});

test('parseCatalog menerima dua bentuk dan membuang entri rusak', () => {
  const a = parseCatalog({ '04ab12cd': { name: 'Teh', price: 5000, weight_g: 250 }, XX: { price: 1 } });
  assert.equal(a.size, 1);
  assert.deepEqual(a.get('04AB12CD'), { name: 'Teh', price: 5000, weight_g: 250 });
  const b = parseCatalog({ products: { A1: { name: 'Kopi', price: -3 } } });
  assert.deepEqual(b.get('A1'), { name: 'Kopi' });
  assert.equal(parseCatalog(null).size, 0);
});

test('Catalog: katalog lokal, verifikasi berat, dan ekspor', () => {
  const c = new Catalog(parseCatalog({ A1: { name: 'Teh', price: 5000, weight_g: 250 } }));
  assert.equal(c.lookup('a1').name, 'Teh');
  assert.equal(c.lookup('ZZ').known, false);
  assert.equal(c.verify('A1', 255).result, 'ok');
  assert.equal(c.verify('A1', -255).result, 'ok', 'delta keluar bernilai negatif');
  assert.equal(c.verify('A1', 400).result, 'mismatch');
  assert.equal(c.verify('ZZ', 1).result, 'unknown');
  assert.equal(c.setLocal('A1', { name: 'Teh Botol', price: 6000 }), true);
  assert.equal(c.lookup('A1').name, 'Teh Botol');
  assert.equal(c.setLocal('A2', { name: '  ' }), false);
  assert.deepEqual(c.exportJSON(), { products: { A1: { name: 'Teh Botol', price: 6000 } } });
  // File ekspor dapat diimpor kembali tanpa kehilangan entri.
  assert.deepEqual([...parseCatalog(c.exportJSON())], [...c.local]);
  assert.equal(c.deleteLocal('a1'), true);
  assert.equal(c.lookup('A1').known, false);
  assert.equal(new Catalog().lookup('A1').known, false, 'katalog kosong tanpa catalog.json');
});

test('radiusForWeight monoton dan dibatasi', () => {
  assert.ok(radiusForWeight(100) < radiusForWeight(1000));
  assert.equal(radiusForWeight(0), 0.03);
  assert.equal(radiusForWeight(1e9), 0.13);
  assert.equal(radiusForWeight(-500), radiusForWeight(500));
});

test('colorForUid deterministik dan menghindari merah', () => {
  assert.deepEqual(colorForUid('04AB12CD'), colorForUid('04AB12CD'));
  for (const uid of ['00', '01', 'FF', 'DEADBEEF', '04AB12CD']) {
    const { hue } = colorForUid(uid);
    assert.ok(hue >= 40 && hue < 320);
  }
});

test('restingHeight menumpuk di atas bola lain', () => {
  assert.equal(restingHeight(0, 0, 0.05, []), 0.05);
  const y = restingHeight(0, 0, 0.05, [{ x: 0, y: 0.05, z: 0, radius: 0.05 }]);
  assert.ok(Math.abs(y - 0.15) < 1e-9);
});

test('layoutItems: di dalam keranjang, tidak saling tembus, deterministik', () => {
  const items = Array.from({ length: 30 }, (_, i) => ({
    uid: `UID${i}`, radius: radiusForWeight(100 + i * 60),
  }));
  const pos = layoutItems(items);
  const again = layoutItems(items);
  assert.deepEqual([...pos.entries()], [...again.entries()]);
  const list = [...pos.values()];
  for (const p of list) {
    assert.ok(Math.abs(p.x) + p.radius <= BASKET.width / 2 + 1e-6);
    assert.ok(Math.abs(p.z) + p.radius <= BASKET.depth / 2 + 1e-6);
    assert.ok(p.y >= p.radius - 1e-9);
  }
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      assert.ok(d >= a.radius + b.radius - 1e-6, `bola ${i} dan ${j} bertabrakan`);
    }
  }
});

test('format', () => {
  assert.equal(formatKg(174), '0.174 kg');
  assert.equal(formatKg(-0.2), '0.000 kg');
  assert.equal(formatKg(null), '—');
  assert.equal(formatSignedKg(-250), '−0.250 kg');
  assert.equal(formatSignedKg(250), '+0.250 kg');
  assert.match(formatRupiah(3500), /3\.500/);
  assert.equal(escapeHtml('<a href="x">'), '&lt;a href=&quot;x&quot;&gt;');
});
