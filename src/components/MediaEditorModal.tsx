import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Droplet,
  Eraser,
  FileText,
  Filter,
  Film,
  Grid3x3,
  Layers,
  Music,
  Palette,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Scissors,
  Sparkles,
  Sticker,
  Trash2,
  Type as TextIcon,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  clampCropRect,
  computeGainAtTime,
  computeKeptSegments,
  DEFAULT_MANUAL_CROP,
  detectEditorMediaKind,
  exportEditedAudio,
  exportEditedDocument,
  exportEditedVideo,
  extractAudioWaveform,
  FilterPreset,
  formatTimeSec,
  getActiveSceneRule,
  LoadedDocumentPage,
  loadDocumentPages,
  ManualCropRect,
  MarkupStroke,
  EffectStroke,
  MediaKind,
  renderCompositeFrame,
  renderGenericDocumentCardCanvas,
  renderTextDocumentPageCanvas,
  SceneEditRule,
  SoundRange,
  StickerOverlay,
  TextOverlay,
  TimeRange,
} from '../lib/mediaEditorEngine';

interface MediaEditorModalProps {
  file: File | null;
  lang: 'hi' | 'en';
  onClose: () => void;
  onSave: (editedFile: File) => void;
  saveButtonLabel?: string;
}

type EditorTool =
  | 'cut'
  | 'sound'
  | 'scene'
  | 'crop'
  | 'filter'
  | 'markup'
  | 'text'
  | 'pixelate'
  | 'retouch'
  | 'stickers'
  | 'remover'
  | 'blur';

type CropDragMode =
  | 'move'
  | 'nw'
  | 'ne'
  | 'sw'
  | 'se'
  | 'n'
  | 's'
  | 'e'
  | 'w';

const STICKER_LIST = ['✝️', '🕊️', '❤️', '🙏', '⭐', '👑', '📖', '🙌', '🔥', '💧', '✨', '🌸'];
const MARKUP_COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#ffffff', '#000000', '#a855f7'];
const FILTER_OPTIONS: { id: FilterPreset; label: string; labelHi: string }[] = [
  { id: 'normal', label: 'Normal', labelHi: 'सामान्य' },
  { id: 'grayscale', label: 'B & W', labelHi: 'ब्लैक/व्हाइट' },
  { id: 'sepia', label: 'Sepia', labelHi: 'सेपिया' },
  { id: 'vivid', label: 'Vivid', labelHi: 'चमकीला' },
  { id: 'vintage', label: 'Vintage', labelHi: 'विंटेज' },
  { id: 'warm', label: 'Warm', labelHi: 'गर्म' },
  { id: 'cool', label: 'Cool', labelHi: 'ठंडा' },
];

