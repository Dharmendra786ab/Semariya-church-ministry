import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Heart,
  Library,
  Music,
  Pencil,
  Play,
  Plus,
  Search,
  Share2,
  Smartphone,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useApp } from '../components/AppContext';
import { useWakeLock } from '../lib/useWakeLock';
import { matchesSongQuery, normalizeExternalAppUrl } from '../lib/geetHelpers';
import { GeetBulkImportModal, WorshipAppsPanel } from '../components/GeetExtras';
import type { GeetBookId, MasihiGeetCategory, MasihiGeetRecord } from '../types/models';

interface BookJsonShape {
  bookId?: GeetBookId;
  titleHi: string;
  titleEn: string;
  version: string;
  songs: Array<{
    id: string;
    number: number;
    category: MasihiGeetCategory;
    titleHi: string;
    titleEn: string;
    author?: string;
    scriptureRef?: string;
    lyricsHi: string;
    lyricsEn: string;
  }>;
}

interface BookDefinition {
  id: GeetBookId;
  url: string;
  cacheKey: string;
  fileName: string;
  titleHi: string;
  titleEn: string;
  shortHi: string;
  shortEn: string;
  descHi: string;
  descEn: string;
  accentBg: string;
  accentText: string;
}

const BOOKS: BookDefinition[] = [
  {
    id: 'masihi',
    url: '/geet/masihi-geet-book.json',
    cacheKey: 'semariya_geet_book_cache_v1',
    fileName: 'masihi-geet-book.html',
    titleHi: 'मसीही गीत संग्रह',
    titleEn: 'Masihi Geet Book',
    shortHi: 'मसीही गीत',
    shortEn: 'Masihi Geet',
    descHi: 'क्लासिक स्तुति, आराधना और भजन गीत',
    descEn: 'Classic praise, grace & devotion hymns',
    accentBg: 'bg-[#EEF3F8] dark:bg-[#1D2B3D]',
    accentText: 'text-[#1E3A5F] dark:text-[#C59D5F]',
  },
  {
    id: 'bagheli',
    url: '/geet/bagheli-geetmala.json',
    cacheKey: 'semariya_geet_book_bagheli_v1',
    fileName: 'bagheli-geetmala.html',
    titleHi: 'बघेली गीत माला',
    titleEn: 'Bagheli Geetmala',
    shortHi: 'बघेली गीत',
    shortEn: 'Bagheli',
    descHi: 'बघेली बोली के आराधना व प्रार्थना गीत',
    descEn: 'Devotional hymns in Bagheli dialect',
    accentBg: 'bg-[#FDF4E7] dark:bg-[#332718]',
    accentText: 'text-[#9A6324] dark:text-[#E5B873]',
  },
  {
    id: 'aradhana',
    url: '/geet/aradhana-stuti-book.json',
    cacheKey: 'semariya_geet_book_aradhana_v1',
    fileName: 'aradhana-stuti-book.html',
    titleHi: 'आराधना एवं स्तुति संग्रह',
    titleEn: 'Worship & Praise Book',
    shortHi: 'आराधना',
    shortEn: 'Worship',
    descHi: 'रविवार संगति और स्तुति के गीत',
    descEn: 'Congregational worship & praise songs',
    accentBg: 'bg-[#ECF6F1] dark:bg-[#182E26]',
    accentText: 'text-[#1D6B4F] dark:text-[#6AD1A6]',
  },
  {
    id: 'bhajan',
    url: '/geet/bhajan-devotional-book.json',
    cacheKey: 'semariya_geet_book_bhajan_v1',
    fileName: 'bhajan-devotional-book.html',
    titleHi: 'संध्या एवं भजन गीत',
    titleEn: 'Devotional & Psalm Hymns',
    shortHi: 'भजन गीत',
    shortEn: 'Psalms',
    descHi: 'भजन संहिता, प्रातः व संध्या प्रार्थना गीत',
    descEn: 'Psalm meditations & quiet prayer hymns',
    accentBg: 'bg-[#F5EFF8] dark:bg-[#2A2033]',
    accentText: 'text-[#6A3B82] dark:text-[#CFA6E6]',
  },
  {
    id: 'ccf',
    url: '/geet/ccf-hindi-song-book.json',
    cacheKey: 'semariya_geet_book_ccf_v1',
    fileName: 'ccf-hindi-song-book.html',
    titleHi: 'CCF हिंदी गीत पुस्तक',
    titleEn: 'CCF Hindi Song Book',
    shortHi: 'CCF हिंदी',
    shortEn: 'CCF Hindi',
    descHi: 'CCF हिंदी गीत संग्रह (अपनी फाइल से इम्पोर्ट करें)',
    descEn: 'CCF Hindi collection (import your own songs)',
    accentBg: 'bg-[#EEF4FF] dark:bg-[#1B253A]',
    accentText: 'text-[#244E9C] dark:text-[#8FB4FF]',
  },
  {
    id: 'hindi_worship',
    url: '/geet/hindi-worship-song-book.json',
    cacheKey: 'semariya_geet_book_hindi_worship_v1',
    fileName: 'hindi-worship-song-book.html',
    titleHi: 'हिंदी आराधना गीत',
    titleEn: 'Hindi Worship Song Book',
    shortHi: 'हिंदी आराधना',
    shortEn: 'Hindi Worship',
    descHi: 'हिंदी आराधना गीत संग्रह (अपनी फाइल से इम्पोर्ट करें)',
    descEn: 'Hindi worship collection (import your own songs)',
    accentBg: 'bg-[#FFF1EB] dark:bg-[#35211A]',
    accentText: 'text-[#B24722] dark:text-[#F4A68B]',
  },
  {
    id: 'kailbari',
    url: '/geet/kailbari-church-aradhana-geet.json',
    cacheKey: 'semariya_geet_book_kailbari_v1',
    fileName: 'kailbari-church-aradhana-geet.html',
    titleHi: 'कैलवारी चर्च आराधना गीत',
    titleEn: 'Kailbari Church Aradhana Geet',
    shortHi: 'कैलवारी चर्च',
    shortEn: 'Kailbari',
    descHi: 'कैलवारी चर्च आराधना संग्रह (अपनी फाइल से इम्पोर्ट करें)',
    descEn: 'Kailbari Church collection (import your own songs)',
    accentBg: 'bg-[#FDEFF3] dark:bg-[#351D26]',
    accentText: 'text-[#9B294E] dark:text-[#F29CB8]',
  },
  {
    id: 'christian',
    url: '/geet/christian-song-book.json',
    cacheKey: 'semariya_geet_book_christian_v1',
    fileName: 'christian-song-book.html',
    titleHi: 'क्रिश्चियन सॉन्ग बुक',
    titleEn: 'Christian Song Book',
    shortHi: 'क्रिश्चियन बुक',
    shortEn: 'Christian Book',
    descHi: 'क्रिश्चियन सॉन्ग बुक (अपनी फाइल से इम्पोर्ट करें)',
    descEn: 'Christian songbook (import your own songs)',
    accentBg: 'bg-[#ECF6F7] dark:bg-[#192D30]',
    accentText: 'text-[#186872] dark:text-[#7CD3DF]',
  },
  {
    id: 'madhur',
    url: '/geet/masihi-madhur-geet.json',
    cacheKey: 'semariya_geet_book_madhur_v1',
    fileName: 'masihi-madhur-geet.html',
    titleHi: 'मसीही मधुर गीत',
    titleEn: 'Masihi Madhur Geet',
    shortHi: 'मधुर गीत',
    shortEn: 'Madhur Geet',
    descHi: 'मसीही मधुर गीत संग्रह (अपनी फाइल से इम्पोर्ट करें)',
    descEn: 'Masihi Madhur Geet (import your own songs)',
    accentBg: 'bg-[#F8F3E6] dark:bg-[#302919]',
    accentText: 'text-[#876214] dark:text-[#E7C87D]',
  },
  {
    id: 'ajadi',
    url: '/geet/ajadi-ke-geet.json',
    cacheKey: 'semariya_geet_book_ajadi_v1',
    fileName: 'ajadi-ke-geet.html',
    titleHi: 'आजादी के गीत',
    titleEn: 'Ajadi Ke Geet',
    shortHi: 'आजादी गीत',
    shortEn: 'Ajadi Geet',
    descHi: 'आजादी के गीत संग्रह (अपनी फाइल से इम्पोर्ट करें)',
    descEn: 'Ajadi Ke Geet (import your own songs)',
    accentBg: 'bg-[#F1F5EC] dark:bg-[#212A1C]',
    accentText: 'text-[#436B2C] dark:text-[#9FD082]',
  },
];

const BOOK_MAP: Record<GeetBookId, BookDefinition> = BOOKS.reduce(
  (acc, b) => {
    acc[b.id] = b;
    return acc;
  },
  {} as Record<GeetBookId, BookDefinition>,
);

