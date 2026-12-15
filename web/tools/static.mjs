// Penyaji file statis bersama untuk serve.mjs dan bridge.mjs (tanpa dependensi).

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

// Folder yang tidak perlu disajikan ke browser.
const BLOCKED = ['tools', 'test', 'node_modules'];

// Caddy menambahkan akhiran kompresi (misalnya "abc-gzip") atau W/ pada ETag; keduanya diabaikan saat mencocokkan.
const bareTag = (tag) => tag.trim().replace(/^W\//, '').replace(/-(?:gzip|br|zstd)"$/, '"');

export function createStaticHandler(root) {
  return async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      let path = normalize(join(root, decodeURIComponent(url.pathname)));
      const inside = path === root || path.startsWith(root + sep);
      const top = path.slice(root.length + 1).split(sep)[0];
      if (!inside || BLOCKED.includes(top)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      if ((await stat(path).catch(() => null))?.isDirectory()) path = join(path, 'index.html');
      const body = await readFile(path);
      const etag = `"${createHash('sha1').update(body).digest('hex')}"`;
      // Pustaka dan font jarang berubah: ponsel tidak perlu menanyakannya lagi selama 7 hari.
      const cache = { ETag: etag, 'Cache-Control': top === 'vendor' ? 'max-age=604800' : 'no-cache' };
      if (String(req.headers['if-none-match'] ?? '').split(',').some((t) => bareTag(t) === etag)) {
        res.writeHead(304, cache).end();
        return;
      }
      res.writeHead(200, {
        ...cache,
        'Content-Type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Tidak ditemukan');
    }
  };
}
