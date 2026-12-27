// WhatsApp-grade WebRTC HD Voice & Adaptive Audio Optimization Engine
// - Opus 48kHz fullband negotiation with in-band FEC (packet loss recovery) + DTX (clean silence)
// - High-priority audio RTP sender tuning & low-latency jitter buffer hints
// - Dynamic network quality adaptation (HD / Balanced / Data Saver) protecting voice clarity first
// - Smooth Sabha relay audio DSP (high-pass filter, soft-knee RMS voice gate with hang-time, compressor)

export type CallAudioQualityTier = 'hd' | 'balanced' | 'saver';

export const HD_ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
  iceCandidatePoolSize: 4,
  bundlePolicy: 'max-bundle',
  rtcpMuxPolicy: 'require',
};

interface OpusOptimizeOptions {
  maxBitrate?: number;
  enableFec?: boolean;
  enableDtx?: boolean;
  ptime?: number;
  minptime?: number;
}

/**
 * Rewrites SDP to prioritize Opus 48kHz at the front of the m=audio line and
 * configures WhatsApp-like voice parameters: in-band FEC, DTX, 20ms packets,
 * fullband capture/playback rate, and high target bitrate.
 */
export function optimizeOpusSdp(sdp: string | undefined, options: OpusOptimizeOptions = {}): string {
  if (!sdp) return '';
  const {
    maxBitrate = 64000,
    enableFec = true,
    enableDtx = true,
    ptime = 20,
    minptime = 10,
  } = options;

  const lines = sdp.split('\r\n');
  let audioLineIdx = -1;
  let opusPayloadType = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('m=audio ')) {
      audioLineIdx = i;
    } else if (audioLineIdx !== -1 && line.startsWith('m=')) {
      break;
    } else if (audioLineIdx !== -1 && line.startsWith('a=rtpmap:')) {
      const m = line.match(/^a=rtpmap:(\d+)\s+opus\/48000/i);
      if (m) {
        opusPayloadType = m[1];
        break;
      }
    }
  }

  if (audioLineIdx === -1 || !opusPayloadType) return sdp;

  // 1) Prioritize Opus payload type first in m=audio
  const mParts = lines[audioLineIdx].split(' ');
  if (mParts.length > 3) {
    const header = mParts.slice(0, 3);
    const payloads = mParts.slice(3).filter((pt) => pt !== opusPayloadType);
    lines[audioLineIdx] = [...header, opusPayloadType, ...payloads].join(' ');
  }

  // 2) Update or insert a=fmtp for Opus
  const fmtpPrefix = `a=fmtp:${opusPayloadType} `;
  let fmtpIdx = -1;
  let nextMediaIdx = lines.length;

  for (let i = audioLineIdx + 1; i < lines.length; i++) {
    if (lines[i].startsWith('m=')) {
      nextMediaIdx = i;
      break;
    }
    if (lines[i].startsWith(fmtpPrefix)) {
      fmtpIdx = i;
    }
  }

  const desiredParams: Record<string, string> = {
    minptime: String(minptime),
    ptime: String(ptime),
    useinbandfec: enableFec ? '1' : '0',
    usedtx: enableDtx ? '1' : '0',
    stereo: '0',
    'sprop-stereo': '0',
    maxplaybackrate: '48000',
    'sprop-maxcapturerate': '48000',
    maxaveragebitrate: String(maxBitrate),
    cbr: '0',
  };

  if (fmtpIdx !== -1) {
    const existingRaw = lines[fmtpIdx].slice(fmtpPrefix.length).trim();
    const paramMap = new Map<string, string>();
    for (const part of existingRaw.split(';')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) paramMap.set(trimmed, '');
      else paramMap.set(trimmed.slice(0, eqIdx).trim().toLowerCase(), trimmed.slice(eqIdx + 1).trim());
    }
    for (const [k, v] of Object.entries(desiredParams)) {
      paramMap.set(k, v);
    }
    const rebuilt = Array.from(paramMap.entries())
      .map(([k, v]) => (v === '' ? k : `${k}=${v}`))
      .join(';');
    lines[fmtpIdx] = `${fmtpPrefix}${rebuilt}`;
  } else {
    const built = Object.entries(desiredParams)
      .map(([k, v]) => `${k}=${v}`)
      .join(';');
    lines.splice(nextMediaIdx, 0, `${fmtpPrefix}${built}`);
    nextMediaIdx += 1;
  }

  // 3) Set explicit a=ptime:20 and a=maxptime:60 in audio section if missing
  let hasPtime = false;
  for (let i = audioLineIdx + 1; i < nextMediaIdx; i++) {
    if (lines[i].startsWith('a=ptime:')) {
      lines[i] = `a=ptime:${ptime}`;
      hasPtime = true;
      break;
    }
  }
  if (!hasPtime) {
    lines.splice(audioLineIdx + 1, 0, `a=ptime:${ptime}`);
  }

  return lines.join('\r\n');
}

