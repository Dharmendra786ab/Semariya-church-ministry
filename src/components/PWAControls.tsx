import React, { useCallback, useEffect, useState } from 'react';
import { Check, CheckCircle2, Copy, Download, ExternalLink, Share2, Smartphone, WifiOff, X } from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import type { AppLang } from '../types/models';
import { tr, UI_TEXT } from '../lib/i18n';
import { db } from '../lib/firebase';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

// Module-level singleton so beforeinstallprompt is never missed while lazy views load
let globalDeferredPrompt: BeforeInstallPromptEvent | null = null;
let globalIsInstalled = false;
let globalListenerAttached = false;
let directInstallDismissed = false;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function initPWAInstallListener(): void {
  if (typeof window === 'undefined' || globalListenerAttached) return;
  globalListenerAttached = true;
  globalIsInstalled = detectStandalone();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    globalDeferredPrompt = e as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    globalIsInstalled = true;
    globalDeferredPrompt = null;
    notifyListeners();
  });
}

export function getDirectInstallUrl(): string {
  if (typeof window === 'undefined') return '';
  return `${window.location.origin}/install`;
}

export function isDirectInstallRoute(): boolean {
  if (typeof window === 'undefined' || directInstallDismissed) return false;
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === '/install') return true;
  const params = new URLSearchParams(window.location.search);
  const val = (params.get('install') || '').toLowerCase();
  return val === '1' || val === 'true' || val === 'app';
}

export function clearDirectInstallRoute(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    let mutated = false;
    if (url.pathname.replace(/\/+$/, '') === '/install') {
      url.pathname = '/';
      mutated = true;
    }
    if (url.searchParams.has('install')) {
      url.searchParams.delete('install');
      mutated = true;
    }
    if (mutated) {
      const next = `${url.pathname}${url.search}${url.hash}` || '/';
      window.history.replaceState({}, '', next);
    }
  } catch {
    // ignore URL manipulation issues
  }
}

