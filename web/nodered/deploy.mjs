// Deploy flow smart-market-sensor.json ke Node-RED tanpa menyentuh tab lain.
//
//   NR_URL=https://host NR_USER=... NR_PASS=... NR_MQTT_USER=... NR_MQTT_PASS=... node deploy.mjs [flow.json]
//
// Node milik flow ini (id sama atau berada di tab ini) diganti; node lain dipertahankan.
// Deploy memakai `rev`, jadi ditolak (409) bila ada orang lain deploy di antara baca dan tulis.
// Butuh paket @flowfuse/node-red-dashboard di palette Node-RED.
import { readFileSync } from 'node:fs';

const { NR_URL, NR_USER, NR_PASS } = process.env;
if (!NR_URL || !NR_USER || !NR_PASS) {
  console.error('Isi NR_URL, NR_USER, dan NR_PASS.');
  process.exit(1);
}
const file = process.argv[2] ?? new URL('./smart-market-sensor.json', import.meta.url);
const flow = JSON.parse(readFileSync(file, 'utf8'));
const mine = new Set(flow.map((n) => n.id));
const tab = flow.find((n) => n.type === 'tab').id;

const tokRes = await fetch(`${NR_URL}/auth/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    client_id: 'node-red-admin', grant_type: 'password', scope: '*', username: NR_USER, password: NR_PASS,
  }),
});
if (!tokRes.ok) {
  console.error(`Login Node-RED gagal: HTTP ${tokRes.status}`);
  process.exit(1);
}
const auth = { Authorization: `Bearer ${(await tokRes.json()).access_token}`, 'Node-RED-API-Version': 'v2' };

const cur = await fetch(`${NR_URL}/flows`, { headers: auth }).then((r) => r.json());
// Dashboard 2.0 hanya mendukung satu ui-base. Bila sudah ada milik flow lain, jangan bentrok.
const otherBase = cur.flows.filter((n) => n.type === 'ui-base' && !mine.has(n.id));
if (otherBase.length) {
  console.error(`Sudah ada ui-base lain (${otherBase.map((n) => `${n.name} ${n.path}`).join(', ')}). ` +
    'Arahkan ui-page di flow ini ke ui-base tersebut lewat editor, lalu ekspor ulang.');
  process.exit(1);
}
// Kredensial broker MQTT hanya dari variabel lingkungan, tidak pernah dari file flow.
const { NR_MQTT_USER, NR_MQTT_PASS } = process.env;
for (const n of flow) {
  if (n.type !== 'mqtt-broker') continue;
  if (NR_MQTT_USER && NR_MQTT_PASS) n.credentials = { user: NR_MQTT_USER, password: NR_MQTT_PASS };
  else console.warn('NR_MQTT_USER/NR_MQTT_PASS kosong: isi akun broker lewat editor Node-RED.');
}
const kept = cur.flows.filter((n) => !mine.has(n.id) && n.z !== tab);
console.log(`Flow sekarang ${cur.flows.length} node; ${kept.length} dipertahankan, ${flow.length} dari file ini.`);

const res = await fetch(`${NR_URL}/flows`, {
  method: 'POST',
  headers: { ...auth, 'content-type': 'application/json', 'Node-RED-Deployment-Type': 'flows' },
  body: JSON.stringify({ rev: cur.rev, flows: [...kept, ...flow] }),
});
console.log(`Deploy: HTTP ${res.status} ${await res.text()}`);
if (!res.ok) process.exit(1);
const page = flow.find((n) => n.type === 'ui-page');
console.log(`Dashboard: ${NR_URL}/dashboard${page?.path ?? ''}`);
