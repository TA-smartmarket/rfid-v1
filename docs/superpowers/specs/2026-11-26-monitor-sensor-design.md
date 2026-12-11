# Desain: monitor sensor RFID + load cell (`web/monitor.html`)

Dibuat 26 November 2026 dari sesi brainstorming. Status per 11 Desember 2026: sebagian diimplementasikan. T1–T12 di `tasks/2026-11-26-monitor-sensor/todo.md` selesai (grafik, sesi uji, ekspor, halaman `monitor.html`); T13–T17 (model 3D rig, mode embed, verifikasi browser lengkap, dokumentasi) belum dikerjakan. Status pengujian ada di `docs/status-dan-uji.md`.

## 1. Latar belakang

Bagian TA pengguna adalah node sensor RC522 + HX711 (CLAUDE.md). Positioning UWB dan dashboard pengelola dikerjakan teman satu tim; dashboard teman sudah ada, berbasis web, dan berjalan di laptop lain dalam satu Wi-Fi.

Dashboard 3D di `web/` sudah menampilkan isi troli, berat live, chip status, log, dan grafik berat. Untuk kebutuhan sensor, ada tiga kekurangan:

- Yang bisa diekspor hanya payload JSON. Baris `[SENSOR]` tiap detik (raw, berat, noise) sudah diparse oleh `parseSensorLine()`, tetapi tidak direkam atau diekspor.
- Grafik hanya satu seri (berat). Raw dan noise tidak tampil.
- Isi halaman berpusat pada keranjang, bukan kondisi alat sensor.

## 2. Tujuan dan prioritas

Satu halaman baru, `web/monitor.html`, melayani tiga kebutuhan dengan urutan pengerjaan:

1. **Data pengujian untuk laporan.** Rekam sesi uji (drift kosong, drift berbeban, akurasi beban, noise diam), hitung ringkasan otomatis, ekspor CSV dan PNG.
2. **Debug live saat uji hardware.** Grafik berat, raw, dan noise; model 3D alat yang menunjukkan status sensor.
3. **Tampil di dashboard teman.** Mode embed ringkas yang dipasang sebagai iframe lewat bridge `--lan`.

## 3. Di luar cakupan

- Perubahan firmware `src/main.cpp`.
- Mode uji terpandu dengan instruksi langkah dan hasil lulus/gagal.
- Panel sensor yang dibangun di dalam kode dashboard teman. Kontrak WebSocket di `web/README.md` sudah cukup bila nanti dibutuhkan.
- Tema terang pada `monitor.html`.
- Penanda glitch satu sampel. Firmware membuang glitch dengan median-3 dan `[SENSOR]` hanya mencetak rata-rata per detik, sehingga web tidak dapat melihatnya.
- Integrasi ESP utama, backend, dan database.
- Penyimpanan sesi di bridge atau server.

## 4. Keputusan desain

| Keputusan | Alasan |
| --- | --- |
| Halaman terpisah, bukan tab di dashboard 3D | `web/js/main.js` sudah 763 baris; iframe di dashboard teman tidak perlu membawa troli 3D |
| Model 3D berupa replika alat sensor | Halaman ini memantau hardware; isi keranjang sudah ada di dashboard 3D |
| Tampilan Monolith Design System | Permintaan pengguna |
| Token CSS Monolith disalin; komponen ditiru dengan HTML/CSS biasa | Komponen Monolith dibundel untuk React + Babel dari CDN; `web/` memakai vanilla JS ES module tanpa build dan harus jalan offline |
| Hanya tema gelap | Monolith tidak mempunyai mode terang |
| Font dan ikon disimpan lokal | Demo LAN bisa tanpa internet; menghindari `lucide@latest` yang tidak dipatok versinya |
| Tiga grafik bertumpuk dengan sumbu waktu sama | Raw (counts) dan berat (g) berbeda satuan, tidak bisa berbagi satu sumbu Y |
| Ringkasan otomatis tanpa lulus/gagal | Pengguna memilih tingkat "rekam + ringkasan" |

## 5. Arsitektur

