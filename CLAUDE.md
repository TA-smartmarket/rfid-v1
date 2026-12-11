# SMART MARKET: RC522 + load cell HX711 dengan satu ESP32

Versi prototipe pembacaan sensor dan simulasi komunikasi dua arah. Dibuat 14 Oktober 2026.

**Implementasi 15 Oktober 2026:** kode aktif ada di `src/main.cpp` dan konfigurasi di `platformio.ini`. Tampilan Serial Monitor memakai kilogram dengan tiga desimal; perintah `CAL` dan payload `weight_g`/`delta_g` tetap memakai gram. Petunjuk kalibrasi sementara memakai iPhone 13 biasa dengan massa nominal 174 g. Faktor disimpan di NVS jika penulisan berhasil; TARE tetap wajib setiap boot. Deteksi saturasi HX711 dari program validasi juga dipertahankan.

**Pembaruan 27 Oktober 2026:** berdasarkan uji hardware 26–27 Oktober (bagian 11.1), firmware ditambah filter median-3 untuk membuang sampel glitch, konfirmasi saturasi 3 sampel berturut-turut beserta pemulihan 10 sampel, kompensasi drift lambat pada berat acuan, dan auto-zero saat platform kosong (bagian 10.1). Wiring HX711 di bagian 3.2 disesuaikan dengan pin pada kode saat itu (DOUT GPIO15, SCK GPIO4; sejak 10 Desember GPIO32/33).

**Pembaruan 10 Desember 2026:** HX711 dipindahkan dan disolder ke DOUT GPIO32 dan SCK GPIO33. Konstanta `HX_DOUT`/`HX_SCK` di firmware dan tabel bagian 3.2 sudah disesuaikan. Pengujian HX711 di Arduino IDE memakai library bogde: argumen ketiga `begin()` adalah gain, sehingga `begin(DT, SCK, true)` membuat pembacaan membeku. Gunakan `begin(DT, SCK)`.

**Pembaruan 11 Desember 2026 (tombol TARE):** ditambah tombol TARE fisik di GPIO25 (ke GND, pull-up internal). Menahan tombol 2 detik menjalankan TARE sekali, selagi tombol masih ditekan. TARE yang ditolak dibunyikan dengan pola peringatan. Perintah `TARE` lewat Serial dan `RX TARE` tetap ada; ketiganya memakai `tryTare()` dengan syarat yang sama. Payload JSON tidak berubah. Diverifikasi dengan 22 skenario host dan build PlatformIO. **Belum diuji di hardware.**

**Pembaruan 11 Desember 2026 (indikator):** LED dipindah ke GPIO27 dan buzzer ke GPIO13. Hanya ada satu LED dan satu buzzer; GPIO25/GPIO26 tidak dipakai lagi. Setiap event dibedakan dengan pola nyala/mati dan prioritas: barang masuk, barang keluar, peringatan, alarm barang tanpa scan, sensor error, dan sistem siap. Tanpa pola, LED menampilkan status sensor error/belum siap/siap (bagian 3.4). Payload JSON tidak berubah. Diverifikasi dengan 21 skenario host dan build PlatformIO. **Belum diuji di hardware.**

**Pembaruan 11 Desember 2026:** ditambah validasi RFID. Saat boot dan setiap 2 detik, firmware membaca `VersionReg` lalu menguji tulis-baca SPI pada `ModWidthReg` (nilai asli dikembalikan), sehingga jalur MOSI ikut teruji. Reader yang putus dilaporkan sekali dengan `RFID_OFFLINE`. Reader yang merespons lagi, atau yang antenanya mati karena ter-reset, diinisialisasi ulang otomatis. UID yang panjangnya bukan 4/7/10 byte, berisi 00/FF semua, atau berupa UID acak 4 byte berawalan `08` ditolak dengan `RFID_INVALID` dan tidak dipasangkan dengan berat. Perintah `RFID` menginisialisasi ulang dan mencetak hasil validasi. Web mengenali kedua event baru. Diverifikasi dengan 19 skenario host, 165 unit test web, dan build PlatformIO. **Belum diuji di hardware.**

**Pembaruan 29 Oktober 2026:** ditambah dashboard web 3D realtime di folder `web/` (bagian 13). Dashboard membaca keluaran Serial firmware yang sudah ada, jadi firmware tidak diubah. Rencana dan status ada di `docs/PLAN_WEB_DASHBOARD.md`.

## 1. Target implementasi

Satu **ESP32 sensor** membaca UID tag melalui RC522 serta berat melalui HX711. Hasil pembacaan dan perubahan berat disiapkan sebagai payload untuk **ESP32 utama**, yang nantinya menjadi server atau koordinator sistem.

**Untuk versi ini, seluruh komunikasi antarkedua ESP masih berupa placeholder.** Fungsi TX menulis pesan `Data sudah ditransfer ke ESP utama` di Serial Monitor dengan label `[TX-SIMULASI]`. Fungsi RX menerima perintah yang diketik sendiri di Serial Monitor sebagai simulasi perintah ESP utama. Program berjalan tanpa memasang atau menyalakan ESP utama.

| Bagian | Implementasi sekarang |
| --- | --- |
| Pembacaan RFID | UID tag kompatibel RC522 melalui SPI |
| Pembacaan load cell | Sampel HX711 channel A, gain 128 |
| Kalibrasi dan nol berat | Perintah `CAL` dan `TARE` |
| Filter berat | Median-3 pembuang glitch, rata-rata 10 sampel, pemeriksaan kestabilan, kompensasi drift lambat, dan auto-zero |
| Pemasangan UID dengan perubahan berat | Satu scan, lalu satu perubahan beban |
| TX ke ESP utama | Cetak payload JSON dan pesan transfer simulasi |
| RX dari ESP utama | Ketik `RX ...` melalui Serial Monitor |
| Tampilan isi troli | Dashboard web 3D `web/` lewat Web Serial, demo, atau bridge WebSocket (bagian 13); dashboard Node-RED lewat bridge `--nodered` (bagian 13.1) |
| Nama produk, harga | Sementara di `web/catalog.json` + registrasi lokal di browser |
| Database, backend, ESP utama | Tahap selanjutnya |

Kode tidak menggunakan Wi-Fi, ESP-NOW, MQTT, HTTP, atau UART antarkedua ESP. Nilai `simulated: true` dan `delivered: false` pada payload menunjukkan status sebenarnya. Tidak ada ACK asli dari server.

## 2. Asumsi perangkat

- Board: **ESP32 klasik DOIT DEVKIT V1 / ESP-WROOM-32**. Nomor pin di bawah perlu disesuaikan jika memakai ESP32-S3 atau ESP32-C3.
- RFID: modul RC522 dan tag 13,56 MHz yang kompatibel dengan pembacaan ISO/IEC 14443 Type A.
- Sensor berat: **satu load cell batang dengan empat kabel, full bridge**, melalui HX711. Load cell tiga kabel/half bridge memerlukan rangkaian bridge yang berbeda.
- Unit perhitungan, `CAL`, dan payload JSON: **gram**; tampilan berat untuk pengguna: **kilogram**. Kapasitas load cell mengikuti model yang benar-benar dipasang.

RC522 membaca **UID**, bukan EPC tag UHF. UID diperlakukan sebagai identitas tag; nama dan harga barang nanti dapat dipetakan di ESP utama. Setiap barang fisik sebaiknya mempunyai identitas tag sendiri bila ingin dilacak per item.

## 3. Wiring

Matikan daya ketika memasang kabel. Semua perangkat memakai GND bersama dan logika yang sesuai dengan ESP32 3,3 V.

### 3.1 RC522 ke ESP32

| Pin RC522 | Pin ESP32 | Fungsi |
| --- | --- | --- |
| 3.3V | 3V3 | Catu daya RC522 |
| GND | GND | Ground |
| SDA / SS | GPIO23 | Chip select SPI |
| SCK | GPIO22 | Clock SPI |
| MOSI | GPIO21 | Data ESP32 ke RC522 |
| MISO | GPIO19 | Data RC522 ke ESP32 |
| RST | GPIO18 | Reset reader |
| IRQ | Tidak disambungkan | Tidak digunakan pada polling ini |

Label **SDA pada RC522 digunakan sebagai SS/chip select ketika memakai SPI**. Wiring ini bukan koneksi I2C. Gunakan catu 3,3 V untuk RC522; pertahankan kabel SPI pendek.

### 3.2 HX711 ke ESP32

| Pin HX711 | Pin ESP32 | Fungsi |
| --- | --- | --- |
| VCC | 3V3 | Catu untuk modul yang mendukung operasi 3,3 V |
| GND | GND | Ground |
| DT / DOUT | GPIO32 | Data HX711 |
| SCK / CLK | GPIO33 | Clock HX711 |

Tabel ini mengasumsikan modul HX711 dengan satu pin VCC yang mendukung 3,3 V. Jika breakout mempunyai **VCC dan VDD terpisah**, ikuti skematik modul: VDD adalah catu logika, sedangkan VCC dapat menjadi catu analog/load cell. Pastikan level DOUT yang masuk ESP32 sesuai 3,3 V; jangan menerapkan wiring catu 5 V tanpa memeriksa rangkaiannya.

### 3.3 Load cell ke HX711

| Fungsi kabel load cell | Terminal HX711 | Warna yang sering digunakan |
| --- | --- | --- |
| Excitation positif | E+ | Merah |
| Excitation negatif | E- | Hitam |
| Signal positif | A+ | Hijau |
| Signal negatif | A- | Putih |

**Warna bukan jaminan fungsi.** Cocokkan label atau datasheet load cell milikmu. Pada modul ini channel A digunakan; B+ dan B- dibiarkan tidak tersambung.

Pasang load cell batang sesuai arah pembebanan dan datasheet: satu ujung ke dasar yang kaku, ujung lainnya menopang platform beban. Beri celah dengan spacer agar platform dan bagian load cell yang melentur tidak menyentuh dasar. Beban harus diteruskan lewat load cell, bukan lewat penyangga lain yang menyentuh platform. Ukuran platform dan batas beban mengikuti spesifikasi load cell; kode tidak dapat memperbaiki mekanik yang menjepit sensor.

### 3.4 Indikator LED dan buzzer

Sejak 11 Desember 2026 hanya ada satu LED dan satu buzzer. Pin lama GPIO25/GPIO26 tidak dipakai lagi.

| Komponen | Pin ESP32 | Rangkaian |
| --- | --- | --- |
| LED | GPIO27 | `GPIO27 -> resistor 330 ohm -> anoda (+) LED`, katoda (-) ke GND |
| Buzzer | GPIO13 | Melalui driver transistor, misalnya NPN dengan resistor basis 1 kohm |

