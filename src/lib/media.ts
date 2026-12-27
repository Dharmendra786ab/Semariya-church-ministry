import { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';

const CHUNK_RAW_BYTES = 260 * 1024; // 260KB binary -> ~347KB base64 (fast & reliable over mobile 4G / long polling)
const MAX_CHUNKS = 64;

export interface StoredFileMeta {
  fileId: string;
  ownerId: string;
  name: string;
  mimeType: string;
  size: number;
  chunkCount: number;
  thumbnailDataUrl?: string;
  createdAt: string;
}

const resolvedUrlCache = new Map<string, string>();
const thumbnailCache = new Map<string, string>();
const inFlightFull = new Map<string, Promise<string>>();
const inFlightThumb = new Map<string, Promise<string>>();

function uint8ToBase64(bytes: Uint8Array): string {
  const blockSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += blockSize) {
    const sub = bytes.subarray(i, Math.min(i + blockSize, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function stripDownloadParam(url: string): string {
  return url.replace(/[?&]download=1\b/g, '').replace(/\?$/, '');
}

export function extractStoredFileId(url: string | undefined): string | null {
  if (!url) return null;
  const clean = stripDownloadParam(url.trim());
  const match = clean.match(/\/api\/files\/([^/?#]+)/);
  if (!match) return null;
  let decoded = '';
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    decoded = match[1];
  }
  const stem = decoded.replace(/\.[a-z0-9]{1,8}$/i, '');
  if (!/^[a-zA-Z0-9_-]{3,128}$/.test(stem)) return null;
  return stem;
}

export function makeStoredFileId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
      ? Array.from(crypto.getRandomValues(new Uint8Array(6)))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
      : Math.random().toString(36).slice(2, 12);
  return `f-${Date.now()}-${rand}`;
}

export async function generateImageThumbnail(
  blob: Blob,
  maxDim = 280,
  quality = 0.72,
): Promise<string> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return '';
  if (!blob.type.startsWith('image/')) return '';
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image thumbnail decode failed'));
      el.src = objectUrl;
    });
    const w = img.naturalWidth || 1;
    const h = img.naturalHeight || 1;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(img, 0, 0, tw, th);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    return dataUrl.length <= 75000 ? dataUrl : '';
  } catch {
    return '';
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function generateVideoThumbnail(blob: Blob): Promise<string> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return '';
  if (!blob.type.startsWith('video/')) return '';
  const objectUrl = URL.createObjectURL(blob);
  try {
    const dataUrl = await new Promise<string>((resolve) => {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'metadata';
      let done = false;
      const finish = (val: string) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        video.removeAttribute('src');
        video.load();
        resolve(val);
      };
      const timer = window.setTimeout(() => finish(''), 4000);

      video.onerror = () => finish('');
      video.onloadedmetadata = () => {
        try {
          const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
          video.currentTime = Math.min(0.4, dur * 0.15);
        } catch {
          // Wait for loadeddata fallback
        }
      };

      const drawFrame = () => {
        try {
          const vw = video.videoWidth || 0;
          const vh = video.videoHeight || 0;
          if (!vw || !vh) {
            finish('');
            return;
          }
          const scale = Math.min(1, 320 / Math.max(vw, vh));
          const tw = Math.max(1, Math.round(vw * scale));
          const th = Math.max(1, Math.round(vh * scale));
          const canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            finish('');
            return;
          }
          ctx.drawImage(video, 0, 0, tw, th);
          const out = canvas.toDataURL('image/jpeg', 0.72);
          finish(out.length <= 75000 ? out : '');
        } catch {
          finish('');
        }
      };

      video.onseeked = drawFrame;
      video.onloadeddata = () => {
        if (video.readyState >= 2 && video.currentTime === 0) {
          window.setTimeout(drawFrame, 120);
        }
      };
      video.src = objectUrl;
    });
    return dataUrl;
  } catch {
    return '';
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function isAlreadyExistsError(err: unknown): boolean {
  const code = String((err as { code?: string })?.code || '').toLowerCase();
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return code === 'already-exists' || msg.includes('already exists') || msg.includes('permission-denied');
}

export async function saveFileToFirestore(params: {
  fileId: string;
  blob: Blob;
  name: string;
  mimeType: string;
  thumbnailDataUrl?: string;
}): Promise<boolean> {
  const ready = await waitForAuthReady();
  const uid = auth.currentUser?.uid;
  if (!ready || !uid) return false;
  if (params.blob.size <= 0 || params.blob.size > 15 * 1024 * 1024) return false;

  const buffer = await params.blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkCount = Math.max(1, Math.ceil(bytes.length / CHUNK_RAW_BYTES));
  if (chunkCount > MAX_CHUNKS) return false;

  const createdAt = new Date().toISOString();
  const metaRef = doc(db, 'storedFiles', params.fileId);
  const meta: StoredFileMeta = {
    fileId: params.fileId,
    ownerId: uid,
    name: params.name.slice(0, 200) || 'file',
    mimeType: params.mimeType.slice(0, 120) || 'application/octet-stream',
    size: bytes.length,
    chunkCount,
    createdAt,
    ...(params.thumbnailDataUrl && params.thumbnailDataUrl.length <= 80000
      ? { thumbnailDataUrl: params.thumbnailDataUrl }
      : {}),
  };

  // Create metadata once (skip safely if already created during a retry)
  let metaReady = false;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await setDoc(metaRef, meta);
      metaReady = true;
      break;
    } catch (err) {
      if (attempt > 1 && isAlreadyExistsError(err)) {
        const snap = await getDoc(metaRef).catch(() => null);
        if (snap?.exists() && (snap.data() as StoredFileMeta).ownerId === uid) {
          metaReady = true;
          break;
        }
      }
      if (attempt === 3) throw err;
      await new Promise((r) => window.setTimeout(r, 600 * attempt));
    }
  }
  if (!metaReady) return false;

  // Write chunks individually (260KB raw each) with retry & idempotency so slow 4G never corrupts or aborts the whole file
  for (let i = 0; i < chunkCount; i++) {
    const slice = bytes.subarray(i * CHUNK_RAW_BYTES, Math.min((i + 1) * CHUNK_RAW_BYTES, bytes.length));
    const chunkRef = doc(db, 'storedFiles', params.fileId, 'chunks', `c${i}`);
    const payload = {
      ownerId: uid,
      index: i,
      data: uint8ToBase64(slice),
    };

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await setDoc(chunkRef, payload);
        break;
      } catch (err) {
        if (attempt > 1 && isAlreadyExistsError(err)) {
          const existingChunk = await getDoc(chunkRef).catch(() => null);
          if (existingChunk?.exists() && existingChunk.data()?.ownerId === uid) {
            break;
          }
        }
        if (attempt === 3) throw err;
        await new Promise((r) => window.setTimeout(r, 700 * attempt));
      }
    }
  }

  return true;
}

