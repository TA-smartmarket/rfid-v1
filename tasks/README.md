# Rencana implementasi

Setiap rencana disimpan di folder bertanggal `YYYY-MM-DD-<topik>/`, berisi `plan.md` (keputusan, urutan, risiko) dan `todo.md` (tugas dengan kriteria penerimaan dan titik cek). Rencana yang masih memiliki tugas terbuka tidak ditimpa; rencana baru dibuat di folder baru.

| Folder | Spec | Status |
| --- | --- | --- |
| [`2026-11-26-monitor-sensor/`](2026-11-26-monitor-sensor/) | `docs/superpowers/specs/2026-11-26-monitor-sensor-design.md` | T1–T12 selesai; T13–T17 terbuka |
| [`2026-12-11-kalibrasi-wizard/`](2026-12-11-kalibrasi-wizard/) | `docs/superpowers/specs/2026-12-11-kalibrasi-wizard-design.md` | Selesai 11 Des 2026 (lulus tes host/Playwright); uji di perangkat menunggu HX711 dan RC522 berfungsi |
| [`2026-12-11-log-disk/`](2026-12-11-log-disk/) | `docs/superpowers/specs/2026-12-11-log-disk-dan-laporan-bug-design.md` | Selesai 11 Des 2026 (lulus unit test/Playwright); belum dicoba dengan ESP32 fisik |
| [`2026-12-12-keluar-otomatis/`](2026-12-12-keluar-otomatis/) | `docs/superpowers/specs/2026-12-12-keluar-otomatis-berat-cocok-design.md` | Fase 1–6 selesai 12 Des 2026; uji alat `ens5`/`ens6` dilakukan, perbaikan `ens6` belum diuji di alat; deploy Node-RED menunggu pemilik |
| — (tanpa folder rencana; dikerjakan langsung atas permintaan pemilik) | `docs/superpowers/specs/2026-12-12-mqtt-wifi-design.md` | Diimplementasikan 12 Des 2026; tersambung ke broker lewat hotspot (`ens5`); antrean offline, LWT, `cmd`, `bridge --mqtt`, dan Node-RED MQTT belum diuji di alat |
