@echo off
cd /d "%USERPROFILE%\OneDrive\Documents\arun-d'chat"

if exist ".launcher.lock" exit

echo running > ".launcher.lock"

start "" wscript.exe "%~dp0launcher.vbs"
exit