import type { GeetBookId, MasihiGeetCategory, MasihiGeetRecord } from '../types/models';

export interface WorshipAppShortcut {
  id: string;
  name: string;
  url: string;
  note?: string;
  scope: 'church' | 'personal';
  createdAt: string;
  addedBy?: string;
}

export interface ParsedBulkSong {
  bookId: GeetBookId;
  number: number;
  category: MasihiGeetCategory;
  titleHi: string;
  titleEn: string;
  credit: string;
  scriptureRef: string;
  lyricsHi: string;
  lyricsEn: string;
}

export const WORSHIP_APPS_LOCAL_KEY = 'semariya_personal_worship_apps_v1';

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
const VALID_CATEGORIES: MasihiGeetCategory[] = [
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

const DEVANAGARI_RE = /[\u0900-\u097F]/;

/**
 * Strictly normalizes and validates an external HTTP(S) app/website link.
 * Blocks javascript:, data:, vbscript:, blob:, and malformed URLs.
 */
export function normalizeExternalAppUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;
  if (/^(javascript|data|vbscript|file|blob):/i.test(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

const DEVA_CONSONANTS: Record<string, string> = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n',
  च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm',
  य: 'y', र: 'r', ल: 'l', व: 'v', श: 'sh',
  ष: 'sh', स: 's', ह: 'h',
  क़: 'q', ख़: 'kh', ग़: 'g', ज़: 'z', ड़: 'r', ढ़: 'rh', फ़: 'f',
};

const DEVA_VOWELS: Record<string, string> = {
  अ: 'a', आ: 'a', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u',
  ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o',
};

const DEVA_MATRAS: Record<string, string> = {
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u',
  'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o',
};

function normalizeLatinFuzzy(text: string): string {
  return text
    .toLowerCase()
    .replace(/aa/g, 'a')
    .replace(/ee|ea/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/ph/g, 'f')
    .replace(/w/g, 'v')
    .replace(/dh|th|bh|gh|kh|jh/g, (m) => m)
    .replace(/sh/g, 's')
    .replace(/c(?=[ei])/g, 's')
    .replace(/y(?=\s|$)/g, 'i')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Converts Hindi Devanagari text into a searchable Roman/Hinglish form
 * so queries like "stuti", "prabhu", "yeshu", "dhanyavad" find Hindi songs.
 */
export function devanagariToRoman(input: string): string {
  if (!input) return '';
  let out = '';
  const chars = Array.from(input);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1];
    if (ch in DEVA_VOWELS) {
      out += DEVA_VOWELS[ch];
    } else if (ch in DEVA_CONSONANTS) {
      out += DEVA_CONSONANTS[ch];
      if (next === '्') {
        i += 1;
      } else if (next && next in DEVA_MATRAS) {
        out += DEVA_MATRAS[next];
        i += 1;
      } else if (next === 'ं' || next === 'ँ') {
        out += 'n';
        i += 1;
      } else if (next && next !== ' ' && next !== '\n') {
        out += 'a';
      }
    } else if (ch in DEVA_MATRAS) {
      out += DEVA_MATRAS[ch];
    } else if (ch === 'ं' || ch === 'ँ') {
      out += 'n';
    } else if (ch === 'ः') {
      out += 'h';
    } else if (ch === '्') {
      continue;
    } else if (ch >= '०' && ch <= '९') {
      out += String(ch.charCodeAt(0) - '०'.charCodeAt(0));
    } else {
      out += ch;
    }
  }
  return normalizeLatinFuzzy(out);
}

export function matchesSongQuery(
  song: MasihiGeetRecord,
  rawQuery: string,
  bookTitleHi: string,
  bookTitleEn: string,
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  if (
    String(song.number).includes(q) ||
    song.titleHi.toLowerCase().includes(q) ||
    song.titleEn.toLowerCase().includes(q) ||
    song.lyricsHi.toLowerCase().includes(q) ||
    song.lyricsEn.toLowerCase().includes(q) ||
    (song.scriptureRef || '').toLowerCase().includes(q) ||
    (song.credit || '').toLowerCase().includes(q) ||
    bookTitleHi.toLowerCase().includes(q) ||
    bookTitleEn.toLowerCase().includes(q)
  ) {
    return true;
  }

  // Hinglish / Roman fallback matching against Hindi titles, lyrics & book name
  if (!DEVANAGARI_RE.test(q)) {
    const qRoman = normalizeLatinFuzzy(q);
    if (!qRoman) return false;
    const haystack = [
      devanagariToRoman(song.titleHi),
      normalizeLatinFuzzy(song.titleEn),
      devanagariToRoman(song.lyricsHi),
      devanagariToRoman(song.scriptureRef || ''),
      devanagariToRoman(song.credit || ''),
      devanagariToRoman(bookTitleHi),
      normalizeLatinFuzzy(bookTitleEn),
    ].join(' ');
    if (haystack.includes(qRoman)) return true;

    // Multi-word AND match (e.g., "yeshu raja")
    const tokens = qRoman.split(' ').filter(Boolean);
    if (tokens.length > 1 && tokens.every((tok) => haystack.includes(tok))) {
      return true;
    }
  }

  return false;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function coerceBookId(val: unknown, fallback: GeetBookId): GeetBookId {
  const s = String(val || '').trim().toLowerCase();
  return VALID_BOOK_IDS.includes(s as GeetBookId) ? (s as GeetBookId) : fallback;
}

function coerceCategory(val: unknown, fallback: MasihiGeetCategory): MasihiGeetCategory {
  const s = String(val || '').trim().toLowerCase();
  return VALID_CATEGORIES.includes(s as MasihiGeetCategory) ? (s as MasihiGeetCategory) : fallback;
}

function normalizeSongObject(
  obj: Record<string, unknown>,
  nextNumber: number,
  defaultBookId: GeetBookId,
  defaultCategory: MasihiGeetCategory,
): ParsedBulkSong | null {
  const rawTitleHi = String(obj.titleHi ?? obj.title_hi ?? obj.hindiTitle ?? '').trim().slice(0, 160);
  const rawTitleEn = String(obj.titleEn ?? obj.title_en ?? obj.englishTitle ?? '').trim().slice(0, 160);
  const genericTitle = String(obj.title ?? obj.name ?? '').trim().slice(0, 160);

  let titleHi = rawTitleHi;
  let titleEn = rawTitleEn;
  if (!titleHi && !titleEn && genericTitle) {
    if (DEVANAGARI_RE.test(genericTitle)) titleHi = genericTitle;
    else titleEn = genericTitle;
  }

  const rawLyricsHi = String(obj.lyricsHi ?? obj.lyrics_hi ?? obj.hindiLyrics ?? '').trim().slice(0, 10000);
  const rawLyricsEn = String(obj.lyricsEn ?? obj.lyrics_en ?? obj.englishLyrics ?? '').trim().slice(0, 10000);
  const genericLyrics = String(obj.lyrics ?? obj.body ?? obj.text ?? '').trim().slice(0, 10000);

  let lyricsHi = rawLyricsHi;
  let lyricsEn = rawLyricsEn;
  if (!lyricsHi && !lyricsEn && genericLyrics) {
    if (DEVANAGARI_RE.test(genericLyrics)) lyricsHi = genericLyrics;
    else lyricsEn = genericLyrics;
  }

  if (!titleHi && !titleEn) return null;
  if (lyricsHi.length < 3 && lyricsEn.length < 3) return null;

  const numParsed = Math.round(Number(obj.number ?? obj.songNumber ?? obj.no));
  const number = Number.isFinite(numParsed) && numParsed >= 1 && numParsed <= 10000 ? numParsed : Math.min(10000, nextNumber);

  return {
    bookId: coerceBookId(obj.bookId ?? obj.book, defaultBookId),
    number,
    category: coerceCategory(obj.category, defaultCategory),
    titleHi,
    titleEn,
    credit: String(obj.credit ?? obj.author ?? '').trim().slice(0, 160),
    scriptureRef: String(obj.scriptureRef ?? obj.scripture ?? '').trim().slice(0, 160),
    lyricsHi,
    lyricsEn,
  };
}

/**
 * Parses user-supplied songbook content (JSON, CSV, or plain text split by --- / ===).
 */
export function parseBulkSongsInput(
  raw: string,
  defaultBookId: GeetBookId,
  defaultCategory: MasihiGeetCategory,
  startNumber: number,
  fileName = '',
): ParsedBulkSong[] {
  const text = raw.trim();
  if (!text) return [];

  const lowerName = fileName.toLowerCase();
  const songs: ParsedBulkSong[] = [];
  let cursorNum = Math.max(1, startNumber);

  // 1. JSON format
  if (lowerName.endsWith('.json') || text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { songs?: unknown[] }).songs)
          ? (parsed as { songs: unknown[] }).songs
          : [];
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const normalized = normalizeSongObject(
          item as Record<string, unknown>,
          cursorNum,
          defaultBookId,
          defaultCategory,
        );
        if (normalized) {
          songs.push(normalized);
          cursorNum = Math.max(cursorNum + 1, normalized.number + 1);
        }
      }
      if (songs.length > 0) return songs.slice(0, 200);
    } catch {
      // Fall through to CSV / plain text parsing
    }
  }

  // 2. CSV format
  if (lowerName.endsWith('.csv') || (text.includes(',') && /^(number|title|titleHi|titleEn|lyrics)/im.test(text.split(/\r?\n/)[0] || ''))) {
    const rows = parseCsvRows(text);
    if (rows.length >= 2) {
      const headers = rows[0].map((h) => h.trim().toLowerCase());
      for (let i = 1; i < rows.length; i++) {
        const obj: Record<string, unknown> = {};
        headers.forEach((h, idx) => {
          obj[h] = rows[i][idx] ?? '';
        });
        const mapped: Record<string, unknown> = {
          bookId: obj.bookid ?? obj.book,
          number: obj.number ?? obj.no ?? obj.songnumber,
          category: obj.category,
          titleHi: obj.titlehi ?? obj.title_hi ?? obj.hindititle,
          titleEn: obj.titleen ?? obj.title_en ?? obj.englishtitle,
          title: obj.title ?? obj.name,
          credit: obj.credit ?? obj.author,
          scriptureRef: obj.scriptureref ?? obj.scripture,
          lyricsHi: obj.lyricshi ?? obj.lyrics_hi ?? obj.hindilyrics,
          lyricsEn: obj.lyricsen ?? obj.lyrics_en ?? obj.englishlyrics,
          lyrics: obj.lyrics ?? obj.text ?? obj.body,
        };
        const normalized = normalizeSongObject(mapped, cursorNum, defaultBookId, defaultCategory);
        if (normalized) {
          songs.push(normalized);
          cursorNum = Math.max(cursorNum + 1, normalized.number + 1);
        }
      }
      if (songs.length > 0) return songs.slice(0, 200);
    }
  }

  // 3. Plain text format: split multiple songs by lines of "---" or "==="
  const blocks = text
    .split(/\r?\n\s*(?:-{3,}|={3,})\s*\r?\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trimEnd());
    const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
    if (firstNonEmptyIdx === -1) continue;
    const rawHeader = lines[firstNonEmptyIdx].trim();
    const numMatch = rawHeader.match(/^#?(\d{1,5})[.)\-\s]+(.+)$/);
    const explicitNum = numMatch ? Number(numMatch[1]) : undefined;
    const title = (numMatch ? numMatch[2] : rawHeader).trim().slice(0, 160);
    const body = lines
      .slice(firstNonEmptyIdx + 1)
      .join('\n')
      .trim()
      .slice(0, 10000);
    if (!title || body.length < 3) continue;

    const isHindiTitle = DEVANAGARI_RE.test(title);
    const isHindiBody = DEVANAGARI_RE.test(body);
    const num = explicitNum && explicitNum >= 1 && explicitNum <= 10000 ? explicitNum : Math.min(10000, cursorNum);

    songs.push({
      bookId: defaultBookId,
      number: num,
      category: defaultCategory,
      titleHi: isHindiTitle ? title : '',
      titleEn: isHindiTitle ? '' : title,
      credit: '',
      scriptureRef: '',
      lyricsHi: isHindiBody ? body : '',
      lyricsEn: isHindiBody ? '' : body,
    });
    cursorNum = Math.max(cursorNum + 1, num + 1);
  }

  return songs.slice(0, 200);
}
