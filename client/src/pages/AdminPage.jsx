import { useEffect, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { MatchStatus } from '../components/MatchStatus.jsx';

export function AdminPage() {
  const { api } = useAuth();
  const [matches, setMatches] = useState([]);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .getMatches()
      .then((data) => setMatches(data.matches || []))
      .catch((err) => setError(err.message));
  }, [api]);

  async function handleSimulateStep(matchId) {
    setError('');
    setStatusMessage('');
    try {
      const res = await api.simulateMatchStep(matchId);
      setStatusMessage(
        `Simulated step for ${res.matchId} (continued=${res.continued})`
      );
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="mx-auto mt-8 max-w-4xl space-y-4 px-4">
      <div className="kb-card bg-[#FFC700] px-5 py-4">
        <h1 className="font-display text-2xl font-extrabold uppercase text-[#11150C]">
          Admin Match Controls
        </h1>
      </div>
      {statusMessage && (
        <p className="kb-card-sm bg-[#1FAE54] px-4 py-2.5 text-sm font-bold text-white">
          {statusMessage}
        </p>
      )}
      {error && (
        <p className="kb-card-sm bg-[#E63946] px-4 py-2.5 text-sm font-bold text-white">
          {error}
        </p>
      )}
      <div className="space-y-3">
        {matches.map((match) => (
          <div
            key={match.id}
            className="kb-card flex flex-wrap items-center justify-between gap-3 p-4"
          >
            <div className="space-y-1">
              <p className="font-display font-extrabold text-[#11150C]">
                {match.title}
              </p>
              <MatchStatus status={match.status} />
            </div>
            <button
              type="button"
              disabled={match.status !== 'LIVE'}
              onClick={() => handleSimulateStep(match.id)}
              className="kb-btn bg-[#11150C] px-4 py-2 text-xs font-extrabold uppercase text-[#FFC700] disabled:opacity-40"
            >
              Simulate Next Ball
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
