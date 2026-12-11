# Daftar tugas: kalibrasi terpandu, perintah inisial, dan konsol web ringkas

Rencana: `plan.md` di folder yang sama. Spec: `docs/superpowers/specs/2026-12-11-kalibrasi-wizard-design.md`.

Perintah verifikasi:
- Tes host: `python test/host/run.py`
- Build: `pio run`
- Tes web: `cd web && npm test`

Tingkat verifikasi yang dicatat: "sudah diuji di hardware", "lulus tes host-mock atau Playwright", atau "belum diuji". Tidak ada tugas di rencana ini yang dapat mencapai "sudah diuji di hardware" selama HX711 dan RC522 belum berfungsi.

---

## Fase 1: Firmware

### Tugas 0: Skeleton firmware (gerbang pemilik)

**Deskripsi:** Tunjukkan kepada pemilik, tanpa logika: konstanta baru (spec 3.4), `enum CalStep`, struct state wizard, deklarasi fungsi wizard dan pola bunyi, perubahan urutan `loop()`, serta daftar nama skenario tes host baru, masing-masing dengan komentar TODO.

**Kriteria penerimaan:**
- [ ] Skeleton ditunjukkan sebagai diff yang dapat dikompilasi (`pio run` berhasil, tes host lama tetap lulus).
- [ ] Pemilik menyetujui skeleton sebelum tugas 1 dimulai.

**Ketergantungan:** tidak ada

**File:** `src/main.cpp`, `test/host/test_main.cpp`, `test/host/run.py`

**Ukuran:** S

### Tugas 1: Perintah inisial, huruf kecil, dan alias

**Deskripsi:** `serviceSerial()` memangkas baris dan mengubahnya ke huruf besar, termasuk awalan `RX`. `handleCommand()` menerima `H`/`S`/`T`/`R` beserta aliasnya (spec 3.1). Angka di luar wizard menjadi perintah tidak dikenal. Teks `HELP` ditulis ulang tanpa contoh massa ponsel, dan pesan `[CAL DITOLAK]` lama menyarankan `C`.

**Kriteria penerimaan:**
- [ ] `t`, `T`, `tare`, `TARE`, `rx t`, dan `RX TARE` menghasilkan TARE dengan syarat `tryTare()` yang sama.
- [ ] `s`, `STATUS`, `GET_STATUS`, `RX S`, dan `RX PING` dilayani. `H`/`HELP` dan `R`/`RFID` hanya dilayani dari Serial lokal.
- [ ] Teks `HELP` dan pesan `[CAL DITOLAK]` tidak lagi memuat `174` maupun `iPhone`.

**Verifikasi:**
- [ ] Skenario host baru `command_aliases` lulus; skenario `commands` lama disesuaikan bila memeriksa teks lama.
- [ ] `pio run` berhasil.

**Ketergantungan:** tugas 0

**File:** `src/main.cpp`, `test/host/test_main.cpp`, `test/host/run.py`

**Ukuran:** S

### Tugas 2: Wizard, jalur berhasil

**Deskripsi:** `C` memulai wizard bila syarat mulai terpenuhi (spec 3.3). Langkah kosong, beban, dan massa berjalan dengan kriteria diam berbasis faktor lama atau `CAL_RAW_QUIET_COUNTS`. Event `CAL_STARTED`, `CAL_ZERO_OK`, `CAL_LOAD_OK`, dan `CALIBRATION_OK` dicetak, dan pola bunyi spec 4.2 ditambahkan ke `EVENT_INDICATORS`. Selama wizard `tared = false` dan `serviceWeightEvents()` tidak menghasilkan event. Massa yang valid menyimpan faktor ke NVS, menetapkan `rawOffset = zeroRaw`, `tared = true`, dan mencetak log `[CAL OK] Faktor=...` dengan format lama.

**Kriteria penerimaan:**
- [ ] Wizard dengan faktor lama negatif maupun tanpa faktor menghasilkan urutan event yang benar.
- [ ] Hasil wizard: faktor tersimpan di mock NVS, offset sama dengan titik nol, dan berat terbaca mendekati massa acuan tanpa TARE ulang.
- [ ] Setiap event wizard membunyikan pola yang ditentukan spec 4.2; `CAL <gram>` lama berbunyi 500 ms saat berhasil.

