import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, ensurePermanentAuthPersistence, SUPER_ADMIN_EMAIL, testConnection } from '../lib/firebase';
import {
  initSoundUnlock,
  playCallEndedTone,
  playInChatSoftSound,
  playMessageRingtone,
  playNotificationBell,
  playReminderSplashTone,
  startIncomingCallRingtone,
  stopAllAlertSounds,
  stopReminderSplashTone,
  unlockSoundNow,
} from '../lib/soundAlerts';
import { subscribeGlobalSoundSettings } from '../lib/globalSoundConfig';
import { notifyPrayerAcceptedToRequester } from '../lib/prayerResponseAlert';
import {
  acceptEmergencyPushReminder,
  ensureServerSyncedPushSubscription,
  getNotificationPermission,
  isBackgroundPushSupported,
  isRunningInIframe,
  sendCallInvitePush,
  sendTestBackgroundPush,
  showLocalDeviceNotification,
  stopEmergencyPushReminder,
  subscribeBackgroundPush,
  unsubscribeBackgroundPush,
  type PushTestType,
} from '../lib/backgroundPush';
import {
  getChannelPref,
  loadNotificationChannels,
  resolveChannelIdForCategory,
  syncNotificationChannelsToSW,
} from '../lib/notificationChannels';
import { generateMemberCode, logActivity } from '../lib/utils';
import { realtimeClient } from '../lib/realtime';
import { savePhoneProfileHint } from '../lib/phoneProfileCache';
import type {
  AppLang,
  CallLog,
  Conversation,
  FriendRequest,
  NavTab,
  NotificationItem,
  UserAccount,
  UserRole,
} from '../types/models';

export const CALL_RING_TIMEOUT_MS = 40_000;

export interface ActiveCallSession {
  roomId: string;
  title: string;
  callType: 'audio' | 'video' | 'group_audio' | 'group_video';
  targetUid?: string;
  targetUids?: string[];
  isMeeting?: boolean;
  isOutgoing?: boolean;
  callDocId?: string;
  ringTimeoutMs?: number;
}

export interface IncomingCall {
  roomId: string;
  callType: 'audio' | 'video' | 'group_audio' | 'group_video';
  title?: string;
  fromUid: string;
  fromName: string;
  callDocId?: string;
  timeoutMs?: number;
  expiresAt?: number;
}

export interface LiveChatAlert {
  id: string;
  kind: 'message' | 'friend_request';
  convId?: string;
  fromName: string;
  preview: string;
  count?: number;
  createdAt?: string;
}

export interface NotificationBannerAlert {
  id: string;
  items: NotificationItem[];
}

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
}

interface AppContextValue {
  authReady: boolean;
  profileSynced: boolean;
  firebaseUser: User | null;
  profile: UserAccount | null;
  role: UserRole;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isPastorOrAdmin: boolean;
  lang: AppLang;
  setLang: (lang: AppLang) => void;
  darkMode: boolean;
  toggleDarkMode: () => void;
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  onlineUsers: { uid: string; name: string }[];
  lastSeenMap: Record<string, string>;
  activeCall: ActiveCallSession | null;
  startCall: (session: ActiveCallSession) => void;
  endCall: (finalStatus?: 'ended' | 'missed') => void;
  incomingCall: IncomingCall | null;
  acceptIncomingCall: () => void;
  declineIncomingCall: () => void;
  refreshProfile: () => Promise<void>;
  notify: (text: string, tone?: 'info' | 'success' | 'error') => void;
  handleLogout: () => Promise<void>;
  applyAuthUser: (user: User) => void;
  lockdownEnabled: boolean;
  toggleLockdown: (enabled: boolean) => Promise<void>;
  checkLockdownFresh: () => Promise<void>;
  authInitError: unknown;
  clearAuthInitError: () => void;
  // Notifications & Announcements state + actions
  notifications: NotificationItem[];
  unreadNotificationCount: number;
  alertBanner: NotificationBannerAlert | null;
  dismissAlertBanner: () => void;
  openAlertBannerDetails: () => void;
  bellDrawerOpen: boolean;
  setBellDrawerOpen: (open: boolean) => void;
  popupNotification: NotificationItem | null;
  popupQueue: NotificationItem[];
  popupIndex: number;
  setPopupIndex: (idx: number) => void;
  openNotificationDetail: (item: NotificationItem) => void;
  closeNotificationDetail: () => void;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  acceptEmergencyAlert: (item: NotificationItem) => Promise<void>;
  stopEmergencyReminder: (item: NotificationItem) => Promise<void>;
  stopAllEmergencyReminders: () => Promise<void>;
  pendingEmergencyCount: number;
  deleteNotificationOnly: (item: NotificationItem) => Promise<void>;
  clearReadNotifications: () => Promise<void>;
  // Live user-to-user chat & alerts
  unreadChatCount: number;
  clearUnreadChatCount: () => void;
  clearChatAlertsForConv: (convId: string) => void;
  chatAlerts: LiveChatAlert[];
  dismissChatAlert: (id: string) => void;
  openChatAlert: (alert: LiveChatAlert) => void;
  pendingOpenConvId: string | null;
  setPendingOpenConvId: (convId: string | null) => void;
  activeConvId: string | null;
  setActiveConvId: (convId: string | null) => void;
  // Background Web Push (works even when web app is closed)
  backgroundPushSupported: boolean;
  backgroundPushActive: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  isInIframe: boolean;
  enableBackgroundPush: () => Promise<boolean>;
  disableBackgroundPush: () => Promise<void>;
  testBackgroundPush: (type?: PushTestType) => Promise<void>;
  // Native back navigation helpers for sub-views & modals
  registerBackHandler: (handler: () => boolean) => () => void;
  runTopBackHandler: () => boolean;
  pushBackState: () => void;
  setPushBackStateImpl: (fn: (() => void) | null) => void;
  // Auth token readiness tick + user-to-user chat block system
  authTokenTick: number;
  blockedByMeUids: Set<string>;
  blockedMeUids: Set<string>;
  blockedAnyUids: Set<string>;
  blockUser: (targetUid: string, targetName?: string) => Promise<void>;
  unblockUser: (targetUid: string) => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

function safeGetStorage(store: 'local' | 'session', key: string): string | null {
  try {
    return (store === 'local' ? window.localStorage : window.sessionStorage).getItem(key);
  } catch {
    return null;
  }
}

function safeSetStorage(store: 'local' | 'session', key: string, value: string): void {
  try {
    (store === 'local' ? window.localStorage : window.sessionStorage).setItem(key, value);
  } catch {
    // ignore storage quota/sandbox errors
  }
}

function safeRemoveStorage(store: 'local' | 'session', key: string): void {
  try {
    (store === 'local' ? window.localStorage : window.sessionStorage).removeItem(key);
  } catch {
    // ignore
  }
}

export interface PersistedSessionData {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  role: UserRole;
  account: UserAccount;
  savedAt: number;
}

function getStoredPermanentSession(): PersistedSessionData | null {
  try {
    const raw =
      safeGetStorage('local', 'semariya_permanent_session') ||
      safeGetStorage('session', 'semariya_permanent_session');
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data && typeof data.uid === 'string' && data.uid.length > 0 && data.account) {
      return data as PersistedSessionData;
    }
  } catch {}
  return null;
}

function setStoredPermanentSession(data: PersistedSessionData): void {
  try {
    const raw = JSON.stringify(data);
    safeSetStorage('local', 'semariya_permanent_session', raw);
    safeSetStorage('session', 'semariya_permanent_session', raw);
    if (data.account) {
      safeSetStorage('local', `semariya_profile_${data.uid}`, JSON.stringify(data.account));
    }
  } catch {}
}

function removeStoredPermanentSession(uid?: string): void {
  safeRemoveStorage('local', 'semariya_permanent_session');
  safeRemoveStorage('session', 'semariya_permanent_session');
  if (uid) {
    safeRemoveStorage('local', `semariya_profile_${uid}`);
  }
}