```text
sumber data (Serial | Demo | WebSocket)          sources/*.js, tanpa perubahan
  -> LineSplitter + parseLine                    protocol.js
  -> sensor-state.applyLine()                    state sensor + penanda
       -> rig-view.rigView() -> rig.js           model 3D
       -> chart.js (3 instans)                   berat, raw, noise
       -> session.addSample/addMark              sesi aktif
            -> session-store.js                  localStorage
            -> export.js                         CSV, PNG
```

Modul bertanda *murni* tidak menyentuh DOM, three.js, atau `Date.now()`; waktu selalu dikirim sebagai argumen. Modul murni dites dengan `node --test`.

### 5.1 File baru

| File | Isi |
| --- | --- |
| `web/monitor.html` | Kerangka halaman |
| `web/css/monitor.css` | Tata letak dan komponen bergaya Monolith; alias token untuk `chart.js` (bagian 9.2) |
| `web/js/monitor/main.js` | Perakitan: pilihan sumber, parameter URL, UI, penghubung antarmodul |
| `web/js/monitor/sensor-state.js` | *Murni.* Baris terparse menjadi state sensor dan daftar penanda; `beginReplay`/`endReplay` untuk riwayat bridge yang tidak membawa waktu asli |
| `web/js/monitor/status-view.js` | *Murni.* Penanda grafik, teks log event, chip status, dan data grafik sesi penuh (`sessionChartData`) |
| `web/js/monitor/session.js` | *Murni.* Rekam sesi dan hitung ringkasan |
| `web/js/monitor/session-store.js` | Simpan/muat sesi di localStorage; storage disuntikkan agar bisa dites |
| `web/js/monitor/session-export.js` | *Murni.* `sessionCsv`, `summaryCsv`, `sessionFileBase`. Terpisah dari `export.js` supaya dashboard 3D tidak memuat modul monitor |
| `web/js/monitor/session-panel.js` | UI panel sesi: form, Mulai/Stop, ringkasan, daftar, ekspor |
| `web/js/monitor/session-png.js` | Gabungkan tiga kanvas grafik, judul, dan ringkasan menjadi PNG |
| `web/js/monitor/rig-view.js` | *Murni.* State sensor menjadi parameter visual |
| `web/js/monitor/rig.js` | three.js: model replika alat |
| `web/vendor/monolith/` | `colors.css`, `typography.css`, `spacing.css`, `effects.css`, `base.css` dari skill Monolith; `fonts.css` diganti `@font-face` lokal |
| `web/vendor/fonts/` | woff2 JetBrains Mono dan Martian Mono beserta `OFL.txt` |
| `web/js/monitor/icons.js` | SVG Lucide beserta catatan lisensi ISC: `usb`, `wifi`, `play`, `square`, `download`, `trash-2`, `rotate-ccw`, `terminal`, `triangle-alert`, `circle-check` |
| `web/test/sensor-state.test.mjs`, `session.test.mjs`, `session-store.test.mjs`, `rig-view.test.mjs`, `monitor-integration.test.mjs` | Unit dan integrasi |

### 5.2 File yang diubah

Perilaku dashboard 3D tidak berubah; semua opsi baru mempunyai nilai bawaan yang sama dengan perilaku sekarang.

| File | Perubahan |
| --- | --- |
| `web/js/chart.js` | Opsi konstruktor `unit`, `format(v)`, `yRange(values)`, `markers` (dengan warna glyph `ink`), `font`; metode `setRange({start, end} \| null)` untuk tampilan sesi penuh; label sumbu, rentang Y (`defaultYRange`, `fitYRange`), jarak label waktu, dan pemilihan penanda diekspor sebagai fungsi murni agar bisa dites |
| `web/js/export.js` | `isoLocal` diekspor untuk dipakai `session-export.js` |
| `web/js/protocol.js` | Helper `detectUptimeRollback(prevUptimeMs, uptimeMs)` dan `parseCalibrationFactor(line)` |
| `web/js/cart.js` | Memakai `detectUptimeRollback()`; aturan slack 1.000 ms tetap |
| `web/js/sources/demo.js` | Opsi `driftGPerMin` (bawaan 0) dan auto-zero sederhana yang hanya aktif bila drift > 0 |
| `web/tools/bridge/bridge.mjs` | Hanya log: cetak URL `monitor.html` dan URL embed di samping URL dashboard |
| `web/tools/static.mjs` | Tambah tipe MIME `.woff2` → `font/woff2` |
| `web/README.md`, `CLAUDE.md` bagian 13 | Dokumentasi monitor, embed, dan daftar cek jaringan |

