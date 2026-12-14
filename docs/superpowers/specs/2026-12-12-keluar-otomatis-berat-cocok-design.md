# Desain: barang keluar otomatis dengan berat cocok, penghapusan katalog contoh, dan kartu label yang dapat digeser

Dibuat 12 Desember 2026 dari sesi brainstorming. Status per 12 Desember 2026: diimplementasikan (commit `73e76bd`, `befb666`, `58145da`, `10b32dc`, `c99e150`, dan dokumen); lulus tes host, unit test web, dan Playwright mode demo; belum diuji di hardware. Rencana: `tasks/2026-12-12-keluar-otomatis/`. Perubahan saat implementasi: bagian 14. Status terkini hanya di `docs/status-dan-uji.md`.

## 1. Latar belakang

Pada sesi uji `ens2` (12 Desember 2026, data di `logs/sesi/2026-12-12_171716_ens2/`, tidak masuk repo), pemilik memasukkan tiga barang dengan scan, lalu mengeluarkannya tanpa scan.

| Langkah | Event firmware | Delta |
| --- | --- | --- |
| Scan `64F140CE`, barang masuk | `ITEM_ADDED` | +85,4 g |
| Scan `D4B83ECE`, barang masuk | `ITEM_ADDED` | +135,0 g |
| Scan `14C03ECE`, barang masuk | `ITEM_ADDED` | +373,0 g |
| Barang ketiga diangkat tanpa scan | `WEIGHT_CHANGED_UNPAIRED` | −377,8 g |
| Barang kedua diangkat tanpa scan | `WEIGHT_CHANGED_UNPAIRED` | −136,7 g |
| Barang pertama diangkat tanpa scan | `WEIGHT_CHANGED_UNPAIRED` | −84,6 g |

Keranjang web tidak berkurang, sehingga pemilik menghapus ketiga barang secara manual. Perilaku ini sesuai aturan lama (`docs/firmware.md` bagian 3.2: "Berat saja tidak menentukan identitas barang").

Akar masalahnya adalah posisi reader. RC522 berada di luar troli, sehingga tag hanya dapat discan saat barang dipegang. Saat masuk, scan terjadi sebelum berat naik, dan firmware sudah menangani urutan ini. Saat keluar, barang harus diangkat dulu sebelum dapat discan, sehingga berat turun lebih dulu. Firmware hanya memasangkan scan yang datang sebelum perubahan berat, jadi penurunan berat langsung dilaporkan sebagai `WEIGHT_CHANGED_UNPAIRED` dan buzzer berbunyi alarm.

Data `ens2` juga menunjukkan bahwa berat keluar sangat dekat dengan berat masuk: selisihnya 4,8 g, 1,7 g, dan 0,8 g. Ketiga barang juga jauh berbeda beratnya satu sama lain.

## 2. Keputusan pemilik

| No | Keputusan |
| --- | --- |
| R1 | Barang keluar tanpa scan adalah alur normal. Scan hanya wajib saat masuk |
| R2 | Bila penurunan berat cocok dengan lebih dari satu barang, sistem meminta scan susulan; barang yang sudah diangkat masih di tangan, sehingga dapat langsung ditempel ke reader |
| R3 | Logika pencocokan ditempatkan di firmware (pendekatan A), agar berlaku juga di jalur final UART ke ESP32-S3 dan agar indikator lokal benar |
| R4 | Toleransi pencocokan tetap ±10 g, sama di firmware dan web |
| R5 | Istilah untuk pencocokan berat adalah "berat cocok" |
| R6 | `web/catalog.json` (13 produk contoh) dihapus karena master produk dikerjakan anggota tim lain. Simulator memakai daftar UID dan berat tanpa nama dan harga. Katalog lokal di browser tetap ada |
| R7 | Kartu label di tampilan 3D dapat digeser, murni sebagai elemen tampilan |
| R8 | State baru diberi nama `WAIT_TAG` |

## 3. Aturan baru

Satu scan UID dipasangkan dengan satu perubahan berat stabil minimal 20 g dalam 10 detik. Urutannya mengikuti arah barang: barang masuk discan sebelum berat naik, sedangkan barang keluar boleh discan setelah berat turun. Barang yang keluar tanpa scan diidentifikasi dari daftar barang di troli bila tepat satu barang memiliki berat masuk dalam ±10 g dari penurunan berat.

