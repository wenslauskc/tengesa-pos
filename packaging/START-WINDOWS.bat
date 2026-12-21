@echo off
title Tengesa POS (keep this window open while testing)
cd /d "%~dp0server"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed yet.
  echo   Your browser will open the download page. Download the "LTS" version,
  echo   install it (click Next until finished), then double-click START-WINDOWS again.
  echo.
  start https://nodejs.org/en/download
  pause
  exit /b
)
if not exist .env copy test.env .env >nul
echo.
echo   Starting Tengesa POS...
echo   POS app:   http://localhost:8080
echo   Admin:     http://localhost:8080/admin   (password: admin123)
echo.
echo   Close this window to stop Tengesa.
echo.
start "" http://localhost:8080
node server.js
pause
