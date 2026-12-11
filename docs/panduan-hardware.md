# Panduan hardware node sensor

Asumsi perangkat, wiring, upload firmware, kalibrasi, dan perintah Serial Monitor untuk ESP32 sensor (RC522 + HX711). Logika pemasangan UID dengan perubahan berat serta kontrak payload ada di [`firmware.md`](firmware.md). Status pengujian ada di [`status-dan-uji.md`](status-dan-uji.md).

Nomor pin bersumber dari konstanta di awal `src/main.cpp`. Jika tabel di dokumen ini berbeda dengan kode, kode yang benar dan dokumen ini perlu diperbaiki.

## 1. Asumsi perangkat

- Board: **ESP32 klasik DOIT DEVKIT V1 / ESP-WROOM-32**. Nomor pin di bawah perlu disesuaikan jika memakai ESP32-S3 atau ESP32-C3.
- RFID: modul RC522 dan tag 13,56 MHz yang kompatibel dengan pembacaan ISO/IEC 14443 Type A.
- Sensor berat: **satu load cell batang dengan empat kabel, full bridge**, melalui HX711. Load cell tiga kabel/half bridge memerlukan rangkaian bridge yang berbeda.
- Unit perhitungan, `CAL`, dan payload JSON: **gram**; tampilan berat untuk pengguna: **kilogram**. Kapasitas load cell mengikuti model yang benar-benar dipasang.

RC522 membaca **UID**, bukan EPC tag UHF. UID diperlakukan sebagai identitas tag; nama dan harga barang nanti dapat dipetakan di ESP utama. Setiap barang fisik sebaiknya mempunyai identitas tag sendiri bila ingin dilacak per item.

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
| Sistem siap | `[SISTEM] Berat acuan siap` (setelah TARE/CAL) | 1 tik 50 | 0 |
| Barang masuk | `ITEM_ADDED` | 1 bip 300 | 1 |
| Barang keluar | `ITEM_REMOVED` | 2 bip: 100 nyala, 100 mati, 100 nyala | 1 |
| Peringatan | `RFID_INVALID`, `RFID_BUSY`, `RFID_SCAN_UNVERIFIED`, `TAG_TIMEOUT` | 3 bip cepat 60/60 | 2 |
| Alarm | `WEIGHT_CHANGED_UNPAIRED` | 3 bip panjang 400/200 | 3 |
| Sensor error | `HX711_TIMEOUT`, `HX711_SATURATION`, `RFID_OFFLINE` | 1 bip 1000 | 4 |

Pola baru hanya menggantikan pola yang sedang berjalan jika prioritasnya sama atau lebih tinggi. Event lain (`RFID_SCAN`, `TARE_OK`, `CALIBRATION_OK`, `TELEMETRY`, `STATUS`, `PONG`) tidak berbunyi. Pemetaan event ada di tabel `EVENT_INDICATORS` dan dipicu dari `sendToServerPlaceholder()`. Pertahankan pemanggilan `playEventIndicator()` saat transport asli menggantikan isi fungsi tersebut.

**Status LED tanpa pola.** Buzzer diam.

| Kondisi | LED |
| --- | --- |
| Sensor error: HX711 tidak mengirim sampel, HX711 saturasi, atau RC522 offline | Kedip cepat, 125 ms (`BLINK_FAULT_MS`) |
| Belum siap: belum kalibrasi, belum TARE, atau berat acuan belum siap | Kedip pelan, 500 ms (`BLINK_NOT_READY_MS`) |
| Siap | Mati |

Pola dijalankan dengan `millis()` tanpa `delay()`, sehingga sensor dan perintah serial tetap dilayani. Bila loop sempat tertahan, langkah pola yang terlewat dilompati. PWM buzzer memakai LEDC channel 0, resolusi 8 bit. Timer disiapkan sebelum pin dihubungkan (API core ESP32 2.x); ini memperbaiki error `LEDC is not initialized` pada core 2.0.17. Jika setup timer gagal, buzzer tetap mati dan LED tetap berfungsi.

### 2.5 Tombol TARE fisik

| Komponen | Pin ESP32 | Rangkaian |
| --- | --- | --- |
| Tombol tekan 4 kaki | GPIO25 | `GPIO25 -> tombol -> GND`, memakai pull-up internal (`INPUT_PULLUP`); resistor luar tidak diperlukan |

Pada tombol 4 kaki, dua pasang kaki tersambung di dalam. Sambungkan dua kaki yang letaknya diagonal agar pasti melewati saklar, atau periksa pasangan kaki dengan mode continuity multimeter. Pasang tombol pada rangka atau pegangan troli, **bukan pada platform timbangan**, agar tekanan jari tidak ikut terbaca sebagai berat.

Tahan tombol 2 detik (`TARE_HOLD_MS`) saat platform kosong. TARE dijalankan sekali begitu batas tercapai, selagi tombol masih ditekan; menahan lebih lama tidak mengulang TARE. Pembacaan tombol di-debounce 30 ms (`BUTTON_DEBOUNCE_MS`). Syarat TARE sama dengan perintah Serial: tidak ada scan yang menunggu, HX711 online, jendela 10 sampel penuh, dan berat diam. Jika berhasil, payload `TARE_OK` dikirim dan bunyi "tik" sistem siap terdengar sekitar 1–2 detik kemudian. Jika ditolak, log `[TARE DITOLAK]` dicetak dan pola peringatan (3 bip cepat) dibunyikan. Perintah `TARE` dan `RX TARE` tetap tersedia.

