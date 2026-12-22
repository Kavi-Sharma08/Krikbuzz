import { EventEmitter } from 'node:events';

const emitter = new EventEmitter();
emitter.setMaxListeners(0);

function matchChannel(matchId) {
  return `ball:${matchId}`;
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
