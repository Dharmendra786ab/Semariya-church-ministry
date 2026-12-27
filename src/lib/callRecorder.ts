// Multi-participant Call Recorder:
// - Audio calls: mixes local microphone + all remote peers' WebRTC audio + Sabha relay PCM audio
//   into a single stereo/mono Web Audio destination stream and records crisp audio.
// - Video calls: renders a live multi-tile canvas grid (local/screen + remote video / relay frames / avatars)
//   and combines it with the mixed local + remote AudioContext track into video-with-audio MediaRecorder.

export interface RecordablePeer {
  uid: string;
  name: string;
  stream?: MediaStream;
  relayFrame?: string;
}

export interface CallRecorderOptions {
  mode: 'audio' | 'video';
  callTitle: string;
  getLocalStream: () => MediaStream | null;
  getScreenStream: () => MediaStream | null;
  getPeers: () => RecordablePeer[];
  getLocalName: () => string;
  isCamOn: () => boolean;
  isScreenOn: () => boolean;
  onStop?: (saved: boolean) => void;
  onError?: (err: unknown) => void;
}

export interface CallRecorderController {
  mimeType: string;
  mode: 'audio' | 'video';
  stop: () => void;
  pushRelayPcm: (samples: Float32Array, sampleRate: number) => void;
}

const VIDEO_MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=h264,opus',
  'video/webm',
  'video/mp4',
];

const AUDIO_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
];

function pickSupportedMimeType(mode: 'audio' | 'video'): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const list = mode === 'video' ? VIDEO_MIME_CANDIDATES : AUDIO_MIME_CANDIDATES;
  if (typeof MediaRecorder.isTypeSupported !== 'function') {
    return mode === 'video' ? 'video/webm' : 'audio/webm';
  }
  for (const mime of list) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // try next mime candidate
    }
  }
  return '';
}

function extensionForMime(mime: string, mode: 'audio' | 'video'): string {
  const lower = (mime || '').toLowerCase();
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('mp4')) return mode === 'video' ? 'mp4' : 'm4a';
  return 'webm';
}

function drawCoverFrame(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  contain = false,
) {
  if (!srcW || !srcH || !dw || !dh) return;
  const scale = contain ? Math.min(dw / srcW, dh / srcH) : Math.max(dw / srcW, dh / srcH);
  const renderW = srcW * scale;
  const renderH = srcH * scale;
  const rx = dx + (dw - renderW) / 2;
  const ry = dy + (dh - renderH) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  ctx.drawImage(source, rx, ry, renderW, renderH);
  ctx.restore();
}

