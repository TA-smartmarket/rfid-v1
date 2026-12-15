# Status dan pengujian

Satu-satunya tempat status node sensor. Perbarui tabel bagian 1 di tempat dan jangan menambah paragraf "Pembaruan". Riwayat perubahan dicatat di [`CHANGELOG.md`](CHANGELOG.md) dan di commit git.

Bukti uji di alat sebaiknya berupa folder `logs/sesi/...` atau `logs/serial/...` dari dashboard. Karena `logs/` tidak masuk git, salin angka penting dan nama foldernya ke jurnal di bawah.

Tingkat verifikasi:

- **Diuji di hardware**: dijalankan pada ESP32 dan sensor fisik, dengan log sebagai bukti.
- **Lulus tes host/Playwright**: lulus tes host-mock (`test/host/`), unit test web, atau pemeriksaan browser. Tingkat ini tidak membuktikan perilaku hardware.
- **Belum diuji**: kode ada, tetapi belum dijalankan pada kedua tingkat di atas.
- **Dilaporkan pemilik**: disampaikan pemilik proyek; log belum diperiksa.

## 1. Status terkini

Diperbarui 15 Desember 2026.

| Komponen | Status | Tanggal | Bukti dan catatan |
| --- | --- | --- | --- |
| Build firmware `esp32doit-devkit-v1` | Build berhasil | 15 Des 2026 | `pio run`: RAM 22,7%, flash 76,0% (Wi-Fi + esp-mqtt + TLS + task publish) |
| Tes host firmware | Lulus tes host | 15 Des 2026 | `python test/host/run.py`: 49 skenario lulus, termasuk barang keluar, beban tanpa tag, sapu platform kosong, Wi-Fi/MQTT, perintah dari topik `cmd` (`net_cmd`), cadangan jaringan (`net_wifi_fallback`), dan penolakan akun broker (`net_refused`) |
| Unit test web | Lulus unit test | 15 Des 2026 | `cd web && npm test`: 255 tes lulus, termasuk flow Node-RED, adaptor `bridge --mqtt`, login dashboard daring, form jaringan dan umpan baliknya (`net-form.test.mjs`), dan sensor password |
| Barang masuk: scan lalu taruh (pin HX711 GPIO32/33) | Diuji di hardware | 12 Des 2026 | Sesi `ens2` (jurnal 3.3 no. 1): tiga `ITEM_ADDED` (+85,4 g, +135,0 g, +373,0 g) dengan UID yang benar |
| Barang keluar dengan berat cocok, `REMOVAL_SCAN_NEEDED`/`WAIT_TAG`, scan konfirmasi, field `match` | Diuji di hardware dengan firmware sebelum `c3bf582`; perbaikan `c3bf582` (toleransi max(10 g, 4%), beban tanpa tag, masuk lagi, `match: "empty"`) belum diuji di alat | 12 Des 2026 | Sesi `ens5` (jurnal 3.3 no. 4): tiga barang keluar tanpa scan menjadi `ITEM_REMOVED` `match: "weight"` dengan selisih 0,0–0,4 g. Sesi `ens6` (jurnal 3.3 no. 5): 5/5 kasus `REMOVAL_SCAN_NEEDED` diselesaikan scan susulan dengan benar. Spec `docs/superpowers/specs/2026-12-12-keluar-otomatis-berat-cocok-design.md`. Firmware sebelum K-10 menghasilkan `WEIGHT_CHANGED_UNPAIRED` untuk barang yang keluar tanpa scan (jurnal 3.3 no. 2). Toleransi untuk barang ≥ 250 g belum diuji |
| RC522: baca UID | Diuji di hardware | 26–27 Okt 2026 | Jurnal 3.1 no. 2, `VersionReg=0xB2`. Pustaka MFRC522 1.4.12 tidak memetakan 0xB2 (FM17522 = 0x88), jadi identitas chip belum diketahui; sebut "modul kompatibel RC522". Jarak baca belum diukur. 11 Des siang: `VersionReg=0xEE` dan tes tulis-baca SPI gagal (jurnal 3.2 no. 8); sore: dilaporkan pemilik normal lagi, log belum diperiksa. 12 Des (sesi `ens3`): `VersionReg=0x82`, tes tulis-baca SPI OK, UID terbaca normal; penyebab nilai berbeda dari 0xB2 belum diketahui |
| RC522: cek SPI berkala, `RFID_OFFLINE`, `RFID_INVALID`, perintah `RFID` | Sebagian diuji di hardware: tes tulis-baca SPI saat boot teramati gagal (11 Des) dan OK (12 Des). `RFID_OFFLINE`, `RFID_INVALID`, dan perintah `R` lulus tes host; belum diuji di hardware | 12 Des 2026 | Jurnal 3.2 no. 8 dan 3.3 no. 3; skenario RFID di `test/host/` |
| HX711 + load cell: sampel, TARE, CAL, saturasi | Diuji di hardware dengan pin lama (DOUT GPIO15, SCK GPIO4) | 26–27 Okt 2026 | Jurnal 3.1 |
| HX711 di DOUT GPIO32, SCK GPIO33 | Diuji di hardware | 12 Des 2026 | Sesi `ens2`, `ens3`, `ens5`, `ens6` (jurnal 3.3) berjalan dengan HX711 di pin ini. 11 Des siang raw tetap 0 dengan `hx711_online: true` (jurnal 3.2 no. 7); penyebabnya belum dicatat |
| Filter median-3, kompensasi drift, auto-zero | Lulus tes host; belum diuji di hardware | 27 Okt 2026 | Jalankan uji "Drift kosong" dan "Drift berbeban" (bagian 2) |
| Deteksi raw HX711 nol atau konstan | Belum diimplementasikan | — | Firmware hanya mendeteksi timeout dan saturasi; raw 0 dengan `hx711_online: true` lolos (jurnal 3.2 no. 1) |
| Kalibrasi | Wizard `C` dipakai di alat; pengulangan dan linearitas belum diuji | 12 Des 2026 | Sesi `ens3` (jurnal 3.3 no. 3): wizard tiga kali dengan massa diketik 208 g menghasilkan −279,193268, −294,865875, dan −294,890381 counts/g (faktor terakhir tersimpan). Sesi `ens2` mencatat −300,955292 counts/g. Barang yang sama terbaca berbeda antar kalibrasi (lihat jurnal), jadi pengulangan kalibrasi perlu diuji. Faktor Oktober −483,69 counts/g tidak dipakai lagi. Linearitas 3–5 titik belum diuji |
| Load cell | Belum diketahui | — | Model dan kapasitas belum dicatat |
| LED GPIO27 + buzzer GPIO13 | Lulus tes host; belum diuji di hardware | 11 Des 2026 | Jenis buzzer (aktif/pasif) belum dikonfirmasi; PWM 2 kHz membunyikan keduanya |
| Tombol GPIO25: klik pendek = TARE, tahan 2 detik = wizard | Lulus tes host; dilaporkan pemilik berjalan di alat | 11 Des 2026 | Skenario `tare_button`, `cal_button`. Belum ada log sebagai bukti |
| Wizard kalibrasi `C`, event `CAL_*`, perintah inisial dan huruf kecil | Jalur berhasil diuji di hardware; jalur batal (`X`) dan timeout lulus tes host, belum diuji di hardware | 12 Des 2026 | Sesi `ens3` dan `ens5` (jurnal 3.3). Skenario `cal_wizard*`, `command_aliases`. Ambang `CAL_RAW_QUIET_COUNTS` (2.500) dan `CAL_LOAD_MIN_COUNTS` (25.000) belum dinilai dengan data nyata |
| TX/RX lewat Wi-Fi + MQTT ke broker tim | Diuji di hardware: TLS ke broker dan ACK QoS 1 (`ens5`); antrean `esp_mqtt_client_enqueue` gagal di `ens6` lalu diganti task `net_tx` (`c3bf582`). Pada 14 Des firmware sesudah `c3bf582` berjalan di alat (jurnal 3.4 no. 2), dan log `[SENSOR]` serta status sampai di broker dan Node-RED (jurnal 3.4 no. 1). Event barang lewat `net_tx`, antrean offline, LWT, dan topik `cmd` belum diuji di alat | 14 Des 2026 | Sesi `ens5` (jurnal 3.3 no. 4): 17 event QoS 1 berlog `[MQTT] Terkirim`. Sesi `ens6` (jurnal 3.3 no. 5): jeda ACK naik dan event hilang. Jurnal 3.4 no. 1–2. Kontrak: [`mqtt.md`](mqtt.md). Port 8883 tertutup dari jaringan kampus, dan DNS jaringan tamu kampus membelokkan `*.sslip.io` (jurnal 3.4 no. 3) |
| Perintah dari jaringan (topik `cmd`/`RX`): wizard `C`/`X`/massa, `NET`, `WIFI LIST/ADD/DEL`; tolak `MQTT`, `CAL`, jaringan aktif; gema tersensor | `NET` dari topik `cmd` diuji di hardware; perintah lain lulus tes host, belum diuji di hardware | 15 Des 2026 | Jurnal 3.5 no. 2. Firmware `7b24667`, skenario `net_cmd`, `net_config`, `command_aliases`, `cal_wizard_guards`. Spec `docs/superpowers/specs/2026-12-14-dashboard-rfid-daring-design.md` bagian 6 |
| Cadangan jaringan Wi-Fi: jaringan gagal dilewati 60 detik | Lulus tes host; belum diuji di hardware | 14 Des 2026 | Firmware `7b24667`, skenario `net_wifi_fallback` |
| Log disk, jurnal Sesi Uji, dan laporan bug (`logs/`) | Log disk dan Sesi Uji dipakai dengan ESP32 fisik; laporan bug belum pernah dipakai dengan alat | 14 Des 2026 | Enam sesi `logs/sesi/2026-12-12_*_ens1`–`ens6` dan log Serial 14 Des (`logs/serial/2026-12-14/`). Folder `logs/bug/` belum ada per 14 Des 2026. Sebelumnya: 56/56 pemeriksaan Playwright mode demo (11 Des) |
| Konsol ringkas dan panel wizard web | Lulus Playwright (mode demo) | 11 Des 2026 | 66/66 pemeriksaan pada `index.html` dan `monitor.html`, 1366 px dan 390 px, tanpa error console. Belum dengan ESP32 fisik |
| Dashboard web `index.html` dan `monitor.html` | Lulus Playwright (mode demo); Web Serial dengan ESP32 dipakai pemilik | 12 Des 2026 | Sesi `ens2` direkam lewat Web Serial dan log disk. Banner minta scan, katalog lokal saja (tanpa `catalog.json`), dan kartu label yang dapat digeser lulus Playwright mode demo; belum dengan ESP32. Ekspor CSV di Excel (T12) belum dicek |
| Dashboard Node-RED | Terpasang di server; menerima log dan status ESP32 fisik lewat MQTT. Event barang lewat MQTT belum terlihat | 14 Des 2026 | `https://nodered.103-155-224-184.sslip.io/dashboard/rfid` (tab `Smart Market · RFID`, `2123aff`, di-deploy 14 Des sore; sebelumnya `/dashboard/sensor`). MQTT In berlangganan `+/event`, `+/log`, `+/status` (tanpa `cmd`). Jurnal 3.4 no. 1 dan 4. Diperbaiki 14 Des: log `[SENSOR]` sebelum TARE dibuang adaptor MQTT (`9fd187d`); troli dikosongkan saat sumber HTTP dan MQTT bergantian; `boot_id` baru tidak mengosongkan troli (`2123aff`). Endpoint HTTP tanpa autentikasi |
| Form Wi-Fi dan akun broker di Pengaturan: hasil simpan, LIHAT, peringatan salin-tempel; log `[MQTT] Ditolak broker` | Lulus unit test, tes host, dan pemeriksaan Chrome headless (mode demo, baris log disuntikkan); belum diuji di hardware | 15 Des 2026 | `net-form.test.mjs`, skenario `net_refused`. Latar belakang: jurnal 3.5 no. 1 |
| Dashboard daring `bridge.mjs --mqtt --server` dengan login (`rfid.`) | Di-deploy ke server tim dan diuji lewat internet tanpa data ESP32 (login, WSS, penolakan, KELUAR). Belum dengan data dan perintah ESP32 | 14 Des 2026 | `https://rfid.103-155-224-184.sslip.io`, pm2 `rfid-dashboard`, `d7fc697`. Jurnal 3.4 no. 6: tanpa sesi 302/401, WSS tanpa sesi 401 dan Origin asing 403, `MQTT HOST`/`CAL 207` ditolak, Chrome headless login gagal/benar dan `wss` online, alamat klien asli terbaca dari `X-Forwarded-For`. ESP32 ditolak broker sejak 15:11 (jurnal 3.4 no. 5), jadi data alat belum lewat |

