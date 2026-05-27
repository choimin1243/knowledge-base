@echo off
chcp 65001 > nul
cd /d "%~dp0"
echo.
echo   ✦  지식 베이스 시작 중...
echo.
node server.js
pause
