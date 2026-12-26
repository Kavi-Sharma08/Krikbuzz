import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { defaultMatchEventBus } from '../events/matchEventBus.js';
import { BALL_EVENT_SELECT } from '../services/match.service.js';
import { verifyAccessToken } from '../utils/jwt.js';

const uuidSchema = z.string().uuid();

function formatBallMessage(event) {
  return {
    type: 'ball',
    data: {
      matchId: event.matchId,
      inningsId: event.inningsId,
      seq: event.seq,
      overNumber: event.overNumber,
      ballNumber: event.ballNumber,
      batterRuns: event.batterRuns,
      wideRuns: event.wideRuns,
      noBallRuns: event.noBallRuns,
      byeRuns: event.byeRuns,
      legByeRuns: event.legByeRuns,
      penaltyRuns: event.penaltyRuns,
      totalRuns: event.totalRuns,
      isLegal: event.isLegal,
      dismissalType: event.dismissalType,
      strikerId: event.strikerId ?? null,
      nonStrikerId: event.nonStrikerId ?? null,
      bowlerId: event.bowlerId ?? null,
      dismissedPlayerId: event.dismissedPlayerId ?? null,
      fielderId: event.fielderId ?? null,
      createdAt:
        event.createdAt instanceof Date
          ? event.createdAt.toISOString()
          : event.createdAt,
    },
  };
}

function parseConnectionParams(requestUrl) {
  const url = new URL(requestUrl, 'http://localhost');
  if (url.pathname === '/ws/notifications') {
    const token = url.searchParams.get('token') ?? '';
    return { isWsPath: true, mode: 'notifications', token };
  }

  if (url.pathname !== '/ws') {
    return { isWsPath: false };
  }

  const matchId = url.searchParams.get('matchId') ?? '';
  if (!uuidSchema.safeParse(matchId).success) {
    return {
      isWsPath: true,
      mode: 'match',
      error: { code: 'INVALID_MATCH_ID', message: 'matchId must be a valid UUID' },
    };
  }

  const rawSince = url.searchParams.get('since');
  let since = 0;
  if (rawSince !== null && rawSince !== '') {
    if (!/^\d+$/.test(rawSince)) {
      return {
        isWsPath: true,
        mode: 'match',
        error: { code: 'INVALID_SINCE', message: 'since must be a non-negative integer' },
      };
    }
    since = Number(rawSince);
  }

  return { isWsPath: true, mode: 'match', matchId, since };
}

