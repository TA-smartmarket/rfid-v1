#pragma once
#include <cstdint>
#include <cstdio>
#include <cstdarg>
#include <string>
#include <deque>
#include <cassert>
#include <cstring>
#include <map>
#include <vector>
using byte = uint8_t;
static uint32_t nowMs = 0;
uint32_t millis() { return nowMs; }
void delay(uint32_t ms) { nowMs += ms; }
constexpr int OUTPUT = 1, INPUT_PULLUP = 2, LOW = 0, HIGH = 1;
static int pinLevels[40] = {}, pinModes[40] = {};
static bool pinDrivenLow[40] = {};  // true: tombol menarik pin ke GND.
static unsigned toneFrequency = 0, toneCalls = 0;
static bool ledcConfigured = false, ledcAttached = false, ledcSetupOk = true;
static unsigned ledcFrequency = 0;
void pinMode(uint8_t pin, int mode) { pinModes[pin] = mode; }
void digitalWrite(uint8_t pin, int level) { pinLevels[pin] = level; }
// Pin yang tidak ditarik ke GND hanya terbaca HIGH bila pull-up aktif.
int digitalRead(uint8_t pin) {
  if (pinDrivenLow[pin]) return LOW;
  return pinModes[pin] == INPUT_PULLUP ? HIGH : LOW;
}
double ledcSetup(uint8_t channel, double frequency, uint8_t bits) {
  assert(channel == 0 && bits == 8);
  ledcConfigured = ledcSetupOk;
  ledcFrequency = static_cast<unsigned>(frequency);
  return ledcSetupOk ? frequency : 0;
}
void ledcAttachPin(uint8_t pin, uint8_t channel) {
  assert(ledcConfigured && pin == 13 && channel == 0);
  ledcAttached = true;
}
void ledcWrite(uint8_t channel, uint32_t duty) {
  assert(ledcConfigured && ledcAttached && channel == 0);
  assert(duty == 0 || duty == 128);
  toneFrequency = duty ? ledcFrequency : 0;
  if (duty) ++toneCalls;
}

struct SerialMock {
  std::string output;
  std::deque<char> input;
  void begin(int) {}
  int available() { return static_cast<int>(input.size()); }
  int read() { char c = input.front(); input.pop_front(); return c; }
  void print(const char *s) { output += s; }
  void print(double value, int digits) {
    char buffer[128]; snprintf(buffer, sizeof(buffer), "%.*f", digits, value); output += buffer;
  }
  void println(const char *s = "") { print(s); output += '\n'; }
  void printf(const char *format, ...) {
    char buffer[2048]; va_list args; va_start(args, format);
    vsnprintf(buffer, sizeof(buffer), format, args); va_end(args); output += buffer;
  }
} Serial;
struct SPIMock { void begin(int, int, int, int) {} } SPI;

struct HX711 {
  std::deque<long> readings;
  void begin(int, int, int = 128) {}
  bool is_ready() { return !readings.empty(); }
  long read() { assert(is_ready()); long x = readings.front(); readings.pop_front(); return x; }
};

struct MFRC522 {
  enum PCD_Register { VersionReg, TxControlReg, ModWidthReg, RFCfgReg };
  struct { byte size = 0; byte uidByte[10] = {}; } uid;
  bool present = false;
  byte version = 0x92;
  bool writeOk = true;  // false: jalur tulis SPI (MOSI) putus.
  byte registers[4] = {0, 0x80, 0x26, 0x48};  // Nilai reset; antena mati sampai PCD_Init.
  unsigned initCalls = 0;
  MFRC522(int, int) {}
  void PCD_Init() {
    ++initCalls;
    if (writeOk) registers[TxControlReg] |= 0x03;  // PCD_AntennaOn().
  }
  byte PCD_ReadRegister(PCD_Register reg) { return reg == VersionReg ? version : registers[reg]; }
  void PCD_WriteRegister(PCD_Register reg, byte value) { if (writeOk) registers[reg] = value; }
  byte PCD_GetAntennaGain() { return registers[RFCfgReg] & 0x70; }
  bool PICC_IsNewCardPresent() { return present; }
  bool PICC_ReadCardSerial() { return present; }
  void PICC_HaltA() { present = false; }
  void PCD_StopCrypto1() {}
};

