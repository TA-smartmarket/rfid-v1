# Logika firmware dan kontrak data

Cara `src/main.cpp` memasangkan UID dengan perubahan berat, format payload dan event, parameter filter, serta batas TX/RX menuju ESP32 koordinator. Wiring, kalibrasi, dan perintah Serial ada di [`panduan-hardware.md`](panduan-hardware.md).

## 1. Ruang lingkup

Satu **ESP32 sensor** membaca UID tag melalui RC522 serta berat melalui HX711. Hasil pembacaan dan perubahan berat disiapkan sebagai payload untuk **ESP32 utama**, yang nantinya menjadi server atau koordinator sistem.

**Untuk versi ini, seluruh komunikasi antarkedua ESP masih berupa placeholder.** Fungsi TX menulis pesan `Data sudah ditransfer ke ESP utama` di Serial Monitor dengan label `[TX-SIMULASI]`. Fungsi RX menerima perintah yang diketik sendiri di Serial Monitor sebagai simulasi perintah ESP utama. Program berjalan tanpa memasang atau menyalakan ESP utama.

| Bagian | Implementasi sekarang |
| --- | --- |
| Pembacaan RFID | UID tag kompatibel RC522 melalui SPI |
| Pembacaan load cell | Sampel HX711 channel A, gain 128 |
| Kalibrasi dan nol berat | Wizard kalibrasi `C` (bagian 3.1), `T`/`TARE`, `CAL <gram>`, dan tombol GPIO25 |
| Filter berat | Median-3 pembuang glitch, rata-rata 10 sampel, pemeriksaan kestabilan, kompensasi drift lambat, dan auto-zero |
| Pemasangan UID dengan perubahan berat | Masuk: scan lalu kenaikan berat. Keluar: penurunan berat dicocokkan dengan daftar barang di troli (berat cocok); scan susulan bila ambigu (bagian 3.2) |
| TX | Cetak payload JSON ke Serial dan kirim ke broker MQTT tim lewat Wi-Fi (`src/net.cpp`, bagian 6) |
| RX | Topik MQTT `cmd` (`T`, `S`, `PING`), atau `RX ...` di Serial Monitor (simulasi) |
| Tampilan isi troli | Dashboard web 3D `web/` lewat Web Serial, demo, atau bridge WebSocket; dashboard Node-RED lewat bridge `--nodered` (lihat `web/README.md`) |
| Nama produk, harga | Di luar lingkup node sensor (master produk dikelola anggota tim lain). Untuk uji, dashboard hanya memakai katalog lokal di browser |
| Database, backend, ESP utama | Tahap selanjutnya |

Sejak 12 Desember 2026 node memakai Wi-Fi dan MQTT (keputusan tim, menggantikan rencana UART ke ESP32-S3). Payload berisi `simulated: false` dan `transport: "mqtt"`; bukti sampai di broker adalah ACK QoS 1 yang dicatat sebagai log `[MQTT] Terkirim seq=N`, bukan field di payload. Kontrak topik untuk tim ada di [`mqtt.md`](mqtt.md).

## 2. Struktur program

Kode memakai satu loop dengan layanan sensor, perintah serial, dan output periodik. HX711 dibaca satu sampel ketika `is_ready()`; jendela rata-rata dibentuk di program, sehingga tidak menunggu sepuluh konversi sekaligus. Ini bukan jaminan hard real-time: pembacaan SPI, pengambilan satu sampel, dan pencetakan serial tetap memerlukan waktu.

Urutan layanan di `loop()`:

1. `serviceIndicators()`: pola LED/buzzer per event dan status kedip.
2. `serviceHx711()`: satu sampel HX711, cek saturasi, median-3, jendela rata-rata, dan kestabilan.
3. `serviceCalWizard()`: langkah otomatis wizard kalibrasi (bagian 3.1) dan timeout 60 detik per langkah.
4. `serviceWeightEvents()`: timeout scan dan `WAIT_TAG`, berat acuan, event perubahan berat (termasuk pencocokan barang keluar), pengosongan daftar barang saat platform kosong, dan kompensasi drift. Dijalankan sebelum scan baru agar perubahan lama dilaporkan lebih dulu. Tidak berjalan selama wizard aktif.
5. `serviceSerial()`: perintah Serial dan RX simulasi. Baris dipangkas dan diubah ke huruf besar sebelum diproses.
6. `serviceTareButton()`: tombol GPIO25 (klik pendek = TARE, tahan 2 detik = wizard).
7. `serviceRfidHealth()`: cek koneksi RC522 setiap 2 detik.
8. `serviceRfid()`: polling tag, validasi UID, scan susulan untuk `WAIT_TAG`, dan scan konfirmasi.
9. `servicePeriodicOutput()`: log `[SENSOR]` tiap detik dan `TELEMETRY` tiap 5 detik.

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

