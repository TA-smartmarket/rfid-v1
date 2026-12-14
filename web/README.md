# Dashboard 3D troli Smart Market

Halaman web realtime untuk ESP32 sensor (RC522 + HX711). Satu layar memuat troli 3D
dengan bola per barang dan label samping (nama produk, berat, UID), berat terukur live,
grafik berat/raw/noise, sesi uji untuk data laporan, log event, konsol serial, dan katalog produk.
Ukuran bola mengikuti akar pangkat tiga berat barang, dan warnanya tetap untuk setiap UID.

Kedua halaman memakai Monolith Design System (gelap, monospace, warna hanya untuk status;
token di `vendor/monolith/`). `monitor.html` adalah tampilan teknis terpisah dengan grafik dan
sesi uji yang sama, tanpa troli 3D. Keduanya memakai `js/monitor/sensor-panel.js`.

Firmware **tidak perlu diubah**. Web membaca payload JSON dan log `[SENSOR]` yang
sudah dicetak `src/main.cpp` ke Serial. Kontrak payload dan event ada di
[`docs/firmware.md`](../docs/firmware.md) bagian 4. Status pengujian dashboard ada di
[`docs/status-dan-uji.md`](../docs/status-dan-uji.md).

## Menjalankan

Butuh Node.js 18+ (tanpa `npm install` untuk mode biasa).

```bash
cd web
node tools/serve.mjs          # http://localhost:8080
```

Di Windows bisa juga klik dua kali `web/start-dashboard.cmd`: server jalan dan browser terbuka.

Buka di **Chrome atau Edge desktop**, lalu pilih:

| Tombol | Kapan dipakai |
| --- | --- |
| **Serial** | ESP32 tercolok USB ke laptop ini. Tutup dulu Serial Monitor PlatformIO/Arduino, karena port COM hanya bisa dipakai satu aplikasi. |
| **Demo** | Tanpa hardware. Simulator `DemoFirmware` di `js/sources/demo.js` mencetak format yang sama dengan firmware. Juga bisa dibuka dengan `?demo=1`. |
| **WebSocket** | Data dari bridge (di bawah: serial atau demo → WebSocket, banyak layar, replay riwayat), atau dari koordinator nanti (bagian terakhir). |

Halaman harus dibuka lewat `http://localhost`, bukan dengan klik dua kali file
(`file://`). Web Serial hanya aktif di localhost/HTTPS.

### Kontrak data yang dipakai web

- Baris yang diawali `{` adalah payload JSON firmware. Baris `[SENSOR] ... berat=X kg ... stabil=ya`
  dipakai sebagai berat live tiap detik. Banner `SMART MARKET` menandai boot.
- Isi keranjang disusun ulang di web dari `ITEM_ADDED`/`ITEM_REMOVED`, karena firmware tidak
  menyimpan keranjang. Restart ESP32 dideteksi dari `uptime_ms` yang mundur, dan keranjang di web dipertahankan.
- Mengubah format payload atau log `[SENSOR]` di firmware berarti parser dan simulator web harus
  ikut diubah; lihat [`docs/firmware.md`](../docs/firmware.md).

### Banyak layar sekaligus (bridge)

Satu laptop memegang port USB, sedangkan layar lain (HP, TV, laptop dosen) cukup membuka browser:

```bash
cd web/tools/bridge
npm install                     # sekali saja (ws, serialport)
node bridge.mjs --list          # cari port, mis. COM5
node bridge.mjs --port COM5     # http://localhost:8787/?ws=auto
node bridge.mjs --port COM5 --lan                    # bisa dibuka dari HP di Wi-Fi yang sama
node bridge.mjs --demo --lan                         # demo tanpa hardware untuk presentasi
```

- Klien yang baru bergabung menerima riwayat event sehingga isi keranjangnya sama.
  Kalau koneksi putus dan tersambung lagi, keranjang disusun ulang dari riwayat.
  Kalau bridge di-restart, keranjang di browser dipertahankan dan event baru ditambahkan.
