import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import multer from 'multer';
import QRCode from 'qrcode';
import * as webpush from 'web-push';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import { GoogleGenAI, Modality, ThinkingLevel, type LiveServerMessage } from '@google/genai';
import { createServer as createViteServer } from 'vite';

const geminiClient = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

// Dedicated v1beta client required for Gemini 3.8 TTS models (disable hidden SDK 5x retries so failover is instant)
const audioAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        timeout: 35000,
        retryOptions: { attempts: 1 },
      },
    })
  : null;

// Dedicated v1beta Live API client for seamless Kore female voice fallback when TTS free-tier RPD is reached
const liveAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

const BIBLE_TTS_CACHE_DIR = path.resolve(process.cwd(), 'uploads', 'bible-tts-cache');
fs.mkdirSync(BIBLE_TTS_CACHE_DIR, { recursive: true });
const inFlightTts = new Map<string, Promise<Buffer>>();

const PORT = Number(process.env.PORT || 3000);
const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---- Background Web Push (VAPID) Configuration & Persistent Subscription Store ----
// Stored in a dedicated private directory strictly outside UPLOAD_DIR so /api/files can never serve it.
const PUSH_DATA_DIR = path.resolve(process.cwd(), '.push-data');
fs.mkdirSync(PUSH_DATA_DIR, { recursive: true });
const PUSH_CONFIG_PATH = path.join(PUSH_DATA_DIR, 'push-config.json');
const PUSH_SUBS_PATH = path.join(PUSH_DATA_DIR, 'push-subscriptions.json');
const PUSH_EMERGENCY_PATH = path.join(PUSH_DATA_DIR, 'emergency-reminders.json');

// Migrate any existing push files out of uploads/ automatically if present
for (const fname of ['push-config.json', 'push-subscriptions.json']) {
  const legacyPath = path.join(UPLOAD_DIR, fname);
  const nextPath = path.join(PUSH_DATA_DIR, fname);
  try {
    if (fs.existsSync(legacyPath) && !fs.existsSync(nextPath)) {
      fs.renameSync(legacyPath, nextPath);
    } else if (fs.existsSync(legacyPath)) {
      fs.unlinkSync(legacyPath);
    }
  } catch {
    // ignore migration error
  }
}

function isSafePushEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host === '::1' || host === '[::1]') {
      return false;
    }
    if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function createRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const MAX_BUCKETS = 50_000;
  const pruneTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, entry] of buckets.entries()) {
      if (now >= entry.resetAt) buckets.delete(k);
    }
  }, Math.max(60_000, Math.min(windowMs * 5, 300_000)));
  pruneTimer.unref();

  return (req: Request, res: Response, next: express.NextFunction) => {
    const key = (req.ip || req.socket.remoteAddress || 'anon').slice(0, 64);
    const now = Date.now();
    let entry = buckets.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 1, resetAt: now + windowMs };
      buckets.set(key, entry);
      if (buckets.size > MAX_BUCKETS) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey) buckets.delete(oldestKey);
      }
      next();
      return;
    }
    if (entry.count >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please slow down and try again shortly.' });
      return;
    }
    entry.count += 1;
    next();
  };
}

function safeExtractHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host.toLowerCase();
  } catch {
    return '';
  }
}

function verifySameOrigin(req: Request, res: Response, next: express.NextFunction) {
  const origin = req.headers.origin;
  if (!origin) {
    next();
    return;
  }
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite === 'same-origin') {
    next();
    return;
  }
  const rawHosts = [
    String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase(),
    String(req.headers.host || '').split(',')[0].trim().toLowerCase(),
    process.env.APP_URL ? safeExtractHost(process.env.APP_URL) : '',
  ].filter(Boolean);
  const allowedHostnames = new Set<string>();
  for (const h of rawHosts) {
    allowedHostnames.add(h);
    allowedHostnames.add(h.split(':')[0]);
  }
  try {
    const originUrl = new URL(origin);
    const originHost = originUrl.host.toLowerCase();
    const originHostname = originUrl.hostname.toLowerCase();
    if (allowedHostnames.has(originHost) || allowedHostnames.has(originHostname)) {
      next();
      return;
    }
    const isInternalProxyHost =
      rawHosts.length === 0 ||
      rawHosts.every((h) => h.startsWith('127.0.0.1') || h.startsWith('localhost'));
    if (isInternalProxyHost && originUrl.protocol === 'https:' && originHostname.endsWith('.run.app')) {
      next();
      return;
    }
    res.status(403).json({ error: 'Cross-origin request rejected.' });
    return;
  } catch {
    res.status(403).json({ error: 'Invalid origin header.' });
    return;
  }
}

interface StoredPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  uid: string;
  isPastorOrAdmin: boolean;
  deviceLabel: string;
  updatedAt: string;
}

function loadOrCreateVapidKeys(): { publicKey: string; privateKey: string; subject: string } {
  const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:admin@semariyachurch.org').trim();
  if (envPublic && envPrivate) {
    return { publicKey: envPublic, privateKey: envPrivate, subject };
  }
  try {
    if (fs.existsSync(PUSH_CONFIG_PATH)) {
      const saved = JSON.parse(fs.readFileSync(PUSH_CONFIG_PATH, 'utf8')) as {
        publicKey?: string;
        privateKey?: string;
        subject?: string;
      };
      if (saved.publicKey && saved.privateKey) {
        return { publicKey: saved.publicKey, privateKey: saved.privateKey, subject: saved.subject || subject };
      }
    }
  } catch {
    // regenerate if corrupt
  }
  const generated = webpush.generateVAPIDKeys();
  const config = { publicKey: generated.publicKey, privateKey: generated.privateKey, subject };
  try {
    fs.writeFileSync(PUSH_CONFIG_PATH, JSON.stringify(config, null, 2), { mode: 0o600 });
  } catch {
    // ignore write failure
  }
  return config;
}

const vapidConfig = loadOrCreateVapidKeys();
webpush.setVapidDetails(vapidConfig.subject, vapidConfig.publicKey, vapidConfig.privateKey);

let pushSubscriptions: StoredPushSubscription[] = [];
try {
  if (fs.existsSync(PUSH_SUBS_PATH)) {
    const parsed = JSON.parse(fs.readFileSync(PUSH_SUBS_PATH, 'utf8'));
    if (Array.isArray(parsed)) {
      pushSubscriptions = parsed.filter(
        (s): s is StoredPushSubscription =>
          Boolean(s && typeof s.endpoint === 'string' && typeof s.uid === 'string' && s.keys?.p256dh && s.keys?.auth),
      );
    }
  }
} catch {
  pushSubscriptions = [];
}

let pushSubsSaveTimer: NodeJS.Timeout | null = null;
let pushSubsSaveInFlight = false;
let pushSubsDirty = false;
const MAX_PUSH_SUBSCRIPTIONS = 25_000;
const PUSH_BATCH_SIZE = 50;

// Fast O(1) indexes kept in sync with pushSubscriptions array
const pushByEndpoint = new Map<string, StoredPushSubscription>();
const pushByUid = new Map<string, Set<StoredPushSubscription>>();

function indexPushSubscription(sub: StoredPushSubscription): void {
  const existing = pushByEndpoint.get(sub.endpoint);
  if (existing) {
    const oldSet = pushByUid.get(existing.uid);
    if (oldSet) {
      oldSet.delete(existing);
      if (oldSet.size === 0) pushByUid.delete(existing.uid);
    }
  }
  pushByEndpoint.set(sub.endpoint, sub);
  let set = pushByUid.get(sub.uid);
  if (!set) {
    set = new Set();
    pushByUid.set(sub.uid, set);
  }
  set.add(sub);
}

function removePushSubscriptionByEndpoint(endpoint: string): boolean {
  const existing = pushByEndpoint.get(endpoint);
  if (!existing) return false;
  pushByEndpoint.delete(endpoint);
  const set = pushByUid.get(existing.uid);
  if (set) {
    set.delete(existing);
    if (set.size === 0) pushByUid.delete(existing.uid);
  }
  return true;
}

function rebuildPushIndexes(): void {
  pushByEndpoint.clear();
  pushByUid.clear();
  for (const sub of pushSubscriptions) {
    indexPushSubscription(sub);
  }
}

rebuildPushIndexes();

async function flushPushSubscriptionsNow(): Promise<void> {
  if (pushSubsSaveTimer) {
    clearTimeout(pushSubsSaveTimer);
    pushSubsSaveTimer = null;
  }
  if (!pushSubsDirty || pushSubsSaveInFlight) return;
  pushSubsSaveInFlight = true;
  pushSubsDirty = false;
  const tmpPath = `${PUSH_SUBS_PATH}.tmp`;
  try {
    const snapshot = JSON.stringify(pushSubscriptions);
    await fs.promises.writeFile(tmpPath, snapshot, { mode: 0o600 });
    await fs.promises.rename(tmpPath, PUSH_SUBS_PATH);
  } catch {
    pushSubsDirty = true;
  } finally {
    pushSubsSaveInFlight = false;
    if (pushSubsDirty) {
      savePushSubscriptions();
    }
  }
}

function savePushSubscriptions(): void {
  pushSubsDirty = true;
  if (pushSubsSaveTimer) return;
  pushSubsSaveTimer = setTimeout(() => {
    pushSubsSaveTimer = null;
    void flushPushSubscriptionsNow();
  }, 1500);
  pushSubsSaveTimer.unref();
}

interface PushDispatchReport {
  sent: number;
  failed: number;
  removedExpired: number;
  vapidMismatch: boolean;
  totalCandidates: number;
  lastError: string;
}

async function dispatchWebPushDetailed(
  target: { audience: 'all' | 'admins' | 'users'; uids?: string[]; excludeUid?: string; excludeUids?: string[] },
  payload: Record<string, unknown>,
  options?: { ttl?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high' },
): Promise<PushDispatchReport> {
  const excludeSet = target.excludeUids ? new Set(target.excludeUids) : null;
  let candidates: StoredPushSubscription[];

  if (target.audience === 'users') {
    const uniqueUids = new Set(target.uids || []);
    candidates = [];
    for (const uid of uniqueUids) {
      if (target.excludeUid && uid === target.excludeUid) continue;
      if (excludeSet && excludeSet.has(uid)) continue;
      const set = pushByUid.get(uid);
      if (set) set.forEach((s) => candidates.push(s));
    }
  } else {
    candidates = pushSubscriptions.filter((sub) => {
      if (target.excludeUid && sub.uid === target.excludeUid) return false;
      if (excludeSet && excludeSet.has(sub.uid)) return false;
      if (target.audience === 'admins') return Boolean(sub.isPastorOrAdmin);
      return true;
    });
  }

  if (candidates.length === 0) {
    return {
      sent: 0,
      failed: 0,
      removedExpired: 0,
      vapidMismatch: false,
      totalCandidates: 0,
      lastError: 'no_registered_devices',
    };
  }

  const isPrivateTarget =
    target.audience === 'users' &&
    (payload.kind === 'message' || payload.kind === 'friend_request' || payload.kind === 'call');
  const defaultBody = JSON.stringify(payload);
  const expiredEndpoints = new Set<string>();
  const kindLabel = typeof payload.kind === 'string' ? payload.kind : 'notification';
  const ttl = options?.ttl ?? 3600;
  const urgency = options?.urgency ?? 'high';
  let sentCount = 0;
  let failedCount = 0;
  let vapidMismatch = false;
  let lastError = '';

  // Send in bounded concurrent chunks so thousands of subscribers never exhaust sockets or RAM
  for (let i = 0; i < candidates.length; i += PUSH_BATCH_SIZE) {
    const batch = candidates.slice(i, i + PUSH_BATCH_SIZE);
    await Promise.allSettled(
      batch.map(async (sub) => {
        try {
          const perSubBody = isPrivateTarget
            ? JSON.stringify({ ...payload, recipientUid: sub.uid })
            : defaultBody;
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: sub.keys,
            },
            perSubBody,
            {
              TTL: ttl,
              urgency,
              headers: {
                Urgency: urgency,
              },
            },
          );
          sentCount += 1;
        } catch (err) {
          failedCount += 1;
          const statusCode = (err as { statusCode?: number })?.statusCode;
          const errMsg = statusCode
            ? `HTTP ${statusCode}`
            : err instanceof Error
              ? err.message
              : String(err);
          lastError = errMsg.slice(0, 120);
          if (statusCode === 404 || statusCode === 410) {
            expiredEndpoints.add(sub.endpoint);
          } else if (statusCode === 401 || statusCode === 403) {
            vapidMismatch = true;
            expiredEndpoints.add(sub.endpoint);
            console.warn(
              `WebPush auth error (${statusCode}) for kind=${kindLabel}. Pruning stale subscription so device re-subscribes.`,
            );
          } else {
            console.warn(`WebPush send error (${kindLabel}):`, errMsg);
          }
        }
      }),
    );
  }

  let removedCount = 0;
  if (expiredEndpoints.size > 0) {
    expiredEndpoints.forEach((ep) => {
      if (removePushSubscriptionByEndpoint(ep)) removedCount += 1;
    });
    if (removedCount > 0) {
      pushSubscriptions = Array.from(pushByEndpoint.values());
      savePushSubscriptions();
    }
  }

  return {
    sent: sentCount,
    failed: failedCount,
    removedExpired: removedCount,
    vapidMismatch,
    totalCandidates: candidates.length,
    lastError,
  };
}

async function dispatchWebPush(
  target: { audience: 'all' | 'admins' | 'users'; uids?: string[]; excludeUid?: string; excludeUids?: string[] },
  payload: Record<string, unknown>,
  options?: { ttl?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high' },
): Promise<number> {
  const report = await dispatchWebPushDetailed(target, payload, options);
  return report.sent;
}

const vapidFingerprint = crypto
  .createHash('sha256')
  .update(vapidConfig.publicKey)
  .digest('hex')
  .slice(0, 12);

const recentPushDedup = new Map<string, number>();

function isDuplicatePushKey(dedupKey?: string, ttlMs = 8000): boolean {
  const key = (dedupKey || '').trim();
  if (!key) return false;
  const now = Date.now();
  const prev = recentPushDedup.get(key);
  if (prev && now - prev < ttlMs) {
    return true;
  }
  recentPushDedup.set(key, now);
  if (recentPushDedup.size > 2000) {
    for (const [k, exp] of recentPushDedup.entries()) {
      if (now - exp >= 30_000) recentPushDedup.delete(k);
    }
    if (recentPushDedup.size > 2000) {
      const oldest = recentPushDedup.keys().next().value;
      if (oldest) recentPushDedup.delete(oldest);
    }
  }
  return false;
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/x-png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/amr',
  'audio/wav',
  'audio/webm',
  'audio/ogg',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/3gpp',
  'video/x-matroska',
]);

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/pjpeg': '.jpg',
  'image/png': '.png',
  'image/x-png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'text/plain': '.txt',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/amr': '.amr',
  'audio/wav': '.wav',
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/3gpp': '.3gp',
  'video/x-matroska': '.mkv',
};

const EXT_FALLBACK_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.txt': 'text/plain',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.amr': 'audio/amr',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.3gp': 'video/3gpp',
  '.mkv': 'video/x-matroska',
};

