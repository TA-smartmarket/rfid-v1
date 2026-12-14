# Rencana implementasi: monitor sensor (`web/monitor.html`)

Dibuat 26 November 2026. Sumber: `docs/superpowers/specs/2026-11-26-monitor-sensor-design.md` (selanjutnya "spec"). Detail tiap tugas ada di `todo.md` di folder yang sama.

## Ringkasan

Halaman teknis baru `web/monitor.html` untuk node sensor RC522 + HX711. Isinya grafik live berat/raw/noise, sesi uji dengan ringkasan otomatis dan ekspor CSV/PNG, model 3D replika alat, serta mode embed untuk dashboard pengelola teman lewat bridge `--lan`. Tampilan memakai token Monolith (hanya tema gelap). Firmware tidak diubah; dashboard 3D `index.html` harus tetap berperilaku sama.

## Kondisi awal (diperiksa 26 November 2026)

- `cd web && npm test`: 46 tes lulus.
- Saat itu folder kerja belum berupa repo git, sehingga titik cek memakai hasil tes dan pemeriksaan browser. Sejak 11 Desember 2026 pekerjaan hanya dilakukan di repo git `rfid-v1`.
- Belum ada `tasks/plan.md` atau `tasks/todo.md` sebelumnya.
- Playwright Chromium 1248 terpasang di `%LOCALAPPDATA%\ms-playwright`; tidak ada skrip Playwright di repo.
- `web/tools/static.mjs` belum mengenali `.woff2`; `chart.js` menulis label sumbu `kg` dan font `system-ui` langsung di kode.

## Keputusan arsitektur

- **Logika murni dulu, UI belakangan.** `sensor-state`, `session`, `session-store`, `rig-view`, dan ekspor tidak menyentuh DOM, three.js, atau `Date.now()`. Semua dites dengan `node --test` sebelum halaman dibuat.
- **Halaman bisa dipakai sebelum 3D selesai.** Fase 2 sudah melayani kebutuhan 1 (data pengujian) dan 2 (debug live), jadi uji drift di hardware bisa dimulai tanpa menunggu model 3D.
- **Perubahan file lama hanya lewat opsi dengan nilai bawaan lama.** Berlaku untuk `chart.js`, `demo.js`, dan `cart.js`. 46 tes lama menjadi penjaga regresi, ditambah pemeriksaan visual `index.html`.
- **Skrip Playwright disimpan di luar repo** (scratchpad), seperti verifikasi dashboard 29 Oktober.
- **Aset Monolith disalin, bukan ditautkan.** Token CSS, woff2, dan SVG Lucide disimpan di `web/vendor/` dan `web/js/monitor/icons.js` dengan versi sumber dicatat.

## Daftar tugas

### Fase 1: Fondasi murni
- [x] T1: Helper restart dan faktor di `protocol.js`
- [x] T2: `sensor-state.js`
- [x] T3: `session.js`: perekaman, validasi, berhenti otomatis
- [x] T4: `session.js`: `summarize()`
- [x] T5: `session-store.js`
- [x] T6: Ekspor CSV sesi dan ringkasan
- [x] T7: Drift di `demo.js` dan tes integrasi rantai murni

### Titik cek A: fondasi
- [x] `npm test` lulus (46 lama + 75 baru = 121)
- [x] Tinjau API modul terhadap spec bagian 6 bersama pengguna

### Fase 2: Halaman monitor tanpa 3D
- [x] T8: Aset Monolith lokal
- [x] T9: Opsi baru `chart.js`
- [x] T10: Kerangka `monitor.html`: sumber data, chip, tiga grafik, log
- [x] T11: Panel sesi uji
- [x] T12: Tampilan sesi penuh dan ekspor dari UI

### Titik cek B: kebutuhan 1 dan 2
- [x] Mode demo: sesi drift 5 menit dengan `driftGPerMin` berjalan, berhenti otomatis, dan bisa diekspor
- [x] `index.html` mode demo tanpa error console dan tampil sama seperti sebelumnya
- [ ] Pengguna mencoba satu sesi di hardware (opsional pada titik ini)

### Fase 3: Model 3D
- [ ] T13: `rig-view.js`
- [ ] T14: `rig.js` dan panel 3D

### Titik cek C: 3D
- [ ] Semua status di spec 6.4 terlihat di mode demo; fallback tanpa WebGL bekerja

### Fase 4: Embed, verifikasi, dokumentasi
- [ ] T15: Mode embed dan log URL bridge
- [ ] T16: Verifikasi browser lengkap
- [ ] T17: Dokumentasi

### Titik cek D: selesai
- [ ] Semua kriteria penerimaan terpenuhi
- [ ] Status "belum diuji di hardware" tertulis sampai pengguna menjalankan spec 11.3

## Urutan ketergantungan

```text
T1 ──> T2 ──┬──> T7 (integrasi) ──> titik cek A
T3 ──> T4 ──┤
T3 ──> T5   │
T4 ──> T6 ──┘
T8, T9 ──> T10 ──> T11 ──> T12 ──> titik cek B
T2 ──> T13 ──> T14 ──> titik cek C
T12, T14 ──> T15 ──> T16 ──> T17 ──> titik cek D
```

T3–T6 tidak bergantung pada T1–T2 dan bisa dikerjakan paralel. T8 dan T9 tidak bergantung pada Fase 1. T13 hanya butuh T2.

## Risiko dan mitigasi

| Risiko | Dampak | Mitigasi |
| --- | --- | --- |
| Perubahan `chart.js` mengubah dashboard 3D | Tinggi | Semua opsi berbawaan perilaku lama; screenshot `index.html` sebelum dan sesudah T9 dibandingkan |
| Unduhan woff2 atau SVG Lucide gagal (jaringan) | Rendah | Token font sudah punya fallback `monospace`; halaman tetap jalan. Catat versi sumber agar bisa diulang |
| Model drift di `demo.js` tidak sama dengan firmware | Sedang | Demo hanya untuk tes dan presentasi; kebenaran diuji di hardware (spec 11.3). Auto-zero demo dibatasi 1 g/detik seperti `DRIFT_TRACK_G_PER_S` |
| Kuota localStorage | Rendah | Sampel ringkas (±70 KB per 30 menit), batas 20 sesi, `try/catch`, tidak ada hapus otomatis |
| 3D berat di iframe laptop teman | Sedang | Render hanya saat berubah, pixel ratio ≤ 1,5, `&3d=0` |
| Firewall, *client isolation*, *mixed content* di jaringan demo | Sedang | Daftar cek di `web/README.md`; tidak bisa diverifikasi tanpa laptop teman |
| `base.css` Monolith memengaruhi halaman lain | Rendah | Awalnya hanya dimuat oleh `monitor.html`. Sejak 30 November `index.html` juga memakai Monolith, dan kedua halaman diverifikasi ulang (`docs/CHANGELOG.md`) |

## Pertanyaan terbuka

- Terjawab 26 November 2026: skrip Playwright disimpan di scratchpad.
