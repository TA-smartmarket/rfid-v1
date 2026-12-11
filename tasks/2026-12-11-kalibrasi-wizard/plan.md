# Rencana implementasi: kalibrasi terpandu, perintah inisial, dan konsol web ringkas

Dibuat 11 Desember 2026. Sumber: `docs/superpowers/specs/2026-12-11-kalibrasi-wizard-design.md` (selanjutnya "spec"). Detail tiap tugas ada di `todo.md` di folder yang sama.

## Ringkasan

Firmware mendapat wizard kalibrasi `C` (kosong → beban → massa), perintah inisial dengan alias dan huruf kecil, serta tombol GPIO25 baru: klik pendek untuk TARE dan tahan 2 detik untuk wizard. Status wizard dikirim lewat event `CAL_STARTED`, `CAL_ZERO_OK`, `CAL_LOAD_OK`, dan `CAL_ABORTED`. Web (`index.html` dan `monitor.html`) mendapat konsol satu baris per kejadian dan panel wizard. Format payload dan log `[SENSOR]` tidak berubah.

## Kondisi awal (diperiksa 11 Desember 2026)

- `python test/host/run.py`: 22 skenario lulus. `cd web && npm test`: 165 tes lulus. `pio run` berhasil.
- Tes host berupa satu file `test/host/test_main.cpp` (428 baris) yang meng-`#include` `src/main.cpp`; skenario dipilih lewat argumen dan didaftarkan di `run.py`.
- Konsol `index.html` dirender `web/js/ui.js` (`consoleLine`, `consoleSpan`, `rebuildConsole`); konsol `monitor.html` dirender terpisah di `web/js/monitor/main.js` (`consoleLine`). Keduanya mengirim perintah lewat `sendCommand()` dan tombol `[data-cmd]`.
- Simulator `web/js/sources/demo.js` meniru `handleCommand()` dan hanya mengenal nama perintah panjang berhuruf besar.
- Chromium Playwright 1248 terpasang di `%LOCALAPPDATA%\ms-playwright`, tetapi paket `playwright` tidak terpasang di repo maupun global.
- Hardware tidak dapat dipakai untuk uji: HX711 membaca raw 0 dan RC522 gagal tes SPI (`docs/status-dan-uji.md` jurnal 3.2).

## Keputusan arsitektur

- **Firmware tetap satu file `src/main.cpp`.** Panduan Arduino IDE menyuruh menyalin seluruh file ke satu sketch, dan tes host meng-`#include` file itu. Wizard ditulis sebagai satu blok fungsi berawalan `cal...` dengan state di satu struct.
- **Wizard berjalan sebagai layanan di `loop()`**: `serviceCalWizard()` dipanggil setelah `serviceHx711()` dan sebelum `serviceWeightEvents()`. `serviceWeightEvents()` langsung kembali selama wizard aktif.
- **Normalisasi perintah dilakukan sekali di `serviceSerial()`**: baris dipangkas dan diubah ke huruf besar sebelum awalan `RX` diperiksa. `handleCommand()` lalu memetakan inisial dan alias ke satu aksi.
- **Logika web murni dulu, DOM belakangan.** `console-format.js` dan `cal-wizard.js` tidak menyentuh DOM atau `Date.now()`, sehingga dapat dites dengan `node --test`. Komponen DOM panel wizard (`cal-panel.js`) dipakai bersama oleh kedua halaman.
- **Tes ditulis sebelum implementasi** untuk setiap tugas firmware dan modul web murni.
- **Gerbang skeleton (aturan pemilik).** Sebelum kode suatu fase ditulis, skeleton berisi deklarasi, konstanta, nama skenario tes, dan komentar TODO ditunjukkan kepada pemilik. Implementasi penuh dimulai setelah pemilik menyetujuinya.
- **Commit per titik cek** oleh Claude; push dilakukan pemilik.

## Urutan tugas

| Fase | Tugas | Ringkas |
| --- | --- | --- |
| 1. Firmware | 0 | Skeleton firmware (gerbang pemilik) |
| | 1 | Perintah inisial, huruf kecil, alias, `HELP` baru |
| | 2 | Wizard: jalur berhasil, event, pola bunyi |
| | 3 | Wizard: batal, timeout, gangguan HX711, perintah yang ditolak |
| | 4 | Tombol GPIO25: klik pendek TARE, tahan 2 detik wizard |
| | **Titik cek A** | Tes host + `pio run` + tinjauan pemilik → commit |
| 2. Web murni | 5 | Skeleton modul web (gerbang pemilik) |
| | 6 | Kontrak: `KNOWN_EVENTS` + simulator `demo.js` |
| | 7 | `cal-wizard.js` |
| | 8 | `console-format.js` |
| | **Titik cek B** | `npm test` |
| 3. Web UI | 9 | Konsol dan panel wizard `index.html` |
| | 10 | Konsol dan panel wizard `monitor.html` |
| | 11 | Verifikasi Playwright |
| | **Titik cek C** | Tes + Playwright + pemilik mencoba mode demo → commit |
| 4. Dokumen | 12 | Dokumen firmware dan hardware |
| | 13 | Status, changelog, dan dokumen web |
| | **Titik cek D** | Semua tes, build, grep, commit, tinjauan akhir |

Fase 2 hanya bergantung pada nama event dan perintah di spec, sehingga tugas 6–8 dapat dikerjakan paralel dengan fase 1 bila dibutuhkan. Tugas 9–10 menunggu tugas 6–8.

## Risiko dan penanganan

| Risiko | Dampak | Penanganan |
| --- | --- | --- |
| Perilaku tombol berubah sehingga skenario `tare_button` lama gagal | Sedang | Skenario ditulis ulang di tugas 4 sesuai spec 3.2, bukan dilonggarkan |
| `test_main.cpp` dan `main.cpp` makin panjang | Rendah | Helper tes wizard dikelompokkan; pemecahan file ditunda karena batasan satu sketch Arduino IDE |
| Ambang `CAL_RAW_QUIET_COUNTS` dan `CAL_LOAD_MIN_COUNTS` belum diukur | Sedang | Dites dengan data sintetis; dicatat sebagai nilai tuning sampai HX711 berfungsi |
| Paket `playwright` tidak ada | Sedang | Pasang di scratchpad dengan versi yang cocok dengan Chromium 1248; bila tidak cocok, unduh ulang browser lewat `npx playwright install chromium` |
| Simulator dan firmware berbeda perilaku wizard | Sedang | Tes integrasi `demo.test.mjs` memakai urutan event yang sama dengan skenario host `cal_wizard` |
| Hardware tidak dapat dipakai | Tinggi untuk klaim | Semua hasil dicatat sebagai "lulus tes host/Playwright"; rencana uji di perangkat ditambahkan ke `docs/status-dan-uji.md` |

## Pertanyaan terbuka

Tidak ada. Nilai tuning dan risiko di atas sudah ditinjau pemilik bersama spec.
