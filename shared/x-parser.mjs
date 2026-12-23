/**
 * XSave Shared X/Twitter URL Parser & Multi-Source Media Extractor
 * Isomorphic ESM: runs cleanly in Node.js (PC server / Electron) and Browser/Capacitor (Android APK).
 */

const TWEET_HOST_PATTERN =
  '(?:(?:mobile\\.|www\\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx|twittpr|pxtwitter)\\.com)';

const STATUS_URL_REGEX = new RegExp(
  `https?:\\/\\/${TWEET_HOST_PATTERN}\\/(?:[^\\s\\/]+\\/)?(?:web\\/)?status(?:es)?\\/(\\d{1,22})(?:[^\\s"'<>]*)?`,
  'gi'
);

const SHORT_URL_REGEX = /https?:\/\/t\.co\/[A-Za-z0-9]+/gi;
const BARE_ID_REGEX = /^\d{10,22}$/;

/**
 * Extract tweet IDs and t.co short links from arbitrary user input / share text.
 * @param {string} rawText
 * @returns {Array<{ type: 'tweet', id: string, rawUrl: string } | { type: 'shortlink', url: string }>}
 */
export function extractTweetInputs(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const results = [];
  const seenIds = new Set();
  const seenShort = new Set();

  // Check if entire input (or individual lines) are bare numeric tweet IDs
  const lines = trimmed.split(/\r?\n/);
  for (const line of lines) {
    const clean = line.trim();
    if (BARE_ID_REGEX.test(clean) && !seenIds.has(clean)) {
      seenIds.add(clean);
      results.push({
        type: 'tweet',
        id: clean,
        rawUrl: `https://x.com/i/status/${clean}`,
      });
    }
  }

  // Extract full status URLs
  STATUS_URL_REGEX.lastIndex = 0;
  let match;
  while ((match = STATUS_URL_REGEX.exec(trimmed)) !== null) {
    const id = match[1];
    const rawUrl = cleanTrailingPunctuation(match[0]);
    if (id && !seenIds.has(id)) {
      seenIds.add(id);
      results.push({ type: 'tweet', id, rawUrl });
    }
  }

  // Extract t.co short links
  SHORT_URL_REGEX.lastIndex = 0;
  while ((match = SHORT_URL_REGEX.exec(trimmed)) !== null) {
    const url = cleanTrailingPunctuation(match[0]);
    if (url && !seenShort.has(url)) {
      seenShort.add(url);
      results.push({ type: 'shortlink', url });
    }
  }

  return results;
}

/**
 * Extract a single tweet ID from a URL or ID string.
 * @param {string} input
 * @returns {string | null}
 */
export function extractTweetId(input) {
  if (!input || typeof input !== 'string') return null;
  const clean = input.trim();
  if (BARE_ID_REGEX.test(clean)) return clean;
  STATUS_URL_REGEX.lastIndex = 0;
  const m = STATUS_URL_REGEX.exec(clean);
  return m ? m[1] : null;
}

