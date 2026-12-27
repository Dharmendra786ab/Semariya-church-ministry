import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  Bookmark,
  BookmarkCheck,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Headphones,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  StickyNote,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BIBLE_BOOKS,
  DEFAULT_DAILY_VERSE,
  loadFullBibleBook,
  TOTAL_BIBLE_BOOKS,
  TOTAL_BIBLE_CHAPTERS,
  type BibleChapterData,
} from '../lib/bibleData';
import { useApp } from '../components/AppContext';
import { broadcastNotificationWithPush } from '../lib/backgroundPush';
import { useWakeLock } from '../lib/useWakeLock';
import { softDeleteToRecycleBin } from '../lib/utils';
import type {
  BibleBookmark,
  BibleHighlightColor,
  BibleStudyNote,
  DailyVerse,
} from '../types/models';

interface SearchMatch {
  bookId: string;
  number: number;
  testament: 'OT' | 'NT';
  nameHi: string;
  nameEn: string;
  chapter: number;
  verse: number;
  hi: string;
  en: string;
}

interface ReadingPlanEntry {
  category: 'OT' | 'WISDOM' | 'NT';
  bookId: string;
  nameHi: string;
  nameEn: string;
  chapter: number;
}

interface SpeechQueueItem {
  verseNums: { v: number; weight: number }[];
  url: string;
  speechLang: 'hi' | 'en';
}

const HIGHLIGHT_CLASSES: Record<BibleHighlightColor, string> = {
  none: '',
  gold: 'bg-amber-50/90 dark:bg-amber-900/20',
  blue: 'bg-sky-50/90 dark:bg-sky-900/20',
  green: 'bg-emerald-50/90 dark:bg-emerald-900/20',
};