/**
 * Requests crystal-clear voice capture constraints with graceful fallbacks:
 * 1) Full HD voice + Chrome/Android hardware DSP hints (echo/noise/highpass/typing suppression)
 * 2) Clean standard 48kHz voice constraints
 * 3) Audio-only fallback if camera fails during a video call
 */
export async function requestHdCallMedia(wantVideo: boolean): Promise<{
  stream: MediaStream;
  videoFallbackFailed: boolean;
}> {
  const standardAudio: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 16 },
    channelCount: { ideal: 1 },
  };

  // Optional Chrome/Android WebRTC hardware DSP constraints
  const hdAudio = {
    ...standardAudio,
    advanced: [
      { googEchoCancellation: true },
      { googAutoGainControl: true },
      { googNoiseSuppression: true },
      { googHighpassFilter: true },
      { googTypingNoiseDetection: true },
      { googAudioMirroring: false },
    ] as unknown as MediaTrackConstraintSet[],
  } as MediaTrackConstraints;

  const videoConstraints: MediaTrackConstraints | false = wantVideo
    ? {
        width: { ideal: 640, max: 960 },
        height: { ideal: 360, max: 540 },
        frameRate: { ideal: 20, max: 24 },
      }
    : false;

  const applySpeechHint = (stream: MediaStream) => {
    stream.getAudioTracks().forEach((track) => {
      try {
        if ('contentHint' in track) {
          track.contentHint = 'speech';
        }
      } catch {
        // Ignore on browsers that don't support contentHint
      }
    });
  };

  // Attempt 1: HD audio DSP + video (if requested)
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: hdAudio, video: videoConstraints });
    applySpeechHint(stream);
    return { stream, videoFallbackFailed: false };
  } catch {
    // Fall through to standard constraints
  }

  // Attempt 2: Standard audio + video (if requested)
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: standardAudio, video: videoConstraints });
    applySpeechHint(stream);
    return { stream, videoFallbackFailed: false };
  } catch {
    if (!wantVideo) throw new Error('mic_denied');
  }

  // Attempt 3: Audio-only fallback so call audio always works even if camera is busy/blocked
  const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: standardAudio, video: false });
  applySpeechHint(audioOnly);
  return { stream: audioOnly, videoFallbackFailed: true };
}

/**
 * Ensures audio RTP sender has maximum priority & crisp voice bitrate ceiling.
 */
export function configureAudioSender(sender: RTCRtpSender, maxBitrate = 64_000): void {
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0].maxBitrate = maxBitrate;
    const enc = params.encodings[0] as RTCRtpEncodingParameters & {
      priority?: string;
      networkPriority?: string;
    };
    enc.priority = 'high';
    enc.networkPriority = 'high';
    sender.setParameters(params).catch(() => {});
  } catch {
    // Ignore on browsers with limited RTCRtpSender.setParameters support
  }
}

/**
 * Ensures video RTP sender yields bandwidth to audio under congestion (WhatsApp-style voice priority).
 */
export function configureVideoSender(sender: RTCRtpSender, maxBitrate: number): void {
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0].maxBitrate = maxBitrate;
    const enc = params.encodings[0] as RTCRtpEncodingParameters & {
      priority?: string;
      networkPriority?: string;
    };
    enc.priority = 'low';
    enc.networkPriority = 'low';
    sender.setParameters(params).catch(() => {});
  } catch {
    // Ignore on older browsers
  }
}

/**
 * Hints WebRTC jitter buffer for smooth, crisp low-latency speech playout.
 */
