import { useEffect, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import {
  disableWicketNotifications,
  enableWicketNotifications,
  getCurrentPushSubscription,
  isPushSupported,
} from '../pwa/pushNotifications.js';

export function NotificationSettingsCard() {
  const { api, isAuthenticated } = useAuth();
  const supported = isPushSupported();
  const [permission, setPermission] = useState(() =>
    supported && typeof Notification !== 'undefined'
      ? Notification.permission
      : 'unsupported'
  );
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [loading, setLoading] = useState(supported && isAuthenticated);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!supported || !isAuthenticated) {
      return undefined;
    }
    let cancelled = false;
    Promise.all([
      getCurrentPushSubscription().catch(() => null),
      api.getMyPushSubscriptions().catch(() => ({ subscriptions: [] })),
    ])
      .then(([browserSub, serverRes]) => {
        if (cancelled) return;
        const serverEndpoints = new Set(
          (serverRes?.subscriptions || []).map((s) => s.endpoint)
        );
        setIsSubscribed(
          Boolean(browserSub?.endpoint && serverEndpoints.has(browserSub.endpoint))
        );
        setPermission(Notification.permission);
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [api, isAuthenticated, supported]);

  async function handleEnable() {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await enableWicketNotifications({ api });
      setPermission(res.permission);
      setIsSubscribed(true);
      setMessage('Wicket notifications enabled for this device.');
    } catch (err) {
      if (typeof Notification !== 'undefined') {
        setPermission(Notification.permission);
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
      setIsSubscribed(false);
      setMessage('Wicket notifications disabled on this device.');
    } catch (err) {
      setError(err.message || 'Unable to disable wicket notifications.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="kb-card mt-5 p-6" aria-label="Wicket Push Notifications">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-extrabold uppercase text-[#11150C]">
          Wicket Notifications
        </h2>
        <span
          className={`border-2 border-[#11150C] px-2.5 py-0.5 text-[11px] font-extrabold uppercase ${
            isSubscribed
              ? 'bg-[#1FAE54] text-white'
              : permission === 'denied'
              ? 'bg-[#E63946] text-white'
              : 'bg-[#FFC700] text-[#11150C]'
          }`}
        >
          {!supported
            ? 'Unsupported'
            : isSubscribed
            ? 'Enabled'
            : permission === 'denied'
            ? 'Blocked'
            : 'Not Enabled'}
        </span>
      </div>

      <p className="mt-2 text-xs font-medium leading-relaxed text-[#11150C]/80">
        Receive instant alerts whenever a wicket falls in a live match, even when the app is in the background.
      </p>

      {!supported && (
        <p className="mt-3 border-2 border-[#11150C] bg-[#FFF7DB] px-3 py-2 text-xs font-bold text-[#11150C]">
          Push notifications are not supported by this browser.
        </p>
      )}

      {supported && permission === 'denied' && (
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
          {!isSubscribed ? (
            <button
              type="button"
              disabled={busy || loading || permission === 'denied'}
              onClick={handleEnable}
              className="kb-btn bg-[#1FAE54] px-4 py-2 text-xs font-extrabold uppercase text-white disabled:opacity-50"
            >
              {busy ? 'Enabling...' : 'Enable Wicket Notifications'}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={handleDisable}
              className="kb-btn bg-white px-4 py-2 text-xs font-extrabold uppercase text-[#11150C] disabled:opacity-50"
            >
              {busy ? 'Disabling...' : 'Disable Notifications'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
