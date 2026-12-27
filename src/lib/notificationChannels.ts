// Per-channel notification preferences modeled after WhatsApp-style Android notification channels.
// Persisted in localStorage and mirrored to Cache Storage ('semariya-push-meta') so push-sw.js
// honors every toggle even when the app is completely closed or the screen is locked.

export type NotificationChannelId =
  | 'messages'
  | 'calls'
  | 'emergency'
  | 'prayers'
  | 'fellowship'
  | 'media'
  | 'reminders'
  | 'other';

export interface NotificationChannelPref {
  enabled: boolean;
  banner: boolean;
  ringtone: boolean;
  vibrate: boolean;
}

export type NotificationChannelPrefs = Record<NotificationChannelId, NotificationChannelPref>;

export interface NotificationChannelMeta {
  id: NotificationChannelId;
  group: 'primary' | 'other';
  titleEn: string;
  titleHi: string;
  defaultPref: NotificationChannelPref;
}

export const NOTIFICATION_CHANNELS: NotificationChannelMeta[] = [
  {
    id: 'messages',
    group: 'primary',
    titleEn: 'Message notifications',
    titleHi: 'संदेश सूचनाएं (Message notifications)',
    defaultPref: { enabled: true, banner: true, ringtone: true, vibrate: true },
  },
  {
    id: 'calls',
    group: 'other',
    titleEn: 'Incoming call alerts',
    titleHi: 'आने वाली कॉल अलर्ट (Calls)',
    defaultPref: { enabled: true, banner: true, ringtone: true, vibrate: true },
  },
  {
    id: 'emergency',
    group: 'other',
    titleEn: 'Critical emergency prayer alerts',
    titleHi: 'आपातकालीन प्रार्थना अलर्ट (30s Reminder)',
    defaultPref: { enabled: true, banner: true, ringtone: true, vibrate: true },
  },
  {
    id: 'prayers',
    group: 'other',
    titleEn: 'Prayer requests',
    titleHi: 'प्रार्थना निवेदन (Prayer requests)',
    defaultPref: { enabled: true, banner: true, ringtone: true, vibrate: true },
  },
  {
    id: 'fellowship',
    group: 'other',
    titleEn: 'Mitra & group requests',
    titleHi: 'मित्र और समूह अनुरोध',
    defaultPref: { enabled: true, banner: true, ringtone: true, vibrate: true },
  },
  {
    id: 'media',
    group: 'other',
    titleEn: 'Media & sermons',
    titleHi: 'मीडिया और उपदेश (Sermons)',
    defaultPref: { enabled: true, banner: true, ringtone: true, vibrate: true },
  },
  {
    id: 'reminders',
    group: 'other',
    titleEn: 'Reminders & daily verse',
    titleHi: 'रिमाइंडर और दैनिक वचन',
    defaultPref: { enabled: true, banner: true, ringtone: true, vibrate: true },
  },
  {
    id: 'other',
    group: 'other',
    titleEn: 'Other notifications',
    titleHi: 'अन्य सूचनाएं',
    defaultPref: { enabled: true, banner: true, ringtone: true, vibrate: true },
  },
];

const STORAGE_KEY = 'semariya_notif_channels_v2';
const CACHE_NAME = 'semariya-push-meta';
const CACHE_PATH = '/__push_channels__';

export function getDefaultNotificationChannels(): NotificationChannelPrefs {
  const out = {} as NotificationChannelPrefs;
  for (const ch of NOTIFICATION_CHANNELS) {
    out[ch.id] = { ...ch.defaultPref };
  }
  return out;
}

export function loadNotificationChannels(): NotificationChannelPrefs {
  const defaults = getDefaultNotificationChannels();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<NotificationChannelId, Partial<NotificationChannelPref>>>;
    for (const ch of NOTIFICATION_CHANNELS) {
      const saved = parsed[ch.id];
      if (saved && typeof saved === 'object') {
        defaults[ch.id] = {
          enabled: typeof saved.enabled === 'boolean' ? saved.enabled : ch.defaultPref.enabled,
          banner: typeof saved.banner === 'boolean' ? saved.banner : ch.defaultPref.banner,
          ringtone: typeof saved.ringtone === 'boolean' ? saved.ringtone : ch.defaultPref.ringtone,
          vibrate: typeof saved.vibrate === 'boolean' ? saved.vibrate : ch.defaultPref.vibrate,
        };
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return defaults;
}

export async function syncNotificationChannelsToSW(prefs: NotificationChannelPrefs): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    const cache = await caches.open(CACHE_NAME);
    await cache.put(
      CACHE_PATH,
      new Response(JSON.stringify(prefs), { headers: { 'Content-Type': 'application/json' } }),
    );
  } catch {
    // ignore cache errors in restricted iframes
  }
}

export function saveNotificationChannels(prefs: NotificationChannelPrefs): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage quota errors
    }
  }
  void syncNotificationChannelsToSW(prefs);
}

export function getChannelPref(id: NotificationChannelId): NotificationChannelPref {
  return loadNotificationChannels()[id];
}

export function resolveChannelIdForCategory(category?: string): NotificationChannelId {
  switch ((category || '').toLowerCase()) {
    case 'call':
      return 'calls';
    case 'emergency':
    case 'emergency_prayer':
      return 'emergency';
    case 'prayer':
      return 'prayers';
    case 'message':
    case 'chat':
      return 'messages';
    case 'friend_request':
    case 'fellowship':
    case 'group':
      return 'fellowship';
    case 'sermon':
    case 'media':
    case 'meeting':
      return 'media';
    case 'verse':
    case 'event':
    case 'reminder':
      return 'reminders';
    default:
      return 'other';
  }
}

export function formatChannelSubtitle(pref: NotificationChannelPref, lang: 'hi' | 'en'): string {
  if (!pref.enabled) {
    return lang === 'hi' ? 'बंद (Off)' : 'Off';
  }
  if (!pref.banner && !pref.ringtone && !pref.vibrate) {
    return lang === 'hi' ? 'साइलेंट नोटिफिकेशन' : 'Silent notifications';
  }
  const parts: string[] = [lang === 'hi' ? 'नोटिफिकेशन ड्रॉअर' : 'Notification Drawer'];
  if (pref.banner) parts.push(lang === 'hi' ? 'बैनर' : 'Banner');
  if (pref.ringtone) parts.push(lang === 'hi' ? 'रिंगटोन' : 'Ringtone');
  if (pref.vibrate) parts.push(lang === 'hi' ? 'वाइब्रेट' : 'Vibrate');
  return parts.join(', ');
}
