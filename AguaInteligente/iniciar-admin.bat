@echo off
title Smart Water - servidor (no cierres esta ventana)
cd /d "%~dp0"

rem Busca Python (python o el lanzador py)
set "PY="
where python >nul 2>nul && set "PY=python"
if not defined PY where py >nul 2>nul && set "PY=py"
if not defined PY (
  echo No se encontro Python. Instalalo desde https://www.python.org/downloads/ y marca "Add Python to PATH".
  pause
  exit /b 1
)

rem Abre el panel en el navegador cuando el servidor ya este listo
start "" /min cmd /c "timeout /t 2 /nobreak >nul & start "" http://localhost:8000/admin"

echo.
echo  Iniciando Smart Water...
echo  Deja esta ventana abierta mientras usas la pagina. Para apagar el servidor, cierrala.
echo.
%PY% server.py
pause
