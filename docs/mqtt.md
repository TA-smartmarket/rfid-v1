# Kontrak MQTT node sensor troli

Untuk anggota tim yang membaca data sensor (aplikasi, kasir, Node-RED). Spec: [`superpowers/specs/2026-12-12-mqtt-wifi-design.md`](superpowers/specs/2026-12-12-mqtt-wifi-design.md) (12 Des 2026) dan, untuk perluasan topik `cmd`, [`superpowers/specs/2026-12-14-dashboard-rfid-daring-design.md`](superpowers/specs/2026-12-14-dashboard-rfid-daring-design.md) (14 Des 2026). Status uji hanya dicatat di [`status-dan-uji.md`](status-dan-uji.md).

## Broker

- Alamat: `mqtts://103-155-224-184.sslip.io:8883` (TLS). Sertifikat diverifikasi dengan bundel CA bawaan ESP32.
- Akun: diberikan pemegang server; **tidak pernah ditulis di repo**. ESP32 menerimanya dari dashboard (disimpan di NVS).
- Nama host broker adalah domain utama, bukan `nodered.`: sertifikat port 8883 hanya berlaku untuk `103-155-224-184.sslip.io`.
- Klien `client_id` ESP32 = `device_id`. `MQTT HOST` dengan port 1883 tetap memakai TLS.
- Contoh penerima (per 14 Des 2026): dashboard Node-RED `https://nodered.103-155-224-184.sslip.io/dashboard/rfid` (flow `web/nodered/`, berlangganan `+/event`, `+/log`, `+/status`) dan dashboard daring `bridge.mjs --mqtt --server` (alamat rencana `https://rfid.103-155-224-184.sslip.io`; belum di-deploy per 14 Des 2026).
- Jaringan kampus menutup port 8883 dan menyadap TLS (penerbit sertifikat palsu `ns4.edge.telkomuniversity.ac.id`). Pada 14 Des 2026 DNS jaringan tamu kampus juga membelokkan `*.103-155-224-184.sslip.io` ke `10.254.11.34`. Uji dari hotspot atau jaringan lain.

## Topik

Awalan `smartmarket/trolley/<device_id>/`, misalnya `smartmarket/trolley/TROLLEY_SENSOR_01/event`.

| Topik | Arah | Isi | QoS | Retain |
| --- | --- | --- | --- | --- |
| `event` | ESP32 → | Satu payload JSON per pesan (sama dengan baris JSON di Serial) | 1; TELEMETRY, STATUS, PONG: 0 | Tidak |
| `log` | ESP32 → | Satu baris log teks: `[SENSOR] …` tiap detik, `[RFID TERBACA]`, `[CAL OK]`, `[CAL]`/`[CAL DITOLAK]` (umpan balik wizard), `[CMD]` (penolakan perintah jaringan), `[KERANJANG]`, `[WIFI]`, `[MQTT]`, `[NET]` | 0 | Tidak |
| `status` | ESP32 → | `{"device_id":"…","boot_id":"…","state":"online"}`; LWT `"state":"offline"` saat ESP32 putus | 1 | Ya |
| `cmd` | → ESP32 | Satu perintah teks (huruf kecil diterima, maksimal 223 karakter). Lihat bagian "Perintah `cmd`" | 1 | Tidak |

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

## Perintah `cmd`

Berlaku sejak firmware `7b24667` (14 Des 2026). Sebelumnya hanya `T`, `S`, dan `PING`. Perintah `RX <perintah>` di Serial Monitor memakai aturan yang sama untuk uji tanpa broker.

| Perintah | Dari `cmd` | Catatan |
| --- | --- | --- |
| `T`/`TARE`, `S`/`STATUS`/`GET_STATUS`, `PING` | Diterima | `STATUS` dan `PONG` dikirim ke topik `event` |
| `C`, `X`, angka massa (gram) | Diterima | Wizard kalibrasi: mulai, batal, dan massa di langkah 3. Langkah wizard terbaca dari event `CAL_*` |
| `NET`, `WIFI LIST` | Diterima | Jawaban di topik `log` (`[WIFI]`, `[MQTT]`) |
| `WIFI ADD <ssid-hex> [<pass-hex>]`, `WIFI DEL <ssid-hex>` | Diterima, kecuali untuk jaringan yang sedang dipakai | Tanpa password = jaringan terbuka. Jaringan aktif hanya dapat diubah atau dihapus lewat Serial lokal |
| `MQTT USER …`, `MQTT HOST …`, `CAL <gram>`, `H`, `R` | Ditolak | Hanya dari Serial lokal. Penolakan dicatat di topik `log` |

- Perintah 224 karakter atau lebih dibuang dengan log `[MQTT] Perintah dari topik cmd terlalu panjang`.
- Gema perintah di log (`[MQTT] Perintah dari topik cmd: …`) menyensor argumen `WIFI` dan `MQTT`, misalnya `WIFI ADD (argumen disensor)`.
- Isi topik `cmd` sendiri tidak dienkripsi selain oleh TLS: pemegang akun broker dapat membaca password Wi-Fi (hex) yang dikirim lewat topik ini. Hex bukan enkripsi.

## Penerima di server toko

`rfid_bridge.py` di repo `new-app` (`server-toko/`) berlangganan `+/event` dan `+/status`:

- `ITEM_ADDED` dan `ITEM_REMOVED` mengubah keranjang sesi yang sedang aktif di troli. `RFID_SCAN` saja tidak mengubah keranjang.
- `uid` harus sama dengan `PRODUCTS.rfid_tag` di MySQL; tag yang tidak dikenal hanya dicatat.
- Berat (`weight_g`, `delta_g`) disimpan di tabel `sc_weight_events` dengan jam server saat pesan tiba.
- `TROLLEY_SENSOR_01` dipetakan ke `TROLLEY-01`.

## Contoh

```bash
mosquitto_sub -h 103-155-224-184.sslip.io -p 8883 --capath /etc/ssl/certs \
  -u <user> -P <pass> -t 'smartmarket/trolley/+/event' -v
mosquitto_pub -h 103-155-224-184.sslip.io -p 8883 --capath /etc/ssl/certs \
  -u <user> -P <pass> -t 'smartmarket/trolley/TROLLEY_SENSOR_01/cmd' -m S -q 1
```

Dashboard tanpa kabel di laptop: `cd web/tools/bridge && MQTT_USER=… MQTT_PASS=… node bridge.mjs --mqtt`, lalu buka `http://localhost:8787/?ws=auto`. Dashboard daring untuk ponsel (alamat rencana `https://rfid.103-155-224-184.sslip.io`, dengan login): lihat `web/README.md`.