const VALID_BOOK_IDS: GeetBookId[] = [
  'masihi',
  'bagheli',
  'aradhana',
  'bhajan',
  'ccf',
  'hindi_worship',
  'kailbari',
  'christian',
  'madhur',
  'ajadi',
];
const FAVORITES_KEY = 'semariya_geet_favorites';

const CATEGORY_META: Record<MasihiGeetCategory, { hi: string; en: string }> = {
  praise: { hi: 'स्तुति एवं आराधना', en: 'Praise & Worship' },
  grace: { hi: 'अनुग्रह एवं उद्धार', en: 'Grace & Salvation' },
  prayer: { hi: 'प्रार्थना एवं सहारा', en: 'Prayer & Comfort' },
  cross: { hi: 'क्रूस एवं बलिदान', en: 'Cross & Sacrifice' },
  easter: { hi: 'पुनरुत्थान', en: 'Resurrection' },
  christmas: { hi: 'क्रिसमस', en: 'Christmas' },
  spirit: { hi: 'पवित्र आत्मा', en: 'Holy Spirit' },
  psalm: { hi: 'भजन गीत', en: 'Psalm Hymns' },
  fellowship: { hi: 'संगति एवं विदाई', en: 'Fellowship' },
  other: { hi: 'अन्य गीत', en: 'Other' },
};