export function primeMediaCache(url: string, blob: Blob, thumbnailDataUrl?: string) {
  try {
    const blobUrl = URL.createObjectURL(blob);
    resolvedUrlCache.set(url, blobUrl);
    if (thumbnailDataUrl) {
      thumbnailCache.set(url, thumbnailDataUrl);
    }
  } catch {
    // ignore blob url priming errors
  }
}

async function waitForAuthReady(): Promise<boolean> {
  try {
    if (typeof auth.authStateReady === 'function') {
      await auth.authStateReady();
    }
  } catch {
    // ignore
  }
  return Boolean(auth.currentUser);
}

function inferMimeFromFilename(name: string | undefined, fallback: string | undefined): string {
  if (fallback && fallback !== 'application/octet-stream') return fallback;
  const lower = (name || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  return fallback || 'application/octet-stream';
}

async function fetchStoredBlobFromFirestore(fileId: string, canonicalUrl: string): Promise<string> {
  const ready = await waitForAuthReady();
  if (!ready) return '';

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const metaSnap = await getDoc(doc(db, 'storedFiles', fileId));
      if (!metaSnap.exists()) return '';
      const meta = metaSnap.data() as StoredFileMeta;
      if (meta.thumbnailDataUrl) {
        thumbnailCache.set(canonicalUrl, meta.thumbnailDataUrl);
      }

      const expectedCount = Math.max(0, Number(meta.chunkCount) || 0);
      const collected: { index: number; data: string }[] = [];

      // Deterministic getDoc reads (parallel batches of 4) — never fails Firestore list-query constraints
      if (expectedCount > 0 && expectedCount <= MAX_CHUNKS) {
        for (let start = 0; start < expectedCount; start += 4) {
          const end = Math.min(start + 4, expectedCount);
          const batchSnaps = await Promise.all(
            Array.from({ length: end - start }, (_, offset) =>
              getDoc(doc(db, 'storedFiles', fileId, 'chunks', `c${start + offset}`)).catch(() => null),
            ),
          );
          for (const snap of batchSnaps) {
            if (snap && snap.exists()) {
              const data = snap.data() as { index?: number; data?: string };
              if (data.data) {
                collected.push({ index: Number(data.index) || 0, data: data.data });
              }
            }
          }
        }
      }

      // Fallback to collection query only if deterministic reads returned fewer chunks than expected
      let sorted = collected.sort((a, b) => a.index - b.index);
      if (sorted.length < expectedCount || sorted.length === 0) {
        const chunksSnap = await getDocs(collection(db, 'storedFiles', fileId, 'chunks')).catch(() => null);
        if (chunksSnap && !chunksSnap.empty) {
          sorted = chunksSnap.docs
            .map((d) => d.data() as { index: number; data: string })
            .filter((c) => Boolean(c.data))
            .sort((a, b) => (a.index || 0) - (b.index || 0));
        }
      }

      if (sorted.length === 0 || (expectedCount > 0 && sorted.length < expectedCount)) {
        if (attempt === 1) {
          await new Promise((r) => window.setTimeout(r, 800));
          continue;
        }
        return '';
      }

      const parts: BlobPart[] = sorted.map((c) => base64ToUint8(c.data));
      const mimeType = inferMimeFromFilename(meta.name || canonicalUrl, meta.mimeType);
      const blob = new Blob(parts, { type: mimeType });
      const blobUrl = URL.createObjectURL(blob);
      resolvedUrlCache.set(canonicalUrl, blobUrl);
      return blobUrl;
    } catch (err) {
      if (attempt === 1) {
        await new Promise((r) => window.setTimeout(r, 600));
        continue;
      }
      console.warn('Firestore media reconstruction skipped:', err);
      return '';
    }
  }
  return '';
}