Aturan masuk tidak berubah. Kenaikan berat tanpa scan tetap menghasilkan `WEIGHT_CHANGED_UNPAIRED`.

## 4. Firmware

### 4.1 Daftar barang

Firmware menyimpan daftar barang di RAM. Setiap entri berisi UID dan berat saat masuk (`delta_g` dari `ITEM_ADDED`). Kapasitasnya `CART_MAX` = 32 entri.

| Kejadian | Perlakuan daftar |
| --- | --- |
| `ITEM_ADDED` | UID ditambahkan. Bila UID sudah ada, beratnya diperbarui |
| `ITEM_REMOVED` (semua jenis) | UID dihapus. Bila UID tidak ada di daftar, event tetap dikirim dan log mencatatnya |
| Boot | Daftar kosong |
| TARE (perintah `T`, klik pendek tombol, `RX T`, atau langkah kosong wizard kalibrasi yang menghasilkan `CAL_ZERO_OK`) | Daftar dikosongkan |
| Platform kembali kosong: berat stabil, \|berat\| < 20 g, state `IDLE`, daftar tidak kosong | Daftar dikosongkan; log `[KERANJANG] Platform kosong; daftar barang dikosongkan (n barang).` Tanpa event JSON |
| Daftar penuh saat `ITEM_ADDED` | Event tetap dikirim, barang tidak disimpan, log peringatan. Barang itu nanti keluar sebagai `WEIGHT_CHANGED_UNPAIRED` |

Pengosongan saat platform kosong menambal selisih antara daftar firmware dan keranjang web, misalnya setelah pemilik menghapus barang secara manual di web.

### 4.2 State dan transisi

State: `IDLE`, `WAIT_WEIGHT` (scan menunggu perubahan berat, sudah ada), dan `WAIT_TAG` (berat sudah turun dan cocok dengan beberapa barang; firmware menunggu scan).

**Kandidat** adalah barang di daftar dengan |penurunan berat − berat masuk| ≤ `MATCH_TOLERANCE_G` (10 g).

| State | Masukan | Keluaran dan state berikutnya |
| --- | --- | --- |
| `IDLE` | Berat turun ≥ 20 g, tepat 1 kandidat | `ITEM_REMOVED` (uid kandidat, `match: "weight"`), tetap `IDLE`. UID dicatat sebagai barang yang baru keluar otomatis untuk konfirmasi |
| `IDLE` | Berat turun ≥ 20 g, ≥ 2 kandidat | `REMOVAL_SCAN_NEEDED`, pindah ke `WAIT_TAG` |
| `IDLE` | Berat turun ≥ 20 g, 0 kandidat | `WEIGHT_CHANGED_UNPAIRED`, tetap `IDLE` |
| `IDLE` | Berat naik ≥ 20 g | `WEIGHT_CHANGED_UNPAIRED`, tetap `IDLE` (tidak berubah) |
| `IDLE` | Scan UID yang keluar otomatis ≤ 10 dtk sebelumnya | Konfirmasi: tanpa event JSON, log `[RFID] UID=… sudah keluar (berat cocok); scan dianggap konfirmasi.`, pola `PATTERN_READY`. Tidak memulai `WAIT_WEIGHT`. Konfirmasi hanya berlaku sekali |
| `IDLE` | Scan lain | Seperti sekarang: `RFID_SCAN` lalu `WAIT_WEIGHT`, atau `RFID_SCAN_UNVERIFIED` |
| `WAIT_WEIGHT` | Berat naik ≥ 20 g | `ITEM_ADDED` (`match: "scan_before"`), ke `IDLE` |
| `WAIT_WEIGHT` | Berat turun ≥ 20 g | `ITEM_REMOVED` (`match: "scan_before"`), ke `IDLE` |
| `WAIT_WEIGHT` | 10 dtk tanpa perubahan | `TAG_TIMEOUT`, ke `IDLE` (tidak berubah) |
| `WAIT_WEIGHT` | Scan lain | `RFID_BUSY` (tidak berubah) |
| `WAIT_TAG` | Scan UID kandidat | `ITEM_REMOVED` (uid tersebut, `delta_g` = penurunan tadi, `match: "scan_after"`), ke `IDLE` |
| `WAIT_TAG` | Scan UID bukan kandidat | `WEIGHT_CHANGED_UNPAIRED` untuk penurunan tadi, ke `IDLE`, lalu scan diproses seperti scan di `IDLE` |
| `WAIT_TAG` | Berat berubah lagi ≥ 20 g dari berat setelah penurunan | `WEIGHT_CHANGED_UNPAIRED` untuk penurunan tadi, ke `IDLE`, lalu perubahan baru dievaluasi seperti di `IDLE` |
| `WAIT_TAG` | 10 dtk tanpa scan | `WEIGHT_CHANGED_UNPAIRED` untuk penurunan tadi, ke `IDLE` |
| `WAIT_TAG` | `HX711_TIMEOUT` atau `HX711_SATURATION` | Event gangguan itu saja; `WAIT_TAG` dibatalkan tanpa event tambahan |

