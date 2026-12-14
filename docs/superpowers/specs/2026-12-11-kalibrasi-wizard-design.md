# Desain: kalibrasi terpandu, perintah inisial, dan konsol web ringkas

Dibuat 11 Desember 2026 dari sesi brainstorming (sub-proyek A). Status per 11 Desember 2026: diimplementasikan (commit `7a38a71` firmware, `8d0301c` web); lulus tes host dan Playwright, belum diuji di hardware. Rencana: `tasks/2026-12-11-kalibrasi-wizard/`. Tambahan saat implementasi: lihat bagian 10. Status terkini hanya di `docs/status-dan-uji.md`.

## 1. Latar belakang

Kalibrasi sekarang memakai tiga langkah terpisah yang urutannya dijaga pengguna: `TARE` di platform kosong, taruh beban, lalu `CAL <gram>`. Kegagalan yang sering terjadi adalah lupa `TARE` atau menjalankannya saat platform belum kosong, sehingga `CAL` ditolak. Teks bantuan firmware juga masih mencontohkan `CAL 174` (massa nominal), padahal ponsel acuan terukur 207 g. Tombol fisik GPIO25 hanya dapat menjalankan TARE dengan ditahan 2 detik. Konsol web menampilkan JSON mentah yang terbungkus 4–5 baris per payload, ditambah baris `[TX-SIMULASI]` yang tidak informatif.

Sub-proyek B (daftar produk UID + berat nominal) dibahas terpisah dan tidak termasuk dokumen ini.

## 2. Keputusan pemilik

| No | Keputusan |
| --- | --- |
| A1 | Wizard kalibrasi dapat dimulai dari tombol fisik maupun dari web; keduanya memakai wizard yang sama di firmware |
| A2 | Semua perintah mendapat inisial; nama panjang tetap diterima sebagai alias; huruf kecil diterima; `RX T` berlaku |
| A3 | Wizard lengkap: titik nol diambil di dalam wizard, bukan dari `TARE` sebelumnya |
| A4 | Konsol web menampilkan satu baris ringkas per kejadian; JSON mentah dibuka dengan klik |
| — | Massa acuan (207 g) tidak disimpan di firmware; angka massa selalu diketik di Serial atau web |
| — | Klik pendek tombol = TARE; risiko TARE tidak sengaja diterima pemilik |
| — | Status wizard dikirim ke web lewat event JSON baru (pendekatan 1) |

## 3. Firmware

### 3.1 Perintah

Seluruh baris, termasuk awalan `RX`, diubah ke huruf besar dan dipangkas spasinya sebelum dibandingkan. Angka di luar langkah 3 wizard diperlakukan sebagai perintah tidak dikenal.

| Inisial | Alias | Fungsi | Lewat `RX` |
| --- | --- | --- | --- |
| `H` | `HELP` | Bantuan | Tidak |
| `S` | `STATUS`, `GET_STATUS` | Payload `STATUS` | Ya |
| `T` | `TARE` | TARE dengan syarat `tryTare()` yang sudah ada | Ya |
| `C` | — | Mulai wizard kalibrasi | Tidak |
| `X` | — | Batalkan wizard | Tidak |
| `R` | `RFID` | Inisialisasi ulang dan validasi RC522 | Tidak |
| angka, mis. `207` | — | Massa acuan dalam gram, hanya pada langkah 3 wizard | Tidak |
| — | `CAL <gram>` | Kalibrasi sekali jalan versi lama (perlu `T` lebih dulu); perhitungan dan syaratnya tidak berubah | Tidak |
| — | `PING` | Payload `PONG` | Ya |

Teks `HELP` ditulis ulang: daftar inisial, langkah wizard, dan tanpa contoh massa ponsel. Pesan `[CAL DITOLAK]` versi lama menyarankan `C`, bukan `CAL 174`.

### 3.2 Tombol GPIO25

| Aksi | Hasil |
| --- | --- |
| Klik pendek (30 ms sampai < 2 s) | TARE saat tombol **dilepas**. Ditolak: pola peringatan |
| Tahan 2 s | Wizard dimulai saat batas 2 s tercapai, selagi tombol masih ditekan. Melepas tombol sesudahnya tidak memicu TARE. Ditolak: pola peringatan |
| Selama wizard aktif | Tombol diabaikan, termasuk klik pendek dan tahan |

