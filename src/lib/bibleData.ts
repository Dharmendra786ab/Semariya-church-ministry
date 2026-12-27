export interface BibleVerseItem {
  v: number;
  hi: string;
  en: string;
}

export interface BibleChapterData {
  chapter: number;
  verses: BibleVerseItem[];
}

export interface BibleBookData {
  id: string;
  number: number;
  testament: 'OT' | 'NT';
  nameHi: string;
  nameEn: string;
  chapterCount: number;
  chapters: BibleChapterData[];
}

interface RawBibleBookJson {
  id: string;
  number: number;
  testament: 'OT' | 'NT';
  nameHi: string;
  nameEn: string;
  chapters: BibleVerseItem[][];
}

export const BIBLE_BOOKS: BibleBookData[] = [
  // Old Testament (39 books)
  { id: 'genesis', number: 1, testament: 'OT', nameHi: 'उत्पत्ति', nameEn: 'Genesis', chapterCount: 50, chapters: [] },
  { id: 'exodus', number: 2, testament: 'OT', nameHi: 'निर्गमन', nameEn: 'Exodus', chapterCount: 40, chapters: [] },
  { id: 'leviticus', number: 3, testament: 'OT', nameHi: 'लैव्यव्यवस्था', nameEn: 'Leviticus', chapterCount: 27, chapters: [] },
  { id: 'numbers', number: 4, testament: 'OT', nameHi: 'गिनती', nameEn: 'Numbers', chapterCount: 36, chapters: [] },
  { id: 'deuteronomy', number: 5, testament: 'OT', nameHi: 'व्यवस्थाविवरण', nameEn: 'Deuteronomy', chapterCount: 34, chapters: [] },
  { id: 'joshua', number: 6, testament: 'OT', nameHi: 'यहोशू', nameEn: 'Joshua', chapterCount: 24, chapters: [] },
  { id: 'judges', number: 7, testament: 'OT', nameHi: 'न्यायियों', nameEn: 'Judges', chapterCount: 21, chapters: [] },
  { id: 'ruth', number: 8, testament: 'OT', nameHi: 'रूत', nameEn: 'Ruth', chapterCount: 4, chapters: [] },
  { id: 'samuel1', number: 9, testament: 'OT', nameHi: '1 शमूएल', nameEn: '1 Samuel', chapterCount: 31, chapters: [] },
  { id: 'samuel2', number: 10, testament: 'OT', nameHi: '2 शमूएल', nameEn: '2 Samuel', chapterCount: 24, chapters: [] },
  { id: 'kings1', number: 11, testament: 'OT', nameHi: '1 राजा', nameEn: '1 Kings', chapterCount: 22, chapters: [] },
  { id: 'kings2', number: 12, testament: 'OT', nameHi: '2 राजा', nameEn: '2 Kings', chapterCount: 25, chapters: [] },
  { id: 'chronicles1', number: 13, testament: 'OT', nameHi: '1 इतिहास', nameEn: '1 Chronicles', chapterCount: 29, chapters: [] },
  { id: 'chronicles2', number: 14, testament: 'OT', nameHi: '2 इतिहास', nameEn: '2 Chronicles', chapterCount: 36, chapters: [] },
  { id: 'ezra', number: 15, testament: 'OT', nameHi: 'एज्रा', nameEn: 'Ezra', chapterCount: 10, chapters: [] },
  { id: 'nehemiah', number: 16, testament: 'OT', nameHi: 'नहेमायाह', nameEn: 'Nehemiah', chapterCount: 13, chapters: [] },
  { id: 'esther', number: 17, testament: 'OT', nameHi: 'एस्तेर', nameEn: 'Esther', chapterCount: 10, chapters: [] },
  { id: 'job', number: 18, testament: 'OT', nameHi: 'अय्यूब', nameEn: 'Job', chapterCount: 42, chapters: [] },
  { id: 'psalms', number: 19, testament: 'OT', nameHi: 'भजन संहिता', nameEn: 'Psalms', chapterCount: 150, chapters: [] },
  { id: 'proverbs', number: 20, testament: 'OT', nameHi: 'नीतिवचन', nameEn: 'Proverbs', chapterCount: 31, chapters: [] },
  { id: 'ecclesiastes', number: 21, testament: 'OT', nameHi: 'सभोपदेशक', nameEn: 'Ecclesiastes', chapterCount: 12, chapters: [] },
  { id: 'songofsolomon', number: 22, testament: 'OT', nameHi: 'श्रेष्ठगीत', nameEn: 'Song of Solomon', chapterCount: 8, chapters: [] },
  { id: 'isaiah', number: 23, testament: 'OT', nameHi: 'यशायाह', nameEn: 'Isaiah', chapterCount: 66, chapters: [] },
  { id: 'jeremiah', number: 24, testament: 'OT', nameHi: 'यिर्मयाह', nameEn: 'Jeremiah', chapterCount: 52, chapters: [] },
  { id: 'lamentations', number: 25, testament: 'OT', nameHi: 'विलापगीत', nameEn: 'Lamentations', chapterCount: 5, chapters: [] },
  { id: 'ezekiel', number: 26, testament: 'OT', nameHi: 'यहेजकेल', nameEn: 'Ezekiel', chapterCount: 48, chapters: [] },
  { id: 'daniel', number: 27, testament: 'OT', nameHi: 'दानिय्येल', nameEn: 'Daniel', chapterCount: 12, chapters: [] },
  { id: 'hosea', number: 28, testament: 'OT', nameHi: 'होशे', nameEn: 'Hosea', chapterCount: 14, chapters: [] },
  { id: 'joel', number: 29, testament: 'OT', nameHi: 'योएल', nameEn: 'Joel', chapterCount: 3, chapters: [] },
  { id: 'amos', number: 30, testament: 'OT', nameHi: 'आमोस', nameEn: 'Amos', chapterCount: 9, chapters: [] },
  { id: 'obadiah', number: 31, testament: 'OT', nameHi: 'ओबद्याह', nameEn: 'Obadiah', chapterCount: 1, chapters: [] },
  { id: 'jonah', number: 32, testament: 'OT', nameHi: 'योना', nameEn: 'Jonah', chapterCount: 4, chapters: [] },
  { id: 'micah', number: 33, testament: 'OT', nameHi: 'मीका', nameEn: 'Micah', chapterCount: 7, chapters: [] },
  { id: 'nahum', number: 34, testament: 'OT', nameHi: 'नहूम', nameEn: 'Nahum', chapterCount: 3, chapters: [] },
  { id: 'habakkuk', number: 35, testament: 'OT', nameHi: 'हबक्कूक', nameEn: 'Habakkuk', chapterCount: 3, chapters: [] },
  { id: 'zephaniah', number: 36, testament: 'OT', nameHi: 'सपन्याह', nameEn: 'Zephaniah', chapterCount: 3, chapters: [] },
  { id: 'haggai', number: 37, testament: 'OT', nameHi: 'हाग्गै', nameEn: 'Haggai', chapterCount: 2, chapters: [] },
  { id: 'zechariah', number: 38, testament: 'OT', nameHi: 'जकर्याह', nameEn: 'Zechariah', chapterCount: 14, chapters: [] },
  { id: 'malachi', number: 39, testament: 'OT', nameHi: 'मलाकी', nameEn: 'Malachi', chapterCount: 4, chapters: [] },

  // New Testament (27 books)
  { id: 'matthew', number: 40, testament: 'NT', nameHi: 'मत्ती', nameEn: 'Matthew', chapterCount: 28, chapters: [] },
  { id: 'mark', number: 41, testament: 'NT', nameHi: 'मरकुस', nameEn: 'Mark', chapterCount: 16, chapters: [] },
  { id: 'luke', number: 42, testament: 'NT', nameHi: 'लूका', nameEn: 'Luke', chapterCount: 24, chapters: [] },
  { id: 'john', number: 43, testament: 'NT', nameHi: 'यूहन्ना', nameEn: 'John', chapterCount: 21, chapters: [] },
  { id: 'acts', number: 44, testament: 'NT', nameHi: 'प्रेरितों के काम', nameEn: 'Acts', chapterCount: 28, chapters: [] },
  { id: 'romans', number: 45, testament: 'NT', nameHi: 'रोमियों', nameEn: 'Romans', chapterCount: 16, chapters: [] },
  { id: 'corinthians1', number: 46, testament: 'NT', nameHi: '1 कुरिन्थियों', nameEn: '1 Corinthians', chapterCount: 16, chapters: [] },
  { id: 'corinthians2', number: 47, testament: 'NT', nameHi: '2 कुरिन्थियों', nameEn: '2 Corinthians', chapterCount: 13, chapters: [] },
  { id: 'galatians', number: 48, testament: 'NT', nameHi: 'गलातियों', nameEn: 'Galatians', chapterCount: 6, chapters: [] },
  { id: 'ephesians', number: 49, testament: 'NT', nameHi: 'इफिसियों', nameEn: 'Ephesians', chapterCount: 6, chapters: [] },
  { id: 'philippians', number: 50, testament: 'NT', nameHi: 'फिलिप्पियों', nameEn: 'Philippians', chapterCount: 4, chapters: [] },
  { id: 'colossians', number: 51, testament: 'NT', nameHi: 'कुलुस्सियों', nameEn: 'Colossians', chapterCount: 4, chapters: [] },
  { id: 'thessalonians1', number: 52, testament: 'NT', nameHi: '1 थिस्सलुनीकियों', nameEn: '1 Thessalonians', chapterCount: 5, chapters: [] },
  { id: 'thessalonians2', number: 53, testament: 'NT', nameHi: '2 थिस्सलुनीकियों', nameEn: '2 Thessalonians', chapterCount: 3, chapters: [] },
  { id: 'timothy1', number: 54, testament: 'NT', nameHi: '1 तीमुथियुस', nameEn: '1 Timothy', chapterCount: 6, chapters: [] },
  { id: 'timothy2', number: 55, testament: 'NT', nameHi: '2 तीमुथियुस', nameEn: '2 Timothy', chapterCount: 4, chapters: [] },
  { id: 'titus', number: 56, testament: 'NT', nameHi: 'तीतुस', nameEn: 'Titus', chapterCount: 3, chapters: [] },
  { id: 'philemon', number: 57, testament: 'NT', nameHi: 'फिलेमोन', nameEn: 'Philemon', chapterCount: 1, chapters: [] },
  { id: 'hebrews', number: 58, testament: 'NT', nameHi: 'इब्रानियों', nameEn: 'Hebrews', chapterCount: 13, chapters: [] },
  { id: 'james', number: 59, testament: 'NT', nameHi: 'याकूब', nameEn: 'James', chapterCount: 5, chapters: [] },
  { id: 'peter1', number: 60, testament: 'NT', nameHi: '1 पतरस', nameEn: '1 Peter', chapterCount: 5, chapters: [] },
  { id: 'peter2', number: 61, testament: 'NT', nameHi: '2 पतरस', nameEn: '2 Peter', chapterCount: 3, chapters: [] },
  { id: 'john1', number: 62, testament: 'NT', nameHi: '1 यूहन्ना', nameEn: '1 John', chapterCount: 5, chapters: [] },
  { id: 'john2', number: 63, testament: 'NT', nameHi: '2 यूहन्ना', nameEn: '2 John', chapterCount: 1, chapters: [] },
  { id: 'john3', number: 64, testament: 'NT', nameHi: '3 यूहन्ना', nameEn: '3 John', chapterCount: 1, chapters: [] },
  { id: 'jude', number: 65, testament: 'NT', nameHi: 'यहूदा', nameEn: 'Jude', chapterCount: 1, chapters: [] },
  { id: 'revelation', number: 66, testament: 'NT', nameHi: 'प्रकाशितवाक्य', nameEn: 'Revelation', chapterCount: 22, chapters: [] },
];