Ketentuan tambahan:

- `RFID_SCAN` hanya dikirim untuk scan yang memulai `WAIT_WEIGHT`. Scan kandidat di `WAIT_TAG` dan scan konfirmasi tidak mengirim `RFID_SCAN`.
- Validasi UID (`RFID_INVALID`) dan cooldown UID tetap berjalan sebelum semua aturan di atas.
- Scan kandidat di `WAIT_TAG` tidak memerlukan berat stabil, karena penurunan berat sudah terukur.
- Berat acuan diperbarui ke berat setelah penurunan saat penurunan terdeteksi, sehingga penurunan itu hanya dilaporkan sekali.
- Koreksi drift dihentikan selama `WAIT_TAG`, sama seperti selama `WAIT_WEIGHT`.
- Perintah yang ditolak selama scan menunggu (TARE, kalibrasi) juga ditolak selama `WAIT_TAG`.
- Wizard kalibrasi tidak dapat dimulai selama `WAIT_TAG`, mengikuti aturan yang sama.

### 4.3 Parameter baru

| Parameter | Nilai | Keterangan |
| --- | --- | --- |
| `MATCH_TOLERANCE_G` | 10 g | Selisih maksimum antara penurunan berat dan berat masuk. Nilai awal; perlu diuji dengan barang berat |
| `CART_MAX` | 32 | Kapasitas daftar barang di RAM |

Batas waktu `WAIT_TAG` dan jendela konfirmasi memakai `TAG_TIMEOUT_MS` (10 detik) yang sudah ada.

### 4.4 Log dan indikator

Banner log manusia ditambahkan untuk barang keluar:

```text
*** [ITEM_REMOVED] UID=14C03ECE | berkurang=0.378 kg | berat cocok | total=0.218 kg ***
```

Keterangan cara pencocokan: `berat cocok`, `scan setelah angkat`, atau `scan sebelum angkat`.

Perintah `S` (status) menampilkan isi daftar, misalnya `[KERANJANG] 3 barang: 64F140CE 85.4 g, D4B83ECE 135.0 g, 14C03ECE 373.0 g`.

Log `[SENSOR]` tidak berubah. `scan_pending` tetap hanya berarti `WAIT_WEIGHT`.

| Kejadian | Pola LED dan buzzer |
| --- | --- |
| `ITEM_REMOVED` (semua jenis) | `PATTERN_REMOVED`, tidak berubah |
| `REMOVAL_SCAN_NEEDED` | `PATTERN_SCAN_NEEDED` baru: prioritas 2, langkah {200, 150, 200} ms (dua bip sedang) |
| Scan konfirmasi | `PATTERN_READY` |
| `WEIGHT_CHANGED_UNPAIRED` | `PATTERN_ALARM`, tidak berubah |

`REMOVAL_SCAN_NEEDED` ditambahkan ke tabel `EVENT_INDICATORS`.

## 5. Kontrak payload

**Field baru `match`** ada di semua payload JSON.

| Event | Nilai `match` |
| --- | --- |
| `ITEM_ADDED` | `"scan_before"` |
| `ITEM_REMOVED` | `"scan_before"`, `"scan_after"`, atau `"weight"` |
| Event lain | `null` |

**Event baru `REMOVAL_SCAN_NEEDED`**: `uid` bernilai null, `delta_g` berisi penurunan berat (negatif), `weight_g` berisi berat saat ini. Daftar kandidat tidak dikirim; web dan koordinator menghitungnya dari keranjang masing-masing.

