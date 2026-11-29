@echo off
chcp 65001 > nul
title REIGN STORE - Live Online Tunnel
echo ==================================================
echo   🌐 نشر متجر REIGN أونلاين برابط مباشر (Live URL)
echo ==================================================
echo.
echo 1. تشغيل السيرفر المحلي (Node.js + MongoDB) في الخلفية...
start /B "" "%~dp0.tools\node\node-v20.18.0-win-x64\node.exe" "%~dp0server.js" > nul 2>&1
timeout /t 3 /nobreak > nul

echo 2. إنشاء نفق سحابي عبر Cloudflare...
cloudflared.exe tunnel --url http://localhost:8080
pause
