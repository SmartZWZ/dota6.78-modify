@echo off
set BUN_BE_BUN=1
start "" http://127.0.0.1:5178/
"%USERPROFILE%\.paseo\omp-migration\bin\omp.exe" "%~dp0serve.js"
pause
