import React, { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  KeyRound,
  Loader2,
  Moon,
  Sparkles,
  Sun,
  X,
  AlertCircle,
} from 'lucide-react';
import { GIF_PRESETS, type GifPresetId } from '../services/gifConverter';
import { getRuntimeMode, testConnectivity } from '../services/platform';
import type { AppSettings } from '../services/storage';

interface SettingsModalProps {
  settings: AppSettings;
  envProxy: string | null;
  onChange: (next: AppSettings) => void;
  onClose: () => void;
}

const PROXY_PRESETS = [
  { label: 'Clash (:7890)', value: 'http://127.0.0.1:7890' },
  { label: 'Clash Verge (:7897)', value: 'http://127.0.0.1:7897' },
  { label: 'v2rayN HTTP (:10809)', value: 'http://127.0.0.1:10809' },
  { label: 'SOCKS5 (:10808)', value: 'socks5://127.0.0.1:10808' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  envProxy,
  onChange,
  onClose,
}) => {
  const mode = getRuntimeMode();
  const [draft, setDraft] = useState<AppSettings>({ ...settings });
  const [showSecrets, setShowSecrets] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs?: number;
    effectiveProxy?: string;
    error?: string;
  } | null>(null);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testConnectivity(draft);
      setTestResult(res);
    } catch (err: unknown) {
      setTestResult({ ok: false, error: (err as Error)?.message || '测试请求失败' });
    } finally {
      setTesting(false);
    }
  };

  const handleChooseDir = async () => {
    if (!window.xsaveDesktop?.chooseDownloadDir) return;
    const picked = await window.xsaveDesktop.chooseDownloadDir();
    if (picked) {
      setDraft((prev) => ({ ...prev, saveDir: picked }));
    }
  };

  const handleSave = () => {
    onChange(draft);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-surface-850 border border-slate-200 dark:border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-white/10 shrink-0">
          <h2 className="text-base font-semibold">偏好与网络设置</h2>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 space-y-6 overflow-y-auto flex-1">
          {/* 1. Network / Proxy */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Globe className="w-4 h-4 text-accent" />
                网络与代理配置
              </div>
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent/15 text-accent hover:bg-accent/25 disabled:opacity-60 transition"
              >
                {testing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Globe className="w-3.5 h-3.5" />
                )}
                测试 X 连通性
              </button>
            </div>

            {mode === 'android' ? (
              <div className="space-y-2.5">
                <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-surface-900/70 rounded-xl p-3 border border-slate-200/70 dark:border-white/5 leading-relaxed">
                  独立 Android App 默认自动走手机系统网络 / VPN（如 Clash Meta、v2rayNG、NekoBox 等，保持下方留空即可）。若手机未开 VPN，也可填入局域网 HTTP 代理（如电脑开启允许局域网后的 <code className="font-mono">http://192.168.x.x:7890</code>）。
                </p>
                <input
                  type="text"
                  value={draft.proxyUrl}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, proxyUrl: e.target.value }))
                  }
                  placeholder="可选 HTTP 代理，留空则直接走手机 VPN（例 http://192.168.1.5:7890）"
                  className="w-full rounded-xl bg-slate-50 dark:bg-surface-900 border border-slate-200 dark:border-white/10 px-3.5 py-2.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-accent/50"
                />
              </div>
            ) : (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                    自定义代理地址（支持 HTTP / HTTPS / SOCKS5，留空则直连或读环境变量）
                  </label>
                  <input
                    type="text"
                    value={draft.proxyUrl}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, proxyUrl: e.target.value }))
                    }
                    placeholder="例如：http://127.0.0.1:7890 或 socks5://127.0.0.1:10808"
                    className="w-full rounded-xl bg-slate-50 dark:bg-surface-900 border border-slate-200 dark:border-white/10 px-3.5 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-accent/50"
                  />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {PROXY_PRESETS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, proxyUrl: p.value }))
                      }
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 transition"
                    >
                      {p.label}
                    </button>
                  ))}
                  {draft.proxyUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, proxyUrl: '' }))
                      }
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-rose-500 bg-rose-500/10 hover:bg-rose-500/20 transition"
                    >
                      清空
                    </button>
                  )}
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={draft.useEnvProxy}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, useEnvProxy: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-accent focus:ring-accent"
                  />
                  <span>
                    自动使用系统环境变量代理
                    {envProxy ? `（已检测到 ${envProxy}）` : '（当前未检测到环境变量代理）'}
                  </span>
                </label>
              </div>
            )}

            {testResult && (
              <div
                className={`flex items-start gap-2 rounded-xl p-3 text-xs border ${
                  testResult.ok
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div>
                  {testResult.ok ? (
                    <>
                      连接成功！延迟 <b>{testResult.latencyMs} ms</b>（通道：
                      {testResult.effectiveProxy}）
                    </>
                  ) : (
                    <>连接失败：{testResult.error}</>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 2. GIF Conversion Default Preset */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Sparkles className="w-4 h-4 text-accent" />
              默认真 GIF 转换质量
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(Object.keys(GIF_PRESETS) as GifPresetId[]).map((id) => {
                const preset = GIF_PRESETS[id];
                const active = draft.defaultGifPreset === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({ ...prev, defaultGifPreset: id }))
                    }
                    className={`text-left p-3 rounded-xl border transition ${
                      active
                        ? 'border-accent bg-accent/10 text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5'
                    }`}
                  >
                    <div className="text-xs font-semibold">{preset.label}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                      {preset.description}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. Desktop Save Directory (Electron only) */}
          {mode === 'electron' && (
            <section className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <FolderOpen className="w-4 h-4 text-accent" />
                桌面端默认下载目录
              </div>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={draft.saveDir || '系统默认下载文件夹 / XSave'}
                  className="flex-1 rounded-xl bg-slate-50 dark:bg-surface-900 border border-slate-200 dark:border-white/10 px-3 py-2 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={handleChooseDir}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 text-xs font-medium transition shrink-0"
                >
                  选择目录
                </button>
              </div>
            </section>
          )}

          {/* 4. Optional X Cookies for NSFW / Age-gated / Protected tweets */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <KeyRound className="w-4 h-4 text-accent" />
                X Cookie 凭据（可选）
              </div>
              <button
                type="button"
                onClick={() => setShowSecrets((s) => !s)}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"
              >
                {showSecrets ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5" /> 隐藏
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" /> 显示
                  </>
                )}
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              普通公开推文<b>无需填写</b>。仅当你下载年龄限制、敏感标记或已关注的锁推内容时，可从浏览器开发者工具（Application → Cookies → x.com）复制填入，仅保存在本机本地存储。
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  auth_token
                </label>
                <input
                  type={showSecrets ? 'text' : 'password'}
                  value={draft.authToken}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, authToken: e.target.value }))
                  }
                  placeholder="可选"
                  className="w-full rounded-xl bg-slate-50 dark:bg-surface-900 border border-slate-200 dark:border-white/10 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  ct0
                </label>
                <input
                  type={showSecrets ? 'text' : 'password'}
                  value={draft.ct0}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, ct0: e.target.value }))
                  }
                  placeholder="可选"
                  className="w-full rounded-xl bg-slate-50 dark:bg-surface-900 border border-slate-200 dark:border-white/10 px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>
          </section>

          {/* 5. Appearance */}
          <section className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-white/10">
            <span className="text-sm font-semibold">界面主题</span>
            <div className="inline-flex rounded-xl bg-slate-100 dark:bg-surface-900 p-1">
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, theme: 'dark' }))}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  draft.theme === 'dark'
                    ? 'bg-white dark:bg-surface-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                <Moon className="w-3.5 h-3.5" /> 深色
              </button>
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, theme: 'light' }))}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  draft.theme === 'light'
                    ? 'bg-white dark:bg-surface-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                <Sun className="w-3.5 h-3.5" /> 浅色
              </button>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-surface-900/50 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 transition"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-5 py-2 rounded-xl text-sm font-medium bg-accent hover:bg-accent-hover text-white shadow-sm transition"
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
};
