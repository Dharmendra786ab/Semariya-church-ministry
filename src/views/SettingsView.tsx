import React, { useCallback, useEffect, useState } from 'react';
import { addDoc, collection, doc, getDoc, limit, onSnapshot, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { Bell, Camera, Check, Copy, Download, Globe, HelpCircle, LogOut, MapPin, MessageCircle, Mic, Moon, QrCode, Share2, Shield, ShieldCheck, Sun, Trash2 } from 'lucide-react';
import QRCode from 'qrcode';
import { db, handleFirestoreError, OperationType, SUPER_ADMIN_EMAIL, uploadFileToServer } from '../lib/firebase';
import { formatDate, generateMemberCode, ROLE_LABELS } from '../lib/utils';
import { realtimeClient } from '../lib/realtime';
import { savePhoneProfileHint } from '../lib/phoneProfileCache';
import { useApp } from '../components/AppContext';
import { NotificationChannelsPanel } from '../components/NotificationChannelsPanel';
import { PWAInstallButton } from '../components/PWAControls';
import { MediaPreviewModal, type PreviewAsset } from '../components/MediaPreview';
import { MediaEditorModal } from '../components/MediaEditorModal';
import { UserAvatar } from '../components/UserAvatar';
import type { SupportRequest } from '../types/models';

type PermState = 'granted' | 'denied' | 'prompt' | 'unsupported';

export const SettingsView: React.FC = () => {
  const {
    authReady,
    firebaseUser,
    profile,
    role,
    lang,
    setLang,
    darkMode,
    toggleDarkMode,
    refreshProfile,
    notify,
    handleLogout,
    backgroundPushSupported,
    backgroundPushActive,
    isInIframe,
    enableBackgroundPush,
    disableBackgroundPush,
    testBackgroundPush,
  } = useApp();
  const [fullName, setFullName] = useState(profile?.fullName || '');
  const [address, setAddress] = useState(profile?.address || '');
  const [mobile, setMobile] = useState(profile?.mobile || '');
  const [onlineVisibility, setOnlineVisibility] = useState(profile?.onlineVisibility !== false);
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatarUrl || '');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [deletionReason, setDeletionReason] = useState('');

  // Support ticket form
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [tickets, setTickets] = useState<SupportRequest[]>([]);
  const [policyModal, setPolicyModal] = useState<'privacy' | 'terms' | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [previewAsset, setPreviewAsset] = useState<PreviewAsset | null>(null);
  const [pendingAvatarEditFile, setPendingAvatarEditFile] = useState<File | null>(null);

  // Device / Browser Permissions state
  const [perms, setPerms] = useState<{
    notifications: PermState;
    microphone: PermState;
    camera: PermState;
    location: PermState;
  }>({
    notifications: 'prompt',
    microphone: 'prompt',
    camera: 'prompt',
    location: 'prompt',
  });
  const [requestingPerm, setRequestingPerm] = useState<string | null>(null);

  const checkPermissions = useCallback(async () => {
    const next: {
      notifications: PermState;
      microphone: PermState;
      camera: PermState;
      location: PermState;
    } = {
      notifications:
        typeof window === 'undefined' || !('Notification' in window)
          ? 'unsupported'
          : (Notification.permission as PermState) === 'granted'
          ? 'granted'
          : Notification.permission === 'denied'
          ? 'denied'
          : 'prompt',
      microphone:
        typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia
          ? 'unsupported'
          : 'prompt',
      camera:
        typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia
          ? 'unsupported'
          : 'prompt',
      location:
        typeof navigator === 'undefined' || !navigator.geolocation
          ? 'unsupported'
          : 'prompt',
    };

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      const querySafe = async (name: PermissionName): Promise<PermState | null> => {
        try {
          const status = await navigator.permissions.query({ name });
          if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
            return status.state;
          }
          return null;
        } catch {
          return null;
        }
      };
      const [mic, cam, geo] = await Promise.all([
        querySafe('microphone' as PermissionName),
        querySafe('camera' as PermissionName),
        querySafe('geolocation'),
      ]);
      if (mic && next.microphone !== 'unsupported') next.microphone = mic;
      if (cam && next.camera !== 'unsupported') next.camera = cam;
      if (geo && next.location !== 'unsupported') next.location = geo;
    }

    setPerms(next);
  }, []);

  useEffect(() => {
    checkPermissions();
  }, [checkPermissions]);

  const requestPermission = async (key: 'notifications' | 'microphone' | 'camera' | 'location') => {
    setRequestingPerm(key);
    try {
      if (key === 'notifications') {
        if (typeof window === 'undefined' || !('Notification' in window)) {
          setPerms((p) => ({ ...p, notifications: 'unsupported' }));
          notify(lang === 'hi' ? 'यह ब्राउज़र सूचनाओं का समर्थन नहीं करता।' : 'Notifications are not supported in this browser.', 'error');
          return;
        }
        await enableBackgroundPush();
        const res = Notification.permission;
        const mapped: PermState = res === 'granted' ? 'granted' : res === 'denied' ? 'denied' : 'prompt';
        setPerms((p) => ({ ...p, notifications: mapped }));
      } else if (key === 'microphone' || key === 'camera') {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          setPerms((p) => ({ ...p, [key]: 'unsupported' }));
          notify(
            lang === 'hi' ? 'यह डिवाइस इस सुविधा का समर्थन नहीं करता।' : 'This device/browser does not support media permissions.',
            'error',
          );
          return;
        }
        try {
          const stream = await navigator.mediaDevices.getUserMedia(
            key === 'microphone' ? { audio: true } : { video: true },
          );
          stream.getTracks().forEach((t) => t.stop());
          setPerms((p) => ({ ...p, [key]: 'granted' }));
          notify(
            key === 'microphone'
              ? lang === 'hi' ? 'माइक्रोफ़ोन अनुमति मिल गई!' : 'Microphone permission granted!'
              : lang === 'hi' ? 'कैमरा अनुमति मिल गई!' : 'Camera permission granted!',
            'success',
          );
        } catch (err) {
          const name = (err as { name?: string })?.name || '';
          const denied = name === 'NotAllowedError' || name === 'PermissionDeniedError';
          if (denied) setPerms((p) => ({ ...p, [key]: 'denied' }));
          notify(
            denied
              ? lang === 'hi'
                ? `${key === 'microphone' ? 'माइक्रोफ़ोन' : 'कैमरा'} अनुमति ब्लॉक है — ब्राउज़र सेटिंग में Allow करें।`
                : `${key === 'microphone' ? 'Microphone' : 'Camera'} access blocked — please allow it in browser settings.`
              : lang === 'hi'
              ? 'डिवाइस एक्सेस नहीं मिला। कृपया जांचें कि कैमरा/माइक उपलब्ध है।'
              : 'Could not access device. Please ensure it is connected.',
            'error',
          );
        }
      } else if (key === 'location') {
        if (typeof navigator === 'undefined' || !navigator.geolocation) {
          setPerms((p) => ({ ...p, location: 'unsupported' }));
          notify(lang === 'hi' ? 'लोकेशन सुविधा उपलब्ध नहीं है।' : 'Geolocation is not supported in this browser.', 'error');
          return;
        }
        await new Promise<void>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            () => {
              setPerms((p) => ({ ...p, location: 'granted' }));
              notify(lang === 'hi' ? 'लोकेशन अनुमति मिल गई!' : 'Location permission granted!', 'success');
              resolve();
            },
            (err) => {
              if (err.code === err.PERMISSION_DENIED) {
                setPerms((p) => ({ ...p, location: 'denied' }));
                notify(
                  lang === 'hi'
                    ? 'लोकेशन अनुमति ब्लॉक है — ब्राउज़र सेटिंग में Allow करें।'
                    : 'Location access blocked — please allow it in browser settings.',
                  'error',
                );
              } else {
                notify(
                  lang === 'hi' ? 'लोकेशन प्राप्त नहीं हो सकी।' : 'Could not fetch current location.',
                  'error',
                );
              }
              resolve();
            },
            { timeout: 10000 },
          );
        });
      }
    } finally {
      setRequestingPerm(null);
    }
  };

  const permLabel = (state: PermState) => {
    if (state === 'granted') return lang === 'hi' ? 'अनुमत' : 'Allowed';
    if (state === 'denied') return lang === 'hi' ? 'ब्लॉक' : 'Blocked';
    if (state === 'unsupported') return lang === 'hi' ? 'उपलब्ध नहीं' : 'Unsupported';
    return lang === 'hi' ? 'अनुरोध नहीं किया' : 'Not requested';
  };

  const appShareUrl = typeof window !== 'undefined' ? `${window.location.origin}/install` : '';
  const appShareTitle = lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री' : 'Semariya Church Ministry';
  const appShareText =
    lang === 'hi'
      ? `सेमरिया चर्च मिनिस्ट्री ऐप इंस्टॉल करें — इस लिंक पर क्लिक करते ही किसी भी ब्राउज़र से ऐप होम स्क्रीन पर इंस्टॉल हो जाएगा:\n${appShareUrl}`
      : `Install the Semariya Church Ministry app — click this link to install it directly to your home screen from any browser:\n${appShareUrl}`;
  const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(appShareText)}`;

  const handleCopyShareLink = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(appShareUrl);
      } else {
        const input = document.createElement('textarea');
        input.value = appShareUrl;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setCopiedLink(true);
      notify(lang === 'hi' ? 'ऐप लिंक कॉपी हो गया!' : 'App link copied!', 'success');
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      notify(lang === 'hi' ? 'लिंक कॉपी नहीं हो सका।' : 'Could not copy link.', 'error');
    }
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: appShareTitle,
          text:
            lang === 'hi'
              ? 'सेमरिया चर्च मिनिस्ट्री ऐप से जुड़ें — प्रार्थना, बाइबल अध्ययन, उपदेश और समाज सेवा।'
              : 'Join the Semariya Church Ministry app — prayer, Bible study, sermons, and Samaj Seva.',
          url: appShareUrl,
        });
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }
    await handleCopyShareLink();
  };

  const handleToggleQr = async () => {
    const next = !showQr;
    setShowQr(next);
    if (next && !qrDataUrl && appShareUrl) {
      try {
        const dataUrl = await QRCode.toDataURL(appShareUrl, {
          width: 240,
          margin: 2,
          color: { dark: '#1E3A5F', light: '#FFFFFF' },
        });
        setQrDataUrl(dataUrl);
      } catch {
        notify(lang === 'hi' ? 'QR कोड नहीं बन सका।' : 'Could not generate QR code.', 'error');
      }
    }
  };

  useEffect(() => {
    if (profile) {
      setFullName(profile.fullName);
      setAddress(profile.address);
      setMobile(profile.mobile);
      setOnlineVisibility(profile.onlineVisibility !== false);
      setAvatarUrl(profile.avatarUrl || '');
    }
  }, [profile]);

  const uid = firebaseUser?.uid || null;
  useEffect(() => {
    if (!authReady || !uid) {
      setTickets([]);
      return;
    }
    const unsub = onSnapshot(
      query(collection(db, 'supportRequests'), where('ownerId', '==', uid), limit(30)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportRequest, 'id'>) }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setTickets(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'supportRequests');
        } catch {
          // logged
        }
      },
    );
    return unsub;
  }, [authReady, uid]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || savingProfile) return;
    const cleanName = fullName.trim().slice(0, 120);
    if (!cleanName) {
      notify(lang === 'hi' ? 'कृपया पूरा नाम दर्ज करें।' : 'Please enter your full name.', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      const now = new Date().toISOString();
      const memberRef = doc(db, 'users', firebaseUser.uid);
      const publicRef = doc(db, 'publicProfiles', firebaseUser.uid);
      const memberSnap = await getDoc(memberRef);
      const normalizedEmail = (firebaseUser.email || '').trim().toLowerCase();
      const isBootstrapAdmin =
        normalizedEmail === SUPER_ADMIN_EMAIL.toLowerCase() && Boolean(firebaseUser.emailVerified);
      const safeEmail = (firebaseUser.email || '').trim().slice(0, 180);
      const memberEmail = safeEmail.length >= 3 ? safeEmail : `${firebaseUser.uid.slice(0, 12)}@member.local`;
      const memberCode = profile?.memberCode && /^SMR-[A-Z0-9]+$/.test(profile.memberCode)
        ? profile.memberCode
        : generateMemberCode(firebaseUser.uid);

      if (memberSnap.exists()) {
        await updateDoc(memberRef, {
          fullName: cleanName,
          address: address.trim().slice(0, 300),
          mobile: mobile.trim().slice(0, 25),
          avatarUrl: avatarUrl.slice(0, 500),
          onlineVisibility,
          updatedAt: now,
        });
      } else {
        await setDoc(memberRef, {
          uid: firebaseUser.uid,
          memberCode,
          fullName: cleanName,
          address: address.trim().slice(0, 300),
          mobile: mobile.trim().slice(0, 25),
          email: memberEmail,
          role: isBootstrapAdmin ? 'super_admin' : 'member',
          status: 'active',
          preferredLang: lang,
          avatarUrl: avatarUrl.slice(0, 500),
          onlineVisibility,
          deletionRequested: false,
          createdAt: now,
          updatedAt: now,
        });
      }

      const pubSnap = await getDoc(publicRef);
      if (pubSnap.exists()) {
        await updateDoc(publicRef, {
          fullName: cleanName,
          avatarUrl: avatarUrl.slice(0, 500),
          onlineVisibility,
          updatedAt: now,
        }).catch(() => {});
      } else {
        const safeAvatarUrl =
          avatarUrl ||
          (firebaseUser.photoURL && /^https?:\/\//i.test(firebaseUser.photoURL) && firebaseUser.photoURL.length <= 500
            ? firebaseUser.photoURL
            : '');
        await setDoc(publicRef, {
          uid: firebaseUser.uid,
          memberCode,
          fullName: cleanName,
          role: isBootstrapAdmin ? 'super_admin' : 'member',
          status: 'active',
          avatarUrl: safeAvatarUrl.slice(0, 500),
          bio: '',
          onlineVisibility,
          createdAt: now,
          updatedAt: now,
        }).catch(() => {});
      }

      realtimeClient.updateVisibility(onlineVisibility);
      savePhoneProfileHint({
        mobile: mobile.trim().slice(0, 25),
        fullName: cleanName,
        address: address.trim().slice(0, 300),
      });
      await refreshProfile();
      notify(lang === 'hi' ? 'प्रोफ़ाइल सफलतापूर्वक सहेजी गई।' : 'Profile updated successfully.', 'success');
    } catch (err) {
      console.error('Save profile error:', err);
      notify(
        lang === 'hi'
          ? 'प्रोफ़ाइल सहेजने में त्रुटि हुई। कृपया दोबारा प्रयास करें।'
          : 'Could not save profile. Please try again.',
        'error',
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const persistAvatarUrl = async (nextUrl: string) => {
    if (!firebaseUser) return;
    const now = new Date().toISOString();
    const cleanUrl = nextUrl.slice(0, 500);
    const cleanName = (fullName.trim() || profile?.fullName || firebaseUser.displayName || 'Member').slice(0, 120);
    const normalizedEmail = (firebaseUser.email || '').trim().toLowerCase();
    const isBootstrapAdmin =
      normalizedEmail === SUPER_ADMIN_EMAIL.toLowerCase() && Boolean(firebaseUser.emailVerified);
    const safeEmail = (firebaseUser.email || '').trim().slice(0, 180);
    const memberEmail = safeEmail.length >= 3 ? safeEmail : `${firebaseUser.uid.slice(0, 12)}@member.local`;
    const memberCode =
      profile?.memberCode && /^SMR-[A-Z0-9]+$/.test(profile.memberCode)
        ? profile.memberCode
        : generateMemberCode(firebaseUser.uid);

    const memberRef = doc(db, 'users', firebaseUser.uid);
    const publicRef = doc(db, 'publicProfiles', firebaseUser.uid);

    const [memberSnap, pubSnap] = await Promise.all([getDoc(memberRef), getDoc(publicRef)]);
    if (memberSnap.exists()) {
      await updateDoc(memberRef, { avatarUrl: cleanUrl, updatedAt: now });
    } else {
      await setDoc(memberRef, {
        uid: firebaseUser.uid,
        memberCode,
        fullName: cleanName,
        address: address.trim().slice(0, 300),
        mobile: mobile.trim().slice(0, 25),
        email: memberEmail,
        role: isBootstrapAdmin ? 'super_admin' : 'member',
        status: 'active',
        preferredLang: lang,
        avatarUrl: cleanUrl,
        onlineVisibility,
        deletionRequested: false,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (pubSnap.exists()) {
      await updateDoc(publicRef, { avatarUrl: cleanUrl, updatedAt: now });
    } else {
      await setDoc(publicRef, {
        uid: firebaseUser.uid,
        memberCode,
        fullName: cleanName,
        role: isBootstrapAdmin ? 'super_admin' : 'member',
        status: 'active',
        avatarUrl: cleanUrl,
        bio: '',
        onlineVisibility,
        createdAt: now,
        updatedAt: now,
      });
    }
    setAvatarUrl(cleanUrl);
    await refreshProfile();
  };

  const uploadEditedAvatar = async (fileToUpload: File) => {
    if (!firebaseUser || uploadingAvatar) return;
    setUploadingAvatar(true);
    try {
      const uploaded = await uploadFileToServer(fileToUpload, fileToUpload.name, {
        maxImageDim: 480,
        compressThresholdBytes: 80 * 1024,
      });
      await persistAvatarUrl(uploaded.url);
      notify(lang === 'hi' ? 'प्रोफ़ाइल फोटो अपडेट हो गई!' : 'Profile picture updated!', 'success');
    } catch (err) {
      console.error('Avatar upload error:', err);
      notify(lang === 'hi' ? 'फोटो अपलोड नहीं हो सकी।' : 'Could not update profile picture.', 'error');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !firebaseUser || uploadingAvatar) return;
    if (!file.type.startsWith('image/')) {
      notify(lang === 'hi' ? 'कृपया केवल फोटो (JPG/PNG/WebP) चुनें।' : 'Please select an image file.', 'error');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      notify(lang === 'hi' ? 'फोटो का आकार 12 MB से कम होना चाहिए।' : 'Image size must be under 12 MB.', 'error');
      return;
    }
    setPendingAvatarEditFile(file);
  };

  const handleRemoveAvatar = async () => {
    if (!firebaseUser || uploadingAvatar) return;
    setUploadingAvatar(true);
    try {
      await persistAvatarUrl('');
      notify(lang === 'hi' ? 'प्रोफ़ाइल फोटो हटाई गई।' : 'Profile picture removed.', 'info');
    } catch (err) {
      console.error('Remove avatar error:', err);
      notify(lang === 'hi' ? 'फोटो हटाई नहीं जा सकी।' : 'Could not remove profile picture.', 'error');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleDeletionRequest = async () => {
    if (!firebaseUser) return;
    try {
      await updateDoc(doc(db, 'users', firebaseUser.uid), {
        deletionRequested: true,
        deletionReason: deletionReason.trim().slice(0, 500) || 'Member requested deletion',
        updatedAt: new Date().toISOString(),
      });
      notify(lang === 'hi' ? 'खाता हटाने का अनुरोध एडमिन को भेजा गया।' : 'Account deletion request submitted.', 'info');
      await refreshProfile();
    } catch (err) {
      console.error('Deletion request error:', err);
      notify(
        lang === 'hi' ? 'अनुरोध भेजा नहीं जा सका। कृपया पहले प्रोफ़ाइल सहेजें।' : 'Could not submit request. Please try again.',
        'error',
      );
    }
  };

  const handleSupportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const cleanSubject = subject.trim().slice(0, 160);
    const cleanMessage = message.trim().slice(0, 2000);
    if (cleanSubject.length < 2) {
      notify(lang === 'hi' ? 'कृपया कम से कम 2 अक्षरों का विषय लिखें।' : 'Subject must be at least 2 characters.', 'error');
      return;
    }
    if (cleanMessage.length < 3) {
      notify(lang === 'hi' ? 'कृपया कम से कम 3 अक्षरों का विवरण लिखें।' : 'Message must be at least 3 characters.', 'error');
      return;
    }
    const senderName = (profile?.fullName || firebaseUser.displayName || 'Member').trim().slice(0, 120) || 'Member';
    try {
      const now = new Date().toISOString();
      await addDoc(collection(db, 'supportRequests'), {
        ownerId: firebaseUser.uid,
        memberName: senderName,
        subject: cleanSubject,
        message: cleanMessage,
        status: 'open',
        createdAt: now,
        updatedAt: now,
      });
      setSubject('');
      setMessage('');
      notify(lang === 'hi' ? 'सहायता अनुरोध भेजा गया।' : 'Support request sent.', 'success');
    } catch (err) {
      console.error('Support submit error:', err);
      notify(
        lang === 'hi' ? 'सहायता अनुरोध नहीं भेजा जा सका। कृपया पुनः प्रयास करें।' : 'Could not submit support request.',
        'error',
      );
    }
  };

  return (
    <div className="w-full max-w-full min-w-0 space-y-6">
      <div className="min-w-0">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#181B20] dark:text-white break-words">
          {lang === 'hi' ? 'सेटिंग्स, गोपनीयता एवं सहायता' : 'Settings, Privacy & Support'}
        </h1>
        <p className="text-xs font-mono text-[#78808E] mt-1 break-words">
          User ID: {profile?.memberCode} · Role: {ROLE_LABELS[role]?.[lang] || role}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start w-full max-w-full min-w-0">
        <form onSubmit={handleSaveProfile} className="lg:col-span-6 w-full max-w-full min-w-0 overflow-hidden rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 sm:p-6 space-y-4">
          <h2 className="text-base font-semibold">{lang === 'hi' ? 'प्रोफ़ाइल संपादित करें' : 'Edit Profile'}</h2>

          {/* Profile Picture Uploader / Changer */}
          <div className="flex flex-wrap items-center gap-3 sm:gap-4 p-3 sm:p-4 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#EFECE6] dark:border-[#262B32] min-w-0 max-w-full">
            <div className="relative shrink-0">
              <UserAvatar
                name={fullName || profile?.fullName}
                avatarUrl={avatarUrl}
                size="xl"
                onClick={
                  avatarUrl
                    ? () =>
                        setPreviewAsset({
                          url: avatarUrl,
                          name: fullName || profile?.fullName || 'Profile Photo',
                          kind: 'image',
                        })
                    : undefined
                }
                title={avatarUrl ? (lang === 'hi' ? 'फोटो बड़ा देखें' : 'Preview photo') : undefined}
              />
              <label
                className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-[#1E3A5F] hover:bg-[#142944] text-white flex items-center justify-center shadow-md cursor-pointer border-2 border-white dark:border-[#121417]"
                title={lang === 'hi' ? 'फोटो बदलें' : 'Change photo'}
              >
                <Camera className="w-3.5 h-3.5" />
                <input
                  type="file"
                  accept="image/*"
                  disabled={uploadingAvatar}
                  onChange={handleAvatarUpload}
                  className="hidden"
                />
              </label>
            </div>
            <div className="flex-1 min-w-0 basis-44 space-y-2">
              <div className="text-xs font-semibold text-[#181B20] dark:text-white">
                {lang === 'hi' ? 'प्रोफ़ाइल फोटो' : 'Profile Picture'}
              </div>
              <p className="text-[11px] text-[#78808E] break-words">
                {lang === 'hi'
                  ? 'गैलरी या कैमरे से अपनी पहचान की फोटो लगाएं या बदलें।'
                  : 'Upload or change your profile photo visible to church members.'}
              </p>
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-medium cursor-pointer max-w-full">
                  <Camera className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {uploadingAvatar
                      ? lang === 'hi' ? 'अपलोड हो रहा है...' : 'Uploading...'
                      : avatarUrl
                        ? lang === 'hi' ? 'फोटो बदलें' : 'Change Photo'
                        : lang === 'hi' ? 'फोटो लगाएं' : 'Upload Photo'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingAvatar}
                    onChange={handleAvatarUpload}
                    className="hidden"
                  />
                </label>
                {avatarUrl && (
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={handleRemoveAvatar}
                    className="px-3 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium text-red-700 dark:text-red-400 cursor-pointer disabled:opacity-50"
                  >
                    {lang === 'hi' ? 'हटाएं' : 'Remove'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder={lang === 'hi' ? 'पूरा नाम' : 'Full Name'} className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm" />
          <input value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder={lang === 'hi' ? 'मोबाइल नंबर' : 'Mobile Number'} className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm" />
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder={lang === 'hi' ? 'पता' : 'Address'} className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm" />
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input type="checkbox" checked={onlineVisibility} onChange={(e) => setOnlineVisibility(e.target.checked)} />
            {lang === 'hi' ? 'अन्य सदस्यों को ऑनलाइन स्थिति दिखाएं' : 'Show online status to other members'}
          </label>
          <button type="submit" disabled={savingProfile} className="px-5 py-2.5 rounded-xl bg-[#1E3A5F] text-white text-sm font-medium cursor-pointer disabled:opacity-60">
            {savingProfile
              ? lang === 'hi' ? 'सहेजा जा रहा है...' : 'Saving...'
              : lang === 'hi' ? 'बदलाव सहेजें' : 'Save Changes'}
          </button>
        </form>

        <div className="lg:col-span-6 w-full max-w-full min-w-0 space-y-4">
          {/* App Permissions Card */}
          <div className="w-full max-w-full min-w-0 overflow-hidden rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 sm:p-6 space-y-4">
            <div className="min-w-0">
              <h2 className="text-base font-semibold flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0 text-[#1E3A5F] dark:text-[#C59D5F]" />
                <span>{lang === 'hi' ? 'ऐप अनुमतियाँ' : 'App Permissions'}</span>
              </h2>
              <p className="text-xs text-[#5B6270] dark:text-slate-400 mt-1 break-words">
                {lang === 'hi'
                  ? 'सूचनाओं, वॉइस संदेश, वीडियो कॉल और लोकेशन के लिए यहाँ से अनुमति दें।'
                  : 'Allow Notifications, Microphone, Camera, and Location for calls, voice notes, and updates.'}
              </p>
            </div>

            <div className="divide-y divide-[#EFECE6] dark:divide-[#262B32]">
              {([
                {
                  key: 'notifications' as const,
                  icon: <Bell className="w-4 h-4" />,
                  title: lang === 'hi' ? 'सूचनाएं' : 'Notifications',
                  desc: lang === 'hi' ? 'मीटिंग, प्रार्थना और घोषणा अलर्ट' : 'Alerts for meetings & announcements',
                },
                {
                  key: 'microphone' as const,
                  icon: <Mic className="w-4 h-4" />,
                  title: lang === 'hi' ? 'माइक्रोफ़ोन' : 'Microphone',
                  desc: lang === 'hi' ? 'ऑडियो कॉल और वॉइस नोट के लिए' : 'Required for audio calls & voice notes',
                },
                {
                  key: 'camera' as const,
                  icon: <Camera className="w-4 h-4" />,
                  title: lang === 'hi' ? 'कैमरा' : 'Camera',
                  desc: lang === 'hi' ? 'वीडियो कॉल और लाइव मीटिंग के लिए' : 'Required for video calls & meetings',
                },
                {
                  key: 'location' as const,
                  icon: <MapPin className="w-4 h-4" />,
                  title: lang === 'hi' ? 'लोकेशन' : 'Location',
                  desc: lang === 'hi' ? 'सेवा कार्य स्थान साझा करने हेतु (वैकल्पिक)' : 'Optional for community service location',
                },
              ]).map((item) => {
                const state = perms[item.key];
                const isBusy = requestingPerm === item.key;
                return (
                  <div key={item.key} className="py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3 min-w-0">
                    <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                      <div className="w-8 h-8 rounded-lg bg-[#F0F4F8] dark:bg-[#222B36] text-[#1E3A5F] dark:text-[#C59D5F] flex items-center justify-center shrink-0 mt-0.5">
                        {item.icon}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[#181B20] dark:text-white break-words">{item.title}</div>
                        <div className="text-[11px] text-[#78808E] break-words">{item.desc}</div>
                        <div
                          className={`text-[11px] font-medium mt-0.5 break-words ${
                            state === 'granted'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : state === 'denied'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-[#9A6B2F] dark:text-[#E5CFA3]'
                          }`}
                        >
                          {permLabel(state)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy || state === 'granted' || state === 'unsupported'}
                      onClick={() => requestPermission(item.key)}
                      className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                        state === 'granted'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900'
                          : 'bg-[#1E3A5F] hover:bg-[#142944] text-white'
                      }`}
                    >
                      {state === 'granted'
                        ? lang === 'hi' ? 'चालू है' : 'Enabled'
                        : isBusy
                        ? lang === 'hi' ? 'प्रतीक्षा...' : 'Waiting...'
                        : state === 'denied'
                        ? lang === 'hi' ? 'पुनः जांचें' : 'Retry'
                        : lang === 'hi' ? 'अनुमति दें' : 'Allow'}
                    </button>
                  </div>
                );
              })}
            </div>

            {(perms.notifications === 'denied' || perms.microphone === 'denied' || perms.camera === 'denied' || perms.location === 'denied') && (
              <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl p-3 break-words">
                {lang === 'hi'
                  ? 'यदि कोई अनुमति ब्लॉक है, तो अपने ब्राउज़र के एड्रेस बार (लॉक/सेटिंग्स आइकन) में जाकर Site Settings से Allow चुनें और पेज रीलोड करें।'
                  : 'If any permission is blocked, open your browser Address Bar lock/site settings icon, set it to Allow, and reload.'}
              </p>
            )}

            <div className="pt-3 border-t border-[#EFECE6] dark:border-[#262B32] space-y-3 min-w-0">
              <div className="flex items-start justify-between gap-2.5 sm:gap-3 min-w-0">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-[#181B20] dark:text-white break-words">
                    {lang === 'hi'
                      ? 'बैकग्राउंड और लॉक स्क्रीन अलर्ट (सभी के लिए 100% फ्री)'
                      : 'Background & Lock-Screen Alerts (100% Free for Everyone)'}
                  </div>
                  <p className="text-[11px] text-[#78808E] mt-0.5 break-words">
                    {lang === 'hi'
                      ? 'कोई शुल्क या पेड सब्सक्रिप्शन नहीं। केवल एक बार ब्राउज़र में "Allow" करके कॉल, प्रार्थना, इमरजेंसी रिमाइंडर व सूचनाएं मुफ्त पाएं।'
                      : 'No fee or paid subscription needed. Just tap Allow once in your browser to receive calls, prayers, emergency reminders, and notices free.'}
                  </p>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${
                    backgroundPushActive
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {backgroundPushActive
                    ? lang === 'hi' ? 'चालू' : 'Active'
                    : lang === 'hi' ? 'बंद' : 'Off'}
                </span>
              </div>

              {!backgroundPushSupported ? (
                <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl p-2.5">
                  {lang === 'hi'
                    ? 'बैकग्राउंड पुश के लिए Chrome/Edge में खोलें या "Install App / Add to Home Screen" से ऐप इंस्टॉल करें।'
                    : 'Open in Chrome/Edge or install the app via "Install App / Add to Home Screen" for background alerts.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {isInIframe && !backgroundPushActive && (
                    <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl p-2.5">
                      {lang === 'hi'
                        ? 'प्रिव्यू विंडो के अंदर बैकग्राउंड नोटिफिकेशन ब्लॉक रहते हैं — इसे नए टैब या होम स्क्रीन ऐप में खोलकर "चालू करें" दबाएं।'
                        : 'Inside an embedded preview, browsers block push permissions — open in a new tab or installed app first.'}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                    {backgroundPushActive ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void testBackgroundPush('message')}
                          className="px-3 py-2 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer max-w-full whitespace-normal text-center"
                        >
                          {lang === 'hi' ? '💬 टेस्ट मैसेज' : '💬 Test Message'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void testBackgroundPush('call')}
                          className="px-3 py-2 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-semibold cursor-pointer max-w-full whitespace-normal text-center"
                        >
                          {lang === 'hi' ? '📞 टेस्ट कॉल' : '📞 Test Call'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void testBackgroundPush('prayer')}
                          className="px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer max-w-full whitespace-normal text-center"
                        >
                          {lang === 'hi' ? '🙏 टेस्ट प्रार्थना' : '🙏 Test Prayer'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void testBackgroundPush('emergency')}
                          className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer max-w-full whitespace-normal text-center"
                        >
                          {lang === 'hi' ? '🚨 टेस्ट इमरजेंसी' : '🚨 Test Emergency'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void enableBackgroundPush()}
                          className="px-3 py-2 rounded-xl border border-[#1E3A5F]/35 dark:border-[#C59D5F]/40 text-xs font-semibold text-[#1E3A5F] dark:text-[#E5CFA3] hover:bg-slate-50 dark:hover:bg-[#252B33] cursor-pointer max-w-full whitespace-normal text-center"
                        >
                          {lang === 'hi' ? 'पुनः सिंक करें' : 'Re-sync'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void disableBackgroundPush()}
                          className="px-3 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium text-[#5B6270] dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#252B33] cursor-pointer max-w-full whitespace-normal text-center"
                        >
                          {lang === 'hi' ? 'बंद करें' : 'Turn Off'}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void enableBackgroundPush()}
                          className="px-3.5 py-2 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-semibold cursor-pointer max-w-full whitespace-normal text-center leading-snug"
                        >
                          {lang === 'hi' ? 'बैकग्राउंड और लॉक स्क्रीन अलर्ट चालू करें' : 'Enable Lock-Screen & Background Alerts'}
                        </button>
                        {isInIframe && (
                          <a
                            href={typeof window !== 'undefined' ? window.location.href : '/'}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3.5 py-2 rounded-xl border border-[#1E3A5F]/40 dark:border-[#C59D5F]/50 text-[#1E3A5F] dark:text-[#E5CFA3] text-xs font-semibold max-w-full whitespace-normal text-center"
                          >
                            {lang === 'hi' ? 'अलग टैब में खोलें' : 'Open Full Tab'}
                          </a>
                        )}
                      </>
                    )}
                  </div>
                  <div className="rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2A2E35] p-3 text-[11px] text-[#5B6270] dark:text-slate-300 space-y-1 leading-relaxed">
                    <div className="font-semibold text-[#181B20] dark:text-white">
                      {lang === 'hi' ? 'लॉक स्क्रीन पर "Hidden content" या "Chrome" दिखे तो ये 3 सेटिंग करें:' : 'If lock screen shows "Hidden content" or "Chrome", update these 3 settings:'}
                    </div>
                    <p>
                      {lang === 'hi'
                        ? '1) Chrome के बजाय "Semariya" नाम से अलर्ट पाने के लिए 3-डॉट मेनू → "Install app / Add to Home screen" से ऐप इंस्टॉल करें और उसे ही खोलकर अनुमति दें।'
                        : '1) To see alerts under "Semariya" instead of Chrome, tap the 3-dot menu → "Install app / Add to Home screen" and enable alerts from the installed app.'}
                    </p>
                    <p>
                      {lang === 'hi'
                        ? '2) "Contents hidden" हटाने के लिए फोन Settings → Notifications → Lock screen notifications → "Show all notification content" चुनें (और Chrome/Semariya के अंदर भी Lock screen: "Show all content" रखें)।'
                        : '2) To remove "Contents hidden", go to Phone Settings → Notifications → Lock screen notifications → "Show all notification content" (and set Lock screen: "Show all content" for Chrome/Semariya).'}
                    </p>
                    <p>
                      {lang === 'hi'
                        ? '3) Battery Saver / Optimization में Chrome/Semariya को "Unrestricted" रखें ताकि फोन लॉक रहने पर अलर्ट न रुकें।'
                        : '3) Set Battery usage to "Unrestricted" for Chrome/Semariya so alerts stay reliable when locked.'}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <NotificationChannelsPanel lang={lang} />
          </div>
          <div className="w-full max-w-full min-w-0 overflow-hidden rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold">{lang === 'hi' ? 'भाषा और थीम' : 'Language & Appearance'}</h2>
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#121417] max-w-full">
                <Globe className="w-4 h-4 ml-2 mr-1 text-slate-500 shrink-0" />
                <button onClick={() => setLang('hi')} className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${lang === 'hi' ? 'bg-white dark:bg-[#1E3A5F] dark:text-white' : ''}`}>हिंदी</button>
                <button onClick={() => setLang('en')} className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${lang === 'en' ? 'bg-white dark:bg-[#1E3A5F] dark:text-white' : ''}`}>English</button>
              </div>
              <button onClick={toggleDarkMode} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer">
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                {darkMode ? 'Light Mode' : 'Dark Mode'}
              </button>
            </div>
            <PWAInstallButton lang={lang} />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#1E3A5F] dark:text-[#C59D5F]">
              <button onClick={() => setPolicyModal('privacy')} className="hover:underline flex items-center gap-1 cursor-pointer">
                <Shield className="w-3.5 h-3.5" /> {lang === 'hi' ? 'गोपनीयता नीति' : 'Privacy Policy'}
              </button>
              <button onClick={() => setPolicyModal('terms')} className="hover:underline cursor-pointer">
                {lang === 'hi' ? 'नियम और शर्तें' : 'Terms & Conditions'}
              </button>
              <button onClick={handleLogout} className="text-red-700 dark:text-red-400 hover:underline flex items-center gap-1 cursor-pointer ml-auto">
                <LogOut className="w-3.5 h-3.5" /> {lang === 'hi' ? 'लॉग आउट' : 'Log out'}
              </button>
            </div>
          </div>

          <div className="w-full max-w-full min-w-0 overflow-hidden rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 min-w-0">
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold flex items-center gap-2">
                  <Share2 className="w-4 h-4 shrink-0 text-[#1E3A5F] dark:text-[#C59D5F]" />
                  <span>{lang === 'hi' ? 'ऐप शेयर करें' : 'Share App'}</span>
                </h2>
                <p className="text-xs text-[#5B6270] dark:text-slate-400 mt-1 break-words">
                  {lang === 'hi'
                    ? 'इस डायरेक्ट इंस्टॉल लिंक को शेयर करें — क्लिक करने पर किसी भी ब्राउज़र में ऐप इंस्टॉल पॉपअप खुलेगा।'
                    : 'Share this direct install link — clicking it opens the install popup in any browser.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2E343C] w-full max-w-full min-w-0 overflow-hidden">
              <span className="text-xs font-mono text-[#5B6270] dark:text-slate-300 truncate flex-1 min-w-0 block">
                {appShareUrl}
              </span>
              <button
                type="button"
                onClick={handleCopyShareLink}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1E232A] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium text-[#1E3A5F] dark:text-[#E5CFA3] hover:bg-slate-50 dark:hover:bg-[#252B33] shrink-0 cursor-pointer"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedLink ? (lang === 'hi' ? 'कॉपी हुआ' : 'Copied') : (lang === 'hi' ? 'कॉपी' : 'Copy')}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 min-w-0">
              <button
                type="button"
                onClick={handleNativeShare}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1E3A5F] hover:bg-[#172D4A] text-white text-xs font-medium cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                {lang === 'hi' ? 'अभी शेयर करें' : 'Share Now'}
              </button>
              <a
                href={whatsappShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                WhatsApp
              </a>
              <button
                type="button"
                onClick={handleToggleQr}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium hover:bg-[#F8F9FA] dark:hover:bg-[#121417] cursor-pointer"
              >
                <QrCode className="w-3.5 h-3.5" />
                {showQr
                  ? lang === 'hi' ? 'QR छुपाएं' : 'Hide QR'
                  : lang === 'hi' ? 'QR कोड' : 'QR Code'}
              </button>
            </div>

            {showQr && qrDataUrl && (
              <div className="pt-3 border-t border-[#EFECE6] dark:border-[#262B32] flex flex-col sm:flex-row items-center gap-4 min-w-0">
                <img
                  src={qrDataUrl}
                  alt="Semariya Church Ministry QR Code"
                  onClick={() =>
                    setPreviewAsset({
                      url: qrDataUrl,
                      name: 'semariya-church-ministry-qr.png',
                      kind: 'image',
                    })
                  }
                  className="w-36 h-36 rounded-xl border border-[#E7E1D7] bg-white p-1.5 cursor-pointer hover:ring-2 hover:ring-[#C59D5F] shrink-0"
                />
                <div className="text-center sm:text-left space-y-2 min-w-0 flex-1">
                  <p className="text-xs text-[#5B6270] dark:text-slate-300 break-words">
                    {lang === 'hi'
                      ? 'कोई भी सदस्य इस QR कोड को स्कैन करके सीधे ऐप इंस्टॉल पॉपअप खोल सकता है।'
                      : 'Scan this QR code with any phone camera to open the direct app install popup.'}
                  </p>
                  <a
                    href={qrDataUrl}
                    download="semariya-church-ministry-qr.png"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F4F0E8] dark:bg-[#121417] text-xs font-medium text-[#1E3A5F] dark:text-[#E5CFA3] border border-[#E7E1D7] dark:border-[#2E343C]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {lang === 'hi' ? 'QR डाउनलोड करें' : 'Download QR'}
                  </a>
                </div>
              </div>
            )}
          </div>

          <div className="w-full max-w-full min-w-0 overflow-hidden rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 sm:p-6 space-y-3">
            <h2 className="text-sm font-semibold text-red-700 dark:text-red-400 flex items-center gap-1.5">
              <Trash2 className="w-4 h-4 shrink-0" /> {lang === 'hi' ? 'खाता हटाने का अनुरोध' : 'Request Account Deletion'}
            </h2>
            <input value={deletionReason} onChange={(e) => setDeletionReason(e.target.value)} placeholder={lang === 'hi' ? 'कारण (वैकल्पिक)' : 'Reason (optional)'} className="w-full h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs" />
            <button onClick={handleDeletionRequest} className="px-4 py-2 rounded-xl border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-medium cursor-pointer max-w-full whitespace-normal text-center">
              {profile?.deletionRequested ? (lang === 'hi' ? 'अनुरोध लंबित है' : 'Request Already Submitted') : (lang === 'hi' ? 'हटाने का अनुरोध भेजें' : 'Submit Deletion Request')}
            </button>
          </div>
        </div>
      </div>

      {/* Help & Support */}
      <div className="w-full max-w-full min-w-0 overflow-hidden rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-4 sm:p-6 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <HelpCircle className="w-4 h-4 shrink-0 text-[#1E3A5F] dark:text-[#C59D5F]" />
          <span>{lang === 'hi' ? 'सहायता एवं शिकायत निवारण' : 'Help & Support'}</span>
        </h2>
        <form onSubmit={handleSupportSubmit} className="space-y-3 w-full max-w-full min-w-0">
          <input required minLength={2} maxLength={160} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={lang === 'hi' ? 'विषय *' : 'Subject *'} className="w-full h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm" />
          <textarea required minLength={3} maxLength={2000} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={lang === 'hi' ? 'अपनी समस्या या सुझाव लिखें...' : 'Describe your question or issue...'} className="w-full p-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm" />
          <button type="submit" className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer">
            {lang === 'hi' ? 'सहायता अनुरोध भेजें' : 'Submit Support Request'}
          </button>
        </form>
        {tickets.length > 0 && (
          <div className="pt-3 border-t border-[#EFECE6] dark:border-[#262B32] space-y-2 min-w-0">
            {tickets.map((t) => (
              <div key={t.id} className="text-xs rounded-xl bg-[#F8F9FA] dark:bg-[#121417] p-3 min-w-0 break-words">
                <div className="font-semibold break-words">{t.subject} · <span className="capitalize text-[#1E3A5F] dark:text-[#C59D5F]">{t.status}</span> · {formatDate(t.createdAt)}</div>
                <p className="mt-1 text-[#5B6270] break-words">{t.message}</p>
                {t.adminResponse && <p className="mt-1.5 text-emerald-800 dark:text-emerald-300 font-medium break-words">Admin: {t.adminResponse}</p>}
              </div>
            ))}
          </div>
        )}
      </div>

      {policyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 space-y-3">
            <h3 className="text-lg font-semibold">
              {policyModal === 'privacy' ? (lang === 'hi' ? 'गोपनीयता नीति' : 'Privacy Policy') : (lang === 'hi' ? 'नियम और शर्तें' : 'Terms & Conditions')}
            </h3>
            <p className="text-xs text-[#5B6270] dark:text-slate-300 leading-relaxed">
              {policyModal === 'privacy'
                ? 'Personal contact details (email, phone, address) and private prayer requests are isolated by role-based access rules and visible only to you and authorized Pastors/Admins. Meeting recording strictly requires explicit participant consent.'
                : 'Members agree to use Semariya Church Ministry respectfully for prayer, fellowship, and church activities. Financial records are protected for audit compliance. Misuse or abusive messages may be reported and moderated by church Admins.'}
            </p>
            <button onClick={() => setPolicyModal(null)} className="px-4 py-2 rounded-xl bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer">
              {lang === 'hi' ? 'बंद करें' : 'Close'}
            </button>
          </div>
        </div>
      )}

      <MediaPreviewModal
        asset={previewAsset}
        lang={lang}
        onClose={() => setPreviewAsset(null)}
      />

      {pendingAvatarEditFile && (
        <MediaEditorModal
          file={pendingAvatarEditFile}
          lang={lang}
          saveButtonLabel={lang === 'hi' ? 'फोटो अपडेट करें' : 'Save Profile Photo'}
          onClose={() => setPendingAvatarEditFile(null)}
          onSave={(edited) => {
            setPendingAvatarEditFile(null);
            void uploadEditedAvatar(edited);
          }}
        />
      )}
    </div>
  );
};