## 2. Urutan uji di perangkat

| Uji | Tindakan | Hasil yang diharapkan |
| --- | --- | --- |
| Sensor RFID saja | Scan sebelum TARE/kalibrasi | UID tampil; `RFID_SCAN_UNVERIFIED` |
| Nol berat | Kosongkan platform, `TARE` | Setelah faktor ada dan jendela stabil, berat mendekati 0 g |
| Massa diketahui | Taruh beberapa beban yang diketahui | Hasil mendekati massa masing-masing; gunakan selisihnya untuk menilai kalibrasi |
| Barang masuk | Scan, taruh satu barang, lepas tangan | Satu `ITEM_ADDED` dengan UID dan delta positif |
| Barang keluar | Masukkan 3 barang dengan berat berbeda jauh (seperti sesi `ens2`), lalu angkat satu per satu tanpa scan | Tiap barang: satu `ITEM_REMOVED` dengan UID yang benar dan `match: "weight"`, pola 2 bip keluar, tanpa alarm. Catat selisih berat keluar terhadap berat masuk |
| Barang keluar ambigu | Masukkan dua barang dengan berat berselisih ≤ 20 g, angkat salah satunya, lalu tempelkan ke reader | `REMOVAL_SCAN_NEEDED` dan 2 bip sedang; setelah scan, `ITEM_REMOVED` untuk UID yang discan dengan `match: "scan_after"`. Tanpa scan 10 detik: `WEIGHT_CHANGED_UNPAIRED` |
| Scan konfirmasi | Setelah barang keluar otomatis, scan tag barang itu dalam 10 detik | Tik singkat; tidak ada `RFID_SCAN` dan tidak ada `TAG_TIMEOUT` |
| Barang berat | Masukkan barang ≥ 750 g (bila ada), lalu angkat tanpa scan | Catat selisih berat keluar terhadap masuk untuk menilai toleransi max(10 g, 4%) (30 g untuk barang 750 g) |
| Beban tanpa tag lalu diangkat (`c3bf582`) | Taruh barang tanpa scan, lalu angkat | `WEIGHT_CHANGED_UNPAIRED` saat masuk; saat diangkat tidak ada barang bertag lain yang dikeluarkan |
| Masuk lagi setelah konfirmasi (`c3bf582`) | Barang keluar otomatis, scan konfirmasi, lalu taruh lagi dalam 10 detik | `ITEM_ADDED`, bukan `WEIGHT_CHANGED_UNPAIRED` |
| Sapu platform kosong (`c3bf582`) | Biarkan satu barang gagal dicocokkan, lalu kosongkan platform | `ITEM_REMOVED` `match: "empty"` untuk barang tersisa |
| Jeda event ke ACK (`net_tx`) | Masukkan dan keluarkan beberapa barang dengan cepat dari hotspot | `[MQTT] Terkirim seq=N` tidak tertinggal; jeda ACK di bawah 2 detik |
| Scan dulu lalu keluar | Scan tag barang yang masih di troli, lalu angkat | `ITEM_REMOVED` dengan `match: "scan_before"` |
| Berat tanpa tag | Ubah beban tanpa scan | `WEIGHT_CHANGED_UNPAIRED`, UID `null` |
| Tag tanpa barang | Scan lalu jangan ubah beban | `TAG_TIMEOUT` setelah 10 detik |
| Scan kedua | Scan tag lain sebelum perubahan tag pertama selesai | `RFID_BUSY`; UID pertama tetap dipakai |
| Beban diam | Jangan ubah beban setelah event | Event perubahan tidak berulang; telemetry tetap muncul |
| RX simulasi | Ketik `RX PING` dan `RX GET_STATUS` | `[RX-SIMULASI]`, lalu payload `PONG`/`STATUS` |
| Restart | Boot ulang dengan faktor tersimpan | Kalibrasi ada; berat belum valid sebelum TARE |
| Drift kosong | TARE, biarkan platform kosong 5 menit | Berat tetap dekat 0 g; tidak ada `WEIGHT_CHANGED_UNPAIRED` |
| Drift berbeban | Taruh barang, biarkan 5 menit | Satu event saat barang ditaruh; tidak ada event palsu sesudahnya |
| Validasi reader | Ketik `RFID` | Chip dan `VersionReg` tercetak; tes tulis-baca SPI OK; antena ON |
| Reader putus | Lepas kabel MISO RC522 saat berjalan, lalu sambung lagi | Satu `RFID_OFFLINE` dalam ±2 detik; setelah tersambung, reader diinisialisasi ulang otomatis |
| UID acak | Dekatkan HP ber-NFC ke reader | `RFID_INVALID` dengan alasan UID acak; UID tidak menjadi scan aktif |
| Pola indikator | Picu setiap event pada tabel [`panduan-hardware.md`](panduan-hardware.md) bagian 2.4 | Pola LED dan buzzer sesuai tabel; tanpa event, LED mengikuti status |
| Tombol klik pendek | Platform kosong, klik tombol GPIO25 lalu lepas | `TARE_OK` setelah dilepas, lalu tik sistem siap |
| Tombol tahan | Tahan tombol GPIO25 2 detik | 1 bip dan `CAL_STARTED` selagi ditahan; melepas tombol tidak menjalankan TARE |
| Wizard kalibrasi | Platform kosong, `C`; tunggu tik; taruh beban acuan terukur; tunggu 2 tik; ketik massanya | Urutan `CAL_STARTED`, `CAL_ZERO_OK`, `CAL_LOAD_OK`, `CALIBRATION_OK`; berat mendekati massa acuan tanpa TARE ulang; mengangkat beban tidak memicu `WEIGHT_CHANGED_UNPAIRED`. Catat apakah ambang 2.500/25.000 counts cocok dengan noise nyata |
| Wizard batal | `C`, lalu `X`; ulangi dan diamkan 60 detik di langkah 2 | `CAL_ABORTED` dan 3 bip cepat; berat kembali valid dengan faktor lama |
| Perintah inisial | Ketik `s`, `t`, `rx t`, `h` | Sama dengan `STATUS`, `TARE`, `RX TARE`, `HELP` |
| Wi-Fi dan broker | Dari hotspot: isi Wi-Fi dan akun broker di Pengaturan dashboard, lalu `NET` | `[WIFI] Terhubung …`, `[MQTT] Terhubung …`; payload berisi `"transport":"mqtt"` |
| Data sampai broker | `mosquitto_sub` atau Node-RED, lalu scan dan masukkan barang | Event `ITEM_ADDED` di topik `event`; log `[MQTT] Terkirim seq=N` |
| Antrean offline | Matikan hotspot, masukkan/keluarkan barang, nyalakan lagi | Event tersimpan lalu terkirim berurutan; tidak ada duplikat di dashboard/Node-RED |
| LWT dan perintah | Cabut daya ESP32; kirim `S` ke topik `cmd` setelah menyala | Topik `status` menjadi `offline`; `S` menghasilkan payload `STATUS` |
| Dashboard daring: login | Dari ponsel (data seluler), buka `https://rfid.103-155-224-184.sslip.io` | Halaman login; sesudah login dashboard tersambung dan menampilkan data ESP32 |
| Kalibrasi dari ponsel | Platform kosong; di dashboard daring klik C · Kalibrasi, taruh beban acuan, isi massa | Urutan `CAL_STARTED`, `CAL_ZERO_OK`, `CAL_LOAD_OK`, `CALIBRATION_OK`; umpan balik `[CAL]` tampil di konsol |
| Tambah Wi-Fi dari ponsel | ESP32 di hotspot; tambah Wi-Fi lain dari Pengaturan, lalu matikan hotspot | ESP32 pindah ke Wi-Fi baru; `WIFI DEL` hotspot yang sedang dipakai ditolak |
| Wi-Fi salah password | Tambah jaringan yang sinyalnya lebih kuat dengan password salah | `[WIFI] Gagal menyambung`, lalu ESP32 kembali ke jaringan lain dalam ±30 detik |
| Noise HX711 dan Wi-Fi | Bandingkan noise kosong dengan Wi-Fi aktif dan tanpa jaringan tersimpan | Catat selisih noise; tentukan apakah catu/filter perlu diperbaiki |

