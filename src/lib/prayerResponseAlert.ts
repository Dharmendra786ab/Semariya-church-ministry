import { addDoc, collection } from 'firebase/firestore';
import { db } from './firebase';
import { sendBackgroundPushEvent } from './backgroundPush';
import type { AppLang } from '../types/models';

export async function notifyPrayerAcceptedToRequester(params: {
  prayerId: string;
  requesterUid?: string;
  requesterName?: string;
  prayerDetails?: string;
  actorUid: string;
  actorName: string;
  isPastorOrAdmin: boolean;
  isPrivate?: boolean;
  isEmergency?: boolean;
  responseText?: string;
  lang?: AppLang;
}): Promise<void> {
  const requesterUid = (params.requesterUid || '').trim();
  const actorUid = (params.actorUid || '').trim();
  if (!requesterUid || !actorUid || !params.prayerId || !params.isPastorOrAdmin) return;
  if (requesterUid === actorUid) return;

  const lang: AppLang = params.lang || 'hi';
  const actorName = (params.actorName || 'Admin').trim().slice(0, 120) || 'Admin';
  const cleanReply = (params.responseText || '').trim().slice(0, 600);
  const cleanPrayerSnippet = (params.prayerDetails || '').trim().slice(0, 400);
  const now = new Date().toISOString();

  const title =
    lang === 'hi'
      ? `🙏 ${actorName} ने आपकी प्रार्थना स्वीकार कर ली`
      : `🙏 ${actorName} accepted your prayer request`;

  const message =
    lang === 'hi'
      ? cleanReply
        ? `${actorName} ने आपकी प्रार्थना स्वीकार कर ली है और प्रार्थना जारी है। संदेश: ${cleanReply}`
        : `${actorName} ने आपकी प्रार्थना स्वीकार कर ली है और आपके लिए प्रार्थना चालू / जारी है।`
      : cleanReply
        ? `${actorName} accepted your prayer request and is praying for you. Message: ${cleanReply}`
        : `${actorName} accepted your prayer request and is praying for you.`;

  const detailLines = [
    lang === 'hi'
      ? `स्वीकारकर्ता: ${actorName} (प्रार्थना चालू / जारी है)`
      : `Accepted by: ${actorName} (Prayer ongoing)`,
    ...(cleanReply
      ? [lang === 'hi' ? `संदेश: ${cleanReply}` : `Message: ${cleanReply}`]
      : []),
    ...(cleanPrayerSnippet
      ? [lang === 'hi' ? `आपका प्रार्थना निवेदन: ${cleanPrayerSnippet}` : `Your prayer request: ${cleanPrayerSnippet}`]
      : []),
  ];

  const payload: Record<string, unknown> = {
    title: title.slice(0, 160),
    message: message.slice(0, 1000),
    fullDetails: detailLines.join('\n\n').slice(0, 4000),
    metaPrimary: `${lang === 'hi' ? 'स्वीकारकर्ता:' : 'Accepted by:'} ${actorName}`.slice(0, 240),
    metaSecondary: (
      lang === 'hi' ? 'स्थिति: प्रार्थना स्वीकार की गई · प्रार्थना जारी' : 'Status: Prayer Accepted & Ongoing'
    ).slice(0, 300),
    category: 'prayer',
    sourceType: 'prayer',
    sourceId: params.prayerId.slice(0, 128),
    targetUserId: requesterUid,
    isPrivate: false,
    authorId: actorUid,
    authorName: actorName,
    readBy: [],
    dismissedBy: [],
    isDeleted: false,
    createdAt: now,
  };

  let createdNotifId = '';
  try {
    const createdNotif = await addDoc(collection(db, 'notifications'), payload);
    createdNotifId = createdNotif.id;
  } catch (err) {
    console.warn('Prayer acceptance notification doc error:', err);
  }

  sendBackgroundPushEvent({
    kind: 'prayer',
    category: 'prayer',
    audience: 'users',
    targetUids: [requesterUid],
    excludeUid: actorUid,
    fromUid: actorUid,
    fromName: actorName,
    title: title.slice(0, 140),
    body: message.slice(0, 320),
    notifId: createdNotifId || undefined,
    url: createdNotifId ? `/?openNotif=${encodeURIComponent(createdNotifId)}` : '/?openTab=prayer',
    dedupKey: `prayer-accept:${params.prayerId}:${actorUid}:${Math.floor(Date.now() / 4000)}`,
  });
}
