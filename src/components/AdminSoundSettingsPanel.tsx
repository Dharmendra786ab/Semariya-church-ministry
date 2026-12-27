import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  Lock,
  MessageSquare,
  Music2,
  PhoneCall,
  Play,
  RotateCcw,
  Save,
  Siren,
  Square,
  Users,
} from 'lucide-react';
import {
  CALL_RINGTONE_LIBRARY,
  DEFAULT_GLOBAL_SOUND_SELECTION,
  MESSAGE_TONE_LIBRARY,
  NOTIFICATION_TONE_LIBRARY,
  previewSoundPreset,
  REMINDER_TONE_LIBRARY,
  type GlobalSoundSelection,
  type SoundPreset,
} from '../lib/soundAlerts';
import {
  saveGlobalSoundSettings,
  subscribeGlobalSoundSettings,
  type GlobalSoundSettings,
} from '../lib/globalSoundConfig';
import { formatDate, formatTime } from '../lib/utils';

interface AdminSoundSettingsPanelProps {
  lang: 'hi' | 'en';
  adminUid: string;
  adminName: string;
  isSuperAdmin: boolean;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

type SoundKind = 'call' | 'notification' | 'reminder' | 'message';

export const AdminSoundSettingsPanel: React.FC<AdminSoundSettingsPanelProps> = ({
  lang,
  adminUid,
  adminName,
  isSuperAdmin,
  notify,
}) => {
  const [applied, setApplied] = useState<GlobalSoundSettings>({
    ...DEFAULT_GLOBAL_SOUND_SELECTION,
    updatedAt: '',
  });
  const [draft, setDraft] = useState<GlobalSoundSelection>({ ...DEFAULT_GLOBAL_SOUND_SELECTION });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const stopPreviewRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const unsub = subscribeGlobalSoundSettings((settings) => {
      setApplied(settings);
      setDraft((prev) =>
        dirty
          ? prev
          : {
              callRingtoneId: settings.callRingtoneId,
              notificationToneId: settings.notificationToneId,
              reminderToneId: settings.reminderToneId,
              messageToneId: settings.messageToneId,
            },
      );
    });
    return () => {
      unsub();
      stopPreviewRef.current?.();
      stopPreviewRef.current = null;
    };
  }, [dirty]);

  const stopPreview = () => {
    stopPreviewRef.current?.();
    stopPreviewRef.current = null;
    setPlayingKey(null);
  };

  const handlePreview = (kind: SoundKind, presetId: string) => {
    const key = `${kind}:${presetId}`;
    if (playingKey === key) {
      stopPreview();
      return;
    }
    stopPreview();
    setPlayingKey(key);
    const stop = previewSoundPreset(kind, presetId);
    stopPreviewRef.current = stop;
    const presetList =
      kind === 'call'
        ? CALL_RINGTONE_LIBRARY
        : kind === 'notification'
          ? NOTIFICATION_TONE_LIBRARY
          : kind === 'reminder'
            ? REMINDER_TONE_LIBRARY
            : MESSAGE_TONE_LIBRARY;
    const preset = presetList.find((p) => p.id === presetId);
    const autoClearMs = kind === 'call' ? 4300 : Math.ceil((preset?.durationSec || 1) * 1000) + 450;
    window.setTimeout(() => {
      setPlayingKey((cur) => (cur === key ? null : cur));
    }, autoClearMs);
  };

  const selectTone = (kind: SoundKind, presetId: string) => {
    if (!isSuperAdmin) return;
    setDirty(true);
    setDraft((prev) => ({
      ...prev,
      ...(kind === 'call' ? { callRingtoneId: presetId } : {}),
      ...(kind === 'notification' ? { notificationToneId: presetId } : {}),
      ...(kind === 'reminder' ? { reminderToneId: presetId } : {}),
      ...(kind === 'message' ? { messageToneId: presetId } : {}),
    }));
  };

  const handleApplyAll = async (nextSelection: GlobalSoundSelection = draft) => {
    if (!isSuperAdmin) {
      notify(
        lang === 'hi'
          ? 'केवल सुपर एडमिन ही रिंगटोन और अलर्ट साउंड लागू कर सकते हैं।'
          : 'Only Super Admin can apply global ringtones and alert sounds.',
        'error',
      );
      return;
    }
    if (saving || !adminUid) return;
    setSaving(true);
    try {
      const saved = await saveGlobalSoundSettings(nextSelection, adminUid, adminName);
      setApplied(saved);
      setDraft({
        callRingtoneId: saved.callRingtoneId,
        notificationToneId: saved.notificationToneId,
        reminderToneId: saved.reminderToneId,
        messageToneId: saved.messageToneId,
      });
      setDirty(false);
      notify(
        lang === 'hi'
          ? 'सभी यूज़र्स के लिए यही रिंगटोन और टोन लागू कर दी गई!'
          : 'Applied selected ringtones and tones for all users!',
        'success',
      );
    } catch (err) {
      console.error('Save global sound settings error:', err);
      notify(
        lang === 'hi'
          ? 'रिंगटोन सेव नहीं हो सकी। कृपया सुपर एडमिन खाते से दोबारा कोशिश करें।'
          : 'Could not save global sound settings. Please retry as Super Admin.',
        'error',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = () => {
    if (!isSuperAdmin) return;
    setDraft({ ...DEFAULT_GLOBAL_SOUND_SELECTION });
    setDirty(true);
  };

  const renderSection = (params: {
    kind: SoundKind;
    icon: React.ReactNode;
    titleHi: string;
    titleEn: string;
    subtitleHi: string;
    subtitleEn: string;
    presets: SoundPreset[];
    selectedId: string;
    appliedId: string;
    accentClass: string;
  }) => (
    <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 space-y-4">
      <div className="flex items-start gap-3">
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${params.accentClass}`}>
          {params.icon}
        </div>
        <div>
          <h3 className="text-sm font-bold text-[#181B20] dark:text-white">
            {lang === 'hi' ? params.titleHi : params.titleEn}
          </h3>
          <p className="text-xs text-[#5B6270] dark:text-slate-400 mt-0.5">
            {lang === 'hi' ? params.subtitleHi : params.subtitleEn}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {params.presets.map((preset) => {
          const isSelected = params.selectedId === preset.id;
          const isApplied = params.appliedId === preset.id;
          const isPlaying = playingKey === `${params.kind}:${preset.id}`;

          return (
            <div
              key={preset.id}
              onClick={() => selectTone(params.kind, preset.id)}
              className={`rounded-xl border p-3.5 transition-all flex flex-col justify-between gap-3 ${
                isSuperAdmin ? 'cursor-pointer' : 'cursor-default'
              } ${
                isSelected
                  ? 'border-[#1E3A5F] dark:border-[#C59D5F] bg-[#EEF4FB]/70 dark:bg-[#1E2A38]/80 shadow-xs'
                  : 'border-[#E7E1D7] dark:border-[#2A2E35] bg-[#FAF9F6] dark:bg-[#13161A] hover:border-[#C59D5F]/60'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold text-[#181B20] dark:text-white">
                      {lang === 'hi' ? preset.labelHi : preset.labelEn}
                    </span>
                    {isApplied && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 text-[10px] font-semibold">
                        <Check className="w-2.5 h-2.5" />
                        {lang === 'hi' ? 'लागू' : 'Active'}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#5B6270] dark:text-slate-400 mt-1 leading-snug">
                    {lang === 'hi' ? preset.descHi : preset.descEn}
                  </p>
                </div>
                <span
                  className={`w-4 h-4 rounded-full border-2 shrink-0 mt-0.5 flex items-center justify-center ${
                    isSelected
                      ? 'border-[#1E3A5F] dark:border-[#C59D5F] bg-[#1E3A5F] dark:bg-[#C59D5F]'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-white dark:bg-[#121417]" />}
                </span>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handlePreview(params.kind, preset.id);
                }}
                className={`w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                  isPlaying
                    ? 'bg-red-600 text-white hover:bg-red-700'
                    : 'bg-white dark:bg-[#1D2228] border border-[#D9D3C7] dark:border-[#323841] text-[#1E3A5F] dark:text-[#E5CFA3] hover:bg-[#EEF4FB] dark:hover:bg-[#252D37]'
                }`}
              >
                {isPlaying ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                {isPlaying
                  ? lang === 'hi' ? 'रोकें' : 'Stop'
                  : lang === 'hi' ? 'सुनें' : 'Play'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#1E3A5F] text-[#E5CFA3] flex items-center justify-center shrink-0">
            <Music2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#181B20] dark:text-white flex items-center gap-2 flex-wrap">
              {lang === 'hi' ? 'ग्लोबल रिंगटोन और टोन कंट्रोल' : 'Global Ringtones & Tones'}
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                <Users className="w-3 h-3" />
                {lang === 'hi' ? 'सभी यूज़र्स के लिए' : 'For All Users'}
              </span>
            </h2>
            <p className="text-xs text-[#5B6270] dark:text-slate-400 mt-1 max-w-2xl leading-relaxed">
              {lang === 'hi'
                ? 'यहाँ से कोई भी रिंगटोन और टोन सुनकर चुनें, फिर "सभी यूज़र्स के लिए लागू करें" दबाएं — तुरंत सभी सदस्यों के ऐप में वही आवाज़ बजने लगेगी।'
                : 'Preview and select any ringtone or tone below, then click Apply to All Users — every member’s app switches to the selected sounds immediately.'}
            </p>
            {applied.updatedAt && (
              <p className="text-[11px] text-[#78808E] mt-1.5">
                {lang === 'hi'
                  ? `आख़िरी बदलाव: ${applied.updatedByName || 'Admin'} · ${formatDate(applied.updatedAt)} ${formatTime(applied.updatedAt)}`
                  : `Last applied by ${applied.updatedByName || 'Admin'} · ${formatDate(applied.updatedAt)} ${formatTime(applied.updatedAt)}`}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isSuperAdmin ? (
            <>
              <button
                type="button"
                onClick={handleResetDefaults}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium text-[#5B6270] dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#23272F] cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {lang === 'hi' ? 'डिफ़ॉल्ट' : 'Defaults'}
              </button>
              <button
                type="button"
                onClick={() => void handleApplyAll(draft)}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-bold cursor-pointer shadow-xs disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {saving
                  ? lang === 'hi' ? 'लागू हो रहा...' : 'Applying...'
                  : lang === 'hi' ? 'सभी यूज़र्स के लिए लागू करें' : 'Apply to All Users'}
              </button>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs font-semibold">
              <Lock className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'केवल सुपर एडमिन कंट्रोल' : 'Super Admin Only'}
            </span>
          )}
        </div>
      </div>

      {!isSuperAdmin && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <Lock className="w-4 h-4 shrink-0" />
          <span>
            {lang === 'hi'
              ? 'केवल सुपर एडमिन ही सभी यूज़र्स के लिए रिंगटोन और अलर्ट साउंड बदल व लागू कर सकते हैं। आप केवल "सुनें" से प्रीव्यू कर सकते हैं।'
              : 'Only the Super Admin can change and apply global ringtones and alert sounds. You can preview them using Play.'}
          </span>
        </div>
      )}

      {isSuperAdmin && dirty && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/35 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2 flex-wrap">
          <span>
            {lang === 'hi'
              ? 'आपने नई रिंगटोन/टोन चुनी है — सभी यूज़र्स पर लागू करने के लिए "सभी यूज़र्स के लिए लागू करें" दबाएं।'
              : 'You have unsaved changes — click Apply to All Users to push them live to everyone.'}
          </span>
        </div>
      )}

      {renderSection({
        kind: 'call',
        icon: <PhoneCall className="w-5 h-5" />,
        titleHi: 'इनकमिंग कॉल रिंगटोन (लगातार बजने वाली)',
        titleEn: 'Incoming Call Ringtone (Continuous Loop)',
        subtitleHi: 'कॉल आने पर फोन उठने, कटने या समय खत्म होने तक लगातार यही रिंगटोन बजेगी।',
        subtitleEn: 'Loops continuously until answered, declined, or timed out.',
        presets: CALL_RINGTONE_LIBRARY,
        selectedId: draft.callRingtoneId,
        appliedId: applied.callRingtoneId,
        accentClass: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300',
      })}

      {renderSection({
        kind: 'notification',
        icon: <Bell className="w-5 h-5" />,
        titleHi: 'नोटिफिकेशन अलर्ट और प्रार्थना निवेदन टोन',
        titleEn: 'Notification Alert & Prayer Request Tone',
        subtitleHi: 'नया नोटिस, घोषणा या प्रार्थना निवेदन आने पर यही टोन बजेगी।',
        subtitleEn: 'Plays when new announcements or prayer requests arrive.',
        presets: NOTIFICATION_TONE_LIBRARY,
        selectedId: draft.notificationToneId,
        appliedId: applied.notificationToneId,
        accentClass: 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300',
      })}

      {renderSection({
        kind: 'reminder',
        icon: <Siren className="w-5 h-5" />,
        titleHi: 'आपातकालीन प्रार्थना 30-सेकंड रिमाइंडर टोन',
        titleEn: 'Emergency Prayer 30s Reminder Tone',
        subtitleHi: 'हर 30 सेकंड के इमरजेंसी रिमाइंडर पर सभी सदस्यों को यही टोन सुनाई देगी।',
        subtitleEn: 'Plays on every 30-second repeating emergency prayer alert.',
        presets: REMINDER_TONE_LIBRARY,
        selectedId: draft.reminderToneId,
        appliedId: applied.reminderToneId,
        accentClass: 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300',
      })}

      {renderSection({
        kind: 'message',
        icon: <MessageSquare className="w-5 h-5" />,
        titleHi: 'चैट संदेश और मित्र अनुरोध टोन',
        titleEn: 'Chat Message & Mitra Request Tone',
        subtitleHi: 'नया मैसेज या मित्र अनुरोध मिलने पर यही टोन बजेगी।',
        subtitleEn: 'Plays for incoming chat messages and friend requests.',
        presets: MESSAGE_TONE_LIBRARY,
        selectedId: draft.messageToneId,
        appliedId: applied.messageToneId,
        accentClass: 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
      })}

      <p className="text-[11px] text-[#78808E] px-1 leading-relaxed">
        {lang === 'hi'
          ? 'नोट: ऐप खुलते/चलते समय सभी कॉल, मैसेज, प्रार्थना और रिमाइंडर में तुरंत यही रिंगटोन व टोन बजेगी। फोन लॉक होने पर OS वेब-पुश अलर्ट आपके मोबाइल की सिस्टम नोटिफिकेशन आवाज़ का उपयोग करता है।'
          : 'Note: In-app calls, messages, prayers, and reminders immediately play these exact admin-selected sounds for all users. When the app is closed, OS lock-screen Web Push alerts also follow your device system notification sound settings.'}
      </p>
    </div>
  );
};
