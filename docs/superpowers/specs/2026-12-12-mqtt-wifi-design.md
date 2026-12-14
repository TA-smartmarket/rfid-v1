# Desain: ESP32 sensor langsung ke broker MQTT lewat Wi-Fi

Dibuat 12 Desember 2026 dari sesi brainstorming. Status: disetujui pemilik, implementasi dimulai hari yang sama. Menggantikan keputusan lama "MQTT tidak dipakai" dan jalur final UART ke ESP32-S3. Status terkini hanya di `docs/status-dan-uji.md`.

## 1. Keputusan pemilik dan tim

| No | Keputusan |
| --- | --- |
| M1 | ESP32 sensor tersambung Wi-Fi sendiri dan langsung ke broker tim `mqtts://103-155-224-184.sslip.io` (port 8883). ESP32-S3 koordinator tidak lagi menjadi perantara data sensor |
| M2 | Serial tetap mencetak semua keluaran; dashboard lokal (kabel) tetap jalan. Dashboard juga dapat membaca MQTT lewat `bridge.mjs --mqtt` (tanpa kabel) |
| M3 | Topik `smartmarket/trolley/<device_id>/event`, `/log`, `/status`, `/cmd` |
| M4 | SSID/password Wi-Fi (maksimal 3 jaringan) dan akun broker diisi dari dashboard web, disimpan di NVS. Tidak ada rahasia di kode atau repo publik |
| M5 | Pustaka firmware: esp-mqtt bawaan core ESP32 2.0.17 (async, QoS 1, TLS, LWT) |

## 2. Firmware

- Modul `src/net.cpp` + `src/net.h`: Wi-Fi non-blocking (pindai async, sambung ke jaringan tersimpan dengan sinyal terkuat, coba ulang tiap 10 detik) dan esp-mqtt di task sendiri. TLS diverifikasi dengan bundel CA bawaan core (`esp_crt_bundle_attach`); mode tanpa verifikasi tidak tersedia karena `CONFIG_ESP_TLS_INSECURE` mati di core.
- `sendToServer()` menggantikan `sendToServerPlaceholder()`: `playEventIndicator()` tetap pertama, JSON dicetak ke Serial, lalu di-enqueue (`esp_mqtt_client_enqueue`, tidak memblokir loop) ke `/event`. Saat broker putus, event selain TELEMETRY/STATUS/PONG masuk antrean RAM (maks. 50, yang tertua dibuang dengan log) dan dikirim berurutan saat tersambung.
- Baris log penting (`[SENSOR]`, `[CAL OK]`, `[RFID TERBACA]`, `[KERANJANG]`, `[WIFI]`, `[MQTT]`, `[RFID]`) dicetak lewat `logLine()` yang juga mem-publish ke `/log` (QoS 0, tanpa antrean).
- `/cmd`: teks `T`, `S`, `PING` diproses seperti `RX`; lainnya ditolak dengan log. Event MQTT diproses di loop utama lewat antrean terkunci (handler esp-mqtt berjalan di task lain).
- Perintah konfigurasi, hanya dari Serial lokal (argumen hex UTF-8, huruf besar): `WIFI ADD <ssid> <pass>`, `WIFI DEL <ssid>`, `WIFI LIST`, `MQTT USER <user> <pass>`, `MQTT HOST <host> <port>`, `NET`. Password tidak pernah dicetak. Buffer baris Serial 256 karakter.
- Log status: `[WIFI] Terhubung "<ssid>" IP <ip> RSSI <n> dBm`, `[WIFI] Putus`, `[MQTT] Terhubung`, `[MQTT] Putus`, `[MQTT] Terkirim seq=<n>`, `[MQTT] Antrean <n> payload`.

## 3. Kontrak payload dan topik

| Topik | Isi | QoS | Retain |
| --- | --- | --- | --- |
| `event` | Payload JSON sama dengan baris Serial | 1 (TELEMETRY/STATUS/PONG: 0) | Tidak |
| `log` | Satu baris log teks | 0 | Tidak |
| `status` | `{"device_id","boot_id","state":"online"}`; LWT `"offline"` | 1 | Ya |
| `cmd` | `T`, `S`, `PING` | 1 | Tidak |

Field payload: `simulated:false`, `transport:"mqtt"`, `delivered` dihapus, `boot_id` baru (8 hex acak per boot). Konsumen membuang duplikat dengan (`boot_id`, `seq`); `boot_id` berubah = restart. Log lama (`simulated:true`, `delivered`) tetap sah di web.

## 4. Web, bridge, Node-RED

- `protocol.js` menerima `boot_id`; keranjang mendeteksi restart dari `boot_id`; chip transport menampilkan `mqtt`.
- Pengaturan dashboard: form Wi-Fi (simpan/hapus/daftar) dan akun broker, chip `wifi`/`mqtt`. Aktif hanya untuk sumber Serial. Perintah konfigurasi disensor di konsol, log disk, sesi, dan laporan bug (`WIFI ADD "<ssid>" ••••`). Simulator meniru balasan `WIFI`/`MQTT`/`NET`.
- `bridge.mjs --mqtt`: subscribe `+/event`, `+/log`, `+/status`, ubah menjadi baris Serial, buang duplikat, teruskan lewat WebSocket; perintah dashboard di-publish ke `/cmd`. Akun dari `MQTT_USER`/`MQTT_PASS` atau `web/tools/bridge/mqtt.local.json` (diabaikan git). Bridge mencatat log disk sendiri dan menyediakan `/api/log` untuk Sesi Uji dan laporan bug; bridge menolak perintah konfigurasi dari luar laptop.
- Node-RED: node MQTT In untuk `event`/`log`/`status`, buang duplikat (`boot_id`, `seq`); kredensial dari variabel lingkungan saat deploy. Endpoint HTTP lama tetap sebagai cadangan.

## 5. Prasyarat, tes, risiko

- Prasyarat: port broker dan penerbit sertifikat dicek dari hotspot (jaringan kampus menutup 8883 dan menyadap TLS 443, penerbit `ns4.edge.telkomuniversity.ac.id`); hak akses akun di `smartmarket/#`.
- Tes host: mock Wi-Fi, esp-mqtt, NVS. Skenario konfigurasi, publish/QoS/topik, antrean offline, `/cmd`, status, sensor password, buffer 256. Tes web: kontrak, sensor, adaptor bridge, flow. Uji hardware dari hotspot termasuk noise HX711 saat Wi-Fi aktif.
- Risiko: jaringan kampus, ukuran flash, noise HX711 dari Wi-Fi, password broker lemah dan kredensial di NVS tanpa enkripsi.

## 6. Perubahan sesudah implementasi

Dicatat 14 Desember 2026.

- **Publish lewat task `net_tx`** (`c3bf582`, 12 Des 2026): `esp_mqtt_client_enqueue()` di bagian 2 diganti task FreeRTOS `net_tx` (antrean 16) karena enqueue hanya mengirim sekitar satu pesan per detik dan membuang antrean setelah 30 detik (sesi `ens6`).
- **Topik `cmd` diperluas** (`7b24667`, 14 Des 2026, spec `2026-12-14-dashboard-rfid-daring-design.md`): selain `T`, `S`, `PING`, kini wizard `C`/`X`/massa, `NET`, dan `WIFI LIST/ADD/DEL` (bukan untuk jaringan aktif). `MQTT USER/HOST` tetap hanya dari Serial lokal. Batas panjang perintah `cmd` 40 → 224 byte, dan gema perintah di log disensor.
- **Node-RED** berlangganan `event`, `log`, `status` secara terpisah, bukan `+/+` (`2123aff`, 14 Des 2026).
