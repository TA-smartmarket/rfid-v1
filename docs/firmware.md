# Logika firmware dan kontrak data

Cara `src/main.cpp` dan `src/net.cpp` memasangkan UID dengan perubahan berat, format payload dan event, parameter filter, serta transport Wi-Fi dan MQTT ke broker tim. Keadaan per 14 Desember 2026. Wiring, kalibrasi, dan perintah Serial ada di [`panduan-hardware.md`](panduan-hardware.md).

## 1. Ruang lingkup

Satu **ESP32 sensor** membaca UID tag melalui RC522 serta berat melalui HX711. Hasil pembacaan dan perubahan berat dikirim sebagai payload JSON ke Serial dan ke broker MQTT tim lewat Wi-Fi (sejak 12 Desember 2026). Aplikasi, kasir, dan Node-RED tim membaca broker itu; kontraknya di [`mqtt.md`](mqtt.md).

Rencana lama (sampai 11 Desember 2026) adalah tautan UART dua arah ke ESP32-S3 koordinator, dengan TX/RX berupa placeholder di Serial. Rencana itu digantikan keputusan tim 12 Desember 2026 (lihat [`keputusan.md`](keputusan.md) K-00 dan K-12). Perintah `RX <perintah>` di Serial Monitor kini meniru perintah dari topik `cmd` untuk uji tanpa broker.

| Bagian | Implementasi sekarang |
| --- | --- |
| Pembacaan RFID | UID tag kompatibel RC522 melalui SPI |
| Pembacaan load cell | Sampel HX711 channel A, gain 128 |
| Kalibrasi dan nol berat | Wizard kalibrasi `C` (bagian 3.1), `T`/`TARE`, `CAL <gram>`, dan tombol GPIO25 |
| Filter berat | Median-3 pembuang glitch, rata-rata 10 sampel, pemeriksaan kestabilan, kompensasi drift lambat, dan auto-zero |
| Pemasangan UID dengan perubahan berat | Masuk: scan lalu kenaikan berat. Keluar: penurunan berat dicocokkan dengan daftar barang di troli (berat cocok); scan susulan bila ambigu (bagian 3.2) |
| TX | Cetak payload JSON ke Serial dan kirim ke broker MQTT tim lewat Wi-Fi (`src/net.cpp`, bagian 6) |
| RX | Topik MQTT `cmd`, atau `RX ...` di Serial Monitor dengan aturan yang sama (bagian 6.1). Sejak 14 Des 2026: `T`, `S`, `PING`, wizard `C`/`X`/massa, `NET`, `WIFI LIST/ADD/DEL` |
| Tampilan isi troli | Dashboard web 3D `web/` lewat Web Serial, demo, bridge WebSocket, atau `bridge.mjs --mqtt` (tanpa kabel); dashboard Node-RED lewat MQTT In atau bridge `--nodered` (lihat `web/README.md`) |
| Nama produk, harga | Di luar lingkup node sensor (master produk dikelola anggota tim lain). Untuk uji, dashboard hanya memakai katalog lokal di browser |
| Database, backend, aplikasi | Dikerjakan anggota tim lain; node sensor hanya mem-publish ke broker |

Sejak 12 Desember 2026 node memakai Wi-Fi dan MQTT (keputusan tim, menggantikan rencana UART ke ESP32-S3). Payload berisi `simulated: false` dan `transport: "mqtt"`; bukti sampai di broker adalah ACK QoS 1 yang dicatat sebagai log `[MQTT] Terkirim seq=N`, bukan field di payload. Kontrak topik untuk tim ada di [`mqtt.md`](mqtt.md).

## 2. Struktur program

Kode memakai satu loop dengan layanan sensor, perintah, jaringan, dan output periodik. Di luar loop ada dua task FreeRTOS milik modul jaringan: task esp-mqtt (menerima event broker dan hanya mengantrekannya) dan task `net_tx` (mem-publish dari antrean). HX711 dibaca satu sampel ketika `is_ready()`; jendela rata-rata dibentuk di program, sehingga tidak menunggu sepuluh konversi sekaligus. Ini bukan jaminan hard real-time: pembacaan SPI, pengambilan satu sampel, dan pencetakan serial tetap memerlukan waktu.

Urutan layanan di `loop()`:

1. `serviceIndicators()`: pola LED/buzzer per event dan status kedip.
2. `serviceHx711()`: satu sampel HX711, cek saturasi, median-3, jendela rata-rata, dan kestabilan.
3. `serviceCalWizard()`: langkah otomatis wizard kalibrasi (bagian 3.1) dan timeout 60 detik per langkah.
4. `serviceWeightEvents()`: timeout scan dan `WAIT_TAG`, berat acuan, event perubahan berat (termasuk pencocokan barang keluar), pengosongan daftar barang saat platform kosong, dan kompensasi drift. Dijalankan sebelum scan baru agar perubahan lama dilaporkan lebih dulu. Tidak berjalan selama wizard aktif.
5. `serviceSerial()`: perintah Serial dan RX simulasi. Baris dipangkas dan diubah ke huruf besar sebelum diproses.
6. `netService(onNetCommand)`: Wi-Fi tanpa blokir, event esp-mqtt (tersambung, putus, ACK), perintah dari topik `cmd`, dan pengosongan antrean offline (bagian 6).
7. `serviceTareButton()`: tombol GPIO25 (klik pendek = TARE, tahan 2 detik = wizard).
8. `serviceRfidHealth()`: cek koneksi RC522 setiap 2 detik.
9. `serviceRfid()`: polling tag, validasi UID, scan susulan untuk `WAIT_TAG`, dan scan konfirmasi.
10. `servicePeriodicOutput()`: log `[SENSOR]` tiap detik dan `TELEMETRY` tiap 5 detik. Formatnya ada di bagian 4, "Format log `[SENSOR]`".

