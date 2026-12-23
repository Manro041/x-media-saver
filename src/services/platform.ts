import {
  Capacitor,
  CapacitorHttp,
  registerPlugin,
  type PluginListenerHandle,
} from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import {
  extractTweetId,
  extractTweetInputs,
  parseTweetWithFetcher,
  type ParsedTweet,
} from '@shared/x-parser.mjs';
import type { AppSettings } from './storage';

export type RuntimeMode = 'electron' | 'android' | 'web';

export interface ElectronBridge {
  isElectron: boolean;
  platform: string;
  serverBaseUrl: string;
  chooseDownloadDir: () => Promise<string | null>;
  getDefaultDownloadDir: () => Promise<string>;
  readClipboard?: () => Promise<string>;
  openPath: (targetPath: string) => Promise<void>;
  showItemInFolder: (targetPath: string) => Promise<void>;
  saveBinaryFile: (payload: {
    filename: string;
    bytes: Uint8Array;
    saveDir?: string;
  }) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  downloadMediaUrl: (payload: {
    url: string;
    filename: string;
    proxyUrl?: string;
    useEnvProxy?: boolean;
    saveDir?: string;
  }) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
}

export interface XSaveNativePlugin {
  consumeSharedText(): Promise<{ text: string }>;
  readClipboard(): Promise<{ text: string }>;
  setHttpProxy(options: { proxyUrl: string }): Promise<{ ok: boolean; activeProxy: string }>;
}

const XSaveNative = registerPlugin<XSaveNativePlugin>('XSaveNative');

declare global {
  interface Window {
    xsaveDesktop?: ElectronBridge;
  }
}

export function getRuntimeMode(): RuntimeMode {
  if (typeof window !== 'undefined' && window.xsaveDesktop?.isElectron) {
    return 'electron';
  }
  if (Capacitor.isNativePlatform()) {
    return 'android';
  }
  return 'web';
}

export function getApiBaseUrl(): string {
  if (typeof window !== 'undefined' && window.xsaveDesktop?.serverBaseUrl) {
    return window.xsaveDesktop.serverBaseUrl.replace(/\/$/, '');
  }
  return '';
}

/**
 * Sync optional HTTP proxy setting into Android's native HttpURLConnection engine.
 */
export async function syncAndroidHttpProxy(proxyUrl: string): Promise<void> {
  if (getRuntimeMode() !== 'android') return;
  try {
    await XSaveNative.setHttpProxy({ proxyUrl: (proxyUrl || '').trim() });
  } catch {
    // Ignore if plugin unavailable in web tests
  }
}

/**
 * Consume pending tweet text/URL shared from Android's system share sheet (race-free).
 */
export async function consumeAndroidSharedText(): Promise<string> {
  if (getRuntimeMode() !== 'android') return '';
  try {
    const res = await XSaveNative.consumeSharedText();
    return (res?.text || '').trim();
  } catch {
    return '';
  }
}

/**
 * Read clipboard text reliably across Android APK (native ClipboardManager),
 * Electron desktop (native clipboard), and Web/PWA (Clipboard API).
 */
export async function readClipboardText(): Promise<{ ok: boolean; text: string }> {
  const mode = getRuntimeMode();

  if (mode === 'android') {
    try {
      const res = await XSaveNative.readClipboard();
      return { ok: true, text: String(res?.text || '') };
    } catch {
      // Fallback to browser API below
    }
  }

  if (mode === 'electron' && window.xsaveDesktop?.readClipboard) {
    try {
      const text = await window.xsaveDesktop.readClipboard();
      return { ok: true, text: String(text || '') };
    } catch {
      // Fallback to browser API below
    }
  }

  try {
    if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
      const text = await navigator.clipboard.readText();
      return { ok: true, text: String(text || '') };
    }
  } catch {
    // Blocked on non-HTTPS LAN origins or denied permission
  }

  return { ok: false, text: '' };
}

export interface ParseResponse {
  ok: boolean;
  tweets: ParsedTweet[];
  errors: Array<{ input: string; id?: string; code?: string; message: string }>;
}

export interface ServerInfo {
  ok: boolean;
  app: string;
  version: string;
  port: number;
  envProxy: string | null;
  lanUrls: Array<{ interface: string; address: string; url: string }>;
  primaryLanUrl: string;
}

