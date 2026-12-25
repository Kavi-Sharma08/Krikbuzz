import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import vm from 'node:vm';
import { createApiClient } from '../src/api/apiClient.js';
import {
  disableWicketNotifications,
  enableWicketNotifications,
  isPushSupported,
  urlBase64ToUint8Array,
} from '../src/pwa/pushNotifications.js';

function loadSwPushContext() {
  const listeners = new Map();
  const shownNotifications = [];
  const openedWindows = [];
  const focusedClients = [];
  let windowClients = [];

  const context = {
    URL,
    self: null,
    location: { origin: 'https://krikbuzz.live' },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    registration: {
      async showNotification(title, options) {
        shownNotifications.push({ title, options });
      },
    },
    clients: {
      async matchAll() {
        return windowClients;
      },
      async openWindow(url) {
        openedWindows.push(url);
        return { url };
      },
    },
  };
  context.self = context;

  const code = fs.readFileSync(path.resolve('public/sw-push.js'), 'utf8');
  vm.runInNewContext(code, context);

  return {
    listeners,
    shownNotifications,
    openedWindows,
    focusedClients,
    setWindowClients(list) {
      windowClients = list;
    },
  };
}

describe('Frontend & Service Worker — Web Push wicket notifications', () => {
  test('sw-push.js handles valid push payload, malformed payload fallback, and safe notificationclick navigation', async () => {
    const sw = loadSwPushContext();
    const pushHandler = sw.listeners.get('push');
    const clickHandler = sw.listeners.get('notificationclick');
    assert.ok(pushHandler);
    assert.ok(clickHandler);

    // 1. Valid push payload
    let waitPromise = null;
    pushHandler({
      data: {
        text: () =>
          JSON.stringify({
            notificationId: 'm1-i1-12',
            title: 'WICKET! India lose a wicket!',
            body: 'Virat Kohli is dismissed. India 125/3.',
            url: '/matches/m1',
          }),
      },
      waitUntil(p) {
        waitPromise = p;
      },
    });
    await waitPromise;

    assert.equal(sw.shownNotifications.length, 1);
    assert.equal(sw.shownNotifications[0].title, 'WICKET! India lose a wicket!');
    assert.equal(sw.shownNotifications[0].options.tag, 'm1-i1-12');
    assert.equal(sw.shownNotifications[0].options.data.url, '/matches/m1');

    // 2. Malformed payload uses safe fallback without throwing
    pushHandler({
      data: { text: () => 'not-valid-json' },
      waitUntil(p) {
        waitPromise = p;
      },
    });
    await waitPromise;
    assert.equal(sw.shownNotifications.length, 2);
    assert.equal(sw.shownNotifications[1].options.data.url, '/matches');

    // 3. notificationclick blocks external URLs and opens safe path
    let closed = false;
    clickHandler({
      notification: {
        data: { url: 'https://evil.example.com/phish' },
        close() {
          closed = true;
        },
      },
      waitUntil(p) {
        waitPromise = p;
      },
    });
    await waitPromise;
    assert.equal(closed, true);
    assert.deepEqual(sw.openedWindows, ['/matches']);

    // 4. notificationclick focuses existing window and navigates to match URL
    const navigated = [];
    sw.setWindowClients([
      {
        url: 'https://krikbuzz.live/matches',
        async focus() {
          return {
            async navigate(target) {
              navigated.push(target);
            },
          };
        },
      },
    ]);
    clickHandler({
      notification: {
        data: { url: '/matches/demo-1' },
        close() {},
      },
      waitUntil(p) {
        waitPromise = p;
      },
    });
    await waitPromise;
    assert.deepEqual(navigated, ['/matches/demo-1']);
  });

  test('pushNotifications helper checks support, converts VAPID key, prevents duplicate subscriptions, handles denied permission, and unsubscribes', async () => {
    assert.equal(isPushSupported({}), false);
    assert.equal(
      isPushSupported({
        navigator: { serviceWorker: {} },
        PushManager: function () {},
        Notification: function () {},
      }),
      true
    );

    const bytes = urlBase64ToUint8Array('SGVsbG8');
    assert.ok(bytes instanceof Uint8Array);
    assert.equal(bytes.length, 5);

    // Denied permission is rejected cleanly
    await assert.rejects(
      () =>
        enableWicketNotifications({
          NotificationApi: { permission: 'denied' },
          serviceWorker: {},
        }),
      /blocked/i
    );

    // Explicit enable subscribes once and reuses existing subscription on repeat click
    let subscribeCalls = 0;
    let currentSub = null;
    const apiCalls = [];
    const mockApi = {
      async getPushVapidPublicKey() {
        return { publicKey: 'SGVsbG8' };
      },
      async subscribePush(sub) {
        apiCalls.push({ type: 'subscribe', sub });
      },
      async unsubscribePush(endpoint) {
        apiCalls.push({ type: 'unsubscribe', endpoint });
      },
    };
    const mockSw = {
      ready: Promise.resolve({
        pushManager: {
          async getSubscription() {
            return currentSub;
          },
          async subscribe() {
            subscribeCalls += 1;
            currentSub = {
              endpoint: 'https://push.example.com/sub-1',
              toJSON() {
                return {
                  endpoint: 'https://push.example.com/sub-1',
                  keys: { p256dh: 'k', auth: 'a' },
                };
              },
              async unsubscribe() {
                currentSub = null;
                return true;
              },
            };
            return currentSub;
          },
        },
      }),
    };

    const notifApi = {
      permission: 'default',
      async requestPermission() {
        return 'granted';
      },
    };

    await enableWicketNotifications({
      api: mockApi,
      NotificationApi: notifApi,
      serviceWorker: mockSw,
    });
    await enableWicketNotifications({
      api: mockApi,
      NotificationApi: { permission: 'granted' },
      serviceWorker: mockSw,
    });

    assert.equal(subscribeCalls, 1);

    const disableRes = await disableWicketNotifications({
      api: mockApi,
      serviceWorker: mockSw,
    });
    assert.equal(disableRes.unsubscribed, true);
    assert.equal(
      apiCalls.some(
        (c) =>
          c.type === 'unsubscribe' &&
          c.endpoint === 'https://push.example.com/sub-1'
      ),
      true
    );
  });

  test('apiClient calls notification endpoints with Bearer token', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { publicKey: 'abc', subscriptions: [] } }),
      };
    };

    try {
      const api = createApiClient({ getToken: () => 'jwt-1' });
      await api.getPushVapidPublicKey();
      await api.subscribePush({ endpoint: 'https://push.example.com/1', keys: { p256dh: 'p', auth: 'a' } });
      await api.getMyPushSubscriptions();
      await api.unsubscribePush('https://push.example.com/1');

      assert.ok(calls[0].url.endsWith('/api/notifications/vapid-public-key'));
      assert.ok(calls[1].url.endsWith('/api/notifications/subscribe'));
      assert.ok(calls[2].url.endsWith('/api/notifications/subscriptions'));
      assert.ok(calls[3].url.endsWith('/api/notifications/unsubscribe'));
      assert.equal(calls[1].options.headers.Authorization, 'Bearer jwt-1');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