## 3. Kalibrasi dan menentukan barang masuk atau keluar

### 3.1 Wizard kalibrasi

Desain lengkap ada di `docs/superpowers/specs/2026-12-11-kalibrasi-wizard-design.md`; langkah pemakaian ada di [`panduan-hardware.md`](panduan-hardware.md) bagian 4.1.

```text
IDLE --C / tahan tombol 2 dtk--> KOSONG --raw diam 0,7 dtk--> BEBAN --raw berubah jelas dan diam--> MASSA --angka valid--> IDLE
                                    \____________ X, 60 dtk tanpa kemajuan, gangguan HX711 ____________/  -> CAL_ABORTED
```

- **Syarat mulai:** tidak ada scan menunggu, HX711 online dan tidak saturasi, jendela 10 sampel penuh. Bila tidak terpenuhi: log `[CAL DITOLAK]` dan pola peringatan, tanpa event.
- **Saat mulai:** offset dan status `tared` disimpan sebagai cadangan, lalu `tared = false`; berat tidak valid selama wizard.
- **Kriteria diam:** `rawRange / |faktor| ≤ STABLE_BAND_G` bila faktor lama ada, selain itu `rawRange ≤ CAL_RAW_QUIET_COUNTS`; harus terpenuhi selama `STABLE_HOLD_MS`.
- **Beban terdeteksi:** `|rawMean − nol| ≥ max(10 × rawRange, CAL_LOAD_MIN_COUNTS)` dan diam.
- **Massa:** angka finite ≥ `CAL_MIN_MASS_G`. `faktor = (raw beban − nol) / massa`, divalidasi seperti `CAL <gram>`. Berhasil: faktor disimpan ke NVS, `rawOffset = nol`, `tared = true`.
- **Selama wizard:** tanpa event berat, drift, maupun auto-zero; scan mendapat `RFID_SCAN_UNVERIFIED`; `T`, `C`, `CAL`, dan `RX T` ditolak; tombol GPIO25 diabaikan.
- **Batal:** `X`, timeout, atau faktor tidak valid memulihkan offset dan `tared`; `HX711_TIMEOUT`/`HX711_SATURATION` membatalkan tanpa pemulihan karena sensor memang perlu nol ulang.
- **Setelah kalibrasi atau batal (`calLoadOnPlatform`):** perubahan berat tanpa scan diserap ke berat acuan tanpa event sampai platform kembali kosong (|berat| < 20 g), agar mengangkat beban acuan tidak memicu `WEIGHT_CHANGED_UNPAIRED`. Scan yang menunggu tetap dipasangkan seperti biasa. Penanda ini juga hilang saat TARE.

### 3.2 Barang masuk atau keluar

Reader RC522 berada di luar troli, sehingga tag hanya dapat discan saat barang dipegang. Karena itu urutan scan mengikuti arah barang: barang masuk discan **sebelum** diletakkan, sedangkan barang keluar diangkat lebih dulu dan **boleh tidak discan**.

**Barang masuk**

1. Tunggu pembacaan berat valid dan `stabil=ya`.
2. Dekatkan **satu tag** ke reader sampai muncul `RFID_SCAN`.
3. Dalam 10 detik, letakkan barang itu, lepas tangan, dan tunggu berat stabil.
4. Berat naik minimal 20 g menghasilkan `ITEM_ADDED` (`match: "scan_before"`). UID dan beratnya disimpan di daftar barang firmware.

**Barang keluar**

Angkat barang dan tunggu berat stabil. Firmware mencari **kandidat**, yaitu entri daftar yang memenuhi |penurunan berat − berat saat masuk| ≤ max(10 g, 4% berat masuk) (`MATCH_TOLERANCE_G`, `MATCH_TOLERANCE_PCT`). Entri beban tanpa tag (lihat di bawah) ikut menjadi kandidat.

| Kandidat | Keluaran |
| --- | --- |
| Tepat satu | `ITEM_REMOVED` dengan UID kandidat dan `match: "weight"` (berat cocok); pola keluar biasa |
| Dua atau lebih | `REMOVAL_SCAN_NEEDED` dan pola "minta scan" (dua bip sedang). Firmware masuk state `WAIT_TAG` selama 10 detik; tempelkan barang yang masih dipegang ke reader |
| Tidak ada | `WEIGHT_CHANGED_UNPAIRED` (alarm), misalnya dua barang diangkat bersamaan |
| Hanya beban tanpa tag | `WEIGHT_CHANGED_UNPAIRED`; entri beban tanpa tag dihapus, barang bertag tidak dikeluarkan |

Selama `WAIT_TAG`:

- scan UID kandidat menghasilkan `ITEM_REMOVED` dengan `match: "scan_after"`, tanpa `RFID_SCAN`;
- scan UID lain, perubahan berat baru minimal 20 g, atau 10 detik tanpa scan menutup penurunan itu sebagai `WEIGHT_CHANGED_UNPAIRED` dengan `delta_g` yang sama. Scan UID lain kemudian diproses sebagai scan biasa (misalnya barang baru yang hendak dimasukkan);
- TARE dan wizard kalibrasi ditolak, koreksi drift dihentikan, dan gangguan HX711 membatalkan `WAIT_TAG` tanpa event tambahan.

