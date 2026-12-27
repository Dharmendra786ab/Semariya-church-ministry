import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signInWithCredential,
  OAuthProvider,
  type Auth,
} from 'firebase/auth';
import { initializeFirestore, doc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = initializeFirestore(
  app,
  {
    experimentalAutoDetectLongPolling: true,
    ignoreUndefinedProperties: true,
  },
  firebaseConfig.firestoreDatabaseId,
);

let authInstance: Auth;
try {
  authInstance = getAuth(app);
} catch {
  authInstance = initializeAuth(app, {
    persistence: [
      indexedDBLocalPersistence,
      browserLocalPersistence,
    ],
  });
}
export const auth = authInstance;

let persistenceEnsured = false;
export async function ensurePermanentAuthPersistence(): Promise<void> {
  if (persistenceEnsured) return;
  try {
    await setPersistence(auth, indexedDBLocalPersistence);
    persistenceEnsured = true;
  } catch {
    try {
      await setPersistence(auth, browserLocalPersistence);
      persistenceEnsured = true;
    } catch {
      // Permanent persistence already active via getAuth
    }
  }
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const SUPER_ADMIN_EMAIL = 'dharmendrakumarbanshal@gmail.com';
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const IMAGE_COMPRESS_THRESHOLD_BYTES = 700 * 1024;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isOfflineError(error: unknown): boolean {
  const code = (error as { code?: string })?.code || '';
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === 'unavailable' ||
    msg.includes('client is offline') ||
    msg.includes('offline') ||
    msg.includes('unavailable') ||
    msg.includes('could not reach cloud firestore')
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let inFlightConnectionTest: Promise<boolean> | null = null;
export async function testConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  if (inFlightConnectionTest) {
    return inFlightConnectionTest;
  }
  inFlightConnectionTest = (async () => {
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
      return true;
    } catch (error) {
      if (isOfflineError(error)) {
        console.warn('Firestore connection check: client appears offline or unreachable.', error);
        return false;
      }
      return true;
    } finally {
      inFlightConnectionTest = null;
    }
  })();
  return inFlightConnectionTest;
}

async function compressImageIfNeeded(
  file: File | Blob,
  fallbackName: string,
  maxDim = 1600,
  thresholdBytes = IMAGE_COMPRESS_THRESHOLD_BYTES,
): Promise<{ blob: Blob; name: string; mimeType: string }> {
  const originalName = file instanceof File && file.name ? file.name : fallbackName;
  const originalType = (file.type || '').toLowerCase();
  const isCompressibleImage =
    originalType === 'image/jpeg' ||
    originalType === 'image/jpg' ||
    originalType === 'image/png' ||
    originalType === 'image/webp';

  if (!isCompressibleImage || file.size <= thresholdBytes) {
    return { blob: file, name: originalName, mimeType: originalType || 'application/octet-stream' };
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = objectUrl;
      });
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
      const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { blob: file, name: originalName, mimeType: originalType };
      }
      ctx.drawImage(img, 0, 0, width, height);

      const compressedBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82),
      );
      if (!compressedBlob || compressedBlob.size >= file.size) {
        return { blob: file, name: originalName, mimeType: originalType };
      }
      const nextName = originalName.replace(/\.(png|webp|jpeg|jpg)$/i, '') + '.jpg';
      return { blob: compressedBlob, name: nextName, mimeType: 'image/jpeg' };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return { blob: file, name: originalName, mimeType: originalType };
  }
}

