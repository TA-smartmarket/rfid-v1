// Halaman login dashboard daring: pesan gagal/tunggu dan tujuan sesudah login dibaca dari query string.
// Form dikirim biasa (POST /login) agar pengelola password di ponsel dapat menyimpannya.
const q = new URLSearchParams(location.search);
const next = q.get('next');
if (next && next.startsWith('/') && !next.startsWith('//')) document.getElementById('next').value = next;

const pesan = document.getElementById('pesan');
const show = (text) => {
  pesan.textContent = text;
  pesan.hidden = false;
};
if (q.has('gagal')) {
  show('USERNAME ATAU PASSWORD SALAH.');
  document.querySelector('input[name="password"]').focus();
} else if (q.has('tunggu')) {
  show('TERLALU BANYAK PERCOBAAN DARI ALAMAT INI. COBA LAGI 15 MENIT LAGI.');
}