- Dengan `--lan`, perintah dari dashboard (`TARE`, `CAL`, …) **dimatikan**, kecuali
  ditambah `--allow-commands`. Alasannya, siapa pun di jaringan yang sama bisa mengirim perintah.
- Mode LAN di browser lain memakai WebSocket. Web Serial tidak dibutuhkan, jadi browser HP juga bisa.

### Node-RED (dashboard daring)

Bridge dapat meneruskan data sensor ke Node-RED tim. Dashboard Node-RED bisa dibuka dari
jaringan mana pun, tidak harus satu Wi-Fi dengan laptop yang memegang ESP32.

```bash
cd web/tools/bridge
node bridge.mjs --port COM5 --nodered https://nodered.103-155-224-184.sslip.io
node bridge.mjs --demo --nodered https://nodered.103-155-224-184.sslip.io    # tanpa hardware
```

| Alamat | Isi |
| --- | --- |
| `https://nodered.103-155-224-184.sslip.io/dashboard/sensor` | Dashboard (FlowFuse Dashboard 2.0): berat live, status sensor, isi troli (UID, berat, jam masuk), grafik berat 5 menit, log 50 event terakhir. Tanpa login |
| `https://nodered.103-155-224-184.sslip.io/` | Editor flow, login dengan akun Node-RED tim. Flow ada di tab `Smart Market · Sensor` |

### MQTT (sejak 12 Desember 2026)

Firmware mem-publish langsung ke broker tim lewat Wi-Fi; kontraknya di [`docs/mqtt.md`](../docs/mqtt.md).

- **Isi Wi-Fi dan akun broker:** dashboard → Pengaturan → *Wi-Fi ESP32* dan *Akun broker MQTT* (sumber Serial). Perintah dikirim dalam hex, disimpan di NVS ESP32, dan disensor di konsol serta log disk (`WIFI ADD "ssid" ••••`). Chip `wifi`/`mqtt` di kartu troli membaca log `[WIFI]`/`[MQTT]`.
- **Dashboard tanpa kabel:** `MQTT_USER=… MQTT_PASS=… node bridge.mjs --mqtt` (atau `mqtt.local.json` berisi `{"user","pass"}`, diabaikan git), lalu `http://localhost:8787/?ws=auto`. Bridge mengubah topik `event`/`log`/`status` menjadi baris Serial, membuang duplikat (`boot_id`, `seq`), mengirim `T`/`S`/`PING` ke topik `cmd`, menulis log disk sendiri, dan menyediakan `/api/log` untuk Sesi Uji.
- **Node-RED:** flow kini juga berlangganan `smartmarket/trolley/+/+` lewat node MQTT In (broker TLS 8883). Deploy dengan `NR_MQTT_USER`/`NR_MQTT_PASS` agar akun broker tidak masuk file flow. Endpoint HTTP lama tetap ada sebagai cadangan; duplikat dibuang.
- Jaringan kampus menutup port 8883; uji dari hotspot.

Alamat Node-RED tetap di subdomain `nodered.` (ditegaskan pemilik 14 Desember 2026). Domain
utama `103-155-224-184.sslip.io` dipakai aplikasi belanja tim di port 443, sedangkan broker
MQTT tetap memakai domain utama karena sertifikat port 8883 hanya berlaku untuk nama itu.
Flow ini terpasang di alamat `nodered.` sejak 14 Desember 2026, dengan node MQTT In tersambung ke
broker. Bila sertifikat HTTPS gagal diverifikasi dari laptop, periksa jaringan: jaringan kampus
menyadap TLS.

- Bridge mengirim batch tiap 0,5 detik ke `POST /smart-market/sensor`. Isinya payload JSON,
  log `[SENSOR]`, dan banner boot. Katalog produk tidak dikirim. Log untuk
  manusia seperti `[TX-SIMULASI]` tidak dikirim. Format body ada di `tools/bridge/nodered.mjs`.