export async function uploadFileToServer(
  file: File | Blob,
  filename?: string,
  options?: { maxImageDim?: number; compressThresholdBytes?: number },
): Promise<{
  url: string;
  name: string;
  mimeType: string;
  size: number;
  thumbnailDataUrl?: string;
}> {
  const defaultName = filename || (file instanceof File ? file.name : 'upload.bin');
  const prepared = await compressImageIfNeeded(
    file,
    defaultName,
    options?.maxImageDim ?? 1600,
    options?.compressThresholdBytes ?? IMAGE_COMPRESS_THRESHOLD_BYTES,
  );

  if (prepared.blob.size > MAX_UPLOAD_BYTES) {
    throw new Error(`File "${prepared.name}" is too large (max 15MB allowed).`);
  }

  let uploadBlob: Blob = prepared.blob;
  if (prepared.blob.size <= 5 * 1024 * 1024 && typeof prepared.blob.arrayBuffer === 'function') {
    try {
      const buf = await prepared.blob.arrayBuffer();
      uploadBlob = new Blob([buf], { type: prepared.mimeType });
    } catch {
      uploadBlob = prepared.blob;
    }
  }

  const mediaUtils = await import('./media');
  const fileId = mediaUtils.makeStoredFileId();

  let thumbnailDataUrl = '';
  if (prepared.mimeType.startsWith('image/')) {
    thumbnailDataUrl = await mediaUtils.generateImageThumbnail(uploadBlob);
  } else if (prepared.mimeType.startsWith('video/')) {
    thumbnailDataUrl = await mediaUtils.generateVideoThumbnail(uploadBlob);
  }

  const uploadPath = `/api/upload?fileId=${encodeURIComponent(fileId)}`;
  const uploadUrl =
    typeof window !== 'undefined' && window.location?.origin
      ? new URL(uploadPath, window.location.origin).toString()
      : uploadPath;

  const isLarge = uploadBlob.size > 4 * 1024 * 1024;
  const timeoutMs = isLarge ? 60000 : 30000;
  const maxAttempts = 2;
  let serverResult: { url: string; name: string; mimeType: string; size: number } | null = null;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const formData = new FormData();
    formData.append('file', uploadBlob, prepared.name);

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const res = await fetch(uploadUrl, {
        method: 'POST',
        body: formData,
        credentials: 'same-origin',
        signal: controller?.signal,
      });

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      let data: {
        url?: string;
        name?: string;
        mimeType?: string;
        size?: number;
        error?: string;
      } = {};
      if (contentType.includes('application/json')) {
        data = (await res.json().catch(() => ({}))) as typeof data;
      }

      if (res.ok && data.url) {
        serverResult = {
          url: data.url,
          name: data.name || prepared.name,
          mimeType: data.mimeType || prepared.mimeType,
          size: data.size || uploadBlob.size,
        };
        break;
      }

      if (res.status === 413) {
        throw new Error(`File "${prepared.name}" exceeds the server upload size limit (15MB max).`);
      }

      if (res.status >= 502 && res.status <= 504 && attempt < maxAttempts) {
        lastError = new Error(`Upload server busy (${res.status}).`);
        await new Promise((r) => window.setTimeout(r, 900 * attempt));
        continue;
      }

      lastError = new Error(
        data.error ||
          `File upload failed (${res.status}). Please verify the file type and try again.`,
      );
      break;
    } catch (err) {
      const isAbort = (err as { name?: string })?.name === 'AbortError';
      const rawMsg = err instanceof Error ? err.message : String(err);
      const isNetworkDrop =
        isAbort ||
        rawMsg.toLowerCase().includes('failed to fetch') ||
        rawMsg.toLowerCase().includes('networkerror') ||
        rawMsg.toLowerCase().includes('load failed');

      if (isNetworkDrop && attempt < maxAttempts) {
        lastError = new Error(rawMsg);
        await new Promise((r) => window.setTimeout(r, 900 * attempt));
        continue;
      }
      lastError = err instanceof Error ? err : new Error(rawMsg);
      break;
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
  }

  const extMatch = prepared.name.match(/\.[a-z0-9]{1,8}$/i);
  const fallbackExt = extMatch ? extMatch[0].toLowerCase() : '.bin';
  const finalUrl = serverResult?.url || `/api/files/${fileId}${fallbackExt}`;
  const finalName = serverResult?.name || prepared.name;
  const finalMime = serverResult?.mimeType || prepared.mimeType;
  const finalSize = serverResult?.size || uploadBlob.size;

  let persisted = false;
  let persistError: unknown = null;
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady().catch(() => {});
  }
  if (auth.currentUser) {
    try {
      persisted = await mediaUtils.saveFileToFirestore({
        fileId,
        blob: uploadBlob,
        name: finalName,
        mimeType: finalMime,
        thumbnailDataUrl,
      });
    } catch (err) {
      persistError = err;
      console.error('Permanent Firestore media upload failed:', err);
    }
  }

  if (auth.currentUser && !persisted) {
    const detail = persistError instanceof Error ? persistError.message : '';
    throw new Error(
      detail
        ? `File could not be saved permanently (${detail}). Please check internet and try again.`
        : `File "${prepared.name}" could not be saved permanently. Please check your internet connection and upload again.`,
    );
  }

  if (!serverResult && !persisted) {
    throw lastError || new Error(`File upload failed for "${prepared.name}". Please try again.`);
  }

  mediaUtils.primeMediaCache(finalUrl, uploadBlob, thumbnailDataUrl);

  return {
    url: finalUrl,
    name: finalName,
    mimeType: finalMime,
    size: finalSize,
    ...(thumbnailDataUrl ? { thumbnailDataUrl } : {}),
  };
}

// Safe cross-environment Google Sign-In wrapper (supports redirect and fallback popup for WebView APKs)
export async function signInWithGoogleAdaptive(authObj: Auth, provider: GoogleAuthProvider) {
  await ensurePermanentAuthPersistence();
  try {
    return await signInWithPopup(authObj, provider);
  } catch (popupErr) {
    const code = (popupErr as { code?: string })?.code || '';
    // If popup is blocked or unsupported in standalone APK WebView, seamlessly fallback to signInWithRedirect
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(authObj, provider);
      return null;
    }
    throw popupErr;
  }
}
