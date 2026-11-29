@echo off
chcp 65001 > nul
title REIGN STORE - Node.js + MongoDB Server
echo ==================================================
echo   👑 متجر REIGN للملابس الرياضية الفاخرة
echo ==================================================
echo.
echo جاري تشغيل السيرفر المتصل بقاعدة بيانات MongoDB...
start "" "http://localhost:8080"
"%~dp0.tools\node\node-v20.18.0-win-x64\node.exe" "%~dp0server.js"
pause
