import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import {
  Ban,
  Calendar,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Shield,
  ShieldCheck,
  UserCheck,
  Video,
  X,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { getPresenceInfo } from '../lib/presence';
import { ROLE_LABELS, formatDate } from '../lib/utils';
import { useApp } from './AppContext';
import { UserAvatar } from './UserAvatar';
import { MediaPreviewModal, type PreviewAsset } from './MediaPreview';
import type { PublicProfile, UserAccount } from '../types/models';

interface MemberProfileModalProps {
  targetUid: string | null;
  initialProfile?: PublicProfile | null;
  onClose: () => void;
  onStartChat?: (profile: PublicProfile) => void;
  onCall?: (profile: PublicProfile, type: 'audio' | 'video') => void;
}

export const MemberProfileModal: React.FC<MemberProfileModalProps> = ({
  targetUid,
  initialProfile,
  onClose,
  onStartChat,
  onCall,
}) => {
  const {
    isPastorOrAdmin,
    firebaseUser,
    lang,
    onlineUsers,
    lastSeenMap,
    blockedByMeUids,
    blockedMeUids,
    blockUser,
    unblockUser,
    notify,
  } = useApp();

  const [pubData, setPubData] = useState<PublicProfile | null>(initialProfile || null);
  const [privData, setPrivData] = useState<UserAccount | null>(null);
  const [loading, setLoading] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<PreviewAsset | null>(null);

  useEffect(() => {
    if (!targetUid || !isPastorOrAdmin) {
      setPubData(null);
      setPrivData(null);
      return;
    }
    let active = true;
    setPubData(initialProfile && initialProfile.uid === targetUid ? initialProfile : null);
    setPrivData(null);
    setLoading(true);
    Promise.all([
      getDoc(doc(db, 'publicProfiles', targetUid)).catch(() => null),
      getDoc(doc(db, 'users', targetUid)).catch(() => null),
    ])
      .then(([pubSnap, privSnap]) => {
        if (!active) return;
        if (pubSnap && pubSnap.exists()) {
          const d = pubSnap.data() as Partial<PublicProfile>;
          setPubData({ ...(d as PublicProfile), uid: d.uid || pubSnap.id });
        }
        if (privSnap && privSnap.exists()) {
          const d = privSnap.data() as Partial<UserAccount>;
          setPrivData({ ...(d as UserAccount), uid: d.uid || privSnap.id });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [targetUid, isPastorOrAdmin, initialProfile]);

  // Strict RBAC guard: only Admin, Super Admin, and Pastor may view other members' profiles
  if (!targetUid || !isPastorOrAdmin) return null;

  const isSelf = firebaseUser?.uid === targetUid;
  const fullName = privData?.fullName || pubData?.fullName || initialProfile?.fullName || (lang === 'hi' ? 'सदस्य' : 'Member');
  const avatarUrl = privData?.avatarUrl || pubData?.avatarUrl || initialProfile?.avatarUrl;
  const memberCode = privData?.memberCode || pubData?.memberCode || initialProfile?.memberCode || '—';
  const role = privData?.role || pubData?.role || initialProfile?.role || 'member';
  const status = privData?.status || pubData?.status || initialProfile?.status || 'active';
  const bio = pubData?.bio || '';
  const onlineSet = new Set(onlineUsers.map((u) => u.uid));
  const presence = getPresenceInfo(
    {
      uid: targetUid,
      onlineVisibility: true, // Admins/Pastors can inspect full account presence info
      lastSeenAt: pubData?.lastSeenAt,
      updatedAt: privData?.updatedAt || pubData?.updatedAt,
    },
    onlineSet,
    lastSeenMap,
    lang,
  );
  const blockedByMe = blockedByMeUids.has(targetUid);
  const blockedMe = blockedMeUids.has(targetUid);

  const effectivePublicProfile: PublicProfile = pubData || {
    uid: targetUid,
    memberCode,
    fullName,
    role,
    status,
    avatarUrl,
    bio,
    onlineVisibility: privData?.onlineVisibility ?? true,
    createdAt: privData?.createdAt || new Date().toISOString(),
    updatedAt: privData?.updatedAt || new Date().toISOString(),
  };

  const handleToggleBlock = async () => {
    if (isSelf || blockBusy) return;
    setBlockBusy(true);
    try {
      if (blockedByMe) {
        await unblockUser(targetUid);
        notify(
          lang === 'hi' ? `${fullName} को अनब्लॉक कर दिया गया।` : `${fullName} has been unblocked.`,
          'success',
        );
      } else {
        await blockUser(targetUid, fullName);
        notify(
          lang === 'hi'
            ? `${fullName} को ब्लॉक कर दिया गया। अब कोई संदेश या फ़ाइल नहीं आ-जा सकेगी।`
            : `${fullName} has been blocked. Direct messages and files are stopped.`,
          'success',
        );
      }
    } catch {
      notify(lang === 'hi' ? 'ब्लॉक स्थिति बदली नहीं जा सकी।' : 'Could not update block status.', 'error');
    } finally {
      setBlockBusy(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-[120] bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
        onClick={onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
        >
          {/* Top Bar */}
          <div className="px-4 py-3 bg-[#075E54] dark:bg-[#1F2C34] text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-4 h-4 text-[#86EFAC] shrink-0" />
              <span className="text-sm font-bold truncate">
                {lang === 'hi' ? 'सदस्य प्रोफ़ाइल (केवल एडमिन / पास्टर)' : 'Member Profile (Admin / Pastor Only)'}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer shrink-0"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-5 overflow-y-auto space-y-4">
            {/* Avatar & Name Header */}
            <div className="flex flex-col items-center text-center gap-2.5">
              <div className="relative">
                <UserAvatar
                  name={fullName}
                  avatarUrl={avatarUrl}
                  size="xl"
                  className="ring-4 ring-[#075E54]/15 dark:ring-[#25D366]/20 shadow-lg"
                  onClick={
                    avatarUrl
                      ? () =>
                          setPhotoPreview({
                            url: avatarUrl,
                            name: fullName,
                            kind: 'image',
                          })
                      : undefined
                  }
                  title={avatarUrl ? (lang === 'hi' ? 'फ़ोटो बड़ा करके देखें' : 'Tap to enlarge photo') : undefined}
                />
                {presence.isOnline && (
                  <span className="absolute bottom-1 right-1 w-4 h-4 rounded-full bg-[#25D366] ring-2 ring-white dark:ring-[#191C20]" />
                )}
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-bold text-[#181B20] dark:text-white leading-tight">{fullName}</h3>
                <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
                  <span className="px-2 py-0.5 rounded-full bg-[#1E3A5F]/10 text-[#1E3A5F] dark:bg-[#C59D5F]/20 dark:text-[#E5CFA3] font-semibold inline-flex items-center gap-1">
                    <Shield className="w-3 h-3" />
                    {ROLE_LABELS[role]?.[lang] || role}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-[#222B36] font-mono text-[#5B6270] dark:text-slate-300">
                    {memberCode}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full font-semibold ${
                      status === 'active'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                    }`}
                  >
                    {status === 'active'
                      ? lang === 'hi' ? 'सक्रिय' : 'Active'
                      : status === 'suspended'
                        ? lang === 'hi' ? 'निलंबित' : 'Suspended'
                        : lang === 'hi' ? 'हटाया गया' : 'Deleted'}
                  </span>
                </div>
                {presence.label && (
                  <div
                    className={`text-xs ${
                      presence.isOnline
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : 'text-[#667781] dark:text-slate-400'
                    }`}
                  >
                    {presence.label}
                  </div>
                )}
              </div>
            </div>

            {blockedByMe && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <Ban className="w-4 h-4 shrink-0" />
                <span>
                  {lang === 'hi'
                    ? 'आपने इस यूज़र को ब्लॉक कर रखा है।'
                    : 'You have blocked this user.'}
                </span>
              </div>
            )}
            {!blockedByMe && blockedMe && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 px-3 py-2 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                <Ban className="w-4 h-4 shrink-0" />
                <span>
                  {lang === 'hi'
                    ? 'इस यूज़र ने आपको ब्लॉक कर रखा है।'
                    : 'This user has blocked you.'}
                </span>
              </div>
            )}

            {/* Quick Action Buttons */}
            {!isSelf && (onStartChat || onCall) && (
              <div className="grid grid-cols-3 gap-2">
                {onStartChat && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onStartChat(effectivePublicProfile);
                    }}
                    className="py-2 px-2 rounded-xl bg-[#00A884] hover:bg-[#008F72] text-white text-xs font-semibold flex flex-col items-center gap-1 cursor-pointer"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>{lang === 'hi' ? 'चैट' : 'Chat'}</span>
                  </button>
                )}
                {onCall && (
                  <>
                    <button
                      type="button"
                      disabled={blockedByMe || blockedMe}
                      onClick={() => {
                        onClose();
                        onCall(effectivePublicProfile, 'audio');
                      }}
                      className="py-2 px-2 rounded-xl bg-[#F0F4F8] dark:bg-[#222B36] text-[#1E3A5F] dark:text-[#E5CFA3] text-xs font-semibold flex flex-col items-center gap-1 cursor-pointer disabled:opacity-45"
                    >
                      <Phone className="w-4 h-4" />
                      <span>{lang === 'hi' ? 'ऑडियो' : 'Audio'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={blockedByMe || blockedMe}
                      onClick={() => {
                        onClose();
                        onCall(effectivePublicProfile, 'video');
                      }}
                      className="py-2 px-2 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-semibold flex flex-col items-center gap-1 cursor-pointer disabled:opacity-45"
                    >
                      <Video className="w-4 h-4" />
                      <span>{lang === 'hi' ? 'वीडियो' : 'Video'}</span>
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Complete Member Details (PII visible strictly to Admin/Super Admin/Pastor) */}
            <div className="rounded-xl border border-[#EFECE6] dark:border-[#262B32] divide-y divide-[#EFECE6] dark:divide-[#262B32] text-xs">
              {loading && (
                <div className="px-3.5 py-3 text-[#78808E] text-center">
                  {lang === 'hi' ? 'सदस्य विवरण लोड हो रहा है...' : 'Loading member details...'}
                </div>
              )}

              <div className="px-3.5 py-2.5 flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F] mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] uppercase tracking-wider text-[#78808E]">{lang === 'hi' ? 'ईमेल' : 'Email'}</div>
                  {privData?.email ? (
                    <a href={`mailto:${privData.email}`} className="font-medium text-[#027EB5] dark:text-[#53BDEB] break-all">
                      {privData.email}
                    </a>
                  ) : (
                    <div className="text-[#78808E]">{loading ? '...' : '—'}</div>
                  )}
                </div>
              </div>

              <div className="px-3.5 py-2.5 flex items-start gap-2.5">
                <Phone className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] uppercase tracking-wider text-[#78808E]">{lang === 'hi' ? 'मोबाइल नंबर' : 'Mobile'}</div>
                  {privData?.mobile ? (
                    <a href={`tel:${privData.mobile}`} className="font-medium text-emerald-700 dark:text-emerald-400 font-mono">
                      {privData.mobile}
                    </a>
                  ) : (
                    <div className="text-[#78808E]">{loading ? '...' : '—'}</div>
                  )}
                </div>
              </div>

              <div className="px-3.5 py-2.5 flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-rose-600 dark:text-rose-400 mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] uppercase tracking-wider text-[#78808E]">{lang === 'hi' ? 'पता' : 'Address'}</div>
                  <div className="font-medium text-[#181B20] dark:text-slate-200 whitespace-pre-wrap break-words">
                    {privData?.address?.trim() || (loading ? '...' : '—')}
                  </div>
                </div>
              </div>

              {bio && (
                <div className="px-3.5 py-2.5 flex items-start gap-2.5">
                  <UserCheck className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F] mt-0.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] uppercase tracking-wider text-[#78808E]">{lang === 'hi' ? 'बायो / परिचय' : 'Bio'}</div>
                    <div className="font-medium text-[#181B20] dark:text-slate-200 whitespace-pre-wrap break-words">{bio}</div>
                  </div>
                </div>
              )}

              <div className="px-3.5 py-2.5 flex items-start gap-2.5">
                <Calendar className="w-4 h-4 text-[#5B6270] mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1 grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#78808E]">{lang === 'hi' ? 'जुड़ने की तिथि' : 'Joined'}</div>
                    <div className="font-medium text-[#181B20] dark:text-slate-200">
                      {privData?.createdAt || pubData?.createdAt ? formatDate(privData?.createdAt || pubData?.createdAt || '') : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#78808E]">{lang === 'hi' ? 'भाषा' : 'Language'}</div>
                    <div className="font-medium text-[#181B20] dark:text-slate-200">
                      {privData?.preferredLang === 'en' ? 'English' : privData?.preferredLang === 'hi' ? 'हिन्दी' : '—'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="px-3.5 py-2 flex items-center justify-between gap-2 text-[11px] text-[#78808E]">
                <span>{lang === 'hi' ? 'ऑनलाइन दृश्यता सेटिंग:' : 'Online visibility:'}</span>
                <span className="font-medium text-[#181B20] dark:text-slate-200">
                  {(privData?.onlineVisibility ?? pubData?.onlineVisibility) === false
                    ? lang === 'hi' ? 'छुपाई गई' : 'Hidden'
                    : lang === 'hi' ? 'चालू' : 'Visible'}
                </span>
              </div>

              {privData?.deletionRequested && (
                <div className="px-3.5 py-2.5 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300">
                  <div className="font-semibold">{lang === 'hi' ? 'खाता हटाने का अनुरोध' : 'Account deletion requested'}</div>
                  {privData.deletionReason && <div className="mt-0.5">{privData.deletionReason}</div>}
                </div>
              )}
            </div>

            {!isSelf && (
              <button
                type="button"
                disabled={blockBusy}
                onClick={() => void handleToggleBlock()}
                className={`w-full h-10 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 ${
                  blockedByMe
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-rose-600 hover:bg-rose-700 text-white'
                }`}
              >
                <Ban className="w-4 h-4" />
                <span>
                  {blockedByMe
                    ? lang === 'hi' ? 'इस यूज़र को अनब्लॉक करें' : 'Unblock User'
                    : lang === 'hi' ? 'इस यूज़र को ब्लॉक करें' : 'Block User'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      <MediaPreviewModal
        asset={photoPreview}
        lang={lang}
        allowDownload={true}
        protectedView={false}
        onClose={() => setPhotoPreview(null)}
      />
    </>
  );
};