```json
{"device_id":"TROLLEY_SENSOR_01","seq":90,"uptime_ms":400120,"event":"REMOVAL_SCAN_NEEDED","uid":null,"weight_g":510.2,"delta_g":-85.1,"match":null,"stable":true,"calibrated":true,"tared":true,"hx711_online":true,"simulated":true,"delivered":false,"transport":"serial_placeholder"}
```

Kasus ambigu yang tidak terselesaikan dilaporkan dengan `WEIGHT_CHANGED_UNPAIRED` yang sudah ada, dengan `delta_g` penurunan yang sama.

Konsumen yang belum diperbarui tetap dapat membaca payload, karena field tambahan diabaikan dan `ITEM_REMOVED` tetap membawa `uid` dan `delta_g`.

## 6. Web

### 6.1 Parser dan keranjang

- `web/js/protocol.js`: `REMOVAL_SCAN_NEEDED` masuk `KNOWN_EVENTS`. `match` boleh tidak ada (log lama), `null`, atau salah satu dari tiga nilai; nilai lain ditolak.
- `web/js/cart.js`:
  - Konstanta `MATCH_TOLERANCE_G = 10` dan fungsi `matchTolerance()` menggantikan `weightTolerance()` (sebelumnya max(20 g, 15%)). Peringatan `REMOVED_MISMATCH` memakai fungsi ini.
  - `ITEM_REMOVED`: pesan menyebut cara pencocokan, misalnya "Keluar: 14C03ECE (−377,8 g, berat cocok)". Tanpa `match`, pesan seperti sekarang.
  - `REMOVAL_SCAN_NEEDED`: `pending` = `{ uid: null, mode: 'scan-out', startedAt, deltaG, candidates }`. Kandidat dihitung web dari isi keranjang dengan toleransi yang sama. Notifikasi level warn: "Berat turun 85,1 g; cocok dengan 2 barang: A, B. Scan barang yang barusan diangkat."
  - `pending` mode `scan-out` selesai saat `ITEM_REMOVED` atau `WEIGHT_CHANGED_UNPAIRED` datang. Cadangan `tick()` tetap berlaku bila event hilang.
- `web/js/main.js`, `ui.js`, `scene.js`: banner pending mode `scan-out` menampilkan "BERAT TURUN · SCAN BARANG YANG DIANGKAT" beserta nama kandidat. Banner di 3D berjangkar ke posisi troli, bukan ke bola. Bola kandidat tidak disorot. `REMOVAL_SCAN_NEEDED` memunculkan toast dan bunyi peringatan yang sudah ada.
- `web/js/console-format.js`: `REMOVAL_SCAN_NEEDED` berlevel warn.
- `web/js/chart.js` dan `web/js/monitor/status-view.js`: penanda baru `?` berlabel "Minta scan". `web/js/monitor/sensor-state.js` ikut mengenali event ini.

### 6.2 Simulator, bridge, dan Node-RED

- `web/js/sources/demo.js` meniru aturan firmware baru: daftar barang, pencocokan berat, `REMOVAL_SCAN_NEEDED`, `scan_after`, konfirmasi, dan field `match`. Daftar produk demo (`DEMO_PRODUCTS`) ditanam di kode sebagai UID dan berat tanpa nama dan harga. Daftar ini sengaja memuat dua barang dengan berat berselisih ≤ 20 g agar kasus ambigu muncul. Skenario otomatis mengeluarkan barang tanpa scan dan, pada kasus ambigu, mensimulasikan scan susulan.
- `web/tools/bridge/bridge.mjs --demo` memakai `DEMO_PRODUCTS` yang sama.
- Hash keluaran pada tes determinisme `web/test/demo.test.mjs` pasti berubah karena perilaku simulator berubah. Hash direkam ulang dan alasannya dicatat di pesan commit.
- `web/tools/bridge/nodered.mjs`: kiriman `kind: 'catalog'` dan `catalogItem()` dihapus.
- `web/nodered/build-flow.mjs`: penanganan katalog dihapus, `REMOVAL_SCAN_NEEDED` ditampilkan di log dashboard, lalu `smart-market-sensor.json` dibangun ulang. Isi troli di dashboard Node-RED hanya menampilkan UID. Deploy ke server tim dilakukan pemilik.

## 7. Katalog

