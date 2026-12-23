import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Smartphone, Wifi, X, Package } from 'lucide-react';
import type { ServerInfo } from '../services/platform';

interface MobileConnectModalProps {
  serverInfo: ServerInfo | null;
  onClose: () => void;
}

export const MobileConnectModal: React.FC<MobileConnectModalProps> = ({
  serverInfo,
  onClose,
}) => {
  const [tab, setTab] = useState<'pwa' | 'apk'>('pwa');
  const [selectedUrl, setSelectedUrl] = useState<string>(
    serverInfo?.primaryLanUrl || window.location.origin
  );
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (serverInfo?.primaryLanUrl) {
      setSelectedUrl(serverInfo.primaryLanUrl);
    }
  }, [serverInfo]);

  useEffect(() => {
    if (!selectedUrl) return;
    QRCode.toDataURL(selectedUrl, {
      width: 240,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [selectedUrl]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(selectedUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-surface-850 border border-slate-200 dark:border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-accent/15 text-accent flex items-center justify-center">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold">安卓手机使用指南</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                支持扫码即用（PWA）或安装独立 Android APK
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-2 gap-2 p-3 bg-slate-50 dark:bg-surface-900/60 border-b border-slate-200 dark:border-white/5">
          <button
            onClick={() => setTab('pwa')}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-sm font-medium transition ${
              tab === 'pwa'
                ? 'bg-white dark:bg-surface-800 text-accent shadow-sm ring-1 ring-slate-200 dark:ring-white/10'
                : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
            }`}
          >
            <Wifi className="w-4 h-4" />
            手机扫码即用 (PWA)
          </button>
          <button
            onClick={() => setTab('apk')}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-sm font-medium transition ${
              tab === 'apk'
                ? 'bg-white dark:bg-surface-800 text-accent shadow-sm ring-1 ring-slate-200 dark:ring-white/10'
                : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
            }`}
          >
            <Package className="w-4 h-4" />
            独立安卓 APK
          </button>
        </div>

        {tab === 'pwa' ? (
          <div className="p-5 space-y-4">
            <div className="flex flex-col items-center">
              {qrDataUrl ? (
                <div className="p-3 bg-white rounded-2xl shadow-md ring-1 ring-slate-200">
                  <img
                    src={qrDataUrl}
                    alt="手机访问二维码"
                    className="w-48 h-48 block"
                  />
                </div>
              ) : (
                <div className="w-48 h-48 rounded-2xl bg-slate-100 dark:bg-surface-800 flex items-center justify-center text-xs text-slate-400">
                  正在生成二维码...
                </div>
              )}

              {serverInfo && serverInfo.lanUrls.length > 1 && (
                <div className="mt-3 w-full">
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    切换本机局域网网卡 IP：
                  </label>
                  <select
                    value={selectedUrl}
                    onChange={(e) => setSelectedUrl(e.target.value)}
                    className="w-full rounded-xl bg-slate-100 dark:bg-surface-900 border border-slate-200 dark:border-white/10 px-3 py-2 text-xs font-mono"
                  >
                    {serverInfo.lanUrls.map((item) => (
                      <option key={item.url} value={item.url}>
                        {item.url} ({item.interface})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="mt-3 w-full flex items-center gap-2">
                <input
                  readOnly
                  value={selectedUrl}
                  className="flex-1 rounded-xl bg-slate-100 dark:bg-surface-900 border border-slate-200 dark:border-white/10 px-3 py-2 text-xs font-mono text-slate-700 dark:text-slate-200"
                />
                <button
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-medium transition shrink-0"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      已复制
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      复制
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-surface-900/80 border border-slate-200/80 dark:border-white/5 p-3.5 text-xs text-slate-600 dark:text-slate-300 space-y-1.5 leading-relaxed">
              <p className="font-semibold text-slate-800 dark:text-slate-100">
                使用优势：
              </p>
              <p>1. 确保安卓手机与电脑连接在同一个 Wi-Fi 局域网下，用手机浏览器扫码打开。</p>
              <p>2. 在 Chrome / Edge 菜单点击「添加到主屏幕」，即可生成桌面图标像原生 App 一样运行。</p>
              <p>3. 手机所有下载流量自动走本电脑代理，无需手机端另行配置，同时支持端内一键转真 GIF！</p>
            </div>
          </div>
        ) : (
          <div className="p-5 space-y-3.5 text-sm text-slate-600 dark:text-slate-300">
            <div className="rounded-xl bg-accent/10 border border-accent/20 p-3.5 text-xs leading-relaxed">
              <p className="font-semibold text-accent mb-1">
                内置 Capacitor 原生适配，独立运行无需连接电脑
              </p>
              <p className="text-slate-700 dark:text-slate-300">
                打包为 Android APK 后，App 自动切换为原生 HTTP 引擎（无跨域限制）与安卓本地文件存储，支持从 X App 点击「分享 → XSave」直接自动解析下载。
              </p>
            </div>

            <div className="space-y-2 text-xs leading-relaxed">
              <p className="font-semibold text-slate-800 dark:text-slate-100">
                方式 A：免装环境，GitHub Actions 云端自动构建 APK & Windows EXE
              </p>
              <p className="text-slate-500 dark:text-slate-400">
                将本项目推送到 GitHub 仓库，进入 Actions 运行 <code className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-white/10 font-mono">Build PC & Android Releases</code> 工作流，几分钟后即可直接下载 <code className="font-mono">XSave-android.apk</code> 和 <code className="font-mono">XSave-win-setup.exe</code>。
              </p>

              <p className="font-semibold text-slate-800 dark:text-slate-100 pt-2">
                方式 B：本地 Android Studio 编译
              </p>
              <pre className="p-3 rounded-xl bg-slate-900 text-slate-200 font-mono text-[11px] overflow-x-auto">
{`npm run android:init
npm run android:open`}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