export function attachMatchWebSocket(httpServer, options = {}) {
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 30000;
  const maxBufferedAmount = options.maxBufferedAmount ?? 1024 * 1024;
  const maxBufferSize = options.maxBufferSize ?? 500;
  const replayBatchSize = options.replayBatchSize ?? 200;
  const maxConnections = options.maxConnections ?? 1000;
  const maxPayload = options.maxPayload ?? 16 * 1024;
  const onBeforeReplay = options.onBeforeReplay ?? null;
  const eventBus = options.eventBus ?? defaultMatchEventBus;

  const wss = new WebSocketServer({ noServer: true, maxPayload });
  const clients = new Set();
  const serializedBallCache = new WeakMap();

  function serializeBallEvent(event) {
    if (event && typeof event === 'object') {
      let cached = serializedBallCache.get(event);
      if (!cached) {
        cached = JSON.stringify(formatBallMessage(event));
        serializedBallCache.set(event, cached);
      }
      return cached;
    }
    return JSON.stringify(formatBallMessage(event));
  }

  function sendRaw(ws, serialized) {
    if (ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (ws.bufferedAmount > maxBufferedAmount) {
      ws.close(1008, 'Slow client');
      return false;
    }
    ws.send(serialized);
    return true;
  }

  function sendJson(ws, payload) {
    return sendRaw(ws, JSON.stringify(payload));
  }

  function rejectWithError(ws, code, message, closeCode = 1008) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'error', error: { code, message } }));
    }
    ws.close(closeCode, message);
  }

  const heartbeatTimer = setInterval(() => {
    for (const client of clients) {
      if (!client.ws.isAlive) {
        client.ws.terminate();
        client.cleanup();
        continue;
      }
      client.ws.isAlive = false;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.ping();
      }
    }
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  async function handleNotificationConnection(ws, params) {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    if (clients.size >= maxConnections) {
      rejectWithError(ws, 'SERVER_BUSY', 'Too many WebSocket connections', 1013);
      return;
    }

    const token = params.token?.trim();
    if (!token) {
      rejectWithError(ws, 'UNAUTHORIZED', 'Authentication required');
      return;
    }

    let payload;
    try {
      payload = verifyAccessToken(token);
    } catch {
      rejectWithError(ws, 'UNAUTHORIZED', 'Invalid or expired token');
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, tokenVersion: true },
    });

    if (!user || payload.tv !== user.tokenVersion) {
      rejectWithError(ws, 'UNAUTHORIZED', 'Authentication required');
      return;
    }

    if (typeof payload.sid === 'string') {
      const session = await prisma.session.findUnique({
        where: { id: payload.sid },
        select: { userId: true, revokedAt: true, expiresAt: true },
      });
      if (
        !session ||
        session.userId !== user.id ||
        session.revokedAt !== null ||
        session.expiresAt <= new Date()
      ) {
        rejectWithError(ws, 'UNAUTHORIZED', 'Session has been revoked or expired');
        return;
      }
    }

    let closed = false;
    let unsubscribe = null;

    const clientEntry = {
      ws,
      userId: user.id,
      cleanup() {
        if (closed) return;
        closed = true;
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        clients.delete(clientEntry);
      },
    };

    clients.add(clientEntry);
    ws.on('close', () => clientEntry.cleanup());
    ws.on('error', () => clientEntry.cleanup());

    unsubscribe = eventBus.subscribeToUserNotifications(user.id, (notification) => {
      if (closed) return;
      if (!sendJson(ws, { type: 'notification:new', data: notification })) {
        clientEntry.cleanup();
      }
    });

    if (!sendJson(ws, { type: 'connected', data: { userId: user.id } })) {
      clientEntry.cleanup();
    }
  }

  async function handleConnection(ws, params) {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (raw) => {
      try {
        JSON.parse(raw.toString());
      } catch {
        sendJson(ws, {
          type: 'error',
          error: { code: 'INVALID_MESSAGE', message: 'Malformed JSON message' },
        });
      }
    });

    if (params.error) {
      rejectWithError(ws, params.error.code, params.error.message);
      return;
    }

    if (clients.size >= maxConnections) {
      rejectWithError(ws, 'SERVER_BUSY', 'Too many WebSocket connections', 1013);
      return;
    }

    const { matchId, since } = params;

    let state = 'REPLAYING';
    let lastSentSeq = since;
    const buffer = [];
    let processingChain = Promise.resolve();
    let unsubscribe = null;
    let unsubscribeSettlement = null;
    let unsubscribeChat = null;
    let unsubscribeCommentary = null;
    let unsubscribeSummary = null;
    let unsubscribeMatchCompleted = null;
    let unsubscribeMatchReset = null;

    const clientEntry = {
      ws,
      matchId,
      cleanup() {
        if (state === 'CLOSED') {
          return;
        }
        state = 'CLOSED';
        buffer.length = 0;
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        if (unsubscribeSettlement) {
          unsubscribeSettlement();
          unsubscribeSettlement = null;
        }
        if (unsubscribeChat) {
          unsubscribeChat();
          unsubscribeChat = null;
        }
        if (unsubscribeCommentary) {
          unsubscribeCommentary();
          unsubscribeCommentary = null;
        }
        if (unsubscribeSummary) {
          unsubscribeSummary();
          unsubscribeSummary = null;
        }
        if (unsubscribeMatchCompleted) {
          unsubscribeMatchCompleted();
          unsubscribeMatchCompleted = null;
        }
        if (unsubscribeMatchReset) {
          unsubscribeMatchReset();
          unsubscribeMatchReset = null;
        }
        clients.delete(clientEntry);
      },
    };

    clients.add(clientEntry);
    ws.on('close', () => clientEntry.cleanup());
    ws.on('error', () => clientEntry.cleanup());

    function deliverEvent(event) {
      if (state === 'CLOSED' || event.seq <= lastSentSeq) {
        return true;
      }
      const sent = sendRaw(ws, serializeBallEvent(event));
      if (!sent) {
        clientEntry.cleanup();
        return false;
      }
      lastSentSeq = event.seq;
      return true;
    }

    async function recoverAndDeliver(event) {
      if (state === 'CLOSED' || event.seq <= lastSentSeq) {
        return;
      }

      if (event.seq > lastSentSeq + 1) {
        let cursor = lastSentSeq;
        while (state !== 'CLOSED' && cursor < event.seq - 1) {
          const missing = await prisma.ballEvent.findMany({
            where: {
              matchId,
              seq: { gt: cursor, lt: event.seq },
            },
            orderBy: { seq: 'asc' },
            take: replayBatchSize,
            select: BALL_EVENT_SELECT,
          });

          if (missing.length === 0) {
            break;
          }

          for (const item of missing) {
            if (!deliverEvent(item)) {
              return;
            }
            cursor = item.seq;
          }
        }
      }

      deliverEvent(event);
    }

    function enqueue(task) {
      processingChain = processingChain.then(task).catch((error) => {
        if (state !== 'CLOSED') {
          console.error(`[WS] Delivery error for match=${matchId}: ${error.message}`);
          rejectWithError(ws, 'DELIVERY_ERROR', 'Failed to deliver events', 1011);
          clientEntry.cleanup();
        }
      });
    }

    // Subscribe before capturing the DB watermark so no committed event is missed.
    unsubscribe = eventBus.subscribeToMatchBalls(matchId, (event) => {
      if (state === 'CLOSED') {
        return;
      }

      if (state === 'REPLAYING') {
        if (buffer.length >= maxBufferSize) {
          rejectWithError(ws, 'BUFFER_OVERFLOW', 'Client buffer limit exceeded');
          clientEntry.cleanup();
          return;
        }
        buffer.push(event);
        return;
      }

      enqueue(() => recoverAndDeliver(event));
    });

    unsubscribeSettlement = eventBus.subscribeToMatchSettlements(matchId, (settlement) => {
      if (state !== 'LIVE') {
        return;
      }
      enqueue(() => {
        if (state !== 'LIVE') {
          return;
        }
        sendJson(ws, { type: 'over_settled', data: settlement });
        sendJson(ws, {
          type: 'leaderboard_updated',
          data: {
            matchId: settlement.matchId,
            inningsId: settlement.inningsId,
            overNumber: settlement.overNumber,
          },
        });
      });
    });

    unsubscribeChat = eventBus.subscribeToMatchChat(matchId, (message) => {
      if (state !== 'LIVE') {
        return;
      }
      enqueue(() => {
        if (state !== 'LIVE') {
          return;
        }
        sendJson(ws, { type: 'chat_message', data: message });
      });
    });

    unsubscribeCommentary = eventBus.subscribeToMatchCommentary(matchId, (commentary) => {
      if (state === 'CLOSED') {
        return;
      }
      enqueue(() => {
        if (state === 'CLOSED') {
          return;
        }
        sendJson(ws, { type: 'commentary', data: commentary });
      });
    });

    unsubscribeSummary = eventBus.subscribeToMatchInningsSummaries(matchId, (summaryEvent) => {
      if (state === 'CLOSED') {
        return;
      }
      enqueue(() => {
        if (state === 'CLOSED') {
          return;
        }
        sendJson(ws, {
          type: 'innings_summary',
          matchId: summaryEvent.matchId,
          inningsId: summaryEvent.inningsId,
          summary: summaryEvent.summary,
          generatedAt: summaryEvent.generatedAt,
        });
      });
    });

    unsubscribeMatchCompleted = eventBus.subscribeToMatchCompleted(matchId, (event) => {
      if (state === 'CLOSED') {
        return;
      }
      enqueue(() => {
        if (state === 'CLOSED') {
          return;
        }
        sendJson(ws, {
          type: 'match_completed',
          data: event,
        });
      });
    });

    unsubscribeMatchReset = eventBus.subscribeToMatchReset(matchId, (event) => {
      if (state === 'CLOSED') {
        return;
      }
      enqueue(() => {
        if (state === 'CLOSED') {
          return;
        }
        sendJson(ws, {
          type: 'match_reset',
          data: event,
        });
      });
    });

    try {
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { lastSeq: true },
      });

      if (!match) {
        if (state !== 'CLOSED') {
          rejectWithError(ws, 'MATCH_NOT_FOUND', 'Match not found');
          clientEntry.cleanup();
        }
        return;
      }

      if (state === 'CLOSED') {
        clientEntry.cleanup();
        return;
      }

      const watermark = match.lastSeq;
      if (!sendJson(ws, { type: 'connected', data: { matchId, lastSeq: watermark } })) {
        clientEntry.cleanup();
        return;
      }

      if (onBeforeReplay) {
        await onBeforeReplay({ matchId, watermark });
      }

      let cursor = since;
      while (state === 'REPLAYING' && cursor < watermark) {
        const batch = await prisma.ballEvent.findMany({
          where: {
            matchId,
            seq: { gt: cursor, lte: watermark },
          },
          orderBy: { seq: 'asc' },
          take: replayBatchSize,
          select: BALL_EVENT_SELECT,
        });

        if (batch.length === 0) {
          break;
        }

        for (const event of batch) {
          if (!deliverEvent(event)) {
            return;
          }
          cursor = event.seq;
        }
      }

      while (state === 'REPLAYING' && buffer.length > 0) {
        const batch = buffer.splice(0, buffer.length).sort((a, b) => a.seq - b.seq);
        for (const event of batch) {
          await recoverAndDeliver(event);
          if (state === 'CLOSED') {
            return;
          }
        }
      }

      if (state === 'REPLAYING') {
        state = 'LIVE';
      }
    } catch (error) {
      if (state !== 'CLOSED') {
        console.error(`[WS] Initialization error for match=${matchId}: ${error.message}`);
        rejectWithError(ws, 'INIT_ERROR', 'Failed to initialize match stream', 1011);
        clientEntry.cleanup();
      }
    }
  }

  httpServer.on('upgrade', (request, socket, head) => {
    let parsed;
    try {
      parsed = parseConnectionParams(request.url ?? '');
    } catch {
      socket.destroy();
      return;
    }

    if (!parsed.isWsPath) {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      const handler =
        parsed.mode === 'notifications'
          ? handleNotificationConnection(ws, parsed)
          : handleConnection(ws, parsed);
      handler.catch(() => {
        ws.close(1011, 'Internal server error');
      });
    });
  });

  async function close() {
    clearInterval(heartbeatTimer);
    for (const client of Array.from(clients)) {
      client.cleanup();
      if (
        client.ws.readyState === WebSocket.OPEN ||
        client.ws.readyState === WebSocket.CONNECTING
      ) {
        client.ws.close(1001, 'Server shutting down');
      }
    }
    await new Promise((resolve) => wss.close(() => resolve()));
  }

  return {
    wss,
    close,
    getClientCount: () => clients.size,
  };
}
