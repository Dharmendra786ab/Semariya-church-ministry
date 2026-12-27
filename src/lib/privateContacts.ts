import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import type { ContactEntityType } from '../types/models';

export function makePrivateContactDocId(entityType: ContactEntityType, entityId: string): string {
  const safeType = String(entityType || 'other').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeId = String(entityId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return `${safeType}_${safeId}`.slice(0, 128);
}

/**
 * Stores a submitted contact mobile number in the strictly Admin-only `privateContacts` collection.
 * No-ops if `mobile` is blank. Works for both initial creation and owner/admin edits without requiring read access.
 */
export async function savePrivateContact(params: {
  ownerId: string;
  entityType: ContactEntityType;
  entityId: string;
  mobile: string;
}): Promise<void> {
  const cleanMobile = (params.mobile || '').trim().slice(0, 25);
  const cleanOwnerId = (params.ownerId || '').trim().slice(0, 128);
  const cleanEntityId = (params.entityId || '').trim().slice(0, 128);
  if (!cleanMobile || !cleanOwnerId || !cleanEntityId) return;

  const docId = makePrivateContactDocId(params.entityType, cleanEntityId);
  const ref = doc(db, 'privateContacts', docId);
  const now = new Date().toISOString();

  try {
    await setDoc(ref, {
      ownerId: cleanOwnerId,
      entityType: params.entityType,
      entityId: cleanEntityId,
      mobile: cleanMobile,
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    // If doc already exists on edit and createdAt is immutable in rules, update mobile + updatedAt cleanly
    try {
      await updateDoc(ref, {
        mobile: cleanMobile,
        updatedAt: now,
      });
    } catch {
      console.warn('Could not persist private contact mobile:', err);
    }
  }
}

/**
 * Loads `entityId -> mobile` strictly for Admin / Super Admin users.
 * Returns an empty map immediately for non-admins (including Pastors and Members) so no unauthorized read occurs.
 */
export async function loadPrivateContactsMap(
  isAdmin: boolean,
  entityType?: ContactEntityType,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!isAdmin) return map;

  try {
    const q = entityType
      ? query(collection(db, 'privateContacts'), where('entityType', '==', entityType), limit(350))
      : query(collection(db, 'privateContacts'), limit(500));
    const snap = await getDocs(q);
    snap.docs.forEach((d) => {
      const data = d.data() as { entityType?: string; entityId?: string; mobile?: string };
      if (!data.entityId || !data.mobile) return;
      const key = entityType ? data.entityId : `${data.entityType || 'other'}:${data.entityId}`;
      map.set(key, data.mobile);
    });
  } catch (err) {
    console.warn('Private contacts load warning:', err);
  }
  return map;
}

export async function loadSinglePrivateContact(
  isAdmin: boolean,
  entityType: ContactEntityType,
  entityId?: string,
): Promise<string> {
  if (!isAdmin || !entityId) return '';
  try {
    const docId = makePrivateContactDocId(entityType, entityId);
    const snap = await getDoc(doc(db, 'privateContacts', docId));
    if (snap.exists()) {
      const data = snap.data() as { mobile?: string };
      return typeof data.mobile === 'string' ? data.mobile : '';
    }
  } catch {
    // ignore
  }
  return '';
}

export async function deletePrivateContact(
  isAdmin: boolean,
  entityType: ContactEntityType,
  entityId: string,
): Promise<void> {
  if (!isAdmin || !entityId) return;
  try {
    const docId = makePrivateContactDocId(entityType, entityId);
    await deleteDoc(doc(db, 'privateContacts', docId));
  } catch {
    // ignore if doc doesn't exist
  }
}
