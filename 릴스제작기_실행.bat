@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PATH=%LOCALAPPDATA%\Microsoft\WinGet\Links;%APPDATA%\npm;%PATH%"
start "" http://localhost:4710
node server.mjs
pause
