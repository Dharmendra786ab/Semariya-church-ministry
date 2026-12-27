import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let pdfWorkerConfigured = false;
function ensurePdfWorker() {
  if (!pdfWorkerConfigured) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    pdfWorkerConfigured = true;
  }
}

export type MediaKind = 'photo' | 'video' | 'audio' | 'document';

export type FilterPreset = 'normal' | 'grayscale' | 'sepia' | 'vivid' | 'vintage' | 'warm' | 'cool';

export interface ManualCropRect {
  x: number; // 0..1 normalized left
  y: number; // 0..1 normalized top
  w: number; // 0..1 normalized width
  h: number; // 0..1 normalized height
}

export interface TimeRange {
  id: string;
  start: number; // seconds
  end: number;   // seconds
}

export interface SoundRange {
  id: string;
  start: number;
  end: number;
  gain: number; // 0..2
}

export interface SceneEditRule {
  id: string;
  start: number;
  end: number;
  label?: string;
  filterType?: FilterPreset;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  blurVal?: number;
  mute?: boolean;
  volumePct?: number; // 0..200
  textOverlay?: string;
}

export interface MarkupStroke {
  color: string;
  size: number;
  points: { x: number; y: number }[];
  page?: number;
  startTime?: number;
  endTime?: number;
}

export interface EffectStroke {
  mode: 'pixelate' | 'remover';
  size: number;
  points: { x: number; y: number }[];
  page?: number;
  startTime?: number;
  endTime?: number;
}

export interface StickerOverlay {
  id: string;
  emoji: string;
  x: number;
  y: number;
  size: number;
  page?: number;
  startTime?: number;
  endTime?: number;
}

export interface TextOverlay {
  text: string;
  x: number;
  y: number;
  color: string;
  size: number;
  page?: number;
  startTime?: number;
  endTime?: number;
}

export const DEFAULT_MANUAL_CROP: ManualCropRect = { x: 0, y: 0, w: 1, h: 1 };

export function detectEditorMediaKind(file: File): MediaKind {
  const t = (file.type || '').toLowerCase();
  const n = (file.name || '').toLowerCase();
  if (t.startsWith('image/') || /\.(jpe?g|png|gif|webp|bmp|heic|avif|svg)$/i.test(n)) {
    return 'photo';
  }
  if (t.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|avi|3gp)$/i.test(n)) {
    return 'video';
  }
  if (t.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|opus|flac|weba)$/i.test(n)) {
    return 'audio';
  }
  return 'document';
}

export function isPlainTextDocument(file: File): boolean {
  const t = (file.type || '').toLowerCase();
  const n = (file.name || '').toLowerCase();
  if (t.startsWith('text/') || t === 'application/json' || t === 'application/csv') return true;
  return /\.(txt|csv|md|markdown|json|log|xml|html|htm|rtf)$/i.test(n);
}

export function isPdfDocument(file: File): boolean {
  const t = (file.type || '').toLowerCase();
  const n = (file.name || '').toLowerCase();
  return t === 'application/pdf' || /\.pdf$/i.test(n);
}

export function formatTimeSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  const tenths = Math.floor((sec - total) * 10);
  return `${mins}:${String(rem).padStart(2, '0')}${sec < 60 ? `.${tenths}` : ''}`;
}

export function clampCropRect(rect: ManualCropRect): ManualCropRect {
  const minSpan = 0.08;
  const x = Math.max(0, Math.min(1 - minSpan, rect.x));
  const y = Math.max(0, Math.min(1 - minSpan, rect.y));
  const w = Math.max(minSpan, Math.min(1 - x, rect.w));
  const h = Math.max(minSpan, Math.min(1 - y, rect.h));
  return { x, y, w, h };
}

export function buildFilterString(
  filterType: FilterPreset,
  brightness: number,
  contrast: number,
  saturation: number,
  blurVal: number,
): string {
  const parts: string[] = [
    `brightness(${brightness}%)`,
    `contrast(${contrast}%)`,
    `saturate(${saturation}%)`,
  ];
  if (filterType === 'grayscale') parts.push('grayscale(100%)');
  if (filterType === 'sepia') parts.push('sepia(80%)');
  if (filterType === 'vivid') parts.push('saturate(155%) contrast(108%)');
  if (filterType === 'vintage') parts.push('sepia(40%) contrast(108%) brightness(96%)');
  if (filterType === 'warm') parts.push('sepia(24%) saturate(125%) brightness(103%)');
  if (filterType === 'cool') parts.push('hue-rotate(12deg) saturate(110%) contrast(104%)');
  if (blurVal > 0) parts.push(`blur(${blurVal}px)`);
  return parts.join(' ');
}

