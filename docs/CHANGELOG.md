# Riwayat perubahan

Riwayat node sensor dan dashboard web, diurutkan dari yang terlama. Status terkini ada di [`status-dan-uji.md`](status-dan-uji.md). Angka tes di setiap entri adalah angka pada saat itu. Pin yang sudah tidak dipakai untuk fungsi tersebut ditandai **(pin lama)**.

## 14 Oktober 2026

- Dokumen awal: prototipe pembacaan RC522 + HX711 dengan satu ESP32 dan simulasi komunikasi dua arah lewat Serial Monitor.

## 15 Oktober 2026

- Kode aktif ada di `src/main.cpp` dan konfigurasi di `platformio.ini`.
- Tampilan Serial Monitor memakai kilogram dengan tiga desimal; perintah `CAL` serta payload `weight_g`/`delta_g` tetap memakai gram.
- Petunjuk kalibrasi sementara memakai iPhone 13 dengan massa nominal 174 g (diganti massa terukur 207 g pada 11 Desember).
- Faktor kalibrasi disimpan di NVS jika penulisan berhasil; TARE tetap wajib setiap boot. Deteksi saturasi HX711 dari program validasi dipertahankan.

## 16 Oktober 2026 (commit `8117966`)

- LED GPIO25 **(pin lama)** dan buzzer GPIO26 **(pin lama)** menyala 300 ms saat `ITEM_ADDED`.
- Inisialisasi PWM buzzer diperbaiki untuk mengatasi error LEDC.
- Log TARE, CAL, RFID, dan `ITEM_ADDED` diberi pembatas `***`.
- Verifikasi: build ESP32 berhasil dan 15 skenario tes host lulus.

## 22 Oktober 2026

- Diagram arsitektur `docs/arsitektur.md` dan `docs/arsitektur.drawio`.
- PR #1 dari branch `rfid-loadcell` di-merge ke `main` (commit `ce7c22d`).

## 26–27 Oktober 2026

- Uji hardware pertama; jurnalnya ada di [`status-dan-uji.md`](status-dan-uji.md) bagian 3.1.
- Firmware ditambah filter median-3 untuk membuang sampel glitch, konfirmasi saturasi 3 sampel berturut-turut beserta pemulihan 10 sampel, kompensasi drift lambat pada berat acuan, dan auto-zero saat platform kosong.
- Tabel wiring HX711 disesuaikan dengan pin di kode saat itu: DOUT GPIO15, SCK GPIO4 **(pin lama)**.
- Verifikasi: build PlatformIO `esp32doit-devkit-v1` berhasil; 17 skenario host C++11 dengan mock Arduino/driver lulus. Cakupannya startup/UID hingga 10 byte, faktor tersimpan saat boot, RFID offline, barang masuk/keluar, ambang perubahan tanpa tag, scan kedua/duplikat/timeout, pemulihan HX711, perintah RX/input invalid/input panjang, tampilan kg/noise, saturasi, kegagalan penyimpanan, perputaran `millis()`, indikator LED/buzzer, glitch satu sampel −6.455.880 counts, serta drift +30 g dalam 300 detik pada platform kosong dan berbeban. Filter baru belum diuji di hardware. Perubahan ini baru di-commit pada 30 November (`d5b1b5c`).

## 29 Oktober 2026

- Dashboard web 3D realtime di folder `web/` dengan sumber data Web Serial, mode demo, dan bridge WebSocket. Dashboard membaca keluaran Serial firmware, sehingga firmware tidak diubah.
- Verifikasi: 46 unit test Node lulus (parser, keranjang, katalog, tata letak bola, penempatan label, ekspor CSV, dan integrasi simulator 20 menit dengan 4 seed). Playwright + Chrome lokal tanpa error console untuk mode demo, 14 barang, dialog katalog, persistensi, multi-troli, ekspor CSV, struk, mode kiosk, Web Serial dengan port tiruan, dan bridge demo dengan dua klien. Belum diuji dengan ESP32 fisik.

## 26 November 2026

- Spec dan rencana monitor sensor `web/monitor.html` (`docs/superpowers/specs/2026-11-26-monitor-sensor-design.md`, `tasks/2026-11-26-monitor-sensor/`). T1–T12 diselesaikan sesudahnya; titik cek B di `tasks/todo.md` mencatat 148 unit test lulus.

## 30 November 2026 (commit `2daa299`)