export interface SaveResult {
  ok: boolean;
  location?: string;
  uri?: string;
  message: string;
}

/**
 * Fetch PC backend /api/info (returns null on standalone Capacitor Android).
 */
export async function fetchServerInfo(): Promise<ServerInfo | null> {
  if (getRuntimeMode() === 'android') return null;
  try {
    const res = await fetch(`${getApiBaseUrl()}/api/info`);
    if (!res.ok) return null;
    return (await res.json()) as ServerInfo;
  } catch {
    return null;
  }
}

/**
 * Resolve a t.co short link natively on Android using CapacitorHttp.
 */
async function resolveShortlinkNative(shortUrl: string): Promise<string> {
  try {
    const res = await CapacitorHttp.get({
      url: shortUrl,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
      },
      connectTimeout: 10000,
      readTimeout: 10000,
    });
    return res.url || shortUrl;
  } catch {
    return shortUrl;
  }
}

/**
 * Parse one or more X/Twitter URLs across Electron, Web/PWA, and Standalone Android APK.
 */
export async function parseTweetLinks(
  input: string,
  settings: AppSettings
): Promise<ParseResponse> {
  const mode = getRuntimeMode();

  // Standalone Android APK: run multi-tier X parser natively via CapacitorHttp (no PC needed!)
  if (mode === 'android') {
    await syncAndroidHttpProxy(settings.proxyUrl);

    const extracted = extractTweetInputs(input);
    if (extracted.length === 0) {
      return {
        ok: false,
        tweets: [],
        errors: [
          {
            input,
            code: 'INVALID_INPUT',
            message: '未识别到有效的 X / Twitter 推文链接，请粘贴如 https://x.com/.../status/...',
          },
        ],
      };
    }

    const targets: Array<{ id: string; rawUrl: string }> = [];
    const seen = new Set<string>();
    const errors: ParseResponse['errors'] = [];

    for (const item of extracted) {
      if (item.type === 'tweet') {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          targets.push({ id: item.id, rawUrl: item.rawUrl });
        }
      } else {
        const resolved = await resolveShortlinkNative(item.url);
        const id = extractTweetId(resolved);
        if (id && !seen.has(id)) {
          seen.add(id);
          targets.push({ id, rawUrl: resolved });
        } else {
          errors.push({
            input: item.url,
            code: 'INVALID_SHORTLINK',
            message: `短链接 ${item.url} 未指向有效推文`,
          });
        }
      }
    }

    const nativeFetchJson = async (url: string, headers: Record<string, string> = {}) => {
      const res = await CapacitorHttp.get({
        url,
        headers,
        connectTimeout: 15000,
        readTimeout: 15000,
      });
      let json = res.data;
      if (typeof json === 'string') {
        try {
          json = JSON.parse(json);
        } catch {
          json = null;
        }
      }
      return { status: res.status, json };
    };

    const tweets: ParsedTweet[] = [];
    for (const target of targets) {
      try {
        const parsed = await parseTweetWithFetcher(target.id, nativeFetchJson, {
          authToken: settings.authToken,
          ct0: settings.ct0,
        });
        tweets.push(parsed);
      } catch (err: unknown) {
        const e = err as { code?: string; message?: string };
        errors.push({
          input: target.rawUrl,
          id: target.id,
          code: e?.code || 'PARSE_ERROR',
          message: e?.message || '推文解析失败',
        });
      }
    }

    return { ok: tweets.length > 0, tweets, errors };
  }

  // PC Electron / Web / LAN PWA: call local Node.js backend
  const res = await fetch(`${getApiBaseUrl()}/api/parse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      input,
      proxyUrl: settings.proxyUrl,
      useEnvProxy: settings.useEnvProxy,
      authToken: settings.authToken,
      ct0: settings.ct0,
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    return {
      ok: false,
      tweets: [],
      errors: [{ input, message: data?.error || `请求失败 (${res.status})` }],
    };
  }

  return {
    ok: Boolean(data.ok),
    tweets: Array.isArray(data.tweets) ? data.tweets : [],
    errors: Array.isArray(data.errors) ? data.errors : [],
  };
}

/**
 * Build a CORS-safe media URL for previews and streaming downloads.
 */
export function buildMediaProxyUrl(
  targetUrl: string,
  settings: AppSettings,
  opts?: { filename?: string; download?: boolean }
): string {
  if (!targetUrl) return '';
  if (getRuntimeMode() === 'android') {
    return targetUrl;
  }
  const params = new URLSearchParams({ url: targetUrl });
  if (opts?.filename) params.set('filename', opts.filename);
  if (opts?.download) params.set('download', '1');
  if (settings.proxyUrl.trim()) params.set('proxy', settings.proxyUrl.trim());
  if (!settings.useEnvProxy) params.set('useEnvProxy', '0');
  return `${getApiBaseUrl()}/api/media?${params.toString()}`;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const withoutPrefix = base64.includes(',') ? base64.split(',')[1] : base64;
  // Strip whitespace/newlines produced by Android's Base64.DEFAULT encoder
  const clean = withoutPrefix.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('文件编码失败'));
    reader.readAsDataURL(blob);
  });
}

function sanitizeAndroidFilename(filename: string): string {
  const clean = String(filename || 'xsave_media')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim();
  return clean || 'xsave_media';
}

function isGalleryMediaFile(filename: string): boolean {
  return /\.(jpe?g|png|gif|mp4|webp|webm)$/i.test(filename);
}

function toFileUri(pathOrUri: string): string {
  if (!pathOrUri) return '';
  if (pathOrUri.startsWith('file://') || pathOrUri.startsWith('content://')) {
    return pathOrUri;
  }
  return `file://${pathOrUri}`;
}

