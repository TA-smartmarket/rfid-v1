# SMART MARKET: node sensor RFID + load cell (ESP32)

Repo ini berisi firmware dan alat uji untuk satu ESP32 DOIT DEVKIT V1. ESP32 membaca UID tag 13,56 MHz lewat modul kompatibel RC522 dan membaca berat lewat HX711 dengan satu load cell batang. Aturan intinya: satu scan UID dipasangkan dengan satu perubahan berat stabil minimal 20 g dalam 10 detik, dan urutannya mengikuti arah barang karena reader ada di luar troli. Barang masuk discan lalu diletakkan (`ITEM_ADDED`). Barang keluar cukup diangkat: penurunan berat dicocokkan dengan daftar barang di RAM firmware (toleransi max(10 g, 4%), `ITEM_REMOVED` dengan `match: "weight"`; barang tersisa disapu saat platform kosong dengan `match: "empty"`); bila cocok dengan beberapa barang, firmware mengirim `REMOVAL_SCAN_NEEDED` dan menunggu scan barang yang diangkat (`WAIT_TAG`, 10 detik). Setiap kasus gagal punya event sendiri, misalnya `TAG_TIMEOUT`, `RFID_BUSY`, dan `WEIGHT_CHANGED_UNPAIRED`. Rinciannya di `docs/firmware.md` bagian 3.2.

- **Transport: Wi-Fi + MQTT** (keputusan tim 12 Des 2026, menggantikan UART ke ESP32-S3). `sendToServer()` mencetak JSON ke Serial lalu mem-publish ke broker tim `mqtts://103-155-224-184.sslip.io:8883` lewat `src/net.cpp` (esp-mqtt). Topik `smartmarket/trolley/<device_id>/event|log|status|cmd`; kontrak untuk tim di `docs/mqtt.md`. Payload: `boot_id`, `simulated: false`, `transport: "mqtt"`, tanpa `delivered`. Publish lewat task `net_tx` (bukan `esp_mqtt_client_enqueue`). Topik `cmd` dan `RX` sejak 14 Des 2026 menerima `T`, `S`, `PING`, wizard `C`/`X`/massa, `NET`, `WIFI LIST/ADD/DEL` (bukan untuk jaringan aktif); `MQTT HOST/USER`, `CAL <gram>`, `H`, `R` hanya Serial lokal (`docs/firmware.md` bagian 6.1). Status uji hanya di `docs/status-dan-uji.md`; keputusan bertanggal di `docs/keputusan.md`.
- **Kredensial Wi-Fi dan broker tidak pernah masuk repo.** Diisi dari Pengaturan dashboard (perintah `WIFI`/`MQTT`, argumen hex) dan disimpan di NVS `trolley_net`; bridge memakai `MQTT_USER`/`MQTT_PASS` atau `web/tools/bridge/mqtt.local.json` (diabaikan git).
- **Jalur uji:** Serial USB → dashboard (Web Serial) atau `bridge.mjs` → dashboard dan Node-RED. `bridge.mjs --mqtt` membaca broker untuk dashboard tanpa kabel. Node-RED tim: `https://nodered.103-155-224-184.sslip.io/dashboard/rfid` (MQTT In). Broker tetap di domain utama (sertifikat 8883).
- **Dashboard daring (14 Des 2026):** `bridge.mjs --mqtt --server` di server tim di belakang Caddy (`https://rfid.103-155-224-184.sslip.io`, di-deploy 14 Des 2026 malam sebagai proses pm2 `rfid-dashboard`; pembaruan: `git pull` di server lalu `pm2 restart rfid-dashboard`) dengan halaman login (`web/tools/bridge/auth.mjs`, akun dari `akun.mjs` ke `auth.local.json`, diabaikan git). Spec `docs/superpowers/specs/2026-12-14-dashboard-rfid-daring-design.md`.
- **Lingkup node ini:** membaca tag dan berat, TARE dan kalibrasi, pemasangan UID dengan perubahan berat, serta event kegagalan. UI belanja, positioning, navigasi, pembayaran, dan master produk dikerjakan anggota tim lain.

## Repo dan privasi

- Repo ini (`rfid-v1/`) adalah satu-satunya salinan kerja. Edit, build, dan tes hanya dilakukan di sini.
- Repo GitHub ini publik. Jangan pernah memasukkan NIM, nama pembimbing atau anggota tim, akun admin Node-RED, atau urusan formulir tugas akhir.
- Konteks pribadi disimpan di `CLAUDE.local.md`, yang diabaikan git.