**Verifikasi:**
- [ ] Skenario host baru `cal_wizard` dan `cal_wizard_uncalibrated` lulus; `indicator_patterns` diperluas untuk pola wizard.
- [ ] Skenario lama tetap lulus. `pio run` berhasil.

**Ketergantungan:** tugas 1

**File:** `src/main.cpp`, `test/host/test_main.cpp`, `test/host/run.py`

**Ukuran:** M

### Tugas 3: Wizard, batal dan penolakan

**Deskripsi:** Tambahkan jalur gagal pada spec 3.3. `X` dan timeout 60 detik per langkah memulihkan offset serta `tared`. Gangguan `HX711_TIMEOUT`/`HX711_SATURATION` membatalkan wizard tanpa pemulihan. Massa tidak valid tetap di langkah 3 dengan pola peringatan. Selama wizard, `T`, `CAL <gram>`, `C`, dan `RX T` ditolak, sedangkan scan RFID mendapat `RFID_SCAN_UNVERIFIED`.

**Kriteria penerimaan:**
- [ ] Setiap pembatalan mencetak `[CAL] Dibatalkan: <alasan>.` lalu tepat satu `CAL_ABORTED`, dan faktor lama tidak berubah.
- [ ] `abc`, `0`, dan `5` di langkah 3 ditolak tanpa keluar dari wizard; angka di langkah 1–2 ditolak dengan pesan khusus.
- [ ] Syarat mulai yang tidak terpenuhi (scan menunggu, HX711 offline, jendela belum penuh) mencetak `[CAL DITOLAK]` dan pola peringatan tanpa event.

**Verifikasi:**
- [ ] Skenario host baru `cal_wizard_abort` (X, timeout, HX711 timeout, faktor gagal validasi) dan `cal_wizard_guards` (perintah ditolak, scan, massa tidak valid, `millis()` berputar) lulus.
- [ ] `pio run` berhasil.

**Ketergantungan:** tugas 2

**File:** `src/main.cpp`, `test/host/test_main.cpp`, `test/host/run.py`

**Ukuran:** M

### Tugas 4: Tombol GPIO25

**Deskripsi:** Ubah `serviceTareButton()` sesuai spec 3.2. Klik pendek (30 ms sampai < 2 s) menjalankan `tryTare()` saat tombol dilepas. Tahan `CAL_HOLD_MS` memulai wizard selagi tombol ditekan, tanpa TARE saat dilepas. Selama wizard, tombol diabaikan. `TARE_HOLD_MS` diganti nama menjadi `CAL_HOLD_MS`.

**Kriteria penerimaan:**
- [ ] Klik pendek menghasilkan tepat satu `TARE_OK` setelah dilepas; TARE yang ditolak membunyikan pola peringatan.
- [ ] Tahan 2 detik menghasilkan `CAL_STARTED` saat batas tercapai, dan melepas tombol tidak menghasilkan `TARE_OK`.
- [ ] Klik atau tahan selama wizard tidak mengubah state wizard maupun offset.

**Verifikasi:**
- [ ] Skenario `tare_button` ditulis ulang (pantulan 5 ms, klik, tolak, `millis()` berputar) dan skenario baru `cal_button` lulus.
- [ ] `pio run` berhasil.

**Ketergantungan:** tugas 3

**File:** `src/main.cpp`, `test/host/test_main.cpp`, `test/host/run.py`

**Ukuran:** S

### Titik cek A: firmware

- [ ] `python test/host/run.py` lulus seluruhnya; jumlah skenario dicatat.
- [ ] `pio run` berhasil; penggunaan RAM dan flash dicatat.
- [ ] Format payload dan log `[SENSOR]` tidak berubah (diff ditinjau).
- [ ] Tinjauan pemilik, lalu commit. Status: "lulus tes host-mock", belum diuji di hardware.

---

## Fase 2: Web murni

### Tugas 5: Skeleton modul web (gerbang pemilik)

**Deskripsi:** Tunjukkan ekspor `console-format.js`, `cal-wizard.js`, dan `cal-panel.js` beserta signature, bentuk objek keluaran, dan nama tes, masing-masing dengan TODO.

**Kriteria penerimaan:**
- [ ] `npm test` tetap lulus dengan skeleton.
- [ ] Pemilik menyetujui skeleton.

**Ketergantungan:** titik cek A (atau spec, bila dikerjakan paralel)

**File:** `web/js/console-format.js`, `web/js/cal-wizard.js`, `web/js/cal-panel.js`

**Ukuran:** XS

