import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Camera,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Flag,
  Forward,
  Image as ImageIcon,
  Link2,
  Lock,
  LogOut,
  MapPin,
  MessageCircle,
  Mic,
  Music,
  Paperclip,
  Phone,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  Share2,
  Shield,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType, uploadFileToServer } from '../lib/firebase';
import { formatTime, inferMediaKind, isSafeUrl, makeId } from '../lib/utils';
import { realtimeClient } from '../lib/realtime';
import { sendBackgroundPushEvent } from '../lib/backgroundPush';
import { getPresenceInfo } from '../lib/presence';
import { useApp } from '../components/AppContext';
import { suppressFocusShield } from '../components/GlobalScreenshotShield';
import { shareItemsToOtherApps } from '../lib/media';
import { MediaEditorModal } from '../components/MediaEditorModal';
import { CameraCaptureModal } from '../components/CameraCaptureModal';
import { LiveLocationMapModal } from '../components/LiveLocationMapModal';
import {
  MediaAudio,
  MediaImage,
  MediaPreviewModal,
  MediaVideo,
  type PreviewAsset,
} from '../components/MediaPreview';
import { UserAvatar } from '../components/UserAvatar';
import { MemberProfileModal } from '../components/MemberProfileModal';
import type { CallLog, ChatMessage, Conversation, FriendRequest, PublicProfile } from '../types/models';

// In-memory directory cache for instant tab switching
let cachedDirectory: { uid: string; at: number; items: PublicProfile[] } | null = null;
const DIRECTORY_CACHE_TTL_MS = 3 * 60 * 1000;

function buildCallShareLink(roomId: string, type: 'audio' | 'video' | 'group_audio' | 'group_video', title: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const params = new URLSearchParams({
    call: roomId,
    type,
    title: title.slice(0, 80),
  });
  return `${origin}/?${params.toString()}`;
}

function parseCallInput(raw: string): { roomId: string; callType: 'audio' | 'video' | 'group_audio' | 'group_video'; title: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.includes('?call=')) {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://local.app/${trimmed.replace(/^\//, '')}`);
      const room = (url.searchParams.get('call') || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      if (!room) return null;
      const t = url.searchParams.get('type');
      const callType =
        t === 'audio' || t === 'video' || t === 'group_audio' || t === 'group_video' ? t : 'group_video';
      const title = (url.searchParams.get('title') || 'Church Call').slice(0, 80);
      return { roomId: room, callType, title };
    }
  } catch {
    // Fall through
  }
  const cleanCode = trimmed.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!cleanCode) return null;
  return { roomId: cleanCode, callType: 'group_video', title: 'Church Call' };
}

function extractFirstUrl(raw: string): string | undefined {
  if (!raw) return undefined;
  const match = raw.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
  if (!match) return undefined;
  const candidate = match[0].replace(/[.,!?;:)]+$/, '');
  return isSafeUrl(candidate) ? candidate.slice(0, 600) : undefined;
}

