import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { LoginPromptCard } from '../components/LoginPromptCard.jsx';
import { useLiveMatch } from '../match/useLiveMatch.js';
import {
  calculateRunRate,
  computeInningsBreakdown,
  describeBallEvent,
  formatOvers,
  getDeliveryBadge,
  getRecentOvers,
  getTeamInitials,
  groupOversForCommentary,
  MAX_LEGAL_BALLS_PER_INNINGS,
} from '../utils/cricket.js';

const CONNECTION_STYLES = {
  connecting: {
    label: 'Connecting',
    dot: 'bg-amber-500',
    pill: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  live: {
    label: 'Live',
    dot: 'bg-emerald-500',
    pill: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  reconnecting: {
    label: 'Reconnecting',
    dot: 'bg-amber-500',
    pill: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  offline: {
    label: 'Offline',
    dot: 'bg-slate-400',
    pill: 'bg-slate-100 text-slate-700 border-slate-200',
  },
};

const MATCH_TABS = [
  { id: 'commentary', label: 'Commentary' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'predictions', label: 'Predictions' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'chat', label: 'Chat' },
];

function badgeTone(badge) {
  if (badge === 'W') {
    return 'bg-red-600 text-white';
  }
  if (badge === '4') {
    return 'bg-sky-600 text-white';
  }
  if (badge === '6') {
    return 'bg-emerald-600 text-white';
  }
  if (badge.startsWith('WD') || badge.startsWith('NB')) {
    return 'bg-amber-100 text-amber-900 border border-amber-300';
  }
  if (badge === '0') {
    return 'bg-slate-200 text-slate-700';
  }
  return 'bg-slate-100 text-slate-800';
}

export function MatchDetailPage({
  matchId,
  initialTab = 'commentary',
  onNavigate,
  onRequireAuth,
}) {
  const { isAuthenticated } = useAuth();
  const {
    match,
    innings,
    balls,
    hasOlderBalls,
    loadingOlder,
    loading,
    error,
    connectionStatus,
    loadOlderBalls,
  } = useLiveMatch(matchId);

  const activeTab = initialTab || 'commentary';
  const [selectedInningsNumber, setSelectedInningsNumber] = useState(null);
  const [collapsedOvers, setCollapsedOvers] = useState(() => new Set());
  const [showStickyHeader, setShowStickyHeader] = useState(false);

  const headerRef = useRef(null);
  const pendingScrollRestoreRef = useRef(null);

  useEffect(() => {
    const node = headerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      return undefined;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        setShowStickyHeader(!entry.isIntersecting);
      },
      { threshold: 0 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [match?.id]);

  useLayoutEffect(() => {
    const pending = pendingScrollRestoreRef.current;
    if (pending !== null && !loadingOlder) {
      const delta = document.documentElement.scrollHeight - pending.prevHeight;
      if (delta > 0) {
        window.scrollTo({ top: pending.prevScrollY + delta });
      }
      pendingScrollRestoreRef.current = null;
    }
  }, [balls.length, loadingOlder]);

  const displayedInnings = useMemo(() => {
    if (!innings.length) {
      return null;
    }
    const targetNumber = selectedInningsNumber ?? match?.currentInnings ?? 1;
    return (
      innings.find((inn) => inn.inningsNumber === targetNumber) ||
      innings[innings.length - 1]
    );
  }, [innings, selectedInningsNumber, match?.currentInnings]);

  const activeBalls = useMemo(() => {
    if (!displayedInnings) {
      return [];
    }
    return balls.filter((b) => b.inningsId === displayedInnings.id);
  }, [balls, displayedInnings]);

  const breakdown = useMemo(
    () => computeInningsBreakdown(activeBalls),
    [activeBalls]
  );

  const recentOvers = useMemo(
    () => getRecentOvers(activeBalls, 3),
    [activeBalls]
  );

  const commentaryOvers = useMemo(
    () => groupOversForCommentary(activeBalls),
    [activeBalls]
  );

  const latestOverNumber =
    commentaryOvers.length > 0 ? commentaryOvers[0].overNumber : null;

  const firstInnings = innings.find((inn) => inn.inningsNumber === 1);
  const secondInnings = innings.find((inn) => inn.inningsNumber === 2);
  const target =
    firstInnings && secondInnings ? firstInnings.totalRuns + 1 : null;
  const remainingBalls = secondInnings
    ? Math.max(0, MAX_LEGAL_BALLS_PER_INNINGS - secondInnings.legalBalls)
    : 0;
  const runsNeeded =
    target !== null && secondInnings
      ? Math.max(0, target - secondInnings.totalRuns)
      : null;
  const requiredRunRate =
    runsNeeded !== null && remainingBalls > 0 && runsNeeded > 0
      ? ((runsNeeded * 6) / remainingBalls).toFixed(2)
      : null;

  function isOverExpanded(overNumber) {
    if (collapsedOvers.has(overNumber)) {
      return false;
    }
    if (overNumber === latestOverNumber) {
      return true;
    }
    return commentaryOvers.length <= 2;
  }

  function toggleOver(overNumber) {
    setCollapsedOvers((prev) => {
      const next = new Set(prev);
      if (isOverExpanded(overNumber)) {
        next.add(overNumber);
      } else {
        next.delete(overNumber);
      }
      return next;
    });
  }

  function handleJumpToOver(overNumber) {
    setCollapsedOvers((prev) => {
      const next = new Set(prev);
      next.delete(overNumber);
      return next;
    });
    requestAnimationFrame(() => {
      const targetEl = document.getElementById(`over-section-${overNumber}`);
      targetEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  async function handleLoadOlder() {
    pendingScrollRestoreRef.current = {
      prevHeight: document.documentElement.scrollHeight,
      prevScrollY: window.scrollY,
    };
    const loaded = await loadOlderBalls();
    if (!loaded) {
      pendingScrollRestoreRef.current = null;
    }
  }

  if (loading) {
    return (
      <div className="mx-auto mt-6 max-w-4xl space-y-4 px-4">
        <div className="h-8 w-40 animate-pulse rounded bg-slate-200" />
        <div className="h-36 animate-pulse rounded-xl bg-slate-200" />
        <div className="h-64 animate-pulse rounded-xl bg-slate-200" />
      </div>
    );
  }

  if (error || !match) {
    return (
      <div className="mx-auto mt-8 max-w-2xl px-4">
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-red-900">
          <h1 className="text-lg font-semibold">Unable to load match</h1>
          <p className="mt-1 text-sm">{error || 'Match not found.'}</p>
          <button
            type="button"
            onClick={() => onNavigate('matches')}
            className="mt-4 rounded-md bg-white px-4 py-2 text-sm font-medium text-slate-800 shadow-xs ring-1 ring-slate-300 hover:bg-slate-50"
          >
            Back to Matches
          </button>
        </div>
      </div>
    );
  }

  const conn = CONNECTION_STYLES[connectionStatus] || CONNECTION_STYLES.offline;
  const crr = displayedInnings
    ? calculateRunRate(displayedInnings.totalRuns, displayedInnings.legalBalls)
    : '0.00';

  return (
    <>
      {showStickyHeader && displayedInnings && (
        <div className="fixed inset-x-0 top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-2 text-xs sm:text-sm">
            <div className="flex min-w-0 items-center gap-2 truncate">
              <span className="font-bold text-slate-900">
                {getTeamInitials(displayedInnings.battingTeam)}{' '}
                {displayedInnings.totalRuns}/{displayedInnings.wickets}
              </span>
              <span className="text-slate-600">
                ({formatOvers(displayedInnings.legalBalls)} ov)
              </span>
              <span className="hidden truncate text-slate-500 sm:inline">
                vs {displayedInnings.bowlingTeam}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="rounded bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-white">
                {match.status}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${conn.pill}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${conn.dot}`} />
                {conn.label}
              </span>
            </div>
          </div>
        </div>
      )}

      <div className="mx-auto mt-5 max-w-4xl space-y-5 px-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onNavigate('matches')}
            className="text-sm font-medium text-emerald-700 hover:underline"
          >
            &larr; All Matches
          </button>

          <span
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${conn.pill}`}
          >
            <span className={`h-2 w-2 rounded-full ${conn.dot}`} />
            {conn.label}
          </span>
        </div>

        {/* Match Header + Live Scoreboard */}
        <section
          ref={headerRef}
          className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-xs font-bold text-emerald-800">
                {getTeamInitials(match.teamA)}
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-base font-bold text-slate-900 sm:text-xl">
                  {match.title}
                </h1>
                <p className="text-xs text-slate-600 sm:text-sm">
                  {match.teamA} vs {match.teamB} · Innings {match.currentInnings}
                </p>
              </div>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-xs font-bold text-slate-700">
                {getTeamInitials(match.teamB)}
              </div>
            </div>

            <span className="rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold tracking-wide text-white">
              {match.status}
            </span>
          </div>

          {displayedInnings ? (
            <div className="mt-4 border-t border-slate-100 pt-4">
              <div className="flex flex-wrap items-baseline justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    {displayedInnings.battingTeam} · Innings{' '}
                    {displayedInnings.inningsNumber}
                  </p>
                  <div className="mt-1 flex items-baseline gap-3">
                    <span className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
                      {getTeamInitials(displayedInnings.battingTeam)}{' '}
                      {displayedInnings.totalRuns}/{displayedInnings.wickets}
                    </span>
                    <span className="text-base font-medium text-slate-600">
                      ({formatOvers(displayedInnings.legalBalls)} ov)
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 text-sm sm:gap-5">
                  <div>
                    <span className="block text-xs text-slate-500">CRR</span>
                    <span className="font-semibold text-slate-900">{crr}</span>
                  </div>
                  {target !== null && (
                    <div>
                      <span className="block text-xs text-slate-500">Target</span>
                      <span className="font-semibold text-slate-900">{target}</span>
                    </div>
                  )}
                  {requiredRunRate !== null && (
                    <div>
                      <span className="block text-xs text-slate-500">RRR</span>
                      <span className="font-semibold text-slate-900">
                        {requiredRunRate}
                      </span>
                    </div>
                  )}
                  <div>
                    <span className="block text-xs text-slate-500">Extras</span>
                    <span className="font-semibold text-slate-900">
                      {breakdown.extras}
                    </span>
                  </div>
                </div>
              </div>

              {innings.length > 1 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {innings.map((inn) => {
                    const isSelected = inn.id === displayedInnings.id;
                    return (
                      <button
                        key={inn.id}
                        type="button"
                        onClick={() => setSelectedInningsNumber(inn.inningsNumber)}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          isSelected
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {inn.battingTeam}: {inn.totalRuns}/{inn.wickets} (
                        {formatOvers(inn.legalBalls)})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500">
              Innings data is not available yet.
            </p>
          )}
        </section>

        {/* Recent Overs: Current Over + 2 Previous Completed Overs */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Recent Overs</h2>
            <span className="text-xs text-slate-500">
              Current &amp; last 2 overs
            </span>
          </div>
          {recentOvers.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">
              No deliveries recorded yet.
            </p>
          ) : (
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              {recentOvers.map((over) => (
                <div
                  key={over.overNumber}
                  className={`rounded-lg border p-3 ${
                    over.isCurrent
                      ? 'border-emerald-200 bg-emerald-50/40'
                      : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">
                      Over {over.overNumber + 1}
                      {over.isCurrent ? ' (In Progress)' : ''}
                    </span>
                    <span className="text-slate-600">{over.runs} runs</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {over.balls.map((ball) => {
                      const badge = getDeliveryBadge(ball);
                      return (
                        <span
                          key={ball.id || ball.seq}
                          title={`${ball.overNumber}.${ball.ballNumber} - ${describeBallEvent(ball)}`}
                          className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-xs font-semibold ${badgeTone(
                            badge
                          )}`}
                        >
                          {badge}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Match Navigation Tabs */}
        <nav
          aria-label="Match sections"
          className="flex gap-1 overflow-x-auto border-b border-slate-200"
        >
          {MATCH_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onNavigate('matchDetail', matchId, tab.id)}
              className={`shrink-0 border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                activeTab === tab.id
                  ? 'border-emerald-600 text-emerald-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {/* Commentary Tab */}
        {activeTab === 'commentary' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Ball-by-Ball Commentary
                </h2>
                <p className="text-xs text-slate-500">
                  Showing {activeBalls.length} loaded deliveries
                </p>
              </div>

              {commentaryOvers.length > 0 && (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="jump-to-over"
                    className="text-xs font-medium text-slate-600"
                  >
                    Jump to over:
                  </label>
                  <select
                    id="jump-to-over"
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value !== '') {
                        handleJumpToOver(Number(e.target.value));
                      }
                    }}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                  >
                    <option value="" disabled>
                      Select over
                    </option>
                    {commentaryOvers.map((over) => (
                      <option key={over.overNumber} value={over.overNumber}>
                        Over {over.overNumber + 1}
                        {over.overNumber === latestOverNumber ? ' (Current)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {commentaryOvers.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500 shadow-xs">
                Waiting for the first delivery...
              </div>
            ) : (
              <div className="space-y-3">
                {commentaryOvers.map((over) => {
                  const expanded = isOverExpanded(over.overNumber);
                  const isCurrent = over.overNumber === latestOverNumber;
                  return (
                    <div
                      key={over.overNumber}
                      id={`over-section-${over.overNumber}`}
                      className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs"
                    >
                      <button
                        type="button"
                        onClick={() => toggleOver(over.overNumber)}
                        className="flex w-full items-center justify-between bg-slate-50 px-4 py-3 text-left hover:bg-slate-100/70"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">
                            Over {over.overNumber + 1}
                          </span>
                          {isCurrent && (
                            <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                              Latest
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-xs text-slate-600">
                          <span>
                            {over.runs} runs · {over.balls.length} deliveries
                          </span>
                          <span className="font-semibold text-slate-800">
                            {expanded ? 'Hide' : 'Show'}
                          </span>
                        </div>
                      </button>

                      {expanded && (
                        <ul className="divide-y divide-slate-100">
                          {over.balls.map((ball) => {
                            const badge = getDeliveryBadge(ball);
                            return (
                              <li
                                key={ball.id || ball.seq}
                                className="flex items-start gap-3 px-4 py-3"
                              >
                                <span className="w-10 shrink-0 pt-0.5 font-mono text-xs font-semibold text-slate-600">
                                  {ball.overNumber}.{ball.ballNumber}
                                </span>
                                <span
                                  className={`inline-flex h-7 min-w-9 shrink-0 items-center justify-center rounded-md px-2 text-xs font-bold ${badgeTone(
                                    badge
                                  )}`}
                                >
                                  {badge}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p className="text-sm text-slate-800">
                                    {describeBallEvent(ball)}
                                  </p>
                                  <p className="mt-0.5 text-xs text-slate-400">
                                    Seq #{ball.seq}
                                    {!ball.isLegal ? ' · Extra delivery' : ''}
                                  </p>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {hasOlderBalls && (
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  disabled={loadingOlder}
                  onClick={handleLoadOlder}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-xs hover:bg-slate-50 disabled:opacity-50"
                >
                  {loadingOlder ? 'Loading older deliveries...' : 'Load older deliveries'}
                </button>
              </div>
            )}
          </section>
        )}

        {/* Scorecard Tab */}
        {activeTab === 'scorecard' && (
          <section className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h2 className="text-base font-semibold text-slate-900">
                Batting Summary — {displayedInnings?.battingTeam}
              </h2>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg bg-slate-50 p-3">
                  <span className="text-xs text-slate-500">Total Score</span>
                  <p className="text-lg font-bold text-slate-900">
                    {displayedInnings?.totalRuns ?? 0}/{displayedInnings?.wickets ?? 0}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <span className="text-xs text-slate-500">Fours / Sixes</span>
                  <p className="text-lg font-bold text-slate-900">
                    {breakdown.fours} / {breakdown.sixes}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <span className="text-xs text-slate-500">Dot Balls</span>
                  <p className="text-lg font-bold text-slate-900">
                    {breakdown.dotBalls}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <span className="text-xs text-slate-500">Extras</span>
                  <p className="text-xs font-medium text-slate-700">
                    {breakdown.extras} (WD {breakdown.wides}, NB {breakdown.noBalls}, B{' '}
                    {breakdown.byes}, LB {breakdown.legByes}, P {breakdown.penalties})
                  </p>
                </div>
              </div>
              <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 sm:text-sm">
                Individual batter statistics (batter name, runs, balls faced, 4s, 6s,
                strike rate) are unavailable because <code>BallEvent</code> does not
                yet store player identities.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h2 className="text-base font-semibold text-slate-900">
                Bowling Summary — {displayedInnings?.bowlingTeam}
              </h2>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg bg-slate-50 p-3">
                  <span className="text-xs text-slate-500">Overs Bowled</span>
                  <p className="text-lg font-bold text-slate-900">
                    {formatOvers(displayedInnings?.legalBalls ?? 0)}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <span className="text-xs text-slate-500">Wickets Taken</span>
                  <p className="text-lg font-bold text-slate-900">
                    {displayedInnings?.wickets ?? 0}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <span className="text-xs text-slate-500">Economy Rate</span>
                  <p className="text-lg font-bold text-slate-900">{crr}</p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <span className="text-xs text-slate-500">Wides / No-Balls</span>
                  <p className="text-lg font-bold text-slate-900">
                    {breakdown.wides} / {breakdown.noBalls}
                  </p>
                </div>
              </div>
              <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 sm:text-sm">
                Individual bowler statistics (bowler name, overs, maidens, runs
                conceded, wickets, economy) are unavailable because{' '}
                <code>BallEvent</code> does not yet store bowler identities.
              </p>
            </div>
          </section>
        )}

        {/* Predictions / Leaderboard / Chat Tabs */}
        {(activeTab === 'predictions' ||
          activeTab === 'leaderboard' ||
          activeTab === 'chat') &&
          (!isAuthenticated ? (
            <LoginPromptCard
              feature={activeTab}
              onSignIn={() =>
                onRequireAuth('login', {
                  route: 'matchDetail',
                  matchId,
                  tab: activeTab,
                })
              }
              onCreateAccount={() =>
                onRequireAuth('signup', {
                  route: 'matchDetail',
                  matchId,
                  tab: activeTab,
                })
              }
              onContinueBrowsing={() =>
                onNavigate('matchDetail', matchId, 'commentary')
              }
            />
          ) : (
            <section className="rounded-xl border border-slate-200 bg-white p-6 text-center shadow-xs">
              <span className="inline-block rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                Upcoming Milestone
              </span>
              <h2 className="mt-3 text-lg font-bold text-slate-900">
                {MATCH_TABS.find((t) => t.id === activeTab)?.label} Coming Soon
              </h2>
              <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
                You are signed in and ready. This section will be enabled in an
                upcoming milestone.
              </p>
            </section>
          ))}
      </div>
    </>
  );
}
