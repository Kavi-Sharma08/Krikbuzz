import { EventEmitter } from 'node:events';

const emitter = new EventEmitter();
emitter.setMaxListeners(0);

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

export function publishBallEvent(ballEvent) {
  if (!ballEvent?.matchId) {
    return;
  }
  emitter.emit(matchChannel(ballEvent.matchId), ballEvent);
}

export function subscribeToMatchBalls(matchId, listener) {
  const channel = matchChannel(matchId);
  emitter.on(channel, listener);
  return () => {
    emitter.off(channel, listener);
  };
}

export function publishOverSettled(settlement) {
  if (!settlement?.matchId) {
    return;
  }
  emitter.emit(settlementChannel(settlement.matchId), settlement);
}

export function subscribeToMatchSettlements(matchId, listener) {
  const channel = settlementChannel(matchId);
  emitter.on(channel, listener);
  return () => {
    emitter.off(channel, listener);
  };
}

export function publishChatMessage(message) {
  if (!message?.matchId) {
    return;
  }
  emitter.emit(chatChannel(message.matchId), message);
}

export function subscribeToMatchChat(matchId, listener) {
  const channel = chatChannel(matchId);
  emitter.on(channel, listener);
  return () => {
    emitter.off(channel, listener);
  };
}

export function publishCommentaryReady(commentary) {
  if (!commentary?.matchId) {
    return;
  }
  emitter.emit(commentaryChannel(commentary.matchId), commentary);
}

export function subscribeToMatchCommentary(matchId, listener) {
  const channel = commentaryChannel(matchId);
  emitter.on(channel, listener);
  return () => {
    emitter.off(channel, listener);
  };
}

export function publishInningsSummaryReady(summaryEvent) {
  if (!summaryEvent?.matchId) {
    return;
  }
  emitter.emit(inningsSummaryChannel(summaryEvent.matchId), summaryEvent);
}

export function subscribeToMatchInningsSummaries(matchId, listener) {
  const channel = inningsSummaryChannel(matchId);
  emitter.on(channel, listener);
  return () => {
    emitter.off(channel, listener);
  };
}