struct Preferences {
  float stored = 0;
  bool openOk = true, writeOk = true;
  std::map<std::string, std::string> strings;  // Namespace trolley_net (Wi-Fi, broker).
  std::map<std::string, unsigned> numbers;
  bool begin(const char *, bool) { return openOk; }
  float getFloat(const char *, float fallback) { return stored == 0 ? fallback : stored; }
  size_t putFloat(const char *, float value) {
    if (!writeOk) return 0;
    stored = value; return sizeof(float);
  }
  size_t getString(const char *key, char *out, size_t max) {
    auto it = strings.find(key);
    if (it == strings.end()) { if (max) out[0] = '\0'; return 0; }
    snprintf(out, max, "%s", it->second.c_str()); return it->second.size() + 1;
  }
  size_t putString(const char *key, const char *value) { strings[key] = value; return strlen(value); }
  bool remove(const char *key) { strings.erase(key); numbers.erase(key); return true; }
  bool isKey(const char *key) { return strings.count(key) > 0 || numbers.count(key) > 0; }
  uint8_t getUChar(const char *key, uint8_t fallback) { return numbers.count(key) ? numbers[key] : fallback; }
  size_t putUChar(const char *key, uint8_t v) { numbers[key] = v; return 1; }
  uint16_t getUShort(const char *key, uint16_t fallback) { return numbers.count(key) ? numbers[key] : fallback; }
  size_t putUShort(const char *key, uint16_t v) { numbers[key] = v; return 2; }
};

// ---------- Wi-Fi dan esp-mqtt (net.cpp) ----------
uint32_t esp_random() { return 0x1A2B3C4DU; }
typedef int esp_err_t;
constexpr esp_err_t ESP_OK = 0;
typedef const char *esp_event_base_t;
typedef void (*esp_event_handler_t)(void *, esp_event_base_t, int32_t, void *);
struct portMUX_TYPE { int unused; };
#define portMUX_INITIALIZER_UNLOCKED {0}
#define portENTER_CRITICAL(m) ((void)(m))
#define portEXIT_CRITICAL(m) ((void)(m))
struct MockString { std::string s; const char *c_str() const { return s.c_str(); } };
struct IPAddress { uint8_t b[4]; uint8_t operator[](int i) const { return b[i]; } };
constexpr int WL_CONNECTED = 3, WL_DISCONNECTED = 6, WIFI_STA = 1, WIFI_SCAN_RUNNING = -1;
struct WiFiMock {
  int st = WL_DISCONNECTED;
  bool scanning = false;
  int scans = 0, beginCalls = 0, disconnects = 0;
  std::vector<std::pair<std::string, int>> nets;  // Hasil pindai: SSID, RSSI.
  std::string ssid, pass;
  void persistent(bool) {}
  void setAutoReconnect(bool) {}
  void mode(int) {}
  int scanNetworks(bool) { scanning = true; ++scans; return WIFI_SCAN_RUNNING; }
  int scanComplete() { return scanning ? static_cast<int>(nets.size()) : -2; }
  MockString SSID(int i) { return {nets[i].first}; }
  int RSSI(int i) { return nets[i].second; }
  int RSSI() { return -61; }
  void scanDelete() { scanning = false; }
  void begin(const char *s, const char *p) { ssid = s; pass = p; ++beginCalls; }
  int status() { return st; }
  void disconnect() { ++disconnects; st = WL_DISCONNECTED; }
  IPAddress localIP() { return {{192, 168, 1, 5}}; }
} WiFi;

