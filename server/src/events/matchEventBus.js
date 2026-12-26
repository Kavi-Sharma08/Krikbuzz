import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { redisPubSub } from '../config/redis.js';

function matchChannel(matchId) {
  return `ball:${matchId}`;
}

function settlementChannel(matchId) {
  return `settled:${matchId}`;
}

function chatChannel(matchId) {
  return `chat:${matchId}`;
}

function commentaryChannel(matchId) {
  return `commentary:${matchId}`;
}

function inningsSummaryChannel(matchId) {
  return `innings_summary:${matchId}`;
}

function matchCompletedChannel(matchId) {
  return `match_completed:${matchId}`;
}

function matchResetChannel(matchId) {
  return `match_reset:${matchId}`;
}

function userNotificationChannel(userId) {
  return `notification:user:${userId}`;
}

export function createMatchEventBus({
  instanceId = crypto.randomUUID(),
  transport = null,
} = {}) {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);

  function dispatchRemoteEvent(envelope) {
    if (!envelope || typeof envelope !== 'object') {
      return;
    }

    // Remote events only fan out to local WebSocket listeners; never emit
    // local worker channels (e.g. ball:all) to avoid duplicate DB/push jobs.
    switch (envelope.type) {
      case 'ball':
        if (envelope.matchId && envelope.payload) {
          emitter.emit(matchChannel(envelope.matchId), envelope.payload);
        }
        break;
      case 'over_settled':
        if (envelope.matchId && envelope.payload) {
          emitter.emit(settlementChannel(envelope.matchId), envelope.payload);
        }
        break;
      case 'chat_message':
        if (envelope.matchId && envelope.payload) {
          emitter.emit(chatChannel(envelope.matchId), envelope.payload);
        }
        break;
      case 'commentary_ready':
        if (envelope.matchId && envelope.payload) {
          emitter.emit(commentaryChannel(envelope.matchId), envelope.payload);
        }
        break;
      case 'innings_summary_ready':
        if (envelope.matchId && envelope.payload) {
          emitter.emit(inningsSummaryChannel(envelope.matchId), envelope.payload);
        }
        break;
      case 'match_completed':
        if (envelope.matchId && envelope.payload) {
          emitter.emit(matchCompletedChannel(envelope.matchId), envelope.payload);
        }
        break;
      case 'match_reset':
        if (envelope.matchId && envelope.payload) {
          emitter.emit(matchResetChannel(envelope.matchId), envelope.payload);
        }
        break;
      case 'user_notification':
        if (envelope.userId && envelope.payload) {
          emitter.emit(userNotificationChannel(envelope.userId), envelope.payload);
        }
        break;
      default:
        break;
    }
  }

  if (transport && typeof transport.setRemoteEventHandler === 'function') {
    transport.setRemoteEventHandler(dispatchRemoteEvent);
  }

  function forwardToTransport(event) {
    if (transport && typeof transport.publish === 'function') {
      Promise.resolve(transport.publish(event)).catch(() => {});
    }
  }

  function publishBallEvent(ballEvent) {
    if (!ballEvent?.matchId) {
      return;
    }
    emitter.emit(matchChannel(ballEvent.matchId), ballEvent);
    emitter.emit('ball:all', ballEvent);
    forwardToTransport({
      type: 'ball',
      matchId: ballEvent.matchId,
      seq: ballEvent.seq ?? null,
      payload: ballEvent,
    });
  }

  function subscribeToAllBallEvents(listener) {
    emitter.on('ball:all', listener);
    return () => {
      emitter.off('ball:all', listener);
    };
  }

  function subscribeToMatchBalls(matchId, listener) {
    const channel = matchChannel(matchId);
    emitter.on(channel, listener);
    return () => {
      emitter.off(channel, listener);
    };
  }

  function publishOverSettled(settlement) {
    if (!settlement?.matchId) {
      return;
    }
    emitter.emit(settlementChannel(settlement.matchId), settlement);
    forwardToTransport({
      type: 'over_settled',
      matchId: settlement.matchId,
      seq: settlement.overNumber ?? null,
      payload: settlement,
    });
  }

  function subscribeToMatchSettlements(matchId, listener) {
    const channel = settlementChannel(matchId);
    emitter.on(channel, listener);
    return () => {
      emitter.off(channel, listener);
    };
  }

  function publishChatMessage(message) {
    if (!message?.matchId) {
      return;
    }
    emitter.emit(chatChannel(message.matchId), message);
    forwardToTransport({
      type: 'chat_message',
      matchId: message.matchId,
      payload: message,
    });
  }

  function subscribeToMatchChat(matchId, listener) {
    const channel = chatChannel(matchId);
    emitter.on(channel, listener);
    return () => {
      emitter.off(channel, listener);
    };
  }

  function publishCommentaryReady(commentary) {
    if (!commentary?.matchId) {
      return;
    }
    emitter.emit(commentaryChannel(commentary.matchId), commentary);
    forwardToTransport({
      type: 'commentary_ready',
      matchId: commentary.matchId,
      seq: commentary.seq ?? null,
      payload: commentary,
    });
  }

  function subscribeToMatchCommentary(matchId, listener) {
    const channel = commentaryChannel(matchId);
    emitter.on(channel, listener);
    return () => {
      emitter.off(channel, listener);
    };
  }

  function publishInningsSummaryReady(summaryEvent) {
    if (!summaryEvent?.matchId) {
      return;
    }
    emitter.emit(inningsSummaryChannel(summaryEvent.matchId), summaryEvent);
    forwardToTransport({
      type: 'innings_summary_ready',
      matchId: summaryEvent.matchId,
      payload: summaryEvent,
    });
  }

  function subscribeToMatchInningsSummaries(matchId, listener) {
    const channel = inningsSummaryChannel(matchId);
    emitter.on(channel, listener);
    return () => {
      emitter.off(channel, listener);
    };
  }

  function publishMatchCompleted(event) {
    if (!event?.matchId) {
      return;
    }
    emitter.emit(matchCompletedChannel(event.matchId), event);
    forwardToTransport({
      type: 'match_completed',
      matchId: event.matchId,
      payload: event,
    });
  }

  function subscribeToMatchCompleted(matchId, listener) {
    const channel = matchCompletedChannel(matchId);
    emitter.on(channel, listener);
    return () => {
      emitter.off(channel, listener);
    };
  }

  function publishMatchReset(event) {
    if (!event?.matchId) {
      return;
    }
    emitter.emit(matchResetChannel(event.matchId), event);
    forwardToTransport({
      type: 'match_reset',
      matchId: event.matchId,
      payload: event,
    });
  }

  function subscribeToMatchReset(matchId, listener) {
    const channel = matchResetChannel(matchId);
    emitter.on(channel, listener);
    return () => {
      emitter.off(channel, listener);
    };
  }

  function publishUserNotification(userId, notification) {
    if (!userId || !notification) {
      return;
    }
    emitter.emit(userNotificationChannel(userId), notification);
    forwardToTransport({
      type: 'user_notification',
      userId,
      matchId: notification.matchId ?? null,
      seq: notification.ballEventSeq ?? null,
      payload: notification,
    });
  }

  function subscribeToUserNotifications(userId, listener) {
    const channel = userNotificationChannel(userId);
    emitter.on(channel, listener);
    return () => {
      emitter.off(channel, listener);
    };
  }

  return {
    instanceId,
    dispatchRemoteEvent,
    publishBallEvent,
    subscribeToAllBallEvents,
    subscribeToMatchBalls,
    publishOverSettled,
    subscribeToMatchSettlements,
    publishChatMessage,
    subscribeToMatchChat,
    publishCommentaryReady,
    subscribeToMatchCommentary,
    publishInningsSummaryReady,
    subscribeToMatchInningsSummaries,
    publishMatchCompleted,
    subscribeToMatchCompleted,
    publishMatchReset,
    subscribeToMatchReset,
    publishUserNotification,
    subscribeToUserNotifications,
  };
}

export const defaultMatchEventBus = createMatchEventBus({
  instanceId: redisPubSub.instanceId,
  transport: redisPubSub,
});

export const {
  dispatchRemoteEvent,
  publishBallEvent,
  subscribeToAllBallEvents,
  subscribeToMatchBalls,
  publishOverSettled,
  subscribeToMatchSettlements,
  publishChatMessage,
  subscribeToMatchChat,
  publishCommentaryReady,
  subscribeToMatchCommentary,
  publishInningsSummaryReady,
  subscribeToMatchInningsSummaries,
  publishMatchCompleted,
  subscribeToMatchCompleted,
  publishMatchReset,
  subscribeToMatchReset,
  publishUserNotification,
  subscribeToUserNotifications,
} = defaultMatchEventBus;