export function mergeRanges(ranges: { start: number; end: number }[]): { start: number; end: number }[] {
  const valid = ranges
    .map((r) => ({ start: Math.min(r.start, r.end), end: Math.max(r.start, r.end) }))
    .filter((r) => r.end - r.start > 0.05)
    .sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  for (const r of valid) {
    if (out.length === 0 || r.start > out[out.length - 1].end + 0.02) {
      out.push({ ...r });
    } else {
      out[out.length - 1].end = Math.max(out[out.length - 1].end, r.end);
    }
  }
  return out;
}

export function computeKeptSegments(
  duration: number,
  trimStart: number,
  trimEnd: number,
  cutRanges: TimeRange[],
): { start: number; end: number }[] {
  const safeDur = Math.max(0.1, duration || 0.1);
  const s0 = Math.max(0, Math.min(trimStart, safeDur - 0.05));
  const e0 = Math.max(s0 + 0.05, Math.min(trimEnd > 0 ? trimEnd : safeDur, safeDur));
  const cuts = mergeRanges(cutRanges);
  const kept: { start: number; end: number }[] = [];
  let cursor = s0;
  for (const c of cuts) {
    if (c.end <= cursor || c.start >= e0) continue;
    if (c.start > cursor + 0.04) {
      kept.push({ start: cursor, end: Math.min(c.start, e0) });
    }
    cursor = Math.max(cursor, Math.min(c.end, e0));
  }
  if (e0 - cursor > 0.04) {
    kept.push({ start: cursor, end: e0 });
  }
  return kept.length > 0 ? kept : [{ start: s0, end: e0 }];
}

export function getActiveSceneRule(timeSec: number, sceneEdits: SceneEditRule[]): SceneEditRule | null {
  for (let i = sceneEdits.length - 1; i >= 0; i--) {
    const s = sceneEdits[i];
    if (timeSec >= s.start && timeSec <= s.end) return s;
  }
  return null;
}

export function computeGainAtTime(
  timeSec: number,
  trimStart: number,
  effectiveEnd: number,
  volumePct: number,
  muteAll: boolean,
  muteRanges: TimeRange[],
  soundRanges: SoundRange[],
  fadeInSec: number,
  fadeOutSec: number,
  sceneEdits: SceneEditRule[],
): number {
  if (muteAll) return 0;
  for (const mr of muteRanges) {
    const a = Math.min(mr.start, mr.end);
    const b = Math.max(mr.start, mr.end);
    if (timeSec >= a && timeSec <= b) return 0;
  }
  const activeScene = getActiveSceneRule(timeSec, sceneEdits);
  if (activeScene?.mute) return 0;

  let gain = Math.max(0, Math.min(2, volumePct / 100));
  if (activeScene?.volumePct !== undefined) {
    gain = Math.max(0, Math.min(2, activeScene.volumePct / 100));
  }
  for (const sr of soundRanges) {
    const a = Math.min(sr.start, sr.end);
    const b = Math.max(sr.start, sr.end);
    if (timeSec >= a && timeSec <= b) {
      gain = Math.max(0, Math.min(2.5, sr.gain));
    }
  }

  if (fadeInSec > 0 && timeSec - trimStart < fadeInSec) {
    gain *= Math.max(0, (timeSec - trimStart) / fadeInSec);
  }
  if (fadeOutSec > 0 && effectiveEnd - timeSec < fadeOutSec) {
    gain *= Math.max(0, (effectiveEnd - timeSec) / fadeOutSec);
  }
  return gain;
}

function itemMatchesScope(
  item: { page?: number; startTime?: number; endTime?: number },
  currentPage?: number,
  currentTime?: number,
): boolean {
  if (currentPage !== undefined && item.page !== undefined && item.page !== currentPage) {
    return false;
  }
  if (
    currentTime !== undefined &&
    item.startTime !== undefined &&
    item.endTime !== undefined &&
    (currentTime < item.startTime || currentTime > item.endTime)
  ) {
    return false;
  }
  return true;
}

export interface CompositeRenderOptions {
  source: CanvasImageSource;
  sourceW: number;
  sourceH: number;
  targetCanvas: HTMLCanvasElement;
  offscreenCanvas?: HTMLCanvasElement;
  maxDim?: number;
  rotation: number;
  crop: ManualCropRect;
  filterType: FilterPreset;
  brightness: number;
  contrast: number;
  saturation: number;
  blurVal: number;
  effectStrokes: EffectStroke[];
  markupStrokes: MarkupStroke[];
  stickers: StickerOverlay[];
  textOverlay: TextOverlay;
  sceneEdits?: SceneEditRule[];
  currentTime?: number;
  currentPage?: number;
  applyCrop?: boolean;
}

