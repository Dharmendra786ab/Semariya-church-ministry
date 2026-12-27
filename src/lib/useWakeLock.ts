import { useEffect, useRef } from 'react';

/**
 * Keeps the device screen awake while `enabled` is true using the Screen Wake Lock API.
 * Automatically re-acquires after tab visibility returns or user interaction.
 */
export function useWakeLock(enabled: boolean): void {
  const sentinelRef = useRef<WakeLockSentinel | null>(null);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const releaseCurrent = async () => {
      const current = sentinelRef.current;
      sentinelRef.current = null;
      if (current) {
        try {
          await current.release();
        } catch {
          // ignore release errors
        }
      }
    };

    if (!enabled) {
      void releaseCurrent();
      return;
    }

    let cancelled = false;
    let requesting = false;

    const acquire = async () => {
      if (cancelled || !enabledRef.current || requesting) return;
      if (document.visibilityState !== 'visible') return;
      if (sentinelRef.current && !sentinelRef.current.released) return;

      const wakeLock = navigator.wakeLock;
      if (!wakeLock || typeof wakeLock.request !== 'function') return;

      requesting = true;
      try {
        const sentinel = await wakeLock.request('screen');
        if (cancelled || !enabledRef.current) {
          await sentinel.release().catch(() => {});
          return;
        }
        sentinelRef.current = sentinel;
        sentinel.addEventListener('release', () => {
          if (sentinelRef.current === sentinel) {
            sentinelRef.current = null;
          }
        });
      } catch {
        // Wake lock may wait for user gesture or fail under OS battery saver;
        // visibility/focus/tap listeners retry cleanly.
      } finally {
        requesting = false;
      }
    };

    const handleResume = () => {
      if (enabledRef.current && document.visibilityState === 'visible') {
        void acquire();
      }
    };

    void acquire();
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleResume);
    window.addEventListener('pointerdown', handleResume, { passive: true });
    window.addEventListener('keydown', handleResume, { passive: true });

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('pointerdown', handleResume);
      window.removeEventListener('keydown', handleResume);
      void releaseCurrent();
    };
  }, [enabled]);
}
