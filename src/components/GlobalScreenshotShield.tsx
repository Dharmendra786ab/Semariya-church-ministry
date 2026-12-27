import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ShieldAlert, Lock } from 'lucide-react';

interface GlobalScreenshotShieldProps {
  lang: 'hi' | 'en';
  viewerLabel?: string;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"], .allow-select'));
}

let suppressFocusShieldUntil = 0;

/**
 * Temporarily pauses visibility/focus blackout while native OS dialogs
 * (file picker, camera, microphone, geolocation, download, external map) are open.
 */
export function suppressFocusShield(durationMs = 20000): void {
  const until = Date.now() + Math.max(1000, durationMs);
  if (until > suppressFocusShieldUntil) {
    suppressFocusShieldUntil = until;
  }
}

export function isFocusShieldSuppressed(): boolean {
  return Date.now() < suppressFocusShieldUntil;
}

/**
 * App-wide anti-screenshot, anti-copy, anti-print, and privacy-shield protection.
 * Blocks context menus, dragging, print/save/copy/devtools/screenshot shortcuts,
 * clears clipboard on PrintScreen, blacks out the viewport on focus loss or tab switch,
 * and overlays a lightweight repeating diagonal viewer watermark.
 */
export const GlobalScreenshotShield: React.FC<GlobalScreenshotShieldProps> = ({
  lang,
  viewerLabel,
}) => {
  const [shieldMode, setShieldMode] = useState<'none' | 'focus' | 'attempt'>('none');
  const attemptTimerRef = useRef<number | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const shieldModeRef = useRef<'none' | 'focus' | 'attempt'>('none');
  shieldModeRef.current = shieldMode;

  const watermarkDataUrl = useMemo(() => {
    const label = (viewerLabel || 'Semariya Church Ministry').replace(/[<>&"'`]/g, '').slice(0, 40);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="220" viewBox="0 0 320 220">
      <g transform="rotate(-24 160 110)" fill="#1E3A5F" fill-opacity="0.045" font-family="system-ui, -apple-system, sans-serif" font-size="13" font-weight="700">
        <text x="16" y="88">${label}</text>
        <text x="16" y="112" font-size="11" font-weight="600">PROTECTED · NO SCREENSHOT</text>
      </g>
    </svg>`;
    return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
  }, [viewerLabel]);

  useEffect(() => {
    const clearClipboard = () => {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText('').catch(() => {});
        }
      } catch {
        // ignore clipboard permission errors
      }
      try {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && !isEditableElement(document.activeElement)) {
          sel.removeAllRanges();
        }
      } catch {
        // ignore
      }
    };

    const triggerAttemptShield = () => {
      if (focusTimerRef.current) {
        window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
      clearClipboard();
      setShieldMode('attempt');
      if (attemptTimerRef.current) {
        window.clearTimeout(attemptTimerRef.current);
      }
      attemptTimerRef.current = window.setTimeout(() => {
        attemptTimerRef.current = null;
        if (document.visibilityState === 'visible' && document.hasFocus()) {
          setShieldMode('none');
        } else {
          setShieldMode('focus');
        }
      }, 2800);
    };

    const triggerFocusShield = () => {
      if (focusTimerRef.current) {
        window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
      if (shieldModeRef.current !== 'attempt') {
        setShieldMode('focus');
      }
    };

    const clearFocusShield = () => {
      if (shieldModeRef.current === 'attempt') return;
      if (focusTimerRef.current) {
        window.clearTimeout(focusTimerRef.current);
      }
      focusTimerRef.current = window.setTimeout(() => {
        focusTimerRef.current = null;
        if (document.visibilityState === 'visible' && shieldModeRef.current === 'focus') {
          setShieldMode('none');
        }
      }, 180);
    };

    const isScreenshotKeyEvent = (e: KeyboardEvent): boolean => {
      const k = (e.key || '').toLowerCase();
      const code = e.code || '';
      const keyCode = e.keyCode || e.which || 0;

      // PrintScreen / Snapshot keys (Windows, Linux, ChromeOS)
      if (k === 'printscreen' || code === 'PrintScreen' || keyCode === 44) return true;

      // macOS screenshot shortcuts: Cmd+Shift+3/4/5/6
      if (e.metaKey && e.shiftKey && (k === '3' || k === '4' || k === '5' || k === '6')) return true;

      // Windows Snipping Tool / screen capture chords
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && k === 's') return true;

      // Print, Save Page, View Source (allow Print strictly when approved receipt modal is open)
      if ((e.ctrlKey || e.metaKey) && k === 'p' && document.body.getAttribute('data-allow-receipt-print') === 'true') {
        return false;
      }
      if ((e.ctrlKey || e.metaKey) && (k === 'p' || k === 's' || k === 'u')) return true;

      // DevTools inspect shortcuts
      if (k === 'f12' || keyCode === 123) return true;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (k === 'i' || k === 'j' || k === 'c')) return true;

      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const k = (e.key || '').toLowerCase();

      if (isScreenshotKeyEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        triggerAttemptShield();
        return;
      }

      // Block copy / select-all outside inputs & editable chat boxes
      if ((e.ctrlKey || e.metaKey) && (k === 'c' || k === 'a' || k === 'x') && !isEditableElement(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        clearClipboard();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const k = (e.key || '').toLowerCase();
      const code = e.code || '';
      const keyCode = e.keyCode || e.which || 0;
      // Some browsers only surface PrintScreen reliably on keyup
      if (k === 'printscreen' || code === 'PrintScreen' || keyCode === 44) {
        e.preventDefault();
        e.stopPropagation();
        triggerAttemptShield();
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      if (isEditableElement(e.target)) return;
      e.preventDefault();
    };

    const onDragStart = (e: DragEvent) => {
      const target = e.target;
      if (
        target instanceof HTMLImageElement ||
        target instanceof HTMLVideoElement ||
        target instanceof HTMLCanvasElement ||
        target instanceof HTMLAnchorElement ||
        !isEditableElement(target)
      ) {
        e.preventDefault();
      }
    };

    const onCopyOrCut = (e: ClipboardEvent) => {
      if (isEditableElement(e.target)) return;
      e.preventDefault();
      clearClipboard();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (!isFocusShieldSuppressed()) {
          triggerFocusShield();
        }
      } else {
        clearFocusShield();
      }
    };

    const onWindowBlur = () => {
      // Do NOT block UI with a modal on window.blur — native file pickers, mic,
      // camera, geolocation prompts, and dropdowns all trigger blur on mobile/desktop.
      // Only screenshot shortcuts, PrintScreen, and genuine tab-hidden switches activate the shield.
    };

    const onWindowFocus = () => {
      clearFocusShield();
    };

    const onBeforePrint = () => {
      if (document.body.getAttribute('data-allow-receipt-print') === 'true') return;
      triggerAttemptShield();
    };

    const onAfterPrint = () => {
      clearFocusShield();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('contextmenu', onContextMenu, true);
    document.addEventListener('dragstart', onDragStart, true);
    document.addEventListener('copy', onCopyOrCut, true);
    document.addEventListener('cut', onCopyOrCut, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);

    return () => {
      if (attemptTimerRef.current) window.clearTimeout(attemptTimerRef.current);
      if (focusTimerRef.current) window.clearTimeout(focusTimerRef.current);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('contextmenu', onContextMenu, true);
      document.removeEventListener('dragstart', onDragStart, true);
      document.removeEventListener('copy', onCopyOrCut, true);
      document.removeEventListener('cut', onCopyOrCut, true);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
    };
  }, []);

  const dismissShield = () => {
    if (attemptTimerRef.current) {
      window.clearTimeout(attemptTimerRef.current);
      attemptTimerRef.current = null;
    }
    setShieldMode('none');
  };

  return (
    <>
      {/* Single lightweight tiled SVG watermark overlay across the whole app */}
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none z-[9990] bg-repeat print:hidden"
        style={{ backgroundImage: watermarkDataUrl }}
      />

      {/* Solid privacy blackout shield on screenshot attempt, tab switch, or app blur */}
      {shieldMode !== 'none' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lang === 'hi' ? 'सुरक्षा कवच सक्रिय' : 'Privacy Shield Active'}
          onClick={dismissShield}
          className="fixed inset-0 z-[99999] bg-[#0B0F17] flex items-center justify-center p-6 text-center select-none"
        >
          <div
            className="max-w-sm w-full rounded-2xl bg-[#141A26] border border-[#C59D5F]/35 p-6 shadow-2xl space-y-4 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 border border-rose-400/30 flex items-center justify-center text-rose-400">
              {shieldMode === 'attempt' ? (
                <ShieldAlert className="w-6 h-6" />
              ) : (
                <Lock className="w-6 h-6" />
              )}
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-bold tracking-tight">
                {shieldMode === 'attempt'
                  ? lang === 'hi'
                    ? 'स्क्रीनशॉट व कैप्चर प्रतिबंधित है'
                    : 'Screenshots Are Restricted'
                  : lang === 'hi'
                    ? 'सुरक्षा मोड सक्रिय है'
                    : 'Privacy Protection Active'}
              </h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                {lang === 'hi'
                  ? 'सुरक्षा कारणों से इस ऐप की किसी भी फोटो, चैट, कॉल या जानकारी का स्क्रीनशॉट, कॉपी, प्रिंट या डाउनलोड लेना अनुमति प्राप्त नहीं है।'
                  : 'For security reasons, taking screenshots, copying, printing, or downloading any photo, chat, call, or content in this app is not allowed.'}
              </p>
            </div>
            <button
              type="button"
              onClick={dismissShield}
              className="w-full py-2.5 rounded-xl bg-[#1E3A5F] hover:bg-[#284E7E] text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              {lang === 'hi' ? 'ऐप पर वापस लौटें' : 'Return to App'}
            </button>
          </div>
        </div>
      )}
    </>
  );
};
