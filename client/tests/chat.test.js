import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createApiClient } from '../src/api/apiClient.js';
import { INITIAL_MATCH_STATE, matchReducer } from '../src/match/matchState.js';
import {
  getChatErrorFeedback,
  isOwnChatMessage,
  mergeChatMessages,
} from '../src/utils/chat.js';
import {
  parseLocation,
  resolvePostAuthTarget,
  routeToPath,
} from '../src/utils/routing.js';

describe('Frontend live chat state, API client, and error feedback', () => {
  test('mergeChatMessages deduplicates by ID and orders chronologically', () => {
    const m1 = {
      id: 'msg-1',
      senderName: 'Kavi',
      text: 'First',
      createdAt: '2026-12-23T10:00:00.000Z',
    };
    const m2 = {
      id: 'msg-2',
      senderName: 'Asha',
      text: 'Second',
      createdAt: '2026-12-23T10:00:05.000Z',
    };

    const merged = mergeChatMessages([m2], [m1, m2]);
    assert.deepEqual(
      merged.map((m) => m.id),
      ['msg-1', 'msg-2']
    );
  });

  test('matchReducer RECEIVE_CHAT_MESSAGE deduplicates incoming WebSocket messages', () => {
    const msg = {
      id: 'msg-1',
      matchId: 'm1',
      senderName: 'Kavi',
      text: 'What a shot!',
      createdAt: '2026-12-23T10:00:00.000Z',
    };

    let state = matchReducer(INITIAL_MATCH_STATE, {
      type: 'RECEIVE_CHAT_MESSAGE',
      payload: msg,
    });
    state = matchReducer(state, {
      type: 'RECEIVE_CHAT_MESSAGE',
      payload: msg,
    });

    assert.equal(state.incomingChatMessages.length, 1);
    assert.equal(state.incomingChatMessages[0].text, 'What a shot!');
  });

  test('apiClient sends and retrieves chat messages with Bearer token', async () => {
    const calls = [];
    const api = createApiClient({
      baseUrl: 'http://localhost:5000/api',
      getToken: () => 'fan-jwt',
      fetchImpl: async (url, opts) => {
        calls.push({ url, opts });
        return new Response(
          JSON.stringify({
            success: true,
            data: { message: { id: 'msg-1', text: 'Go India!' }, messages: [] },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    const sent = await api.sendChatMessage('m1', { text: 'Go India!' });
    await api.getMatchChat('m1', { limit: 25 });

    assert.equal(calls[0].url, 'http://localhost:5000/api/matches/m1/chat');
    assert.equal(calls[0].opts.method, 'POST');
    assert.equal(calls[0].opts.headers.Authorization, 'Bearer fan-jwt');
    assert.equal(sent.message.id, 'msg-1');
    assert.equal(calls[1].url, 'http://localhost:5000/api/matches/m1/chat?limit=25');
  });

  test('getChatErrorFeedback distinguishes moderation block (422) and rate limit (429)', () => {
    assert.match(
      getChatErrorFeedback({ status: 422, code: 'MODERATION_BLOCKED' }),
      /blocked by moderation/i
    );
    assert.match(
      getChatErrorFeedback({ status: 429, code: 'CHAT_RATE_LIMITED' }),
      /too fast/i
    );
    assert.match(
      getChatErrorFeedback({ status: 503, code: 'MODERATION_UNAVAILABLE' }),
      /unavailable/i
    );
  });

  test('guest login redirect preserves matchId and tab=chat', () => {
    const target = resolvePostAuthTarget({
      route: 'matchDetail',
      matchId: 'match-7',
      tab: 'chat',
    });
    const path = routeToPath(target.route, target.matchId, target.tab);
    assert.equal(path, '/matches/match-7?tab=chat');
    assert.deepEqual(parseLocation('/matches/match-7', '?tab=chat'), {
      route: 'matchDetail',
      matchId: 'match-7',
      tab: 'chat',
    });
  });

  test('isOwnChatMessage matches user ID strictly and ignores display name collisions', () => {
    const ownMsg = { id: 'm1', senderId: 'user-1', senderName: 'Kavi', text: 'Hi' };
    const sameNameOtherUser = {
      id: 'm2',
      senderId: 'user-2',
      senderName: 'Kavi',
      text: 'Hello',
    };
    const missingSender = { id: 'm3', senderName: 'Kavi', text: 'Legacy' };

    assert.equal(isOwnChatMessage(ownMsg, 'user-1'), true);
    assert.equal(isOwnChatMessage(sameNameOtherUser, 'user-1'), false);
    assert.equal(isOwnChatMessage(missingSender, 'user-1'), false);
    assert.equal(isOwnChatMessage(ownMsg, null), false);

    // Deduplication preserves senderId when WS delivers own message after REST send
    const merged = mergeChatMessages([ownMsg], [{ ...ownMsg }]);
    assert.equal(merged.length, 1);
    assert.equal(isOwnChatMessage(merged[0], 'user-1'), true);
  });
});
