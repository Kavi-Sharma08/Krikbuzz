export const INITIAL_NOTIFICATION_STATE = {
  notifications: [],
  unreadCount: 0,
  nextCursor: null,
  hasMore: false,
  loadingInitial: false,
  loadingMore: false,
  loadedOnce: false,
  error: '',
  loadMoreError: '',
  toast: null,
};

export function formatUnreadBadge(count) {
  if (!count || count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

export function notificationReducer(state, action) {
  switch (action.type) {
    case 'RESET':
      return { ...INITIAL_NOTIFICATION_STATE };
    case 'SET_UNREAD_COUNT':
      return {
        ...state,
        unreadCount: Math.max(0, Number(action.payload) || 0),
      };
    case 'LOAD_INITIAL_START':
      return {
        ...state,
        loadingInitial: true,
        error: '',
      };
    case 'LOAD_INITIAL_SUCCESS': {
      const {
        notifications = [],
        nextCursor = null,
        hasMore = false,
        unreadCount = state.unreadCount,
      } = action.payload || {};
      return {
        ...state,
        notifications,
        nextCursor,
        hasMore: Boolean(hasMore),
        unreadCount: Math.max(0, Number(unreadCount) || 0),
        loadingInitial: false,
        loadedOnce: true,
        error: '',
        loadMoreError: '',
      };
    }
    case 'LOAD_INITIAL_ERROR':
      return {
        ...state,
        loadingInitial: false,
        error: action.payload || 'Failed to load notifications',
      };
    case 'LOAD_MORE_START':
      return {
        ...state,
        loadingMore: true,
        loadMoreError: '',
      };
    case 'LOAD_MORE_SUCCESS': {
      const {
        notifications = [],
        nextCursor = null,
        hasMore = false,
        unreadCount = state.unreadCount,
      } = action.payload || {};
      const existingIds = new Set(state.notifications.map((n) => n.id));
      const appended = notifications.filter((n) => n?.id && !existingIds.has(n.id));
      return {
        ...state,
        notifications: [...state.notifications, ...appended],
        nextCursor,
        hasMore: Boolean(hasMore),
        unreadCount: Math.max(0, Number(unreadCount) || 0),
        loadingMore: false,
        loadMoreError: '',
      };
    }
    case 'LOAD_MORE_ERROR':
      return {
        ...state,
        loadingMore: false,
        loadMoreError: action.payload || 'Failed to load more notifications',
      };
    case 'RECEIVE_WS_NOTIFICATION': {
      const item = action.payload;
      if (!item?.id) {
        return state;
      }
      if (state.notifications.some((n) => n.id === item.id)) {
        return state;
      }
      return {
        ...state,
        notifications: [item, ...state.notifications],
        unreadCount: item.isRead ? state.unreadCount : state.unreadCount + 1,
        toast: item,
      };
    }
    case 'MARK_READ': {
      const { id, unreadCount } = action.payload || {};
      let wasUnread = false;
      const notifications = state.notifications.map((n) => {
        if (n.id !== id) return n;
        if (!n.isRead) wasUnread = true;
        return { ...n, isRead: true, readAt: n.readAt || new Date().toISOString() };
      });
      return {
        ...state,
        notifications,
        unreadCount:
          unreadCount !== undefined
            ? Math.max(0, Number(unreadCount) || 0)
            : wasUnread
            ? Math.max(0, state.unreadCount - 1)
            : state.unreadCount,
      };
    }
    case 'MARK_ALL_READ':
      return {
        ...state,
        notifications: state.notifications.map((n) => ({
          ...n,
          isRead: true,
          readAt: n.readAt || new Date().toISOString(),
        })),
        unreadCount: 0,
      };
    case 'DELETE_NOTIFICATION': {
      const { id, unreadCount } = action.payload || {};
      const target = state.notifications.find((n) => n.id === id);
      const nextList = state.notifications.filter((n) => n.id !== id);
      return {
        ...state,
        notifications: nextList,
        unreadCount:
          unreadCount !== undefined
            ? Math.max(0, Number(unreadCount) || 0)
            : target && !target.isRead
            ? Math.max(0, state.unreadCount - 1)
            : state.unreadCount,
      };
    }
    case 'DISMISS_TOAST':
      return {
        ...state,
        toast: null,
      };
    default:
      return state;
  }
}
