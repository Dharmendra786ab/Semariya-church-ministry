import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Camera,
  Check,
  Clock,
  Copy,
  Download,
  Edit3,
  Eye,
  HeartHandshake,
  Image as ImageIcon,
  ImagePlus,
  Lock,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType, uploadFileToServer } from '../lib/firebase';
import { formatDate, logActivity, softDeleteToRecycleBin } from '../lib/utils';
import { useApp } from '../components/AppContext';
import { MediaEditorModal } from '../components/MediaEditorModal';
import {
  MediaDownloadButton,
  MediaImage,
  MediaPreviewModal,
  type PreviewAsset,
} from '../components/MediaPreview';
import type { MinistryGalleryPhoto, MinistryInfo } from '../types/models';

const SANCTUARY_BANNER = '/src/assets/images/semariya_hero_church_1797777935603.jpg';
const MAX_GALLERY_BATCH = 10;

const DEFAULT_MINISTRY_INFO: MinistryInfo = {
  ministryName: 'Semariya Church Ministry',
  contactEmail: 'dharmendrakumarbanshal@gmail.com',
  contactPhone: '',
  address: 'Semariya, Madhya Pradesh, India',
  pastorName: '',
  worshipTimings: 'रविवार आराधना: सुबह 9:30 बजे | बुधवार बाइबिल अध्ययन: शाम 6:30 बजे',
  aboutText:
    'सेमरिया चर्च मिनिस्ट्री प्रभु यीशु मसीह के प्रेम, वचन, प्रार्थना और समाज सेवा के माध्यम से समुदाय को आध्यात्मिक रूप से सशक्त बनाने के लिए समर्पित है। यहाँ प्रत्येक विश्वासी को संगति, बाइबिल शिक्षा, प्रार्थना सहायता और सेवा के अवसर प्राप्त होते हैं।',
  updatedAt: new Date().toISOString(),
};

interface PendingGalleryPhoto {
  id: string;
  file: File;
  previewUrl: string;
  caption: string;
}

function normalizeMinistryDoc(id: string, d: Partial<MinistryInfo>): MinistryInfo {
  return {
    id,
    ministryName: String(d.ministryName || DEFAULT_MINISTRY_INFO.ministryName),
    contactEmail: String(d.contactEmail ?? ''),
    contactPhone: String(d.contactPhone ?? ''),
    address: String(d.address ?? ''),
    pastorName: d.pastorName ? String(d.pastorName) : '',
    worshipTimings: d.worshipTimings ? String(d.worshipTimings) : '',
    aboutText: String(d.aboutText || DEFAULT_MINISTRY_INFO.aboutText),
    updatedBy: d.updatedBy ? String(d.updatedBy) : undefined,
    updatedAt: String(d.updatedAt || DEFAULT_MINISTRY_INFO.updatedAt),
  };
}