async function ensureAndroidStoragePermission(): Promise<void> {
  try {
    const perm = await Filesystem.checkPermissions();
    if (perm.publicStorage !== 'granted') {
      await Filesystem.requestPermissions();
    }
  } catch {
    // Android 11+ scoped storage grants public collection writes automatically
  }
}

/**
 * Resolve a non-colliding file path in an Android directory (avoids Android 11+ Scoped Storage
 * EACCES errors when overwriting a file created by a previous APK install).
 */
async function resolveUniqueAndroidPath(
  folder: string,
  filename: string,
  directory: Directory
): Promise<string> {
  const safe = sanitizeAndroidFilename(filename);
  const dotIdx = safe.lastIndexOf('.');
  const stem = dotIdx > 0 ? safe.slice(0, dotIdx) : safe;
  const ext = dotIdx > 0 ? safe.slice(dotIdx) : '';

  await Filesystem.mkdir({
    path: folder,
    directory,
    recursive: true,
  }).catch(() => {});

  for (let attempt = 0; attempt < 25; attempt++) {
    const candidateName = attempt === 0 ? safe : `${stem}_${attempt}${ext}`;
    const relPath = `${folder}/${candidateName}`;
    try {
      await Filesystem.stat({ path: relPath, directory });
      // File exists -> try next suffix
    } catch {
      return relPath;
    }
  }
  return `${folder}/${stem}_${Date.now()}${ext}`;
}

/**
 * Fetch media as a Blob (used for GIF conversion and ZIP bundling).
 */
export async function fetchMediaBlob(
  url: string,
  settings: AppSettings,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  if (getRuntimeMode() === 'android') {
    await syncAndroidHttpProxy(settings.proxyUrl);
    onProgress?.(15);
    const res = await CapacitorHttp.get({
      url,
      responseType: 'blob',
      headers: {
        Referer: 'https://x.com/',
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
      },
      connectTimeout: 30000,
      readTimeout: 60000,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`下载失败 (HTTP ${res.status})`);
    }
    onProgress?.(90);
    const mime =
      res.headers?.['content-type'] ||
      res.headers?.['Content-Type'] ||
      'application/octet-stream';

    if (res.data instanceof Blob) {
      onProgress?.(100);
      return res.data;
    }
    if (typeof res.data === 'string') {
      const bytes = base64ToUint8Array(res.data);
      onProgress?.(100);
      return new Blob([bytes.buffer as ArrayBuffer], { type: mime });
    }
    throw new Error('无法读取 Android 原生下载数据');
  }

  const proxyUrl = buildMediaProxyUrl(url, settings);
  const res = await fetch(proxyUrl);
  if (!res.ok) {
    throw new Error(`拉取媒体失败 (HTTP ${res.status})`);
  }

  const contentType = res.headers.get('content-type') || 'application/octet-stream';
  const totalBytes = Number(res.headers.get('content-length') || '0');

  if (!res.body || !onProgress) {
    const blob = await res.blob();
    onProgress?.(100);
    return blob;
  }

  const reader = res.body.getReader();
  const chunks: BlobPart[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(
        value.buffer.slice(
          value.byteOffset,
          value.byteOffset + value.byteLength
        ) as ArrayBuffer
      );
      loaded += value.length;
      if (totalBytes > 0) {
        onProgress(Math.min(99, Math.round((loaded / totalBytes) * 100)));
      }
    }
  }

  onProgress(100);
  return new Blob(chunks, { type: contentType });
}

