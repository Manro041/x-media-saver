import React from 'react';
import { Clock, Film, Image as ImageIcon, Sparkles, Trash2 } from 'lucide-react';
import type { ParsedTweet } from '@shared/x-parser.mjs';
import { buildMediaProxyUrl } from '../services/platform';
import type { AppSettings, HistoryRecord } from '../services/storage';

interface HistoryViewProps {
  records: HistoryRecord[];
  settings: AppSettings;
  onSelectTweet: (tweet: ParsedTweet) => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  records,
  settings,
  onSelectTweet,
  onRemove,
  onClearAll,
}) => {
  if (records.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/10 p-12 text-center space-y-2">
        <Clock className="w-8 h-8 text-slate-400 mx-auto" />
        <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
          暂无解析历史
        </p>
        <p className="text-xs text-slate-400">
          你解析过的 X 推文媒体会自动保存在本地，方便随时重新下载。
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          共 {records.length} 条记录（仅存储于当前设备）
        </p>
        <button
          type="button"
          onClick={onClearAll}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs text-rose-500 hover:bg-rose-500/10 transition"
        >
          <Trash2 className="w-3.5 h-3.5" />
          清空历史
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {records.map(({ id, parsedAt, tweet }) => {
          const thumb = tweet.media[0]
            ? buildMediaProxyUrl(
                tweet.media[0].previewUrl || tweet.media[0].url,
                settings
              )
            : '';
          const firstKind = tweet.media[0]?.kind;

          return (
            <div
              key={id}
              onClick={() => onSelectTweet(tweet)}
              className="group flex gap-3 p-3 rounded-2xl bg-white dark:bg-surface-850 border border-slate-200/80 dark:border-white/10 hover:border-accent/50 cursor-pointer transition"
            >
              <div className="w-20 h-20 rounded-xl bg-slate-900 overflow-hidden shrink-0 relative flex items-center justify-center">
                {thumb ? (
                  <img
                    src={thumb}
                    alt=""
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ImageIcon className="w-6 h-6 text-slate-600" />
                )}
                {firstKind && (
                  <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/75 text-[10px] text-white font-medium flex items-center gap-0.5">
                    {firstKind === 'photo' && <ImageIcon className="w-2.5 h-2.5" />}
                    {firstKind === 'gif' && <Sparkles className="w-2.5 h-2.5" />}
                    {firstKind === 'video' && <Film className="w-2.5 h-2.5" />}
                    {tweet.media.length}
                  </span>
                )}
              </div>

              <div className="flex-1 min-w-0 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold truncate">
                      {tweet.author.name}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemove(id);
                      }}
                      className="p-1 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition"
                      title="删除记录"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 truncate">
                    @{tweet.author.handle}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 mt-1">
                    {tweet.text || '（无正文内容）'}
                  </p>
                </div>
                <p className="text-[10px] text-slate-400 mt-1">
                  {formatTime(parsedAt)}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
