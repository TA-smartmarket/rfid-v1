# Daftar tugas: barang keluar otomatis dengan berat cocok, penghapusan katalog contoh, dan kartu label

Rencana: `plan.md` di folder yang sama. Spec: `docs/superpowers/specs/2026-12-12-keluar-otomatis-berat-cocok-design.md`.
Verifikasi: `python test/host/run.py`; `pio run`; `cd web && npm test`; Playwright di scratchpad.
Setiap fase kode diawali skeleton dan TODO yang disetujui pemilik.

## Fase 1: Katalog

### Tugas 1: `DEMO_PRODUCTS` menggantikan `catalog.json` untuk demo
**Kriteria:**
- [x] `web/js/sources/demo.js` mengekspor `DEMO_PRODUCTS` (UID dan berat, tanpa nama dan harga) dengan sedikitnya satu pasangan barang berselisih ≤ 20 g.
- [x] Demo di `web/js/main.js`, `web/js/monitor/main.js`, `bridge.mjs --demo`, dan `web/test/demo.test.mjs` memakai `DEMO_PRODUCTS`; tidak ada lagi yang membaca `catalog.json` untuk produk demo.
- [x] Hash determinisme lama tetap sama (tes hash sudah memakai daftar tetap).
**Verifikasi:** `npm test`. **Ketergantungan:** tidak ada. **Ukuran:** M
**File:** `web/js/sources/demo.js`, `web/js/main.js`, `web/js/monitor/main.js`, `web/tools/bridge/bridge.mjs`, `web/test/demo.test.mjs`

### Tugas 2: Katalog hanya lokal
**Kriteria:**
- [x] `web/catalog.json` dihapus; `loadCatalog()` (fetch) di `main.js` dihapus.
- [x] `Catalog` hanya memegang katalog lokal (`base` dan `mergedToJSON()` dihapus); ekspor menghasilkan `katalog-lokal.json`; impor menerima dua bentuk lama.
- [x] Badge LOKAL dihapus, teks petunjuk dan label tombol di tab Katalog diperbarui; key `smt.catalog.local.v1` tidak berubah.
**Verifikasi:** `npm test` (`catalog-layout.test.mjs` diperbarui). **Ketergantungan:** 1. **Ukuran:** M
**File:** `web/js/catalog.js`, `web/js/main.js`, `web/js/ui.js`, `web/index.html`, `web/test/catalog-layout.test.mjs`

### Tugas 3: Node-RED tanpa katalog dan alamat baru
**Kriteria:**
- [x] `catalogItem()` dan `kind: 'catalog'` dihapus dari `nodered.mjs`; `loadCatalog`/`sendCatalog` dihapus dari `bridge.mjs`.
- [x] `build-flow.mjs` tidak lagi menyimpan katalog; isi troli menampilkan UID; alamat contoh diganti ke `https://103-155-224-184.sslip.io`; `smart-market-sensor.json` dibangun ulang.
**Verifikasi:** `npm test` (`nodered.test.mjs` diperbarui). **Ketergantungan:** 1. **Ukuran:** S
**File:** `web/tools/bridge/nodered.mjs`, `web/tools/bridge/bridge.mjs`, `web/nodered/build-flow.mjs`, `web/nodered/smart-market-sensor.json`, `web/test/nodered.test.mjs`

### Titik cek A
- [x] `npm test` lulus; `python test/host/run.py` tidak terpengaruh.
- [x] `grep -r catalog.json web --exclude-dir=node_modules` hanya menyisakan teks dokumentasi yang akan diubah di tugas 13.
- [x] Commit: "feat(web): hapus katalog contoh; demo memakai UID polos".

## Fase 2: Firmware

