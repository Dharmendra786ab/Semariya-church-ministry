// Web Audio API + synthesized PCM WAV HTMLAudioElement tone library:
// - Selectable loud continuous incoming call ringtones (loops seamlessly until answered/declined/timed out)
// - Selectable sparkling "splash", bell, flute, water-drop notification alert tones
// - Selectable unmistakable emergency prayer reminder tones
// - Selectable crisp chat message & Mitra request tones
// Supports live runtime switching via applyActiveSoundSelection() so Admin choices play on ALL users instantly.
// Zero external MP3 asset dependencies; works offline on every phone and desktop browser.

export interface ToneSpec {
  freq: number;
  freqEnd?: number;
  start: number;
  duration: number;
  volume: number;
  attackSec?: number;
  decayPower?: number;
  type?: OscillatorType;
}

export interface SoundPreset {
  id: string;
  labelHi: string;
  labelEn: string;
  descHi: string;
  descEn: string;
  durationSec: number;
  tones: ToneSpec[];
}

export interface GlobalSoundSelection {
  callRingtoneId: string;
  notificationToneId: string;
  reminderToneId: string;
  messageToneId: string;
}

export const DEFAULT_GLOBAL_SOUND_SELECTION: GlobalSoundSelection = {
  callRingtoneId: 'classic_bell',
  notificationToneId: 'liquid_splash',
  reminderToneId: 'double_splash',
  messageToneId: 'splash_pop',
};

// ---------------- 1. INCOMING CALL RINGTONES (Continuous Loops) ----------------
export const CALL_RINGTONE_LIBRARY: SoundPreset[] = [
  {
    id: 'classic_bell',
    labelHi: 'क्लासिक घंटी',
    labelEn: 'Classic Ring',
    descHi: 'तेज़, लगातार बजने वाली आधुनिक फोन रिंगटोन',
    descEn: 'Loud, continuous modern dual-burst phone ringtone',
    durationSec: 1.95,
    tones: [
      { freq: 880.0, start: 0.0, duration: 0.14, volume: 0.50, type: 'triangle', decayPower: 1.15 },
      { freq: 1108.73, start: 0.0, duration: 0.14, volume: 0.34, type: 'sine', decayPower: 1.15 },
      { freq: 1318.51, start: 0.11, duration: 0.16, volume: 0.50, type: 'triangle', decayPower: 1.15 },
      { freq: 1760.0, start: 0.22, duration: 0.24, volume: 0.44, type: 'sine', decayPower: 1.2 },
      { freq: 1318.51, start: 0.22, duration: 0.24, volume: 0.26, type: 'triangle', decayPower: 1.2 },
      { freq: 1108.73, start: 0.42, duration: 0.14, volume: 0.42, type: 'triangle', decayPower: 1.2 },
      { freq: 880.0, start: 0.52, duration: 0.18, volume: 0.46, type: 'triangle', decayPower: 1.2 },
      { freq: 1318.51, start: 0.64, duration: 0.28, volume: 0.48, type: 'sine', decayPower: 1.25 },
      { freq: 880.0, start: 0.98, duration: 0.14, volume: 0.50, type: 'triangle', decayPower: 1.15 },
      { freq: 1108.73, start: 0.98, duration: 0.14, volume: 0.34, type: 'sine', decayPower: 1.15 },
      { freq: 1318.51, start: 1.09, duration: 0.16, volume: 0.50, type: 'triangle', decayPower: 1.15 },
      { freq: 1760.0, start: 1.20, duration: 0.28, volume: 0.46, type: 'sine', decayPower: 1.2 },
      { freq: 1318.51, start: 1.20, duration: 0.28, volume: 0.28, type: 'triangle', decayPower: 1.2 },
      { freq: 1479.98, start: 1.44, duration: 0.16, volume: 0.40, type: 'sine', decayPower: 1.2 },
      { freq: 1318.51, start: 1.56, duration: 0.30, volume: 0.46, type: 'sine', decayPower: 1.3 },
      { freq: 659.25, start: 1.56, duration: 0.30, volume: 0.24, type: 'triangle', decayPower: 1.3 },
    ],
  },
  {
    id: 'church_chime',
    labelHi: 'चर्च घंटा',
    labelEn: 'Church Bells',
    descHi: 'मधुर गिरजाघर घंटे की लगातार धुन',
    descEn: 'Warm resonant chapel bell melody loop',
    durationSec: 2.2,
    tones: [
      { freq: 659.25, start: 0.0, duration: 0.52, volume: 0.48, type: 'sine', decayPower: 1.45 },
      { freq: 1318.51, start: 0.0, duration: 0.38, volume: 0.22, type: 'triangle', decayPower: 1.8 },
      { freq: 523.25, start: 0.48, duration: 0.52, volume: 0.46, type: 'sine', decayPower: 1.45 },
      { freq: 1046.5, start: 0.48, duration: 0.36, volume: 0.20, type: 'triangle', decayPower: 1.8 },
      { freq: 587.33, start: 0.96, duration: 0.52, volume: 0.46, type: 'sine', decayPower: 1.45 },
      { freq: 1174.66, start: 0.96, duration: 0.38, volume: 0.22, type: 'triangle', decayPower: 1.8 },
      { freq: 783.99, start: 1.44, duration: 0.72, volume: 0.50, type: 'sine', decayPower: 1.35 },
      { freq: 1567.98, start: 1.44, duration: 0.52, volume: 0.24, type: 'triangle', decayPower: 1.75 },
    ],
  },
  {
    id: 'royal_marimba',
    labelHi: 'रॉयल मरिम्बा',
    labelEn: 'Royal Marimba',
    descHi: 'लोकप्रिय रिदमिक मरिम्बा रिंगटोन लूप',
    descEn: 'Cheerful rhythmic wooden-marimba ringing loop',
    durationSec: 1.8,
    tones: [
      { freq: 523.25, start: 0.0, duration: 0.14, volume: 0.48, type: 'triangle', decayPower: 1.6 },
      { freq: 659.25, start: 0.14, duration: 0.14, volume: 0.48, type: 'triangle', decayPower: 1.6 },
      { freq: 783.99, start: 0.28, duration: 0.18, volume: 0.50, type: 'triangle', decayPower: 1.5 },
      { freq: 1046.5, start: 0.46, duration: 0.20, volume: 0.48, type: 'sine', decayPower: 1.5 },
      { freq: 783.99, start: 0.66, duration: 0.14, volume: 0.44, type: 'triangle', decayPower: 1.6 },
      { freq: 1046.5, start: 0.80, duration: 0.14, volume: 0.48, type: 'triangle', decayPower: 1.6 },
      { freq: 1174.66, start: 0.94, duration: 0.18, volume: 0.50, type: 'triangle', decayPower: 1.5 },
      { freq: 1318.51, start: 1.12, duration: 0.22, volume: 0.48, type: 'sine', decayPower: 1.5 },
      { freq: 1046.5, start: 1.34, duration: 0.18, volume: 0.44, type: 'triangle', decayPower: 1.6 },
      { freq: 783.99, start: 1.52, duration: 0.24, volume: 0.46, type: 'triangle', decayPower: 1.5 },
    ],
  },
  {
    id: 'crystal_harp',
    labelHi: 'क्रिस्टल हार्प',
    labelEn: 'Crystal Harp',
    descHi: 'चमकीली शांत हार्प आर्पेगियो रिंगटोन',
    descEn: 'Shimmering ascending & descending harp arpeggio',
    durationSec: 2.0,
    tones: [
      { freq: 523.25, start: 0.0, duration: 0.34, volume: 0.42, type: 'sine', decayPower: 1.8 },
      { freq: 659.25, start: 0.14, duration: 0.34, volume: 0.42, type: 'sine', decayPower: 1.8 },
      { freq: 783.99, start: 0.28, duration: 0.34, volume: 0.44, type: 'sine', decayPower: 1.8 },
      { freq: 1046.5, start: 0.42, duration: 0.40, volume: 0.48, type: 'sine', decayPower: 1.6 },
      { freq: 1318.51, start: 0.58, duration: 0.46, volume: 0.46, type: 'sine', decayPower: 1.6 },
      { freq: 1567.98, start: 0.74, duration: 0.52, volume: 0.44, type: 'sine', decayPower: 1.6 },
      { freq: 1318.51, start: 1.05, duration: 0.38, volume: 0.40, type: 'sine', decayPower: 1.8 },
      { freq: 1046.5, start: 1.22, duration: 0.38, volume: 0.42, type: 'sine', decayPower: 1.8 },
      { freq: 783.99, start: 1.40, duration: 0.42, volume: 0.40, type: 'sine', decayPower: 1.8 },
      { freq: 659.25, start: 1.58, duration: 0.40, volume: 0.38, type: 'sine', decayPower: 1.8 },
    ],
  },
  {
    id: 'urgent_pulse',
    labelHi: 'तेज़ अलार्म रिंग',
    labelEn: 'Urgent Pulse',
    descHi: 'शोर में भी साफ़ सुनाई देने वाली तेज़ कॉल रिंग',
    descEn: 'High-energy twin-tone ring that cuts through noise',
    durationSec: 1.4,
    tones: [
      { freq: 987.77, start: 0.0, duration: 0.16, volume: 0.52, type: 'triangle', decayPower: 1.05 },
      { freq: 1318.51, start: 0.0, duration: 0.16, volume: 0.32, type: 'sine', decayPower: 1.05 },
      { freq: 1479.98, start: 0.18, duration: 0.18, volume: 0.52, type: 'triangle', decayPower: 1.05 },
      { freq: 987.77, start: 0.38, duration: 0.16, volume: 0.52, type: 'triangle', decayPower: 1.05 },
      { freq: 1479.98, start: 0.56, duration: 0.22, volume: 0.52, type: 'triangle', decayPower: 1.1 },
      { freq: 1174.66, start: 0.86, duration: 0.16, volume: 0.50, type: 'triangle', decayPower: 1.05 },
      { freq: 1567.98, start: 1.04, duration: 0.30, volume: 0.52, type: 'triangle', decayPower: 1.15 },
    ],
  },
  {
    id: 'soft_melody',
    labelHi: 'मधुर धुन',
    labelEn: 'Gentle Melody',
    descHi: 'सौम्य और शांतिपूर्ण कॉल रिंगटोन',
    descEn: 'Peaceful warm chordal ringtone loop',
    durationSec: 2.1,
    tones: [
      { freq: 440.0, start: 0.0, duration: 0.45, volume: 0.36, type: 'sine', attackSec: 0.03, decayPower: 1.4 },
      { freq: 659.25, start: 0.0, duration: 0.45, volume: 0.30, type: 'sine', attackSec: 0.03, decayPower: 1.4 },
      { freq: 554.37, start: 0.45, duration: 0.45, volume: 0.38, type: 'sine', attackSec: 0.03, decayPower: 1.4 },
      { freq: 880.0, start: 0.45, duration: 0.45, volume: 0.32, type: 'sine', attackSec: 0.03, decayPower: 1.4 },
      { freq: 659.25, start: 0.92, duration: 0.52, volume: 0.40, type: 'sine', attackSec: 0.03, decayPower: 1.35 },
      { freq: 987.77, start: 0.92, duration: 0.52, volume: 0.30, type: 'sine', attackSec: 0.03, decayPower: 1.35 },
      { freq: 554.37, start: 1.48, duration: 0.58, volume: 0.38, type: 'sine', attackSec: 0.03, decayPower: 1.45 },
      { freq: 880.0, start: 1.48, duration: 0.58, volume: 0.30, type: 'sine', attackSec: 0.03, decayPower: 1.45 },
    ],
  },
];