Jenis buzzer (aktif atau pasif), tegangan, dan arusnya belum dikonfirmasi. Jangan mencatu buzzer langsung dari GPIO. Firmware mengirim PWM 2 kHz dengan duty 50%. Sinyal ini membunyikan buzzer pasif, dan buzzer aktif tetap berbunyi dengan sinyal yang sama. Karena itu setiap event dibedakan lewat pola nyala/mati, bukan lewat nada.

**Pola event.** Selama pola berjalan, LED menyala bersamaan dengan buzzer.

| Kategori | Event | Pola (ms) | Prioritas |
| --- | --- | --- | --- |
| Sistem siap | `[SISTEM] Berat acuan siap` (setelah TARE/CAL) | 1 tik 50 | 0 |
| Barang masuk | `ITEM_ADDED` | 1 bip 300 | 1 |
| Barang keluar | `ITEM_REMOVED` | 2 bip: 100 nyala, 100 mati, 100 nyala | 1 |
| Peringatan | `RFID_INVALID`, `RFID_BUSY`, `RFID_SCAN_UNVERIFIED`, `TAG_TIMEOUT` | 3 bip cepat 60/60 | 2 |
| Alarm | `WEIGHT_CHANGED_UNPAIRED` | 3 bip panjang 400/200 | 3 |
| Sensor error | `HX711_TIMEOUT`, `HX711_SATURATION`, `RFID_OFFLINE` | 1 bip 1000 | 4 |

Pola baru hanya menggantikan pola yang sedang berjalan jika prioritasnya sama atau lebih tinggi. Event lain (`RFID_SCAN`, `TARE_OK`, `CALIBRATION_OK`, `TELEMETRY`, `STATUS`, `PONG`) tidak berbunyi. Pemetaan event ada di tabel `EVENT_INDICATORS` dan dipicu dari `sendToServerPlaceholder()`. Pertahankan pemanggilan `playEventIndicator()` saat transport asli menggantikan isi fungsi tersebut.

**Status LED tanpa pola.** Buzzer diam.

| Kondisi | LED |
| --- | --- |
| Sensor error: HX711 tidak mengirim sampel, HX711 saturasi, atau RC522 offline | Kedip cepat, 125 ms (`BLINK_FAULT_MS`) |
| Belum siap: belum kalibrasi, belum TARE, atau berat acuan belum siap | Kedip pelan, 500 ms (`BLINK_NOT_READY_MS`) |
| Siap | Mati |

Pola dijalankan dengan `millis()` tanpa `delay()`, sehingga sensor dan perintah serial tetap dilayani. Bila loop sempat tertahan, langkah pola yang terlewat dilompati. PWM buzzer memakai LEDC channel 0, resolusi 8 bit. Timer disiapkan sebelum pin dihubungkan (API core ESP32 2.x); ini memperbaiki error `LEDC is not initialized` pada core 2.0.17. Jika setup timer gagal, buzzer tetap mati dan LED tetap berfungsi. Indikator di GPIO27/GPIO13 belum diuji di hardware.

### 3.5 Tombol TARE fisik

| Komponen | Pin ESP32 | Rangkaian |
| --- | --- | --- |
| Tombol tekan 4 kaki | GPIO25 | `GPIO25 -> tombol -> GND`, memakai pull-up internal (`INPUT_PULLUP`); resistor luar tidak diperlukan |

Pada tombol 4 kaki, dua pasang kaki tersambung di dalam. Sambungkan dua kaki yang letaknya diagonal agar pasti melewati saklar, atau periksa pasangan kaki dengan mode continuity multimeter. Pasang tombol pada rangka atau pegangan troli, **bukan pada platform timbangan**, agar tekanan jari tidak ikut terbaca sebagai berat.

Tahan tombol 2 detik (`TARE_HOLD_MS`) saat platform kosong. TARE dijalankan sekali begitu batas tercapai, selagi tombol masih ditekan; menahan lebih lama tidak mengulang TARE. Pembacaan tombol di-debounce 30 ms (`BUTTON_DEBOUNCE_MS`). Syarat TARE sama dengan perintah Serial: tidak ada scan yang menunggu, HX711 online, jendela 10 sampel penuh, dan berat diam. Jika berhasil, payload `TARE_OK` dikirim dan bunyi "tik" sistem siap terdengar sekitar 1–2 detik kemudian. Jika ditolak, log `[TARE DITOLAK]` dicetak dan pola peringatan (3 bip cepat) dibunyikan. Perintah `TARE` dan `RX TARE` tetap tersedia.

## 4. Cara menentukan barang masuk atau keluar

Untuk prototipe RC522, gunakan urutan berikut:

1. Tunggu pembacaan berat valid dan `stabil=ya`.
2. Dekatkan **satu tag** ke reader, sampai muncul `RFID_SCAN`.
3. Dalam 10 detik, masukkan atau keluarkan **satu barang yang tag-nya baru discan**.
4. Lepas tangan dari platform dan tunggu berat stabil.
5. Berat naik minimal 20 g menghasilkan `ITEM_ADDED`; berat turun minimal 20 g menghasilkan `ITEM_REMOVED`.

Untuk mengeluarkan barang, **scan tag barang itu ketika barang masih ditopang platform**, lalu angkat barang setelah UID diterima. Bila mengangkat barang ke reader sudah mengurangi beban sebelum scan, perubahan tersebut tidak akan dipasangkan dengan UID. Tempatkan reader agar tag bisa didekatkan tanpa mengangkat barang, atau gerakkan reader ke tag.

```mermaid
flowchart TD
    A["UID tag dibaca"] --> B{"Berat valid dan stabil?"}
    B -->|Tidak| C["RFID_SCAN_UNVERIFIED"]
    B -->|Ya| D["Simpan UID dan berat acuan"]
    D --> E{"Delta stabil mencapai ambang?"}
    E -->|"Belum, sampai 10 detik"| F["TAG_TIMEOUT"]
    E -->|Ya| G{"Arah delta berat"}
    G -->|"Naik minimal 20 g"| H["ITEM_ADDED"]
    G -->|"Turun minimal 20 g"| I["ITEM_REMOVED"]
```

Perubahan beban tanpa scan menghasilkan `WEIGHT_CHANGED_UNPAIRED` dengan `uid: null`. Berat saja tidak menentukan identitas barang. Tag yang tidak terbaca lagi juga tidak otomatis dianggap keluar.

Sebelum dipasangkan, UID divalidasi. UID dengan panjang selain 4/7/10 byte, berisi 00 atau FF semua, atau berupa UID acak (4 byte berawalan `08`, misalnya dari HP) menghasilkan `RFID_INVALID`. UID tersebut tidak menjadi scan aktif, termasuk saat ada scan lain yang sedang menunggu.

Kode menahan satu UID yang sedang menunggu perubahan berat. Scan tag lain saat itu menghasilkan `RFID_BUSY` dan tidak mengganti UID pertama. `PICC_HaltA()` serta jeda UID 1,2 detik membantu mengurangi pembacaan ulang; angkat tag dari area reader sebelum scan berikutnya.

**Makna verifikasi pada tahap ini:** `ITEM_ADDED`/`ITEM_REMOVED` menunjukkan pasangan scan dan perubahan berat dalam urutan uji di atas. Kode belum mencocokkan berat nominal tiap produk, memastikan tag dan barang yang dibebankan adalah objek yang sama, atau mengelola isi keranjang. Ikuti transaksi satu barang per scan; dua barang sekaligus dapat membuat identitas dan delta berat ambigu.

## 5. Menyiapkan proyek

### Opsi A: VS Code + PlatformIO

1. Pasang extension PlatformIO IDE di VS Code.
2. Buat proyek dengan board **DOIT ESP32 DEVKIT V1** dan framework **Arduino**.
3. Isi `platformio.ini` dengan konfigurasi berikut.
4. Salin kode pada bagian 6 ke `src/main.cpp`.
5. Jalankan Build, Upload, lalu Serial Monitor pada **115200 baud**.

```ini
[env:esp32doit-devkit-v1]
platform = espressif32
board = esp32doit-devkit-v1
framework = arduino
monitor_speed = 115200
monitor_filters = send_on_enter
lib_deps =
    miguelbalboa/MFRC522@1.4.12
    bogde/HX711@0.7.5
```

Perintah dari terminal PlatformIO:

```bash
pio run
pio run --target upload
pio device monitor
```

### Opsi B: Arduino IDE

1. Pasang board package **esp32 by Espressif Systems**, lalu pilih board ESP32 yang sesuai.
2. Melalui Library Manager, pasang **MFRC522** dari proyek miguelbalboa dan **HX711** oleh Bogdan Necula/bogde.
3. `SPI`, `Arduino`, dan `Preferences` tersedia bersama core ESP32.
4. Salin seluruh kode berikut ke satu sketch `.ino`, pilih port, lalu upload.
5. Buka Serial Monitor pada **115200 baud** dengan line ending **Newline** atau **Both NL & CR**.

Gunakan library HX711 **bogde** agar API sesuai kode. Ketik perintah dengan huruf besar dan tekan Enter.

## 6. Kode lengkap ESP32 sensor

Kode memakai satu loop dengan layanan sensor, perintah serial, dan output periodik. HX711 dibaca satu sampel ketika `is_ready()`; jendela rata-rata dibentuk di program, sehingga tidak menunggu sepuluh konversi sekaligus. Ini bukan jaminan hard real-time: pembacaan SPI, pengambilan satu sampel, dan pencetakan serial tetap memerlukan waktu.

