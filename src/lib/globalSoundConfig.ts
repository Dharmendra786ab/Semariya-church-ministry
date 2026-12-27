import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import {
  applyActiveSoundSelection,
  CALL_RINGTONE_LIBRARY,
  DEFAULT_GLOBAL_SOUND_SELECTION,
  MESSAGE_TONE_LIBRARY,
  NOTIFICATION_TONE_LIBRARY,
  REMINDER_TONE_LIBRARY,
  type GlobalSoundSelection,
} from './soundAlerts';

const SOUND_CONFIG_STORAGE_KEY = 'semariya_global_sound_settings_v1';
const SOUND_CONFIG_DOC_ID = 'soundSettings';

export interface GlobalSoundSettings extends GlobalSoundSelection {
  updatedAt: string;
  updatedBy?: string;
  updatedByName?: string;
}

function normalizeSoundSettings(raw?: Partial<GlobalSoundSettings> | null): GlobalSoundSettings {
  const safeCall = CALL_RINGTONE_LIBRARY.some((p) => p.id === raw?.callRingtoneId)
    ? (raw!.callRingtoneId as string)
    : DEFAULT_GLOBAL_SOUND_SELECTION.callRingtoneId;
  const safeNotif = NOTIFICATION_TONE_LIBRARY.some((p) => p.id === raw?.notificationToneId)
    ? (raw!.notificationToneId as string)
    : DEFAULT_GLOBAL_SOUND_SELECTION.notificationToneId;
  const safeReminder = REMINDER_TONE_LIBRARY.some((p) => p.id === raw?.reminderToneId)
    ? (raw!.reminderToneId as string)
    : DEFAULT_GLOBAL_SOUND_SELECTION.reminderToneId;
  const safeMsg = MESSAGE_TONE_LIBRARY.some((p) => p.id === raw?.messageToneId)
    ? (raw!.messageToneId as string)
    : DEFAULT_GLOBAL_SOUND_SELECTION.messageToneId;

  return {
    callRingtoneId: safeCall,
    notificationToneId: safeNotif,
    reminderToneId: safeReminder,
    messageToneId: safeMsg,
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : '',
    ...(typeof raw?.updatedBy === 'string' ? { updatedBy: raw.updatedBy } : {}),
    ...(typeof raw?.updatedByName === 'string' ? { updatedByName: raw.updatedByName } : {}),
  };
}

export function loadCachedGlobalSoundSettings(): GlobalSoundSettings {
  if (typeof window === 'undefined') {
    return normalizeSoundSettings(null);
  }
  try {
    const raw = window.localStorage.getItem(SOUND_CONFIG_STORAGE_KEY);
    if (!raw) return normalizeSoundSettings(null);
    return normalizeSoundSettings(JSON.parse(raw) as Partial<GlobalSoundSettings>);
  } catch {
    return normalizeSoundSettings(null);
  }
}

function persistCachedGlobalSoundSettings(settings: GlobalSoundSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOUND_CONFIG_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function applyAndCacheGlobalSoundSettings(raw?: Partial<GlobalSoundSettings> | null): GlobalSoundSettings {
  const normalized = normalizeSoundSettings(raw);
  applyActiveSoundSelection(normalized);
  persistCachedGlobalSoundSettings(normalized);
  return normalized;
}

/**
 * Live listener on Firestore appConfig/soundSettings (readable by all users, writable only by Admin).
 * Immediately updates every connected user's active call ringtone & tones when Admin applies changes.
 */
export function subscribeGlobalSoundSettings(
  onUpdate?: (settings: GlobalSoundSettings) => void,
): () => void {
  // Apply cached choice immediately before Firestore snapshot returns
  const initial = applyAndCacheGlobalSoundSettings(loadCachedGlobalSoundSettings());
  onUpdate?.(initial);

  return onSnapshot(
    doc(db, 'appConfig', SOUND_CONFIG_DOC_ID),
    (snap) => {
      if (!snap.exists()) {
        const def = applyAndCacheGlobalSoundSettings(null);
        onUpdate?.(def);
        return;
      }
      const next = applyAndCacheGlobalSoundSettings(snap.data() as Partial<GlobalSoundSettings>);
      onUpdate?.(next);
    },
    (err) => {
      console.warn('Global sound settings listener fallback to cache:', err);
    },
  );
}

/** Admin-only write to Firestore appConfig/soundSettings that broadcasts to ALL users in real time. */
export async function saveGlobalSoundSettings(
  selection: GlobalSoundSelection,
  adminUid: string,
  adminName: string,
): Promise<GlobalSoundSettings> {
  const payload: GlobalSoundSettings = {
    ...normalizeSoundSettings(selection),
    updatedAt: new Date().toISOString(),
    updatedBy: adminUid.slice(0, 128),
    updatedByName: (adminName || 'Admin').slice(0, 120),
  };
  await setDoc(doc(db, 'appConfig', SOUND_CONFIG_DOC_ID), payload);
  applyAndCacheGlobalSoundSettings(payload);
  return payload;
}

export function getSoundPresetLabel(
  kind: 'call' | 'notification' | 'reminder' | 'message',
  id: string,
  lang: 'hi' | 'en',
): string {
  const list =
    kind === 'call'
      ? CALL_RINGTONE_LIBRARY
      : kind === 'notification'
        ? NOTIFICATION_TONE_LIBRARY
        : kind === 'reminder'
          ? REMINDER_TONE_LIBRARY
          : MESSAGE_TONE_LIBRARY;
  const preset = list.find((p) => p.id === id) || list[0];
  return lang === 'hi' ? preset.labelHi : preset.labelEn;
}
