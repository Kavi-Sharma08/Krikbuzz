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

export async function getCurrentPushSubscription(
  serviceWorker = globalThis?.navigator?.serviceWorker
) {
  if (!serviceWorker) {
    return null;
  }
  const registration =
    typeof serviceWorker.getRegistration === 'function'
      ? await serviceWorker.getRegistration()
      : await serviceWorker.ready;
  if (!registration?.pushManager) {
    return null;
  }
  return registration.pushManager.getSubscription();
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

  let registration =
    typeof serviceWorker.getRegistration === 'function'
      ? await serviceWorker.getRegistration()
      : null;

  if (!registration) {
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
          5000
        )
      ),
    ]);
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
  if (!serviceWorker?.ready) {
    return { unsubscribed: false };
  }

  const registration = await serviceWorker.ready;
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