## 6. Kontrak modul

### 6.1 `sensor-state.js`

```js
createSensorState() -> state
applyLine(state, parsed, nowMs) -> { state, marks }
setConnection(state, status, nowMs) -> { state, marks }   // 'online' | 'connecting' | 'offline'
```

`parsed` adalah keluaran `parseLine()`. State memuat:

| Field | Sumber |
| --- | --- |
| `connection` | `setConnection()` |
| `raw`, `weightG`, `noiseG`, `stable`, `scanPending`, `lastSensorAt` | Baris `[SENSOR]` |
| `calibrated`, `tared`, `hxOnline`, `deviceId`, `lastUptimeMs` | Payload JSON terakhir |
| `fault` | `'saturation'` dari `HX711_SATURATION`; `'timeout'` dari `HX711_TIMEOUT`; dikosongkan oleh log `[HX711] Pulih dari saturasi`, log `[HX711] Sampel diterima.`, atau banner boot |
| `pending` | `{uid, startedAt}` dari `RFID_SCAN`; dikosongkan oleh `ITEM_ADDED`, `ITEM_REMOVED`, `TAG_TIMEOUT`, `HX711_*`, atau `scan_pending=tidak` |
| `lastEvent` | `{event, uid, deltaG, at}` dari payload selain `TELEMETRY`, `STATUS`, `PONG` |
| `factor` | `parseCalibrationFactor()` dari baris `[CAL OK] Faktor=…` |

`marks` adalah daftar `{kind, t, ...}` untuk grafik dan sesi. Nilai `kind`: `event` (setiap payload selain `TELEMETRY`/`STATUS`/`PONG`, membawa `event`, `uid`, `deltaG`, `weightG`, `seq`, `uptimeMs`), `restart` (banner boot atau `detectUptimeRollback()`), `tare`, `cal`, `putus`, `sambung`.

### 6.2 `session.js`

```js
SESSION_TYPES = {
  'drift-kosong':   { label: 'drift kosong',   needsRef: false },
  'drift-berbeban': { label: 'drift berbeban', needsRef: true  },
  'akurasi':        { label: 'akurasi beban',  needsRef: true  },
  'noise':          { label: 'noise diam',     needsRef: false },
  'bebas':          { label: 'bebas',          needsRef: false },
}
validateConfig({ name, type, refG, factor, durationMs }) -> null | pesan
createSession({ id, name, type, refG, factor, durationMs, startedAt }) -> session
addSample(session, { t, raw, weightG, noiseG, stable, scanPending })
addMark(session, mark)                       // dari sensor-state
shouldAutoStop(session, nowMs) -> boolean    // durationMs tercapai
stopSession(session, { t, reason })          // 'manual' | 'durasi' | 'terhenti'
summarize(session) -> summary
```

`validateConfig()` menolak nama kosong, jenis tidak dikenal, `refG` kosong atau ≤ 0 untuk jenis `needsRef`, `factor` yang diisi tetapi bernilai 0 atau tidak hingga, dan `durationMs` yang diisi tetapi ≤ 0. `factor` dan `durationMs` opsional. Bila kolom faktor kosong, `main.js` mengisinya dari `state.factor` jika tersedia. Sesi boleh dimulai ketika berat belum valid.

**Segmen berat** dimulai pada awal sesi atau penanda `tare`, `cal`, atau `restart` terakhir di dalam sesi, dan berakhir pada `stoppedAt` atau sampel terakhir. Statistik berat hanya memakai segmen ini, karena berat dinolkan ulang pada penanda tersebut. Raw adalah rata-rata ADC mentah yang tidak dipengaruhi TARE, CAL, atau auto-zero, sehingga statistik raw memakai seluruh sesi.

**Jendela awal/akhir** adalah sampel valid dalam 10 detik pertama `[mulai, mulai + 10 dtk)` dan 10 detik terakhir `(akhir − 10 dtk, akhir]` dari rentang yang dihitung. Drift bernilai `null` jika rentang lebih pendek dari 20 detik (kedua jendela akan tumpang tindih) atau salah satu jendela berisi kurang dari 5 sampel valid.

