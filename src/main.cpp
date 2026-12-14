#include <Arduino.h>
#include <SPI.h>
#include <MFRC522.h>
#include <HX711.h>
#include <Preferences.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>
#include "net.h"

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
constexpr uint32_t CAL_HOLD_MS = 2000;        // Tahan tombol: mulai wizard kalibrasi. Klik pendek = TARE.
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
// Barang keluar tanpa scan dicocokkan dengan daftar barang di troli (berat cocok).
constexpr float MATCH_TOLERANCE_G = 10.0f;    // Toleransi minimum berat turun vs berat saat masuk.
constexpr float MATCH_TOLERANCE_PCT = 0.04f;  // ...atau 4% berat masuk bila lebih besar (uji cepat ens6).
constexpr uint8_t CART_MAX = 32;              // Kapasitas daftar barang di RAM.
// Wizard kalibrasi C. Ambang counts dipakai bila faktor belum ada; nilai tuning dari
// noise diam 1-3 g pada faktor -480 s.d. -570 counts/g (uji Oktober), belum diukur ulang.
constexpr uint32_t CAL_STEP_TIMEOUT_MS = 60000;  // Batal bila satu langkah tidak maju.
constexpr double CAL_RAW_QUIET_COUNTS = 2500.0;  // Jendela dianggap diam (tanpa faktor).
constexpr double CAL_LOAD_MIN_COUNTS = 25000.0;  // Perubahan minimum untuk beban acuan.
constexpr float CAL_MIN_MASS_G = 10.0f;          // Menolak salah satuan, mis. 0.207 (kg).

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

// Daftar barang di troli, diisi ITEM_ADDED. Hanya untuk mencocokkan barang yang keluar;
// keranjang lengkap tetap disusun konsumen (web/koordinator) dari event.
struct CartItem {
  char uid[21];
  float addedG;
};
CartItem cartItems[CART_MAX];
uint8_t cartCount = 0;

// WAIT_TAG: berat sudah turun dan cocok dengan dua barang atau lebih; menunggu scan
// barang yang diangkat. Selama aktif, daftar barang tidak berubah sehingga indeks tetap sah.
struct RemovalWait {
  bool active = false;
  float dropG = 0.0f;              // Delta penurunan (negatif).
  uint32_t startedMs = 0;
  uint8_t candidates[CART_MAX] = {};  // Indeks ke cartItems.
  uint8_t candidateCount = 0;
};
RemovalWait removalWait;

// Barang terakhir yang keluar lewat berat cocok; scan UID-nya dalam 10 detik = konfirmasi.
struct RecentAutoRemoval {
  bool active = false;
  char uid[21] = {};
  float weightG = 0.0f;  // Berat saat masuk, untuk mengenali barang yang dimasukkan kembali.
  uint32_t atMs = 0;
};
RecentAutoRemoval recentAuto;
// Setelah scan konfirmasi: barang yang sama dimasukkan lagi dalam 10 detik = ITEM_ADDED.
RecentAutoRemoval reAdd;
const char LOOSE_UID[] = "";  // Entri daftar untuk beban tanpa tag (kenaikan berat tanpa scan).
bool buzzerReady = false;

bool buttonPressed = false;        // Status tombol setelah debounce.
bool buttonRawLast = false;
uint32_t buttonChangedMs = 0;      // Waktu pembacaan mentah terakhir berubah.
uint32_t buttonPressedSinceMs = 0;
bool buttonPressHandled = false;   // Penekanan ini sudah memicu aksi (tahan) atau diabaikan.

// Wizard kalibrasi: KOSONG -> BEBAN -> MASSA. Status lama disimpan untuk dipulihkan saat batal.
enum CalStep : uint8_t { CAL_IDLE, CAL_EMPTY, CAL_LOAD, CAL_MASS };
struct CalWizard {
  CalStep step = CAL_IDLE;
  uint32_t stepStartedMs = 0;
  bool quietTimerRunning = false;
  uint32_t quietSinceMs = 0;
  double zeroRaw = 0.0;
  double loadRaw = 0.0;
  double loadRange = 0.0;
  double savedOffset = 0.0;
  bool savedTared = false;
};
CalWizard cal;
// Beban acuan masih di platform setelah kalibrasi/batal: perubahan berat tanpa scan
// diserap diam-diam sampai platform kembali kosong, agar mengangkatnya tidak memicu alarm.
bool calLoadOnPlatform = false;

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
constexpr IndicatorPattern PATTERN_SCAN_NEEDED = {2, 3, {200, 150, 200}};  // Minta scan barang yang diangkat.
constexpr IndicatorPattern PATTERN_FAULT = {4, 1, {1000}};
constexpr IndicatorPattern PATTERN_CAL_START = {2, 1, {150}};
constexpr IndicatorPattern PATTERN_CAL_ZERO = {2, 1, {50}};
constexpr IndicatorPattern PATTERN_CAL_LOAD = {2, 3, {50, 80, 50}};
constexpr IndicatorPattern PATTERN_CAL_OK = {2, 1, {500}};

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
  {"REMOVAL_SCAN_NEEDED", &PATTERN_SCAN_NEEDED},
  {"HX711_TIMEOUT", &PATTERN_FAULT},
  {"HX711_SATURATION", &PATTERN_FAULT},
  {"RFID_OFFLINE", &PATTERN_FAULT},
  {"CAL_STARTED", &PATTERN_CAL_START},
  {"CAL_ZERO_OK", &PATTERN_CAL_ZERO},
  {"CAL_LOAD_OK", &PATTERN_CAL_LOAD},
  {"CALIBRATION_OK", &PATTERN_CAL_OK},
  {"CAL_ABORTED", &PATTERN_WARNING},
};

