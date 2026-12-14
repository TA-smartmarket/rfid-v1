// API lokal /api/log/* untuk serve.mjs: validasi request lalu memanggil logsink.mjs.
// Hanya menerima request dari laptop ini (loopback). Browser tidak pernah mengirim path.
// Spec: docs/superpowers/specs/2026-12-11-log-disk-dan-laporan-bug-design.md bagian 6.

export const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_LINES = 5000;
const MAX_TEXT = 4096;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function readBody(req, limit) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;   // Sisa body dibuang; socket tidak diputus agar respons 413 terkirim.
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        reject(new HttpError(413, `body lebih dari ${limit} byte`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!tooLarge) resolveBody(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

const str = (v, max, name, { required = false } = {}) => {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, `${name} wajib diisi`);
    return '';
  }
  if (typeof v !== 'string' || v.length > max) throw new HttpError(400, `${name} tidak sah`);
  return v;
};
const num = (v, name) => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new HttpError(400, `${name} tidak sah`);
  return v;
};

const ROUTES = {
  open(sink, body) {
    return sink.openConnection({
      source: str(body.source, 20, 'source', { required: true }),
      page: str(body.page, 500, 'page'),
      startedAt: num(body.startedAt, 'startedAt'),
    });
  },
  lines(sink, body) {
    const id = str(body.id, 80, 'id', { required: true });
    if (!Array.isArray(body.lines) || body.lines.length > MAX_LINES) throw new HttpError(400, 'lines tidak sah');
    const lines = body.lines.map((l, i) => {
      if (!l || typeof l !== 'object') throw new HttpError(400, `lines[${i}] tidak sah`);
      return {
        t: num(l.t, `lines[${i}].t`) ?? Date.now(),
        dir: l.dir === '>' || l.dir === '#' ? l.dir : '<',
        text: str(l.text, MAX_TEXT, `lines[${i}].text`),
      };
    });
    const result = sink.appendLines(id, lines);
    if (!result) throw new HttpError(410, 'id koneksi tidak dikenal; buka ulang');
    return { ok: true, ...result };
  },
  session(sink, body) {
    const pngBase64 = str(body.pngBase64, MAX_BODY_BYTES, 'pngBase64');
    return sink.writeSession({
      name: str(body.name, 80, 'name'),
      type: str(body.type, 40, 'type'),
      readme: str(body.readme, 200000, 'readme', { required: true }),
      csv: str(body.csv, MAX_BODY_BYTES, 'csv'),
      png: pngBase64 ? Buffer.from(pngBase64, 'base64') : null,
      startedAt: num(body.startedAt, 'startedAt'),
      stoppedAt: num(body.stoppedAt, 'stoppedAt'),
    });
  },
  bug(sink, body) {
    if (body.state !== undefined && (body.state === null || typeof body.state !== 'object')) {
      throw new HttpError(400, 'state tidak sah');
    }
    return sink.writeBug({
      title: str(body.title, 60, 'title', { required: true }),
      readme: str(body.readme, 200000, 'readme', { required: true }),
      log: str(body.log, MAX_BODY_BYTES, 'log'),
      eventsCsv: str(body.eventsCsv, MAX_BODY_BYTES, 'eventsCsv'),
      state: body.state ?? {},
      consoleText: str(body.consoleText, 200000, 'consoleText'),
    });
  },
};

function send(res, status, data) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (status === 413) headers.Connection = 'close';
  res.writeHead(status, headers);
  res.end(JSON.stringify(data));
}

// Mengembalikan handler (req, res) => true bila request ditangani, false bila bukan /api/log/.
export function createLogApi({ sink, maxBody = MAX_BODY_BYTES, onError = () => {} }) {
  return async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (!path.startsWith('/api/log/')) return false;
    try {
      if (!LOOPBACK.has(req.socket.remoteAddress)) throw new HttpError(403, 'hanya dari laptop ini');
      const route = ROUTES[path.slice('/api/log/'.length)];
      if (!route) throw new HttpError(404, 'endpoint tidak ada');
      if (req.method !== 'POST') throw new HttpError(405, 'pakai POST');
      let body;
      try {
        body = JSON.parse(await readBody(req, maxBody));
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(400, 'JSON rusak');
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'body harus objek JSON');
      send(res, 200, route(sink, body));
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) onError(err);
      if (!res.headersSent) send(res, status, { error: status === 500 ? `gagal menulis log: ${err.message}` : err.message });
    }
    return true;
  };
}
