# Tugas: monitor sensor (`web/monitor.html`)

Rencana: `tasks/plan.md`. Spec: `docs/superpowers/specs/2026-11-26-monitor-sensor-design.md`.

Semua perintah dijalankan dari `web/`. Proyek tidak punya build step; "build" berarti halaman dimuat tanpa error console.

- Tes: `npm test`
- Server: `node tools/serve.mjs` → `http://localhost:8080/monitor.html?demo=1`
- Dashboard lama untuk regresi: `http://localhost:8080/?demo=1`

---

## Fase 1: Fondasi murni

### T1: Helper restart dan faktor di `protocol.js`

**Deskripsi:** Pindahkan aturan "uptime mundur" dari `cart.js` ke helper bersama dan tambahkan parser baris `[CAL OK]`, supaya `sensor-state` dan `cart` memakai aturan yang sama (spec 5.2).

**Kriteria penerimaan:**
- [x] `detectUptimeRollback(prev, next)` bernilai benar hanya bila keduanya angka dan `next + 1000 < prev`.
- [x] `parseCalibrationFactor('*** [CAL OK] Faktor=-483.690000 counts/g; tersimpan=ya ***')` menghasilkan `-483.69`; baris lain menghasilkan `null`.
- [x] `cart.js` memakai helper ini; konstanta slack 1.000 ms tidak terduplikasi.

**Verifikasi:**
- [x] `npm test`: 46 tes lama + tes baru di `protocol.test.mjs` lulus (50/50, 26 November 2026).

**Ketergantungan:** tidak ada

**File:** `web/js/protocol.js`, `web/js/cart.js`, `web/test/protocol.test.mjs`

**Ukuran:** XS

### T2: `sensor-state.js`

**Deskripsi:** Reducer murni dari keluaran `parseLine()` ke state sensor dan penanda, sesuai tabel spec 6.1.

**Kriteria penerimaan:**
- [x] Setiap field state terisi dari sumber yang tertulis di spec 6.1, termasuk `factor` dari `[CAL OK]`.
- [x] `fault` dibuat oleh `HX711_SATURATION`/`HX711_TIMEOUT` dan dikosongkan oleh log `[HX711] Pulih dari saturasi`, `[HX711] Sampel diterima.`, atau banner boot. `pending` dikosongkan oleh semua kondisi di spec.
- [x] `marks` berisi `event` (tanpa `TELEMETRY`/`STATUS`/`PONG`), `restart` (banner dan uptime mundur), `tare`, `cal`, `putus`, `sambung`, masing-masing dengan `t` dari argumen `nowMs`.

**Verifikasi:**
- [x] `npm test` lulus, termasuk `sensor-state.test.mjs` (74/74). Dua mutasi sementara (aturan `scan_pending=tidak` dan reset uptime saat boot) masing-masing membuat satu tes gagal.

Tambahan: `toConnection()` memetakan status `sources/*.js` ke `online`/`connecting`/`offline`.

**Ketergantungan:** T1

**File:** `web/js/monitor/sensor-state.js`, `web/test/sensor-state.test.mjs`

**Ukuran:** S

### T3: `session.js`: perekaman, validasi, berhenti otomatis

**Deskripsi:** Bagian perekaman sesi: `SESSION_TYPES`, `validateConfig`, `createSession`, `addSample`, `addMark`, `shouldAutoStop`, `stopSession` (spec 6.2). Belum termasuk `summarize`.

**Kriteria penerimaan:**
- [x] `validateConfig` menolak setiap kasus di spec 6.2 dengan pesan berbahasa Indonesia, dan menerima `factor`/`durationMs` kosong.
- [x] `addSample`/`addMark` setelah `stopSession` diabaikan; `stopSession` menyimpan `stoppedAt` dan `reason` (`manual`, `durasi`, `terhenti`).
- [x] `shouldAutoStop` benar tepat ketika `nowMs − startedAt ≥ durationMs`, dan selalu salah tanpa `durationMs`.