const IndicatorPattern *activePattern = nullptr;
uint8_t patternStep = 0;
uint32_t patternStepStartedMs = 0;
bool ledOn = false;
bool buzzerOn = false;

// Deklarasi eksplisit agar default argument juga aman saat disalin ke .ino.
void sendToServer(const char *event, const char *uid = nullptr,
                  bool hasDelta = false, float deltaG = 0.0f,
                  const char *match = nullptr);
void abortCalWizard(const char *reason, bool restore);

bool calWizardActive() { return cal.step != CAL_IDLE; }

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

// Boundary TX: cetak satu baris JSON ke Serial, lalu kirim ke topik MQTT event (net.cpp).
// match: "scan_before" | "scan_after" | "weight" untuk ITEM_ADDED/ITEM_REMOVED, selain itu null.
void sendToServer(const char *event, const char *uid,
                  bool hasDelta, float deltaG, const char *match) {
  // Indikator lokal. Pertahankan baris ini bila transport diganti.
  playEventIndicator(event);
  const uint32_t seq = ++sequenceNumber;
  char uidText[24] = "null", weightText[16] = "null", deltaText[16] = "null", matchText[16] = "null";
  if (uid != nullptr && uid[0] != '\0') snprintf(uidText, sizeof(uidText), "\"%s\"", uid);  // Hex internal.
  if (weightAvailable()) snprintf(weightText, sizeof(weightText), "%.1f", weightG);
  if (hasDelta && weightAvailable()) snprintf(deltaText, sizeof(deltaText), "%.1f", deltaG);
  if (match != nullptr) snprintf(matchText, sizeof(matchText), "\"%s\"", match);
  char json[400];
  snprintf(json, sizeof(json),
           "{\"device_id\":\"%s\",\"boot_id\":\"%s\",\"seq\":%lu,\"uptime_ms\":%lu,\"event\":\"%s\","
           "\"uid\":%s,\"weight_g\":%s,\"delta_g\":%s,\"match\":%s,\"stable\":%s,\"calibrated\":%s,"
           "\"tared\":%s,\"hx711_online\":%s,\"simulated\":false,\"transport\":\"mqtt\"}",
           DEVICE_ID, netBootId(), static_cast<unsigned long>(seq), static_cast<unsigned long>(millis()),
           event, uidText, weightText, deltaText, matchText, stable ? "true" : "false",
           calibrated ? "true" : "false", tared ? "true" : "false", hxOnline ? "true" : "false");
  Serial.println(json);
  // Snapshot rutin tidak diantrekan saat broker putus dan dikirim QoS 0.
  const bool routine = strcmp(event, "TELEMETRY") == 0 || strcmp(event, "STATUS") == 0 ||
                       strcmp(event, "PONG") == 0;
  netPublishEvent(json, seq, !routine, routine ? 0 : 1);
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
      sendToServer("HX711_TIMEOUT", pending.active ? pending.uid : nullptr);
      pending.active = false;
      removalWait.active = false;  // Gangguan sensor membatalkan WAIT_TAG tanpa event lain.
      Serial.println("[HX711] Tidak ada sampel baru. Cek kabel; "
                     "setelah pulih, kosongkan platform dan TARE ulang.");
      abortCalWizard("HX711 tidak mengirim sampel", false);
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
      sendToServer("HX711_SATURATION", pending.active ? pending.uid : nullptr);
      Serial.printf("[HX711] SATURASI (raw=%ld). Cek wiring A+/A-/E+/E-/GND dan beban; "
                    "setelah pulih, TARE ulang.\n", raw);
    }
    hxSaturated = true;
    pending.active = false;
    removalWait.active = false;
    abortCalWizard("HX711 saturasi", false);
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

void cartAdd(const char *uid, float addedG) {
  for (uint8_t i = 0; i < cartCount && uid[0] != '\0'; ++i) {
    if (strcmp(cartItems[i].uid, uid) == 0) {
      cartItems[i].addedG = addedG;
      Serial.printf("[KERANJANG] UID=%s sudah ada di daftar; berat diperbarui.\n", uid);
      return;
    }
  }
  if (cartCount >= CART_MAX) {
    Serial.printf("[KERANJANG] Daftar penuh (%u barang); UID=%s tidak disimpan, "
                  "keluarnya tanpa scan tidak dapat dicocokkan.\n",
                  static_cast<unsigned int>(CART_MAX), uid);
    return;
  }
  strcpy(cartItems[cartCount].uid, uid);
  cartItems[cartCount].addedG = addedG;
  ++cartCount;
}

