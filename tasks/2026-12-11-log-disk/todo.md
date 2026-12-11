# Daftar tugas: log Serial ke disk, jurnal sesi, dan laporan bug

Rencana: `plan.md` di folder yang sama. Spec: `docs/superpowers/specs/2026-12-11-log-disk-dan-laporan-bug-design.md`.
Verifikasi: `cd web && npm test`; Playwright di scratchpad; `python test/host/run.py` tidak terpengaruh (firmware tidak berubah).

## Fase 1: Server

### Tugas 1: `web/tools/logsink.mjs`
**Kriteria:**
- [x] `openConnection` membuat `logs/serial/<tanggal>/<jam>_<sumber>.log` dengan header `#`; `appendLines` menulis `waktu⇥arah⇥teks`; file diganti setelah 20 MB.
- [x] `writeSession` dan `writeBug` membuat folder bertanggal dengan slug aman dan akhiran `-2`, `-3` untuk nama ganda; tidak pernah menerima path dari pemanggil.
- [x] `logs/README.md` dibuat sekali, berisi isi folder dan catatan penghapusan manual.
**Verifikasi:** `web/test/logsink.test.mjs` (folder sementara). **Ketergantungan:** tidak ada. **Ukuran:** S

### Tugas 2: `web/tools/log-api.mjs` dan `serve.mjs`
**Kriteria:**
- [x] Route `POST /api/log/open|lines|session|bug` sesuai spec bagian 6; request selain loopback 403, body > 2 MB 413, JSON/field tidak sah 400, `id` tidak dikenal 410, galat disk 500.
- [x] `serve.mjs` memasang handler sebelum penyaji statis; perilaku statis tidak berubah.
**Verifikasi:** `web/test/log-api.test.mjs` dengan server di port acak. **Ketergantungan:** 1. **Ukuran:** S

### Titik cek A
- [x] `npm test` lulus.

## Fase 2: Browser murni

### Tugas 3: `web/js/log-client.js`
**Kriteria:**
- [x] Mencatat `<`/`>` dengan waktu; mengirim per 1 detik atau per 200 baris; membuka file baru tiap koneksi; 404 menonaktifkan; 410 membuka ulang.
- [x] Gagal kirim menahan paling banyak 5.000 baris dan mencatat jumlah yang dibuang; jendela 10 menit untuk laporan bug dari semua sumber.
- [x] Status untuk chip: `aktif`, `mati`, `error`.
**Verifikasi:** `web/test/log-client.test.mjs` (fetch palsu, jam disuntikkan). **Ketergantungan:** 2. **Ukuran:** M

### Tugas 4: `web/js/report-files.js` dan `web/js/console-capture.js`
**Kriteria:**
- [x] README sesi (spec bagian 7) dan README + `state.json` bug tersusun tanpa DOM; README sesi tidak menyimpulkan lulus/gagal.
- [x] Penangkap error console menyimpan paling banyak 50 entri.
**Verifikasi:** `web/test/report-files.test.mjs`. **Ketergantungan:** tidak ada. **Ukuran:** S

### Titik cek B
- [x] `npm test` lulus.

## Fase 3: UI

### Tugas 5: Hook Sesi Uji
**Kriteria:**
- [x] `createSensorPanel({ onSessionStop })` dipanggil saat sesi berhenti (manual atau durasi) dengan sesi, ringkasan, dan fungsi pembuat PNG yang tidak mengunduh.
- [x] Tombol unduh CSV/PNG lama tetap berfungsi.
**Ketergantungan:** B. **Ukuran:** S

### Tugas 6: `index.html`
**Kriteria:**
- [x] Chip LOG DISK di tab Konsol; log-client terhubung ke `onData`, `sendCommand`, dan status sumber.
- [x] Sesi berhenti → folder sesi tersimpan, path tampil di log.
- [x] Tombol **Laporkan bug** di tab Log membuka dialog; simpan → folder bug, path disalin dan tampil di toast.
**Ketergantungan:** 5. **Ukuran:** M

### Tugas 7: `monitor.html`
**Kriteria:**
- [x] Perilaku sama dengan tugas 6; tombol Laporkan bug di kepala halaman.
**Ketergantungan:** 6. **Ukuran:** S

### Tugas 8: Playwright (`?demo=1&log=1`)
**Kriteria:**
- [x] File log koneksi muncul dan bertambah; sesi berhenti menulis folder; laporan bug menulis folder; chip berubah; tanpa error console; 1366 px dan 390 px; kedua halaman.
**Ketergantungan:** 7. **Ukuran:** S

### Titik cek C
- [x] `npm test` dan Playwright lulus; commit.

## Fase 4: Dokumen

### Tugas 9
**Kriteria:**
- [x] `.gitignore` memuat `logs/`.
- [x] `web/README.md` (log disk, Laporkan bug), `CLAUDE.md` (cara memberi Claude path bug/sesi), `docs/status-dan-uji.md`, `docs/CHANGELOG.md`, status spec, `tasks/README.md`.

### Titik cek D
- [x] `npm test` (207) dan `python test/host/run.py` lulus; grep data pribadi bersih; commit.
- [ ] Pemilik push, lalu mencoba satu sesi dengan ESP32 fisik.