### Tugas 4: Daftar barang dan field `match`
**Kriteria:**
- [x] Daftar barang di RAM (`CART_MAX` = 32): ditambah saat `ITEM_ADDED` (UID ganda memperbarui berat), dihapus saat `ITEM_REMOVED`, dikosongkan saat boot, `TARE_OK`, `CAL_ZERO_OK`, dan platform kosong di `IDLE` (dengan log `[KERANJANG]`); barang ke-33 tidak disimpan dan dicatat di log.
- [x] Semua payload membawa `match`: `"scan_before"` untuk `ITEM_ADDED` dan `ITEM_REMOVED` lewat scan, `null` untuk event lain.
- [x] Perintah `S` mencetak isi daftar.
**Verifikasi:** skenario host baru `cart_list` dan `match_field` (spec 9.1 nomor 10–11); 28 skenario lama lulus; `pio run`. **Ketergantungan:** tidak ada. **Ukuran:** M
**File:** `src/main.cpp`, `test/host/test_main.cpp`, `test/host/run.py`

### Tugas 5: Berat cocok dengan satu kandidat, tanpa kandidat, dan konfirmasi
**Kriteria:**
- [x] Penurunan ≥ 20 g di `IDLE` dengan tepat satu kandidat (|penurunan − berat masuk| ≤ 10 g) menghasilkan `ITEM_REMOVED` dengan `match: "weight"` dan banner log `berat cocok`; tanpa kandidat menghasilkan `WEIGHT_CHANGED_UNPAIRED`.
- [x] Scan UID yang keluar otomatis ≤ 10 detik sebelumnya tidak mengirim `RFID_SCAN`, tidak memulai `pending`, mencetak log konfirmasi, dan berbunyi `PATTERN_READY`; konfirmasi hanya sekali.
- [x] Banner log keluar untuk `scan sebelum angkat` juga dicetak.
**Verifikasi:** skenario host `remove_by_weight` (data `ens2`), `remove_no_match`, `remove_confirm`, `match_tolerance` (10,0 g cocok; 10,1 g tidak). **Ketergantungan:** 4. **Ukuran:** M
**File:** `src/main.cpp`, `test/host/test_main.cpp`, `test/host/run.py`

### Tugas 6: State `WAIT_TAG`
**Kriteria:**
- [x] Dua kandidat atau lebih menghasilkan `REMOVAL_SCAN_NEEDED` (`uid` null, `delta_g` penurunan) dengan `PATTERN_SCAN_NEEDED` {200, 150, 200}, lalu `WAIT_TAG`.
- [x] Di `WAIT_TAG`: scan kandidat → `ITEM_REMOVED` `match: "scan_after"` tanpa `RFID_SCAN`; scan bukan kandidat → `WEIGHT_CHANGED_UNPAIRED` lalu scan diproses normal; perubahan berat ≥ 20 g atau 10 detik → `WEIGHT_CHANGED_UNPAIRED`; gangguan HX711 membatalkan tanpa event tambahan.
- [x] Koreksi drift berhenti, serta TARE dan wizard ditolak selama `WAIT_TAG`.
**Verifikasi:** skenario host `wait_tag_scan`, `wait_tag_other_uid`, `wait_tag_timeout`, `wait_tag_weight_change`, `wait_tag_guards`; semua skenario lulus; `pio run`. **Ketergantungan:** 5. **Ukuran:** M
**File:** `src/main.cpp`, `test/host/test_main.cpp`, `test/host/run.py`

### Titik cek B
- [x] `python test/host/run.py` lulus (28 lama + baru); `pio run` berhasil tanpa warning baru.
- [x] Contoh keluaran Serial skenario `ens2` ditunjukkan ke pemilik.
- [x] Commit: "feat(firmware): barang keluar dengan berat cocok dan scan susulan".

## Fase 3: Web

