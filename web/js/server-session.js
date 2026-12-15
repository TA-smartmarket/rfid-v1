// Dashboard daring (bridge.mjs --server, 14 Des 2026): cek sesi login lewat /api/sesi.
// Browser tidak dapat membaca status 401 dari handshake WebSocket, jadi halaman bertanya dulu ke sini.
//   200 { mode: 'server', user }  -> mode server (tombol KELUAR tampil, form broker disembunyikan)
//   401                           -> pindah ke /login?next=<halaman ini>
//   lainnya (404 dari serve.mjs atau bridge mode laptop, atau gagal) -> mode laptop
export const sameHostWsUrl = (loc = globalThis.location) => `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`;

export async function checkServerSession({ fetchImpl = globalThis.fetch, loc = globalThis.location } = {}) {
  let res;
  try {
    res = await fetchImpl('/api/sesi', { cache: 'no-store', credentials: 'same-origin' });
  } catch {
    return { mode: 'lokal' };
  }
  if (res.status === 401) {
    loc.assign(`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`);
    return { mode: 'login' };
  }
  if (!res.ok) return { mode: 'lokal' };
  try {
    const body = await res.json();
    return body?.mode === 'server' && typeof body.user === 'string' ? { mode: 'server', user: body.user } : { mode: 'lokal' };
  } catch {
    return { mode: 'lokal' };
  }
}
