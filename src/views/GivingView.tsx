import React, { useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Building,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileText,
  HandCoins,
  Image as ImageIcon,
  Lock,
  Phone,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import QRCode from 'qrcode';
import { db, uploadFileToServer } from '../lib/firebase';
import { loadPublicAvatarMap, resolveOwnerAvatar } from '../lib/avatarDirectory';
import { deletePrivateContact, loadPrivateContactsMap, savePrivateContact } from '../lib/privateContacts';
import { useResolvedMedia } from '../lib/media';
import { formatDate, generateReceiptNumber, inferMediaKind, isSafeUrl, logActivity } from '../lib/utils';
import { sendBackgroundPushEvent } from '../lib/backgroundPush';
import { useApp } from '../components/AppContext';
import { MediaEditorModal } from '../components/MediaEditorModal';
import {
  MediaDownloadButton,
  MediaImage,
  MediaPreviewModal,
  MediaThumbnailCard,
  type PreviewAsset,
} from '../components/MediaPreview';
import { downloadOfficialReceiptPng } from '../lib/receiptDownload';
import { ReceiptModal } from '../components/ReceiptModal';
import { UserAvatar } from '../components/UserAvatar';
import type { Donation, PaymentSetting } from '../types/models';

const DEFAULT_SETTINGS: PaymentSetting = {
  accountName: 'Semariya Church Ministry',
  accountHolderName: 'Semariya Church Ministry',
  bankName: 'State Bank of India',
  accountNumber: 'Configure in Admin Panel',
  ifscCode: 'SBIN0000000',
  branchName: 'Semariya Branch',
  upiId: 'semariyachurch@upi',
  qrImageUrl: '',
  paymentContactName: '',
  paymentMobile: '',
  updatedAt: new Date().toISOString(),
};

export const GivingView: React.FC = () => {
  const { firebaseUser, profile, isAdmin, isSuperAdmin, isPastorOrAdmin, lang, notify } = useApp();
  const [kind, setKind] = useState<'donation' | 'tithing'>('donation');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'donation' | 'tithing'>('donation');
  const [historySearch, setHistorySearch] = useState('');

  // Form Fields
  const [donorName, setDonorName] = useState(profile?.fullName || '');
  const [address, setAddress] = useState(profile?.address || '');
  const [mobile, setMobile] = useState(profile?.mobile || '');
  const [amount, setAmount] = useState('');
  // ONLY two payment options as strictly requested:
  const [method, setMethod] = useState<'upi' | 'bank_transfer'>('upi');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string>('');
  const [editingFileTarget, setEditingFileTarget] = useState<'proof' | 'qr' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Data
  const [donations, setDonations] = useState<Donation[]>([]);
  const [ownerAvatarMap, setOwnerAvatarMap] = useState<Record<string, string>>({});
  const [loadingDonations, setLoadingDonations] = useState(true);
  const [adminReadLimited, setAdminReadLimited] = useState(false);
  const [previewDonation, setPreviewDonation] = useState<Donation | null>(null);
  const [previewAsset, setPreviewAsset] = useState<PreviewAsset | null>(null);

  // Payment settings fetched from Firestore
  const [paymentSetting, setPaymentSetting] = useState<PaymentSetting>(DEFAULT_SETTINGS);
  const [generatedQr, setGeneratedQr] = useState('');
  const [qrImgFailed, setQrImgFailed] = useState(false);

  // Admin QR / bank edit form
  const [bankDraft, setBankDraft] = useState<PaymentSetting>(DEFAULT_SETTINGS);
  const [qrUpload, setQrUpload] = useState<File | null>(null);
  const [qrDraftPreviewUrl, setQrDraftPreviewUrl] = useState<string>('');
  const [savingBank, setSavingBank] = useState(false);

  // In-app modals (avoids window.prompt/window.confirm in iframe/WebView)
  const [rejectTarget, setRejectTarget] = useState<Donation | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Donation | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Manage proof file preview
  useEffect(() => {
    if (!proofFile) {
      setProofPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(proofFile);
    setProofPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [proofFile]);

  // Manage admin QR upload preview
  useEffect(() => {
    if (!qrUpload) {
      setQrDraftPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(qrUpload);
    setQrDraftPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [qrUpload]);

  const loadData = useCallback(async () => {
    if (!firebaseUser) return;
    try {
      const sSnap = await getDoc(doc(db, 'paymentSettings', 'default'));
      if (sSnap.exists()) {
        const d = sSnap.data() as Partial<PaymentSetting>;
        const clean: PaymentSetting = {
          accountName: String(d.accountName || DEFAULT_SETTINGS.accountName),
          accountHolderName: String(d.accountHolderName || d.accountName || DEFAULT_SETTINGS.accountHolderName),
          bankName: String(d.bankName || ''),
          accountNumber: String(d.accountNumber || ''),
          ifscCode: String(d.ifscCode || ''),
          branchName: String(d.branchName || ''),
          upiId: String(d.upiId || ''),
          qrImageUrl: String(d.qrImageUrl || ''),
          paymentContactName: String(d.paymentContactName || ''),
          paymentMobile: String(d.paymentMobile || ''),
          updatedBy: d.updatedBy ? String(d.updatedBy) : undefined,
          updatedAt: String(d.updatedAt || DEFAULT_SETTINGS.updatedAt),
        };
        setPaymentSetting(clean);
        setBankDraft(clean);
      }
    } catch (err) {
      console.error('Payment settings load error:', err);
    }

    setLoadingDonations(true);
    setAdminReadLimited(false);
    try {
      const [snap, privateContactsMap, avatarMap] = await Promise.all([
        getDocs(query(collection(db, 'donations'), limit(250))),
        loadPrivateContactsMap(isAdmin, 'donation'),
        loadPublicAvatarMap(),
      ]);
      setOwnerAvatarMap(avatarMap);
      const docsList = snap.docs.map((d) => {
        const raw = d.data() as Omit<Donation, 'id'>;
        return {
          id: d.id,
          ...raw,
          mobile: isAdmin ? privateContactsMap.get(d.id) || raw.mobile || '' : '',
        };
      });
      setDonations(
        docsList.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
      );
    } catch (err) {
      console.error('Donations load error:', err);
      notify(
        lang === 'hi'
          ? 'दान एवं दशमांश इतिहास लोड नहीं हो सका। कृपया पुनः प्रयास करें।'
          : 'Could not load Dan & Dashvansh history. Please try again.',
        'error',
      );
    } finally {
      setLoadingDonations(false);
    }
  }, [firebaseUser, isAdmin, lang, notify]);

  useEffect(() => {
    if (profile) {
      setDonorName((prev) => prev || profile.fullName || '');
      setAddress((prev) => prev || profile.address || '');
      setMobile((prev) => prev || profile.mobile || '');
    }
  }, [profile]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // NPCI-safe static UPI QR code generator with local QRCode fallback
  useEffect(() => {
    const activeUpi = (paymentSetting.upiId || 'semariyachurch@upi').trim();
    const activeName = paymentSetting.accountHolderName || paymentSetting.accountName || 'Semariya Church Ministry';
    if (!activeUpi || !activeUpi.includes('@')) return;

    let cancelled = false;
    const generateClientQr = async () => {
      try {
        const upiParams = new URLSearchParams({
          pa: activeUpi,
          pn: activeName,
          cu: 'INR',
        });
        const dataUrl = await QRCode.toDataURL(`upi://pay?${upiParams.toString()}`, {
          width: 360,
          margin: 2,
          color: { dark: '#1E3A5F', light: '#FFFFFF' },
        });
        if (!cancelled) setGeneratedQr(dataUrl);
      } catch {
        // ignore
      }
    };

    const q = new URLSearchParams({
      upiId: activeUpi,
      name: activeName,
      includeAmount: '0',
    });
    fetch(`/api/payments/upi-qr?${q.toString()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('QR endpoint unavailable'))))
      .then((d) => {
        if (!cancelled && d.dataUrl) {
          setGeneratedQr(d.dataUrl);
        } else {
          void generateClientQr();
        }
      })
      .catch(() => {
        void generateClientQr();
      });

    return () => {
      cancelled = true;
    };
  }, [paymentSetting.upiId, paymentSetting.accountHolderName, paymentSetting.accountName]);

  useEffect(() => {
    setQrImgFailed(false);
  }, [paymentSetting.qrImageUrl]);

  const copyToClipboard = useCallback(async (text: string, key: string, silentToast = false): Promise<boolean> => {
    if (!text) return false;
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const el = document.createElement('textarea');
        el.value = text;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        el.setSelectionRange(0, text.length);
        ok = document.execCommand('copy');
        document.body.removeChild(el);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedKey(key);
      if (!silentToast) {
        notify(lang === 'hi' ? 'कॉपी किया गया!' : 'Copied to clipboard!', 'success');
      }
      window.setTimeout(() => setCopiedKey(null), 2500);
    } else if (!silentToast) {
      notify(lang === 'hi' ? 'कृपया टेक्स्ट को हाथ से सेलेक्ट करके कॉपी करें।' : 'Please select and copy manually.', 'error');
    }
    return ok;
  }, [lang, notify]);

  const switchKind = (next: 'donation' | 'tithing') => {
    setKind(next);
    setHistoryFilter(next);
  };

  // Safe UPI payee info (deep-link payment URLs completely removed to prevent security declines)
  const payeeUpi = (paymentSetting.upiId || 'semariyachurch@upi').trim();
  const payeeName = (paymentSetting.accountHolderName || paymentSetting.accountName || 'Semariya Church Ministry').trim();

  const { src: resolvedSavedQr, missing: savedQrMissing } = useResolvedMedia(paymentSetting.qrImageUrl);

  const hasSavedQr =
    Boolean(paymentSetting.qrImageUrl) &&
    isSafeUrl(paymentSetting.qrImageUrl) &&
    !qrImgFailed &&
    !savedQrMissing &&
    Boolean(resolvedSavedQr);

  const activeQrSrc = hasSavedQr ? resolvedSavedQr : generatedQr;

  const handleDownloadQr = () => {
    if (!activeQrSrc) return;
    const link = document.createElement('a');
    link.href = activeQrSrc;
    link.download = 'semariya-church-upi-qr.png';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    notify(
      lang === 'hi'
        ? 'QR कोड सेव हो गया! अब Google Pay/PhonePe/Paytm में "Scan from Gallery" चुनें।'
        : 'QR saved! Open Google Pay/PhonePe/Paytm and choose "Scan from Gallery".',
      'success',
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;

    const cleanName = donorName.trim().slice(0, 120);
    const cleanAddress = address.trim().slice(0, 300);
    const cleanMobile = mobile.trim().slice(0, 25);
    const numericAmount = Number(amount);

    if (!cleanName) {
      notify(lang === 'hi' ? 'कृपया दाता का नाम दर्ज करें।' : 'Please enter donor name.', 'error');
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 100000000) {
      notify(lang === 'hi' ? 'कृपया सही राशि दर्ज करें।' : 'Please enter a valid amount.', 'error');
      return;
    }
    if (!proofFile) {
      notify(
        lang === 'hi'
          ? 'कृपया भुगतान का स्क्रीनशॉट या रसीद संलग्न करें।'
          : 'Please attach payment screenshot or receipt.',
        'error',
      );
      return;
    }

    setSubmitting(true);
    try {
      const up = await uploadFileToServer(proofFile);
      const proofUrl = String(up.url || '').slice(0, 600);
      const receiptNumber = generateReceiptNumber(kind);
      const now = new Date().toISOString();

      // All submissions saved as 'pending' (mobile stored strictly in Admin-only privateContacts)
      const createdDonation = await addDoc(collection(db, 'donations'), {
        ownerId: firebaseUser.uid,
        kind,
        donorName: cleanName,
        address: cleanAddress,
        amount: numericAmount,
        paymentMethod: method,
        proofUrl,
        status: 'pending',
        receiptNumber,
        createdAt: now,
        updatedAt: now,
      });

      if (cleanMobile) {
        await savePrivateContact({
          ownerId: firebaseUser.uid,
          entityType: 'donation',
          entityId: createdDonation.id,
          mobile: cleanMobile,
        });
      }

      const kindLabelHi = kind === 'tithing' ? 'दशमांश' : 'दान';
      const kindLabelEn = kind === 'tithing' ? 'Dashvansh (Tithe)' : 'Dan (Donation)';
      const methodLabel = method === 'upi' ? 'UPI / QR' : 'Bank Transfer';
      const donationNotif: Record<string, unknown> = {
        title: `${lang === 'hi' ? `नया ${kindLabelHi}` : `New ${kindLabelEn}`}: ₹${numericAmount.toLocaleString('en-IN')} (${cleanName})`.slice(0, 160),
        message: `${receiptNumber} · ${methodLabel}`.slice(0, 1000),
        fullDetails: [
          `${lang === 'hi' ? 'दाता का नाम' : 'Donor'}: ${cleanName}`,
          `${lang === 'hi' ? 'प्रकार' : 'Type'}: ${lang === 'hi' ? kindLabelHi : kindLabelEn}`,
          `${lang === 'hi' ? 'राशि' : 'Amount'}: ₹${numericAmount.toLocaleString('en-IN')}`,
          `${lang === 'hi' ? 'माध्यम' : 'Method'}: ${methodLabel}`,
          `${lang === 'hi' ? 'रसीद क्रमांक' : 'Receipt #'}: ${receiptNumber}`,
          cleanAddress ? `${lang === 'hi' ? 'पता' : 'Address'}: ${cleanAddress}` : '',
        ]
          .filter(Boolean)
          .join('\n')
          .slice(0, 4000),
        metaPrimary: `₹${numericAmount.toLocaleString('en-IN')} · ${lang === 'hi' ? kindLabelHi : kindLabelEn}`.slice(0, 240),
        metaSecondary: `${receiptNumber} · ${methodLabel}`.slice(0, 300),
        category: 'donation',
        sourceType: 'donation',
        sourceId: createdDonation.id,
        targetUserId: 'admins',
        isPrivate: true,
        authorId: firebaseUser.uid,
        authorName: cleanName.slice(0, 120),
        readBy: [],
        dismissedBy: [],
        isDeleted: false,
        createdAt: now,
      };
      if (proofUrl) {
        donationNotif.attachmentUrl = proofUrl.slice(0, 600);
        donationNotif.attachmentName = `${receiptNumber}-proof`.slice(0, 200);
        if (proofFile?.type) donationNotif.attachmentType = proofFile.type.slice(0, 100);
      }
      await addDoc(collection(db, 'notifications'), donationNotif).catch(() => {});
      sendBackgroundPushEvent({
        kind: 'notification',
        audience: 'admins',
        excludeUid: firebaseUser.uid,
        title:
          lang === 'hi'
            ? `नया ${kind === 'tithing' ? 'दशमांश' : 'दान'} — ₹${numericAmount}`
            : `New ${kind === 'tithing' ? 'Tithing' : 'Donation'} — ₹${numericAmount}`,
        body: `${cleanName} · #${receiptNumber}`,
      });

      notify(
        lang === 'hi'
          ? `भुगतान दर्ज हुआ (रसीद #${receiptNumber})। एडमिन द्वारा भुगतान प्रमाण (स्क्रीनशॉट) सत्यापित होने के बाद आधिकारिक रसीद जनरेट होगी।`
          : `Submission recorded (Receipt #${receiptNumber}) as Pending. Official receipt will be generated after Admin approval.`,
        'success',
      );

      // Reset form fields
      setAmount('');
      setProofFile(null);
      setHistoryFilter(kind);
      await loadData();
    } catch (err) {
      console.error('Payment submission error:', err);
      const code = (err as { code?: string })?.code || '';
      const raw = err instanceof Error ? err.message : String(err);
      if (code === 'permission-denied' || raw.toLowerCase().includes('insufficient permissions')) {
        notify(
          lang === 'hi'
            ? 'दान/दशमांश दर्ज करने की अनुमति नहीं मिली। कृपया दोबारा लॉग इन करें।'
            : 'Permission denied. Please sign out and sign in again.',
          'error',
        );
      } else {
        notify(raw || (lang === 'hi' ? 'भुगतान विवरण सहेजने में त्रुटि हुई।' : 'Payment submission failed.'), 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  // Admin approval / rejection (via in-app modal for reject reason)
  const executeAdminStatus = async (item: Donation, nextStatus: 'successful' | 'rejected', rejectionNote = '') => {
    if (!isAdmin || !firebaseUser) return;
    if (item.status === 'successful' && !isSuperAdmin) {
      notify(
        lang === 'hi'
          ? 'सत्यापित दान को केवल सुपर एडमिन ही अस्वीकृत कर सकता है।'
          : 'Only Super Admin can unverify/reject an already verified donation.',
        'error',
      );
      return;
    }

    const cleanNote = rejectionNote.trim().slice(0, 500);
    const verifier = (profile?.fullName || firebaseUser.displayName || 'Admin').trim().slice(0, 120) || 'Admin';
    setActionBusy(true);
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
          ? `${item.receiptNumber} को सफलतापूर्वक ${nextStatus === 'successful' ? 'स्वीकृत' : 'अस्वीकृत'} किया गया।`
          : `Marked ${item.receiptNumber} as ${nextStatus === 'successful' ? 'Approved' : 'Rejected'}.`,
        'success',
      );
      setRejectTarget(null);
      setRejectReason('');
      await loadData();
    } catch (err) {
      console.error('Donation status update error:', err);
      notify(lang === 'hi' ? 'स्थिति अपडेट नहीं हो सकी।' : 'Could not update donation status.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAdminStatus = (item: Donation, nextStatus: 'successful' | 'rejected') => {
    if (!isAdmin || !firebaseUser) return;
    if (item.status === 'successful' && !isSuperAdmin) {
      notify(
        lang === 'hi'
          ? 'सत्यापित दान को केवल सुपर एडमिन ही अस्वीकृत कर सकता है।'
          : 'Only Super Admin can unverify/reject an already verified donation.',
        'error',
      );
      return;
    }
    if (nextStatus === 'rejected') {
      setRejectTarget(item);
      setRejectReason('');
      return;
    }
    void executeAdminStatus(item, 'successful');
  };

  const executeDeleteDonation = async (item: Donation) => {
    if (!isSuperAdmin) {
      notify(
        lang === 'hi'
          ? 'रसीद हटाने के लिए सुपर एडमिन अनुमति आवश्यक है।'
          : 'Super Admin permission required to delete receipt records.',
        'error',
      );
      return;
    }
    setActionBusy(true);
    try {
      await deleteDoc(doc(db, 'donations', item.id));
      void deletePrivateContact(isAdmin, 'donation', item.id);
      notify(lang === 'hi' ? 'रसीद सफलतापूर्वक हटा दी गई।' : 'Receipt deleted successfully.', 'success');
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      console.error('Donation delete error:', err);
      notify(lang === 'hi' ? 'रसीद नहीं हटाई जा सकी।' : 'Could not delete receipt.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteDonation = (item: Donation) => {
    if (!isSuperAdmin) {
      notify(
        lang === 'hi'
          ? 'रसीद हटाने के लिए सुपर एडमिन अनुमति आवश्यक है।'
          : 'Super Admin permission required to delete receipt records.',
        'error',
      );
      return;
    }
    setDeleteTarget(item);
  };

  const handleSaveBankSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !firebaseUser) {
      notify(
        lang === 'hi' ? 'बैंक विवरण बदलने के लिए एडमिन अनुमति आवश्यक है।' : 'Admin permission required to update bank details.',
        'error',
      );
      return;
    }

    const cleanAccountName = (bankDraft.accountName || '').trim().slice(0, 160);
    const cleanAccountHolderName = (bankDraft.accountHolderName || bankDraft.accountName || '').trim().slice(0, 160);
    const cleanBankName = (bankDraft.bankName || '').trim().slice(0, 160);
    const cleanAccountNumber = (bankDraft.accountNumber || '').trim().slice(0, 60);
    const cleanIfsc = (bankDraft.ifscCode || '').trim().toUpperCase().slice(0, 20);
    const cleanBranch = (bankDraft.branchName || '').trim().slice(0, 160);
    const cleanUpi = (bankDraft.upiId || '').trim().slice(0, 120);
    const cleanPaymentContactName = (bankDraft.paymentContactName || '').trim().slice(0, 120);
    const cleanPaymentMobile = (bankDraft.paymentMobile || '').trim().slice(0, 25);

    if (!cleanAccountName) {
      notify(
        lang === 'hi' ? 'कृपया खाता नाम लिखें।' : 'Please enter Account Name.',
        'error',
      );
      return;
    }

    setSavingBank(true);
    try {
      let qrImageUrl = (bankDraft.qrImageUrl || '').trim().slice(0, 600);
      if (qrUpload) {
        const up = await uploadFileToServer(qrUpload);
        qrImageUrl = String(up.url || '').slice(0, 600);
      }
      const now = new Date().toISOString();
      const payload: PaymentSetting = {
        accountName: cleanAccountName,
        accountHolderName: cleanAccountHolderName,
        bankName: cleanBankName,
        accountNumber: cleanAccountNumber,
        ifscCode: cleanIfsc,
        branchName: cleanBranch,
        upiId: cleanUpi,
        qrImageUrl,
        paymentContactName: cleanPaymentContactName,
        paymentMobile: cleanPaymentMobile,
        updatedBy: firebaseUser.uid.slice(0, 128),
        updatedAt: now,
      };
      await setDoc(doc(db, 'paymentSettings', 'default'), payload);
      setPaymentSetting(payload);
      setBankDraft(payload);
      setQrUpload(null);
      notify(
        lang === 'hi' ? 'बैंक और UPI विवरण सफलतापूर्वक सहेजे गए।' : 'Bank & UPI details saved successfully.',
        'success',
      );
    } catch (err) {
      console.error('Bank settings save error:', err);
      notify(
        lang === 'hi' ? 'बैंक और UPI विवरण सहेजे नहीं जा सके।' : 'Could not save payment settings.',
        'error',
      );
    } finally {
      setSavingBank(false);
    }
  };

  const canSeeAmount = (d: Donation) => isPastorOrAdmin || d.ownerId === firebaseUser?.uid;

  const churchDanList = donations.filter((d) => d.kind !== 'tithing');
  const churchTithingList = donations.filter((d) => d.kind === 'tithing');
  const churchDanVerifiedSum = churchDanList
    .filter((d) => d.status === 'successful')
    .reduce((sum, d) => sum + Number(d.amount || 0), 0);
  const churchTithingVerifiedSum = churchTithingList
    .filter((d) => d.status === 'successful')
    .reduce((sum, d) => sum + Number(d.amount || 0), 0);

  const myDonations = donations.filter((d) => d.ownerId === firebaseUser?.uid);
  const myDanList = myDonations.filter((d) => d.kind !== 'tithing');
  const myTithingList = myDonations.filter((d) => d.kind === 'tithing');
  const myDanVerifiedSum = myDanList
    .filter((d) => d.status === 'successful')
    .reduce((sum, d) => sum + Number(d.amount || 0), 0);
  const myTithingVerifiedSum = myTithingList
    .filter((d) => d.status === 'successful')
    .reduce((sum, d) => sum + Number(d.amount || 0), 0);

  const danVerifiedSum = isPastorOrAdmin ? churchDanVerifiedSum : myDanVerifiedSum;
  const tithingVerifiedSum = isPastorOrAdmin ? churchTithingVerifiedSum : myTithingVerifiedSum;
  const danPendingCount = (isPastorOrAdmin ? churchDanList : myDanList).filter((d) => d.status === 'pending').length;
  const tithingPendingCount = (isPastorOrAdmin ? churchTithingList : myTithingList).filter((d) => d.status === 'pending').length;

  const danList = churchDanList;
  const tithingList = churchTithingList;

  const filteredDonations = donations.filter((d) => {
    const itemKind = d.kind === 'tithing' ? 'tithing' : 'donation';
    if (historyFilter !== 'all' && itemKind !== historyFilter) return false;
    const q = historySearch.trim().toLowerCase();
    if (!q) return true;
    const allowedDetails = canSeeAmount(d);
    return (
      (d.donorName || '').toLowerCase().includes(q) ||
      (isAdmin && (d.mobile || '').toLowerCase().includes(q)) ||
      (allowedDetails && (
        (d.receiptNumber || '').toLowerCase().includes(q) ||
        (d.address || '').toLowerCase().includes(q)
      ))
    );
  });

  return (
    <div className="space-y-6">
      {/* Clean Simple Header & Tab Switcher */}
      <div className="space-y-3">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#181B20] dark:text-white">
            {lang === 'hi' ? 'दान एवं दशमांश' : 'Dan & Dashvansh'}
          </h1>
          <p className="text-sm text-[#5B6270] dark:text-slate-400 mt-1">
            {lang === 'hi'
              ? 'दान और दशमांश के लिए अलग अनुभाग, सुरक्षित सत्यापन और आधिकारिक रसीदें।'
              : 'Separate sections for Donations and Tithes with secure verification and official receipts.'}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-emerald-50/80 dark:bg-[#191C20] border border-emerald-200/80 dark:border-[#2A2E35] w-fit">
          <button
            type="button"
            onClick={() => switchKind('donation')}
            className={`keep-color px-4 py-2 text-xs font-bold rounded-lg cursor-pointer whitespace-nowrap transition-colors ${
              kind === 'donation'
                ? 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-sm'
                : 'bg-transparent text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60'
            }`}
          >
            {lang === 'hi' ? `दान · ${danList.length}` : `Donations · ${danList.length}`}
          </button>
          <button
            type="button"
            onClick={() => switchKind('tithing')}
            className={`keep-color px-4 py-2 text-xs font-bold rounded-lg cursor-pointer whitespace-nowrap transition-colors ${
              kind === 'tithing'
                ? 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-sm'
                : 'bg-transparent text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60'
            }`}
          >
            {lang === 'hi' ? `दशमांश · ${tithingList.length}` : `Tithes · ${tithingList.length}`}
          </button>
        </div>
      </div>

      {adminReadLimited && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          {lang === 'hi'
            ? 'सभी सदस्यों की रसीदें देखने के लिए अपने सत्यापित एडमिन Google खाते से दोबारा लॉग इन करें।'
            : 'Sign in with your verified Admin Google account to view member receipts.'}
        </div>
      )}

      {/* Simple Main Section: Clean Form + Large QR / Bank Details */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Left: Simple Stacked Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-6 rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-3.5 shadow-xs"
        >
          <h2 className="text-base font-semibold text-[#181B20] dark:text-white pb-1">
            {kind === 'tithing'
              ? lang === 'hi' ? 'दशमांश जमा करें' : 'Submit Dashvansh'
              : lang === 'hi' ? 'दान जमा करें' : 'Submit Dan'}
          </h2>

          <input
            required
            maxLength={120}
            value={donorName}
            onChange={(e) => setDonorName(e.target.value)}
            placeholder={lang === 'hi' ? 'पूरा नाम *' : 'Full Name *'}
            className="w-full h-12 px-4 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm text-[#181B20] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
          />

          <div className="space-y-1">
            <input
              required
              type="tel"
              maxLength={25}
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              placeholder={lang === 'hi' ? 'मोबाइल नंबर *' : 'Mobile Number *'}
              className="w-full h-12 px-4 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm text-[#181B20] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
            />
            <p className="text-[11px] text-[#78808E] px-1">
              {lang === 'hi'
                ? '🔒 मोबाइल नंबर केवल एडमिन को दिखेगा (अन्य सभी के लिए गोपनीय)'
                : '🔒 Mobile number is visible only to Admin (hidden from everyone else)'}
            </p>
          </div>

          <input
            maxLength={300}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder={lang === 'hi' ? 'पता' : 'Address'}
            className="w-full h-12 px-4 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm text-[#181B20] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
          />

          <input
            required
            type="number"
            min={1}
            max={100000000}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={lang === 'hi' ? 'राशि (₹) *' : 'Amount (₹) *'}
            className="w-full h-12 px-4 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm font-mono text-[#181B20] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
          />

          <select
            value={method}
            onChange={(e) => setMethod(e.target.value as 'upi' | 'bank_transfer')}
            aria-label={lang === 'hi' ? 'भुगतान माध्यम चुनें' : 'Select payment method'}
            className="w-full h-12 px-4 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm text-[#181B20] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F] cursor-pointer"
          >
            <option value="upi">{lang === 'hi' ? 'UPI / QR पेमेंट' : 'UPI / QR Payment'}</option>
            <option value="bank_transfer">{lang === 'hi' ? 'बैंक ट्रांसफर (NEFT / IMPS / RTGS)' : 'Bank Transfer (NEFT / IMPS / RTGS)'}</option>
          </select>

          {/* Compact Proof Upload */}
          {!proofFile ? (
            <label className="w-full h-12 px-4 rounded-xl border border-dashed border-[#D9D3C7] dark:border-[#2E343C] bg-[#FAF9F6] dark:bg-[#121417] flex items-center gap-2.5 text-sm text-[#181B20] dark:text-white cursor-pointer hover:border-[#1E3A5F] transition-colors">
              <Upload className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F] shrink-0" />
              <span className="truncate">
                {lang === 'hi' ? 'भुगतान प्रमाण अपलोड करें *' : 'Upload Payment Proof *'}
              </span>
              <input
                type="file"
                accept="image/*,application/pdf"
                className="hidden"
                onChange={(e) => setProofFile(e.target.files?.[0] || null)}
              />
            </label>
          ) : (
            <div className="p-2.5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {proofPreviewUrl && proofFile.type.startsWith('image/') ? (
                  <img
                    src={proofPreviewUrl}
                    alt="Proof Thumbnail"
                    onClick={() =>
                      setPreviewAsset({
                        url: proofPreviewUrl,
                        name: proofFile.name,
                        mimeType: proofFile.type,
                        kind: 'image',
                      })
                    }
                    className="w-11 h-11 rounded-lg object-cover bg-white shrink-0 border cursor-pointer hover:ring-2 hover:ring-[#1E3A5F]"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      proofPreviewUrl &&
                      setPreviewAsset({
                        url: proofPreviewUrl,
                        name: proofFile.name,
                        mimeType: proofFile.type,
                        kind: inferMediaKind(proofFile.type, proofFile.name, proofPreviewUrl),
                      })
                    }
                    className="w-11 h-11 rounded-lg bg-emerald-100 dark:bg-emerald-900 flex flex-col items-center justify-center shrink-0 cursor-pointer"
                    title={lang === 'hi' ? 'प्रीव्यू देखें' : 'Preview'}
                  >
                    {proofFile.type === 'application/pdf' || /\.pdf$/i.test(proofFile.name) ? (
                      <>
                        <FileText className="w-4 h-4 text-emerald-700 dark:text-emerald-300" />
                        <span className="text-[8px] font-bold text-emerald-800 dark:text-emerald-200">PDF</span>
                      </>
                    ) : (
                      <ImageIcon className="w-5 h-5 text-emerald-700 dark:text-emerald-300" />
                    )}
                  </button>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate text-[#181B20] dark:text-white">{proofFile.name}</div>
                  <div className="text-[11px] text-[#78808E]">{(proofFile.size / 1024).toFixed(1)} KB</div>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditingFileTarget('proof')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                  title={lang === 'hi' ? 'फ़ाइल एडिट करें' : 'Edit file'}
                >
                  <Sparkles className="w-3 h-3" />
                  <span>{lang === 'hi' ? 'एडिट' : 'Edit'}</span>
                </button>
                {proofPreviewUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewAsset({
                        url: proofPreviewUrl,
                        name: proofFile.name,
                        mimeType: proofFile.type,
                        kind: inferMediaKind(proofFile.type, proofFile.name, proofPreviewUrl),
                      })
                    }
                    className="p-1.5 rounded-lg text-[#1E3A5F] dark:text-[#C59D5F] hover:bg-white/70 dark:hover:bg-slate-800 cursor-pointer"
                    title={lang === 'hi' ? 'पूर्वावलोकन' : 'Preview'}
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setProofFile(null)}
                  className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                  title={lang === 'hi' ? 'हटाएं' : 'Remove'}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-12 rounded-xl bg-[#1E3A5F] text-white text-sm font-semibold hover:bg-[#142944] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-colors mt-1"
          >
            {submitting
              ? lang === 'hi' ? 'जमा किया जा रहा है...' : 'Submitting...'
              : kind === 'tithing'
              ? lang === 'hi' ? 'दशमांश जमा करें' : 'Submit Tithe'
              : lang === 'hi' ? 'दान जमा करें' : 'Submit Donation'}
          </button>

          <p className="text-[11px] text-[#78808E] text-center pt-0.5">
            {lang === 'hi'
              ? 'रसीद एडमिन द्वारा सत्यापन के बाद जनरेट होगी।'
              : 'Receipt is generated after Admin approval.'}
          </p>
        </form>

        {/* Right: Large Prominent QR Code or Simple Bank Details */}
        <div className="lg:col-span-6 space-y-4">
          {method === 'upi' && (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 flex flex-col items-center space-y-4 shadow-xs">
              <div className="w-full flex items-center justify-between">
                <h2 className="text-base font-semibold flex items-center gap-2 text-[#181B20] dark:text-white">
                  <QrCode className="w-5 h-5 text-[#1E3A5F] dark:text-[#C59D5F]" />
                  {lang === 'hi' ? 'QR कोड स्कैन करें' : 'Scan QR Code'}
                </h2>
                <span className="text-xs text-[#78808E] truncate max-w-[45%]">{payeeName}</span>
              </div>

              {/* BIG Crisp QR Area */}
              <div className="w-full flex items-center justify-center p-4 sm:p-6 rounded-2xl bg-white border border-[#E7E1D7] shadow-inner">
                {activeQrSrc ? (
                  <img
                    src={activeQrSrc}
                    alt="Church Donation QR"
                    referrerPolicy="no-referrer"
                    onError={() => {
                      if (hasSavedQr) setQrImgFailed(true);
                    }}
                    onClick={() =>
                      setPreviewAsset({
                        url: activeQrSrc,
                        name: `${payeeName} QR`,
                        kind: 'image',
                      })
                    }
                    className="w-full max-w-[320px] sm:max-w-[360px] aspect-square object-contain cursor-pointer"
                  />
                ) : (
                  <div className="w-full max-w-[320px] aspect-square flex items-center justify-center text-sm text-[#78808E]">
                    QR Code
                  </div>
                )}
              </div>

              {/* Simple UPI ID + Copy */}
              <div className="w-full p-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2A2E35] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-[#78808E]">UPI ID</div>
                  <div className="font-mono font-semibold text-sm text-[#1E3A5F] dark:text-[#C59D5F] truncate">
                    {payeeUpi}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyToClipboard(payeeUpi, 'upi')}
                  className="px-3.5 py-2 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 hover:border-[#1E3A5F]"
                >
                  {copiedKey === 'upi' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'upi' ? (lang === 'hi' ? 'कॉपी हुआ' : 'Copied') : (lang === 'hi' ? 'कॉपी करें' : 'Copy')}</span>
                </button>
              </div>

              {/* Mobile Number Payment Section right near QR Code */}
              <div className="w-full p-3.5 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#C59D5F]/40 dark:border-[#C59D5F]/30 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#1E3A5F] dark:text-[#C59D5F]">
                  <Phone className="w-3.5 h-3.5 shrink-0" />
                  <span>{lang === 'hi' ? 'मो. नं. पर पेमेंट करें' : 'Pay on Mobile Number'}</span>
                </div>
                {paymentSetting.paymentMobile || paymentSetting.paymentContactName ? (
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      {paymentSetting.paymentContactName && (
                        <div className="text-xs font-semibold text-[#181B20] dark:text-white truncate">
                          {paymentSetting.paymentContactName}
                        </div>
                      )}
                      {paymentSetting.paymentMobile ? (
                        <div className="font-mono font-bold text-sm text-[#1E3A5F] dark:text-[#C59D5F] truncate">
                          {paymentSetting.paymentMobile}
                        </div>
                      ) : (
                        <div className="text-[11px] text-[#78808E]">
                          {lang === 'hi' ? 'मोबाइल नंबर जल्द जोड़ा जाएगा' : 'Mobile number not added yet'}
                        </div>
                      )}
                    </div>
                    {paymentSetting.paymentMobile && (
                      <button
                        type="button"
                        onClick={() => copyToClipboard(paymentSetting.paymentMobile || '', 'payMobile')}
                        className="px-3.5 py-2 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 hover:border-[#1E3A5F]"
                      >
                        {copiedKey === 'payMobile' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {copiedKey === 'payMobile'
                            ? lang === 'hi' ? 'कॉपी हुआ' : 'Copied'
                            : lang === 'hi' ? 'कॉपी करें' : 'Copy'}
                        </span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="text-[11px] text-[#78808E]">
                    {isAdmin
                      ? lang === 'hi'
                        ? 'नीचे एडमिन सेटिंग्स में पेमेंट हेतु नाम और मोबाइल नंबर जोड़ें।'
                        : 'Add payment contact name and mobile number in the Admin section below.'
                      : lang === 'hi'
                        ? 'चर्च एडमिन द्वारा पेमेंट मोबाइल नंबर जल्द ही जोड़ा जाएगा।'
                        : 'Church payment mobile number will be updated soon by Admin.'}
                  </div>
                )}
              </div>

              {activeQrSrc && (
                <button
                  type="button"
                  onClick={handleDownloadQr}
                  className="w-full h-11 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-[#FAF9F6] dark:bg-[#121417] text-xs font-semibold text-[#1E3A5F] dark:text-[#C59D5F] inline-flex items-center justify-center gap-2 hover:border-[#1E3A5F] cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>{lang === 'hi' ? 'QR डाउनलोड करें' : 'Download QR'}</span>
                </button>
              )}
            </div>
          )}

          {method === 'bank_transfer' && (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-3 shadow-xs">
              <h2 className="text-base font-semibold flex items-center gap-2 text-[#181B20] dark:text-white pb-1">
                <Building className="w-5 h-5 text-[#1E3A5F] dark:text-[#C59D5F]" />
                {lang === 'hi' ? 'बैंक ट्रांसफर विवरण' : 'Bank Transfer Details'}
              </h2>

              <div className="p-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2A2E35] flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] text-[#78808E]">{lang === 'hi' ? 'खाता धारक नाम' : 'Account Holder Name'}</div>
                  <div className="font-semibold text-sm text-[#181B20] dark:text-white">
                    {paymentSetting.accountHolderName || paymentSetting.accountName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyToClipboard(paymentSetting.accountHolderName || paymentSetting.accountName, 'accName')}
                  className="p-2 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] cursor-pointer shrink-0"
                  title="Copy"
                >
                  {copiedKey === 'accName' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2A2E35]">
                  <div className="text-[11px] text-[#78808E]">{lang === 'hi' ? 'बैंक का नाम' : 'Bank Name'}</div>
                  <div className="font-semibold text-xs text-[#181B20] dark:text-white mt-0.5">
                    {paymentSetting.bankName || 'State Bank of India'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2A2E35]">
                  <div className="text-[11px] text-[#78808E]">{lang === 'hi' ? 'शाखा' : 'Branch'}</div>
                  <div className="font-semibold text-xs text-[#181B20] dark:text-white mt-0.5">
                    {paymentSetting.branchName || 'Semariya Branch'}
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2A2E35] flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] text-[#78808E]">{lang === 'hi' ? 'खाता संख्या' : 'Account Number'}</div>
                  <div className="font-mono font-bold text-sm text-[#1E3A5F] dark:text-[#C59D5F]">
                    {paymentSetting.accountNumber || 'Configure in Admin'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyToClipboard(paymentSetting.accountNumber, 'accNum')}
                  className="p-2 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] cursor-pointer shrink-0"
                  title="Copy"
                >
                  {copiedKey === 'accNum' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>

              <div className="p-3 rounded-xl bg-[#FAF9F6] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2A2E35] flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] text-[#78808E]">IFSC कोड</div>
                  <div className="font-mono font-bold text-sm text-[#1E3A5F] dark:text-[#C59D5F]">
                    {paymentSetting.ifscCode || 'SBIN0000000'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyToClipboard(paymentSetting.ifscCode, 'ifsc')}
                  className="p-2 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] cursor-pointer shrink-0"
                  title="Copy"
                >
                  {copiedKey === 'ifsc' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          )}

          {/* Admin Payment Settings Edit Form (Visible only to Admin) */}
          {isAdmin && (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#1E3A5F] dark:text-[#C59D5F] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  {lang === 'hi' ? 'एडमिन: बैंक, UPI एवं QR प्रबंधित करें' : 'Admin: Manage Bank, UPI & QR'}
                </h3>
              </div>

              <form onSubmit={handleSaveBankSettings} className="space-y-2.5">
                <div className="grid sm:grid-cols-2 gap-2">
                  <input
                    required
                    maxLength={160}
                    value={bankDraft.accountName}
                    onChange={(e) => setBankDraft({ ...bankDraft, accountName: e.target.value })}
                    placeholder={lang === 'hi' ? 'खाता नाम *' : 'Account Name *'}
                    className="h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                  />
                  <input
                    maxLength={160}
                    value={bankDraft.accountHolderName || ''}
                    onChange={(e) => setBankDraft({ ...bankDraft, accountHolderName: e.target.value })}
                    placeholder={lang === 'hi' ? 'खाता धारक नाम' : 'Beneficiary Name'}
                    className="h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                  />
                  <input
                    maxLength={160}
                    value={bankDraft.bankName}
                    onChange={(e) => setBankDraft({ ...bankDraft, bankName: e.target.value })}
                    placeholder={lang === 'hi' ? 'बैंक का नाम' : 'Bank Name'}
                    className="h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                  />
                  <input
                    maxLength={160}
                    value={bankDraft.branchName || ''}
                    onChange={(e) => setBankDraft({ ...bankDraft, branchName: e.target.value })}
                    placeholder={lang === 'hi' ? 'शाखा का नाम' : 'Branch Name'}
                    className="h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                  />
                  <input
                    maxLength={60}
                    value={bankDraft.accountNumber}
                    onChange={(e) => setBankDraft({ ...bankDraft, accountNumber: e.target.value })}
                    placeholder={lang === 'hi' ? 'खाता संख्या' : 'Account Number'}
                    className="h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-mono"
                  />
                  <input
                    maxLength={20}
                    value={bankDraft.ifscCode}
                    onChange={(e) => setBankDraft({ ...bankDraft, ifscCode: e.target.value.toUpperCase() })}
                    placeholder="IFSC Code"
                    className="h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-mono"
                  />
                  <input
                    maxLength={120}
                    value={bankDraft.upiId}
                    onChange={(e) => setBankDraft({ ...bankDraft, upiId: e.target.value })}
                    placeholder="UPI ID (e.g. semariyachurch@upi)"
                    className="h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-mono"
                  />
                  <label className="h-9 px-3 rounded-lg border border-dashed border-[#1E3A5F] text-xs flex items-center gap-1.5 cursor-pointer truncate bg-[#F8F9FA] dark:bg-[#121417]">
                    <Upload className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {qrUpload ? qrUpload.name : lang === 'hi' ? 'बैंक QR फोटो अपलोड करें' : 'Upload Bank QR Photo'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => setQrUpload(e.target.files?.[0] || null)}
                    />
                  </label>
                  <input
                    maxLength={120}
                    value={bankDraft.paymentContactName || ''}
                    onChange={(e) => setBankDraft({ ...bankDraft, paymentContactName: e.target.value })}
                    placeholder={lang === 'hi' ? 'पेमेंट प्राप्तकर्ता का नाम (QR के पास)' : 'Payment Contact Name (Near QR)'}
                    className="h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                  />
                  <input
                    type="tel"
                    maxLength={25}
                    value={bankDraft.paymentMobile || ''}
                    onChange={(e) => setBankDraft({ ...bankDraft, paymentMobile: e.target.value })}
                    placeholder={lang === 'hi' ? 'पेमेंट मोबाइल नंबर (मो. नं. पर पेमेंट करें)' : 'Payment Mobile No. (Pay on Mobile)'}
                    className="h-9 px-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-mono"
                  />
                </div>

                {(qrDraftPreviewUrl || bankDraft.qrImageUrl) && (
                  <div className="flex items-center gap-3 p-2 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#EFECE6] dark:border-[#262B32]">
                    {qrDraftPreviewUrl ? (
                      <img
                        src={qrDraftPreviewUrl}
                        alt="QR Preview"
                        onClick={() =>
                          setPreviewAsset({
                            url: qrDraftPreviewUrl,
                            name: qrUpload?.name || 'QR Preview',
                            kind: 'image',
                          })
                        }
                        className="w-12 h-12 rounded object-contain bg-white border cursor-pointer"
                      />
                    ) : bankDraft.qrImageUrl && isSafeUrl(bankDraft.qrImageUrl) ? (
                      <MediaImage
                        url={bankDraft.qrImageUrl}
                        alt="QR Preview"
                        thumbnailOnly
                        onClick={() =>
                          setPreviewAsset({
                            url: bankDraft.qrImageUrl!,
                            name: 'Saved QR',
                            kind: 'image',
                          })
                        }
                        className="w-12 h-12 rounded object-contain bg-white border cursor-pointer"
                      />
                    ) : null}
                    <div className="flex-1 min-w-0 text-[11px] text-[#5B6270] dark:text-slate-400 truncate">
                      {qrUpload
                        ? lang === 'hi' ? `अपलोड के लिए तैयार: ${qrUpload.name}` : `Ready: ${qrUpload.name}`
                        : lang === 'hi' ? 'सहेजा गया QR फोटो सक्रिय है।' : 'Saved QR is active.'}
                    </div>
                    {qrUpload && (
                      <button
                        type="button"
                        onClick={() => setEditingFileTarget('qr')}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>{lang === 'hi' ? 'एडिट' : 'Edit'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setQrUpload(null);
                        setBankDraft({ ...bankDraft, qrImageUrl: '' });
                      }}
                      className="text-[11px] text-red-700 hover:underline cursor-pointer shrink-0"
                    >
                      {lang === 'hi' ? 'QR हटाएं' : 'Remove QR'}
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={savingBank}
                  className="px-4 py-2 rounded-lg bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
                >
                  {savingBank
                    ? lang === 'hi' ? 'सहेजा जा रहा है...' : 'Saving...'
                    : lang === 'hi' ? 'बैंक एवं UPI विवरण सहेजें' : 'Save Payment Details'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Separate Dan vs Dashvansh Totals Cards */}
      <div className="grid sm:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => switchKind('donation')}
          className={`keep-color text-left rounded-2xl border p-5 transition-colors cursor-pointer ${
            historyFilter === 'donation'
              ? 'bg-emerald-50/90 dark:bg-emerald-950/60 border-2 border-emerald-600 dark:border-emerald-500 ring-2 ring-emerald-500/20'
              : 'bg-white dark:bg-[#191C20] border-[#E7E1D7] dark:border-[#2A2E35] hover:border-emerald-300'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-[#78808E]">
            <span className={`font-semibold flex items-center gap-1.5 ${historyFilter === 'donation' ? 'text-emerald-700 dark:text-emerald-400' : 'text-[#1E3A5F] dark:text-[#C59D5F]'}`}>
              <HandCoins className="w-4 h-4" />
              {isPastorOrAdmin
                ? lang === 'hi' ? 'चर्च कुल दान' : 'Church Donations Total'
                : lang === 'hi' ? 'मेरा कुल दान' : 'My Donations Total'}
            </span>
            <span>{isPastorOrAdmin ? churchDanList.length : myDanList.length} {lang === 'hi' ? 'प्रविष्टियां' : 'entries'}</span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#181B20] dark:text-white">
              ₹ {danVerifiedSum.toLocaleString('en-IN')}
            </span>
            {danPendingCount > 0 && (
              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                {danPendingCount} {lang === 'hi' ? 'सत्यापन लंबित' : 'pending verification'}
              </span>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => switchKind('tithing')}
          className={`keep-color text-left rounded-2xl border p-5 transition-colors cursor-pointer ${
            historyFilter === 'tithing'
              ? 'bg-emerald-50/90 dark:bg-emerald-950/60 border-2 border-emerald-600 dark:border-emerald-500 ring-2 ring-emerald-500/20'
              : 'bg-white dark:bg-[#191C20] border-[#E7E1D7] dark:border-[#2A2E35] hover:border-emerald-300'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-[#78808E]">
            <span className={`font-semibold flex items-center gap-1.5 ${historyFilter === 'tithing' ? 'text-emerald-700 dark:text-emerald-400' : 'text-[#1E3A5F] dark:text-[#C59D5F]'}`}>
              <HandCoins className="w-4 h-4" />
              {isPastorOrAdmin
                ? lang === 'hi' ? 'चर्च कुल दशमांश' : 'Church Tithes Total'
                : lang === 'hi' ? 'मेरा कुल दशमांश' : 'My Tithes Total'}
            </span>
            <span>{isPastorOrAdmin ? churchTithingList.length : myTithingList.length} {lang === 'hi' ? 'प्रविष्टियां' : 'entries'}</span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#181B20] dark:text-white">
              ₹ {tithingVerifiedSum.toLocaleString('en-IN')}
            </span>
            {tithingPendingCount > 0 && (
              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                {tithingPendingCount} {lang === 'hi' ? 'सत्यापन लंबित' : 'pending verification'}
              </span>
            )}
          </div>
        </button>
      </div>

      {/* Receipts & Ledger Table */}
      <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] overflow-hidden shadow-xs">
        <div className="p-5 border-b border-[#EFECE6] dark:border-[#262B32] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">
              {historyFilter === 'tithing'
                ? lang === 'hi' ? 'दशमांश रसीदें एवं इतिहास' : 'Dashvansh Receipts & History'
                : historyFilter === 'donation'
                ? lang === 'hi' ? 'दान रसीदें एवं इतिहास' : 'Dan Receipts & History'
                : lang === 'hi' ? 'सभी दान एवं दशमांश रसीदें' : 'All Dan & Dashvansh Receipts'}
            </h2>
            <p className="text-xs text-[#78808E] mt-0.5 tabular-nums">
              {filteredDonations.length} {lang === 'hi' ? 'प्रविष्टियां' : 'entries'} · {lang === 'hi' ? 'रसीद केवल स्वीकृत होने के बाद उपलब्ध होती है' : 'Receipts unlocked after Admin approval'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-auto">
              <Search className="w-3.5 h-3.5 text-[#78808E] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder={lang === 'hi' ? 'रसीद # या नाम खोजें...' : 'Search receipt # or name...'}
                className="h-9 pl-8 pr-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs w-full sm:w-56"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-emerald-50/80 dark:bg-[#121417] border border-emerald-200/80 dark:border-[#2A2E35] max-w-full">
              {([
                { id: 'donation', label: lang === 'hi' ? `दान (${danList.length})` : `Dan (${danList.length})` },
                { id: 'tithing', label: lang === 'hi' ? `दशमांश (${tithingList.length})` : `Dashvansh (${tithingList.length})` },
                { id: 'all', label: lang === 'hi' ? `सभी (${donations.length})` : `All (${donations.length})` },
              ] as const).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    if (tab.id === 'donation' || tab.id === 'tithing') {
                      switchKind(tab.id);
                    } else {
                      setHistoryFilter('all');
                    }
                  }}
                  className={`keep-color px-2.5 py-1 text-[11px] font-bold rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                    historyFilter === tab.id
                      ? 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                      : 'bg-transparent text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={loadData}
              disabled={loadingDonations}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingDonations ? 'animate-spin' : ''}`} />
              {lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-[#78808E] border-b border-[#EFECE6] dark:border-[#262B32]">
                <th className="py-3 px-4">{lang === 'hi' ? 'रसीद संख्या' : 'Receipt #'}</th>
                <th className="py-3 px-4">{lang === 'hi' ? 'दाता एवं संपर्क' : 'Donor & Details'}</th>
                <th className="py-3 px-4">{lang === 'hi' ? 'माध्यम एवं प्रमाण' : 'Method & Proof'}</th>
                <th className="py-3 px-4 text-right">{lang === 'hi' ? 'राशि' : 'Amount'}</th>
                <th className="py-3 px-4">{lang === 'hi' ? 'स्थिति' : 'Status'}</th>
                <th className="py-3 px-4">{lang === 'hi' ? 'तारीख' : 'Date'}</th>
                <th className="py-3 px-4 text-right">{lang === 'hi' ? 'रसीद एवं कार्रवाई' : 'Receipt & Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE6] dark:divide-[#262B32]">
              {loadingDonations ? (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-xs text-[#78808E]">
                    {lang === 'hi' ? 'प्रविष्टियां लोड हो रही हैं...' : 'Loading records...'}
                  </td>
                </tr>
              ) : filteredDonations.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-xs text-[#78808E]">
                    {lang === 'hi' ? 'इस श्रेणी में अभी कोई रिकॉर्ड नहीं है।' : 'No records found.'}
                  </td>
                </tr>
              ) : (
                filteredDonations.map((d) => {
                  const isApproved = d.status === 'successful';
                  const allowedDetails = canSeeAmount(d);
                  const donorAvatar = resolveOwnerAvatar(
                    d.ownerId,
                    ownerAvatarMap,
                    firebaseUser?.uid,
                    profile?.avatarUrl,
                  );
                  const methodLabel =
                    d.paymentMethod === 'bank_transfer'
                      ? 'Bank Transfer'
                      : d.paymentMethod === 'razorpay'
                      ? 'Razorpay'
                      : 'UPI / QR';
                  return (
                    <tr key={d.id} className="hover:bg-slate-50/50 dark:hover:bg-[#15181C]/50 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-mono text-xs font-semibold">
                          {allowedDetails ? d.receiptNumber : '••••••'}
                        </div>
                        <div className="text-[10px] font-medium text-[#1E3A5F] dark:text-[#C59D5F]">
                          {d.kind === 'tithing'
                            ? lang === 'hi' ? 'दशमांश' : 'Dashvansh'
                            : lang === 'hi' ? 'दान' : 'Dan'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar
                            name={d.donorName}
                            avatarUrl={donorAvatar}
                            size="sm"
                            onClick={
                              donorAvatar
                                ? () =>
                                    setPreviewAsset({
                                      url: donorAvatar,
                                      name: `${d.donorName} DP`,
                                      kind: 'image',
                                    })
                                : undefined
                            }
                            title={
                              donorAvatar
                                ? lang === 'hi' ? 'प्रोफ़ाइल फोटो देखें' : 'Preview DP'
                                : undefined
                            }
                          />
                          <div className="min-w-0">
                            <div className="font-medium text-xs truncate">{d.donorName}</div>
                            {isAdmin && d.mobile && <div className="text-[11px] font-mono text-[#78808E]">{d.mobile}</div>}
                            {allowedDetails && d.address && <div className="text-[11px] text-[#78808E] truncate max-w-[160px]">{d.address}</div>}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-xs font-semibold uppercase text-[#1E3A5F] dark:text-[#C59D5F]">
                          {methodLabel}
                        </div>
                        {allowedDetails && d.proofUrl && isSafeUrl(d.proofUrl) && (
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
                              {isAdmin && (
                                <MediaDownloadButton
                                  url={d.proofUrl}
                                  filename={`${d.receiptNumber}-proof`}
                                  label={lang === 'hi' ? 'डाउनलोड' : 'Download'}
                                  className="inline-flex items-center gap-1 text-[10px] text-[#78808E] hover:text-[#1E3A5F]"
                                />
                              )}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                        {allowedDetails ? `₹ ${Number(d.amount || 0).toLocaleString('en-IN')}` : '₹ •••••'}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] ${
                            isApproved
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                              : d.status === 'rejected' || d.status === 'failed'
                              ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-800'
                              : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          {isApproved
                            ? lang === 'hi' ? 'स्वीकृत' : 'Approved'
                            : d.status === 'rejected'
                            ? lang === 'hi' ? 'अस्वीकृत' : 'Rejected'
                            : d.status === 'failed'
                            ? lang === 'hi' ? 'विफल' : 'Failed'
                            : lang === 'hi' ? 'लंबित' : 'Pending'}
                        </span>
                        {allowedDetails && d.verifiedBy && (
                          <div className="text-[10px] text-[#78808E] font-normal mt-0.5">
                            {d.verifiedBy}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#78808E]">{formatDate(d.createdAt)}</td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          {allowedDetails ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setPreviewDonation(d)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A5F] dark:text-[#C59D5F] hover:underline cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                {isApproved
                                  ? lang === 'hi' ? 'रसीद देखें' : 'View Receipt'
                                  : lang === 'hi' ? 'स्थिति देखें' : 'View Status'}
                              </button>

                              {isApproved ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const ok = downloadOfficialReceiptPng(d, lang, { includeMobile: isAdmin });
                                    if (ok) {
                                      notify(
                                        lang === 'hi'
                                          ? `रसीद #${d.receiptNumber} डाउनलोड हो गई!`
                                          : `Receipt #${d.receiptNumber} downloaded!`,
                                        'success',
                                      );
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-medium cursor-pointer"
                                  title={lang === 'hi' ? 'आधिकारिक रसीद डाउनलोड करें' : 'Download Official Receipt'}
                                >
                                  <Download className="w-3 h-3" />
                                  <span>{lang === 'hi' ? 'डाउनलोड' : 'Download'}</span>
                                </button>
                              ) : (
                                <span
                                  className="text-[#B0B7C3] dark:text-slate-600 p-1 cursor-not-allowed"
                                  title={lang === 'hi' ? 'रसीद केवल एडमिन सत्यापन के बाद डाउनलोड होगी' : 'Receipt downloadable after Admin approval'}
                                >
                                  <Lock className="w-3.5 h-3.5" />
                                </span>
                              )}
                            </>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 text-[11px] text-[#78808E] dark:text-slate-500"
                              title={lang === 'hi' ? 'गोपनीय रिकॉर्ड' : 'Private record'}
                            >
                              <Lock className="w-3 h-3" />
                              {lang === 'hi' ? 'गोपनीय' : 'Private'}
                            </span>
                          )}

                          {/* Admin Verification Actions: Approve or Reject */}
                          {isAdmin && d.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleAdminStatus(d, 'successful')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-medium cursor-pointer"
                                title={lang === 'hi' ? 'सत्यापित एवं स्वीकृत करें' : 'Verify & Approve'}
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{lang === 'hi' ? 'स्वीकृत' : 'Approve'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAdminStatus(d, 'rejected')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-red-700 hover:bg-red-800 text-white text-[11px] font-medium cursor-pointer"
                                title={lang === 'hi' ? 'अस्वीकृत करें' : 'Reject'}
                              >
                                <XCircle className="w-3 h-3" />
                                <span>{lang === 'hi' ? 'अस्वीकृत' : 'Reject'}</span>
                              </button>
                            </>
                          )}

                          {/* Super Admin Protection: Only Super Admin can unverify or delete */}
                          {isSuperAdmin && d.status === 'successful' && (
                            <button
                              type="button"
                              onClick={() => handleAdminStatus(d, 'rejected')}
                              className="text-amber-700 hover:text-amber-900 cursor-pointer p-1"
                              title={lang === 'hi' ? 'स्वीकृत रसीद को अस्वीकृत करें (केवल सुपर एडमिन)' : 'Unverify / Reject (Super Admin)'}
                            >
                              <XCircle className="w-4 h-4" />
                            </button>
                          )}
                          {isSuperAdmin && (d.status === 'rejected' || d.status === 'successful' || d.status === 'failed') && (
                            <button
                              type="button"
                              onClick={() => handleDeleteDonation(d)}
                              className="text-red-700 hover:text-red-900 cursor-pointer p-1"
                              title={lang === 'hi' ? 'स्थायी रूप से हटाएं (केवल सुपर एडमिन)' : 'Permanently Delete'}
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

      <ReceiptModal
        donation={previewDonation}
        lang={lang}
        onClose={() => setPreviewDonation(null)}
      />

      <MediaPreviewModal
        asset={previewAsset}
        lang={lang}
        onClose={() => setPreviewAsset(null)}
      />

      {/* In-app Reject Reason Modal */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-[85] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !actionBusy && setRejectTarget(null)}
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
                disabled={actionBusy}
                onClick={() => setRejectTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => executeAdminStatus(rejectTarget, 'rejected', rejectReason)}
                className="px-4 py-2 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {actionBusy
                  ? lang === 'hi' ? 'प्रक्रिया...' : 'Saving...'
                  : lang === 'hi' ? 'अस्वीकृत करें' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-app Super Admin Delete Confirm Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-[85] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !actionBusy && setDeleteTarget(null)}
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
                disabled={actionBusy}
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => executeDeleteDonation(deleteTarget)}
                className="px-4 py-2 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {actionBusy
                  ? lang === 'hi' ? 'हटाया जा रहा है...' : 'Deleting...'
                  : lang === 'hi' ? 'स्थायी हटाएं' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingFileTarget && (
        <MediaEditorModal
          file={editingFileTarget === 'proof' ? proofFile : qrUpload}
          lang={lang}
          onClose={() => setEditingFileTarget(null)}
          onSave={(edited) => {
            if (editingFileTarget === 'proof') setProofFile(edited);
            else if (editingFileTarget === 'qr') setQrUpload(edited);
            setEditingFileTarget(null);
          }}
        />
      )}
    </div>
  );
};
