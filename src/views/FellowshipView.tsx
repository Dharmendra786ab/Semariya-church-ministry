import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Calendar,
  Check,
  Clock,
  Copy,
  Flag,
  Link2,
  LogOut,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { makeId, softDeleteToRecycleBin } from '../lib/utils';
import { broadcastNotificationWithPush, sendBackgroundPushEvent } from '../lib/backgroundPush';
import { getPresenceInfo } from '../lib/presence';
import { useApp } from '../components/AppContext';
import { UserAvatar } from '../components/UserAvatar';
import { MemberProfileModal } from '../components/MemberProfileModal';
import type { FellowshipGroup, FriendRequest, Meeting, PublicProfile } from '../types/models';

export const FellowshipView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    isPastorOrAdmin,
    isAdmin,
    lang,
    notify,
    setActiveTab,
    setPendingOpenConvId,
    startCall,
    onlineUsers,
    lastSeenMap,
    blockedAnyUids,
  } = useApp();
  const [subTab, setSubTab] = useState<'friends' | 'groups' | 'meetings'>('friends');
  const [friendFilter, setFriendFilter] = useState<'all' | 'mitra' | 'incoming' | 'sent'>('all');
  const [searchText, setSearchText] = useState('');
  const [directory, setDirectory] = useState<PublicProfile[]>([]);
  const [friendReqs, setFriendReqs] = useState<FriendRequest[]>([]);
  const [groups, setGroups] = useState<FellowshipGroup[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyUid, setBusyUid] = useState<string | null>(null);

  // New group
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');

  // New meeting
  const [meetTitle, setMeetTitle] = useState('');
  const [meetDesc, setMeetDesc] = useState('');
  const [meetDate, setMeetDate] = useState(new Date().toISOString().slice(0, 10));
  const [meetTime, setMeetTime] = useState('19:00');

  // Long-press multi-selection on User IDs
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(new Set());
  const [groupChatModalOpen, setGroupChatModalOpen] = useState(false);
  const [groupChatTitle, setGroupChatTitle] = useState('');
  const [creatingGroupChat, setCreatingGroupChat] = useState(false);
  const [joinedGroupIds, setJoinedGroupIds] = useState<Set<string>>(new Set());
  const [manageGroup, setManageGroup] = useState<FellowshipGroup | null>(null);
  const [manageGroupMembers, setManageGroupMembers] = useState<{ uid: string; fullName: string; role: string }[]>([]);
  const [manageGroupSearch, setManageGroupSearch] = useState('');
  const [manageGroupBusyUid, setManageGroupBusyUid] = useState<string | null>(null);
  const [reportUser, setReportUser] = useState<PublicProfile | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reportingBusy, setReportingBusy] = useState(false);
  const [profileModalTarget, setProfileModalTarget] = useState<PublicProfile | null>(null);

  const longPressTimerRef = useRef<number | null>(null);
  const longPressAtRef = useRef<number>(0);
  const touchOriginRef = useRef<{ x: number; y: number } | null>(null);

  const isLongPressSuppressed = useCallback(() => {
    return Date.now() - longPressAtRef.current < 900;
  }, []);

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
      if (dx * dx + dy * dy > 196) clearLongPress();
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

  useEffect(() => () => clearLongPress(), [clearLongPress]);

  const loadAll = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    let hadError = false;
    try {
      const pSnap = await getDocs(
        query(collection(db, 'publicProfiles'), where('status', '!=', 'deleted'), limit(500)),
      );
      const list = pSnap.docs
        .map((d) => {
          const data = d.data() as Partial<PublicProfile>;
          return { ...(data as PublicProfile), uid: data.uid || d.id };
        })
        .filter((p) => p.uid !== firebaseUser.uid)
        .sort((a, b) => (a.fullName || '').localeCompare(b.fullName || ''));
      setDirectory(list);
    } catch (err) {
      console.error('Fellowship directory error:', err);
      hadError = true;
    }

    try {
      const [sentSnap, recvSnap] = await Promise.all([
        getDocs(query(collection(db, 'friendRequests'), where('senderId', '==', firebaseUser.uid), limit(300))),
        getDocs(query(collection(db, 'friendRequests'), where('receiverId', '==', firebaseUser.uid), limit(300))),
      ]);
      const map = new Map<string, FriendRequest>();
      sentSnap.docs.forEach((d) => map.set(d.id, { id: d.id, ...(d.data() as Omit<FriendRequest, 'id'>) }));
      recvSnap.docs.forEach((d) => map.set(d.id, { id: d.id, ...(d.data() as Omit<FriendRequest, 'id'>) }));
      setFriendReqs(Array.from(map.values()));
    } catch (err) {
      console.error('Friend requests load error:', err);
      hadError = true;
    }

    try {
      const gSnap = await getDocs(query(collection(db, 'groups'), where('isDeleted', '==', false), limit(50)));
      const loadedGroups = gSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FellowshipGroup, 'id'>) }));
      setGroups(loadedGroups);
      const joined = new Set<string>();
      await Promise.all(
        loadedGroups.map(async (g) => {
          const mSnap = await getDoc(doc(db, 'groups', g.id, 'members', firebaseUser.uid)).catch(() => null);
          if (mSnap && mSnap.exists()) joined.add(g.id);
        }),
      );
      setJoinedGroupIds(joined);
    } catch (err) {
      console.error('Groups load error:', err);
      hadError = true;
    }

    try {
      const mSnap = await getDocs(query(collection(db, 'meetings'), where('isDeleted', '==', false), limit(50)));
      setMeetings(
        mSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Meeting, 'id'>) }))
          .sort((a, b) => `${a.scheduledDate}${a.scheduledTime}`.localeCompare(`${b.scheduledDate}${b.scheduledTime}`)),
      );
    } catch (err) {
      console.error('Meetings load error:', err);
      hadError = true;
    } finally {
      setLoading(false);
    }

    if (hadError) {
      notify(
        lang === 'hi' ? 'कुछ संगति विवरण लोड करने में समस्या आई।' : 'Some fellowship details could not be loaded.',
        'error',
      );
    }
  }, [firebaseUser, lang, notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Live updates for public directory + incoming/sent friend requests so all users & requests appear in real time
  useEffect(() => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const sentMap = new Map<string, FriendRequest>();
    const recvMap = new Map<string, FriendRequest>();

    const syncReqs = () => {
      const merged = new Map<string, FriendRequest>();
      sentMap.forEach((v, k) => merged.set(k, v));
      recvMap.forEach((v, k) => merged.set(k, v));
      setFriendReqs(Array.from(merged.values()));
    };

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
        setDirectory(list);
      },
      () => {},
    );

    const unsubSent = onSnapshot(
      query(collection(db, 'friendRequests'), where('senderId', '==', uid), limit(300)),
      (snap) => {
        sentMap.clear();
        snap.docs.forEach((d) => sentMap.set(d.id, { id: d.id, ...(d.data() as Omit<FriendRequest, 'id'>) }));
        syncReqs();
      },
      () => {},
    );

    const unsubRecv = onSnapshot(
      query(collection(db, 'friendRequests'), where('receiverId', '==', uid), limit(300)),
      (snap) => {
        recvMap.clear();
        snap.docs.forEach((d) => recvMap.set(d.id, { id: d.id, ...(d.data() as Omit<FriendRequest, 'id'>) }));
        syncReqs();
      },
      () => {},
    );

    return () => {
      unsubProfiles();
      unsubSent();
      unsubRecv();
    };
  }, [firebaseUser]);

  const sendFriendRequest = async (target: PublicProfile) => {
    if (!firebaseUser || !profile || busyUid) return;
    setBusyUid(target.uid);
    try {
      const now = new Date().toISOString();
      await addDoc(collection(db, 'friendRequests'), {
        senderId: firebaseUser.uid,
        receiverId: target.uid,
        senderName: (profile.fullName || 'Member').slice(0, 120),
        receiverName: (target.fullName || 'Member').slice(0, 120),
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });
      sendBackgroundPushEvent({
        kind: 'friend_request',
        audience: 'users',
        targetUids: [target.uid],
        excludeUid: firebaseUser.uid,
        title: lang === 'hi' ? 'नया मित्र अनुरोध — सेमरिया चर्च' : 'New Mitra Request — Semariya Church',
        body:
          lang === 'hi'
            ? `${profile.fullName} ने आपको मित्र अनुरोध भेजा है।`
            : `${profile.fullName} sent you a Mitra request.`,
        fromUid: firebaseUser.uid,
        fromName: profile.fullName,
      });
      notify(lang === 'hi' ? 'मित्र अनुरोध भेजा गया।' : 'Friend request sent.', 'success');
    } catch (err) {
      console.error('Friend request error:', err);
      notify(lang === 'hi' ? 'मित्र अनुरोध भेजा नहीं जा सका।' : 'Could not send friend request.', 'error');
    } finally {
      setBusyUid(null);
    }
  };

  const cancelFriendRequest = async (req: FriendRequest) => {
    if (!firebaseUser || busyUid) return;
    setBusyUid(req.receiverId);
    try {
      await deleteDoc(doc(db, 'friendRequests', req.id));
      notify(lang === 'hi' ? 'मित्र अनुरोध रद्द कर दिया गया।' : 'Friend request cancelled.', 'success');
    } catch (err) {
      console.error('Cancel friend request error:', err);
      notify(lang === 'hi' ? 'अनुरोध रद्द नहीं हो सका।' : 'Could not cancel request.', 'error');
    } finally {
      setBusyUid(null);
    }
  };

  const respondFriendRequest = async (req: FriendRequest, status: 'accepted' | 'rejected') => {
    if (busyUid) return;
    setBusyUid(req.senderId);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'friendRequests', req.id), { status, updatedAt: now });
      if (status === 'accepted' && firebaseUser) {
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
          excludeUid: firebaseUser.uid,
          title: lang === 'hi' ? 'मित्र अनुरोध स्वीकार हुआ — सेमरिया चर्च' : 'Mitra Request Accepted — Semariya Church',
          body:
            lang === 'hi'
              ? `${myName} ने आपका मित्र अनुरोध स्वीकार कर लिया है! अब आप चैट व कॉल कर सकते हैं।`
              : `${myName} accepted your Mitra request! You can now chat and call.`,
          fromUid: firebaseUser.uid,
          fromName: myName,
        });
      }
      notify(
        status === 'accepted'
          ? lang === 'hi' ? 'मित्र अनुरोध स्वीकार किया गया।' : 'Friend request accepted.'
          : lang === 'hi' ? 'अनुरोध अस्वीकार किया गया।' : 'Request declined.',
        'success',
      );
    } catch (err) {
      console.error('Respond friend request error:', err);
      notify(lang === 'hi' ? 'अनुरोध अपडेट नहीं हो सका।' : 'Could not update friend request.', 'error');
    } finally {
      setBusyUid(null);
    }
  };

  const openChatWithMember = (targetUid: string) => {
    if (!firebaseUser) return;
    const convId = [firebaseUser.uid, targetUid].sort().join('_').slice(0, 120);
    setPendingOpenConvId(convId);
    setActiveTab('chat');
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !profile || !groupName.trim()) return;
    try {
      const now = new Date().toISOString();
      const gRef = await addDoc(collection(db, 'groups'), {
        name: groupName.trim().slice(0, 120),
        description: groupDesc.trim().slice(0, 600),
        creatorId: firebaseUser.uid,
        memberCount: 1,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'groups', gRef.id, 'members', firebaseUser.uid), {
        uid: firebaseUser.uid,
        fullName: profile.fullName,
        role: 'owner',
        joinedAt: now,
      });
      await setDoc(doc(db, 'conversations', `grp_${gRef.id}`), {
        type: 'group',
        title: groupName.trim().slice(0, 120),
        groupId: gRef.id,
        creatorId: firebaseUser.uid,
        adminIds: [firebaseUser.uid],
        adminOnlyMessaging: true,
        participantIds: [firebaseUser.uid],
        lastMessageText: '',
        lastMessageAt: now,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      });
      setGroupName('');
      setGroupDesc('');
      notify(lang === 'hi' ? 'समूह बनाया गया।' : 'Group created.', 'success');
      await loadAll();
    } catch (err) {
      console.error('Create group error:', err);
      notify(lang === 'hi' ? 'समूह नहीं बनाया जा सका।' : 'Could not create group.', 'error');
    }
  };

  const openManageFellowshipGroup = async (g: FellowshipGroup) => {
    setManageGroup(g);
    setManageGroupSearch('');
    try {
      const mSnap = await getDocs(query(collection(db, 'groups', g.id, 'members'), limit(200)));
      const loaded = mSnap.docs.map((d) => {
        const data = d.data() as { uid?: string; fullName?: string; role?: string };
        return {
          uid: data.uid || d.id,
          fullName: data.fullName || 'Member',
          role: data.role || 'member',
        };
      });
      setManageGroupMembers(loaded);
    } catch {
      setManageGroupMembers([]);
    }
  };

  const handleAdminAddFellowshipMember = async (g: FellowshipGroup, target: PublicProfile) => {
    if (!firebaseUser || manageGroupBusyUid) return;
    if (!isAdmin && g.creatorId !== firebaseUser.uid) {
      notify(lang === 'hi' ? 'केवल ग्रुप एडमिन ही सदस्य जोड़ सकते हैं।' : 'Only group admins can add members.', 'error');
      return;
    }
    setManageGroupBusyUid(target.uid);
    try {
      const now = new Date().toISOString();
      await setDoc(doc(db, 'groups', g.id, 'members', target.uid), {
        uid: target.uid,
        fullName: target.fullName.slice(0, 120),
        role: 'member',
        joinedAt: now,
      });
      await updateDoc(doc(db, 'groups', g.id), { memberCount: increment(1), updatedAt: now }).catch(() => {});
      await updateDoc(doc(db, 'conversations', `grp_${g.id}`), {
        participantIds: arrayUnion(target.uid),
        updatedAt: now,
      }).catch(() => {});
      setManageGroupMembers((prev) => [
        ...prev.filter((m) => m.uid !== target.uid),
        { uid: target.uid, fullName: target.fullName, role: 'member' },
      ]);
      setGroups((prev) =>
        prev.map((item) => (item.id === g.id ? { ...item, memberCount: item.memberCount + 1 } : item)),
      );
      notify(
        lang === 'hi' ? `${target.fullName} को समूह में जोड़ा गया।` : `Added ${target.fullName} to "${g.name}".`,
        'success',
      );
    } catch (err) {
      console.error('Admin add fellowship member error:', err);
      notify(lang === 'hi' ? 'सदस्य जोड़ा नहीं जा सका।' : 'Could not add member.', 'error');
    } finally {
      setManageGroupBusyUid(null);
    }
  };

  const handleAdminRemoveFellowshipMember = async (g: FellowshipGroup, targetUid: string) => {
    if (!firebaseUser || manageGroupBusyUid) return;
    if (!isAdmin && g.creatorId !== firebaseUser.uid) {
      notify(lang === 'hi' ? 'केवल ग्रुप एडमिन ही सदस्य हटा सकते हैं।' : 'Only group admins can remove members.', 'error');
      return;
    }
    if (targetUid === g.creatorId) return;
    setManageGroupBusyUid(targetUid);
    try {
      const now = new Date().toISOString();
      await deleteDoc(doc(db, 'groups', g.id, 'members', targetUid));
      await updateDoc(doc(db, 'groups', g.id), { memberCount: increment(-1), updatedAt: now }).catch(() => {});
      await updateDoc(doc(db, 'conversations', `grp_${g.id}`), {
        participantIds: arrayRemove(targetUid),
        adminIds: arrayRemove(targetUid),
        updatedAt: now,
      }).catch(() => {});
      setManageGroupMembers((prev) => prev.filter((m) => m.uid !== targetUid));
      setGroups((prev) =>
        prev.map((item) => (item.id === g.id ? { ...item, memberCount: Math.max(0, item.memberCount - 1) } : item)),
      );
      notify(lang === 'hi' ? 'सदस्य को समूह से हटाया गया।' : 'Member removed from group.', 'success');
    } catch (err) {
      console.error('Admin remove fellowship member error:', err);
      notify(lang === 'hi' ? 'सदस्य हटाया नहीं जा सका।' : 'Could not remove member.', 'error');
    } finally {
      setManageGroupBusyUid(null);
    }
  };

  const handleExitGroup = async (g: FellowshipGroup) => {
    if (!firebaseUser) return;
    try {
      const now = new Date().toISOString();
      await deleteDoc(doc(db, 'groups', g.id, 'members', firebaseUser.uid));
      await updateDoc(doc(db, 'groups', g.id), { memberCount: increment(-1), updatedAt: now }).catch(() => {});
      const convRef = doc(db, 'conversations', `grp_${g.id}`);
      const convSnap = await getDoc(convRef).catch(() => null);
      if (convSnap && convSnap.exists()) {
        const parts = ((convSnap.data() as { participantIds?: string[] }).participantIds || []).filter(
          (id) => id !== firebaseUser.uid,
        );
        if (parts.length === 0) {
          await updateDoc(convRef, { isDeleted: true, updatedAt: now }).catch(() => {});
        } else {
          await updateDoc(convRef, { participantIds: parts, updatedAt: now }).catch(() => {});
        }
      }
      setJoinedGroupIds((prev) => {
        const next = new Set(prev);
        next.delete(g.id);
        return next;
      });
      notify(lang === 'hi' ? `आप "${g.name}" समूह से बाहर निकल गए।` : `Exited "${g.name}".`, 'success');
      await loadAll();
    } catch (err) {
      console.error('Exit group error:', err);
      notify(lang === 'hi' ? 'समूह से बाहर निकलने में त्रुटि हुई।' : 'Could not exit group.', 'error');
    }
  };

  const handleDeleteGroup = async (g: FellowshipGroup) => {
    if (!firebaseUser || !profile) return;
    try {
      const now = new Date().toISOString();
      await softDeleteToRecycleBin({
        collectionName: 'groups',
        docId: g.id,
        title: `Group: ${g.name}`,
        deletedBy: firebaseUser.uid,
        deletedByName: profile.fullName,
      });
      await updateDoc(doc(db, 'conversations', `grp_${g.id}`), {
        isDeleted: true,
        updatedAt: now,
      }).catch(() => {});
      notify(lang === 'hi' ? `"${g.name}" समूह हटाया गया।` : `"${g.name}" deleted.`, 'success');
      await loadAll();
    } catch (err) {
      console.error('Group delete error:', err);
      notify(lang === 'hi' ? 'समूह हटाया नहीं जा सका।' : 'Could not delete group.', 'error');
    }
  };

  const selectUserOnLongPress = (targetUid: string) => {
    setSelectedUserIds((prev) => {
      if (prev.has(targetUid)) return prev;
      const next = new Set(prev);
      next.add(targetUid);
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

  const handleCreateSelectedGroupChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !profile || creatingGroupChat || selectedUserIds.size < 1) return;
    const selectedArr = Array.from(selectedUserIds);
    const defaultTitle = selectedArr
      .map((id) => profileByUid.get(id)?.fullName || '')
      .filter(Boolean)
      .slice(0, 3)
      .join(', ');
    const title = (groupChatTitle.trim() || defaultTitle || 'Church Group').slice(0, 120);
    const participantIds = Array.from(new Set([firebaseUser.uid, ...selectedArr])).slice(0, 50);
    const now = new Date().toISOString();
    setCreatingGroupChat(true);
    try {
      const created = await addDoc(collection(db, 'conversations'), {
        type: 'group',
        title,
        creatorId: firebaseUser.uid,
        adminIds: [firebaseUser.uid],
        adminOnlyMessaging: true,
        participantIds,
        lastMessageText: lang === 'hi' ? `${profile.fullName} ने ग्रुप बनाया` : `${profile.fullName} created the group`,
        lastMessageAt: now,
        lastSenderId: firebaseUser.uid,
        lastSenderName: profile.fullName.slice(0, 120),
        deletedBy: [],
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      });
      setGroupChatModalOpen(false);
      setGroupChatTitle('');
      setSelectedUserIds(new Set());
      setPendingOpenConvId(created.id);
      setActiveTab('chat');
      notify(lang === 'hi' ? 'नया चैट ग्रुप तैयार है!' : 'Group chat created!', 'success');
    } catch (err) {
      console.error('Create group from Fellowship error:', err);
      notify(lang === 'hi' ? 'ग्रुप बनाने में त्रुटि हुई।' : 'Could not create group chat.', 'error');
    } finally {
      setCreatingGroupChat(false);
    }
  };

  const handleCallSelectedUsers = (callType: 'audio' | 'video') => {
    if (!firebaseUser || !profile) return;
    const valid = Array.from(selectedUserIds).filter(
      (id) => !blockedAnyUids.has(id) && (isPastorOrAdmin || getMemberReqState(id).state === 'accepted'),
    );
    if (valid.length === 0) {
      notify(
        lang === 'hi'
          ? 'कॉल करने के लिए कम से कम 1 स्वीकृत (अनब्लॉक्ड) मित्र चुनें।'
          : 'Select at least 1 unblocked accepted Mitra friend to call.',
        'error',
      );
      return;
    }
    const roomId = makeId('call');
    if (valid.length === 1) {
      const targetUid = valid[0];
      const title = profileByUid.get(targetUid)?.fullName || 'Mitra Call';
      startCall({ roomId, title, callType, targetUid, isOutgoing: true });
    } else {
      const names = valid.map((id) => profileByUid.get(id)?.fullName || '').filter(Boolean);
      const title = `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}` || 'Group Call';
      startCall({
        roomId,
        title,
        callType: callType === 'video' ? 'group_video' : 'group_audio',
        targetUids: valid,
        isOutgoing: true,
      });
    }
    setSelectedUserIds(new Set());
  };

  const submitUserReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !reportUser || reportingBusy) return;
    const reason = (reportReason.trim() || `Reported user ${reportUser.fullName}`).slice(0, 950);
    setReportingBusy(true);
    try {
      await addDoc(collection(db, 'reports'), {
        reporterId: firebaseUser.uid,
        targetType: 'user',
        targetId: reportUser.uid.slice(0, 128),
        reason,
        status: 'open',
        createdAt: new Date().toISOString(),
      });
      setReportUser(null);
      setReportReason('');
      setSelectedUserIds(new Set());
      notify(lang === 'hi' ? 'सुरक्षा रिपोर्ट सुपर एडमिन को भेजी गई।' : 'Safety report sent to Super Admin.', 'success');
    } catch (err) {
      console.error('Report user error:', err);
      notify(lang === 'hi' ? 'रिपोर्ट भेजी नहीं जा सकी।' : 'Could not send report.', 'error');
    } finally {
      setReportingBusy(false);
    }
  };

  const handleCreateMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !profile || !isPastorOrAdmin || !meetTitle.trim()) {
      if (!isPastorOrAdmin) {
        notify(
          lang === 'hi'
            ? 'मीटिंग और कॉल लिंक केवल Admin या Pastor बना सकते हैं।'
            : 'Only Admin or Pastor can create meetings.',
          'error',
        );
      }
      return;
    }
    try {
      const now = new Date().toISOString();
      const roomCode = makeId('meet');
      const createdMeeting = await addDoc(collection(db, 'meetings'), {
        title: meetTitle.trim().slice(0, 160),
        description: meetDesc.trim().slice(0, 1000),
        scheduledDate: meetDate,
        scheduledTime: meetTime,
        hostId: firebaseUser.uid,
        hostName: profile.fullName,
        roomCode,
        status: 'scheduled',
        recordingAllowed: false,
        maxParticipants: 100,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      });
      if (isPastorOrAdmin) {
        const createdNotif = await addDoc(collection(db, 'notifications'), {
          title: `${lang === 'hi' ? 'ऑनलाइन मीटिंग' : 'Meeting'}: ${meetTitle.trim()}`.slice(0, 160),
          message: `${meetDate} · ${meetTime} — ${meetDesc.trim() || 'Join online via Semariya Church Ministry.'}`.slice(0, 1000),
          fullDetails: [
            meetTitle.trim(),
            `${meetDate} · ${meetTime}`,
            `${lang === 'hi' ? 'होस्ट' : 'Host'}: ${profile.fullName}`,
            meetDesc.trim(),
          ]
            .filter(Boolean)
            .join('\n')
            .slice(0, 4000),
          metaPrimary: `${meetDate} · ${meetTime}`.slice(0, 240),
          metaSecondary: `${profile.fullName} · Room: ${roomCode}`.slice(0, 300),
          category: 'meeting',
          sourceType: 'meeting',
          sourceId: createdMeeting.id,
          targetUserId: 'all',
          isPrivate: false,
          authorId: firebaseUser.uid,
          authorName: profile.fullName.slice(0, 120),
          readBy: [],
          dismissedBy: [],
          isDeleted: false,
          createdAt: now,
        }).catch(() => null);
        broadcastNotificationWithPush({
          title: `New Meeting: ${meetTitle.trim()}`,
          body: `${lang === 'hi' ? 'ऑनलाइन मीटिंग' : 'Meeting'}: ${meetTitle.trim()} (${meetDate} · ${meetTime})`.slice(0, 180),
          category: 'meeting',
          excludeUid: firebaseUser.uid,
          notifId: createdNotif?.id,
        });
      }
      setMeetTitle('');
      setMeetDesc('');
      notify(lang === 'hi' ? 'मीटिंग निर्धारित की गई।' : 'Meeting scheduled.', 'success');
      await loadAll();
    } catch (err) {
      console.error('Create meeting error:', err);
      notify(lang === 'hi' ? 'मीटिंग बनाई नहीं जा सकी।' : 'Could not schedule meeting.', 'error');
    }
  };

  // Pick the most meaningful latest friendRequest per member (accepted > pending incoming > pending sent > rejected)
  const getMemberReqState = (memberUid: string) => {
    const related = friendReqs.filter((r) => r.senderId === memberUid || r.receiverId === memberUid);
    const accepted = related.find((r) => r.status === 'accepted');
    if (accepted) return { state: 'accepted' as const, req: accepted };
    const incoming = related.find((r) => r.status === 'pending' && r.receiverId === firebaseUser?.uid);
    if (incoming) return { state: 'incoming' as const, req: incoming };
    const sent = related.find((r) => r.status === 'pending' && r.senderId === firebaseUser?.uid);
    if (sent) return { state: 'sent' as const, req: sent };
    return { state: 'none' as const, req: undefined };
  };

  const pendingIncoming = friendReqs.filter((r) => r.receiverId === firebaseUser?.uid && r.status === 'pending');
  const pendingSent = friendReqs.filter((r) => r.senderId === firebaseUser?.uid && r.status === 'pending');
  const acceptedCount = directory.filter((p) => getMemberReqState(p.uid).state === 'accepted').length;

  const filteredDirectory = directory
    .filter((p) => {
      const st = getMemberReqState(p.uid).state;
      if (friendFilter === 'mitra' && st !== 'accepted') return false;
      if (friendFilter === 'incoming' && st !== 'incoming') return false;
      if (friendFilter === 'sent' && st !== 'sent') return false;

      const q = searchText.trim().toLowerCase();
      if (!q) return true;
      return (
        (p.fullName || '').toLowerCase().includes(q) ||
        (p.memberCode || '').toLowerCase().includes(q) ||
        (p.role || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const rank = (uidVal: string) => {
        const st = getMemberReqState(uidVal).state;
        if (st === 'incoming') return 0;
        if (st === 'accepted') return 1;
        if (st === 'sent') return 2;
        return 3;
      };
      const rDiff = rank(a.uid) - rank(b.uid);
      if (rDiff !== 0) return rDiff;
      return (a.fullName || '').localeCompare(b.fullName || '');
    });

  const onlineSet = new Set(onlineUsers.map((u) => u.uid));
  const profileByUid = new Map<string, PublicProfile>(directory.map((p) => [p.uid, p]));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#181B20] dark:text-white">
            {lang === 'hi' ? 'मित्र समूह एवं मीटिंग्स' : 'Mitra Samuh & Meetings'}
          </h1>
          <p className="text-sm text-[#5B6270] dark:text-slate-400 mt-1">
            {lang === 'hi'
              ? 'मित्र खोजें, समूह बनाएं और लाइव वीडियो/ऑडियो मीटिंग में जुड़ें।'
              : 'Find members by name or User ID, join groups, and host live WebRTC meetings.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#191C20] max-w-full">
            {(['friends', 'groups', 'meetings'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setSubTab(t)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap ${
                  subTab === t ? 'bg-white dark:bg-[#1E3A5F] text-[#181B20] dark:text-white shadow-sm' : 'text-[#5B6270] dark:text-slate-400'
                }`}
              >
                {t === 'friends'
                  ? lang === 'hi' ? 'मित्र' : 'Friends'
                  : t === 'groups'
                  ? lang === 'hi' ? 'समूह' : 'Groups'
                  : lang === 'hi' ? 'मीटिंग्स' : 'Meetings'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] text-xs font-medium cursor-pointer disabled:opacity-60"
            title={lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {subTab === 'friends' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-4">
            {/* Search & Quick Filter Chips */}
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                <input
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder={lang === 'hi' ? 'नाम, User ID (SMR-...) या भूमिका से खोजें...' : 'Search by name, User ID (SMR-...) or role...'}
                  className="w-full h-11 pl-10 pr-10 rounded-xl bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
                />
                {searchText && (
                  <button
                    type="button"
                    onClick={() => setSearchText('')}
                    className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {([
                  { id: 'all', label: lang === 'hi' ? `सभी सदस्य (${directory.length})` : `All Users (${directory.length})` },
                  { id: 'mitra', label: lang === 'hi' ? `मेरे मित्र (${acceptedCount})` : `My Friends (${acceptedCount})` },
                  { id: 'incoming', label: lang === 'hi' ? `प्राप्त अनुरोध (${pendingIncoming.length})` : `Incoming (${pendingIncoming.length})` },
                  { id: 'sent', label: lang === 'hi' ? `भेजे गए (${pendingSent.length})` : `Sent (${pendingSent.length})` },
                ] as const).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFriendFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                      friendFilter === f.id
                        ? 'bg-[#1E3A5F] text-white'
                        : 'bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] text-[#5B6270] dark:text-slate-300'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {selectedUserIds.size > 0 && (
              <div className="px-4 py-2.5 rounded-2xl bg-[#075E54] dark:bg-[#1F2C34] text-white flex items-center justify-between gap-2 shadow-sm">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedUserIds(new Set())}
                    className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
                    title={lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                  >
                    <X className="w-4 h-4" />
                  </button>
                  <span className="text-sm font-semibold tabular-nums truncate">
                    {selectedUserIds.size} {lang === 'hi' ? 'चयनित' : 'selected'}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCallSelectedUsers('audio')}
                    className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                    title={lang === 'hi' ? 'ऑडियो कॉल' : 'Audio Call'}
                  >
                    <Phone className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCallSelectedUsers('video')}
                    className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                    title={lang === 'hi' ? 'वीडियो कॉल' : 'Video Call'}
                  >
                    <Video className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setGroupChatModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#00A884] hover:bg-[#008F72] text-white text-xs font-semibold cursor-pointer"
                    title={lang === 'hi' ? 'ग्रुप चैट बनाएं' : 'Create Group Chat'}
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>{lang === 'hi' ? 'ग्रुप बनाएं' : 'Group'}</span>
                  </button>
                  {selectedUserIds.size === 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = profileByUid.get(Array.from(selectedUserIds)[0]);
                        if (target) setReportUser(target);
                      }}
                      className="p-2 rounded-full hover:bg-white/15 text-amber-200 cursor-pointer"
                      title={lang === 'hi' ? 'रिपोर्ट करें' : 'Report User'}
                    >
                      <Flag className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
              {loading && directory.length === 0 ? (
                <div className="p-6 text-sm text-[#5B6270]">
                  {lang === 'hi' ? 'सदस्य लोड हो रहे हैं...' : 'Loading members...'}
                </div>
              ) : filteredDirectory.length === 0 ? (
                <div className="p-6 text-sm text-[#5B6270]">
                  {searchText.trim()
                    ? lang === 'hi'
                      ? `"${searchText}" से मेल खाने वाला कोई सदस्य नहीं मिला।`
                      : `No member matched "${searchText}".`
                    : lang === 'hi'
                      ? 'इस श्रेणी में अभी कोई सदस्य नहीं है।'
                      : 'No members in this filter yet.'}
                </div>
              ) : (
                filteredDirectory.map((member) => {
                  const { state, req } = getMemberReqState(member.uid);
                  const presence = getPresenceInfo(member, onlineSet, lastSeenMap, lang);
                  const isOnline = presence.isOnline;
                  const isBusy = busyUid === member.uid;
                  const isSelected = selectedUserIds.has(member.uid);
                  return (
                    <div
                      key={member.uid}
                      onTouchStart={(e) => startLongPress(() => selectUserOnLongPress(member.uid), e)}
                      onTouchEnd={clearLongPress}
                      onTouchCancel={clearLongPress}
                      onTouchMove={handleTouchMoveLongPress}
                      onMouseDown={(e) => {
                        if (e.button === 0) startLongPress(() => selectUserOnLongPress(member.uid));
                      }}
                      onMouseUp={clearLongPress}
                      onMouseLeave={clearLongPress}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (isLongPressSuppressed()) return;
                        selectUserOnLongPress(member.uid);
                      }}
                      onClick={() => {
                        if (isLongPressSuppressed()) return;
                        if (selectedUserIds.size > 0) {
                          toggleUserSelect(member.uid);
                        }
                      }}
                      className={`p-4 flex flex-wrap items-center justify-between gap-3 select-none [-webkit-touch-callout:none] transition-colors ${
                        isSelected ? 'bg-[#D9FDD3]/70 dark:bg-[#005C4B]/40' : ''
                      } ${selectedUserIds.size > 0 ? 'cursor-pointer' : ''}`}
                    >
                      <div
                        className={`flex items-center gap-3 min-w-0 flex-1 ${isPastorOrAdmin && selectedUserIds.size === 0 ? 'cursor-pointer' : ''}`}
                        onClick={
                          isPastorOrAdmin && selectedUserIds.size === 0
                            ? (e) => {
                                if (isLongPressSuppressed()) return;
                                e.stopPropagation();
                                setProfileModalTarget(member);
                              }
                            : undefined
                        }
                        title={
                          isPastorOrAdmin && selectedUserIds.size === 0
                            ? lang === 'hi'
                              ? 'पूरी प्रोफ़ाइल देखें'
                              : 'View full profile'
                            : undefined
                        }
                      >
                        <div className="relative shrink-0">
                          <UserAvatar name={member.fullName || 'Member'} avatarUrl={member.avatarUrl} size="sm" />
                          {isSelected ? (
                            <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[#00A884] text-white flex items-center justify-center ring-2 ring-white dark:ring-[#191C20]">
                              <Check className="w-3 h-3" />
                            </span>
                          ) : isOnline && !blockedAnyUids.has(member.uid) ? (
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[#25D366] ring-2 ring-white dark:ring-[#191C20]" />
                          ) : null}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#181B20] dark:text-white flex flex-wrap items-center gap-1.5">
                            <span className={`truncate ${isPastorOrAdmin ? 'hover:underline' : ''}`}>{member.fullName || 'Member'}</span>
                            {state === 'accepted' && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                                <UserCheck className="w-3 h-3" /> {lang === 'hi' ? 'मित्र' : 'Mitra'}
                              </span>
                            )}
                            {blockedAnyUids.has(member.uid) && (
                              <span className="inline-flex items-center text-[10px] font-semibold text-rose-600 dark:text-rose-400 shrink-0">
                                {lang === 'hi' ? 'ब्लॉक' : 'Blocked'}
                              </span>
                            )}
                          </div>
                          {!blockedAnyUids.has(member.uid) && presence.label && (
                            <div
                              className={`text-[11px] leading-snug mt-0.5 ${
                                isOnline
                                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                  : 'text-[#667781] dark:text-slate-400'
                              }`}
                            >
                              {presence.label}
                            </div>
                          )}
                          <div className="text-xs text-[#78808E] mt-0.5 font-mono">
                            {member.memberCode || '—'} · {member.role || 'member'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {state === 'accepted' ? (
                          <button
                            type="button"
                            onClick={() => openChatWithMember(member.uid)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            {lang === 'hi' ? 'चैट' : 'Chat'}
                          </button>
                        ) : state === 'incoming' && req ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => respondFriendRequest(req, 'accepted')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              {lang === 'hi' ? 'स्वीकार करें' : 'Accept'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => respondFriendRequest(req, 'rejected')}
                              className="p-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                              title={lang === 'hi' ? 'अस्वीकार करें' : 'Decline'}
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </>
                        ) : state === 'sent' && req ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => cancelFriendRequest(req)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[#5B6270] dark:text-slate-300 hover:text-red-600 hover:border-red-300 text-xs font-medium cursor-pointer disabled:opacity-50"
                            title={lang === 'hi' ? 'अनुरोध रद्द करें' : 'Cancel Request'}
                          >
                            <Clock className="w-3.5 h-3.5" />
                            {lang === 'hi' ? 'प्रतीक्षारत · रद्द करें' : 'Pending · Cancel'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => sendFriendRequest(member)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#1E3A5F] text-[#1E3A5F] dark:border-[#C59D5F] dark:text-[#C59D5F] hover:bg-[#1E3A5F] hover:text-white text-xs font-medium cursor-pointer transition-colors disabled:opacity-50"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            {lang === 'hi' ? 'मित्र अनुरोध भेजें' : 'Add Mitra'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            {/* Incoming Requests */}
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4">
              <h2 className="text-sm font-semibold">
                {lang === 'hi' ? 'प्राप्त मित्र अनुरोध' : 'Incoming Friend Requests'} ({pendingIncoming.length})
              </h2>
              {pendingIncoming.length === 0 ? (
                <p className="text-xs text-[#5B6270]">{lang === 'hi' ? 'कोई नया अनुरोध नहीं।' : 'No pending requests.'}</p>
              ) : (
                <div className="space-y-3">
                  {pendingIncoming.map((req) => {
                    const senderProf = profileByUid.get(req.senderId);
                    return (
                      <div key={req.id} className="flex items-center justify-between gap-2 pb-3 border-b border-[#EFECE6] dark:border-[#262B32] last:border-0 last:pb-0">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar name={senderProf?.fullName || req.senderName} avatarUrl={senderProf?.avatarUrl} size="xs" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">{senderProf?.fullName || req.senderName}</div>
                            {senderProf?.memberCode && (
                              <div className="text-[11px] font-mono text-[#78808E]">{senderProf.memberCode}</div>
                            )}
                          </div>
                        </div>
                        <div className="flex gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busyUid === req.senderId}
                            onClick={() => respondFriendRequest(req, 'accepted')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                            title={lang === 'hi' ? 'स्वीकार करें' : 'Accept'}
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{lang === 'hi' ? 'स्वीकार' : 'Accept'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyUid === req.senderId}
                            onClick={() => respondFriendRequest(req, 'rejected')}
                            className="p-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                            title={lang === 'hi' ? 'अस्वीकार करें' : 'Reject'}
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Sent Requests */}
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4">
              <h2 className="text-sm font-semibold">
                {lang === 'hi' ? 'भेजे गए मित्र अनुरोध' : 'Sent Friend Requests'} ({pendingSent.length})
              </h2>
              {pendingSent.length === 0 ? (
                <p className="text-xs text-[#5B6270]">{lang === 'hi' ? 'अभी कोई अनुरोध प्रतीक्षारत नहीं है।' : 'No pending sent requests.'}</p>
              ) : (
                <div className="space-y-3">
                  {pendingSent.map((req) => {
                    const recvProf = profileByUid.get(req.receiverId);
                    return (
                      <div key={req.id} className="flex items-center justify-between gap-2 pb-3 border-b border-[#EFECE6] dark:border-[#262B32] last:border-0 last:pb-0">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar name={recvProf?.fullName || req.receiverName} avatarUrl={recvProf?.avatarUrl} size="xs" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">{recvProf?.fullName || req.receiverName}</div>
                            {recvProf?.memberCode && (
                              <div className="text-[11px] font-mono text-[#78808E]">{recvProf.memberCode}</div>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busyUid === req.receiverId}
                          onClick={() => cancelFriendRequest(req)}
                          className="px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[11px] text-[#5B6270] hover:text-red-600 hover:border-red-300 cursor-pointer shrink-0 disabled:opacity-50"
                        >
                          {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {subTab === 'groups' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleCreateGroup}
            className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4"
          >
            <h2 className="text-base font-semibold flex items-center gap-2">
              <Plus className="w-4 h-4" />
              {lang === 'hi' ? 'नया समूह बनाएं' : 'Create Fellowship Group'}
            </h2>
            <input
              required
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder={lang === 'hi' ? 'समूह का नाम (उदा. युवा संगति)' : 'Group name (e.g. Youth Fellowship)'}
              className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
            <textarea
              rows={3}
              value={groupDesc}
              onChange={(e) => setGroupDesc(e.target.value)}
              placeholder={lang === 'hi' ? 'समूह का उद्देश्य...' : 'Group description...'}
              className="w-full p-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
            <button
              type="submit"
              className="w-full h-11 rounded-xl bg-[#1E3A5F] text-white text-sm font-medium cursor-pointer"
            >
              {lang === 'hi' ? 'समूह बनाएं' : 'Create Group'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {groups.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 text-sm text-[#5B6270]">
                {lang === 'hi' ? 'अभी कोई समूह नहीं है।' : 'No groups yet.'}
              </div>
            ) : (
              groups.map((g) => {
                const isMember = joinedGroupIds.has(g.id);
                const isGroupAdminOrCreator = Boolean(isAdmin || (firebaseUser && g.creatorId === firebaseUser.uid));
                return (
                  <div
                    key={g.id}
                    className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#181B20] dark:text-white flex items-center gap-2">
                        <Users className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                        <span className="truncate">{g.name}</span>
                      </div>
                      <p className="text-xs text-[#5B6270] dark:text-slate-400 mt-1">{g.description}</p>
                      <div className="text-[11px] text-[#78808E] mt-1 tabular-nums">
                        {g.memberCount} {lang === 'hi' ? 'सदस्य' : 'members'} ·{' '}
                        {lang === 'hi' ? 'केवल एडमिन चैट व सदस्य जोड़/हटा सकते हैं' : 'Admin-only chat & members'}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isGroupAdminOrCreator && (
                        <button
                          type="button"
                          onClick={() => openManageFellowshipGroup(g)}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#00A884] hover:bg-[#008F72] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          title={lang === 'hi' ? 'सदस्य जोड़ें या हटाएं' : 'Add or Delete Members'}
                        >
                          <Shield className="w-3.5 h-3.5" />
                          {lang === 'hi' ? 'सदस्य जोड़ें/हटाएं' : 'Members'}
                        </button>
                      )}
                      {isMember && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleExitGroup(g)}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-medium cursor-pointer whitespace-nowrap"
                            title={lang === 'hi' ? 'समूह से बाहर निकलें' : 'Exit Group'}
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            {lang === 'hi' ? 'एग्ज़िट' : 'Exit'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPendingOpenConvId(`grp_${g.id}`);
                              setActiveTab('chat');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer whitespace-nowrap"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            {lang === 'hi' ? 'चैट' : 'Chat'}
                          </button>
                        </>
                      )}
                      {!isMember && !isGroupAdminOrCreator && (
                        <span className="text-[11px] text-[#78808E] font-medium px-2 py-1">
                          {lang === 'hi' ? 'केवल एडमिन जोड़ सकते हैं' : 'Admin adds members'}
                        </span>
                      )}
                      {isGroupAdminOrCreator && (
                        <button
                          type="button"
                          onClick={() => handleDeleteGroup(g)}
                          className="p-2 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                          title={lang === 'hi' ? 'समूह हटाएं' : 'Delete Group'}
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
        </div>
      )}

      {subTab === 'meetings' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {isPastorOrAdmin ? (
            <form
              onSubmit={handleCreateMeeting}
              className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4"
            >
              <h2 className="text-base font-semibold flex items-center gap-2">
                <Video className="w-4 h-4" />
                {lang === 'hi' ? 'ऑनलाइन मीटिंग बनाएं (एडमिन / पास्टर)' : 'Create Online Meeting (Admin / Pastor)'}
              </h2>
              <input
                required
                value={meetTitle}
                onChange={(e) => setMeetTitle(e.target.value)}
                placeholder={lang === 'hi' ? 'मीटिंग शीर्षक' : 'Meeting title'}
                className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="date"
                  required
                  value={meetDate}
                  onChange={(e) => setMeetDate(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
                />
                <input
                  type="time"
                  required
                  value={meetTime}
                  onChange={(e) => setMeetTime(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
                />
              </div>
              <textarea
                rows={3}
                value={meetDesc}
                onChange={(e) => setMeetDesc(e.target.value)}
                placeholder={lang === 'hi' ? 'मीटिंग विवरण / एजेंडा' : 'Meeting description'}
                className="w-full p-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
              />
              <button
                type="submit"
                className="w-full h-11 rounded-xl bg-[#1E3A5F] text-white text-sm font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'मीटिंग और लिंक बनाएं (100 लोग)' : 'Schedule Meeting & Link (100 Max)'}
              </button>
            </form>
          ) : (
            <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                {lang === 'hi' ? 'मीटिंग लिंक नियम' : 'Meeting Link Access'}
              </div>
              <p className="text-xs text-[#5B6270] dark:text-slate-400 leading-relaxed">
                {lang === 'hi'
                  ? 'ऑनलाइन मीटिंग और वीडियो/वॉइस कॉल लिंक केवल चर्च Admin या Pastor द्वारा बनाए जा सकते हैं। आप दाईं ओर दी गई निर्धारित मीटिंग्स में "जुड़ें" बटन दबाकर शामिल हो सकते हैं।'
                  : 'Online meetings and shareable voice/video meeting links can only be created by Church Admin or Pastor. You can join any scheduled meeting listed here.'}
              </p>
            </div>
          )}

          <div className="lg:col-span-7 space-y-3">
            {meetings.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 text-sm text-[#5B6270]">
                {lang === 'hi' ? 'कोई मीटिंग उपलब्ध नहीं।' : 'No meetings scheduled.'}
              </div>
            ) : (
              meetings.map((m) => (
                <div
                  key={m.id}
                  className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div>
                    <h3 className="text-sm font-semibold text-[#181B20] dark:text-white">{m.title}</h3>
                    <p className="text-xs text-[#5B6270] dark:text-slate-400 mt-1">{m.description}</p>
                    <div className="text-xs text-[#78808E] mt-1.5 flex flex-wrap items-center gap-2">
                      <Calendar className="w-3.5 h-3.5" />
                      <span>{m.scheduledDate} · {m.scheduledTime}</span>
                      <span>·</span>
                      <span>{m.hostName}</span>
                      <span>·</span>
                      <span className="text-[#1E3A5F] dark:text-[#C59D5F] font-medium">
                        {lang === 'hi' ? `${m.maxParticipants || 100} लोग तक` : `Up to ${m.maxParticipants || 100}`}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isPastorOrAdmin && (
                      <button
                        type="button"
                        onClick={async () => {
                          const params = new URLSearchParams({
                            call: m.roomCode,
                            type: 'group_video',
                            title: m.title.slice(0, 80),
                          });
                          const url = `${window.location.origin}/?${params.toString()}`;
                          try {
                            await navigator.clipboard?.writeText(url);
                            notify(lang === 'hi' ? 'मीटिंग लिंक कॉपी हो गया!' : 'Meeting link copied!', 'success');
                          } catch {
                            notify(lang === 'hi' ? 'लिंक कॉपी नहीं हो सका।' : 'Could not copy link.', 'error');
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
                        title={lang === 'hi' ? 'मीटिंग लिंक कॉपी करें' : 'Copy Meeting Link'}
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">{lang === 'hi' ? 'लिंक' : 'Link'}</span>
                      </button>
                    )}
                    <button
                      onClick={() =>
                        startCall({
                          roomId: m.roomCode,
                          title: m.title,
                          callType: 'group_video',
                          isMeeting: true,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1E3A5F] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <Video className="w-4 h-4" />
                      {lang === 'hi' ? 'जुड़ें' : 'Join Live'}
                    </button>
                    {(isAdmin || m.hostId === firebaseUser?.uid) && firebaseUser && profile && (
                      <button
                        onClick={async () => {
                          try {
                            await softDeleteToRecycleBin({
                              collectionName: 'meetings',
                              docId: m.id,
                              title: `Meeting: ${m.title}`,
                              deletedBy: firebaseUser.uid,
                              deletedByName: profile.fullName,
                            });
                            loadAll();
                          } catch (err) {
                            console.error('Meeting delete error:', err);
                            notify(lang === 'hi' ? 'मीटिंग हटाई नहीं जा सकी।' : 'Could not delete meeting.', 'error');
                          }
                        }}
                        className="p-2 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Create Group Chat Modal from Long-Pressed Fellowship User IDs */}
      {groupChatModalOpen && (
        <div
          className="fixed inset-0 z-[94] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setGroupChatModalOpen(false)}
        >
          <form
            onSubmit={handleCreateSelectedGroupChat}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-[#181B20] dark:text-white flex items-center gap-2">
              <Users className="w-5 h-5 text-[#00A884]" />
              {lang === 'hi' ? 'नया चैट ग्रुप बनाएं' : 'Create Group Chat'}
            </h3>
            <p className="text-xs text-[#5B6270] dark:text-slate-400">
              {lang === 'hi'
                ? `${selectedUserIds.size} चयनित सदस्य इस ग्रुप चैट में जुड़ेंगे।`
                : `${selectedUserIds.size} selected member(s) will join this group chat.`}
            </p>
            <input
              value={groupChatTitle}
              onChange={(e) => setGroupChatTitle(e.target.value)}
              placeholder={lang === 'hi' ? 'ग्रुप का नाम लिखें...' : 'Enter group name...'}
              autoFocus
              className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setGroupChatModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={creatingGroupChat}
                className="px-4 py-2 rounded-xl bg-[#00A884] hover:bg-[#008F72] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {creatingGroupChat
                  ? lang === 'hi' ? 'बन रहा है...' : 'Creating...'
                  : lang === 'hi' ? 'ग्रुप बनाएं' : 'Create Group'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Report User Misconduct Modal */}
      {reportUser && (
        <div
          className="fixed inset-0 z-[95] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !reportingBusy && setReportUser(null)}
        >
          <form
            onSubmit={submitUserReport}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-[#181B20] dark:text-white flex items-center gap-2">
              <Flag className="w-5 h-5 text-amber-600" />
              {lang === 'hi' ? 'सुरक्षा रिपोर्ट (सुपर एडमिन)' : 'Report to Super Admin'}
            </h3>
            <p className="text-xs text-[#5B6270] dark:text-slate-400">
              {lang === 'hi'
                ? `"${reportUser.fullName}" के खिलाफ अनुचित गतिविधि की रिपोर्ट भेजें।`
                : `Report unsafe or abusive activity by "${reportUser.fullName}".`}
            </p>
            <textarea
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              rows={3}
              required
              minLength={3}
              maxLength={500}
              placeholder={lang === 'hi' ? 'कारण लिखें...' : 'Describe issue...'}
              className="w-full px-3 py-2 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={reportingBusy}
                onClick={() => setReportUser(null)}
                className="px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={reportingBusy || reportReason.trim().length < 3}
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
      {/* Admin-Only Fellowship Group Member Add / Remove Modal */}
      {manageGroup && (() => {
        const existingSet = new Set(manageGroupMembers.map((m) => m.uid));
        const q = manageGroupSearch.trim().toLowerCase();
        const addCandidates = directory.filter((p) => {
          if (existingSet.has(p.uid)) return false;
          if (!q) return true;
          return (
            (p.fullName || '').toLowerCase().includes(q) ||
            (p.memberCode || '').toLowerCase().includes(q)
          );
        });
        return (
          <div
            className="fixed inset-0 z-[94] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
            onClick={() => setManageGroup(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[85vh] rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] overflow-hidden shadow-2xl flex flex-col"
            >
              <div className="px-4 py-3.5 bg-[#075E54] dark:bg-[#1F2C34] text-white flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <div className="text-sm font-bold truncate">{manageGroup.name}</div>
                  <div className="text-[11px] text-white/80">
                    {lang === 'hi' ? 'एडमिन सदस्य प्रबंधन (जोड़ें / हटाएं)' : 'Admin Member Management'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setManageGroup(null)}
                  className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#181B20] dark:text-white flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5 text-[#00A884]" />
                    {lang === 'hi' ? 'नया सदस्य जोड़ें' : 'Add Member'}
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      value={manageGroupSearch}
                      onChange={(e) => setManageGroupSearch(e.target.value)}
                      placeholder={lang === 'hi' ? 'नाम या SMR ID खोजें...' : 'Search name or SMR ID...'}
                      className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                    />
                  </div>
                  <div className="max-h-36 overflow-y-auto rounded-xl border border-[#EFECE6] dark:border-[#262B32] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
                    {addCandidates.length === 0 ? (
                      <div className="p-3 text-[11px] text-[#78808E]">
                        {lang === 'hi' ? 'जोड़ने के लिए कोई सदस्य नहीं।' : 'No members available to add.'}
                      </div>
                    ) : (
                      addCandidates.slice(0, 30).map((m) => (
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
                            disabled={manageGroupBusyUid === m.uid}
                            onClick={() => handleAdminAddFellowshipMember(manageGroup, m)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#00A884] hover:bg-[#008F72] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                          >
                            <UserPlus className="w-3 h-3" />
                            {lang === 'hi' ? 'जोड़ें' : 'Add'}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#181B20] dark:text-white">
                    {lang === 'hi' ? `समूह के सदस्य (${manageGroupMembers.length})` : `Group Members (${manageGroupMembers.length})`}
                  </div>
                  <div className="rounded-xl border border-[#EFECE6] dark:border-[#262B32] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
                    {manageGroupMembers.map((gm) => {
                      const prof = profileByUid.get(gm.uid);
                      const isCreator = manageGroup.creatorId === gm.uid;
                      return (
                        <div key={gm.uid} className="px-3 py-2.5 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <UserAvatar name={gm.fullName} avatarUrl={prof?.avatarUrl} size="xs" />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold truncate text-[#181B20] dark:text-white flex items-center gap-1.5">
                                <span className="truncate">{gm.fullName}</span>
                                {(isCreator || gm.role === 'owner' || gm.role === 'moderator') && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#00A884]/15 text-[#008069] dark:text-[#25D366] text-[10px] font-bold shrink-0">
                                    {lang === 'hi' ? 'एडमिन' : 'Admin'}
                                  </span>
                                )}
                              </div>
                              {prof?.memberCode && <div className="text-[10px] font-mono text-[#78808E]">{prof.memberCode}</div>}
                            </div>
                          </div>
                          {!isCreator && (
                            <button
                              type="button"
                              disabled={manageGroupBusyUid === gm.uid}
                              onClick={() => handleAdminRemoveFellowshipMember(manageGroup, gm.uid)}
                              className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer disabled:opacity-50"
                              title={lang === 'hi' ? 'सदस्य हटाएं' : 'Remove Member'}
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      <MemberProfileModal
        targetUid={isPastorOrAdmin ? profileModalTarget?.uid || null : null}
        initialProfile={isPastorOrAdmin ? profileModalTarget : null}
        onClose={() => setProfileModalTarget(null)}
        onStartChat={(p) => openChatWithMember(p.uid)}
        onCall={(p, type) => {
          if (blockedAnyUids.has(p.uid)) {
            notify(
              lang === 'hi' ? 'ब्लॉक किए गए यूज़र को कॉल नहीं कर सकते।' : 'Cannot call a blocked user.',
              'error',
            );
            return;
          }
          startCall({
            roomId: makeId('call'),
            title: p.fullName || 'Call',
            callType: type,
            targetUid: p.uid,
            isOutgoing: true,
          });
        }}
      />
    </div>
  );
};
