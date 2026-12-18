@echo off
setlocal
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  py -3.12 -m venv .venv || python -m venv .venv || goto fail
)
if not exist .venv\cutline-ready (
  .venv\Scripts\python.exe -m pip install -r requirements.txt || goto fail
  echo installed > .venv\cutline-ready
)
echo Starting Cutline V5. Leave this window open while editing.
.venv\Scripts\python.exe launcher.py
goto end
:fail
echo Setup failed. Check Python 3.12 and your internet connection.
:end
pause
