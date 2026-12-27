import React, { useEffect, useRef, useState } from 'react';
import { Camera, RotateCcw, Smartphone, SwitchCamera, X, Zap, ZapOff } from 'lucide-react';
import { suppressFocusShield } from './GlobalScreenshotShield';

interface CameraCaptureModalProps {
  lang: 'hi' | 'en';
  onClose: () => void;
  onCapture: (file: File) => void;
  onOpenNativeCamera: () => void;
}

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({
  lang,
  onClose,
  onCapture,
  onOpenNativeCamera,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [error, setError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [flashActive, setFlashActive] = useState(false);
  const [shutterEffect, setShutterEffect] = useState(false);

  // Initialize camera stream
  useEffect(() => {
    suppressFocusShield(30000);
    let isCancelled = false;

    async function startCamera() {
      setError(null);
      setCameraReady(false);

      // Stop any existing stream
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setError(
          lang === 'hi'
            ? 'इस ब्राउज़र में लाइव कैमरा सपोर्ट उपलब्ध नहीं है।'
            : 'Live camera is not supported in this browser.',
        );
        return;
      }

      try {
        const constraints: MediaStreamConstraints = {
          audio: false,
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        };

        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (isCancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.onloadedmetadata = () => {
            if (!isCancelled) {
              videoRef.current?.play().catch(() => {});
              setCameraReady(true);
            }
          };
        }
      } catch (err: any) {
        if (isCancelled) return;
        console.warn('Live camera error:', err);
        setError(
          lang === 'hi'
            ? 'कैमरा शुरू नहीं हो सका या अनुमति नहीं मिली। आप फोन के सामान्य कैमरे से फोटो खींच सकते हैं।'
            : 'Could not access camera. You can use your device native camera instead.',
        );
      }
    }

    void startCamera();

    return () => {
      isCancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, [facingMode, lang]);

  // Flip camera between front and back
  const handleSwitchCamera = () => {
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  // Toggle torch / flash if supported
  const handleToggleTorch = async () => {
    if (!streamRef.current) return;
    const videoTrack = streamRef.current.getVideoTracks()[0];
    if (videoTrack) {
      try {
        const capabilities: any = videoTrack.getCapabilities?.() || {};
        if (capabilities.torch) {
          const nextState = !flashActive;
          await (videoTrack as any).applyConstraints({
            advanced: [{ torch: nextState }],
          });
          setFlashActive(nextState);
        }
      } catch {
        // Torch not supported on some hardware
      }
    }
  };

  // Take photo snapshot
  const handleSnap = () => {
    if (!videoRef.current || !cameraReady) return;
    const video = videoRef.current;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Flash shutter visual effect
    setShutterEffect(true);
    setTimeout(() => setShutterEffect(false), 160);

    // If front facing, mirror horizontally like a selfie camera
    if (facingMode === 'user') {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }

    ctx.drawImage(video, 0, 0, width, height);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const now = new Date();
        const timestamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
          now.getDate(),
        ).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(
          now.getMinutes(),
        ).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
        const fileName = `camera_photo_${timestamp}.jpg`;
        const file = new File([blob], fileName, { type: 'image/jpeg' });

        // Stop stream before closing
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
        }

        onCapture(file);
      },
      'image/jpeg',
      0.92,
    );
  };

  return (
    <div
      role="dialog"
      data-no-swipe="true"
      className="fixed inset-0 z-[125] bg-black/90 backdrop-blur-md flex flex-col justify-between select-none"
    >
      {/* Top Bar Controls */}
      <div className="p-4 flex items-center justify-between text-white z-10 bg-gradient-to-b from-black/80 to-transparent">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
            title={lang === 'hi' ? 'बंद करें' : 'Close'}
          >
            <X className="w-5 h-5" />
          </button>
          <span className="text-sm font-bold flex items-center gap-1.5">
            <Camera className="w-4 h-4 text-[#00A884]" />
            {lang === 'hi' ? 'कैमरा से फोटो खींचें' : 'Take Photo'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Torch Toggle */}
          <button
            type="button"
            onClick={handleToggleTorch}
            className={`p-2.5 rounded-full transition-colors cursor-pointer ${
              flashActive ? 'bg-amber-400 text-black' : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
            title={lang === 'hi' ? 'फ्लैश / टॉर्च' : 'Flash / Torch'}
          >
            {flashActive ? <Zap className="w-5 h-5" /> : <ZapOff className="w-5 h-5" />}
          </button>

          {/* Switch Camera Button (Front / Back) */}
          <button
            type="button"
            onClick={handleSwitchCamera}
            className="p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
            title={lang === 'hi' ? 'कैमरा बदलें (आगे / पीछे)' : 'Switch Camera'}
          >
            <SwitchCamera className="w-5 h-5" />
          </button>

          {/* Fallback to Native Phone Camera App */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenNativeCamera();
            }}
            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-md"
            title={lang === 'hi' ? 'फोन का मुख्य कैमरा ऐप खोलें' : 'Open Native Camera App'}
          >
            <Smartphone className="w-4 h-4" />
            <span className="hidden sm:inline">
              {lang === 'hi' ? 'फोन कैमरा' : 'Device Camera'}
            </span>
          </button>
        </div>
      </div>

      {/* Main Viewfinder */}
      <div className="flex-1 relative flex items-center justify-center overflow-hidden bg-black">
        {error ? (
          <div className="p-6 max-w-sm mx-auto text-center space-y-4">
            <div className="w-16 h-16 rounded-full bg-amber-500/20 text-amber-400 mx-auto flex items-center justify-center">
              <Camera className="w-8 h-8" />
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">{error}</p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenNativeCamera();
              }}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold shadow-lg cursor-pointer transition-transform active:scale-95"
            >
              <Smartphone className="w-4 h-4" />
              <span>{lang === 'hi' ? 'फोन के मुख्य कैमरे से खींचें' : 'Open Device Camera'}</span>
            </button>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-contain max-h-[80vh] transition-transform duration-200 ${
                facingMode === 'user' ? 'scale-x-[-1]' : ''
              }`}
            />
            {/* Shutter White Flash Effect */}
            {shutterEffect && (
              <div className="absolute inset-0 bg-white pointer-events-none transition-opacity duration-150 animate-pulse" />
            )}
            {!cameraReady && !error && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-white gap-2 text-sm font-medium">
                <RotateCcw className="w-5 h-5 animate-spin text-[#00A884]" />
                <span>{lang === 'hi' ? 'कैमरा खुल रहा है...' : 'Starting Camera...'}</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom Shutter Controls */}
      <div className="p-6 flex items-center justify-center gap-8 z-10 bg-gradient-to-t from-black/85 via-black/50 to-transparent">
        {/* Switch camera small quick button */}
        <button
          type="button"
          onClick={handleSwitchCamera}
          className="w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
          title={lang === 'hi' ? 'कैमरा बदलें' : 'Switch Camera'}
        >
          <SwitchCamera className="w-5 h-5" />
        </button>

        {/* Big Circular Shutter Button */}
        <button
          type="button"
          disabled={!cameraReady || !!error}
          onClick={handleSnap}
          className="w-20 h-20 rounded-full border-4 border-white p-1.5 flex items-center justify-center cursor-pointer disabled:opacity-40 transition-transform active:scale-90 hover:scale-105 shadow-2xl"
          title={lang === 'hi' ? 'फोटो खींचें' : 'Capture Photo'}
          aria-label={lang === 'hi' ? 'फोटो खींचें' : 'Capture Photo'}
        >
          <div className="w-full h-full rounded-full bg-white hover:bg-slate-100 flex items-center justify-center text-slate-800 shadow-inner">
            <Camera className="w-7 h-7 text-[#00A884]" />
          </div>
        </button>

        {/* Native Camera Quick Button */}
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenNativeCamera();
          }}
          className="w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
          title={lang === 'hi' ? 'फोन का मुख्य कैमरा खोलें' : 'Open Device Camera'}
        >
          <Smartphone className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
};
