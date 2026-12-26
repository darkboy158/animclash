@echo off
rem Double-click to open the animclash editor in your browser. It needs Node 20 or newer: https://nodejs.org
cd /d "%~dp0"
where node >nul 2>nul || (echo animclash needs Node 20 or newer. Get it from https://nodejs.org, then open this file again. & pause & exit /b 1)
node cli.mjs
if errorlevel 1 pause
