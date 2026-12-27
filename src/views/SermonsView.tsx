import React, { useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { Eye, FileText, MessageSquare, Plus, RefreshCw, Send, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { db, uploadFileToServer } from '../lib/firebase';
import { formatDate, inferMediaKind, isSafeUrl, softDeleteToRecycleBin } from '../lib/utils';
import { broadcastNotificationWithPush } from '../lib/backgroundPush';
import { useApp } from '../components/AppContext';
import { MediaEditorModal } from '../components/MediaEditorModal';
import {
  MediaAudio,
  MediaDownloadButton,
  MediaImage,
  MediaPreviewModal,
  MediaThumbnailCard,
  MediaVideo,
  type PreviewAsset,
} from '../components/MediaPreview';
import type { BroadcastComment, Sermon } from '../types/models';

const SERMON_COVER = '/src/assets/images/semariya_sermon_worship_1797777935803.jpg';

export const SermonsView: React.FC = () => {
  const { firebaseUser, profile, isAdmin, isPastorOrAdmin, lang, notify } = useApp();
  const [sermons, setSermons] = useState<Sermon[]>([]);
  const [selected, setSelected] = useState<Sermon | null>(null);
  const [comments, setComments] = useState<BroadcastComment[]>([]);
  const [commentText, setCommentText] = useState('');

  // Admin upload state
  const [title, setTitle] = useState('');
  const [speaker, setSpeaker] = useState(profile?.fullName || '');
  const [sermonDate, setSermonDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [contentText, setContentText] = useState('');
  const [mediaType, setMediaType] = useState<'text' | 'image' | 'audio' | 'video'>('text');
  const [downloadAllowed, setDownloadAllowed] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [previewAsset, setPreviewAsset] = useState<PreviewAsset | null>(null);
  const [editingFile, setEditingFile] = useState<File | null>(null);

  useEffect(() => {
    if (!file) {
      setFilePreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(file);
    setFilePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const loadSermons = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    try {
      let snap;
      if (isPastorOrAdmin) {
        try {
          snap = await getDocs(query(collection(db, 'sermons'), limit(60)));
        } catch {
          snap = await getDocs(
            query(collection(db, 'sermons'), where('published', '==', true), where('isDeleted', '==', false), limit(60)),
          );
        }
      } else {
        snap = await getDocs(
          query(collection(db, 'sermons'), where('published', '==', true), where('isDeleted', '==', false), limit(60)),
        );
      }
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Sermon, 'id'>) }))
        .filter((s) => !s.isDeleted)
        .sort((a, b) => (b.sermonDate || '').localeCompare(a.sermonDate || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
      setSermons(list);
      setSelected((prev) => (prev && list.some((s) => s.id === prev.id) ? prev : list[0] || null));
    } catch (err) {
      console.error('Sermons load error:', err);
      notify(lang === 'hi' ? 'उपदेश लोड नहीं हो सके।' : 'Could not load sermons.', 'error');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, isPastorOrAdmin, lang, notify]);

  useEffect(() => {
    loadSermons();
  }, [loadSermons]);

  // Real-time comments for selected sermon / broadcast
  useEffect(() => {
    if (!selected || !firebaseUser) {
      setComments([]);
      return;
    }
    const q = query(
      collection(db, 'sermons', selected.id, 'comments'),
      orderBy('createdAt', 'asc'),
      limit(100),
    );
    return onSnapshot(
      q,
      (snap) => {
        setComments(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BroadcastComment, 'id'>) })));
      },
      () => {},
    );
  }, [selected, firebaseUser]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isPastorOrAdmin || !title.trim()) return;
    setUploading(true);
    try {
      let mediaUrl = '';
      if (file) {
        const up = await uploadFileToServer(file);
        mediaUrl = up.url;
      }
      const now = new Date().toISOString();
      const speakerName = (speaker || profile?.fullName || 'Pastor').trim().slice(0, 120);
      const createdSermon = await addDoc(collection(db, 'sermons'), {
        title: title.trim().slice(0, 200),
        description: description.trim().slice(0, 1000),
        contentText: contentText.trim().slice(0, 10000),
        speaker: speakerName,
        sermonDate,
        ...(mediaUrl ? { mediaUrl } : {}),
        mediaType,
        downloadAllowed,
        published: true,
        authorId: firebaseUser.uid,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      });
      const sermonNotif: Record<string, unknown> = {
        title: `${lang === 'hi' ? 'नया उपदेश' : 'New Updesh'}: ${title.trim()}`.slice(0, 160),
        message: (description.trim() || contentText.trim() || `${speakerName} · ${sermonDate}`).slice(0, 1000),
        fullDetails: [
          title.trim(),
          `${speakerName} · ${sermonDate}`,
          description.trim(),
          contentText.trim(),
        ]
          .filter(Boolean)
          .join('\n\n')
          .slice(0, 4000),
        metaPrimary: `${speakerName} · ${sermonDate}`.slice(0, 240),
        metaSecondary: mediaType.toUpperCase(),
        category: 'sermon',
        sourceType: 'sermon',
        sourceId: createdSermon.id,
        targetUserId: 'all',
        isPrivate: false,
        authorId: firebaseUser.uid,
        authorName: speakerName,
        readBy: [],
        dismissedBy: [],
        isDeleted: false,
        createdAt: now,
      };
      if (mediaUrl) {
        sermonNotif.attachmentUrl = mediaUrl.slice(0, 600);
        sermonNotif.attachmentName = title.trim().slice(0, 200);
        if (file?.type) sermonNotif.attachmentType = file.type.slice(0, 100);
      }
      const createdNotif = await addDoc(collection(db, 'notifications'), sermonNotif).catch(() => null);
      broadcastNotificationWithPush({
        title: `New Updesh: ${title.trim().slice(0, 110)}`,
        body: `${lang === 'hi' ? 'नया उपदेश' : 'New Sermon'}: ${title.trim().slice(0, 120)}`,
        category: 'sermon',
        excludeUid: firebaseUser.uid,
        notifId: createdNotif?.id,
      });
      setTitle('');
      setDescription('');
      setContentText('');
      setFile(null);
      notify(lang === 'hi' ? 'उपदेश प्रकाशित हुआ।' : 'Sermon published.', 'success');
      await loadSermons();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !firebaseUser || !profile || !commentText.trim()) return;
    try {
      await addDoc(collection(db, 'sermons', selected.id, 'comments'), {
        authorId: firebaseUser.uid,
        authorName: profile.fullName,
        text: commentText.trim().slice(0, 500),
        createdAt: new Date().toISOString(),
      });
      setCommentText('');
    } catch (err) {
      console.error('Comment error:', err);
      notify(lang === 'hi' ? 'टिप्पणी भेजी नहीं जा सकी।' : 'Could not post comment.', 'error');
    }
  };

  const resolveSermonKind = (s: Sermon) => {
    const inferred = s.mediaUrl ? inferMediaKind(undefined, s.title, s.mediaUrl) : 'file';
    if (s.mediaType === 'video' || inferred === 'video') return 'video' as const;
    if (s.mediaType === 'image' || inferred === 'image') return 'image' as const;
    if (s.mediaType === 'audio' || inferred === 'audio') return 'audio' as const;
    if (inferred === 'pdf') return 'pdf' as const;
    return 'file' as const;
  };

  const selectedKind = selected ? resolveSermonKind(selected) : 'file';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#181B20] dark:text-white">
            {lang === 'hi' ? 'उपदेश एवं संदेश' : 'Sermons & Messages'}
          </h1>
          <p className="text-sm text-[#5B6270] dark:text-slate-400 mt-1">
            {lang === 'hi'
              ? 'वीडियो, ऑडियो, फ़ोटो और लिखित उपदेश सुनें, पढ़ें और लाइव टिप्पणी साझा करें।'
              : 'Watch video sermons, read messages, download permitted media, and join live discussion.'}
          </p>
        </div>
        <button
          type="button"
          onClick={loadSermons}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] text-xs font-medium cursor-pointer disabled:opacity-60 w-fit"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}
        </button>
      </div>

      {isPastorOrAdmin && (
        <form
          onSubmit={handlePublish}
          className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 space-y-4"
        >
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Plus className="w-4 h-4" />
            {lang === 'hi' ? 'नया उपदेश अपलोड करें' : 'Upload New Sermon'}
          </h2>
          <div className="grid sm:grid-cols-3 gap-3">
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={lang === 'hi' ? 'शीर्षक *' : 'Sermon Title *'}
              className="h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm sm:col-span-2"
            />
            <input
              type="date"
              value={sermonDate}
              onChange={(e) => setSermonDate(e.target.value)}
              className="h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <input
              value={speaker}
              onChange={(e) => setSpeaker(e.target.value)}
              placeholder={lang === 'hi' ? 'वक्ता / पास्टर' : 'Speaker / Pastor'}
              className="h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            />
            <select
              value={mediaType}
              onChange={(e) => setMediaType(e.target.value as 'text' | 'image' | 'audio' | 'video')}
              className="h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
            >
              <option value="text">{lang === 'hi' ? 'लिखित संदेश / PDF' : 'Text Message / PDF'}</option>
              <option value="video">{lang === 'hi' ? 'वीडियो' : 'Video'}</option>
              <option value="audio">{lang === 'hi' ? 'ऑडियो' : 'Audio'}</option>
              <option value="image">{lang === 'hi' ? 'फ़ोटो / पोस्टर' : 'Photo / Poster'}</option>
            </select>
            <label className="h-10 px-3 rounded-xl border border-dashed border-[#1E3A5F] dark:border-[#C59D5F] text-xs flex items-center gap-2 cursor-pointer truncate">
              <Upload className="w-4 h-4 shrink-0" />
              <span className="truncate">{file ? file.name : lang === 'hi' ? 'मीडिया चुनें' : 'Choose file'}</span>
              <input
                type="file"
                accept="image/*,audio/*,video/*,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const picked = e.target.files?.[0] || null;
                  setFile(picked);
                  if (picked) {
                    const detected = inferMediaKind(picked.type, picked.name);
                    if (detected === 'video' || detected === 'audio' || detected === 'image') {
                      setMediaType(detected);
                    }
                  }
                }}
              />
            </label>
          </div>

          {file && filePreviewUrl && (
            <div className="p-2.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2E343C] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <MediaThumbnailCard
                  url={filePreviewUrl}
                  name={file.name}
                  mimeType={file.type}
                  lang={lang}
                  size="sm"
                  onPreview={(asset) => setPreviewAsset(asset)}
                />
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate">{file.name}</div>
                  <div className="text-[11px] text-[#78808E]">{(file.size / 1024).toFixed(1)} KB</div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditingFile(file)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  title={lang === 'hi' ? 'फ़ाइल एडिट करें' : 'Edit file'}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'एडिट' : 'Edit'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPreviewAsset({
                      url: filePreviewUrl,
                      name: file.name,
                      mimeType: file.type,
                      kind: inferMediaKind(file.type, file.name, filePreviewUrl),
                    })
                  }
                  className="p-1.5 rounded-lg text-[#1E3A5F] dark:text-[#C59D5F] cursor-pointer"
                  title={lang === 'hi' ? 'प्रीव्यू देखें' : 'Preview'}
                >
                  <Eye className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  className="p-1.5 rounded-lg text-red-600 cursor-pointer"
                  title={lang === 'hi' ? 'हटाएं' : 'Remove'}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={lang === 'hi' ? 'संक्षिप्त विवरण' : 'Short description'}
            className="w-full h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
          />
          <textarea
            rows={3}
            value={contentText}
            onChange={(e) => setContentText(e.target.value)}
            placeholder={lang === 'hi' ? 'उपदेश का पूरा पाठ...' : 'Full sermon text...'}
            className="w-full p-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={downloadAllowed}
                onChange={(e) => setDownloadAllowed(e.target.checked)}
              />
              {lang === 'hi' ? 'डाउनलोड की अनुमति दें' : 'Allow members to download'}
            </label>
            <button
              type="submit"
              disabled={uploading}
              className="px-5 py-2.5 rounded-xl bg-[#1E3A5F] text-white text-sm font-medium cursor-pointer disabled:opacity-60"
            >
              {uploading ? (lang === 'hi' ? 'अपलोड...' : 'Publishing...') : lang === 'hi' ? 'प्रकाशित करें' : 'Publish Sermon'}
            </button>
          </div>
        </form>
      )}

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 space-y-3">
          {loading ? (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 text-sm text-[#5B6270]">
              {lang === 'hi' ? 'लोड हो रहा है...' : 'Loading sermons...'}
            </div>
          ) : sermons.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 text-sm text-[#5B6270]">
              {lang === 'hi' ? 'अभी कोई उपदेश प्रकाशित नहीं हुआ है।' : 'No sermons published yet.'}
            </div>
          ) : (
            sermons.map((s) => {
              const sKind = resolveSermonKind(s);
              return (
                <button
                  key={s.id}
                  onClick={() => setSelected(s)}
                  className={`w-full text-left rounded-2xl border p-3.5 transition-colors cursor-pointer flex items-center gap-3 ${
                    selected?.id === s.id
                      ? 'bg-white dark:bg-[#1E2530] border-[#1E3A5F] dark:border-[#C59D5F]'
                      : 'bg-white dark:bg-[#191C20] border-[#E7E1D7] dark:border-[#2A2E35]'
                  }`}
                >
                  {s.mediaUrl && isSafeUrl(s.mediaUrl) ? (
                    <div className="shrink-0">
                      {sKind === 'image' ? (
                        <MediaImage
                          url={s.mediaUrl}
                          alt={s.title}
                          thumbnailOnly
                          className="w-14 h-14 rounded-xl object-cover border border-[#E7E1D7] dark:border-[#2E343C]"
                        />
                      ) : sKind === 'video' ? (
                        <MediaVideo
                          url={s.mediaUrl}
                          name={s.title}
                          thumbnailOnly
                          className="w-14 h-14 rounded-xl border border-[#E7E1D7] dark:border-[#2E343C]"
                        />
                      ) : (
                        <MediaThumbnailCard
                          url={s.mediaUrl}
                          name={s.title}
                          mimeType={sKind === 'pdf' ? 'application/pdf' : sKind === 'audio' ? 'audio/mpeg' : undefined}
                          lang={lang}
                          size="sm"
                        />
                      )}
                    </div>
                  ) : (
                    <img
                      src={SERMON_COVER}
                      alt={s.title}
                      referrerPolicy="no-referrer"
                      className="w-14 h-14 rounded-xl object-cover shrink-0 border border-[#E7E1D7] dark:border-[#2E343C]"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[#181B20] dark:text-white truncate">{s.title}</div>
                    <div className="text-xs text-[#78808E] mt-1 truncate">
                      {s.speaker} · {s.sermonDate} · {s.mediaType}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          {selected ? (
            <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] overflow-hidden">
              {selected.mediaUrl && isSafeUrl(selected.mediaUrl) ? (
                selectedKind === 'video' ? (
                  <MediaVideo url={selected.mediaUrl} name={selected.title} className="w-full max-h-[380px] bg-black" />
                ) : selectedKind === 'image' ? (
                  <MediaImage
                    url={selected.mediaUrl}
                    alt={selected.title}
                    onClick={() =>
                      setPreviewAsset({
                        url: selected.mediaUrl!,
                        name: selected.title,
                        kind: 'image',
                      })
                    }
                    className="w-full max-h-[380px] object-cover cursor-pointer"
                  />
                ) : selectedKind === 'audio' ? (
                  <div className="p-5 bg-[#F4F6F9] dark:bg-[#121417]">
                    <MediaAudio url={selected.mediaUrl} className="w-full" />
                  </div>
                ) : (
                  <div className="p-5 bg-[#F4F6F9] dark:bg-[#121417] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5 text-[#1E3A5F] dark:text-[#C59D5F]" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{selected.title}</div>
                        <div className="text-[11px] text-[#78808E]">
                          {selectedKind === 'pdf' ? 'PDF Document' : 'Attachment File'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewAsset({
                          url: selected.mediaUrl!,
                          name: selected.title,
                          kind: selectedKind,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      {lang === 'hi' ? 'देखें' : 'Preview'}
                    </button>
                  </div>
                )
              ) : (
                <img src={SERMON_COVER} alt={selected.title} referrerPolicy="no-referrer" className="w-full h-48 object-cover" />
              )}

              <div className="p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-2xl font-bold">{selected.title}</h2>
                    <div className="text-xs text-[#78808E] mt-1">
                      {selected.speaker} · {selected.sermonDate}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {selected.mediaUrl && isSafeUrl(selected.mediaUrl) && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewAsset({
                            url: selected.mediaUrl!,
                            name: selected.title,
                            kind: selectedKind,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {lang === 'hi' ? 'प्रीव्यू' : 'Preview'}
                      </button>
                    )}
                    {isAdmin && selected.mediaUrl && isSafeUrl(selected.mediaUrl) && (
                      <MediaDownloadButton
                        url={selected.mediaUrl}
                        filename={selected.title}
                        label={lang === 'hi' ? 'डाउनलोड' : 'Download'}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium"
                      />
                    )}
                    {isPastorOrAdmin && firebaseUser && profile && (
                      <button
                        onClick={async () => {
                          try {
                            await softDeleteToRecycleBin({
                              collectionName: 'sermons',
                              docId: selected.id,
                              title: `Sermon: ${selected.title}`,
                              deletedBy: firebaseUser.uid,
                              deletedByName: profile.fullName,
                            });
                            setSelected(null);
                            notify(lang === 'hi' ? 'उपदेश हटाया गया।' : 'Sermon removed.', 'info');
                            loadSermons();
                          } catch (err) {
                            console.error('Sermon delete error:', err);
                            notify(lang === 'hi' ? 'उपदेश हटाया नहीं जा सका।' : 'Could not delete sermon.', 'error');
                          }
                        }}
                        className="p-2 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                {selected.description && (
                  <p className="text-sm text-[#475060] dark:text-slate-300">{selected.description}</p>
                )}
                {selected.contentText && (
                  <div className="text-sm leading-relaxed whitespace-pre-wrap text-[#181B20] dark:text-slate-200 border-t border-[#EFECE6] dark:border-[#262B32] pt-4">
                    {selected.contentText}
                  </div>
                )}

                {/* Live Broadcast / Sermon Comments */}
                <div className="border-t border-[#EFECE6] dark:border-[#262B32] pt-4 space-y-3">
                  <div className="text-sm font-semibold flex items-center gap-1.5">
                    <MessageSquare className="w-4 h-4 text-[#1E3A5F] dark:text-[#C59D5F]" />
                    {lang === 'hi' ? 'लाइव टिप्पणियां' : 'Live Comments'} ({comments.length})
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-2">
                    {comments.map((c) => (
                      <div key={c.id} className="text-xs bg-[#F8F9FA] dark:bg-[#121417] rounded-xl p-3">
                        <div className="font-semibold">{c.authorName} · <span className="font-normal text-[#78808E]">{formatDate(c.createdAt)}</span></div>
                        <p className="mt-1">{c.text}</p>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={handleComment} className="flex gap-2">
                    <input
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      placeholder={lang === 'hi' ? 'आमीन या अपनी टिप्पणी लिखें...' : 'Write a live comment...'}
                      className="flex-1 h-10 px-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs"
                    />
                    <button
                      type="submit"
                      className="h-10 px-4 rounded-xl bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer flex items-center gap-1"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <MediaPreviewModal
        asset={previewAsset}
        lang={lang}
        onClose={() => setPreviewAsset(null)}
      />

      {editingFile && (
        <MediaEditorModal
          file={editingFile}
          lang={lang}
          onClose={() => setEditingFile(null)}
          onSave={(edited) => {
            setFile(edited);
            setEditingFile(null);
          }}
        />
      )}
    </div>
  );
};