// ---------------- 2. NOTIFICATION ALERT TONES ----------------
export const NOTIFICATION_TONE_LIBRARY: SoundPreset[] = [
  {
    id: 'liquid_splash',
    labelHi: 'लिक्विड स्प्लैश',
    labelEn: 'Liquid Splash',
    descHi: 'चमकदार पानी के छींटे जैसी नोटिफिकेशन टोन',
    descEn: 'Sparkling water-drop splash chime (Default)',
    durationSec: 0.96,
    tones: [
      { freq: 440.0, freqEnd: 980.0, start: 0.0, duration: 0.11, volume: 0.36, type: 'sine', attackSec: 0.005, decayPower: 2.0 },
      { freq: 783.99, start: 0.06, duration: 0.22, volume: 0.34, type: 'sine', attackSec: 0.006, decayPower: 2.2 },
      { freq: 1046.5, start: 0.11, duration: 0.26, volume: 0.38, type: 'sine', attackSec: 0.006, decayPower: 2.1 },
      { freq: 1318.51, start: 0.16, duration: 0.30, volume: 0.40, type: 'sine', attackSec: 0.006, decayPower: 2.0 },
      { freq: 1567.98, start: 0.22, duration: 0.36, volume: 0.42, type: 'sine', attackSec: 0.006, decayPower: 1.9 },
      { freq: 2093.0, start: 0.28, duration: 0.46, volume: 0.30, type: 'sine', attackSec: 0.005, decayPower: 2.1 },
      { freq: 1567.98, freqEnd: 1720.0, start: 0.44, duration: 0.22, volume: 0.20, type: 'sine', attackSec: 0.005, decayPower: 2.4 },
      { freq: 2093.0, start: 0.56, duration: 0.32, volume: 0.16, type: 'sine', attackSec: 0.005, decayPower: 2.6 },
    ],
  },
  {
    id: 'heavenly_chime',
    labelHi: 'स्वर्गीय झंकार',
    labelEn: 'Heavenly Chime',
    descHi: 'साफ़ और शांत बेल ट्रायड झंकार',
    descEn: 'Airy sacred bell triad with soft shimmer',
    durationSec: 1.05,
    tones: [
      { freq: 523.25, start: 0.0, duration: 0.55, volume: 0.38, type: 'sine', attackSec: 0.01, decayPower: 1.8 },
      { freq: 659.25, start: 0.12, duration: 0.55, volume: 0.38, type: 'sine', attackSec: 0.01, decayPower: 1.8 },
      { freq: 783.99, start: 0.24, duration: 0.62, volume: 0.40, type: 'sine', attackSec: 0.01, decayPower: 1.7 },
      { freq: 1046.5, start: 0.36, duration: 0.66, volume: 0.42, type: 'sine', attackSec: 0.01, decayPower: 1.7 },
      { freq: 1567.98, start: 0.48, duration: 0.54, volume: 0.24, type: 'triangle', attackSec: 0.01, decayPower: 2.2 },
    ],
  },
  {
    id: 'water_drop',
    labelHi: 'पानी की बूँद',
    labelEn: 'Water Drop',
    descHi: 'ताज़गी भरी दोहरी वॉटर ड्रॉप ध्वनि',
    descEn: 'Crisp echoing double water droplet pop',
    durationSec: 0.72,
    tones: [
      { freq: 480.0, freqEnd: 1320.0, start: 0.0, duration: 0.12, volume: 0.44, type: 'sine', attackSec: 0.004, decayPower: 2.0 },
      { freq: 1320.0, start: 0.08, duration: 0.18, volume: 0.28, type: 'sine', attackSec: 0.004, decayPower: 2.4 },
      { freq: 620.0, freqEnd: 1620.0, start: 0.26, duration: 0.14, volume: 0.42, type: 'sine', attackSec: 0.004, decayPower: 2.0 },
      { freq: 1620.0, start: 0.35, duration: 0.34, volume: 0.26, type: 'sine', attackSec: 0.004, decayPower: 2.3 },
    ],
  },
  {
    id: 'golden_bell',
    labelHi: 'सुनहरी घंटी',
    labelEn: 'Golden Bell',
    descHi: 'स्पष्ट क्लासिक पीतल घंटी की डिंग',
    descEn: 'Clear classic brass notification ding',
    durationSec: 0.92,
    tones: [
      { freq: 1046.5, start: 0.0, duration: 0.85, volume: 0.46, type: 'sine', attackSec: 0.004, decayPower: 1.65 },
      { freq: 2093.0, start: 0.0, duration: 0.55, volume: 0.24, type: 'triangle', attackSec: 0.004, decayPower: 2.1 },
      { freq: 3135.96, start: 0.0, duration: 0.26, volume: 0.14, type: 'sine', attackSec: 0.004, decayPower: 2.5 },
    ],
  },
  {
    id: 'bright_ding',
    labelHi: 'ब्राइट डिंग',
    labelEn: 'Bright Ding',
    descHi: 'तेज़ और स्पष्ट 2-नोट आधुनिक अलर्ट',
    descEn: 'Quick crisp modern 2-note chime',
    durationSec: 0.65,
    tones: [
      { freq: 880.0, start: 0.0, duration: 0.24, volume: 0.42, type: 'triangle', attackSec: 0.006, decayPower: 1.9 },
      { freq: 1318.51, start: 0.14, duration: 0.48, volume: 0.46, type: 'sine', attackSec: 0.006, decayPower: 1.8 },
    ],
  },
  {
    id: 'soft_flute',
    labelHi: 'मधुर बांसुरी',
    labelEn: 'Soft Flute',
    descHi: 'कोमल चढ़ती हुई 3-नोट बांसुरी टोन',
    descEn: 'Smooth gentle ascending 3-note tone',
    durationSec: 0.95,
    tones: [
      { freq: 587.33, start: 0.0, duration: 0.28, volume: 0.36, type: 'sine', attackSec: 0.04, decayPower: 1.4 },
      { freq: 783.99, start: 0.22, duration: 0.28, volume: 0.38, type: 'sine', attackSec: 0.04, decayPower: 1.4 },
      { freq: 987.77, start: 0.44, duration: 0.48, volume: 0.40, type: 'sine', attackSec: 0.04, decayPower: 1.5 },
    ],
  },
];