export async function resolveMediaThumbnail(url: string | undefined): Promise<string> {
  if (!url) return '';
  const cleanUrl = stripDownloadParam(url.trim());
  if (!cleanUrl) return '';
  if (cleanUrl.startsWith('data:') || cleanUrl.startsWith('blob:') || cleanUrl.startsWith('/src/assets/')) {
    return cleanUrl;
  }
  const cachedThumb = thumbnailCache.get(cleanUrl);
  if (cachedThumb) return cachedThumb;
  const cachedFull = resolvedUrlCache.get(cleanUrl);
  if (cachedFull) return cachedFull;

  const fileId = extractStoredFileId(cleanUrl);
  if (!fileId) return cleanUrl;

  const pending = inFlightThumb.get(cleanUrl);
  if (pending) return pending;

  const job = (async () => {
    try {
      const ready = await waitForAuthReady();
      if (ready) {
        const metaSnap = await getDoc(doc(db, 'storedFiles', fileId));
        if (metaSnap.exists()) {
          const meta = metaSnap.data() as StoredFileMeta;
          if (meta.thumbnailDataUrl) {
            thumbnailCache.set(cleanUrl, meta.thumbnailDataUrl);
            return meta.thumbnailDataUrl;
          }
        }
      }
      return await resolveMediaUrl(cleanUrl);
    } catch {
      return cleanUrl;
    } finally {
      inFlightThumb.delete(cleanUrl);
    }
  })();

  inFlightThumb.set(cleanUrl, job);
  return job;
}

