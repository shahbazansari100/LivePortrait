@echo off
rem Optional: serve the site over http://localhost:8000 using built-in Windows PowerShell.
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-Server.ps1"