- `index.html` memuat grafik berat/raw/noise dan tab **Sesi uji** dari monitor sensor (`web/js/monitor/sensor-panel.js`, dipakai juga oleh `monitor.html`). Desain: `docs/arsip/2026-11-30-dashboard-gabungan-design.md`.
- `index.html` memakai Monolith Design System seperti `monitor.html`: token di `web/vendor/monolith/`, tema gelap saja, ikon Lucide lokal, dan warna adegan 3D dibaca dari token. Label ditulis kapital langsung tanpa `text-transform`.
- Bridge `--nodered` meneruskan payload JSON, log `[SENSOR]`, banner boot, dan katalog ke Node-RED tim. Flow dan Dashboard 2.0 ada di `web/nodered/`.
- Verifikasi: 15 unit test Node-RED (total 163 saat itu); dashboard gabungan dan tampilan Monolith diverifikasi dengan 164 unit test. Playwright + Chrome tanpa error console untuk dashboard gabungan, tampilan Monolith (23 pemeriksaan), dan dashboard Node-RED dengan bridge demo.
- Temuan: dashboard yang dibuka sebagai klien baca saja ke bridge (COM7) menampilkan data ESP32 asli dengan `raw=0` di semua log, saat HX711 masih di DOUT GPIO15 **(pin lama)**.

## 2 Desember 2026 (commit `1a893c4`)

- Pesan error saat port serial gagal dibuka diperjelas. Branch `dashboard-web` di-push ke GitHub.

## 10 Desember 2026

- HX711 dipindahkan dan disolder ke DOUT GPIO32 dan SCK GPIO33. Konstanta `HX_DOUT`/`HX_SCK` di firmware disesuaikan. Pin GND modul HX711 ternyata tidak tersambung ke pad dan disolder ulang ([`status-dan-uji.md`](status-dan-uji.md) bagian 3.2).
- Pengujian HX711 di Arduino IDE memakai library bogde: argumen ketiga `begin()` adalah gain, sehingga `begin(DT, SCK, true)` membuat pembacaan membeku. Gunakan `begin(DT, SCK)`.

## 11 Desember 2026 (commit `c3abdb1`, `2ab46bb`, `053e6b0`)