// ---------------- 3. EMERGENCY PRAYER REMINDER TONES ----------------
export const REMINDER_TONE_LIBRARY: SoundPreset[] = [
  {
    id: 'double_splash',
    labelHi: 'डबल स्प्लैश',
    labelEn: 'Double Splash',
    descHi: 'हर 30 सेकंड के लिए दोहरी चमकदार स्प्लैश टोन',
    descEn: 'Double sparkling liquid splash chime (Default)',
    durationSec: 1.44,
    tones: [
      ...NOTIFICATION_TONE_LIBRARY[0].tones,
      { freq: 523.25, freqEnd: 1174.66, start: 0.68, duration: 0.12, volume: 0.38, type: 'sine', attackSec: 0.005, decayPower: 2.0 },
      { freq: 1174.66, start: 0.74, duration: 0.24, volume: 0.36, type: 'sine', attackSec: 0.006, decayPower: 2.0 },
      { freq: 1567.98, start: 0.80, duration: 0.28, volume: 0.40, type: 'sine', attackSec: 0.006, decayPower: 2.0 },
      { freq: 1975.53, start: 0.86, duration: 0.36, volume: 0.40, type: 'sine', attackSec: 0.006, decayPower: 1.9 },
      { freq: 2349.32, start: 0.92, duration: 0.44, volume: 0.28, type: 'sine', attackSec: 0.005, decayPower: 2.1 },
    ],
  },
  {
    id: 'prayer_alarm',
    labelHi: 'प्रार्थना अलार्म',
    labelEn: 'Prayer Alarm',
    descHi: 'आपातकालीन ध्यान खींचने वाला 3-पल्स अलार्म',
    descEn: 'Urgent three-pulse rising prayer chime',
    durationSec: 1.35,
    tones: [
      { freq: 880.0, start: 0.0, duration: 0.20, volume: 0.48, type: 'triangle', attackSec: 0.005, decayPower: 1.3 },
      { freq: 1318.51, start: 0.12, duration: 0.20, volume: 0.48, type: 'sine', attackSec: 0.005, decayPower: 1.3 },
      { freq: 987.77, start: 0.42, duration: 0.20, volume: 0.50, type: 'triangle', attackSec: 0.005, decayPower: 1.3 },
      { freq: 1479.98, start: 0.54, duration: 0.22, volume: 0.50, type: 'sine', attackSec: 0.005, decayPower: 1.3 },
      { freq: 1174.66, start: 0.84, duration: 0.22, volume: 0.52, type: 'triangle', attackSec: 0.005, decayPower: 1.3 },
      { freq: 1760.0, start: 0.96, duration: 0.36, volume: 0.52, type: 'sine', attackSec: 0.005, decayPower: 1.3 },
    ],
  },
  {
    id: 'triple_bell',
    labelHi: 'ट्रिपल घंटी',
    labelEn: 'Triple Bell',
    descHi: 'तीन गूंजती हुई चर्च घंटियाँ',
    descEn: 'Three resonant cathedral bell strikes',
    durationSec: 1.65,
    tones: [
      { freq: 783.99, start: 0.0, duration: 0.52, volume: 0.48, type: 'sine', attackSec: 0.005, decayPower: 1.5 },
      { freq: 1567.98, start: 0.0, duration: 0.36, volume: 0.22, type: 'triangle', attackSec: 0.005, decayPower: 1.9 },
      { freq: 987.77, start: 0.52, duration: 0.52, volume: 0.50, type: 'sine', attackSec: 0.005, decayPower: 1.5 },
      { freq: 1975.53, start: 0.52, duration: 0.36, volume: 0.22, type: 'triangle', attackSec: 0.005, decayPower: 1.9 },
      { freq: 1174.66, start: 1.04, duration: 0.58, volume: 0.52, type: 'sine', attackSec: 0.005, decayPower: 1.45 },
      { freq: 2349.32, start: 1.04, duration: 0.42, volume: 0.24, type: 'triangle', attackSec: 0.005, decayPower: 1.9 },
    ],
  },
  {
    id: 'siren_chime',
    labelHi: 'इमरजेंसी चाइम',
    labelEn: 'Emergency Chime',
    descHi: 'तेज़ हाई-लो इमरजेंसी अलर्ट टोन',
    descEn: 'Attention-grabbing alternating high-low chime',
    durationSec: 1.28,
    tones: [
      { freq: 1046.5, freqEnd: 1567.98, start: 0.0, duration: 0.28, volume: 0.48, type: 'triangle', attackSec: 0.01, decayPower: 1.2 },
      { freq: 1567.98, freqEnd: 1046.5, start: 0.30, duration: 0.28, volume: 0.48, type: 'triangle', attackSec: 0.01, decayPower: 1.2 },
      { freq: 1046.5, freqEnd: 1760.0, start: 0.62, duration: 0.30, volume: 0.50, type: 'triangle', attackSec: 0.01, decayPower: 1.2 },
      { freq: 1760.0, freqEnd: 1174.66, start: 0.94, duration: 0.32, volume: 0.50, type: 'triangle', attackSec: 0.01, decayPower: 1.3 },
    ],
  },
  {
    id: 'bright_echo',
    labelHi: 'ब्राइट इको',
    labelEn: 'Bright Echo',
    descHi: 'तेज़ चमकीली आर्पेगियो रिमाइंडर टोन',
    descEn: 'Shimmering rapid arpeggio echo',
    durationSec: 1.2,
    tones: [
      { freq: 880.0, start: 0.0, duration: 0.20, volume: 0.40, type: 'sine', attackSec: 0.004, decayPower: 2.0 },
      { freq: 1108.73, start: 0.08, duration: 0.22, volume: 0.42, type: 'sine', attackSec: 0.004, decayPower: 2.0 },
      { freq: 1318.51, start: 0.16, duration: 0.24, volume: 0.44, type: 'sine', attackSec: 0.004, decayPower: 2.0 },
      { freq: 1760.0, start: 0.24, duration: 0.36, volume: 0.46, type: 'sine', attackSec: 0.004, decayPower: 1.9 },
      { freq: 1318.51, start: 0.56, duration: 0.22, volume: 0.36, type: 'sine', attackSec: 0.004, decayPower: 2.1 },
      { freq: 1760.0, start: 0.66, duration: 0.24, volume: 0.40, type: 'sine', attackSec: 0.004, decayPower: 2.0 },
      { freq: 2217.46, start: 0.76, duration: 0.40, volume: 0.42, type: 'sine', attackSec: 0.004, decayPower: 2.0 },
    ],
  },
];

