import { useEffect, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { MatchCard } from '../components/MatchCard.jsx';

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
    <div className="mx-auto mt-8 max-w-4xl space-y-5 px-4">
      <div className="kb-card flex flex-wrap items-center justify-between gap-3 bg-[#FFC700] px-5 py-4">
        <div>
          <h1 className="font-display text-2xl font-extrabold uppercase tracking-tight text-[#11150C] sm:text-3xl">
            Live Match Centre
          </h1>
          <p className="text-sm font-bold text-[#11150C]/80">
            Select a match for ball-by-ball commentary, scorecards &amp; live overs
          </p>
        </div>
        <span className="tabular-nums border-2 border-[#11150C] bg-white px-3 py-1 text-xs font-extrabold uppercase">
          {matches.length} {matches.length === 1 ? 'Match' : 'Matches'}
        </span>
      </div>

      {loading && (
        <div className="space-y-3">
          <div className="kb-card h-28 animate-pulse bg-white" />
          <div className="kb-card h-28 animate-pulse bg-white" />
        </div>
      )}

      {error && (
        <div className="kb-card bg-[#E63946] p-4 text-sm font-bold text-white">
          {error}
        </div>
      )}

      {!loading && !error && matches.length === 0 && (
        <div className="kb-card p-6 text-center text-sm font-bold">
          No matches available right now.
        </div>
      )}

      <div className="space-y-4">
        {matches.map((match) => (
          <MatchCard key={match.id} match={match} onSelect={onSelectMatch} />
        ))}
      </div>
    </div>
  );
}
