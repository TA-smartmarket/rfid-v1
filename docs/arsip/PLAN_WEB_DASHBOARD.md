# Rencana: Web dashboard troli 3D realtime

Dibuat 29 Oktober 2026. Status tiap tahap diperbarui di bagian akhir dokumen.

## Tujuan

Halaman web yang menampilkan isi troli secara realtime:

- Troli 3D (three.js) yang bisa diputar.
- Setiap barang yang masuk tampil sebagai bola di dalam keranjang. Ukuran bola mengikuti berat, warnanya tetap untuk UID yang sama.
- Di samping setiap bola ada label: nama produk, berat, UID. ID troli tampil di atas troli.
- Panel samping: daftar barang, total berat terukur, total harga, status sensor, dan log event.

## Batasan dari firmware saat ini (CLAUDE.md)

| Fakta | Akibat untuk web |
| --- | --- |
| TX/RX masih placeholder; JSON hanya dicetak ke Serial 115200 | Sumber data tahap 1 adalah **Web Serial API** (Chrome/Edge), tanpa server dan tanpa ubah firmware |
| Satu baris JSON = satu payload, bercampur dengan baris log | Ambil baris yang diawali `{`; baris lain ditampilkan di konsol |
| Firmware tidak menyimpan isi keranjang | Web yang merekonstruksi keranjang dari `ITEM_ADDED` / `ITEM_REMOVED` |
| Nama dan harga belum ada di mana pun | Katalog `catalog.json` + registrasi UID dari UI (localStorage) |
| `TELEMETRY` hanya tiap 5 detik | Berat live diambil juga dari log `[SENSOR] ... berat=X kg ... stabil=ya` (tiap 1 detik) |
| `seq` mulai dari 1 setiap boot, belum ada ID sesi boot | Penurunan `seq`/`uptime_ms` dianggap restart; tampilkan peringatan TARE ulang |
| Membuka port USB dapat me-reset ESP32 DevKit (DTR/RTS) | Setelah `open()` set sinyal DTR/RTS false; tetap tampilkan deteksi restart |
| Port COM hanya bisa dipakai satu aplikasi | Web menyediakan konsol perintah (`TARE`, `CAL`, `STATUS`, ...) sehingga Serial Monitor PlatformIO tidak diperlukan |

## Arsitektur

```
sumber data (Serial | Demo | WebSocket)
   -> LineSplitter (potong per baris)
   -> protocol.parseLine (JSON payload | log [SENSOR] | log lain)
   -> TrolleyStore / Cart (state keranjang, deteksi anomali)
   -> UI panel (DOM)  +  Scene 3D (three.js, CSS2D label)
```

Semua logika murni (parser, keranjang, tata letak bola, katalog) tidak bergantung pada DOM/three.js, sehingga bisa dites dengan `node --test`.

Sumber data punya antarmuka sama: `start(onLine)`, `send(command)`, `stop()`. Saat ESP utama sudah ada, cukup tambah/ubah sumber WebSocket; format JSON tetap.

## Struktur file

```
web/
  index.html
  css/style.css
  catalog.json
  js/
    main.js           # perakitan
    protocol.js       # LineSplitter, parseLine, validasi payload
    cart.js           # state keranjang per troli, reducer event
    catalog.js        # katalog + override localStorage
    layout.js         # penumpukan bola di keranjang (murni)
    format.js         # format kg, rupiah, waktu
    scene.js          # three.js: troli, bola, label, animasi
    ui.js             # panel, daftar, log, konsol
    chart.js          # grafik berat terhadap waktu (canvas 2D)
    sources/
      serial.js       # Web Serial
      demo.js         # simulator firmware
      websocket.js    # untuk ESP utama / bridge
  test/*.test.mjs     # node --test
tools/
  bridge/             # (opsional) Node serial -> WebSocket untuk banyak penonton
```

## Tahapan

### Tahap 1 — Fondasi logika (dites di Node)
1. `protocol.js`: LineSplitter yang tahan potongan chunk, `\r\n`, baris JSON rusak; parse `[SENSOR]`.
2. `cart.js`: event `ITEM_ADDED`, `ITEM_REMOVED`, `RFID_SCAN` (pending + hitung mundur), `TAG_TIMEOUT`, `RFID_BUSY`, `RFID_SCAN_UNVERIFIED`, `WEIGHT_CHANGED_UNPAIRED`, `HX711_*`, `TARE_OK`, `CALIBRATION_OK`, `TELEMETRY`/`STATUS`/`PONG`; deteksi restart; UID ganda; keluar tanpa pernah masuk; selisih berat keluar vs masuk; selisih total terukur vs jumlah barang.
3. `layout.js`: bola menumpuk secara deterministik di dalam batas keranjang.
4. `catalog.js`: gabung katalog file + override lokal; validasi berat nominal.
5. Unit test untuk semua di atas.