const ALL_CATEGORIES: MasihiGeetCategory[] = [
  'praise',
  'grace',
  'prayer',
  'cross',
  'easter',
  'christmas',
  'spirit',
  'psalm',
  'fellowship',
  'other',
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeBookId(val: unknown): GeetBookId {
  return typeof val === 'string' && VALID_BOOK_IDS.includes(val as GeetBookId)
    ? (val as GeetBookId)
    : 'masihi';
}

function makeFavoriteDocId(uid: string, songId: string): string {
  return `${uid}_${songId}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}

function readLocalFavorites(): string[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeLocalFavorites(ids: string[]) {
  try {
    window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota errors
  }
}

function mapBookJsonToRecords(book: BookDefinition, parsed: BookJsonShape): MasihiGeetRecord[] {
  return (parsed.songs || []).map((s) => ({
    id: s.id,
    bookId: book.id,
    number: Number(s.number) || 0,
    category: s.category || 'praise',
    titleHi: s.titleHi || '',
    titleEn: s.titleEn || '',
    credit: s.author || '',
    scriptureRef: s.scriptureRef || '',
    lyricsHi: s.lyricsHi || '',
    lyricsEn: s.lyricsEn || '',
    authorId: 'builtin',
    authorName: book.titleEn,
    source: 'book',
    isDeleted: false,
    createdAt: '',
    updatedAt: '',
  }));
}

export const MasihiGeetView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    isAdmin,
    isPastorOrAdmin,
    isSuperAdmin,
    lang,
    notify,
    activeTab,
    registerBackHandler,
    pushBackState,
  } = useApp();

  const [bookSongsById, setBookSongsById] = useState<Record<GeetBookId, MasihiGeetRecord[]>>({
    masihi: [],
    bagheli: [],
    aradhana: [],
    bhajan: [],
    ccf: [],
    hindi_worship: [],
    kailbari: [],
    christian: [],
    madhur: [],
    ajadi: [],
  });
  const [customSongs, setCustomSongs] = useState<MasihiGeetRecord[]>([]);
  const [loadingBooks, setLoadingBooks] = useState(true);
  const [loadingCustom, setLoadingCustom] = useState(true);

  const [selectedBook, setSelectedBook] = useState<'all' | GeetBookId>('all');
  const [tab, setTab] = useState<'all' | 'custom' | 'favorites'>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MasihiGeetCategory>('all');
  const [searchText, setSearchText] = useState('');

  const [favorites, setFavorites] = useState<string[]>(() => readLocalFavorites());
  const [activeSongId, setActiveSongId] = useState<string | null>(null);
  const [readerLang, setReaderLang] = useState<'hi' | 'en' | 'both'>(lang);
  const [fontSize, setFontSize] = useState<number>(17);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    setReaderLang(lang);
  }, [lang]);

  // Read-aloud state
  const [speaking, setSpeaking] = useState(false);
  const speechActiveRef = useRef(false);

  // Add / Edit song modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingSong, setEditingSong] = useState<MasihiGeetRecord | null>(null);
  const [savingSong, setSavingSong] = useState(false);
  const [draftBookId, setDraftBookId] = useState<GeetBookId>('masihi');
  const [draftNumber, setDraftNumber] = useState('');
  const [draftCategory, setDraftCategory] = useState<MasihiGeetCategory>('praise');
  const [draftTitleHi, setDraftTitleHi] = useState('');
  const [draftTitleEn, setDraftTitleEn] = useState('');
  const [draftScripture, setDraftScripture] = useState('');
  const [draftCredit, setDraftCredit] = useState('');
  const [draftLyricsHi, setDraftLyricsHi] = useState('');
  const [draftLyricsEn, setDraftLyricsEn] = useState('');

  // In-app delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<MasihiGeetRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Worship apps / links drawer & bulk import modal
  const [appsPanelOpen, setAppsPanelOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [shareAppUrl, setShareAppUrl] = useState('');

  useEffect(() => {
    getDoc(doc(db, 'appConfig', 'pwa'))
      .then((snap) => {
        const raw = snap.exists() ? String(snap.data()?.downloadUrl || '') : '';
        const safe = normalizeExternalAppUrl(raw);
        if (safe) setShareAppUrl(safe);
      })
      .catch(() => {});
  }, []);

  const handleShareApp = useCallback(async () => {
    const appUrl = shareAppUrl || (typeof window !== 'undefined' ? `${window.location.origin}/install` : '');
    const title = lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री ऐप' : 'Semariya Church Ministry App';
    const text =
      lang === 'hi'
        ? `सेमरिया चर्च मिनिस्ट्री ऐप — इस लिंक पर क्लिक करके सीधे अपने फोन की होम स्क्रीन पर इंस्टॉल करें:\n${appUrl}`
        : `Semariya Church Ministry App — tap this link to install directly to your home screen:\n${appUrl}`;
    try {
      if (navigator.share) {
        await navigator.share({ title, text, url: appUrl });
        return;
      }
    } catch {
      // fall back to clipboard copy
    }
    try {
      await navigator.clipboard.writeText(text);
      notify(lang === 'hi' ? 'ऐप शेयर लिंक कॉपी हो गया! WhatsApp या कहीं भी भेजें।' : 'App share link copied!', 'success');
    } catch {
      notify(lang === 'hi' ? 'लिंक कॉपी नहीं हो सका।' : 'Could not copy app link.', 'error');
    }
  }, [shareAppUrl, lang, notify]);

  const stopSpeech = useCallback(() => {
    speechActiveRef.current = false;
    setSpeaking(false);
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // Ignore synthesis errors on restricted browsers
    }
  }, []);

  useEffect(() => {
    return () => stopSpeech();
  }, [stopSpeech]);

  // Load all 4 installed offline hymnbooks (cache-first + network refresh)
  useEffect(() => {
    let active = true;
    const initialCached: Record<GeetBookId, MasihiGeetRecord[]> = {
      masihi: [],
      bagheli: [],
      aradhana: [],
      bhajan: [],
      ccf: [],
      hindi_worship: [],
      kailbari: [],
      christian: [],
      madhur: [],
      ajadi: [],
    };
    let hadCache = false;
    for (const book of BOOKS) {
      try {
        const cached = window.localStorage.getItem(book.cacheKey);
        if (cached) {
          const parsed = JSON.parse(cached) as BookJsonShape;
          if (parsed?.songs?.length) {
            initialCached[book.id] = mapBookJsonToRecords(book, parsed);
            hadCache = true;
          }
        }
      } catch {
        // Ignore corrupted local cache
      }
    }
    if (hadCache) {
      setBookSongsById(initialCached);
      setLoadingBooks(false);
    }

    Promise.all(
      BOOKS.map(async (book) => {
        try {
          const res = await fetch(book.url);
          if (!res.ok) throw new Error(`Book fetch failed: ${book.id}`);
          const data = (await res.json()) as BookJsonShape;
          try {
            window.localStorage.setItem(book.cacheKey, JSON.stringify(data));
          } catch {
            // Ignore storage quota issues
          }
          return { bookId: book.id, songs: mapBookJsonToRecords(book, data) };
        } catch (err) {
          console.error(`Hymnbook load error (${book.id}):`, err);
          return null;
        }
      }),
    )
      .then((results) => {
        if (!active) return;
        setBookSongsById((prev) => {
          const next = { ...prev };
          for (const item of results) {
            if (item && item.songs.length > 0) {
              next[item.bookId] = item.songs;
            }
          }
          return next;
        });
      })
      .finally(() => {
        if (active) setLoadingBooks(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Load user-added songs stored in Firestore (supports legacy docs without bookId -> 'masihi')
  const loadCustomSongs = useCallback(async () => {
    if (!firebaseUser) {
      setLoadingCustom(false);
      return;
    }
    setLoadingCustom(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'masihiGeet'), where('isDeleted', '==', false), limit(500)),
      );
      const list: MasihiGeetRecord[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          bookId: normalizeBookId(data.bookId),
          number: Number(data.number) || 0,
          category: (data.category as MasihiGeetCategory) || 'praise',
          titleHi: String(data.titleHi || ''),
          titleEn: String(data.titleEn || ''),
          credit: data.credit ? String(data.credit) : '',
          scriptureRef: data.scriptureRef ? String(data.scriptureRef) : '',
          lyricsHi: String(data.lyricsHi || ''),
          lyricsEn: String(data.lyricsEn || ''),
          authorId: String(data.authorId || ''),
          authorName: String(data.authorName || 'Member'),
          source: 'custom',
          replacesBuiltInId: data.replacesBuiltInId ? String(data.replacesBuiltInId) : undefined,
          hiddenBuiltIn: Boolean(data.hiddenBuiltIn),
          isDeleted: Boolean(data.isDeleted),
          createdAt: String(data.createdAt || ''),
          updatedAt: String(data.updatedAt || ''),
        };
      });
      setCustomSongs(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'masihiGeet');
    } finally {
      setLoadingCustom(false);
    }
  }, [firebaseUser]);

  // Load cloud-synced favorites across all books for signed-in user
  const loadFavorites = useCallback(async () => {
    if (!firebaseUser) return;
    try {
      const snap = await getDocs(
        query(collection(db, 'geetFavorites'), where('ownerId', '==', firebaseUser.uid), limit(300)),
      );
      const cloudIds = snap.docs
        .map((d) => String(d.data().songId || ''))
        .filter(Boolean);
      setFavorites((prev) => {
        const merged = Array.from(new Set([...cloudIds, ...prev]));
        writeLocalFavorites(merged);
        return merged;
      });
    } catch (err) {
      console.warn('Geet favorites load fallback to local cache:', err);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void loadCustomSongs();
  }, [loadCustomSongs]);

  useEffect(() => {
    void loadFavorites();
  }, [loadFavorites]);

  const builtInSongs = useMemo(
    () => BOOKS.flatMap((b) => bookSongsById[b.id] || []),
    [bookSongsById],
  );

  const allSongs = useMemo(() => {
    const overriddenBuiltInIds = new Set<string>();
    const visibleCustom: MasihiGeetRecord[] = [];
    for (const cs of customSongs) {
      if (cs.replacesBuiltInId) {
        overriddenBuiltInIds.add(cs.replacesBuiltInId);
      }
      if (!cs.hiddenBuiltIn) {
        visibleCustom.push(cs);
      }
    }
    const visibleBuiltIn = builtInSongs.filter((bs) => !overriddenBuiltInIds.has(bs.id));
    return [...visibleBuiltIn, ...visibleCustom].sort((a, b) => {
      if (selectedBook === 'all' && a.bookId !== b.bookId) {
        return VALID_BOOK_IDS.indexOf(a.bookId) - VALID_BOOK_IDS.indexOf(b.bookId);
      }
      if (a.number !== b.number) return a.number - b.number;
      return (a.titleHi || a.titleEn).localeCompare(b.titleHi || b.titleEn);
    });
  }, [builtInSongs, customSongs, selectedBook]);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  const bookStats = useMemo(() => {
    const stats: Record<GeetBookId, { total: number; custom: number; favs: number }> = {
      masihi: { total: 0, custom: 0, favs: 0 },
      bagheli: { total: 0, custom: 0, favs: 0 },
      aradhana: { total: 0, custom: 0, favs: 0 },
      bhajan: { total: 0, custom: 0, favs: 0 },
      ccf: { total: 0, custom: 0, favs: 0 },
      hindi_worship: { total: 0, custom: 0, favs: 0 },
      kailbari: { total: 0, custom: 0, favs: 0 },
      christian: { total: 0, custom: 0, favs: 0 },
      madhur: { total: 0, custom: 0, favs: 0 },
      ajadi: { total: 0, custom: 0, favs: 0 },
    };
    for (const s of allSongs) {
      const b = stats[s.bookId] || stats.masihi;
      b.total += 1;
      if (s.source === 'custom') b.custom += 1;
      if (favoriteSet.has(s.id)) b.favs += 1;
    }
    return stats;
  }, [allSongs, favoriteSet]);

  const totalFavsInAllBooks = useMemo(
    () => allSongs.filter((s) => favoriteSet.has(s.id)).length,
    [allSongs, favoriteSet],
  );

  const getNextNumberForBook = useCallback(
    (bId: GeetBookId) => {
      const maxNum = allSongs
        .filter((s) => s.bookId === bId)
        .reduce((acc, s) => (s.number > acc ? s.number : acc), 0);
      return Math.min(10000, maxNum + 1);
    },
    [allSongs],
  );

  const filteredSongs = useMemo(() => {
    return allSongs.filter((song) => {
      if (selectedBook !== 'all' && song.bookId !== selectedBook) return false;
      if (tab === 'custom' && song.source !== 'custom') return false;
      if (tab === 'favorites' && !favoriteSet.has(song.id)) return false;
      if (categoryFilter !== 'all' && song.category !== categoryFilter) return false;
      const bMeta = BOOK_MAP[song.bookId];
      return matchesSongQuery(song, searchText, bMeta?.titleHi || '', bMeta?.titleEn || '');
    });
  }, [allSongs, selectedBook, tab, categoryFilter, searchText, favoriteSet]);

  const activeSongIndex = useMemo(
    () => (activeSongId ? filteredSongs.findIndex((s) => s.id === activeSongId) : -1),
    [activeSongId, filteredSongs],
  );
  const activeSong = useMemo(
    () => (activeSongId ? allSongs.find((s) => s.id === activeSongId) || null : null),
    [activeSongId, allSongs],
  );

  useWakeLock((activeTab === 'geet' && Boolean(activeSong)) || speaking);

  useEffect(() => {
    if (activeTab !== 'geet' || !activeSongId) return;
    return registerBackHandler(() => {
      if (speechActiveRef.current) {
        speechActiveRef.current = false;
        setSpeaking(false);
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
        }
      }
      setActiveSongId(null);
      return true;
    });
  }, [activeTab, activeSongId, registerBackHandler]);

  const toggleFavorite = async (song: MasihiGeetRecord) => {
    const isCurrentlyFav = favoriteSet.has(song.id);
    const nextIds = isCurrentlyFav
      ? favorites.filter((id) => id !== song.id)
      : [...favorites, song.id];

    // Optimistic update + offline cache
    setFavorites(nextIds);
    writeLocalFavorites(nextIds);

    const bMeta = BOOK_MAP[song.bookId] || BOOK_MAP.masihi;
    notify(
      isCurrentlyFav
        ? lang === 'hi'
          ? `"${song.titleHi || song.titleEn}" पसंदीदा से हटाया गया।`
          : `Removed "${song.titleEn || song.titleHi}" from favorites.`
        : lang === 'hi'
          ? `"${song.titleHi || song.titleEn}" (${bMeta.shortHi}) पसंदीदा में जोड़ा गया!`
          : `Added "${song.titleEn || song.titleHi}" (${bMeta.shortEn}) to favorites!`,
      'success',
    );

    // Sync to Firestore if signed in
    if (firebaseUser) {
      const safeSongId = song.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      if (!safeSongId) return;
      const favId = makeFavoriteDocId(firebaseUser.uid, safeSongId);
      const favRef = doc(db, 'geetFavorites', favId);
      try {
        if (isCurrentlyFav) {
          await deleteDoc(favRef);
        } else {
          await setDoc(favRef, {
            ownerId: firebaseUser.uid.slice(0, 128),
            songId: safeSongId,
            bookId: song.bookId,
            createdAt: new Date().toISOString(),
          });
        }
      } catch (err) {
        console.warn('Favorite cloud sync warning:', err);
      }
    }
  };

  const formatSongPlainText = (song: MasihiGeetRecord, mode: 'hi' | 'en' | 'both'): string => {
    const lines: string[] = [];
    const bMeta = BOOK_MAP[song.bookId] || BOOK_MAP.masihi;
    const primaryTitle = mode === 'en' ? (song.titleEn || song.titleHi) : (song.titleHi || song.titleEn);
    lines.push(`${lang === 'hi' ? bMeta.titleHi : bMeta.titleEn} · #${song.number}`);
    lines.push(primaryTitle);
    if (mode === 'both' && song.titleHi && song.titleEn) lines.push(song.titleEn);
    if (song.scriptureRef) lines.push(`(${song.scriptureRef})`);
    lines.push('');
    if ((mode === 'hi' || mode === 'both') && song.lyricsHi) {
      lines.push(song.lyricsHi);
      if (mode === 'both' && song.lyricsEn) lines.push('\n---\n');
    }
    if ((mode === 'en' || mode === 'both') && song.lyricsEn) {
      lines.push(song.lyricsEn);
    }
    lines.push(lang === 'hi' ? '\n— सेमरिया चर्च मिनिस्ट्री' : '\n— Semariya Church Ministry');
    return lines.join('\n');
  };

  const copySong = async (song: MasihiGeetRecord) => {
    const text = formatSongPlainText(song, readerLang);
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const el = document.createElement('textarea');
        el.value = text;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        ok = document.execCommand('copy');
        document.body.removeChild(el);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedId(song.id);
      notify(lang === 'hi' ? 'गीत कॉपी हो गया!' : 'Song copied!', 'success');
      window.setTimeout(() => setCopiedId(null), 2000);
    } else {
      notify(lang === 'hi' ? 'कॉपी नहीं हो सका।' : 'Could not copy song.', 'error');
    }
  };

  const shareSong = async (song: MasihiGeetRecord) => {
    const text = formatSongPlainText(song, readerLang);
    try {
      if (navigator.share) {
        await navigator.share({
          title: `${song.number}. ${song.titleHi || song.titleEn}`,
          text,
        });
        return;
      }
    } catch {
      // Fall back to copy if share cancelled or unavailable
    }
    await copySong(song);
  };

  const toggleReadAloud = (song: MasihiGeetRecord) => {
    if (speaking) {
      stopSpeech();
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      notify(
        lang === 'hi'
          ? 'आपके ब्राउज़र में पढ़कर सुनाने की सुविधा उपलब्ध नहीं है।'
          : 'Read-aloud is not supported in this browser.',
        'error',
      );
      return;
    }
    stopSpeech();
    const useHindi = readerLang === 'hi' || (readerLang === 'both' && Boolean(song.lyricsHi));
    const text = useHindi ? song.lyricsHi || song.lyricsEn : song.lyricsEn || song.lyricsHi;
    if (!text) return;

    const utter = new SpeechSynthesisUtterance(
      `${song.titleHi || song.titleEn}. ${text.replace(/\n+/g, ' ')}`,
    );
    utter.lang = useHindi ? 'hi-IN' : 'en-US';
    utter.rate = 0.92;
    utter.onend = () => {
      speechActiveRef.current = false;
      setSpeaking(false);
    };
    utter.onerror = () => {
      speechActiveRef.current = false;
      setSpeaking(false);
    };
    speechActiveRef.current = true;
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  const openAddModal = () => {
    const initialBook: GeetBookId = selectedBook === 'all' ? 'masihi' : selectedBook;
    setEditingSong(null);
    setDraftBookId(initialBook);
    setDraftNumber(String(getNextNumberForBook(initialBook)));
    setDraftCategory('praise');
    setDraftTitleHi('');
    setDraftTitleEn('');
    setDraftScripture('');
    setDraftCredit('');
    setDraftLyricsHi('');
    setDraftLyricsEn('');
    setEditorOpen(true);
  };

  const openEditModal = (song: MasihiGeetRecord) => {
    setEditingSong(song);
    setDraftBookId(song.bookId);
    setDraftNumber(String(song.number));
    setDraftCategory(song.category);
    setDraftTitleHi(song.titleHi);
    setDraftTitleEn(song.titleEn);
    setDraftScripture(song.scriptureRef || '');
    setDraftCredit(song.credit || '');
    setDraftLyricsHi(song.lyricsHi);
    setDraftLyricsEn(song.lyricsEn);
    setEditorOpen(true);
  };

  const canManageSong = (song: MasihiGeetRecord) => {
    if (!firebaseUser) return false;
    if (isSuperAdmin) return true;
    if (song.source !== 'custom') return false;
    return isPastorOrAdmin || song.authorId === firebaseUser.uid;
  };

  const handleSaveSong = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) {
      notify(lang === 'hi' ? 'गीत जोड़ने के लिए पहले लॉग इन करें।' : 'Please sign in first to add songs.', 'error');
      return;
    }

    const numVal = Math.round(Number(draftNumber));
    const titleHi = draftTitleHi.trim().slice(0, 160);
    const titleEn = draftTitleEn.trim().slice(0, 160);
    const lyricsHi = draftLyricsHi.trim().slice(0, 10000);
    const lyricsEn = draftLyricsEn.trim().slice(0, 10000);
    const scriptureRef = draftScripture.trim().slice(0, 160);
    const credit = draftCredit.trim().slice(0, 160);

    if (!Number.isFinite(numVal) || numVal < 1 || numVal > 10000) {
      notify(lang === 'hi' ? 'कृपया सही गीत संख्या (1 से 10000) दर्ज करें।' : 'Enter a valid song number (1–10000).', 'error');
      return;
    }
    if (!titleHi && !titleEn) {
      notify(lang === 'hi' ? 'कृपया हिंदी या अंग्रेजी में गीत का शीर्षक लिखें।' : 'Please enter a Hindi or English song title.', 'error');
      return;
    }
    if (lyricsHi.length < 3 && lyricsEn.length < 3) {
      notify(lang === 'hi' ? 'कृपया हिंदी या अंग्रेजी में गीत के बोल लिखें।' : 'Please enter Hindi or English song lyrics.', 'error');
      return;
    }

    const authorName = (profile?.fullName || firebaseUser.displayName || 'Member').trim().slice(0, 120) || 'Member';
    const now = new Date().toISOString();
    const targetBookMeta = BOOK_MAP[draftBookId] || BOOK_MAP.masihi;

    setSavingSong(true);
    try {
      if (editingSong) {
        if (editingSong.source === 'book') {
          const ref = await addDoc(collection(db, 'masihiGeet'), {
            bookId: draftBookId,
            number: numVal,
            category: draftCategory,
            titleHi,
            titleEn,
            credit,
            scriptureRef,
            lyricsHi,
            lyricsEn,
            authorId: firebaseUser.uid.slice(0, 128),
            authorName,
            replacesBuiltInId: editingSong.id.slice(0, 128),
            hiddenBuiltIn: false,
            isDeleted: false,
            createdAt: now,
            updatedAt: now,
          });
          setActiveSongId(ref.id);
        } else {
          await updateDoc(doc(db, 'masihiGeet', editingSong.id), {
            bookId: draftBookId,
            number: numVal,
            category: draftCategory,
            titleHi,
            titleEn,
            credit,
            scriptureRef,
            lyricsHi,
            lyricsEn,
            updatedAt: now,
          });
        }
        notify(lang === 'hi' ? 'गीत सफलतापूर्वक अपडेट हो गया।' : 'Song updated successfully.', 'success');
      } else {
        const ref = await addDoc(collection(db, 'masihiGeet'), {
          bookId: draftBookId,
          number: numVal,
          category: draftCategory,
          titleHi,
          titleEn,
          credit,
          scriptureRef,
          lyricsHi,
          lyricsEn,
          authorId: firebaseUser.uid.slice(0, 128),
          authorName,
          isDeleted: false,
          createdAt: now,
          updatedAt: now,
        });
        setSelectedBook(draftBookId);
        setActiveSongId(ref.id);
        notify(
          lang === 'hi'
            ? `नया गीत "${targetBookMeta.titleHi}" में जुड़ गया!`
            : `New song added to "${targetBookMeta.titleEn}"!`,
          'success',
        );
      }
      setEditorOpen(false);
      await loadCustomSongs();
    } catch (err) {
      handleFirestoreError(err, editingSong ? OperationType.UPDATE : OperationType.CREATE, 'masihiGeet');
      notify(lang === 'hi' ? 'गीत सहेजने में त्रुटि हुई। कृपया पुनः प्रयास करें।' : 'Could not save song. Please try again.', 'error');
    } finally {
      setSavingSong(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !firebaseUser) return;
    setDeleting(true);
    try {
      if (deleteTarget.source === 'book') {
        const now = new Date().toISOString();
        const authorName = (profile?.fullName || firebaseUser.displayName || 'Super Admin').trim().slice(0, 120) || 'Super Admin';
        await addDoc(collection(db, 'masihiGeet'), {
          bookId: deleteTarget.bookId,
          number: Math.max(1, Math.min(10000, Math.round(Number(deleteTarget.number) || 1))),
          category: deleteTarget.category || 'other',
          titleHi: (deleteTarget.titleHi || deleteTarget.titleEn || 'Deleted').slice(0, 160),
          titleEn: (deleteTarget.titleEn || '').slice(0, 160),
          credit: '',
          scriptureRef: '',
          lyricsHi: 'hidden',
          lyricsEn: '',
          authorId: firebaseUser.uid.slice(0, 128),
          authorName,
          replacesBuiltInId: deleteTarget.id.slice(0, 128),
          hiddenBuiltIn: true,
          isDeleted: false,
          createdAt: now,
          updatedAt: now,
        });
      } else {
        await updateDoc(doc(db, 'masihiGeet', deleteTarget.id), {
          isDeleted: true,
          updatedAt: new Date().toISOString(),
        });
      }
      if (activeSongId === deleteTarget.id) setActiveSongId(null);
      setDeleteTarget(null);
      notify(lang === 'hi' ? 'गीत हटा दिया गया।' : 'Song removed from book.', 'success');
      await loadCustomSongs();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'masihiGeet');
      notify(lang === 'hi' ? 'गीत नहीं हटाया जा सका।' : 'Could not remove song.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleDownloadBook = () => {
    const songsToExport = selectedBook === 'all'
      ? allSongs
      : allSongs.filter((s) => s.bookId === selectedBook);
    const activeMeta = selectedBook === 'all' ? null : BOOK_MAP[selectedBook];

    const sections = songsToExport
      .map((s) => {
        const bMeta = BOOK_MAP[s.bookId] || BOOK_MAP.masihi;
        const cat = CATEGORY_META[s.category]?.[lang] || '';
        const hiBlock = s.lyricsHi
          ? `<div class="block"><h3>${lang === 'hi' ? 'हिंदी / बोली' : 'Hindi / Regional'}</h3><pre>${escapeHtml(s.lyricsHi)}</pre></div>`
          : '';
        const enBlock = s.lyricsEn
          ? `<div class="block"><h3>${lang === 'hi' ? 'अंग्रेजी' : 'English'}</h3><pre>${escapeHtml(s.lyricsEn)}</pre></div>`
          : '';
        const heading = lang === 'hi'
          ? `${escapeHtml(s.titleHi || s.titleEn)}${s.titleHi && s.titleEn ? ` <span>(${escapeHtml(s.titleEn)})</span>` : ''}`
          : `${escapeHtml(s.titleEn || s.titleHi)}${s.titleEn && s.titleHi ? ` <span>(${escapeHtml(s.titleHi)})</span>` : ''}`;
        return `<article class="song">
  <div class="meta">${escapeHtml(lang === 'hi' ? bMeta.titleHi : bMeta.titleEn)} · #${s.number} · ${escapeHtml(cat)}${s.scriptureRef ? ` · ${escapeHtml(s.scriptureRef)}` : ''}</div>
  <h2>${heading}</h2>
  ${s.credit ? `<div class="credit">${escapeHtml(s.credit)}</div>` : ''}
  ${hiBlock}${enBlock}
</article>`;
      })
      .join('\n');

    const bookHeading = activeMeta
      ? (lang === 'hi' ? activeMeta.titleHi : activeMeta.titleEn)
      : (lang === 'hi' ? 'सम्पूर्ण मसीही गीत पुस्तकालय' : 'Complete Christian Hymnbook Library');
    const bookSub = lang === 'hi'
      ? `सेमरिया चर्च मिनिस्ट्री · ${songsToExport.length} गीत`
      : `Semariya Church Ministry · ${songsToExport.length} songs`;

    const html = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(bookHeading)} — ${lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री' : 'Semariya Church Ministry'}</title>
<style>
  body { font-family: system-ui, -apple-system, 'Noto Sans Devanagari', sans-serif; max-width: 820px; margin: 0 auto; padding: 24px 16px; color: #181B20; background: #FAF9F6; line-height: 1.65; }
  header { text-align: center; border-bottom: 2px solid #1E3A5F; padding-bottom: 16px; margin-bottom: 28px; }
  header h1 { margin: 0; color: #1E3A5F; font-size: 28px; }
  header p { margin: 6px 0 0; color: #5B6270; font-size: 14px; }
  .song { background: #fff; border: 1px solid #E7E1D7; border-radius: 14px; padding: 18px 20px; margin-bottom: 18px; page-break-inside: avoid; }
  .meta { font-size: 12px; color: #1E3A5F; font-weight: 600; }
  h2 { margin: 4px 0 2px; font-size: 20px; }
  h2 span { color: #5B6270; font-weight: 500; font-size: 16px; }
  .credit { font-size: 12px; color: #78808E; margin-bottom: 10px; }
  .block h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #1E3A5F; margin: 12px 0 4px; }
  pre { white-space: pre-wrap; font-family: inherit; margin: 0; font-size: 15px; }
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(bookHeading)}</h1>
  <p>${escapeHtml(bookSub)}</p>
</header>
${sections}
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = activeMeta ? activeMeta.fileName : 'all-masihi-geet-books.html';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(
      lang === 'hi'
        ? `"${bookHeading}" (${songsToExport.length} गीत) डाउनलोड हो गई!`
        : `Downloaded "${bookHeading}" (${songsToExport.length} songs)!`,
      'success',
    );
  };

  // --- Full Song Reader View ---
  if (activeSong) {
    const isFav = favoriteSet.has(activeSong.id);
    const bMeta = BOOK_MAP[activeSong.bookId] || BOOK_MAP.masihi;
    const prevSong = activeSongIndex > 0 ? filteredSongs[activeSongIndex - 1] : null;
    const nextSong = activeSongIndex >= 0 && activeSongIndex < filteredSongs.length - 1 ? filteredSongs[activeSongIndex + 1] : null;
    const showHi = (readerLang === 'hi' || readerLang === 'both') && Boolean(activeSong.lyricsHi);
    const showEn = (readerLang === 'en' || readerLang === 'both') && Boolean(activeSong.lyricsEn);
    const fallbackOnly = !showHi && !showEn;

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              stopSpeech();
              setActiveSongId(null);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] text-xs font-semibold cursor-pointer hover:border-[#1E3A5F]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{lang === 'hi' ? 'गीत सूची पर वापस' : 'Back to Songs'}</span>
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void toggleFavorite(activeSong)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                isFav
                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-600'
                  : 'bg-white dark:bg-[#191C20] border-[#E7E1D7] dark:border-[#2A2E35] text-[#5B6270] hover:text-rose-500'
              }`}
              title={lang === 'hi' ? 'पसंदीदा' : 'Favorite'}
            >
              <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
              <span className="hidden sm:inline">
                {isFav
                  ? (lang === 'hi' ? 'पसंदीदा है' : 'Favorited')
                  : (lang === 'hi' ? 'पसंदीदा जोड़ें' : 'Favorite')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => toggleReadAloud(activeSong)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] text-xs font-medium cursor-pointer"
              title={lang === 'hi' ? 'सुनें' : 'Read Aloud'}
            >
              {speaking ? <Square className="w-3.5 h-3.5 text-red-600 fill-current" /> : <Play className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{speaking ? (lang === 'hi' ? 'रोकें' : 'Stop') : (lang === 'hi' ? 'सुनें' : 'Listen')}</span>
            </button>
            <button
              type="button"
              onClick={() => void copySong(activeSong)}
              className="p-2 rounded-xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] cursor-pointer"
              title={lang === 'hi' ? 'कॉपी करें' : 'Copy'}
            >
              {copiedId === activeSong.id ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void shareSong(activeSong)}
              className="p-2 rounded-xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] cursor-pointer"
              title={lang === 'hi' ? 'शेयर करें' : 'Share'}
            >
              <Share2 className="w-4 h-4" />
            </button>
            {canManageSong(activeSong) && (
              <>
                <button
                  type="button"
                  onClick={() => openEditModal(activeSong)}
                  className="p-2 rounded-xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] text-[#1E3A5F] dark:text-[#C59D5F] cursor-pointer"
                  title={lang === 'hi' ? 'संपादित करें' : 'Edit'}
                >
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(activeSong)}
                  className="p-2 rounded-xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] text-red-600 cursor-pointer"
                  title={lang === 'hi' ? 'हटाएं' : 'Delete'}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Song Header & Controls */}
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-7 space-y-5 shadow-xs">
          <div className="space-y-2 border-b border-[#EFECE6] dark:border-[#262B32] pb-4">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              <span className={`px-2 py-0.5 rounded-md ${bMeta.accentBg} ${bMeta.accentText}`}>
                {lang === 'hi' ? bMeta.titleHi : bMeta.titleEn}
              </span>
              <span className="font-mono text-[#1E3A5F] dark:text-[#C59D5F]">#{activeSong.number}</span>
              <span className="text-[#9AA2B1]">·</span>
              <span className="text-[#5B6270] dark:text-slate-300">
                {CATEGORY_META[activeSong.category]?.[lang] || activeSong.category}
              </span>
              {activeSong.source === 'custom' && (
                <>
                  <span className="text-[#9AA2B1]">·</span>
                  <span className="text-emerald-700 dark:text-emerald-400">
                    {lang === 'hi' ? `जोड़ा गया: ${activeSong.authorName}` : `Added by: ${activeSong.authorName}`}
                  </span>
                </>
              )}
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#181B20] dark:text-white leading-snug">
              {readerLang === 'en' ? (activeSong.titleEn || activeSong.titleHi) : (activeSong.titleHi || activeSong.titleEn)}
            </h1>
            {readerLang === 'both' && activeSong.titleHi && activeSong.titleEn && (
              <p className="text-base text-[#5B6270] dark:text-slate-300 font-medium">
                {activeSong.titleEn}
              </p>
            )}
            {(activeSong.scriptureRef || activeSong.credit) && (
              <p className="text-xs text-[#78808E]">
                {[activeSong.scriptureRef, activeSong.credit].filter(Boolean).join(' · ')}
              </p>
            )}

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#121417]">
                {([
                  { id: 'both', label: lang === 'hi' ? 'दोनों' : 'Both' },
                  { id: 'hi', label: lang === 'hi' ? 'हिंदी' : 'Hindi' },
                  { id: 'en', label: lang === 'hi' ? 'अंग्रेजी' : 'English' },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setReaderLang(opt.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
                      readerLang === opt.id
                        ? 'bg-white dark:bg-[#1E3A5F] text-[#181B20] dark:text-white shadow-xs'
                        : 'text-[#5B6270] dark:text-slate-400'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setFontSize((s) => Math.max(14, s - 2))}
                  className="px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-semibold cursor-pointer"
                  aria-label="Decrease font size"
                >
                  A-
                </button>
                <span className="text-xs font-mono text-[#78808E] w-7 text-center">{fontSize}</span>
                <button
                  type="button"
                  onClick={() => setFontSize((s) => Math.min(28, s + 2))}
                  className="px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-semibold cursor-pointer"
                  aria-label="Increase font size"
                >
                  A+
                </button>
              </div>
            </div>
          </div>

          {/* Lyrics Body */}
          <div className={`grid gap-6 ${showHi && showEn ? 'lg:grid-cols-2' : 'grid-cols-1'}`}>
            {(showHi || (fallbackOnly && activeSong.lyricsHi)) && (
              <div className="space-y-2">
                {showEn && (
                  <div className="text-xs font-bold uppercase tracking-wider text-[#1E3A5F] dark:text-[#C59D5F]">
                    {activeSong.bookId === 'bagheli'
                      ? (lang === 'hi' ? 'बघेली' : 'Bagheli')
                      : (lang === 'hi' ? 'हिंदी' : 'Hindi')}
                  </div>
                )}
                <div
                  className="whitespace-pre-line text-[#181B20] dark:text-[#F1F3F5] leading-relaxed"
                  style={{ fontSize: `${fontSize}px`, lineHeight: 1.8 }}
                >
                  {activeSong.lyricsHi}
                </div>
              </div>
            )}

            {(showEn || (fallbackOnly && activeSong.lyricsEn)) && (
              <div className={`space-y-2 ${showHi && showEn ? 'lg:border-l lg:border-[#EFECE6] lg:dark:border-[#262B32] lg:pl-6' : ''}`}>
                {showHi && (
                  <div className="text-xs font-bold uppercase tracking-wider text-[#1E3A5F] dark:text-[#C59D5F]">
                    {lang === 'hi' ? 'अंग्रेजी' : 'English'}
                  </div>
                )}
                <div
                  className="whitespace-pre-line text-[#181B20] dark:text-[#F1F3F5] leading-relaxed"
                  style={{ fontSize: `${fontSize}px`, lineHeight: 1.75 }}
                >
                  {activeSong.lyricsEn}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Previous / Next Navigation */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={!prevSong}
            onClick={() => {
              stopSpeech();
              if (prevSong) {
                setActiveSongId(prevSong.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] text-xs font-semibold cursor-pointer disabled:opacity-40"
          >
            <ChevronLeft className="w-4 h-4" />
            <span className="truncate max-w-[140px]">
              {prevSong ? `#${prevSong.number} ${prevSong.titleHi || prevSong.titleEn}` : (lang === 'hi' ? 'पिछला गीत' : 'Previous')}
            </span>
          </button>
          <button
            type="button"
            disabled={!nextSong}
            onClick={() => {
              stopSpeech();
              if (nextSong) {
                setActiveSongId(nextSong.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1E3A5F] text-white text-xs font-semibold cursor-pointer disabled:opacity-40"
          >
            <span className="truncate max-w-[140px]">
              {nextSong ? `#${nextSong.number} ${nextSong.titleHi || nextSong.titleEn}` : (lang === 'hi' ? 'अगला गीत' : 'Next')}
            </span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  const activeBookMeta = selectedBook === 'all' ? null : BOOK_MAP[selectedBook];
  const countInCurrentBook = selectedBook === 'all' ? allSongs.length : bookStats[selectedBook].total;
  const customInCurrentBook = selectedBook === 'all' ? customSongs.length : bookStats[selectedBook].custom;
  const favsInCurrentBook = selectedBook === 'all' ? totalFavsInAllBooks : bookStats[selectedBook].favs;

  // --- Main Song Books Library View ---
  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#181B20] dark:text-white flex items-center gap-2.5">
            <Music className="w-8 h-8 text-[#1E3A5F] dark:text-[#C59D5F]" />
            {lang === 'hi' ? 'मसीही गीत पुस्तकालय' : 'Christian Hymnbook Library'}
          </h1>
          <p className="text-sm text-[#5B6270] dark:text-slate-400 mt-1">
            {lang === 'hi'
              ? `${BOOKS.length} ऑफ़लाइन पुस्तकें · कुल ${allSongs.length} गीत — हर पुस्तक में नए गीत जोड़ें और पसंदीदा सहेजें।`
              : `${BOOKS.length} offline hymnbooks · ${allSongs.length} songs — add songs to any book and save favorites from every book.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleShareApp()}
            className="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-semibold text-[#181B20] dark:text-white cursor-pointer hover:border-[#1E3A5F]"
            title={lang === 'hi' ? 'चर्च ऐप शेयर करें' : 'Share Church App'}
          >
            <Share2 className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
            <span>{lang === 'hi' ? 'ऐप शेयर' : 'Share App'}</span>
          </button>
          <button
            type="button"
            onClick={() => setAppsPanelOpen((o) => !o)}
            className={`inline-flex items-center gap-1.5 h-10 px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
              appsPanelOpen
                ? 'bg-[#C59D5F] border-[#C59D5F] text-[#181B20]'
                : 'bg-white dark:bg-[#191C20] border-[#D9D3C7] dark:border-[#2E343C] text-[#181B20] dark:text-white hover:border-[#1E3A5F]'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            <span>{lang === 'hi' ? 'अन्य ऐप / लिंक' : 'Apps & Links'}</span>
          </button>
          <button
            type="button"
            onClick={() => setBulkOpen(true)}
            className="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-semibold text-[#181B20] dark:text-white cursor-pointer hover:border-[#1E3A5F]"
          >
            <Upload className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
            <span>{lang === 'hi' ? 'बल्क इम्पोर्ट' : 'Bulk Import'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadBook}
            className="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-semibold text-[#181B20] dark:text-white cursor-pointer hover:border-[#1E3A5F]"
          >
            <Download className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
            <span>
              {activeBookMeta
                ? (lang === 'hi' ? 'डाउनलोड' : 'Download')
                : (lang === 'hi' ? 'सभी डाउनलोड' : 'Download All')}
            </span>
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-semibold cursor-pointer shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'hi' ? 'नया गीत जोड़ें' : 'Add Song'}</span>
          </button>
        </div>
      </div>

      <WorshipAppsPanel
        open={appsPanelOpen}
        onClose={() => setAppsPanelOpen(false)}
        lang={lang}
        isAdmin={isAdmin}
        uid={firebaseUser?.uid || null}
        userName={profile?.fullName || firebaseUser?.displayName || 'Member'}
        onShareApp={() => void handleShareApp()}
        notify={notify}
      />

      {/* Book Shelf Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2.5">
        <button
          type="button"
          onClick={() => setSelectedBook('all')}
          className={`text-left rounded-2xl border p-4 transition-all cursor-pointer flex flex-col gap-2 ${
            selectedBook === 'all'
              ? 'bg-[#1E3A5F] text-white border-[#1E3A5F] shadow-sm'
              : 'bg-white dark:bg-[#191C20] border-[#E7E1D7] dark:border-[#2A2E35] hover:border-[#1E3A5F]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                selectedBook === 'all'
                  ? 'bg-white/15 text-[#E5CFA3]'
                  : 'bg-[#F0F4F8] dark:bg-[#222B36] text-[#1E3A5F] dark:text-[#C59D5F]'
              }`}
            >
              <Library className="w-4 h-4" />
            </span>
            {totalFavsInAllBooks > 0 && (
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                  selectedBook === 'all' ? 'text-rose-200' : 'text-rose-600'
                }`}
              >
                <Heart className="w-3 h-3 fill-current" />
                {totalFavsInAllBooks}
              </span>
            )}
          </div>
          <div>
            <div className="font-semibold text-sm leading-snug">
              {lang === 'hi' ? 'सभी पुस्तकें' : 'All Books'}
            </div>
            <div
              className={`text-[11px] mt-0.5 ${
                selectedBook === 'all' ? 'text-slate-200' : 'text-[#78808E]'
              }`}
            >
              {allSongs.length} {lang === 'hi' ? 'गीत' : 'songs'}
            </div>
          </div>
        </button>

        {BOOKS.map((book) => {
          const stat = bookStats[book.id];
          const active = selectedBook === book.id;
          return (
            <button
              key={book.id}
              type="button"
              onClick={() => setSelectedBook(book.id)}
              className={`text-left rounded-2xl border p-4 transition-all cursor-pointer flex flex-col gap-2 ${
                active
                  ? 'bg-[#1E3A5F] text-white border-[#1E3A5F] shadow-sm'
                  : 'bg-white dark:bg-[#191C20] border-[#E7E1D7] dark:border-[#2A2E35] hover:border-[#1E3A5F] dark:hover:border-[#C59D5F]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    active ? 'bg-white/15 text-[#E5CFA3]' : `${book.accentBg} ${book.accentText}`
                  }`}
                >
                  <BookOpen className="w-4 h-4" />
                </span>
                {stat.favs > 0 && (
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                      active ? 'text-rose-200' : 'text-rose-600'
                    }`}
                  >
                    <Heart className="w-3 h-3 fill-current" />
                    {stat.favs}
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-sm leading-snug truncate">
                  {lang === 'hi' ? book.titleHi : book.titleEn}
                </div>
                <div
                  className={`text-[11px] mt-0.5 line-clamp-1 ${
                    active ? 'text-slate-200' : 'text-[#78808E]'
                  }`}
                >
                  {stat.total} {lang === 'hi' ? 'गीत' : 'songs'}
                  {stat.custom > 0
                    ? ` · +${stat.custom} ${lang === 'hi' ? 'नए' : 'added'}`
                    : ''}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Mode Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#191C20] w-full sm:w-fit max-w-full">
          {([
            { id: 'all', label: lang === 'hi' ? `सभी (${countInCurrentBook})` : `All (${countInCurrentBook})` },
            { id: 'custom', label: lang === 'hi' ? `जोड़े गए (${customInCurrentBook})` : `Added (${customInCurrentBook})` },
            { id: 'favorites', label: lang === 'hi' ? `पसंदीदा (${favsInCurrentBook})` : `Favorites (${favsInCurrentBook})` },
          ] as const).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap transition-colors inline-flex items-center gap-1.5 ${
                tab === item.id
                  ? 'bg-white dark:bg-[#1E3A5F] text-[#181B20] dark:text-white shadow-xs'
                  : 'text-[#5B6270] dark:text-slate-400'
              }`}
            >
              {item.id === 'favorites' && <Heart className={`w-3.5 h-3.5 ${tab === 'favorites' ? 'text-rose-500 fill-current' : 'text-rose-500'}`} />}
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        {activeBookMeta && (
          <p className="text-xs text-[#5B6270] dark:text-slate-400">
            {lang === 'hi' ? activeBookMeta.descHi : activeBookMeta.descEn}
          </p>
        )}
      </div>

      {/* Search & Categories */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-[#78808E] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder={lang === 'hi' ? 'संख्या, नाम, बोल, या Hinglish (जैसे stuti, prabhu, yeshu) खोजें...' : 'Search number, title, lyrics, or Hinglish (stuti, prabhu, yeshu)...'}
            className="w-full h-11 pl-10 pr-10 rounded-xl bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
          />
          {searchText && (
            <button
              type="button"
              onClick={() => setSearchText('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#78808E] hover:text-[#181B20] cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full pb-1">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer border transition-colors ${
              categoryFilter === 'all'
                ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
                : 'bg-white dark:bg-[#191C20] border-[#E7E1D7] dark:border-[#2A2E35] text-[#5B6270] dark:text-slate-300'
            }`}
          >
            {lang === 'hi' ? 'सभी विषय' : 'All Topics'}
          </button>
          {ALL_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer border transition-colors ${
                categoryFilter === cat
                  ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
                  : 'bg-white dark:bg-[#191C20] border-[#E7E1D7] dark:border-[#2A2E35] text-[#5B6270] dark:text-slate-300'
              }`}
            >
              {CATEGORY_META[cat][lang]}
            </button>
          ))}
        </div>
      </div>

      {/* Song Cards Grid */}
      {loadingBooks && loadingCustom ? (
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-8 text-center text-sm text-[#78808E]">
          {lang === 'hi' ? 'गीत पुस्तकें लोड हो रही हैं...' : 'Loading hymnbooks...'}
        </div>
      ) : filteredSongs.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-8 text-center space-y-3">
          {tab === 'favorites' ? (
            <Heart className="w-8 h-8 mx-auto text-rose-400" />
          ) : (
            <BookOpen className="w-8 h-8 mx-auto text-[#78808E]" />
          )}
          <p className="text-sm text-[#5B6270] dark:text-slate-400">
            {tab === 'favorites'
              ? activeBookMeta
                ? (lang === 'hi'
                    ? `"${activeBookMeta.titleHi}" में अभी कोई पसंदीदा गीत नहीं है। किसी भी गीत के दिल आइकन को दबाएं।`
                    : `No favorites saved from "${activeBookMeta.titleEn}" yet. Tap the heart icon on any song.`)
                : (lang === 'hi'
                    ? 'अभी किसी भी पुस्तक से कोई पसंदीदा गीत सहेजा नहीं गया है।'
                    : 'No favorite songs saved from any book yet.')
              : tab === 'custom'
              ? (lang === 'hi'
                  ? 'अभी कोई नया गीत जोड़ा नहीं गया है। "नया गीत जोड़ें" दबाकर जोड़ें!'
                  : 'No custom songs added yet. Tap "Add Song" to add one!')
              : (lang === 'hi'
                  ? 'आपकी खोज से मेल खाने वाला कोई गीत नहीं मिला।'
                  : 'No songs matched your search.')}
          </p>
          {tab === 'favorites' && activeBookMeta && totalFavsInAllBooks > 0 ? (
            <button
              type="button"
              onClick={() => setSelectedBook('all')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1E3A5F] text-white text-xs font-semibold cursor-pointer"
            >
              {lang === 'hi' ? `सभी पुस्तकों के पसंदीदा देखें (${totalFavsInAllBooks})` : `View Favorites From All Books (${totalFavsInAllBooks})`}
            </button>
          ) : (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setBulkOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-semibold text-[#181B20] dark:text-white cursor-pointer hover:border-[#1E3A5F]"
              >
                <Upload className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                {lang === 'hi' ? 'फाइल से बल्क इम्पोर्ट करें' : 'Bulk Import File'}
              </button>
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1E3A5F] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {lang === 'hi' ? 'इस बुक में गीत जोड़ें' : 'Add Song to Book'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredSongs.map((song) => {
            const isFav = favoriteSet.has(song.id);
            const bMeta = BOOK_MAP[song.bookId] || BOOK_MAP.masihi;
            return (
              <div
                key={song.id}
                onClick={() => {
                  pushBackState();
                  setActiveSongId(song.id);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="group rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 flex flex-col gap-2 cursor-pointer hover:border-[#1E3A5F] dark:hover:border-[#C59D5F] transition-colors shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className={`w-9 h-9 rounded-xl ${bMeta.accentBg} ${bMeta.accentText} font-mono font-bold text-xs flex items-center justify-center shrink-0`}>
                      {song.number}
                    </span>
                    <div className="min-w-0">
                      <h3 className="font-semibold text-sm text-[#181B20] dark:text-white truncate">
                        {lang === 'hi' ? (song.titleHi || song.titleEn) : (song.titleEn || song.titleHi)}
                      </h3>
                      {song.titleHi && song.titleEn && (
                        <p className="text-xs text-[#5B6270] dark:text-slate-400 truncate">
                          {lang === 'hi' ? song.titleEn : song.titleHi}
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggleFavorite(song);
                    }}
                    className={`p-1.5 rounded-lg shrink-0 cursor-pointer ${
                      isFav ? 'text-rose-600' : 'text-[#9AA2B1] hover:text-rose-500'
                    }`}
                    aria-label={isFav ? 'Remove from favorites' : 'Add to favorites'}
                    title={lang === 'hi' ? (isFav ? 'पसंदीदा से हटाएं' : 'पसंदीदा में जोड़ें') : (isFav ? 'Remove favorite' : 'Add favorite')}
                  >
                    <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-[#78808E] pt-1.5 mt-auto border-t border-[#F2EFEA] dark:border-[#242830]">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {selectedBook === 'all' && (
                      <span className={`font-semibold shrink-0 ${bMeta.accentText}`}>
                        {lang === 'hi' ? bMeta.shortHi : bMeta.shortEn}
                      </span>
                    )}
                    {selectedBook === 'all' && <span>·</span>}
                    <span className="truncate">
                      {CATEGORY_META[song.category]?.[lang] || song.category}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {song.source === 'custom' && (
                      <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                        {lang === 'hi' ? 'नया' : 'Added'}
                      </span>
                    )}
                    {canManageSong(song) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditModal(song);
                        }}
                        className="text-[#1E3A5F] dark:text-[#C59D5F] hover:underline cursor-pointer"
                      >
                        {lang === 'hi' ? 'संपादित' : 'Edit'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Song Modal */}
      {editorOpen && (
        <div
          className="fixed inset-0 z-[85] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !savingSong && setEditorOpen(false)}
        >
          <form
            onSubmit={handleSaveSong}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#EFECE6] dark:border-[#262B32] pb-3">
              <h2 className="text-base font-bold text-[#181B20] dark:text-white flex items-center gap-2">
                <Music className="w-5 h-5 text-[#1E3A5F] dark:text-[#C59D5F]" />
                {editingSong
                  ? lang === 'hi' ? 'गीत संपादित करें' : 'Edit Song'
                  : lang === 'hi' ? 'गीत पुस्तक में नया गीत जोड़ें' : 'Add New Song to Book'}
              </h2>
              <button
                type="button"
                disabled={savingSong}
                onClick={() => setEditorOpen(false)}
                className="p-1.5 rounded-lg text-[#5B6270] hover:bg-slate-100 dark:hover:bg-[#242830] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] font-medium text-[#78808E] mb-1 block">
                  {lang === 'hi' ? 'पुस्तक चुनें *' : 'Select Book *'}
                </label>
                <select
                  value={draftBookId}
                  onChange={(e) => {
                    const nextBook = normalizeBookId(e.target.value);
                    setDraftBookId(nextBook);
                    if (!editingSong) {
                      setDraftNumber(String(getNextNumberForBook(nextBook)));
                    }
                  }}
                  className="w-full h-10 px-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
                >
                  {BOOKS.map((book) => (
                    <option key={book.id} value={book.id}>
                      {lang === 'hi' ? book.titleHi : book.titleEn}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-medium text-[#78808E] mb-1 block">
                  {lang === 'hi' ? 'गीत संख्या *' : 'Song # *'}
                </label>
                <input
                  required
                  type="number"
                  min={1}
                  max={10000}
                  value={draftNumber}
                  onChange={(e) => setDraftNumber(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm font-mono"
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-[#78808E] mb-1 block">
                  {lang === 'hi' ? 'विषय / श्रेणी *' : 'Category *'}
                </label>
                <select
                  value={draftCategory}
                  onChange={(e) => setDraftCategory(e.target.value as MasihiGeetCategory)}
                  className="w-full h-10 px-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
                >
                  {ALL_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORY_META[cat][lang]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-medium text-[#78808E] mb-1 block">
                  {draftBookId === 'bagheli'
                    ? (lang === 'hi' ? 'गीत का शीर्षक (बघेली / हिंदी)' : 'Song Title (Bagheli / Hindi)')
                    : (lang === 'hi' ? 'गीत का शीर्षक (हिंदी)' : 'Song Title (Hindi)')}
                </label>
                <input
                  maxLength={160}
                  value={draftTitleHi}
                  onChange={(e) => setDraftTitleHi(e.target.value)}
                  placeholder={draftBookId === 'bagheli'
                    ? (lang === 'hi' ? 'जैसे: जय जय यीशु राजा हमार' : 'Bagheli or Hindi title')
                    : (lang === 'hi' ? 'जैसे: धन्यवाद यीशु तेरा' : 'Hindi title')}
                  className="w-full h-10 px-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-[#78808E] mb-1 block">
                  {lang === 'hi' ? 'गीत का शीर्षक (अंग्रेजी)' : 'Song Title (English)'}
                </label>
                <input
                  maxLength={160}
                  value={draftTitleEn}
                  onChange={(e) => setDraftTitleEn(e.target.value)}
                  placeholder={lang === 'hi' ? 'अंग्रेजी शीर्षक' : 'English title'}
                  className="w-full h-10 px-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-medium text-[#78808E] mb-1 block">
                  {lang === 'hi' ? 'बाइबिल संदर्भ (वैकल्पिक)' : 'Scripture Ref (Optional)'}
                </label>
                <input
                  maxLength={160}
                  value={draftScripture}
                  onChange={(e) => setDraftScripture(e.target.value)}
                  placeholder={lang === 'hi' ? 'जैसे: भजन संहिता 100' : 'e.g. Psalm 100'}
                  className="w-full h-10 px-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-[#78808E] mb-1 block">
                  {lang === 'hi' ? 'लेखक / संगीत स्रोत (वैकल्पिक)' : 'Author / Source (Optional)'}
                </label>
                <input
                  maxLength={160}
                  value={draftCredit}
                  onChange={(e) => setDraftCredit(e.target.value)}
                  placeholder={lang === 'hi' ? 'पारंपरिक / चर्च मंडली' : 'Traditional / Church choir'}
                  className="w-full h-10 px-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
                />
              </div>
            </div>

            <div>
              <label className="text-[11px] font-medium text-[#78808E] mb-1 block">
                {draftBookId === 'bagheli'
                  ? (lang === 'hi' ? 'गीत के बोल — बघेली / हिंदी' : 'Lyrics — Bagheli / Hindi')
                  : (lang === 'hi' ? 'गीत के बोल — हिंदी' : 'Lyrics — Hindi')}
              </label>
              <textarea
                rows={6}
                maxLength={10000}
                value={draftLyricsHi}
                onChange={(e) => setDraftLyricsHi(e.target.value)}
                placeholder={lang === 'hi' ? 'स्थायी और अंतरे यहाँ लिखें...' : 'Enter Hindi or Bagheli lyrics here...'}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm leading-relaxed"
              />
            </div>

            <div>
              <label className="text-[11px] font-medium text-[#78808E] mb-1 block">
                {lang === 'hi' ? 'गीत के बोल — अंग्रेजी' : 'Lyrics — English'}
              </label>
              <textarea
                rows={6}
                maxLength={10000}
                value={draftLyricsEn}
                onChange={(e) => setDraftLyricsEn(e.target.value)}
                placeholder={lang === 'hi' ? 'अंग्रेजी बोल यहाँ लिखें...' : 'Enter English lyrics here...'}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm leading-relaxed"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={savingSong}
                onClick={() => setEditorOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={savingSong}
                className="px-5 py-2 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingSong
                  ? lang === 'hi' ? 'सहेजा जा रहा है...' : 'Saving...'
                  : editingSong
                  ? lang === 'hi' ? 'अपडेट करें' : 'Update Song'
                  : lang === 'hi' ? 'बुक में जोड़ें' : 'Add to Book'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* In-app Delete Confirm Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-[#181B20] dark:text-white flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-red-600" />
              {lang === 'hi' ? 'गीत हटाएं?' : 'Remove Song?'}
            </h3>
            <p className="text-xs text-[#5B6270] dark:text-slate-400">
              {lang === 'hi'
                ? `क्या आप गीत #${deleteTarget.number} "${deleteTarget.titleHi || deleteTarget.titleEn}" को बुक से हटाना चाहते हैं?`
                : `Remove song #${deleteTarget.number} "${deleteTarget.titleEn || deleteTarget.titleHi}" from the book?`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {deleting ? (lang === 'hi' ? 'हटाया जा रहा है...' : 'Removing...') : (lang === 'hi' ? 'हटाएं' : 'Remove')}
              </button>
            </div>
          </div>
        </div>
      )}
      <GeetBulkImportModal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        lang={lang}
        uid={firebaseUser?.uid || null}
        authorName={profile?.fullName || firebaseUser?.displayName || 'Member'}
        defaultBookId={selectedBook === 'all' ? 'masihi' : selectedBook}
        books={BOOKS.map((b) => ({ id: b.id, titleHi: b.titleHi, titleEn: b.titleEn }))}
        categories={ALL_CATEGORIES.map((id) => ({ id, hi: CATEGORY_META[id].hi, en: CATEGORY_META[id].en }))}
        getNextNumberForBook={getNextNumberForBook}
        onImported={loadCustomSongs}
        notify={notify}
      />
    </div>
  );
};