function buildMapLink(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function getChatClearedAfter(uid: string, convId: string): string {
  try {
    return window.localStorage.getItem(`semariya_chat_cleared_${uid}_${convId}`) || '';
  } catch {
    return '';
  }
}

function setChatClearedAfter(uid: string, convId: string, iso: string): void {
  try {
    window.localStorage.setItem(`semariya_chat_cleared_${uid}_${convId}`, iso);
  } catch {
    // ignore storage errors
  }
}

function getHiddenMessageIds(uid: string, convId: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(`semariya_hidden_msgs_${uid}_${convId}`);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function addHiddenMessageIds(uid: string, convId: string, ids: string[]): Set<string> {
  const next = getHiddenMessageIds(uid, convId);
  ids.forEach((id) => next.add(id));
  try {
    window.localStorage.setItem(`semariya_hidden_msgs_${uid}_${convId}`, JSON.stringify(Array.from(next).slice(-1000)));
  } catch {
    // ignore storage errors
  }
  return next;
}

function getMessageLink(msg: ChatMessage): string {
  if (msg.linkUrl && isSafeUrl(msg.linkUrl)) return msg.linkUrl;
  const fromText = extractFirstUrl(msg.text || '');
  if (fromText) return fromText;
  if (typeof msg.locationLat === 'number' && typeof msg.locationLng === 'number') {
    return buildMapLink(msg.locationLat, msg.locationLng);
  }
  return '';
}

function formatMessageCopyText(msgs: ChatMessage[]): string {
  const active = msgs.filter((m) => !m.isDeleted);
  if (active.length === 0) return '';
  const parts = active
    .map((m) => {
      const chunks: string[] = [];
      if (m.text?.trim()) chunks.push(m.text.trim());
      if (m.linkUrl && isSafeUrl(m.linkUrl) && !(m.text || '').includes(m.linkUrl)) {
        chunks.push(m.linkUrl);
      }
      if (typeof m.locationLat === 'number' && typeof m.locationLng === 'number') {
        const mapUrl = buildMapLink(m.locationLat, m.locationLng);
        chunks.push(`${m.locationLabel || 'Location'}: ${mapUrl}`);
      }
      if (m.attachmentUrl && isSafeUrl(m.attachmentUrl)) {
        chunks.push(m.attachmentName ? `${m.attachmentName}: ${m.attachmentUrl}` : m.attachmentUrl);
      }
      const body = chunks.join('\n').trim();
      if (!body) return '';
      return active.length > 1 ? `${m.senderName}: ${body}` : body;
    })
    .filter(Boolean);
  return parts.join('\n\n');
}

type LocalChatMessage = ChatMessage & {
  _optimistic?: boolean;
  _status?: 'sending' | 'sent' | 'failed';
  _retryFile?: File;
  _retryPreviewUrl?: string;
  _retryConvId?: string;
  _retryPayload?: {
    body: string;
    attachmentUrl?: string;
    attachmentName?: string;
    attachmentType?: string;
    locationLat?: number;
    locationLng?: number;
    locationLabel?: string;
    linkUrl?: string;
    forwarded?: boolean;
  };
  _errorText?: string;
};

type ChatConfirmAction =
  | { kind: 'conversation'; conv: Conversation }
  | { kind: 'conversations_bulk'; convs: Conversation[] }
  | { kind: 'exit_group'; conv: Conversation }
  | { kind: 'delete_group'; conv: Conversation }
  | { kind: 'unsend_message'; msg: ChatMessage }
  | { kind: 'unsend_bulk'; msgIds: string[] }
  | { kind: 'delete_messages'; msgIds: string[]; canUnsendAll: boolean }
  | { kind: 'call_log'; callLogId: string }
  | { kind: 'call_logs_bulk'; ids: string[]; label: string }
  | { kind: 'block_user'; targetUid: string; targetName: string }
  | { kind: 'unblock_user'; targetUid: string; targetName: string };

export const ChatView: React.FC = () => {
  const {
    authReady,
    authTokenTick,
    firebaseUser,
    profile,
    isAdmin,
    isSuperAdmin,
    isPastorOrAdmin,
    lang,
    notify,
    onlineUsers,
    lastSeenMap,
    blockedByMeUids,
    blockedMeUids,
    blockedAnyUids,
    blockUser,
    unblockUser,
    startCall,
    pendingOpenConvId,
    setPendingOpenConvId,
    setActiveConvId,
    activeTab,
    setActiveTab,
    clearChatAlertsForConv,
    registerBackHandler,
    pushBackState,
  } = useApp();

  const uid = firebaseUser?.uid || null;
  const markedSeenMsgIdsRef = useRef<Set<string>>(new Set());

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [showLiveMap, setShowLiveMap] = useState(false);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [selectedConv, setSelectedConv] = useState<Conversation | null>(null);
  const [lastReadMap, setLastReadMap] = useState<Record<string, string>>(() => {
    if (!uid) return {};
    try {
      const raw = window.localStorage.getItem(`semariya_last_reads_${uid}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    if (!uid) {
      setLastReadMap({});
      return;
    }
    try {
      const raw = window.localStorage.getItem(`semariya_last_reads_${uid}`);
      setLastReadMap(raw ? JSON.parse(raw) : {});
    } catch {
      setLastReadMap({});
    }
  }, [uid]);

  const handleSelectConv = useCallback(
    (conv: Conversation) => {
      if (!selectedConv && typeof window !== 'undefined' && window.innerWidth < 1024) {
        pushBackState();
      }
      setSelectedConv(conv);
      setViewMode('chats');
      if (uid) {
        const now = new Date().toISOString();
        setLastReadMap((prev) => {
          const next = { ...prev, [conv.id]: now };
          try {
            window.localStorage.setItem(`semariya_last_reads_${uid}`, JSON.stringify(next));
          } catch {
            // ignore storage quota errors
          }
          return next;
        });
      }
      clearChatAlertsForConv(conv.id);
    },
    [uid, clearChatAlertsForConv, pushBackState, selectedConv],
  );

  useEffect(() => {
    if (activeTab !== 'chat' || !selectedConv) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) return;
    return registerBackHandler(() => {
      setSelectedConv(null);
      return true;
    });
  }, [activeTab, selectedConv, registerBackHandler]);
  const [messages, setMessages] = useState<LocalChatMessage[]>([]);
  const [directory, setDirectory] = useState<PublicProfile[]>(() =>
    cachedDirectory && cachedDirectory.uid === firebaseUser?.uid ? cachedDirectory.items : [],
  );
  const [friendReqs, setFriendReqs] = useState<FriendRequest[]>([]);
  const [loadingDirectory, setLoadingDirectory] = useState(false);
  const [loadingChats, setLoadingChats] = useState(true);
  const [listenerRetryTick, setListenerRetryTick] = useState(0);
  const prevUidRef = useRef<string | null>(uid);
  const [profileModalTarget, setProfileModalTarget] = useState<{
    uid: string;
    profile?: PublicProfile | null;
  } | null>(null);
  const openMemberProfile = useCallback(
    (targetUid: string | undefined | null, initial?: PublicProfile | null) => {
      if (!isPastorOrAdmin || !targetUid) return;
      setProfileModalTarget({ uid: targetUid, profile: initial || null });
    },
    [isPastorOrAdmin],
  );
  const [callLogs, setCallLogs] = useState<CallLog[]>([]);
  const [adminCallScope, setAdminCallScope] = useState<'mine' | 'all'>('mine');
  const [viewMode, setViewMode] = useState<'chats' | 'calls' | 'history'>('chats');
  const [clearedMap, setClearedMap] = useState<Record<string, string>>({});
  const [confirmDialog, setConfirmDialog] = useState<ChatConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // WhatsApp-style Long-Press Multi-Select (NO permanent checkboxes in chat list!)
  const [selectedConvIds, setSelectedConvIds] = useState<Set<string>>(new Set());
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(new Set());
  const [selectedCallIds, setSelectedCallIds] = useState<Set<string>>(new Set());
  const [selectedMsgIds, setSelectedMsgIds] = useState<Set<string>>(new Set());
  const [messageSelectMode, setMessageSelectMode] = useState(false);
  const [actionSheetMsg, setActionSheetMsg] = useState<ChatMessage | null>(null);
  const [hiddenMsgIds, setHiddenMsgIds] = useState<Set<string>>(new Set());

  // Forward To modal state
  const [forwardMessages, setForwardMessages] = useState<ChatMessage[]>([]);
  const [forwardSearch, setForwardSearch] = useState('');
  const [forwardConvIds, setForwardConvIds] = useState<Set<string>>(new Set());
  const [forwardFriendUids, setForwardFriendUids] = useState<Set<string>>(new Set());
  const [forwardingBusy, setForwardingBusy] = useState(false);
  const [sharingExternal, setSharingExternal] = useState(false);

  // Group chat creation & WhatsApp-style Group Info / Admin controls
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [groupExtraUids, setGroupExtraUids] = useState<Set<string>>(new Set());
  const [groupMemberSearch, setGroupMemberSearch] = useState('');
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [groupEditTitle, setGroupEditTitle] = useState('');
  const [groupInfoSearch, setGroupInfoSearch] = useState('');
  const [groupBusyUid, setGroupBusyUid] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<{
    targetType: 'user' | 'group' | 'message';
    targetId: string;
    label: string;
  } | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reportingBusy, setReportingBusy] = useState(false);

  // Attach menu & Location share state
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [locationModalOpen, setLocationModalOpen] = useState(false);
  const [locationLabelInput, setLocationLabelInput] = useState('');
  const [locationLoading, setLocationLoading] = useState(false);

  // Search filters
  const [memberSearch, setMemberSearch] = useState('');
  const [historySearch, setHistorySearch] = useState('');

  // Multi-select Mitra Group Call state (Calls tab)
  const [selectedMitraUids, setSelectedMitraUids] = useState<string[]>([]);
  const [groupCallTitle, setGroupCallTitle] = useState('');

  // Admin / Pastor Only Meeting / Call Link create + Join by link state
  const [customCallTitle, setCustomCallTitle] = useState('');
  const [customCallType, setCustomCallType] = useState<'group_video' | 'group_audio'>('group_video');
  const [generatedLink, setGeneratedLink] = useState<{ roomId: string; url: string; title: string; callType: 'group_video' | 'group_audio' } | null>(null);
  const [joinLinkInput, setJoinLinkInput] = useState('');
  const [copiedId, setCopiedId] = useState('');

  // Composer state
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [sending, setSending] = useState(false);
  const [uploadingLabel, setUploadingLabel] = useState('');
  const [previewAsset, setPreviewAsset] = useState<PreviewAsset | null>(null);
  interface PendingFileItem {
    id: string;
    file: File;
    caption: string;
    previewUrl: string;
  }
  const [pendingFiles, setPendingFiles] = useState<PendingFileItem[]>([]);
  const [activeUploadIndex, setActiveUploadIndex] = useState<number>(0);
  const [editingImageFile, setEditingImageFile] = useState<File | null>(null);

  const appendPendingFiles = useCallback((newFiles: File[], defaultCaption = '') => {
    if (newFiles.length === 0) return;
    const items: PendingFileItem[] = newFiles.map((file) => ({
      id: makeId(),
      file,
      caption: defaultCaption,
      previewUrl: URL.createObjectURL(file),
    }));
    setPendingFiles((prev) => [...prev, ...items]);
    suppressFocusShield(25000);
  }, []);

  const removePendingFile = useCallback((index: number) => {
    setPendingFiles((prev) => {
      const target = prev[index];
      if (target) {
        try {
          URL.revokeObjectURL(target.previewUrl);
        } catch {}
      }
      return prev.filter((_, idx) => idx !== index);
    });
    setActiveUploadIndex((prev) => (prev >= index ? Math.max(0, prev - 1) : prev));
  }, []);

  const clearAllPendingFiles = useCallback(() => {
    setPendingFiles((prev) => {
      prev.forEach((item) => {
        try {
          URL.revokeObjectURL(item.previewUrl);
        } catch {}
      });
      return [];
    });
    setActiveUploadIndex(0);
    setEditingImageFile(null);
  }, []);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const recordCancelledRef = useRef(false);
  const chunksRef = useRef<Blob[]>([]);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const lastConvIdRef = useRef<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressAtRef = useRef<number>(0);
  const touchOriginRef = useRef<{ x: number; y: number } | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const chatInputRef = useRef<HTMLInputElement | null>(null);
  const swipeReplyRef = useRef<{
    msgId: string;
    startX: number;
    startY: number;
    axis: 'none' | 'x' | 'y';
    dx: number;
    ready: boolean;
    vibrated: boolean;
  } | null>(null);
  const swipeSuppressedAtRef = useRef<number>(0);
  const [swipeReplyUi, setSwipeReplyUi] = useState<{ id: string; dx: number; ready: boolean } | null>(null);

  const isSwipeSuppressed = useCallback(() => {
    return Date.now() - swipeSuppressedAtRef.current < 350;
  }, []);

  const triggerReplyForMessage = useCallback((msg: ChatMessage) => {
    setReplyTo(msg);
    window.setTimeout(() => {
      try {
        chatInputRef.current?.focus();
      } catch {
        // ignore focus errors on restricted webviews
      }
    }, 35);
  }, []);

  // WhatsApp-style real-time typing indicators keyed by convId -> fromUid -> { name, expiresAt }
  const [typingMap, setTypingMap] = useState<Record<string, Record<string, { name: string; expiresAt: number }>>>({});
  const lastTypingSentAtRef = useRef<number>(0);
  const lastTypingConvRef = useRef<string | null>(null);
  const typingIdleTimerRef = useRef<number | null>(null);

  const sendTypingSignal = useCallback(
    (conv: Conversation | null, isTyping: boolean) => {
      if (!conv || !uid) return;
      const targets = conv.participantIds.filter((id) => id !== uid);
      if (targets.length === 0) return;
      realtimeClient.send({
        type: 'chat:typing',
        convId: conv.id,
        targetUids: targets,
        isTyping,
      });
    },
    [uid],
  );

  const stopTypingNow = useCallback(
    (conv?: Conversation | null) => {
      if (typingIdleTimerRef.current) {
        window.clearTimeout(typingIdleTimerRef.current);
        typingIdleTimerRef.current = null;
      }
      const target = conv ?? null;
      if (lastTypingConvRef.current && target && lastTypingConvRef.current === target.id) {
        sendTypingSignal(target, false);
        lastTypingConvRef.current = null;
        lastTypingSentAtRef.current = 0;
      } else if (!target) {
        lastTypingConvRef.current = null;
        lastTypingSentAtRef.current = 0;
      }
    },
    [sendTypingSignal],
  );

  const notifyUserTyping = useCallback(
    (conv: Conversation | null, value: string) => {
      if (!conv || !uid) return;
      if (!value.trim()) {
        stopTypingNow(conv);
        return;
      }
      const now = Date.now();
      if (lastTypingConvRef.current !== conv.id || now - lastTypingSentAtRef.current > 2100) {
        sendTypingSignal(conv, true);
        lastTypingSentAtRef.current = now;
        lastTypingConvRef.current = conv.id;
      }
      if (typingIdleTimerRef.current) {
        window.clearTimeout(typingIdleTimerRef.current);
      }
      typingIdleTimerRef.current = window.setTimeout(() => {
        sendTypingSignal(conv, false);
        lastTypingConvRef.current = null;
        lastTypingSentAtRef.current = 0;
        typingIdleTimerRef.current = null;
      }, 2800);
    },
    [uid, sendTypingSignal, stopTypingNow],
  );

  useEffect(() => {
    const unsub = realtimeClient.subscribe((msg) => {
      const type = String(msg.type || '');
      if (type === 'chat:typing') {
        const convId = String(msg.convId || '');
        const fromUid = String(msg.fromUid || '');
        const fromName = String(msg.fromName || '').trim();
        const isTyping = Boolean(msg.isTyping);
        if (!convId || !fromUid || fromUid === uid || blockedAnyUids.has(fromUid)) return;
        setTypingMap((prev) => {
          const currentConv = prev[convId] ? { ...prev[convId] } : {};
          if (isTyping) {
            currentConv[fromUid] = { name: fromName, expiresAt: Date.now() + 4500 };
            return { ...prev, [convId]: currentConv };
          }
          if (!(fromUid in currentConv)) return prev;
          delete currentConv[fromUid];
          const next = { ...prev };
          if (Object.keys(currentConv).length === 0) delete next[convId];
          else next[convId] = currentConv;
          return next;
        });
      } else if (type === 'chat:new-message') {
        const convId = String(msg.convId || '');
        const fromUid = String(msg.fromUid || '');
        if (!convId || !fromUid) return;
        setTypingMap((prev) => {
          if (!prev[convId] || !(fromUid in prev[convId])) return prev;
          const currentConv = { ...prev[convId] };
          delete currentConv[fromUid];
          const next = { ...prev };
          if (Object.keys(currentConv).length === 0) delete next[convId];
          else next[convId] = currentConv;
          return next;
        });
      }
    });
    return unsub;
  }, [uid, blockedAnyUids]);

  useEffect(() => {
    if (Object.keys(typingMap).length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTypingMap((prev) => {
        let changed = false;
        const next: Record<string, Record<string, { name: string; expiresAt: number }>> = {};
        for (const [convId, users] of Object.entries(prev)) {
          const active: Record<string, { name: string; expiresAt: number }> = {};
          for (const [u, entry] of Object.entries(users)) {
            if (entry.expiresAt > now) active[u] = entry;
            else changed = true;
          }
          if (Object.keys(active).length > 0) next[convId] = active;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [typingMap]);

  const getTypingLabel = useCallback(
    (conv: Conversation): string => {
      const activeUsers = typingMap[conv.id];
      if (!activeUsers) return '';
      const entries = Object.values(activeUsers).filter((e) => e.expiresAt > Date.now());
      if (entries.length === 0) return '';
      if (conv.type === 'direct') {
        return lang === 'hi' ? 'टाइप कर रहे हैं...' : 'typing...';
      }
      if (entries.length === 1) {
        const first = (entries[0].name || '').split(' ')[0] || (lang === 'hi' ? 'सदस्य' : 'Someone');
        return lang === 'hi' ? `${first} टाइप कर रहे हैं...` : `${first} is typing...`;
      }
      return lang === 'hi' ? `${entries.length} लोग टाइप कर रहे हैं...` : `${entries.length} people typing...`;
    },
    [typingMap, lang],
  );

  const listSelectActive = selectedConvIds.size > 0 || selectedUserIds.size > 0;

  const isLongPressSuppressed = useCallback(() => {
    return Date.now() - longPressAtRef.current < 900;
  }, []);

  // Cancel any pending long-press timer helper
  const clearLongPress = useCallback(() => {
    touchOriginRef.current = null;
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const handleTouchMoveLongPress = useCallback(
    (e: React.TouchEvent) => {
      const origin = touchOriginRef.current;
      const touch = e.touches?.[0];
      if (!origin || !touch) {
        clearLongPress();
        return;
      }
      const dx = touch.clientX - origin.x;
      const dy = touch.clientY - origin.y;
      // Only cancel long press on intentional scroll/swipe (> 14px), ignore natural finger jitter!
      if (dx * dx + dy * dy > 196) {
        clearLongPress();
      }
    },
    [clearLongPress],
  );

  const startLongPress = useCallback(
    (onLongPress: () => void, touchEvent?: React.TouchEvent) => {
      clearLongPress();
      longPressAtRef.current = 0;
      const touch = touchEvent?.touches?.[0];
      if (touch) {
        touchOriginRef.current = { x: touch.clientX, y: touch.clientY };
      }
      longPressTimerRef.current = window.setTimeout(() => {
        longPressAtRef.current = Date.now();
        touchOriginRef.current = null;
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(25);
          } catch {
            // ignore
          }
        }
        onLongPress();
      }, 400);
    },
    [clearLongPress],
  );

  useEffect(() => {
    setActiveConvId(selectedConv?.id || null);
    setSelectedMsgIds(new Set());
    setMessageSelectMode(false);
    setActionSheetMsg(null);
    setAttachMenuOpen(false);
    setGroupInfoOpen(false);
    setReplyTo(null);
    if (selectedConv && uid) {
      setHiddenMsgIds(getHiddenMessageIds(uid, selectedConv.id));
    } else {
      setHiddenMsgIds(new Set());
    }
    if (selectedConv) {
      clearChatAlertsForConv(selectedConv.id);
    }
  }, [selectedConv?.id, uid, setActiveConvId, clearChatAlertsForConv]);

  useEffect(() => {
    return () => {
      setActiveConvId(null);
      clearLongPress();
      swipeReplyRef.current = null;
      if (typingIdleTimerRef.current) {
        window.clearTimeout(typingIdleTimerRef.current);
        typingIdleTimerRef.current = null;
      }
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (recordStreamRef.current) {
        recordStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [setActiveConvId, clearLongPress]);

  // Recording elapsed timer
  useEffect(() => {
    if (!recording) {
      setRecordingSec(0);
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      return;
    }
    setRecordingSec(0);
    recordTimerRef.current = window.setInterval(() => {
      setRecordingSec((s) => s + 1);
    }, 1000);
    return () => {
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
    };
  }, [recording]);

  // Fast cached directory loader (used for manual refresh button)
  const loadDirectory = useCallback(
    async (force = false) => {
      if (!authReady || !uid) return;
      if (
        !force &&
        cachedDirectory &&
        cachedDirectory.uid === uid &&
        Date.now() - cachedDirectory.at < DIRECTORY_CACHE_TTL_MS &&
        cachedDirectory.items.length > 0
      ) {
        setDirectory(cachedDirectory.items);
        return;
      }
      setLoadingDirectory(true);
      try {
        const snap = await getDocs(
          query(collection(db, 'publicProfiles'), where('status', '!=', 'deleted'), limit(500)),
        );
        const list = snap.docs
          .map((d) => {
            const data = d.data() as Partial<PublicProfile>;
            return { ...(data as PublicProfile), uid: data.uid || d.id };
          })
          .filter((p) => p.uid !== uid)
          .sort((a, b) => (a.fullName || '').localeCompare(b.fullName || ''));
        cachedDirectory = { uid, at: Date.now(), items: list };
        setDirectory(list);
        if (force) {
          setListenerRetryTick((t) => t + 1);
        }
      } catch (err) {
        console.error('Directory load error:', err);
        if (force) {
          notify(
            lang === 'hi' ? 'सदस्य सूची लोड नहीं हो सकी।' : 'Could not load member directory.',
            'error',
          );
        }
      } finally {
        setLoadingDirectory(false);
      }
    },
    [authReady, uid, lang, notify],
  );

  // Lazy load call logs ONLY when History tab is active
  const loadCallLogs = useCallback(async () => {
    if (!authReady || !uid) return;
    try {
      const map = new Map<string, CallLog>();
      if (isAdmin && adminCallScope === 'all') {
        const allSnap = await getDocs(query(collection(db, 'calls'), limit(200)));
        allSnap.docs.forEach((d) => map.set(d.id, { id: d.id, ...(d.data() as Omit<CallLog, 'id'>) }));
      } else {
        const [outSnap, inSnap, partSnap] = await Promise.all([
          getDocs(query(collection(db, 'calls'), where('callerId', '==', uid), limit(50))).catch(() => null),
          getDocs(query(collection(db, 'calls'), where('calleeId', '==', uid), limit(50))).catch(() => null),
          getDocs(query(collection(db, 'calls'), where('participantIds', 'array-contains', uid), limit(50))).catch(() => null),
        ]);
        outSnap?.docs.forEach((d) => map.set(d.id, { id: d.id, ...(d.data() as Omit<CallLog, 'id'>) }));
        inSnap?.docs.forEach((d) => map.set(d.id, { id: d.id, ...(d.data() as Omit<CallLog, 'id'>) }));
        partSnap?.docs.forEach((d) => map.set(d.id, { id: d.id, ...(d.data() as Omit<CallLog, 'id'>) }));
      }
      setCallLogs(
        Array.from(map.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
      );
    } catch {
      // ignore call log read errors
    }
  }, [authReady, uid, isAdmin, adminCallScope]);

  // Resilient live subscriptions: conversations + friendRequests (sent/recv) + publicProfiles directory
  // Re-subscribes immediately when real Firebase Auth finishes (authTokenTick) and auto-retries transient failures
  // so entering Chat NEVER requires a manual refresh!
  useEffect(() => {
    if (!authReady || !uid) return;

    if (prevUidRef.current !== uid) {
      prevUidRef.current = uid;
      setConversations([]);
      setFriendReqs([]);
      setDirectory(cachedDirectory && cachedDirectory.uid === uid ? cachedDirectory.items : []);
      setSelectedConv(null);
      setLoadingChats(true);
    }

    let disposed = false;
    let retryTimer: number | null = null;
    let retriesScheduled = false;
    const scheduleRetry = () => {
      if (disposed || retriesScheduled || listenerRetryTick >= 4) return;
      retriesScheduled = true;
      retryTimer = window.setTimeout(() => {
        if (!disposed) setListenerRetryTick((t) => t + 1);
      }, 1500);
    };

    const unsubConv = onSnapshot(
      query(
        collection(db, 'conversations'),
        where('participantIds', 'array-contains', uid),
        limit(100),
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Conversation, 'id'>) }))
          .filter((c) => !c.isDeleted && !(Array.isArray(c.deletedBy) && c.deletedBy.includes(uid)))
          .sort((a, b) =>
            (b.lastMessageAt || b.updatedAt || b.createdAt || '').localeCompare(
              a.lastMessageAt || a.updatedAt || a.createdAt || '',
            ),
          );
        setConversations(list);
        setLoadingChats(false);
      },
      (err) => {
        console.warn('Conversations listener retrying:', err);
        setLoadingChats(false);
        scheduleRetry();
      },
    );

    const sentMap = new Map<string, FriendRequest>();
    const recvMap = new Map<string, FriendRequest>();
    const syncFriendReqs = () => {
      const merged = new Map<string, FriendRequest>();
      sentMap.forEach((v, k) => merged.set(k, v));
      recvMap.forEach((v, k) => merged.set(k, v));
      setFriendReqs(Array.from(merged.values()));
    };

    const unsubSent = onSnapshot(
      query(collection(db, 'friendRequests'), where('senderId', '==', uid), limit(300)),
      (snap) => {
        sentMap.clear();
        snap.docs.forEach((d) => sentMap.set(d.id, { id: d.id, ...(d.data() as Omit<FriendRequest, 'id'>) }));
        syncFriendReqs();
      },
      (err) => {
        console.warn('Sent friendRequests listener retrying:', err);
        scheduleRetry();
      },
    );
    const unsubRecv = onSnapshot(
      query(collection(db, 'friendRequests'), where('receiverId', '==', uid), limit(300)),
      (snap) => {
        recvMap.clear();
        snap.docs.forEach((d) => recvMap.set(d.id, { id: d.id, ...(d.data() as Omit<FriendRequest, 'id'>) }));
        syncFriendReqs();
      },
      (err) => {
        console.warn('Received friendRequests listener retrying:', err);
        scheduleRetry();
      },
    );

    setLoadingDirectory((prev) => (directory.length === 0 ? true : prev));
    const unsubProfiles = onSnapshot(
      query(collection(db, 'publicProfiles'), where('status', '!=', 'deleted'), limit(500)),
      (snap) => {
        const list = snap.docs
          .map((d) => {
            const data = d.data() as Partial<PublicProfile>;
            return { ...(data as PublicProfile), uid: data.uid || d.id };
          })
          .filter((p) => p.uid !== uid)
          .sort((a, b) => (a.fullName || '').localeCompare(b.fullName || ''));
        cachedDirectory = { uid, at: Date.now(), items: list };
        setDirectory(list);
        setLoadingDirectory(false);
      },
      (err) => {
        console.warn('Public profiles listener retrying:', err);
        setLoadingDirectory(false);
        scheduleRetry();
      },
    );

    const handleReconnect = () => {
      if (!disposed && document.visibilityState === 'visible') {
        setListenerRetryTick((t) => (t < 20 ? t + 1 : 0));
      }
    };
    window.addEventListener('online', handleReconnect);

    return () => {
      disposed = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      window.removeEventListener('online', handleReconnect);
      unsubConv();
      unsubSent();
      unsubRecv();
      unsubProfiles();
    };
  }, [authReady, uid, authTokenTick, listenerRetryTick]);

  useEffect(() => {
    if (viewMode === 'history') {
      loadCallLogs();
    }
  }, [viewMode, loadCallLogs]);

  useEffect(() => {
    if (!pendingOpenConvId || conversations.length === 0) return;
    const match = conversations.find((c) => c.id === pendingOpenConvId);
    if (match) {
      handleSelectConv(match);
      setPendingOpenConvId(null);
    }
  }, [pendingOpenConvId, conversations, handleSelectConv, setPendingOpenConvId]);

  useEffect(() => {
    if (!selectedConv) return;
    const latest = conversations.find((c) => c.id === selectedConv.id);
    if (!latest) {
      setSelectedConv(null);
      setGroupInfoOpen(false);
      return;
    }
    if (latest !== selectedConv) {
      setSelectedConv(latest);
    }
  }, [conversations, selectedConv]);

  // Fast latest-100 messages listener (ordered desc + reversed so newest always load instantly!)
  useEffect(() => {
    if (!selectedConv || !uid) {
      setMessages([]);
      lastConvIdRef.current = null;
      return;
    }
    const isSwitch = lastConvIdRef.current !== selectedConv.id;
    lastConvIdRef.current = selectedConv.id;
    const q = query(
      collection(db, 'conversations', selectedConv.id, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    return onSnapshot(
      q,
      (snap) => {
        const latest = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) }))
          .reverse();
        setMessages((prev) => {
          const pendingOpts = prev.filter(
            (m) => m._optimistic || m._status === 'sending' || m._status === 'failed',
          );
          const serverTexts = new Set(latest.map((m) => `${m.senderId}|${m.createdAt}`));
          const keptOpts = pendingOpts.filter((m) => !serverTexts.has(`${m.senderId}|${m.createdAt}`));
          return [...latest, ...keptOpts];
        });
        window.requestAnimationFrame(() => {
          bottomRef.current?.scrollIntoView({ behavior: isSwitch ? 'auto' : 'smooth' });
        });
      },
      () => {},
    );
  }, [selectedConv?.id, uid]);

  // Automatically mark incoming messages in the open conversation as seen so sender's ticks turn blue
  useEffect(() => {
    const convId = selectedConv?.id;
    if (!convId || !uid || messages.length === 0) return;
    const markUnseen = () => {
      if (document.visibilityState !== 'visible') return;
      const toMark = messages.filter(
        (m) =>
          !m._optimistic &&
          m._status !== 'sending' &&
          m._status !== 'failed' &&
          !m.isDeleted &&
          m.senderId !== uid &&
          !(m.readBy || []).includes(uid) &&
          !markedSeenMsgIdsRef.current.has(m.id),
      );
      if (toMark.length === 0) return;
      toMark.forEach((m) => markedSeenMsgIdsRef.current.add(m.id));
      const batch = writeBatch(db);
      toMark.slice(0, 50).forEach((m) => {
        batch.update(doc(db, 'conversations', convId, 'messages', m.id), {
          readBy: arrayUnion(uid),
        });
      });
      batch.commit().catch(() => {
        // Allow retry on reconnect if transient write error occurred
        toMark.forEach((m) => markedSeenMsgIdsRef.current.delete(m.id));
      });
    };
    markUnseen();
    document.addEventListener('visibilitychange', markUnseen);
    return () => document.removeEventListener('visibilitychange', markUnseen);
  }, [selectedConv?.id, uid, messages]);

  // Derived lookups (memoized for speed)
  const { acceptedFriendUids, pendingSentUids, pendingReceivedMap } = useMemo<{
    acceptedFriendUids: Set<string>;
    pendingSentUids: Set<string>;
    pendingReceivedMap: Map<string, FriendRequest>;
  }>(() => {
    const accepted = new Set<string>();
    const pendingSent = new Set<string>();
    const pendingRecv = new Map<string, FriendRequest>();
    if (!uid) {
      return { acceptedFriendUids: accepted, pendingSentUids: pendingSent, pendingReceivedMap: pendingRecv };
    }
    for (const r of friendReqs) {
      const targetUid: string = r.senderId === uid ? r.receiverId : r.senderId;
      if (!targetUid || targetUid === uid) continue;
      if (r.status === 'accepted') accepted.add(targetUid);
      else if (r.status === 'pending') {
        if (r.senderId === uid) pendingSent.add(targetUid);
        else pendingRecv.set(targetUid, r);
      }
    }
    return { acceptedFriendUids: accepted, pendingSentUids: pendingSent, pendingReceivedMap: pendingRecv };
  }, [friendReqs, uid]);

  const acceptedFriends = useMemo(
    () => directory.filter((m) => acceptedFriendUids.has(m.uid)),
    [directory, acceptedFriendUids],
  );

  const onlineSet = useMemo(() => new Set(onlineUsers.map((u) => u.uid)), [onlineUsers]);

  const profileByUid = useMemo(() => {
    const map = new Map<string, PublicProfile>();
    directory.forEach((p) => map.set(p.uid, p));
    return map;
  }, [directory]);

  useEffect(() => {
    setSelectedMitraUids((prev) => prev.filter((id) => acceptedFriendUids.has(id)));
  }, [acceptedFriendUids]);

  const sendMitraRequest = async (target: PublicProfile) => {
    if (!uid || !profile) return;
    try {
      const now = new Date().toISOString();
      await addDoc(collection(db, 'friendRequests'), {
        senderId: uid,
        receiverId: target.uid,
        senderName: profile.fullName.slice(0, 120),
        receiverName: target.fullName.slice(0, 120),
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });
      sendBackgroundPushEvent({
        kind: 'friend_request',
        audience: 'users',
        targetUids: [target.uid],
        excludeUid: uid,
        title: lang === 'hi' ? 'नया मित्र अनुरोध — सेमरिया चर्च' : 'New Mitra Request — Semariya Church',
        body:
          lang === 'hi'
            ? `${profile.fullName} ने आपको मित्र अनुरोध भेजा है।`
            : `${profile.fullName} sent you a Mitra request.`,
        fromUid: uid,
        fromName: profile.fullName,
      });
      notify(lang === 'hi' ? 'मित्र अनुरोध भेजा गया।' : 'Mitra request sent.', 'success');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'friendRequests');
      } catch {
        // logged
      }
      notify(lang === 'hi' ? 'मित्र अनुरोध भेजा नहीं जा सका।' : 'Could not send Mitra request.', 'error');
    }
  };

  const acceptMitraRequest = async (req: FriendRequest) => {
    if (!uid) return;
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'friendRequests', req.id), { status: 'accepted', updatedAt: now });
      const convId = [req.senderId, req.receiverId].sort().join('_').slice(0, 120);
      await setDoc(
        doc(db, 'conversations', convId),
        {
          type: 'direct',
          title: `${req.senderName} & ${req.receiverName}`.slice(0, 120),
          participantIds: [req.senderId, req.receiverId],
          lastMessageText: '',
          lastMessageAt: now,
          isDeleted: false,
          createdAt: now,
          updatedAt: now,
        },
        { merge: true },
      );
      const myName = (profile?.fullName || 'Member').slice(0, 120);
      sendBackgroundPushEvent({
        kind: 'friend_request',
        audience: 'users',
        targetUids: [req.senderId],
        excludeUid: uid,
        title: lang === 'hi' ? 'मित्र अनुरोध स्वीकार हुआ — सेमरिया चर्च' : 'Mitra Request Accepted — Semariya Church',
        body:
          lang === 'hi'
            ? `${myName} ने आपका मित्र अनुरोध स्वीकार कर लिया है! अब आप चैट व कॉल कर सकते हैं।`
            : `${myName} accepted your Mitra request! You can now chat and call.`,
        fromUid: uid,
        fromName: myName,
      });
      notify(lang === 'hi' ? 'मित्र अनुरोध स्वीकार किया गया! अब आप कॉल कर सकते हैं।' : 'Mitra request accepted! You can now call.', 'success');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `friendRequests/${req.id}`);
      } catch {
        // logged
      }
      notify(lang === 'hi' ? 'अनुरोध स्वीकार नहीं हो सका।' : 'Could not accept request.', 'error');
    }
  };

  const copyText = async (value: string, key: string, successMsg: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const input = document.createElement('textarea');
        input.value = value;
        input.setAttribute('readonly', '');
        input.className = 'fixed opacity-0 pointer-events-none';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setCopiedId(key);
      notify(successMsg, 'success');
      setTimeout(() => setCopiedId((prev) => (prev === key ? '' : prev)), 2000);
    } catch {
      notify(lang === 'hi' ? 'कॉपी नहीं हो सका।' : 'Could not copy.', 'error');
    }
  };

  const shareCallLink = async (url: string, title: string) => {
    if (!isPastorOrAdmin) return;
    suppressFocusShield(15000);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title,
          text:
            lang === 'hi'
              ? `सेमरिया चर्च मिनिस्ट्री कॉल में जुड़ें: ${title}`
              : `Join the Semariya Church Ministry call: ${title}`,
          url,
        });
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }
    await copyText(url, title, lang === 'hi' ? 'कॉल लिंक कॉपी हो गया!' : 'Call link copied!');
  };

  const startDirectChat = async (target: PublicProfile) => {
    if (!uid || !profile) return;
    if (!isPastorOrAdmin && !acceptedFriendUids.has(target.uid)) {
      notify(
        lang === 'hi'
          ? 'मैसेज भेजने के लिए पहले आपका मित्र अनुरोध स्वीकार होना ज़रूरी है।'
          : 'You can only message users who have accepted your Mitra (Friend) request.',
        'error',
      );
      return;
    }
    const convId = [uid, target.uid].sort().join('_').slice(0, 120);
    const now = new Date().toISOString();
    const existing = conversations.find((c) => c.id === convId);
    if (existing) {
      setSelectedConv(existing);
      setViewMode('chats');
      return;
    }
    try {
      const convRef = doc(db, 'conversations', convId);
      const existingSnap = await getDoc(convRef).catch(() => null);
      if (existingSnap && existingSnap.exists()) {
        const data = existingSnap.data() as Omit<Conversation, 'id'>;
        if (!data.isDeleted) {
          await updateDoc(convRef, {
            deletedBy: arrayRemove(uid),
            updatedAt: now,
          });
        }
        setSelectedConv({
          id: existingSnap.id,
          ...data,
          deletedBy: (data.deletedBy || []).filter((id) => id !== uid),
          updatedAt: now,
        });
        setViewMode('chats');
        return;
      }
      const convPayload = {
        type: 'direct' as const,
        title: target.fullName.slice(0, 120),
        participantIds: [uid, target.uid],
        lastMessageText: '',
        lastMessageAt: '',
        deletedBy: [],
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      };
      setSelectedConv({ id: convId, ...convPayload });
      setViewMode('chats');
      await setDoc(convRef, convPayload);
    } catch (err) {
      console.error('Start chat error:', err);
      notify(
        lang === 'hi' ? 'चैट शुरू करने में त्रुटि हुई।' : 'Could not start conversation.',
        'error',
      );
    }
  };

  // Resolve unique user UIDs selected from long-press conversations + members
  const selectedParticipantUids = useMemo(() => {
    const set = new Set<string>();
    selectedUserIds.forEach((id) => {
      if (id !== uid) set.add(id);
    });
    selectedConvIds.forEach((convId) => {
      const conv = conversations.find((c) => c.id === convId);
      if (!conv) return;
      conv.participantIds.forEach((pid) => {
        if (pid !== uid) set.add(pid);
      });
    });
    return Array.from(set);
  }, [selectedUserIds, selectedConvIds, conversations, uid]);

  const clearListSelection = () => {
    setSelectedConvIds(new Set());
    setSelectedUserIds(new Set());
  };

  const selectConvOnLongPress = (convId: string) => {
    setSelectedConvIds((prev) => {
      if (prev.has(convId)) return prev;
      const next = new Set(prev);
      next.add(convId);
      return next;
    });
  };

  const selectUserOnLongPress = (targetUid: string) => {
    setSelectedUserIds((prev) => {
      if (prev.has(targetUid)) return prev;
      const next = new Set(prev);
      next.add(targetUid);
      return next;
    });
  };

  const toggleConvSelect = (convId: string) => {
    setSelectedConvIds((prev) => {
      const next = new Set(prev);
      if (next.has(convId)) next.delete(convId);
      else next.add(convId);
      return next;
    });
  };

  const toggleUserSelect = (targetUid: string) => {
    setSelectedUserIds((prev) => {
      const next = new Set(prev);
      if (next.has(targetUid)) next.delete(targetUid);
      else next.add(targetUid);
      return next;
    });
  };

  const openSingleSelectedListChat = async () => {
    if (selectedConvIds.size === 1 && selectedUserIds.size === 0) {
      const convId = Array.from(selectedConvIds)[0];
      const conv = conversations.find((c) => c.id === convId);
      clearListSelection();
      if (conv) {
        setSelectedConv(conv);
        setViewMode('chats');
      }
      return;
    }
    if (selectedUserIds.size === 1 && selectedConvIds.size === 0) {
      const targetUid = Array.from(selectedUserIds)[0];
      const target = profileByUid.get(targetUid);
      clearListSelection();
      if (target) {
        await startDirectChat(target);
      }
    }
  };

  const copySingleSelectedListItem = async () => {
    if (selectedConvIds.size === 1 && selectedUserIds.size === 0) {
      const convId = Array.from(selectedConvIds)[0];
      const conv = conversations.find((c) => c.id === convId);
      if (!conv) return;
      const directOtherUid = conv.type === 'direct' ? conv.participantIds.find((id) => id !== uid) : undefined;
      const directOther = directOtherUid ? profileByUid.get(directOtherUid) : undefined;
      const name = conv.type === 'direct' && directOther?.fullName ? directOther.fullName : conv.title || 'Chat';
      const url = extractFirstUrl(conv.lastMessageText || '');
      const textToCopy = url || [name, directOther?.memberCode, conv.lastMessageText].filter(Boolean).join(' — ');
      await copyText(textToCopy, conv.id, lang === 'hi' ? 'चैट जानकारी कॉपी हो गई!' : 'Chat info copied!');
      clearListSelection();
      return;
    }
    if (selectedUserIds.size === 1 && selectedConvIds.size === 0) {
      const targetUid = Array.from(selectedUserIds)[0];
      const target = profileByUid.get(targetUid);
      if (!target) return;
      await copyText(
        `${target.fullName} (${target.memberCode})`,
        target.uid,
        lang === 'hi' ? 'मित्र जानकारी कॉपी हो गई!' : 'Member info copied!',
      );
      clearListSelection();
    }
  };

  const handleBulkCallSelected = async (type: 'audio' | 'video') => {
    if (!uid || !profile) return;
    const validTargets = selectedParticipantUids.filter(
      (id) => !blockedAnyUids.has(id) && (isPastorOrAdmin || acceptedFriendUids.has(id)),
    );
    if (validTargets.length === 0) {
      notify(
        lang === 'hi'
          ? 'कॉल करने के लिए कम से कम 1 अनब्लॉक स्वीकृत मित्र चुनें।'
          : 'Select at least 1 unblocked accepted Mitra friend to call.',
        'error',
      );
      return;
    }
    const roomId = makeId('call');
    if (validTargets.length === 1) {
      const targetUid = validTargets[0];
      const title = profileByUid.get(targetUid)?.fullName || 'Mitra Call';
      const callRef = doc(collection(db, 'calls'));
      const callDocId = callRef.id;
      void setDoc(callRef, {
        roomId,
        callerId: uid,
        callerName: profile.fullName.slice(0, 120),
        calleeId: targetUid,
        calleeName: title.slice(0, 120),
        participantIds: [uid, targetUid],
        callType: type,
        status: 'ringing',
        createdAt: new Date().toISOString(),
      }).catch(() => {});
      startCall({ roomId, title, callType: type, targetUid, isOutgoing: true, callDocId });
    } else {
      const names = validTargets.map((id) => profileByUid.get(id)?.fullName || '').filter(Boolean);
      const title = `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}` || 'Group Call';
      const callType = type === 'video' ? 'group_video' : 'group_audio';
      const callRef = doc(collection(db, 'calls'));
      const callDocId = callRef.id;
      void setDoc(callRef, {
        roomId,
        callerId: uid,
        callerName: profile.fullName.slice(0, 120),
        calleeName: title.slice(0, 120),
        participantIds: Array.from(new Set([uid, ...validTargets])).slice(0, 100),
        callType,
        status: 'ringing',
        createdAt: new Date().toISOString(),
      }).catch(() => {});
      startCall({ roomId, title, callType, targetUids: validTargets, isOutgoing: true, callDocId });
    }
    clearListSelection();
  };

  const groupCandidateUids = useMemo(() => {
    const combined = new Set<string>(selectedParticipantUids);
    groupExtraUids.forEach((id) => {
      if (id !== uid) combined.add(id);
    });
    return Array.from(combined);
  }, [selectedParticipantUids, groupExtraUids, uid]);

  const openGroupCreatorModal = () => {
    setGroupExtraUids(new Set());
    setGroupMemberSearch('');
    setGroupModalOpen(true);
  };

  const handleCreateGroupChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || !profile || creatingGroup) return;
    if (groupCandidateUids.length < 1) {
      notify(
        lang === 'hi'
          ? 'ग्रुप चैट बनाने के लिए कम से कम 1 सदस्य चुनें।'
          : 'Select at least 1 member to create a group chat.',
        'error',
      );
      return;
    }
    const defaultTitle = groupCandidateUids
      .map((id) => profileByUid.get(id)?.fullName || '')
      .filter(Boolean)
      .slice(0, 3)
      .join(', ');
    const title = (newGroupName.trim() || defaultTitle || 'Church Group').slice(0, 120);
    const participantIds = Array.from(new Set([uid, ...groupCandidateUids])).slice(0, 50);
    const now = new Date().toISOString();
    setCreatingGroup(true);
    try {
      const convPayload = {
        type: 'group' as const,
        title,
        creatorId: uid,
        adminIds: [uid],
        adminOnlyMessaging: true,
        participantIds,
        lastMessageText: lang === 'hi' ? `${profile.fullName} ने ग्रुप बनाया` : `${profile.fullName} created the group`,
        lastMessageAt: now,
        lastSenderId: uid,
        lastSenderName: profile.fullName.slice(0, 120),
        deletedBy: [],
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      };
      const created = await addDoc(collection(db, 'conversations'), convPayload);
      const newConv: Conversation = { id: created.id, ...convPayload };
      setConversations((prev) => [newConv, ...prev.filter((c) => c.id !== created.id)]);
      setSelectedConv(newConv);
      setGroupModalOpen(false);
      setNewGroupName('');
      setGroupExtraUids(new Set());
      clearListSelection();
      notify(lang === 'hi' ? 'नया चैट ग्रुप तैयार है!' : 'Group chat created!', 'success');
    } catch (err) {
      console.error('Create group chat error:', err);
      notify(lang === 'hi' ? 'ग्रुप बनाने में त्रुटि हुई।' : 'Could not create group chat.', 'error');
    } finally {
      setCreatingGroup(false);
    }
  };

  const callMemberDirect = async (target: PublicProfile, type: 'audio' | 'video') => {
    if (!uid || !profile) return;
    if (blockedAnyUids.has(target.uid)) {
      notify(
        lang === 'hi'
          ? 'यह चैट ब्लॉक है — कॉल नहीं की जा सकती।'
          : 'This user is blocked — cannot place a call.',
        'error',
      );
      return;
    }
    if (!isPastorOrAdmin && !acceptedFriendUids.has(target.uid)) {
      notify(
        lang === 'hi'
          ? 'ऑडियो/वीडियो कॉल केवल उन्हीं सदस्यों को कर सकते हैं जिन्होंने आपका मित्र अनुरोध स्वीकार किया हो।'
          : 'You can only voice or video call members who have accepted your Mitra request.',
        'error',
      );
      return;
    }
    const roomId = makeId('call');
    const callRef = doc(collection(db, 'calls'));
    const callDocId = callRef.id;
    void setDoc(callRef, {
      roomId,
      callerId: uid,
      callerName: profile.fullName.slice(0, 120),
      calleeId: target.uid,
      calleeName: target.fullName.slice(0, 120),
      participantIds: [uid, target.uid],
      callType: type,
      status: 'ringing',
      createdAt: new Date().toISOString(),
    }).catch(() => {});
    startCall({
      roomId,
      title: target.fullName,
      callType: type,
      targetUid: target.uid,
      isOutgoing: true,
      callDocId,
    });
  };

  const startMitraGroupCall = async (type: 'group_audio' | 'group_video') => {
    if (!uid || !profile) return;
    const validTargets = selectedMitraUids.filter(
      (id) => !blockedAnyUids.has(id) && acceptedFriendUids.has(id),
    );
    if (validTargets.length === 0) {
      notify(
        lang === 'hi'
          ? 'कृपया ग्रुप कॉल के लिए कम से कम 1 स्वीकृत मित्र चुनें।'
          : 'Please select at least 1 accepted Mitra friend for the group call.',
        'error',
      );
      return;
    }
    const selectedNames = validTargets
      .map((id) => profileByUid.get(id)?.fullName || '')
      .filter(Boolean);
    const title = (
      groupCallTitle.trim() ||
      (lang === 'hi'
        ? `मित्र ग्रुप कॉल (${selectedNames.slice(0, 2).join(', ')}${selectedNames.length > 2 ? ` +${selectedNames.length - 2}` : ''})`
        : `Mitra Group Call (${selectedNames.slice(0, 2).join(', ')}${selectedNames.length > 2 ? ` +${selectedNames.length - 2}` : ''})`)
    ).slice(0, 120);
    const roomId = makeId('call');
    const participantIds = Array.from(new Set([uid, ...validTargets])).slice(0, 100);
    const callRef = doc(collection(db, 'calls'));
    const callDocId = callRef.id;
    void setDoc(callRef, {
      roomId,
      callerId: uid,
      callerName: profile.fullName.slice(0, 120),
      calleeName: title,
      participantIds,
      callType: type,
      status: 'ringing',
      createdAt: new Date().toISOString(),
    }).catch(() => {});
    startCall({ roomId, title, callType: type, targetUids: validTargets, isOutgoing: true, callDocId });
    setSelectedMitraUids([]);
    setGroupCallTitle('');
  };

  const handleCreateCallLink = () => {
    if (!isPastorOrAdmin) {
      notify(
        lang === 'hi'
          ? 'मीटिंग या कॉल लिंक केवल Admin या Pastor बना सकते हैं।'
          : 'Only Admin or Pastor can create meeting/call links.',
        'error',
      );
      return;
    }
    const roomId = makeId('call');
    const title = (customCallTitle.trim() || (customCallType === 'group_video' ? 'Church Video Meeting' : 'Church Audio Meeting')).slice(0, 80);
    const url = buildCallShareLink(roomId, customCallType, title);
    setGeneratedLink({ roomId, url, title, callType: customCallType });
    copyText(url, roomId, lang === 'hi' ? 'नया मीटिंग कॉल लिंक तैयार और कॉपी हुआ!' : 'Meeting call link created & copied!');
  };

  const handleJoinByLinkOrCode = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseCallInput(joinLinkInput);
    if (!parsed) {
      notify(
        lang === 'hi' ? 'कृपया सही कॉल लिंक या रूम कोड डालें।' : 'Please enter a valid call link or room code.',
        'error',
      );
      return;
    }
    startCall({ roomId: parsed.roomId, title: parsed.title, callType: parsed.callType, isMeeting: true });
    setJoinLinkInput('');
  };

  // Helper: persist a message document to Firestore and notify recipients
  const persistMessageToServer = async (params: {
    conv: Conversation;
    tempId: string;
    docData: Omit<ChatMessage, 'id'>;
    previewLabel: string;
    now: string;
    revokePreviewUrl?: string;
  }) => {
    const { conv, tempId, docData, previewLabel, now, revokePreviewUrl } = params;
    const convId = conv.id;
    const otherUids = Array.from(
      new Set(
        conv.participantIds.filter(
          (id) => id && id !== uid && (conv.type !== 'direct' || !blockedAnyUids.has(id)),
        ),
      ),
    );
    const createdMsg = await addDoc(collection(db, 'conversations', convId, 'messages'), docData);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === tempId
          ? {
              ...m,
              ...docData,
              id: createdMsg.id,
              _optimistic: false,
              _status: 'sent',
              _retryFile: undefined,
              _retryPreviewUrl: undefined,
              _retryPayload: undefined,
              _retryConvId: undefined,
              _errorText: undefined,
            }
          : m,
      ),
    );
    if (revokePreviewUrl) {
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(revokePreviewUrl);
        } catch {}
      }, 2500);
    }
    await updateDoc(doc(db, 'conversations', convId), {
      lastMessageText: previewLabel,
      lastMessageAt: now,
      lastSenderId: uid,
      lastSenderName: (profile?.fullName || '').slice(0, 120),
      deletedBy: [],
      updatedAt: now,
    });
    const dedupKey = `msg:${convId}:${uid}:${createdMsg.id}`;
    realtimeClient.send({
      type: 'chat:ping',
      targetUids: otherUids,
      convId,
      preview: previewLabel.slice(0, 140),
      dedupKey,
    });
    if (otherUids.length > 0 && profile && uid) {
      sendBackgroundPushEvent({
        kind: 'message',
        audience: 'users',
        targetUids: otherUids,
        excludeUid: uid,
        title: `💬 ${profile.fullName}`,
        body: previewLabel.slice(0, 140),
        convId,
        fromUid: uid,
        fromName: profile.fullName,
        dedupKey,
      });
    }
  };

  // Helper: check if current user is allowed to post in selectedConv
  const canSendInConv = (conv: Conversation): boolean => {
    if (
      conv.type === 'group' &&
      conv.adminOnlyMessaging !== false &&
      !isGroupConvAdmin(conv)
    ) {
      notify(
        lang === 'hi'
          ? 'केवल ग्रुप एडमिन ही इस ग्रुप में संदेश भेज सकते हैं। अन्य सदस्य केवल देख सकते हैं।'
          : 'Only group admins can send messages in this group. Members can view only.',
        'error',
      );
      return false;
    }
    if (conv.type === 'direct') {
      const otherUid = conv.participantIds.find((id) => id !== uid);
      if (otherUid && blockedAnyUids.has(otherUid)) {
        notify(
          blockedByMeUids.has(otherUid)
            ? lang === 'hi'
              ? 'आपने इस यूज़र को ब्लॉक कर दिया है। संदेश या फ़ाइल भेजने के लिए पहले अनब्लॉक करें।'
              : 'You blocked this user. Unblock them to send messages or files.'
            : lang === 'hi'
              ? 'यह चैट ब्लॉक है — आप संदेश या फ़ाइल नहीं भेज सकते।'
              : 'This chat is blocked — you cannot send messages or files.',
          'error',
        );
        return false;
      }
      if (!isPastorOrAdmin && (!otherUid || !acceptedFriendUids.has(otherUid))) {
        notify(
          lang === 'hi'
            ? 'आप केवल अपने स्वीकृत मित्रों को ही मैसेज भेज सकते हैं।'
            : 'You can only send messages to accepted friends.',
          'error',
        );
        return false;
      }
    }
    return true;
  };

  // OPTIMISTIC & FAST message sending (text, photo, video, pdf, doc, audio, voice, link, location)
  const sendMessagePayload = async (payload: {
    body: string;
    attachmentUrl?: string;
    attachmentName?: string;
    attachmentType?: string;
    locationLat?: number;
    locationLng?: number;
    locationLabel?: string;
    linkUrl?: string;
    forwarded?: boolean;
  }) => {
    if (!selectedConv || !uid || !profile) return;
    if (!canSendInConv(selectedConv)) return;

    const targetConv = selectedConv;
    const now = new Date().toISOString();
    const detectedLink = payload.linkUrl || extractFirstUrl(payload.body);
    const tempId = `opt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const hasLoc = typeof payload.locationLat === 'number' && typeof payload.locationLng === 'number';
    const previewLabel = (
      payload.body ||
      (hasLoc ? `📍 ${payload.locationLabel || 'Location'}` : '') ||
      payload.attachmentName ||
      (lang === 'hi' ? 'नया संदेश' : 'Attachment')
    ).slice(0, 200);

    const docData: Omit<ChatMessage, 'id'> = {
      senderId: uid,
      senderName: profile.fullName.slice(0, 120),
      text: payload.body.slice(0, 3000),
      ...(payload.attachmentUrl
        ? {
            attachmentUrl: payload.attachmentUrl.slice(0, 600),
            attachmentName: (payload.attachmentName || 'File').slice(0, 200),
            attachmentType: (payload.attachmentType || 'application/octet-stream').slice(0, 100),
          }
        : {}),
      ...(hasLoc
        ? {
            locationLat: payload.locationLat,
            locationLng: payload.locationLng,
            ...(payload.locationLabel ? { locationLabel: payload.locationLabel.slice(0, 200) } : {}),
          }
        : {}),
      ...(detectedLink ? { linkUrl: detectedLink.slice(0, 600) } : {}),
      ...(replyTo ? { replyToId: replyTo.id, replyToText: (replyTo.text || replyTo.attachmentName || '📍 Location').slice(0, 140) } : {}),
      forwarded: Boolean(payload.forwarded),
      isDeleted: false,
      createdAt: now,
    };

    // 1) Optimistic UI update — instant bubble + push conversation straight to #1!
    const optimisticMsg: LocalChatMessage = {
      id: tempId,
      ...docData,
      _optimistic: true,
      _status: 'sending',
      _retryConvId: targetConv.id,
      _retryPayload: payload,
    };
    setMessages((prev) => [...prev, optimisticMsg]);
    setConversations((prev) => {
      const updated = prev.map((c) =>
        c.id === targetConv.id
          ? {
              ...c,
              lastMessageText: previewLabel,
              lastMessageAt: now,
              lastSenderId: uid,
              lastSenderName: profile.fullName.slice(0, 120),
              updatedAt: now,
            }
          : c,
      );
      return updated.sort((a, b) =>
        (b.lastMessageAt || b.updatedAt || b.createdAt || '').localeCompare(
          a.lastMessageAt || a.updatedAt || a.createdAt || '',
        ),
      );
    });
    setText('');
    setReplyTo(null);
    window.requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    });

    // 2) Persist message & update conversation summary; keep failed bubble in chat with NO tick!
    try {
      await persistMessageToServer({
        conv: targetConv,
        tempId,
        docData,
        previewLabel,
        now,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : lang === 'hi' ? 'संदेश भेजा नहीं जा सका' : 'Not sent';
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempId
            ? {
                ...m,
                _optimistic: false,
                _status: 'failed',
                _errorText: errMsg,
              }
            : m,
        ),
      );
      throw err;
    }
  };

  const handleSendText = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (recording) {
      stopAndSendVoice();
      return;
    }
    if (!text.trim() || sending) return;
    stopTypingNow(selectedConv);
    setSending(true);
    try {
      await sendMessagePayload({ body: text.trim() });
    } catch (err) {
      console.error('Send message error:', err);
      notify(lang === 'hi' ? 'संदेश भेजा नहीं जा सका। पुनः प्रयास करें।' : 'Could not send message. Tap retry.', 'error');
    } finally {
      setSending(false);
    }
  };

  const triggerFileInput = (ref: React.RefObject<HTMLInputElement | null>) => {
    // Prevent "सुरक्षा मोड सक्रिय है" popup while native OS picker opens
    suppressFocusShield(30000);
    setAttachMenuOpen(false);
    ref.current?.click();
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFiles = Array.from(e.target.files || []);
    e.target.value = '';
    if (rawFiles.length === 0 || !selectedConv) return;
    suppressFocusShield(20000);
    appendPendingFiles(rawFiles);
  };

  const handleSaveEditedFile = (editedFile: File) => {
    setPendingFiles((prev) => {
      const next = [...prev];
      const target = next[activeUploadIndex];
      if (target) {
        try {
          URL.revokeObjectURL(target.previewUrl);
        } catch {}
        next[activeUploadIndex] = {
          ...target,
          file: editedFile,
          previewUrl: URL.createObjectURL(editedFile),
        };
      }
      return next;
    });
    setEditingImageFile(null);
  };

  // Upload a single optimistic file bubble in-place (WhatsApp-style spinner -> sent or retry on failure)
  const uploadAndSendFileBubble = async (params: {
    conv: Conversation;
    tempId: string;
    file: File;
    localPreviewUrl: string;
    caption: string;
    now: string;
    replyMeta?: { replyToId: string; replyToText: string } | null;
  }) => {
    const { conv, tempId, file, localPreviewUrl, caption, now, replyMeta } = params;
    if (!uid) return;
    try {
      const up = await uploadFileToServer(file);
      const detectedLink = extractFirstUrl(caption);
      const previewLabel = (caption || up.name || (lang === 'hi' ? 'फ़ाइल' : 'File')).slice(0, 200);
      const docData: Omit<ChatMessage, 'id'> = {
        senderId: uid,
        senderName: (profile?.fullName || 'Member').slice(0, 120),
        text: caption.slice(0, 3000),
        attachmentUrl: up.url.slice(0, 600),
        attachmentName: (up.name || file.name || 'File').slice(0, 200),
        attachmentType: (up.mimeType || file.type || 'application/octet-stream').slice(0, 100),
        ...(detectedLink ? { linkUrl: detectedLink.slice(0, 600) } : {}),
        ...(replyMeta ? replyMeta : {}),
        forwarded: false,
        isDeleted: false,
        createdAt: now,
      };
      await persistMessageToServer({
        conv,
        tempId,
        docData,
        previewLabel,
        now,
        revokePreviewUrl: localPreviewUrl,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : lang === 'hi' ? 'भेजा नहीं जा सका' : 'Failed to send';
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempId
            ? {
                ...m,
                _optimistic: false,
                _status: 'failed',
                _errorText: errMsg,
              }
            : m,
        ),
      );
      notify(errMsg, 'error');
    }
  };

  // Retry a failed file bubble OR a failed text/location message right from the chat bubble!
  const retryFailedMessage = async (msg: LocalChatMessage) => {
    if (!uid || !profile) return;
    const targetConv =
      (msg._retryConvId && conversations.find((c) => c.id === msg._retryConvId)) || selectedConv;
    if (!targetConv) return;
    if (!canSendInConv(targetConv)) return;

    const retryNow = new Date().toISOString();
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msg.id
          ? {
              ...m,
              _optimistic: true,
              _status: 'sending',
              _errorText: undefined,
            }
          : m,
      ),
    );

    if (msg._retryFile) {
      const localUrl = msg._retryPreviewUrl || URL.createObjectURL(msg._retryFile);
      await uploadAndSendFileBubble({
        conv: targetConv,
        tempId: msg.id,
        file: msg._retryFile,
        localPreviewUrl: localUrl,
        caption: msg.text || '',
        now: retryNow,
        replyMeta: msg.replyToId ? { replyToId: msg.replyToId, replyToText: msg.replyToText || '' } : null,
      });
      return;
    }

    const payload = msg._retryPayload || {
      body: msg.text || '',
      attachmentUrl: msg.attachmentUrl,
      attachmentName: msg.attachmentName,
      attachmentType: msg.attachmentType,
      locationLat: msg.locationLat,
      locationLng: msg.locationLng,
      locationLabel: msg.locationLabel,
      linkUrl: msg.linkUrl,
      forwarded: msg.forwarded,
    };
    const hasLoc = typeof payload.locationLat === 'number' && typeof payload.locationLng === 'number';
    const detectedLink = payload.linkUrl || extractFirstUrl(payload.body);
    const previewLabel = (
      payload.body ||
      (hasLoc ? `📍 ${payload.locationLabel || 'Location'}` : '') ||
      payload.attachmentName ||
      (lang === 'hi' ? 'नया संदेश' : 'Attachment')
    ).slice(0, 200);
    const docData: Omit<ChatMessage, 'id'> = {
      senderId: uid,
      senderName: profile.fullName.slice(0, 120),
      text: payload.body.slice(0, 3000),
      ...(payload.attachmentUrl
        ? {
            attachmentUrl: payload.attachmentUrl.slice(0, 600),
            attachmentName: (payload.attachmentName || 'File').slice(0, 200),
            attachmentType: (payload.attachmentType || 'application/octet-stream').slice(0, 100),
          }
        : {}),
      ...(hasLoc
        ? {
            locationLat: payload.locationLat,
            locationLng: payload.locationLng,
            ...(payload.locationLabel ? { locationLabel: payload.locationLabel.slice(0, 200) } : {}),
          }
        : {}),
      ...(detectedLink ? { linkUrl: detectedLink.slice(0, 600) } : {}),
      ...(msg.replyToId ? { replyToId: msg.replyToId, replyToText: (msg.replyToText || '').slice(0, 140) } : {}),
      forwarded: Boolean(payload.forwarded),
      isDeleted: false,
      createdAt: retryNow,
    };

    try {
      await persistMessageToServer({
        conv: targetConv,
        tempId: msg.id,
        docData,
        previewLabel,
        now: retryNow,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : lang === 'hi' ? 'संदेश भेजा नहीं जा सका' : 'Not sent';
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id
            ? {
                ...m,
                _optimistic: false,
                _status: 'failed',
                _errorText: errMsg,
              }
            : m,
        ),
      );
      notify(lang === 'hi' ? 'संदेश भेजा नहीं जा सका। पुनः प्रयास करें।' : 'Still could not send. Please try again.', 'error');
    }
  };

  const dismissFailedMessage = (msg: LocalChatMessage) => {
    if (msg._retryPreviewUrl) {
      try {
        URL.revokeObjectURL(msg._retryPreviewUrl);
      } catch {}
    }
    setMessages((prev) => prev.filter((m) => m.id !== msg.id));
  };

  const sendAllPendingFiles = async () => {
    if (!selectedConv || !uid || !profile || pendingFiles.length === 0) return;
    if (!canSendInConv(selectedConv)) return;

    const targetConv = selectedConv;
    const replySnapshot = replyTo
      ? { replyToId: replyTo.id, replyToText: (replyTo.text || replyTo.attachmentName || '📍 Location').slice(0, 140) }
      : null;

    // Clone fresh preview URLs for each optimistic chat bubble before clearing the modal
    const baseMs = Date.now();
    const jobs = pendingFiles.map((item, idx) => {
      const localPreviewUrl = URL.createObjectURL(item.file);
      const tempId = `opt-file-${baseMs}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
      const now = new Date(baseMs + idx).toISOString();
      const caption = item.caption.trim();
      return {
        tempId,
        file: item.file,
        localPreviewUrl,
        caption,
        now,
      };
    });

    const optimisticBubbles: LocalChatMessage[] = jobs.map((job) => ({
      id: job.tempId,
      senderId: uid,
      senderName: profile.fullName.slice(0, 120),
      text: job.caption,
      attachmentName: job.file.name,
      attachmentType: job.file.type || 'application/octet-stream',
      ...(replySnapshot ? replySnapshot : {}),
      forwarded: false,
      isDeleted: false,
      createdAt: job.now,
      _optimistic: true,
      _status: 'sending',
      _retryFile: job.file,
      _retryPreviewUrl: job.localPreviewUrl,
      _retryConvId: targetConv.id,
    }));

    clearAllPendingFiles();
    setReplyTo(null);
    setMessages((prev) => [...prev, ...optimisticBubbles]);
    window.requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    });

    suppressFocusShield(15000);
    setSending(true);
    try {
      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        setUploadingLabel(
          jobs.length > 1 ? `${i + 1}/${jobs.length}: ${job.file.name}` : job.file.name,
        );
        await uploadAndSendFileBubble({
          conv: targetConv,
          tempId: job.tempId,
          file: job.file,
          localPreviewUrl: job.localPreviewUrl,
          caption: job.caption,
          now: job.now,
          replyMeta: replySnapshot,
        });
      }
    } finally {
      setSending(false);
      setUploadingLabel('');
    }
  };

  const stopAndSendVoice = () => {
    recordCancelledRef.current = false;
    mediaRecorderRef.current?.stop();
    setRecording(false);
  };

  const cancelVoiceRecording = () => {
    recordCancelledRef.current = true;
    mediaRecorderRef.current?.stop();
    setRecording(false);
  };

  const startVoiceRecording = async () => {
    if (recording) {
      stopAndSendVoice();
      return;
    }
    if (!selectedConv || !canSendInConv(selectedConv)) return;
    suppressFocusShield(20000);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      recordCancelledRef.current = false;
      const mr = new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        recordStreamRef.current = null;
        if (recordCancelledRef.current || chunksRef.current.length === 0) {
          chunksRef.current = [];
          return;
        }
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' });
        chunksRef.current = [];
        const voiceFile = new File([blob], `voice-${Date.now()}.webm`, {
          type: mr.mimeType || 'audio/webm',
        });
        appendPendingFiles([voiceFile], lang === 'hi' ? 'वॉइस संदेश' : 'Voice message');
      };
      mr.start();
      mediaRecorderRef.current = mr;
      setRecording(true);
    } catch {
      notify(lang === 'hi' ? 'माइक्रोफ़ोन अनुमति आवश्यक है।' : 'Microphone permission is required.', 'error');
    }
  };

  const handleShareCurrentLocation = () => {
    if (!selectedConv || !canSendInConv(selectedConv)) return;
    suppressFocusShield(20000);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      notify(
        lang === 'hi' ? 'इस ब्राउज़र में लोकेशन सुविधा उपलब्ध नहीं है।' : 'Geolocation is not supported on this device.',
        'error',
      );
      return;
    }
    setLocationLoading(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const label = (locationLabelInput.trim() || (lang === 'hi' ? 'मेरी लाइव लोकेशन' : 'My Location')).slice(0, 200);
        try {
          await sendMessagePayload({
            body: '',
            locationLat: lat,
            locationLng: lng,
            locationLabel: label,
            linkUrl: buildMapLink(lat, lng),
          });
          setLocationModalOpen(false);
          setLocationLabelInput('');
          notify(lang === 'hi' ? 'लोकेशन भेजी गई!' : 'Location shared!', 'success');
        } catch {
          notify(lang === 'hi' ? 'लोकेशन भेजी नहीं जा सकी।' : 'Could not send location.', 'error');
        } finally {
          setLocationLoading(false);
        }
      },
      () => {
        setLocationLoading(false);
        notify(
          lang === 'hi'
            ? 'लोकेशन अनुमति बंद है। कृपया मोबाइल/ब्राउज़र में Location On करें।'
            : 'Location permission denied. Please enable location in your browser.',
          'error',
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 },
    );
  };

  const triggerCall = async (type: 'audio' | 'video') => {
    if (!selectedConv || !uid || !profile) return;
    const roomId = makeId('call');
    const title = selectedConv.title || 'Church Call';
    if (selectedConv.type === 'direct') {
      const targetUid = selectedConv.participantIds.find((id) => id !== uid);
      if (targetUid && blockedAnyUids.has(targetUid)) {
        notify(
          lang === 'hi'
            ? 'यह चैट ब्लॉक है — कॉल नहीं की जा सकती।'
            : 'This user is blocked — cannot place a call.',
          'error',
        );
        return;
      }
      if (!isPastorOrAdmin && (!targetUid || !acceptedFriendUids.has(targetUid))) {
        notify(
          lang === 'hi'
            ? 'कॉल करने के लिए इस सदस्य का आपका स्वीकृत मित्र होना आवश्यक है।'
            : 'This member must accept your Mitra request before voice or video calling.',
          'error',
        );
        return;
      }
      const callRef = doc(collection(db, 'calls'));
      const callDocId = callRef.id;
      void setDoc(callRef, {
        roomId,
        callerId: uid,
        callerName: profile.fullName.slice(0, 120),
        calleeId: targetUid,
        calleeName: title.slice(0, 120),
        participantIds: [uid, targetUid],
        callType: type,
        status: 'ringing',
        createdAt: new Date().toISOString(),
      }).catch(() => {});
      startCall({ roomId, title, callType: type, targetUid, isOutgoing: true, callDocId });
      return;
    }
    const friendTargets = selectedConv.participantIds.filter(
      (id) => id !== uid && !blockedAnyUids.has(id) && (isPastorOrAdmin || acceptedFriendUids.has(id)),
    );
    if (friendTargets.length === 0) {
      notify(
        lang === 'hi'
          ? 'इस समूह में कॉल करने के लिए कम से कम एक स्वीकृत मित्र होना आवश्यक है।'
          : 'At least one accepted Mitra friend in this group is required to start a call.',
        'error',
      );
      return;
    }
    const callType = type === 'video' ? 'group_video' : 'group_audio';
    const callRef = doc(collection(db, 'calls'));
    const callDocId = callRef.id;
    void setDoc(callRef, {
      roomId,
      callerId: uid,
      callerName: profile.fullName.slice(0, 120),
      calleeName: title.slice(0, 120),
      participantIds: [uid, ...friendTargets].slice(0, 25),
      callType,
      status: 'ringing',
      createdAt: new Date().toISOString(),
    }).catch(() => {});
    startCall({ roomId, title, callType, targetUids: friendTargets, isOutgoing: true, callDocId });
  };

  const handleReportMessage = async (msg: ChatMessage) => {
    if (!uid) return;
    try {
      await addDoc(collection(db, 'reports'), {
        reporterId: uid,
        targetType: 'message',
        targetId: msg.id,
        reason: `Reported message from ${msg.senderName}: "${(msg.text || msg.attachmentName || 'Attachment').slice(0, 120)}"`.slice(0, 950),
        status: 'open',
        createdAt: new Date().toISOString(),
      });
      notify(lang === 'hi' ? 'संदेश की रिपोर्ट सुपर एडमिन को भेजी गई।' : 'Message reported to Super Admin.', 'success');
    } catch {
      notify(lang === 'hi' ? 'रिपोर्ट भेजी नहीं जा सकी।' : 'Could not report message.', 'error');
    }
  };

  const [reportAttach, setReportAttach] = useState<{
    url: string;
    name: string;
    mimeType: string;
    kind: 'image' | 'video' | 'audio' | 'file' | 'pdf';
  } | null>(null);
  const [reportUploading, setReportUploading] = useState(false);

  const executeReportTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || !reportTarget || reportingBusy) return;
    const reasonText = (
      reportReason.trim() ||
      `Reported ${reportTarget.targetType}: ${reportTarget.label}`
    ).slice(0, 950);
    if (reasonText.length < 1) return;
    setReportingBusy(true);
    try {
      await addDoc(collection(db, 'reports'), {
        reporterId: uid,
        targetType: reportTarget.targetType,
        targetId: reportTarget.targetId.slice(0, 128),
        reason: reasonText,
        ...(reportAttach ? { attachments: [reportAttach] } : {}),
        status: 'open',
        createdAt: new Date().toISOString(),
      });
      setReportTarget(null);
      setReportReason('');
      setReportAttach(null);
      clearListSelection();
      notify(
        lang === 'hi'
          ? 'सुरक्षा रिपोर्ट सुपर एडमिन को भेज दी गई है।'
          : 'Safety report sent to Super Admin.',
        'success',
      );
    } catch (err) {
      console.error('Submit report error:', err);
      notify(lang === 'hi' ? 'रिपोर्ट भेजी नहीं जा सकी।' : 'Could not submit report.', 'error');
    } finally {
      setReportingBusy(false);
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirmDialog || confirmBusy) return;
    setConfirmBusy(true);
    try {
      const now = new Date().toISOString();
      if (confirmDialog.kind === 'conversation' && uid) {
        // Soft-delete only from this user's view — Super Admin can ALWAYS recover!
        setChatClearedAfter(uid, confirmDialog.conv.id, now);
        setClearedMap((prev) => ({ ...prev, [confirmDialog.conv.id]: now }));
        await updateDoc(doc(db, 'conversations', confirmDialog.conv.id), {
          deletedBy: arrayUnion(uid),
          updatedAt: now,
        });
        setConversations((prev) => prev.filter((c) => c.id !== confirmDialog.conv.id));
        setSelectedConvIds((prev) => {
          const next = new Set(prev);
          next.delete(confirmDialog.conv.id);
          return next;
        });
        if (selectedConv?.id === confirmDialog.conv.id) setSelectedConv(null);
        notify(lang === 'hi' ? 'चैट आपकी सूची से हटा दी गई।' : 'Chat removed from your list.', 'success');
      } else if (confirmDialog.kind === 'conversations_bulk' && uid) {
        const targetConvs = confirmDialog.convs;
        const nextCleared: Record<string, string> = {};
        const chunkSize = 400;
        for (let i = 0; i < targetConvs.length; i += chunkSize) {
          const batch = writeBatch(db);
          for (const conv of targetConvs.slice(i, i + chunkSize)) {
            setChatClearedAfter(uid, conv.id, now);
            nextCleared[conv.id] = now;
            batch.update(doc(db, 'conversations', conv.id), {
              deletedBy: arrayUnion(uid),
              updatedAt: now,
            });
          }
          await batch.commit();
        }
        setClearedMap((prev) => ({ ...prev, ...nextCleared }));
        const removedSet = new Set(targetConvs.map((c) => c.id));
        setConversations((prev) => prev.filter((c) => !removedSet.has(c.id)));
        clearListSelection();
        if (selectedConv && removedSet.has(selectedConv.id)) setSelectedConv(null);
        notify(
          lang === 'hi'
            ? `${targetConvs.length} चैट आपकी सूची से हटाई गईं।`
            : `Removed ${targetConvs.length} chat(s) from your list.`,
          'success',
        );
      } else if (confirmDialog.kind === 'exit_group' && uid) {
        const conv = confirmDialog.conv;
        const nextParticipants = conv.participantIds.filter((id) => id !== uid);
        const nextAdmins = (conv.adminIds || []).filter((id) => id !== uid);
        if (conv.groupId) {
          await deleteDoc(doc(db, 'groups', conv.groupId, 'members', uid)).catch(() => {});
          await updateDoc(doc(db, 'groups', conv.groupId), { memberCount: increment(-1), updatedAt: now }).catch(() => {});
        }
        if (nextParticipants.length === 0) {
          await updateDoc(doc(db, 'conversations', conv.id), {
            isDeleted: true,
            updatedAt: now,
          });
        } else {
          await updateDoc(doc(db, 'conversations', conv.id), {
            participantIds: nextParticipants,
            ...(Array.isArray(conv.adminIds) ? { adminIds: nextAdmins } : {}),
            updatedAt: now,
          });
        }
        setConversations((prev) => prev.filter((c) => c.id !== conv.id));
        clearListSelection();
        if (selectedConv?.id === conv.id) setSelectedConv(null);
        setGroupInfoOpen(false);
        notify(lang === 'hi' ? 'आपने इस ग्रुप से एग्ज़िट कर लिया है।' : 'You have exited this group.', 'success');
      } else if (confirmDialog.kind === 'delete_group' && uid) {
        const conv = confirmDialog.conv;
        if (!isGroupConvAdmin(conv) && !isPastorOrAdmin) {
          notify(lang === 'hi' ? 'केवल ग्रुप एडमिन इस ग्रुप को डिलीट कर सकते हैं।' : 'Only group admin can delete this group.', 'error');
          setConfirmDialog(null);
          setConfirmBusy(false);
          return;
        }
        await updateDoc(doc(db, 'conversations', conv.id), {
          isDeleted: true,
          updatedAt: now,
        });
        setConversations((prev) => prev.filter((c) => c.id !== conv.id));
        clearListSelection();
        if (selectedConv?.id === conv.id) setSelectedConv(null);
        setGroupInfoOpen(false);
        notify(lang === 'hi' ? 'चैट ग्रुप डिलीट कर दिया गया।' : 'Chat group deleted.', 'success');
      } else if (confirmDialog.kind === 'unsend_message' && selectedConv && uid) {
        // WhatsApp-style Unsend: preserves original fields in Firestore for Super Admin recovery!
        const msgRef = doc(db, 'conversations', selectedConv.id, 'messages', confirmDialog.msg.id);
        await updateDoc(msgRef, {
          isDeleted: true,
          unsent: true,
          deletedAt: now,
          deletedBy: uid,
        });
        setMessages((prev) =>
          prev.map((m) =>
            m.id === confirmDialog.msg.id
              ? { ...m, isDeleted: true, unsent: true, deletedAt: now, deletedBy: uid }
              : m,
          ),
        );
        notify(
          lang === 'hi' ? 'संदेश सभी के लिए वापस ले लिया गया।' : 'Message unsent for everyone.',
          'success',
        );
      } else if (confirmDialog.kind === 'delete_messages' && selectedConv && uid) {
        // Default confirm action in delete_messages triggers Unsend for Everyone (when allowed)
        const ids = confirmDialog.msgIds;
        const chunkSize = 400;
        for (let i = 0; i < ids.length; i += chunkSize) {
          const batch = writeBatch(db);
          for (const msgId of ids.slice(i, i + chunkSize)) {
            batch.update(doc(db, 'conversations', selectedConv.id, 'messages', msgId), {
              isDeleted: true,
              unsent: true,
              deletedAt: now,
              deletedBy: uid,
            });
          }
          await batch.commit();
        }
        const idSet = new Set(ids);
        setMessages((prev) =>
          prev.map((m) =>
            idSet.has(m.id) ? { ...m, isDeleted: true, unsent: true, deletedAt: now, deletedBy: uid } : m,
          ),
        );
        setSelectedMsgIds(new Set());
        setMessageSelectMode(false);
        notify(
          lang === 'hi' ? `${ids.length} संदेश सभी के लिए वापस ले लिए गए।` : `Unsent ${ids.length} message(s).`,
          'success',
        );
      } else if (confirmDialog.kind === 'call_log') {
        await deleteDoc(doc(db, 'calls', confirmDialog.callLogId));
        setCallLogs((prev) => prev.filter((c) => c.id !== confirmDialog.callLogId));
        setSelectedCallIds((prev) => {
          const next = new Set(prev);
          next.delete(confirmDialog.callLogId);
          return next;
        });
        notify(lang === 'hi' ? 'कॉल इतिहास हटा दिया गया।' : 'Call history entry deleted.', 'success');
      } else if (confirmDialog.kind === 'call_logs_bulk') {
        const ids = confirmDialog.ids;
        const chunkSize = 400;
        for (let i = 0; i < ids.length; i += chunkSize) {
          const batch = writeBatch(db);
          for (const id of ids.slice(i, i + chunkSize)) {
            batch.delete(doc(db, 'calls', id));
          }
          await batch.commit();
        }
        const idSet = new Set(ids);
        setCallLogs((prev) => prev.filter((c) => !idSet.has(c.id)));
        setSelectedCallIds(new Set());
        notify(
          lang === 'hi' ? `${ids.length} कॉल रिकॉर्ड हटा दिए गए।` : `Deleted ${ids.length} call record(s).`,
          'success',
        );
      } else if (confirmDialog.kind === 'block_user') {
        await blockUser(confirmDialog.targetUid, confirmDialog.targetName);
        notify(
          lang === 'hi'
            ? `${confirmDialog.targetName} को ब्लॉक कर दिया गया। अब कोई संदेश, फ़ाइल या कॉल नहीं आ-जा सकेगी।`
            : `${confirmDialog.targetName} is now blocked. No messages, files, or calls can pass.`,
          'success',
        );
      } else if (confirmDialog.kind === 'unblock_user') {
        await unblockUser(confirmDialog.targetUid);
        notify(
          lang === 'hi'
            ? `${confirmDialog.targetName} को अनब्लॉक कर दिया गया।`
            : `${confirmDialog.targetName} has been unblocked.`,
          'success',
        );
      }
      setConfirmDialog(null);
    } catch (err) {
      console.error('Action confirm error:', err);
      notify(lang === 'hi' ? 'क्रिया पूरी नहीं हो सकी।' : 'Could not complete action.', 'error');
    } finally {
      setConfirmBusy(false);
    }
  };

  // Delete for Me only (hides locally for current user; Firestore keeps everything for Super Admin recovery!)
  const executeDeleteForMe = (msgIds: string[]) => {
    if (!uid || !selectedConv || msgIds.length === 0) return;
    const nextHidden = addHiddenMessageIds(uid, selectedConv.id, msgIds);
    setHiddenMsgIds(new Set(nextHidden));
    setSelectedMsgIds(new Set());
    setMessageSelectMode(false);
    setActionSheetMsg(null);
    setConfirmDialog(null);
    notify(
      lang === 'hi'
        ? `${msgIds.length} संदेश आपके चैट से हटाए गए।`
        : `Deleted ${msgIds.length} message(s) for you.`,
      'success',
    );
  };

  const openForwardModal = (msgsToForward: LocalChatMessage[]) => {
    const valid = msgsToForward
      .filter((m) => !m.isDeleted && !m._optimistic)
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
    if (valid.length === 0) {
      notify(lang === 'hi' ? 'फ़ॉरवर्ड करने के लिए संदेश चुनें।' : 'Select at least 1 message to forward.', 'error');
      return;
    }
    setForwardMessages(valid);
    setForwardSearch('');
    setForwardConvIds(new Set());
    setForwardFriendUids(new Set());
    setActionSheetMsg(null);
  };

  const handleShareMessagesToApps = async (msgsToShare: LocalChatMessage[], clearSelectionAfter = false) => {
    const valid = msgsToShare
      .filter((m) => !m.isDeleted && !m._optimistic)
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
    if (valid.length === 0) {
      notify(lang === 'hi' ? 'शेयर करने के लिए संदेश या फ़ाइल चुनें।' : 'Select at least 1 message or file to share.', 'error');
      return;
    }
    if (sharingExternal) return;
    setSharingExternal(true);
    setActionSheetMsg(null);
    suppressFocusShield(25000);
    try {
      const items = valid.map((m) => ({
        url: m.attachmentUrl && isSafeUrl(m.attachmentUrl) ? m.attachmentUrl : undefined,
        name: m.attachmentName,
        mimeType: m.attachmentType,
        text:
          m.text ||
          (typeof m.locationLat === 'number' && typeof m.locationLng === 'number'
            ? `${m.locationLabel || 'Location'}: https://www.google.com/maps?q=${m.locationLat},${m.locationLng}`
            : undefined),
      }));
      const res = await shareItemsToOtherApps({
        items,
        title:
          valid.length === 1
            ? valid[0].attachmentName || (lang === 'hi' ? 'चैट फ़ाइल शेयर' : 'Chat Share')
            : lang === 'hi'
              ? `${valid.length} संदेश / फ़ाइलें`
              : `${valid.length} Messages / Files`,
        textFallback: valid.every((m) => !m.attachmentUrl) ? formatMessageCopyText(valid) : undefined,
      });
      if (res.mode === 'copied') {
        notify(
          lang === 'hi'
            ? 'इस ब्राउज़र में डायरेक्ट ऐप शेयर उपलब्ध नहीं है — लिंक/टेक्स्ट कॉपी हो गया।'
            : 'Direct app share is unavailable — link/text copied to clipboard.',
          'success',
        );
      } else if (res.mode === 'failed') {
        notify(
          lang === 'hi' ? 'अन्य ऐप में शेयर नहीं हो सका।' : 'Could not share to other apps.',
          'error',
        );
      }
      if (clearSelectionAfter && res.mode !== 'cancelled' && res.mode !== 'failed') {
        setMessageSelectMode(false);
        setSelectedMsgIds(new Set());
      }
    } finally {
      setSharingExternal(false);
    }
  };

  const toggleForwardConv = (convId: string) => {
    setForwardConvIds((prev) => {
      const next = new Set(prev);
      if (next.has(convId)) next.delete(convId);
      else next.add(convId);
      return next;
    });
  };

  const toggleForwardFriend = (targetUid: string) => {
    setForwardFriendUids((prev) => {
      const next = new Set(prev);
      if (next.has(targetUid)) next.delete(targetUid);
      else next.add(targetUid);
      return next;
    });
  };

  const executeForwardMessages = async () => {
    if (!uid || !profile || forwardingBusy || forwardMessages.length === 0) return;
    const totalTargets = forwardConvIds.size + forwardFriendUids.size;
    if (totalTargets === 0) {
      notify(lang === 'hi' ? 'कम से कम 1 चैट या मित्र चुनें।' : 'Select at least 1 chat or friend.', 'error');
      return;
    }
    setForwardingBusy(true);
    try {
      const resolvedConvs = new Map<string, Conversation>();
      for (const convId of Array.from(forwardConvIds)) {
        const c = conversations.find((item) => item.id === convId);
        if (!c) continue;
        if (c.type === 'group' && c.adminOnlyMessaging !== false && !isGroupConvAdmin(c)) {
          continue;
        }
        if (c.type === 'direct') {
          const otherUid = c.participantIds.find((id) => id !== uid);
          if (otherUid && blockedAnyUids.has(otherUid)) continue;
        }
        resolvedConvs.set(c.id, c);
      }
      for (const targetUid of Array.from(forwardFriendUids)) {
        if (blockedAnyUids.has(targetUid)) continue;
        if (!isPastorOrAdmin && !acceptedFriendUids.has(targetUid)) continue;
        const target = profileByUid.get(targetUid);
        if (!target) continue;
        const directConvId = [uid, targetUid].sort().join('_').slice(0, 120);
        if (resolvedConvs.has(directConvId)) continue;
        const existing = conversations.find((c) => c.id === directConvId);
        if (existing) {
          resolvedConvs.set(directConvId, existing);
          continue;
        }
        const now = new Date().toISOString();
        const convPayload: Omit<Conversation, 'id'> = {
          type: 'direct',
          title: target.fullName.slice(0, 120),
          participantIds: [uid, targetUid],
          lastMessageText: '',
          lastMessageAt: now,
          deletedBy: [],
          isDeleted: false,
          createdAt: now,
          updatedAt: now,
        };
        await setDoc(doc(db, 'conversations', directConvId), convPayload, { merge: true });
        const createdConv: Conversation = { id: directConvId, ...convPayload };
        resolvedConvs.set(directConvId, createdConv);
        setConversations((prev) => [createdConv, ...prev.filter((c) => c.id !== directConvId)]);
      }

      const targets = Array.from(resolvedConvs.values());
      if (targets.length === 0) {
        notify(
          lang === 'hi'
            ? 'कोई मान्य चैट नहीं मिली (केवल एडमिन वाले ग्रुप में आप संदेश नहीं भेज सकते)।'
            : 'No valid recipients selected (only admins can post in admin-only groups).',
          'error',
        );
        return;
      }

      const nowBase = Date.now();
      for (const targetConv of targets) {
        const otherUids = Array.from(
          new Set(
            targetConv.participantIds.filter(
              (id) => id && id !== uid && (targetConv.type !== 'direct' || !blockedAnyUids.has(id)),
            ),
          ),
        );
        let lastPreview = '';
        let lastAt = new Date().toISOString();

        for (let idx = 0; idx < forwardMessages.length; idx += 1) {
          const src = forwardMessages[idx];
          const ts = new Date(nowBase + idx).toISOString();
          lastAt = ts;
          const hasLoc = typeof src.locationLat === 'number' && typeof src.locationLng === 'number';
          const detectedLink = getMessageLink(src);
          lastPreview = (
            src.text ||
            (hasLoc ? `📍 ${src.locationLabel || 'Location'}` : '') ||
            src.attachmentName ||
            (lang === 'hi' ? 'फ़ॉरवर्ड संदेश' : 'Forwarded message')
          ).slice(0, 200);

          const docData = {
            senderId: uid,
            senderName: profile.fullName.slice(0, 120),
            text: (src.text || '').slice(0, 3000),
            ...(src.attachmentUrl
              ? {
                  attachmentUrl: src.attachmentUrl.slice(0, 600),
                  attachmentName: (src.attachmentName || 'File').slice(0, 200),
                  attachmentType: (src.attachmentType || 'application/octet-stream').slice(0, 100),
                }
              : {}),
            ...(hasLoc
              ? {
                  locationLat: src.locationLat,
                  locationLng: src.locationLng,
                  ...(src.locationLabel ? { locationLabel: src.locationLabel.slice(0, 200) } : {}),
                }
              : {}),
            ...(detectedLink ? { linkUrl: detectedLink.slice(0, 600) } : {}),
            forwarded: true,
            isDeleted: false,
            createdAt: ts,
          };

          const createdMsg = await addDoc(collection(db, 'conversations', targetConv.id, 'messages'), docData);
          if (selectedConv?.id === targetConv.id) {
            setMessages((prev) => [...prev, { id: createdMsg.id, ...docData }]);
          }
          realtimeClient.send({
            type: 'chat:ping',
            targetUids: otherUids,
            convId: targetConv.id,
            preview: lastPreview.slice(0, 140),
            dedupKey: `fwd:${targetConv.id}:${uid}:${createdMsg.id}`,
          });
        }

        await updateDoc(doc(db, 'conversations', targetConv.id), {
          lastMessageText: lastPreview,
          lastMessageAt: lastAt,
          lastSenderId: uid,
          lastSenderName: profile.fullName.slice(0, 120),
          deletedBy: [],
          updatedAt: lastAt,
        });

        setConversations((prev) =>
          prev
            .map((c) =>
              c.id === targetConv.id
                ? {
                    ...c,
                    lastMessageText: lastPreview,
                    lastMessageAt: lastAt,
                    lastSenderId: uid,
                    lastSenderName: profile.fullName.slice(0, 120),
                    updatedAt: lastAt,
                  }
                : c,
            )
            .sort((a, b) =>
              (b.lastMessageAt || b.updatedAt || b.createdAt || '').localeCompare(
                a.lastMessageAt || a.updatedAt || a.createdAt || '',
              ),
            ),
        );

        if (otherUids.length > 0 && lastPreview) {
          sendBackgroundPushEvent({
            kind: 'message',
            audience: 'users',
            targetUids: otherUids,
            excludeUid: uid,
            title: `💬 ${profile.fullName}`,
            body: lastPreview.slice(0, 140),
            convId: targetConv.id,
            fromUid: uid,
            fromName: profile.fullName,
            dedupKey: `fwdpush:${targetConv.id}:${uid}:${nowBase}`,
          });
        }
      }

      if (targets.length === 1) {
        setSelectedConv(targets[0]);
      }
      setForwardMessages([]);
      setForwardConvIds(new Set());
      setForwardFriendUids(new Set());
      setMessageSelectMode(false);
      setSelectedMsgIds(new Set());
      notify(
        lang === 'hi'
          ? `${targets.length} चैट में संदेश फ़ॉरवर्ड किए गए!`
          : `Forwarded to ${targets.length} chat(s)!`,
        'success',
      );
    } catch (err) {
      console.error('Forward error:', err);
      notify(lang === 'hi' ? 'फ़ॉरवर्ड करने में त्रुटि हुई।' : 'Could not forward message(s).', 'error');
    } finally {
      setForwardingBusy(false);
    }
  };

  const toggleMitraSelection = (targetUid: string) => {
    if (!acceptedFriendUids.has(targetUid)) return;
    setSelectedMitraUids((prev) =>
      prev.includes(targetUid) ? prev.filter((id) => id !== targetUid) : [...prev, targetUid],
    );
  };

  const searchNorm = memberSearch.trim().toLowerCase();

  // Combine directory with any direct-chat partner not yet present in directory (so search & list always include recent chat users too)
  const allKnownProfiles = useMemo(() => {
    const map = new Map<string, PublicProfile>();
    directory.forEach((m) => map.set(m.uid, m));
    for (const c of conversations) {
      if (c.type !== 'direct' || !uid) continue;
      const otherUid = c.participantIds.find((id) => id !== uid);
      if (!otherUid || map.has(otherUid)) continue;
      map.set(otherUid, {
        uid: otherUid,
        memberCode: '',
        fullName: (c.title || (c.lastSenderId === otherUid ? c.lastSenderName : '') || 'Member').trim(),
        role: 'member',
        status: 'active',
        onlineVisibility: true,
        lastSeenAt: c.lastMessageAt || c.updatedAt || undefined,
        createdAt: c.createdAt || new Date().toISOString(),
        updatedAt: c.updatedAt || c.createdAt || new Date().toISOString(),
      });
    }
    return Array.from(map.values()).sort((a, b) => (a.fullName || '').localeCompare(b.fullName || ''));
  }, [directory, conversations, uid]);

  const recentDirectOtherUids = useMemo(() => {
    const set = new Set<string>();
    if (!uid) return set;
    for (const c of conversations) {
      if (c.type === 'direct') {
        const other = c.participantIds.find((id) => id !== uid);
        if (other) set.add(other);
      }
    }
    return set;
  }, [conversations, uid]);

  const filteredAcceptedFriends = useMemo(
    () =>
      allKnownProfiles.filter((m) => {
        if (!acceptedFriendUids.has(m.uid)) return false;
        if (!searchNorm) return true;
        return (
          (m.fullName || '').toLowerCase().includes(searchNorm) ||
          (m.memberCode || '').toLowerCase().includes(searchNorm)
        );
      }),
    [allKnownProfiles, acceptedFriendUids, searchNorm],
  );

  const filteredOtherMembers = useMemo(
    () =>
      allKnownProfiles.filter((m) => {
        if (acceptedFriendUids.has(m.uid)) return false;
        if (!searchNorm) return true;
        return (
          (m.fullName || '').toLowerCase().includes(searchNorm) ||
          (m.memberCode || '').toLowerCase().includes(searchNorm)
        );
      }),
    [allKnownProfiles, acceptedFriendUids, searchNorm],
  );

  const filteredDirectory = useMemo(
    () => [...filteredAcceptedFriends, ...filteredOtherMembers],
    [filteredAcceptedFriends, filteredOtherMembers],
  );

  const filteredConversations = useMemo(
    () =>
      conversations
        .filter((c) => {
          if (!searchNorm) return true;
          const directOtherUid = c.type === 'direct' ? c.participantIds.find((id) => id !== uid) : undefined;
          const directOther = directOtherUid ? profileByUid.get(directOtherUid) : undefined;
          const displayName = (directOther?.fullName || c.title || '').toLowerCase();
          return displayName.includes(searchNorm) || (c.lastMessageText || '').toLowerCase().includes(searchNorm);
        })
        .sort((a, b) =>
          (b.lastMessageAt || b.updatedAt || b.createdAt || '').localeCompare(
            a.lastMessageAt || a.updatedAt || a.createdAt || '',
          ),
        ),
    [conversations, searchNorm, uid, profileByUid],
  );

  const filteredCallLogs = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return callLogs;
    return callLogs.filter(
      (c) =>
        (c.callerName || '').toLowerCase().includes(q) ||
        (c.calleeName || '').toLowerCase().includes(q) ||
        (c.callType || '').toLowerCase().includes(q) ||
        (c.status || '').toLowerCase().includes(q) ||
        (c.roomId || '').toLowerCase().includes(q),
    );
  }, [callLogs, historySearch]);

  const visibleMessages = useMemo(() => {
    if (!selectedConv) return [];
    const cutoff = uid ? clearedMap[selectedConv.id] || getChatClearedAfter(uid, selectedConv.id) : '';
    return messages.filter((m) => (!cutoff || (m.createdAt || '') > cutoff) && !hiddenMsgIds.has(m.id));
  }, [selectedConv, messages, uid, clearedMap, hiddenMsgIds]);

  const selectedVisibleMessages = useMemo(
    () => visibleMessages.filter((m) => selectedMsgIds.has(m.id)),
    [visibleMessages, selectedMsgIds],
  );

  const selectedNonDeletedMessages = useMemo(
    () => selectedVisibleMessages.filter((m) => !m.isDeleted && !m._optimistic),
    [selectedVisibleMessages],
  );

  const selectedOpenLinkUrl = useMemo(() => {
    for (const m of selectedNonDeletedMessages) {
      const link = getMessageLink(m);
      if (link) return link;
    }
    return '';
  }, [selectedNonDeletedMessages]);

  const selectedPreviewMsg = useMemo(
    () => selectedNonDeletedMessages.find((m) => Boolean(m.attachmentUrl && isSafeUrl(m.attachmentUrl))) || null,
    [selectedNonDeletedMessages],
  );

  const selectedCopyText = useMemo(
    () => formatMessageCopyText(selectedNonDeletedMessages),
    [selectedNonDeletedMessages],
  );

  const selectedCanUnsendAll = useMemo(
    () =>
      selectedVisibleMessages.length > 0 &&
      selectedVisibleMessages.every((m) => !m.isDeleted && !m._optimistic && (m.senderId === uid || isSuperAdmin)),
    [selectedVisibleMessages, uid, isSuperAdmin],
  );

  const selectedSingleSenderProfile = useMemo(() => {
    if (selectedNonDeletedMessages.length !== 1) return null;
    const msg = selectedNonDeletedMessages[0];
    if (msg.senderId === uid) return null;
    const p = profileByUid.get(msg.senderId);
    if (!p) return null;
    if (!isPastorOrAdmin && !acceptedFriendUids.has(p.uid)) return null;
    return p;
  }, [selectedNonDeletedMessages, uid, profileByUid, isPastorOrAdmin, acceptedFriendUids]);

  const deletableVisibleMessages = useMemo(
    () => visibleMessages.filter((m) => !m.isDeleted && !m._optimistic && (m.senderId === uid || isSuperAdmin)),
    [visibleMessages, uid, isSuperAdmin],
  );

  const isGroupConvAdmin = useCallback(
    (conv: Conversation | null | undefined) => {
      if (!conv || conv.type !== 'group' || !uid) return false;
      if (isAdmin || isSuperAdmin) return true;
      if (conv.creatorId === uid) return true;
      if (Array.isArray(conv.adminIds) && conv.adminIds.includes(uid)) return true;
      if (!conv.creatorId && !conv.adminIds && conv.lastSenderId === uid) return true;
      return false;
    },
    [uid, isAdmin, isSuperAdmin],
  );

  const selectedConvDirectOtherUid =
    selectedConv?.type === 'direct' ? selectedConv.participantIds.find((id) => id !== uid) : undefined;
  const isDirectPartnerBlockedByMe = Boolean(
    selectedConvDirectOtherUid && blockedByMeUids.has(selectedConvDirectOtherUid),
  );
  const isDirectPartnerBlockedMe = Boolean(
    selectedConvDirectOtherUid && blockedMeUids.has(selectedConvDirectOtherUid),
  );
  const isDirectPartnerBlocked = isDirectPartnerBlockedByMe || isDirectPartnerBlockedMe;
  const isDirectPartnerFriend = Boolean(
    selectedConvDirectOtherUid && (isPastorOrAdmin || acceptedFriendUids.has(selectedConvDirectOtherUid)),
  );
  const isSelectedGroupAdmin = selectedConv?.type === 'group' ? isGroupConvAdmin(selectedConv) : true;
  const isSelectedGroupAdminOnly = Boolean(
    selectedConv?.type === 'group' && selectedConv.adminOnlyMessaging !== false,
  );
  const canMessageSelectedConv = selectedConv
    ? selectedConv.type === 'group'
      ? isSelectedGroupAdminOnly
        ? isSelectedGroupAdmin
        : true
      : isDirectPartnerFriend && !isDirectPartnerBlocked
    : false;
  const canCallSelectedConv = selectedConv
    ? selectedConv.type === 'direct'
      ? isDirectPartnerFriend && !isDirectPartnerBlocked
      : selectedConv.participantIds.some((id) => id !== uid && !blockedAnyUids.has(id) && (isPastorOrAdmin || acceptedFriendUids.has(id)))
    : false;

  const openGroupInfoModal = () => {
    if (!selectedConv || selectedConv.type !== 'group') return;
    setGroupEditTitle(selectedConv.title || 'Church Group');
    setGroupInfoSearch('');
    setGroupInfoOpen(true);
  };

  const addMemberToGroup = async (target: PublicProfile) => {
    if (!selectedConv || selectedConv.type !== 'group' || !uid || !isGroupConvAdmin(selectedConv) || groupBusyUid) {
      return;
    }
    if (selectedConv.participantIds.includes(target.uid)) return;
    if (selectedConv.participantIds.length >= 50) {
      notify(lang === 'hi' ? 'ग्रुप में अधिकतम 50 सदस्य जुड़ सकते हैं।' : 'Group is full (max 50 members).', 'error');
      return;
    }
    setGroupBusyUid(target.uid);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'conversations', selectedConv.id), {
        participantIds: arrayUnion(target.uid),
        updatedAt: now,
      });
      if (selectedConv.groupId) {
        await setDoc(doc(db, 'groups', selectedConv.groupId, 'members', target.uid), {
          uid: target.uid,
          fullName: target.fullName.slice(0, 120),
          role: 'member',
          joinedAt: now,
        }).catch(() => {});
        await updateDoc(doc(db, 'groups', selectedConv.groupId), {
          memberCount: increment(1),
          updatedAt: now,
        }).catch(() => {});
      }
      const nextParticipants = Array.from(new Set([...selectedConv.participantIds, target.uid])).slice(0, 50);
      setSelectedConv((prev) => (prev ? { ...prev, participantIds: nextParticipants, updatedAt: now } : prev));
      setConversations((prev) =>
        prev.map((c) => (c.id === selectedConv.id ? { ...c, participantIds: nextParticipants, updatedAt: now } : c)),
      );
      notify(
        lang === 'hi' ? `${target.fullName} को ग्रुप में जोड़ा गया।` : `Added ${target.fullName} to group.`,
        'success',
      );
    } catch (err) {
      console.error('Add group member error:', err);
      notify(lang === 'hi' ? 'सदस्य जोड़ा नहीं जा सका।' : 'Could not add member.', 'error');
    } finally {
      setGroupBusyUid(null);
    }
  };

  const removeMemberFromGroup = async (targetUid: string) => {
    if (!selectedConv || selectedConv.type !== 'group' || !uid || !isGroupConvAdmin(selectedConv) || groupBusyUid) {
      return;
    }
    if (targetUid === selectedConv.creatorId && !isSuperAdmin) {
      notify(lang === 'hi' ? 'ग्रुप निर्माता को हटाया नहीं जा सकता।' : 'Group creator cannot be removed.', 'error');
      return;
    }
    if (targetUid === uid) return;
    setGroupBusyUid(targetUid);
    try {
      const now = new Date().toISOString();
      const nextParticipants = selectedConv.participantIds.filter((id) => id !== targetUid);
      const nextAdmins = (selectedConv.adminIds || (selectedConv.creatorId ? [selectedConv.creatorId] : [])).filter(
        (id) => id !== targetUid,
      );
      await updateDoc(doc(db, 'conversations', selectedConv.id), {
        participantIds: nextParticipants,
        adminIds: nextAdmins,
        updatedAt: now,
      });
      if (selectedConv.groupId) {
        await deleteDoc(doc(db, 'groups', selectedConv.groupId, 'members', targetUid)).catch(() => {});
        await updateDoc(doc(db, 'groups', selectedConv.groupId), {
          memberCount: increment(-1),
          updatedAt: now,
        }).catch(() => {});
      }
      setSelectedConv((prev) =>
        prev ? { ...prev, participantIds: nextParticipants, adminIds: nextAdmins, updatedAt: now } : prev,
      );
      setConversations((prev) =>
        prev.map((c) =>
          c.id === selectedConv.id
            ? { ...c, participantIds: nextParticipants, adminIds: nextAdmins, updatedAt: now }
            : c,
        ),
      );
      const targetName = profileByUid.get(targetUid)?.fullName || targetUid;
      notify(
        lang === 'hi' ? `${targetName} को ग्रुप से हटा दिया गया।` : `Removed ${targetName} from group.`,
        'success',
      );
    } catch (err) {
      console.error('Remove group member error:', err);
      notify(lang === 'hi' ? 'सदस्य हटाया नहीं जा सका।' : 'Could not remove member.', 'error');
    } finally {
      setGroupBusyUid(null);
    }
  };

  const toggleGroupMemberAdmin = async (targetUid: string) => {
    if (!selectedConv || selectedConv.type !== 'group' || !uid || !isGroupConvAdmin(selectedConv) || groupBusyUid) {
      return;
    }
    if (targetUid === selectedConv.creatorId) return;
    setGroupBusyUid(targetUid);
    try {
      const now = new Date().toISOString();
      const baseAdmins = new Set<string>(
        Array.isArray(selectedConv.adminIds)
          ? selectedConv.adminIds
          : selectedConv.creatorId
            ? [selectedConv.creatorId]
            : [],
      );
      const willPromote = !baseAdmins.has(targetUid);
      if (willPromote) baseAdmins.add(targetUid);
      else baseAdmins.delete(targetUid);
      const nextAdmins = Array.from(baseAdmins).slice(0, 50);
      await updateDoc(doc(db, 'conversations', selectedConv.id), {
        adminIds: nextAdmins,
        updatedAt: now,
      });
      setSelectedConv((prev) => (prev ? { ...prev, adminIds: nextAdmins, updatedAt: now } : prev));
      setConversations((prev) =>
        prev.map((c) => (c.id === selectedConv.id ? { ...c, adminIds: nextAdmins, updatedAt: now } : c)),
      );
      const targetName = profileByUid.get(targetUid)?.fullName || targetUid;
      notify(
        willPromote
          ? lang === 'hi'
            ? `${targetName} को ग्रुप एडमिन बनाया गया।`
            : `${targetName} is now a Group Admin.`
          : lang === 'hi'
            ? `${targetName} को एडमिन पद से हटाया गया।`
            : `${targetName} dismissed as Group Admin.`,
        'success',
      );
    } catch (err) {
      console.error('Toggle group admin error:', err);
      notify(lang === 'hi' ? 'एडमिन अनुमति अपडेट नहीं हो सकी।' : 'Could not update group admin.', 'error');
    } finally {
      setGroupBusyUid(null);
    }
  };

  const saveGroupTitle = async () => {
    if (!selectedConv || selectedConv.type !== 'group' || !isGroupConvAdmin(selectedConv)) return;
    const clean = groupEditTitle.trim().slice(0, 120);
    if (!clean) return;
    setGroupBusyUid('title');
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'conversations', selectedConv.id), {
        title: clean,
        updatedAt: now,
      });
      setSelectedConv((prev) => (prev ? { ...prev, title: clean, updatedAt: now } : prev));
      setConversations((prev) => prev.map((c) => (c.id === selectedConv.id ? { ...c, title: clean, updatedAt: now } : c)));
      notify(lang === 'hi' ? 'ग्रुप का नाम अपडेट हो गया।' : 'Group name updated.', 'success');
    } catch (err) {
      console.error('Rename group error:', err);
      notify(lang === 'hi' ? 'ग्रुप का नाम बदला नहीं जा सका।' : 'Could not rename group.', 'error');
    } finally {
      setGroupBusyUid(null);
    }
  };

  const toggleGroupAdminOnlySetting = async () => {
    if (!selectedConv || selectedConv.type !== 'group' || !isGroupConvAdmin(selectedConv)) return;
    setGroupBusyUid('mode');
    try {
      const now = new Date().toISOString();
      const nextVal = selectedConv.adminOnlyMessaging === false;
      await updateDoc(doc(db, 'conversations', selectedConv.id), {
        adminOnlyMessaging: nextVal,
        updatedAt: now,
      });
      setSelectedConv((prev) => (prev ? { ...prev, adminOnlyMessaging: nextVal, updatedAt: now } : prev));
      setConversations((prev) =>
        prev.map((c) => (c.id === selectedConv.id ? { ...c, adminOnlyMessaging: nextVal, updatedAt: now } : c)),
      );
      notify(
        nextVal
          ? lang === 'hi'
            ? 'अब केवल ग्रुप एडमिन ही चैट कर सकते हैं।'
            : 'Only Group Admins can send messages now.'
          : lang === 'hi'
            ? 'सभी सदस्य अब ग्रुप में चैट कर सकते हैं।'
            : 'All group members can send messages now.',
        'success',
      );
    } catch (err) {
      console.error('Toggle admin-only mode error:', err);
      notify(lang === 'hi' ? 'सेटिंग अपडेट नहीं हो सकी।' : 'Could not update group setting.', 'error');
    } finally {
      setGroupBusyUid(null);
    }
  };

  const renderMemberActionButtons = (m: PublicProfile, compact = false) => {
    const isMitra = acceptedFriendUids.has(m.uid);
    const isBlockedByMe = blockedByMeUids.has(m.uid);
    const isBlockedMe = blockedMeUids.has(m.uid);
    const incomingReq = pendingReceivedMap.get(m.uid);
    const isPendingSent = pendingSentUids.has(m.uid);
    const pad = compact ? 'p-1.5' : 'p-2';
    const iconCls = compact ? 'w-3.5 h-3.5' : 'w-4 h-4';

    if (isBlockedByMe) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setConfirmDialog({ kind: 'unblock_user', targetUid: m.uid, targetName: m.fullName || 'Member' });
          }}
          className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
          title={lang === 'hi' ? 'अनब्लॉक करें' : 'Unblock'}
        >
          <Ban className="w-3 h-3" />
          <span>{lang === 'hi' ? 'अनब्लॉक' : 'Unblock'}</span>
        </button>
      );
    }

    if (isBlockedMe) {
      return (
        <span className="px-2 py-1 rounded-lg bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-[10px] font-semibold inline-flex items-center gap-1 shrink-0">
          <Ban className="w-3 h-3" />
          <span>{lang === 'hi' ? 'ब्लॉक' : 'Blocked'}</span>
        </span>
      );
    }

    if (isMitra) {
      return (
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              callMemberDirect(m, 'audio');
            }}
            className={`${pad} rounded-lg bg-[#F0F4F8] dark:bg-[#222B36] text-[#1E3A5F] dark:text-[#C59D5F] cursor-pointer`}
            title={lang === 'hi' ? 'मित्र को ऑडियो कॉल करें' : 'Audio Call Mitra'}
          >
            <Phone className={iconCls} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              callMemberDirect(m, 'video');
            }}
            className={`${pad} rounded-lg bg-[#1E3A5F] text-white cursor-pointer`}
            title={lang === 'hi' ? 'मित्र को वीडियो कॉल करें' : 'Video Call Mitra'}
          >
            <Video className={iconCls} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setConfirmDialog({ kind: 'block_user', targetUid: m.uid, targetName: m.fullName || 'Member' });
            }}
            className={`${pad} rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 text-rose-600 dark:text-rose-400 cursor-pointer`}
            title={lang === 'hi' ? 'इस मित्र को ब्लॉक करें' : 'Block Mitra'}
          >
            <Ban className={iconCls} />
          </button>
        </div>
      );
    }

    if (incomingReq) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            acceptMitraRequest(incomingReq);
          }}
          className="px-2.5 py-1.5 rounded-lg bg-emerald-700 text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
        >
          <Check className="w-3 h-3" />
          <span>{lang === 'hi' ? 'स्वीकार करें' : 'Accept'}</span>
        </button>
      );
    }

    if (isPendingSent) {
      return (
        <span className="text-[11px] text-[#78808E] font-medium px-2 py-1 shrink-0">
          {lang === 'hi' ? 'प्रतीक्षारत' : 'Pending'}
        </span>
      );
    }

    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          sendMitraRequest(m);
        }}
        className="px-2.5 py-1.5 rounded-lg border border-[#1E3A5F] dark:border-[#C59D5F] text-[#1E3A5F] dark:text-[#C59D5F] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
      >
        <UserPlus className="w-3 h-3" />
        <span>{lang === 'hi' ? 'मित्र जोड़ें' : 'Add Mitra'}</span>
      </button>
    );
  };

  // Helper to render text with clickable safe URLs
  const renderRichText = (raw: string, onRedBubble = false) => {
    const parts = raw.split(/(https?:\/\/[^\s<>"{}|\\^`[\]]+)/gi);
    return parts.map((part, idx) => {
      if (/^https?:\/\//i.test(part)) {
        const clean = part.replace(/[.,!?;:)]+$/, '');
        const tail = part.slice(clean.length);
        if (isSafeUrl(clean)) {
          return (
            <React.Fragment key={idx}>
              <a
                href={clean}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.stopPropagation();
                  suppressFocusShield(10000);
                }}
                className={
                  onRedBubble
                    ? 'text-white font-medium underline decoration-white/90 break-all'
                    : 'text-[#027EB5] dark:text-[#53BDEB] underline break-all'
                }
              >
                {clean}
              </a>
              {tail}
            </React.Fragment>
          );
        }
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  return (
    <div className="space-y-4">
      {/* Hidden dedicated file inputs (no security popup when clicked!) */}
      <input
        ref={mediaInputRef}
        type="file"
        multiple
        accept="image/*,video/*"
        className="hidden"
        onChange={handleFileUpload}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleFileUpload}
      />
      <input
        ref={docInputRef}
        type="file"
        multiple
        accept="application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip"
        className="hidden"
        onChange={handleFileUpload}
      />
      <input
        ref={audioInputRef}
        type="file"
        multiple
        accept="audio/*"
        className="hidden"
        onChange={handleFileUpload}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#181B20] dark:text-white">
            {lang === 'hi' ? 'चैट एवं ऑडियो/वीडियो कॉल' : 'Chat & Audio/Video Calls'}
          </h1>
          <p className="text-xs text-[#5B6270] dark:text-slate-400 mt-1">
            {lang === 'hi'
              ? 'नई चैट ऊपर दिखेगी। किसी चैट या मित्र को देर तक दबाकर (Long Press) चुनें और कॉल, ग्रुप या डिलीट करें।'
              : 'Recent chats stay on top. Long-press any chat or friend to select for group chat, call, or delete.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowLiveMap(true)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold cursor-pointer shadow-md border border-emerald-400/40 transition-colors"
            title={lang === 'hi' ? 'Google Maps लाइव लोकेशन' : 'Google Maps Live Location'}
          >
            <span className="w-6 h-6 rounded-full bg-white flex items-center justify-center shadow-sm shrink-0">
              <MapPin className="w-4 h-4 text-[#DC2626] fill-[#FEE2E2]" />
            </span>
            <span>{lang === 'hi' ? 'लाइव लोकेशन मैप' : 'Live Location Map'}</span>
          </button>
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#191C20]">
            <button
              type="button"
              onClick={() => setViewMode('chats')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap ${
                viewMode === 'chats' ? 'bg-white dark:bg-[#1E3A5F] dark:text-white shadow-sm' : 'text-[#5B6270] dark:text-slate-400'
              }`}
            >
              {lang === 'hi' ? 'चैट' : 'Chats'}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calls')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                viewMode === 'calls' ? 'bg-white dark:bg-[#1E3A5F] dark:text-white shadow-sm' : 'text-[#5B6270] dark:text-slate-400'
              }`}
            >
              <Video className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'ऑडियो / वीडियो कॉल' : 'Audio / Video Call'}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('history')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap ${
                viewMode === 'history' ? 'bg-white dark:bg-[#1E3A5F] dark:text-white shadow-sm' : 'text-[#5B6270] dark:text-slate-400'
              }`}
            >
              {lang === 'hi' ? 'कॉल इतिहास' : 'Call History'}
            </button>
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap inline-flex items-center gap-1 bg-[#1E3A5F] text-white"
                title={lang === 'hi' ? 'सुपर एडमिन डिलीट चैट रिकवर करें' : 'Super Admin Recover Deleted Chats'}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{lang === 'hi' ? 'रिकवर चैट' : 'Recover'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Dedicated Audio / Video Call & Mitra Group Call Tab */}
      {viewMode === 'calls' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 space-y-4">
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                  {lang === 'hi' ? 'मित्र ग्रुप कॉल (चुनकर कॉल करें)' : 'Mitra Group Call (Select Friends)'}
                </h2>
                {selectedMitraUids.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedMitraUids([])}
                    className="text-xs text-[#5B6270] hover:underline cursor-pointer"
                  >
                    {lang === 'hi' ? 'साफ़ करें' : 'Clear'} ({selectedMitraUids.length})
                  </button>
                )}
              </div>

              <input
                value={groupCallTitle}
                onChange={(e) => setGroupCallTitle(e.target.value)}
                placeholder={lang === 'hi' ? 'ग्रुप कॉल का नाम (वैकल्पिक)' : 'Group call title (optional)'}
                className="w-full h-10 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
              />

              {acceptedFriends.length === 0 ? (
                <div className="rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#EFECE6] dark:border-[#262B32] p-4 text-xs text-[#5B6270]">
                  {lang === 'hi'
                    ? 'अभी आपका कोई स्वीकृत मित्र नहीं है। दाईं ओर से सदस्यों को "मित्र जोड़ें" अनुरोध भेजें या प्राप्त अनुरोध स्वीकार करें।'
                    : 'No accepted Mitra friends yet. Send or accept a Mitra request on the right.'}
                </div>
              ) : (
                <div className="max-h-52 overflow-y-auto divide-y divide-[#EFECE6] dark:divide-[#262B32] rounded-xl border border-[#EFECE6] dark:border-[#262B32]">
                  {acceptedFriends.map((friend) => {
                    const checked = selectedMitraUids.includes(friend.uid);
                    return (
                      <div
                        key={friend.uid}
                        onClick={() => toggleMitraSelection(friend.uid)}
                        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
                          checked ? 'bg-[#D9FDD3]/60 dark:bg-[#005C4B]/40' : 'hover:bg-[#F8F9FA] dark:hover:bg-[#121417]'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="relative shrink-0">
                            <UserAvatar
                              name={friend.fullName}
                              avatarUrl={friend.avatarUrl}
                              size="xs"
                              onClick={
                                isPastorOrAdmin
                                  ? () => openMemberProfile(friend.uid, friend)
                                  : undefined
                              }
                            />
                            {checked && (
                              <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#00A884] text-white flex items-center justify-center ring-2 ring-white dark:ring-[#191C20]">
                                <Check className="w-2.5 h-2.5" />
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate text-[#181B20] dark:text-white">
                              {friend.fullName}
                            </div>
                            <div className="text-[11px] font-mono text-[#78808E]">{friend.memberCode}</div>
                            {(() => {
                              const p = getPresenceInfo(friend, onlineSet, lastSeenMap, lang);
                              if (!p.label) return null;
                              return (
                                <div
                                  className={`text-[10px] leading-tight mt-0.5 ${
                                    p.isOnline
                                      ? 'font-medium text-emerald-700 dark:text-emerald-400'
                                      : 'text-[#667781] dark:text-slate-400'
                                  }`}
                                >
                                  {p.label}
                                </div>
                              );
                            })()}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={selectedMitraUids.length === 0}
                  onClick={() => startMitraGroupCall('group_audio')}
                  className="h-10 rounded-xl bg-[#F0F4F8] dark:bg-[#222B36] text-[#1E3A5F] dark:text-[#C59D5F] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
                >
                  <Phone className="w-4 h-4" />
                  <span>{lang === 'hi' ? `ग्रुप ऑडियो (${selectedMitraUids.length})` : `Group Audio (${selectedMitraUids.length})`}</span>
                </button>
                <button
                  type="button"
                  disabled={selectedMitraUids.length === 0}
                  onClick={() => startMitraGroupCall('group_video')}
                  className="h-10 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
                >
                  <Video className="w-4 h-4" />
                  <span>{lang === 'hi' ? `ग्रुप वीडियो (${selectedMitraUids.length})` : `Group Video (${selectedMitraUids.length})`}</span>
                </button>
              </div>
            </div>

            {isPastorOrAdmin ? (
              <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-4">
                <h2 className="text-base font-semibold flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                  {lang === 'hi' ? 'मीटिंग / कॉल लिंक बनाएं — 100 लोग (एडमिन / पास्टर)' : 'Create Meeting Link — 100 Max (Admin / Pastor)'}
                </h2>
                <input
                  value={customCallTitle}
                  onChange={(e) => setCustomCallTitle(e.target.value)}
                  placeholder={lang === 'hi' ? 'मीटिंग / प्रार्थना कॉल का नाम (वैकल्पिक)' : 'Meeting / Prayer call title (optional)'}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setCustomCallType('group_video')}
                    className={`h-10 rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer ${
                      customCallType === 'group_video' ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]' : 'border-[#D9D3C7] dark:border-[#2E343C]'
                    }`}
                  >
                    <Video className="w-4 h-4" />
                    {lang === 'hi' ? 'वीडियो मीटिंग' : 'Video Meeting'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomCallType('group_audio')}
                    className={`h-10 rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer ${
                      customCallType === 'group_audio' ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]' : 'border-[#D9D3C7] dark:border-[#2E343C]'
                    }`}
                  >
                    <Phone className="w-4 h-4" />
                    {lang === 'hi' ? 'ऑडियो मीटिंग' : 'Audio Meeting'}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleCreateCallLink}
                  className="w-full h-11 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Link2 className="w-4 h-4" />
                  {lang === 'hi' ? 'मीटिंग लिंक बनाएं और कॉपी करें' : 'Create & Copy Meeting Link'}
                </button>
                {generatedLink && (
                  <div className="rounded-xl bg-[#F4F6F9] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2E343C] p-3.5 space-y-3">
                    <div className="text-xs font-semibold">{generatedLink.title}</div>
                    <div className="text-[11px] font-mono text-[#5B6270] break-all">{generatedLink.url}</div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          startCall({
                            roomId: generatedLink.roomId,
                            title: generatedLink.title,
                            callType: generatedLink.callType,
                            isMeeting: true,
                          })
                        }
                        className="px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {generatedLink.callType === 'group_video' ? <Video className="w-3.5 h-3.5" /> : <Phone className="w-3.5 h-3.5" />}
                        {lang === 'hi' ? 'अभी जुड़ें' : 'Join Now'}
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText(generatedLink.url, generatedLink.roomId, lang === 'hi' ? 'लिंक कॉपी हुआ!' : 'Link copied!')}
                        className="px-3 py-2 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedId === generatedLink.roomId ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        {lang === 'hi' ? 'कॉपी' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        onClick={() => shareCallLink(generatedLink.url, generatedLink.title)}
                        className="px-3 py-2 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        {lang === 'hi' ? 'शेयर करें' : 'Share'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  {lang === 'hi' ? 'मीटिंग लिंक अनुमति' : 'Meeting Link Permission'}
                </div>
                <p className="text-xs text-[#5B6270] dark:text-slate-400">
                  {lang === 'hi'
                    ? 'वीडियो या वॉइस मीटिंग लिंक केवल एडमिन या पास्टर द्वारा बनाए जा सकते हैं।'
                    : 'Only Admin or Pastor can create video/voice meeting links.'}
                </p>
              </div>
            )}

            <form
              onSubmit={handleJoinByLinkOrCode}
              className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-3"
            >
              <h2 className="text-base font-semibold">
                {lang === 'hi' ? 'एडमिन / पास्टर के मीटिंग लिंक से जुड़ें' : 'Join via Admin / Pastor Meeting Link'}
              </h2>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  value={joinLinkInput}
                  onChange={(e) => setJoinLinkInput(e.target.value)}
                  placeholder={lang === 'hi' ? 'मीटिंग लिंक या रूम कोड पेस्ट करें' : 'Paste meeting link or room code'}
                  className="flex-1 h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm font-mono"
                />
                <button
                  type="submit"
                  className="h-11 px-5 rounded-xl bg-[#1E3A5F] text-white text-sm font-semibold whitespace-nowrap cursor-pointer"
                >
                  {lang === 'hi' ? 'जुड़ें' : 'Join Call'}
                </button>
              </div>
            </form>
          </div>

          <div className="lg:col-span-6 rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                {lang === 'hi' ? `मेरे स्वीकृत मित्र (${acceptedFriends.length})` : `Accepted Mitra Friends (${acceptedFriends.length})`}
              </h2>
              <button
                type="button"
                onClick={() => loadDirectory(true)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-[#5B6270] cursor-pointer"
                title="Refresh"
              >
                <RefreshCw className={`w-4 h-4 ${loadingDirectory ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
              <input
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder={lang === 'hi' ? 'नाम या SMR ID (SMR-...) से खोजें' : 'Search by Name or SMR ID (SMR-...)'}
                className="w-full h-11 pl-10 pr-8 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
              />
              {memberSearch && (
                <button type="button" onClick={() => setMemberSearch('')} className="absolute right-2.5 top-3 text-slate-400 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="divide-y divide-[#EFECE6] dark:divide-[#262B32] max-h-[440px] overflow-y-auto">
              {filteredDirectory.map((m) => {
                const isMitra = acceptedFriendUids.has(m.uid);
                return (
                  <div
                    key={m.uid}
                    onTouchStart={(e) =>
                      startLongPress(() => {
                        selectUserOnLongPress(m.uid);
                        setViewMode('chats');
                      }, e)
                    }
                    onTouchEnd={clearLongPress}
                    onTouchCancel={clearLongPress}
                    onTouchMove={handleTouchMoveLongPress}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (isLongPressSuppressed()) return;
                      selectUserOnLongPress(m.uid);
                      setViewMode('chats');
                    }}
                    className="py-3 flex items-center justify-between gap-3 select-none [-webkit-touch-callout:none]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (isLongPressSuppressed()) return;
                        startDirectChat(m);
                      }}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="relative shrink-0">
                        <UserAvatar
                          name={m.fullName}
                          avatarUrl={m.avatarUrl}
                          size="sm"
                          onClick={
                            isPastorOrAdmin
                              ? () => openMemberProfile(m.uid, m)
                              : undefined
                          }
                        />
                        {m.onlineVisibility && onlineSet.has(m.uid) && (
                          <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#191C20]" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate flex items-center gap-1.5">
                          <span className="truncate">{m.fullName}</span>
                          {isMitra && (
                            <span className="text-[10px] font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">· {lang === 'hi' ? 'मित्र' : 'Mitra'}</span>
                          )}
                          {!isMitra && recentDirectOtherUids.has(m.uid) && (
                            <span className="text-[10px] font-semibold text-[#008069] dark:text-[#25D366]">· {lang === 'hi' ? 'हालिया चैट' : 'Recent'}</span>
                          )}
                        </div>
                        <div className="text-xs font-mono text-[#78808E]">
                          {m.memberCode}
                        </div>
                        {(() => {
                          const p = getPresenceInfo(m, onlineSet, lastSeenMap, lang);
                          if (!p.label) return null;
                          return (
                            <div
                              className={`font-sans text-[11px] leading-tight mt-0.5 ${
                                p.isOnline
                                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                  : 'text-[#667781] dark:text-slate-400'
                              }`}
                            >
                              {p.label}
                            </div>
                          );
                        })()}
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isMitra && !blockedAnyUids.has(m.uid) && (
                        <button
                          type="button"
                          onClick={() => startDirectChat(m)}
                          className="p-2 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[#1E3A5F] dark:text-[#E5CFA3] cursor-pointer"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </button>
                      )}
                      {renderMemberActionButtons(m, false)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Call History Tab */}
      {viewMode === 'history' && (() => {
        const selectedVisibleCallIds = filteredCallLogs.filter((c) => selectedCallIds.has(c.id)).map((c) => c.id);
        return (
          <div className="space-y-3">
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                {isAdmin && (
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-[#121417] text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setAdminCallScope('mine');
                        setSelectedCallIds(new Set());
                      }}
                      className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${adminCallScope === 'mine' ? 'bg-white dark:bg-[#1E3A5F] dark:text-white shadow-sm' : 'text-[#5B6270]'}`}
                    >
                      {lang === 'hi' ? 'मेरी कॉल' : 'My Calls'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAdminCallScope('all');
                        setSelectedCallIds(new Set());
                      }}
                      className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${adminCallScope === 'all' ? 'bg-white dark:bg-[#1E3A5F] dark:text-white shadow-sm' : 'text-[#5B6270]'}`}
                    >
                      {lang === 'hi' ? 'सभी कॉल (एडमिन)' : 'All Calls (Admin)'}
                    </button>
                  </div>
                )}
                <div className="relative flex-1 min-w-[160px] max-w-xs">
                  <Search className="w-3.5 h-3.5 text-[#78808E] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder={lang === 'hi' ? 'नाम या कॉल प्रकार खोजें...' : 'Search name or call type...'}
                    className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {selectedVisibleCallIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmDialog({
                        kind: 'call_logs_bulk',
                        ids: selectedVisibleCallIds,
                        label: `${selectedVisibleCallIds.length} selected call(s)`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {lang === 'hi' ? `हटाएं (${selectedVisibleCallIds.length})` : `Delete (${selectedVisibleCallIds.length})`}
                  </button>
                )}
                <button type="button" onClick={loadCallLogs} className="p-2 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] cursor-pointer">
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
              {filteredCallLogs.length === 0 ? (
                <div className="p-6 text-sm text-[#5B6270]">{lang === 'hi' ? 'अभी कोई कॉल इतिहास नहीं है।' : 'No call history yet.'}</div>
              ) : (
                filteredCallLogs.map((c) => {
                  const targetUidsForRedial = (c.participantIds || []).filter((id) => id !== uid && acceptedFriendUids.has(id));
                  const otherSingleUid = c.callerId === uid ? c.calleeId : c.callerId;
                  const isGroupLog = c.callType === 'group_audio' || c.callType === 'group_video';
                  const canRedial = isGroupLog ? targetUidsForRedial.length > 0 : Boolean(otherSingleUid && acceptedFriendUids.has(otherSingleUid));
                  const checked = selectedCallIds.has(c.id);
                  return (
                    <div
                      key={c.id}
                      onTouchStart={(e) =>
                        startLongPress(
                          () => setSelectedCallIds((prev) => new Set(prev).add(c.id)),
                          e,
                        )
                      }
                      onTouchEnd={clearLongPress}
                      onTouchCancel={clearLongPress}
                      onTouchMove={handleTouchMoveLongPress}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (isLongPressSuppressed()) return;
                        setSelectedCallIds((prev) => new Set(prev).add(c.id));
                      }}
                      onClick={() => {
                        if (isLongPressSuppressed()) return;
                        if (selectedCallIds.size > 0) {
                          setSelectedCallIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(c.id)) next.delete(c.id);
                            else next.add(c.id);
                            return next;
                          });
                        }
                      }}
                      className={`p-4 flex flex-wrap items-center justify-between gap-3 transition-colors select-none [-webkit-touch-callout:none] ${
                        checked ? 'bg-[#D9FDD3]/50 dark:bg-[#005C4B]/30' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold truncate">
                          {isAdmin && adminCallScope === 'all' ? `${c.callerName || 'Caller'} → ${c.calleeName || c.roomId}` : c.calleeName || c.callerName || c.roomId}
                        </div>
                        <div className="text-xs text-[#78808E]">{c.callType} · {c.status} · {formatTime(c.createdAt)}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {canRedial && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              startCall({
                                roomId: makeId('call'),
                                title: c.calleeName || c.callerName || 'Call',
                                callType: c.callType,
                                isOutgoing: true,
                                ...(isGroupLog ? { targetUids: targetUidsForRedial } : { targetUid: otherSingleUid }),
                              });
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer"
                          >
                            {lang === 'hi' ? 'कॉल करें' : 'Call Again'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDialog({ kind: 'call_log', callLogId: c.id });
                          }}
                          className="p-2 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        );
      })()}

      {/* Main WhatsApp-Style Chats View */}
      {viewMode === 'chats' && (
        <div className="grid lg:grid-cols-12 gap-4 min-h-[580px]">
          {/* Left Panel: Recent Chats + Friends/Members (Long-Press Multi-Select, NO checkboxes!) */}
          <div className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] flex flex-col overflow-hidden">
            {/* WhatsApp-Style Action Bar when items are Long-Pressed & Selected */}
            {listSelectActive ? (
              <div className="px-3 py-2.5 bg-[#075E54] dark:bg-[#1F2C34] text-white flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={clearListSelection}
                    className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
                    title={lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                  >
                    <X className="w-4 h-4" />
                  </button>
                  <span className="text-sm font-semibold tabular-nums truncate">
                    {selectedConvIds.size + selectedUserIds.size} {lang === 'hi' ? 'चयनित' : 'selected'}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {selectedConvIds.size + selectedUserIds.size === 1 && (
                    <>
                      <button
                        type="button"
                        onClick={openSingleSelectedListChat}
                        className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                        title={lang === 'hi' ? 'चैट खोलें' : 'Open Chat'}
                      >
                        <MessageCircle className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={copySingleSelectedListItem}
                        className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                        title={lang === 'hi' ? 'कॉपी करें' : 'Copy Info / Link'}
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => handleBulkCallSelected('audio')}
                    className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                    title={lang === 'hi' ? 'ऑडियो कॉल' : 'Audio Call'}
                  >
                    <Phone className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkCallSelected('video')}
                    className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                    title={lang === 'hi' ? 'वीडियो कॉल' : 'Video Call'}
                  >
                    <Video className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={openGroupCreatorModal}
                    className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                    title={lang === 'hi' ? 'चैट ग्रुप बनाएं' : 'Create Chat Group'}
                  >
                    <Users className="w-4 h-4" />
                  </button>
                  {selectedParticipantUids.length === 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetUid = selectedParticipantUids[0];
                        const targetName = profileByUid.get(targetUid)?.fullName || targetUid;
                        setReportTarget({ targetType: 'user', targetId: targetUid, label: targetName });
                      }}
                      className="p-2 rounded-full hover:bg-white/15 text-amber-200 cursor-pointer"
                      title={lang === 'hi' ? 'गलत व्यवहार की रिपोर्ट करें' : 'Report User Safety Concern'}
                    >
                      <Flag className="w-4 h-4" />
                    </button>
                  )}
                  {selectedConvIds.size > 0 && (() => {
                    const selectedConvs = conversations.filter((c) => selectedConvIds.has(c.id));
                    const singleGroup = selectedConvs.length === 1 && selectedConvs[0].type === 'group' ? selectedConvs[0] : null;
                    const canDeleteSingleGroup = Boolean(
                      singleGroup && (isGroupConvAdmin(singleGroup) || isPastorOrAdmin),
                    );
                    return (
                      <>
                        {singleGroup && (
                          <button
                            type="button"
                            onClick={() => setConfirmDialog({ kind: 'exit_group', conv: singleGroup })}
                            className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                            title={lang === 'hi' ? 'ग्रुप से बाहर निकलें' : 'Exit Group'}
                          >
                            <LogOut className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (canDeleteSingleGroup && singleGroup) {
                              setConfirmDialog({ kind: 'delete_group', conv: singleGroup });
                            } else if (selectedConvs.length === 1) {
                              setConfirmDialog({ kind: 'conversation', conv: selectedConvs[0] });
                            } else if (selectedConvs.length > 1) {
                              setConfirmDialog({ kind: 'conversations_bulk', convs: selectedConvs });
                            }
                          }}
                          className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                          title={canDeleteSingleGroup ? (lang === 'hi' ? 'ग्रुप डिलीट करें' : 'Delete Group') : (lang === 'hi' ? 'चैट हटाएं' : 'Delete Chat')}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    );
                  })()}
                </div>
              </div>
            ) : (
              <div className="p-3 border-b border-[#EFECE6] dark:border-[#262B32] flex items-center gap-2 shrink-0">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder={lang === 'hi' ? 'नाम या SMR ID खोजें...' : 'Search name or SMR ID...'}
                    className="w-full h-9 pl-8 pr-7 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                  />
                  {memberSearch && (
                    <button
                      type="button"
                      onClick={() => setMemberSearch('')}
                      className="absolute right-2 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => loadDirectory(true)}
                  className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-[#5B6270] cursor-pointer shrink-0"
                  title="Refresh"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingDirectory ? 'animate-spin' : ''}`} />
                </button>
              </div>
            )}

            <div className="px-3.5 py-2 border-b border-[#EFECE6] dark:border-[#262B32] flex items-center justify-between text-[11px] font-semibold text-[#5B6270] shrink-0">
              <span>{lang === 'hi' ? 'हालिया चैट (नई ऊपर)' : 'Recent Chats'} ({filteredConversations.length})</span>
              <span className="text-[10px] font-normal text-[#78808E]">
                {lang === 'hi' ? 'चुनने हेतु दबाकर रखें' : 'Hold to select'}
              </span>
            </div>

            <div className="divide-y divide-[#EFECE6] dark:divide-[#262B32] overflow-y-auto max-h-[290px]">
              {filteredConversations.length === 0 ? (
                <div className="px-4 py-4 text-[11px] text-[#78808E]">
                  {loadingChats
                    ? lang === 'hi'
                      ? 'हालिया चैट लोड हो रही हैं...'
                      : 'Loading recent chats...'
                    : lang === 'hi'
                      ? 'कोई बातचीत नहीं — नीचे मित्र चुनें।'
                      : 'No conversations yet — pick an accepted friend below.'}
                </div>
              ) : (
                filteredConversations.map((conv) => {
                  const directOtherUid = conv.type === 'direct' ? conv.participantIds.find((id) => id !== uid) : undefined;
                  const directOther = directOtherUid ? profileByUid.get(directOtherUid) : undefined;
                  const isSelected = selectedConvIds.has(conv.id);
                  const displayName =
                    conv.type === 'direct' && directOther?.fullName
                      ? directOther.fullName
                      : conv.title || (conv.type === 'group' ? 'Group Chat' : 'Direct Chat');
                  return (
                    <div
                      key={conv.id}
                      onTouchStart={(e) => startLongPress(() => selectConvOnLongPress(conv.id), e)}
                      onTouchEnd={clearLongPress}
                      onTouchCancel={clearLongPress}
                      onTouchMove={handleTouchMoveLongPress}
                      onMouseDown={(e) => {
                        if (e.button === 0) startLongPress(() => selectConvOnLongPress(conv.id));
                      }}
                      onMouseUp={clearLongPress}
                      onMouseLeave={clearLongPress}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (isLongPressSuppressed()) return;
                        selectConvOnLongPress(conv.id);
                      }}
                      onClick={() => {
                        if (isLongPressSuppressed()) return;
                        if (listSelectActive) {
                          toggleConvSelect(conv.id);
                        } else {
                          handleSelectConv(conv);
                        }
                      }}
                      className={`px-3.5 py-3 flex items-center gap-3 cursor-pointer select-none [-webkit-touch-callout:none] transition-colors ${
                        isSelected
                          ? 'bg-[#D9FDD3]/70 dark:bg-[#005C4B]/40'
                          : selectedConv?.id === conv.id
                            ? 'bg-[#F0F4F8] dark:bg-[#222B36]'
                            : 'hover:bg-[#F8F9FA] dark:hover:bg-[#14171B]'
                      }`}
                    >
                      <div className="relative shrink-0">
                        <div
                          onClick={
                            isPastorOrAdmin && conv.type === 'direct' && directOtherUid
                              ? (e) => {
                                  e.stopPropagation();
                                  openMemberProfile(directOtherUid, directOther);
                                }
                              : undefined
                          }
                        >
                          <UserAvatar
                            name={displayName}
                            avatarUrl={directOther?.avatarUrl}
                            size="sm"
                            className={isPastorOrAdmin && conv.type === 'direct' && directOtherUid ? 'cursor-pointer hover:ring-2 hover:ring-[#C59D5F]' : ''}
                          />
                        </div>
                        {isSelected ? (
                          <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[#00A884] text-white flex items-center justify-center ring-2 ring-white dark:ring-[#191C20]">
                            <Check className="w-3 h-3" />
                          </span>
                        ) : (
                          directOther?.onlineVisibility &&
                          onlineSet.has(directOther.uid) &&
                          !(directOtherUid && blockedAnyUids.has(directOtherUid)) && (
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[#25D366] ring-2 ring-white dark:ring-[#191C20]" />
                          )
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold truncate text-[#181B20] dark:text-white flex items-center gap-1">
                            {conv.type === 'group' && <Users className="w-3.5 h-3.5 text-[#00A884] shrink-0" />}
                            <span className="truncate">{displayName}</span>
                            {conv.type === 'direct' && directOther?.memberCode && (
                              <span className="text-[11px] font-mono font-normal text-[#1E3A5F] dark:text-[#C59D5F] ml-1 shrink-0">
                                ({directOther.memberCode})
                              </span>
                            )}
                            {conv.type === 'direct' && directOtherUid && blockedAnyUids.has(directOtherUid) && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[9px] font-bold shrink-0">
                                {lang === 'hi' ? 'ब्लॉक' : 'Blocked'}
                              </span>
                            )}
                          </span>
                          <span className="text-[10px] text-[#78808E] tabular-nums shrink-0">
                            {formatTime(conv.lastMessageAt || conv.updatedAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          {(() => {
                            const convTyping = getTypingLabel(conv);
                            if (convTyping && !(directOtherUid && blockedAnyUids.has(directOtherUid))) {
                              return (
                                <div className="text-xs font-semibold text-[#00A884] dark:text-[#25D366] truncate flex-1 flex items-center gap-1.5">
                                  <span className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#25D366] animate-bounce [animation-delay:0ms]" />
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#25D366] animate-bounce [animation-delay:140ms]" />
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#25D366] animate-bounce [animation-delay:280ms]" />
                                  </span>
                                  <span className="truncate">{convTyping}</span>
                                </div>
                              );
                            }
                            if (directOtherUid && blockedAnyUids.has(directOtherUid)) {
                              return (
                                <div className="text-xs text-rose-600 dark:text-rose-400 truncate flex-1">
                                  {blockedByMeUids.has(directOtherUid)
                                    ? lang === 'hi' ? 'आपने ब्लॉक किया हुआ है' : 'You blocked this user'
                                    : lang === 'hi' ? 'चैट ब्लॉक है' : 'Chat is blocked'}
                                </div>
                              );
                            }
                            return (
                              <div className="text-xs text-[#667781] dark:text-[#8696A0] truncate flex-1">
                                {conv.lastMessageText || '—'}
                              </div>
                            );
                          })()}
                          {(() => {
                            const lastRead = lastReadMap[conv.id] || '2020-01-01T00:00:00.000Z';
                            const isUnread =
                              !(directOtherUid && blockedAnyUids.has(directOtherUid)) &&
                              conv.lastMessageAt &&
                              conv.lastMessageAt > lastRead &&
                              conv.lastSenderId !== uid &&
                              selectedConv?.id !== conv.id;
                            if (!isUnread) return null;
                            return (
                              <span className="shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-[#25D366] text-white text-[11px] font-bold flex items-center justify-center tabular-nums shadow-sm">
                                1
                              </span>
                            );
                          })()}
                        </div>
                        {conv.type === 'direct' && directOther && !(directOtherUid && blockedAnyUids.has(directOtherUid)) && (() => {
                          const p = getPresenceInfo(directOther, onlineSet, lastSeenMap, lang);
                          if (!p.label) return null;
                          return (
                            <div
                              className={`text-[10.5px] leading-tight mt-0.5 ${
                                p.isOnline
                                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                  : 'text-[#667781] dark:text-[#8696A0]'
                              }`}
                            >
                              {p.label}
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-3.5 py-2 border-t border-b border-[#EFECE6] dark:border-[#262B32] text-[11px] font-semibold text-[#5B6270] flex items-center justify-between shrink-0">
              <span>{lang === 'hi' ? 'मित्र और सदस्य' : 'Friends & Members'} ({filteredDirectory.length})</span>
            </div>

            <div className="divide-y divide-[#EFECE6] dark:divide-[#262B32] overflow-y-auto flex-1 max-h-[280px]">
              {filteredDirectory.map((m) => {
                const isSelected = selectedUserIds.has(m.uid);
                return (
                  <div
                    key={m.uid}
                    onTouchStart={(e) => startLongPress(() => selectUserOnLongPress(m.uid), e)}
                    onTouchEnd={clearLongPress}
                    onTouchCancel={clearLongPress}
                    onTouchMove={handleTouchMoveLongPress}
                    onMouseDown={(e) => {
                      if (e.button === 0) startLongPress(() => selectUserOnLongPress(m.uid));
                    }}
                    onMouseUp={clearLongPress}
                    onMouseLeave={clearLongPress}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (isLongPressSuppressed()) return;
                      selectUserOnLongPress(m.uid);
                    }}
                    onClick={() => {
                      if (isLongPressSuppressed()) return;
                      if (listSelectActive) {
                        toggleUserSelect(m.uid);
                      } else {
                        startDirectChat(m);
                      }
                    }}
                    className={`px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer select-none [-webkit-touch-callout:none] transition-colors ${
                      isSelected
                        ? 'bg-[#D9FDD3]/70 dark:bg-[#005C4B]/40'
                        : 'hover:bg-[#F8F9FA] dark:hover:bg-[#14171B]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 flex items-center gap-2.5">
                      <div
                        className="relative shrink-0"
                        onClick={
                          isPastorOrAdmin
                            ? (e) => {
                                e.stopPropagation();
                                openMemberProfile(m.uid, m);
                              }
                            : undefined
                        }
                      >
                        <UserAvatar
                          name={m.fullName}
                          avatarUrl={m.avatarUrl}
                          size="xs"
                          className={isPastorOrAdmin ? 'cursor-pointer hover:ring-2 hover:ring-[#C59D5F]' : ''}
                        />
                        {isSelected ? (
                          <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#00A884] text-white flex items-center justify-center ring-2 ring-white dark:ring-[#191C20]">
                            <Check className="w-2.5 h-2.5" />
                          </span>
                        ) : m.onlineVisibility && onlineSet.has(m.uid) && !blockedAnyUids.has(m.uid) ? (
                          <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[#25D366] ring-2 ring-white dark:ring-[#191C20]" />
                        ) : null}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate flex items-center gap-1.5">
                          <span className="truncate">{m.fullName}</span>
                          {acceptedFriendUids.has(m.uid) && (
                            <span className="text-[10px] text-[#1E3A5F] dark:text-[#C59D5F] shrink-0">
                              · {lang === 'hi' ? 'मित्र' : 'Mitra'}
                            </span>
                          )}
                          {!acceptedFriendUids.has(m.uid) && recentDirectOtherUids.has(m.uid) && (
                            <span className="text-[10px] text-[#008069] dark:text-[#25D366] shrink-0">
                              · {lang === 'hi' ? 'हालिया' : 'Recent'}
                            </span>
                          )}
                        </div>
                        {m.memberCode && (
                          <div className="text-[10.5px] font-mono text-[#78808E] truncate">
                            {m.memberCode}
                          </div>
                        )}
                        {!blockedAnyUids.has(m.uid) && (() => {
                          const p = getPresenceInfo(m, onlineSet, lastSeenMap, lang);
                          if (!p.label) return null;
                          return (
                            <div
                              className={`text-[10.5px] leading-tight mt-0.5 ${
                                p.isOnline
                                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                  : 'text-[#667781] dark:text-[#8696A0]'
                              }`}
                            >
                              {p.label}
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                    {!listSelectActive && renderMemberActionButtons(m, true)}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Panel: Authentic WhatsApp-Style Active Chat Page */}
          <div
            className={`${
              selectedConv ? 'fixed inset-0 z-50 lg:static lg:inset-auto lg:z-auto flex' : 'hidden lg:flex'
            } lg:col-span-8 lg:rounded-2xl bg-[#EFEAE2] dark:bg-[#0B141A] lg:border border-[#E7E1D7] dark:border-[#2A2E35] flex-col overflow-hidden lg:h-[calc(100vh-12rem)] lg:min-h-[600px]`}
          >
            {selectedConv ? (() => {
              const directPartner = selectedConvDirectOtherUid ? profileByUid.get(selectedConvDirectOtherUid) : undefined;
              const partnerPresence = getPresenceInfo(directPartner, onlineSet, lastSeenMap, lang);
              const partnerOnline = partnerPresence.isOnline;
              const headerName =
                selectedConv.type === 'direct' && directPartner?.fullName
                  ? directPartner.fullName
                  : selectedConv.title || 'Chat';
              const whatsappBg =
                "url(\"data:image/svg+xml,%3Csvg width='60' height='60' viewBox='0 0 60 60' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='%23888888' fill-opacity='0.06' fill-rule='evenodd'%3E%3Ccircle cx='12' cy='12' r='1.5'/%3E%3Ccircle cx='42' cy='24' r='1.2'/%3E%3Ccircle cx='28' cy='46' r='1.4'/%3E%3Ccircle cx='50' cy='50' r='1'/%3E%3C/g%3E%3C/svg%3E\")";

              return (
                <>
                  {/* Header (switches to WhatsApp Selection Action Bar when messages are long-pressed!) */}
                  {messageSelectMode ? (
                    <div className="px-2 sm:px-3 py-2.5 bg-[#075E54] dark:bg-[#1F2C34] text-white flex items-center justify-between gap-2 shadow-sm shrink-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => {
                            setMessageSelectMode(false);
                            setSelectedMsgIds(new Set());
                          }}
                          className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                          title={lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                        >
                          <X className="w-5 h-5" />
                        </button>
                        <span className="text-sm font-semibold tabular-nums">
                          {selectedMsgIds.size} {lang === 'hi' ? 'चयनित' : 'selected'}
                        </span>
                      </div>
                      <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                        {selectedNonDeletedMessages.length === 1 && canMessageSelectedConv && (
                          <button
                            type="button"
                            onClick={() => {
                              setReplyTo(selectedNonDeletedMessages[0]);
                              setMessageSelectMode(false);
                              setSelectedMsgIds(new Set());
                            }}
                            className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                            title={lang === 'hi' ? 'जवाब दें (Reply)' : 'Reply'}
                          >
                            <Reply className="w-[18px] h-[18px]" />
                          </button>
                        )}
                        {selectedOpenLinkUrl ? (
                          <a
                            href={selectedOpenLinkUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => suppressFocusShield(10000)}
                            className="p-2 rounded-full hover:bg-white/15 text-white cursor-pointer"
                            title={lang === 'hi' ? 'लिंक खोलें' : 'Open Link'}
                          >
                            <ExternalLink className="w-[18px] h-[18px]" />
                          </a>
                        ) : selectedPreviewMsg ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewAsset({
                                url: selectedPreviewMsg.attachmentUrl!,
                                name: selectedPreviewMsg.attachmentName || 'File',
                                mimeType: selectedPreviewMsg.attachmentType,
                                kind: inferMediaKind(
                                  selectedPreviewMsg.attachmentType,
                                  selectedPreviewMsg.attachmentName,
                                  selectedPreviewMsg.attachmentUrl,
                                ),
                                messageId: selectedPreviewMsg.id,
                              })
                            }
                            className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                            title={lang === 'hi' ? 'फ़ाइल खोलें' : 'Open File'}
                          >
                            <ExternalLink className="w-[18px] h-[18px]" />
                          </button>
                        ) : null}
                        {selectedSingleSenderProfile && selectedConv.type === 'group' && (
                          <button
                            type="button"
                            onClick={() => {
                              setMessageSelectMode(false);
                              setSelectedMsgIds(new Set());
                              startDirectChat(selectedSingleSenderProfile);
                            }}
                            className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                            title={lang === 'hi' ? 'चैट खोलें' : 'Open Chat'}
                          >
                            <MessageCircle className="w-[18px] h-[18px]" />
                          </button>
                        )}
                        {selectedCopyText && (
                          <button
                            type="button"
                            onClick={async () => {
                              await copyText(
                                selectedCopyText,
                                'bulk-copy',
                                lang === 'hi'
                                  ? selectedNonDeletedMessages.length > 1
                                    ? `${selectedNonDeletedMessages.length} संदेश कॉपी हो गए!`
                                    : 'कॉपी हो गया!'
                                  : selectedNonDeletedMessages.length > 1
                                    ? `${selectedNonDeletedMessages.length} messages copied!`
                                    : 'Copied!',
                              );
                              setMessageSelectMode(false);
                              setSelectedMsgIds(new Set());
                            }}
                            className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                            title={lang === 'hi' ? 'कॉपी करें' : 'Copy'}
                          >
                            <Copy className="w-[18px] h-[18px]" />
                          </button>
                        )}
                        {selectedNonDeletedMessages.length > 0 && (
                          <>
                            <button
                              type="button"
                              disabled={sharingExternal}
                              onClick={() => handleShareMessagesToApps(selectedNonDeletedMessages, true)}
                              className="p-2 rounded-full hover:bg-white/15 cursor-pointer disabled:opacity-50"
                              title={lang === 'hi' ? 'अन्य ऐप में शेयर करें' : 'Share to other apps'}
                            >
                              {sharingExternal ? (
                                <RefreshCw className="w-[18px] h-[18px] animate-spin" />
                              ) : (
                                <Share2 className="w-[18px] h-[18px]" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => openForwardModal(selectedNonDeletedMessages)}
                              className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                              title={lang === 'hi' ? 'फ़ॉरवर्ड करें' : 'Forward'}
                            >
                              <Forward className="w-[18px] h-[18px]" />
                            </button>
                          </>
                        )}
                        {selectedMsgIds.size > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDialog({
                                kind: 'delete_messages',
                                msgIds: Array.from(selectedMsgIds),
                                canUnsendAll: selectedCanUnsendAll,
                              })
                            }
                            className="p-2 rounded-full hover:bg-white/15 text-rose-200 hover:text-white cursor-pointer"
                            title={lang === 'hi' ? 'हटाएं' : 'Delete'}
                          >
                            <Trash2 className="w-[18px] h-[18px]" />
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="px-2 sm:px-4 py-2.5 bg-[#075E54] dark:bg-[#1F2C34] text-white flex items-center justify-between gap-2 shadow-sm shrink-0">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => setSelectedConv(null)}
                          className="p-2 rounded-full hover:bg-white/15 cursor-pointer shrink-0"
                          title={lang === 'hi' ? 'वापस जाएं' : 'Back'}
                        >
                          <ArrowLeft className="w-5 h-5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (selectedConv.type === 'group') {
                              openGroupInfoModal();
                            } else if (isPastorOrAdmin && selectedConvDirectOtherUid) {
                              openMemberProfile(selectedConvDirectOtherUid, directPartner);
                            }
                          }}
                          className={`flex items-center gap-2 min-w-0 flex-1 text-left ${
                            selectedConv.type === 'group' || (isPastorOrAdmin && selectedConvDirectOtherUid)
                              ? 'cursor-pointer hover:opacity-90'
                              : 'cursor-default'
                          }`}
                          title={
                            selectedConv.type === 'group'
                              ? lang === 'hi' ? 'ग्रुप जानकारी व सदस्य प्रबंधन' : 'Group Info & Members'
                              : isPastorOrAdmin
                                ? lang === 'hi' ? 'पूरी प्रोफ़ाइल देखें (एडमिन/पास्टर)' : 'View Full Profile (Admin/Pastor)'
                                : undefined
                          }
                        >
                          <div className="relative shrink-0">
                            <UserAvatar name={headerName} avatarUrl={directPartner?.avatarUrl} size="sm" />
                            {partnerOnline && !isDirectPartnerBlocked && (
                              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[#25D366] ring-2 ring-[#075E54] dark:ring-[#1F2C34]" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm sm:text-[15px] font-semibold truncate leading-tight flex items-center gap-1.5">
                              <span className="truncate">{headerName}</span>
                              {selectedConv.type === 'group' && isSelectedGroupAdmin && (
                                <span className="px-1.5 py-0.5 rounded bg-white/20 text-[9px] font-bold uppercase tracking-wider shrink-0">
                                  Admin
                                </span>
                              )}
                              {selectedConv.type === 'direct' && isDirectPartnerBlocked && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-500/90 text-white text-[9px] font-bold shrink-0">
                                  {lang === 'hi' ? 'ब्लॉक' : 'Blocked'}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-white/85 truncate leading-tight mt-0.5 flex items-center gap-1.5">
                              {(() => {
                                if (selectedConv.type === 'direct' && isDirectPartnerBlocked) {
                                  return (
                                    <span className="text-rose-200 font-medium">
                                      {isDirectPartnerBlockedByMe
                                        ? lang === 'hi' ? 'आपने ब्लॉक कर रखा है' : 'You blocked this user'
                                        : lang === 'hi' ? 'यह चैट ब्लॉक है' : 'Chat is blocked'}
                                    </span>
                                  );
                                }
                                const headerTyping = getTypingLabel(selectedConv);
                                if (headerTyping) {
                                  return (
                                    <span className="text-[#25D366] font-semibold inline-flex items-center gap-1 truncate">
                                      <span className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
                                        <span className="w-1.5 h-1.5 rounded-full bg-[#25D366] animate-bounce [animation-delay:0ms]" />
                                        <span className="w-1.5 h-1.5 rounded-full bg-[#25D366] animate-bounce [animation-delay:140ms]" />
                                        <span className="w-1.5 h-1.5 rounded-full bg-[#25D366] animate-bounce [animation-delay:280ms]" />
                                      </span>
                                      <span className="truncate">{headerTyping}</span>
                                    </span>
                                  );
                                }
                                if (selectedConv.type === 'group') {
                                  return (
                                    <span>
                                      {selectedConv.participantIds.length} {lang === 'hi' ? 'सदस्य' : 'members'}
                                      {isSelectedGroupAdminOnly
                                        ? lang === 'hi'
                                          ? ' · केवल एडमिन चैट'
                                          : ' · Admins only'
                                        : ''}
                                    </span>
                                  );
                                }
                                if (partnerOnline) {
                                  return <span className="text-[#86EFAC] font-medium">{lang === 'hi' ? 'ऑनलाइन' : 'online'}</span>;
                                }
                                if (partnerPresence.label) {
                                  return <span>{partnerPresence.label}</span>;
                                }
                                return <span>{directPartner?.memberCode || (lang === 'hi' ? 'मित्र चैट' : 'Mitra chat')}</span>;
                              })()}
                            </div>
                          </div>
                        </button>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        {selectedConv.type === 'group' && (
                          <button
                            type="button"
                            onClick={openGroupInfoModal}
                            className="p-2 rounded-full hover:bg-white/15 text-white cursor-pointer"
                            title={lang === 'hi' ? 'ग्रुप सदस्य जोड़ें/हटाएं व जानकारी' : 'Group Info & Manage Members'}
                          >
                            <Users className="w-[18px] h-[18px]" />
                          </button>
                        )}
                        {canCallSelectedConv && (
                          <>
                            <button
                              type="button"
                              onClick={() => triggerCall('video')}
                              className="p-2.5 rounded-full hover:bg-white/15 text-white cursor-pointer"
                              title={lang === 'hi' ? 'वीडियो कॉल' : 'Video Call'}
                            >
                              <Video className="w-5 h-5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => triggerCall('audio')}
                              className="p-2.5 rounded-full hover:bg-white/15 text-white cursor-pointer"
                              title={lang === 'hi' ? 'वॉइस कॉल' : 'Voice Call'}
                            >
                              <Phone className="w-[18px] h-[18px]" />
                            </button>
                          </>
                        )}
                        {selectedConv.type === 'direct' && selectedConvDirectOtherUid && (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDialog({
                                kind: isDirectPartnerBlockedByMe ? 'unblock_user' : 'block_user',
                                targetUid: selectedConvDirectOtherUid,
                                targetName: headerName,
                              })
                            }
                            className={`p-2 rounded-full hover:bg-white/15 cursor-pointer ${
                              isDirectPartnerBlockedByMe ? 'text-[#86EFAC]' : 'text-rose-200 hover:text-white'
                            }`}
                            title={
                              isDirectPartnerBlockedByMe
                                ? lang === 'hi' ? 'यूज़र को अनब्लॉक करें' : 'Unblock User'
                                : lang === 'hi' ? 'यूज़र को ब्लॉक करें' : 'Block User'
                            }
                          >
                            <Ban className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setReportTarget(
                              selectedConv.type === 'group'
                                ? { targetType: 'group', targetId: selectedConv.id, label: headerName }
                                : {
                                    targetType: 'user',
                                    targetId: selectedConvDirectOtherUid || selectedConv.id,
                                    label: headerName,
                                  },
                            )
                          }
                          className="p-2 rounded-full hover:bg-white/15 text-amber-200 hover:text-white cursor-pointer"
                          title={lang === 'hi' ? 'सुरक्षा रिपोर्ट करें' : 'Report Safety Concern'}
                        >
                          <Flag className="w-4 h-4" />
                        </button>
                        {selectedConv.type === 'group' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setConfirmDialog({ kind: 'exit_group', conv: selectedConv })}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer shrink-0"
                              title={lang === 'hi' ? 'ग्रुप से बाहर निकलें' : 'Exit Group'}
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">{lang === 'hi' ? 'एग्ज़िट' : 'Exit'}</span>
                            </button>
                            {(isSelectedGroupAdmin || isPastorOrAdmin) && (
                              <button
                                type="button"
                                onClick={() => setConfirmDialog({ kind: 'delete_group', conv: selectedConv })}
                                className="p-2 rounded-full hover:bg-white/15 text-rose-200 hover:text-white cursor-pointer"
                                title={lang === 'hi' ? 'ग्रुप डिलीट करें' : 'Delete Group'}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDialog({ kind: 'conversation', conv: selectedConv })}
                            className="p-2 rounded-full hover:bg-white/15 text-white/85 cursor-pointer"
                            title={lang === 'hi' ? 'चैट हटाएं' : 'Delete Chat'}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Messages Stream */}
                  <div
                    data-no-swipe="true"
                    onClick={() => attachMenuOpen && setAttachMenuOpen(false)}
                    className="flex-1 px-3 sm:px-5 py-4 overflow-y-auto overflow-x-hidden touch-pan-y bg-[#EFEAE2] dark:bg-[#0B141A]"
                    style={{ backgroundImage: whatsappBg }}
                  >
                    {visibleMessages.length === 0 && (
                      <div className="mx-auto max-w-xs text-center rounded-xl bg-[#FFF5C4]/90 dark:bg-[#182229] px-3.5 py-2 text-[11px] text-[#54656F] dark:text-[#8696A0] shadow-xs mt-4">
                        {lang === 'hi'
                          ? `${headerName} के साथ चैट, फोटो/वीडियो/PDF/डॉक्यूमेंट, वॉइस, लिंक और लोकेशन शेयरिंग शुरू करें।`
                          : `Share text, photos, videos, PDFs, documents, voice notes, links & location with ${headerName}.`}
                      </div>
                    )}

                    {visibleMessages.map((msg, msgIdx) => {
                      const isMine = msg.senderId === uid;
                      const prevMsg = msgIdx > 0 ? visibleMessages[msgIdx - 1] : null;
                      const isFirstInGroup = !prevMsg || prevMsg.senderId !== msg.senderId || Boolean(prevMsg.isDeleted) !== Boolean(msg.isDeleted);
                      const rowSpacingClass = msgIdx === 0 ? '' : isFirstInGroup ? 'mt-3.5' : 'mt-1';
                      const isMsgSending = msg._status === 'sending' || Boolean(msg._optimistic);
                      const isMsgFailed = msg._status === 'failed';
                      const canSelectMsg = !isMsgSending && !isMsgFailed;
                      const canUnsend = !msg.isDeleted && !isMsgSending && !isMsgFailed && (isMine || isSuperAdmin);
                      const msgChecked = selectedMsgIds.has(msg.id);
                      const canSwipeReply = !messageSelectMode && canMessageSelectedConv && !msg.isDeleted;
                      const activeSwipe = swipeReplyUi?.id === msg.id ? swipeReplyUi : null;
                      const swipeDx = activeSwipe ? activeSwipe.dx : 0;
                      const swipeProgress = Math.min(1, swipeDx / 48);
                      const swipeReady = Boolean(activeSwipe?.ready);

                      const enterMessageSelect = () => {
                        if (!canSelectMsg) return;
                        setMessageSelectMode(true);
                        setSelectedMsgIds((prev) => {
                          const next = new Set(prev);
                          next.add(msg.id);
                          return next;
                        });
                      };

                      const toggleMsgCheck = () => {
                        if (!canSelectMsg) return;
                        setSelectedMsgIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(msg.id)) next.delete(msg.id);
                          else next.add(msg.id);
                          if (next.size === 0) setMessageSelectMode(false);
                          return next;
                        });
                      };

                      // Unsent / Deleted bubble (hides content from normal users, preserved in DB for Super Admin!)
                      if (msg.isDeleted) {
                        return (
                          <div
                            key={msg.id}
                            onTouchStart={(e) => startLongPress(() => enterMessageSelect(), e)}
                            onTouchEnd={clearLongPress}
                            onTouchCancel={clearLongPress}
                            onTouchMove={handleTouchMoveLongPress}
                            onMouseDown={(e) => {
                              if (e.button === 0) startLongPress(() => enterMessageSelect());
                            }}
                            onMouseUp={clearLongPress}
                            onMouseLeave={clearLongPress}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              if (isLongPressSuppressed()) return;
                              enterMessageSelect();
                            }}
                            onClick={() => {
                              if (isLongPressSuppressed()) return;
                              if (messageSelectMode) toggleMsgCheck();
                            }}
                            className={`flex items-center gap-2 select-none [-webkit-touch-callout:none] ${rowSpacingClass} ${isMine ? 'justify-end' : 'justify-start'} ${
                              msgChecked ? 'bg-[#00A884]/15 -mx-2 px-2 py-1 rounded-xl' : ''
                            } ${messageSelectMode ? 'cursor-pointer' : ''}`}
                          >
                            {messageSelectMode && (
                              <span
                                className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 order-first ${
                                  msgChecked
                                    ? 'bg-[#00A884] border-[#00A884] text-white'
                                    : 'border-[#8696A0]/60 bg-white/50 dark:bg-black/20'
                                }`}
                              >
                                {msgChecked && <Check className="w-3 h-3" />}
                              </span>
                            )}
                            <div
                              className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-xs italic flex items-center gap-1.5 shadow-xs select-none ${
                                isMine
                                  ? 'bg-[#43A047]/80 dark:bg-[#388E3C]/75 text-white/90'
                                  : 'bg-[#EC4899]/80 dark:bg-[#DB2777]/75 text-white/90'
                              }`}
                            >
                              <Ban className="w-3.5 h-3.5 shrink-0 opacity-75" />
                              <span>
                                {lang === 'hi'
                                  ? isMine
                                    ? 'आपने यह संदेश वापस ले लिया'
                                    : 'यह संदेश वापस ले लिया गया'
                                  : isMine
                                    ? 'You unsent this message'
                                    : 'This message was unsent'}
                              </span>
                              <span className="ml-1.5 text-[10px] not-italic opacity-70 tabular-nums">
                                {formatTime(msg.createdAt)}
                              </span>
                            </div>
                          </div>
                        );
                      }

                      const hasLoc = typeof msg.locationLat === 'number' && typeof msg.locationLng === 'number';
                      const mapHref = hasLoc ? buildMapLink(msg.locationLat!, msg.locationLng!) : '';

                      return (
                        <div
                          key={msg.id}
                          onTouchStart={(e) => {
                            const t = e.touches?.[0];
                            if (canSwipeReply && t) {
                              swipeReplyRef.current = {
                                msgId: msg.id,
                                startX: t.clientX,
                                startY: t.clientY,
                                axis: 'none',
                                dx: 0,
                                ready: false,
                                vibrated: false,
                              };
                            } else {
                              swipeReplyRef.current = null;
                            }
                            startLongPress(() => {
                              if (!messageSelectMode) {
                                enterMessageSelect();
                              } else {
                                setActionSheetMsg(msg);
                              }
                            }, e);
                          }}
                          onTouchMove={(e) => {
                            const st = swipeReplyRef.current;
                            const t = e.touches?.[0];
                            if (st && st.msgId === msg.id && t && canSwipeReply) {
                              const rawDx = t.clientX - st.startX;
                              const rawDy = t.clientY - st.startY;
                              if (st.axis === 'none') {
                                if (Math.abs(rawDy) > 8 && Math.abs(rawDy) >= Math.abs(rawDx)) {
                                  st.axis = 'y';
                                  clearLongPress();
                                } else if (rawDx > 8 && Math.abs(rawDx) > Math.abs(rawDy)) {
                                  st.axis = 'x';
                                  clearLongPress();
                                } else if (rawDx < -8 && Math.abs(rawDx) > Math.abs(rawDy)) {
                                  st.axis = 'y';
                                  clearLongPress();
                                }
                              }
                              if (st.axis === 'x') {
                                clearLongPress();
                                e.stopPropagation();
                                const clamped = Math.min(78, Math.max(0, rawDx <= 64 ? rawDx : 64 + (rawDx - 64) * 0.25));
                                const ready = clamped >= 48;
                                if (ready && !st.vibrated) {
                                  st.vibrated = true;
                                  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                                    try {
                                      navigator.vibrate(12);
                                    } catch {
                                      // ignore
                                    }
                                  }
                                }
                                st.dx = clamped;
                                st.ready = ready;
                                setSwipeReplyUi({ id: msg.id, dx: clamped, ready });
                                return;
                              }
                            }
                            handleTouchMoveLongPress(e);
                          }}
                          onTouchEnd={() => {
                            clearLongPress();
                            const st = swipeReplyRef.current;
                            swipeReplyRef.current = null;
                            if (st && st.msgId === msg.id && st.axis === 'x') {
                              swipeSuppressedAtRef.current = Date.now();
                              if (st.ready && canSwipeReply) {
                                triggerReplyForMessage(msg);
                              }
                              setSwipeReplyUi(null);
                              return;
                            }
                            if (swipeReplyUi?.id === msg.id) setSwipeReplyUi(null);
                          }}
                          onTouchCancel={() => {
                            clearLongPress();
                            swipeReplyRef.current = null;
                            if (swipeReplyUi?.id === msg.id) setSwipeReplyUi(null);
                          }}
                          onMouseDown={(e) => {
                            if (e.button === 0 && !messageSelectMode) {
                              startLongPress(() => enterMessageSelect());
                            }
                          }}
                          onMouseUp={clearLongPress}
                          onMouseLeave={clearLongPress}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            if (isLongPressSuppressed()) return;
                            setActionSheetMsg(msg);
                          }}
                          onClickCapture={(e) => {
                            if (isSwipeSuppressed()) {
                              e.preventDefault();
                              e.stopPropagation();
                            }
                          }}
                          onClick={() => {
                            if (isLongPressSuppressed() || isSwipeSuppressed()) return;
                            if (messageSelectMode) {
                              toggleMsgCheck();
                            }
                          }}
                          className={`relative flex items-center gap-2 select-none [-webkit-touch-callout:none] ${rowSpacingClass} ${
                            isMine ? 'justify-end' : 'justify-start'
                          } ${msgChecked ? 'bg-[#00A884]/15 -mx-2 px-2 py-1 rounded-xl' : ''} ${
                            messageSelectMode ? 'cursor-pointer' : ''
                          }`}
                        >
                          {/* WhatsApp Swipe-Right Reply Indicator (incoming left-aligned bubbles) */}
                          {!isMine && activeSwipe && swipeDx > 4 && (
                            <span
                              aria-hidden="true"
                              className={`pointer-events-none absolute left-1 top-1/2 w-8 h-8 rounded-full flex items-center justify-center shadow-sm z-10 transition-colors duration-150 ${
                                swipeReady
                                  ? 'bg-[#00A884] text-white'
                                  : 'bg-[#111B21]/20 dark:bg-white/20 text-[#111B21] dark:text-white'
                              }`}
                              style={{
                                opacity: Math.min(1, swipeProgress * 1.15),
                                transform: `translateY(-50%) scale(${swipeReady ? 1.12 : 0.65 + swipeProgress * 0.35})`,
                              }}
                            >
                              <Reply className="w-4 h-4" />
                            </span>
                          )}
                          {messageSelectMode && (
                            <span
                              className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 order-first ${
                                msgChecked
                                  ? 'bg-[#00A884] border-[#00A884] text-white'
                                  : 'border-[#8696A0]/60 bg-white/50 dark:bg-black/20'
                              }`}
                            >
                              {msgChecked && <Check className="w-3 h-3" />}
                            </span>
                          )}
                          <div
                            className={`relative max-w-[78%] sm:max-w-[72%] rounded-2xl px-3 py-2 text-[13.5px] leading-snug shadow-xs select-none will-change-transform ${
                              messageSelectMode ? 'cursor-pointer pointer-events-none' : ''
                            } ${
                              isMine
                                ? `bg-[#43A047] dark:bg-[#388E3C] text-white ${isFirstInGroup ? 'rounded-tr-none mr-1.5' : 'mr-1.5'}`
                                : `bg-[#EC4899] dark:bg-[#DB2777] text-white ${isFirstInGroup ? 'rounded-tl-none ml-1.5' : 'ml-1.5'}`
                            }`}
                            style={{
                              transform: swipeDx > 0 ? `translateX(${swipeDx}px)` : 'translateX(0px)',
                              transition: activeSwipe ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
                            }}
                          >
                            {/* WhatsApp Swipe-Right Reply Indicator (outgoing right-aligned bubbles) */}
                            {isMine && activeSwipe && swipeDx > 4 && (
                              <span
                                aria-hidden="true"
                                className={`pointer-events-none absolute -left-11 top-1/2 w-8 h-8 rounded-full flex items-center justify-center shadow-sm z-10 transition-colors duration-150 ${
                                  swipeReady
                                    ? 'bg-[#00A884] text-white'
                                    : 'bg-[#111B21]/20 dark:bg-white/20 text-[#111B21] dark:text-white'
                                }`}
                                style={{
                                  opacity: Math.min(1, swipeProgress * 1.15),
                                  transform: `translate(${-Math.round(swipeDx * 0.15)}px, -50%) scale(${swipeReady ? 1.12 : 0.65 + swipeProgress * 0.35})`,
                                }}
                              >
                                <Reply className="w-4 h-4" />
                              </span>
                            )}
                            {/* WhatsApp bubble tail notch (first bubble in each sender turn) */}
                            {isFirstInGroup && isMine && (
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute top-0 -right-[7px] w-0 h-0 border-t-[9px] border-t-[#43A047] dark:border-t-[#388E3C] border-r-[8px] border-r-transparent"
                              />
                            )}
                            {isFirstInGroup && !isMine && (
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute top-0 -left-[7px] w-0 h-0 border-t-[9px] border-t-[#EC4899] dark:border-t-[#DB2777] border-l-[8px] border-l-transparent"
                              />
                            )}
                            {!isMine && selectedConv.type === 'group' && (
                              <div className="text-[11px] font-semibold text-[#FEF08A] mb-0.5">
                                {msg.senderName}
                              </div>
                            )}
                            {msg.forwarded && (
                              <div className="text-[10px] italic mb-0.5 text-white/85">
                                {lang === 'hi' ? '↪ फ़ॉरवर्ड किया गया' : '↪ Forwarded'}
                              </div>
                            )}
                            {msg.replyToText && (
                              <div className="text-[11px] rounded-md px-2 py-1 mb-1 text-white/95 bg-black/15 border-l-2 border-white/85">
                                {msg.replyToText}
                              </div>
                            )}

                            {/* Location Share Card */}
                            {hasLoc && (
                              <div className="mb-1.5 rounded-xl overflow-hidden border border-[#00A884]/30 bg-emerald-50/90 dark:bg-[#112623]">
                                <a
                                  href={mapHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    suppressFocusShield(10000);
                                  }}
                                  className="block p-3 hover:bg-emerald-100/70 dark:hover:bg-white/5 transition-colors"
                                >
                                  <div className="flex items-center gap-2.5">
                                    <div className="w-10 h-10 rounded-full bg-[#00A884] text-white flex items-center justify-center shrink-0">
                                      <MapPin className="w-5 h-5" />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="text-xs font-bold text-[#111B21] dark:text-white truncate">
                                        {msg.locationLabel || (lang === 'hi' ? 'शेयर की गई लोकेशन' : 'Shared Location')}
                                      </div>
                                      <div className="text-[10px] font-mono text-[#54656F] dark:text-[#8696A0]">
                                        {msg.locationLat!.toFixed(5)}, {msg.locationLng!.toFixed(5)}
                                      </div>
                                    </div>
                                    <ExternalLink className="w-4 h-4 text-[#008069] dark:text-[#25D366] shrink-0" />
                                  </div>
                                </a>
                                <div className="px-3 py-1.5 border-t border-[#00A884]/20 flex items-center justify-between text-[11px] text-[#008069] dark:text-[#53BDEB]">
                                  <a
                                    href={mapHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      suppressFocusShield(10000);
                                    }}
                                    className="font-semibold hover:underline"
                                  >
                                    {lang === 'hi' ? 'मैप में खोलें' : 'Open Map'}
                                  </a>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      copyText(mapHref, msg.id, lang === 'hi' ? 'लोकेशन लिंक कॉपी हुआ!' : 'Location link copied!');
                                    }}
                                    className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                                  >
                                    <Copy className="w-3 h-3" /> {lang === 'hi' ? 'कॉपी' : 'Copy'}
                                  </button>
                                </div>
                              </div>
                            )}

                            {/* Rich Text with auto-clickable Links */}
                            {msg.text && (
                              <p className="whitespace-pre-wrap break-words">{renderRichText(msg.text, true)}</p>
                            )}

                            {/* WhatsApp-style Optimistic / Failed Local File Bubble */}
                            {(isMsgSending || isMsgFailed) && msg._retryFile && (() => {
                              const kind = inferMediaKind(msg.attachmentType, msg.attachmentName, msg._retryPreviewUrl || '');
                              const localUrl = msg._retryPreviewUrl || '';
                              const fileSizeKb = Math.max(1, Math.round(msg._retryFile.size / 1024));
                              const fileSizeLabel =
                                fileSizeKb >= 1024
                                  ? `${(fileSizeKb / 1024).toFixed(1)} MB`
                                  : `${fileSizeKb} KB`;
                              return (
                                <div className="mt-1.5" onClick={(e) => e.stopPropagation()}>
                                  {(kind === 'image' || kind === 'video') && localUrl ? (
                                    <div className="relative rounded-xl overflow-hidden bg-black/20 w-full min-w-0 sm:min-w-[200px] max-w-[280px] min-h-[150px] max-h-64">
                                      {kind === 'image' ? (
                                        <img
                                          src={localUrl}
                                          alt={msg.attachmentName || 'File'}
                                          className={`w-full max-h-64 object-cover ${
                                            isMsgFailed ? 'brightness-50' : 'brightness-75 blur-[1px]'
                                          }`}
                                        />
                                      ) : (
                                        <video
                                          src={localUrl}
                                          className={`w-full max-h-64 object-cover ${
                                            isMsgFailed ? 'brightness-50' : 'brightness-75'
                                          }`}
                                          muted
                                          playsInline
                                        />
                                      )}
                                      <div className="absolute inset-0 flex flex-col items-center justify-center p-3 bg-black/35">
                                        {isMsgSending ? (
                                          <div className="flex flex-col items-center gap-2">
                                            <div className="w-12 h-12 rounded-full bg-black/55 backdrop-blur-sm flex items-center justify-center shadow-lg border border-white/25">
                                              <div className="w-8 h-8 rounded-full border-[3px] border-white/30 border-t-white animate-spin" />
                                            </div>
                                            <span className="px-2.5 py-1 rounded-full bg-black/65 text-white text-[11px] font-bold shadow">
                                              {lang === 'hi' ? 'भेजा जा रहा है...' : 'Sending...'}
                                            </span>
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => void retryFailedMessage(msg)}
                                            className="flex flex-col items-center gap-1.5 cursor-pointer group"
                                          >
                                            <div className="w-12 h-12 rounded-full bg-[#DC2626] group-hover:bg-[#B91C1C] text-white flex items-center justify-center shadow-lg border-2 border-white/80 transition-transform group-active:scale-95">
                                              <RotateCcw className="w-5 h-5" />
                                            </div>
                                            <span className="px-3 py-1 rounded-full bg-black/75 text-white text-[11px] font-bold shadow">
                                              {lang === 'hi' ? 'Retry · पुनः भेजें' : 'Retry'}
                                            </span>
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-black/10 dark:bg-black/30 w-full min-w-0 sm:min-w-[220px] max-w-[280px]">
                                      {isMsgSending ? (
                                        <div className="w-10 h-10 rounded-full bg-[#00A884]/20 flex items-center justify-center shrink-0">
                                          <div className="w-6 h-6 rounded-full border-[2.5px] border-[#00A884]/30 border-t-[#00A884] animate-spin" />
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => void retryFailedMessage(msg)}
                                          className="w-10 h-10 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] text-white flex items-center justify-center shrink-0 cursor-pointer shadow"
                                          title={lang === 'hi' ? 'पुनः भेजें (Retry)' : 'Retry'}
                                        >
                                          <RotateCcw className="w-4 h-4" />
                                        </button>
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className="text-xs font-bold truncate">
                                          {msg.attachmentName || 'File'}
                                        </div>
                                        <div className="text-[11px] flex items-center gap-1.5 mt-0.5">
                                          <span className="opacity-70">{fileSizeLabel}</span>
                                          <span>·</span>
                                          {isMsgSending ? (
                                            <span className="text-[#008069] dark:text-[#5EEAD4] font-semibold">
                                              {lang === 'hi' ? 'भेजा जा रहा है...' : 'Sending...'}
                                            </span>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => void retryFailedMessage(msg)}
                                              className="text-[#DC2626] dark:text-red-400 font-bold underline cursor-pointer"
                                            >
                                              {lang === 'hi' ? 'Retry · पुनः भेजें' : 'Retry'}
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                  {isMsgFailed && (
                                    <div className="mt-1 flex items-center justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={() => dismissFailedMessage(msg)}
                                        className="text-[10px] text-[#667781] dark:text-slate-400 hover:text-red-600 cursor-pointer"
                                      >
                                        {lang === 'hi' ? 'हटाएं' : 'Remove'}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                            {/* Attachment: Photo / Video / Audio / Voice / PDF / Document (Uploaded) */}
                            {!msg._retryFile && msg.attachmentUrl && isSafeUrl(msg.attachmentUrl) && (() => {
                              const kind = inferMediaKind(msg.attachmentType, msg.attachmentName, msg.attachmentUrl);
                              return (
                                <div className="mt-1.5" onClick={(e) => e.stopPropagation()}>
                                  {kind === 'image' && (
                                    <MediaImage
                                      url={msg.attachmentUrl}
                                      alt={msg.attachmentName || 'Image'}
                                      onClick={() =>
                                        setPreviewAsset({
                                          url: msg.attachmentUrl!,
                                          name: msg.attachmentName || 'Image',
                                          mimeType: msg.attachmentType,
                                          kind: 'image',
                                          messageId: msg.id,
                                        })
                                      }
                                      className="max-h-60 rounded-xl cursor-pointer"
                                    />
                                  )}
                                  {kind === 'audio' && (
                                    <div className="flex items-center gap-1.5 max-w-full">
                                      <MediaAudio url={msg.attachmentUrl} allowDownload={true} className="flex-1 min-w-0 max-w-full h-9" />
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPreviewAsset({
                                            url: msg.attachmentUrl!,
                                            name: msg.attachmentName || 'Audio',
                                            mimeType: msg.attachmentType,
                                            kind: 'audio',
                                            messageId: msg.id,
                                          })
                                        }
                                        className="p-2 rounded-lg shrink-0 cursor-pointer bg-black/20 hover:bg-black/30 text-white"
                                        title={lang === 'hi' ? 'प्रीव्यू / शेयर / फ़ॉरवर्ड' : 'Open'}
                                        aria-label={lang === 'hi' ? 'ऑडियो खोलें' : 'Open audio'}
                                      >
                                        <Eye className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  )}
                                  {kind === 'video' && (
                                    <MediaVideo
                                      url={msg.attachmentUrl}
                                      name={msg.attachmentName}
                                      thumbnailOnly
                                      allowDownload={true}
                                      onClick={() =>
                                        setPreviewAsset({
                                          url: msg.attachmentUrl!,
                                          name: msg.attachmentName || 'Video',
                                          mimeType: msg.attachmentType,
                                          kind: 'video',
                                          messageId: msg.id,
                                        })
                                      }
                                      className="w-56 sm:w-64 h-40 rounded-xl cursor-pointer"
                                    />
                                  )}
                                  {(kind === 'pdf' || kind === 'file') && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPreviewAsset({
                                          url: msg.attachmentUrl!,
                                          name: msg.attachmentName || 'Document',
                                          mimeType: msg.attachmentType,
                                          kind,
                                          messageId: msg.id,
                                        })
                                      }
                                      className="w-full inline-flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium cursor-pointer text-left transition-colors bg-black/20 hover:bg-black/30 text-white"
                                    >
                                      <FileText className="w-5 h-5 shrink-0 text-white" />
                                      <span className="truncate flex-1">{msg.attachmentName || 'Document'}</span>
                                    </button>
                                  )}
                                </div>
                              );
                            })()}

                            {/* Bubble Footer: Time + Sent / Not Sent status + Ticks (NO tick when failed!) */}
                            <div className="mt-1 flex flex-wrap items-center justify-end gap-1.5 text-[10px] text-white/90">
                              <span className="ml-0.5 tabular-nums">{formatTime(msg.createdAt)}</span>
                              {isMine && isMsgSending && (
                                <span className="inline-flex items-center gap-1 text-white/95 font-medium">
                                  <Clock className="w-3 h-3 opacity-90" />
                                  <span>{lang === 'hi' ? 'भेजा जा रहा है...' : 'Sending...'}</span>
                                </span>
                              )}
                              {isMine && isMsgFailed && (
                                <span
                                  className="inline-flex items-center gap-1.5"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white text-[#DC2626] font-bold">
                                    <AlertCircle className="w-3 h-3" />
                                    <span>{lang === 'hi' ? 'नहीं भेजा गया' : 'Not sent'}</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void retryFailedMessage(msg)}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[9.5px] font-bold cursor-pointer shadow-xs"
                                  >
                                    <RotateCcw className="w-2.5 h-2.5" />
                                    {lang === 'hi' ? 'Retry' : 'Retry'}
                                  </button>
                                  {!msg._retryFile && (
                                    <button
                                      type="button"
                                      onClick={() => dismissFailedMessage(msg)}
                                      className="p-0.5 rounded hover:bg-black/20 text-white/90 hover:text-white cursor-pointer"
                                      title={lang === 'hi' ? 'हटाएं' : 'Remove'}
                                      aria-label={lang === 'hi' ? 'हटाएं' : 'Remove'}
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                </span>
                              )}
                              {isMine && !isMsgSending && !isMsgFailed && (
                                <span className="inline-flex items-center gap-1">
                                  {(msg.readBy || []).some((readerUid) => readerUid !== uid) ? (
                                    <CheckCheck className="w-3.5 h-3.5 text-[#BAE6FD]" />
                                  ) : (
                                    <CheckCheck className="w-3.5 h-3.5 text-white" />
                                  )}
                                  <span className="font-medium">
                                    {lang === 'hi' ? 'भेजा गया' : 'Sent'}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {(() => {
                      const activeTypingLabel = getTypingLabel(selectedConv);
                      if (!activeTypingLabel) return null;
                      return (
                        <div className="mt-2.5 flex justify-start">
                          <div className="inline-flex items-center gap-2 rounded-2xl rounded-tl-none ml-1.5 px-3 py-1.5 bg-[#00A884]/15 dark:bg-[#25D366]/15 border border-[#25D366]/40 text-xs font-semibold text-[#008069] dark:text-[#25D366] shadow-xs">
                            <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#25D366] animate-bounce [animation-delay:0ms]" />
                              <span className="w-1.5 h-1.5 rounded-full bg-[#25D366] animate-bounce [animation-delay:140ms]" />
                              <span className="w-1.5 h-1.5 rounded-full bg-[#25D366] animate-bounce [animation-delay:280ms]" />
                            </span>
                            <span>{activeTypingLabel}</span>
                          </div>
                        </div>
                      );
                    })()}
                    <div ref={bottomRef} />
                  </div>

                  {/* Uploading Status Strip */}
                  {uploadingLabel && (
                    <div className="px-4 py-1.5 bg-[#00A884]/15 text-[#006B54] dark:text-[#7CE8C8] text-[11px] font-medium flex items-center gap-2 shrink-0">
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      <span className="truncate">
                        {lang === 'hi' ? `भेजा जा रहा है: ${uploadingLabel}` : `Sending: ${uploadingLabel}`}
                      </span>
                    </div>
                  )}

                  {/* Reply Banner */}
                  {replyTo && (
                    <div className="px-3.5 py-2 bg-[#F0F2F5] dark:bg-[#1F2C34] border-t border-black/5 text-xs flex items-center justify-between gap-2 shrink-0">
                      <div className="min-w-0 flex-1 border-l-4 border-[#00A884] pl-2.5">
                        <div className="font-semibold text-[11px] text-[#008069] dark:text-[#25D366]">{replyTo.senderName}</div>
                        <div className="truncate text-[#54656F] dark:text-slate-300">
                          {replyTo.text || replyTo.attachmentName || (typeof replyTo.locationLat === 'number' ? '📍 Location' : '')}
                        </div>
                      </div>
                      <button type="button" onClick={() => setReplyTo(null)} className="p-1 text-[#54656F] cursor-pointer">
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {/* WhatsApp Attach Popup Menu */}
                  {attachMenuOpen && canMessageSelectedConv && (
                    <div className="px-3 pb-2 bg-[#F0F2F5] dark:bg-[#1F2C34] shrink-0">
                      <div className="rounded-2xl bg-white dark:bg-[#233138] border border-black/5 dark:border-white/10 shadow-xl p-2.5 sm:p-3 grid grid-cols-3 sm:grid-cols-5 gap-1.5 sm:gap-2 text-center">
                        <button
                          type="button"
                          onClick={() => {
                            suppressFocusShield(30000);
                            setAttachMenuOpen(false);
                            setCameraModalOpen(true);
                          }}
                          className="flex flex-col items-center gap-1.5 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <span className="w-11 h-11 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-sm">
                            <Camera className="w-5 h-5" />
                          </span>
                          <span className="text-[11px] font-medium text-[#111B21] dark:text-slate-200">
                            {lang === 'hi' ? 'कैमरा' : 'Camera'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => triggerFileInput(mediaInputRef)}
                          className="flex flex-col items-center gap-1.5 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <span className="w-11 h-11 rounded-full bg-purple-600 text-white flex items-center justify-center">
                            <ImageIcon className="w-5 h-5" />
                          </span>
                          <span className="text-[11px] font-medium text-[#111B21] dark:text-slate-200">
                            {lang === 'hi' ? 'फोटो/वीडियो' : 'Gallery'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => triggerFileInput(docInputRef)}
                          className="flex flex-col items-center gap-1.5 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <span className="w-11 h-11 rounded-full bg-indigo-600 text-white flex items-center justify-center">
                            <FileText className="w-5 h-5" />
                          </span>
                          <span className="text-[11px] font-medium text-[#111B21] dark:text-slate-200">
                            {lang === 'hi' ? 'PDF/फ़ाइल' : 'Document'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => triggerFileInput(audioInputRef)}
                          className="flex flex-col items-center gap-1.5 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <span className="w-11 h-11 rounded-full bg-orange-500 text-white flex items-center justify-center">
                            <Music className="w-5 h-5" />
                          </span>
                          <span className="text-[11px] font-medium text-[#111B21] dark:text-slate-200">
                            {lang === 'hi' ? 'ऑडियो' : 'Audio'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            suppressFocusShield(20000);
                            setAttachMenuOpen(false);
                            setLocationModalOpen(true);
                          }}
                          className="flex flex-col items-center gap-1.5 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <span className="w-11 h-11 rounded-full bg-emerald-600 text-white flex items-center justify-center">
                            <MapPin className="w-5 h-5" />
                          </span>
                          <span className="text-[11px] font-medium text-[#111B21] dark:text-slate-200">
                            {lang === 'hi' ? 'लोकेशन' : 'Location'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Authentic WhatsApp Composer Bar: Paperclip | Camera | Message Input | Mic | Send (ALWAYS right of Mic!) */}
                  {canMessageSelectedConv ? (
                    <form
                      onSubmit={handleSendText}
                      className="px-2 py-2 pb-safe w-full max-w-full min-w-0 bg-[#F0F2F5] dark:bg-[#1F2C34] flex items-center gap-1.5 shrink-0"
                    >
                      {recording ? (
                        <div className="flex-1 flex items-center justify-between gap-2 rounded-full bg-white dark:bg-[#2A3942] px-3 py-1.5 min-h-[44px] shadow-xs">
                          <div className="flex items-center gap-2 text-xs font-semibold text-rose-600 dark:text-rose-400">
                            <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse" />
                            <span className="tabular-nums">{formatDuration(recordingSec)}</span>
                            <span className="text-[#54656F] dark:text-slate-300 font-normal">
                              {lang === 'hi' ? 'रिकॉर्ड हो रहा है...' : 'Recording...'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={cancelVoiceRecording}
                            className="p-1.5 rounded-full text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                            title={lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex-1 min-w-0 flex items-center gap-0.5 rounded-full bg-white dark:bg-[#2A3942] px-1.5 py-1 shadow-xs min-h-[44px]">
                          <button
                            type="button"
                            onClick={() => setAttachMenuOpen((prev) => !prev)}
                            className={`p-2 rounded-full cursor-pointer shrink-0 transition-colors ${
                              attachMenuOpen
                                ? 'bg-[#00A884]/15 text-[#00A884]'
                                : 'hover:bg-slate-100 dark:hover:bg-white/10 text-[#54656F] dark:text-[#8696A0]'
                            }`}
                            title={lang === 'hi' ? 'फ़ाइल, फोटो, वीडियो, PDF, लोकेशन भेजें' : 'Attach File, Photo, Video, PDF, Location'}
                          >
                            <Paperclip className="w-5 h-5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              suppressFocusShield(30000);
                              setCameraModalOpen(true);
                            }}
                            className="p-2 rounded-full cursor-pointer shrink-0 transition-colors hover:bg-slate-100 dark:hover:bg-white/10 text-emerald-600 dark:text-emerald-400"
                            title={lang === 'hi' ? 'अभी कैमरा से फोटो खींचकर भेजें' : 'Take photo with camera & send'}
                            aria-label="Camera"
                          >
                            <Camera className="w-5 h-5" />
                          </button>
                          <input
                            ref={chatInputRef}
                            value={text}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setText(nextVal);
                              notifyUserTyping(selectedConv, nextVal);
                            }}
                            onBlur={() => stopTypingNow(selectedConv)}
                            placeholder={lang === 'hi' ? 'संदेश या लिंक लिखें...' : 'Message or paste link...'}
                            className="flex-1 h-9 px-1.5 bg-transparent text-sm text-[#111B21] dark:text-[#E9EDEF] placeholder:text-[#667781] dark:placeholder:text-[#8696A0] focus:outline-none min-w-0"
                          />
                        </div>
                      )}

                      {/* Voice Record Icon */}
                      <button
                        type="button"
                        onClick={startVoiceRecording}
                        className={`w-10 h-10 rounded-full flex items-center justify-center shadow-xs cursor-pointer shrink-0 transition-colors ${
                          recording
                            ? 'bg-rose-600 hover:bg-rose-700 text-white animate-pulse'
                            : 'bg-white dark:bg-[#2A3942] text-[#54656F] dark:text-[#E9EDEF] hover:bg-slate-100 dark:hover:bg-white/10'
                        }`}
                        title={recording ? (lang === 'hi' ? 'रोकें और भेजें' : 'Stop & Send') : (lang === 'hi' ? 'वॉइस रिकॉर्ड करें' : 'Record Voice')}
                        aria-label={recording ? 'Stop Recording' : 'Record Voice'}
                      >
                        {recording ? <Square className="w-4 h-4" /> : <Mic className="w-5 h-5" />}
                      </button>

                      {/* Send Icon ALWAYS to the RIGHT of Voice Record icon */}
                      <button
                        type="submit"
                        disabled={sending && !recording}
                        className="w-11 h-11 rounded-full bg-[#00A884] hover:bg-[#008F72] text-white flex items-center justify-center shadow-sm cursor-pointer disabled:opacity-55 shrink-0 transition-colors"
                        title={lang === 'hi' ? 'भेजें' : 'Send'}
                        aria-label={lang === 'hi' ? 'भेजें' : 'Send'}
                      >
                        <Send className="w-5 h-5" />
                      </button>
                    </form>
                  ) : selectedConv.type === 'group' ? (
                    <div className="px-4 py-3.5 pb-safe bg-[#F0F2F5] dark:bg-[#1F2C34] border-t border-black/5 flex items-center justify-center gap-2 text-center shrink-0">
                      <Lock className="w-4 h-4 text-[#008069] dark:text-[#25D366] shrink-0" />
                      <p className="text-xs font-medium text-[#54656F] dark:text-slate-300">
                        {lang === 'hi'
                          ? 'केवल एडमिन ही इस ग्रुप में संदेश भेज सकते हैं। आप केवल संदेश देख सकते हैं।'
                          : 'Only group admins can send messages in this group. Members can view only.'}
                      </p>
                    </div>
                  ) : isDirectPartnerBlocked ? (
                    <div className="p-4 pb-safe bg-rose-50 dark:bg-rose-950/40 border-t border-rose-200 dark:border-rose-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
                      <div className="flex items-center gap-2 text-xs font-medium text-rose-700 dark:text-rose-200 min-w-0">
                        <Ban className="w-4 h-4 shrink-0" />
                        <span>
                          {isDirectPartnerBlockedByMe
                            ? lang === 'hi'
                              ? 'आपने इस यूज़र को ब्लॉक कर दिया है। कोई संदेश या फ़ाइल नहीं भेजी या प्राप्त की जा सकती।'
                              : 'You have blocked this user. No messages or files can be sent or received.'
                            : lang === 'hi'
                              ? 'यह चैट ब्लॉक है — आप इस यूज़र को संदेश या फ़ाइल नहीं भेज सकते।'
                              : 'This chat is blocked — you cannot send messages or files.'}
                        </span>
                      </div>
                      {isDirectPartnerBlockedByMe && selectedConvDirectOtherUid && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDialog({
                              kind: 'unblock_user',
                              targetUid: selectedConvDirectOtherUid,
                              targetName: headerName,
                            })
                          }
                          className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer shrink-0"
                        >
                          {lang === 'hi' ? 'अनब्लॉक करें' : 'Unblock'}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="p-4 pb-safe bg-[#F0F2F5] dark:bg-[#1F2C34] border-t border-black/5 flex flex-wrap items-center justify-between gap-3 shrink-0">
                      <p className="text-xs text-[#54656F] dark:text-slate-300">
                        {lang === 'hi'
                          ? 'मैसेज और कॉल केवल उन्हीं सदस्यों के लिए खुले हैं जिन्होंने आपका मित्र अनुरोध स्वीकार किया हो।'
                          : 'Messaging and calls are enabled only after both users become accepted Mitra friends.'}
                      </p>
                      {directPartner && renderMemberActionButtons(directPartner, true)}
                    </div>
                  )}
                </>
              );
            })() : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-4 bg-[#F0F2F5] dark:bg-[#222E35]">
                <div className="w-16 h-16 rounded-full bg-[#00A884]/15 flex items-center justify-center text-[#008069] dark:text-[#25D366]">
                  <MessageCircle className="w-8 h-8" />
                </div>
                <div className="text-sm text-[#54656F] dark:text-slate-300 max-w-sm">
                  {lang === 'hi'
                    ? 'बाईं ओर से किसी भी मित्र पर क्लिक करें — WhatsApp जैसा तेज़ चैट, फोटो/वीडियो/PDF/लोकेशन शेयरिंग और वॉइस/वीडियो कॉल यहाँ खुल जाएगा।'
                    : 'Click any Mitra on the left to open a fast WhatsApp-style chat with photo/video/PDF/location sharing and voice/video calling.'}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Right-Click / More Message Action Sheet (Reply, Open Link, Open Chat, Copy, Forward, Select, Delete) */}
      {actionSheetMsg && (() => {
        const msgLink = getMessageLink(actionSheetMsg);
        const copyVal = formatMessageCopyText([actionSheetMsg]);
        const canOpenSenderDirect =
          selectedConv?.type === 'group' &&
          actionSheetMsg.senderId !== uid &&
          Boolean(profileByUid.get(actionSheetMsg.senderId)) &&
          (isPastorOrAdmin || acceptedFriendUids.has(actionSheetMsg.senderId));
        const senderProf = canOpenSenderDirect ? profileByUid.get(actionSheetMsg.senderId) : undefined;
        const canUnsendOne =
          !actionSheetMsg.isDeleted &&
          !(actionSheetMsg as LocalChatMessage)._optimistic &&
          (actionSheetMsg as LocalChatMessage)._status !== 'sending' &&
          (actionSheetMsg as LocalChatMessage)._status !== 'failed' &&
          (actionSheetMsg.senderId === uid || isSuperAdmin);

        return (
          <div
            className="fixed inset-0 z-[92] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-4"
            onClick={() => setActionSheetMsg(null)}
          >
            <div
              className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] overflow-hidden shadow-2xl divide-y divide-[#EFECE6] dark:divide-[#262B32]"
              onClick={(e) => e.stopPropagation()}
            >
              {!actionSheetMsg.isDeleted && (
                <>
                  {canMessageSelectedConv && (
                    <button
                      type="button"
                      onClick={() => {
                        setReplyTo(actionSheetMsg);
                        setActionSheetMsg(null);
                      }}
                      className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer"
                    >
                      <Reply className="w-4 h-4 text-[#00A884]" />
                      {lang === 'hi' ? 'जवाब दें (Reply)' : 'Reply'}
                    </button>
                  )}
                  {msgLink && (
                    <a
                      href={msgLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        suppressFocusShield(10000);
                        setActionSheetMsg(null);
                      }}
                      className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer text-[#008069] dark:text-[#53BDEB] font-medium"
                    >
                      <ExternalLink className="w-4 h-4" />
                      {lang === 'hi' ? 'लिंक खोलें (Open Link)' : 'Open Link'}
                    </a>
                  )}
                  {senderProf && (
                    <button
                      type="button"
                      onClick={() => {
                        setActionSheetMsg(null);
                        startDirectChat(senderProf);
                      }}
                      className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer"
                    >
                      <MessageCircle className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                      {lang === 'hi' ? `${senderProf.fullName} की चैट खोलें` : `Open Chat with ${senderProf.fullName}`}
                    </button>
                  )}
                  {actionSheetMsg.text && (
                    <button
                      type="button"
                      onClick={() => {
                        const txt = actionSheetMsg.text || '';
                        const senderLabel = (actionSheetMsg.senderName || 'chat').replace(/[^\p{L}\p{N}_-]+/gu, '_');
                        setPreviewAsset({
                          url: '',
                          name: `${senderLabel}-message.txt`,
                          kind: 'text',
                          textContent: txt,
                          messageId: actionSheetMsg.id,
                        });
                        setActionSheetMsg(null);
                      }}
                      className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer"
                    >
                      <Eye className="w-4 h-4 text-[#00A884]" />
                      {lang === 'hi' ? 'प्रीव्यू व डाउनलोड (.txt)' : 'Preview & Download (.txt)'}
                    </button>
                  )}
                  {copyVal && (
                    <button
                      type="button"
                      onClick={() => {
                        copyText(copyVal, actionSheetMsg.id, lang === 'hi' ? 'कॉपी हो गया!' : 'Copied!');
                        setActionSheetMsg(null);
                      }}
                      className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer"
                    >
                      <Copy className="w-4 h-4 text-[#5B6270]" />
                      {lang === 'hi' ? 'कॉपी करें (Copy)' : 'Copy'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={sharingExternal}
                    onClick={() => handleShareMessagesToApps([actionSheetMsg], false)}
                    className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer disabled:opacity-50"
                  >
                    {sharingExternal ? (
                      <RefreshCw className="w-4 h-4 text-[#00A884] animate-spin" />
                    ) : (
                      <Share2 className="w-4 h-4 text-[#00A884]" />
                    )}
                    {lang === 'hi' ? 'अन्य ऐप में शेयर करें (Share to Apps)' : 'Share to Other Apps'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openForwardModal([actionSheetMsg])}
                    className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <Forward className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                    {lang === 'hi' ? 'फ़ॉरवर्ड करें (Forward)' : 'Forward'}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setMessageSelectMode(true);
                  setSelectedMsgIds(new Set([actionSheetMsg.id]));
                  setActionSheetMsg(null);
                }}
                className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer"
              >
                <Check className="w-4 h-4 text-[#00A884]" />
                {lang === 'hi' ? 'चुनें / और चुनें (Select)' : 'Select Messages'}
              </button>
              {actionSheetMsg.senderId !== uid && (
                <button
                  type="button"
                  onClick={() => {
                    const targetMsg = actionSheetMsg;
                    setActionSheetMsg(null);
                    handleReportMessage(targetMsg);
                  }}
                  className="w-full px-4 py-3 text-left text-sm text-amber-700 dark:text-amber-400 flex items-center gap-3 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                >
                  <Flag className="w-4 h-4" />
                  {lang === 'hi' ? 'गलत संदेश की रिपोर्ट करें' : 'Report to Super Admin'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setConfirmDialog({
                    kind: 'delete_messages',
                    msgIds: [actionSheetMsg.id],
                    canUnsendAll: canUnsendOne,
                  });
                  setActionSheetMsg(null);
                }}
                className="w-full px-4 py-3 text-left text-sm font-semibold text-rose-600 flex items-center gap-3 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                {lang === 'hi' ? 'हटाएं (Delete)' : 'Delete'}
              </button>
            </div>
          </div>
        );
      })()}

      {/* Create Group Chat Modal (from Long-Pressed Selected Chats/Users + Extra Member Picker) */}
      {groupModalOpen && (
        <div
          className="fixed inset-0 z-[94] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setGroupModalOpen(false)}
        >
          <form
            onSubmit={handleCreateGroupChat}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3.5 shadow-2xl max-h-[85vh] flex flex-col"
          >
            <h3 className="text-base font-bold text-[#181B20] dark:text-white flex items-center gap-2 shrink-0">
              <Users className="w-5 h-5 text-[#00A884]" />
              {lang === 'hi' ? 'नया चैट ग्रुप बनाएं' : 'Create Group Chat'}
            </h3>
            <p className="text-xs text-[#5B6270] dark:text-slate-400 shrink-0">
              {lang === 'hi'
                ? `${groupCandidateUids.length} चयनित सदस्य इस ग्रुप में जुड़ेंगे। आप नीचे से और सदस्य जोड़ सकते हैं।`
                : `${groupCandidateUids.length} selected member(s) will join this group. You can add more members below.`}
            </p>
            {groupCandidateUids.length > 0 && (
              <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto shrink-0">
                {groupCandidateUids.map((id) => {
                  const p = profileByUid.get(id);
                  return (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#D9FDD3] dark:bg-[#005C4B]/50 text-[#181B20] dark:text-white text-[11px] font-medium"
                    >
                      <span>{p?.fullName || id.slice(0, 6)}</span>
                      {groupExtraUids.has(id) && (
                        <button
                          type="button"
                          onClick={() =>
                            setGroupExtraUids((prev) => {
                              const next = new Set(prev);
                              next.delete(id);
                              return next;
                            })
                          }
                          className="hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            )}
            <input
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder={lang === 'hi' ? 'ग्रुप का नाम लिखें...' : 'Enter group name...'}
              autoFocus
              className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm shrink-0"
            />
            <div className="space-y-1.5 flex-1 min-h-0 flex flex-col">
              <input
                value={groupMemberSearch}
                onChange={(e) => setGroupMemberSearch(e.target.value)}
                placeholder={lang === 'hi' ? 'और सदस्य जोड़ने हेतु खोजें...' : 'Search more members to add...'}
                className="w-full h-9 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs shrink-0"
              />
              <div className="overflow-y-auto max-h-40 rounded-xl border border-[#EFECE6] dark:border-[#262B32] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
                {directory
                  .filter((m) => {
                    const s = groupMemberSearch.trim().toLowerCase();
                    if (!s) return true;
                    return (
                      (m.fullName || '').toLowerCase().includes(s) ||
                      (m.memberCode || '').toLowerCase().includes(s)
                    );
                  })
                  .slice(0, 60)
                  .map((m) => {
                    const alreadyInBase = selectedParticipantUids.includes(m.uid);
                    const checked = alreadyInBase || groupExtraUids.has(m.uid);
                    return (
                      <button
                        key={m.uid}
                        type="button"
                        disabled={alreadyInBase}
                        onClick={() =>
                          setGroupExtraUids((prev) => {
                            const next = new Set(prev);
                            if (next.has(m.uid)) next.delete(m.uid);
                            else next.add(m.uid);
                            return next;
                          })
                        }
                        className={`w-full px-3 py-2 flex items-center justify-between text-left text-xs cursor-pointer ${
                          checked ? 'bg-[#D9FDD3]/40 dark:bg-[#005C4B]/25' : 'hover:bg-slate-50 dark:hover:bg-white/5'
                        } disabled:opacity-75`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{m.fullName}</div>
                          <div className="text-[10px] font-mono text-[#78808E]">{m.memberCode}</div>
                        </div>
                        <span
                          className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                            checked ? 'bg-[#00A884] border-[#00A884] text-white' : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {checked && <Check className="w-2.5 h-2.5" />}
                        </span>
                      </button>
                    );
                  })}
              </div>
            </div>
            <div className="flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setGroupModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={creatingGroup || groupCandidateUids.length < 1}
                className="px-4 py-2 rounded-xl bg-[#00A884] hover:bg-[#008F72] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {creatingGroup
                  ? lang === 'hi' ? 'बन रहा है...' : 'Creating...'
                  : lang === 'hi' ? 'ग्रुप बनाएं' : 'Create Group'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Report Misconduct / Safety Concern Modal */}
      {reportTarget && (
        <div
          className="fixed inset-0 z-[95] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !reportingBusy && !reportUploading && setReportTarget(null)}
        >
          <form
            onSubmit={executeReportTarget}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <h3 className="text-base font-bold text-[#181B20] dark:text-white flex items-center gap-2">
              <Flag className="w-5 h-5 text-amber-600" />
              {lang === 'hi' ? 'सुरक्षा रिपोर्ट (सुपर एडमिन)' : 'Report to Super Admin'}
            </h3>
            <p className="text-xs text-[#5B6270] dark:text-slate-400">
              {lang === 'hi'
                ? `"${reportTarget.label}" के खिलाफ अनुचित या गलत गतिविधि की रिपोर्ट भेजें। आप चाहें तो फोटो, वीडियो, ऑडियो या दस्तावेज भी संलग्न कर सकते हैं।`
                : `Report inappropriate or unsafe conduct by "${reportTarget.label}". You can attach photo, video, audio or document evidence.`}
            </p>
            <textarea
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              rows={3}
              maxLength={800}
              placeholder={lang === 'hi' ? 'विवरण लिखें (वैकल्पिक यदि फ़ाइल अटैच की है)...' : 'Describe issue or details (optional if file attached)...'}
              className="w-full px-3 py-2 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
            />

            {/* Attachment preview or picker */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-[#5B6270] dark:text-slate-300">
                {lang === 'hi' ? 'सबूत जोड़ें (फ़ोटो, वीडियो, ऑडियो, दस्तावेज़):' : 'Add Attachment (Photo, Video, Audio, Doc):'}
              </div>
              {reportAttach ? (
                <div className="flex items-center justify-between p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs">
                  <div className="flex items-center gap-2 truncate">
                    <span className="font-bold uppercase text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300">
                      {reportAttach.kind}
                    </span>
                    <span className="truncate">{reportAttach.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReportAttach(null)}
                    className="p-1 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#121417] text-xs font-medium cursor-pointer hover:border-amber-600">
                    <input
                      type="file"
                      accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.txt"
                      className="hidden"
                      disabled={reportUploading || reportingBusy}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setReportUploading(true);
                        try {
                          const up = await uploadFileToServer(file);
                          const inferredKind = inferMediaKind(up.mimeType, up.name, up.url);
                          setReportAttach({
                            url: up.url,
                            name: up.name,
                            mimeType: up.mimeType,
                            kind: inferredKind === 'pdf' || inferredKind === 'file' ? 'file' : inferredKind,
                          });
                          notify(lang === 'hi' ? 'फ़ाइल संलग्न हो गई।' : 'File attached successfully.', 'success');
                        } catch (err) {
                          notify(err instanceof Error ? err.message : 'Upload failed', 'error');
                        } finally {
                          setReportUploading(false);
                          e.target.value = '';
                        }
                      }}
                    />
                    <span>{reportUploading ? (lang === 'hi' ? 'अपलोड हो रहा है...' : 'Uploading...') : (lang === 'hi' ? '📎 फ़ाइल / मीडिया चुनें' : '📎 Choose File / Media')}</span>
                  </label>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={reportingBusy || reportUploading}
                onClick={() => {
                  setReportTarget(null);
                  setReportAttach(null);
                }}
                className="px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={reportingBusy || reportUploading || (!reportReason.trim() && !reportAttach)}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {reportingBusy
                  ? lang === 'hi' ? 'भेजा जा रहा है...' : 'Submitting...'
                  : lang === 'hi' ? 'रिपोर्ट भेजें' : 'Submit Report'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Share Location Modal */}
      {locationModalOpen && (
        <div
          className="fixed inset-0 z-[94] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !locationLoading && setLocationModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-[#181B20] dark:text-white flex items-center gap-2">
              <MapPin className="w-5 h-5 text-[#00A884]" />
              {lang === 'hi' ? 'लोकेशन शेयर करें' : 'Share Location'}
            </h3>
            <input
              value={locationLabelInput}
              onChange={(e) => setLocationLabelInput(e.target.value)}
              placeholder={lang === 'hi' ? 'जगह का नाम (वैकल्पिक, जैसे: चर्च / घर)' : 'Location label (optional, e.g. Church)'}
              className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={locationLoading}
                onClick={() => setLocationModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={locationLoading}
                onClick={handleShareCurrentLocation}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00A884] hover:bg-[#008F72] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <MapPin className="w-3.5 h-3.5" />
                {locationLoading
                  ? lang === 'hi' ? 'लोकेशन ली जा रही है...' : 'Getting location...'
                  : lang === 'hi' ? 'मेरी लोकेशन भेजें' : 'Send Current Location'}
              </button>
            </div>
          </div>
        </div>
      )}

      <MediaPreviewModal
        asset={previewAsset}
        lang={lang}
        allowDownload={true}
        protectedView={false}
        onForward={(asset) => {
          const found = asset.messageId
            ? messages.find((m) => m.id === asset.messageId)
            : asset.url
              ? messages.find((m) => m.attachmentUrl === asset.url)
              : undefined;
          setPreviewAsset(null);
          if (found) {
            openForwardModal([found]);
          } else {
            const synthetic: LocalChatMessage = {
              id: asset.messageId || `preview-${Date.now()}`,
              senderId: uid || '',
              senderName: profile?.fullName || '',
              text: asset.kind === 'text' ? asset.textContent || '' : '',
              ...(asset.url
                ? {
                    attachmentUrl: asset.url,
                    attachmentName: asset.name || 'File',
                    attachmentType: asset.mimeType || 'application/octet-stream',
                  }
                : {}),
              isDeleted: false,
              createdAt: new Date().toISOString(),
            };
            openForwardModal([synthetic]);
          }
        }}
        onClose={() => setPreviewAsset(null)}
      />

      {/* WhatsApp-Style "Forward To..." Modal */}
      {forwardMessages.length > 0 && (() => {
        const fq = forwardSearch.trim().toLowerCase();
        const fwdConvs = conversations
          .filter((c) => {
            const directOtherUid = c.type === 'direct' ? c.participantIds.find((id) => id !== uid) : undefined;
            if (directOtherUid && blockedAnyUids.has(directOtherUid)) return false;
            if (!fq) return true;
            const directOther = directOtherUid ? profileByUid.get(directOtherUid) : undefined;
            const label = (directOther?.fullName || c.title || '').toLowerCase();
            return label.includes(fq);
          })
          .sort((a, b) =>
            (b.lastMessageAt || b.updatedAt || b.createdAt || '').localeCompare(
              a.lastMessageAt || a.updatedAt || a.createdAt || '',
            ),
          );
        const existingDirectOtherUids = new Set(
          conversations
            .filter((c) => c.type === 'direct')
            .map((c) => c.participantIds.find((id) => id !== uid))
            .filter(Boolean) as string[],
        );
        const fwdFriends = (isPastorOrAdmin ? directory : acceptedFriends).filter((m) => {
          if (blockedAnyUids.has(m.uid)) return false;
          if (existingDirectOtherUids.has(m.uid)) return false;
          if (!fq) return true;
          return (
            (m.fullName || '').toLowerCase().includes(fq) ||
            (m.memberCode || '').toLowerCase().includes(fq)
          );
        });
        const totalSelected = forwardConvIds.size + forwardFriendUids.size;

        return (
          <div
            className="fixed inset-0 z-[94] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
            onClick={() => !forwardingBusy && setForwardMessages([])}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[85vh] rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] overflow-hidden shadow-2xl flex flex-col"
            >
              {/* Header */}
              <div className="px-4 py-3 bg-[#075E54] dark:bg-[#1F2C34] text-white flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Forward className="w-5 h-5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate">
                      {lang === 'hi' ? 'संदेश फ़ॉरवर्ड करें...' : 'Forward to...'}
                    </div>
                    <div className="text-[11px] text-white/80 truncate">
                      {forwardMessages.length}{' '}
                      {lang === 'hi' ? 'संदेश चयनित' : forwardMessages.length > 1 ? 'messages selected' : 'message selected'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={forwardingBusy}
                  onClick={() => setForwardMessages([])}
                  className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Search */}
              <div className="p-3 border-b border-[#EFECE6] dark:border-[#262B32] shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                  <input
                    value={forwardSearch}
                    onChange={(e) => setForwardSearch(e.target.value)}
                    placeholder={lang === 'hi' ? 'चैट, ग्रुप या मित्र खोजें...' : 'Search chat, group or friend...'}
                    autoFocus
                    className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                  />
                </div>
              </div>

              {/* Scrollable Target List */}
              <div className="flex-1 overflow-y-auto divide-y divide-[#EFECE6] dark:divide-[#262B32]">
                {fwdConvs.length > 0 && (
                  <div className="px-3.5 py-1.5 text-[11px] font-semibold text-[#5B6270] bg-[#F8F9FA] dark:bg-[#14171B]">
                    {lang === 'hi' ? 'हालिया चैट और ग्रुप' : 'Recent Chats & Groups'}
                  </div>
                )}
                {fwdConvs.map((conv) => {
                  const directOtherUid = conv.type === 'direct' ? conv.participantIds.find((id) => id !== uid) : undefined;
                  const directOther = directOtherUid ? profileByUid.get(directOtherUid) : undefined;
                  const name =
                    conv.type === 'direct' && directOther?.fullName
                      ? directOther.fullName
                      : conv.title || (conv.type === 'group' ? 'Group Chat' : 'Direct Chat');
                  const lockedGroup = conv.type === 'group' && conv.adminOnlyMessaging !== false && !isGroupConvAdmin(conv);
                  const checked = !lockedGroup && forwardConvIds.has(conv.id);
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      disabled={lockedGroup}
                      onClick={() => !lockedGroup && toggleForwardConv(conv.id)}
                      className={`w-full px-3.5 py-2.5 flex items-center gap-3 text-left transition-colors ${
                        lockedGroup
                          ? 'opacity-50 cursor-not-allowed'
                          : checked
                            ? 'bg-[#D9FDD3]/70 dark:bg-[#005C4B]/35 cursor-pointer'
                            : 'hover:bg-[#F8F9FA] dark:hover:bg-[#14171B] cursor-pointer'
                      }`}
                    >
                      <UserAvatar name={name} avatarUrl={directOther?.avatarUrl} size="xs" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate text-[#181B20] dark:text-white flex items-center gap-1">
                          {conv.type === 'group' && <Users className="w-3 h-3 text-[#00A884] shrink-0" />}
                          <span className="truncate">{name}</span>
                        </div>
                        <div className="text-[11px] text-[#78808E] truncate">
                          {conv.type === 'group'
                            ? lockedGroup
                              ? lang === 'hi'
                                ? 'केवल एडमिन संदेश भेज सकते हैं'
                                : 'Only admins can send messages'
                              : `${conv.participantIds.length} ${lang === 'hi' ? 'सदस्य' : 'members'}`
                            : directOther?.memberCode || 'Direct chat'}
                        </div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                          checked ? 'bg-[#00A884] border-[#00A884] text-white' : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {lockedGroup ? <Lock className="w-3 h-3 text-slate-400" /> : checked && <Check className="w-3 h-3" />}
                      </span>
                    </button>
                  );
                })}

                {fwdFriends.length > 0 && (
                  <div className="px-3.5 py-1.5 text-[11px] font-semibold text-[#5B6270] bg-[#F8F9FA] dark:bg-[#14171B]">
                    {lang === 'hi' ? 'मित्र और सदस्य' : 'Mitra Friends & Members'}
                  </div>
                )}
                {fwdFriends.map((m) => {
                  const checked = forwardFriendUids.has(m.uid);
                  return (
                    <button
                      key={m.uid}
                      type="button"
                      onClick={() => toggleForwardFriend(m.uid)}
                      className={`w-full px-3.5 py-2.5 flex items-center gap-3 text-left cursor-pointer transition-colors ${
                        checked ? 'bg-[#D9FDD3]/70 dark:bg-[#005C4B]/35' : 'hover:bg-[#F8F9FA] dark:hover:bg-[#14171B]'
                      }`}
                    >
                      <UserAvatar name={m.fullName} avatarUrl={m.avatarUrl} size="xs" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate text-[#181B20] dark:text-white">{m.fullName}</div>
                        <div className="text-[11px] font-mono text-[#78808E]">{m.memberCode}</div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                          checked ? 'bg-[#00A884] border-[#00A884] text-white' : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" />}
                      </span>
                    </button>
                  );
                })}

                {fwdConvs.length === 0 && fwdFriends.length === 0 && (
                  <div className="p-6 text-center text-xs text-[#78808E]">
                    {lang === 'hi' ? 'कोई चैट या मित्र नहीं मिला।' : 'No matching chats or friends found.'}
                  </div>
                )}
              </div>

              {/* Footer Action */}
              <div className="px-4 py-3 bg-[#F0F2F5] dark:bg-[#1F2C34] border-t border-[#EFECE6] dark:border-[#2A2E35] flex items-center justify-between gap-3 shrink-0">
                <span className="text-xs font-medium text-[#54656F] dark:text-slate-300">
                  {totalSelected > 0
                    ? `${totalSelected} ${lang === 'hi' ? 'चैट चुने गए' : 'recipient(s) selected'}`
                    : lang === 'hi' ? 'प्राप्तकर्ता चुनें' : 'Select recipients'}
                </span>
                <button
                  type="button"
                  disabled={forwardingBusy || totalSelected === 0}
                  onClick={executeForwardMessages}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#00A884] hover:bg-[#008F72] text-white text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {forwardingBusy
                      ? lang === 'hi' ? 'भेजा जा रहा है...' : 'Forwarding...'
                      : lang === 'hi' ? 'फ़ॉरवर्ड करें' : 'Forward'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Confirm Dialog (Delete Chat / Delete for Me / Unsend Message / Delete Call Log) */}
      {confirmDialog && (
        <div
          className="fixed inset-0 z-[95] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !confirmBusy && setConfirmDialog(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-[#181B20] dark:text-white">
              {confirmDialog.kind === 'conversation'
                ? lang === 'hi' ? 'चैट हटाएं?' : 'Delete Chat?'
                : confirmDialog.kind === 'conversations_bulk'
                  ? lang === 'hi' ? 'चयनित चैट हटाएं?' : 'Delete Selected Chats?'
                  : confirmDialog.kind === 'exit_group'
                    ? lang === 'hi' ? 'ग्रुप से बाहर निकलें?' : 'Exit Group?'
                    : confirmDialog.kind === 'delete_group'
                      ? lang === 'hi' ? 'ग्रुप डिलीट करें?' : 'Delete Group?'
                      : confirmDialog.kind === 'delete_messages'
                        ? lang === 'hi' ? 'संदेश हटाएं?' : 'Delete Message(s)?'
                        : confirmDialog.kind === 'unsend_message'
                          ? lang === 'hi' ? 'संदेश वापस लें (Unsend)?' : 'Unsend Message?'
                          : confirmDialog.kind === 'unsend_bulk'
                            ? lang === 'hi' ? 'चयनित संदेश वापस लें?' : 'Unsend Selected Messages?'
                            : confirmDialog.kind === 'block_user'
                              ? lang === 'hi' ? 'यूज़र को ब्लॉक करें?' : 'Block User?'
                              : confirmDialog.kind === 'unblock_user'
                                ? lang === 'hi' ? 'यूज़र को अनब्लॉक करें?' : 'Unblock User?'
                                : lang === 'hi' ? 'कॉल इतिहास हटाएं?' : 'Delete Call History?'}
            </h3>
            <p className="text-xs text-[#5B6270] dark:text-slate-300 leading-relaxed">
              {confirmDialog.kind === 'conversation'
                ? lang === 'hi'
                  ? `क्या आप "${confirmDialog.conv.title || 'Chat'}" को अपनी चैट सूची से हटाना चाहते हैं?`
                  : `Remove "${confirmDialog.conv.title || 'Chat'}" from your chat list?`
                : confirmDialog.kind === 'conversations_bulk'
                  ? lang === 'hi'
                    ? `क्या आप ${confirmDialog.convs.length} चयनित चैट को अपनी सूची से हटाना चाहते हैं?`
                    : `Remove ${confirmDialog.convs.length} selected chat(s) from your list?`
                  : confirmDialog.kind === 'exit_group'
                    ? lang === 'hi'
                      ? `क्या आप "${confirmDialog.conv.title || 'Group'}" से बाहर निकलना चाहते हैं?`
                      : `Exit from "${confirmDialog.conv.title || 'Group'}"?`
                    : confirmDialog.kind === 'delete_group'
                      ? lang === 'hi'
                        ? `क्या आप "${confirmDialog.conv.title || 'Group'}" को हमेशा के लिए डिलीट करना चाहते हैं?`
                        : `Permanently delete "${confirmDialog.conv.title || 'Group'}"?`
                      : confirmDialog.kind === 'delete_messages'
                    ? lang === 'hi'
                      ? `क्या आप ${confirmDialog.msgIds.length} चयनित संदेश हटाना चाहते हैं?`
                      : `How would you like to delete ${confirmDialog.msgIds.length} selected message(s)?`
                    : confirmDialog.kind === 'unsend_message'
                      ? lang === 'hi'
                        ? 'यह फोटो, वीडियो, डॉक्यूमेंट, ऑडियो, लोकेशन या संदेश सभी के लिए वापस ले लिया जाएगा।'
                        : 'This message/media/location will be unsent for everyone in this chat.'
                      : confirmDialog.kind === 'unsend_bulk'
                        ? lang === 'hi'
                          ? `क्या आप ${confirmDialog.msgIds.length} चयनित संदेश सभी के लिए वापस लेना चाहते हैं?`
                          : `Unsend ${confirmDialog.msgIds.length} selected message(s) for everyone?`
                        : confirmDialog.kind === 'block_user'
                          ? lang === 'hi'
                            ? `क्या आप "${confirmDialog.targetName}" को ब्लॉक करना चाहते हैं? ब्लॉक करने पर न उधर से कोई संदेश/फ़ाइल/कॉल आएगी और न इधर से जाएगी (चाहे वह आपका मित्र ही क्यों न हो)।`
                            : `Block "${confirmDialog.targetName}"? Neither side will be able to send messages, files, or calls (even if you are Mitra friends).`
                          : confirmDialog.kind === 'unblock_user'
                            ? lang === 'hi'
                              ? `क्या आप "${confirmDialog.targetName}" को अनब्लॉक करना चाहते हैं? अनब्लॉक करने के बाद आप फिर से संदेश और फ़ाइलें भेज सकेंगे।`
                              : `Unblock "${confirmDialog.targetName}"? Messaging and file sharing will resume.`
                            : lang === 'hi'
                              ? 'क्या आप इस कॉल रिकॉर्ड को हटाना चाहते हैं?'
                              : 'Delete this call history record?'}
            </p>
            {confirmDialog.kind === 'delete_messages' ? (
              <div className="flex flex-col gap-2">
                {confirmDialog.canUnsendAll && (
                  <button
                    type="button"
                    disabled={confirmBusy}
                    onClick={executeConfirmedAction}
                    className="w-full px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {confirmBusy
                      ? lang === 'hi' ? 'प्रक्रिया जारी...' : 'Working...'
                      : lang === 'hi' ? 'सभी के लिए हटाएं (Unsend for Everyone)' : 'Delete for Everyone (Unsend)'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={confirmBusy}
                  onClick={() => executeDeleteForMe(confirmDialog.msgIds)}
                  className="w-full px-4 py-2.5 rounded-xl bg-[#1E3A5F] hover:bg-[#162C49] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {lang === 'hi' ? 'मेरे लिए हटाएं (Delete for Me)' : 'Delete for Me'}
                </button>
                <button
                  type="button"
                  disabled={confirmBusy}
                  onClick={() => setConfirmDialog(null)}
                  className="w-full px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={confirmBusy}
                  onClick={() => setConfirmDialog(null)}
                  className="px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={confirmBusy}
                  onClick={executeConfirmedAction}
                  className={`px-4 py-2 rounded-xl text-white text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                    confirmDialog.kind === 'unblock_user'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {confirmBusy
                    ? lang === 'hi' ? 'प्रक्रिया जारी...' : 'Working...'
                    : confirmDialog.kind === 'unsend_message' || confirmDialog.kind === 'unsend_bulk'
                      ? lang === 'hi' ? 'हाँ, वापस लें' : 'Yes, Unsend'
                      : confirmDialog.kind === 'block_user'
                        ? lang === 'hi' ? 'हाँ, ब्लॉक करें' : 'Yes, Block'
                        : confirmDialog.kind === 'unblock_user'
                          ? lang === 'hi' ? 'हाँ, अनब्लॉक करें' : 'Yes, Unblock'
                          : lang === 'hi' ? 'हाँ, हटाएं' : 'Yes, Delete'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {/* WhatsApp-Style Group Info, Admins & Member Management Modal */}
      {groupInfoOpen && selectedConv && selectedConv.type === 'group' && (() => {
        const amGroupAdmin = isGroupConvAdmin(selectedConv);
        const searchTerm = groupInfoSearch.trim().toLowerCase();
        const addCandidates = directory.filter((m) => {
          if (selectedConv.participantIds.includes(m.uid)) return false;
          if (!searchTerm) return true;
          return (
            (m.fullName || '').toLowerCase().includes(searchTerm) ||
            (m.memberCode || '').toLowerCase().includes(searchTerm)
          );
        });
        const adminUidSet = new Set<string>(
          Array.isArray(selectedConv.adminIds) ? selectedConv.adminIds : [],
        );
        if (selectedConv.creatorId) adminUidSet.add(selectedConv.creatorId);
        if (!selectedConv.creatorId && !selectedConv.adminIds && selectedConv.lastSenderId) {
          adminUidSet.add(selectedConv.lastSenderId);
        }

        return (
          <div
            className="fixed inset-0 z-[94] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
            onClick={() => setGroupInfoOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[88vh] rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] overflow-hidden shadow-2xl flex flex-col"
            >
              <div className="px-4 py-3.5 bg-[#075E54] dark:bg-[#1F2C34] text-white flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Users className="w-5 h-5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate">{selectedConv.title || 'Church Group'}</div>
                    <div className="text-[11px] text-white/80">
                      {selectedConv.participantIds.length} {lang === 'hi' ? 'सदस्य' : 'members'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setGroupInfoOpen(false)}
                  className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {/* Group Name & Admin-Only Chat Setting */}
                {amGroupAdmin ? (
                  <div className="space-y-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#EFECE6] dark:border-[#262B32] p-3">
                    <div className="flex gap-2">
                      <input
                        value={groupEditTitle}
                        onChange={(e) => setGroupEditTitle(e.target.value)}
                        maxLength={120}
                        placeholder={lang === 'hi' ? 'ग्रुप का नाम' : 'Group name'}
                        className="flex-1 h-9 px-3 rounded-lg bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                      />
                      <button
                        type="button"
                        disabled={groupBusyUid === 'title' || !groupEditTitle.trim()}
                        onClick={saveGroupTitle}
                        className="px-3 h-9 rounded-lg bg-[#00A884] hover:bg-[#008F72] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {lang === 'hi' ? 'बदलें' : 'Save'}
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-1">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#181B20] dark:text-white flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-[#008069] dark:text-[#25D366]" />
                          {lang === 'hi' ? 'केवल एडमिन चैट अनुमति' : 'Admin-Only Messaging'}
                        </div>
                        <div className="text-[11px] text-[#5B6270] dark:text-slate-400">
                          {selectedConv.adminOnlyMessaging !== false
                            ? lang === 'hi'
                              ? 'केवल एडमिन संदेश भेज सकते हैं; सदस्य केवल देख सकते हैं।'
                              : 'Only admins can send messages; members view only.'
                            : lang === 'hi'
                              ? 'सभी सदस्य संदेश भेज सकते हैं।'
                              : 'All members can send messages.'}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={groupBusyUid === 'mode'}
                        onClick={toggleGroupAdminOnlySetting}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer shrink-0 ${
                          selectedConv.adminOnlyMessaging !== false
                            ? 'bg-[#00A884] text-white'
                            : 'bg-slate-200 dark:bg-[#222B36] text-[#181B20] dark:text-slate-200'
                        }`}
                      >
                        {selectedConv.adminOnlyMessaging !== false
                          ? lang === 'hi'
                            ? 'चालू (Admin)'
                            : 'On'
                          : lang === 'hi'
                            ? 'सभी'
                            : 'Everyone'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl bg-[#FFF5C4]/70 dark:bg-[#182229] border border-[#E7E1D7] dark:border-[#262B32] p-3 text-xs text-[#54656F] dark:text-slate-300 flex items-center gap-2">
                    <Lock className="w-4 h-4 text-[#008069] dark:text-[#25D366] shrink-0" />
                    <span>
                      {selectedConv.adminOnlyMessaging !== false
                        ? lang === 'hi'
                          ? 'केवल ग्रुप एडमिन ही चैट कर सकते हैं और सदस्य जोड़/हटा सकते हैं।'
                          : 'Only group admins can chat and add or remove members.'
                        : lang === 'hi'
                          ? 'केवल ग्रुप एडमिन सदस्य जोड़ या हटा सकते हैं।'
                          : 'Only group admins can add or remove members.'}
                    </span>
                  </div>
                )}

                {/* Admin-Only Add Member Section */}
                {amGroupAdmin && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-[#181B20] dark:text-white flex items-center gap-1.5">
                      <UserPlus className="w-3.5 h-3.5 text-[#00A884]" />
                      {lang === 'hi' ? 'सदस्य जोड़ें (Add Member)' : 'Add Member (Admin Only)'}
                    </div>
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        value={groupInfoSearch}
                        onChange={(e) => setGroupInfoSearch(e.target.value)}
                        placeholder={lang === 'hi' ? 'जोड़ने के लिए नाम या SMR ID खोजें...' : 'Search name or SMR ID to add...'}
                        className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                      />
                    </div>
                    {addCandidates.length === 0 ? (
                      <div className="text-[11px] text-[#78808E] px-2">
                        {lang === 'hi' ? 'जोड़ने के लिए कोई नया सदस्य नहीं।' : 'No more members to add.'}
                      </div>
                    ) : (
                      <div className="max-h-36 overflow-y-auto rounded-xl border border-[#EFECE6] dark:border-[#262B32] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
                        {addCandidates.slice(0, 30).map((m) => (
                          <div key={m.uid} className="px-3 py-2 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <UserAvatar name={m.fullName} avatarUrl={m.avatarUrl} size="xs" />
                              <div className="min-w-0">
                                <div className="text-xs font-semibold truncate text-[#181B20] dark:text-white">{m.fullName}</div>
                                <div className="text-[10px] font-mono text-[#78808E]">{m.memberCode}</div>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={groupBusyUid === m.uid}
                              onClick={() => addMemberToGroup(m)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#00A884] hover:bg-[#008F72] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                            >
                              <UserPlus className="w-3 h-3" />
                              {lang === 'hi' ? 'जोड़ें' : 'Add'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Existing Group Members List */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#181B20] dark:text-white">
                    {lang === 'hi' ? `ग्रुप सदस्य (${selectedConv.participantIds.length})` : `Group Members (${selectedConv.participantIds.length})`}
                  </div>
                  <div className="rounded-xl border border-[#EFECE6] dark:border-[#262B32] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
                    {selectedConv.participantIds.map((pid) => {
                      const member = pid === uid ? null : profileByUid.get(pid);
                      const displayName =
                        pid === uid
                          ? `${profile?.fullName || 'You'} (${lang === 'hi' ? 'आप' : 'You'})`
                          : member?.fullName || pid.slice(0, 10);
                      const memberCode = pid === uid ? profile?.memberCode : member?.memberCode;
                      const avatarUrl = pid === uid ? profile?.avatarUrl : member?.avatarUrl;
                      const isCreator = selectedConv.creatorId === pid;
                      const isParticipantAdmin =
                        isCreator ||
                        adminUidSet.has(pid) ||
                        member?.role === 'admin' ||
                        member?.role === 'super_admin';

                      return (
                        <div key={pid} className="px-3 py-2.5 flex items-center justify-between gap-2">
                          <div
                            className={`flex items-center gap-2.5 min-w-0 ${isPastorOrAdmin && pid !== uid ? 'cursor-pointer hover:opacity-85' : ''}`}
                            onClick={
                              isPastorOrAdmin && pid !== uid
                                ? () => openMemberProfile(pid, member || null)
                                : undefined
                            }
                          >
                            <UserAvatar name={displayName} avatarUrl={avatarUrl} size="xs" />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold truncate text-[#181B20] dark:text-white flex items-center gap-1.5">
                                <span className="truncate">{displayName}</span>
                                {isParticipantAdmin && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#00A884]/15 text-[#008069] dark:text-[#25D366] text-[10px] font-bold shrink-0">
                                    {lang === 'hi' ? 'एडमिन' : 'Group Admin'}
                                  </span>
                                )}
                              </div>
                              {memberCode && <div className="text-[10px] font-mono text-[#78808E]">{memberCode}</div>}
                            </div>
                          </div>
                          {amGroupAdmin && pid !== uid && !isCreator && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={groupBusyUid === pid}
                                onClick={() => toggleGroupMemberAdmin(pid)}
                                className="px-2 py-1 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[10px] font-medium hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer disabled:opacity-50"
                                title={
                                  adminUidSet.has(pid)
                                    ? lang === 'hi'
                                      ? 'एडमिन से हटाएं'
                                      : 'Dismiss Admin'
                                    : lang === 'hi'
                                      ? 'एडमिन बनाएं'
                                      : 'Make Admin'
                                }
                              >
                                <Shield className="w-3 h-3 inline mr-0.5" />
                                {adminUidSet.has(pid)
                                  ? lang === 'hi'
                                    ? 'हटाएं Admin'
                                    : 'Dismiss'
                                  : lang === 'hi'
                                    ? 'एडमिन बनाएं'
                                    : 'Make Admin'}
                              </button>
                              <button
                                type="button"
                                disabled={groupBusyUid === pid}
                                onClick={() => removeMemberFromGroup(pid)}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer disabled:opacity-50"
                                title={lang === 'hi' ? 'ग्रुप से सदस्य हटाएं' : 'Remove Member'}
                              >
                                <UserMinus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="px-4 py-3 bg-[#F8F9FA] dark:bg-[#121417] border-t border-[#EFECE6] dark:border-[#262B32] flex items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setGroupInfoOpen(false);
                    setConfirmDialog({ kind: 'exit_group', conv: selectedConv });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-900/50 text-rose-600 text-xs font-semibold cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  {lang === 'hi' ? 'ग्रुप छोड़ें' : 'Exit Group'}
                </button>
                {(amGroupAdmin || isPastorOrAdmin) && (
                  <button
                    type="button"
                    onClick={() => {
                      setGroupInfoOpen(false);
                      setConfirmDialog({ kind: 'delete_group', conv: selectedConv });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {lang === 'hi' ? 'ग्रुप डिलीट करें' : 'Delete Group'}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}
      {/* Pending Attachments Preview & Multi-File Edit Modal */}
      {pendingFiles.length > 0 && !editingImageFile && (() => {
        const activeItem = pendingFiles[activeUploadIndex] || pendingFiles[0];
        if (!activeItem) return null;
        const activeFile = activeItem.file;
        const isImg = activeFile.type.startsWith('image/');
        const isVid = activeFile.type.startsWith('video/');
        const isAud = activeFile.type.startsWith('audio/');
        const sizeKb = (activeFile.size / 1024).toFixed(1);
        const sizeLabel =
          activeFile.size >= 1024 * 1024
            ? `${(activeFile.size / (1024 * 1024)).toFixed(2)} MB`
            : `${sizeKb} KB`;

        const applyCaptionToAll = () => {
          const cap = activeItem.caption;
          setPendingFiles((prev) => prev.map((f) => ({ ...f, caption: cap })));
        };

        return (
          <div
            data-no-swipe="true"
            role="dialog"
            className="fixed inset-0 z-[105] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
            onClick={clearAllPendingFiles}
          >
            <div
              className="w-full max-w-xl rounded-3xl bg-[#181B20] border border-[#2E343C] overflow-hidden shadow-2xl flex flex-col max-h-[92vh]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="px-4 py-3 border-b border-[#2E343C] flex items-center justify-between bg-[#121417]">
                <div className="flex items-center gap-2 min-w-0">
                  <h3 className="text-sm font-bold text-white truncate">
                    {lang === 'hi' ? 'फ़ाइलें जांचें एवं एडिट करें' : 'Preview & Edit Files'}
                  </h3>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-mono text-[11px] font-bold">
                    {activeUploadIndex + 1} / {pendingFiles.length}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => triggerFileInput(mediaInputRef)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold cursor-pointer"
                    title={lang === 'hi' ? 'और फ़ाइलें जोड़ें' : 'Add More Files'}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{lang === 'hi' ? 'जोड़ें' : 'Add'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={clearAllPendingFiles}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Multiple Files Thumbnail Strip */}
              {pendingFiles.length > 1 && (
                <div className="px-3 py-2 bg-[#101215] border-b border-[#2E343C] flex items-center gap-2 overflow-x-auto">
                  {pendingFiles.map((item, idx) => {
                    const isSelected = idx === activeUploadIndex;
                    const itemIsImg = item.file.type.startsWith('image/');
                    const itemIsVid = item.file.type.startsWith('video/');
                    return (
                      <div
                        key={item.id}
                        className={`relative group shrink-0 w-14 h-14 rounded-xl overflow-hidden border-2 cursor-pointer transition-all ${
                          isSelected ? 'border-emerald-500 scale-105 shadow-md' : 'border-white/15 hover:border-white/40 opacity-75 hover:opacity-100'
                        }`}
                        onClick={() => setActiveUploadIndex(idx)}
                      >
                        {itemIsImg && (
                          <img src={item.previewUrl} alt={item.file.name} className="w-full h-full object-cover" />
                        )}
                        {itemIsVid && (
                          <div className="w-full h-full bg-slate-800 flex items-center justify-center text-white">
                            <Video className="w-5 h-5 text-indigo-400" />
                          </div>
                        )}
                        {!itemIsImg && !itemIsVid && (
                          <div className="w-full h-full bg-slate-800 flex items-center justify-center text-white">
                            <FileText className="w-5 h-5 text-[#00A884]" />
                          </div>
                        )}
                        {/* Remove single file */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removePendingFile(idx);
                          }}
                          className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center opacity-85 hover:opacity-100 shadow"
                          title={lang === 'hi' ? 'हटाएं' : 'Remove'}
                        >
                          <X className="w-3 h-3" />
                        </button>
                        <span className="absolute bottom-0 inset-x-0 bg-black/70 text-[9px] text-white text-center font-mono py-0.5 truncate px-0.5">
                          #{idx + 1}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Active File Main View */}
              <div className="p-4 bg-[#0F1114] flex flex-col items-center justify-center gap-3 min-h-[200px] max-h-[50vh] overflow-y-auto">
                {isImg && (
                  <img
                    src={activeItem.previewUrl}
                    alt={activeFile.name}
                    className="max-h-60 max-w-full rounded-2xl object-contain shadow-lg"
                  />
                )}
                {isVid && (
                  <video
                    src={activeItem.previewUrl}
                    controls
                    className="max-h-60 max-w-full rounded-2xl shadow-lg"
                  />
                )}
                {isAud && (
                  <div className="w-full max-w-md p-4 rounded-2xl bg-white/5 border border-white/10 space-y-2">
                    <div className="text-xs text-slate-300 font-semibold truncate">{activeFile.name}</div>
                    <audio src={activeItem.previewUrl} controls className="w-full" />
                  </div>
                )}
                {!isImg && !isVid && !isAud && (
                  <div className="w-full max-w-md p-4 rounded-2xl bg-white/5 border border-white/10 flex items-center gap-3 text-white">
                    <FileText className="w-10 h-10 text-[#00A884] shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold truncate">{activeFile.name}</div>
                      <div className="text-xs text-slate-400">{sizeLabel}</div>
                    </div>
                  </div>
                )}

                {/* Edit File Button */}
                <button
                  type="button"
                  onClick={() => setEditingImageFile(activeFile)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer shadow-md transition-transform active:scale-95"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {lang === 'hi'
                      ? 'इस फ़ाइल को एडिट करें (कट, म्यूट, साउंड, क्रॉप, फिल्टर...)'
                      : 'Edit This File (Cut, Mute, Sound, Crop, Filter...)'}
                  </span>
                </button>

                <div className="text-[11px] text-slate-400 text-center truncate max-w-full px-2">
                  {activeFile.name} · {sizeLabel}
                </div>
              </div>

              {/* Caption and Action Footer */}
              <div className="p-4 border-t border-[#2E343C] space-y-3 bg-[#181B20]">
                <div className="space-y-1.5">
                  <input
                    type="text"
                    value={activeItem.caption}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPendingFiles((prev) =>
                        prev.map((f, i) => (i === activeUploadIndex ? { ...f, caption: val } : f)),
                      );
                    }}
                    placeholder={
                      lang === 'hi'
                        ? `फ़ाइल #${activeUploadIndex + 1} के लिए कैप्शन लिखें (वैकल्पिक)...`
                        : `Caption for file #${activeUploadIndex + 1} (optional)...`
                    }
                    className="w-full h-10 px-3 rounded-xl bg-black/40 border border-[#2E343C] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                  {pendingFiles.length > 1 && (
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>{pendingFiles.length} {lang === 'hi' ? 'फ़ाइलें चुनी गई हैं' : 'files selected'}</span>
                      <button
                        type="button"
                        onClick={applyCaptionToAll}
                        className="text-emerald-400 hover:underline cursor-pointer font-medium"
                      >
                        {lang === 'hi' ? 'सभी फ़ाइलों में यही कैप्शन लगाएं' : 'Apply caption to all files'}
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  {/* Prev / Next controls if multiple */}
                  {pendingFiles.length > 1 ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={activeUploadIndex === 0}
                        onClick={() => setActiveUploadIndex((p) => Math.max(0, p - 1))}
                        className="p-2 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-30 text-white cursor-pointer"
                        title={lang === 'hi' ? 'पिछली फ़ाइल' : 'Previous File'}
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={activeUploadIndex === pendingFiles.length - 1}
                        onClick={() => setActiveUploadIndex((p) => Math.min(pendingFiles.length - 1, p + 1))}
                        className="p-2 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-30 text-white cursor-pointer"
                        title={lang === 'hi' ? 'अगली फ़ाइल' : 'Next File'}
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  ) : <div />}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={clearAllPendingFiles}
                      className="px-4 py-2 rounded-xl border border-[#2E343C] text-xs font-semibold text-slate-300 hover:bg-white/5 cursor-pointer"
                    >
                      {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendAllPendingFiles()}
                      className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer shadow-lg transition-transform active:scale-95"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {pendingFiles.length > 1
                          ? lang === 'hi'
                            ? `सभी ${pendingFiles.length} फ़ाइलें भेजें`
                            : `Send All (${pendingFiles.length})`
                          : lang === 'hi'
                            ? 'भेजें'
                            : 'Send'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Universal Interactive Media Editor (Photo, Video, Audio & Document) */}
      {editingImageFile && (
        <MediaEditorModal
          file={editingImageFile}
          lang={lang}
          saveButtonLabel={lang === 'hi' ? 'लागू करें' : 'Apply Changes'}
          onClose={() => setEditingImageFile(null)}
          onSave={(editedFile) => {
            handleSaveEditedFile(editedFile);
          }}
        />
      )}

      {/* Real-time GPS Live Location Map Modal */}
      {showLiveMap && (
        <LiveLocationMapModal
          lang={lang}
          onClose={() => setShowLiveMap(false)}
          friendUids={acceptedFriendUids}
        />
      )}

      {/* In-App Live Camera Capture Modal */}
      {cameraModalOpen && (
        <CameraCaptureModal
          lang={lang}
          onClose={() => setCameraModalOpen(false)}
          onCapture={(file) => {
            setCameraModalOpen(false);
            appendPendingFiles([file]);
          }}
          onOpenNativeCamera={() => {
            triggerFileInput(cameraInputRef);
          }}
        />
      )}

      {/* Admin / Super Admin / Pastor-Only Full Member Profile Modal */}
      {isPastorOrAdmin && (
        <MemberProfileModal
          targetUid={profileModalTarget?.uid || null}
          initialProfile={profileModalTarget?.profile || null}
          onClose={() => setProfileModalTarget(null)}
          onStartChat={(p) => void startDirectChat(p)}
          onCall={(p, type) => void callMemberDirect(p, type)}
        />
      )}
    </div>
  );
};
