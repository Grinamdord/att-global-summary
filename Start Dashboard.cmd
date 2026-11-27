@echo off
rem WHAT: Starts the local dashboard server and opens the dashboard in the default browser.
rem WHY:  One double-click instead of typing commands. "-I" runs Python in isolated mode (ignores the current folder
rem       and user site-packages), so nothing but serve.py and the standard library is loaded.

rem WHAT: Find a working Python 3: "python" first, then the "py" launcher that the python.org installer adds.
rem WHY:  Public release: many Windows players have only one of the two, and "python" may be the Microsoft Store stub,
rem       which exists on PATH but doesn't run anything. Test-running a no-op tells real from stub before starting.
set "PY="
python -c "import sys; sys.exit(0 if sys.version_info[0] == 3 else 1)" >nul 2>&1 && set "PY=python"
if not defined PY py -3 -c "import sys" >nul 2>&1 && set "PY=py -3"
if not defined PY (
	echo Python 3 was not found.
	echo Install it from https://www.python.org/downloads/ ^(tick "Add python.exe to PATH"^), then run this again.
	pause
	exit /b 1
)

%PY% -I "%~dp0web\serve.py"
if errorlevel 1 pause
