export type UserRole = 'member' | 'pastor' | 'admin' | 'super_admin';
export type AccountStatus = 'active' | 'suspended' | 'deleted';
export type AppLang = 'hi' | 'en';
export type NavTab =
  | 'home'
  | 'prayer'
  | 'bible'
  | 'geet'
  | 'fellowship'
  | 'sermons'
  | 'samajseva'
  | 'chat'
  | 'giving'
  | 'events'
  | 'notifications'
  | 'about'
  | 'admin'
  | 'settings';

export interface PublicProfile {
  uid: string;
  memberCode: string;
  fullName: string;
  role: UserRole;
  status: AccountStatus;
  avatarUrl?: string;
  bio?: string;
  onlineVisibility: boolean;
  lastSeenAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserAccount {
  uid: string;
  memberCode: string;
  fullName: string;
  address: string;
  mobile: string;
  email: string;
  role: UserRole;
  status: AccountStatus;
  preferredLang: AppLang;
  avatarUrl?: string;
  onlineVisibility: boolean;
  deletionRequested: boolean;
  deletionReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PrayerRequest {
  id: string;
  ownerId: string;
  name: string;
  address?: string;
  mobile?: string;
  details: string;
  isPrivate: boolean;
  isEmergency?: boolean;
  acceptedBy?: string[];
  reminderStopped?: boolean;
  reminderStoppedBy?: string;
  reminderStoppedAt?: string;
  status: 'submitted' | 'praying' | 'answered';
  responseText?: string;
  respondedBy?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  attachmentType?: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DailyVerse {
  id: string;
  referenceHi: string;
  referenceEn: string;
  textHi: string;
  textEn: string;
  noteHi?: string;
  noteEn?: string;
  date: string;
  authorId: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BibleBookmark {
  id: string;
  ownerId: string;
  bookId: string;
  chapter: number;
  verse: number;
  note?: string;
  isContinueReading?: boolean;
  createdAt: string;
}

export type BibleHighlightColor = 'none' | 'gold' | 'blue' | 'green';

export interface BibleStudyNote {
  id: string;
  ownerId: string;
  bookId: string;
  bookNameHi: string;
  bookNameEn: string;
  chapter: number;
  verse: number;
  verseTextHi?: string;
  verseTextEn?: string;
  note: string;
  highlightColor: BibleHighlightColor;
  createdAt: string;
  updatedAt: string;
}

export interface FriendRequest {
  id: string;
  senderId: string;
  receiverId: string;
  senderName: string;
  receiverName: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: string;
  updatedAt: string;
}

export interface UserBlock {
  id: string;
  blockerId: string;
  blockedId: string;
  blockedName?: string;
  createdAt: string;
}

export interface FellowshipGroup {
  id: string;
  name: string;
  description: string;
  creatorId: string;
  memberCount: number;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GroupMember {
  uid: string;
  fullName: string;
  role: 'owner' | 'moderator' | 'member';
  joinedAt: string;
}

export interface Conversation {
  id: string;
  type: 'direct' | 'group';
  title?: string;
  groupId?: string;
  creatorId?: string;
  adminIds?: string[];
  adminOnlyMessaging?: boolean;
  participantIds: string[];
  lastMessageText?: string;
  lastMessageAt?: string;
  lastSenderId?: string;
  lastSenderName?: string;
  deletedBy?: string[];
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  attachmentUrl?: string;
  attachmentName?: string;
  attachmentType?: string;
  locationLat?: number;
  locationLng?: number;
  locationLabel?: string;
  linkUrl?: string;
  replyToId?: string;
  replyToText?: string;
  forwarded?: boolean;
  isDeleted: boolean;
  unsent?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  readBy?: string[];
  createdAt: string;
}

export interface Meeting {
  id: string;
  title: string;
  description: string;
  scheduledDate: string;
  scheduledTime: string;
  hostId: string;
  hostName: string;
  roomCode: string;
  status: 'scheduled' | 'live' | 'ended';
  recordingAllowed: boolean;
  maxParticipants?: number;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CallLog {
  id: string;
  roomId: string;
  callerId: string;
  callerName: string;
  calleeId?: string;
  calleeName?: string;
  participantIds?: string[];
  callType: 'audio' | 'video' | 'group_audio' | 'group_video';
  status: 'initiated' | 'ringing' | 'connected' | 'ended' | 'missed';
  durationSec?: number;
  createdAt: string;
}

export interface Sermon {
  id: string;
  title: string;
  description: string;
  contentText?: string;
  speaker: string;
  sermonDate: string;
  mediaUrl?: string;
  mediaType: 'text' | 'image' | 'audio' | 'video';
  downloadAllowed: boolean;
  published: boolean;
  authorId: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BroadcastComment {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
}

export interface Donation {
  id: string;
  ownerId: string;
  kind: 'donation' | 'tithing';
  donorName: string;
  address?: string;
  mobile?: string;
  amount: number;
  paymentMethod: 'razorpay' | 'upi' | 'bank_transfer';
  transactionId?: string;
  proofUrl?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  status: 'pending' | 'successful' | 'rejected' | 'failed';
  receiptNumber: string;
  verifiedBy?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentSetting {
  id?: string;
  accountName: string;
  accountHolderName?: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  branchName?: string;
  upiId: string;
  qrImageUrl?: string;
  paymentContactName?: string;
  paymentMobile?: string;
  updatedBy?: string;
  updatedAt: string;
}

export interface ChurchEvent {
  id: string;
  title: string;
  description: string;
  eventDate: string;
  eventTime: string;
  location: string;
  creatorId: string;
  attendanceCount: number;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceRecord {
  uid: string;
  fullName: string;
  status: 'present' | 'absent' | 'excused';
  markedBy: string;
  markedAt: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  category:
    | 'announcement'
    | 'meeting'
    | 'sermon'
    | 'verse'
    | 'event'
    | 'prayer'
    | 'donation'
    | 'samajseva';
  targetUserId?: string;
  authorId: string;
  authorName?: string;
  isPrivate?: boolean;
  sourceType?:
    | 'announcement'
    | 'event'
    | 'prayer'
    | 'donation'
    | 'sermon'
    | 'meeting'
    | 'verse'
    | 'samajseva';
  sourceId?: string;
  fullDetails?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  attachmentType?: string;
  metaPrimary?: string;
  metaSecondary?: string;
  readBy?: string[];
  dismissedBy?: string[];
  isEmergency?: boolean;
  acceptedBy?: string[];
  reminderStopped?: boolean;
  reminderStoppedBy?: string;
  reminderStoppedAt?: string;
  isDeleted: boolean;
  updatedAt?: string;
  createdAt: string;
}

export interface SupportRequest {
  id: string;
  ownerId: string;
  memberName: string;
  subject: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved';
  adminResponse?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ModerationReport {
  id: string;
  reporterId: string;
  targetType: 'user' | 'message' | 'prayer' | 'group';
  targetId: string;
  reason: string;
  attachments?: {
    url: string;
    name: string;
    mimeType: string;
    kind: 'image' | 'video' | 'audio' | 'file' | 'pdf';
  }[];
  status: 'open' | 'reviewed' | 'resolved';
  createdAt: string;
}

export interface ActivityLog {
  id: string;
  actorId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface RecycleBinItem {
  id: string;
  collectionName: string;
  docId: string;
  title: string;
  deletedBy: string;
  deletedByName: string;
  deletedAt: string;
}

export type SamajSevaCategory = 'food' | 'education' | 'health' | 'clothing' | 'relief' | 'other';

export interface SamajSevaAttachment {
  url: string;
  name: string;
  mimeType: string;
  kind: 'image' | 'video' | 'file';
}

export interface SamajSevaEntry {
  id: string;
  ownerId: string;
  title: string;
  category: SamajSevaCategory;
  name: string;
  address?: string;
  mobile?: string;
  serviceDate: string;
  beneficiaries?: number;
  details: string;
  attachments: SamajSevaAttachment[];
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MinistryInfo {
  id?: string;
  ministryName: string;
  contactEmail: string;
  contactPhone: string;
  address: string;
  pastorName?: string;
  worshipTimings?: string;
  aboutText: string;
  updatedBy?: string;
  updatedAt: string;
}

export interface MinistryGalleryPhoto {
  id: string;
  imageUrl: string;
  fileName: string;
  mimeType: string;
  caption?: string;
  authorId: string;
  authorName: string;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MasihiGeetCategory =
  | 'praise'
  | 'grace'
  | 'prayer'
  | 'cross'
  | 'easter'
  | 'christmas'
  | 'spirit'
  | 'psalm'
  | 'fellowship'
  | 'other';

export type GeetBookId =
  | 'masihi'
  | 'bagheli'
  | 'aradhana'
  | 'bhajan'
  | 'ccf'
  | 'hindi_worship'
  | 'kailbari'
  | 'christian'
  | 'madhur'
  | 'ajadi';

export interface MasihiGeetRecord {
  id: string;
  bookId: GeetBookId;
  number: number;
  category: MasihiGeetCategory;
  titleHi: string;
  titleEn: string;
  credit?: string;
  scriptureRef?: string;
  lyricsHi: string;
  lyricsEn: string;
  authorId: string;
  authorName: string;
  source: 'book' | 'custom';
  replacesBuiltInId?: string;
  hiddenBuiltIn?: boolean;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GeetFavoriteRecord {
  id: string;
  ownerId: string;
  songId: string;
  bookId: GeetBookId;
  createdAt: string;
}

export type ContactEntityType = 'prayer' | 'donation' | 'samajseva' | 'event' | 'other';

export interface PrivateContact {
  id: string;
  ownerId: string;
  entityType: ContactEntityType;
  entityId: string;
  mobile: string;
  createdAt: string;
  updatedAt: string;
}