- Bila Node-RED tidak bisa dihubungi, data diantrekan (maksimal 500 item; sampel `[SENSOR]`
  terlama dibuang lebih dulu) dan dikirim ulang tiap 3 detik. Bridge mencetak satu pesan saat
  gagal dan satu pesan saat tersambung lagi.
- Dashboard lokal bridge (`http://localhost:8787/?ws=auto`) tetap berjalan bersamaan.
- Chip **Bridge** menampilkan `TIDAK ADA DATA` bila tidak ada kiriman lebih dari 5 detik.
  **Sumber data** menampilkan `DEMO (simulator, bukan alat)` atau `serial:COMx`. Saat sumber
  berganti, log, troli, dan grafik dikosongkan agar data demo tidak tercampur data alat.
- Dashboard Node-RED hanya menampilkan data. Tidak ada perintah `TARE`/`CAL` ke ESP32. Tombol
  **Reset troli & log** hanya mengosongkan tampilan Node-RED.
- Isi troli disusun dari `ITEM_ADDED`/`ITEM_REMOVED` (apa pun nilai `match`) dengan aturan yang
  lebih sederhana daripada dashboard 3D: tanpa peringatan selisih berat dan tanpa nama produk.
  Log menulis cara pemasangan barang keluar, misalnya `ITEM_REMOVED · berat cocok`, dan
  `REMOVAL_SCAN_NEEDED` tampil di status RFID.
- State disimpan di context memori Node-RED dan hilang bila Node-RED di-restart.
- **Keamanan:** endpoint POST tidak memakai autentikasi dan dashboard terbuka untuk publik.
  Siapa pun yang mengetahui URL dapat melihat data dan mengirim data palsu. Kondisi ini cukup
  untuk prototipe; tambahkan token sebelum dipakai di luar pengujian.

Mengubah flow: edit `web/nodered/build-flow.mjs`, jalankan `node build-flow.mjs`, lalu
`NR_URL=https://nodered.103-155-224-184.sslip.io NR_USER=... NR_PASS=... NR_MQTT_USER=... NR_MQTT_PASS=... node deploy.mjs`
dari folder `web/nodered/`. Deploy hanya mengganti node milik tab ini dan ditolak bila sudah
ada `ui-base` Dashboard 2.0 lain. Cara lain: menu **Import** di editor Node-RED dengan file
`web/nodered/smart-market-sensor.json` (palette `@flowfuse/node-red-dashboard` harus terpasang).

## Log disk dan laporan bug

Bila dashboard dibuka lewat `node tools/serve.mjs` (atau `start-dashboard.cmd`), server menulis log ke
`rfid-v1/logs/`. Folder ini diabaikan git dan tidak dikirim ke mana pun.

| Isi | Kapan | Isi file |
| --- | --- | --- |
| `logs/serial/<tanggal>/<jam>_serial.log` | Setiap kali tombol **Serial** tersambung | Baris `waktu⇥arah⇥teks`: `<` dari ESP32, `>` perintah dari dashboard, `#` catatan. File baru setiap 20 MB |
| `logs/sesi/<tanggal>_<jam>_<nama>/` | Sesi Uji berhenti (manual atau durasi habis) | `README.md` (jurnal + ringkasan), `sesi.csv`, `grafik.png`, `serial.log` (potongan log selama sesi) |
| `logs/bug/<tanggal>_<jam>_<judul>/` | Tombol **Laporkan bug** (tab Log di `index.html`, kepala `monitor.html`) | `README.md`, `serial.log` (10 menit terakhir), `events.csv`, `state.json`, `console.txt` |

- Chip **LOG DISK** di kartu konsol menunjukkan `aktif`, `mati`, atau `error`; arahkan kursor untuk melihat nama file atau alasannya.
- Mode demo hanya dicatat dengan `?demo=1&log=1`, dengan file berakhiran `_demo`. Sumber WebSocket tidak dicatat agar beberapa layar tidak menulis log ganda.
- Halaman yang dibuka lewat bridge (port 8787) belum menulis log; chip menunjukkan `mati`.
- Setelah menyimpan laporan bug, path folder disalin ke clipboard. Tempelkan path itu ke Claude Code untuk dibantu debug.
- `LOG_DIR=<folder> node tools/serve.mjs` menulis ke folder lain (dipakai untuk pengujian).