/**
 * Save an in-memory Blob (e.g. converted .gif or .zip) to device storage.
 * On Android, photos/GIFs/videos go directly to DCIM/XSave (indexed into System Gallery!),
 * while ZIP archives go to Download/XSave, with automatic fallback to Documents/XSave.
 */
export async function saveBlobToDevice(
  blob: Blob,
  filename: string,
  settings: AppSettings
): Promise<SaveResult> {
  const mode = getRuntimeMode();

  if (mode === 'electron' && window.xsaveDesktop) {
    const buffer = await blob.arrayBuffer();
    const res = await window.xsaveDesktop.saveBinaryFile({
      filename,
      bytes: new Uint8Array(buffer),
      saveDir: settings.saveDir || undefined,
    });
    if (!res.ok) {
      throw new Error(res.error || '写入文件失败');
    }
    return {
      ok: true,
      location: res.filePath,
      message: `已保存至 ${res.filePath}`,
    };
  }

  if (mode === 'android') {
    await ensureAndroidStoragePermission();
    const base64Data = await blobToBase64(blob);
    const isMedia = isGalleryMediaFile(filename);
    const primaryFolder = isMedia ? 'DCIM/XSave' : 'Download/XSave';

    const candidates: Array<{ directory: Directory; folder: string; label: string }> = [
      {
        directory: Directory.ExternalStorage,
        folder: primaryFolder,
        label: isMedia ? '系统相册 (DCIM/XSave)' : '下载目录 (Download/XSave)',
      },
      {
        directory: Directory.Documents,
        folder: 'XSave',
        label: '文档目录 (Documents/XSave)',
      },
      {
        directory: Directory.External,
        folder: 'XSave',
        label: '应用存储 (XSave)',
      },
    ];

    let lastErr: unknown = null;
    for (const target of candidates) {
      try {
        const relPath = await resolveUniqueAndroidPath(
          target.folder,
          filename,
          target.directory
        );
        const saved = await Filesystem.writeFile({
          path: relPath,
          data: base64Data,
          directory: target.directory,
          recursive: true,
        });
        return {
          ok: true,
          location: relPath,
          uri: toFileUri(saved.uri),
          message: `已保存至手机${target.label}`,
        };
      } catch (err) {
        lastErr = err;
      }
    }
    throw new Error(
      `保存文件失败：${(lastErr as Error)?.message || '请检查手机存储权限'}`
    );
  }

  // Standard Web / PWA download
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(objectUrl);
  }, 1500);

  return {
    ok: true,
    message: `已开始下载 ${filename}`,
  };
}

/**
 * Download a remote media URL directly using the most efficient mechanism per platform.
 * On Android, uses native Java background streaming (`Filesystem.downloadFile`) directly
 * into DCIM/XSave so large HD videos use ~0 JS memory and appear immediately in System Gallery!
 */
