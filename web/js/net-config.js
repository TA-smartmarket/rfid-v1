// Perintah konfigurasi jaringan firmware (WIFI/MQTT/NET) dan status dari log [WIFI]/[MQTT].
// Murni: tanpa DOM. Argumen dikirim sebagai hex UTF-8 huruf besar karena firmware mengubah
// baris perintah ke huruf besar dan bridge hanya menerima karakter [A-Z0-9 _.:-].

const MASK = '••••';

export function toHex(text) {
  return [...new TextEncoder().encode(String(text))].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function fromHex(hex) {
  if (!/^(?:[0-9A-F]{2})*$/i.test(hex)) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return new TextDecoder().decode(bytes);
}

const byteLength = (text) => new TextEncoder().encode(String(text)).length;

// Mengembalikan { command } atau { error } (batas sama dengan firmware).
export function wifiAddCommand(ssid, password) {
  if (byteLength(ssid) < 1 || byteLength(ssid) > 32) return { error: 'SSID harus 1–32 byte.' };
  if (byteLength(password) > 64) return { error: 'Password Wi-Fi maksimal 64 byte.' };
  return { command: `WIFI ADD ${toHex(ssid)}${password ? ` ${toHex(password)}` : ''}` };
}

export function wifiDelCommand(ssid) {
  return { command: `WIFI DEL ${toHex(ssid)}` };
}

export function mqttUserCommand(user, password) {
  if (byteLength(user) < 1 || byteLength(user) > 64) return { error: 'User broker harus 1–64 byte.' };
  if (byteLength(password) < 1 || byteLength(password) > 64) return { error: 'Password broker harus 1–64 byte.' };
  return { command: `MQTT USER ${toHex(user)} ${toHex(password)}` };
}

export function mqttHostCommand(host, port) {
  const p = Number(port);
  if (byteLength(host) < 1 || byteLength(host) > 64) return { error: 'Host broker harus 1–64 byte.' };
  if (!Number.isInteger(p) || p < 1 || p > 65535) return { error: 'Port harus 1–65535.' };
  return { command: `MQTT HOST ${toHex(host)} ${p}` };
}

// Versi aman untuk konsol, log disk, sesi, dan laporan bug: password tidak pernah ditulis.
// Awalan RX (meniru topik cmd) ikut disensor.
export function redactCommand(command) {
  const m = /^(RX\s+)?(WIFI ADD|MQTT USER)\s+([0-9A-F]+)(?:\s+\S+)?\s*$/i.exec(String(command).trim());
  if (!m) return command;
  const name = fromHex(m[3]);
  return `${m[1] ? 'RX ' : ''}${m[2].toUpperCase().replace(/\s+/, ' ')} "${name ?? m[3]}" ${MASK}`;
}

// Meniru netRedactCommand() firmware (14 Des 2026): argumen WIFI/MQTT diganti "(argumen disensor)".
// Dipakai simulator untuk baris [RX-SIMULASI] dan [MQTT] Perintah dari topik cmd.
export function redactFirmwareCommand(command) {
  const m = /^(WIFI|MQTT) +(\S+) +\S/.exec(command);
  return m ? `${m[1]} ${m[2]} (argumen disensor)` : command;
}

// Hasil untuk form Pengaturan dari satu baris log: { target: 'wifi'|'mqtt', tone, text }, atau null.
// tone: wait (menunggu), ok, warn, bad. Baris MQTT_CLIENT berasal dari esp-mqtt dan hanya ada di Serial;
// dipakai agar firmware sebelum 15 Des 2026 (tanpa "[MQTT] Ditolak broker") juga memberi hasil.
const REFUSED = 'DITOLAK BROKER · USER ATAU PASSWORD SALAH';
const FEEDBACK = [
  [/^\[MQTT\] Akun disimpan/, 'mqtt', 'wait', () => 'TERSIMPAN DI ESP32 · MENUNGGU WI-FI ESP32'],
  [/^\[MQTT\] Broker disimpan/, 'mqtt', 'wait', () => 'ALAMAT BROKER TERSIMPAN · MENUNGGU WI-FI ESP32'],
  [/^\[MQTT\] Menyambung ke/, 'mqtt', 'wait', () => 'TERSIMPAN DI ESP32 · MENUNGGU JAWABAN BROKER…'],
  [/^\[MQTT\] (?:Terhubung|Status: terhubung)/, 'mqtt', 'ok', () => 'DITERIMA BROKER · ESP32 TERHUBUNG'],
  [/^\[MQTT\] Ditolak broker: (?!user)(.*)/, 'mqtt', 'bad', (m) => `DITOLAK BROKER · ${m[1].toUpperCase()}`],
  [/^\[MQTT\] (?:Ditolak broker|Status: ditolak broker)/, 'mqtt', 'bad', () => REFUSED],
  [/MQTT_CLIENT: MQTT connect failed/, 'mqtt', 'bad', () => REFUSED],
  [/MQTT_CLIENT: Error transport connect/, 'mqtt', 'warn', () => 'BROKER TIDAK TERJANGKAU · CEK INTERNET HOTSPOT'],
  [/^\[MQTT\] Status: akun broker belum diisi/, 'mqtt', 'warn', () => 'AKUN BROKER BELUM DIISI'],
  [/^\[MQTT\] (Ditolak: .*)/, 'mqtt', 'bad', (m) => m[1]],
  [/^\[WIFI\] Disimpan "(.*)" \(/, 'wifi', 'wait', (m) => `"${m[1]}" TERSIMPAN DI ESP32 · MENCARI JARINGAN…`],
  [/^\[WIFI\] Menyambung "(.*)" \(/, 'wifi', 'wait', (m) => `MENYAMBUNG KE WI-FI "${m[1]}"…`],
  [/^\[WIFI\] Terhubung "(.*)" IP/, 'wifi', 'ok', (m) => `WI-FI TERHUBUNG KE "${m[1]}"`],
  [/^\[WIFI\] Gagal menyambung "(.*)" \(/, 'wifi', 'bad', (m) => `GAGAL KE WI-FI "${m[1]}" · PASSWORD SALAH ATAU SINYAL LEMAH`],
  [/^\[WIFI\] Jaringan tersimpan tidak ditemukan/, 'wifi', 'warn', () => 'JARINGAN TIDAK KELIHATAN · NYALAKAN HOTSPOT 2,4 GHZ'],
  [/^\[WIFI\] (Ditolak.*)/, 'wifi', 'bad', (m) => m[1]],
];
export function netFeedback(line) {
  for (const [re, target, tone, text] of FEEDBACK) {
    const m = re.exec(line);
    if (m) return { target, tone, text: text(m) };
  }
  return null;
}

// Password hasil salin-tempel sering membawa tanda kutip atau spasi (misalnya dari mqtt.local.json).
// Hanya memperingatkan; nilainya tidak diubah karena bisa saja memang bagian dari password.
export function secretWarning(secret) {
  if (/^["']|["'],?$/.test(secret)) return 'Password diawali atau diakhiri tanda kutip.';
  if (/^\s|\s$/.test(secret)) return 'Password diawali atau diakhiri spasi.';
  return null;
}

// wifi.connected null = belum ada laporan dari ESP32. brokerUser = akun broker yang tersimpan di ESP32.
export function createNetState() {
  return { wifi: { connected: null, ssid: null, ip: null, rssi: null }, mqtt: { state: 'unknown', queue: 0 }, brokerUser: null, networks: [] };
}

// Dua baris ringkasan di Pengaturan. Hotspot dan akun broker ditampilkan berdampingan karena
// nama hotspot pernah dikira sebagai user broker (15 Des 2026).
const MQTT_STATUS = {
  unknown: ['', 'BELUM DICEK'], connecting: ['wait', 'MENUNGGU BROKER'], up: ['ok', 'TERHUBUNG'],
  down: ['warn', 'PUTUS'], refused: ['bad', 'DITOLAK BROKER'], unset: ['warn', 'BELUM DIISI'],
};
export function netStatusRows({ wifi, mqtt, brokerUser }) {
  const [wifiTone, wifiText] = wifi.connected === null ? ['', 'BELUM DICEK'] : wifi.connected ? ['ok', 'TERHUBUNG'] : ['warn', 'PUTUS'];
  const [mqttTone, mqttText] = MQTT_STATUS[mqtt.state];
  return [
    { label: 'WI-FI (HOTSPOT)', value: wifi.ssid ?? '—', tone: wifiTone, text: wifiText },
    { label: 'BROKER MQTT (USER)', value: brokerUser ?? '—', tone: mqttTone, text: mqttText },
  ];
}

// Memperbarui state dari satu baris log firmware. Mengembalikan true bila state berubah.
export function applyNetLine(state, line) {
  let m;
  if ((m = /^\[MQTT\] .*?(?:user|sebagai) "(.*)"/.exec(line))) state.brokerUser = m[1];
  if ((m = /^\[WIFI\] Terhubung "(.*)" IP (\S+) RSSI (-?\d+) dBm/.exec(line))) {
    state.wifi = { connected: true, ssid: m[1], ip: m[2], rssi: Number(m[3]) };
  } else if (/^\[WIFI\] (Putus|Status: tidak terhubung|Gagal menyambung)/.test(line)) {
    state.wifi = { connected: false, ssid: null, ip: null, rssi: null };
    if (state.mqtt.state === 'up') state.mqtt.state = 'down';
  } else if ((m = /^\[WIFI\] Tersimpan (\d+)\/\d+ jaringan/.exec(line))) {
    state.networks = [];
  } else if ((m = /^\[WIFI\] Jaringan \d+ hex=([0-9A-F]+) /.exec(line))) {
    const ssid = fromHex(m[1]);
    if (ssid !== null && !state.networks.includes(ssid)) state.networks.push(ssid);
  } else if ((m = /^\[WIFI\] Disimpan "(.*)" \(/.exec(line))) {
    if (!state.networks.includes(m[1])) state.networks.push(m[1]);
  } else if ((m = /^\[WIFI\] Dihapus "(.*)" \(/.exec(line))) {
    state.networks = state.networks.filter((s) => s !== m[1]);
  } else if (/^\[MQTT\] Terhubung/.test(line) || /^\[MQTT\] Status: terhubung/.test(line)) {
    state.mqtt = { ...state.mqtt, state: 'up' };
  } else if (/^\[MQTT\] (Akun disimpan|Broker disimpan|Menyambung ke)/.test(line)) {
    // Firmware memutus sambungan lama lebih dulu, jadi status "terhubung" sebelumnya tidak berlaku lagi.
    state.mqtt = { ...state.mqtt, state: 'connecting' };
  } else if (/^\[MQTT\] (Ditolak broker|Status: ditolak broker)|MQTT_CLIENT: MQTT connect failed/.test(line)) {
    state.mqtt = { ...state.mqtt, state: 'refused' };
  } else if (/^\[MQTT\] (Putus|Status: putus)/.test(line)) {
    state.mqtt = { ...state.mqtt, state: 'down' };
  } else if (/^\[MQTT\] Status: akun broker belum diisi/.test(line)) {
    state.mqtt = { ...state.mqtt, state: 'unset' };
    state.brokerUser = null;
  } else {
    return false;
  }
  if ((m = /antrean (\d+)/.exec(line))) state.mqtt.queue = Number(m[1]);
  return true;
}
