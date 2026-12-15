// Wi-Fi + MQTT node sensor. Konfigurasi (Wi-Fi, akun broker) disimpan di NVS lewat perintah
// Serial dari dashboard; tidak ada rahasia di kode. Lihat net.h dan spec MQTT 12 Desember 2026.
#include "net.h"
#include <Arduino.h>
#include <WiFi.h>
#include <Preferences.h>
#include <stdarg.h>
#include <string.h>
#include "mqtt_client.h"
#ifdef ARDUINO_ARCH_ESP32
// Publish dijalankan task sendiri: esp_mqtt_client_enqueue() hanya mengirim sekitar satu pesan
// per detik dan membuang antrean setelah 30 detik (uji ens6), sedangkan publish langsung memblokir.
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#define NET_TX_TASK 1
#endif
// Bundel CA bawaan ESP-IDF di libmbedtls. Header "esp_crt_bundle.h" tertutup header
// WiFiClientSecure yang bernama sama, jadi fungsinya dideklarasikan langsung.
extern "C" esp_err_t esp_crt_bundle_attach(void *conf);

namespace {

constexpr uint8_t NET_WIFI_MAX = 3;
constexpr uint32_t NET_WIFI_RETRY_MS = 10000;
constexpr uint32_t NET_WIFI_CONNECT_TIMEOUT_MS = 15000;
// Jaringan yang gagal menyambung dilewati selama ini agar jaringan tersimpan lain dicoba (14 Des 2026).
constexpr uint32_t NET_WIFI_FAIL_COOLDOWN_MS = 60000;
// Perintah topik cmd terpanjang: WIFI ADD dengan SSID 32 byte dan password 64 byte (hex) = 202 karakter.
constexpr size_t NET_CMD_MAX = 224;
constexpr uint8_t NET_QUEUE_MAX = 50;
constexpr size_t NET_PAYLOAD_MAX = 400;
constexpr uint8_t NET_EVENT_MAX = 16;
constexpr uint8_t NET_SENT_MAX = 16;
const char NET_DEFAULT_HOST[] = "103-155-224-184.sslip.io";
constexpr uint16_t NET_DEFAULT_PORT = 8883;

struct WifiCred {
  char ssid[33];
  char pass[65];
};
WifiCred netWifi[NET_WIFI_MAX];
uint8_t netWifiCount = 0;
char netUser[65] = "";
char netPass[65] = "";
char netHost[65] = "";
uint16_t netPort = NET_DEFAULT_PORT;
Preferences netPrefs;
bool netPrefsReady = false;

const char *netDeviceId = "";
char netBoot[9] = "";
char topicEvent[80], topicLog[80], topicStatus[80], topicCmd[80];
char statusOnline[96], statusOffline[96];

enum WifiState : uint8_t { WIFI_ST_IDLE, WIFI_ST_SCANNING, WIFI_ST_CONNECTING, WIFI_ST_UP };
WifiState wifiState = WIFI_ST_IDLE;
uint32_t wifiStateMs = 0;
bool wifiRetryNow = true;
bool wifiNotFoundReported = false;
char wifiSsid[33] = "";
int8_t wifiSlot = -1;  // Indeks netWifi yang sedang dicoba; -1 bila daftar berubah sejak dicoba.
bool wifiFailed[NET_WIFI_MAX] = {};
uint32_t wifiFailMs[NET_WIFI_MAX] = {};

esp_mqtt_client_handle_t mqttClient = nullptr;
bool mqttUp = false;
int mqttRefusedCode = 0;  // Kode CONNACK penolakan terakhir; 0 bila belum ditolak atau akun sudah diganti.

// Event dari task esp-mqtt ke loop utama.
enum NetEventType : uint8_t { NEV_CONNECTED, NEV_DISCONNECTED, NEV_PUBLISHED, NEV_COMMAND, NEV_SENT,
                              NEV_COMMAND_TOO_LONG, NEV_REFUSED };
struct NetEvent {
  NetEventType type;
  int msgId;  // NEV_COMMAND_TOO_LONG: panjang perintah yang dibuang; NEV_REFUSED: kode penolakan broker.
  uint32_t seq;
  char data[NET_CMD_MAX];
};
NetEvent netEvents[NET_EVENT_MAX];
uint8_t netEventHead = 0, netEventCount = 0;
portMUX_TYPE netMux = portMUX_INITIALIZER_UNLOCKED;

// Antrean payload penting selama broker putus.
struct QueuedPayload {
  uint32_t seq;
  int qos;
  char json[NET_PAYLOAD_MAX];
};
QueuedPayload netQueue[NET_QUEUE_MAX];
uint8_t netQueueHead = 0, netQueueCount = 0;

struct SentPayload {
  int msgId;
  uint32_t seq;
};
SentPayload netSent[NET_SENT_MAX];
uint8_t netSentNext = 0;
int netAckedEarly[8] = {};  // PUBACK yang tiba sebelum msg_id-nya tercatat (task berbeda).
uint8_t netAckedEarlyNext = 0;

// Pesan untuk dipublish: kind 0 = topik event, 1 = topik log.
struct TxMessage {
  uint8_t kind;
  int8_t qos;
  uint32_t seq;
  char data[NET_PAYLOAD_MAX];
};
#ifdef NET_TX_TASK
QueueHandle_t netTxQueue = nullptr;     // loop -> task publish
QueueHandle_t netRetryQueue = nullptr;  // task publish -> loop (event QoS 1 yang gagal)
SemaphoreHandle_t netClientLock = nullptr;
#endif

// ---------- Utilitas ----------

int hexValue(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

// Hex UTF-8 -> teks. Gagal bila panjang ganjil, karakter bukan hex, byte nol, atau terlalu panjang.
bool hexDecode(const char *hex, char *out, size_t outSize, size_t minLen) {
  const size_t n = strlen(hex);
  if (n % 2 != 0 || n / 2 >= outSize || n / 2 < minLen) return false;
  for (size_t i = 0; i < n / 2; ++i) {
    const int hi = hexValue(hex[2 * i]), lo = hexValue(hex[2 * i + 1]);
    if (hi < 0 || lo < 0 || (hi == 0 && lo == 0)) return false;
    out[i] = static_cast<char>(hi * 16 + lo);
  }
  out[n / 2] = '\0';
  return true;
}

// Memecah argumen perintah (dipisah spasi). Mengembalikan jumlah token.
uint8_t splitArgs(char *text, char **args, uint8_t maxArgs) {
  uint8_t count = 0;
  char *p = text;
  while (*p && count < maxArgs) {
    while (*p == ' ') ++p;
    if (!*p) break;
    args[count++] = p;
    while (*p && *p != ' ') ++p;
    if (*p) *p++ = '\0';
  }
  return count;
}

void netSaveWifi() {
  if (!netPrefsReady) return;
  netPrefs.putUChar("wn", netWifiCount);
  char key[4];
  for (uint8_t i = 0; i < NET_WIFI_MAX; ++i) {
    snprintf(key, sizeof(key), "s%u", i);
    // isKey() dulu: remove()/getString() pada kunci yang tidak ada mencetak error core ke Serial.
    if (i < netWifiCount) netPrefs.putString(key, netWifi[i].ssid); else if (netPrefs.isKey(key)) netPrefs.remove(key);
    snprintf(key, sizeof(key), "p%u", i);
    if (i < netWifiCount) netPrefs.putString(key, netWifi[i].pass); else if (netPrefs.isKey(key)) netPrefs.remove(key);
  }
}

void netLoadConfig() {
  netWifiCount = netPrefsReady ? netPrefs.getUChar("wn", 0) : 0;
  if (netWifiCount > NET_WIFI_MAX) netWifiCount = 0;
  char key[4];
  for (uint8_t i = 0; i < netWifiCount; ++i) {
    snprintf(key, sizeof(key), "s%u", i);
    netPrefs.getString(key, netWifi[i].ssid, sizeof(netWifi[i].ssid));
    snprintf(key, sizeof(key), "p%u", i);
    netPrefs.getString(key, netWifi[i].pass, sizeof(netWifi[i].pass));
  }
  if (netPrefsReady) {
    if (netPrefs.isKey("mu")) netPrefs.getString("mu", netUser, sizeof(netUser));
    if (netPrefs.isKey("mp")) netPrefs.getString("mp", netPass, sizeof(netPass));
    if (netPrefs.isKey("mh")) netPrefs.getString("mh", netHost, sizeof(netHost));
    netPort = netPrefs.getUShort("mo", NET_DEFAULT_PORT);
  }
  if (netHost[0] == '\0') strcpy(netHost, NET_DEFAULT_HOST);
}

void netPushEvent(const NetEvent &event) {
  portENTER_CRITICAL(&netMux);
  if (netEventCount < NET_EVENT_MAX) {
    netEvents[(netEventHead + netEventCount) % NET_EVENT_MAX] = event;
    ++netEventCount;
  }
  portEXIT_CRITICAL(&netMux);
}

bool netPopEvent(NetEvent &event) {
  bool ok = false;
  portENTER_CRITICAL(&netMux);
  if (netEventCount > 0) {
    event = netEvents[netEventHead];
    netEventHead = (netEventHead + 1) % NET_EVENT_MAX;
    --netEventCount;
    ok = true;
  }
  portEXIT_CRITICAL(&netMux);
  return ok;
}

// Berjalan di task esp-mqtt: jangan cetak Serial atau sentuh state sensor di sini.
void mqttHandler(void *, esp_event_base_t, int32_t eventId, void *eventData) {
  esp_mqtt_event_handle_t e = static_cast<esp_mqtt_event_handle_t>(eventData);
  NetEvent event = {};
  switch (eventId) {
    case MQTT_EVENT_CONNECTED:
      esp_mqtt_client_subscribe(e->client, topicCmd, 1);
      esp_mqtt_client_publish(e->client, topicStatus, statusOnline, 0, 1, 1);
      event.type = NEV_CONNECTED;
      break;
    case MQTT_EVENT_DISCONNECTED:
      event.type = NEV_DISCONNECTED;
      break;
    case MQTT_EVENT_ERROR:
      if (e->error_handle == nullptr || e->error_handle->error_type != MQTT_ERROR_TYPE_CONNECTION_REFUSED) return;
      event.type = NEV_REFUSED;
      event.msgId = static_cast<int>(e->error_handle->connect_return_code);
      break;
    case MQTT_EVENT_PUBLISHED:
      event.type = NEV_PUBLISHED;
      event.msgId = e->msg_id;
      break;
    case MQTT_EVENT_DATA: {
      const size_t topicLen = strlen(topicCmd);
      if (e->topic_len != static_cast<int>(topicLen) || memcmp(e->topic, topicCmd, topicLen) != 0) return;
      if (e->data_len <= 0) return;
      if (e->data_len >= static_cast<int>(sizeof(event.data))) {
        event.type = NEV_COMMAND_TOO_LONG;  // Dicatat di loop; sebelum 14 Des 2026 dibuang diam-diam.
        event.msgId = e->data_len;
        break;
      }
      event.type = NEV_COMMAND;
      memcpy(event.data, e->data, e->data_len);
      event.data[e->data_len] = '\0';
      break;
    }
    default:
      return;
  }
  netPushEvent(event);
}

void netStopMqtt() {
  if (mqttClient == nullptr) return;
#ifdef NET_TX_TASK
  xSemaphoreTake(netClientLock, portMAX_DELAY);  // Task publish tidak boleh memakai klien yang dihapus.
#endif
  esp_mqtt_client_stop(mqttClient);
  esp_mqtt_client_destroy(mqttClient);
  mqttClient = nullptr;
  mqttUp = false;
  mqttRefusedCode = 0;
#ifdef NET_TX_TASK
  xSemaphoreGive(netClientLock);
#endif
}

void netStartMqtt() {
  if (mqttClient != nullptr || netUser[0] == '\0' || wifiState != WIFI_ST_UP) return;
  static char uri[100];
  snprintf(uri, sizeof(uri), "mqtts://%s:%u", netHost, static_cast<unsigned>(netPort));
  esp_mqtt_client_config_t config = {};
  config.uri = uri;
  config.client_id = netDeviceId;
  config.username = netUser;
  config.password = netPass;
  config.lwt_topic = topicStatus;
  config.lwt_msg = statusOffline;
  config.lwt_qos = 1;
  config.lwt_retain = 1;
  config.keepalive = 30;
  config.reconnect_timeout_ms = 10000;
  config.crt_bundle_attach = esp_crt_bundle_attach;  // Sertifikat broker diverifikasi.
  mqttClient = esp_mqtt_client_init(&config);
  if (mqttClient == nullptr) {
    logLine("[MQTT] Gagal membuat klien MQTT");
    return;
  }
  esp_mqtt_client_register_event(mqttClient, MQTT_EVENT_ANY, mqttHandler, nullptr);
  esp_mqtt_client_start(mqttClient);
  logLine("[MQTT] Menyambung ke %s:%u sebagai \"%s\"", netHost, static_cast<unsigned>(netPort), netUser);
}

void netRememberSent(int msgId, uint32_t seq) {
  netSent[netSentNext] = {msgId, seq};
  netSentNext = (netSentNext + 1) % NET_SENT_MAX;
}

#ifdef NET_TX_TASK
void netTxTask(void *) {
  static TxMessage m;
  for (;;) {
    if (xQueueReceive(netTxQueue, &m, portMAX_DELAY) != pdTRUE) continue;
    int msgId = -1;
    xSemaphoreTake(netClientLock, portMAX_DELAY);
    if (mqttClient != nullptr) {
      msgId = esp_mqtt_client_publish(mqttClient, m.kind == 0 ? topicEvent : topicLog, m.data, 0, m.qos, 0);
    }
    xSemaphoreGive(netClientLock);
    if (m.kind != 0 || m.qos == 0) continue;
    if (msgId > 0) {
      NetEvent event = {};
      event.type = NEV_SENT;
      event.msgId = msgId;
      event.seq = m.seq;
      netPushEvent(event);
    } else {
      xQueueSend(netRetryQueue, &m, 0);  // Loop memindahkannya ke antrean offline.
    }
  }
}
#endif

// Serahkan pesan ke publisher. false bila tidak dapat dikirim sekarang (antrean penuh/putus).
bool netTxSubmit(uint8_t kind, const char *data, uint32_t seq, int qos) {
  if (mqttClient == nullptr || !mqttUp || strlen(data) >= NET_PAYLOAD_MAX) return false;
#ifdef NET_TX_TASK
  static TxMessage m;  // Hanya dipakai dari loop.
  m.kind = kind;
  m.qos = static_cast<int8_t>(qos);
  m.seq = seq;
  strcpy(m.data, data);
  return xQueueSend(netTxQueue, &m, 0) == pdTRUE;
#else
  const int msgId = esp_mqtt_client_publish(mqttClient, kind == 0 ? topicEvent : topicLog, data, 0, qos, 0);
  if (msgId < 0) return false;
  if (kind == 0 && qos > 0) netRememberSent(msgId, seq);
  return true;
#endif
}

void netQueuePush(const char *json, uint32_t seq, int qos) {
  if (strlen(json) >= NET_PAYLOAD_MAX) {
    logLine("[MQTT] Payload seq=%lu terlalu panjang untuk antrean; dibuang", static_cast<unsigned long>(seq));
    return;
  }
  if (netQueueCount == NET_QUEUE_MAX) {
    logLine("[MQTT] Antrean penuh; payload seq=%lu dibuang", static_cast<unsigned long>(netQueue[netQueueHead].seq));
    netQueueHead = (netQueueHead + 1) % NET_QUEUE_MAX;
    --netQueueCount;
  }
  QueuedPayload &slot = netQueue[(netQueueHead + netQueueCount) % NET_QUEUE_MAX];
  slot.seq = seq;
  slot.qos = qos;
  strcpy(slot.json, json);
  ++netQueueCount;
}

void netFlushQueue() {
  if (netQueueCount == 0) return;
  logLine("[MQTT] Mengirim %u payload dari antrean", static_cast<unsigned>(netQueueCount));
  while (netQueueCount > 0 && mqttUp) {
    QueuedPayload &slot = netQueue[netQueueHead];
    if (!netTxSubmit(0, slot.json, slot.seq, slot.qos)) break;
    netQueueHead = (netQueueHead + 1) % NET_QUEUE_MAX;
    --netQueueCount;
  }
}

void netPrintIp() {
  const IPAddress ip = WiFi.localIP();
  logLine("[WIFI] Terhubung \"%s\" IP %u.%u.%u.%u RSSI %d dBm", wifiSsid, ip[0], ip[1], ip[2], ip[3],
          static_cast<int>(WiFi.RSSI()));
}

void netServiceWifi() {
  const uint32_t now = millis();
  switch (wifiState) {
    case WIFI_ST_IDLE: {
      if (netWifiCount == 0) return;
      if (!wifiRetryNow && static_cast<uint32_t>(now - wifiStateMs) < NET_WIFI_RETRY_MS) return;
      wifiRetryNow = false;
      WiFi.scanNetworks(true);
      wifiState = WIFI_ST_SCANNING;
      wifiStateMs = now;
      return;
    }
    case WIFI_ST_SCANNING: {
      const int found = WiFi.scanComplete();
      if (found == WIFI_SCAN_RUNNING) return;
      // Sinyal terkuat dipilih, kecuali jaringan yang baru gagal (password salah) masih dalam masa lewati.
      // Bila semua kandidat sedang dilewati, yang terkuat tetap dicoba.
      int best = -1, bestRssi = -1000, cooling = -1, coolingRssi = -1000;
      for (int i = 0; i < found; ++i) {
        for (uint8_t k = 0; k < netWifiCount; ++k) {
          if (strcmp(WiFi.SSID(i).c_str(), netWifi[k].ssid) != 0) continue;
          const int rssi = WiFi.RSSI(i);
          const bool skip = wifiFailed[k] && static_cast<uint32_t>(now - wifiFailMs[k]) < NET_WIFI_FAIL_COOLDOWN_MS;
          if (skip && rssi > coolingRssi) {
            cooling = k;
            coolingRssi = rssi;
          } else if (!skip && rssi > bestRssi) {
            best = k;
            bestRssi = rssi;
          }
        }
      }
      if (best < 0) {
        best = cooling;
        bestRssi = coolingRssi;
      }
      WiFi.scanDelete();
      wifiStateMs = now;
      if (best < 0) {
        if (!wifiNotFoundReported) logLine("[WIFI] Jaringan tersimpan tidak ditemukan; coba lagi tiap 10 detik");
        wifiNotFoundReported = true;
        wifiState = WIFI_ST_IDLE;
        return;
      }
      wifiNotFoundReported = false;
      strcpy(wifiSsid, netWifi[best].ssid);
      wifiSlot = static_cast<int8_t>(best);
      WiFi.begin(netWifi[best].ssid, netWifi[best].pass);
      logLine("[WIFI] Menyambung \"%s\" (RSSI %d dBm)", wifiSsid, bestRssi);
      wifiState = WIFI_ST_CONNECTING;
      return;
    }
    case WIFI_ST_CONNECTING:
      if (WiFi.status() == WL_CONNECTED) {
        if (wifiSlot >= 0) wifiFailed[wifiSlot] = false;
        wifiState = WIFI_ST_UP;
        netPrintIp();
        netStartMqtt();
      } else if (static_cast<uint32_t>(now - wifiStateMs) >= NET_WIFI_CONNECT_TIMEOUT_MS) {
        logLine("[WIFI] Gagal menyambung \"%s\" (password salah atau sinyal lemah)", wifiSsid);
        if (wifiSlot >= 0) {
          wifiFailed[wifiSlot] = true;
          wifiFailMs[wifiSlot] = now;
        }
        WiFi.disconnect();
        wifiState = WIFI_ST_IDLE;
        wifiStateMs = now;
      }
      return;
    case WIFI_ST_UP:
      if (WiFi.status() != WL_CONNECTED) {
        logLine("[WIFI] Putus dari \"%s\"", wifiSsid);
        wifiState = WIFI_ST_IDLE;
        wifiStateMs = now;
      }
      return;
  }
}

// Daftar jaringan berubah: indeks bergeser, jadi penanda gagal dan slot yang dicoba dikosongkan.
void netResetWifiFails() {
  memset(wifiFailed, 0, sizeof(wifiFailed));
  wifiSlot = -1;
}

bool netWifiActive(const char *ssid) { return wifiState == WIFI_ST_UP && strcmp(wifiSsid, ssid) == 0; }

void netReconnectWifi() {
  netStopMqtt();
  WiFi.disconnect();
  wifiState = WIFI_ST_IDLE;
  wifiRetryNow = true;
  wifiNotFoundReported = false;
}

void netPrintStatus() {
  if (wifiState == WIFI_ST_UP) netPrintIp();
  else logLine("[WIFI] Status: tidak terhubung; %u/%u jaringan tersimpan", static_cast<unsigned>(netWifiCount),
               static_cast<unsigned>(NET_WIFI_MAX));
  if (netUser[0] == '\0') logLine("[MQTT] Status: akun broker belum diisi; host %s:%u", netHost, static_cast<unsigned>(netPort));
  else logLine("[MQTT] Status: %s; host %s:%u; user \"%s\"; antrean %u", mqttUp ? "terhubung" : mqttRefusedCode ? "ditolak broker" : "putus", netHost,
               static_cast<unsigned>(netPort), netUser, static_cast<unsigned>(netQueueCount));
}

void netListWifi() {
  logLine("[WIFI] Tersimpan %u/%u jaringan", static_cast<unsigned>(netWifiCount), static_cast<unsigned>(NET_WIFI_MAX));
  for (uint8_t i = 0; i < netWifiCount; ++i) {
    char hex[67];
    size_t n = 0;
    for (const char *p = netWifi[i].ssid; *p && n + 2 < sizeof(hex); ++p, n += 2) {
      snprintf(hex + n, 3, "%02X", static_cast<unsigned char>(*p));
    }
    hex[n] = '\0';
    logLine("[WIFI] Jaringan %u hex=%s \"%s\"", static_cast<unsigned>(i + 1), hex, netWifi[i].ssid);
  }
}

}  // namespace

void netSetup(const char *deviceId) {
  netDeviceId = deviceId;
  snprintf(netBoot, sizeof(netBoot), "%08lX", static_cast<unsigned long>(esp_random()));
  snprintf(topicEvent, sizeof(topicEvent), "smartmarket/trolley/%s/event", deviceId);
  snprintf(topicLog, sizeof(topicLog), "smartmarket/trolley/%s/log", deviceId);
  snprintf(topicStatus, sizeof(topicStatus), "smartmarket/trolley/%s/status", deviceId);
  snprintf(topicCmd, sizeof(topicCmd), "smartmarket/trolley/%s/cmd", deviceId);
  snprintf(statusOnline, sizeof(statusOnline), "{\"device_id\":\"%s\",\"boot_id\":\"%s\",\"state\":\"online\"}",
           deviceId, netBoot);
  snprintf(statusOffline, sizeof(statusOffline), "{\"device_id\":\"%s\",\"boot_id\":\"%s\",\"state\":\"offline\"}",
           deviceId, netBoot);
#ifdef NET_TX_TASK
  netTxQueue = xQueueCreate(16, sizeof(TxMessage));
  netRetryQueue = xQueueCreate(8, sizeof(TxMessage));
  netClientLock = xSemaphoreCreateMutex();
  xTaskCreatePinnedToCore(netTxTask, "net_tx", 4096, nullptr, 1, nullptr, 0);
#endif
  netPrefsReady = netPrefs.begin("trolley_net", false);
  netLoadConfig();
  WiFi.persistent(false);
  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_STA);
  Serial.printf("Jaringan: boot_id=%s; %u jaringan Wi-Fi tersimpan; broker %s:%u; akun %s.\n", netBoot,
                static_cast<unsigned>(netWifiCount), netHost, static_cast<unsigned>(netPort),
                netUser[0] ? "ada" : "belum diisi");
  if (netWifiCount == 0) Serial.println("[WIFI] Belum ada jaringan tersimpan; isi dari Pengaturan dashboard.");
}