// ---------------- 4. CHAT MESSAGE & MITRA REQUEST TONES ----------------
export const MESSAGE_TONE_LIBRARY: SoundPreset[] = [
  {
    id: 'splash_pop',
    labelHi: 'स्प्लैश पॉप',
    labelEn: 'Splash Pop',
    descHi: 'साफ़ और तेज़ स्प्लैश पॉप मैसेज टोन',
    descEn: 'Crisp upward splash-pop (Default)',
    durationSec: 0.62,
    tones: [
      { freq: 620.0, freqEnd: 1180.0, start: 0.0, duration: 0.09, volume: 0.34, type: 'sine', attackSec: 0.005, decayPower: 2.1 },
      { freq: 1108.73, start: 0.06, duration: 0.18, volume: 0.38, type: 'sine', attackSec: 0.005, decayPower: 2.0 },
      { freq: 1318.51, start: 0.13, duration: 0.28, volume: 0.40, type: 'sine', attackSec: 0.005, decayPower: 2.0 },
      { freq: 1760.0, start: 0.20, duration: 0.34, volume: 0.22, type: 'sine', attackSec: 0.005, decayPower: 2.3 },
    ],
  },
  {
    id: 'bubble_pop',
    labelHi: 'बबल पॉप',
    labelEn: 'Bubble Pop',
    descHi: 'मज़ेदार हल्की दोहरी बबल आवाज़',
    descEn: 'Clean playful double bubble sound',
    durationSec: 0.46,
    tones: [
      { freq: 500.0, freqEnd: 1200.0, start: 0.0, duration: 0.09, volume: 0.44, type: 'sine', attackSec: 0.004, decayPower: 2.0 },
      { freq: 720.0, freqEnd: 1680.0, start: 0.14, duration: 0.12, volume: 0.46, type: 'sine', attackSec: 0.004, decayPower: 2.1 },
    ],
  },
  {
    id: 'soft_ping',
    labelHi: 'सॉफ्ट पिंग',
    labelEn: 'Soft Ping',
    descHi: 'हल्की आधुनिक सिंगल क्रिस्टल पिंग',
    descEn: 'Subtle modern single crystal ping',
    durationSec: 0.56,
    tones: [
      { freq: 1174.66, start: 0.0, duration: 0.52, volume: 0.42, type: 'sine', attackSec: 0.005, decayPower: 2.0 },
      { freq: 2349.32, start: 0.0, duration: 0.24, volume: 0.18, type: 'sine', attackSec: 0.005, decayPower: 2.5 },
    ],
  },
  {
    id: 'wood_knock',
    labelHi: 'वुड टॉक',
    labelEn: 'Wood Knock',
    descHi: 'गरम लकड़ी जैसी शॉर्ट मैसेज टॉक',
    descEn: 'Warm wooden percussive message tap',
    durationSec: 0.36,
    tones: [
      { freq: 580.0, freqEnd: 340.0, start: 0.0, duration: 0.07, volume: 0.50, type: 'triangle', attackSec: 0.002, decayPower: 2.6 },
      { freq: 860.0, freqEnd: 520.0, start: 0.11, duration: 0.08, volume: 0.46, type: 'triangle', attackSec: 0.002, decayPower: 2.5 },
    ],
  },
  {
    id: 'harp_pluck',
    labelHi: 'हार्प प्लक',
    labelEn: 'Harp Pluck',
    descHi: 'मधुर ऊपर जाती 2-नोट हार्प टोन',
    descEn: 'Gentle upward two-note pluck',
    durationSec: 0.62,
    tones: [
      { freq: 783.99, start: 0.0, duration: 0.26, volume: 0.40, type: 'sine', attackSec: 0.005, decayPower: 2.0 },
      { freq: 1174.66, start: 0.10, duration: 0.48, volume: 0.42, type: 'sine', attackSec: 0.005, decayPower: 1.9 },
    ],
  },
];

