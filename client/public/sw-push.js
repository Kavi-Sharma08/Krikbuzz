function parsePushPayload(rawText) {
  const fallback = {
    title: 'WICKET! Krikbuzz Live',
    body: 'A wicket has fallen in the live match.',
    url: '/matches',
    tag: 'krikbuzz-wicket',
  };

  if (!rawText || typeof rawText !== 'string') {
    return fallback;
  }

  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object') {
      return fallback;
    }

    const title =
      typeof parsed.title === 'string' && parsed.title.trim()
        ? parsed.title.trim()
        : fallback.title;
    const body =
      typeof parsed.body === 'string' && parsed.body.trim()
        ? parsed.body.trim()
        : fallback.body;
    const tag =
      typeof parsed.notificationId === 'string' && parsed.notificationId.trim()
        ? parsed.notificationId.trim()
        : fallback.tag;

    return {
      title,
      body,
      tag,
      url: resolveSafeTargetUrl(parsed.url),
    };
  } catch {
    return fallback;
  }
}

function resolveSafeTargetUrl(candidateUrl) {
  if (typeof candidateUrl !== 'string' || !candidateUrl.trim()) {
    return '/matches';
  }
  const trimmed = candidateUrl.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, self.location.origin);
    if (parsed.origin === self.location.origin) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    // Fall through to safe default
  }
  return '/matches';
}

self.addEventListener('push', (event) => {
  const rawText = event.data ? event.data.text() : '';
  const payload = parsePushPayload(rawText);

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192x192.png',
      badge: '/icons/icon-maskable-192x192.png',
      tag: payload.tag,
      data: { url: payload.url },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = resolveSafeTargetUrl(event.notification?.data?.url);

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if (client.url.startsWith(self.location.origin)) {
            return client.focus().then((focused) => {
              if (focused && 'navigate' in focused) {
                return focused.navigate(targetPath);
              }
              return focused;
            });
          }
        }
        return self.clients.openWindow(targetPath);
      })
  );
});
