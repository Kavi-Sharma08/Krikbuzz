import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import {
  getChatErrorFeedback,
  isOwnChatMessage,
  MAX_CHAT_LENGTH,
  mergeChatMessages,
} from '../utils/chat.js';

function formatMessageTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function ChatPanel({
  matchId,
  matchTitle,
  incomingChatMessages,
  connectionStatus,
}) {
  const { api, user } = useAuth();
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  const listRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const prevConnectionRef = useRef(connectionStatus);

  function scrollToBottom() {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }

  // Load initial recent approved messages and recover after WS reconnect.
  useEffect(() => {
    let cancelled = false;
    const wasReconnecting =
      prevConnectionRef.current === 'reconnecting' && connectionStatus === 'live';
    prevConnectionRef.current = connectionStatus;

    if (messages.length > 0 && !wasReconnecting) {
      return undefined;
    }

    api
      .getMatchChat(matchId, { limit: 50 })
      .then((res) => {
        if (cancelled) {
          return;
        }
        setMessages((prev) => mergeChatMessages(prev, res.messages || []));
        if (!wasReconnecting) {
          setHasMore(Boolean(res.pagination?.hasMore));
          setNextBefore(res.pagination?.nextBefore ?? null);
          requestAnimationFrame(scrollToBottom);
        }
        setError('');
      })
      .catch((err) => {
        if (!cancelled) {
          setError(getChatErrorFeedback(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [api, matchId, connectionStatus, messages.length]);

  const displayedMessages = useMemo(
    () => mergeChatMessages(messages, incomingChatMessages || []),
    [messages, incomingChatMessages]
  );

  // Auto-scroll on incoming WebSocket chat messages only if user is near the bottom.
  useEffect(() => {
    if (!incomingChatMessages?.length) {
      return;
    }
    if (isNearBottomRef.current) {
      requestAnimationFrame(scrollToBottom);
    }
  }, [incomingChatMessages]);

  function handleScroll() {
    const el = listRef.current;
    if (!el) {
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 48;
  }

  async function handleLoadOlder() {
    if (!hasMore || !nextBefore || loadingOlder) {
      return;
    }
    const el = listRef.current;
    const prevScrollHeight = el ? el.scrollHeight : 0;
    const prevScrollTop = el ? el.scrollTop : 0;

    setLoadingOlder(true);
    try {
      const res = await api.getMatchChat(matchId, { before: nextBefore, limit: 50 });
      setMessages((prev) => mergeChatMessages(res.messages || [], prev));
      setHasMore(Boolean(res.pagination?.hasMore));
      setNextBefore(res.pagination?.nextBefore ?? null);
      requestAnimationFrame(() => {
        if (el) {
          const delta = el.scrollHeight - prevScrollHeight;
          el.scrollTop = prevScrollTop + delta;
        }
      });
    } catch (err) {
      setError(getChatErrorFeedback(err));
    } finally {
      setLoadingOlder(false);
    }
  }

  async function handleSend(event) {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending) {
      return;
    }

    setSending(true);
    setError('');
    try {
      const res = await api.sendChatMessage(matchId, { text: trimmed });
      if (res?.message) {
        setMessages((prev) => mergeChatMessages(prev, [res.message]));
      }
      setText('');
      isNearBottomRef.current = true;
      requestAnimationFrame(scrollToBottom);
    } catch (err) {
      setError(getChatErrorFeedback(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="kb-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-[3px] border-[#11150C] bg-[#11150C] px-4 py-3 text-[#FFF7DB]">
        <div>
          <h2 className="font-display text-base font-extrabold uppercase tracking-tight">
            Live Fan Chat
          </h2>
          <p className="text-xs font-medium text-[#FFF7DB]/80">{matchTitle}</p>
        </div>
        <span className="border-2 border-[#FFF7DB] bg-[#1FAE54] px-2.5 py-0.5 text-[11px] font-extrabold uppercase text-white">
          AI Moderated
        </span>
      </div>

      {hasMore && (
        <div className="border-b-2 border-[#11150C] bg-[#FFF7DB] px-4 py-2 text-center">
          <button
            type="button"
            disabled={loadingOlder}
            onClick={handleLoadOlder}
            className="kb-btn bg-white px-3 py-1 text-xs font-extrabold uppercase disabled:opacity-50"
          >
            {loadingOlder ? 'Loading older...' : 'Load older messages'}
          </button>
        </div>
      )}

      <div
        ref={listRef}
        onScroll={handleScroll}
        className="h-80 space-y-2.5 overflow-y-auto bg-white p-4"
      >
        {loading ? (
          <p className="text-sm font-bold text-[#11150C]/70">Loading chat...</p>
        ) : displayedMessages.length === 0 ? (
          <p className="text-sm font-medium text-[#11150C]/70">
            No messages yet. Start the match conversation!
          </p>
        ) : (
          displayedMessages.map((msg) => {
            const isOwn = isOwnChatMessage(msg, user?.id);
            return (
              <div
                key={msg.id}
                className={`flex ${isOwn ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] border-2 border-[#11150C] px-3 py-2 shadow-[3px_3px_0_#11150C] sm:max-w-[75%] ${
                    isOwn
                      ? 'bg-[#1FAE54] text-white'
                      : 'bg-[#FFF7DB] text-[#11150C]'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span
                      className={`min-w-0 break-words text-xs font-extrabold ${
                        isOwn ? 'text-[#FFF7DB]' : 'text-[#11150C]'
                      }`}
                    >
                      {isOwn ? 'You' : msg.senderName}
                    </span>
                    <span
                      className={`tabular-nums shrink-0 text-[11px] font-medium ${
                        isOwn ? 'text-white/85' : 'text-[#11150C]/65'
                      }`}
                    >
                      {formatMessageTime(msg.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 break-words text-sm font-medium">
                    {msg.text}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="border-t-2 border-[#11150C] bg-[#E63946] px-4 py-2 text-xs font-bold text-white sm:text-sm"
        >
          {error}
        </div>
      )}

      <form
        onSubmit={handleSend}
        className="border-t-[3px] border-[#11150C] bg-[#FFF7DB] p-3 sm:p-4"
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={text}
            maxLength={MAX_CHAT_LENGTH}
            onChange={(e) => setText(e.target.value)}
            placeholder="Share your reaction to the match..."
            aria-label="Fan chat message"
            className="kb-input flex-1 px-3 py-2 text-sm font-medium"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            className="kb-btn bg-[#1FAE54] px-5 py-2 text-sm font-extrabold uppercase text-white disabled:opacity-50"
          >
            {sending ? 'Sending...' : 'Send'}
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[11px] font-bold text-[#11150C]/65">
          <span>Max 5 messages per 10 seconds · Be respectful</span>
          <span className="tabular-nums">
            {text.length}/{MAX_CHAT_LENGTH}
          </span>
        </div>
      </form>
    </section>
  );
}