export const TOTAL_BIBLE_BOOKS = BIBLE_BOOKS.length; // 66
export const TOTAL_BIBLE_CHAPTERS = BIBLE_BOOKS.reduce((acc, b) => acc + b.chapterCount, 0); // 1189

const bookCache = new Map<string, BibleChapterData[]>();
const pendingLoads = new Map<string, Promise<BibleChapterData[]>>();

export async function loadFullBibleBook(bookId: string): Promise<BibleChapterData[]> {
  const cached = bookCache.get(bookId);
  if (cached) return cached;

  const pending = pendingLoads.get(bookId);
  if (pending) return pending;

  const req = (async () => {
    const res = await fetch(`/bible/${encodeURIComponent(bookId)}.json`);
    if (!res.ok) {
      throw new Error(`Failed to load Bible book: ${bookId}`);
    }
    const raw = (await res.json()) as RawBibleBookJson;
    const mapped: BibleChapterData[] = (raw.chapters || []).map((verses, index) => ({
      chapter: index + 1,
      verses,
    }));
    bookCache.set(bookId, mapped);
    const meta = BIBLE_BOOKS.find((b) => b.id === bookId);
    if (meta) {
      meta.chapters = mapped;
    }
    return mapped;
  })();

  pendingLoads.set(bookId, req);
  try {
    return await req;
  } finally {
    pendingLoads.delete(bookId);
  }
}

export const DEFAULT_DAILY_VERSE = {
  referenceHi: 'यूहन्ना 3:16',
  referenceEn: 'John 3:16',
  textHi: 'क्योंकि परमेश्वर ने जगत से ऐसा प्रेम रखा कि उस ने अपना एकलौता पुत्र दे दिया, ताकि जो कोई उस पर विश्वास करे, वह नाश न हो, परन्तु अनन्त जीवन पाए।',
  textEn: 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.',
};
