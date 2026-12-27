import React, { useEffect, useState } from 'react';
import { Copy, Download, Eye, FileText, Film, Forward, Image as ImageIcon, Lock, Music, Share2, ShieldAlert, X } from 'lucide-react';
import { downloadMediaFile, downloadTextFile, shareItemsToOtherApps, useResolvedMedia } from '../lib/media';
import { inferMediaKind, isSafeUrl, type MediaKind } from '../lib/utils';
import { useApp } from './AppContext';

export interface PreviewAsset {
  url: string;
  name?: string;
  mimeType?: string;
  kind?: MediaKind | 'text';
  textContent?: string;
  messageId?: string;
}

export const MediaImage: React.FC<{
  url: string | undefined;
  alt: string;
  className?: string;
  thumbnailOnly?: boolean;
  allowSave?: boolean;
  fallback?: React.ReactNode;
  onClick?: () => void;
  onErrorFallback?: () => void;
}> = ({ url, alt, className = '', thumbnailOnly = false, allowSave, fallback, onClick, onErrorFallback }) => {
  const { isAdmin } = useApp();
  const { src, thumbnail, loading, missing } = useResolvedMedia(url, { thumbnailOnly });
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [url, src]);

  const activeSrc = thumbnailOnly ? thumbnail || src : src || thumbnail;
  const preventSave = !(isAdmin || allowSave);

  if (!url || !isSafeUrl(url) || broken || (!loading && missing && !activeSrc)) {
    return (
      <>
        {fallback ?? (
          <div className={`flex flex-col items-center justify-center bg-[#F0F4F8] dark:bg-[#1E242D] text-[#78808E] p-2 ${className}`}>
            <ImageIcon className="w-6 h-6 opacity-60" />
          </div>
        )}
      </>
    );
  }

  if (loading && !activeSrc) {
    return <div className={`animate-pulse bg-slate-200 dark:bg-slate-800 ${className}`} />;
  }

  return (
    <img
      src={activeSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={preventSave ? false : undefined}
      onContextMenu={preventSave ? (e) => e.preventDefault() : undefined}
      onDragStart={preventSave ? (e) => e.preventDefault() : undefined}
      onClick={onClick}
      onError={() => {
        setBroken(true);
        onErrorFallback?.();
      }}
      className={`${preventSave ? 'select-none [-webkit-touch-callout:none]' : ''} ${className}`}
    />
  );
};

