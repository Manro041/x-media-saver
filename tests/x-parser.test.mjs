import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMediaFilename,
  computeSyndicationToken,
  extractTweetId,
  extractTweetInputs,
  normalizeFxTwitter,
  normalizeGraphQL,
  normalizeSyndication,
  normalizeVariants,
  normalizeVxTwitter,
  parseTweetWithFetcher,
  upgradePhotoUrl,
} from '../shared/x-parser.mjs';

test('extractTweetInputs parses x.com, twitter.com, mirrors, share text, t.co, and bare IDs', () => {
  const sample = `
    看看这个视频太强了 https://x.com/NASA/status/1876543210987654321?s=20&t=abc，
    还有图片 https://mobile.twitter.com/artist_01/status/1876543210987654322!
    重复链接 https://fxtwitter.com/NASA/status/1876543210987654321
    短链 https://t.co/XyZ12345
    1876543210987654323
  `;
  const list = extractTweetInputs(sample);
  const ids = list.filter((i) => i.type === 'tweet').map((i) => i.id);
  const shorts = list.filter((i) => i.type === 'shortlink').map((i) => i.url);

  assert.deepEqual(ids, [
    '1876543210987654323',
    '1876543210987654321',
    '1876543210987654322',
  ]);
  assert.deepEqual(shorts, ['https://t.co/XyZ12345']);
  assert.equal(extractTweetId('https://x.com/i/web/status/999888777666555444'), '999888777666555444');
});

test('upgradePhotoUrl upgrades twimg photos to lossless orig while keeping PNG format', () => {
  const jpg = upgradePhotoUrl('https://pbs.twimg.com/media/AbCdEfG.jpg:small');
  assert.equal(jpg.ext, 'jpg');
  assert.match(jpg.origUrl, /format=jpg/);
  assert.match(jpg.origUrl, /name=orig/);
  assert.match(jpg.previewUrl, /name=large/);

  const png = upgradePhotoUrl('https://pbs.twimg.com/media/PngSample?format=png&name=medium');
  assert.equal(png.ext, 'png');
  assert.match(png.origUrl, /format=png/);
  assert.match(png.origUrl, /name=orig/);
});

test('normalizeVariants filters m3u8, parses resolution, and sorts best quality first', () => {
  const variants = normalizeVariants([
    {
      content_type: 'application/x-mpegURL',
      url: 'https://video.twimg.com/ext_tw_video/1/pl/playlist.m3u8',
    },
    {
      bitrate: 632000,
      content_type: 'video/mp4',
      url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/640x360/low.mp4',
    },
    {
      bitrate: 2176000,
      content_type: 'video/mp4',
      url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/1920x1080/high.mp4',
    },
  ]);

  assert.equal(variants.length, 2);
  assert.equal(variants[0].width, 1920);
  assert.equal(variants[0].height, 1080);
  assert.match(variants[0].label, /1080p/);
  assert.equal(variants[1].width, 640);
});

