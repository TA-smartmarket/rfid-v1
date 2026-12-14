# Panduan hardware node sensor

Asumsi perangkat, wiring, upload firmware, kalibrasi, dan perintah Serial Monitor untuk ESP32 sensor (RC522 + HX711). Logika pemasangan UID dengan perubahan berat serta kontrak payload ada di [`firmware.md`](firmware.md). Status pengujian ada di [`status-dan-uji.md`](status-dan-uji.md).

Nomor pin bersumber dari konstanta di awal `src/main.cpp`. Jika tabel di dokumen ini berbeda dengan kode, kode yang benar dan dokumen ini perlu diperbaiki.

## 1. Asumsi perangkat

- Board: **ESP32 klasik DOIT DEVKIT V1 / ESP-WROOM-32**. Nomor pin di bawah perlu disesuaikan jika memakai ESP32-S3 atau ESP32-C3.
- RFID: modul RC522 dan tag 13,56 MHz yang kompatibel dengan pembacaan ISO/IEC 14443 Type A.
- Sensor berat: **satu load cell batang dengan empat kabel, full bridge**, melalui HX711. Load cell tiga kabel/half bridge memerlukan rangkaian bridge yang berbeda.
- Unit perhitungan, `CAL`, dan payload JSON: **gram**; tampilan berat untuk pengguna: **kilogram**. Kapasitas load cell mengikuti model yang benar-benar dipasang.

RC522 membaca **UID**, bukan EPC tag UHF. UID diperlakukan sebagai identitas tag; nama dan harga barang dipetakan oleh aplikasi atau master produk milik anggota tim lain. Setiap barang fisik sebaiknya mempunyai identitas tag sendiri bila ingin dilacak per item.

## 2. Wiring

Matikan daya ketika memasang kabel. Semua perangkat memakai GND bersama dan logika yang sesuai dengan ESP32 3,3 V.

### 2.1 RC522 ke ESP32

| Pin RC522 | Pin ESP32 | Fungsi |
| --- | --- | --- |
| 3.3V | 3V3 | Catu daya RC522 |
| GND | GND | Ground |
| SDA / SS | GPIO23 | Chip select SPI |
| SCK | GPIO22 | Clock SPI |
| MOSI | GPIO21 | Data ESP32 ke RC522 |
| MISO | GPIO19 | Data RC522 ke ESP32 |
| RST | GPIO18 | Reset reader |
| IRQ | Tidak disambungkan | Tidak digunakan pada polling ini |

Label **SDA pada RC522 digunakan sebagai SS/chip select ketika memakai SPI**. Wiring ini bukan koneksi I2C. Gunakan catu 3,3 V untuk RC522; pertahankan kabel SPI pendek.

### 2.2 HX711 ke ESP32

| Pin HX711 | Pin ESP32 | Fungsi |
| --- | --- | --- |
| VCC | 3V3 | Catu untuk modul yang mendukung operasi 3,3 V |
| GND | GND | Ground |
| DT / DOUT | GPIO32 | Data HX711 |
| SCK / CLK | GPIO33 | Clock HX711 |

Tabel ini mengasumsikan modul HX711 dengan satu pin VCC yang mendukung 3,3 V. Jika breakout mempunyai **VCC dan VDD terpisah**, ikuti skematik modul: VDD adalah catu logika, sedangkan VCC dapat menjadi catu analog/load cell. Pastikan level DOUT yang masuk ESP32 sesuai 3,3 V; jangan menerapkan wiring catu 5 V tanpa memeriksa rangkaiannya.

### 2.3 Load cell ke HX711

| Fungsi kabel load cell | Terminal HX711 | Warna yang sering digunakan |
| --- | --- | --- |
| Excitation positif | E+ | Merah |
| Excitation negatif | E- | Hitam |
| Signal positif | A+ | Hijau |
| Signal negatif | A- | Putih |

**Warna bukan jaminan fungsi.** Cocokkan label atau datasheet load cell milikmu. Pada modul ini channel A digunakan; B+ dan B- dibiarkan tidak tersambung.

Pasang load cell batang sesuai arah pembebanan dan datasheet: satu ujung ke dasar yang kaku, ujung lainnya menopang platform beban. Beri celah dengan spacer agar platform dan bagian load cell yang melentur tidak menyentuh dasar. Beban harus diteruskan lewat load cell, bukan lewat penyangga lain yang menyentuh platform. Ukuran platform dan batas beban mengikuti spesifikasi load cell; kode tidak dapat memperbaiki mekanik yang menjepit sensor.

### 2.4 Indikator LED dan buzzer