```cpp
#include <Arduino.h>
#include <SPI.h>
#include <MFRC522.h>
#include <HX711.h>
#include <Preferences.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>

// ESP32 klasik: DOIT DEVKIT V1 / ESP-WROOM-32.
constexpr uint8_t RFID_SS = 23;
constexpr uint8_t RFID_RST = 18;
constexpr uint8_t RFID_SCK = 22;
constexpr uint8_t RFID_MISO = 19;
constexpr uint8_t RFID_MOSI = 21;
constexpr uint8_t HX_DOUT = 32;
constexpr uint8_t HX_SCK = 33;
constexpr uint8_t LED_PIN = 27;
constexpr uint8_t BUZZER_PIN = 13;
constexpr uint8_t BUZZER_CHANNEL = 0;
// PWM 2 kHz membunyikan buzzer pasif; buzzer aktif tetap berbunyi dengan sinyal ini.
constexpr unsigned int BUZZER_HZ = 2000;
constexpr uint32_t BLINK_FAULT_MS = 125;      // Status sensor error: kedip 4x/detik.
constexpr uint32_t BLINK_NOT_READY_MS = 500;  // Status belum siap: kedip 1x/detik.
constexpr uint8_t TARE_BUTTON_PIN = 25;       // Tombol ke GND, pull-up internal.
constexpr uint32_t BUTTON_DEBOUNCE_MS = 30;
constexpr uint32_t TARE_HOLD_MS = 2000;       // Tekan lama agar tidak ter-TARE tanpa sengaja.
constexpr char DEVICE_ID[] = "TROLLEY_SENSOR_01";

constexpr uint8_t WINDOW_SIZE = 10;
constexpr float STABLE_BAND_G = 5.0f;
constexpr float CHANGE_THRESHOLD_G = 20.0f;
constexpr uint32_t STABLE_HOLD_MS = 700;
constexpr uint32_t TAG_TIMEOUT_MS = 10000;
constexpr uint32_t HX_TIMEOUT_MS = 1500;
constexpr uint32_t RFID_POLL_MS = 50;
constexpr uint32_t RFID_COOLDOWN_MS = 1200;
constexpr uint32_t RFID_HEALTH_MS = 2000;     // Interval cek koneksi RC522.
constexpr uint32_t LOG_INTERVAL_MS = 1000;
constexpr uint32_t TX_INTERVAL_MS = 5000;
constexpr uint8_t SATURATION_CONFIRM = 3;     // Sampel jenuh berturut-turut sebelum dianggap nyata.
constexpr float DRIFT_TRACK_G_PER_S = 1.0f;   // Laju maksimum koreksi drift; barang masuk jauh lebih cepat.
constexpr float AUTO_ZERO_BAND_G = 10.0f;     // Auto-zero hanya saat platform praktis kosong.
constexpr uint32_t DRIFT_TRACK_MAX_DT_MS = 100;

MFRC522 rfid(RFID_SS, RFID_RST);
HX711 scale;
Preferences preferences;

long rawWindow[WINDOW_SIZE] = {};
uint8_t sampleCount = 0;
uint8_t writeIndex = 0;
double rawMean = 0.0;
double rawRange = 0.0;
double rawOffset = 0.0;
float scaleFactor = 0.0f;  // Counts per gram; 0 berarti belum kalibrasi.
float weightG = 0.0f;
float baselineG = 0.0f;
bool calibrated = false;
bool tared = false;
bool hxOnline = false;
bool hxFaultReported = false;
bool hxSaturated = false;
uint8_t hxRecoveryCount = 0;
uint8_t hxSaturationStreak = 0;
long rawHistory[3] = {};  // Median-3 membuang glitch satu sampel.
uint8_t rawHistoryCount = 0;
uint8_t rawHistoryIndex = 0;
bool rfidOnline = false;
bool preferencesReady = false;
bool stable = false;
bool stabilityTimerRunning = false;
bool baselineValid = false;

uint32_t lastHxMs = 0;
uint32_t stableSinceMs = 0;
uint32_t lastRfidPollMs = 0;
uint32_t lastRfidHealthMs = 0;
uint32_t lastUidMs = 0;
uint32_t lastLogMs = 0;
uint32_t lastTxMs = 0;
uint32_t lastDriftTrackMs = 0;
uint32_t sequenceNumber = 0;
char lastUid[21] = {};

struct PendingScan {
  bool active = false;
  char uid[21] = {};
  float referenceG = 0.0f;
  uint32_t scannedAtMs = 0;
};
PendingScan pending;
bool buzzerReady = false;

bool buttonPressed = false;        // Status tombol setelah debounce.
bool buttonRawLast = false;
uint32_t buttonChangedMs = 0;      // Waktu pembacaan mentah terakhir berubah.
uint32_t buttonPressedSinceMs = 0;
bool tareFiredThisPress = false;   // Satu penekanan hanya memicu satu TARE.

// Pola indikator: durasi nyala/mati bergantian dalam ms, dimulai dari nyala.
// Pola baru hanya menggantikan pola yang sedang berjalan jika prioritasnya sama atau lebih tinggi.
struct IndicatorPattern {
  uint8_t priority;
  uint8_t stepCount;
  uint16_t steps[5];
};
constexpr IndicatorPattern PATTERN_READY = {0, 1, {50}};
constexpr IndicatorPattern PATTERN_ADDED = {1, 1, {300}};
constexpr IndicatorPattern PATTERN_REMOVED = {1, 3, {100, 100, 100}};
constexpr IndicatorPattern PATTERN_WARNING = {2, 5, {60, 60, 60, 60, 60}};
constexpr IndicatorPattern PATTERN_ALARM = {3, 5, {400, 200, 400, 200, 400}};
constexpr IndicatorPattern PATTERN_FAULT = {4, 1, {1000}};

struct EventIndicator {
  const char *event;
  const IndicatorPattern *pattern;
};
// Event yang tidak tercantum (RFID_SCAN, TARE_OK, TELEMETRY, ...) tidak berbunyi.
const EventIndicator EVENT_INDICATORS[] = {
  {"ITEM_ADDED", &PATTERN_ADDED},
  {"ITEM_REMOVED", &PATTERN_REMOVED},
  {"RFID_INVALID", &PATTERN_WARNING},
  {"RFID_BUSY", &PATTERN_WARNING},
  {"RFID_SCAN_UNVERIFIED", &PATTERN_WARNING},
  {"TAG_TIMEOUT", &PATTERN_WARNING},
  {"WEIGHT_CHANGED_UNPAIRED", &PATTERN_ALARM},
  {"HX711_TIMEOUT", &PATTERN_FAULT},
  {"HX711_SATURATION", &PATTERN_FAULT},
  {"RFID_OFFLINE", &PATTERN_FAULT},
};

const IndicatorPattern *activePattern = nullptr;
uint8_t patternStep = 0;
uint32_t patternStepStartedMs = 0;
bool ledOn = false;
bool buzzerOn = false;

// Deklarasi eksplisit agar default argument juga aman saat disalin ke .ino.
void sendToServerPlaceholder(const char *event, const char *uid = nullptr,
                             bool hasDelta = false, float deltaG = 0.0f);

bool weightAvailable() {
  return calibrated && tared && hxOnline &&
         sampleCount == WINDOW_SIZE && isfinite(weightG);
}

void resetWindow() {
  sampleCount = 0;
  writeIndex = 0;
  rawMean = 0.0;
  rawRange = 0.0;
  weightG = 0.0f;
  stable = false;
  stabilityTimerRunning = false;
  baselineValid = false;
}

// Menulis pin hanya saat keadaan berubah.
void setIndicator(bool led, bool buzzer) {
  if (led != ledOn) {
    digitalWrite(LED_PIN, led ? HIGH : LOW);
    ledOn = led;
  }
  if (buzzer != buzzerOn) {
    if (buzzerReady) ledcWrite(BUZZER_CHANNEL, buzzer ? 128 : 0);  // Duty 50% pada 8 bit.
    buzzerOn = buzzer;
  }
}

void playPattern(const IndicatorPattern &pattern) {
  if (activePattern != nullptr && pattern.priority < activePattern->priority) return;
  activePattern = &pattern;
  patternStep = 0;
  patternStepStartedMs = millis();
  setIndicator(true, true);
}

void playEventIndicator(const char *event) {
  for (const EventIndicator &entry : EVENT_INDICATORS) {
    if (strcmp(event, entry.event) == 0) {
      playPattern(*entry.pattern);
      return;
    }
  }
}

// Pola event diputar lebih dulu. Tanpa pola, LED menampilkan status (buzzer diam):
// kedip cepat = sensor error, kedip pelan = belum siap, mati = siap.
void serviceIndicators() {
  const uint32_t now = millis();
  // Lewati beberapa langkah sekaligus bila loop sempat tertahan.
  while (activePattern != nullptr &&
         static_cast<uint32_t>(now - patternStepStartedMs) >= activePattern->steps[patternStep]) {
    patternStepStartedMs += activePattern->steps[patternStep];
    if (++patternStep >= activePattern->stepCount) activePattern = nullptr;
  }
  if (activePattern != nullptr) {
    const bool on = patternStep % 2 == 0;
    setIndicator(on, on);
    return;
  }
  uint32_t blinkMs = 0;
  if (!hxOnline || hxSaturated || !rfidOnline) blinkMs = BLINK_FAULT_MS;
  else if (!weightAvailable() || !baselineValid) blinkMs = BLINK_NOT_READY_MS;
  setIndicator(blinkMs != 0 && (now / blinkMs) % 2 == 0, false);
}

long median3(long a, long b, long c) {
  if (a > b) {
    const long t = a;
    a = b;
    b = t;
  }
  if (b > c) b = c;
  return a > b ? a : b;
}

// Boundary TX. Fungsi ini HANYA mencetak: tidak mengirim ke ESP lain.
void sendToServerPlaceholder(const char *event, const char *uid,
                             bool hasDelta, float deltaG) {
  // Indikator lokal. Pertahankan baris ini saat transport asli menggantikan isi fungsi.
  playEventIndicator(event);
  Serial.println("[TX-SIMULASI] Data sudah ditransfer ke ESP utama "
                 "(SIMULASI; hanya Serial Monitor).");
  Serial.printf("{\"device_id\":\"%s\",\"seq\":%lu,\"uptime_ms\":%lu,"
                "\"event\":\"%s\",\"uid\":",
                DEVICE_ID, static_cast<unsigned long>(++sequenceNumber),
                static_cast<unsigned long>(millis()), event);
  if (uid != nullptr && uid[0] != '\0') {
    Serial.printf("\"%s\"", uid);  // UID berasal dari format hex internal.
  } else {
    Serial.print("null");
  }
  Serial.print(",\"weight_g\":");
  if (weightAvailable()) Serial.print(weightG, 1);
  else Serial.print("null");
  Serial.print(",\"delta_g\":");
  if (hasDelta && weightAvailable()) Serial.print(deltaG, 1);
  else Serial.print("null");
  Serial.printf(",\"stable\":%s,\"calibrated\":%s,\"tared\":%s,"
                "\"hx711_online\":%s,\"simulated\":true,"
                "\"delivered\":false,\"transport\":\"serial_placeholder\"}\n",
                stable ? "true" : "false", calibrated ? "true" : "false",
                tared ? "true" : "false", hxOnline ? "true" : "false");
}

void serviceHx711() {
  const uint32_t now = millis();
  if (!scale.is_ready()) {
    if (static_cast<uint32_t>(now - lastHxMs) > HX_TIMEOUT_MS &&
        !hxFaultReported) {
      hxFaultReported = true;
      hxOnline = false;
      tared = false;  // Data sesudah putus sensor perlu nol ulang.
      resetWindow();
      rawHistoryCount = 0;
      sendToServerPlaceholder("HX711_TIMEOUT", pending.active ? pending.uid : nullptr);
      pending.active = false;
      Serial.println("[HX711] Tidak ada sampel baru. Cek kabel; "
                     "setelah pulih, kosongkan platform dan TARE ulang.");
    }
    return;
  }

  // Satu sampel per kesempatan. Tidak menunggu read_average(10).
  const long raw = scale.read();
  lastHxMs = now;
  if (!hxOnline) Serial.println("[HX711] Sampel diterima.");
  hxOnline = true;
  hxFaultReported = false;
  if (raw <= -8388608L || raw >= 8388607L) {
    // Satu-dua sampel jenuh biasanya glitch baca; buang tanpa membatalkan TARE.
    if (hxSaturationStreak < SATURATION_CONFIRM) ++hxSaturationStreak;
    if (hxSaturationStreak < SATURATION_CONFIRM) return;
    tared = false;
    resetWindow();
    rawHistoryCount = 0;
    hxRecoveryCount = 0;
    if (!hxSaturated) {
      sendToServerPlaceholder("HX711_SATURATION", pending.active ? pending.uid : nullptr);
      Serial.printf("[HX711] SATURASI (raw=%ld). Cek wiring A+/A-/E+/E-/GND dan beban; "
                    "setelah pulih, TARE ulang.\n", raw);
    }
    hxSaturated = true;
    pending.active = false;
    return;
  }
  if (hxSaturated) {
    // Sinyal yang loncat-loncat jangan dianggap pulih dari satu sampel saja.
    if (++hxRecoveryCount < WINDOW_SIZE) return;
    hxSaturated = false;
    Serial.println("[HX711] Pulih dari saturasi. Kosongkan platform lalu TARE.");
  }
  hxSaturationStreak = 0;

  rawHistory[rawHistoryIndex] = raw;
  rawHistoryIndex = (rawHistoryIndex + 1) % 3;
  if (rawHistoryCount < 3) ++rawHistoryCount;
  if (rawHistoryCount < 3) return;
  rawWindow[writeIndex] = median3(rawHistory[0], rawHistory[1], rawHistory[2]);
  writeIndex = (writeIndex + 1) % WINDOW_SIZE;
  if (sampleCount < WINDOW_SIZE) ++sampleCount;

  double sum = 0.0;
  long minimum = rawWindow[0];
  long maximum = rawWindow[0];
  for (uint8_t i = 0; i < sampleCount; ++i) {
    sum += rawWindow[i];
    if (rawWindow[i] < minimum) minimum = rawWindow[i];
    if (rawWindow[i] > maximum) maximum = rawWindow[i];
  }
  rawMean = sum / sampleCount;
  rawRange = static_cast<double>(maximum) - static_cast<double>(minimum);
  if (calibrated && tared) {
    weightG = static_cast<float>((rawMean - rawOffset) / scaleFactor);
  }

  const bool quietWindow = weightAvailable() &&
                          rawRange / fabs(scaleFactor) <= STABLE_BAND_G;
  if (!quietWindow) {
    stable = false;
    stabilityTimerRunning = false;
  } else {
    if (!stabilityTimerRunning) {
      stabilityTimerRunning = true;
      stableSinceMs = now;
    }
    stable = static_cast<uint32_t>(now - stableSinceMs) >= STABLE_HOLD_MS;
  }
}

// Dipanggil hanya saat stabil, tanpa scan pending, dan selisih di bawah ambang.
// Laju koreksi dibatasi sehingga hanya drift lambat yang terserap.
void trackDrift() {
  const uint32_t now = millis();
  uint32_t elapsedMs = static_cast<uint32_t>(now - lastDriftTrackMs);
  lastDriftTrackMs = now;
  if (elapsedMs > DRIFT_TRACK_MAX_DT_MS) elapsedMs = DRIFT_TRACK_MAX_DT_MS;
  const float maxStep = DRIFT_TRACK_G_PER_S * elapsedMs / 1000.0f;

  baselineG += fminf(fmaxf(weightG - baselineG, -maxStep), maxStep);

  // Auto-zero: geser offset TARE; baseline ikut agar delta tidak berubah.
  if (fabs(weightG) <= AUTO_ZERO_BAND_G && fabs(baselineG) <= AUTO_ZERO_BAND_G) {
    const float zeroStep = fminf(fmaxf(weightG, -maxStep), maxStep);
    rawOffset += static_cast<double>(zeroStep) * scaleFactor;
    weightG -= zeroStep;
    baselineG -= zeroStep;
  }
}

void serviceWeightEvents() {
  if (pending.active &&
      static_cast<uint32_t>(millis() - pending.scannedAtMs) >= TAG_TIMEOUT_MS) {
    sendToServerPlaceholder("TAG_TIMEOUT", pending.uid);
    pending.active = false;
    Serial.println("[RFID] Waktu habis; tidak ada perubahan berat stabil yang cocok.");
  }
  if (!weightAvailable() || !stable) return;
  if (!baselineValid) {
    baselineG = weightG;
    baselineValid = true;
    playPattern(PATTERN_READY);
    Serial.println("[SISTEM] Berat acuan siap. Scan satu tag, lalu ubah beban.");
    return;
  }

  const float reference = pending.active ? pending.referenceG : baselineG;
  const float delta = weightG - reference;
  if (fabs(delta) < CHANGE_THRESHOLD_G) {
    if (!pending.active) trackDrift();
    return;
  }

  if (pending.active) {
    if (delta > 0) {
      Serial.printf("\n*** [ITEM_ADDED] UID=%s | bertambah=%.3f kg | total=%.3f kg ***\n",
                    pending.uid, delta / 1000.0, weightG / 1000.0);
    }
    sendToServerPlaceholder(delta > 0 ? "ITEM_ADDED" : "ITEM_REMOVED",
                            pending.uid, true, delta);
    pending.active = false;
  } else {
    sendToServerPlaceholder("WEIGHT_CHANGED_UNPAIRED", nullptr, true, delta);
  }
  baselineG = weightG;  // Perubahan ini hanya dilaporkan sekali.
}

const char *rc522ChipName(byte version) {
  switch (version) {
    case 0x91: return "MFRC522 v1.0";
    case 0x92: return "MFRC522 v2.0";
    case 0x88: return "FM17522 (klon)";
    case 0xB2:
    case 0x12: return "klon RC522";
    default: return "tidak dikenal";
  }
}

bool rfidAntennaOn() {
  return (rfid.PCD_ReadRegister(MFRC522::TxControlReg) & 0x03) == 0x03;
}

// VersionReg hanya menguji arah baca SPI. Pola ditulis ke ModWidthReg (tidak
// diatur PCD_Init) lalu dibaca balik agar MOSI ikut teruji; nilai asli dikembalikan.
bool checkRfidReader(bool verbose) {
  const byte version = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  const bool responds = version != 0x00 && version != 0xFF;
  bool spiOk = responds;
  if (responds) {
    const byte original = rfid.PCD_ReadRegister(MFRC522::ModWidthReg);
    const byte patterns[] = {0x55, 0xAA};
    for (const byte pattern : patterns) {
      rfid.PCD_WriteRegister(MFRC522::ModWidthReg, pattern);
      if (rfid.PCD_ReadRegister(MFRC522::ModWidthReg) != pattern) spiOk = false;
    }
    rfid.PCD_WriteRegister(MFRC522::ModWidthReg, original);
  }
  if (!verbose) return spiOk;

  if (!responds) {
    Serial.printf("[RFID] RC522 tidak merespons (VersionReg=0x%02X). Cek 3V3, GND, "
                  "SDA->23, SCK->22, MOSI->21, MISO->19, RST->18.\n", version);
  } else if (!spiOk) {
    Serial.printf("[RFID] VersionReg=0x%02X, tetapi tes tulis-baca SPI gagal. "
                  "Cek MOSI->21, MISO->19, SDA->23; pendekkan kabel SPI.\n", version);
  } else {
    // Bit 6..4 RFCfgReg: kode gain 0..7 dalam dB (datasheet MFRC522).
    static const uint8_t gainDb[] = {18, 23, 18, 23, 33, 38, 43, 48};
    Serial.printf("[RFID] Chip %s (VersionReg=0x%02X); tes tulis-baca SPI OK; "
                  "antena %s; gain %u dB.\n", rc522ChipName(version), version,
                  rfidAntennaOn() ? "ON" : "OFF",
                  static_cast<unsigned int>(gainDb[(rfid.PCD_GetAntennaGain() >> 4) & 0x07]));
  }
  return spiOk;
}

void reinitRfid() {
  rfid.PCD_Init();
  const bool ok = checkRfidReader(true);
  if (rfidOnline && !ok) sendToServerPlaceholder("RFID_OFFLINE");
  rfidOnline = ok;
  lastRfidHealthMs = millis();
}

// Cek berkala: reader putus dilaporkan sekali; reader yang merespons lagi
// atau antenanya mati (register kembali default setelah putus daya) diinisialisasi ulang.
void serviceRfidHealth() {
  const uint32_t now = millis();
  if (static_cast<uint32_t>(now - lastRfidHealthMs) < RFID_HEALTH_MS) return;
  lastRfidHealthMs = now;
  if (!checkRfidReader(false)) {
    if (rfidOnline) {
      rfidOnline = false;
      sendToServerPlaceholder("RFID_OFFLINE");
      Serial.println("[RFID] RC522 tidak merespons. Cek kabel; reader diinisialisasi "
                     "ulang otomatis saat tersambung lagi.");
    }
    return;
  }
  if (rfidOnline && rfidAntennaOn()) return;
  Serial.println(rfidOnline ? "[RFID] Antena mati, reader kemungkinan ter-reset. Inisialisasi ulang."
                            : "[RFID] RC522 merespons lagi. Inisialisasi ulang.");
  reinitRfid();
}

// UID dipakai sebagai identitas barang. nullptr berarti UID valid.
const char *uidProblem(const byte *bytes, uint8_t size) {
  if (size != 4 && size != 7 && size != 10) return "panjang UID harus 4, 7, atau 10 byte";
  bool allZero = true;
  bool allFf = true;
  for (uint8_t i = 0; i < size; ++i) {
    allZero = allZero && bytes[i] == 0x00;
    allFf = allFf && bytes[i] == 0xFF;
  }
  if (allZero || allFf) return "UID berisi 00 atau FF semua, kemungkinan salah baca SPI";
  // ISO/IEC 14443-3: UID 4 byte berawalan 08 adalah random ID (HP, kartu tertentu).
  if (size == 4 && bytes[0] == 0x08) {
    return "UID acak (berawalan 08) berubah setiap scan, tidak bisa menjadi identitas barang";
  }
  return nullptr;
}

void serviceRfid() {
  const uint32_t now = millis();
  if (!rfidOnline ||
      static_cast<uint32_t>(now - lastRfidPollMs) < RFID_POLL_MS) return;
  lastRfidPollMs = now;
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;

  char uid[21] = {};
  const uint8_t uidSize = rfid.uid.size;
  if (uidSize > 0 && uidSize <= 10) {
    for (uint8_t i = 0; i < uidSize; ++i) {
      snprintf(uid + 2 * i, sizeof(uid) - 2 * i, "%02X",
               static_cast<unsigned int>(rfid.uid.uidByte[i]));
    }
  }
  const char *problem = uidProblem(rfid.uid.uidByte, uidSize);
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
  if (uid[0] == '\0') return;
  if (strcmp(uid, lastUid) == 0 &&
      static_cast<uint32_t>(now - lastUidMs) < RFID_COOLDOWN_MS) return;
  strcpy(lastUid, uid);
  lastUidMs = now;
  Serial.printf("\n*** [RFID TERBACA] UID=%s ***\n", uid);

  // Validasi sebelum RFID_BUSY/RFID_SCAN: UID tidak valid tidak pernah dipasangkan dengan berat.
  if (problem != nullptr) {
    sendToServerPlaceholder("RFID_INVALID", uid);
    Serial.printf("[RFID] UID ditolak: %s.\n", problem);
    return;
  }

  if (pending.active) {
    sendToServerPlaceholder("RFID_BUSY", uid);
    Serial.println("[RFID] Selesaikan scan sebelumnya; tag baru tidak menggantinya.");
    return;
  }
  if (!weightAvailable() || !stable || !baselineValid) {
    sendToServerPlaceholder("RFID_SCAN_UNVERIFIED", uid);
    Serial.println("[RFID] UID terbaca. Tunggu kalibrasi, TARE, dan berat stabil; "
                   "angkat tag lalu scan ulang.");
    return;
  }
  strcpy(pending.uid, uid);
  pending.referenceG = weightG;
  pending.scannedAtMs = now;
  pending.active = true;
  sendToServerPlaceholder("RFID_SCAN", uid);
  Serial.println("[RFID] Masukkan/keluarkan barang dalam 10 detik; satu barang saja.");
}

void printHelp() {
  Serial.println("HELP | STATUS | TARE | CAL <berat_gram> | RFID");
  Serial.println("RX PING | RX GET_STATUS | RX TARE");
  Serial.println("Akhiri perintah dengan Newline. TARE hanya saat platform kosong.");
  Serial.println("Tombol GPIO25: tahan 2 detik = TARE (platform kosong).");
  Serial.println("Tampilan berat dalam kg; CAL dan field JSON weight_g/delta_g dalam gram.");
  Serial.println("Uji sementara iPhone 13 biasa tanpa aksesori: TARE kosong, taruh HP, CAL 174.");
  Serial.println("174 g adalah massa nominal; gunakan beban terukur untuk kalibrasi akurat.");
  Serial.println("Faktor disimpan jika NVS berhasil. Setelah restart cukup TARE saat kosong.");
}

// Dipakai perintah TARE (Serial dan RX) serta tombol GPIO25; syaratnya sama.
bool tryTare() {
  if (pending.active || !hxOnline || sampleCount != WINDOW_SIZE ||
      (calibrated && rawRange / fabs(scaleFactor) > STABLE_BAND_G)) {
    Serial.println("\n*** [TARE DITOLAK] Tunggu sampel penuh, berat diam, "
                   "dan scan selesai. ***");
    return false;
  }
  rawOffset = rawMean;
  tared = true;
  resetWindow();
  Serial.printf("\n*** [TARE OK] Offset=%.0f counts. Tunggu pembacaan stabil lagi. ***\n", rawOffset);
  sendToServerPlaceholder("TARE_OK");
  return true;
}

// Tahan tombol TARE_HOLD_MS: TARE dijalankan sekali saat batas waktu tercapai,
// selagi tombol masih ditekan. TARE yang ditolak dibunyikan dengan pola peringatan.
void serviceTareButton() {
  const uint32_t now = millis();
  const bool raw = digitalRead(TARE_BUTTON_PIN) == LOW;
  if (raw != buttonRawLast) {
    buttonRawLast = raw;
    buttonChangedMs = now;
  }
  if (raw != buttonPressed &&
      static_cast<uint32_t>(now - buttonChangedMs) >= BUTTON_DEBOUNCE_MS) {
    buttonPressed = raw;
    buttonPressedSinceMs = buttonChangedMs;
    tareFiredThisPress = false;
  }
  if (!buttonPressed || tareFiredThisPress ||
      static_cast<uint32_t>(now - buttonPressedSinceMs) < TARE_HOLD_MS) return;
  tareFiredThisPress = true;
  Serial.println("[TOMBOL] Tekan lama: TARE.");
  if (!tryTare()) playPattern(PATTERN_WARNING);
}

void handleCommand(char *command, bool fromServer) {
  if (strcmp(command, "STATUS") == 0 || strcmp(command, "GET_STATUS") == 0) {
    sendToServerPlaceholder("STATUS");
  } else if (strcmp(command, "PING") == 0) {
    sendToServerPlaceholder("PONG");
  } else if (strcmp(command, "HELP") == 0 && !fromServer) {
    printHelp();
  } else if (strcmp(command, "RFID") == 0 && !fromServer) {
    reinitRfid();  // Inisialisasi ulang dan cetak hasil validasi reader.
  } else if (strcmp(command, "TARE") == 0) {
    tryTare();
  } else if (strncmp(command, "CAL ", 4) == 0 && !fromServer) {
    char *end = nullptr;
    const float knownMassG = strtof(command + 4, &end);
    if (end == command + 4 || *end != '\0' || !isfinite(knownMassG) ||
        knownMassG <= 0 || !hxOnline || sampleCount != WINDOW_SIZE ||
        !tared || pending.active) {
      Serial.println("\n*** [CAL DITOLAK] TARE saat kosong, taruh beban diketahui, "
                     "tunggu diam, lalu ketik contoh: CAL 174 ***");
      return;
    }
    const float candidate = static_cast<float>((rawMean - rawOffset) / knownMassG);
    if (fabs(rawMean - rawOffset) <= fmax(10.0, rawRange * 10.0) ||
        !isfinite(candidate) || fabs(candidate) < 0.000001f ||
        rawRange / fabs(candidate) > STABLE_BAND_G) {
      Serial.println("\n*** [CAL DITOLAK] Beban belum stabil atau selisih raw tidak valid. ***");
      return;
    }
    scaleFactor = candidate;  // Nilai negatif juga sah, sesuai arah sinyal.
    calibrated = true;
    bool saved = false;
    if (preferencesReady) {
      saved = preferences.putFloat("factor", scaleFactor) == sizeof(float);
    }
    resetWindow();
    Serial.printf("\n*** [CAL OK] Faktor=%.6f counts/g; tersimpan=%s ***\n",
                  scaleFactor, saved ? "ya" : "tidak (RAM saja)");
    sendToServerPlaceholder("CALIBRATION_OK");
  } else {
    Serial.println("[CMD] Perintah tidak dikenal. Ketik HELP.");
  }
}

// Boundary RX. Untuk sekarang sumbernya keyboard Serial Monitor.
void receiveFromServerPlaceholder(char *command) {
  Serial.printf("[RX-SIMULASI] Perintah ESP utama: %s (input Serial Monitor).\n",
                command);
  handleCommand(command, true);
}

void serviceSerial() {
  static char buffer[64] = {};
  static uint8_t length = 0;
  static bool discardLine = false;
  uint8_t budget = 32;  // Input panjang tidak mengambil seluruh waktu loop.
  while (Serial.available() && budget > 0) {
    --budget;
    const char c = static_cast<char>(Serial.read());
    if (c == '\r' || c == '\n') {
      if (discardLine) {
        Serial.println("[CMD] Baris terlalu panjang; seluruh baris dibuang.");
      } else if (length > 0) {
        buffer[length] = '\0';
        char *command = buffer;
        while (*command && isspace(static_cast<unsigned char>(*command))) ++command;
        char *end = command + strlen(command);
        while (end > command && isspace(static_cast<unsigned char>(end[-1]))) --end;
        *end = '\0';
        if (strncmp(command, "RX ", 3) == 0) {
          receiveFromServerPlaceholder(command + 3);
        } else if (*command != '\0') {
          handleCommand(command, false);
        }
      }
      length = 0;
      discardLine = false;
    } else if (!discardLine) {
      if (length < sizeof(buffer) - 1) buffer[length++] = c;
      else discardLine = true;
    }
  }
}

void servicePeriodicOutput() {
  const uint32_t now = millis();
  if (static_cast<uint32_t>(now - lastLogMs) >= LOG_INTERVAL_MS) {
    lastLogMs = now;
    if (sampleCount > 0) {
      Serial.printf("[SENSOR] raw=%.0f, sampel=%u/%u, ", rawMean,
                    static_cast<unsigned int>(sampleCount),
                    static_cast<unsigned int>(WINDOW_SIZE));
    } else {
      Serial.print("[SENSOR] menunggu sampel, ");
    }
    if (weightAvailable()) {
      Serial.printf("berat=%.3f kg, noise_pp=%.3f kg, ",
                    weightG / 1000.0, rawRange / fabs(scaleFactor) / 1000.0);
    }
    else Serial.print("berat=belum valid, ");
    Serial.printf("stabil=%s, scan_pending=%s\n", stable ? "ya" : "tidak",
                  pending.active ? "ya" : "tidak");
  }
  if (static_cast<uint32_t>(now - lastTxMs) >= TX_INTERVAL_MS) {
    lastTxMs = now;
    sendToServerPlaceholder("TELEMETRY");
  }
}

void setup() {
  pinMode(LED_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(TARE_BUTTON_PIN, INPUT_PULLUP);
  digitalWrite(LED_PIN, LOW);
  digitalWrite(BUZZER_PIN, LOW);
  Serial.begin(115200);
  // Core ESP32 2.x: timer harus siap sebelum ledcAttachPin membaca duty channel.
  buzzerReady = ledcSetup(BUZZER_CHANNEL, BUZZER_HZ, 8) > 0;
  if (buzzerReady) {
    ledcAttachPin(BUZZER_PIN, BUZZER_CHANNEL);
    ledcWrite(BUZZER_CHANNEL, 0);
  } else {
    Serial.println("[BUZZER] Inisialisasi PWM gagal; indikator LED tetap aktif.");
  }
  delay(300);
  Serial.println("\nSMART MARKET - RC522 + HX711 - satu ESP32");
  Serial.println("Seluruh TX/RX server pada versi ini adalah SIMULASI.");
  preferencesReady = preferences.begin("trolley_sensor", false);
  if (preferencesReady) scaleFactor = preferences.getFloat("factor", 0.0f);
  calibrated = isfinite(scaleFactor) && fabs(scaleFactor) >= 0.000001f;
  Serial.printf("Kalibrasi tersimpan: %s. TARE tetap wajib setelah boot.\n",
                calibrated ? "ada" : "belum ada");

  SPI.begin(RFID_SCK, RFID_MISO, RFID_MOSI, RFID_SS);
  rfid.PCD_Init();
  delay(4);
  const byte version = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  rfidOnline = checkRfidReader(true);
  lastRfidHealthMs = millis();
  Serial.printf("RC522 VersionReg=0x%02X; komunikasi awal=%s\n", version,
                rfidOnline ? "terdeteksi" : "gagal, cek wiring");
  scale.begin(HX_DOUT, HX_SCK);  // Channel A, gain 128.
  lastHxMs = millis();
  printHelp();
}

void loop() {
  serviceIndicators();
  serviceHx711();
  serviceWeightEvents();  // Laporkan perubahan lama sebelum menerima scan baru.
  serviceSerial();
  serviceTareButton();
  serviceRfidHealth();
  serviceRfid();
  servicePeriodicOutput();
  delay(2);
}
```