export function renderCompositeFrame(opts: CompositeRenderOptions): void {
  const {
    source,
    sourceW,
    sourceH,
    targetCanvas,
    offscreenCanvas,
    maxDim,
    rotation,
    crop,
    sceneEdits = [],
    currentTime,
    currentPage,
    applyCrop = true,
  } = opts;

  if (!sourceW || !sourceH) return;
  const rotated = rotation % 180 !== 0;
  const rotW = rotated ? sourceH : sourceW;
  const rotH = rotated ? sourceW : sourceH;

  const srcCanvas = offscreenCanvas || document.createElement('canvas');
  if (srcCanvas.width !== rotW || srcCanvas.height !== rotH) {
    srcCanvas.width = rotW;
    srcCanvas.height = rotH;
  }
  const sctx = srcCanvas.getContext('2d');
  if (!sctx) return;
  sctx.save();
  sctx.clearRect(0, 0, rotW, rotH);
  sctx.translate(rotW / 2, rotH / 2);
  sctx.rotate((rotation * Math.PI) / 180);
  sctx.drawImage(source, -sourceW / 2, -sourceH / 2, sourceW, sourceH);
  sctx.restore();

  const safeCrop = clampCropRect(crop);
  const sx = applyCrop ? Math.round(safeCrop.x * rotW) : 0;
  const sy = applyCrop ? Math.round(safeCrop.y * rotH) : 0;
  const sw = applyCrop ? Math.max(16, Math.round(safeCrop.w * rotW)) : rotW;
  const sh = applyCrop ? Math.max(16, Math.round(safeCrop.h * rotH)) : rotH;

  let outW = sw;
  let outH = sh;
  if (maxDim && Math.max(outW, outH) > maxDim) {
    const scale = maxDim / Math.max(outW, outH);
    outW = Math.max(2, Math.round(outW * scale));
    outH = Math.max(2, Math.round(outH * scale));
  }
  // Keep even dimensions for video encoders
  if (outW % 2 !== 0) outW = Math.max(2, outW - 1);
  if (outH % 2 !== 0) outH = Math.max(2, outH - 1);

  if (targetCanvas.width !== outW || targetCanvas.height !== outH) {
    targetCanvas.width = outW;
    targetCanvas.height = outH;
  }
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;

  const activeScene = currentTime !== undefined ? getActiveSceneRule(currentTime, sceneEdits) : null;
  const effFilter = activeScene?.filterType ?? opts.filterType;
  const effBright = activeScene?.brightness ?? opts.brightness;
  const effContrast = activeScene?.contrast ?? opts.contrast;
  const effSat = activeScene?.saturation ?? opts.saturation;
  const effBlur = activeScene?.blurVal ?? opts.blurVal;

  ctx.save();
  ctx.clearRect(0, 0, outW, outH);
  ctx.filter = buildFilterString(effFilter, effBright, effContrast, effSat, effBlur);
  ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
  ctx.filter = 'none';
  ctx.restore();

  // Pixelate & Remover brush strokes
  const scopedEffects = opts.effectStrokes.filter((st) => itemMatchesScope(st, currentPage, currentTime));
  if (scopedEffects.length > 0) {
    const snapshot = document.createElement('canvas');
    snapshot.width = outW;
    snapshot.height = outH;
    const snapCtx = snapshot.getContext('2d', { willReadFrequently: true });
    snapCtx?.drawImage(targetCanvas, 0, 0);

    for (const stroke of scopedEffects) {
      const r = Math.max(8, (stroke.size / 100) * Math.min(outW, outH) * 0.45);
      if (stroke.mode === 'pixelate') {
        const blockSize = Math.max(6, Math.round(Math.min(outW, outH) * 0.025));
        const visited = new Set<string>();
        for (const pt of stroke.points) {
          const cx = pt.x * outW;
          const cy = pt.y * outH;
          const minBx = Math.max(0, Math.floor((cx - r) / blockSize));
          const maxBx = Math.min(Math.floor((outW - 1) / blockSize), Math.floor((cx + r) / blockSize));
          const minBy = Math.max(0, Math.floor((cy - r) / blockSize));
          const maxBy = Math.min(Math.floor((outH - 1) / blockSize), Math.floor((cy + r) / blockSize));
          for (let bx = minBx; bx <= maxBx; bx++) {
            for (let by = minBy; by <= maxBy; by++) {
              const key = `${bx},${by}`;
              if (visited.has(key)) continue;
              const px = bx * blockSize;
              const py = by * blockSize;
              const dist = Math.hypot(px + blockSize / 2 - cx, py + blockSize / 2 - cy);
              if (dist > r) continue;
              visited.add(key);
              const bw = Math.min(blockSize, outW - px);
              const bh = Math.min(blockSize, outH - py);
              const sample = snapCtx?.getImageData(
                Math.min(outW - 1, px + Math.floor(bw / 2)),
                Math.min(outH - 1, py + Math.floor(bh / 2)),
                1,
                1,
              ).data;
              if (sample) {
                ctx.fillStyle = `rgb(${sample[0]},${sample[1]},${sample[2]})`;
                ctx.fillRect(px, py, bw, bh);
              }
            }
          }
        }
      } else {
        for (const pt of stroke.points) {
          const cx = pt.x * outW;
          const cy = pt.y * outH;
          const sx0 = Math.max(0, Math.floor(cx - r * 1.15));
          const sy0 = Math.max(0, Math.floor(cy - r * 1.15));
          const sw0 = Math.min(outW - sx0, Math.ceil(r * 2.3));
          const sh0 = Math.min(outH - sy0, Math.ceil(r * 2.3));
          if (sw0 <= 2 || sh0 <= 2 || !snapCtx) continue;
          const imgData = snapCtx.getImageData(sx0, sy0, sw0, sh0).data;
          let rr = 0;
          let gg = 0;
          let bb = 0;
          let count = 0;
          for (let y = 0; y < sh0; y += 2) {
            for (let x = 0; x < sw0; x += 2) {
              const d = Math.hypot(sx0 + x - cx, sy0 + y - cy);
              if (d >= r * 0.75 && d <= r * 1.15) {
                const idx = (y * sw0 + x) * 4;
                rr += imgData[idx];
                gg += imgData[idx + 1];
                bb += imgData[idx + 2];
                count++;
              }
            }
          }
          if (count > 0) {
            const ar = Math.round(rr / count);
            const ag = Math.round(gg / count);
            const ab = Math.round(bb / count);
            const grad = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
            grad.addColorStop(0, `rgba(${ar},${ag},${ab},0.95)`);
            grad.addColorStop(0.7, `rgba(${ar},${ag},${ab},0.65)`);
            grad.addColorStop(1, `rgba(${ar},${ag},${ab},0)`);
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  }

  // Freehand Markup Strokes
  for (const stroke of opts.markupStrokes) {
    if (stroke.points.length === 0 || !itemMatchesScope(stroke, currentPage, currentTime)) continue;
    ctx.save();
    ctx.strokeStyle = stroke.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, (stroke.size / 100) * Math.min(outW, outH) * 0.2);
    ctx.beginPath();
    ctx.moveTo(stroke.points[0].x * outW, stroke.points[0].y * outH);
    for (let i = 1; i < stroke.points.length; i++) {
      ctx.lineTo(stroke.points[i].x * outW, stroke.points[i].y * outH);
    }
    if (stroke.points.length === 1) {
      ctx.lineTo(stroke.points[0].x * outW + 0.5, stroke.points[0].y * outH + 0.5);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Stickers
  for (const st of opts.stickers) {
    if (!itemMatchesScope(st, currentPage, currentTime)) continue;
    ctx.save();
    const pxSize = Math.max(24, Math.round((st.size / 100) * Math.min(outW, outH) * 0.3));
    ctx.font = `${pxSize}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(st.emoji, st.x * outW, st.y * outH);
    ctx.restore();
  }

  // Text Overlay (Global or Scene Override)
  const displayText = activeScene?.textOverlay?.trim() || (
    itemMatchesScope(opts.textOverlay, currentPage, currentTime) ? opts.textOverlay.text.trim() : ''
  );
  if (displayText) {
    ctx.save();
    const fontPx = Math.max(18, Math.round((opts.textOverlay.size / 100) * Math.min(outW, outH) * 0.22));
    ctx.font = `bold ${fontPx}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tx = opts.textOverlay.x * outW;
    const ty = opts.textOverlay.y * outH;
    ctx.lineWidth = Math.max(3, fontPx * 0.14);
    ctx.strokeStyle = 'rgba(0,0,0,0.78)';
    ctx.strokeText(displayText, tx, ty);
    ctx.fillStyle = opts.textOverlay.color;
    ctx.fillText(displayText, tx, ty);
    ctx.restore();
  }
}

export async function extractAudioWaveform(file: File, bars = 120): Promise<{ peaks: number[]; duration: number }> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return { peaks: Array(bars).fill(0.35), duration: 0 };
  const ctx = new AudioCtx();
  try {
    const ab = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(ab.slice(0));
    const ch = decoded.getChannelData(0);
    const step = Math.max(1, Math.floor(ch.length / bars));
    const peaks: number[] = [];
    for (let i = 0; i < bars; i++) {
      const start = i * step;
      const end = Math.min(ch.length, start + step);
      let maxVal = 0;
      const stride = Math.max(1, Math.floor((end - start) / 40));
      for (let j = start; j < end; j += stride) {
        const v = Math.abs(ch[j]);
        if (v > maxVal) maxVal = v;
      }
      peaks.push(Math.max(0.06, Math.min(1, maxVal)));
    }
    return { peaks, duration: decoded.duration };
  } catch {
    return { peaks: Array(bars).fill(0.35), duration: 0 };
  } finally {
    await ctx.close().catch(() => {});
  }
}

function encodeWavPcm16(channels: Float32Array[], sampleRate: number): Blob {
  const numChannels = channels.length;
  const numFrames = channels[0]?.length || 0;
  const dataSize = numFrames * numChannels * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i] || 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export interface AudioEditParams {
  file: File;
  trimStart: number;
  trimEnd: number;
  cutRanges: TimeRange[];
  muteAll: boolean;
  muteRanges: TimeRange[];
  soundRanges: SoundRange[];
  sceneEdits: SceneEditRule[];
  volumePct: number;
  fadeInSec: number;
  fadeOutSec: number;
  onProgress?: (pct: number) => void;
}

export async function exportEditedAudio(params: AudioEditParams): Promise<File> {
  const {
    file,
    trimStart,
    trimEnd,
    cutRanges,
    muteAll,
    muteRanges,
    soundRanges,
    sceneEdits,
    volumePct,
    fadeInSec,
    fadeOutSec,
    onProgress,
  } = params;

  onProgress?.(10);
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return file;

  const ctx = new AudioCtx();
  try {
    const ab = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(ab.slice(0));
    onProgress?.(35);

    const srcRate = decoded.sampleRate;
    const duration = decoded.duration;
    const segments = computeKeptSegments(duration, trimStart, trimEnd, cutRanges);
    const totalOutSec = segments.reduce((acc, s) => acc + (s.end - s.start), 0);

    // Stay safely within 14 MB upload limit: downsample if WAV would exceed 13.5 MB
    let targetRate = srcRate;
    let targetChannels = Math.min(2, decoded.numberOfChannels);
    const rawWavBytes = totalOutSec * targetRate * targetChannels * 2;
    if (rawWavBytes > 13.5 * 1024 * 1024) {
      targetChannels = 1;
      targetRate = Math.max(8000, Math.min(22050, Math.floor((13.2 * 1024 * 1024) / (2 * Math.max(1, totalOutSec)))));
    }

    const ratio = srcRate / targetRate;
    const totalOutFrames = Math.max(1, Math.floor(totalOutSec * targetRate));
    const outChannels: Float32Array[] = Array.from({ length: targetChannels }, () => new Float32Array(totalOutFrames));

    const effectiveStart = segments[0]?.start ?? 0;
    const effectiveEnd = segments[segments.length - 1]?.end ?? duration;

    let writeIdx = 0;
    for (let sIdx = 0; sIdx < segments.length; sIdx++) {
      const seg = segments[sIdx];
      const segOutFrames = Math.max(0, Math.floor((seg.end - seg.start) * targetRate));
      for (let i = 0; i < segOutFrames && writeIdx < totalOutFrames; i++) {
        const tSec = seg.start + i / targetRate;
        const srcIdx = Math.min(decoded.length - 1, Math.floor(tSec * srcRate));
        const gain = computeGainAtTime(
          tSec,
          effectiveStart,
          effectiveEnd,
          volumePct,
          muteAll,
          muteRanges,
          soundRanges,
          fadeInSec,
          fadeOutSec,
          sceneEdits,
        );
        for (let c = 0; c < targetChannels; c++) {
          let val = 0;
          if (targetChannels === 1 && decoded.numberOfChannels > 1) {
            for (let sc = 0; sc < decoded.numberOfChannels; sc++) {
              val += decoded.getChannelData(sc)[srcIdx] || 0;
            }
            val /= decoded.numberOfChannels;
          } else {
            val = decoded.getChannelData(Math.min(c, decoded.numberOfChannels - 1))[srcIdx] || 0;
          }
          // Light linear interpolation when downsampling ratio > 1
          if (ratio > 1.2 && srcIdx + 1 < decoded.length && targetChannels === decoded.numberOfChannels) {
            val = (val + decoded.getChannelData(c)[srcIdx + 1]) * 0.5;
          }
          outChannels[c][writeIdx] = Math.max(-1, Math.min(1, val * gain));
        }
        writeIdx++;
      }
      onProgress?.(35 + Math.round(((sIdx + 1) / segments.length) * 55));
    }

    const wavBlob = encodeWavPcm16(outChannels.map((c) => c.subarray(0, writeIdx)), targetRate);
    onProgress?.(100);
    const outName = (file.name || 'edited-audio').replace(/\.[^.]+$/, '') + '-edited.wav';
    return new File([wavBlob], outName, { type: 'audio/wav' });
  } finally {
    await ctx.close().catch(() => {});
  }
}

export interface VideoEditParams {
  file: File;
  duration: number;
  trimStart: number;
  trimEnd: number;
  cutRanges: TimeRange[];
  muteAll: boolean;
  muteRanges: TimeRange[];
  soundRanges: SoundRange[];
  sceneEdits: SceneEditRule[];
  volumePct: number;
  fadeInSec: number;
  fadeOutSec: number;
  rotation: number;
  crop: ManualCropRect;
  filterType: FilterPreset;
  brightness: number;
  contrast: number;
  saturation: number;
  blurVal: number;
  effectStrokes: EffectStroke[];
  markupStrokes: MarkupStroke[];
  stickers: StickerOverlay[];
  textOverlay: TextOverlay;
  onProgress?: (pct: number) => void;
}

export async function exportEditedVideo(params: VideoEditParams): Promise<File> {
  const { file, duration, trimStart, trimEnd, cutRanges, onProgress } = params;
  const segments = computeKeptSegments(duration, trimStart, trimEnd, cutRanges);
  const totalOutSec = Math.max(0.2, segments.reduce((a, b) => a + (b.end - b.start), 0));

  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.src = url;
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Video load failed'));
    };
    const cleanup = () => {
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadeddata', onLoaded);
    video.addEventListener('error', onErr);
  });

  const exportCanvas = document.createElement('canvas');
  const offscreen = document.createElement('canvas');

  const renderAtCurrent = (t: number) => {
    renderCompositeFrame({
      source: video,
      sourceW: video.videoWidth || 640,
      sourceH: video.videoHeight || 360,
      targetCanvas: exportCanvas,
      offscreenCanvas: offscreen,
      maxDim: 960,
      rotation: params.rotation,
      crop: params.crop,
      filterType: params.filterType,
      brightness: params.brightness,
      contrast: params.contrast,
      saturation: params.saturation,
      blurVal: params.blurVal,
      effectStrokes: params.effectStrokes,
      markupStrokes: params.markupStrokes,
      stickers: params.stickers,
      textOverlay: params.textOverlay,
      sceneEdits: params.sceneEdits,
      currentTime: t,
      applyCrop: true,
    });
  };

  // Initialize canvas size on first frame
  video.currentTime = segments[0].start;
  await new Promise<void>((r) => {
    const h = () => { video.removeEventListener('seeked', h); r(); };
    video.addEventListener('seeked', h);
    setTimeout(r, 400);
  });
  renderAtCurrent(segments[0].start);

  const canvasStream = exportCanvas.captureStream(30);
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  let audioCtx: AudioContext | null = null;
  let gainNode: GainNode | null = null;

  if (AudioCtx && !params.muteAll) {
    try {
      audioCtx = new AudioCtx();
      const src = audioCtx.createMediaElementSource(video);
      gainNode = audioCtx.createGain();
      const dest = audioCtx.createMediaStreamDestination();
      src.connect(gainNode);
      gainNode.connect(dest);
      const audioTrack = dest.stream.getAudioTracks()[0];
      if (audioTrack) canvasStream.addTrack(audioTrack);
    } catch {
      video.muted = true;
    }
  } else {
    video.muted = true;
  }

  // Target bitrate dynamically to stay safely under 14MB even for longer videos
  const maxTotalBits = 13.5 * 1024 * 1024 * 8;
  const targetVideoBps = Math.max(350_000, Math.min(2_200_000, Math.floor((maxTotalBits * 0.85) / totalOutSec)));
  const mimeCandidates = [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm',
    'video/mp4',
  ];
  const chosenMime = mimeCandidates.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const recorder = new MediaRecorder(canvasStream, {
    mimeType: chosenMime,
    videoBitsPerSecond: targetVideoBps,
  });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const recorderStopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  const effectiveStart = segments[0].start;
  const effectiveEnd = segments[segments.length - 1].end;

  recorder.start(250);
  let processedBefore = 0;

  try {
    for (let sIdx = 0; sIdx < segments.length; sIdx++) {
      const seg = segments[sIdx];
      if (Math.abs(video.currentTime - seg.start) > 0.08) {
        if (recorder.state === 'recording') recorder.pause();
        video.currentTime = seg.start;
        await new Promise<void>((r) => {
          const h = () => { video.removeEventListener('seeked', h); r(); };
          video.addEventListener('seeked', h);
          setTimeout(r, 600);
        });
        renderAtCurrent(seg.start);
        if (recorder.state === 'paused') recorder.resume();
      }

      if (audioCtx && audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      await video.play().catch(() => {});

      await new Promise<void>((resolveSeg) => {
        let rafId = 0;
        let finished = false;
        const finishSeg = () => {
          if (finished) return;
          finished = true;
          cancelAnimationFrame(rafId);
          video.pause();
          resolveSeg();
        };

        const tick = () => {
          if (finished) return;
          const t = video.currentTime;
          renderAtCurrent(t);
          if (gainNode && audioCtx) {
            const g = computeGainAtTime(
              t,
              effectiveStart,
              effectiveEnd,
              params.volumePct,
              params.muteAll,
              params.muteRanges,
              params.soundRanges,
              params.fadeInSec,
              params.fadeOutSec,
              params.sceneEdits,
            );
            gainNode.gain.setValueAtTime(g, audioCtx.currentTime);
          }
          const doneSec = processedBefore + Math.max(0, Math.min(t - seg.start, seg.end - seg.start));
          onProgress?.(Math.min(96, Math.round((doneSec / totalOutSec) * 95)));
          if (t >= seg.end - 0.03 || video.ended) {
            finishSeg();
            return;
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      });

      processedBefore += seg.end - seg.start;
    }
  } finally {
    video.pause();
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    await recorderStopped;
    canvasStream.getTracks().forEach((tr) => tr.stop());
    if (audioCtx) await audioCtx.close().catch(() => {});
    URL.revokeObjectURL(url);
  }

  onProgress?.(100);
  const finalBlob = new Blob(chunks, { type: chosenMime.split(';')[0] || 'video/webm' });
  const ext = chosenMime.includes('mp4') ? '.mp4' : '.webm';
  const outName = (file.name || 'edited-video').replace(/\.[^.]+$/, '') + `-edited${ext}`;
  return new File([finalBlob], outName, { type: finalBlob.type });
}

export interface LoadedDocumentPage {
  pageNumber: number;
  canvas: HTMLCanvasElement;
}

export async function loadDocumentPages(file: File, maxPages = 20): Promise<{
  pages: LoadedDocumentPage[];
  textContent: string;
  isTextDoc: boolean;
  isPdf: boolean;
}> {
  if (isPlainTextDocument(file)) {
    const raw = await file.text().catch(() => '');
    const pageCanvas = renderTextDocumentPageCanvas(file.name, raw);
    return {
      pages: [{ pageNumber: 1, canvas: pageCanvas }],
      textContent: raw,
      isTextDoc: true,
      isPdf: false,
    };
  }

  if (isPdfDocument(file)) {
    ensurePdfWorker();
    try {
      const ab = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(ab) }).promise;
      const total = Math.min(pdf.numPages, maxPages);
      const pages: LoadedDocumentPage[] = [];
      for (let i = 1; i <= total; i++) {
        const page = await pdf.getPage(i);
        const vp = page.getViewport({ scale: 1.45 });
        const c = document.createElement('canvas');
        c.width = Math.round(vp.width);
        c.height = Math.round(vp.height);
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, c.width, c.height);
          await page.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
        }
        pages.push({ pageNumber: i, canvas: c });
      }
      return {
        pages,
        textContent: '',
        isTextDoc: false,
        isPdf: true,
      };
    } catch (err) {
      console.warn('PDF render fallback:', err);
    }
  }

  // Generic document sheet preview (.doc, .docx, .xlsx, .ppt, etc.)
  const sizeKb = (file.size / 1024).toFixed(1);
  const sheet = renderGenericDocumentCardCanvas(file.name, file.type || 'Document', `${sizeKb} KB`, '');
  return {
    pages: [{ pageNumber: 1, canvas: sheet }],
    textContent: '',
    isTextDoc: false,
    isPdf: false,
  };
}

export function renderTextDocumentPageCanvas(fileName: string, textContent: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 900;
  c.height = 1200;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#15803d';
  ctx.fillRect(0, 0, c.width, 72);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(fileName.slice(0, 48), 36, 45);

  ctx.fillStyle = '#111827';
  ctx.font = '20px monospace';
  const lines = (textContent || '(Empty text document)').replace(/\r\n/g, '\n').split('\n');
  let y = 122;
  const maxWidth = c.width - 72;
  for (const rawLine of lines) {
    if (y > c.height - 48) break;
    const words = rawLine.split(' ');
    let cur = '';
    for (const w of words) {
      const test = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(test).width > maxWidth) {
        ctx.fillText(cur, 36, y);
        y += 30;
        cur = w;
        if (y > c.height - 48) break;
      } else {
        cur = test;
      }
    }
    if (y <= c.height - 48) {
      ctx.fillText(cur, 36, y);
      y += 30;
    }
  }
  return c;
}

