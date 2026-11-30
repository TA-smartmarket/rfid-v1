// Server statis tanpa dependensi: node tools/serve.mjs [port]
// Web Serial butuh "secure context"; http://localhost termasuk.

import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticHandler } from './static.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '127.0.0.1';

createServer(createStaticHandler(ROOT)).listen(PORT, HOST, () => {
  console.log(`Dashboard troli: http://localhost:${PORT}/`);
  console.log(`Mode demo:       http://localhost:${PORT}/?demo=1`);
  console.log('Buka di Chrome/Edge. Tutup Serial Monitor PlatformIO sebelum klik "Hubungkan Serial".');
});
