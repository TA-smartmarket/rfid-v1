# rfid-v1: node sensor RFID + load cell SMART MARKET

Firmware dan alat uji untuk node sensor smart trolley SMART MARKET. Satu ESP32 (DOIT ESP32 DEVKIT V1) membaca UID tag 13,56 MHz lewat modul kompatibel RC522 dan berat lewat load cell + HX711. Firmware memasangkan satu scan tag dengan satu perubahan berat stabil, lalu melaporkan `ITEM_ADDED`, `ITEM_REMOVED`, atau event untuk kasus yang tidak berpasangan.

## Jalur data

- Sejak 12 Desember 2026 ESP32 tersambung Wi-Fi sendiri dan mem-publish payload JSON ke broker MQTT tim (`mqtts://103-155-224-184.sslip.io:8883`, TLS). Kontrak topik untuk tim ada di [`docs/mqtt.md`](docs/mqtt.md). Rencana lama, UART dua arah ke ESP32-S3, sudah digantikan (lihat [`docs/keputusan.md`](docs/keputusan.md)).
- Serial USB tetap dipakai untuk uji, kalibrasi, dan mengisi Wi-Fi serta akun broker dari dashboard.
- Alat monitoring uji: dashboard web 3D (Web Serial, `bridge.mjs`, atau `bridge.mjs --mqtt` tanpa kabel), dashboard Node-RED tim (`https://nodered.103-155-224-184.sslip.io/dashboard/rfid`), dan dashboard daring dengan login (`bridge.mjs --mqtt --server`, sejak 14 Desember 2026).
- Status setiap komponen dan tingkat verifikasinya (diuji di hardware, lulus tes host/Playwright, atau belum diuji) hanya dicatat di [`docs/status-dan-uji.md`](docs/status-dan-uji.md).

## Struktur

```text
src/main.cpp           firmware ESP32 sensor: sensor, pemasangan, perintah, indikator
src/net.cpp, net.h     Wi-Fi, MQTT (esp-mqtt), antrean offline, perintah topik cmd
platformio.ini         board, library, dan kecepatan monitor
test/host/             tes logika firmware di PC dengan mock Arduino/driver
web/                   dashboard troli 3D, monitor sensor, bridge, dan flow Node-RED
docs/                  dokumentasi (lihat daftar di bawah)
tasks/                 rencana implementasi per tanggal (lihat tasks/README.md)
CLAUDE.md              instruksi kerja untuk Claude Code
```

## Perintah

```bash
pio run                        # build firmware
pio run --target upload        # upload ke ESP32
pio device monitor             # Serial Monitor 115200 baud
python test/host/run.py        # tes host firmware (butuh Python dan g++)
cd web && npm test             # unit test web
cd web && node tools/serve.mjs # dashboard di http://localhost:8080
```

Tutup Serial Monitor dan dashboard sebelum upload, karena port COM hanya bisa dipakai satu aplikasi. Bridge untuk banyak layar dan Node-RED dijelaskan di [`web/README.md`](web/README.md).

## Dokumentasi

| File | Isi |
| --- | --- |
| [`docs/panduan-hardware.md`](docs/panduan-hardware.md) | Asumsi perangkat, wiring, upload, kalibrasi, perintah Serial |
| [`docs/firmware.md`](docs/firmware.md) | Aturan pemasangan scan dengan berat, mesin keadaan, kontrak payload dan event, parameter, transport |
| [`docs/mqtt.md`](docs/mqtt.md) | Kontrak topik dan payload MQTT untuk anggota tim |
| [`docs/keputusan.md`](docs/keputusan.md) | Daftar keputusan bertanggal (K-00, K-01, …) beserta alasan dan buktinya |
| [`docs/status-dan-uji.md`](docs/status-dan-uji.md) | Status terkini, urutan uji di perangkat, jurnal uji hardware |
| [`docs/CHANGELOG.md`](docs/CHANGELOG.md) | Riwayat perubahan |
| [`docs/arsitektur.md`](docs/arsitektur.md) | Diagram arsitektur |
| [`docs/superpowers/specs/`](docs/superpowers/specs/) | Spec desain per tanggal |
| [`tasks/README.md`](tasks/README.md) | Rencana implementasi per tanggal |
| [`web/README.md`](web/README.md) | Dashboard web, bridge, dan Node-RED |
| [`test/host/README.md`](test/host/README.md) | Cakupan dan batasan tes host |
| [`CLAUDE.md`](CLAUDE.md) | Instruksi kerja untuk Claude Code |