| Field ringkasan | Rumus |
| --- | --- |
| `durationS` | (`stoppedAt` atau sampel terakhir) − `startedAt` |
| `samples`, `validPct` | Jumlah sampel; persentase dengan `weightG` bukan `null` |
| `stablePct` | Persentase sampel valid dengan `stable` benar |
| `weight.mean`, `sd`, `min`, `max` | Sampel valid dalam segmen berat; `sd` simpangan baku sampel (n − 1) |
| `weight.driftG` | Rata-rata jendela akhir − rata-rata jendela awal, dalam segmen berat |
| `weight.driftGPerMin` | `driftG` ÷ durasi segmen berat dalam menit |
| `raw.driftCounts` | Rata-rata raw jendela akhir − jendela awal, seluruh sesi |
| `raw.driftG` | `driftCounts ÷ factor`; `null` jika faktor tidak diketahui. Faktor negatif sah |
| `noise.mean`, `noise.max` | Sampel dengan `noiseG` bukan `null` |
| `accuracy.errorG`, `errorPct` | Hanya jika `refG` ada: rata-rata sampel valid dan stabil dalam segmen berat − `refG`; persen = `errorG ÷ refG × 100` |
| `events` | Jumlah per jenis event |
| `warnings` | Kode di bawah |

Kode peringatan: `restart`, `saturasi`, `timeout`, `celah` (selang antarsampel > 3 detik; membawa jumlah dan celah terpanjang), `tare-di-tengah`, `cal-di-tengah`, `terhenti`, `sampel-kurang` (drift `null` karena jendela kurang sampel), `event-palsu` (ada `WEIGHT_CHANGED_UNPAIRED` pada jenis `drift-kosong` atau `drift-berbeban`).

Drift raw hanya bermakna bila beban tidak berubah selama sesi; pada sesi `akurasi` atau `bebas` dengan barang masuk/keluar, nilainya tetap dilaporkan tetapi mencerminkan perubahan beban.

Untuk laporan: pada platform kosong, auto-zero firmware menahan berat dekat 0 sehingga drift fisik hanya terlihat di `raw.driftG`. Saat berbeban, firmware hanya menggeser berat acuan internal, sehingga drift tetap terlihat di `weight.driftG`; bukti kompensasinya adalah tidak adanya `event-palsu`.

### 6.3 `session-store.js`

```js
createSessionStore(storage) -> { list(), load(id), save(session), remove(id), recoverActive(), lastError }
```

Indeks di kunci `monitor.sessions` (id, nama, jenis, waktu mulai dan berhenti, alasan berhenti), tiap sesi di `monitor.session.<id>`. Sampel disimpan sebagai array ringkas `[t, raw, weightG, noiseG, stable, scanPending]`; sesi 30 menit sekitar 70 KB. Batas 20 sesi tersimpan. `save()` saat penuh atau saat storage melempar error tidak menghapus apa pun dan mengisi `lastError`. Setiap akses dibungkus `try/catch`.

### 6.4 `rig-view.js`

```js
rigView(state, nowMs, { fullScaleG = 1000 }) -> view
```

| Field `view` | Aturan |
| --- | --- |
| `deflectDeg` | `clamp(weightG ÷ fullScaleG, −0,2, 1,5) × 4`; 0 bila berat `null` |
| `loadBlock` | Terlihat bila `weightG ≥ CHANGE_THRESHOLD_G` (20 g, dari `cart.js`); ukuran ∝ akar pangkat tiga `weightG ÷ fullScaleG` |
| `cellStatus` | Prioritas dari atas: `fault` (berkedip) · `invalid` (berat `null`, belum TARE/kalibrasi) · `moving` · `stable`. Bila `offline`, seluruh model meredup dan `statusText` menjadi `offline` |
| `readerFlash` | `info` selama 600 ms sesudah `RFID_SCAN`; `warn` selama 600 ms sesudah `RFID_BUSY` atau `RFID_SCAN_UNVERIFIED` |
| `ring` | Saat `pending`: `info`, progres `(now − startedAt) ÷ 10.000`. Sesudah `ITEM_ADDED`/`ITEM_REMOVED`: `ok` penuh selama 800 ms. Sesudah `TAG_TIMEOUT`: `danger` memudar selama 1.500 ms |
| `ledOn` | Benar selama 300 ms sesudah `ITEM_ADDED` diterima |
| `offline` | `connection !== 'online'` |
| `label` | `weightText` (`0.174 kg`), `statusText` (`stabil`, `bergerak`, `belum valid`, `saturasi`, `timeout`, `offline`), `uid` terakhir |
| `animating` | Benar bila ada kedipan, cincin, atau LED yang masih berjalan |

