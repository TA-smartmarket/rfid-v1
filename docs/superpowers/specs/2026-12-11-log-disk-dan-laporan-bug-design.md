# Desain: log Serial ke disk, jurnal sesi, dan laporan bug (tahap 1)

Dibuat 11 Desember 2026 dari sesi brainstorming. Status per 11 Desember 2026: diimplementasikan (commit `4611ffb`); lulus unit test dan Playwright mode demo, belum dicoba dengan ESP32 fisik. Rencana: `tasks/2026-12-11-log-disk/`. Perubahan saat implementasi: lihat bagian 12. Status terkini hanya di `docs/status-dan-uji.md`.

## 1. Latar belakang

Pemilik menguji alat dengan dashboard web yang membuka port ESP32 lewat Web Serial (tombol **Serial**, halaman disajikan `web/tools/serve.mjs`). Data uji saat ini hanya tersimpan di browser: Sesi Uji (localStorage, maksimal 20 sesi), ekspor CSV/PNG manual, dan konsol yang hilang saat halaman ditutup. Tidak ada log Serial mentah di disk. Akibatnya:

- Pemilik tidak memiliki jejak tertulis untuk jurnal uji dan bukti status "diuji di hardware".
- Claude Code, yang berjalan di laptop yang sama, tidak dapat membaca data uji. Port COM juga hanya dapat dibuka satu aplikasi, sehingga Claude tidak dapat membaca Serial selama dashboard tersambung.

Akses MCP untuk mengendalikan layar laptop tidak diperlukan. Claude Code sudah memiliki akses shell lokal; yang kurang adalah data di disk.

Pembagian tahap (keputusan pemilik):
- **Tahap 1 (dokumen ini):** log Serial mentah ke disk, folder jurnal per Sesi Uji, dan laporan bug.
- **Tahap 2 (spec terpisah):** tabel metrik Bab 4 dengan pencatatan ground truth per percobaan.
- **Terpisah:** jalur nirkabel saat ESP32 memakai baterai, misalnya Bluetooth Serial. Port COM Bluetooth akan tercatat oleh desain ini tanpa perubahan.

## 2. Keputusan pemilik

| No | Keputusan |
| --- | --- |
| L1 | Pemilik membuka port lewat Web Serial di dashboard; kebiasaan ini tidak diubah |
| L2 | Laporan dibuat bertahap: log, jurnal sesi, dan laporan bug dulu; metrik Bab 4 menyusul |
| L3 | Pendekatan A: dashboard mengirim baris ke server lokal `serve.mjs`, yang menulis ke `logs/`. Bridge belum diubah karena baru dipakai saat produk matang, tetapi modul penulis log dibuat agar dapat dipakai bridge |

## 3. Arsitektur

```text
ESP32 --USB--> Chrome (Web Serial) --> dashboard (tampilan seperti sekarang)
                                    \-> log-client.js --batch tiap 1 dtk--> POST /api/log/... --> serve.mjs --> logsink.mjs --> logs/
```

| Unit | Tempat | Tugas |
| --- | --- | --- |
| `logsink.mjs` | `web/tools/` (Node, tanpa dependensi) | Membuat nama file, menulis log mentah, folder sesi, dan folder bug di bawah satu direktori akar. Tidak tahu apa pun tentang HTTP |
| Handler `/api/log` | `web/tools/log-api.mjs`, dipasang di `serve.mjs` | Memvalidasi request (asal loopback, JSON, ukuran), lalu memanggil `logsink` |
| `log-client.js` | `web/js/` (browser) | Mengumpulkan baris dan mengirimnya per batch; menyimpan status aktif/mati/error untuk chip |
| `bug-report.js` | `web/js/` (murni) | Menyusun isi laporan bug dari masukan pengguna dan snapshot status |
| UI | `index.html`, `monitor.html` | Chip LOG DISK, tombol dan dialog Laporkan bug, penyimpanan otomatis saat Sesi Uji berhenti |

Halaman yang dibuka lewat bridge (`http://localhost:8787`) tidak memiliki `/api/log`; `log-client.js` mendeteksi 404 dan menonaktifkan diri.

## 4. Sumber yang dicatat

- **Serial (Web Serial):** selalu dicatat.
- **Demo:** hanya dengan parameter URL `?log=1`, untuk menguji fitur ini tanpa hardware. File demo diberi akhiran `_demo`.
- **WebSocket:** tidak dicatat, agar beberapa layar yang tersambung ke bridge tidak menulis log ganda. Pencatatan bridge termasuk pekerjaan lanjutan.

Yang dicatat: setiap baris dari ESP32 (`<`) dan setiap perintah yang dikirim dashboard (`>`), termasuk baris `[SENSOR]` dan `[TX-SIMULASI]`. Log mentah tidak difilter.

