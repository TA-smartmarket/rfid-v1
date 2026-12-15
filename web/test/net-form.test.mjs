// Umpan balik form Wi-Fi dan akun broker di Pengaturan (15 Des 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyNetLine, createNetState, netFeedback, secretWarning } from '../js/net-config.js';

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