### 6.5 `rig.js`

`new RigScene({ container, overlay })`, `update(view)`, `resize()`, `resetView()`, `dispose()`.

Objek dibuat dari primitif three.js r160 (`web/vendor/three/`) dengan OrbitControls: pelat dasar, load cell batang dengan dua lubang dan satu ujung dibaut ke dasar lewat spacer, platform pada ujung bebas, papan HX711 dengan empat kabel ke load cell, papan RC522 dengan lilitan antena, ESP32 dengan LED. Material abu-abu monokrom dengan garis tepi tipis (`EdgesGeometry`) di atas lantai dot-grid. Warna dibaca dari variabel CSS token saat inisialisasi, sehingga tidak ada kode warna hex di JS.

Label teks ditempatkan di samping model dengan pola proyeksi yang sama seperti `labels.js`. Gambar ulang hanya saat `update()` mengubah view atau `view.animating` benar; pixel ratio dibatasi 1,5; animasi dimatikan bila `prefers-reduced-motion`. Bila `webglAvailable()` dari `scene.js` bernilai salah, `main.js` menampilkan blok status teks sebagai pengganti.

## 7. Tampilan

### 7.1 Tata letak

```text
┌ header: sumber data · koneksi · chip stabil/kalibrasi/TARE/HX711 ─────────┐
├──────────── 3D replika alat ────────────┬──────── SESI UJI ──────────────┤
│ model + label status + berat live       │ form: nama, jenis, beban acuan,│
│                                         │ faktor, durasi · [Mulai][Stop] │
├──── grafik (sumbu waktu sama) ──────────┤ ringkasan live                 │
│ BERAT (g)                               │ daftar sesi + ekspor + hapus   │
│ RAW (counts)                            │                                │
│ NOISE_PP (g)                            │                                │
├──────────── log event + konsol perintah ┴────────────────────────────────┤
```

Di bawah 900 px kolom menjadi satu dengan urutan: header, 3D, grafik, sesi, log. Saat sumber Demo aktif, panel alat menampilkan bilah demo: tombol skenario, pilihan otomatis, dan drift g/mnt (`DemoSource.setDrift`). Jendela grafik live dapat dipilih 2, 5, atau 15 menit. Memilih sesi di daftar mengganti grafik ke rentang sesi penuh (`setRange`) sampai tombol `Live` ditekan.

Penanda grafik: `+` barang masuk, `−` barang keluar, `!` berubah tanpa scan, `T` TARE, `C` kalibrasi, `S` saturasi, `X` timeout HX711, `R` restart, `·` putus. Setiap penanda mempunyai label teks di tooltip; warna bukan satu-satunya pembeda.

### 7.2 Gaya Monolith

- Token dari `web/vendor/monolith/`; `monitor.css` hanya memakai variabel token, tanpa kode warna hex.
- Kartu: permukaan opak, border 1px, radius `lg`, kicker huruf besar.
- Warna hanya untuk sinyal: `--status-ok`, `--status-warn`, `--status-danger`, `--status-info` pada chip, load cell, cincin scan, LED, dan penanda grafik.
- Teks: label huruf besar (`SESI UJI`, `RAW`); isi huruf kecil bergaya log (`drift kosong · 05:00 · 300 sampel`); tombol huruf awal kapital (`Mulai`, `Stop`, `Ekspor CSV`). Glyph yang dipakai: `· → ✓ ✕`. Tanpa emoji.
- Grafik memakai font JetBrains Mono lewat opsi `font`.

### 7.3 Parameter URL

