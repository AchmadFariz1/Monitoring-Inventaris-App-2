@echo off
setlocal
cd /d "%~dp0"

set "SERVER_IP=%~1"
if "%SERVER_IP%"=="" (
  set /p "SERVER_IP=Masukkan IP Server EITSS (default: localhost): "
)
if "%SERVER_IP%"=="" set "SERVER_IP=localhost"

echo [EITSS Agent] Menghubungkan ke http://%SERVER_IP%:3000 ...
node agent.js --server=http://%SERVER_IP%:3000
pause