function findPreset(list: SoundPreset[], id: string | undefined): SoundPreset {
  return list.find((p) => p.id === id) || list[0];
}

let activeSelection: GlobalSoundSelection = { ...DEFAULT_GLOBAL_SOUND_SELECTION };

let sharedAudioCtx: AudioContext | null = null;
let unlockBound = false;
let audioUnlocked = false;
let lastNotifRingMs = 0;
let lastMessageRingMs = 0;
let lastReminderSplashMs = 0;

let incomingRingAudio: HTMLAudioElement | null = null;
let incomingRingWavUrl: string | null = null;
let isIncomingRingPlaying = false;
let incomingRingSeq = 0;
let notifRingAudio: HTMLAudioElement | null = null;
let notifRingWavUrl: string | null = null;
let reminderSplashAudio: HTMLAudioElement | null = null;
let reminderSplashWavUrl: string | null = null;
let reminderStopTimer: number | null = null;
let reminderPlaySeq = 0;
const activeReminderNodes = new Set<{ osc: OscillatorNode; gain: GainNode }>();
let messageRingAudio: HTMLAudioElement | null = null;
let messageRingWavUrl: string | null = null;
let pendingQueuedTone: { kind: 'notif' | 'message' | 'reminder'; expiresAt: number } | null = null;

function safeStopElement(el: HTMLAudioElement | null): void {
  if (!el) return;
  try {
    el.pause();
    el.currentTime = 0;
  } catch {
    // ignore
  }
}

/** Immediately stops all active alert audio elements and timers (never affects isolated previews). */
export function stopAllAlertSounds(): void {
  incomingRingSeq += 1;
  isIncomingRingPlaying = false;
  safeStopElement(incomingRingAudio);
  safeStopElement(notifRingAudio);
  safeStopElement(messageRingAudio);
  stopReminderSplashTone();
}

export function getActiveSoundSelection(): GlobalSoundSelection {
  return { ...activeSelection };
}

function revokeUrlSafe(url: string | null): void {
  if (!url) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore
  }
}

/**
 * Updates the active ringtone & tone presets globally for this client session.
 * Called automatically when Admin updates Firestore appConfig/soundSettings via onSnapshot.
 */
export function applyActiveSoundSelection(next: Partial<GlobalSoundSelection>): void {
  const sanitized: GlobalSoundSelection = {
    callRingtoneId: findPreset(CALL_RINGTONE_LIBRARY, next.callRingtoneId ?? activeSelection.callRingtoneId).id,
    notificationToneId: findPreset(NOTIFICATION_TONE_LIBRARY, next.notificationToneId ?? activeSelection.notificationToneId).id,
    reminderToneId: findPreset(REMINDER_TONE_LIBRARY, next.reminderToneId ?? activeSelection.reminderToneId).id,
    messageToneId: findPreset(MESSAGE_TONE_LIBRARY, next.messageToneId ?? activeSelection.messageToneId).id,
  };

  if (sanitized.callRingtoneId !== activeSelection.callRingtoneId) {
    safeStopElement(incomingRingAudio);
    incomingRingAudio = null;
    revokeUrlSafe(incomingRingWavUrl);
    incomingRingWavUrl = null;
  }
  if (sanitized.notificationToneId !== activeSelection.notificationToneId) {
    safeStopElement(notifRingAudio);
    notifRingAudio = null;
    revokeUrlSafe(notifRingWavUrl);
    notifRingWavUrl = null;
  }
  if (sanitized.reminderToneId !== activeSelection.reminderToneId) {
    safeStopElement(reminderSplashAudio);
    reminderSplashAudio = null;
    revokeUrlSafe(reminderSplashWavUrl);
    reminderSplashWavUrl = null;
  }
  if (sanitized.messageToneId !== activeSelection.messageToneId) {
    safeStopElement(messageRingAudio);
    messageRingAudio = null;
    revokeUrlSafe(messageRingWavUrl);
    messageRingWavUrl = null;
  }

  activeSelection = sanitized;
}

function sampleWave(type: OscillatorType, phase: number): number {
  const p = phase - Math.floor(phase);
  if (type === 'triangle') {
    return 1 - 4 * Math.abs(Math.round(p - 0.25) - (p - 0.25));
  }
  return Math.sin(2 * Math.PI * p);
}