void cartRemove(const char *uid) {
  char key[21];
  strcpy(key, uid);  // uid bisa menunjuk ke entri yang akan digeser.
  for (uint8_t i = 0; i < cartCount; ++i) {
    if (strcmp(cartItems[i].uid, key) != 0) continue;
    for (uint8_t j = i + 1; j < cartCount; ++j) cartItems[j - 1] = cartItems[j];
    --cartCount;
    return;
  }
  Serial.printf("[KERANJANG] UID=%s tidak ada di daftar barang.\n", key);
}

void cartClear(const char *reason) {
  if (cartCount == 0) return;
  logLine("[KERANJANG] %s; daftar barang dikosongkan (%u barang).", reason,
          static_cast<unsigned int>(cartCount));
  cartCount = 0;
}

void printCart() {
  char line[240];
  int n = snprintf(line, sizeof(line), "[KERANJANG] %u barang", static_cast<unsigned int>(cartCount));
  for (uint8_t i = 0; i < cartCount && n > 0 && n < static_cast<int>(sizeof(line)); ++i) {
    n += snprintf(line + n, sizeof(line) - n, "%s%s %.1f g", i == 0 ? ": " : ", ",
                  cartItems[i].uid[0] ? cartItems[i].uid : "tanpa-tag", cartItems[i].addedG);
  }
  logLine("%s", line);
}

float matchTolerance(float addedG) { return fmaxf(MATCH_TOLERANCE_G, MATCH_TOLERANCE_PCT * fabsf(addedG)); }

// Indeks barang yang berat masuknya cocok dengan penurunan deltaG (negatif).
uint8_t findCandidates(float deltaG, uint8_t *out) {
  uint8_t count = 0;
  for (uint8_t i = 0; i < cartCount; ++i) {
    if (fabsf(-deltaG - cartItems[i].addedG) <= matchTolerance(cartItems[i].addedG)) out[count++] = i;
  }
  return count;
}

const char *matchLabel(const char *match) {
  if (strcmp(match, "weight") == 0) return "berat cocok";
  if (strcmp(match, "scan_after") == 0) return "scan setelah angkat";
  if (strcmp(match, "empty") == 0) return "platform kosong";
  return "scan sebelum angkat";
}

void sendItemRemoved(const char *uid, float deltaG, const char *match) {
  Serial.printf("\n*** [ITEM_REMOVED] UID=%s | berkurang=%.3f kg | %s | total=%.3f kg ***\n",
                uid, -deltaG / 1000.0, matchLabel(match), weightG / 1000.0);
  sendToServer("ITEM_REMOVED", uid, true, deltaG, match);
  cartRemove(uid);
}

// Hapus satu entri beban tanpa tag dari indeks kandidat (bila ada). true bila terhapus.
bool removeLooseCandidate(const uint8_t *indices, uint8_t count) {
  for (uint8_t i = 0; i < count; ++i) {
    const uint8_t k = indices[i];
    if (cartItems[k].uid[0] != '\0') continue;
    for (uint8_t j = k + 1; j < cartCount; ++j) cartItems[j - 1] = cartItems[j];
    --cartCount;
    return true;
  }
  return false;
}

void closeRemovalWaitUnpaired() {
  removalWait.active = false;
  // Penurunan tanpa pasangan: bila salah satu kandidat adalah beban tanpa tag, anggap itu yang keluar.
  removeLooseCandidate(removalWait.candidates, removalWait.candidateCount);
  sendToServer("WEIGHT_CHANGED_UNPAIRED", nullptr, true, removalWait.dropG);
}

// Kenaikan berat tanpa scan: barang yang baru keluar lalu dimasukkan lagi setelah scan konfirmasi
// menjadi ITEM_ADDED; selain itu UNPAIRED dan dicatat sebagai beban tanpa tag.
void handleRise(float deltaG) {
  if (reAdd.active && static_cast<uint32_t>(millis() - reAdd.atMs) < TAG_TIMEOUT_MS &&
      fabsf(deltaG - reAdd.weightG) <= matchTolerance(reAdd.weightG)) {
    reAdd.active = false;
    Serial.printf("\n*** [ITEM_ADDED] UID=%s | bertambah=%.3f kg | total=%.3f kg (dimasukkan lagi) ***\n",
                  reAdd.uid, deltaG / 1000.0, weightG / 1000.0);
    sendToServer("ITEM_ADDED", reAdd.uid, true, deltaG, "scan_before");
    cartAdd(reAdd.uid, deltaG);
    return;
  }
  sendToServer("WEIGHT_CHANGED_UNPAIRED", nullptr, true, deltaG);
  cartAdd(LOOSE_UID, deltaG);
}