## 5. Struktur `logs/`

`logs/` berada di root repo (`rfid-v1/logs/`, di luar folder `web/` yang disajikan server, sehingga tidak dapat diunduh lewat HTTP) dan ditambahkan ke `.gitignore`.

```text
logs/
  serial/2026-12-11/163012_serial.log         satu file per koneksi (akhiran _demo untuk demo)
  sesi/2026-12-11_164500_drift-kosong/
    README.md      jurnal sesi
    sesi.csv       sampel (format sessionCsv yang sudah ada)
    grafik.png     grafik sesi (format PNG ekspor yang sudah ada)
    serial.log     potongan log mentah selama sesi
  bug/2026-12-11_170233_tare-ditolak/
    README.md      laporan bug
    serial.log     log mentah 10 menit terakhir
    events.csv     payload 10 menit terakhir (format eventsCsv yang sudah ada)
    state.json     snapshot status
    console.txt    error console browser yang tertangkap
```

**Format baris log mentah:** `waktu<TAB>arah<TAB>teks`. Waktu ditulis sebagai ISO lokal dengan milidetik dan zona, misalnya `2026-12-11T16:30:12.345+07:00`; arah `<` dari ESP32, `>` ke ESP32. Baris pertama setiap file berisi header `#` (sumber, URL halaman, versi dashboard).

**Penamaan:** waktu dan slug dibuat oleh server. Slug berasal dari nama sesi atau judul bug, dipangkas menjadi huruf kecil `a-z0-9-`, paling panjang 40 karakter. Bila nama folder sudah ada, server menambahkan akhiran `-2`, `-3`, dan seterusnya.

**Rotasi:** file log koneksi diganti file baru bila melebihi 20 MB. Tidak ada penghapusan otomatis; README `logs/` menjelaskan bahwa pemilik menghapus sendiri.

## 6. API lokal

Semua endpoint hanya menerima request dari `127.0.0.1` atau `::1`. Body berupa JSON dengan batas 2 MB. Browser tidak pernah mengirim path; server mengembalikan path relatif yang dibuatnya.

| Endpoint | Body | Hasil |
| --- | --- | --- |
| `POST /api/log/open` | `{ source, page, startedAt }` | `{ id, file }`: membuka file log koneksi baru |
| `POST /api/log/lines` | `{ id, lines: [{ t, dir, text }] }` | `{ ok, written }`: menambahkan baris ke file koneksi |
| `POST /api/log/session` | `{ name, type, readme, csv, pngBase64, log }` | `{ folder }` |
| `POST /api/log/bug` | `{ title, readme, log, eventsCsv, state, consoleText }` | `{ folder }` |

Respons galat: 403 untuk asal bukan loopback, 413 untuk body terlalu besar, 400 untuk JSON atau field tidak sah, 410 untuk `id` yang tidak dikenal (misalnya setelah server dijalankan ulang; klien lalu memanggil `open` lagi), dan 500 bila penulisan disk gagal.

## 7. Dashboard

**Chip LOG DISK** (di kartu konsol kedua halaman):
- `LOG DISK · aktif`: tooltip berisi path file koneksi.
- `LOG DISK · mati`: sumber tidak dicatat (WebSocket/demo tanpa `?log=1`) atau server tidak memiliki `/api/log`.
- `LOG DISK · error`: penulisan gagal; jumlah baris yang tertahan ditampilkan.

**log-client.js:**
- Membuka file saat sumber Serial tersambung (atau demo dengan `?log=1`). File baru dibuka setiap kali menyambung ulang.
- Mengirim baris tertahan setiap 1 detik, atau segera bila sudah 200 baris.
- Bila pengiriman gagal (bukan 404), baris tetap tertahan, paling banyak 5.000. Baris tertua dibuang bila lewat batas, dan jumlah yang dibuang dicatat sebagai baris `#` saat pengiriman berhasil lagi.
- Menyimpan salinan 10 menit terakhir di memori untuk laporan bug, untuk semua sumber (termasuk WebSocket dan demo tanpa `?log=1`), meskipun sumber itu tidak ditulis ke file koneksi.

**Sesi Uji:** saat sesi berhenti (manual atau durasi habis), dashboard mengirim folder sesi ke `/api/log/session`, lalu menampilkan pesan log berisi path folder. Tombol unduh CSV/PNG yang sudah ada tetap berfungsi. README sesi memuat:
- nama, jenis, waktu mulai dan selesai, durasi, alasan berhenti;
- tabel ringkasan (dari `summarize()` yang sudah ada);
- path file log koneksi;
- faktor kalibrasi bila diketahui;
- sumber data: "alat (Serial)" atau "simulasi (demo)". README tidak menyimpulkan lulus atau gagal; kesimpulan ditulis pemilik atau Claude di jurnal.