export const MediaVideo: React.FC<{
  url: string | undefined;
  name?: string;
  className?: string;
  controls?: boolean;
  thumbnailOnly?: boolean;
  allowDownload?: boolean;
  onClick?: () => void;
}> = ({ url, name = 'Video', className = '', controls = true, thumbnailOnly = false, allowDownload, onClick }) => {
  const { isAdmin } = useApp();
  const { src, thumbnail, loading, missing } = useResolvedMedia(url, { thumbnailOnly });
  const [videoFailed, setVideoFailed] = useState(false);
  const canDownload = isAdmin || allowDownload === true;

  useEffect(() => {
    setVideoFailed(false);
  }, [url, src]);

  if (!url || !isSafeUrl(url) || (!loading && missing && !src && !thumbnail) || videoFailed) {
    return (
      <div
        onClick={onClick}
        className={`flex flex-col items-center justify-center gap-1 bg-slate-900 text-slate-300 p-4 ${className}`}
      >
        <Film className="w-7 h-7 text-[#C59D5F]" />
        <span className="text-[11px] truncate max-w-full">{name}</span>
      </div>
    );
  }

  if (thumbnailOnly) {
    if (thumbnail) {
      return (
        <div className={`relative overflow-hidden bg-black ${className}`} onClick={onClick}>
          <img src={thumbnail} alt={name} loading="lazy" decoding="async" className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
            <div className="w-8 h-8 rounded-full bg-white/90 text-[#1E3A5F] flex items-center justify-center shadow">
              <Film className="w-4 h-4" />
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className={`relative overflow-hidden bg-black ${className}`} onClick={onClick}>
        {src ? (
          <video
            src={src.startsWith('blob:') ? src : `${src}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            controlsList={canDownload ? undefined : 'nodownload'}
            disablePictureInPicture={!canDownload}
            onContextMenu={canDownload ? undefined : (e) => e.preventDefault()}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-slate-400">
            <Film className="w-7 h-7" />
          </div>
        )}
        <div className="absolute inset-0 bg-black/25 flex items-center justify-center pointer-events-none">
          <div className="w-8 h-8 rounded-full bg-white/90 text-[#1E3A5F] flex items-center justify-center shadow">
            <Film className="w-4 h-4" />
          </div>
        </div>
      </div>
    );
  }

  if (loading && !src) {
    return (
      <div className={`relative overflow-hidden bg-black flex items-center justify-center ${className}`}>
        {thumbnail ? (
          <img src={thumbnail} alt={name} loading="lazy" decoding="async" className="w-full h-full object-cover opacity-70" />
        ) : (
          <Film className="w-8 h-8 text-slate-400 animate-pulse" />
        )}
      </div>
    );
  }

  return (
    <video
      controls={controls}
      controlsList={canDownload ? undefined : 'nodownload noplaybackrate'}
      disablePictureInPicture={!canDownload}
      onContextMenu={canDownload ? undefined : (e) => e.preventDefault()}
      playsInline
      preload="metadata"
      poster={thumbnail || undefined}
      src={src.startsWith('blob:') ? src : `${src}#t=0.1`}
      onError={() => setVideoFailed(true)}
      onClick={onClick}
      className={className}
    />
  );
};

export const MediaAudio: React.FC<{
  url: string | undefined;
  className?: string;
  allowDownload?: boolean;
}> = ({ url, className = '', allowDownload }) => {
  const { isAdmin } = useApp();
  const { src, loading, missing } = useResolvedMedia(url);
  const canDownload = isAdmin || allowDownload === true;

  if (!url || !isSafeUrl(url) || (!loading && missing && !src)) {
    return (
      <div className={`flex items-center gap-2 text-xs text-[#78808E] p-2 rounded-lg bg-slate-100 dark:bg-slate-800 ${className}`}>
        <Music className="w-4 h-4" />
        <span>Audio unavailable</span>
      </div>
    );
  }

  if (loading && !src) {
    return <div className={`h-10 rounded-lg animate-pulse bg-slate-200 dark:bg-slate-800 ${className}`} />;
  }

  return (
    <audio
      controls
      controlsList={canDownload ? undefined : 'nodownload'}
      onContextMenu={canDownload ? undefined : (e) => e.preventDefault()}
      preload="metadata"
      src={src}
      className={className}
    />
  );
};

export const MediaThumbnailCard: React.FC<{
  url: string;
  name?: string;
  mimeType?: string;
  lang?: 'hi' | 'en';
  onPreview?: (asset: PreviewAsset) => void;
  size?: 'sm' | 'md';
}> = ({ url, name = 'File', mimeType, lang = 'hi', onPreview, size = 'md' }) => {
  const kind = inferMediaKind(mimeType, name, url);
  const dimClass = size === 'sm' ? 'w-12 h-12' : 'w-20 h-20';

  if (kind === 'image') {
    return (
      <button
        type="button"
        onClick={() => onPreview?.({ url, name, mimeType, kind })}
        className={`${dimClass} rounded-lg overflow-hidden border border-[#E7E1D7] dark:border-[#2E343C] bg-white shrink-0 relative group cursor-pointer`}
        title={lang === 'hi' ? 'फ़ोटो देखें' : 'Preview image'}
      >
        <MediaImage url={url} alt={name} thumbnailOnly className="w-full h-full object-cover" />
        <span className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100">
          <Eye className="w-4 h-4 text-white" />
        </span>
      </button>
    );
  }

  if (kind === 'video') {
    return (
      <button
        type="button"
        onClick={() => onPreview?.({ url, name, mimeType, kind })}
        className={`${dimClass} rounded-lg overflow-hidden border border-[#E7E1D7] dark:border-[#2E343C] bg-black shrink-0 cursor-pointer`}
        title={lang === 'hi' ? 'वीडियो चलाएं' : 'Play video'}
      >
        <MediaVideo url={url} name={name} thumbnailOnly className="w-full h-full" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onPreview?.({ url, name, mimeType, kind })}
      className={`${dimClass} rounded-lg border border-[#E7E1D7] dark:border-[#2E343C] bg-[#F0F4F8] dark:bg-[#1E242D] text-[#1E3A5F] dark:text-[#C59D5F] flex flex-col items-center justify-center gap-0.5 shrink-0 cursor-pointer hover:border-[#1E3A5F]`}
      title={lang === 'hi' ? 'फ़ाइल देखें' : 'Preview file'}
    >
      {kind === 'audio' ? <Music className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
      <span className="text-[9px] font-bold uppercase">{kind === 'pdf' ? 'PDF' : kind === 'audio' ? 'AUDIO' : 'FILE'}</span>
    </button>
  );
};

export const MediaDownloadButton: React.FC<{
  url: string;
  filename?: string;
  mimeType?: string;
  label?: string;
  className?: string;
}> = ({ url, filename, mimeType, label = 'Download', className = '' }) => {
  const [downloading, setDownloading] = useState(false);

  const handleClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (downloading) return;
    setDownloading(true);
    try {
      await downloadMediaFile(url, filename, mimeType);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={downloading}
      className={`cursor-pointer disabled:opacity-60 ${className}`}
    >
      <Download className="w-3.5 h-3.5 shrink-0" />
      <span>{downloading ? '...' : label}</span>
    </button>
  );
};

export const MediaPreviewModal: React.FC<{
  asset: PreviewAsset | null;
  lang: 'hi' | 'en';
  onClose: () => void;
  protectedView?: boolean;
  allowDownload?: boolean;
  watermarkText?: string;
  onForward?: (asset: PreviewAsset) => void;
}> = ({
  asset,
  lang,
  onClose,
  protectedView = false,
  allowDownload,
  watermarkText = 'Semariya Church Ministry',
  onForward,
}) => {
  const { isAdmin, notify } = useApp();
  const isTextPreview = asset?.kind === 'text';
  const { src, loading, missing, retry } = useResolvedMedia(isTextPreview ? undefined : asset?.url);
  const [shielded, setShielded] = useState(false);
  const [sharingAsset, setSharingAsset] = useState(false);

  // Admins & Super Admins have unrestricted freedom everywhere;
  // Regular users are view-only unless explicitly opened from an allowed download flow (e.g. Chat preview).
  const canDownload = isAdmin || (!protectedView && allowDownload === true);
  const isViewOnly = !canDownload;

  useEffect(() => {
    if (!asset || !isViewOnly) {
      setShielded(false);
      return;
    }

    const triggerShield = () => {
      setShielded(true);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const isPrintScreen = e.key === 'PrintScreen' || e.code === 'PrintScreen';
      const isSaveOrPrint = (e.ctrlKey || e.metaKey) && (k === 's' || k === 'p' || k === 'u');
      const isScreenshotChord =
        (e.metaKey && e.shiftKey && (k === '3' || k === '4' || k === '5' || k === 's')) ||
        (e.ctrlKey && e.shiftKey && k === 's');
      if (isPrintScreen || isSaveOrPrint || isScreenshotChord) {
        e.preventDefault();
        triggerShield();
        if (isPrintScreen && navigator.clipboard?.writeText) {
          navigator.clipboard.writeText('').catch(() => {});
        }
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setShielded(true);
      } else {
        window.setTimeout(() => setShielded(false), 350);
      }
    };

    const onBlur = () => setShielded(true);
    const onFocus = () => {
      window.setTimeout(() => setShielded(false), 250);
    };

    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, [asset, isViewOnly]);

  if (!asset) return null;
  const kind = asset.kind || inferMediaKind(asset.mimeType, asset.name, asset.url);

  const handleSaveText = () => {
    const content = asset.textContent || '';
    if (!content) return;
    const ok = downloadTextFile(content, asset.name || 'message.txt');
    if (ok) {
      notify(lang === 'hi' ? 'टेक्स्ट फ़ाइल डाउनलोड हो गई।' : 'Text saved!', 'success');
    }
  };

  const handleShareAsset = async () => {
    if (sharingAsset) return;
    setSharingAsset(true);
    try {
      const res = await shareItemsToOtherApps({
        items: isTextPreview
          ? [{ text: asset.textContent || '', name: asset.name }]
          : [{ url: asset.url, name: asset.name, mimeType: asset.mimeType }],
        title: asset.name || 'Semariya Church Ministry',
        textFallback: isTextPreview ? asset.textContent || '' : undefined,
      });
      if (res.mode === 'copied') {
        notify(
          lang === 'hi'
            ? 'शेयर लिंक कॉपी हो गया! किसी भी ऐप में पेस्ट करें।'
            : 'Share link copied! Paste in any app.',
          'success',
        );
      } else if (res.mode === 'failed') {
        notify(
          lang === 'hi' ? 'इस ब्राउज़र में शेयर उपलब्ध नहीं है।' : 'Sharing is unavailable on this browser.',
          'error',
        );
      }
    } finally {
      setSharingAsset(false);
    }
  };

  const handleCopyText = async () => {
    const content = asset.textContent || '';
    if (!content) return;
    try {
      await navigator.clipboard?.writeText(content);
      notify(lang === 'hi' ? 'टेक्स्ट कॉपी हो गया!' : 'Copied!', 'success');
    } catch {
      // ignore clipboard restriction
    }
  };

  const pdfViewerSrc =
    kind === 'pdf' && isViewOnly && src && !src.startsWith('blob:')
      ? `${src}${src.includes('#') ? '&' : '#'}toolbar=0&navpanes=0`
      : src;

  return (
    <div
      className={`fixed inset-0 z-[90] bg-black/85 backdrop-blur-xs flex items-center justify-center p-4 ${
        isViewOnly ? 'select-none [-webkit-touch-callout:none] print:hidden' : ''
      }`}
      onClick={onClose}
      onContextMenu={isViewOnly ? (e) => e.preventDefault() : undefined}
    >
      <div
        className="w-full max-w-3xl rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
        onContextMenu={isViewOnly ? (e) => e.preventDefault() : undefined}
      >
        <div className="px-3 sm:px-4 py-2.5 sm:py-3 border-b border-[#EFECE6] dark:border-[#262B32] flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-[#181B20] dark:text-white truncate min-w-0 flex-1">
            {asset.name || (lang === 'hi' ? 'मीडिया पूर्वावलोकन' : 'Media Preview')}
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {isViewOnly ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[11px] font-semibold">
                <Lock className="w-3 h-3" />
                {lang === 'hi' ? 'केवल देखें' : 'View Only'}
              </span>
            ) : (
              <>
                {onForward && (
                  <button
                    type="button"
                    onClick={() => onForward(asset)}
                    className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-bold cursor-pointer"
                    title={lang === 'hi' ? 'फ़ॉरवर्ड करें' : 'Forward'}
                  >
                    <Forward className="w-3.5 h-3.5" />
                    <span>{lang === 'hi' ? 'फ़ॉरवर्ड' : 'Forward'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleShareAsset()}
                  disabled={sharingAsset}
                  className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#1E3A5F] hover:bg-[#162C49] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                  title={lang === 'hi' ? 'अन्य ऐप में शेयर करें' : 'Share to Other Apps'}
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>{sharingAsset ? '...' : lang === 'hi' ? 'शेयर' : 'Share'}</span>
                </button>
                {isTextPreview ? (
                  <button
                    type="button"
                    onClick={handleSaveText}
                    className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{lang === 'hi' ? 'डाउनलोड' : 'Download'}</span>
                  </button>
                ) : (
                  <MediaDownloadButton
                    url={asset.url}
                    filename={asset.name}
                    mimeType={asset.mimeType}
                    label={lang === 'hi' ? 'डाउनलोड' : 'Download'}
                    className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                  />
                )}
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-[#F4F6F9] dark:bg-[#101215] flex items-center justify-center p-3 min-h-[260px]">
          {isTextPreview ? (
            <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4">
              <div className="whitespace-pre-wrap break-words text-sm text-[#181B20] dark:text-slate-100 leading-relaxed max-h-[55vh] overflow-auto">
                {asset.textContent || ''}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[#EFECE6] dark:border-[#262B32]">
                <button
                  type="button"
                  onClick={() => void handleCopyText()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200 text-xs font-bold cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {lang === 'hi' ? 'कॉपी करें' : 'Copy'}
                </button>
                {canDownload && (
                  <button
                    type="button"
                    onClick={handleSaveText}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {lang === 'hi' ? 'फ़ाइल सेव करें' : 'Save Text'}
                  </button>
                )}
              </div>
            </div>
          ) : loading ? (
            <div className="text-xs text-[#78808E]">
              {lang === 'hi' ? 'प्रीव्यू लोड हो रहा है...' : 'Loading preview...'}
            </div>
          ) : missing || !src ? (
            <div className="text-center space-y-3 p-6 text-xs text-[#78808E]">
              <FileText className="w-8 h-8 mx-auto opacity-60" />
              <p>
                {lang === 'hi'
                  ? 'यह फ़ाइल अभी उपलब्ध नहीं है। इंटरनेट जांचें और पुनः प्रयास करें (या पुरानी फ़ाइल हो तो दोबारा अपलोड करें)।'
                  : 'This file could not be loaded right now. Check your connection and retry (or re-upload if it was an older file).'}
              </p>
              <button
                type="button"
                onClick={retry}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
              >
                {lang === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}
              </button>
            </div>
          ) : kind === 'image' ? (
            <div
              className={`relative inline-flex items-center justify-center max-w-full max-h-[75vh] overflow-hidden rounded-lg ${
                isViewOnly ? 'select-none [-webkit-touch-callout:none]' : ''
              }`}
              onContextMenu={isViewOnly ? (e) => e.preventDefault() : undefined}
              onDragStart={isViewOnly ? (e) => e.preventDefault() : undefined}
            >
              <img
                src={src}
                alt={asset.name || 'Preview'}
                referrerPolicy="no-referrer"
                draggable={isViewOnly ? false : undefined}
                onContextMenu={isViewOnly ? (e) => e.preventDefault() : undefined}
                onDragStart={isViewOnly ? (e) => e.preventDefault() : undefined}
                className={`max-w-full max-h-[75vh] object-contain rounded-lg bg-white transition-all duration-150 ${
                  isViewOnly ? 'pointer-events-none select-none' : ''
                } ${isViewOnly && shielded ? 'blur-2xl brightness-50 scale-105' : ''}`}
              />
              {isViewOnly && (
                <>
                  {/* Transparent interaction shield blocks right-click, drag, and mobile long-press save */}
                  <div
                    className="absolute inset-0 z-10 bg-transparent"
                    onContextMenu={(e) => e.preventDefault()}
                    onDragStart={(e) => e.preventDefault()}
                    aria-hidden="true"
                  />
                  {/* Subtle repeated diagonal watermark for screenshot deterrence */}
                  <div
                    className="pointer-events-none absolute inset-0 z-20 overflow-hidden grid grid-cols-2 grid-rows-3 place-items-center opacity-25"
                    aria-hidden="true"
                  >
                    {[0, 1, 2, 3, 4, 5].map((idx) => (
                      <span
                        key={idx}
                        className="text-[11px] sm:text-xs font-semibold tracking-wider text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] -rotate-24 whitespace-nowrap select-none"
                      >
                        {watermarkText}
                      </span>
                    ))}
                  </div>
                  {shielded && (
                    <div
                      onClick={() => setShielded(false)}
                      className="absolute inset-0 z-30 bg-black/75 flex flex-col items-center justify-center gap-2 p-6 text-center text-white cursor-pointer"
                    >
                      <ShieldAlert className="w-9 h-9 text-amber-400" />
                      <div className="text-sm font-bold">
                        {lang === 'hi'
                          ? 'सुरक्षित फ़ोटो — स्क्रीनशॉट/डाउनलोड बंद है'
                          : 'Protected Photo — Screenshots & Downloads Disabled'}
                      </div>
                      <p className="text-xs text-slate-300 max-w-xs">
                        {lang === 'hi'
                          ? 'यह फ़ोटो केवल देखने के लिए है। वापस देखने के लिए यहाँ टैप करें।'
                          : 'This photo is view-only. Tap here to resume viewing.'}
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : kind === 'video' ? (
            <video
              controls
              controlsList={canDownload ? undefined : 'nodownload noplaybackrate'}
              disablePictureInPicture={!canDownload}
              onContextMenu={canDownload ? undefined : (e) => e.preventDefault()}
              autoPlay
              playsInline
              src={src}
              className="w-full max-h-[75vh] rounded-lg bg-black"
            />
          ) : kind === 'audio' ? (
            <div className="w-full max-w-md p-6 rounded-xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Music className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                <span className="truncate">{asset.name || 'Audio'}</span>
              </div>
              <audio
                controls
                controlsList={canDownload ? undefined : 'nodownload'}
                onContextMenu={canDownload ? undefined : (e) => e.preventDefault()}
                src={src}
                className="w-full"
              />
            </div>
          ) : kind === 'pdf' ? (
            <div className="w-full flex flex-col gap-2">
              <iframe
                src={pdfViewerSrc}
                title={asset.name || 'PDF Preview'}
                className="w-full h-[65vh] rounded-lg bg-white border border-[#E7E1D7]"
              />
              {canDownload && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 text-[11px] text-[#5B6270] dark:text-slate-300">
                  <span>
                    {lang === 'hi'
                      ? 'अगर मोबाइल में PDF खाली दिखे तो नीचे से खोलें या डाउनलोड करें।'
                      : 'If the PDF looks blank on mobile, open or download it directly.'}
                  </span>
                  <div className="flex items-center gap-2">
                    <a
                      href={src}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-700 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300 text-xs font-medium"
                    >
                      {lang === 'hi' ? 'PDF खोलें' : 'Open PDF'}
                    </a>
                    <MediaDownloadButton
                      url={asset.url}
                      filename={asset.name}
                      mimeType={asset.mimeType}
                      label={lang === 'hi' ? 'PDF डाउनलोड करें' : 'Download PDF'}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                    />
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="text-center space-y-3 p-6">
              <FileText className="w-12 h-12 mx-auto text-[#1E3A5F] dark:text-[#C59D5F]" />
              <div className="text-sm font-medium text-[#181B20] dark:text-white">{asset.name || 'Document'}</div>
              {canDownload ? (
                <>
                  <p className="text-xs text-[#5B6270] dark:text-slate-400">
                    {lang === 'hi'
                      ? 'इस फ़ाइल को डिवाइस में सेव करने के लिए डाउनलोड दबाएं।'
                      : 'Tap download to save this file on your device.'}
                  </p>
                  <MediaDownloadButton
                    url={asset.url}
                    filename={asset.name}
                    mimeType={asset.mimeType}
                    label={lang === 'hi' ? 'फ़ाइल डाउनलोड करें' : 'Download File'}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                  />
                </>
              ) : (
                <p className="text-xs text-amber-700 dark:text-amber-300 font-medium">
                  {lang === 'hi'
                    ? 'यह दस्तावेज़ केवल देखने के लिए है (डाउनलोड केवल एडमिन/सुपर एडमिन के लिए खुला है)।'
                    : 'This document is view-only (downloads are restricted to Admin / Super Admin).'}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