// Platform kosong padahal daftar masih berisi: barang itu sudah keluar tanpa dicocokkan.
// Konsumen menerima ITEM_REMOVED match "empty" agar keranjang tidak menyisakan barang.
void sweepEmptyPlatform() {
  uint8_t removed = 0;
  while (cartCount > 0) {
    const CartItem item = cartItems[cartCount - 1];
    if (item.uid[0] == '\0') {
      --cartCount;
      continue;
    }
    sendItemRemoved(item.uid, -item.addedG, "empty");
    ++removed;
  }
  logLine("[KERANJANG] Platform kosong; daftar barang dikosongkan (%u barang dikeluarkan).",
          static_cast<unsigned int>(removed));
}

// Berat turun tanpa scan: satu kandidat = keluar otomatis, beberapa = minta scan, nol = unpaired.
void handleDrop(float deltaG) {
  uint8_t found[CART_MAX];
  const uint8_t count = findCandidates(deltaG, found);
  if (count == 1 && cartItems[found[0]].uid[0] == '\0') {
    // Yang cocok hanya beban tanpa tag: tetap tanpa pasangan, entri itu dihapus.
    removeLooseCandidate(found, count);
    sendToServer("WEIGHT_CHANGED_UNPAIRED", nullptr, true, deltaG);
  } else if (count == 1) {
    char uid[21];
    strcpy(uid, cartItems[found[0]].uid);
    recentAuto.weightG = cartItems[found[0]].addedG;
    sendItemRemoved(uid, deltaG, "weight");
    recentAuto.active = true;
    strcpy(recentAuto.uid, uid);
    recentAuto.atMs = millis();
  } else if (count >= 2) {
    removalWait.active = true;
    removalWait.dropG = deltaG;
    removalWait.startedMs = millis();
    removalWait.candidateCount = count;
    memcpy(removalWait.candidates, found, count);
    sendToServer("REMOVAL_SCAN_NEEDED", nullptr, true, deltaG);
    Serial.printf("[RFID] Berat turun %.1f g; cocok dengan %u barang:", -deltaG,
                  static_cast<unsigned int>(count));
    for (uint8_t i = 0; i < count; ++i) {
      const CartItem &item = cartItems[found[i]];
      Serial.printf(" %s (%.1f g)", item.uid[0] ? item.uid : "tanpa-tag", item.addedG);
    }
    Serial.println(". Scan barang yang barusan diangkat dalam 10 detik.");
  } else {
    sendToServer("WEIGHT_CHANGED_UNPAIRED", nullptr, true, deltaG);
  }
}

// WAIT_TAG menerima scan. true = scan sudah dipakai (barang kandidat keluar).
bool handleRemovalScan(const char *uid) {
  for (uint8_t i = 0; i < removalWait.candidateCount; ++i) {
    if (strcmp(cartItems[removalWait.candidates[i]].uid, uid) != 0) continue;
    removalWait.active = false;
    sendItemRemoved(uid, removalWait.dropG, "scan_after");
    return true;
  }
  Serial.printf("[RFID] UID=%s tidak cocok dengan berat yang turun; penurunan dicatat tanpa pasangan.\n",
                uid);
  closeRemovalWaitUnpaired();
  return false;
}

// Scan UID yang baru keluar lewat berat cocok, dalam 10 detik, dianggap konfirmasi (sekali).
bool isConfirmScan(const char *uid, uint32_t now) {
  if (!recentAuto.active) return false;
  if (static_cast<uint32_t>(now - recentAuto.atMs) >= TAG_TIMEOUT_MS) {
    recentAuto.active = false;
    return false;
  }
  if (strcmp(uid, recentAuto.uid) != 0) return false;
  recentAuto.active = false;
  reAdd = recentAuto;  // Bila barang ini dimasukkan lagi, kenaikannya dipasangkan dengan scan ini.
  reAdd.active = true;
  reAdd.atMs = now;
  return true;
}

