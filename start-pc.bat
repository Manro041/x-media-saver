@echo off
chcp 65001 >nul
title XSave - X 媒体下载助手

set "PROJECT_DIR=D:\work\Antigravity\x-media-saver"
set "APP_URL=http://127.0.0.1:3789"

echo ========================================================
echo   XSave · X (Twitter) 图片 / GIF / 视频下载助手
echo ========================================================
echo.

if not exist "%PROJECT_DIR%\server\index.mjs" (
    echo [错误] 未找到项目目录：%PROJECT_DIR%
    pause
    exit /b 1
)

cd /d "%PROJECT_DIR%"

where node >nul 2>nul
if %errorlevel%==0 goto :run_windows_node

where wsl >nul 2>nul
if %errorlevel%==0 goto :run_wsl_node

echo [错误] 未检测到 Node.js 或 WSL 环境，请先安装 Node.js (https://nodejs.org/)
pause
exit /b 1

:run_windows_node
if not exist "%PROJECT_DIR%\node_modules" (
    echo [首次运行] 正在安装依赖...
    call npm install --no-audit --no-fund
)
if not exist "%PROJECT_DIR%\dist\index.html" (
    echo [首次运行] 正在构建前端页面...
    call npm run build
)
echo [启动] 正在启动本地服务，2 秒后自动打开浏览器：%APP_URL%
echo [提示] 使用期间请保持此窗口开启；手机扫码连接也依赖此窗口。
echo.
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start %APP_URL%"
node server/index.mjs
echo.
echo 服务已停止。
pause
exit /b 0

:run_wsl_node
echo [启动] 检测到 WSL 环境，正在通过 WSL 启动 XSave 服务...
echo [提示] 2 秒后将自动打开浏览器：%APP_URL%
echo [提示] 使用期间请保持此窗口开启；手机扫码连接也依赖此窗口。
echo.
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start %APP_URL%"
wsl bash -lc "cd /mnt/d/work/Antigravity/x-media-saver && node server/index.mjs"
echo.
echo 服务已停止。
pause
exit /b 0