Scan sebelum mengangkat barang tetap diterima: scan lalu penurunan berat minimal 20 g dalam 10 detik menghasilkan `ITEM_REMOVED` dengan `match: "scan_before"`.

Scan UID yang baru keluar lewat berat cocok, dalam 10 detik, dianggap **konfirmasi**: tidak mengirim `RFID_SCAN`, tidak memulai penantian berat, dan hanya berbunyi satu tik. Konfirmasi berlaku sekali per barang.

```mermaid
flowchart TD
    A["Berat berubah stabil >= 20 g"] --> B{"Scan menunggu?"}
    B -->|"Ya, berat naik"| C["ITEM_ADDED (scan_before)"]
    B -->|"Ya, berat turun"| D["ITEM_REMOVED (scan_before)"]
    B -->|"Tidak, berat naik"| U["WEIGHT_CHANGED_UNPAIRED"]
    B -->|"Tidak, berat turun"| E{"Kandidat berat cocok"}
    E -->|"1"| F["ITEM_REMOVED (weight)"]
    E -->|"0"| U
    E -->|">= 2"| G["REMOVAL_SCAN_NEEDED, WAIT_TAG 10 dtk"]
    G -->|"Scan kandidat"| H["ITEM_REMOVED (scan_after)"]
    G -->|"UID lain, berat berubah, atau 10 dtk"| U
```

**Mesin keadaan pemasangan.** Firmware punya tiga keadaan pemasangan dan beberapa jendela bertimer. Keadaan dibaca dari `pending.active` (WAIT_WEIGHT) dan `removalWait.active` (WAIT_TAG) di `src/main.cpp`; perilakunya diuji tes host `transactions`, `unpaired`, `busy_timeout`, `remove_*`, `wait_tag_*`, `loose_load`, `readd_after_confirm`, dan `empty_sweep`. "Perubahan" berarti perubahan berat stabil minimal 20 g.

| Keadaan | Masukan | Keluaran | Keadaan berikut |
| --- | --- | --- | --- |
| IDLE | Scan UID sah, berat siap | `RFID_SCAN` | WAIT_WEIGHT (10 detik) |
| IDLE | Scan UID tidak sah / berat belum siap | `RFID_INVALID` / `RFID_SCAN_UNVERIFIED` | IDLE |
| IDLE | Kenaikan tanpa scan | `WEIGHT_CHANGED_UNPAIRED`; dicatat sebagai beban tanpa tag | IDLE |
| IDLE | Penurunan, tepat satu kandidat | `ITEM_REMOVED` (`weight`) | IDLE; jendela konfirmasi 10 detik (`recentAuto`) |
| IDLE | Penurunan, dua kandidat atau lebih | `REMOVAL_SCAN_NEEDED` | WAIT_TAG (10 detik) |
| IDLE | Penurunan tanpa kandidat | `WEIGHT_CHANGED_UNPAIRED` | IDLE |
| IDLE | Platform kosong, barang bertag masih tercatat | `ITEM_REMOVED` (`empty`) per barang | IDLE |
| WAIT_WEIGHT | Kenaikan / penurunan | `ITEM_ADDED` / `ITEM_REMOVED` (`scan_before`) | IDLE |
| WAIT_WEIGHT | Scan lain | `RFID_BUSY` | WAIT_WEIGHT |
| WAIT_WEIGHT | 10 detik tanpa perubahan | `TAG_TIMEOUT` | IDLE |
| WAIT_TAG | Scan UID kandidat | `ITEM_REMOVED` (`scan_after`) | IDLE |
| WAIT_TAG | Scan UID bukan kandidat | `WEIGHT_CHANGED_UNPAIRED` untuk penurunan, lalu `RFID_SCAN` | WAIT_WEIGHT |
| WAIT_TAG | Perubahan berat baru | `WEIGHT_CHANGED_UNPAIRED` untuk penurunan lama; perubahan baru diproses seperti di IDLE | IDLE |
| WAIT_TAG | 10 detik tanpa scan kandidat | `WEIGHT_CHANGED_UNPAIRED` (atau beban tanpa tag dianggap keluar, lihat di bawah) | IDLE |
| WAIT_TAG | `T`, `C`, `CAL` | Ditolak | WAIT_TAG |
| WAIT_TAG / WAIT_WEIGHT | `HX711_TIMEOUT` atau saturasi | Event gangguan; tunggu dibatalkan | IDLE |

Jendela tambahan: setelah `ITEM_REMOVED` (`weight`), scan UID yang sama dalam 10 detik menjadi konfirmasi tanpa event `RFID_SCAN`; setelah konfirmasi itu, barang yang sama dimasukkan lagi dalam 10 detik menjadi `ITEM_ADDED` (`reAdd`). Selama wizard kalibrasi berjalan, pemasangan berhenti dan scan menjadi `RFID_SCAN_UNVERIFIED`.