**Laporkan bug:** tombol di tab Log (`index.html`) dan di kepala halaman `monitor.html` membuka dialog dengan isian:
- judul (wajib, maksimal 60 karakter);
- apa yang terjadi (wajib);
- yang diharapkan (opsional);
- langkah sebelum bug (opsional).

Setelah disimpan, path folder disalin ke clipboard dan ditampilkan di toast: "Bug tersimpan di logs/bug/…; tempel path ini ke Claude." `state.json` berisi:
- URL dan sumber data;
- status sensor terakhir (berat, stabil, tare, kalibrasi, HX711, RFID);
- isi keranjang;
- status wizard kalibrasi;
- 20 payload terakhir;
- user agent.

Laporan bug membutuhkan `/api/log`. Bila halaman dibuka lewat bridge, dialog menampilkan pesan untuk membuka dashboard lewat `serve.mjs`. Error console ditangkap sejak halaman dimuat lewat `window.onerror`, `unhandledrejection`, dan pembungkus `console.error`, paling banyak 50 entri.

## 8. Alur kerja dengan Claude

- **Bug:** pemilik menempelkan path folder bug. Claude membaca README dan log, lalu mencoba mereproduksi dengan tes host atau simulator.
- **Pemantauan langsung:** selama pemilik menguji, Claude dapat membaca file log koneksi terbaru secara berkala.
- **Jurnal:** dari README sesi, Claude menyusun baris jurnal `docs/status-dan-uji.md` dengan path log sebagai bukti. Status fitur dapat naik ke "diuji di hardware" bila log menunjukkan perilaku yang diharapkan.

## 9. Pengujian

**Unit test (`node --test`, `web/test/`):**
- `logsink`: penamaan, slug, folder ganda, rotasi 20 MB, dan penulisan di folder sementara.
- Handler API: server di port acak; loopback diterima; body terlalu besar 413; JSON rusak 400; path dari klien diabaikan.
- `log-client`: batching per 1 detik dan per 200 baris; 404 menonaktifkan; error menahan dan membuang baris di atas 5.000 dengan catatan; jendela 10 menit. Memakai `fetch` palsu dan waktu yang disuntikkan.
- `bug-report`: isi README dan `state.json`.

**Playwright, mode `?demo=1&log=1`:**
- File log koneksi muncul dan bertambah.
- Sesi Uji yang berhenti menulis foldernya.
- Laporan bug menulis folder dan menyalin path.
- Chip LOG DISK berubah sesuai keadaan.
- Tanpa error console, pada 1366 px dan 390 px.

**Hardware:** pemilik menjalankan satu sesi dengan ESP32 tersambung lewat USB; Claude memeriksa file yang dihasilkan.

## 10. Di luar lingkup

- Pencatatan di bridge (modul `logsink` sudah siap dipakai).
- Tabel metrik Bab 4 dan pencatatan ground truth (tahap 2).
- Jalur nirkabel (Bluetooth Serial, Wi-Fi, atau log di flash ESP32).
- Penghapusan atau kompresi log otomatis.

## 11. Risiko

| Risiko | Penanganan |
| --- | --- |
| Tab dashboard ditutup atau komputer tidur sehingga log berhenti | Port Serial juga tertutup pada saat itu; header file berikutnya menandai koneksi baru |
| Endpoint menulis ke disk dapat disalahgunakan | Hanya loopback, batas ukuran, nama file dibuat server, dan tidak ada path dari klien |
| Isi dialog bug memuat informasi pribadi | `logs/` diabaikan git dan tidak dikirim ke mana pun |
| Log ukuran besar pada uji panjang | Sekitar 0,7 MB per jam; rotasi 20 MB per file |
| Waktu laptop dan `uptime_ms` ESP32 berbeda | Baris mencatat waktu laptop; `uptime_ms` tetap ada di payload |

## 12. Perubahan saat implementasi

- **Potongan log sesi diambil server.** `POST /api/log/session` tidak membawa log; server mengambil baris di antara `startedAt` dan `stoppedAt` dari file log koneksi (`sliceLog()`). Alasannya, Sesi Uji dapat berjalan lebih lama dari jendela memori dashboard (10 menit).
- **`LOG_DIR`** pada `serve.mjs` memindahkan folder log, dipakai pengujian agar `logs/` milik pemilik tidak terisi.
- **Komponen DOM bersama** `web/js/disk-log-ui.js` (chip, dialog bug, simpan jurnal) dan `web/js/console-capture.js` dipakai kedua halaman.
- `monitor.html` tidak memuat katalog produk, sehingga kolom nama produk di `events.csv` laporan bug dari halaman itu kosong.
