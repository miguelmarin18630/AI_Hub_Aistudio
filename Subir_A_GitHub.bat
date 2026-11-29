@echo off
REM ============================================================
REM  Subir_A_GitHub.bat
REM  Sube automaticamente los cambios locales al repositorio
REM  https://github.com/miguelmarin18630/AI_Hub_Aistudio
REM  Solo hace commit+push si hay cambios pendientes.
REM ============================================================
setlocal
set "PROJECT=C:\Proyectos\AI_Hub_Aistudio"
set "LOG=%PROJECT%\git_sync.log"

cd /d "%PROJECT%" || (echo [%date% %time%] ERROR: no se pudo entrar en %PROJECT% >> "%LOG%" & exit /b 1)

git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 (
  echo [%date% %time%] ERROR: %PROJECT% no es un repositorio git >> "%LOG%"
  exit /b 1
)

git add -A >nul 2>&1
git diff --cached --quiet
if %errorlevel%==0 (
  echo [%date% %time%] Sin cambios pendientes. >> "%LOG%"
  exit /b 0
)

for /f "tokens=1-3 delims=/ " %%a in ("%date%") do set "D=%%c-%%b-%%a"
for /f "tokens=1-2 delims=: " %%a in ("%time%") do set "T=%%a%%b"
git commit -m "auto-sync: %D% %T%" >> "%LOG%" 2>&1
if errorlevel 1 (
  echo [%date% %time%] ERROR al hacer commit >> "%LOG%"
  exit /b 1
)

git push origin main >> "%LOG%" 2>&1
if errorlevel 1 (
  echo [%date% %time%] ERROR al hacer push >> "%LOG%"
  exit /b 1
)

echo [%date% %time%] Cambios subidos correctamente. >> "%LOG%"
exit /b 0