| Parameter | Arti |
| --- | --- |
| `demo=1` | Langsung menjalankan simulator, sama seperti dashboard 3D |
| `ws=auto` | WebSocket ke host halaman (disajikan bridge) |
| `ws=<url>` | WebSocket ke alamat lain |
| `embed=1` | Mode embed (bagian 8) |
| `3d=0` | Tanpa model 3D |
| `fs=<gram>` | Skala visual lentur platform; bawaan 1000 |

## 8. Mode embed

- Alamat: `http://<ip-laptop-sensor>:8787/monitor.html?ws=auto&embed=1`, disajikan `node bridge.mjs --port COMx --lan`.
- Tampil: model 3D, berat live, chip status, grafik berat 2 menit, event terakhir.
- Disembunyikan: panel sesi, konsol, pilihan sumber, input perintah. Mode embed tidak pernah mengirim perintah, apa pun pengaturan bridge.
- `embed=1` tanpa parameter `ws` dianggap `ws=auto`.
- Tata letak mengikuti ukuran iframe; di bawah 480 px model 3D berada di atas angka. `&3d=0` untuk versi ringan.
- Di sisi teman: `<iframe src="http://<ip>:8787/monitor.html?ws=auto&embed=1" width="480" height="360"></iframe>`.
- Saat klien tersambung, bridge mengirim ulang riwayat event dan baris `[SENSOR]` terakhir; `WebSocketSource` menyambung ulang sendiri dengan jeda bertambah sampai 15 detik.

Daftar cek jaringan (ditulis di `web/README.md`):

- Windows Firewall mengizinkan Node pada jaringan Private, port 8787.
- Kedua laptop di Wi-Fi yang sama. Jika Wi-Fi memakai *client isolation* (umum di Wi-Fi kampus), pakai hotspot HP.
- Dashboard teman harus dibuka lewat `http://`. Halaman `https://` memblokir iframe `http://` (*mixed content*).

## 9. Penanganan error

### 9.1 Kondisi dan respons

| Kondisi | Respons |
| --- | --- |
| Sumber putus | Chip `offline`, model meredup, grafik berlubang (titik `null`). Sesi tetap berjalan dengan penanda `putus`/`sambung`; celah > 3 detik menjadi peringatan `celah` |
| ESP restart | Penanda `restart`; chip TARE tidak valid; peringatan `restart`; segmen berat baru |
| `berat=belum valid` | Sampel direkam dengan berat `null` dan tidak masuk statistik berat |
| `HX711_SATURATION` / `HX711_TIMEOUT` | Load cell `fault`, penanda grafik, peringatan sesi |
| `TARE_OK` / `CALIBRATION_OK` di tengah sesi | Penanda; segmen berat baru; statistik raw tetap untuk seluruh sesi |
| Faktor tidak diketahui | `raw.driftG` `null`; ringkasan menampilkan counts saja |
| Konfigurasi sesi tidak sah | Tombol `Mulai` nonaktif dengan pesan dari `validateConfig()` |
| Storage penuh atau mati | Sesi tetap di memori; peringatan `ekspor sebelum menutup tab`; tidak ada penghapusan otomatis |
| Tab ditutup saat sesi berjalan | Konfirmasi `beforeunload`. Setelah dimuat ulang, sesi yang tadi aktif ditandai `terhenti` dan bisa diekspor, tidak dilanjutkan |
| Durasi tercapai | `stopSession` dengan alasan `durasi` |
| Bridge tidak terjangkau | `menyambung ke <host>…` dan sambung ulang otomatis |
| WebGL tidak tersedia | Blok status teks menggantikan model |
| Baris rusak atau JSON tidak sah | Ditangani `protocol.js`: tidak diproses, hanya tampil di konsol |
| Port serial dipakai aplikasi lain | Pesan error Web Serial yang sudah ada; untuk dua halaman sekaligus, pakai bridge |

### 9.2 Kompatibilitas `chart.js`

`chart.js` membaca `--chart-axis`, `--chart-grid`, `--text-muted`, `--series-1`, `--surface-1`, `--status-good`, `--status-serious`, `--status-critical`. `monitor.css` mendefinisikan alias variabel tersebut ke token Monolith, sehingga `chart.js` tidak bergantung pada `style.css`.

## 10. Ekspor

