import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  Search,
  Settings,
  Smartphone,
  Sparkles,
  Trash2,
  Wifi,
} from 'lucide-react';
import type { ParsedTweet } from '@shared/x-parser.mjs';
import { HistoryView } from './components/HistoryView';
import { MobileConnectModal } from './components/MobileConnectModal';
import { SettingsModal } from './components/SettingsModal';
import { TweetMediaCard } from './components/TweetMediaCard';
import {
  consumeAndroidSharedText,
  fetchServerInfo,
  getRuntimeMode,
  parseTweetLinks,
  readClipboardText,
  syncAndroidHttpProxy,
  type ServerInfo,
} from './services/platform';
import {
  loadHistory,
  loadSettings,
  saveHistory,
  saveSettings,
  upsertHistoryTweets,
  type AppSettings,
  type HistoryRecord,
} from './services/storage';

interface ToastState {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

const RUNTIME_BADGES = {
  electron: 'PC 桌面端',
  android: 'Android 独立版',
  web: 'Web / PWA',
} as const;

export default function App() {
  const mode = getRuntimeMode();
  const [activeTab, setActiveTab] = useState<'home' | 'history'>('home');
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [history, setHistory] = useState<HistoryRecord[]>(() => loadHistory());
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);

  const [input, setInput] = useState('');
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [loading, setLoading] = useState(false);
  const [tweets, setTweets] = useState<ParsedTweet[]>([]);
  const [parseErrors, setParseErrors] = useState<
    Array<{ input: string; message: string; code?: string }>
  >([]);

  const [showSettings, setShowSettings] = useState(false);
  const [showMobileConnect, setShowMobileConnect] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const notify = useCallback(
    (message: string, tone: 'info' | 'success' | 'error' = 'info') => {
      const id = Date.now();
      setToast({ id, message, tone });
      setTimeout(() => {
        setToast((cur) => (cur?.id === id ? null : cur));
      }, 3600);
    },
    []
  );

  // Sync light/dark theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  // Fetch PC server LAN info & Electron default download dir
  useEffect(() => {
    fetchServerInfo().then((info) => {
      if (info) setServerInfo(info);
    });
    if (mode === 'electron' && window.xsaveDesktop && !settings.saveDir) {
      window.xsaveDesktop.getDefaultDownloadDir().then((dir) => {
        if (dir) {
          setSettings((prev) => {
            const next = { ...prev, saveDir: dir };
            saveSettings(next);
            return next;
          });
        }
      });
    }
  }, [mode]);

  const executeParse = useCallback(
    async (rawText: string, activeSettings: AppSettings) => {
      const cleaned = rawText.trim();
      if (!cleaned) {
        notify('请先粘贴或输入 X (Twitter) 推文链接', 'error');
        return;
      }

      setLoading(true);
      setParseErrors([]);
      setActiveTab('home');

      try {
        const res = await parseTweetLinks(cleaned, activeSettings);
        if (res.tweets.length > 0) {
          setTweets(res.tweets);
          setHistory((prev) => upsertHistoryTweets(prev, res.tweets));
          const mediaCount = res.tweets.reduce((acc, t) => acc + t.media.length, 0);
          notify(
            `解析成功！提取到 ${res.tweets.length} 条推文，共 ${mediaCount} 项媒体`,
            'success'
          );
        }
        if (res.errors.length > 0) {
          setParseErrors(res.errors);
          if (res.tweets.length === 0) {
            notify(res.errors[0].message, 'error');
          }
        }
      } catch (err: unknown) {
        const message = (err as Error)?.message || '解析请求失败，请检查网络连接';
        setParseErrors([{ input: cleaned, message }]);
        notify(message, 'error');
      } finally {
        setLoading(false);
      }
    },
    [notify]
  );

