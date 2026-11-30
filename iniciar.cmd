@echo off
setlocal
REM Abre una sola ventana de Windows Terminal con dos pestanas:
REM   - Servidor web (npm run dev, puerto 3000)
REM   - Tunel Cloudflare (Iniciar_Tunel.bat)
REM Si el script ya se habia ejecutado, cierra primero el puerto 3000 para
REM que no aparezca el error EADDRINUSE al volver a iniciarlo.

set "ROOT=%~dp0"
set "ROOT=%ROOT:~0,-1%"
cd /d "%ROOT%"

if not exist "node_modules\.bin\tsx.cmd" goto :install_deps
goto :check_port

:install_deps
echo Faltan dependencias en node_modules. Ejecutando npm install...
call npm install
if errorlevel 1 (
  echo [ERROR] Fallo npm install. Revisa los mensajes de arriba.
  pause
  exit /b 1
)

:check_port
echo Cerrando instancias anteriores en el puerto 3000...
call :free_port 3000

set /a TRIES=0
:wait_port
netstat -ano | findstr /r /c:":3000 .*LISTENING" >nul 2>nul
if errorlevel 1 goto :port_ready
set /a TRIES+=1
if %TRIES% GEQ 10 goto :port_ready
timeout /t 1 /nobreak >nul
goto :wait_port

:port_ready
where wt.exe >nul 2>nul
if errorlevel 1 goto :fallback

wt.exe -w 1 new-tab --title "AI Hub (web)" cmd /k "cd /d %ROOT% && npm run dev" ; new-tab --title "AI Hub (tunel)" cmd /k "cd /d %ROOT% && Iniciar_Tunel.bat"
endlocal
exit /b 0

:fallback
echo Windows Terminal (wt.exe) no esta disponible.
echo Abre dos terminales en esta carpeta y ejecuta:
echo   1) npm run dev
echo   2) Iniciar_Tunel.bat
endlocal
pause
exit /b 0

:free_port
set "P=%~1"
for /f "tokens=5" %%A in ('netstat -ano ^| findstr /r /c:":%P% .*LISTENING"') do (
  taskkill /PID %%A /F >nul 2>nul
)
exit /b 0