import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.mjs';
import { isAllowedMediaUrl, openHttpStream } from '../server/http-client.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

let mainWindow = null;
let serverHandle = null;
let serverBaseUrl = 'http://127.0.0.1:3789';

function getDefaultDownloadDir() {
  return path.join(app.getPath('downloads'), 'XSave');
}

function sanitizeFilename(name) {
  const base = path.basename(String(name || 'xsave_media'));
  const clean = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return clean || 'xsave_media';
}

function resolveUniqueFilePath(dir, filename) {
  fs.mkdirSync(dir, { recursive: true });
  const safeName = sanitizeFilename(filename);
  const ext = path.extname(safeName);
  const stem = ext ? safeName.slice(0, -ext.length) : safeName;
  let candidate = path.join(dir, safeName);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${stem}_${counter}${ext}`);
    counter++;
  }
  return candidate;
}

async function bootLocalServer() {
  try {
    serverHandle = await startServer({
      port: 3789,
      host: '0.0.0.0',
      distDir: DIST_DIR,
    });
  } catch {
    // Fallback to an ephemeral port if 3789 is already in use
    serverHandle = await startServer({
      port: 0,
      host: '0.0.0.0',
      distDir: DIST_DIR,
    });
  }
  serverBaseUrl = serverHandle.localUrl;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 420,
    minHeight: 620,
    title: 'XSave · X 媒体下载助手',
    backgroundColor: '#07090d',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.loadURL(serverBaseUrl);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// IPC Handlers
ipcMain.on('xsave:get-server-url-sync', (event) => {
  event.returnValue = serverBaseUrl;
});

ipcMain.handle('xsave:get-default-dir', () => getDefaultDownloadDir());

ipcMain.handle('xsave:read-clipboard', () => clipboard.readText() || '');

ipcMain.handle('xsave:choose-dir', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择媒体保存目录',
    defaultPath: getDefaultDownloadDir(),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle('xsave:open-path', async (_event, targetPath) => {
  if (targetPath) await shell.openPath(String(targetPath));
});

ipcMain.handle('xsave:show-in-folder', async (_event, targetPath) => {
  if (targetPath) shell.showItemInFolder(String(targetPath));
});

ipcMain.handle('xsave:save-binary', async (_event, payload) => {
  try {
    const dir = payload?.saveDir || getDefaultDownloadDir();
    const target = resolveUniqueFilePath(dir, payload?.filename || 'xsave_media.bin');
    const data = Buffer.from(payload.bytes);
    await fs.promises.writeFile(target, data);
    return { ok: true, filePath: target };
  } catch (err) {
    return { ok: false, error: err?.message || '文件保存失败' };
  }
});

ipcMain.handle('xsave:download-url', async (_event, payload) => {
  try {
    const url = String(payload?.url || '');
    if (!isAllowedMediaUrl(url)) {
      return { ok: false, error: '非法或不允许的媒体链接地址' };
    }
    const dir = payload?.saveDir || getDefaultDownloadDir();
    const target = resolveUniqueFilePath(dir, payload?.filename || 'xsave_media');

    const upstream = await openHttpStream(url, {
      method: 'GET',
      headers: {
        Referer: 'https://x.com/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      },
      proxyUrl: payload?.proxyUrl || '',
      useEnvProxy: payload?.useEnvProxy !== false,
      timeoutMs: 60000,
    });

    if (upstream.status >= 400) {
      upstream.stream.resume();
      return { ok: false, error: `下载失败 (HTTP ${upstream.status})` };
    }

    const writeStream = fs.createWriteStream(target);
    await pipeline(upstream.stream, writeStream);
    return { ok: true, filePath: target };
  } catch (err) {
    return { ok: false, error: err?.message || '下载写入失败' };
  }
});

app.whenReady().then(async () => {
  await bootLocalServer();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (serverHandle?.server) {
    serverHandle.server.close();
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