**Verifikasi:**
- [x] `npm test` lulus, termasuk `session.test.mjs` (87/87). Mutasi `>=` → `>` dan penghapusan penjaga sesi berhenti masing-masing tertangkap.

**Ketergantungan:** tidak ada

**File:** `web/js/monitor/session.js`, `web/test/session.test.mjs`

**Ukuran:** S

### T4: `session.js`: `summarize()`

**Deskripsi:** Hitung semua field ringkasan dan kode peringatan di tabel spec 6.2, dengan aturan segmen berat dan jendela 10 detik.

**Kriteria penerimaan:**
- [x] Fixture sintetis dengan nilai yang dihitung tangan cocok untuk setiap field (toleransi 1e-6), termasuk `raw.driftG` dengan faktor negatif dan `accuracy` hanya bila `refG` ada.
- [x] Penanda `tare`/`cal`/`restart` memulai segmen berat baru, sementara statistik raw tetap memakai seluruh sesi.
- [x] Setiap kode peringatan (`restart`, `saturasi`, `timeout`, `celah`, `tare-di-tengah`, `cal-di-tengah`, `terhenti`, `sampel-kurang`, `event-palsu`) punya tes yang memicunya dan tes yang tidak.

**Verifikasi:**
- [x] `npm test` lulus (101/101). Mutasi segmen tanpa `tare`, jendela awal inklusif, dan pembagi `sd` = n masing-masing tertangkap.

Tambahan pada spec 6.2: drift `null` bila rentang < 20 detik, karena jendela awal dan akhir akan tumpang tindih.

**Ketergantungan:** T3

**File:** `web/js/monitor/session.js`, `web/test/session.test.mjs`

**Ukuran:** M

### T5: `session-store.js`

**Deskripsi:** Simpan, muat, hapus, dan pulihkan sesi di localStorage dengan storage yang disuntikkan (spec 6.3).

**Kriteria penerimaan:**
- [x] Sesi bolak-balik lewat format ringkas `[t, raw, weightG, noiseG, stable, scanPending]` tanpa kehilangan data.
- [x] Simpan ke-21 atau storage yang melempar error mengisi `lastError` tanpa exception dan tanpa menghapus apa pun.
- [x] `recoverActive()` menandai sesi tanpa `stoppedAt` sebagai `terhenti`, lalu mengembalikan id-nya. Waktu berhenti = sampel terakhir yang tersimpan, sehingga parameter `nowMs` di rencana awal tidak diperlukan.

**Verifikasi:**
- [x] `npm test` lulus, termasuk `session-store.test.mjs` dengan storage palsu (112/112). Mutasi penjaga batas 20 sesi dan pembersihan salinan saat indeks gagal ditulis masing-masing tertangkap.

**Ketergantungan:** T3

**File:** `web/js/monitor/session-store.js`, `web/test/session-store.test.mjs`

**Ukuran:** S

### T6: Ekspor CSV sesi dan ringkasan

**Deskripsi:** `sessionCsv(session)` dan `summaryCsv(sessions)` dengan kolom spec bagian 10. Ditaruh di `js/monitor/session-export.js`, bukan `export.js`, supaya dashboard 3D tidak ikut memuat modul monitor.

**Kriteria penerimaan:**
- [x] `sessionCsv` punya header `t_s,jam,raw,berat_g,noise_g,stabil,scan_pending,event`; kolom `event` menggabungkan event dan penanda sejak sampel sebelumnya dengan `;`.
- [x] `summaryCsv` menghasilkan satu baris per sesi dengan seluruh field ringkasan dan kode peringatan.
- [x] Memakai `csvCell`/`toCsv` yang sudah ada (BOM, CRLF, escaping formula).

**Verifikasi:**
- [x] `npm test` lulus, termasuk `session-export.test.mjs` (116/116). Mutasi yang menulis ulang penanda `tare` tertangkap.