- **Validasi RFID.** Saat boot dan setiap 2 detik, firmware membaca `VersionReg` lalu menguji tulis-baca SPI pada `ModWidthReg` (nilai asli dikembalikan). Reader yang putus dilaporkan sekali dengan `RFID_OFFLINE`; reader yang merespons lagi atau antenanya mati diinisialisasi ulang otomatis. UID yang panjangnya bukan 4/7/10 byte, berisi 00/FF semua, atau berupa UID acak 4 byte berawalan `08` ditolak dengan `RFID_INVALID`. Perintah `RFID` menginisialisasi ulang reader dan mencetak hasil validasi. Web mengenali kedua event baru. Verifikasi: 19 skenario host, 165 unit test web, build PlatformIO.
- **Indikator.** LED pindah dari GPIO25 **(pin lama)** ke GPIO27, buzzer dari GPIO26 **(pin lama)** ke GPIO13. Setiap event dibedakan dengan pola nyala/mati dan prioritas; tanpa pola, LED menampilkan status sensor error/belum siap/siap. Verifikasi: 21 skenario host dan build PlatformIO.
- **Tombol TARE fisik** di GPIO25 (ke GND, pull-up internal), memakai pin yang dilepas LED. Menahan tombol 2 detik menjalankan TARE sekali; TARE yang ditolak dibunyikan dengan pola peringatan. Perintah `TARE` dan `RX TARE` tetap ada dan memakai `tryTare()` dengan syarat yang sama. Verifikasi: 22 skenario host dan build PlatformIO.
- Payload JSON tidak berubah. Ketiga fitur belum diuji di hardware.
- Massa ponsel acuan kalibrasi ditetapkan 207 g (terukur), menggantikan nominal 174 g.
- Dokumentasi dirapikan. `CLAUDE.md` dipangkas dari 1.228 menjadi 86 baris: salinan `src/main.cpp` dan paragraf "Pembaruan" dihapus, isinya dipindah ke `docs/panduan-hardware.md`, `docs/firmware.md`, `docs/status-dan-uji.md`, dan dokumen ini. Aturan kontrak firmware–web dan tampilan Monolith pindah ke `.claude/rules/`. `README.md` ditulis ulang, rujukan `CODEX.md` yang mati diperbaiki, dan `docs/arsitektur.md` mencatat keputusan UART ke ESP32-S3 serta jalur uji bridge → Node-RED. Rencana dashboard 29 Oktober dan spec dashboard gabungan dipindah ke `docs/arsip/`.
- Upload yang terpotong membuat ESP32 reset terus (`rst:0x3`); setelah upload ulang, HX711 terbaca raw 0 dan RC522 gagal tes SPI ([`status-dan-uji.md`](status-dan-uji.md) bagian 3.2 no. 6–8).
- **Wizard kalibrasi `C`** (commit `7a38a71`, spec `docs/superpowers/specs/2026-12-11-kalibrasi-wizard-design.md`). Langkahnya: kosongkan platform → taruh beban acuan → ketik massa dalam gram. Titik nol diambil di dalam wizard, sehingga TARE ulang tidak diperlukan. Event baru: `CAL_STARTED`, `CAL_ZERO_OK`, `CAL_LOAD_OK`, dan `CAL_ABORTED`, masing-masing dengan pola bunyi; `CALIBRATION_OK` kini berbunyi 1 bip 500 ms. Wizard batal lewat `X`, timeout 60 detik per langkah, atau gangguan HX711. Massa acuan tidak disimpan di firmware. Setelah kalibrasi, mengangkat beban acuan tidak lagi memicu `WEIGHT_CHANGED_UNPAIRED`.
- **Perintah inisial** `H`/`S`/`T`/`C`/`X`/`R`. Huruf kecil dan nama panjang tetap diterima, termasuk `RX t`. Teks `HELP` tidak lagi mencontohkan `CAL 174`.
- **Tombol GPIO25:** klik pendek = TARE saat dilepas; tahan 2 detik = wizard kalibrasi (sebelumnya tahan 2 detik = TARE). `TARE_HOLD_MS` menjadi `CAL_HOLD_MS`.
- **Web** (commit `8d0301c`): konsol `index.html` dan `monitor.html` menampilkan satu baris per kejadian, dengan JSON mentah dibuka lewat klik. `[TX-SIMULASI]` disembunyikan, dan TELEMETRY dapat disembunyikan. Panel wizard kalibrasi menyediakan isian massa dan tombol Batal. Simulator demo meniru wizard. `text-transform` dihapus dari `style.css`.
- Verifikasi wizard, perintah, dan konsol: 28 skenario host, 182 unit test web, `pio run`, dan 66 pemeriksaan Playwright mode demo. Belum diuji di hardware, karena HX711 dan RC522 sedang tidak berfungsi.
- `tasks/` menjadi folder induk dengan subfolder rencana bertanggal (`tasks/README.md`).
- **Log disk dan laporan bug** (spec `docs/superpowers/specs/2026-12-11-log-disk-dan-laporan-bug-design.md`, commit `4611ffb`): `serve.mjs` mendapat API lokal `/api/log` yang menulis ke `logs/` (diabaikan git). Isinya log Serial mentah per koneksi Web Serial, folder jurnal per Sesi Uji (README, CSV, PNG, potongan log), dan folder laporan bug (README, log 10 menit terakhir, `events.csv`, `state.json`, error console). Tombol **Laporkan bug** menyalin path folder agar dapat ditempelkan ke Claude Code. Verifikasi: 207 unit test dan 56 pemeriksaan Playwright mode demo; belum dicoba dengan ESP32 fisik.
- Sore hari pemilik melaporkan HX711 dan RC522 normal kembali dan wizard kalibrasi berjalan di alat. Laporan ini belum dibuktikan dengan log.

## 12 Desember 2026 (commit `6171a64`–`c99e150`)