enum esp_mqtt_event_id_t {
  MQTT_EVENT_ANY = -1, MQTT_EVENT_ERROR = 0, MQTT_EVENT_CONNECTED, MQTT_EVENT_DISCONNECTED,
  MQTT_EVENT_SUBSCRIBED, MQTT_EVENT_UNSUBSCRIBED, MQTT_EVENT_PUBLISHED, MQTT_EVENT_DATA,
};
struct esp_mqtt_client { int id; };
typedef esp_mqtt_client *esp_mqtt_client_handle_t;
struct esp_mqtt_client_config_t {
  const char *uri, *client_id, *username, *password, *lwt_topic, *lwt_msg;
  int lwt_qos, lwt_retain, keepalive, reconnect_timeout_ms;
  esp_err_t (*crt_bundle_attach)(void *);
};
enum esp_mqtt_error_type_t { MQTT_ERROR_TYPE_NONE = 0, MQTT_ERROR_TYPE_TCP_TRANSPORT, MQTT_ERROR_TYPE_CONNECTION_REFUSED };
enum esp_mqtt_connect_return_code_t {
  MQTT_CONNECTION_ACCEPTED = 0, MQTT_CONNECTION_REFUSE_PROTOCOL, MQTT_CONNECTION_REFUSE_ID_REJECTED,
  MQTT_CONNECTION_REFUSE_SERVER_UNAVAILABLE, MQTT_CONNECTION_REFUSE_BAD_USERNAME, MQTT_CONNECTION_REFUSE_NOT_AUTHORIZED
};
struct esp_mqtt_error_codes_t {
  esp_mqtt_error_type_t error_type;
  esp_mqtt_connect_return_code_t connect_return_code;
};
struct esp_mqtt_event_t {
  esp_mqtt_error_codes_t *error_handle;
  esp_mqtt_event_id_t event_id; esp_mqtt_client_handle_t client;
  char *data; int data_len; char *topic; int topic_len; int msg_id;
};
typedef esp_mqtt_event_t *esp_mqtt_event_handle_t;
struct MqttPub { std::string topic, data; int qos, retain; };
struct MqttMock {
  esp_mqtt_client client{1};
  bool inited = false, started = false, enqueueOk = true, publishOk = true, bundle = false;
  std::string uri, user, pass, clientId, lwtTopic, lwtMsg;
  int lwtRetain = 0, nextId = 100, destroys = 0;
  esp_event_handler_t handler = nullptr;
  std::vector<MqttPub> pubs;
  std::vector<std::string> subs;
} mqtt;
extern "C" esp_err_t esp_crt_bundle_attach(void *) { return ESP_OK; }
esp_mqtt_client_handle_t esp_mqtt_client_init(const esp_mqtt_client_config_t *c) {
  mqtt.inited = true; mqtt.uri = c->uri; mqtt.user = c->username; mqtt.pass = c->password;
  mqtt.clientId = c->client_id; mqtt.lwtTopic = c->lwt_topic; mqtt.lwtMsg = c->lwt_msg;
  mqtt.lwtRetain = c->lwt_retain; mqtt.bundle = c->crt_bundle_attach == esp_crt_bundle_attach;
  return &mqtt.client;
}
esp_err_t esp_mqtt_client_register_event(esp_mqtt_client_handle_t, esp_mqtt_event_id_t, esp_event_handler_t h, void *) {
  mqtt.handler = h; return ESP_OK;
}
esp_err_t esp_mqtt_client_start(esp_mqtt_client_handle_t) { mqtt.started = true; return ESP_OK; }
esp_err_t esp_mqtt_client_stop(esp_mqtt_client_handle_t) { mqtt.started = false; return ESP_OK; }
esp_err_t esp_mqtt_client_destroy(esp_mqtt_client_handle_t) { ++mqtt.destroys; mqtt.inited = false; return ESP_OK; }
int esp_mqtt_client_subscribe(esp_mqtt_client_handle_t, const char *topic, int) { mqtt.subs.push_back(topic); return 1; }
int esp_mqtt_client_publish(esp_mqtt_client_handle_t, const char *t, const char *d, int len, int q, int r) {
  if (!mqtt.publishOk) return -1;
  mqtt.pubs.push_back({t, len > 0 ? std::string(d, len) : std::string(d), q, r}); return mqtt.nextId++;
}
int esp_mqtt_client_enqueue(esp_mqtt_client_handle_t c, const char *t, const char *d, int len, int q, int r, bool) {
  return mqtt.enqueueOk ? esp_mqtt_client_publish(c, t, d, len, q, r) : -1;
}