Jika HX711 tidak memberikan sampel, berat dibuat tidak valid dan pending scan dibatalkan. Setelah koneksi sensor pulih, kosongkan platform dan lakukan TARE ulang. Deteksi timeout ini tidak membuktikan bahwa seluruh kerusakan sensor akan terdeteksi; misalnya, nilai raw yang salah tetapi terus berubah tetap perlu diperiksa lewat uji massa.

## 3. Jurnal uji hardware

### 3.1 26–27 Oktober 2026

Uji dilakukan dengan ESP32 DOIT DEVKIT V1, RC522, HX711, dan satu load cell batang (kapasitas belum dicatat). Beban uji adalah iPhone 13; perintah kalibrasi saat itu memakai massa nominal 174 g. Pada 11 Desember 2026 pemilik menetapkan massa terukur ponsel acuan 207 g. Data diambil dari log Serial Monitor.

| No | Kondisi / tindakan | Pengamatan | Kesimpulan dan tindakan |
| --- | --- | --- | --- |
| 1 | Boot awal | `HX711_SATURATION` tercetak setiap ±65 ms (`seq` 187–190 dalam 200 ms) | Pin VCC HX711 belum disolder. Firmware juga mengulang pesan karena status saturasi direset oleh satu sampel normal. VCC disolder; firmware diberi pemulihan 10 sampel. |
| 2 | Setelah VCC tersambung, platform kosong | `RC522 VersionReg=0xB2`; tidak ada saturasi; `noise_pp` 0–3 g saat diam | Wiring HX711 dan RC522 berfungsi. |
| 3 | 20 detik pertama setelah boot, kosong | Raw turun 315.925 → 302.616 (±13.300 counts) | Drift pemanasan; TARE/CAL perlu menunggu beberapa menit. |
| 4 | Kalibrasi `CAL 174` diulang 4 kali selama drift | Faktor −511,07; −573,23; −497,41; −483,69 counts/g | Faktor tidak konsisten karena titik nol bergeser saat kalibrasi. Faktor tersimpan terakhir −483,69 counts/g. |
| 5 | Setelah `CAL 174`, beban diangkat | Berat kosong terbaca 39 g, lalu naik ke 70 g tanpa perubahan beban | Konfirmasi drift titik nol. |
| 6 | Kosong, tanpa perubahan beban | `WEIGHT_CHANGED_UNPAIRED` dengan `delta_g` 20,0 g | Drift terkumpul sampai ambang 20 g dan menghasilkan event palsu. Ditangani dengan kompensasi drift ([`firmware.md`](firmware.md) bagian 5.1). |
| 7 | Beban 174 g dibiarkan beberapa menit | Berat naik perlahan ke ±180 g | Creep load cell dan/atau drift titik nol. |
| 8 | TARE, kosong ±170 detik | Berat 0 → 14 g, naik-turun tidak monoton; raw 227.589 → ±221.000 | Drift lambat tanpa beban; ESP32 tidak terasa panas. |
| 9 | Sebelum TARE, kosong | Satu log `raw=-441288` di antara nilai ±227.000 (satu sampel ≈ −6,4 juta counts) | Glitch satu sampel. Ditangani dengan median-3. |
| 10 | Wiggle test: kabel load cell/HX711 digoyang | Raw berubah ±3.000 counts (±6 g); `noise_pp` maks. 12 g; kembali ke 0–3 g | Sambungan tidak longgar; perubahan berasal dari tarikan mekanis kabel. Kabel perlu diikat ke rangka. |
| 11 | Tanpa aliran udara, kosong (±25 detik) | Berat 1–4 g; `noise_pp` 0–1 g | Lebih stabil daripada uji 8 pada waktu yang sebanding. Aliran udara kemungkinan penyebab utama drift; perlu uji lebih panjang (3–5 menit) untuk konfirmasi. |