- **Barang keluar dengan berat cocok** (spec `docs/superpowers/specs/2026-12-12-keluar-otomatis-berat-cocok-design.md`, firmware `befb666`). Sesi uji `ens2` menunjukkan barang yang diangkat tanpa scan selalu menjadi `WEIGHT_CHANGED_UNPAIRED`, karena reader di luar troli membuat berat turun sebelum tag dapat discan. Firmware kini menyimpan daftar barang di RAM (`CART_MAX` 32) dan mencocokkan penurunan berat dengan berat saat masuk (`MATCH_TOLERANCE_G` 10 g). Satu kandidat: `ITEM_REMOVED` dengan `match: "weight"`. Dua kandidat atau lebih: event baru `REMOVAL_SCAN_NEEDED`, pola 2 bip sedang, dan state `WAIT_TAG` 10 detik untuk scan susulan (`match: "scan_after"`). Semua payload mendapat field `match`. Scan konfirmasi setelah keluar otomatis tidak memicu `RFID_SCAN`. Perintah `S` mencetak daftar barang.
- **Web** (`58145da`, `10b32dc`): parser dan keranjang mengenali `REMOVAL_SCAN_NEEDED` dan `match`; toleransi keluar di web disamakan menjadi 10 g (sebelumnya max(20 g, 15%)). Dashboard menampilkan banner "BERAT TURUN · SCAN BARANG YANG DIANGKAT", penanda `?` di grafik, dan pesan "berat cocok". Simulator, bridge demo, dan flow Node-RED mengikuti aturan baru; hash determinisme simulator direkam ulang.
- **Katalog contoh dihapus** (`73e76bd`): `web/catalog.json` dihapus karena master produk dikelola anggota tim lain. Dashboard memakai katalog lokal di browser (ekspor `katalog-lokal.json`); simulator memakai `DEMO_PRODUCTS` (UID dan berat). Node-RED tidak lagi menerima katalog; isi troli berisi UID dan berat.
- **Kartu label 3D dapat digeser** (`c99e150`), murni tampilan.
- Node-RED tim pindah ke `https://103-155-224-184.sslip.io/`; contoh perintah di dokumen diperbarui. Deploy flow baru belum dilakukan.
- Verifikasi: 39 skenario host, 224 unit test web, `pio run` (RAM 7,0%, flash 24,1%), dan pemeriksaan Playwright mode demo. Aturan keluar baru belum diuji di hardware.
- **MQTT lewat Wi-Fi** (keputusan tim, spec `docs/superpowers/specs/2026-12-12-mqtt-wifi-design.md`, commit `e3b03bf`–dokumen): ESP32 sensor langsung ke broker `mqtts://103-155-224-184.sslip.io:8883` dengan esp-mqtt (`src/net.cpp`), menggantikan rencana UART ke ESP32-S3. Topik `event`/`log`/`status`/`cmd`, antrean offline 50 event, payload `boot_id` + `transport: "mqtt"` tanpa `delivered`. Wi-Fi (maksimal 3) dan akun broker diisi dari Pengaturan dashboard (hex, NVS, disensor di log). `bridge.mjs --mqtt` untuk dashboard tanpa kabel (log disk dan `/api/log` di bridge), flow Node-RED dengan MQTT In. Kontrak tim: `docs/mqtt.md`. Verifikasi: 44 skenario host, 233 unit test web, `pio run` (RAM 21,3%, flash 75,7%). Belum diuji di hardware atau broker asli; jaringan kampus menutup port 8883.
- **Perbaikan dari uji cepat `ens6`** (`c3bf582`, `8919c19`): publish MQTT lewat task `net_tx` (antrean `esp_mqtt_client_enqueue` terlalu lambat dan membuang pesan >30 s), toleransi berat cocok max(10 g, 4%), beban tanpa tag dicatat di daftar firmware agar tidak mengeluarkan barang lain, barang yang dimasukkan lagi setelah scan konfirmasi menjadi `ITEM_ADDED`, dan sapu platform kosong dengan `ITEM_REMOVED` `match: "empty"`. Web, simulator, dan flow Node-RED mengenali `empty`. Verifikasi: 47 skenario host, 235 unit test, Playwright mode demo. Belum diuji di alat.

## 14 Desember 2026

- Alamat Node-RED tim kembali ke `https://nodered.103-155-224-184.sslip.io/` (ditegaskan pemilik). Domain utama dipakai aplikasi belanja tim; broker MQTT tetap di domain utama karena sertifikat port 8883 hanya berlaku untuk nama itu. Contoh perintah di `CLAUDE.md`, `web/README.md`, dan info tab flow diperbarui.
- Flow Node-RED baru (MQTT In, tanpa katalog, `REMOVAL_SCAN_NEEDED`, `match`) di-deploy ke alamat `nodered.`. Node MQTT In tersambung ke broker dan dashboard menerima log `[SENSOR]` serta status dari ESP32 fisik.
- **Perbaikan adaptor MQTT Node-RED:** log `[SENSOR]` sebelum TARE (`berat=belum valid`, tanpa `noise_pp`) dibuang oleh regex lama, sehingga raw HX711 kosong dan chip data menampilkan `TIDAK ADA DATA` walau ESP32 publish tiap detik. Adaptor kini mengikuti aturan `parseSensorLine()` di web. Verifikasi: 236 unit test web, lalu dashboard di server menampilkan raw dan `online`.
