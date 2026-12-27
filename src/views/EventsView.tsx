import React, { useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  increment,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Calendar,
  CheckCircle2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { formatDate, softDeleteToRecycleBin } from '../lib/utils';
import { broadcastNotificationWithPush } from '../lib/backgroundPush';
import { useApp } from '../components/AppContext';
import type { AttendanceRecord, ChurchEvent, PublicProfile } from '../types/models';

const EVENT_BANNER = '/src/assets/images/semariya_community_event_1797777937077.jpg';

export const EventsView: React.FC = () => {
  const { firebaseUser, profile, isPastorOrAdmin, lang, notify } = useApp();
  const [events, setEvents] = useState<ChurchEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(true);
  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [loadingAttendance, setLoadingAttendance] = useState(false);
  const [members, setMembers] = useState<PublicProfile[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyMemberUid, setBusyMemberUid] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [eventDate, setEventDate] = useState(new Date().toISOString().slice(0, 10));
  const [eventTime, setEventTime] = useState('10:00');
  const [location, setLocation] = useState('Semariya Church Ministry Sanctuary');
  const [description, setDescription] = useState('');

  const selectedEvent = events.find((e) => e.id === selectedEventId) || null;

  const loadEvents = useCallback(async () => {
    if (!firebaseUser) return;
    setLoadingEvents(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'events'), where('isDeleted', '==', false), limit(60)),
      );
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ChurchEvent, 'id'>) }))
        .sort((a, b) => (a.eventDate || '').localeCompare(b.eventDate || ''));
      setEvents(list);
      setSelectedEventId((prev) => (prev && list.some((e) => e.id === prev) ? prev : list[0]?.id || ''));
    } catch (err) {
      console.error('Events load error:', err);
      notify(
        lang === 'hi'
          ? 'कार्यक्रम लोड नहीं हो सके। कृपया पुनः प्रयास करें।'
          : 'Could not load events. Please try again.',
        'error',
      );
    } finally {
      setLoadingEvents(false);
    }
  }, [firebaseUser, lang, notify]);

  const loadAttendance = useCallback(
    async (eventId: string) => {
      if (!eventId || !firebaseUser) {
        setAttendance([]);
        return;
      }
      setLoadingAttendance(true);
      try {
        const q = isPastorOrAdmin
          ? query(collection(db, 'events', eventId, 'attendance'), limit(200))
          : query(
              collection(db, 'events', eventId, 'attendance'),
              where('uid', '==', firebaseUser.uid),
              limit(5),
            );
        const snap = await getDocs(q);
        setAttendance(
          snap.docs
            .map((d) => d.data() as AttendanceRecord)
            .sort((a, b) => (b.markedAt || '').localeCompare(a.markedAt || '')),
        );
      } catch (err) {
        console.error('Attendance load error:', err);
        setAttendance([]);
      } finally {
        setLoadingAttendance(false);
      }
    },
    [firebaseUser, isPastorOrAdmin],
  );

  const loadMembersDirectory = useCallback(async () => {
    if (!firebaseUser || !isPastorOrAdmin) return;
    try {
      const snap = await getDocs(
        query(collection(db, 'publicProfiles'), where('status', '!=', 'deleted'), limit(200)),
      );
      setMembers(
        snap.docs
          .map((d) => d.data() as PublicProfile)
          .sort((a, b) => (a.fullName || '').localeCompare(b.fullName || '')),
      );
    } catch (err) {
      console.warn('Events member directory skipped:', err);
    }
  }, [firebaseUser, isPastorOrAdmin]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  useEffect(() => {
    if (selectedEventId) {
      loadAttendance(selectedEventId);
    } else {
      setAttendance([]);
    }
  }, [selectedEventId, loadAttendance]);

  useEffect(() => {
    loadMembersDirectory();
  }, [loadMembersDirectory]);

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isPastorOrAdmin) return;

    const cleanTitle = title.trim().slice(0, 160);
    const cleanDesc = description.trim().slice(0, 1200);
    const cleanLoc = location.trim().slice(0, 200);
    const cleanDate = eventDate.trim().slice(0, 20);
    const cleanTime = eventTime.trim().slice(0, 20);

    if (cleanTitle.length < 2) {
      notify(
        lang === 'hi'
          ? 'कार्यक्रम का नाम कम से कम 2 अक्षरों का होना चाहिए।'
          : 'Event title must be at least 2 characters.',
        'error',
      );
      return;
    }
    if (!cleanLoc) {
      notify(
        lang === 'hi' ? 'कृपया कार्यक्रम का स्थान लिखें।' : 'Please enter event location.',
        'error',
      );
      return;
    }

    setSubmitting(true);
    try {
      const now = new Date().toISOString();
      const created = await addDoc(collection(db, 'events'), {
        title: cleanTitle,
        description: cleanDesc,
        eventDate: cleanDate,
        eventTime: cleanTime,
        location: cleanLoc,
        creatorId: firebaseUser.uid,
        attendanceCount: 0,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      });

      const createdNotif = await addDoc(collection(db, 'notifications'), {
        title: `${lang === 'hi' ? 'नया कार्यक्रम' : 'Event'}: ${cleanTitle}`.slice(0, 160),
        message: `${cleanDate} · ${cleanTime} · ${cleanLoc}`.slice(0, 1000),
        fullDetails: [
          `${lang === 'hi' ? 'कार्यक्रम' : 'Event'}: ${cleanTitle}`,
          `${lang === 'hi' ? 'दिनांक व समय' : 'Date & Time'}: ${cleanDate} · ${cleanTime}`,
          `${lang === 'hi' ? 'स्थान' : 'Location'}: ${cleanLoc}`,
          cleanDesc ? `\n${cleanDesc}` : '',
        ]
          .filter(Boolean)
          .join('\n')
          .slice(0, 4000),
        metaPrimary: `${cleanDate} · ${cleanTime}`.slice(0, 240),
        metaSecondary: cleanLoc.slice(0, 300),
        category: 'event',
        sourceType: 'event',
        sourceId: created.id,
        targetUserId: 'all',
        isPrivate: false,
        authorId: firebaseUser.uid,
        authorName: (profile?.fullName || firebaseUser.displayName || 'Pastor').slice(0, 120),
        readBy: [],
        dismissedBy: [],
        isDeleted: false,
        createdAt: now,
      }).catch(() => null);

      broadcastNotificationWithPush({
        title: `Upcoming Event: ${cleanTitle}`,
        body: `${lang === 'hi' ? 'नया कार्यक्रम' : 'Event'}: ${cleanTitle} (${cleanDate} · ${cleanTime})`.slice(0, 180),
        category: 'event',
        excludeUid: firebaseUser.uid,
        notifId: createdNotif?.id,
      });

      setTitle('');
      setDescription('');
      setSelectedEventId(created.id);
      notify(
        lang === 'hi'
          ? 'कार्यक्रम सफलतापूर्वक जोड़ा और सभी को सूचित किया गया।'
          : 'Event created and members notified.',
        'success',
      );
      await loadEvents();
    } catch (err) {
      console.error('Create event error:', err);
      const code = (err as { code?: string })?.code || '';
      const raw = err instanceof Error ? err.message : String(err);
      if (code === 'permission-denied' || raw.toLowerCase().includes('insufficient permissions')) {
        notify(
          lang === 'hi'
            ? 'कार्यक्रम जोड़ने के लिए एडमिन या पास्टर अनुमति आवश्यक है। कृपया दोबारा लॉग इन करें।'
            : 'Admin or Pastor permission is required to create events. Please sign in again.',
          'error',
        );
      } else {
        notify(
          lang === 'hi' ? 'कार्यक्रम जोड़ा नहीं जा सका।' : 'Could not create event.',
          'error',
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkAttendance = async (
    evt: ChurchEvent,
    targetUid: string,
    targetName: string,
    status: AttendanceRecord['status'],
  ) => {
    if (!firebaseUser) return;
    setBusyMemberUid(targetUid);
    try {
      const existingRec = attendance.find((a) => a.uid === targetUid && evt.id === selectedEventId);
      await setDoc(doc(db, 'events', evt.id, 'attendance', targetUid), {
        uid: targetUid,
        fullName: (targetName || 'Member').trim().slice(0, 120) || 'Member',
        status,
        markedBy: firebaseUser.uid,
        markedAt: new Date().toISOString(),
      });

      if (isPastorOrAdmin && status === 'present' && existingRec?.status !== 'present') {
        await updateDoc(doc(db, 'events', evt.id), {
          attendanceCount: increment(1),
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      } else if (isPastorOrAdmin && existingRec?.status === 'present' && status !== 'present' && (evt.attendanceCount || 0) > 0) {
        await updateDoc(doc(db, 'events', evt.id), {
          attendanceCount: increment(-1),
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }

      notify(
        status === 'present'
          ? lang === 'hi' ? 'उपस्थिति (उपस्थित) दर्ज हो गई।' : 'Marked Present.'
          : status === 'absent'
          ? lang === 'hi' ? 'अनुपस्थित दर्ज किया गया।' : 'Marked Absent.'
          : lang === 'hi' ? 'अवकाश/क्षमा दर्ज किया गया।' : 'Marked Excused.',
        'success',
      );
      setSelectedEventId(evt.id);
      await loadAttendance(evt.id);
      if (isPastorOrAdmin) {
        await loadEvents();
      }
    } catch (err) {
      console.error('Attendance error:', err);
      notify(
        lang === 'hi' ? 'उपस्थिति दर्ज नहीं हो सकी। कृपया पुनः प्रयास करें।' : 'Could not mark attendance.',
        'error',
      );
    } finally {
      setBusyMemberUid(null);
    }
  };

  const handleDeleteEvent = async (ev: ChurchEvent) => {
    if (!firebaseUser || !profile || !isPastorOrAdmin) return;
    try {
      await softDeleteToRecycleBin({
        collectionName: 'events',
        docId: ev.id,
        title: `Event: ${ev.title}`,
        deletedBy: firebaseUser.uid,
        deletedByName: profile.fullName || 'Pastor',
      });
      notify(lang === 'hi' ? 'कार्यक्रम रीसायकल बिन में भेजा गया।' : 'Event moved to Recycle Bin.', 'info');
      await loadEvents();
    } catch (err) {
      console.error('Event delete error:', err);
      notify(lang === 'hi' ? 'कार्यक्रम हटाया नहीं जा सका।' : 'Could not delete event.', 'error');
    }
  };

  const myAttendance = attendance.find((a) => a.uid === firebaseUser?.uid);
  const presentCount = attendance.filter((a) => a.status === 'present').length;
  const filteredMembers = members.filter((m) => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (m.fullName || '').toLowerCase().includes(q) ||
      (m.memberCode || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="relative rounded-2xl overflow-hidden h-44 bg-[#1E3A5F]">
        <img src={EVENT_BANNER} alt="Church Events" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent" />
        <div className="absolute bottom-5 left-6 right-6 text-white flex items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-3xl font-bold">
              {lang === 'hi' ? 'कार्यक्रम एवं उपस्थिति' : 'Church Events & Attendance'}
            </h1>
            <p className="text-xs text-slate-200 mt-1">
              {lang === 'hi'
                ? 'आगामी संगति, आराधना कार्यक्रम और उपस्थिति रिकॉर्ड।'
                : 'Upcoming gatherings, worship services, and attendance tracking.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              loadEvents();
              if (selectedEventId) loadAttendance(selectedEventId);
            }}
            disabled={loadingEvents}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur-sm text-white text-xs font-medium cursor-pointer shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingEvents ? 'animate-spin' : ''}`} />
            {lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}
          </button>
        </div>
      </div>

      {isPastorOrAdmin && (
        <form
          onSubmit={handleCreateEvent}
          className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3"
        >
          <h2 className="text-base font-semibold flex items-center gap-2 text-[#181B20] dark:text-white">
            <Plus className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
            {lang === 'hi' ? 'नया कार्यक्रम जोड़ें' : 'Create Church Event'}
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              required
              minLength={2}
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={lang === 'hi' ? 'कार्यक्रम का नाम *' : 'Event title *'}
              className="h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
            <input
              type="date"
              required
              value={eventDate}
              onChange={(e) => setEventDate(e.target.value)}
              className="h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
            <input
              type="time"
              required
              value={eventTime}
              onChange={(e) => setEventTime(e.target.value)}
              className="h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
            <input
              required
              maxLength={200}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder={lang === 'hi' ? 'स्थान *' : 'Location *'}
              className="h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
          </div>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              maxLength={1200}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={lang === 'hi' ? 'कार्यक्रम का विवरण (वैकल्पिक)' : 'Event description (optional)'}
              className="flex-1 h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
            <button
              type="submit"
              disabled={submitting}
              className="px-5 h-10 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-sm font-medium cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {submitting
                ? lang === 'hi' ? 'जोड़ा जा रहा है...' : 'Publishing...'
                : lang === 'hi' ? 'कार्यक्रम प्रकाशित करें' : 'Publish & Notify'}
            </button>
          </div>
        </form>
      )}

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-3">
          {loadingEvents ? (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 text-sm text-[#5B6270]">
              {lang === 'hi' ? 'कार्यक्रम लोड हो रहे हैं...' : 'Loading events...'}
            </div>
          ) : events.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 text-sm text-[#5B6270]">
              {isPastorOrAdmin
                ? lang === 'hi'
                  ? 'अभी कोई कार्यक्रम नहीं है। ऊपर दिए गए फ़ॉर्म से नया कार्यक्रम जोड़ें।'
                  : 'No events yet. Create your first event using the form above.'
                : lang === 'hi'
                ? 'अभी कोई आगामी कार्यक्रम नहीं है।'
                : 'No upcoming events yet.'}
            </div>
          ) : (
            events.map((ev) => {
              const isSelected = selectedEvent?.id === ev.id;
              const checkedInThis = isSelected && myAttendance?.status === 'present';
              return (
                <div
                  key={ev.id}
                  onClick={() => setSelectedEventId(ev.id)}
                  className={`rounded-2xl border p-5 cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-white dark:bg-[#1E2530] border-[#1E3A5F] dark:border-[#C59D5F]'
                      : 'bg-white dark:bg-[#191C20] border-[#E7E1D7] dark:border-[#2A2E35]'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-[#181B20] dark:text-white">
                        {ev.title}
                      </h3>
                      <div className="text-xs text-[#5B6270] dark:text-slate-400 mt-1 flex flex-wrap items-center gap-3">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" /> {ev.eventDate} · {ev.eventTime}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5" /> {ev.location}
                        </span>
                        <span className="inline-flex items-center gap-1 font-medium text-[#1E3A5F] dark:text-[#C59D5F]">
                          <Users className="w-3.5 h-3.5" />
                          {lang === 'hi'
                            ? `उपस्थिति: ${isSelected && isPastorOrAdmin ? presentCount : ev.attendanceCount || 0}`
                            : `Attendance: ${isSelected && isPastorOrAdmin ? presentCount : ev.attendanceCount || 0}`}
                        </span>
                      </div>
                      {ev.description && (
                        <p className="text-xs text-[#475060] dark:text-slate-300 mt-2 whitespace-pre-wrap leading-relaxed">
                          {ev.description}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyMemberUid === firebaseUser?.uid}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (firebaseUser) {
                            handleMarkAttendance(
                              ev,
                              firebaseUser.uid,
                              profile?.fullName || firebaseUser.displayName || 'Member',
                              'present',
                            );
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium cursor-pointer whitespace-nowrap disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {checkedInThis
                          ? lang === 'hi' ? 'उपस्थित दर्ज' : 'Checked In'
                          : lang === 'hi' ? 'उपस्थिति दर्ज करें' : 'Check In'}
                      </button>
                      {isPastorOrAdmin && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteEvent(ev);
                          }}
                          className="p-2 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                          title={lang === 'hi' ? 'हटाएं' : 'Delete'}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3">
            <h2 className="text-sm font-semibold flex items-center gap-2 text-[#181B20] dark:text-white">
              <Users className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
              {selectedEvent
                ? `${selectedEvent.title} — ${lang === 'hi' ? 'उपस्थिति' : 'Attendance'}`
                : lang === 'hi' ? 'उपस्थिति विवरण' : 'Attendance Roster'}
            </h2>
            {loadingAttendance ? (
              <p className="text-xs text-[#5B6270]">{lang === 'hi' ? 'लोड हो रहा है...' : 'Loading...'}</p>
            ) : attendance.length === 0 ? (
              <p className="text-xs text-[#5B6270]">
                {lang === 'hi'
                  ? 'इस कार्यक्रम के लिए अभी कोई उपस्थिति दर्ज नहीं है।'
                  : 'No attendance records yet for this event.'}
              </p>
            ) : (
              <div className="divide-y divide-[#EFECE6] dark:divide-[#262B32] max-h-72 overflow-y-auto">
                {attendance.map((rec) => (
                  <div key={rec.uid} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{rec.fullName}</div>
                      <div className="text-[11px] text-[#78808E]">{formatDate(rec.markedAt)}</div>
                    </div>
                    <span
                      className={`capitalize font-medium shrink-0 ${
                        rec.status === 'present'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : rec.status === 'absent'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {rec.status === 'present'
                        ? lang === 'hi' ? 'उपस्थित' : 'Present'
                        : rec.status === 'absent'
                        ? lang === 'hi' ? 'अनुपस्थित' : 'Absent'
                        : lang === 'hi' ? 'अवकाश' : 'Excused'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {isPastorOrAdmin && selectedEvent && (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-3">
              <h3 className="text-sm font-semibold flex items-center gap-2 text-[#181B20] dark:text-white">
                <UserCheck className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                {lang === 'hi' ? 'सदस्यों की उपस्थिति लगाएं' : 'Mark Member Attendance'}
              </h3>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#78808E] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder={lang === 'hi' ? 'नाम या SMR ID से खोजें...' : 'Search by name or SMR ID...'}
                  className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                />
              </div>
              <div className="divide-y divide-[#EFECE6] dark:divide-[#262B32] max-h-72 overflow-y-auto">
                {filteredMembers.length === 0 ? (
                  <p className="py-3 text-xs text-[#5B6270]">
                    {lang === 'hi' ? 'कोई सदस्य नहीं मिला।' : 'No members found.'}
                  </p>
                ) : (
                  filteredMembers.map((m) => {
                    const rec = attendance.find((a) => a.uid === m.uid);
                    const busy = busyMemberUid === m.uid;
                    return (
                      <div key={m.uid} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium truncate">{m.fullName}</div>
                          <div className="text-[10px] font-mono text-[#78808E]">{m.memberCode}</div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {(['present', 'absent', 'excused'] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              disabled={busy}
                              onClick={() => handleMarkAttendance(selectedEvent, m.uid, m.fullName, st)}
                              className={`px-2 py-1 rounded-md text-[10px] font-medium cursor-pointer disabled:opacity-50 ${
                                rec?.status === st
                                  ? st === 'present'
                                    ? 'bg-emerald-800 text-white'
                                    : st === 'absent'
                                    ? 'bg-red-700 text-white'
                                    : 'bg-amber-700 text-white'
                                  : 'bg-slate-100 dark:bg-[#121417] text-[#475060] dark:text-slate-300'
                              }`}
                            >
                              {st === 'present'
                                ? lang === 'hi' ? 'P' : 'P'
                                : st === 'absent'
                                ? lang === 'hi' ? 'A' : 'A'
                                : lang === 'hi' ? 'E' : 'E'}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
