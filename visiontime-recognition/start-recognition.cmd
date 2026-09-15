@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Recognition is not installed yet. Run setup-recognition.cmd first.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" recognition_service.py
pause
