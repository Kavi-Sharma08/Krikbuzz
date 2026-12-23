export const PREDICTION_BUCKETS = [
  { id: 'ZERO_TO_FIVE', label: '0–5 Runs', hint: 'Tight over / wicket' },
  { id: 'SIX_TO_TEN', label: '6–10 Runs', hint: 'Balanced over' },
  { id: 'ELEVEN_PLUS', label: '11+ Runs', hint: 'Big hitting over' },
];

export const BUCKET_LABELS = {
  ZERO_TO_FIVE: '0–5 Runs',
  SIX_TO_TEN: '6–10 Runs',
  ELEVEN_PLUS: '11+ Runs',
};

export function formatPredictionState(prediction, eligibleOver, activeInningsId) {
  if (prediction.status === 'SETTLED') {
    return { label: `SETTLED · +${prediction.points} pts`, tone: 'settled' };
  }
  if (
    prediction.inningsId === activeInningsId &&
    eligibleOver !== null &&
    prediction.overNumber < eligibleOver
  ) {
    return { label: 'LOCKED (IN PLAY)', tone: 'locked' };
  }
  if (prediction.inningsId !== activeInningsId) {
    return { label: 'LOCKED', tone: 'locked' };
  }
  return { label: 'PENDING', tone: 'pending' };
}
