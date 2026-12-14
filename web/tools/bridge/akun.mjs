// Buat atau ganti akun login dashboard daring (bridge.mjs --server).
//
//   node akun.mjs <user>            password ditanya (tidak tampil); minimal 8 karakter
//   echo "<password>" | node akun.mjs <user>     tanpa terminal interaktif (misalnya lewat SSH)
//
// Menulis auth.local.json (diabaikan git): user, salt, hash scrypt, dan kunci HMAC sesi.
// Kunci HMAC selalu baru, jadi menjalankan ulang perintah ini mengeluarkan semua sesi yang sedang login.
// Bridge yang sedang berjalan perlu di-restart agar membaca akun baru.
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createAccount, MIN_PASSWORD } from './auth.mjs';

export const AUTH_FILE = fileURLToPath(new URL('./auth.local.json', import.meta.url));

function askHidden(prompt) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.stdoutMuted = false;
    rl._writeToOutput = (s) => { if (!rl.stdoutMuted || s.includes(prompt)) process.stdout.write(s); };
    rl.question(prompt, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
    rl.stdoutMuted = true;
  });
}

async function readPiped() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text.split(/\r?\n/)[0];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const user = process.argv[2];
  if (!user) {
    console.error('Pakai: node akun.mjs <user>');
    process.exit(1);
  }
  let password;
  if (process.stdin.isTTY) {
    password = await askHidden(`Password baru untuk "${user}" (minimal ${MIN_PASSWORD} karakter): `);
    if (await askHidden('Ulangi password: ') !== password) {
      console.error('Password tidak sama. Tidak ada yang diubah.');
      process.exit(1);
    }
  } else {
    password = await readPiped();
  }
  let account;
  try {
    account = createAccount(user, password);
  } catch (err) {
    console.error(`${err.message} Tidak ada yang diubah.`);
    process.exit(1);
  }
  writeFileSync(AUTH_FILE, `${JSON.stringify(account, null, 2)}\n`, { mode: 0o600 });
  console.log(`Akun "${user}" disimpan di ${AUTH_FILE}. Semua sesi lama batal; restart bridge agar berlaku.`);
}