Debounce 30 ms (`BUTTON_DEBOUNCE_MS`) dan batas 2 s (konstanta yang kini bernama `CAL_HOLD_MS`) tetap dipakai.

### 3.3 Wizard

```text
IDLE --C / tahan tombol--> KOSONG --nol diam--> BEBAN --beban diam--> MASSA --angka valid--> IDLE
             |                  \_____________ X, 60 s tanpa kemajuan, HX711 error _____________/
             v                                           |
     [CAL DITOLAK]                                  CAL_ABORTED
```

**Syarat mulai:** tidak ada scan yang menunggu, HX711 online dan tidak saturasi, serta jendela 10 sampel penuh. Bila tidak terpenuhi, firmware mencetak `[CAL DITOLAK] ...` dan membunyikan pola peringatan, tanpa event (sama dengan TARE yang ditolak).

**Saat mulai:** offset dan status `tared` disimpan sebagai cadangan, lalu `tared = false`. Akibatnya `weight_g` bernilai `null` selama wizard dan LED berkedip pelan (belum siap). Grafik raw di web tetap berjalan.

**Langkah 1, kosong:** tunggu jendela raw diam selama `STABLE_HOLD_MS` (700 ms), lalu simpan `zeroRaw = rawMean`. Kriteria diam:
- Faktor lama ada: `rawRange / |faktor| ≤ STABLE_BAND_G` (5 g).
- Faktor belum ada: `rawRange ≤ CAL_RAW_QUIET_COUNTS`.

**Langkah 2, beban:** tunggu sampai `|rawMean − zeroRaw| ≥ max(10 × rawRange, CAL_LOAD_MIN_COUNTS)` dan jendela diam dengan kriteria yang sama selama 700 ms, lalu simpan `loadRaw = rawMean` dan `loadRange = rawRange`.

**Langkah 3, massa:** baris berisi angka saja diterima sebagai massa dalam gram (titik sebagai desimal).
- Ditolak dan tetap di langkah 3 (pesan + pola peringatan): bukan angka, tidak finite, atau `< CAL_MIN_MASS_G`. Batas bawah ini menangkap salah satuan, misalnya `0.207` yang dimaksud kilogram.
- Bila diterima: `faktor = (loadRaw − zeroRaw) / massa`. Validasi sama dengan `CAL` lama: finite, `|faktor| ≥ 0,000001`, dan `loadRange / |faktor| ≤ STABLE_BAND_G`. Gagal validasi membatalkan wizard seperti `X` (status lama dipulihkan) dan menghasilkan `CAL_ABORTED`.
- Berhasil: simpan faktor ke NVS, `rawOffset = zeroRaw`, `tared = true`, `calibrated = true`, `resetWindow()`. Firmware mencetak log `[CAL OK] Faktor=%.6f counts/g; tersimpan=...` dengan format yang sama seperti sekarang (dibaca web), lalu payload `CALIBRATION_OK`. Platform tidak perlu di-TARE ulang: berat terbaca mendekati massa acuan dan kembali mendekati 0 saat beban diangkat.

**Selama wizard:**
- `serviceWeightEvents()` tidak menghasilkan event berat dan tidak menjalankan kompensasi drift atau auto-zero.
- Scan RFID mendapat `RFID_SCAN_UNVERIFIED` (otomatis, karena berat tidak valid).
- `T`, `CAL <gram>`, `C`, dan `RX T` ditolak dengan pesan `[CAL] Wizard berjalan; ketik massa pada langkah 3 atau X untuk batal.`
- Angka pada langkah 1–2 ditolak dengan pesan bahwa massa baru diminta di langkah 3.
- `H`, `S`, `R`, `X`, `RX S`, dan `RX PING` tetap dilayani.

**Batal:**
- `X` atau tidak ada kemajuan langkah selama `CAL_STEP_TIMEOUT_MS`: offset dan `tared` cadangan dipulihkan, faktor lama tetap.
- `HX711_TIMEOUT` atau `HX711_SATURATION`: wizard dibatalkan tanpa memulihkan `tared`, karena gangguan sensor memang mewajibkan TARE ulang.
- Semua pembatalan mencetak `[CAL] Dibatalkan: <alasan>.` lalu payload `CAL_ABORTED`.

