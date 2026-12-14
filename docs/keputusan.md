# Daftar keputusan

Keputusan perancangan node sensor beserta tanggal, alasan, alternatif yang ditolak, dan buktinya. Dibuat 14 Desember 2026 dari spec, CHANGELOG, dan riwayat git, sebagai bahan rasional perancangan laporan Tugas Akhir.

Aturan berkas ini:

- Entri hanya ditambah. Keputusan yang berubah tidak ditulis ulang; entri lama diberi status "digantikan K-xx" dan keputusan baru mendapat ID baru.
- Tanggal adalah tanggal keputusan, bukan tanggal implementasi. Bila tidak tercatat, ditulis "belum diketahui".
- Berkas ini tidak memuat status uji. Status dan tingkat verifikasi hanya ada di [`status-dan-uji.md`](status-dan-uji.md); riwayat perubahan ada di [`CHANGELOG.md`](CHANGELOG.md).

| ID | Tanggal | Keputusan | Status |
| --- | --- | --- | --- |
| K-00 | didokumentasikan 11 Des 2026 | Jalur final ke koordinator: UART dua arah ke ESP32-S3 | Digantikan K-12 |
| K-01 | belum diketahui | RFID: RC522 13,56 MHz saja; UHF sebagai pembanding dan pekerjaan lanjutan | Berlaku |
| K-02 | belum diketahui | Satu load cell batang 4 kabel + HX711 | Berlaku |
| K-03 | belum diketahui | Satu scan dipasangkan dengan satu perubahan berat stabil ≥ 20 g dalam 10 detik | Berlaku; arah keluar diubah K-10 |
| K-04 | 26–27 Okt 2026 | Filter median-3, pelacakan drift, dan auto-zero | Berlaku |
| K-05 | 10 Des 2026 | HX711 dipindah ke DOUT GPIO32 / SCK GPIO33 | Berlaku |
| K-06 | 11 Des 2026 | LED GPIO27, buzzer GPIO13, tombol TARE/kalibrasi GPIO25 | Berlaku |
| K-07 | 11 Des 2026 | Massa acuan ponsel tim 207 g (terukur), bukan nominal 174 g | Berlaku; lihat catatan |
| K-08 | 11 Des 2026 | Wizard kalibrasi `C` dengan klik pendek/tahan tombol | Berlaku |
| K-09 | 11 Des 2026 | Log Serial ke disk dan jurnal Sesi Uji sebagai bukti uji | Berlaku |
| K-10 | 12 Des 2026 | Barang keluar cukup diangkat; dicocokkan dengan berat masuk; scan susulan bila ambigu | Berlaku |
| K-11 | 12 Des 2026 | Katalog contoh `web/catalog.json` dihapus; master produk di luar lingkup node | Berlaku |
| K-12 | 12 Des 2026 | ESP32 sensor tersambung Wi-Fi sendiri dan mem-publish ke broker MQTT tim | Berlaku |
| K-13 | 12 Des 2026 | Toleransi berat cocok max(10 g, 4%), beban tanpa tag, sapu platform kosong, publish lewat task `net_tx` | Berlaku |
| K-14 | 14 Des 2026 | Node-RED tim di `nodered.103-155-224-184.sslip.io`; broker tetap di domain utama | Berlaku |
| K-15 | 14 Des 2026 | Dashboard daring `rfid.103-155-224-184.sslip.io` dengan login; kalibrasi dan Wi-Fi dari ponsel | Berlaku |
| K-16 | 14 Des 2026 | `RX` di Serial mengikuti aturan topik `cmd` | Berlaku |
| K-17 | 14 Des 2026 | Jaringan Wi-Fi aktif tidak dapat diubah dari jarak jauh; jaringan gagal dilewati 60 detik | Berlaku |

## K-00 · Jalur final UART ke ESP32-S3

- **Tanggal:** dicatat di repo 11 Des 2026 (`053e6b0`); keputusan awalnya belum diketahui.
- **Keputusan:** node sensor mengirim event ke ESP32-S3 koordinator lewat UART dua arah; MQTT tidak dipakai. TX/RX di firmware berupa placeholder Serial (`simulated: true`, `delivered: false`).
- **Status:** digantikan K-12 pada 12 Des 2026.

## K-01 · RC522 13,56 MHz

- **Keputusan:** identifikasi barang memakai modul kompatibel RC522 (13,56 MHz). UHF/EPC Gen2 hanya pembanding dan pekerjaan lanjutan.
- **Catatan:** `VersionReg` modul terbaca 0xB2, lalu 0x82 pada 12 Des 2026; identitas chip belum diketahui, sehingga jarak baca harus diukur sendiri.
- **Bukti:** [`panduan-hardware.md`](panduan-hardware.md) bagian 1.

## K-02 · Satu load cell batang + HX711