export async function downloadRemoteMedia(
  url: string,
  filename: string,
  settings: AppSettings,
  onProgress?: (percent: number) => void
): Promise<SaveResult> {
  const mode = getRuntimeMode();

  if (mode === 'electron' && window.xsaveDesktop) {
    onProgress?.(25);
    const res = await window.xsaveDesktop.downloadMediaUrl({
      url,
      filename,
      proxyUrl: settings.proxyUrl,
      useEnvProxy: settings.useEnvProxy,
      saveDir: settings.saveDir || undefined,
    });
    onProgress?.(100);
    if (!res.ok) {
      throw new Error(res.error || '桌面端下载失败');
    }
    return {
      ok: true,
      location: res.filePath,
      message: `已保存至 ${res.filePath}`,
    };
  }

  if (mode === 'android') {
    await syncAndroidHttpProxy(settings.proxyUrl);
    await ensureAndroidStoragePermission();
    onProgress?.(5);

    const isMedia = isGalleryMediaFile(filename);
    const candidates: Array<{ directory: Directory; folder: string; label: string }> = [
      {
        directory: Directory.ExternalStorage,
        folder: isMedia ? 'DCIM/XSave' : 'Download/XSave',
        label: isMedia ? '系统相册 (DCIM/XSave)' : '下载目录 (Download/XSave)',
      },
      {
        directory: Directory.Documents,
        folder: 'XSave',
        label: '文档目录 (Documents/XSave)',
      },
      {
        directory: Directory.External,
        folder: 'XSave',
        label: '应用存储 (XSave)',
      },
    ];

    let progressHandle: PluginListenerHandle | null = null;
    if (onProgress) {
      try {
        progressHandle = await Filesystem.addListener('progress', (status) => {
          if (status.url === url && status.contentLength > 0) {
            const pct = Math.min(
              99,
              Math.round((status.bytes / status.contentLength) * 100)
            );
            onProgress(pct);
          }
        });
      } catch {
        // Progress listener optional
      }
    }

    try {
      let lastErr: unknown = null;
      for (const target of candidates) {
        try {
          const relPath = await resolveUniqueAndroidPath(
            target.folder,
            filename,
            target.directory
          );
          const downloaded = await Filesystem.downloadFile({
            url,
            path: relPath,
            directory: target.directory,
            progress: Boolean(onProgress),
            connectTimeout: 30000,
            readTimeout: 120000,
            headers: {
              Referer: 'https://x.com/',
              'User-Agent':
                'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
            },
          });
          onProgress?.(100);
          const savedPath = downloaded.path || relPath;
          return {
            ok: true,
            location: savedPath,
            uri: toFileUri(savedPath),
            message: `已保存至手机${target.label}`,
          };
        } catch (err) {
          lastErr = err;
        }
      }
      throw new Error(
        `安卓原生下载失败：${(lastErr as Error)?.message || '请检查网络或代理'}`
      );
    } finally {
      await progressHandle?.remove().catch(() => {});
    }
  }

  // Web / PWA: trigger browser-native streaming download directly from /api/media
  onProgress?.(50);
  const downloadUrl = buildMediaProxyUrl(url, settings, {
    filename,
    download: true,
  });
  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => document.body.removeChild(a), 1000);
  onProgress?.(100);

  return {
    ok: true,
    message: `已触发浏览器下载 ${filename}`,
  };
}

/**
 * Share a saved file on Android (e.g. send directly to WeChat / QQ / Gallery).
 */
export async function shareAndroidFile(uri: string, title: string): Promise<void> {
  if (getRuntimeMode() !== 'android') return;
  try {
    await Share.share({
      title,
      url: toFileUri(uri),
      dialogTitle: '分享到微信 / QQ / 其他应用',
    });
  } catch (err: unknown) {
    const msg = String((err as Error)?.message || '');
    if (!/cancel/i.test(msg)) {
      throw err;
    }
  }
}

/**
 * Test connectivity to X media parser API.
 */
export async function testConnectivity(
  settings: AppSettings
): Promise<{ ok: boolean; latencyMs?: number; effectiveProxy?: string; error?: string }> {
  if (getRuntimeMode() === 'android') {
    await syncAndroidHttpProxy(settings.proxyUrl);
    const start = Date.now();
    try {
      const res = await CapacitorHttp.get({
        url: 'https://api.fxtwitter.com/status/20',
        headers: { Accept: 'application/json' },
        connectTimeout: 10000,
        readTimeout: 10000,
      });
      const latencyMs = Date.now() - start;
      if (res.status === 200) {
        return {
          ok: true,
          latencyMs,
          effectiveProxy: settings.proxyUrl.trim() || 'Android 系统网络 / VPN',
        };
      }
      return { ok: false, latencyMs, error: `状态码 ${res.status}` };
    } catch (err: unknown) {
      return {
        ok: false,
        error: (err as Error)?.message || '无法连接，请开启手机 VPN 或配置局域网 HTTP 代理',
      };
    }
  }

  const res = await fetch(`${getApiBaseUrl()}/api/test-proxy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      proxyUrl: settings.proxyUrl,
      useEnvProxy: settings.useEnvProxy,
    }),
  });
  return res.json();
}