Ringkasan: noise pembacaan diam (1–3 g) jauh di bawah `STABLE_BAND_G` 5 g, sehingga resolusi cukup untuk ambang 20 g. Masalah utama adalah drift lambat dan glitch sesekali. Rekomendasi hardware: beri penutup pada load cell dan HX711 terhadap aliran udara, ikat kabel load cell ke rangka, dan tunggu 3–5 menit setelah dinyalakan sebelum TARE/CAL.

### 3.2 30 November – 11 Desember 2026

Dirangkum dari log bridge 30 November dan pengukuran 10 Desember. Pada 30 November HX711 masih terpasang di pin lama DOUT GPIO15, SCK GPIO4.

| No | Tanggal | Kondisi / tindakan | Pengamatan | Kesimpulan dan tindakan |
| --- | --- | --- | --- | --- |
| 1 | 30 Nov | Dashboard dibuka sebagai klien baca saja ke bridge (COM7) | Semua log `[SENSOR]` berisi `raw=0` dengan `hx711_online: true` | DOUT tertahan LOW, misalnya catu HX711 terlepas atau DT terhubung ke GND. Firmware tidak menganggap raw 0 sebagai gangguan |
| 2 | 10 Des | HX711 dipindah dan disolder ke DOUT GPIO32, SCK GPIO33 | Raw konstan per boot dan beban tidak berpengaruh, ciri HX711 tanpa catu | Diukur: pin header GND modul tidak tersambung ke pad PCB (pin 5 IC terbaca 1 V terhadap GND ESP32). GND disolder ulang |
| 3 | 10 Des | Setelah GND disolder ulang | Chip kembali mengonversi sekitar 10 SPS, tetapi raw tertahan di 8.388.607 | Masalah di sisi analog (A+/A−/E+/E−, kabel 1 m) |
| 4 | 10 Des | Sketsa uji Arduino IDE (library bogde) dengan `begin(DT, SCK, true)` | Berat membeku di nilai kalibrasi 207 g | Argumen ketiga `begin()` adalah gain; gunakan `begin(DT, SCK)` |
| 5 | 11 Des | — | Pemilik melaporkan HX711 berfungsi | Log belum diperiksa |

