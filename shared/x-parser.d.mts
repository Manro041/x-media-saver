export interface TweetInputItem {
  type: 'tweet';
  id: string;
  rawUrl: string;
}

export interface ShortlinkInputItem {
  type: 'shortlink';
  url: string;
}

export type ExtractedInput = TweetInputItem | ShortlinkInputItem;

export interface MediaVariant {
  url: string;
  contentType: string;
  bitrate?: number;
  width?: number;
  height?: number;
  label: string;
}

export interface MediaItem {
  id: string;
  index: number;
  kind: 'photo' | 'video' | 'gif';
  url: string;
  previewUrl: string;
  width?: number;
  height?: number;
  durationSec?: number;
  ext: string;
  altText?: string;
  variants?: MediaVariant[];
  fromQuote?: boolean;
}

export interface ParsedTweet {
  id: string;
  url: string;
  source: 'fxtwitter' | 'vxtwitter' | 'syndication' | 'graphql';
  text: string;
  createdAt?: string;
  author: {
    name: string;
    handle: string;
    avatarUrl?: string;
  };
  stats?: {
    likes?: number;
    retweets?: number;
    replies?: number;
    views?: number;
  };
  media: MediaItem[];
  hasQuotedMedia?: boolean;
  possiblySensitive?: boolean;
}

export interface JsonFetchResult {
  status: number;
  json: unknown;
}

export type JsonFetcher = (
  url: string,
  headers?: Record<string, string>
) => Promise<JsonFetchResult>;

export function extractTweetInputs(rawText: string): ExtractedInput[];
export function extractTweetId(input: string): string | null;
export function computeSyndicationToken(tweetId: string): string;
export function upgradePhotoUrl(rawUrl: string): {
  origUrl: string;
  previewUrl: string;
  ext: string;
};
export function parseVideoDimensions(url: string): {
  width?: number;
  height?: number;
};
export function formatBitrate(bitrate?: number): string;
export function buildVariantLabel(v: {
  width?: number;
  height?: number;
  bitrate?: number;
}): string;
export function normalizeVariants(
  rawVariants: Array<{
    url?: string;
    content_type?: string;
    contentType?: string;
    bitrate?: number;
  }>,
  fallbackUrl?: string
): MediaVariant[];
export function normalizeFxTwitter(json: unknown, fallbackId?: string): ParsedTweet | null;
export function normalizeVxTwitter(json: unknown, fallbackId?: string): ParsedTweet | null;
export function normalizeSyndication(json: unknown, fallbackId?: string): ParsedTweet | null;
export function normalizeGraphQL(json: unknown, fallbackId?: string): ParsedTweet | null;
export function buildGraphQLRequest(
  tweetId: string,
  authToken: string,
  ct0: string
): { url: string; headers: Record<string, string> };
export function parseTweetWithFetcher(
  tweetId: string,
  fetchJson: JsonFetcher,
  options?: { authToken?: string; ct0?: string }
): Promise<ParsedTweet>;
export function buildMediaFilename(
  tweet: Pick<ParsedTweet, 'id' | 'author'>,
  item: Pick<MediaItem, 'index' | 'width' | 'height' | 'ext'>,
  overrideExt?: string
): string;