function createCachedUserProxy(session: PersistedSessionData): User {
  const isSuperAdmin =
    session.email?.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase() || session.role === 'super_admin';
  return {
    uid: session.uid,
    email: session.email,
    displayName: session.displayName || session.account?.fullName || 'Member',
    photoURL: session.photoURL || session.account?.avatarUrl || null,
    emailVerified: true,
    isAnonymous: false,
    phoneNumber: session.account?.mobile || null,
    tenantId: null,
    providerData: isSuperAdmin
      ? [
          {
            providerId: 'google.com',
            uid: session.uid,
            displayName: session.displayName || session.account?.fullName || 'Admin',
            email: session.email || SUPER_ADMIN_EMAIL,
            phoneNumber: null,
            photoURL: session.photoURL || null,
          },
        ]
      : [],
    metadata: {
      creationTime: session.account?.createdAt || new Date().toISOString(),
      lastSignInTime: new Date(session.savedAt || Date.now()).toISOString(),
    },
    refreshToken: '',
    async getIdToken(forceRefresh?: boolean): Promise<string> {
      if (auth.currentUser) {
        return auth.currentUser.getIdToken(forceRefresh);
      }
      return '';
    },
    async getIdTokenResult(forceRefresh?: boolean) {
      if (auth.currentUser) {
        return auth.currentUser.getIdTokenResult(forceRefresh);
      }
      return {
        token: '',
        authTime: new Date(session.savedAt || Date.now()).toISOString(),
        issuedAtTime: new Date(session.savedAt || Date.now()).toISOString(),
        expirationTime: new Date((session.savedAt || Date.now()) + 3600000).toISOString(),
        signInProvider: isSuperAdmin ? 'google.com' : 'password',
        signInSecondFactor: null,
        claims: {
          email: session.email,
          email_verified: true,
          role: session.role,
        },
      } as any;
    },
    async reload(): Promise<void> {
      if (auth.currentUser) {
        await auth.currentUser.reload().catch(() => {});
      }
    },
    async delete(): Promise<void> {
      if (auth.currentUser) {
        await auth.currentUser.delete();
      }
    },
    toJSON(): object {
      return {
        uid: session.uid,
        email: session.email,
        displayName: session.displayName,
      };
    },
  } as unknown as User;
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialSavedSessionRef = useRef<PersistedSessionData | null>(null);
  if (!initialSavedSessionRef.current) {
    initialSavedSessionRef.current = getStoredPermanentSession();
  }
  const initialSession = initialSavedSessionRef.current;

  const [authReady, setAuthReady] = useState(() => Boolean(initialSession));
  const [profileSynced, setProfileSynced] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => {
    if (initialSession) {
      return createCachedUserProxy(initialSession);
    }
    return null;
  });
  const [profile, setProfile] = useState<UserAccount | null>(() => initialSession?.account || null);
  const [role, setRole] = useState<UserRole>(() => initialSession?.role || 'member');
  const [lang, setLangState] = useState<AppLang>(() => {
    if (initialSession?.account?.preferredLang === 'en' || initialSession?.account?.preferredLang === 'hi') {
      return initialSession.account.preferredLang;
    }
    const saved = safeGetStorage('local', 'semariya_lang');
    return saved === 'en' ? 'en' : 'hi';
  });
  const langRef = React.useRef<AppLang>(lang);
  langRef.current = lang;
  const [darkMode, setDarkMode] = useState<boolean>(() => safeGetStorage('local', 'semariya_theme') === 'dark');
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [onlineUsers, setOnlineUsers] = useState<{ uid: string; name: string }[]>([]);
  const [lastSeenMap, setLastSeenMap] = useState<Record<string, string>>({});
  const lastSeenWriteRef = useRef<number>(0);
  const [authTokenTick, setAuthTokenTick] = useState(0);
  const [blockedByMeUids, setBlockedByMeUids] = useState<Set<string>>(() => new Set());
  const [blockedMeUids, setBlockedMeUids] = useState<Set<string>>(() => new Set());
  const blockedAnyUids = React.useMemo(() => {
    const combined = new Set<string>();
    blockedByMeUids.forEach((id) => combined.add(id));
    blockedMeUids.forEach((id) => combined.add(id));
    return combined;
  }, [blockedByMeUids, blockedMeUids]);
  const blockedAnyUidsRef = useRef<Set<string>>(blockedAnyUids);
  blockedAnyUidsRef.current = blockedAnyUids;
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);
  const [ringSoundBlocked, setRingSoundBlocked] = useState(false);
  const incomingCallRef = useRef<IncomingCall | null>(null);
  incomingCallRef.current = incomingCall;
  const incomingRingStopRef = useRef<(() => void) | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [authInitError, setAuthInitError] = useState<unknown>(null);
  const [lockdownEnabled, setLockdownEnabled] = useState<boolean>(
    () => safeGetStorage('local', 'semariya_lockdown_enabled') === '1',
  );
  const authRunIdRef = useRef(0);
  const clearAuthInitError = useCallback(() => setAuthInitError(null), []);
  const backHandlersRef = useRef<Array<() => boolean>>([]);
  const pushBackStateImplRef = useRef<(() => void) | null>(null);

  const registerBackHandler = useCallback((handler: () => boolean) => {
    backHandlersRef.current.push(handler);
    return () => {
      backHandlersRef.current = backHandlersRef.current.filter((h) => h !== handler);
    };
  }, []);

  const runTopBackHandler = useCallback(() => {
    for (let i = backHandlersRef.current.length - 1; i >= 0; i -= 1) {
      const fn = backHandlersRef.current[i];
      try {
        if (fn()) return true;
      } catch {
        // ignore handler error and continue checking remaining stack
      }
    }
    return false;
  }, []);

  const pushBackState = useCallback(() => {
    try {
      pushBackStateImplRef.current?.();
    } catch {
      // ignore
    }
  }, []);

  const setPushBackStateImpl = useCallback((fn: (() => void) | null) => {
    pushBackStateImplRef.current = fn;
  }, []);

  // Notifications & Alerts state
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [alertBanner, setAlertBanner] = useState<NotificationBannerAlert | null>(null);
  const [bellDrawerOpen, setBellDrawerOpen] = useState(false);
  const [popupQueue, setPopupQueue] = useState<NotificationItem[]>([]);
  const [popupIndex, setPopupIndex] = useState(0);
  const seenPopupIdsRef = useRef<Set<string>>(new Set());

  // Live Chat Alerts & Active Conversation tracking (persisted per user so closed-app alerts never vanish)
  const [chatAlerts, setChatAlerts] = useState<LiveChatAlert[]>([]);
  const [pendingOpenConvId, setPendingOpenConvId] = useState<string | null>(null);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [liveChatAlert, setLiveChatAlert] = useState<LiveChatAlert | null>(null);
  const [backgroundPushActive, setBackgroundPushActive] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission(),
  );
  const backgroundPushSupported = isBackgroundPushSupported();
  const isInIframe = isRunningInIframe();
  const backgroundPushActiveRef = useRef(false);
  backgroundPushActiveRef.current = backgroundPushActive;
  const activeTabRef = useRef<NavTab>(activeTab);
  activeTabRef.current = activeTab;
  const activeConvIdRef = useRef<string | null>(activeConvId);
  activeConvIdRef.current = activeConvId;
  const activeCallRef = useRef<ActiveCallSession | null>(activeCall);
  activeCallRef.current = activeCall;
  const currentUserUidRef = useRef<string>(firebaseUser?.uid || '');
  currentUserUidRef.current = firebaseUser?.uid || '';
  const currentUserNameRef = useRef<string>(profile?.fullName || firebaseUser?.displayName || 'Member');
  currentUserNameRef.current = profile?.fullName || firebaseUser?.displayName || 'Member';
  const handledCallRoomsRef = useRef<Set<string>>(new Set());
  const acceptedEmergencyIdsRef = useRef<Set<string>>(new Set());
  const stoppedEmergencyIdsRef = useRef<Set<string>>(new Set());
  const [acceptedEmergencyTick, setAcceptedEmergencyTick] = useState(0);
  const [emergencyBannerPulse, setEmergencyBannerPulse] = useState(0);
  const [emergencyBannerIdx, setEmergencyBannerIdx] = useState(0);
  const [pendingAcceptEmergencyId, setPendingAcceptEmergencyId] = useState<string | null>(null);
  const [pendingOpenNotifId, setPendingOpenNotifId] = useState<string | null>(null);
  const chatDedupRef = useRef<Map<string, number>>(new Map());
  const sessionStartedMsRef = useRef<number>(Date.now());
  const chatAlertsHydratedUidRef = useRef<string | null>(null);

  const unreadChatCount = React.useMemo(
    () => chatAlerts.reduce((sum, a) => sum + (a.count || 1), 0),
    [chatAlerts],
  );

  // Hydrate persisted chatAlerts when user logs in or refreshes
  useEffect(() => {
    const curUid = firebaseUser?.uid || null;
    if (!curUid) {
      chatAlertsHydratedUidRef.current = null;
      setChatAlerts([]);
      return;
    }
    if (chatAlertsHydratedUidRef.current === curUid) return;
    chatAlertsHydratedUidRef.current = curUid;
    const raw = safeGetStorage('local', `semariya_chat_alerts_${curUid}`);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as LiveChatAlert[];
        if (Array.isArray(parsed)) {
          setChatAlerts(parsed.slice(0, 25));
        }
      } catch {
        // ignore corrupt stored alerts
      }
    }
  }, [firebaseUser?.uid]);

  // Keep chatAlerts persisted cleanly in localStorage per user
  useEffect(() => {
    const curUid = firebaseUser?.uid || null;
    if (!curUid || chatAlertsHydratedUidRef.current !== curUid) return;
    safeSetStorage('local', `semariya_chat_alerts_${curUid}`, JSON.stringify(chatAlerts.slice(0, 25)));
  }, [chatAlerts, firebaseUser?.uid]);

  const clearUnreadChatCount = useCallback(() => {
    setChatAlerts([]);
  }, []);

  const clearChatAlertsForConv = useCallback((convId: string) => {
    if (!convId) return;
    setChatAlerts((prev) => prev.filter((a) => a.convId !== convId));
  }, []);

  const dismissChatAlert = useCallback((id: string) => {
    setChatAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const openChatAlert = useCallback((alert: LiveChatAlert) => {
    if (alert.convId) {
      setPendingOpenConvId(alert.convId);
    }
    setLiveChatAlert(null);
    setChatAlerts((prev) => prev.filter((a) => a.id !== alert.id && (!alert.convId || a.convId !== alert.convId)));
    setBellDrawerOpen(false);
    setActiveTab('chat');
  }, []);

  useEffect(() => {
    if (activeTab === 'chat' && activeConvId) {
      setChatAlerts((prev) => prev.filter((a) => a.convId !== activeConvId));
    }
  }, [activeTab, activeConvId]);

  const notify = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    safeSetStorage('local', 'semariya_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री' : 'Semariya Church Ministry';
    safeSetStorage('local', 'semariya_lang', lang);
  }, [lang]);

  // Unlock Web Audio context on first interaction so notification/message/call alert rings play reliably
  useEffect(() => {
    return initSoundUnlock();
  }, []);

  // Keep Admin-selected global ringtones & tones synced live for every user
  useEffect(() => {
    return subscribeGlobalSoundSettings();
  }, []);

  const getResolvedUserEmail = useCallback((user: User | null): string => {
    if (!user) return '';
    const direct = (user.email || '').trim().toLowerCase();
    if (direct) return direct;
    const prov = user.providerData?.find((p) => p?.email)?.email || '';
    return prov.trim().toLowerCase();
  }, []);

  const isSuperAdminUser = useCallback(
    (user: User | null): boolean => {
      if (!user) return false;
      const email = getResolvedUserEmail(user);
      if (email !== SUPER_ADMIN_EMAIL.toLowerCase()) return false;
      const isGoogleProvider = user.providerData?.some((p) => p?.providerId === 'google.com');
      return Boolean(user.emailVerified) || Boolean(isGoogleProvider);
    },
    [getResolvedUserEmail],
  );

  const buildImmediateProfile = useCallback((user: User): { account: UserAccount; role: UserRole } => {
    const now = new Date().toISOString();
    const isBootstrapAdmin = isSuperAdminUser(user);
    const defaultRole: UserRole = isBootstrapAdmin ? 'super_admin' : 'member';
    const cachedRaw = safeGetStorage('local', `semariya_profile_${user.uid}`);
    if (cachedRaw) {
      try {
        const cached = JSON.parse(cachedRaw) as UserAccount;
        if (cached && cached.uid === user.uid) {
          const cachedRole: UserRole = isBootstrapAdmin ? 'super_admin' : cached.role || 'member';
          return { account: { ...cached, role: cachedRole }, role: cachedRole };
        }
      } catch {
        // ignore corrupted cache
      }
    }
    const safeAvatarUrl =
      user.photoURL && /^https?:\/\//i.test(user.photoURL) && user.photoURL.length <= 500
        ? user.photoURL
        : '';
    const safeEmail = (user.email || '').trim().slice(0, 180);
    const memberEmail = safeEmail.length >= 3 ? safeEmail : `${user.uid.slice(0, 12)}@member.local`;
    let pendingReg: { fullName?: string; address?: string; mobile?: string } = {};
    const pendingRaw =
      safeGetStorage('session', 'semariya_pending_reg') ||
      safeGetStorage('local', 'semariya_pending_reg');
    if (pendingRaw) {
      try {
        pendingReg = JSON.parse(pendingRaw);
      } catch {
        // ignore
      }
    }
    const emailNameFallback = safeEmail ? safeEmail.split('@')[0]?.trim() : '';
    const safeFullName = (
      pendingReg.fullName?.trim() ||
      user.displayName?.trim() ||
      emailNameFallback ||
      'Member'
    ).slice(0, 120);
    const safeMobile = (pendingReg.mobile?.trim() || user.phoneNumber?.trim() || '').slice(0, 25);
    const safeAddress = (pendingReg.address?.trim() || '').slice(0, 300);
    return {
      role: defaultRole,
      account: {
        uid: user.uid,
        memberCode: generateMemberCode(user.uid),
        fullName: safeFullName,
        address: safeAddress,
        mobile: safeMobile,
        email: memberEmail,
        role: defaultRole,
        status: 'active',
        preferredLang: langRef.current,
        avatarUrl: safeAvatarUrl,
        onlineVisibility: true,
        deletionRequested: false,
        createdAt: now,
        updatedAt: now,
      },
    };
  }, [isSuperAdminUser]);

  const ensureAndLoadProfile = useCallback(async (user: User, runId?: number) => {
    const isStale = () => runId !== undefined && runId !== authRunIdRef.current;
    const now = new Date().toISOString();
    const isBootstrapAdmin = isSuperAdminUser(user);
    const memberRef = doc(db, 'users', user.uid);
    const publicRef = doc(db, 'publicProfiles', user.uid);
    const roleRef = doc(db, 'userRoles', user.uid);

    // Fetch role, private profile, and public profile concurrently for much faster startup sync
    const [roleSnapRes, userSnapRes, pubSnapRes] = await Promise.all([
      getDoc(roleRef).catch((err) => {
        console.warn('Role sync skipped:', err);
        return null;
      }),
      getDoc(memberRef).catch((err) => ({ __error: err as unknown })),
      getDoc(publicRef).catch((err) => {
        console.warn('Public profile read skipped:', err);
        return null;
      }),
    ]);

    let effectiveRole: UserRole = isBootstrapAdmin ? 'super_admin' : 'member';
    try {
      if (roleSnapRes && roleSnapRes.exists()) {
        const data = roleSnapRes.data();
        if (data.role === 'super_admin' || data.role === 'admin' || data.role === 'pastor' || data.role === 'member') {
          effectiveRole = isBootstrapAdmin ? 'super_admin' : data.role;
        }
      } else if (roleSnapRes && isBootstrapAdmin) {
        await setDoc(roleRef, {
          uid: user.uid,
          role: 'super_admin',
          assignedBy: user.uid,
          updatedAt: now,
        });
      }
    } catch (err) {
      console.warn('Role bootstrap skipped:', err);
    }

    const safeAvatarUrl =
      user.photoURL && /^https?:\/\//i.test(user.photoURL) && user.photoURL.length <= 500
        ? user.photoURL
        : '';
    const safeEmail = (user.email || '').trim().slice(0, 180);
    const memberEmail = safeEmail.length >= 3 ? safeEmail : `${user.uid.slice(0, 12)}@member.local`;

    let account: UserAccount | null = null;
    let isNewMember = false;
    const consumePendingReg = (): { fullName?: string; address?: string; mobile?: string } => {
      const pendingRegRaw =
        safeGetStorage('session', 'semariya_pending_reg') ||
        safeGetStorage('local', 'semariya_pending_reg');
      let parsed: { fullName?: string; address?: string; mobile?: string } = {};
      if (pendingRegRaw) {
        try {
          parsed = JSON.parse(pendingRegRaw);
        } catch {
          // ignore
        }
        safeRemoveStorage('session', 'semariya_pending_reg');
        safeRemoveStorage('local', 'semariya_pending_reg');
      }
      return parsed;
    };

    const createNewUserAccount = async (): Promise<UserAccount> => {
      const pendingReg = consumePendingReg();
      const memberCode = generateMemberCode(user.uid);
      const emailNameFallback = safeEmail ? safeEmail.split('@')[0]?.trim() : '';
      const safeFullName = (
        pendingReg.fullName?.trim() ||
        user.displayName?.trim() ||
        emailNameFallback ||
        'Member'
      ).slice(0, 120);
      const newAccount: UserAccount = {
        uid: user.uid,
        memberCode,
        fullName: safeFullName,
        address: (pendingReg.address || '').trim().slice(0, 300),
        mobile: (pendingReg.mobile || user.phoneNumber || '').trim().slice(0, 25),
        email: memberEmail,
        role: isBootstrapAdmin ? 'super_admin' : 'member',
        status: 'active',
        preferredLang: langRef.current,
        avatarUrl: safeAvatarUrl,
        onlineVisibility: true,
        deletionRequested: false,
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(memberRef, newAccount);
      return newAccount;
    };

    try {
      if (userSnapRes && '__error' in userSnapRes) {
        throw userSnapRes.__error;
      }
      if (userSnapRes && userSnapRes.exists()) {
        account = userSnapRes.data() as UserAccount;
        const pendingReg = consumePendingReg();
        const patch: Partial<UserAccount> = {};
        if (
          pendingReg.fullName?.trim() &&
          (!account.fullName?.trim() || account.fullName.trim().toLowerCase() === 'member')
        ) {
          patch.fullName = pendingReg.fullName.trim().slice(0, 120);
        }
        const fallbackMobile = (pendingReg.mobile?.trim() || user.phoneNumber?.trim() || '').slice(0, 25);
        if (fallbackMobile && !account.mobile?.trim()) {
          patch.mobile = fallbackMobile;
        }
        if (pendingReg.address?.trim() && !account.address?.trim()) {
          patch.address = pendingReg.address.trim().slice(0, 300);
        }
        if (Object.keys(patch).length > 0) {
          account = { ...account, ...patch, updatedAt: now };
          void updateDoc(memberRef, { ...patch, updatedAt: now }).catch(() => {});
          if (patch.fullName && pubSnapRes?.exists()) {
            void updateDoc(publicRef, { fullName: patch.fullName, updatedAt: now }).catch(() => {});
          }
        }
      } else {
        account = await createNewUserAccount();
        isNewMember = true;
      }
    } catch (firstErr) {
      const firstCode = (firstErr as { code?: string })?.code || '';
      const firstRaw = firstErr instanceof Error ? firstErr.message : String(firstErr);
      let finalErr: unknown = firstErr;
      let recovered = false;

      if (firstCode === 'unavailable' || firstRaw.toLowerCase().includes('offline')) {
        await new Promise((r) => window.setTimeout(r, 1200));
        try {
          const retrySnap = await getDoc(memberRef);
          if (retrySnap.exists()) {
            account = retrySnap.data() as UserAccount;
          } else {
            account = await createNewUserAccount();
            isNewMember = true;
          }
          recovered = true;
        } catch (retryErr) {
          finalErr = retryErr;
        }
      }

      if (!recovered) {
        console.error('Profile load/bootstrap error:', finalErr);
        const code = (finalErr as { code?: string })?.code || '';
        const raw = finalErr instanceof Error ? finalErr.message : String(finalErr);
        if (code === 'permission-denied' || raw.includes('permission-denied')) {
          notify(
            langRef.current === 'hi'
              ? 'डेटाबेस अनुमति त्रुटि — कृपया दोबारा लॉग इन करें या एडमिन से संपर्क करें।'
              : 'Database permission error — please sign out and sign in again.',
            'error',
          );
        } else if (code === 'unavailable' || raw.toLowerCase().includes('offline')) {
          notify(
            langRef.current === 'hi'
              ? 'डेटाबेस से कनेक्ट नहीं हो सका। कृपया इंटरनेट जांचकर पेज रिफ्रेश करें।'
              : 'Could not reach the database. Please check your internet connection and refresh.',
            'error',
          );
        }
      }
    }

    if (account) {
      if (isBootstrapAdmin && account.role !== 'super_admin') {
        account = { ...account, role: 'super_admin', updatedAt: now };
        void updateDoc(memberRef, { role: 'super_admin', updatedAt: now }).catch(() => {});
      }
      try {
        if (!pubSnapRes || !pubSnapRes.exists()) {
          await setDoc(publicRef, {
            uid: user.uid,
            memberCode: account.memberCode || generateMemberCode(user.uid),
            fullName: (account.fullName?.trim() || user.displayName?.trim() || 'Member').slice(0, 120),
            role: isBootstrapAdmin ? 'super_admin' : 'member',
            status: account.status || 'active',
            avatarUrl: account.avatarUrl || safeAvatarUrl,
            bio: '',
            onlineVisibility: account.onlineVisibility !== false,
            createdAt: account.createdAt || now,
            updatedAt: now,
          });
        } else {
          const pubData = pubSnapRes.data();
          if (!account.avatarUrl && typeof pubData.avatarUrl === 'string' && pubData.avatarUrl) {
            account = { ...account, avatarUrl: pubData.avatarUrl };
          }
          if (isBootstrapAdmin && pubData.role !== 'super_admin') {
            void updateDoc(publicRef, { role: 'super_admin', updatedAt: now }).catch(() => {});
          }
        }
      } catch (err) {
        console.warn('Public profile sync skipped:', err);
      }

      if (isNewMember) {
        await logActivity({
          actorId: user.uid,
          actorName: account.fullName,
          action: 'REGISTER',
          entityType: 'users',
          entityId: user.uid,
          summary: `New member registered (${account.memberCode})`,
        });
      }
    }

    if (isStale()) return;

    setRole(effectiveRole);
    if (account) {
      const mergedAccount: UserAccount = { ...account, role: effectiveRole };
      setProfile(mergedAccount);
      safeSetStorage('local', `semariya_profile_${user.uid}`, JSON.stringify(mergedAccount));
      savePhoneProfileHint({
        mobile: mergedAccount.mobile || user.phoneNumber,
        fullName: mergedAccount.fullName,
        address: mergedAccount.address,
      });
      setStoredPermanentSession({
        uid: user.uid,
        email: user.email || mergedAccount.email || null,
        displayName: user.displayName || mergedAccount.fullName || 'Member',
        photoURL: user.photoURL || mergedAccount.avatarUrl || null,
        role: effectiveRole,
        account: mergedAccount,
        savedAt: Date.now(),
      });
      if (account.preferredLang === 'hi' || account.preferredLang === 'en') {
        setLangState(account.preferredLang);
      }
      realtimeClient.connect(user.uid, mergedAccount.fullName, mergedAccount.onlineVisibility !== false);
    } else {
      const immediate = buildImmediateProfile(user);
      const mergedAccount: UserAccount = { ...immediate.account, role: effectiveRole };
      setProfile(mergedAccount);
      setStoredPermanentSession({
        uid: user.uid,
        email: user.email || immediate.account.email || null,
        displayName: user.displayName || immediate.account.fullName || 'Member',
        photoURL: user.photoURL || immediate.account.avatarUrl || null,
        role: effectiveRole,
        account: mergedAccount,
        savedAt: Date.now(),
      });
      realtimeClient.connect(user.uid, immediate.account.fullName, true);
    }
    setProfileSynced(true);
  }, [buildImmediateProfile, isSuperAdminUser, notify]);

  const applyAuthUser = useCallback(
    (user: User) => {
      const runId = ++authRunIdRef.current;
      setAuthInitError(null);
      const immediate = buildImmediateProfile(user);
      setFirebaseUser(user);
      setRole(immediate.role);
      setProfile(immediate.account);
      if (immediate.account.preferredLang === 'hi' || immediate.account.preferredLang === 'en') {
        setLangState(immediate.account.preferredLang);
      }
      setAuthReady(true);
      setStoredPermanentSession({
        uid: user.uid,
        email: user.email || immediate.account.email || null,
        displayName: user.displayName || immediate.account.fullName || 'Member',
        photoURL: user.photoURL || immediate.account.avatarUrl || null,
        role: immediate.role,
        account: immediate.account,
        savedAt: Date.now(),
      });
      void ensureAndLoadProfile(user, runId);
      void testConnection();
    },
    [buildImmediateProfile, ensureAndLoadProfile],
  );

  useEffect(() => {
    let active = true;

    // Clear any stale legacy redirect marker so login never flashes an old error
    safeRemoveStorage('session', 'semariya_redirect_pending');
    safeRemoveStorage('local', 'semariya_redirect_pending');

    const markSignedOut = () => {
      // If a permanent session exists in local storage, keep user logged in across refreshes!
      // They are only signed out when they explicitly click logout.
      const saved = getStoredPermanentSession();
      if (saved) {
        setAuthReady(true);
        return;
      }
      ++authRunIdRef.current;
      setFirebaseUser(null);
      setProfile(null);
      setRole('member');
      setBlockedByMeUids(new Set());
      setBlockedMeUids(new Set());
      setProfileSynced(false);
      realtimeClient.disconnect();
      setAuthReady(true);
    };

    const unsub = onAuthStateChanged(
      auth,
      (user) => {
        if (!active) return;
        if (user) {
          setAuthTokenTick((n) => n + 1);
          applyAuthUser(user);
        } else {
          markSignedOut();
        }
      },
      (err) => {
        console.warn('Auth state observation warning:', err);
        if (!active) return;
        markSignedOut();
      },
    );

    if (typeof auth.authStateReady === 'function') {
      void auth
        .authStateReady()
        .then(() => {
          if (!active) return;
          if (auth.currentUser) {
            if (currentUserUidRef.current !== auth.currentUser.uid) {
              applyAuthUser(auth.currentUser);
            }
          } else {
            markSignedOut();
          }
        })
        .catch(() => {
          if (!active) return;
          markSignedOut();
        });
    }

    return () => {
      active = false;
      unsub();
    };
  }, [applyAuthUser]);

  const persistSeenPopupId = useCallback((uid: string, id: string) => {
    seenPopupIdsRef.current.add(id);
    const list = Array.from(seenPopupIdsRef.current).slice(-150);
    safeSetStorage('local', `semariya_seen_popups_${uid}`, JSON.stringify(list));
  }, []);

  const triggerChatAlert = useCallback(
    (params: { kind: 'message' | 'friend_request'; convId?: string; fromName: string; preview: string; dedupKey: string }) => {
      const nowMs = Date.now();
      const prevMs = chatDedupRef.current.get(params.dedupKey);
      if (prevMs && nowMs - prevMs < 4000) return;
      chatDedupRef.current.set(params.dedupKey, nowMs);
      if (chatDedupRef.current.size > 80) {
        const firstKey = chatDedupRef.current.keys().next().value;
        if (firstKey) chatDedupRef.current.delete(firstKey);
      }

      const chPref = getChannelPref(params.kind === 'friend_request' ? 'fellowship' : 'messages');
      if (!chPref.enabled) return;

      const createdAtIso = new Date(nowMs).toISOString();
      const alertId = `${nowMs}-${Math.random().toString(36).slice(2, 6)}`;
      const entry: LiveChatAlert = {
        id: alertId,
        kind: params.kind,
        convId: params.convId,
        fromName: params.fromName,
        preview: params.preview,
        count: 1,
        createdAt: createdAtIso,
      };
      setChatAlerts((prev) => {
        const matchIdx = params.convId
          ? prev.findIndex((a) => a.kind === params.kind && a.convId === params.convId)
          : -1;
        if (matchIdx >= 0) {
          const existing = prev[matchIdx];
          const updated: LiveChatAlert = {
            ...entry,
            id: existing.id,
            count: (existing.count || 1) + 1,
          };
          return [updated, ...prev.filter((_, i) => i !== matchIdx)].slice(0, 25);
        }
        return [entry, ...prev].slice(0, 25);
      });

      if (chPref.ringtone) playMessageRingtone();
      if (chPref.banner) {
        setLiveChatAlert(entry);
      }

      if (document.visibilityState === 'hidden') {
        const isHi = langRef.current === 'hi';
        void showLocalDeviceNotification({
          title:
            params.kind === 'friend_request'
              ? isHi
                ? 'सेमरिया चर्च — नया मित्र अनुरोध'
                : 'Semariya Church — New Mitra Request'
              : isHi
                ? `नया संदेश — ${params.fromName}`
                : `New Message — ${params.fromName}`,
          body: params.preview,
          tag: params.convId ? `msg-${params.convId}` : `fr-${params.fromName}`,
          url: params.convId ? `/?openTab=chat&convId=${encodeURIComponent(params.convId)}` : '/?openTab=chat',
          requireInteraction: chPref.banner,
          vibrate: chPref.vibrate ? [220, 100, 220] : undefined,
        });
      }
    },
    [],
  );

  // Show new message / Mitra request pop-up for 5 seconds, then keep in Notification Bell & Chat badges
  useEffect(() => {
    if (!liveChatAlert) return;
    const t = window.setTimeout(() => {
      setLiveChatAlert((prev) => (prev?.id === liveChatAlert.id ? null : prev));
    }, 5000);
    return () => window.clearTimeout(t);
  }, [liveChatAlert]);

  // Show incoming notification alert banner for 5 seconds, then move silently to unread Bell badge count
  useEffect(() => {
    if (!alertBanner) return;
    const t = window.setTimeout(() => {
      setAlertBanner((prev) => (prev?.id === alertBanner.id ? null : prev));
    }, 5000);
    return () => window.clearTimeout(t);
  }, [alertBanner]);

  useEffect(() => {
    const unsub = realtimeClient.subscribe((msg) => {
      const type = String(msg.type || '');
      if (type === 'presence:update' && Array.isArray(msg.onlineUsers)) {
        setOnlineUsers(msg.onlineUsers as { uid: string; name: string }[]);
        if (msg.lastSeenMap && typeof msg.lastSeenMap === 'object') {
          setLastSeenMap((prev) => ({
            ...prev,
            ...(msg.lastSeenMap as Record<string, string>),
          }));
        }
      }
      if (type === 'call:incoming') {
        const roomId = String(msg.roomId || '');
        const callerUid = String(msg.fromUid || '');
        if (!roomId || handledCallRoomsRef.current.has(roomId)) return;
        if (callerUid && blockedAnyUidsRef.current.has(callerUid)) return;
        const rawType = String(msg.callType || 'audio');
        const callType: IncomingCall['callType'] =
          rawType === 'video' || rawType === 'group_audio' || rawType === 'group_video' ? rawType : 'audio';
        const timeoutMs =
          typeof msg.timeoutMs === 'number' && msg.timeoutMs > 0 ? msg.timeoutMs : CALL_RING_TIMEOUT_MS;
        const expiresAt =
          typeof msg.expiresAt === 'number' && msg.expiresAt > Date.now()
            ? msg.expiresAt
            : Date.now() + timeoutMs;
        const callPref = getChannelPref('calls');
        if (!callPref.enabled) return;
        setIncomingCall((prev) => ({
          roomId,
          callType,
          title: typeof msg.title === 'string' && msg.title.trim() ? msg.title.trim() : prev?.roomId === roomId ? prev.title : undefined,
          fromUid: String(msg.fromUid || ''),
          fromName: String(msg.fromName || 'Member'),
          callDocId: prev?.roomId === roomId ? prev.callDocId : undefined,
          timeoutMs,
          expiresAt,
        }));
        if (document.visibilityState === 'hidden') {
          const isHi = langRef.current === 'hi';
          void showLocalDeviceNotification({
            title: isHi ? 'सेमरिया चर्च मिनिस्ट्री — कॉल आ रही है' : 'Semariya Church Ministry — Incoming Call',
            body: isHi
              ? `${String(msg.fromName || 'सदस्य')} कॉल कर रहे हैं...`
              : `${String(msg.fromName || 'Member')} is calling (${callType})...`,
            tag: `call-${roomId}`,
            requireInteraction: callPref.banner,
            url: `/?answerCall=${encodeURIComponent(roomId)}&callType=${encodeURIComponent(callType)}&fromUid=${encodeURIComponent(String(msg.fromUid || ''))}&fromName=${encodeURIComponent(String(msg.fromName || 'Member'))}`,
            vibrate: callPref.vibrate ? [500, 200, 500, 200, 500] : undefined,
          });
        }
      }
      if (type === 'call:end' || type === 'call:decline' || type === 'call:timeout') {
        const roomId = String(msg.roomId || '');
        if (!roomId) return;
        handledCallRoomsRef.current.add(roomId);
        setIncomingCall((prev) => (prev?.roomId === roomId ? null : prev));

        const currentActive = activeCallRef.current;
        if (currentActive?.roomId === roomId) {
          const isSingleCall = !currentActive.isMeeting && !currentActive.targetUids?.length;
          if (type === 'call:timeout' || type === 'call:decline' || isSingleCall) {
            if (currentActive.callDocId) {
              updateDoc(doc(db, 'calls', currentActive.callDocId), {
                status: type === 'call:end' ? 'ended' : 'missed',
              }).catch(() => {});
            }
            playCallEndedTone();
            const isHi = langRef.current === 'hi';
            notify(
              type === 'call:timeout'
                ? isHi ? 'उत्तर नहीं मिला — कॉल समाप्त हो गई।' : 'No answer — call ended.'
                : type === 'call:decline'
                  ? isHi ? 'कॉल अस्वीकार कर दी गई।' : 'Call was declined.'
                  : isHi ? 'कॉल समाप्त हो गई।' : 'Call ended.',
              'info',
            );
            setActiveCall(null);
          }
        }
      }
      if (type === 'chat:new-message' && msg.fromName) {
        const myUid = currentUserUidRef.current;
        if (!myUid) return;
        const convId = String(msg.convId || '');
        const fromUid = String(msg.fromUid || '');
        if (fromUid && (fromUid === myUid || blockedAnyUidsRef.current.has(fromUid))) return;
        if (typeof msg.recipientUid === 'string' && msg.recipientUid && msg.recipientUid !== myUid) return;
        if (Array.isArray(msg.targetUids) && msg.targetUids.length > 0 && !msg.targetUids.includes(myUid)) return;
        const isViewingThisChat =
          typeof document !== 'undefined' &&
          document.visibilityState !== 'hidden' &&
          activeTabRef.current === 'chat' &&
          activeConvIdRef.current === convId;
        if (isViewingThisChat) {
          playInChatSoftSound();
          return;
        }
        const fromName = String(msg.fromName).trim();
        const preview = String(msg.preview || (langRef.current === 'hi' ? 'नया संदेश' : 'New message')).trim();
        triggerChatAlert({
          kind: 'message',
          convId: convId || undefined,
          fromName,
          preview,
          dedupKey: `msg:${convId}:${fromName.slice(0, 60)}:${preview.slice(0, 40)}`,
        });
      }
      if (type === 'notification:new' && msg.title) {
        const isHi = langRef.current === 'hi';
        const titleText = String(msg.title);
        const chPref = getChannelPref(resolveChannelIdForCategory(typeof msg.category === 'string' ? msg.category : undefined));
        if (!chPref.enabled) return;
        if (chPref.ringtone) playNotificationBell();
        if (document.visibilityState === 'hidden') {
          void showLocalDeviceNotification({
            title: isHi ? 'सेमरिया चर्च मिनिस्ट्री' : 'Semariya Church Ministry',
            body: titleText,
            tag: `notif-${titleText.slice(0, 24)}`,
            url: '/',
            requireInteraction: chPref.banner,
            vibrate: chPref.vibrate ? [180, 100, 180] : undefined,
          });
        }
      }
    });
    return unsub;
  }, [notify, triggerChatAlert]);

  const isSuperAdmin =
    role === 'super_admin' || isSuperAdminUser(firebaseUser);
  const isAdmin = isSuperAdmin || role === 'admin';
  const isPastorOrAdmin = isAdmin || role === 'pastor';

  // Clean up any legacy Dead App local cache entry on existing devices
  useEffect(() => {
    safeRemoveStorage('local', 'semariya_dead_app_state');
  }, []);

  // Real-time Lockdown Mode sync (runs even when logged out so locked/offline devices stay synced)
  useEffect(() => {
    const ref = doc(db, 'appConfig', 'lockdown');
    const unsub = onSnapshot(
      ref,
      (snap) => {
        const nextEnabled = snap.exists() && snap.data()?.enabled === true;
        setLockdownEnabled(nextEnabled);
        safeSetStorage('local', 'semariya_lockdown_enabled', nextEnabled ? '1' : '0');
      },
      () => {
        // Offline or transient read error: preserve cached localStorage state so lockdown remains enforced offline
      },
    );
    return unsub;
  }, []);

  const checkLockdownFresh = useCallback(async () => {
    if (auth.currentUser) {
      applyAuthUser(auth.currentUser);
    }
    try {
      const snap = await getDoc(doc(db, 'appConfig', 'lockdown'));
      const nextEnabled = snap.exists() && snap.data()?.enabled === true;
      setLockdownEnabled(nextEnabled);
      safeSetStorage('local', 'semariya_lockdown_enabled', nextEnabled ? '1' : '0');
    } catch {
      // Offline: keep cached lockdown state
    }
  }, [applyAuthUser]);

  const toggleLockdown = useCallback(
    async (enabled: boolean) => {
      if (!isSuperAdmin || !firebaseUser) {
        notify(
          langRef.current === 'hi'
            ? 'केवल सुपर एडमिन ही लॉकडाउन मोड बदल सकते हैं।'
            : 'Only Super Admin can change Lockdown Mode.',
          'error',
        );
        return;
      }
      try {
        await setDoc(doc(db, 'appConfig', 'lockdown'), {
          enabled,
          updatedAt: new Date().toISOString(),
        });
        setLockdownEnabled(enabled);
        safeSetStorage('local', 'semariya_lockdown_enabled', enabled ? '1' : '0');
        notify(
          enabled
            ? langRef.current === 'hi'
              ? 'लॉकडाउन चालू कर दिया गया है।'
              : 'Lockdown Mode turned ON.'
            : langRef.current === 'hi'
              ? 'लॉकडाउन बंद कर दिया गया है।'
              : 'Lockdown Mode turned OFF.',
          'success',
        );
      } catch {
        notify(
          langRef.current === 'hi'
            ? 'लॉकडाउन स्थिति सेव नहीं हो सकी। इंटरनेट जांचें और पुनः प्रयास करें।'
            : 'Could not update Lockdown Mode. Check connection and try again.',
          'error',
        );
      }
    },
    [firebaseUser, isSuperAdmin, notify],
  );

  // Persist throttled lastSeenAt on publicProfiles so offline users always see accurate WhatsApp-style Last Seen
  const activeUidForPresence = firebaseUser?.uid || null;
  const hasSyncedProfile = Boolean(activeUidForPresence && profile?.uid === activeUidForPresence);
  useEffect(() => {
    if (!authReady || !activeUidForPresence || !hasSyncedProfile) return;
    const writeLastSeen = (force = false) => {
      const nowMs = Date.now();
      const minGap = force ? 15_000 : 90_000;
      if (nowMs - lastSeenWriteRef.current < minGap) return;
      lastSeenWriteRef.current = nowMs;
      const nowIso = new Date(nowMs).toISOString();
      updateDoc(doc(db, 'publicProfiles', activeUidForPresence), {
        lastSeenAt: nowIso,
        updatedAt: nowIso,
      }).catch(() => {});
    };

    writeLastSeen(true);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        writeLastSeen(false);
      }
    }, 120_000);
    const handleVisibility = () => {
      writeLastSeen(true);
    };
    const handlePageHide = () => {
      writeLastSeen(true);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [authReady, activeUidForPresence, hasSyncedProfile]);

  // Live Firestore Subscriptions: Notifications + Auto Pop-Up, Calls Backup, Chat Messages, Friend Requests
  const uid = firebaseUser?.uid || null;
  useEffect(() => {
    if (!authReady || !uid) {
      stopAllAlertSounds();
      setNotifications([]);
      setPopupQueue([]);
      setPopupIndex(0);
      return;
    }

    // Load previously seen popup IDs for this user
    const rawSeen = safeGetStorage('local', `semariya_seen_popups_${uid}`);
    if (rawSeen) {
      try {
        const arr = JSON.parse(rawSeen) as string[];
        seenPopupIdsRef.current = new Set(Array.isArray(arr) ? arr : []);
      } catch {
        seenPopupIdsRef.current = new Set();
      }
    } else {
      seenPopupIdsRef.current = new Set();
    }

    // 1. Live Notifications & Announcements (Admin/Pastor sees 'all' + 'admins'; regular member NEVER queries 'admins')
    // Merge general stream + dedicated isEmergency stream so >60 regular notices never hide a 2nd/3rd emergency alert
    const targetFilter = isPastorOrAdmin ? ['all', 'admins', uid] : ['all', uid];
    const regularNotifMap = new Map<string, NotificationItem>();
    const emergencyNotifMap = new Map<string, NotificationItem>();

    const syncMergedNotifications = () => {
      const merged = new Map<string, NotificationItem>();
      regularNotifMap.forEach((v, k) => merged.set(k, v));
      emergencyNotifMap.forEach((v, k) => merged.set(k, v));
      const list = Array.from(merged.values())
        .filter((n) => !n.isDeleted && !(n.dismissedBy || []).includes(uid))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      setNotifications(list);

      // Determine unseen unread items for immediate Auto Pop-up + Alert Ring
      const unseen = list.filter((n) => {
        if (n.readBy?.includes(uid)) return false;
        if (seenPopupIdsRef.current.has(n.id)) return false;
        if (n.isEmergency && n.authorId === uid) {
          persistSeenPopupId(uid, n.id);
          return false;
        }
        const ageMs = Date.now() - Date.parse(n.createdAt || '');
        const isRecentOwn = n.authorId === uid && ageMs < 15000;
        if (isRecentOwn && (!isPastorOrAdmin || (n.category !== 'prayer' && n.category !== 'donation'))) {
          persistSeenPopupId(uid, n.id);
          return false;
        }
        return true;
      });

      if (unseen.length > 0) {
        unseen.forEach((n) => persistSeenPopupId(uid, n.id));
        const nonEmergency = unseen.filter((n) => !n.isEmergency);
        if (nonEmergency.length > 0) {
          const allowedBanner = nonEmergency.filter((n) => {
            const p = getChannelPref(resolveChannelIdForCategory(n.category));
            return p.enabled && p.banner;
          });
          if (allowedBanner.length > 0) {
            setAlertBanner((prev) => {
              const existing = (prev?.items || []).filter((p) => !allowedBanner.some((u) => u.id === p.id));
              return {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                items: [...allowedBanner, ...existing],
              };
            });
          }
          const shouldRing = nonEmergency.some((n) => {
            const p = getChannelPref(resolveChannelIdForCategory(n.category));
            if (!p.enabled || !p.ringtone) return false;
            const createdMs = Date.parse(n.createdAt || '');
            return Number.isFinite(createdMs) && Date.now() - createdMs < 5 * 60 * 1000;
          });
          if (shouldRing) {
            playNotificationBell();
          }
        }
      }
    };

    const unsubNotifs = onSnapshot(
      query(collection(db, 'notifications'), where('targetUserId', 'in', targetFilter), limit(60)),
      (snap) => {
        regularNotifMap.clear();
        snap.docs.forEach((d) => {
          regularNotifMap.set(d.id, { id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) });
        });
        syncMergedNotifications();
      },
      (err) => {
        console.warn('Notifications live listener error:', err);
      },
    );

    const unsubEmergencyNotifs = onSnapshot(
      query(
        collection(db, 'notifications'),
        where('targetUserId', 'in', targetFilter),
        where('isEmergency', '==', true),
        limit(50),
      ),
      (snap) => {
        emergencyNotifMap.clear();
        snap.docs.forEach((d) => {
          emergencyNotifMap.set(d.id, { id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) });
        });
        syncMergedNotifications();
      },
      (err) => {
        console.warn('Emergency notifications listener error:', err);
      },
    );

    // 2. Live Firestore backup for Incoming Calls (guarantees ringtone even if WebSocket reconnects)
    const unsubCalls = onSnapshot(
      query(collection(db, 'calls'), where('participantIds', 'array-contains', uid), limit(100)),
      (snap) => {
        const nowMs = Date.now();
        for (const d of snap.docs) {
          const c = { id: d.id, ...(d.data() as Omit<CallLog, 'id'>) };
          if (c.callerId === uid) {
            const currentActive = activeCallRef.current;
            if (
              currentActive &&
              !currentActive.isMeeting &&
              !currentActive.targetUids?.length &&
              (currentActive.roomId === c.roomId || currentActive.callDocId === c.id) &&
              (c.status === 'missed' || c.status === 'ended')
            ) {
              handledCallRoomsRef.current.add(c.roomId);
              playCallEndedTone();
              notify(
                langRef.current === 'hi'
                  ? c.status === 'missed' ? 'कॉल अस्वीकार कर दी गई।' : 'कॉल समाप्त हो गई।'
                  : c.status === 'missed' ? 'Call was declined.' : 'Call ended.',
                'info',
              );
              setActiveCall(null);
            }
            continue;
          }
          if (c.status !== 'initiated' && c.status !== 'ringing') {
            if (c.roomId) {
              handledCallRoomsRef.current.add(c.roomId);
              setIncomingCall((prev) => (prev?.roomId === c.roomId ? null : prev));
            }
            continue;
          }
          const createdMs = Date.parse(c.createdAt || '');
          if (!Number.isFinite(createdMs) || nowMs - createdMs > CALL_RING_TIMEOUT_MS + 5000) continue;
          if (handledCallRoomsRef.current.has(c.roomId)) continue;
          if (activeCallRef.current?.roomId === c.roomId) continue;

          const expiresAt = createdMs + CALL_RING_TIMEOUT_MS;
          if (expiresAt <= nowMs) continue;

          setIncomingCall((prev) => {
            if (prev?.roomId === c.roomId) {
              return prev.callDocId ? prev : { ...prev, callDocId: c.id };
            }
            return {
              roomId: c.roomId,
              callType: c.callType,
              title: c.calleeName && c.calleeName !== c.callerName ? c.calleeName : undefined,
              fromUid: c.callerId,
              fromName: c.callerName || 'Member',
              callDocId: c.id,
              timeoutMs: CALL_RING_TIMEOUT_MS,
              expiresAt,
            };
          });
        }
      },
      () => {},
    );

    // 3. Live Firestore backup for Chat Messages (triggers ringtone & alert banner AND captures missed unread messages on boot)
    let convInitialized = false;
    const convLastAt = new Map<string, string>();
    const unsubConvs = onSnapshot(
      query(collection(db, 'conversations'), where('participantIds', 'array-contains', uid), limit(120)),
      (snap) => {
        const docs = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Conversation, 'id'>) }));
        if (!convInitialized) {
          let lastReads: Record<string, string> = {};
          try {
            const rawReads = safeGetStorage('local', `semariya_last_reads_${uid}`);
            lastReads = rawReads ? (JSON.parse(rawReads) as Record<string, string>) : {};
          } catch {
            lastReads = {};
          }
          const missedAlerts: LiveChatAlert[] = [];
          docs.forEach((c) => {
            if (c.lastMessageAt) convLastAt.set(c.id, c.lastMessageAt);
            if (!Array.isArray(c.participantIds) || !c.participantIds.includes(uid)) return;
            if (c.isDeleted || c.deletedBy?.includes(uid)) return;
            if (!c.lastMessageAt || !c.lastMessageText?.trim() || !c.lastSenderId || c.lastSenderId === uid) return;
            if (c.type === 'direct' && blockedAnyUidsRef.current.has(c.lastSenderId)) return;
            if (activeTabRef.current === 'chat' && activeConvIdRef.current === c.id) return;
            const prevRead = lastReads[c.id] || '';
            const msgMs = Date.parse(c.lastMessageAt);
            if (!Number.isFinite(msgMs)) return;
            const isRecentUnseen = prevRead
              ? c.lastMessageAt > prevRead
              : Date.now() - msgMs < 3 * 24 * 60 * 60 * 1000;
            if (isRecentUnseen) {
              missedAlerts.push({
                id: `missed-${c.id}-${msgMs}`,
                kind: 'message',
                convId: c.id,
                fromName: (c.lastSenderName || c.title || (langRef.current === 'hi' ? 'सदस्य' : 'Member')).trim(),
                preview: c.lastMessageText.trim(),
                count: 1,
                createdAt: c.lastMessageAt,
              });
            }
          });
          if (missedAlerts.length > 0) {
            setChatAlerts((prev) => {
              const merged = [...prev];
              for (const ma of missedAlerts) {
                if (!merged.some((p) => p.convId === ma.convId)) {
                  merged.push(ma);
                }
              }
              return merged.slice(0, 25);
            });
          }
          convInitialized = true;
          return;
        }
        for (const c of docs) {
          const lastAt = c.lastMessageAt || '';
          const prevAt = convLastAt.get(c.id) || '';
          if (!lastAt || lastAt <= prevAt) continue;
          convLastAt.set(c.id, lastAt);
          if (!Array.isArray(c.participantIds) || !c.participantIds.includes(uid)) continue;
          if (c.isDeleted || c.deletedBy?.includes(uid)) continue;
          if (!c.lastMessageText || !c.lastMessageText.trim() || !c.lastSenderId) continue;
          if (c.lastSenderId === uid) continue;
          if (c.type === 'direct' && blockedAnyUidsRef.current.has(c.lastSenderId)) continue;
          const msgMs = Date.parse(lastAt);
          if (!Number.isFinite(msgMs) || msgMs < sessionStartedMsRef.current - 5000) continue;
          const isViewingThisChat =
            typeof document !== 'undefined' &&
            document.visibilityState !== 'hidden' &&
            activeTabRef.current === 'chat' &&
            activeConvIdRef.current === c.id;
          if (isViewingThisChat) {
            playInChatSoftSound();
            continue;
          }
          const sender = (c.lastSenderName || c.title || (langRef.current === 'hi' ? 'सदस्य' : 'Member')).trim();
          const preview = (c.lastMessageText || (langRef.current === 'hi' ? 'नया संदेश' : 'New message')).trim();
          triggerChatAlert({
            kind: 'message',
            convId: c.id,
            fromName: sender,
            preview,
            dedupKey: `msg:${c.id}:${sender.slice(0, 60)}:${preview.slice(0, 40)}`,
          });
        }
      },
      () => {},
    );

    // 4. Live Friend / Mitra Request Alerts
    let frInitialized = false;
    const seenFrIds = new Set<string>();
    const unsubFriends = onSnapshot(
      query(
        collection(db, 'friendRequests'),
        where('receiverId', '==', uid),
        where('status', '==', 'pending'),
        limit(30),
      ),
      (snap) => {
        if (!frInitialized) {
          snap.docs.forEach((d) => seenFrIds.add(d.id));
          frInitialized = true;
          return;
        }
        for (const d of snap.docs) {
          if (seenFrIds.has(d.id)) continue;
          seenFrIds.add(d.id);
          const fr = d.data() as FriendRequest;
          if (fr.senderId && blockedAnyUidsRef.current.has(fr.senderId)) continue;
          triggerChatAlert({
            kind: 'friend_request',
            fromName: fr.senderName || 'Member',
            preview:
              langRef.current === 'hi'
                ? `${fr.senderName} ने आपको मित्र अनुरोध भेजा है।`
                : `${fr.senderName} sent you a Mitra request.`,
            dedupKey: `fr:${d.id}`,
          });
        }
      },
      () => {},
    );

    // 5. Live user-to-user chat block sync (both directions)
    const unsubBlocksByMe = onSnapshot(
      query(collection(db, 'userBlocks'), where('blockerId', '==', uid), limit(200)),
      (snap) => {
        const next = new Set<string>();
        snap.docs.forEach((d) => {
          const data = d.data() as { blockedId?: string };
          if (typeof data.blockedId === 'string' && data.blockedId) {
            next.add(data.blockedId);
          }
        });
        setBlockedByMeUids(next);
      },
      () => {},
    );
    const unsubBlocksMe = onSnapshot(
      query(collection(db, 'userBlocks'), where('blockedId', '==', uid), limit(200)),
      (snap) => {
        const next = new Set<string>();
        snap.docs.forEach((d) => {
          const data = d.data() as { blockerId?: string };
          if (typeof data.blockerId === 'string' && data.blockerId) {
            next.add(data.blockerId);
          }
        });
        setBlockedMeUids(next);
      },
      () => {},
    );

    return () => {
      unsubNotifs();
      unsubEmergencyNotifs();
      unsubCalls();
      unsubConvs();
      unsubFriends();
      unsubBlocksByMe();
      unsubBlocksMe();
    };
  }, [authReady, uid, authTokenTick, isPastorOrAdmin, persistSeenPopupId, triggerChatAlert]);

  const blockUser = useCallback(
    async (targetUid: string, targetName?: string) => {
      const currentUid = firebaseUser?.uid;
      if (!currentUid || !targetUid || currentUid === targetUid) return;
      const blockId = `${currentUid}__${targetUid}`;
      const now = new Date().toISOString();
      await setDoc(doc(db, 'userBlocks', blockId), {
        blockerId: currentUid,
        blockedId: targetUid,
        ...(targetName ? { blockedName: targetName.trim().slice(0, 120) } : {}),
        createdAt: now,
      });
      setBlockedByMeUids((prev) => {
        const next = new Set(prev);
        next.add(targetUid);
        return next;
      });
    },
    [firebaseUser?.uid],
  );

  const unblockUser = useCallback(
    async (targetUid: string) => {
      const currentUid = firebaseUser?.uid;
      if (!currentUid || !targetUid) return;
      const blockId = `${currentUid}__${targetUid}`;
      await deleteDoc(doc(db, 'userBlocks', blockId));
      setBlockedByMeUids((prev) => {
        const next = new Set(prev);
        next.delete(targetUid);
        return next;
      });
    },
    [firebaseUser?.uid],
  );

  // Play continuous incoming ringtone loop keyed ONLY by roomId so WS + Firestore merges never kill the ring
  const incomingRoomId = incomingCall?.roomId || null;
  useEffect(() => {
    if (!incomingRoomId) {
      setRingSoundBlocked(false);
      return;
    }
    const snapshot = incomingCallRef.current;
    if (!snapshot) return;

    const callPref = getChannelPref('calls');
    const stopRing = startIncomingCallRingtone(
      (blocked) => {
        setRingSoundBlocked(blocked);
      },
      { sound: callPref.enabled && callPref.ringtone, vibrate: callPref.enabled && callPref.vibrate },
    );
    incomingRingStopRef.current = stopRing;

    const targetExpiry =
      typeof snapshot.expiresAt === 'number' && snapshot.expiresAt > Date.now()
        ? snapshot.expiresAt
        : Date.now() + (snapshot.timeoutMs || CALL_RING_TIMEOUT_MS);

    const timeoutId = window.setTimeout(() => {
      const latest = incomingCallRef.current;
      handledCallRoomsRef.current.add(incomingRoomId);
      setIncomingCall((prev) => (prev?.roomId === incomingRoomId ? null : prev));
      playCallEndedTone();
      notify(
        langRef.current === 'hi'
          ? `${latest?.fromName || 'Member'} की मिस्ड कॉल।`
          : `Missed call from ${latest?.fromName || 'Member'}.`,
        'info',
      );
    }, Math.max(200, targetExpiry - Date.now()));

    return () => {
      stopRing();
      if (incomingRingStopRef.current === stopRing) {
        incomingRingStopRef.current = null;
      }
      window.clearTimeout(timeoutId);
    };
  }, [incomingRoomId, notify]);

  // Auto-join shared call/meeting link (?call=...) AND background push notification deep-links (?answerCall, ?openTab, ?openNotif)
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    try {
      const url = new URL(window.location.href);
      let mutated = false;

      // Shared meeting link
      const roomParam = (url.searchParams.get('call') || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      if (roomParam) {
        const typeParam = url.searchParams.get('type');
        const callType: ActiveCallSession['callType'] =
          typeParam === 'audio' || typeParam === 'video' || typeParam === 'group_audio' || typeParam === 'group_video'
            ? typeParam
            : 'group_video';
        const titleParam = (url.searchParams.get('title') || 'Church Call').slice(0, 80);
        setActiveTab('chat');
        setActiveCall({
          roomId: roomParam,
          title: titleParam,
          callType,
          isMeeting: true,
        });
        url.searchParams.delete('call');
        url.searchParams.delete('type');
        url.searchParams.delete('title');
        mutated = true;
      }

      // Incoming call opened directly from background OS notification
      const answerRoom = (url.searchParams.get('answerCall') || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      if (answerRoom) {
        const rawType = url.searchParams.get('callType');
        const callType: ActiveCallSession['callType'] =
          rawType === 'audio' || rawType === 'video' || rawType === 'group_audio' || rawType === 'group_video'
            ? rawType
            : 'audio';
        const fromUid = (url.searchParams.get('fromUid') || '').slice(0, 128);
        const fromName = (url.searchParams.get('fromName') || 'Member').slice(0, 80);
        handledCallRoomsRef.current.add(answerRoom);
        if (fromUid) {
          realtimeClient.send({ type: 'call:accept', targetUid: fromUid, roomId: answerRoom });
          fetch('/api/push/call-action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'accept',
              roomId: answerRoom,
              targetUid: fromUid,
              byUid: currentUserUidRef.current,
              byName: currentUserNameRef.current,
            }),
            keepalive: true,
          }).catch(() => {});
        }
        setActiveTab('chat');
        setActiveCall({
          roomId: answerRoom,
          title: fromName,
          callType,
          targetUid: fromUid || undefined,
          isOutgoing: false,
        });
        url.searchParams.delete('answerCall');
        url.searchParams.delete('callType');
        url.searchParams.delete('fromUid');
        url.searchParams.delete('fromName');
        mutated = true;
      }

      // Open specific chat conversation from background push notification
      const openTab = url.searchParams.get('openTab');
      const convId = url.searchParams.get('convId');
      if (openTab === 'chat') {
        setActiveTab('chat');
        if (convId) setPendingOpenConvId(convId);
        url.searchParams.delete('openTab');
        url.searchParams.delete('convId');
        mutated = true;
      }

      // Open notifications drawer or specific notice from background church announcement push
      if (url.searchParams.has('openNotif')) {
        const openNotifId = (url.searchParams.get('openNotif') || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
        if (openNotifId) {
          setPendingOpenNotifId(openNotifId);
        } else {
          setBellDrawerOpen(true);
        }
        url.searchParams.delete('openNotif');
        mutated = true;
      }

      // Accept emergency prayer directly from lock-screen / OS notification action
      const acceptEmergId = (url.searchParams.get('acceptEmergency') || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      if (acceptEmergId) {
        setPendingAcceptEmergencyId(acceptEmergId);
        setActiveTab('prayer');
        url.searchParams.delete('acceptEmergency');
        mutated = true;
      }

      if (mutated) {
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // ignore invalid URL
    }
  }, [authReady, firebaseUser]);

  // Drain any push notifications cached while app was backgrounded or closed into the Bell Icon unread list
  const drainMissedPushChats = useCallback(async () => {
    try {
      if (typeof caches === 'undefined') return;
      const cache = await caches.open('semariya-push-meta');
      const resp = await cache.match('/__push_missed_chats__');
      if (!resp) return;
      const currentUid = currentUserUidRef.current;
      if (!currentUid) return;
      const items = (await resp.json().catch(() => [])) as Array<LiveChatAlert & { recipientUid?: string; fromUid?: string }>;
      await cache.delete('/__push_missed_chats__');
      if (!Array.isArray(items) || items.length === 0) return;
      setChatAlerts((prev) => {
        const next = [...prev];
        for (const item of items) {
          if (!item?.preview) continue;
          if (item.recipientUid && item.recipientUid !== currentUid) continue;
          if (item.fromUid && (item.fromUid === currentUid || blockedAnyUidsRef.current.has(item.fromUid))) continue;
          const idx = item.convId
            ? next.findIndex((a) => a.kind === item.kind && a.convId === item.convId)
            : -1;
          if (idx >= 0) {
            next[idx] = {
              ...next[idx],
              preview: item.preview,
              createdAt: item.createdAt || next[idx].createdAt,
              count: (next[idx].count || 1) + (item.count || 1),
            };
          } else {
            next.unshift({ ...item, count: item.count || 1 });
          }
        }
        return next.slice(0, 25);
      });
    } catch {
      // ignore cache drain errors
    }
  }, []);

  // Listen to Service Worker PUSH_OPEN & PUSH_RECEIVED messages when app is open or backgrounded
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (ev: MessageEvent) => {
      const msg = ev.data as { type?: string; payload?: Record<string, unknown> } | undefined;
      if (msg && msg.type === 'PUSH_RECEIVED' && msg.payload) {
        const p = msg.payload;
        const kind = String(p.kind || '');
        if (kind === 'message' || kind === 'friend_request') {
          const myUid = currentUserUidRef.current;
          if (!myUid) return;
          const fromUid = String(p.fromUid || '');
          const recipientUid = String(p.recipientUid || '');
          const targetUids = Array.isArray(p.targetUids) ? p.targetUids.map(String) : [];
          if (fromUid && (fromUid === myUid || blockedAnyUidsRef.current.has(fromUid))) return;
          if (recipientUid && recipientUid !== myUid) return;
          if (targetUids.length > 0 && !targetUids.includes(myUid)) return;
          const convId = String(p.convId || '');
          if (kind === 'message' && activeTabRef.current === 'chat' && activeConvIdRef.current && activeConvIdRef.current === convId) {
            return;
          }
          const fromName = String(p.fromName || p.title || (langRef.current === 'hi' ? 'सदस्य' : 'Member'));
          const body = String(p.body || '');
          void drainMissedPushChats();
          triggerChatAlert({
            kind: kind === 'friend_request' ? 'friend_request' : 'message',
            convId: convId || undefined,
            fromName: fromName.slice(0, 80),
            preview: body.slice(0, 240),
            dedupKey: `sw:${kind}:${convId || fromUid || String(p.title || '')}:${body.slice(0, 32)}`,
          });
        }
        return;
      }
      if (msg && msg.type === 'EMERGENCY_ACCEPT' && msg.payload?.notifId) {
        setPendingAcceptEmergencyId(String(msg.payload.notifId).slice(0, 128));
        return;
      }
      if (!msg || msg.type !== 'PUSH_OPEN' || !msg.payload) return;
      const p = msg.payload as Record<string, string>;
      if (p.kind === 'call' && p.roomId) {
        handledCallRoomsRef.current.add(p.roomId);
        setIncomingCall(null);
        if (p.fromUid) {
          realtimeClient.send({ type: 'call:accept', targetUid: p.fromUid, roomId: p.roomId });
          fetch('/api/push/call-action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'accept',
              roomId: p.roomId,
              targetUid: p.fromUid,
              byUid: currentUserUidRef.current,
              byName: currentUserNameRef.current,
            }),
            keepalive: true,
          }).catch(() => {});
        }
        const callType: ActiveCallSession['callType'] =
          p.callType === 'video' || p.callType === 'group_audio' || p.callType === 'group_video'
            ? p.callType
            : 'audio';
        setActiveTab('chat');
        setActiveCall({
          roomId: p.roomId,
          title: p.fromName || 'Member',
          callType,
          targetUid: p.fromUid || undefined,
          isOutgoing: false,
        });
      } else if (p.kind === 'message') {
        setActiveTab('chat');
        if (p.convId) setPendingOpenConvId(p.convId);
      } else if (p.kind === 'friend_request') {
        setActiveTab('chat');
      } else if (p.kind === 'emergency_prayer' || p.kind === 'prayer') {
        setActiveTab('prayer');
        if (p.notifId) setPendingOpenNotifId(p.notifId);
      } else if (p.kind === 'notification') {
        if (p.notifId) {
          setPendingOpenNotifId(p.notifId);
        } else {
          setBellDrawerOpen(true);
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [drainMissedPushChats, triggerChatAlert]);

  // Automatically sync background Web Push subscription with server on mount, visibility focus, and WS reconnect
  useEffect(() => {
    if (!authReady || !uid || !backgroundPushSupported) {
      setBackgroundPushActive(false);
      setNotificationPermission(getNotificationPermission());
      return;
    }
    let cancelled = false;
    let permStatus: PermissionStatus | null = null;
    const syncPush = async () => {
      void syncNotificationChannelsToSW(loadNotificationChannels());
      const currentPerm = getNotificationPermission();
      if (!cancelled) setNotificationPermission(currentPerm);
      if (currentPerm === 'granted') {
        const synced = await ensureServerSyncedPushSubscription({
          uid,
          userName: currentUserNameRef.current || undefined,
          isPastorOrAdmin,
        });
        if (!cancelled) setBackgroundPushActive(synced);
      } else {
        if (!cancelled) setBackgroundPushActive(false);
      }
    };
    void syncPush();
    void drainMissedPushChats();

    const unsubWsOpen = realtimeClient.subscribeOpen(() => {
      if (!cancelled) void syncPush();
    });

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'notifications' as PermissionName })
        .then((status) => {
          if (cancelled) return;
          permStatus = status;
          status.onchange = () => {
            if (!cancelled) void syncPush();
          };
        })
        .catch(() => {});
    }

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void drainMissedPushChats();
        void syncPush();
      }
    };
    const resyncTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncPush();
      }
    }, 120_000);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('focus', onVisibilityOrFocus);
    return () => {
      cancelled = true;
      window.clearInterval(resyncTimer);
      unsubWsOpen();
      if (permStatus) permStatus.onchange = null;
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('focus', onVisibilityOrFocus);
    };
  }, [authReady, uid, isPastorOrAdmin, backgroundPushSupported, drainMissedPushChats]);

  const enableBackgroundPush = useCallback(async (): Promise<boolean> => {
    if (!uid) return false;
    const res = await subscribeBackgroundPush({
      uid,
      userName: currentUserNameRef.current || undefined,
      isPastorOrAdmin,
      requestPermission: true,
    });
    setNotificationPermission(getNotificationPermission());
    if (res.ok) {
      setBackgroundPushActive(true);
      notify(
        langRef.current === 'hi'
          ? 'बैकग्राउंड कॉल, मैसेज, रिमाइंडर और सूचना अलर्ट चालू हो गए हैं!'
          : 'Background calls, messages, reminders, and notifications enabled!',
        'success',
      );
      return true;
    }
    setBackgroundPushActive(false);
    const isHi = langRef.current === 'hi';
    if (res.reason === 'denied') {
      notify(
        isHi
          ? 'ब्राउज़र सेटिंग्स से नोटिफिकेशन अनुमति Allow करें और फिर प्रयास करें।'
          : 'Please allow Notifications in your browser site settings and retry.',
        'error',
      );
    } else if (res.reason === 'unsupported') {
      notify(
        isHi
          ? 'यह ब्राउज़र बैकग्राउंड पुश का समर्थन नहीं करता। Chrome/Edge या Home Screen पर इंस्टॉल ऐप उपयोग करें।'
          : 'This browser does not support background push. Use Chrome/Edge or install the app.',
        'error',
      );
    } else {
      notify(
        isHi
          ? isRunningInIframe()
            ? 'प्रिव्यू बॉक्स में अनुमति ब्लॉक है — ऊपर दिए "अलग टैब में खोलें" बटन से खोलकर चालू करें।'
            : 'बैकग्राउंड अलर्ट चालू नहीं हो सके। कृपया पुनः प्रयास करें।'
          : isRunningInIframe()
            ? 'Permission is blocked inside preview frame — open in a standalone tab and enable.'
            : 'Could not enable background alerts.',
        'error',
      );
    }
    return false;
  }, [uid, isPastorOrAdmin, notify]);

  const disableBackgroundPush = useCallback(async () => {
    if (!uid) return;
    await unsubscribeBackgroundPush(uid);
    setBackgroundPushActive(false);
    notify(
      langRef.current === 'hi' ? 'बैकग्राउंड पुश अलर्ट बंद किए गए।' : 'Background push alerts turned off.',
      'info',
    );
  }, [uid, notify]);

  const testBackgroundPush = useCallback(async (type: PushTestType = 'notification') => {
    if (!uid) return;
    const isHi = langRef.current === 'hi';
    const hasNotif = typeof window !== 'undefined' && 'Notification' in window;
    if (!hasNotif) {
      notify(
        isHi
          ? 'यह ब्राउज़र लॉक स्क्रीन नोटिफिकेशन का समर्थन नहीं करता।'
          : 'This browser does not support lock-screen notifications.',
        'error',
      );
      return;
    }
    if (Notification.permission === 'granted') {
      await ensureServerSyncedPushSubscription({
        uid,
        userName: currentUserNameRef.current || undefined,
        isPastorOrAdmin,
      });
    } else {
      const enabled = await enableBackgroundPush();
      if (!enabled) return;
    }
    let result = await sendTestBackgroundPush(uid, langRef.current, type);
    // If server had lost/expired this device's push endpoint or rotated VAPID keys, re-subscribe cleanly and retry once
    if (
      !result.ok &&
      Notification.permission === 'granted' &&
      (result.vapidMismatch || (result.removedExpired || 0) > 0 || result.lastError === 'no_registered_devices')
    ) {
      const resub = await subscribeBackgroundPush({
        uid,
        userName: currentUserNameRef.current || undefined,
        isPastorOrAdmin,
        requestPermission: false,
      });
      if (resub.ok) {
        result = await sendTestBackgroundPush(uid, langRef.current, type);
      }
    }
    if (result.ok) {
      setBackgroundPushActive(true);
      const labelHi =
        type === 'call'
          ? 'टेस्ट कॉल'
          : type === 'message'
            ? 'टेस्ट मैसेज'
            : type === 'prayer'
              ? 'टेस्ट प्रार्थना'
              : type === 'emergency'
                ? 'टेस्ट इमरजेंसी'
                : 'टेस्ट बैकग्राउंड';
      const labelEn =
        type === 'call'
          ? 'Test call'
          : type === 'message'
            ? 'Test message'
            : type === 'prayer'
              ? 'Test prayer'
              : type === 'emergency'
                ? 'Test emergency'
                : 'Test background';
      notify(
        isHi
          ? `${labelHi} अलर्ट भेजा गया! ऐप बंद या स्क्रीन लॉक होने पर भी इसी तरह नोटिफिकेशन आएगा।`
          : `${labelEn} alert sent! You will receive alerts like this even on the lock screen.`,
        'success',
      );
    } else {
      setBackgroundPushActive(false);
      notify(
        isHi
          ? `टेस्ट अलर्ट नहीं पहुंच सका (${result.lastError || 'पुनः चालू करें'})। कृपया "बैकग्राउंड अलर्ट चालू करें" या "पुनः सिंक" दबाएं।`
          : `Test alert could not be delivered (${result.lastError || 'please re-enable'}). Please tap Enable or Re-sync.`,
        'error',
      );
    }
  }, [uid, isPastorOrAdmin, enableBackgroundPush, notify]);

  const setLang = useCallback(
    (next: AppLang) => {
      setLangState(next);
      if (firebaseUser) {
        updateDoc(doc(db, 'users', firebaseUser.uid), {
          preferredLang: next,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
    },
    [firebaseUser],
  );

  const toggleDarkMode = useCallback(() => setDarkMode((d) => !d), []);

  const refreshProfile = useCallback(async () => {
    if (firebaseUser) {
      await ensureAndLoadProfile(firebaseUser);
    }
  }, [firebaseUser, ensureAndLoadProfile]);

  const startCall = useCallback(
    (session: ActiveCallSession) => {
      const targets = Array.from(
        new Set([
          ...(session.targetUid ? [session.targetUid] : []),
          ...(session.targetUids || []),
        ]),
      ).filter(Boolean);
      const hasTargets = targets.length > 0;
      const isOutgoing = session.isOutgoing ?? (hasTargets && !session.isMeeting);

      // Ensure Firestore backup call record always exists (e.g. direct/group calls from FellowshipView)
      let resolvedCallDocId = session.callDocId;
      const callerUid = currentUserUidRef.current;
      if (!resolvedCallDocId && !session.isMeeting && hasTargets && callerUid) {
        const callRef = doc(collection(db, 'calls'));
        resolvedCallDocId = callRef.id;
        void setDoc(callRef, {
          roomId: session.roomId,
          callerId: callerUid,
          callerName: (currentUserNameRef.current || 'Member').slice(0, 120),
          ...(targets.length === 1 ? { calleeId: targets[0] } : {}),
          calleeName: (session.title || 'Call').slice(0, 120),
          participantIds: Array.from(new Set([callerUid, ...targets])).slice(0, 100),
          callType: session.callType,
          status: 'ringing',
          createdAt: new Date().toISOString(),
        }).catch(() => {});
      }

      setActiveCall({
        ...session,
        callDocId: resolvedCallDocId,
        isOutgoing,
        ringTimeoutMs: session.ringTimeoutMs || CALL_RING_TIMEOUT_MS,
      });

      if (hasTargets) {
        realtimeClient.send({
          type: 'call:invite',
          targetUid: session.targetUid,
          targetUids: targets,
          roomId: session.roomId,
          callType: session.callType,
          title: session.title,
          timeoutMs: session.ringTimeoutMs || CALL_RING_TIMEOUT_MS,
        });
        sendCallInvitePush({
          roomId: session.roomId,
          fromUid: callerUid,
          fromName: currentUserNameRef.current,
          callType: session.callType,
          title: session.title,
          targetUid: session.targetUid,
          targetUids: targets,
        });
      }
    },
    [],
  );

  const endCall = useCallback((finalStatus: 'ended' | 'missed' = 'ended') => {
    const current = activeCallRef.current;
    if (current) {
      handledCallRoomsRef.current.add(current.roomId);
      if (current.callDocId) {
        updateDoc(doc(db, 'calls', current.callDocId), { status: finalStatus }).catch(() => {});
      }
      const targets = Array.from(
        new Set([
          ...(current.targetUid ? [current.targetUid] : []),
          ...(current.targetUids || []),
        ]),
      ).filter(Boolean);
      if (targets.length > 0 || !current.isMeeting) {
        realtimeClient.send({
          type: 'call:end',
          targetUid: current.targetUid,
          targetUids: targets,
          roomId: current.roomId,
        });
        fetch('/api/push/call-action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'end',
            roomId: current.roomId,
            targetUid: current.targetUid,
            targetUids: targets,
            byUid: currentUserUidRef.current,
            byName: currentUserNameRef.current,
          }),
          keepalive: true,
        }).catch(() => {});
      }
    }
    setActiveCall(null);
  }, []);

  const acceptIncomingCall = useCallback(() => {
    if (!incomingCall) return;
    handledCallRoomsRef.current.add(incomingCall.roomId);
    if (incomingCall.callDocId) {
      updateDoc(doc(db, 'calls', incomingCall.callDocId), { status: 'connected' }).catch(() => {});
    }
    realtimeClient.send({
      type: 'call:accept',
      targetUid: incomingCall.fromUid,
      roomId: incomingCall.roomId,
    });
    fetch('/api/push/call-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'accept',
        roomId: incomingCall.roomId,
        targetUid: incomingCall.fromUid,
        byUid: currentUserUidRef.current,
        byName: currentUserNameRef.current,
      }),
      keepalive: true,
    }).catch(() => {});
    setActiveCall({
      roomId: incomingCall.roomId,
      title: incomingCall.title || incomingCall.fromName,
      callType: incomingCall.callType,
      targetUid: incomingCall.fromUid,
      isOutgoing: false,
      callDocId: incomingCall.callDocId,
    });
    setIncomingCall(null);
  }, [incomingCall]);

  const declineIncomingCall = useCallback(() => {
    if (incomingCall) {
      handledCallRoomsRef.current.add(incomingCall.roomId);
      if (incomingCall.callDocId) {
        updateDoc(doc(db, 'calls', incomingCall.callDocId), { status: 'missed' }).catch(() => {});
      }
      realtimeClient.send({
        type: 'call:decline',
        targetUid: incomingCall.fromUid,
        targetUids: incomingCall.fromUid ? [incomingCall.fromUid] : [],
        roomId: incomingCall.roomId,
      });
      fetch('/api/push/call-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'decline',
          roomId: incomingCall.roomId,
          targetUid: incomingCall.fromUid,
          byUid: currentUserUidRef.current,
          byName: currentUserNameRef.current,
        }),
        keepalive: true,
      }).catch(() => {});
    }
    setIncomingCall(null);
  }, [incomingCall]);

  const markNotificationRead = useCallback(
    async (id: string) => {
      if (!uid) return;
      try {
        await updateDoc(doc(db, 'notifications', id), {
          readBy: arrayUnion(uid),
        });
      } catch {
        // ignore read sync error
      }
    },
    [uid],
  );

  const markAllNotificationsRead = useCallback(async () => {
    setChatAlerts([]);
    if (!uid) return;
    const unread = notifications.filter((n) => !n.readBy?.includes(uid));
    await Promise.allSettled(
      unread.map((n) =>
        updateDoc(doc(db, 'notifications', n.id), {
          readBy: arrayUnion(uid),
        }),
      ),
    );
  }, [notifications, uid]);

  const acceptEmergencyAlert = useCallback(
    async (item: NotificationItem) => {
      if (!uid) return;
      stopReminderSplashTone();
      acceptedEmergencyIdsRef.current.add(item.id);
      setAcceptedEmergencyTick((t) => t + 1);
      acceptEmergencyPushReminder(item.id, uid);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => {
            regs.forEach((reg) => {
              reg
                .getNotifications({ tag: `emergency-prayer-${item.id}` })
                .then((list) => list.forEach((osNotif) => osNotif.close()))
                .catch(() => {});
            });
          })
          .catch(() => {});
      }
      try {
        await updateDoc(doc(db, 'notifications', item.id), {
          acceptedBy: arrayUnion(uid),
          readBy: arrayUnion(uid),
        });
      } catch (err) {
        console.warn('Emergency accept notif update skipped:', err);
      }
      if (item.sourceType === 'prayer' && item.sourceId) {
        const actorName = (currentUserNameRef.current || 'Admin').trim().slice(0, 120) || 'Admin';
        const now = new Date().toISOString();
        updateDoc(doc(db, 'prayerRequests', item.sourceId), {
          acceptedBy: arrayUnion(uid),
          ...(isPastorOrAdmin
            ? {
                status: 'praying',
                respondedBy: actorName,
                updatedAt: now,
              }
            : {}),
        }).catch(() => {});
        if (isPastorOrAdmin) {
          void notifyPrayerAcceptedToRequester({
            prayerId: item.sourceId,
            requesterUid: item.authorId,
            requesterName: item.authorName,
            prayerDetails: item.fullDetails || item.message,
            actorUid: uid,
            actorName,
            isPastorOrAdmin,
            isPrivate: item.isPrivate,
            isEmergency: item.isEmergency,
            lang: langRef.current,
          });
        }
      }
      notify(
        langRef.current === 'hi'
          ? 'आपातकालीन प्रार्थना स्वीकार कर ली गई। रिमाइंडर बंद हो गया।'
          : 'Emergency prayer accepted. Reminder stopped.',
        'success',
      );
    },
    [uid, isPastorOrAdmin, notify],
  );

  const stopEmergencyReminder = useCallback(
    async (item: NotificationItem) => {
      if (!uid || !isAdmin) return;
      stopReminderSplashTone();
      stoppedEmergencyIdsRef.current.add(item.id);
      acceptedEmergencyIdsRef.current.add(item.id);
      setAcceptedEmergencyTick((t) => t + 1);
      const adminName = (currentUserNameRef.current || 'Admin').trim().slice(0, 120);
      const now = new Date().toISOString();
      stopEmergencyPushReminder({
        notifId: item.id,
        uid,
        stoppedBy: adminName,
        audience: item.targetUserId === 'admins' ? 'admins' : 'all',
      });
      try {
        await updateDoc(doc(db, 'notifications', item.id), {
          reminderStopped: true,
          reminderStoppedBy: adminName,
          reminderStoppedAt: now,
          acceptedBy: arrayUnion(uid),
          readBy: arrayUnion(uid),
          updatedAt: now,
        });
      } catch (err) {
        console.warn('Admin emergency stop notif update error:', err);
      }
      if (item.sourceType === 'prayer' && item.sourceId) {
        updateDoc(doc(db, 'prayerRequests', item.sourceId), {
          reminderStopped: true,
          reminderStoppedBy: adminName,
          reminderStoppedAt: now,
          acceptedBy: arrayUnion(uid),
          updatedAt: now,
        }).catch(() => {});
      }
      notify(
        langRef.current === 'hi'
          ? 'सभी उपयोगकर्ताओं के लिए 30-सेकंड का रिमाइंडर बंद कर दिया गया।'
          : '30-second emergency reminder stopped for all recipients.',
        'success',
      );
    },
    [uid, isAdmin, notify],
  );

  const stopAllEmergencyReminders = useCallback(async () => {
    if (!uid || !isAdmin) return;
    const nowMs = Date.now();
    const maxWindowMs = 5 * 60 * 1000;
    const active = notifications.filter((n) => {
      if (!n.isEmergency || n.isDeleted || n.reminderStopped) return false;
      const createdMs = Date.parse(n.createdAt || '');
      return !Number.isFinite(createdMs) || nowMs - createdMs < maxWindowMs;
    });
    if (active.length === 0) return;
    for (const item of active) {
      await stopEmergencyReminder(item);
    }
  }, [uid, isAdmin, notifications, stopEmergencyReminder]);

  // Process lock-screen Accept action once notifications finish loading
  useEffect(() => {
    if (!pendingAcceptEmergencyId || !uid) return;
    const match = notifications.find((n) => n.id === pendingAcceptEmergencyId);
    if (match) {
      setPendingAcceptEmergencyId(null);
      void acceptEmergencyAlert(match);
    }
  }, [pendingAcceptEmergencyId, notifications, uid, acceptEmergencyAlert]);

  // Open specific notification detail when opened from background Web Push notification
  useEffect(() => {
    if (!pendingOpenNotifId || !uid) return;
    const match = notifications.find((n) => n.id === pendingOpenNotifId);
    if (match) {
      setPendingOpenNotifId(null);
      if (match.isEmergency) setActiveTab('prayer');
      setPopupQueue([match]);
      setPopupIndex(0);
      if (!match.readBy?.includes(uid)) {
        void markNotificationRead(match.id);
      }
    }
  }, [pendingOpenNotifId, notifications, uid, markNotificationRead]);

  // Close OS emergency notification tags automatically on every user device if Admin stops the reminder
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const stopped = notifications.filter((n) => n.isEmergency && n.reminderStopped);
    if (stopped.length === 0) return;
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        regs.forEach((reg) => {
          stopped.forEach((n) => {
            reg
              .getNotifications({ tag: `emergency-prayer-${n.id}` })
              .then((list) => list.forEach((osNotif) => osNotif.close()))
              .catch(() => {});
          });
        });
      })
      .catch(() => {});
  }, [notifications]);

  // Compute active unaccepted Emergency Prayer alerts for THIS user (matches server 5-min reminder window)
  const pendingEmergencyAlerts = React.useMemo(() => {
    if (!uid) return [] as NotificationItem[];
    const nowMs = Date.now();
    const maxEmergencyWindowMs = 5 * 60 * 1000;
    return notifications.filter((n) => {
      if (!n.isEmergency || n.isDeleted) return false;
      if (n.reminderStopped) return false;
      if (stoppedEmergencyIdsRef.current.has(n.id)) return false;
      if (n.authorId === uid) return false;
      if ((n.acceptedBy || []).includes(uid)) return false;
      if (acceptedEmergencyIdsRef.current.has(n.id)) return false;
      if (n.targetUserId === 'admins' && !isPastorOrAdmin) return false;
      const createdMs = Date.parse(n.createdAt || '');
      if (Number.isFinite(createdMs) && nowMs - createdMs >= maxEmergencyWindowMs) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifications, uid, isPastorOrAdmin, acceptedEmergencyTick]);

  // Automatically expire active emergency alerts right at the 5-minute mark even without Firestore writes
  useEffect(() => {
    if (pendingEmergencyAlerts.length === 0) return;
    const nowMs = Date.now();
    const maxEmergencyWindowMs = 5 * 60 * 1000;
    let earliestRemainingMs = maxEmergencyWindowMs;
    for (const n of pendingEmergencyAlerts) {
      const createdMs = Date.parse(n.createdAt || '');
      if (Number.isFinite(createdMs)) {
        const remaining = createdMs + maxEmergencyWindowMs - nowMs;
        if (remaining < earliestRemainingMs) {
          earliestRemainingMs = remaining;
        }
      }
    }
    const timer = window.setTimeout(() => {
      stopReminderSplashTone();
      setAcceptedEmergencyTick((t) => t + 1);
    }, Math.max(250, earliestRemainingMs + 50));
    return () => window.clearTimeout(timer);
  }, [pendingEmergencyAlerts]);

  const pendingEmergencyKey = pendingEmergencyAlerts.map((n) => n.id).join(',');
  useEffect(() => {
    setEmergencyBannerIdx(0);
  }, [pendingEmergencyKey]);

  const safeBannerIdx =
    pendingEmergencyAlerts.length > 0
      ? Math.min(emergencyBannerIdx, pendingEmergencyAlerts.length - 1)
      : 0;
  const activeEmergencyAlert = pendingEmergencyAlerts[safeBannerIdx] || null;
  const pendingEmergencyCount = pendingEmergencyAlerts.length;

  // Repeat alert ring (2s burst) + vibration + OS notification every 30s up to 5 minutes until accepted/stopped
  useEffect(() => {
    if (pendingEmergencyAlerts.length === 0 || !uid) return;
    const raiseReminder = () => {
      const emPref = getChannelPref('emergency');
      if (!emPref.enabled) return;
      if (emPref.banner) setEmergencyBannerPulse((p) => p + 1);
      if (emPref.ringtone) playReminderSplashTone();
      if (emPref.vibrate) {
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate([400, 150, 400, 150, 400]);
          }
        } catch {
          // ignore vibration errors
        }
      }
      // Always fire ServiceWorkerRegistration.showNotification (deduplicated by shared tag with push-sw.js)
      // so Android Chrome / locked screens still ring even if Web Push was delayed or dropped.
      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        for (const alertItem of pendingEmergencyAlerts) {
          void showLocalDeviceNotification({
            title: alertItem.title,
            body: alertItem.message,
            tag: `emergency-prayer-${alertItem.id}`,
            requireInteraction: emPref.banner,
            url: `/?openNotif=${encodeURIComponent(alertItem.id)}`,
            vibrate: emPref.vibrate ? [500, 150, 500, 150, 500] : undefined,
          });
        }
      }
    };
    raiseReminder();
    const timer = window.setInterval(raiseReminder, 30_000);
    return () => {
      window.clearInterval(timer);
      stopReminderSplashTone();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingEmergencyKey, uid]);

  // Deletes ONLY from Notifications collection / user inbox — NEVER deletes source items (Events, Prayers, Donations, etc.)
  const deleteNotificationOnly = useCallback(
    async (item: NotificationItem) => {
      if (!uid) return;
      try {
        if (isPastorOrAdmin) {
          try {
            await deleteDoc(doc(db, 'notifications', item.id));
          } catch {
            await updateDoc(doc(db, 'notifications', item.id), {
              isDeleted: true,
              updatedAt: new Date().toISOString(),
            });
          }
        } else {
          await updateDoc(doc(db, 'notifications', item.id), {
            dismissedBy: arrayUnion(uid),
          });
        }
        setPopupQueue((prev) => {
          const next = prev.filter((p) => p.id !== item.id);
          setPopupIndex((i) => Math.min(i, Math.max(0, next.length - 1)));
          return next;
        });
        notify(
          langRef.current === 'hi'
            ? 'सूचना हटाई गई (मूल कार्यक्रम/जानकारी सुरक्षित है)।'
            : 'Notification removed (original record stays safe).',
          'info',
        );
      } catch (err) {
        console.error('Notification delete error:', err);
        notify(
          langRef.current === 'hi' ? 'सूचना हटाई नहीं जा सकी।' : 'Could not delete notification.',
          'error',
        );
      }
    },
    [isPastorOrAdmin, notify, uid],
  );

  const clearReadNotifications = useCallback(async () => {
    if (!uid) return;
    const targets = notifications.filter((n) => n.readBy?.includes(uid));
    if (targets.length === 0) return;
    await Promise.allSettled(
      targets.map((n) =>
        isPastorOrAdmin
          ? deleteDoc(doc(db, 'notifications', n.id)).catch(() =>
              updateDoc(doc(db, 'notifications', n.id), {
                isDeleted: true,
                updatedAt: new Date().toISOString(),
              }),
            )
          : updateDoc(doc(db, 'notifications', n.id), {
              dismissedBy: arrayUnion(uid),
            }),
      ),
    );
    notify(
      langRef.current === 'hi'
        ? `${targets.length} पुरानी सूचनाएं सूचना अनुभाग से हटाई गईं।`
        : `Cleared ${targets.length} old notifications.`,
      'info',
    );
  }, [isPastorOrAdmin, notifications, notify, uid]);

  const dismissAlertBanner = useCallback(() => {
    setAlertBanner(null);
  }, []);

  const openAlertBannerDetails = useCallback(() => {
    if (!alertBanner || alertBanner.items.length === 0) return;
    const items = alertBanner.items;
    setAlertBanner(null);
    setPopupQueue(items);
    setPopupIndex(0);
    if (uid && !items[0].readBy?.includes(uid)) {
      void markNotificationRead(items[0].id);
    }
  }, [alertBanner, markNotificationRead, uid]);

  const setPopupIndexTracked = useCallback(
    (idx: number) => {
      setPopupIndex(idx);
      const target = popupQueue[idx];
      if (uid && target && !target.readBy?.includes(uid)) {
        void markNotificationRead(target.id);
      }
    },
    [markNotificationRead, popupQueue, uid],
  );

  const openNotificationDetail = useCallback(
    (item: NotificationItem) => {
      if (uid) persistSeenPopupId(uid, item.id);
      setAlertBanner(null);
      setPopupQueue([item]);
      setPopupIndex(0);
      if (uid && !item.readBy?.includes(uid)) {
        void markNotificationRead(item.id);
      }
    },
    [markNotificationRead, persistSeenPopupId, uid],
  );

  const closeNotificationDetail = useCallback(() => {
    const activeItem = popupQueue[popupIndex];
    if (uid && activeItem && !activeItem.readBy?.includes(uid)) {
      void markNotificationRead(activeItem.id);
    }
    setPopupQueue([]);
    setPopupIndex(0);
  }, [markNotificationRead, popupIndex, popupQueue, uid]);

  const handleLogout = useCallback(async () => {
    const prevUid = firebaseUser?.uid;
    removeStoredPermanentSession(prevUid);
    if (prevUid) {
      safeRemoveStorage('local', `semariya_profile_${prevUid}`);
      safeRemoveStorage('local', `semariya_chat_alerts_${prevUid}`);
      void unsubscribeBackgroundPush(prevUid);
    }
    try {
      if (typeof caches !== 'undefined') {
        const cache = await caches.open('semariya-push-meta');
        await cache.delete('/__push_missed_chats__');
        await cache.delete('/__push_badge__');
      }
    } catch {}
    stopAllAlertSounds();
    realtimeClient.disconnect();
    try {
      await signOut(auth);
    } catch {}
    setFirebaseUser(null);
    setProfile(null);
    setRole('member');
    setBlockedByMeUids(new Set());
    setBlockedMeUids(new Set());
    setProfileSynced(false);
    setBackgroundPushActive(false);
    setActiveTab('home');
    setAlertBanner(null);
    setPopupQueue([]);
    setBellDrawerOpen(false);
    setLiveChatAlert(null);
    setChatAlerts([]);
    setAuthReady(true);
  }, [firebaseUser?.uid]);

  const unreadNotificationCount = React.useMemo(
    () => (uid ? notifications.filter((n) => !n.readBy?.includes(uid)).length + unreadChatCount : 0),
    [notifications, uid, unreadChatCount],
  );

  // Sync numeric unread badge directly on OS app icon & SW cache
  useEffect(() => {
    try {
      const nav = navigator as Navigator & {
        setAppBadge?: (count?: number) => Promise<void>;
        clearAppBadge?: () => Promise<void>;
      };
      if (unreadNotificationCount > 0) {
        if (typeof nav.setAppBadge === 'function') {
          nav.setAppBadge(unreadNotificationCount).catch(() => {});
        }
      } else if (typeof nav.clearAppBadge === 'function') {
        nav.clearAppBadge().catch(() => {});
      }
      if (typeof caches !== 'undefined') {
        caches
          .open('semariya-push-meta')
          .then((cache) =>
            cache.put(
              '/__push_badge__',
              new Response(JSON.stringify({ count: unreadNotificationCount }), {
                headers: { 'Content-Type': 'application/json' },
              }),
            ),
          )
          .catch(() => {});
      }
    } catch {
      // ignore unsupported badge API
    }
  }, [unreadNotificationCount]);

  const popupNotification = popupQueue[popupIndex] || null;

  const contextValue = React.useMemo<AppContextValue>(
    () => ({
      authReady,
      firebaseUser,
      profile,
      role,
      isSuperAdmin,
      isAdmin,
      isPastorOrAdmin,
      lang,
      setLang,
      darkMode,
      toggleDarkMode,
      activeTab,
      setActiveTab,
      onlineUsers,
      lastSeenMap,
      activeCall,
      startCall,
      endCall,
      incomingCall,
      acceptIncomingCall,
      declineIncomingCall,
      profileSynced,
      refreshProfile,
      notify,
      handleLogout,
      applyAuthUser,
      lockdownEnabled,
      toggleLockdown,
      checkLockdownFresh,
      authInitError,
      clearAuthInitError,
      notifications,
      unreadNotificationCount,
      alertBanner,
      dismissAlertBanner,
      openAlertBannerDetails,
      bellDrawerOpen,
      setBellDrawerOpen,
      popupNotification,
      popupQueue,
      popupIndex,
      setPopupIndex: setPopupIndexTracked,
      openNotificationDetail,
      closeNotificationDetail,
      markNotificationRead,
      markAllNotificationsRead,
      acceptEmergencyAlert,
      stopEmergencyReminder,
      stopAllEmergencyReminders,
      pendingEmergencyCount,
      deleteNotificationOnly,
      clearReadNotifications,
      unreadChatCount,
      clearUnreadChatCount,
      clearChatAlertsForConv,
      chatAlerts,
      dismissChatAlert,
      openChatAlert,
      pendingOpenConvId,
      setPendingOpenConvId,
      activeConvId,
      setActiveConvId,
      backgroundPushSupported,
      backgroundPushActive,
      notificationPermission,
      isInIframe,
      enableBackgroundPush,
      disableBackgroundPush,
      testBackgroundPush,
      registerBackHandler,
      runTopBackHandler,
      pushBackState,
      setPushBackStateImpl,
      authTokenTick,
      blockedByMeUids,
      blockedMeUids,
      blockedAnyUids,
      blockUser,
      unblockUser,
    }),
    [
      authReady,
      firebaseUser,
      profile,
      role,
      isSuperAdmin,
      isAdmin,
      isPastorOrAdmin,
      lang,
      setLang,
      darkMode,
      toggleDarkMode,
      activeTab,
      onlineUsers,
      lastSeenMap,
      activeCall,
      startCall,
      endCall,
      incomingCall,
      acceptIncomingCall,
      declineIncomingCall,
      profileSynced,
      refreshProfile,
      notify,
      handleLogout,
      applyAuthUser,
      lockdownEnabled,
      toggleLockdown,
      checkLockdownFresh,
      authInitError,
      clearAuthInitError,
      notifications,
      unreadNotificationCount,
      alertBanner,
      dismissAlertBanner,
      openAlertBannerDetails,
      bellDrawerOpen,
      popupNotification,
      popupQueue,
      popupIndex,
      setPopupIndexTracked,
      openNotificationDetail,
      closeNotificationDetail,
      markNotificationRead,
      markAllNotificationsRead,
      acceptEmergencyAlert,
      stopEmergencyReminder,
      stopAllEmergencyReminders,
      pendingEmergencyCount,
      deleteNotificationOnly,
      clearReadNotifications,
      unreadChatCount,
      clearUnreadChatCount,
      clearChatAlertsForConv,
      chatAlerts,
      dismissChatAlert,
      openChatAlert,
      pendingOpenConvId,
      activeConvId,
      backgroundPushSupported,
      backgroundPushActive,
      notificationPermission,
      isInIframe,
      enableBackgroundPush,
      disableBackgroundPush,
      testBackgroundPush,
      registerBackHandler,
      runTopBackHandler,
      pushBackState,
      setPushBackStateImpl,
      authTokenTick,
      blockedByMeUids,
      blockedMeUids,
      blockedAnyUids,
      blockUser,
      unblockUser,
    ],
  );

  return (
    <AppContext.Provider value={contextValue}>
      {children}
      {/* Isolated Incoming Call Ringtone Modal (keeps 500ms countdown ticks isolated from context tree) */}
      {incomingCall && (
        <IncomingCallModal
          incomingCall={incomingCall}
          lang={lang}
          ringSoundBlocked={ringSoundBlocked}
          onEnableRing={() => {
            unlockSoundNow();
            incomingRingStopRef.current?.();
            const nextStop = startIncomingCallRingtone((blocked) => {
              setRingSoundBlocked(blocked);
            });
            incomingRingStopRef.current = nextStop;
            setRingSoundBlocked(false);
          }}
          onDecline={declineIncomingCall}
          onAccept={acceptIncomingCall}
        />
      )}

      {/* Live 5s Incoming Message / Friend Request Pop-up Banner (saves in Bell icon after 5s) */}
      {liveChatAlert && !incomingCall && (
        <div
          key={liveChatAlert.id}
          role="status"
          aria-live="polite"
          className={`fixed left-1/2 -translate-x-1/2 z-[89] w-[calc(100vw-1.5rem)] max-w-lg rounded-2xl bg-white dark:bg-[#191C20] border-2 border-emerald-700 dark:border-emerald-500 shadow-2xl overflow-hidden transition-all animate-fadeIn ${
            alertBanner && alertBanner.items.length > 0 && !bellDrawerOpen && !popupNotification
              ? 'top-28'
              : 'top-3'
          }`}
        >
          <div className="p-3.5 sm:p-4 space-y-2">
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                  <span className="truncate">
                    {liveChatAlert.kind === 'friend_request'
                      ? lang === 'hi' ? '🤝 नया मित्र अनुरोध' : '🤝 New Mitra Request'
                      : lang === 'hi' ? `💬 नया संदेश — ${liveChatAlert.fromName}` : `💬 Message — ${liveChatAlert.fromName}`}
                  </span>
                </div>
                <p className="text-xs text-[#181B20] dark:text-slate-100 mt-1 line-clamp-2 font-medium">
                  {liveChatAlert.preview}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLiveChatAlert(null)}
                className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-white px-1.5 py-0.5 cursor-pointer shrink-0"
                aria-label="Dismiss"
              >
                ✕
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[10px] font-semibold text-[#5B6270] dark:text-slate-400">
                {lang === 'hi' ? '5 सेकंड में बेल आइकन में सेव होगा' : 'Saves in Bell icon in 5s'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLiveChatAlert(null)}
                  className="px-3 py-1 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[11px] font-medium cursor-pointer"
                >
                  {lang === 'hi' ? 'बाद में' : 'Later'}
                </button>
                <button
                  type="button"
                  onClick={() => openChatAlert(liveChatAlert)}
                  className="px-3.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold cursor-pointer"
                >
                  {lang === 'hi' ? 'चैट खोलें' : 'Open Chat'}
                </button>
              </div>
            </div>
          </div>
          <div className="h-1 w-full bg-emerald-100 dark:bg-emerald-950/70">
            <div className="h-full bg-emerald-600 dark:bg-emerald-400 animate-shrink5s origin-left" />
          </div>
        </div>
      )}

      {/* Sticky Emergency Prayer 30s Reminder Banner (reuses the single notification — never duplicates list) */}
      {activeEmergencyAlert && !incomingCall && (
        <div
          key={`emerg-${activeEmergencyAlert.id}-${emergencyBannerPulse}`}
          className="fixed top-3 left-1/2 -translate-x-1/2 z-[92] w-[calc(100vw-1.5rem)] max-w-md rounded-2xl bg-[#FFF5F5] dark:bg-[#2A1416] border-2 border-red-600 shadow-2xl p-4 space-y-2.5 animate-fadeIn"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wide text-red-700 dark:text-red-400">
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-red-600 animate-ping" />
                  <span>
                    {lang === 'hi'
                      ? `आपातकालीन प्रार्थना (${pendingEmergencyCount})`
                      : `Emergency Prayer (${pendingEmergencyCount})`}
                  </span>
                  {activeEmergencyAlert.isPrivate && (
                    <span className="px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-900/50 text-[10px]">
                      {lang === 'hi' ? 'निजी' : 'Private'}
                    </span>
                  )}
                </div>
                {pendingEmergencyCount > 1 && (
                  <div className="flex items-center gap-1 normal-case">
                    <button
                      type="button"
                      onClick={() =>
                        setEmergencyBannerIdx((idx) => (idx - 1 + pendingEmergencyCount) % pendingEmergencyCount)
                      }
                      className="px-1.5 py-0.5 rounded border border-red-300 dark:border-red-800 bg-white dark:bg-[#191C20] cursor-pointer"
                    >
                      ‹
                    </button>
                    <span className="font-mono text-[10px]">
                      {safeBannerIdx + 1}/{pendingEmergencyCount}
                    </span>
                    <button
                      type="button"
                      onClick={() => setEmergencyBannerIdx((idx) => (idx + 1) % pendingEmergencyCount)}
                      className="px-1.5 py-0.5 rounded border border-red-300 dark:border-red-800 bg-white dark:bg-[#191C20] cursor-pointer"
                    >
                      ›
                    </button>
                  </div>
                )}
              </div>
              <div className="text-sm font-bold text-[#181B20] dark:text-white mt-0.5 truncate">
                {activeEmergencyAlert.title}
              </div>
              <p className="text-xs text-[#475060] dark:text-slate-200 mt-0.5 line-clamp-2">
                {activeEmergencyAlert.message}
              </p>
              <p className="text-[10px] font-medium text-red-700/80 dark:text-red-300 mt-1">
                {lang === 'hi'
                  ? 'स्वीकार करने, एडमिन द्वारा बंद करने या 5 मिनट पूरे होने तक हर 30 सेकंड में 2 सेकंड अलर्ट बजेगा।'
                  : '2s alert every 30s until accepted, stopped by Admin, or 5m elapses.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
            {isAdmin && (
              <button
                type="button"
                onClick={() => void stopEmergencyReminder(activeEmergencyAlert)}
                className="px-3 py-2 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer"
              >
                {lang === 'hi' ? 'सबका अलर्ट बंद करें' : 'Stop for All'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveTab('prayer');
                openNotificationDetail(activeEmergencyAlert);
              }}
              className="px-3 py-2 rounded-xl border border-red-300 dark:border-red-800 bg-white dark:bg-[#191C20] text-xs font-semibold text-red-700 dark:text-red-300 cursor-pointer"
            >
              {lang === 'hi' ? 'देखें' : 'View'}
            </button>
            <button
              type="button"
              onClick={() => void acceptEmergencyAlert(activeEmergencyAlert)}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer shadow-sm"
            >
              {lang === 'hi' ? '✓ स्वीकार करें' : '✓ Accept'}
            </button>
          </div>
        </div>
      )}

      {/* Toast Stack */}
      <div className="fixed top-4 right-4 z-[90] flex flex-col gap-2 max-w-xs w-full pointer-events-none">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto rounded-xl px-4 py-3 text-sm font-medium shadow-lg border transition-all ${
              toast.tone === 'error'
                ? 'bg-red-700 text-white border-red-800'
                : toast.tone === 'success'
                ? 'bg-emerald-800 text-white border-emerald-900'
                : 'bg-[#1E3A5F] text-white border-[#142944]'
            }`}
          >
            {toast.text}
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
};

interface IncomingCallModalProps {
  incomingCall: IncomingCall;
  lang: AppLang;
  ringSoundBlocked: boolean;
  onEnableRing: () => void;
  onDecline: () => void;
  onAccept: () => void;
}

const IncomingCallModal: React.FC<IncomingCallModalProps> = React.memo(
  ({ incomingCall, lang, ringSoundBlocked, onEnableRing, onDecline, onAccept }) => {
    const [secondsLeft, setSecondsLeft] = useState<number>(() => {
      const targetExpiry =
        typeof incomingCall.expiresAt === 'number' && incomingCall.expiresAt > Date.now()
          ? incomingCall.expiresAt
          : Date.now() + (incomingCall.timeoutMs || CALL_RING_TIMEOUT_MS);
      return Math.max(0, Math.ceil((targetExpiry - Date.now()) / 1000));
    });

    useEffect(() => {
      const targetExpiry =
        typeof incomingCall.expiresAt === 'number' && incomingCall.expiresAt > Date.now()
          ? incomingCall.expiresAt
          : Date.now() + (incomingCall.timeoutMs || CALL_RING_TIMEOUT_MS);
      const tick = () => {
        setSecondsLeft(Math.max(0, Math.ceil((targetExpiry - Date.now()) / 1000)));
      };
      tick();
      const id = window.setInterval(tick, 500);
      return () => window.clearInterval(id);
    }, [incomingCall.roomId, incomingCall.expiresAt, incomingCall.timeoutMs]);

    return (
      <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/80 p-4 animate-fadeIn">
        <div className="w-full max-w-sm rounded-3xl bg-[#191C20] border border-[#2A2E35] p-6 text-white text-center shadow-2xl space-y-5">
          <div className="w-20 h-20 rounded-full bg-[#1E3A5F] flex items-center justify-center mx-auto text-2xl font-bold border-4 border-[#C59D5F] animate-bounce">
            {incomingCall.fromName.slice(0, 1).toUpperCase()}
          </div>
          <div>
            <div className="text-xs uppercase tracking-wider text-[#C59D5F] font-semibold">
              {incomingCall.callType.includes('video')
                ? lang === 'hi' ? '📹 वीडियो कॉल आ रही है' : 'Incoming Video Call'
                : lang === 'hi' ? '📞 ऑडियो कॉल आ रही है' : 'Incoming Audio Call'}
            </div>
            <div className="text-2xl font-bold mt-1">{incomingCall.fromName}</div>
            <div className="text-xs text-slate-400 mt-1">
              {incomingCall.title || (lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री' : 'Semariya Church Ministry')}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/10 text-amber-300 text-xs font-semibold">
                {lang === 'hi'
                  ? `रिंग समाप्त होने में ${secondsLeft}s`
                  : `Auto-ends in ${secondsLeft}s`}
              </div>
              {ringSoundBlocked && (
                <button
                  type="button"
                  onClick={onEnableRing}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#C59D5F] text-[#142944] text-xs font-bold cursor-pointer"
                >
                  {lang === 'hi' ? '🔊 रिंगटोन चालू करें' : '🔊 Enable Ring'}
                </button>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={onDecline}
              className="py-3.5 rounded-2xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer transition-colors shadow-lg"
            >
              {lang === 'hi' ? 'अस्वीकार करें' : 'Decline'}
            </button>
            <button
              type="button"
              onClick={onAccept}
              className="py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold cursor-pointer transition-colors shadow-lg"
            >
              {lang === 'hi' ? 'कॉल उठाएं' : 'Accept'}
            </button>
          </div>
        </div>
      </div>
    );
  },
);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
