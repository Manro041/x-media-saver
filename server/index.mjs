import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  extractTweetId,
  extractTweetInputs,
  parseTweetWithFetcher,
} from '../shared/x-parser.mjs';
import {
  fetchJsonWithProxy,
  isAllowedMediaUrl,
  openHttpStream,
  resolveProxyUrl,
  resolveShortUrl,
} from './http-client.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_DIST_DIR = path.join(ROOT_DIR, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
};

/**
 * Collect local LAN IPv4 addresses for mobile phone QR connection.
 */
export function getLanAddresses() {
  const nets = os.networkInterfaces();
  const addresses = [];
  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    for (const net of list) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push({ interface: name, address: net.address });
      }
    }
  }
  // Prefer typical private LAN ranges (192.168.x.x, 10.x.x.x, 172.16-31.x.x)
  addresses.sort((a, b) => {
    const score = (ip) => {
      if (ip.startsWith('192.168.')) return 0;
      if (ip.startsWith('10.')) return 1;
      if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
      return 3;
    };
    return score(a.address) - score(b.address);
  });
  return addresses;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('请求体过大'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

function sanitizeFilename(name) {
  const cleaned = String(name || 'xsave_media')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim();
  return cleaned || 'xsave_media';
}

function serveStaticFile(req, res, distDir) {
  const parsedUrl = new URL(req.url, 'http://localhost');
  let pathname = decodeURIComponent(parsedUrl.pathname);
  if (pathname === '/') pathname = '/index.html';

  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(distDir, safePath);

  if (!filePath.startsWith(distDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    const fallback = path.join(distDir, 'index.html');
    if (fs.existsSync(fallback)) {
      filePath = fallback;
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Frontend not built yet. Run "npm run build" or use "npm run dev".');
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  fs.createReadStream(filePath).pipe(res);
}

/**
 * Create the HTTP request handler (exported for unit tests and Electron embedding).
 */
export function createAppHandler({ distDir = DEFAULT_DIST_DIR, getPort = () => 3789 } = {}) {
  return async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const pathname = reqUrl.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Range',
      });
      res.end();
      return;
    }

    // 1. Server & LAN info (for QR code mobile connect)
    if (req.method === 'GET' && pathname === '/api/info') {
      const port = getPort();
      const lan = getLanAddresses();
      const lanUrls = lan.map((entry) => ({
        interface: entry.interface,
        address: entry.address,
        url: `http://${entry.address}:${port}`,
      }));
      sendJson(res, 200, {
        ok: true,
        app: 'XSave',
        version: '1.0.0',
        port,
        envProxy: resolveProxyUrl('', true) || null,
        lanUrls,
        primaryLanUrl: lanUrls[0]?.url || `http://127.0.0.1:${port}`,
      });
      return;
    }

    // 2. Parse one or multiple X/Twitter links
    if (req.method === 'POST' && pathname === '/api/parse') {
      try {
        const body = await readJsonBody(req);
        const rawInput = String(body.input || '').trim();
        const proxyUrl = String(body.proxyUrl || '').trim();
        const useEnvProxy = body.useEnvProxy !== false;
        const authToken = String(body.authToken || '').trim();
        const ct0 = String(body.ct0 || '').trim();

        if (!rawInput) {
          sendJson(res, 400, { ok: false, error: '请输入 X (Twitter) 推文链接' });
          return;
        }

        const extracted = extractTweetInputs(rawInput);
        if (extracted.length === 0) {
          sendJson(res, 400, {
            ok: false,
            error: '未识别到有效的 X / Twitter 推文链接，请检查后重试（示例：https://x.com/user/status/123456...）',
          });
          return;
        }

        // Resolve t.co short links first
        const tweetTargets = [];
        const seenIds = new Set();
        const errors = [];

        for (const item of extracted) {
          if (item.type === 'tweet') {
            if (!seenIds.has(item.id)) {
              seenIds.add(item.id);
              tweetTargets.push({ id: item.id, rawUrl: item.rawUrl });
            }
          } else if (item.type === 'shortlink') {
            const expanded = await resolveShortUrl(item.url, { proxyUrl, useEnvProxy });
            const resolvedId = extractTweetId(expanded);
            if (resolvedId && !seenIds.has(resolvedId)) {
              seenIds.add(resolvedId);
              tweetTargets.push({ id: resolvedId, rawUrl: expanded });
            } else {
              errors.push({
                input: item.url,
                code: 'INVALID_SHORTLINK',
                message: `短链接 ${item.url} 未指向有效推文（解析结果：${expanded}）`,
              });
            }
          }
        }

        const fetcher = (url, headers) =>
          fetchJsonWithProxy(url, headers, { proxyUrl, useEnvProxy });

        const tweets = [];
        // Parse with mild parallelism (up to 3 at once)
        const batchSize = 3;
        for (let i = 0; i < tweetTargets.length; i += batchSize) {
          const slice = tweetTargets.slice(i, i + batchSize);
          const settled = await Promise.allSettled(
            slice.map((target) =>
              parseTweetWithFetcher(target.id, fetcher, { authToken, ct0 })
            )
          );
          settled.forEach((result, idx) => {
            if (result.status === 'fulfilled') {
              tweets.push(result.value);
            } else {
              errors.push({
                input: slice[idx].rawUrl,
                id: slice[idx].id,
                code: result.reason?.code || 'PARSE_ERROR',
                message: result.reason?.message || '推文解析失败',
              });
            }
          });
        }

        sendJson(res, 200, {
          ok: tweets.length > 0,
          tweets,
          errors,
        });
      } catch (err) {
        sendJson(res, 500, {
          ok: false,
          error: err?.message || '服务器解析异常',
        });
      }
      return;
    }

    // 3. Test proxy & X API connectivity
    if (req.method === 'POST' && pathname === '/api/test-proxy') {
      try {
        const body = await readJsonBody(req);
        const proxyUrl = String(body.proxyUrl || '').trim();
        const useEnvProxy = body.useEnvProxy !== false;
        const started = Date.now();
        const result = await fetchJsonWithProxy(
          'https://api.fxtwitter.com/status/20',
          { Accept: 'application/json', 'User-Agent': 'XSave/1.0' },
          { proxyUrl, useEnvProxy, timeoutMs: 10000 }
        );
        const latencyMs = Date.now() - started;
        if (result.status === 200 && result.json?.tweet) {
          sendJson(res, 200, {
            ok: true,
            latencyMs,
            effectiveProxy: resolveProxyUrl(proxyUrl, useEnvProxy) || '直连（无代理）',
          });
        } else {
          sendJson(res, 200, {
            ok: false,
            latencyMs,
            error: `接口返回状态码 ${result.status}`,
          });
        }
      } catch (err) {
        sendJson(res, 200, {
          ok: false,
          error: err?.message || '连接失败，请检查代理地址与端口',
        });
      }
      return;
    }

    // 4. Media streaming & download proxy (CORS-free, supports Range for video seeking + GIF conversion)
    if (req.method === 'GET' && pathname === '/api/media') {
      const targetUrl = reqUrl.searchParams.get('url') || '';
      const filename = reqUrl.searchParams.get('filename') || '';
      const forceDownload = reqUrl.searchParams.get('download') === '1';
      const proxyUrl = reqUrl.searchParams.get('proxy') || '';
      const useEnvProxy = reqUrl.searchParams.get('useEnvProxy') !== '0';

      if (!targetUrl || !isAllowedMediaUrl(targetUrl)) {
        sendJson(res, 400, { ok: false, error: '非法或不允许的媒体链接地址' });
        return;
      }

      try {
        const forwardHeaders = {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          Referer: 'https://x.com/',
        };
        if (req.headers.range) {
          forwardHeaders.Range = req.headers.range;
        }

        const upstream = await openHttpStream(targetUrl, {
          method: 'GET',
          headers: forwardHeaders,
          proxyUrl,
          useEnvProxy,
          timeoutMs: 45000,
          followRedirects: true,
        });

        const outHeaders = {
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          'Cache-Control': 'public, max-age=1800',
        };

        if (upstream.headers['content-type']) {
          outHeaders['Content-Type'] = upstream.headers['content-type'];
        }
        if (upstream.headers['content-length']) {
          outHeaders['Content-Length'] = upstream.headers['content-length'];
        }
        if (upstream.headers['content-range']) {
          outHeaders['Content-Range'] = upstream.headers['content-range'];
        }
        if (upstream.headers['accept-ranges']) {
          outHeaders['Accept-Ranges'] = upstream.headers['accept-ranges'];
        }
        if (forceDownload) {
          const safe = sanitizeFilename(filename || 'xsave_media');
          outHeaders['Content-Disposition'] =
            `attachment; filename="${safe.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
        }

        res.writeHead(upstream.status || 200, outHeaders);
        upstream.stream.on('error', () => {
          if (!res.headersSent) res.writeHead(502);
          res.end();
        });
        req.on('close', () => {
          upstream.stream.destroy?.();
        });
        upstream.stream.pipe(res);
      } catch (err) {
        if (!res.headersSent) {
          sendJson(res, 502, {
            ok: false,
            error: `媒体拉取失败：${err?.message || '网络错误'}`,
          });
        }
      }
      return;
    }

    // 5. Static frontend files (for production / LAN PWA / Electron)
    serveStaticFile(req, res, distDir);
  };
}

/**
 * Start the XSave HTTP server.
 */
export function startServer({
  port = Number(process.env.PORT || 3789),
  host = process.env.HOST || '0.0.0.0',
  distDir = DEFAULT_DIST_DIR,
} = {}) {
  let boundPort = port;
  const handler = createAppHandler({ distDir, getPort: () => boundPort });
  const server = http.createServer(handler);

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      boundPort = typeof addr === 'object' && addr ? addr.port : port;
      const lan = getLanAddresses();
      resolve({
        server,
        port: boundPort,
        host,
        localUrl: `http://127.0.0.1:${boundPort}`,
        lanUrls: lan.map((l) => `http://${l.address}:${boundPort}`),
      });
    });
  });
}

// Run directly when executed via `node server/index.mjs`
const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  startServer()
    .then(({ localUrl, lanUrls }) => {
      console.log('');
      console.log('  ╔══════════════════════════════════════════════════════╗');
      console.log('  ║          XSave · X 媒体下载助手已启动                ║');
      console.log('  ╚══════════════════════════════════════════════════════╝');
      console.log(`  PC 本机访问:   ${localUrl}`);
      if (lanUrls.length > 0) {
        console.log(`  手机局域网访问: ${lanUrls[0]}  (扫码可直接安装为 PWA App)`);
      }
      const envProxy = resolveProxyUrl('', true);
      if (envProxy) {
        console.log(`  已检测到系统代理: ${envProxy}`);
      }
      console.log('');
    })
    .catch((err) => {
      console.error('XSave 服务启动失败:', err);
      process.exit(1);
    });
}