**Daftar barang firmware.** Daftar di RAM (maksimal 32 entri, `CART_MAX`) hanya dipakai untuk mencocokkan barang keluar; isi keranjang lengkap tetap disusun konsumen (dashboard atau aplikasi) dari event. Kenaikan berat tanpa scan dicatat sebagai entri **beban tanpa tag** (uid kosong, tampil `tanpa-tag`), sehingga barang yang masuk tanpa scan lalu diangkat tidak mengeluarkan barang bertag yang beratnya mirip (kejadian sesi uji `ens6`). Bila salah satu kandidat `WAIT_TAG` adalah beban tanpa tag dan tidak ada scan kandidat, entri itu yang dianggap keluar. Daftar dikosongkan saat boot, TARE, dan langkah kosong wizard kalibrasi (`CAL_ZERO_OK`). Saat platform kembali kosong (berat stabil di bawah 20 g) dan daftar masih berisi barang bertag, setiap barang itu dikirim sebagai `ITEM_REMOVED` dengan `match: "empty"` (delta = berat saat masuk) agar keranjang konsumen tidak menyisakan barang yang gagal dicocokkan. UID yang masuk dua kali memperbarui beratnya; barang ke-33 tidak disimpan sehingga keluarnya tanpa scan menjadi `WEIGHT_CHANGED_UNPAIRED`. Perintah `S` mencetak isi daftar, misalnya `[KERANJANG] 2 barang: 64F140CE 85.4 g, D4B83ECE 135.0 g`.

Sebelum dipasangkan, UID divalidasi. UID dengan panjang selain 4/7/10 byte, berisi 00 atau FF semua, atau berupa UID acak (4 byte berawalan `08`, misalnya dari HP) menghasilkan `RFID_INVALID`. UID tersebut tidak menjadi scan aktif, termasuk saat ada scan lain yang sedang menunggu.

Kode menahan satu UID yang sedang menunggu perubahan berat. Scan tag lain saat itu menghasilkan `RFID_BUSY` dan tidak mengganti UID pertama. `PICC_HaltA()` serta jeda UID 1,2 detik membantu mengurangi pembacaan ulang; angkat tag dari area reader sebelum scan berikutnya.

**Batasan.**

