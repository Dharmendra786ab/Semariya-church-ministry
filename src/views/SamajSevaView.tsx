import React, { useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Calendar,
  Download,
  Edit3,
  Eye,
  FileText,
  Film,
  HandHeart,
  Image as ImageIcon,
  MapPin,
  Phone,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { db, uploadFileToServer } from '../lib/firebase';
import { loadPublicAvatarMap, resolveOwnerAvatar } from '../lib/avatarDirectory';
import { deletePrivateContact, loadPrivateContactsMap, savePrivateContact } from '../lib/privateContacts';
import { generateVideoThumbnail } from '../lib/media';
import { broadcastNotificationWithPush } from '../lib/backgroundPush';
import { formatDate, inferMediaKind, isSafeUrl, logActivity, softDeleteToRecycleBin } from '../lib/utils';
import { useApp } from '../components/AppContext';
import { MediaEditorModal } from '../components/MediaEditorModal';
import {
  MediaDownloadButton,
  MediaImage,
  MediaPreviewModal,
  MediaThumbnailCard,
  MediaVideo,
  type PreviewAsset,
} from '../components/MediaPreview';
import { UserAvatar } from '../components/UserAvatar';
import type { SamajSevaAttachment, SamajSevaCategory, SamajSevaEntry } from '../types/models';

const HERO_IMG = '/src/assets/images/semariya_community_event_1797777937077.jpg';

const CATEGORIES: { id: SamajSevaCategory; hi: string; en: string }[] = [
  { id: 'food', hi: 'भोजन वितरण', en: 'Food Distribution' },
  { id: 'education', hi: 'शिक्षा सहायता', en: 'Education Support' },
  { id: 'health', hi: 'स्वास्थ्य सेवा', en: 'Healthcare' },
  { id: 'clothing', hi: 'वस्त्र एवं कंबल वितरण', en: 'Clothing & Essentials' },
  { id: 'relief', hi: 'राहत कार्य', en: 'Relief Work' },
  { id: 'other', hi: 'अन्य समाज सेवा', en: 'Other Service' },
];

const MAX_ATTACHMENTS = 15;

interface PendingAttachment {
  id: string;
  file: File;
  kind: 'image' | 'video' | 'file';
  previewUrl?: string;
  posterUrl?: string;
}

export const SamajSevaView: React.FC = () => {
  const { firebaseUser, profile, isAdmin, isPastorOrAdmin, lang, notify } = useApp();
  const [entries, setEntries] = useState<SamajSevaEntry[]>([]);
  const [ownerAvatarMap, setOwnerAvatarMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingEntry, setEditingEntry] = useState<SamajSevaEntry | null>(null);

  // Filters
  const [searchText, setSearchText] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | SamajSevaCategory>('all');

  // Form state
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<SamajSevaCategory>('food');
  const [name, setName] = useState(profile?.fullName || '');
  const [mobile, setMobile] = useState(profile?.mobile || '');
  const [address, setAddress] = useState(profile?.address || '');
  const [serviceDate, setServiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [beneficiaries, setBeneficiaries] = useState('');
  const [details, setDetails] = useState('');
  const [existingAttachments, setExistingAttachments] = useState<SamajSevaAttachment[]>([]);
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const activePreviewUrlsRef = React.useRef<Set<string>>(new Set());

  // Modal preview (photo, video, PDF, file)
  const [previewAsset, setPreviewAsset] = useState<PreviewAsset | null>(null);
  const [editingAttachmentId, setEditingAttachmentId] = useState<string | null>(null);

  useEffect(() => {
    if (profile && !editingEntry) {
      setName((prev) => prev || profile.fullName || '');
      setMobile((prev) => prev || profile.mobile || '');
      setAddress((prev) => prev || profile.address || '');
    }
  }, [profile, editingEntry]);

  const loadEntries = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    try {
      const [snap, privateContactsMap, avatarMap] = await Promise.all([
        (async () => {
          if (isPastorOrAdmin) {
            try {
              return await getDocs(query(collection(db, 'samajSeva'), limit(80)));
            } catch {
              return await getDocs(query(collection(db, 'samajSeva'), where('isDeleted', '==', false), limit(60)));
            }
          }
          return await getDocs(query(collection(db, 'samajSeva'), where('isDeleted', '==', false), limit(60)));
        })(),
        loadPrivateContactsMap(isAdmin, 'samajseva'),
        loadPublicAvatarMap(),
      ]);
      setOwnerAvatarMap(avatarMap);
      const list = snap.docs
        .map((d) => {
          const raw = d.data() as Omit<SamajSevaEntry, 'id'>;
          return {
            id: d.id,
            ...raw,
            mobile: isAdmin ? privateContactsMap.get(d.id) || raw.mobile || '' : '',
          };
        })
        .filter((e) => !e.isDeleted)
        .sort((a, b) => (b.serviceDate || '').localeCompare(a.serviceDate || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
      setEntries(list);
    } catch (error) {
      console.error('Samaj Seva load error:', error);
      notify(
        lang === 'hi'
          ? 'समाज सेवा विवरण लोड नहीं हो सके।'
          : 'Could not load community service records.',
        'error',
      );
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, isAdmin, isPastorOrAdmin, lang, notify]);

  useEffect(() => {
    loadEntries();
  }, [loadEntries]);

  useEffect(() => {
    const urls = activePreviewUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  const resetForm = () => {
    pendingFiles.forEach((p) => {
      if (p.previewUrl) {
        URL.revokeObjectURL(p.previewUrl);
        activePreviewUrlsRef.current.delete(p.previewUrl);
      }
    });
    setTitle('');
    setCategory('food');
    setName(profile?.fullName || '');
    setMobile(profile?.mobile || '');
    setAddress(profile?.address || '');
    setServiceDate(new Date().toISOString().slice(0, 10));
    setBeneficiaries('');
    setDetails('');
    setExistingAttachments([]);
    setPendingFiles([]);
    setUploadStatus('');
    setEditingEntry(null);
  };

  const openEdit = (entry: SamajSevaEntry) => {
    setEditingEntry(entry);
    setTitle(entry.title);
    setCategory(entry.category);
    setName(entry.name);
    setMobile(isAdmin ? entry.mobile || '' : '');
    setAddress(entry.address || '');
    setServiceDate(entry.serviceDate);
    setBeneficiaries(entry.beneficiaries ? String(entry.beneficiaries) : '');
    setDetails(entry.details);
    setExistingAttachments(entry.attachments || []);
    pendingFiles.forEach((p) => {
      if (p.previewUrl) {
        URL.revokeObjectURL(p.previewUrl);
        activePreviewUrlsRef.current.delete(p.previewUrl);
      }
    });
    setPendingFiles([]);
    setUploadStatus('');
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const addSelectedFiles = (fileList: FileList | null, forcedKind?: 'image' | 'video' | 'file') => {
    if (!fileList || fileList.length === 0) return;
    const totalCount = existingAttachments.length + pendingFiles.length;
    const remaining = MAX_ATTACHMENTS - totalCount;
    if (remaining <= 0) {
      notify(
        lang === 'hi'
          ? `अधिकतम ${MAX_ATTACHMENTS} फ़ाइल/फ़ोटो/वीडियो जोड़े जा सकते हैं।`
          : `Maximum ${MAX_ATTACHMENTS} attachments allowed per record.`,
        'error',
      );
      return;
    }

    const picked = Array.from(fileList).slice(0, remaining);
    const additions: PendingAttachment[] = [];
    for (const file of picked) {
      const mime = (file.type || '').toLowerCase();
      const isImage = mime.startsWith('image/');
      if (!isImage && file.size > 15 * 1024 * 1024) {
        notify(
          lang === 'hi'
            ? `"${file.name}" 15MB से बड़ी है। कृपया छोटी फ़ाइल चुनें।`
            : `"${file.name}" exceeds 15MB limit. Please choose a smaller file.`,
          'error',
        );
        continue;
      }
      let kind: 'image' | 'video' | 'file' = forcedKind || 'file';
      if (isImage) kind = 'image';
      else if (mime.startsWith('video/')) kind = 'video';
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const previewUrl = URL.createObjectURL(file);
      activePreviewUrlsRef.current.add(previewUrl);
      additions.push({
        id,
        file,
        kind,
        previewUrl,
      });
      if (kind === 'video') {
        void generateVideoThumbnail(file).then((poster) => {
          if (!poster) return;
          setPendingFiles((prev) =>
            prev.map((item) => (item.id === id ? { ...item, posterUrl: poster } : item)),
          );
        });
      }
    }
    if (additions.length > 0) {
      setPendingFiles((prev) => [...prev, ...additions]);
    }
  };

  const removePending = (id: string) => {
    setPendingFiles((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
        activePreviewUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !profile) {
      notify(lang === 'hi' ? 'कृपया पहले लॉग इन करें।' : 'Please sign in first.', 'error');
      return;
    }
    if (title.trim().length < 2) {
      notify(lang === 'hi' ? 'सेवा का शीर्षक कम से कम 2 अक्षरों का होना चाहिए।' : 'Title must be at least 2 characters.', 'error');
      return;
    }
    if (!name.trim()) {
      notify(lang === 'hi' ? 'कृपया नाम दर्ज करें।' : 'Please enter a coordinator name.', 'error');
      return;
    }
    if (details.trim().length < 3) {
      notify(lang === 'hi' ? 'कृपया सेवा का विवरण कम से कम 3 अक्षरों में लिखें।' : 'Please enter service details (at least 3 characters).', 'error');
      return;
    }

    setSubmitting(true);
    setUploadStatus('');
    try {
      const uploadedAttachments: SamajSevaAttachment[] = [];
      for (let i = 0; i < pendingFiles.length; i++) {
        const pending = pendingFiles[i];
        setUploadStatus(
          lang === 'hi'
            ? `फ़ाइल अपलोड हो रही है (${i + 1}/${pendingFiles.length})...`
            : `Uploading file (${i + 1}/${pendingFiles.length})...`,
        );
        const up = await uploadFileToServer(pending.file);
        uploadedAttachments.push({
          url: up.url.slice(0, 600),
          name: (up.name || pending.file.name || 'file').slice(0, 180),
          mimeType: (up.mimeType || pending.file.type || 'application/octet-stream').slice(0, 100),
          kind: pending.kind,
        });
      }

      setUploadStatus(lang === 'hi' ? 'डेटाबेस में सहेजा जा रहा है...' : 'Saving to database...');
      const sanitizedExisting = existingAttachments
        .filter((a) => Boolean(a && typeof a.url === 'string' && a.url.length <= 600))
        .map((a) => ({
          url: a.url.slice(0, 600),
          name: (a.name || 'file').slice(0, 180),
          mimeType: (a.mimeType || 'application/octet-stream').slice(0, 100),
          kind: (a.kind === 'image' || a.kind === 'video' ? a.kind : 'file') as 'image' | 'video' | 'file',
        }));

      const finalAttachments = [...sanitizedExisting, ...uploadedAttachments].slice(0, MAX_ATTACHMENTS);
      const rawBen = beneficiaries.trim();
      const parsedBen = rawBen ? Math.round(Number(rawBen)) : undefined;
      const numBeneficiaries =
        parsedBen !== undefined && Number.isFinite(parsedBen)
          ? Math.max(0, Math.min(100000, parsedBen))
          : undefined;
      const now = new Date().toISOString();

      const cleanMobile = mobile.trim().slice(0, 25);

      const payload: Record<string, unknown> = {
        ownerId: editingEntry ? editingEntry.ownerId : firebaseUser.uid,
        title: title.trim().slice(0, 200),
        category,
        name: name.trim().slice(0, 120),
        address: address.trim().slice(0, 300),
        serviceDate: (serviceDate || now.slice(0, 10)).slice(0, 20),
        details: details.trim().slice(0, 4000),
        attachments: finalAttachments,
        isDeleted: false,
        createdAt: editingEntry ? editingEntry.createdAt : now,
        updatedAt: now,
      };
      if (numBeneficiaries !== undefined) {
        payload.beneficiaries = numBeneficiaries;
      }

      if (editingEntry) {
        await updateDoc(doc(db, 'samajSeva', editingEntry.id), payload);
        if (cleanMobile) {
          await savePrivateContact({
            ownerId: editingEntry.ownerId,
            entityType: 'samajseva',
            entityId: editingEntry.id,
            mobile: cleanMobile,
          });
        } else if (isAdmin) {
          void deletePrivateContact(isAdmin, 'samajseva', editingEntry.id);
        }
        await logActivity({
          actorId: firebaseUser.uid,
          actorName: profile.fullName,
          action: 'SAMAJ_SEVA_UPDATED',
          entityType: 'samajSeva',
          entityId: editingEntry.id,
          summary: `Updated Samaj Seva "${title.trim()}"`,
        });
        notify(lang === 'hi' ? 'समाज सेवा विवरण अपडेट किया गया।' : 'Community service record updated.', 'success');
      } else {
        const ref = await addDoc(collection(db, 'samajSeva'), payload);
        if (cleanMobile) {
          await savePrivateContact({
            ownerId: firebaseUser.uid,
            entityType: 'samajseva',
            entityId: ref.id,
            mobile: cleanMobile,
          });
        }
        await logActivity({
          actorId: firebaseUser.uid,
          actorName: profile.fullName,
          action: 'SAMAJ_SEVA_CREATED',
          entityType: 'samajSeva',
          entityId: ref.id,
          summary: `Recorded Samaj Seva "${title.trim()}"`,
        });

        const sevaCat = CATEGORIES.find((c) => c.id === category);
        const catText = sevaCat ? (lang === 'hi' ? sevaCat.hi : sevaCat.en) : category;
        const firstAtt = finalAttachments[0];
        const sevaNotif: Record<string, unknown> = {
          title: `${lang === 'hi' ? 'नई समाज सेवा' : 'Samaj Seva'}: ${title.trim()}`.slice(0, 160),
          message: details.trim().slice(0, 1000),
          fullDetails: [
            `${catText} · ${serviceDate || now.slice(0, 10)}`,
            `${lang === 'hi' ? 'प्रभारी' : 'Coordinator'}: ${name.trim()}`,
            address.trim() ? `${lang === 'hi' ? 'स्थान' : 'Location'}: ${address.trim()}` : '',
            numBeneficiaries !== undefined ? `${lang === 'hi' ? 'लाभार्थी' : 'People Helped'}: ${numBeneficiaries}` : '',
            `\n${details.trim()}`,
          ]
            .filter(Boolean)
            .join('\n')
            .slice(0, 4000),
          metaPrimary: `${catText} · ${serviceDate || now.slice(0, 10)}`.slice(0, 240),
          metaSecondary: (address.trim() || name.trim()).slice(0, 300),
          category: 'samajseva',
          sourceType: 'samajseva',
          sourceId: ref.id,
          targetUserId: 'all',
          isPrivate: false,
          authorId: firebaseUser.uid,
          authorName: name.trim().slice(0, 120),
          readBy: [],
          dismissedBy: [],
          isDeleted: false,
          createdAt: now,
        };
        if (firstAtt?.url) {
          sevaNotif.attachmentUrl = firstAtt.url.slice(0, 600);
          sevaNotif.attachmentName = firstAtt.name.slice(0, 200);
          sevaNotif.attachmentType = firstAtt.mimeType.slice(0, 100);
        }
        const createdNotif = await addDoc(collection(db, 'notifications'), sevaNotif).catch(() => null);
        broadcastNotificationWithPush({
          title: `${lang === 'hi' ? 'नई समाज सेवा' : 'Samaj Seva'}: ${title.trim()}`,
          body: `${lang === 'hi' ? 'नई समाज सेवा' : 'Samaj Seva'}: ${title.trim()}`.slice(0, 180),
          category: 'samajseva',
          excludeUid: firebaseUser.uid,
          notifId: createdNotif?.id,
        });

        notify(lang === 'hi' ? 'समाज सेवा जानकारी सफलतापूर्वक सहेजी गई।' : 'Community service record saved.', 'success');
      }

      resetForm();
      setShowForm(false);
      await loadEntries();
    } catch (err) {
      console.error('Samaj Seva submit error:', err);
      const code = (err as { code?: string })?.code || '';
      const raw = err instanceof Error ? err.message : String(err);
      if (code === 'permission-denied' || raw.includes('permission-denied')) {
        notify(
          lang === 'hi'
            ? 'डेटाबेस अनुमति त्रुटि — कृपया दोबारा लॉग इन करके प्रयास करें।'
            : 'Permission denied while saving. Please sign in again and retry.',
          'error',
        );
      } else if (code === 'unavailable' || raw.toLowerCase().includes('offline')) {
        notify(
          lang === 'hi'
            ? 'डेटाबेस से कनेक्ट नहीं हो सका। कृपया इंटरनेट जांचकर पुनः प्रयास करें।'
            : 'Could not reach the database. Please check your internet connection and retry.',
          'error',
        );
      } else if (raw.toLowerCase().includes('failed to fetch')) {
        notify(
          lang === 'hi'
            ? 'फ़ाइल अपलोड सर्वर से कनेक्ट नहीं हो सका। कृपया इंटरनेट जांचकर, पेज रिफ्रेश करके पुनः प्रयास करें।'
            : 'Could not reach the upload server. Please check your connection, refresh, and try again.',
          'error',
        );
      } else {
        notify(raw || (lang === 'hi' ? 'सहेजने में त्रुटि हुई।' : 'Save failed.'), 'error');
      }
    } finally {
      setSubmitting(false);
      setUploadStatus('');
    }
  };

  const handleSoftDelete = async (entry: SamajSevaEntry) => {
    if (!firebaseUser || !profile) return;
    try {
      await softDeleteToRecycleBin({
        collectionName: 'samajSeva',
        docId: entry.id,
        title: `Samaj Seva: ${entry.title}`,
        deletedBy: firebaseUser.uid,
        deletedByName: profile.fullName,
      });
      notify(lang === 'hi' ? 'रीसायकल बिन में भेजा गया।' : 'Moved to Recycle Bin.', 'info');
      await loadEntries();
    } catch (err) {
      console.error('Samaj Seva delete error:', err);
      notify(
        lang === 'hi' ? 'रिकॉर्ड हटाया नहीं जा सका।' : 'Could not delete record.',
        'error',
      );
    }
  };

  const getCategoryLabel = (id: SamajSevaCategory) => {
    const found = CATEGORIES.find((c) => c.id === id);
    return found ? (lang === 'hi' ? found.hi : found.en) : id;
  };

  const filteredEntries = entries.filter((entry) => {
    if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false;
    const q = searchText.trim().toLowerCase();
    if (!q) return true;
    return (
      entry.title.toLowerCase().includes(q) ||
      entry.name.toLowerCase().includes(q) ||
      (entry.address || '').toLowerCase().includes(q) ||
      (isAdmin && (entry.mobile || '').toLowerCase().includes(q)) ||
      entry.details.toLowerCase().includes(q)
    );
  });

  const totalBeneficiaries = entries.reduce((sum, e) => sum + (Number(e.beneficiaries) || 0), 0);
  const totalAttachments = entries.reduce((sum, e) => sum + (e.attachments?.length || 0), 0);

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="relative rounded-2xl overflow-hidden bg-[#142944] min-h-[180px] flex items-end">
        <img
          src={HERO_IMG}
          alt="Semariya Church Ministry Samaj Seva"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B1726]/90 via-[#0B1726]/45 to-transparent" />
        <div className="relative z-10 w-full p-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="text-white">
            <h1 className="font-display text-3xl sm:text-4xl font-bold leading-tight">
              {lang === 'hi' ? 'समाज सेवा' : 'Samaj Seva'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-200 mt-1">
              {lang === 'hi'
                ? 'की गई समाज सेवा का पूरा विवरण — नाम, पता, मोबाइल, तारीख, फ़ोटो, वीडियो और फ़ाइलें एक साथ।'
                : 'Complete community service records with contact details, dates, photos, videos, and files attached together.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (showForm && !editingEntry) {
                setShowForm(false);
              } else {
                resetForm();
                setShowForm(true);
              }
            }}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-white text-[#1E3A5F] text-sm font-semibold hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {showForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            {showForm
              ? lang === 'hi' ? 'फ़ॉर्म बंद करें' : 'Close Form'
              : lang === 'hi' ? 'नई समाज सेवा जोड़ें' : 'Add Samaj Seva'}
          </button>
        </div>
      </section>

      {/* Summary Row */}
      <div className="grid grid-cols-3 gap-4">
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4">
          <div className="text-xs text-[#78808E]">{lang === 'hi' ? 'कुल सेवा कार्य' : 'Total Services'}</div>
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums mt-1">{entries.length}</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4">
          <div className="text-xs text-[#78808E]">{lang === 'hi' ? 'लाभार्थी' : 'Beneficiaries'}</div>
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums mt-1">{totalBeneficiaries.toLocaleString('en-IN')}</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4">
          <div className="text-xs text-[#78808E]">{lang === 'hi' ? 'फ़ोटो/वीडियो/फ़ाइल' : 'Attachments'}</div>
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums mt-1">{totalAttachments}</div>
        </div>
      </div>

      {/* Create / Edit Form */}
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-[#EFECE6] dark:border-[#262B32] pb-3">
            <h2 className="text-base font-semibold flex items-center gap-2">
              <HandHeart className="w-5 h-5 text-[#1E3A5F] dark:text-[#C59D5F]" />
              {editingEntry
                ? lang === 'hi' ? 'समाज सेवा विवरण संपादित करें' : 'Edit Community Service Record'
                : lang === 'hi' ? 'नई समाज सेवा की जानकारी दर्ज करें' : 'Record New Community Service'}
            </h2>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#5B6270] dark:text-slate-300 mb-1">
                {lang === 'hi' ? 'सेवा का शीर्षक *' : 'Service Title *'}
              </label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={lang === 'hi' ? 'उदा. गरीब परिवारों में राशन और भोजन वितरण' : 'e.g. Food & Ration Distribution'}
                className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6270] dark:text-slate-300 mb-1">
                {lang === 'hi' ? 'सेवा श्रेणी *' : 'Category *'}
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as SamajSevaCategory)}
                className="w-full h-11 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {lang === 'hi' ? c.hi : c.en}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6270] dark:text-slate-300 mb-1">
                {lang === 'hi' ? 'नाम (आयोजक / सेवा प्रभारी) *' : 'Name (Coordinator / Team) *'}
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={lang === 'hi' ? 'पूरा नाम' : 'Full Name'}
                className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6270] dark:text-slate-300 mb-1">
                {lang === 'hi' ? 'मोबाइल नंबर' : 'Mobile Number'}
              </label>
              <input
                type="tel"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="+91 98XXXXXX00"
                className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
              />
              <p className="text-[10px] text-[#78808E] mt-1">
                {lang === 'hi' ? '🔒 मोबाइल नंबर केवल एडमिन को दिखेगा' : '🔒 Mobile no. visible only to Admin'}
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6270] dark:text-slate-300 mb-1">
                {lang === 'hi' ? 'दिनांक *' : 'Date *'}
              </label>
              <input
                type="date"
                required
                value={serviceDate}
                onChange={(e) => setServiceDate(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#5B6270] dark:text-slate-300 mb-1">
                {lang === 'hi' ? 'पता / सेवा स्थान' : 'Address / Location'}
              </label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder={lang === 'hi' ? 'गांव / मोहल्ला / शहर' : 'Village / Area / City'}
                className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5B6270] dark:text-slate-300 mb-1">
                {lang === 'hi' ? 'लाभार्थियों की संख्या' : 'People Helped (optional)'}
              </label>
              <input
                type="number"
                min={0}
                max={100000}
                value={beneficiaries}
                onChange={(e) => setBeneficiaries(e.target.value)}
                placeholder={lang === 'hi' ? 'उदा. 50' : 'e.g. 50'}
                className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#5B6270] dark:text-slate-300 mb-1">
              {lang === 'hi' ? 'सेवा का पूरा विवरण *' : 'Full Service Details *'}
            </label>
            <textarea
              required
              rows={4}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder={
                lang === 'hi'
                  ? 'कब, कहां और किस प्रकार की सहायता प्रदान की गई, सहयोगी टीम आदि का पूरा विवरण लिखें...'
                  : 'Describe what service was performed, items provided, team members involved, and outcomes...'
              }
              className="w-full p-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
          </div>

          {/* Multi-Attachment Uploader: Photos + Videos + Documents TOGETHER */}
          <div className="space-y-3 pt-2 border-t border-[#EFECE6] dark:border-[#262B32]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#181B20] dark:text-white">
                {lang === 'hi'
                  ? `फ़ोटो, वीडियो और फ़ाइलें एक साथ जोड़ें (${existingAttachments.length + pendingFiles.length}/${MAX_ATTACHMENTS})`
                  : `Attach Photos, Videos & Files Together (${existingAttachments.length + pendingFiles.length}/${MAX_ATTACHMENTS})`}
              </div>
              <span className="text-[11px] text-[#78808E]">
                {lang === 'hi' ? 'प्रति फ़ाइल अधिकतम 15MB' : 'Max 15MB per file'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="h-12 px-4 rounded-xl border border-dashed border-[#1E3A5F] dark:border-[#C59D5F] text-xs font-medium text-[#1E3A5F] dark:text-[#C59D5F] flex items-center justify-center gap-2 cursor-pointer hover:bg-[#F0F4F8] dark:hover:bg-[#1F2733] transition-colors">
                <ImageIcon className="w-4 h-4 shrink-0" />
                {lang === 'hi' ? 'फ़ोटो जोड़ें (एक या अधिक)' : 'Add Photos (multiple)'}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    addSelectedFiles(e.target.files, 'image');
                    e.target.value = '';
                  }}
                />
              </label>

              <label className="h-12 px-4 rounded-xl border border-dashed border-[#1E3A5F] dark:border-[#C59D5F] text-xs font-medium text-[#1E3A5F] dark:text-[#C59D5F] flex items-center justify-center gap-2 cursor-pointer hover:bg-[#F0F4F8] dark:hover:bg-[#1F2733] transition-colors">
                <Film className="w-4 h-4 shrink-0" />
                {lang === 'hi' ? 'वीडियो जोड़ें (एक या अधिक)' : 'Add Videos (multiple)'}
                <input
                  type="file"
                  accept="video/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    addSelectedFiles(e.target.files, 'video');
                    e.target.value = '';
                  }}
                />
              </label>

              <label className="h-12 px-4 rounded-xl border border-dashed border-[#1E3A5F] dark:border-[#C59D5F] text-xs font-medium text-[#1E3A5F] dark:text-[#C59D5F] flex items-center justify-center gap-2 cursor-pointer hover:bg-[#F0F4F8] dark:hover:bg-[#1F2733] transition-colors">
                <FileText className="w-4 h-4 shrink-0" />
                {lang === 'hi' ? 'फ़ाइल/PDF जोड़ें' : 'Add Files / PDF'}
                <input
                  type="file"
                  accept="application/pdf,.doc,.docx,.txt,audio/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    addSelectedFiles(e.target.files, 'file');
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {/* Attachment Preview Queue */}
            {(existingAttachments.length > 0 || pendingFiles.length > 0) && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                {existingAttachments.map((att, idx) => (
                  <div
                    key={`${att.url}-${idx}`}
                    className="relative rounded-xl border border-[#E7E1D7] dark:border-[#2A2E35] bg-[#FAF9F7] dark:bg-[#121417] p-2 text-xs"
                  >
                    {att.kind === 'image' && isSafeUrl(att.url) && (
                      <MediaImage
                        url={att.url}
                        alt={att.name}
                        thumbnailOnly
                        onClick={() =>
                          setPreviewAsset({ url: att.url, name: att.name, mimeType: att.mimeType, kind: 'image' })
                        }
                        className="w-full h-24 object-cover rounded-lg mb-1.5 cursor-pointer"
                      />
                    )}
                    {att.kind === 'video' && isSafeUrl(att.url) && (
                      <MediaVideo
                        url={att.url}
                        name={att.name}
                        thumbnailOnly
                        onClick={() =>
                          setPreviewAsset({ url: att.url, name: att.name, mimeType: att.mimeType, kind: 'video' })
                        }
                        className="w-full h-24 rounded-lg mb-1.5 cursor-pointer"
                      />
                    )}
                    {att.kind === 'file' && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewAsset({ url: att.url, name: att.name, mimeType: att.mimeType })
                        }
                        className="w-full h-24 rounded-lg bg-[#F0F4F8] dark:bg-[#1E242D] flex items-center justify-center mb-1.5 cursor-pointer"
                      >
                        <FileText className="w-7 h-7 text-[#1E3A5F] dark:text-[#C59D5F]" />
                      </button>
                    )}
                    <div className="truncate text-[11px]">{att.name}</div>
                    <button
                      type="button"
                      onClick={() => setExistingAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      className="absolute top-1 right-1 p-1 rounded-full bg-black/70 text-white cursor-pointer"
                      aria-label="Remove"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}

                {pendingFiles.map((pf) => (
                  <div
                    key={pf.id}
                    className="relative rounded-xl border border-[#1E3A5F]/40 bg-[#F0F4F8]/50 dark:bg-[#1A222D] p-2 text-xs"
                  >
                    {pf.kind === 'image' && pf.previewUrl && (
                      <img
                        src={pf.previewUrl}
                        alt={pf.file.name}
                        onClick={() =>
                          setPreviewAsset({
                            url: pf.previewUrl!,
                            name: pf.file.name,
                            mimeType: pf.file.type,
                            kind: 'image',
                          })
                        }
                        className="w-full h-24 object-cover rounded-lg mb-1.5 cursor-pointer"
                      />
                    )}
                    {pf.kind === 'video' && pf.previewUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewAsset({
                            url: pf.previewUrl!,
                            name: pf.file.name,
                            mimeType: pf.file.type,
                            kind: 'video',
                          })
                        }
                        className="relative w-full h-24 rounded-lg mb-1.5 bg-black overflow-hidden cursor-pointer block"
                      >
                        {pf.posterUrl ? (
                          <img src={pf.posterUrl} alt={pf.file.name} className="w-full h-full object-cover" />
                        ) : (
                          <video
                            src={`${pf.previewUrl}#t=0.1`}
                            muted
                            playsInline
                            preload="metadata"
                            className="w-full h-full object-cover"
                          />
                        )}
                        <span className="absolute inset-0 bg-black/25 flex items-center justify-center">
                          <Film className="w-6 h-6 text-white" />
                        </span>
                      </button>
                    )}
                    {pf.kind === 'file' && (
                      <button
                        type="button"
                        onClick={() =>
                          pf.previewUrl &&
                          setPreviewAsset({
                            url: pf.previewUrl,
                            name: pf.file.name,
                            mimeType: pf.file.type,
                          })
                        }
                        className="w-full h-24 rounded-lg bg-white dark:bg-[#121417] flex flex-col items-center justify-center gap-1 mb-1.5 cursor-pointer"
                      >
                        <FileText className="w-7 h-7 text-[#1E3A5F] dark:text-[#C59D5F]" />
                        <span className="text-[9px] font-semibold uppercase text-[#78808E]">
                          {/\.pdf$/i.test(pf.file.name) ? 'PDF' : 'FILE'}
                        </span>
                      </button>
                    )}
                    <div className="truncate text-[11px]">{pf.file.name}</div>
                    <button
                      type="button"
                      onClick={() => setEditingAttachmentId(pf.id)}
                      className="mt-1 w-full inline-flex items-center justify-center gap-1 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" />
                      {lang === 'hi' ? 'एडिट करें' : 'Edit'}
                    </button>
                    <button
                      type="button"
                      onClick={() => removePending(pf.id)}
                      className="absolute top-1 right-1 p-1 rounded-full bg-black/70 text-white cursor-pointer"
                      aria-label="Remove"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(false);
              }}
              className="px-4 py-2.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
            >
              {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-2.5 rounded-xl bg-[#1E3A5F] text-white text-sm font-semibold hover:bg-[#142944] cursor-pointer disabled:opacity-60"
            >
              {submitting
                ? uploadStatus || (lang === 'hi' ? 'फ़ाइलें अपलोड और सहेजा जा रहा है...' : 'Uploading & Saving...')
                : editingEntry
                ? lang === 'hi' ? 'अपडेट सहेजें' : 'Save Update'
                : lang === 'hi' ? 'समाज सेवा सहेजें' : 'Save Record'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Category Filters */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
          <input
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder={
              isAdmin
                ? lang === 'hi'
                  ? 'नाम, पता, मोबाइल या सेवा विवरण खोजें...'
                  : 'Search by name, address, mobile, or details...'
                : lang === 'hi'
                  ? 'नाम, पता या सेवा विवरण खोजें...'
                  : 'Search by name, address, or details...'
            }
            className="w-full h-11 pl-10 pr-4 rounded-xl bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as 'all' | SamajSevaCategory)}
          className="h-11 px-3.5 rounded-xl bg-white dark:bg-[#191C20] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
        >
          <option value="all">{lang === 'hi' ? 'सभी श्रेणियां' : 'All Categories'}</option>
          {CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {lang === 'hi' ? c.hi : c.en}
            </option>
          ))}
        </select>
      </div>

      {/* Records Feed */}
      {loading ? (
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 text-sm text-[#5B6270]">
          {lang === 'hi' ? 'लोड हो रहा है...' : 'Loading...'}
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-8 text-center space-y-2">
          <HandHeart className="w-8 h-8 mx-auto text-slate-400" />
          <p className="text-sm text-[#5B6270] dark:text-slate-400">
            {lang === 'hi'
              ? 'अभी कोई समाज सेवा रिकॉर्ड उपलब्ध नहीं है। ऊपर "नई समाज सेवा जोड़ें" बटन से शुरुआत करें।'
              : 'No community service records yet. Click "Add Samaj Seva" above to record an activity.'}
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {filteredEntries.map((entry) => {
            const validAttachments = (entry.attachments || []).filter((a) => isSafeUrl(a.url));
            const images = validAttachments.filter(
              (a) => a.kind === 'image' || inferMediaKind(a.mimeType, a.name, a.url) === 'image',
            );
            const videos = validAttachments.filter(
              (a) => a.kind === 'video' || inferMediaKind(a.mimeType, a.name, a.url) === 'video',
            );
            const files = validAttachments.filter((a) => {
              const k = inferMediaKind(a.mimeType, a.name, a.url);
              return a.kind !== 'image' && a.kind !== 'video' && k !== 'image' && k !== 'video';
            });
            const canManage = isPastorOrAdmin || entry.ownerId === firebaseUser?.uid;
            const entryAvatar = resolveOwnerAvatar(
              entry.ownerId,
              ownerAvatarMap,
              firebaseUser?.uid,
              profile?.avatarUrl,
            );

            return (
              <article
                key={entry.id}
                className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <UserAvatar
                      name={entry.name}
                      avatarUrl={entryAvatar}
                      size="md"
                      onClick={
                        entryAvatar
                          ? () =>
                              setPreviewAsset({
                                url: entryAvatar,
                                name: `${entry.name} DP`,
                                kind: 'image',
                              })
                          : undefined
                      }
                      title={
                        entryAvatar
                          ? lang === 'hi' ? 'प्रोफ़ाइल फोटो देखें' : 'Preview DP'
                          : undefined
                      }
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#9A6B2F] dark:text-[#C59D5F]">
                        {getCategoryLabel(entry.category)} · {entry.serviceDate}
                      </div>
                      <h2 className="font-display text-2xl font-bold text-[#181B20] dark:text-white mt-0.5">
                        {entry.title}
                      </h2>
                    </div>
                  </div>

                  {canManage && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(entry)}
                        className="p-2 rounded-lg text-slate-500 hover:text-[#1E3A5F] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        title="Edit"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSoftDelete(entry)}
                        className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Metadata Grid: Name, Mobile, Address, Date, Beneficiaries */}
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs text-[#475060] dark:text-slate-300 border-y border-[#EFECE6] dark:border-[#262B32] py-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <UserAvatar
                      name={entry.name}
                      avatarUrl={entryAvatar}
                      size="xs"
                      onClick={
                        entryAvatar
                          ? () =>
                              setPreviewAsset({
                                url: entryAvatar,
                                name: `${entry.name} DP`,
                                kind: 'image',
                              })
                          : undefined
                      }
                      title={
                        entryAvatar
                          ? lang === 'hi' ? 'प्रोफ़ाइल फोटो देखें' : 'Preview DP'
                          : undefined
                      }
                    />
                    <span className="truncate font-medium">{entry.name}</span>
                  </div>
                  {isAdmin && entry.mobile && (
                    <div className="flex items-center gap-2 min-w-0">
                      <Phone className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F] shrink-0" />
                      <span className="truncate font-mono">{entry.mobile}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2 min-w-0">
                    <MapPin className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F] shrink-0" />
                    <span className="truncate">{entry.address || '—'}</span>
                  </div>
                  <div className="flex items-center gap-2 min-w-0">
                    {entry.beneficiaries ? (
                      <>
                        <Users className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F] shrink-0" />
                        <span className="tabular-nums">
                          {entry.beneficiaries} {lang === 'hi' ? 'लाभार्थी' : 'helped'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Calendar className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F] shrink-0" />
                        <span>{formatDate(entry.serviceDate)}</span>
                      </>
                    )}
                  </div>
                </div>

                {/* Full Description */}
                <p className="text-sm leading-relaxed text-[#2A303B] dark:text-slate-200 whitespace-pre-wrap">
                  {entry.details}
                </p>

                {/* Attached Photos Grid */}
                {images.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-[#5B6270] dark:text-slate-400">
                      {lang === 'hi' ? 'फ़ोटो' : 'Photos'} ({images.length})
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                      {images.map((img, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() =>
                            setPreviewAsset({
                              url: img.url,
                              name: img.name,
                              mimeType: img.mimeType,
                              kind: 'image',
                            })
                          }
                          className="group relative aspect-[4/3] rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 cursor-pointer"
                        >
                          <MediaImage
                            url={img.url}
                            alt={img.name}
                            thumbnailOnly
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Attached Videos */}
                {videos.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-[#5B6270] dark:text-slate-400">
                      {lang === 'hi' ? 'वीडियो' : 'Videos'} ({videos.length})
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      {videos.map((vid, i) => (
                        <div key={i} className="rounded-xl overflow-hidden bg-black">
                          <MediaVideo url={vid.url} name={vid.name} className="w-full max-h-64" />
                          <div className="px-3 py-1.5 bg-[#191C20] text-slate-200 text-[11px] flex items-center justify-between gap-2">
                            <span className="truncate flex-1">{vid.name}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewAsset({
                                  url: vid.url,
                                  name: vid.name,
                                  mimeType: vid.mimeType,
                                  kind: 'video',
                                })
                              }
                              className="text-slate-300 hover:text-white shrink-0 cursor-pointer"
                              title={lang === 'hi' ? 'बड़ा देखें' : 'Fullscreen preview'}
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {isAdmin && (
                              <MediaDownloadButton
                                url={vid.url}
                                filename={vid.name}
                                mimeType={vid.mimeType}
                                label=""
                                className="text-[#E5CFA3] hover:underline shrink-0 inline-flex items-center"
                              />
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Attached Documents / Files */}
                {files.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-[#5B6270] dark:text-slate-400">
                      {lang === 'hi' ? 'दस्तावेज़ एवं फ़ाइलें' : 'Files & Documents'} ({files.length})
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      {files.map((f, i) => (
                        <div
                          key={i}
                          className="inline-flex items-center gap-2 p-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-[#FAF9F7] dark:bg-[#121417] text-xs"
                        >
                          <MediaThumbnailCard
                            url={f.url}
                            name={f.name}
                            mimeType={f.mimeType}
                            lang={lang}
                            size="sm"
                            onPreview={(asset) => setPreviewAsset(asset)}
                          />
                          <div className="min-w-0 max-w-[160px]">
                            <div className="font-medium truncate text-[#181B20] dark:text-white">{f.name}</div>
                            <div className="flex items-center gap-2.5 mt-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewAsset({
                                    url: f.url,
                                    name: f.name,
                                    mimeType: f.mimeType,
                                  })
                                }
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1E3A5F] dark:text-[#C59D5F] hover:underline cursor-pointer"
                              >
                                <Eye className="w-3 h-3" />
                                {lang === 'hi' ? 'देखें' : 'Preview'}
                              </button>
                              {isAdmin && (
                                <MediaDownloadButton
                                  url={f.url}
                                  filename={f.name}
                                  mimeType={f.mimeType}
                                  label={lang === 'hi' ? 'डाउनलोड' : 'Save'}
                                  className="inline-flex items-center gap-1 text-[11px] text-[#5B6270] dark:text-slate-300 hover:underline"
                                />
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <MediaPreviewModal
        asset={previewAsset}
        lang={lang}
        onClose={() => setPreviewAsset(null)}
      />

      {editingAttachmentId && (() => {
        const target = pendingFiles.find((p) => p.id === editingAttachmentId);
        if (!target) return null;
        return (
          <MediaEditorModal
            file={target.file}
            lang={lang}
            onClose={() => setEditingAttachmentId(null)}
            onSave={(editedFile) => {
              const newUrl = URL.createObjectURL(editedFile);
              activePreviewUrlsRef.current.add(newUrl);
              const mime = (editedFile.type || '').toLowerCase();
              const newKind: 'image' | 'video' | 'file' = mime.startsWith('image/')
                ? 'image'
                : mime.startsWith('video/')
                  ? 'video'
                  : 'file';
              setPendingFiles((prev) =>
                prev.map((item) => {
                  if (item.id !== target.id) return item;
                  if (item.previewUrl) {
                    URL.revokeObjectURL(item.previewUrl);
                    activePreviewUrlsRef.current.delete(item.previewUrl);
                  }
                  return { ...item, file: editedFile, kind: newKind, previewUrl: newUrl, posterUrl: undefined };
                }),
              );
              if (newKind === 'video') {
                void generateVideoThumbnail(editedFile).then((poster) => {
                  if (!poster) return;
                  setPendingFiles((prev) =>
                    prev.map((item) => (item.id === target.id ? { ...item, posterUrl: poster } : item)),
                  );
                });
              }
              setEditingAttachmentId(null);
            }}
          />
        );
      })()}
    </div>
  );
};