**Daftar barang firmware.** Daftar di RAM (maksimal 32 entri, `CART_MAX`) hanya dipakai untuk mencocokkan barang keluar; isi keranjang lengkap tetap disusun konsumen (dashboard atau aplikasi) dari event. Kenaikan berat tanpa scan dicatat sebagai entri **beban tanpa tag** (uid kosong, tampil `tanpa-tag`), sehingga barang yang masuk tanpa scan lalu diangkat tidak mengeluarkan barang bertag yang beratnya mirip (kejadian sesi uji `ens6`). Bila salah satu kandidat `WAIT_TAG` adalah beban tanpa tag dan tidak ada scan kandidat, entri itu yang dianggap keluar. Daftar dikosongkan saat boot, TARE, dan langkah kosong wizard kalibrasi (`CAL_ZERO_OK`). Saat platform kembali kosong (berat stabil di bawah 20 g) dan daftar masih berisi barang bertag, setiap barang itu dikirim sebagai `ITEM_REMOVED` dengan `match: "empty"` (`delta_g` = minus berat saat masuk) agar keranjang konsumen tidak menyisakan barang yang gagal dicocokkan. UID yang masuk dua kali memperbarui beratnya; barang ke-33 tidak disimpan sehingga keluarnya tanpa scan menjadi `WEIGHT_CHANGED_UNPAIRED`. Perintah `S` mencetak isi daftar, misalnya `[KERANJANG] 2 barang: 64F140CE 85.4 g, D4B83ECE 135.0 g`.

Sebelum dipasangkan, UID divalidasi. UID dengan panjang selain 4/7/10 byte, berisi 00 atau FF semua, atau berupa UID acak (4 byte berawalan `08`, misalnya dari HP) menghasilkan `RFID_INVALID`. UID tersebut tidak menjadi scan aktif, termasuk saat ada scan lain yang sedang menunggu.

Kode menahan satu UID yang sedang menunggu perubahan berat. Scan tag lain saat itu menghasilkan `RFID_BUSY` dan tidak mengganti UID pertama. `PICC_HaltA()` serta jeda UID 1,2 detik membantu mengurangi pembacaan ulang; angkat tag dari area reader sebelum scan berikutnya.

**Batasan.**

- Dua barang dengan berat masuk yang selisihnya tidak lebih dari jumlah toleransi keduanya (20 g untuk barang di bawah 250 g) dapat menjadi kandidat bersama, sehingga keluarnya memerlukan scan.
- Toleransi max(10 g, 4% berat masuk) gagal secara aman: penurunan yang menyimpang lebih dari toleransi menjadi `WEIGHT_CHANGED_UNPAIRED`, bukan barang lain yang dikeluarkan. Toleransi untuk barang ≥ 250 g (di atas 10 g) belum diuji di hardware per 14 Des 2026.
- Dua barang yang diangkat bersamaan tidak dicocokkan.
- Barang di bawah 20 g tidak terdeteksi.
- Barang yang keluar otomatis lalu dimasukkan kembali dalam 10 detik: scan-nya dianggap konfirmasi, lalu kenaikan berat yang cocok dengan barang itu dicatat `ITEM_ADDED` (log `(dimasukkan lagi)`). Bila beratnya tidak cocok, kenaikan menjadi `WEIGHT_CHANGED_UNPAIRED`.
- Gerakan cepat membuat penimbangan kurang akurat: pada `ens6` selisih masuk/keluar mencapai 9–13 g, sehingga toleransi dinaikkan menjadi max(10 g, 4%). Barang yang tetap tidak cocok baru dibersihkan saat platform kosong (`match: "empty"`).
- Daftar barang hilang saat restart. Karena TARE wajib di platform kosong setiap boot, keadaan ini konsisten dengan prosedur, tetapi keranjang di dashboard tetap dipertahankan dan dapat berbeda sampai dibersihkan.
- Kode tidak mencocokkan berat nominal tiap produk dan tidak memastikan tag dan barang yang dibebankan adalah objek yang sama. Ikuti satu barang per scan.

## 4. Contoh output dan kontrak data

Contoh berikut ilustratif; UID, urutan, waktu, dan berat akan mengikuti perangkatmu.

```text
*** [RFID TERBACA] UID=04AB12CD ***
{"device_id":"TROLLEY_SENSOR_01","boot_id":"1A2B3C4D","seq":1,"uptime_ms":12000,"event":"RFID_SCAN","uid":"04AB12CD","weight_g":0.0,"delta_g":null,"match":null,"stable":true,"calibrated":true,"tared":true,"hx711_online":true,"simulated":false,"transport":"mqtt"}
[RFID] Masukkan/keluarkan barang dalam 10 detik; satu barang saja.
[MQTT] Terkirim seq=1
```

`[MQTT] Terkirim seq=N` muncul hanya di Serial setelah broker mengirim ACK QoS 1; saat broker putus, payload penting masuk antrean offline. Contoh output sebelum 12 Desember 2026 memuat baris `[TX-SIMULASI]` dan field `delivered`; keduanya sudah tidak ada.

Setelah barang 250 g dimasukkan dan pembacaan stabil:

```json
{
  "device_id": "TROLLEY_SENSOR_01",
  "boot_id": "1A2B3C4D",
  "seq": 2,
  "uptime_ms": 15000,
  "event": "ITEM_ADDED",
  "uid": "04AB12CD",
  "weight_g": 250.0,
  "delta_g": 250.0,
  "match": "scan_before",
  "stable": true,
  "calibrated": true,
  "tared": true,
  "hx711_online": true,
  "simulated": false,
  "transport": "mqtt"
}
```