**Ketergantungan:** T4

**File:** `web/js/monitor/session-export.js`, `web/js/export.js` (hanya `export const isoLocal`), `web/test/session-export.test.mjs`

**Ukuran:** S

### T7: Drift di `demo.js` dan tes integrasi rantai murni

**Deskripsi:** Tambah opsi `driftGPerMin` (bawaan 0) yang menggeser titik nol raw, plus auto-zero sederhana (maks. 1 g/detik saat |berat| ≤ 10 g) yang hanya aktif bila drift > 0. `DemoSource` meneruskan opsi ini dan menyediakan `setDrift(gPerMin)` untuk dipakai dari UI/console. Uji rantai `DemoFirmware → parseLine → sensor-state → session` dengan waktu virtual.

**Kriteria penerimaan:**
- [x] Sebelum `demo.js` diubah, hash SHA-256 keluaran 5 menit (seed 1, `auto: true`, produk dari `catalog.json`) direkam: `1e9088e8…6792ee4`. Setelah perubahan, tanpa opsi dan dengan `driftGPerMin: 0` hash-nya sama. Tes permanen memakai daftar produk tetap (hash `b29a9659…504269f9`) supaya edit katalog tidak membuat tes gagal.
- [x] Drift kosong +30 g per 5 menit: `raw.driftG` = +29,05 g, `weight.driftG` = −0,53 g, tanpa peringatan apa pun.
- [x] Drift berbeban: `weight.driftG` = +29,21 g, `raw.driftG` = +29,05 g, tanpa `event-palsu`.

Angka 29 g (bukan 30 g) memang seharusnya begitu: drift dihitung dari selisih rata-rata jendela 10 detik awal dan akhir, yang pusatnya terpisah 290 detik, jadi 6 g/menit × 290/60 = 29 g.

**Verifikasi:**
- [x] `npm test` lulus (121/121), termasuk `monitor-integration.test.mjs` dan 4 tes seed 20 menit yang lama. Mematikan auto-zero di demo membuat tes drift kosong gagal.

**Ketergantungan:** T2, T4

**File:** `web/js/sources/demo.js`, `web/test/demo.test.mjs`, `web/test/monitor-integration.test.mjs`

**Ukuran:** M

## Titik cek A: fondasi

- [x] `npm test` lulus: 46 tes lama + 75 tes baru = 121.
- [x] Tidak ada modul di `web/js/monitor/` (kecuali yang memang UI) yang memakai `document`, `window`, atau `Date.now()`.
- [x] Tinjau bersama pengguna: API dan angka ringkasan sesuai spec 6 (disetujui 26 November 2026).

---

## Fase 2: Halaman monitor tanpa 3D

### T8: Aset Monolith lokal

**Deskripsi:** Salin token Monolith ke `web/vendor/monolith/`, ganti `fonts.css` dengan `@font-face` lokal, unduh woff2, dan siapkan SVG Lucide.

**Kriteria penerimaan:**
- [x] `colors.css`, `typography.css`, `spacing.css`, `effects.css`, `base.css` tersalin; `fonts.css` lokal memuat JetBrains Mono 400/500/700 dan Martian Mono 700 subset latin dari `web/vendor/fonts/`, disertai `OFL.txt`. `SOURCE.md` mencatat asal dan versi paket (`@fontsource/*` dan `lucide-static`, versi dipatok).
- [x] `web/js/monitor/icons.js` mengekspor 10 ikon dari spec 5.1 sebagai string SVG, dengan catatan lisensi ISC.
- [x] `static.mjs` menyajikan `.woff2` sebagai `font/woff2`; tidak ada URL `http(s)://` aktif di CSS vendor.

**Verifikasi:**
- [x] `curl -sI http://localhost:8080/vendor/fonts/<file>.woff2` menampilkan `Content-Type: font/woff2`.
- [x] `npm test` tetap lulus (124/124, termasuk `icons.test.mjs`).

