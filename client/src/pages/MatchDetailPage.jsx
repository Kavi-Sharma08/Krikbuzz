import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { BattingScorecard } from '../components/BattingScorecard.jsx';
import { BowlingScorecard } from '../components/BowlingScorecard.jsx';
import { CommentaryFeed } from '../components/CommentaryFeed.jsx';
import { ExtrasSummary } from '../components/ExtrasSummary.jsx';
import { LeaderboardPanel } from '../components/LeaderboardPanel.jsx';
import { LiveScoreHeader } from '../components/LiveScoreHeader.jsx';
import { LoginPromptCard } from '../components/LoginPromptCard.jsx';
import { ConnectionStatusBadge } from '../components/MatchStatus.jsx';
import { MatchTabs } from '../components/MatchTabs.jsx';
import { PredictionsPanel } from '../components/PredictionsPanel.jsx';
import { RecentOvers } from '../components/RecentOvers.jsx';
import { useLiveMatch } from '../match/useLiveMatch.js';
import {
  computeInningsBreakdown,
  getRecentOvers,
  groupOversForCommentary,
  MAX_LEGAL_BALLS_PER_INNINGS,
} from '../utils/cricket.js';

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
    scorecardInnings,
    balls,
    hasOlderBalls,
    loadingOlder,
    loading,
    error,
    connectionStatus,
    settlementVersion,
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

  const activeScorecard = useMemo(() => {
    if (!displayedInnings || !scorecardInnings.length) {
      return null;
    }
    return (
      scorecardInnings.find((inn) => inn.id === displayedInnings.id) || null
    );
  }, [displayedInnings, scorecardInnings]);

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
      <div className="mx-auto mt-6 max-w-5xl space-y-4 px-4">
        <div className="kb-card-sm h-10 w-44 animate-pulse bg-white" />
        <div className="kb-card h-44 animate-pulse bg-white" />
        <div className="kb-card h-64 animate-pulse bg-white" />
      </div>
    );
  }

  if (error || !match) {
    return (
      <div className="mx-auto mt-8 max-w-2xl px-4">
        <div className="kb-card bg-[#E63946] p-6 text-white">
          <h1 className="font-display text-xl font-extrabold">
            Unable to load match
          </h1>
          <p className="mt-1 text-sm font-medium">
            {error || 'Match not found.'}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('matches')}
            className="kb-btn mt-4 bg-[#FFF7DB] px-4 py-2 text-sm font-extrabold text-[#11150C]"
          >
            &larr; Back to Matches
          </button>
        </div>
      </div>
    );
  }

  const extrasForDisplay = activeScorecard?.extras || {
    wides: breakdown.wides,
    noBalls: breakdown.noBalls,
    byes: breakdown.byes,
    legByes: breakdown.legByes,
    penalties: breakdown.penalties,
    total: breakdown.extras,
  };

  return (
    <div className="mx-auto mt-5 max-w-5xl space-y-5 px-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onNavigate('matches')}
          className="kb-btn bg-white px-3 py-1.5 text-xs font-extrabold uppercase tracking-wider text-[#11150C]"
        >
          &larr; All Matches
        </button>

        <ConnectionStatusBadge connectionStatus={connectionStatus} />
      </div>

      <LiveScoreHeader
        match={match}
        displayedInnings={displayedInnings}
        activeScorecard={activeScorecard}
        inningsList={innings}
        extrasTotal={extrasForDisplay.total}
        target={target}
        requiredRunRate={requiredRunRate}
        connectionStatus={connectionStatus}
        showStickyHeader={showStickyHeader}
        headerRef={headerRef}
        onSelectInnings={setSelectedInningsNumber}
      />

      <RecentOvers recentOvers={recentOvers} />

      <MatchTabs
        activeTab={activeTab}
        onSelectTab={(tabId) => onNavigate('matchDetail', matchId, tabId)}
      />

      {activeTab === 'commentary' && (
        <CommentaryFeed
          commentaryOvers={commentaryOvers}
          activeBallsCount={activeBalls.length}
          latestOverNumber={latestOverNumber}
          isOverExpanded={isOverExpanded}
          onToggleOver={toggleOver}
          onJumpToOver={handleJumpToOver}
          hasOlderBalls={hasOlderBalls}
          loadingOlder={loadingOlder}
          onLoadOlder={handleLoadOlder}
        />
      )}

      {activeTab === 'scorecard' && displayedInnings && (
        <div className="space-y-5">
          <BattingScorecard
            battingTeam={displayedInnings.battingTeam}
            rows={activeScorecard?.batting}
            currentStrikerId={activeScorecard?.currentStriker?.matchPlayerId}
          />
          <BowlingScorecard
            bowlingTeam={displayedInnings.bowlingTeam}
            rows={activeScorecard?.bowling}
          />
          <ExtrasSummary
            innings={displayedInnings}
            extras={extrasForDisplay}
            fallOfWickets={activeScorecard?.fallOfWickets}
            partnerships={activeScorecard?.partnerships}
          />
        </div>
      )}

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
        ) : activeTab === 'predictions' ? (
          <PredictionsPanel
            matchId={matchId}
            matchTitle={match.title}
            ballsCount={balls.length}
            settlementVersion={settlementVersion}
          />
        ) : activeTab === 'leaderboard' ? (
          <LeaderboardPanel
            matchId={matchId}
            matchTitle={match.title}
            settlementVersion={settlementVersion}
          />
        ) : (
          <section className="kb-card bg-white p-6 text-center">
            <span className="inline-block border-2 border-[#11150C] bg-[#FFC700] px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-[#11150C]">
              Upcoming Milestone
            </span>
            <h2 className="font-display mt-3 text-xl font-extrabold text-[#11150C]">
              Fan Chat &amp; Ask the Match Coming Soon
            </h2>
            <p className="mx-auto mt-1 max-w-md text-sm font-medium text-[#11150C]/75">
              You are signed in and ready. Backend endpoints for this module will
              be connected in the next milestone.
            </p>
          </section>
        ))}
    </div>
  );
}