export function isInAppBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  return /FBAN|FBAV|Instagram|Line\/|Twitter|LinkedInApp|Snapchat|WhatsApp|MicroMessenger|wv\)/i.test(ua);
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function usePWAInstall() {
  const [, setTick] = useState(0);
  const [isIOS, setIsIOS] = useState(false);
  const [inApp, setInApp] = useState(false);

  useEffect(() => {
    initPWAInstallListener();
    globalIsInstalled = detectStandalone();
    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));
    setInApp(isInAppBrowser());

    const rerender = () => setTick((t) => t + 1);
    listeners.add(rerender);
    return () => {
      listeners.delete(rerender);
    };
  }, []);

  const install = useCallback(async () => {
    if (!globalDeferredPrompt) return false;
    try {
      await globalDeferredPrompt.prompt();
      const { outcome } = await globalDeferredPrompt.userChoice;
      if (outcome === 'accepted') {
        globalIsInstalled = true;
        globalDeferredPrompt = null;
        notifyListeners();
        return true;
      }
    } catch {
      // browser dismissed or failed
    }
    return false;
  }, []);

  return {
    isInstallable: Boolean(globalDeferredPrompt),
    isInstalled: globalIsInstalled,
    isIOS,
    isInAppBrowser: inApp,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

export const PWAInstallButton: React.FC<{ lang: AppLang; compact?: boolean }> = ({ lang, compact }) => {
  const { isInstallable, isInstalled, isIOS, isInAppBrowser: inApp, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [dbDownloadUrl, setDbDownloadUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    getDoc(doc(db, 'appConfig', 'pwa'))
      .then((snap) => {
        if (snap.exists() && snap.data()?.downloadUrl) {
          setDbDownloadUrl(String(snap.data().downloadUrl));
        }
      })
      .catch(() => {});
  }, []);

  if (isInstalled) return null;

  const installLink = dbDownloadUrl || getDirectInstallUrl();

  const handleClick = async () => {
    if (isInstallable) {
      const success = await install();
      if (!success) {
        setShowGuide(true);
      }
    } else {
      setShowGuide(true);
    }
  };

  const handleCopy = async () => {
    const ok = await copyTextSafe(installLink);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] text-white font-medium hover:bg-[#142944] transition-colors cursor-pointer max-w-full ${
          compact ? 'px-3 py-2 text-xs whitespace-nowrap shrink-0' : 'w-full px-4 py-2.5 text-sm whitespace-normal text-center'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        {tr(UI_TEXT.common.installApp, lang)}
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 shadow-2xl space-y-4 overflow-hidden">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <h3 className="text-lg font-bold text-[#181B20] dark:text-white flex items-center gap-2 min-w-0">
                <Smartphone className="w-5 h-5 shrink-0 text-[#1E3A5F] dark:text-[#C59D5F]" />
                <span className="break-words">{lang === 'hi' ? 'अपने फोन में ऐप इंस्टॉल करें' : 'Install App on Your Phone'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-sm text-[#5B6270] dark:text-slate-300 leading-relaxed min-w-0">
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-900 dark:text-amber-200 break-words">
                {lang === 'hi'
                  ? 'यह ऐप सीधे आपके फोन की होम स्क्रीन पर इंस्टॉल हो जाता है और ऑफ़लाइन बाइबिल व गीतों के साथ भी चलता है।'
                  : 'This app installs directly on your home screen and works offline with Bible & songs.'}
              </div>

              {installLink && (
                <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/60 text-xs space-y-2 min-w-0 max-w-full">
                  <div className="font-semibold text-blue-900 dark:text-blue-200 break-words">
                    {lang === 'hi' ? 'डायरेक्ट इंस्टॉल लिंक (किसी भी ब्राउज़र में शेयर करें):' : 'Direct Install Link (share for any browser):'}
                  </div>
                  <div className="flex items-center gap-2 min-w-0 max-w-full">
                    <span className="flex-1 min-w-0 block truncate font-mono text-blue-700 dark:text-blue-300 bg-white dark:bg-[#121417] px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-900/50">
                      {installLink}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1E3A5F] text-white font-medium shrink-0 cursor-pointer hover:bg-[#142944]"
                    >
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? (lang === 'hi' ? 'कॉपी हुआ' : 'Copied') : lang === 'hi' ? 'कॉपी' : 'Copy'}
                    </button>
                  </div>
                </div>
              )}

              {inApp && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-900 dark:text-rose-200 flex items-start gap-2">
                  <ExternalLink className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {lang === 'hi'
                      ? 'आप अभी किसी ऐप के अंदर के ब्राउज़र (जैसे WhatsApp) में हैं। ऊपर दाईं ओर 3 बिंदु दबाकर "Open in Chrome / Safari" चुनें।'
                      : 'You are inside an in-app browser. Tap the 3-dot menu and choose "Open in Chrome / Safari" to install.'}
                  </span>
                </div>
              )}

              {isIOS ? (
                <div className="space-y-2">
                  <div className="font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">
                    {lang === 'hi' ? 'आईफोन / आईपैड (Safari) के लिए:' : 'For iPhone / iPad (Safari):'}
                  </div>
                  <ol className="list-decimal list-inside space-y-1 text-xs">
                    <li>{lang === 'hi' ? 'Safari में नीचे शेयर (Share) बटन दबाएं।' : 'Tap the Share button in Safari toolbar.'}</li>
                    <li>{lang === 'hi' ? 'नीचे स्क्रॉल करके "Add to Home Screen" चुनें।' : 'Scroll down and tap "Add to Home Screen".'}</li>
                    <li>{lang === 'hi' ? 'ऊपर "Add" दबाएं — ऐप होम स्क्रीन पर आ जाएगा।' : 'Tap "Add" at top right.'}</li>
                  </ol>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">
                    {lang === 'hi' ? 'एंड्रॉइड / कंप्यूटर (Chrome / Edge / Brave) के लिए:' : 'For Android / PC (Chrome / Edge / Brave):'}
                  </div>
                  <ol className="list-decimal list-inside space-y-1 text-xs">
                    <li>{lang === 'hi' ? 'ब्राउज़र में ऊपर दाईं ओर 3 बिंदु (मेनू) दबाएं।' : 'Tap the 3-dot menu icon at top right in your browser.'}</li>
                    <li>{lang === 'hi' ? '"ऐप इंस्टॉल करें" या "होम स्क्रीन पर जोड़ें" चुनें।' : 'Select "Install app" or "Add to Home screen".'}</li>
                    <li>{lang === 'hi' ? '"इंस्टॉल" दबाएं — ऐप होम स्क्रीन पर आ जाएगा।' : 'Tap "Install" to add it to your home screen.'}</li>
                  </ol>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full rounded-xl bg-[#1E3A5F] py-3 text-sm font-medium text-white hover:bg-[#142944] cursor-pointer"
            >
              {tr(UI_TEXT.common.close, lang)}
            </button>
          </div>
        </div>
      )}
    </>
  );
};

// Auto-shown popup whenever someone opens the shared direct install link (/install or /?install=1)
export const PWAInstallPopup: React.FC<{ lang: AppLang }> = ({ lang }) => {
  const { isInstallable, isInstalled, isIOS, isInAppBrowser: inApp, install } = usePWAInstall();
  const [open, setOpen] = useState<boolean>(() => isDirectInstallRoute());
  const [justInstalled, setJustInstalled] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showStepsFallback, setShowStepsFallback] = useState(false);

  const handleClose = useCallback(() => {
    directInstallDismissed = true;
    clearDirectInstallRoute();
    setOpen(false);
  }, []);

  if (!open) return null;

  const installLink = getDirectInstallUrl();

  const handleInstallNow = async () => {
    if (isInstallable) {
      setInstalling(true);
      const ok = await install();
      setInstalling(false);
      if (ok) {
        setJustInstalled(true);
        directInstallDismissed = true;
        clearDirectInstallRoute();
        return;
      }
    }
    setShowStepsFallback(true);
  };

  const handleCopyLink = async () => {
    const ok = await copyTextSafe(installLink);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleShareLink = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री ऐप' : 'Semariya Church Ministry App',
          text:
            lang === 'hi'
              ? 'इस लिंक पर क्लिक करके सेमरिया चर्च मिनिस्ट्री ऐप सीधे अपने फोन में इंस्टॉल करें:'
              : 'Tap this link to install the Semariya Church Ministry app on your phone:',
          url: installLink,
        });
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }
    await handleCopyLink();
  };

  return (
    <div className="fixed bottom-5 right-5 z-[90] w-full max-w-sm p-4 animate-slideUp">
      <div className="w-full rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] shadow-2xl overflow-hidden">
        {/* Top brand header */}
        <div className="relative bg-gradient-to-br from-[#1E3A5F] to-[#13263E] px-5 pt-5 pb-4 text-center text-white">
          <button
            type="button"
            onClick={handleClose}
            aria-label={tr(UI_TEXT.common.close, lang)}
            className="absolute top-3 right-3 p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
          <img
            src="/pwa-192x192.png"
            alt="Semariya Church Ministry"
            className="w-14 h-14 rounded-xl mx-auto shadow-md ring-2 ring-white/25 bg-white object-cover"
          />
          <h2 className="mt-3 font-display text-lg font-bold leading-tight">
            {lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री' : 'Semariya Church Ministry'}
          </h2>
          <p className="mt-1 text-[11px] text-blue-100/90 leading-relaxed">
            {lang === 'hi'
              ? 'बाइबिल, गीत और चर्च सूचनाएं — अपनी होम स्क्रीन पर पाएं।'
              : 'Bible, songs & church alerts — right on your home screen.'}
          </p>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4">
          {isInstalled || justInstalled ? (
            <div className="text-center space-y-3 py-2">
              <CheckCircle2 className="w-12 h-12 mx-auto text-emerald-600" />
              <div className="space-y-1">
                <h3 className="text-base font-bold text-[#181B20] dark:text-white">
                  {justInstalled
                    ? lang === 'hi'
                      ? 'ऐप सफलतापूर्वक इंस्टॉल हो गया!'
                      : 'App Installed Successfully!'
                    : lang === 'hi'
                      ? 'यह ऐप पहले से इंस्टॉल है!'
                      : 'App Already Installed!'}
                </h3>
                <p className="text-xs text-[#5B6270] dark:text-slate-400">
                  {lang === 'hi'
                    ? 'अब आप इसे सीधे अपनी होम स्क्रीन के आइकन से कभी भी खोल सकते हैं।'
                    : 'You can launch it anytime directly from your home screen icon.'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleClose}
                className="w-full rounded-xl bg-[#1E3A5F] hover:bg-[#142944] py-3 text-sm font-semibold text-white cursor-pointer"
              >
                {lang === 'hi' ? 'ऐप खोलें' : 'Open App'}
              </button>
            </div>
          ) : (
            <>
              {inApp && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2 leading-relaxed">
                  <ExternalLink className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {lang === 'hi'
                      ? 'आसानी से इंस्टॉल करने के लिए ऊपर दाईं ओर 3 बिंदु दबाएं और "Open in Chrome / Safari" चुनें, फिर इंस्टॉल दबाएं।'
                      : 'For instant install, tap the 3-dot menu above and select "Open in Chrome / Safari", then tap Install.'}
                  </span>
                </div>
              )}

              {isInstallable && (
                <button
                  type="button"
                  onClick={() => void handleInstallNow()}
                  disabled={installing}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] active:scale-[0.99] py-3.5 text-sm font-bold text-white shadow-md transition cursor-pointer disabled:opacity-70"
                >
                  <Download className="w-4 h-4" />
                  {installing
                    ? lang === 'hi'
                      ? 'इंस्टॉल शुरू हो रहा है...'
                      : 'Opening Install Prompt...'
                    : lang === 'hi'
                      ? 'अभी ऐप इंस्टॉल करें'
                      : 'Install App Now'}
                </button>
              )}

              {(!isInstallable || showStepsFallback) && (
                <div className="space-y-3">
                  {!isInstallable && !inApp && (
                    <button
                      type="button"
                      onClick={() => setShowStepsFallback(true)}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] py-3 text-sm font-bold text-white shadow-md cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      {lang === 'hi' ? 'होम स्क्रीन पर जोड़ें / इंस्टॉल करें' : 'Install / Add to Home Screen'}
                    </button>
                  )}

                  <div className="p-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2A2E35] text-xs text-[#3C4350] dark:text-slate-300 space-y-2">
                    <div className="font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">
                      {isIOS
                        ? lang === 'hi'
                          ? 'iPhone / iPad (Safari) में 3 आसान कदम:'
                          : '3 quick steps on iPhone / iPad (Safari):'
                        : lang === 'hi'
                          ? 'इस ब्राउज़र में इंस्टॉल करने के 3 आसान कदम:'
                          : '3 quick steps in this browser:'}
                    </div>
                    {isIOS ? (
                      <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                        <li>{lang === 'hi' ? 'Safari में नीचे "Share" बटन पर टैप करें।' : 'Tap the "Share" button in Safari.'}</li>
                        <li>{lang === 'hi' ? '"Add to Home Screen" चुनें।' : 'Choose "Add to Home Screen".'}</li>
                        <li>{lang === 'hi' ? 'ऊपर "Add" दबाएं — ऐप होम स्क्रीन पर आ जाएगा।' : 'Tap "Add" — done!'}</li>
                      </ol>
                    ) : (
                      <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                        <li>{lang === 'hi' ? 'ऊपर दाईं ओर 3 बिंदु (मेनू) पर टैप करें।' : 'Tap the 3-dot menu at the top right.'}</li>
                        <li>{lang === 'hi' ? '"ऐप इंस्टॉल करें" या "होम स्क्रीन पर जोड़ें" चुनें।' : 'Tap "Install app" or "Add to Home screen".'}</li>
                        <li>{lang === 'hi' ? '"इंस्टॉल" दबाएं — आइकन होम स्क्रीन पर आ जाएगा।' : 'Confirm "Install" — the icon appears on your home screen.'}</li>
                      </ol>
                    )}
                  </div>
                </div>
              )}

              {/* Quick share / copy row */}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] py-2.5 text-xs font-medium text-[#1E3A5F] dark:text-[#E5CFA3] hover:bg-[#F8F9FA] dark:hover:bg-[#121417] cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? (lang === 'hi' ? 'लिंक कॉपी हुआ' : 'Link Copied') : lang === 'hi' ? 'लिंक कॉपी करें' : 'Copy Link'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleShareLink()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] py-2.5 text-xs font-medium text-[#1E3A5F] dark:text-[#E5CFA3] hover:bg-[#F8F9FA] dark:hover:bg-[#121417] cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  {lang === 'hi' ? 'शेयर करें' : 'Share'}
                </button>
              </div>

              <button
                type="button"
                onClick={handleClose}
                className="w-full py-1.5 text-xs font-medium text-[#5B6270] dark:text-slate-400 hover:text-[#181B20] dark:hover:text-white cursor-pointer"
              >
                {lang === 'hi' ? 'अभी नहीं, सीधे ऐप में चलें' : 'Not now, continue to app'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export const OfflineIndicator: React.FC<{ lang: AppLang }> = ({ lang }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 lg:bottom-5 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-700 text-white px-4 py-2 text-xs font-medium shadow-lg">
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>{tr(UI_TEXT.common.offlineNotice, lang)}</span>
    </div>
  );
};