export const BibleView: React.FC = () => {
  const {
    authReady,
    firebaseUser,
    profile,
    isPastorOrAdmin,
    lang,
    notify,
    activeTab,
  } = useApp();

  const [testamentFilter, setTestamentFilter] = useState<'all' | 'OT' | 'NT'>('all');
  const [bookId, setBookId] = useState('john');
  const [chapterNum, setChapterNum] = useState(3);
  const [selectedStartVerse, setSelectedStartVerse] = useState<number>(1);
  const [targetVerse, setTargetVerse] = useState<number | null>(null);
  const [versionMode, setVersionMode] = useState<'hi' | 'en' | 'both'>(lang);

  const [loadedChapters, setLoadedChapters] = useState<BibleChapterData[]>([]);
  const [loadingBook, setLoadingBook] = useState(true);
  const [bookLoadError, setBookLoadError] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [searching, setSearching] = useState(false);

  const [bookmarks, setBookmarks] = useState<BibleBookmark[]>([]);
  const [studyNotes, setStudyNotes] = useState<BibleStudyNote[]>([]);
  const [dailyVerses, setDailyVerses] = useState<DailyVerse[]>([]);
  const [readingPlan, setReadingPlan] = useState<ReadingPlanEntry[]>([]);
  const [audioConfig, setAudioConfig] = useState<{ audioConfigured: boolean; providerNote: string } | null>(null);

  // Verse note & highlight inline editor state
  const [editingNoteVerse, setEditingNoteVerse] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [colorDraft, setColorDraft] = useState<BibleHighlightColor>('gold');
  const [savingNote, setSavingNote] = useState(false);

  // Built-in female-voice Audio Bible state (/api/bible/tts)
  const [voiceLang, setVoiceLang] = useState<'hi' | 'en' | 'both'>(lang);
  const [voiceRate, setVoiceRate] = useState<number>(1);
  const [speechStatus, setSpeechStatus] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [speechLoading, setSpeechLoading] = useState(false);
  const [speakingVerse, setSpeakingVerse] = useState<number | null>(null);
  const [tapToListenPending, setTapToListenPending] = useState<{
    verse?: number;
    audioLang?: 'hi' | 'en' | 'both';
  } | null>(null);

  // Voice preview & error banner state (/api/bible/tts/preview)
  const [testingVoice, setTestingVoice] = useState(false);
  const [testingLoading, setTestingLoading] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [autoNextChapter, setAutoNextChapter] = useState(true);

  useEffect(() => {
    setVersionMode(lang);
    setVoiceLang(lang);
  }, [lang]);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speechSessionRef = useRef(0);
  const audioAbortRef = useRef<AbortController | null>(null);
  const audioBlobCacheRef = useRef<Map<string, string>>(new Map());
  const pausedVerseRef = useRef<number | null>(null);
  const voiceRateRef = useRef<number>(voiceRate);
  voiceRateRef.current = voiceRate;
  const autoNextChapterRef = useRef<boolean>(autoNextChapter);
  autoNextChapterRef.current = autoNextChapter;
  const pendingAutoPlayRef = useRef<{
    bookId: string;
    chapter: number;
    voiceLang: 'hi' | 'en' | 'both';
    rate: number;
  } | null>(null);
  const verseRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const publishFormRef = useRef<HTMLFormElement | null>(null);

  // Admin Daily Verse publisher state
  const [dvBookId, setDvBookId] = useState('');
  const [dvChapter, setDvChapter] = useState(1);
  const [dvVerse, setDvVerse] = useState(1);
  const [dvChapterVerses, setDvChapterVerses] = useState<{ v: number; hi: string; en: string }[]>([]);
  const [dvLoadingVerse, setDvLoadingVerse] = useState(false);
  const [dvGeneratingNote, setDvGeneratingNote] = useState(false);
  const [dvNoteError, setDvNoteError] = useState('');
  const [refHi, setRefHi] = useState('');
  const [refEn, setRefEn] = useState('');
  const [textHi, setTextHi] = useState('');
  const [textEn, setTextEn] = useState('');
  const [noteHi, setNoteHi] = useState('');
  const [noteEn, setNoteEn] = useState('');
  const [publishingVerse, setPublishingVerse] = useState(false);
  const dvAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      dvAbortRef.current?.abort();
    };
  }, []);

  const filteredBooks = useMemo(
    () =>
      testamentFilter === 'all'
        ? BIBLE_BOOKS
        : BIBLE_BOOKS.filter((b) => b.testament === testamentFilter),
    [testamentFilter],
  );

  const selectedBook = useMemo(
    () => BIBLE_BOOKS.find((b) => b.id === bookId) || BIBLE_BOOKS[0],
    [bookId],
  );

  const selectedChapter = useMemo(() => {
    if (loadedChapters.length === 0) return null;
    return loadedChapters.find((c) => c.chapter === chapterNum) || loadedChapters[0];
  }, [loadedChapters, chapterNum]);

  useWakeLock(
    (activeTab === 'bible' && Boolean(selectedChapter)) ||
      speechStatus === 'playing' ||
      speechLoading ||
      testingVoice ||
      testingLoading,
  );

  const chapterNotesByVerse = useMemo(() => {
    const map = new Map<number, BibleStudyNote>();
    for (const n of studyNotes) {
      if (n.bookId === selectedBook.id && n.chapter === chapterNum) {
        map.set(n.verse, n);
      }
    }
    return map;
  }, [studyNotes, selectedBook.id, chapterNum]);

  // Keep voice language naturally synced when user switches single-language reader mode
  useEffect(() => {
    if (versionMode === 'hi') setVoiceLang('hi');
    else if (versionMode === 'en') setVoiceLang('en');
  }, [versionMode]);

  const stopSpeech = useCallback(() => {
    speechSessionRef.current += 1;
    pausedVerseRef.current = null;
    setTestingVoice(false);
    setTestingLoading(false);
    setSpeechError(null);
    audioAbortRef.current?.abort();
    audioAbortRef.current = null;
    setSpeechLoading(false);
    setSpeechStatus('idle');
    setSpeakingVerse(null);
    const el = audioRef.current;
    if (el) {
      el.onended = null;
      el.onerror = null;
      el.ontimeupdate = null;
      try {
        el.pause();
        el.currentTime = 0;
        el.removeAttribute('src');
        el.load();
      } catch {
        // ignore audio reset errors
      }
    }
  }, []);

  const handleTestVoice = useCallback(async () => {
    if (testingVoice || testingLoading) {
      stopSpeech();
      return;
    }

    stopSpeech();
    const el = audioRef.current;
    if (!el) return;

    const sessionId = ++speechSessionRef.current;
    const controller = new AbortController();
    audioAbortRef.current = controller;
    setTestingLoading(true);
    setSpeechError(null);

    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 45000);

    const previewUrl = `/api/bible/tts/preview?lang=${voiceLang === 'en' ? 'en' : 'hi'}`;
    try {
      let blobUrl = audioBlobCacheRef.current.get(previewUrl);
      if (!blobUrl) {
        const res = await fetch(previewUrl, { signal: controller.signal });
        if (!res.ok) {
          let errMsg = '';
          try {
            const j = (await res.json()) as { error?: string };
            errMsg = j.error || '';
          } catch {
            // ignore
          }
          throw new Error(errMsg || `HTTP ${res.status}`);
        }
        const blob = await res.blob();
        if (blob.size <= 44) {
          throw new Error(lang === 'hi' ? 'आवाज़ की फ़ाइल खाली मिली।' : 'Empty audio file received.');
        }
        blobUrl = URL.createObjectURL(blob);
        audioBlobCacheRef.current.set(previewUrl, blobUrl);
      }

      if (speechSessionRef.current !== sessionId || controller.signal.aborted) return;
      el.onended = () => {
        if (speechSessionRef.current === sessionId) {
          setTestingVoice(false);
          setTestingLoading(false);
        }
      };
      el.onerror = () => {
        if (speechSessionRef.current === sessionId) {
          setTestingVoice(false);
          setTestingLoading(false);
          const msg =
            lang === 'hi'
              ? 'आवाज़ का नमूना चलाने में त्रुटि हुई।'
              : 'Could not play voice preview.';
          setSpeechError(msg);
          notify(msg, 'error');
        }
      };
      el.ontimeupdate = null;
      el.src = blobUrl;
      el.playbackRate = voiceRateRef.current || 1;
      await el.play();
      if (speechSessionRef.current === sessionId) {
        setTestingLoading(false);
        setTestingVoice(true);
      }
    } catch (err) {
      if (speechSessionRef.current !== sessionId) return;
      if (controller.signal.aborted && !timedOut) return;
      setTestingLoading(false);
      setTestingVoice(false);
      const errMsg = timedOut
        ? lang === 'hi'
          ? 'आवाज़ लोड होने में समय लग गया। कृपया दोबारा प्रयास करें।'
          : 'Voice preview timed out. Please try again.'
        : err instanceof Error && err.message
          ? err.message
          : lang === 'hi'
            ? 'आवाज़ का नमूना लोड नहीं हो सका। कृपया पुनः प्रयास करें।'
            : 'Could not play voice preview. Please try again.';
      setSpeechError(errMsg);
      notify(errMsg, 'error');
    } finally {
      window.clearTimeout(timeoutId);
    }
  }, [lang, notify, stopSpeech, testingLoading, testingVoice, voiceLang]);

  useEffect(() => {
    const cache = audioBlobCacheRef.current;
    return () => {
      stopSpeech();
      for (const blobUrl of cache.values()) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore revoke errors
        }
      }
      cache.clear();
    };
  }, [stopSpeech]);

  // Load full book JSON (with backend API chapter fallback if static bundle unavailable)
  const fetchSelectedBook = useCallback(async (id: string) => {
    setLoadingBook(true);
    setBookLoadError(false);
    try {
      const chapters = await loadFullBibleBook(id);
      setLoadedChapters(chapters);
    } catch (err) {
      console.error('Failed to load Bible book:', err);
      setLoadedChapters([]);
      setBookLoadError(true);
    } finally {
      setLoadingBook(false);
    }
  }, []);

  useEffect(() => {
    if (!pendingAutoPlayRef.current || pendingAutoPlayRef.current.bookId !== bookId) {
      pendingAutoPlayRef.current = null;
      stopSpeech();
    }
    setEditingNoteVerse(null);
    setSelectedStartVerse(1);
    fetchSelectedBook(bookId);
  }, [bookId, fetchSelectedBook, stopSpeech]);

  useEffect(() => {
    if (!pendingAutoPlayRef.current || pendingAutoPlayRef.current.chapter !== chapterNum) {
      pendingAutoPlayRef.current = null;
      stopSpeech();
    }
    setEditingNoteVerse(null);
    setSelectedStartVerse(1);
  }, [chapterNum, stopSpeech]);

  useEffect(() => {
    if (!targetVerse || loadingBook || !selectedChapter) return;
    const el = verseRefs.current.get(targetVerse);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const timer = window.setTimeout(() => setTargetVerse(null), 4000);
    return () => window.clearTimeout(timer);
  }, [targetVerse, loadingBook, selectedChapter]);

  useEffect(() => {
    if (speakingVerse == null || speakingVerse <= 0) return;
    const el = verseRefs.current.get(speakingVerse);
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [speakingVerse]);

  // Backend metadata: Bible config + Daily Reading Plan
  useEffect(() => {
    fetch('/api/bible/config')
      .then((r) => r.json())
      .then((d: { audioConfigured: boolean; providerNote: string }) => {
        setAudioConfig(d);
      })
      .catch(() => {});

    fetch('/api/bible/reading-plan')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.readings)) setReadingPlan(d.readings);
      })
      .catch(() => {});
  }, []);

  // Real-time Firestore subscriptions (strictly gated on authReady + uid)
  const uid = firebaseUser?.uid || null;
  useEffect(() => {
    if (!authReady || !uid) {
      setBookmarks([]);
      setStudyNotes([]);
      setDailyVerses([]);
      return;
    }

    const unsubBookmarks = onSnapshot(
      query(collection(db, 'bookmarks'), where('ownerId', '==', uid), limit(50)),
      (snap) => {
        const items = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<BibleBookmark, 'id'>) }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setBookmarks(items);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'bookmarks');
        } catch {
          // logged structured FirestoreErrorInfo
        }
      },
    );

    const unsubNotes = onSnapshot(
      query(collection(db, 'bibleStudyNotes'), where('ownerId', '==', uid), limit(100)),
      (snap) => {
        const items = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<BibleStudyNote, 'id'>) }))
          .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        setStudyNotes(items);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'bibleStudyNotes');
        } catch {
          // logged structured FirestoreErrorInfo
        }
      },
    );

    const unsubDaily = onSnapshot(
      query(collection(db, 'dailyVerses'), where('isDeleted', '==', false), limit(20)),
      (snap) => {
        const items = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<DailyVerse, 'id'>) }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setDailyVerses(items);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'dailyVerses');
        } catch {
          // logged structured FirestoreErrorInfo
        }
      },
    );

    return () => {
      unsubBookmarks();
      unsubNotes();
      unsubDaily();
    };
  }, [authReady, uid]);

  // Full 66-book bilingual search via server API + local fallback
  useEffect(() => {
    const q = searchTerm.trim();
    if (!q) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/bible/search?q=${encodeURIComponent(q)}&testament=${encodeURIComponent(testamentFilter)}&limit=40`,
          { signal: controller.signal },
        );
        if (!res.ok) throw new Error('Search request failed');
        const data = (await res.json()) as { matches?: SearchMatch[] };
        setSearchResults(data.matches || []);
      } catch (err) {
        if (controller.signal.aborted) return;
        const qLower = q.toLowerCase();
        const fallbackMatches: SearchMatch[] = [];
        for (const ch of loadedChapters) {
          for (const v of ch.verses) {
            if (v.hi.toLowerCase().includes(qLower) || v.en.toLowerCase().includes(qLower)) {
              fallbackMatches.push({
                bookId: selectedBook.id,
                number: selectedBook.number,
                testament: selectedBook.testament,
                nameHi: selectedBook.nameHi,
                nameEn: selectedBook.nameEn,
                chapter: ch.chapter,
                verse: v.v,
                hi: v.hi,
                en: v.en,
              });
            }
          }
        }
        setSearchResults(fallbackMatches.slice(0, 30));
        console.error('Bible search error:', err);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchTerm, testamentFilter, loadedChapters, selectedBook]);

  const fetchAudioBlobUrl = useCallback(
    async (url: string, signal: AbortSignal): Promise<string> => {
      const existing = audioBlobCacheRef.current.get(url);
      if (existing) return existing;

      const timeoutCtrl = new AbortController();
      let timedOut = false;
      const onParentAbort = () => timeoutCtrl.abort();
      signal.addEventListener('abort', onParentAbort, { once: true });
      const timeoutId = window.setTimeout(() => {
        timedOut = true;
        timeoutCtrl.abort();
      }, 120000);

      try {
        const res = await fetch(url, { signal: timeoutCtrl.signal });
        if (!res.ok) {
          let errMsg = '';
          try {
            const errJson = (await res.json()) as { error?: string };
            errMsg = errJson.error || '';
          } catch {
            // non-JSON error body
          }
          throw new Error(errMsg || `HTTP ${res.status}`);
        }
        const blob = await res.blob();
        if (blob.size <= 44) {
          throw new Error(lang === 'hi' ? 'ऑडियो डेटा खाली प्राप्त हुआ।' : 'Received empty audio clip.');
        }
        const blobUrl = URL.createObjectURL(blob);
        audioBlobCacheRef.current.set(url, blobUrl);
        if (audioBlobCacheRef.current.size > 60) {
          const firstKey = audioBlobCacheRef.current.keys().next().value;
          if (firstKey) {
            const oldUrl = audioBlobCacheRef.current.get(firstKey);
            audioBlobCacheRef.current.delete(firstKey);
            if (oldUrl) {
              try {
                URL.revokeObjectURL(oldUrl);
              } catch {
                // ignore
              }
            }
          }
        }
        return blobUrl;
      } catch (err) {
        if (timedOut && !signal.aborted) {
          throw new Error(
            lang === 'hi'
              ? 'ऑडियो लोड होने में समय लग गया। कृपया दोबारा प्रयास करें।'
              : 'Audio took too long to load. Please retry.',
          );
        }
        throw err;
      } finally {
        window.clearTimeout(timeoutId);
        signal.removeEventListener('abort', onParentAbort);
      }
    },
    [lang],
  );

  const startPlayback = useCallback(
    (
      startFromVerseNum?: number,
      overrideVoiceLang?: 'hi' | 'en' | 'both',
      overrideRate?: number,
    ) => {
      if (!selectedChapter || selectedChapter.verses.length === 0) return;

      const activeVoiceLang = overrideVoiceLang || voiceLang;
      const activeRate = overrideRate || voiceRateRef.current || 1;

      const versesToRead = startFromVerseNum
        ? selectedChapter.verses.filter((v) => v.v >= startFromVerseNum)
        : selectedChapter.verses;

      if (versesToRead.length === 0) return;

      const includeIntroAtStart = !startFromVerseNum || startFromVerseNum === selectedChapter.verses[0]?.v;

      const makeRangeUrl = (vStart: number, vEnd: number, l: 'hi' | 'en', withIntro = false) => {
        const q = new URLSearchParams({
          bookId: selectedBook.id,
          chapter: String(selectedChapter.chapter),
          verseStart: String(vStart),
          verseEnd: String(vEnd),
          lang: l,
        });
        if (withIntro) q.set('intro', '1');
        return `/api/bible/tts?${q.toString()}`;
      };

      const queue: SpeechQueueItem[] = [];

      if (activeVoiceLang === 'both') {
        // Fast-start: 1st batch = 1 verse (~3s start), subsequent batches = up to 3 paired verses (~420 chars)
        let batchStartIdx = 0;
        while (batchStartIdx < versesToRead.length) {
          const isFirstBatch = batchStartIdx === 0;
          const maxVerses = isFirstBatch ? 1 : 3;
          const maxChars = isFirstBatch ? 260 : 440;
          const hiVerses: { v: number; weight: number }[] = [];
          const enVerses: { v: number; weight: number }[] = [];
          let charHi = 0;
          let charEn = 0;
          let i = batchStartIdx;
          while (i < versesToRead.length && hiVerses.length < maxVerses) {
            const v = versesToRead[i];
            const lenHi = v.hi.length + 6;
            const lenEn = v.en.length + 10;
            if (hiVerses.length > 0 && (charHi + lenHi > maxChars || charEn + lenEn > maxChars)) break;
            hiVerses.push({ v: v.v, weight: Math.max(lenHi, 12) });
            enVerses.push({ v: v.v, weight: Math.max(lenEn, 12) });
            charHi += lenHi;
            charEn += lenEn;
            i += 1;
          }
          const vStart = hiVerses[0].v;
          const vEnd = hiVerses[hiVerses.length - 1].v;
          const withIntro = includeIntroAtStart && batchStartIdx === 0;
          queue.push({
            verseNums: hiVerses,
            url: makeRangeUrl(vStart, vEnd, 'hi', withIntro),
            speechLang: 'hi',
          });
          queue.push({
            verseNums: enVerses,
            url: makeRangeUrl(vStart, vEnd, 'en', withIntro),
            speechLang: 'en',
          });
          batchStartIdx = i;
        }
      } else {
        // Progressive fast-start: 1st clip = verse 1 alone (~6-9s start), 2nd clip = up to 2 verses, rest = up to 3 verses (~360 chars)
        const targetL: 'hi' | 'en' = activeVoiceLang === 'en' ? 'en' : 'hi';
        let batchStartIdx = 0;
        let batchNum = 0;
        while (batchStartIdx < versesToRead.length) {
          const maxVerses = batchNum === 0 ? 1 : batchNum === 1 ? 2 : 3;
          const maxChars = batchNum === 0 ? 160 : batchNum === 1 ? 240 : 360;
          const batchVerses: { v: number; weight: number }[] = [];
          let charCount = 0;
          let i = batchStartIdx;
          while (i < versesToRead.length && batchVerses.length < maxVerses) {
            const v = versesToRead[i];
            const txtLen = (targetL === 'hi' ? v.hi : v.en).length + 8;
            if (batchVerses.length > 0 && charCount + txtLen > maxChars) break;
            batchVerses.push({ v: v.v, weight: Math.max(txtLen, 12) });
            charCount += txtLen;
            i += 1;
          }
          const vStart = batchVerses[0].v;
          const vEnd = batchVerses[batchVerses.length - 1].v;
          const withIntro = includeIntroAtStart && batchStartIdx === 0;
          queue.push({
            verseNums: batchVerses,
            url: makeRangeUrl(vStart, vEnd, targetL, withIntro),
            speechLang: targetL,
          });
          batchStartIdx = i;
          batchNum += 1;
        }
      }

      stopSpeech();
      setTapToListenPending(null);
      setSpeechError(null);
      const sessionId = ++speechSessionRef.current;
      const controller = new AbortController();
      audioAbortRef.current = controller;
      pausedVerseRef.current = null;
      setSpeechStatus('playing');
      setSpeechLoading(true);

      let idx = 0;

      const playNext = async () => {
        if (speechSessionRef.current !== sessionId || controller.signal.aborted) return;
        if (idx >= queue.length) {
          if (autoNextChapterRef.current) {
            if (selectedChapter.chapter < selectedBook.chapterCount) {
              pendingAutoPlayRef.current = {
                bookId: selectedBook.id,
                chapter: selectedChapter.chapter + 1,
                voiceLang: activeVoiceLang,
                rate: activeRate,
              };
              setSpeechLoading(true);
              setSpeakingVerse(null);
              pausedVerseRef.current = null;
              setChapterNum(selectedChapter.chapter + 1);
              return;
            }
            const currentIdx = BIBLE_BOOKS.findIndex((b) => b.id === selectedBook.id);
            if (currentIdx >= 0 && currentIdx < BIBLE_BOOKS.length - 1) {
              const nextBook = BIBLE_BOOKS[currentIdx + 1];
              pendingAutoPlayRef.current = {
                bookId: nextBook.id,
                chapter: 1,
                voiceLang: activeVoiceLang,
                rate: activeRate,
              };
              setSpeechLoading(true);
              setSpeakingVerse(null);
              pausedVerseRef.current = null;
              setBookId(nextBook.id);
              setChapterNum(1);
              return;
            }
          }
          setSpeechLoading(false);
          setSpeechStatus('idle');
          setSpeakingVerse(null);
          pausedVerseRef.current = null;
          return;
        }

        const item = queue[idx];
        const firstVerse = item.verseNums[0]?.v ?? 0;
        setSpeakingVerse(firstVerse > 0 ? firstVerse : null);
        if (firstVerse > 0) {
          pausedVerseRef.current = firstVerse;
        }

        const el = audioRef.current;
        if (!el) {
          setSpeechLoading(false);
          setSpeechStatus('idle');
          return;
        }

        const isCached = audioBlobCacheRef.current.has(item.url);
        setSpeechLoading(!isCached);

        try {
          const blobUrl = await fetchAudioBlobUrl(item.url, controller.signal);
          if (speechSessionRef.current !== sessionId || controller.signal.aborted) return;

          const totalWeight = item.verseNums.reduce((acc, cur) => acc + cur.weight, 0) || 1;
          el.ontimeupdate = () => {
            if (speechSessionRef.current !== sessionId || item.verseNums.length <= 1) return;
            if (!Number.isFinite(el.duration) || el.duration <= 0) return;
            const ratio = Math.min(0.999, Math.max(0, el.currentTime / el.duration));
            const targetWeight = ratio * totalWeight;
            let acc = 0;
            for (const entry of item.verseNums) {
              acc += entry.weight;
              if (targetWeight <= acc) {
                if (entry.v > 0) {
                  setSpeakingVerse((prev) => (prev === entry.v ? prev : entry.v));
                  pausedVerseRef.current = entry.v;
                }
                break;
              }
            }
          };

          el.onended = () => {
            if (speechSessionRef.current !== sessionId) return;
            el.ontimeupdate = null;
            idx += 1;
            void playNext();
          };
          el.onerror = () => {
            if (speechSessionRef.current !== sessionId) return;
            el.ontimeupdate = null;
            pausedVerseRef.current =
              pausedVerseRef.current || firstVerse || startFromVerseNum || selectedChapter.verses[0]?.v || 1;
            setSpeechLoading(false);
            setSpeechStatus('paused');
            const msg =
              lang === 'hi'
                ? 'ऑडियो चलाने में समस्या आई। कृपया "जारी रखें" दबाएँ।'
                : 'Audio playback error. Please tap Resume.';
            setSpeechError(msg);
            notify(msg, 'error');
          };

          el.src = blobUrl;
          el.playbackRate = voiceRateRef.current || activeRate;
          await el.play();

          if (speechSessionRef.current === sessionId) {
            setSpeechLoading(false);
            setTapToListenPending(null);
            setSpeechError(null);
            // Look-ahead prefetch next 2 batches sequentially while current audio plays for gapless chapter flow
            const next1 = queue[idx + 1];
            const next2 = queue[idx + 2];
            if (next1 && !audioBlobCacheRef.current.has(next1.url)) {
              void fetchAudioBlobUrl(next1.url, controller.signal)
                .then(() => {
                  if (
                    speechSessionRef.current === sessionId &&
                    !controller.signal.aborted &&
                    next2 &&
                    !audioBlobCacheRef.current.has(next2.url)
                  ) {
                    void fetchAudioBlobUrl(next2.url, controller.signal).catch(() => {});
                  }
                })
                .catch(() => {});
            } else if (next2 && !audioBlobCacheRef.current.has(next2.url)) {
              void fetchAudioBlobUrl(next2.url, controller.signal).catch(() => {});
            }
          }
        } catch (err) {
          if (controller.signal.aborted || speechSessionRef.current !== sessionId) return;
          const errName = (err as { name?: string })?.name || '';
          if (errName === 'NotAllowedError') {
            setSpeechLoading(false);
            setSpeechStatus('idle');
            setSpeakingVerse(null);
            setTapToListenPending({ verse: startFromVerseNum, audioLang: activeVoiceLang });
            return;
          }
          // Pause at current verse without ever switching to a robotic AI fallback voice
          pausedVerseRef.current = firstVerse > 0 ? firstVerse : startFromVerseNum || selectedChapter.verses[0]?.v || 1;
          setSpeechLoading(false);
          setSpeechStatus('paused');
          const errText =
            err instanceof Error && err.message
              ? err.message
              : lang === 'hi'
                ? 'ऑडियो आवाज़ लोड होने में समस्या आई। कृपया "जारी रखें" दबाएँ।'
                : 'Audio voice interrupted. Please tap Resume to continue.';
          setSpeechError(errText);
          notify(errText, 'error');
        }
      };

      void playNext();
    },
    [
      fetchAudioBlobUrl,
      lang,
      notify,
      selectedBook.id,
      selectedChapter,
      stopSpeech,
      voiceLang,
    ],
  );

  const handlePauseSpeech = () => {
    const resumeTarget = pausedVerseRef.current || speakingVerse || selectedChapter?.verses[0]?.v || 1;
    speechSessionRef.current += 1;
    audioAbortRef.current?.abort();
    audioAbortRef.current = null;
    const el = audioRef.current;
    if (el) {
      el.ontimeupdate = null;
      if (!el.paused) {
        el.pause();
      }
    }
    pausedVerseRef.current = resumeTarget;
    setSpeechLoading(false);
    setSpeechStatus('paused');
  };

  const handleResumeSpeech = () => {
    const resumeVerse = pausedVerseRef.current || speakingVerse || selectedChapter?.verses[0]?.v || 1;
    startPlayback(resumeVerse);
  };

  // Auto-start playback when advancing to the next chapter automatically
  useEffect(() => {
    const pending = pendingAutoPlayRef.current;
    if (!pending) return;
    if (
      loadingBook ||
      !selectedChapter ||
      selectedBook.id !== pending.bookId ||
      selectedChapter.chapter !== pending.chapter
    ) {
      return;
    }
    pendingAutoPlayRef.current = null;
    startPlayback(1, pending.voiceLang, pending.rate);
  }, [loadingBook, selectedBook.id, selectedChapter, startPlayback]);

  const handlePrevChapter = () => {
    if (chapterNum > 1) {
      setChapterNum(chapterNum - 1);
      return;
    }
    const currentIdx = BIBLE_BOOKS.findIndex((b) => b.id === selectedBook.id);
    if (currentIdx > 0) {
      const prevBook = BIBLE_BOOKS[currentIdx - 1];
      setBookId(prevBook.id);
      setChapterNum(prevBook.chapterCount);
    }
  };

  const handleNextChapter = () => {
    if (chapterNum < selectedBook.chapterCount) {
      setChapterNum(chapterNum + 1);
      return;
    }
    const currentIdx = BIBLE_BOOKS.findIndex((b) => b.id === selectedBook.id);
    if (currentIdx >= 0 && currentIdx < BIBLE_BOOKS.length - 1) {
      const nextBook = BIBLE_BOOKS[currentIdx + 1];
      setBookId(nextBook.id);
      setChapterNum(1);
    }
  };

  const handleBookmark = async (verseNum: number, isContinue = false) => {
    if (!firebaseUser) {
      notify(lang === 'hi' ? 'बुकमार्क सहेजने के लिए साइन इन करें।' : 'Please sign in to save bookmarks.', 'info');
      return;
    }
    const ch = selectedChapter?.chapter || chapterNum;
    const payload = {
      ownerId: firebaseUser.uid,
      bookId: selectedBook.id.slice(0, 64),
      chapter: ch,
      verse: verseNum,
      note: `${selectedBook.nameHi} · ${selectedBook.nameEn} ${ch}:${verseNum}`.slice(0, 500),
      isContinueReading: isContinue,
      createdAt: new Date().toISOString(),
    };

    try {
      if (isContinue) {
        const continueDocId = `${firebaseUser.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 110)}_continue`;
        await setDoc(doc(db, 'bookmarks', continueDocId), payload);
        notify(lang === 'hi' ? 'पठन स्थान सहेजा गया।' : 'Reading progress saved.', 'success');
      } else {
        await addDoc(collection(db, 'bookmarks'), payload);
        notify(lang === 'hi' ? 'बुकमार्क सहेजा गया।' : 'Bookmark saved.', 'success');
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, 'bookmarks');
      } catch {
        // logged structured error
      }
      notify(lang === 'hi' ? 'बुकमार्क सहेजने में त्रुटि हुई।' : 'Failed to save bookmark.', 'error');
    }
  };

  const handleDeleteBookmark = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'bookmarks', id));
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `bookmarks/${id}`);
      } catch {
        // logged structured error
      }
      notify(lang === 'hi' ? 'बुकमार्क हटाने में त्रुटि हुई।' : 'Failed to remove bookmark.', 'error');
    }
  };

  const openNoteEditor = (verseNum: number) => {
    if (!firebaseUser) {
      notify(lang === 'hi' ? 'नोट लिखने के लिए साइन इन करें।' : 'Please sign in to save study notes.', 'info');
      return;
    }
    if (editingNoteVerse === verseNum) {
      setEditingNoteVerse(null);
      return;
    }
    const existingNote = chapterNotesByVerse.get(verseNum);
    setEditingNoteVerse(verseNum);
    setNoteDraft(existingNote?.note || '');
    setColorDraft(existingNote?.highlightColor || 'gold');
  };

  const handleSaveStudyNote = async (verseNum: number, verseHi: string, verseEn: string) => {
    if (!firebaseUser) return;
    const trimmed = noteDraft.trim().slice(0, 2000);
    if (!trimmed) {
      notify(lang === 'hi' ? 'कृपया अध्ययन नोट लिखें।' : 'Please enter a study note.', 'error');
      return;
    }
    setSavingNote(true);
    const ch = selectedChapter?.chapter || chapterNum;
    const existingNote = chapterNotesByVerse.get(verseNum);
    const safeUid = firebaseUser.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const noteId = existingNote?.id || `${safeUid}_${selectedBook.id}_${ch}_${verseNum}`.slice(0, 128);
    const now = new Date().toISOString();

    try {
      await setDoc(doc(db, 'bibleStudyNotes', noteId), {
        ownerId: firebaseUser.uid,
        bookId: selectedBook.id.slice(0, 64),
        bookNameHi: selectedBook.nameHi.slice(0, 80),
        bookNameEn: selectedBook.nameEn.slice(0, 80),
        chapter: ch,
        verse: verseNum,
        verseTextHi: verseHi.slice(0, 1000),
        verseTextEn: verseEn.slice(0, 1000),
        note: trimmed,
        highlightColor: colorDraft,
        createdAt: existingNote?.createdAt || now,
        updatedAt: now,
      });
      setEditingNoteVerse(null);
      notify(lang === 'hi' ? 'अध्ययन नोट सहेजा गया।' : 'Study note saved.', 'success');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `bibleStudyNotes/${noteId}`);
      } catch {
        // logged structured error
      }
      notify(lang === 'hi' ? 'नोट सहेजने में त्रुटि हुई।' : 'Failed to save study note.', 'error');
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteStudyNote = async (noteId: string) => {
    try {
      await deleteDoc(doc(db, 'bibleStudyNotes', noteId));
      if (editingNoteVerse !== null) setEditingNoteVerse(null);
      notify(lang === 'hi' ? 'नोट हटाया गया।' : 'Study note removed.', 'info');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `bibleStudyNotes/${noteId}`);
      } catch {
        // logged structured error
      }
      notify(lang === 'hi' ? 'नोट हटाने में त्रुटि हुई।' : 'Failed to delete study note.', 'error');
    }
  };

  const dvSelectedBook = useMemo(
    () => (dvBookId ? BIBLE_BOOKS.find((b) => b.id === dvBookId) || null : null),
    [dvBookId],
  );

  const fetchDailyVerseCommentary = useCallback(
    async (targetBookId: string, targetChapter: number, targetVerse: number) => {
      dvAbortRef.current?.abort();
      const controller = new AbortController();
      dvAbortRef.current = controller;
      setDvGeneratingNote(true);
      setDvNoteError('');
      try {
        const res = await fetch('/api/bible/daily-verse-commentary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookId: targetBookId,
            chapter: targetChapter,
            verseStart: targetVerse,
          }),
          signal: controller.signal,
        });
        const data = (await res.json()) as {
          noteHi?: string;
          noteEn?: string;
          error?: string;
        };
        if (controller.signal.aborted) return;
        if (!res.ok) {
          setDvNoteError(
            data.error ||
              (lang === 'hi'
                ? 'टिप्पणी तैयार नहीं हो सकी। कृपया पुनः प्रयास करें।'
                : 'Could not generate commentary. Please try again.'),
          );
          return;
        }
        if (data.noteHi) setNoteHi(data.noteHi.slice(0, 1000));
        if (data.noteEn) setNoteEn(data.noteEn.slice(0, 1000));
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setDvNoteError(
          lang === 'hi'
            ? 'टिप्पणी बनाने में नेटवर्क त्रुटि हुई।'
            : 'Network error while generating commentary.',
        );
      } finally {
        if (dvAbortRef.current === controller) {
          setDvGeneratingNote(false);
        }
      }
    },
    [lang],
  );

  const populateDailyVerseFromBible = useCallback(
    async (targetBookId: string, targetChapter: number, targetVerse?: number) => {
      if (!targetBookId) {
        dvAbortRef.current?.abort();
        setDvBookId('');
        setDvChapter(1);
        setDvVerse(1);
        setDvChapterVerses([]);
        setRefHi('');
        setRefEn('');
        setTextHi('');
        setTextEn('');
        setNoteHi('');
        setNoteEn('');
        setDvNoteError('');
        setDvGeneratingNote(false);
        return;
      }

      const bookMeta = BIBLE_BOOKS.find((b) => b.id === targetBookId);
      if (!bookMeta) return;

      const safeChapter = Math.min(Math.max(targetChapter, 1), bookMeta.chapterCount);
      setDvBookId(targetBookId);
      setDvChapter(safeChapter);
      setDvLoadingVerse(true);
      setDvNoteError('');

      try {
        const chapters = await loadFullBibleBook(targetBookId);
        const chapterData = chapters.find((c) => c.chapter === safeChapter) || chapters[0];
        const verses = chapterData?.verses || [];
        setDvChapterVerses(verses);
        if (verses.length === 0) return;

        const chosen =
          (targetVerse ? verses.find((item) => item.v === targetVerse) : undefined) || verses[0];
        setDvVerse(chosen.v);
        setRefHi(`${bookMeta.nameHi} ${safeChapter}:${chosen.v}`.slice(0, 120));
        setRefEn(`${bookMeta.nameEn} ${safeChapter}:${chosen.v}`.slice(0, 120));
        setTextHi(chosen.hi.trim().slice(0, 1500));
        setTextEn(chosen.en.trim().slice(0, 1500));
        setNoteHi('');
        setNoteEn('');
        void fetchDailyVerseCommentary(targetBookId, safeChapter, chosen.v);
      } catch {
        notify(
          lang === 'hi'
            ? 'इस पुस्तक का वचन लोड नहीं हो सका।'
            : 'Could not load verses for this book.',
          'error',
        );
      } finally {
        setDvLoadingVerse(false);
      }
    },
    [fetchDailyVerseCommentary, lang, notify],
  );

  const handlePublishDailyVerse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isPastorOrAdmin) return;
    if (!refHi.trim() || !refEn.trim() || !textHi.trim() || !textEn.trim()) {
      notify(
        lang === 'hi'
          ? 'कृपया पहले पुस्तक और अध्याय चुनें।'
          : 'Please select a Bible book and chapter first.',
        'error',
      );
      return;
    }
    setPublishingVerse(true);
    try {
      const now = new Date().toISOString();
      const payload: Record<string, unknown> = {
        referenceHi: refHi.trim().slice(0, 120),
        referenceEn: refEn.trim().slice(0, 120),
        textHi: textHi.trim().slice(0, 1500),
        textEn: textEn.trim().slice(0, 1500),
        date: now.slice(0, 10),
        authorId: firebaseUser.uid,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      };
      if (noteHi.trim()) payload.noteHi = noteHi.trim().slice(0, 1000);
      if (noteEn.trim()) payload.noteEn = noteEn.trim().slice(0, 1000);

      const createdVerse = await addDoc(collection(db, 'dailyVerses'), payload);
      const createdNotif = await addDoc(collection(db, 'notifications'), {
        title: `${lang === 'hi' ? 'दैनिक वचन' : 'Daily Verse'}: ${(lang === 'hi' ? refHi : refEn).trim()}`.slice(0, 160),
        message: (lang === 'hi' ? textHi : textEn).trim().slice(0, 1000),
        fullDetails: [
          `${refHi.trim()} / ${refEn.trim()}`,
          `"${textHi.trim()}"`,
          `"${textEn.trim()}"`,
          noteHi.trim() ? `\n${noteHi.trim()}` : '',
          noteEn.trim() ? `\n${noteEn.trim()}` : '',
        ]
          .filter(Boolean)
          .join('\n')
          .slice(0, 4000),
        metaPrimary: now.slice(0, 10),
        metaSecondary: `${refHi.trim()} · ${refEn.trim()}`.slice(0, 300),
        category: 'verse',
        sourceType: 'verse',
        sourceId: createdVerse.id,
        targetUserId: 'all',
        isPrivate: false,
        authorId: firebaseUser.uid,
        authorName: (profile?.fullName || firebaseUser.displayName || 'Pastor').slice(0, 120),
        readBy: [],
        dismissedBy: [],
        isDeleted: false,
        createdAt: now,
      }).catch(() => null);
      broadcastNotificationWithPush({
        title: `${lang === 'hi' ? 'दैनिक वचन' : 'Daily Verse'}: ${refHi.trim() || refEn.trim()}`,
        body: `${lang === 'hi' ? 'दैनिक वचन' : 'Daily Verse'}: ${refHi.trim() || refEn.trim()}`.slice(0, 180),
        category: 'verse',
        excludeUid: firebaseUser.uid,
        notifId: createdNotif?.id,
      });
      dvAbortRef.current?.abort();
      setDvBookId('');
      setDvChapter(1);
      setDvVerse(1);
      setDvChapterVerses([]);
      setDvNoteError('');
      setDvGeneratingNote(false);
      setRefHi('');
      setRefEn('');
      setTextHi('');
      setTextEn('');
      setNoteHi('');
      setNoteEn('');
      notify(lang === 'hi' ? 'दैनिक वचन प्रकाशित हुआ।' : 'Daily verse published.', 'success');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'dailyVerses');
      } catch {
        // logged structured error
      }
      notify(lang === 'hi' ? 'वचन प्रकाशित नहीं हो सका।' : 'Failed to publish verse.', 'error');
    } finally {
      setPublishingVerse(false);
    }
  };

  const handleDeleteDailyVerse = async (v: DailyVerse) => {
    if (!firebaseUser || !profile) return;
    try {
      await softDeleteToRecycleBin({
        collectionName: 'dailyVerses',
        docId: v.id,
        title: `Verse: ${v.referenceEn}`,
        deletedBy: firebaseUser.uid,
        deletedByName: profile.fullName,
      });
      notify(lang === 'hi' ? 'वचन हटाया गया।' : 'Verse removed.', 'info');
    } catch (err) {
      console.error('Daily verse delete error:', err);
      notify(lang === 'hi' ? 'वचन हटाया नहीं जा सका।' : 'Could not remove verse.', 'error');
    }
  };

  const latestVerse = dailyVerses[0] || DEFAULT_DAILY_VERSE;
  const continueItem = bookmarks.find((b) => b.isContinueReading);
  const savedVerseBookmarks = bookmarks.filter((b) => !b.isContinueReading);
  const canGoPrev = selectedBook.number > 1 || chapterNum > 1;
  const canGoNext = selectedBook.number < TOTAL_BIBLE_BOOKS || chapterNum < selectedBook.chapterCount;

  return (
    <div className="space-y-6">
      {/* Header + Bilingual Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#181B20] dark:text-white">
            {lang === 'hi' ? 'पवित्र बाइबिल अध्ययन' : 'Holy Bible Study'}
          </h1>
          <p className="text-sm text-[#5B6270] dark:text-slate-400 mt-1">
            {lang === 'hi'
              ? `संपूर्ण ${TOTAL_BIBLE_BOOKS} पुस्तकें एवं ${TOTAL_BIBLE_CHAPTERS} अध्याय — पढ़ें, सुनें, बुकमार्क करें व नोट्स सहेजें।`
              : `Complete ${TOTAL_BIBLE_BOOKS} Books & ${TOTAL_BIBLE_CHAPTERS} Chapters — Read, listen, bookmark, and save study notes.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isPastorOrAdmin && (
            <button
              type="button"
              onClick={() => publishFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="h-9 px-3 rounded-xl bg-[#C59D5F] text-[#181B20] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'दैनिक वचन प्रकाशित करें' : 'Publish Daily Verse'}
            </button>
          )}
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#191C20] max-w-full">
            {(['hi', 'en', 'both'] as const).map((m) => (
              <button
                key={m}
                onClick={() => setVersionMode(m)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap transition-colors ${
                  versionMode === m
                    ? 'bg-white dark:bg-[#1E3A5F] text-[#181B20] dark:text-white shadow-sm'
                    : 'text-[#5B6270] dark:text-slate-400'
                }`}
              >
                {m === 'both'
                  ? lang === 'hi'
                    ? 'दोनों'
                    : 'Both'
                  : m === 'hi'
                    ? lang === 'hi' ? 'हिंदी' : 'Hindi'
                    : lang === 'hi' ? 'अंग्रेजी' : 'English'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Daily Verse Banner (follows selected language or both when Both mode active) */}
      <div className="rounded-2xl bg-[#1E3A5F] text-white p-6">
        <div className="text-xs text-[#E5CFA3] font-medium">
          {lang === 'hi' ? 'आज का वचन' : 'Daily Verse'} ·{' '}
          {versionMode === 'both'
            ? `${latestVerse.referenceHi} / ${latestVerse.referenceEn}`
            : versionMode === 'hi'
              ? latestVerse.referenceHi
              : latestVerse.referenceEn}
        </div>
        {(versionMode === 'hi' || versionMode === 'both') && (
          <p className="mt-2 font-display text-2xl leading-snug">“{latestVerse.textHi}”</p>
        )}
        {(versionMode === 'en' || versionMode === 'both') && (
          <p className={versionMode === 'both' ? 'mt-2 text-sm text-slate-200 leading-relaxed' : 'mt-2 font-display text-2xl leading-snug'}>
            “{latestVerse.textEn}”
          </p>
        )}
        {(() => {
          const noteH = 'noteHi' in latestVerse ? latestVerse.noteHi : undefined;
          const noteE = 'noteEn' in latestVerse ? latestVerse.noteEn : undefined;
          if (!noteH && !noteE) return null;
          return (
            <div className="mt-3 pt-3 border-t border-white/15 space-y-1.5 text-xs sm:text-sm text-[#F3E9D7]/95 leading-relaxed">
              {(versionMode === 'hi' || versionMode === 'both') && noteH && (
                <p>
                  <span className="font-semibold text-[#E5CFA3]">
                    {versionMode === 'both' ? 'टिप्पणी:' : lang === 'hi' ? 'टिप्पणी:' : 'Reflection:'}
                  </span>{' '}
                  {noteH}
                </p>
              )}
              {(versionMode === 'en' || versionMode === 'both') && noteE && (
                <p className={versionMode === 'both' ? 'text-slate-200/90' : ''}>
                  <span className="font-semibold text-[#E5CFA3]">
                    {versionMode === 'both' ? 'Reflection:' : lang === 'hi' ? 'टिप्पणी:' : 'Reflection:'}
                  </span>{' '}
                  {noteE}
                </p>
              )}
            </div>
          );
        })()}
      </div>

      {/* Today's 3-Part Bible Reading Plan from Backend */}
      {readingPlan.length > 0 && (
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">
            <CalendarDays className="w-4 h-4 shrink-0" />
            <span>{lang === 'hi' ? 'आज का दैनिक पठन:' : "Today's Reading Plan:"}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {readingPlan.map((entry) => (
              <button
                key={`${entry.category}-${entry.bookId}-${entry.chapter}`}
                type="button"
                onClick={() => {
                  setBookId(entry.bookId);
                  setChapterNum(entry.chapter);
                }}
                className="px-3 py-1.5 rounded-xl bg-[#F4F6F9] dark:bg-[#121417] hover:bg-[#1E3A5F] hover:text-white dark:hover:bg-[#1E3A5F] text-xs font-medium text-[#181B20] dark:text-slate-200 border border-[#E7E1D7] dark:border-[#2E343C] transition-colors cursor-pointer"
              >
                {lang === 'hi' ? `${entry.nameHi} ${entry.chapter}` : `${entry.nameEn} ${entry.chapter}`}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Main Reader */}
        <div className="lg:col-span-8 space-y-4">
          {/* Testament Filter + Book + Chapter + Search Bar */}
          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { key: 'all', labelHi: 'सभी (66)', labelEn: 'All Books (66)' },
                    { key: 'OT', labelHi: 'पुराना नियम (39)', labelEn: 'Old Testament (39)' },
                    { key: 'NT', labelHi: 'नया नियम (27)', labelEn: 'New Testament (27)' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    onClick={() => {
                      setTestamentFilter(tab.key);
                      if (tab.key !== 'all' && selectedBook.testament !== tab.key) {
                        const firstInTestament = BIBLE_BOOKS.find((b) => b.testament === tab.key);
                        if (firstInTestament) {
                          setBookId(firstInTestament.id);
                          setChapterNum(1);
                        }
                      }
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors ${
                      testamentFilter === tab.key
                        ? 'bg-[#1E3A5F] text-white'
                        : 'bg-[#F4F6F9] dark:bg-[#121417] text-[#5B6270] dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#23272E]'
                    }`}
                  >
                    {lang === 'hi' ? tab.labelHi : tab.labelEn}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handlePrevChapter}
                  disabled={!canGoPrev}
                  className="h-8 px-2.5 rounded-lg bg-[#F4F6F9] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  title={lang === 'hi' ? 'पिछला अध्याय' : 'Previous Chapter'}
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{lang === 'hi' ? 'पिछला' : 'Prev'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleNextChapter}
                  disabled={!canGoNext}
                  className="h-8 px-2.5 rounded-lg bg-[#F4F6F9] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  title={lang === 'hi' ? 'अगला अध्याय' : 'Next Chapter'}
                >
                  <span className="hidden sm:inline">{lang === 'hi' ? 'अगला' : 'Next'}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row flex-wrap gap-3">
              <select
                value={bookId}
                onChange={(e) => {
                  const nextBook = BIBLE_BOOKS.find((b) => b.id === e.target.value) || BIBLE_BOOKS[0];
                  setBookId(nextBook.id);
                  setChapterNum(1);
                  setSelectedStartVerse(1);
                }}
                aria-label={lang === 'hi' ? 'पुस्तक चुनें' : 'Select Book'}
                className="h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm sm:min-w-[210px]"
              >
                {filteredBooks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.number}. {b.nameHi} · {b.nameEn} ({b.chapterCount})
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 sm:flex gap-2.5">
                <select
                  value={chapterNum}
                  onChange={(e) => {
                    setChapterNum(Number(e.target.value));
                    setSelectedStartVerse(1);
                  }}
                  aria-label={lang === 'hi' ? 'अध्याय चुनें' : 'Select Chapter'}
                  className="h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm sm:w-36"
                >
                  {Array.from({ length: selectedBook.chapterCount }, (_, i) => i + 1).map((num) => (
                    <option key={num} value={num}>
                      {lang === 'hi' ? `अध्याय ${num}` : `Chapter ${num}`}
                    </option>
                  ))}
                </select>

                <select
                  value={selectedStartVerse}
                  disabled={loadingBook || !selectedChapter}
                  onChange={(e) => {
                    const nextV = Number(e.target.value) || 1;
                    setSelectedStartVerse(nextV);
                    setTargetVerse(nextV);
                    pausedVerseRef.current = nextV;
                    if (speechStatus === 'playing') {
                      startPlayback(nextV);
                    }
                  }}
                  aria-label={lang === 'hi' ? 'वचन संख्या चुनें' : 'Select Verse Number'}
                  className="h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm sm:w-36 disabled:opacity-60"
                >
                  {(selectedChapter?.verses || [{ v: 1 }]).map((verseItem) => (
                    <option key={verseItem.v} value={verseItem.v}>
                      {lang === 'hi' ? `वचन सं. ${verseItem.v}` : `Verse ${verseItem.v}`}
                    </option>
                  ))}
                </select>
              </div>

              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={
                    lang === 'hi'
                      ? 'सभी 66 पुस्तकों में खोजें (जैसे प्रेम, love, John 3:16)...'
                      : 'Search all 66 books (e.g. shepherd, प्रेम, John 3:16)...'
                  }
                  className="w-full h-10 pl-9 pr-9 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-2.5 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {searchTerm.trim() ? (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">
                  {lang === 'hi' ? 'संपूर्ण बाइबिल खोज परिणाम' : 'Full Bible Search Results'} ({searchResults.length})
                </h2>
                {searching && <Loader2 className="w-4 h-4 animate-spin text-[#1E3A5F] dark:text-[#C59D5F]" />}
              </div>
              {!searching && searchResults.length === 0 ? (
                <p className="text-xs text-[#5B6270]">
                  {lang === 'hi' ? 'कोई वचन नहीं मिला। कोई अन्य शब्द या संदर्भ लिखें।' : 'No matching verses found.'}
                </p>
              ) : (
                <div className="divide-y divide-[#EFECE6] dark:divide-[#262B32]">
                  {searchResults.map((m, idx) => (
                    <button
                      key={`${m.bookId}-${m.chapter}-${m.verse}-${idx}`}
                      onClick={() => {
                        setBookId(m.bookId);
                        setChapterNum(m.chapter);
                        setTargetVerse(m.verse);
                        setSearchTerm('');
                      }}
                      className="w-full text-left py-3 px-2 rounded-xl hover:bg-[#F4F6F9] dark:hover:bg-[#121417] transition-colors cursor-pointer space-y-1"
                    >
                      <div className="text-xs font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">
                        {m.nameHi} · {m.nameEn} {m.chapter}:{m.verse}
                      </div>
                      {(versionMode === 'hi' || versionMode === 'both') && (
                        <p className="text-sm text-[#181B20] dark:text-slate-100">{m.hi}</p>
                      )}
                      {(versionMode === 'en' || versionMode === 'both') && (
                        <p className="text-xs text-[#5B6270] dark:text-slate-400">{m.en}</p>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-5">
              {/* Chapter Title + Voice Read-Aloud Toolbar */}
              <div className="space-y-4 border-b border-[#EFECE6] dark:border-[#262B32] pb-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-2xl font-bold text-[#181B20] dark:text-white">
                      {selectedBook.nameHi} · {selectedBook.nameEn} {chapterNum}
                    </h2>
                    <div className="text-xs text-[#5B6270] dark:text-slate-400 mt-0.5">
                      {selectedBook.testament === 'OT'
                        ? lang === 'hi'
                          ? 'पुराना नियम'
                          : 'Old Testament'
                        : lang === 'hi'
                          ? 'नया नियम'
                          : 'New Testament'}{' '}
                      · {lang === 'hi' ? `पुस्तक ${selectedBook.number}/66` : `Book ${selectedBook.number} of 66`} ·{' '}
                      {selectedChapter
                        ? lang === 'hi'
                          ? `${selectedChapter.verses.length} पद`
                          : `${selectedChapter.verses.length} verses`
                        : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {speechStatus === 'idle' ? (
                      <button
                        type="button"
                        disabled={loadingBook || !selectedChapter}
                        onClick={() => startPlayback(selectedStartVerse > 1 ? selectedStartVerse : undefined)}
                        className="h-10 px-4 rounded-xl bg-[#1E3A5F] hover:bg-[#162D4B] text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2 cursor-pointer shadow-sm disabled:opacity-50"
                      >
                        <Volume2 className="w-4 h-4 text-[#E5CFA3]" />
                        <span>
                          {selectedStartVerse > 1
                            ? lang === 'hi'
                              ? `वचन ${selectedStartVerse} से सुनें`
                              : `Listen from v.${selectedStartVerse}`
                            : lang === 'hi'
                              ? 'अध्याय सुनें'
                              : 'Read Aloud'}
                        </span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        {speechStatus === 'playing' ? (
                          <button
                            type="button"
                            onClick={handlePauseSpeech}
                            className="h-10 px-3.5 rounded-xl bg-[#C59D5F] text-[#181B20] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {speechLoading ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Pause className="w-4 h-4" />
                            )}
                            <span>
                              {speechLoading
                                ? lang === 'hi'
                                  ? 'आवाज़ लोड...'
                                  : 'Loading...'
                                : lang === 'hi'
                                  ? 'रोकें'
                                  : 'Pause'}
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={handleResumeSpeech}
                            className="h-10 px-3.5 rounded-xl bg-[#1E3A5F] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Play className="w-4 h-4" />
                            <span>{lang === 'hi' ? 'जारी रखें' : 'Resume'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            pendingAutoPlayRef.current = null;
                            stopSpeech();
                          }}
                          className="h-10 px-3 rounded-xl bg-red-600/10 text-red-700 dark:text-red-400 hover:bg-red-600/20 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Square className="w-3.5 h-3.5 fill-current" />
                          <span>{lang === 'hi' ? 'बंद करें' : 'Stop'}</span>
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setAutoNextChapter((v) => !v)}
                      title={
                        lang === 'hi'
                          ? 'एक अध्याय पूरा होने पर अगला अध्याय अपने आप शुरू करें'
                          : 'Automatically read next chapter when finished'
                      }
                      className={`h-10 px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                        autoNextChapter
                          ? 'bg-[#1E3A5F]/10 border-[#1E3A5F]/40 text-[#1E3A5F] dark:bg-[#C59D5F]/15 dark:border-[#C59D5F]/50 dark:text-[#E5CFA3]'
                          : 'border-[#E7E1D7] dark:border-[#2E343C] text-[#5B6270] dark:text-slate-400'
                      }`}
                    >
                      {lang === 'hi'
                        ? autoNextChapter
                          ? 'अगला अध्याय: ऑटो चालू'
                          : 'अगला अध्याय: बंद'
                        : autoNextChapter
                          ? 'Auto-Next: ON'
                          : 'Auto-Next: OFF'}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleBookmark(selectedStartVerse || selectedChapter?.verses[0]?.v || 1, true)}
                      className="h-10 px-3 rounded-xl border border-[#E7E1D7] dark:border-[#2E343C] text-xs font-medium text-[#1E3A5F] dark:text-[#C59D5F] hover:bg-[#F4F6F9] dark:hover:bg-[#121417] cursor-pointer"
                    >
                      {lang === 'hi' ? 'पठन सहेजें' : 'Save spot'}
                    </button>
                  </div>
                </div>

                {/* Persistent HTML5 audio player for cached female voice playback */}
                <audio ref={audioRef} preload="auto" className="hidden" />

                {/* Mobile Autoplay Guard Banner (shown only if browser blocked background play prior to touch) */}
                {tapToListenPending && (
                  <button
                    type="button"
                    onClick={() => {
                      const pending = tapToListenPending;
                      setTapToListenPending(null);
                      startPlayback(pending.verse, pending.audioLang);
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#1E3A5F] hover:bg-[#162D4B] text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 shadow-md cursor-pointer animate-pulse"
                  >
                    <Headphones className="w-4 h-4 text-[#E5CFA3]" />
                    <span>
                      {lang === 'hi'
                        ? `▶ ${selectedBook.nameHi} ${chapterNum} सुनने के लिए यहाँ एक बार टैप करें`
                        : `▶ Tap here once to listen to ${selectedBook.nameEn} ${chapterNum}`}
                    </span>
                  </button>
                )}

                {/* Voice Language, Natural Female Voice & Speed Strip */}
                <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-between gap-2.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#EFECE6] dark:border-[#262B32] p-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {/* Voice Badge */}
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-300 font-semibold text-[11px]">
                      <Headphones className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>{lang === 'hi' ? 'मधुर महिला वाचक' : 'Natural Female Voice'}</span>
                    </span>

                    {/* Test Voice Button */}
                    <button
                      type="button"
                      onClick={() => void handleTestVoice()}
                      className={`px-3 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer shadow-sm transition-all ${
                        testingVoice
                          ? 'bg-rose-600 text-white animate-pulse'
                          : testingLoading
                            ? 'bg-[#1E3A5F]/80 text-[#E5CFA3]'
                            : 'bg-[#1E3A5F] hover:bg-[#162D4B] text-[#E5CFA3]'
                      }`}
                      title={
                        lang === 'hi'
                          ? 'बाइबिल वाचक आवाज़ का नमूना सुनें'
                          : 'Listen to female Bible narrator voice preview'
                      }
                    >
                      {testingLoading ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>{lang === 'hi' ? 'लोड हो रहा...' : 'Loading...'}</span>
                        </>
                      ) : testingVoice ? (
                        <>
                          <Square className="w-3 h-3 fill-current" />
                          <span>{lang === 'hi' ? '⏹ आवाज़ रोकें' : '⏹ Stop Test'}</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="w-3.5 h-3.5" />
                          <span>{lang === 'hi' ? '▶ टेस्ट आवाज़' : '▶ Test Voice'}</span>
                        </>
                      )}
                    </button>

                    {/* Language Toggles */}
                    <div className="flex items-center gap-1 bg-white dark:bg-[#191C20] p-0.5 rounded-lg border border-[#E7E1D7] dark:border-[#2A2E35]">
                      {(
                        [
                          { id: 'hi', label: lang === 'hi' ? 'हिंदी' : 'Hindi' },
                          { id: 'en', label: lang === 'hi' ? 'English' : 'English' },
                          { id: 'both', label: lang === 'hi' ? 'दोनों' : 'Both' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setVoiceLang(opt.id);
                            if (speechStatus === 'playing') {
                              startPlayback(speakingVerse || undefined, opt.id, voiceRate);
                            }
                          }}
                          className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                            voiceLang === opt.id
                              ? 'bg-[#1E3A5F] text-white shadow-xs'
                              : 'text-[#5B6270] dark:text-slate-300 hover:text-black dark:hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">

                    {/* Speed Selector */}
                    <div className="flex items-center gap-1">
                      <span className="text-[#5B6270] dark:text-slate-400 text-[11px]">
                        {lang === 'hi' ? 'गति:' : 'Speed:'}
                      </span>
                      {[0.85, 1, 1.15, 1.3].map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => {
                            setVoiceRate(rate);
                            voiceRateRef.current = rate;
                            if (audioRef.current) {
                              audioRef.current.playbackRate = rate;
                            }
                          }}
                          className={`px-2 py-0.5 rounded-lg text-[11px] font-mono cursor-pointer ${
                            voiceRate === rate
                              ? 'bg-[#C59D5F] text-[#181B20] font-semibold'
                              : 'bg-white dark:bg-[#191C20] text-[#5B6270] dark:text-slate-300 border border-[#E7E1D7] dark:border-[#2A2E35]'
                          }`}
                        >
                          {rate}x
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {speechError && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800 dark:text-rose-200">
                    <span>{speechError}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSpeechError(null);
                          if (speechStatus === 'paused') {
                            handleResumeSpeech();
                          } else {
                            startPlayback(pausedVerseRef.current || undefined);
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer inline-flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>{lang === 'hi' ? 'पुनः प्रयास' : 'Retry'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSpeechError(null)}
                        aria-label="Dismiss error"
                        className="p-1 rounded hover:bg-rose-200/50 dark:hover:bg-rose-900/40 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Verses Content */}
              {loadingBook ? (
                <div className="py-12 flex flex-col items-center justify-center gap-3 text-sm text-[#5B6270] dark:text-slate-400">
                  <Loader2 className="w-6 h-6 animate-spin text-[#1E3A5F] dark:text-[#C59D5F]" />
                  <span>
                    {lang === 'hi'
                      ? `${selectedBook.nameHi} लोड हो रही है...`
                      : `Loading ${selectedBook.nameEn}...`}
                  </span>
                </div>
              ) : bookLoadError || !selectedChapter ? (
                <div className="py-10 text-center space-y-3">
                  <BookOpen className="w-8 h-8 mx-auto text-slate-400" />
                  <p className="text-sm text-[#5B6270]">
                    {lang === 'hi' ? 'पुस्तक लोड नहीं हो सकी। कृपया पुनः प्रयास करें।' : 'Could not load chapter text.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => fetchSelectedBook(bookId)}
                    className="px-4 py-2 rounded-xl bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer"
                  >
                    {lang === 'hi' ? 'पुनः लोड करें' : 'Retry'}
                  </button>
                </div>
              ) : (
                <div className={`space-y-2 ${speechStatus !== 'idle' ? 'py-[28vh]' : ''}`}>
                  {selectedChapter.verses.map((v) => {
                    const isSpoken = speakingVerse === v.v;
                    const isJumped = targetVerse === v.v;
                    const savedNote = chapterNotesByVerse.get(v.v);
                    const isEditingThis = editingNoteVerse === v.v;
                    const rowBg = isSpoken
                      ? 'bg-[#1E3A5F]/10 dark:bg-[#C59D5F]/15'
                      : isJumped
                        ? 'bg-[#C59D5F]/15'
                        : savedNote && savedNote.highlightColor !== 'none'
                          ? HIGHLIGHT_CLASSES[savedNote.highlightColor]
                          : '';

                    return (
                      <div
                        key={v.v}
                        ref={(el) => {
                          if (el) verseRefs.current.set(v.v, el);
                          else verseRefs.current.delete(v.v);
                        }}
                        className={`py-3 px-3 rounded-xl transition-colors border-b border-[#F2EFEA] dark:border-[#23272E] last:border-0 ${rowBg}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1.5 flex-1">
                            {(versionMode === 'hi' || versionMode === 'both') && (
                              <p className="text-[15.5px] leading-relaxed text-[#181B20] dark:text-slate-100">
                                <span className="font-mono text-xs font-semibold text-[#9A6B2F] dark:text-[#C59D5F] mr-2">
                                  {v.v}
                                </span>
                                {v.hi}
                              </p>
                            )}
                            {(versionMode === 'en' || versionMode === 'both') && (
                              <p
                                className={`text-sm leading-relaxed ${
                                  versionMode === 'both'
                                    ? 'text-[#5B6270] dark:text-slate-400'
                                    : 'text-[15px] text-[#181B20] dark:text-slate-100'
                                }`}
                              >
                                {versionMode === 'en' && (
                                  <span className="font-mono text-xs font-semibold text-[#9A6B2F] dark:text-[#C59D5F] mr-2">
                                    {v.v}
                                  </span>
                                )}
                                {v.en}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => startPlayback(v.v)}
                              className={`p-2 rounded-lg cursor-pointer transition-colors ${
                                isSpoken
                                  ? 'text-[#1E3A5F] dark:text-[#C59D5F] bg-[#1E3A5F]/10 dark:bg-[#C59D5F]/20'
                                  : 'text-slate-400 hover:text-[#1E3A5F] dark:hover:text-[#C59D5F] hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                              title={lang === 'hi' ? 'इस पद से सुनें' : 'Play from this verse'}
                            >
                              <Play className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openNoteEditor(v.v)}
                              className={`p-2 rounded-lg cursor-pointer transition-colors ${
                                savedNote || isEditingThis
                                  ? 'text-[#9A6B2F] dark:text-[#C59D5F] bg-[#C59D5F]/15'
                                  : 'text-slate-400 hover:text-[#1E3A5F] dark:hover:text-[#C59D5F] hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                              title={lang === 'hi' ? 'अध्ययन नोट लिखें' : 'Add study note'}
                            >
                              <StickyNote className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleBookmark(v.v)}
                              className="p-2 rounded-lg text-slate-400 hover:text-[#1E3A5F] dark:hover:text-[#C59D5F] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              title={lang === 'hi' ? 'बुकमार्क करें' : 'Bookmark verse'}
                            >
                              <Bookmark className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {/* Saved Note Preview */}
                        {savedNote && !isEditingThis && (
                          <div className="mt-2 ml-4 p-2.5 rounded-lg bg-white/80 dark:bg-[#121417]/80 border border-[#E7E1D7] dark:border-[#2A2E35] text-xs flex items-start justify-between gap-2">
                            <p className="text-[#181B20] dark:text-slate-200 whitespace-pre-wrap">{savedNote.note}</p>
                            <button
                              type="button"
                              onClick={() => openNoteEditor(v.v)}
                              className="text-[11px] font-medium text-[#1E3A5F] dark:text-[#C59D5F] hover:underline shrink-0 cursor-pointer"
                            >
                              {lang === 'hi' ? 'संपादित करें' : 'Edit'}
                            </button>
                          </div>
                        )}

                        {/* Inline Study Note Editor */}
                        {isEditingThis && (
                          <div className="mt-3 p-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">
                                {lang === 'hi'
                                  ? `पद ${v.v} — व्यक्तिगत अध्ययन नोट`
                                  : `Verse ${v.v} — Personal Study Note`}
                              </span>
                              <div className="flex items-center gap-1.5 text-[11px]">
                                <span className="text-[#5B6270]">{lang === 'hi' ? 'रंग:' : 'Highlight:'}</span>
                                {(
                                  [
                                    { id: 'none', label: lang === 'hi' ? 'कोई नहीं' : 'None' },
                                    { id: 'gold', label: lang === 'hi' ? 'सुनहरा' : 'Gold' },
                                    { id: 'blue', label: lang === 'hi' ? 'नीला' : 'Blue' },
                                    { id: 'green', label: lang === 'hi' ? 'हरा' : 'Green' },
                                  ] as const
                                ).map((c) => (
                                  <button
                                    key={c.id}
                                    type="button"
                                    onClick={() => setColorDraft(c.id)}
                                    className={`px-2 py-0.5 rounded-md cursor-pointer border text-[11px] ${
                                      colorDraft === c.id
                                        ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
                                        : 'bg-white dark:bg-[#191C20] border-[#D9D3C7] dark:border-[#2E343C]'
                                    }`}
                                  >
                                    {c.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <textarea
                              rows={2}
                              maxLength={2000}
                              value={noteDraft}
                              onChange={(e) => setNoteDraft(e.target.value)}
                              placeholder={
                                lang === 'hi'
                                  ? 'इस वचन पर अपने विचार या प्रार्थना बिंदु लिखें...'
                                  : 'Write your study thoughts or prayer reflection...'
                              }
                              className="w-full p-2.5 rounded-lg bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                            />
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                {savedNote && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteStudyNote(savedNote.id)}
                                    className="text-xs text-red-600 hover:underline cursor-pointer"
                                  >
                                    {lang === 'hi' ? 'नोट हटाएं' : 'Delete Note'}
                                  </button>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingNoteVerse(null)}
                                  className="px-3 py-1.5 rounded-lg text-xs text-[#5B6270] hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                                </button>
                                <button
                                  type="button"
                                  disabled={savingNote}
                                  onClick={() => handleSaveStudyNote(v.v, v.hi, v.en)}
                                  className="px-3.5 py-1.5 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                                >
                                  {savingNote
                                    ? lang === 'hi'
                                      ? 'सहेजा जा रहा...'
                                      : 'Saving...'
                                    : lang === 'hi'
                                      ? 'सहेजें'
                                      : 'Save Note'}
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Bottom Chapter Navigation */}
              {!loadingBook && selectedChapter && (
                <div className="flex items-center justify-between pt-3 border-t border-[#EFECE6] dark:border-[#262B32]">
                  <button
                    type="button"
                    onClick={handlePrevChapter}
                    disabled={!canGoPrev}
                    className="h-9 px-3.5 rounded-xl bg-[#F4F6F9] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>{lang === 'hi' ? 'पिछला अध्याय' : 'Previous Chapter'}</span>
                  </button>
                  <span className="text-xs text-[#5B6270] dark:text-slate-400 font-medium">
                    {selectedBook.nameHi} {chapterNum} / {selectedBook.chapterCount}
                  </span>
                  <button
                    type="button"
                    onClick={handleNextChapter}
                    disabled={!canGoNext}
                    className="h-9 px-3.5 rounded-xl bg-[#1E3A5F] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <span>{lang === 'hi' ? 'अगला अध्याय' : 'Next Chapter'}</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sidebar: Admin Daily Verse Publisher, Continue Reading, Voice Info, Study Notes, Bookmarks */}
        <div className="lg:col-span-4 space-y-4">
          {isPastorOrAdmin && (
            <form
              ref={publishFormRef}
              onSubmit={handlePublishDailyVerse}
              className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-semibold flex items-center gap-1.5">
                  <Plus className="w-4 h-4" />
                  {lang === 'hi' ? 'दैनिक वचन प्रकाशित करें' : 'Publish Daily Verse'}
                </div>
                <button
                  type="button"
                  onClick={() => void populateDailyVerseFromBible(selectedBook.id, chapterNum, 1)}
                  className="text-[11px] font-medium text-[#1E3A5F] dark:text-[#C59D5F] hover:underline cursor-pointer whitespace-nowrap"
                >
                  {lang === 'hi' ? 'खुले अध्याय से भरें' : 'Use open chapter'}
                </button>
              </div>

              {/* Complete 66-Book Bible Selector (Old & New Testament) */}
              <div className="rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2E343C] p-3 space-y-2.5">
                <div className="text-[11px] font-medium text-[#5B6270] dark:text-slate-400">
                  {lang === 'hi'
                    ? 'बाइबिल की सभी 66 पुस्तकों व अध्यायों में से चुनें — हिंदी व अंग्रेजी वचन और टिप्पणी स्वतः भर जाएगी।'
                    : 'Choose from all 66 Bible books & chapters — Hindi/English verses and commentary auto-fill.'}
                </div>
                <select
                  aria-label={lang === 'hi' ? '66 पुस्तकों में से चुनें' : 'Select from 66 Books'}
                  value={dvBookId}
                  onChange={(e) => void populateDailyVerseFromBible(e.target.value, 1, 1)}
                  className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                >
                  <option value="">
                    {lang === 'hi'
                      ? '— बाइबिल पुस्तक चुनें (66 पुस्तकें) —'
                      : '— Select Bible Book (66 Books) —'}
                  </option>
                  <optgroup label={lang === 'hi' ? 'पुराना नियम (39 पुस्तकें)' : 'Old Testament (39 Books)'}>
                    {BIBLE_BOOKS.filter((b) => b.testament === 'OT').map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.number}. {lang === 'hi' ? b.nameHi : b.nameEn}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label={lang === 'hi' ? 'नया नियम (27 पुस्तकें)' : 'New Testament (27 Books)'}>
                    {BIBLE_BOOKS.filter((b) => b.testament === 'NT').map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.number}. {lang === 'hi' ? b.nameHi : b.nameEn}
                      </option>
                    ))}
                  </optgroup>
                </select>

                <div className="grid grid-cols-2 gap-2">
                  <select
                    aria-label={lang === 'hi' ? 'अध्याय चुनें' : 'Select Chapter'}
                    disabled={!dvSelectedBook}
                    value={dvChapter}
                    onChange={(e) =>
                      void populateDailyVerseFromBible(dvBookId, Number(e.target.value), 1)
                    }
                    className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-xs disabled:opacity-50"
                  >
                    {Array.from({ length: dvSelectedBook?.chapterCount || 1 }, (_, i) => i + 1).map(
                      (ch) => (
                        <option key={ch} value={ch}>
                          {lang === 'hi' ? `अध्याय ${ch}` : `Chapter ${ch}`}
                        </option>
                      ),
                    )}
                  </select>

                  <select
                    aria-label={lang === 'hi' ? 'वचन चुनें' : 'Select Verse'}
                    disabled={!dvSelectedBook || dvChapterVerses.length === 0}
                    value={dvVerse}
                    onChange={(e) =>
                      void populateDailyVerseFromBible(dvBookId, dvChapter, Number(e.target.value))
                    }
                    className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-xs disabled:opacity-50"
                  >
                    {dvChapterVerses.length === 0 ? (
                      <option value={1}>{lang === 'hi' ? 'वचन 1' : 'Verse 1'}</option>
                    ) : (
                      dvChapterVerses.map((vItem) => (
                        <option key={vItem.v} value={vItem.v}>
                          {lang === 'hi' ? `वचन ${vItem.v}` : `Verse ${vItem.v}`}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                {(dvLoadingVerse || dvGeneratingNote) && (
                  <div className="flex items-center gap-1.5 text-[11px] text-[#1E3A5F] dark:text-[#C59D5F]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>
                      {dvLoadingVerse
                        ? lang === 'hi'
                          ? 'वचन लोड हो रहा है...'
                          : 'Loading verse...'
                        : lang === 'hi'
                          ? 'हिंदी व अंग्रेजी टिप्पणी लिखी जा रही है...'
                          : 'Writing Hindi & English commentary...'}
                    </span>
                  </div>
                )}

                {dvNoteError && (
                  <div className="text-[11px] text-amber-700 dark:text-amber-400">
                    {dvNoteError}
                  </div>
                )}
              </div>

              {/* Hindi Reference & Verse */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-[#5B6270] dark:text-slate-400">
                  {lang === 'hi' ? 'हिंदी वचन' : 'Hindi Verse'}
                </label>
                <input
                  required
                  maxLength={120}
                  value={refHi}
                  onChange={(e) => setRefHi(e.target.value)}
                  placeholder={lang === 'hi' ? 'हिंदी संदर्भ (जैसे भजन संहिता 23:1)' : 'Hindi reference (e.g. भजन संहिता 23:1)'}
                  className="w-full h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                />
                <textarea
                  required
                  rows={2}
                  maxLength={1500}
                  value={textHi}
                  onChange={(e) => setTextHi(e.target.value)}
                  placeholder={lang === 'hi' ? 'हिंदी वचन पाठ स्वतः भर जाएगा...' : 'Hindi verse text fills automatically...'}
                  className="w-full p-2.5 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                />
              </div>

              {/* English Reference & Verse */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-[#5B6270] dark:text-slate-400">
                  {lang === 'hi' ? 'अंग्रेजी वचन' : 'English Verse'}
                </label>
                <input
                  required
                  maxLength={120}
                  value={refEn}
                  onChange={(e) => setRefEn(e.target.value)}
                  placeholder={lang === 'hi' ? 'अंग्रेजी संदर्भ (जैसे Psalm 23:1)' : 'English reference (e.g. Psalm 23:1)'}
                  className="w-full h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                />
                <textarea
                  required
                  rows={2}
                  maxLength={1500}
                  value={textEn}
                  onChange={(e) => setTextEn(e.target.value)}
                  placeholder={lang === 'hi' ? 'अंग्रेजी वचन पाठ स्वतः भर जाएगा...' : 'English verse text fills automatically...'}
                  className="w-full p-2.5 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                />
              </div>

              {/* Auto-generated Bilingual Commentary */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-[#5B6270] dark:text-slate-400 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-[#C59D5F]" />
                    {lang === 'hi' ? 'टिप्पणी (हिंदी व अंग्रेजी)' : 'Commentary (Hindi & English)'}
                  </label>
                  {dvSelectedBook && (
                    <button
                      type="button"
                      disabled={dvGeneratingNote}
                      onClick={() => void fetchDailyVerseCommentary(dvBookId, dvChapter, dvVerse)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E3A5F] dark:text-[#C59D5F] hover:underline cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${dvGeneratingNote ? 'animate-spin' : ''}`} />
                      {lang === 'hi' ? 'पुनः लिखें' : 'Rewrite'}
                    </button>
                  )}
                </div>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={noteHi}
                  onChange={(e) => setNoteHi(e.target.value)}
                  placeholder={lang === 'hi' ? 'हिंदी टिप्पणी स्वतः लिखी जाएगी...' : 'Hindi commentary auto-fills here...'}
                  className="w-full p-2.5 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                />
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={noteEn}
                  onChange={(e) => setNoteEn(e.target.value)}
                  placeholder={lang === 'hi' ? 'अंग्रेजी टिप्पणी स्वतः लिखी जाएगी...' : 'English commentary auto-fills here...'}
                  className="w-full p-2.5 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={publishingVerse || dvLoadingVerse || dvGeneratingNote}
                className="w-full h-9 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                {publishingVerse
                  ? lang === 'hi'
                    ? 'प्रकाशित हो रहा...'
                    : 'Publishing...'
                  : lang === 'hi'
                    ? 'प्रकाशित करें'
                    : 'Publish'}
              </button>

              {dailyVerses.length > 0 && (
                <div className="pt-2 border-t border-[#EFECE6] dark:border-[#262B32] space-y-1.5">
                  {dailyVerses.slice(0, 3).map((dv) => (
                    <div key={dv.id} className="flex items-center justify-between text-[11px] gap-2">
                      <span className="truncate">
                        {lang === 'hi' ? dv.referenceHi : dv.referenceEn}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteDailyVerse(dv)}
                        className="text-red-500 hover:underline cursor-pointer shrink-0"
                      >
                        {lang === 'hi' ? 'हटाएं' : 'Remove'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </form>
          )}

          {continueItem && (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5">
              <div className="text-xs font-semibold text-[#9A6B2F] dark:text-[#C59D5F]">
                {lang === 'hi' ? 'पढ़ना जारी रखें' : 'Continue Reading'}
              </div>
              <button
                onClick={() => {
                  setBookId(continueItem.bookId);
                  setChapterNum(continueItem.chapter);
                  setTargetVerse(continueItem.verse);
                }}
                className="mt-2 text-sm font-semibold text-[#1E3A5F] dark:text-white hover:underline cursor-pointer"
              >
                {continueItem.note}
              </button>
            </div>
          )}

          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Headphones className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
              {lang === 'hi' ? 'महिला आवाज़ ऑडियो बाइबिल' : 'Female Voice Audio Bible'}
            </div>
            <p className="text-xs text-[#5B6270] dark:text-slate-400 leading-relaxed">
              {lang === 'hi'
                ? 'इस ऐप में हिंदी व अंग्रेजी के लिए प्राकृतिक महिला आवाज़ इनबिल्ट है। "अध्याय सुनें" दबाते ही अध्याय के सभी वचन एक-एक करके स्पष्ट आवाज़ में पढ़े जाएंगे — फ़ोन में अलग से ऑडियो इंस्टॉल करने की ज़रूरत नहीं।'
                : audioConfig?.providerNote ||
                  'Built-in natural female voice audio reads every verse of the chapter aloud in Hindi, English, or both without needing any device voice pack.'}
            </p>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <StickyNote className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
              {lang === 'hi' ? 'मेरे अध्ययन नोट्स' : 'My Study Notes'} ({studyNotes.length})
            </div>
            {studyNotes.length === 0 ? (
              <p className="text-xs text-[#5B6270]">
                {lang === 'hi'
                  ? 'किसी भी पद के पास नोट आइकन दबाकर अपने विचार सहेजें।'
                  : 'Tap the note icon on any verse to save study notes.'}
              </p>
            ) : (
              <div className="space-y-2.5 max-h-64 overflow-y-auto">
                {studyNotes.map((sn) => (
                  <div
                    key={sn.id}
                    className="p-2.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#EFECE6] dark:border-[#262B32] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <button
                        onClick={() => {
                          setBookId(sn.bookId);
                          setChapterNum(sn.chapter);
                          setTargetVerse(sn.verse);
                        }}
                        className="font-semibold text-[#1E3A5F] dark:text-[#C59D5F] hover:underline truncate cursor-pointer text-left"
                      >
                        {sn.bookNameHi} · {sn.bookNameEn} {sn.chapter}:{sn.verse}
                      </button>
                      <button
                        onClick={() => handleDeleteStudyNote(sn.id)}
                        className="text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                        title={lang === 'hi' ? 'नोट हटाएं' : 'Delete note'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-xs text-[#5B6270] dark:text-slate-300 line-clamp-2">{sn.note}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <BookmarkCheck className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
              {lang === 'hi' ? 'मेरे बुकमार्क' : 'My Bookmarks'} ({savedVerseBookmarks.length})
            </div>
            {savedVerseBookmarks.length === 0 ? (
              <p className="text-xs text-[#5B6270]">{lang === 'hi' ? 'कोई बुकमार्क नहीं।' : 'No bookmarks yet.'}</p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {savedVerseBookmarks.map((bm) => (
                  <div key={bm.id} className="flex items-center justify-between text-xs gap-2">
                    <button
                      onClick={() => {
                        setBookId(bm.bookId);
                        setChapterNum(bm.chapter);
                        setTargetVerse(bm.verse);
                      }}
                      className="text-left text-[#1E3A5F] dark:text-slate-200 hover:underline truncate cursor-pointer"
                    >
                      {bm.note || `${bm.bookId} ${bm.chapter}:${bm.verse}`}
                    </button>
                    <button
                      onClick={() => handleDeleteBookmark(bm.id)}
                      className="text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
