import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import { ProxyAgent } from 'undici';
import { SocksProxyAgent } from 'socks-proxy-agent';

const ALLOWED_MEDIA_HOST_SUFFIXES = [
  'twimg.com',
  'twitter.com',
  'x.com',
  't.co',
  'fxtwitter.com',
  'vxtwitter.com',
];

/**
 * Validate whether a URL is an allowed X/Twitter media or API host (prevents SSRF).
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isAllowedMediaUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    return ALLOWED_MEDIA_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

/**
 * Resolve effective proxy URL from explicit override or environment variables.
 * @param {string | undefined} explicitProxy
 * @param {boolean} [useEnvFallback=true]
 * @returns {string}
 */
export function resolveProxyUrl(explicitProxy, useEnvFallback = true) {
  const trimmed = (explicitProxy || '').trim();
  if (trimmed) return trimmed;
  if (!useEnvFallback) return '';
  return (
    process.env.XSAVE_PROXY ||
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy ||
    ''
  ).trim();
}

const undiciAgents = new Map();
const socksAgents = new Map();

function getUndiciAgent(proxyUrl) {
  if (!undiciAgents.has(proxyUrl)) {
    undiciAgents.set(proxyUrl, new ProxyAgent(proxyUrl));
  }
  return undiciAgents.get(proxyUrl);
}

function getSocksAgent(proxyUrl) {
  if (!socksAgents.has(proxyUrl)) {
    socksAgents.set(proxyUrl, new SocksProxyAgent(proxyUrl));
  }
  return socksAgents.get(proxyUrl);
}

function isSocksProxy(proxyUrl) {
  return /^socks[45]h?:\/\//i.test(proxyUrl);
}

/**
 * Low-level HTTP request over SOCKS proxy using Node http/https + SocksProxyAgent.
 */
function requestViaSocks(url, { method = 'GET', headers = {}, proxyUrl, timeoutMs = 20000, followRedirects = true, maxRedirects = 5 }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const agent = getSocksAgent(proxyUrl);

    const req = lib.request(
      u,
      {
        method,
        headers,
        agent,
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        const location = res.headers.location;
        if (
          followRedirects &&
          location &&
          [301, 302, 303, 307, 308].includes(status) &&
          maxRedirects > 0
        ) {
          res.resume();
          const nextUrl = new URL(location, u).toString();
          resolve(
            requestViaSocks(nextUrl, {
              method,
              headers,
              proxyUrl,
              timeoutMs,
              followRedirects,
              maxRedirects: maxRedirects - 1,
            })
          );
          return;
        }
        resolve({
          status,
          headers: res.headers,
          finalUrl: u.toString(),
          stream: res,
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`请求超时 (${timeoutMs}ms)`));
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * Unified proxy-aware HTTP request returning status, headers, finalUrl, and a Node Readable stream.
 */
export async function openHttpStream(
  url,
  {
    method = 'GET',
    headers = {},
    proxyUrl = '',
    useEnvProxy = true,
    timeoutMs = 20000,
    followRedirects = true,
  } = {}
) {
  const effectiveProxy = resolveProxyUrl(proxyUrl, useEnvProxy);

  if (effectiveProxy && isSocksProxy(effectiveProxy)) {
    return requestViaSocks(url, {
      method,
      headers,
      proxyUrl: effectiveProxy,
      timeoutMs,
      followRedirects,
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const fetchOpts = {
      method,
      headers,
      redirect: followRedirects ? 'follow' : 'manual',
      signal: controller.signal,
    };
    if (effectiveProxy) {
      fetchOpts.dispatcher = getUndiciAgent(effectiveProxy);
    }

    const res = await fetch(url, fetchOpts);
    const outHeaders = {};
    res.headers.forEach((value, key) => {
      outHeaders[key.toLowerCase()] = value;
    });

    const nodeStream = res.body ? Readable.fromWeb(res.body) : Readable.from([]);
    return {
      status: res.status,
      headers: outHeaders,
      finalUrl: res.url || url,
      stream: nodeStream,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch JSON with automatic proxy support.
 */
export async function fetchJsonWithProxy(url, headers = {}, options = {}) {
  const res = await openHttpStream(url, {
    method: 'GET',
    headers,
    proxyUrl: options.proxyUrl,
    useEnvProxy: options.useEnvProxy ?? true,
    timeoutMs: options.timeoutMs ?? 15000,
    followRedirects: true,
  });

  const chunks = [];
  for await (const chunk of res.stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString('utf8');
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, rawText: text };
}

/**
 * Resolve a t.co short link to its destination URL.
 */
export async function resolveShortUrl(shortUrl, options = {}) {
  try {
    const res = await openHttpStream(shortUrl, {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      },
      proxyUrl: options.proxyUrl,
      useEnvProxy: options.useEnvProxy ?? true,
      timeoutMs: options.timeoutMs ?? 10000,
      followRedirects: false,
    });
    res.stream?.resume?.();
    if (res.headers.location) {
      return new URL(res.headers.location, shortUrl).toString();
    }
    return res.finalUrl || shortUrl;
  } catch {
    return shortUrl;
  }
}