### Tugas 7: Parser dan keranjang
**Kriteria:**
- [x] `protocol.js`: `REMOVAL_SCAN_NEEDED` dikenal; `match` boleh tidak ada, `null`, atau tiga nilai sah; nilai lain ditolak.
- [x] `cart.js`: `MATCH_TOLERANCE_G = 10` dan `matchTolerance()` menggantikan `weightTolerance()`; `REMOVAL_SCAN_NEEDED` membuat pending `scan-out` dengan kandidat dari keranjang; pending selesai pada `ITEM_REMOVED` atau `WEIGHT_CHANGED_UNPAIRED`; pesan keluar menyebut "berat cocok", "scan setelah angkat", atau "scan sebelum angkat".
**Verifikasi:** `protocol.test.mjs`, `cart.test.mjs`. **Ketergantungan:** 6 (kontrak). **Ukuran:** S
**File:** `web/js/protocol.js`, `web/js/cart.js`, `web/test/protocol.test.mjs`, `web/test/cart.test.mjs`

### Tugas 8: Banner pending dan toast
**Kriteria:**
- [x] Banner mode `scan-out` di panel dan di 3D menampilkan "BERAT TURUN · SCAN BARANG YANG DIANGKAT" beserta nama kandidat; banner 3D berjangkar ke troli.
- [x] `REMOVAL_SCAN_NEEDED` memunculkan toast dan bunyi peringatan yang sudah ada.
**Verifikasi:** `npm test`; diperiksa visual di tugas 11. **Ketergantungan:** 7. **Ukuran:** S
**File:** `web/js/main.js`, `web/js/ui.js`, `web/js/scene.js`

### Tugas 9: Konsol, grafik, dan monitor
**Kriteria:**
- [x] `console-format.js`: `REMOVAL_SCAN_NEEDED` berlevel warn.
- [x] `chart.js` dan `monitor/status-view.js`: penanda `?` berlabel "Minta scan"; `monitor/sensor-state.js` mengenali event ini.
**Verifikasi:** `console-format.test.mjs`, `chart.test.mjs`, `status-view.test.mjs`, `sensor-state.test.mjs`. **Ketergantungan:** 7. **Ukuran:** M
**File:** `web/js/console-format.js`, `web/js/chart.js`, `web/js/monitor/status-view.js`, `web/js/monitor/sensor-state.js` (+ tes terkait)

### Titik cek C
- [x] `npm test` lulus.
- [x] Commit: "feat(web): keranjang mengikuti keluar berat cocok dan minta scan".

## Fase 4: Simulator dan Node-RED

### Tugas 10: Aturan baru di simulator
**Kriteria:**
- [x] `DemoFirmware` menyimpan daftar barang dan meniru spec bagian 4.2: berat cocok, `REMOVAL_SCAN_NEEDED`, `scan_after`, konfirmasi, dan field `match`.
- [x] Skenario otomatis mengeluarkan barang tanpa scan; pada kasus ambigu menyimulasikan scan susulan.
- [x] Tes skenario simulator baru lulus sebelum hash determinisme direkam ulang; alasan perubahan hash dicatat di komentar tes dan pesan commit.
**Verifikasi:** `demo.test.mjs`. **Ketergantungan:** 7. **Ukuran:** M
**File:** `web/js/sources/demo.js`, `web/test/demo.test.mjs`

### Tugas 11: Flow Node-RED dan pemeriksaan Playwright
**Kriteria:**
- [x] `build-flow.mjs` menampilkan `REMOVAL_SCAN_NEEDED` di log dashboard dan mengeluarkan barang pada `ITEM_REMOVED` apa pun nilai `match`; `smart-market-sensor.json` dibangun ulang.
- [x] Playwright mode demo: barang keluar otomatis, banner minta scan muncul lalu selesai, tab Katalog tanpa produk contoh, tanpa error console.
**Verifikasi:** `nodered.test.mjs`; skrip Playwright di scratchpad. **Ketergantungan:** 3, 8, 10. **Ukuran:** S
**File:** `web/nodered/build-flow.mjs`, `web/nodered/smart-market-sensor.json`, `web/test/nodered.test.mjs`

### Titik cek D
- [x] `npm test` lulus; Playwright lulus.
- [x] Commit: "feat(web): simulator dan Node-RED mengikuti aturan keluar baru".

## Fase 5: Dokumen

