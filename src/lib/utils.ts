import { addDoc, collection, doc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';

export function makeId(prefix = 'doc'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function generateMemberCode(uid: string): string {
  const clean = uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6);
  const hash = Array.from(uid).reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 999, 100);
  return `SMR-${clean || 'MEM'}${String(hash).padStart(3, '0')}`;
}

export function generateReceiptNumber(kind: 'donation' | 'tithing'): string {
  const prefix = kind === 'tithing' ? 'DSH' : 'DAN';
  const ymd = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${ymd}-${rand}`;
}

export function formatDate(iso: string | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatTime(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function isSafeUrl(url: string | undefined): boolean {
  if (!url) return false;
  if (url.startsWith('/api/files/') || url.startsWith('/src/assets/')) return true;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(url)) return true;
  if (url.startsWith('blob:')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export type MediaKind = 'image' | 'video' | 'audio' | 'pdf' | 'file';

export function inferMediaKind(mimeType?: string, name?: string, url?: string): MediaKind {
  const mime = (mimeType || '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf') return 'pdf';

  const sample = `${name || ''} ${(url || '').split('?')[0]}`.toLowerCase();
  if (/\.(jpg|jpeg|png|webp|gif|heic|heif|bmp)$/.test(sample)) return 'image';
  if (/\.(mp4|webm|mov|3gp|mkv|m4v)$/.test(sample)) return 'video';
  if (/\.(mp3|m4a|aac|amr|wav|ogg|opus)$/.test(sample)) return 'audio';
  if (/\.pdf$/.test(sample)) return 'pdf';
  if (sample.startsWith('data:image/')) return 'image';
  return 'file';
}

export async function logActivity(params: {
  actorId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
}): Promise<void> {
  try {
    await addDoc(collection(db, 'activityLogs'), {
      actorId: params.actorId,
      actorName: params.actorName.slice(0, 120),
      action: params.action.slice(0, 100),
      entityType: params.entityType.slice(0, 80),
      entityId: params.entityId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) || 'item',
      summary: params.summary.slice(0, 500),
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('Activity log write skipped:', err);
  }
}

export async function softDeleteToRecycleBin(params: {
  collectionName: string;
  docId: string;
  title: string;
  deletedBy: string;
  deletedByName: string;
}): Promise<void> {
  const now = new Date().toISOString();
  const targetRef = doc(db, params.collectionName, params.docId);
  await updateDoc(targetRef, { isDeleted: true, updatedAt: now });
  const binId = `${params.collectionName}_${params.docId}`.slice(0, 128);
  try {
    await setDoc(doc(db, 'recycleBin', binId), {
      collectionName: params.collectionName,
      docId: params.docId,
      title: params.title.slice(0, 200),
      deletedBy: params.deletedBy,
      deletedByName: params.deletedByName.slice(0, 120),
      deletedAt: now,
    });
  } catch (err) {
    // Non-admin owners/pastors can soft-delete their permitted items even though recycleBin is admin-only
    console.warn('Recycle bin index skipped:', err);
  }
  await logActivity({
    actorId: params.deletedBy,
    actorName: params.deletedByName,
    action: 'SOFT_DELETE',
    entityType: params.collectionName,
    entityId: params.docId,
    summary: `Moved "${params.title}" to Recycle Bin`,
  });
}

export const ROLE_LABELS: Record<string, { hi: string; en: string }> = {
  member: { hi: 'सदस्य', en: 'Member' },
  pastor: { hi: 'पास्टर', en: 'Pastor' },
  admin: { hi: 'एडमिन', en: 'Admin' },
  super_admin: { hi: 'सुपर एडमिन', en: 'Super Admin' },
};
