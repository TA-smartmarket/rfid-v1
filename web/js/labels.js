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
