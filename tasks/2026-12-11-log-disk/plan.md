# Rencana implementasi: log Serial ke disk, jurnal sesi, dan laporan bug (tahap 1)

Dibuat 11 Desember 2026. Sumber: `docs/superpowers/specs/2026-12-11-log-disk-dan-laporan-bug-design.md` (selanjutnya "spec"). Detail tugas ada di `todo.md` di folder yang sama. Pemilik meminta rencana ini langsung dikerjakan setelah ditulis.

## Kondisi awal (diperiksa 11 Desember 2026)

- `web/tools/serve.mjs` hanya menyajikan file statis lewat `createStaticHandler()` (`web/tools/static.mjs`), terikat ke `127.0.0.1` secara bawaan.
- Data masuk ke dashboard lewat `onData()` → `handleLine()` di `web/js/main.js` dan `web/js/monitor/main.js`; perintah keluar lewat `sendCommand()` di kedua file.
- Sesi Uji dikelola `createSessionPanel()` (`web/js/monitor/session-panel.js`) yang dibuat oleh `createSensorPanel()`; ekspor PNG lewat `exportPng()` di `sensor-panel.js`.
- `web/test/` berisi 182 tes `node --test`; belum ada tes server HTTP.

## Keputusan arsitektur

- **Server tanpa dependensi.** `logsink.mjs` (penulisan file) dipisah dari `log-api.mjs` (HTTP), sehingga bridge kelak cukup memanggil `logsink`.
- **Logika browser murni dulu.** `log-client.js` menerima `fetch` dan jam yang disuntikkan; `report-files.js` menyusun isi README sesi/bug tanpa DOM.
- **`logs/` di root repo** (`rfid-v1/logs/`), di luar folder `web/` yang disajikan, dan diabaikan git.
- **Commit per titik cek** oleh Claude; push oleh pemilik.

## Urutan tugas

| Fase | Tugas | Titik cek |
| --- | --- | --- |
| 1. Server | 1 `logsink.mjs` · 2 `log-api.mjs` + `serve.mjs` | A: `npm test` |
| 2. Browser murni | 3 `log-client.js` · 4 `report-files.js` + penangkap error console | B: `npm test` |
| 3. UI | 5 hook Sesi Uji (`onStop`, PNG tanpa unduh) · 6 `index.html` · 7 `monitor.html` · 8 Playwright | C: tes + Playwright → commit |
| 4. Dokumen | 9 README web, CLAUDE.md, status, changelog, spec, `.gitignore` | D: semua tes → commit |

## Risiko

| Risiko | Dampak | Penanganan |
| --- | --- | --- |
| Menyimpan PNG otomatis mengganggu tampilan grafik live | Sedang | PNG dibuat dengan menampilkan sesi sebentar lalu kembali ke tampilan sebelumnya |
| Request dari LAN menulis ke disk | Tinggi | Tolak alamat selain loopback walau server dijalankan dengan `HOST=0.0.0.0` |
| Tes server memakai port tetap dan bentrok | Rendah | Port acak (`listen(0)`) dan folder sementara |
| Log ganda bila beberapa tab Serial terbuka | Rendah | Port COM hanya dapat dibuka satu tab; WebSocket tidak dicatat |

## Pertanyaan terbuka

Tidak ada untuk tahap ini. Jalur Wi-Fi ke server teman pemilik dirancang terpisah setelah tahap ini selesai.