void serviceWeightEvents() {
  if (calWizardActive()) return;  // Wizard memegang timbangan: tanpa event berat dan koreksi drift.
  const uint32_t now = millis();
  if (pending.active &&
      static_cast<uint32_t>(now - pending.scannedAtMs) >= TAG_TIMEOUT_MS) {
    sendToServer("TAG_TIMEOUT", pending.uid);
    pending.active = false;
    Serial.println("[RFID] Waktu habis; tidak ada perubahan berat stabil yang cocok.");
  }
  if (removalWait.active &&
      static_cast<uint32_t>(now - removalWait.startedMs) >= TAG_TIMEOUT_MS) {
    Serial.println("[RFID] Waktu habis; barang yang diangkat tidak discan.");
    closeRemovalWaitUnpaired();
  }
  if (!weightAvailable() || !stable) return;
  if (!baselineValid) {
    baselineG = weightG;
    baselineValid = true;
    playPattern(PATTERN_READY);
    Serial.println("[SISTEM] Berat acuan siap. Scan satu tag, lalu ubah beban.");
    return;
  }
  if (calLoadOnPlatform && !pending.active) {
    // Beban acuan diangkat tanpa alarm; selesai saat platform kembali kosong.
    baselineG = weightG;
    if (fabs(weightG) < CHANGE_THRESHOLD_G) calLoadOnPlatform = false;
    return;
  }

  const float reference = pending.active ? pending.referenceG : baselineG;
  const float delta = weightG - reference;
  if (fabs(delta) < CHANGE_THRESHOLD_G) {
    if (!pending.active && !removalWait.active) {
      trackDrift();
      // Platform kosong berarti tidak ada barang: tambal selisih dengan keranjang konsumen.
      if (cartCount > 0 && fabs(weightG) < CHANGE_THRESHOLD_G) sweepEmptyPlatform();
    }
    return;
  }

  if (pending.active) {
    if (delta > 0) {
      Serial.printf("\n*** [ITEM_ADDED] UID=%s | bertambah=%.3f kg | total=%.3f kg ***\n",
                    pending.uid, delta / 1000.0, weightG / 1000.0);
      sendToServer("ITEM_ADDED", pending.uid, true, delta, "scan_before");
      cartAdd(pending.uid, delta);
    } else {
      sendItemRemoved(pending.uid, delta, "scan_before");
    }
    pending.active = false;
  } else {
    // Perubahan baru menutup penurunan sebelumnya yang belum discan.
    if (removalWait.active) closeRemovalWaitUnpaired();
    if (delta < 0) handleDrop(delta);
    else handleRise(delta);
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
  if (rfidOnline && !ok) sendToServer("RFID_OFFLINE");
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
      sendToServer("RFID_OFFLINE");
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
  Serial.println();
  logLine("*** [RFID TERBACA] UID=%s ***", uid);

  // Validasi sebelum RFID_BUSY/RFID_SCAN: UID tidak valid tidak pernah dipasangkan dengan berat.
  if (problem != nullptr) {
    sendToServer("RFID_INVALID", uid);
    Serial.printf("[RFID] UID ditolak: %s.\n", problem);
    return;
  }

  // WAIT_TAG: scan kandidat mengeluarkan barang; UID lain menutup penurunan lalu diproses biasa.
  if (removalWait.active && handleRemovalScan(uid)) return;
  if (!pending.active && isConfirmScan(uid, now)) {
    Serial.printf("[RFID] UID=%s sudah keluar (berat cocok); scan dianggap konfirmasi.\n", uid);
    playPattern(PATTERN_READY);
    return;
  }

  if (pending.active) {
    sendToServer("RFID_BUSY", uid);
    Serial.println("[RFID] Selesaikan scan sebelumnya; tag baru tidak menggantinya.");
    return;
  }
  if (!weightAvailable() || !stable || !baselineValid) {
    sendToServer("RFID_SCAN_UNVERIFIED", uid);
    Serial.println("[RFID] UID terbaca. Tunggu kalibrasi, TARE, dan berat stabil; "
                   "angkat tag lalu scan ulang.");
    return;
  }
  strcpy(pending.uid, uid);
  pending.referenceG = weightG;
  pending.scannedAtMs = now;
  pending.active = true;
  sendToServer("RFID_SCAN", uid);
  Serial.println("[RFID] Masukkan/keluarkan barang dalam 10 detik; satu barang saja.");
}

void printHelp() {
  Serial.println("Perintah (huruf besar/kecil sama): H bantuan | S status | T tare | "
                 "C kalibrasi | X batal | R cek RFID");
  Serial.println("Alias: HELP, STATUS, TARE, RFID; CAL <gram> = kalibrasi cara lama (T dulu saat kosong).");
  Serial.println("RX simulasi ESP utama: RX PING | RX S | RX T");
  Serial.println("Jaringan: NET status; Wi-Fi dan akun broker diisi dari Pengaturan dashboard (WIFI/MQTT, hex).");
  Serial.println("Kalibrasi C: kosongkan platform, tunggu tik; taruh beban acuan, tunggu 2 tik; "
                 "ketik massanya dalam gram.");
  Serial.println("Tombol GPIO25: klik = TARE (platform kosong); tahan 2 detik = kalibrasi C.");
  Serial.println("Barang masuk: scan lalu taruh. Barang keluar: angkat saja; bila berbunyi 2 bip "
                 "(berat cocok dengan beberapa barang), scan barang yang diangkat.");
  Serial.println("Tampilan berat dalam kg; massa kalibrasi dan field JSON weight_g/delta_g dalam gram.");
  Serial.println("Faktor disimpan jika NVS berhasil. Setelah restart cukup T saat platform kosong.");
}

// Dipakai perintah TARE (Serial dan RX) serta tombol GPIO25; syaratnya sama.
bool tryTare() {
  if (pending.active || removalWait.active || !hxOnline || sampleCount != WINDOW_SIZE ||
      (calibrated && rawRange / fabs(scaleFactor) > STABLE_BAND_G)) {
    Serial.println("\n*** [TARE DITOLAK] Tunggu sampel penuh, berat diam, "
                   "dan scan selesai. ***");
    return false;
  }
  rawOffset = rawMean;
  tared = true;
  calLoadOnPlatform = false;  // TARE menyatakan platform kosong.
  cartClear("TARE");
  resetWindow();
  Serial.printf("\n*** [TARE OK] Offset=%.0f counts. Tunggu pembacaan stabil lagi. ***\n", rawOffset);
  sendToServer("TARE_OK");
  return true;
}

// Angka utuh dan finite, misalnya "207" atau "250.5".
bool parseNumber(const char *text, float &value) {
  char *end = nullptr;
  value = strtof(text, &end);
  return end != text && *end == '\0' && isfinite(value);
}

// Dipakai CAL <gram> dan wizard. Nilai negatif juga sah, sesuai arah sinyal.
void applyCalibration(float factor) {
  scaleFactor = factor;
  calibrated = true;
  calLoadOnPlatform = true;  // Beban acuan masih di platform sampai diangkat.
  bool saved = false;
  if (preferencesReady) {
    saved = preferences.putFloat("factor", scaleFactor) == sizeof(float);
  }
  resetWindow();
  Serial.println();
  logLine("*** [CAL OK] Faktor=%.6f counts/g; tersimpan=%s ***", scaleFactor, saved ? "ya" : "tidak (RAM saja)");
  sendToServer("CALIBRATION_OK");
}

// Kalibrasi cara lama: CAL <gram> setelah TARE di platform kosong.
void calibrateKnownMass(const char *massText) {
  float knownMassG = 0.0f;
  if (!parseNumber(massText, knownMassG) || knownMassG <= 0 || !hxOnline ||
      sampleCount != WINDOW_SIZE || !tared || pending.active || removalWait.active) {
    Serial.println("\n*** [CAL DITOLAK] Ketik C untuk kalibrasi terpandu, atau T saat platform "
                   "kosong, taruh beban, tunggu diam, lalu CAL <gram>. ***");
    return;
  }
  const float candidate = static_cast<float>((rawMean - rawOffset) / knownMassG);
  if (fabs(rawMean - rawOffset) <= fmax(10.0, rawRange * 10.0) ||
      !isfinite(candidate) || fabs(candidate) < 0.000001f ||
      rawRange / fabs(candidate) > STABLE_BAND_G) {
    Serial.println("\n*** [CAL DITOLAK] Beban belum stabil atau selisih raw tidak valid. ***");
    return;
  }
  applyCalibration(candidate);
}

// Jendela wizard diam: pakai faktor lama bila ada, selain itu ambang counts.
bool calWindowQuiet() {
  if (!hxOnline || hxSaturated || sampleCount != WINDOW_SIZE) return false;
  if (calibrated) return rawRange / fabs(scaleFactor) <= STABLE_BAND_G;
  return rawRange <= CAL_RAW_QUIET_COUNTS;
}

// true bila kondisi terpenuhi tanpa putus selama STABLE_HOLD_MS.
bool calConditionHeld(bool condition) {
  const uint32_t now = millis();
  if (!condition) {
    cal.quietTimerRunning = false;
    return false;
  }
  if (!cal.quietTimerRunning) {
    cal.quietTimerRunning = true;
    cal.quietSinceMs = now;
  }
  return static_cast<uint32_t>(now - cal.quietSinceMs) >= STABLE_HOLD_MS;
}

void calEnterStep(CalStep step) {
  cal.step = step;
  cal.stepStartedMs = millis();
  cal.quietTimerRunning = false;
}

// Dipakai perintah C dan tombol tahan 2 detik. Ditolak: pola peringatan tanpa event.
bool startCalWizard() {
  if (pending.active || removalWait.active || !hxOnline || hxSaturated || sampleCount != WINDOW_SIZE) {
    // logLine: alasan penolakan juga terlihat di dashboard daring (wizard dapat dimulai dari topik cmd).
    logLine("[CAL DITOLAK] Wizard belum bisa dimulai: tunggu sampel penuh, HX711 terbaca, dan scan selesai.");
    playPattern(PATTERN_WARNING);
    return false;
  }
  cal.savedOffset = rawOffset;
  cal.savedTared = tared;
  tared = false;  // Berat tidak valid selama wizard; nol baru diambil di langkah 1.
  calLoadOnPlatform = false;
  stable = false;
  stabilityTimerRunning = false;
  baselineValid = false;
  calEnterStep(CAL_EMPTY);
  Serial.println("\n*** [CAL] Langkah 1/3: kosongkan platform, lepas tangan, tunggu diam. "
                 "X = batal. ***");
  sendToServer("CAL_STARTED");
  return true;
}

// restore = true: offset dan status TARE lama dipulihkan (X, timeout, faktor tidak valid).
// Gangguan HX711 tidak memulihkan TARE karena sensor memang perlu nol ulang.
void abortCalWizard(const char *reason, bool restore) {
  if (!calWizardActive()) return;
  cal.step = CAL_IDLE;
  if (restore) {
    rawOffset = cal.savedOffset;
    tared = cal.savedTared;
    calLoadOnPlatform = true;  // Beban acuan mungkin masih di platform.
    if (calibrated && tared && sampleCount > 0) {
      weightG = static_cast<float>((rawMean - rawOffset) / scaleFactor);
    }
  }
  stable = false;
  stabilityTimerRunning = false;
  baselineValid = false;  // Berat acuan disusun ulang tanpa event.
  Serial.printf("\n*** [CAL] Dibatalkan: %s. Faktor lama tetap dipakai. ***\n", reason);
  sendToServer("CAL_ABORTED");
}

void handleCalMass(const char *text) {
  float massG = 0.0f;
  if (!parseNumber(text, massG) || massG < CAL_MIN_MASS_G) {
    // logLine: juga terlihat di dashboard daring lewat topik log.
    logLine("[CAL] Massa tidak valid: %s. Ketik massa beban acuan dalam gram (minimal %.0f g), contoh: 500", text,
            CAL_MIN_MASS_G);
    playPattern(PATTERN_WARNING);
    return;
  }
  const float candidate = static_cast<float>((cal.loadRaw - cal.zeroRaw) / massG);
  if (!isfinite(candidate) || fabs(candidate) < 0.000001f ||
      cal.loadRange / fabs(candidate) > STABLE_BAND_G) {
    abortCalWizard("faktor hasil hitung tidak valid (beban kurang diam atau massa keliru)", true);
    return;
  }
  cal.step = CAL_IDLE;
  rawOffset = cal.zeroRaw;  // Nol dari langkah 1: tidak perlu TARE ulang.
  tared = true;
  applyCalibration(candidate);
}

// Langkah otomatis wizard; dipanggil setiap loop setelah serviceHx711().
void serviceCalWizard() {
  if (!calWizardActive()) return;
  if (static_cast<uint32_t>(millis() - cal.stepStartedMs) >= CAL_STEP_TIMEOUT_MS) {
    abortCalWizard("tidak ada kemajuan selama 60 detik", true);
    return;
  }
  if (cal.step == CAL_EMPTY) {
    if (!calConditionHeld(calWindowQuiet())) return;
    cal.zeroRaw = rawMean;
    calEnterStep(CAL_LOAD);
    Serial.printf("\n*** [CAL] Langkah 2/3: nol=%.0f counts. Taruh beban acuan, lepas tangan, "
                  "tunggu diam. ***\n", cal.zeroRaw);
    sendToServer("CAL_ZERO_OK");
    cartClear("Nol wizard kalibrasi");
  } else if (cal.step == CAL_LOAD) {
    const bool loaded = fabs(rawMean - cal.zeroRaw) >= fmax(10.0 * rawRange, CAL_LOAD_MIN_COUNTS);
    if (!calConditionHeld(loaded && calWindowQuiet())) return;
    cal.loadRaw = rawMean;
    cal.loadRange = rawRange;
    calEnterStep(CAL_MASS);
    Serial.printf("\n*** [CAL] Langkah 3/3: beban=%.0f counts. Ketik massa beban acuan "
                  "dalam gram, contoh: 500 ***\n", cal.loadRaw);
    sendToServer("CAL_LOAD_OK");
  }
}

// Klik pendek (dilepas sebelum CAL_HOLD_MS) = TARE saat dilepas.
// Tahan CAL_HOLD_MS = mulai wizard selagi masih ditekan. Selama wizard tombol diabaikan.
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
    if (buttonPressed) {
      buttonPressedSinceMs = buttonChangedMs;
      buttonPressHandled = calWizardActive();
    } else if (!buttonPressHandled && !calWizardActive()) {
      Serial.println("[TOMBOL] Klik pendek: TARE.");
      if (!tryTare()) playPattern(PATTERN_WARNING);
    }
    return;
  }
  if (!buttonPressed || buttonPressHandled ||
      static_cast<uint32_t>(now - buttonPressedSinceMs) < CAL_HOLD_MS) return;
  buttonPressHandled = true;
  if (calWizardActive()) return;
  Serial.println("[TOMBOL] Tahan 2 detik: mulai kalibrasi.");
  startCalWizard();
}

