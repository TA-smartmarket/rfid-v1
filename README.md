# rfid-v1: node sensor RFID + load cell SMART MARKET

Firmware dan alat uji untuk node sensor smart trolley SMART MARKET. Satu ESP32 (DOIT ESP32 DEVKIT V1) membaca UID tag 13,56 MHz lewat modul kompatibel RC522 dan berat lewat load cell + HX711. Firmware memasangkan satu scan tag dengan satu perubahan berat stabil, lalu melaporkan `ITEM_ADDED`, `ITEM_REMOVED`, atau event untuk kasus yang tidak berpasangan.

## Status singkat

- Komunikasi ke ESP32-S3 koordinator **belum diimplementasikan**. TX/RX masih simulasi lewat Serial (`simulated: true`, `delivered: false`). Jalur finalnya UART dua arah, tanpa MQTT.
- Dashboard web dan Node-RED membaca Serial lewat bridge di laptop. Keduanya alat monitoring uji, bukan jalur final.
- Status setiap komponen dan tingkat verifikasinya (diuji di hardware, lulus tes host/Playwright, atau belum diuji) ada di [`docs/status-dan-uji.md`](docs/status-dan-uji.md).

## Struktur

```text
src/main.cpp           firmware ESP32 sensor (satu-satunya sumber kode firmware)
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
| [`docs/firmware.md`](docs/firmware.md) | Aturan pemasangan scan dengan berat, kontrak payload dan event, parameter, transport |
| [`docs/status-dan-uji.md`](docs/status-dan-uji.md) | Status terkini, urutan uji di perangkat, jurnal uji hardware |
| [`docs/CHANGELOG.md`](docs/CHANGELOG.md) | Riwayat perubahan |
| [`docs/arsitektur.md`](docs/arsitektur.md) | Diagram arsitektur dan bagian yang belum diimplementasikan |
| [`web/README.md`](web/README.md) | Dashboard web, bridge, dan Node-RED |
| [`test/host/README.md`](test/host/README.md) | Cakupan dan batasan tes host |
| [`CLAUDE.md`](CLAUDE.md) | Instruksi kerja untuk Claude Code |
