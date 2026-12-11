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
| Pemasangan UID dengan perubahan berat | Satu scan, lalu satu perubahan beban |
| TX ke ESP utama | Cetak payload JSON dan pesan transfer simulasi |
| RX dari ESP utama | Ketik `RX ...` melalui Serial Monitor |
| Tampilan isi troli | Dashboard web 3D `web/` lewat Web Serial, demo, atau bridge WebSocket; dashboard Node-RED lewat bridge `--nodered` (lihat `web/README.md`) |
| Nama produk, harga | Sementara di `web/catalog.json` + registrasi lokal di browser |
| Database, backend, ESP utama | Tahap selanjutnya |

Kode tidak menggunakan Wi-Fi, ESP-NOW, MQTT, HTTP, atau UART antarkedua ESP. Nilai `simulated: true` dan `delivered: false` pada payload menunjukkan status sebenarnya. Tidak ada ACK asli dari server.

## 2. Struktur program

Kode memakai satu loop dengan layanan sensor, perintah serial, dan output periodik. HX711 dibaca satu sampel ketika `is_ready()`; jendela rata-rata dibentuk di program, sehingga tidak menunggu sepuluh konversi sekaligus. Ini bukan jaminan hard real-time: pembacaan SPI, pengambilan satu sampel, dan pencetakan serial tetap memerlukan waktu.

Urutan layanan di `loop()`:

1. `serviceIndicators()`: pola LED/buzzer per event dan status kedip.
2. `serviceHx711()`: satu sampel HX711, cek saturasi, median-3, jendela rata-rata, dan kestabilan.
3. `serviceCalWizard()`: langkah otomatis wizard kalibrasi (bagian 3.1) dan timeout 60 detik per langkah.
4. `serviceWeightEvents()`: timeout scan, berat acuan, event perubahan berat, dan kompensasi drift. Dijalankan sebelum scan baru agar perubahan lama dilaporkan lebih dulu. Tidak berjalan selama wizard aktif.
5. `serviceSerial()`: perintah Serial dan RX simulasi. Baris dipangkas dan diubah ke huruf besar sebelum diproses.
6. `serviceTareButton()`: tombol GPIO25 (klik pendek = TARE, tahan 2 detik = wizard).
7. `serviceRfidHealth()`: cek koneksi RC522 setiap 2 detik.
8. `serviceRfid()`: polling tag dan validasi UID.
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

Untuk prototipe RC522, gunakan urutan berikut:

1. Tunggu pembacaan berat valid dan `stabil=ya`.
2. Dekatkan **satu tag** ke reader, sampai muncul `RFID_SCAN`.
3. Dalam 10 detik, masukkan atau keluarkan **satu barang yang tag-nya baru discan**.
4. Lepas tangan dari platform dan tunggu berat stabil.
5. Berat naik minimal 20 g menghasilkan `ITEM_ADDED`; berat turun minimal 20 g menghasilkan `ITEM_REMOVED`.

Untuk mengeluarkan barang, **scan tag barang itu ketika barang masih ditopang platform**, lalu angkat barang setelah UID diterima. Bila mengangkat barang ke reader sudah mengurangi beban sebelum scan, perubahan tersebut tidak akan dipasangkan dengan UID. Tempatkan reader agar tag bisa didekatkan tanpa mengangkat barang, atau gerakkan reader ke tag.

```mermaid
flowchart TD
    A["UID tag dibaca"] --> B{"Berat valid dan stabil?"}
    B -->|Tidak| C["RFID_SCAN_UNVERIFIED"]
    B -->|Ya| D["Simpan UID dan berat acuan"]
    D --> E{"Delta stabil mencapai ambang?"}
    E -->|"Belum, sampai 10 detik"| F["TAG_TIMEOUT"]
    E -->|Ya| G{"Arah delta berat"}
    G -->|"Naik minimal 20 g"| H["ITEM_ADDED"]
    G -->|"Turun minimal 20 g"| I["ITEM_REMOVED"]
```

Perubahan beban tanpa scan menghasilkan `WEIGHT_CHANGED_UNPAIRED` dengan `uid: null`. Berat saja tidak menentukan identitas barang. Tag yang tidak terbaca lagi juga tidak otomatis dianggap keluar.

Sebelum dipasangkan, UID divalidasi. UID dengan panjang selain 4/7/10 byte, berisi 00 atau FF semua, atau berupa UID acak (4 byte berawalan `08`, misalnya dari HP) menghasilkan `RFID_INVALID`. UID tersebut tidak menjadi scan aktif, termasuk saat ada scan lain yang sedang menunggu.

Kode menahan satu UID yang sedang menunggu perubahan berat. Scan tag lain saat itu menghasilkan `RFID_BUSY` dan tidak mengganti UID pertama. `PICC_HaltA()` serta jeda UID 1,2 detik membantu mengurangi pembacaan ulang; angkat tag dari area reader sebelum scan berikutnya.

**Makna verifikasi pada tahap ini:** `ITEM_ADDED`/`ITEM_REMOVED` menunjukkan pasangan scan dan perubahan berat dalam urutan uji di atas. Kode belum mencocokkan berat nominal tiap produk, memastikan tag dan barang yang dibebankan adalah objek yang sama, atau mengelola isi keranjang. Ikuti transaksi satu barang per scan; dua barang sekaligus dapat membuat identitas dan delta berat ambigu.

