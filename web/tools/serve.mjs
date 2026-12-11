// Server statis tanpa dependensi: node tools/serve.mjs [port]
// Web Serial butuh "secure context"; http://localhost termasuk.
// /api/log/* menulis log Serial, jurnal Sesi Uji, dan laporan bug ke rfid-v1/logs/ (lihat log-api.mjs).

import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticHandler } from './static.mjs';
import { createLogSink } from './logsink.mjs';
import { createLogApi } from './log-api.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
// LOG_DIR untuk pengujian; bawaan rfid-v1/logs/ (di luar folder web/ yang disajikan).
const LOG_ROOT = resolve(process.env.LOG_DIR ?? resolve(ROOT, '..', 'logs'));
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '127.0.0.1';

const serveStatic = createStaticHandler(ROOT);
const logApi = createLogApi({
  sink: createLogSink({ root: LOG_ROOT }),
  onError: (err) => console.error(`[log] ${err.message}`),
});

createServer(async (req, res) => {
  if (await logApi(req, res)) return;
  await serveStatic(req, res);
}).listen(PORT, HOST, () => {
  console.log(`Dashboard troli: http://localhost:${PORT}/`);
  console.log(`Mode demo:       http://localhost:${PORT}/?demo=1`);
  console.log(`Log disk:        ${LOG_ROOT}`);
  console.log('Buka di Chrome/Edge. Tutup Serial Monitor PlatformIO sebelum klik "Hubungkan Serial".');
});
