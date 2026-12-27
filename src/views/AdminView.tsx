import React, { useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  BellOff,
  Calendar,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  HandCoins,
  HeartHandshake,
  HelpCircle,
  Info,
  Lock,
  MapPin,
  Phone,
  Plus,
  PowerOff,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Siren,
  Smartphone,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { deletePrivateContact, loadPrivateContactsMap } from '../lib/privateContacts';
import { stopEmergencyPushReminder } from '../lib/backgroundPush';
import { notifyPrayerAcceptedToRequester } from '../lib/prayerResponseAlert';
import { formatDate, formatTime, isSafeUrl, logActivity, ROLE_LABELS, softDeleteToRecycleBin } from '../lib/utils';
import { useApp } from '../components/AppContext';
import {
  MediaDownloadButton,
  MediaPreviewModal,
  MediaThumbnailCard,
  type PreviewAsset,
} from '../components/MediaPreview';
import { buildReceiptPageUrl, ReceiptModal } from '../components/ReceiptModal';
import { AdminCallsChatsPanel } from '../components/AdminCallsChatsPanel';
import { AdminSoundSettingsPanel } from '../components/AdminSoundSettingsPanel';
import { AdminApkPanel } from '../components/AdminApkPanel';
import { UserAvatar } from '../components/UserAvatar';
import { MemberProfileModal } from '../components/MemberProfileModal';
import type {
  ActivityLog,
  Donation,
  ModerationReport,
  PrayerRequest,
  PublicProfile,
  RecycleBinItem,
  SupportRequest,
  UserAccount,
  UserRole,
} from '../types/models';

export const AdminView: React.FC = () => {
  const {
    authReady,
    isAdmin,
    isSuperAdmin,
    firebaseUser,
    profile,
    lang,
    notify,
    setActiveTab,
    lockdownEnabled,
    toggleLockdown,
  } = useApp();
  const [lockdownBusy, setLockdownBusy] = useState(false);
  const [tab, setTab] = useState<'members' | 'giving' | 'prayers' | 'support' | 'calls_chats' | 'tones' | 'reports' | 'trash' | 'logs' | 'setup'>('members');
  const [callsChatsCount, setCallsChatsCount] = useState<{ calls: number; chats: number } | null>(null);
  const [recoverJumpUid, setRecoverJumpUid] = useState<string | null>(null);

  const [members, setMembers] = useState<UserAccount[]>([]);
  const memberByUid = React.useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);
  const [prayers, setPrayers] = useState<PrayerRequest[]>([]);
  const [prayersLoadError, setPrayersLoadError] = useState('');
  const [prayerFilter, setPrayerFilter] = useState<'all' | 'emergency' | 'normal' | 'active_reminder' | 'private'>('all');
  const [prayerSearch, setPrayerSearch] = useState('');
  const [prayerReplyMap, setPrayerReplyMap] = useState<Record<string, string>>({});
  const [confirmPermDeletePrayerId, setConfirmPermDeletePrayerId] = useState<string | null>(null);
  const [confirmClearOldPrayers, setConfirmClearOldPrayers] = useState(false);
  const [clearingOldPrayersBusy, setClearingOldPrayersBusy] = useState(false);
  const [prayerActionBusyId, setPrayerActionBusyId] = useState<string | null>(null);
  const [donationsList, setDonationsList] = useState<Donation[]>([]);
  const [givingKindTab, setGivingKindTab] = useState<'donation' | 'tithing'>('donation');
  const [givingStatusFilter, setGivingStatusFilter] = useState<'all' | 'pending' | 'successful' | 'rejected'>('all');
  const [givingSearch, setGivingSearch] = useState('');
  const [previewDonation, setPreviewDonation] = useState<Donation | null>(null);
  const [previewAsset, setPreviewAsset] = useState<PreviewAsset | null>(null);
  const [inspectMemberUid, setInspectMemberUid] = useState<string | null>(null);
  const [inspectMemberInitial, setInspectMemberInitial] = useState<PublicProfile | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Donation | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Donation | null>(null);
  const [givingActionBusy, setGivingActionBusy] = useState(false);

  const openMemberProfilePreview = (m: UserAccount) => {
    setInspectMemberInitial({
      uid: m.uid,
      memberCode: m.memberCode,
      fullName: m.fullName,
      role: m.role,
      status: m.status,
      avatarUrl: m.avatarUrl,
      onlineVisibility: m.onlineVisibility ?? true,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
    });
    setInspectMemberUid(m.uid);
  };

  // Support tickets state
  const [supportTickets, setSupportTickets] = useState<SupportRequest[]>([]);
  const [supportLoadError, setSupportLoadError] = useState('');
  const [supportFilter, setSupportFilter] = useState<'all' | 'open' | 'in_progress' | 'resolved'>('all');
  const [newTicketOpen, setNewTicketOpen] = useState(false);
  const [newTicketSubject, setNewTicketSubject] = useState('');
  const [newTicketMessage, setNewTicketMessage] = useState('');
  const [creatingTicket, setCreatingTicket] = useState(false);
  const [supportBusyId, setSupportBusyId] = useState<string | null>(null);

  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [reportFilter, setReportFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [confirmDeleteReportId, setConfirmDeleteReportId] = useState<string | null>(null);
  const [confirmDeleteResolvedReports, setConfirmDeleteResolvedReports] = useState(false);
  const [deletingReportBusy, setDeletingReportBusy] = useState(false);
  const [trashItems, setTrashItems] = useState<RecycleBinItem[]>([]);

  // Audit logs state & deletion controls
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [logsLoadError, setLogsLoadError] = useState('');
  const [logSearch, setLogSearch] = useState('');
  const [selectedLogIds, setSelectedLogIds] = useState<Set<string>>(new Set());
  const [pendingLogDelete, setPendingLogDelete] = useState<{ ids: string[]; label: string } | null>(null);
  const [deletingLogsBusy, setDeletingLogsBusy] = useState(false);

  const [integrations, setIntegrations] = useState<{
    razorpayConfigured: boolean;
    licensedAudioBibleConfigured: boolean;
    webRtcSignalingReady: boolean;
    fileStorageReady: boolean;
  } | null>(null);
  const [replyMap, setReplyMap] = useState<Record<string, string>>({});
  const [memberSearch, setMemberSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'admins' | 'pastor' | 'member'>('all');
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [adminReadLimited, setAdminReadLimited] = useState(false);

  const loadAdminData = useCallback(async () => {
    if (!authReady || !firebaseUser || !isAdmin) return;
    setRefreshing(true);
    let permDenied = false;
    try {
      const mSnap = await getDocs(query(collection(db, 'users'), limit(200)));
      setMembers(mSnap.docs.map((d) => d.data() as UserAccount));
    } catch (err) {
      console.error('Members load error:', err);
      if (err instanceof Error && err.message.toLowerCase().includes('permission')) permDenied = true;
    }
    let contactsMap = new Map<string, string>();
    try {
      contactsMap = await loadPrivateContactsMap(true);
    } catch {
      contactsMap = new Map<string, string>();
    }
    try {
      const [pSnap, eSnap] = await Promise.all([
        getDocs(query(collection(db, 'prayerRequests'), limit(200))),
        getDocs(query(collection(db, 'prayerRequests'), where('isEmergency', '==', true), limit(80))),
      ]);
      const merged = new Map<string, PrayerRequest>();
      pSnap.docs.forEach((d) => {
        const raw = d.data() as Omit<PrayerRequest, 'id'>;
        merged.set(d.id, {
          id: d.id,
          ...raw,
          mobile: contactsMap.get(`prayer:${d.id}`) || raw.mobile || '',
        });
      });
      eSnap.docs.forEach((d) => {
        const raw = d.data() as Omit<PrayerRequest, 'id'>;
        merged.set(d.id, {
          id: d.id,
          ...raw,
          mobile: contactsMap.get(`prayer:${d.id}`) || raw.mobile || '',
        });
      });
      setPrayers(
        Array.from(merged.values())
          .filter((p) => !p.isDeleted)
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
      );
      setPrayersLoadError('');
    } catch (err) {
      console.error('Admin prayers load error:', err);
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('permission')) permDenied = true;
      setPrayersLoadError(msg);
    }
    try {
      const dSnap = await getDocs(query(collection(db, 'donations'), limit(200)));
      const dList = dSnap.docs
        .map((d) => {
          const raw = d.data() as Omit<Donation, 'id'>;
          return {
            id: d.id,
            ...raw,
            mobile: contactsMap.get(`donation:${d.id}`) || raw.mobile || '',
          };
        })
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      setDonationsList(dList);
    } catch (err) {
      console.error('Admin donations load error:', err);
      if (err instanceof Error && err.message.toLowerCase().includes('permission')) permDenied = true;
    }
    try {
      const sSnap = await getDocs(query(collection(db, 'supportRequests'), limit(100)));
      setSupportTickets(
        sSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportRequest, 'id'>) }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
      );
      setSupportLoadError('');
    } catch (err) {
      console.error('Support load error:', err);
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('permission')) permDenied = true;
      setSupportLoadError(msg);
    }
    try {
      const rSnap = await getDocs(query(collection(db, 'reports'), limit(80)));
      setReports(
        rSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ModerationReport, 'id'>) }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
      );
    } catch (err) {
      console.error('Reports load error:', err);
      if (err instanceof Error && err.message.toLowerCase().includes('permission')) permDenied = true;
    }
    try {
      const tSnap = await getDocs(query(collection(db, 'recycleBin'), limit(80)));
      setTrashItems(
        tSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<RecycleBinItem, 'id'>) }))
          .sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || '')),
      );
    } catch (err) {
      console.error('Recycle bin load error:', err);
      if (err instanceof Error && err.message.toLowerCase().includes('permission')) permDenied = true;
    }
    try {
      const lSnap = await getDocs(query(collection(db, 'activityLogs'), limit(200)));
      setLogs(
        lSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityLog, 'id'>) }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
      );
      setLogsLoadError('');
    } catch (err) {
      console.error('Logs load error:', err);
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('permission')) permDenied = true;
      setLogsLoadError(msg);
    } finally {
      setAdminReadLimited(permDenied);
      setRefreshing(false);
    }
  }, [authReady, firebaseUser, isAdmin]);

  useEffect(() => {
    loadAdminData();
    fetch('/api/system/integrations')
      .then((r) => r.json())
      .then((d) => setIntegrations(d))
      .catch(() => {});
  }, [loadAdminData]);

  // Real-time listeners for Support Tickets & Audit Logs so changes appear live immediately
  const adminUid = firebaseUser?.uid || null;
  useEffect(() => {
    if (!authReady || !adminUid || !isAdmin) return;

    const unsubSupport = onSnapshot(
      query(collection(db, 'supportRequests'), limit(100)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportRequest, 'id'>) }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setSupportTickets(list);
        setSupportLoadError('');
      },
      (err) => {
        setSupportLoadError(err instanceof Error ? err.message : String(err));
        try {
          handleFirestoreError(err, OperationType.LIST, 'supportRequests');
        } catch {
          // logged
        }
      },
    );

    const unsubLogs = onSnapshot(
      query(collection(db, 'activityLogs'), limit(200)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityLog, 'id'>) }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setLogs(list);
        setLogsLoadError('');
        setSelectedLogIds((prev) => {
          const valid = new Set(list.map((l) => l.id));
          const next = new Set<string>();
          prev.forEach((id) => {
            if (valid.has(id)) next.add(id);
          });
          return next;
        });
      },
      (err) => {
        setLogsLoadError(err instanceof Error ? err.message : String(err));
        try {
          handleFirestoreError(err, OperationType.LIST, 'activityLogs');
        } catch {
          // logged
        }
      },
    );

    const unsubPrayers = onSnapshot(
      query(collection(db, 'prayerRequests'), limit(200)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<PrayerRequest, 'id'>) }))
          .filter((p) => !p.isDeleted)
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setPrayers(list);
        setPrayersLoadError('');
      },
      (err) => {
        setPrayersLoadError(err instanceof Error ? err.message : String(err));
        try {
          handleFirestoreError(err, OperationType.LIST, 'prayerRequests');
        } catch {
          // logged
        }
      },
    );

    return () => {
      unsubSupport();
      unsubLogs();
      unsubPrayers();
    };
  }, [authReady, adminUid, isAdmin]);

  if (!isAdmin) {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-8 text-center">
        <ShieldCheck className="w-8 h-8 mx-auto text-slate-400 mb-2" />
        <h2 className="text-lg font-semibold">
          {lang === 'hi' ? 'एडमिन अनुमति आवश्यक है' : 'Admin Access Required'}
        </h2>
        <p className="text-sm text-[#5B6270] mt-1">
          {lang === 'hi' ? 'यह अनुभाग केवल अधिकृत एडमिन और सुपर एडमिन के लिए है।' : 'This area is restricted to authorized Admins and Super Admins.'}
        </p>
      </div>
    );
  }

  const updateMemberStatus = async (m: UserAccount, status: UserAccount['status']) => {
    if (!firebaseUser || !profile) return;
    if (m.uid === firebaseUser.uid && status !== 'active') {
      notify(
        lang === 'hi'
          ? 'आप अपना स्वयं का एडमिन खाता निलंबित या हटा नहीं सकते।'
          : 'You cannot suspend or delete your own admin account.',
        'error',
      );
      return;
    }
    if (m.role === 'super_admin' && !isSuperAdmin) {
      notify(
        lang === 'hi' ? 'सुपर एडमिन खाते को केवल सुपर एडमिन बदल सकते हैं।' : 'Only a Super Admin can modify a Super Admin account.',
        'error',
      );
      return;
    }
    setBusyUid(m.uid);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'users', m.uid), { status, updatedAt: now });
      await updateDoc(doc(db, 'publicProfiles', m.uid), { status, updatedAt: now }).catch(() => {});
      await logActivity({
        actorId: firebaseUser.uid,
        actorName: profile.fullName,
        action: `MEMBER_${status.toUpperCase()}`,
        entityType: 'users',
        entityId: m.uid,
        summary: `Changed ${m.fullName} status to ${status}`,
      });
      notify(`${m.fullName} → ${status}`, 'success');
      await loadAdminData();
    } catch (err) {
      console.error('Status update error:', err);
      notify(lang === 'hi' ? 'स्थिति अपडेट नहीं हो सकी।' : 'Failed to update member status.', 'error');
    } finally {
      setBusyUid(null);
    }
  };

  const updateMemberRole = async (m: UserAccount, newRole: UserRole) => {
    if (!firebaseUser || !profile) return;
    if (newRole === 'super_admin' && !isSuperAdmin) {
      notify(lang === 'hi' ? 'केवल सुपर एडमिन यह भूमिका दे सकते हैं।' : 'Only a Super Admin can assign Super Admin.', 'error');
      return;
    }
    if (m.role === 'super_admin' && !isSuperAdmin) {
      notify(lang === 'hi' ? 'सुपर एडमिन की भूमिका केवल सुपर एडमिन बदल सकते हैं।' : 'Only a Super Admin can change a Super Admin role.', 'error');
      return;
    }
    if (m.uid === firebaseUser.uid && isSuperAdmin && newRole !== 'super_admin') {
      notify(
        lang === 'hi'
          ? 'सुरक्षा के लिए आप अपनी सुपर एडमिन भूमिका नहीं हटा सकते।'
          : 'For safety, you cannot remove your own Super Admin role.',
        'error',
      );
      return;
    }
    setBusyUid(m.uid);
    try {
      const now = new Date().toISOString();
      await setDoc(doc(db, 'userRoles', m.uid), {
        uid: m.uid,
        role: newRole,
        assignedBy: firebaseUser.uid,
        updatedAt: now,
      });
      await updateDoc(doc(db, 'users', m.uid), { role: newRole, updatedAt: now });
      await updateDoc(doc(db, 'publicProfiles', m.uid), { role: newRole, updatedAt: now }).catch(() => {});
      await logActivity({
        actorId: firebaseUser.uid,
        actorName: profile.fullName,
        action: 'ROLE_UPDATED',
        entityType: 'userRoles',
        entityId: m.uid,
        summary: `Assigned role ${newRole} to ${m.fullName}`,
      });
      const roleLabel = ROLE_LABELS[newRole]?.[lang] || newRole;
      notify(
        lang === 'hi' ? `${m.fullName} को अब "${roleLabel}" बना दिया गया है।` : `${m.fullName} is now ${roleLabel}.`,
        'success',
      );
      await loadAdminData();
    } catch (err) {
      console.error('Role update error:', err);
      notify(lang === 'hi' ? 'भूमिका बदलने में त्रुटि हुई।' : 'Failed to update role. Check permissions.', 'error');
    } finally {
      setBusyUid(null);
    }
  };

  const adminCount = members.filter((m) => m.role === 'admin' || m.role === 'super_admin').length;
  const danDonations = donationsList.filter((d) => d.kind !== 'tithing');
  const tithingDonations = donationsList.filter((d) => d.kind === 'tithing');
  const danVerifiedTotal = danDonations
    .filter((d) => d.status === 'successful')
    .reduce((acc, d) => acc + Number(d.amount || 0), 0);
  const tithingVerifiedTotal = tithingDonations
    .filter((d) => d.status === 'successful')
    .reduce((acc, d) => acc + Number(d.amount || 0), 0);
  const danPendingCount = danDonations.filter((d) => d.status === 'pending').length;
  const tithingPendingCount = tithingDonations.filter((d) => d.status === 'pending').length;

  const activeGivingSource = givingKindTab === 'tithing' ? tithingDonations : danDonations;
  const filteredAdminGiving = activeGivingSource.filter((d) => {
    if (givingStatusFilter !== 'all' && d.status !== givingStatusFilter) return false;
    const q = givingSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (d.receiptNumber || '').toLowerCase().includes(q) ||
      (d.donorName || '').toLowerCase().includes(q) ||
      (d.mobile || '').toLowerCase().includes(q) ||
      (d.address || '').toLowerCase().includes(q)
    );
  });

  const executeAdminDonationStatus = async (item: Donation, nextStatus: 'successful' | 'rejected', rejectionNote = '') => {
    if (!firebaseUser) return;
    if (item.status === 'successful' && !isSuperAdmin) {
      notify(
        lang === 'hi'
          ? 'सत्यापित दान को केवल सुपर एडमिन ही अस्वीकृत कर सकता है।'
          : 'Only Super Admin can unverify an already verified donation.',
        'error',
      );
      return;
    }
    const cleanNote = rejectionNote.trim().slice(0, 500);
    const verifier = (profile?.fullName || firebaseUser.displayName || 'Admin').trim().slice(0, 120) || 'Admin';
    setGivingActionBusy(true);
    try {
      await updateDoc(doc(db, 'donations', item.id), {
        status: nextStatus,
        verifiedBy: verifier,
        ...(cleanNote ? { notes: cleanNote } : {}),
        updatedAt: new Date().toISOString(),
      });
      await logActivity({
        actorId: firebaseUser.uid,
        actorName: verifier,
        action: `DONATION_${nextStatus.toUpperCase()}`,
        entityType: 'donations',
        entityId: item.id,
        summary: `${item.receiptNumber} (${item.kind}) marked ${nextStatus}${cleanNote ? ` (${cleanNote})` : ''}`,
      });
      notify(
        lang === 'hi'
          ? `${item.receiptNumber} की स्थिति "${nextStatus === 'successful' ? 'सत्यापित' : 'अस्वीकृत'}" अपडेट हुई।`
          : `Updated ${item.receiptNumber} → ${nextStatus}`,
        'success',
      );
      setRejectTarget(null);
      setRejectReason('');
      await loadAdminData();
    } catch (err) {
      console.error('Admin donation status error:', err);
      notify(lang === 'hi' ? 'स्थिति अपडेट नहीं हो सकी।' : 'Could not update donation status.', 'error');
    } finally {
      setGivingActionBusy(false);
    }
  };

  const handleAdminDonationStatus = (item: Donation, nextStatus: 'successful' | 'rejected') => {
    if (nextStatus === 'rejected') {
      setRejectTarget(item);
      setRejectReason('');
      return;
    }
    void executeAdminDonationStatus(item, 'successful');
  };

  const executeDeleteDonation = async (item: Donation) => {
    if (!isSuperAdmin) return;
    setGivingActionBusy(true);
    try {
      await deleteDoc(doc(db, 'donations', item.id));
      void deletePrivateContact(isAdmin, 'donation', item.id);
      notify(lang === 'hi' ? 'रसीद हटा दी गई।' : 'Receipt deleted.', 'success');
      setDeleteTarget(null);
      await loadAdminData();
    } catch (e) {
      console.error(e);
      notify(lang === 'hi' ? 'रसीद नहीं हटाई जा सकी।' : 'Failed to delete.', 'error');
    } finally {
      setGivingActionBusy(false);
    }
  };

  const filteredMembers = members.filter((m) => {
    if (roleFilter === 'admins' && m.role !== 'admin' && m.role !== 'super_admin') return false;
    if (roleFilter === 'pastor' && m.role !== 'pastor') return false;
    if (roleFilter === 'member' && m.role !== 'member') return false;
    const q = memberSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (m.fullName || '').toLowerCase().includes(q) ||
      (m.email || '').toLowerCase().includes(q) ||
      (m.mobile || '').toLowerCase().includes(q) ||
      (m.memberCode || '').toLowerCase().includes(q)
    );
  });

  const restoreItem = async (item: RecycleBinItem) => {
    try {
      await updateDoc(doc(db, item.collectionName, item.docId), {
        isDeleted: false,
        updatedAt: new Date().toISOString(),
      });
      await deleteDoc(doc(db, 'recycleBin', item.id));
      if (firebaseUser && profile) {
        await logActivity({
          actorId: firebaseUser.uid,
          actorName: profile.fullName,
          action: 'RESTORE',
          entityType: item.collectionName,
          entityId: item.docId,
          summary: `Restored "${item.title}"`,
        });
      }
      notify(lang === 'hi' ? 'सामग्री पुनर्स्थापित की गई।' : 'Item restored.', 'success');
      await loadAdminData();
    } catch (err) {
      console.error('Restore item error:', err);
      notify(lang === 'hi' ? 'सामग्री पुनर्स्थापित नहीं हो सकी।' : 'Could not restore item.', 'error');
    }
  };

  const purgeItem = async (item: RecycleBinItem) => {
    if (item.collectionName === 'donations' && !isSuperAdmin) {
      notify(lang === 'hi' ? 'वित्तीय रिकॉर्ड केवल सुपर एडमिन हटा सकते हैं।' : 'Financial records are protected.', 'error');
      return;
    }
    try {
      await deleteDoc(doc(db, item.collectionName, item.docId));
      if (item.collectionName === 'prayerRequests') void deletePrivateContact(isAdmin, 'prayer', item.docId);
      else if (item.collectionName === 'donations') void deletePrivateContact(isAdmin, 'donation', item.docId);
      else if (item.collectionName === 'samajSeva') void deletePrivateContact(isAdmin, 'samajseva', item.docId);
      await deleteDoc(doc(db, 'recycleBin', item.id));
      if (firebaseUser && profile) {
        await logActivity({
          actorId: firebaseUser.uid,
          actorName: profile.fullName,
          action: 'PERMANENT_DELETE',
          entityType: item.collectionName,
          entityId: item.docId,
          summary: `Permanently deleted "${item.title}"`,
        });
      }
      notify(lang === 'hi' ? 'स्थायी रूप से हटाया गया।' : 'Permanently deleted.', 'info');
      await loadAdminData();
    } catch (err) {
      console.error('Purge item error:', err);
      notify(lang === 'hi' ? 'स्थायी रूप से हटाया नहीं जा सका।' : 'Could not permanently delete item.', 'error');
    }
  };

  const isEmergencyPrayerActive = (p: PrayerRequest) => {
    if (!p.isEmergency || p.reminderStopped) return false;
    const createdMs = Date.parse(p.createdAt || '');
    return !Number.isFinite(createdMs) || Date.now() - createdMs < 5 * 60 * 1000;
  };
  const activeEmergencyPrayers = prayers.filter(isEmergencyPrayerActive);

  const stopLinkedNotificationReminders = async (item: PrayerRequest, markDeleted = false) => {
    if (!firebaseUser) return;
    const adminName = (profile?.fullName || firebaseUser.displayName || 'Admin').trim().slice(0, 120);
    const now = new Date().toISOString();
    const nSnap = await getDocs(
      query(collection(db, 'notifications'), where('sourceId', '==', item.id), limit(5)),
    ).catch(() => null);
    if (!nSnap) return;
    for (const dSnap of nSnap.docs) {
      const nData = dSnap.data();
      if (nData.sourceType !== 'prayer') continue;
      if (item.isEmergency) {
        stopEmergencyPushReminder({
          notifId: dSnap.id,
          uid: firebaseUser.uid,
          stoppedBy: adminName,
          audience: nData.targetUserId === 'admins' ? 'admins' : 'all',
        });
      }
      await updateDoc(doc(db, 'notifications', dSnap.id), {
        ...(item.isEmergency
          ? {
              reminderStopped: true,
              reminderStoppedBy: adminName,
              reminderStoppedAt: now,
              acceptedBy: arrayUnion(firebaseUser.uid),
            }
          : {}),
        ...(markDeleted ? { isDeleted: true } : {}),
        readBy: arrayUnion(firebaseUser.uid),
        updatedAt: now,
      }).catch(() => {});
    }
  };

  const handleStopEmergencyPrayerReminder = async (item: PrayerRequest) => {
    if (!firebaseUser || !isAdmin) return;
    const adminName = (profile?.fullName || firebaseUser.displayName || 'Admin').trim().slice(0, 120);
    const now = new Date().toISOString();
    setPrayerActionBusyId(item.id);
    try {
      await updateDoc(doc(db, 'prayerRequests', item.id), {
        reminderStopped: true,
        reminderStoppedBy: adminName,
        reminderStoppedAt: now,
        acceptedBy: arrayUnion(firebaseUser.uid),
        updatedAt: now,
      });
      await stopLinkedNotificationReminders(item, false);
      setPrayers((prev) =>
        prev.map((p) =>
          p.id === item.id
            ? { ...p, reminderStopped: true, reminderStoppedBy: adminName, reminderStoppedAt: now }
            : p,
        ),
      );
      notify(
        lang === 'hi'
          ? 'सभी उपयोगकर्ताओं के लिए 30-सेकंड का आपातकालीन रिमाइंडर बंद कर दिया गया।'
          : '30-second emergency reminder stopped for all users.',
        'success',
      );
    } catch (err) {
      console.error('Stop emergency reminder error:', err);
      notify(lang === 'hi' ? 'रिमाइंडर बंद नहीं हो सका।' : 'Could not stop reminder.', 'error');
    } finally {
      setPrayerActionBusyId(null);
    }
  };

  const handleStopAllEmergencyPrayerReminders = async () => {
    for (const p of activeEmergencyPrayers) {
      await handleStopEmergencyPrayerReminder(p);
    }
  };

  const handleSoftDeleteAdminPrayer = async (item: PrayerRequest) => {
    if (!firebaseUser || !profile) return;
    setPrayerActionBusyId(item.id);
    try {
      if (item.isEmergency && !item.reminderStopped) {
        await updateDoc(doc(db, 'prayerRequests', item.id), {
          reminderStopped: true,
          reminderStoppedBy: (profile.fullName || 'Admin').slice(0, 120),
          reminderStoppedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
        await stopLinkedNotificationReminders(item, true);
      }
      await softDeleteToRecycleBin({
        collectionName: 'prayerRequests',
        docId: item.id,
        title: `${item.isEmergency ? 'Emergency Prayer' : 'Prayer'}: ${item.name}`,
        deletedBy: firebaseUser.uid,
        deletedByName: profile.fullName || 'Admin',
      });
      notify(lang === 'hi' ? 'प्रार्थना रीसायकल बिन में भेजी गई।' : 'Moved to Recycle Bin.', 'info');
      await loadAdminData();
    } catch (err) {
      console.error('Admin prayer delete error:', err);
      notify(lang === 'hi' ? 'प्रार्थना हटाई नहीं जा सकी।' : 'Could not delete prayer.', 'error');
    } finally {
      setPrayerActionBusyId(null);
    }
  };

  const handlePermanentDeleteAdminPrayer = async (item: PrayerRequest) => {
    if (!firebaseUser || !profile) return;
    setPrayerActionBusyId(item.id);
    try {
      await stopLinkedNotificationReminders(item, true);
      await deleteDoc(doc(db, 'prayerRequests', item.id));
      void deletePrivateContact(isAdmin, 'prayer', item.id);
      await logActivity({
        actorId: firebaseUser.uid,
        actorName: profile.fullName || 'Admin',
        action: 'PERMANENT_DELETE',
        entityType: 'prayerRequests',
        entityId: item.id,
        summary: `Permanently deleted ${item.isEmergency ? 'emergency ' : ''}prayer by ${item.name}`,
      });
      setConfirmPermDeletePrayerId(null);
      setPrayers((prev) => prev.filter((p) => p.id !== item.id));
      notify(lang === 'hi' ? 'प्रार्थना निवेदन स्थायी रूप से हटाया गया।' : 'Prayer request permanently deleted.', 'info');
    } catch (err) {
      console.error('Permanent prayer delete error:', err);
      notify(lang === 'hi' ? 'प्रार्थना स्थायी रूप से हटाई नहीं जा सकी।' : 'Could not permanently delete prayer.', 'error');
    } finally {
      setPrayerActionBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E3A5F] dark:text-[#E5CFA3] mb-1">
            <ShieldCheck className="w-4 h-4" />
            {isSuperAdmin
              ? lang === 'hi' ? 'सुपर एडमिन अधिकार सक्रिय' : 'Super Admin Access Active'
              : lang === 'hi' ? 'एडमिन अधिकार सक्रिय' : 'Admin Access Active'}
            {firebaseUser?.email ? ` · ${firebaseUser.email}` : ''}
          </div>
          <h1 className="font-display text-3xl font-bold text-[#181B20] dark:text-white">
            {lang === 'hi' ? 'एडमिन पैनल एवं रीसायकल बिन' : 'Admin Panel & Recycle Bin'}
          </h1>
          <p className="text-sm text-[#5B6270] dark:text-slate-400 mt-1">
            {lang === 'hi'
              ? 'सदस्यों को एडमिन/पास्टर बनाएं, खाते प्रबंधित करें, सहायता टिकट, रीसायकल बिन और ऑडिट लॉग देखें।'
              : 'Promote members to Admin or Pastor, manage accounts, moderation, recycle bin, and audit logs.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('about')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] text-xs font-medium cursor-pointer hover:bg-[#F3F4F6] dark:hover:bg-[#23272F]"
          >
            <Info className="w-3.5 h-3.5 text-[#1E3A5F] dark:text-[#C59D5F]" />
            {lang === 'hi' ? 'मिनिस्ट्री विवरण' : 'Ministry Info'}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('events')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer hover:bg-[#142944]"
          >
            <Calendar className="w-3.5 h-3.5" />
            {lang === 'hi' ? 'कार्यक्रम जोड़ें / देखें' : 'Manage Events'}
          </button>
          <button
            type="button"
            onClick={loadAdminData}
            disabled={refreshing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] text-xs font-medium cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}
          </button>
        </div>
      </div>

      {adminReadLimited && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-900 dark:text-amber-200">
          {lang === 'hi'
            ? 'डेटाबेस अनुमति जांच: कृपया अपने सत्यापित एडमिन Google खाते से साइन-इन करें और "रिफ्रेश" दबाएं।'
            : 'Database permission check: Please sign in with your verified Admin Google account and click Refresh.'}
        </div>
      )}

      {activeEmergencyPrayers.length > 0 && (
        <div className="rounded-2xl border-2 border-red-500/80 bg-red-50 dark:bg-red-950/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Siren className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-bold text-red-800 dark:text-red-200">
                {lang === 'hi'
                  ? `${activeEmergencyPrayers.length} सक्रिय आपातकालीन प्रार्थना रिमाइंडर चल रहे हैं`
                  : `${activeEmergencyPrayers.length} active emergency prayer alert(s) reminding every 30s`}
              </div>
              <p className="text-xs text-red-700/90 dark:text-red-300 mt-0.5">
                {lang === 'hi'
                  ? 'आप सभी सदस्यों/एडमिन के फोन से 30-सेकंड का अलर्ट रिमाइंडर यहीं से तुरंत बंद कर सकते हैं।'
                  : 'Admins can stop the repeating 30s alert for everyone directly from here or inside Prayers.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTab('prayers')}
              className="px-3.5 py-2 rounded-xl border border-red-300 dark:border-red-800 bg-white dark:bg-[#191C20] text-xs font-semibold text-red-700 dark:text-red-300 cursor-pointer"
            >
              {lang === 'hi' ? 'प्रार्थनाएं देखें' : 'View Prayers'}
            </button>
            <button
              type="button"
              onClick={() => void handleStopAllEmergencyPrayerReminders()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer shadow-xs"
            >
              <BellOff className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'सबका 30s रिमाइंडर बंद करें' : 'Stop All 30s Reminders'}
            </button>
          </div>
        </div>
      )}

      {isSuperAdmin && (
        <div
          className={`rounded-2xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            lockdownEnabled
              ? 'bg-red-50 dark:bg-red-950/35 border-red-300 dark:border-red-800'
              : 'bg-white dark:bg-[#191C20] border-[#E7E1D7] dark:border-[#2A2E35]'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                lockdownEnabled
                  ? 'bg-red-600 text-white'
                  : 'bg-[#1E3A5F]/10 dark:bg-[#C59D5F]/15 text-[#1E3A5F] dark:text-[#C59D5F]'
              }`}
            >
              {lockdownEnabled ? <Lock className="w-5 h-5" /> : <Unlock className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#181B20] dark:text-white">
                {lang === 'hi'
                  ? lockdownEnabled ? 'लॉकडाउन मोड चालू है' : 'लॉकडाउन मोड बंद है'
                  : lockdownEnabled ? 'Lockdown Mode is ON' : 'Lockdown Mode is OFF'}
              </div>
              <p className="text-xs text-[#5B6270] dark:text-slate-400 mt-0.5 leading-relaxed">
                {lang === 'hi'
                  ? lockdownEnabled
                    ? 'अन्य सभी यूज़र्स के लिए ऐप ऑनलाइन और ऑफलाइन दोनों तरह से बंद है।'
                    : 'चालू करने पर सभी यूज़र्स के लिए ऐप ऑनलाइन और ऑफलाइन बंद हो जाएगा।'
                  : lockdownEnabled
                    ? 'The app is currently locked online and offline for all other users.'
                    : 'When turned ON, the app locks online and offline for all other users.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={lockdownBusy}
            onClick={async () => {
              setLockdownBusy(true);
              try {
                await toggleLockdown(!lockdownEnabled);
              } finally {
                setLockdownBusy(false);
              }
            }}
            className={`px-4 py-2.5 rounded-xl text-xs font-bold shrink-0 cursor-pointer disabled:opacity-60 transition-colors ${
              lockdownEnabled
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-red-600 hover:bg-red-700 text-white'
            }`}
          >
            {lockdownBusy
              ? lang === 'hi' ? 'अपडेट हो रहा है...' : 'Updating...'
              : lockdownEnabled
                ? lang === 'hi' ? 'लॉकडाउन बंद करें' : 'Turn Lockdown OFF'
                : lang === 'hi' ? 'लॉकडाउन चालू करें' : 'Turn Lockdown ON'}
          </button>
        </div>
      )}

      {/* Overview KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5">
          <div className="text-xs text-[#78808E]">{lang === 'hi' ? 'कुल सदस्य / एडमिन' : 'Members / Admins'}</div>
          <div className="text-2xl font-bold font-mono tabular-nums mt-1">
            {members.length} <span className="text-sm font-normal text-[#78808E]">({adminCount} {lang === 'hi' ? 'एडमिन' : 'Admin'})</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setTab('giving');
            setGivingKindTab('donation');
          }}
          className="text-left rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] hover:border-[#1E3A5F] dark:hover:border-[#C59D5F] p-5 cursor-pointer transition-colors"
        >
          <div className="text-xs text-[#78808E]">{lang === 'hi' ? 'सफल दान' : 'Verified Donations'}</div>
          <div className="text-2xl font-bold font-mono tabular-nums mt-1">₹ {danVerifiedTotal.toLocaleString('en-IN')}</div>
          <div className="text-[11px] text-[#78808E] mt-0.5">
            {danDonations.length} {lang === 'hi' ? 'रसीद' : 'entries'}
            {danPendingCount > 0 ? ` · ${danPendingCount} ${lang === 'hi' ? 'लंबित' : 'pending'}` : ''}
          </div>
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('giving');
            setGivingKindTab('tithing');
          }}
          className="text-left rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] hover:border-[#1E3A5F] dark:hover:border-[#C59D5F] p-5 cursor-pointer transition-colors"
        >
          <div className="text-xs text-[#78808E]">{lang === 'hi' ? 'सफल दशमांश' : 'Verified Tithes'}</div>
          <div className="text-2xl font-bold font-mono tabular-nums mt-1">₹ {tithingVerifiedTotal.toLocaleString('en-IN')}</div>
          <div className="text-[11px] text-[#78808E] mt-0.5">
            {tithingDonations.length} {lang === 'hi' ? 'रसीद' : 'entries'}
            {tithingPendingCount > 0 ? ` · ${tithingPendingCount} ${lang === 'hi' ? 'लंबित' : 'pending'}` : ''}
          </div>
        </button>
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5">
          <div className="text-xs text-[#78808E]">{lang === 'hi' ? 'रीसायकल बिन' : 'Recycle Bin'}</div>
          <div className="text-2xl font-bold font-mono tabular-nums mt-1">{trashItems.length}</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#191C20] w-full sm:w-fit max-w-full">
        {([
          { id: 'members', label: lang === 'hi' ? 'सदस्य' : 'Members' },
          { id: 'giving', label: lang === 'hi' ? `दान एवं दशमांश (${donationsList.length})` : `Donations & Tithes (${donationsList.length})` },
          { id: 'prayers', label: lang === 'hi' ? `प्रार्थनाएं (${prayers.length})` : `Prayers (${prayers.length})` },
          {
            id: 'support',
            label:
              lang === 'hi'
                ? `सहायता (${supportTickets.length + members.filter((m) => m.deletionRequested && m.status !== 'deleted').length})`
                : `Support (${supportTickets.length + members.filter((m) => m.deletionRequested && m.status !== 'deleted').length})`,
          },
          {
            id: 'calls_chats',
            label:
              lang === 'hi'
                ? `कॉल व चैट${callsChatsCount ? ` (${callsChatsCount.calls + callsChatsCount.chats})` : ''}`
                : `Calls & Chats${callsChatsCount ? ` (${callsChatsCount.calls + callsChatsCount.chats})` : ''}`,
          },
          { id: 'tones', label: lang === 'hi' ? 'रिंग और टोन' : 'Ringtones & Tones' },
          { id: 'reports', label: lang === 'hi' ? 'रिपोर्ट' : 'Moderation' },
          { id: 'trash', label: lang === 'hi' ? 'रीसायकल बिन' : 'Recycle Bin' },
          { id: 'logs', label: lang === 'hi' ? `ऑडिट लॉग (${logs.length})` : `Activity Logs (${logs.length})` },
          { id: 'setup', label: lang === 'hi' ? 'एकीकरण एवं एंड्रॉइड' : 'Integrations & Android' },
        ] as const).map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap ${
              tab === t.id
                ? 'bg-white dark:bg-[#1E3A5F] text-[#181B20] dark:text-white shadow-sm'
                : 'text-[#5B6270] dark:text-slate-400'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'members' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#78808E] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder={lang === 'hi' ? 'नाम, ईमेल, मोबाइल या ID से खोजें...' : 'Search by name, email, mobile or ID...'}
                className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#121417]">
              {([
                { id: 'all', label: lang === 'hi' ? 'सभी' : 'All' },
                { id: 'admins', label: lang === 'hi' ? `एडमिन (${adminCount})` : `Admins (${adminCount})` },
                { id: 'pastor', label: lang === 'hi' ? 'पास्टर' : 'Pastors' },
                { id: 'member', label: lang === 'hi' ? 'सदस्य' : 'Members' },
              ] as const).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setRoleFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    roleFilter === f.id ? 'bg-white dark:bg-[#1E3A5F] dark:text-white shadow-sm' : 'text-[#5B6270]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <p className="text-xs text-[#5B6270] dark:text-slate-400 px-1">
            {lang === 'hi'
              ? 'टिप: किसी भी सदस्य को एडमिन बनाने के लिए "एडमिन बनाएं" बटन दबाएं या भूमिका मेनू से चुनें।'
              : 'Tip: Click "Make Admin" next to any registered member or choose a role from the dropdown to build your admin team.'}
          </p>

          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-[#78808E] border-b border-[#EFECE6] dark:border-[#262B32]">
                  <th className="py-3 px-4"><Users className="w-3.5 h-3.5 inline mr-1" />{lang === 'hi' ? 'सदस्य' : 'Member'}</th>
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">{lang === 'hi' ? 'भूमिका' : 'Role'}</th>
                  <th className="py-3 px-4">{lang === 'hi' ? 'स्थिति' : 'Status'}</th>
                  <th className="py-3 px-4 text-right">{lang === 'hi' ? 'कार्रवाई' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE6] dark:divide-[#262B32]">
                {filteredMembers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 px-4 text-center text-xs text-[#5B6270]">
                      {lang === 'hi' ? 'कोई सदस्य नहीं मिला।' : 'No members found.'}
                    </td>
                  </tr>
                ) : (
                  filteredMembers.map((m) => {
                    const isSelf = m.uid === firebaseUser?.uid;
                    const lockedSuperAdmin = m.role === 'super_admin' && !isSuperAdmin;
                    const isBusy = busyUid === m.uid;
                    return (
                      <tr key={m.uid}>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3 min-w-0">
                            <UserAvatar
                              name={m.fullName}
                              avatarUrl={m.avatarUrl}
                              size="md"
                              onClick={
                                m.avatarUrl
                                  ? () =>
                                      setPreviewAsset({
                                        url: m.avatarUrl!,
                                        name: `${m.fullName} DP`,
                                        kind: 'image',
                                      })
                                  : () => openMemberProfilePreview(m)
                              }
                              title={
                                m.avatarUrl
                                  ? lang === 'hi' ? 'प्रोफ़ाइल DP बड़ा देखें' : 'Preview DP'
                                  : lang === 'hi' ? 'सदस्य प्रोफ़ाइल देखें' : 'View Profile'
                              }
                            />
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => openMemberProfilePreview(m)}
                                className="font-medium text-xs flex items-center gap-1.5 text-left hover:underline text-[#181B20] dark:text-white cursor-pointer"
                                title={lang === 'hi' ? 'प्रोफ़ाइल और DP देखें' : 'View Profile & DP'}
                              >
                                <span className="truncate">{m.fullName}</span>
                                {isSelf && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1E3A5F]/10 text-[#1E3A5F] dark:text-[#E5CFA3]">
                                    {lang === 'hi' ? 'आप' : 'You'}
                                  </span>
                                )}
                              </button>
                              <div className="text-[11px] text-[#78808E] truncate">
                                {m.email} {m.mobile ? `· ${m.mobile}` : ''}
                              </div>
                              {m.deletionRequested && (
                                <div className="text-[11px] text-red-600 font-medium">
                                  {lang === 'hi' ? 'खाता हटाने का अनुरोध' : 'Account deletion requested'}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs">{m.memberCode}</td>
                        <td className="py-3 px-4">
                          <select
                            value={m.role}
                            disabled={isBusy || lockedSuperAdmin || (isSelf && isSuperAdmin)}
                            onChange={(e) => updateMemberRole(m, e.target.value as UserRole)}
                            className="h-8 px-2 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs disabled:opacity-60"
                          >
                            <option value="member">{ROLE_LABELS.member[lang]}</option>
                            <option value="pastor">{ROLE_LABELS.pastor[lang]}</option>
                            <option value="admin">{ROLE_LABELS.admin[lang]}</option>
                            {(isSuperAdmin || m.role === 'super_admin') && (
                              <option value="super_admin">{ROLE_LABELS.super_admin[lang]}</option>
                            )}
                          </select>
                        </td>
                        <td className="py-3 px-4 text-xs capitalize">{m.status}</td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => openMemberProfilePreview(m)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[11px] font-medium text-[#1E3A5F] dark:text-[#E5CFA3] hover:bg-slate-50 dark:hover:bg-[#121417] cursor-pointer"
                            title={lang === 'hi' ? 'प्रोफ़ाइल व DP देखें' : 'Preview Profile & DP'}
                          >
                            <Eye className="w-3 h-3" />
                            <span>{lang === 'hi' ? 'प्रोफ़ाइल / DP' : 'Profile / DP'}</span>
                          </button>
                          {!lockedSuperAdmin && !isSelf && (
                            m.role === 'admin' || m.role === 'super_admin' ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => updateMemberRole(m, 'member')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-[#121417] cursor-pointer disabled:opacity-50"
                              >
                                {lang === 'hi' ? 'एडमिन हटाएं' : 'Remove Admin'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => updateMemberRole(m, 'admin')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1E3A5F] hover:bg-[#142944] text-white text-[11px] font-medium cursor-pointer disabled:opacity-50"
                              >
                                <UserPlus className="w-3 h-3" />
                                {lang === 'hi' ? 'एडमिन बनाएं' : 'Make Admin'}
                              </button>
                            )
                          )}
                          {isSuperAdmin && !isSelf && (
                            <button
                              type="button"
                              onClick={() => {
                                setRecoverJumpUid(m.uid);
                                setTab('calls_chats');
                              }}
                              className="text-xs text-[#1E3A5F] dark:text-[#C59D5F] font-medium hover:underline cursor-pointer"
                            >
                              {lang === 'hi' ? 'चैट रिकवर' : 'Recover Chat'}
                            </button>
                          )}
                          {!isSelf && !lockedSuperAdmin && (
                            <>
                              {m.status === 'active' ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => updateMemberStatus(m, 'suspended')}
                                  className="text-xs text-amber-700 hover:underline cursor-pointer disabled:opacity-50"
                                >
                                  {lang === 'hi' ? 'निलंबित' : 'Suspend'}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => updateMemberStatus(m, 'active')}
                                  className="text-xs text-emerald-700 hover:underline cursor-pointer disabled:opacity-50"
                                >
                                  {lang === 'hi' ? 'सक्रिय' : 'Reactivate'}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => updateMemberStatus(m, 'deleted')}
                                className="text-xs text-red-700 hover:underline cursor-pointer disabled:opacity-50"
                              >
                                {lang === 'hi' ? 'हटाएं' : 'Delete'}
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {donationsList.length > 0 && (
            <div className="text-[11px] text-[#78808E] px-1">
              {lang === 'hi'
                ? `दान: ${danDonations.length} (₹ ${danVerifiedTotal.toLocaleString('en-IN')}) · दशमांश: ${tithingDonations.length} (₹ ${tithingVerifiedTotal.toLocaleString('en-IN')})`
                : `Dan: ${danDonations.length} (₹ ${danVerifiedTotal.toLocaleString('en-IN')}) · Dashvansh: ${tithingDonations.length} (₹ ${tithingVerifiedTotal.toLocaleString('en-IN')})`}
            </div>
          )}
        </div>
      )}

      {tab === 'giving' && (
        <div className="space-y-4">
          {/* Separate Dan & Dashvansh Selector Cards */}
          <div className="grid sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => setGivingKindTab('donation')}
              className={`keep-color text-left rounded-2xl border p-5 cursor-pointer transition-colors ${
                givingKindTab === 'donation'
                  ? 'bg-emerald-50/90 dark:bg-emerald-950/60 border-2 border-emerald-600 dark:border-emerald-500 ring-2 ring-emerald-500/20'
                  : 'bg-white dark:bg-[#191C20] border-[#E7E1D7] dark:border-[#2A2E35] hover:border-emerald-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-[#78808E]">
                <span className={`inline-flex items-center gap-1.5 font-semibold ${givingKindTab === 'donation' ? 'text-emerald-700 dark:text-emerald-400' : 'text-[#1E3A5F] dark:text-[#C59D5F]'}`}>
                  <HandCoins className="w-4 h-4" />
                  {lang === 'hi' ? 'दान विवरण' : 'Donations Details'}
                </span>
                <span>{danDonations.length} {lang === 'hi' ? 'रसीदें' : 'entries'}</span>
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-bold font-mono tabular-nums">₹ {danVerifiedTotal.toLocaleString('en-IN')}</span>
                <span className="text-xs text-amber-700 dark:text-amber-400">
                  {danPendingCount} {lang === 'hi' ? 'लंबित' : 'pending'}
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setGivingKindTab('tithing')}
              className={`keep-color text-left rounded-2xl border p-5 cursor-pointer transition-colors ${
                givingKindTab === 'tithing'
                  ? 'bg-emerald-50/90 dark:bg-emerald-950/60 border-2 border-emerald-600 dark:border-emerald-500 ring-2 ring-emerald-500/20'
                  : 'bg-white dark:bg-[#191C20] border-[#E7E1D7] dark:border-[#2A2E35] hover:border-emerald-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-[#78808E]">
                <span className={`inline-flex items-center gap-1.5 font-semibold ${givingKindTab === 'tithing' ? 'text-emerald-700 dark:text-emerald-400' : 'text-[#1E3A5F] dark:text-[#C59D5F]'}`}>
                  <HandCoins className="w-4 h-4" />
                  {lang === 'hi' ? 'दशमांश विवरण' : 'Tithes Details'}
                </span>
                <span>{tithingDonations.length} {lang === 'hi' ? 'रसीदें' : 'entries'}</span>
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-bold font-mono tabular-nums">₹ {tithingVerifiedTotal.toLocaleString('en-IN')}</span>
                <span className="text-xs text-amber-700 dark:text-amber-400">
                  {tithingPendingCount} {lang === 'hi' ? 'लंबित' : 'pending'}
                </span>
              </div>
            </button>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-4 h-4 text-[#78808E] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={givingSearch}
                  onChange={(e) => setGivingSearch(e.target.value)}
                  placeholder={lang === 'hi' ? 'रसीद #, नाम, मोबाइल खोजें...' : 'Search receipt #, name, mobile...'}
                  className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('giving')}
                className="h-9 px-3 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer whitespace-nowrap"
              >
                {lang === 'hi' ? 'बैंक / QR सेटिंग्स' : 'Bank / QR Setup'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#121417]">
              {([
                { id: 'all', label: lang === 'hi' ? 'सभी' : 'All' },
                { id: 'pending', label: lang === 'hi' ? 'लंबित' : 'Pending' },
                { id: 'successful', label: lang === 'hi' ? 'सत्यापित' : 'Successful' },
                { id: 'rejected', label: lang === 'hi' ? 'अस्वीकृत' : 'Rejected' },
              ] as const).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setGivingStatusFilter(st.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    givingStatusFilter === st.id ? 'bg-white dark:bg-[#1E3A5F] dark:text-white shadow-sm' : 'text-[#5B6270]'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-[#78808E] border-b border-[#EFECE6] dark:border-[#262B32]">
                  <th className="py-3 px-4">{lang === 'hi' ? 'रसीद संख्या' : 'Receipt #'}</th>
                  <th className="py-3 px-4">{lang === 'hi' ? 'दाता, संपर्क एवं पता' : 'Donor, Contact & Address'}</th>
                  <th className="py-3 px-4">{lang === 'hi' ? 'माध्यम एवं प्रमाण' : 'Method & Proof'}</th>
                  <th className="py-3 px-4 text-right">{lang === 'hi' ? 'राशि' : 'Amount'}</th>
                  <th className="py-3 px-4">{lang === 'hi' ? 'स्थिति' : 'Status'}</th>
                  <th className="py-3 px-4 text-right">{lang === 'hi' ? 'रसीद व सत्यापन' : 'Receipt & Verify'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE6] dark:divide-[#262B32]">
                {filteredAdminGiving.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-xs text-[#78808E]">
                      {givingKindTab === 'tithing'
                        ? lang === 'hi' ? 'कोई दशमांश रिकॉर्ड नहीं मिला।' : 'No Dashvansh records found.'
                        : lang === 'hi' ? 'कोई दान रिकॉर्ड नहीं मिला।' : 'No Dan records found.'}
                    </td>
                  </tr>
                ) : (
                  filteredAdminGiving.map((d) => {
                    const donorAccount = d.ownerId ? memberByUid.get(d.ownerId) : undefined;
                    return (
                    <tr key={d.id}>
                      <td className="py-3 px-4">
                        <div className="font-mono text-xs font-semibold">{d.receiptNumber}</div>
                        <div className="text-[11px] text-[#78808E]">{formatDate(d.createdAt)}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar
                            name={d.donorName}
                            avatarUrl={donorAccount?.avatarUrl}
                            size="sm"
                            onClick={
                              donorAccount?.avatarUrl
                                ? () =>
                                    setPreviewAsset({
                                      url: donorAccount.avatarUrl!,
                                      name: `${d.donorName} DP`,
                                      kind: 'image',
                                    })
                                : donorAccount
                                  ? () => openMemberProfilePreview(donorAccount)
                                  : undefined
                            }
                            title={
                              donorAccount?.avatarUrl
                                ? lang === 'hi' ? 'DP बड़ा देखें' : 'Preview DP'
                                : donorAccount
                                  ? lang === 'hi' ? 'प्रोफ़ाइल देखें' : 'View Profile'
                                  : undefined
                            }
                          />
                          <div className="min-w-0">
                            <div className="font-medium text-xs truncate">{d.donorName}</div>
                            {d.mobile && <div className="text-[11px] text-[#78808E]">{d.mobile}</div>}
                            {d.address && <div className="text-[11px] text-[#78808E] truncate max-w-[180px]">{d.address}</div>}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="uppercase font-medium">{d.paymentMethod.replace('_', ' ')}</div>
                        {d.proofUrl && isSafeUrl(d.proofUrl) && (
                          <div className="flex items-center gap-2 mt-1.5">
                            <MediaThumbnailCard
                              url={d.proofUrl}
                              name={`${d.receiptNumber}-proof`}
                              lang={lang}
                              size="sm"
                              onPreview={(asset) => setPreviewAsset(asset)}
                            />
                            <div className="flex flex-col items-start gap-0.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewAsset({
                                    url: d.proofUrl!,
                                    name: `${d.receiptNumber}-proof`,
                                  })
                                }
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E3A5F] dark:text-[#C59D5F] hover:underline cursor-pointer"
                              >
                                <Eye className="w-3 h-3" />
                                {lang === 'hi' ? 'प्रमाण देखें' : 'View Proof'}
                              </button>
                              <MediaDownloadButton
                                url={d.proofUrl}
                                filename={`${d.receiptNumber}-proof`}
                                label={lang === 'hi' ? 'डाउनलोड' : 'Download'}
                                className="inline-flex items-center gap-1 text-[10px] text-[#78808E] hover:text-[#1E3A5F]"
                              />
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                        ₹ {Number(d.amount || 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        <span
                          className={
                            d.status === 'successful'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : d.status === 'rejected' || d.status === 'failed'
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }
                        >
                          {d.status === 'successful'
                            ? lang === 'hi' ? 'सत्यापित' : 'Successful'
                            : d.status === 'rejected'
                            ? lang === 'hi' ? 'अस्वीकृत' : 'Rejected'
                            : d.status === 'failed'
                            ? lang === 'hi' ? 'विफल' : 'Failed'
                            : lang === 'hi' ? 'लंबित' : 'Pending'}
                        </span>
                        {d.verifiedBy && <div className="text-[10px] text-[#78808E] font-normal">{d.verifiedBy}</div>}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewDonation(d)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A5F] dark:text-[#C59D5F] hover:underline cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            {d.status === 'successful'
                              ? lang === 'hi' ? 'रसीद' : 'Receipt'
                              : lang === 'hi' ? 'स्थिति' : 'Status'}
                          </button>
                          {d.status === 'successful' ? (
                            <a
                              href={buildReceiptPageUrl(d, true, true)}
                              download={`receipt-${d.receiptNumber}.html`}
                              className="text-[#5B6270] dark:text-slate-300 hover:text-[#1E3A5F]"
                              title={lang === 'hi' ? 'रसीद डाउनलोड करें' : 'Download Receipt'}
                            >
                              <Download className="w-3.5 h-3.5" />
                            </a>
                          ) : (
                            <span
                              className="text-[#B0B7C3] dark:text-slate-600 p-1 cursor-not-allowed"
                              title={lang === 'hi' ? 'रसीद केवल एडमिन सत्यापन के बाद उपलब्ध होगी' : 'Receipt available only after approval'}
                            >
                              <Lock className="w-3.5 h-3.5" />
                            </span>
                          )}
                          {d.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleAdminDonationStatus(d, 'successful')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-medium cursor-pointer"
                                title={lang === 'hi' ? 'स्वीकृत करें' : 'Approve'}
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                {lang === 'hi' ? 'स्वीकृत' : 'Approve'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAdminDonationStatus(d, 'rejected')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-medium cursor-pointer"
                                title={lang === 'hi' ? 'अस्वीकृत करें' : 'Reject'}
                              >
                                <XCircle className="w-3 h-3" />
                                {lang === 'hi' ? 'अस्वीकृत' : 'Reject'}
                              </button>
                            </>
                          )}
                          {isSuperAdmin && d.status === 'successful' && (
                            <button
                              type="button"
                              onClick={() => handleAdminDonationStatus(d, 'rejected')}
                              className="text-amber-700 hover:text-amber-900 cursor-pointer p-1"
                              title={lang === 'hi' ? 'स्वीकृत रसीद को अस्वीकृत करें' : 'Unverify / Reject'}
                            >
                              <XCircle className="w-4 h-4" />
                            </button>
                          )}
                          {isSuperAdmin && (d.status === 'rejected' || d.status === 'successful' || d.status === 'failed') && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(d)}
                              className="text-red-700 hover:text-red-900 cursor-pointer p-1"
                              title={lang === 'hi' ? 'हटाएं' : 'Delete'}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'prayers' && (() => {
        const emergencyCount = prayers.filter((p) => p.isEmergency).length;
        const normalCount = prayers.filter((p) => !p.isEmergency).length;
        const privateCount = prayers.filter((p) => p.isPrivate).length;
        const oldPrayersList = prayers.filter((p) => {
          const ageMs = Date.now() - Date.parse(p.createdAt || '');
          return Number.isFinite(ageMs) && ageMs > 7 * 24 * 60 * 60 * 1000 && !isEmergencyPrayerActive(p);
        });
        const q = prayerSearch.trim().toLowerCase();

        const handleBulkDeleteOldPrayers = async () => {
          if (!firebaseUser || !profile || oldPrayersList.length === 0) return;
          setClearingOldPrayersBusy(true);
          try {
            let deletedCount = 0;
            for (const oldItem of oldPrayersList) {
              await stopLinkedNotificationReminders(oldItem, true);
              await deleteDoc(doc(db, 'prayerRequests', oldItem.id));
              deletedCount += 1;
            }
            await logActivity({
              actorId: firebaseUser.uid,
              actorName: profile.fullName || 'Admin',
              action: 'BULK_DELETE_OLD_PRAYERS',
              entityType: 'prayerRequests',
              entityId: 'bulk',
              summary: `Deleted ${deletedCount} old prayer request(s)`,
            });
            setPrayers((prev) => prev.filter((p) => !oldPrayersList.some((o) => o.id === p.id)));
            setConfirmClearOldPrayers(false);
            notify(
              lang === 'hi'
                ? `${deletedCount} पुरानी प्रार्थनाएं हटाई गईं।`
                : `Deleted ${deletedCount} old prayer(s).`,
              'info',
            );
          } catch (err) {
            console.error('Bulk delete old prayers error:', err);
            notify(lang === 'hi' ? 'पुरानी प्रार्थनाएं हटाई नहीं जा सकीं।' : 'Could not delete old prayers.', 'error');
          } finally {
            setClearingOldPrayersBusy(false);
          }
        };

        const filteredAdminPrayers = [...prayers]
          .filter((item) => {
            if (prayerFilter === 'emergency' && !item.isEmergency) return false;
            if (prayerFilter === 'normal' && item.isEmergency) return false;
            if (prayerFilter === 'active_reminder' && !isEmergencyPrayerActive(item)) return false;
            if (prayerFilter === 'private' && !item.isPrivate) return false;
            if (!q) return true;
            const sender = memberByUid.get(item.ownerId);
            return (
              (item.name || '').toLowerCase().includes(q) ||
              (item.mobile || '').toLowerCase().includes(q) ||
              (item.address || '').toLowerCase().includes(q) ||
              (item.details || '').toLowerCase().includes(q) ||
              (sender?.memberCode || '').toLowerCase().includes(q) ||
              (sender?.email || '').toLowerCase().includes(q)
            );
          })
          .sort((a, b) => {
            const aActive = isEmergencyPrayerActive(a) ? 1 : 0;
            const bActive = isEmergencyPrayerActive(b) ? 1 : 0;
            if (aActive !== bActive) return bActive - aActive;
            return (b.createdAt || '').localeCompare(a.createdAt || '');
          });

        return (
          <div className="space-y-4">
            {prayersLoadError && (
              <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-800 dark:text-red-200 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {lang === 'hi'
                    ? `प्रार्थना निवेदन लोड करने में त्रुटि: ${prayersLoadError}`
                    : `Could not load prayer requests: ${prayersLoadError}`}
                </span>
                <button
                  type="button"
                  onClick={loadAdminData}
                  className="px-2.5 py-1 rounded-lg bg-red-700 text-white text-[11px] font-medium cursor-pointer shrink-0"
                >
                  {lang === 'hi' ? 'पुनः प्रयास' : 'Retry'}
                </button>
              </div>
            )}

            {activeEmergencyPrayers.length > 0 && (
              <div className="rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs font-semibold text-red-800 dark:text-red-200 flex items-center gap-2">
                  <Siren className="w-4 h-4 text-red-600 shrink-0" />
                  <span>
                    {lang === 'hi'
                      ? `${activeEmergencyPrayers.length} आपातकालीन प्रार्थना रिमाइंडर सक्रिय हैं (हर 30s में अलर्ट)`
                      : `${activeEmergencyPrayers.length} active emergency 30s reminder(s)`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleStopAllEmergencyPrayerReminders()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                >
                  <BellOff className="w-3.5 h-3.5" />
                  {lang === 'hi' ? 'सबका 30s रिमाइंडर बंद करें' : 'Stop All 30s Reminders'}
                </button>
              </div>
            )}

            {/* Search, Filters & Old/Answered Cleanup */}
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 space-y-3">
              <div className="flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-[#78808E] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={prayerSearch}
                    onChange={(e) => setPrayerSearch(e.target.value)}
                    placeholder={lang === 'hi' ? 'नाम, मोबाइल, पता या प्रार्थना विवरण से खोजें...' : 'Search by name, mobile, address or details...'}
                    className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#121417]">
                  {([
                    { id: 'all', label: lang === 'hi' ? `सभी (${prayers.length})` : `All (${prayers.length})` },
                    { id: 'emergency', label: lang === 'hi' ? `🚨 आपातकालीन (${emergencyCount})` : `🚨 Emergency (${emergencyCount})` },
                    { id: 'normal', label: lang === 'hi' ? `सामान्य (${normalCount})` : `Normal (${normalCount})` },
                    { id: 'active_reminder', label: lang === 'hi' ? `सक्रिय अलर्ट (${activeEmergencyPrayers.length})` : `Active Alerts (${activeEmergencyPrayers.length})` },
                    { id: 'private', label: lang === 'hi' ? `निजी (${privateCount})` : `Private (${privateCount})` },
                  ] as const).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setPrayerFilter(f.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
                        prayerFilter === f.id
                          ? f.id === 'emergency' || f.id === 'active_reminder'
                            ? 'bg-red-600 text-white shadow-sm'
                            : 'bg-white dark:bg-[#1E3A5F] dark:text-white shadow-sm'
                          : 'text-[#5B6270] dark:text-slate-400'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
              {oldPrayersList.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EFECE6] dark:border-[#262B32] text-xs">
                  <span className="text-[#5B6270] dark:text-slate-400">
                    {lang === 'hi'
                      ? `${oldPrayersList.length} पुरानी प्रार्थनाएं (7+ दिन) हटाने के लिए उपलब्ध हैं`
                      : `${oldPrayersList.length} old (7d+) prayer(s) available to clear`}
                  </span>
                  {confirmClearOldPrayers ? (
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        disabled={clearingOldPrayersBusy}
                        onClick={() => void handleBulkDeleteOldPrayers()}
                        className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        {clearingOldPrayersBusy
                          ? lang === 'hi' ? 'हटा रहे हैं...' : 'Deleting...'
                          : lang === 'hi' ? `पक्का ${oldPrayersList.length} हटाएं` : `Confirm Delete (${oldPrayersList.length})`}
                      </button>
                      <button
                        type="button"
                        disabled={clearingOldPrayersBusy}
                        onClick={() => setConfirmClearOldPrayers(false)}
                        className="px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[11px] cursor-pointer"
                      >
                        {lang === 'hi' ? 'रद्द' : 'Cancel'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearOldPrayers(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-[11px] font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {lang === 'hi' ? `पुरानी हटाएं (${oldPrayersList.length})` : `Clear Old (${oldPrayersList.length})`}
                    </button>
                  )}
                </div>
              )}
            </div>

            {filteredAdminPrayers.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 text-xs text-[#5B6270]">
                {lang === 'hi' ? 'कोई प्रार्थना निवेदन नहीं मिला।' : 'No prayer requests found.'}
              </div>
            ) : (
              filteredAdminPrayers.map((item) => {
                const senderAccount = memberByUid.get(item.ownerId);
                const isBusy = prayerActionBusyId === item.id;
                const confirmingPerm = confirmPermDeletePrayerId === item.id;
                const activeEm = isEmergencyPrayerActive(item);
                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl bg-white dark:bg-[#191C20] p-5 space-y-3 border ${
                      activeEm
                        ? 'border-red-400 dark:border-red-800'
                        : 'border-[#E7E1D7] dark:border-[#2A2E35]'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold flex flex-wrap items-center gap-2">
                          <UserAvatar
                            name={item.name}
                            avatarUrl={senderAccount?.avatarUrl}
                            size="sm"
                            onClick={
                              senderAccount?.avatarUrl
                                ? () =>
                                    setPreviewAsset({
                                      url: senderAccount.avatarUrl!,
                                      name: `${item.name} DP`,
                                      kind: 'image',
                                    })
                                : senderAccount
                                  ? () => openMemberProfilePreview(senderAccount)
                                  : undefined
                            }
                            title={
                              senderAccount?.avatarUrl
                                ? lang === 'hi' ? 'DP बड़ा देखें' : 'Preview DP'
                                : senderAccount
                                  ? lang === 'hi' ? 'प्रोफ़ाइल देखें' : 'View Profile'
                                  : undefined
                            }
                          />
                          {item.isEmergency ? (
                            <Siren className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                          ) : (
                            <HeartHandshake className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F] shrink-0" />
                          )}
                          <span>{item.name}</span>
                          {senderAccount?.memberCode && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#23272F] text-[#5B6270] dark:text-slate-300">
                              {senderAccount.memberCode}
                            </span>
                          )}
                          {item.isEmergency ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-red-600 text-white">
                              {lang === 'hi' ? 'आपातकालीन' : 'Emergency'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-[#23272F] text-[#475060] dark:text-slate-300">
                              {lang === 'hi' ? 'सामान्य' : 'Normal'}
                            </span>
                          )}
                          {item.isPrivate ? (
                            <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                              <Lock className="w-2.5 h-2.5" /> {lang === 'hi' ? 'निजी' : 'Private'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                              {lang === 'hi' ? 'सार्वजनिक' : 'Public'}
                            </span>
                          )}
                          {item.isEmergency && (item.reminderStopped || !activeEm) && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                              <BellOff className="w-2.5 h-2.5" />
                              {item.reminderStopped
                                ? lang === 'hi'
                                  ? `सभी के लिए रिमाइंडर बंद${item.reminderStoppedBy ? ` (${item.reminderStoppedBy})` : ''}`
                                  : `Reminder Stopped (${item.reminderStoppedBy || 'Admin'})`
                                : lang === 'hi'
                                  ? '5 मिनट पूर्ण · स्वतः बंद'
                                  : 'Auto-stopped (5m)'}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#78808E] mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span>{formatDate(item.createdAt)} {formatTime(item.createdAt)}</span>
                          <span className="capitalize font-medium text-[#1E3A5F] dark:text-[#C59D5F]">
                            {item.status === 'submitted'
                              ? lang === 'hi' ? 'प्राप्त' : 'Submitted'
                              : lang === 'hi' ? 'प्रार्थना जारी' : 'Praying'}
                          </span>
                          {item.isEmergency && (
                            <span className="font-medium text-emerald-700 dark:text-emerald-400">
                              {lang === 'hi'
                                ? `${(item.acceptedBy || []).length} ने स्वीकार किया`
                                : `${(item.acceptedBy || []).length} accepted`}
                            </span>
                          )}
                          {item.mobile && (
                            <a href={`tel:${item.mobile}`} className="inline-flex items-center gap-1 hover:underline text-[#1E3A5F] dark:text-[#E5CFA3]">
                              <Phone className="w-3 h-3" /> {item.mobile}
                            </a>
                          )}
                          {item.address && (
                            <span className="inline-flex items-center gap-1"><MapPin className="w-3 h-3" /> {item.address}</span>
                          )}
                          {senderAccount?.email && (
                            <span className="truncate max-w-[220px]">{senderAccount.email}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {activeEm && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleStopEmergencyPrayerReminder(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                          >
                            <BellOff className="w-3.5 h-3.5" />
                            {lang === 'hi' ? 'रिमाइंडर बंद करें' : 'Stop Reminder'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSoftDeleteAdminPrayer(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[11px] font-medium text-[#475060] dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#23272F] cursor-pointer disabled:opacity-50"
                          title={lang === 'hi' ? 'रीसायकल बिन में भेजें' : 'Move to Recycle Bin'}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-amber-600" />
                          {lang === 'hi' ? 'ट्रैश' : 'Trash'}
                        </button>
                        {confirmingPerm ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handlePermanentDeleteAdminPrayer(item)}
                              className="px-2.5 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              {lang === 'hi' ? 'पक्का हटाएं' : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmPermDeletePrayerId(null)}
                              className="px-2 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[11px] cursor-pointer"
                            >
                              {lang === 'hi' ? 'रद्द' : 'Cancel'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmPermDeletePrayerId(item.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/50 text-[11px] font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
                            title={lang === 'hi' ? 'स्थायी रूप से हटाएं' : 'Delete Permanently'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {lang === 'hi' ? 'स्थायी हटाएं' : 'Delete'}
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="text-xs sm:text-sm text-[#2A303B] dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                      {item.details}
                    </p>

                    {item.attachmentUrl && isSafeUrl(item.attachmentUrl) && (
                      <div className="flex items-center gap-3 p-2.5 rounded-xl bg-[#FAF9F7] dark:bg-[#121417] border border-[#EFECE6] dark:border-[#262B32]">
                        <MediaThumbnailCard
                          url={item.attachmentUrl}
                          name={item.attachmentName || 'Attachment'}
                          mimeType={item.attachmentType}
                          lang={lang}
                          size="sm"
                          onPreview={(asset) => setPreviewAsset(asset)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium truncate">
                            {item.attachmentName || (lang === 'hi' ? 'संलग्न फ़ाइल' : 'Attachment')}
                          </div>
                          <div className="flex items-center gap-3 mt-1">
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewAsset({
                                  url: item.attachmentUrl!,
                                  name: item.attachmentName || 'Attachment',
                                  mimeType: item.attachmentType,
                                })
                              }
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1E3A5F] dark:text-[#C59D5F] hover:underline cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              {lang === 'hi' ? 'देखें' : 'Preview'}
                            </button>
                            <MediaDownloadButton
                              url={item.attachmentUrl}
                              filename={item.attachmentName}
                              label={lang === 'hi' ? 'डाउनलोड' : 'Download'}
                              className="inline-flex items-center gap-1 text-[11px] text-[#5B6270] dark:text-slate-300 hover:underline"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {item.responseText && (
                      <div className="rounded-xl bg-[#F4F6F9] dark:bg-[#13171D] p-3 text-xs text-[#2A303B] dark:text-slate-200">
                        <span className="font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">
                          {lang === 'hi' ? 'उत्तर' : 'Response'} · {item.respondedBy || 'Admin'}:
                        </span>{' '}
                        {item.responseText}
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[#EFECE6] dark:border-[#262B32]">
                      <input
                        value={prayerReplyMap[item.id] ?? item.responseText ?? ''}
                        onChange={(e) => setPrayerReplyMap((p) => ({ ...p, [item.id]: e.target.value }))}
                        placeholder={lang === 'hi' ? 'प्रोत्साहन या संदेश लिखें (वैकल्पिक)...' : 'Write encouragement or message (optional)...'}
                        className="flex-1 h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          if (!firebaseUser) return;
                          const responder = (profile?.fullName || firebaseUser.displayName || 'Admin').trim().slice(0, 120) || 'Admin';
                          const draftText = (prayerReplyMap[item.id] ?? item.responseText ?? '').trim();
                          const defaultMsg =
                            lang === 'hi'
                              ? `${responder} ने आपकी प्रार्थना स्वीकार कर ली है। प्रार्थना जारी है।`
                              : `${responder} accepted your prayer request. Prayer is ongoing.`;
                          const responseText = (draftText || defaultMsg).slice(0, 2000);
                          try {
                            await updateDoc(doc(db, 'prayerRequests', item.id), {
                              status: 'praying',
                              responseText,
                              respondedBy: responder,
                              updatedAt: new Date().toISOString(),
                            });
                            void notifyPrayerAcceptedToRequester({
                              prayerId: item.id,
                              requesterUid: item.ownerId,
                              requesterName: item.name,
                              prayerDetails: item.details,
                              actorUid: firebaseUser.uid,
                              actorName: responder,
                              isPastorOrAdmin: isAdmin,
                              isPrivate: item.isPrivate,
                              isEmergency: item.isEmergency,
                              responseText: draftText,
                              lang,
                            });
                            notify(
                              lang === 'hi' ? 'प्रार्थना स्वीकार की गई और निवेदनकर्ता को सूचना भेजी गई।' : 'Prayer accepted and requester notified.',
                              'success',
                            );
                            loadAdminData();
                          } catch (err) {
                            console.error('Admin prayer reply error:', err);
                            notify(lang === 'hi' ? 'अपडेट नहीं हो सका।' : 'Could not save response.', 'error');
                          }
                        }}
                        className="px-3.5 h-9 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer whitespace-nowrap"
                      >
                        {lang === 'hi' ? 'स्वीकार करें (प्रार्थना जारी)' : 'Accept & Pray'}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        );
      })()}

      {tab === 'support' && (() => {
        const deletionRequests = members.filter((m) => m.deletionRequested && m.status !== 'deleted');
        const filteredTickets = supportTickets.filter(
          (t) => supportFilter === 'all' || t.status === supportFilter,
        );
        const openCount = supportTickets.filter((t) => t.status === 'open').length;
        const inProgressCount = supportTickets.filter((t) => t.status === 'in_progress').length;
        const resolvedCount = supportTickets.filter((t) => t.status === 'resolved').length;

        const handleCreateAdminSupportTicket = async (e: React.FormEvent) => {
          e.preventDefault();
          if (!firebaseUser || creatingTicket) return;
          const cleanSubject = newTicketSubject.trim().slice(0, 160);
          const cleanMessage = newTicketMessage.trim().slice(0, 2000);
          if (cleanSubject.length < 2 || cleanMessage.length < 3) {
            notify(
              lang === 'hi'
                ? 'कृपया कम से कम 2 अक्षरों का विषय और 3 अक्षरों का विवरण लिखें।'
                : 'Please enter a valid subject (2+ chars) and message (3+ chars).',
              'error',
            );
            return;
          }
          setCreatingTicket(true);
          try {
            const now = new Date().toISOString();
            await addDoc(collection(db, 'supportRequests'), {
              ownerId: firebaseUser.uid,
              memberName: (profile?.fullName || firebaseUser.displayName || 'Admin').trim().slice(0, 120) || 'Admin',
              subject: cleanSubject,
              message: cleanMessage,
              status: 'open',
              createdAt: now,
              updatedAt: now,
            });
            setNewTicketSubject('');
            setNewTicketMessage('');
            setNewTicketOpen(false);
            notify(lang === 'hi' ? 'सहायता टिकट जोड़ा गया।' : 'Support ticket added.', 'success');
          } catch (err) {
            console.error('Create admin support ticket error:', err);
            notify(lang === 'hi' ? 'टिकट सहेजा नहीं जा सका।' : 'Could not create support ticket.', 'error');
          } finally {
            setCreatingTicket(false);
          }
        };

        const handleUpdateTicketStatus = async (
          t: SupportRequest,
          nextStatus: SupportRequest['status'],
        ) => {
          setSupportBusyId(t.id);
          try {
            const responseText = (replyMap[t.id] ?? t.adminResponse ?? '').trim().slice(0, 2000);
            const payload: Record<string, string> = {
              status: nextStatus,
              updatedAt: new Date().toISOString(),
            };
            if (responseText) {
              payload.adminResponse = responseText;
            }
            await updateDoc(doc(db, 'supportRequests', t.id), payload);
            notify(
              nextStatus === 'resolved'
                ? lang === 'hi' ? 'सहायता टिकट हल हो गया।' : 'Support ticket resolved.'
                : nextStatus === 'in_progress'
                  ? lang === 'hi' ? 'टिकट प्रक्रिया में चिह्नित किया गया।' : 'Marked In Progress.'
                  : lang === 'hi' ? 'टिकट पुनः खोला गया।' : 'Ticket reopened.',
              'success',
            );
          } catch (err) {
            console.error('Update ticket error:', err);
            notify(lang === 'hi' ? 'टिकट अपडेट नहीं हो सका।' : 'Could not update support ticket.', 'error');
          } finally {
            setSupportBusyId(null);
          }
        };

        const handleDeleteTicket = async (t: SupportRequest) => {
          setSupportBusyId(t.id);
          try {
            await deleteDoc(doc(db, 'supportRequests', t.id));
            notify(lang === 'hi' ? 'सहायता टिकट हटाया गया।' : 'Support ticket deleted.', 'info');
          } catch (err) {
            console.error('Delete ticket error:', err);
            notify(lang === 'hi' ? 'टिकट हटाया नहीं जा सका।' : 'Could not delete support ticket.', 'error');
          } finally {
            setSupportBusyId(null);
          }
        };

        return (
          <div className="space-y-4">
            {supportLoadError && (
              <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-800 dark:text-red-200 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {lang === 'hi'
                    ? `सहायता टिकट लोड करने में त्रुटि: ${supportLoadError}`
                    : `Could not load support tickets: ${supportLoadError}`}
                </span>
                <button
                  type="button"
                  onClick={loadAdminData}
                  className="px-2.5 py-1 rounded-lg bg-red-700 text-white text-[11px] font-medium cursor-pointer shrink-0"
                >
                  {lang === 'hi' ? 'पुनः प्रयास' : 'Retry'}
                </button>
              </div>
            )}

            {/* Account Deletion Requests submitted via Settings */}
            {deletionRequests.length > 0 && (
              <div className="rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-300/80 dark:border-amber-800/60 p-4 space-y-2.5">
                <div className="text-xs font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  {lang === 'hi'
                    ? `खाता हटाने के लंबित अनुरोध (${deletionRequests.length})`
                    : `Pending Account Deletion Requests (${deletionRequests.length})`}
                </div>
                <div className="space-y-2">
                  {deletionRequests.map((m) => (
                    <div
                      key={m.uid}
                      className="rounded-xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <div className="font-semibold">{m.fullName} ({m.memberCode})</div>
                        <div className="text-[#5B6270] dark:text-slate-400">
                          {m.email} {m.deletionReason ? `· ${m.deletionReason}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await updateDoc(doc(db, 'users', m.uid), {
                                deletionRequested: false,
                                deletionReason: '',
                                updatedAt: new Date().toISOString(),
                              });
                              notify(lang === 'hi' ? 'अनुरोध खारिज किया गया।' : 'Deletion request dismissed.', 'info');
                              await loadAdminData();
                            } catch {
                              notify(lang === 'hi' ? 'अनुरोध अपडेट नहीं हो सका।' : 'Could not dismiss request.', 'error');
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[11px] font-medium cursor-pointer"
                        >
                          {lang === 'hi' ? 'खारिज करें' : 'Dismiss'}
                        </button>
                        <button
                          type="button"
                          onClick={() => updateMemberStatus(m, 'deleted')}
                          className="px-2.5 py-1 rounded-lg bg-red-700 text-white text-[11px] font-medium cursor-pointer"
                        >
                          {lang === 'hi' ? 'खाता बंद करें' : 'Deactivate Account'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Support Controls Bar */}
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#121417]">
                {([
                  { id: 'all', label: lang === 'hi' ? `सभी (${supportTickets.length})` : `All (${supportTickets.length})` },
                  { id: 'open', label: lang === 'hi' ? `खुले (${openCount})` : `Open (${openCount})` },
                  { id: 'in_progress', label: lang === 'hi' ? `प्रक्रिया में (${inProgressCount})` : `In Progress (${inProgressCount})` },
                  { id: 'resolved', label: lang === 'hi' ? `हल हो गए (${resolvedCount})` : `Resolved (${resolvedCount})` },
                ] as const).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setSupportFilter(f.id)}
                    className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                      supportFilter === f.id ? 'bg-white dark:bg-[#1E3A5F] dark:text-white shadow-sm' : 'text-[#5B6270] dark:text-slate-400'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setNewTicketOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {lang === 'hi' ? 'नया सहायता टिकट जोड़ें' : 'Add Support Ticket'}
              </button>
            </div>

            {newTicketOpen && (
              <form
                onSubmit={handleCreateAdminSupportTicket}
                className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3"
              >
                <div className="text-sm font-semibold flex items-center gap-1.5">
                  <HelpCircle className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                  {lang === 'hi' ? 'नया सहायता / शिकायत टिकट दर्ज करें' : 'Create Support Ticket'}
                </div>
                <input
                  required
                  minLength={2}
                  maxLength={160}
                  value={newTicketSubject}
                  onChange={(e) => setNewTicketSubject(e.target.value)}
                  placeholder={lang === 'hi' ? 'विषय (कम से कम 2 अक्षर) *' : 'Subject *'}
                  className="w-full h-9 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                />
                <textarea
                  required
                  minLength={3}
                  maxLength={2000}
                  rows={2}
                  value={newTicketMessage}
                  onChange={(e) => setNewTicketMessage(e.target.value)}
                  placeholder={lang === 'hi' ? 'सदस्य की समस्या या सहायता विवरण *' : 'Describe issue or request *'}
                  className="w-full p-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setNewTicketOpen(false)}
                    className="px-3 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs cursor-pointer"
                  >
                    {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={creatingTicket}
                    className="px-4 py-1.5 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
                  >
                    {creatingTicket
                      ? lang === 'hi' ? 'सहेज रहे हैं...' : 'Saving...'
                      : lang === 'hi' ? 'टिकट सहेजें' : 'Save Ticket'}
                  </button>
                </div>
              </form>
            )}

            {filteredTickets.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 text-center space-y-1.5">
                <HelpCircle className="w-7 h-7 mx-auto text-slate-400" />
                <div className="text-sm font-medium text-[#181B20] dark:text-white">
                  {lang === 'hi' ? 'अभी कोई सहायता टिकट नहीं है।' : 'No support tickets found.'}
                </div>
                <p className="text-xs text-[#5B6270] dark:text-slate-400">
                  {lang === 'hi'
                    ? 'सदस्य "सेटिंग्स → सहायता एवं शिकायत निवारण" से टिकट भेज सकते हैं, या आप ऊपर "नया सहायता टिकट जोड़ें" से दर्ज कर सकते हैं।'
                    : 'Members can submit requests from Settings → Help & Support, or you can log a ticket above.'}
                </p>
              </div>
            ) : (
              filteredTickets.map((t) => {
                const isBusy = supportBusyId === t.id;
                const statusLabel =
                  t.status === 'resolved'
                    ? lang === 'hi' ? 'हल हो गया' : 'Resolved'
                    : t.status === 'in_progress'
                      ? lang === 'hi' ? 'प्रक्रिया में' : 'In Progress'
                      : lang === 'hi' ? 'खुला' : 'Open';
                return (
                  <div key={t.id} className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold flex flex-wrap items-center gap-2">
                          <span>{t.subject}</span>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-md font-semibold ${
                              t.status === 'resolved'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : t.status === 'in_progress'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                  : 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
                            }`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#78808E] mt-0.5">
                          {t.memberName} · {formatDate(t.createdAt)} {formatTime(t.createdAt)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDeleteTicket(t)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer disabled:opacity-50"
                        title={lang === 'hi' ? 'टिकट हटाएं' : 'Delete ticket'}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="text-xs text-[#2A303B] dark:text-slate-200 whitespace-pre-wrap leading-relaxed">{t.message}</p>
                    <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[#EFECE6] dark:border-[#262B32]">
                      <input
                        maxLength={2000}
                        value={replyMap[t.id] ?? t.adminResponse ?? ''}
                        onChange={(e) => setReplyMap((p) => ({ ...p, [t.id]: e.target.value }))}
                        placeholder={lang === 'hi' ? 'एडमिन का उत्तर लिखें...' : 'Write admin response...'}
                        className="flex-1 h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                      />
                      <div className="flex flex-wrap gap-2">
                        {t.status !== 'in_progress' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleUpdateTicketStatus(t, 'in_progress')}
                            className="px-3 h-9 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                          >
                            {lang === 'hi' ? 'प्रक्रिया में' : 'In Progress'}
                          </button>
                        )}
                        {t.status !== 'resolved' ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleUpdateTicketStatus(t, 'resolved')}
                            className="px-4 h-9 rounded-lg bg-emerald-800 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                          >
                            {lang === 'hi' ? 'हल करें' : 'Resolve'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleUpdateTicketStatus(t, 'open')}
                            className="px-3 h-9 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer disabled:opacity-50"
                          >
                            {lang === 'hi' ? 'पुनः खोलें' : 'Reopen'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        );
      })()}

      {tab === 'calls_chats' && (
        <AdminCallsChatsPanel
          lang={lang}
          notify={notify}
          isSuperAdmin={isSuperAdmin}
          fallbackUsers={members}
          onCountsChange={setCallsChatsCount}
          initialRecoverUid={recoverJumpUid}
          onClearInitialRecoverUid={() => setRecoverJumpUid(null)}
        />
      )}

      {tab === 'reports' && (() => {
        const isActionedReport = (r: ModerationReport) => r.status === 'resolved' || r.status === 'reviewed';
        const openReportsCount = reports.filter((r) => !isActionedReport(r)).length;
        const resolvedReports = reports.filter(isActionedReport);
        const filteredReports = reports.filter((r) => {
          if (reportFilter === 'open') return !isActionedReport(r);
          if (reportFilter === 'resolved') return isActionedReport(r);
          return true;
        });

        const handleDeleteSingleReport = async (r: ModerationReport) => {
          if (!firebaseUser || deletingReportBusy) return;
          setDeletingReportBusy(true);
          try {
            await deleteDoc(doc(db, 'reports', r.id));
            setReports((prev) => prev.filter((item) => item.id !== r.id));
            setConfirmDeleteReportId(null);
            await logActivity({
              actorId: firebaseUser.uid,
              actorName: profile?.fullName || firebaseUser.displayName || 'Admin',
              action: 'DELETE_MODERATION_REPORT',
              entityType: 'reports',
              entityId: r.id,
              summary: `Deleted ${r.status} ${r.targetType} report (${r.targetId})`,
            });
            notify(lang === 'hi' ? 'रिपोर्ट सफलतापूर्वक हटाई गई।' : 'Report deleted.', 'success');
          } catch (err) {
            console.error('Delete report error:', err);
            notify(lang === 'hi' ? 'रिपोर्ट हटाई नहीं जा सकी।' : 'Could not delete report.', 'error');
          } finally {
            setDeletingReportBusy(false);
          }
        };

        const handleDeleteAllResolvedReports = async () => {
          if (!firebaseUser || deletingReportBusy || resolvedReports.length === 0) return;
          setDeletingReportBusy(true);
          try {
            const ids = resolvedReports.map((r) => r.id);
            for (let i = 0; i < ids.length; i += 400) {
              const batch = writeBatch(db);
              for (const id of ids.slice(i, i + 400)) {
                batch.delete(doc(db, 'reports', id));
              }
              await batch.commit();
            }
            const idSet = new Set(ids);
            setReports((prev) => prev.filter((item) => !idSet.has(item.id)));
            setConfirmDeleteResolvedReports(false);
            await logActivity({
              actorId: firebaseUser.uid,
              actorName: profile?.fullName || firebaseUser.displayName || 'Admin',
              action: 'BULK_DELETE_RESOLVED_REPORTS',
              entityType: 'reports',
              entityId: 'bulk',
              summary: `Deleted ${ids.length} actioned moderation report(s)`,
            });
            notify(
              lang === 'hi'
                ? `कार्रवाई हो चुकी ${ids.length} पुरानी रिपोर्ट हटा दी गईं।`
                : `Deleted ${ids.length} resolved report(s).`,
              'success',
            );
          } catch (err) {
            console.error('Bulk delete resolved reports error:', err);
            notify(lang === 'hi' ? 'पुरानी रिपोर्ट हटाई नहीं जा सकीं।' : 'Could not delete resolved reports.', 'error');
          } finally {
            setDeletingReportBusy(false);
          }
        };

        return (
          <div className="space-y-3">
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#121417]">
                {([
                  { id: 'all', label: lang === 'hi' ? `सभी (${reports.length})` : `All (${reports.length})` },
                  { id: 'open', label: lang === 'hi' ? `कार्रवाई बाकी (${openReportsCount})` : `Pending (${openReportsCount})` },
                  { id: 'resolved', label: lang === 'hi' ? `कार्रवाई हो चुकी (${resolvedReports.length})` : `Resolved (${resolvedReports.length})` },
                ] as const).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setReportFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                      reportFilter === f.id
                        ? 'bg-white dark:bg-[#1E3A5F] text-[#181B20] dark:text-white shadow-xs'
                        : 'text-[#5B6270] dark:text-slate-400'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {resolvedReports.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {confirmDeleteResolvedReports ? (
                    <>
                      <button
                        type="button"
                        disabled={deletingReportBusy}
                        onClick={() => void handleDeleteAllResolvedReports()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {deletingReportBusy
                          ? lang === 'hi' ? 'हटा रहे हैं...' : 'Deleting...'
                          : lang === 'hi'
                            ? `पक्का हटाएं (${resolvedReports.length})`
                            : `Confirm Delete (${resolvedReports.length})`}
                      </button>
                      <button
                        type="button"
                        disabled={deletingReportBusy}
                        onClick={() => setConfirmDeleteResolvedReports(false)}
                        className="px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] cursor-pointer"
                      >
                        {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={deletingReportBusy}
                      onClick={() => setConfirmDeleteResolvedReports(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/50 font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {lang === 'hi'
                        ? `कार्रवाई हो चुकी रिपोर्ट हटाएं (${resolvedReports.length})`
                        : `Delete Resolved Reports (${resolvedReports.length})`}
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
              {filteredReports.length === 0 ? (
                <div className="p-6 text-xs text-[#5B6270]">
                  {lang === 'hi' ? 'कोई सुरक्षा रिपोर्ट नहीं मिली।' : 'No moderation reports found.'}
                </div>
              ) : (
                filteredReports.map((r) => {
                  const reporter = members.find((m) => m.uid === r.reporterId);
                  const reportedMember = r.targetType === 'user' ? members.find((m) => m.uid === r.targetId) : undefined;
                  const isActioned = isActionedReport(r);
                  const isConfirmingDel = confirmDeleteReportId === r.id;
                  return (
                    <div key={r.id} className="p-4 flex flex-wrap items-center justify-between text-xs gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="font-semibold flex flex-wrap items-center gap-2">
                          <span>
                            {r.targetType.toUpperCase()} · {reportedMember ? `${reportedMember.fullName} (${reportedMember.memberCode})` : r.targetId}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              r.status === 'resolved'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                                : r.status === 'reviewed'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {r.status === 'resolved'
                              ? lang === 'hi' ? 'कार्रवाई पूर्ण' : 'Resolved'
                              : r.status === 'reviewed'
                                ? lang === 'hi' ? 'समीक्षित' : 'Reviewed'
                                : lang === 'hi' ? 'लंबित' : 'Open'}
                          </span>
                          {reportedMember?.status === 'suspended' && (
                            <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300 text-[10px] font-semibold">
                              {lang === 'hi' ? 'निलंबित' : 'Suspended'}
                            </span>
                          )}
                        </div>
                        <div className="text-[#5B6270] dark:text-slate-300 whitespace-pre-wrap">{r.reason}</div>
                        {r.attachments && r.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {r.attachments.map((att, idx) => (
                              <MediaThumbnailCard
                                key={idx}
                                url={att.url}
                                name={att.name}
                                mimeType={att.mimeType}
                                lang={lang}
                                onPreview={(asset) => setPreviewAsset(asset)}
                                size="sm"
                              />
                            ))}
                          </div>
                        )}
                        <div className="text-[11px] text-[#78808E]">
                          {lang === 'hi' ? 'रिपोर्टकर्ता:' : 'Reporter:'} {reporter?.fullName || r.reporterId} · {formatDate(r.createdAt)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {isSuperAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setRecoverJumpUid(reportedMember?.uid || r.reporterId);
                              setTab('calls_chats');
                            }}
                            className="px-3 py-1.5 rounded-lg border border-[#1E3A5F] text-[#1E3A5F] dark:border-[#C59D5F] dark:text-[#C59D5F] font-medium cursor-pointer"
                          >
                            {lang === 'hi' ? 'चैट रिकवर देखें' : 'Inspect Chats'}
                          </button>
                        )}
                        {reportedMember && reportedMember.role !== 'super_admin' && (
                          <button
                            type="button"
                            disabled={busyUid === reportedMember.uid}
                            onClick={() =>
                              updateMemberStatus(
                                reportedMember,
                                reportedMember.status === 'suspended' ? 'active' : 'suspended',
                              )
                            }
                            className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                              reportedMember.status === 'suspended'
                                ? 'bg-emerald-700 text-white'
                                : 'bg-rose-600 text-white'
                            }`}
                          >
                            {reportedMember.status === 'suspended'
                              ? lang === 'hi' ? 'सक्रिय करें' : 'Unblock'
                              : lang === 'hi' ? 'सस्पेंड करें' : 'Suspend User'}
                          </button>
                        )}
                        {!isActioned && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await updateDoc(doc(db, 'reports', r.id), { status: 'resolved' });
                                setReports((prev) =>
                                  prev.map((item) => (item.id === r.id ? { ...item, status: 'resolved' } : item)),
                                );
                                notify(lang === 'hi' ? 'रिपोर्ट हल की गई।' : 'Report marked resolved.', 'success');
                              } catch (err) {
                                console.error('Resolve report error:', err);
                                notify(lang === 'hi' ? 'रिपोर्ट अपडेट नहीं हो सकी।' : 'Could not resolve report.', 'error');
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#1E3A5F] text-white cursor-pointer font-medium"
                          >
                            {lang === 'hi' ? 'हल चिह्नित करें' : 'Mark Resolved'}
                          </button>
                        )}
                        {isConfirmingDel ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingReportBusy}
                              onClick={() => void handleDeleteSingleReport(r)}
                              className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-50"
                            >
                              {deletingReportBusy
                                ? lang === 'hi' ? 'हटा रहे...' : 'Deleting...'
                                : lang === 'hi' ? 'पक्का हटाएं' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingReportBusy}
                              onClick={() => setConfirmDeleteReportId(null)}
                              className="px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] cursor-pointer"
                            >
                              {lang === 'hi' ? 'रद्द' : 'Cancel'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={deletingReportBusy}
                            onClick={() => setConfirmDeleteReportId(r.id)}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border font-semibold cursor-pointer disabled:opacity-50 ${
                              isActioned
                                ? 'border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/50'
                                : 'border-[#D9D3C7] dark:border-[#2E343C] text-slate-600 dark:text-slate-300 hover:text-red-600 hover:border-red-300'
                            }`}
                            title={
                              isActioned
                                ? lang === 'hi' ? 'पुरानी रिपोर्ट हटाएं' : 'Delete actioned report'
                                : lang === 'hi' ? 'रिपोर्ट हटाएं' : 'Delete report'
                            }
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{lang === 'hi' ? 'हटाएं' : 'Delete'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        );
      })()}

      {tab === 'trash' && (
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
          {trashItems.length === 0 ? (
            <div className="p-6 text-xs text-[#5B6270]">Recycle Bin is empty.</div>
          ) : (
            trashItems.map((item) => (
              <div key={item.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold">{item.title}</div>
                  <div className="text-[#78808E]">{item.collectionName} · Deleted by {item.deletedByName} · {formatDate(item.deletedAt)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => restoreItem(item)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-800 text-white cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Restore
                  </button>
                  <button
                    onClick={() => purgeItem(item)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-700 text-white cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Purge
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'logs' && (() => {
        const q = logSearch.trim().toLowerCase();
        const filteredLogs = logs.filter((l) => {
          if (!q) return true;
          return (
            (l.action || '').toLowerCase().includes(q) ||
            (l.actorName || '').toLowerCase().includes(q) ||
            (l.summary || '').toLowerCase().includes(q) ||
            (l.entityType || '').toLowerCase().includes(q)
          );
        });

        const getOldLogIds = (days: number) => {
          const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
          return logs
            .filter((l) => {
              const t = Date.parse(l.createdAt || '');
              return Number.isFinite(t) && t < cutoff;
            })
            .map((l) => l.id);
        };

        const executeDeleteLogs = async (ids: string[]) => {
          if (ids.length === 0 || deletingLogsBusy) return;
          setDeletingLogsBusy(true);
          try {
            const chunkSize = 400;
            for (let i = 0; i < ids.length; i += chunkSize) {
              const batch = writeBatch(db);
              for (const id of ids.slice(i, i + chunkSize)) {
                batch.delete(doc(db, 'activityLogs', id));
              }
              await batch.commit();
            }
            const idSet = new Set(ids);
            setLogs((prev) => prev.filter((l) => !idSet.has(l.id)));
            setSelectedLogIds((prev) => {
              const next = new Set(prev);
              ids.forEach((id) => next.delete(id));
              return next;
            });
            setPendingLogDelete(null);
            notify(
              lang === 'hi'
                ? `${ids.length} पुराने ऑडिट लॉग हटा दिए गए।`
                : `Deleted ${ids.length} audit log(s).`,
              'success',
            );
          } catch (err) {
            console.error('Delete audit logs error:', err);
            notify(
              lang === 'hi'
                ? 'ऑडिट लॉग हटाए नहीं जा सके। कृपया अनुमति जांचें।'
                : 'Could not delete audit logs.',
              'error',
            );
          } finally {
            setDeletingLogsBusy(false);
          }
        };

        const toggleSelectAllVisible = () => {
          const allSelected =
            filteredLogs.length > 0 && filteredLogs.every((l) => selectedLogIds.has(l.id));
          if (allSelected) {
            setSelectedLogIds((prev) => {
              const next = new Set(prev);
              filteredLogs.forEach((l) => next.delete(l.id));
              return next;
            });
          } else {
            setSelectedLogIds((prev) => {
              const next = new Set(prev);
              filteredLogs.forEach((l) => next.add(l.id));
              return next;
            });
          }
        };

        const older7Ids = getOldLogIds(7);
        const older30Ids = getOldLogIds(30);

        return (
          <div className="space-y-3">
            {logsLoadError && (
              <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-800 dark:text-red-200">
                {lang === 'hi'
                  ? `ऑडिट लॉग लोड करने में त्रुटि: ${logsLoadError}`
                  : `Could not load audit logs: ${logsLoadError}`}
              </div>
            )}

            {/* Audit Log Search & Cleanup Controls */}
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-1">
                {filteredLogs.length > 0 && (
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6270] dark:text-slate-300 cursor-pointer shrink-0 px-2">
                    <input
                      type="checkbox"
                      checked={filteredLogs.length > 0 && filteredLogs.every((l) => selectedLogIds.has(l.id))}
                      onChange={toggleSelectAllVisible}
                      className="rounded border-[#D9D3C7]"
                    />
                    <span>{lang === 'hi' ? 'सभी चुनें' : 'Select All'}</span>
                  </label>
                )}
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-[#78808E] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder={lang === 'hi' ? 'लॉग, नाम या कार्य खोजें...' : 'Search action, actor, summary...'}
                    className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {selectedLogIds.size > 0 && (
                  <button
                    type="button"
                    disabled={deletingLogsBusy}
                    onClick={() =>
                      setPendingLogDelete({
                        ids: Array.from(selectedLogIds),
                        label:
                          lang === 'hi'
                            ? `${selectedLogIds.size} चयनित ऑडिट लॉग`
                            : `${selectedLogIds.size} selected audit log(s)`,
                      })
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-medium cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {lang === 'hi'
                      ? `चयनित हटाएं (${selectedLogIds.size})`
                      : `Delete Selected (${selectedLogIds.size})`}
                  </button>
                )}
                <button
                  type="button"
                  disabled={deletingLogsBusy || older7Ids.length === 0}
                  onClick={() =>
                    setPendingLogDelete({
                      ids: older7Ids,
                      label:
                        lang === 'hi'
                          ? `7 दिन से पुराने ${older7Ids.length} लॉग`
                          : `${older7Ids.length} log(s) older than 7 days`,
                    })
                  }
                  className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 font-medium cursor-pointer disabled:opacity-40"
                >
                  {lang === 'hi' ? `7+ दिन पुराने (${older7Ids.length})` : `Older 7d (${older7Ids.length})`}
                </button>
                <button
                  type="button"
                  disabled={deletingLogsBusy || older30Ids.length === 0}
                  onClick={() =>
                    setPendingLogDelete({
                      ids: older30Ids,
                      label:
                        lang === 'hi'
                          ? `30 दिन से पुराने ${older30Ids.length} लॉग`
                          : `${older30Ids.length} log(s) older than 30 days`,
                    })
                  }
                  className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 font-medium cursor-pointer disabled:opacity-40"
                >
                  {lang === 'hi' ? `30+ दिन पुराने (${older30Ids.length})` : `Older 30d (${older30Ids.length})`}
                </button>
                <button
                  type="button"
                  disabled={deletingLogsBusy || logs.length === 0}
                  onClick={() =>
                    setPendingLogDelete({
                      ids: logs.map((l) => l.id),
                      label:
                        lang === 'hi'
                          ? `सभी ${logs.length} ऑडिट लॉग`
                          : `all ${logs.length} loaded audit log(s)`,
                    })
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600/10 text-red-700 dark:text-red-400 hover:bg-red-600/20 font-medium cursor-pointer disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {lang === 'hi' ? 'सभी हटाएं' : 'Clear All'}
                </button>
              </div>
            </div>

            {/* Inline Delete Confirmation Banner */}
            {pendingLogDelete && (
              <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="font-medium text-red-900 dark:text-red-200">
                  {lang === 'hi'
                    ? `क्या आप वाकई ${pendingLogDelete.label} को स्थायी रूप से हटाना चाहते हैं?`
                    : `Permanently delete ${pendingLogDelete.label}?`}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deletingLogsBusy}
                    onClick={() => setPendingLogDelete(null)}
                    className="px-3 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] cursor-pointer"
                  >
                    {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    disabled={deletingLogsBusy}
                    onClick={() => void executeDeleteLogs(pendingLogDelete.ids)}
                    className="px-3.5 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {deletingLogsBusy
                      ? lang === 'hi' ? 'हटा रहे हैं...' : 'Deleting...'
                      : lang === 'hi' ? 'हाँ, हटाएं' : 'Confirm Delete'}
                  </button>
                </div>
              </div>
            )}

            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
              {filteredLogs.length === 0 ? (
                <div className="p-6 text-xs text-[#5B6270] text-center">
                  {lang === 'hi' ? 'कोई ऑडिट लॉग नहीं मिला।' : 'No activity logs found.'}
                </div>
              ) : (
                filteredLogs.map((l) => {
                  const checked = selectedLogIds.has(l.id);
                  return (
                    <div key={l.id} className="p-4 text-xs flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setSelectedLogIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(l.id)) next.delete(l.id);
                              else next.add(l.id);
                              return next;
                            });
                          }}
                          className="mt-0.5 rounded border-[#D9D3C7] shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold flex items-center gap-1.5">
                            <Activity className="w-3.5 h-3.5 text-[#1E3A5F] dark:text-[#C59D5F] shrink-0" />
                            <span className="truncate">{l.action} · {l.actorName}</span>
                          </div>
                          <p className="text-[#5B6270] dark:text-slate-400 mt-0.5 break-words">{l.summary}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[#78808E] whitespace-nowrap">
                          {formatDate(l.createdAt)} {formatTime(l.createdAt)}
                        </span>
                        <button
                          type="button"
                          disabled={deletingLogsBusy}
                          onClick={() => void executeDeleteLogs([l.id])}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer disabled:opacity-40"
                          title={lang === 'hi' ? 'लॉग हटाएं' : 'Delete log'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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

      {tab === 'tones' && (
        <AdminSoundSettingsPanel
          lang={lang}
          adminUid={firebaseUser?.uid || ''}
          adminName={profile?.fullName || 'Super Admin'}
          isSuperAdmin={isSuperAdmin}
          notify={notify}
        />
      )}

      {tab === 'setup' && (
        <div className="grid md:grid-cols-2 gap-6">
          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 space-y-3 text-xs">
            <h2 className="text-base font-semibold">External Integrations & Secrets</h2>
            <p className="text-[#5B6270]">
              Razorpay Gateway: <strong>{integrations?.razorpayConfigured ? 'Configured' : 'Requires RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET'}</strong>
            </p>
            <p className="text-[#5B6270]">
              Licensed Audio Bible: <strong>{integrations?.licensedAudioBibleConfigured ? 'Configured' : 'Optional LICENSED_AUDIO_BIBLE_BASE_URL'}</strong>
            </p>
            <p className="text-[#5B6270]">
              WebRTC Calls & Meetings Signaling: <strong>Active (/ws)</strong>
            </p>
            <p className="text-[#5B6270]">
              File Upload Storage: <strong>Active (/api/upload, 15MB max)</strong>
            </p>
            <p className="text-[#5B6270] pt-2 border-t border-[#EFECE6] dark:border-[#262B32]">
              Email/Password Login: Enable the Email/Password provider inside Firebase Console → Authentication → Sign-in method (Google Login is ready immediately).
            </p>
          </div>
          <AdminApkPanel
            lang={lang}
            adminUid={firebaseUser?.uid}
            onNotify={notify}
          />
        </div>
      )}
      <ReceiptModal
        donation={previewDonation}
        lang={lang}
        onClose={() => setPreviewDonation(null)}
      />

      {rejectTarget && (
        <div
          className="fixed inset-0 z-[85] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !givingActionBusy && setRejectTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-[#181B20] dark:text-white flex items-center gap-2">
              <XCircle className="w-5 h-5 text-red-600" />
              {lang === 'hi' ? 'भुगतान अस्वीकृत करें' : 'Reject Payment'}
            </h3>
            <p className="text-xs text-[#5B6270] dark:text-slate-400">
              {rejectTarget.receiptNumber} · {rejectTarget.donorName} · ₹ {Number(rejectTarget.amount || 0).toLocaleString('en-IN')}
            </p>
            <textarea
              maxLength={500}
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder={lang === 'hi' ? 'अस्वीकार करने का कारण दर्ज करें (वैकल्पिक)' : 'Enter rejection reason (optional)'}
              className="w-full px-3 py-2 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={givingActionBusy}
                onClick={() => setRejectTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={givingActionBusy}
                onClick={() => executeAdminDonationStatus(rejectTarget, 'rejected', rejectReason)}
                className="px-4 py-2 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {givingActionBusy
                  ? lang === 'hi' ? 'प्रक्रिया...' : 'Saving...'
                  : lang === 'hi' ? 'अस्वीकृत करें' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 z-[85] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !givingActionBusy && setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-[#181B20] dark:text-white flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-red-600" />
              {lang === 'hi' ? 'रसीद स्थायी रूप से हटाएं' : 'Delete Receipt'}
            </h3>
            <p className="text-xs text-[#5B6270] dark:text-slate-400">
              {lang === 'hi'
                ? `क्या आप रसीद ${deleteTarget.receiptNumber} (${deleteTarget.donorName}) को स्थायी रूप से हटाना चाहते हैं?`
                : `Permanently delete receipt ${deleteTarget.receiptNumber} (${deleteTarget.donorName})?`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={givingActionBusy}
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={givingActionBusy}
                onClick={() => executeDeleteDonation(deleteTarget)}
                className="px-4 py-2 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {givingActionBusy
                  ? lang === 'hi' ? 'हटाया जा रहा है...' : 'Deleting...'
                  : lang === 'hi' ? 'स्थायी हटाएं' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
      <MemberProfileModal
        targetUid={inspectMemberUid}
        initialProfile={inspectMemberInitial}
        onClose={() => {
          setInspectMemberUid(null);
          setInspectMemberInitial(null);
        }}
      />
      <MediaPreviewModal
        asset={previewAsset}
        lang={lang}
        onClose={() => setPreviewAsset(null)}
      />
    </div>
  );
};
