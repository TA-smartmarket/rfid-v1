// Umpan balik form Wi-Fi dan akun broker di Pengaturan (15 Des 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyNetLine, createNetState, netFeedback, netStatusRows, secretWarning } from '../js/net-config.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('form jaringan: akun broker diterima, ditolak, atau broker tidak terjangkau', () => {
  const cases = [
    ['[MQTT] Akun disimpan: user "akun"', 'mqtt', 'wait'],
    ['[MQTT] Menyambung ke 103-155-224-184.sslip.io:8883 sebagai "akun"', 'mqtt', 'wait'],
    ['[MQTT] Terhubung ke 103-155-224-184.sslip.io:8883', 'mqtt', 'ok'],
    ['[MQTT] Status: terhubung; host x:8883; user "akun"; antrean 0', 'mqtt', 'ok'],
    ['[MQTT] Ditolak broker: user atau password salah (user "akun", kode 5)', 'mqtt', 'bad'],
    ['[MQTT] Status: ditolak broker; host x:8883; user "akun"; antrean 0', 'mqtt', 'bad'],
    ['E (866210) MQTT_CLIENT: MQTT connect failed', 'mqtt', 'bad'],
    ['E (592985) MQTT_CLIENT: Error transport connect', 'mqtt', 'warn'],
    ['[WIFI] Disimpan "HP" (1/3); menyambung ulang', 'wifi', 'wait'],
    ['[WIFI] Terhubung "HP" IP 172.20.10.2 RSSI -47 dBm', 'wifi', 'ok'],
    ['[WIFI] Gagal menyambung "HP" (password salah atau sinyal lemah)', 'wifi', 'bad'],
    ['[WIFI] Jaringan tersimpan tidak ditemukan; coba lagi tiap 10 detik', 'wifi', 'warn'],
    ['[WIFI] Ditolak: sudah 3 jaringan tersimpan; hapus salah satu dulu', 'wifi', 'bad'],
  ];
  for (const [line, target, tone] of cases) {
    const f = netFeedback(line);
    assert.equal(f?.target, target, line);
    assert.equal(f.tone, tone, line);
    assert.ok(f.text.length > 5);
  }
  for (const line of ['[SENSOR] raw=1', '[MQTT] Terkirim seq=3', '[WIFI] Tersimpan 1/3 jaringan']) assert.equal(netFeedback(line), null, line);
});

test('form jaringan: penolakan broker masuk state chip', () => {
  const s = createNetState();
  assert.ok(applyNetLine(s, '[MQTT] Ditolak broker: user atau password salah (user "akun", kode 5)'));
  assert.equal(s.mqtt.state, 'refused');
  applyNetLine(s, '[MQTT] Terhubung ke x:8883');
  assert.equal(s.mqtt.state, 'up');
  applyNetLine(s, '[MQTT] Status: ditolak broker; host x:8883; user "akun"; antrean 2');
  assert.deepEqual(s.mqtt, { state: 'refused', queue: 2 });
});

test('form jaringan: salinan password yang mencurigakan diperingatkan, password tidak diubah', () => {
  assert.equal(secretWarning('rahasia-123'), null);
  assert.equal(secretWarning('dua kata'), null);
  for (const bad of ['"rahasia"', "'rahasia'", ' rahasia', 'rahasia ', 'rahasia\t', '"rahasia",']) {
    assert.match(secretWarning(bad), /tanda kutip|spasi/, bad);
  }
});

test('form jaringan: label kedua password berbeda, dapat dilihat, dan ada tempat hasil', () => {
  for (const text of ['PASSWORD WI-FI', 'PASSWORD BROKER', 'Simpan Wi-Fi', 'Simpan akun broker']) assert.ok(html.includes(text), text);
  for (const id of ['netPass', 'mqttPass']) assert.ok(html.includes(`data-reveal="${id}"`), id);
  for (const id of ['wifiResult', 'mqttResult']) assert.ok(html.includes(`id="${id}"`), id);
});