| 6 | 11 Des | ESP32 setelah upload | Reset `rst:0x3 (SW_RESET)` sekitar 8 kali per detik, tanpa satu baris pun dari firmware | Bootloader dan tabel partisi di flash sama dengan build, tetapi app rusak: flash 0x28000–0x51000 kosong (FF), sisanya cocok. Pola upload kedua yang terpotong. Upload ulang dengan `pio run -t upload`, hash terverifikasi, reset loop hilang |
| 7 | 11 Des | Boot normal, platform kosong | Semua `[SENSOR] raw=0` dengan `hx711_online: true`. Sebelum reset sempat muncul rata-rata acak (−853.764 sampai 22.169) di antara nilai 0 | Pola sama dengan no. 1: DOUT tertahan LOW (HX711 tanpa catu/GND, atau DT terhubung ke GND). `TARE` dapat diterima dengan offset 0, sedangkan `CAL` ditolak karena raw tidak berubah |
| 8 | 11 Des | Boot normal | `VersionReg=0xEE` (sebelumnya 0xB2) dan tes tulis-baca SPI gagal | RC522 ikut tidak berkomunikasi. Karena kedua sensor gagal bersamaan, periksa jalur 3V3 dan GND bersama lebih dulu |

| 9 | 11 Des sore | Setelah perbaikan oleh pemilik (rincian belum dicatat) | Pemilik melaporkan HX711 dan RC522 normal, wizard kalibrasi `C` berjalan di alat | Dilaporkan pemilik; log belum diperiksa. Sesi berikutnya direkam lewat log disk (`logs/`) sebagai bukti |

