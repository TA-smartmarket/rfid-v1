# Rencana implementasi: barang keluar otomatis dengan berat cocok, penghapusan katalog contoh, dan kartu label yang dapat digeser

Dibuat 12 Desember 2026. Sumber: `docs/superpowers/specs/2026-12-12-keluar-otomatis-berat-cocok-design.md` (selanjutnya "spec"). Detail tugas ada di `todo.md` di folder yang sama.

## Kondisi awal (diperiksa 12 Desember 2026)

- `serviceWeightEvents()` di `src/main.cpp` memasangkan perubahan berat dengan `pending` (scan yang menunggu). Tanpa scan, perubahan berat langsung menjadi `WEIGHT_CHANGED_UNPAIRED`. Firmware tidak menyimpan daftar barang.
- `serviceRfid()` memvalidasi UID, lalu mengirim `RFID_BUSY`, `RFID_SCAN_UNVERIFIED`, atau `RFID_SCAN` dan memulai `pending`.
- `sendToServerPlaceholder(event, uid, hasDelta, deltaG)` menyusun payload JSON. Pola indikator dipilih dari tabel `EVENT_INDICATORS`.
- TARE terjadi di dua tempat: perintah atau tombol TARE (`TARE_OK`) dan langkah kosong wizard (`CAL_ZERO_OK`).
- Tes host: `test/host/run.py` menjalankan 28 skenario dari `test/host/test_main.cpp`, yang meng-include `src/main.cpp` dengan mock. `pio` tersedia di `~/.platformio/penv/Scripts/pio.exe`.
- `web/catalog.json` dibaca di lima tempat: `loadCatalog()` di `web/js/main.js`, demo di `web/js/monitor/main.js`, `loadCatalog`/`sendCatalog` dan `--demo` di `web/tools/bridge/bridge.mjs`, serta `web/test/demo.test.mjs`. `catalogItem()` di `web/tools/bridge/nodered.mjs` meneruskannya ke Node-RED.
- `DemoFirmware` di `web/js/sources/demo.js` menerima `products`. Tes hash determinisme memakai daftar produk tetap.
- Node-RED tim pindah ke `https://103-155-224-184.sslip.io/` (keterangan pemilik, 12 Desember 2026). Repo masih menulis alamat lama `nodered.103-155-224-184.sslip.io` di `CLAUDE.md`, `web/README.md`, dan `web/nodered/build-flow.mjs`. Pada 12 Desember 2026, sertifikat HTTPS kedua alamat gagal diverifikasi dari laptop pemilik (curl dan Node).

## Keputusan arsitektur

- **Firmware menjadi produsen kontrak; web menyesuaikan.** Spec bagian 5 sudah mengunci field `match` dan event `REMOVAL_SCAN_NEEDED`, sehingga firmware dan web dapat dikerjakan berurutan tanpa menunggu satu sama lain.
- **Fungsi firmware baru dipisah dari `serviceWeightEvents()`:** `cartAdd`, `cartRemove`, `cartClear`, `findCandidates`, `handleUnpairedDrop`, dan `serviceRemovalWait`. Fungsi besar yang sudah ada hanya memanggilnya, agar 28 skenario lama tetap terbaca.
- **`DEMO_PRODUCTS` di `demo.js` menjadi satu-satunya daftar produk demo,** dipakai dashboard, monitor, bridge, dan tes. Daftar ini memuat pasangan barang dengan berat berselisih ≤ 20 g.
- **Skeleton dan TODO dulu (aturan kerja pemilik).** Setiap fase kode diawali kerangka fungsi dengan komentar TODO yang ditunjukkan ke pemilik. Implementasi penuh dikerjakan setelah pemilik menyetujui.
- **Commit per titik cek** oleh Claude; push oleh pemilik.

## Urutan tugas

| Fase | Tugas | Titik cek dan commit |
| --- | --- | --- |
| 1. Katalog | 1 `DEMO_PRODUCTS` · 2 katalog lokal saja · 3 Node-RED tanpa katalog + alamat baru | A: `npm test` → commit "hapus katalog contoh" |
| 2. Firmware | 4 daftar barang + field `match` · 5 berat cocok (1 kandidat, 0 kandidat, konfirmasi) · 6 `WAIT_TAG` | B: `python test/host/run.py` + `pio run` → commit firmware |
| 3. Web | 7 parser + keranjang · 8 banner pending dan toast · 9 konsol, grafik, monitor | C: `npm test` → commit web |
| 4. Simulator dan Node-RED | 10 aturan baru di `demo.js` + hash baru · 11 flow Node-RED | D: `npm test` + Playwright mode demo → commit |
| 5. Dokumen | 12 dokumen firmware dan aturan · 13 dokumen web, status, changelog | E: semua tes → commit dokumen |
| 6. Kartu label | 14 fungsi murni di `labels.js` · 15 geser, sematkan, klik ganda di `scene.js` | F: `npm test` + Playwright → commit |
| 7. Pemilik | 16 upload, uji hardware sesuai spec 9.4, deploy flow Node-RED | Claude mencatat hasil di `docs/status-dan-uji.md` dari folder sesi |

Antara commit fase 2 dan fase 3, dashboard menampilkan `REMOVAL_SCAN_NEEDED` sebagai event tidak dikenal. Ini dapat diterima karena firmware belum di-upload ke alat sebelum fase 7.

## Risiko

| Risiko | Dampak | Penanganan |
| --- | --- | --- |
| Perubahan `serviceWeightEvents()` dan `serviceRfid()` merusak perilaku lama | Tinggi | Logika baru di fungsi terpisah; ke-28 skenario lama dijalankan di setiap tugas firmware |
| Transisi `WAIT_TAG` bertabrakan dengan wizard, TARE, atau gangguan HX711 | Sedang | Skenario khusus (spec 9.1 nomor 12); `WAIT_TAG` diperlakukan seperti `pending.active` di semua penjaga perintah |
| Hash determinisme baru menyembunyikan perubahan simulator yang tidak disengaja | Sedang | Hash direkam ulang hanya setelah tes skenario simulator yang baru lulus; alasan dicatat di pesan commit |
| Kode tetap dapat disalin ke Arduino IDE (`.ino`) | Rendah | Fungsi baru dideklarasikan sebelum dipakai; tidak memakai fitur C++ di atas C++11 (sesuai flag tes host) |
| Toleransi 10 g terlalu ketat untuk barang berat | Sedang | Gagal secara aman (`UNPAIRED`); diukur di uji hardware 9.4 nomor 3 |
| Deploy Node-RED terhambat sertifikat HTTPS | Sedang | Flow dibangun dan dites lokal; deploy menunggu pemilik membereskan sertifikat atau memastikan penyebabnya |

## Pertanyaan terbuka

- Apakah flow `Smart Market · Sensor` dan Dashboard 2.0 sudah ada di alamat Node-RED yang baru? Belum diketahui; dicek pemilik saat deploy (tugas 16).
- Penyebab kegagalan verifikasi sertifikat (sertifikat server atau jaringan) belum diketahui.
