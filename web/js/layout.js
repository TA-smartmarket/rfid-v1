// Penumpukan bola barang di dalam keranjang. Murni dan deterministik:
// UID yang sama selalu jatuh ke titik yang sama jika urutannya sama.

export const BASKET = { width: 0.9, depth: 0.56, height: 0.42 };
const STEP = 0.015;

export function hashString(text) {
  let h = 0x811c9dc5;  // FNV-1a 32 bit
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// Akar pangkat tiga: volume bola sebanding dengan berat.
export function radiusForWeight(weightG) {
  const g = Math.max(1, Math.abs(Number(weightG) || 0));
  const r = 0.05 * Math.cbrt(g / 150);
  return Math.min(0.13, Math.max(0.03, r));
}

// Warna HSL tetap untuk UID; hue dijauhkan dari merah (dipakai untuk peringatan).
export function colorForUid(uid) {
  const h = hashString(uid);
  const hue = 40 + (h % 280);
  const sat = 55 + ((h >>> 9) % 25);
  const light = 48 + ((h >>> 17) % 12);
  return { hue, sat, light, css: `hsl(${hue} ${sat}% ${light}%)`, hex: hslToHex(hue, sat, light) };
}

export function hslToHex(h, s, l) {
  s /= 100;
  l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const byte = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${byte(f(0))}${byte(f(8))}${byte(f(4))}`;
}

// Titik jatuh pilihan untuk UID, di dalam alas keranjang.
function dropTarget(uid, radius, basket) {
  const h = hashString(`drop:${uid}`);
  const fx = (h & 0xffff) / 0xffff;
  const fz = (h >>> 16) / 0xffff;
  return {
    x: (fx - 0.5) * (basket.width - 2 * radius),
    z: (fz - 0.5) * (basket.depth - 2 * radius),
  };
}

// Tinggi pusat bola jika diletakkan di (x, z) di atas bola yang sudah ada.
export function restingHeight(x, z, radius, placed) {
  let y = radius;
  for (const b of placed) {
    const dx = x - b.x;
    const dz = z - b.z;
    const reach = radius + b.radius;
    const d2 = dx * dx + dz * dz;
    if (d2 < reach * reach) y = Math.max(y, b.y + Math.sqrt(reach * reach - d2));
  }
  return y;
}

// items: [{ uid, radius }] sesuai urutan masuk.
// Hasil: Map uid -> { x, y, z, radius } (y = pusat bola, 0 = alas keranjang).
export function layoutItems(items, basket = BASKET) {
  const placed = [];
  const result = new Map();
  for (const item of items) {
    const r = Math.min(item.radius, basket.width / 2, basket.depth / 2);
    const target = dropTarget(item.uid, r, basket);
    const halfW = basket.width / 2 - r;
    const halfD = basket.depth / 2 - r;
    let best = null;
    for (let x = -halfW; x <= halfW + 1e-9; x += STEP) {
      for (let z = -halfD; z <= halfD + 1e-9; z += STEP) {
        const y = restingHeight(x, z, r, placed);
        const dist = Math.hypot(x - target.x, z - target.z);
        // Utamakan posisi terendah (gravitasi), lalu dekat titik jatuh.
        const score = y * 4 + dist * 0.25;
        if (best === null || score < best.score) best = { x, y, z, score };
      }
    }
    const pos = { x: best.x, y: best.y, z: best.z, radius: r };
    placed.push(pos);
    result.set(item.uid, pos);
  }
  return result;
}
