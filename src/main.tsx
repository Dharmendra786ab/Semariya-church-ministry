import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { initPWAInstallListener } from './components/PWAControls';
import './index.css';

// Capture browser beforeinstallprompt as early as possible (before lazy views load)
initPWAInstallListener();

// Clean up any stale workbox dev service worker while keeping push-sw.js active for background alerts & installability
if (import.meta.env.DEV && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => {
      let hasPushSw = false;
      regs.forEach((reg) => {
        const scriptUrl = reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
        if (scriptUrl.includes('push-sw.js')) {
          hasPushSw = true;
        } else if (scriptUrl) {
          reg.unregister().catch(() => {});
        }
      });
      if (!hasPushSw) {
        navigator.serviceWorker.register('/push-sw.js', { scope: '/' }).catch(() => {});
      }
    })
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(<App />);