Hanya ada satu LED dan satu buzzer.

| Komponen | Pin ESP32 | Rangkaian |
| --- | --- | --- |
| LED | GPIO27 | `GPIO27 -> resistor 330 ohm -> anoda (+) LED`, katoda (-) ke GND |
| Buzzer | GPIO13 | Melalui driver transistor, misalnya NPN dengan resistor basis 1 kohm |

Jenis buzzer (aktif atau pasif), tegangan, dan arusnya belum dikonfirmasi. Jangan mencatu buzzer langsung dari GPIO. Firmware mengirim PWM 2 kHz dengan duty 50%. Sinyal ini membunyikan buzzer pasif, dan buzzer aktif tetap berbunyi dengan sinyal yang sama. Karena itu setiap event dibedakan lewat pola nyala/mati, bukan lewat nada.

**Pola event.** Selama pola berjalan, LED menyala bersamaan dengan buzzer.

| Kategori | Event | Pola (ms) | Prioritas |
| --- | --- | --- | --- |
| Sistem siap | `[SISTEM] Berat acuan siap` (setelah TARE/kalibrasi) | 1 tik 50 | 0 |
| Barang masuk | `ITEM_ADDED` | 1 bip 300 | 1 |
| Barang keluar | `ITEM_REMOVED` (berat cocok, scan setelah angkat, atau scan dulu) | 2 bip: 100 nyala, 100 mati, 100 nyala | 1 |
| Minta scan barang keluar | `REMOVAL_SCAN_NEEDED`: berat turun cocok dengan beberapa barang; tempelkan barang yang diangkat ke reader dalam 10 detik | 2 bip sedang: 200 nyala, 150 mati, 200 nyala | 2 |
| Scan konfirmasi | Scan UID yang baru keluar dengan berat cocok (tanpa event) | 1 tik 50 | 0 |
| Peringatan | `RFID_INVALID`, `RFID_BUSY`, `RFID_SCAN_UNVERIFIED`, `TAG_TIMEOUT`, `CAL_ABORTED`; juga TARE/`C` ditolak dan massa wizard tidak valid | 3 bip cepat 60/60 | 2 |
| Wizard mulai | `CAL_STARTED` | 1 bip 150 | 2 |
| Nol tersimpan | `CAL_ZERO_OK` | 1 tik 50 | 2 |
| Beban acuan tersimpan | `CAL_LOAD_OK` | 2 tik: 50 nyala, 80 mati, 50 nyala | 2 |
| Kalibrasi berhasil | `CALIBRATION_OK` (wizard maupun `CAL <gram>`) | 1 bip 500 | 2 |
| Alarm | `WEIGHT_CHANGED_UNPAIRED` | 3 bip panjang 400/200 | 3 |
| Sensor error | `HX711_TIMEOUT`, `HX711_SATURATION`, `RFID_OFFLINE` | 1 bip 1000 | 4 |

Pola baru hanya menggantikan pola yang sedang berjalan jika prioritasnya sama atau lebih tinggi. Event lain (`RFID_SCAN`, `TARE_OK`, `TELEMETRY`, `STATUS`, `PONG`) tidak berbunyi. Pemetaan event ada di tabel `EVENT_INDICATORS` dan dipicu dari baris pertama `sendToServer()`. Pertahankan pemanggilan `playEventIndicator()` saat transport asli menggantikan isi fungsi tersebut.

**Status LED tanpa pola.** Buzzer diam.

| Kondisi | LED |
| --- | --- |
| Sensor error: HX711 tidak mengirim sampel, HX711 saturasi, atau RC522 offline | Kedip cepat, 125 ms (`BLINK_FAULT_MS`) |
| Belum siap: belum kalibrasi, belum TARE, wizard kalibrasi berjalan, atau berat acuan belum siap | Kedip pelan, 500 ms (`BLINK_NOT_READY_MS`) |
| Siap | Mati |

Pola dijalankan dengan `millis()` tanpa `delay()`, sehingga sensor dan perintah serial tetap dilayani. Bila loop sempat tertahan, langkah pola yang terlewat dilompati. PWM buzzer memakai LEDC channel 0, resolusi 8 bit. Timer disiapkan sebelum pin dihubungkan (API core ESP32 2.x); ini memperbaiki error `LEDC is not initialized` pada core 2.0.17. Jika setup timer gagal, buzzer tetap mati dan LED tetap berfungsi.

### 2.5 Tombol TARE dan kalibrasi

| Komponen | Pin ESP32 | Rangkaian |
| --- | --- | --- |
| Tombol tekan 4 kaki | GPIO25 | `GPIO25 -> tombol -> GND`, memakai pull-up internal (`INPUT_PULLUP`); resistor luar tidak diperlukan |

