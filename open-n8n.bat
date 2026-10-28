@echo off
REM Desktop launcher: start n8n if it isn't running, then open the editor (laptop backup only)
powershell -NoProfile -Command "try { (Invoke-WebRequest http://localhost:5678/healthz -UseBasicParsing -TimeoutSec 2).StatusCode } catch { 0 }" | findstr /b "200" >nul
if errorlevel 1 (
  echo n8n start ho raha hai...
  start "n8n (band karne ke liye yeh window close karo)" /min cmd /c "%~dp0start-n8n.bat"
  powershell -NoProfile -Command "for($i=0;$i -lt 60;$i++){ try { if((Invoke-WebRequest http://localhost:5678/healthz -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200){break} } catch {}; Start-Sleep 2 }"
)
start "" http://localhost:5678
