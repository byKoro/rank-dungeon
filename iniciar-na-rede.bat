@echo off
cd /d "%~dp0"
title Dungeon Chained - Cronometro e Ranking em Rede

where node >nul 2>nul
if errorlevel 1 (
  echo [ERRO] Node.js nao encontrado.
  echo Instale a versao LTS em https://nodejs.org/ e tente novamente.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Instalando dependencias pela primeira vez...
  call npm install
  if errorlevel 1 (
    echo [ERRO] Falha ao instalar dependencias.
    pause
    exit /b 1
  )
)

echo Iniciando servidor na rede local...
echo Se o Firewall do Windows pedir permissao, marque "Redes privadas" e clique em Permitir.
echo.
node server.js
echo.
echo O servidor foi encerrado.
pause