### Tugas 6: Kontrak dan simulator

**Deskripsi:** Tambahkan empat event `CAL_*` ke `KNOWN_EVENTS`. `demo.js` meniru perilaku firmware baru: huruf kecil, inisial, alias, `X`, angka massa, wizard tiga langkah (langkah 2 memakai berat simulasi dari tombol demo tambah barang), pesan penolakan, dan `HELP` baru.

**Kriteria penerimaan:**
- [ ] `parseLine()` menerima payload dengan event `CAL_*` sebagai `payload`, bukan `invalid`.
- [ ] Mode demo menghasilkan urutan event wizard yang sama dengan skenario host `cal_wizard`, termasuk batal dengan `X`.
- [ ] `t` dan `RX T` di mode demo menjalankan TARE.

**Verifikasi:**
- [ ] `protocol.test.mjs` dan `demo.test.mjs` diperluas dan lulus.

**Ketergantungan:** tugas 5

**File:** `web/js/protocol.js`, `web/js/sources/demo.js`, `web/test/protocol.test.mjs`, `web/test/demo.test.mjs`

**Ukuran:** M

### Tugas 7: `cal-wizard.js`

**Deskripsi:** Modul murni yang menyusun status wizard dari baris yang sudah di-parse (spec 5.2): transisi `CAL_*`, kembali idle karena `CALIBRATION_OK`/`CAL_ABORTED`/banner boot, pengaman 65 detik, dan tampilan `{ active, step, title, instruction, massEnabled }`.

**Kriteria penerimaan:**
- [ ] Semua transisi dan pengaman 65 detik teruji dengan waktu yang disuntikkan, tanpa `Date.now()`.
- [ ] Isian massa hanya aktif di langkah 3.

**Verifikasi:**
- [ ] `web/test/cal-wizard.test.mjs` lulus.

**Ketergantungan:** tugas 5

**File:** `web/js/cal-wizard.js`, `web/test/cal-wizard.test.mjs`

**Ukuran:** S

### Tugas 8: `console-format.js`

**Deskripsi:** Modul murni yang mengubah baris Serial menjadi baris konsol ringkas (spec 5.1): `waktu · #seq · EVENT · detail` untuk payload, level warna per event, gema perintah `> T`, baris log apa adanya, `[TX-SIMULASI]` disembunyikan, dan penanda `[SENSOR]` serta `TELEMETRY` untuk filter.

**Kriteria penerimaan:**
- [ ] Detail per event memuat field yang relevan (UID, berat, delta, status) dalam kg tiga desimal sesuai `format.js`.
- [ ] Setiap event yang dikenal mendapat level `ok`, `warn`, `error`, atau netral sesuai spec 5.1.
- [ ] JSON mentah tersedia untuk dibuka.

**Verifikasi:**
- [ ] `web/test/console-format.test.mjs` lulus.

**Ketergantungan:** tugas 5

**File:** `web/js/console-format.js`, `web/test/console-format.test.mjs`

**Ukuran:** S

### Titik cek B: modul web

- [ ] `cd web && npm test` lulus; jumlah tes dicatat.

---

## Fase 3: Web UI

### Tugas 9: `index.html`

**Deskripsi:** Konsol tab Konsol memakai `console-format.js` dan menampilkan satu baris per kejadian. Klik membuka JSON, `[TX-SIMULASI]` tidak tampil, dan kotak "sembunyikan TELEMETRY" (bawaan aktif) menggantikan "sembunyikan json". Panel wizard dari `cal-panel.js` dipasang. Tombol cepat menjadi T/S/C/H, placeholder dan datalist diperbarui, dan `text-transform` di `style.css` baris 222 dihapus.

**Kriteria penerimaan:**
- [ ] Mode demo: wizard dapat dijalankan dari tombol C sampai `CALIBRATION_OK`, termasuk batal.
- [ ] Konsol hanya memakai token warna Monolith, tanpa kode warna langsung.
- [ ] Tidak ada regresi fitur lama: log, keranjang, grafik, sesi, dan ekspor CSV.

**Verifikasi:**
- [ ] `npm test` lulus; pemeriksaan Playwright di tugas 11.

**Ketergantungan:** titik cek B

**File:** `web/index.html`, `web/js/ui.js`, `web/js/main.js`, `web/js/cal-panel.js`, `web/css/style.css`

**Ukuran:** M

### Tugas 10: `monitor.html`