function buildWavUrl(tones: ToneSpec[], totalDurationSec: number, sampleRate = 22050): string | null {
  if (typeof window === 'undefined' || typeof Blob === 'undefined' || !URL?.createObjectURL) {
    return null;
  }
  try {
    const numSamples = Math.max(1, Math.ceil(totalDurationSec * sampleRate));
    const dataSize = numSamples * 2;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i += 1) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    const mix = new Float32Array(numSamples);
    for (const tone of tones) {
      const startIdx = Math.max(0, Math.floor(tone.start * sampleRate));
      const len = Math.max(1, Math.floor(tone.duration * sampleRate));
      const endIdx = Math.min(numSamples, startIdx + len);
      const attackSamples = Math.min(len, Math.max(1, Math.floor((tone.attackSec ?? 0.012) * sampleRate)));
      const decayPower = tone.decayPower ?? 1.8;
      const oscType = tone.type || 'sine';
      const hasSweep = typeof tone.freqEnd === 'number' && tone.freqEnd !== tone.freq;
      let phase = 0;
      for (let i = startIdx; i < endIdx; i += 1) {
        const local = i - startIdx;
        const progress = local / Math.max(1, len - 1);
        const instFreq = hasSweep
          ? tone.freq + (tone.freqEnd! - tone.freq) * progress
          : tone.freq;
        phase += instFreq / sampleRate;
        const env =
          local < attackSamples
            ? local / attackSamples
            : Math.pow(Math.max(0, 1 - (local - attackSamples) / Math.max(1, len - attackSamples)), decayPower);
        mix[i] += sampleWave(oscType, phase) * tone.volume * env;
      }
    }

    for (let i = 0; i < numSamples; i += 1) {
      const clamped = Math.max(-0.98, Math.min(0.98, mix[i]));
      view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
    }

    const blob = new Blob([buffer], { type: 'audio/wav' });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

function getIncomingRingAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  const preset = findPreset(CALL_RINGTONE_LIBRARY, activeSelection.callRingtoneId);
  if (!incomingRingWavUrl) {
    incomingRingWavUrl = buildWavUrl(preset.tones, preset.durationSec);
  }
  if (!incomingRingWavUrl) return null;
  if (!incomingRingAudio) {
    incomingRingAudio = new Audio(incomingRingWavUrl);
    incomingRingAudio.loop = true;
    incomingRingAudio.preload = 'auto';
    incomingRingAudio.volume = 1.0;
    incomingRingAudio.setAttribute('playsinline', 'true');
  }
  return incomingRingAudio;
}

function getNotifRingAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  const preset = findPreset(NOTIFICATION_TONE_LIBRARY, activeSelection.notificationToneId);
  if (!notifRingWavUrl) {
    notifRingWavUrl = buildWavUrl(preset.tones, preset.durationSec);
  }
  if (!notifRingWavUrl) return null;
  if (!notifRingAudio) {
    notifRingAudio = new Audio(notifRingWavUrl);
    notifRingAudio.preload = 'auto';
    notifRingAudio.volume = 0.95;
    notifRingAudio.setAttribute('playsinline', 'true');
  }
  return notifRingAudio;
}

function getReminderSplashAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  const preset = findPreset(REMINDER_TONE_LIBRARY, activeSelection.reminderToneId);
  if (!reminderSplashWavUrl) {
    reminderSplashWavUrl = buildWavUrl(preset.tones, preset.durationSec);
  }
  if (!reminderSplashWavUrl) return null;
  if (!reminderSplashAudio) {
    reminderSplashAudio = new Audio(reminderSplashWavUrl);
    reminderSplashAudio.preload = 'auto';
    reminderSplashAudio.volume = 1.0;
    reminderSplashAudio.setAttribute('playsinline', 'true');
  }
  return reminderSplashAudio;
}

function getMessageRingAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  const preset = findPreset(MESSAGE_TONE_LIBRARY, activeSelection.messageToneId);
  if (!messageRingWavUrl) {
    messageRingWavUrl = buildWavUrl(preset.tones, preset.durationSec);
  }
  if (!messageRingWavUrl) return null;
  if (!messageRingAudio) {
    messageRingAudio = new Audio(messageRingWavUrl);
    messageRingAudio.preload = 'auto';
    messageRingAudio.volume = 0.95;
    messageRingAudio.setAttribute('playsinline', 'true');
  }
  return messageRingAudio;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    try {
      sharedAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function unlockSoundNow(): void {
  const ctx = getAudioContext();
  if (ctx) {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (!audioUnlocked) {
      try {
        const buffer = ctx.createBuffer(1, 1, 22050);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(0);
      } catch {
        // ignore silent buffer unlock failure
      }
    }
  }
  // Never call .play() on the looping incomingRingAudio during gesture unlock;
  // pre-warm lightweight one-shot audio elements once so notification/message tones respond with 0ms latency.
  if (!audioUnlocked) {
    try {
      getNotifRingAudio();
      getMessageRingAudio();
      getReminderSplashAudio();
      getIncomingRingAudio();
    } catch {
      // ignore pre-warm errors
    }
  }
  audioUnlocked = true;

  if (pendingQueuedTone) {
    const queued = pendingQueuedTone;
    pendingQueuedTone = null;
    if (queued.expiresAt > Date.now()) {
      if (queued.kind === 'notif') {
        lastNotifRingMs = 0;
        playNotificationBell();
      } else if (queued.kind === 'message') {
        lastMessageRingMs = 0;
        playMessageRingtone();
      } else if (queued.kind === 'reminder') {
        lastReminderSplashMs = 0;
        playReminderSplashTone();
      }
    }
  }
}

export function initSoundUnlock(): () => void {
  if (typeof window === 'undefined' || unlockBound) return () => {};
  unlockBound = true;
  const unlock = () => {
    unlockSoundNow();
  };
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('touchstart', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });
  return () => {
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('touchstart', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    unlockBound = false;
  };
}

function scheduleTone(ctx: AudioContext, tone: ToneSpec, scale = 1) {
  const start = ctx.currentTime + tone.start;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = tone.type || 'sine';
  osc.frequency.setValueAtTime(tone.freq, start);
  if (typeof tone.freqEnd === 'number' && tone.freqEnd !== tone.freq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, tone.freqEnd), start + tone.duration);
  }
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, tone.volume * scale), start + (tone.attackSec ?? 0.012));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + tone.duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + tone.duration + 0.03);
}

function playOneShotTone(
  audioEl: HTMLAudioElement | null,
  tones: ToneSpec[],
  volume: number,
  queueKind?: 'notif' | 'message',
) {
  if (audioEl) {
    try {
      audioEl.pause();
      audioEl.currentTime = 0;
      audioEl.muted = false;
      audioEl.volume = volume;
      const playPromise = audioEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          const ctx = getAudioContext();
          if (!ctx || ctx.state !== 'running') {
            if (queueKind) {
              pendingQueuedTone = { kind: queueKind, expiresAt: Date.now() + 10_000 };
            }
          }
          if (!ctx) return;
          for (const t of tones) scheduleTone(ctx, t, 0.7);
        });
      }
      return;
    } catch {
      // fall through to Web Audio
    }
  }
  const ctx = getAudioContext();
  if (!ctx) {
    if (queueKind) {
      pendingQueuedTone = { kind: queueKind, expiresAt: Date.now() + 10_000 };
    }
    return;
  }
  if (ctx.state !== 'running' && queueKind) {
    pendingQueuedTone = { kind: queueKind, expiresAt: Date.now() + 10_000 };
  }
  try {
    for (const t of tones) scheduleTone(ctx, t, 0.7);
  } catch {
    // ignore audio playback restrictions
  }
}

