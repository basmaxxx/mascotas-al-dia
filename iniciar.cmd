@echo off
chcp 65001 >nul
title Mascota al dia
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Falta instalar Node.js. Bajalo de https://nodejs.org y volve a abrir este archivo.
  pause
  exit /b 1
)
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)"
if errorlevel 1 (
  echo Hace falta Node.js 24 o mas nuevo. Bajalo de https://nodejs.org y volve a abrir este archivo.
  pause
  exit /b 1
)
node servidor\servidor.js --abrir
echo.
pause
