---
paths:
  - "web/**"
---

# Tampilan web: Monolith Design System

`web/index.html` dan `web/monitor.html` memakai Monolith Design System. Halaman atau komponen baru di `web/` mengikuti aturan yang sama.

- Token warna, font, dan efek ada di `web/vendor/monolith/`. Gunakan variabel CSS dari token; jangan menulis kode warna langsung di CSS atau JS.
- Tema gelap saja. Tidak ada tombol tema terang.
- Huruf monospace dengan aksen putih. Warna hanya dipakai untuk status (stabil, peringatan, error) dan untuk bola per UID di adegan 3D; troli sendiri monokrom.
- Warna adegan three.js dibaca dari token lewat `scenePalette()` di `web/js/scene.js`.
- Label kapital ditulis kapital langsung di HTML/JS. Jangan memakai `text-transform: uppercase`, agar satuan seperti `(g)` tidak berubah menjadi `(G)`.
- Ikon Lucide disimpan lokal di `web/js/monitor/icons.js`. Ikon baru ditambahkan ke file itu.
- Semua aset dimuat lokal: three.js r160 di `web/vendor/three/` dan font di `web/vendor/fonts/`. Jangan memuat apa pun dari CDN; dashboard harus berjalan tanpa internet.
