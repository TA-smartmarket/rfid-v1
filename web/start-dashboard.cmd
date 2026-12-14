@echo off
rem Menjalankan dashboard troli lalu membukanya di browser bawaan.
rem Pakai Chrome/Edge agar tombol "Hubungkan Serial" berfungsi.
cd /d "%~dp0"
where node >NUL 2>&1 || (echo Node.js belum terpasang: https://nodejs.org & pause & exit /b 1)
start "" http://localhost:8080/
node tools\serve.mjs 8080
pause
