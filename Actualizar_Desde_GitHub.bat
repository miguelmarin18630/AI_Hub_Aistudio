@echo off
REM ============================================================
REM  Actualizar_Desde_GitHub.bat  (MANUAL)
REM  Baja los cambios de GitHub a la carpeta local.
REM ============================================================
setlocal
set "PROJECT=C:\Proyectos\AI_Hub_Aistudio"
set "LOG=%PROJECT%\git_sync.log"

cd /d "%PROJECT%" || (echo [%date% %time%] ERROR: no se pudo entrar en %PROJECT% >> "%LOG%" & exit /b 1)

git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 (
  echo [%date% %time%] ERROR: %PROJECT% no es un repositorio git >> "%LOG%"
  pause
  exit /b 1
)

echo [AI Hub] Comprobando cambios en GitHub...
git fetch origin >> "%LOG%" 2>&1

git diff --quiet HEAD origin/main
if %errorlevel%==0 (
  echo [%date% %time%] Ya estas al dia. No hay cambios nuevos. >> "%LOG%"
  echo Ya estas al dia. No hay cambios nuevos.
  pause
  exit /b 0
)

echo [AI Hub] Hay cambios nuevos. Descargando...
git pull origin main >> "%LOG%" 2>&1
if errorlevel 1 (
  echo [%date% %time%] ERROR al hacer pull >> "%LOG%"
  pause
  exit /b 1
)

echo [%date% %time%] Actualizado correctamente desde GitHub. >> "%LOG%"
echo Actualizado correctamente desde GitHub.
pause