Pada tombol 4 kaki, dua pasang kaki tersambung di dalam. Sambungkan dua kaki yang letaknya diagonal agar pasti melewati saklar, atau periksa pasangan kaki dengan mode continuity multimeter. Pasang tombol pada rangka atau pegangan troli, **bukan pada platform timbangan**, agar tekanan jari tidak ikut terbaca sebagai berat.

| Aksi | Hasil |
| --- | --- |
| Klik pendek (30 ms sampai kurang dari 2 detik) | TARE saat tombol **dilepas**. Platform harus kosong |
| Tahan 2 detik (`CAL_HOLD_MS`) | Wizard kalibrasi dimulai (1 bip) selagi tombol masih ditekan; melepas tombol sesudahnya tidak menjalankan TARE. Massa beban acuan tetap diketik di Serial atau web (bagian 4) |
| Klik atau tahan selama wizard berjalan | Diabaikan, agar sentuhan tidak sengaja tidak mengubah titik nol |

Pembacaan tombol di-debounce 30 ms (`BUTTON_DEBOUNCE_MS`); tekanan yang lebih singkat tidak terdaftar. Syarat TARE dari tombol sama dengan perintah `T`: tidak ada scan yang menunggu, HX711 online, jendela 10 sampel penuh, dan berat diam. Jika berhasil, payload `TARE_OK` dikirim dan bunyi "tik" sistem siap terdengar sekitar 1–2 detik kemudian. Jika ditolak, log `[TARE DITOLAK]` dicetak dan pola peringatan (3 bip cepat) dibunyikan. Klik pendek tidak dapat membedakan platform kosong dari platform berisi barang; TARE yang tidak sengaja saat ada barang membuat titik nol salah. Risiko ini diterima pemilik proyek demi kemudahan, dan perintah `T`/`RX T` tetap tersedia.

## 3. Upload firmware

Sumber firmware adalah `src/main.cpp`, `src/net.cpp`, dan `src/net.h`. Dokumen ini sengaja tidak memuat salinan kode.

### 3.1 VS Code + PlatformIO

Board, framework, library (bogde/HX711 0.7.5, miguelbalboa/MFRC522 1.4.12), dan kecepatan monitor 115200 baud sudah diatur di `platformio.ini`.

```bash
pio run                     # build
pio run --target upload     # upload ke ESP32
pio device monitor          # Serial Monitor 115200 baud
```

### 3.2 Arduino IDE

1. Pasang board package **esp32 by Espressif Systems**, lalu pilih board ESP32 yang sesuai.
2. Melalui Library Manager, pasang **MFRC522** dari proyek miguelbalboa dan **HX711** oleh Bogdan Necula/bogde.
3. `SPI`, `Arduino`, `Preferences`, `WiFi`, dan esp-mqtt (`mqtt_client.h`) tersedia bersama core ESP32. Kode ditulis untuk core 2.0.17 (`ledcSetup()`, struct konfigurasi esp-mqtt); kompatibilitas dengan core 3.x belum diketahui.
4. Buat sketch baru. Salin isi `src/main.cpp` ke file `.ino` sketch, lalu salin `src/net.cpp` dan `src/net.h` ke folder sketch yang sama. Pilih port, lalu upload. Sejak 12 Des 2026 menyalin `main.cpp` saja tidak dapat dikompilasi. Jalur Arduino IDE ini belum diuji per 14 Des 2026; PlatformIO (bagian 3.1) adalah jalur yang dipakai.
5. Buka Serial Monitor pada **115200 baud** dengan line ending **Newline** atau **Both NL & CR**.

Gunakan library HX711 **bogde** agar API sesuai kode. Pada library ini argumen ketiga `begin()` adalah gain, sehingga `begin(DT, SCK, true)` membuat pembacaan membeku; gunakan `begin(DT, SCK)`. Perintah boleh huruf besar atau kecil; tekan Enter.

## 4. Kalibrasi pertama kali

Kalibrasi wajib dilakukan sebelum raw HX711 boleh dianggap gram. Gunakan beban dengan massa yang diketahui, misalnya anak timbangan 500 g; volume kemasan 500 ml tidak otomatis berarti massa 500 g.

