// Penempatan label di kolom kiri/kanan troli agar tidak saling tumpuk. Murni.

// entries: [{ id, y, h }] y = posisi layar yang diinginkan (pusat label).
// Hasil: Map id -> y pusat label setelah dirapikan di dalam [top, bottom].
export function placeColumn(entries, top, bottom, gap = 6) {
  const sorted = [...entries].sort((a, b) => a.y - b.y);
  const ys = sorted.map((e) => e.y);
  // Dorong ke bawah agar tidak tumpang tindih.
  for (let i = 0; i < sorted.length; i++) {
    const minY = i === 0
      ? top + sorted[i].h / 2
      : ys[i - 1] + sorted[i - 1].h / 2 + gap + sorted[i].h / 2;
    ys[i] = Math.max(ys[i], minY);
  }
  // Jika melewati batas bawah, dorong balik ke atas.
  for (let i = sorted.length - 1; i >= 0; i--) {
    const maxY = i === sorted.length - 1
      ? bottom - sorted[i].h / 2
      : ys[i + 1] - sorted[i + 1].h / 2 - gap - sorted[i].h / 2;
    ys[i] = Math.min(ys[i], maxY);
  }
  return new Map(sorted.map((e, i) => [e.id, ys[i]]));
}

// Membagi titik layar ke kolom kiri/kanan berdasarkan garis tengah troli,
// lalu menyeimbangkan jika satu sisi jauh lebih penuh.
export function splitSides(points, centerX) {
  const left = [];
  const right = [];
  for (const p of points) (p.x < centerX ? left : right).push(p);
  const move = (from, to, pickLeftmost) => {
    from.sort((a, b) => a.x - b.x);
    to.push(pickLeftmost ? from.shift() : from.pop());
  };
  while (left.length > right.length + 2) move(left, right, false);
  while (right.length > left.length + 2) move(right, left, true);
  return { left, right };
}

// ---- Kartu label yang digeser pengguna (disematkan) ----

// Jepit pojok kiri-atas kartu w x h agar seluruh kartu tetap di dalam area width x height.
export function clampBox(x, y, w, h, width, height, margin = 6) {
  return {
    x: Math.max(margin, Math.min(width - w - margin, x)),
    y: Math.max(margin, Math.min(height - h - margin, y)),
  };
}

// Posisi sematan disimpan sebagai fraksi overlay agar tetap masuk akal saat ukuran berubah.
export function pinFromPixels(x, y, w, h, width, height, margin = 6) {
  const c = clampBox(x, y, w, h, width, height, margin);
  return { fx: width > 0 ? c.x / width : 0, fy: height > 0 ? c.y / height : 0 };
}

export function pinToPixels(pin, w, h, width, height, margin = 6) {
  return clampBox(pin.fx * width, pin.fy * height, w, h, width, height, margin);
}

// Sisi tempat garis menempel, sama dengan kolom: 'left' = tepi kanan kartu (kartu di kiri
// bola), 'right' = tepi kiri kartu. Dipilih tepi yang lebih dekat ke bola.
export function nearestSide(ballX, box) {
  return Math.abs(ballX - (box.x + box.w)) <= Math.abs(ballX - box.x) ? 'left' : 'right';
}

// Garis penunjuk bersiku dari tepi bola (x, y, r) ke sisi kartu.
export function leaderPath(ball, box, side) {
  const anchorX = side === 'left' ? box.x + box.w : box.x;
  const ly = box.y + box.h / 2;
  const bx = ball.x + (side === 'left' ? -ball.r : ball.r);
  const elbow = side === 'left' ? anchorX + 12 : anchorX - 12;
  return `M${bx.toFixed(1)},${ball.y.toFixed(1)} L${elbow.toFixed(1)},${ly.toFixed(1)} L${anchorX.toFixed(1)},${ly.toFixed(1)}`;
}
