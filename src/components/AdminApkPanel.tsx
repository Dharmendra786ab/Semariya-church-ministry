import React, { useEffect, useMemo, useState } from 'react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Save,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { AppLang } from '../types/models';

const DEFAULT_PACKAGE_ID = 'org.semariya.churchapp';
const DEFAULT_LIVE_URL = 'https://ais-pre-7xx6pttyj6ydy2mczmisb7-264724996768.asia-southeast1.run.app';
const PWABUILDER_URL = 'https://www.pwabuilder.com/';

function isValidHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true; // optional blank to clear
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidPackageId(raw: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(raw.trim());
}

function isValidSha256(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return trimmed
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .every((s) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(s));
}

export const AdminApkPanel: React.FC<{
  lang: AppLang;
  adminUid?: string;
  onNotify?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({ lang, adminUid, onNotify }) => {
  const [downloadUrl, setDownloadUrl] = useState('');
  const [versionName, setVersionName] = useState('1.0.0');
  const [packageId, setPackageId] = useState(DEFAULT_PACKAGE_ID);
  const [sha256Fingerprint, setSha256Fingerprint] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const liveOrigin = useMemo(() => {
    if (typeof window !== 'undefined' && window.location.origin.startsWith('https://')) {
      return window.location.origin;
    }
    return DEFAULT_LIVE_URL;
  }, []);

  const installPageUrl = `${liveOrigin}/install`;

  useEffect(() => {
    let active = true;
    getDoc(doc(db, 'appConfig', 'pwa'))
      .then((snap) => {
        if (!active) return;
        if (snap.exists()) {
          const d = snap.data() as {
            downloadUrl?: string;
            versionName?: string;
            packageId?: string;
            sha256Fingerprint?: string;
          };
          if (typeof d.downloadUrl === 'string') setDownloadUrl(d.downloadUrl);
          if (typeof d.versionName === 'string' && d.versionName.trim()) setVersionName(d.versionName);
          if (typeof d.packageId === 'string' && d.packageId.trim()) setPackageId(d.packageId);
          if (typeof d.sha256Fingerprint === 'string') setSha256Fingerprint(d.sha256Fingerprint);
        }
      })
      .catch((err) => {
        try {
          handleFirestoreError(err, OperationType.GET, 'appConfig/pwa');
        } catch {
          // ignore read error inside non-critical admin card
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const assetLinksJson = useMemo(() => {
    const cleanPkg = isValidPackageId(packageId) ? packageId.trim() : DEFAULT_PACKAGE_ID;
    const fps = sha256Fingerprint
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(s));
    const payload =
      fps.length > 0
        ? [
            {
              relation: ['delegate_permission/common.handle_all_urls'],
              target: {
                namespace: 'android_app',
                package_name: cleanPkg,
                sha256_cert_fingerprints: fps,
              },
            },
          ]
        : [
            {
              relation: ['delegate_permission/common.handle_all_urls'],
              target: {
                namespace: 'android_app',
                package_name: cleanPkg,
                sha256_cert_fingerprints: ['XX:XX:...:XX'],
              },
            },
          ];
    return JSON.stringify(payload, null, 2);
  }, [packageId, sha256Fingerprint]);

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      onNotify?.(lang === 'hi' ? 'कॉपी नहीं हो सका' : 'Could not copy', 'error');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanUrl = downloadUrl.trim();
    const cleanVersion = versionName.trim().slice(0, 32);
    const cleanPkg = packageId.trim();
    const cleanFp = sha256Fingerprint
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
      .join(', ');

    if (!isValidHttpsUrl(cleanUrl)) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया सही https:// APK डाउनलोड लिंक दर्ज करें।'
          : 'Please enter a valid https:// APK download URL.',
      );
      return;
    }
    if (!isValidPackageId(cleanPkg)) {
      setErrorMsg(
        lang === 'hi'
          ? 'सही Android Package ID दर्ज करें (जैसे org.semariya.churchapp)।'
          : 'Enter a valid Android Package ID (e.g. org.semariya.churchapp).',
      );
      return;
    }
    if (!isValidSha256(cleanFp)) {
      setErrorMsg(
        lang === 'hi'
          ? 'सही SHA-256 फ़िंगरप्रिंट दर्ज करें (कोलन सहित 32 जोड़े, जैसे AA:BB:CC:...)'
          : 'Enter a valid colon-separated SHA-256 fingerprint (32 hex pairs).',
      );
      return;
    }

    setSaving(true);
    try {
      await setDoc(doc(db, 'appConfig', 'pwa'), {
        downloadUrl: cleanUrl,
        versionName: cleanVersion || '1.0.0',
        packageId: cleanPkg,
        sha256Fingerprint: cleanFp,
        updatedAt: new Date().toISOString(),
        ...(adminUid ? { updatedBy: adminUid } : {}),
      });
      onNotify?.(
        lang === 'hi'
          ? 'APK डाउनलोड सेटिंग सेव हो गई — /install पेज तुरंत अपडेट हो गया!'
          : 'APK settings saved — /install page updated live!',
        'success',
      );
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, 'appConfig/pwa');
      } catch (wrapped) {
        const msg = wrapped instanceof Error ? wrapped.message : 'Save failed';
        setErrorMsg(msg);
      }
      onNotify?.(lang === 'hi' ? 'सेव करने में त्रुटि हुई' : 'Failed to save APK settings', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-5 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base sm:text-lg font-bold flex items-center gap-2 text-[#181B20] dark:text-white">
            <Smartphone className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <span>
              {lang === 'hi'
                ? 'असली Android APK रिलीज़ व डाउनलोड सेटअप'
                : 'Official Android APK Release & Download'}
            </span>
          </h2>
          <p className="text-xs sm:text-sm text-[#5B6270] dark:text-slate-400 leading-relaxed">
            {lang === 'hi'
              ? 'बिना WebToNative के 100% सुरक्षित Trusted Web Activity (TWA) APK बनाएं। Google लॉग इन सीधे फ़ोन अकाउंट से चलेगा।'
              : 'Build a 100% official Trusted Web Activity (TWA) APK with zero WebToNative or third-party access.'}
          </p>
        </div>
        <a
          href={PWABUILDER_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shrink-0"
        >
          <span>PWABuilder</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>

      {/* 3-Step Official APK Guide */}
      <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 p-4 space-y-2.5 text-xs sm:text-sm">
        <div className="font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>
            {lang === 'hi'
              ? '2 मिनट में असली .APK कैसे बनाएं (PWABuilder / GitHub Actions):'
              : 'How to generate the real .APK in 2 minutes (PWABuilder / GitHub Actions):'}
          </span>
        </div>
        <ol className="list-decimal list-inside space-y-1.5 text-emerald-950/90 dark:text-emerald-100/90 leading-relaxed">
          <li>
            {lang === 'hi'
              ? 'नीचे से Live App URL कॉपी करके PWABuilder.com पर डालें (या प्रोजेक्ट GitHub पर सिंक करके Actions से Build चलाएं)।'
              : 'Copy the Live App URL below into PWABuilder.com (or sync to GitHub and run the included Build Official Android APK action).'}
          </li>
          <li>
            {lang === 'hi'
              ? 'Android → Package चुनें और Package ID में org.semariya.churchapp रखकर असली .APK डाउनलोड करें।'
              : 'Choose Android Package with org.semariya.churchapp and download the signed .APK (and Play Store .AAB).'}
          </li>
          <li>
            {lang === 'hi'
              ? 'APK फ़ाइल को GitHub Release या किसी डायरेक्ट https:// होस्ट पर अपलोड करके उसका लिंक नीचे सेव करें।'
              : 'Upload the .APK to GitHub Releases or any direct https:// host and save the link below.'}
          </li>
        </ol>

        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <button
            type="button"
            onClick={() => void copyValue('liveUrl', DEFAULT_LIVE_URL)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-[#121417] border border-emerald-300 dark:border-emerald-700 text-xs font-semibold text-emerald-900 dark:text-emerald-200 cursor-pointer"
          >
            {copiedKey === 'liveUrl' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedKey === 'liveUrl' ? (lang === 'hi' ? 'कॉपी हुआ' : 'Copied') : lang === 'hi' ? 'Live App URL कॉपी करें' : 'Copy Live App URL'}</span>
          </button>
          <button
            type="button"
            onClick={() => void copyValue('installUrl', installPageUrl)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-[#121417] border border-emerald-300 dark:border-emerald-700 text-xs font-semibold text-emerald-900 dark:text-emerald-200 cursor-pointer"
          >
            {copiedKey === 'installUrl' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Download className="w-3.5 h-3.5" />}
            <span>{copiedKey === 'installUrl' ? (lang === 'hi' ? 'कॉपी हुआ' : 'Copied') : lang === 'hi' ? '/install लिंक कॉपी करें' : 'Copy /install URL'}</span>
          </button>
        </div>
      </div>

      {/* Live Save Form */}
      <form onSubmit={handleSave} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-[#475060] dark:text-slate-300 mb-1">
              {lang === 'hi' ? 'डायरेक्ट APK डाउनलोड लिंक (https://)' : 'Direct APK Download URL (https://)'}
            </label>
            <input
              type="url"
              value={downloadUrl}
              onChange={(e) => setDownloadUrl(e.target.value)}
              disabled={loading || saving}
              placeholder="https://github.com/.../semariya-church.apk"
              className="w-full h-11 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#475060] dark:text-slate-300 mb-1">
              {lang === 'hi' ? 'वर्ज़न (Version)' : 'Version'}
            </label>
            <input
              type="text"
              value={versionName}
              onChange={(e) => setVersionName(e.target.value)}
              disabled={loading || saving}
              maxLength={32}
              placeholder="1.0.0"
              className="w-full h-11 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-[#475060] dark:text-slate-300 mb-1">
              {lang === 'hi' ? 'Android Package ID' : 'Android Package ID'}
            </label>
            <input
              type="text"
              value={packageId}
              onChange={(e) => setPackageId(e.target.value)}
              disabled={loading || saving}
              placeholder={DEFAULT_PACKAGE_ID}
              className="w-full h-11 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#475060] dark:text-slate-300 mb-1">
              {lang === 'hi' ? 'SHA-256 फ़िंगरप्रिंट (फ़ुल-स्क्रीन के लिए)' : 'SHA-256 Fingerprint (for full-screen TWA)'}
            </label>
            <input
              type="text"
              value={sha256Fingerprint}
              onChange={(e) => setSha256Fingerprint(e.target.value)}
              disabled={loading || saving}
              placeholder="AA:BB:CC:DD:..."
              className="w-full h-11 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs sm:text-sm text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <p className="text-xs text-[#5B6270] dark:text-slate-400">
            {lang === 'hi'
              ? 'सेव करते ही /install पेज पर "सीधा APK डाउनलोड" बटन सभी सदस्यों को दिखने लगेगा।'
              : 'Saving activates the Direct APK Download button on /install immediately.'}
          </p>
          <button
            type="submit"
            disabled={loading || saving}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1E3A5F] hover:bg-[#162C49] text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            <span>
              {saving
                ? lang === 'hi'
                  ? 'सेव हो रहा है...'
                  : 'Saving...'
                : lang === 'hi'
                  ? 'APK सेटिंग सेव करें'
                  : 'Save APK Settings'}
            </span>
          </button>
        </div>
      </form>

      {/* Asset Links JSON Generator */}
      <div className="rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2E343C] p-3.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[#181B20] dark:text-slate-200">
            /.well-known/assetlinks.json ({lang === 'hi' ? 'फ़ुल-स्क्रीन सत्यापन' : 'Full-screen verification'})
          </span>
          <button
            type="button"
            onClick={() => void copyValue('assetlinks', assetLinksJson)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-[#1E232A] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-semibold cursor-pointer"
          >
            {copiedKey === 'assetlinks' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedKey === 'assetlinks' ? (lang === 'hi' ? 'कॉपी हुआ' : 'Copied') : lang === 'hi' ? 'JSON कॉपी' : 'Copy JSON'}</span>
          </button>
        </div>
        <pre className="text-[11px] font-mono text-[#475060] dark:text-slate-300 overflow-x-auto leading-relaxed">
          {assetLinksJson}
        </pre>
      </div>
    </div>
  );
};