Urutan baris 4 terhadap baris 2–3 belum diketahui.

### 3.3 12 Desember 2026

Data dari log disk dashboard (Web Serial). Folder sesi tidak masuk git; angka penting disalin di sini.

| No | Sesi / log | Kondisi / tindakan | Pengamatan | Kesimpulan dan tindakan |
| --- | --- | --- | --- | --- |
| 1 | `logs/sesi/2026-12-12_171716_ens2` (log koneksi `logs/serial/2026-12-12/171129_serial.log`) | Sesi bebas 273 detik. Tiga barang dimasukkan dengan scan lebih dulu | `ITEM_ADDED` `64F140CE` +85,4 g, `D4B83ECE` +135,0 g, `14C03ECE` +373,0 g; total 594,0 g. Faktor tercatat −300,955292 counts/g | Alur masuk berfungsi di alat dengan HX711 di GPIO32/33 |
| 2 | Sesi yang sama | Ketiga barang diangkat satu per satu tanpa scan | Tiga `WEIGHT_CHANGED_UNPAIRED`: −377,8 g, −136,7 g, −84,6 g (selisih terhadap berat masuk 4,8 g, 1,7 g, dan 0,8 g). Keranjang web harus dihapus manual | Sesuai aturan firmware saat itu. Penyebab: reader berada di luar troli sehingga berat turun sebelum tag dapat discan. Ditangani dengan aturan berat cocok (spec 12 Desember); firmware baru belum diuji di alat |
| 3 | `logs/sesi/2026-12-12_190623_ens3` (log koneksi `logs/serial/2026-12-12/190121_serial.log`) | Pemilik melaporkan sudah meng-upload firmware baru, lalu memasukkan tiga barang dengan scan dan mengangkatnya tanpa scan. Sebelumnya wizard `C` dijalankan tiga kali (massa 208 g) | Tidak ada field `match` di payload dan baris bantuan baru tidak tercetak saat boot, jadi **firmware lama masih berjalan**. Barang keluar menjadi `WEIGHT_CHANGED_UNPAIRED`: −90,1 g, −143,7 g, −385,3 g, terhadap berat masuk 88,2 g, 142,9 g, 386,7 g (selisih 1,9 g, 0,8 g, 1,4 g). Berat `14C03ECE` terbaca 422,7 g (faktor −279,19), 394,3 g dan 386,7 g (faktor −294,9), sedangkan di `ens2` 373,0 g (faktor −300,96). `VersionReg=0x82` | Upload firmware baru belum berhasil; ulangi dengan dashboard dan Serial Monitor ditutup, lalu pastikan payload memuat `"match"`. Selisih keluar–masuk di bawah 2 g mendukung toleransi 10 g, tetapi diukur dengan firmware lama. Berat barang yang sama berubah antar kalibrasi: uji pengulangan kalibrasi |
| 4 | `logs/sesi/2026-12-12_201403_ens5` (log koneksi `logs/serial/2026-12-12/200951_serial.log`) | Firmware baru (payload `boot_id`, `match`, `transport:"mqtt"`). Wi-Fi hotspot dan akun broker diisi dari Pengaturan dashboard; wizard `C` (208 g); tiga barang masuk dengan scan lalu keluar tanpa scan | `[WIFI] Terhubung` (RSSI −33 dBm) lalu `[MQTT] Terhubung` dalam ±4 detik, TLS terverifikasi. 17 event QoS 1 mendapat ACK (`[MQTT] Terkirim seq=24` … `seq=60`). Perintah `WIFI ADD`/`MQTT USER` tercatat tersensor di log. Keluar: `64F140CE` −86,1 g (masuk 85,7 g), `14C03ECE` −380,6 g (380,6 g), `D4B83ECE` −135,8 g (136,2 g), semuanya `ITEM_REMOVED` `match: "weight"`. Faktor −300,874023 counts/g | Aturan berat cocok dan MQTT berfungsi di alat untuk kasus satu kandidat. Belum diuji: dua barang mirip (`WAIT_TAG`), scan konfirmasi, antrean offline, LWT, `cmd`, penerimaan di Node-RED/aplikasi, noise HX711 saat Wi-Fi aktif. Log core `nvs_get_str ... NOT_FOUND` saat NVS kosong sudah dihilangkan (cek `isKey()`) |
| 5 | `logs/sesi/2026-12-12_203107_ens6` (log koneksi `logs/serial/2026-12-12/202634_serial.log`) | Uji cepat: masuk dan keluar berulang dengan cepat, termasuk dua barang ±85 g, scan berulang, dan barang masuk tanpa scan | 17 `ITEM_ADDED`, 16 `ITEM_REMOVED`, 5 `REMOVAL_SCAN_NEEDED` (semua diselesaikan scan susulan dengan UID benar), 5 `UNPAIRED`, 5 `RFID_SCAN_UNVERIFIED`, 3 `RFID_BUSY`. Masalah: (a) `14C03ECE` tercatat +397,1 g saat belum diam (biasanya 361–370 g), keluar −384,1 g, selisih 13 g > 10 g → `UNPAIRED` dan tertinggal di keranjang web; (b) barang masuk tanpa scan (`RFID_BUSY`) lalu diangkat → firmware mengeluarkan `14B13ECE` yang beratnya mirip (salah keluar); (c) masuk lagi dalam 10 detik setelah keluar otomatis → scan dianggap konfirmasi, peletakan `UNPAIRED`; (d) MQTT: jeda event→ACK naik dari 14 s ke 30 s dan ACK berhenti setelah seq 105 (antrean `esp_mqtt_client_enqueue` ±1 pesan/detik, kedaluwarsa 30 s) | Diperbaiki di `c3bf582`/`8919c19`: toleransi max(10 g, 4%), beban tanpa tag dicatat, masuk lagi setelah konfirmasi = `ITEM_ADDED`, sapu platform kosong (`match: "empty"`), publish lewat task `net_tx`. Perbaikan lulus tes host (47) dan unit test (235); **belum diuji di alat** |