| Berkas | Isi |
| --- | --- |
| `sesi-<nama>-<stamp>.csv` | Satu baris per sampel: `t_s, jam, raw, berat_g, noise_g, stabil, scan_pending, event`. `event` berisi nama event dan penanda yang tiba sejak sampel sebelumnya, dipisah `;` |
| `ringkasan-<stamp>.csv` | Satu baris per sesi tersimpan: nama, jenis, waktu mulai, seluruh field ringkasan, dan kode peringatan |
| `sesi-<nama>-<stamp>.png` | Tiga grafik sesi penuh digabung di kanvas offscreen, dengan judul, ringkasan teks, dan keterangan penanda yang muncul |

Escaping CSV memakai `csvCell()` yang sudah ada.

## 11. Pengujian

### 11.1 Unit dan integrasi (`cd web && npm test`)

- `sensor-state`: setiap jenis baris; restart lewat banner dan uptime mundur; offline; `pending` dibuat dan dikosongkan; `fault` dibuat dan dipulihkan; faktor dari `[CAL OK]`.
- `session`: data sintetis dengan hasil yang dihitung tangan untuk rata-rata, `sd`, min/maks, drift jendela 10 detik, laju g/menit, `raw.driftG` dengan faktor negatif, error g dan %, `validPct`, `stablePct`, berat `null` diabaikan, celah, segmen sesudah TARE/CAL/restart, `sampel-kurang`, `event-palsu`, `shouldAutoStop`, `validateConfig`.
- `session-store`: simpan/muat/hapus dengan storage palsu, batas 20 sesi, storage melempar error, tidak ada penghapusan otomatis.
- `rig-view`: batas lentur, `loadBlock`, setiap `cellStatus`, kedipan reader, progres dan durasi cincin, LED 300 ms, `offline`, `animating`.
- `export`: `sessionCsv` dan `summaryCsv`, termasuk escaping.
- `demo`: `driftGPerMin = 0` menghasilkan keluaran identik dengan sekarang; drift > 0 menggeser raw dan auto-zero menahan berat kosong dekat 0.
- `chart`: fungsi format dan pemilihan penanda yang dipisah sebagai fungsi murni.
- Integrasi: `DemoFirmware` dengan drift +30 g per 5 menit pada platform kosong, dijalankan dengan waktu virtual melalui `parseLine` → `sensor-state` → `session`. Harapan: `raw.driftG` ≈ +30 g (toleransi ±3 g), `|weight.driftG|` ≤ 3 g, tanpa `event-palsu`.
- 46 tes yang sudah ada tetap lulus.

### 11.2 Browser (Playwright + Chrome lokal)

- `monitor.html` mode demo pada lebar desktop dan HP, tanpa error console.
- Mulai/stop sesi, isi CSV yang diunduh, PNG tidak kosong, berhenti otomatis pada durasi.
- Reload saat sesi berjalan menghasilkan status `terhenti`.
- Embed: halaman uji di port lain memasang iframe dari `bridge.mjs --demo --lan`; cek `&3d=0` dan tidak ada input perintah.
- Fallback tanpa WebGL dan `prefers-reduced-motion`.
- axe-core 0 pelanggaran.
- Pemeriksaan bahwa `monitor.css` dan `web/js/monitor/` tidak memuat kode warna hex.

### 11.3 Hardware (dijalankan pengguna)

- Sesi `drift kosong` dan `drift berbeban` 5 menit dengan ESP32 fisik; cocokkan CSV dengan log Serial pada waktu yang sama.
- Buka mode embed dari laptop teman di Wi-Fi yang sama.

Sampai uji ini dijalankan, dokumentasi menyatakan monitor **belum diuji di hardware**.

## 12. Urutan pengerjaan

1. Fondasi murni: helper `protocol.js`, `sensor-state`, `session`, `session-store`, `rig-view`, ekspor, beserta tes.
2. Opsi drift di `demo.js` dan tes integrasi.
3. Aset Monolith lokal, `monitor.html`, `monitor.css`, grafik tiga seri, panel sesi (kebutuhan 1 dan 2 tanpa 3D).
4. `rig.js` dan panel 3D.
5. Mode embed dan log URL di bridge.
6. Uji browser, dokumentasi `web/README.md` dan CLAUDE.md bagian 13.