Versi dipatok: `@fontsource/jetbrains-mono@5.3.0`, `@fontsource/martian-mono@5.3.0`, `lucide-static@1.68.0` (rilis 4 November 2026; versi terbaru 1.80.0 baru sehari, jadi tidak dipakai). Isi SVG di `icons.js` dibandingkan dengan file sumber dan identik. `SOURCE.md` ada di `web/vendor/monolith/` beserta SHA-256 setiap file.

Ditemukan: `--ring-focus` Monolith memakai `rgba(244 247 250, 0.55)` (spasi dicampur koma), sehingga tidak sah dan ring fokus tidak tampil. File vendor dibiarkan sama; gaya fokus dipasang ulang di `monitor.css` pada T10.

**Ketergantungan:** tidak ada

**File:** `web/vendor/monolith/*`, `web/vendor/fonts/*`, `web/js/monitor/icons.js`, `web/tools/static.mjs`

**Ukuran:** M (sebagian besar file salinan)

### T9: Opsi baru `chart.js`

**Deskripsi:** Tambah opsi `unit`, `format`, `markers`, `font`, dan metode `setRange`. Ekspor fungsi format dan pemilihan penanda sebagai fungsi murni (spec 5.2).

**Kriteria penerimaan:**
- [x] Tanpa opsi, label sumbu, tooltip, penanda, dan font sama dengan sekarang. Ini dibuktikan dengan tes fungsi murni dan screenshot `index.html?demo=1` sebelum dan sesudah perubahan.
- [x] `setRange({start, end})` membekukan sumbu waktu pada rentang itu; `setRange(null)` kembali ke jendela bergeser.
- [x] Penanda baru di spec 7.1 (`T`, `C`, `S`, `X`, `R`, `·`) bisa diberikan lewat `markers`, masing-masing dengan label tooltip.

**Verifikasi:**
- [x] `npm test` lulus, termasuk `chart.test.mjs` (131/131). Mutasi pada padding bawah rentang Y, batas jarak label 15 menit, dan batas kanan penanda masing-masing tertangkap.
- [x] Periksa manual: `index.html?demo=1` tanpa error console, grafik tampil seperti screenshot sebelumnya.

Bukti perilaku lama: halaman uji di scratchpad menggambar `WeightChart` tanpa opsi dengan data, waktu, dan posisi kursor tetap (dua skenario: berat positif 2 menit dan berat negatif 15 menit). Hash piksel kanvas dan isi tooltip identik sebelum dan sesudah perubahan.

Tambahan di luar rencana awal (spec 5.2 dan 9.2 sudah diperbarui):
- Opsi `yRange` dengan `fitYRange({ includeZero, minSpan })`. Rentang lama selalu memuat 0 g, sehingga raw sekitar 227.000 counts akan tampil hampir datar.
- Field `ink` pada penanda untuk warna glyph. Bawaannya warna lama yang sebelumnya ditulis langsung di kode.
- Jarak label waktu untuk rentang lebih dari 15 menit (10 menit, 30 menit, 1 jam). Label paling kanan dijaga tetap utuh hanya di mode `setRange`.
- `chart.js` juga membaca `--series-1` dan `--surface-1`, jadi `monitor.css` perlu alias untuk keduanya.

**Ketergantungan:** tidak ada

**File:** `web/js/chart.js`, `web/test/chart.test.mjs`

**Ukuran:** S

### T10: Kerangka `monitor.html`: sumber data, chip, tiga grafik, log

**Deskripsi:** Irisan vertikal pertama: halaman yang memantau sensor secara live tanpa sesi dan tanpa 3D, bergaya Monolith.

