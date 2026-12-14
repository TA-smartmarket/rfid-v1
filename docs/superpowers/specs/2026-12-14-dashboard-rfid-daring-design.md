# Desain: dashboard RFID daring di `rfid.103-155-224-184.sslip.io`

Dibuat 14 Desember 2026 dari sesi brainstorming. Status per 14 Desember 2026: disetujui pemilik, kode diimplementasikan hari yang sama (`7b24667`, `d7fc697`, `2123aff`, `c007041`); di-deploy ke server tim malam harinya (pm2 `rfid-dashboard`, `sudo subdomain add rfid 8787`). Status terkini hanya di `docs/status-dan-uji.md`; keputusan K-15 sampai K-17 di `docs/keputusan.md`. Melengkapi [spec MQTT 12 Desember 2026](2026-12-12-mqtt-wifi-design.md): daftar perintah topik `cmd` diperluas.

## 1. Latar belakang

- 14 Desember 2026: dashboard dari `bridge.mjs` tidak dapat dibuka dari ponsel. Penyebabnya, bridge tanpa `--lan` hanya mendengarkan `127.0.0.1`.
- Sejak 12 Desember 2026 ESP32 sensor mem-publish langsung ke broker tim lewat Wi-Fi, dan sejak 14 Desember 2026 Node-RED tim menerima data itu lewat MQTT.
- Pemilik ingin membuka dashboard 3D dari ponsel di mana saja tanpa laptop menyala, termasuk untuk kalibrasi dan menambah jaringan Wi-Fi.

## 2. Keputusan pemilik

| No | Keputusan (14 Desember 2026) |
| --- | --- |
| D1 | Dashboard 3D dapat dibuka dari ponsel tanpa laptop menyala: ESP32 → broker → server → ponsel |
| D2 | Kalibrasi dari ponsel. Firmware menerima `C`, `X`, dan massa langkah 3 dari topik `cmd` |
| D3 | Pendekatan: `bridge.mjs --mqtt --server` berjalan di server tim (pm2) di belakang Caddy |
| D4 | Akses dilindungi halaman login sendiri bergaya Monolith (username dan password) |
| D5 | Alamat: subdomain `rfid.` → `https://rfid.103-155-224-184.sslip.io` |
| D6 | Nama di Node-RED: tab `Smart Market · RFID`, halaman `RFID + Load Cell` di `/rfid` (`/dashboard/rfid`). Endpoint HTTP `POST /smart-market/sensor` tidak berubah |
| D7 | Wi-Fi dapat diatur dari ponsel: `NET`, `WIFI LIST`, `WIFI ADD`, `WIFI DEL` (`ADD` dan `DEL` tidak berlaku untuk jaringan yang sedang dipakai). `MQTT HOST` dan `MQTT USER` tetap hanya dari Serial lokal |
| D8 | Mode laptop (`--port`, `--demo`, `--mqtt` tanpa `--server`, Web Serial) tidak berubah: tanpa login dan tetap berjalan tanpa internet |

### Alternatif yang dipertimbangkan

| Alternatif | Alasan tidak dipilih |
| --- | --- |
| Relay WebSocket di Node-RED + HTML di GitHub Pages | Logika konversi MQTT ke baris Serial ditulis dua kali (bridge dan Node-RED); GitHub Pages memerlukan admin organisasi; log disk dan Sesi Uji tidak berjalan; dua tempat deploy |
| MQTT over WebSocket langsung dari browser | Mengubah broker bersama tim (listener WebSocket dan rute Caddy); akun broker berada di browser sehingga perlu akun dan ACL baru; HTML tetap memerlukan hosting |
| Basic auth Caddy (dialog login bawaan browser) | Lebih sedikit kode, tetapi pemilik memilih halaman login yang tampilannya konsisten dengan dashboard |
| PIN hanya untuk perintah, tampilan publik | Endpoint `/api/log` (menulis file Sesi Uji dan laporan bug) tetap terbuka bagi siapa pun |
| Ponsel hanya melihat, kalibrasi lewat USB | Kalibrasi ulang tetap memerlukan laptop (langkah 3 wizard meminta massa diketik) |
| `MQTT HOST`/`MQTT USER` dari ponsel | Satu karakter salah memutus ESP32 dari broker sehingga perbaikan dari jarak jauh tidak mungkin lagi; rollback otomatis di firmware dinilai tidak sepadan karena broker jarang berganti |

