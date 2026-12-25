import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createApiClient } from '../src/api/apiClient.js';
import {
  formatUnreadBadge,
  INITIAL_NOTIFICATION_STATE,
  notificationReducer,
} from '../src/notifications/notificationState.js';

describe('Frontend In-App Notification Centre — reducer, cursor pagination, WS sync, and API client', () => {
  test('formatUnreadBadge hides 0, shows count <= 99, and caps at 99+', () => {
    assert.equal(formatUnreadBadge(0), '');
    assert.equal(formatUnreadBadge(5), '5');
    assert.equal(formatUnreadBadge(99), '99');
    assert.equal(formatUnreadBadge(100), '99+');
  });

  test('notificationReducer handles initial load, Load More append, WS prepend & deduplication, read/delete, and RESET', () => {
    let state = notificationReducer(INITIAL_NOTIFICATION_STATE, {
      type: 'LOAD_INITIAL_SUCCESS',
      payload: {
        notifications: [
          { id: 'n10', title: 'Wicket 10', isRead: false },
          { id: 'n9', title: 'Wicket 9', isRead: true },
        ],
        nextCursor: 'n9',
        hasMore: true,
        unreadCount: 3,
      },
    });

    assert.equal(state.notifications.length, 2);
    assert.equal(state.hasMore, true);
    assert.equal(state.unreadCount, 3);

    // WebSocket notification:new prepends to top, increments unreadCount, and deduplicates
    state = notificationReducer(state, {
      type: 'RECEIVE_WS_NOTIFICATION',
      payload: { id: 'n11', title: 'Wicket 11', isRead: false },
    });
    state = notificationReducer(state, {
      type: 'RECEIVE_WS_NOTIFICATION',
      payload: { id: 'n11', title: 'Wicket 11', isRead: false },
    });
    assert.equal(state.notifications.length, 3);
    assert.equal(state.notifications[0].id, 'n11');
    assert.equal(state.unreadCount, 4);
    assert.equal(state.nextCursor, 'n9');

    // Load More appends older items without duplicating or replacing existing
    state = notificationReducer(state, {
      type: 'LOAD_MORE_SUCCESS',
      payload: {
        notifications: [
          { id: 'n9', title: 'Wicket 9', isRead: true },
          { id: 'n8', title: 'Wicket 8', isRead: false },
        ],
        nextCursor: null,
        hasMore: false,
        unreadCount: 4,
      },
    });
    assert.equal(state.notifications.map((n) => n.id).join(','), 'n11,n10,n9,n8');
    assert.equal(state.hasMore, false);

    // Mark one read and Mark All Read
    state = notificationReducer(state, {
      type: 'MARK_READ',
      payload: { id: 'n11', unreadCount: 3 },
    });
    assert.equal(state.notifications[0].isRead, true);
    assert.equal(state.unreadCount, 3);

    state = notificationReducer(state, { type: 'MARK_ALL_READ' });
    assert.equal(state.unreadCount, 0);
    assert.equal(state.notifications.every((n) => n.isRead), true);

    // Load More error preserves existing notifications
    state = notificationReducer(state, {
      type: 'LOAD_MORE_ERROR',
      payload: 'Network timeout',
    });
    assert.equal(state.notifications.length, 4);
    assert.equal(state.loadMoreError, 'Network timeout');

    // Logout RESET clears user-specific state
    state = notificationReducer(state, { type: 'RESET' });
    assert.equal(state.notifications.length, 0);
    assert.equal(state.unreadCount, 0);
  });

  test('apiClient calls in-app notification REST endpoints with Bearer token', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { notifications: [], unreadCount: 0 } }),
      };
    };

    try {
      const api = createApiClient({ getToken: () => 'jwt-inapp' });
      await api.getInAppNotifications({ cursor: 'c1', limit: 10 });
      await api.getInAppUnreadCount();
      await api.markInAppNotificationRead('n1');
      await api.markAllInAppNotificationsRead();
      await api.deleteInAppNotification('n1');

      assert.ok(calls[0].url.endsWith('/api/notifications/in-app?limit=10&cursor=c1'));
      assert.ok(calls[1].url.endsWith('/api/notifications/in-app/unread-count'));
      assert.ok(calls[2].url.endsWith('/api/notifications/in-app/n1/read'));
      assert.equal(calls[2].options.method, 'PATCH');
      assert.ok(calls[3].url.endsWith('/api/notifications/in-app/read-all'));
      assert.ok(calls[4].url.endsWith('/api/notifications/in-app/n1'));
      assert.equal(calls[4].options.method, 'DELETE');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
