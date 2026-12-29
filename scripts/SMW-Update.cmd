@echo off
setlocal
echo Checking Session Memory Workflow updates for Codex and AGY...
node "%~dp0update_plugin.js" --prompt
if errorlevel 1 pause
