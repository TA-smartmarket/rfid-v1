#include "../../src/main.cpp"
#include "../../src/net.cpp"
#include <iostream>
#include <limits>
#include <vector>

void command(const std::string &text) {
  for (char c : text + "\n") Serial.input.push_back(c);
  while (Serial.available()) serviceSerial();
}
void samples(long raw, int n = 25) {
  for (int i = 0; i < n; ++i) {
    nowMs += 100;
    scale.readings.push_back(raw);
    serviceIndicators(); // Urutan sama dengan loop().
    serviceHx711();
    serviceCalWizard();
    serviceWeightEvents();
  }
}
void scan(byte value, byte length = 4) {
  nowMs += RFID_POLL_MS;
  rfid.uid.size = length;
  for (byte i = 0; i < length; ++i) rfid.uid.uidByte[i] = value + i;
  rfid.present = true;
  serviceRfid();
}
void scanBytes(std::initializer_list<byte> bytes) {
  nowMs += RFID_POLL_MS;
  rfid.uid.size = static_cast<byte>(bytes.size());
  byte i = 0;
  for (byte b : bytes) rfid.uid.uidByte[i++] = b;
  rfid.present = true;
  serviceRfid();
}
void health() {
  nowMs += RFID_HEALTH_MS;
  serviceRfidHealth();
}
bool event(const char *name) {
  return Serial.output.find(std::string("\"event\":\"") + name + "\"") != std::string::npos;
}
int eventCount(const char *name) {
  const std::string key = std::string("\"event\":\"") + name + "\"";
  int count = 0;
  for (size_t at = Serial.output.find(key); at != std::string::npos;
       at = Serial.output.find(key, at + 1)) ++count;
  return count;
}
bool printed(const char *text) { return Serial.output.find(text) != std::string::npos; }
// Event a dicetak sebelum event b.
bool eventBefore(const char *a, const char *b) {
  const size_t at = Serial.output.find(std::string("\"event\":\"") + a + "\"");
  const size_t bt = Serial.output.find(std::string("\"event\":\"") + b + "\"");
  return at != std::string::npos && bt != std::string::npos && at < bt;
}
// Wizard C sampai langkah 3: platform kosong di emptyRaw, beban acuan di loadedRaw.
void wizardToMassStep(long emptyRaw, long loadedRaw) {
  command("C");
  assert(cal.step == CAL_EMPTY);
  samples(emptyRaw);
  assert(cal.step == CAL_LOAD);
  samples(loadedRaw);
  assert(cal.step == CAL_MASS);
}
bool ledHigh() { return pinLevels[LED_PIN] == HIGH; }
bool buzzing() { return toneFrequency != 0; }
struct Trace { std::vector<uint32_t> buzzer, led; };
// serviceIndicators tiap 10 ms. Mencatat lama setiap pulsa nyala yang selesai;
// pulsa yang sudah menyala saat trace dimulai diukur sejak awal trace.
Trace runIndicators(uint32_t durationMs) {
  Trace trace;
  bool buzzerWas = buzzing(), ledWas = ledHigh();
  uint32_t buzzerSince = nowMs, ledSince = nowMs;
  for (uint32_t elapsed = 0; elapsed < durationMs; elapsed += 10) {
    nowMs += 10;
    serviceIndicators();
    if (buzzing() != buzzerWas) {
      if (buzzerWas) trace.buzzer.push_back(nowMs - buzzerSince);
      buzzerSince = nowMs;
      buzzerWas = buzzing();
    }
    if (ledHigh() != ledWas) {
      if (ledWas) trace.led.push_back(nowMs - ledSince);
      ledSince = nowMs;
      ledWas = ledHigh();
    }
  }
  return trace;
}
// Tombol TARE ditekan/dilepas, serviceTareButton tiap 10 ms.
void holdButton(bool pressed, uint32_t durationMs) {
  pinDrivenLow[TARE_BUTTON_PIN] = pressed;
  for (uint32_t elapsed = 0; elapsed < durationMs; elapsed += 10) {
    nowMs += 10;
    serviceTareButton();
  }
}
// Saat sistem siap, LED mengikuti buzzer persis selama pola berjalan.
void expectPattern(const char *eventName, const std::vector<uint32_t> &pulses) {
  sendToServer(eventName);
  const Trace trace = runIndicators(2500);
  assert(trace.buzzer == pulses && trace.led == pulses);
  assert(!buzzing() && !ledHigh());
}
// Berat total di platform (gram) setelah calibrate(): TARE di raw 200000, faktor -320 counts/g.
long rawFor(float grams) { return 200000 - lround(grams * 320.0f); }
void setWeight(float grams, int n = 25) { samples(rawFor(grams), n); }
// Scan tag lalu taruh barang sampai berat total menjadi totalG.
void addItem(byte tag, float totalG) {
  scan(tag);
  setWeight(totalG);
}
// Baris payload pertama dengan event dan uid tertentu (uid nullptr = null); "" bila tidak ada.
std::string payloadFor(const char *eventName, const char *uid) {
  const std::string key = std::string("\"event\":\"") + eventName + "\",\"uid\":" +
                          (uid ? std::string("\"") + uid + "\"" : std::string("null"));
  const size_t at = Serial.output.find(key);
  if (at == std::string::npos) return "";
  const size_t lineStart = Serial.output.rfind('\n', at);
  const size_t begin = lineStart == std::string::npos ? 0 : lineStart + 1;
  return Serial.output.substr(begin, Serial.output.find('\n', at) - begin);
}
bool has(const std::string &text, const char *part) { return text.find(part) != std::string::npos; }
// Dua barang 85 g (10111213) dan 95 g (20212223), lalu 85 g diangkat: dua kandidat.
void ambiguousDrop() {
  addItem(0x10, 85);
  addItem(0x20, 180);
  assert(cartCount == 2);
  Serial.output.clear();
  setWeight(95);
  assert(removalWait.active && event("REMOVAL_SCAN_NEEDED"));
}

// ---------- Wi-Fi + MQTT ----------
const std::string T_EVENT = "smartmarket/trolley/TROLLEY_SENSOR_01/event";
const std::string T_LOG = "smartmarket/trolley/TROLLEY_SENSOR_01/log";
const std::string T_STATUS = "smartmarket/trolley/TROLLEY_SENSOR_01/status";
const std::string T_CMD = "smartmarket/trolley/TROLLEY_SENSOR_01/cmd";
std::string hex(const std::string &s) {
  std::string out;
  char b[3];
  for (unsigned char c : s) { snprintf(b, sizeof(b), "%02X", c); out += b; }
  return out;
}
void net() { netService(onNetCommand); }
void mqttFire(esp_mqtt_event_id_t id, int msgId = 0, std::string topic = "", std::string data = "") {
  esp_mqtt_event_t e = {};
  e.event_id = id; e.client = &mqtt.client; e.msg_id = msgId;
  topic += '\0'; data += '\0';
  e.topic = &topic[0]; e.topic_len = static_cast<int>(topic.size() - 1);
  e.data = &data[0]; e.data_len = static_cast<int>(data.size() - 1);
  mqtt.handler(nullptr, "MQTT_EVENTS", id, &e);
}
// Wi-Fi "HP" dan akun broker tersimpan, Wi-Fi tersambung, broker CONNECTED.
void connectAll() {
  command("WIFI ADD " + hex("HP") + " " + hex("pw12345678"));
  command("MQTT USER " + hex("market") + " " + hex("sandi"));
  WiFi.nets = {{"Tetangga", -40}, {"HP", -55}};
  net();
  net();
  WiFi.st = WL_CONNECTED;
  net();
  mqttFire(MQTT_EVENT_CONNECTED);
  net();
}
std::vector<MqttPub> pubsOn(const std::string &topic) {
  std::vector<MqttPub> out;
  for (const MqttPub &p : mqtt.pubs) if (p.topic == topic) out.push_back(p);
  return out;
}
long seqOf(const std::string &json) { return std::stol(json.substr(json.find("\"seq\":") + 6)); }

