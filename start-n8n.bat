@echo off
REM ---- Reel automation: n8n launcher (laptop backup only; the real automation runs on GitHub Actions) ----
REM Works from wherever this folder is: %~dp0 = this folder
set "HERE=%~dp0"
set "HERE=%HERE:~0,-1%"
set PATH=C:\Program Files\nodejs;%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.2-full_build\bin;%PATH%
REM n8n data (workflows, executions) stays inside this folder\.n8n
set "N8N_USER_FOLDER=%HERE%"
set GENERIC_TIMEZONE=Asia/Kolkata
set TZ=Asia/Kolkata

REM n8n 2.x disables Execute Command by default; enable only it (Local File Trigger stays off)
set NODES_EXCLUDE=["n8n-nodes-base.localFileTrigger"]

REM File nodes may only read/write inside the project folder
set "N8N_RESTRICT_FILE_ACCESS_TO=%HERE%"
set N8N_BLOCK_FILE_ACCESS_TO_N8N_FILES=true
REM Workflows can't read env vars; API keys are read from .env only by our scripts
set N8N_BLOCK_ENV_ACCESS_IN_NODE=true

REM Keep disk small: prune execution history older than 7 days
set EXECUTIONS_DATA_PRUNE=true
set EXECUTIONS_DATA_MAX_AGE=168
set EXECUTIONS_DATA_SAVE_ON_SUCCESS=none

set N8N_DIAGNOSTICS_ENABLED=false
set N8N_PERSONALIZATION_ENABLED=false
set N8N_HOST=localhost
set N8N_PORT=5678
set N8N_SECURE_COOKIE=false

cd /d "%HERE%"
echo n8n starting... open http://localhost:5678
"C:\Program Files\nodejs\node.exe" "%HERE%\app\node_modules\n8n\bin\n8n" start >> "%HERE%\logs\n8n.log" 2>&1
