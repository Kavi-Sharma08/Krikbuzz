import { useEffect, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';

export function LeaderboardPanel({ matchId, matchTitle, settlementVersion }) {
  const { api, user } = useAuth();
  const [rankings, setRankings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api
      .getMatchLeaderboard(matchId)
      .then((res) => {
        if (!cancelled) {
          setRankings(res.rankings || []);
          setError('');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message || 'Failed to load leaderboard');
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
  }, [api, matchId, settlementVersion, retryTick]);

  if (loading) {
    return (
      <div
        className="kb-card h-48 animate-pulse bg-white"
        role="status"
        aria-busy="true"
        aria-label="Loading match leaderboard"
      />
    );
  }

  return (
    <section className="kb-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-[3px] border-[#11150C] bg-[#1FAE54] px-4 py-3 text-white">
        <div>
          <h2 className="font-display text-base font-extrabold uppercase tracking-tight">
            Match Leaderboard
          </h2>
          <p className="text-xs font-bold text-[#FFF7DB]">{matchTitle}</p>
        </div>
        <span className="border-2 border-[#11150C] bg-[#FFC700] px-2.5 py-0.5 text-xs font-extrabold text-[#11150C]">
          Settled Points
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#11150C] bg-[#E63946] px-4 py-2 text-xs font-bold text-white"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setError('');
              setRetryTick((t) => t + 1);
            }}
            className="kb-btn bg-white px-2.5 py-1 text-[11px] font-extrabold uppercase text-[#11150C]"
          >
            Retry
          </button>
        </div>
      )}

      {rankings.length === 0 ? (
        <p className="p-5 text-sm font-medium text-[#11150C]/70">
          No settled predictions yet. Rankings will update automatically once an over finishes.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[460px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b-2 border-[#11150C] bg-[#FFF7DB] text-xs font-extrabold uppercase tracking-wider">
                <th className="px-4 py-2.5">Rank</th>
                <th className="px-3 py-2.5">Fan</th>
                <th className="px-3 py-2.5 text-right">Correct</th>
                <th className="px-3 py-2.5 text-right">Settled</th>
                <th className="px-4 py-2.5 text-right">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#11150C]/15 bg-white">
              {rankings.map((row) => {
                const isSelf = row.userId === user?.id;
                return (
                  <tr
                    key={row.userId}
                    className={isSelf ? 'bg-[#FFC700]/30 font-bold' : undefined}
                  >
                    <td className="tabular-nums px-4 py-2.5 font-extrabold">
                      #{row.rank}
                    </td>
                    <td className="px-3 py-2.5 font-bold">
                      <span>{row.name}</span>
                      {isSelf && (
                        <span className="ml-2 border border-[#11150C] bg-[#11150C] px-1.5 py-0.5 text-[10px] font-extrabold text-[#FFC700]">
                          YOU
                        </span>
                      )}
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-right">
                      {row.correctPredictions}
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-right">
                      {row.settledPredictions}
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right font-extrabold text-[#1FAE54]">
                      {row.totalPoints}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
