export const MAX_CHAT_LENGTH = 500;

export function isOwnChatMessage(message, currentUserId) {
  return Boolean(
    currentUserId &&
      message?.senderId &&
      message.senderId === currentUserId
  );
}

export function mergeChatMessages(existing, incoming) {
  const map = new Map();
  for (const msg of existing) {
    if (msg?.id) {
      map.set(msg.id, msg);
    }
  }
  for (const msg of incoming) {
    if (msg?.id) {
      map.set(msg.id, msg);
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    const timeDiff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return a.id.localeCompare(b.id);
  });
}

export function getChatErrorFeedback(error) {
  if (!error) {
    return '';
  }
  if (error.status === 429 || error.code === 'CHAT_RATE_LIMITED') {
    return 'You are sending messages too fast (max 5 messages per 10 seconds). Please wait a moment.';
  }
  if (error.status === 422 || error.code === 'MODERATION_BLOCKED') {
    return 'Your message was blocked by moderation and was not sent.';
  }
  if (error.status === 503 || error.code === 'MODERATION_UNAVAILABLE') {
    return 'Chat moderation is temporarily unavailable. Please try again shortly.';
  }
  return error.message || 'Failed to send message';
}