  // Handle PWA Web Share Target (?text=...&url=...) and Android Intent deep links
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shared = [
      params.get('url'),
      params.get('text'),
      params.get('title'),
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    if (shared && /x\.com|twitter\.com|t\.co/i.test(shared)) {
      setInput(shared);
      executeParse(shared, loadSettings());
      window.history.replaceState({}, '', window.location.pathname);
    }

    if (mode !== 'android') return;

    void syncAndroidHttpProxy(loadSettings().proxyUrl);

    const pullNativeSharedText = async () => {
      const pending = await consumeAndroidSharedText();
      if (pending) {
        setInput(pending);
        void executeParse(pending, loadSettings());
      }
    };

    // Cold-start consumption: pull any pending share text saved by MainActivity immediately on mount
    void pullNativeSharedText();

    // Warm-resume notifications from MainActivity.onNewIntent
    const onNativeShareSignal = () => {
      void pullNativeSharedText();
    };
    const onSharedText = (event: Event) => {
      const custom = event as CustomEvent<string>;
      if (custom.detail) {
        setInput(custom.detail);
        void executeParse(custom.detail, loadSettings());
      } else {
        void pullNativeSharedText();
      }
    };
    window.addEventListener('xsave-native-share', onNativeShareSignal);
    window.addEventListener('xsave-shared-text', onSharedText);

    const listenerPromise = CapacitorApp.addListener('appUrlOpen', ({ url }) => {
      if (url && /x\.com|twitter\.com|t\.co/i.test(url)) {
        setInput(url);
        executeParse(url, loadSettings());
      }
    });

    return () => {
      window.removeEventListener('xsave-native-share', onNativeShareSignal);
      window.removeEventListener('xsave-shared-text', onSharedText);
      listenerPromise.then((h) => h.remove()).catch(() => {});
    };
  }, [mode, executeParse]);

  const handleUpdateSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
    void syncAndroidHttpProxy(next.proxyUrl);
    notify('设置已保存', 'success');
  };

  const handlePasteClipboard = async () => {
    const res = await readClipboardText();
    if (!res.ok) {
      inputRef.current?.focus();
      notify(
        mode === 'web' && window.location.protocol === 'http:' && window.location.hostname !== '127.0.0.1' && window.location.hostname !== 'localhost'
          ? '局域网 HTTP 网页受浏览器安全限制，请长按输入框粘贴'
          : '请手动长按或按 Ctrl+V 粘贴链接',
        'info'
      );
      return;
    }

    const text = res.text.trim();
    if (!text) {
      notify('剪贴板为空，请先复制推文链接', 'info');
      return;
    }
    setInput(text);
    if (/x\.com|twitter\.com|t\.co|fxtwitter|vxtwitter/i.test(text)) {
      executeParse(text, settings);
    } else {
      notify('已粘贴剪贴板内容', 'info');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    executeParse(input, settings);
  };

  const handleRemoveHistory = (id: string) => {
    setHistory((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveHistory(next);
      return next;
    });
  };

  const handleClearHistory = () => {
    setHistory([]);
    saveHistory([]);
    notify('历史记录已清空', 'info');
  };

  const effectiveProxyActive = Boolean(
    settings.proxyUrl.trim() || (settings.useEnvProxy && serverInfo?.envProxy)
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-surface-950 text-slate-900 dark:text-slate-100">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 safe-top bg-white/85 dark:bg-surface-900/85 backdrop-blur-xl border-b border-slate-200/80 dark:border-white/10">
        <div className="max-w-5xl mx-auto px-4 h-14 sm:h-16 flex items-center justify-between gap-3">
          {/* Brand */}
          <div className="flex items-center gap-2.5">
            <img
              src="./icon.svg"
              alt="XSave"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl shadow-sm"
            />
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-base tracking-tight">XSave</span>
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-accent/15 text-accent">
                  {RUNTIME_BADGES[mode]}
                </span>
              </div>
              <p className="hidden sm:block text-[11px] text-slate-500 dark:text-slate-400 leading-none mt-0.5">
                X / Twitter 原图 · 真 GIF 转换 · 高清视频下载器
              </p>
            </div>
          </div>

          {/* Desktop Nav + Actions */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Desktop Tab Switch */}
            <nav className="hidden sm:flex items-center bg-slate-100 dark:bg-surface-850 p-1 rounded-xl mr-1">
              <button
                type="button"
                onClick={() => setActiveTab('home')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  activeTab === 'home'
                    ? 'bg-white dark:bg-surface-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                解析下载
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('history')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  activeTab === 'history'
                    ? 'bg-white dark:bg-surface-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                历史记录
                {history.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-accent/15 text-accent">
                    {history.length}
                  </span>
                )}
              </button>
            </nav>

            {/* Mobile QR / Android button (shown on PC/Web) */}
            {mode !== 'android' && (
              <button
                type="button"
                onClick={() => setShowMobileConnect(true)}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 transition"
                title="手机扫码连接或获取安卓版"
              >
                <Smartphone className="w-4 h-4 text-accent" />
                <span className="hidden sm:inline">手机连接 / APK</span>
              </button>
            )}

            {/* Settings / Proxy button */}
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 transition"
              title="代理、Cookie 与 GIF 预设设置"
            >
              {mode !== 'android' && (
                <span
                  className={`w-2 h-2 rounded-full ${
                    effectiveProxyActive ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                />
              )}
              <Settings className="w-4 h-4" />
              <span className="hidden sm:inline">设置</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 pt-5 pb-24 sm:pb-12 space-y-6">
        {activeTab === 'home' ? (
          <>
            {/* URL Input Hero Card */}
            <section className="rounded-2xl bg-white dark:bg-surface-850 border border-slate-200/90 dark:border-white/10 shadow-sm p-4 sm:p-6 space-y-4">
              <form onSubmit={handleSubmit} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="tweet-input"
                    className="text-sm font-semibold text-slate-800 dark:text-slate-100"
                  >
                    粘贴 X (Twitter) 推文链接
                  </label>
                  <div className="flex items-center gap-2">
                    {input && (
                      <button
                        type="button"
                        onClick={() => setInput('')}
                        className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        清空
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handlePasteClipboard}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-accent/10 text-accent hover:bg-accent/20 transition"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5" />
                      粘贴并解析
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <textarea
                    ref={inputRef}
                    id="tweet-input"
                    rows={2}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        executeParse(input, settings);
                      }
                    }}
                    placeholder="支持粘贴一条或多条链接（含 X App 直接复制的分享文案、x.com / twitter.com / t.co 短链）&#10;例如：https://x.com/username/status/1234567890123456789"
                    className="w-full rounded-xl bg-slate-50 dark:bg-surface-900 border border-slate-200 dark:border-white/10 px-3.5 py-3 text-sm leading-relaxed placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-accent/50 resize-y"
                  />
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/5">
                      <ImageIcon className="w-3 h-3 text-sky-500" />
                      原画质 PNG/JPG
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/5">
                      <Sparkles className="w-3 h-3 text-fuchsia-500" />
                      动图一键转真 GIF
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/5">
                      <Film className="w-3 h-3 text-emerald-500" />
                      视频多清晰度 MP4
                    </span>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold bg-accent hover:bg-accent-hover text-white shadow-glow disabled:opacity-60 transition shrink-0"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        正在解析...
                      </>
                    ) : (
                      <>
                        <Search className="w-4 h-4" />
                        立即解析媒体
                      </>
                    )}
                  </button>
                </div>
              </form>
            </section>

            {/* Parse Error Alerts */}
            {parseErrors.length > 0 && (
              <section className="space-y-2">
                {parseErrors.map((err, idx) => (
                  <div
                    key={`${err.input}-${idx}`}
                    className="flex items-start justify-between gap-3 rounded-2xl bg-rose-500/10 border border-rose-500/25 p-4 text-sm text-rose-700 dark:text-rose-200"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                      <div className="space-y-1 min-w-0">
                        <p className="font-medium break-words">{err.message}</p>
                        {err.input && err.input.length < 160 && (
                          <p className="text-xs font-mono opacity-75 truncate">
                            {err.input}
                          </p>
                        )}
                      </div>
                    </div>
                    {(err.code === 'NETWORK_ERROR' ||
                      err.code === 'LOGIN_REQUIRED') && (
                      <button
                        type="button"
                        onClick={() => setShowSettings(true)}
                        className="px-3 py-1.5 rounded-xl bg-rose-500 text-white text-xs font-medium hover:bg-rose-600 transition shrink-0"
                      >
                        去配置
                      </button>
                    )}
                  </div>
                ))}
              </section>
            )}

            {/* Parsed Tweet Media Cards */}
            {tweets.length > 0 ? (
              <section className="space-y-5">
                {tweets.map((tweet) => (
                  <TweetMediaCard
                    key={tweet.id}
                    tweet={tweet}
                    settings={settings}
                    onNotify={notify}
                  />
                ))}
              </section>
            ) : (
              /* Clean Feature Overview Empty State */
              <section className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-1">
                <div className="rounded-2xl bg-white/80 dark:bg-surface-850/70 border border-slate-200/80 dark:border-white/5 p-4 space-y-2">
                  <div className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center">
                    <ImageIcon className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-semibold">无损原画质图片 & 批量 ZIP</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    自动升级至 X 原图地址（<code className="font-mono">name=orig</code>），支持多图推文一键全部保存或打包成单个 ZIP 导出。
                  </p>
                </div>

                <div className="rounded-2xl bg-white/80 dark:bg-surface-850/70 border border-slate-200/80 dark:border-white/5 p-4 space-y-2">
                  <div className="w-9 h-9 rounded-xl bg-fuchsia-500/15 text-fuchsia-500 flex items-center justify-center">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-semibold">X 动图本地一键转真 GIF</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    X 平台动图实质为无声 MP4。XSave 内置纯端侧 GIF89a 编码器，免装 FFmpeg 即可直接导出真 <code className="font-mono">.gif</code> 发微信/QQ。
                  </p>
                </div>

                <div className="rounded-2xl bg-white/80 dark:bg-surface-850/70 border border-slate-200/80 dark:border-white/5 p-4 space-y-2">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                    <Wifi className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-semibold">PC 与安卓手机双端协同</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    支持 Windows/macOS 桌面程序、Android 独立 APK（含分享菜单拉起），也可直接电脑开服、手机扫码即用并共享电脑代理。
                  </p>
                </div>
              </section>
            )}
          </>
        ) : (
          <HistoryView
            records={history}
            settings={settings}
            onSelectTweet={(t) => {
              setTweets([t]);
              setActiveTab('home');
            }}
            onRemove={handleRemoveHistory}
            onClearAll={handleClearHistory}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-30 safe-bottom bg-white/95 dark:bg-surface-900/95 backdrop-blur-xl border-t border-slate-200 dark:border-white/10">
        <div className="grid grid-cols-3 h-14">
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
              activeTab === 'home'
                ? 'text-accent'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Download className="w-5 h-5" />
            解析下载
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
              activeTab === 'history'
                ? 'text-accent'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Clock className="w-5 h-5" />
            历史 ({history.length})
          </button>
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400"
          >
            <Settings className="w-5 h-5" />
            设置
          </button>
        </div>
      </nav>

      {/* Modals */}
      {showSettings && (
        <SettingsModal
          settings={settings}
          envProxy={serverInfo?.envProxy || null}
          onChange={handleUpdateSettings}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showMobileConnect && (
        <MobileConnectModal
          serverInfo={serverInfo}
          onClose={() => setShowMobileConnect(false)}
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[92vw]">
          <div
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-medium shadow-xl border backdrop-blur-md ${
              toast.tone === 'error'
                ? 'bg-rose-600/95 text-white border-rose-400/30'
                : toast.tone === 'success'
                ? 'bg-emerald-600/95 text-white border-emerald-400/30'
                : 'bg-slate-900/95 text-white border-white/10'
            }`}
          >
            {toast.tone === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span className="truncate">{toast.message}</span>
          </div>
        </div>
      )}
    </div>
  );
}
