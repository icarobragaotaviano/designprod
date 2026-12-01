@echo off
setlocal EnableExtensions
set "EXT_ID=com.ibd.cep.ferramentas"
set "DEST=%APPDATA%\Adobe\CEP\extensions\%EXT_ID%"
set "BACKUP=%DEST%.anterior"

echo === Instalador DesignProd Imposicao F1 (Adobe CEP / Windows) ===
if not exist "%~dp0host\runner.jsx" (
  echo [ERRO] Arquivo obrigatorio ausente: host\runner.jsx
  pause
  exit /b 1
)
if not exist "%~dp0bundle\folha\contrato-v2.js" (
  echo [ERRO] Arquivo obrigatorio ausente: bundle\folha\contrato-v2.js
  echo Execute "npm run build:plugins" antes de distribuir este pacote.
  pause
  exit /b 1
)

if exist "%BACKUP%" rmdir /s /q "%BACKUP%"
if exist "%DEST%" (
  echo Preservando versao anterior em: %BACKUP%
  move /y "%DEST%" "%BACKUP%" >nul
)

xcopy "%~dp0." "%DEST%\" /E /I /Y /Q >nul
if errorlevel 1 (
  echo [ERRO] Falha ao copiar arquivos para %DEST%.
  if exist "%BACKUP%" move /y "%BACKUP%" "%DEST%" >nul
  pause
  exit /b 1
)

for %%V in (8 9 10 11 12 13 14 15 16) do (
  reg add "HKCU\Software\Adobe\CSXS.%%V" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
)

echo.
echo DesignProd / IBD Ferramentas (CEP) instalado com sucesso em:
echo   %DEST%
echo Backup de retorno (rollback):
echo   %BACKUP%
echo.
echo Reinicie o Adobe Illustrator e abra Janela ^> Extensoes ^> IBD Ferramentas ^> Imposicao.
pause
