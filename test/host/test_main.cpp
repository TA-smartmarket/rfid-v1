#include "../../src/main.cpp"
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
  sendToServerPlaceholder(eventName);
  const Trace trace = runIndicators(2500);
  assert(trace.buzzer == pulses && trace.led == pulses);
  assert(!buzzing() && !ledHigh());
}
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
      sendToServerPlaceholder("WEIGHT_CHANGED_UNPAIRED");
      runIndicators(100);
      sendToServerPlaceholder("RFID_BUSY");
      assert(runIndicators(2500).buzzer == (std::vector<uint32_t>{300, 400, 400}));
      // Prioritas lebih tinggi menggantikan: sensor error menyambung nyala 1 detik.
      sendToServerPlaceholder("WEIGHT_CHANGED_UNPAIRED");
      runIndicators(100);
      sendToServerPlaceholder("RFID_OFFLINE");
      assert(runIndicators(2500).buzzer == std::vector<uint32_t>{1000});
      // Prioritas sama menggantikan dari awal.
      sendToServerPlaceholder("ITEM_ADDED");
      runIndicators(100);
      sendToServerPlaceholder("ITEM_REMOVED");
      assert(runIndicators(2500).buzzer == (std::vector<uint32_t>{100, 100}));
      // Loop tertahan lama: pola selesai tanpa pulsa tersisa.
      sendToServerPlaceholder("WEIGHT_CHANGED_UNPAIRED");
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
      for (const char *remoteOnlyRejected : {"rx r", "rx h", "rx c", "rx x", "rx 174", "rx cal 174"}) {
        command(remoteOnlyRejected);
      }
      assert(!event("CAL_STARTED") && !event("CALIBRATION_OK") && rfid.initCalls == inits + 1);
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
      command("RX 174"); // Massa tidak diterima lewat RX.
      assert(cal.step == CAL_MASS);
      command("174");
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
    } else { assert(false); }
  }
  std::cout << Serial.output;
}
