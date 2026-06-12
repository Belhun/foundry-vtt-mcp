@echo off
REM Batch wrapper for PowerShell Cursor MCP configuration (NSIS / manual installer use)

echo [INFO] Starting Cursor MCP configuration...
echo [INFO] Install directory: %1

cd /d "%~1"
if errorlevel 1 (
    echo [ERROR] Failed to change to installation directory: %~1
    exit /b 1
)

if not exist "configure-cursor.ps1" (
    echo [ERROR] PowerShell script not found: configure-cursor.ps1
    exit /b 2
)

echo [INFO] Executing configure-cursor.ps1...
powershell.exe -inputformat none -NoProfile -ExecutionPolicy Bypass -File "configure-cursor.ps1" -InstallDir "%~1"

set PS_EXIT_CODE=%errorlevel%

if %PS_EXIT_CODE% equ 0 (
    echo [SUCCESS] Cursor configuration completed successfully
    exit /b 0
) else (
    echo [ERROR] PowerShell script failed with exit code: %PS_EXIT_CODE%
    exit /b %PS_EXIT_CODE%
)
