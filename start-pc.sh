#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d "node_modules" ]; then
  echo "首次启动，正在安装依赖..."
  npm install --no-audit --no-fund
fi

if [ ! -f "dist/index.html" ]; then
  echo "正在构建前端界面..."
  npm run build
fi

node server/index.mjs