export const AboutMinistryView: React.FC = () => {
  const { authReady, firebaseUser, profile, isAdmin, isPastorOrAdmin, lang, notify, setActiveTab } = useApp();
  const [info, setInfo] = useState<MinistryInfo>(DEFAULT_MINISTRY_INFO);
  const [draft, setDraft] = useState<MinistryInfo>(DEFAULT_MINISTRY_INFO);
  const [hasSavedDoc, setHasSavedDoc] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const [saving, setSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Ministry Gallery state
  const [galleryPhotos, setGalleryPhotos] = useState<MinistryGalleryPhoto[]>([]);
  const [galleryLoading, setGalleryLoading] = useState(true);
  const [showGalleryUpload, setShowGalleryUpload] = useState(false);
  const [pendingPhotos, setPendingPhotos] = useState<PendingGalleryPhoto[]>([]);
  const [uploadingGallery, setUploadingGallery] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');
  const [editingPhotoId, setEditingPhotoId] = useState<string | null>(null);
  const [editingPendingPhotoId, setEditingPendingPhotoId] = useState<string | null>(null);
  const [editingCaption, setEditingCaption] = useState('');
  const [savingCaption, setSavingCaption] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [previewAsset, setPreviewAsset] = useState<PreviewAsset | null>(null);
  const [galleryShielded, setGalleryShielded] = useState(false);

  const gallerySectionRef = useRef<HTMLElement | null>(null);
  const galleryFileInputRef = useRef<HTMLInputElement | null>(null);
  const activePreviewUrlsRef = useRef<Set<string>>(new Set());

  const protectPhotos = !isAdmin;
  const viewerWatermark = `Semariya Church • ${(profile?.fullName || firebaseUser?.email || 'Member').slice(0, 28)}${profile?.memberCode ? ` • ${profile.memberCode}` : ''}`;

  // Blur gallery photos for regular users on app-switch, blur, or PrintScreen/Save/Print keys
  useEffect(() => {
    if (!protectPhotos) {
      setGalleryShielded(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (
        e.key === 'PrintScreen' ||
        e.code === 'PrintScreen' ||
        ((e.ctrlKey || e.metaKey) && (k === 's' || k === 'p')) ||
        (e.metaKey && e.shiftKey && (k === '3' || k === '4' || k === '5' || k === 's'))
      ) {
        setGalleryShielded(true);
        if (e.key === 'PrintScreen' && navigator.clipboard?.writeText) {
          navigator.clipboard.writeText('').catch(() => {});
        }
        window.setTimeout(() => setGalleryShielded(false), 2500);
      }
    };
    const onVisibility = () => {
      setGalleryShielded(document.visibilityState === 'hidden');
    };
    const onBlur = () => setGalleryShielded(true);
    const onFocus = () => {
      window.setTimeout(() => setGalleryShielded(false), 250);
    };
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, [protectPhotos]);

  useEffect(() => {
    const urls = activePreviewUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  const loadMinistryInfo = useCallback(async () => {
    if (!authReady || !firebaseUser) return;
    setLoading(true);
    try {
      const snap = await getDoc(doc(db, 'ministryInfo', 'default'));
      if (snap.exists()) {
        const clean = normalizeMinistryDoc(snap.id, snap.data() as Partial<MinistryInfo>);
        setInfo(clean);
        setDraft(clean);
        setHasSavedDoc(true);
      } else {
        setInfo(DEFAULT_MINISTRY_INFO);
        setDraft(DEFAULT_MINISTRY_INFO);
        setHasSavedDoc(false);
      }
    } catch (err) {
      console.error('Failed to load ministry info:', err);
      notify(
        lang === 'hi' ? 'मिनिस्ट्री जानकारी लोड करने में समस्या आई।' : 'Could not load ministry details.',
        'error',
      );
      if (err instanceof Error && err.message.toLowerCase().includes('permission')) {
        try {
          handleFirestoreError(err, OperationType.GET, 'ministryInfo/default');
        } catch {
          // Structured error logged for diagnostics without breaking view
        }
      }
    } finally {
      setLoading(false);
    }
  }, [authReady, firebaseUser, lang, notify]);

  // Live Firestore listener for Ministry Info
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    setLoading(true);
    const ref = doc(db, 'ministryInfo', 'default');
    const unsubscribe = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          const clean = normalizeMinistryDoc(snap.id, snap.data() as Partial<MinistryInfo>);
          setInfo(clean);
          setDraft((prev) => (editingRef.current ? prev : clean));
          setHasSavedDoc(true);
        } else {
          setInfo(DEFAULT_MINISTRY_INFO);
          setDraft((prev) => (editingRef.current ? prev : DEFAULT_MINISTRY_INFO));
          setHasSavedDoc(false);
        }
        setLoading(false);
      },
      (error) => {
        setLoading(false);
        notify(
          lang === 'hi' ? 'मिनिस्ट्री जानकारी सिंक करने में समस्या आई।' : 'Could not sync ministry details.',
          'error',
        );
        try {
          handleFirestoreError(error, OperationType.GET, 'ministryInfo/default');
        } catch {
          // Structured FirestoreErrorInfo logged
        }
      },
    );
    return unsubscribe;
  }, [authReady, firebaseUser, lang, notify]);

  // Live Firestore listener for Ministry Photo Gallery
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    setGalleryLoading(true);
    const galleryQuery = query(
      collection(db, 'ministryGallery'),
      where('isDeleted', '==', false),
      limit(60),
    );
    const unsubscribe = onSnapshot(
      galleryQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MinistryGalleryPhoto, 'id'>) }))
          .filter((item) => !item.isDeleted && item.imageUrl)
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setGalleryPhotos(list);
        setGalleryLoading(false);
      },
      (error) => {
        setGalleryLoading(false);
        try {
          handleFirestoreError(error, OperationType.LIST, 'ministryGallery');
        } catch {
          // Structured error logged without crashing UI
        }
      },
    );
    return unsubscribe;
  }, [authReady, firebaseUser]);

  const copyValue = async (key: string, value: string, labelHi: string, labelEn: string) => {
    if (!value.trim()) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      notify(lang === 'hi' ? `${labelHi} कॉपी किया गया।` : `${labelEn} copied.`, 'success');
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      notify(lang === 'hi' ? 'कॉपी नहीं हो सका।' : 'Copy failed.', 'error');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isAdmin) return;

    const cleanName = draft.ministryName.trim();
    const cleanEmail = draft.contactEmail.trim();
    const cleanPhone = draft.contactPhone.trim();
    const cleanAddress = draft.address.trim();
    const cleanAbout = draft.aboutText.trim();
    const cleanPastor = (draft.pastorName || '').trim();
    const cleanTimings = (draft.worshipTimings || '').trim();

    if (cleanName.length < 2) {
      notify(
        lang === 'hi' ? 'कृपया मिनिस्ट्री का सही नाम लिखें।' : 'Please enter a valid ministry name.',
        'error',
      );
      return;
    }
    if (!cleanAbout) {
      notify(
        lang === 'hi' ? 'कृपया मिनिस्ट्री के बारे में विवरण लिखें।' : 'Please enter a description about the ministry.',
        'error',
      );
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const payload: Record<string, string> = {
        ministryName: cleanName.slice(0, 160),
        contactEmail: cleanEmail.slice(0, 180),
        contactPhone: cleanPhone.slice(0, 40),
        address: cleanAddress.slice(0, 500),
        pastorName: cleanPastor.slice(0, 120),
        worshipTimings: cleanTimings.slice(0, 500),
        aboutText: cleanAbout.slice(0, 5000),
        updatedBy: firebaseUser.uid,
        updatedAt: now,
      };

      await setDoc(doc(db, 'ministryInfo', 'default'), payload);
      await logActivity({
        actorId: firebaseUser.uid,
        actorName: profile?.fullName || firebaseUser.email || 'Admin',
        action: 'update_ministry_info',
        entityType: 'ministryInfo',
        entityId: 'default',
        summary: `Updated Semariya Church Ministry details (${cleanName})`,
      });

      const saved = normalizeMinistryDoc('default', payload);
      setInfo(saved);
      setDraft(saved);
      setHasSavedDoc(true);
      setEditing(false);
      notify(
        lang === 'hi'
          ? 'सेमरिया चर्च मिनिस्ट्री की जानकारी सहेजी गई।'
          : 'Semariya Church Ministry details saved.',
        'success',
      );
    } catch (err) {
      console.error('Save ministry info error:', err);
      notify(
        lang === 'hi'
          ? 'जानकारी सहेजने में त्रुटि हुई। कृपया नियम और एडमिन अनुमति जांचें।'
          : 'Could not save ministry details. Check Firestore rules and Admin access.',
        'error',
      );
      try {
        handleFirestoreError(err, OperationType.WRITE, 'ministryInfo/default');
      } catch {
        // Structured FirestoreErrorInfo logged
      }
    } finally {
      setSaving(false);
    }
  };

  const openGalleryUploader = () => {
    setShowGalleryUpload(true);
    window.setTimeout(() => {
      gallerySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleSelectGalleryFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const remaining = MAX_GALLERY_BATCH - pendingPhotos.length;
    if (remaining <= 0) {
      notify(
        lang === 'hi'
          ? `एक बार में अधिकतम ${MAX_GALLERY_BATCH} फ़ोटो जोड़े जा सकते हैं।`
          : `You can queue up to ${MAX_GALLERY_BATCH} photos at once.`,
        'error',
      );
      return;
    }

    const picked = Array.from(fileList).slice(0, remaining);
    const nextItems: PendingGalleryPhoto[] = [];
    for (const file of picked) {
      const mime = (file.type || '').toLowerCase();
      const looksImage = mime.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|heic|heif|bmp)$/i.test(file.name);
      if (!looksImage) {
        notify(
          lang === 'hi'
            ? `"${file.name}" फ़ोटो फ़ाइल नहीं है। कृपया केवल इमेज चुनें।`
            : `"${file.name}" is not an image file.`,
          'error',
        );
        continue;
      }
      if (file.size > 15 * 1024 * 1024) {
        notify(
          lang === 'hi'
            ? `"${file.name}" 15MB से बड़ी है। कृपया छोटी फ़ोटो चुनें।`
            : `"${file.name}" exceeds 15MB size limit.`,
          'error',
        );
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      activePreviewUrlsRef.current.add(previewUrl);
      nextItems.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl,
        caption: '',
      });
    }

    if (nextItems.length > 0) {
      setPendingPhotos((prev) => [...prev, ...nextItems]);
      setShowGalleryUpload(true);
    }
  };

  const removePendingPhoto = (id: string) => {
    setPendingPhotos((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        activePreviewUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  };

  const clearPendingPhotos = () => {
    setPendingPhotos((prev) => {
      prev.forEach((item) => {
        URL.revokeObjectURL(item.previewUrl);
        activePreviewUrlsRef.current.delete(item.previewUrl);
      });
      return [];
    });
    if (galleryFileInputRef.current) {
      galleryFileInputRef.current.value = '';
    }
  };

  const handleUploadGalleryPhotos = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isPastorOrAdmin || pendingPhotos.length === 0) return;

    setUploadingGallery(true);
    let uploadedCount = 0;
    try {
      const authorName = (profile?.fullName || firebaseUser.email || 'Admin').trim().slice(0, 120);
      for (let idx = 0; idx < pendingPhotos.length; idx++) {
        const item = pendingPhotos[idx];
        setUploadProgressText(
          lang === 'hi'
            ? `${idx + 1}/${pendingPhotos.length} फ़ोटो अपलोड हो रही है...`
            : `Uploading photo ${idx + 1} of ${pendingPhotos.length}...`,
        );
        const uploaded = await uploadFileToServer(item.file);
        const now = new Date().toISOString();
        const cleanCaption = item.caption.trim().slice(0, 300);
        const payload = {
          imageUrl: uploaded.url.slice(0, 600),
          fileName: (uploaded.name || item.file.name || 'photo.jpg').slice(0, 200),
          mimeType: (uploaded.mimeType || item.file.type || 'image/jpeg').slice(0, 120),
          ...(cleanCaption ? { caption: cleanCaption } : {}),
          authorId: firebaseUser.uid,
          authorName,
          isDeleted: false,
          createdAt: now,
          updatedAt: now,
        };
        await addDoc(collection(db, 'ministryGallery'), payload);
        uploadedCount++;
      }

      await logActivity({
        actorId: firebaseUser.uid,
        actorName: authorName,
        action: 'upload_ministry_gallery',
        entityType: 'ministryGallery',
        entityId: 'batch',
        summary: `Uploaded ${uploadedCount} photo(s) to Ministry Gallery`,
      });

      clearPendingPhotos();
      setShowGalleryUpload(false);
      notify(
        lang === 'hi'
          ? `${uploadedCount} फ़ोटो मिनिस्ट्री गैलरी में जोड़ दी गई।`
          : `${uploadedCount} photo(s) added to the Ministry Gallery.`,
        'success',
      );
    } catch (err) {
      console.error('Upload ministry gallery error:', err);
      notify(
        lang === 'hi'
          ? uploadedCount > 0
            ? `${uploadedCount} फ़ोटो अपलोड हुई, शेष में त्रुटि आई।`
            : 'फ़ोटो अपलोड नहीं हो सकी। कृपया दोबारा प्रयास करें।'
          : uploadedCount > 0
            ? `${uploadedCount} photo(s) uploaded; an error occurred for the rest.`
            : 'Could not upload photos. Please check permissions and try again.',
        'error',
      );
      if (err instanceof Error && err.message.toLowerCase().includes('permission')) {
        try {
          handleFirestoreError(err, OperationType.CREATE, 'ministryGallery');
        } catch {
          // Structured error logged
        }
      }
    } finally {
      setUploadingGallery(false);
      setUploadProgressText('');
    }
  };

  const handleSavePhotoCaption = async (photo: MinistryGalleryPhoto) => {
    if (!firebaseUser || !isPastorOrAdmin) return;
    if (!isAdmin && photo.authorId !== firebaseUser.uid) return;
    setSavingCaption(true);
    try {
      const now = new Date().toISOString();
      const nextCaption = editingCaption.trim().slice(0, 300);
      await updateDoc(doc(db, 'ministryGallery', photo.id), {
        caption: nextCaption,
        updatedAt: now,
      });
      setEditingPhotoId(null);
      setEditingCaption('');
      notify(
        lang === 'hi' ? 'फ़ोटो विवरण अपडेट किया गया।' : 'Photo caption updated.',
        'success',
      );
    } catch (err) {
      console.error('Update gallery photo caption error:', err);
      notify(
        lang === 'hi' ? 'फ़ोटो विवरण अपडेट नहीं हो सका।' : 'Could not update photo caption.',
        'error',
      );
      try {
        handleFirestoreError(err, OperationType.UPDATE, `ministryGallery/${photo.id}`);
      } catch {
        // Structured error logged
      }
    } finally {
      setSavingCaption(false);
    }
  };

  const handleDeletePhoto = async (photo: MinistryGalleryPhoto) => {
    if (!firebaseUser || !isPastorOrAdmin) return;
    if (!isAdmin && photo.authorId !== firebaseUser.uid) return;
    try {
      await softDeleteToRecycleBin({
        collectionName: 'ministryGallery',
        docId: photo.id,
        title: photo.caption || photo.fileName || 'Ministry Gallery Photo',
        deletedBy: firebaseUser.uid,
        deletedByName: profile?.fullName || firebaseUser.email || 'Admin',
      });
      setConfirmDeleteId(null);
      notify(
        lang === 'hi' ? 'फ़ोटो गैलरी से हटाई गई (Recycle Bin में सुरक्षित)।' : 'Photo removed from gallery (saved in Recycle Bin).',
        'info',
      );
    } catch (err) {
      console.error('Delete gallery photo error:', err);
      notify(
        lang === 'hi' ? 'फ़ोटो हटाई नहीं जा सकी।' : 'Could not remove photo.',
        'error',
      );
      try {
        handleFirestoreError(err, OperationType.UPDATE, `ministryGallery/${photo.id}`);
      } catch {
        // Structured error logged
      }
    }
  };

  const cleanTelHref = info.contactPhone.replace(/[^+\d]/g, '');
  const vcardParams = new URLSearchParams({
    name: info.ministryName,
    email: info.contactEmail,
    phone: info.contactPhone,
    address: info.address,
  });
  const vcardUrl = `/api/ministry/vcard?${vcardParams.toString()}`;

  return (
    <div className="space-y-8">
      {/* Sanctuary Editorial Hero Header */}
      <section className="relative rounded-2xl overflow-hidden bg-[#142944] min-h-[210px] sm:min-h-[240px] flex items-end border border-[#E7E1D7] dark:border-[#2A2E35]">
        <img
          src={SANCTUARY_BANNER}
          alt={info.ministryName}
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B1726]/92 via-[#0B1726]/60 to-[#0B1726]/25" />

        <div className="relative z-10 w-full p-6 sm:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="max-w-2xl">
            <div className="text-[11px] uppercase tracking-[0.18em] font-semibold text-[#E5CFA3]">
              {lang === 'hi' ? 'आधिकारिक चर्च परिचय एवं संपर्क' : 'OFFICIAL CHURCH PROFILE & CONTACT'}
            </div>
            <h1 className="font-display text-2xl sm:text-4xl font-bold text-white mt-1.5 leading-tight">
              {info.ministryName === 'Semariya Church Ministry' && lang === 'hi'
                ? 'सेमरिया चर्च मिनिस्ट्री'
                : info.ministryName}
            </h1>
            <p className="text-xs sm:text-sm text-slate-200 mt-2 max-w-xl leading-relaxed">
              {lang === 'hi'
                ? 'सेमरिया चर्च मिनिस्ट्री का परिचय, संपर्क ईमेल, मोबाइल नंबर, पता, आराधना समय और मिनिस्ट्री फोटो गैलरी।'
                : 'About Semariya Church Ministry, contact details, worship timings, and ministry photo gallery.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadMinistryInfo}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-medium backdrop-blur-sm transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {lang === 'hi' ? 'रीफ्रेश' : 'Refresh'}
            </button>
            {isPastorOrAdmin && (
              <button
                type="button"
                onClick={openGalleryUploader}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/20 hover:bg-white/30 text-white text-xs font-semibold backdrop-blur-sm transition-colors cursor-pointer border border-white/20"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                {lang === 'hi' ? 'गैलरी फ़ोटो अपलोड' : 'Upload Photos'}
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setDraft(info);
                  setEditing((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C59D5F] hover:bg-[#b58c4e] text-[#101824] text-xs font-semibold transition-colors cursor-pointer"
              >
                {editing ? <X className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                {editing
                  ? lang === 'hi'
                    ? 'बंद करें'
                    : 'Close'
                  : lang === 'hi'
                    ? 'विवरण संपादित करें'
                    : 'Edit Details'}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Admin Editor Panel */}
      {isAdmin && editing && (
        <section className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#EFECE6] dark:border-[#23272F]">
            <div>
              <h2 className="font-display text-xl font-bold text-[#181B20] dark:text-white">
                {lang === 'hi'
                  ? 'मिनिस्ट्री जानकारी संपादित करें (एडमिन)'
                  : 'Edit Ministry Details (Admin)'}
              </h2>
              <p className="text-xs text-[#5B6270] dark:text-slate-400 mt-0.5">
                {lang === 'hi'
                  ? 'यहाँ सहेजी गई जानकारी सभी सदस्यों को तुरंत दिखाई देगी।'
                  : 'Details saved here are immediately visible to all church members.'}
              </p>
            </div>
            <button
              type="button"
              onClick={openGalleryUploader}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F0F4F8] dark:bg-[#232830] hover:bg-[#E4EBF2] dark:hover:bg-[#2C323D] text-[#1E3A5F] dark:text-[#E5CFA3] text-xs font-semibold cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'यहीं गैलरी में फ़ोटो अपलोड करें' : 'Upload to Photo Gallery'}
            </button>
          </div>

          <form onSubmit={handleSave} className="mt-5 space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#475060] dark:text-slate-300 mb-1.5">
                  {lang === 'hi' ? 'मिनिस्ट्री का नाम *' : 'Ministry Name *'}
                </label>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={draft.ministryName}
                  onChange={(e) => setDraft({ ...draft, ministryName: e.target.value })}
                  placeholder={lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री' : 'Semariya Church Ministry'}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-[#F8F9FA] dark:bg-[#13161A] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#475060] dark:text-slate-300 mb-1.5">
                  {lang === 'hi' ? 'संपर्क ईमेल' : 'Contact Email'}
                </label>
                <input
                  type="email"
                  maxLength={180}
                  value={draft.contactEmail}
                  onChange={(e) => setDraft({ ...draft, contactEmail: e.target.value })}
                  placeholder="contact@semariyachurch.org"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-[#F8F9FA] dark:bg-[#13161A] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#475060] dark:text-slate-300 mb-1.5">
                  {lang === 'hi' ? 'संपर्क मोबाइल नंबर' : 'Contact Phone Number'}
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={draft.contactPhone}
                  onChange={(e) => setDraft({ ...draft, contactPhone: e.target.value })}
                  placeholder="+91 98XXXXXXXX"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-[#F8F9FA] dark:bg-[#13161A] text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#475060] dark:text-slate-300 mb-1.5">
                  {lang === 'hi' ? 'पास्टर / सेवक का नाम (वैकल्पिक)' : 'Pastor / Leadership Name (Optional)'}
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={draft.pastorName || ''}
                  onChange={(e) => setDraft({ ...draft, pastorName: e.target.value })}
                  placeholder={lang === 'hi' ? 'पास्टर का नाम लिखें' : 'Enter pastor name'}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-[#F8F9FA] dark:bg-[#13161A] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#475060] dark:text-slate-300 mb-1.5">
                  {lang === 'hi' ? 'मिनिस्ट्री का पूरा पता' : 'Ministry Full Address'}
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={draft.address}
                  onChange={(e) => setDraft({ ...draft, address: e.target.value })}
                  placeholder={lang === 'hi' ? 'चर्च भवन, ग्राम/शहर, जिला, राज्य, पिन कोड' : 'Church building, village/city, district, state, PIN'}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-[#F8F9FA] dark:bg-[#13161A] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#475060] dark:text-slate-300 mb-1.5">
                  {lang === 'hi' ? 'आराधना एवं प्रार्थना समय (वैकल्पिक)' : 'Worship & Prayer Timings (Optional)'}
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={draft.worshipTimings || ''}
                  onChange={(e) => setDraft({ ...draft, worshipTimings: e.target.value })}
                  placeholder={
                    lang === 'hi'
                      ? 'रविवार आराधना: सुबह 9:30 बजे'
                      : 'Sunday Worship: 9:30 AM | Wednesday Bible Study: 6:30 PM'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-[#F8F9FA] dark:bg-[#13161A] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#475060] dark:text-slate-300 mb-1.5">
                {lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री के बारे में *' : 'About Semariya Church Ministry *'}
              </label>
              <textarea
                required
                rows={6}
                maxLength={5000}
                value={draft.aboutText}
                onChange={(e) => setDraft({ ...draft, aboutText: e.target.value })}
                placeholder={
                  lang === 'hi'
                    ? 'चर्च के उद्देश्य, विश्वास, इतिहास और सेवाओं के बारे में विस्तार से लिखें...'
                    : 'Write about the church vision, mission, history, and community outreach...'
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-[#F8F9FA] dark:bg-[#13161A] text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-4 py-2.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-semibold text-[#475060] dark:text-slate-300 hover:bg-[#F3F4F6] dark:hover:bg-[#23272F] cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#1E3A5F] hover:bg-[#162d4b] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {saving
                  ? lang === 'hi'
                    ? 'सहेजा जा रहा है...'
                    : 'Saving...'
                  : lang === 'hi'
                    ? 'जानकारी सहेजें'
                    : 'Save Details'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Unconfigured Admin Prompt */}
      {!loading && !hasSavedDoc && isAdmin && !editing && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-amber-900 dark:text-amber-200">
            {lang === 'hi'
              ? 'अभी डिफ़ॉल्ट जानकारी दिखाई जा रही है। अपना वास्तविक ईमेल, संपर्क नंबर, पता और विवरण जोड़ने के लिए "विवरण संपादित करें" पर क्लिक करें।'
              : 'Default details are currently shown. Click "Edit Details" to publish your real email, phone, address, and description.'}
          </p>
          <button
            type="button"
            onClick={() => {
              setDraft(info);
              setEditing(true);
            }}
            className="px-3 py-1.5 rounded-lg bg-[#1E3A5F] text-white text-xs font-semibold cursor-pointer"
          >
            {lang === 'hi' ? 'अभी जोड़ें' : 'Configure Now'}
          </button>
        </div>
      )}

      {/* 3-Column Operational Contact Strip */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Contact Email */}
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 text-[#1E3A5F] dark:text-[#C59D5F]">
              <Mail className="w-4 h-4 shrink-0" />
              <span className="text-[11px] uppercase tracking-wider font-semibold">
                {lang === 'hi' ? 'संपर्क ईमेल' : 'Contact Email'}
              </span>
            </div>
            <div className="mt-2.5 text-sm font-medium text-[#181B20] dark:text-white break-all">
              {info.contactEmail || (lang === 'hi' ? 'उपलब्ध नहीं' : 'Not provided')}
            </div>
          </div>

          {info.contactEmail && (
            <div className="flex items-center gap-2 pt-2 border-t border-[#EFECE6] dark:border-[#23272F]">
              <a
                href={`mailto:${info.contactEmail}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium hover:bg-[#162d4b]"
              >
                <Mail className="w-3.5 h-3.5" />
                {lang === 'hi' ? 'ईमेल भेजें' : 'Send Email'}
              </a>
              <button
                type="button"
                onClick={() => copyValue('email', info.contactEmail, 'ईमेल', 'Email')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs text-[#475060] dark:text-slate-300 hover:bg-[#F3F4F6] dark:hover:bg-[#23272F] cursor-pointer"
              >
                {copiedKey === 'email' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {lang === 'hi' ? 'कॉपी' : 'Copy'}
              </button>
            </div>
          )}
        </div>

        {/* Contact Phone */}
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 text-[#1E3A5F] dark:text-[#C59D5F]">
              <Phone className="w-4 h-4 shrink-0" />
              <span className="text-[11px] uppercase tracking-wider font-semibold">
                {lang === 'hi' ? 'संपर्क नंबर' : 'Contact Number'}
              </span>
            </div>
            <div className="mt-2.5 text-base font-semibold font-mono tabular-nums text-[#181B20] dark:text-white">
              {info.contactPhone || (lang === 'hi' ? 'शीघ्र जोड़ा जाएगा' : 'To be updated')}
            </div>
          </div>

          {info.contactPhone && (
            <div className="flex items-center gap-2 pt-2 border-t border-[#EFECE6] dark:border-[#23272F]">
              {cleanTelHref && (
                <a
                  href={`tel:${cleanTelHref}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium hover:bg-[#162d4b]"
                >
                  <Phone className="w-3.5 h-3.5" />
                  {lang === 'hi' ? 'कॉल करें' : 'Call Now'}
                </a>
              )}
              <button
                type="button"
                onClick={() => copyValue('phone', info.contactPhone, 'संपर्क नंबर', 'Phone number')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs text-[#475060] dark:text-slate-300 hover:bg-[#F3F4F6] dark:hover:bg-[#23272F] cursor-pointer"
              >
                {copiedKey === 'phone' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {lang === 'hi' ? 'कॉपी' : 'Copy'}
              </button>
            </div>
          )}
        </div>

        {/* Ministry Address */}
        <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 text-[#1E3A5F] dark:text-[#C59D5F]">
              <MapPin className="w-4 h-4 shrink-0" />
              <span className="text-[11px] uppercase tracking-wider font-semibold">
                {lang === 'hi' ? 'मिनिस्ट्री का पता' : 'Ministry Address'}
              </span>
            </div>
            <div className="mt-2.5 text-sm text-[#181B20] dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
              {info.address === 'Semariya, Madhya Pradesh, India' && lang === 'hi'
                ? 'सेमरिया, मध्य प्रदेश, भारत'
                : info.address || (lang === 'hi' ? 'उपलब्ध नहीं' : 'Not provided')}
            </div>
          </div>

          {info.address && (
            <div className="flex items-center gap-2 pt-2 border-t border-[#EFECE6] dark:border-[#23272F]">
              <button
                type="button"
                onClick={() => copyValue('address', info.address, 'पता', 'Address')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium text-[#475060] dark:text-slate-300 hover:bg-[#F3F4F6] dark:hover:bg-[#23272F] cursor-pointer"
              >
                {copiedKey === 'address' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {lang === 'hi' ? 'पता कॉपी करें' : 'Copy Address'}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Editorial Reading Canvas: About Ministry + Margin Metadata */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Primary Editorial Story */}
        <article className="lg:col-span-2 rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 sm:p-8">
          <div className="text-[11px] uppercase tracking-[0.18em] font-semibold text-[#9A6B2F] dark:text-[#C59D5F]">
            {lang === 'hi' ? 'परिचय एवं दृष्टिकोण' : 'MINISTRY VISION & STORY'}
          </div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#181B20] dark:text-white mt-1.5">
            {lang === 'hi'
              ? `${info.ministryName === 'Semariya Church Ministry' ? 'सेमरिया चर्च मिनिस्ट्री' : info.ministryName} के बारे में`
              : `About ${info.ministryName}`}
          </h2>

          <div className="my-5 border-b border-[#E7E1D7] dark:border-[#2A2E35]" />

          {loading ? (
            <div className="py-8 text-xs text-[#5B6270] dark:text-slate-400">
              {lang === 'hi' ? 'जानकारी लोड हो रही है...' : 'Loading ministry profile...'}
            </div>
          ) : (
            <div className="max-w-prose text-sm sm:text-base text-[#292E37] dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
              {info.aboutText === DEFAULT_MINISTRY_INFO.aboutText && lang === 'en'
                ? 'Semariya Church Ministry is dedicated to spiritually strengthening the community through the love of Lord Jesus Christ, the Word of God, prayer, and social service. Every believer finds fellowship, Bible teaching, prayer support, and opportunities to serve here.'
                : info.aboutText}
            </div>
          )}
        </article>

        {/* Margin Details Column */}
        <aside className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 space-y-5">
          <h3 className="font-display text-lg font-bold text-[#181B20] dark:text-white pb-3 border-b border-[#EFECE6] dark:border-[#23272F]">
            {lang === 'hi' ? 'मुख्य विवरण' : 'Ministry Snapshot'}
          </h3>

          <dl className="space-y-4 text-sm">
            {info.pastorName && (
              <div className="pb-3.5 border-b border-[#EFECE6] dark:border-[#23272F]">
                <dt className="flex items-center gap-2 text-[11px] uppercase tracking-wider font-semibold text-[#5B6270] dark:text-slate-400">
                  <UserCheck className="w-3.5 h-3.5 text-[#1E3A5F] dark:text-[#C59D5F]" />
                  {lang === 'hi' ? 'पास्टर / सेवक' : 'Pastor / Leadership'}
                </dt>
                <dd className="mt-1 font-medium text-[#181B20] dark:text-white">{info.pastorName}</dd>
              </div>
            )}

            {info.worshipTimings && (
              <div className="pb-3.5 border-b border-[#EFECE6] dark:border-[#23272F]">
                <dt className="flex items-center gap-2 text-[11px] uppercase tracking-wider font-semibold text-[#5B6270] dark:text-slate-400">
                  <Clock className="w-3.5 h-3.5 text-[#1E3A5F] dark:text-[#C59D5F]" />
                  {lang === 'hi' ? 'आराधना समय' : 'Worship Timings'}
                </dt>
                <dd className="mt-1 text-xs sm:text-sm text-[#292E37] dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {info.worshipTimings === DEFAULT_MINISTRY_INFO.worshipTimings && lang === 'en'
                    ? 'Sunday Worship: 9:30 AM | Wednesday Bible Study: 6:30 PM'
                    : info.worshipTimings}
                </dd>
              </div>
            )}

            <div>
              <dt className="text-[11px] uppercase tracking-wider font-semibold text-[#5B6270] dark:text-slate-400">
                {lang === 'hi' ? 'अंतिम अपडेट' : 'Last Updated'}
              </dt>
              <dd className="mt-1 text-xs font-mono text-[#475060] dark:text-slate-300">
                {formatDate(info.updatedAt)}
              </dd>
            </div>
          </dl>

          <div className="pt-3 border-t border-[#EFECE6] dark:border-[#23272F] space-y-2.5">
            <a
              href={vcardUrl}
              download="semariya-church-ministry.vcf"
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-[#F8F9FA] dark:bg-[#13161A] hover:bg-[#EFECE6] dark:hover:bg-[#23272F] text-[#181B20] dark:text-white text-xs font-semibold"
            >
              <Download className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
              {lang === 'hi' ? 'संपर्क कार्ड सेव करें (.vcf)' : 'Save Contact Card (.vcf)'}
            </a>
            <button
              type="button"
              onClick={() => setActiveTab('prayer')}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1E3A5F] hover:bg-[#162d4b] text-white text-xs font-semibold cursor-pointer"
            >
              <HeartHandshake className="w-4 h-4" />
              {lang === 'hi' ? 'प्रार्थना निवेदन भेजें' : 'Send Prayer Request'}
            </button>
          </div>
        </aside>
      </section>

      {/* Ministry Photo Gallery Section (directly alongside Ministry Info) */}
      <section
        ref={gallerySectionRef}
        className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 sm:p-8 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#EFECE6] dark:border-[#23272F]">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] uppercase tracking-[0.18em] font-semibold text-[#9A6B2F] dark:text-[#C59D5F]">
                {lang === 'hi' ? 'चर्च एवं सेवकाई स्मृतियाँ' : 'MINISTRY MOMENTS & MEMORIES'}
              </span>
              {!galleryLoading && (
                <span className="px-2 py-0.5 rounded-md bg-[#F0F4F8] dark:bg-[#232830] text-[11px] font-semibold text-[#1E3A5F] dark:text-[#E5CFA3]">
                  {galleryPhotos.length} {lang === 'hi' ? 'फ़ोटो' : galleryPhotos.length === 1 ? 'Photo' : 'Photos'}
                </span>
              )}
            </div>
            <h2 className="font-display text-2xl font-bold text-[#181B20] dark:text-white mt-1 flex items-center gap-2">
              <Camera className="w-5 h-5 text-[#1E3A5F] dark:text-[#C59D5F]" />
              {lang === 'hi' ? 'मिनिस्ट्री फ़ोटो गैलरी' : 'Ministry Photo Gallery'}
            </h2>
            {protectPhotos && (
              <p className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                <Lock className="w-3 h-3 shrink-0" />
                {lang === 'hi'
                  ? 'सुरक्षा कारणों से ये फ़ोटो केवल देखने के लिए हैं (डाउनलोड बंद है)।'
                  : 'For security, these gallery photos are view-only (downloads disabled).'}
              </p>
            )}
          </div>

          {isPastorOrAdmin && (
            <button
              type="button"
              onClick={() => setShowGalleryUpload((prev) => !prev)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1E3A5F] hover:bg-[#162d4b] text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {showGalleryUpload ? <X className="w-4 h-4" /> : <ImagePlus className="w-4 h-4" />}
              {showGalleryUpload
                ? lang === 'hi'
                  ? 'अपलोड बॉक्स बंद करें'
                  : 'Close Uploader'
                : lang === 'hi'
                  ? 'फ़ोटो अपलोड करें'
                  : 'Upload Photos'}
            </button>
          )}
        </div>

        {/* Inline Photo Uploader for Admin & Pastor */}
        {isPastorOrAdmin && showGalleryUpload && (
          <form
            onSubmit={handleUploadGalleryPhotos}
            className="rounded-2xl bg-[#F8F9FA] dark:bg-[#13161A] border border-dashed border-[#C59D5F] p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#181B20] dark:text-white flex items-center gap-2">
                  <Upload className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                  {lang === 'hi'
                    ? 'यहीं से गैलरी में नई फ़ोटो जोड़ें'
                    : 'Upload Photos to Ministry Gallery'}
                </h3>
                <p className="text-xs text-[#5B6270] dark:text-slate-400 mt-0.5">
                  {lang === 'hi'
                    ? `एक साथ ${MAX_GALLERY_BATCH} फ़ोटो चुनें, चाहें तो कैप्शन लिखें और सेव करें।`
                    : `Pick up to ${MAX_GALLERY_BATCH} photos at once, add optional captions, and publish directly here.`}
                </p>
              </div>

              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white dark:bg-[#1E232A] border border-[#D9D3C7] dark:border-[#2E343C] hover:border-[#1E3A5F] text-xs font-semibold text-[#1E3A5F] dark:text-[#E5CFA3] cursor-pointer">
                <ImagePlus className="w-4 h-4" />
                {lang === 'hi' ? 'फ़ोटो चुनें' : 'Choose Photos'}
                <input
                  ref={galleryFileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={uploadingGallery}
                  onChange={(e) => {
                    handleSelectGalleryFiles(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            </div>

            {pendingPhotos.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {pendingPhotos.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] overflow-hidden flex flex-col"
                  >
                    <div className="relative aspect-[16/10] bg-slate-100 dark:bg-slate-900">
                      <img
                        src={item.previewUrl}
                        alt={item.file.name}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        disabled={uploadingGallery}
                        onClick={() => setEditingPendingPhotoId(item.id)}
                        className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-1 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                        title={lang === 'hi' ? 'फोटो एडिट करें' : 'Edit photo'}
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>{lang === 'hi' ? 'एडिट' : 'Edit'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={uploadingGallery}
                        onClick={() => removePendingPhoto(item.id)}
                        className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/70 hover:bg-red-600 text-white flex items-center justify-center cursor-pointer"
                        title={lang === 'hi' ? 'हटाएं' : 'Remove'}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="p-2.5 space-y-1.5">
                      <div className="text-[11px] font-medium text-[#5B6270] dark:text-slate-400 truncate">
                        {item.file.name}
                      </div>
                      <input
                        type="text"
                        maxLength={300}
                        disabled={uploadingGallery}
                        value={item.caption}
                        onChange={(e) => {
                          const val = e.target.value;
                          setPendingPhotos((prev) =>
                            prev.map((p) => (p.id === item.id ? { ...p, caption: val } : p)),
                          );
                        }}
                        placeholder={lang === 'hi' ? 'फ़ोटो के बारे में लिखें (वैकल्पिक)...' : 'Caption (optional)...'}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] bg-[#F8F9FA] dark:bg-[#13161A] text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs text-[#5B6270] dark:text-slate-400">
                {uploadProgressText
                  ? uploadProgressText
                  : pendingPhotos.length > 0
                    ? lang === 'hi'
                      ? `${pendingPhotos.length} फ़ोटो अपलोड के लिए तैयार हैं।`
                      : `${pendingPhotos.length} photo(s) ready to upload.`
                    : lang === 'hi'
                      ? 'कृपया अपलोड करने के लिए फ़ोटो चुनें।'
                      : 'Please select one or more photos.'}
              </div>

              <div className="flex items-center gap-2">
                {pendingPhotos.length > 0 && (
                  <button
                    type="button"
                    disabled={uploadingGallery}
                    onClick={clearPendingPhotos}
                    className="px-3.5 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-semibold text-[#475060] dark:text-slate-300 hover:bg-[#EFECE6] dark:hover:bg-[#23272F] cursor-pointer"
                  >
                    {lang === 'hi' ? 'सभी हटाएं' : 'Clear'}
                  </button>
                )}
                <button
                  type="submit"
                  disabled={uploadingGallery || pendingPhotos.length === 0}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#1E3A5F] hover:bg-[#162d4b] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {uploadingGallery
                    ? lang === 'hi'
                      ? 'अपलोड हो रहा है...'
                      : 'Uploading...'
                    : lang === 'hi'
                      ? 'गैलरी में अपलोड करें'
                      : 'Publish to Gallery'}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Gallery Photo Grid */}
        {galleryLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((slot) => (
              <div
                key={slot}
                className="aspect-[4/3] rounded-xl bg-slate-100 dark:bg-[#23272F] animate-pulse"
              />
            ))}
          </div>
        ) : galleryPhotos.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#D9D3C7] dark:border-[#2E343C] p-8 text-center space-y-3">
            <ImageIcon className="w-10 h-10 mx-auto text-[#9A6B2F] dark:text-[#C59D5F] opacity-80" />
            <div className="text-sm font-semibold text-[#181B20] dark:text-white">
              {lang === 'hi' ? 'अभी गैलरी में कोई फ़ोटो नहीं है' : 'No photos in the ministry gallery yet'}
            </div>
            <p className="text-xs text-[#5B6270] dark:text-slate-400 max-w-md mx-auto">
              {lang === 'hi'
                ? 'चर्च कार्यक्रमों, आराधना सभाओं और मिनिस्ट्री गतिविधियों की फ़ोटो यहाँ साझा की जाएंगी।'
                : 'Photos from worship services, church gatherings, and ministry activities will appear here.'}
            </p>
            {isPastorOrAdmin && !showGalleryUpload && (
              <button
                type="button"
                onClick={() => setShowGalleryUpload(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1E3A5F] hover:bg-[#162d4b] text-white text-xs font-semibold cursor-pointer"
              >
                <ImagePlus className="w-4 h-4" />
                {lang === 'hi' ? 'पहली फ़ोटो अपलोड करें' : 'Upload First Photo'}
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {galleryPhotos.map((photo) => {
              const canManage = isAdmin || (isPastorOrAdmin && photo.authorId === firebaseUser?.uid);
              const isEditingThis = editingPhotoId === photo.id;
              return (
                <div
                  key={photo.id}
                  className="group rounded-2xl overflow-hidden bg-[#F8F9FA] dark:bg-[#13161A] border border-[#E7E1D7] dark:border-[#2A2E35] flex flex-col"
                >
                  <div
                    onClick={() =>
                      setPreviewAsset({
                        url: photo.imageUrl,
                        name: photo.caption || photo.fileName,
                        mimeType: photo.mimeType,
                        kind: 'image',
                      })
                    }
                    onContextMenu={protectPhotos ? (e) => e.preventDefault() : undefined}
                    onDragStart={protectPhotos ? (e) => e.preventDefault() : undefined}
                    className={`relative aspect-[4/3] bg-slate-100 dark:bg-slate-900 overflow-hidden cursor-pointer ${
                      protectPhotos ? 'select-none [-webkit-touch-callout:none] print:hidden' : ''
                    }`}
                  >
                    <MediaImage
                      url={photo.imageUrl}
                      alt={photo.caption || photo.fileName}
                      className={`w-full h-full object-cover group-hover:scale-[1.02] transition-all duration-300 ${
                        protectPhotos ? 'pointer-events-none select-none' : ''
                      } ${protectPhotos && galleryShielded ? 'blur-2xl brightness-50' : ''}`}
                    />
                    {protectPhotos && (
                      <>
                        <div
                          className="absolute inset-0 z-10 bg-transparent"
                          onContextMenu={(e) => e.preventDefault()}
                          onDragStart={(e) => e.preventDefault()}
                          aria-hidden="true"
                        />
                        <div
                          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center overflow-hidden opacity-25"
                          aria-hidden="true"
                        >
                          <span className="text-[10px] font-semibold tracking-wider text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] -rotate-24 whitespace-nowrap select-none">
                            {viewerWatermark}
                          </span>
                        </div>
                      </>
                    )}
                    <div className="absolute inset-0 z-20 bg-gradient-to-t from-black/50 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end justify-between p-3">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/70 text-white text-[11px] font-medium">
                        <Eye className="w-3.5 h-3.5" />
                        {lang === 'hi' ? 'बड़ा देखें' : 'View Full'}
                      </span>
                    </div>
                  </div>

                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                    {isEditingThis ? (
                      <div className="space-y-2">
                        <input
                          type="text"
                          maxLength={300}
                          value={editingCaption}
                          onChange={(e) => setEditingCaption(e.target.value)}
                          placeholder={lang === 'hi' ? 'फ़ोटो कैप्शन लिखें...' : 'Enter photo caption...'}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPhotoId(null);
                              setEditingCaption('');
                            }}
                            className="px-2.5 py-1 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[11px] font-medium text-[#475060] dark:text-slate-300 cursor-pointer"
                          >
                            {lang === 'hi' ? 'रद्द' : 'Cancel'}
                          </button>
                          <button
                            type="button"
                            disabled={savingCaption}
                            onClick={() => void handleSavePhotoCaption(photo)}
                            className="px-2.5 py-1 rounded-lg bg-[#1E3A5F] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            {savingCaption ? '...' : lang === 'hi' ? 'सेव' : 'Save'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div>
                        {photo.caption ? (
                          <p className="text-xs sm:text-sm font-medium text-[#181B20] dark:text-white leading-snug">
                            {photo.caption}
                          </p>
                        ) : (
                          <p className="text-xs text-[#5B6270] dark:text-slate-400 truncate">
                            {photo.fileName}
                          </p>
                        )}
                        <div className="mt-1 text-[11px] text-[#78808E] dark:text-slate-400 flex items-center justify-between gap-2">
                          <span className="truncate">{photo.authorName}</span>
                          <span className="shrink-0 font-mono">{formatDate(photo.createdAt)}</span>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EFECE6] dark:border-[#23272F]">
                      {isAdmin ? (
                        <MediaDownloadButton
                          url={photo.imageUrl}
                          filename={photo.fileName}
                          label={lang === 'hi' ? 'डाउनलोड' : 'Download'}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] hover:bg-[#EFECE6] dark:hover:bg-[#23272F] text-[11px] font-medium text-[#181B20] dark:text-slate-200"
                        />
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-[11px] font-medium">
                          <Lock className="w-3 h-3" />
                          {lang === 'hi' ? 'केवल देखें' : 'View Only'}
                        </span>
                      )}

                      {canManage && !isEditingThis && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPhotoId(photo.id);
                              setEditingCaption(photo.caption || '');
                              setConfirmDeleteId(null);
                            }}
                            className="p-1.5 rounded-lg text-[#475060] dark:text-slate-300 hover:bg-[#EFECE6] dark:hover:bg-[#23272F] cursor-pointer"
                            title={lang === 'hi' ? 'कैप्शन संपादित करें' : 'Edit caption'}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          {confirmDeleteId === photo.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeletePhoto(photo)}
                                className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                {lang === 'hi' ? 'हटाएं' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[11px] text-[#5B6270] dark:text-slate-300 cursor-pointer"
                              >
                                {lang === 'hi' ? 'नहीं' : 'No'}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(photo.id)}
                              className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                              title={lang === 'hi' ? 'हटाएं' : 'Delete photo'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <MediaPreviewModal
        asset={previewAsset}
        lang={lang}
        protectedView={protectPhotos}
        watermarkText={viewerWatermark}
        onClose={() => setPreviewAsset(null)}
      />

      {editingPendingPhotoId && (() => {
        const target = pendingPhotos.find((p) => p.id === editingPendingPhotoId);
        if (!target) return null;
        return (
          <MediaEditorModal
            file={target.file}
            lang={lang}
            onClose={() => setEditingPendingPhotoId(null)}
            onSave={(editedFile) => {
              const nextUrl = URL.createObjectURL(editedFile);
              activePreviewUrlsRef.current.add(nextUrl);
              setPendingPhotos((prev) =>
                prev.map((p) => {
                  if (p.id !== target.id) return p;
                  URL.revokeObjectURL(p.previewUrl);
                  activePreviewUrlsRef.current.delete(p.previewUrl);
                  return { ...p, file: editedFile, previewUrl: nextUrl };
                }),
              );
              setEditingPendingPhotoId(null);
            }}
          />
        );
      })()}
    </div>
  );
};
