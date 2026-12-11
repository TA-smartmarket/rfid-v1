# Diagram arsitektur Smart Market

Disusun 22 Oktober 2026 dan diperbarui 11 Desember 2026 berdasarkan `src/main.cpp`, [`firmware.md`](firmware.md), dan [`panduan-hardware.md`](panduan-hardware.md).
Garis penuh menunjukkan alur yang tersedia di firmware dan alat uji. Garis putus-putus dan kotak kuning menunjukkan bagian yang belum diimplementasikan. Keberadaan kode tidak berarti seluruh perangkat sudah diuji di hardware; status pengujian ada di [`status-dan-uji.md`](status-dan-uji.md).

```mermaid
flowchart TB
    subgraph INPUT["Perangkat masukan"]
        TAG["Tag RFID pada barang"] --> RFID["RFID reader RC522"]
        LOAD["Load cell / platform barang"] --> HX["HX711"]
        BTN["Tombol TARE GPIO25<br/>tahan 2 detik"]
    end

    subgraph SENSOR["ESP32 sensor — implementasi saat ini"]
        READ["Baca UID dan berat"]
        PROC["Kalibrasi, TARE, median-3, rata-rata 10 sampel<br/>Kompensasi drift dan auto-zero<br/>Pasangkan satu UID dengan perubahan berat"]
        NVS[("NVS: faktor kalibrasi")]
        EVENT["Event barang masuk / keluar<br/>Status sensor dan telemetri"]
        TX["Payload JSON<br/>sendToServerPlaceholder()"]
        RX["Perintah masuk<br/>receiveFromServerPlaceholder()"]
        READ --> PROC --> EVENT --> TX
        NVS <-->|"Baca / simpan faktor"| PROC
        RX -->|"PING, GET_STATUS, TARE"| PROC
        BTN -->|"TARE"| PROC
    end

    RFID -->|"SPI: UID"| READ
    HX -->|"DOUT / SCK: sampel berat"| READ
    EVENT -->|"Pola per event + status"| IND["LED GPIO27 + buzzer GPIO13<br/>melalui driver"]
    TX -->|"Cetak JSON; simulasi TX"| SERIAL["Serial USB<br/>115200 baud"]
    SERIAL -->|"Input manual RX ...; simulasi RX"| RX

    subgraph TEST["Jalur uji — hanya untuk monitoring"]
        BRIDGE["bridge.mjs di laptop"]
        WEB["Dashboard web<br/>index.html, monitor.html"]
        NR["Node-RED tim<br/>Dashboard 2.0"]
        BRIDGE -->|"WebSocket"| WEB
        BRIDGE -->|"HTTP POST"| NR
    end

    SERIAL -->|"Baris JSON dan log [SENSOR]"| BRIDGE

    subgraph FUTURE["Belum diimplementasikan"]
        LINK["P1 · UART dua arah<br/>Frame, ACK, dan sesi boot belum dibuat"]
        MAIN["P2 · ESP32-S3 koordinator<br/>Terima event dan kirim perintah"]
        APP["P3 · Backend / aplikasi<br/>Pengolahan keranjang dan tampilan"]
        DB[("P4 · Database produk<br/>Pemetaan UID, nama, dan harga")]
        LINK -.->|"Data sensor"| MAIN
        MAIN -.->|"Perintah / ACK"| LINK
        MAIN -.->|"Data untuk diproses"| APP
        APP -.->|"Akses data produk"| DB
        DB -.->|"Informasi produk"| APP
    end

    TX -.->|"Integrasi TX nyata"| LINK
    LINK -.->|"Integrasi RX nyata"| RX

    classDef future fill:#fff7df,stroke:#b7791f,stroke-width:2px,stroke-dasharray:6 4,color:#553400;
    class LINK,MAIN,APP,DB future;
```

## Alur yang sudah tersedia

1. RC522 membaca UID. HX711 membaca sinyal load cell.
2. ESP32 melakukan kalibrasi, TARE, filter median-3 untuk membuang glitch, rata-rata 10 sampel, dan pemeriksaan kestabilan. Drift lambat diserap ke berat acuan, dan titik nol dikoreksi otomatis saat platform kosong ([`firmware.md`](firmware.md) bagian 5.1).
3. Scan satu tag saat berat valid dan stabil, lalu masukkan atau keluarkan satu barang dalam 10 detik. Perubahan berat stabil minimal 20 g menghasilkan `ITEM_ADDED` atau `ITEM_REMOVED`.
4. Setiap event penting memicu pola LED GPIO27 dan buzzer GPIO13 (masuk, keluar, peringatan, alarm tanpa scan, sensor error). Tanpa event, LED menampilkan status sensor error/belum siap/siap ([`panduan-hardware.md`](panduan-hardware.md) bagian 2.4). Event serta telemetri periodik setiap 5 detik dicetak sebagai JSON ke Serial.
5. Perintah `RX PING`, `RX GET_STATUS`, dan `RX TARE` yang diketik di Serial Monitor mensimulasikan perintah dari ESP32 koordinator.
6. Untuk pengujian, `web/tools/bridge/bridge.mjs` membaca Serial USB di laptop dan meneruskannya ke dashboard web lewat WebSocket serta ke Node-RED tim lewat HTTP POST. Jalur ini hanya untuk monitoring dan bukan jalur final.

## Bagian yang belum diimplementasikan

Jalur final mengikuti blueprint tim: ESP32 sensor → UART dua arah → ESP32-S3 koordinator → backend. MQTT tidak dipakai, baik di jalur final maupun di jalur uji. Rincian rekomendasinya ada di [`firmware.md`](firmware.md) bagian 6.

| ID | Bagian | Keputusan dan detail yang belum dibuat |
| --- | --- | --- |
| P1 | Komunikasi ESP32 sensor–koordinator | UART dua arah sudah diputuskan. Rekomendasi yang belum diimplementasikan: UART2 115200 8N1 (UART0 tetap untuk upload dan log), TX/RX disilang dengan GND bersama, satu baris JSON diakhiri LF per event, ID event dan sesi boot, serta ACK dan retry. |
| P2 | ESP32-S3 koordinator | Penerima event, validasi payload, penanganan nomor urut dan sesi boot, serta pengiriman perintah kembali ke sensor. |
| P3 | Backend / aplikasi | Lokasi pengolahan data, antarmuka integrasi, logika keranjang, dan tampilan pengguna. |
| P4 | Database produk | Pemetaan UID ke identitas barang, nama produk, dan harga; struktur serta lokasi penyimpanan belum ditentukan. |

Hubungan backend, aplikasi, dan database pada diagram merupakan usulan tempat pengembangan, bukan sistem yang sudah diimplementasikan.

## Data yang sudah disiapkan

Payload saat ini memuat `device_id`, `seq`, `uptime_ms`, `event`, `uid`, `weight_g`, `delta_g`, `stable`, `calibrated`, `tared`, `hx711_online`, `simulated`, `delivered`, dan `transport`.

`weight_g` dan `delta_g` memakai gram; tampilan Serial Monitor memakai kilogram. UID atau berat dapat bernilai `null` sesuai kondisi pembacaan.

Saat ini `simulated: true`, `delivered: false`, dan `transport: "serial_placeholder"`. Belum ada pengiriman antar-ESP maupun ACK asli. Saat komunikasi diimplementasikan, status pengiriman harus mengikuti hasil komunikasi yang sebenarnya.

Titik integrasi tersedia di `sendToServerPlaceholder()` untuk TX dan `receiveFromServerPlaceholder()` untuk RX. Diagram ini tidak mengubah firmware.