function resolveCanonicalMime(file: Express.Multer.File): string {
  const rawMime = (file.mimetype || '').toLowerCase().split(';')[0].trim();
  if (ALLOWED_MIME_TYPES.has(rawMime)) {
    return rawMime;
  }
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (ext && EXT_FALLBACK_MIME[ext]) {
    return EXT_FALLBACK_MIME[ext];
  }
  return rawMime;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      cb(null, UPLOAD_DIR);
    } catch (err) {
      cb(err instanceof Error ? err : new Error('Upload directory unavailable'), UPLOAD_DIR);
    }
  },
  filename: (req, file, cb) => {
    const mime = resolveCanonicalMime(file);
    const ext = EXT_BY_MIME[mime] || path.extname(file.originalname || '').toLowerCase() || '.bin';
    const safeExt = /^\.[a-z0-9]{1,8}$/i.test(ext) ? ext.toLowerCase() : '.bin';
    const rawFileId = typeof req.query.fileId === 'string' ? req.query.fileId.trim() : '';
    const safeFileId = /^[a-zA-Z0-9_-]{4,96}$/.test(rawFileId)
      ? rawFileId
      : `${Date.now()}-${crypto.randomBytes(12).toString('hex')}`;
    cb(null, `${safeFileId}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const mime = resolveCanonicalMime(file);
    if (ALLOWED_MIME_TYPES.has(mime)) {
      file.mimetype = mime;
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type. Allowed: images, PDF, DOC/DOCX, TXT, audio, video.'));
    }
  },
});

function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeFilename(name: string): boolean {
  return /^[a-zA-Z0-9._-]+$/.test(name) && !name.includes('..');
}

// Prohibited dangerous extensions anywhere in uploaded filenames (guards against double-extension malware bypasses like photo.exe.jpg)
const DANGEROUS_EXT_RE = /\.(exe|dll|bat|cmd|vbs|vbe|js|jse|wsf|wsh|ps1|ps2|sh|bash|py|rb|pl|cgi|php|phtml|php3|php4|php5|php7|phps|pht|phar|jsp|asp|aspx|cer|asa|hta|scr|pif|cpl|jar|class|apk|msi|bin|com|reg|inf)$/i;

function hasDangerousDoubleExtension(filename: string): boolean {
  const parts = filename.toLowerCase().split('.');
  if (parts.length > 2) {
    for (let i = 1; i < parts.length; i++) {
      if (DANGEROUS_EXT_RE.test(`.${parts[i]}`)) {
        return true;
      }
    }
  }
  return false;
}

// Deep binary file inspection: checks file header magic bytes and scans for hidden executable code or virus signatures
function inspectFileForMaliciousContent(filePath: string, declaredMime: string): { safe: boolean; reason?: string } {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buffer = Buffer.alloc(4096);
    const bytesRead = fs.readSync(fd, buffer, 0, 4096, 0);
    fs.closeSync(fd);

    if (bytesRead < 2) {
      return { safe: false, reason: 'Empty or corrupt file.' };
    }

    // Check 1: Prohibit executable header magic bytes
    // Windows PE (MZ) binary header
    if (buffer[0] === 0x4d && buffer[1] === 0x5a) {
      return { safe: false, reason: 'Windows executable / PE binary format is strictly prohibited.' };
    }
    // Linux ELF binary header (\x7fELF)
    if (bytesRead >= 4 && buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) {
      return { safe: false, reason: 'Linux binary ELF format is strictly prohibited.' };
    }
    // Java Class / Mach-O binary
    if (bytesRead >= 4 && ((buffer[0] === 0xca && buffer[1] === 0xfe && buffer[2] === 0xba && buffer[3] === 0xbe) ||
                           (buffer[0] === 0xfe && buffer[1] === 0xed && buffer[2] === 0xfa && buffer[3] === 0xce))) {
      return { safe: false, reason: 'Compiled binary code is strictly prohibited.' };
    }
    // Shell script hashbang (#!/...)
    if (buffer[0] === 0x23 && buffer[1] === 0x21) {
      return { safe: false, reason: 'Shell scripts and executable scripts are strictly prohibited.' };
    }

    // Check 2: Embedded script or web shell markers in non-script uploads
    const asciiSample = buffer.toString('utf8', 0, Math.min(bytesRead, 2048)).toLowerCase();
    if (asciiSample.includes('<?php') || asciiSample.includes('<?=') ||
        asciiSample.includes('<script') || asciiSample.includes('javascript:') ||
        asciiSample.includes('<iframe') || asciiSample.includes('<embed')) {
      return { safe: false, reason: 'Embedded script or active code detected inside uploaded media.' };
    }

    // Check 3: True magic byte verification for declared media types
    if (declaredMime.startsWith('image/jpeg')) {
      if (buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
        return { safe: false, reason: 'Invalid or forged JPEG header.' };
      }
    } else if (declaredMime.startsWith('image/png')) {
      if (bytesRead < 8 || buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47 ||
          buffer[4] !== 0x0d || buffer[5] !== 0x0a || buffer[6] !== 0x1a || buffer[7] !== 0x0a) {
        return { safe: false, reason: 'Invalid or forged PNG header.' };
      }
    } else if (declaredMime.startsWith('image/gif')) {
      const sig = buffer.toString('ascii', 0, 6);
      if (sig !== 'GIF87a' && sig !== 'GIF89a') {
        return { safe: false, reason: 'Invalid or forged GIF header.' };
      }
    } else if (declaredMime.startsWith('application/pdf')) {
      const pdfSig = buffer.toString('ascii', 0, 5);
      if (pdfSig !== '%PDF-') {
        return { safe: false, reason: 'Invalid or forged PDF header.' };
      }
    }

    return { safe: true };
  } catch {
    return { safe: false, reason: 'Could not verify file integrity.' };
  }
}

// Attack vector signatures for the application firewall (WAF)
const ATTACK_SIGNATURES = [
  // Directory & Path traversal attacks
  /(?:\.\.[/\\]|%2e%2e[/\\]|%252e%252e[/\\]|\.\.%2f|\.\.%5c)/i,
  // Null-byte injection
  /(?:%00|\x00)/,
  // Command execution and shell injection tokens in query/params
  /(?:;\s*(?:rm|cat|bash|sh|curl|wget|nc|chmod|eval|exec|python|perl|powershell)\b|\|\s*(?:rm|cat|bash|sh|curl|wget)|\$\(\s*(?:rm|cat|bash|sh|curl|wget)|`\s*(?:rm|cat|bash|sh|curl|wget))/i,
  // SQL/NoSQL injection tokens in URL/params
  /(?:\bUNION\s+ALL\s+SELECT\b|\bUNION\s+SELECT\b|\bDROP\s+TABLE\b|\bDELETE\s+FROM\b|\bINFORMATION_SCHEMA\b|'\s*OR\s*'1'\s*=\s*'1'|--\s*$)/i,
  // Cross-Site Scripting (XSS) tags in query parameters
  /(?:<script\b|javascript:\s*|vbscript:\s*|<iframe\b|<embed\b|<object\b|on(?:error|load|click|mouseover|focus)\s*=)/i,
];

// Block known malicious vulnerability scanners and brute-force tools
const SCANNER_UA_RE = /(?:sqlmap|nikto|acunetix|wpscan|dirbuster|gobuster|masscan|zgrab|nmap)/i;

// In-memory firewall IP violation and temporary ban tracker
const blockedIPs = new Map<string, number>();
const ipViolations = new Map<string, { count: number; firstViolation: number }>();

function recordSecurityViolation(ip: string): void {
  const now = Date.now();
  let v = ipViolations.get(ip);
  if (!v || now - v.firstViolation > 300_000) {
    v = { count: 1, firstViolation: now };
  } else {
    v.count += 1;
  }
  ipViolations.set(ip, v);
  if (v.count >= 4) {
    blockedIPs.set(ip, now + 15 * 60_000); // 15-minute firewall ban
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.json({ limit: '2mb' }));

  // Lightweight async gzip compression for JSON API responses (non-blocking for event loop under heavy traffic)
  app.use((req, res, next) => {
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (!acceptEnc.includes('gzip') || req.method === 'HEAD' || req.path.startsWith('/api/bible/tts') || req.path.startsWith('/api/files')) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      try {
        const serialized = JSON.stringify(body);
        if (serialized.length < 1024 || serialized.length > 2_000_000) {
          return origJson(body);
        }
        zlib.gzip(Buffer.from(serialized, 'utf8'), (gzErr, compressed) => {
          if (res.headersSent) return;
          if (gzErr || !compressed) {
            origJson(body);
            return;
          }
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Length', String(compressed.length));
          res.send(compressed);
        });
        return res;
      } catch {
        return origJson(body);
      }
    }) as typeof res.json;
    next();
  });

  // Advance Application Firewall (WAF) Middleware: blocks SQLi, XSS, Path Traversal, Null Bytes, and Malicious Scanners
  app.use((req: Request, res: Response, next: express.NextFunction) => {
    const ip = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
    const now = Date.now();

    // Check if IP is currently under temporary firewall ban
    const banUntil = blockedIPs.get(ip);
    if (banUntil && now < banUntil) {
      res.status(403).json({
        error: 'Firewall: Access temporarily suspended due to repeated security policy violations. Please retry later.',
      });
      return;
    } else if (banUntil && now >= banUntil) {
      blockedIPs.delete(ip);
      ipViolations.delete(ip);
    }

    // Block automated vulnerability and scanner tools
    const ua = String(req.headers['user-agent'] || '');
    if (SCANNER_UA_RE.test(ua)) {
      recordSecurityViolation(ip);
      res.status(403).json({ error: 'Firewall: Malicious scanning tool blocked.' });
      return;
    }

    // Inspect request URL and decoded components
    const rawUrl = req.originalUrl || req.url || '';
    let decodedUrl = rawUrl;
    try {
      decodedUrl = decodeURIComponent(rawUrl);
    } catch {}

    for (const pattern of ATTACK_SIGNATURES) {
      if (pattern.test(rawUrl) || pattern.test(decodedUrl)) {
        recordSecurityViolation(ip);
        res.status(403).json({ error: 'Firewall: Malicious request blocked by application security rule.' });
        return;
      }
    }

    next();
  });

  // Security headers & Content Security Policy (allows preview iframe while blocking clickjacking & data exfiltration)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
    res.setHeader('X-DNS-Prefetch-Control', 'on');
    // Keeps window.opener alive for Firebase Google Auth popups across Chrome/Edge/Safari
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://*.google.com https://www.google.com https://*.gstatic.com https://www.gstatic.com https://www.recaptcha.net https://recaptcha.net https://*.firebaseio.com https://*.firebaseapp.com https://*.googleapis.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://*.googleapis.com https://*.gstatic.com https://*.google.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob: https://*.googleusercontent.com https://*.googleapis.com https://*.gstatic.com https://*.google.com https://www.recaptcha.net https://recaptcha.net https://*.tile.openstreetmap.org https://server.arcgisonline.com",
        "media-src 'self' data: blob:",
        "worker-src 'self' blob:",
        "connect-src 'self' ws: wss: https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://*.cloudfunctions.net https://*.gstatic.com https://www.gstatic.com https://*.google.com https://www.google.com https://www.recaptcha.net https://recaptcha.net https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
        "frame-src 'self' https://*.google.com https://www.google.com https://accounts.google.com https://www.recaptcha.net https://recaptcha.net https://*.firebaseapp.com https://*.firebaseio.com",
        "frame-ancestors 'self' https://ais-*.run.app https://*.google.com",
        "object-src 'none'",
        "base-uri 'self'",
      ].join('; ')
    );
    next();
  });

  const apiFirewallLimiter = createRateLimiter(600, 60_000); // 600 req/min global protection
  app.use('/api/', apiFirewallLimiter);

  const pushLimiter = createRateLimiter(240, 60_000);
  const uploadLimiter = createRateLimiter(40, 60_000);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'Semariya Church Ministry',
      timestamp: new Date().toISOString(),
    });
  });

  // Always serve push service worker fresh with root scope allowed
  app.get('/push-sw.js', (_req: Request, res: Response) => {
    const publicSw = path.resolve(process.cwd(), 'public', 'push-sw.js');
    const distSw = path.resolve(process.cwd(), 'dist', 'push-sw.js');
    const targetSw = fs.existsSync(publicSw) ? publicSw : distSw;
    if (!fs.existsSync(targetSw)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(targetSw);
  });

  // Always serve Web App Manifest with the correct MIME type in both dev and production
  app.get(['/manifest.webmanifest', '/manifest.json'], (_req: Request, res: Response) => {
    const publicManifest = path.resolve(process.cwd(), 'public', 'manifest.webmanifest');
    const distManifest = path.resolve(process.cwd(), 'dist', 'manifest.webmanifest');
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    if (fs.existsSync(publicManifest)) {
      res.sendFile(publicManifest);
      return;
    }
    if (fs.existsSync(distManifest)) {
      res.sendFile(distManifest);
      return;
    }
    res.json({
      id: '/',
      name: 'Semariya Church Ministry',
      short_name: 'Semariya',
      description: 'Bilingual Hindi and English Christian Church Community Management Platform.',
      theme_color: '#085AAC',
      background_color: '#085AAC',
      display: 'standalone',
      start_url: '/',
      scope: '/',
      orientation: 'portrait-primary',
      lang: 'hi',
      icons: [
        {
          src: '/pwa-192x192.png',
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/pwa-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/pwa-maskable-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
    });
  });

  // Official Android Digital Asset Links for Trusted Web Activity (TWA) APK full-screen verification
  app.get('/.well-known/assetlinks.json', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');

    const pkg = (process.env.ANDROID_PACKAGE_NAME || 'org.semariya.churchapp').trim();
    const rawFingerprints = (process.env.ANDROID_TWA_SHA256 || '')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(s));

    if (rawFingerprints.length > 0 && /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(pkg)) {
      res.json([
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: pkg,
            sha256_cert_fingerprints: rawFingerprints,
          },
        },
      ]);
      return;
    }

    const publicAssetLinks = path.resolve(process.cwd(), 'public', '.well-known', 'assetlinks.json');
    const distAssetLinks = path.resolve(process.cwd(), 'dist', '.well-known', 'assetlinks.json');
    if (fs.existsSync(publicAssetLinks)) {
      res.sendFile(publicAssetLinks);
      return;
    }
    if (fs.existsSync(distAssetLinks)) {
      res.sendFile(distAssetLinks);
      return;
    }
    res.json([]);
  });

  // Background Web Push API routes
  app.get('/api/push/public-key', (_req: Request, res: Response) => {
    res.json({
      configured: true,
      publicKey: vapidConfig.publicKey,
    });
  });

  app.get('/api/push/status', (req: Request, res: Response) => {
    const uid = typeof req.query.uid === 'string' ? req.query.uid.trim().slice(0, 128) : '';
    const endpoint = typeof req.query.endpoint === 'string' ? req.query.endpoint.trim() : '';
    const userSet = uid ? pushByUid.get(uid) : undefined;
    const epSub = endpoint ? pushByEndpoint.get(endpoint) : undefined;
    const endpointRegistered = Boolean(epSub && (!uid || epSub.uid === uid));
    res.json({
      configured: true,
      vapidFingerprint,
      subscribedForUid: Boolean(userSet && userSet.size > 0),
      endpointRegistered,
      userDeviceCount: userSet ? userSet.size : 0,
      totalSubscribers: pushByEndpoint.size,
    });
  });

  const subscribeSchema = z.object({
    uid: z.string().min(4).max(128),
    isPastorOrAdmin: z.boolean().optional(),
    deviceLabel: z.string().max(160).optional(),
    subscription: z.object({
      endpoint: z.string().url().refine(isSafePushEndpoint, 'Invalid or disallowed push endpoint'),
      keys: z.object({
        p256dh: z.string().min(10).max(300),
        auth: z.string().min(6).max(200),
      }),
    }),
  });

  app.post('/api/push/subscribe', verifySameOrigin, pushLimiter, (req: Request, res: Response) => {
    const parsed = subscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid push subscription payload.' });
      return;
    }
    const { uid, isPastorOrAdmin, deviceLabel, subscription } = parsed.data;
    const now = new Date().toISOString();

    // Remove duplicate endpoint entry in O(1)
    removePushSubscriptionByEndpoint(subscription.endpoint);

    // Keep at most 5 active devices per user to bound memory/storage
    const existingSet = pushByUid.get(uid);
    if (existingSet && existingSet.size >= 5) {
      let oldest: StoredPushSubscription | null = null;
      for (const s of existingSet) {
        if (!oldest || s.updatedAt.localeCompare(oldest.updatedAt) < 0) oldest = s;
      }
      if (oldest) removePushSubscriptionByEndpoint(oldest.endpoint);
    }

    const nextSub: StoredPushSubscription = {
      endpoint: subscription.endpoint,
      keys: subscription.keys,
      uid,
      isPastorOrAdmin: Boolean(isPastorOrAdmin),
      deviceLabel: (deviceLabel || '').slice(0, 120),
      updatedAt: now,
    };
    indexPushSubscription(nextSub);

    // Keep total subscription store bounded via oldest insertion eviction
    while (pushByEndpoint.size > MAX_PUSH_SUBSCRIPTIONS) {
      const oldestEp = pushByEndpoint.keys().next().value;
      if (!oldestEp) break;
      removePushSubscriptionByEndpoint(oldestEp);
    }
    pushSubscriptions = Array.from(pushByEndpoint.values());
    savePushSubscriptions();
    res.json({ ok: true, userDeviceCount: pushByUid.get(uid)?.size || 0 });
  });

  app.post('/api/push/unsubscribe', verifySameOrigin, pushLimiter, (req: Request, res: Response) => {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
    if (!endpoint) {
      res.status(400).json({ error: 'Endpoint required.' });
      return;
    }
    if (removePushSubscriptionByEndpoint(endpoint)) {
      pushSubscriptions = Array.from(pushByEndpoint.values());
      savePushSubscriptions();
    }
    res.json({ ok: true });
  });

  app.post('/api/push/test', verifySameOrigin, pushLimiter, async (req: Request, res: Response) => {
    const uid = typeof req.body?.uid === 'string' ? req.body.uid.slice(0, 128) : '';
    const isHi = req.body?.lang !== 'en';
    const testType = typeof req.body?.type === 'string' ? req.body.type : 'notification';
    if (!uid) {
      res.status(400).json({ error: 'User ID required.' });
      return;
    }

    let testPayload: Record<string, unknown>;
    let ttl = 300;
    if (testType === 'call') {
      ttl = 45;
      testPayload = {
        kind: 'call',
        roomId: `test-call-${Date.now()}`,
        callType: 'audio',
        fromUid: 'test-system',
        fromName: isHi ? 'सेमरिया चर्च (टेस्ट)' : 'Semariya Church (Test)',
        title: isHi ? '📞 टेस्ट कॉल — लॉक स्क्रीन अलर्ट चालू है!' : '📞 Test Call — Lock-screen alerts work!',
        body: isHi
          ? 'फोन लॉक या ऐप बंद होने पर भी कॉल इसी तरह बजेगी।'
          : 'Incoming calls will ring like this even when your screen is locked.',
        requireInteraction: true,
        expiresAt: Date.now() + 30_000,
      };
    } else if (testType === 'message') {
      testPayload = {
        kind: 'message',
        fromUid: 'test-system',
        fromName: isHi ? 'सेमरिया चर्च (टेस्ट)' : 'Semariya Church (Test)',
        title: isHi ? '💬 टेस्ट संदेश — लॉक स्क्रीन अलर्ट चालू है!' : '💬 Test Message — Lock-screen alert active!',
        body: isHi
          ? 'फोन लॉक होने पर भी नए चैट संदेश इसी तरह दिखेंगे।'
          : 'New chat messages will appear on your lock screen like this.',
        convId: 'test-lockscreen',
        requireInteraction: false,
        url: '/?openTab=chat',
      };
    } else if (testType === 'prayer') {
      testPayload = {
        kind: 'prayer',
        title: isHi ? '🙏 टेस्ट प्रार्थना निवेदन' : '🙏 Test Prayer Request',
        body: isHi
          ? 'नई प्रार्थना निवेदन इसी तरह आपके लॉक स्क्रीन पर दिखेगी।'
          : 'New prayer requests will appear like this on your lock screen.',
        requireInteraction: true,
        url: '/?openTab=prayer',
      };
    } else if (testType === 'emergency') {
      ttl = 120;
      testPayload = {
        kind: 'emergency_prayer',
        notifId: `test-emerg-${Date.now()}`,
        round: 1,
        title: isHi ? '🚨 टेस्ट आपातकालीन प्रार्थना' : '🚨 Test Emergency Prayer',
        body: isHi
          ? 'आपातकालीन प्रार्थना हर 30 सेकंड में ऐसे ही लॉक स्क्रीन पर अलर्ट देगी।'
          : 'Emergency prayers repeat on your lock screen every 30 seconds like this.',
        requireInteraction: true,
        url: '/?openTab=prayer',
      };
    } else {
      testPayload = {
        kind: 'notification',
        title: isHi ? 'सेमरिया चर्च — बैकग्राउंड अलर्ट चालू है!' : 'Semariya Church — Background Alerts Active!',
        body: isHi
          ? 'अब ऐप बंद होने पर भी कॉल, प्रार्थना, इमरजेंसी रिमाइंडर और सूचनाएं इसी तरह मिलेंगी।'
          : 'Calls, prayers, emergency reminders, and notices will now arrive even when closed.',
        url: '/',
      };
    }

    const report = await dispatchWebPushDetailed(
      { audience: 'users', uids: [uid] },
      testPayload,
      { ttl, urgency: 'high' },
    );
    res.json({
      ok: report.sent > 0,
      sent: report.sent,
      failed: report.failed,
      removedExpired: report.removedExpired,
      vapidMismatch: report.vapidMismatch,
      totalCandidates: report.totalCandidates,
      lastError: report.lastError,
      type: testType,
    });
  });

  const pushSendSchema = z.object({
    kind: z.enum(['notification', 'prayer', 'friend_request', 'message']),
    category: z.string().max(40).optional(),
    audience: z.enum(['all', 'admins', 'users']),
    targetUids: z.array(z.string().max(128)).max(100).optional(),
    excludeUid: z.string().max(128).optional(),
    title: z.string().min(1).max(160),
    body: z.string().max(400).default(''),
    convId: z.string().max(128).optional(),
    notifId: z.string().max(128).optional(),
    fromUid: z.string().max(128).optional(),
    fromName: z.string().max(120).optional(),
    url: z.string().max(300).optional(),
    dedupKey: z.string().max(160).optional(),
  });

  app.post('/api/push/send', verifySameOrigin, pushLimiter, async (req: Request, res: Response) => {
    const parsed = pushSendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid push event payload.' });
      return;
    }
    const d = parsed.data;
    const isPrivateKind = d.kind === 'message' || d.kind === 'friend_request';
    if (isPrivateKind && d.audience !== 'users') {
      res.status(400).json({ error: 'Private chat/friend notifications must target specific recipients.' });
      return;
    }
    const cleanTargetUids = isPrivateKind
      ? Array.from(
          new Set(
            (d.targetUids || [])
              .map((u) => u.trim())
              .filter((u) => u && u !== d.excludeUid && u !== d.fromUid),
          ),
        )
      : d.targetUids;
    if (isPrivateKind && (!cleanTargetUids || cleanTargetUids.length === 0)) {
      res.json({ ok: true, sent: 0 });
      return;
    }
    if (isDuplicatePushKey(d.dedupKey, 10_000)) {
      res.json({ ok: true, sent: 0, deduped: true });
      return;
    }
    const sent = await dispatchWebPush(
      { audience: d.audience, uids: cleanTargetUids, excludeUid: d.excludeUid || d.fromUid },
      {
        kind: d.kind,
        category: d.category || '',
        title: d.title,
        body: d.body,
        convId: d.convId || '',
        notifId: d.notifId || '',
        fromUid: d.fromUid || '',
        fromName: d.fromName || '',
        ...(isPrivateKind && cleanTargetUids ? { targetUids: cleanTargetUids } : {}),
        ...(d.url ? { url: d.url } : {}),
      },
      { ttl: 86400, urgency: 'high' },
    );
    res.json({ ok: true, sent });
  });

  // Repeating 30-second Emergency Prayer Web Push scheduler (persisted to disk so server restarts resume active reminders)
  interface EmergencyReminderState {
    notifId: string;
    audience: 'all' | 'admins';
    authorId: string;
    title: string;
    body: string;
    acceptedUids: Set<string>;
    timer: NodeJS.Timeout;
    sentCount: number;
    createdAtMs: number;
  }
  interface PersistedEmergencyReminder {
    notifId: string;
    audience: 'all' | 'admins';
    authorId: string;
    title: string;
    body: string;
    acceptedUids: string[];
    sentCount: number;
    createdAtMs: number;
  }
  const activeEmergencyReminders = new Map<string, EmergencyReminderState>();
  const stoppedEmergencyNotifs = new Set<string>();
  const EMERGENCY_REMIND_INTERVAL_MS = 30_000;
  const EMERGENCY_MAX_DURATION_MS = 5 * 60 * 1000; // Auto-stop after 5 minutes
  const EMERGENCY_MAX_REPEATS = 10; // t=0 plus repeats every 30s within 5 minutes

  const MAX_ACTIVE_EMERGENCY_REMINDERS = 100;
  let emergencySaveTimer: NodeJS.Timeout | null = null;
  let emergencySaveInFlight = false;
  let emergencyDirty = false;

  async function flushEmergencyRemindersNow(): Promise<void> {
    if (emergencySaveTimer) {
      clearTimeout(emergencySaveTimer);
      emergencySaveTimer = null;
    }
    if (!emergencyDirty || emergencySaveInFlight) return;
    emergencySaveInFlight = true;
    emergencyDirty = false;
    const tmpPath = `${PUSH_EMERGENCY_PATH}.tmp`;
    try {
      const active: PersistedEmergencyReminder[] = Array.from(activeEmergencyReminders.values()).map((e) => ({
        notifId: e.notifId,
        audience: e.audience,
        authorId: e.authorId,
        title: e.title,
        body: e.body,
        acceptedUids: Array.from(e.acceptedUids),
        sentCount: e.sentCount,
        createdAtMs: e.createdAtMs,
      }));
      if (stoppedEmergencyNotifs.size > 1000) {
        const keep = Array.from(stoppedEmergencyNotifs).slice(-500);
        stoppedEmergencyNotifs.clear();
        keep.forEach((id) => stoppedEmergencyNotifs.add(id));
      }
      const stopped = Array.from(stoppedEmergencyNotifs).slice(-500);
      await fs.promises.writeFile(tmpPath, JSON.stringify({ active, stopped }), { mode: 0o600 });
      await fs.promises.rename(tmpPath, PUSH_EMERGENCY_PATH);
    } catch {
      emergencyDirty = true;
    } finally {
      emergencySaveInFlight = false;
      if (emergencyDirty) saveEmergencyReminders();
    }
  }

  function saveEmergencyReminders(): void {
    emergencyDirty = true;
    if (emergencySaveTimer) return;
    emergencySaveTimer = setTimeout(() => {
      emergencySaveTimer = null;
      void flushEmergencyRemindersNow();
    }, 1000);
    emergencySaveTimer.unref();
  }

  function buildEmergencyPushPayload(
    notifId: string,
    title: string,
    bodyText: string,
    round: number,
    authorId = '',
  ): Record<string, unknown> {
    const cleanBody = bodyText.trim();
    const displayBody =
      round > 1
        ? cleanBody
          ? `⏰ रिमाइंडर #${round} • ${cleanBody}`
          : `⏰ रिमाइंडर #${round} • स्वीकार करने के लिए टैप करें`
        : cleanBody || 'आपातकालीन प्रार्थना निवेदन — स्वीकार करने के लिए टैप करें';
    return {
      kind: 'emergency_prayer',
      notifId,
      authorId,
      round,
      tag: `emergency-prayer-${notifId}`,
      title,
      body: displayBody.slice(0, 260),
      requireInteraction: true,
      url: `/?openNotif=${encodeURIComponent(notifId)}`,
    };
  }

  function scheduleEmergencyReminderLoop(params: {
    notifId: string;
    audience: 'all' | 'admins';
    authorId: string;
    title: string;
    body: string;
    acceptedUids: Set<string>;
    sentCount: number;
    createdAtMs: number;
  }): void {
    const prev = activeEmergencyReminders.get(params.notifId);
    if (prev) {
      clearInterval(prev.timer);
      activeEmergencyReminders.delete(params.notifId);
    }

    if (
      Date.now() - params.createdAtMs >= EMERGENCY_MAX_DURATION_MS ||
      params.sentCount >= EMERGENCY_MAX_REPEATS
    ) {
      return;
    }

    const timer = setInterval(() => {
      const entry = activeEmergencyReminders.get(params.notifId);
      if (
        !entry ||
        stoppedEmergencyNotifs.has(params.notifId) ||
        Date.now() - entry.createdAtMs >= EMERGENCY_MAX_DURATION_MS ||
        entry.sentCount >= EMERGENCY_MAX_REPEATS
      ) {
        clearInterval(timer);
        activeEmergencyReminders.delete(params.notifId);
        saveEmergencyReminders();
        return;
      }
      entry.sentCount += 1;
      saveEmergencyReminders();
      const excludeUids = Array.from(
        new Set([...entry.acceptedUids, ...(entry.authorId ? [entry.authorId] : [])]),
      );
      void dispatchWebPush(
        { audience: entry.audience, excludeUids },
        buildEmergencyPushPayload(entry.notifId, entry.title, entry.body, entry.sentCount, entry.authorId),
        { ttl: 120, urgency: 'high' },
      );
    }, EMERGENCY_REMIND_INTERVAL_MS);

    activeEmergencyReminders.set(params.notifId, {
      ...params,
      timer,
    });
    while (activeEmergencyReminders.size > MAX_ACTIVE_EMERGENCY_REMINDERS) {
      const oldestKey = activeEmergencyReminders.keys().next().value;
      if (!oldestKey) break;
      const oldEntry = activeEmergencyReminders.get(oldestKey);
      if (oldEntry) clearInterval(oldEntry.timer);
      activeEmergencyReminders.delete(oldestKey);
    }
    saveEmergencyReminders();
  }

  // Restore active emergency reminders from disk if the server restarted
  try {
    if (fs.existsSync(PUSH_EMERGENCY_PATH)) {
      const raw = JSON.parse(fs.readFileSync(PUSH_EMERGENCY_PATH, 'utf8')) as {
        active?: PersistedEmergencyReminder[];
        stopped?: string[];
      };
      if (Array.isArray(raw.stopped)) {
        raw.stopped.forEach((id) => {
          if (typeof id === 'string' && id) stoppedEmergencyNotifs.add(id);
        });
      }
      if (Array.isArray(raw.active)) {
        for (const item of raw.active) {
          const createdAtMs = Number(item?.createdAtMs || 0);
          if (
            !item ||
            typeof item.notifId !== 'string' ||
            stoppedEmergencyNotifs.has(item.notifId) ||
            item.sentCount >= EMERGENCY_MAX_REPEATS ||
            !Number.isFinite(createdAtMs) ||
            createdAtMs <= 0 ||
            Date.now() - createdAtMs >= EMERGENCY_MAX_DURATION_MS
          ) {
            continue;
          }
          const accepted = new Set(Array.isArray(item.acceptedUids) ? item.acceptedUids : []);
          if (item.authorId) accepted.add(item.authorId);
          scheduleEmergencyReminderLoop({
            notifId: item.notifId,
            audience: item.audience === 'admins' ? 'admins' : 'all',
            authorId: item.authorId || '',
            title: item.title,
            body: item.body || '',
            acceptedUids: accepted,
            sentCount: Number(item.sentCount || 1),
            createdAtMs,
          });
        }
      }
    }
  } catch {
    // ignore corrupt reminder store
  }

  const emergencyStartSchema = z.object({
    notifId: z.string().min(1).max(128),
    audience: z.enum(['all', 'admins']),
    authorId: z.string().max(128).optional(),
    title: z.string().min(1).max(140),
    body: z.string().max(240),
  });

  const emergencyAcceptSchema = z.object({
    notifId: z.string().min(1).max(128),
    uid: z.string().min(1).max(128),
  });

  const emergencyStopSchema = z.object({
    notifId: z.string().min(1).max(128),
    uid: z.string().max(128).optional(),
    stoppedBy: z.string().max(120).optional(),
    audience: z.enum(['all', 'admins']).optional(),
  });

  app.post('/api/push/emergency-start', verifySameOrigin, pushLimiter, async (req: Request, res: Response) => {
    const parsed = emergencyStartSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid emergency alert payload.' });
      return;
    }
    const d = parsed.data;
    if (stoppedEmergencyNotifs.has(d.notifId)) {
      res.json({ ok: true, sent: 0, totalTargets: 0, stopped: true });
      return;
    }

    const existingEntry = activeEmergencyReminders.get(d.notifId);
    const acceptedUids = existingEntry ? new Set(existingEntry.acceptedUids) : new Set<string>();
    if (d.authorId) acceptedUids.add(d.authorId);

    const totalTargets = pushSubscriptions.filter((sub) => {
      if (acceptedUids.has(sub.uid)) return false;
      if (d.audience === 'admins') return Boolean(sub.isPastorOrAdmin);
      return true;
    }).length;

    const firstSent = await dispatchWebPush(
      { audience: d.audience, excludeUids: Array.from(acceptedUids) },
      buildEmergencyPushPayload(d.notifId, d.title, d.body, 1, d.authorId || ''),
      { ttl: 300, urgency: 'high' },
    );

    scheduleEmergencyReminderLoop({
      notifId: d.notifId,
      audience: d.audience,
      authorId: d.authorId || '',
      title: d.title,
      body: d.body,
      acceptedUids,
      sentCount: 1,
      createdAtMs: Date.now(),
    });

    res.json({ ok: true, sent: firstSent, totalTargets });
  });

  app.post('/api/push/emergency-accept', verifySameOrigin, pushLimiter, (req: Request, res: Response) => {
    const parsed = emergencyAcceptSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid accept payload.' });
      return;
    }
    const { notifId, uid } = parsed.data;
    const entry = activeEmergencyReminders.get(notifId);
    if (entry) {
      entry.acceptedUids.add(uid);
      saveEmergencyReminders();
    }
    // Dismiss the active OS emergency notification on that user's phone(s)
    void dispatchWebPush(
      { audience: 'users', uids: [uid] },
      { kind: 'emergency_cancel', notifId },
      { ttl: 30, urgency: 'high' },
    );
    res.json({ ok: true, accepted: true });
  });

  app.post('/api/push/emergency-stop', verifySameOrigin, pushLimiter, (req: Request, res: Response) => {
    const parsed = emergencyStopSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid stop payload.' });
      return;
    }
    const { notifId, audience } = parsed.data;
    if (stoppedEmergencyNotifs.size >= 500) {
      const oldest = stoppedEmergencyNotifs.values().next().value;
      if (oldest) stoppedEmergencyNotifs.delete(oldest);
    }
    stoppedEmergencyNotifs.add(notifId);
    const entry = activeEmergencyReminders.get(notifId);
    const targetAudience = entry?.audience || audience || 'all';
    if (entry) {
      clearInterval(entry.timer);
      activeEmergencyReminders.delete(notifId);
    }
    saveEmergencyReminders();
    // Dismiss the active OS emergency notification on all target devices immediately
    void dispatchWebPush(
      { audience: targetAudience },
      { kind: 'emergency_cancel', notifId },
      { ttl: 60, urgency: 'high' },
    );
    res.json({ ok: true, stopped: true });
  });

  // External configuration status (never leaks secret values)
  app.get('/api/system/integrations', (_req: Request, res: Response) => {
    res.json({
      razorpayConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
      licensedAudioBibleConfigured: Boolean(process.env.LICENSED_AUDIO_BIBLE_BASE_URL),
      webRtcSignalingReady: true,
      fileStorageReady: true,
      ministryModuleReady: true,
      bibleModuleReady: true,
      bibleTotalBooks: 66,
      bibleTotalChapters: 1189,
    });
  });

  // Full 66-book Bible in-memory search cache
  interface ServerBibleVerse {
    v: number;
    hi: string;
    en: string;
  }
  interface ServerBibleBook {
    id: string;
    number: number;
    testament: 'OT' | 'NT';
    nameHi: string;
    nameEn: string;
    chapters: ServerBibleVerse[][];
  }
  let cachedBibleBooks: ServerBibleBook[] | null = null;
  function getServerBibleBooks(): ServerBibleBook[] {
    if (cachedBibleBooks) return cachedBibleBooks;
    const publicBibleDir = path.resolve(process.cwd(), 'public', 'bible');
    const distBibleDir = path.resolve(process.cwd(), 'dist', 'bible');
    const bibleDir = fs.existsSync(publicBibleDir) ? publicBibleDir : distBibleDir;
    if (!fs.existsSync(bibleDir)) return [];
    const files = fs.readdirSync(bibleDir).filter((f) => f.endsWith('.json'));
    const books: ServerBibleBook[] = [];
    for (const f of files) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(bibleDir, f), 'utf8')) as ServerBibleBook;
        if (parsed && parsed.id && Array.isArray(parsed.chapters)) {
          books.push(parsed);
        }
      } catch {
        // skip invalid JSON file
      }
    }
    books.sort((a, b) => a.number - b.number);
    cachedBibleBooks = books;
    return books;
  }

  function pcmToWavBuffer(pcm: Buffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
    const header = Buffer.alloc(44);
    const byteRate = (sampleRate * channels * bitsPerSample) / 8;
    const blockAlign = (channels * bitsPerSample) / 8;
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + pcm.length, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16); // PCM subchunk size
    header.writeUInt16LE(1, 20); // PCM format
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36);
    header.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([header, pcm]);
  }

  function splitSpeakChunksForLive(text: string, maxChars = 520): string[] {
    const trimmed = text.trim();
    if (trimmed.length <= maxChars) return [trimmed];
    const parts = trimmed.split(/(?<=[।.!?])\s+/);
    const chunks: string[] = [];
    let current = '';
    for (const part of parts) {
      if (!part) continue;
      if (current && current.length + part.length + 1 > maxChars) {
        chunks.push(current.trim());
        current = part;
      } else {
        current = current ? `${current} ${part}` : part;
      }
    }
    if (current.trim()) chunks.push(current.trim());
    return chunks.length > 0 ? chunks : [trimmed];
  }

  async function synthesizeLiveKoreWav(speakText: string, targetLang: 'hi' | 'en'): Promise<Buffer> {
    if (!liveAi) {
      const err = new Error('Audio Bible voice service is not configured.');
      (err as { status?: number }).status = 503;
      throw err;
    }

    const segments = splitSpeakChunksForLive(speakText, 400);
    const pcmBuffers: Buffer[] = [];

    return new Promise<Buffer>((resolve, reject) => {
      let settled = false;
      let segIndex = 0;
      let sessionRef: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
      let inactivityTimer: NodeJS.Timeout | null = null;

      const cleanup = () => {
        if (inactivityTimer) {
          clearTimeout(inactivityTimer);
          inactivityTimer = null;
        }
        try {
          sessionRef?.close();
        } catch {
          // ignore close errors
        }
      };

      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const finish = () => {
        if (settled) return;
        settled = true;
        cleanup();
        const combinedPcm = Buffer.concat(pcmBuffers);
        if (combinedPcm.length < 1000) {
          reject(new Error('Live Kore voice returned empty audio.'));
          return;
        }
        resolve(pcmToWavBuffer(combinedPcm, 24000, 1, 16));
      };

      const bumpTimer = () => {
        if (inactivityTimer) clearTimeout(inactivityTimer);
        inactivityTimer = setTimeout(() => {
          const combined = Buffer.concat(pcmBuffers);
          if (combined.length >= 24000 && segIndex >= segments.length - 1) {
            finish();
          } else {
            fail(new Error('Voice stream timed out.'));
          }
        }, 40000);
      };

      const sendSegment = (idx: number) => {
        if (!sessionRef || settled) return;
        bumpTimer();
        sessionRef.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [{ text: `Read the following exact text verbatim without adding anything:\n${segments[idx]}` }],
            },
          ],
          turnComplete: true,
        });
      };

      bumpTimer();

      liveAi.live
        .connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: 'Kore',
                },
              },
            },
            systemInstruction:
              targetLang === 'hi'
                ? 'You are a calm, warm Indian woman narrating Holy Scripture. Read ONLY the exact Hindi text given by the user word-for-word, clearly and respectfully. Never greet, translate, explain, summarize, or add extra words.'
                : 'You are a calm, warm Indian woman narrating Holy Scripture. Read ONLY the exact English text given by the user word-for-word, clearly and respectfully. Never greet, translate, explain, summarize, or add extra words.',
          },
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              if (settled) return;
              for (const part of message.serverContent?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  bumpTimer();
                  pcmBuffers.push(Buffer.from(part.inlineData.data, 'base64'));
                }
              }
              if (message.serverContent?.turnComplete) {
                segIndex += 1;
                if (segIndex < segments.length) {
                  sendSegment(segIndex);
                } else {
                  finish();
                }
              }
            },
            onerror: (errEvent) => {
              fail(errEvent instanceof Error ? errEvent : new Error('Live voice connection error.'));
            },
            onclose: () => {
              if (!settled) {
                const combined = Buffer.concat(pcmBuffers);
                if (combined.length >= 16000) {
                  finish();
                } else {
                  fail(new Error('Live voice connection closed unexpectedly.'));
                }
              }
            },
          },
        })
        .then((session) => {
          sessionRef = session;
          if (settled) {
            cleanup();
            return;
          }
          sendSegment(0);
        })
        .catch(fail);
    });
  }

  // Serialize outgoing TTS synthesis requests gently to avoid burst 429s + seamlessly fall back across Kore TTS & Live API
  const TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'] as const;
  const ttsModelCooldownUntil = new Map<string, number>();
  let ttsQueueTail: Promise<unknown> = Promise.resolve();
  function runSerializedTts<T>(task: () => Promise<T>): Promise<T> {
    const run = ttsQueueTail.then(task, task);
    ttsQueueTail = run.catch(() => {});
    return run;
  }

  async function synthesizeKoreWav(speakText: string, targetLang: 'hi' | 'en'): Promise<Buffer> {
    const ttsClient =
      audioAi ||
      (process.env.GEMINI_API_KEY
        ? new GoogleGenAI({
            apiKey: process.env.GEMINI_API_KEY,
            apiVersion: 'v1beta',
            httpOptions: {
              headers: { 'User-Agent': 'aistudio-build' },
              timeout: 35000,
              retryOptions: { attempts: 1 },
            },
          })
        : null);

    if (!ttsClient && !liveAi) {
      const err = new Error('Audio Bible voice service is not configured. Check GEMINI_API_KEY in Settings > Secrets.');
      (err as { status?: number }).status = 503;
      throw err;
    }

    const stylePrompt =
      targetLang === 'hi'
        ? 'Warm, natural, expressive Indian woman speaking clear, respectful standard Hindi with gentle devotional cadence.'
        : 'Warm, natural, expressive Indian woman speaking clear, respectful English with gentle devotional cadence.';

    return runSerializedTts(async () => {
      const now = Date.now();
      let lastErr: unknown = null;

      if (ttsClient) {
        const readyModels = TTS_MODELS.filter((m) => now >= (ttsModelCooldownUntil.get(m) || 0));
        for (const modelName of readyModels) {
          try {
            const interaction = await ttsClient.interactions.create(
              {
                model: modelName,
                input: [
                  {
                    type: 'text',
                    text: speakText,
                    annotations: [
                      {
                        type: 'speech_metadata',
                        style: stylePrompt,
                      },
                    ],
                  },
                ],
                response_format: { type: 'audio' },
                generation_config: {
                  speech_config: [
                    {
                      language: targetLang === 'hi' ? 'hi-IN' : 'en-US',
                      voice: 'Kore',
                    },
                  ],
                },
                store: false,
              },
              {
                maxRetries: 0,
                timeout: 30000,
              },
            );

            const audioData = interaction.output_audio?.data;
            if (!audioData) {
              throw new Error('No audio returned by TTS model.');
            }
            ttsModelCooldownUntil.delete(modelName);
            return Buffer.from(audioData, 'base64');
          } catch (err) {
            lastErr = err;
            const msg = err instanceof Error ? err.message : String(err);
            const isAuthErr = msg.includes('403') || msg.includes('API_KEY_INVALID') || msg.includes('400');
            if (isAuthErr) {
              throw err;
            }
            const isDailyLimit = msg.includes('requests per day') || msg.includes('PerDay');
            const isQuotaErr = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
            // Bypass rate-limited unary TTS and route straight to Live Kore
            ttsModelCooldownUntil.set(
              modelName,
              Date.now() + (isDailyLimit ? 30 * 60 * 1000 : isQuotaErr ? 120 * 1000 : 15 * 1000),
            );
          }
        }
      }

      // Seamless fallback to Gemini Live API (Kore female voice, separate quota pool, no daily 10-req wall)
      for (let liveAttempt = 0; liveAttempt < 2; liveAttempt++) {
        if (liveAttempt > 0) {
          await new Promise((r) => setTimeout(r, 1200));
        }
        try {
          return await synthesizeLiveKoreWav(speakText, targetLang);
        } catch (err) {
          lastErr = err;
        }
      }

      throw lastErr instanceof Error ? lastErr : new Error('TTS generation failed.');
    });
  }

  // Licensed audio Bible config & full Bible status
  app.get('/api/bible/config', (_req: Request, res: Response) => {
    const baseUrl = process.env.LICENSED_AUDIO_BIBLE_BASE_URL || '';
    const ttsReady = Boolean(process.env.GEMINI_API_KEY);
    res.json({
      fullBibleReady: true,
      totalBooks: 66,
      totalChapters: 1189,
      languages: ['hi', 'en'],
      audioConfigured: Boolean(baseUrl) || ttsReady,
      ttsVoice: 'Kore',
      ttsGender: 'female',
      providerNote: ttsReady
        ? 'Built-in natural female voice audio is ready for Hindi and English across all 66 books.'
        : baseUrl
          ? 'Licensed audio Bible source is configured.'
          : 'Audio Bible TTS service is not yet configured.',
      audioBaseUrl: baseUrl ? baseUrl.replace(/\/$/, '') : null,
    });
  });

  // Preview sample endpoint using the exact same natural female Kore voice
  app.get('/api/bible/tts/preview', async (req: Request, res: Response) => {
    const langParam = String(req.query.lang || 'hi').trim().toLowerCase();
    const targetLang: 'hi' | 'en' = langParam === 'en' ? 'en' : 'hi';
    const cacheKey = `preview_${targetLang}_kore`;
    const cacheFile = path.join(BIBLE_TTS_CACHE_DIR, `${cacheKey}.wav`);

    const sendWav = (buf: Buffer) => {
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Accept-Ranges', 'bytes');
      res.end(buf);
    };

    try {
      if (fs.existsSync(cacheFile)) {
        const cached = fs.readFileSync(cacheFile);
        if (cached.length > 44) {
          sendWav(cached);
          return;
        }
      }
    } catch {
      // regenerate
    }

    const previewText =
      targetLang === 'hi'
        ? 'नमस्ते! मैं पवित्र बाइबिल का पाठ साफ़, विनम्र और मधुर आवाज़ में सुनाने के लिए तैयार हूँ। यहोवा मेरा चरवाहा है, मुझे कुछ घटी न होगी।'
        : 'Hello! I am ready to read the Holy Scriptures clearly and peacefully. The Lord is my shepherd, I shall not want.';

    try {
      let pending = inFlightTts.get(cacheKey);
      if (!pending) {
        pending = (async () => {
          try {
            const wavBuffer = await synthesizeKoreWav(previewText, targetLang);
            try {
              fs.writeFileSync(cacheFile, wavBuffer);
            } catch {
              // ignore cache write failure
            }
            return wavBuffer;
          } finally {
            inFlightTts.delete(cacheKey);
          }
        })();
        inFlightTts.set(cacheKey, pending);
      }
      const wavBuffer = await pending;
      sendWav(wavBuffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'TTS preview failed.';
      console.error('Bible TTS preview error:', msg);
      const explicitStatus = (err as { status?: number })?.status;
      const status = explicitStatus
        ? explicitStatus
        : msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
          ? 429
          : msg.includes('403') || msg.includes('API_KEY_INVALID')
            ? 403
            : 500;
      res.status(status).json({
        error:
          status === 429
            ? 'आवाज़ सेवा अभी व्यस्त है। कृपया कुछ सेकंड बाद पुनः प्रयास करें। / Voice service is temporarily busy. Please try again shortly.'
            : 'Could not play voice preview.',
      });
    }
  });

  // Natural female-voice Bible verse/batch TTS endpoint (audio/wav, cached on disk)
  app.get('/api/bible/tts', async (req: Request, res: Response) => {
    const bookId = String(req.query.bookId || '').trim().toLowerCase();
    const chapter = Number(req.query.chapter || 0);
    const singleVerse = Number(req.query.verse || 0);
    const verseStart = Number(req.query.verseStart || singleVerse || 0);
    const verseEnd = Number(req.query.verseEnd || singleVerse || verseStart || 0);
    const isIntro = String(req.query.intro || '') === '1';
    const langParam = String(req.query.lang || 'hi').trim().toLowerCase();
    const targetLang: 'hi' | 'en' = langParam === 'en' ? 'en' : 'hi';

    if (!/^[a-z0-9]+$/.test(bookId) || !Number.isInteger(chapter) || chapter < 1 || chapter > 150) {
      res.status(400).json({ error: 'Invalid bookId or chapter.' });
      return;
    }

    const isIntroOnly = isIntro && !verseStart && !singleVerse;
    if (
      !isIntroOnly &&
      (!Number.isInteger(verseStart) ||
        !Number.isInteger(verseEnd) ||
        verseStart < 1 ||
        verseEnd < verseStart ||
        verseEnd > 200 ||
        verseEnd - verseStart > 25)
    ) {
      res.status(400).json({ error: 'Invalid verse range.' });
      return;
    }

    const book = getServerBibleBooks().find((b) => b.id === bookId);
    if (!book || chapter > book.chapters.length) {
      res.status(404).json({ error: 'Bible book or chapter not found.' });
      return;
    }

    let speakText = '';
    const introPrefix = isIntro
      ? targetLang === 'hi'
        ? `${book.nameHi}, अध्याय ${chapter}। `
        : `${book.nameEn}, Chapter ${chapter}. `
      : '';

    if (isIntroOnly) {
      speakText = introPrefix.trim();
    } else {
      const chapterVerses = book.chapters[chapter - 1] || [];
      const selectedVerses = chapterVerses.filter((v) => v.v >= verseStart && v.v <= verseEnd);
      if (selectedVerses.length === 0) {
        res.status(404).json({ error: 'Verse not found.' });
        return;
      }
      const versesText = selectedVerses
        .map((v) => (targetLang === 'hi' ? `${v.v}. ${v.hi}` : `Verse ${v.v}. ${v.en}`))
        .join(' ');
      speakText = `${introPrefix}${versesText}`.trim();
    }

    const rangePart = isIntroOnly
      ? 'intro'
      : verseStart === verseEnd
        ? `v${verseStart}${isIntro ? '_intro' : ''}`
        : `v${verseStart}-${verseEnd}${isIntro ? '_intro' : ''}`;
    const cacheKey = `${bookId}_${chapter}_${rangePart}_${targetLang}_kore`;
    const cacheFile = path.join(BIBLE_TTS_CACHE_DIR, `${cacheKey}.wav`);

    const sendWav = (buf: Buffer) => {
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Accept-Ranges', 'bytes');
      res.end(buf);
    };

    try {
      if (fs.existsSync(cacheFile)) {
        const cached = fs.readFileSync(cacheFile);
        if (cached.length > 44) {
          sendWav(cached);
          return;
        }
      }
    } catch {
      // ignore cache read error and regenerate
    }

    try {
      let pending = inFlightTts.get(cacheKey);
      if (!pending) {
        pending = (async () => {
          try {
            const wavBuffer = await synthesizeKoreWav(speakText, targetLang);
            try {
              fs.writeFileSync(cacheFile, wavBuffer);
            } catch {
              // ignore disk cache write failure
            }
            return wavBuffer;
          } finally {
            inFlightTts.delete(cacheKey);
          }
        })();
        inFlightTts.set(cacheKey, pending);
      }

      const wavBuffer = await pending;
      sendWav(wavBuffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'TTS generation failed.';
      console.error('Bible TTS error:', msg);
      const explicitStatus = (err as { status?: number })?.status;
      const status = explicitStatus
        ? explicitStatus
        : msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
          ? 429
          : msg.includes('403') || msg.includes('API_KEY_INVALID')
            ? 403
            : 500;
      res.status(status).json({
        error:
          status === 429
            ? 'आवाज़ सेवा अभी व्यस्त है। कृपया कुछ सेकंड बाद पुनः प्रयास करें। / Voice service is temporarily busy. Please try again shortly.'
            : status === 403
              ? 'Audio voice API key error. Please check Settings > Secrets.'
              : status === 503
                ? msg
                : 'Could not generate voice audio for this passage.',
      });
    }
  });

  // Complete 66-book catalog metadata endpoint
  app.get('/api/bible/books', (_req: Request, res: Response) => {
    const books = getServerBibleBooks().map((b) => ({
      id: b.id,
      number: b.number,
      testament: b.testament,
      nameHi: b.nameHi,
      nameEn: b.nameEn,
      chapterCount: b.chapters.length,
    }));
    res.json({ totalBooks: books.length, books });
  });

  // Chapter text endpoint (Hindi + English verses)
  app.get('/api/bible/books/:bookId/chapters/:chapter', (req: Request, res: Response) => {
    const bookId = String(req.params.bookId || '').trim().toLowerCase();
    const chNum = Number(req.params.chapter || 0);
    if (!/^[a-z0-9]+$/.test(bookId) || !Number.isInteger(chNum) || chNum < 1) {
      res.status(400).json({ error: 'Invalid bookId or chapter number.' });
      return;
    }
    const book = getServerBibleBooks().find((b) => b.id === bookId);
    if (!book || chNum > book.chapters.length) {
      res.status(404).json({ error: 'Bible book or chapter not found.' });
      return;
    }
    res.json({
      book: {
        id: book.id,
        number: book.number,
        testament: book.testament,
        nameHi: book.nameHi,
        nameEn: book.nameEn,
        chapterCount: book.chapters.length,
      },
      chapter: chNum,
      verses: book.chapters[chNum - 1],
    });
  });

  // Daily 3-part Bible reading plan (OT, Psalm/Proverb, NT) computed from day of year
  app.get('/api/bible/reading-plan', (_req: Request, res: Response) => {
    const books = getServerBibleBooks();
    if (books.length === 0) {
      res.json({ date: new Date().toISOString().slice(0, 10), readings: [] });
      return;
    }
    const now = new Date();
    const startOfYear = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
    const dayOfYear = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - startOfYear.getTime()) / 86400000);

    const pickFromList = (list: { book: ServerBibleBook; chapter: number }[], offset: number) =>
      list[(dayOfYear + offset) % list.length];

    const otChapters: { book: ServerBibleBook; chapter: number }[] = [];
    const ntChapters: { book: ServerBibleBook; chapter: number }[] = [];
    const wisdomChapters: { book: ServerBibleBook; chapter: number }[] = [];

    for (const b of books) {
      for (let c = 1; c <= b.chapters.length; c++) {
        if (b.id === 'psalms' || b.id === 'proverbs') {
          wisdomChapters.push({ book: b, chapter: c });
        } else if (b.testament === 'OT') {
          otChapters.push({ book: b, chapter: c });
        } else {
          ntChapters.push({ book: b, chapter: c });
        }
      }
    }

    const picks = [
      { category: 'OT' as const, item: pickFromList(otChapters, 0) },
      { category: 'WISDOM' as const, item: pickFromList(wisdomChapters, 0) },
      { category: 'NT' as const, item: pickFromList(ntChapters, 0) },
    ].filter((p) => Boolean(p.item));

    res.json({
      date: now.toISOString().slice(0, 10),
      readings: picks.map(({ category, item }) => ({
        category,
        bookId: item.book.id,
        nameHi: item.book.nameHi,
        nameEn: item.book.nameEn,
        chapter: item.chapter,
      })),
    });
  });

  // Search verses across all 66 books (Hindi & English)
  app.get('/api/bible/search', (req: Request, res: Response) => {
    const rawQ = String(req.query.q || '').trim();
    const testament = String(req.query.testament || 'all').toUpperCase();
    const maxLimit = Math.min(Math.max(Number(req.query.limit || 40), 1), 80);

    if (!rawQ) {
      res.json({ totalBooks: 66, totalChapters: 1189, matches: [] });
      return;
    }

    const books = getServerBibleBooks();
    const qLower = rawQ.toLowerCase();
    const matches: Array<{
      bookId: string;
      number: number;
      testament: 'OT' | 'NT';
      nameHi: string;
      nameEn: string;
      chapter: number;
      verse: number;
      hi: string;
      en: string;
    }> = [];

    // Direct reference jump support e.g. "John 3:16" or "यूहन्ना 3:16" or "Psalms 23"
    const refMatch = rawQ.match(/^(.+?)\s+(\d+)(?::(\d+))?$/);
    if (refMatch) {
      const bookQuery = refMatch[1].trim().toLowerCase();
      const chNum = Number(refMatch[2]);
      const vNum = refMatch[3] ? Number(refMatch[3]) : null;
      for (const b of books) {
        if (testament === 'OT' && b.testament !== 'OT') continue;
        if (testament === 'NT' && b.testament !== 'NT') continue;
        if (
          b.nameEn.toLowerCase().includes(bookQuery) ||
          b.nameHi.toLowerCase().includes(bookQuery) ||
          b.id.toLowerCase() === bookQuery
        ) {
          const chArr = b.chapters[chNum - 1];
          if (chArr) {
            if (vNum) {
              const foundVerse = chArr.find((v) => v.v === vNum);
              if (foundVerse) {
                matches.push({
                  bookId: b.id,
                  number: b.number,
                  testament: b.testament,
                  nameHi: b.nameHi,
                  nameEn: b.nameEn,
                  chapter: chNum,
                  verse: foundVerse.v,
                  hi: foundVerse.hi,
                  en: foundVerse.en,
                });
              }
            } else {
              for (const v of chArr.slice(0, 6)) {
                matches.push({
                  bookId: b.id,
                  number: b.number,
                  testament: b.testament,
                  nameHi: b.nameHi,
                  nameEn: b.nameEn,
                  chapter: chNum,
                  verse: v.v,
                  hi: v.hi,
                  en: v.en,
                });
              }
            }
          }
        }
      }
    }

    // Full text search across Hindi & English verses
    if (matches.length < maxLimit && rawQ.length >= 2) {
      const seen = new Set(matches.map((m) => `${m.bookId}:${m.chapter}:${m.verse}`));
      outer: for (const b of books) {
        if (testament === 'OT' && b.testament !== 'OT') continue;
        if (testament === 'NT' && b.testament !== 'NT') continue;
        for (let ci = 0; ci < b.chapters.length; ci++) {
          const chArr = b.chapters[ci];
          for (const v of chArr) {
            if (v.hi.toLowerCase().includes(qLower) || v.en.toLowerCase().includes(qLower)) {
              const key = `${b.id}:${ci + 1}:${v.v}`;
              if (!seen.has(key)) {
                seen.add(key);
                matches.push({
                  bookId: b.id,
                  number: b.number,
                  testament: b.testament,
                  nameHi: b.nameHi,
                  nameEn: b.nameEn,
                  chapter: ci + 1,
                  verse: v.v,
                  hi: v.hi,
                  en: v.en,
                });
                if (matches.length >= maxLimit) break outer;
              }
            }
          }
        }
      }
    }

    res.json({ totalBooks: 66, totalChapters: 1189, matches });
  });

  // Auto-generate bilingual Hindi & English devotional commentary for a selected Bible passage
  app.post('/api/bible/daily-verse-commentary', async (req: Request, res: Response) => {
    const schema = z.object({
      bookId: z.string().regex(/^[a-z0-9]+$/),
      chapter: z.number().int().min(1).max(150),
      verseStart: z.number().int().min(1).max(200).optional(),
      verseEnd: z.number().int().min(1).max(200).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Bible book, chapter, or verse selection.' });
      return;
    }

    const { bookId, chapter } = parsed.data;
    const book = getServerBibleBooks().find((b) => b.id === bookId);
    if (!book || chapter > book.chapters.length) {
      res.status(404).json({ error: 'Bible book or chapter not found.' });
      return;
    }

    const chapterVerses = book.chapters[chapter - 1] || [];
    if (chapterVerses.length === 0) {
      res.status(404).json({ error: 'No verses found for this chapter.' });
      return;
    }

    const maxVerse = chapterVerses[chapterVerses.length - 1].v;
    const vStart = Math.min(Math.max(parsed.data.verseStart ?? 1, 1), maxVerse);
    const vEnd = Math.min(Math.max(parsed.data.verseEnd ?? vStart, vStart), maxVerse);
    const selected = chapterVerses.filter((v) => v.v >= vStart && v.v <= vEnd);

    if (selected.length === 0) {
      res.status(404).json({ error: 'Selected verse not found in chapter.' });
      return;
    }

    const rangeLabel = vStart === vEnd ? `${chapter}:${vStart}` : `${chapter}:${vStart}-${vEnd}`;
    const referenceHi = `${book.nameHi} ${rangeLabel}`;
    const referenceEn = `${book.nameEn} ${rangeLabel}`;
    const textHi = selected.map((v) => v.hi).join(' ').trim().slice(0, 1500);
    const textEn = selected.map((v) => v.en).join(' ').trim().slice(0, 1500);

    const apiKey = process.env.GEMINI_API_KEY;
    const ai = geminiClient || (apiKey
      ? new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        })
      : null);

    if (!ai) {
      res.status(503).json({
        error: 'Commentary service is not configured. Check GEMINI_API_KEY in Settings > Secrets.',
        referenceHi,
        referenceEn,
        textHi,
        textEn,
      });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        store: false,
        system_instruction:
          'You are a warm, reverent Christian pastor writing a brief daily devotional reflection (टिप्पणी / commentary) for a bilingual Hindi and English church community. Write 2 to 3 clear, encouraging sentences rooted directly in the given Bible verse(s): noteHi in natural, easy-to-read Devanagari Hindi (no English words mixed in) and noteEn in warm, clear English. Plain text only — no markdown, no bullet points, no hashtags, no emojis. Keep each note under 450 characters.',
        input: `Reference: ${referenceEn} (${referenceHi})\nHindi Verse: ${textHi}\nEnglish Verse: ${textEn}\n\nProvide a short devotional commentary in both Hindi (noteHi) and English (noteEn).`,
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              noteHi: { type: 'string', description: 'Short Hindi devotional commentary in Devanagari script.' },
              noteEn: { type: 'string', description: 'Short English devotional commentary.' },
            },
            required: ['noteHi', 'noteEn'],
          },
        },
      });

      const rawText = (interaction.output_text || '').trim();
      const parsedJson = JSON.parse(rawText || '{}') as { noteHi?: string; noteEn?: string };
      const noteHi = String(parsedJson.noteHi || '').trim().slice(0, 1000);
      const noteEn = String(parsedJson.noteEn || '').trim().slice(0, 1000);

      if (!noteHi || !noteEn) {
        res.status(502).json({
          error: 'Could not generate commentary for this verse. Please try again.',
          referenceHi,
          referenceEn,
          textHi,
          textEn,
        });
        return;
      }

      res.json({
        referenceHi,
        referenceEn,
        textHi,
        textEn,
        noteHi,
        noteEn,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate commentary.';
      const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
        ? 429
        : msg.includes('403') || msg.includes('API_KEY_INVALID')
          ? 403
          : 500;
      console.error('Daily verse commentary error:', msg);
      res.status(status).json({
        error:
          status === 429
            ? 'Commentary quota exceeded. Please try again later or check your API plan in Settings > Secrets.'
            : status === 403
              ? 'Commentary API key error. Please check Settings > Secrets.'
              : 'Failed to generate bilingual commentary. Please try again.',
        referenceHi,
        referenceEn,
        textHi,
        textEn,
      });
    }
  });

  // Downloadable Ministry vCard (.vcf) contact card
  app.get('/api/ministry/vcard', (req: Request, res: Response) => {
    const cleanField = (val: unknown, maxLen: number) =>
      String(val || '')
        .replace(/[\r\n;]+/g, ' ')
        .replace(/\\/g, '')
        .trim()
        .slice(0, maxLen);

    const name = cleanField(req.query.name, 160) || 'Semariya Church Ministry';
    const email = cleanField(req.query.email, 180);
    const phone = cleanField(req.query.phone, 40).replace(/[^+\d\s()-]/g, '');
    const address = cleanField(req.query.address, 500);

    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${name}`,
      `ORG:${name}`,
      phone ? `TEL;TYPE=WORK,VOICE:${phone}` : '',
      email ? `EMAIL;TYPE=INTERNET:${email}` : '',
      address ? `ADR;TYPE=WORK:;;${address};;;;` : '',
      'END:VCARD',
    ].filter(Boolean);

    res.setHeader('Content-Type', 'text/vcard; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="semariya-church-ministry.vcf"');
    res.send(lines.join('\r\n'));
  });

  // File upload endpoint with malware/virus inspection, double-extension guard & binary magic-byte verification
  app.post('/api/upload', verifySameOrigin, uploadLimiter, upload.single('file'), (req: Request, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: 'No file provided or unsupported file type.' });
      return;
    }

    const originalName = req.file.originalname || '';
    if (hasDangerousDoubleExtension(originalName)) {
      try { fs.unlinkSync(req.file.path); } catch {}
      res.status(400).json({ error: 'Security Shield: File rejected. Dangerous double extension detected.' });
      return;
    }

    const canonicalMime = resolveCanonicalMime(req.file) || req.file.mimetype;
    const scanResult = inspectFileForMaliciousContent(req.file.path, canonicalMime);
    if (!scanResult.safe) {
      try { fs.unlinkSync(req.file.path); } catch {}
      res.status(400).json({ error: `Security Shield: Upload rejected. ${scanResult.reason || 'Malicious or invalid file format.'}` });
      return;
    }

    const safeName = req.file.filename;
    res.json({
      url: `/api/files/${encodeURIComponent(safeName)}`,
      name: originalName.slice(0, 180),
      mimeType: canonicalMime,
      size: req.file.size,
    });
  });

  // Confined file retrieval endpoint with Sandboxing & X-Content-Type-Options: nosniff
  const BLOCKED_FILE_EXT_RE = /\.(json|env|key|pem|crt|p12|pfx|sh|bat|cmd|ts|tsx|js|jsx|mjs|cjs|map|php|exe|py|rb|pl)$/i;
  app.get('/api/files/:filename', (req: Request, res: Response) => {
    const rawName = String(req.params.filename || '');
    if (!isSafeFilename(rawName) || rawName.startsWith('.') || BLOCKED_FILE_EXT_RE.test(rawName)) {
      res.status(400).json({ error: 'Invalid filename' });
      return;
    }
    const resolved = path.resolve(UPLOAD_DIR, rawName);
    if (!resolved.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=3600');
    const isDownload = req.query.download === '1';
    if (isDownload) {
      const requestedName = typeof req.query.name === 'string' ? req.query.name.trim() : '';
      const cleanName = requestedName
        ? requestedName.replace(/[^a-zA-Z0-9._-\s]/g, '_').slice(0, 140)
        : rawName;
      res.download(resolved, cleanName || rawName);
      return;
    }
    res.setHeader('Content-Disposition', 'inline');
    res.sendFile(resolved);
  });

  // Dynamic / Static UPI QR Code generator (RFC 3986 %20 encoding for NPCI compatibility)
  app.get('/api/payments/upi-qr', async (req: Request, res: Response) => {
    const upiId = String(req.query.upiId || '').trim().slice(0, 120);
    const rawName = String(req.query.name || 'Semariya Church Ministry').trim().slice(0, 100);
    const name = rawName.replace(/[^a-zA-Z0-9 .,-]/g, ' ').replace(/\s+/g, ' ').trim() || 'Semariya Church Ministry';
    const amount = Number(req.query.amount || 0);
    const includeAmount = req.query.includeAmount === '1';

    if (!upiId || !upiId.includes('@') || /\s/.test(upiId)) {
      res.status(400).json({ error: 'Valid UPI ID is required.' });
      return;
    }

    const parts: string[] = [
      `pa=${encodeURIComponent(upiId)}`,
      `pn=${encodeURIComponent(name)}`,
      `cu=INR`,
    ];
    if (includeAmount && Number.isFinite(amount) && amount > 0 && amount <= 10000000) {
      parts.push(`am=${encodeURIComponent(amount.toFixed(2))}`);
    }

    try {
      const qs = parts.join('&');
      const upiUri = `upi://pay?${qs}`;
      const dataUrl = await QRCode.toDataURL(upiUri, {
        width: 320,
        margin: 2,
        color: { dark: '#1E3A5F', light: '#FFFFFF' },
      });
      res.json({ dataUrl, upiUri });
    } catch {
      res.status(500).json({ error: 'Could not generate UPI QR code.' });
    }
  });

  // Razorpay payment gateway status
  app.get('/api/payments/config', (_req: Request, res: Response) => {
    const keyId = process.env.RAZORPAY_KEY_ID || '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
    res.json({
      configured: Boolean(keyId && keySecret),
      keyId: keyId && keySecret ? keyId : null,
      mode: keyId.startsWith('rzp_live_') ? 'live' : keyId.startsWith('rzp_test_') ? 'test' : 'unconfigured',
    });
  });

  const createOrderSchema = z.object({
    amount: z.number().positive().max(10000000),
    kind: z.enum(['donation', 'tithing']),
    donorName: z.string().min(1).max(120),
    receiptNumber: z.string().min(4).max(64),
  });

  app.post('/api/payments/razorpay/create-order', async (req: Request, res: Response) => {
    const keyId = process.env.RAZORPAY_KEY_ID || '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
    if (!keyId || !keySecret) {
      res.status(503).json({
        error: 'Razorpay keys are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Settings -> Secrets to enable live gateway checkout.',
      });
      return;
    }

    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid order details.' });
      return;
    }

    try {
      const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: Math.round(parsed.data.amount * 100),
          currency: 'INR',
          receipt: parsed.data.receiptNumber.slice(0, 40),
          notes: {
            kind: parsed.data.kind,
            donorName: parsed.data.donorName,
          },
        }),
      });

      const orderData = (await rzpRes.json()) as { id?: string; amount?: number; currency?: string; error?: { description?: string } };
      if (!rzpRes.ok || !orderData.id) {
        res.status(502).json({ error: orderData.error?.description || 'Payment gateway order creation failed.' });
        return;
      }

      res.json({
        orderId: orderData.id,
        amount: orderData.amount,
        currency: orderData.currency || 'INR',
        keyId,
      });
    } catch {
      res.status(502).json({ error: 'Unable to reach Razorpay API.' });
    }
  });

  const verifySchema = z.object({
    razorpay_order_id: z.string().min(4).max(120),
    razorpay_payment_id: z.string().min(4).max(120),
    razorpay_signature: z.string().min(10).max(256),
  });

  app.post('/api/payments/razorpay/verify', (req: Request, res: Response) => {
    const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
    if (!keySecret) {
      res.status(503).json({ error: 'RAZORPAY_KEY_SECRET is not configured on the server.' });
      return;
    }

    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payment verification payload.' });
      return;
    }

    const expectedHex = crypto
      .createHmac('sha256', keySecret)
      .update(`${parsed.data.razorpay_order_id}|${parsed.data.razorpay_payment_id}`)
      .digest('hex');

    const providedHex = parsed.data.razorpay_signature;
    const expectedBuf = Buffer.from(expectedHex, 'utf8');
    const providedBuf = Buffer.from(providedHex, 'utf8');

    const verified = expectedBuf.length === providedBuf.length && crypto.timingSafeEqual(expectedBuf, providedBuf);
    res.json({ verified });
  });

  // Safe bilingual printable receipt HTML
  app.get('/api/payments/receipt', (req: Request, res: Response) => {
    const receiptNumber = escapeHtml(String(req.query.receiptNumber || 'N/A'));
    const kind = req.query.kind === 'tithing' ? 'tithing' : 'donation';
    const donorName = escapeHtml(String(req.query.donorName || ''));
    const address = escapeHtml(String(req.query.address || ''));
    const mobile = escapeHtml(String(req.query.mobile || ''));
    const amount = Number(req.query.amount || 0);
    const formattedAmount = Number.isFinite(amount) ? amount.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '0.00';
    const status = escapeHtml(String(req.query.status || 'pending'));
    const method = escapeHtml(String(req.query.paymentMethod || 'upi'));
    const date = escapeHtml(String(req.query.date || new Date().toISOString().slice(0, 10)));
    const verifiedBy = escapeHtml(String(req.query.verifiedBy || '').trim());

    const headingHi = kind === 'tithing' ? 'दशमांश रसीद (Dashvansh Receipt)' : 'दान रसीद (Donation Receipt)';
    const isApproved = status === 'successful';

    if (req.query.download === '1' && !isApproved) {
      res.status(403).json({
        error: 'Official receipt is available for download only after Admin verification and approval.',
      });
      return;
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.query.download === '1') {
      const safeFileId = String(req.query.receiptNumber || 'receipt').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'receipt';
      res.setHeader('Content-Disposition', `attachment; filename="receipt-${safeFileId}.html"`);
    }
    const statusTextHi = isApproved ? 'सत्यापित एवं स्वीकृत (Approved)' : 'सत्यापन लंबित (Pending Admin Verification)';

    res.send(`<!doctype html>
<html lang="hi">
<head>
  <meta charset="utf-8" />
  <title>${headingHi} — ${receiptNumber}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8f9fa; color: #181b20; padding: 32px; }
    .card { max-width: 680px; margin: 0 auto; background: #fff; border: 1px solid #d6d3cd; border-radius: 12px; padding: 32px; position: relative; overflow: hidden; }
    .watermark { position: absolute; top: 40%; left: 50%; transform: translate(-50%, -50%) rotate(-25deg); font-size: 42px; font-weight: 800; color: rgba(220, 38, 38, 0.12); pointer-events: none; text-transform: uppercase; white-space: nowrap; }
    .top { display: flex; justify-content: space-between; border-bottom: 2px solid #1e3a5f; padding-bottom: 16px; margin-bottom: 24px; }
    h1 { font-size: 22px; margin: 0; color: #1e3a5f; }
    .muted { color: #5b6270; font-size: 13px; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; margin: 20px 0; }
    td { padding: 10px 8px; border-bottom: 1px solid #ece9e3; font-size: 14px; }
    td.label { color: #5b6270; width: 42%; }
    .amount { font-size: 22px; font-weight: 700; color: #1e3a5f; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 6px; font-weight: 600; font-size: 12px; }
    .badge-success { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
    .badge-pending { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
    .seal { margin-top: 16px; padding: 12px; background: #f0fdf4; border: 1px dashed #22c55e; border-radius: 8px; color: #166534; font-size: 12px; text-align: center; font-weight: 600; }
    .footer { margin-top: 28px; font-size: 12px; color: #5b6270; display: flex; justify-content: space-between; align-items: center; }
    .print-btn { background: #1e3a5f; color: #fff; border: 0; padding: 10px 18px; border-radius: 8px; cursor: pointer; font-weight: 600; }
    @media print { body { background: #fff; padding: 0; } .print-btn { display: none; } .card { border: 0; } }
  </style>
</head>
<body>
  <div class="card">
    ${!isApproved ? '<div class="watermark">PENDING VERIFICATION</div>' : ''}
    <div class="top">
      <div>
        <h1>Semariya Church Ministry — सेमरिया चर्च मिनिस्ट्री</h1>
        <div class="muted">${headingHi}</div>
      </div>
      <div style="text-align:right">
        <div style="font-family:monospace;font-weight:700">${receiptNumber}</div>
        <div class="muted">${date}</div>
      </div>
    </div>
    <table>
      <tr><td class="label">दाता का नाम / Donor Name</td><td><strong>${donorName}</strong></td></tr>
      <tr><td class="label">पता / Address</td><td>${address || '-'}</td></tr>
      ${mobile ? `<tr><td class="label">मोबाइल / Mobile</td><td>${mobile}</td></tr>` : ''}
      <tr><td class="label">श्रेणी / Category</td><td>${kind === 'tithing' ? 'दशमांश / Dashvansh (Tithing)' : 'दान / Dan (Donation)'}</td></tr>
      <tr><td class="label">राशि / Amount</td><td class="amount">₹ ${formattedAmount}</td></tr>
      <tr><td class="label">भुगतान माध्यम / Method</td><td>${method === 'bank_transfer' ? 'BANK TRANSFER (NEFT/IMPS/RTGS)' : method === 'razorpay' ? 'RAZORPAY (LEGACY)' : 'UPI / QR PAYMENT'}</td></tr>
      <tr>
        <td class="label">सत्यापन स्थिति / Status</td>
        <td>
          <span class="badge ${isApproved ? 'badge-success' : 'badge-pending'}">
            ${statusTextHi}
          </span>
        </td>
      </tr>
      ${verifiedBy ? `<tr><td class="label">सत्यापित द्वारा / Verified By</td><td><strong>${verifiedBy}</strong></td></tr>` : ''}
    </table>
    ${
      isApproved
        ? '<div class="seal">✓ सेमरिया चर्च मिनिस्ट्री द्वारा सत्यापित एवं अधिकृत रसीद (Official Verified Receipt)</div>'
        : '<div style="margin-top:16px;padding:12px;background:#fffbeb;border:1px dashed #f59e0b;border-radius:8px;color:#b45309;font-size:12px;text-align:center;">⚠ यह रसीद ड्राफ्ट है — एडमिन सत्यापन के बाद ही अंतिम आधिकारिक रसीद मान्य होगी।</div>'
    }
    <div class="footer">
      <div>${isApproved ? 'यह कंप्यूटर जनित आधिकारिक रसीद है। परमेश्वर आपको आशीष दे।' : 'प्रविष्टि दर्ज हुई है — एडमिन सत्यापन प्रक्रियाधीन है।'}</div>
      ${isApproved ? '<button class="print-btn" onclick="window.print()">Print / Save PDF</button>' : ''}
    </div>
  </div>
</body>
</html>`);
  });

  // Register call-action & call-invite HTTP routes before the /api 404 catch-all so background push always succeeds
  let callActionHandler: ((req: Request, res: Response) => void) | null = null;
  let callInviteHandler: ((req: Request, res: Response) => void) | null = null;
  app.post('/api/push/call-action', verifySameOrigin, pushLimiter, (req: Request, res: Response) => {
    if (!callActionHandler) {
      res.status(503).json({ ok: false, accepted: false, error: 'Call signaling starting up.' });
      return;
    }
    callActionHandler(req, res);
  });
  app.post('/api/push/call-invite', verifySameOrigin, pushLimiter, (req: Request, res: Response) => {
    if (!callInviteHandler) {
      res.status(503).json({ ok: false, error: 'Call signaling starting up.' });
      return;
    }
    callInviteHandler(req, res);
  });

  // Ensure unmatched API routes return JSON 404 instead of SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Multer / JSON / API error handler
  app.use((err: Error, req: Request, res: Response, next: express.NextFunction) => {
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      const msg =
        err.code === 'LIMIT_FILE_SIZE'
          ? 'File is too large. Maximum allowed size is 15MB.'
          : err.message;
      res.status(status).json({ error: msg });
      return;
    }
    if (err && err.message && err.message.startsWith('Unsupported file type')) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (req.path.startsWith('/api/')) {
      console.error('API Error:', err);
      res.status(500).json({ error: err?.message || 'Unexpected server error.' });
      return;
    }
    next(err);
  });

  const server = http.createServer(app);
  // Prevent proxy/load-balancer premature socket resets during large uploads
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  // ---- Real-Time WebSocket Hub (Presence, Chat Sync, WebRTC + 100-User Sabha Meeting Relay) ----
  const MAX_ROOM_PARTICIPANTS = 100;
  const MAX_STAGE_SPEAKERS = 8;

  interface ClientInfo {
    ws: WebSocket;
    uid: string;
    name: string;
    visible: boolean;
    rooms: Set<string>;
    onStage?: boolean;
    handRaised?: boolean;
    isHost?: boolean;
  }

  interface RoomChatEntry {
    id: string;
    uid: string;
    name: string;
    text: string;
    createdAt: string;
  }

  interface RoomState {
    hostUid: string;
    sabhaBroadcast: boolean;
    chatHistory: RoomChatEntry[];
    screenShareGrants: Set<string>;
    screenShareActiveUid: string | null;
  }

  const clients = new Map<string, Set<ClientInfo>>();
  const roomParticipants = new Map<string, Set<ClientInfo>>();
  const roomStates = new Map<string, RoomState>();
  const lastSeenByUid = new Map<string, string>();
  const MAX_LAST_SEEN_MAP = 250;

  const MAX_PRESENCE_LIST = 250;
  const MAX_WS_BROADCAST_BUFFER = 512 * 1024;
  const MAX_WS_DIRECT_BUFFER = 1024 * 1024;
  let presenceTimer: NodeJS.Timeout | null = null;
  let presencePending = false;

  function safeWsSend(ws: WebSocket, raw: string, maxBuffer: number): boolean {
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount > maxBuffer) return false;
    try {
      ws.send(raw);
      return true;
    } catch {
      return false;
    }
  }

  function flushPresenceBroadcast() {
    presenceTimer = null;
    if (!presencePending) return;
    presencePending = false;

    const onlineUsers: { uid: string; name: string }[] = [];
    let totalOnlineCount = 0;
    clients.forEach((set) => {
      const first = set.values().next().value as ClientInfo | undefined;
      if (first && first.visible) {
        totalOnlineCount += 1;
        if (onlineUsers.length < MAX_PRESENCE_LIST) {
          onlineUsers.push({ uid: first.uid, name: first.name });
        }
      }
    });

    const lastSeenMap: Record<string, string> = {};
    let lsCount = 0;
    for (const [lsUid, lsIso] of lastSeenByUid.entries()) {
      if (lsCount >= MAX_LAST_SEEN_MAP) break;
      lastSeenMap[lsUid] = lsIso;
      lsCount += 1;
    }

    const payload = JSON.stringify({
      type: 'presence:update',
      onlineUsers,
      onlineCount: totalOnlineCount,
      lastSeenMap,
    });
    clients.forEach((set) => {
      set.forEach((c) => {
        safeWsSend(c.ws, payload, MAX_WS_BROADCAST_BUFFER);
      });
    });
  }

  function broadcastPresence() {
    presencePending = true;
    if (presenceTimer) return;
    // Coalesce bursts of connects/disconnects into at most one fanout per 1.5s
    presenceTimer = setTimeout(flushPresenceBroadcast, 1500);
    presenceTimer.unref();
  }

  function broadcastRoom(roomId: string, data: unknown, exclude?: ClientInfo) {
    const members = roomParticipants.get(roomId);
    if (!members) return;
    const raw = JSON.stringify(data);
    members.forEach((m) => {
      if (m !== exclude) {
        safeWsSend(m.ws, raw, MAX_WS_BROADCAST_BUFFER);
      }
    });
  }

  function sendToUser(uid: string, data: unknown) {
    const targets = clients.get(uid);
    if (!targets) return;
    const raw = JSON.stringify(data);
    targets.forEach((t) => {
      safeWsSend(t.ws, raw, MAX_WS_DIRECT_BUFFER);
    });
  }

  function clearUserScreenShareState(roomId: string, uid: string) {
    const state = roomStates.get(roomId);
    if (!state) return;
    const hadGrant = state.screenShareGrants.delete(uid);
    const wasActive = state.screenShareActiveUid === uid;
    if (wasActive) {
      state.screenShareActiveUid = null;
      broadcastRoom(roomId, {
        type: 'room:screen-share',
        roomId,
        uid,
        active: false,
      });
    }
    if (hadGrant || wasActive) {
      broadcastRoom(roomId, {
        type: 'room:screen-permission',
        roomId,
        targetUid: uid,
        granted: false,
        consumed: true,
      });
    }
  }

  const CALL_RING_TIMEOUT_MS = 40_000;
  interface PendingCallInvite {
    roomId: string;
    callerUid: string;
    callerName: string;
    pendingTargets: Set<string>;
    callType: string;
    title: string;
    timer: NodeJS.Timeout;
    expiresAt: number;
  }
  const pendingCallInvites = new Map<string, PendingCallInvite>();
  const recentlyDeclinedCalls = new Map<string, { callerUid: string; byUid: string; byName: string; expiresAt: number }>();
  const recentlyEndedCalls = new Map<string, { targetUids: Set<string>; byUid: string; byName: string; expiresAt: number }>();

  function markCallDeclined(roomId: string, callerUid: string, byUid: string, byName: string) {
    if (!roomId || !callerUid) return;
    recentlyDeclinedCalls.set(roomId, {
      callerUid,
      byUid,
      byName,
      expiresAt: Date.now() + 60_000,
    });
    if (recentlyDeclinedCalls.size > 500) {
      const oldest = recentlyDeclinedCalls.keys().next().value;
      if (oldest) recentlyDeclinedCalls.delete(oldest);
    }
  }

  function markCallEnded(roomId: string, targetUids: Iterable<string>, byUid: string, byName: string) {
    if (!roomId) return;
    const now = Date.now();
    const existing = recentlyEndedCalls.get(roomId);
    const set =
      existing && existing.expiresAt > now ? new Set<string>(existing.targetUids) : new Set<string>();
    for (const u of targetUids) {
      if (u) set.add(u);
    }
    recentlyEndedCalls.set(roomId, {
      targetUids: set,
      byUid: byUid || existing?.byUid || '',
      byName: byName || existing?.byName || 'Member',
      expiresAt: now + 60_000,
    });
    if (recentlyEndedCalls.size > 500) {
      const oldest = recentlyEndedCalls.keys().next().value;
      if (oldest) recentlyEndedCalls.delete(oldest);
    }
  }

  function clearPendingCall(roomId: string): PendingCallInvite | undefined {
    const entry = pendingCallInvites.get(roomId);
    if (entry) {
      clearTimeout(entry.timer);
      pendingCallInvites.delete(roomId);
    }
    return entry;
  }

  function initiateServerCallInvite(params: {
    roomId: string;
    callerUid: string;
    callerName: string;
    callType: string;
    title: string;
    targetUid?: string;
    targetUids?: string[];
  }): { ok: boolean; deduped?: boolean; ended?: boolean } {
    const roomId = String(params.roomId || '').slice(0, 128);
    const callerUid = String(params.callerUid || '').slice(0, 128);
    const callerName = String(params.callerName || 'Member').slice(0, 120) || 'Member';
    if (!roomId || !callerUid) return { ok: false };

    const allowedCallTypes = new Set(['audio', 'video', 'group_audio', 'group_video']);
    const callType = allowedCallTypes.has(String(params.callType)) ? String(params.callType) : 'audio';
    const title = String(params.title || '').slice(0, 120);

    const targets = new Set<string>();
    if (typeof params.targetUid === 'string' && params.targetUid.trim()) {
      targets.add(params.targetUid.trim().slice(0, 128));
    }
    if (Array.isArray(params.targetUids)) {
      for (const rawTarget of params.targetUids.slice(0, 100)) {
        if (typeof rawTarget === 'string' && rawTarget.trim()) {
          targets.add(rawTarget.trim().slice(0, 128));
        }
      }
    }
    targets.delete(callerUid);

    const alreadyEnded = recentlyEndedCalls.get(roomId);
    if (alreadyEnded && alreadyEnded.expiresAt > Date.now()) {
      markCallEnded(roomId, targets, alreadyEnded.byUid || callerUid, alreadyEnded.byName || callerName);
      sendToUser(callerUid, {
        type: 'call:end',
        roomId,
        fromUid: alreadyEnded.byUid || callerUid,
        fromName: alreadyEnded.byName || callerName,
      });
      targets.forEach((uid) => {
        sendToUser(uid, {
          type: 'call:end',
          roomId,
          fromUid: alreadyEnded.byUid || callerUid,
          fromName: alreadyEnded.byName || callerName,
        });
      });
      if (targets.size > 0) {
        void dispatchWebPush(
          { audience: 'users', uids: Array.from(targets) },
          { kind: 'call_cancel', roomId },
          { ttl: 20, urgency: 'high' },
        );
      }
      return { ok: true, ended: true };
    }

    // Deduplicate when BOTH WebSocket call:invite and HTTP POST /api/push/call-invite arrive for the same call room
    if (isDuplicatePushKey(`call-invite:${roomId}`, 20_000) && pendingCallInvites.has(roomId)) {
      return { ok: true, deduped: true };
    }

    clearPendingCall(roomId);

    const expiresAt = Date.now() + CALL_RING_TIMEOUT_MS;
    targets.forEach((uid) => {
      sendToUser(uid, {
        type: 'call:incoming',
        roomId,
        callType,
        title,
        fromUid: callerUid,
        fromName: callerName,
        timeoutMs: CALL_RING_TIMEOUT_MS,
        expiresAt,
      });
    });

    // Send encrypted Web Push so targets receive the call even when the web app is completely closed
    if (targets.size > 0) {
      void dispatchWebPush(
        { audience: 'users', uids: Array.from(targets), excludeUid: callerUid },
        {
          kind: 'call',
          title: callType.includes('video')
            ? `📹 वीडियो कॉल — ${callerName}`
            : `📞 ऑडियो कॉल — ${callerName}`,
          body: title || 'सेमरिया चर्च मिनिस्ट्री — कॉल उठाने के लिए टैप करें',
          roomId,
          callType,
          fromUid: callerUid,
          fromName: callerName,
          expiresAt,
          requireInteraction: true,
        },
        { ttl: 45, urgency: 'high' },
      );
    }

    sendToUser(callerUid, {
      type: 'call:ringing',
      roomId,
      timeoutMs: CALL_RING_TIMEOUT_MS,
      expiresAt,
    });

    if (targets.size > 0) {
      const pendingTargets = new Set(targets);
      const timer = setTimeout(() => {
        pendingCallInvites.delete(roomId);
        sendToUser(callerUid, {
          type: 'call:timeout',
          roomId,
          reason: 'no_answer',
        });
        pendingTargets.forEach((uid) => {
          sendToUser(uid, {
            type: 'call:timeout',
            roomId,
            reason: 'no_answer',
            fromUid: callerUid,
            fromName: callerName,
          });
        });
        // Dismiss unanswered ringing OS notification on closed devices
        void dispatchWebPush(
          { audience: 'users', uids: Array.from(pendingTargets) },
          { kind: 'call_cancel', roomId },
          { ttl: 20, urgency: 'high' },
        );
      }, CALL_RING_TIMEOUT_MS);

      pendingCallInvites.set(roomId, {
        roomId,
        callerUid,
        callerName,
        pendingTargets,
        callType,
        title,
        timer,
        expiresAt,
      });
    }
    return { ok: true };
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  wss.on('error', (err) => {
    console.error('WebSocket server error:', err);
  });

  // Track socket liveness to reclaim dead half-open mobile connections automatically
  const wsAliveMap = new WeakMap<WebSocket, boolean>();
  const wsHeartbeatTimer = setInterval(() => {
    wss.clients.forEach((socket) => {
      if (wsAliveMap.get(socket) === false) {
        try {
          socket.terminate();
        } catch {
          // ignore
        }
        return;
      }
      wsAliveMap.set(socket, false);
      try {
        socket.ping();
      } catch {
        // ignore
      }
    });
  }, 30_000);
  wsHeartbeatTimer.unref();

  // Periodic cleanup for transient dedup & call-state maps
  const cacheSweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, exp] of recentPushDedup.entries()) {
      if (now - exp >= 60_000) recentPushDedup.delete(k);
    }
    for (const [k, v] of recentlyDeclinedCalls.entries()) {
      if (v.expiresAt <= now) recentlyDeclinedCalls.delete(k);
    }
    for (const [k, v] of recentlyEndedCalls.entries()) {
      if (v.expiresAt <= now) recentlyEndedCalls.delete(k);
    }
  }, 60_000);
  cacheSweepTimer.unref();

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {
      // Prevent unhandled upgrade socket errors from crashing process
    });
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname === '/ws') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    let info: ClientInfo | null = null;
    wsAliveMap.set(ws, true);
    ws.on('pong', () => {
      wsAliveMap.set(ws, true);
    });
    ws.on('error', () => {
      // Prevent unhandled per-client socket errors on mobile network drops
    });

    ws.on('message', (rawBuf) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawBuf.toString());
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'auth') {
        const uid = String(msg.uid || '').slice(0, 128);
        const name = String(msg.name || 'Member').slice(0, 120);
        const visible = msg.visible !== false;
        if (!uid) return;

        // If this socket previously belonged to another user, detach it first so private alerts never leak across accounts
        if (info && info.uid !== uid) {
          const prevSet = clients.get(info.uid);
          if (prevSet) {
            prevSet.delete(info);
            if (prevSet.size === 0) clients.delete(info.uid);
          }
          info.rooms.forEach((rId) => {
            roomParticipants.get(rId)?.delete(info!);
          });
          info.rooms.clear();
        } else if (info && info.uid === uid) {
          info.name = name;
          info.visible = visible;
          broadcastPresence();
          return;
        }

        info = { ws, uid, name, visible, rooms: new Set() };
        const existing = clients.get(uid) || new Set<ClientInfo>();
        existing.add(info);
        clients.set(uid, existing);
        broadcastPresence();

        // Immediately replay any active incoming call popup if receiver just regained good network within the 40s window
        const nowMs = Date.now();
        pendingCallInvites.forEach((pending) => {
          if (pending.expiresAt <= nowMs) return;
          if (pending.pendingTargets.has(uid) && pending.callerUid !== uid) {
            const remainingMs = Math.max(500, pending.expiresAt - nowMs);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: 'call:incoming',
                  roomId: pending.roomId,
                  callType: pending.callType,
                  title: pending.title,
                  fromUid: pending.callerUid,
                  fromName: pending.callerName,
                  timeoutMs: remainingMs,
                  expiresAt: pending.expiresAt,
                }),
              );
            }
          }
        });

        // If a caller briefly reconnected right after the receiver declined, notify them immediately to cut the call
        recentlyDeclinedCalls.forEach((declined, roomId) => {
          if (declined.expiresAt <= nowMs) {
            recentlyDeclinedCalls.delete(roomId);
            return;
          }
          if (declined.callerUid === uid && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'call:decline',
                roomId,
                fromUid: declined.byUid,
                fromName: declined.byName,
              }),
            );
          }
        });

        // If caller already cancelled/ended the call (e.g. after 2s) before receiver regained network, dismiss any stale popup
        recentlyEndedCalls.forEach((ended, roomId) => {
          if (ended.expiresAt <= nowMs) {
            recentlyEndedCalls.delete(roomId);
            return;
          }
          if (ended.targetUids.has(uid) && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'call:end',
                roomId,
                fromUid: ended.byUid,
                fromName: ended.byName,
              }),
            );
          }
        });
        return;
      }

      if (!info) return;

      if (type === 'presence:visibility') {
        info.visible = msg.visible !== false;
        broadcastPresence();
        return;
      }

      if (type === 'room:join') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        if (!roomId) return;
        const isMeeting = Boolean(msg.isMeeting);
        const isHostHint = Boolean(msg.isHost);

        const set = roomParticipants.get(roomId) || new Set<ClientInfo>();
        // Deduplicate stale connections from the same user so 100 slots count unique members
        for (const existingPeer of Array.from(set)) {
          if (existingPeer.uid === info.uid && existingPeer !== info) {
            set.delete(existingPeer);
            existingPeer.rooms.delete(roomId);
          }
        }

        if (!set.has(info) && set.size >= MAX_ROOM_PARTICIPANTS) {
          ws.send(
            JSON.stringify({
              type: 'room:full',
              roomId,
              maxParticipants: MAX_ROOM_PARTICIPANTS,
              currentCount: set.size,
            }),
          );
          return;
        }

        let state = roomStates.get(roomId);
        if (!state) {
          state = {
            hostUid: isHostHint ? info.uid : '',
            sabhaBroadcast: false,
            chatHistory: [],
            screenShareGrants: new Set(),
            screenShareActiveUid: null,
          };
          roomStates.set(roomId, state);
        } else if (!state.hostUid && isHostHint) {
          state.hostUid = info.uid;
        }

        // Rejoining a room never preserves a prior one-time screen share grant
        state.screenShareGrants.delete(info.uid);
        if (state.screenShareActiveUid === info.uid) {
          state.screenShareActiveUid = null;
        }

        const stageCount = Array.from(set).filter((p) => p !== info && p.onStage).length;
        const shouldBeOnStage =
          info.uid === state.hostUid || isHostHint || stageCount < MAX_STAGE_SPEAKERS;

        info.isHost = isHostHint;
        info.onStage = shouldBeOnStage;
        info.handRaised = false;
        info.rooms.add(roomId);
        set.add(info);
        roomParticipants.set(roomId, set);

        if (isMeeting && set.size > MAX_STAGE_SPEAKERS && !state.sabhaBroadcast) {
          state.sabhaBroadcast = true;
        }

        const peers = Array.from(set)
          .filter((p) => p !== info)
          .map((p) => ({
            uid: p.uid,
            name: p.name,
            onStage: Boolean(p.onStage),
            handRaised: Boolean(p.handRaised),
            isHost: Boolean(p.isHost) || p.uid === state!.hostUid,
          }));

        ws.send(
          JSON.stringify({
            type: 'room:peers',
            roomId,
            peers,
            maxParticipants: MAX_ROOM_PARTICIPANTS,
            sabhaBroadcast: state.sabhaBroadcast,
            hostUid: state.hostUid,
            selfOnStage: info.onStage,
            chatHistory: state.chatHistory,
            screenShareGrantedUids: Array.from(state.screenShareGrants),
            screenShareActiveUid: state.screenShareActiveUid || '',
          }),
        );
        broadcastRoom(
          roomId,
          {
            type: 'room:peer-joined',
            roomId,
            uid: info.uid,
            name: info.name,
            onStage: info.onStage,
            handRaised: false,
            isHost: info.uid === state.hostUid,
            sabhaBroadcast: state.sabhaBroadcast,
          },
          info,
        );
        // Cancel server ring timeout once a callee joins the room
        const pending = pendingCallInvites.get(roomId);
        if (pending && pending.callerUid !== info.uid) {
          clearPendingCall(roomId);
          sendToUser(pending.callerUid, {
            type: 'call:accepted',
            roomId,
            byUid: info.uid,
            byName: info.name,
          });
        }
        return;
      }

      if (type === 'room:leave') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        if (!roomId) return;
        clearUserScreenShareState(roomId, info.uid);
        info.rooms.delete(roomId);
        const set = roomParticipants.get(roomId);
        if (set) {
          set.delete(info);
          if (set.size === 0) {
            roomParticipants.delete(roomId);
            roomStates.delete(roomId);
          }
        }
        broadcastRoom(roomId, { type: 'room:peer-left', roomId, uid: info.uid, name: info.name }, info);
        return;
      }

      // Direct WebRTC signaling (offer, answer, ice-candidate)
      if (type === 'rtc:offer' || type === 'rtc:answer' || type === 'rtc:ice') {
        const targetUid = String(msg.targetUid || '').slice(0, 128);
        const roomId = String(msg.roomId || '').slice(0, 128);
        if (!targetUid || !roomId) return;
        sendToUser(targetUid, {
          type,
          roomId,
          fromUid: info.uid,
          fromName: info.name,
          payload: msg.payload,
        });
        return;
      }

      // Consent-based recording request & consent toggle, plus hand raise
      if (type === 'room:recording-request') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        if (!roomId || !info.rooms.has(roomId)) return;
        broadcastRoom(
          roomId,
          {
            type: 'room:recording-request',
            roomId,
            uid: info.uid,
            name: info.name,
            mode: msg.mode === 'video' ? 'video' : 'audio',
          },
          info,
        );
        return;
      }

      if (type === 'room:recording-consent' || type === 'room:hand-raise') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        if (!roomId) return;
        if (type === 'room:hand-raise') {
          info.handRaised = Boolean(msg.active);
        }
        broadcastRoom(roomId, {
          type,
          roomId,
          uid: info.uid,
          name: info.name,
          consented: Boolean(msg.consented),
          active: Boolean(msg.active),
        });
        return;
      }

      // Authoritative Screen Share control:
      // - Admin/Host can share anytime and grant ONE-TIME per-call permission to a specific participant.
      // - User-to-User calls require the other participant's approval for ONE-TIME screen share.
      // - Stopping screen share or leaving/ending the call revokes the one-time permission immediately.
      if (type === 'room:screen-request') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        if (!roomId || !info.rooms.has(roomId)) return;
        const set = roomParticipants.get(roomId);
        const state = roomStates.get(roomId);
        if (!set || !state) return;

        // If sender is already Host/Admin or already holds an active grant, confirm immediately
        if (info.isHost || state.hostUid === info.uid || state.screenShareGrants.has(info.uid)) {
          safeWsSend(
            ws,
            JSON.stringify({ type: 'room:screen-permission', roomId, targetUid: info.uid, granted: true }),
            MAX_WS_DIRECT_BUFFER,
          );
          return;
        }

        const hostsInRoom = Array.from(set).filter(
          (p) => p.uid !== info!.uid && (p.isHost || (state.hostUid && p.uid === state.hostUid)),
        );
        const targets =
          hostsInRoom.length > 0 ? hostsInRoom : Array.from(set).filter((p) => p.uid !== info!.uid);

        if (targets.length === 0) {
          safeWsSend(
            ws,
            JSON.stringify({
              type: 'room:screen-permission',
              roomId,
              targetUid: info.uid,
              granted: false,
              denied: true,
              reason: 'no_peer',
            }),
            MAX_WS_DIRECT_BUFFER,
          );
          return;
        }

        const reqPayload = JSON.stringify({
          type: 'room:screen-request',
          roomId,
          fromUid: info.uid,
          fromName: info.name,
          isHostApproval: hostsInRoom.length > 0,
        });
        targets.forEach((t) => safeWsSend(t.ws, reqPayload, MAX_WS_DIRECT_BUFFER));
        return;
      }

      if (type === 'room:screen-grant') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        const targetUid = String(msg.targetUid || '').slice(0, 128);
        const granted = Boolean(msg.granted);
        if (!roomId || !targetUid || targetUid === info.uid || !info.rooms.has(roomId)) return;
        const state = roomStates.get(roomId);
        const set = roomParticipants.get(roomId);
        if (!state || !set) return;

        // If a Host/Admin is present, only Host/Admin may grant/revoke.
        // In a user-to-user call (no Host/Admin), the other participant may permit/revoke their peer (never themselves).
        const hostsInRoom = Array.from(set).filter(
          (p) => p.isHost || (state.hostUid !== '' && p.uid === state.hostUid),
        );
        const senderIsHost = Boolean(info.isHost) || (state.hostUid !== '' && state.hostUid === info.uid);
        if (hostsInRoom.length > 0 && !senderIsHost) return;

        const targetInRoom = Array.from(set).some((p) => p.uid === targetUid);
        if (!targetInRoom) return;

        if (granted) {
          state.screenShareGrants.add(targetUid);
          broadcastRoom(roomId, {
            type: 'room:screen-permission',
            roomId,
            targetUid,
            granted: true,
            byUid: info.uid,
            byName: info.name,
          });
        } else {
          state.screenShareGrants.delete(targetUid);
          if (state.screenShareActiveUid === targetUid) {
            state.screenShareActiveUid = null;
            broadcastRoom(roomId, {
              type: 'room:screen-share',
              roomId,
              uid: targetUid,
              active: false,
              stoppedByHost: true,
            });
          }
          broadcastRoom(roomId, {
            type: 'room:screen-permission',
            roomId,
            targetUid,
            granted: false,
            byUid: info.uid,
            byName: info.name,
          });
        }
        return;
      }

      if (type === 'room:screen-respond') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        const targetUid = String(msg.targetUid || '').slice(0, 128);
        const allowed = Boolean(msg.allowed);
        if (!roomId || !targetUid || targetUid === info.uid || !info.rooms.has(roomId)) return;
        const state = roomStates.get(roomId);
        const set = roomParticipants.get(roomId);
        if (!state || !set) return;

        const hostsInRoom = Array.from(set).filter(
          (p) => p.uid !== targetUid && (p.isHost || (state.hostUid && p.uid === state.hostUid)),
        );
        const senderIsHost = Boolean(info.isHost) || (state.hostUid !== '' && state.hostUid === info.uid);
        if (hostsInRoom.length > 0 && !senderIsHost) return;

        const targetInRoom = Array.from(set).some((p) => p.uid === targetUid);
        if (!targetInRoom) return;

        if (allowed) {
          state.screenShareGrants.add(targetUid);
          broadcastRoom(roomId, {
            type: 'room:screen-permission',
            roomId,
            targetUid,
            granted: true,
            byUid: info.uid,
            byName: info.name,
          });
        } else {
          sendToUser(targetUid, {
            type: 'room:screen-permission',
            roomId,
            targetUid,
            granted: false,
            denied: true,
            byUid: info.uid,
            byName: info.name,
          });
        }
        return;
      }

      if (type === 'room:screen-share') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        const activeFlag = Boolean(msg.active);
        if (!roomId || !info.rooms.has(roomId)) return;
        const state = roomStates.get(roomId);
        if (!state) return;

        const senderIsHost = Boolean(info.isHost) || (state.hostUid !== '' && state.hostUid === info.uid);
        if (activeFlag) {
          const allowed = senderIsHost || state.screenShareGrants.has(info.uid);
          if (!allowed) {
            safeWsSend(
              ws,
              JSON.stringify({
                type: 'room:screen-permission',
                roomId,
                targetUid: info.uid,
                granted: false,
                denied: true,
                reason: 'permission_required',
              }),
              MAX_WS_DIRECT_BUFFER,
            );
            return;
          }
          state.screenShareActiveUid = info.uid;
          broadcastRoom(roomId, {
            type: 'room:screen-share',
            roomId,
            uid: info.uid,
            name: info.name,
            active: true,
          });
        } else {
          if (state.screenShareActiveUid === info.uid) {
            state.screenShareActiveUid = null;
          }
          broadcastRoom(roomId, {
            type: 'room:screen-share',
            roomId,
            uid: info.uid,
            name: info.name,
            active: false,
          });
          // Strictly one-time: consume non-host user's grant the moment screen share stops
          if (!senderIsHost && state.screenShareGrants.delete(info.uid)) {
            broadcastRoom(roomId, {
              type: 'room:screen-permission',
              roomId,
              targetUid: info.uid,
              granted: false,
              consumed: true,
            });
          }
        }
        return;
      }

      // Host / Pastor 100-User Sabha Controls: Stage Speaker Promotion, Sabha Mode & Mute All
      if (type === 'room:stage-promote') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        const targetUid = String(msg.targetUid || '').slice(0, 128);
        const onStage = Boolean(msg.onStage);
        if (!roomId || !targetUid) return;
        const state = roomStates.get(roomId);
        const set = roomParticipants.get(roomId);
        if (!set) return;

        const isAuthorized = Boolean(msg.isHost) || (state && state.hostUid === info.uid) || (targetUid === info.uid && !onStage);
        if (!isAuthorized) return;

        if (onStage) {
          const currentStageCount = Array.from(set).filter((p) => p.onStage && p.uid !== targetUid).length;
          if (currentStageCount >= MAX_STAGE_SPEAKERS) {
            ws.send(JSON.stringify({ type: 'room:stage-limit', roomId, maxStage: MAX_STAGE_SPEAKERS }));
            return;
          }
        }

        set.forEach((p) => {
          if (p.uid === targetUid) {
            p.onStage = onStage;
            if (onStage) p.handRaised = false;
          }
        });
        broadcastRoom(roomId, { type: 'room:stage-updated', roomId, targetUid, onStage });
        return;
      }

      if (type === 'room:sabha-mode') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        if (!roomId) return;
        const state = roomStates.get(roomId);
        if (!state) return;
        if (state.hostUid && state.hostUid !== info.uid && !msg.isHost) return;
        if (!state.hostUid && msg.isHost) state.hostUid = info.uid;
        state.sabhaBroadcast = Boolean(msg.enabled);
        broadcastRoom(roomId, { type: 'room:sabha-mode', roomId, enabled: state.sabhaBroadcast });
        return;
      }

      if (type === 'room:mute-all') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        if (!roomId) return;
        const state = roomStates.get(roomId);
        if (state && state.hostUid && state.hostUid !== info.uid && !msg.isHost) return;
        broadcastRoom(roomId, { type: 'room:mute-all', roomId, byUid: info.uid, byName: info.name }, info);
        return;
      }

      // Live In-Meeting Chat across up to 100 participants
      if (type === 'room:chat') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        const text = String(msg.text || '').trim().slice(0, 500);
        if (!roomId || !text) return;
        const state = roomStates.get(roomId);
        const entry: RoomChatEntry = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          uid: info.uid,
          name: info.name,
          text,
          createdAt: new Date().toISOString(),
        };
        if (state) {
          state.chatHistory.push(entry);
          if (state.chatHistory.length > 50) state.chatHistory.shift();
        }
        broadcastRoom(roomId, { type: 'room:chat', roomId, entry });
        return;
      }

      // Server Media Relay for 100-Participant Sabha Broadcast (Stage speakers upload once -> 100 listeners receive)
      if (type === 'room:media-audio' || type === 'room:media-frame') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        if (!roomId || !info.rooms.has(roomId)) return;
        const state = roomStates.get(roomId);
        const isActiveScreenSharer = state?.screenShareActiveUid === info.uid;
        if (!info.onStage && state?.hostUid !== info.uid && !(type === 'room:media-frame' && isActiveScreenSharer)) return;
        if (type === 'room:media-audio') {
          const pcm = String(msg.pcm || '');
          const sampleRate = Number(msg.sampleRate) || 16000;
          if (!pcm || pcm.length > 96000) return;
          broadcastRoom(roomId, { type: 'room:media-audio', roomId, uid: info.uid, name: info.name, pcm, sampleRate }, info);
        } else {
          const frame = String(msg.frame || '');
          if (!frame.startsWith('data:image/jpeg;base64,') || frame.length > 140000) return;
          broadcastRoom(roomId, { type: 'room:media-frame', roomId, uid: info.uid, name: info.name, frame }, info);
        }
        return;
      }

      // Call invitation signal (1-to-1 or multi-select Mitra group call up to 100) with 40s server ring timeout
      if (type === 'call:invite') {
        initiateServerCallInvite({
          roomId: String(msg.roomId || ''),
          callerUid: info.uid,
          callerName: info.name,
          callType: String(msg.callType || 'audio'),
          title: String(msg.title || ''),
          targetUid: typeof msg.targetUid === 'string' ? msg.targetUid : undefined,
          targetUids: Array.isArray(msg.targetUids) ? msg.targetUids.map((u) => String(u)) : undefined,
        });
        return;
      }

      if (type === 'call:accept') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        if (!roomId) return;
        const pending = clearPendingCall(roomId);
        const callerUid = pending?.callerUid || (typeof msg.targetUid === 'string' ? msg.targetUid.trim().slice(0, 128) : '');
        if (callerUid && callerUid !== info.uid) {
          sendToUser(callerUid, {
            type: 'call:accepted',
            roomId,
            byUid: info.uid,
            byName: info.name,
          });
        }
        return;
      }

      if (type === 'call:decline' || type === 'call:end') {
        const roomId = String(msg.roomId || '').slice(0, 128);
        const targets = new Set<string>();
        if (typeof msg.targetUid === 'string' && msg.targetUid.trim()) {
          targets.add(msg.targetUid.trim().slice(0, 128));
        }
        if (Array.isArray(msg.targetUids)) {
          for (const rawTarget of msg.targetUids.slice(0, 100)) {
            if (typeof rawTarget === 'string' && rawTarget.trim()) {
              targets.add(rawTarget.trim().slice(0, 128));
            }
          }
        }
        if (roomId) {
          const pending = pendingCallInvites.get(roomId);
          if (type === 'call:end') {
            if (pending) {
              pending.pendingTargets.forEach((uid) => targets.add(uid));
              targets.add(pending.callerUid);
              clearPendingCall(roomId);
            }
          } else if (type === 'call:decline' && pending) {
            pending.pendingTargets.delete(info.uid);
            // If all invitees declined (or 1-to-1 call), notify caller and clear timer immediately
            if (pending.pendingTargets.size === 0) {
              targets.add(pending.callerUid);
              markCallDeclined(roomId, pending.callerUid, info.uid, info.name);
              clearPendingCall(roomId);
            } else {
              // Other participants in a group call are still ringing
              return;
            }
          } else if (type === 'call:decline') {
            targets.forEach((callerUid) => {
              markCallDeclined(roomId, callerUid, info!.uid, info!.name);
            });
          }
        }
        targets.delete(info.uid);
        if (type === 'call:end' && roomId) {
          markCallEnded(roomId, targets, info.uid, info.name);
          sendToUser(info.uid, { type: 'call:end-accepted', roomId, accepted: true });
        }
        targets.forEach((uid) => {
          sendToUser(uid, { type, roomId, fromUid: info!.uid, fromName: info!.name });
        });
        if (type === 'call:end' && roomId && targets.size > 0) {
          void dispatchWebPush(
            { audience: 'users', uids: Array.from(targets) },
            { kind: 'call_cancel', roomId },
            { ttl: 20, urgency: 'high' },
          );
        }
        return;
      }

      // Instant chat ping / notification fanout + background Web Push for closed apps (strictly recipient-only)
      if (type === 'chat:ping') {
        if (!info?.uid) return;
        const convId = String(msg.convId || '');
        const preview = String(msg.preview || '').slice(0, 140);
        const dedupKey = typeof msg.dedupKey === 'string' && msg.dedupKey ? msg.dedupKey.slice(0, 160) : `msg:${convId}:${info.uid}:${preview.slice(0, 48)}`;
        const targets = Array.isArray(msg.targetUids)
          ? Array.from(new Set(msg.targetUids.slice(0, 100).map((u) => String(u).trim()).filter((u) => u && u !== info?.uid)))
          : [];
        targets.forEach((targetUid) => {
          sendToUser(targetUid, {
            type: 'chat:new-message',
            convId,
            fromUid: info?.uid,
            fromName: info?.name,
            recipientUid: targetUid,
            targetUids: [targetUid],
            preview,
            dedupKey,
          });
        });
        if (targets.length > 0 && !isDuplicatePushKey(dedupKey, 10_000)) {
          void dispatchWebPush(
            { audience: 'users', uids: targets, excludeUid: info.uid },
            {
              kind: 'message',
              title: `💬 ${info.name}`,
              body: preview || 'नया संदेश प्राप्त हुआ है',
              convId,
              fromUid: info.uid,
              fromName: info.name,
              targetUids: targets,
            },
            { ttl: 86400, urgency: 'high' },
          );
        }
        return;
      }

      // Lightweight real-time WhatsApp-style typing indicator relay (zero DB writes)
      if (type === 'chat:typing') {
        if (!info?.uid) return;
        const convId = String(msg.convId || '').slice(0, 128);
        if (!convId) return;
        const isTyping = Boolean(msg.isTyping);
        const targets = Array.isArray(msg.targetUids)
          ? Array.from(new Set(msg.targetUids.slice(0, 100).map((u) => String(u).trim()).filter((u) => u && u !== info?.uid)))
          : [];
        targets.forEach((targetUid) => {
          sendToUser(targetUid, {
            type: 'chat:typing',
            convId,
            fromUid: info?.uid,
            fromName: info?.name,
            isTyping,
          });
        });
        return;
      }

      if (type === 'notification:broadcast') {
        const title = String(msg.title || '').slice(0, 140);
        const category = String(msg.category || 'announcement').slice(0, 40);
        const notifId = typeof msg.notifId === 'string' ? msg.notifId.slice(0, 128) : '';
        const dedupKey = typeof msg.dedupKey === 'string' && msg.dedupKey ? msg.dedupKey.slice(0, 160) : `notif:${info.uid}:${title.slice(0, 72)}`;
        const payload = JSON.stringify({
          type: 'notification:new',
          title,
          category,
        });
        clients.forEach((set) => {
          set.forEach((c) => {
            safeWsSend(c.ws, payload, MAX_WS_BROADCAST_BUFFER);
          });
        });
        if (title && !isDuplicatePushKey(dedupKey, 10_000)) {
          const isPrayerCat = category === 'prayer';
          void dispatchWebPush(
            { audience: 'all', excludeUid: info.uid },
            {
              kind: isPrayerCat ? 'prayer' : 'notification',
              title: isPrayerCat ? `🙏 ${title}` : title,
              body: 'सेमरिया चर्च मिनिस्ट्री — पूरा विवरण देखने के लिए टैप करें',
              notifId,
              requireInteraction: isPrayerCat,
              url: notifId ? `/?openNotif=${encodeURIComponent(notifId)}` : isPrayerCat ? '/?openTab=prayer' : '/',
            },
            { ttl: 86400, urgency: 'high' },
          );
        }
      }
    });

    ws.on('close', () => {
      if (!info) return;
      info.rooms.forEach((roomId) => {
        clearUserScreenShareState(roomId, info!.uid);
        const set = roomParticipants.get(roomId);
        if (set) {
          set.delete(info!);
          if (set.size === 0) {
            roomParticipants.delete(roomId);
            roomStates.delete(roomId);
          }
        }
        broadcastRoom(roomId, { type: 'room:peer-left', roomId, uid: info!.uid, name: info!.name }, info!);
      });

      const userSet = clients.get(info.uid);
      if (userSet) {
        userSet.delete(info);
        if (userSet.size === 0) {
          clients.delete(info.uid);
          if (info.visible) {
            lastSeenByUid.delete(info.uid);
            lastSeenByUid.set(info.uid, new Date().toISOString());
            if (lastSeenByUid.size > MAX_LAST_SEEN_MAP * 2) {
              const oldest = lastSeenByUid.keys().next().value;
              if (oldest) lastSeenByUid.delete(oldest);
            }
          }
          // Intentionally keep pendingCallInvites running for the full 40-second window even if
          // a mobile caller briefly reconnects; only explicit call:end, call:decline, call:accept,
          // or the 40s server timeout clears it.
        }
      }
      broadcastPresence();
    });
  });

  // Allow declining or cancelling/ending a call over HTTP (works even if receiver never got the call or WS dropped)
  callActionHandler = (req: Request, res: Response) => {
    const action = String(req.body?.action || '');
    const roomId = String(req.body?.roomId || '').slice(0, 128);
    const targetUid = String(req.body?.targetUid || '').trim().slice(0, 128);
    const byUid = String(req.body?.byUid || '').trim().slice(0, 128);
    const byName = String(req.body?.byName || 'Member').trim().slice(0, 120) || 'Member';
    const rawTargets = Array.isArray(req.body?.targetUids) ? req.body.targetUids.slice(0, 100) : [];

    if (!roomId) {
      res.status(400).json({ ok: false, accepted: false, error: 'Missing roomId' });
      return;
    }

    if (action === 'accept') {
      const pending = clearPendingCall(roomId);
      const notifyUid = pending?.callerUid || targetUid;
      if (notifyUid && notifyUid !== byUid) {
        sendToUser(notifyUid, {
          type: 'call:accepted',
          roomId,
          byUid,
          byName,
        });
      }
      if (byUid) {
        void dispatchWebPush(
          { audience: 'users', uids: [byUid] },
          { kind: 'call_cancel', roomId },
          { ttl: 20, urgency: 'high' },
        );
      }
      res.json({ ok: true, accepted: true, action, roomId });
      return;
    }

    if (action === 'decline') {
      const pending = pendingCallInvites.get(roomId);
      const notifyUid = pending?.callerUid || targetUid;
      if (pending) {
        if (byUid && pending.pendingTargets.has(byUid) && pending.pendingTargets.size > 1) {
          pending.pendingTargets.delete(byUid);
          res.json({ ok: true, accepted: true, action, roomId });
          return;
        }
        clearPendingCall(roomId);
      }
      if (notifyUid) {
        markCallDeclined(roomId, notifyUid, byUid, byName);
        sendToUser(notifyUid, {
          type: 'call:decline',
          roomId,
          fromUid: byUid,
          fromName: byName,
        });
      }
      res.json({ ok: true, accepted: true, action, roomId });
      return;
    }

    if (action === 'end' || action === 'cancel') {
      const targets = new Set<string>();
      if (targetUid) targets.add(targetUid);
      for (const raw of rawTargets) {
        if (typeof raw === 'string' && raw.trim()) {
          targets.add(raw.trim().slice(0, 128));
        }
      }
      const pending = clearPendingCall(roomId);
      if (pending) {
        pending.pendingTargets.forEach((u) => targets.add(u));
        if (pending.callerUid) targets.add(pending.callerUid);
      }
      if (byUid) targets.delete(byUid);

      markCallEnded(roomId, targets, byUid, byName);
      targets.forEach((uid) => {
        sendToUser(uid, { type: 'call:end', roomId, fromUid: byUid, fromName: byName });
      });
      if (targets.size > 0) {
        void dispatchWebPush(
          { audience: 'users', uids: Array.from(targets) },
          { kind: 'call_cancel', roomId },
          { ttl: 20, urgency: 'high' },
        );
      }
      res.json({ ok: true, accepted: true, action, roomId });
      return;
    }

    res.json({ ok: true, accepted: false });
  };

  callInviteHandler = (req: Request, res: Response) => {
    const roomId = String(req.body?.roomId || '').slice(0, 128);
    const callerUid = String(req.body?.fromUid || '').trim().slice(0, 128);
    const callerName = String(req.body?.fromName || 'Member').trim().slice(0, 120) || 'Member';
    const callType = String(req.body?.callType || 'audio').slice(0, 32);
    const title = String(req.body?.title || '').slice(0, 120);
    const targetUid = typeof req.body?.targetUid === 'string' ? req.body.targetUid : undefined;
    const targetUids = Array.isArray(req.body?.targetUids) ? req.body.targetUids.map((u: unknown) => String(u)) : undefined;
    if (!roomId || !callerUid) {
      res.status(400).json({ ok: false, error: 'Missing roomId or fromUid' });
      return;
    }
    const result = initiateServerCallInvite({
      roomId,
      callerUid,
      callerName,
      callType,
      title,
      targetUid,
      targetUids,
    });
    res.json(result);
  };

  // Mount Vite in dev, or serve dist/ in production with aggressive immutable caching on hashed assets
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true' ? { server } : false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        maxAge: '1y',
        immutable: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw.js') || filePath.endsWith('push-sw.js')) {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          } else if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          } else if (filePath.endsWith('.json')) {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Semariya Church Ministry server running on http://localhost:${PORT}`);
  });

  // Graceful shutdown: flush debounced push/reminder stores and stop background timers cleanly
  let shuttingDown = false;
  const handleShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down gracefully...`);
    clearInterval(wsHeartbeatTimer);
    clearInterval(cacheSweepTimer);
    if (presenceTimer) clearTimeout(presenceTimer);
    activeEmergencyReminders.forEach((entry) => clearInterval(entry.timer));
    pendingCallInvites.forEach((entry) => clearTimeout(entry.timer));
    await Promise.allSettled([flushPushSubscriptionsNow(), flushEmergencyRemindersNow()]);
    wss.close();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => void handleShutdown('SIGTERM'));
  process.on('SIGINT', () => void handleShutdown('SIGINT'));
}

// Global process guards so stray async/push/socket errors do not crash the live server
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason instanceof Error ? reason.message : reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err.message);
});

startServer().catch((err) => {
  console.error('Failed to start Semariya Church Ministry server:', err);
  process.exit(1);
});
