@echo off
chcp 65001 > nul
title REIGN STORE - Node.js + MongoDB Server
echo ==================================================
echo   👑 متجر REIGN للملابس الرياضية الفاخرة
echo ==================================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js غير مثبت. ثبّت Node.js 18 أو أحدث ثم أعد المحاولة.
  pause
  exit /b 1
)
if not exist "%~dp0node_modules\bcryptjs\package.json" (
  where npm >nul 2>nul
  if errorlevel 1 (
    echo npm غير متاح. ثبّت Node.js مع npm، ثم شغّل npm ci --omit=dev داخل مجلد المتجر.
    pause
    exit /b 1
  )
  echo جاري تثبيت حزم المشروع المطلوبة...
  pushd "%~dp0"
  call npm ci --omit=dev
  if errorlevel 1 (
    popd
    echo تعذر تثبيت الحزم المطلوبة.
    pause
    exit /b 1
  )
  popd
)
echo جاري تشغيل السيرفر المحلي على هذا الجهاز فقط...
start "REIGN Store Server" /D "%~dp0" node server.js
timeout /t 3 /nobreak > nul
start "" "http://localhost:8080"
pause