- **Keputusan:** satu load cell batang 4 kabel (full bridge) dengan HX711, channel A gain 128. Model dan kapasitas load cell fisik belum diketahui.
- **Bukti:** [`panduan-hardware.md`](panduan-hardware.md) bagian 1.

## K-03 · Aturan pemasangan satu scan, satu perubahan berat

- **Keputusan:** satu scan UID dipasangkan dengan satu perubahan berat stabil minimal 20 g dalam 10 detik. Dua barang dalam satu jendela dianggap ambigu.
- **Dampak:** setiap kasus gagal punya event sendiri (`TAG_TIMEOUT`, `RFID_BUSY`, `WEIGHT_CHANGED_UNPAIRED`, …).
- **Bukti:** [`firmware.md`](firmware.md) bagian 3.2.

## K-04 · Filter berat

- **Tanggal:** 26–27 Okt 2026, setelah uji hardware pertama; kode di-commit 30 Nov 2026 (`d5b1b5c`).
- **Keputusan:** median-3 pembuang glitch, rata-rata 10 sampel, pelacakan drift, dan auto-zero ±10 g dengan laju 1 g/detik.
- **Catatan:** parameter pelacakan nol lebih longgar dari OIML R 76-1; ditulis sebagai pilihan desain troli bergerak, bukan kepatuhan.
- **Bukti:** jurnal 3.1 di [`status-dan-uji.md`](status-dan-uji.md); `d5b1b5c`.

## K-05 · Pin HX711 GPIO32/33

- **Tanggal:** 10 Des 2026.
- **Konteks:** pada 30 Nov 2026 HX711 di pin lama (DOUT GPIO15) hanya membaca `raw=0`.
- **Keputusan:** HX711 dipindah dan disolder ke DOUT GPIO32, SCK GPIO33 (bukan pin strapping).
- **Bukti:** `c3abdb1`; jurnal 10 Des 2026.

## K-06 · LED, buzzer, dan tombol

- **Tanggal:** 11 Des 2026.
- **Keputusan:** LED GPIO27 lewat resistor 330 Ω, buzzer GPIO13 lewat driver transistor (PWM 2 kHz), tombol GPIO25 ke GND dengan pull-up internal. GPIO25 sebelumnya dipakai LED.
- **Bukti:** `c3abdb1`.

## K-07 · Massa acuan 207 g

- **Tanggal:** 11 Des 2026 (keputusan pemilik).
- **Keputusan:** ponsel acuan tim dipakai dengan massa terukur 207 g; nominal 174 g dari spesifikasi pabrikan tidak dipakai.
- **Catatan terbuka:** semua wizard kalibrasi 12 Des 2026 memakai 208 g; alasannya belum diketahui.
- **Bukti:** [`panduan-hardware.md`](panduan-hardware.md) bagian 4.

## K-08 · Wizard kalibrasi `C`

- **Tanggal:** 11 Des 2026.
- **Keputusan:** kalibrasi tiga langkah (kosong, beban acuan, ketik massa) dengan langkah otomatis saat raw diam, dapat dimulai dari `C` atau menahan tombol 2 detik. `CAL <gram>` tetap ada sebagai cara lama.
- **Bukti:** spec `docs/superpowers/specs/2026-12-11-kalibrasi-wizard-design.md`; `7a38a71`.

## K-09 · Log disk sebagai bukti uji

- **Tanggal:** 11 Des 2026.
- **Keputusan:** dashboard yang dibuka lewat `serve.mjs` atau `bridge.mjs` menulis log Serial mentah, jurnal Sesi Uji, dan laporan bug ke `logs/` (diabaikan git).
- **Bukti:** spec `docs/superpowers/specs/2026-12-11-log-disk-dan-laporan-bug-design.md`; `4611ffb`.

## K-10 · Barang keluar dengan berat cocok

- **Tanggal:** 12 Des 2026.
- **Konteks:** sesi uji `ens2` menunjukkan barang yang diangkat tanpa scan selalu `WEIGHT_CHANGED_UNPAIRED`, karena reader berada di luar troli sehingga berat turun sebelum tag dapat discan.
- **Keputusan:** keluar tanpa scan adalah alur normal. Firmware menyimpan daftar barang di RAM dan mencocokkan penurunan berat; bila cocok dengan beberapa barang, kirim `REMOVAL_SCAN_NEEDED` dan tunggu scan (`WAIT_TAG`, 10 detik). Klaim "simetris masuk/keluar" dicabut.
- **Alternatif ditolak:** wajib scan sebelum mengangkat (tidak sesuai posisi reader).
- **Bukti:** spec `docs/superpowers/specs/2026-12-12-keluar-otomatis-berat-cocok-design.md` (`6171a64`).

## K-11 · Katalog contoh dihapus

- **Tanggal:** 12 Des 2026.
- **Keputusan:** master produk (nama, harga, berat) dikelola anggota tim lain; dashboard uji memakai katalog lokal di browser.
- **Bukti:** `73e76bd`.