### 3.4 Konstanta baru

| Konstanta | Nilai awal | Keterangan |
| --- | --- | --- |
| `CAL_HOLD_MS` | 2.000 ms | Nama baru `TARE_HOLD_MS`; kini memulai wizard |
| `CAL_STEP_TIMEOUT_MS` | 60.000 ms | Batas tanpa kemajuan per langkah |
| `CAL_RAW_QUIET_COUNTS` | 2.500 counts | Kriteria diam bila faktor belum ada. Diturunkan dari noise diam 1–3 g dengan faktor sekitar −480 sampai −570 counts/g pada uji Oktober; nilai tuning, belum diukur ulang |
| `CAL_LOAD_MIN_COUNTS` | 25.000 counts | Perubahan raw minimum yang dianggap beban acuan (sekitar 50 g pada faktor Oktober); nilai tuning |
| `CAL_MIN_MASS_G` | 10 g | Massa acuan minimum yang diterima |

## 4. Event, bunyi, dan kontrak data

### 4.1 Event baru

Field payload tidak berubah. Untuk event wizard, `uid` dan `delta_g` bernilai `null`. `weight_g` bernilai `null` selama wizard karena `tared = false`; pada `CAL_ABORTED`, status lama dipulihkan lebih dulu sehingga `weight_g` dapat berisi berat.

| Event | Kapan |
| --- | --- |
| `CAL_STARTED` | Wizard dimulai; langkah 1 |
| `CAL_ZERO_OK` | Titik nol tersimpan; langkah 2 |
| `CAL_LOAD_OK` | Raw berbeban tersimpan; langkah 3 |
| `CALIBRATION_OK` | Sudah ada; kini juga dipakai di akhir wizard |
| `CAL_ABORTED` | Wizard batal; alasan ada di log `[CAL] Dibatalkan: ...` |

### 4.2 Pola indikator

Semua pola wizard memakai prioritas 2, sama dengan pola peringatan.

| Momen | Pola (ms) |
| --- | --- |
| `CAL_STARTED` | 1 bip 150 |
| `CAL_ZERO_OK` | 1 tik 50 |
| `CAL_LOAD_OK` | 2 tik: 50 nyala, 80 mati, 50 nyala |
| `CALIBRATION_OK` | 1 bip 500 (berlaku juga untuk `CAL <gram>` versi lama, yang sebelumnya tidak berbunyi) |
| `CAL_ABORTED`, angka tidak valid, `C` ditolak | Pola peringatan yang sudah ada: 3 bip cepat 60/60 |

Pemetaan event ditambahkan ke `EVENT_INDICATORS`. Angka tidak valid dan `C` yang ditolak memanggil `playPattern(PATTERN_WARNING)` langsung.

### 4.3 Dampak kontrak firmware–web

- `web/js/protocol.js`: empat event baru masuk `KNOWN_EVENTS`.
- `web/js/sources/demo.js`: simulator menerima inisial, huruf kecil, alias, `X`, angka massa, dan menjalankan wizard yang sama. Langkah 2 di mode demo memakai berat simulasi dari tombol demo tambah barang.
- Node-RED: event baru otomatis masuk log karena tidak termasuk `QUIET`; flow tidak diubah.
- Ekspor CSV tab Log otomatis memuat event baru.

## 5. Web (`index.html` dan `monitor.html`)

### 5.1 Konsol ringkas

Modul murni baru `web/js/console-format.js` dipakai kedua halaman. Masukannya baris Serial beserta hasil `parseLine()`; keluarannya baris tampilan `{ time, seq, head, body, level, raw }`.

```text
13:05:21  #147  TELEMETRY    0.000 kg · stabil · tare ✓
13:05:24  #148  RFID_SCAN    04AB12CD · 0.000 kg
13:05:27  #149  ITEM_ADDED   04AB12CD · +0.250 kg → 0.250 kg
13:05:30  >     T
13:05:30        [TARE OK] Offset=227589 counts. Tunggu pembacaan stabil lagi.
13:05:41  #150  CAL_ZERO_OK  langkah 2/3 · taruh beban acuan
```

