import { useEffect, useRef, useState } from 'react';
import { formatUnreadBadge } from '../notifications/notificationState.js';
import { useInAppNotifications } from '../notifications/useInAppNotifications.js';

function formatRelativeTime(iso) {
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function NotificationBell({ onNavigateMatch }) {
  const {
    notifications,
    unreadCount,
    hasMore,
    loadingInitial,
    loadingMore,
    loadedOnce,
    error,
    loadMoreError,
    toast,
    loadInitial,
    loadMore,
    markRead,
    markAllRead,
    deleteNotification,
    dismissToast,
  } = useInAppNotifications();

  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    function handleOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  function handleToggle() {
    const next = !open;
    setOpen(next);
    if (next && !loadedOnce) {
      loadInitial();
    }
  }

  function handleSelectNotification(item) {
    if (!item.isRead) {
      markRead(item.id);
    }
    setOpen(false);
    onNavigateMatch(item.matchId);
  }

  const badgeText = formatUnreadBadge(unreadCount);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : 'Notifications'
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        className="kb-btn relative flex items-center justify-center bg-[#FFF7DB] px-2.5 py-1.5 text-[#11150C]"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-4 w-4"
          aria-hidden="true"
        >
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {badgeText && (
          <span
            data-testid="notification-unread-badge"
            className="ml-1.5 border border-[#11150C] bg-[#E63946] px-1.5 py-0.5 font-mono text-[10px] font-extrabold leading-none text-white"
          >
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="In-app notifications"
          className="kb-card fixed inset-x-3 top-16 z-50 max-h-[80vh] overflow-hidden bg-white sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b-[3px] border-[#11150C] bg-[#11150C] px-4 py-2.5 text-[#FFF7DB]">
            <h2 className="font-display text-sm font-extrabold uppercase tracking-wide text-[#FFC700]">
              Notifications
            </h2>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="border border-[#FFF7DB] bg-[#1FAE54] px-2.5 py-1 text-[11px] font-extrabold uppercase text-white"
              >
                Mark All as Read
              </button>
            )}
          </div>

          <div className="max-h-[60vh] overflow-y-auto divide-y-2 divide-[#11150C]/15">
            {loadingInitial && (
              <div className="space-y-2 p-4" role="status" aria-busy="true">
                <div className="h-14 animate-pulse border-2 border-[#11150C]/20 bg-[#FFF7DB]" />
                <div className="h-14 animate-pulse border-2 border-[#11150C]/20 bg-[#FFF7DB]" />
              </div>
            )}

            {error && !loadingInitial && (
              <div role="alert" className="bg-[#E63946] p-4 text-xs font-bold text-white">
                <p>{error}</p>
                <button
                  type="button"
                  onClick={loadInitial}
                  className="kb-btn mt-2 bg-white px-3 py-1 text-[11px] font-extrabold uppercase text-[#11150C]"
                >
                  Retry
                </button>
              </div>
            )}

            {!loadingInitial && !error && notifications.length === 0 && (
              <p className="p-6 text-center text-xs font-bold text-[#11150C]/70">
                No wicket notifications yet.
              </p>
            )}

            {notifications.map((item) => (
              <div
                key={item.id}
                className={`flex items-start gap-2.5 px-4 py-3 ${
                  item.isRead ? 'bg-white' : 'bg-[#FFF7DB]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center border-2 border-[#11150C] text-[10px] font-extrabold ${
                    item.isRead
                      ? 'bg-[#FFF7DB] text-[#11150C]'
                      : 'bg-[#E63946] text-white'
                  }`}
                >
                  W
                </span>

                <button
                  type="button"
                  onClick={() => handleSelectNotification(item)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="text-xs font-extrabold text-[#11150C]">
                    {item.title}
                  </p>
                  {item.matchTitle && (
                    <p className="text-[11px] font-bold text-[#1FAE54]">
                      {item.matchTitle}
                    </p>
                  )}
                  <p className="mt-0.5 text-xs font-medium text-[#11150C]/85">
                    {item.message}
                  </p>
                  <p className="mt-1 tabular-nums text-[10px] font-bold text-[#11150C]/55">
                    {formatRelativeTime(item.createdAt)}
                    {!item.isRead ? ' · Unread' : ''}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => deleteNotification(item.id)}
                  aria-label="Delete notification"
                  className="shrink-0 px-1.5 py-0.5 text-xs font-extrabold text-[#11150C]/50 hover:text-[#E63946]"
                >
                  ×
                </button>
              </div>
            ))}

            {loadMoreError && (
              <div
                role="alert"
                className="bg-[#E63946] px-4 py-2 text-xs font-bold text-white"
              >
                {loadMoreError}
              </div>
            )}

            {hasMore && (
              <div className="p-3 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={loadMore}
                  className="kb-btn w-full bg-[#FFC700] px-4 py-2 text-xs font-extrabold uppercase text-[#11150C] disabled:opacity-50"
                >
                  {loadingMore ? 'Loading...' : 'Load More Notifications'}
                </button>
              </div>
            )}

            {!hasMore && notifications.length > 0 && !loadingInitial && (
              <p className="px-4 py-2.5 text-center text-[11px] font-bold text-[#11150C]/55">
                All notifications loaded
              </p>
            )}
          </div>
        </div>
      )}

      {toast && !open && (
        <div
          role="status"
          aria-live="polite"
          className="kb-card fixed bottom-4 right-4 z-50 max-w-xs bg-[#FFC700] p-3 text-[#11150C]"
        >
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                dismissToast();
                handleSelectNotification(toast);
              }}
              className="text-left"
            >
              <p className="text-xs font-extrabold uppercase text-[#E63946]">
                {toast.title}
              </p>
              <p className="mt-0.5 text-xs font-bold">{toast.message}</p>
            </button>
            <button
              type="button"
              onClick={dismissToast}
              aria-label="Dismiss notification toast"
              className="text-xs font-extrabold"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