### Tahap 2 — Sumber data
1. Web Serial: pilih port, baca, kirim perintah, deteksi putus, sambung ulang.
2. Demo: simulator yang mencetak format JSON persis seperti firmware (termasuk log `[SENSOR]`), menerima `TARE`, `STATUS`, `PING`.
3. WebSocket: URL dapat diisi; satu pesan = satu atau beberapa baris.

### Tahap 3 — Tampilan 3D
1. Troli dari primitif three.js (keranjang kawat, rangka, pegangan, roda), lantai, bayangan, OrbitControls.
2. Bola barang: animasi jatuh saat masuk, mengecil saat keluar, tata ulang saat ada yang keluar.
3. Bola hantu berdenyut di atas troli selama scan menunggu; bola yang discan untuk dikeluarkan ikut berkedip.
4. Label CSS2D di samping bola (nama, berat, UID) dan label ID troli + total berat.
5. Hover/klik bola menyorot baris daftar dan sebaliknya.

### Tahap 4 — Panel UI
1. Header: status koneksi, ID troli, berat live, chip `stabil`/`kalibrasi`/`TARE`/`HX711`.
2. Daftar barang: warna, nama, UID, berat, harga, verifikasi berat nominal, tombol hapus manual.
3. Ringkasan: jumlah barang, total harga, jumlah berat barang vs berat terukur.
4. Log event + konsol serial mentah + input perintah.
5. Registrasi UID tak dikenal dan ekspor katalog JSON.
6. Grafik berat terhadap waktu dengan penanda event.
7. Simpan keranjang di localStorage; tombol reset.

### Tahap 5 — Verifikasi
1. `node --test web/test`.
2. Playwright + Chrome lokal: buka mode demo, cek tidak ada error console, ambil screenshot, jalankan skenario masuk/keluar.

### Tahap 6 — Tambahan setelah inti selesai
- [x] Banyak troli (pilih `device_id`; selector muncul jika lebih dari satu)
- [x] Bridge Node serial/demo -> WebSocket + server web, replay riwayat, mode `--lan` aman
- [x] Mode kiosk `?kiosk=1`, layar penuh, tema terang/gelap
- [x] Ekspor CSV payload untuk laporan, checkout/struk yang bisa dicetak
- [x] Ketahanan Web Serial: error non-fatal saat ESP32 reboot, urutan DTR/RTS aman
- [x] Optimasi label (ukuran di-cache, tanpa reflow tiap frame)
- [x] Aksesibilitas: axe-core 0 pelanggaran (terang & gelap), kontras tombol/label diperbaiki
- [x] Launcher Windows `web/start-dashboard.cmd`
- [x] Dokumentasi: `web/README.md`, CLAUDE.md bagian 13
- [ ] Uji dengan ESP32 fisik (butuh pengguna)
- [ ] ESP utama: kirim baris yang sama lewat WebSocket (menunggu keputusan protokol P1)

## Cara menjalankan

```bash
cd web
node tools/serve.mjs   # http://localhost:8080 (atau klik dua kali start-dashboard.cmd)
# buka di Chrome/Edge, klik "Hubungkan Serial" (tutup dulu Serial Monitor PlatformIO) atau "Mode Demo"
npm test               # unit test (node --test)
```

Detail lain (bridge, kiosk, katalog) ada di `web/README.md`.

## Status

| Tahap | Status |
| --- | --- |
| 1 Fondasi logika | selesai: protocol/cart/catalog/layout/labels + unit test |
| 2 Sumber data | selesai: Web Serial, Demo (simulator firmware), WebSocket |
| 3 Tampilan 3D | selesai: troli kawat, bola jatuh/pegas, bola hantu scan, label samping + garis |
| 4 Panel UI | selesai: status, daftar, ringkasan, selisih berat, log, konsol, katalog, grafik |
| 5 Verifikasi | selesai: node --test lulus; Playwright + Chrome (desktop, mobile, dark, 14 barang) tanpa error console |
| 6 Tambahan | selesai, kecuali uji ESP32 fisik dan integrasi ESP utama (lihat checklist tahap 6) |
