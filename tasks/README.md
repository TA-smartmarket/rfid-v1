# Rencana implementasi

Setiap rencana disimpan di folder bertanggal `YYYY-MM-DD-<topik>/`, berisi `plan.md` (keputusan, urutan, risiko) dan `todo.md` (tugas dengan kriteria penerimaan dan titik cek). Rencana yang masih memiliki tugas terbuka tidak ditimpa; rencana baru dibuat di folder baru.

| Folder | Spec | Keadaan rencana (per 14 Des 2026) |
| --- | --- | --- |
| [`2026-11-26-monitor-sensor/`](2026-11-26-monitor-sensor/) | `docs/superpowers/specs/2026-11-26-monitor-sensor-design.md` | T1–T12 selesai; T13–T17 terbuka |
| [`2026-12-11-kalibrasi-wizard/`](2026-12-11-kalibrasi-wizard/) | `docs/superpowers/specs/2026-12-11-kalibrasi-wizard-design.md` | Selesai 11 Des 2026 |
| [`2026-12-11-log-disk/`](2026-12-11-log-disk/) | `docs/superpowers/specs/2026-12-11-log-disk-dan-laporan-bug-design.md` | Selesai 11 Des 2026 |
| [`2026-12-12-keluar-otomatis/`](2026-12-12-keluar-otomatis/) | `docs/superpowers/specs/2026-12-12-keluar-otomatis-berat-cocok-design.md` | Fase 1–6 selesai 12 Des 2026; perbaikan `ens6` (`c3bf582`) selesai 12 Des; deploy Node-RED selesai 14 Des |
| — (tanpa folder rencana; dikerjakan langsung atas permintaan pemilik) | `docs/superpowers/specs/2026-12-12-mqtt-wifi-design.md` | Diimplementasikan 12 Des 2026; topik `cmd` diperluas 14 Des |
| — (tanpa folder rencana; dikerjakan langsung atas permintaan pemilik) | `docs/superpowers/specs/2026-12-14-dashboard-rfid-daring-design.md` | Kode selesai 14 Des 2026 (`7b24667`, `d7fc697`, `2123aff`, `c007041`); di-deploy ke server tim 14 Des 2026 |

Status uji (diuji di hardware, lulus tes host/Playwright, belum diuji) hanya dicatat di `docs/status-dan-uji.md`.