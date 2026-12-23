import { useEffect, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';

export function MatchCenterPage({ onSelectMatch }) {
  const { api } = useAuth();
  const [matches, setMatches] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    api
      .getMatches()
      .then((data) => {
        if (!cancelled) {
          setMatches(data.matches || []);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message);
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
  }, [api]);

  return (
    <div className="mx-auto mt-8 max-w-3xl px-4">
      <h1 className="text-2xl font-bold text-slate-900">Matches</h1>
      {loading && <p className="mt-4 text-sm text-slate-500">Loading matches...</p>}
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
      <div className="mt-4 space-y-3">
        {matches.map((match) => (
          <button
            key={match.id}
            type="button"
            onClick={() => onSelectMatch(match.id)}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-white p-4 text-left shadow-xs transition hover:border-emerald-300 hover:bg-emerald-50/30"
          >
            <div>
              <h2 className="font-semibold text-slate-900">{match.title}</h2>
              <p className="text-sm text-slate-600">
                {match.teamA} vs {match.teamB} · Innings {match.currentInnings} · Seq{' '}
                {match.lastSeq}
              </p>
            </div>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
              {match.status}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
