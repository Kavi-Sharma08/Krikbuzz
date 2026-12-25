import { useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

export function useServiceWorkerUpdate() {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const updateFnRef = useRef(null);
  const reloadingRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return undefined;
    }

    const updateSW = registerSW({
      immediate: false,
      onNeedRefresh() {
        setNeedRefresh(true);
        setDismissed(false);
      },
      onRegisterError(err) {
        console.warn('[PWA] Service worker registration failed:', err?.message || err);
      },
    });

    updateFnRef.current = updateSW;
    return undefined;
  }, []);

  async function applyUpdate() {
    if (reloadingRef.current || !updateFnRef.current) {
      return;
    }
    reloadingRef.current = true;
    try {
      await updateFnRef.current(true);
    } catch {
      reloadingRef.current = false;
    }
  }

  return {
    showUpdateBanner: needRefresh && !dismissed,
    applyUpdate,
    dismissUpdate: () => setDismissed(true),
  };
}
