import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../server/index.mjs';
import { isAllowedMediaUrl } from '../server/http-client.mjs';

test('isAllowedMediaUrl enforces strict X/twimg host allowlist (SSRF protection)', () => {
  assert.equal(isAllowedMediaUrl('https://pbs.twimg.com/media/abc.jpg?name=orig'), true);
  assert.equal(isAllowedMediaUrl('https://video.twimg.com/tweet_video/abc.mp4'), true);
  assert.equal(isAllowedMediaUrl('https://x.com/user/status/123'), true);

  assert.equal(isAllowedMediaUrl('http://127.0.0.1:3789/api/info'), false);
  assert.equal(isAllowedMediaUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isAllowedMediaUrl('https://evil.example.com/twimg.com/a.jpg'), false);
  assert.equal(isAllowedMediaUrl('file:///etc/passwd'), false);
});

test('HTTP server /api/info, /api/parse validation, and /api/media SSRF guard', async () => {
  const handle = await startServer({ port: 0, host: '127.0.0.1' });
  try {
    // 1. /api/info
    const infoRes = await fetch(`${handle.localUrl}/api/info`);
    assert.equal(infoRes.status, 200);
    const info = await infoRes.json();
    assert.equal(info.ok, true);
    assert.equal(info.app, 'XSave');
    assert.equal(info.port, handle.port);

    // 2. /api/parse rejects empty/non-X input
    const badParse = await fetch(`${handle.localUrl}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'https://example.com/not-a-tweet' }),
    });
    assert.equal(badParse.status, 400);
    const badJson = await badParse.json();
    assert.equal(badJson.ok, false);
    assert.match(badJson.error, /未识别到有效/);

    // 3. /api/media blocks disallowed hosts
    const ssrfRes = await fetch(
      `${handle.localUrl}/api/media?url=${encodeURIComponent('http://127.0.0.1:8080/secret')}`
    );
    assert.equal(ssrfRes.status, 400);
  } finally {
    handle.server.close();
  }
});