| Field | Makna |
| --- | --- |
| `device_id` | Identitas node sensor; ubah konstanta jika ada beberapa troli |
| `seq` | Urutan payload sejak boot, bukan bukti terkirim |
| `uptime_ms` | Waktu sejak boot menurut `millis()`, bukan waktu kalender; berputar kembali pada batas uint32 |
| `event` | Jenis pembacaan atau perubahan yang dilaporkan |
| `uid` | String hex dari UID; `null` jika tidak terpasangkan dengan tag |
| `weight_g` | Berat total barang di atas platform setelah TARE; `null` bila belum valid |
| `delta_g` | Selisih dari berat acuan untuk event perubahan, bukan berat nominal dari database; `null` untuk event lain |
| `match` | Cara pemasangan: `"scan_before"` untuk `ITEM_ADDED` dan barang keluar yang discan dulu, `"weight"` untuk barang keluar dengan berat cocok, `"scan_after"` untuk scan susulan setelah `REMOVAL_SCAN_NEEDED`, `"empty"` untuk barang yang disapu saat platform kosong; `null` untuk event lain. Log lama tanpa field ini tetap sah |
| `stable` | Jendela sampel memenuhi ambang dan waktu kestabilan |
| `calibrated` / `tared` | Status faktor kalibrasi dan nol platform |
| `hx711_online` | Sampel HX711 masih diterima menurut timeout program |
| `boot_id` | 8 karakter hex acak per boot. Konsumen membuang duplikat dengan (`boot_id`, `seq`); `boot_id` berubah = restart |
| `simulated` | `false` sejak transport MQTT; log lama berisi `true` |
| `transport` | `mqtt`; log lama berisi `serial_placeholder`. Field `delivered` dihapus 12 Desember 2026 |

| Event | Arti |
| --- | --- |
| `RFID_SCAN` | UID diterima dan menunggu perubahan berat. Tidak dikirim untuk scan susulan `WAIT_TAG` maupun scan konfirmasi |
| `RFID_SCAN_UNVERIFIED` | UID terbaca, tetapi pembacaan berat belum siap dipasangkan |
| `RFID_BUSY` | Scan berikutnya ditolak karena scan pertama belum selesai |
| `RFID_INVALID` | UID ditolak sebagai identitas barang: panjang bukan 4/7/10 byte, berisi 00/FF semua, atau UID acak berawalan `08`. Alasannya dicetak di log `[RFID]` |
| `RFID_OFFLINE` | Cek berkala 2 detik gagal: `VersionReg` 0x00/0xFF atau tes tulis-baca SPI gagal. Dilaporkan sekali; reader diinisialisasi ulang otomatis saat merespons lagi. Scan yang sedang menunggu tidak dibatalkan |
| `ITEM_ADDED` | Scan aktif diikuti kenaikan berat stabil sesuai ambang |
| `ITEM_REMOVED` | Barang keluar: scan aktif lalu penurunan berat (`scan_before`), penurunan berat dengan tepat satu kandidat (`weight`), scan kandidat selama `WAIT_TAG` (`scan_after`), atau platform kembali kosong sementara barang bertag masih tercatat (`empty`, satu event per barang, `delta_g` = minus berat saat masuk) |
| `REMOVAL_SCAN_NEEDED` | Penurunan berat cocok dengan dua barang atau lebih; `uid` null, `delta_g` berisi penurunan. Firmware menunggu scan barang yang diangkat selama 10 detik (`WAIT_TAG`). Daftar kandidat tidak dikirim; konsumen menghitungnya dari keranjang |
| `WEIGHT_CHANGED_UNPAIRED` | Kenaikan berat tanpa scan, penurunan berat tanpa kandidat, atau `WAIT_TAG` yang berakhir tanpa scan kandidat |
| `TAG_TIMEOUT` | Scan dibatalkan karena batas 10 detik terlewati |
| `HX711_TIMEOUT` | Tidak ada sampel baru selama lebih dari 1,5 detik; TARE dibatalkan dan perlu diulang |
| `HX711_SATURATION` | Raw mencapai batas ADC pada 3 sampel berturut-turut; berat tidak valid, scan dibatalkan, periksa wiring/beban. Dilaporkan sekali per kejadian; dianggap pulih setelah 10 sampel normal berturut-turut, lalu TARE ulang |
| `TELEMETRY` | Snapshot otomatis setiap 5 detik, termasuk saat sensor belum siap |
| `STATUS` / `PONG` | Respons terhadap `S`/`PING` dari Serial, `RX`, atau topik `cmd`. Dikirim QoS 0 |
| `TARE_OK` / `CALIBRATION_OK` | Perintah selesai; tunggu jendela baru terisi sebelum scan. `CALIBRATION_OK` dihasilkan wizard maupun `CAL <gram>` |
| `CAL_STARTED` | Wizard kalibrasi dimulai; langkah 1 (kosongkan platform). `weight_g` bernilai `null` selama wizard |
| `CAL_ZERO_OK` | Titik nol tersimpan; langkah 2 (taruh beban acuan) |
| `CAL_LOAD_OK` | Raw berbeban tersimpan; langkah 3 (ketik massa dalam gram) |
| `CAL_ABORTED` | Wizard batal; alasan di log `[CAL] Dibatalkan: ...`. Faktor lama tetap dipakai |

Satu baris JSON adalah satu payload. Baris log tidak boleh dicampur ke dalam payload.

### Format log `[SENSOR]`

Dicetak tiap detik (`LOG_INTERVAL_MS`) ke Serial dan ke topik MQTT `log`. Dashboard web, `bridge.mjs --mqtt`, dan Node-RED mengurai baris ini, jadi formatnya adalah bagian kontrak (`web/js/protocol.js` `parseSensorLine()`):

```text
[SENSOR] raw=227589, sampel=10/10, berat=0.174 kg, noise_pp=0.002 kg, stabil=ya, scan_pending=tidak
[SENSOR] raw=315925, sampel=10/10, berat=belum valid, stabil=tidak, scan_pending=tidak
[SENSOR] menunggu sampel, berat=belum valid, stabil=tidak, scan_pending=tidak
```