export function renderGenericDocumentCardCanvas(
  fileName: string,
  mime: string,
  sizeLabel: string,
  notes: string,
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 900;
  c.height = 1160;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.fillStyle = '#15803d';
  ctx.fillRect(40, 40, c.width - 80, 120);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText('Document Editor Sheet', 72, 92);
  ctx.font = '20px sans-serif';
  ctx.fillText(`${fileName.slice(0, 45)}  ·  ${sizeLabel}`, 72, 134);

  ctx.fillStyle = '#475569';
  ctx.font = '18px monospace';
  ctx.fillText(`Type: ${mime}`, 72, 204);

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 232, c.width - 96, c.height - 284);

  if (notes.trim()) {
    ctx.fillStyle = '#0f172a';
    ctx.font = '22px sans-serif';
    const lines = notes.split('\n');
    let y = 280;
    for (const line of lines) {
      if (y > c.height - 70) break;
      ctx.fillText(line.slice(0, 68), 72, y);
      y += 34;
    }
  } else {
    ctx.fillStyle = '#64748b';
    ctx.font = '22px sans-serif';
    ctx.fillText('Use Crop, Markup, Text, Pixelate, Blur & Stickers directly on this sheet.', 72, 300);
  }
  return c;
}

export interface DocumentExportParams {
  file: File;
  pages: LoadedDocumentPage[];
  deletedPages: Set<number>;
  exportFormat: 'pdf' | 'txt' | 'png';
  textContent: string;
  rotation: number;
  crop: ManualCropRect;
  filterType: FilterPreset;
  brightness: number;
  contrast: number;
  saturation: number;
  blurVal: number;
  effectStrokes: EffectStroke[];
  markupStrokes: MarkupStroke[];
  stickers: StickerOverlay[];
  textOverlay: TextOverlay;
  onProgress?: (pct: number) => void;
}

