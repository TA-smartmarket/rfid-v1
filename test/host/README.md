# Uji logika firmware

Jalankan dari root proyek dengan Python dan g++ tersedia di PATH:

```text
python test/host/run.py
```

Runner mengompilasi `src/main.cpp` dan `src/net.cpp` yang sebenarnya dengan pengganti API Arduino,
HX711, MFRC522, SPI, Preferences, WiFi, dan esp-mqtt (`mocks.hpp`). Daftar skenario ada di variabel
`scenarios` pada `run.py` (49 skenario per 15 Desember 2026). Setiap skenario berjalan di proses baru.
Semua file hasil kompilasi dibuat di direktori sementara dan dibersihkan otomatis.
Output JSON diperiksa agar tetap valid, dengan `simulated: false` dan tanpa field `delivered`.

Skenario jaringan (`net_*`) menguji konfigurasi Wi-Fi/broker, sambungan dan LWT, antrean offline,
perintah dari topik `cmd` (sejak 14 Des 2026: wizard, `NET`, `WIFI`, penolakan `MQTT`/`CAL`/jaringan
aktif, gema tersensor, perintah lebih dari 40 byte), dan cadangan jaringan Wi-Fi yang gagal
(`net_wifi_fallback`).

Skenario RFID menguji validasi reader (tes tulis-baca SPI, register uji dikembalikan,
reader putus dilaporkan sekali, pulih dan antena ter-reset diinisialisasi ulang) serta
penolakan UID acak/00/FF/panjang tidak standar sebelum `RFID_BUSY`.

Skenario mencakup startup, kalibrasi negatif 174 g, faktor tersimpan, RFID offline,
UID 10 byte, barang masuk/keluar, batas 20 g, scan bertumpuk/duplikat/timeout,
sensor putus/pulih, perintah RX, input invalid/panjang, tampilan kg, noise,
saturasi ADC, kegagalan penyimpanan, dan waktu yang melewati batas uint32.
Indikator (LED GPIO27, buzzer GPIO13) diuji per event: lama setiap pulsa,
LED mengikuti buzzer, event tanpa bunyi, prioritas pola, loop yang tertahan,
status kedip belum siap/sensor error, mati setelah pola termasuk saat millis
berputar, dan tetap melayani perintah serial saat menyala. Mock LEDC
memeriksa urutan setup timer sebelum attach/write dan kegagalan setup; suara
serta frekuensi output fisik belum diuji oleh tes host.

Tombol GPIO25 diuji dengan mock `digitalRead` (`tare_button`, `cal_button`): pull-up aktif,
pantulan 5 ms dan tekanan di bawah debounce diabaikan, klik pendek menjalankan TARE saat
dilepas, tahan 2 detik memulai wizard tanpa TARE saat dilepas, tombol diabaikan selama
wizard, penolakan membunyikan pola peringatan, dan penekanan yang melewati batas uint32 millis.

Perintah inisial (`command_aliases`): `H`/`S`/`T`/`R` beserta alias, huruf kecil, `RX T`/`RX S`,
penolakan perintah lokal lewat `RX`, dan teks `HELP` tanpa contoh massa ponsel.

Wizard kalibrasi `C`:
- `cal_wizard`: jalur berhasil dengan faktor lama, urutan event, nol dari langkah 1,
  berat benar tanpa TARE ulang, dan beban acuan diangkat tanpa alarm.
- `cal_wizard_uncalibrated`: kriteria diam berbasis counts saat faktor belum ada.
- `cal_wizard_abort`: batal dengan `X`, timeout 60 detik, faktor tidak valid, HX711 timeout,
  dan saturasi; status lama dipulihkan atau tidak sesuai jenis pembatalan.
- `cal_wizard_guards`: syarat mulai, perintah yang ditolak selama wizard, scan selama wizard,
  massa tidak valid, dan `millis()` yang berputar.

Build target nyata: `pio run`. Tes host tidak menguji timing listrik, SPI fisik,
flash NVS nyata, mounting load cell, atau akurasi berat. Urutan pengujian hardware
ada di `docs/status-dan-uji.md` bagian 2, dan wiring ada di `docs/panduan-hardware.md`
bagian 2.

Barang keluar (12 Desember 2026):
- `cart_list`: daftar barang firmware (UID ganda, penuh di barang ke-33, perintah `S`) dan
  pengosongan saat TARE, nol wizard, dan platform kosong.
- `match_field`: field `match` di semua payload, tepat setelah `delta_g`.
- `remove_by_weight`: data sesi `ens2` (85,4/135,0/373,0 g) keluar tanpa scan dengan berat cocok.
- `remove_no_match`, `match_tolerance` (10,0 g cocok, 10,1 g tidak), `remove_confirm` (scan
  konfirmasi sekali, jendela 10 detik).
- `wait_tag_scan`, `wait_tag_other_uid`, `wait_tag_timeout`, `wait_tag_weight_change`,
  `wait_tag_guards`: `REMOVAL_SCAN_NEEDED` dengan dua kandidat, scan susulan, penutupan sebagai
  `WEIGHT_CHANGED_UNPAIRED`, TARE/wizard ditolak, drift berhenti, dan gangguan HX711.

Wi-Fi dan MQTT (`net_*`, mock Wi-Fi, esp-mqtt, NVS): tanpa konfigurasi, perintah `WIFI`/`MQTT`/`NET` (hex, maksimal 3 jaringan, password tidak dicetak, ditolak dari `RX`), sambung Wi-Fi + broker (URI, akun, LWT, subscribe `cmd`, status retained), topik dan QoS `event`/`log`, ACK `Terkirim seq`, antrean offline 50 dengan urutan terjaga, dan perintah dari topik `cmd`.

Uji cepat `ens6` (`loose_load`, `readd_after_confirm`, `empty_sweep`): beban tanpa tag ikut menjadi kandidat dan tidak mengeluarkan barang bertag, barang yang dimasukkan lagi setelah scan konfirmasi menjadi `ITEM_ADDED`, toleransi 4% untuk barang ±400 g, dan sapu platform kosong (`match: "empty"`). Task publish `net_tx` hanya ada di build ESP32; tes host memakai jalur publish langsung.
