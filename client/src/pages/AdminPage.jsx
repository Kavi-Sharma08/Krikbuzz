import { useEffect, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';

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
      setStatusMessage(`Simulated step for ${res.matchId} (continued=${res.continued})`);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="mx-auto mt-8 max-w-3xl px-4">
      <h1 className="text-2xl font-bold text-slate-900">Admin Match Controls</h1>
      {statusMessage && (
        <p className="mt-3 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {statusMessage}
        </p>
      )}
      {error && (
        <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}
      <div className="mt-4 space-y-3">
        {matches.map((match) => (
          <div
            key={match.id}
            className="flex items-center justify-between rounded-lg border border-slate-200 bg-white p-4"
          >
            <div>
              <p className="font-medium text-slate-900">{match.title}</p>
              <p className="text-xs text-slate-500">Status: {match.status}</p>
            </div>
            <button
              type="button"
              disabled={match.status !== 'LIVE'}
              onClick={() => handleSimulateStep(match.id)}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-40"
            >
              Simulate Next Ball
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