export const MediaEditorModal: React.FC<MediaEditorModalProps> = ({
  file,
  lang,
  onClose,
  onSave,
  saveButtonLabel,
}) => {
  const mediaKind: MediaKind = useMemo(() => (file ? detectEditorMediaKind(file) : 'photo'), [file]);

  const [tool, setTool] = useState<EditorTool>('crop');
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  // Photo source
  const [imageEl, setImageEl] = useState<HTMLImageElement | null>(null);

  // Video & Audio source
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [duration, setDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);

  // Cut & Trim state
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(0);
  const [cutRanges, setCutRanges] = useState<TimeRange[]>([]);
  const [rangeMarkStart, setRangeMarkStart] = useState<number>(0);
  const [rangeMarkEnd, setRangeMarkEnd] = useState<number>(2);

  // Sound & Selective Mute state
  const [muteAll, setMuteAll] = useState(false);
  const [muteRanges, setMuteRanges] = useState<TimeRange[]>([]);
  const [soundRanges, setSoundRanges] = useState<SoundRange[]>([]);
  const [volumePct, setVolumePct] = useState<number>(100);
  const [rangeGainPct, setRangeGainPct] = useState<number>(150);
  const [fadeInSec, setFadeInSec] = useState<number>(0);
  const [fadeOutSec, setFadeOutSec] = useState<number>(0);

  // Scene Selection & Scene-Specific Edits state
  const [sceneEdits, setSceneEdits] = useState<SceneEditRule[]>([]);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [applyVisualsToSceneOnly, setApplyVisualsToSceneOnly] = useState(false);

  // Document state
  const [docPages, setDocPages] = useState<LoadedDocumentPage[]>([]);
  const [activePageNum, setActivePageNum] = useState<number>(1);
  const [deletedPages, setDeletedPages] = useState<Set<number>>(new Set());
  const [isTextDoc, setIsTextDoc] = useState(false);
  const [isPdfDoc, setIsPdfDoc] = useState(false);
  const [docTextContent, setDocTextContent] = useState('');
  const [docExportFormat, setDocExportFormat] = useState<'pdf' | 'txt' | 'png'>('pdf');

  // Visual Editing State (Photo, Video, Document)
  const [manualCrop, setManualCrop] = useState<ManualCropRect>(DEFAULT_MANUAL_CROP);
  const [rotation, setRotation] = useState<number>(0);
  const [filterType, setFilterType] = useState<FilterPreset>('normal');
  const [brightness, setBrightness] = useState<number>(100);
  const [contrast, setContrast] = useState<number>(100);
  const [saturation, setSaturation] = useState<number>(100);
  const [blurVal, setBlurVal] = useState<number>(0);
  const [markupColor, setMarkupColor] = useState<string>('#ef4444');
  const [brushSize, setBrushSize] = useState<number>(10);
  const [markupStrokes, setMarkupStrokes] = useState<MarkupStroke[]>([]);
  const [effectStrokes, setEffectStrokes] = useState<EffectStroke[]>([]);
  const [textOverlay, setTextOverlay] = useState<TextOverlay>({
    text: '',
    x: 0.5,
    y: 0.85,
    color: '#ffffff',
    size: 34,
  });
  const [stickers, setStickers] = useState<StickerOverlay[]>([]);

  // Interaction / Dragging state
  const [draggingTarget, setDraggingTarget] = useState<
    | { kind: 'text' }
    | { kind: 'sticker'; id: string }
    | { kind: 'markup' }
    | { kind: 'pixelate' }
    | { kind: 'remover' }
    | null
  >(null);

  const cropDragRef = useRef<{
    mode: CropDragMode;
    startX: number;
    startY: number;
    initCrop: ManualCropRect;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const mediaSrcConnectedRef = useRef<HTMLMediaElement | null>(null);

  // Reset all state on new file
  useEffect(() => {
    setErrorMsg('');
    setProcessing(false);
    setExportProgress(0);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setTrimStart(0);
    setTrimEnd(0);
    setCutRanges([]);
    setMuteAll(false);
    setMuteRanges([]);
    setSoundRanges([]);
    setVolumePct(100);
    setFadeInSec(0);
    setFadeOutSec(0);
    setSceneEdits([]);
    setSelectedSceneId(null);
    setApplyVisualsToSceneOnly(false);
    setManualCrop(DEFAULT_MANUAL_CROP);
    setRotation(0);
    setFilterType('normal');
    setBrightness(100);
    setContrast(100);
    setSaturation(100);
    setBlurVal(0);
    setMarkupStrokes([]);
    setEffectStrokes([]);
    setTextOverlay({ text: '', x: 0.5, y: 0.85, color: '#ffffff', size: 34 });
    setStickers([]);
    setDocPages([]);
    setActivePageNum(1);
    setDeletedPages(new Set());
    setWaveformPeaks([]);

    if (!file) return;
    const detected = detectEditorMediaKind(file);
    if (detected === 'audio') setTool('cut');
    else if (detected === 'video') setTool('cut');
    else if (detected === 'document') setTool('crop');
    else setTool('crop');
  }, [file]);

  // Load media asset based on kind
  useEffect(() => {
    if (!file) {
      setImageEl(null);
      setMediaUrl(null);
      return;
    }

    let cancelled = false;
    let objUrl: string | null = null;
    setLoadingMedia(true);

    if (mediaKind === 'photo') {
      objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        if (!cancelled) {
          setImageEl(img);
          setLoadingMedia(false);
        }
      };
      img.onerror = () => {
        if (!cancelled) {
          setImageEl(null);
          setLoadingMedia(false);
          setErrorMsg(lang === 'hi' ? 'फोटो लोड नहीं हो सकी।' : 'Could not load image.');
        }
      };
      img.src = objUrl;
    } else if (mediaKind === 'video' || mediaKind === 'audio') {
      objUrl = URL.createObjectURL(file);
      setMediaUrl(objUrl);
      if (mediaKind === 'audio') {
        extractAudioWaveform(file, 100)
          .then(({ peaks, duration: d }) => {
            if (cancelled) return;
            setWaveformPeaks(peaks);
            if (d > 0) {
              setDuration(d);
              setTrimEnd(d);
              setRangeMarkEnd(Math.min(d, Math.max(1, Number((d * 0.35).toFixed(1)))));
            }
          })
          .finally(() => {
            if (!cancelled) setLoadingMedia(false);
          });
      } else {
        setLoadingMedia(false);
      }
    } else if (mediaKind === 'document') {
      loadDocumentPages(file, 20)
        .then((res) => {
          if (cancelled) return;
          setDocPages(res.pages);
          setActivePageNum(res.pages[0]?.pageNumber || 1);
          setIsTextDoc(res.isTextDoc);
          setIsPdfDoc(res.isPdf);
          setDocTextContent(res.textContent);
          setDocExportFormat(res.isTextDoc ? 'txt' : 'pdf');
        })
        .catch(() => {
          if (!cancelled) {
            setErrorMsg(lang === 'hi' ? 'दस्तावेज़ लोड नहीं हो सका।' : 'Could not load document.');
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingMedia(false);
        });
    }

    return () => {
      cancelled = true;
      if (objUrl) URL.revokeObjectURL(objUrl);
      if (audioCtxRef.current && mediaSrcConnectedRef.current) {
        mediaSrcConnectedRef.current = null;
      }
    };
  }, [file, mediaKind, lang]);

  // Refresh text document visual page when user edits text directly
  useEffect(() => {
    if (mediaKind !== 'document' || !file) return;
    if (!isTextDoc && !isPdfDoc && docPages.length > 0 && docTextContent) {
      const sheet = renderGenericDocumentCardCanvas(
        file.name,
        file.type || 'Document',
        `${(file.size / 1024).toFixed(1)} KB`,
        docTextContent,
      );
      setDocPages([{ pageNumber: 1, canvas: sheet }]);
    } else if (isTextDoc && file) {
      const c = renderTextDocumentPageCanvas(file.name, docTextContent);
      setDocPages([{ pageNumber: 1, canvas: c }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docTextContent, isTextDoc]);

  const activeScene = useMemo(
    () => (selectedSceneId ? sceneEdits.find((s) => s.id === selectedSceneId) || null : null),
    [sceneEdits, selectedSceneId],
  );

  // Sync slider UI when switching selected scene or current time
  const activeTimeScope = useMemo(() => {
    if (!applyVisualsToSceneOnly || !activeScene) return {};
    return { startTime: activeScene.start, endTime: activeScene.end };
  }, [applyVisualsToSceneOnly, activeScene]);

  const getVisualSource = useCallback((): { source: CanvasImageSource | null; w: number; h: number } => {
    if (mediaKind === 'photo' && imageEl) {
      return { source: imageEl, w: imageEl.naturalWidth || 800, h: imageEl.naturalHeight || 600 };
    }
    if (mediaKind === 'video' && videoRef.current && videoRef.current.videoWidth > 0) {
      return { source: videoRef.current, w: videoRef.current.videoWidth, h: videoRef.current.videoHeight };
    }
    if (mediaKind === 'document') {
      const p = docPages.find((pg) => pg.pageNumber === activePageNum) || docPages[0];
      if (p) return { source: p.canvas, w: p.canvas.width, h: p.canvas.height };
    }
    return { source: null, w: 0, h: 0 };
  }, [mediaKind, imageEl, docPages, activePageNum]);

  const drawPreviewCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { source, w, h } = getVisualSource();
    if (!source || !w || !h) return;
    if (!offscreenRef.current) offscreenRef.current = document.createElement('canvas');

    // When in Manual Crop mode, show FULL uncropped frame so user can drag crop handles freely!
    const applyCropNow = tool !== 'crop';

    renderCompositeFrame({
      source,
      sourceW: w,
      sourceH: h,
      targetCanvas: canvas,
      offscreenCanvas: offscreenRef.current,
      maxDim: 1120,
      rotation,
      crop: manualCrop,
      filterType,
      brightness,
      contrast,
      saturation,
      blurVal,
      effectStrokes,
      markupStrokes,
      stickers,
      textOverlay,
      sceneEdits,
      currentTime: mediaKind === 'video' ? currentTime : undefined,
      currentPage: mediaKind === 'document' ? activePageNum : undefined,
      applyCrop: applyCropNow,
    });
  }, [
    getVisualSource,
    tool,
    rotation,
    manualCrop,
    filterType,
    brightness,
    contrast,
    saturation,
    blurVal,
    effectStrokes,
    markupStrokes,
    stickers,
    textOverlay,
    sceneEdits,
    mediaKind,
    currentTime,
    activePageNum,
  ]);

  useEffect(() => {
    drawPreviewCanvas();
  }, [drawPreviewCanvas]);

  // Connect AudioContext GainNode for live Mute/Volume/Boost preview
  const ensureAudioGainGraph = useCallback((el: HTMLMediaElement) => {
    if (mediaSrcConnectedRef.current === el && gainNodeRef.current) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      if (!audioCtxRef.current) audioCtxRef.current = new AudioCtx();
      const ctx = audioCtxRef.current;
      const src = ctx.createMediaElementSource(el);
      const gain = ctx.createGain();
      src.connect(gain);
      gain.connect(ctx.destination);
      gainNodeRef.current = gain;
      mediaSrcConnectedRef.current = el;
    } catch {
      // Fallback: el.volume handles 0..1 clamping if MediaElementSource already attached
    }
  }, []);

  // Playback loop: skips cutRanges, applies selective mute/sound gain, redraws video frames
  useEffect(() => {
    const el: HTMLMediaElement | null = mediaKind === 'video' ? videoRef.current : mediaKind === 'audio' ? audioRef.current : null;
    if (!el) return;

    const effEnd = trimEnd > 0 ? trimEnd : duration;
    let rafId = 0;

    const syncAtTime = (t: number) => {
      const gain = computeGainAtTime(
        t,
        trimStart,
        effEnd,
        volumePct,
        muteAll,
        muteRanges,
        soundRanges,
        fadeInSec,
        fadeOutSec,
        sceneEdits,
      );
      if (gainNodeRef.current && audioCtxRef.current) {
        gainNodeRef.current.gain.setValueAtTime(gain, audioCtxRef.current.currentTime);
        el.muted = gain <= 0.001;
      } else {
        el.muted = gain <= 0.001;
        el.volume = Math.max(0, Math.min(1, gain));
      }
      if (mediaKind === 'video') drawPreviewCanvas();
    };

    if (!isPlaying) {
      syncAtTime(currentTime);
      return;
    }

    const tick = () => {
      const t = el.currentTime;
      // Skip cut ranges seamlessly during playback
      for (const cut of cutRanges) {
        const cStart = Math.min(cut.start, cut.end);
        const cEnd = Math.max(cut.start, cut.end);
        if (t >= cStart && t < cEnd - 0.04) {
          el.currentTime = Math.min(effEnd, cEnd + 0.02);
          break;
        }
      }
      if (effEnd > 0 && el.currentTime >= effEnd - 0.04) {
        el.pause();
        el.currentTime = trimStart;
        setCurrentTime(trimStart);
        setIsPlaying(false);
        return;
      }
      setCurrentTime(el.currentTime);
      syncAtTime(el.currentTime);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    isPlaying,
    mediaKind,
    duration,
    trimStart,
    trimEnd,
    cutRanges,
    muteAll,
    muteRanges,
    soundRanges,
    volumePct,
    fadeInSec,
    fadeOutSec,
    sceneEdits,
    currentTime,
    drawPreviewCanvas,
  ]);

  const togglePlayback = async () => {
    const el: HTMLMediaElement | null = mediaKind === 'video' ? videoRef.current : mediaKind === 'audio' ? audioRef.current : null;
    if (!el) return;
    ensureAudioGainGraph(el);
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume().catch(() => {});
    }
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
    } else {
      const effEnd = trimEnd > 0 ? trimEnd : duration;
      if (el.currentTime < trimStart || el.currentTime >= effEnd - 0.05) {
        el.currentTime = trimStart;
      }
      await el.play().catch(() => {});
      setIsPlaying(true);
    }
  };

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(duration || 0, sec));
    setCurrentTime(clamped);
    const el: HTMLMediaElement | null = mediaKind === 'video' ? videoRef.current : mediaKind === 'audio' ? audioRef.current : null;
    if (el) {
      el.currentTime = clamped;
    }
  };

  // Manual Crop Box Dragging
  const handleCropPointerDown = (mode: CropDragMode, e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    cropDragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      initCrop: { ...manualCrop },
    };
  };

  const handleCropPointerMove = (e: React.PointerEvent) => {
    const drag = cropDragRef.current;
    const stage = cropStageRef.current;
    if (!drag || !stage) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;
    const c = drag.initCrop;
    const minSpan = 0.08;
    let next: ManualCropRect = { ...c };

    if (drag.mode === 'move') {
      next.x = Math.max(0, Math.min(1 - c.w, c.x + dx));
      next.y = Math.max(0, Math.min(1 - c.h, c.y + dy));
    } else {
      if (drag.mode.includes('w')) {
        const newX = Math.max(0, Math.min(c.x + c.w - minSpan, c.x + dx));
        next.w = c.w + (c.x - newX);
        next.x = newX;
      }
      if (drag.mode.includes('e')) {
        next.w = Math.max(minSpan, Math.min(1 - c.x, c.w + dx));
      }
      if (drag.mode.includes('n')) {
        const newY = Math.max(0, Math.min(c.y + c.h - minSpan, c.y + dy));
        next.h = c.h + (c.y - newY);
        next.y = newY;
      }
      if (drag.mode.includes('s')) {
        next.h = Math.max(minSpan, Math.min(1 - c.y, c.h + dy));
      }
    }
    setManualCrop(clampCropRect(next));
  };

  const handleCropPointerUp = () => {
    cropDragRef.current = null;
  };

  // Canvas Drawing / Sticker / Text Dragging
  const getPointerNorm = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0.5, y: 0.5 };
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool === 'crop') return;
    const pt = getPointerNorm(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    const pageScope = mediaKind === 'document' ? activePageNum : undefined;

    if (tool === 'markup') {
      setMarkupStrokes((prev) => [
        ...prev,
        { color: markupColor, size: brushSize, points: [pt], page: pageScope, ...activeTimeScope },
      ]);
      setDraggingTarget({ kind: 'markup' });
      return;
    }
    if (tool === 'pixelate') {
      setEffectStrokes((prev) => [
        ...prev,
        { mode: 'pixelate', size: brushSize, points: [pt], page: pageScope, ...activeTimeScope },
      ]);
      setDraggingTarget({ kind: 'pixelate' });
      return;
    }
    if (tool === 'remover') {
      setEffectStrokes((prev) => [
        ...prev,
        { mode: 'remover', size: brushSize, points: [pt], page: pageScope, ...activeTimeScope },
      ]);
      setDraggingTarget({ kind: 'remover' });
      return;
    }
    if (tool === 'text' && textOverlay.text.trim()) {
      setTextOverlay((prev) => ({ ...prev, x: pt.x, y: pt.y, page: pageScope, ...activeTimeScope }));
      setDraggingTarget({ kind: 'text' });
      return;
    }
    if (tool === 'stickers' && stickers.length > 0) {
      let bestId = stickers[stickers.length - 1].id;
      let bestDist = Infinity;
      for (const s of stickers) {
        const d = Math.hypot(s.x - pt.x, s.y - pt.y);
        if (d < bestDist) {
          bestDist = d;
          bestId = s.id;
        }
      }
      setStickers((prev) => prev.map((s) => (s.id === bestId ? { ...s, x: pt.x, y: pt.y } : s)));
      setDraggingTarget({ kind: 'sticker', id: bestId });
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingTarget) return;
    const pt = getPointerNorm(e);
    if (draggingTarget.kind === 'markup') {
      setMarkupStrokes((prev) => {
        if (prev.length === 0) return prev;
        const next = [...prev];
        const last = next[next.length - 1];
        next[next.length - 1] = { ...last, points: [...last.points, pt] };
        return next;
      });
    } else if (draggingTarget.kind === 'pixelate' || draggingTarget.kind === 'remover') {
      setEffectStrokes((prev) => {
        if (prev.length === 0) return prev;
        const next = [...prev];
        const last = next[next.length - 1];
        next[next.length - 1] = { ...last, points: [...last.points, pt] };
        return next;
      });
    } else if (draggingTarget.kind === 'text') {
      setTextOverlay((prev) => ({ ...prev, x: pt.x, y: pt.y }));
    } else if (draggingTarget.kind === 'sticker') {
      const id = draggingTarget.id;
      setStickers((prev) => prev.map((s) => (s.id === id ? { ...s, x: pt.x, y: pt.y } : s)));
    }
  };

  const handleCanvasPointerUp = () => setDraggingTarget(null);

  const handleAddSticker = (emoji: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const offset = ((stickers.length % 5) - 2) * 0.08;
    setStickers((prev) => [
      ...prev,
      {
        id,
        emoji,
        x: Math.max(0.15, Math.min(0.85, 0.5 + offset)),
        y: 0.45,
        size: 42,
        page: mediaKind === 'document' ? activePageNum : undefined,
        ...activeTimeScope,
      },
    ]);
  };

  // Timeline helpers for Cut, Mute, Sound & Scene edits
  const normalizedMarkRange = useMemo(() => {
    const maxD = Math.max(0.5, duration || 10);
    const a = Math.max(0, Math.min(rangeMarkStart, maxD));
    const b = Math.max(a + 0.1, Math.min(rangeMarkEnd, maxD));
    return { start: Number(a.toFixed(2)), end: Number(b.toFixed(2)) };
  }, [rangeMarkStart, rangeMarkEnd, duration]);

  const addCutRange = () => {
    const { start, end } = normalizedMarkRange;
    if (end - start < 0.1) return;
    setCutRanges((prev) => [...prev, { id: `cut-${Date.now()}`, start, end }]);
  };

  const addMuteRange = () => {
    const { start, end } = normalizedMarkRange;
    if (end - start < 0.1) return;
    setMuteRanges((prev) => [...prev, { id: `mute-${Date.now()}`, start, end }]);
  };

  const addSoundRange = () => {
    const { start, end } = normalizedMarkRange;
    if (end - start < 0.1) return;
    setSoundRanges((prev) => [...prev, { id: `snd-${Date.now()}`, start, end, gain: rangeGainPct / 100 }]);
  };

  const addSceneRule = () => {
    const { start, end } = normalizedMarkRange;
    if (end - start < 0.1) return;
    const id = `scn-${Date.now()}`;
    const newRule: SceneEditRule = {
      id,
      start,
      end,
      label: `${formatTimeSec(start)} – ${formatTimeSec(end)}`,
      filterType,
      brightness,
      contrast,
      saturation,
      blurVal,
      mute: false,
      volumePct: 100,
    };
    setSceneEdits((prev) => [...prev, newRule]);
    setSelectedSceneId(id);
    setApplyVisualsToSceneOnly(true);
  };

  const updateSelectedScene = (patch: Partial<SceneEditRule>) => {
    if (!selectedSceneId) return;
    setSceneEdits((prev) => prev.map((s) => (s.id === selectedSceneId ? { ...s, ...patch } : s)));
  };

  // Export & Save final file across ALL 4 media kinds
  const handleApply = async () => {
    if (!file) return;
    setProcessing(true);
    setExportProgress(5);
    setErrorMsg('');

    try {
      if (isPlaying) {
        await togglePlayback();
      }

      if (mediaKind === 'photo') {
        if (!imageEl) {
          onSave(file);
          return;
        }
        const exportCanvas = document.createElement('canvas');
        renderCompositeFrame({
          source: imageEl,
          sourceW: imageEl.naturalWidth || 800,
          sourceH: imageEl.naturalHeight || 600,
          targetCanvas: exportCanvas,
          maxDim: 1600,
          rotation,
          crop: manualCrop,
          filterType,
          brightness,
          contrast,
          saturation,
          blurVal,
          effectStrokes,
          markupStrokes,
          stickers,
          textOverlay,
          applyCrop: true,
        });
        const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        const blob = await new Promise<Blob | null>((res) => exportCanvas.toBlob(res, outMime, 0.92));
        if (blob) {
          const editedName = file.name
            ? file.name.replace(/\.[^.]+$/, outMime === 'image/png' ? '.png' : '.jpg')
            : 'edited.jpg';
          onSave(new File([blob], editedName, { type: outMime }));
        } else {
          onSave(file);
        }
        return;
      }

      if (mediaKind === 'audio') {
        const edited = await exportEditedAudio({
          file,
          trimStart,
          trimEnd: trimEnd > 0 ? trimEnd : duration,
          cutRanges,
          muteAll,
          muteRanges,
          soundRanges,
          sceneEdits,
          volumePct,
          fadeInSec,
          fadeOutSec,
          onProgress: setExportProgress,
        });
        onSave(edited);
        return;
      }

      if (mediaKind === 'video') {
        const edited = await exportEditedVideo({
          file,
          duration: duration || videoRef.current?.duration || 1,
          trimStart,
          trimEnd: trimEnd > 0 ? trimEnd : duration || videoRef.current?.duration || 1,
          cutRanges,
          muteAll,
          muteRanges,
          soundRanges,
          sceneEdits,
          volumePct,
          fadeInSec,
          fadeOutSec,
          rotation,
          crop: manualCrop,
          filterType,
          brightness,
          contrast,
          saturation,
          blurVal,
          effectStrokes,
          markupStrokes,
          stickers,
          textOverlay,
          onProgress: setExportProgress,
        });
        onSave(edited);
        return;
      }

      if (mediaKind === 'document') {
        const edited = await exportEditedDocument({
          file,
          pages: docPages,
          deletedPages,
          exportFormat: docExportFormat,
          textContent: docTextContent,
          rotation,
          crop: manualCrop,
          filterType,
          brightness,
          contrast,
          saturation,
          blurVal,
          effectStrokes,
          markupStrokes,
          stickers,
          textOverlay,
          onProgress: setExportProgress,
        });
        onSave(edited);
        return;
      }

      onSave(file);
    } catch (err) {
      console.error('Media export error:', err);
      setErrorMsg(
        lang === 'hi'
          ? 'फ़ाइल संपादन के दौरान समस्या आई, कृपया दोबारा प्रयास करें।'
          : 'Could not export edited file. Please try again.',
      );
    } finally {
      setProcessing(false);
    }
  };

  if (!file) return null;

  // ALL tools stay together & accessible on every file type
  const tools: { id: EditorTool; label: string; icon: React.ReactNode }[] = [
    { id: 'cut', label: lang === 'hi' ? 'कट / ट्रिम' : 'Cut / Trim', icon: <Scissors className="w-4 h-4" /> },
    { id: 'sound', label: lang === 'hi' ? 'म्यूट / साउंड' : 'Mute / Sound', icon: muteAll ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" /> },
    { id: 'scene', label: lang === 'hi' ? 'सीन चुनें' : 'Scene Edit', icon: <Layers className="w-4 h-4" /> },
    { id: 'crop', label: lang === 'hi' ? 'मैन्युअल क्रॉप' : 'Manual Crop', icon: <Crop className="w-4 h-4" /> },
    { id: 'filter', label: lang === 'hi' ? 'फिल्टर' : 'Filter', icon: <Filter className="w-4 h-4" /> },
    { id: 'markup', label: lang === 'hi' ? 'मार्कअप' : 'Markup', icon: <Palette className="w-4 h-4" /> },
    { id: 'text', label: lang === 'hi' ? 'टेक्स्ट' : 'Text', icon: <TextIcon className="w-4 h-4" /> },
    { id: 'pixelate', label: lang === 'hi' ? 'पिक्सेलेट' : 'Pixelate', icon: <Grid3x3 className="w-4 h-4" /> },
    { id: 'retouch', label: lang === 'hi' ? 'रीटच' : 'Retouch', icon: <Sparkles className="w-4 h-4" /> },
    { id: 'stickers', label: lang === 'hi' ? 'स्टिकर' : 'Stickers', icon: <Sticker className="w-4 h-4" /> },
    { id: 'remover', label: lang === 'hi' ? 'रिमूवर' : 'Remover', icon: <Eraser className="w-4 h-4" /> },
    { id: 'blur', label: lang === 'hi' ? 'ब्लर' : 'Blur', icon: <Droplet className="w-4 h-4" /> },
  ];

  const isTimeBased = mediaKind === 'audio' || mediaKind === 'video';
  const keptSegments = isTimeBased ? computeKeptSegments(duration || 1, trimStart, trimEnd, cutRanges) : [];
  const totalKeptDuration = keptSegments.reduce((s, r) => s + (r.end - r.start), 0);
  const currentGain = isTimeBased
    ? computeGainAtTime(
        currentTime,
        trimStart,
        trimEnd > 0 ? trimEnd : duration,
        volumePct,
        muteAll,
        muteRanges,
        soundRanges,
        fadeInSec,
        fadeOutSec,
        sceneEdits,
      )
    : 1;
  const activeTimeScene = isTimeBased ? getActiveSceneRule(currentTime, sceneEdits) : null;

  const headerIcon =
    mediaKind === 'video' ? (
      <Film className="w-5 h-5 text-emerald-400 shrink-0" />
    ) : mediaKind === 'audio' ? (
      <Music className="w-5 h-5 text-emerald-400 shrink-0" />
    ) : mediaKind === 'document' ? (
      <FileText className="w-5 h-5 text-emerald-400 shrink-0" />
    ) : (
      <Sparkles className="w-5 h-5 text-emerald-400 shrink-0" />
    );

  const headerTitle =
    mediaKind === 'video'
      ? lang === 'hi'
        ? 'वीडियो एवं साउंड संपादक'
        : 'Video & Sound Editor'
      : mediaKind === 'audio'
        ? lang === 'hi'
          ? 'ऑडियो कट, म्यूट एवं साउंड संपादक'
          : 'Audio Cut, Mute & Sound Editor'
        : mediaKind === 'document'
          ? lang === 'hi'
            ? 'दस्तावेज़ संपादक'
            : 'Document Editor'
          : lang === 'hi'
            ? 'फोटो संपादक'
            : 'Photo Editor';

  const hasVisualCanvas = mediaKind === 'photo' || mediaKind === 'video' || (mediaKind === 'document' && docPages.length > 0);

  return (
    <div
      data-no-swipe="true"
      role="dialog"
      className="fixed inset-0 z-[120] bg-black/90 backdrop-blur-md flex items-center justify-center p-1.5 sm:p-4"
    >
      <div className="w-full max-w-5xl rounded-3xl bg-[#16191D] border border-[#2C333B] overflow-hidden shadow-2xl flex flex-col max-h-[96vh]">
        {/* Header */}
        <div className="px-4 py-2.5 border-b border-[#2C333B] flex items-center justify-between gap-2 bg-[#121519]">
          <div className="flex items-center gap-2 min-w-0">
            {headerIcon}
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-white truncate">{headerTitle}</h3>
              <p className="text-[11px] text-slate-400 truncate">{file.name}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isTimeBased && duration > 0 && (
              <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-950/60 border border-emerald-700/40 text-[11px] font-mono text-emerald-300">
                {lang === 'hi' ? 'कुल आउटपुट:' : 'Out:'} {formatTimeSec(totalKeptDuration)} / {formatTimeSec(duration)}
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              className="keep-color p-2 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Hidden Media Decoders for Live Video/Audio Preview */}
        {mediaKind === 'video' && mediaUrl && (
          <video
            ref={videoRef}
            src={mediaUrl}
            playsInline
            preload="auto"
            className="hidden"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration || 0;
              setDuration(d);
              setTrimEnd(d);
              setRangeMarkEnd(Math.min(d, Math.max(1, Number((d * 0.35).toFixed(1)))));
              e.currentTarget.currentTime = 0.01;
            }}
            onSeeked={() => drawPreviewCanvas()}
          />
        )}
        {mediaKind === 'audio' && mediaUrl && (
          <audio
            ref={audioRef}
            src={mediaUrl}
            preload="auto"
            className="hidden"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration || 0;
              if (d > 0) {
                setDuration(d);
                setTrimEnd(d);
                setRangeMarkEnd(Math.min(d, Math.max(1, Number((d * 0.35).toFixed(1)))));
              }
            }}
          />
        )}

        {/* Main Preview Stage */}
        <div className="flex-1 bg-[#0B0D10] flex flex-col items-center justify-center p-2.5 sm:p-4 relative overflow-y-auto min-h-[210px]">
          {loadingMedia ? (
            <div className="text-xs text-slate-300 py-10">
              {lang === 'hi' ? 'फ़ाइल तैयार की जा रही है...' : 'Loading media...'}
            </div>
          ) : mediaKind === 'audio' ? (
            /* Audio Interactive Waveform Stage */
            <div className="w-full max-w-2xl rounded-2xl bg-[#13171D] border border-[#293038] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void togglePlayback()}
                    className="w-11 h-11 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center shadow-lg cursor-pointer shrink-0"
                  >
                    {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
                  </button>
                  <div>
                    <div className="text-xs font-bold text-white">
                      {formatTimeSec(currentTime)} / {formatTimeSec(duration)}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {currentGain <= 0.001
                        ? lang === 'hi'
                          ? '🔇 इस स्थान पर म्यूट है'
                          : '🔇 Muted at current spot'
                        : `${lang === 'hi' ? 'साउंड' : 'Volume'}: ${Math.round(currentGain * 100)}%`}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMuteAll((m) => !m)}
                  className={`keep-color inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    muteAll ? 'bg-red-600 text-white' : 'bg-white/10 text-slate-200 hover:bg-white/15'
                  }`}
                >
                  {muteAll ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  <span>{muteAll ? (lang === 'hi' ? 'म्यूट चालू' : 'Muted') : (lang === 'hi' ? 'म्यूट करें' : 'Mute')}</span>
                </button>
              </div>

              {/* Clickable Waveform with Cut (Red) & Mute (Amber) & Scene (Emerald) Overlays */}
              <div
                className="relative h-24 w-full rounded-xl bg-[#0A0D12] border border-[#242A32] overflow-hidden cursor-pointer select-none flex items-end gap-[2px] px-1 py-2"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  seekTo(ratio * (duration || 1));
                }}
              >
                {/* Trim Left / Right shaded exclusions */}
                {duration > 0 && trimStart > 0 && (
                  <div
                    className="absolute inset-y-0 left-0 bg-black/70 border-r-2 border-emerald-400 pointer-events-none"
                    style={{ width: `${(trimStart / duration) * 100}%` }}
                  />
                )}
                {duration > 0 && trimEnd > 0 && trimEnd < duration && (
                  <div
                    className="absolute inset-y-0 right-0 bg-black/70 border-l-2 border-emerald-400 pointer-events-none"
                    style={{ width: `${((duration - trimEnd) / duration) * 100}%` }}
                  />
                )}
                {/* Cut Ranges (Red) */}
                {duration > 0 &&
                  cutRanges.map((cr) => (
                    <div
                      key={cr.id}
                      className="absolute inset-y-0 bg-red-600/35 border-x border-red-500 pointer-events-none"
                      style={{
                        left: `${(Math.min(cr.start, cr.end) / duration) * 100}%`,
                        width: `${(Math.abs(cr.end - cr.start) / duration) * 100}%`,
                      }}
                    />
                  ))}
                {/* Selective Mute Ranges (Amber) */}
                {duration > 0 &&
                  muteRanges.map((mr) => (
                    <div
                      key={mr.id}
                      className="absolute bottom-0 h-1/2 bg-amber-500/40 border-x border-amber-400 pointer-events-none"
                      style={{
                        left: `${(Math.min(mr.start, mr.end) / duration) * 100}%`,
                        width: `${(Math.abs(mr.end - mr.start) / duration) * 100}%`,
                      }}
                    />
                  ))}
                {/* Selected Range Highlight Box */}
                {duration > 0 && (
                  <div
                    className="absolute inset-y-0 bg-sky-500/20 border-x-2 border-sky-400 pointer-events-none"
                    style={{
                      left: `${(normalizedMarkRange.start / duration) * 100}%`,
                      width: `${((normalizedMarkRange.end - normalizedMarkRange.start) / duration) * 100}%`,
                    }}
                  />
                )}

                {/* Waveform Bars */}
                {(waveformPeaks.length > 0 ? waveformPeaks : Array(80).fill(0.4)).map((pk, idx, arr) => {
                  const barSec = (idx / arr.length) * (duration || 1);
                  const passed = barSec <= currentTime;
                  return (
                    <div
                      key={idx}
                      className={`flex-1 rounded-full transition-colors ${passed ? 'bg-emerald-400' : 'bg-slate-600'}`}
                      style={{ height: `${Math.max(10, Math.round(pk * 100))}%` }}
                    />
                  );
                })}

                {/* Playhead */}
                {duration > 0 && (
                  <div
                    className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_#fff] pointer-events-none"
                    style={{ left: `${(currentTime / duration) * 100}%` }}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <span>
                  <span className="inline-block w-2.5 h-2.5 rounded-sm bg-red-500/70 mr-1 align-middle" />
                  {lang === 'hi' ? 'कट हिस्सा' : 'Cut Out'}
                </span>
                <span>
                  <span className="inline-block w-2.5 h-2.5 rounded-sm bg-amber-500/70 mr-1 align-middle" />
                  {lang === 'hi' ? 'म्यूट हिस्सा' : 'Muted Spot'}
                </span>
                <span>
                  <span className="inline-block w-2.5 h-2.5 rounded-sm bg-sky-400/70 mr-1 align-middle" />
                  {lang === 'hi' ? 'चुना हुआ हिस्सा' : 'Active Selection'}
                </span>
              </div>
            </div>
          ) : (
            /* Visual Canvas Stage (Photo, Video & Document Pages) */
            <div className="flex flex-col items-center gap-2.5 w-full">
              {/* Text Document Inline Editor Toggle / Panel */}
              {mediaKind === 'document' && isTextDoc && (
                <div className="w-full max-w-2xl">
                  <textarea
                    rows={5}
                    value={docTextContent}
                    onChange={(e) => setDocTextContent(e.target.value)}
                    placeholder={lang === 'hi' ? 'दस्तावेज़ का पाठ यहाँ संपादित करें...' : 'Edit document text here...'}
                    className="w-full p-3 rounded-xl bg-[#14171C] border border-[#2D3540] text-xs font-mono text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              )}

              {/* Document Multi-page Switcher */}
              {mediaKind === 'document' && docPages.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto max-w-full px-2 py-1">
                  {docPages.map((pg) => {
                    const isDeleted = deletedPages.has(pg.pageNumber);
                    const isActive = activePageNum === pg.pageNumber;
                    return (
                      <button
                        key={pg.pageNumber}
                        type="button"
                        onClick={() => setActivePageNum(pg.pageNumber)}
                        className={`keep-color px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer border ${
                          isDeleted
                            ? 'bg-red-950/60 border-red-600/60 text-red-300 line-through'
                            : isActive
                              ? 'bg-emerald-600 border-emerald-400 text-white'
                              : 'bg-white/5 border-white/10 text-slate-300'
                        }`}
                      >
                        {lang === 'hi' ? `पृष्ठ ${pg.pageNumber}` : `Pg ${pg.pageNumber}`}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Interactive Canvas + Manual Crop Overlay */}
              {hasVisualCanvas && (
                <div
                  ref={cropStageRef}
                  className="relative inline-flex items-center justify-center max-w-full max-h-[42vh] rounded-xl overflow-hidden shadow-xl select-none bg-black/50"
                >
                  <canvas
                    ref={canvasRef}
                    onPointerDown={handleCanvasPointerDown}
                    onPointerMove={handleCanvasPointerMove}
                    onPointerUp={handleCanvasPointerUp}
                    onPointerCancel={handleCanvasPointerUp}
                    className={`max-h-[42vh] max-w-full block touch-none ${
                      tool === 'crop' ? 'cursor-default' : 'cursor-crosshair'
                    }`}
                  />

                  {/* Manual Free-Form Crop Box Overlay (NO section presets!) */}
                  {tool === 'crop' && (
                    <div className="absolute inset-0 pointer-events-none">
                      {/* Darkened outer mask around manual crop box */}
                      <div
                        className="absolute inset-x-0 top-0 bg-black/55"
                        style={{ height: `${manualCrop.y * 100}%` }}
                      />
                      <div
                        className="absolute inset-x-0 bottom-0 bg-black/55"
                        style={{ height: `${Math.max(0, (1 - (manualCrop.y + manualCrop.h)) * 100)}%` }}
                      />
                      <div
                        className="absolute left-0 bg-black/55"
                        style={{
                          top: `${manualCrop.y * 100}%`,
                          height: `${manualCrop.h * 100}%`,
                          width: `${manualCrop.x * 100}%`,
                        }}
                      />
                      <div
                        className="absolute right-0 bg-black/55"
                        style={{
                          top: `${manualCrop.y * 100}%`,
                          height: `${manualCrop.h * 100}%`,
                          width: `${Math.max(0, (1 - (manualCrop.x + manualCrop.w)) * 100)}%`,
                        }}
                      />

                      {/* Draggable Crop Box */}
                      <div
                        onPointerDown={(e) => handleCropPointerDown('move', e)}
                        onPointerMove={handleCropPointerMove}
                        onPointerUp={handleCropPointerUp}
                        onPointerCancel={handleCropPointerUp}
                        className="absolute border-2 border-emerald-400 pointer-events-auto cursor-move touch-none"
                        style={{
                          left: `${manualCrop.x * 100}%`,
                          top: `${manualCrop.y * 100}%`,
                          width: `${manualCrop.w * 100}%`,
                          height: `${manualCrop.h * 100}%`,
                        }}
                      >
                        {/* Rule of thirds helper grid inside manual crop */}
                        <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none">
                          {Array.from({ length: 9 }).map((_, idx) => (
                            <div key={idx} className="border border-white/25" />
                          ))}
                        </div>

                        {/* 4 Corner Handles */}
                        {(['nw', 'ne', 'sw', 'se'] as CropDragMode[]).map((corner) => (
                          <div
                            key={corner}
                            onPointerDown={(e) => handleCropPointerDown(corner, e)}
                            onPointerMove={handleCropPointerMove}
                            onPointerUp={handleCropPointerUp}
                            className={`absolute w-5 h-5 bg-emerald-400 border-2 border-white rounded-full shadow-md touch-none ${
                              corner === 'nw'
                                ? '-top-2.5 -left-2.5 cursor-nwse-resize'
                                : corner === 'ne'
                                  ? '-top-2.5 -right-2.5 cursor-nesw-resize'
                                  : corner === 'sw'
                                    ? '-bottom-2.5 -left-2.5 cursor-nesw-resize'
                                    : '-bottom-2.5 -right-2.5 cursor-nwse-resize'
                            }`}
                          />
                        ))}

                        {/* 4 Edge Handles */}
                        <div
                          onPointerDown={(e) => handleCropPointerDown('n', e)}
                          onPointerMove={handleCropPointerMove}
                          onPointerUp={handleCropPointerUp}
                          className="absolute -top-1.5 left-1/2 -translate-x-1/2 w-8 h-3 bg-white border border-emerald-600 rounded-full cursor-ns-resize touch-none"
                        />
                        <div
                          onPointerDown={(e) => handleCropPointerDown('s', e)}
                          onPointerMove={handleCropPointerMove}
                          onPointerUp={handleCropPointerUp}
                          className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-8 h-3 bg-white border border-emerald-600 rounded-full cursor-ns-resize touch-none"
                        />
                        <div
                          onPointerDown={(e) => handleCropPointerDown('w', e)}
                          onPointerMove={handleCropPointerMove}
                          onPointerUp={handleCropPointerUp}
                          className="absolute top-1/2 -left-1.5 -translate-y-1/2 w-3 h-8 bg-white border border-emerald-600 rounded-full cursor-ew-resize touch-none"
                        />
                        <div
                          onPointerDown={(e) => handleCropPointerDown('e', e)}
                          onPointerMove={handleCropPointerMove}
                          onPointerUp={handleCropPointerUp}
                          className="absolute top-1/2 -right-1.5 -translate-y-1/2 w-3 h-8 bg-white border border-emerald-600 rounded-full cursor-ew-resize touch-none"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Video Transport Bar & Interactive Timeline */}
              {mediaKind === 'video' && (
                <div className="w-full max-w-2xl rounded-xl bg-[#13171D] border border-[#293038] px-3 py-2 space-y-1.5">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void togglePlayback()}
                      className="w-9 h-9 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center cursor-pointer shrink-0"
                    >
                      {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                    </button>

                    {/* Interactive Scrubber with Cut / Mute / Scene Markers */}
                    <div className="flex-1 space-y-1">
                      <div className="relative h-3 w-full rounded-full bg-[#242B35] overflow-hidden">
                        {duration > 0 &&
                          cutRanges.map((cr) => (
                            <div
                              key={cr.id}
                              className="absolute inset-y-0 bg-red-500/80"
                              style={{
                                left: `${(Math.min(cr.start, cr.end) / duration) * 100}%`,
                                width: `${(Math.abs(cr.end - cr.start) / duration) * 100}%`,
                              }}
                            />
                          ))}
                        {duration > 0 &&
                          muteRanges.map((mr) => (
                            <div
                              key={mr.id}
                              className="absolute inset-y-0 bg-amber-400/85"
                              style={{
                                left: `${(Math.min(mr.start, mr.end) / duration) * 100}%`,
                                width: `${(Math.abs(mr.end - mr.start) / duration) * 100}%`,
                              }}
                            />
                          ))}
                        {duration > 0 && (
                          <div
                            className="absolute inset-y-0 bg-sky-400/45 border-x border-sky-300"
                            style={{
                              left: `${(normalizedMarkRange.start / duration) * 100}%`,
                              width: `${((normalizedMarkRange.end - normalizedMarkRange.start) / duration) * 100}%`,
                            }}
                          />
                        )}
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0.1, duration)}
                        step={0.05}
                        value={currentTime}
                        onChange={(e) => seekTo(Number(e.target.value))}
                        className="w-full accent-emerald-500 cursor-pointer h-2"
                      />
                    </div>

                    <div className="text-[11px] font-mono text-slate-300 shrink-0 text-right">
                      <div>{formatTimeSec(currentTime)}</div>
                      <div className="text-slate-500">{formatTimeSec(duration)}</div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setMuteAll((m) => !m)}
                      className={`keep-color p-2 rounded-lg cursor-pointer shrink-0 ${
                        muteAll ? 'bg-red-600 text-white' : 'bg-white/10 text-slate-200'
                      }`}
                      title={lang === 'hi' ? 'पूरा म्यूट' : 'Mute Video'}
                    >
                      {muteAll ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    </button>
                  </div>

                  {activeTimeScene && (
                    <div className="text-[11px] text-emerald-300 font-semibold">
                      🎬 {lang === 'hi' ? 'सक्रिय सीन एडिट:' : 'Active Scene Edit:'} {activeTimeScene.label}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="mt-2 px-3 py-1.5 rounded-lg bg-red-950/70 border border-red-600 text-xs text-red-200">
              {errorMsg}
            </div>
          )}
        </div>

        {/* All-in-One Tool Tabs Bar */}
        <div
          data-no-swipe="true"
          className="px-3 py-2 bg-[#111418] border-t border-[#2C333B] flex items-center gap-1.5 overflow-x-auto"
        >
          {tools.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTool(t.id)}
              className={`keep-color inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold cursor-pointer shrink-0 transition-colors ${
                tool === t.id
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-white/5 text-slate-300 hover:bg-white/10'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* Active Tool Controls Panel */}
        <div className="p-3.5 bg-[#16191D] border-t border-[#2C333B] space-y-2.5 max-h-[32vh] overflow-y-auto">
          {/* 1. CUT / TRIM / DOCUMENT PAGES */}
          {tool === 'cut' && (
            <div className="space-y-2.5">
              {isTimeBased ? (
                <>
                  <div className="grid grid-cols-2 gap-3 text-xs text-slate-300">
                    <label className="space-y-1">
                      <div className="flex justify-between">
                        <span>{lang === 'hi' ? 'शुरू (Trim Start)' : 'Trim Start'}</span>
                        <span className="font-mono">{formatTimeSec(trimStart)}</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0.1, (trimEnd || duration) - 0.1)}
                        step={0.05}
                        value={trimStart}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setTrimStart(v);
                          seekTo(v);
                        }}
                        className="w-full accent-emerald-500"
                      />
                    </label>
                    <label className="space-y-1">
                      <div className="flex justify-between">
                        <span>{lang === 'hi' ? 'समाप्त (Trim End)' : 'Trim End'}</span>
                        <span className="font-mono">{formatTimeSec(trimEnd || duration)}</span>
                      </div>
                      <input
                        type="range"
                        min={Math.min(duration || 1, trimStart + 0.1)}
                        max={Math.max(0.2, duration)}
                        step={0.05}
                        value={trimEnd || duration}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setTrimEnd(v);
                          seekTo(v);
                        }}
                        className="w-full accent-emerald-500"
                      />
                    </label>
                  </div>

                  {/* Select & Cut Middle/Any Scene Segment */}
                  <div className="p-2.5 rounded-xl bg-black/30 border border-[#2C333B] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-200">
                        {lang === 'hi'
                          ? 'बीच या विशेष हिस्सा चुनकर काटें (Cut Scene / Part):'
                          : 'Select Time Range to Cut Out:'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setRangeMarkStart(Number(currentTime.toFixed(1)))}
                          className="keep-color px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-bold text-sky-300 cursor-pointer"
                        >
                          {lang === 'hi' ? `शुरू = ${formatTimeSec(currentTime)}` : `Set Start (${formatTimeSec(currentTime)})`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setRangeMarkEnd(Number(currentTime.toFixed(1)))}
                          className="keep-color px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-bold text-sky-300 cursor-pointer"
                        >
                          {lang === 'hi' ? `अंत = ${formatTimeSec(currentTime)}` : `Set End (${formatTimeSec(currentTime)})`}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-300">
                      <label className="flex items-center gap-2">
                        <span className="w-14 shrink-0">{formatTimeSec(normalizedMarkRange.start)}</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0.2, duration)}
                          step={0.1}
                          value={rangeMarkStart}
                          onChange={(e) => setRangeMarkStart(Number(e.target.value))}
                          className="flex-1 accent-sky-400"
                        />
                      </label>
                      <label className="flex items-center gap-2">
                        <span className="w-14 shrink-0">{formatTimeSec(normalizedMarkRange.end)}</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0.2, duration)}
                          step={0.1}
                          value={rangeMarkEnd}
                          onChange={(e) => setRangeMarkEnd(Number(e.target.value))}
                          className="flex-1 accent-sky-400"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={addCutRange}
                        className="keep-color inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                        {lang === 'hi'
                          ? `यह हिस्सा काटें (${formatTimeSec(normalizedMarkRange.start)} – ${formatTimeSec(normalizedMarkRange.end)})`
                          : `Cut Out ${formatTimeSec(normalizedMarkRange.start)} – ${formatTimeSec(normalizedMarkRange.end)}`}
                      </button>

                      {cutRanges.map((cr) => (
                        <span
                          key={cr.id}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-red-950/70 border border-red-600/50 text-[11px] font-mono text-red-200"
                        >
                          ✂️ {formatTimeSec(cr.start)}–{formatTimeSec(cr.end)}
                          <button
                            type="button"
                            onClick={() => setCutRanges((prev) => prev.filter((x) => x.id !== cr.id))}
                            className="keep-color text-red-300 hover:text-white cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                </>
              ) : mediaKind === 'document' ? (
                <div className="space-y-2.5 text-xs text-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {lang === 'hi'
                        ? `कुल पृष्ठ: ${docPages.length} (हटाए गए: ${deletedPages.size})`
                        : `Pages: ${docPages.length} (Cut/Removed: ${deletedPages.size})`}
                    </span>
                    {docPages.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeletedPages((prev) => {
                            const next = new Set(prev);
                            if (next.has(activePageNum)) next.delete(activePageNum);
                            else if (next.size < docPages.length - 1) next.add(activePageNum);
                            return next;
                          });
                        }}
                        className={`keep-color inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                          deletedPages.has(activePageNum)
                            ? 'bg-emerald-600 text-white'
                            : 'bg-red-600 text-white'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {deletedPages.has(activePageNum)
                          ? lang === 'hi'
                            ? `पृष्ठ ${activePageNum} वापस लाएं`
                            : `Restore Page ${activePageNum}`
                          : lang === 'hi'
                            ? `पृष्ठ ${activePageNum} हटाएं`
                            : `Cut Page ${activePageNum}`}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-400">{lang === 'hi' ? 'फ़ाइल सेव प्रारूप:' : 'Save Document As:'}</span>
                    {(['pdf', ...(isTextDoc ? (['txt'] as const) : []), 'png'] as ('pdf' | 'txt' | 'png')[]).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setDocExportFormat(fmt)}
                        className={`keep-color px-3 py-1.5 rounded-lg text-xs font-bold uppercase cursor-pointer ${
                          docExportFormat === fmt
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white/10 text-slate-300'
                        }`}
                      >
                        .{fmt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                  <span>
                    {lang === 'hi'
                      ? 'फोटो के किनारों को काटने के लिए "मैन्युअल क्रॉप" खोलें और बॉक्स खींचें।'
                      : 'Switch to Manual Crop to freely cut and frame any edge of this photo.'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTool('crop')}
                    className="keep-color px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer shrink-0"
                  >
                    {lang === 'hi' ? 'मैन्युअल क्रॉप खोलें' : 'Open Manual Crop'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 2. MUTE & SELECTIVE SOUND EDIT */}
          {tool === 'sound' && (
            <div className="space-y-2.5 text-xs text-slate-200">
              {!isTimeBased ? (
                <div className="text-slate-400">
                  {lang === 'hi'
                    ? 'यह फ़ाइल ऑडियो/वीडियो ट्रैक नहीं है। ऑडियो व वीडियो में म्यूट और साउंड एडिट उपलब्ध है।'
                    : 'Sound & Mute controls apply to Audio and Video files.'}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="space-y-1">
                      <div className="flex justify-between">
                        <span>{lang === 'hi' ? 'वॉल्यूम (Volume)' : 'Master Volume'}</span>
                        <span className="font-mono">{volumePct}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={200}
                        value={volumePct}
                        onChange={(e) => setVolumePct(Number(e.target.value))}
                        className="w-full accent-emerald-500"
                      />
                    </label>
                    <label className="space-y-1">
                      <div className="flex justify-between">
                        <span>{lang === 'hi' ? 'शुरू में धीमे से (Fade In)' : 'Fade In'}</span>
                        <span className="font-mono">{fadeInSec.toFixed(1)}s</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={5}
                        step={0.5}
                        value={fadeInSec}
                        onChange={(e) => setFadeInSec(Number(e.target.value))}
                        className="w-full accent-emerald-500"
                      />
                    </label>
                    <label className="space-y-1">
                      <div className="flex justify-between">
                        <span>{lang === 'hi' ? 'अंत में धीमे से (Fade Out)' : 'Fade Out'}</span>
                        <span className="font-mono">{fadeOutSec.toFixed(1)}s</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={5}
                        step={0.5}
                        value={fadeOutSec}
                        onChange={(e) => setFadeOutSec(Number(e.target.value))}
                        className="w-full accent-emerald-500"
                      />
                    </label>
                  </div>

                  {/* Selective Spot Mute & Selective Sound Volume Range */}
                  <div className="p-2.5 rounded-xl bg-black/30 border border-[#2C333B] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-amber-300">
                        {lang === 'hi'
                          ? 'विशेष जगह म्यूट या साउंड कम-ज़्यादा करें (Select Spot):'
                          : 'Mute or Adjust Volume at Specific Time Range:'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setRangeMarkStart(Number(currentTime.toFixed(1)))}
                          className="keep-color px-2 py-1 rounded-lg bg-white/10 text-[11px] font-bold text-sky-300 cursor-pointer"
                        >
                          {lang === 'hi' ? `शुरू = ${formatTimeSec(currentTime)}` : `Start (${formatTimeSec(currentTime)})`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setRangeMarkEnd(Number(currentTime.toFixed(1)))}
                          className="keep-color px-2 py-1 rounded-lg bg-white/10 text-[11px] font-bold text-sky-300 cursor-pointer"
                        >
                          {lang === 'hi' ? `अंत = ${formatTimeSec(currentTime)}` : `End (${formatTimeSec(currentTime)})`}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <label className="flex items-center gap-2">
                        <span className="w-12 font-mono">{formatTimeSec(normalizedMarkRange.start)}</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0.2, duration)}
                          step={0.1}
                          value={rangeMarkStart}
                          onChange={(e) => setRangeMarkStart(Number(e.target.value))}
                          className="flex-1 accent-amber-400"
                        />
                      </label>
                      <label className="flex items-center gap-2">
                        <span className="w-12 font-mono">{formatTimeSec(normalizedMarkRange.end)}</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0.2, duration)}
                          step={0.1}
                          value={rangeMarkEnd}
                          onChange={(e) => setRangeMarkEnd(Number(e.target.value))}
                          className="flex-1 accent-amber-400"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={addMuteRange}
                        className="keep-color inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                      >
                        <VolumeX className="w-3.5 h-3.5" />
                        {lang === 'hi'
                          ? `इस जगह म्यूट करें (${formatTimeSec(normalizedMarkRange.start)}–${formatTimeSec(normalizedMarkRange.end)})`
                          : `Mute Spot ${formatTimeSec(normalizedMarkRange.start)}–${formatTimeSec(normalizedMarkRange.end)}`}
                      </button>

                      <div className="inline-flex items-center gap-1.5 bg-white/5 px-2.5 py-1 rounded-xl">
                        <span className="text-[11px]">{rangeGainPct}%</span>
                        <input
                          type="range"
                          min={10}
                          max={200}
                          step={10}
                          value={rangeGainPct}
                          onChange={(e) => setRangeGainPct(Number(e.target.value))}
                          className="w-20 accent-emerald-400"
                        />
                        <button
                          type="button"
                          onClick={addSoundRange}
                          className="keep-color px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          {lang === 'hi' ? '+ साउंड जोड़ें' : '+ Sound Spot'}
                        </button>
                      </div>
                    </div>

                    {(muteRanges.length > 0 || soundRanges.length > 0) && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {muteRanges.map((mr) => (
                          <span
                            key={mr.id}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-950/70 border border-amber-500/40 text-[11px] font-mono text-amber-200"
                          >
                            🔇 {formatTimeSec(mr.start)}–{formatTimeSec(mr.end)}
                            <button
                              type="button"
                              onClick={() => setMuteRanges((prev) => prev.filter((x) => x.id !== mr.id))}
                              className="keep-color text-amber-300 hover:text-white cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                        {soundRanges.map((sr) => (
                          <span
                            key={sr.id}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-950/70 border border-emerald-500/40 text-[11px] font-mono text-emerald-200"
                          >
                            🔊 {formatTimeSec(sr.start)}–{formatTimeSec(sr.end)} ({Math.round(sr.gain * 100)}%)
                            <button
                              type="button"
                              onClick={() => setSoundRanges((prev) => prev.filter((x) => x.id !== sr.id))}
                              className="keep-color text-emerald-300 hover:text-white cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* 3. SCENE SELECTION & SCENE-SPECIFIC EDITING */}
          {tool === 'scene' && (
            <div className="space-y-2.5 text-xs text-slate-200">
              {!isTimeBased ? (
                <div className="text-slate-300">
                  {mediaKind === 'document'
                    ? lang === 'hi'
                      ? `आप पृष्ठ ${activePageNum} पर हैं — अब आप जो भी मार्कअप, टेक्स्ट, स्टिकर या पिक्सेलेट जोड़ेंगे, वह केवल इसी पृष्ठ पर लागू होगा।`
                      : `Page ${activePageNum} selected — Markup, Text, Stickers & Pixelate apply directly to this page.`
                    : lang === 'hi'
                      ? 'यह फोटो है; ऊपर के किसी भी टूल से सीधे किसी भी हिस्से को चुनकर संपादित करें।'
                      : 'Select any visual tool above to edit parts of this photo directly.'}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-emerald-300">
                      {lang === 'hi'
                        ? 'कोई भी सीन (समय सीमा) चुनें और केवल उसी सीन को एडिट करें:'
                        : 'Select Any Scene Range & Customize Its Edits:'}
                    </span>
                    <button
                      type="button"
                      onClick={addSceneRule}
                      className="keep-color inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {lang === 'hi'
                        ? `नया सीन जोड़ें (${formatTimeSec(normalizedMarkRange.start)}–${formatTimeSec(normalizedMarkRange.end)})`
                        : `Add Scene ${formatTimeSec(normalizedMarkRange.start)}–${formatTimeSec(normalizedMarkRange.end)}`}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="flex items-center gap-2">
                      <span className="w-12 font-mono">{formatTimeSec(normalizedMarkRange.start)}</span>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0.2, duration)}
                        step={0.1}
                        value={rangeMarkStart}
                        onChange={(e) => setRangeMarkStart(Number(e.target.value))}
                        className="flex-1 accent-emerald-400"
                      />
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="w-12 font-mono">{formatTimeSec(normalizedMarkRange.end)}</span>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0.2, duration)}
                        step={0.1}
                        value={rangeMarkEnd}
                        onChange={(e) => setRangeMarkEnd(Number(e.target.value))}
                        className="flex-1 accent-emerald-400"
                      />
                    </label>
                  </div>

                  {sceneEdits.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {sceneEdits.map((sc) => (
                        <div
                          key={sc.id}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] font-bold ${
                            selectedSceneId === sc.id
                              ? 'bg-emerald-600/30 border-emerald-400 text-white'
                              : 'bg-white/5 border-white/10 text-slate-300'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSceneId(sc.id);
                              seekTo(sc.start);
                            }}
                            className="keep-color cursor-pointer"
                          >
                            🎬 {sc.label}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSceneEdits((prev) => prev.filter((x) => x.id !== sc.id));
                              if (selectedSceneId === sc.id) {
                                setSelectedSceneId(null);
                                setApplyVisualsToSceneOnly(false);
                              }
                            }}
                            className="keep-color text-red-400 hover:text-white cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {activeScene && (
                    <div className="p-2.5 rounded-xl bg-black/30 border border-emerald-600/40 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-emerald-300">
                          <input
                            type="checkbox"
                            checked={applyVisualsToSceneOnly}
                            onChange={(e) => setApplyVisualsToSceneOnly(e.target.checked)}
                          />
                          <span>
                            {lang === 'hi'
                              ? `मार्कअप/टेक्स्ट/पिक्सेलेट/स्टिकर केवल इसी सीन (${activeScene.label}) पर लगाएं`
                              : `Scope Markup/Text/Pixelate/Stickers to Scene (${activeScene.label})`}
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={() => updateSelectedScene({ mute: !activeScene.mute })}
                          className={`keep-color px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                            activeScene.mute ? 'bg-red-600 text-white' : 'bg-white/10 text-slate-200'
                          }`}
                        >
                          {activeScene.mute ? (lang === 'hi' ? 'सीन म्यूट है' : 'Scene Muted') : (lang === 'hi' ? 'सीन म्यूट करें' : 'Mute Scene')}
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <select
                          value={activeScene.filterType || 'normal'}
                          onChange={(e) => updateSelectedScene({ filterType: e.target.value as FilterPreset })}
                          className="h-8 px-2 rounded-lg bg-[#14171C] border border-[#2C333B] text-xs text-white"
                        >
                          {FILTER_OPTIONS.map((f) => (
                            <option key={f.id} value={f.id}>
                              {lang === 'hi' ? f.labelHi : f.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={activeScene.textOverlay || ''}
                          onChange={(e) => updateSelectedScene({ textOverlay: e.target.value })}
                          placeholder={lang === 'hi' ? 'इस सीन का टेक्स्ट...' : 'Scene caption...'}
                          className="h-8 px-2 rounded-lg bg-[#14171C] border border-[#2C333B] text-xs text-white sm:col-span-2"
                        />
                        <label className="flex items-center gap-1.5">
                          <span className="text-[11px]">🔊 {activeScene.volumePct ?? 100}%</span>
                          <input
                            type="range"
                            min={0}
                            max={200}
                            value={activeScene.volumePct ?? 100}
                            onChange={(e) => updateSelectedScene({ volumePct: Number(e.target.value) })}
                            className="flex-1 accent-emerald-400"
                          />
                        </label>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* 4. MANUAL CROP ONLY (NO Ratio Section/Presets!) */}
          {tool === 'crop' && (
            <div className="space-y-2.5 text-xs text-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-emerald-300">
                  {lang === 'hi'
                    ? 'फ्री मैन्युअल क्रॉप — ऊपर हरे बॉक्स के कोने या किनारे खींचकर अपनी मर्जी से क्रॉप करें'
                    : 'Manual Free Crop — Drag any corner, edge, or box on the preview'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    className="keep-color inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    {lang === 'hi' ? 'घुमाएं 90°' : 'Rotate 90°'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualCrop(DEFAULT_MANUAL_CROP);
                      setRotation(0);
                    }}
                    className="keep-color inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-bold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {lang === 'hi' ? 'रीसेट' : 'Reset'}
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-slate-300">
                <label className="space-y-0.5">
                  <div className="flex justify-between">
                    <span>{lang === 'hi' ? 'बायाँ (X)' : 'Left'}</span>
                    <span>{Math.round(manualCrop.x * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={90}
                    value={Math.round(manualCrop.x * 100)}
                    onChange={(e) => setManualCrop((p) => clampCropRect({ ...p, x: Number(e.target.value) / 100 }))}
                    className="w-full accent-emerald-500"
                  />
                </label>
                <label className="space-y-0.5">
                  <div className="flex justify-between">
                    <span>{lang === 'hi' ? 'ऊपर (Y)' : 'Top'}</span>
                    <span>{Math.round(manualCrop.y * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={90}
                    value={Math.round(manualCrop.y * 100)}
                    onChange={(e) => setManualCrop((p) => clampCropRect({ ...p, y: Number(e.target.value) / 100 }))}
                    className="w-full accent-emerald-500"
                  />
                </label>
                <label className="space-y-0.5">
                  <div className="flex justify-between">
                    <span>{lang === 'hi' ? 'चौड़ाई (W)' : 'Width'}</span>
                    <span>{Math.round(manualCrop.w * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    value={Math.round(manualCrop.w * 100)}
                    onChange={(e) => setManualCrop((p) => clampCropRect({ ...p, w: Number(e.target.value) / 100 }))}
                    className="w-full accent-emerald-500"
                  />
                </label>
                <label className="space-y-0.5">
                  <div className="flex justify-between">
                    <span>{lang === 'hi' ? 'ऊँचाई (H)' : 'Height'}</span>
                    <span>{Math.round(manualCrop.h * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    value={Math.round(manualCrop.h * 100)}
                    onChange={(e) => setManualCrop((p) => clampCropRect({ ...p, h: Number(e.target.value) / 100 }))}
                    className="w-full accent-emerald-500"
                  />
                </label>
              </div>
            </div>
          )}

          {/* 5. FILTER */}
          {tool === 'filter' && (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {FILTER_OPTIONS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterType(f.id)}
                  className={`keep-color px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer shrink-0 ${
                    filterType === f.id
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {lang === 'hi' ? f.labelHi : f.label}
                </button>
              ))}
            </div>
          )}

          {/* 6. MARKUP */}
          {tool === 'markup' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  {MARKUP_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setMarkupColor(c)}
                      style={{ backgroundColor: c }}
                      className={`keep-color w-7 h-7 rounded-full cursor-pointer border-2 ${
                        markupColor === c ? 'border-emerald-400 scale-110' : 'border-white/25'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={markupStrokes.length === 0}
                    onClick={() => setMarkupStrokes((prev) => prev.slice(0, -1))}
                    className="keep-color inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    {lang === 'hi' ? 'पूर्ववत' : 'Undo'}
                  </button>
                  <button
                    type="button"
                    disabled={markupStrokes.length === 0}
                    onClick={() => setMarkupStrokes([])}
                    className="keep-color px-2.5 py-1.5 rounded-lg bg-red-900/50 text-xs text-red-200 hover:bg-red-900/70 disabled:opacity-40 cursor-pointer"
                  >
                    {lang === 'hi' ? 'साफ़ करें' : 'Clear'}
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-300">
                <span>{lang === 'hi' ? 'ब्रश आकार:' : 'Brush:'}</span>
                <input
                  type="range"
                  min={2}
                  max={36}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  className="flex-1 accent-emerald-500"
                />
                <span className="w-8 text-right">{brushSize}</span>
              </div>
            </div>
          )}

          {/* 7. TEXT */}
          {tool === 'text' && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={textOverlay.text}
                  onChange={(e) =>
                    setTextOverlay((prev) => ({
                      ...prev,
                      text: e.target.value,
                      page: mediaKind === 'document' ? activePageNum : undefined,
                      ...activeTimeScope,
                    }))
                  }
                  placeholder={lang === 'hi' ? 'टेक्स्ट लिखें और प्रीव्यू पर खींचकर रखें...' : 'Type text & drag on preview...'}
                  className="flex-1 h-10 px-3 rounded-xl bg-black/40 border border-[#2E343C] text-xs text-white"
                />
                <input
                  type="color"
                  value={textOverlay.color}
                  onChange={(e) => setTextOverlay((prev) => ({ ...prev, color: e.target.value }))}
                  className="w-10 h-10 rounded-xl cursor-pointer bg-transparent border border-[#2E343C]"
                />
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-300">
                <span>{lang === 'hi' ? 'आकार:' : 'Size:'}</span>
                <input
                  type="range"
                  min={16}
                  max={72}
                  value={textOverlay.size}
                  onChange={(e) => setTextOverlay((prev) => ({ ...prev, size: Number(e.target.value) }))}
                  className="flex-1 accent-emerald-500"
                />
                <span className="w-8 text-right">{textOverlay.size}</span>
              </div>
            </div>
          )}

          {/* 8. PIXELATE & REMOVER */}
          {(tool === 'pixelate' || tool === 'remover') && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-300">
                  {tool === 'pixelate'
                    ? lang === 'hi'
                      ? 'हिस्सा छुपाने / धुंधला करने के लिए ब्रश फेरें:'
                      : 'Brush over parts to pixelate/hide:'
                    : lang === 'hi'
                      ? 'दाग/ऑब्जेक्ट हटाने के लिए ब्रश फेरें:'
                      : 'Brush over spots to remove/blend:'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={effectStrokes.length === 0}
                    onClick={() => setEffectStrokes((prev) => prev.slice(0, -1))}
                    className="keep-color inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    {lang === 'hi' ? 'पूर्ववत' : 'Undo'}
                  </button>
                  <button
                    type="button"
                    disabled={!effectStrokes.some((s) => s.mode === tool)}
                    onClick={() => setEffectStrokes((prev) => prev.filter((s) => s.mode !== tool))}
                    className="keep-color px-2.5 py-1.5 rounded-lg bg-red-900/50 text-xs text-red-200 hover:bg-red-900/70 disabled:opacity-40 cursor-pointer"
                  >
                    {lang === 'hi' ? 'हटाएं' : 'Clear'}
                  </button>
                </div>
              </div>
              <input
                type="range"
                min={6}
                max={40}
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
                className="w-full accent-emerald-500"
              />
            </div>
          )}

          {/* 9. RETOUCH */}
          {tool === 'retouch' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-300">
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span>{lang === 'hi' ? 'चमक (Brightness)' : 'Brightness'}</span>
                  <span>{brightness}%</span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={160}
                  value={brightness}
                  onChange={(e) => setBrightness(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
              </label>
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span>{lang === 'hi' ? 'कंट्रास्ट (Contrast)' : 'Contrast'}</span>
                  <span>{contrast}%</span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={170}
                  value={contrast}
                  onChange={(e) => setContrast(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
              </label>
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span>{lang === 'hi' ? 'रंग (Saturation)' : 'Saturation'}</span>
                  <span>{saturation}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={200}
                  value={saturation}
                  onChange={(e) => setSaturation(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
              </label>
            </div>
          )}

          {/* 10. STICKERS */}
          {tool === 'stickers' && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                {STICKER_LIST.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => handleAddSticker(st)}
                    className="keep-color w-10 h-10 rounded-xl bg-white/5 hover:bg-emerald-600/80 text-xl flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                  >
                    {st}
                  </button>
                ))}
              </div>
              {stickers.length > 0 && (
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setStickers((prev) => prev.slice(0, -1))}
                    className="keep-color px-2.5 py-1 rounded-lg bg-white/5 text-xs text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    {lang === 'hi' ? 'आखिरी हटाएं' : 'Remove Last'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStickers([])}
                    className="keep-color px-2.5 py-1 rounded-lg bg-red-900/50 text-xs text-red-200 hover:bg-red-900/70 cursor-pointer"
                  >
                    {lang === 'hi' ? 'सभी हटाएं' : 'Clear All'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 11. BLUR */}
          {tool === 'blur' && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-slate-300">
                <span>{lang === 'hi' ? 'ब्लर तीव्रता' : 'Blur Intensity'}</span>
                <span>{blurVal}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={20}
                value={blurVal}
                onChange={(e) => setBlurVal(Number(e.target.value))}
                className="w-full accent-emerald-500"
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-[#111418] border-t border-[#2C333B] flex items-center justify-between gap-2.5">
          <div className="text-[11px] text-slate-400 truncate">
            {processing
              ? lang === 'hi'
                ? `फ़ाइल तैयार हो रही है... ${exportProgress}%`
                : `Exporting... ${exportProgress}%`
              : lang === 'hi'
                ? 'सभी एडिट विकल्प एक साथ लागू हैं'
                : 'All edit tools active together'}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={processing}
              onClick={onClose}
              className="keep-color px-4 py-2 rounded-xl border border-[#2E343C] text-xs font-bold text-slate-300 hover:bg-white/5 cursor-pointer disabled:opacity-50"
            >
              {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={processing || loadingMedia}
              onClick={() => void handleApply()}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer shadow-md disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>
                {processing
                  ? lang === 'hi'
                    ? `${exportProgress}% सहेजें...`
                    : `Saving ${exportProgress}%...`
                  : saveButtonLabel ||
                    (lang === 'hi' ? 'लागू करें और सहेजें' : 'Apply & Save')}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
