import React, { useState } from 'react';
import { addDoc, collection } from 'firebase/firestore';
import { Bell, BellOff, Check, CheckCircle2, Eye, Lock, Megaphone, MessageCircle, Trash2, X } from 'lucide-react';
import { db } from '../lib/firebase';
import { formatDate } from '../lib/utils';
import { broadcastNotificationWithPush } from '../lib/backgroundPush';
import { useApp } from '../components/AppContext';
import type { NotificationItem } from '../types/models';

export const NotificationsView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    isAdmin,
    isPastorOrAdmin,
    lang,
    notify,
    notifications,
    unreadNotificationCount,
    openNotificationDetail,
    markNotificationRead,
    markAllNotificationsRead,
    acceptEmergencyAlert,
    stopEmergencyReminder,
    stopAllEmergencyReminders,
    deleteNotificationOnly,
    clearReadNotifications,
    chatAlerts,
    openChatAlert,
    dismissChatAlert,
  } = useApp();

  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [fullDetails, setFullDetails] = useState('');
  const [category, setCategory] = useState<NotificationItem['category']>('announcement');
  const [sending, setSending] = useState(false);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isPastorOrAdmin || !title.trim() || !message.trim()) return;
    setSending(true);
    try {
      const now = new Date().toISOString();
      const cleanTitle = title.trim().slice(0, 160);
      const cleanMsg = message.trim().slice(0, 1000);
      const cleanFull = (fullDetails.trim() || cleanMsg).slice(0, 4000);
      const senderName = (profile?.fullName || firebaseUser.displayName || 'Admin').trim().slice(0, 120);

      const createdNotif = await addDoc(collection(db, 'notifications'), {
        title: cleanTitle,
        message: cleanMsg,
        fullDetails: cleanFull,
        category,
        targetUserId: 'all',
        authorId: firebaseUser.uid,
        authorName: senderName,
        sourceType: category === 'announcement' ? 'announcement' : category,
        readBy: [],
        dismissedBy: [],
        isDeleted: false,
        createdAt: now,
      });
      broadcastNotificationWithPush({
        title: cleanTitle,
        body: `${cleanTitle} — ${cleanMsg}`.slice(0, 180),
        category,
        excludeUid: firebaseUser.uid,
        notifId: createdNotif.id,
      });
      setTitle('');
      setMessage('');
      setFullDetails('');
      notify(lang === 'hi' ? 'घोषणा सभी सदस्यों को भेजी गई।' : 'Announcement broadcast sent.', 'success');
    } catch (err) {
      console.error('Notification send error:', err);
      notify(lang === 'hi' ? 'घोषणा भेजी नहीं जा सकी।' : 'Could not send announcement.', 'error');
    } finally {
      setSending(false);
    }
  };

  const uid = firebaseUser?.uid || '';
  const readCount = notifications.filter((n) => n.readBy?.includes(uid)).length;
  const nowMs = Date.now();
  const isEmergencyExpired = (createdAt?: string) => {
    const ms = Date.parse(createdAt || '');
    return Number.isFinite(ms) && nowMs - ms >= 5 * 60 * 1000;
  };
  const activeEmergencyNotifsCount = notifications.filter(
    (n) => n.isEmergency && !n.isDeleted && !n.reminderStopped && !isEmergencyExpired(n.createdAt),
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#181B20] dark:text-white">
            {lang === 'hi' ? 'सूचनाएं एवं घोषणाएं' : 'Notifications & Announcements'}
          </h1>
          <p className="text-sm text-[#5B6270] dark:text-slate-400 mt-1">
            {lang === 'hi'
              ? 'कार्यक्रम, प्रार्थना, दान, उपदेश और घोषणाओं की पूरी जानकारी यहीं खोलकर पढ़ें। यहाँ से पुरानी सूचना हटाने पर मूल अनुभाग का डेटा सुरक्षित रहता है।'
              : 'Read full details for events, prayers, donations, sermons, and announcements here. Deleting a notice here never deletes original section items.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAdmin && activeEmergencyNotifsCount > 0 && (
            <button
              type="button"
              onClick={() => void stopAllEmergencyReminders()}
              className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <BellOff className="w-3.5 h-3.5" />
              {lang === 'hi'
                ? `सबका अलर्ट बंद करें (${activeEmergencyNotifsCount})`
                : `Stop All 30s Alerts (${activeEmergencyNotifsCount})`}
            </button>
          )}
          {unreadNotificationCount > 0 && (
            <button
              type="button"
              onClick={() => void markAllNotificationsRead()}
              className="px-3.5 py-2 rounded-xl bg-[#1E3A5F] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'सभी पढ़ी मानें' : 'Mark all read'} ({unreadNotificationCount})
            </button>
          )}
          {readCount > 0 && (
            <button
              type="button"
              onClick={() => void clearReadNotifications()}
              className="px-3.5 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium text-[#5B6270] dark:text-slate-300 hover:text-red-600 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'पुरानी सूचनाएं हटाएं' : 'Clear old notices'} ({readCount})
            </button>
          )}
        </div>
      </div>

      {isPastorOrAdmin && (
        <form
          onSubmit={handleSend}
          className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3"
        >
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
            {lang === 'hi' ? 'नई घोषणा / जानकारी भेजें' : 'Broadcast Announcement / Info'}
          </h2>
          <div className="grid sm:grid-cols-3 gap-3">
            <input
              required
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={lang === 'hi' ? 'शीर्षक *' : 'Title *'}
              className="sm:col-span-2 h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as NotificationItem['category'])}
              className="h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            >
              <option value="announcement">{lang === 'hi' ? 'घोषणा (Announcement)' : 'Announcement'}</option>
              <option value="event">{lang === 'hi' ? 'कार्यक्रम (Program/Event)' : 'Program / Event'}</option>
              <option value="meeting">{lang === 'hi' ? 'मीटिंग (Meeting)' : 'Meeting'}</option>
              <option value="sermon">{lang === 'hi' ? 'उपदेश (Sermon)' : 'Sermon'}</option>
              <option value="verse">{lang === 'hi' ? 'दैनिक वचन (Bible Verse)' : 'Bible Verse'}</option>
            </select>
          </div>
          <textarea
            required
            maxLength={1000}
            rows={2}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={lang === 'hi' ? 'संक्षिप्त संदेश लिखें (पॉप-अप में दिखेगा) *' : 'Short summary shown in popup *'}
            className="w-full p-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
          />
          <textarea
            maxLength={4000}
            rows={3}
            value={fullDetails}
            onChange={(e) => setFullDetails(e.target.value)}
            placeholder={
              lang === 'hi'
                ? 'पूरी विस्तृत जानकारी (वैकल्पिक — खोलकर पढ़ने के लिए)'
                : 'Complete detailed information (optional — shown inside detail view)'
            }
            className="w-full p-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
          />
          <button
            type="submit"
            disabled={sending}
            className="px-5 py-2.5 rounded-xl bg-[#1E3A5F] text-white text-sm font-medium cursor-pointer disabled:opacity-60"
          >
            {sending
              ? lang === 'hi' ? 'भेजा जा रहा है...' : 'Sending...'
              : lang === 'hi' ? 'सभी को पॉप-अप सूचना भेजें' : 'Send Pop-up Notification'}
          </button>
        </form>
      )}

      <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] divide-y divide-[#EFECE6] dark:divide-[#262B32]">
        {chatAlerts.map((alert) => (
          <div
            key={alert.id}
            onClick={() => openChatAlert(alert)}
            className="p-5 flex items-start justify-between gap-4 bg-[#F0F7FF] dark:bg-[#172433] hover:bg-[#E4F0FC] dark:hover:bg-[#1C2D40] transition-colors cursor-pointer"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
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
                <span className="text-sm font-semibold text-[#181B20] dark:text-white">{alert.fromName}</span>
              </div>
              <p className="text-xs text-[#475060] dark:text-slate-300 line-clamp-2">{alert.preview}</p>
              <div className="text-[11px] text-[#78808E] pt-0.5 flex flex-wrap items-center gap-2">
                {alert.createdAt && (
                  <>
                    <span>{formatDate(alert.createdAt)}</span>
                    <span>·</span>
                  </>
                )}
                <span className="text-[#1E3A5F] dark:text-[#C59D5F] font-medium inline-flex items-center gap-1">
                  <MessageCircle className="w-3 h-3" /> {lang === 'hi' ? 'चैट खोलें' : 'Open Chat'}
                </span>
              </div>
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
          <div className="p-6 text-sm text-[#5B6270] flex items-center gap-2">
            <Bell className="w-4 h-4" />
            {lang === 'hi' ? 'कोई सूचना उपलब्ध नहीं है।' : 'No notifications yet.'}
          </div>
        ) : (
          notifications.map((n) => {
            const isRead = Boolean(uid && n.readBy?.includes(uid));
            const isAdminOnly = n.targetUserId === 'admins' || Boolean(n.isPrivate);
            return (
              <div
                key={n.id}
                onClick={() => openNotificationDetail(n)}
                className={`p-5 flex items-start justify-between gap-4 hover:bg-[#F8F9FA] dark:hover:bg-[#1C2026] transition-colors cursor-pointer ${
                  isRead ? 'opacity-75' : 'bg-[#F5F8FC]/60 dark:bg-[#1A212B]/35'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {!isRead && <span className="w-2 h-2 rounded-full bg-rose-600 shrink-0" />}
                    {n.isEmergency && (
                      <span className="px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold">
                        {lang === 'hi' ? 'आपातकालीन' : 'Emergency'}
                      </span>
                    )}
                    <span className="text-sm font-semibold text-[#181B20] dark:text-white">{n.title}</span>
                    {isAdminOnly && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-[#1E3A5F] dark:text-[#C59D5F]">
                        <Lock className="w-3 h-3" />
                        {lang === 'hi' ? 'केवल एडमिन (निजी)' : 'Admin Only'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#475060] dark:text-slate-300 line-clamp-2">{n.message}</p>
                  {n.metaPrimary && (
                    <div className="text-xs font-medium text-[#1E3A5F] dark:text-[#C59D5F]">{n.metaPrimary}</div>
                  )}
                  {n.isEmergency && (
                    <div className="pt-1 flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
                      {n.reminderStopped ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          <BellOff className="w-3.5 h-3.5" />
                          {lang === 'hi'
                            ? `एडमिन द्वारा सभी के लिए अलर्ट बंद${n.reminderStoppedBy ? ` (${n.reminderStoppedBy})` : ''}`
                            : `Reminder stopped for all by Admin${n.reminderStoppedBy ? ` (${n.reminderStoppedBy})` : ''}`}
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
                                onClick={() => void acceptEmergencyAlert(n)}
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
                              onClick={() => void stopEmergencyReminder(n)}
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
                  <div className="text-[11px] text-[#78808E] pt-0.5 flex flex-wrap items-center gap-2">
                    <span className="uppercase">{n.category}</span>
                    <span>·</span>
                    <span>{formatDate(n.createdAt)}</span>
                    <span>·</span>
                    <span>{isRead ? (lang === 'hi' ? 'पढ़ा गया' : 'Read') : lang === 'hi' ? 'नया' : 'Unread'}</span>
                    <span className="text-[#1E3A5F] dark:text-[#C59D5F] font-medium inline-flex items-center gap-1">
                      · <Eye className="w-3 h-3" /> {lang === 'hi' ? 'पूरी जानकारी खोलें' : 'Open Full Details'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                  {!isRead && (
                    <button
                      type="button"
                      onClick={() => void markNotificationRead(n.id)}
                      className="p-2 rounded-lg text-[#1E3A5F] dark:text-[#C59D5F] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      title={lang === 'hi' ? 'पढ़ा गया चिह्नित करें' : 'Mark read'}
                    >
                      <Check className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void deleteNotificationOnly(n)}
                    className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                    title={
                      lang === 'hi'
                        ? 'केवल सूचना अनुभाग से हटाएं (मूल कार्य सुरक्षित रहेगा)'
                        : 'Delete from notifications only'
                    }
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