/** Plays the currently applied notification tone (admin-selected globally). */
export function playNotificationBell(): void {
  const now = Date.now();
  if (now - lastNotifRingMs < 1800) return;
  lastNotifRingMs = now;
  const preset = findPreset(NOTIFICATION_TONE_LIBRARY, activeSelection.notificationToneId);
  playOneShotTone(getNotifRingAudio(), preset.tones, 0.95, 'notif');
}

/** Immediately silences any active 2-second emergency reminder tone. */
export function stopReminderSplashTone(): void {
  reminderPlaySeq += 1;
  if (typeof window !== 'undefined' && reminderStopTimer !== null) {
    window.clearTimeout(reminderStopTimer);
    reminderStopTimer = null;
  }
  safeStopElement(reminderSplashAudio);
  stopActiveNodes(activeReminderNodes);
}

/**
 * Plays the currently applied emergency reminder tone strictly for at most 2 seconds,
 * then silences until the next 30-second cycle.
 */
export function playReminderSplashTone(): void {
  const now = Date.now();
  if (now - lastReminderSplashMs < 1800) return;
  lastReminderSplashMs = now;
  stopReminderSplashTone();
  const playSeq = reminderPlaySeq;

  const preset = findPreset(REMINDER_TONE_LIBRARY, activeSelection.reminderToneId);
  const clampedTones = preset.tones
    .filter((t) => t.start < 1.95)
    .map((t) => ({ ...t, duration: Math.min(t.duration, Math.max(0.05, 1.95 - t.start)) }));
  const audioEl = getReminderSplashAudio();

  const fallbackWebAudio = () => {
    if (playSeq !== reminderPlaySeq) return;
    const ctx = getAudioContext();
    if (!ctx) return;
    try {
      scheduleManagedBurst(ctx, clampedTones, activeReminderNodes);
    } catch {
      // ignore audio playback restrictions
    }
  };

  if (audioEl) {
    try {
      audioEl.loop = false;
      audioEl.pause();
      audioEl.currentTime = 0;
      audioEl.muted = false;
      audioEl.volume = 1.0;
      const playPromise = audioEl.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (playSeq !== reminderPlaySeq) {
              safeStopElement(audioEl);
            }
          })
          .catch(() => {
            fallbackWebAudio();
          });
      }
    } catch {
      fallbackWebAudio();
    }
  } else {
    fallbackWebAudio();
  }

  if (typeof window !== 'undefined') {
    reminderStopTimer = window.setTimeout(() => {
      if (playSeq === reminderPlaySeq) {
        stopReminderSplashTone();
      }
    }, 2000);
  }
}

/** Plays the currently applied message / Mitra request tone (admin-selected globally). */
export function playMessageRingtone(): void {
  const now = Date.now();
  if (now - lastMessageRingMs < 1200) return;
  lastMessageRingMs = now;
  const preset = findPreset(MESSAGE_TONE_LIBRARY, activeSelection.messageToneId);
  playOneShotTone(getMessageRingAudio(), preset.tones, 0.95, 'message');
}

let lastInChatSoftSoundMs = 0;

/**
 * Very soft, slow, low-volume incoming message tick + light vibration used ONLY
 * while the user is actively open inside that exact conversation.
 */
export function playInChatSoftSound(): void {
  const now = Date.now();
  if (now - lastInChatSoftSoundMs < 480) return;
  lastInChatSoftSoundMs = now;

  // Light subtle vibration (WhatsApp-style in-chat bump)
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(32);
    }
  } catch {
    // ignore unsupported vibrate
  }

  // Very gentle, slow, quiet warm pop/chime via Web Audio API
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const start = ctx.currentTime + 0.01;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, start);
    osc.frequency.exponentialRampToValueAtTime(640, start + 0.14);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.045, start + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };
    osc.start(start);
    osc.stop(start + 0.38);
  } catch {
    // ignore audio errors
  }
}

/** Previews any specific tone preset immediately (no cooldown) for the Admin Tone Picker. */
export function previewSoundPreset(
  kind: 'call' | 'notification' | 'reminder' | 'message',
  presetId: string,
): () => void {
  const list =
    kind === 'call'
      ? CALL_RINGTONE_LIBRARY
      : kind === 'notification'
        ? NOTIFICATION_TONE_LIBRARY
        : kind === 'reminder'
          ? REMINDER_TONE_LIBRARY
          : MESSAGE_TONE_LIBRARY;
  const preset = findPreset(list, presetId);
  const url = buildWavUrl(preset.tones, preset.durationSec);
  let stopped = false;
  let el: HTMLAudioElement | null = null;
  let stopTimer: number | null = null;

  if (url && typeof Audio !== 'undefined') {
    el = new Audio(url);
    el.loop = kind === 'call';
    el.volume = 0.95;
    el.setAttribute('playsinline', 'true');
    el.play().catch(() => {
      if (stopped) return;
      const ctx = getAudioContext();
      if (!ctx) return;
      for (const t of preset.tones) scheduleTone(ctx, t, 0.75);
    });
  } else {
    const ctx = getAudioContext();
    if (ctx) {
      for (const t of preset.tones) scheduleTone(ctx, t, 0.75);
    }
  }

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    if (stopTimer !== null) {
      window.clearTimeout(stopTimer);
      stopTimer = null;
    }
    if (el) {
      try {
        el.pause();
        el.currentTime = 0;
      } catch {
        // ignore
      }
      el = null;
    }
    revokeUrlSafe(url);
  };

  const maxMs = kind === 'call' ? 4200 : Math.ceil(preset.durationSec * 1000) + 400;
  stopTimer = window.setTimeout(cleanup, maxMs);
  return cleanup;
}

/** Gentle two-tone call ended / rejected / missed chime. */
export function playCallEndedTone(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    scheduleTone(ctx, { freq: 523.25, start: 0, duration: 0.18, volume: 0.2, type: 'triangle' });
    scheduleTone(ctx, { freq: 392.0, start: 0.18, duration: 0.32, volume: 0.18, type: 'sine' });
  } catch {
    // ignore
  }
}

function scheduleManagedBurst(
  ctx: AudioContext,
  freqs: ToneSpec[],
  activeNodes: Set<{ osc: OscillatorNode; gain: GainNode }>,
) {
  for (const tone of freqs) {
    const start = ctx.currentTime + tone.start;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = tone.type || 'sine';
    osc.frequency.setValueAtTime(tone.freq, start);
    if (typeof tone.freqEnd === 'number' && tone.freqEnd !== tone.freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, tone.freqEnd), start + tone.duration);
    }
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(tone.volume, start + (tone.attackSec ?? 0.012));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + tone.duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    const entry = { osc, gain };
    activeNodes.add(entry);
    osc.onended = () => {
      activeNodes.delete(entry);
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };
    osc.start(start);
    osc.stop(start + tone.duration + 0.04);
  }
}