Varian kedua muncul sebelum TARE atau selama wizard (tanpa `noise_pp`). Varian ketiga muncul sebelum jendela sampel pertama terisi (tanpa `raw`). Pada 14 Des 2026 adaptor MQTT Node-RED terbukti membuang varian kedua karena hanya mengenal varian pertama (diperbaiki di `9fd187d`).

## 5. Parameter yang dapat disesuaikan

| Konstanta | Awal | Pengaruh |
| --- | --- | --- |
| `WINDOW_SIZE` | 10 sampel | Lebih besar memberi rata-rata lebih halus dan respons lebih lambat |
| `STABLE_BAND_G` | 5 g | Selisih maksimum-minimum sampel yang masih dianggap diam |
| `STABLE_HOLD_MS` | 700 ms | Lamanya jendela harus memenuhi ambang kestabilan |
| `CHANGE_THRESHOLD_G` | 20 g | Delta minimum yang menghasilkan event masuk/keluar |
| `MATCH_TOLERANCE_G` / `MATCH_TOLERANCE_PCT` | 10 g / 4% | Toleransi berat cocok = max(10 g, 4% berat masuk). Dinaikkan dari 10 g tetap setelah uji cepat `ens6` (keputusan pemilik); belum diuji dengan barang berat |
| `CART_MAX` | 32 barang | Kapasitas daftar barang di RAM untuk pencocokan barang keluar |
| `TAG_TIMEOUT_MS` | 10.000 ms | Batas menunggu perubahan setelah scan; juga batas `WAIT_TAG` dan jendela scan konfirmasi |
| `HX_TIMEOUT_MS` | 1.500 ms | Batas tidak ada sampel baru |
| `RFID_COOLDOWN_MS` | 1.200 ms | Mengurangi scan ulang UID yang sama dalam waktu dekat |
| `RFID_HEALTH_MS` | 2.000 ms | Interval cek koneksi RC522 dan status antena |
| `CAL_HOLD_MS` | 2.000 ms | Lama tombol ditahan untuk memulai wizard; lebih singkat = TARE saat dilepas |
| `CAL_STEP_TIMEOUT_MS` | 60.000 ms | Wizard batal bila satu langkah tidak maju |
| `CAL_RAW_QUIET_COUNTS` | 2.500 counts | Kriteria diam wizard bila faktor belum ada. Nilai awal dari noise diam 1–3 g pada faktor −480 s.d. −570 counts/g (uji Oktober); belum diukur ulang |
| `CAL_LOAD_MIN_COUNTS` | 25.000 counts | Perubahan raw minimum agar beban acuan terdeteksi (sekitar 50 g pada faktor Oktober); belum diukur ulang |
| `CAL_MIN_MASS_G` | 10 g | Massa acuan minimum; menolak salah satuan seperti `0.207` |
| `BUTTON_DEBOUNCE_MS` | 30 ms | Pembacaan tombol harus stabil selama ini sebelum dianggap berubah |
| `LOG_INTERVAL_MS` | 1.000 ms | Interval log sensor agar Serial Monitor terbaca |
| `TX_INTERVAL_MS` | 5.000 ms | Interval telemetry simulasi |
| `SATURATION_CONFIRM` | 3 sampel | Jumlah sampel jenuh berturut-turut sebelum saturasi dianggap nyata |
| `DRIFT_TRACK_G_PER_S` | 1 g/detik | Laju maksimum koreksi berat acuan dan auto-zero |
| `AUTO_ZERO_BAND_G` | 10 g | Batas berat yang dianggap platform kosong untuk auto-zero |
| `DRIFT_TRACK_MAX_DT_MS` | 100 ms | Batas selang waktu per langkah koreksi drift |

Angka 5 g dan 20 g adalah **nilai awal untuk tuning**, bukan akurasi yang dijamin. Ukur noise saat troli diam dan saat digunakan. Barang lebih ringan daripada ambang tidak memicu event. Sejak pembaruan 27 Oktober 2026, perubahan kecil di bawah ambang diserap ke berat acuan secara perlahan (bagian 5.1), sehingga tidak lagi terkumpul menjadi event.

Pada HX711 10 sampel/detik, jendela 10 sampel memerlukan sekitar satu detik untuk mengganti isi sepenuhnya, lalu ditambah pemeriksaan kestabilan. Karena itu beri waktu sekitar dua detik sesudah perubahan beban; kondisi mekanik dapat membutuhkan lebih lama. Gerakan troli dan sentuhan tangan dapat membuat pembacaan tidak stabil.

### 5.1 Filter glitch, kompensasi drift, dan auto-zero

Ketiga mekanisme ini ditambahkan setelah uji hardware menunjukkan sampel glitch dan drift titik nol ([`status-dan-uji.md`](status-dan-uji.md) bagian 3.1). Urutan pengolahan setiap sampel HX711:

```text
raw HX711
  -> cek saturasi (3 sampel jenuh berturut-turut = saturasi nyata)
  -> median-3 (nilai tengah dari 3 sampel terakhir)
  -> jendela rata-rata 10 sampel + pemeriksaan kestabilan
  -> berat_g = (rata-rata - offset_raw) / faktor
  -> deteksi event (ambang 20 g) atau koreksi drift (di bawah ambang)
```

