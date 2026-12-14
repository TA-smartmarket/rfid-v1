# Diagram arsitektur Smart Market

Disusun 22 Oktober 2026, ditulis ulang 14 Desember 2026 setelah keputusan Wi-Fi + MQTT (K-12, 12 Des 2026) dan dashboard daring (K-15, 14 Des 2026). Sumber: `src/main.cpp`, `src/net.cpp`, [`firmware.md`](firmware.md), [`mqtt.md`](mqtt.md), dan [`keputusan.md`](keputusan.md).

Garis penuh menunjukkan alur yang ada di kode per 14 Desember 2026. Garis putus-putus menunjukkan bagian yang dikerjakan anggota tim lain atau jalur opsional. Keberadaan kode tidak berarti sudah diuji di hardware; status pengujian hanya ada di [`status-dan-uji.md`](status-dan-uji.md).

Berkas `arsitektur.drawio` masih menggambar rencana lama (UART ke ESP32-S3) dan belum digambar ulang per 14 Desember 2026; pakai diagram di bawah sebagai acuan.

```mermaid
flowchart TB
    subgraph INPUT["Perangkat masukan"]
        TAG["Tag RFID pada barang"] --> RFID["Modul kompatibel RC522<br/>13,56 MHz"]
        LOAD["Load cell / platform barang"] --> HX["HX711"]
        BTN["Tombol GPIO25<br/>klik = TARE, tahan 2 dtk = wizard"]
    end

    subgraph SENSOR["ESP32 sensor (src/main.cpp, src/net.cpp)"]
        READ["Baca UID dan berat"]
        PROC["Kalibrasi, TARE, median-3, rata-rata 10 sampel<br/>drift dan auto-zero<br/>pemasangan UID–berat (IDLE / WAIT_WEIGHT / WAIT_TAG)"]
        NVS[("NVS: faktor kalibrasi (trolley_sensor)<br/>Wi-Fi dan akun broker (trolley_net)")]
        SEND["sendToServer(): indikator, JSON ke Serial,<br/>antrean task net_tx / antrean offline"]
        CMD["handleCommand(): Serial, RX, topik cmd"]
        READ --> PROC --> SEND
        NVS <--> PROC
        CMD --> PROC
        BTN --> PROC
    end

    RFID -->|"SPI: UID"| READ
    HX -->|"DOUT / SCK"| READ
    SEND -->|"Pola per event"| IND["LED GPIO27 + buzzer GPIO13"]
    SEND -->|"Baris JSON dan log"| SERIAL["Serial USB 115200"]
    SERIAL -->|"Perintah, termasuk WIFI/MQTT"| CMD

    SEND ==>|"Wi-Fi, MQTT TLS 8883<br/>event, log, status (LWT)"| BROKER[("Broker MQTT tim<br/>103-155-224-184.sslip.io")]
    BROKER ==>|"topik cmd"| CMD

    subgraph SERVER["Server tim (Caddy)"]
        NR["Node-RED: Smart Market · RFID<br/>nodered.…/dashboard/rfid"]
        ONLINE["bridge.mjs --mqtt --server + login<br/>rfid.… (di-deploy 14 Des, pm2)"]
    end
    BROKER --> NR
    BROKER --> ONLINE
    ONLINE -->|"perintah terbatas"| BROKER

    subgraph LAPTOP["Alat uji di laptop"]
        WEB["Dashboard web 3D<br/>index.html, monitor.html"]
        BRIDGE["bridge.mjs (--port / --mqtt / --demo)"]
    end
    SERIAL -->|"Web Serial"| WEB
    SERIAL --> BRIDGE
    BROKER -.->|"--mqtt"| BRIDGE
    BRIDGE -->|"WebSocket"| WEB
    BRIDGE -.->|"HTTP POST (--nodered)"| NR
    ONLINE -->|"HTTPS + WSS"| PHONE["Ponsel"]

    subgraph TEAM["Anggota tim lain (di luar repo ini)"]
        APP["Aplikasi belanja / kasir"]
        DB[("Master produk: UID, nama, harga, berat")]
        APP -.-> DB
    end
    BROKER -.->|"event"| APP
```

## Alur yang tersedia per 14 Desember 2026

1. RC522 membaca UID; HX711 membaca load cell. Firmware melakukan kalibrasi, TARE, filter, dan memasangkan satu scan dengan satu perubahan berat stabil ≥ 20 g. Barang keluar cukup diangkat dan dicocokkan dengan berat masuk ([`firmware.md`](firmware.md) bagian 3.2).
2. `sendToServer()` memicu pola LED/buzzer, mencetak JSON ke Serial, lalu menyerahkan payload ke task `net_tx` untuk di-publish ke topik `event`. Saat broker putus, event penting disimpan di antrean offline (maksimal 50).
3. Log penting (`[SENSOR]` tiap detik, `[WIFI]`, `[MQTT]`, umpan balik wizard) di-publish ke topik `log`; status `online` (retained) dan LWT `offline` ke topik `status`.
4. Perintah masuk dari Serial, `RX` (simulasi), atau topik `cmd`. Dari jaringan hanya `T`, `S`, `PING`, wizard `C`/`X`/massa, `NET`, dan `WIFI LIST/ADD/DEL` yang diterima ([`firmware.md`](firmware.md) bagian 6.1).
5. Konsumen data: Node-RED tim (`/dashboard/rfid`, MQTT In), dashboard web 3D di laptop (Web Serial atau `bridge.mjs`), dan dashboard daring `bridge.mjs --mqtt --server` dengan login (di-deploy ke server tim 14 Des 2026 di `https://rfid.103-155-224-184.sslip.io`).

## Bagian di luar repo ini

Aplikasi belanja, kasir, positioning, navigasi, dan master produk dikerjakan anggota tim lain. Mereka membaca broker sesuai kontrak [`mqtt.md`](mqtt.md). Rencana lama UART ke ESP32-S3 koordinator (K-00) tidak lagi dipakai.

## Data yang dikirim

Payload `event` memuat `device_id`, `boot_id`, `seq`, `uptime_ms`, `event`, `uid`, `weight_g`, `delta_g`, `match`, `stable`, `calibrated`, `tared`, `hx711_online`, `simulated` (`false`), dan `transport` (`"mqtt"`). Bukti sampai di broker adalah ACK QoS 1 (`[MQTT] Terkirim seq=N` di Serial), bukan field payload. Arti setiap field ada di [`firmware.md`](firmware.md) bagian 4.
