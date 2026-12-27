import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Ban,
  ExternalLink,
  Eye,
  FileText,
  History,
  MapPin,
  MessageCircle,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { formatDate, formatTime, inferMediaKind, isSafeUrl } from '../lib/utils';
import {
  MediaAudio,
  MediaDownloadButton,
  MediaImage,
  MediaPreviewModal,
  MediaVideo,
  type PreviewAsset,
} from './MediaPreview';
import { UserAvatar } from './UserAvatar';
import type { AppLang, CallLog, ChatMessage, Conversation, PublicProfile, UserAccount } from '../types/models';

interface AdminCallsChatsPanelProps {
  lang: AppLang;
  notify: (text: string, tone?: 'info' | 'success' | 'error') => void;
  isSuperAdmin: boolean;
  fallbackUsers?: UserAccount[];
  onCountsChange?: (counts: { calls: number; chats: number }) => void;
  initialRecoverUid?: string | null;
  onClearInitialRecoverUid?: () => void;
}

type PendingDeleteAction =
  | { kind: 'calls'; ids: string[]; label: string }
  | { kind: 'chats'; ids: string[]; label: string }
  | { kind: 'messages'; convId: string; ids: string[]; label: string };

function buildMapLink(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`;
}

export const AdminCallsChatsPanel: React.FC<AdminCallsChatsPanelProps> = ({
  lang,
  notify,
  isSuperAdmin,
  fallbackUsers = [],
  onCountsChange,
  initialRecoverUid,
  onClearInitialRecoverUid,
}) => {
  const [subTab, setSubTab] = useState<'calls' | 'chats' | 'recover'>('calls');
  const [calls, setCalls] = useState<CallLog[]>([]);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [profiles, setProfiles] = useState<PublicProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [search, setSearch] = useState('');

  const [selectedCallIds, setSelectedCallIds] = useState<Set<string>>(new Set());
  const [selectedConvIds, setSelectedConvIds] = useState<Set<string>>(new Set());

  // Message inspector modal state
  const [inspectConv, setInspectConv] = useState<Conversation | null>(null);
  const [inspectMessages, setInspectMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState<Set<string>>(new Set());

  // Super Admin Two-User Deleted Chat Recovery state
  const [userSearch1, setUserSearch1] = useState('');
  const [userSearch2, setUserSearch2] = useState('');
  const [selectedUser1, setSelectedUser1] = useState<string>('');
  const [selectedUser2, setSelectedUser2] = useState<string>('');
  const [recoverLoading, setRecoverLoading] = useState(false);
  const [recoveredConvs, setRecoveredConvs] = useState<Conversation[]>([]);
  const [activeRecoveredConv, setActiveRecoveredConv] = useState<Conversation | null>(null);
  const [recoveredMessages, setRecoveredMessages] = useState<ChatMessage[]>([]);
  const [hasSearchedRecover, setHasSearchedRecover] = useState(false);

  const [previewAsset, setPreviewAsset] = useState<PreviewAsset | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteAction | null>(null);
  const [busy, setBusy] = useState(false);

  const mergedProfiles = useMemo(() => {
    const map = new Map<string, PublicProfile>();
    fallbackUsers.forEach((u) => {
      if (!u.uid) return;
      map.set(u.uid, {
        uid: u.uid,
        memberCode: u.memberCode || '',
        fullName: u.fullName || u.email || u.uid,
        role: u.role || 'member',
        status: u.status || 'active',
        avatarUrl: u.avatarUrl,
        onlineVisibility: Boolean(u.onlineVisibility),
        createdAt: u.createdAt || '',
        updatedAt: u.updatedAt || '',
      });
    });
    profiles.forEach((p) => {
      if (!p.uid) return;
      const existing = map.get(p.uid);
      map.set(p.uid, {
        ...existing,
        ...p,
        uid: p.uid,
        memberCode: p.memberCode || existing?.memberCode || '',
        fullName: p.fullName || existing?.fullName || p.uid,
        avatarUrl: p.avatarUrl || existing?.avatarUrl,
      });
    });
    return Array.from(map.values()).sort((a, b) =>
      (a.fullName || '').localeCompare(b.fullName || ''),
    );
  }, [fallbackUsers, profiles]);

  const profileByUid = useMemo(() => {
    const map = new Map<string, PublicProfile>();
    mergedProfiles.forEach((p) => map.set(p.uid, p));
    return map;
  }, [mergedProfiles]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    const errors: string[] = [];
    let nextCallsCount = calls.length;
    let nextConvsCount = convs.length;

    const callsQuery = query(collection(db, 'calls'), limit(200));
    const convsQuery = isSuperAdmin
      ? query(collection(db, 'conversations'), limit(200))
      : query(collection(db, 'conversations'), where('isDeleted', '==', false), limit(200));
    const profQuery = query(
      collection(db, 'publicProfiles'),
      where('status', '!=', 'deleted'),
      limit(500),
    );

    const [callsRes, convsRes, profRes] = await Promise.allSettled([
      getDocs(callsQuery),
      getDocs(convsQuery),
      isSuperAdmin ? getDocs(profQuery) : Promise.resolve(null),
    ]);

    if (callsRes.status === 'fulfilled') {
      const callList = callsRes.value.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<CallLog, 'id'>) }))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      setCalls(callList);
      nextCallsCount = callList.length;
    } else {
      console.error('Admin calls load error:', callsRes.reason);
      errors.push(
        `Calls: ${callsRes.reason instanceof Error ? callsRes.reason.message : String(callsRes.reason)}`,
      );
    }

    if (convsRes.status === 'fulfilled') {
      const convList = convsRes.value.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Conversation, 'id'>) }))
        .sort((a, b) => (b.lastMessageAt || b.updatedAt || '').localeCompare(a.lastMessageAt || a.updatedAt || ''));
      setConvs(convList);
      nextConvsCount = convList.length;
    } else {
      console.error('Admin conversations load error:', convsRes.reason);
      errors.push(
        `Chats: ${convsRes.reason instanceof Error ? convsRes.reason.message : String(convsRes.reason)}`,
      );
    }

    if (profRes.status === 'fulfilled') {
      if (profRes.value) {
        setProfiles(
          profRes.value.docs
            .map((d) => {
              const data = d.data() as Partial<PublicProfile>;
              return { ...(data as PublicProfile), uid: data.uid || d.id };
            })
            .sort((a, b) => (a.fullName || '').localeCompare(b.fullName || '')),
        );
      }
    } else {
      console.error('Admin publicProfiles load error:', profRes.reason);
      // Only surface profile error if fallbackUsers is also empty
      if (fallbackUsers.length === 0) {
        errors.push(
          `Users: ${profRes.reason instanceof Error ? profRes.reason.message : String(profRes.reason)}`,
        );
      }
    }

    onCountsChange?.({ calls: nextCallsCount, chats: nextConvsCount });
    if (errors.length > 0) {
      setErrorMsg(errors.join(' | '));
    }
    setLoading(false);
  }, [isSuperAdmin, onCountsChange, fallbackUsers.length, calls.length, convs.length]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openInspectMessages = async (conv: Conversation) => {
    setInspectConv(conv);
    setSelectedMsgIds(new Set());
    setLoadingMessages(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'conversations', conv.id, 'messages'), orderBy('createdAt', 'desc'), limit(200)),
      );
      setInspectMessages(
        snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) })),
      );
    } catch (err) {
      console.error('Load conversation messages error:', err);
      notify(lang === 'hi' ? 'संदेश लोड नहीं हो सके।' : 'Could not load messages.', 'error');
      setInspectMessages([]);
    } finally {
      setLoadingMessages(false);
    }
  };

  const loadRecoveredConvMessages = async (conv: Conversation) => {
    setActiveRecoveredConv(conv);
    setRecoverLoading(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'conversations', conv.id, 'messages'), orderBy('createdAt', 'asc'), limit(300)),
      );
      setRecoveredMessages(
        snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) })),
      );
    } catch (err) {
      console.error('Recover messages error:', err);
      notify(lang === 'hi' ? 'चैट संदेश लोड नहीं हो सके।' : 'Could not load chat messages.', 'error');
      setRecoveredMessages([]);
    } finally {
      setRecoverLoading(false);
    }
  };

  // STRICTLY SUPER ADMIN ONLY: Recover & inspect deleted chats for 1 selected user or between 2 users
  const runRecoveryQuery = useCallback(
    async (primaryUid: string, secondaryUid = '') => {
      if (!isSuperAdmin || !primaryUid) return;
      setRecoverLoading(true);
      setHasSearchedRecover(true);
      setRecoveredConvs([]);
      setActiveRecoveredConv(null);
      setRecoveredMessages([]);
      try {
        const matches = new Map<string, Conversation>();
        if (secondaryUid) {
          const directId = [primaryUid, secondaryUid].sort().join('_').slice(0, 120);
          const directSnap = await getDoc(doc(db, 'conversations', directId)).catch(() => null);
          if (directSnap && directSnap.exists()) {
            matches.set(directSnap.id, {
              id: directSnap.id,
              ...(directSnap.data() as Omit<Conversation, 'id'>),
            });
          }
        }
        // Query all conversations involving primaryUid directly from Firestore (including deleted/cleared)
        let queryError: unknown = null;
        const userConvsSnap = await getDocs(
          query(collection(db, 'conversations'), where('participantIds', 'array-contains', primaryUid), limit(200)),
        ).catch((err) => {
          queryError = err;
          return null;
        });
        if (userConvsSnap) {
          userConvsSnap.docs.forEach((d) => {
            const c = { id: d.id, ...(d.data() as Omit<Conversation, 'id'>) };
            if (!secondaryUid || (Array.isArray(c.participantIds) && c.participantIds.includes(secondaryUid))) {
              matches.set(c.id, c);
            }
          });
        }
        for (const c of convs) {
          if (
            Array.isArray(c.participantIds) &&
            c.participantIds.includes(primaryUid) &&
            (!secondaryUid || c.participantIds.includes(secondaryUid))
          ) {
            matches.set(c.id, c);
          }
        }
        const list = Array.from(matches.values()).sort((a, b) =>
          (b.lastMessageAt || b.updatedAt || '').localeCompare(a.lastMessageAt || a.updatedAt || ''),
        );
        setRecoveredConvs(list);
        if (list.length > 0) {
          await loadRecoveredConvMessages(list[0]);
        } else if (queryError) {
          const msg = queryError instanceof Error ? queryError.message : String(queryError);
          setErrorMsg(`Recover: ${msg}`);
          notify(
            lang === 'hi'
              ? `चैट रिकवर अनुमति त्रुटि: ${msg}`
              : `Chat recovery error: ${msg}`,
            'error',
          );
        } else {
          notify(
            lang === 'hi'
              ? 'चयनित उपयोगकर्ता का कोई चैट रिकॉर्ड नहीं मिला।'
              : 'No chat history found for the selected user(s).',
            'info',
          );
        }
      } catch (err) {
        console.error('Recover chat error:', err);
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(`Recover: ${msg}`);
        notify(lang === 'hi' ? `चैट रिकवर करने में त्रुटि: ${msg}` : `Could not recover chat: ${msg}`, 'error');
      } finally {
        setRecoverLoading(false);
      }
    },
    [convs, isSuperAdmin, lang, notify],
  );

  useEffect(() => {
    if (!isSuperAdmin || !initialRecoverUid) return;
    setSubTab('recover');
    setSelectedUser1(initialRecoverUid);
    setSelectedUser2('');
    void runRecoveryQuery(initialRecoverUid, '');
    onClearInitialRecoverUid?.();
  }, [initialRecoverUid, isSuperAdmin, onClearInitialRecoverUid, runRecoveryQuery]);

  const handleRecoverBetweenUsers = async () => {
    if (!isSuperAdmin) return;
    if (!selectedUser1 && !selectedUser2) {
      notify(
        lang === 'hi' ? 'कृपया कम से कम 1 उपयोगकर्ता चुनें।' : 'Please select at least 1 user first.',
        'error',
      );
      return;
    }
    const primaryUid = selectedUser1 || selectedUser2;
    const secondaryUid = selectedUser1 && selectedUser2 && selectedUser1 !== selectedUser2 ? selectedUser2 : '';
    await runRecoveryQuery(primaryUid, secondaryUid);
  };

  const handleToggleUserSuspend = async (targetUid: string) => {
    if (!isSuperAdmin) return;
    const target = profileByUid.get(targetUid);
    if (!target || target.role === 'super_admin') return;
    const nextStatus = target.status === 'suspended' ? 'active' : 'suspended';
    setBusy(true);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'publicProfiles', targetUid), { status: nextStatus, updatedAt: now });
      await updateDoc(doc(db, 'users', targetUid), { status: nextStatus, updatedAt: now }).catch(() => {});
      setProfiles((prev) => prev.map((p) => (p.uid === targetUid ? { ...p, status: nextStatus } : p)));
      notify(
        nextStatus === 'suspended'
          ? lang === 'hi'
            ? `${target.fullName} को गलत गतिविधि से रोकने हेतु सस्पेंड किया गया।`
            : `${target.fullName} suspended for safety.`
          : lang === 'hi'
            ? `${target.fullName} का अकाउंट पुनः सक्रिय किया गया।`
            : `${target.fullName} reactivated.`,
        'success',
      );
    } catch (err) {
      console.error('Suspend toggle error:', err);
      notify(lang === 'hi' ? 'अकाउंट स्थिति बदली नहीं जा सकी।' : 'Could not update user status.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreConversation = async (conv: Conversation) => {
    if (!isSuperAdmin) return;
    setBusy(true);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'conversations', conv.id), {
        isDeleted: false,
        deletedBy: [],
        updatedAt: now,
      });
      const updated = { ...conv, isDeleted: false, deletedBy: [], updatedAt: now };
      setConvs((prev) => prev.map((c) => (c.id === conv.id ? updated : c)));
      setRecoveredConvs((prev) => prev.map((c) => (c.id === conv.id ? updated : c)));
      if (activeRecoveredConv?.id === conv.id) setActiveRecoveredConv(updated);
      notify(
        lang === 'hi' ? 'चैट रिकवर कर के वापस सामान्य कर दी गई।' : 'Conversation restored.',
        'success',
      );
    } catch (err) {
      console.error('Restore conversation error:', err);
      notify(lang === 'hi' ? 'चैट रिस्टोर नहीं हो सकी।' : 'Could not restore conversation.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreMessage = async (convId: string, msg: ChatMessage) => {
    if (!isSuperAdmin) return;
    try {
      await updateDoc(doc(db, 'conversations', convId, 'messages', msg.id), {
        isDeleted: false,
        unsent: false,
      });
      setRecoveredMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, isDeleted: false, unsent: false } : m)),
      );
      setInspectMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, isDeleted: false, unsent: false } : m)),
      );
      notify(lang === 'hi' ? 'संदेश वापस रिस्टोर हो गया।' : 'Message restored.', 'success');
    } catch (err) {
      console.error('Restore message error:', err);
      notify(lang === 'hi' ? 'संदेश रिस्टोर नहीं हो सका।' : 'Could not restore message.', 'error');
    }
  };

  const deleteConvMessages = async (convId: string) => {
    while (true) {
      const snap = await getDocs(query(collection(db, 'conversations', convId, 'messages'), limit(350)));
      if (snap.empty) break;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < 350) break;
    }
  };

  const executePendingDelete = async () => {
    if (!pendingDelete || busy) return;
    if ((pendingDelete.kind === 'chats' || pendingDelete.kind === 'messages') && !isSuperAdmin) {
      notify(
        lang === 'hi'
          ? 'चैट या संदेश स्थायी रूप से हटाने की अनुमति केवल सुपर एडमिन को है।'
          : 'Only Super Admin can permanently delete chats or messages.',
        'error',
      );
      setPendingDelete(null);
      return;
    }
    setBusy(true);
    try {
      const chunkSize = 400;
      if (pendingDelete.kind === 'calls') {
        for (let i = 0; i < pendingDelete.ids.length; i += chunkSize) {
          const batch = writeBatch(db);
          for (const id of pendingDelete.ids.slice(i, i + chunkSize)) {
            batch.delete(doc(db, 'calls', id));
          }
          await batch.commit();
        }
        const idSet = new Set(pendingDelete.ids);
        setCalls((prev) => {
          const next = prev.filter((c) => !idSet.has(c.id));
          onCountsChange?.({ calls: next.length, chats: convs.length });
          return next;
        });
        setSelectedCallIds((prev) => {
          const next = new Set(prev);
          pendingDelete.ids.forEach((id) => next.delete(id));
          return next;
        });
        notify(
          lang === 'hi'
            ? `${pendingDelete.ids.length} कॉल रिकॉर्ड हटा दिए गए।`
            : `Deleted ${pendingDelete.ids.length} call record(s).`,
          'success',
        );
      } else if (pendingDelete.kind === 'chats') {
        for (const convId of pendingDelete.ids) {
          await deleteConvMessages(convId);
        }
        for (let i = 0; i < pendingDelete.ids.length; i += chunkSize) {
          const batch = writeBatch(db);
          for (const id of pendingDelete.ids.slice(i, i + chunkSize)) {
            batch.delete(doc(db, 'conversations', id));
          }
          await batch.commit();
        }
        const idSet = new Set(pendingDelete.ids);
        setConvs((prev) => {
          const next = prev.filter((c) => !idSet.has(c.id));
          onCountsChange?.({ calls: calls.length, chats: next.length });
          return next;
        });
        setSelectedConvIds((prev) => {
          const next = new Set(prev);
          pendingDelete.ids.forEach((id) => next.delete(id));
          return next;
        });
        if (inspectConv && idSet.has(inspectConv.id)) {
          setInspectConv(null);
          setInspectMessages([]);
        }
        notify(
          lang === 'hi'
            ? `${pendingDelete.ids.length} चैट और उनके संदेश स्थायी रूप से हटाए गए।`
            : `Permanently deleted ${pendingDelete.ids.length} chat(s) and messages.`,
          'success',
        );
      } else if (pendingDelete.kind === 'messages') {
        if (pendingDelete.ids.length === 1) {
          await deleteDoc(doc(db, 'conversations', pendingDelete.convId, 'messages', pendingDelete.ids[0]));
        } else {
          for (let i = 0; i < pendingDelete.ids.length; i += chunkSize) {
            const batch = writeBatch(db);
            for (const id of pendingDelete.ids.slice(i, i + chunkSize)) {
              batch.delete(doc(db, 'conversations', pendingDelete.convId, 'messages', id));
            }
            await batch.commit();
          }
        }
        const idSet = new Set(pendingDelete.ids);
        setInspectMessages((prev) => prev.filter((m) => !idSet.has(m.id)));
        setRecoveredMessages((prev) => prev.filter((m) => !idSet.has(m.id)));
        setSelectedMsgIds((prev) => {
          const next = new Set(prev);
          pendingDelete.ids.forEach((id) => next.delete(id));
          return next;
        });
        notify(
          lang === 'hi'
            ? `${pendingDelete.ids.length} संदेश स्थायी रूप से हटा दिए गए।`
            : `Permanently deleted ${pendingDelete.ids.length} message(s).`,
          'success',
        );
      }
      setPendingDelete(null);
    } catch (err) {
      console.error('Admin delete history error:', err);
      notify(lang === 'hi' ? 'हटाने में त्रुटि हुई।' : 'Could not delete selected items.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const renderMessageContent = (m: ChatMessage) => {
    const kind = m.attachmentUrl
      ? inferMediaKind(m.attachmentType, m.attachmentName, m.attachmentUrl)
      : null;
    const hasLoc = typeof m.locationLat === 'number' && typeof m.locationLng === 'number';
    const hasLink = Boolean(m.linkUrl && isSafeUrl(m.linkUrl));
    return (
      <div className="space-y-1.5 mt-1">
        {m.text && (
          <p className="text-[#23272F] dark:text-slate-200 break-words whitespace-pre-wrap">{m.text}</p>
        )}
        {hasLoc && (
          <a
            href={buildMapLink(m.locationLat!, m.locationLng!)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] font-medium text-emerald-800 dark:text-emerald-300 hover:underline"
          >
            <MapPin className="w-3.5 h-3.5 shrink-0" />
            <span>
              {m.locationLabel || `${m.locationLat!.toFixed(5)}, ${m.locationLng!.toFixed(5)}`}
            </span>
            <ExternalLink className="w-3 h-3 shrink-0" />
          </a>
        )}
        {hasLink && (
          <a
            href={m.linkUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-[11px] text-[#1E3A5F] dark:text-[#53BDEB] underline break-all"
          >
            <ExternalLink className="w-3 h-3 shrink-0" />
            <span>{m.linkUrl}</span>
          </a>
        )}
        {m.attachmentUrl && isSafeUrl(m.attachmentUrl) && (
          <div className="space-y-1.5">
            {kind === 'image' && (
              <MediaImage
                url={m.attachmentUrl}
                alt={m.attachmentName || 'Image'}
                onClick={() =>
                  setPreviewAsset({
                    url: m.attachmentUrl!,
                    name: m.attachmentName || 'Image',
                    mimeType: m.attachmentType,
                    kind: 'image',
                  })
                }
                className="max-h-48 rounded-xl cursor-pointer"
              />
            )}
            {kind === 'video' && (
              <MediaVideo url={m.attachmentUrl} name={m.attachmentName} className="max-h-48 rounded-xl" />
            )}
            {kind === 'audio' && <MediaAudio url={m.attachmentUrl} className="max-w-full h-9" />}
            {(kind === 'pdf' || kind === 'file') && (
              <button
                type="button"
                onClick={() =>
                  setPreviewAsset({
                    url: m.attachmentUrl!,
                    name: m.attachmentName || 'Document',
                    mimeType: m.attachmentType,
                    kind,
                  })
                }
                className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#121417] text-xs font-medium cursor-pointer"
              >
                <FileText className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                <span className="truncate max-w-[200px]">{m.attachmentName || 'Document'}</span>
              </button>
            )}
            <div className="flex items-center gap-3 text-[11px] text-[#1E3A5F] dark:text-[#53BDEB]">
              <button
                type="button"
                onClick={() =>
                  setPreviewAsset({
                    url: m.attachmentUrl!,
                    name: m.attachmentName || 'File',
                    mimeType: m.attachmentType,
                    kind: kind || 'file',
                  })
                }
                className="inline-flex items-center gap-1 hover:underline cursor-pointer"
              >
                <Eye className="w-3 h-3" /> {lang === 'hi' ? 'देखें' : 'Preview'}
              </button>
              <MediaDownloadButton
                url={m.attachmentUrl}
                filename={m.attachmentName}
                label={lang === 'hi' ? 'डाउनलोड' : 'Download'}
                className="inline-flex items-center gap-1 hover:underline"
              />
            </div>
          </div>
        )}
      </div>
    );
  };

  const q = search.trim().toLowerCase();
  const filteredCalls = calls.filter((c) => {
    if (!q) return true;
    return (
      (c.callerName || '').toLowerCase().includes(q) ||
      (c.calleeName || '').toLowerCase().includes(q) ||
      (c.callType || '').toLowerCase().includes(q) ||
      (c.status || '').toLowerCase().includes(q) ||
      (c.roomId || '').toLowerCase().includes(q)
    );
  });

  const filteredConvs = convs.filter((c) => {
    if (!q) return true;
    return (
      (c.title || '').toLowerCase().includes(q) ||
      (c.lastMessageText || '').toLowerCase().includes(q) ||
      (c.lastSenderName || '').toLowerCase().includes(q) ||
      (c.id || '').toLowerCase().includes(q)
    );
  });

  const matchesUserQuery = useCallback(
    (p: PublicProfile, rawQuery: string) => {
      const s = rawQuery.trim().toLowerCase();
      if (!s) return true;
      const acct = fallbackUsers.find((u) => u.uid === p.uid);
      return (
        (p.fullName || '').toLowerCase().includes(s) ||
        (p.memberCode || '').toLowerCase().includes(s) ||
        (p.uid || '').toLowerCase().includes(s) ||
        (acct?.email || '').toLowerCase().includes(s) ||
        (acct?.mobile || '').toLowerCase().includes(s)
      );
    },
    [fallbackUsers],
  );

  const filteredUsers1 = useMemo(
    () => mergedProfiles.filter((p) => matchesUserQuery(p, userSearch1)),
    [mergedProfiles, userSearch1, matchesUserQuery],
  );

  const filteredUsers2 = useMemo(
    () => mergedProfiles.filter((p) => matchesUserQuery(p, userSearch2)),
    [mergedProfiles, userSearch2, matchesUserQuery],
  );

  const allCallsSelected = filteredCalls.length > 0 && filteredCalls.every((c) => selectedCallIds.has(c.id));
  const selectedVisibleCallIds = filteredCalls.filter((c) => selectedCallIds.has(c.id)).map((c) => c.id);

  const allConvsSelected = filteredConvs.length > 0 && filteredConvs.every((c) => selectedConvIds.has(c.id));
  const selectedVisibleConvIds = filteredConvs.filter((c) => selectedConvIds.has(c.id)).map((c) => c.id);

  const allMsgsSelected = inspectMessages.length > 0 && inspectMessages.every((m) => selectedMsgIds.has(m.id));
  const selectedVisibleMsgIds = inspectMessages.filter((m) => selectedMsgIds.has(m.id)).map((m) => m.id);

  return (
    <div className="space-y-3">
      {errorMsg && (
        <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-800 dark:text-red-200 flex flex-wrap items-center justify-between gap-2">
          <span>{lang === 'hi' ? `लोड त्रुटि: ${errorMsg}` : `Load error: ${errorMsg}`}</span>
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-700 text-white text-[11px] font-semibold hover:bg-red-800 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            {lang === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}
          </button>
        </div>
      )}

      {/* Sub-tabs + Controls */}
      <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-[#121417] text-xs">
            <button
              type="button"
              onClick={() => setSubTab('calls')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium cursor-pointer ${
                subTab === 'calls'
                  ? 'bg-white dark:bg-[#1E3A5F] text-[#181B20] dark:text-white shadow-sm'
                  : 'text-[#5B6270]'
              }`}
            >
              <Phone className="w-3.5 h-3.5" />
              {lang === 'hi' ? `कॉल इतिहास (${calls.length})` : `Calls (${calls.length})`}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('chats')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium cursor-pointer ${
                subTab === 'chats'
                  ? 'bg-white dark:bg-[#1E3A5F] text-[#181B20] dark:text-white shadow-sm'
                  : 'text-[#5B6270]'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5" />
              {lang === 'hi' ? `चैट इतिहास (${convs.length})` : `Chats (${convs.length})`}
            </button>
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setSubTab('recover')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                  subTab === 'recover'
                    ? 'bg-[#1E3A5F] text-white shadow-sm'
                    : 'text-[#1E3A5F] dark:text-[#C59D5F]'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {lang === 'hi' ? 'डिलीट चैट रिकवर (सुपर एडमिन)' : 'Recover Chat (Super Admin)'}
              </button>
            )}
          </div>

          {subTab === 'calls' && filteredCalls.length > 0 && (
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6270] dark:text-slate-300 cursor-pointer px-1.5">
              <input
                type="checkbox"
                checked={allCallsSelected}
                onChange={() => {
                  setSelectedCallIds((prev) => {
                    const next = new Set(prev);
                    if (allCallsSelected) filteredCalls.forEach((c) => next.delete(c.id));
                    else filteredCalls.forEach((c) => next.add(c.id));
                    return next;
                  });
                }}
                className="w-4 h-4 accent-[#1E3A5F]"
              />
              <span>{lang === 'hi' ? 'सभी चुनें' : 'Select All'}</span>
            </label>
          )}

          {subTab === 'chats' && isSuperAdmin && filteredConvs.length > 0 && (
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6270] dark:text-slate-300 cursor-pointer px-1.5">
              <input
                type="checkbox"
                checked={allConvsSelected}
                onChange={() => {
                  setSelectedConvIds((prev) => {
                    const next = new Set(prev);
                    if (allConvsSelected) filteredConvs.forEach((c) => next.delete(c.id));
                    else filteredConvs.forEach((c) => next.add(c.id));
                    return next;
                  });
                }}
                className="w-4 h-4 accent-[#1E3A5F]"
              />
              <span>{lang === 'hi' ? 'सभी चुनें' : 'Select All'}</span>
            </label>
          )}

          {subTab !== 'recover' && (
            <div className="relative flex-1 min-w-[160px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-[#78808E] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  subTab === 'calls'
                    ? lang === 'hi' ? 'नाम, कॉल प्रकार खोजें...' : 'Search caller, type...'
                    : lang === 'hi' ? 'चैट या संदेश खोजें...' : 'Search chat title, message...'
                }
                className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {subTab === 'calls' && selectedVisibleCallIds.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                setPendingDelete({
                  kind: 'calls',
                  ids: selectedVisibleCallIds,
                  label:
                    lang === 'hi'
                      ? `${selectedVisibleCallIds.length} चयनित कॉल रिकॉर्ड`
                      : `${selectedVisibleCallIds.length} selected call record(s)`,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {lang === 'hi'
                ? `चयनित हटाएं (${selectedVisibleCallIds.length})`
                : `Delete Selected (${selectedVisibleCallIds.length})`}
            </button>
          )}

          {subTab === 'calls' && filteredCalls.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                setPendingDelete({
                  kind: 'calls',
                  ids: filteredCalls.map((c) => c.id),
                  label:
                    lang === 'hi'
                      ? `सभी ${filteredCalls.length} कॉल रिकॉर्ड`
                      : `all ${filteredCalls.length} call record(s)`,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 font-medium cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'सभी हटाएं' : 'Delete All'}
            </button>
          )}

          {subTab === 'chats' && isSuperAdmin && selectedVisibleConvIds.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                setPendingDelete({
                  kind: 'chats',
                  ids: selectedVisibleConvIds,
                  label:
                    lang === 'hi'
                      ? `${selectedVisibleConvIds.length} चयनित चैट (सभी संदेशों सहित)`
                      : `${selectedVisibleConvIds.length} selected chat(s) and all their messages`,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {lang === 'hi'
                ? `चयनित हटाएं (${selectedVisibleConvIds.length})`
                : `Delete Selected (${selectedVisibleConvIds.length})`}
            </button>
          )}

          <button
            type="button"
            onClick={loadData}
            className="p-2 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[#5B6270] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title={lang === 'hi' ? 'रिफ्रेश करें' : 'Refresh'}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Super Admin ONLY: Recover Deleted Chat Between Any 2 Selected Users */}
      {subTab === 'recover' && isSuperAdmin && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#181B20] dark:text-white flex items-center gap-2">
                  <History className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                  {lang === 'hi'
                    ? 'दो उपयोगकर्ताओं के बीच डिलीट / वापस ली गई चैट रिकवर करें'
                    : 'Recover Deleted & Unsent Chats Between Any Two Users'}
                </h3>
                <p className="text-xs text-[#5B6270] dark:text-slate-400 mt-0.5">
                  {lang === 'hi'
                    ? 'यह सुविधा केवल सुपर एडमिन के लिए उपलब्ध है। दो सदस्यों को चुनकर उनकी सभी चैट (डिलीट या Unsend किए गए फोटो, वीडियो, PDF, ऑडियो, लोकेशन सहित) देखें।'
                    : 'Strictly for Super Admin oversight. Select any two members to view their full conversation including deleted or unsent media, documents, audio, and locations.'}
                </p>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1E3A5F]/10 text-[#1E3A5F] dark:bg-[#C59D5F]/15 dark:text-[#C59D5F] text-[11px] font-semibold">
                <ShieldCheck className="w-3.5 h-3.5" />
                Super Admin Only
              </span>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              {/* User 1 Selector */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-[#181B20] dark:text-slate-200 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#1E3A5F] dark:text-[#C59D5F]" />
                    {lang === 'hi' ? 'पहला उपयोगकर्ता (User 1)' : 'First User (User 1)'}
                  </label>
                  {selectedUser1 && (
                    <button
                      type="button"
                      onClick={() => setSelectedUser1('')}
                      className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                    >
                      {lang === 'hi' ? 'हटाएं' : 'Clear'}
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#78808E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    value={userSearch1}
                    onChange={(e) => setUserSearch1(e.target.value)}
                    placeholder={lang === 'hi' ? 'नाम, SMR ID, ईमेल या मोबाइल खोजें...' : 'Search name, SMR ID, email, or mobile...'}
                    className="w-full h-9 pl-8 pr-8 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                  />
                  {userSearch1 && (
                    <button
                      type="button"
                      onClick={() => setUserSearch1('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#78808E] hover:text-[#181B20] dark:hover:text-white cursor-pointer"
                      aria-label={lang === 'hi' ? 'खोज साफ करें' : 'Clear search'}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="max-h-44 overflow-y-auto rounded-xl border border-[#EFECE6] dark:border-[#262B32] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
                  {filteredUsers1.length === 0 ? (
                    <div className="px-3 py-4 text-center text-[11px] text-[#78808E]">
                      {loading
                        ? lang === 'hi' ? 'उपयोगकर्ता लोड हो रहे हैं...' : 'Loading users...'
                        : lang === 'hi' ? 'कोई उपयोगकर्ता नहीं मिला।' : 'No matching users found.'}
                    </div>
                  ) : (
                    filteredUsers1.map((u) => {
                      const active = selectedUser1 === u.uid;
                      return (
                        <button
                          key={u.uid}
                          type="button"
                          onClick={() => setSelectedUser1(active ? '' : u.uid)}
                          className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#1E3A5F] text-white'
                              : 'hover:bg-[#F8F9FA] dark:hover:bg-[#121417]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserAvatar name={u.fullName} avatarUrl={u.avatarUrl} size="xs" />
                            <div className="min-w-0">
                              <div className="font-semibold truncate flex items-center gap-1.5">
                                <span className="truncate">{u.fullName}</span>
                                {u.status === 'suspended' && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-bold shrink-0">
                                    {lang === 'hi' ? 'सस्पेंड' : 'Suspended'}
                                  </span>
                                )}
                              </div>
                              <div className={`text-[10px] font-mono truncate ${active ? 'text-white/80' : 'text-[#78808E]'}`}>
                                ID: {u.memberCode || u.uid}
                              </div>
                            </div>
                          </div>
                          {active && <span className="text-[10px] font-bold shrink-0">✓</span>}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* User 2 Selector (Optional — leave blank to see ALL chats of User 1) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-[#181B20] dark:text-slate-200 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#1E3A5F] dark:text-[#C59D5F]" />
                    {lang === 'hi' ? 'दूसरा उपयोगकर्ता (वैकल्पिक)' : 'Second User (Optional)'}
                  </label>
                  {selectedUser2 && (
                    <button
                      type="button"
                      onClick={() => setSelectedUser2('')}
                      className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                    >
                      {lang === 'hi' ? 'हटाएं (सभी चैट देखें)' : 'Clear (view all)'}
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#78808E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    value={userSearch2}
                    onChange={(e) => setUserSearch2(e.target.value)}
                    placeholder={lang === 'hi' ? 'नाम, SMR ID, ईमेल या मोबाइल खोजें...' : 'Search name, SMR ID, email, or mobile...'}
                    className="w-full h-9 pl-8 pr-8 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                  />
                  {userSearch2 && (
                    <button
                      type="button"
                      onClick={() => setUserSearch2('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#78808E] hover:text-[#181B20] dark:hover:text-white cursor-pointer"
                      aria-label={lang === 'hi' ? 'खोज साफ करें' : 'Clear search'}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="max-h-44 overflow-y-auto rounded-xl border border-[#EFECE6] dark:border-[#262B32] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
                  {filteredUsers2.length === 0 ? (
                    <div className="px-3 py-4 text-center text-[11px] text-[#78808E]">
                      {loading
                        ? lang === 'hi' ? 'उपयोगकर्ता लोड हो रहे हैं...' : 'Loading users...'
                        : lang === 'hi' ? 'कोई उपयोगकर्ता नहीं मिला।' : 'No matching users found.'}
                    </div>
                  ) : (
                    filteredUsers2.map((u) => {
                      const active = selectedUser2 === u.uid;
                      return (
                        <button
                          key={u.uid}
                          type="button"
                          onClick={() => setSelectedUser2(active ? '' : u.uid)}
                          className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#1E3A5F] text-white'
                              : 'hover:bg-[#F8F9FA] dark:hover:bg-[#121417]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserAvatar name={u.fullName} avatarUrl={u.avatarUrl} size="xs" />
                            <div className="min-w-0">
                              <div className="font-semibold truncate flex items-center gap-1.5">
                                <span className="truncate">{u.fullName}</span>
                                {u.status === 'suspended' && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-bold shrink-0">
                                    {lang === 'hi' ? 'सस्पेंड' : 'Suspended'}
                                  </span>
                                )}
                              </div>
                              <div className={`text-[10px] font-mono truncate ${active ? 'text-white/80' : 'text-[#78808E]'}`}>
                                ID: {u.memberCode || u.uid}
                              </div>
                            </div>
                          </div>
                          {active && <span className="text-[10px] font-bold shrink-0">✓</span>}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs text-[#5B6270] dark:text-slate-300 flex flex-wrap items-center gap-2">
                {selectedUser1 || selectedUser2 ? (
                  <>
                    {(() => {
                      const u1 = profileByUid.get(selectedUser1 || selectedUser2);
                      const u2 =
                        selectedUser1 && selectedUser2 && selectedUser1 !== selectedUser2
                          ? profileByUid.get(selectedUser2)
                          : undefined;
                      const u1Name = u1?.fullName || selectedUser1 || selectedUser2;
                      const u1Code = u1?.memberCode || selectedUser1 || selectedUser2;
                      return (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F4F6F9] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2E343C]">
                            <UserAvatar name={u1Name} avatarUrl={u1?.avatarUrl} size="xs" />
                            <span className="font-semibold text-[#181B20] dark:text-white">{u1Name}</span>
                            <span className="font-mono text-[10px] text-[#78808E]">({u1Code})</span>
                          </span>
                          {u2 ? (
                            <>
                              <span className="text-[#78808E] font-bold">↔</span>
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F4F6F9] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2E343C]">
                                <UserAvatar name={u2.fullName} avatarUrl={u2.avatarUrl} size="xs" />
                                <span className="font-semibold text-[#181B20] dark:text-white">{u2.fullName}</span>
                                <span className="font-mono text-[10px] text-[#78808E]">({u2.memberCode || u2.uid})</span>
                              </span>
                            </>
                          ) : (
                            <span className="text-[#78808E]">
                              {lang === 'hi' ? '(सभी डायरेक्ट व ग्रुप चैट)' : '(All direct & group chats)'}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                    {[selectedUser1, selectedUser2]
                      .filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx)
                      .map((targetUid) => {
                        const p = profileByUid.get(targetUid);
                        if (!p || p.role === 'super_admin') return null;
                        const isSuspended = p.status === 'suspended';
                        return (
                          <button
                            key={targetUid}
                            type="button"
                            disabled={busy}
                            onClick={() => handleToggleUserSuspend(targetUid)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                              isSuspended
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                                : 'bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300'
                            }`}
                          >
                            {isSuspended ? <UserCheck className="w-3 h-3" /> : <Ban className="w-3 h-3" />}
                            {isSuspended
                              ? lang === 'hi' ? `${p.fullName} सक्रिय करें` : `Unblock ${p.fullName}`
                              : lang === 'hi' ? `${p.fullName} ब्लॉक/सस्पेंड` : `Suspend ${p.fullName}`}
                          </button>
                        );
                      })}
                  </>
                ) : (
                  <span>{lang === 'hi' ? 'कम से कम 1 उपयोगकर्ता चुनें (या 2 चुनें)' : 'Select 1 or 2 users above'}</span>
                )}
              </div>
              <button
                type="button"
                disabled={(!selectedUser1 && !selectedUser2) || recoverLoading}
                onClick={handleRecoverBetweenUsers}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-semibold cursor-pointer disabled:opacity-45"
              >
                <RotateCcw className={`w-4 h-4 ${recoverLoading ? 'animate-spin' : ''}`} />
                {recoverLoading
                  ? lang === 'hi' ? 'रिकवर हो रही है...' : 'Recovering...'
                  : lang === 'hi' ? 'चैट रिकवर कर के देखें' : 'Recover & View Chat'}
              </button>
            </div>
          </div>

          {hasSearchedRecover && (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] overflow-hidden">
              {recoveredConvs.length === 0 ? (
                <div className="p-6 text-xs text-[#5B6270]">
                  {recoverLoading
                    ? lang === 'hi' ? 'खोज रहे हैं...' : 'Searching...'
                    : lang === 'hi'
                      ? 'इन दोनों उपयोगकर्ताओं के बीच कोई चैट रिकॉर्ड नहीं मिला।'
                      : 'No chat conversations found between these two users.'}
                </div>
              ) : (
                <div className="grid lg:grid-cols-12">
                  <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-[#EFECE6] dark:border-[#262B32] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
                    {recoveredConvs.map((c) => {
                      const deletedList = Array.isArray(c.deletedBy) ? c.deletedBy : [];
                      const isActive = activeRecoveredConv?.id === c.id;
                      const participants = (Array.isArray(c.participantIds) ? c.participantIds : [])
                        .map((pid) => profileByUid.get(pid) || { uid: pid, memberCode: pid, fullName: pid, avatarUrl: undefined });
                      const primaryAnchor = selectedUser1 || selectedUser2;
                      const orderedParticipants = [...participants].sort((a, b) =>
                        a.uid === primaryAnchor ? -1 : b.uid === primaryAnchor ? 1 : 0,
                      );
                      return (
                        <div
                          key={c.id}
                          onClick={() => loadRecoveredConvMessages(c)}
                          className={`p-3.5 text-xs cursor-pointer space-y-2 ${
                            isActive ? 'bg-[#F0F4F8] dark:bg-[#222B36]' : 'hover:bg-[#F8F9FA] dark:hover:bg-[#121417]'
                          }`}
                        >
                          <div className="font-semibold text-[#181B20] dark:text-white truncate">
                            {c.type === 'direct' && orderedParticipants.length >= 2
                              ? `${orderedParticipants[0].fullName} ↔ ${orderedParticipants[1].fullName}`
                              : c.title || (c.type === 'group' ? 'Group Chat' : 'Direct Chat')}
                          </div>
                          {orderedParticipants.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {orderedParticipants.slice(0, 4).map((pt) => (
                                <span
                                  key={pt.uid}
                                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/80 dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2E343C] text-[10px]"
                                >
                                  <UserAvatar name={pt.fullName} avatarUrl={pt.avatarUrl} size="xs" className="w-5 h-5 text-[9px]" />
                                  <span className="font-medium text-[#181B20] dark:text-slate-100 truncate max-w-[95px]">
                                    {pt.fullName}
                                  </span>
                                  <span className="font-mono text-[#78808E]">
                                    ({pt.memberCode || pt.uid.slice(0, 8)})
                                  </span>
                                </span>
                              ))}
                              {orderedParticipants.length > 4 && (
                                <span className="text-[10px] text-[#78808E] self-center">
                                  +{orderedParticipants.length - 4}
                                </span>
                              )}
                            </div>
                          )}
                          <div className="text-[11px] text-[#78808E]">
                            {c.type === 'group' ? 'Group' : 'Direct'} · {formatDate(c.lastMessageAt || c.updatedAt)}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {(c.isDeleted || deletedList.length > 0) && (
                              <span className="px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">
                                {c.isDeleted
                                  ? lang === 'hi' ? 'हटाई गई चैट' : 'Deleted Chat'
                                  : lang === 'hi'
                                    ? `${deletedList.length} ने हटाई`
                                    : `Cleared by ${deletedList.length}`}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="lg:col-span-8 flex flex-col max-h-[540px]">
                    {activeRecoveredConv && (
                      <>
                        <div className="px-4 py-3 border-b border-[#EFECE6] dark:border-[#262B32] bg-[#F8F9FA] dark:bg-[#121417] flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="font-bold text-[#181B20] dark:text-white flex flex-wrap items-center gap-2">
                              <span>{activeRecoveredConv.title || 'Recovered Chat'}</span>
                              <span className="text-[11px] font-normal text-[#78808E]">
                                · {recoveredMessages.length} {lang === 'hi' ? 'कुल संदेश (डिलीट/Unsend सहित)' : 'total messages (incl. deleted/unsent)'}
                              </span>
                            </div>
                            {Array.isArray(activeRecoveredConv.participantIds) && activeRecoveredConv.participantIds.length > 0 && (
                              <div className="flex flex-wrap items-center gap-2">
                                {activeRecoveredConv.participantIds.map((pid) => {
                                  const pt = profileByUid.get(pid);
                                  const ptName = pt?.fullName || pid;
                                  const ptCode = pt?.memberCode || pid;
                                  return (
                                    <div
                                      key={pid}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2E343C]"
                                    >
                                      <UserAvatar
                                        name={ptName}
                                        avatarUrl={pt?.avatarUrl}
                                        size="xs"
                                        onClick={
                                          pt?.avatarUrl
                                            ? () =>
                                                setPreviewAsset({
                                                  url: pt.avatarUrl!,
                                                  name: `${ptName} (${ptCode})`,
                                                  kind: 'image',
                                                })
                                            : undefined
                                        }
                                        title={pt?.avatarUrl ? (lang === 'hi' ? 'DP बड़ा देखें' : 'View DP') : undefined}
                                      />
                                      <span className="font-semibold text-[#181B20] dark:text-white">{ptName}</span>
                                      <span className="font-mono text-[10px] text-[#78808E]">ID: {ptCode}</span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                          {(activeRecoveredConv.isDeleted ||
                            (activeRecoveredConv.deletedBy && activeRecoveredConv.deletedBy.length > 0)) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRestoreConversation(activeRecoveredConv)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              {lang === 'hi' ? 'चैट रिस्टोर करें' : 'Restore Chat'}
                            </button>
                          )}
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#EFEAE2]/50 dark:bg-[#0B141A]">
                          {recoverLoading ? (
                            <div className="text-xs text-[#78808E] p-4">
                              {lang === 'hi' ? 'संदेश लोड हो रहे हैं...' : 'Loading messages...'}
                            </div>
                          ) : recoveredMessages.length === 0 ? (
                            <div className="text-xs text-[#78808E] p-4">
                              {lang === 'hi' ? 'इस चैट में कोई संदेश नहीं।' : 'No messages found.'}
                            </div>
                          ) : (
                            recoveredMessages.map((m) => {
                              const primaryAlignUid = selectedUser1 || selectedUser2;
                              const fromFirst = m.senderId === primaryAlignUid;
                              const senderProfile = profileByUid.get(m.senderId);
                              const displayName = senderProfile?.fullName || m.senderName || 'Member';
                              const displayCode = senderProfile?.memberCode || m.senderId;
                              const avatarEl = (
                                <UserAvatar
                                  name={displayName}
                                  avatarUrl={senderProfile?.avatarUrl}
                                  size="xs"
                                  onClick={
                                    senderProfile?.avatarUrl
                                      ? () =>
                                          setPreviewAsset({
                                            url: senderProfile.avatarUrl!,
                                            name: `${displayName} (${displayCode})`,
                                            kind: 'image',
                                          })
                                      : undefined
                                  }
                                  title={
                                    senderProfile?.avatarUrl
                                      ? lang === 'hi' ? 'DP बड़ा देखें' : 'View profile photo'
                                      : `${displayName} (${displayCode})`
                                  }
                                  className="mt-0.5 shrink-0"
                                />
                              );
                              return (
                                <div
                                  key={m.id}
                                  className={`flex items-start gap-2 ${fromFirst ? 'justify-start' : 'justify-end'}`}
                                >
                                  {fromFirst && avatarEl}
                                  <div
                                    className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-xs shadow-xs border ${
                                      m.isDeleted || m.unsent
                                        ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-300 dark:border-rose-800'
                                        : fromFirst
                                          ? 'bg-white dark:bg-[#202C33] border-[#E7E1D7] dark:border-[#2A3942]'
                                          : 'bg-[#D9FDD3] dark:bg-[#005C4B] border-[#C6EBC0] dark:border-[#006B57]'
                                    }`}
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                        <span className="font-bold text-[#181B20] dark:text-white truncate">
                                          {displayName}
                                        </span>
                                        <span className="px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[10px] text-[#475060] dark:text-slate-200">
                                          ID: {displayCode}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[10px] text-[#78808E] dark:text-slate-300">
                                          {formatDate(m.createdAt)} {formatTime(m.createdAt)}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setPendingDelete({
                                              kind: 'messages',
                                              convId: activeRecoveredConv.id,
                                              ids: [m.id],
                                              label: lang === 'hi' ? 'यह संदेश' : 'this message',
                                            })
                                          }
                                          className="p-0.5 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                                          title={lang === 'hi' ? 'स्थायी हटाएं' : 'Delete permanently'}
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      </div>
                                    </div>
                                    {(m.isDeleted || m.unsent) && (
                                      <div className="flex flex-wrap items-center gap-2 mb-1">
                                        <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-semibold">
                                          {m.unsent
                                            ? lang === 'hi' ? 'वापस लिया (Unsent)' : 'Unsent'
                                            : lang === 'hi' ? 'डिलीट संदेश' : 'Deleted'}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => handleRestoreMessage(activeRecoveredConv.id, m)}
                                          className="text-[10px] text-emerald-700 dark:text-emerald-300 font-semibold hover:underline cursor-pointer"
                                        >
                                          {lang === 'hi' ? 'रिस्टोर करें' : 'Restore'}
                                        </button>
                                      </div>
                                    )}
                                    {renderMessageContent(m)}
                                  </div>
                                  {!fromFirst && avatarEl}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Calls list */}
      {subTab === 'calls' && (
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
          {filteredCalls.length === 0 ? (
            <div className="p-6 text-xs text-[#5B6270]">
              {loading
                ? lang === 'hi' ? 'लोड हो रहा है...' : 'Loading...'
                : lang === 'hi' ? 'कोई कॉल इतिहास नहीं मिला।' : 'No call history found.'}
            </div>
          ) : (
            filteredCalls.map((c) => {
              const checked = selectedCallIds.has(c.id);
              return (
                <div
                  key={c.id}
                  className={`p-4 flex flex-wrap items-center justify-between gap-3 text-xs transition-colors ${
                    checked ? 'bg-red-50/60 dark:bg-red-950/20' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        setSelectedCallIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(c.id)) next.delete(c.id);
                          else next.add(c.id);
                          return next;
                        });
                      }}
                      className="w-4 h-4 accent-[#1E3A5F] shrink-0 cursor-pointer"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate text-[#181B20] dark:text-white">
                        {c.callerName || 'Caller'} → {c.calleeName || c.roomId}
                      </div>
                      <div className="text-[#78808E] mt-0.5">
                        {c.callType} · {c.status} · {formatDate(c.createdAt)} {formatTime(c.createdAt)}
                        {typeof c.durationSec === 'number' && c.durationSec > 0 ? ` · ${c.durationSec}s` : ''}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingDelete({
                        kind: 'calls',
                        ids: [c.id],
                        label: `${c.callerName || 'Caller'} → ${c.calleeName || c.roomId}`,
                      })
                    }
                    className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                    title={lang === 'hi' ? 'हटाएं' : 'Delete'}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Conversations list */}
      {subTab === 'chats' && (
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
          {filteredConvs.length === 0 ? (
            <div className="p-6 text-xs text-[#5B6270]">
              {loading
                ? lang === 'hi' ? 'लोड हो रहा है...' : 'Loading...'
                : lang === 'hi' ? 'कोई चैट इतिहास नहीं मिला।' : 'No chat history found.'}
            </div>
          ) : (
            filteredConvs.map((c) => {
              const checked = selectedConvIds.has(c.id);
              const clearedCount = Array.isArray(c.deletedBy) ? c.deletedBy.length : 0;
              return (
                <div
                  key={c.id}
                  className={`p-4 flex flex-wrap items-center justify-between gap-3 text-xs transition-colors ${
                    checked ? 'bg-red-50/60 dark:bg-red-950/20' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {isSuperAdmin && (
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setSelectedConvIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(c.id)) next.delete(c.id);
                            else next.add(c.id);
                            return next;
                          });
                        }}
                        className="w-4 h-4 accent-[#1E3A5F] shrink-0 cursor-pointer"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold truncate text-[#181B20] dark:text-white flex flex-wrap items-center gap-2">
                        <span>{c.title || (c.type === 'group' ? 'Group Chat' : 'Direct Chat')}</span>
                        <span className="text-[11px] font-normal text-[#78808E]">
                          ({c.type} · {c.participantIds?.length || 0} {lang === 'hi' ? 'सदस्य' : 'members'})
                        </span>
                        {isSuperAdmin && (c.isDeleted || clearedCount > 0) && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">
                            {c.isDeleted ? 'Deleted' : `Cleared (${clearedCount})`}
                          </span>
                        )}
                      </div>
                      <div className="text-[#78808E] truncate mt-0.5">
                        {c.lastSenderName ? `${c.lastSenderName}: ` : ''}
                        {c.lastMessageText || '—'} · {formatDate(c.lastMessageAt || c.updatedAt)} {formatTime(c.lastMessageAt || c.updatedAt)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openInspectMessages(c)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[#1E3A5F] dark:text-[#C59D5F] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      {lang === 'hi' ? 'संदेश देखें' : 'Messages'}
                    </button>
                    {isSuperAdmin && (c.isDeleted || clearedCount > 0) && (
                      <button
                        type="button"
                        onClick={() => handleRestoreConversation(c)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {lang === 'hi' ? 'रिकवर' : 'Restore'}
                      </button>
                    )}
                    {isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingDelete({
                            kind: 'chats',
                            ids: [c.id],
                            label: `"${c.title || c.id}"`,
                          })
                        }
                        className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        title={lang === 'hi' ? 'स्थायी हटाएं' : 'Delete permanently'}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Inspect Messages Modal */}
      {inspectConv && (
        <div
          className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setInspectConv(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#EFECE6] dark:border-[#262B32] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-[#181B20] dark:text-white truncate">
                  {inspectConv.title || 'Chat Messages'}
                </h3>
                <p className="text-[11px] text-[#78808E]">
                  {inspectMessages.length} {lang === 'hi' ? 'संदेश' : 'message(s)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectConv(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isSuperAdmin && inspectMessages.length > 0 && (
              <div className="px-5 py-2 border-b border-[#EFECE6] dark:border-[#262B32] bg-[#F8F9FA] dark:bg-[#121417] flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-2 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allMsgsSelected}
                    onChange={() => {
                      setSelectedMsgIds((prev) => {
                        const next = new Set(prev);
                        if (allMsgsSelected) inspectMessages.forEach((m) => next.delete(m.id));
                        else inspectMessages.forEach((m) => next.add(m.id));
                        return next;
                      });
                    }}
                    className="w-4 h-4 accent-[#1E3A5F]"
                  />
                  <span>{lang === 'hi' ? 'सभी संदेश चुनें' : 'Select All Messages'}</span>
                </label>
                <div className="flex items-center gap-2">
                  {selectedVisibleMsgIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingDelete({
                          kind: 'messages',
                          convId: inspectConv.id,
                          ids: selectedVisibleMsgIds,
                          label:
                            lang === 'hi'
                              ? `${selectedVisibleMsgIds.length} चयनित संदेश`
                              : `${selectedVisibleMsgIds.length} selected message(s)`,
                        })
                      }
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {lang === 'hi'
                        ? `चयनित हटाएं (${selectedVisibleMsgIds.length})`
                        : `Delete (${selectedVisibleMsgIds.length})`}
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto divide-y divide-[#EFECE6] dark:divide-[#262B32]">
              {loadingMessages ? (
                <div className="p-6 text-xs text-[#78808E]">{lang === 'hi' ? 'संदेश लोड हो रहे हैं...' : 'Loading messages...'}</div>
              ) : inspectMessages.length === 0 ? (
                <div className="p-6 text-xs text-[#78808E]">{lang === 'hi' ? 'इस चैट में कोई संदेश नहीं।' : 'No messages in this conversation.'}</div>
              ) : (
                inspectMessages.map((m) => {
                  const checked = selectedMsgIds.has(m.id);
                  const senderProfile = profileByUid.get(m.senderId);
                  const displayName = senderProfile?.fullName || m.senderName || 'Member';
                  const displayCode = senderProfile?.memberCode || m.senderId;
                  return (
                    <div
                      key={m.id}
                      className={`px-5 py-3 flex items-start justify-between gap-3 text-xs ${
                        checked ? 'bg-red-50/60 dark:bg-red-950/20' : ''
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        {isSuperAdmin && (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setSelectedMsgIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(m.id)) next.delete(m.id);
                                else next.add(m.id);
                                return next;
                              });
                            }}
                            className="w-4 h-4 mt-0.5 accent-[#1E3A5F] shrink-0 cursor-pointer"
                          />
                        )}
                        <UserAvatar
                          name={displayName}
                          avatarUrl={senderProfile?.avatarUrl}
                          size="xs"
                          onClick={
                            senderProfile?.avatarUrl
                              ? () =>
                                  setPreviewAsset({
                                    url: senderProfile.avatarUrl!,
                                    name: `${displayName} (${displayCode})`,
                                    kind: 'image',
                                  })
                              : undefined
                          }
                          className="shrink-0 mt-0.5"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-[#181B20] dark:text-white flex flex-wrap items-center gap-1.5">
                            <span>{displayName}</span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#121417] font-mono text-[10px] font-normal text-[#5B6270] dark:text-slate-300">
                              ID: {displayCode}
                            </span>
                            <span className="font-normal text-[#78808E]">
                              · {formatDate(m.createdAt)} {formatTime(m.createdAt)}
                            </span>
                            {(m.isDeleted || m.unsent) && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">
                                {m.unsent ? 'Unsent' : 'Deleted'}
                              </span>
                            )}
                            {isSuperAdmin && (m.isDeleted || m.unsent) && (
                              <button
                                type="button"
                                onClick={() => handleRestoreMessage(inspectConv.id, m)}
                                className="text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                              >
                                {lang === 'hi' ? 'रिस्टोर' : 'Restore'}
                              </button>
                            )}
                          </div>
                          {renderMessageContent(m)}
                        </div>
                      </div>
                      {isSuperAdmin && (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingDelete({
                              kind: 'messages',
                              convId: inspectConv.id,
                              ids: [m.id],
                              label: lang === 'hi' ? 'यह संदेश' : 'this message',
                            })
                          }
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                          title={lang === 'hi' ? 'स्थायी हटाएं' : 'Delete permanently'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      <MediaPreviewModal
        asset={previewAsset}
        lang={lang}
        onClose={() => setPreviewAsset(null)}
      />

      {/* Confirmation Modal */}
      {pendingDelete && (
        <div
          className="fixed inset-0 z-[95] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !busy && setPendingDelete(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-[#181B20] dark:text-white flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-red-600" />
              {lang === 'hi' ? 'स्थायी रूप से हटाएं?' : 'Permanently Delete?'}
            </h3>
            <p className="text-xs text-[#5B6270] dark:text-slate-300 leading-relaxed">
              {lang === 'hi'
                ? `क्या आप वाकई ${pendingDelete.label} को डेटाबेस से स्थायी रूप से हटाना चाहते हैं? यह क्रिया वापस नहीं ली जा सकती।`
                : `Permanently delete ${pendingDelete.label} from the database? This action cannot be undone.`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPendingDelete(null)}
                className="px-3.5 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={executePendingDelete}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy
                  ? lang === 'hi' ? 'हटाया जा रहा है...' : 'Deleting...'
                  : lang === 'hi' ? 'हाँ, स्थायी हटाएं' : 'Yes, Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
