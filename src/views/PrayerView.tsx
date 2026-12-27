import React, { useCallback, useEffect, useState } from 'react';
import { arrayUnion, addDoc, collection, deleteDoc, doc, getDocs, limit, query, updateDoc, where } from 'firebase/firestore';
import {
  BellOff,
  CheckCircle2,
  Eye,
  Globe2,
  HeartHandshake,
  Lock,
  MapPin,
  Paperclip,
  Phone,
  RefreshCw,
  Send,
  Siren,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { db, uploadFileToServer } from '../lib/firebase';
import { loadPublicAvatarMap, resolveOwnerAvatar } from '../lib/avatarDirectory';
import { deletePrivateContact, loadPrivateContactsMap, savePrivateContact } from '../lib/privateContacts';
import { broadcastNotificationWithPush, sendBackgroundPushEvent, startEmergencyPushReminder, stopEmergencyPushReminder } from '../lib/backgroundPush';
import { notifyPrayerAcceptedToRequester } from '../lib/prayerResponseAlert';
import { formatDate, formatTime, inferMediaKind, isSafeUrl, softDeleteToRecycleBin } from '../lib/utils';
import { useApp } from '../components/AppContext';
import { MediaEditorModal } from '../components/MediaEditorModal';
import {
  MediaAudio,
  MediaDownloadButton,
  MediaImage,
  MediaPreviewModal,
  MediaThumbnailCard,
  MediaVideo,
  type PreviewAsset,
} from '../components/MediaPreview';
import { UserAvatar } from '../components/UserAvatar';
import type { PrayerRequest } from '../types/models';

export const PrayerView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    isAdmin,
    isPastorOrAdmin,
    lang,
    notify,
    notifications,
    acceptEmergencyAlert,
    stopEmergencyReminder,
    backgroundPushSupported,
    backgroundPushActive,
    enableBackgroundPush,
  } = useApp();

  const [requests, setRequests] = useState<PrayerRequest[]>([]);
  const [ownerAvatarMap, setOwnerAvatarMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [adminReadLimited, setAdminReadLimited] = useState(false);
  const [filter, setFilter] = useState<'all' | 'mine' | 'public' | 'emergency' | 'private'>('all');

  // Unified Prayer Form: Normal or Emergency right inside the Prayer section
  const [requestKind, setRequestKind] = useState<'normal' | 'emergency'>('normal');
  const [name, setName] = useState(profile?.fullName || '');
  const [address, setAddress] = useState(profile?.address || '');
  const [mobile, setMobile] = useState(profile?.mobile || '');
  const [details, setDetails] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [previewAsset, setPreviewAsset] = useState<PreviewAsset | null>(null);
  const [editingFile, setEditingFile] = useState<File | null>(null);

  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const isEmergencyForm = requestKind === 'emergency';

  useEffect(() => {
    if (!file) {
      setFilePreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(file);
    setFilePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (profile) {
      setName((prev) => prev || profile.fullName || '');
      setAddress((prev) => prev || profile.address || '');
      setMobile((prev) => prev || profile.mobile || '');
    }
  }, [profile]);

  const loadMemberPrayers = useCallback(async () => {
    if (!firebaseUser) return new Map<string, PrayerRequest>();
    const results = new Map<string, PrayerRequest>();
    const [pubRes, myRes, emergRes] = await Promise.allSettled([
      getDocs(
        query(
          collection(db, 'prayerRequests'),
          where('isPrivate', '==', false),
          where('isDeleted', '==', false),
          limit(120),
        ),
      ),
      getDocs(
        query(
          collection(db, 'prayerRequests'),
          where('ownerId', '==', firebaseUser.uid),
          limit(80),
        ),
      ),
      getDocs(
        query(
          collection(db, 'prayerRequests'),
          where('isPrivate', '==', false),
          where('isDeleted', '==', false),
          where('isEmergency', '==', true),
          limit(60),
        ),
      ),
    ]);

    if (pubRes.status === 'fulfilled') {
      pubRes.value.docs.forEach((d) =>
        results.set(d.id, { id: d.id, ...(d.data() as Omit<PrayerRequest, 'id'>) }),
      );
    } else {
      console.error('Public prayer load error:', pubRes.reason);
    }

    if (myRes.status === 'fulfilled') {
      myRes.value.docs.forEach((d) =>
        results.set(d.id, { id: d.id, ...(d.data() as Omit<PrayerRequest, 'id'>) }),
      );
    } else {
      console.error('My prayer load error:', myRes.reason);
    }

    if (emergRes.status === 'fulfilled') {
      emergRes.value.docs.forEach((d) =>
        results.set(d.id, { id: d.id, ...(d.data() as Omit<PrayerRequest, 'id'>) }),
      );
    }

    if (pubRes.status === 'rejected' && myRes.status === 'rejected') {
      throw pubRes.reason;
    }
    return results;
  }, [firebaseUser]);

  const loadPrayers = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setAdminReadLimited(false);
    try {
      let results = new Map<string, PrayerRequest>();
      const [privateContactsMap, avatarMap] = await Promise.all([
        loadPrivateContactsMap(isAdmin, 'prayer'),
        loadPublicAvatarMap(),
        (async () => {
          if (isPastorOrAdmin) {
            try {
              const [allSnap, emergSnap] = await Promise.all([
                getDocs(query(collection(db, 'prayerRequests'), limit(150))),
                getDocs(query(collection(db, 'prayerRequests'), where('isEmergency', '==', true), limit(60))),
              ]);
              allSnap.docs.forEach((d) =>
                results.set(d.id, { id: d.id, ...(d.data() as Omit<PrayerRequest, 'id'>) }),
              );
              emergSnap.docs.forEach((d) =>
                results.set(d.id, { id: d.id, ...(d.data() as Omit<PrayerRequest, 'id'>) }),
              );
            } catch (adminErr) {
              console.warn('Admin prayer list fallback triggered:', adminErr);
              setAdminReadLimited(true);
              results = await loadMemberPrayers();
            }
          } else {
            results = await loadMemberPrayers();
          }
        })(),
      ]);
      setOwnerAvatarMap(avatarMap);
      setRequests(
        Array.from(results.values())
          .filter((r) => !r.isDeleted)
          .map((r) => ({
            ...r,
            mobile: isAdmin ? privateContactsMap.get(r.id) || r.mobile || '' : '',
          }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
      );
    } catch (error) {
      console.error('Prayer load error:', error);
      notify(
        lang === 'hi'
          ? 'प्रार्थना निवेदन लोड नहीं हो सके। कृपया पुनः लॉगिन करें या रिफ्रेश करें।'
          : 'Could not load prayer requests. Please sign in again or refresh.',
        'error',
      );
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, isAdmin, isPastorOrAdmin, lang, loadMemberPrayers, notify]);

  const prayerSignalKey = notifications
    .filter((n) => n.category === 'prayer' || n.isEmergency)
    .map((n) => `${n.id}:${n.reminderStopped ? 1 : 0}:${(n.acceptedBy || []).length}`)
    .join('|');

  useEffect(() => {
    loadPrayers();
  }, [loadPrayers, prayerSignalKey]);

  const stopLinkedEmergencyReminders = useCallback(
    async (reqItem: PrayerRequest, removeNotification = false) => {
      if (!firebaseUser) return;
      const actorName = (profile?.fullName || firebaseUser.displayName || 'Member').trim().slice(0, 120);
      const now = new Date().toISOString();
      const seenIds = new Set<string>();

      const handleNotifDoc = async (notifId: string, audience: 'all' | 'admins', authorId?: string) => {
        if (seenIds.has(notifId)) return;
        seenIds.add(notifId);
        if (reqItem.isEmergency) {
          stopEmergencyPushReminder({
            notifId,
            uid: firebaseUser.uid,
            stoppedBy: actorName,
            audience,
          });
        }
        if (isAdmin) {
          if (removeNotification) {
            await deleteDoc(doc(db, 'notifications', notifId)).catch(() =>
              updateDoc(doc(db, 'notifications', notifId), {
                isDeleted: true,
                reminderStopped: true,
                reminderStoppedBy: actorName,
                reminderStoppedAt: now,
                updatedAt: now,
              }).catch(() => {}),
            );
          } else {
            await updateDoc(doc(db, 'notifications', notifId), {
              reminderStopped: true,
              reminderStoppedBy: actorName,
              reminderStoppedAt: now,
              acceptedBy: arrayUnion(firebaseUser.uid),
              readBy: arrayUnion(firebaseUser.uid),
              updatedAt: now,
            }).catch(() => {});
          }
        } else if (removeNotification && authorId === firebaseUser.uid) {
          await deleteDoc(doc(db, 'notifications', notifId)).catch(() =>
            updateDoc(doc(db, 'notifications', notifId), {
              isDeleted: true,
              reminderStopped: true,
              updatedAt: now,
            }).catch(() => {}),
          );
        }
      };

      const matched = notifications.filter(
        (n) => n.sourceType === 'prayer' && n.sourceId === reqItem.id,
      );
      for (const n of matched) {
        await handleNotifDoc(n.id, n.targetUserId === 'admins' ? 'admins' : 'all', n.authorId);
      }

      const nSnap = await getDocs(
        query(collection(db, 'notifications'), where('sourceId', '==', reqItem.id), limit(5)),
      ).catch(() => null);
      if (nSnap) {
        for (const dSnap of nSnap.docs) {
          const nData = dSnap.data();
          if (nData.sourceType !== 'prayer') continue;
          await handleNotifDoc(
            dSnap.id,
            nData.targetUserId === 'admins' ? 'admins' : 'all',
            typeof nData.authorId === 'string' ? nData.authorId : undefined,
          );
        }
      }

      if (reqItem.isEmergency && !seenIds.has(reqItem.id)) {
        stopEmergencyPushReminder({
          notifId: reqItem.id,
          uid: firebaseUser.uid,
          stoppedBy: actorName,
          audience: reqItem.isPrivate ? 'admins' : 'all',
        });
      }
    },
    [firebaseUser, isAdmin, notifications, profile],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) {
      notify(lang === 'hi' ? 'कृपया पहले लॉग इन करें।' : 'Please sign in first.', 'error');
      return;
    }

    const cleanName = name.trim().slice(0, 120);
    const cleanAddress = address.trim().slice(0, 300);
    const cleanMobile = mobile.trim().slice(0, 25);
    const cleanDetails = details.trim().slice(0, 2500);

    if (cleanName.length < 1) {
      notify(lang === 'hi' ? 'कृपया अपना नाम लिखें।' : 'Please enter your name.', 'error');
      return;
    }
    if (cleanDetails.length < 3) {
      notify(
        lang === 'hi'
          ? 'कृपया कम से कम 3 अक्षरों में प्रार्थना विवरण लिखें।'
          : 'Please enter prayer details (at least 3 characters).',
        'error',
      );
      return;
    }

    const sendAsEmergency = requestKind === 'emergency';

    setSubmitting(true);
    try {
      let attachmentUrl = '';
      let attachmentName = '';
      let attachmentType = '';
      if (file) {
        const uploaded = await uploadFileToServer(file);
        attachmentUrl = String(uploaded.url || '').slice(0, 600);
        attachmentName = String(uploaded.name || file.name || 'attachment').slice(0, 200);
        attachmentType = String(uploaded.mimeType || file.type || 'application/octet-stream').slice(0, 100);
      }

      const now = new Date().toISOString();
      const payload: Record<string, unknown> = {
        ownerId: firebaseUser.uid,
        name: cleanName,
        details: cleanDetails,
        isPrivate: Boolean(isPrivate),
        isEmergency: sendAsEmergency,
        ...(sendAsEmergency ? { acceptedBy: [firebaseUser.uid] } : {}),
        status: 'submitted',
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      };
      if (cleanAddress) payload.address = cleanAddress;
      if (attachmentUrl) {
        payload.attachmentUrl = attachmentUrl;
        if (attachmentName) payload.attachmentName = attachmentName;
        if (attachmentType) payload.attachmentType = attachmentType;
      }

      const createdPrayer = await addDoc(collection(db, 'prayerRequests'), payload);
      if (cleanMobile) {
        await savePrivateContact({
          ownerId: firebaseUser.uid,
          entityType: 'prayer',
          entityId: createdPrayer.id,
          mobile: cleanMobile,
        });
      }

      const notifTitle = sendAsEmergency
        ? `${isPrivate ? (lang === 'hi' ? '🚨 निजी आपातकालीन प्रार्थना' : '🚨 Private Emergency Prayer') : lang === 'hi' ? '🚨 आपातकालीन प्रार्थना' : '🚨 Emergency Prayer'}: ${cleanName}`
        : `${isPrivate ? (lang === 'hi' ? 'निजी प्रार्थना निवेदन' : 'Private Prayer Request') : lang === 'hi' ? 'नया प्रार्थना निवेदन' : 'New Prayer Request'}: ${cleanName}`;

      const notifPayload: Record<string, unknown> = {
        title: notifTitle.slice(0, 160),
        message: cleanDetails.slice(0, 1000),
        fullDetails: cleanDetails.slice(0, 4000),
        metaPrimary: (sendAsEmergency
          ? isPrivate
            ? lang === 'hi'
              ? 'निजी आपातकालीन प्रार्थना (हर 30 सेकंड रिमाइंडर)'
              : 'Private Emergency (30s Reminder to Admins)'
            : lang === 'hi'
              ? 'सार्वजनिक आपातकालीन प्रार्थना (हर 30 सेकंड रिमाइंडर)'
              : 'Public Emergency (30s Reminder to All)'
          : isPrivate
            ? lang === 'hi'
              ? 'निजी प्रार्थना (केवल पास्टर/एडमिन)'
              : 'Private Prayer (Pastors/Admins only)'
            : lang === 'hi'
              ? 'सार्वजनिक प्रार्थना निवेदन'
              : 'Public Prayer Request'
        ).slice(0, 240),
        metaSecondary: cleanName.slice(0, 300),
        category: 'prayer',
        sourceType: 'prayer',
        sourceId: createdPrayer.id,
        targetUserId: isPrivate ? 'admins' : 'all',
        isPrivate: Boolean(isPrivate),
        ...(sendAsEmergency ? { isEmergency: true, acceptedBy: [firebaseUser.uid] } : {}),
        authorId: firebaseUser.uid,
        authorName: cleanName.slice(0, 120),
        readBy: sendAsEmergency ? [firebaseUser.uid] : [],
        dismissedBy: [],
        isDeleted: false,
        createdAt: now,
      };
      if (attachmentUrl) {
        notifPayload.attachmentUrl = attachmentUrl;
        if (attachmentName) notifPayload.attachmentName = attachmentName;
        if (attachmentType) notifPayload.attachmentType = attachmentType;
      }
      const createdNotif = await addDoc(collection(db, 'notifications'), notifPayload).catch((err) => {
        console.warn('Prayer notification doc creation warning:', err);
        return null;
      });

      let pushSummary: { ok: boolean; sent: number; totalTargets: number } | null = null;
      if (sendAsEmergency) {
        pushSummary = await startEmergencyPushReminder({
          notifId: createdNotif?.id || createdPrayer.id,
          audience: isPrivate ? 'admins' : 'all',
          authorId: firebaseUser.uid,
          title: notifTitle.slice(0, 140),
          body: cleanDetails.slice(0, 220),
        });
      } else if (!isPrivate) {
        broadcastNotificationWithPush({
          title: `${lang === 'hi' ? 'प्रार्थना निवेदन' : 'Prayer Request'}: ${cleanName}`,
          body: cleanDetails.slice(0, 180),
          category: 'prayer',
          excludeUid: firebaseUser.uid,
          notifId: createdNotif?.id,
        });
      } else {
        sendBackgroundPushEvent({
          kind: 'prayer',
          audience: 'admins',
          excludeUid: firebaseUser.uid,
          title: lang === 'hi' ? `🙏 निजी प्रार्थना निवेदन: ${cleanName}` : `🙏 Private Prayer: ${cleanName}`,
          body: cleanDetails.slice(0, 180),
          notifId: createdNotif?.id,
          url: createdNotif?.id ? `/?openNotif=${encodeURIComponent(createdNotif.id)}` : '/?openTab=prayer',
        });
      }

      setDetails('');
      setFile(null);
      setIsPrivate(false);
      notify(
        sendAsEmergency
          ? pushSummary && pushSummary.totalTargets > 0
            ? lang === 'hi'
              ? `आपातकालीन प्रार्थना भेजी गई! (${pushSummary.sent} डिवाइस पर 30-सेकंड रिमाइंडर शुरू; 5 मिनट बाद स्वतः बंद होगा)`
              : `Emergency prayer sent! 30s alerts started on ${pushSummary.sent} device(s) (auto-stops at 5m).`
            : lang === 'hi'
              ? 'आपातकालीन प्रार्थना भेजी गई! स्वीकार करने, एडमिन रोक या 5 मिनट तक हर 30 सेकंड में 2 सेकंड अलर्ट बजेगा।'
              : 'Emergency prayer sent! 2s alert every 30s for up to 5m.'
          : lang === 'hi'
            ? 'प्रार्थना निवेदन सफलतापूर्वक भेजा गया।'
            : 'Prayer request submitted.',
        'success',
      );
      await loadPrayers();
    } catch (error) {
      console.error('Prayer submit error:', error);
      const code = (error as { code?: string })?.code || '';
      const raw = error instanceof Error ? error.message : String(error);
      if (code === 'permission-denied' || raw.toLowerCase().includes('insufficient permissions')) {
        notify(
          lang === 'hi'
            ? 'प्रार्थना भेजने की अनुमति नहीं मिली। कृपया लॉग आउट करके दोबारा लॉग इन करें और नाम व विवरण सही जांचें।'
            : 'Permission denied while submitting prayer. Please sign out and sign in again, then check your fields.',
          'error',
        );
      } else {
        notify(raw || (lang === 'hi' ? 'प्रार्थना भेजने में त्रुटि हुई।' : 'Submission failed.'), 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRespond = async (reqItem: PrayerRequest) => {
    if (!isPastorOrAdmin || !firebaseUser) return;
    const draftText = (replyDrafts[reqItem.id] ?? reqItem.responseText ?? '').trim();
    const responder = (profile?.fullName || firebaseUser.displayName || 'Pastor').trim().slice(0, 120) || 'Pastor';
    const defaultMsg =
      lang === 'hi'
        ? `${responder} ने आपकी प्रार्थना स्वीकार कर ली है। प्रार्थना जारी है।`
        : `${responder} accepted your prayer request. Prayer is ongoing.`;
    const responseText = (draftText || defaultMsg).slice(0, 2000);
    try {
      await updateDoc(doc(db, 'prayerRequests', reqItem.id), {
        status: 'praying',
        responseText,
        respondedBy: responder,
        updatedAt: new Date().toISOString(),
      });
      void notifyPrayerAcceptedToRequester({
        prayerId: reqItem.id,
        requesterUid: reqItem.ownerId,
        requesterName: reqItem.name,
        prayerDetails: reqItem.details,
        actorUid: firebaseUser.uid,
        actorName: responder,
        isPastorOrAdmin,
        isPrivate: reqItem.isPrivate,
        isEmergency: reqItem.isEmergency,
        responseText: draftText,
        lang,
      });
      notify(
        lang === 'hi' ? 'प्रार्थना स्वीकार की गई और निवेदनकर्ता को सूचना भेजी गई।' : 'Prayer accepted and requester notified.',
        'success',
      );
      await loadPrayers();
    } catch (error) {
      console.error('Prayer response error:', error);
      notify(
        lang === 'hi'
          ? 'प्रतिक्रिया सहेजने में त्रुटि हुई। कृपया पुनः प्रयास करें।'
          : 'Could not save response. Please try again.',
        'error',
      );
    }
  };

  const handleDeletePrayer = async (reqItem: PrayerRequest, mode: 'trash' | 'permanent') => {
    if (!firebaseUser) return;
    const isMine = reqItem.ownerId === firebaseUser.uid;
    if (!isPastorOrAdmin && !isMine) return;

    setDeletingId(reqItem.id);
    try {
      await stopLinkedEmergencyReminders(reqItem, true);

      if (mode === 'permanent' || !isPastorOrAdmin) {
        await deleteDoc(doc(db, 'prayerRequests', reqItem.id));
        if (isAdmin) {
          void deletePrivateContact(isAdmin, 'prayer', reqItem.id);
        }
        setRequests((prev) => prev.filter((p) => p.id !== reqItem.id));
        setConfirmDeleteId(null);
        notify(
          lang === 'hi' ? 'प्रार्थना निवेदन हटाया गया।' : 'Prayer request deleted.',
          'info',
        );
      } else {
        await softDeleteToRecycleBin({
          collectionName: 'prayerRequests',
          docId: reqItem.id,
          title: `${reqItem.isEmergency ? 'Emergency Prayer' : 'Prayer'}: ${reqItem.name}`,
          deletedBy: firebaseUser.uid,
          deletedByName: profile?.fullName || firebaseUser.displayName || 'Pastor',
        });
        setRequests((prev) => prev.filter((p) => p.id !== reqItem.id));
        setConfirmDeleteId(null);
        notify(lang === 'hi' ? 'रीसायकल बिन में भेजा गया।' : 'Moved to Recycle Bin.', 'info');
      }
    } catch (error) {
      console.error('Prayer delete error:', error);
      notify(
        lang === 'hi' ? 'प्रार्थना निवेदन हटाया नहीं जा सका।' : 'Could not delete prayer request.',
        'error',
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleAcceptEmergencyCard = async (reqItem: PrayerRequest) => {
    if (!firebaseUser) return;
    const matchedNotif = notifications.find(
      (n) => n.isEmergency && n.sourceType === 'prayer' && n.sourceId === reqItem.id,
    );
    if (matchedNotif) {
      await acceptEmergencyAlert(matchedNotif);
    } else {
      const responder = (profile?.fullName || firebaseUser.displayName || 'Admin').trim().slice(0, 120) || 'Admin';
      const now = new Date().toISOString();
      try {
        await updateDoc(doc(db, 'prayerRequests', reqItem.id), {
          acceptedBy: arrayUnion(firebaseUser.uid),
          ...(isPastorOrAdmin
            ? {
                status: 'praying',
                respondedBy: responder,
                updatedAt: now,
              }
            : {}),
        });
        if (isPastorOrAdmin) {
          void notifyPrayerAcceptedToRequester({
            prayerId: reqItem.id,
            requesterUid: reqItem.ownerId,
            requesterName: reqItem.name,
            prayerDetails: reqItem.details,
            actorUid: firebaseUser.uid,
            actorName: responder,
            isPastorOrAdmin,
            isPrivate: reqItem.isPrivate,
            isEmergency: true,
            lang,
          });
        }
        notify(
          lang === 'hi' ? 'आपातकालीन प्रार्थना स्वीकार कर ली गई।' : 'Emergency prayer accepted.',
          'success',
        );
      } catch {
        notify(lang === 'hi' ? 'स्वीकार नहीं किया जा सका।' : 'Could not accept request.', 'error');
      }
    }
    await loadPrayers();
  };

  const handleStopEmergencyCard = async (reqItem: PrayerRequest) => {
    if (!firebaseUser || !isAdmin) return;
    const matchedNotif = notifications.find(
      (n) => n.isEmergency && n.sourceType === 'prayer' && n.sourceId === reqItem.id,
    );
    if (matchedNotif) {
      await stopEmergencyReminder(matchedNotif);
    } else {
      const adminName = (profile?.fullName || firebaseUser.displayName || 'Admin').trim().slice(0, 120);
      const now = new Date().toISOString();
      try {
        await updateDoc(doc(db, 'prayerRequests', reqItem.id), {
          reminderStopped: true,
          reminderStoppedBy: adminName,
          reminderStoppedAt: now,
          acceptedBy: arrayUnion(firebaseUser.uid),
          updatedAt: now,
        });
        await stopLinkedEmergencyReminders(reqItem);
        notify(
          lang === 'hi'
            ? 'सभी के लिए 30-सेकंड का आपातकालीन रिमाइंडर बंद कर दिया गया।'
            : '30-second emergency reminder stopped for all.',
          'success',
        );
      } catch {
        notify(lang === 'hi' ? 'रिमाइंडर बंद नहीं हो सका।' : 'Could not stop reminder.', 'error');
      }
    }
    await loadPrayers();
  };

  const myRequests = requests.filter((r) => r.ownerId === firebaseUser?.uid);
  const publicRequests = requests.filter((r) => !r.isPrivate);
  const emergencyRequests = requests.filter((r) => Boolean(r.isEmergency));
  const privateRequests = requests.filter((r) => r.isPrivate);

  const visibleRequests = requests
    .filter((r) => {
      if (filter === 'mine') return r.ownerId === firebaseUser?.uid;
      if (filter === 'public') return !r.isPrivate;
      if (filter === 'emergency') return Boolean(r.isEmergency);
      if (filter === 'private') return r.isPrivate;
      return true;
    })
    .sort((a, b) => {
      const nowMs = Date.now();
      const aCreated = Date.parse(a.createdAt || '');
      const bCreated = Date.parse(b.createdAt || '');
      const aActive =
        a.isEmergency && !a.reminderStopped && (!Number.isFinite(aCreated) || nowMs - aCreated < 5 * 60 * 1000)
          ? 1
          : 0;
      const bActive =
        b.isEmergency && !b.reminderStopped && (!Number.isFinite(bCreated) || nowMs - bCreated < 5 * 60 * 1000)
          ? 1
          : 0;
      if (aActive !== bActive) return bActive - aActive;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#181B20] dark:text-white flex items-center gap-2.5">
            <HeartHandshake className="w-7 h-7 text-[#1E3A5F] dark:text-[#C59D5F] shrink-0" />
            <span>{lang === 'hi' ? 'प्रार्थना निवेदन' : 'Prayer Requests'}</span>
          </h1>
          <p className="text-sm text-[#5B6270] dark:text-slate-400 mt-1">
            {lang === 'hi'
              ? 'यहीं से सामान्य या आपातकालीन प्रार्थना निवेदन भेजें, अपनी प्रार्थनाएं देखें और अन्य सदस्यों की सार्वजनिक प्रार्थनाओं में शामिल हों।'
              : 'Send normal or emergency prayer requests here, track your own requests, and pray for other members’ public requests below.'}
          </p>
        </div>
        <button
          type="button"
          onClick={loadPrayers}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] text-xs font-medium cursor-pointer shrink-0 disabled:opacity-60 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}
        </button>
      </div>

      {adminReadLimited && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          {lang === 'hi'
            ? 'सभी निजी प्रार्थनाएं देखने के लिए कृपया अपने सत्यापित एडमिन/पास्टर Google खाते से दोबारा लॉग इन करें। अभी सार्वजनिक और आपकी अपनी प्रार्थनाएं दिखाई जा रही हैं।'
            : 'Please sign out and sign back in with your verified Admin/Pastor Google account to view all private requests. Showing public and your own requests for now.'}
        </div>
      )}

      {backgroundPushSupported && !backgroundPushActive && (
        <div className="rounded-2xl border border-red-300 dark:border-red-800/80 bg-red-50/80 dark:bg-red-950/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-red-900 dark:text-red-200">
            <span className="font-bold">
              {lang === 'hi'
                ? 'बंद ऐप में भी 30-सेकंड आपातकालीन अलर्ट (100% फ्री):'
                : '30-second Emergency Alerts when app is closed (100% Free):'}
            </span>{' '}
            {lang === 'hi'
              ? 'कोई शुल्क या सब्सक्रिप्शन नहीं। केवल एक बार "चालू करें" दबाकर ब्राउज़र अनुमति Allow करें।'
              : 'No paid plan or subscription required. Just tap Enable once and allow browser notifications.'}
          </div>
          <button
            type="button"
            onClick={() => void enableBackgroundPush()}
            className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer shrink-0 self-start sm:self-auto"
          >
            {lang === 'hi' ? 'फ्री अलर्ट चालू करें' : 'Enable Free Alerts'}
          </button>
        </div>
      )}

      {/* Unified Form: Send Normal Prayer Request OR Emergency Prayer Request right here */}
      <form
        onSubmit={handleSubmit}
        className={`rounded-2xl bg-white dark:bg-[#191C20] p-5 sm:p-6 space-y-4 border transition-colors ${
          isEmergencyForm ? 'border-red-400 dark:border-red-800' : 'border-[#E7E1D7] dark:border-[#2A2E35]'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#EFECE6] dark:border-[#23272F]">
          <h2 className="text-base font-semibold text-[#181B20] dark:text-white flex items-center gap-2">
            {isEmergencyForm ? (
              <Siren className="w-4 h-4 text-red-600 shrink-0" />
            ) : (
              <HeartHandshake className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F] shrink-0" />
            )}
            <span>
              {isEmergencyForm
                ? lang === 'hi'
                  ? 'आपातकालीन प्रार्थना निवेदन भेजें'
                  : 'Send Emergency Prayer Request'
                : lang === 'hi'
                  ? 'नया प्रार्थना निवेदन लिखें'
                  : 'Submit a Prayer Request'}
            </span>
          </h2>

          {/* Normal / Emergency Toggle right inside the Prayer form */}
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-[#121417] self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setRequestKind('normal')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                requestKind === 'normal'
                  ? 'bg-[#1E3A5F] text-white shadow-xs'
                  : 'text-[#5B6270] dark:text-slate-400'
              }`}
            >
              <HeartHandshake className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'सामान्य प्रार्थना' : 'Normal Prayer'}
            </button>
            <button
              type="button"
              onClick={() => setRequestKind('emergency')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                requestKind === 'emergency'
                  ? 'bg-red-600 text-white shadow-xs'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              <Siren className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'आपातकालीन प्रार्थना' : 'Emergency Prayer'}
            </button>
          </div>
        </div>

        {isEmergencyForm && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-200">
            {lang === 'hi'
              ? 'नोटिफिकेशन लिस्ट में यह केवल 1 बार दिखेगा। स्वीकार करने, एडमिन द्वारा बंद करने या 5 मिनट पूरे होने तक हर 30 सेकंड में 2 सेकंड अलर्ट बजेगा (आपको खुद रिमाइंडर नहीं बजेगा)।'
              : 'Appears once in notifications. Plays a 2s alert every 30s until accepted, stopped by Admin, or 5m elapses (silent for you).'}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-[#5B6270] dark:text-slate-300 mb-1">
              {lang === 'hi' ? 'नाम *' : 'Name *'}
            </label>
            <input
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={lang === 'hi' ? 'अपना पूरा नाम लिखें' : 'Enter your full name'}
              className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#5B6270] dark:text-slate-300 mb-1">
              {lang === 'hi' ? 'मोबाइल' : 'Mobile'}
            </label>
            <input
              maxLength={25}
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              placeholder={lang === 'hi' ? 'मोबाइल नंबर' : 'Mobile number'}
              className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
            <p className="text-[10px] text-[#78808E] mt-1">
              {lang === 'hi' ? '🔒 मोबाइल नंबर केवल एडमिन को दिखेगा' : '🔒 Mobile no. visible only to Admin'}
            </p>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#5B6270] dark:text-slate-300 mb-1">
              {lang === 'hi' ? 'पता' : 'Address'}
            </label>
            <input
              maxLength={300}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder={lang === 'hi' ? 'गांव / शहर' : 'Village / City'}
              className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#5B6270] dark:text-slate-300 mb-1">
            {isEmergencyForm
              ? lang === 'hi'
                ? 'आपातकालीन प्रार्थना विवरण *'
                : 'Emergency Prayer Details *'
              : lang === 'hi'
                ? 'प्रार्थना विवरण *'
                : 'Prayer Details *'}
          </label>
          <textarea
            required
            minLength={3}
            maxLength={2500}
            rows={3}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder={
              isEmergencyForm
                ? lang === 'hi'
                  ? 'आपातकालीन प्रार्थना विषय विस्तार से लिखें...'
                  : 'Describe your urgent prayer need...'
                : lang === 'hi'
                  ? 'अपना प्रार्थना निवेदन यहां लिखें...'
                  : 'Write your prayer request here...'
            }
            className="w-full p-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5">
            <label className="inline-flex items-center gap-2 text-xs text-[#475060] dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(e) => setIsPrivate(e.target.checked)}
                className="rounded border-slate-300"
              />
              <Lock className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'निजी प्रार्थना (केवल पास्टर/एडमिन देखें)' : 'Private (Pastors & Admins only)'}
            </label>

            {!file ? (
              <label className="inline-flex items-center gap-2 text-xs text-[#1E3A5F] dark:text-[#C59D5F] cursor-pointer">
                <Paperclip className="w-4 h-4" />
                <span className="truncate">
                  {lang === 'hi'
                    ? 'फ़ोटो, PDF, ऑडियो या वीडियो जोड़ें (वैकल्पिक)'
                    : 'Attach photo, PDF, audio, or video (optional)'}
                </span>
                <input
                  type="file"
                  accept="image/*,application/pdf,.doc,.docx,audio/*,video/*"
                  className="hidden"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
              </label>
            ) : (
              <div className="p-2 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2E343C] flex items-center gap-2.5">
                {filePreviewUrl && (
                  <MediaThumbnailCard
                    url={filePreviewUrl}
                    name={file.name}
                    mimeType={file.type}
                    lang={lang}
                    size="sm"
                    onPreview={(asset) => setPreviewAsset(asset)}
                  />
                )}
                <div className="min-w-0 max-w-[180px]">
                  <div className="text-xs font-medium truncate">{file.name}</div>
                  <div className="text-[11px] text-[#78808E]">{(file.size / 1024).toFixed(1)} KB</div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingFile(file)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer shrink-0"
                  title={lang === 'hi' ? 'फ़ाइल एडिट करें' : 'Edit file'}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'एडिट' : 'Edit'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  className="p-1 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer shrink-0"
                  title={lang === 'hi' ? 'हटाएं' : 'Remove'}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting}
            className={`px-6 h-11 rounded-xl text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 shrink-0 ${
              isEmergencyForm ? 'bg-red-600 hover:bg-red-700' : 'bg-[#1E3A5F] hover:bg-[#142944]'
            }`}
          >
            {isEmergencyForm ? <Siren className="w-4 h-4" /> : <Send className="w-4 h-4" />}
            {submitting
              ? lang === 'hi'
                ? 'भेजा जा रहा है...'
                : 'Submitting...'
              : isEmergencyForm
                ? lang === 'hi'
                  ? 'आपातकालीन प्रार्थना भेजें'
                  : 'Send Emergency Alert'
                : lang === 'hi'
                  ? 'प्रार्थना भेजें'
                  : 'Submit Prayer'}
          </button>
        </div>
      </form>

      {/* Requests Feed right below: My Requests + Other Users' Public Requests (Normal & Emergency) */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#191C20]">
            {([
              { id: 'all', label: lang === 'hi' ? `सभी (${requests.length})` : `All (${requests.length})` },
              { id: 'mine', label: lang === 'hi' ? `मेरी प्रार्थनाएं (${myRequests.length})` : `My Requests (${myRequests.length})` },
              { id: 'public', label: lang === 'hi' ? `सार्वजनिक (${publicRequests.length})` : `Public (${publicRequests.length})` },
              { id: 'emergency', label: lang === 'hi' ? `🚨 आपातकालीन (${emergencyRequests.length})` : `🚨 Emergency (${emergencyRequests.length})` },
              ...(privateRequests.length > 0 || isPastorOrAdmin
                ? [{ id: 'private' as const, label: lang === 'hi' ? `निजी (${privateRequests.length})` : `Private (${privateRequests.length})` }]
                : []),
            ] as Array<{ id: 'all' | 'mine' | 'public' | 'emergency' | 'private'; label: string }>).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap ${
                  filter === tab.id
                    ? tab.id === 'emergency'
                      ? 'bg-red-600 text-white shadow-sm'
                      : 'bg-white dark:bg-[#1E3A5F] text-[#181B20] dark:text-white shadow-sm'
                    : 'text-[#5B6270] dark:text-slate-400'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 text-sm text-[#5B6270]">
            {lang === 'hi' ? 'लोड हो रहा है...' : 'Loading...'}
          </div>
        ) : visibleRequests.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 text-sm text-[#5B6270]">
            {lang === 'hi' ? 'कोई प्रार्थना निवेदन नहीं मिला।' : 'No prayer requests found.'}
          </div>
        ) : (
          <div className="space-y-4">
            {visibleRequests.map((item) => {
              const isMine = item.ownerId === firebaseUser?.uid;
              const createdMs = Date.parse(item.createdAt || '');
              const isExpiredEmergency =
                Boolean(item.isEmergency) && Number.isFinite(createdMs) && Date.now() - createdMs >= 5 * 60 * 1000;
              const canSeeAddress = isPastorOrAdmin || isMine;
              const canSeeMobile = isAdmin;
              const canDeleteCard = isPastorOrAdmin || isMine;
              const isConfirmingDel = confirmDeleteId === item.id;
              const isDeletingThis = deletingId === item.id;
              const requesterAvatar = resolveOwnerAvatar(
                item.ownerId,
                ownerAvatarMap,
                firebaseUser?.uid,
                profile?.avatarUrl,
              );
              return (
                <article
                  key={item.id}
                  className={`rounded-2xl bg-white dark:bg-[#191C20] p-5 space-y-3 border ${
                    item.isEmergency && !item.reminderStopped && !isExpiredEmergency
                      ? 'border-red-300 dark:border-red-800'
                      : 'border-[#E7E1D7] dark:border-[#2A2E35]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-[#181B20] dark:text-white flex flex-wrap items-center gap-2">
                        <UserAvatar
                          name={item.name}
                          avatarUrl={requesterAvatar}
                          size="sm"
                          onClick={
                            requesterAvatar
                              ? () =>
                                  setPreviewAsset({
                                    url: requesterAvatar,
                                    name: `${item.name} DP`,
                                    kind: 'image',
                                  })
                              : undefined
                          }
                          title={
                            requesterAvatar
                              ? lang === 'hi' ? 'प्रोफ़ाइल फोटो देखें' : 'Preview DP'
                              : undefined
                          }
                        />
                        {item.isEmergency && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold">
                            <Siren className="w-3 h-3" />
                            {lang === 'hi' ? 'आपातकालीन' : 'Emergency'}
                          </span>
                        )}
                        <span>{item.name}</span>
                        {isMine && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#1E3A5F]/10 text-[#1E3A5F] dark:text-[#E5CFA3] text-[10px] font-semibold">
                            <UserCheck className="w-3 h-3" />
                            {lang === 'hi' ? 'आपकी प्रार्थना' : 'Yours'}
                          </span>
                        )}
                        {!item.isPrivate ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium">
                            <Globe2 className="w-3 h-3" />
                            {lang === 'hi' ? 'सार्वजनिक' : 'Public'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[10px] font-medium">
                            <Lock className="w-3 h-3" />
                            {lang === 'hi' ? 'निजी' : 'Private'}
                          </span>
                        )}
                      </h3>
                      <div className="text-xs text-[#78808E] mt-1 flex flex-wrap items-center gap-1.5">
                        <span>{formatDate(item.createdAt)}</span>
                        {formatTime(item.createdAt) && (
                          <>
                            <span>·</span>
                            <span>{formatTime(item.createdAt)}</span>
                          </>
                        )}
                        <span>·</span>
                        <span className="capitalize font-medium text-[#1E3A5F] dark:text-[#C59D5F]">
                          {item.status === 'submitted'
                            ? lang === 'hi'
                              ? 'प्राप्त'
                              : 'Submitted'
                            : lang === 'hi'
                              ? 'प्रार्थना जारी'
                              : 'Praying'}
                        </span>
                      </div>
                      {((canSeeMobile && item.mobile) || (canSeeAddress && item.address)) && (
                        <div className="text-[11px] text-[#5B6270] dark:text-slate-400 mt-1 flex flex-wrap items-center gap-3">
                          {canSeeMobile && item.mobile && (
                            <span className="inline-flex items-center gap-1">
                              <Phone className="w-3 h-3" /> {item.mobile}
                            </span>
                          )}
                          {canSeeAddress && item.address && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3 h-3" /> {item.address}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    {canDeleteCard && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isConfirmingDel ? (
                          <>
                            {isPastorOrAdmin && (
                              <button
                                type="button"
                                disabled={isDeletingThis}
                                onClick={() => void handleDeletePrayer(item, 'trash')}
                                className="px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                {lang === 'hi' ? 'ट्रैश' : 'Trash'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => void handleDeletePrayer(item, 'permanent')}
                              className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              {isDeletingThis
                                ? lang === 'hi' ? 'हटा रहे हैं...' : 'Deleting...'
                                : lang === 'hi' ? 'पक्का हटाएं' : 'Delete'}
                            </button>
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[11px] cursor-pointer"
                            >
                              {lang === 'hi' ? 'रद्द' : 'Cancel'}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer text-[11px] font-medium"
                            title={lang === 'hi' ? 'प्रार्थना निवेदन हटाएं' : 'Delete prayer request'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">{lang === 'hi' ? 'हटाएं' : 'Delete'}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <p className="text-sm text-[#2A303B] dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {item.details}
                  </p>

                  {item.attachmentUrl &&
                    isSafeUrl(item.attachmentUrl) &&
                    (() => {
                      const kind = inferMediaKind(item.attachmentType, item.attachmentName, item.attachmentUrl);
                      return (
                        <div className="pt-1 space-y-2">
                          {kind === 'image' && (
                            <MediaImage
                              url={item.attachmentUrl}
                              alt={item.attachmentName || 'Attachment'}
                              onClick={() =>
                                setPreviewAsset({
                                  url: item.attachmentUrl!,
                                  name: item.attachmentName || 'Attachment',
                                  mimeType: item.attachmentType,
                                  kind: 'image',
                                })
                              }
                              className="max-h-56 rounded-xl object-cover cursor-pointer"
                            />
                          )}
                          {kind === 'audio' && <MediaAudio url={item.attachmentUrl} className="w-full" />}
                          {kind === 'video' && (
                            <MediaVideo
                              url={item.attachmentUrl}
                              name={item.attachmentName}
                              className="w-full max-h-64 rounded-xl"
                            />
                          )}
                          {(kind === 'pdf' || kind === 'file') && (
                            <div className="flex items-center gap-2.5">
                              <MediaThumbnailCard
                                url={item.attachmentUrl}
                                name={item.attachmentName}
                                mimeType={item.attachmentType}
                                lang={lang}
                                size="sm"
                                onPreview={(asset) => setPreviewAsset(asset)}
                              />
                              <span className="text-xs font-medium truncate">
                                {item.attachmentName || 'Attachment'}
                              </span>
                            </div>
                          )}
                          <div className="flex items-center gap-4">
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewAsset({
                                  url: item.attachmentUrl!,
                                  name: item.attachmentName || 'Attachment',
                                  mimeType: item.attachmentType,
                                  kind,
                                })
                              }
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F] dark:text-[#C59D5F] hover:underline cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              {lang === 'hi' ? 'प्रीव्यू देखें' : 'Preview'}
                            </button>
                            {isAdmin && (
                              <MediaDownloadButton
                                url={item.attachmentUrl}
                                filename={item.attachmentName}
                                mimeType={item.attachmentType}
                                label={lang === 'hi' ? 'डाउनलोड' : 'Download'}
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6270] dark:text-slate-300 hover:underline"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })()}

                  {item.responseText && (
                    <div className="rounded-xl bg-[#F4F6F9] dark:bg-[#13171D] p-3.5 text-xs text-[#2A303B] dark:text-slate-200">
                      <div className="font-semibold text-[#1E3A5F] dark:text-[#C59D5F] mb-1">
                        {lang === 'hi' ? 'पास्टर/एडमिन उत्तर' : 'Pastor/Admin Response'} · {item.respondedBy}
                      </div>
                      {item.responseText}
                    </div>
                  )}

                  {item.isEmergency && firebaseUser && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-red-100 dark:border-red-900/40">
                      <span className="text-[11px] font-medium text-[#5B6270] dark:text-slate-400">
                        {lang === 'hi'
                          ? `${(item.acceptedBy || []).length} लोगों ने स्वीकार किया`
                          : `${(item.acceptedBy || []).length} accepted`}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {item.reminderStopped ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                            <BellOff className="w-3.5 h-3.5" />
                            {lang === 'hi'
                              ? `सभी के लिए रिमाइंडर बंद${item.reminderStoppedBy ? ` (${item.reminderStoppedBy})` : ''}`
                              : `Stopped for all${item.reminderStoppedBy ? ` (${item.reminderStoppedBy})` : ''}`}
                          </span>
                        ) : isExpiredEmergency ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                            <BellOff className="w-3.5 h-3.5" />
                            {lang === 'hi'
                              ? '5 मिनट पूर्ण · रिमाइंडर स्वतः बंद'
                              : '5m elapsed · Reminder auto-stopped'}
                          </span>
                        ) : (
                          <>
                            {isMine ? (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                                <BellOff className="w-3.5 h-3.5" />
                                {lang === 'hi'
                                  ? 'आपका अनुरोध (आपको रिमाइंडर नहीं बजेगा)'
                                  : 'Your request (silent for you)'}
                              </span>
                            ) : (item.acceptedBy || []).includes(firebaseUser.uid) ? (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="w-4 h-4" />
                                {lang === 'hi' ? 'स्वीकार किया गया' : 'Accepted'}
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleAcceptEmergencyCard(item)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {lang === 'hi' ? 'स्वीकार करें (अलर्ट रोकें)' : 'Accept (Stop Alert)'}
                              </button>
                            )}
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => void handleStopEmergencyCard(item)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                              >
                                <BellOff className="w-3.5 h-3.5" />
                                {lang === 'hi' ? 'सबका रिमाइंडर बंद करें' : 'Stop Reminder for All'}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {isPastorOrAdmin && (
                    <div className="pt-2 border-t border-[#EFECE6] dark:border-[#262B32] flex flex-col sm:flex-row gap-2">
                      <input
                        value={replyDrafts[item.id] ?? item.responseText ?? ''}
                        onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        placeholder={lang === 'hi' ? 'प्रोत्साहन या संदेश लिखें (वैकल्पिक)...' : 'Write encouragement or message (optional)...'}
                        className="flex-1 h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleRespond(item)}
                        className="px-3.5 py-1.5 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer whitespace-nowrap"
                      >
                        {lang === 'hi' ? 'स्वीकार करें (प्रार्थना जारी)' : 'Accept & Pray'}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <MediaPreviewModal
        asset={previewAsset}
        lang={lang}
        onClose={() => setPreviewAsset(null)}
      />

      {editingFile && (
        <MediaEditorModal
          file={editingFile}
          lang={lang}
          onClose={() => setEditingFile(null)}
          onSave={(edited) => {
            setFile(edited);
            setEditingFile(null);
          }}
        />
      )}
    </div>
  );
};