- Level warna, memakai token status Monolith: `ok` untuk `ITEM_ADDED`, `ITEM_REMOVED`, `TARE_OK`, dan `CALIBRATION_OK`; `warn` untuk `RFID_INVALID`, `RFID_BUSY`, `RFID_SCAN_UNVERIFIED`, `TAG_TIMEOUT`, dan `CAL_ABORTED`; `error` untuk `WEIGHT_CHANGED_UNPAIRED`, `HX711_TIMEOUT`, `HX711_SATURATION`, dan `RFID_OFFLINE`; netral untuk sisanya.
- Klik baris payload membuka JSON mentah yang diformat di bawahnya; klik lagi menutupnya.
- Baris `[TX-SIMULASI]` tidak pernah ditampilkan.
- Kotak "sembunyikan json" diganti "sembunyikan TELEMETRY" (bawaan aktif). Kotak "sembunyikan [SENSOR]" tetap ada.
- Perintah yang dikirim dari web ditampilkan sebagai `> <perintah>`.
- Batas jumlah baris konsol yang sudah ada tetap berlaku.

### 5.2 Panel wizard

Modul murni baru `web/js/cal-wizard.js` menyusun status wizard dari event: `CAL_STARTED` → langkah 1, `CAL_ZERO_OK` → 2, `CAL_LOAD_OK` → 3, `CALIBRATION_OK` atau `CAL_ABORTED` → idle. Banner boot mengembalikan status ke idle. Bila 65 detik tidak ada event wizard, web juga kembali ke idle sebagai pengaman.

Di tab Konsol `index.html` dan kartu konsol `monitor.html`:
- Tombol cepat: **T Tare**, **S Status**, **C Kalibrasi**, **H Help** (`monitor.html` tetap memiliki Ping).
- Saat wizard aktif, panel menampilkan langkah dan instruksinya ("Langkah 2/3: taruh beban acuan"), tombol **Batal (X)**, dan isian **massa (g)** dengan tombol kirim yang hanya aktif di langkah 3.
- Placeholder input perintah: `T · S · C · X · H`. Datalist diperbarui; `CAL 174` dihapus.

### 5.3 Perbaikan kecil

`web/css/style.css` baris 222 (`.pending-tag b`) berhenti memakai `text-transform: uppercase`, sesuai `.claude/rules/web-monolith.md`.

## 6. Pengujian

**Tes host (`test/host/`), skenario baru atau yang disesuaikan:**
- Inisial, huruf kecil, dan alias untuk setiap perintah. `RX T` dan `RX S` diterima, sedangkan `RX C` ditolak.
- Klik pendek menjalankan TARE saat dilepas, bukan saat ditekan. Pantulan 5 ms diabaikan.
- Tahan 2 s memulai wizard tanpa TARE saat dilepas. Tombol diabaikan selama wizard.
- Wizard lengkap dengan faktor positif dan negatif:
  - faktor tersimpan di mock NVS;
  - `rawOffset` sama dengan titik nol;
  - berat mendekati massa acuan;
  - urutan event `CAL_STARTED` → `CAL_ZERO_OK` → `CAL_LOAD_OK` → `CALIBRATION_OK`.
- Wizard tanpa faktor lama, memakai kriteria `CAL_RAW_QUIET_COUNTS`.
- Batal dengan `X`: offset dan `tared` lama pulih, faktor tidak berubah.
- Timeout 60 s pada tiap langkah menghasilkan `CAL_ABORTED`.
- `HX711_TIMEOUT` selama wizard menghasilkan `CAL_ABORTED`, dan `tared` tidak dipulihkan.
- Angka tidak valid (`abc`, `0`, `5`) ditolak dan wizard tetap di langkah 3.
- Scan selama wizard menghasilkan `RFID_SCAN_UNVERIFIED`. `T` dan `CAL 207` ditolak selama wizard.
- Pola bunyi setiap event wizard. `millis()` yang berputar selama wizard ditangani.
- Skenario tombol TARE lama disesuaikan dengan perilaku baru.

