@echo off
setlocal
cd /d "%~dp0"

where py >nul 2>nul
if errorlevel 1 (
  echo Python launcher was not found.
  echo Install Python 3.10 or newer from python.org and enable "Add Python to PATH".
  pause
  exit /b 1
)

echo [setup] Checking Python version...
py -3 -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)"
if errorlevel 1 (
  echo VisionTime requires Python 3.10 or newer.
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo [setup] Creating the private Python environment...
  py -3 -m venv .venv
  if errorlevel 1 goto :failed
)

echo [setup] Installing recognition dependencies...
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check --upgrade pip
if errorlevel 1 goto :failed
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r requirements.txt
if errorlevel 1 goto :failed

echo [setup] Downloading and verifying the official OpenCV models...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0download-models.ps1"
if errorlevel 1 goto :failed

echo.
echo Phase 6 recognition setup is complete.
echo Next: run start-recognition.cmd and keep that window open.
pause
exit /b 0

:failed
echo.
echo Setup failed. Read the error above, then run this file again.
pause
exit /b 1
