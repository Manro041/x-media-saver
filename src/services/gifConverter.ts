import { GIFEncoder, quantize, applyPalette, type QuantizeFormat } from 'gifenc';

export type GifPresetId = 'wechat' | 'hd' | 'lite';

export interface GifPreset {
  id: GifPresetId;
  label: string;
  description: string;
  maxWidth: number;
  fps: number;
  maxColors: number;
  maxDurationSec: number;
  format: QuantizeFormat;
}

export const GIF_PRESETS: Record<GifPresetId, GifPreset> = {
  wechat: {
    id: 'wechat',
    label: '微信/QQ 推荐',
    description: '宽 ≤ 480px · 15 FPS · 256色，体积小且清晰',
    maxWidth: 480,
    fps: 15,
    maxColors: 256,
    maxDurationSec: 15,
    format: 'rgb565',
  },
  hd: {
    id: 'hd',
    label: '高清原画',
    description: '宽 ≤ 720px · 20 FPS · 256色，画质更细腻',
    maxWidth: 720,
    fps: 20,
    maxColors: 256,
    maxDurationSec: 20,
    format: 'rgb565',
  },
  lite: {
    id: 'lite',
    label: '轻量极速',
    description: '宽 ≤ 360px · 12 FPS · 128色，适合快速发送',
    maxWidth: 360,
    fps: 12,
    maxColors: 128,
    maxDurationSec: 12,
    format: 'rgb444',
  },
};

export interface GifConversionResult {
  blob: Blob;
  width: number;
  height: number;
  frameCount: number;
  durationSec: number;
  sizeBytes: number;
}

/**
 * Pure-JS RGBA frames -> GIF89a Uint8Array encoder (exported for direct testing).
 */
export function encodeRgbaFramesToGif(
  frames: Array<Uint8ClampedArray | Uint8Array>,
  width: number,
  height: number,
  options: { fps?: number; maxColors?: number; format?: QuantizeFormat } = {}
): Uint8Array {
  const fps = options.fps ?? 15;
  const maxColors = options.maxColors ?? 256;
  const format = options.format ?? 'rgb565';
  const delayMs = Math.max(20, Math.round(1000 / fps));

  const gif = GIFEncoder();
  for (let i = 0; i < frames.length; i++) {
    const rgba = frames[i];
    const palette = quantize(rgba, maxColors, { format });
    const indexed = applyPalette(rgba, palette, format);
    gif.writeFrame(indexed, width, height, {
      palette,
      delay: delayMs,
      repeat: i === 0 ? 0 : undefined,
    });
  }
  gif.finish();
  return gif.bytes();
}

function waitForEvent(
  target: EventTarget,
  eventName: string,
  timeoutMs = 10000
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error(`视频加载超时 (${eventName})`));
    }, timeoutMs);

    const onEvent = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('视频解码失败，当前设备可能不支持该视频编码'));
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      target.removeEventListener(eventName, onEvent);
      target.removeEventListener('error', onError);
    };

    target.addEventListener(eventName, onEvent, { once: true });
    target.addEventListener('error', onError, { once: true });
  });
}

async function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  const clamped = Math.max(0, Math.min(timeSec, Math.max(0, (video.duration || 0) - 0.01)));
  if (Math.abs(video.currentTime - clamped) < 0.004 && video.readyState >= 2) {
    return;
  }
  const wait = waitForEvent(video, 'seeked', 6000);
  video.currentTime = clamped;
  await wait;
}

/**
 * Convert an X animated GIF (which X serves as a silent .mp4) into a real
 * looping GIF89a file right inside the browser / Electron / Android WebView.
 */
export async function convertMp4BlobToGif(
  mp4Blob: Blob,
  presetId: GifPresetId = 'wechat',
  onProgress?: (percent: number, stage: string) => void,
  signal?: AbortSignal
): Promise<GifConversionResult> {
  const preset = GIF_PRESETS[presetId] || GIF_PRESETS.wechat;
  const objectUrl = URL.createObjectURL(mp4Blob);

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  try {
    onProgress?.(4, '正在解码原视频...');
    const metaPromise = waitForEvent(video, 'loadeddata', 12000);
    video.load();
    await metaPromise;

    if (signal?.aborted) throw new Error('已取消转换');

    const srcW = video.videoWidth || 480;
    const srcH = video.videoHeight || 480;
    const scale = Math.min(1, preset.maxWidth / srcW);
    const width = Math.max(2, Math.round((srcW * scale) / 2) * 2);
    const height = Math.max(2, Math.round((srcH * scale) / 2) * 2);

    const rawDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 3;
    const durationSec = Math.min(rawDuration, preset.maxDurationSec);
    const totalFrames = Math.max(2, Math.min(320, Math.round(durationSec * preset.fps)));
    const delayMs = Math.max(20, Math.round(1000 / preset.fps));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('浏览器不支持 Canvas 2D 渲染');

    const gif = GIFEncoder();

    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) throw new Error('已取消转换');

      const t = (i / totalFrames) * durationSec;
      await seekVideo(video, t);
      ctx.drawImage(video, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);

      const palette = quantize(imageData.data, preset.maxColors, {
        format: preset.format,
      });
      const indexed = applyPalette(imageData.data, palette, preset.format);

      gif.writeFrame(indexed, width, height, {
        palette,
        delay: delayMs,
        repeat: i === 0 ? 0 : undefined,
      });

      const pct = Math.min(98, Math.round(8 + ((i + 1) / totalFrames) * 90));
      onProgress?.(pct, `正在编码真 GIF (${i + 1}/${totalFrames} 帧)...`);

      // Yield briefly to keep UI responsive on mobile WebView
      if (i % 3 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    gif.finish();
    const bytes = gif.bytes();
    const gifBlob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
      type: 'image/gif',
    });
    onProgress?.(100, '转换完成');

    return {
      blob: gifBlob,
      width,
      height,
      frameCount: totalFrames,
      durationSec,
      sizeBytes: gifBlob.size,
    };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}
