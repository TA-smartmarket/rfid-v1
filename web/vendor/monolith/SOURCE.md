# Asal aset Monolith untuk `monitor.html`

Disalin 26 November 2026 untuk `monitor.html`. Sejak 30 November 2026 `index.html` juga memuat token ini.

## Token CSS

Sumber: skill Monolith Design System milik pengguna (`~/.claude/skills/Monolith Design System/tokens/`).

| File | Perlakuan | SHA-256 |
| --- | --- | --- |
| `colors.css` | Disalin tanpa perubahan | `e7edcd80867ad1c51bc05b4b8f660d91f1db02e45ab07415ed75db4b735b1f9e` |
| `typography.css` | Disalin tanpa perubahan | `8e56fd08709bd9f749d6053fca5db8b1cfdb7cd29094ff35d6ea9711a76c931e` |
| `spacing.css` | Disalin tanpa perubahan | `874b29b2af583b0219a9a60c0fd65ba3c5bae21dd60e0c4455f47bedd8279183` |
| `effects.css` | Disalin tanpa perubahan | `48acd405d62129f3a096bd43ef085f46ec06f8c9b12b62e4aee30de66b181a4b` |
| `base.css` | Disalin tanpa perubahan | `d2c938521c2a7ee4b76b9cb430d697369d09b0be79f5f0285e5314c3b7ed6e2d` |
| `fonts.css` | Ditulis ulang | Versi asli mengimpor Google Fonts; versi ini memakai `@font-face` lokal |

Catatan: `--ring-focus` dan `::selection` memakai `rgba(var(--c-accent-rgb), 0.55)`, sedangkan `--c-accent-rgb` berisi angka dipisah spasi (`244 247 250`). Gabungan spasi dan koma tidak sah di CSS, sehingga nilai itu diabaikan browser dan ring fokus `base.css` tidak tampil. File vendor dibiarkan sama dengan sumbernya; `css/monitor.css` memasang ulang gaya fokus.

## Font

Diambil dengan `npm pack`, lalu hanya file berikut yang disalin ke `../fonts/`. Lisensi SIL Open Font License 1.1 untuk kedua font ada di `../fonts/OFL.txt`.

| File | Paket | SHA-256 |
| --- | --- | --- |
| `jetbrains-mono-latin-400-normal.woff2` | `@fontsource/jetbrains-mono@5.3.0` | `14425ba9c695763c1547f48a206b7aa60350a33ae23de09f0407877f3fcd89eb` |
| `jetbrains-mono-latin-500-normal.woff2` | `@fontsource/jetbrains-mono@5.3.0` | `cb182feeed4d798ff6961d3c79f7026279448fca0676438aaecb21f3fc39553a` |
| `jetbrains-mono-latin-700-normal.woff2` | `@fontsource/jetbrains-mono@5.3.0` | `d0d4e818808f2a0ba39b2b09d1989366f63494e295f003c7ef436697378507e8` |
| `martian-mono-latin-700-normal.woff2` | `@fontsource/martian-mono@5.3.0` | `51d46132d1f75155b6dea2d8fc6221365cbdfb41b3eac52ebc17eda7c53c6575` |

Bobot 800 (`--fw-black`) tidak disertakan. Bila dipakai, browser menampilkan bobot 700.

## Ikon

`js/monitor/icons.js` berisi isi `<svg>` dari `lucide-static@1.68.0` (`icons/<nama>.svg`, rilis 4 November 2026): `usb`, `wifi`, `play`, `square`, `download`, `trash-2`, `rotate-ccw`, `terminal`, `triangle-alert`, `circle-check`. Isinya dibandingkan dengan file sumber saat disalin dan identik.

Ditambahkan 30 November 2026 untuk `index.html`, dari paket yang sama (`npm pack lucide-static@1.68.0`):

| Ikon | SHA-256 file sumber |
| --- | --- |
| `shopping-cart` | `a28f2dd22405d8e7318cab4046ad97fd29e3f9f5cfc0dcc478bcf6da6f512d3f` |
| `maximize` (turunan Feather) | `ea68278f7e542893606f9098b6dda138d86291f3ee78616a4e3658e0b54d2b2e` |
| `refresh-cw` | `306d33e85a6af98e3f403aa380ad81ddfceabf934a73ae13d6996b9033001f4b` |
| `message-square-text` | `084628256b6c910732e009fc1a7339db70f0de41f3a99059b7a830498c8390b5` |

```text
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

`download`, `square`, `terminal`, dan `trash-2` berasal dari proyek Feather:

```text
The MIT License (MIT)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Mengulang pengambilan

```bash
npm pack @fontsource/jetbrains-mono@5.3.0 @fontsource/martian-mono@5.3.0 lucide-static@1.68.0
```

Ekstrak di folder sementara, lalu salin file yang tercantum di atas.