## Alur pakai dengan hardware

1. Nyalakan ESP32 dan tunggu 3–5 menit karena ada drift pemanasan (jurnal uji di
   [`docs/status-dan-uji.md`](../docs/status-dan-uji.md) bagian 3.1).
2. Klik **Serial** dan pilih port ESP32 (CP210x/CH340).
3. Tab **Konsol**: kosongkan platform lalu klik **T · Tare**. Faktor kalibrasi tersimpan di NVS.
   Untuk kalibrasi ulang, klik **C · Kalibrasi** dan ikuti panel wizard: kosongkan platform, taruh beban
   acuan, lalu isi **MASSA (g)** di langkah 3. Prosedur lengkap ada di
   [`docs/panduan-hardware.md`](../docs/panduan-hardware.md) bagian 4.
4. Tunggu chip **stabil** bertitik hijau. Scan tag: bola hantu berkedip di atas troli dengan hitung mundur 10 detik.
5. Masukkan barang. Bola jatuh ke keranjang, label muncul di samping, dan daftar serta total harga bertambah.
6. Untuk mengeluarkan: scan tag barang yang masih di troli (bolanya berkedip), lalu angkat barangnya.

Opsi **Cegah reset ESP32 saat menyambung** (Pengaturan) melepas RTS lalu DTR. Urutan ini
menghindari pulsa reset pada rangkaian auto-reset DevKit. Kalau ESP32 tetap restart, dashboard
mendeteksinya (`uptime_ms` mundur / banner boot). Isi keranjang di web dipertahankan
dan muncul peringatan untuk TARE ulang. Error serial non-fatal saat bootloader mencetak di
74880 baud tidak menghentikan pembacaan.

## Fitur tambahan

