@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "NODE_EXE=%~dp0bin\node\node.exe"
if not exist "%NODE_EXE%" (
  where node >nul 2>&1
  if errorlevel 1 (
    echo [ERRO] Node.js nao encontrado em ".\bin\node\node.exe" nem no PATH do sistema.
    pause
    exit /b 1
  )
  set "NODE_EXE=node"
)

echo ===================================================
echo   TubeBatch Studio - Downloader do YouTube em Lote
echo ===================================================
echo.
echo Iniciando servidor em http://localhost:3000 ...
echo Mantenha esta janela aberta enquanto usar o aplicativo.
echo.

start "" "http://localhost:3000"
"%NODE_EXE%" "%~dp0server.js"

if errorlevel 1 (
  echo.
  echo [ERRO] O servidor foi encerrado com erro.
  pause
)