### 3.4 14 Desember 2026

Data dari log Serial dashboard (`logs/serial/2026-12-14/`), langganan broker dari laptop, log Node-RED di server, dan tangkapan layar dashboard. Tidak ada sesi Sesi Uji dengan skenario barang pada hari ini.

| No | Sumber | Kondisi / tindakan | Pengamatan | Kesimpulan dan tindakan |
| --- | --- | --- | --- | --- |
| 1 | `logs/serial/2026-12-14/144253_serial.log` (14:42–14:59 WIB); langganan broker dan Node-RED pukul ±14:50 | ESP32 boot `06E9190F` (versi firmware di log ini belum dipastikan), hotspot ponsel; flow Node-RED baru di-deploy | `[WIFI] Terhubung` ke hotspot, `[MQTT] Terhubung` pukul 14:43. Broker menerima `[SENSOR]` ±1 per detik dan status retained `online`. Node-RED: `Connected to broker`; dashboard menampilkan `TROLLEY_SENSOR_01`, sumber `mqtt`, `TARE BELUM`. Sebelum TARE raw bergeser dari ±52.000 ke 58.409 dalam kurang dari satu menit | MQTT sampai Node-RED untuk log dan status. Adaptor MQTT membuang `[SENSOR]` sebelum TARE; diperbaiki dan di-deploy ulang (`9fd187d`). Penyebab pergeseran raw belum diselidiki |
| 2 | `logs/serial/2026-12-14/150558_serial.log` (15:05–15:11) dan `151231_serial.log` (15:12–15:55) | ESP32 menyala tanpa skenario uji | Satu `TARE_OK`; empat `WEIGHT_CHANGED_UNPAIRED`; `[KERANJANG] Platform kosong; daftar barang dikosongkan (0 barang dikeluarkan)`; `[WIFI] Putus` dari hotspot pukul 15:21 | Bukan data uji. String `barang dikeluarkan` hanya ada sejak `c3bf582`, jadi firmware sesudah `c3bf582` berjalan di alat pada log ini |
| 3 | Laptop di jaringan tamu kampus, ±15:30–16:10 | Probe port dan DNS dari laptop | Port 22 ke server ditolak. DNS membelokkan `103-155-224-184.sslip.io` ke `10.254.11.34`, sehingga `bridge --mqtt` gagal (`ETIMEDOUT 10.254.11.34:8883`) dan sertifikat HTTPS ditolak Windows. Koneksi langsung ke IP `103.155.224.184` (443, 8883) berjalan dengan sertifikat Let's Encrypt asli | Uji MQTT, bridge, dan deploy server dari hotspot. Dari kampus, paksa nama ke IP asli (misalnya `--host-resolver-rules` Chrome) hanya untuk pemeriksaan |
| 4 | Node-RED dan broker, ±16:08 | Deploy flow `2123aff` (`/dashboard/rfid`) | Halaman `RFID + Load Cell` terbuka; data terakhir hanya status retained `online` (boot `69030B3D`); tidak ada `[SENSOR]` di broker selama 12 detik | ESP32 tidak mem-publish karena ditolak broker (penyebab di no. 5); event barang lewat MQTT belum teramati |
| 5 | Log Mosquitto di server; `logs/serial/2026-12-14/150558_serial.log` | Pemeriksaan pukul ±20:30 | Log Serial 15:10:22: lewat form Pengaturan dashboard, akun broker ESP32 diganti ke akun yang **bukan** akun broker. Log broker: sampai 15:10:45 ESP32 tersambung dengan akun broker yang benar; 15:10:56 putus normal; sejak 15:11:00 setiap percobaan ±19 detik ditolak `not authorised`. Status retained tetap `online` (boot `69030B3D`) karena putus normal tidak memicu LWT | Isi ulang akun broker yang benar lewat kabel USB (`MQTT USER` hanya dari Serial lokal). Ditambahkan petunjuk di form broker dashboard. Dari jauh, status `online` saja tidak membuktikan ESP32 tersambung; cek log `[SENSOR]` atau log broker |
| 6 | `https://rfid.103-155-224-184.sslip.io` dari laptop di hotspot, ±20:20–20:35 | Deploy `bridge.mjs --mqtt --server` (pm2 `rfid-dashboard`, Caddy lewat `subdomain add rfid 8787`); akun dashboard dibuat dengan `akun.mjs` | Tanpa sesi: `/` 302 ke `/login`, `/api/sesi` 401. Login benar: cookie `rfid_sesi` (`HttpOnly`, `Secure`, `SameSite=Strict`, 30 hari), `/api/sesi` mengembalikan mode server. WSS lewat Caddy: tanpa sesi 401, Origin asing 403, sesi sah terbuka; `MQTT HOST` dan `CAL 207` ditolak bridge. Log bridge mencatat alamat publik klien, bukan `127.0.0.1`. Chrome headless: login gagal menampilkan pesan, login benar membuka dashboard dengan `wss` online, `monitor.html` terbuka, KELUAR kembali ke `/login`, tanpa error console | Dashboard daring berjalan. Data dan perintah ESP32 belum dapat diuji karena no. 5 |