- `web/catalog.json` dihapus, beserta `loadCatalog()` (fetch) di `web/js/main.js` dan pemuat katalog di `bridge.mjs`.
- Class `Catalog` hanya memegang katalog lokal. `base` dan `mergedToJSON()` dihapus.
- Badge LOKAL di tab Katalog dihapus karena semua entri lokal. Teks petunjuk diperbarui.
- Ekspor menghasilkan `katalog-lokal.json` berisi katalog lokal. Impor tetap menerima bentuk `{UID: entri}` dan `{products: {...}}`.
- Key localStorage `smt.catalog.local.v1` tidak diubah, sehingga tag yang sudah didaftarkan di browser tetap ada.
- Di mode demo, barang tampil sebagai UID dengan tanda "Belum terdaftar di katalog".

## 8. Kartu label yang dapat digeser

Kartu label adalah elemen HTML `.item-label` di samping troli 3D, yang terhubung ke bola lewat garis penunjuk.

- Menekan kartu lalu menggeser lebih dari 5 px memulai penggeseran. Kartu mengikuti pointer (pointer events dan pointer capture), untuk mouse maupun sentuh. Kamera tidak ikut berputar karena kartu berada di overlay, bukan di canvas.
- Gerakan kurang dari 5 px tetap dianggap klik yang memilih barang, seperti sekarang.
- Setelah dilepas, kartu disematkan di posisi tersebut. Posisi disimpan sebagai fraksi ukuran overlay dan dijepit di dalam overlay, sehingga tetap terlihat saat jendela diubah ukurannya. Kartu tersemat dikeluarkan dari penataan kolom otomatis (`placeColumn`), sehingga kartu lain tetap rapi.
- Garis penunjuk ditarik dari tepi bola ke sisi kartu yang terdekat (kiri atau kanan) dengan siku yang sama seperti sekarang.
- Klik ganda pada kartu mengembalikannya ke penataan otomatis. Sematan hilang saat barang keluar dari keranjang. Posisi tidak disimpan antar-muat ulang.
- Kursor `grab` dan `grabbing`; selama digeser kartu diberi border terang dengan token Monolith.
- Perhitungan jepit dan sisi jangkar garis ditulis sebagai fungsi murni di `web/js/labels.js`.

Fitur ini tidak mengubah keranjang, firmware, atau kontrak.

## 9. Pengujian

### 9.1 Tes host firmware (`python test/host/run.py`)

1. Data `ens2`: tambah 85,4 g, 135,0 g, dan 373,0 g, lalu turun 377,8 g. Hasil: `ITEM_REMOVED` `14C03ECE`, `match: "weight"`.
2. Ambigu (85 g dan 86 g): `REMOVAL_SCAN_NEEDED`, scan kandidat, lalu `ITEM_REMOVED` dengan `match: "scan_after"`.
3. Ambigu, lalu 10 detik berlalu: `WEIGHT_CHANGED_UNPAIRED`.
4. Ambigu, lalu scan UID bukan kandidat: `WEIGHT_CHANGED_UNPAIRED` disusul `RFID_SCAN`, dan state menjadi `WAIT_WEIGHT`.
5. Ambigu, lalu berat berubah lagi ≥ 20 g: `WEIGHT_CHANGED_UNPAIRED` untuk penurunan pertama.
6. Tanpa kandidat: `WEIGHT_CHANGED_UNPAIRED`.
7. Scan konfirmasi ≤ 10 detik: tidak ada `RFID_SCAN` maupun `TAG_TIMEOUT`. Setelah 10 detik, scan UID yang sama diproses normal.
8. Scan lalu berat turun: `ITEM_REMOVED` dengan `match: "scan_before"`.
9. Batas toleransi: selisih tepat 10,0 g cocok; 10,1 g tidak.
10. Daftar dikosongkan saat TARE dan saat platform kosong; barang ke-33 tidak disimpan; UID ganda memperbarui berat.
11. `match` bernilai `null` pada event lain; `ITEM_ADDED` selalu `"scan_before"`.
12. TARE dan wizard ditolak selama `WAIT_TAG`; gangguan HX711 membatalkan `WAIT_TAG`.

### 9.2 Unit test web (`cd web && npm test`)

- `protocol`: validasi `match` dan event baru.
- `cart`: pending `scan-out`, perhitungan kandidat, `matchTolerance` 10 g, pesan "berat cocok", dan `REMOVED_MISMATCH`.
- `catalog`: hanya katalog lokal; ekspor dan impor.
- `nodered`: tanpa katalog, event baru diteruskan.
- `demo`: skenario keluar otomatis, ambigu dengan scan susulan, dan konfirmasi; hash determinisme baru.
- `labels`: fungsi jepit dan sisi jangkar.

