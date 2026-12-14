# Desain: dashboard gabungan troli 3D + monitor sensor

Dibuat 30 November 2026. Pengguna memilih opsi A: troli 3D, grafik berat/raw/noise, dan sesi uji terlihat di satu layar saat menguji alat. Pengguna meminta langsung diimplementasikan.

**Pembaruan:** atas permintaan pengguna, halaman gabungan lalu memakai Monolith Design System (gelap saja, tanpa tombol tema). Bagian "Tata letak" tetap berlaku; gaya visualnya mengikuti `monitor.html`.

**Status:** diimplementasikan dan diverifikasi pada hari yang sama (hasil di CLAUDE.md bagian 13). Temuan saat implementasi: `style.css` belum punya aturan `[hidden]`, sehingga tombol ber-kelas `.btn` dengan atribut `hidden` tetap tampil; aturan `.hidden, [hidden] { display: none !important; }` ditambahkan.

## Keputusan

| Keputusan | Alasan |
| --- | --- |
| `index.html` menjadi halaman gabungan | Alamat yang sudah dipakai: `start-dashboard.cmd`, `localhost:8787/?ws=auto` dari bridge |
| `monitor.html` tetap ada | Tampilan teknis yang lebih ringan dan rencana mode embed (T15) masih memakainya |
| Logika grafik + sesi dipindah ke `js/monitor/sensor-panel.js`, dipakai kedua halaman | Tanpa salinan kode; `js/main.js` (763 baris) hanya bertambah beberapa baris |
| Tidak memakai iframe | Dua iframe berarti dua gaya tampilan, dua log, dua konsol, dan Web Serial tidak bisa dipakai bersama |
| Grafik berat di halaman gabungan memakai gram dan penanda monitor | Satu set grafik untuk live, tampilan sesi, dan PNG; angka besar di kartu troli tetap kg |
| Sesi uji menjadi tab di panel samping (Log, Konsol, Sesi uji, Katalog) | Panel samping sudah bisa digulir; layar 1366×768 tidak cukup untuk kartu tambahan |
| Penanda rekam di kepala grafik | Sesi yang berjalan tetap terlihat walau tab lain sedang dibuka |

## Tata letak desktop

```text
┌ topbar ────────────────────────────────────────────────────────────┐
│ ┌ troli 3D ───────────────────────┐ ┌ panel samping ─────────────┐ │
│ │                                 │ │ ID troli, berat live, chip  │ │
│ └─────────────────────────────────┘ │ Isi troli                   │ │
│ ┌ Grafik sensor  [1|2|5|15 mnt] ──┐ │ Log | Konsol | Sesi uji |   │ │
│ │ Berat (g)                       │ │ Katalog                     │ │
│ │ Raw (counts)  │ Noise p-p (g)   │ │ Pengaturan                  │ │
│ └─────────────────────────────────┘ └─────────────────────────────┘ │
```

Di bawah 860 px semua bagian bertumpuk satu kolom, grafik raw dan noise juga bertumpuk.

## `createSensorPanel()`

```js
createSensorPanel({ onLog, font, labelUid }) -> {
  state, charts, sessions,
  beginReplay(), endReplay(),
  line(parsed, nowMs) -> marks,        // parsed = parseLine(line)
  connection(sourceStatus, nowMs) -> { connection, marks },
  tick(nowMs), redraw(),
}
```

- Isinya: `sensor-state`, tiga `WeightChart`, buffer live 16 menit, tampilan sesi penuh, ekspor PNG, dan `createSessionPanel()`.
- Halaman tetap memegang sumber data, parser baris, log, dan konsol. Penanda yang dikembalikan `line()` dan `connection()` boleh dicatat halaman (monitor) atau diabaikan (index, karena keranjang sudah mencatat event yang sama).
- `labelUid(uid)` mengganti UID pada penanda grafik, misalnya dengan nama produk dari katalog. `markToChartEvent()` dan `sessionChartData()` menerima parameter ini.
- Elemen dicari lewat id yang sama di kedua halaman: `chartWeight`, `chartRaw`, `chartNoise`, `tip*`, `chartWindows`, `chartMode`, `btnLive`, dan id form sesi.

## Batasan

- Grafik sensor tidak membedakan troli. Firmware sekarang hanya satu perangkat, dan log `[SENSOR]` tidak membawa `device_id`.
- Titik grafik berat hanya dari log `[SENSOR]`; cadangan dari `TELEMETRY` di `index.html` dihapus karena firmware selalu mencetak `[SENSOR]`.
- Penanda barang keluar memakai oranye yang lebih gelap dengan teks putih (kontras 5,2:1), menggantikan oranye muda dengan teks hitam.

## Verifikasi

- `npm test`, termasuk tes `labelUid` di `status-view.test.mjs`.
- Playwright + Chrome: `index.html?demo=1` (desktop 1366×768 dan HP 390 px, terang dan gelap), sesi 1 menit, ekspor CSV/PNG, tampilan sesi lalu kembali ke Live; `monitor.html?demo=1` tetap berjalan; tanpa error console.
- Bila bridge pengguna sedang berjalan, `index.html` dibuka sebagai klien WebSocket baca saja ke bridge itu untuk melihat data ESP32 asli. Tidak ada perintah yang dikirim.