**1. Filter median-3 dan konfirmasi saturasi.** Setiap sampel baru dibandingkan dengan dua sampel sebelumnya, lalu nilai tengahnya yang masuk ke jendela rata-rata. Satu sampel salah baca tidak memengaruhi rata-rata; perubahan beban yang nyata hanya tertunda satu sampel (±0,1 detik). Sampel bernilai batas ADC (±8.388.607) baru dianggap saturasi setelah 3 sampel berturut-turut. Satu atau dua sampel jenuh dibuang tanpa membatalkan TARE. Setelah saturasi, sensor dianggap pulih jika 10 sampel normal berturut-turut diterima, sehingga sinyal yang berganti-ganti antara jenuh dan normal tidak membanjiri log.

**2. Kompensasi drift pada berat acuan (`trackDrift()`).** Saat berat stabil, tidak ada scan yang menunggu, dan selisih terhadap berat acuan di bawah 20 g, berat acuan (`baselineG`) digeser mendekati berat terbaca dengan laju maksimum 1 g/detik. Drift yang lambat terserap; barang yang dimasukkan atau dikeluarkan mengubah berat jauh lebih cepat sehingga tetap terdeteksi sebagai event. Selama scan menunggu (maksimal 10 detik), koreksi dihentikan agar acuan scan tidak berubah.

**3. Auto-zero.** Jika berat terbaca dan berat acuan sama-sama berada dalam ±10 g (platform praktis kosong), offset TARE (`rawOffset`) digeser perlahan agar berat kembali ke 0 g, juga dengan laju maksimum 1 g/detik. Berat acuan digeser dengan jumlah yang sama sehingga selisih yang dipakai untuk deteksi event tidak berubah.

```text
langkah_maks = 1 g/detik x selang_waktu (maks. 0,1 detik)
baseline_g  += batasi(berat_g - baseline_g, ±langkah_maks)
jika |berat_g| <= 10 g dan |baseline_g| <= 10 g:
    langkah_nol  = batasi(berat_g, ±langkah_maks)
    offset_raw  += langkah_nol x faktor
    berat_g     -= langkah_nol
    baseline_g  -= langkah_nol
```

**Batasan:**

- Barang yang lebih ringan dari 20 g terserap ke berat acuan dalam beberapa detik. Beberapa barang ringan yang dimasukkan terpisah juga tidak terkumpul menjadi satu event.
- Perubahan beban yang lebih lambat dari 1 g/detik dianggap drift dan tidak menghasilkan event.
- Auto-zero dapat menolkan benda di bawah 10 g yang dibiarkan di platform kosong.
- Dua sampel glitch berturut-turut tidak dapat dibuang oleh median-3.
- Filter tidak memperbaiki penyebab fisik drift. Lindungi load cell dari aliran udara dan pastikan pemasangan mekanik kokoh.

## 6. Transport: Wi-Fi dan MQTT

Spec: `docs/superpowers/specs/2026-12-12-mqtt-wifi-design.md` (12 Des 2026), diperluas oleh `docs/superpowers/specs/2026-12-14-dashboard-rfid-daring-design.md` (14 Des 2026). Kontrak topik untuk tim: [`mqtt.md`](mqtt.md). Status uji: [`status-dan-uji.md`](status-dan-uji.md).

- **`src/net.cpp`** menangani Wi-Fi dan esp-mqtt (bawaan core ESP32 2.0.17). Wi-Fi tidak memblokir loop: pindai async, sambung ke jaringan tersimpan dengan sinyal terkuat, coba ulang tiap 10 detik. Sejak 14 Des 2026 jaringan yang gagal menyambung dalam 15 detik (misalnya password salah) dilewati selama 60 detik (`NET_WIFI_FAIL_COOLDOWN_MS`) sehingga jaringan tersimpan berikutnya dicoba; bila semua kandidat sedang dilewati, yang terkuat tetap dicoba. Sebelumnya ESP32 terus mengulang jaringan terkuat walau password-nya salah. esp-mqtt berjalan di task sendiri ke `mqtts://103-155-224-184.sslip.io:8883`, memverifikasi sertifikat dengan bundel CA bawaan, dan memasang LWT di topik `status`. Handler esp-mqtt hanya mengantrekan event; pemrosesan terjadi di loop.
- **`sendToServer()`** memanggil `playEventIndicator()` lebih dulu, mencetak JSON ke Serial, lalu `netPublishEvent()` menyerahkan payload ke task `net_tx` (antrean 16 pesan) yang memanggil `esp_mqtt_client_publish()`. Loop sensor tidak terblokir. `esp_mqtt_client_enqueue()` tidak dipakai karena hanya mengirim sekitar satu pesan per detik dan membuang antrean setelah 30 detik (sesi `ens6`: jeda ACK naik sampai 30 detik dan event hilang). Event QoS 1 yang gagal dipublish kembali ke antrean offline. Log `[MQTT] Terkirim seq=N` hanya dicetak ke Serial. Saat broker putus, event selain TELEMETRY/STATUS/PONG disimpan di antrean RAM (maksimal 50; yang tertua dibuang dengan log) dan dikirim berurutan setelah tersambung.
- **`logLine()`** mencetak baris log dan mengirimnya ke topik `log` (QoS 0): `[SENSOR]`, `[CAL OK]`, `[RFID TERBACA]`, `[KERANJANG]`, `[WIFI]`, `[MQTT]`, `[NET]`, serta sejak 14 Des 2026 umpan balik wizard (`[CAL]` massa tidak valid, tidak ada wizard, wizard berjalan; `[CAL DITOLAK]` wizard belum bisa dimulai) dan penolakan perintah jaringan (`[CMD]`). Baris lain (banner langkah wizard `*** [CAL] Langkah …`, `[RFID]`, `[TARE …]`, bantuan `H`) hanya ke Serial.
- **Konfigurasi** disimpan di NVS namespace `trolley_net`, diisi dari Pengaturan dashboard. Perintah (argumen hex UTF-8, port desimal): `WIFI ADD <ssid> [<pass>]` (maksimal 3 jaringan; tanpa password = jaringan terbuka), `WIFI DEL <ssid>`, `WIFI LIST`, `MQTT USER <user> <pass>`, `MQTT HOST <host> <port>`, `NET`. Password tidak dicetak oleh perintah itu sendiri, dan gema perintah di log disensor (bagian 6.1).