**Kriteria penerimaan:**
- [x] Tombol Serial/Demo/WebSocket bekerja; `?demo=1`, `?ws=auto`, dan `?ws=<url>` langsung menyambung. Header menampilkan koneksi dan chip stabil/kalibrasi/TARE/HX711 dari `sensor-state`.
- [x] Tiga grafik bertumpuk (berat g, raw counts, noise g) bergerak tiap detik dengan penanda event; jendela 2/5/15 menit bisa dipilih. Log event dan konsol perintah mengirim `TARE`/`STATUS` ke sumber.
- [x] Tata letak spec 7.1 di desktop, dan satu kolom di bawah 900 px. Hanya variabel token yang dipakai di `monitor.css`; alias untuk `chart.js` ada (spec 9.2).

**Verifikasi:**
- [x] Periksa manual: `monitor.html?demo=1` di lebar 1280 px dan 390 px tanpa error console, tanpa scroll horizontal, keempat font termuat.
- [x] `grep -nE '#[0-9a-fA-F]{3,8}\b' web/css/monitor.css web/js/monitor/*.js` tidak menemukan apa pun.
- [x] `npm test` lulus (140/140).

Diperiksa dengan Playwright (skrip di scratchpad) melalui `bridge.mjs --demo`: `?ws=auto` tersambung; replay riwayat tercatat sebagai satu baris log (`riwayat bridge dimuat · 11 baris`) tanpa penanda restart palsu atau event lama di grafik; tombol Status dan perintah `tare` yang diketik sampai ke firmware; konfirmasi TARE muncul karena berat 168 g. Tombol Serial belum dicoba dengan port sungguhan.

Tambahan di luar rencana awal:
- `js/monitor/status-view.js` (murni, `status-view.test.mjs`): tabel penanda grafik, teks log, dan chip status. Spec 5.1 diperbarui.
- `beginReplay()`/`endReplay()` di `sensor-state.js`: riwayat bridge menyusun ulang state tanpa penanda, karena riwayat tidak membawa waktu asli. Tanpa ini, uptime riwayat yang lebih kecil terbaca sebagai restart.
- Bilah demo (tombol skenario, otomatis, drift g/mnt) supaya sesi drift bisa dicoba tanpa console browser.
- Chip memakai titik warna plus teks nilai; saat data basi (> 3 dtk) nilainya diredupkan dan border putus-putus, bukan memakai opacity, agar kontras teks tetap cukup.

**Ketergantungan:** T2, T8, T9

**File:** `web/monitor.html`, `web/css/monitor.css`, `web/js/monitor/main.js`, `web/js/monitor/status-view.js`, `web/js/monitor/sensor-state.js`, `web/test/status-view.test.mjs`, `web/test/sensor-state.test.mjs`

**Ukuran:** M

### T11: Panel sesi uji

**Deskripsi:** Form sesi, Mulai/Stop, berhenti otomatis, ringkasan live, penyimpanan otomatis, daftar sesi, dan pemulihan setelah reload. Logika UI panel dipisah ke `session-panel.js` agar `main.js` tetap kecil.

**Kriteria penerimaan:**
- [x] `Mulai` nonaktif dengan pesan dari `validateConfig`; faktor terisi otomatis dari `state.factor` bila kosong. Sesi berhenti sendiri saat durasi tercapai.
- [x] Ringkasan diperbarui selama sesi; sesi tersimpan tiap 5 detik. Bila storage gagal, muncul peringatan `ekspor sebelum menutup tab`.
- [x] Reload saat sesi aktif memunculkan konfirmasi `beforeunload`; setelah dimuat ulang, sesi itu berstatus `terhenti`. Hapus sesi hanya lewat tombol, dengan konfirmasi.

**Verifikasi:**
- [x] Periksa manual dalam mode demo: sesi `drift kosong` 1 menit berhenti otomatis dan ringkasannya masuk akal; reload di tengah sesi menghasilkan `terhenti`.
- [x] `npm test` tetap lulus (146/146, termasuk `session-panel.test.mjs` untuk `summaryView` dan `formatDuration`).

