import { useEffect, useState } from 'react';

export function isStandaloneMode() {
  if (typeof window === 'undefined') {
    return false;
  }
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator?.standalone === true
  );
}

export function isIosSafari() {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const isWebkit = /WebKit/.test(ua);
  const isCriOsOrFxiOs = /CriOS|FxiOS/.test(ua);
  return isIos && isWebkit && !isCriOsOrFxiOs;
}

export function usePwaInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [isInstalled, setIsInstalled] = useState(() => isStandaloneMode());
  const [showIosHelp, setShowIosHelp] = useState(false);

  const iosSafari = isIosSafari();

  useEffect(() => {
    function handleBeforeInstallPrompt(event) {
      event.preventDefault();
      setDeferredPrompt(event);
    }

    function handleAppInstalled() {
      setDeferredPrompt(null);
      setIsInstalled(true);
      setShowIosHelp(false);
    }

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  async function triggerInstall() {
    if (isInstalled) {
      return { outcome: 'already_installed' };
    }
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice?.outcome === 'accepted') {
        setDeferredPrompt(null);
      }
      return choice;
    }
    if (iosSafari) {
      setShowIosHelp((prev) => !prev);
      return { outcome: 'ios_instructions' };
    }
    return { outcome: 'unsupported' };
  }

  const canInstall = !isInstalled && (Boolean(deferredPrompt) || iosSafari);

  return {
    canInstall,
    isInstalled,
    iosSafari,
    showIosHelp,
    setShowIosHelp,
    triggerInstall,
  };
}