export async function resolveMediaUrl(url: string | undefined): Promise<string> {
  if (!url) return '';
  const cleanUrl = stripDownloadParam(url.trim());
  if (!cleanUrl) return '';
  if (
    cleanUrl.startsWith('data:') ||
    cleanUrl.startsWith('blob:') ||
    cleanUrl.startsWith('/src/assets/')
  ) {
    return cleanUrl;
  }

  const cached = resolvedUrlCache.get(cleanUrl);
  if (cached) return cached;

  const fileId = extractStoredFileId(cleanUrl);
  if (!fileId) {
    return cleanUrl;
  }

  const pending = inFlightFull.get(cleanUrl);
  if (pending) return pending;

  const job = (async () => {
    try {
      // Check if local server cache still has this file
      try {
        const head = await fetch(cleanUrl, { method: 'HEAD', credentials: 'same-origin' });
        if (head.ok) {
          resolvedUrlCache.set(cleanUrl, cleanUrl);
          return cleanUrl;
        }
      } catch {
        // Server unavailable or network hiccup; try Firestore
      }

      // Fallback: reconstruct full file persistently from Firestore
      const reconstructed = await fetchStoredBlobFromFirestore(fileId, cleanUrl);
      return reconstructed;
    } finally {
      inFlightFull.delete(cleanUrl);
    }
  })();

  inFlightFull.set(cleanUrl, job);
  return job;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/mp4': '.m4a',
  'audio/webm': '.weba',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
};

function ensureDownloadFilename(filename: string | undefined, url: string, mimeType?: string): string {
  const rawBase = (filename || url.split('/').pop() || 'download').split('?')[0].split('#')[0].trim();
  const safeBase = (rawBase || 'download').replace(/[^a-zA-Z0-9._-\s\u0900-\u097F]/g, '_');
  if (/\.[a-z0-9]{1,8}$/i.test(safeBase)) {
    return safeBase;
  }
  const cleanUrl = stripDownloadParam(url).split('?')[0].split('#')[0];
  const urlExtMatch = cleanUrl.match(/\.[a-z0-9]{1,8}$/i);
  if (urlExtMatch) {
    return `${safeBase}${urlExtMatch[0].toLowerCase()}`;
  }
  const cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  const mimeExt = MIME_TO_EXT[cleanMime] || '';
  return `${safeBase}${mimeExt}`;
}

export function downloadTextFile(text: string, filename = 'message.txt'): boolean {
  if (!text) return false;
  try {
    const safeName = ensureDownloadFilename(filename, `${filename}.txt`, 'text/plain');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    return true;
  } catch {
    return false;
  }
}