Hasil Playwright (skrip di scratchpad), demo dengan drift 6 g/mnt dan auto mati:
- Sebelum nama diisi: `Mulai` nonaktif, pesan `nama sesi wajib diisi`; jenis `drift berbeban` tanpa beban acuan memberi `beban acuan wajib diisi untuk drift berbeban`.
- Faktor kosong terisi −483,69 dari baris `[CAL OK]`.
- Sesi 1 menit berhenti dengan `durasi tercapai`: drift raw +5,0 g (−2.415 counts), drift berat +0,1 g, tanpa peringatan. Angka 5 g sesuai 6 g/mnt × 50 dtk jarak pusat jendela.
- Reload saat merekam: dialog `beforeunload` muncul; setelah dimuat, log mencatat sesi terhenti dan ringkasannya memuat `terhenti` serta `sampel-kurang`.
- Hapus meminta konfirmasi dengan nama sesi.
- `setItem` yang melempar `QuotaExceededError`: peringatan `gagal menyimpan sesi: QuotaExceededError · ekspor sebelum menutup tab` tampil dan perekaman tetap berjalan di memori.

Sesi 60 detik berisi 57 sampel karena log `[SENSOR]` demo bergeser sampai 100 ms tiap detik (pemeriksaan interval tiap 100 ms). Firmware asli memakai pola yang sama dengan jeda loop 2 ms, jadi selisihnya jauh lebih kecil.

Tambahan: indeks `session-store` ikut menyimpan `stopReason` agar daftar sesi bisa menampilkan status tanpa memuat sampel.

**Ketergantungan:** T4, T5, T10

**File:** `web/js/monitor/session-panel.js`, `web/js/monitor/main.js`, `web/monitor.html`, `web/css/monitor.css`

**Ukuran:** M

### T12: Tampilan sesi penuh dan ekspor dari UI

**Deskripsi:** Memilih sesi menampilkan rentang penuhnya di tiga grafik. Tombol ekspor menghasilkan CSV sampel, CSV ringkasan, dan PNG gabungan.

**Kriteria penerimaan:**
- [x] Klik sesi di daftar memanggil `setRange` pada tiga grafik dengan penanda sesi; tombol `Live` mengembalikan jendela bergeser.
- [x] `Ekspor CSV` dan `CSV ringkasan` mengunduh hasil `sessionCsv`/`summaryCsv` dengan nama file spec bagian 10.
- [x] `PNG` menggabungkan tiga kanvas grafik dengan judul dan ringkasan teks di kanvas offscreen. Hasilnya tidak kosong dan berlatar warna token `--c-bg-0`.

**Verifikasi:**
- [ ] Periksa manual: buka CSV di Excel/LibreOffice (kolom terpisah benar, BOM membuat huruf tampil benar) dan PNG di penampil gambar. PNG sudah diperiksa visual. CSV baru diperiksa lewat skrip (BOM ada, CRLF, header 8 kolom untuk sampel dan 25 kolom untuk ringkasan); membukanya di Excel menunggu pengguna.
- [x] `npm test` lulus (148/148, termasuk `sessionChartData`).

Hasil Playwright (skrip di scratchpad): membuka sesi 30 dtk dari daftar membuat ketiga grafik memakai `range` sesi, tombol jendela nonaktif, dan keterangan `sesi · png uji · 13:13:11–13:13:41`. Nama file `sesi-png-uji-2026-11-26-13-13-11.csv`/`.png` dan `ringkasan-2026-11-26-13-13-46.csv`. Piksel pojok PNG `rgb(6, 8, 11)` sama dengan `--c-bg-0`, dan 5,5% piksel berisi gambar. Setelah `Live`, titik terakhir grafik berumur 120 ms, jadi data live tetap masuk ke buffer selama tampilan sesi.