## Perintah

```bash
pio run                          # build firmware (env esp32doit-devkit-v1)
pio run --target upload          # upload; tutup dulu semua Serial Monitor dan dashboard
pio device monitor               # Serial Monitor 115200 baud
python test/host/run.py          # tes host firmware (Python dan g++ harus ada di PATH)
cd web && npm test               # unit test web (node --test)
cd web && node tools/serve.mjs   # dashboard di http://localhost:8080 (Chrome/Edge)
```

Bridge (jalankan `npm install` sekali di `web/tools/bridge`):

```bash
cd web/tools/bridge
node bridge.mjs --list                    # daftar port
node bridge.mjs --port COMx               # http://localhost:8787/?ws=auto
node bridge.mjs --demo                    # simulator, tanpa hardware
node bridge.mjs --port COMx --lan         # dapat dibuka dari perangkat lain; perintah mati kecuali --allow-commands
MQTT_USER=... MQTT_PASS=... node bridge.mjs --mqtt   # dashboard dari broker MQTT, tanpa kabel
node akun.mjs <user>                      # akun login dashboard daring (auth.local.json)
node bridge.mjs --mqtt --server           # dashboard daring dengan login, hanya 127.0.0.1 (di belakang Caddy)
node bridge.mjs --port COMx --nodered https://nodered.103-155-224-184.sslip.io
```

Perintah firmware di Serial Monitor (huruf besar/kecil sama): `H` bantuan, `S` status, `T` TARE, `C` wizard kalibrasi, `X` batal wizard, `R` cek RC522, angka massa (gram) di langkah 3 wizard, serta `RX <perintah>` yang meniru topik `cmd` (misalnya `RX PING`, `RX S`, `RX C`). Jaringan: `NET` (status), sedangkan `WIFI ...`/`MQTT ...` dikirim form Pengaturan dashboard dengan argumen hex. Nama panjang (`HELP`, `STATUS`, `TARE`, `RFID`, `CAL <gram>`) tetap diterima. Tombol GPIO25: klik pendek = TARE, tahan 2 detik = wizard. Rinciannya ada di `docs/panduan-hardware.md` bagian 4–5.

## Pin

Sumber kebenaran pin adalah konstanta di `src/main.cpp` baris 13–27. Ringkasannya:

| Perangkat | Pin ESP32 |
| --- | --- |
| RC522 (SPI) | SS 23, SCK 22, MOSI 21, MISO 19, RST 18 |
| HX711 | DOUT 32, SCK 33 |
| LED | 27, lewat resistor 330 Ω |
| Buzzer | 13, lewat driver transistor |
| Tombol TARE/kalibrasi | 25 ke GND, pull-up internal |

Pin lama (HX711 di DOUT 15 dan SCK 4, LED di 25, buzzer di 26) hanya ada di `docs/CHANGELOG.md` dan di commit lama. GPIO25 kini dipakai tombol TARE.

## Jebakan