## 3. Arsitektur

```
ESP32 ──MQTT TLS 8883──▶ broker tim ──▶ bridge.mjs --mqtt --server   (pm2, server tim, 127.0.0.1:8787)
                                              ▲
                          Caddy: https://rfid.103-155-224-184.sslip.io
                                              ▲
Ponsel ──HTTPS + WSS (setelah login)──────────┘
```

Bridge di server memakai kode yang sama dengan bridge di laptop: menyajikan `index.html` dan `monitor.html`, mengubah pesan MQTT menjadi baris Serial, membuang duplikat (`boot_id`, `seq`), meneruskan perintah ke topik `cmd`, menulis log disk ke `logs/` di server, dan menyediakan `/api/log` untuk Sesi Uji dan laporan bug.

## 4. Bridge mode server (`--server`)

- Hanya berlaku bersama `--mqtt`. Bridge mendengarkan `127.0.0.1` (diakses lewat Caddy) dan menolak berjalan bila `web/tools/bridge/auth.local.json` belum ada.
- Alamat klien untuk pembatas login diambil dari nilai terakhir `X-Forwarded-For`, hanya bila koneksi datang dari loopback (Caddy). Selain itu alamat soket yang dipakai.
- Perintah dari dashboard yang diteruskan ke topik `cmd`: `T`/`TARE`, `S`/`STATUS`, `PING`, `C`, `X`, angka massa (misalnya `207` atau `250.5`), `NET`, `WIFI LIST`, `WIFI ADD <hex> [<hex>]`, `WIFI DEL <hex>`. Perintah lain, termasuk `MQTT ...`, `CAL <gram>`, `H`, dan `R`, ditolak bridge dengan pesan `[BRIDGE]`.
- Perintah yang diteruskan dicatat di log disk dalam bentuk tersensor (`redactCommand()`), seperti di mode laptop.

## 5. Login