| Fitur | Cara |
| --- | --- |
| Grafik sensor | Berat (g), raw HX711 (counts), dan noise puncak-ke-puncak (g) dengan sumbu waktu yang sama. Angka raw dan noise terbaru ada di judul grafik. Penanda: + masuk, − keluar, ! tanpa scan, T TARE, C kalibrasi, R restart, S saturasi, X timeout HX711 |
| Sesi uji | Tab **Sesi Uji**: isi nama, jenis (drift kosong, drift berbeban, akurasi beban, noise diam, bebas), durasi, lalu **Mulai**. Selama merekam, kepala grafik menampilkan `● merekam`. Ringkasan (drift berat dan raw, noise, akurasi, persentase stabil) dihitung otomatis. **Ekspor CSV**/**PNG** per sesi, **CSV Ringkasan** untuk semua sesi. Maksimal 20 sesi tersimpan di browser. Klik sesi di daftar untuk melihat grafiknya; **Live** untuk kembali ke grafik live |
| Drift simulator | Mode demo: isian **Drift** (g/mnt) menggeser titik nol simulator untuk mencoba sesi drift tanpa hardware |
| Ekspor data uji | Tab **Log** → **Ekspor CSV**. Semua payload sesi ini (waktu lokal, seq, event, UID, nama produk, berat, delta, status) siap dipakai di Excel untuk tabel hasil uji laporan |
| Checkout / struk | **Checkout** di kartu Isi troli → struk dengan total berat dan harga, peringatan selisih/barang tanpa harga, tombol **Cetak** |
| Layar TV / pameran | `?kiosk=1` menyembunyikan semua kontrol dan memutar troli pelan. Contoh: `http://<ip>:8787/?ws=auto&kiosk=1` lewat bridge |
| Presentasi tanpa hardware | `?demo=1`, atau `?demo=1&kiosk=1`. Tombol demo: tambah/keluarkan barang, perubahan tanpa scan, scan tanpa barang, restart ESP. **- Barang** mengangkat barang tanpa scan seperti alur normal; bila berat cocok dengan beberapa barang, simulator menempelkan barang itu ke reader |
| Kartu label 3D | Tarik kartu nama barang di samping troli untuk memindahkannya; garis penunjuk tetap menempel ke bola. Klik biasa tetap memilih barang, klik ganda mengembalikan kartu ke kolomnya. Murni tampilan; posisi hilang saat barang keluar atau halaman dimuat ulang |
| Bunyi | Pengaturan → Bunyi saat barang masuk/keluar |
| Konsol ringkas | Tab **Konsol** (`index.html`) atau kartu **KONSOL** (`monitor.html`): satu baris per kejadian (`waktu · #seq · EVENT · detail`), warna hanya untuk status. Klik baris event untuk membuka JSON mentahnya. `[TX-SIMULASI]` tidak ditampilkan; `[SENSOR]` dan `TELEMETRY` dapat disembunyikan. Perintah yang dikirim tampil sebagai `> T` |
| Wizard kalibrasi | Tombol **C · Kalibrasi** atau tombol fisik ditahan 2 detik. Panel menampilkan langkah 1–3 dari event `CAL_*`, isian massa di langkah 3, dan **Batal (X)**. Di mode demo, **+ Barang** pada langkah 2 meletakkan beban acuan 500 g |
| Perintah singkat | `T` tare, `S` status, `C` kalibrasi, `X` batal, `H` bantuan, `R` cek RFID; huruf kecil boleh. Nama panjang (`TARE`, `STATUS`, `CAL <gram>`) tetap diterima |

## Katalog produk

Master produk (nama, harga) dikelola anggota tim lain, jadi repo ini tidak lagi membawa
`catalog.json`. Untuk uji, dashboard memakai **katalog lokal** di browser (localStorage,
key `smt.catalog.local.v1`):

- UID yang belum dikenal tampil sebagai "Produk tidak dikenal". Klik **Daftarkan** di daftar
  barang atau **Tambah Produk** di tab Katalog untuk menyimpannya di browser ini.
- **Ekspor JSON** menyimpan katalog lokal ke `katalog-lokal.json` berbentuk
  `{ "products": { "UID": { "name", "price", "weight_g", "tolerance_g" } } }`; **Impor**
  menerima file itu kembali.
- Jika `weight_g` diisi, barang diberi tanda ✓ sesuai atau ! beda dari nominal
  (toleransi bawaan: maksimum dari 20 g dan 10%).
- Simulator memakai `DEMO_PRODUCTS` di `js/sources/demo.js` (UID dan berat saja), sehingga
  barang demo tampil sebagai UID.

## Yang dideteksi web

| Kondisi | Tampilan |
| --- | --- |
| `ITEM_ADDED` / `ITEM_REMOVED` | Bola jatuh / mengecil, toast, penanda di grafik. Pesan keluar menyebut berat cocok, scan setelah angkat, atau scan sebelum angkat (field `match`) |
| `REMOVAL_SCAN_NEEDED` | Banner "BERAT TURUN · SCAN BARANG YANG DIANGKAT" dengan kandidat dan hitung mundur 10 detik, toast, penanda ? di grafik. Selesai saat `ITEM_REMOVED` atau `WEIGHT_CHANGED_UNPAIRED` datang |
| `RFID_SCAN` | Bola hantu + hitung mundur; untuk barang yang sudah ada, bolanya berkedip |
| `WEIGHT_CHANGED_UNPAIRED` | Toast merah, penghitung "tanpa scan", penanda ! di grafik |
| `RFID_INVALID` / `RFID_OFFLINE` | Toast peringatan (UID ditolak) / error (reader RC522 tidak merespons); keranjang tidak berubah |
| `CAL_STARTED` / `CAL_ZERO_OK` / `CAL_LOAD_OK` / `CAL_ABORTED` | Panel wizard kalibrasi di konsol; keranjang tidak berubah |
| Berat terukur ≠ jumlah barang (≥ 20 g, stabil) | Peringatan selisih + bola abu "Beban tanpa tag" |
| Berat keluar beda lebih dari 10 g dari saat masuk | Peringatan `REMOVED_MISMATCH` (toleransi sama dengan firmware) |
| UID masuk dua kali / keluar tanpa pernah masuk | Peringatan |
| ESP32 restart, payload terlewat (`seq` loncat) | Peringatan; keranjang dipertahankan |
| Tidak ada data > 7 dtk | Status "Terhubung, tapi tidak ada data" |

Web hanya merekonstruksi keranjang dari event. Web **tidak** membuktikan bahwa barang
fisik sama dengan tag yang discan; aturan pemasangan dan batasannya di
[`docs/firmware.md`](../docs/firmware.md) bagian 3.2 tetap berlaku.

## Struktur

```
web/
  index.html, css/style.css
  js/protocol.js   parser baris serial + validasi payload
  js/cart.js       state keranjang per troli (murni, dites)
  js/catalog.js    katalog lokal UID -> produk (localStorage)
  js/layout.js     penumpukan bola di keranjang + warna per UID
  js/labels.js     penempatan label kiri/kanan tanpa tumpang tindih, kartu tersemat, garis penunjuk
  js/scene.js      three.js: troli, bola, animasi, label + garis
  js/chart.js      grafik garis (canvas)
  js/monitor/      sensor-panel.js (grafik + sesi uji, dipakai index.html dan monitor.html),
                   sesi, ringkasan, ekspor, dan main.js milik monitor.html
  js/ui.js         panel samping
  js/console-format.js, js/console-view.js   konsol ringkas (murni + DOM), dipakai kedua halaman
  js/cal-wizard.js, js/cal-panel.js         status dan panel wizard kalibrasi C
  js/main.js       perakitan
  js/sources/      serial.js, demo.js (simulator firmware), websocket.js
  vendor/three/    three.js r160 (lokal, tidak butuh internet)
  tools/serve.mjs  server statis tanpa dependensi
  tools/bridge/    serial/demo -> WebSocket untuk banyak layar; nodered.mjs -> Node-RED
  nodered/         flow Node-RED + Dashboard 2.0 (build-flow.mjs, deploy.mjs)
  test/            node --test
```

## Tes

```bash
cd web
npm test          # node --test, tanpa dependensi
```

Mencakup parser (chunk terpotong, `\r\n`, JSON rusak, log `[SENSOR]`), logika keranjang
(masuk/keluar, berat cocok, minta scan, timeout, busy, restart, duplikat, selisih berat),
katalog lokal, tata letak bola
(tidak saling tembus), label, dan integrasi simulator → parser → keranjang selama 20 menit
simulasi dengan beberapa seed.

## Menyambung ke ESP32 koordinator nanti

Jalur final adalah UART dua arah dari ESP32 sensor ke ESP32-S3 koordinator, tanpa MQTT
(lihat [`docs/firmware.md`](../docs/firmware.md) bagian 6). Dashboard ini tetap menjadi alat
monitoring dan uji, dengan WebSocket sebagai jalurnya: dari bridge di laptop seperti sekarang,
atau langsung dari koordinator bila kelak koordinator memakai Wi-Fi.

Untuk opsi kedua, koordinator cukup mengirim **baris yang sama** (payload JSON satu baris)
lewat WebSocket, misalnya `AsyncWebSocket::textAll(line)`, dan meneruskan pesan teks dari klien
sebagai perintah RX. Dashboard tinggal dibuka dengan `?ws=ws://<ip-koordinator>/ws`.
Kirim `[BRIDGE] REPLAY_START id=<sesi> n=<jumlah>`, riwayat event, lalu `[BRIDGE] REPLAY_END`
ke klien baru jika ingin isi keranjang langsung tersusun. `id` acak per boot server.
Dengan `id` yang sama, klien menyusun ulang keranjang dari nol. Dengan `id` baru (server restart),
riwayat diterapkan di atas keranjang yang sudah ada.
