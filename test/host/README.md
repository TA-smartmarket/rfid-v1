# Uji logika firmware

Jalankan dari root proyek dengan Python dan g++ tersedia di PATH:

```text
python test/host/run.py
```

Runner mengompilasi `src/main.cpp` yang sebenarnya dengan pengganti API Arduino,
HX711, MFRC522, SPI, dan Preferences. Daftar skenario ada di variabel `scenarios`
pada `run.py` (22 skenario per 11 Desember 2026). Setiap skenario berjalan di proses baru.
Semua file hasil kompilasi dibuat di direktori sementara dan dibersihkan otomatis.
Output JSON diperiksa agar tetap valid serta berlabel simulasi dan belum terkirim.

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

Tombol TARE GPIO25 diuji dengan mock `digitalRead`: pull-up aktif, tekan pendek dan
pantulan 5 ms diabaikan, tahan 2 detik memicu satu TARE selagi ditekan, TARE ditolak
membunyikan pola peringatan, perintah Serial `TARE` tetap berfungsi, dan penekanan
yang melewati batas uint32 millis.

Build target nyata: `pio run`. Tes host tidak menguji timing listrik, SPI fisik,
flash NVS nyata, mounting load cell, atau akurasi berat. Urutan pengujian hardware
ada di `docs/status-dan-uji.md` bagian 2, dan wiring ada di `docs/panduan-hardware.md`
bagian 2.
