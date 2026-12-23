import React, { useEffect } from 'react';
import { Download, X } from 'lucide-react';

interface LightboxModalProps {
  src: string;
  alt: string;
  meta?: string;
  onClose: () => void;
  onDownload: () => void;
}

export const LightboxModal: React.FC<LightboxModalProps> = ({
  src,
  alt,
  meta,
  onClose,
  onDownload,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-md p-4"
      onClick={onClose}
    >
      <div
        className="flex items-center justify-between gap-4 pb-3 text-slate-200 max-w-6xl w-full mx-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0">
          <p className="text-sm font-medium truncate">{alt}</p>
          {meta && <p className="text-xs text-slate-400">{meta}</p>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onDownload}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-medium transition"
          >
            <Download className="w-4 h-4" />
            下载原图
          </button>
          <button
            onClick={onClose}
            aria-label="关闭预览"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div
        className="flex-1 flex items-center justify-center overflow-auto"
        onClick={onClose}
      >
        <img
          src={src}
          alt={alt}
          onClick={(e) => e.stopPropagation()}
          className="max-h-full max-w-full object-contain rounded-xl shadow-2xl"
        />
      </div>
    </div>
  );
};
