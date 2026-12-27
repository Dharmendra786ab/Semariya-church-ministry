// Client helper for registering background Web Push notifications (works even when web app is closed)
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { realtimeClient } from './realtime';

export type PushTestType = 'notification' | 'message' | 'call' | 'prayer' | 'emergency';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isBackgroundPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

function arrayBuffersEqual(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const viewA = new Uint8Array(a);
  if (viewA.length !== b.length) return false;
  for (let i = 0; i < viewA.length; i += 1) {
    if (viewA[i] !== b[i]) return false;
  }
  return true;
}

async function computePushDocId(uid: string, endpoint: string): Promise<string> {
  const input = `${uid}:${endpoint}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const encoded = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 40);
      return `sub_${hex}`;
    } catch {
      // fall through to deterministic fallback hash
    }
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b) >>> 0;
  }
  return `sub_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

async function persistPushMeta(meta: {
  uid: string;
  name?: string;
  isPastorOrAdmin?: boolean;
  vapidPublicKey?: string;
}): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    const cache = await caches.open('semariya-push-meta');
    if (meta.uid) {
      await cache.put(
        '/__push_meta__',
        new Response(
          JSON.stringify({
            uid: meta.uid,
            name: (meta.name || '').slice(0, 120),
            isPastorOrAdmin: Boolean(meta.isPastorOrAdmin),
            vapidPublicKey: meta.vapidPublicKey || '',
          }),
          { headers: { 'Content-Type': 'application/json' } },
        ),
      );
    } else {
      await cache.delete('/__push_meta__');
    }
  } catch {
    // ignore cache storage errors
  }
}

async function savePushSubscriptionToFirestore(params: {
  uid: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  isPastorOrAdmin: boolean;
  vapidPublicKey: string;
  deviceLabel: string;
}): Promise<void> {
  if (!params.uid || !params.endpoint.startsWith('https://')) return;
  try {
    const subId = await computePushDocId(params.uid, params.endpoint);
    const ref = doc(db, 'pushSubscriptions', subId);
    const now = new Date().toISOString();
    const existingSnap = await getDoc(ref).catch(() => null);
    if (existingSnap?.exists()) {
      await updateDoc(ref, {
        endpoint: params.endpoint.slice(0, 1200),
        p256dh: params.p256dh.slice(0, 300),
        auth: params.auth.slice(0, 200),
        isPastorOrAdmin: Boolean(params.isPastorOrAdmin),
        vapidPublicKey: params.vapidPublicKey.slice(0, 200),
        deviceLabel: params.deviceLabel.slice(0, 160),
        updatedAt: now,
      });
    } else {
      await setDoc(ref, {
        ownerId: params.uid,
        endpoint: params.endpoint.slice(0, 1200),
        p256dh: params.p256dh.slice(0, 300),
        auth: params.auth.slice(0, 200),
        isPastorOrAdmin: Boolean(params.isPastorOrAdmin),
        vapidPublicKey: params.vapidPublicKey.slice(0, 200),
        deviceLabel: params.deviceLabel.slice(0, 160),
        createdAt: now,
        updatedAt: now,
      });
    }
  } catch (err) {
    console.warn('Firestore push subscription backup skipped:', err);
  }
}

async function deletePushSubscriptionFromFirestore(uid: string, endpoint: string): Promise<void> {
  if (!uid || !endpoint) return;
  try {
    const subId = await computePushDocId(uid, endpoint);
    await deleteDoc(doc(db, 'pushSubscriptions', subId));
  } catch {
    // ignore cleanup error
  }
}

async function waitForActiveServiceWorker(fallback: ServiceWorkerRegistration): Promise<ServiceWorkerRegistration> {
  if (fallback.active && fallback.active.state === 'activated') {
    return fallback;
  }
  const pendingWorker = fallback.installing || fallback.waiting;
  if (pendingWorker) {
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        pendingWorker.removeEventListener('statechange', onState);
        resolve();
      };
      const onState = () => {
        if (pendingWorker.state === 'activated' || pendingWorker.state === 'redundant') {
          finish();
        }
      };
      const timer = window.setTimeout(finish, 9000);
      pendingWorker.addEventListener('statechange', onState);
      if (pendingWorker.state === 'activated' || pendingWorker.state === 'redundant') {
        finish();
      }
    });
  }
  if (fallback.active) {
    return fallback;
  }
  try {
    const readyReg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 5000)),
    ]);
    return readyReg || fallback;
  } catch {
    return fallback;
  }
}