| Bagian | Rancangan |
| --- | --- |
| Halaman | `web/login.html` + `web/js/login.js`, gaya Monolith (token warna dan font dari `web/vendor/monolith/`, tema gelap, label kapital ditulis langsung). Kolom USERNAME dan PASSWORD agar pengelola password di ponsel dapat menyimpannya |
| Akun | Satu akun. `node akun.mjs <user>` di `web/tools/bridge/` menanyakan password (minimal 8 karakter) lalu menulis `auth.local.json` (diabaikan git): user, salt, hash `scrypt`, dan kunci HMAC acak. Password tidak pernah disimpan polos |
| Sesi | Cookie `rfid_sesi` berisi user dan waktu kedaluwarsa, ditandatangani HMAC-SHA256. Atribut `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, berlaku 30 hari. Sesi bertahan saat bridge restart. Menjalankan `akun.mjs` lagi mengganti kunci HMAC sehingga semua sesi lama batal |
| Yang dilindungi | Semua halaman, `/api/*`, dan WebSocket `/ws`. Tanpa sesi: halaman HTML diarahkan ke `/login?next=<path>`; API dan WebSocket mendapat 401. Tanpa login hanya boleh: halaman login, `web/js/login.js`, `web/vendor/monolith/`, dan `web/vendor/fonts/` |
| Masuk dan keluar | `POST /login` → 303 ke `next` (hanya path relatif) atau `/`. Gagal: pesan umum "USERNAME ATAU PASSWORD SALAH". `POST /logout` menghapus cookie. Tombol KELUAR di Pengaturan hanya tampil di mode server |
| Pembatas | 5 kegagalan dalam 15 menit dari satu alamat → 429 sampai jendela lewat. Login berhasil mengosongkan hitungan alamat itu. Hitungan disimpan di memori dan hilang saat restart |
| WebSocket | Handshake memeriksa cookie dan `Origin` harus `https://<Host>`. Gagal → 401 |
| Info sesi | `GET /api/sesi` → `{ "mode": "server", "user": "..." }`. Di mode laptop endpoint ini tidak ada (404), sehingga dashboard tahu sedang di mode laptop |

## 6. Firmware

- `handleCommand(command, fromServer=true)` di `src/main.cpp` menerima juga `C` (mulai wizard), `X` (batal), dan angka massa pada langkah 3 wizard, dengan aturan yang sama dengan Serial. `CAL <gram>`, `H`, `R`, dan `RX` tetap hanya dari Serial.
- `netHandleCommand(command, fromServer=true)` di `src/net.cpp` menerima `NET`, `WIFI LIST`, `WIFI ADD`, dan `WIFI DEL`. `WIFI ADD` dan `WIFI DEL` untuk SSID yang sedang tersambung ditolak dengan log, karena mengubah password jaringan aktif dari jarak jauh dapat memutus satu-satunya jalur ke ESP32. `MQTT USER` dan `MQTT HOST` dari jaringan ditolak dengan log.
- **Cadangan jaringan saat gagal menyambung** (temuan 14 Desember 2026 saat menyusun spec ini). Sebelumnya `netServiceWifi()` selalu memilih jaringan tersimpan dengan sinyal terkuat dan mengulangi jaringan itu walau gagal (password salah). Jaringan baru yang lebih kuat tetapi salah password membuat ESP32 tidak pernah kembali ke jaringan lain. Perbaikan: jaringan yang gagal menyambung dilewati selama 60 detik (`NET_WIFI_FAIL_COOLDOWN_MS`) sehingga jaringan tersimpan berikutnya dicoba. Bila semua kandidat sedang dilewati, yang terkuat tetap dicoba. Daftar penanda gagal dikosongkan saat daftar jaringan berubah dan saat berhasil tersambung.
- Log `[MQTT] Perintah dari topik cmd: ...` menyensor argumen `WIFI` dan `MQTT` (yang dicetak hanya dua kata pertama), karena `logLine()` juga mem-publish ke topik `log`.
- Umpan balik wizard yang sekarang hanya ke Serial (massa tidak valid, tidak ada wizard, wizard sedang berjalan, massa diminta pada langkah 3) dicetak lewat `logLine()` agar terlihat di ponsel. Langkah wizard di dashboard tetap digerakkan event `CAL_STARTED`, `CAL_ZERO_OK`, `CAL_LOAD_OK`, `CALIBRATION_OK`, dan `CAL_ABORTED`.
- Format payload JSON tidak berubah.

## 7. Web

- Pengaturan di mode server: blok AKUN (nama user dan tombol KELUAR) tampil, form Wi-Fi ESP32 dapat dipakai lewat WebSocket, form akun broker disembunyikan.
- Mode laptop tidak berubah.

## 8. Node-RED

`web/nodered/build-flow.mjs`: label tab, nama dan path `ui-page` diganti sesuai D6, lalu `smart-market-sensor.json` dibangun ulang dan di-deploy dengan `deploy.mjs`. ID node tetap sehingga deploy mengganti node lama.

## 9. Deploy ke server tim

Dilakukan dari jaringan yang tidak memblokir SSH (jaringan tamu kampus menolak port 22 pada 14 Desember 2026).

1. Clone repo publik ke direktori rumah akun server, cabang `dashboard-web`, lalu `npm ci` di `web/tools/bridge`.
2. Isi `web/tools/bridge/mqtt.local.json` dengan akun broker, lalu buat akun dashboard dengan `node akun.mjs <user>`.
3. `pm2 start bridge.mjs --name rfid-dashboard -- --mqtt --server`, lalu `pm2 save`.
4. `sudo subdomain add rfid 8787` (skrip server yang menulis `/etc/caddy/sites/rfid.caddy`).
5. Pembaruan: `git pull`, lalu `pm2 restart rfid-dashboard`.

Perubahan pada server bersama hanya satu subdomain dan satu proses pm2.

## 10. Tes dan tingkat verifikasi

| Lingkup | Cara | Tingkat |
| --- | --- | --- |
| Hash dan verifikasi password, tanda tangan cookie (kedaluwarsa, diubah), pembatas login, `X-Forwarded-For`, kebijakan perintah mode server, redirect dan 401 tanpa sesi, handshake WebSocket | Unit test `node --test` | Lulus unit test |
| `C`, `X`, massa, `NET`, `WIFI LIST/ADD/DEL` dari `cmd` diterima; `WIFI ADD/DEL` jaringan aktif, `MQTT ...`, `CAL` dari `cmd` ditolak; log `cmd` tersensor; jaringan gagal dilewati lalu jaringan lain dicoba | Tes host firmware | Lulus tes host-mock |
| Halaman login dan dashboard di server, cookie ikut pada WSS lewat Caddy | curl dan Chrome headless ke `rfid.` | Diuji di server |
| Kalibrasi dan tambah Wi-Fi dari ponsel dengan ESP32 fisik | Dilakukan pemilik | Belum diuji sampai pemilik mengujinya |

## 11. Risiko dan batasan

- Akun broker dipakai bersama tim. Pemegang akun itu dapat mengirim perintah kalibrasi dan Wi-Fi, dan dapat membaca isi topik `cmd`, termasuk password Wi-Fi dalam bentuk hex. Hex bukan enkripsi.
- `WIFI ADD` memutus Wi-Fi sebentar (firmware memindai ulang). Dengan cadangan jaringan di bagian 6, jaringan baru yang salah password dilewati dan ESP32 kembali ke jaringan sebelumnya dalam sekitar 15–30 detik (batas menyambung 15 detik ditambah pindai). Perilaku ini lulus tes host, tetapi belum diuji di alat.
- `WIFI DEL` untuk jaringan lain diizinkan; bila jaringan aktif kemudian hilang dan jaringan lain tidak tersedia, ESP32 offline dan perlu USB.
- Satu akun dashboard tanpa peran. Sesi tidak dapat dicabut satu per satu; mengganti password mencabut semuanya.
- Pembatas login di memori, sehingga restart bridge mengosongkannya.
- Bridge server membaca satu perangkat (`--device`, bawaan `TROLLEY_SENSOR_01`).
- Mode daring bergantung pada internet dan server tim; mode laptop tetap menjadi cadangan tanpa internet.

## 12. Di luar lingkup

Banyak akun atau peran (misalnya akun khusus melihat), login di mode laptop, mengganti endpoint HTTP Node-RED, `MQTT HOST/USER` dari ponsel, dan provisioning Wi-Fi tanpa jaringan tersimpan (captive portal atau BLE).

## 13. Perubahan sesudah implementasi

Dicatat 14 Desember 2026, sebagian dari audit sinkron dokumen dan kode hari yang sama.

- **`RX` mengikuti aturan topik `cmd`** (K-16). Spec ini tidak menyebut `RX`, padahal `RX` dan `cmd` memakai jalur kode yang sama. Empat asersi tes host yang dulu memastikan `RX C`/`RX X`/`RX 174` ditolak diubah.
- **Batas panjang perintah `cmd`** 40 → 224 byte. Tanpa perubahan ini `WIFI ADD` dengan kredensial nyata (lebih dari 39 karakter) dibuang tanpa log. Perintah yang terlalu panjang kini dicatat.
- **Alasan penolakan wizard** (`[CAL DITOLAK] Wizard belum bisa dimulai …`) juga dicetak lewat `logLine()`, karena wizard dapat ditolak saat sampel belum penuh.
- **Node-RED** tidak lagi berlangganan `+/+`: topik `cmd` dapat berisi `WIFI ADD` dengan password hex. Troli Node-RED juga tidak lagi dikosongkan saat sumber HTTP dan MQTT bergantian, dan dikosongkan saat `boot_id` berganti (temuan audit).
- **Bridge mode laptop `--mqtt`** memakai daftar perintah yang sama (`isServerCommand()`) ke topik `cmd`; perintah jaringan tetap hanya dari loopback.
- **Koreksi bagian 11:** bridge server berlangganan semua perangkat (`smartmarket/trolley/+/…`); `--device` hanya menentukan tujuan perintah.
- **`monitor.html`** dilindungi login tetapi tidak punya tombol KELUAR. Aset login yang terbuka tanpa sesi ditambah `css/login.css`.
- **Sensor password di `monitor.html`** dan pada awalan `RX` (`redactCommand()`) ikut diperbaiki (`c007041`).
