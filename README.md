# XSave · X (Twitter) 跨平台媒体下载助手

一套代码同时覆盖 **PC 桌面端（Windows / macOS / Linux · Electron）**、**安卓手机独立 App（Android APK · Capacitor）** 以及 **局域网扫码即用（PWA）** 的 X / Twitter 图片、GIF 动图与高清视频下载工具。

## 核心特性

- **原画质图片 & 批量打包**：自动升级至 `name=orig` 最高无损画质，保留 JPG/PNG 原格式；多图推文支持「一键全部下载」与「零压缩极速打包 ZIP」。
- **X 动图一键转真 `.gif`（免装 FFmpeg）**：X 平台 GIF 实质为无声 MP4，XSave 内置纯端侧 GIF89a 编码器（支持微信/QQ 推荐、高清原画、轻量极速 3 档预设），在 PC 与安卓手机端均可离线转换导出真 `.gif`，也可秒下原画质 MP4。
- **视频多清晰度可选**：自动提取所有 MP4 码率分支并解析分辨率（1080p / 720p / 480p 等），支持内联预览与按需下载。
- **多源自动容错解析**：依次兼容 `FxTwitter → VxTwitter → X Syndication`，支持批量粘贴多条链接、自动提取 X App 分享文案与展开 `t.co` 短链；可选填写本地 Cookie（`auth_token` + `ct0`）解析年龄限制或关注可见推文。
- **开箱即用代理与手机共享**：PC 端支持 HTTP / HTTPS / SOCKS5 代理与环境变量自动检测；局域网内手机扫码即可直接打开并安装为 PWA，且自动复用电脑代理。
- **Android 独立 APK & 分享菜单直达**：打包为 Android APK 后内置 Capacitor 原生 HTTP（无跨域限制）与本地文件存储，支持在 X App 中直接点击「分享 → XSave」自动拉起解析。

---

## 快速使用（PC 本机 + 手机扫码即用）

### 方式 1：Windows 一键启动
双击项目根目录的 `start-pc.bat`，自动打开浏览器 `http://127.0.0.1:3789`。

### 方式 2：命令行运行
```bash
npm install
npm run start:build
```
启动后：
- **电脑端**：访问 `http://127.0.0.1:3789`
- **安卓手机端**：点击顶部「手机连接 / APK」按钮扫描二维码，在手机浏览器中选择「添加到主屏幕」即可像原生 App 一样使用。

开发调试模式（前端热更新 + 后端热启）：
```bash
npm run dev
```

---

## 打包独立安装包

### 1. PC 桌面版（Electron）
> 注意：如之前使用 `--ignore-scripts` 安装过依赖，请先在目标系统（如 Windows）执行一次完整 `npm install` 以下载 Electron 运行时。

```bash
# 直接以桌面窗口启动
npm run electron:start

# 打包 Windows 安装包 (.exe) 与绿色便携版
npm run electron:build:win

# 打包 macOS (.dmg) / Linux (.AppImage)
npm run electron:build:mac
npm run electron:build:linux
```

### 2. 安卓独立 APK（Capacitor）
- **已编译签名安装包**：[release/XSave-v1.0.1-android.apk](./release/XSave-v1.0.1-android.apk)（可直接发送至安卓手机安装，支持 Android 5.1 ~ Android 15+）。
  - 下载的图片、真 `.gif` 与视频自动保存至手机 **`DCIM/XSave`** 并实时刷新到**系统相册**；ZIP 压缩包保存至 **`Download/XSave`**。
  - 支持在 X (Twitter) 官方 App 中点击 **分享 → XSave** 直接拉起自动解析。
  - 默认自动走手机系统网络 / VPN（如 Clash Meta / v2rayNG），也可在「设置」中配置局域网 HTTP 代理。

方式 A — **免装环境云端编译**：
将代码推送到 GitHub 仓库，在 GitHub Actions 中手动触发 `Build PC & Android Releases`，即可自动同时产出 `XSave-Android-APK`（`.apk`）与 `XSave-Windows-PC`（`.exe`）。

方式 B — **本地 Android Studio 编译**：
```bash
npm run android:sync   # 构建最新前端、注入分享菜单并生成自定义图标
npm run android:open   # 在 Android Studio 中打开并 Build APK
```

---

## 目录结构

```text
x-media-saver/
├── shared/                   # PC 后端与 Android 客户端共享的 X 链接提取与多源解析内核
│   ├── x-parser.mjs
│   └── x-parser.d.ts
├── server/                   # PC 本地 HTTP 服务、代理客户端（HTTP/SOCKS5）与防 SSRF 媒体流转发
│   ├── http-client.mjs
│   └── index.mjs
├── src/                      # React + TypeScript + Tailwind 响应式双端前端
│   ├── services/
│   │   ├── gifConverter.ts   # 纯端侧 MP4 -> 真 GIF89a 编码器（gifenc）
│   │   ├── zipBuilder.ts     # 零依赖 UTF-8 标准 ZIP 打包器
│   │   ├── platform.ts       # Electron / Capacitor Android / Web PWA 统一适配层
│   │   └── storage.ts        # 设置与本地历史存储
│   └── components/           # 媒体卡片、设置弹窗、手机连接二维码、灯箱、历史记录
├── electron/                 # Electron PC 桌面主进程与预加载桥接
├── scripts/                  # Capacitor Android Manifest & 分享菜单自动补丁脚本
├── .github/workflows/        # GitHub Actions 自动构建 Android APK & Windows EXE
└── tests/                    # 自动化单元测试与服务端集成测试
```