export async function registerPushServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    const getScript = (r: ServiceWorkerRegistration) =>
      r.active?.scriptURL || r.waiting?.scriptURL || r.installing?.scriptURL || '';

    // In production, VitePWA registers /sw.js (which executes importScripts('/push-sw.js')).
    // Never overwrite an active/installing /sw.js with /push-sw.js or they will conflict at scope '/'.
    if (!import.meta.env.DEV) {
      const prodSw = regs.find((r) => getScript(r).includes('/sw.js'));
      if (prodSw) {
        await prodSw.update().catch(() => {});
        return await waitForActiveServiceWorker(prodSw);
      }
    }

    const existingPush = regs.find((r) => getScript(r).includes('push-sw.js'));
    if (existingPush) {
      await existingPush.update().catch(() => {});
      return await waitForActiveServiceWorker(existingPush);
    }

    // In production, attempt /sw.js first so Workbox + push-sw.js share one root SW cleanly.
    if (!import.meta.env.DEV) {
      try {
        const swRes = await fetch('/sw.js', { method: 'HEAD', credentials: 'same-origin' });
        if (swRes.ok) {
          const prodReg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
          return await waitForActiveServiceWorker(prodReg);
        }
      } catch {
        // fall through to /push-sw.js
      }
    }

    const reg = await navigator.serviceWorker.register('/push-sw.js', { scope: '/' });
    return await waitForActiveServiceWorker(reg);
  } catch (err) {
    console.warn('Push service worker registration skipped:', err);
    return null;
  }
}

export async function getActivePushSubscription(): Promise<PushSubscription | null> {
  if (!isBackgroundPushSupported()) return null;
  try {
    const reg = await registerPushServiceWorker();
    if (!reg) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function getPushServerStatus(
  uid: string,
  endpoint?: string,
): Promise<{
  subscribedForUid: boolean;
  endpointRegistered: boolean;
  userDeviceCount: number;
  vapidFingerprint?: string;
}> {
  if (!uid) return { subscribedForUid: false, endpointRegistered: false, userDeviceCount: 0 };
  try {
    const qs = new URLSearchParams({ uid });
    if (endpoint) qs.set('endpoint', endpoint);
    const res = await fetch(`/api/push/status?${qs.toString()}`, { credentials: 'same-origin' });
    if (!res.ok) return { subscribedForUid: false, endpointRegistered: false, userDeviceCount: 0 };
    const data = (await res.json()) as {
      subscribedForUid?: boolean;
      endpointRegistered?: boolean;
      userDeviceCount?: number;
      vapidFingerprint?: string;
    };
    return {
      subscribedForUid: Boolean(data.subscribedForUid),
      endpointRegistered: Boolean(data.endpointRegistered),
      userDeviceCount: Number(data.userDeviceCount || 0),
      vapidFingerprint: data.vapidFingerprint,
    };
  } catch {
    return { subscribedForUid: false, endpointRegistered: false, userDeviceCount: 0 };
  }
}

export async function subscribeBackgroundPush(params: {
  uid: string;
  userName?: string;
  isPastorOrAdmin: boolean;
  requestPermission?: boolean;
}): Promise<{ ok: boolean; reason?: 'unsupported' | 'denied' | 'dismissed' | 'error'; message?: string }> {
  if (!isBackgroundPushSupported()) {
    return { ok: false, reason: 'unsupported' };
  }

  let perm: NotificationPermission = Notification.permission;
  if (perm !== 'granted') {
    if (!params.requestPermission) {
      return { ok: false, reason: perm === 'denied' ? 'denied' : 'dismissed' };
    }
    try {
      perm = await Notification.requestPermission();
    } catch {
      return { ok: false, reason: 'error' };
    }
    if (perm !== 'granted') {
      return { ok: false, reason: perm === 'denied' ? 'denied' : 'dismissed' };
    }
  }

  try {
    const keyRes = await fetch('/api/push/public-key', { credentials: 'same-origin' });
    if (!keyRes.ok) {
      return { ok: false, reason: 'error', message: 'Push server key unavailable.' };
    }
    const { publicKey } = (await keyRes.json()) as { publicKey?: string };
    if (!publicKey) {
      return { ok: false, reason: 'error', message: 'Missing VAPID public key.' };
    }

    const reg = await registerPushServiceWorker();
    if (!reg) {
      return { ok: false, reason: 'error', message: 'Service worker unavailable.' };
    }

    const appServerKey = urlBase64ToUint8Array(publicKey);
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options?.applicationServerKey && !arrayBuffersEqual(sub.options.applicationServerKey, appServerKey)) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey.buffer as ArrayBuffer,
      });
    }

    const subJson = sub.toJSON();
    if (!subJson.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
      return { ok: false, reason: 'error', message: 'Invalid push subscription keys.' };
    }

    const deviceLabel = (navigator.userAgent || '').slice(0, 120);

    // Persist push metadata BEFORE registering with the server so even an instant test/lock-screen push
    // finds the signed-in uid in Cache Storage immediately.
    await persistPushMeta({
      uid: params.uid,
      name: params.userName,
      isPastorOrAdmin: params.isPastorOrAdmin,
      vapidPublicKey: publicKey,
    });

    const saveRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        uid: params.uid,
        isPastorOrAdmin: Boolean(params.isPastorOrAdmin),
        subscription: {
          endpoint: subJson.endpoint,
          keys: {
            p256dh: subJson.keys.p256dh,
            auth: subJson.keys.auth,
          },
        },
        deviceLabel,
      }),
    });

    if (!saveRes.ok) {
      return { ok: false, reason: 'error', message: 'Could not register device.' };
    }

    // Durable owner-scoped backup in Firestore so client always knows its registered devices
    void savePushSubscriptionToFirestore({
      uid: params.uid,
      endpoint: subJson.endpoint,
      p256dh: subJson.keys.p256dh,
      auth: subJson.keys.auth,
      isPastorOrAdmin: Boolean(params.isPastorOrAdmin),
      vapidPublicKey: publicKey,
      deviceLabel,
    });

    return { ok: true };
  } catch (err) {
    console.warn('Background push subscribe error:', err);
    return { ok: false, reason: 'error', message: err instanceof Error ? err.message : 'Subscription failed' };
  }
}