**Deskripsi:** Perubahan yang sama untuk kartu konsol `monitor.html`, memakai modul yang sama. Tombol Ping tetap ada.

**Kriteria penerimaan:**
- [ ] Wizard dan konsol ringkas berperilaku sama dengan `index.html`.
- [ ] Grafik dan sesi uji `monitor.html` tidak berubah.

**Verifikasi:**
- [ ] `npm test` lulus; pemeriksaan Playwright di tugas 11.

**Ketergantungan:** tugas 9

**File:** `web/monitor.html`, `web/js/monitor/main.js`, `web/css/monitor.css`

**Ukuran:** S

### Tugas 11: Verifikasi Playwright

**Deskripsi:** Pasang paket `playwright` di scratchpad (bukan di repo). Jalankan pemeriksaan mode demo untuk kedua halaman pada 1366×768 dan 390 px: konsol ringkas, klik membuka JSON, filter, wizard sampai selesai, batal, dan tidak ada error console. Simpan tangkapan layar di scratchpad.

**Kriteria penerimaan:**
- [ ] Semua pemeriksaan lulus tanpa error console di kedua halaman dan kedua ukuran.
- [ ] Tangkapan layar konsol dan panel wizard tersedia untuk ditinjau pemilik.

**Ketergantungan:** tugas 10

**File:** skrip di scratchpad; tidak ada file repo

**Ukuran:** S

### Titik cek C: web

- [ ] `npm test` dan pemeriksaan Playwright lulus.
- [ ] Pemilik mencoba mode demo (`?demo=1`) di browser sendiri.
- [ ] Commit. Status: "lulus tes host/Playwright", belum diuji di hardware.

---

## Fase 4: Dokumen

### Tugas 12: Dokumen firmware dan hardware

**Deskripsi:** Perbarui dokumen sesuai spec 7:
- `docs/panduan-hardware.md`: tabel pola (2.4), tombol (2.5), kalibrasi lewat wizard dengan `CAL <gram>` sebagai cara lama (4), dan tabel perintah (5).
- `docs/firmware.md`: tabel event, wizard, dan konstanta baru.
- `CLAUDE.md`: baris perintah firmware.
- `test/host/README.md`: cakupan skenario baru.

**Kriteria penerimaan:**
- [ ] Tidak ada lagi petunjuk "tahan tombol 2 detik untuk TARE" maupun contoh `CAL 174` di dokumen aktif.
- [ ] Konstanta tuning ditandai sebagai nilai awal yang belum diukur.

**Verifikasi:**
- [ ] `git grep -nE "TARE_HOLD_MS|tahan.*2 detik.*TARE|CAL 174" -- . ":(exclude)docs/arsip" ":(exclude)docs/CHANGELOG.md" ":(exclude)docs/superpowers" ":(exclude)tasks"` kosong.

**Ketergantungan:** titik cek C

**File:** `docs/panduan-hardware.md`, `docs/firmware.md`, `CLAUDE.md`, `test/host/README.md`

**Ukuran:** S

### Tugas 13: Status, changelog, dan dokumen web

**Deskripsi:** Perbarui sisa dokumen:
- `docs/status-dan-uji.md`: baris status wizard, perintah, tombol, dan konsol web dengan tingkat verifikasi jujur; rencana uji wizard di perangkat; angka tes terbaru.
- `docs/CHANGELOG.md`: entri baru.
- `web/README.md`: konsol dan panel wizard.
- Status spec dan `tasks/README.md`.

**Kriteria penerimaan:**
- [ ] Angka tes di `status-dan-uji.md` sama dengan hasil titik cek A–C.
- [ ] Tidak ada klaim "diuji di hardware" untuk fitur rencana ini.

**Verifikasi:**
- [ ] Tinjauan diff dokumen.

**Ketergantungan:** tugas 12

**File:** `docs/status-dan-uji.md`, `docs/CHANGELOG.md`, `web/README.md`, `docs/superpowers/specs/2026-12-11-kalibrasi-wizard-design.md`, `tasks/README.md`

**Ukuran:** S

### Titik cek D: selesai

- [ ] `python test/host/run.py`, `cd web && npm test`, dan `pio run` lulus.
- [ ] Grep data pribadi pada file yang berubah bersih.
- [ ] Commit; pemilik melakukan push.
- [ ] Tinjauan akhir bersama pemilik. Uji di perangkat dijadwalkan setelah HX711 dan RC522 berfungsi.