### Tugas 12: Dokumen firmware dan aturan kontrak
**Kriteria:**
- [x] `docs/firmware.md`: bagian 1 (baris katalog), 3.2 (aturan, diagram, kalimat lama diganti), 4 (payload, `match`, event baru), 5 (`MATCH_TOLERANCE_G`, `CART_MAX`).
- [x] `docs/panduan-hardware.md` bagian 2.4 (pola baru) dan keluaran `S`; `.claude/rules/kontrak-firmware-web.md` (daftar barang di firmware, event baru, `match`).
- [x] `CLAUDE.md`: kalimat aturan inti ditambah alur keluar; alamat Node-RED baru.
**Verifikasi:** baca ulang terhadap spec; tidak ada data pribadi. **Ketergantungan:** 6. **Ukuran:** M
**File:** `docs/firmware.md`, `docs/panduan-hardware.md`, `.claude/rules/kontrak-firmware-web.md`, `CLAUDE.md`

### Tugas 13: Dokumen web, status, dan riwayat
**Kriteria:**
- [x] `web/README.md`: katalog lokal, simulator `DEMO_PRODUCTS`, alamat Node-RED baru, kartu label (diisi setelah fase 6 bila perlu).
- [x] `docs/status-dan-uji.md` (tabel: lulus tes host-mock/Playwright, belum diuji di hardware), `docs/CHANGELOG.md`, `test/host/README.md` (jumlah dan daftar skenario), `tasks/README.md`, baris status spec.
**Verifikasi:** semua tes lulus. **Ketergantungan:** 11. **Ukuran:** M
**File:** `web/README.md`, `docs/status-dan-uji.md`, `docs/CHANGELOG.md`, `test/host/README.md`, `tasks/README.md`

### Titik cek E
- [x] Commit: "docs: aturan keluar berat cocok, katalog lokal, alamat Node-RED".

## Fase 6: Kartu label

### Tugas 14: Fungsi murni penempatan kartu tersemat
**Kriteria:**
- [x] `labels.js` mengekspor fungsi jepit posisi kartu ke dalam overlay (posisi sebagai fraksi) dan fungsi sisi jangkar garis (kiri atau kanan) dari posisi kartu dan bola.
**Verifikasi:** `labels.test.mjs`. **Ketergantungan:** tidak ada. **Ukuran:** XS
**File:** `web/js/labels.js`, `web/test/labels.test.mjs`

### Tugas 15: Geser, sematkan, dan klik ganda
**Kriteria:**
- [x] Geser > 5 px memindahkan kartu (pointer capture, mouse dan sentuh); < 5 px tetap memilih barang; kamera tidak berputar.
- [x] Kartu tersemat keluar dari `placeColumn`, garis ke sisi terdekat dengan siku yang sama, tetap di dalam overlay saat resize; klik ganda mengembalikan; sematan hilang saat barang keluar.
- [x] Kursor `grab`/`grabbing` dan border terang dengan token Monolith.
**Verifikasi:** `npm test`; Playwright: geser, klik, klik ganda, resize, tanpa error console. **Ketergantungan:** 14. **Ukuran:** S
**File:** `web/js/scene.js`, `web/css/style.css`

### Titik cek F
- [x] `npm test` dan Playwright lulus; `web/README.md` menyebut fitur ini (ditulis di tugas 13; fase 6 dikerjakan sebelum fase 5).
- [x] Commit: "feat(web): kartu label 3D dapat digeser".

## Fase 7: Pemilik

### Tugas 16: Uji hardware dan deploy
**Kriteria:**
- [ ] Pemilik meng-upload firmware dan menjalankan uji spec 9.4 nomor 1–4 dengan Sesi Uji dashboard.
- [ ] Claude membaca folder `logs/sesi/` dan mencatat hasil di jurnal serta tabel `docs/status-dan-uji.md`; status naik ke "sudah diuji di hardware" hanya untuk butir yang lulus.
- [ ] Pemilik men-deploy flow ke Node-RED di alamat baru setelah masalah sertifikat jelas.
**Ketergantungan:** 1–15.