function cleanTrailingPunctuation(url) {
  return url.replace(/[),.;!?'"\]]+$/, '');
}

/**
 * Compute X Syndication embed API token from tweet ID.
 * @param {string} tweetId
 * @returns {string}
 */
export function computeSyndicationToken(tweetId) {
  return ((Number(tweetId) / 1e15) * Math.PI)
    .toString(36)
    .replace(/(0+|\.)/g, '');
}

/**
 * Upgrade a twimg photo URL to original lossless resolution (?name=orig)
 * and generate a lighter preview URL.
 * @param {string} rawUrl
 * @returns {{ origUrl: string, previewUrl: string, ext: string }}
 */
export function upgradePhotoUrl(rawUrl) {
  if (!rawUrl) return { origUrl: '', previewUrl: '', ext: 'jpg' };

  try {
    const u = new URL(rawUrl);
    if (u.hostname.endsWith('twimg.com') && u.pathname.includes('/media/')) {
      let format = u.searchParams.get('format') || '';
      const extMatch = u.pathname.match(/\.([a-zA-Z0-9]+)(?::[a-z]+)?$/);
      if (extMatch) {
        if (!format) format = extMatch[1].toLowerCase();
        u.pathname = u.pathname.replace(/\.[a-zA-Z0-9]+(?::[a-z]+)?$/, '');
      }
      format = (format || 'jpg').toLowerCase();
      if (format === 'jpeg') format = 'jpg';
      // Prefer jpg/png over webp for universal compatibility when requesting orig
      const targetFormat = format === 'png' ? 'png' : 'jpg';

      const orig = new URL(u.toString());
      orig.searchParams.set('format', targetFormat);
      orig.searchParams.set('name', 'orig');

      const preview = new URL(u.toString());
      preview.searchParams.set('format', targetFormat);
      preview.searchParams.set('name', 'large');

      return {
        origUrl: orig.toString(),
        previewUrl: preview.toString(),
        ext: targetFormat,
      };
    }
  } catch {
    // Fallback to raw URL
  }

  const extMatch = rawUrl.match(/\.([a-zA-Z0-9]{3,4})(?:[?#]|$)/);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  return { origUrl: rawUrl, previewUrl: rawUrl, ext: ext === 'jpeg' ? 'jpg' : ext };
}

/**
 * Parse video dimensions from X video.twimg.com variant URLs.
 * Examples: .../vid/avc1/1920x1080/xxx.mp4 or .../vid/720x1280/xxx.mp4
 * @param {string} url
 * @returns {{ width?: number, height?: number }}
 */
export function parseVideoDimensions(url) {
  if (!url) return {};
  const m = url.match(/\/(\d{2,4})x(\d{2,4})\//);
  if (!m) return {};
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return {};
  return { width, height };
}

/**
 * Format bitrate in human-readable form.
 * @param {number | undefined} bitrate
 * @returns {string}
 */
export function formatBitrate(bitrate) {
  if (!bitrate || bitrate <= 0) return '';
  if (bitrate >= 1_000_000) {
    return `${(bitrate / 1_000_000).toFixed(1)} Mbps`;
  }
  return `${Math.round(bitrate / 1000)} kbps`;
}

/**
 * Build user-friendly resolution label for a video variant.
 * @param {{ width?: number, height?: number, bitrate?: number }} v
 * @returns {string}
 */
export function buildVariantLabel(v) {
  const shortEdge =
    v.width && v.height ? Math.min(v.width, v.height) : undefined;
  let quality = '标准 MP4';
  if (shortEdge) {
    if (shortEdge >= 1080) quality = `${shortEdge}p 超清`;
    else if (shortEdge >= 720) quality = `${shortEdge}p 高清`;
    else quality = `${shortEdge}p`;
  } else if (v.bitrate) {
    if (v.bitrate >= 2_000_000) quality = '超清 MP4';
    else if (v.bitrate >= 800_000) quality = '高清 MP4';
    else quality = '标清 MP4';
  }

  const dims = v.width && v.height ? `${v.width}×${v.height}` : '';
  const br = formatBitrate(v.bitrate);
  const extras = [dims, br].filter(Boolean).join(' · ');
  return extras ? `${quality} (${extras})` : quality;
}

/**
 * Normalize and sort video/gif variants descending by bitrate / resolution.
 * @param {Array<{ url?: string, content_type?: string, contentType?: string, bitrate?: number }>} rawVariants
 * @param {string} [fallbackUrl]
 */
export function normalizeVariants(rawVariants, fallbackUrl) {
  const list = Array.isArray(rawVariants) ? rawVariants : [];
  const mp4Map = new Map();

  for (const raw of list) {
    if (!raw || !raw.url) continue;
    const contentType = (raw.content_type || raw.contentType || '').toLowerCase();
    const isMp4 =
      contentType.includes('mp4') ||
      (!contentType && /\.mp4(?:[?#]|$)/i.test(raw.url));
    if (!isMp4) continue;

    const dims = parseVideoDimensions(raw.url);
    const bitrate = typeof raw.bitrate === 'number' ? raw.bitrate : undefined;
    const item = {
      url: raw.url,
      contentType: 'video/mp4',
      bitrate,
      width: dims.width,
      height: dims.height,
      label: buildVariantLabel({ ...dims, bitrate }),
    };
    mp4Map.set(raw.url, item);
  }

  if (fallbackUrl && !mp4Map.has(fallbackUrl) && /\.mp4(?:[?#]|$)/i.test(fallbackUrl)) {
    const dims = parseVideoDimensions(fallbackUrl);
    mp4Map.set(fallbackUrl, {
      url: fallbackUrl,
      contentType: 'video/mp4',
      width: dims.width,
      height: dims.height,
      label: buildVariantLabel(dims),
    });
  }

  const sorted = Array.from(mp4Map.values()).sort((a, b) => {
    const scoreA = (a.bitrate || 0) + ((a.width || 0) * (a.height || 0));
    const scoreB = (b.bitrate || 0) + ((b.width || 0) * (b.height || 0));
    return scoreB - scoreA;
  });

  return sorted;
}

/**
 * Normalize FxTwitter API response (`https://api.fxtwitter.com/status/{id}`).
 */
export function normalizeFxTwitter(json, fallbackId) {
  const tweet = json?.tweet;
  if (!tweet) return null;

  const id = String(tweet.id || fallbackId || '');
  const handle = tweet.author?.screen_name || 'unknown';
  const media = [];

  const collectMedia = (mediaObj, fromQuote = false) => {
    if (!mediaObj) return;
    const rawList = Array.isArray(mediaObj.all)
      ? mediaObj.all
      : [
          ...(Array.isArray(mediaObj.photos) ? mediaObj.photos : []),
          ...(Array.isArray(mediaObj.videos) ? mediaObj.videos : []),
        ];

    for (const item of rawList) {
      if (!item || !item.url) continue;
      const idx = media.length + 1;
      const rawType = String(item.type || '').toLowerCase();

      if (rawType === 'photo' || rawType === 'image') {
        const { origUrl, previewUrl, ext } = upgradePhotoUrl(item.url);
        media.push({
          id: `${id}_m${idx}`,
          index: idx,
          kind: 'photo',
          url: origUrl,
          previewUrl,
          width: item.width || undefined,
          height: item.height || undefined,
          ext,
          altText: item.altText || undefined,
          fromQuote,
        });
      } else if (rawType === 'gif' || rawType === 'animated_gif') {
        const variants = normalizeVariants(item.variants, item.url);
        const bestUrl = variants[0]?.url || item.url;
        media.push({
          id: `${id}_m${idx}`,
          index: idx,
          kind: 'gif',
          url: bestUrl,
          previewUrl: item.thumbnail_url || '',
          width: item.width || variants[0]?.width,
          height: item.height || variants[0]?.height,
          durationSec: item.duration || undefined,
          ext: 'mp4',
          variants:
            variants.length > 0
              ? variants
              : [
                  {
                    url: bestUrl,
                    contentType: 'video/mp4',
                    width: item.width,
                    height: item.height,
                    label: '原画质 MP4 (GIF 源视频)',
                  },
                ],
          fromQuote,
        });
      } else if (rawType === 'video') {
        const variants = normalizeVariants(item.variants, item.url);
        const best = variants[0];
        media.push({
          id: `${id}_m${idx}`,
          index: idx,
          kind: 'video',
          url: best?.url || item.url,
          previewUrl: item.thumbnail_url || '',
          width: item.width || best?.width,
          height: item.height || best?.height,
          durationSec: item.duration || undefined,
          ext: 'mp4',
          variants:
            variants.length > 0
              ? variants
              : [
                  {
                    url: item.url,
                    contentType: 'video/mp4',
                    width: item.width,
                    height: item.height,
                    label: buildVariantLabel({ width: item.width, height: item.height }),
                  },
                ],
          fromQuote,
        });
      }
    }
  };

  collectMedia(tweet.media, false);
  const mainCount = media.length;
  if (mainCount === 0 && tweet.quote?.media) {
    collectMedia(tweet.quote.media, true);
  }

  return {
    id,
    url: tweet.url || `https://x.com/${handle}/status/${id}`,
    source: 'fxtwitter',
    text: tweet.text || '',
    createdAt: tweet.created_at || undefined,
    author: {
      name: tweet.author?.name || handle,
      handle,
      avatarUrl: tweet.author?.avatar_url || undefined,
    },
    stats: {
      likes: tweet.likes,
      retweets: tweet.retweets,
      replies: tweet.replies,
      views: tweet.views,
    },
    media,
    hasQuotedMedia: mainCount === 0 && media.length > 0,
    possiblySensitive: Boolean(tweet.possibly_sensitive),
  };
}

/**
 * Normalize VxTwitter API response (`https://api.vxtwitter.com/Twitter/status/{id}`).
 */
export function normalizeVxTwitter(json, fallbackId) {
  if (!json || (!json.tweetID && !json.user_screen_name)) return null;

  const id = String(json.tweetID || fallbackId || '');
  const handle = json.user_screen_name || 'unknown';
  const media = [];

  const collectVx = (list, fromQuote = false) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || !item.url) continue;
      const idx = media.length + 1;
      const rawType = String(item.type || '').toLowerCase();
      const width = item.size?.width || undefined;
      const height = item.size?.height || undefined;

      if (rawType === 'image' || rawType === 'photo') {
        const { origUrl, previewUrl, ext } = upgradePhotoUrl(item.url);
        media.push({
          id: `${id}_m${idx}`,
          index: idx,
          kind: 'photo',
          url: origUrl,
          previewUrl,
          width,
          height,
          ext,
          altText: item.altText || undefined,
          fromQuote,
        });
      } else if (rawType === 'gif' || rawType === 'animated_gif') {
        const variants = normalizeVariants(item.variants, item.url);
        media.push({
          id: `${id}_m${idx}`,
          index: idx,
          kind: 'gif',
          url: variants[0]?.url || item.url,
          previewUrl: item.thumbnail_url || '',
          width,
          height,
          durationSec: item.duration_millis ? item.duration_millis / 1000 : undefined,
          ext: 'mp4',
          variants:
            variants.length > 0
              ? variants
              : [
                  {
                    url: item.url,
                    contentType: 'video/mp4',
                    width,
                    height,
                    label: '原画质 MP4 (GIF 源视频)',
                  },
                ],
          fromQuote,
        });
      } else if (rawType === 'video') {
        const variants = normalizeVariants(item.variants, item.url);
        media.push({
          id: `${id}_m${idx}`,
          index: idx,
          kind: 'video',
          url: variants[0]?.url || item.url,
          previewUrl: item.thumbnail_url || '',
          width,
          height,
          durationSec: item.duration_millis ? item.duration_millis / 1000 : undefined,
          ext: 'mp4',
          variants:
            variants.length > 0
              ? variants
              : [
                  {
                    url: item.url,
                    contentType: 'video/mp4',
                    width,
                    height,
                    label: buildVariantLabel({ width, height }),
                  },
                ],
          fromQuote,
        });
      }
    }
  };

  collectVx(json.media_extended, false);
  const mainCount = media.length;
  if (mainCount === 0 && json.qrt?.media_extended) {
    collectVx(json.qrt.media_extended, true);
  }

  return {
    id,
    url: json.tweetURL || `https://x.com/${handle}/status/${id}`,
    source: 'vxtwitter',
    text: json.text || '',
    createdAt: json.date || undefined,
    author: {
      name: json.user_name || handle,
      handle,
      avatarUrl: json.user_profile_image_url || undefined,
    },
    stats: {
      likes: json.likes,
      retweets: json.retweets,
      replies: json.replies,
    },
    media,
    hasQuotedMedia: mainCount === 0 && media.length > 0,
    possiblySensitive: Boolean(json.possibly_sensitive),
  };
}

/**
 * Normalize X Syndication Embed API (`https://cdn.syndication.twimg.com/tweet-result`).
 */
export function normalizeSyndication(json, fallbackId) {
  if (!json || (!json.id_str && !json.text && !json.mediaDetails)) return null;

  const id = String(json.id_str || fallbackId || '');
  const handle = json.user?.screen_name || 'unknown';
  const media = [];

  const collectSynd = (list, fromQuote = false) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item) continue;
      const idx = media.length + 1;
      const rawType = String(item.type || '').toLowerCase();
      const width = item.original_info?.width || undefined;
      const height = item.original_info?.height || undefined;

      if (rawType === 'photo') {
        const rawUrl = item.media_url_https || item.media_url || '';
        if (!rawUrl) continue;
        const { origUrl, previewUrl, ext } = upgradePhotoUrl(rawUrl);
        media.push({
          id: `${id}_m${idx}`,
          index: idx,
          kind: 'photo',
          url: origUrl,
          previewUrl,
          width,
          height,
          ext,
          altText: item.ext_alt_text || undefined,
          fromQuote,
        });
      } else if (rawType === 'animated_gif' || rawType === 'video') {
        const variants = normalizeVariants(item.video_info?.variants || []);
        const best = variants[0];
        if (!best) continue;
        media.push({
          id: `${id}_m${idx}`,
          index: idx,
          kind: rawType === 'animated_gif' ? 'gif' : 'video',
          url: best.url,
          previewUrl: item.media_url_https || '',
          width: width || best.width,
          height: height || best.height,
          durationSec: item.video_info?.duration_millis
            ? item.video_info.duration_millis / 1000
            : undefined,
          ext: 'mp4',
          variants,
          fromQuote,
        });
      }
    }
  };

  collectSynd(json.mediaDetails, false);
  const mainCount = media.length;
  if (mainCount === 0 && json.quoted_tweet?.mediaDetails) {
    collectSynd(json.quoted_tweet.mediaDetails, true);
  }

  return {
    id,
    url: `https://x.com/${handle}/status/${id}`,
    source: 'syndication',
    text: json.text || '',
    createdAt: json.created_at || undefined,
    author: {
      name: json.user?.name || handle,
      handle,
      avatarUrl: json.user?.profile_image_url_https || undefined,
    },
    stats: {
      likes: json.favorite_count,
      replies: json.conversation_count,
    },
    media,
    hasQuotedMedia: mainCount === 0 && media.length > 0,
    possiblySensitive: Boolean(json.possibly_sensitive),
  };
}

/**
 * Normalize X GraphQL `TweetResultByRestId` response (used when user supplies X Cookies).
 */
export function normalizeGraphQL(json, fallbackId) {
  let result = json?.data?.tweetResult?.result;
  if (!result) return null;
  if (result.__typename === 'TweetWithVisibilityResults' && result.tweet) {
    result = result.tweet;
  }
  const legacy = result.legacy;
  if (!legacy) return null;

  const userLegacy = result.core?.user_results?.result?.legacy || {};
  const id = String(result.rest_id || legacy.id_str || fallbackId || '');
  const handle = userLegacy.screen_name || 'unknown';
  const media = [];

  const collectEntities = (extMedia, fromQuote = false) => {
    if (!Array.isArray(extMedia)) return;
    for (const item of extMedia) {
      const idx = media.length + 1;
      const rawType = String(item.type || '').toLowerCase();
      const width = item.original_info?.width || undefined;
      const height = item.original_info?.height || undefined;

      if (rawType === 'photo') {
        const rawUrl = item.media_url_https || '';
        if (!rawUrl) continue;
        const { origUrl, previewUrl, ext } = upgradePhotoUrl(rawUrl);
        media.push({
          id: `${id}_m${idx}`,
          index: idx,
          kind: 'photo',
          url: origUrl,
          previewUrl,
          width,
          height,
          ext,
          altText: item.ext_alt_text || undefined,
          fromQuote,
        });
      } else if (rawType === 'video' || rawType === 'animated_gif') {
        const variants = normalizeVariants(item.video_info?.variants || []);
        const best = variants[0];
        if (!best) continue;
        media.push({
          id: `${id}_m${idx}`,
          index: idx,
          kind: rawType === 'animated_gif' ? 'gif' : 'video',
          url: best.url,
          previewUrl: item.media_url_https || '',
          width: width || best.width,
          height: height || best.height,
          durationSec: item.video_info?.duration_millis
            ? item.video_info.duration_millis / 1000
            : undefined,
          ext: 'mp4',
          variants,
          fromQuote,
        });
      }
    }
  };

  const extMedia = legacy.extended_entities?.media || legacy.entities?.media;
  collectEntities(extMedia, false);
  const mainCount = media.length;
  if (mainCount === 0) {
    let quoted = result.quoted_status_result?.result;
    if (quoted?.__typename === 'TweetWithVisibilityResults') quoted = quoted.tweet;
    const qMedia =
      quoted?.legacy?.extended_entities?.media || quoted?.legacy?.entities?.media;
    collectEntities(qMedia, true);
  }

  return {
    id,
    url: `https://x.com/${handle}/status/${id}`,
    source: 'graphql',
    text: legacy.full_text || '',
    createdAt: legacy.created_at || undefined,
    author: {
      name: userLegacy.name || handle,
      handle,
      avatarUrl: userLegacy.profile_image_url_https || undefined,
    },
    stats: {
      likes: legacy.favorite_count,
      retweets: legacy.retweet_count,
      replies: legacy.reply_count,
      views: result.views?.count ? Number(result.views.count) : undefined,
    },
    media,
    hasQuotedMedia: mainCount === 0 && media.length > 0,
    possiblySensitive: Boolean(legacy.possibly_sensitive),
  };
}

const X_WEB_BEARER =
  'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

const GRAPHQL_FEATURES = {
  creator_subscriptions_tweet_preview_api_enabled: true,
  communities_web_enable_tweet_community_results_fetch: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  articles_preview_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  view_counts_everywhere_api_enabled: true,
  longform_notetweets_consumption_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  tweet_awards_web_tipping_enabled: false,
  creator_subscriptions_quote_tweet_preview_enabled: false,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  rweb_video_timestamps_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  longform_notetweets_inline_media_enabled: true,
  responsive_web_enhance_cards_enabled: false,
  responsive_web_graphql_exclude_directive_enabled: true,
  verified_phone_label_enabled: false,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  responsive_web_graphql_timeline_navigation_enabled: true,
};

/**
 * Build X GraphQL endpoint URL & authenticated headers using user's optional cookies.
 */
export function buildGraphQLRequest(tweetId, authToken, ct0) {
  const variables = {
    tweetId: String(tweetId),
    withCommunity: false,
    includePromotedContent: false,
    withVoice: false,
  };
  const params = new URLSearchParams({
    variables: JSON.stringify(variables),
    features: JSON.stringify(GRAPHQL_FEATURES),
  });
  return {
    url: `https://x.com/i/api/graphql/0hWvDhmW8YQ-S_ib3azIrw/TweetResultByRestId?${params.toString()}`,
    headers: {
      Authorization: `Bearer ${X_WEB_BEARER}`,
      'x-csrf-token': ct0,
      'x-twitter-auth-type': 'OAuth2Session',
      'x-twitter-active-user': 'yes',
      Cookie: `auth_token=${authToken}; ct0=${ct0}`,
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
  };
}

/**
 * Multi-tier tweet parser using an injected HTTP JSON fetcher.
 * @param {string} tweetId
 * @param {(url: string, headers?: Record<string, string>) => Promise<{ status: number, json: any }>} fetchJson
 * @param {{ authToken?: string, ct0?: string }} [options]
 */
export async function parseTweetWithFetcher(tweetId, fetchJson, options = {}) {
  const errors = [];
  let bestTextOnlyTweet = null;
  let sawPossibleLoginGate = false;

  const hasCookie = Boolean(options.authToken && options.ct0);

  const tryFxTwitter = async () => {
    try {
      const res = await fetchJson(`https://api.fxtwitter.com/status/${tweetId}`, {
        Accept: 'application/json',
        'User-Agent': 'XSave/1.0 (+https://github.com/xsave)',
      });
      if (res.status === 200 && res.json?.tweet) {
        const parsed = normalizeFxTwitter(res.json, tweetId);
        if (parsed) return parsed;
      }
      if (res.status === 401 || res.status === 403 || res.json?.code === 401) {
        sawPossibleLoginGate = true;
      }
      errors.push(`FxTwitter(${res.status || 'err'})`);
    } catch (err) {
      errors.push(`FxTwitter(${err?.message || 'network'})`);
    }
    return null;
  };

  const tryVxTwitter = async () => {
    try {
      const res = await fetchJson(
        `https://api.vxtwitter.com/Twitter/status/${tweetId}`,
        {
          Accept: 'application/json',
          'User-Agent': 'XSave/1.0',
        }
      );
      if (res.status === 200 && res.json && !res.json.error) {
        const parsed = normalizeVxTwitter(res.json, tweetId);
        if (parsed) return parsed;
      }
      if (res.json?.error && /nsfw|age|protected|login|suspend/i.test(String(res.json.error))) {
        sawPossibleLoginGate = true;
      }
      errors.push(`VxTwitter(${res.status || 'err'})`);
    } catch (err) {
      errors.push(`VxTwitter(${err?.message || 'network'})`);
    }
    return null;
  };

  const trySyndication = async () => {
    try {
      const token = computeSyndicationToken(tweetId);
      const url = `https://cdn.syndication.twimg.com/tweet-result?id=${tweetId}&lang=zh-cn&token=${token}`;
      const res = await fetchJson(url, {
        Accept: 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      });
      if (res.status === 200 && res.json && Object.keys(res.json).length > 0) {
        const parsed = normalizeSyndication(res.json, tweetId);
        if (parsed) return parsed;
      }
      if (res.json?.tombstone) {
        sawPossibleLoginGate = true;
      }
      errors.push(`Syndication(${res.status || 'err'})`);
    } catch (err) {
      errors.push(`Syndication(${err?.message || 'network'})`);
    }
    return null;
  };

  const tryGraphQL = async () => {
    if (!hasCookie) return null;
    try {
      const req = buildGraphQLRequest(tweetId, options.authToken, options.ct0);
      const res = await fetchJson(req.url, req.headers);
      if (res.status === 200 && res.json) {
        const parsed = normalizeGraphQL(res.json, tweetId);
        if (parsed) return parsed;
      }
      errors.push(`GraphQL(${res.status || 'err'})`);
    } catch (err) {
      errors.push(`GraphQL(${err?.message || 'network'})`);
    }
    return null;
  };

  // Run providers in priority order; stop as soon as we get a tweet with media
  const tiers = hasCookie
    ? [tryFxTwitter, tryGraphQL, tryVxTwitter, trySyndication]
    : [tryFxTwitter, tryVxTwitter, trySyndication];

  for (const fn of tiers) {
    const parsed = await fn();
    if (parsed) {
      if (parsed.media.length > 0) {
        return parsed;
      }
      if (!bestTextOnlyTweet) {
        bestTextOnlyTweet = parsed;
      }
    }
  }

  if (bestTextOnlyTweet) {
    return bestTextOnlyTweet;
  }

  if (sawPossibleLoginGate) {
    const err = new Error(
      '该推文受年龄限制、敏感内容保护或为锁推。请在「设置」中填写你的 X Cookie（auth_token 与 ct0）后重试。'
    );
    err.code = 'LOGIN_REQUIRED';
    err.details = errors;
    throw err;
  }

  const allNetwork = errors.length > 0 && errors.every((e) => /network|fetch|ECONN|ETIMEDOUT|ENOTFOUND|abort/i.test(e));
  const err = new Error(
    allNetwork
      ? '无法连接 X 解析接口，请检查网络连接或在「设置」中配置 HTTP/SOCKS5 代理（如 http://127.0.0.1:7890）。'
      : `未能解析推文 ${tweetId}（可能已删除、设私密或受地区/登录限制）。尝试源：${errors.join(', ')}`
  );
  err.code = allNetwork ? 'NETWORK_ERROR' : 'NOT_FOUND';
  err.details = errors;
  throw err;
}

/**
 * Generate a cross-platform safe filename for a downloaded X media item.
 */
export function buildMediaFilename(tweet, item, overrideExt) {
  const safeHandle = String(tweet?.author?.handle || 'x_user')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 32);
  const tweetId = String(tweet?.id || 'tweet').replace(/[^0-9]/g, '') || 'tweet';
  const index = String(item?.index || 1).padStart(2, '0');
  const dims =
    item?.width && item?.height ? `_${item.width}x${item.height}` : '';
  const ext = (overrideExt || item?.ext || 'bin').replace(/^\./, '').toLowerCase();
  return `${safeHandle}_${tweetId}_${index}${dims}.${ext}`;
}
