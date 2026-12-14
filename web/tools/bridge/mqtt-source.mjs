// Adaptor broker MQTT -> baris Serial untuk bridge.mjs --mqtt (spec MQTT 12 Desember 2026).
// Topik: smartmarket/trolley/<device_id>/{event,log,status,cmd}. Murni kecuali connectMqtt().

export const DEFAULT_MQTT_URL = 'mqtts://103-155-224-184.sslip.io:8883';
export const TOPIC_PREFIX = 'smartmarket/trolley';
export const SUBSCRIPTIONS = ['event', 'log', 'status'].map((k) => `${TOPIC_PREFIX}/+/${k}`);
// Perintah konfigurasi jaringan (WIFI/MQTT/NET).
export const NET_COMMAND_RE = /^(WIFI|MQTT)(\s|$)|^NET$/;

// Perintah yang boleh diteruskan ke topik cmd (14 Des 2026, spec dashboard daring bagian 4): T, S, PING,
// wizard C/X/massa, NET, WIFI LIST/ADD/DEL. MQTT HOST/USER, CAL <gram>, H, dan R tidak pernah lewat broker.
// SSID 1-32 byte dan password maksimal 64 byte, dalam hex.
const SERVER_COMMAND_RE = new RegExp('^(?:T|TARE|S|STATUS|PING|C|X|NET|WIFI LIST|' +
  'WIFI ADD [0-9A-F]{2,64}(?: [0-9A-F]{0,128})?|WIFI DEL [0-9A-F]{2,64}|\\d{1,5}(?:\\.\\d{1,3})?)$');
export const isServerCommand = (cmd) => SERVER_COMMAND_RE.test(cmd);

export const commandTopic = (deviceId) => `${TOPIC_PREFIX}/${deviceId}/cmd`;

// onLine(line): satu baris seperti keluaran Serial ESP32.
export function createMqttAdapter({ onLine, dedupMax = 2000 }) {
  const seen = new Map();   // boot_id -> Set(seq)
  let seenCount = 0;
  return {
    duplicates: 0,
    handleMessage(topic, payload) {
      const parts = String(topic).split('/');
      if (parts.length !== 4 || `${parts[0]}/${parts[1]}` !== TOPIC_PREFIX) return;
      const [, , deviceId, kind] = parts;
      const text = String(payload).replace(/[\r\n]+$/, '');
      if (kind === 'log') {
        if (text) onLine(text);
      } else if (kind === 'event') {
        let p;
        try { p = JSON.parse(text); } catch { onLine(text); return; }
        if (typeof p.boot_id === 'string' && Number.isInteger(p.seq)) {
          let set = seen.get(p.boot_id);
          if (!set) seen.set(p.boot_id, (set = new Set()));
          if (set.has(p.seq)) { this.duplicates += 1; return; }   // QoS 1 / antrean: kiriman ganda.
          set.add(p.seq);
          if (++seenCount > dedupMax) { seen.clear(); seenCount = 0; seen.set(p.boot_id, new Set([p.seq])); }
        }
        onLine(text);
      } else if (kind === 'status') {
        let s = {};
        try { s = JSON.parse(text); } catch { /* teks biasa */ }
        onLine(`[MQTT-STATUS] ${deviceId} ${s.state ?? text}${s.boot_id ? ` boot_id=${s.boot_id}` : ''}`);
      }
    },
  };
}

// Akun broker dari variabel lingkungan atau file lokal yang diabaikan git; tidak lewat argumen CLI.
export function mqttCredentials(env, readLocal) {
  if (env.MQTT_USER && env.MQTT_PASS) return { user: env.MQTT_USER, pass: env.MQTT_PASS, url: env.MQTT_URL };
  const local = readLocal();
  if (local?.user && local?.pass) return { user: local.user, pass: local.pass, url: local.url };
  return null;
}

export async function connectMqtt({ url, user, pass, onLine, log = console.log }) {
  const { default: mqtt } = await import('mqtt');
  const adapter = createMqttAdapter({ onLine });
  const client = mqtt.connect(url, { username: user, password: pass, reconnectPeriod: 5000, clientId: `bridge-${process.pid}` });
  client.on('connect', () => {
    log(`[mqtt] Tersambung ke ${url}`);
    client.subscribe(SUBSCRIPTIONS, { qos: 1 });
  });
  client.on('reconnect', () => log('[mqtt] Menyambung ulang…'));
  client.on('error', (err) => log(`[mqtt] Error: ${err.message}`));
  client.on('message', (topic, payload) => adapter.handleMessage(topic, payload));
  return {
    adapter,
    publishCommand(deviceId, cmd) { client.publish(commandTopic(deviceId), cmd, { qos: 1 }); },
  };
}