void netService(NetCommandHandler onCommand) {
  netServiceWifi();
  NetEvent event;
  while (netPopEvent(event)) {
    switch (event.type) {
      case NEV_CONNECTED:
        mqttUp = true;
        mqttRefusedCode = 0;
        logLine("[MQTT] Terhubung ke %s:%u", netHost, static_cast<unsigned>(netPort));
        netFlushQueue();
        break;
      case NEV_DISCONNECTED:
        if (mqttUp) logLine("[MQTT] Putus; menyambung ulang otomatis");
        mqttUp = false;
        break;
      case NEV_REFUSED:
        // Tanpa ini akun broker yang salah hanya terlihat sebagai "MQTT connect failed" (kejadian 14-15 Des 2026).
        mqttRefusedCode = event.msgId;
        if (event.msgId == MQTT_CONNECTION_REFUSE_BAD_USERNAME || event.msgId == MQTT_CONNECTION_REFUSE_NOT_AUTHORIZED) {
          logLine("[MQTT] Ditolak broker: user atau password salah (user \"%s\", kode %d)", netUser, event.msgId);
        } else {
          logLine("[MQTT] Ditolak broker: kode %d", event.msgId);
        }
        break;
      case NEV_SENT: {
        bool acked = false;
        for (int &id : netAckedEarly) {
          if (id == event.msgId) {
            id = 0;
            acked = true;
          }
        }
        // Hanya ke Serial: mengirim log ini ke broker akan menambah lalu lintas untuk setiap ACK.
        if (acked) Serial.printf("[MQTT] Terkirim seq=%lu\n", static_cast<unsigned long>(event.seq));
        else netRememberSent(event.msgId, event.seq);
        break;
      }
      case NEV_PUBLISHED: {
        bool found = false;
        for (SentPayload &s : netSent) {
          if (s.msgId == event.msgId && s.msgId != 0) {
            Serial.printf("[MQTT] Terkirim seq=%lu\n", static_cast<unsigned long>(s.seq));
            s.msgId = 0;
            found = true;
            break;
          }
        }
        if (!found) {
          netAckedEarly[netAckedEarlyNext] = event.msgId;
          netAckedEarlyNext = (netAckedEarlyNext + 1) % 8;
        }
        break;
      }
      case NEV_COMMAND: {
        char *cmd = event.data;
        while (*cmd == ' ') ++cmd;
        for (char *p = cmd; *p; ++p) {
          if (*p == '\r' || *p == '\n') *p = '\0';
          else *p = static_cast<char>(toupper(static_cast<unsigned char>(*p)));
        }
        char shown[NET_CMD_MAX];
        netRedactCommand(cmd, shown, sizeof(shown));  // logLine juga mem-publish ke topik log.
        logLine("[MQTT] Perintah dari topik cmd: %s", shown);
        if (*cmd) onCommand(cmd);
        break;
      }
      case NEV_COMMAND_TOO_LONG:
        logLine("[MQTT] Perintah dari topik cmd terlalu panjang (%d byte, maksimal %u); dibuang", event.msgId,
                static_cast<unsigned>(NET_CMD_MAX - 1));
        break;
    }
  }
#ifdef NET_TX_TASK
  static TxMessage failed;
  while (xQueueReceive(netRetryQueue, &failed, 0) == pdTRUE) netQueuePush(failed.data, failed.seq, failed.qos);
#endif
  if (mqttUp && netQueueCount > 0) netFlushQueue();
}