export async function ensureServerSyncedPushSubscription(params: {
  uid: string;
  userName?: string;
  isPastorOrAdmin: boolean;
}): Promise<boolean> {
  if (!isBackgroundPushSupported() || Notification.permission !== 'granted') {
    return false;
  }
  const existing = await getActivePushSubscription();
  if (existing?.endpoint) {
    const [status, keyRes] = await Promise.all([
      getPushServerStatus(params.uid, existing.endpoint),
      fetch('/api/push/public-key', { credentials: 'same-origin' }).catch(() => null),
    ]);
    let keyMatches = true;
    let publicKey = '';
    if (keyRes?.ok) {
      const keyData = (await keyRes.json().catch(() => ({}))) as { publicKey?: string };
      publicKey = keyData.publicKey || '';
      if (publicKey && existing.options?.applicationServerKey) {
        keyMatches = arrayBuffersEqual(existing.options.applicationServerKey, urlBase64ToUint8Array(publicKey));
      }
    }
    if (status.endpointRegistered && keyMatches) {
      await persistPushMeta({
        uid: params.uid,
        name: params.userName,
        isPastorOrAdmin: params.isPastorOrAdmin,
        vapidPublicKey: publicKey,
      });
      return true;
    }
  }
  const res = await subscribeBackgroundPush({
    uid: params.uid,
    userName: params.userName,
    isPastorOrAdmin: params.isPastorOrAdmin,
    requestPermission: false,
  });
  return res.ok;
}

export async function showLocalDeviceNotification(params: {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  requireInteraction?: boolean;
  vibrate?: number[];
}): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') {
    return;
  }
  try {
    if ('serviceWorker' in navigator) {
      const swReg = await registerPushServiceWorker();
      if (swReg?.showNotification) {
        if (params.tag) {
          const prev = await swReg.getNotifications({ tag: params.tag }).catch(() => []);
          prev.forEach((n) => n.close());
        }
        try {
          await swReg.showNotification(params.title, {
            body: params.body,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: params.tag,
            dir: 'auto',
            lang: 'hi',
            renotify: Boolean(params.tag),
            requireInteraction: Boolean(params.requireInteraction),
            silent: false,
            vibrate: params.vibrate,
            data: { url: params.url || '/' },
          } as NotificationOptions);
        } catch {
          await swReg.showNotification(params.title, {
            body: params.body,
            icon: '/pwa-192x192.png',
            tag: params.tag,
            data: { url: params.url || '/' },
          });
        }
        return;
      }
    }
    new Notification(params.title, {
      body: params.body,
      icon: '/pwa-192x192.png',
      tag: params.tag,
    });
  } catch {
    // ignore OS browsers restricting local notifications
  }
}

export async function unsubscribeBackgroundPush(uid: string): Promise<void> {
  if (!isBackgroundPushSupported()) return;
  try {
    await persistPushMeta({ uid: '' });
    const reg = await registerPushServiceWorker();
    const sub = await reg?.pushManager.getSubscription();
    const endpoint = sub?.endpoint;
    if (sub) {
      await sub.unsubscribe().catch(() => {});
    }
    if (uid && endpoint) {
      await Promise.allSettled([
        fetch('/api/push/unsubscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ uid, endpoint }),
        }),
        deletePushSubscriptionFromFirestore(uid, endpoint),
      ]);
    }
  } catch {
    // ignore
  }
}

