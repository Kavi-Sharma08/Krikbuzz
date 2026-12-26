export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isPushSupported(win = globalThis) {
  const nav = win?.navigator;
  return Boolean(
    nav &&
      'serviceWorker' in nav &&
      'PushManager' in win &&
      'Notification' in win
  );
}

async function resolveServiceWorkerRegistration(serviceWorker, timeoutMs = 5000) {
  if (!serviceWorker) {
    return null;
  }

  let registration =
    typeof serviceWorker.getRegistration === 'function'
      ? await serviceWorker.getRegistration()
      : null;

  if (!registration && serviceWorker.ready) {
    registration = await Promise.race([
      serviceWorker.ready,
      new Promise((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                'Service worker is not active yet. Please reload the page and try again.'
              )
            ),
          timeoutMs
        )
      ),
    ]);
  }

  return registration || null;
}

export async function getCurrentPushSubscription(
  serviceWorker = globalThis?.navigator?.serviceWorker
) {
  if (!serviceWorker) {
    return null;
  }
  const registration = await resolveServiceWorkerRegistration(serviceWorker, 3000).catch(
    () => null
  );
  if (!registration?.pushManager) {
    return null;
  }
  return registration.pushManager.getSubscription();
}

export async function restorePushSubscriptionState({
  api,
  supported = isPushSupported(),
  NotificationApi = globalThis.Notification,
  serviceWorker = globalThis?.navigator?.serviceWorker,
} = {}) {
  if (!supported || !NotificationApi || !serviceWorker) {
    return {
      status: 'unsupported',
      permission: 'unsupported',
      isSubscribed: false,
    };
  }

  const permission = NotificationApi.permission;
  if (permission === 'denied') {
    return {
      status: 'blocked',
      permission: 'denied',
      isSubscribed: false,
    };
  }

  try {
    const [browserSub, serverRes] = await Promise.all([
      getCurrentPushSubscription(serviceWorker),
      api.getMyPushSubscriptions(),
    ]);

    const serverEndpoints = new Set(
      (serverRes?.subscriptions || []).map((s) => s.endpoint)
    );

    if (browserSub?.endpoint) {
      if (serverEndpoints.has(browserSub.endpoint)) {
        return {
          status: 'enabled',
          permission,
          isSubscribed: true,
          endpoint: browserSub.endpoint,
        };
      }

      if (permission === 'granted') {
        const json =
          typeof browserSub.toJSON === 'function'
            ? browserSub.toJSON()
            : browserSub;
        await api.subscribePush(json);
        return {
          status: 'enabled',
          permission,
          isSubscribed: true,
          endpoint: browserSub.endpoint,
          reconciled: true,
        };
      }
    }

    return {
      status: 'not_enabled',
      permission,
      isSubscribed: false,
    };
  } catch (err) {
    return {
      status: 'error',
      permission,
      isSubscribed: false,
      error: err?.message || 'Unable to verify notification subscription state.',
    };
  }
}

export async function enableWicketNotifications({
  api,
  NotificationApi = globalThis.Notification,
  serviceWorker = globalThis?.navigator?.serviceWorker,
} = {}) {
  if (!NotificationApi || !serviceWorker) {
    throw new Error('Push notifications are not supported in this browser.');
  }

  let permission = NotificationApi.permission;
  if (permission === 'default') {
    permission = await NotificationApi.requestPermission();
  }
  if (permission !== 'granted') {
    const err = new Error(
      permission === 'denied'
        ? 'Notification permission is blocked in your browser settings.'
        : 'Notification permission was not granted.'
    );
    err.permission = permission;
    throw err;
  }

  const { publicKey } = await api.getPushVapidPublicKey();
  if (!publicKey) {
    throw new Error('Server push public key is unavailable.');
  }

  const registration = await resolveServiceWorkerRegistration(serviceWorker, 5000);
  if (!registration?.pushManager) {
    throw new Error('Service worker is not active yet. Please reload the page and try again.');
  }

  let subscription = await registration.pushManager.getSubscription();

  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }

  const json =
    typeof subscription.toJSON === 'function'
      ? subscription.toJSON()
      : subscription;

  await api.subscribePush(json);
  return { permission, subscription: json };
}

export async function disableWicketNotifications({
  api,
  serviceWorker = globalThis?.navigator?.serviceWorker,
} = {}) {
  if (!serviceWorker) {
    return { unsubscribed: false };
  }

  const registration = await resolveServiceWorkerRegistration(serviceWorker, 3000).catch(
    () => null
  );
  if (!registration?.pushManager) {
    return { unsubscribed: false };
  }

  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    return { unsubscribed: false };
  }

  const endpoint = subscription.endpoint;
  await subscription.unsubscribe();
  if (endpoint) {
    await api.unsubscribePush(endpoint);
  }
  return { unsubscribed: true, endpoint };
}
