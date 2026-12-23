import type { ParsedTweet } from '@shared/x-parser.mjs';
import type { GifPresetId } from './gifConverter';

export interface AppSettings {
  proxyUrl: string;
  useEnvProxy: boolean;
  authToken: string;
  ct0: string;
  defaultGifPreset: GifPresetId;
  saveDir: string;
  theme: 'dark' | 'light';
}

export interface HistoryRecord {
  id: string;
  parsedAt: number;
  tweet: ParsedTweet;
}

const SETTINGS_KEY = 'xsave_settings_v1';
const HISTORY_KEY = 'xsave_history_v1';
const MAX_HISTORY = 40;

export const DEFAULT_SETTINGS: AppSettings = {
  proxyUrl: '',
  useEnvProxy: true,
  authToken: '',
  ct0: '',
  defaultGifPreset: 'wechat',
  saveDir: '',
  theme: 'dark',
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadHistory(): HistoryRecord[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveHistory(records: HistoryRecord[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(records.slice(0, MAX_HISTORY)));
  } catch {
    // Ignore
  }
}

export function upsertHistoryTweets(
  current: HistoryRecord[],
  tweets: ParsedTweet[]
): HistoryRecord[] {
  const now = Date.now();
  const map = new Map<string, HistoryRecord>();
  for (const t of tweets) {
    map.set(t.id, { id: t.id, parsedAt: now, tweet: t });
  }
  for (const item of current) {
    if (!map.has(item.id)) {
      map.set(item.id, item);
    }
  }
  const next = Array.from(map.values())
    .sort((a, b) => b.parsedAt - a.parsedAt)
    .slice(0, MAX_HISTORY);
  saveHistory(next);
  return next;
}