### 9.3 Playwright dan Chrome

Mode demo: keluar otomatis, banner minta scan, penggeseran kartu label (geser, klik tetap memilih, klik ganda mengembalikan), dan tab Katalog tanpa produk contoh. Tidak ada error di console.

### 9.4 Rencana uji hardware (dijalankan pemilik)

1. Ulang `ens2`: tiga barang masuk dengan scan, lalu keluar tanpa scan. Harapan: tiga `ITEM_REMOVED` dengan `match: "weight"` dan pola `PATTERN_REMOVED`, tanpa alarm.
2. Dua barang dengan berat berselisih ≤ 20 g: angkat salah satu. Harapan: pola minta scan; scan barang itu menghasilkan `ITEM_REMOVED` dengan `match: "scan_after"` untuk UID yang benar.
3. Barang berat (≥ 750 g, bila tersedia): masuk lalu keluar tanpa scan. Catat selisih berat untuk menilai toleransi 10 g.
4. Scan konfirmasi setelah keluar otomatis: tidak ada alarm dan tidak ada `TAG_TIMEOUT`.

Hasil dicatat di jurnal `docs/status-dan-uji.md` dengan folder sesi di `logs/sesi/` sebagai bukti.

## 10. Dokumen yang diubah

- `docs/firmware.md`: bagian 3.2 (aturan dan diagram), kalimat "Berat saja tidak menentukan identitas barang" diganti, bagian 4 (payload dan event), tabel parameter (`MATCH_TOLERANCE_G`, `CART_MAX`), dan baris katalog di bagian 1.
- `docs/panduan-hardware.md`: bagian 2.4 (pola baru) dan keluaran perintah `S`.
- `.claude/rules/kontrak-firmware-web.md`: firmware kini menyimpan daftar barang untuk pencocokan, event baru, dan field `match`.
- `web/README.md`: katalog, simulator, dan kartu label.
- `CLAUDE.md`: kalimat aturan inti ditambah alur keluar.
- `docs/status-dan-uji.md` (tabel status) dan `docs/CHANGELOG.md`.

## 11. Urutan pengerjaan

Setiap langkah satu commit; Claude membuat commit, pemilik melakukan push. Setiap langkah diakhiri checkpoint.

1. Spec ini.
2. Penghapusan katalog contoh (web, bridge, Node-RED).
3. Firmware: daftar barang, `WAIT_TAG`, kontrak, dan tes host.
4. Web: parser, keranjang, dan UI untuk event baru.
5. Simulator, bridge demo, flow Node-RED, dan hash determinisme baru.
6. Dokumen.
7. Kartu label yang dapat digeser.
8. Pemilik: upload firmware, uji hardware, dan deploy flow Node-RED.

Setelah langkah 7, status yang benar adalah "lulus tes host-mock dan Playwright, belum diuji di hardware". Status naik setelah langkah 8.

## 12. Batasan dan risiko

- Dua barang dengan berat masuk berselisih ≤ 20 g dapat menjadi kandidat bersama untuk satu penurunan, sehingga keluarnya memerlukan scan.
- Toleransi 10 g gagal secara aman: penurunan yang menyimpang lebih dari 10 g menjadi `WEIGHT_CHANGED_UNPAIRED`, bukan barang lain yang dikeluarkan. Risikonya, barang berat dapat tidak cocok. Pada `ens2`, barang 373 g menyimpang 4,8 g (sekitar 1,3%); bila galat sebanding dengan berat, barang sekitar 750 g ke atas dapat melewati 10 g. Ini belum diuji.
- Dua barang yang diangkat bersamaan tidak dicocokkan dan menjadi `WEIGHT_CHANGED_UNPAIRED`.
- Barang di bawah 20 g tetap tidak terdeteksi.
- Daftar barang di firmware hilang saat restart. Karena TARE wajib dilakukan di platform kosong setiap boot, keadaan ini konsisten dengan prosedur. Keranjang web tetap dipertahankan setelah restart, sehingga dapat berbeda dari daftar firmware sampai pemilik membersihkannya.
- Daftar firmware dapat berbeda dari keranjang web setelah penghapusan manual. Pengosongan saat platform kosong menambal sebagian besar kasus; sisanya terlihat sebagai `REMOVED_UNKNOWN` atau scan tambahan di web.

