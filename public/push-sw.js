/* Semariya Church Ministry — Background Web Push Service Worker
 * Handles encrypted Web Push messages for incoming calls, chats, prayer requests,
 * 30s repeating emergency prayer reminders, Mitra requests, and church notifications
 * directly on the lock screen even when the app/browser tab is completely closed.
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

async function readPushMeta() {
  try {
    const cache = await caches.open('semariya-push-meta');
    const resp = await cache.match('/__push_meta__');
    if (!resp) return { uid: '', name: '', isPastorOrAdmin: false, vapidPublicKey: '' };
    const json = await resp.json();
    return {
      uid: typeof json?.uid === 'string' ? json.uid : '',
      name: typeof json?.name === 'string' ? json.name : '',
      isPastorOrAdmin: Boolean(json?.isPastorOrAdmin),
      vapidPublicKey: typeof json?.vapidPublicKey === 'string' ? json.vapidPublicKey : '',
    };
  } catch {
    return { uid: '', name: '', isPastorOrAdmin: false, vapidPublicKey: '' };
  }
}

async function readChannelPrefs() {
  try {
    const cache = await caches.open('semariya-push-meta');
    const resp = await cache.match('/__push_channels__');
    if (!resp) return null;
    const json = await resp.json();
    return json && typeof json === 'object' ? json : null;
  } catch {
    return null;
  }
}

function resolvePushChannelId(kind, category) {
  if (kind === 'call') return 'calls';
  if (kind === 'emergency_prayer') return 'emergency';
  if (kind === 'prayer' || category === 'prayer') return 'prayers';
  if (kind === 'message') return 'messages';
  if (kind === 'friend_request') return 'fellowship';
  if (category === 'sermon' || category === 'meeting') return 'media';
  if (category === 'verse' || category === 'event') return 'reminders';
  return 'other';
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {
      kind: 'notification',
      title: 'सेमरिया चर्च मिनिस्ट्री',
      body: event.data ? event.data.text() : 'नई सूचना प्राप्त हुई है।',
    };
  }

  const kind = payload.kind || 'notification';

  // Close an existing ringing call notification when caller cancels or call times out
  if (kind === 'call_cancel' && payload.roomId) {
    event.waitUntil(
      self.registration.getNotifications({ tag: `call-${payload.roomId}` }).then((list) => {
        list.forEach((n) => n.close());
      }),
    );
    return;
  }

  // Close an accepted/stopped emergency prayer reminder notification on this device
  if (kind === 'emergency_cancel' && payload.notifId) {
    event.waitUntil(
      self.registration.getNotifications({ tag: `emergency-prayer-${payload.notifId}` }).then((list) => {
        list.forEach((n) => n.close());
      }),
    );
    return;
  }

  const isCall = kind === 'call';
  const isEmergency = kind === 'emergency_prayer';
  const isPrayer = kind === 'prayer';
  const isMessage = kind === 'message';
  const isFriendRequest = kind === 'friend_request';

  const title =
    payload.title ||
    (isCall
      ? '📞 कॉल आ रही है — सेमरिया चर्च'
      : isEmergency
        ? '🚨 आपातकालीन प्रार्थना निवेदन'
        : isPrayer
          ? '🙏 नया प्रार्थना निवेदन'
          : 'सेमरिया चर्च मिनिस्ट्री');
  const body =
    payload.body ||
    (isCall
      ? 'कॉल उठाने के लिए टैप करें'
      : isEmergency
        ? 'स्वीकार करने के लिए टैप करें'
        : isPrayer
          ? 'प्रार्थना निवेदन देखने के लिए टैप करें'
          : 'नया संदेश / सूचना');
  const icon = payload.icon || '/pwa-192x192.png';
  const badge = '/pwa-192x192.png';

  const tag =
    payload.tag ||
    (isCall && payload.roomId
      ? `call-${payload.roomId}`
      : isEmergency && payload.notifId
        ? `emergency-prayer-${payload.notifId}`
        : isPrayer && payload.notifId
          ? `prayer-${payload.notifId}`
          : isMessage && payload.convId
            ? `msg-${payload.convId}`
            : isFriendRequest
              ? `fr-${payload.fromUid || Date.now()}`
              : `notif-${payload.notifId || Date.now()}`);

  const targetUrl =
    payload.url ||
    (isCall && payload.roomId
      ? `/?answerCall=${encodeURIComponent(payload.roomId)}&callType=${encodeURIComponent(payload.callType || 'audio')}&fromUid=${encodeURIComponent(payload.fromUid || '')}&fromName=${encodeURIComponent(payload.fromName || 'Member')}`
      : isMessage
        ? `/?openTab=chat${payload.convId ? `&convId=${encodeURIComponent(payload.convId)}` : ''}`
        : isFriendRequest
          ? '/?openTab=chat'
          : isPrayer && payload.notifId
            ? `/?openNotif=${encodeURIComponent(payload.notifId)}`
            : isPrayer
              ? '/?openTab=prayer'
              : payload.notifId
                ? `/?openNotif=${encodeURIComponent(payload.notifId)}`
                : '/');

  const options = {
    body,
    icon,
    badge,
    tag,
    dir: 'auto',
    lang: 'hi',
    renotify: true,
    requireInteraction: isCall || isEmergency || isPrayer ? true : Boolean(payload.requireInteraction),
    vibrate: isCall
      ? [600, 250, 600, 250, 600, 250, 600, 250, 600]
      : isEmergency
        ? [500, 150, 500, 150, 500, 150, 500]
        : isPrayer
          ? [300, 120, 300, 120, 300]
          : isMessage || isFriendRequest
            ? [220, 100, 220]
            : [180, 100, 180],
    silent: false,
    timestamp: Date.now(),
    data: {
      kind,
      url: targetUrl,
      roomId: payload.roomId || '',
      callType: payload.callType || 'audio',
      fromUid: payload.fromUid || '',
      fromName: payload.fromName || '',
      convId: payload.convId || '',
      notifId: payload.notifId || '',
      round: payload.round || 1,
      expiresAt: payload.expiresAt || (isCall ? Date.now() + 40000 : 0),
    },
    actions: isCall
      ? [
          { action: 'accept', title: 'उठाएं / Accept' },
          { action: 'decline', title: 'काटें / Decline' },
        ]
      : isEmergency
        ? [
            { action: 'accept', title: 'स्वीकार करें / Accept' },
            { action: 'open', title: 'देखें / View' },
          ]
        : isPrayer
          ? [{ action: 'open', title: 'प्रार्थना देखें / View' }]
          : isMessage
            ? [{ action: 'open', title: 'चैट खोलें / Reply' }]
            : [{ action: 'open', title: 'खोलें / View' }],
  };

  const showTask = (async () => {
    const meta = await readPushMeta();
    const isSystemTest = payload.fromUid === 'test-system';
    // Strict privacy gate for private chat messages, Mitra requests, and calls:
    // Whenever this device has a signed-in user in Cache Storage, verify exact recipient match.
    // If Android/OS evicted Cache Storage while the screen was locked, still display the server-targeted
    // encrypted push (required by browser userVisibleOnly lock-screen policy) instead of silently dropping it.
    if ((isMessage || isFriendRequest || isCall) && !isSystemTest && meta.uid) {
      if (payload.fromUid && payload.fromUid === meta.uid) {
        return;
      }
      if (typeof payload.recipientUid === 'string' && payload.recipientUid && payload.recipientUid !== meta.uid) {
        return;
      }
      if (Array.isArray(payload.targetUids) && payload.targetUids.length > 0 && !payload.targetUids.includes(meta.uid)) {
        return;
      }
    }
    // Never alert/vibrate the member who submitted this emergency prayer request
    if (isEmergency && payload.authorId) {
      if (meta.uid && payload.authorId === meta.uid) {
        return;
      }
    }
    // Respect the user's WhatsApp-style per-channel settings even when the app is closed
    const channelPrefs = await readChannelPrefs();
    const channelId = resolvePushChannelId(kind, payload.category || '');
    const chPref = channelPrefs && channelPrefs[channelId] ? channelPrefs[channelId] : null;
    if (chPref && chPref.enabled === false) {
      return;
    }

    const allowBanner = chPref ? Boolean(chPref.banner) : true;
    const allowRingtone = chPref ? Boolean(chPref.ringtone) : true;
    const allowVibrate = chPref ? Boolean(chPref.vibrate) : true;

    options.requireInteraction =
      allowBanner && (isCall || isEmergency || isPrayer ? true : Boolean(payload.requireInteraction));
    options.silent = !allowRingtone;
    if (!allowVibrate) {
      delete options.vibrate;
    }

    // Close previous emergency alert with same tag before re-showing so Android/Desktop
    // keeps ONLY 1 entry in the notification drawer while still waking & vibrating every 30s.
    if (isEmergency && tag) {
      try {
        const existingList = await self.registration.getNotifications({ tag });
        existingList.forEach((n) => n.close());
      } catch {
        // ignore close errors
      }
    }

    // Save incoming message / Mitra request in Cache Storage scoped to recipientUid so even if the app was closed,
    // reopening the app merges it ONLY into that recipient's Bell Icon unread list & badge count.
    if ((isMessage || isFriendRequest) && meta.uid) {
      try {
        const cache = await caches.open('semariya-push-meta');
        const prevResp = await cache.match('/__push_missed_chats__');
        const prevList = prevResp ? await prevResp.json().catch(() => []) : [];
        const arr = Array.isArray(prevList) ? prevList : [];
        arr.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: isFriendRequest ? 'friend_request' : 'message',
          convId: payload.convId || '',
          fromUid: payload.fromUid || '',
          fromName: payload.fromName || title,
          recipientUid: meta.uid,
          preview: body,
          createdAt: new Date().toISOString(),
        });
        await cache.put(
          '/__push_missed_chats__',
          new Response(JSON.stringify(arr.slice(-30)), { headers: { 'Content-Type': 'application/json' } }),
        );
      } catch {
        // ignore cache write errors
      }
    }

    // Notify any active/open window clients immediately
    try {
      const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientsList) {
        client.postMessage({
          type: 'PUSH_RECEIVED',
          payload: {
            kind,
            title,
            body,
            convId: payload.convId || '',
            notifId: payload.notifId || '',
            fromUid: payload.fromUid || '',
            fromName: payload.fromName || '',
            recipientUid: payload.recipientUid || '',
            targetUids: Array.isArray(payload.targetUids) ? payload.targetUids : [],
          },
        });
      }
    } catch {
      // ignore postMessage errors
    }

    // Resilient OS lock-screen display: retry with minimal universally supported options
    // if a mobile browser/WebView rejects actions, vibrate, or requireInteraction.
    try {
      await self.registration.showNotification(title, options);
    } catch {
      try {
        await self.registration.showNotification(title, {
          body,
          icon,
          tag,
          dir: 'auto',
          lang: 'hi',
          renotify: true,
          silent: !allowRingtone,
          data: options.data,
        });
      } catch {
        await self.registration.showNotification(title, { body, icon, data: options.data });
      }
    }

    // Increment & display numeric OS app icon unread badge if supported
    try {
      let nextBadge = 1;
      const cache = await caches.open('semariya-push-meta');
      const badgeResp = await cache.match('/__push_badge__');
      if (badgeResp) {
        const json = await badgeResp.json().catch(() => null);
        if (json && typeof json.count === 'number' && Number.isFinite(json.count)) {
          nextBadge = Math.max(1, json.count + 1);
        }
      }
      await cache.put(
        '/__push_badge__',
        new Response(JSON.stringify({ count: nextBadge }), { headers: { 'Content-Type': 'application/json' } }),
      );
      if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
        await self.navigator.setAppBadge(nextBadge);
      }
    } catch {
      // ignore unsupported badge API
    }

    // Best-effort auto-close ringing call notification after 40s if unanswered (server also sends call_cancel)
    if (isCall && payload.roomId) {
      const waitMs = Math.max(2000, Math.min(45000, (options.data.expiresAt || Date.now() + 40000) - Date.now()));
      setTimeout(() => {
        self.registration
          .getNotifications({ tag: `call-${payload.roomId}` })
          .then((list) => list.forEach((n) => n.close()))
          .catch(() => {});
      }, waitMs);
    }
  })();

  event.waitUntil(showTask);
});

// Automatically re-subscribe and sync with server when the browser/OS rotates push endpoints
// while the app is completely closed (critical for uninterrupted lock-screen delivery).
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const meta = await readPushMeta();
        if (!meta.uid) return;

        let vapidKey = meta.vapidPublicKey;
        if (!vapidKey) {
          const keyRes = await fetch('/api/push/public-key');
          if (keyRes.ok) {
            const keyJson = await keyRes.json();
            vapidKey = keyJson?.publicKey || '';
          }
        }
        if (!vapidKey) return;

        const sub =
          event.newSubscription ||
          (await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidKey),
          }));
        if (!sub) return;

        const subJson = sub.toJSON();
        if (!subJson?.endpoint || !subJson?.keys?.p256dh || !subJson?.keys?.auth) return;

        await fetch('/api/push/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid: meta.uid,
            isPastorOrAdmin: meta.isPastorOrAdmin,
            subscription: {
              endpoint: subJson.endpoint,
              keys: {
                p256dh: subJson.keys.p256dh,
                auth: subJson.keys.auth,
              },
            },
            deviceLabel: 'SW Auto-Renewed Device',
          }),
        });
      } catch {
        // retry happens on next foreground open
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  const data = event.notification.data || {};
  const action = event.action || '';
  event.notification.close();

  // Decline incoming call right from the lock screen / OS notification
  if (data.kind === 'call' && action === 'decline' && data.roomId) {
    event.waitUntil(
      (async () => {
        const meta = await readPushMeta();
        await fetch('/api/push/call-action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'decline',
            roomId: data.roomId,
            targetUid: data.fromUid || '',
            byUid: meta.uid || '',
            byName: meta.name || 'Member',
          }),
        }).catch(() => {});
      })(),
    );
    return;
  }

  const isCallAccept = data.kind === 'call' && data.roomId && action !== 'decline';
  const isEmergencyAccept = data.kind === 'emergency_prayer' && action === 'accept' && data.notifId;
  const targetUrl = isEmergencyAccept
    ? `/?acceptEmergency=${encodeURIComponent(data.notifId)}`
    : data.url || '/';

  event.waitUntil(
    (async () => {
      const meta = await readPushMeta();

      if (isCallAccept) {
        await fetch('/api/push/call-action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'accept',
            roomId: data.roomId,
            targetUid: data.fromUid || '',
            byUid: meta.uid || '',
            byName: meta.name || 'Member',
          }),
        }).catch(() => {});
      }

      if (isEmergencyAccept && meta.uid) {
        await fetch('/api/push/emergency-accept', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ notifId: data.notifId, uid: meta.uid }),
        }).catch(() => {});
      }

      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({
            type: isEmergencyAccept ? 'EMERGENCY_ACCEPT' : 'PUSH_OPEN',
            payload: data,
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })(),
  );
});