export async function exportEditedDocument(params: DocumentExportParams): Promise<File> {
  const { file, pages, deletedPages, exportFormat, textContent, onProgress } = params;
  onProgress?.(10);

  if (exportFormat === 'txt') {
    const outName = (file.name || 'document').replace(/\.[^.]+$/, '') + '-edited.txt';
    onProgress?.(100);
    return new File([textContent], outName, { type: 'text/plain;charset=utf-8' });
  }

  const keptPages = pages.filter((p) => !deletedPages.has(p.pageNumber));
  const targetPages = keptPages.length > 0 ? keptPages : pages.slice(0, 1);

  if (exportFormat === 'png') {
    const p = targetPages[0];
    const c = document.createElement('canvas');
    renderCompositeFrame({
      source: p.canvas,
      sourceW: p.canvas.width,
      sourceH: p.canvas.height,
      targetCanvas: c,
      maxDim: 1600,
      rotation: params.rotation,
      crop: params.crop,
      filterType: params.filterType,
      brightness: params.brightness,
      contrast: params.contrast,
      saturation: params.saturation,
      blurVal: params.blurVal,
      effectStrokes: params.effectStrokes,
      markupStrokes: params.markupStrokes,
      stickers: params.stickers,
      textOverlay: params.textOverlay,
      currentPage: p.pageNumber,
      applyCrop: true,
    });
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
    onProgress?.(100);
    const outName = (file.name || 'document').replace(/\.[^.]+$/, '') + '-edited.png';
    return blob ? new File([blob], outName, { type: 'image/png' }) : file;
  }

  // Export as clean multi-page PDF via pdf-lib
  const pdfDoc = await PDFDocument.create();
  for (let i = 0; i < targetPages.length; i++) {
    const p = targetPages[i];
    const c = document.createElement('canvas');
    renderCompositeFrame({
      source: p.canvas,
      sourceW: p.canvas.width,
      sourceH: p.canvas.height,
      targetCanvas: c,
      maxDim: 1500,
      rotation: params.rotation,
      crop: params.crop,
      filterType: params.filterType,
      brightness: params.brightness,
      contrast: params.contrast,
      saturation: params.saturation,
      blurVal: params.blurVal,
      effectStrokes: params.effectStrokes,
      markupStrokes: params.markupStrokes,
      stickers: params.stickers,
      textOverlay: params.textOverlay,
      currentPage: p.pageNumber,
      applyCrop: true,
    });
    const jpegUrl = c.toDataURL('image/jpeg', 0.88);
    const jpgBytes = await fetch(jpegUrl).then((r) => r.arrayBuffer());
    const embedded = await pdfDoc.embedJpg(jpgBytes);
    const pdfPage = pdfDoc.addPage([c.width * 0.5, c.height * 0.5]);
    pdfPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: c.width * 0.5,
      height: c.height * 0.5,
    });
    onProgress?.(15 + Math.round(((i + 1) / targetPages.length) * 75));
  }

  const pdfBytes = await pdfDoc.save();
  onProgress?.(100);
  const outName = (file.name || 'document').replace(/\.[^.]+$/, '') + '-edited.pdf';
  return new File([new Uint8Array(pdfBytes)], outName, { type: 'application/pdf' });
}