// command sudah dipangkas dan berhuruf besar (serviceSerial).
void handleCommand(char *command, bool fromServer) {
  // fromServer: topik MQTT cmd atau RX. Sejak 14 Des 2026 wizard C/X/massa dan WIFI/NET juga diterima
  // (dashboard daring); H, R, CAL <gram>, dan MQTT tetap hanya dari Serial lokal.
  if (netHandleCommand(command, fromServer)) return;
  const auto is = [command](const char *name) { return strcmp(command, name) == 0; };
  const bool isTare = is("T") || is("TARE");
  const bool isWizard = is("C");
  const bool isOldCal = strncmp(command, "CAL ", 4) == 0;
  if (is("S") || is("STATUS") || is("GET_STATUS")) {
    sendToServer("STATUS");
    printCart();
  } else if (is("PING")) {
    sendToServer("PONG");
  } else if ((is("H") || is("HELP")) && !fromServer) {
    printHelp();
  } else if ((is("R") || is("RFID")) && !fromServer) {
    reinitRfid();  // Inisialisasi ulang dan cetak hasil validasi reader.
  } else if (is("X")) {
    if (calWizardActive()) abortCalWizard("dibatalkan dengan X", true);
    else logLine("[CAL] Tidak ada wizard kalibrasi yang berjalan.");
  } else if (isOldCal && fromServer) {
    logLine("[CMD] CAL <gram> hanya dari Serial lokal; dari jaringan pakai wizard C");
  } else if (calWizardActive() && (isTare || isWizard || isOldCal)) {
    logLine("[CAL] Wizard berjalan; ketik massa pada langkah 3 atau X untuk batal.");
  } else if (isTare) {
    tryTare();
  } else if (isWizard) {
    startCalWizard();
  } else if (isOldCal) {
    calibrateKnownMass(command + 4);
  } else if (calWizardActive() && cal.step == CAL_MASS) {
    handleCalMass(command);
  } else {
    float ignored = 0.0f;
    if (calWizardActive() && parseNumber(command, ignored)) {
      logLine("[CAL] Massa baru diminta pada langkah 3; tunggu tik dan 2 tik dulu.");
    } else if (fromServer) {
      logLine("[CMD] Perintah tidak dikenal atau hanya dari Serial lokal: %s", command);
    } else {
      Serial.println("[CMD] Perintah tidak dikenal. Ketik H.");
    }
  }
}