Tambahan di luar rencana awal:
- `sessionChartData()` di `status-view.js` (murni, dites): garis diputus pada penanda `putus` dan celah > 3 dtk (`GAP_MS` kini diekspor dari `session.js`).
- Buffer live 16 menit di `main.js`, supaya grafik live bisa dipulihkan setelah melihat sesi.
- PNG memuat baris `penanda · + barang masuk · …` untuk jenis penanda yang muncul di sesi itu, agar gambar bisa dibaca di laporan tanpa tooltip.

**Ketergantungan:** T6, T9, T11

**File:** `web/js/monitor/session-panel.js`, `web/js/monitor/session-png.js`, `web/js/monitor/main.js`, `web/js/monitor/status-view.js`, `web/monitor.html`, `web/css/monitor.css`

**Ukuran:** S

## Titik cek B: kebutuhan 1 dan 2

- [x] `npm test` lulus (148/148).
- [x] `monitor.html?demo=1` dengan drift 6 g/mnt (lewat isian drift di bilah demo): sesi `drift kosong` 5 menit berhenti otomatis setelah 301 dtk dengan 284 sampel. Drift raw +29,0 g (−14.030 counts), drift berat +0,2 g, tanpa peringatan; angka ini sama dengan tes integrasi T7. Ekspor CSV (284 baris) dan PNG berhasil.
- [x] `index.html?demo=1` tanpa error console. Grafik `WeightChart` tanpa opsi tetap identik piksel dengan acuan sebelum T9.
- [ ] Tinjau bersama pengguna. Opsional: pengguna menjalankan satu sesi dengan ESP32 fisik.
- [ ] Tinjau bersama pengguna. Opsional: pengguna menjalankan satu sesi dengan ESP32 fisik.

---

## Fase 3: Model 3D

### T13: `rig-view.js`

**Deskripsi:** Fungsi murni `rigView(state, nowMs, { fullScaleG })` sesuai tabel spec 6.4.

**Kriteria penerimaan:**
- [ ] `deflectDeg` mengikuti rumus dan batas −0,2…1,5; `loadBlock` muncul mulai `CHANGE_THRESHOLD_G` dari `cart.js`.
- [ ] Prioritas `cellStatus` (`fault` > `invalid` > `moving` > `stable`), durasi `readerFlash` 600 ms, cincin (progres 10 detik, `ok` 800 ms, `danger` 1.500 ms), dan LED 300 ms diuji pada batas waktunya.
- [ ] `animating` benar selama ada kedipan, cincin, atau LED, dan salah saat diam.

**Verifikasi:**
- [ ] `npm test` lulus, termasuk `rig-view.test.mjs`.

**Ketergantungan:** T2

**File:** `web/js/monitor/rig-view.js`, `web/test/rig-view.test.mjs`

**Ukuran:** S

### T14: `rig.js` dan panel 3D

**Deskripsi:** Model replika alat dengan three.js r160 dari `web/vendor/three/` (spec 6.5), dipasang di panel 3D `monitor.html`.

**Kriteria penerimaan:**
- [ ] Objek spec 6.5 tampil monokrom dengan garis tepi dan lantai dot-grid. Warna dibaca dari variabel CSS; label `0.174 kg · stabil` dan UID mengikuti model.
- [ ] Semua status spec 6.4 terlihat saat dipicu di mode demo, termasuk `offline` yang meredupkan model.
- [ ] Render hanya saat view berubah atau `animating` (penghitung frame di `window.smartMonitor` tidak naik saat diam). Pixel ratio ≤ 1,5; animasi berhenti dengan `prefers-reduced-motion`; tanpa WebGL muncul blok status teks.

**Verifikasi:**
- [ ] Periksa manual di mode demo: scan, masuk, keluar, timeout, busy, saturasi (lewat perintah demo bila ada, atau `handleLine` dari console).
- [ ] `npm test` tetap lulus.

**Ketergantungan:** T10, T13

**File:** `web/js/monitor/rig.js`, `web/js/monitor/main.js`, `web/monitor.html`, `web/css/monitor.css`