test('form jaringan: ringkasan membedakan hotspot dan user broker', () => {
  const s = createNetState();
  const view = () => netStatusRows(s).map((r) => `${r.value} ${r.text}`);
  assert.deepEqual(view(), ['— BELUM DICEK', '— BELUM DICEK']);
  // Urutan baris dari logs/serial/2026-12-15/094458_serial.log.
  applyNetLine(s, '[WIFI] Terhubung "HP" IP 172.20.10.2 RSSI -43 dBm');
  applyNetLine(s, '[MQTT] Menyambung ke 103-155-224-184.sslip.io:8883 sebagai "akun"');
  assert.deepEqual(view(), ['HP TERHUBUNG', 'akun MENUNGGU BROKER']);
  applyNetLine(s, '[MQTT] Terhubung ke 103-155-224-184.sslip.io:8883');
  assert.deepEqual(view(), ['HP TERHUBUNG', 'akun TERHUBUNG']);
  // Akun diganti: status lama tidak boleh menempel pada user baru.
  applyNetLine(s, '[MQTT] Akun disimpan: user "lain"');
  assert.deepEqual(view(), ['HP TERHUBUNG', 'lain MENUNGGU BROKER']);
  applyNetLine(s, 'E (866210) MQTT_CLIENT: MQTT connect failed');
  assert.deepEqual(view(), ['HP TERHUBUNG', 'lain DITOLAK BROKER']);
  applyNetLine(s, '[MQTT] Status: terhubung; host x:8883; user "akun"; antrean 0');
  applyNetLine(s, '[WIFI] Putus dari "HP"');
  assert.deepEqual(view(), ['— PUTUS', 'akun MENUNGGU WI-FI']);
  applyNetLine(s, '[MQTT] Status: akun broker belum diisi; host x:8883');
  assert.deepEqual(view(), ['— PUTUS', '— BELUM DIISI']);
  assert.match(netFeedback('[WIFI] Terhubung "HP" IP 172.20.10.2 RSSI -43 dBm').text, /^WI-FI TERHUBUNG/);
});

test('form jaringan: hotspot tidak kelihatan ditunjuk sebagai penyebab, bukan akun broker', () => {
  // Urutan baris dari logs/serial/2026-12-15/095629_serial.log.
  const s = createNetState();
  const view = () => netStatusRows(s).map((r) => `${r.value} ${r.text}`);
  const missing = '[WIFI] Jaringan tersimpan tidak ditemukan; coba lagi tiap 10 detik';
  applyNetLine(s, missing);
  assert.equal(view()[0], '— HOTSPOT TIDAK KELIHATAN');
  applyNetLine(s, '[WIFI] Disimpan "HP" (1/3); menyambung ulang');
  assert.equal(view()[0], 'HP MENCARI HOTSPOT');
  applyNetLine(s, missing);
  applyNetLine(s, '[MQTT] Akun disimpan: user "akun"');
  assert.deepEqual(view(), ['HP HOTSPOT TIDAK KELIHATAN', 'akun MENUNGGU WI-FI']);
  applyNetLine(s, '[WIFI] Status: tidak terhubung; 1/3 jaringan tersimpan');
  applyNetLine(s, '[MQTT] Status: putus; host x:8883; user "akun"; antrean 0');
  assert.deepEqual(view(), ['HP HOTSPOT TIDAK KELIHATAN', 'akun MENUNGGU WI-FI']);
  applyNetLine(s, '[WIFI] Menyambung "HP" (RSSI -18 dBm)');
  assert.equal(view()[0], 'HP MENYAMBUNG');
  applyNetLine(s, '[WIFI] Terhubung "HP" IP 172.20.10.2 RSSI -16 dBm');
  applyNetLine(s, '[MQTT] Menyambung ke x:8883 sebagai "akun"');
  assert.deepEqual(view(), ['HP TERHUBUNG', 'akun MENUNGGU BROKER']);
  applyNetLine(s, '[MQTT] Terhubung ke x:8883');
  assert.deepEqual(view(), ['HP TERHUBUNG', 'akun TERHUBUNG']);
  applyNetLine(s, '[WIFI] Gagal menyambung "HP" (password salah atau sinyal lemah)');
  assert.deepEqual(view(), ['HP GAGAL MENYAMBUNG', 'akun MENUNGGU WI-FI']);
  assert.match(netFeedback(missing).text, /TIDAK PERLU SIMPAN ULANG/);
});
