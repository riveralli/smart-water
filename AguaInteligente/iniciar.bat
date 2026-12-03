@echo off
title Smart Water - servidor (no cierres esta ventana)
cd /d "%~dp0"

set "PY="
where python >nul 2>nul && set "PY=python"
if not defined PY where py >nul 2>nul && set "PY=py"
if not defined PY (
  echo No se encontro Python. Instalalo desde https://www.python.org/downloads/ y marca "Add Python to PATH".
  pause
  exit /b 1
)

start "" /min cmd /c "timeout /t 2 /nobreak >nul & start "" http://localhost:8000/"

echo.
echo  Iniciando Smart Water...
echo  Sitio ciudadano: http://localhost:8000/
echo  Panel admin:     http://localhost:8000/admin
echo  Deja esta ventana abierta mientras usas la pagina. Para apagar el servidor, cierrala.
echo.
%PY% server.py
pause
