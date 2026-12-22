@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto fallback
node server.js --open
goto end
:fallback
if exist ".data\node-path.txt" set /p NODE_EXE=<".data\node-path.txt"
if defined NODE_EXE ("%NODE_EXE%" server.js --open) else echo Install Node.js 22 or newer and run npm ci.
:end
if errorlevel 1 pause
