import React, { useEffect, useState } from 'react';
import { Bell, ChevronDown, Play, RotateCcw, Smartphone, Volume2, VolumeX, Vibrate } from 'lucide-react';
import {
  formatChannelSubtitle,
  getDefaultNotificationChannels,
  loadNotificationChannels,
  NOTIFICATION_CHANNELS,
  saveNotificationChannels,
  syncNotificationChannelsToSW,
  type NotificationChannelId,
  type NotificationChannelPref,
  type NotificationChannelPrefs,
} from '../lib/notificationChannels';
import {
  playMessageRingtone,
  playNotificationBell,
  playReminderSplashTone,
  startIncomingCallRingtone,
  DEFAULT_GLOBAL_SOUND_SELECTION,
  type GlobalSoundSelection,
} from '../lib/soundAlerts';
import { getSoundPresetLabel, subscribeGlobalSoundSettings } from '../lib/globalSoundConfig';

interface NotificationChannelsPanelProps {
  lang: 'hi' | 'en';
}

export const NotificationChannelsPanel: React.FC<NotificationChannelsPanelProps> = ({ lang }) => {
  const [prefs, setPrefs] = useState<NotificationChannelPrefs>(() => loadNotificationChannels());
  const [expandedId, setExpandedId] = useState<NotificationChannelId | null>(null);
  const [globalSounds, setGlobalSounds] = useState<GlobalSoundSelection>({ ...DEFAULT_GLOBAL_SOUND_SELECTION });

  useEffect(() => {
    void syncNotificationChannelsToSW(prefs);
  }, [prefs]);

  useEffect(() => {
    return subscribeGlobalSoundSettings((s) => {
      setGlobalSounds({
        callRingtoneId: s.callRingtoneId,
        notificationToneId: s.notificationToneId,
        reminderToneId: s.reminderToneId,
        messageToneId: s.messageToneId,
      });
    });
  }, []);

  const getToneLabelForChannel = (id: NotificationChannelId): string => {
    if (id === 'calls') return getSoundPresetLabel('call', globalSounds.callRingtoneId, lang);
    if (id === 'emergency' || id === 'reminders') return getSoundPresetLabel('reminder', globalSounds.reminderToneId, lang);
    if (id === 'messages' || id === 'fellowship') return getSoundPresetLabel('message', globalSounds.messageToneId, lang);
    return getSoundPresetLabel('notification', globalSounds.notificationToneId, lang);
  };

  const updateChannel = (id: NotificationChannelId, patch: Partial<NotificationChannelPref>) => {
    setPrefs((prev) => {
      const next: NotificationChannelPrefs = {
        ...prev,
        [id]: { ...prev[id], ...patch },
      };
      saveNotificationChannels(next);
      return next;
    });
  };

  const resetDefaults = () => {
    const defaults = getDefaultNotificationChannels();
    setPrefs(defaults);
    saveNotificationChannels(defaults);
  };

  const previewChannelTone = (id: NotificationChannelId) => {
    if (id === 'calls') {
      const stop = startIncomingCallRingtone(undefined, { sound: true, vibrate: prefs.calls.vibrate });
      window.setTimeout(() => stop(), 4200);
      return;
    }
    if (id === 'emergency' || id === 'reminders') {
      playReminderSplashTone();
      return;
    }
    if (id === 'messages' || id === 'fellowship') {
      playMessageRingtone();
      return;
    }
    playNotificationBell();
  };

  const primaryChannels = NOTIFICATION_CHANNELS.filter((c) => c.group === 'primary');
  const otherChannels = NOTIFICATION_CHANNELS.filter((c) => c.group === 'other');

  const renderRow = (ch: (typeof NOTIFICATION_CHANNELS)[number], isLast: boolean) => {
    const pref = prefs[ch.id];
    const isExpanded = expandedId === ch.id;
    const isSilent = pref.enabled && !pref.banner && !pref.ringtone && !pref.vibrate;

    return (
      <div
        key={ch.id}
        className={`min-w-0 max-w-full ${!isLast ? 'border-b border-[#EFECE6] dark:border-[#262B32]' : ''}`}
      >
        <div className="py-3.5 flex items-center justify-between gap-2.5 sm:gap-3 min-w-0 max-w-full">
          <button
            type="button"
            onClick={() => setExpandedId(isExpanded ? null : ch.id)}
            className="flex-1 min-w-0 max-w-full text-left cursor-pointer group"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-sm font-medium text-[#181B20] dark:text-white group-hover:text-[#1E3A5F] dark:group-hover:text-[#E5CFA3] transition-colors break-words min-w-0">
                {lang === 'hi' ? ch.titleHi : ch.titleEn}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#78808E] shrink-0 transition-transform ${
                  isExpanded ? 'rotate-180' : ''
                }`}
              />
            </div>
            <div className="text-xs text-[#78808E] dark:text-slate-400 mt-0.5 leading-snug break-words">
              {formatChannelSubtitle(pref, lang)}
            </div>
          </button>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span className="h-6 w-px bg-[#E5E0D7] dark:bg-[#2F353D]" aria-hidden="true" />
            <button
              type="button"
              role="switch"
              aria-checked={pref.enabled}
              aria-label={lang === 'hi' ? ch.titleHi : ch.titleEn}
              onClick={() => updateChannel(ch.id, { enabled: !pref.enabled })}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${
                pref.enabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  pref.enabled ? 'translate-x-[22px]' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>

        {isExpanded && (
          <div className="pb-3.5 flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            <button
              type="button"
              disabled={!pref.enabled}
              onClick={() => updateChannel(ch.id, { banner: !pref.banner })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer disabled:opacity-40 transition-colors ${
                pref.banner && pref.enabled
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300'
                  : 'bg-[#F8F9FA] dark:bg-[#121417] border-[#E5E0D7] dark:border-[#2E343C] text-[#5B6270] dark:text-slate-400'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5 shrink-0" />
              {lang === 'hi' ? 'बैनर / पॉप-अप' : 'Banner'}
            </button>

            <button
              type="button"
              disabled={!pref.enabled}
              onClick={() => updateChannel(ch.id, { ringtone: !pref.ringtone })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer disabled:opacity-40 transition-colors ${
                pref.ringtone && pref.enabled
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300'
                  : 'bg-[#F8F9FA] dark:bg-[#121417] border-[#E5E0D7] dark:border-[#2E343C] text-[#5B6270] dark:text-slate-400'
              }`}
            >
              {pref.ringtone ? <Volume2 className="w-3.5 h-3.5 shrink-0" /> : <VolumeX className="w-3.5 h-3.5 shrink-0" />}
              {lang === 'hi' ? 'रिंगटोन / आवाज़' : 'Ringtone'}
            </button>

            <button
              type="button"
              disabled={!pref.enabled}
              onClick={() => updateChannel(ch.id, { vibrate: !pref.vibrate })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer disabled:opacity-40 transition-colors ${
                pref.vibrate && pref.enabled
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300'
                  : 'bg-[#F8F9FA] dark:bg-[#121417] border-[#E5E0D7] dark:border-[#2E343C] text-[#5B6270] dark:text-slate-400'
              }`}
            >
              <Vibrate className="w-3.5 h-3.5 shrink-0" />
              {lang === 'hi' ? 'वाइब्रेट' : 'Vibrate'}
            </button>

            <button
              type="button"
              disabled={!pref.enabled}
              onClick={() =>
                updateChannel(ch.id, {
                  banner: isSilent,
                  ringtone: isSilent,
                  vibrate: isSilent,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium border border-[#E5E0D7] dark:border-[#2E343C] bg-white dark:bg-[#1C2026] text-[#5B6270] dark:text-slate-300 cursor-pointer disabled:opacity-40"
            >
              <Bell className="w-3.5 h-3.5 shrink-0" />
              {isSilent
                ? lang === 'hi'
                  ? 'साउंड चालू करें'
                  : 'Make Audible'
                : lang === 'hi'
                  ? 'साइलेंट करें'
                  : 'Set Silent'}
            </button>

            <button
              type="button"
              onClick={() => previewChannelTone(ch.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold border border-[#1E3A5F]/30 dark:border-[#C59D5F]/40 bg-[#EEF4FB] dark:bg-[#1A2430] text-[#1E3A5F] dark:text-[#E5CFA3] cursor-pointer max-w-full whitespace-normal text-left"
            >
              <Play className="w-3 h-3 shrink-0" />
              <span className="break-words">
                {lang === 'hi'
                  ? `टोन सुनें: ${getToneLabelForChannel(ch.id)}`
                  : `Preview: ${getToneLabelForChannel(ch.id)}`}
              </span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="pt-4 border-t border-[#EFECE6] dark:border-[#262B32] space-y-2 w-full max-w-full min-w-0">
      <div className="flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2 min-w-0">
        <div className="min-w-0 flex-1">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#181B20] dark:text-white break-words">
            {lang === 'hi' ? 'नोटिफिकेशन चैनल (WhatsApp जैसा कंट्रोल)' : 'Notification Channels'}
          </h3>
          <p className="text-[11px] text-[#78808E] mt-0.5 break-words">
            {lang === 'hi'
              ? 'किसी भी चैनल को टैप करके Banner, Ringtone, Vibrate या Silent बदलें।'
              : 'Tap any row to customize Banner, Ringtone, Vibrate, or Silent mode.'}
          </p>
        </div>
        <button
          type="button"
          onClick={resetDefaults}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-[#5B6270] dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252B33] cursor-pointer shrink-0"
        >
          <RotateCcw className="w-3 h-3" />
          {lang === 'hi' ? 'रीसेट' : 'Reset'}
        </button>
      </div>

      <div className="pt-1 min-w-0 max-w-full">
        {primaryChannels.map((ch, idx) => renderRow(ch, idx === primaryChannels.length - 1))}
      </div>

      <div className="pt-3 pb-1 text-[11px] font-semibold uppercase tracking-widest text-[#78808E]">
        {lang === 'hi' ? 'OTHER / अन्य अलर्ट' : 'OTHER'}
      </div>

      <div className="min-w-0 max-w-full">
        {otherChannels.map((ch, idx) => renderRow(ch, idx === otherChannels.length - 1))}
      </div>
    </div>
  );
};
