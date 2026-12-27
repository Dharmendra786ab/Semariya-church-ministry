import React, { useEffect, useState } from 'react';
import { doc, onSnapshot, updateDoc } from 'firebase/firestore';
import {
  Bell,
  BellOff,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  HandCoins,
  HeartHandshake,
  Info,
  Lock,
  MapPin,
  Megaphone,
  MessageCircle,
  Phone,
  PlayCircle,
  Sparkles,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { loadPublicAvatarMap, resolveOwnerAvatar } from '../lib/avatarDirectory';
import { loadSinglePrivateContact } from '../lib/privateContacts';
import { notifyPrayerAcceptedToRequester } from '../lib/prayerResponseAlert';
import { formatDate, inferMediaKind, isSafeUrl, logActivity } from '../lib/utils';
import { useApp } from './AppContext';
import {
  MediaAudio,
  MediaDownloadButton,
  MediaImage,
  MediaPreviewModal,
  MediaThumbnailCard,
  MediaVideo,
  type PreviewAsset,
} from './MediaPreview';
import { UserAvatar } from './UserAvatar';
import type { Donation, NavTab, NotificationItem, PrayerRequest } from '../types/models';

const CATEGORY_META: Record<
  NotificationItem['category'],
  { hi: string; en: string; badgeClass: string; tab: NavTab }
> = {
  event: {
    hi: 'कार्यक्रम',
    en: 'Program / Event',
    badgeClass: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
    tab: 'events',
  },
  announcement: {
    hi: 'घोषणा',
    en: 'Announcement',
    badgeClass: 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    tab: 'notifications',
  },
  prayer: {
    hi: 'प्रार्थना निवेदन',
    en: 'Prayer Request',
    badgeClass: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    tab: 'prayer',
  },
  donation: {
    hi: 'दान / दशमांश',
    en: 'Dan / Dashvansh',
    badgeClass: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    tab: 'giving',
  },
  sermon: {
    hi: 'उपदेश',
    en: 'Sermon',
    badgeClass: 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
    tab: 'sermons',
  },
  meeting: {
    hi: 'मीटिंग',
    en: 'Meeting',
    badgeClass: 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
    tab: 'fellowship',
  },
  verse: {
    hi: 'दैनिक वचन',
    en: 'Daily Verse',
    badgeClass: 'bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800',
    tab: 'bible',
  },
  samajseva: {
    hi: 'समाज सेवा',
    en: 'Samaj Seva',
    badgeClass: 'bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-800',
    tab: 'samajseva',
  },
};

function CategoryIcon({ category }: { category: NotificationItem['category'] }) {
  switch (category) {
    case 'event':
      return <Calendar className="w-4 h-4" />;
    case 'prayer':
      return <HeartHandshake className="w-4 h-4" />;
    case 'donation':
      return <HandCoins className="w-4 h-4" />;
    case 'sermon':
      return <PlayCircle className="w-4 h-4" />;
    case 'meeting':
      return <Users className="w-4 h-4" />;
    case 'verse':
      return <Sparkles className="w-4 h-4" />;
    case 'samajseva':
      return <Info className="w-4 h-4" />;
    default:
      return <Megaphone className="w-4 h-4" />;
  }
}

export const NotificationAlertBanner: React.FC = () => {
  const {
    lang,
    alertBanner,
    bellDrawerOpen,
    popupNotification,
    dismissAlertBanner,
    openAlertBannerDetails,
  } = useApp();

  if (!alertBanner || alertBanner.items.length === 0 || bellDrawerOpen || popupNotification) {
    return null;
  }

  const primary = alertBanner.items[0];
  const extraCount = alertBanner.items.length - 1;
  const meta = CATEGORY_META[primary.category] || CATEGORY_META.announcement;
  const isAdminOnly = primary.targetUserId === 'admins' || Boolean(primary.isPrivate);

  return (
    <div
      key={alertBanner.id}
      role="status"
      aria-live="polite"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-[88] w-[calc(100vw-1.5rem)] max-w-lg rounded-2xl bg-white dark:bg-[#191C20] border-2 border-emerald-700 dark:border-emerald-500 shadow-2xl overflow-hidden animate-fadeIn"
    >
      <div className="p-3.5 sm:p-4 flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
          <Bell className="w-5 h-5 animate-bounce" />
        </div>
        <button
          type="button"
          onClick={openAlertBannerDetails}
          className="flex-1 min-w-0 text-left cursor-pointer space-y-1"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold ${meta.badgeClass}`}
            >
              <CategoryIcon category={primary.category} />
              <span>{lang === 'hi' ? meta.hi : meta.en}</span>
            </span>
            {isAdminOnly && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                <Lock className="w-2.5 h-2.5" />
                {lang === 'hi' ? 'एडमिन' : 'Admin'}
              </span>
            )}
            {extraCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold">
                +{extraCount} {lang === 'hi' ? 'और' : 'more'}
              </span>
            )}
          </div>
          <div className="text-sm font-bold text-[#181B20] dark:text-white line-clamp-1">
            {primary.title}
          </div>
          <p className="text-xs text-[#475060] dark:text-slate-300 line-clamp-2">
            {primary.message}
          </p>
          <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
            {lang === 'hi' ? '5 सेकंड में बेल आइकन में सेव होगा' : 'Saves in Bell icon in 5s'}
          </div>
        </button>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <button
            type="button"
            onClick={dismissAlertBanner}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            aria-label="Dismiss"
          >
            <X className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={openAlertBannerDetails}
            className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold cursor-pointer"
          >
            {lang === 'hi' ? 'खोलें' : 'View'}
          </button>
        </div>
      </div>
      <div className="h-1 w-full bg-emerald-100 dark:bg-emerald-950/70">
        <div className="h-full bg-emerald-600 dark:bg-emerald-400 animate-shrink5s origin-left" />
      </div>
    </div>
  );
};

export const NotificationBellDrawer: React.FC = () => {
  const {
    firebaseUser,
    isAdmin,
    lang,
    notifications,
    unreadNotificationCount,
    bellDrawerOpen,
    setBellDrawerOpen,
    openNotificationDetail,
    markAllNotificationsRead,
    acceptEmergencyAlert,
    stopEmergencyReminder,
    stopAllEmergencyReminders,
    deleteNotificationOnly,
    clearReadNotifications,
    chatAlerts,
    openChatAlert,
    dismissChatAlert,
    setActiveTab,
    backgroundPushSupported,
    backgroundPushActive,
    enableBackgroundPush,
  } = useApp();

  if (!bellDrawerOpen) return null;

  const uid = firebaseUser?.uid || '';
  const readItemsCount = notifications.filter((n) => n.readBy?.includes(uid)).length;
  const nowMs = Date.now();
  const isEmergencyExpired = (createdAt?: string) => {
    const ms = Date.parse(createdAt || '');
    return Number.isFinite(ms) && nowMs - ms >= 5 * 60 * 1000;
  };
  const activeEmergencyNotifsCount = notifications.filter(
    (n) => n.isEmergency && !n.isDeleted && !n.reminderStopped && !isEmergencyExpired(n.createdAt),
  ).length;

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/50 backdrop-blur-xs flex justify-end"
      onClick={() => setBellDrawerOpen(false)}
    >
      <div
        className="w-full max-w-md h-full bg-white dark:bg-[#15181C] border-l border-[#E7E1D7] dark:border-[#2A2E35] shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 sm:p-5 border-b border-[#EFECE6] dark:border-[#262B32] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-[#181B20] dark:text-white flex items-center gap-2">
              <Bell className="w-5 h-5 text-[#1E3A5F] dark:text-[#C59D5F] shrink-0" />
              <span className="truncate">
                {lang === 'hi' ? 'सूचनाएं एवं घोषणाएं' : 'Notifications & Announcements'}
              </span>
            </h2>
            <p className="text-[11px] text-[#78808E] mt-0.5">
              {unreadNotificationCount > 0
                ? lang === 'hi'
                  ? `${unreadNotificationCount} अपठित सूचनाएं · किसी भी सूचना पर क्लिक करके पूरा विवरण पढ़ें`
                  : `${unreadNotificationCount} unread · Tap any notice to read full details`
                : lang === 'hi'
                  ? 'किसी भी सूचना पर क्लिक करके पूरी जानकारी खोलें'
                  : 'Tap any notification to open full details'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setBellDrawerOpen(false)}
            className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {backgroundPushSupported && !backgroundPushActive && (
          <div className="px-4 py-2.5 bg-[#1E3A5F]/10 dark:bg-[#1E3A5F]/30 border-b border-[#1E3A5F]/20 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-[#1E3A5F] dark:text-[#E5CFA3] font-medium">
              {lang === 'hi'
                ? 'ऐप बंद होने पर भी कॉल, मैसेज और सूचना पाएं'
                : 'Get calls, messages & notices when closed'}
            </span>
            <button
              type="button"
              onClick={() => void enableBackgroundPush()}
              className="px-2.5 py-1 rounded-lg bg-[#1E3A5F] hover:bg-[#142944] text-white font-semibold shrink-0 cursor-pointer"
            >
              {lang === 'hi' ? 'चालू करें' : 'Enable'}
            </button>
          </div>
        )}

        <div className="px-4 py-2.5 bg-[#F8F9FA] dark:bg-[#121417] border-b border-[#EFECE6] dark:border-[#262B32] flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2">
            {unreadNotificationCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllNotificationsRead()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1E3A5F] text-white font-medium cursor-pointer"
              >
                <Check className="w-3 h-3" />
                {lang === 'hi' ? 'सभी पढ़ी मानें' : 'Mark all read'}
              </button>
            )}
            {readItemsCount > 0 && (
              <button
                type="button"
                onClick={() => void clearReadNotifications()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-[#5B6270] dark:text-slate-300 hover:text-red-600 cursor-pointer"
                title={
                  lang === 'hi'
                    ? 'केवल सूचना अनुभाग से पुरानी पढ़ी हुई सूचनाएं हटाएं'
                    : 'Remove old read notices from this inbox only'
                }
              >
                <Trash2 className="w-3 h-3" />
                {lang === 'hi' ? 'पुरानी हटाएं' : 'Clear old'}
              </button>
            )}
            {isAdmin && activeEmergencyNotifsCount > 0 && (
              <button
                type="button"
                onClick={() => void stopAllEmergencyReminders()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
              >
                <BellOff className="w-3 h-3" />
                {lang === 'hi'
                  ? `सबका अलर्ट बंद करें (${activeEmergencyNotifsCount})`
                  : `Stop All Alerts (${activeEmergencyNotifsCount})`}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setBellDrawerOpen(false);
              setActiveTab('notifications');
            }}
            className="inline-flex items-center gap-1 font-semibold text-[#1E3A5F] dark:text-[#C59D5F] hover:underline cursor-pointer"
          >
            <span>{lang === 'hi' ? 'पूरा अनुभाग खोलें' : 'Open full page'}</span>
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#EFECE6] dark:divide-[#262B32]">
          {chatAlerts.map((alert) => (
            <div
              key={alert.id}
              onClick={() => openChatAlert(alert)}
              className="p-4 flex items-start justify-between gap-3 bg-[#F0F7FF] dark:bg-[#172433] hover:bg-[#E4F0FC] dark:hover:bg-[#1C2D40] transition-colors cursor-pointer"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                    <MessageCircle className="w-3 h-3" />
                    <span>
                      {alert.kind === 'friend_request'
                        ? lang === 'hi' ? 'मित्र अनुरोध' : 'Mitra Request'
                        : lang === 'hi' ? 'नया संदेश' : 'New Message'}
                    </span>
                  </span>
                  {(alert.count || 1) > 1 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold">
                      {alert.count}
                    </span>
                  )}
                  {alert.createdAt && (
                    <span className="text-[10px] text-[#78808E]">{formatDate(alert.createdAt)}</span>
                  )}
                </div>
                <div className="text-sm font-semibold text-[#181B20] dark:text-white leading-snug">
                  {alert.fromName}
                </div>
                <p className="text-xs text-[#475060] dark:text-slate-300 line-clamp-2">{alert.preview}</p>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  dismissChatAlert(alert.id);
                }}
                className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                title={lang === 'hi' ? 'हटाएं' : 'Dismiss'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
          {notifications.length === 0 && chatAlerts.length === 0 ? (
            <div className="p-8 text-center space-y-2 text-sm text-[#5B6270] dark:text-slate-400">
              <Bell className="w-8 h-8 mx-auto opacity-40" />
              <p>{lang === 'hi' ? 'अभी कोई सूचना नहीं है।' : 'No notifications right now.'}</p>
            </div>
          ) : (
            notifications.map((n) => {
              const isRead = Boolean(uid && n.readBy?.includes(uid));
              const meta = CATEGORY_META[n.category] || CATEGORY_META.announcement;
              const isAdminOnly = n.targetUserId === 'admins' || Boolean(n.isPrivate);
              return (
                <div
                  key={n.id}
                  onClick={() => {
                    setBellDrawerOpen(false);
                    openNotificationDetail(n);
                  }}
                  className={`p-4 flex items-start justify-between gap-3 hover:bg-[#F8F9FA] dark:hover:bg-[#1B1F25] transition-colors cursor-pointer ${
                    isRead ? 'opacity-75' : 'bg-[#F5F8FC]/60 dark:bg-[#1A212B]/40'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isRead && <span className="w-2 h-2 rounded-full bg-rose-600 shrink-0" />}
                      {n.isEmergency && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold">
                          {lang === 'hi' ? 'आपातकालीन' : 'Emergency'}
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold ${meta.badgeClass}`}
                      >
                        {lang === 'hi' ? meta.hi : meta.en}
                      </span>
                      {isAdminOnly && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10px] font-medium text-[#5B6270] dark:text-slate-300">
                          <Lock className="w-2.5 h-2.5" />
                          {lang === 'hi' ? 'निजी / एडमिन' : 'Private / Admin'}
                        </span>
                      )}
                      <span className="text-[10px] text-[#78808E]">{formatDate(n.createdAt)}</span>
                    </div>
                    <div className="text-sm font-semibold text-[#181B20] dark:text-white leading-snug">
                      {n.title}
                    </div>
                    <p className="text-xs text-[#475060] dark:text-slate-300 line-clamp-2">{n.message}</p>
                    {n.metaPrimary && (
                      <div className="text-[11px] font-medium text-[#1E3A5F] dark:text-[#C59D5F]">
                        {n.metaPrimary}
                      </div>
                    )}
                    {n.isEmergency && (
                      <div className="pt-1 flex flex-wrap items-center gap-2">
                        {n.reminderStopped ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                            <BellOff className="w-3.5 h-3.5" />
                            {lang === 'hi'
                              ? `एडमिन द्वारा सभी के लिए अलर्ट बंद${n.reminderStoppedBy ? ` (${n.reminderStoppedBy})` : ''}`
                              : `Stopped for all by Admin${n.reminderStoppedBy ? ` (${n.reminderStoppedBy})` : ''}`}
                          </span>
                        ) : isEmergencyExpired(n.createdAt) ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                            <BellOff className="w-3.5 h-3.5" />
                            {lang === 'hi'
                              ? '5 मिनट पूर्ण · रिमाइंडर स्वतः बंद'
                              : '5m elapsed · Reminder auto-stopped'}
                          </span>
                        ) : (
                          <>
                            {n.authorId !== uid && (
                              (n.acceptedBy || []).includes(uid) ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  {lang === 'hi' ? 'स्वीकार किया गया' : 'Accepted'}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void acceptEmergencyAlert(n);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  <Check className="w-3 h-3" />
                                  {lang === 'hi' ? 'स्वीकार करें (अलर्ट रोकें)' : 'Accept (Stop Alert)'}
                                </button>
                              )
                            )}
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void stopEmergencyReminder(n);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer"
                              >
                                <BellOff className="w-3 h-3" />
                                {lang === 'hi' ? 'सबका रिमाइंडर बंद करें' : 'Stop Reminder for All'}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void deleteNotificationOnly(n);
                    }}
                    className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                    title={
                      lang === 'hi'
                        ? 'केवल सूचना सूची से हटाएं (मूल कार्य सुरक्षित रहेगा)'
                        : 'Remove from notifications only (original record stays safe)'
                    }
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export const NotificationDetailModal: React.FC = () => {
  const {
    firebaseUser,
    profile,
    isAdmin,
    isSuperAdmin,
    isPastorOrAdmin,
    lang,
    notify,
    acceptEmergencyAlert,
    stopEmergencyReminder,
    popupNotification,
    popupQueue,
    popupIndex,
    setPopupIndex,
    closeNotificationDetail,
    deleteNotificationOnly,
    setActiveTab,
  } = useApp();

  const [livePrayer, setLivePrayer] = useState<PrayerRequest | null>(null);
  const [liveDonation, setLiveDonation] = useState<Donation | null>(null);
  const [adminPrayerMobile, setAdminPrayerMobile] = useState('');
  const [adminDonationMobile, setAdminDonationMobile] = useState('');
  const [prayerReply, setPrayerReply] = useState('');
  const [donationRejectReason, setDonationRejectReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewAsset, setPreviewAsset] = useState<PreviewAsset | null>(null);
  const [authorAvatar, setAuthorAvatar] = useState('');

  const item = popupNotification;

  useEffect(() => {
    setLivePrayer(null);
    setLiveDonation(null);
    setAdminPrayerMobile('');
    setAdminDonationMobile('');
    setPrayerReply('');
    setDonationRejectReason('');
    setShowRejectBox(false);
    setBusy(false);
    setAuthorAvatar('');

    if (!item || !firebaseUser) return;
    let active = true;
    const targetAuthorUid = item.authorId;
    if (targetAuthorUid) {
      void loadPublicAvatarMap().then((map) => {
        if (!active) return;
        const resolved = resolveOwnerAvatar(targetAuthorUid, map, firebaseUser.uid, profile?.avatarUrl);
        if (resolved) setAuthorAvatar(resolved);
      });
    }
    if (!item.sourceId) {
      return () => {
        active = false;
      };
    }
    const sourceType = item.sourceType || item.category;

    if (sourceType === 'prayer') {
      if (isAdmin) {
        void loadSinglePrivateContact(isAdmin, 'prayer', item.sourceId).then((m) => {
          if (m) setAdminPrayerMobile(m);
        });
      }
      const unsub = onSnapshot(
        doc(db, 'prayerRequests', item.sourceId),
        (snap) => {
          if (snap.exists()) {
            const raw = snap.data() as Omit<PrayerRequest, 'id'>;
            const p: PrayerRequest = {
              id: snap.id,
              ...raw,
              mobile: isAdmin ? raw.mobile || '' : '',
            };
            setLivePrayer(p);
            setPrayerReply((prev) => prev || p.responseText || '');
          }
        },
        () => {},
      );
      return () => {
        active = false;
        unsub();
      };
    }

    if (sourceType === 'donation' && isPastorOrAdmin) {
      if (isAdmin) {
        void loadSinglePrivateContact(isAdmin, 'donation', item.sourceId).then((m) => {
          if (m) setAdminDonationMobile(m);
        });
      }
      const unsub = onSnapshot(
        doc(db, 'donations', item.sourceId),
        (snap) => {
          if (snap.exists()) {
            const raw = snap.data() as Omit<Donation, 'id'>;
            setLiveDonation({
              id: snap.id,
              ...raw,
              mobile: isAdmin ? raw.mobile || '' : '',
            });
          }
        },
        () => {},
      );
      return () => {
        active = false;
        unsub();
      };
    }

    return () => {
      active = false;
    };
  }, [item, firebaseUser, isAdmin, isPastorOrAdmin, profile?.avatarUrl]);

  if (!item) return null;

  const meta = CATEGORY_META[item.category] || CATEGORY_META.announcement;
  const isAdminOnly = item.targetUserId === 'admins' || Boolean(item.isPrivate);
  const sourceType = item.sourceType || item.category;
  const attachmentUrl =
    livePrayer?.attachmentUrl || liveDonation?.proofUrl || item.attachmentUrl || '';
  const attachmentName =
    livePrayer?.attachmentName ||
    item.attachmentName ||
    (liveDonation ? `${liveDonation.receiptNumber}-proof` : 'attachment');
  const attachmentType = livePrayer?.attachmentType || item.attachmentType;

  const handlePrayerAction = async () => {
    if (!isPastorOrAdmin || !firebaseUser || !item.sourceId) return;
    setBusy(true);
    try {
      const responder = (profile?.fullName || firebaseUser.displayName || 'Pastor').trim().slice(0, 120) || 'Pastor';
      const draftText = prayerReply.trim();
      const defaultMsg =
        lang === 'hi'
          ? `${responder} ने आपकी प्रार्थना स्वीकार कर ली है। चर्च परिवार आपके लिए प्रार्थना कर रहा है।`
          : `${responder} accepted your prayer request. The church family is praying for you.`;
      const cleanText = (draftText || defaultMsg).slice(0, 2000);
      await updateDoc(doc(db, 'prayerRequests', item.sourceId), {
        status: 'praying',
        responseText: cleanText,
        respondedBy: responder,
        updatedAt: new Date().toISOString(),
      });
      void notifyPrayerAcceptedToRequester({
        prayerId: item.sourceId,
        requesterUid: livePrayer?.ownerId || item.authorId,
        requesterName: livePrayer?.name || item.authorName,
        prayerDetails: livePrayer?.details || item.fullDetails || item.message,
        actorUid: firebaseUser.uid,
        actorName: responder,
        isPastorOrAdmin,
        isPrivate: livePrayer?.isPrivate ?? item.isPrivate,
        isEmergency: livePrayer?.isEmergency ?? item.isEmergency,
        responseText: draftText,
        lang,
      });
      await logActivity({
        actorId: firebaseUser.uid,
        actorName: responder,
        action: 'PRAYER_PRAYING',
        entityType: 'prayerRequests',
        entityId: item.sourceId,
        summary: `Prayer request (${livePrayer?.name || item.title}) accepted / marked praying from notifications`,
      });
      notify(
        lang === 'hi'
          ? 'प्रार्थना निवेदन स्वीकार किया गया और निवेदनकर्ता को सूचना भेजी गई।'
          : 'Prayer request accepted and requester notified.',
        'success',
      );
    } catch (err) {
      console.error('Prayer accept error:', err);
      notify(lang === 'hi' ? 'प्रार्थना अपडेट नहीं हो सकी।' : 'Could not update prayer status.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDonationAction = async (nextStatus: 'successful' | 'rejected') => {
    if (!isAdmin || !firebaseUser || !liveDonation) return;
    if (liveDonation.status === 'successful' && !isSuperAdmin) {
      notify(
        lang === 'hi'
          ? 'सत्यापित दान को केवल सुपर एडमिन ही अस्वीकृत कर सकता है।'
          : 'Only Super Admin can reject an already verified donation.',
        'error',
      );
      return;
    }
    setBusy(true);
    try {
      const verifier = (profile?.fullName || firebaseUser.displayName || 'Admin').trim().slice(0, 120) || 'Admin';
      const cleanNote = donationRejectReason.trim().slice(0, 500);
      await updateDoc(doc(db, 'donations', liveDonation.id), {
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
        entityId: liveDonation.id,
        summary: `${liveDonation.receiptNumber} (${liveDonation.kind}) marked ${nextStatus} from notifications`,
      });
      notify(
        nextStatus === 'successful'
          ? lang === 'hi'
            ? 'दान/दशमांश स्वीकृत किया गया और रसीद जारी हो गई।'
            : 'Donation approved and receipt unlocked.'
          : lang === 'hi'
            ? 'भुगतान अस्वीकृत किया गया।'
            : 'Donation marked rejected.',
        'success',
      );
      setShowRejectBox(false);
    } catch (err) {
      console.error('Donation notification action error:', err);
      notify(lang === 'hi' ? 'भुगतान स्थिति अपडेट नहीं हो सकी।' : 'Could not update donation status.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const totalQueue = popupQueue.length;

  return (
    <>
      <div
        className="fixed inset-0 z-[85] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
        onClick={closeNotificationDetail}
      >
        <div
          className="w-full max-w-xl max-h-[90vh] rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] shadow-2xl flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Modal Header */}
          <div className="p-4 sm:p-5 border-b border-[#EFECE6] dark:border-[#262B32] flex items-start justify-between gap-3 bg-[#F8F9FA] dark:bg-[#14171B]">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11px] font-semibold ${meta.badgeClass}`}
                >
                  <CategoryIcon category={item.category} />
                  <span>{lang === 'hi' ? meta.hi : meta.en}</span>
                </span>
                {isAdminOnly ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 text-[11px] font-medium text-[#1E3A5F] dark:text-[#C59D5F]">
                    <Lock className="w-3 h-3" />
                    {lang === 'hi' ? 'केवल एडमिन (निजी)' : 'Admin Only (Private)'}
                  </span>
                ) : (
                  <span className="text-[11px] text-[#78808E]">
                    {lang === 'hi' ? 'सभी सदस्यों के लिए' : 'For all members'}
                  </span>
                )}
                {totalQueue > 1 && (
                  <span className="px-2 py-0.5 rounded-md bg-[#1E3A5F] text-white text-[10px] font-mono">
                    {popupIndex + 1} / {totalQueue}
                  </span>
                )}
              </div>
              <h3 className="font-display text-xl font-bold text-[#181B20] dark:text-white leading-snug">
                {item.title}
              </h3>
              <div className="text-[11px] text-[#78808E] flex flex-wrap items-center gap-2">
                {item.authorName && (
                  <span className="inline-flex items-center gap-1.5">
                    <UserAvatar
                      name={item.authorName}
                      avatarUrl={authorAvatar}
                      size="xs"
                      onClick={
                        authorAvatar
                          ? () =>
                              setPreviewAsset({
                                url: authorAvatar,
                                name: `${item.authorName} DP`,
                                kind: 'image',
                              })
                          : undefined
                      }
                      title={authorAvatar ? (lang === 'hi' ? 'प्रोफ़ाइल फोटो देखें' : 'Preview DP') : undefined}
                    />
                    <span>
                      {lang === 'hi' ? 'प्रेषक:' : 'By:'} {item.authorName}
                    </span>
                  </span>
                )}
                {item.authorName && <span>·</span>}
                <span>{formatDate(item.createdAt)}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={closeNotificationDetail}
              className="p-2 rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Scrollable Body with Full Information */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {(item.metaPrimary || item.metaSecondary) && (
              <div className="rounded-xl bg-[#F4F6F9] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2A2E35] p-3.5 space-y-1 text-xs">
                {item.metaPrimary && (
                  <div className="font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">{item.metaPrimary}</div>
                )}
                {item.metaSecondary && (
                  <div className="text-[#475060] dark:text-slate-300">{item.metaSecondary}</div>
                )}
              </div>
            )}

            {/* Main Message & Full Details */}
            <div className="space-y-2">
              {item.fullDetails ? (
                <div className="text-sm text-[#181B20] dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                  {item.fullDetails}
                </div>
              ) : (
                <div className="text-sm text-[#181B20] dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                  {item.message}
                </div>
              )}
            </div>

            {/* Live Prayer Status & Admin Accept Panel */}
            {sourceType === 'prayer' && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-rose-900 dark:text-rose-200 flex items-center gap-1.5">
                    <HeartHandshake className="w-4 h-4" />
                    {lang === 'hi' ? 'प्रार्थना स्थिति एवं विवरण' : 'Prayer Request Status & Details'}
                  </div>
                  {livePrayer && (
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                        livePrayer.status !== 'submitted'
                          ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {livePrayer.status === 'submitted'
                        ? lang === 'hi' ? 'नया निवेदन (प्रतीक्षारत)' : 'Submitted (Pending)'
                        : lang === 'hi' ? 'स्वीकृत · प्रार्थना जारी' : 'Accepted · Praying'}
                    </span>
                  )}
                </div>

                {(() => {
                  const visiblePrayerMobile = isAdmin ? adminPrayerMobile || livePrayer?.mobile || '' : '';
                  const canSeeAddress = Boolean(
                    livePrayer?.address && (isPastorOrAdmin || livePrayer?.ownerId === firebaseUser?.uid),
                  );
                  if (!visiblePrayerMobile && !canSeeAddress) return null;
                  return (
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#475060] dark:text-slate-300">
                      {visiblePrayerMobile && (
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3.5 h-3.5" /> {visiblePrayerMobile}
                        </span>
                      )}
                      {canSeeAddress && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5" /> {livePrayer!.address}
                        </span>
                      )}
                    </div>
                  );
                })()}

                {livePrayer?.responseText && (
                  <div className="rounded-lg bg-white dark:bg-[#14171B] border border-[#E7E1D7] dark:border-[#2A2E35] p-3 text-xs space-y-1">
                    <div className="font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">
                      {lang === 'hi' ? 'पास्टर/एडमिन उत्तर' : 'Pastor/Admin Response'} · {livePrayer.respondedBy}
                    </div>
                    <p className="text-[#2A303B] dark:text-slate-200 whitespace-pre-wrap">{livePrayer.responseText}</p>
                  </div>
                )}

                {isPastorOrAdmin && item.sourceId && (
                  <div className="space-y-2.5 pt-2 border-t border-rose-200/70 dark:border-rose-900/40">
                    <label className="block text-[11px] font-medium text-[#475060] dark:text-slate-300">
                      {lang === 'hi'
                        ? 'यहीं से प्रार्थना निवेदन स्वीकार करें या आशीष संदेश लिखें:'
                        : 'Accept prayer request or send response right here:'}
                    </label>
                    <textarea
                      rows={2}
                      maxLength={2000}
                      value={prayerReply}
                      onChange={(e) => setPrayerReply(e.target.value)}
                      placeholder={
                        lang === 'hi'
                          ? 'प्रोत्साहन या प्रार्थना उत्तर लिखें (वैकल्पिक)...'
                          : 'Write encouragement or response (optional)...'
                      }
                      className="w-full p-2.5 rounded-xl bg-white dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handlePrayerAction()}
                        className="px-3.5 py-2 rounded-xl bg-[#1E3A5F] hover:bg-[#152B47] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#E5CFA3]" />
                        <span>
                          {lang === 'hi' ? 'प्रार्थना स्वीकार करें (प्रार्थना जारी)' : 'Accept Prayer (Praying)'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Live Donation Status & Admin Verification Panel */}
            {sourceType === 'donation' && isPastorOrAdmin && liveDonation && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                    <HandCoins className="w-4 h-4" />
                    {lang === 'hi' ? 'दान / दशमांश सत्यापन विवरण' : 'Donation / Tithe Verification'}
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                      liveDonation.status === 'successful'
                        ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200'
                        : liveDonation.status === 'rejected' || liveDonation.status === 'failed'
                          ? 'bg-red-100 dark:bg-red-900/60 text-red-800 dark:text-red-200'
                          : 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200'
                    }`}
                  >
                    {liveDonation.status === 'successful'
                      ? lang === 'hi' ? 'स्वीकृत' : 'Approved'
                      : liveDonation.status === 'rejected'
                        ? lang === 'hi' ? 'अस्वीकृत' : 'Rejected'
                        : lang === 'hi' ? 'सत्यापन लंबित' : 'Pending Verification'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-[#78808E]">{lang === 'hi' ? 'रसीद #:' : 'Receipt #:'}</span>{' '}
                    <span className="font-mono font-semibold">{liveDonation.receiptNumber}</span>
                  </div>
                  <div>
                    <span className="text-[#78808E]">{lang === 'hi' ? 'राशि:' : 'Amount:'}</span>{' '}
                    <span className="font-mono font-bold">₹ {Number(liveDonation.amount || 0).toLocaleString('en-IN')}</span>
                  </div>
                  <div>
                    <span className="text-[#78808E]">{lang === 'hi' ? 'दाता:' : 'Donor:'}</span>{' '}
                    <span className="font-medium">{liveDonation.donorName}</span>
                  </div>
                  {isAdmin && (adminDonationMobile || liveDonation.mobile) && (
                    <div>
                      <span className="text-[#78808E]">{lang === 'hi' ? 'मोबाइल:' : 'Mobile:'}</span>{' '}
                      <span className="font-mono">{adminDonationMobile || liveDonation.mobile}</span>
                    </div>
                  )}
                </div>

                {isAdmin && liveDonation.status === 'pending' && (
                  <div className="space-y-2 pt-2 border-t border-emerald-200/70 dark:border-emerald-900/40">
                    {showRejectBox && (
                      <input
                        maxLength={500}
                        value={donationRejectReason}
                        onChange={(e) => setDonationRejectReason(e.target.value)}
                        placeholder={lang === 'hi' ? 'अस्वीकार करने का कारण लिखें (वैकल्पिक)...' : 'Rejection reason (optional)...'}
                        className="w-full h-9 px-3 rounded-lg bg-white dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                      />
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDonationAction('successful')}
                        className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{lang === 'hi' ? 'स्वीकृत करें' : 'Approve Payment'}</span>
                      </button>
                      {!showRejectBox ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setShowRejectBox(true)}
                          className="px-3.5 py-2 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>{lang === 'hi' ? 'अस्वीकृत करें' : 'Reject'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDonationAction('rejected')}
                          className="px-3.5 py-2 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          {lang === 'hi' ? 'अस्वीकृति पक्की करें' : 'Confirm Reject'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Attachment Media Preview */}
            {attachmentUrl && isSafeUrl(attachmentUrl) && (() => {
              const kind = inferMediaKind(attachmentType, attachmentName, attachmentUrl);
              return (
                <div className="rounded-xl border border-[#E7E1D7] dark:border-[#2A2E35] p-3 space-y-2.5 bg-[#F8F9FA] dark:bg-[#121417]">
                  <div className="text-[11px] font-semibold text-[#5B6270] dark:text-slate-300">
                    {lang === 'hi' ? 'संलग्न फ़ाइल / प्रमाण' : 'Attachment / Proof'}
                  </div>
                  {kind === 'image' && (
                    <MediaImage
                      url={attachmentUrl}
                      alt={attachmentName}
                      onClick={() =>
                        setPreviewAsset({
                          url: attachmentUrl,
                          name: attachmentName,
                          mimeType: attachmentType,
                          kind: 'image',
                        })
                      }
                      className="max-h-60 rounded-xl object-contain cursor-pointer bg-white dark:bg-black/30"
                    />
                  )}
                  {kind === 'audio' && <MediaAudio url={attachmentUrl} className="w-full" />}
                  {kind === 'video' && <MediaVideo url={attachmentUrl} name={attachmentName} className="w-full max-h-60 rounded-xl" />}
                  {(kind === 'pdf' || kind === 'file') && (
                    <div className="flex items-center gap-2.5">
                      <MediaThumbnailCard
                        url={attachmentUrl}
                        name={attachmentName}
                        mimeType={attachmentType}
                        lang={lang}
                        size="sm"
                        onPreview={(asset) => setPreviewAsset(asset)}
                      />
                      <span className="text-xs font-medium truncate">{attachmentName}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewAsset({
                          url: attachmentUrl,
                          name: attachmentName,
                          mimeType: attachmentType,
                          kind,
                        })
                      }
                      className="text-xs font-semibold text-[#1E3A5F] dark:text-[#C59D5F] hover:underline cursor-pointer"
                    >
                      {lang === 'hi' ? 'बड़ा प्रीव्यू देखें' : 'Full Preview'}
                    </button>
                    {isAdmin && (
                      <MediaDownloadButton
                        url={attachmentUrl}
                        filename={attachmentName}
                        mimeType={attachmentType}
                        label={lang === 'hi' ? 'डाउनलोड करें' : 'Download'}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#5B6270] dark:text-slate-300 hover:underline"
                      />
                    )}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Modal Footer */}
          <div className="p-3.5 sm:p-4 border-t border-[#EFECE6] dark:border-[#262B32] bg-[#F8F9FA] dark:bg-[#14171B] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  await deleteNotificationOnly(item);
                  closeNotificationDetail();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium cursor-pointer"
                title={
                  lang === 'hi'
                    ? 'यह केवल सूचना सूची से हटेगी, मूल कार्यक्रम/प्रार्थना/दान सुरक्षित रहेगा'
                    : 'Deletes only from Notifications; original section item remains intact'
                }
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'सूचना से हटाएं' : 'Delete Notice'}</span>
              </button>
              {item.isEmergency &&
                !item.reminderStopped &&
                !(Number.isFinite(Date.parse(item.createdAt || '')) && Date.now() - Date.parse(item.createdAt || '') >= 5 * 60 * 1000) &&
                firebaseUser &&
                item.authorId !== firebaseUser.uid &&
                !(item.acceptedBy || []).includes(firebaseUser.uid) && (
                <button
                  type="button"
                  onClick={() => void acceptEmergencyAlert(item)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'स्वीकार करें' : 'Accept'}</span>
                </button>
              )}
              {item.isEmergency && isAdmin && (
                item.reminderStopped ||
                (Number.isFinite(Date.parse(item.createdAt || '')) && Date.now() - Date.parse(item.createdAt || '') >= 5 * 60 * 1000) ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    <BellOff className="w-3.5 h-3.5" />
                    {item.reminderStopped
                      ? lang === 'hi' ? 'रिमाइंडर बंद' : 'Alert Stopped'
                      : lang === 'hi' ? '5 मिनट पूर्ण · स्वतः बंद' : 'Auto-stopped (5m)'}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void stopEmergencyReminder(item)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                  >
                    <BellOff className="w-3.5 h-3.5" />
                    <span>{lang === 'hi' ? 'सबका रिमाइंडर बंद करें' : 'Stop for All'}</span>
                  </button>
                )
              )}
              {meta.tab !== 'notifications' && (
                <button
                  type="button"
                  onClick={() => {
                    closeNotificationDetail();
                    setActiveTab(meta.tab);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium text-[#1E3A5F] dark:text-[#C59D5F] hover:bg-white dark:hover:bg-[#1E2228] cursor-pointer"
                >
                  <span>{lang === 'hi' ? 'संबंधित अनुभाग' : 'Open Section'}</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {totalQueue > 1 && (
                <>
                  <button
                    type="button"
                    disabled={popupIndex <= 0}
                    onClick={() => setPopupIndex(popupIndex - 1)}
                    className="p-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs disabled:opacity-40 cursor-pointer"
                    aria-label="Previous"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={popupIndex >= totalQueue - 1}
                    onClick={() => setPopupIndex(popupIndex + 1)}
                    className="p-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs disabled:opacity-40 cursor-pointer"
                    aria-label="Next"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={closeNotificationDetail}
                className="px-4 py-2 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-semibold cursor-pointer"
              >
                {lang === 'hi' ? 'बंद करें' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <MediaPreviewModal
        asset={previewAsset}
        lang={lang}
        onClose={() => setPreviewAsset(null)}
      />
    </>
  );
};