## 13. Ringkasan untuk laporan

Bagian ini merangkum perubahan yang perlu tercermin di naskah (Bab 3 dan Bab 4). Naskah tidak berada di repo; pemilik menyalin dan menyesuaikan sendiri.

- **Rumusan aturan pemasangan:** lihat bagian 3. Rumusan lama "simetris masuk dan keluar" diganti dengan "urutan scan mengikuti arah barang; keluar tanpa scan diidentifikasi dari berat bila tidak ambigu".
- **FSM:** state {`IDLE`, `WAIT_WEIGHT`, `WAIT_TAG`}; keluaran bertambah `REMOVAL_SCAN_NEEDED`, dan `ITEM_REMOVED` membawa `match`. Tabel transisi di bagian 4.2 dapat dipakai langsung; setiap pasangan state dan masukan tetap memiliki keluaran.
- **Parameter:** `MATCH_TOLERANCE_G` = 10 g dan `CART_MAX` = 32 ditambahkan ke tabel parameter.
- **Batasan:** bagian 12.
- **Metrik evaluasi tambahan:** proporsi barang keluar menurut `match`; laju `REMOVAL_SCAN_NEEDED`; laju salah identifikasi pada `match: "weight"` (memerlukan catatan barang yang sebenarnya diangkat); latensi dari barang diangkat sampai `ITEM_REMOVED`; selisih berat keluar terhadap berat masuk per kelas berat.

## 14. Perubahan saat implementasi

- Fase kartu label (bagian 8) dikerjakan sebelum fase dokumen agar dokumen cukup ditulis sekali.
- Beban lepas tanpa tag di simulator diubah menjadi 30–60 g, di bawah berat produk demo, agar tidak pernah dianggap barang dengan berat cocok; tanpa itu, isi troli simulator dan keranjang web dapat berbeda di tes 20 menit.
- Tes 20 menit simulator memberi 15 detik setelah mode otomatis dimatikan agar skenario terakhir selesai sebelum keranjang dibandingkan (sama dengan tes Node-RED).
- Dashboard tidak menampilkan peringatan selisih berat selama pending `scan-out`, karena selisih itu wajar dan sementara. Keterangan grafik mendapat entri "? minta scan".
- Garis penunjuk kartu tersemat menempel ke tepi kartu yang paling dekat dengan bola (bukan berdasarkan titik tengah kartu), agar garis tidak menyilang saat kartu berada di atas bola.
- Flow Node-RED menambahkan `REMOVAL_SCAN_NEEDED` ke status RFID dan menulis cara pemasangan pada log `ITEM_REMOVED`.
- Batasan tambahan yang ditemukan: barang yang keluar otomatis lalu dimasukkan kembali dalam 10 detik dianggap scan konfirmasi, sehingga peletakannya menjadi `WEIGHT_CHANGED_UNPAIRED`. Dicatat di `docs/firmware.md` bagian 3.2.

## 15. Perubahan sesudah implementasi

Dicatat 14 Desember 2026 (audit sinkron dokumen dan kode). Nilai di bagian sebelumnya adalah keputusan awal 12 Desember 2026; nilai yang berlaku sekarang ada di `docs/firmware.md`.

- **Toleransi berat cocok** (`c3bf582`, 12 Des 2026, keputusan pemilik setelah sesi `ens6`): max(10 g, 4% berat masuk), bukan 10 g tetap seperti di R4 dan bagian 3–5 spec ini.
- **Masuk lagi setelah scan konfirmasi** dalam 10 detik menjadi `ITEM_ADDED` (`reAdd`), bukan `WEIGHT_CHANGED_UNPAIRED` seperti tertulis di bagian risiko.
- **Beban tanpa tag** (kenaikan tanpa scan) dicatat di daftar barang firmware agar tidak mengeluarkan barang bertag yang beratnya mirip.
- **Sapu platform kosong:** barang bertag yang tersisa saat platform kosong dikirim sebagai `ITEM_REMOVED` dengan `match: "empty"`.
- R3 ("jalur final UART") digantikan spec MQTT 12 Des 2026 (K-12 di `docs/keputusan.md`).