- **Library HX711 bogde 0.7.5:** panggil `begin(DT, SCK)`. Argumen ketiga adalah gain, sehingga `begin(DT, SCK, true)` membuat pembacaan membeku.
- **Core ESP32 2.0.17:** panggil `ledcSetup()` sebelum `ledcAttachPin()`. Urutan terbalik memunculkan error `LEDC is not initialized`.
- **TARE wajib di platform kosong setiap boot** (`T` atau klik pendek tombol). Offset TARE tidak disimpan, sedangkan faktor kalibrasi disimpan di NVS (`Preferences`, namespace `trolley_sensor`, kunci `factor`). Firmware tidak dapat mengetahui apakah platform benar-benar kosong.
- **Indikator lokal:** pertahankan pemanggilan `playEventIndicator()` di awal `sendToServer()`.
- **Jaringan kampus menutup port MQTT 8883 dan menyadap TLS** (sertifikat diterbitkan `ns4.edge.telkomuniversity.ac.id`). Uji MQTT dan `bridge --mqtt` dari hotspot. Firmware mewajibkan verifikasi sertifikat, jadi di jaringan kampus MQTT memang tidak tersambung. Jaringan tamu kampus (14 Des 2026) juga menolak SSH ke server tim dan membelokkan DNS `*.103-155-224-184.sslip.io` ke `10.254.11.34`; koneksi langsung ke IP `103.155.224.184` tetap berjalan.
- **Kode tempelan dari aplikasi chat** pernah kehilangan semua operator `||` dan membawa pin lama. Pulihkan `src/main.cpp` dari git, bukan dari tempelan.
- **Reset loop `rst:0x3 (SW_RESET)`** tepat setelah `entry 0x400805e4`, tanpa satu baris pun dari firmware, berarti bootloader menolak app di flash, misalnya karena upload terpotong. Tutup semua Serial Monitor dan dashboard, lalu upload ulang.
- **`[SENSOR] raw=0` terus-menerus dengan `hx711_online: true`** berarti HX711 tidak mendapat catu atau GND (DOUT tertahan LOW). Firmware belum mendeteksi raw nol atau konstan: `TARE` tetap diterima dengan offset 0, sedangkan `CAL` ditolak. Raw yang tertahan di 8.388.607 menunjuk ke sisi analog (A+/A−/E+/E−).
- **Modul RC522 ini melaporkan `VersionReg=0xB2` (12 Des 2026 berubah menjadi `0x82`, penyebab belum diketahui).** Nilai itu tidak dipetakan pustaka MFRC522 1.4.12 (FM17522 = 0x88), jadi identitas chip belum diketahui. Sebut "modul kompatibel RC522" dan ukur jarak baca sendiri.
- **Port COM hanya bisa dipakai satu aplikasi.** Tutup Serial Monitor PlatformIO sebelum memakai Web Serial atau bridge, dan sebelum upload.
- **Kontrak firmware–web:** mengubah format payload JSON atau log `[SENSOR]` di firmware wajib diikuti perubahan parser dan simulator web. Aturannya ada di `.claude/rules/kontrak-firmware-web.md`.

## Log uji

Dashboard yang dibuka lewat `web/tools/serve.mjs`, serta `bridge.mjs` sendiri, menulis `logs/` (diabaikan git):
- log Serial mentah per koneksi di `logs/serial/<tanggal>/`;
- jurnal Sesi Uji di `logs/sesi/`;
- laporan bug di `logs/bug/`.

Untuk debug, minta pemilik menempelkan path folder bug, atau baca file terbaru di `logs/serial/`. Port COM hanya dapat dibuka satu aplikasi; selama dashboard tersambung, baca log dari file, bukan dari port. `logs/` tidak ada di repo, jadi salin angka penting ke jurnal `docs/status-dan-uji.md`.

## Aturan kerja

- Bedakan tiga tingkat verifikasi: "sudah diuji di hardware", "lulus tes host-mock atau Playwright", dan "belum diuji". Tes host dan Playwright tidak membuktikan perilaku hardware.
- Jangan menyebut rencana sebagai hasil.
- Jangan mengarang data yang belum ada, seperti kapasitas load cell, faktor kalibrasi baru, atau hasil uji. Tulis "belum diketahui".
- Dokumentasi repo ditulis dalam bahasa Indonesia formal.
- Status hanya diperbarui di tabel `docs/status-dan-uji.md`. Riwayat dicatat di `docs/CHANGELOG.md` dan di pesan commit. Jangan menambah paragraf "Pembaruan" bertanggal ke file ini.

## Dokumen

| File | Isi |
| --- | --- |
| `docs/panduan-hardware.md` | Asumsi perangkat, wiring, upload (PlatformIO dan Arduino IDE), kalibrasi, perintah Serial |
| `docs/firmware.md` | Urutan `loop()`, aturan pemasangan UID dengan berat, kontrak payload dan event, parameter dan filter, transport |
| `docs/mqtt.md` | Kontrak topik, payload, dan perintah `cmd` MQTT untuk anggota tim |
| `docs/keputusan.md` | Daftar keputusan bertanggal K-00 … K-17 (rasional perancangan untuk laporan TA) |
| `docs/status-dan-uji.md` | Tabel status terkini, rencana uji di perangkat, jurnal uji hardware |
| `docs/CHANGELOG.md` | Riwayat perubahan, termasuk pin lama |
| `docs/arsitektur.md`, `docs/arsitektur.drawio` | Diagram arsitektur (mermaid per 14 Des 2026; `.drawio` masih rencana UART lama) |
| `web/README.md` | Dashboard 3D, monitor sensor, bridge, Node-RED, katalog produk |
| `test/host/README.md` | Cakupan dan batas tes host firmware |
| `tasks/` | Rencana implementasi per tanggal (`tasks/README.md`); rencana monitor sensor T13–T17 masih terbuka |
