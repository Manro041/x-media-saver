import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

/**
 * Dynamically transpile `src/services/platform.ts` with controlled Capacitor Android mocks
 * so we can unit-test every standalone Android branch in Node.js!
 */
async function loadAndroidPlatformWithMocks() {
  const ts = (await import('typescript')).default;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xsave_android_test_'));

  const state = {
    isNative: true,
    pendingShare: '看看这个动图 https://t.co/short123',
    activeProxy: '',
    httpCalls: [],
    existingPaths: new Set(['EXTERNAL_STORAGE:DCIM/XSave/nasa_9001_01.mp4']),
    failExternalStorage: false,
    mkdirCalls: [],
    writeCalls: [],
    downloadCalls: [],
    shareCalls: [],
    shareShouldCancel: false,
    progressListeners: [],
  };

  // Write mock modules into tmpDir
  const mockStateFile = path.join(tmpDir, 'mock-state.mjs');
  globalThis.__XSAVE_ANDROID_MOCK_STATE__ = state;
  fs.writeFileSync(
    mockStateFile,
    `export const state = globalThis.__XSAVE_ANDROID_MOCK_STATE__;\n`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(tmpDir, 'cap-core.mjs'),
    `import { state } from './mock-state.mjs';
export const Capacitor = {
  isNativePlatform: () => state.isNative,
};
export const CapacitorHttp = {
  get: async (opts) => {
    state.httpCalls.push(opts);
    if (opts.url === 'https://t.co/short123') {
      return { status: 200, url: 'https://x.com/NASA/status/9001', data: '' };
    }
    if (opts.url === 'https://api.fxtwitter.com/status/9001') {
      // Return JSON string to verify string-JSON parsing branch on Android
      return {
        status: 200,
        data: JSON.stringify({
          code: 200,
          tweet: {
            id: '9001',
            text: 'Android standalone test tweet',
            author: { name: 'NASA', screen_name: 'nasa' },
            media: {
              all: [
                {
                  type: 'gif',
                  url: 'https://video.twimg.com/tweet_video/test_gif.mp4',
                  thumbnail_url: 'https://pbs.twimg.com/tweet_video_thumb/test_gif.jpg',
                  width: 480,
                  height: 360,
                },
              ],
            },
          },
        }),
      };
    }
    if (opts.responseType === 'blob') {
      // Simulate Android Base64.DEFAULT with 76-char line breaks!
      const raw = Buffer.alloc(120, 0x42);
      raw[0] = 0x47; raw[1] = 0x49; raw[2] = 0x46; // 'GIF'
      const b64 = raw.toString('base64');
      const wrapped = b64.slice(0, 76) + '\\r\\n' + b64.slice(76) + '\\n';
      return {
        status: 200,
        headers: { 'Content-Type': 'video/mp4' },
        data: wrapped,
      };
    }
    return { status: 200, data: { tweet: { id: '20' } } };
  },
};
export function registerPlugin(name) {
  if (name === 'XSaveNative') {
    return {
      consumeSharedText: async () => {
        const t = state.pendingShare;
        state.pendingShare = '';
        return { text: t };
      },
      readClipboard: async () => ({ text: 'https://x.com/NASA/status/9001' }),
      setHttpProxy: async ({ proxyUrl }) => {
        state.activeProxy = proxyUrl;
        return { ok: true, activeProxy: proxyUrl };
      },
    };
  }
  return {};
}
`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(tmpDir, 'cap-fs.mjs'),
    `import { state } from './mock-state.mjs';
export const Directory = {
  Documents: 'DOCUMENTS',
  Data: 'DATA',
  Library: 'LIBRARY',
  Cache: 'CACHE',
  External: 'EXTERNAL',
  ExternalStorage: 'EXTERNAL_STORAGE',
};
export const Filesystem = {
  checkPermissions: async () => ({ publicStorage: 'granted' }),
  requestPermissions: async () => ({ publicStorage: 'granted' }),
  mkdir: async (opts) => {
    state.mkdirCalls.push(opts);
  },
  stat: async ({ path, directory }) => {
    if (state.existingPaths.has(directory + ':' + path)) {
      return { type: 'file', size: 100 };
    }
    throw new Error('File does not exist');
  },
  writeFile: async (opts) => {
    if (state.failExternalStorage && opts.directory === 'EXTERNAL_STORAGE') {
      throw new Error('EACCES: OEM restricted');
    }
    state.writeCalls.push(opts);
    return { uri: 'file:///storage/emulated/0/' + opts.path };
  },
  addListener: async (event, cb) => {
    state.progressListeners.push(cb);
    return {
      remove: async () => {
        const idx = state.progressListeners.indexOf(cb);
        if (idx >= 0) state.progressListeners.splice(idx, 1);
      },
    };
  },
  downloadFile: async (opts) => {
    if (state.failExternalStorage && opts.directory === 'EXTERNAL_STORAGE') {
      throw new Error('EACCES: OEM restricted');
    }
    state.downloadCalls.push(opts);
    for (const cb of state.progressListeners) {
      cb({ url: opts.url, bytes: 512, contentLength: 1024 });
    }
    return { path: '/storage/emulated/0/' + opts.path };
  },
};
`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(tmpDir, 'cap-share.mjs'),
    `import { state } from './mock-state.mjs';
export const Share = {
  share: async (opts) => {
    state.shareCalls.push(opts);
    if (state.shareShouldCancel) {
      throw new Error('Share canceled');
    }
  },
};
`,
    'utf8'
  );

  // Polyfill browser FileReader + atob if needed for Node
  if (typeof globalThis.FileReader === 'undefined') {
    globalThis.FileReader = class FileReader {
      readAsDataURL(blob) {
        blob.arrayBuffer().then((buf) => {
          const b64 = Buffer.from(buf).toString('base64');
          this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`;
          if (this.onloadend) this.onloadend();
        });
      }
    };
  }

  let platformSrc = fs.readFileSync(
    path.join(ROOT, 'src/services/platform.ts'),
    'utf8'
  );
  const sharedParserUrl = new URL('../shared/x-parser.mjs', import.meta.url).href;

  platformSrc = platformSrc
    .replace("from '@capacitor/core'", "from './cap-core.mjs'")
    .replace("from '@capacitor/filesystem'", "from './cap-fs.mjs'")
    .replace("from '@capacitor/share'", "from './cap-share.mjs'")
    .replace("from '@shared/x-parser.mjs'", `from '${sharedParserUrl}'`);

  const transpiled = ts.transpileModule(platformSrc, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  });

  const platformMjs = path.join(tmpDir, 'platform.mjs');
  fs.writeFileSync(platformMjs, transpiled.outputText, 'utf8');
  const mod = await import(`file://${platformMjs}`);

  return {
    mod,
    state,
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
  };
}

const SAMPLE_SETTINGS = {
  proxyUrl: 'http://192.168.1.8:7890',
  useEnvProxy: true,
  authToken: '',
  ct0: '',
  defaultGifPreset: 'wechat',
  saveDir: '',
  theme: 'dark',
};

test('Android standalone mode: Share Intent consumption, HTTP proxy sync, shortlink expansion, and tweet parsing', async () => {
  const { mod, state, cleanup } = await loadAndroidPlatformWithMocks();
  try {
    assert.equal(mod.getRuntimeMode(), 'android');

    // 1. Consume pending share text (once-only semantics) & native clipboard reader
    const firstShare = await mod.consumeAndroidSharedText();
    assert.equal(firstShare, '看看这个动图 https://t.co/short123');
    const secondShare = await mod.consumeAndroidSharedText();
    assert.equal(secondShare, '');

    const clip = await mod.readClipboardText();
    assert.equal(clip.ok, true);
    assert.equal(clip.text, 'https://x.com/NASA/status/9001');

    // 2. Parse shared text -> expands t.co/short123 -> parses tweet 9001 via CapacitorHttp
    const parsed = await mod.parseTweetLinks(firstShare, SAMPLE_SETTINGS);
    assert.equal(state.activeProxy, 'http://192.168.1.8:7890');
    assert.equal(parsed.ok, true);
    assert.equal(parsed.tweets.length, 1);
    assert.equal(parsed.tweets[0].id, '9001');
    assert.equal(parsed.tweets[0].media[0].kind, 'gif');
  } finally {
    cleanup();
  }
});

test('Android standalone mode: Base64 multiline decoding, Gallery DCIM streaming download, collision avoidance, and fallback', async () => {
  const { mod, state, cleanup } = await loadAndroidPlatformWithMocks();
  try {
    // 1. Multiline Base64 blob fetch (76-char CRLF/LF breaks from Android Base64.DEFAULT)
    const blob = await mod.fetchMediaBlob(
      'https://video.twimg.com/tweet_video/test_gif.mp4',
      SAMPLE_SETTINGS
    );
    assert.equal(blob.size, 120);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    assert.equal(bytes[0], 0x47);
    assert.equal(bytes[1], 0x49);
    assert.equal(bytes[2], 0x46);
    assert.equal(bytes[119], 0x42);

    // 2. Native streaming download into DCIM/XSave with collision avoidance
    // ('nasa_9001_01.mp4' already exists in mock -> must auto-rename to 'nasa_9001_01_1.mp4'!)
    const progressEvents = [];
    const dl = await mod.downloadRemoteMedia(
      'https://video.twimg.com/ext/9001.mp4',
      'nasa_9001_01.mp4',
      SAMPLE_SETTINGS,
      (pct) => progressEvents.push(pct)
    );
    assert.equal(dl.ok, true);
    assert.equal(state.downloadCalls[0].directory, 'EXTERNAL_STORAGE');
    assert.equal(state.downloadCalls[0].path, 'DCIM/XSave/nasa_9001_01_1.mp4');
    assert.equal(dl.uri, 'file:///storage/emulated/0/DCIM/XSave/nasa_9001_01_1.mp4');
    assert.ok(progressEvents.includes(50), 'Should report streaming 50% progress');
    assert.equal(state.progressListeners.length, 0, 'Should clean up progress listener');

    // 3. ZIP archive goes to Download/XSave instead of DCIM/XSave
    const zipSave = await mod.saveBlobToDevice(
      new Blob([new Uint8Array([80, 75, 5, 6])], { type: 'application/zip' }),
      'nasa_9001_media.zip',
      SAMPLE_SETTINGS
    );
    assert.equal(zipSave.location, 'Download/XSave/nasa_9001_media.zip');

    // 4. Fallback to Documents/XSave when OEM restricts EXTERNAL_STORAGE
    state.failExternalStorage = true;
    const fallbackSave = await mod.saveBlobToDevice(
      new Blob([new Uint8Array([71, 73, 70])], { type: 'image/gif' }),
      'sticker.gif',
      SAMPLE_SETTINGS
    );
    assert.equal(fallbackSave.location, 'XSave/sticker.gif');
    assert.match(fallbackSave.message, /Documents\/XSave/);

    // 5. Android Share sheet normalizes URI & swallows user cancellation gracefully
    state.shareShouldCancel = true;
    await mod.shareAndroidFile('/storage/emulated/0/DCIM/XSave/sticker.gif', 'sticker.gif');
    assert.equal(state.shareCalls[0].url, 'file:///storage/emulated/0/DCIM/XSave/sticker.gif');
  } finally {
    cleanup();
  }
});

test('Android native project files (Manifest, FileProvider, Java plugin, MainActivity, Icons) are valid', () => {
  const manifest = fs.readFileSync(
    path.join(ROOT, 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  assert.ok(manifest.includes('android.intent.action.SEND'));
  assert.ok(manifest.includes('android.permission.INTERNET'));
  assert.ok(manifest.includes('android.permission.WRITE_EXTERNAL_STORAGE'));
  assert.ok(manifest.includes('android:usesCleartextTraffic="true"'));

  const filePaths = fs.readFileSync(
    path.join(ROOT, 'android/app/src/main/res/xml/file_paths.xml'),
    'utf8'
  );
  assert.ok(filePaths.includes('external-path'));
  assert.ok(filePaths.includes('external-files-path'));

  const mainJava = fs.readFileSync(
    path.join(ROOT, 'android/app/src/main/java/com/xsave/app/MainActivity.java'),
    'utf8'
  );
  const regIdx = mainJava.indexOf('registerPlugin(XSaveNativePlugin.class)');
  const superIdx = mainJava.indexOf('super.onCreate(savedInstanceState)');
  assert.ok(regIdx > 0 && superIdx > regIdx, 'registerPlugin MUST run before super.onCreate');

  const pluginJava = fs.readFileSync(
    path.join(ROOT, 'android/app/src/main/java/com/xsave/app/XSaveNativePlugin.java'),
    'utf8'
  );
  assert.ok(pluginJava.includes('@CapacitorPlugin(name = "XSaveNative")'));
  assert.ok(pluginJava.includes('consumeSharedText'));
  assert.ok(pluginJava.includes('readClipboard'));
  assert.ok(pluginJava.includes('ClipboardManager'));
  assert.ok(pluginJava.includes('setHttpProxy'));

  const iconPng = fs.readFileSync(
    path.join(ROOT, 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png')
  );
  assert.deepEqual(
    [...iconPng.slice(0, 8)],
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    'Launcher icon should be a valid PNG'
  );
});