**Ukuran:** M

## Titik cek C: 3D

- [ ] Semua status spec 6.4 terlihat di mode demo.
- [ ] Fallback tanpa WebGL (Chrome `--disable-webgl`) menampilkan blok status teks tanpa error.
- [ ] Tinjau tampilan bersama pengguna.

---

## Fase 4: Embed, verifikasi, dokumentasi

### T15: Mode embed dan log URL bridge

**Deskripsi:** Parameter `embed=1`, `3d=0`, dan `fs=` (spec 7.3 dan 8). Bridge mencetak URL monitor dan URL embed.

**Kriteria penerimaan:**
- [ ] `embed=1` hanya menampilkan model 3D, berat live, chip, grafik berat 2 menit, dan event terakhir. Tidak ada elemen yang bisa memanggil `source.send()`. Tanpa `ws`, parameter dianggap `ws=auto`.
- [ ] Di bawah 480 px model berada di atas angka; `&3d=0` tidak membuat WebGL sama sekali; `fs=` mengubah skala lentur.
- [ ] `bridge.mjs --lan` mencetak `monitor.html?ws=auto` dan `monitor.html?ws=auto&embed=1` untuk localhost dan setiap IP LAN.

**Verifikasi:**
- [ ] Periksa manual: `node tools/bridge/bridge.mjs --demo --lan`, buka URL embed dari baris log.

**Ketergantungan:** T12, T14

**File:** `web/js/monitor/main.js`, `web/css/monitor.css`, `web/tools/bridge/bridge.mjs`

**Ukuran:** S

### T16: Verifikasi browser lengkap

**Deskripsi:** Jalankan seluruh daftar spec 11.2 dengan Playwright + Chromium lokal. Skrip disimpan di scratchpad, kecuali pengguna memilih lain (lihat pertanyaan terbuka di `plan.md`).

**Kriteria penerimaan:**
- [ ] Semua butir spec 11.2 lulus: demo desktop/HP, sesi dan ekspor, reload menjadi `terhenti`, embed dari halaman uji di port lain (termasuk `&3d=0`, tanpa input perintah), fallback WebGL, `prefers-reduced-motion`.
- [ ] axe-core 0 pelanggaran pada `monitor.html` dan mode embed.
- [ ] Tidak ada error console di `monitor.html` maupun `index.html`.

**Verifikasi:**
- [ ] Laporan hasil (lulus/gagal per butir dan screenshot) disampaikan ke pengguna apa adanya.

**Ketergantungan:** T15

**File:** skrip di scratchpad; perbaikan yang ditemukan masuk ke file monitor terkait

**Ukuran:** M

### T17: Dokumentasi

**Deskripsi:** Perbarui dokumentasi agar monitor bisa dipakai tanpa membaca kode.

**Kriteria penerimaan:**
- [ ] `web/README.md`: cara membuka monitor, sesi uji dan ekspor, contoh iframe embed, dan daftar cek jaringan (firewall, *client isolation*, *mixed content*).
- [ ] CLAUDE.md bagian 13 mendapat subbagian monitor sensor dengan status verifikasi yang jujur: hasil T16 dan "belum diuji di hardware".
- [ ] Status di spec berubah dari "belum diimplementasikan" menjadi status sebenarnya.

**Verifikasi:**
- [ ] Ikuti `web/README.md` dari awal di mode demo; setiap langkah sesuai tampilan.

**Ketergantungan:** T16

**File:** `web/README.md`, `CLAUDE.md`, `docs/superpowers/specs/2026-11-26-monitor-sensor-design.md`

**Ukuran:** S

## Titik cek D: selesai

- [ ] Semua kriteria penerimaan T1–T17 terpenuhi; `npm test` lulus.
- [ ] Dokumentasi menyatakan monitor belum diuji di hardware sampai pengguna menjalankan spec 11.3.
- [ ] Pengguna meninjau hasil akhir.