### 3.5 15 Desember 2026

| No | Sumber | Kondisi / tindakan | Pengamatan | Kesimpulan dan tindakan |
| --- | --- | --- | --- | --- |
| 1 | `logs/serial/2026-12-15/092321_serial.log` (mulai 09:23 WIB); log broker | Akun broker ESP32 diisi ulang tiga kali lewat Pengaturan (09:24, 09:27, 09:28) dengan user yang benar; ESP32 tersambung ke hotspot pukul 09:28:42 | Broker tetap menolak (`not authorised`; di Serial hanya `MQTT_CLIENT: MQTT connect failed`). Akun yang sama diterima broker saat diuji dari laptop. Beberapa percobaan 09:29–09:33 gagal di tingkat koneksi (`Error transport connect`) | Password yang tersimpan di ESP32 berbeda dari yang benar; penyebab salah isinya belum diketahui karena password disensor di log. Form tidak menampilkan hasil penolakan dan langsung mengosongkan password; diperbaiki hari yang sama. Sambungan ESP32 belum pulih saat catatan ini dibuat |
| 2 | `logs/serial/2026-12-15/094458_serial.log`; langganan broker dari laptop, ±09:49 | Akun broker diisi ulang lewat form baru (`a16e1ff`) pukul 09:46:21; perintah `NET` dikirim ke topik `cmd` | `[MQTT] Terhubung` pukul 09:46:28. Broker menerima status `online` (boot `E39A1219`) dan `[SENSOR]` ±1 per detik (`berat=belum valid`, belum TARE). Jawaban `NET`: Wi-Fi dan MQTT terhubung | Sambungan yang putus sejak 14 Des 15:11 pulih. Firmware di alat sudah menerima `NET` dari jaringan (sesudah `7b24667`). TARE, kalibrasi, dan tambah Wi-Fi dari ponsel belum diuji |