void calibrate() {
  samples(200000);
  command("TARE");
  assert(tared);
  samples(144320); // 174 g with a negative factor of -320 counts/g.
  command("CAL 174");
  assert(calibrated && fabs(scaleFactor + 320) < 0.001);
  assert(preferences.stored == scaleFactor);
  samples(200000);
  command("TARE");
  samples(200000);
  assert(weightAvailable() && stable && baselineValid);
  runIndicators(100); // Tuntaskan "tik" sistem siap.
  toneCalls = 0;
}

int main(int argc, char **argv) {
  assert(argc == 2);
  const std::string scenario = argv[1];
  if (scenario == "restart") preferences.stored = -320;
  if (scenario == "rfid_offline") rfid.version = 0xFF;
  if (scenario == "buzzer_failure") ledcSetupOk = false;
  setup();
  if (scenario == "net_unconfigured") {
    assert(printed("boot_id=1A2B3C4D") && printed("[WIFI] Belum ada jaringan tersimpan"));
    net();
    assert(WiFi.scans == 0 && !mqtt.inited);
    sendToServer("STATUS");
    assert(printed("\"boot_id\":\"1A2B3C4D\"") && mqtt.pubs.empty());
    return 0;
  }
  if (scenario == "startup") {
    assert(!weightAvailable());
    command("TARE");
    command("CAL 174");
    assert(!tared && !calibrated);
    scan(1, 10);
    assert(event("RFID_SCAN_UNVERIFIED") && !pending.active);
    assert(Serial.output.find("0102030405060708090A") != std::string::npos);
    assert(toneCalls == 1 && ledHigh()); // RFID_SCAN_UNVERIFIED = peringatan.
  } else if (scenario == "restart") {
    assert(calibrated && !tared && !weightAvailable());
    samples(200000);
    command("TARE");
    samples(144320);
    assert(weightAvailable() && fabs(weightG - 174) < 0.01);
  } else if (scenario == "rfid_offline") {
    assert(!rfidOnline && printed("RC522 tidak merespons"));
    calibrate();
    scan(1);
    assert(!pending.active);
    health();
    assert(!rfidOnline && !event("RFID_OFFLINE")); // Offline sejak boot: tidak dilaporkan ulang.
  } else if (scenario == "rfid_health") {
    assert(rfidOnline && printed("Chip MFRC522 v2.0") && printed("tes tulis-baca SPI OK"));
    assert(printed("antena ON; gain 33 dB"));
    assert(rfid.registers[MFRC522::ModWidthReg] == 0x26); // Pola uji dikembalikan.
    calibrate();
    Serial.output.clear();
    rfid.version = 0xFF; // Kabel MISO/catu lepas.
    health();
    health();
    assert(!rfidOnline && eventCount("RFID_OFFLINE") == 1);
    scan(1);
    assert(!pending.active && !event("RFID_SCAN"));
    const unsigned initsBefore = rfid.initCalls;
    rfid.version = 0x92;
    health();
    assert(rfidOnline && rfid.initCalls == initsBefore + 1 && printed("merespons lagi"));
    scan(1);
    assert(pending.active && event("RFID_SCAN"));
    pending.active = false;
    Serial.output.clear();
    rfid.writeOk = false; // VersionReg masih terbaca, jalur tulis putus.
    health();
    assert(!rfidOnline && event("RFID_OFFLINE"));
    rfid.writeOk = true;
    health();
    assert(rfidOnline);
    Serial.output.clear();
    rfid.registers[MFRC522::TxControlReg] = 0x80; // Reader ter-reset: antena mati.
    health();
    assert(rfidOnline && rfidAntennaOn() && printed("Antena mati") && !event("RFID_OFFLINE"));
    Serial.output.clear();
    command("RFID");
    assert(printed("Chip MFRC522 v2.0") && rfidOnline);
    command("RX RFID"); // Inisialisasi ulang hanya dari Serial Monitor lokal.
    assert(printed("Perintah tidak dikenal"));
  } else if (scenario == "cal_wizard_uncalibrated") {
    // Tanpa faktor lama: kriteria diam memakai CAL_RAW_QUIET_COUNTS.
    assert(!calibrated);
    samples(200000);
    command("c");
    assert(event("CAL_STARTED") && cal.step == CAL_EMPTY);
    for (int i = 0; i < 20; ++i) samples(i % 2 ? 200000 : 204000, 1); // Rentang 4.000 > 2.500.
    assert(!event("CAL_ZERO_OK"));
    samples(200000);
    assert(event("CAL_ZERO_OK") && fabs(cal.zeroRaw - 200000) < 1);
    samples(220000); // Perubahan 20.000 < CAL_LOAD_MIN_COUNTS: belum dianggap beban acuan.
    assert(!event("CAL_LOAD_OK"));
    samples(200000 + 207 * 480); // Faktor positif 480 counts/g.
    assert(event("CAL_LOAD_OK") && cal.step == CAL_MASS);
    command("207");
    assert(event("CALIBRATION_OK") && calibrated && tared && fabs(scaleFactor - 480) < 0.01);
    assert(preferences.stored == scaleFactor);
    samples(200000 + 207 * 480);
    assert(weightAvailable() && fabs(weightG - 207) < 0.5);
  } else {
    calibrate();
    Serial.output.clear();
    if (scenario == "transactions") {
      scan(1);
      assert(pending.active && event("RFID_SCAN"));
      samples(144320);
      assert(event("ITEM_ADDED") && !pending.active);
      Serial.output.clear();
      samples(144320);
      assert(!event("ITEM_ADDED") && !event("WEIGHT_CHANGED_UNPAIRED"));
      scan(1);
      samples(200000);
      assert(event("ITEM_REMOVED") && !pending.active);
      assert(toneCalls >= 2); // ITEM_REMOVED juga berbunyi.
    } else if (scenario == "unpaired") {
      samples(196800); // 10 g is below the 20 g threshold.
      assert(!event("WEIGHT_CHANGED_UNPAIRED"));
      samples(144320);
      assert(event("WEIGHT_CHANGED_UNPAIRED"));
      assert(toneCalls >= 1); // Alarm barang tanpa scan.
    } else if (scenario == "busy_timeout") {
      scan(1);
      scan(1);
      assert(!event("RFID_BUSY"));
      scan(2);
      assert(event("RFID_BUSY") && std::string(pending.uid) == "01020304");
      command("TARE");
      command("CAL 174");
      assert(pending.active && !event("TARE_OK") && !event("CALIBRATION_OK"));
      samples(200000, 105);
      assert(event("TAG_TIMEOUT") && !pending.active);
      assert(toneCalls >= 2); // RFID_BUSY dan TAG_TIMEOUT = peringatan.
    } else if (scenario == "timeout_recovery") {
      scan(1);
      nowMs += HX_TIMEOUT_MS + 1;
      serviceHx711();
      assert(event("HX711_TIMEOUT") && !tared && !pending.active && !weightAvailable());
      samples(200000);
      assert(!weightAvailable());
      command("TARE");
      samples(200000);
      assert(weightAvailable() && stable);
    } else if (scenario == "commands") {
      for (const char *bad : {"CAL 0", "CAL -1", "CAL nan", "CAL inf", "CAL 174x", "CAL "}) command(bad);
      assert(!event("CALIBRATION_OK") && scaleFactor == -320);
      command(std::string(70, 'X') + "TARE");
      assert(!event("TARE_OK"));
      command("  RX PING  \r");
      command("RX GET_STATUS");
      assert(event("PONG") && event("STATUS"));
      command("RX TARE");
      assert(event("TARE_OK"));
    } else if (scenario == "kg_noise") {
      samples(144320);
      servicePeriodicOutput();
      assert(Serial.output.find("berat=0.174 kg") != std::string::npos);
      for (int i = 0; i < 20; ++i) samples(i % 2 ? 140000 : 150000, 1);
      assert(!stable);
      scan(2);
      assert(event("RFID_SCAN_UNVERIFIED"));
    } else if (scenario == "saturation") {
      scan(1);
      samples(8388607, 2); // Below SATURATION_CONFIRM: dropped as read glitches.
      assert(weightAvailable() && tared && pending.active && !event("HX711_SATURATION"));
      samples(8388607, 1);
      assert(!weightAvailable() && !tared && !pending.active && event("HX711_SATURATION"));
      Serial.output.clear();
      for (int i = 0; i < 10; ++i) { // Flickering signal must not flood the log.
        samples(8388607, 1);
        samples(200000, 1);
      }
      assert(!event("HX711_SATURATION"));
      command("TARE");
      assert(!tared);
      samples(200000);
      command("TARE");
      samples(200000);
      assert(weightAvailable());
    } else if (scenario == "rfid_invalid") {
      scanBytes({0x08, 0x11, 0x22, 0x33}); // Random ID dari HP/kartu tertentu.
      assert(event("RFID_INVALID") && printed("UID acak") && !pending.active);
      scanBytes({0x00, 0x00, 0x00, 0x00});
      scanBytes({0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF});
      scanBytes({0x01, 0x02, 0x03, 0x04, 0x05});
      assert(eventCount("RFID_INVALID") == 4 && !pending.active && !event("RFID_SCAN"));
      assert(printed("panjang UID harus 4, 7, atau 10 byte"));
      scanBytes({0x04, 0x08, 0x11, 0x22, 0x33, 0x44, 0x55}); // 08 di tengah UID 7 byte: valid.
      assert(event("RFID_SCAN") && pending.active);
      Serial.output.clear();
      scanBytes({0x08, 0x99, 0x88, 0x77});
      assert(event("RFID_INVALID") && !event("RFID_BUSY")); // Tidak valid lebih dulu dari sibuk.
      assert(std::string(pending.uid) == "04081122334455");
      samples(144320);
      assert(event("ITEM_ADDED"));
    } else if (scenario == "glitch") {
      samples(-6455880, 1); // Single corrupted read seen on hardware.
      samples(200000);
      assert(!event("WEIGHT_CHANGED_UNPAIRED") && fabs(weightG) < 1 && stable);
    } else if (scenario == "drift") {
      long raw = 200000;
      for (int i = 0; i < 3000; ++i) { // +30 g over 300 s on an empty platform.
        raw = 200000 - static_cast<long>(i * 3.2);
        samples(raw, 1);
      }
      assert(!event("WEIGHT_CHANGED_UNPAIRED") && fabs(weightG) < 2); // Auto-zero.
      samples(raw - 174 * 320);
      assert(event("WEIGHT_CHANGED_UNPAIRED") && fabs(weightG - 174) < 2);
      Serial.output.clear();
      const long loaded = raw - 174 * 320;
      for (int i = 0; i < 3000; ++i) samples(loaded - static_cast<long>(i * 3.2), 1);
      assert(!event("WEIGHT_CHANGED_UNPAIRED")); // Baseline follows; no auto-zero when loaded.
      assert(fabs(weightG - 204) < 2);
    } else if (scenario == "storage_failure") {
      preferences.writeOk = false;
      samples(144320);
      command("CAL 174");
      assert(calibrated && event("CALIBRATION_OK"));
      assert(Serial.output.find("tidak (RAM saja)") != std::string::npos);
    } else if (scenario == "buzzer_failure") {
      assert(!buzzerReady && !ledcAttached && toneFrequency == 0);
      scan(1);
      samples(144320, 18);
      assert(event("ITEM_ADDED") && ledHigh() && toneCalls == 0);
      nowMs += 300;
      loop();
      assert(!ledHigh() && pinLevels[BUZZER_PIN] == LOW);
    } else if (scenario == "indicators" || scenario == "indicators_wrap") {
      if (scenario == "indicators_wrap") nowMs = std::numeric_limits<uint32_t>::max() - 1800;
      scan(1);
      assert(toneCalls == 0 && !ledHigh()); // RFID_SCAN tidak berbunyi.
      samples(144320, 18);
      assert(event("ITEM_ADDED"));
      assert(LED_PIN == 27 && BUZZER_PIN == 13);
      assert(pinModes[LED_PIN] == OUTPUT && pinModes[BUZZER_PIN] == OUTPUT);
      assert(ledHigh() && toneFrequency == 2000 && toneCalls == 1);
      const uint32_t started = nowMs;
      command("RX PING");
      assert(event("PONG") && nowMs == started); // Serial remains responsive.
      nowMs = started + 299;
      loop();
      assert(ledHigh() && toneFrequency == 2000);
      loop(); // millis() is now 301 ms past the start, including across rollover.
      assert(!ledHigh() && toneFrequency == 0);
      assert(pinLevels[BUZZER_PIN] == LOW && toneCalls == 1);
    } else if (scenario == "indicator_patterns") {
      expectPattern("ITEM_ADDED", {300});
      expectPattern("ITEM_REMOVED", {100, 100});
      for (const char *warning : {"RFID_INVALID", "RFID_BUSY", "RFID_SCAN_UNVERIFIED", "TAG_TIMEOUT"}) {
        expectPattern(warning, {60, 60, 60});
      }
      expectPattern("WEIGHT_CHANGED_UNPAIRED", {400, 400, 400});
      expectPattern("REMOVAL_SCAN_NEEDED", {200, 200});
      for (const char *fault : {"HX711_TIMEOUT", "HX711_SATURATION", "RFID_OFFLINE"}) {
        expectPattern(fault, {1000});
      }
      for (const char *quiet : {"RFID_SCAN", "TARE_OK", "TELEMETRY", "STATUS", "PONG"}) {
        expectPattern(quiet, {});
      }
      // Wizard kalibrasi.
      expectPattern("CAL_STARTED", {150});
      expectPattern("CAL_ZERO_OK", {50});
      expectPattern("CAL_LOAD_OK", {50, 50});
      expectPattern("CALIBRATION_OK", {500});
      expectPattern("CAL_ABORTED", {60, 60, 60});
      playPattern(PATTERN_READY);
      assert(runIndicators(500).buzzer == std::vector<uint32_t>{50});
      // Prioritas lebih rendah diabaikan; alarm tetap berjalan (pulsa pertama diukur dari +100 ms).
      sendToServer("WEIGHT_CHANGED_UNPAIRED");
      runIndicators(100);
      sendToServer("RFID_BUSY");
      assert(runIndicators(2500).buzzer == (std::vector<uint32_t>{300, 400, 400}));
      // Prioritas lebih tinggi menggantikan: sensor error menyambung nyala 1 detik.
      sendToServer("WEIGHT_CHANGED_UNPAIRED");
      runIndicators(100);
      sendToServer("RFID_OFFLINE");
      assert(runIndicators(2500).buzzer == std::vector<uint32_t>{1000});
      // Prioritas sama menggantikan dari awal.
      sendToServer("ITEM_ADDED");
      runIndicators(100);
      sendToServer("ITEM_REMOVED");
      assert(runIndicators(2500).buzzer == (std::vector<uint32_t>{100, 100}));
      // Loop tertahan lama: pola selesai tanpa pulsa tersisa.
      sendToServer("WEIGHT_CHANGED_UNPAIRED");
      nowMs += 5000;
      serviceIndicators();
      assert(!buzzing() && !ledHigh() && activePattern == nullptr);
      // Sistem siap terpicu lewat alur nyata setelah TARE.
      command("TARE");
      toneCalls = 0;
      samples(200000);
      assert(printed("Berat acuan siap") && toneCalls == 1);
    } else if (scenario == "indicator_status") {
      // Belum siap: LED kedip pelan 500 ms, buzzer diam.
      command("TARE");
      Trace trace = runIndicators(2600);
      assert(trace.buzzer.empty() && trace.led.size() >= 2);
      for (size_t i = 1; i < trace.led.size(); ++i) assert(trace.led[i] == 500);
      // Siap: LED mati.
      samples(200000);
      runIndicators(100);
      trace = runIndicators(2000);
      assert(trace.led.empty() && trace.buzzer.empty() && !ledHigh());
      // Sensor error: bip 1 detik, lalu LED kedip cepat 125 ms sampai pulih.
      rfid.version = 0xFF;
      health();
      assert(event("RFID_OFFLINE"));
      trace = runIndicators(2000);
      assert(trace.buzzer == std::vector<uint32_t>{1000} && trace.led.size() >= 4);
      // Trace mencuplik tiap 10 ms, jadi kedip 125 ms terukur 120/130 ms.
      for (size_t i = 1; i < trace.led.size(); ++i) assert(trace.led[i] >= 120 && trace.led[i] <= 130);
      rfid.version = 0x92;
      health();
      runIndicators(100);
      trace = runIndicators(1000);
      assert(rfidOnline && trace.led.empty() && !ledHigh());
    } else if (scenario == "tare_button") {
      assert(TARE_BUTTON_PIN == 25 && pinModes[TARE_BUTTON_PIN] == INPUT_PULLUP);
      holdButton(false, 500);
      assert(!buttonPressed); // Pull-up: dilepas terbaca HIGH.
      for (int i = 0; i < 40; ++i) { // Pantulan 5 ms diabaikan.
        pinDrivenLow[TARE_BUTTON_PIN] = i % 2 == 0;
        nowMs += 5;
        serviceTareButton();
      }
      holdButton(false, 100);
      assert(!buttonPressed && !event("TARE_OK"));
      holdButton(true, 20); // Lebih pendek dari debounce: tidak terdaftar.
      holdButton(false, 100);
      assert(!event("TARE_OK"));
      // Klik pendek: TARE saat dilepas, bukan saat ditekan.
      holdButton(true, 300);
      assert(buttonPressed && !event("TARE_OK"));
      holdButton(false, 100);
      assert(eventCount("TARE_OK") == 1 && printed("[TOMBOL] Klik pendek: TARE."));
      samples(200000);
      assert(weightAvailable() && stable && baselineValid);
      holdButton(true, 1900); // Hampir 2 detik tetap klik pendek.
      holdButton(false, 100);
      assert(eventCount("TARE_OK") == 2 && !event("CAL_STARTED"));
      samples(200000);
      // Ditolak saat scan menunggu: pola peringatan, tanpa TARE_OK.
      scan(1);
      assert(pending.active);
      toneCalls = 0;
      holdButton(true, 200);
      holdButton(false, 100);
      assert(printed("[TARE DITOLAK]") && eventCount("TARE_OK") == 2);
      assert(activePattern == &PATTERN_WARNING && toneCalls == 1);
      // Perintah TARE lewat Serial tetap berfungsi.
      pending.active = false;
      command("TARE");
      assert(eventCount("TARE_OK") == 3);
      samples(200000);
      // Penekanan yang melewati batas uint32 millis().
      nowMs = std::numeric_limits<uint32_t>::max() - 100;
      holdButton(false, 100);
      holdButton(true, 300);
      holdButton(false, 100);
      assert(eventCount("TARE_OK") == 4);
    } else if (scenario == "cal_button") {
      holdButton(true, 1990);
      assert(!event("CAL_STARTED"));
      holdButton(true, 30); // Tepat 2 detik, selagi masih ditahan.
      assert(event("CAL_STARTED") && printed("[TOMBOL] Tahan 2 detik") && cal.step == CAL_EMPTY);
      holdButton(true, 5000); // Tetap ditahan: tidak mengulang.
      holdButton(false, 100); // Dilepas setelah tahan: tanpa TARE.
      assert(eventCount("CAL_STARTED") == 1 && !event("TARE_OK"));
      // Selama wizard, klik dan tahan diabaikan.
      holdButton(true, 200);
      holdButton(false, 100);
      holdButton(true, 2500);
      holdButton(false, 100);
      assert(eventCount("CAL_STARTED") == 1 && !event("TARE_OK") && cal.step == CAL_EMPTY);
      samples(200000);
      samples(144320);
      command("174");
      assert(event("CALIBRATION_OK") && cal.step == CAL_IDLE);
      samples(200000);
      // Tombol ditekan saat wizard berjalan lalu wizard batal: dilepas tanpa TARE.
      command("C");
      holdButton(true, 500);
      command("X");
      holdButton(false, 100);
      assert(event("CAL_ABORTED") && !event("TARE_OK"));
      // Tahan ditolak (scan menunggu): pola peringatan, tanpa event wizard baru.
      samples(200000);
      scan(1);
      toneCalls = 0;
      holdButton(true, 2100);
      holdButton(false, 100);
      assert(eventCount("CAL_STARTED") == 2 && printed("[CAL DITOLAK]"));
      assert(activePattern == &PATTERN_WARNING && toneCalls == 1);
    } else if (scenario == "command_aliases") {
      command("h");
      assert(printed("H bantuan") && printed("C kalibrasi") && !printed("CAL 174") && !printed("iPhone"));
      command("s");
      command("Status");
      command("get_status");
      command("rx s");
      command("Rx Ping");
      assert(eventCount("STATUS") == 4 && event("PONG"));
      command("t");
      samples(200000);
      command("tare");
      samples(200000);
      command("rx t");
      samples(200000);
      command("RX   TARE");
      samples(200000);
      assert(eventCount("TARE_OK") == 4);
      const unsigned inits = rfid.initCalls;
      command("r");
      assert(rfid.initCalls == inits + 1);
      Serial.output.clear();
      for (const char *remoteOnlyRejected : {"rx r", "rx h", "rx cal 174"}) command(remoteOnlyRejected);
      assert(!event("CAL_STARTED") && !event("CALIBRATION_OK") && rfid.initCalls == inits + 1);
      assert(printed("hanya dari Serial lokal"));
      // Sejak 14 Des 2026 RX mengikuti aturan topik cmd: wizard dapat dimulai dan dibatalkan dari jaringan.
      command("rx 174");
      assert(printed("Perintah tidak dikenal") && !event("CALIBRATION_OK"));
      command("rx c");
      assert(event("CAL_STARTED"));
      command("rx x");
      assert(event("CAL_ABORTED") && cal.step == CAL_IDLE);
      Serial.output.clear();
      command("207");
      assert(printed("Perintah tidak dikenal"));
      command("x");
      assert(printed("Tidak ada wizard") && !event("CAL_ABORTED"));
      Serial.output.clear();
      command("cal abc");
      assert(printed("[CAL DITOLAK]") && printed("Ketik C") && !printed("CAL 174"));
    } else if (scenario == "cal_wizard") {
      toneCalls = 0;
      command("C");
      assert(event("CAL_STARTED") && cal.step == CAL_EMPTY && !tared && !weightAvailable());
      assert(activePattern == &PATTERN_CAL_START);
      samples(210000); // Titik nol bergeser sejak TARE terakhir.
      assert(event("CAL_ZERO_OK") && fabs(cal.zeroRaw - 210000) < 1);
      samples(210000 - 500 * 300); // Beban acuan 500 g, faktor sebenarnya -300 counts/g.
      assert(event("CAL_LOAD_OK") && cal.step == CAL_MASS);
      assert(!event("WEIGHT_CHANGED_UNPAIRED") && !event("ITEM_ADDED")); // Tanpa event berat.
      servicePeriodicOutput();
      assert(printed("berat=belum valid"));
      command("500");
      assert(event("CALIBRATION_OK") && cal.step == CAL_IDLE && fabs(scaleFactor + 300) < 0.01);
      assert(preferences.stored == scaleFactor && tared && fabs(rawOffset - 210000) < 1);
      assert(printed("[CAL OK] Faktor=-300.000000"));
      assert(eventBefore("CAL_STARTED", "CAL_ZERO_OK") && eventBefore("CAL_ZERO_OK", "CAL_LOAD_OK"));
      assert(eventBefore("CAL_LOAD_OK", "CALIBRATION_OK"));
      assert(activePattern == &PATTERN_CAL_OK);
      samples(210000 - 500 * 300);
      assert(weightAvailable() && fabs(weightG - 500) < 0.5); // Tanpa TARE ulang.
      samples(210000); // Beban acuan diangkat: tanpa alarm.
      assert(fabs(weightG) < 0.5 && !event("WEIGHT_CHANGED_UNPAIRED") && !calLoadOnPlatform);
      samples(210000 - 100 * 300); // Perubahan berikutnya kembali dilaporkan.
      assert(event("WEIGHT_CHANGED_UNPAIRED"));
      Serial.output.clear();
      scan(1); // Transaksi normal setelah kalibrasi.
      samples(210000);
      assert(event("ITEM_REMOVED"));
    } else if (scenario == "cal_wizard_abort") {
      const double offsetBefore = rawOffset;
      // X di langkah 2: offset dan TARE pulih, faktor tetap.
      command("C");
      samples(200000);
      assert(event("CAL_ZERO_OK"));
      command("x");
      assert(cal.step == CAL_IDLE && eventCount("CAL_ABORTED") == 1 && printed("[CAL] Dibatalkan:"));
      assert(tared && rawOffset == offsetBefore && scaleFactor == -320 && activePattern == &PATTERN_WARNING);
      samples(200000);
      assert(weightAvailable() && stable && baselineValid);
      // X dengan beban acuan masih di platform: mengangkatnya tidak memicu alarm.
      wizardToMassStep(200000, 144320);
      command("X");
      samples(144320);
      samples(200000);
      assert(eventCount("CAL_ABORTED") == 2 && !event("WEIGHT_CHANGED_UNPAIRED"));
      // Timeout 60 detik di langkah beban dan di langkah massa.
      command("C");
      samples(200000);
      samples(200000, 600);
      assert(eventCount("CAL_ABORTED") == 3 && printed("60 detik") && tared && cal.step == CAL_IDLE);
      wizardToMassStep(200000, 144320);
      samples(144320, 601);
      assert(eventCount("CAL_ABORTED") == 4 && scaleFactor == -320);
      samples(200000);
      // Faktor hasil hitung tidak valid: beban sedikit bergetar, massa terlalu besar.
      command("C");
      samples(200000);
      for (int i = 0; i < 30; ++i) samples(i % 2 ? 144320 : 144330, 1);
      assert(cal.step == CAL_MASS);
      command("100000");
      assert(eventCount("CAL_ABORTED") == 5 && printed("faktor hasil hitung tidak valid") && scaleFactor == -320);
      samples(200000);
      // HX711 putus selama wizard: batal tanpa memulihkan TARE.
      Serial.output.clear();
      command("C");
      nowMs += HX_TIMEOUT_MS + 1;
      serviceHx711();
      assert(event("HX711_TIMEOUT") && eventCount("CAL_ABORTED") == 1 && !tared && cal.step == CAL_IDLE);
      assert(eventBefore("HX711_TIMEOUT", "CAL_ABORTED"));
      samples(200000);
      command("T");
      samples(200000);
      // HX711 saturasi selama wizard.
      command("C");
      samples(8388607, 3);
      assert(event("HX711_SATURATION") && eventCount("CAL_ABORTED") == 2 && !tared && scaleFactor == -320);
    } else if (scenario == "cal_wizard_guards") {
      // Syarat mulai: tanpa scan menunggu dan jendela penuh.
      scan(1);
      toneCalls = 0;
      command("C");
      assert(printed("[CAL DITOLAK]") && !event("CAL_STARTED") && activePattern == &PATTERN_WARNING);
      pending.active = false;
      command("T");
      command("C"); // Jendela dikosongkan oleh TARE.
      assert(!event("CAL_STARTED"));
      samples(200000);
      // Selama wizard: perintah yang mengubah nol ditolak, status tetap dilayani.
      command("C");
      Serial.output.clear();
      for (const char *blocked : {"T", "tare", "RX T", "CAL 207", "c"}) command(blocked);
      assert(!event("CAL_STARTED") && !event("TARE_OK") && !event("CALIBRATION_OK"));
      assert(printed("Wizard berjalan"));
      command("s");
      command("rx ping");
      assert(event("STATUS") && event("PONG"));
      command("500"); // Langkah 1: belum waktunya massa.
      assert(printed("Massa baru diminta pada langkah 3") && cal.step == CAL_EMPTY);
      scan(1);
      assert(event("RFID_SCAN_UNVERIFIED") && !pending.active);
      samples(200000);
      samples(144320);
      assert(cal.step == CAL_MASS);
      // Massa tidak valid: tetap di langkah 3.
      Serial.output.clear();
      toneCalls = 0;
      for (const char *bad : {"abc", "0", "5", "-3", "nan", "174x"}) command(bad);
      assert(cal.step == CAL_MASS && !event("CALIBRATION_OK") && !event("CAL_ABORTED"));
      assert(printed("Massa tidak valid") && activePattern == &PATTERN_WARNING);
      command("RX 174"); // Sejak 14 Des 2026 massa juga diterima lewat RX (aturan topik cmd).
      assert(event("CALIBRATION_OK") && fabs(scaleFactor + 320) < 0.01);
      samples(200000);
      // Wizard melewati batas uint32 millis().
      nowMs = std::numeric_limits<uint32_t>::max() - 1000;
      wizardToMassStep(200000, 144320);
      command("174");
      assert(eventCount("CALIBRATION_OK") == 2 && cal.step == CAL_IDLE);
    } else if (scenario == "wraparound") {
      nowMs = std::numeric_limits<uint32_t>::max() - 500;
      samples(200000, 1);
      scan(1);
      samples(144320);
      assert(event("ITEM_ADDED"));
    } else if (scenario == "remove_by_weight") {
      // Data sesi uji ens2: tiga barang masuk dengan scan, keluar tanpa scan.
      scanBytes({0x64, 0xF1, 0x40, 0xCE});
      setWeight(85.4f);
      scanBytes({0xD4, 0xB8, 0x3E, 0xCE});
      setWeight(220.4f);
      scanBytes({0x14, 0xC0, 0x3E, 0xCE});
      setWeight(593.4f);
      assert(eventCount("ITEM_ADDED") == 3 && cartCount == 3);
      Serial.output.clear();
      toneCalls = 0;
      setWeight(215.6f);  // -377,8 g; berat masuk 373,0 g.
      std::string line = payloadFor("ITEM_REMOVED", "14C03ECE");
      assert(has(line, "\"delta_g\":-377.8") && has(line, "\"match\":\"weight\""));
      assert(printed("| berat cocok |") && toneCalls >= 1);  // Pola per event: indicator_patterns.
      setWeight(78.9f);   // -136,7 g; berat masuk 135,0 g.
      assert(has(payloadFor("ITEM_REMOVED", "D4B83ECE"), "\"match\":\"weight\""));
      setWeight(-5.7f);   // -84,6 g; berat masuk 85,4 g.
      assert(has(payloadFor("ITEM_REMOVED", "64F140CE"), "\"match\":\"weight\""));
      assert(cartCount == 0 && eventCount("ITEM_REMOVED") == 3);
      assert(!event("WEIGHT_CHANGED_UNPAIRED") && !event("REMOVAL_SCAN_NEEDED"));
    } else if (scenario == "remove_no_match") {
      addItem(1, 100);
      Serial.output.clear();
      setWeight(40);  // Turun 60 g, berat masuk 100 g: tidak cocok.
      assert(event("WEIGHT_CHANGED_UNPAIRED") && !event("ITEM_REMOVED") && cartCount == 1);
      setWeight(0);   // Turun 40 g, tidak cocok; lalu platform kosong mengosongkan daftar.
      assert(eventCount("WEIGHT_CHANGED_UNPAIRED") == 2 && cartCount == 0);
      assert(printed("[KERANJANG] Platform kosong; daftar barang dikosongkan (1 barang dikeluarkan)."));
    } else if (scenario == "remove_confirm") {
      addItem(1, 174);
      setWeight(0);
      assert(has(payloadFor("ITEM_REMOVED", "01020304"), "\"match\":\"weight\""));
      Serial.output.clear();
      scan(1);  // Kebiasaan scan setelah barang keluar otomatis.
      assert(printed("sudah keluar (berat cocok); scan dianggap konfirmasi"));
      assert(!event("RFID_SCAN") && !pending.active && activePattern == &PATTERN_READY);
      setWeight(0, 105);
      assert(!event("TAG_TIMEOUT") && !event("WEIGHT_CHANGED_UNPAIRED"));
      scan(1);  // Konfirmasi hanya sekali.
      assert(event("RFID_SCAN") && pending.active);
      setWeight(0, 105);
      assert(event("TAG_TIMEOUT"));
      addItem(2, 200);
      setWeight(0);
      assert(has(payloadFor("ITEM_REMOVED", "02030405"), "\"match\":\"weight\""));
      setWeight(0, 101);  // Lewat 10 detik: scan diproses normal.
      Serial.output.clear();
      scan(2);
      assert(event("RFID_SCAN") && pending.active && !printed("konfirmasi"));
    } else if (scenario == "match_tolerance") {
      addItem(1, 100);
      addItem(0x20, 400);
      Serial.output.clear();
      setWeight(310);  // Turun 90,0 g: selisih 10,0 g dari 100 g = cocok.
      assert(has(payloadFor("ITEM_REMOVED", "01020304"), "\"match\":\"weight\""));
      addItem(0x30, 410);
      Serial.output.clear();
      setWeight(320.1f);  // Turun 89,9 g: selisih 10,1 g = tidak cocok.
      assert(event("WEIGHT_CHANGED_UNPAIRED") && !event("ITEM_REMOVED") && cartCount == 2);
    } else if (scenario == "cart_list") {
      addItem(1, 100);
      scan(1);
      setWeight(220);  // UID sama masuk lagi: berat diperbarui, tidak dobel.
      assert(eventCount("ITEM_ADDED") == 2 && cartCount == 1 && fabs(cartItems[0].addedG - 120) < 0.1);
      assert(printed("UID=01020304 sudah ada di daftar; berat diperbarui."));
      char uid[21];
      for (int i = 0; i < 32; ++i) {
        snprintf(uid, sizeof(uid), "C0FFEE%02X", i);
        cartAdd(uid, 25);
      }
      assert(cartCount == 32 && printed("Daftar penuh (32 barang); UID=C0FFEE1F tidak disimpan"));
      command("S");
      assert(event("STATUS") && printed("[KERANJANG] 32 barang: 01020304 120.0 g, C0FFEE00 25.0 g"));
      command("TARE");
      assert(event("TARE_OK") && cartCount == 0);
      assert(printed("[KERANJANG] TARE; daftar barang dikosongkan (32 barang)."));
      // TARE tadi diambil saat 220 g di platform: raw itu kini berarti 0 g.
      const long emptyRaw = rawFor(220);
      samples(emptyRaw);
      cartAdd("AABBCCDD", 50);
      command("C");
      samples(emptyRaw);
      assert(event("CAL_ZERO_OK") && cartCount == 0);
      assert(printed("[KERANJANG] Nol wizard kalibrasi; daftar barang dikosongkan (1 barang)."));
      command("X");
      samples(emptyRaw);
      cartAdd("AABBCCDD", 50);
      samples(emptyRaw);
      assert(cartCount == 0 && printed("[KERANJANG] Platform kosong; daftar barang dikosongkan (1 barang dikeluarkan)."));
      command("S");
      assert(printed("[KERANJANG] 0 barang\n"));
    } else if (scenario == "match_field") {
      scan(1);
      std::string line = payloadFor("RFID_SCAN", "01020304");
      assert(has(line, "\"match\":null"));
      setWeight(174);
      assert(has(payloadFor("ITEM_ADDED", "01020304"), "\"match\":\"scan_before\""));
      command("S");
      assert(has(payloadFor("STATUS", nullptr), "\"match\":null"));
      scan(1);
      setWeight(0);
      assert(has(payloadFor("ITEM_REMOVED", "01020304"), "\"match\":\"scan_before\""));
      assert(printed("| scan sebelum angkat |") && cartCount == 0);
      // Semua payload membawa field match tepat setelah delta_g.
      size_t lines = 0;
      for (size_t at = Serial.output.find("{\"device_id\""); at != std::string::npos;
           at = Serial.output.find("{\"device_id\"", at + 1)) {
        const std::string payload = Serial.output.substr(at, Serial.output.find('\n', at) - at);
        assert(has(payload, ",\"match\":") && payload.find("\"delta_g\"") < payload.find("\"match\""));
        ++lines;
      }
      assert(lines >= 5);
    } else if (scenario == "wait_tag_scan") {
      ambiguousDrop();
      const std::string line = payloadFor("REMOVAL_SCAN_NEEDED", nullptr);
      assert(has(line, "\"delta_g\":-85.0") && has(line, "\"match\":null"));
      assert(printed("cocok dengan 2 barang: 10111213 (85.0 g) 20212223 (95.0 g)"));
      assert(!event("ITEM_REMOVED") && !event("WEIGHT_CHANGED_UNPAIRED"));
      Serial.output.clear();
      scan(0x10);
      const std::string removed = payloadFor("ITEM_REMOVED", "10111213");
      assert(has(removed, "\"delta_g\":-85.0") && has(removed, "\"match\":\"scan_after\""));
      assert(printed("| scan setelah angkat |") && !event("RFID_SCAN"));
      assert(!removalWait.active && !pending.active && cartCount == 1);
      assert(std::string(cartItems[0].uid) == "20212223");
    } else if (scenario == "wait_tag_other_uid") {
      ambiguousDrop();
      Serial.output.clear();
      scan(0x30);  // Barang lain yang mau dimasukkan.
      assert(eventBefore("WEIGHT_CHANGED_UNPAIRED", "RFID_SCAN"));
      assert(has(payloadFor("WEIGHT_CHANGED_UNPAIRED", nullptr), "\"delta_g\":-85.0"));
      assert(!removalWait.active && pending.active && std::string(pending.uid) == "30313233");
      assert(cartCount == 2 && !event("ITEM_REMOVED"));
    } else if (scenario == "wait_tag_timeout") {
      ambiguousDrop();
      setWeight(95, 70);
      assert(removalWait.active && !event("WEIGHT_CHANGED_UNPAIRED"));
      setWeight(95, 35);  // Total > 10 detik sejak penurunan.
      assert(!removalWait.active && event("WEIGHT_CHANGED_UNPAIRED"));
      assert(printed("barang yang diangkat tidak discan") && cartCount == 2);
    } else if (scenario == "wait_tag_weight_change") {
      ambiguousDrop();
      setWeight(300);  // Perubahan baru menutup penurunan yang belum discan.
      assert(eventCount("WEIGHT_CHANGED_UNPAIRED") == 2 && !removalWait.active);
      assert(eventBefore("REMOVAL_SCAN_NEEDED", "WEIGHT_CHANGED_UNPAIRED"));
      assert(has(payloadFor("WEIGHT_CHANGED_UNPAIRED", nullptr), "\"delta_g\":-85.0"));
    } else if (scenario == "wait_tag_guards") {
      ambiguousDrop();
      const float baseline = baselineG;
      setWeight(97);  // Selisih 2 g: koreksi drift berhenti selama WAIT_TAG.
      assert(removalWait.active && fabs(baselineG - baseline) < 0.001f);
      command("TARE");
      command("C");
      command("CAL 95");
      assert(!event("TARE_OK") && !event("CAL_STARTED") && !event("CALIBRATION_OK"));
      assert(printed("TARE DITOLAK") && printed("CAL DITOLAK") && removalWait.active);
      Serial.output.clear();
      nowMs += HX_TIMEOUT_MS + 1;
      serviceHx711();
      assert(event("HX711_TIMEOUT") && !removalWait.active && !event("WEIGHT_CHANGED_UNPAIRED"));
    } else if (scenario == "loose_load") {
      // Uji cepat ens6: barang tanpa scan (beban tanpa tag) tidak boleh mengeluarkan barang lain.
      addItem(0x14, 85.4f);
      setWeight(169.4f);  // +84 g tanpa scan.
      assert(eventCount("WEIGHT_CHANGED_UNPAIRED") == 1 && cartCount == 2 && cartItems[1].uid[0] == '\0');
      command("S");
      assert(printed("tanpa-tag 84.0 g"));
      Serial.output.clear();
      setWeight(84.8f);   // -84,6 g: cocok dengan 14151617 dan beban tanpa tag -> minta scan.
      assert(event("REMOVAL_SCAN_NEEDED") && printed("tanpa-tag (84.0 g)") && !event("ITEM_REMOVED"));
      setWeight(84.8f, 105);  // Tanpa scan: beban tanpa tag yang dianggap keluar.
      assert(event("WEIGHT_CHANGED_UNPAIRED") && cartCount == 1 && std::string(cartItems[0].uid) == "14151617");
      // Hanya beban tanpa tag yang cocok: tetap UNPAIRED, entri dihapus.
      setWeight(140);
      Serial.output.clear();
      setWeight(84.8f);
      assert(event("WEIGHT_CHANGED_UNPAIRED") && !event("REMOVAL_SCAN_NEEDED") && cartCount == 1);
    } else if (scenario == "readd_after_confirm") {
      addItem(1, 174);
      setWeight(0);
      scan(1);  // Konfirmasi.
      assert(printed("scan dianggap konfirmasi"));
      Serial.output.clear();
      setWeight(176);  // Dimasukkan lagi dalam 10 detik: dipasangkan dengan scan konfirmasi.
      assert(has(payloadFor("ITEM_ADDED", "01020304"), "\"match\":\"scan_before\"") && printed("(dimasukkan lagi)"));
      assert(!event("WEIGHT_CHANGED_UNPAIRED") && cartCount == 1);
      setWeight(0);
      scan(1);
      Serial.output.clear();
      setWeight(300);  // Berat jauh berbeda: bukan barang yang sama.
      assert(event("WEIGHT_CHANGED_UNPAIRED") && !event("ITEM_ADDED"));
    } else if (scenario == "empty_sweep") {
      addItem(1, 100);
      addItem(0x20, 497.1f);  // Tercatat 397,1 g (penimbangan saat belum diam).
      Serial.output.clear();
      setWeight(100);          // -397,1 g: tetap cocok (toleransi 4% = 15,9 g).
      assert(has(payloadFor("ITEM_REMOVED", "20212223"), "\"match\":\"weight\""));
      addItem(0x30, 500);      // 400 g.
      setWeight(118);          // -382 g: selisih 18 g > 16 g (4% dari 400 g) -> UNPAIRED.
      assert(event("WEIGHT_CHANGED_UNPAIRED") && cartCount == 2);
      Serial.output.clear();
      setWeight(0);            // -118 g tidak cocok; platform kosong -> sisa daftar disapu.
      assert(has(payloadFor("ITEM_REMOVED", "01020304"), "\"match\":\"empty\""));
      assert(has(payloadFor("ITEM_REMOVED", "30313233"), "\"match\":\"empty\""));
      assert(printed("| platform kosong |") && cartCount == 0);
      assert(printed("[KERANJANG] Platform kosong; daftar barang dikosongkan (2 barang dikeluarkan)."));
    } else if (scenario == "net_config") {
      command("WIFI ADD " + hex("Kost Ris") + " " + hex("rahasia123"));
      assert(printed("[WIFI] Disimpan \"Kost Ris\" (1/3)") && !printed("rahasia123"));
      assert(netPrefs.strings["s0"] == "Kost Ris" && netPrefs.strings["p0"] == "rahasia123");
      command("wifi add " + hex("Kost Ris") + " " + hex("baru"));  // Huruf kecil, SSID sama: ditimpa.
      assert(netWifiCount == 1 && std::string(netWifi[0].pass) == "baru");
      command("WIFI ADD " + hex("HP") + " " + hex("x"));
      command("WIFI ADD " + hex("Rumah") + " " + hex("y"));
      command("WIFI ADD " + hex("Kampus") + " " + hex("z"));
      assert(netWifiCount == 3 && printed("Ditolak: sudah 3 jaringan tersimpan"));
      command("WIFI LIST");
      assert(printed(("[WIFI] Jaringan 1 hex=" + hex("Kost Ris") + " \"Kost Ris\"").c_str()));
      command("WIFI DEL " + hex("Rumah"));
      assert(netWifiCount == 2 && printed("[WIFI] Dihapus \"Rumah\" (2/3)") && netPrefs.strings.count("s2") == 0);
      command("WIFI ADD ZZ");
      assert(printed("Ditolak: SSID/password harus hex"));
      // RX mengikuti aturan topik cmd (14 Des 2026): WIFI boleh, MQTT tetap hanya Serial lokal, argumen disensor.
      Serial.output.clear();
      command("RX WIFI LIST");
      assert(printed("[WIFI] Jaringan 1 hex="));
      command("RX MQTT HOST " + hex("evil.example") + " 1883");
      assert(printed("Perintah MQTT hanya diterima dari Serial lokal") && !printed("evil.example"));
      assert(printed("[RX-SIMULASI] Perintah ESP utama: MQTT HOST (argumen disensor)"));
      assert(!printed(hex("evil.example").c_str()));
      command("MQTT USER " + hex("market") + " " + hex("sandi-broker"));
      assert(printed("[MQTT] Akun disimpan: user \"market\"") && !printed("sandi-broker"));
      command("MQTT HOST " + hex("broker.local") + " 1883");
      assert(printed("[MQTT] Broker disimpan: broker.local:1883"));
      command("NET");
      assert(printed("[WIFI] Status: tidak terhubung; 2/3") && printed("[MQTT] Status: putus; host broker.local:1883"));
      // SSID 32 byte + password 63 byte: baris 199 karakter muat di buffer 256.
      const std::string longSsid(32, 'S'), longPass(63, 'p');
      command("WIFI DEL " + hex("HP"));
      command("WIFI ADD " + hex(longSsid) + " " + hex(longPass));
      assert(netWifiCount == 2 && std::string(netWifi[1].pass) == longPass);
    } else if (scenario == "net_connect") {
      connectAll();
      assert(WiFi.ssid == "HP" && WiFi.pass == "pw12345678");
      assert(printed("[WIFI] Terhubung \"HP\" IP 192.168.1.5 RSSI -61 dBm") && printed("[MQTT] Terhubung"));
      assert(mqtt.started && mqtt.uri == "mqtts://103-155-224-184.sslip.io:8883" && mqtt.bundle);
      assert(mqtt.user == "market" && mqtt.pass == "sandi" && mqtt.clientId == "TROLLEY_SENSOR_01");
      assert(mqtt.lwtTopic == T_STATUS && mqtt.lwtRetain == 1 &&
             mqtt.lwtMsg == "{\"device_id\":\"TROLLEY_SENSOR_01\",\"boot_id\":\"1A2B3C4D\",\"state\":\"offline\"}");
      assert(mqtt.subs.size() == 1 && mqtt.subs[0] == T_CMD);
      const auto status = pubsOn(T_STATUS);
      assert(status.size() == 1 && status[0].retain == 1 && status[0].data.find("\"online\"") != std::string::npos);
      scan(1);
      setWeight(174);
      // TARE_OK, CALIBRATION_OK, TARE_OK dari calibrate() diantrekan selama offline lalu dikirim saat CONNECTED.
      auto events = pubsOn(T_EVENT);
      assert(events.size() == 5 && events[0].data.find("\"TARE_OK\"") != std::string::npos);
      const MqttPub added = events.back();
      assert(added.qos == 1 && added.data.find("\"ITEM_ADDED\"") != std::string::npos);
      assert(added.data.find("\"boot_id\":\"1A2B3C4D\"") != std::string::npos);
      sendToServer("TELEMETRY");
      assert(pubsOn(T_EVENT).back().qos == 0);
      nowMs += LOG_INTERVAL_MS;
      servicePeriodicOutput();
      const auto logs = pubsOn(T_LOG);
      assert(!logs.empty() && logs.back().qos == 0 && logs.back().data.rfind("[SENSOR] raw=", 0) == 0);
      int addedId = 0;
      for (size_t i = 0; i < mqtt.pubs.size(); ++i) {
        if (mqtt.pubs[i].data.find("\"ITEM_ADDED\"") != std::string::npos) addedId = 100 + static_cast<int>(i);
      }
      Serial.output.clear();
      mqttFire(MQTT_EVENT_PUBLISHED, addedId);
      net();
      assert(printed(("[MQTT] Terkirim seq=" + std::to_string(seqOf(added.data))).c_str()));
      WiFi.st = WL_DISCONNECTED;
      net();
      assert(printed("[WIFI] Putus dari \"HP\""));
    } else if (scenario == "net_offline_queue") {
      connectAll();
      mqttFire(MQTT_EVENT_DISCONNECTED);
      net();
      assert(printed("[MQTT] Putus"));
      const size_t before = mqtt.pubs.size();
      sendToServer("ITEM_ADDED", "AA01", true, 10, "scan_before");
      sendToServer("TELEMETRY");
      sendToServer("ITEM_REMOVED", "AA01", true, -10, "weight");
      assert(mqtt.pubs.size() == before && netQueueCount == 2);
      for (int i = 0; i < 50; ++i) sendToServer("WEIGHT_CHANGED_UNPAIRED", nullptr, true, 25);
      assert(netQueueCount == 50 && printed("[MQTT] Antrean penuh; payload seq="));
      mqttFire(MQTT_EVENT_CONNECTED);
      net();
      assert(printed("[MQTT] Mengirim 50 payload dari antrean") && netQueueCount == 0);
      long last = -1;
      for (size_t i = before; i < mqtt.pubs.size(); ++i) {
        if (mqtt.pubs[i].topic != T_EVENT) continue;
        const long seq = seqOf(mqtt.pubs[i].data);
        assert(seq > last && mqtt.pubs[i].data.find("TELEMETRY") == std::string::npos);
        last = seq;
      }
      mqtt.publishOk = false;  // Publish gagal: event penting tetap diantrekan.
      sendToServer("ITEM_ADDED", "AA02", true, 10, "scan_before");
      assert(netQueueCount == 1);
    } else if (scenario == "net_cmd") {
      connectAll();
      Serial.output.clear();
      mqttFire(MQTT_EVENT_DATA, 0, T_CMD, "s");
      net();
      assert(printed("[MQTT] Perintah dari topik cmd: S") && event("STATUS"));
      mqttFire(MQTT_EVENT_DATA, 0, T_CMD, "t");
      net();
      assert(event("TARE_OK"));
      // Sejak 14 Des 2026: NET, WIFI LIST/ADD/DEL, dan wizard C/X/massa juga diterima dari cmd.
      const auto remote = [](const std::string &text) { mqttFire(MQTT_EVENT_DATA, 0, T_CMD, text); net(); };
      const auto logHas = [](const std::string &text) {
        for (const auto &p : pubsOn(T_LOG)) if (p.data.find(text) != std::string::npos) return true;
        return false;
      };
      mqtt.pubs.clear();
      remote("NET");
      assert(logHas("[WIFI] Terhubung \"HP\"") && logHas("[MQTT] Status: terhubung"));
      remote("wifi list");
      assert(logHas("[WIFI] Jaringan 1 hex=" + hex("HP")));
      // Jaringan yang sedang dipakai tidak boleh diubah atau dihapus dari jarak jauh.
      remote("WIFI DEL " + hex("HP"));
      assert(netWifiCount == 1 && logHas("[WIFI] Ditolak dari jaringan: \"HP\" sedang dipakai"));
      remote("WIFI ADD " + hex("HP") + " " + hex("salah-total"));
      assert(std::string(netWifi[0].pass) == "pw12345678");
      remote("MQTT USER " + hex("penyusup") + " " + hex("sandi-penyusup"));
      remote("MQTT HOST " + hex("evil.example") + " 1883");
      assert(mqtt.user == "market" && logHas("Perintah MQTT hanya diterima dari Serial lokal"));
      remote("CAL 207");
      assert(logHas("CAL <gram> hanya dari Serial lokal") && !event("CALIBRATION_OK"));
      remote("H");
      assert(logHas("Perintah tidak dikenal atau hanya dari Serial lokal: H"));
      // Wizard dari ponsel; umpan balik masuk topik log.
      remote("C");
      assert(logHas("[CAL DITOLAK] Wizard belum bisa dimulai") && !event("CAL_STARTED"));  // Sampel belum penuh.
      samples(200000);
      remote("C");
      assert(event("CAL_STARTED") && cal.step == CAL_EMPTY);
      remote("207");
      assert(logHas("[CAL] Massa baru diminta pada langkah 3"));
      samples(210000);
      assert(event("CAL_ZERO_OK"));
      samples(210000 - 500 * 300);
      assert(event("CAL_LOAD_OK") && cal.step == CAL_MASS);
      remote("5");
      assert(logHas("[CAL] Massa tidak valid: 5") && cal.step == CAL_MASS);
      remote("500");
      assert(event("CALIBRATION_OK") && fabs(scaleFactor + 300) < 0.01);
      remote("x");
      assert(logHas("[CAL] Tidak ada wizard kalibrasi yang berjalan"));
      samples(210000);  // Beban acuan diangkat; sampel penuh lagi.
      remote("C");
      assert(cal.step == CAL_EMPTY);
      remote("X");
      assert(event("CAL_ABORTED") && cal.step == CAL_IDLE);
      // WIFI ADD jaringan lain: perintah 70+ karakter (dulu dibuang diam-diam di atas 39 byte), argumen disensor.
      const std::string addLab = "WIFI ADD " + hex("Lab Kampus") + " " + hex("sandi-lab-2026");
      assert(addLab.size() > 40);
      remote(addLab);
      assert(netWifiCount == 2 && std::string(netWifi[1].ssid) == "Lab Kampus");
      assert(printed("[MQTT] Perintah dari topik cmd: WIFI ADD (argumen disensor)"));
      assert(!printed(hex("sandi-lab-2026").c_str()) && !logHas(hex("sandi-lab-2026")) && !logHas(hex("sandi-penyusup")));
      Serial.output.clear();
      mqttFire(MQTT_EVENT_DATA, 0, "smartmarket/trolley/LAIN/cmd", "T");
      net();
      assert(!printed("Perintah dari topik cmd"));
    } else if (scenario == "net_wifi_fallback") {
      // 14 Des 2026: jaringan yang gagal menyambung dilewati sementara agar jaringan tersimpan lain dicoba.
      command("WIFI ADD " + hex("HP") + " " + hex("pw12345678"));
      command("WIFI ADD " + hex("Lab") + " " + hex("salah"));
      WiFi.nets = {{"Lab", -40}, {"HP", -60}};
      net();  // Pindai.
      net();  // Pilih yang terkuat.
      assert(WiFi.ssid == "Lab");
      nowMs += NET_WIFI_CONNECT_TIMEOUT_MS;
      net();
      assert(printed("[WIFI] Gagal menyambung \"Lab\""));
      nowMs += NET_WIFI_RETRY_MS;
      net();
      net();
      assert(WiFi.ssid == "HP" && printed("[WIFI] Menyambung \"HP\""));
      WiFi.st = WL_CONNECTED;
      net();
      assert(printed("[WIFI] Terhubung \"HP\""));
      // Kandidat tunggal yang masih dalam masa lewati tetap dicoba.
      WiFi.st = WL_DISCONNECTED;
      net();
      WiFi.nets = {{"Lab", -40}};
      const int begins = WiFi.beginCalls;
      nowMs += NET_WIFI_RETRY_MS;
      net();
      net();
      assert(WiFi.ssid == "Lab" && WiFi.beginCalls == begins + 1);
    } else if (scenario == "net_refused") {
      // 15 Des 2026: akun broker salah harus terlihat di log, bukan hanya "MQTT connect failed" dari esp-mqtt.
      connectAll();
      const auto fail = [](esp_mqtt_error_type_t type, esp_mqtt_connect_return_code_t code) {
        esp_mqtt_error_codes_t error = {type, code};
        esp_mqtt_event_t e = {};
        e.event_id = MQTT_EVENT_ERROR;
        e.client = &mqtt.client;
        e.error_handle = &error;
        mqtt.handler(nullptr, "MQTT_EVENTS", MQTT_EVENT_ERROR, &e);
        net();
      };
      mqttFire(MQTT_EVENT_DISCONNECTED);
      net();
      Serial.output.clear();
      fail(MQTT_ERROR_TYPE_TCP_TRANSPORT, MQTT_CONNECTION_ACCEPTED);
      assert(!printed("Ditolak broker"));
      fail(MQTT_ERROR_TYPE_CONNECTION_REFUSED, MQTT_CONNECTION_REFUSE_NOT_AUTHORIZED);
      assert(printed("[MQTT] Ditolak broker: user atau password salah (user \"market\", kode 5)"));
      command("NET");
      assert(printed("[MQTT] Status: ditolak broker; host"));
      fail(MQTT_ERROR_TYPE_CONNECTION_REFUSED, MQTT_CONNECTION_REFUSE_SERVER_UNAVAILABLE);
      assert(printed("[MQTT] Ditolak broker: kode 3"));
      // Akun baru disimpan: status penolakan lama hilang, klien baru memakai password baru.
      Serial.output.clear();
      command("MQTT USER " + hex("market") + " " + hex("Sandi Baru"));
      command("NET");
      assert(mqtt.pass == "Sandi Baru" && printed("[MQTT] Status: putus; host"));
      mqttFire(MQTT_EVENT_CONNECTED);
      net();
      command("NET");
      assert(printed("[MQTT] Status: terhubung; host"));
    } else { assert(false); }
  }
  std::cout << Serial.output;
}
