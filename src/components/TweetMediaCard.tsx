import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Share2,
  Sparkles,
  Square,
} from 'lucide-react';
import {
  buildMediaFilename,
  type MediaItem,
  type ParsedTweet,
} from '@shared/x-parser.mjs';
import {
  convertMp4BlobToGif,
  GIF_PRESETS,
  type GifPresetId,
} from '../services/gifConverter';
import {
  buildMediaProxyUrl,
  downloadRemoteMedia,
  fetchMediaBlob,
  getRuntimeMode,
  saveBlobToDevice,
  shareAndroidFile,
} from '../services/platform';
import { buildZipBlob, type ZipEntryInput } from '../services/zipBuilder';
import type { AppSettings } from '../services/storage';
import { LightboxModal } from './LightboxModal';

interface TweetMediaCardProps {
  tweet: ParsedTweet;
  settings: AppSettings;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface ItemTaskState {
  status: 'idle' | 'working' | 'done' | 'error';
  progress: number;
  label?: string;
  savedPath?: string;
  savedUri?: string;
  gifSizeBytes?: number;
}

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '';
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatCount(n?: number): string {
  if (n === undefined || n === null) return '';
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  return String(n);
}

const SOURCE_LABELS: Record<ParsedTweet['source'], string> = {
  fxtwitter: 'FxTwitter',
  vxtwitter: 'VxTwitter',
  syndication: 'X Embed',
  graphql: 'X Auth',
};

export const TweetMediaCard: React.FC<TweetMediaCardProps> = ({
  tweet,
  settings,
  onNotify,
}) => {
  const mode = getRuntimeMode();
  const [expandedText, setExpandedText] = useState(false);
  const [selectedVariants, setSelectedVariants] = useState<Record<string, string>>({});
  const [gifPresets, setGifPresets] = useState<Record<string, GifPresetId>>({});
  const [itemStates, setItemStates] = useState<Record<string, ItemTaskState>>({});
  const [batchState, setBatchState] = useState<{
    kind: 'none' | 'all' | 'zip';
    label: string;
  }>({ kind: 'none', label: '' });
  const [lightboxItem, setLightboxItem] = useState<MediaItem | null>(null);
  const abortControllersRef = useRef<Record<string, AbortController>>({});

  const counts = useMemo(() => {
    let photos = 0;
    let videos = 0;
    let gifs = 0;
    for (const m of tweet.media) {
      if (m.kind === 'photo') photos++;
      else if (m.kind === 'video') videos++;
      else if (m.kind === 'gif') gifs++;
    }
    return { photos, videos, gifs };
  }, [tweet.media]);

  const setItemState = (id: string, patch: Partial<ItemTaskState>) => {
    setItemStates((prev) => {
      const current: ItemTaskState = prev[id] ?? { status: 'idle', progress: 0 };
      return {
        ...prev,
        [id]: {
          ...current,
          ...patch,
        },
      };
    });
  };

  const getActiveVariantUrl = (item: MediaItem) => {
    return selectedVariants[item.id] || item.variants?.[0]?.url || item.url;
  };

  const getActiveGifPreset = (item: MediaItem): GifPresetId => {
    return gifPresets[item.id] || settings.defaultGifPreset || 'wechat';
  };

  const handleDownloadOriginal = async (item: MediaItem) => {
    const targetUrl = getActiveVariantUrl(item);
    const filename = buildMediaFilename(tweet, item);
    setItemState(item.id, { status: 'working', progress: 10, label: '正在下载...' });
    try {
      const res = await downloadRemoteMedia(targetUrl, filename, settings, (pct) => {
        setItemState(item.id, {
          status: 'working',
          progress: pct,
          label: `下载中 ${pct}%`,
        });
      });
      setItemState(item.id, {
        status: 'done',
        progress: 100,
        label: '已保存',
        savedPath: res.location,
        savedUri: res.uri,
      });
      onNotify(res.message, 'success');
    } catch (err: unknown) {
      const msg = (err as Error)?.message || '下载失败';
      setItemState(item.id, { status: 'error', progress: 0, label: msg });
      onNotify(msg, 'error');
    }
  };

  const handleConvertAndDownloadGif = async (item: MediaItem) => {
    const presetId = getActiveGifPreset(item);
    const controller = new AbortController();
    abortControllersRef.current[item.id] = controller;

    setItemState(item.id, {
      status: 'working',
      progress: 5,
      label: '正在拉取动图源视频...',
    });

    try {
      const mp4Blob = await fetchMediaBlob(item.url, settings, (pct) => {
        setItemState(item.id, {
          status: 'working',
          progress: Math.round(pct * 0.25),
          label: `拉取源视频 ${pct}%`,
        });
      });

      if (controller.signal.aborted) {
        throw new Error('已取消转换');
      }

      const converted = await convertMp4BlobToGif(
        mp4Blob,
        presetId,
        (pct, stage) => {
          setItemState(item.id, {
            status: 'working',
            progress: Math.min(99, 25 + Math.round(pct * 0.74)),
            label: stage,
          });
        },
        controller.signal
      );

      const gifFilename = buildMediaFilename(tweet, item, 'gif');
      const saved = await saveBlobToDevice(converted.blob, gifFilename, settings);

      setItemState(item.id, {
        status: 'done',
        progress: 100,
        label: `真 GIF 已保存 (${formatBytes(converted.sizeBytes)})`,
        savedPath: saved.location,
        savedUri: saved.uri,
        gifSizeBytes: converted.sizeBytes,
      });
      onNotify(
        `真 GIF 转换完成（${converted.width}×${converted.height} · ${formatBytes(converted.sizeBytes)}）`,
        'success'
      );
    } catch (err: unknown) {
      const msg = (err as Error)?.message || 'GIF 转换失败';
      setItemState(item.id, {
        status: msg === '已取消转换' ? 'idle' : 'error',
        progress: 0,
        label: msg === '已取消转换' ? undefined : msg,
      });
      if (msg !== '已取消转换') {
        onNotify(msg, 'error');
      }
    } finally {
      delete abortControllersRef.current[item.id];
    }
  };

  const handleCancelGif = (itemId: string) => {
    abortControllersRef.current[itemId]?.abort();
  };

  const handleDownloadAll = async () => {
    if (tweet.media.length === 0 || batchState.kind !== 'none') return;
    setBatchState({ kind: 'all', label: `准备下载 ${tweet.media.length} 个文件...` });
    let okCount = 0;
    for (let i = 0; i < tweet.media.length; i++) {
      const m = tweet.media[i];
      setBatchState({
        kind: 'all',
        label: `正在下载 ${i + 1}/${tweet.media.length}...`,
      });
      try {
        await handleDownloadOriginal(m);
        okCount++;
        // Small gap prevents browser blocking simultaneous download triggers
        if (mode === 'web' && i < tweet.media.length - 1) {
          await new Promise((r) => setTimeout(r, 380));
        }
      } catch {
        // Individual error already surfaced
      }
    }
    setBatchState({ kind: 'none', label: '' });
    if (okCount > 0) {
      onNotify(`批量下载完成（${okCount}/${tweet.media.length}）`, 'success');
    }
  };

  const handleDownloadZip = async () => {
    if (tweet.media.length === 0 || batchState.kind !== 'none') return;
    setBatchState({ kind: 'zip', label: '正在拉取媒体打包 ZIP...' });
    try {
      const entries: ZipEntryInput[] = [];
      for (let i = 0; i < tweet.media.length; i++) {
        const m = tweet.media[i];
        setBatchState({
          kind: 'zip',
          label: `拉取中 (${i + 1}/${tweet.media.length})...`,
        });
        const targetUrl = getActiveVariantUrl(m);
        const blob = await fetchMediaBlob(targetUrl, settings);
        const buf = new Uint8Array(await blob.arrayBuffer());
        entries.push({
          name: buildMediaFilename(tweet, m),
          data: buf,
        });
      }
      setBatchState({ kind: 'zip', label: '正在生成 ZIP 压缩包...' });
      const zipBlob = buildZipBlob(entries);
      const safeHandle = (tweet.author.handle || 'x_user').replace(/[^a-zA-Z0-9_-]/g, '_');
      const zipName = `${safeHandle}_${tweet.id}_media.zip`;
      const saved = await saveBlobToDevice(zipBlob, zipName, settings);
      onNotify(`${saved.message}（共 ${entries.length} 个文件）`, 'success');
    } catch (err: unknown) {
      onNotify(`打包 ZIP 失败：${(err as Error)?.message || '网络错误'}`, 'error');
    } finally {
      setBatchState({ kind: 'none', label: '' });
    }
  };

  const summaryParts = [
    counts.photos > 0 ? `${counts.photos} 张原图` : '',
    counts.gifs > 0 ? `${counts.gifs} 个动图 GIF` : '',
    counts.videos > 0 ? `${counts.videos} 个视频` : '',
  ].filter(Boolean);

  const avatarSrc = tweet.author.avatarUrl
    ? buildMediaProxyUrl(tweet.author.avatarUrl, settings)
    : '';

  return (
    <article className="rounded-2xl bg-white dark:bg-surface-850 border border-slate-200/90 dark:border-white/10 shadow-sm overflow-hidden">
      {/* Tweet Header */}
      <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-white/5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {avatarSrc ? (
              <img
                src={avatarSrc}
                alt={tweet.author.name}
                className="w-10 h-10 rounded-full object-cover bg-slate-200 dark:bg-surface-800 shrink-0 ring-1 ring-black/5 dark:ring-white/10"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-accent/15 text-accent font-bold flex items-center justify-center shrink-0">
                {(tweet.author.name || 'X').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-sm sm:text-base truncate max-w-[200px] sm:max-w-xs">
                  {tweet.author.name}
                </span>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/5 text-slate-500 dark:text-slate-400 font-medium">
                  {SOURCE_LABELS[tweet.source]}
                </span>
                {tweet.hasQuotedMedia && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 font-medium">
                    含引用推文媒体
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 flex-wrap">
                <span>@{tweet.author.handle}</span>
                {tweet.stats?.likes !== undefined && (
                  <span>· ♥ {formatCount(tweet.stats.likes)}</span>
                )}
              </div>
            </div>
          </div>

          <a
            href={tweet.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-slate-500 dark:text-slate-400 hover:text-accent hover:bg-slate-100 dark:hover:bg-white/5 transition shrink-0"
          >
            原推文
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        {tweet.text && (
          <div>
            <p
              className={`text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed ${
                !expandedText && tweet.text.length > 180 ? 'line-clamp-3' : ''
              }`}
            >
              {tweet.text}
            </p>
            {tweet.text.length > 180 && (
              <button
                type="button"
                onClick={() => setExpandedText((v) => !v)}
                className="mt-1 text-xs text-accent hover:underline"
              >
                {expandedText ? '收起文本' : '展开全文'}
              </button>
            )}
          </div>
        )}

        {/* Batch Action Bar */}
        {tweet.media.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              共提取 <span className="text-slate-900 dark:text-white font-semibold">{tweet.media.length}</span> 项媒体
              {summaryParts.length > 0 && ` · ${summaryParts.join(' · ')}`}
            </div>

            {tweet.media.length > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={batchState.kind !== 'none'}
                  onClick={handleDownloadAll}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-60 transition"
                >
                  {batchState.kind === 'all' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {batchState.kind === 'all' ? batchState.label : '一键全部下载'}
                </button>
                <button
                  type="button"
                  disabled={batchState.kind !== 'none'}
                  onClick={handleDownloadZip}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 text-slate-700 dark:text-slate-100 disabled:opacity-60 transition"
                >
                  {batchState.kind === 'zip' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Archive className="w-3.5 h-3.5" />
                  )}
                  {batchState.kind === 'zip' ? batchState.label : '打包 ZIP'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Media Content Grid */}
      {tweet.media.length === 0 ? (
        <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          该推文仅包含文字内容，未检测到可下载的图片、GIF 动图或视频。
        </div>
      ) : (
        <div
          className={`p-4 sm:p-5 grid gap-4 ${
            tweet.media.length === 1
              ? 'grid-cols-1'
              : 'grid-cols-1 md:grid-cols-2'
          }`}
        >
          {tweet.media.map((item) => {
            const state = itemStates[item.id] || { status: 'idle', progress: 0 };
            const previewSrc = buildMediaProxyUrl(
              item.previewUrl || item.url,
              settings
            );
            const activeMediaUrl = buildMediaProxyUrl(
              getActiveVariantUrl(item),
              settings
            );
            const currentPreset = getActiveGifPreset(item);

            return (
              <div
                key={item.id}
                className="flex flex-col rounded-xl bg-slate-50 dark:bg-surface-900/90 border border-slate-200/80 dark:border-white/10 overflow-hidden"
              >
                {/* Media Preview Stage */}
                <div className="relative bg-slate-950/90 flex items-center justify-center min-h-[220px] max-h-[420px] overflow-hidden group">
                  {item.kind === 'photo' && (
                    <>
                      <img
                        src={previewSrc}
                        alt={item.altText || `图片 ${item.index}`}
                        loading="lazy"
                        onClick={() => setLightboxItem(item)}
                        className="w-full max-h-[400px] object-contain cursor-zoom-in transition duration-200 group-hover:scale-[1.01]"
                      />
                      <button
                        type="button"
                        onClick={() => setLightboxItem(item)}
                        title="查看大图"
                        className="absolute bottom-2.5 right-2.5 p-2 rounded-lg bg-black/60 hover:bg-black/80 text-white opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition"
                      >
                        <Maximize2 className="w-4 h-4" />
                      </button>
                    </>
                  )}

                  {item.kind === 'video' && (
                    <video
                      src={activeMediaUrl}
                      poster={previewSrc || undefined}
                      controls
                      playsInline
                      preload="metadata"
                      className="w-full max-h-[400px] object-contain bg-black"
                    />
                  )}

                  {item.kind === 'gif' && (
                    <video
                      src={activeMediaUrl}
                      poster={previewSrc || undefined}
                      autoPlay
                      loop
                      muted
                      playsInline
                      className="w-full max-h-[380px] object-contain bg-black"
                    />
                  )}

                  {/* Top-left Media Kind & Meta Badge */}
                  <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 pointer-events-none">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold backdrop-blur-md ${
                        item.kind === 'photo'
                          ? 'bg-sky-500/85 text-white'
                          : item.kind === 'gif'
                          ? 'bg-fuchsia-500/85 text-white'
                          : 'bg-emerald-500/85 text-white'
                      }`}
                    >
                      {item.kind === 'photo' && <ImageIcon className="w-3 h-3" />}
                      {item.kind === 'gif' && <Sparkles className="w-3 h-3" />}
                      {item.kind === 'video' && <Film className="w-3 h-3" />}
                      {item.kind === 'photo'
                        ? `原图 ${item.ext.toUpperCase()}`
                        : item.kind === 'gif'
                        ? 'GIF 动图'
                        : '视频 MP4'}
                    </span>

                    {item.width && item.height && (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-black/65 text-slate-200 backdrop-blur-md">
                        {item.width}×{item.height}
                      </span>
                    )}

                    {item.durationSec ? (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-black/65 text-slate-200 backdrop-blur-md">
                        {formatDuration(item.durationSec)}
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Controls Footer */}
                <div className="p-3.5 space-y-2.5 flex-1 flex flex-col justify-between">
                  {/* Video Quality Picker */}
                  {item.kind === 'video' &&
                    item.variants &&
                    item.variants.length > 1 && (
                      <div>
                        <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                          选择视频清晰度：
                        </label>
                        <select
                          value={getActiveVariantUrl(item)}
                          onChange={(e) =>
                            setSelectedVariants((prev) => ({
                              ...prev,
                              [item.id]: e.target.value,
                            }))
                          }
                          className="w-full rounded-xl bg-white dark:bg-surface-850 border border-slate-200 dark:border-white/10 px-2.5 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-accent/40"
                        >
                          {item.variants.map((v) => (
                            <option key={v.url} value={v.url}>
                              {v.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                  {/* GIF Preset Picker */}
                  {item.kind === 'gif' && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>转真 GIF 画质预设（兼容微信/QQ表情）：</span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(Object.keys(GIF_PRESETS) as GifPresetId[]).map((pid) => {
                          const active = currentPreset === pid;
                          return (
                            <button
                              key={pid}
                              type="button"
                              disabled={state.status === 'working'}
                              onClick={() =>
                                setGifPresets((prev) => ({ ...prev, [item.id]: pid }))
                              }
                              className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border transition ${
                                active
                                  ? 'border-fuchsia-500/70 bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300'
                                  : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5'
                              }`}
                            >
                              {GIF_PRESETS[pid].label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Progress / Status Bar */}
                  {state.status !== 'idle' && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span
                          className={
                            state.status === 'error'
                              ? 'text-rose-500'
                              : state.status === 'done'
                              ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                              : 'text-slate-600 dark:text-slate-300'
                          }
                        >
                          {state.label}
                        </span>
                        {state.status === 'working' && (
                          <span className="font-mono text-slate-400">
                            {state.progress}%
                          </span>
                        )}
                      </div>
                      {state.status === 'working' && (
                        <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-accent transition-all duration-150 rounded-full"
                            style={{ width: `${Math.max(5, state.progress)}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {item.kind === 'gif' ? (
                      <>
                        {state.status === 'working' &&
                        abortControllersRef.current[item.id] ? (
                          <button
                            type="button"
                            onClick={() => handleCancelGif(item.id)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 transition"
                          >
                            <Square className="w-3.5 h-3.5 fill-current" />
                            取消转换
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={state.status === 'working'}
                            onClick={() => handleConvertAndDownloadGif(item)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-semibold bg-gradient-to-r from-fuchsia-500 to-accent hover:opacity-95 text-white shadow-sm disabled:opacity-60 transition"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            转真 GIF 下载
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={state.status === 'working'}
                          onClick={() => handleDownloadOriginal(item)}
                          className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-medium bg-slate-200/80 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 text-slate-700 dark:text-slate-100 disabled:opacity-60 transition"
                        >
                          <Download className="w-3.5 h-3.5" />
                          原 MP4
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={state.status === 'working'}
                        onClick={() => handleDownloadOriginal(item)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3.5 rounded-xl text-xs font-semibold bg-accent hover:bg-accent-hover text-white shadow-sm disabled:opacity-60 transition"
                      >
                        {state.status === 'working' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : state.status === 'done' ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        {item.kind === 'photo'
                          ? `下载原画质 ${item.ext.toUpperCase()}`
                          : '下载所选清晰度 MP4'}
                      </button>
                    )}

                    {/* Post-save helper: Open folder on Electron OR Share on Android */}
                    {mode === 'electron' && state.savedPath && (
                      <button
                        type="button"
                        onClick={() =>
                          window.xsaveDesktop?.showItemInFolder(state.savedPath!)
                        }
                        title="在文件夹中显示"
                        className="p-2.5 rounded-xl bg-slate-200/80 dark:bg-white/10 hover:bg-slate-300/70 dark:hover:bg-white/15 text-slate-700 dark:text-slate-200 transition"
                      >
                        <FolderOpen className="w-4 h-4" />
                      </button>
                    )}

                    {mode === 'android' && state.savedUri && (
                      <button
                        type="button"
                        onClick={() =>
                          shareAndroidFile(
                            state.savedUri!,
                            buildMediaFilename(tweet, item)
                          )
                        }
                        title="分享到微信/QQ/相册"
                        className="inline-flex items-center gap-1 py-2.5 px-3 rounded-xl bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25 text-xs font-medium transition"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        分享
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Lightbox Fullscreen Image Viewer */}
      {lightboxItem && (
        <LightboxModal
          src={buildMediaProxyUrl(lightboxItem.url, settings)}
          alt={`@${tweet.author.handle} · 图片 ${lightboxItem.index}`}
          meta={
            lightboxItem.width && lightboxItem.height
              ? `原始分辨率 ${lightboxItem.width}×${lightboxItem.height} · ${lightboxItem.ext.toUpperCase()}`
              : undefined
          }
          onClose={() => setLightboxItem(null)}
          onDownload={() => handleDownloadOriginal(lightboxItem)}
        />
      )}
    </article>
  );
};
