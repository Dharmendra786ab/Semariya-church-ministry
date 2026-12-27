import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  Calendar,
  Download,
  Globe,
  HandCoins,
  HandHeart,
  HeartHandshake,
  Home,
  Info,
  Lock,
  LogOut,
  Menu,
  MessageCircle,
  Moon,
  Music,
  PlayCircle,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { AppProvider, useApp } from './components/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GlobalScreenshotShield } from './components/GlobalScreenshotShield';
import { NotificationAlertBanner, NotificationBellDrawer, NotificationDetailModal } from './components/NotificationCenter';
import { OfflineIndicator, PWAInstallButton, PWAInstallPopup } from './components/PWAControls';
import { UserAvatar } from './components/UserAvatar';
import { tr, UI_TEXT } from './lib/i18n';
import { ROLE_LABELS } from './lib/utils';
import type { NavTab } from './types/models';
import { HomeView } from './views/HomeView';

const AuthView = lazy(() => import('./components/AuthView').then((m) => ({ default: m.AuthView })));
const CompleteProfileGate = lazy(() => import('./components/CompleteProfileGate').then((m) => ({ default: m.CompleteProfileGate })));
const LockdownScreen = lazy(() => import('./components/LockdownScreen').then((m) => ({ default: m.LockdownScreen })));
const VideoCallRoom = lazy(() => import('./components/VideoCallRoom').then((m) => ({ default: m.VideoCallRoom })));
const InstallView = lazy(() => import('./views/InstallView').then((m) => ({ default: m.InstallView })));
const PrayerView = lazy(() => import('./views/PrayerView').then((m) => ({ default: m.PrayerView })));

function isInstallRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  const s = new URLSearchParams(window.location.search);
  return p === '/install' || s.get('install') === '1' || s.get('view') === 'install';
}
const BibleView = lazy(() => import('./views/BibleView').then((m) => ({ default: m.BibleView })));
const MasihiGeetView = lazy(() => import('./views/MasihiGeetView').then((m) => ({ default: m.MasihiGeetView })));
const FellowshipView = lazy(() => import('./views/FellowshipView').then((m) => ({ default: m.FellowshipView })));
const SermonsView = lazy(() => import('./views/SermonsView').then((m) => ({ default: m.SermonsView })));
const SamajSevaView = lazy(() => import('./views/SamajSevaView').then((m) => ({ default: m.SamajSevaView })));
const ChatView = lazy(() => import('./views/ChatView').then((m) => ({ default: m.ChatView })));
const GivingView = lazy(() => import('./views/GivingView').then((m) => ({ default: m.GivingView })));
const EventsView = lazy(() => import('./views/EventsView').then((m) => ({ default: m.EventsView })));
const NotificationsView = lazy(() => import('./views/NotificationsView').then((m) => ({ default: m.NotificationsView })));
const AboutMinistryView = lazy(() => import('./views/AboutMinistryView').then((m) => ({ default: m.AboutMinistryView })));
const AdminView = lazy(() => import('./views/AdminView').then((m) => ({ default: m.AdminView })));
const SettingsView = lazy(() => import('./views/SettingsView').then((m) => ({ default: m.SettingsView })));

const PREFETCHERS: Partial<Record<NavTab, () => Promise<unknown>>> = {
  prayer: () => import('./views/PrayerView'),
  bible: () => import('./views/BibleView'),
  geet: () => import('./views/MasihiGeetView'),
  fellowship: () => import('./views/FellowshipView'),
  sermons: () => import('./views/SermonsView'),
  samajseva: () => import('./views/SamajSevaView'),
  chat: () => import('./views/ChatView'),
  giving: () => import('./views/GivingView'),
  events: () => import('./views/EventsView'),
  notifications: () => import('./views/NotificationsView'),
  about: () => import('./views/AboutMinistryView'),
  admin: () => import('./views/AdminView'),
  settings: () => import('./views/SettingsView'),
};