export function configureReceiverLowLatency(receiver: RTCRtpReceiver): void {
  try {
    const r = receiver as RTCRtpReceiver & {
      playoutDelayHint?: number;
      jitterBufferTarget?: number;
    };
    if ('playoutDelayHint' in r) {
      r.playoutDelayHint = 0.04;
    }
    if ('jitterBufferTarget' in r) {
      r.jitterBufferTarget = 40;
    }
  } catch {
    // Ignore if unsupported
  }
}

/**
 * Dynamically scales audio/video bitrates based on measured network quality.
 * Voice stays crystal clear (32-64kbps with FEC) even when video throttles down.
 */
export function applyAudioQualityProfile(
  pc: RTCPeerConnection,
  tier: CallAudioQualityTier,
  isMeeting: boolean,
): void {
  const audioBitrate = tier === 'hd' ? (isMeeting ? 48_000 : 64_000) : tier === 'balanced' ? 40_000 : 32_000;
  const videoBitrate =
    tier === 'hd'
      ? isMeeting ? 280_000 : 650_000
      : tier === 'balanced'
        ? isMeeting ? 160_000 : 340_000
        : isMeeting ? 90_000 : 140_000;

  pc.getSenders().forEach((sender) => {
    if (!sender.track) return;
    if (sender.track.kind === 'audio') {
      configureAudioSender(sender, audioBitrate);
    } else if (sender.track.kind === 'video') {
      configureVideoSender(sender, videoBitrate);
    }
  });
}

export interface CallNetworkMetrics {
  tier: CallAudioQualityTier;
  lossPct: number;
  rttMs: number;
  jitterMs: number;
}

export async function measureCallAudioQuality(
  pc: RTCPeerConnection,
  prev?: { packetsLost: number; packetsReceived: number },
): Promise<{
  metrics: CallNetworkMetrics;
  counters: { packetsLost: number; packetsReceived: number };
}> {
  let packetsLost = 0;
  let packetsReceived = 0;
  let jitterMs = 0;
  let rttMs = 0;

  try {
    const stats = await pc.getStats();
    stats.forEach((report) => {
      if (report.type === 'inbound-rtp' && (report.kind === 'audio' || report.mediaType === 'audio')) {
        packetsLost += Number(report.packetsLost || 0);
        packetsReceived += Number(report.packetsReceived || 0);
        if (typeof report.jitter === 'number') {
          jitterMs = Math.max(jitterMs, Math.round(report.jitter * 1000));
        }
      }
      if (
        report.type === 'candidate-pair' &&
        (report.nominated || report.selected) &&
        typeof report.currentRoundTripTime === 'number'
      ) {
        rttMs = Math.round(report.currentRoundTripTime * 1000);
      }
    });
  } catch {
    return {
      metrics: { tier: 'hd', lossPct: 0, rttMs: 0, jitterMs: 0 },
      counters: prev || { packetsLost: 0, packetsReceived: 0 },
    };
  }

  const dLost = Math.max(0, packetsLost - (prev?.packetsLost || 0));
  const dRecv = Math.max(0, packetsReceived - (prev?.packetsReceived || 0));
  const totalDelta = dLost + dRecv;
  const lossPct = totalDelta > 0 ? (dLost / totalDelta) * 100 : 0;

  let tier: CallAudioQualityTier = 'hd';
  if (lossPct > 6 || rttMs > 360 || jitterMs > 75) {
    tier = 'saver';
  } else if (lossPct > 2 || rttMs > 190 || jitterMs > 40) {
    tier = 'balanced';
  }

  return {
    metrics: { tier, lossPct: Math.round(lossPct * 10) / 10, rttMs, jitterMs },
    counters: { packetsLost, packetsReceived },
  };
}

// =========================================================================
// Sabha Broadcast Relay Audio DSP (Smooth crystal-clear speech for 100 users)
// =========================================================================

export interface SoftNoiseGateState {
  prevIn: number;
  prevOut: number;
  hangSamples: number;
  gain: number;
}

export function createSoftNoiseGateState(): SoftNoiseGateState {
  return { prevIn: 0, prevOut: 0, hangSamples: 0, gain: 0 };
}

/**
 * Processes a captured PCM chunk with:
 * - Single-pole 75Hz high-pass filter (removes AC hum / fan / wind rumble)
 * - Smooth RMS voice gate with 200ms hang-time (soft syllables never get chopped!)
 * - Soft tanh limiter (loud voices never clip or crackle)
 */
