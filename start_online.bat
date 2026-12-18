@echo off
chcp 65001 > nul
title REIGN STORE - Live Online Tunnel
echo ==================================================
echo   🌐 نشر متجر REIGN أونلاين برابط مباشر (Live URL)
echo ==================================================
echo.
echo 1. تشغيل السيرفر المحلي (Node.js + MongoDB) في الخلفية...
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
set NODE_ENV=production
set TRUST_PROXY=cloudflare
pushd "%~dp0"
start /B "" cmd /c "node server.js >> server-online.log 2>&1"
popd
powershell -NoProfile -Command "$deadline=(Get-Date).AddSeconds(15); do { try { if ((Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8080/api/health' -TimeoutSec 2).StatusCode -eq 200) { exit 0 } } catch {}; Start-Sleep -Milliseconds 500 } while ((Get-Date) -lt $deadline); exit 1"
if errorlevel 1 (
  echo لم يبدأ السيرفر. راجع إعداد ADMIN_PASSWORD_HASH وملف server-online.log.
  pause
  exit /b 1
)

echo 2. إنشاء نفق سحابي عبر Cloudflare...
"%~dp0cloudflared.exe" tunnel --url http://127.0.0.1:8080
pause