## K-12 · Wi-Fi + MQTT langsung ke broker tim

- **Tanggal:** 12 Des 2026 (keputusan tim).
- **Keputusan:** ESP32 sensor tersambung Wi-Fi sendiri dan mem-publish ke `mqtts://103-155-224-184.sslip.io:8883` (TLS, verifikasi bundel CA). Topik `smartmarket/trolley/<device_id>/event|log|status|cmd`. Wi-Fi dan akun broker diisi dari dashboard ke NVS; kredensial tidak pernah masuk repo.
- **Alternatif ditolak:** UART ke ESP32-S3 yang meneruskan ke MQTT (K-00).
- **Bukti:** spec `docs/superpowers/specs/2026-12-12-mqtt-wifi-design.md` (`e3b03bf`); `4e18682`; kontrak [`mqtt.md`](mqtt.md).

## K-13 · Perbaikan dari uji cepat `ens6`

- **Tanggal:** 12 Des 2026.
- **Konteks:** sesi `ens6` menunjukkan selisih masuk/keluar sampai 13 g, barang tanpa scan mengeluarkan barang lain, barang tertinggal di keranjang web, dan antrean `esp_mqtt_client_enqueue` yang lambat serta membuang pesan.
- **Keputusan:** toleransi max(10 g, 4% berat masuk) (keputusan pemilik); kenaikan tanpa scan dicatat sebagai beban tanpa tag; masuk lagi setelah konfirmasi = `ITEM_ADDED`; platform kosong menyapu barang tersisa (`match: "empty"`); publish lewat task `net_tx`.
- **Bukti:** `c3bf582`, `8919c19`.

## K-14 · Alamat Node-RED dan broker

- **Tanggal:** 14 Des 2026 (ditegaskan pemilik).
- **Keputusan:** Node-RED tim tetap di `https://nodered.103-155-224-184.sslip.io/` (catatan 12 Des 2026 bahwa Node-RED pindah ke domain utama tidak berlaku). Domain utama dipakai aplikasi belanja tim. Broker tetap di domain utama karena sertifikat port 8883 hanya berlaku untuk nama itu.
- **Bukti:** `9fd187d`.

## K-15 · Dashboard daring dengan login

- **Tanggal:** 14 Des 2026 (keputusan pemilik dari sesi brainstorming).
- **Konteks:** dashboard dari `bridge.mjs` hanya dapat dibuka dari laptop (atau jaringan lokal dengan `--lan`), padahal ESP32 sudah ber-Wi-Fi.
- **Keputusan:** `bridge.mjs --mqtt --server` berjalan di server tim di belakang Caddy pada `rfid.103-155-224-184.sslip.io`, dengan halaman login bergaya Monolith (satu akun, cookie bertanda tangan 30 hari). Dari ponsel dapat dilakukan TARE, status, wizard kalibrasi, dan `NET`/`WIFI LIST/ADD/DEL`. `MQTT HOST/USER` tetap hanya Serial. Nama di Node-RED menjadi `Smart Market · RFID` (`/dashboard/rfid`).
- **Alternatif ditolak:** relay Node-RED + GitHub Pages; MQTT over WebSocket di browser; basic auth Caddy; PIN hanya untuk perintah; ponsel hanya melihat. Alasannya di tabel bagian 2 spec.
- **Bukti:** spec `docs/superpowers/specs/2026-12-14-dashboard-rfid-daring-design.md` (`9812ab5`, `acc35e1`); `7b24667`, `d7fc697`, `2123aff`.

## K-16 · `RX` mengikuti aturan topik `cmd`

- **Tanggal:** 14 Des 2026.
- **Konteks:** `RX <perintah>` di Serial dan topik `cmd` memanggil jalur kode yang sama (`handleCommand(command, true)`); spec K-15 tidak menyebut `RX`.
- **Keputusan:** `RX` tetap menjadi simulasi topik `cmd` tanpa broker, sehingga ikut menerima wizard dan `WIFI`/`NET`. Tes host yang dulu memastikan `RX C` ditolak diubah.
- **Bukti:** `7b24667`.

## K-17 · Pengaman Wi-Fi dari jarak jauh

- **Tanggal:** 14 Des 2026.
- **Konteks:** saat menyusun spec K-15 ditemukan bahwa firmware selalu mencoba jaringan tersimpan dengan sinyal terkuat dan mengulanginya walau password salah. Jaringan baru dari ponsel yang lebih kuat tetapi salah password akan membuat ESP32 tidak pernah kembali ke jaringan lain.
- **Keputusan:** `WIFI ADD`/`WIFI DEL` untuk SSID yang sedang tersambung ditolak dari jaringan; jaringan yang gagal menyambung dilewati 60 detik agar jaringan tersimpan lain dicoba.
- **Bukti:** spec K-15 bagian 6 (`acc35e1`); `7b24667`.