export async function downloadMediaFile(
  url: string,
  filename?: string,
  mimeType?: string,
): Promise<boolean> {
  if (!url) return false;
  const cleanUrl = stripDownloadParam(url.trim());
  const safeName = ensureDownloadFilename(filename, cleanUrl, mimeType);

  if (cleanUrl.startsWith('data:') || cleanUrl.startsWith('blob:')) {
    const a = document.createElement('a');
    a.href = cleanUrl;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  }

  try {
    const resolved = await resolveMediaUrl(cleanUrl);
    if (!resolved) return false;
    const finalName = ensureDownloadFilename(filename, resolved, mimeType);
    const a = document.createElement('a');
    if (resolved.startsWith('blob:')) {
      a.href = resolved;
    } else if (resolved.startsWith('/api/files/')) {
      a.href = `${resolved}?download=1&name=${encodeURIComponent(finalName)}`;
    } else {
      // Try fetching remote media as Blob so browser saves straight to Gallery/Downloads cleanly
      try {
        const res = await fetch(resolved, { mode: 'cors' });
        if (res.ok) {
          const blob = await res.blob();
          const blobUrl = URL.createObjectURL(blob);
          a.href = blobUrl;
          a.download = ensureDownloadFilename(filename, resolved, blob.type || mimeType);
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          window.setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
          return true;
        }
      } catch {
        // fallback to standard link
      }
      a.href = resolved;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    a.download = finalName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch {
    return false;
  }
}

export interface ShareableMediaItem {
  url?: string;
  name?: string;
  mimeType?: string;
  text?: string;
}

export async function shareItemsToOtherApps(params: {
  items: ShareableMediaItem[];
  title?: string;
  textFallback?: string;
}): Promise<{
  shared: boolean;
  mode: 'files' | 'text' | 'copied' | 'cancelled' | 'failed';
}> {
  const { items, title, textFallback } = params;
  const files: File[] = [];
  const textParts: string[] = [];

  if (textFallback && textFallback.trim()) {
    textParts.push(textFallback.trim());
  }

  for (const item of items) {
    if (item.text && item.text.trim() && !textFallback) {
      textParts.push(item.text.trim());
    }
    const rawUrl = item.url ? stripDownloadParam(item.url.trim()) : '';
    if (!rawUrl) continue;

    try {
      const resolved = await resolveMediaUrl(rawUrl);
      if (resolved) {
        const res = await fetch(resolved, {
          credentials: resolved.startsWith('/') ? 'same-origin' : undefined,
        });
        if (res.ok) {
          const blob = await res.blob();
          const mime = (blob.type || item.mimeType || 'application/octet-stream').split(';')[0].trim();
          const safeName = ensureDownloadFilename(item.name, rawUrl, mime);
          files.push(new File([blob], safeName, { type: mime }));
        }
      }
    } catch {
      // Fallback to URL text if blob fetch fails (e.g. CORS)
      const absUrl = rawUrl.startsWith('/') && typeof window !== 'undefined' ? `${window.location.origin}${rawUrl}` : rawUrl;
      if (/^https?:\/\//i.test(absUrl)) {
        textParts.push(item.name ? `${item.name}: ${absUrl}` : absUrl);
      }
    }
  }

  const combinedText = textParts.join('\n\n').trim();
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;

  if (nav && typeof nav.share === 'function') {
    // 1) Try native file sharing (WhatsApp, Telegram, Gmail, Drive, Instagram, etc.)
    if (files.length > 0 && typeof nav.canShare === 'function') {
      try {
        if (nav.canShare({ files })) {
          await nav.share({
            files,
            ...(title ? { title } : {}),
            ...(combinedText ? { text: combinedText } : {}),
          });
          return { shared: true, mode: 'files' };
        }
      } catch (err) {
        const name = (err as { name?: string })?.name || '';
        if (name === 'AbortError') return { shared: false, mode: 'cancelled' };
      }
    }

    // 2) Fallback: native text/link share sheet
    if (combinedText || title) {
      try {
        await nav.share({
          ...(title ? { title } : {}),
          text: combinedText || title || '',
        });
        return { shared: true, mode: 'text' };
      } catch (err) {
        const name = (err as { name?: string })?.name || '';
        if (name === 'AbortError') return { shared: false, mode: 'cancelled' };
      }
    }
  }

  // 3) Final fallback: copy shareable text / links to clipboard
  const fallbackUrls = items
    .map((i) => {
      if (!i.url) return '';
      const clean = stripDownloadParam(i.url.trim());
      if (clean.startsWith('/') && typeof window !== 'undefined') return `${window.location.origin}${clean}`;
      return /^https?:\/\//i.test(clean) ? clean : '';
    })
    .filter(Boolean);
  const copyPayload = [combinedText, ...fallbackUrls].filter(Boolean).join('\n').trim();

  if (copyPayload) {
    let copied = false;
    try {
      await nav?.clipboard?.writeText(copyPayload);
      copied = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = copyPayload;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) return { shared: false, mode: 'copied' };
  }

  return { shared: false, mode: 'failed' };
}

export function useResolvedMedia(
  url: string | undefined,
  options?: { thumbnailOnly?: boolean },
): { src: string; thumbnail: string; loading: boolean; missing: boolean; retry: () => void } {
  const cleanUrl = url ? stripDownloadParam(url.trim()) : '';
  const thumbnailOnly = Boolean(options?.thumbnailOnly);
  const [reloadTick, setReloadTick] = useState(0);
  const retry = () => setReloadTick((n) => n + 1);

  const [src, setSrc] = useState<string>(() => {
    if (!cleanUrl) return '';
    if (cleanUrl.startsWith('data:') || cleanUrl.startsWith('blob:') || cleanUrl.startsWith('/src/assets/')) {
      return cleanUrl;
    }
    return resolvedUrlCache.get(cleanUrl) || (thumbnailOnly ? thumbnailCache.get(cleanUrl) || '' : '');
  });
  const [thumbnail, setThumbnail] = useState<string>(() => {
    if (!cleanUrl) return '';
    if (cleanUrl.startsWith('data:') || cleanUrl.startsWith('blob:') || cleanUrl.startsWith('/src/assets/')) {
      return cleanUrl;
    }
    return thumbnailCache.get(cleanUrl) || resolvedUrlCache.get(cleanUrl) || '';
  });
  const [loading, setLoading] = useState<boolean>(Boolean(cleanUrl && !resolvedUrlCache.get(cleanUrl)));
  const [missing, setMissing] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    if (!cleanUrl) {
      setSrc('');
      setThumbnail('');
      setLoading(false);
      setMissing(false);
      return;
    }

    if (
      cleanUrl.startsWith('data:') ||
      cleanUrl.startsWith('blob:') ||
      cleanUrl.startsWith('/src/assets/')
    ) {
      setSrc(cleanUrl);
      setThumbnail(cleanUrl);
      setLoading(false);
      setMissing(false);
      return;
    }

    const fileId = extractStoredFileId(cleanUrl);
    if (!fileId) {
      // External HTTPS URL (e.g. Google profile photo)
      setSrc(cleanUrl);
      setThumbnail(cleanUrl);
      setLoading(false);
      setMissing(false);
      return;
    }

    setMissing(false);
    const cachedFull = resolvedUrlCache.get(cleanUrl);
    const cachedThumb = thumbnailCache.get(cleanUrl);
    if (cachedThumb) setThumbnail(cachedThumb);
    if (cachedFull) {
      setSrc(cachedFull);
      setLoading(false);
      return;
    }

    setLoading(true);
    if (thumbnailOnly) {
      resolveMediaThumbnail(cleanUrl)
        .then((thumb) => {
          if (!active) return;
          if (thumb) {
            setThumbnail(thumb);
            setSrc(thumb);
            setMissing(false);
          } else {
            setMissing(true);
          }
          setLoading(false);
        })
        .catch(() => {
          if (active) {
            setMissing(true);
            setLoading(false);
          }
        });
    } else {
      // Fetch thumbnail immediately for fast visual feedback while full asset loads
      resolveMediaThumbnail(cleanUrl).then((thumb) => {
        if (active && thumb) setThumbnail(thumb);
      });
      resolveMediaUrl(cleanUrl)
        .then((full) => {
          if (!active) return;
          if (full) {
            setSrc(full);
            setMissing(false);
          } else {
            setSrc('');
            setMissing(true);
          }
          setLoading(false);
        })
        .catch(() => {
          if (active) {
            setSrc('');
            setMissing(true);
            setLoading(false);
          }
        });
    }

    return () => {
      active = false;
    };
  }, [cleanUrl, thumbnailOnly, reloadTick]);

  return { src, thumbnail, loading, missing, retry };
}