- Dua barang dengan berat masuk berselisih 20 g atau kurang dapat menjadi kandidat bersama, sehingga keluarnya memerlukan scan.
- Toleransi 10 g gagal secara aman: penurunan yang menyimpang lebih dari 10 g menjadi `WEIGHT_CHANGED_UNPAIRED`, bukan barang lain yang dikeluarkan. Barang berat berisiko tidak cocok; toleransi ini belum diuji di hardware.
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
[TX-SIMULASI] Data sudah ditransfer ke ESP utama (SIMULASI; hanya Serial Monitor).
{"device_id":"TROLLEY_SENSOR_01","seq":1,"uptime_ms":12000,"event":"RFID_SCAN","uid":"04AB12CD","weight_g":0.0,"delta_g":null,"match":null,"stable":true,"calibrated":true,"tared":true,"hx711_online":true,"simulated":true,"delivered":false,"transport":"serial_placeholder"}
[RFID] Masukkan/keluarkan barang dalam 10 detik; satu barang saja.
```

Setelah barang 250 g dimasukkan dan pembacaan stabil:

```json
{
  "device_id": "TROLLEY_SENSOR_01",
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
| `ITEM_REMOVED` | Barang keluar: scan aktif lalu penurunan berat (`scan_before`), penurunan berat dengan tepat satu kandidat (`weight`), atau scan kandidat selama `WAIT_TAG` (`scan_after`) |
| `REMOVAL_SCAN_NEEDED` | Penurunan berat cocok dengan dua barang atau lebih; `uid` null, `delta_g` berisi penurunan. Firmware menunggu scan barang yang diangkat selama 10 detik (`WAIT_TAG`). Daftar kandidat tidak dikirim; konsumen menghitungnya dari keranjang |
| `WEIGHT_CHANGED_UNPAIRED` | Kenaikan berat tanpa scan, penurunan berat tanpa kandidat, atau `WAIT_TAG` yang berakhir tanpa scan kandidat |
| `TAG_TIMEOUT` | Scan dibatalkan karena batas 10 detik terlewati |
| `HX711_TIMEOUT` | Tidak ada sampel baru selama lebih dari 1,5 detik; TARE dibatalkan dan perlu diulang |
| `HX711_SATURATION` | Raw mencapai batas ADC pada 3 sampel berturut-turut; berat tidak valid, scan dibatalkan, periksa wiring/beban. Dilaporkan sekali per kejadian; dianggap pulih setelah 10 sampel normal berturut-turut, lalu TARE ulang |
| `TELEMETRY` | Snapshot otomatis setiap 5 detik, termasuk saat sensor belum siap |
| `STATUS` / `PONG` | Respons terhadap perintah serial atau RX simulasi |
| `TARE_OK` / `CALIBRATION_OK` | Perintah selesai; tunggu jendela baru terisi sebelum scan. `CALIBRATION_OK` dihasilkan wizard maupun `CAL <gram>` |
| `CAL_STARTED` | Wizard kalibrasi dimulai; langkah 1 (kosongkan platform). `weight_g` bernilai `null` selama wizard |
| `CAL_ZERO_OK` | Titik nol tersimpan; langkah 2 (taruh beban acuan) |
| `CAL_LOAD_OK` | Raw berbeban tersimpan; langkah 3 (ketik massa dalam gram) |
| `CAL_ABORTED` | Wizard batal; alasan di log `[CAL] Dibatalkan: ...`. Faktor lama tetap dipakai |

Satu baris JSON adalah satu payload. Baris log seperti `[SENSOR]` dan `[TX-SIMULASI]` dipakai untuk manusia. Ketika komunikasi asli ditambahkan, kirim payload JSON atau struktur datanya tanpa mencampur baris log.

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

Spec: `docs/superpowers/specs/2026-12-12-mqtt-wifi-design.md`. Kontrak topik untuk tim: [`mqtt.md`](mqtt.md). Belum diuji dengan broker asli.

- **`src/net.cpp`** menangani Wi-Fi dan esp-mqtt (bawaan core ESP32 2.0.17). Wi-Fi tidak memblokir loop: pindai async, sambung ke jaringan tersimpan dengan sinyal terkuat, coba ulang tiap 10 detik. esp-mqtt berjalan di task sendiri ke `mqtts://103-155-224-184.sslip.io:8883`, memverifikasi sertifikat dengan bundel CA bawaan, dan memasang LWT di topik `status`. Handler esp-mqtt hanya mengantrekan event; pemrosesan terjadi di loop.
- **`sendToServer()`** memanggil `playEventIndicator()` lebih dulu, mencetak JSON ke Serial, lalu `netPublishEvent()` menyerahkan payload ke task `net_tx` (antrean 16 pesan) yang memanggil `esp_mqtt_client_publish()`. Loop sensor tidak terblokir. `esp_mqtt_client_enqueue()` tidak dipakai karena hanya mengirim sekitar satu pesan per detik dan membuang antrean setelah 30 detik (sesi `ens6`: jeda ACK naik sampai 30 detik dan event hilang). Event QoS 1 yang gagal dipublish kembali ke antrean offline. Log `[MQTT] Terkirim seq=N` hanya dicetak ke Serial. Saat broker putus, event selain TELEMETRY/STATUS/PONG disimpan di antrean RAM (maksimal 50; yang tertua dibuang dengan log) dan dikirim berurutan setelah tersambung.
- **`logLine()`** mencetak baris log dan mengirimnya ke topik `log` (QoS 0): `[SENSOR]`, `[CAL OK]`, `[RFID TERBACA]`, `[KERANJANG]`, `[WIFI]`, `[MQTT]`.
- **Topik `cmd`** diproses sama dengan `RX`: hanya `T`, `S`, `PING` beserta aliasnya.
- **Konfigurasi** disimpan di NVS namespace `trolley_net`, diisi dari Pengaturan dashboard. Perintah Serial lokal (argumen hex UTF-8): `WIFI ADD <ssid> <pass>` (maksimal 3 jaringan), `WIFI DEL <ssid>`, `WIFI LIST`, `MQTT USER <user> <pass>`, `MQTT HOST <host> <port>`, `NET`. Perintah ini ditolak lewat `RX` dan topik `cmd`; password tidak pernah dicetak.
- **Log status:** `[WIFI] Terhubung "<ssid>" IP <ip> RSSI <n> dBm`, `[WIFI] Putus dari …`, `[MQTT] Terhubung ke …`, `[MQTT] Putus …`, `[MQTT] Terkirim seq=N`, `[MQTT] Mengirim N payload dari antrean`.
- **Batasan:** kredensial di NVS tanpa enkripsi; mode TLS tanpa verifikasi tidak tersedia (`CONFIG_ESP_TLS_INSECURE` mati di core); jaringan kampus menutup 8883. Pengaruh Wi-Fi terhadap noise HX711 belum diukur.

Jalur uji lama (Serial USB → `bridge.mjs` → dashboard dan Node-RED HTTP) tetap tersedia. `bridge.mjs --mqtt` membaca broker untuk dashboard tanpa kabel.