export async function sendTestBackgroundPush(
  uid: string,
  lang: 'hi' | 'en',
  type: PushTestType = 'notification',
): Promise<{
  ok: boolean;
  sent: number;
  failed?: number;
  removedExpired?: number;
  vapidMismatch?: boolean;
  totalCandidates?: number;
  lastError?: string;
}> {
  try {
    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ uid, lang, type }),
    });
    if (!res.ok) return { ok: false, sent: 0, lastError: `HTTP ${res.status}` };
    const data = (await res.json()) as {
      sent?: number;
      failed?: number;
      removedExpired?: number;
      vapidMismatch?: boolean;
      totalCandidates?: number;
      lastError?: string;
    };
    return {
      ok: Boolean((data.sent || 0) > 0),
      sent: Number(data.sent || 0),
      failed: Number(data.failed || 0),
      removedExpired: Number(data.removedExpired || 0),
      vapidMismatch: Boolean(data.vapidMismatch),
      totalCandidates: Number(data.totalCandidates || 0),
      lastError: data.lastError || '',
    };
  } catch {
    return { ok: false, sent: 0, lastError: 'network_error' };
  }
}

export function sendBackgroundPushEvent(payload: {
  kind: 'notification' | 'prayer' | 'friend_request' | 'message';
  category?: string;
  audience: 'all' | 'admins' | 'users';
  targetUids?: string[];
  excludeUid?: string;
  title: string;
  body: string;
  convId?: string;
  notifId?: string;
  fromUid?: string;
  fromName?: string;
  url?: string;
  dedupKey?: string;
}): void {
  fetch('/api/push/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {});
}

export function broadcastNotificationWithPush(params: {
  title: string;
  body: string;
  category: string;
  audience?: 'all' | 'admins';
  excludeUid?: string;
  notifId?: string;
}): void {
  const isPrayer = params.category === 'prayer';
  const cleanTitle = params.title.trim() || 'सेमरिया चर्च मिनिस्ट्री';
  const dedupKey = `notif:${params.excludeUid || 'sys'}:${params.category}:${params.notifId || cleanTitle.slice(0, 48)}:${Math.floor(Date.now() / 5000)}`;
  if (params.audience !== 'admins') {
    realtimeClient.send({
      type: 'notification:broadcast',
      title: cleanTitle,
      category: params.category,
      notifId: params.notifId || '',
      dedupKey,
    });
  }
  sendBackgroundPushEvent({
    kind: isPrayer ? 'prayer' : 'notification',
    category: params.category,
    audience: params.audience || 'all',
    excludeUid: params.excludeUid,
    title: isPrayer && !cleanTitle.includes('🙏') ? `🙏 ${cleanTitle}` : cleanTitle,
    body: (params.body || cleanTitle).slice(0, 320),
    notifId: params.notifId,
    url: params.notifId
      ? `/?openNotif=${encodeURIComponent(params.notifId)}`
      : isPrayer
        ? '/?openTab=prayer'
        : '/',
    dedupKey,
  });
}

export function sendCallInvitePush(payload: {
  roomId: string;
  fromUid: string;
  fromName: string;
  callType: string;
  title: string;
  targetUid?: string;
  targetUids?: string[];
}): void {
  if (!payload.roomId || !payload.fromUid) return;
  fetch('/api/push/call-invite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {});
}

export async function startEmergencyPushReminder(payload: {
  notifId: string;
  audience: 'all' | 'admins';
  authorId?: string;
  title: string;
  body: string;
}): Promise<{ ok: boolean; sent: number; totalTargets: number }> {
  try {
    const res = await fetch('/api/push/emergency-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
      keepalive: true,
    });
    if (!res.ok) return { ok: false, sent: 0, totalTargets: 0 };
    const data = (await res.json()) as { ok?: boolean; sent?: number; totalTargets?: number };
    return {
      ok: Boolean(data.ok),
      sent: Number(data.sent || 0),
      totalTargets: Number(data.totalTargets || 0),
    };
  } catch {
    return { ok: false, sent: 0, totalTargets: 0 };
  }
}

export function acceptEmergencyPushReminder(notifId: string, uid: string): void {
  if (!notifId || !uid) return;
  fetch('/api/push/emergency-accept', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ notifId, uid }),
    keepalive: true,
  }).catch(() => {});
}

export function stopEmergencyPushReminder(params: {
  notifId: string;
  uid?: string;
  stoppedBy?: string;
  audience?: 'all' | 'admins';
}): void {
  if (!params.notifId) return;
  fetch('/api/push/emergency-stop', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(params),
    keepalive: true,
  }).catch(() => {});
}