## 4. Contoh output dan kontrak data

Contoh berikut ilustratif; UID, urutan, waktu, dan berat akan mengikuti perangkatmu.

```text
*** [RFID TERBACA] UID=04AB12CD ***
[TX-SIMULASI] Data sudah ditransfer ke ESP utama (SIMULASI; hanya Serial Monitor).
{"device_id":"TROLLEY_SENSOR_01","seq":1,"uptime_ms":12000,"event":"RFID_SCAN","uid":"04AB12CD","weight_g":0.0,"delta_g":null,"stable":true,"calibrated":true,"tared":true,"hx711_online":true,"simulated":true,"delivered":false,"transport":"serial_placeholder"}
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
  "stable": true,
  "calibrated": true,
  "tared": true,
  "hx711_online": true,
  "simulated": true,
  "delivered": false,
  "transport": "serial_placeholder"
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
| `stable` | Jendela sampel memenuhi ambang dan waktu kestabilan |
| `calibrated` / `tared` | Status faktor kalibrasi dan nol platform |
| `hx711_online` | Sampel HX711 masih diterima menurut timeout program |
| `simulated` / `delivered` | `true` / `false` selama placeholder |
| `transport` | `serial_placeholder` pada versi ini |

| Event | Arti |
| --- | --- |
| `RFID_SCAN` | UID diterima dan menunggu perubahan berat |
| `RFID_SCAN_UNVERIFIED` | UID terbaca, tetapi pembacaan berat belum siap dipasangkan |
| `RFID_BUSY` | Scan berikutnya ditolak karena scan pertama belum selesai |
| `RFID_INVALID` | UID ditolak sebagai identitas barang: panjang bukan 4/7/10 byte, berisi 00/FF semua, atau UID acak berawalan `08`. Alasannya dicetak di log `[RFID]` |
| `RFID_OFFLINE` | Cek berkala 2 detik gagal: `VersionReg` 0x00/0xFF atau tes tulis-baca SPI gagal. Dilaporkan sekali; reader diinisialisasi ulang otomatis saat merespons lagi. Scan yang sedang menunggu tidak dibatalkan |
| `ITEM_ADDED` | Scan aktif diikuti kenaikan berat stabil sesuai ambang |
| `ITEM_REMOVED` | Scan aktif diikuti penurunan berat stabil sesuai ambang |
| `WEIGHT_CHANGED_UNPAIRED` | Perubahan stabil terdeteksi tanpa scan aktif |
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
| `TAG_TIMEOUT_MS` | 10.000 ms | Batas menunggu perubahan setelah scan |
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

## 6. Transport ke ESP32 koordinator

Versi ini belum mengirim apa pun ke ESP lain. `sendToServerPlaceholder()` hanya mencetak ke Serial (`simulated: true`, `delivered: false`, `transport: "serial_placeholder"`), dan `receiveFromServerPlaceholder()` menerima perintah `RX ...` yang diketik di Serial Monitor.

**Jalur final (blueprint tim):** ESP32 sensor → UART dua arah → ESP32-S3 koordinator → backend. MQTT tidak dipakai, baik di jalur final maupun di jalur uji. Rincian berikut masih rekomendasi dan belum diimplementasikan:

- UART0 tetap untuk upload dan log; tautan ke koordinator memakai UART2, 115200 8N1.
- TX dan RX disilang, dengan GND bersama.
- Satu baris JSON diakhiri LF untuk setiap event, tanpa baris log yang tercampur.
- Nomor urut atau ID event, ditambah identitas sesi boot, agar koordinator dapat membuang duplikat setelah retry atau restart.

**Jalur uji sekarang:** ESP32 → Serial USB → `web/tools/bridge/bridge.mjs` di laptop → dashboard web (WebSocket) dan Node-RED tim (HTTP POST). Jalur ini hanya untuk monitoring uji. POST HTTP tidak idempoten, sehingga batch yang dikirim ulang oleh bridge dapat tercatat ganda selama belum ada ID event dan sesi boot.

### 6.1 Mengganti placeholder

Pertahankan alur pembacaan dan pisahkan dua batas komunikasi yang sudah ada:

1. **`sendToServerPlaceholder(...)`**: ganti pencetakan transfer simulasi dengan penyusunan payload dan pengiriman lewat UART ke koordinator. Pertahankan pemanggilan `playEventIndicator()` di awal fungsi agar indikator lokal tetap berbunyi. Kembalikan status terkirim atau tunggu ACK sesuai protokol; ubah `delivered` hanya setelah ada bukti penerimaan yang didefinisikan.
2. **`receiveFromServerPlaceholder(...)`**: ganti sumber perintah keyboard dengan data dari ESP utama. Jika memakai callback/task komunikasi, masukkan perintah ke antrean dan jalankan perubahan sensor pada loop ini.

ESP utama nantinya dapat menerima UID dan delta berat, mencari nama/harga, memperbarui keranjang, serta meneruskan data ke backend. `RFID_SCAN` belum boleh langsung menambah produk; gunakan event perubahan yang valid sesuai aturan verifikasi sistem.

Untuk tahap produksi, tambahkan identitas sesi boot agar `seq` yang mulai ulang tidak dianggap duplikat, ACK dan retry, rekonsiliasi isi keranjang, serta validasi berat produk. Penamaan ESP utama sebagai server tidak berarti protokol transfer sudah diaktifkan pada kode ini.
