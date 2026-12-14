---
paths:
  - "src/main.cpp"
  - "src/net.cpp"
  - "web/js/protocol.js"
  - "web/js/sources/demo.js"
  - "web/js/net-config.js"
  - "web/js/cart.js"
  - "web/tools/bridge/*.mjs"
  - "web/nodered/build-flow.mjs"
---

# Kontrak keluaran Serial: firmware dan web

Web tidak memiliki protokol sendiri. Dashboard, bridge, dan Node-RED membaca baris Serial yang dicetak `src/main.cpp`. Perubahan di satu sisi tanpa sisi lainnya merusak dashboard tanpa memunculkan error build.

## Yang dibaca web

- Baris yang diawali `{` adalah satu payload JSON (field dan event ada di `docs/firmware.md` bagian 4). `validatePayload()` di `web/js/protocol.js` mewajibkan `device_id`, `event`, dan `seq` bilangan bulat ≥ 0; `uid` bernilai null atau hex 2–20 karakter; `weight_g` dan `delta_g` bernilai null atau angka; `match` tidak ada (log lama), null, atau `scan_before`/`scan_after`/`weight`/`empty`; `boot_id` tidak ada (log lama) atau 8 hex; `ITEM_ADDED`/`ITEM_REMOVED` wajib memiliki `uid` dan `delta_g`.
- Nama event dikenali lewat `KNOWN_EVENTS` di `web/js/protocol.js`.
- Perintah: firmware mengubah baris ke huruf besar; inisial `H`/`S`/`T`/`R` dan nama panjangnya (`HELP`, `STATUS`, `TARE`, `RFID`) sama-sama diterima; `C` dan `X` tidak punya nama panjang. Perintah dari jaringan (`RX` dan topik `cmd`) mengikuti aturan `docs/firmware.md` bagian 6.1 (sejak 14 Des 2026). Simulator `demo.js` harus meniru aturan yang sama, termasuk wizard kalibrasi, perintah yang ditolak selama wizard, dan penolakan perintah dari jaringan. Daftar perintah yang diteruskan bridge ke topik `cmd` (`isServerCommand()` di `web/tools/bridge/mqtt-source.mjs`) harus sejalan dengan firmware.
- Baris yang diawali `[SENSOR]` dibaca per field dengan regex: `raw=`, `berat=<kg> kg`, `noise_pp=<kg> kg`, `stabil=ya|tidak`, dan `scan_pending=ya|tidak`. Field `raw` tidak ada saat `menunggu sampel`, dan `berat`/`noise_pp` diganti `berat=belum valid` sebelum TARE (`docs/firmware.md` bagian 4). Berat dicetak dalam kilogram tiga desimal, lalu web mengubahnya ke gram. Regex yang sama disalin di adaptor MQTT Node-RED (`MQTT_ADAPT` di `web/nodered/build-flow.mjs`); salinan itu pernah tertinggal (diperbaiki `9fd187d`).
- Baris yang diawali `SMART MARKET` adalah banner boot dan menandai restart ESP32.
- Log `[CAL OK] Faktor=<angka> counts/g` dibaca untuk mengambil faktor kalibrasi.
- Isi keranjang disusun ulang di web dari `ITEM_ADDED`/`ITEM_REMOVED`. Firmware menyimpan daftar barang (UID dan berat masuk) hanya untuk mencocokkan barang keluar dengan berat cocok; daftar itu tidak dikirim. Pada `REMOVAL_SCAN_NEEDED`, web menghitung kandidat sendiri dengan toleransi yang sama (max(10 g, 4%): `MATCH_TOLERANCE_G`/`MATCH_TOLERANCE_PCT` di firmware, `matchTolerance()` di `web/js/cart.js` dan `demo.js` harus sama). Nilai `match` yang sah: `scan_before`, `scan_after`, `weight`, `empty`. Restart juga dideteksi dari `uptime_ms` yang mundur lebih dari 1 detik; keranjang di web dipertahankan.
- Log `[WIFI]`/`[MQTT]` dibaca `web/js/net-config.js` untuk chip dan daftar jaringan; perintah `WIFI ADD`/`MQTT USER` disensor dengan `redactCommand()` sebelum ditampilkan atau dicatat.
- Payload yang sama juga dikirim ke topik MQTT `event`, dan baris `logLine()` ke topik `log` (`docs/mqtt.md`). `bridge.mjs --mqtt` mengubahnya kembali menjadi baris Serial; flow Node-RED mengubahnya menjadi item yang sama dengan kiriman bridge HTTP. Keduanya membuang duplikat dengan (`boot_id`, `seq`). Gema perintah di log firmware disensor dengan `netRedactCommand()`, ditiru `redactFirmwareCommand()` di `web/js/net-config.js`.
- Baris lain, misalnya `[RFID]`, hanya log untuk manusia.

## Jika format diubah

Mengubah payload JSON, nama event, log `[SENSOR]`, banner `SMART MARKET`, atau log `[CAL OK]` di firmware berarti file berikut ikut diubah:

- `web/js/protocol.js`: parser, `KNOWN_EVENTS`, dan validasi.
- `web/js/sources/demo.js`: simulator harus mencetak format yang sama dengan firmware.
- `web/tools/bridge/nodered.mjs` dan `web/nodered/build-flow.mjs` (lalu jalankan `node build-flow.mjs`), bila field atau event yang diteruskan ke Node-RED berubah.
- Tabel payload dan event di `docs/firmware.md` bagian 4.
- `web/js/console-format.js` (level warna dan detail per event) dan, untuk event wizard `CAL_*`, `web/js/cal-wizard.js`.

Event baru yang perlu berbunyi juga harus masuk tabel `EVENT_INDICATORS` di firmware dan tabel pola di `docs/panduan-hardware.md` bagian 2.4.

Celah yang diketahui: `demo.js` belum memancarkan `RFID_INVALID` dan `RFID_OFFLINE`, meskipun `protocol.js` sudah mengenali keduanya. Kedua event itu tidak pernah muncul di mode demo.

## Setelah mengubah salah satu file

```bash
python test/host/run.py
cd web && npm test
```
