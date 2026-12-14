import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toHex, fromHex, wifiAddCommand, wifiDelCommand, mqttUserCommand, mqttHostCommand,
  redactCommand, createNetState, applyNetLine,
} from '../js/net-config.js';
import { validatePayload } from '../js/protocol.js';
import { TrolleyState } from '../js/cart.js';
import { DemoFirmware } from '../js/sources/demo.js';

test('net-config: hex UTF-8 bolak-balik, huruf besar', () => {
  assert.equal(toHex('Kost Ris'), '4B6F737420526973');
  assert.equal(fromHex('4B6F737420526973'), 'Kost Ris');
  assert.equal(fromHex(toHex('Wi-Fi ☕ 5G')), 'Wi-Fi ☕ 5G');
  assert.equal(fromHex('ZZ'), null);
});

test('net-config: perintah WIFI/MQTT dan batas panjang sama dengan firmware', () => {
  assert.deepEqual(wifiAddCommand('HP', 'pw12345678'), { command: `WIFI ADD ${toHex('HP')} ${toHex('pw12345678')}` });
  assert.deepEqual(wifiAddCommand('Terbuka', ''), { command: `WIFI ADD ${toHex('Terbuka')}` });
  assert.ok(wifiAddCommand('', 'x').error);
  assert.ok(wifiAddCommand('S'.repeat(33), 'x').error);
  assert.ok(wifiAddCommand('HP', 'p'.repeat(65)).error);
  assert.ok(/^[A-Z0-9 ]+$/.test(wifiAddCommand('Kost Ris', 'rahasia').command), 'lolos filter bridge');
  assert.equal(wifiDelCommand('HP').command, `WIFI DEL ${toHex('HP')}`);
  assert.equal(mqttUserCommand('market', 'sandi').command, `MQTT USER ${toHex('market')} ${toHex('sandi')}`);
  assert.ok(mqttUserCommand('market', '').error);
  assert.equal(mqttHostCommand('broker.local', '1883').command, `MQTT HOST ${toHex('broker.local')} 1883`);
  assert.ok(mqttHostCommand('broker.local', '70000').error);
});

test('net-config: password tidak pernah lolos dari redactCommand', () => {
  const add = wifiAddCommand('Kost Ris', 'rahasia123').command;
  assert.equal(redactCommand(add), 'WIFI ADD "Kost Ris" ••••');
  assert.ok(!redactCommand(add).includes(toHex('rahasia123')));
  assert.equal(redactCommand(mqttUserCommand('market', 'sandi').command), 'MQTT USER "market" ••••');
  // RX meniru topik cmd (14 Des 2026): awalan RX tidak boleh meloloskan password.
  assert.equal(redactCommand(`RX ${add}`), 'RX WIFI ADD "Kost Ris" ••••');
  assert.equal(redactCommand(`rx  ${add.toLowerCase()}`), 'RX WIFI ADD "Kost Ris" ••••');
  assert.equal(redactCommand('T'), 'T');
  assert.equal(redactCommand(`WIFI DEL ${toHex('HP')}`), `WIFI DEL ${toHex('HP')}`);
});

test('net-config: status Wi-Fi/MQTT dan daftar jaringan dari log firmware', () => {
  const s = createNetState();
  assert.ok(applyNetLine(s, '[WIFI] Terhubung "HP" IP 192.168.1.5 RSSI -61 dBm'));
  assert.deepEqual(s.wifi, { connected: true, ssid: 'HP', ip: '192.168.1.5', rssi: -61 });
  applyNetLine(s, '[MQTT] Terhubung ke 103-155-224-184.sslip.io:8883');
  assert.equal(s.mqtt.state, 'up');
  applyNetLine(s, '[MQTT] Status: putus; host h:8883; user "market"; antrean 3');
  assert.deepEqual(s.mqtt, { state: 'down', queue: 3 });
  applyNetLine(s, '[WIFI] Tersimpan 2/3 jaringan');
  applyNetLine(s, `[WIFI] Jaringan 1 hex=${toHex('Kost Ris')} "Kost Ris"`);
  applyNetLine(s, `[WIFI] Jaringan 2 hex=${toHex('HP')} "HP"`);
  assert.deepEqual(s.networks, ['Kost Ris', 'HP']);
  applyNetLine(s, '[WIFI] Dihapus "HP" (1/3)');
  assert.deepEqual(s.networks, ['Kost Ris']);
  applyNetLine(s, '[WIFI] Putus dari "HP"');
  assert.equal(s.wifi.connected, false);
  assert.equal(applyNetLine(s, '[SENSOR] raw=1'), false);
});

test('protocol dan keranjang: boot_id divalidasi dan menandai restart', () => {
  const base = { device_id: 'T', seq: 1, uptime_ms: 5000, event: 'TELEMETRY', boot_id: '1A2B3C4D' };
  assert.equal(validatePayload(base), null);
  assert.equal(validatePayload({ ...base, boot_id: 'xyz' }), 'boot_id tidak sah');
  const t = new TrolleyState('T');
  t.apply({ ...base }, 0);
  t.apply({ ...base, seq: 2, uptime_ms: 9000 }, 1);
  const notes = t.apply({ ...base, seq: 3, uptime_ms: 9500, boot_id: '0000BEEF' }, 2);
  assert.ok(notes.some((n) => n.code === 'REBOOT' && n.message.includes('boot_id berubah')));
  assert.equal(t.counters.reboots, 1);
});

test('demo: perintah WIFI/MQTT/NET meniru firmware tanpa mencetak password', () => {
  let out = '';
  const fw = new DemoFirmware({ emit: (x) => { out += x; }, rng: () => 0.5, auto: false, startMs: 0 });
  fw.command(wifiAddCommand('HP', 'rahasia123').command);
  fw.command(mqttUserCommand('market', 'sandi').command);
  for (let t = 100; t <= 3000; t += 100) fw.advance(t);
  fw.command('RX WIFI LIST');
  fw.command('WIFI LIST');
  fw.command('NET');
  assert.ok(out.includes('[WIFI] Disimpan "HP" (1/3)'));
  assert.ok(out.includes('[WIFI] Terhubung "HP" IP 192.168.1.50 RSSI -58 dBm'));
  assert.ok(out.includes('[MQTT] Akun disimpan: user "market"'));
  // Sejak 14 Des 2026 RX (aturan topik cmd) menerima WIFI; MQTT tetap hanya dari Serial lokal.
  assert.ok(!out.includes('[NET] Perintah jaringan hanya diterima dari Serial lokal'));
  assert.ok(out.includes(`[WIFI] Jaringan 1 hex=${toHex('HP')} "HP"`));
  assert.ok(!out.includes('rahasia123') && !out.includes('sandi'));
  assert.ok(/"boot_id":"[0-9A-F]{8}"/.test(out) || out.includes('boot_id='));
});
