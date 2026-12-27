import type { AppLang } from '../types/models';

export function formatLastSeen(
  iso: string | undefined | null,
  _lang: AppLang,
): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';

  const now = new Date();
  const seen = new Date(ts);
  const hh = String(seen.getHours()).padStart(2, '0');
  const mm = String(seen.getMinutes()).padStart(2, '0');
  const timeStr = `${hh}:${mm}`;

  const isSameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  if (isSameDay(seen, now)) {
    return `last seen today ${timeStr}`;
  }
  if (isSameDay(seen, yesterday)) {
    return `last seen yesterday ${timeStr}`;
  }

  const day = seen.getDate();
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months[seen.getMonth()] || '';
  if (seen.getFullYear() === now.getFullYear()) {
    return `last seen ${day} ${month} ${timeStr}`;
  }
  return `last seen ${day} ${month} ${seen.getFullYear()} ${timeStr}`;
}

export function resolveLastSeenIso(
  uid: string,
  profileLastSeenAt: string | undefined | null,
  profileUpdatedAt: string | undefined | null,
  lastSeenMap: Record<string, string>,
): string | undefined {
  const fromWs = lastSeenMap[uid];
  if (fromWs && profileLastSeenAt) {
    return Date.parse(fromWs) >= Date.parse(profileLastSeenAt)
      ? fromWs
      : profileLastSeenAt;
  }
  return fromWs || profileLastSeenAt || profileUpdatedAt || undefined;
}

export function getPresenceInfo(
  user: {
    uid: string;
    onlineVisibility?: boolean;
    lastSeenAt?: string;
    updatedAt?: string;
  } | null | undefined,
  onlineSet: Set<string>,
  lastSeenMap: Record<string, string>,
  lang: AppLang,
): { isOnline: boolean; label: string } {
  if (!user || user.onlineVisibility === false) {
    return { isOnline: false, label: '' };
  }
  if (onlineSet.has(user.uid)) {
    return { isOnline: true, label: lang === 'hi' ? 'ऑनलाइन' : 'online' };
  }
  const iso = resolveLastSeenIso(
    user.uid,
    user.lastSeenAt,
    user.updatedAt,
    lastSeenMap,
  );
  return { isOnline: false, label: formatLastSeen(iso, lang) };
}