## 3. Upload firmware

Satu-satunya sumber firmware adalah `src/main.cpp`. Dokumen ini sengaja tidak memuat salinan kode.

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
3. `SPI`, `Arduino`, dan `Preferences` tersedia bersama core ESP32.
4. Buat sketch baru, salin seluruh isi `src/main.cpp` ke file `.ino`, pilih port, lalu upload.
5. Buka Serial Monitor pada **115200 baud** dengan line ending **Newline** atau **Both NL & CR**.

Gunakan library HX711 **bogde** agar API sesuai kode. Pada library ini argumen ketiga `begin()` adalah gain, sehingga `begin(DT, SCK, true)` membuat pembacaan membeku; gunakan `begin(DT, SCK)`. Ketik perintah dengan huruf besar dan tekan Enter.

## 4. Kalibrasi pertama kali

Kalibrasi wajib dilakukan sebelum raw HX711 boleh dianggap gram. Gunakan beban dengan massa yang diketahui, misalnya anak timbangan 500 g; volume kemasan 500 ml tidak otomatis berarti massa 500 g.

Ponsel acuan tim sudah ditimbang dengan hasil **207 g** (ditetapkan pemilik proyek 11 Desember 2026). Pakai ponsel itu dalam kondisi yang sama seperti saat ditimbang. Angka 174 g dari [spesifikasi Apple iPhone 13](https://support.apple.com/en-az/111872) hanyalah massa nominal tanpa aksesori dan tidak dipakai lagi. Teks `HELP` dan pesan `CAL DITOLAK` di firmware masih mencontohkan `CAL 174`; ikuti dokumen ini. Ponsel cukup untuk mencoba alur, tetapi akurasi tetap perlu diperiksa dengan beberapa beban terukur.

1. Pasang load cell dan platform secara mekanik, lalu nyalakan ESP32. Biarkan menyala **3–5 menit** sebelum TARE dan CAL. Pada uji 26 Oktober 2026, raw kosong masih bergeser sekitar 13.000 counts dalam 20 detik pertama setelah boot; kalibrasi pada fase ini menghasilkan faktor yang berbeda-beda ([`status-dan-uji.md`](status-dan-uji.md) bagian 3.1).
2. **Kosongkan platform dari barang**. Platform tetap terpasang karena beratnya akan menjadi offset.
3. Tunggu minimal 2 detik dan lihat raw sudah relatif diam, lalu kirim `TARE` atau tahan tombol TARE (GPIO25) 2 detik.
4. Taruh ponsel acuan (207 g terukur). Tunggu minimal 2 detik sampai raw diam, lalu kirim `CAL 207`. Untuk beban terukur lain, gunakan massa sebenarnya dalam gram.
5. Tunggu jendela terisi kembali. Pembacaan seharusnya mendekati `0.207 kg` dan akhirnya `stabil=ya`.
6. Angkat beban kalibrasi. Tunggu pembacaan kosong stabil, lalu kirim `TARE` sekali lagi.
7. Tunggu muncul `[SISTEM] Berat acuan siap`. Mulai pengujian scan barang.

Untuk beban kalibrasi berbeda, ganti angka pada `CAL`, contohnya `CAL 1000` untuk 1.000 g. Gunakan titik untuk desimal, misalnya `CAL 250.5`.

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
| `HELP` | Menampilkan bantuan |
| `STATUS` | Mencetak satu payload status saat ini |
| `TARE` | Menetapkan nol platform kosong dari jendela raw terbaru |
| `CAL 207` | Menghitung dan menyimpan faktor dengan ponsel acuan 207 g; ganti angkanya untuk beban terukur lain |
| `RX PING` | Simulasi menerima PING dari ESP utama, lalu mencetak PONG |
| `RX GET_STATUS` | Simulasi permintaan data dari ESP utama |
| `RX TARE` | Simulasi perintah TARE dari ESP utama |
| Tombol GPIO25 ditahan 2 detik | TARE fisik dengan syarat yang sama seperti `TARE`; ditolak = 3 bip cepat |
| `RFID` | Menginisialisasi ulang RC522 dan mencetak hasil validasi: chip, tes tulis-baca SPI, antena, gain. Hanya dari Serial Monitor lokal |

`RX` adalah awalan simulasi, bukan data yang benar-benar diterima lewat radio. Perintah yang terlalu panjang dibuang sebagai satu baris; parser tidak mengeksekusi potongan akhirnya. `TARE` dan `CAL` ditolak selama masih ada scan menunggu perubahan berat.

## Referensi teknis

- [NXP: datasheet MFRC522](https://www.nxp.com/docs/en/data-sheet/MFRC522.pdf) - jenis reader dan antarmuka chip.
- [miguelbalboa/rfid](https://github.com/miguelbalboa/rfid) - library MFRC522, pembacaan UID, polling, dan halt tag.
- [bogde/HX711](https://github.com/bogde/HX711) dan [API HX711.h](https://github.com/bogde/HX711/blob/master/src/HX711.h) - driver, pemeriksaan siap, dan rumus konversi/kalibrasi.
- [SparkFun: Load Cell Amplifier HX711](https://www.sparkfun.com/sparkfun-load-cell-amplifier-hx711.html) - breakout dan fungsi kabel load cell; warna tetap harus dicocokkan dengan sensor aktual.
- [Espressif: GPIO ESP32](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/peripherals/gpio.html) - kemampuan GPIO ESP32 klasik.