void netPublishEvent(const char *json, uint32_t seq, bool important, int qos) {
  if (netTxSubmit(0, json, seq, qos)) return;
  if (important) netQueuePush(json, seq, qos);
}

void netRedactCommand(const char *command, char *out, size_t outSize) {
  if (outSize == 0) return;
  const bool secret = (strncmp(command, "WIFI ", 5) == 0 || strncmp(command, "MQTT ", 5) == 0);
  const char *sub = secret ? strchr(command, ' ') : nullptr;
  while (sub != nullptr && *sub == ' ') ++sub;
  const char *args = sub != nullptr ? strchr(sub, ' ') : nullptr;
  while (args != nullptr && *args == ' ') ++args;
  if (args == nullptr || *args == '\0') {
    snprintf(out, outSize, "%s", command);
    return;
  }
  const char *subEnd = strchr(sub, ' ');
  snprintf(out, outSize, "%.4s %.*s (argumen disensor)", command, static_cast<int>(subEnd - sub), sub);
}

void logLine(const char *format, ...) {
  char line[256];
  va_list args;
  va_start(args, format);
  vsnprintf(line, sizeof(line), format, args);
  va_end(args);
  Serial.println(line);
  netTxSubmit(1, line, 0, 0);  // QoS 0, dibuang bila antrean publish penuh.
}

