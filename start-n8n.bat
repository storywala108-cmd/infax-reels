@echo off
REM ---- Reel automation: n8n launcher ----
REM n8n lives in C:\reel-automation\app (outside AppData, so Task Scheduler can see it)
set PATH=C:\Program Files\nodejs;%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.2-full_build\bin;%PATH%
REM n8n data (workflows, executions) stays inside C:\reel-automation\.n8n
set N8N_USER_FOLDER=C:\reel-automation
set GENERIC_TIMEZONE=Asia/Kolkata
set TZ=Asia/Kolkata

REM n8n 2.x disables Execute Command by default; enable only it (Local File Trigger stays off)
set NODES_EXCLUDE=["n8n-nodes-base.localFileTrigger"]

REM File nodes may only read/write inside the project folder
set N8N_RESTRICT_FILE_ACCESS_TO=C:\reel-automation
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

cd /d C:\reel-automation
echo n8n starting... open http://localhost:5678
echo [%date% %time%] tools check: >> C:\reel-automation\logs\n8n.log
where node ffmpeg ffprobe >> C:\reel-automation\logs\n8n.log 2>&1
"C:\Program Files\nodejs\node.exe" "C:\reel-automation\app\node_modules\n8n\bin\n8n" start >> C:\reel-automation\logs\n8n.log 2>&1