Ponsel acuan tim sudah ditimbang dengan hasil **207 g** (ditetapkan pemilik proyek 11 Desember 2026). Pakai ponsel itu dalam kondisi yang sama seperti saat ditimbang. Angka 174 g dari [spesifikasi Apple iPhone 13](https://support.apple.com/en-az/111872) hanyalah massa nominal tanpa aksesori dan tidak dipakai lagi. Firmware tidak menyimpan massa acuan; massa selalu diketik saat kalibrasi. Ponsel cukup untuk mencoba alur, tetapi akurasi tetap perlu diperiksa dengan beberapa beban terukur.

### 4.1 Wizard kalibrasi `C` (disarankan)

1. Pasang load cell dan platform secara mekanik, lalu nyalakan ESP32. Biarkan menyala **3–5 menit** sebelum kalibrasi. Pada uji 26 Oktober 2026, raw kosong masih bergeser sekitar 13.000 counts dalam 20 detik pertama setelah boot; kalibrasi pada fase ini menghasilkan faktor yang berbeda-beda ([`status-dan-uji.md`](status-dan-uji.md) bagian 3.1).
2. **Kosongkan platform dari barang**. Platform tetap terpasang karena beratnya akan menjadi titik nol.
3. Ketik `C` di Serial Monitor, klik **C · Kalibrasi** di tab Konsol web, atau tahan tombol GPIO25 selama 2 detik. Firmware membunyikan 1 bip dan mencetak `[CAL] Langkah 1/3`.
4. **Langkah 1:** lepas tangan dari platform. Begitu raw diam selama 0,7 detik, titik nol disimpan dan terdengar 1 tik (`CAL_ZERO_OK`).
5. **Langkah 2:** taruh beban acuan, misalnya ponsel acuan 207 g, lalu lepas tangan. Begitu raw berubah jelas dari titik nol dan diam lagi, terdengar 2 tik (`CAL_LOAD_OK`).
6. **Langkah 3:** ketik massa beban acuan dalam gram, misalnya `207`, lalu Enter (atau isi kotak **MASSA (g)** di web). Faktor dihitung, disimpan ke NVS, dan terdengar 1 bip panjang (`CALIBRATION_OK`).
7. Pembacaan langsung mendekati massa acuan tanpa TARE ulang, karena titik nol dari langkah 1 dipakai sebagai offset. Angkat beban acuan; mengangkatnya tidak memicu alarm `WEIGHT_CHANGED_UNPAIRED`.
8. Tunggu muncul `[SISTEM] Berat acuan siap`. Mulai pengujian scan barang.

Ketik `X` (atau **Batal (X)** di web) untuk membatalkan. Wizard juga batal sendiri bila satu langkah tidak maju selama 60 detik, atau bila HX711 putus/saturasi (`CAL_ABORTED`, 3 bip cepat). Pada batal karena `X` atau timeout, faktor dan titik nol lama dipulihkan. Selama wizard berjalan, `T`, `CAL <gram>`, scan barang, dan event berat ditolak atau ditunda. Massa di bawah 10 g ditolak karena kemungkinan salah satuan (misalnya `0.207` yang dimaksud kilogram); wizard tetap menunggu di langkah 3.

Batasan: wizard menganggap platform kosong pada langkah 1, sama seperti TARE. Beban acuan harus mengubah raw minimal 25.000 counts (sekitar 50 g pada faktor Oktober) agar terdeteksi di langkah 2. Ambang diam tanpa faktor lama (2.500 counts) dan ambang beban ini adalah nilai awal yang belum diukur ulang ([`firmware.md`](firmware.md) bagian 5).

### 4.2 Cara lama: `T` lalu `CAL <gram>`

1. Kosongkan platform, tunggu raw diam, lalu kirim `T` (atau klik pendek tombol GPIO25).
2. Taruh beban acuan, tunggu minimal 2 detik sampai raw diam, lalu kirim `CAL 207` (atau massa beban terukur lain dalam gram).
3. Pembacaan mendekati massa acuan. Angkat beban; mengangkatnya tidak memicu alarm.

Gunakan titik untuk desimal, misalnya `CAL 250.5`. `CAL` ditolak bila belum `T`, masih ada scan menunggu, atau beban belum diam.

### 4.3 Rumus dan catatan

Rumus yang digunakan:

```text
offset_raw = rata-rata raw saat platform kosong
faktor_counts_per_gram = (rata-rata raw berbeban - offset_raw) / massa_diketahui_g
berat_g = (rata-rata raw sekarang - offset_raw) / faktor_counts_per_gram
```

Faktor boleh negatif sesuai arah sinyal load cell. Faktor disimpan melalui Preferences/NVS dan dimuat kembali setelah restart. **Offset TARE tidak disimpan**: setelah setiap boot, kosongkan platform, tunggu sampel penuh dan diam, lalu `TARE`. TARE tidak dijalankan otomatis agar beban yang ada saat boot tidak diam-diam dianggap nol.

Sistem tidak mengetahui apakah platform benar-benar kosong. Perintah `TARE`, termasuk `RX TARE`, harus dilakukan pada kondisi kosong. Ulangi kalibrasi setelah mengganti load cell, memasang ulang mekanik, atau mengubah konfigurasi HX711. Periksa hasil dengan beberapa beban lain, bukan hanya beban yang dipakai untuk menentukan faktor.

## 5. Perintah Serial Monitor

| Perintah | Hasil |
| --- | --- |
Huruf besar dan kecil diperlakukan sama (`t` = `T`, `rx t` = `RX T`). Nama panjang tetap diterima sebagai alias.

| Perintah | Alias | Hasil | Lewat `RX` |
| --- | --- | --- | --- |
| `H` | `HELP` | Menampilkan bantuan | Tidak |
| `S` | `STATUS`, `GET_STATUS` | Mencetak satu payload `STATUS` dan isi daftar barang firmware, misalnya `[KERANJANG] 2 barang: 64F140CE 85.4 g, D4B83ECE 135.0 g` | Ya (`RX S`) |
| `T` | `TARE` | Menetapkan nol platform kosong dari jendela raw terbaru | Ya (`RX T`) |
| `C` | — | Memulai wizard kalibrasi (bagian 4.1) | Ya (`RX C`, sejak 14 Des 2026) |
| `X` | — | Membatalkan wizard kalibrasi | Ya (sejak 14 Des 2026) |
| angka, mis. `207` | — | Massa beban acuan dalam gram; hanya pada langkah 3 wizard | Ya (sejak 14 Des 2026) |
| `R` | `RFID` | Menginisialisasi ulang RC522 dan mencetak hasil validasi: chip, tes tulis-baca SPI, antena, gain | Tidak |
| `CAL <gram>` | — | Kalibrasi cara lama setelah `T` (bagian 4.2) | Tidak |
| `PING` | — | Mencetak payload `PONG` | Ya (`RX PING`) |
| `NET` | — | Status Wi-Fi (SSID, IP, RSSI) dan MQTT (host, user, antrean) | Ya (sejak 14 Des 2026) |
| `WIFI ADD/DEL/LIST` | — | Simpan/hapus/daftar jaringan Wi-Fi (maksimal 3) di NVS. Argumen hex; dikirim form Pengaturan dashboard, bukan diketik manual | Ya, kecuali `ADD`/`DEL` untuk jaringan yang sedang dipakai (sejak 14 Des 2026) |
| `MQTT USER/HOST` | — | Simpan akun/host broker di NVS (argumen hex, port desimal) | Tidak |
| Tombol GPIO25 | — | Klik pendek = TARE; tahan 2 detik = wizard kalibrasi (bagian 2.5) | — |

`RX` adalah awalan yang meniru perintah dari topik MQTT `cmd`, untuk uji tanpa broker; aturannya sama dengan topik `cmd` ([`firmware.md`](firmware.md) bagian 6.1). Gema `[RX-SIMULASI]` dan `[MQTT] Perintah dari topik cmd` menyensor argumen `WIFI`/`MQTT`. Perintah yang terlalu panjang dibuang sebagai satu baris; parser tidak mengeksekusi potongan akhirnya. `T`, `C`, dan `CAL` ditolak selama masih ada scan menunggu perubahan berat atau firmware menunggu scan barang keluar (`WAIT_TAG`, setelah `REMOVAL_SCAN_NEEDED`). Selama wizard berjalan, hanya `H`, `S`, `R`, `X`, `PING`, dan angka massa (langkah 3) yang dilayani.

## Referensi teknis

- [NXP: datasheet MFRC522](https://www.nxp.com/docs/en/data-sheet/MFRC522.pdf) - jenis reader dan antarmuka chip.
- [miguelbalboa/rfid](https://github.com/miguelbalboa/rfid) - library MFRC522, pembacaan UID, polling, dan halt tag.
- [bogde/HX711](https://github.com/bogde/HX711) dan [API HX711.h](https://github.com/bogde/HX711/blob/master/src/HX711.h) - driver, pemeriksaan siap, dan rumus konversi/kalibrasi.
- [SparkFun: Load Cell Amplifier HX711](https://www.sparkfun.com/sparkfun-load-cell-amplifier-hx711.html) - breakout dan fungsi kabel load cell; warna tetap harus dicocokkan dengan sensor aktual.
- [Espressif: GPIO ESP32](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/peripherals/gpio.html) - kemampuan GPIO ESP32 klasik.