bool netHandleCommand(char *command, bool fromServer) {
  const bool isWifi = strncmp(command, "WIFI", 4) == 0 && (command[4] == ' ' || command[4] == '\0');
  const bool isMqtt = strncmp(command, "MQTT", 4) == 0 && (command[4] == ' ' || command[4] == '\0');
  const bool isNet = strcmp(command, "NET") == 0;
  if (!isWifi && !isMqtt && !isNet) return false;
  // Sejak 14 Des 2026 NET dan WIFI juga diterima dari topik cmd (dashboard daring). Akun dan alamat broker
  // tetap hanya dari Serial: satu karakter salah memutus ESP32 dari broker tanpa jalan perbaikan jarak jauh.
  if (fromServer && isMqtt) {
    logLine("[NET] Perintah MQTT hanya diterima dari Serial lokal");
    return true;
  }
  if (isNet) {
    netPrintStatus();
    return true;
  }
  char *args[4] = {};
  const uint8_t n = splitArgs(command + 4, args, 4);
  const char *sub = n > 0 ? args[0] : "";
  if (isWifi && strcmp(sub, "LIST") == 0) {
    netListWifi();
  } else if (isWifi && strcmp(sub, "ADD") == 0 && (n == 2 || n == 3)) {
    WifiCred cred = {};
    if (!hexDecode(args[1], cred.ssid, sizeof(cred.ssid), 1) ||
        (n == 3 && !hexDecode(args[2], cred.pass, sizeof(cred.pass), 0))) {
      logLine("[WIFI] Ditolak: SSID/password harus hex, SSID 1-32 byte, password maksimal 64 byte");
      return true;
    }
    if (fromServer && netWifiActive(cred.ssid)) {
      logLine("[WIFI] Ditolak dari jaringan: \"%s\" sedang dipakai; ubah lewat Serial lokal", cred.ssid);
      return true;
    }
    uint8_t slot = netWifiCount;
    for (uint8_t i = 0; i < netWifiCount; ++i) {
      if (strcmp(netWifi[i].ssid, cred.ssid) == 0) slot = i;
    }
    if (slot == NET_WIFI_MAX) {
      logLine("[WIFI] Ditolak: sudah %u jaringan tersimpan; hapus salah satu dulu", static_cast<unsigned>(NET_WIFI_MAX));
      return true;
    }
    netWifi[slot] = cred;
    if (slot == netWifiCount) ++netWifiCount;
    netResetWifiFails();
    netSaveWifi();
    logLine("[WIFI] Disimpan \"%s\" (%u/%u); menyambung ulang", cred.ssid, static_cast<unsigned>(netWifiCount),
            static_cast<unsigned>(NET_WIFI_MAX));
    netReconnectWifi();
  } else if (isWifi && strcmp(sub, "DEL") == 0 && n == 2) {
    char ssid[33];
    if (!hexDecode(args[1], ssid, sizeof(ssid), 1)) {
      logLine("[WIFI] Ditolak: SSID harus hex");
      return true;
    }
    if (fromServer && netWifiActive(ssid)) {
      logLine("[WIFI] Ditolak dari jaringan: \"%s\" sedang dipakai; hapus lewat Serial lokal", ssid);
      return true;
    }
    for (uint8_t i = 0; i < netWifiCount; ++i) {
      if (strcmp(netWifi[i].ssid, ssid) != 0) continue;
      for (uint8_t j = i + 1; j < netWifiCount; ++j) netWifi[j - 1] = netWifi[j];
      --netWifiCount;
      netResetWifiFails();
      netSaveWifi();
      logLine("[WIFI] Dihapus \"%s\" (%u/%u)", ssid, static_cast<unsigned>(netWifiCount), static_cast<unsigned>(NET_WIFI_MAX));
      if (strcmp(wifiSsid, ssid) == 0) netReconnectWifi();
      return true;
    }
    logLine("[WIFI] \"%s\" tidak ada di daftar", ssid);
  } else if (isMqtt && strcmp(sub, "USER") == 0 && n == 3) {
    char user[65], pass[65];
    if (!hexDecode(args[1], user, sizeof(user), 1) || !hexDecode(args[2], pass, sizeof(pass), 0)) {
      logLine("[MQTT] Ditolak: user/password harus hex, maksimal 64 byte");
      return true;
    }
    strcpy(netUser, user);
    strcpy(netPass, pass);
    if (netPrefsReady) {
      netPrefs.putString("mu", netUser);
      netPrefs.putString("mp", netPass);
    }
    logLine("[MQTT] Akun disimpan: user \"%s\"", netUser);
    netStopMqtt();
    netStartMqtt();
  } else if (isMqtt && strcmp(sub, "HOST") == 0 && n == 3) {
    char host[65];
    const long port = strtol(args[2], nullptr, 10);
    if (!hexDecode(args[1], host, sizeof(host), 1) || port < 1 || port > 65535) {
      logLine("[MQTT] Ditolak: host harus hex dan port 1-65535");
      return true;
    }
    strcpy(netHost, host);
    netPort = static_cast<uint16_t>(port);
    if (netPrefsReady) {
      netPrefs.putString("mh", netHost);
      netPrefs.putUShort("mo", netPort);
    }
    logLine("[MQTT] Broker disimpan: %s:%u", netHost, static_cast<unsigned>(netPort));
    netStopMqtt();
    netStartMqtt();
  } else {
    logLine("[NET] Format: WIFI ADD <ssid-hex> <pass-hex> | WIFI DEL <ssid-hex> | WIFI LIST | "
            "MQTT USER <user-hex> <pass-hex> | MQTT HOST <host-hex> <port> | NET");
  }
  return true;
}

const char *netBootId() { return netBoot; }
