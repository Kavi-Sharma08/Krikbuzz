import { useEffect, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import {
  BUCKET_LABELS,
  formatPredictionState,
  PREDICTION_BUCKETS,
} from '../utils/predictions.js';

export function PredictionsPanel({
  matchId,
  matchTitle,
  ballsCount,
  settlementVersion,
}) {
  const { api, user } = useAuth();
  const [data, setData] = useState(null);
  const [selectedBucket, setSelectedBucket] = useState('SIX_TO_TEN');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitMessage, setSubmitMessage] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api
      .getMyPredictions(matchId)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setError('');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message || 'Failed to load predictions');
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
  }, [api, matchId, ballsCount, settlementVersion, refreshTick]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!data?.activeInningsId || data.eligibleOver === null) {
      return;
    }

    setSubmitting(true);
    setError('');
    setSubmitMessage('');
    try {
      await api.submitPrediction(matchId, {
        inningsId: data.activeInningsId,
        overNumber: data.eligibleOver,
        bucket: selectedBucket,
      });
      setSubmitMessage(
        `Prediction saved for Over ${data.eligibleOver + 1} (${BUCKET_LABELS[selectedBucket]})`
      );
      setRefreshTick((t) => t + 1);
    } catch (err) {
      setError(err.message || 'Could not submit prediction');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div
        className="kb-card h-48 animate-pulse bg-white"
        role="status"
        aria-busy="true"
        aria-label="Loading predictions"
      />
    );
  }

  const isFan = user?.role === 'FAN';
  const eligibleOver = data?.eligibleOver ?? null;
  const activeInningsId = data?.activeInningsId ?? null;
  const existingForEligible = (data?.predictions || []).find(
    (p) => p.inningsId === activeInningsId && p.overNumber === eligibleOver
  );

  return (
    <div className="space-y-5">
      <section className="kb-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-[3px] border-[#11150C] bg-[#FFC700] px-4 py-3">
          <div>
            <h2 className="font-display text-base font-extrabold uppercase tracking-tight">
              Over Predictions
            </h2>
            <p className="text-xs font-bold text-[#11150C]/80">
              {matchTitle} · Innings {data?.currentInnings ?? 1}
            </p>
          </div>
          {eligibleOver !== null ? (
            <span className="border-2 border-[#11150C] bg-[#1FAE54] px-3 py-1 text-xs font-extrabold uppercase text-white">
              Open: Over {eligibleOver + 1}
            </span>
          ) : (
            <span className="border-2 border-[#11150C] bg-[#11150C] px-3 py-1 text-xs font-extrabold uppercase text-[#FFF7DB]">
              Predictions Closed
            </span>
          )}
        </div>

        <div className="space-y-4 bg-white p-4 sm:p-5">
          {error && (
            <p className="border-2 border-[#11150C] bg-[#E63946] px-3 py-2 text-xs font-bold text-white sm:text-sm">
              {error}
            </p>
          )}
          {submitMessage && (
            <p className="border-2 border-[#11150C] bg-[#1FAE54] px-3 py-2 text-xs font-bold text-white sm:text-sm">
              {submitMessage}
            </p>
          )}

          {!isFan ? (
            <p className="border-2 border-[#11150C] bg-[#FFF7DB] p-4 text-sm font-bold">
              Only FAN accounts can submit over predictions.
            </p>
          ) : eligibleOver === null ? (
            <p className="border-2 border-[#11150C] bg-[#FFF7DB] p-4 text-sm font-bold">
              No upcoming over is currently open for predictions (match or innings completed).
            </p>
          ) : existingForEligible ? (
            <div className="border-2 border-[#11150C] bg-[#FFF7DB] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider">
                  Your Pick for Over {eligibleOver + 1}
                </span>
                <span className="border-2 border-[#11150C] bg-[#1FAE54] px-2.5 py-0.5 text-xs font-extrabold text-white">
                  LOCKED IN
                </span>
              </div>
              <p className="font-display mt-2 text-xl font-extrabold">
                {BUCKET_LABELS[existingForEligible.bucket]}
              </p>
              <p className="mt-1 text-xs font-medium text-[#11150C]/75">
                Exact match = 10 pts · Adjacent bucket = 3 pts. Settles automatically when Over {eligibleOver + 1} finishes.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <p className="text-sm font-bold">
                Predict total runs (including extras) in{' '}
                <span className="underline">Over {eligibleOver + 1}</span>:
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                {PREDICTION_BUCKETS.map((bucket) => {
                  const selected = selectedBucket === bucket.id;
                  return (
                    <button
                      key={bucket.id}
                      type="button"
                      onClick={() => setSelectedBucket(bucket.id)}
                      className={`kb-btn p-3 text-left ${
                        selected
                          ? 'bg-[#11150C] text-[#FFC700]'
                          : 'bg-[#FFF7DB] text-[#11150C]'
                      }`}
                    >
                      <span className="font-display block text-base font-extrabold">
                        {bucket.label}
                      </span>
                      <span className="mt-0.5 block text-xs font-medium opacity-80">
                        {bucket.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-medium text-[#11150C]/75">
                  Locks on first delivery of Over {eligibleOver + 1}. Exact: 10 pts · Adjacent: 3 pts.
                </span>
                <button
                  type="submit"
                  disabled={submitting}
                  className="kb-btn bg-[#1FAE54] px-5 py-2 text-sm font-extrabold uppercase text-white disabled:opacity-50"
                >
                  {submitting ? 'Submitting...' : `Lock Over ${eligibleOver + 1} Pick`}
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      <section className="kb-card overflow-hidden">
        <div className="border-b-[3px] border-[#11150C] bg-[#11150C] px-4 py-3 text-[#FFF7DB]">
          <h3 className="font-display text-sm font-extrabold uppercase tracking-tight">
            Your Predictions ({data?.predictions?.length ?? 0})
          </h3>
        </div>
        {!data?.predictions?.length ? (
          <p className="p-4 text-sm font-medium text-[#11150C]/70">
            No predictions submitted for this match yet.
          </p>
        ) : (
          <ul className="divide-y-2 divide-[#11150C]/15 bg-white">
            {data.predictions.map((pred) => {
              const badge = formatPredictionState(
                pred,
                eligibleOver,
                activeInningsId
              );
              const badgeClass =
                badge.tone === 'settled'
                  ? pred.points > 0
                    ? 'bg-[#1FAE54] text-white'
                    : 'bg-[#11150C] text-[#FFF7DB]'
                  : badge.tone === 'locked'
                  ? 'bg-[#FFC700] text-[#11150C]'
                  : 'bg-[#FFF7DB] text-[#11150C]';

              return (
                <li
                  key={pred.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div>
                    <span className="font-display text-sm font-extrabold">
                      Innings {pred.inningsNumber} · Over {pred.overNumber + 1}
                    </span>
                    <p className="text-xs font-bold text-[#11150C]/75">
                      Pick: {BUCKET_LABELS[pred.bucket]}
                    </p>
                  </div>
                  <span
                    className={`tabular-nums border-2 border-[#11150C] px-2.5 py-1 text-xs font-extrabold ${badgeClass}`}
                  >
                    {badge.label}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
