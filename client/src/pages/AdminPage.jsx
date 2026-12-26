import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { MatchStatus } from '../components/MatchStatus.jsx';

const DEMO_MATCH_ID = '00000000-0000-4000-8000-000000000001';

export function AdminPage() {
  const { api } = useAuth();
  const [matches, setMatches] = useState([]);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');
  const [busyMatchId, setBusyMatchId] = useState(null);
  const [confirmRestartMatch, setConfirmRestartMatch] = useState(null);

  const loadMatches = useCallback(() => {
    return api
      .getMatches()
      .then((data) => setMatches(data.matches || []))
      .catch((err) => setError(err.message));
  }, [api]);

  useEffect(() => {
    loadMatches();
  }, [loadMatches]);

  async function handleSimulateStep(matchId) {
    setError('');
    setStatusMessage('');
    try {
      const res = await api.simulateMatchStep(matchId);
      setStatusMessage(
        `Simulated step for ${res.matchId} (continued=${res.continued})`
      );
      await loadMatches();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleStartDemo(matchId) {
    if (busyMatchId) return;
    setBusyMatchId(matchId);
    setError('');
    setStatusMessage('');
    try {
      const res = await api.startDemoMatch(matchId);
      setStatusMessage(
        res.simulatorStarted
          ? 'Demo match started and simulator is running.'
          : 'Demo match is LIVE, but simulator could not start on this instance.'
      );
      await loadMatches();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyMatchId(null);
    }
  }

  async function handleConfirmRestart() {
    if (!confirmRestartMatch || busyMatchId) return;
    const targetId = confirmRestartMatch.id;
    setBusyMatchId(targetId);
    setError('');
    setStatusMessage('');
    try {
      const res = await api.restartDemoMatch(targetId);
      setConfirmRestartMatch(null);
      if (res.simulatorStarted) {
        setStatusMessage('Demo match restarted and simulator is running.');
      } else {
        setError(
          `Demo match was reset, but the simulator failed to start: ${
            res.simulatorError || 'Unknown error'
          }. You can retry starting it without resetting again.`
        );
      }
      await loadMatches();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyMatchId(null);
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

      {confirmRestartMatch && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="restart-confirm-title"
          className="kb-card border-[3px] border-[#11150C] bg-[#FFF7DB] p-5"
        >
          <h2
            id="restart-confirm-title"
            className="font-display text-lg font-extrabold uppercase text-[#E63946]"
          >
            Confirm Demo Match Restart
          </h2>
          <p className="mt-2 text-sm font-medium text-[#11150C]">
            Restarting <strong>{confirmRestartMatch.title}</strong> will permanently delete all previous match statistics, ball events, innings, predictions, chat messages, AI commentary, summaries, and match notifications for this demo match.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busyMatchId === confirmRestartMatch.id}
              onClick={handleConfirmRestart}
              className="kb-btn bg-[#E63946] px-4 py-2 text-xs font-extrabold uppercase text-white disabled:opacity-50"
            >
              {busyMatchId === confirmRestartMatch.id
                ? 'Restarting...'
                : 'Yes, Permanently Delete & Restart'}
            </button>
            <button
              type="button"
              disabled={busyMatchId === confirmRestartMatch.id}
              onClick={() => setConfirmRestartMatch(null)}
              className="kb-btn bg-white px-4 py-2 text-xs font-extrabold uppercase text-[#11150C]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="space-y-3">
        {matches.map((match) => {
          const isDemo = match.id === DEMO_MATCH_ID;
          const isBusy = busyMatchId === match.id;
          return (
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
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={match.status !== 'LIVE' || isBusy}
                  onClick={() => handleSimulateStep(match.id)}
                  className="kb-btn bg-[#11150C] px-4 py-2 text-xs font-extrabold uppercase text-[#FFC700] disabled:opacity-40"
                >
                  Simulate Next Ball
                </button>
                {isDemo && match.status === 'UPCOMING' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleStartDemo(match.id)}
                    className="kb-btn bg-[#1FAE54] px-4 py-2 text-xs font-extrabold uppercase text-white disabled:opacity-50"
                  >
                    {isBusy ? 'Starting...' : 'Start Match'}
                  </button>
                )}
                {isDemo && match.status === 'COMPLETED' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setConfirmRestartMatch(match)}
                    className="kb-btn bg-[#E63946] px-4 py-2 text-xs font-extrabold uppercase text-white disabled:opacity-50"
                  >
                    Restart Demo Match
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