// Perintah dari topik MQTT cmd. Aturannya sama dengan RX di Serial (lihat handleCommand).
void onNetCommand(char *command) { handleCommand(command, true); }

// RX <perintah> di Serial meniru perintah dari jaringan (topik cmd) untuk pengujian tanpa broker.
void receiveFromServerPlaceholder(char *command) {
  char shown[256];
  netRedactCommand(command, shown, sizeof(shown));
  Serial.printf("[RX-SIMULASI] Perintah ESP utama: %s (input Serial Monitor).\n", shown);
  handleCommand(command, true);
}

void serviceSerial() {
  static char buffer[256] = {};  // Perintah WIFI/MQTT berisi argumen hex panjang.
  static uint16_t length = 0;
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
        // Huruf kecil diterima: t = T, rx t = RX T.
        for (char *p = command; *p; ++p) *p = static_cast<char>(toupper(static_cast<unsigned char>(*p)));
        if (strncmp(command, "RX ", 3) == 0) {
          char *serverCommand = command + 3;
          while (*serverCommand && isspace(static_cast<unsigned char>(*serverCommand))) ++serverCommand;
          receiveFromServerPlaceholder(serverCommand);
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
    char head[48], weightPart[64];
    if (sampleCount > 0) {
      snprintf(head, sizeof(head), "raw=%.0f, sampel=%u/%u", rawMean,
               static_cast<unsigned int>(sampleCount), static_cast<unsigned int>(WINDOW_SIZE));
    } else {
      snprintf(head, sizeof(head), "menunggu sampel");
    }
    if (weightAvailable()) {
      snprintf(weightPart, sizeof(weightPart), "berat=%.3f kg, noise_pp=%.3f kg",
               weightG / 1000.0, rawRange / fabs(scaleFactor) / 1000.0);
    } else {
      snprintf(weightPart, sizeof(weightPart), "berat=belum valid");
    }
    // Juga dikirim ke topik MQTT log agar dashboard lewat bridge --mqtt mendapat grafik raw/noise.
    logLine("[SENSOR] %s, %s, stabil=%s, scan_pending=%s", head, weightPart, stable ? "ya" : "tidak",
            pending.active ? "ya" : "tidak");
  }
  if (static_cast<uint32_t>(now - lastTxMs) >= TX_INTERVAL_MS) {
    lastTxMs = now;
    sendToServer("TELEMETRY");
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
  Serial.println("TX: Serial + MQTT lewat Wi-Fi. RX: topik MQTT cmd, atau RX ... di Serial (simulasi).");
  netSetup(DEVICE_ID);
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
  serviceCalWizard();     // Wizard kalibrasi memakai jendela sampel terbaru.
  serviceWeightEvents();  // Laporkan perubahan lama sebelum menerima scan baru.
  serviceSerial();
  netService(onNetCommand);
  serviceTareButton();
  serviceRfidHealth();
  serviceRfid();
  servicePeriodicOutput();
  delay(2);
}
