import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { auth, db } from './firebase';

const CACHE_TTL_MS = 60_000;

let cachedAvatarMap: Record<string, string> = {};
let cachedAt = 0;
let cachedForUid = '';
let inFlightPromise: Promise<Record<string, string>> | null = null;

/**
 * Quota-safe cached lookup of member profile DPs (`avatarUrl`) keyed by UID
 * using the non-PII `publicProfiles` collection (`status != 'deleted'`).
 */
export async function loadPublicAvatarMap(force = false): Promise<Record<string, string>> {
  const currentUid = auth.currentUser?.uid || '';
  if (!currentUid) return {};

  const now = Date.now();
  if (
    !force &&
    cachedForUid === currentUid &&
    now - cachedAt < CACHE_TTL_MS &&
    Object.keys(cachedAvatarMap).length > 0
  ) {
    return cachedAvatarMap;
  }

  if (inFlightPromise && !force) {
    return inFlightPromise;
  }

  inFlightPromise = (async () => {
    try {
      const snap = await getDocs(
        query(collection(db, 'publicProfiles'), where('status', '!=', 'deleted'), limit(500)),
      );
      const nextMap: Record<string, string> = {};
      snap.docs.forEach((docSnap) => {
        const data = docSnap.data() as { uid?: unknown; avatarUrl?: unknown };
        const uid = typeof data.uid === 'string' && data.uid ? data.uid : docSnap.id;
        const avatarUrl = typeof data.avatarUrl === 'string' ? data.avatarUrl.trim() : '';
        if (uid && avatarUrl) {
          nextMap[uid] = avatarUrl;
        }
      });
      cachedAvatarMap = nextMap;
      cachedAt = Date.now();
      cachedForUid = currentUid;
      return nextMap;
    } catch (error) {
      console.warn('Public avatar lookup skipped:', error);
      return cachedForUid === currentUid ? cachedAvatarMap : {};
    } finally {
      inFlightPromise = null;
    }
  })();

  return inFlightPromise;
}

export function resolveOwnerAvatar(
  ownerId: string | undefined,
  avatarMap: Record<string, string>,
  currentUid?: string | null,
  currentAvatarUrl?: string | null,
): string {
  if (!ownerId) return '';
  if (currentUid && ownerId === currentUid && currentAvatarUrl) {
    return currentAvatarUrl;
  }
  return avatarMap[ownerId] || '';
}
