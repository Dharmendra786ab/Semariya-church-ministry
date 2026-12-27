import React, { useEffect, useState } from 'react';
import { collection, getDocs, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  Bell,
  BookOpen,
  Calendar,
  ChevronRight,
  HandHeart,
  HeartHandshake,
  HandCoins,
  Info,
  Lock,
  MessageCircle,
  Music,
  PlayCircle,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { DEFAULT_DAILY_VERSE } from '../lib/bibleData';
import { tr, UI_TEXT } from '../lib/i18n';
import { formatDate } from '../lib/utils';
import { useApp } from '../components/AppContext';
import type { DailyVerse, Meeting, NavTab } from '../types/models';

const HERO_IMG = '/src/assets/images/semariya_hero_church_1797777935603.jpg';
const BIBLE_IMG = '/src/assets/images/semariya_bible_study_1797777936554.jpg';
const FELLOWSHIP_IMG = '/src/assets/images/semariya_fellowship_prayer_1797777934967.jpg';
const SERMON_IMG = '/src/assets/images/semariya_sermon_worship_1797777935803.jpg';

const DAILY_VERSE_CACHE_KEY = 'semariya_daily_verse_cache_v1';

// 7 Rainbow (VIBGYOR) themes rotating automatically once per day (0 = Sunday .. 6 = Saturday)
const RAINBOW_DAY_THEMES = [
  {
    dayHi: 'रविवार · लाल इंद्रधनुष रंग',
    dayEn: 'Sunday · Rainbow Red',
    topBar: 'from-rose-500 via-red-500 to-rose-600',
    cardClass:
      'bg-gradient-to-br from-rose-50 via-red-50/80 to-white dark:from-[#2C1418] dark:via-[#221215] dark:to-[#191C20] border-rose-300 dark:border-rose-700/70',
    badgeClass: 'bg-rose-100 dark:bg-rose-950/80 text-rose-800 dark:text-rose-200 border-rose-300 dark:border-rose-700',
    refClass: 'text-rose-700 dark:text-rose-300',
    quoteClass: 'text-rose-700 dark:text-rose-300 font-bold',
    noteClass: 'text-rose-900/85 dark:text-rose-200/90',
    btnClass: 'text-rose-700 dark:text-rose-300',
    heroBadge: 'bg-rose-500/30 border-rose-400/60 text-rose-100',
    heroSubtitle: 'text-rose-300',
    heroTitleClass: 'text-rose-300 drop-shadow-md',
    heroTaglineClass: 'text-rose-100/95',
  },
  {
    dayHi: 'सोमवार · नारंगी इंद्रधनुष रंग',
    dayEn: 'Monday · Rainbow Orange',
    topBar: 'from-orange-500 via-amber-500 to-orange-600',
    cardClass:
      'bg-gradient-to-br from-orange-50 via-amber-50/80 to-white dark:from-[#2C1A10] dark:via-[#22160F] dark:to-[#191C20] border-orange-300 dark:border-orange-700/70',
    badgeClass: 'bg-orange-100 dark:bg-orange-950/80 text-orange-800 dark:text-orange-200 border-orange-300 dark:border-orange-700',
    refClass: 'text-orange-700 dark:text-orange-300',
    quoteClass: 'text-orange-700 dark:text-orange-300 font-bold',
    noteClass: 'text-orange-900/85 dark:text-orange-200/90',
    btnClass: 'text-orange-700 dark:text-orange-300',
    heroBadge: 'bg-orange-500/30 border-orange-400/60 text-orange-100',
    heroSubtitle: 'text-orange-300',
    heroTitleClass: 'text-orange-300 drop-shadow-md',
    heroTaglineClass: 'text-orange-100/95',
  },
  {
    dayHi: 'मंगलवार · सुनहरा पीला रंग',
    dayEn: 'Tuesday · Rainbow Yellow',
    topBar: 'from-yellow-400 via-amber-400 to-yellow-500',
    cardClass:
      'bg-gradient-to-br from-yellow-50 via-amber-50/75 to-white dark:from-[#29220E] dark:via-[#201C0E] dark:to-[#191C20] border-yellow-400 dark:border-yellow-600/70',
    badgeClass: 'bg-yellow-100 dark:bg-yellow-950/80 text-amber-900 dark:text-yellow-200 border-yellow-300 dark:border-yellow-700',
    refClass: 'text-amber-800 dark:text-yellow-300',
    quoteClass: 'text-amber-700 dark:text-yellow-300 font-bold',
    noteClass: 'text-amber-900/85 dark:text-yellow-200/90',
    btnClass: 'text-amber-800 dark:text-yellow-300',
    heroBadge: 'bg-amber-500/30 border-yellow-400/60 text-yellow-100',
    heroSubtitle: 'text-yellow-300',
    heroTitleClass: 'text-yellow-300 drop-shadow-md',
    heroTaglineClass: 'text-amber-100/95',
  },
  {
    dayHi: 'बुधवार · हरा इंद्रधनुष रंग',
    dayEn: 'Wednesday · Rainbow Green',
    topBar: 'from-emerald-500 via-green-500 to-emerald-600',
    cardClass:
      'bg-gradient-to-br from-emerald-50 via-green-50/80 to-white dark:from-[#10291D] dark:via-[#0F2118] dark:to-[#191C20] border-emerald-300 dark:border-emerald-700/70',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700',
    refClass: 'text-emerald-700 dark:text-emerald-300',
    quoteClass: 'text-emerald-700 dark:text-emerald-300 font-bold',
    noteClass: 'text-emerald-900/85 dark:text-emerald-200/90',
    btnClass: 'text-emerald-700 dark:text-emerald-300',
    heroBadge: 'bg-emerald-500/30 border-emerald-400/60 text-emerald-100',
    heroSubtitle: 'text-emerald-300',
    heroTitleClass: 'text-emerald-300 drop-shadow-md',
    heroTaglineClass: 'text-emerald-100/95',
  },
  {
    dayHi: 'गुरुवार · नीला इंद्रधनुष रंग',
    dayEn: 'Thursday · Rainbow Blue',
    topBar: 'from-sky-500 via-blue-500 to-cyan-500',
    cardClass:
      'bg-gradient-to-br from-sky-50 via-blue-50/80 to-white dark:from-[#102232] dark:via-[#101C28] dark:to-[#191C20] border-sky-300 dark:border-sky-700/70',
    badgeClass: 'bg-sky-100 dark:bg-sky-950/80 text-sky-800 dark:text-sky-200 border-sky-300 dark:border-sky-700',
    refClass: 'text-sky-700 dark:text-sky-300',
    quoteClass: 'text-sky-700 dark:text-sky-300 font-bold',
    noteClass: 'text-sky-900/85 dark:text-sky-200/90',
    btnClass: 'text-sky-700 dark:text-sky-300',
    heroBadge: 'bg-sky-500/30 border-sky-400/60 text-sky-100',
    heroSubtitle: 'text-sky-300',
    heroTitleClass: 'text-sky-300 drop-shadow-md',
    heroTaglineClass: 'text-sky-100/95',
  },
  {
    dayHi: 'शुक्रवार · गहरा नीला (इंडिगो)',
    dayEn: 'Friday · Rainbow Indigo',
    topBar: 'from-indigo-500 via-blue-600 to-indigo-600',
    cardClass:
      'bg-gradient-to-br from-indigo-50 via-blue-50/75 to-white dark:from-[#181B35] dark:via-[#151829] dark:to-[#191C20] border-indigo-300 dark:border-indigo-700/70',
    badgeClass: 'bg-indigo-100 dark:bg-indigo-950/80 text-indigo-800 dark:text-indigo-200 border-indigo-300 dark:border-indigo-700',
    refClass: 'text-indigo-700 dark:text-indigo-300',
    quoteClass: 'text-indigo-700 dark:text-indigo-300 font-bold',
    noteClass: 'text-indigo-900/85 dark:text-indigo-200/90',
    btnClass: 'text-indigo-700 dark:text-indigo-300',
    heroBadge: 'bg-indigo-500/30 border-indigo-400/60 text-indigo-100',
    heroSubtitle: 'text-indigo-300',
    heroTitleClass: 'text-indigo-300 drop-shadow-md',
    heroTaglineClass: 'text-indigo-100/95',
  },
  {
    dayHi: 'शनिवार · बैंगनी इंद्रधनुष रंग',
    dayEn: 'Saturday · Rainbow Violet',
    topBar: 'from-violet-500 via-purple-500 to-fuchsia-600',
    cardClass:
      'bg-gradient-to-br from-violet-50 via-purple-50/80 to-white dark:from-[#261435] dark:via-[#1E1328] dark:to-[#191C20] border-violet-300 dark:border-violet-700/70',
    badgeClass: 'bg-violet-100 dark:bg-violet-950/80 text-violet-800 dark:text-violet-200 border-violet-300 dark:border-violet-700',
    refClass: 'text-violet-700 dark:text-violet-300',
    quoteClass: 'text-purple-700 dark:text-violet-300 font-bold',
    noteClass: 'text-violet-900/85 dark:text-violet-200/90',
    btnClass: 'text-violet-700 dark:text-violet-300',
    heroBadge: 'bg-purple-500/30 border-violet-400/60 text-violet-100',
    heroSubtitle: 'text-violet-300',
    heroTitleClass: 'text-violet-300 drop-shadow-md',
    heroTaglineClass: 'text-violet-100/95',
  },
] as const;

type VerseDisplay = Omit<DailyVerse, 'id' | 'date' | 'authorId' | 'isDeleted' | 'createdAt' | 'updatedAt'>;

export const HomeView: React.FC = () => {
  const {
    lang,
    setActiveTab,
    profile,
    firebaseUser,
    isAdmin,
    isSuperAdmin,
    startCall,
    notifications,
    openNotificationDetail,
  } = useApp();
  const [verse, setVerse] = useState<VerseDisplay>(() => {
    try {
      const cached = window.localStorage.getItem(DAILY_VERSE_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached) as VerseDisplay;
        if (parsed && (parsed.textHi || parsed.textEn)) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_DAILY_VERSE;
  });
  const [dayOfWeek, setDayOfWeek] = useState<number>(() => new Date().getDay());
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const announcements = notifications.slice(0, 4);

  // Rotate Daily Verse Rainbow color automatically whenever day changes (even if app remains open past midnight)
  useEffect(() => {
    const syncDay = () => setDayOfWeek(new Date().getDay());
    const id = window.setInterval(syncDay, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncDay();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!firebaseUser) return;
    let active = true;

    const unsubVerses = onSnapshot(
      query(collection(db, 'dailyVerses'), where('isDeleted', '==', false), limit(10)),
      (vSnap) => {
        if (!active || vSnap.empty) return;
        const newest = vSnap.docs
          .map((d) => d.data() as DailyVerse)
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))[0];
        if (newest) {
          setVerse(newest);
          try {
            window.localStorage.setItem(DAILY_VERSE_CACHE_KEY, JSON.stringify(newest));
          } catch {
            // ignore storage errors
          }
        }
      },
      () => {},
    );

    getDocs(query(collection(db, 'meetings'), where('isDeleted', '==', false), limit(6)))
      .then((mSnap) => {
        if (!active) return;
        setMeetings(
          mSnap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<Meeting, 'id'>) }))
            .filter((m) => m.status !== 'ended')
            .slice(0, 3),
        );
      })
      .catch(() => {});

    return () => {
      active = false;
      unsubVerses();
    };
  }, [firebaseUser]);

  const rainbow = RAINBOW_DAY_THEMES[dayOfWeek % 7];

  const sections: { key: NavTab; icon: React.ReactNode; title: string; desc: string }[] = [
    {
      key: 'prayer',
      icon: <HeartHandshake className="w-5 h-5" />,
      title: tr(UI_TEXT.nav.prayer, lang),
      desc: lang === 'hi' ? 'सामान्य व आपातकालीन प्रार्थना निवेदन भेजें और देखें' : 'Send & view normal or emergency prayers',
    },
    {
      key: 'bible',
      icon: <BookOpen className="w-5 h-5" />,
      title: tr(UI_TEXT.nav.bible, lang),
      desc: lang === 'hi' ? 'हिंदी और अंग्रेजी पवित्र बाइबिल पढ़ें' : 'Read Hindi & English Scripture',
    },
    {
      key: 'geet',
      icon: <Music className="w-5 h-5" />,
      title: tr(UI_TEXT.nav.geet, lang),
      desc: lang === 'hi' ? 'बघेली गीत माला व 4 ऑफ़लाइन गीत पुस्तकें' : '4 hymnbooks incl. Bagheli Geetmala & favorites',
    },
    {
      key: 'giving',
      icon: <HandCoins className="w-5 h-5" />,
      title: tr(UI_TEXT.nav.giving, lang),
      desc: lang === 'hi' ? 'दान, दशमांश और आधिकारिक रसीदें' : 'Offerings, tithes & receipts',
    },
    {
      key: 'events',
      icon: <Calendar className="w-5 h-5" />,
      title: tr(UI_TEXT.nav.events, lang),
      desc: lang === 'hi' ? 'चर्च कार्यक्रम और उपस्थिति दर्ज करें' : 'Church events & attendance check-in',
    },
    {
      key: 'sermons',
      icon: <PlayCircle className="w-5 h-5" />,
      title: tr(UI_TEXT.nav.sermons, lang),
      desc: lang === 'hi' ? 'संदेश, वीडियो और ऑडियो उपदेश' : 'Watch videos & read sermons',
    },
    {
      key: 'notifications',
      icon: <Bell className="w-5 h-5" />,
      title: tr(UI_TEXT.nav.notifications, lang),
      desc: lang === 'hi' ? 'घोषणाएं एवं कार्यक्रम सूचनाएं' : 'Announcements & reminders',
    },
    {
      key: 'samajseva',
      icon: <HandHeart className="w-5 h-5" />,
      title: tr(UI_TEXT.nav.samajseva, lang),
      desc: lang === 'hi' ? 'सेवा कार्य, फ़ोटो, वीडियो व फ़ाइलें' : 'Community service & media records',
    },
    {
      key: 'fellowship',
      icon: <Users className="w-5 h-5" />,
      title: tr(UI_TEXT.nav.fellowship, lang),
      desc: lang === 'hi' ? 'मित्र, समूह और लाइव मीटिंग्स' : 'Friends, groups & live meetings',
    },
    {
      key: 'chat',
      icon: <MessageCircle className="w-5 h-5" />,
      title: tr(UI_TEXT.nav.chat, lang),
      desc: lang === 'hi' ? 'चैट, वॉइस नोट, ऑडियो/वीडियो कॉल' : 'Real-time chat & video calls',
    },
    {
      key: 'about',
      icon: <Info className="w-5 h-5" />,
      title: tr(UI_TEXT.nav.about, lang),
      desc: lang === 'hi' ? 'मिनिस्ट्री परिचय, ईमेल, पता व संपर्क' : 'Ministry story, email, address & contact',
    },
    ...(isAdmin || isSuperAdmin
      ? [
          {
            key: 'admin' as NavTab,
            icon: <ShieldCheck className="w-5 h-5" />,
            title: tr(UI_TEXT.nav.admin, lang),
            desc:
              lang === 'hi'
                ? 'सदस्य, सुरक्षा फ़ायरवॉल, सेटिंग्स और नियंत्रण पैनल'
                : 'Members, security firewall, settings & controls',
          },
        ]
      : []),
    {
      key: 'settings',
      icon: <Settings className="w-5 h-5" />,
      title: tr(UI_TEXT.nav.settings, lang),
      desc: lang === 'hi' ? 'प्रोफ़ाइल, गोपनीयता और सहायता' : 'Profile, privacy & support',
    },
  ];

  return (
    <div className="space-y-8">
      {/* Sanctuary Hero Banner */}
      <section className="relative rounded-2xl overflow-hidden bg-[#142944] min-h-[240px] sm:min-h-[280px] flex items-end">
        <img
          src={HERO_IMG}
          alt={tr(UI_TEXT.appName, lang)}
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B1726]/95 via-[#0B1726]/55 to-transparent" />
        <div className="relative z-10 p-6 sm:p-8 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-bold backdrop-blur-sm ${rainbow.heroBadge}`}>
              <Sparkles className="w-3.5 h-3.5" />
              {lang === 'hi' ? rainbow.dayHi : rainbow.dayEn}
            </span>
            <span className={`text-xs font-semibold ${rainbow.heroSubtitle}`}>
              {lang === 'hi' ? 'शान्ति और आशीष' : 'Grace & Peace'} ·{' '}
              <span className="font-mono">{profile?.memberCode || 'SMR'}</span>
            </span>
          </div>
          <h1 className={`mt-1 font-display text-3xl sm:text-4xl font-extrabold leading-tight ${rainbow.heroTitleClass}`}>
            {lang === 'hi'
              ? `जय मसीह की, ${profile?.fullName || 'मित्र'}`
              : `Welcome, ${profile?.fullName || 'Friend'}`}
          </h1>
          <p className={`mt-2 text-sm font-medium max-w-xl leading-relaxed ${rainbow.heroTaglineClass}`}>
            {tr(UI_TEXT.tagline, lang)}
          </p>
        </div>
      </section>

      {/* Daily Bible Verse Highlight (Automatic 7-Day Rainbow Color Rotation) */}
      <section className={`rounded-2xl border overflow-hidden transition-colors duration-300 shadow-sm ${rainbow.cardClass}`}>
        <div className={`h-1.5 w-full bg-gradient-to-r ${rainbow.topBar}`} />
        <div className="p-6 sm:p-7 grid md:grid-cols-3 gap-6 items-center">
          <div className="md:col-span-2 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className={`text-xs font-bold ${rainbow.refClass}`}>
                {tr(UI_TEXT.home.dailyVerse, lang)} · {lang === 'hi' ? verse.referenceHi : verse.referenceEn}
              </p>
              <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${rainbow.badgeClass}`}>
                <Sparkles className="w-3 h-3" />
                {lang === 'hi' ? rainbow.dayHi : rainbow.dayEn}
              </span>
            </div>
            <blockquote className={`font-display text-2xl sm:text-[28px] leading-snug font-semibold ${rainbow.quoteClass}`}>
              “{lang === 'hi' ? verse.textHi : verse.textEn}”
            </blockquote>
            {(() => {
              const note = lang === 'hi' ? verse.noteHi : verse.noteEn;
              if (!note) return null;
              return (
                <p className={`text-sm leading-relaxed pt-1 ${rainbow.noteClass}`}>
                  <span className={`font-bold ${rainbow.refClass}`}>
                    {lang === 'hi' ? 'टिप्पणी:' : 'Reflection:'}
                  </span>{' '}
                  {note}
                </p>
              );
            })()}
            <button
              onClick={() => setActiveTab('bible')}
              className={`keep-color mt-2 inline-flex items-center gap-1.5 text-sm font-bold hover:underline cursor-pointer ${rainbow.btnClass}`}
            >
              {lang === 'hi' ? 'बाइबिल अध्ययन खोलें' : 'Open Bible Study'}
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <div className="hidden md:block aspect-[4/3] rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800">
            <img
              src={BIBLE_IMG}
              alt="Holy Bible Study"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </section>

      {/* 8 Main Dashboard Sections */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-2xl font-bold text-[#181B20] dark:text-white">
            {tr(UI_TEXT.home.quickAccess, lang)}
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {sections.map((sec, idx) => (
            <button
              key={`${sec.key}-${idx}`}
              onClick={() => setActiveTab(sec.key)}
              className="group text-left rounded-2xl bg-emerald-700 dark:bg-emerald-800 border border-emerald-800 dark:border-emerald-600 p-5 hover:bg-emerald-800 dark:hover:bg-emerald-700 transition-colors cursor-pointer min-h-[120px] flex flex-col justify-between shadow-sm"
            >
              <div className="w-11 h-11 rounded-xl bg-white/20 text-white flex items-center justify-center">
                {sec.icon}
              </div>
              <div className="mt-3">
                <div className="text-base font-bold text-white flex items-center justify-between gap-2">
                  <span className="truncate font-bold">{sec.title}</span>
                  <ChevronRight className="w-4 h-4 text-emerald-100 group-hover:translate-x-0.5 transition-transform shrink-0" />
                </div>
                <p className="text-[13px] font-medium text-emerald-50/95 mt-1 line-clamp-2">
                  {sec.desc}
                </p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Announcements & Upcoming Meetings */}
      <div className="grid lg:grid-cols-2 gap-6">
        <section className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] overflow-hidden">
          <div className="h-32 relative">
            <img src={SERMON_IMG} alt="Church Worship" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 to-black/15" />
            <div className="absolute bottom-3 left-5 right-5 flex items-center justify-between text-white">
              <h2 className="font-display text-xl font-bold">{tr(UI_TEXT.home.announcements, lang)}</h2>
              <button
                onClick={() => setActiveTab('notifications')}
                className="text-xs font-medium text-[#E5CFA3] hover:underline cursor-pointer"
              >
                {tr(UI_TEXT.common.viewAll, lang)}
              </button>
            </div>
          </div>
          <div className="divide-y divide-[#EFECE6] dark:divide-[#262B32]">
            {announcements.length === 0 ? (
              <div className="p-5 text-sm text-[#5B6270] dark:text-slate-400">
                {lang === 'hi'
                  ? 'रविवार आराधना प्रातः 10:00 बजे · सभी सदस्य सादर आमंत्रित हैं।'
                  : 'Sunday Worship Service at 10:00 AM · All members warmly invited.'}
              </div>
            ) : (
              announcements.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openNotificationDetail(item)}
                  className="w-full text-left p-4 sm:px-5 hover:bg-[#F8F9FA] dark:hover:bg-[#1C2026] transition-colors cursor-pointer"
                >
                  <div className="text-sm font-semibold text-[#181B20] dark:text-white">{item.title}</div>
                  <p className="text-xs text-[#5B6270] dark:text-slate-400 mt-1 line-clamp-2">{item.message}</p>
                  <div className="text-[11px] text-[#78808E] mt-1.5">
                    {item.category} · {formatDate(item.createdAt)}
                  </div>
                </button>
              ))
            )}
          </div>
        </section>

        <section className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] overflow-hidden">
          <div className="h-32 relative">
            <img src={FELLOWSHIP_IMG} alt="Fellowship Prayer" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 to-black/15" />
            <div className="absolute bottom-3 left-5 right-5 flex items-center justify-between text-white">
              <h2 className="font-display text-xl font-bold">{tr(UI_TEXT.home.upcomingMeetings, lang)}</h2>
              <button
                onClick={() => setActiveTab('fellowship')}
                className="text-xs font-medium text-[#E5CFA3] hover:underline cursor-pointer"
              >
                {tr(UI_TEXT.common.viewAll, lang)}
              </button>
            </div>
          </div>
          <div className="divide-y divide-[#EFECE6] dark:divide-[#262B32]">
            {meetings.length === 0 ? (
              <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-sm text-[#5B6270] dark:text-slate-400">
                  {lang === 'hi'
                    ? 'अभी कोई निर्धारित ऑनलाइन मीटिंग नहीं है।'
                    : 'No upcoming online meetings scheduled yet.'}
                </p>
                <button
                  onClick={() => setActiveTab('fellowship')}
                  className="px-3.5 py-2 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {lang === 'hi' ? 'मीटिंग बनाएं' : 'Schedule'}
                </button>
              </div>
            ) : (
              meetings.map((m) => (
                <div key={m.id} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#181B20] dark:text-white truncate">{m.title}</div>
                    <div className="text-xs text-[#5B6270] dark:text-slate-400 mt-1 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 shrink-0" />
                      <span>{m.scheduledDate} · {m.scheduledTime}</span>
                    </div>
                  </div>
                  <button
                    onClick={() =>
                      startCall({
                        roomId: m.roomCode,
                        title: m.title,
                        callType: 'group_video',
                        isMeeting: true,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium whitespace-nowrap shrink-0 hover:bg-[#142944] cursor-pointer"
                  >
                    <Video className="w-3.5 h-3.5" />
                    {tr(UI_TEXT.home.joinMeeting, lang)}
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
