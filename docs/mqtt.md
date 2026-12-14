# Kontrak MQTT node sensor troli

Untuk anggota tim yang membaca data sensor (aplikasi, kasir, Node-RED). Spec: [`superpowers/specs/2026-12-12-mqtt-wifi-design.md`](superpowers/specs/2026-12-12-mqtt-wifi-design.md). Status: ESP32 fisik sudah tersambung ke broker asli (sesi `ens5`, 12 Des 2026) dan Node-RED tim menerima log serta status lewat MQTT (14 Des 2026); rincian di [`status-dan-uji.md`](status-dan-uji.md).

## Broker

- Alamat: `mqtts://103-155-224-184.sslip.io:8883` (TLS). Sertifikat diverifikasi dengan bundel CA bawaan ESP32.
- Akun: diberikan pemegang server; **tidak pernah ditulis di repo**. ESP32 menerimanya dari dashboard (disimpan di NVS).
- Nama host broker adalah domain utama, bukan `nodered.`: sertifikat port 8883 hanya berlaku untuk `103-155-224-184.sslip.io`.
- Contoh penerima: dashboard Node-RED `https://nodered.103-155-224-184.sslip.io/dashboard/sensor` (flow `web/nodered/`).
- Jaringan kampus menutup port 8883 dan menyadap TLS (penerbit sertifikat palsu `ns4.edge.telkomuniversity.ac.id`). Uji dari hotspot atau jaringan lain.

## Topik

Awalan `smartmarket/trolley/<device_id>/`, misalnya `smartmarket/trolley/TROLLEY_SENSOR_01/event`.

| Topik | Arah | Isi | QoS | Retain |
| --- | --- | --- | --- | --- |
| `event` | ESP32 → | Satu payload JSON per pesan (sama dengan baris JSON di Serial) | 1; TELEMETRY, STATUS, PONG: 0 | Tidak |
| `log` | ESP32 → | Satu baris log teks: `[SENSOR] …` tiap detik, `[RFID TERBACA]`, `[CAL OK]`, `[KERANJANG]`, `[WIFI]`, `[MQTT]` | 0 | Tidak |
| `status` | ESP32 → | `{"device_id":"…","boot_id":"…","state":"online"}`; LWT `"state":"offline"` saat ESP32 putus | 1 | Ya |
| `cmd` | → ESP32 | Teks `T` (TARE), `S` (STATUS), atau `PING`; perintah lain ditolak | 1 | Tidak |

## Payload `event`

```json
{"device_id":"TROLLEY_SENSOR_01","boot_id":"1A2B3C4D","seq":42,"uptime_ms":305307,"event":"ITEM_REMOVED","uid":"14C03ECE","weight_g":215.6,"delta_g":-377.8,"match":"weight","stable":true,"calibrated":true,"tared":true,"hx711_online":true,"simulated":false,"transport":"mqtt"}
```

Arti event dan field ada di [`firmware.md`](firmware.md) bagian 4. Aturan untuk konsumen:

- **Buang duplikat** dengan pasangan (`boot_id`, `seq`). QoS 1 dan antrean offline firmware (maksimal 50 event) dapat mengirim pesan yang sama dua kali.
- `boot_id` berubah berarti ESP32 restart; daftar barang di firmware kosong dan TARE wajib diulang.
- `seq` dapat meloncat (TELEMETRY QoS 0 hilang, atau antrean penuh).
- Tidak ada jam kalender; pakai waktu terima. `uptime_ms` hanya waktu sejak boot.
- Isi keranjang disusun dari `ITEM_ADDED` dan `ITEM_REMOVED`; `REMOVAL_SCAN_NEEDED` berarti firmware menunggu scan barang yang diangkat (10 detik).
- `ITEM_REMOVED` dengan `match: "empty"` dikirim saat platform kembali kosong untuk setiap barang yang masih tercatat; hapus barang itu dari keranjang.

## Contoh

```bash
mosquitto_sub -h 103-155-224-184.sslip.io -p 8883 --capath /etc/ssl/certs \
  -u <user> -P <pass> -t 'smartmarket/trolley/+/event' -v
mosquitto_pub -h 103-155-224-184.sslip.io -p 8883 --capath /etc/ssl/certs \
  -u <user> -P <pass> -t 'smartmarket/trolley/TROLLEY_SENSOR_01/cmd' -m S -q 1
```

Dashboard tanpa kabel: `cd web/tools/bridge && MQTT_USER=… MQTT_PASS=… node bridge.mjs --mqtt`, lalu buka `http://localhost:8787/?ws=auto`.