### 6.1 Perintah dari jaringan (topik `cmd` dan `RX`)

`RX <perintah>` di Serial dan topik `cmd` memanggil jalur kode yang sama, `handleCommand(command, fromServer=true)`. Aturan sejak firmware `7b24667` (14 Des 2026, untuk dashboard daring):

| Perintah | Dari jaringan | Keterangan |
| --- | --- | --- |
| `T`/`TARE`, `S`/`STATUS`/`GET_STATUS`, `PING` | Diterima | Sama dengan sebelum 14 Des 2026 |
| `C`, `X`, angka massa | Diterima | Wizard kalibrasi dengan aturan yang sama seperti Serial; massa hanya dipakai di langkah 3 |
| `NET`, `WIFI LIST`, `WIFI ADD`, `WIFI DEL` | Diterima, kecuali `ADD`/`DEL` untuk SSID yang sedang tersambung (`[WIFI] Ditolak dari jaringan: "<ssid>" sedang dipakai`) | Mengubah jaringan aktif dari jarak jauh dapat memutus satu-satunya jalur ke ESP32 |
| `MQTT USER`, `MQTT HOST` | Ditolak (`[NET] Perintah MQTT hanya diterima dari Serial lokal`) | Satu karakter salah memutus ESP32 dari broker tanpa jalan perbaikan jarak jauh |
| `CAL <gram>`, `H`, `R` | Ditolak (`[CMD] …`) | `CAL <gram>` adalah kalibrasi cara lama; dari jaringan pakai wizard `C` |

- Panjang perintah `cmd` maksimal 223 karakter (`NET_CMD_MAX` 224 termasuk terminator; `WIFI ADD` terpanjang 202 karakter). Sebelum 14 Des 2026 batasnya 39 karakter dan perintah lebih panjang dibuang tanpa log.
- Gema perintah (`[MQTT] Perintah dari topik cmd: …` dan `[RX-SIMULASI] Perintah ESP utama: …`) memakai `netRedactCommand()`: argumen `WIFI`/`MQTT` diganti `(argumen disensor)`. Sebelum 14 Des 2026 gema ini mencetak perintah utuh, sehingga `WIFI ADD` pendek lewat `cmd` akan membocorkan password hex ke topik `log`.
- Sebelum 14 Des 2026 hanya `T`, `S`, dan `PING` yang diterima dari jaringan, dan semua perintah `WIFI`/`MQTT`/`NET` ditolak.
- **Log status:** `[WIFI] Terhubung "<ssid>" IP <ip> RSSI <n> dBm`, `[WIFI] Putus dari …`, `[MQTT] Terhubung ke …`, `[MQTT] Putus …`, `[MQTT] Ditolak broker: user atau password salah (user "<user>", kode <n>)` (sejak 15 Des 2026; penolakan lain: `[MQTT] Ditolak broker: kode <n>`), `[MQTT] Terkirim seq=N`, `[MQTT] Mengirim N payload dari antrean`.
- **Batasan:** kredensial di NVS tanpa enkripsi; isi topik `cmd` (termasuk password Wi-Fi dalam hex) dapat dibaca pemegang akun broker; mode TLS tanpa verifikasi tidak tersedia (klaim `CONFIG_ESP_TLS_INSECURE` mati di core belum diverifikasi dari repo); jaringan kampus menutup 8883 dan membelokkan DNS `*.sslip.io`. Pengaruh Wi-Fi terhadap noise HX711 belum diukur.

| Parameter jaringan | Nilai | Keterangan |
| --- | --- | --- |
| `NET_WIFI_MAX` | 3 | Jaringan Wi-Fi tersimpan |
| `NET_WIFI_RETRY_MS` | 10 s | Jeda pindai ulang |
| `NET_WIFI_CONNECT_TIMEOUT_MS` | 15 s | Batas menyambung satu jaringan |
| `NET_WIFI_FAIL_COOLDOWN_MS` | 60 s | Masa lewati jaringan yang gagal (sejak 14 Des 2026) |
| `NET_QUEUE_MAX` | 50 | Antrean offline event penting |
| `NET_PAYLOAD_MAX` | 400 byte | Panjang payload/log maksimal yang dipublish |
| `NET_EVENT_MAX` | 16 | Antrean event esp-mqtt ke loop |
| `NET_CMD_MAX` | 224 byte | Buffer satu perintah `cmd` (sejak 14 Des 2026; sebelumnya 40) |
| Antrean `net_tx` / retry | 16 / 8 | Antrean task publish dan pesan QoS 1 yang gagal |

Jalur uji lain tetap tersedia: Serial USB → dashboard (Web Serial) atau `bridge.mjs` → dashboard dan Node-RED HTTP. `bridge.mjs --mqtt` membaca broker untuk dashboard tanpa kabel di laptop, dan `bridge.mjs --mqtt --server` menyajikan dashboard daring dengan login (`web/README.md`).
