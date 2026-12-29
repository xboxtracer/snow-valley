@echo off
rem Запуск «Снежной долины»: поднимает локальный сервер и открывает браузер.
cd /d "%~dp0"
python serve.py %*
if errorlevel 1 (
  echo.
  echo Не нашёл Python. Поставьте Python 3 или откройте папку другим статическим сервером.
  pause
)