test('normalizeFxTwitter handles photos, videos, GIFs, and quoted media fallback', () => {
  const fxJson = {
    code: 200,
    tweet: {
      id: '1001',
      text: 'Mixed media post',
      author: { name: 'Alice', screen_name: 'alice_dev', avatar_url: 'https://pbs.twimg.com/profile_images/1/a.jpg' },
      media: {
        all: [
          { type: 'photo', url: 'https://pbs.twimg.com/media/Photo1.png', width: 2048, height: 1024 },
          {
            type: 'gif',
            url: 'https://video.twimg.com/tweet_video/Gif1.mp4',
            thumbnail_url: 'https://pbs.twimg.com/tweet_video_thumb/Gif1.jpg',
            width: 480,
            height: 270,
          },
          {
            type: 'video',
            url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/v.mp4',
            thumbnail_url: 'https://pbs.twimg.com/ext_tw_video_thumb/1/img/t.jpg',
            duration: 18.4,
            variants: [
              { bitrate: 950000, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/v.mp4' },
              { bitrate: 320000, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/480x270/v.mp4' },
            ],
          },
        ],
      },
    },
  };

  const parsed = normalizeFxTwitter(fxJson);
  assert.equal(parsed.media.length, 3);
  assert.equal(parsed.media[0].kind, 'photo');
  assert.equal(parsed.media[0].ext, 'png');
  assert.equal(parsed.media[1].kind, 'gif');
  assert.equal(parsed.media[2].kind, 'video');
  assert.equal(parsed.media[2].variants.length, 2);

  // Filename generation
  assert.equal(
    buildMediaFilename(parsed, parsed.media[1], 'gif'),
    'alice_dev_1001_02_480x270.gif'
  );
});

test('normalizeVxTwitter, normalizeSyndication, and normalizeGraphQL produce uniform output', () => {
  const vx = normalizeVxTwitter({
    tweetID: '2002',
    text: 'Vx gif',
    user_name: 'Bob',
    user_screen_name: 'bob',
    media_extended: [
      {
        type: 'gif',
        url: 'https://video.twimg.com/tweet_video/abc.mp4',
        thumbnail_url: 'https://pbs.twimg.com/tweet_video_thumb/abc.jpg',
        size: { width: 400, height: 300 },
      },
    ],
  });
  assert.equal(vx.media[0].kind, 'gif');
  assert.equal(vx.media[0].width, 400);

  const synd = normalizeSyndication({
    id_str: '3003',
    text: 'Syndication video',
    user: { name: 'Carol', screen_name: 'carol' },
    mediaDetails: [
      {
        type: 'video',
        media_url_https: 'https://pbs.twimg.com/thumb.jpg',
        original_info: { width: 720, height: 1280 },
        video_info: {
          duration_millis: 12500,
          variants: [
            { bitrate: 1200000, content_type: 'video/mp4', url: 'https://video.twimg.com/v/720x1280/a.mp4' },
          ],
        },
      },
    ],
  });
  assert.equal(synd.media[0].kind, 'video');
  assert.equal(synd.media[0].durationSec, 12.5);
  assert.ok(computeSyndicationToken('1876543210987654321').length > 0);

  const gql = normalizeGraphQL({
    data: {
      tweetResult: {
        result: {
          rest_id: '4004',
          core: { user_results: { result: { legacy: { name: 'Dave', screen_name: 'dave' } } } },
          legacy: {
            full_text: 'NSFW photo',
            extended_entities: {
              media: [
                {
                  type: 'photo',
                  media_url_https: 'https://pbs.twimg.com/media/DavePhoto.jpg',
                  original_info: { width: 1600, height: 900 },
                },
              ],
            },
          },
        },
      },
    },
  });
  assert.equal(gql.source, 'graphql');
  assert.equal(gql.media[0].kind, 'photo');
  assert.match(gql.media[0].url, /name=orig/);
});

test('parseTweetWithFetcher falls back across providers and classifies login/network errors', async () => {
  // Fallback FxTwitter (500) -> VxTwitter (200)
  const calls = [];
  const tweet = await parseTweetWithFetcher('5555', async (url) => {
    calls.push(url);
    if (url.includes('fxtwitter')) return { status: 500, json: null };
    if (url.includes('vxtwitter')) {
      return {
        status: 200,
        json: {
          tweetID: '5555',
          user_name: 'FallbackUser',
          user_screen_name: 'fb_user',
          media_extended: [
            { type: 'image', url: 'https://pbs.twimg.com/media/Test.jpg', size: { width: 800, height: 600 } },
          ],
        },
      };
    }
    return { status: 404, json: null };
  });

  assert.equal(tweet.source, 'vxtwitter');
  assert.equal(tweet.media.length, 1);
  assert.equal(calls.length, 2);

  // Login-required detection
  await assert.rejects(
    () =>
      parseTweetWithFetcher('6666', async (url) => {
        if (url.includes('fxtwitter')) return { status: 401, json: { code: 401 } };
        return { status: 404, json: { error: 'NSFW tweet requires login' } };
      }),
    (err) => err.code === 'LOGIN_REQUIRED'
  );

  // Network error detection
  await assert.rejects(
    () =>
      parseTweetWithFetcher('7777', async () => {
        throw new Error('fetch failed ECONNREFUSED');
      }),
    (err) => err.code === 'NETWORK_ERROR'
  );
});