**Tes unit web:**
- `console-format`: setiap level, `[TX-SIMULASI]` tersembunyi, gema perintah, dan baris tidak dikenal.
- `cal-wizard`: semua transisi, boot, dan pengaman 65 detik.
- `KNOWN_EVENTS` memuat event baru.
- Integrasi simulator: wizard lewat `demo.js` sampai `CALIBRATION_OK`, termasuk batal dan input huruf kecil.

**Browser:** Playwright + Chrome dalam mode demo, untuk `index.html` dan `monitor.html`, ukuran 1366×768 dan 390 px. Yang diperiksa: konsol ringkas, klik membuka JSON, wizard dari tombol C sampai selesai, batal, dan tanpa error console.

**Build:** `pio run`.

**Hardware:** belum dapat diuji karena per 11 Desember 2026 HX711 membaca raw 0 dan RC522 gagal tes SPI (`docs/status-dan-uji.md` jurnal 3.2). Status fitur ini dicatat sebagai "lulus tes host/Playwright", dan rencana uji wizard di perangkat ditambahkan ke `docs/status-dan-uji.md` bagian 2.

## 7. Dokumen yang diperbarui

- `docs/panduan-hardware.md`:
  - bagian 2.4: tabel pola;
  - bagian 2.5: tombol;
  - bagian 4: kalibrasi lewat wizard, dengan `CAL <gram>` sebagai cara lama;
  - bagian 5: tabel perintah.
- `docs/firmware.md`: tabel event, wizard, dan konstanta baru.
- `docs/status-dan-uji.md`: baris status dan rencana uji.
- `docs/CHANGELOG.md`.
- `CLAUDE.md`: baris perintah firmware.
- `web/README.md`: konsol dan panel wizard.

## 8. Di luar lingkup

- Sub-proyek B: daftar produk UID + berat nominal.
- Deteksi raw HX711 nol atau konstan (celah yang sudah tercatat).
- `demo.js` yang belum memancarkan `RFID_INVALID`/`RFID_OFFLINE`.
- Perubahan format payload atau log `[SENSOR]`.

## 9. Risiko

| Risiko | Penanganan |
| --- | --- |
| Klik pendek tidak sengaja menjalankan TARE saat ada barang | Diterima pemilik. Syarat `tryTare()` tetap berlaku (berat diam, tidak ada scan menunggu); dicatat sebagai batasan |
| TARE dari tombol kini terjadi saat dilepas, sedikit lebih lambat | Dicatat di panduan; bunyi "tik" sistem siap tetap menandai TARE selesai |
| `CAL_RAW_QUIET_COUNTS` dan `CAL_LOAD_MIN_COUNTS` belum diukur ulang | Nilai tuning; dicatat di `docs/firmware.md` dan diukur saat HX711 berfungsi |
| Pengguna mengetik massa dalam kilogram | Ditolak oleh `CAL_MIN_MASS_G` (10 g) |
| Web tersambung di tengah wizard tidak mengetahui langkahnya | Bridge mengirim ulang riwayat event; Web Serial langsung kembali idle lewat pengaman 65 detik, dan firmware tetap menjaga wizard |

## 10. Tambahan saat implementasi

- **Beban acuan diangkat tanpa alarm (`calLoadOnPlatform`).** Spec tidak membahas apa yang terjadi saat beban acuan diangkat setelah kalibrasi; tanpa penanganan, firmware melaporkan `WEIGHT_CHANGED_UNPAIRED` (alarm 3 bip panjang). Setelah `CALIBRATION_OK` (wizard maupun `CAL <gram>`) dan setelah wizard batal dengan pemulihan, perubahan berat tanpa scan diserap ke berat acuan tanpa event sampai platform kembali kosong (|berat| < 20 g). Scan yang menunggu tetap dipasangkan normal; TARE menghapus penanda ini.
- **Konsol web membuang penanda `*** ... ***`** dari baris log firmware agar lebih mudah dibaca; baris aslinya tetap ada di Serial.
- **Renderer DOM bersama** (`web/js/console-view.js`, `web/css/console.css`) dipakai kedua halaman, selain modul murni yang direncanakan.
- **`R`/`RFID` di simulator demo** mencetak hasil validasi tiruan; sebelumnya perintah itu tidak dikenal di mode demo.
