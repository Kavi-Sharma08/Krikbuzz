import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import {
  disableWicketNotifications,
  enableWicketNotifications,
  isPushSupported,
  restorePushSubscriptionState,
} from '../pwa/pushNotifications.js';

const STATUS_BADGE = {
  enabled: { label: 'Enabled', className: 'bg-[#1FAE54] text-white' },
  blocked: { label: 'Permission Blocked', className: 'bg-[#E63946] text-white' },
  unsupported: { label: 'Unsupported', className: 'bg-[#FFC700] text-[#11150C]' },
  checking: { label: 'Checking', className: 'bg-[#FFF7DB] text-[#11150C]' },
  error: { label: 'Error', className: 'bg-[#E63946] text-white' },
  not_enabled: { label: 'Not Enabled', className: 'bg-[#FFC700] text-[#11150C]' },
};

export function NotificationSettingsCard() {
  const { api, isAuthenticated, user } = useAuth();
  const supported = isPushSupported();
  const [pushStatus, setPushStatus] = useState(() =>
    !supported
      ? 'unsupported'
      : isAuthenticated
      ? 'checking'
      : 'not_enabled'
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const syncSubscriptionState = useCallback(async () => {
    if (!supported) {
      setPushStatus('unsupported');
      return;
    }
    if (!isAuthenticated) {
      setPushStatus('not_enabled');
      return;
    }

    setPushStatus('checking');
    setError('');
    const result = await restorePushSubscriptionState({ api, supported });
    setPushStatus(result.status);
    if (result.status === 'error' && result.error) {
      setError(result.error);
    }
  }, [api, isAuthenticated, supported]);

  useEffect(() => {
    let cancelled = false;
    if (!supported || !isAuthenticated) {
      return undefined;
    }

    restorePushSubscriptionState({ api, supported }).then((result) => {
      if (cancelled) return;
      setPushStatus(result.status);
      if (result.status === 'error' && result.error) {
        setError(result.error);
      } else {
        setError('');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [api, isAuthenticated, supported, user?.id]);

  async function handleEnable() {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await enableWicketNotifications({ api });
      setPushStatus('enabled');
      setMessage('Wicket notifications enabled for this device.');
    } catch (err) {
      if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
        setPushStatus('blocked');
      }
      setError(err.message || 'Unable to enable wicket notifications.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable() {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await disableWicketNotifications({ api });
      setPushStatus('not_enabled');
      setMessage('Wicket notifications disabled on this device.');
    } catch (err) {
      setError(err.message || 'Unable to disable wicket notifications.');
    } finally {
      setBusy(false);
    }
  }

  const badge = STATUS_BADGE[pushStatus] || STATUS_BADGE.not_enabled;

  return (
    <section className="kb-card mt-5 p-6" aria-label="Wicket Push Notifications">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-extrabold uppercase text-[#11150C]">
          Wicket Notifications
        </h2>
        <span
          className={`border-2 border-[#11150C] px-2.5 py-0.5 text-[11px] font-extrabold uppercase ${badge.className}`}
        >
          {badge.label}
        </span>
      </div>

      <p className="mt-2 text-xs font-medium leading-relaxed text-[#11150C]/80">
        Receive instant alerts whenever a wicket falls in a live match, even when the app is in the background.
      </p>

      {pushStatus === 'unsupported' && (
        <p className="mt-3 border-2 border-[#11150C] bg-[#FFF7DB] px-3 py-2 text-xs font-bold text-[#11150C]">
          Push notifications are not supported by this browser.
        </p>
      )}

      {pushStatus === 'blocked' && (
        <p className="mt-3 border-2 border-[#11150C] bg-[#FFF7DB] px-3 py-2 text-xs font-bold text-[#E63946]">
          Browser notifications are currently blocked. Allow notifications in your browser site settings to enable alerts.
        </p>
      )}

      {message && (
        <p
          role="status"
          className="mt-3 border-2 border-[#11150C] bg-[#1FAE54] px-3 py-2 text-xs font-bold text-white"
        >
          {message}
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="mt-3 border-2 border-[#11150C] bg-[#E63946] px-3 py-2 text-xs font-bold text-white"
        >
          {error}
        </p>
      )}

      {supported && (
        <div className="mt-4 flex flex-wrap gap-2">
          {pushStatus === 'enabled' ? (
            <button
              type="button"
              disabled={busy}
              onClick={handleDisable}
              className="kb-btn bg-white px-4 py-2 text-xs font-extrabold uppercase text-[#11150C] disabled:opacity-50"
            >
              {busy ? 'Disabling...' : 'Disable Notifications'}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || pushStatus === 'checking' || pushStatus === 'blocked'}
              onClick={handleEnable}
              className="kb-btn bg-[#1FAE54] px-4 py-2 text-xs font-extrabold uppercase text-white disabled:opacity-50"
            >
              {busy
                ? 'Enabling...'
                : pushStatus === 'checking'
                ? 'Checking...'
                : 'Enable Wicket Notifications'}
            </button>
          )}
          {pushStatus === 'error' && (
            <button
              type="button"
              disabled={busy}
              onClick={syncSubscriptionState}
              className="kb-btn bg-white px-4 py-2 text-xs font-extrabold uppercase text-[#11150C]"
            >
              Retry Check
            </button>
          )}
        </div>
      )}
    </section>
  );
}