function stopActiveNodes(activeNodes: Set<{ osc: OscillatorNode; gain: GainNode }>) {
  activeNodes.forEach(({ osc, gain }) => {
    try {
      osc.stop();
    } catch {
      // ignore if already stopped
    }
    try {
      osc.disconnect();
      gain.disconnect();
    } catch {
      // ignore
    }
  });
  activeNodes.clear();
}

/**
 * Dual-engine continuous incoming voice/video call ringtone controller using the Admin-selected ringtone.
 */
export function startIncomingCallRingtone(
  onAutoplayBlocked?: (blocked: boolean) => void,
  options?: { sound?: boolean; vibrate?: boolean },
): () => void {
  if (typeof window === 'undefined') return () => {};
  const allowSound = options?.sound !== false;
  const allowVibrate = options?.vibrate !== false;
  const preset = findPreset(CALL_RINGTONE_LIBRARY, activeSelection.callRingtoneId);

  let active = true;
  const mySeq = ++incomingRingSeq;
  isIncomingRingPlaying = true;
  let timer: number | null = null;
  let watchdogTimer: number | null = null;
  let vibrateTimer: number | null = null;
  const activeNodes = new Set<{ osc: OscillatorNode; gain: GainNode }>();
  const ringEl = allowSound ? getIncomingRingAudio() : null;

  const stopWebAudioLoop = () => {
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    stopActiveNodes(activeNodes);
  };

  const startWebAudioLoop = () => {
    if (!allowSound || !active || timer !== null) return;
    const ringBurst = () => {
      if (!active) return;
      const ctx = getAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        onAutoplayBlocked?.(true);
        ctx
          .resume()
          .then(() => {
            if (!active || ctx.state !== 'running') return;
            onAutoplayBlocked?.(false);
            try {
              scheduleManagedBurst(ctx, preset.tones, activeNodes);
            } catch {
              // ignore
            }
          })
          .catch(() => {});
        return;
      }
      if (ctx.state !== 'running') {
        onAutoplayBlocked?.(true);
        return;
      }
      onAutoplayBlocked?.(false);
      try {
        scheduleManagedBurst(ctx, preset.tones, activeNodes);
      } catch {
        // ignore
      }
    };
    ringBurst();
    timer = window.setInterval(ringBurst, Math.max(1200, Math.round(preset.durationSec * 1000) + 30));
  };

  if (allowVibrate) {
    const triggerVibrate = () => {
      if (!active) return;
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate([500, 180, 500, 180, 500]);
        }
      } catch {
        // ignore unsupported vibrate
      }
    };
    triggerVibrate();
    vibrateTimer = window.setInterval(triggerVibrate, 2100);
  }

  let startEl: (() => void) | null = null;
  if (allowSound) {
    if (ringEl) {
      startEl = () => {
        if (!active) return;
        try {
          ringEl.loop = true;
          ringEl.muted = false;
          ringEl.volume = 1.0;
          const playPromise = ringEl.play();
          if (playPromise && typeof playPromise.then === 'function') {
            playPromise
              .then(() => {
                if (!active || mySeq !== incomingRingSeq) {
                  safeStopElement(ringEl);
                  return;
                }
                onAutoplayBlocked?.(false);
              })
              .catch(() => {
                if (!active || mySeq !== incomingRingSeq) {
                  safeStopElement(ringEl);
                  return;
                }
                startWebAudioLoop();
                const ctx = getAudioContext();
                if (!ctx || ctx.state !== 'running') {
                  onAutoplayBlocked?.(true);
                }
              });
          }
        } catch {
          startWebAudioLoop();
        }
      };

      try {
        ringEl.pause();
        ringEl.currentTime = 0;
      } catch {
        // ignore
      }
      startEl();

      watchdogTimer = window.setInterval(() => {
        if (!active || timer !== null) return;
        if (ringEl.paused && startEl) {
          startEl();
        }
      }, 2200);
    } else {
      startWebAudioLoop();
    }
  } else {
    onAutoplayBlocked?.(false);
  }

  // If the browser blocks autoplay initially, any touch/click immediately unlocks & starts ringing
  const retryOnGesture = () => {
    if (!active || !allowSound) return;
    unlockSoundNow();
    if (ringEl && ringEl.paused && startEl) {
      startEl();
    } else {
      const ctx = getAudioContext();
      ctx?.resume().then(() => {
        if (active) startWebAudioLoop();
      }).catch(() => {});
    }
  };
  window.addEventListener('pointerdown', retryOnGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', retryOnGesture, { capture: true, passive: true });

  return () => {
    active = false;
    if (mySeq === incomingRingSeq) {
      isIncomingRingPlaying = false;
    }
    window.removeEventListener('pointerdown', retryOnGesture, true);
    window.removeEventListener('touchstart', retryOnGesture, true);
    if (watchdogTimer !== null) {
      window.clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
    if (vibrateTimer !== null) {
      window.clearInterval(vibrateTimer);
      vibrateTimer = null;
    }
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(0);
      }
    } catch {
      // ignore
    }
    if (ringEl) {
      try {
        ringEl.pause();
        ringEl.currentTime = 0;
      } catch {
        // ignore
      }
    }
    stopWebAudioLoop();
  };
}

/** Smooth warm outgoing caller ringback tone played while dialing someone (up to 40s). */
export function startOutgoingRingbackTone(): () => void {
  if (typeof window === 'undefined') return () => {};
  let active = true;
  let timer: number | null = null;
  const activeNodes = new Set<{ osc: OscillatorNode; gain: GainNode }>();

  const ringbackBurst = () => {
    if (!active) return;
    const ctx = getAudioContext();
    if (!ctx) return;
    try {
      scheduleManagedBurst(
        ctx,
        [
          { freq: 440.0, start: 0.0, duration: 0.42, volume: 0.16, type: 'sine' },
          { freq: 554.37, start: 0.0, duration: 0.42, volume: 0.13, type: 'sine' },
          { freq: 440.0, start: 0.52, duration: 0.52, volume: 0.16, type: 'sine' },
          { freq: 554.37, start: 0.52, duration: 0.52, volume: 0.13, type: 'sine' },
        ],
        activeNodes,
      );
    } catch {
      // ignore
    }
  };

  ringbackBurst();
  timer = window.setInterval(ringbackBurst, 3000);

  return () => {
    active = false;
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    stopActiveNodes(activeNodes);
  };
}