export function processVoicePcmChunk(
  input: Float32Array,
  sampleRate: number,
  state: SoftNoiseGateState,
): { int16: Int16Array; shouldSend: boolean } {
  const n = input.length;
  const hpCoeff = Math.exp((-2 * Math.PI * 75) / Math.max(8000, sampleRate));
  const filtered = new Float32Array(n);

  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const x = input[i];
    const y = hpCoeff * (state.prevOut + x - state.prevIn);
    state.prevIn = x;
    state.prevOut = y;
    filtered[i] = y;
    sumSq += y * y;
  }

  const rms = Math.sqrt(sumSq / Math.max(1, n));
  const openThreshold = 0.0085;
  const hangLimit = Math.round(sampleRate * 0.2); // 200ms natural speech tail

  if (rms >= openThreshold) {
    state.hangSamples = hangLimit;
  } else {
    state.hangSamples = Math.max(0, state.hangSamples - n);
  }

  const targetGain = state.hangSamples > 0 ? 1.0 : 0.0;
  const attackStep = 0.015;
  const releaseStep = 0.0018;

  const int16 = new Int16Array(n);
  let hasEnergy = false;

  for (let i = 0; i < n; i++) {
    if (state.gain < targetGain) state.gain = Math.min(targetGain, state.gain + attackStep);
    else if (state.gain > targetGain) state.gain = Math.max(targetGain, state.gain - releaseStep);

    // Subtle soft saturation prevents harsh clipping
    const clean = Math.tanh(filtered[i] * state.gain * 1.25) / 1.1;
    const clamped = Math.max(-1, Math.min(1, clean));
    if (Math.abs(clamped) > 0.0015) hasEnergy = true;
    int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  return { int16, shouldSend: hasEnergy || state.hangSamples > 0 };
}

export interface VoicePlaybackChain {
  input: AudioNode;
  gain: GainNode;
  dispose: () => void;
}

/**
 * Builds a clean voice-clarity playback chain for Sabha Broadcast relay audio:
 * 85Hz high-pass -> +2.5dB voice presence EQ (2.8kHz) -> DynamicsCompressor -> subtle makeup gain.
 */
export function createVoicePlaybackChain(ctx: AudioContext): VoicePlaybackChain {
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 85;
  highpass.Q.value = 0.7;

  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 2800;
  presence.Q.value = 1.0;
  presence.gain.value = 2.5;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.knee.value = 18;
  compressor.ratio.value = 3.5;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.12;

  const gain = ctx.createGain();
  gain.gain.value = 1.15;

  highpass.connect(presence);
  presence.connect(compressor);
  compressor.connect(gain);
  gain.connect(ctx.destination);

  return {
    input: highpass,
    gain,
    dispose: () => {
      try {
        highpass.disconnect();
        presence.disconnect();
        compressor.disconnect();
        gain.disconnect();
      } catch {
        // ignore disconnect errors
      }
    },
  };
}

/**
 * Plays a decoded PCM relay chunk with tiny 4ms edge fades (eliminates clicks/pops)
 * and adaptive jitter buffering so speech stays silky smooth over mobile data.
 */
export function playPcmWithFade(
  ctx: AudioContext,
  targetNode: AudioNode,
  samples: Float32Array,
  sampleRate: number,
  nextPlayTimeRef: { current: number },
): void {
  const n = samples.length;
  if (n === 0) return;

  // Apply 4ms fade-in/fade-out directly on buffer copy to prevent frame-boundary clicks
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.004), Math.floor(n / 4));
  const buffer = ctx.createBuffer(1, n, sampleRate);
  const ch = buffer.getChannelData(0);
  ch.set(samples);
  for (let i = 0; i < fadeSamples; i++) {
    const f = i / Math.max(1, fadeSamples);
    ch[i] *= f;
    ch[n - 1 - i] *= f;
  }

  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(targetNode);

  const now = ctx.currentTime;
  // Reset if drifted too far behind or too far ahead (>350ms)
  if (nextPlayTimeRef.current < now + 0.015 || nextPlayTimeRef.current > now + 0.45) {
    nextPlayTimeRef.current = now + 0.06;
  }
  src.start(nextPlayTimeRef.current);
  nextPlayTimeRef.current += buffer.duration;
}