const ViewLoader: React.FC<{ lang: 'hi' | 'en' }> = ({ lang }) => (
  <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-[#5B6270] dark:text-slate-400">
    <div className="w-6 h-6 rounded-full border-2 border-emerald-600/20 border-t-emerald-700 dark:border-emerald-400/25 dark:border-t-emerald-400 animate-spin" />
    <span className="text-xs font-medium">{tr(UI_TEXT.common.loading, lang)}</span>
  </div>
);

const AppShell: React.FC = () => {
  const {
    authReady,
    profileSynced,
    firebaseUser,
    profile,
    role,
    isAdmin,
    isSuperAdmin,
    lang,
    setLang,
    darkMode,
    toggleDarkMode,
    activeTab,
    setActiveTab,
    activeCall,
    unreadNotificationCount,
    pendingEmergencyCount,
    bellDrawerOpen,
    setBellDrawerOpen,
    popupQueue,
    closeNotificationDetail,
    unreadChatCount,
    handleLogout,
    applyAuthUser,
    lockdownEnabled,
    checkLockdownFresh,
    backgroundPushSupported,
    backgroundPushActive,
    notificationPermission,
    isInIframe,
    enableBackgroundPush,
    disableBackgroundPush,
    runTopBackHandler,
    setPushBackStateImpl,
  } = useApp();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [showInstallView, setShowInstallView] = useState<boolean>(() => isInstallRoute());
  const [dismissedPushBanner, setDismissedPushBanner] = useState(false);
  const [tabHistory, setTabHistory] = useState<NavTab[]>(['home']);
  const bottomNavRef = useRef<HTMLElement | null>(null);
  const navStackRef = useRef<NavTab[]>(['home']);
  navStackRef.current = tabHistory;
  const activeTabRef = useRef<NavTab>(activeTab);
  activeTabRef.current = activeTab;
  const historyDepthRef = useRef<number>(0);
  const isPoppingRef = useRef<boolean>(false);
  const allowExitRef = useRef<boolean>(false);
  const exitConfirmOpenRef = useRef<boolean>(false);
  exitConfirmOpenRef.current = exitConfirmOpen;
  const drawerOpenRef = useRef<boolean>(false);
  drawerOpenRef.current = drawerOpen;
  const bellDrawerOpenRef = useRef<boolean>(false);
  bellDrawerOpenRef.current = bellDrawerOpen;
  const popupCountRef = useRef<number>(0);
  popupCountRef.current = popupQueue.length;

  useEffect(() => {
    const handlePop = () => {
      setShowInstallView(isInstallRoute());
    };
    const handleOpenInstall = () => {
      setShowInstallView(true);
    };
    window.addEventListener('popstate', handlePop);
    window.addEventListener('semariya:open-install', handleOpenInstall);
    return () => {
      window.removeEventListener('popstate', handlePop);
      window.removeEventListener('semariya:open-install', handleOpenInstall);
    };
  }, []);

  // Warm the most common views quietly once idle after login for instant 0ms switches
  useEffect(() => {
    if (!firebaseUser) {
      navStackRef.current = ['home'];
      setTabHistory(['home']);
      setExitConfirmOpen(false);
      return;
    }
    const timer = window.setTimeout(() => {
      void PREFETCHERS.chat?.();
      void PREFETCHERS.prayer?.();
      void PREFETCHERS.bible?.();
      void PREFETCHERS.notifications?.();
    }, 900);
    return () => window.clearTimeout(timer);
  }, [firebaseUser]);

  // Keep active tab centered inside the mobile bottom navigation strip
  useEffect(() => {
    const nav = bottomNavRef.current;
    if (!nav) return;
    const btn = nav.querySelector<HTMLButtonElement>(`[data-nav-tab="${activeTab}"]`);
    if (btn) {
      btn.scrollIntoView({ inline: 'center', block: 'nearest' });
    }
  }, [activeTab]);

  const allNavItems: { id: NavTab; label: string; icon: React.ReactNode; show?: boolean }[] = [
    { id: 'home', label: tr(UI_TEXT.nav.home, lang), icon: <Home className="w-4 h-4" /> },
    { id: 'prayer', label: tr(UI_TEXT.nav.prayer, lang), icon: <HeartHandshake className="w-4 h-4" /> },
    { id: 'bible', label: tr(UI_TEXT.nav.bible, lang), icon: <BookOpen className="w-4 h-4" /> },
    { id: 'geet', label: tr(UI_TEXT.nav.geet, lang), icon: <Music className="w-4 h-4" /> },
    { id: 'giving', label: tr(UI_TEXT.nav.giving, lang), icon: <HandCoins className="w-4 h-4" /> },
    { id: 'events', label: tr(UI_TEXT.nav.events, lang), icon: <Calendar className="w-4 h-4" /> },
    { id: 'sermons', label: tr(UI_TEXT.nav.sermons, lang), icon: <PlayCircle className="w-4 h-4" /> },
    { id: 'notifications', label: tr(UI_TEXT.nav.notifications, lang), icon: <Bell className="w-4 h-4" /> },
    { id: 'samajseva', label: tr(UI_TEXT.nav.samajseva, lang), icon: <HandHeart className="w-4 h-4" /> },
    { id: 'fellowship', label: tr(UI_TEXT.nav.fellowship, lang), icon: <Users className="w-4 h-4" /> },
    { id: 'chat', label: tr(UI_TEXT.nav.chat, lang), icon: <MessageCircle className="w-4 h-4" /> },
    { id: 'about', label: tr(UI_TEXT.nav.about, lang), icon: <Info className="w-4 h-4" /> },
    { id: 'admin', label: tr(UI_TEXT.nav.admin, lang), icon: <ShieldCheck className="w-4 h-4" />, show: isAdmin },
    { id: 'settings', label: tr(UI_TEXT.nav.settings, lang), icon: <Settings className="w-4 h-4" /> },
  ];
  const navItems = allNavItems.filter((item) => item.show !== false);

  const pushBrowserStep = useCallback((tab: NavTab) => {
    try {
      const nextDepth = historyDepthRef.current + 1;
      historyDepthRef.current = nextDepth;
      window.history.pushState(
        { semariyaRole: 'app', semariyaTab: tab, semariyaDepth: nextDepth },
        '',
      );
    } catch {
      // ignore history errors in restricted frames
    }
  }, []);

  useEffect(() => {
    setPushBackStateImpl(() => pushBrowserStep(activeTabRef.current));
    return () => setPushBackStateImpl(null);
  }, [pushBrowserStep, setPushBackStateImpl]);

  const selectTab = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    setDrawerOpen(false);
    window.scrollTo(0, 0);
  }, [setActiveTab]);

  // Seed root guard once and intercept device/browser back step-by-step (deduplicated) until Home + Exit prompt
  useEffect(() => {
    if (!authReady || !firebaseUser || (lockdownEnabled && !isSuperAdmin)) return;
    allowExitRef.current = false;
    try {
      const st = window.history.state;
      if (!st || st.semariyaRole !== 'app') {
        window.history.replaceState({ semariyaRole: 'root', semariyaDepth: 0 }, '');
        window.history.pushState(
          { semariyaRole: 'app', semariyaTab: activeTabRef.current, semariyaDepth: 1 },
          '',
        );
        historyDepthRef.current = 1;
      } else {
        historyDepthRef.current = typeof st.semariyaDepth === 'number' ? st.semariyaDepth : 1;
      }
    } catch {
      // ignore history errors
    }

    const handlePopState = (ev: PopStateEvent) => {
      if (allowExitRef.current) return;

      const rawDepth = (ev.state as { semariyaDepth?: unknown } | null)?.semariyaDepth;
      historyDepthRef.current =
        typeof rawDepth === 'number' && rawDepth >= 0
          ? rawDepth
          : Math.max(0, historyDepthRef.current - 1);

      if (exitConfirmOpenRef.current) {
        setExitConfirmOpen(false);
        if (historyDepthRef.current < 1) {
          pushBrowserStep(activeTabRef.current);
        }
        return;
      }

      if (popupCountRef.current > 0) {
        closeNotificationDetail();
        if (historyDepthRef.current < 1) pushBrowserStep(activeTabRef.current);
        return;
      }

      if (bellDrawerOpenRef.current) {
        setBellDrawerOpen(false);
        if (historyDepthRef.current < 1) pushBrowserStep(activeTabRef.current);
        return;
      }

      if (drawerOpenRef.current) {
        setDrawerOpen(false);
        if (historyDepthRef.current < 1) pushBrowserStep(activeTabRef.current);
        return;
      }

      if (runTopBackHandler()) {
        if (historyDepthRef.current < 1) pushBrowserStep(activeTabRef.current);
        return;
      }

      const hist = navStackRef.current;
      if (hist.length > 1) {
        const nextHist = hist.slice(0, -1);
        const prevTab = nextHist[nextHist.length - 1] || 'home';
        navStackRef.current = nextHist;
        setTabHistory(nextHist);
        isPoppingRef.current = true;
        setActiveTab(prevTab);
        window.scrollTo(0, 0);
        if (historyDepthRef.current < 1) {
          pushBrowserStep(prevTab);
        }
        return;
      }

      // Already on Home: never leave the app automatically — ask confirmation
      if (historyDepthRef.current < 1) {
        pushBrowserStep('home');
      }
      setExitConfirmOpen(true);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [
    authReady,
    firebaseUser,
    lockdownEnabled,
    isSuperAdmin,
    setActiveTab,
    setBellDrawerOpen,
    closeNotificationDetail,
    runTopBackHandler,
    pushBrowserStep,
  ]);

  // Unified deduplicated page-history tracker for all forward tab navigations (sidebar, bottom nav, home cards, shortcuts)
  useEffect(() => {
    if (!authReady || !firebaseUser || (lockdownEnabled && !isSuperAdmin)) return;
    if (isPoppingRef.current) {
      isPoppingRef.current = false;
      return;
    }
    const hist = navStackRef.current;
    if (hist[hist.length - 1] === activeTab) return;
    const nextHist: NavTab[] =
      activeTab === 'home'
        ? ['home']
        : ['home', ...hist.filter((t) => t !== 'home' && t !== activeTab), activeTab];
    navStackRef.current = nextHist;
    setTabHistory(nextHist);
    pushBrowserStep(activeTab);
  }, [activeTab, authReady, firebaseUser, lockdownEnabled, isSuperAdmin, pushBrowserStep]);

  const handleCancelExit = useCallback(() => {
    setExitConfirmOpen(false);
    if (historyDepthRef.current < 1) {
      pushBrowserStep('home');
    }
  }, [pushBrowserStep]);

  const handleConfirmExit = useCallback(() => {
    setExitConfirmOpen(false);
    allowExitRef.current = true;
    const stepsBack = Math.max(1, historyDepthRef.current + 1);
    try {
      window.history.go(-stepsBack);
    } catch {
      try {
        window.history.back();
      } catch {
        // ignore
      }
    }
    window.setTimeout(() => {
      try {
        window.close();
      } catch {
        // ignore when browser tab prevents closing
      }
    }, 280);
  }, []);



  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8F9FA] dark:bg-[#101214]">
        <div className="text-center space-y-2">
          <div className="font-display text-3xl font-bold text-[#1E3A5F] dark:text-white">
            {tr(UI_TEXT.appName, lang)}
          </div>
          <p className="text-xs text-[#5B6270]">{tr(UI_TEXT.common.loading, lang)}</p>
        </div>
      </div>
    );
  }

  if (showInstallView) {
    return (
      <Suspense fallback={<ViewLoader lang={lang} />}>
        <InstallView
          lang={lang}
          setLang={setLang}
          onContinue={() => {
            try {
              window.history.pushState({}, '', '/');
            } catch {}
            setShowInstallView(false);
          }}
        />
      </Suspense>
    );
  }

  if (lockdownEnabled && !isSuperAdmin) {
    return (
      <Suspense fallback={<ViewLoader lang={lang} />}>
        <LockdownScreen
          lang={lang}
          currentUser={firebaseUser}
          onRefresh={checkLockdownFresh}
          onLogout={handleLogout}
          onSignedIn={applyAuthUser}
        />
      </Suspense>
    );
  }

  const viewerWatermarkLabel = profile
    ? `${profile.fullName || 'Member'} · ${profile.memberCode || ''}`.replace(/ · $/, '')
    : 'Semariya Church Ministry';

  if (!firebaseUser) {
    return (
      <>
        <GlobalScreenshotShield lang={lang} viewerLabel={viewerWatermarkLabel} />
        <Suspense fallback={<ViewLoader lang={lang} />}>
          <AuthView />
        </Suspense>
        <PWAInstallPopup lang={lang} />
      </>
    );
  }

  if (profile && !isSuperAdmin && (profile.status === 'suspended' || profile.status === 'deleted')) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8F9FA] dark:bg-[#101214] p-4">
        <div className="max-w-md w-full rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 text-center space-y-4">
          <ShieldCheck className="w-9 h-9 mx-auto text-amber-600" />
          <h2 className="font-display text-xl font-bold text-[#181B20] dark:text-white">
            {lang === 'hi' ? 'खाता अस्थायी रूप से बंद है' : 'Account Access Restricted'}
          </h2>
          <p className="text-xs text-[#5B6270] dark:text-slate-400 leading-relaxed">
            {lang === 'hi'
              ? 'आपका खाता वर्तमान में एडमिन द्वारा निलंबित या हटाया गया है। सहायता के लिए चर्च एडमिन से संपर्क करें।'
              : 'Your account is currently suspended or deactivated by an administrator. Please contact church administration for help.'}
          </p>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            {tr(UI_TEXT.common.logout, lang)}
          </button>
        </div>
      </div>
    );
  }

  const profileIncomplete =
    !profile?.fullName?.trim() ||
    profile.fullName.trim().toLowerCase() === 'member' ||
    profile.fullName.trim().length < 2 ||
    (profile.mobile || '').replace(/\D/g, '').length < 10 ||
    !profile?.address?.trim() ||
    profile.address.trim().length < 2;

  if (!profileSynced && (!profile || profileIncomplete)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8F9FA] dark:bg-[#101214]">
        <ViewLoader lang={lang} />
      </div>
    );
  }

  const missingRequiredProfile = Boolean(firebaseUser && profile && profileSynced && profileIncomplete);

  if (missingRequiredProfile) {
    return (
      <Suspense fallback={<ViewLoader lang={lang} />}>
        <CompleteProfileGate />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#F8F9FA] dark:bg-[#101214] text-[#181B20] dark:text-[#F1F3F5] flex">
      <GlobalScreenshotShield lang={lang} viewerLabel={viewerWatermarkLabel} />
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex flex-col w-64 shrink-0 border-r border-[#E7E1D7] dark:border-[#242830] bg-white dark:bg-[#15181C] sticky top-0 h-screen">
        <div className="p-5 border-b border-[#EFECE6] dark:border-[#23272F]">
          <div className="font-display text-xl font-bold text-[#1E3A5F] dark:text-white leading-tight">
            {tr(UI_TEXT.appName, lang)}
          </div>
          <div className="text-[11px] text-[#78808E] mt-1">
            {ROLE_LABELS[role]?.[lang] || role}
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const badgeCount =
              item.id === 'notifications'
                ? unreadNotificationCount
                : item.id === 'chat'
                  ? unreadChatCount
                  : item.id === 'prayer'
                    ? pendingEmergencyCount
                    : 0;
            return (
              <button
                key={item.id}
                onMouseEnter={() => void PREFETCHERS[item.id]?.()}
                onFocus={() => void PREFETCHERS[item.id]?.()}
                onClick={() => selectTab(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-[15px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === item.id
                    ? 'bg-emerald-700 text-white'
                    : 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-950 dark:text-emerald-100 border border-emerald-200 dark:border-emerald-800/70 hover:bg-emerald-100 dark:hover:bg-emerald-900/70'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  {item.icon}
                  <span className="truncate font-bold">{item.label}</span>
                </span>
                {badgeCount > 0 && (
                  <span className="px-1.5 py-0.5 min-w-[20px] text-center rounded-full bg-rose-600 text-white text-[10px] font-bold">
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[#EFECE6] dark:border-[#23272F] space-y-2">
          <PWAInstallButton lang={lang} />
          <div className="flex items-center justify-between gap-2 px-1">
            <button
              onClick={() => setLang(lang === 'hi' ? 'en' : 'hi')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6270] dark:text-slate-300 hover:text-[#1E3A5F] cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'English' : 'हिंदी'}
            </button>
            <button
              onClick={toggleDarkMode}
              className="p-1.5 rounded-lg text-[#5B6270] dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title={lang === 'hi' ? 'थीम बदलें' : 'Toggle Theme'}
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              onClick={handleLogout}
              className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
              title={tr(UI_TEXT.common.logout, lang)}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
          {profile && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => selectTab('settings')}
                className="flex-1 min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-xl hover:bg-[#F3F4F6] dark:hover:bg-[#1E2228] text-left cursor-pointer"
                title={lang === 'hi' ? 'प्रोफ़ाइल और फोटो बदलें' : 'Edit Profile & Photo'}
              >
                <UserAvatar name={profile.fullName} avatarUrl={profile.avatarUrl} size="xs" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium truncate text-[#181B20] dark:text-white">{profile.fullName}</div>
                  <div className="text-[10px] font-mono text-[#78808E] truncate">{profile.memberCode}</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setBellDrawerOpen(true)}
                className="relative p-2 rounded-xl hover:bg-[#F3F4F6] dark:hover:bg-[#1E2228] text-[#1E3A5F] dark:text-[#C59D5F] cursor-pointer shrink-0"
                title={lang === 'hi' ? 'सूचनाएं एवं घोषणाएं' : 'Notifications & Announcements'}
                aria-label="Notifications"
              >
                <Bell className="w-5 h-5" />
                {unreadNotificationCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center shadow-sm ring-2 ring-white dark:ring-[#15181C]">
                    {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col w-full max-w-full min-w-0 overflow-x-clip">
        {lockdownEnabled && isSuperAdmin && (
          <div className="bg-red-700 text-white px-4 py-1.5 text-[11px] font-semibold flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 truncate">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              {lang === 'hi' ? 'लॉकडाउन चालू है — अन्य सभी यूज़र्स के लिए ऐप बंद है' : 'Lockdown Active — App is locked for all other users'}
            </span>
            <button
              type="button"
              onClick={() => selectTab('admin')}
              className="underline underline-offset-2 shrink-0 cursor-pointer"
            >
              {lang === 'hi' ? 'बंद करें' : 'Manage'}
            </button>
          </div>
        )}
        {/* Compact Mobile Top Header (<=52px) */}
        <header className="lg:hidden sticky top-0 z-30 h-[52px] w-full max-w-full px-3 sm:px-4 gap-1 bg-white dark:bg-[#15181C] border-b border-[#E7E1D7] dark:border-[#242830] flex items-center justify-between">
          <div className="font-display text-base sm:text-lg font-bold text-[#1E3A5F] dark:text-white whitespace-nowrap truncate min-w-0 flex-1">
            {tr(UI_TEXT.appName, lang)}
          </div>
          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            <button
              onClick={() => setLang(lang === 'hi' ? 'en' : 'hi')}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#1E3A5F] dark:text-[#C59D5F] cursor-pointer"
            >
              {lang === 'hi' ? 'EN' : 'हिं'}
            </button>
            <button
              onClick={() => {
                pushBrowserStep(activeTabRef.current);
                setBellDrawerOpen(true);
              }}
              className="relative p-2 rounded-lg text-[#475060] dark:text-slate-300 cursor-pointer"
              aria-label="Notifications"
              title={lang === 'hi' ? 'सूचनाएं एवं घोषणाएं' : 'Notifications & Announcements'}
            >
              <Bell className="w-5 h-5" />
              {unreadNotificationCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center shadow-sm ring-2 ring-white dark:ring-[#15181C]">
                  {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
                </span>
              )}
            </button>
            <button
              onClick={() => selectTab('settings')}
              className="p-1 rounded-full cursor-pointer"
              aria-label="Profile Settings"
            >
              <UserAvatar name={profile?.fullName} avatarUrl={profile?.avatarUrl} size="xs" />
            </button>
            <button
              onClick={() => {
                pushBrowserStep(activeTabRef.current);
                setDrawerOpen(true);
              }}
              className="p-2 rounded-lg text-[#475060] dark:text-slate-300 cursor-pointer"
              aria-label="Menu"
            >
              <Menu className="w-5 h-5" />
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-6xl min-w-0 mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 pb-24 lg:pb-10 overflow-x-clip">
          {backgroundPushSupported && !dismissedPushBanner && (
            <div
              className={`mb-3 w-fit max-w-full rounded-xl px-2.5 py-1.5 flex flex-nowrap items-center gap-1.5 sm:gap-2 overflow-hidden transition-colors shadow-xs ${
                backgroundPushActive
                  ? 'bg-emerald-700 dark:bg-emerald-600 border border-emerald-800 dark:border-emerald-500 text-white'
                  : 'bg-emerald-50 dark:bg-emerald-950/85 border border-emerald-200 dark:border-emerald-800/80 text-emerald-950 dark:text-emerald-100'
              }`}
            >
              <Bell
                className={`w-3.5 h-3.5 shrink-0 ${
                  backgroundPushActive ? 'text-white' : 'text-emerald-700 dark:text-emerald-300'
                }`}
              />
              <span className="text-[11px] sm:text-xs font-semibold truncate min-w-0">
                {backgroundPushActive
                  ? lang === 'hi'
                    ? 'नोटिफिकेशन चालू है'
                    : 'Notifications On'
                  : isInIframe
                    ? lang === 'hi'
                      ? 'अलग टैब में Allow करें'
                      : 'Allow in Full Tab'
                    : notificationPermission === 'denied'
                      ? lang === 'hi'
                        ? 'सेटिंग से Allow करें'
                        : 'Allow in Settings'
                      : lang === 'hi'
                        ? 'नोटिफिकेशन बंद है'
                        : 'Notifications Off'}
              </span>
              {!backgroundPushActive && isInIframe && (
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2 py-0.5 rounded-md bg-white/85 dark:bg-emerald-900/60 border border-emerald-300 dark:border-emerald-700 text-emerald-950 dark:text-emerald-100 text-[11px] font-semibold hover:bg-white whitespace-nowrap shrink-0"
                >
                  {lang === 'hi' ? 'टैब' : 'Tab'}
                </a>
              )}
              <button
                type="button"
                onClick={() => void (backgroundPushActive ? disableBackgroundPush() : enableBackgroundPush())}
                className={`keep-color px-2.5 py-0.5 rounded-md text-[11px] font-bold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  backgroundPushActive
                    ? 'bg-emerald-800/80 hover:bg-emerald-900 text-white border border-emerald-500/50'
                    : 'bg-emerald-100 hover:bg-emerald-200 dark:bg-emerald-900/80 dark:hover:bg-emerald-800 text-emerald-950 dark:text-emerald-100 border border-emerald-300 dark:border-emerald-700'
                }`}
              >
                {backgroundPushActive
                  ? lang === 'hi'
                    ? 'बंद करें'
                    : 'Turn Off'
                  : notificationPermission === 'denied'
                    ? lang === 'hi'
                      ? 'जांचें'
                      : 'Recheck'
                    : lang === 'hi'
                      ? 'चालू करें'
                      : 'Allow'}
              </button>
              <button
                type="button"
                onClick={() => setDismissedPushBanner(true)}
                aria-label="Dismiss"
                className={`keep-color p-0.5 rounded-md cursor-pointer shrink-0 transition-colors ${
                  backgroundPushActive
                    ? 'text-emerald-100 hover:text-white hover:bg-emerald-800/60'
                    : 'text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <div className="touch-pan-y w-full max-w-full min-w-0 overflow-x-clip">
            <Suspense fallback={<ViewLoader lang={lang} />}>
              {activeTab === 'home' && <HomeView />}
              {activeTab === 'prayer' && <PrayerView />}
              {activeTab === 'bible' && <BibleView />}
              {activeTab === 'geet' && <MasihiGeetView />}
              {activeTab === 'fellowship' && <FellowshipView />}
              {activeTab === 'sermons' && <SermonsView />}
              {activeTab === 'samajseva' && <SamajSevaView />}
              {activeTab === 'chat' && <ChatView />}
              {activeTab === 'giving' && <GivingView />}
              {activeTab === 'events' && <EventsView />}
              {activeTab === 'notifications' && <NotificationsView />}
              {activeTab === 'about' && <AboutMinistryView />}
              {activeTab === 'admin' && isAdmin && <AdminView />}
              {activeTab === 'settings' && <SettingsView />}
            </Suspense>
          </div>
        </main>
      </div>

      {/* Mobile Bottom Scrollable All-Sections Navigation Bar */}
      <nav
        ref={bottomNavRef}
        data-no-swipe="true"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe bg-white dark:bg-[#15181C] border-t border-[#E7E1D7] dark:border-[#242830] flex items-center overflow-x-auto no-scrollbar px-1 gap-0.5"
      >
        {navItems.map((item) => {
          const badgeCount =
            item.id === 'notifications'
              ? unreadNotificationCount
              : item.id === 'chat'
                ? unreadChatCount
                : item.id === 'prayer'
                  ? pendingEmergencyCount
                  : 0;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              data-nav-tab={item.id}
              onClick={() => selectTab(item.id)}
              className={`relative flex flex-col items-center justify-center shrink-0 min-w-[84px] h-15 px-2.5 rounded-xl cursor-pointer ${
                isActive
                  ? 'text-white bg-emerald-700 dark:bg-emerald-600 font-bold shadow-xs'
                  : 'text-emerald-950 dark:text-emerald-100 bg-emerald-50 dark:bg-emerald-950/80 hover:bg-emerald-100 dark:hover:bg-emerald-900'
              }`}
            >
              {item.icon}
              {badgeCount > 0 && (
                <span className="absolute top-1 right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {badgeCount > 99 ? '99+' : badgeCount}
                </span>
              )}
              <span className="text-xs font-bold mt-1 whitespace-nowrap max-w-[84px] truncate">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Mobile Slide-Up Drawer for remaining modules */}
      {drawerOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-black/50 flex items-end" onClick={() => setDrawerOpen(false)}>
          <div
            className="w-full rounded-t-3xl bg-white dark:bg-[#15181C] p-5 space-y-3 max-h-[82vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-[#EFECE6] dark:border-[#23272F]">
              <button
                type="button"
                onClick={() => selectTab('settings')}
                className="flex items-center gap-2.5 text-left cursor-pointer min-w-0"
              >
                <UserAvatar name={profile?.fullName} avatarUrl={profile?.avatarUrl} size="sm" />
                <div className="min-w-0">
                  <div className="font-semibold text-sm truncate">{profile?.fullName}</div>
                  <div className="text-[11px] font-mono text-[#78808E]">{profile?.memberCode} · {lang === 'hi' ? 'फोटो बदलें' : 'Edit Photo'}</div>
                </div>
              </button>
              <button onClick={() => setDrawerOpen(false)} className="p-2 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {navItems.map((item) => {
                const mobileBadge =
                  item.id === 'notifications'
                    ? unreadNotificationCount
                    : item.id === 'chat'
                      ? unreadChatCount
                      : item.id === 'prayer'
                        ? pendingEmergencyCount
                        : 0;
                return (
                  <button
                    key={item.id}
                    onClick={() => selectTab(item.id)}
                    className={`flex items-center justify-between gap-2 p-3 rounded-xl text-sm font-bold text-left cursor-pointer ${
                      activeTab === item.id
                        ? 'bg-emerald-700 text-white'
                        : 'bg-emerald-100 dark:bg-emerald-950 text-emerald-950 dark:text-emerald-100 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-200 dark:hover:bg-emerald-900'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      {item.icon}
                      <span className="truncate font-bold">{item.label}</span>
                    </span>
                    {mobileBadge > 0 && (
                      <span className="px-1.5 py-0.5 min-w-[18px] text-center rounded-full bg-rose-600 text-white text-[10px] font-bold">
                        {mobileBadge > 99 ? '99+' : mobileBadge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  try {
                    window.history.pushState({}, '', '/install');
                  } catch {}
                  setShowInstallView(true);
                }}
                className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer shadow-xs transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>{lang === 'hi' ? 'ऐप इंस्टॉल / डाउनलोड पेज (/install)' : 'Install & Download App (/install)'}</span>
              </button>
              <div className="flex items-center justify-between gap-2">
                <PWAInstallButton lang={lang} compact />
                <button onClick={toggleDarkMode} className="px-3 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs cursor-pointer">
                  {darkMode ? (lang === 'hi' ? 'लाइट' : 'Light') : (lang === 'hi' ? 'डार्क' : 'Dark')}
                </button>
                <button onClick={handleLogout} className="px-3 py-2 rounded-xl bg-red-700 text-white text-xs font-medium cursor-pointer">
                  {tr(UI_TEXT.common.logout, lang)}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Notifications & Announcements 5s Alert Banner, Bell Drawer + Full Detail Modal */}
      <NotificationAlertBanner />
      <NotificationBellDrawer />
      <NotificationDetailModal />

      {/* Active WebRTC Call / Meeting Room */}
      {activeCall && (
        <Suspense fallback={null}>
          <VideoCallRoom />
        </Suspense>
      )}

      {/* Exit App Confirmation Modal on Home Back Press */}
      {exitConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[95] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={handleCancelExit}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#191C20] border border-emerald-200 dark:border-emerald-800 p-6 space-y-4 shadow-2xl text-center"
          >
            <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
              <LogOut className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-[#181B20] dark:text-white">
                {lang === 'hi' ? 'क्या आप पेज से बाहर जाना चाहते हैं?' : 'Do you want to exit?'}
              </h2>
              <p className="text-sm text-[#5B6270] dark:text-slate-300 leading-relaxed">
                {lang === 'hi'
                  ? 'आप होम पेज पर हैं। बाहर जाने के लिए "हाँ" या ऐप में रहने के लिए "नहीं" चुनें।'
                  : 'You are on the Home page. Tap Yes to leave or No to stay in the app.'}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={handleCancelExit}
                className="h-11 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-sm cursor-pointer shadow-xs"
              >
                {lang === 'hi' ? 'नहीं' : 'No'}
              </button>
              <button
                type="button"
                onClick={handleConfirmExit}
                className="h-11 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-sm cursor-pointer shadow-xs"
              >
                {lang === 'hi' ? 'हाँ' : 'Yes'}
              </button>
            </div>
          </div>
        </div>
      )}

      <PWAInstallPopup lang={lang} />
      <OfflineIndicator lang={lang} />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <AppShell />
      </AppProvider>
    </ErrorBoundary>
  );
}
