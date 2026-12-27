import React, { useEffect, useMemo, useRef, useState } from 'react';
import { doc, getDoc, setDoc, writeBatch, collection } from 'firebase/firestore';
import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  Plus,
  Share2,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { db } from '../lib/firebase';
import {
  normalizeExternalAppUrl,
  parseBulkSongsInput,
  WORSHIP_APPS_LOCAL_KEY,
  type ParsedBulkSong,
  type WorshipAppShortcut,
} from '../lib/geetHelpers';
import type { AppLang, GeetBookId, MasihiGeetCategory } from '../types/models';

function readPersonalApps(): WorshipAppShortcut[] {
  try {
    const raw = window.localStorage.getItem(WORSHIP_APPS_LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is WorshipAppShortcut => Boolean(item && typeof item.url === 'string' && typeof item.name === 'string'))
      .map((item) => ({ ...item, scope: 'personal' as const }));
  } catch {
    return [];
  }
}

function writePersonalApps(list: WorshipAppShortcut[]) {
  try {
    window.localStorage.setItem(WORSHIP_APPS_LOCAL_KEY, JSON.stringify(list.slice(0, 25)));
  } catch {
    // ignore storage errors
  }
}

interface WorshipAppsPanelProps {
  open: boolean;
  onClose: () => void;
  lang: AppLang;
  isAdmin: boolean;
  uid: string | null;
  userName: string;
  onShareApp: () => void;
  notify: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

export const WorshipAppsPanel: React.FC<WorshipAppsPanelProps> = ({
  open,
  onClose,
  lang,
  isAdmin,
  uid,
  userName,
  onShareApp,
  notify,
}) => {
  const [churchApps, setChurchApps] = useState<WorshipAppShortcut[]>([]);
  const [personalApps, setPersonalApps] = useState<WorshipAppShortcut[]>(() => readPersonalApps());
  const [loading, setLoading] = useState(false);

  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [shareToChurch, setShareToChurch] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    getDoc(doc(db, 'appConfig', 'worshipApps'))
      .then((snap) => {
        if (snap.exists() && Array.isArray(snap.data()?.apps)) {
          const rawList = snap.data().apps as WorshipAppShortcut[];
          setChurchApps(
            rawList
              .filter((x) => x && typeof x.url === 'string' && typeof x.name === 'string' && normalizeExternalAppUrl(x.url))
              .map((x) => ({ ...x, scope: 'church' as const })),
          );
        }
      })
      .catch(() => {
        // non-blocking
      })
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const combined = [...churchApps, ...personalApps];

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim().slice(0, 80);
    const safeUrl = normalizeExternalAppUrl(url);
    const cleanNote = note.trim().slice(0, 140);

    if (!cleanName) {
      notify(lang === 'hi' ? 'कृपया ऐप या वेबसाइट का नाम लिखें।' : 'Please enter an app or link name.', 'error');
      return;
    }
    if (!safeUrl) {
      notify(
        lang === 'hi'
          ? 'कृपया सही वेब/ऐप लिंक दर्ज करें (जैसे https://play.google.com/...)'
          : 'Please enter a valid http/https app or website link.',
        'error',
      );
      return;
    }

    const item: WorshipAppShortcut = {
      id: `app-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      url: safeUrl,
      note: cleanNote,
      scope: isAdmin && shareToChurch ? 'church' : 'personal',
      createdAt: new Date().toISOString(),
      addedBy: userName.slice(0, 60),
    };

    if (item.scope === 'church' && isAdmin) {
      setSaving(true);
      try {
        const nextList = [item, ...churchApps].slice(0, 25);
        await setDoc(doc(db, 'appConfig', 'worshipApps'), {
          apps: nextList,
          updatedAt: new Date().toISOString(),
          updatedBy: uid || '',
        });
        setChurchApps(nextList);
        setName('');
        setUrl('');
        setNote('');
        notify(
          lang === 'hi' ? `"${cleanName}" सभी चर्च सदस्यों के लिए जुड़ गया!` : `Added "${cleanName}" for all church members!`,
          'success',
        );
      } catch {
        notify(lang === 'hi' ? 'लिंक सहेजा नहीं जा सका।' : 'Could not save church app link.', 'error');
      } finally {
        setSaving(false);
      }
      return;
    }

    const nextPersonal = [item, ...personalApps].slice(0, 25);
    setPersonalApps(nextPersonal);
    writePersonalApps(nextPersonal);
    setName('');
    setUrl('');
    setNote('');
    notify(
      lang === 'hi' ? `"${cleanName}" आपके शॉर्टकट में जुड़ गया!` : `Saved "${cleanName}" to your shortcuts!`,
      'success',
    );
  };

  const handleRemove = async (item: WorshipAppShortcut) => {
    if (item.scope === 'church') {
      if (!isAdmin) return;
      try {
        const nextList = churchApps.filter((x) => x.id !== item.id);
        await setDoc(doc(db, 'appConfig', 'worshipApps'), {
          apps: nextList,
          updatedAt: new Date().toISOString(),
          updatedBy: uid || '',
        });
        setChurchApps(nextList);
        notify(lang === 'hi' ? 'लिंक हटा दिया गया।' : 'App link removed.', 'success');
      } catch {
        notify(lang === 'hi' ? 'लिंक नहीं हटाया जा सका।' : 'Could not remove link.', 'error');
      }
      return;
    }
    const nextPersonal = personalApps.filter((x) => x.id !== item.id);
    setPersonalApps(nextPersonal);
    writePersonalApps(nextPersonal);
    notify(lang === 'hi' ? 'लिंक हटा दिया गया।' : 'Shortcut removed.', 'success');
  };

  const handleShareShortcut = async (item: WorshipAppShortcut) => {
    const text = `${item.name}${item.note ? ` — ${item.note}` : ''}\n${item.url}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: item.name, text, url: item.url });
        return;
      }
    } catch {
      // fall back to clipboard copy
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(item.id);
      notify(lang === 'hi' ? 'ऐप लिंक कॉपी हो गया!' : 'App link copied!', 'success');
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      notify(lang === 'hi' ? 'लिंक कॉपी नहीं हो सका।' : 'Could not copy link.', 'error');
    }
  };

  return (
    <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 sm:p-5 space-y-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EFECE6] dark:border-[#262B32] pb-3">
        <div>
          <h2 className="text-sm font-bold text-[#181B20] dark:text-white flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
            {lang === 'hi' ? 'मेरे आराधना ऐप, लिंक और ऐप शेयर' : 'Saved Worship Apps, Links & Share'}
          </h2>
          <p className="text-xs text-[#78808E] mt-0.5">
            {lang === 'hi'
              ? 'यहाँ अपने पसंदीदा संगीत/गायन ऐप का ऑफिशियल लिंक (जैसे Play Store, YouTube प्लेलिस्ट या गीत वेबसाइट) सेव रखें और सीधे खोलें या शेयर करें।'
              : 'Keep official links to your favorite worship apps, playlists, or songbook sites here to open or share anytime.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onShareApp}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-semibold cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'इस ऐप को शेयर करें' : 'Share This App'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#5B6270] hover:bg-slate-100 dark:hover:bg-[#242830] cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Add App Shortcut Form */}
      <form onSubmit={handleAdd} className="grid sm:grid-cols-12 gap-2.5">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          placeholder={lang === 'hi' ? 'ऐप नाम (जैसे WorshipTape)' : 'App name (e.g. WorshipTape)'}
          className="sm:col-span-3 h-10 px-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
        />
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          maxLength={500}
          placeholder={lang === 'hi' ? 'लिंक पेस्ट करें (https://play.google.com/...)' : 'Paste URL (https://...)'}
          className="sm:col-span-4 h-10 px-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
        />
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={140}
          placeholder={lang === 'hi' ? 'छोटा विवरण (वैकल्पिक)' : 'Short note (optional)'}
          className="sm:col-span-3 h-10 px-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
        />
        <button
          type="submit"
          disabled={saving}
          className="sm:col-span-2 inline-flex items-center justify-center gap-1 h-10 px-3 rounded-xl bg-[#C59D5F] hover:bg-[#b08a4f] text-[#181B20] text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{saving ? '...' : lang === 'hi' ? 'जोड़ें' : 'Save'}</span>
        </button>
        {isAdmin && (
          <label className="sm:col-span-12 flex items-center gap-2 text-xs text-[#5B6270] dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={shareToChurch}
              onChange={(e) => setShareToChurch(e.target.checked)}
              className="rounded border-[#D9D3C7]"
            />
            <span>
              {lang === 'hi'
                ? 'सभी चर्च सदस्यों के लिए साझा करें (Admin)'
                : 'Share with all church members (Admin)'}
            </span>
          </label>
        )}
      </form>

      {/* Saved Apps Grid */}
      {loading && combined.length === 0 ? (
        <div className="text-xs text-[#78808E] py-2">
          {lang === 'hi' ? 'लोड हो रहा है...' : 'Loading saved apps...'}
        </div>
      ) : combined.length === 0 ? (
        <div className="text-xs text-[#78808E] bg-[#FAF9F6] dark:bg-[#121417] rounded-xl p-3 border border-dashed border-[#D9D3C7] dark:border-[#2E343C]">
          {lang === 'hi'
            ? 'अभी कोई बाहरी ऐप लिंक नहीं जोड़ा गया है। ऊपर अपना Play Store, YouTube या गीत वेबसाइट लिंक जोड़ें।'
            : 'No external app shortcuts saved yet. Add a Play Store, YouTube, or songbook link above.'}
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {combined.map((item) => {
            const safeHref = normalizeExternalAppUrl(item.url);
            if (!safeHref) return null;
            return (
              <div
                key={`${item.scope}-${item.id}`}
                className="rounded-xl border border-[#E7E1D7] dark:border-[#2A2E35] bg-[#FAF9F6] dark:bg-[#121417] p-3 flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#181B20] dark:text-white flex items-center gap-1.5 truncate">
                      <Link2 className="w-3.5 h-3.5 text-[#1E3A5F] dark:text-[#C59D5F] shrink-0" />
                      <span className="truncate">{item.name}</span>
                    </div>
                    {item.note && (
                      <p className="text-[11px] text-[#5B6270] dark:text-slate-400 line-clamp-1 mt-0.5">
                        {item.note}
                      </p>
                    )}
                    <p className="text-[10px] text-[#78808E] mt-0.5">
                      {item.scope === 'church'
                        ? lang === 'hi' ? 'चर्च साझा लिंक' : 'Church shared'
                        : lang === 'hi' ? 'व्यक्तिगत शॉर्टकट' : 'Personal shortcut'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-[#EAE5DC] dark:border-[#242830]">
                  <a
                    href={safeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1E3A5F] text-white text-[11px] font-semibold hover:bg-[#142944]"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>{lang === 'hi' ? 'खोलें' : 'Open'}</span>
                  </a>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleShareShortcut(item)}
                      className="p-1.5 rounded-lg text-[#5B6270] hover:text-[#1E3A5F] dark:hover:text-white cursor-pointer"
                      title={lang === 'hi' ? 'शेयर करें' : 'Share'}
                    >
                      {copiedId === item.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    {(item.scope === 'personal' || isAdmin) && (
                      <button
                        type="button"
                        onClick={() => void handleRemove(item)}
                        className="p-1.5 rounded-lg text-[#78808E] hover:text-red-600 cursor-pointer"
                        title={lang === 'hi' ? 'हटाएं' : 'Remove'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface GeetBulkImportModalProps {
  open: boolean;
  onClose: () => void;
  lang: AppLang;
  uid: string | null;
  authorName: string;
  defaultBookId: GeetBookId;
  books: Array<{ id: GeetBookId; titleHi: string; titleEn: string }>;
  categories: Array<{ id: MasihiGeetCategory; hi: string; en: string }>;
  getNextNumberForBook: (bId: GeetBookId) => number;
  onImported: () => Promise<void>;
  notify: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

export const GeetBulkImportModal: React.FC<GeetBulkImportModalProps> = ({
  open,
  onClose,
  lang,
  uid,
  authorName,
  defaultBookId,
  books,
  categories,
  getNextNumberForBook,
  onImported,
  notify,
}) => {
  const [targetBookId, setTargetBookId] = useState<GeetBookId>(defaultBookId);
  const [targetCategory, setTargetCategory] = useState<MasihiGeetCategory>('praise');
  const [rawText, setRawText] = useState('');
  const [fileName, setFileName] = useState('');
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setTargetBookId(defaultBookId);
    }
  }, [open, defaultBookId]);

  const parsedSongs: ParsedBulkSong[] = useMemo(() => {
    if (!rawText.trim()) return [];
    return parseBulkSongsInput(
      rawText,
      targetBookId,
      targetCategory,
      getNextNumberForBook(targetBookId),
      fileName,
    );
  }, [rawText, targetBookId, targetCategory, getNextNumberForBook, fileName]);

  if (!open) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      notify(lang === 'hi' ? 'फाइल अधिकतम 2MB की होनी चाहिए।' : 'File must be under 2MB.', 'error');
      return;
    }
    try {
      const content = await file.text();
      setFileName(file.name);
      setRawText(content);
    } catch {
      notify(lang === 'hi' ? 'फाइल पढ़ी नहीं जा सकी।' : 'Could not read file.', 'error');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleImport = async () => {
    if (!uid) {
      notify(lang === 'hi' ? 'गीत जोड़ने के लिए पहले लॉग इन करें।' : 'Please sign in first.', 'error');
      return;
    }
    if (parsedSongs.length === 0) {
      notify(
        lang === 'hi'
          ? 'सही फॉर्मेट में कम से कम 1 गीत पेस्ट या अपलोड करें।'
          : 'Please paste or upload at least 1 valid song.',
        'error',
      );
      return;
    }

    setImporting(true);
    try {
      const now = new Date().toISOString();
      const safeAuthor = (authorName || 'Member').trim().slice(0, 120) || 'Member';
      const CHUNK = 20;
      for (let i = 0; i < parsedSongs.length; i += CHUNK) {
        const batch = writeBatch(db);
        const slice = parsedSongs.slice(i, i + CHUNK);
        for (const s of slice) {
          const ref = doc(collection(db, 'masihiGeet'));
          batch.set(ref, {
            bookId: s.bookId,
            number: s.number,
            category: s.category,
            titleHi: s.titleHi,
            titleEn: s.titleEn,
            credit: s.credit,
            scriptureRef: s.scriptureRef,
            lyricsHi: s.lyricsHi,
            lyricsEn: s.lyricsEn,
            authorId: uid.slice(0, 128),
            authorName: safeAuthor,
            isDeleted: false,
            createdAt: now,
            updatedAt: now,
          });
        }
        await batch.commit();
      }
      notify(
        lang === 'hi'
          ? `${parsedSongs.length} गीत सफलतापूर्वक जोड़ दिए गए!`
          : `Successfully imported ${parsedSongs.length} songs!`,
        'success',
      );
      setRawText('');
      setFileName('');
      onClose();
      await onImported();
    } catch {
      notify(
        lang === 'hi' ? 'इम्पोर्ट करते समय त्रुटि हुई। कृपया पुनः प्रयास करें।' : 'Import failed. Please check format and retry.',
        'error',
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[85] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => !importing && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#EFECE6] dark:border-[#262B32] pb-3">
          <h2 className="text-base font-bold text-[#181B20] dark:text-white flex items-center gap-2">
            <Upload className="w-5 h-5 text-[#1E3A5F] dark:text-[#C59D5F]" />
            {lang === 'hi' ? 'बल्क गीत इम्पोर्ट (JSON / CSV / TXT)' : 'Bulk Import Songs (JSON / CSV / TXT)'}
          </h2>
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#5B6270] hover:bg-slate-100 dark:hover:bg-[#242830] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[#5B6270] dark:text-slate-400 leading-relaxed">
          {lang === 'hi'
            ? 'अपनी चर्च की गीत फाइल (.txt, .csv या .json) अपलोड करें या सीधे गीत पेस्ट करें। कई गीतों को "---" लाइन से अलग करें (पहली लाइन शीर्षक, बाकी बोल)।'
            : 'Upload your church songbook file (.txt, .csv, or .json) or paste songs directly. Separate multiple plain-text songs with a "---" line (first line = title, rest = lyrics).'}
        </p>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] font-medium text-[#78808E] mb-1 block">
              {lang === 'hi' ? 'डिफ़ॉल्ट पुस्तक' : 'Default Book'}
            </label>
            <select
              value={targetBookId}
              onChange={(e) => setTargetBookId(e.target.value as GeetBookId)}
              className="w-full h-10 px-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            >
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {lang === 'hi' ? b.titleHi : b.titleEn}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#78808E] mb-1 block">
              {lang === 'hi' ? 'डिफ़ॉल्ट विषय' : 'Default Category'}
            </label>
            <select
              value={targetCategory}
              onChange={(e) => setTargetCategory(e.target.value as MasihiGeetCategory)}
              className="w-full h-10 px-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {lang === 'hi' ? c.hi : c.en}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.csv,.json,text/plain,text/csv,application/json"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-semibold hover:border-[#1E3A5F] cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'फाइल चुनें (.txt/.csv/.json)' : 'Choose File (.txt/.csv/.json)'}</span>
          </button>
          {fileName && (
            <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium truncate max-w-[220px]">
              {fileName}
            </span>
          )}
        </div>

        <textarea
          rows={9}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder={
            lang === 'hi'
              ? 'उदाहरण:\nयीशु तेरी स्तुति हो\nस्थायी: यीशु तेरी स्तुति हो, महिमा तेरी हो\n---\nधन्यवाद प्रभु\nस्थायी: धन्यवाद, धन्यवाद प्रभु जी...'
              : 'Example:\nPraise You Jesus\nChorus: Praise You Jesus, all glory to You\n---\nThank You Lord\nChorus: Thank You, thank You Lord...'
          }
          className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-mono leading-relaxed"
        />

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-xs font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">
            {parsedSongs.length > 0
              ? lang === 'hi'
                ? `✓ ${parsedSongs.length} गीत इम्पोर्ट के लिए तैयार हैं`
                : `✓ ${parsedSongs.length} songs ready to import`
              : lang === 'hi'
                ? 'कोई गीत पहचाना नहीं गया'
                : 'No valid songs detected yet'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={importing}
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
            >
              {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={importing || parsedSongs.length === 0}
              onClick={() => void handleImport()}
              className="px-5 py-2 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {importing
                ? lang === 'hi' ? 'इम्पोर्ट हो रहा है...' : 'Importing...'
                : lang === 'hi' ? `${parsedSongs.length} गीत जोड़ें` : `Import ${parsedSongs.length} Songs`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
