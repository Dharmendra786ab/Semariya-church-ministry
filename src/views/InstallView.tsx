import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Heart,
  MessageCircle,
  Music,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
} from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { AppLang } from '../types/models';
import { tr, UI_TEXT } from '../lib/i18n';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export const InstallView: React.FC<{
  lang: AppLang;
  setLang: (lang: AppLang) => void;
  onContinue: () => void;
}> = ({ lang, setLang, onContinue }) => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isInAppBrowser, setIsInAppBrowser] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [copied, setCopied] = useState(false);
  const [dbDownloadUrl, setDbDownloadUrl] = useState('');
  const [dbVersionName, setDbVersionName] = useState('');

  const safeApkUrl = (() => {
    const raw = dbDownloadUrl.trim();
    if (!raw) return '';
    try {
      const parsed = new URL(raw);
      return parsed.protocol === 'https:' ? parsed.toString() : '';
    } catch {
      return '';
    }
  })();

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Detect standalone / already installed
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    // Detect OS & browser environment
    const ua = window.navigator.userAgent || '';
    setIsIOS(/iphone|ipad|ipod/i.test(ua));
    setIsInAppBrowser(/FBAN|FBAV|Instagram|Line\/|Twitter|Snapchat|WhatsApp|MicroMessenger|wv\)/i.test(ua));

    // Capture install prompt
    const handlePrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handlePrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    // Check custom Firestore APK/PWA download link if admin configured one
    getDoc(doc(db, 'appConfig', 'pwa'))
      .then((snap) => {
        if (snap.exists()) {
          const data = snap.data() as { downloadUrl?: string; versionName?: string };
          if (typeof data.downloadUrl === 'string' && data.downloadUrl.trim()) {
            setDbDownloadUrl(data.downloadUrl.trim());
          }
          if (typeof data.versionName === 'string' && data.versionName.trim()) {
            setDbVersionName(data.versionName.trim().slice(0, 32));
          }
        }
      })
      .catch(() => {});

    return () => {
      window.removeEventListener('beforeinstallprompt', handlePrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const [showTip, setShowTip] = useState(false);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      setInstalling(true);
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          setIsInstalled(true);
          setDeferredPrompt(null);
        }
      } catch {
        // user dismissed or browser error
      } finally {
        setInstalling(false);
      }
    } else if (safeApkUrl) {
      window.open(safeApkUrl, '_blank', 'noopener,noreferrer');
    } else {
      setShowTip(true);
      const guideEl = document.getElementById('install-instructions');
      if (guideEl) {
        guideEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  };

  const getShareLink = () => {
    if (typeof window === 'undefined') return '';
    return `${window.location.origin}/install`;
  };

  const handleShare = async () => {
    const url = getShareLink();
    const title = lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री ऐप' : 'Semariya Church Ministry App';
    const text =
      lang === 'hi'
        ? `सेमरिया चर्च मिनिस्ट्री — सीधे अपने फोन में ऐप इंस्टॉल / डाउनलोड करने के लिए इस लिंक पर क्लिक करें:\n${url}`
        : `Semariya Church Ministry — install / download the app on your phone:\n${url}`;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text, url });
        return;
      } catch (e) {
        if ((e as { name?: string })?.name === 'AbortError') return;
      }
    }

    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-950 via-[#101214] to-black text-white flex flex-col justify-between selection:bg-emerald-500 selection:text-white">
      {/* Top Bar */}
      <header className="w-full max-w-xl mx-auto px-4 py-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <img src="/pwa-192x192.png" alt="Semariya Church" className="w-9 h-9 rounded-xl shadow-md border border-emerald-500/30" />
          <span className="font-display font-bold text-base tracking-tight text-white/90">
            {tr(UI_TEXT.appName, lang)}
          </span>
        </div>
        <div className="flex items-center gap-1 bg-white/10 p-1 rounded-xl backdrop-blur-md">
          <Globe className="w-3.5 h-3.5 text-emerald-400 ml-1.5" />
          <button
            type="button"
            onClick={() => setLang('hi')}
            className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
              lang === 'hi' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-300'
            }`}
          >
            हिंदी
          </button>
          <button
            type="button"
            onClick={() => setLang('en')}
            className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
              lang === 'en' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-300'
            }`}
          >
            EN
          </button>
        </div>
      </header>

      {/* Main Download Card */}
      <main className="w-full max-w-lg mx-auto px-4 py-4 flex-1 flex flex-col justify-center">
        <div className="bg-[#181B20]/90 border border-emerald-500/30 rounded-3xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl space-y-6 text-center">
          {/* App Icon + Verification Badge */}
          <div className="relative inline-block mx-auto">
            <img
              src="/pwa-512x512.png"
              alt="Semariya Church Ministry"
              className="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl mx-auto shadow-2xl ring-4 ring-emerald-500/40 bg-emerald-950 object-cover"
            />
            <div className="absolute -bottom-2 -right-2 bg-emerald-500 text-black p-1.5 rounded-full shadow-lg" title="Official Church App">
              <ShieldCheck className="w-5 h-5 text-black" />
            </div>
          </div>

          {/* App Title & Subtitle */}
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-xs font-bold">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
              <span>{lang === 'hi' ? 'ऑफिशियल Android ऐप' : 'Official Android App'}</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white leading-tight">
              {lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री' : 'Semariya Church Ministry'}
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-md mx-auto">
              {lang === 'hi'
                ? 'पवित्र बाइबिल, मसीही गीत, प्रार्थना निवेदन, चर्च सूचनाएं और लाइव संगति — अपने फोन की स्क्रीन पर पाएं।'
                : 'Holy Bible, Hymns, Prayer requests, church notices, and fellowship — right on your phone screen.'}
            </p>
          </div>

          {/* In-app Browser Notice (WhatsApp, Instagram, etc.) */}
          {isInAppBrowser && (
            <div className="rounded-2xl bg-amber-500/15 border border-amber-500/40 p-4 text-left text-xs sm:text-sm text-amber-200 space-y-2">
              <div className="flex items-start gap-2.5">
                <ExternalLink className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <span className="leading-relaxed">
                  {lang === 'hi'
                    ? 'आप किसी ऐप के अंदर हैं। 1-क्लिक में फोन में डाउनलोड करने के लिए ऊपर दाईं ओर 3 बिंदु (⋮) दबाएं और "Open in Chrome" चुनें।'
                    : 'Inside an in-app browser. Tap the 3-dot menu (⋮) at top right and choose "Open in Chrome" for direct 1-click install.'}
                </span>
              </div>
            </div>
          )}

          {/* Primary Action Button */}
          <div className="space-y-3 pt-1">
            {isInstalled ? (
              <button
                type="button"
                onClick={onContinue}
                className="w-full h-14 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-base sm:text-lg font-bold shadow-lg shadow-emerald-600/30 transition-all flex items-center justify-center gap-2.5 cursor-pointer"
              >
                <CheckCircle2 className="w-6 h-6 text-white" />
                <span>{lang === 'hi' ? 'ऐप खोलें (Open App)' : 'Open App'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleInstallClick()}
                disabled={installing}
                className="w-full h-14 rounded-2xl bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-500 hover:to-green-500 text-white text-base sm:text-lg font-bold shadow-xl shadow-emerald-700/40 transition-all flex items-center justify-center gap-3 cursor-pointer disabled:opacity-75 active:scale-[0.99]"
              >
                <Download className="w-6 h-6 text-white animate-bounce" />
                <span>
                  {installing
                    ? lang === 'hi'
                      ? 'इंस्टॉल हो रहा है...'
                      : 'Installing...'
                    : lang === 'hi'
                      ? 'Android App डाउनलोड करें (Install App)'
                      : 'Download / Install Android App'}
                </span>
              </button>
            )}

            {/* Direct APK Link (shown when Admin publishes a valid https:// APK URL) */}
            {safeApkUrl && !isInstalled && (
              <a
                href={safeApkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full h-13 rounded-2xl bg-gradient-to-r from-[#085AAC] to-blue-700 hover:from-blue-600 hover:to-blue-800 border border-blue-400/40 text-white text-sm sm:text-base font-bold flex items-center justify-center gap-2 transition-all shadow-lg"
              >
                <Smartphone className="w-5 h-5 text-blue-100" />
                <span>
                  {lang === 'hi'
                    ? `असली Android APK डाउनलोड करें${dbVersionName ? ` (v${dbVersionName})` : ''}`
                    : `Download Direct APK${dbVersionName ? ` (v${dbVersionName})` : ''}`}
                </span>
              </a>
            )}

            {/* Continue Online Button */}
            <button
              type="button"
              onClick={onContinue}
              className="w-full h-12 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-slate-200 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <span>{lang === 'hi' ? 'सीधे ऑनलाइन ब्राउज़र में खोलें' : 'Open in Browser Online'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {/* Quick Share / Copy Section */}
          <div className="pt-2 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => void handleShare()}
              className="px-4 py-2.5 rounded-xl bg-emerald-950/60 hover:bg-emerald-900/60 border border-emerald-500/30 text-emerald-300 text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer"
            >
              {copied ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? (lang === 'hi' ? 'लिंक कॉपी हो गया!' : 'Link Copied!') : lang === 'hi' ? 'लिंक कॉपी / शेयर करें' : 'Share Install Link'}</span>
            </button>
          </div>

          {/* Easy Step-by-Step Installation Instructions for Chrome */}
          <div
            id="install-instructions"
            className={`text-left rounded-2xl border p-4 sm:p-5 space-y-3 transition-all ${
              showTip
                ? 'bg-emerald-950/80 border-emerald-400 ring-2 ring-emerald-500/50'
                : 'bg-white/5 border-white/10'
            }`}
          >
            {showTip && (
              <div className="p-3 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs sm:text-sm font-semibold flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  {lang === 'hi'
                    ? 'Chrome में ऊपर 3 बिंदु (⋮) दबाएं और "Install App" या "होम स्क्रीन पर जोड़ें" चुनें।'
                    : 'Tap 3 dots (⋮) in Chrome menu and tap "Install app" or "Add to Home screen".'}
                </span>
              </div>
            )}
            <h3 className="text-sm font-bold text-emerald-300 flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-emerald-400" />
              <span>
                {isIOS
                  ? lang === 'hi'
                    ? 'iPhone / Safari में इंस्टॉल करने का तरीका:'
                    : 'How to install on iPhone (Safari):'
                  : lang === 'hi'
                    ? 'Chrome में ऐप डाउनलोड / इंस्टॉल करने के 3 आसान कदम:'
                    : '3 Easy steps in Chrome for Android:'}
              </span>
            </h3>

            {isIOS ? (
              <ol className="list-decimal list-inside space-y-2 text-xs sm:text-sm text-slate-300 leading-relaxed">
                <li>{lang === 'hi' ? 'Safari ब्राउज़र में नीचे शेयर (Share) आइकन दबाएं।' : 'Tap the Share icon in Safari toolbar.'}</li>
                <li>{lang === 'hi' ? 'नीचे स्क्रॉल करके "Add to Home Screen" पर टैप करें।' : 'Scroll down and tap "Add to Home Screen".'}</li>
                <li>{lang === 'hi' ? 'ऊपर "Add" दबाएं — ऐप तुरंत आपके फोन में आ जाएगा।' : 'Tap "Add" at top right — ready!'}</li>
              </ol>
            ) : (
              <ol className="list-decimal list-inside space-y-2 text-xs sm:text-sm text-slate-300 leading-relaxed">
                <li>
                  <strong className="text-white">{lang === 'hi' ? 'कदम 1:' : 'Step 1:'}</strong>{' '}
                  {lang === 'hi' ? 'Chrome ब्राउज़र में ऊपर दाईं ओर 3 बिंदु (⋮) दबाएं।' : 'Tap the 3 dots (⋮) menu at top right in Chrome.'}
                </li>
                <li>
                  <strong className="text-white">{lang === 'hi' ? 'कदम 2:' : 'Step 2:'}</strong>{' '}
                  {lang === 'hi' ? '"ऐप इंस्टॉल करें" या "होम स्क्रीन पर जोड़ें" (Install App / Add to Home screen) चुनें।' : 'Select "Install app" or "Add to Home screen".'}
                </li>
                <li>
                  <strong className="text-white">{lang === 'hi' ? 'कदम 3:' : 'Step 3:'}</strong>{' '}
                  {lang === 'hi' ? '"इंस्टॉल" पर क्लिक करें — ऐप आपके मोबाइल की होम स्क्रीन पर डाउनलोड हो जाएगा।' : 'Tap "Install" — the app will appear on your phone home screen.'}
                </li>
              </ol>
            )}
          </div>

          {/* Features Grid */}
          <div className="grid grid-cols-2 gap-2.5 pt-2 text-left">
            <div className="p-3 rounded-xl bg-white/5 border border-white/10 flex items-center gap-2.5">
              <BookOpen className="w-5 h-5 text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-white truncate">{lang === 'hi' ? 'पवित्र बाइबिल' : 'Holy Bible'}</div>
                <div className="text-[11px] text-slate-400">{lang === 'hi' ? 'ऑफलाइन उपलब्ध' : 'Works offline'}</div>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-white/5 border border-white/10 flex items-center gap-2.5">
              <Music className="w-5 h-5 text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-white truncate">{lang === 'hi' ? 'मसीही गीत' : 'Hymns & Songs'}</div>
                <div className="text-[11px] text-slate-400">{lang === 'hi' ? '10 गीत पुस्तकें' : '10 Songbooks'}</div>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-white/5 border border-white/10 flex items-center gap-2.5">
              <Heart className="w-5 h-5 text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-white truncate">{lang === 'hi' ? 'प्रार्थना निवेदन' : 'Prayer Requests'}</div>
                <div className="text-[11px] text-slate-400">{lang === 'hi' ? 'तुरंत सूचनाएं' : 'Instant Alerts'}</div>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-white/5 border border-white/10 flex items-center gap-2.5">
              <MessageCircle className="w-5 h-5 text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-white truncate">{lang === 'hi' ? 'चैट व कॉल्स' : 'Chat & Calls'}</div>
                <div className="text-[11px] text-slate-400">{lang === 'hi' ? 'ऑडियो / वीडियो' : 'Audio & Video'}</div>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="w-full max-w-xl mx-auto px-4 py-4 text-center text-xs text-slate-500">
        <p>{tr(UI_TEXT.appName, lang)} · {lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री डिजिटल प्लेटफॉर्म' : 'Christian Church Platform'}</p>
      </footer>
    </div>
  );
};