export function startCallRecording(options: CallRecorderOptions): CallRecorderController {
  const {
    mode,
    callTitle,
    getLocalStream,
    getScreenStream,
    getPeers,
    getLocalName,
    isCamOn,
    isScreenOn,
    onStop,
    onError,
  } = options;

  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) {
    throw new Error('AudioContext not supported');
  }

  const audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  const dest = audioCtx.createMediaStreamDestination();
  // Voice clarity bus: 80Hz high-pass removes hum/wind, compressor balances quiet & loud callers
  const recHighpass = audioCtx.createBiquadFilter();
  recHighpass.type = 'highpass';
  recHighpass.frequency.value = 80;
  recHighpass.Q.value = 0.7;

  const recCompressor = audioCtx.createDynamicsCompressor();
  recCompressor.threshold.value = -20;
  recCompressor.knee.value = 20;
  recCompressor.ratio.value = 3.5;
  recCompressor.attack.value = 0.005;
  recCompressor.release.value = 0.14;

  recHighpass.connect(recCompressor);
  recCompressor.connect(dest);

  // Keep silent anchor oscillator so destination stream always produces valid audio frames even when muted
  const silentOsc = audioCtx.createOscillator();
  const silentGain = audioCtx.createGain();
  silentGain.gain.value = 0;
  silentOsc.connect(silentGain);
  silentGain.connect(dest);
  silentOsc.start();

  const audioSources = new Map<string, { trackId: string; source: MediaStreamAudioSourceNode }>();

  const connectAudioTrack = (key: string, stream: MediaStream | null | undefined) => {
    const liveTrack = stream?.getAudioTracks().find((t) => t.readyState === 'live') || null;
    const existing = audioSources.get(key);
    if (!liveTrack) {
      if (existing) {
        try {
          existing.source.disconnect();
        } catch {
          // ignore
        }
        audioSources.delete(key);
      }
      return;
    }
    if (existing && existing.trackId === liveTrack.id) return;
    if (existing) {
      try {
        existing.source.disconnect();
      } catch {
        // ignore
      }
      audioSources.delete(key);
    }
    try {
      const audioOnlyStream = new MediaStream([liveTrack]);
      const source = audioCtx.createMediaStreamSource(audioOnlyStream);
      source.connect(recHighpass);
      audioSources.set(key, { trackId: liveTrack.id, source });
    } catch {
      // ignore unsupported stream source
    }
  };

  const syncAllAudioTracks = () => {
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    connectAudioTrack('__local__', getLocalStream());
    connectAudioTrack('__screen__', getScreenStream());
    const currentPeers = getPeers();
    const activeKeys = new Set<string>(['__local__', '__screen__']);
    for (const p of currentPeers) {
      const key = `peer:${p.uid}`;
      activeKeys.add(key);
      connectAudioTrack(key, p.stream);
    }
    audioSources.forEach((_, k) => {
      if (!activeKeys.has(k)) {
        const entry = audioSources.get(k);
        if (entry) {
          try {
            entry.source.disconnect();
          } catch {
            // ignore
          }
          audioSources.delete(k);
        }
      }
    });
  };

  syncAllAudioTracks();
  const audioSyncTimer = window.setInterval(syncAllAudioTracks, 450);

  let nextRelayTime = audioCtx.currentTime;
  const pushRelayPcm = (samples: Float32Array, sampleRate: number) => {
    try {
      if (audioCtx.state === 'closed') return;
      const buf = audioCtx.createBuffer(1, samples.length, sampleRate || 16000);
      buf.getChannelData(0).set(samples);
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.connect(recHighpass);
      const now = audioCtx.currentTime;
      const startAt = Math.max(now + 0.01, nextRelayTime);
      src.start(startAt);
      nextRelayTime = startAt + buf.duration;
    } catch {
      // ignore relay glitch
    }
  };

  // Video Compositor (only when recording Video + Audio)
  let canvas: HTMLCanvasElement | null = null;
  let canvasDrawTimer: number | null = null;
  let canvasStream: MediaStream | null = null;
  const videoElements = new Map<string, { streamId: string; el: HTMLVideoElement }>();
  const relayImages = new Map<string, { src: string; img: HTMLImageElement }>();

  const getVideoElement = (key: string, stream: MediaStream | null | undefined): HTMLVideoElement | null => {
    if (!stream || !stream.getVideoTracks().some((t) => t.readyState === 'live')) return null;
    const existing = videoElements.get(key);
    if (existing && existing.streamId === stream.id) {
      if (existing.el.paused) {
        existing.el.play().catch(() => {});
      }
      return existing.el;
    }
    if (existing) {
      existing.el.srcObject = null;
    }
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.autoplay = true;
    el.srcObject = stream;
    el.play().catch(() => {});
    videoElements.set(key, { streamId: stream.id, el });
    return el;
  };

  const getRelayImage = (uid: string, dataUrl: string | undefined): HTMLImageElement | null => {
    if (!dataUrl) return null;
    const existing = relayImages.get(uid);
    if (existing && existing.src === dataUrl) {
      return existing.img.complete && existing.img.naturalWidth > 0 ? existing.img : null;
    }
    const img = existing?.img || new Image();
    img.src = dataUrl;
    relayImages.set(uid, { src: dataUrl, img });
    return img.complete && img.naturalWidth > 0 ? img : null;
  };

  const outputStream = new MediaStream();
  dest.stream.getAudioTracks().forEach((t) => outputStream.addTrack(t));

  if (mode === 'video') {
    canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 540;
    const ctx2d = canvas.getContext('2d');

    const drawFrame = () => {
      if (!ctx2d || !canvas) return;
      const W = canvas.width;
      const H = canvas.height;
      ctx2d.fillStyle = '#0D1117';
      ctx2d.fillRect(0, 0, W, H);

      const peersList = getPeers();
      const screenStream = isScreenOn() ? getScreenStream() : null;
      const localStream = getLocalStream();
      const showLocalVideo = Boolean(screenStream) || isCamOn();

      interface TileItem {
        name: string;
        videoEl: HTMLVideoElement | null;
        relayImg: HTMLImageElement | null;
        contain: boolean;
      }

      const tiles: TileItem[] = [];
      if (peersList.length > 0) {
        for (const p of peersList.slice(0, 8)) {
          tiles.push({
            name: p.name,
            videoEl: getVideoElement(`peer:${p.uid}`, p.stream),
            relayImg: getRelayImage(p.uid, p.relayFrame),
            contain: false,
          });
        }
      }
      tiles.push({
        name: `${getLocalName()} (You)`,
        videoEl: showLocalVideo ? getVideoElement('__local__', screenStream || localStream) : null,
        relayImg: null,
        contain: Boolean(screenStream),
      });

      const count = tiles.length;
      const cols = count === 1 ? 1 : count <= 4 ? 2 : 3;
      const rows = Math.ceil(count / cols);
      const pad = 8;
      const tileW = Math.floor((W - pad * (cols + 1)) / cols);
      const tileH = Math.floor((H - pad * (rows + 1)) / rows);

      tiles.forEach((tile, idx) => {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        const x = pad + c * (tileW + pad);
        const y = pad + r * (tileH + pad);

        ctx2d.fillStyle = '#192231';
        ctx2d.fillRect(x, y, tileW, tileH);

        if (tile.videoEl && tile.videoEl.readyState >= 2 && tile.videoEl.videoWidth > 0) {
          drawCoverFrame(
            ctx2d,
            tile.videoEl,
            tile.videoEl.videoWidth,
            tile.videoEl.videoHeight,
            x,
            y,
            tileW,
            tileH,
            tile.contain,
          );
        } else if (tile.relayImg && tile.relayImg.naturalWidth > 0) {
          drawCoverFrame(
            ctx2d,
            tile.relayImg,
            tile.relayImg.naturalWidth,
            tile.relayImg.naturalHeight,
            x,
            y,
            tileW,
            tileH,
            false,
          );
        } else {
          // Avatar placeholder card
          const cx = x + tileW / 2;
          const cy = y + tileH / 2 - 10;
          const radius = Math.max(24, Math.min(44, Math.min(tileW, tileH) * 0.18));
          ctx2d.fillStyle = '#1E3A5F';
          ctx2d.beginPath();
          ctx2d.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx2d.fill();

          ctx2d.fillStyle = '#FFFFFF';
          ctx2d.font = `bold ${Math.round(radius * 0.85)}px sans-serif`;
          ctx2d.textAlign = 'center';
          ctx2d.textBaseline = 'middle';
          ctx2d.fillText((tile.name || 'U').slice(0, 1).toUpperCase(), cx, cy + 1);
        }

        ctx2d.strokeStyle = 'rgba(255,255,255,0.14)';
        ctx2d.lineWidth = 1;
        ctx2d.strokeRect(x, y, tileW, tileH);

        // Name pill bottom-left
        ctx2d.font = '600 13px sans-serif';
        const label = tile.name.slice(0, 28);
        const textWidth = ctx2d.measureText(label).width;
        const badgeW = Math.min(tileW - 16, textWidth + 18);
        ctx2d.fillStyle = 'rgba(0,0,0,0.65)';
        ctx2d.fillRect(x + 8, y + tileH - 30, badgeW, 22);
        ctx2d.fillStyle = '#FFFFFF';
        ctx2d.textAlign = 'left';
        ctx2d.textBaseline = 'middle';
        ctx2d.fillText(label, x + 16, y + tileH - 19, badgeW - 14);
      });

      // Subtle top-right REC badge
      ctx2d.fillStyle = 'rgba(220, 38, 38, 0.88)';
      ctx2d.fillRect(W - 86, 12, 74, 22);
      ctx2d.fillStyle = '#FFFFFF';
      ctx2d.font = 'bold 11px sans-serif';
      ctx2d.textAlign = 'center';
      ctx2d.textBaseline = 'middle';
      ctx2d.fillText('● REC', W - 49, 23);
    };

    drawFrame();
    canvasDrawTimer = window.setInterval(drawFrame, 42); // ~24 fps
    canvasStream = canvas.captureStream(24);
    canvasStream.getVideoTracks().forEach((t) => outputStream.addTrack(t));
  }

  const preferredMime = pickSupportedMimeType(mode);
  const recorderOptions: MediaRecorderOptions = {};
  if (preferredMime) {
    recorderOptions.mimeType = preferredMime;
  }
  if (mode === 'video') {
    recorderOptions.videoBitsPerSecond = 1_200_000;
    recorderOptions.audioBitsPerSecond = 128_000;
  } else {
    recorderOptions.audioBitsPerSecond = 128_000;
  }

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(outputStream, recorderOptions);
  } catch {
    recorder = new MediaRecorder(outputStream);
  }

  const chunks: Blob[] = [];
  let cleanedUp = false;

  const cleanupResources = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    window.clearInterval(audioSyncTimer);
    if (canvasDrawTimer !== null) {
      window.clearInterval(canvasDrawTimer);
      canvasDrawTimer = null;
    }
    canvasStream?.getTracks().forEach((t) => t.stop());
    dest.stream.getTracks().forEach((t) => t.stop());
    outputStream.getTracks().forEach((t) => t.stop());
    audioSources.forEach(({ source }) => {
      try {
        source.disconnect();
      } catch {
        // ignore
      }
    });
    audioSources.clear();
    videoElements.forEach(({ el }) => {
      el.srcObject = null;
    });
    videoElements.clear();
    relayImages.clear();
    try {
      silentOsc.stop();
      silentOsc.disconnect();
      silentGain.disconnect();
      recHighpass.disconnect();
      recCompressor.disconnect();
    } catch {
      // ignore
    }
    audioCtx.close().catch(() => {});
  };

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  recorder.onerror = (ev) => {
    cleanupResources();
    onError?.(ev);
    onStop?.(false);
  };

  recorder.onstop = () => {
    let saved = false;
    try {
      if (chunks.length > 0) {
        const finalMime = recorder.mimeType || preferredMime || (mode === 'video' ? 'video/webm' : 'audio/webm');
        const blob = new Blob(chunks, { type: finalMime });
        if (blob.size > 0) {
          const safeTitle = (callTitle || 'call')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 30) || 'call';
          const ext = extensionForMime(finalMime, mode);
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `semariya-${mode}-${safeTitle}-${stamp}.${ext}`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          window.setTimeout(() => URL.revokeObjectURL(url), 4000);
          saved = true;
        }
      }
    } catch (err) {
      onError?.(err);
    } finally {
      cleanupResources();
      onStop?.(saved);
    }
  };

  recorder.start(1000);

  return {
    mimeType: recorder.mimeType || preferredMime,
    mode,
    pushRelayPcm,
    stop: () => {
      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        } else {
          cleanupResources();
          onStop?.(false);
        }
      } catch {
        cleanupResources();
        onStop?.(false);
      }
    },
  };
}
