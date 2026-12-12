import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMqttAdapter, mqttCredentials, commandTopic, SUBSCRIPTIONS, NET_COMMAND_RE,
} from '../tools/bridge/mqtt-source.mjs';

const EVENT = 'smartmarket/trolley/TROLLEY_SENSOR_01/event';
const json = (seq, boot = '1A2B3C4D') => JSON.stringify({ device_id: 'TROLLEY_SENSOR_01', boot_id: boot, seq, event: 'ITEM_ADDED' });

test('bridge mqtt: event, log, status menjadi baris Serial; duplikat QoS 1 dibuang', () => {
  const lines = [];
  const a = createMqttAdapter({ onLine: (l) => lines.push(l) });
  a.handleMessage(EVENT, Buffer.from(json(5)));
  a.handleMessage(EVENT, Buffer.from(json(5)));            // Kiriman ulang broker.
  a.handleMessage(EVENT, Buffer.from(json(5, '0000BEEF')));  // Boot baru: seq sama tetap sah.
  a.handleMessage('smartmarket/trolley/TROLLEY_SENSOR_01/log', Buffer.from('[SENSOR] raw=1, sampel=10/10\n'));
  a.handleMessage('smartmarket/trolley/TROLLEY_SENSOR_01/status', Buffer.from('{"device_id":"TROLLEY_SENSOR_01","boot_id":"1A2B3C4D","state":"offline"}'));
  a.handleMessage('lain/topik', Buffer.from('x'));
  assert.equal(a.duplicates, 1);
  assert.deepEqual(lines, [json(5), json(5, '0000BEEF'), '[SENSOR] raw=1, sampel=10/10',
    '[MQTT-STATUS] TROLLEY_SENSOR_01 offline boot_id=1A2B3C4D']);
});

test('bridge mqtt: topik, akun dari env atau file lokal, perintah jaringan diblokir', () => {
  assert.deepEqual(SUBSCRIPTIONS, ['smartmarket/trolley/+/event', 'smartmarket/trolley/+/log', 'smartmarket/trolley/+/status']);
  assert.equal(commandTopic('TROLLEY_SENSOR_01'), 'smartmarket/trolley/TROLLEY_SENSOR_01/cmd');
  assert.deepEqual(mqttCredentials({ MQTT_USER: 'u', MQTT_PASS: 'p' }, () => ({ user: 'x', pass: 'y' })), { user: 'u', pass: 'p', url: undefined });
  assert.deepEqual(mqttCredentials({}, () => ({ user: 'x', pass: 'y' })), { user: 'x', pass: 'y', url: undefined });
  assert.equal(mqttCredentials({}, () => null), null);
  for (const cmd of ['WIFI ADD 4850', 'MQTT USER 61 62', 'NET']) assert.ok(NET_COMMAND_RE.test(cmd), cmd);
  for (const cmd of ['T', 'S', 'PING', 'NETWORK']) assert.ok(!NET_COMMAND_RE.test(cmd), cmd);
});