## 7. Kalibrasi pertama kali

Kalibrasi wajib dilakukan sebelum raw HX711 boleh dianggap gram. Gunakan beban dengan massa yang diketahui, misalnya anak timbangan 500 g; volume kemasan 500 ml tidak otomatis berarti massa 500 g.

Untuk uji sementara tanpa timbangan pembanding, [spesifikasi Apple iPhone 13 biasa](https://support.apple.com/en-az/111872) mencantumkan 174 g. Lepas casing, kabel, dan aksesori. Pelindung layar/kamera menambah massa; massa aktual perangkat dapat berbeda dari nominal. Kalibrasi ini cukup untuk mencoba alur, tetapi akurasi perlu diperiksa dengan beban terukur. Program lama hanya menyimpan faktor di RAM, sehingga setelah upload firmware ini perlu kalibrasi sekali lagi.

1. Pasang load cell dan platform secara mekanik, lalu nyalakan ESP32. Biarkan menyala **3–5 menit** sebelum TARE dan CAL. Pada uji 26 Oktober 2026, raw kosong masih bergeser sekitar 13.000 counts dalam 20 detik pertama setelah boot; kalibrasi pada fase ini menghasilkan faktor yang berbeda-beda (bagian 11.1).
2. **Kosongkan platform dari barang**. Platform tetap terpasang karena beratnya akan menjadi offset.
3. Tunggu minimal 2 detik dan lihat raw sudah relatif diam, lalu kirim `TARE` atau tahan tombol TARE (GPIO25) 2 detik.
4. Taruh iPhone 13 biasa tanpa aksesori sebagai acuan nominal 174 g. Tunggu minimal 2 detik sampai raw diam, lalu kirim `CAL 174`. Untuk beban terukur lain, gunakan massa sebenarnya dalam gram.
5. Tunggu jendela terisi kembali. Pembacaan seharusnya mendekati `0.174 kg` dan akhirnya `stabil=ya`.
6. Angkat beban kalibrasi. Tunggu pembacaan kosong stabil, lalu kirim `TARE` sekali lagi.
7. Tunggu muncul `[SISTEM] Berat acuan siap`. Mulai pengujian scan barang.

Untuk beban kalibrasi berbeda, ganti angka pada `CAL`, contohnya `CAL 1000` untuk 1.000 g. Gunakan titik untuk desimal, misalnya `CAL 250.5`.

Rumus yang digunakan:

```text
offset_raw = rata-rata raw saat platform kosong
faktor_counts_per_gram = (rata-rata raw berbeban - offset_raw) / massa_diketahui_g
berat_g = (rata-rata raw sekarang - offset_raw) / faktor_counts_per_gram
```

Faktor boleh negatif sesuai arah sinyal load cell. Faktor disimpan melalui Preferences/NVS dan dimuat kembali setelah restart. **Offset TARE tidak disimpan**: setelah setiap boot, kosongkan platform, tunggu sampel penuh dan diam, lalu `TARE`. TARE tidak dijalankan otomatis agar beban yang ada saat boot tidak diam-diam dianggap nol.

Sistem tidak mengetahui apakah platform benar-benar kosong. Perintah `TARE`, termasuk `RX TARE`, harus dilakukan pada kondisi kosong. Ulangi kalibrasi setelah mengganti load cell, memasang ulang mekanik, atau mengubah konfigurasi HX711. Periksa hasil dengan beberapa beban lain, bukan hanya beban yang dipakai untuk menentukan faktor.

## 8. Perintah Serial Monitor

| Perintah | Hasil |
| --- | --- |
| `HELP` | Menampilkan bantuan |
| `STATUS` | Mencetak satu payload status saat ini |
| `TARE` | Menetapkan nol platform kosong dari jendela raw terbaru |
| `CAL 174` | Menghitung dan menyimpan faktor menggunakan acuan nominal 174 g |
| `RX PING` | Simulasi menerima PING dari ESP utama, lalu mencetak PONG |
| `RX GET_STATUS` | Simulasi permintaan data dari ESP utama |
| `RX TARE` | Simulasi perintah TARE dari ESP utama |
| Tombol GPIO25 ditahan 2 detik | TARE fisik dengan syarat yang sama seperti `TARE`; ditolak = 3 bip cepat |
| `RFID` | Menginisialisasi ulang RC522 dan mencetak hasil validasi: chip, tes tulis-baca SPI, antena, gain. Hanya dari Serial Monitor lokal |

`RX` adalah awalan simulasi, bukan data yang benar-benar diterima lewat radio. Perintah yang terlalu panjang dibuang sebagai satu baris; parser tidak mengeksekusi potongan akhirnya. `TARE` dan `CAL` ditolak selama masih ada scan menunggu perubahan berat.

## 9. Contoh output dan kontrak data

Contoh berikut ilustratif; UID, urutan, waktu, dan berat akan mengikuti perangkatmu.

```text
*** [RFID TERBACA] UID=04AB12CD ***
[TX-SIMULASI] Data sudah ditransfer ke ESP utama (SIMULASI; hanya Serial Monitor).
{"device_id":"TROLLEY_SENSOR_01","seq":1,"uptime_ms":12000,"event":"RFID_SCAN","uid":"04AB12CD","weight_g":0.0,"delta_g":null,"stable":true,"calibrated":true,"tared":true,"hx711_online":true,"simulated":true,"delivered":false,"transport":"serial_placeholder"}
[RFID] Masukkan/keluarkan barang dalam 10 detik; satu barang saja.
```

Setelah barang 250 g dimasukkan dan pembacaan stabil:

```json
{
  "device_id": "TROLLEY_SENSOR_01",
  "seq": 2,
  "uptime_ms": 15000,
  "event": "ITEM_ADDED",
  "uid": "04AB12CD",
  "weight_g": 250.0,
  "delta_g": 250.0,
  "stable": true,
  "calibrated": true,
  "tared": true,
  "hx711_online": true,
  "simulated": true,
  "delivered": false,
  "transport": "serial_placeholder"
}
```

| Field | Makna |
| --- | --- |
| `device_id` | Identitas node sensor; ubah konstanta jika ada beberapa troli |
| `seq` | Urutan payload sejak boot, bukan bukti terkirim |
| `uptime_ms` | Waktu sejak boot menurut `millis()`, bukan waktu kalender; berputar kembali pada batas uint32 |
| `event` | Jenis pembacaan atau perubahan yang dilaporkan |
| `uid` | String hex dari UID; `null` jika tidak terpasangkan dengan tag |
| `weight_g` | Berat total barang di atas platform setelah TARE; `null` bila belum valid |
| `delta_g` | Selisih dari berat acuan untuk event perubahan, bukan berat nominal dari database; `null` untuk event lain |
| `stable` | Jendela sampel memenuhi ambang dan waktu kestabilan |
| `calibrated` / `tared` | Status faktor kalibrasi dan nol platform |
| `hx711_online` | Sampel HX711 masih diterima menurut timeout program |
| `simulated` / `delivered` | `true` / `false` selama placeholder |
| `transport` | `serial_placeholder` pada versi ini |

| Event | Arti |
| --- | --- |
| `RFID_SCAN` | UID diterima dan menunggu perubahan berat |
| `RFID_SCAN_UNVERIFIED` | UID terbaca, tetapi pembacaan berat belum siap dipasangkan |
| `RFID_BUSY` | Scan berikutnya ditolak karena scan pertama belum selesai |
| `RFID_INVALID` | UID ditolak sebagai identitas barang: panjang bukan 4/7/10 byte, berisi 00/FF semua, atau UID acak berawalan `08`. Alasannya dicetak di log `[RFID]` |
| `RFID_OFFLINE` | Cek berkala 2 detik gagal: `VersionReg` 0x00/0xFF atau tes tulis-baca SPI gagal. Dilaporkan sekali; reader diinisialisasi ulang otomatis saat merespons lagi. Scan yang sedang menunggu tidak dibatalkan |
| `ITEM_ADDED` | Scan aktif diikuti kenaikan berat stabil sesuai ambang |
| `ITEM_REMOVED` | Scan aktif diikuti penurunan berat stabil sesuai ambang |
| `WEIGHT_CHANGED_UNPAIRED` | Perubahan stabil terdeteksi tanpa scan aktif |
| `TAG_TIMEOUT` | Scan dibatalkan karena batas 10 detik terlewati |
| `HX711_TIMEOUT` | Tidak ada sampel baru selama lebih dari 1,5 detik; TARE dibatalkan dan perlu diulang |
| `HX711_SATURATION` | Raw mencapai batas ADC pada 3 sampel berturut-turut; berat tidak valid, scan dibatalkan, periksa wiring/beban. Dilaporkan sekali per kejadian; dianggap pulih setelah 10 sampel normal berturut-turut, lalu TARE ulang |
| `TELEMETRY` | Snapshot otomatis setiap 5 detik, termasuk saat sensor belum siap |
| `STATUS` / `PONG` | Respons terhadap perintah serial atau RX simulasi |
| `TARE_OK` / `CALIBRATION_OK` | Perintah selesai; tunggu jendela baru terisi sebelum scan |

Satu baris JSON adalah satu payload. Baris log seperti `[SENSOR]` dan `[TX-SIMULASI]` dipakai untuk manusia. Ketika komunikasi asli ditambahkan, kirim payload JSON atau struktur datanya tanpa mencampur baris log.

## 10. Parameter yang dapat disesuaikan

| Konstanta | Awal | Pengaruh |
| --- | --- | --- |
| `WINDOW_SIZE` | 10 sampel | Lebih besar memberi rata-rata lebih halus dan respons lebih lambat |
| `STABLE_BAND_G` | 5 g | Selisih maksimum-minimum sampel yang masih dianggap diam |
| `STABLE_HOLD_MS` | 700 ms | Lamanya jendela harus memenuhi ambang kestabilan |
| `CHANGE_THRESHOLD_G` | 20 g | Delta minimum yang menghasilkan event masuk/keluar |
| `TAG_TIMEOUT_MS` | 10.000 ms | Batas menunggu perubahan setelah scan |
| `HX_TIMEOUT_MS` | 1.500 ms | Batas tidak ada sampel baru |
| `RFID_COOLDOWN_MS` | 1.200 ms | Mengurangi scan ulang UID yang sama dalam waktu dekat |
| `RFID_HEALTH_MS` | 2.000 ms | Interval cek koneksi RC522 dan status antena |
| `TARE_HOLD_MS` | 2.000 ms | Lama tombol TARE harus ditahan |
| `BUTTON_DEBOUNCE_MS` | 30 ms | Pembacaan tombol harus stabil selama ini sebelum dianggap berubah |
| `LOG_INTERVAL_MS` | 1.000 ms | Interval log sensor agar Serial Monitor terbaca |
| `TX_INTERVAL_MS` | 5.000 ms | Interval telemetry simulasi |
| `SATURATION_CONFIRM` | 3 sampel | Jumlah sampel jenuh berturut-turut sebelum saturasi dianggap nyata |
| `DRIFT_TRACK_G_PER_S` | 1 g/detik | Laju maksimum koreksi berat acuan dan auto-zero |
| `AUTO_ZERO_BAND_G` | 10 g | Batas berat yang dianggap platform kosong untuk auto-zero |
| `DRIFT_TRACK_MAX_DT_MS` | 100 ms | Batas selang waktu per langkah koreksi drift |

Angka 5 g dan 20 g adalah **nilai awal untuk tuning**, bukan akurasi yang dijamin. Ukur noise saat troli diam dan saat digunakan. Barang lebih ringan daripada ambang tidak memicu event. Sejak pembaruan 27 Oktober 2026, perubahan kecil di bawah ambang diserap ke berat acuan secara perlahan (bagian 10.1), sehingga tidak lagi terkumpul menjadi event.

Pada HX711 10 sampel/detik, jendela 10 sampel memerlukan sekitar satu detik untuk mengganti isi sepenuhnya, lalu ditambah pemeriksaan kestabilan. Karena itu beri waktu sekitar dua detik sesudah perubahan beban; kondisi mekanik dapat membutuhkan lebih lama. Gerakan troli dan sentuhan tangan dapat membuat pembacaan tidak stabil.

### 10.1 Filter glitch, kompensasi drift, dan auto-zero

Ketiga mekanisme ini ditambahkan setelah uji hardware menunjukkan sampel glitch dan drift titik nol (bagian 11.1). Urutan pengolahan setiap sampel HX711:

```text
raw HX711
  -> cek saturasi (3 sampel jenuh berturut-turut = saturasi nyata)
  -> median-3 (nilai tengah dari 3 sampel terakhir)
  -> jendela rata-rata 10 sampel + pemeriksaan kestabilan
  -> berat_g = (rata-rata - offset_raw) / faktor
  -> deteksi event (ambang 20 g) atau koreksi drift (di bawah ambang)
```

**1. Filter median-3 dan konfirmasi saturasi.** Setiap sampel baru dibandingkan dengan dua sampel sebelumnya, lalu nilai tengahnya yang masuk ke jendela rata-rata. Satu sampel salah baca tidak memengaruhi rata-rata; perubahan beban yang nyata hanya tertunda satu sampel (±0,1 detik). Sampel bernilai batas ADC (±8.388.607) baru dianggap saturasi setelah 3 sampel berturut-turut. Satu atau dua sampel jenuh dibuang tanpa membatalkan TARE. Setelah saturasi, sensor dianggap pulih jika 10 sampel normal berturut-turut diterima, sehingga sinyal yang berganti-ganti antara jenuh dan normal tidak membanjiri log.

**2. Kompensasi drift pada berat acuan (`trackDrift()`).** Saat berat stabil, tidak ada scan yang menunggu, dan selisih terhadap berat acuan di bawah 20 g, berat acuan (`baselineG`) digeser mendekati berat terbaca dengan laju maksimum 1 g/detik. Drift yang lambat terserap; barang yang dimasukkan atau dikeluarkan mengubah berat jauh lebih cepat sehingga tetap terdeteksi sebagai event. Selama scan menunggu (maksimal 10 detik), koreksi dihentikan agar acuan scan tidak berubah.

**3. Auto-zero.** Jika berat terbaca dan berat acuan sama-sama berada dalam ±10 g (platform praktis kosong), offset TARE (`rawOffset`) digeser perlahan agar berat kembali ke 0 g, juga dengan laju maksimum 1 g/detik. Berat acuan digeser dengan jumlah yang sama sehingga selisih yang dipakai untuk deteksi event tidak berubah.

```text
langkah_maks = 1 g/detik x selang_waktu (maks. 0,1 detik)
baseline_g  += batasi(berat_g - baseline_g, ±langkah_maks)
jika |berat_g| <= 10 g dan |baseline_g| <= 10 g:
    langkah_nol  = batasi(berat_g, ±langkah_maks)
    offset_raw  += langkah_nol x faktor
    berat_g     -= langkah_nol
    baseline_g  -= langkah_nol
```

**Batasan:**

- Barang yang lebih ringan dari 20 g terserap ke berat acuan dalam beberapa detik. Beberapa barang ringan yang dimasukkan terpisah juga tidak terkumpul menjadi satu event.
- Perubahan beban yang lebih lambat dari 1 g/detik dianggap drift dan tidak menghasilkan event.
- Auto-zero dapat menolkan benda di bawah 10 g yang dibiarkan di platform kosong.
- Dua sampel glitch berturut-turut tidak dapat dibuang oleh median-3.
- Filter tidak memperbaiki penyebab fisik drift. Lindungi load cell dari aliran udara dan pastikan pemasangan mekanik kokoh.

## 11. Urutan uji di perangkat

| Uji | Tindakan | Hasil yang diharapkan |
| --- | --- | --- |
| Sensor RFID saja | Scan sebelum TARE/kalibrasi | UID tampil; `RFID_SCAN_UNVERIFIED` |
| Nol berat | Kosongkan platform, `TARE` | Setelah faktor ada dan jendela stabil, berat mendekati 0 g |
| Massa diketahui | Taruh beberapa beban yang diketahui | Hasil mendekati massa masing-masing; gunakan selisihnya untuk menilai kalibrasi |
| Barang masuk | Scan, taruh satu barang, lepas tangan | Satu `ITEM_ADDED` dengan UID dan delta positif |
| Barang keluar | Scan tanpa mengangkat beban dahulu, lalu angkat | Satu `ITEM_REMOVED` dengan UID dan delta negatif |
| Berat tanpa tag | Ubah beban tanpa scan | `WEIGHT_CHANGED_UNPAIRED`, UID `null` |
| Tag tanpa barang | Scan lalu jangan ubah beban | `TAG_TIMEOUT` setelah 10 detik |
| Scan kedua | Scan tag lain sebelum perubahan tag pertama selesai | `RFID_BUSY`; UID pertama tetap dipakai |
| Beban diam | Jangan ubah beban setelah event | Event perubahan tidak berulang; telemetry tetap muncul |
| RX simulasi | Ketik `RX PING` dan `RX GET_STATUS` | `[RX-SIMULASI]`, lalu payload `PONG`/`STATUS` |
| Restart | Boot ulang dengan faktor tersimpan | Kalibrasi ada; berat belum valid sebelum TARE |
| Drift kosong | TARE, biarkan platform kosong 5 menit | Berat tetap dekat 0 g; tidak ada `WEIGHT_CHANGED_UNPAIRED` |
| Drift berbeban | Taruh barang, biarkan 5 menit | Satu event saat barang ditaruh; tidak ada event palsu sesudahnya |

Jika HX711 tidak memberikan sampel, berat dibuat tidak valid dan pending scan dibatalkan. Setelah koneksi sensor pulih, kosongkan platform dan lakukan TARE ulang. Deteksi timeout ini tidak membuktikan bahwa seluruh kerusakan sensor akan terdeteksi; misalnya, nilai raw yang salah tetapi terus berubah tetap perlu diperiksa lewat uji massa.

**Status verifikasi implementasi (27 Oktober 2026):** build PlatformIO untuk `esp32doit-devkit-v1` berhasil. Sebanyak 17 skenario host C++11 dengan mock Arduino/driver lulus: startup/UID hingga 10 byte, faktor tersimpan saat boot, RFID offline, barang masuk/keluar, ambang perubahan tanpa tag, scan kedua/duplikat/timeout, pemulihan HX711, perintah RX/input invalid/input panjang, tampilan kg/noise, saturasi (glitch 1–2 sampel dibuang, saturasi 3 sampel, sinyal berganti-ganti tidak mengulang event), kegagalan penyimpanan, perputaran `millis()`, indikator LED/buzzer (durasi, pemicu, rollover, dan kegagalan setup PWM), glitch satu sampel −6.455.880 counts, serta drift +30 g dalam 300 detik pada platform kosong dan berbeban. Tes dapat diulang dengan `python test/host/run.py` (memerlukan Python dan g++ di PATH). Mock tidak membuktikan komunikasi sensor, penyimpanan flash fisik, atau akurasi timbangan.

Firmware sebelum pembaruan 27 Oktober sudah diuji di hardware (bagian 11.1). Filter median-3, kompensasi drift, dan auto-zero **belum diuji di hardware**; jalankan uji "Drift kosong" dan "Drift berbeban" pada tabel di atas setelah upload.

### 11.1 Hasil uji hardware 26–27 Oktober 2026

Uji dilakukan dengan ESP32 DOIT DEVKIT V1, RC522, HX711, dan satu load cell batang (kapasitas belum dicatat). Beban uji adalah iPhone 13; perintah kalibrasi saat itu memakai massa nominal 174 g. Pada 11 Desember 2026 pemilik menetapkan massa terukur ponsel acuan 207 g. Data diambil dari log Serial Monitor.

| No | Kondisi / tindakan | Pengamatan | Kesimpulan dan tindakan |
| --- | --- | --- | --- |
| 1 | Boot awal | `HX711_SATURATION` tercetak setiap ±65 ms (`seq` 187–190 dalam 200 ms) | Pin VCC HX711 belum disolder. Firmware juga mengulang pesan karena status saturasi direset oleh satu sampel normal. VCC disolder; firmware diberi pemulihan 10 sampel. |
| 2 | Setelah VCC tersambung, platform kosong | `RC522 VersionReg=0xB2`; tidak ada saturasi; `noise_pp` 0–3 g saat diam | Wiring HX711 dan RC522 berfungsi. |
| 3 | 20 detik pertama setelah boot, kosong | Raw turun 315.925 → 302.616 (±13.300 counts) | Drift pemanasan; TARE/CAL perlu menunggu beberapa menit. |
| 4 | Kalibrasi `CAL 174` diulang 4 kali selama drift | Faktor −511,07; −573,23; −497,41; −483,69 counts/g | Faktor tidak konsisten karena titik nol bergeser saat kalibrasi. Faktor tersimpan terakhir −483,69 counts/g. |
| 5 | Setelah `CAL 174`, beban diangkat | Berat kosong terbaca 39 g, lalu naik ke 70 g tanpa perubahan beban | Konfirmasi drift titik nol. |
| 6 | Kosong, tanpa perubahan beban | `WEIGHT_CHANGED_UNPAIRED` dengan `delta_g` 20,0 g | Drift terkumpul sampai ambang 20 g dan menghasilkan event palsu. Ditangani dengan kompensasi drift (bagian 10.1). |
| 7 | Beban 174 g dibiarkan beberapa menit | Berat naik perlahan ke ±180 g | Creep load cell dan/atau drift titik nol. |
| 8 | TARE, kosong ±170 detik | Berat 0 → 14 g, naik-turun tidak monoton; raw 227.589 → ±221.000 | Drift lambat tanpa beban; ESP32 tidak terasa panas. |
| 9 | Sebelum TARE, kosong | Satu log `raw=-441288` di antara nilai ±227.000 (satu sampel ≈ −6,4 juta counts) | Glitch satu sampel. Ditangani dengan median-3. |
| 10 | Wiggle test: kabel load cell/HX711 digoyang | Raw berubah ±3.000 counts (±6 g); `noise_pp` maks. 12 g; kembali ke 0–3 g | Sambungan tidak longgar; perubahan berasal dari tarikan mekanis kabel. Kabel perlu diikat ke rangka. |
| 11 | Tanpa aliran udara, kosong (±25 detik) | Berat 1–4 g; `noise_pp` 0–1 g | Lebih stabil daripada uji 8 pada waktu yang sebanding. Aliran udara kemungkinan penyebab utama drift; perlu uji lebih panjang (3–5 menit) untuk konfirmasi. |

Ringkasan: noise pembacaan diam (1–3 g) jauh di bawah `STABLE_BAND_G` 5 g, sehingga resolusi cukup untuk ambang 20 g. Masalah utama adalah drift lambat dan glitch sesekali. Rekomendasi hardware: beri penutup pada load cell dan HX711 terhadap aliran udara, ikat kabel load cell ke rangka, dan tunggu 3–5 menit setelah dinyalakan sebelum TARE/CAL.

## 12. Menambahkan transfer asli nanti

Pertahankan alur pembacaan dan pisahkan dua batas komunikasi yang sudah ada:

1. **`sendToServerPlaceholder(...)`**: ganti pencetakan transfer simulasi dengan penyusunan payload dan pengiriman menggunakan transport yang dipilih. Kembalikan status terkirim atau tunggu ACK sesuai protokol; ubah `delivered` hanya setelah ada bukti penerimaan yang didefinisikan.
2. **`receiveFromServerPlaceholder(...)`**: ganti sumber perintah keyboard dengan data dari ESP utama. Jika memakai callback/task komunikasi, masukkan perintah ke antrean dan jalankan perubahan sensor pada loop ini.

ESP utama nantinya dapat menerima UID dan delta berat, mencari nama/harga, memperbarui keranjang, serta meneruskan data ke backend. `RFID_SCAN` belum boleh langsung menambah produk; gunakan event perubahan yang valid sesuai aturan verifikasi sistem.

Untuk tahap produksi, tambahkan identitas sesi boot agar `seq` yang mulai ulang tidak dianggap duplikat, ACK dan retry, rekonsiliasi isi keranjang, serta validasi berat produk. Penamaan ESP utama sebagai server tidak berarti protokol transfer sudah diaktifkan pada kode ini.

## 13. Dashboard web 3D realtime (`web/`)

Ditambahkan 29 Oktober 2026. Petunjuk lengkap ada di `web/README.md`; rencana dan status ada di `docs/PLAN_WEB_DASHBOARD.md`.

Halaman web menampilkan troli 3D (three.js r160, disimpan lokal di `web/vendor/`). Setiap barang menjadi bola di dalam keranjang: ukuran bola mengikuti akar pangkat tiga berat, dan warnanya tetap untuk setiap UID. Di samping bola ada label nama produk, berat (kg), dan UID; label ID troli ada di atas pegangan. Panel samping memuat berat live, chip status (stabil/kalibrasi/TARE/HX711/noise), daftar barang dan total harga, peringatan selisih berat, log event, konsol serial dengan input perintah, katalog, dan grafik berat terhadap waktu.

```bash
cd web && node tools/serve.mjs      # http://localhost:8080, buka di Chrome/Edge
cd web && npm test                  # unit test node --test
```

| Sumber data | Keterangan |
| --- | --- |
| Web Serial | Browser membaca port USB ESP32 langsung. Serial Monitor PlatformIO harus ditutup dulu |
| Mode Demo | `DemoFirmware` di `web/js/sources/demo.js` mencetak format yang sama dengan `src/main.cpp` |
| WebSocket | `web/tools/bridge/bridge.mjs` (serial atau demo → WebSocket, banyak layar, replay riwayat) atau ESP utama nanti |

Kontrak data yang dipakai web:

- Baris yang diawali `{` adalah payload bagian 9. Baris `[SENSOR] ... berat=X kg ... stabil=ya` dipakai sebagai berat live tiap detik. Banner `SMART MARKET` menandai boot.
- **Mengubah format payload atau log `[SENSOR]` di firmware berarti `web/js/protocol.js` dan simulator `web/js/sources/demo.js` harus ikut diubah.**
- Isi keranjang disusun ulang di web dari `ITEM_ADDED`/`ITEM_REMOVED`, karena firmware tidak menyimpan keranjang. Restart ESP32 dideteksi dari `uptime_ms` yang mundur, dan keranjang di web dipertahankan.
- Saat menyambung, web melepas RTS lalu DTR (urutan ini menghindari pulsa reset pada rangkaian auto-reset DevKit). Error serial non-fatal saat bootloader mencetak di 74880 baud tidak menghentikan pembacaan.

**Status verifikasi (29 Oktober 2026):**
- 46 unit test Node lulus. Cakupannya parser, keranjang, katalog, tata letak bola, penempatan label, ekspor CSV, dan integrasi simulator 20 menit dengan 4 seed.
- Playwright + Chrome lokal tanpa error console untuk: mode demo (desktop, mobile, tema gelap), 14 barang, dialog katalog, persistensi setelah reload, multi-troli, ekspor CSV, struk checkout, mode kiosk, Web Serial dengan port tiruan (chunk terpotong, framing error, urutan sinyal, kirim perintah, putus), serta bridge demo dengan dua klien, replay, reload, restart bridge (keranjang dipertahankan), dan penolakan perintah di mode `--lan`.
- **Belum diuji dengan ESP32 fisik**, termasuk apakah membuka port tetap me-reset board pada driver CP210x/CH340 yang dipakai.

**Pembaruan 30 November 2026:** `index.html` kini memuat grafik berat/raw/noise dan tab **Sesi uji** dari monitor sensor, sehingga troli 3D dan data uji terlihat di satu layar. Grafik dan sesi ada di `web/js/monitor/sensor-panel.js`, dipakai juga oleh `monitor.html`. Desain: `docs/superpowers/specs/2026-11-30-dashboard-gabungan-design.md`. Diverifikasi dengan 164 unit test dan Playwright + Chrome (1366×768 terang/gelap, HP 390 px, sesi 15 detik berhenti otomatis, ekspor CSV/PNG, tampilan sesi dan kembali ke live, regresi `monitor.html`), tanpa error console. Halaman juga dibuka sebagai klien baca saja ke bridge pengguna (COM7): data ESP32 asli tampil, tetapi seluruh log `[SENSOR]` berisi `raw=0` dengan `hx711_online: true`. Pola ini menunjukkan DOUT HX711 (GPIO15) tertahan LOW, misalnya catu HX711 terlepas atau DT terhubung ke GND; firmware belum menganggap raw 0 sebagai gangguan.

**Tampilan Monolith (30 November 2026):** `index.html` kini memakai Monolith Design System seperti `monitor.html`: token di `web/vendor/monolith/`, tema gelap saja (tombol tema dihapus), ikon Lucide lokal di `js/monitor/icons.js` (ditambah `shopping-cart`, `maximize`, `refresh-cw`, `message-square-text`), dan warna adegan 3D dibaca dari token (`scenePalette()` di `js/scene.js`). Troli monokrom; warna hanya untuk status dan untuk bola per UID. `css/style.css` ditulis ulang tanpa kode warna langsung. `.kicker`/`.label` tidak lagi memakai `text-transform`, karena huruf kapital otomatis mengubah satuan `(g)` menjadi `(G)`; teks label ditulis kapital langsung. Diverifikasi ulang dengan 164 unit test dan 23 pemeriksaan Playwright (1366×768, HP 390 px, sesi, ekspor, `monitor.html`) tanpa error console.

### 13.1 Node-RED (ditambahkan 30 November 2026)

`bridge.mjs --nodered https://nodered.103-155-224-184.sslip.io` meneruskan payload JSON, log `[SENSOR]`, banner boot, dan katalog ke `POST /smart-market/sensor` di Node-RED tim. Dashboard 2.0 tampil di `https://nodered.103-155-224-184.sslip.io/dashboard/sensor` tanpa login. Flow ada di `web/nodered/` (`build-flow.mjs` menghasilkan `smart-market-sensor.json`, `deploy.mjs` mendeploy tanpa menyentuh tab lain). Petunjuk dan batasan ada di `web/README.md`. Firmware tidak diubah; ESP32 tetap hanya mengirim lewat Serial USB ke laptop yang menjalankan bridge.

**Status verifikasi (30 November 2026):** paket `@flowfuse/node-red-dashboard` 1.37.0 dipasang di Node-RED 5.0.9 dan flow dideploy. Tersedia 15 unit test di `web/test/nodered.test.mjs` (total 163 tes lulus), termasuk simulator → bridge → kode function flow selama 10 menit dengan isi troli sama dengan simulator. Bridge mode demo dijalankan ke Node-RED asli, lalu dashboard dibuka dengan Playwright + Chrome (desktop dan lebar HP 390 px) tanpa error console; semua panel terisi. **Belum diuji dengan ESP32 fisik.**

## Referensi teknis

- [NXP: datasheet MFRC522](https://www.nxp.com/docs/en/data-sheet/MFRC522.pdf) - jenis reader dan antarmuka chip.
- [miguelbalboa/rfid](https://github.com/miguelbalboa/rfid) - library MFRC522, pembacaan UID, polling, dan halt tag.
- [bogde/HX711](https://github.com/bogde/HX711) dan [API HX711.h](https://github.com/bogde/HX711/blob/master/src/HX711.h) - driver, pemeriksaan siap, dan rumus konversi/kalibrasi.
- [SparkFun: Load Cell Amplifier HX711](https://www.sparkfun.com/sparkfun-load-cell-amplifier-hx711.html) - breakout dan fungsi kabel load cell; warna tetap harus dicocokkan dengan sensor aktual.
- [Espressif: GPIO ESP32](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/peripherals/gpio.html) - kemampuan GPIO ESP32 klasik.
