// Wi-Fi + MQTT (esp-mqtt) untuk node sensor. Spec: docs/superpowers/specs/2026-12-12-mqtt-wifi-design.md
// Semua fungsi dipanggil dari loop utama; handler esp-mqtt hanya mengantrekan event.
#pragma once
#include <stddef.h>
#include <stdint.h>

typedef void (*NetCommandHandler)(char *command);

void netSetup(const char *deviceId);
// Wi-Fi non-blocking, event MQTT, dan perintah dari topik cmd (diteruskan ke onCommand).
void netService(NetCommandHandler onCommand);
// Payload JSON ke topik event. important: disimpan di antrean saat broker putus.
void netPublishEvent(const char *json, uint32_t seq, bool important, int qos);
// Cetak ke Serial dan kirim ke topik log (QoS 0, tanpa antrean). Tanpa newline di akhir format.
void logLine(const char *format, ...);
// WIFI/MQTT/NET. true bila perintah ini milik modul jaringan (diproses atau ditolak).
// fromServer (topik cmd atau RX): NET dan WIFI diterima, kecuali WIFI ADD/DEL untuk jaringan yang sedang
// dipakai; MQTT hanya dari Serial lokal.
bool netHandleCommand(char *command, bool fromServer);
// Salin perintah untuk dicetak: argumen WIFI/MQTT (SSID, password, akun dalam hex) diganti
// "(argumen disensor)". command sudah huruf besar.
void netRedactCommand(const char *command, char *out, size_t outSize);
const char *netBootId();
