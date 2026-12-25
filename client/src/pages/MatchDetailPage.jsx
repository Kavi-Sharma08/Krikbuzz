import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { AskMatchPanel } from '../components/AskMatchPanel.jsx';
import { BattingScorecard } from '../components/BattingScorecard.jsx';
import { BowlingScorecard } from '../components/BowlingScorecard.jsx';
import { ChatPanel } from '../components/ChatPanel.jsx';
import { CommentaryFeed } from '../components/CommentaryFeed.jsx';
import { ExtrasSummary } from '../components/ExtrasSummary.jsx';
import { InningsSummaryCard } from '../components/InningsSummaryCard.jsx';
import { LeaderboardPanel } from '../components/LeaderboardPanel.jsx';
import { LiveScoreHeader } from '../components/LiveScoreHeader.jsx';
import { LoginPromptCard } from '../components/LoginPromptCard.jsx';
import { ConnectionStatusBadge } from '../components/MatchStatus.jsx';
import { MatchTabs } from '../components/MatchTabs.jsx';
import { PredictionsPanel } from '../components/PredictionsPanel.jsx';
import { RecentOvers } from '../components/RecentOvers.jsx';
import { useLiveMatch } from '../match/useLiveMatch.js';
import { useConnectivity } from '../pwa/useConnectivity.js';
import {
  computeInningsBreakdown,
  getRecentOvers,
  groupOversForCommentary,
  MAX_LEGAL_BALLS_PER_INNINGS,
  resolveOverExpanded,
  toggleOverExpansion,
} from '../utils/cricket.js';

export function MatchDetailPage({
  matchId,
  initialTab = 'commentary',
  onNavigate,
  onRequireAuth,
}) {
  const { isAuthenticated } = useAuth();
  const { isOnline } = useConnectivity();
  const {
    match,
    innings,
    scorecardInnings,
    balls,
    commentaryBySeq,
    inningsSummariesById,
    hasOlderBalls,
    loadingOlder,
    loading,
    error,
    isOfflineData,
    cachedAt,
    connectionStatus,
    settlementVersion,
    incomingChatMessages,
    loadOlderBalls,
  } = useLiveMatch(matchId);

  const activeTab = initialTab || 'commentary';
  const [selectedInningsNumber, setSelectedInningsNumber] = useState(null);
  const [overExpansionOverrides, setOverExpansionOverrides] = useState({});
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

  const activeInningsKey = displayedInnings?.id ?? 'default';
  const activeOverrides = useMemo(
    () => overExpansionOverrides[activeInningsKey] || {},
    [overExpansionOverrides, activeInningsKey]
  );

  function isOverExpanded(overNumber) {
    return resolveOverExpanded(overNumber, {
      latestOverNumber,
      totalOvers: commentaryOvers.length,
      overrides: activeOverrides,
    });
  }

  function toggleOver(overNumber) {
    setOverExpansionOverrides((prev) => ({
      ...prev,
      [activeInningsKey]: toggleOverExpansion(
        prev[activeInningsKey] || {},
        overNumber,
        {
          latestOverNumber,
          totalOvers: commentaryOvers.length,
        }
      ),
    }));
  }

  function handleJumpToOver(overNumber) {
    setOverExpansionOverrides((prev) => ({
      ...prev,
      [activeInningsKey]: {
        ...(prev[activeInningsKey] || {}),
        [overNumber]: true,
      },
    }));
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
      <div
        className="mx-auto mt-6 max-w-5xl space-y-4 px-4"
        role="status"
        aria-busy="true"
        aria-label="Loading match details"
      >
        <div className="kb-card-sm h-10 w-44 animate-pulse bg-white" />
        <div className="kb-card h-44 animate-pulse bg-white" />
        <div className="kb-card h-64 animate-pulse bg-white" />
      </div>
    );
  }

  if (error || !match) {
    const offlineMissing = !isOnline;
    return (
      <div className="mx-auto mt-8 max-w-2xl px-4">
        <div
          role="alert"
          className={`kb-card p-6 ${
            offlineMissing
              ? 'bg-[#FFC700] text-[#11150C]'
              : 'bg-[#E63946] text-white'
          }`}
        >
          <h1 className="font-display text-xl font-extrabold">
            {offlineMissing
              ? 'No cached scorecard available offline'
              : 'Unable to load match'}
          </h1>
          <p className="mt-1 text-sm font-medium">
            {offlineMissing
              ? 'This match has not been cached on this device yet. Open the match while online first to view its scorecard offline.'
              : error || 'Match not found.'}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="kb-btn bg-white px-4 py-2 text-sm font-extrabold text-[#11150C]"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => onNavigate('matches')}
              className="kb-btn bg-[#FFF7DB] px-4 py-2 text-sm font-extrabold text-[#11150C]"
            >
              &larr; Back to Matches
            </button>
          </div>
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

      {isOfflineData ? (
        <div
          role="status"
          aria-live="polite"
          className="kb-card-sm flex flex-wrap items-center justify-between gap-2 bg-[#FFC700] px-4 py-2.5 text-xs font-extrabold text-[#11150C]"
        >
          <span>
            Offline — showing last saved score
            {cachedAt
              ? ` · Last updated ${new Date(cachedAt).toLocaleString()}`
              : ''}
          </span>
        </div>
      ) : (
        (connectionStatus === 'reconnecting' ||
          connectionStatus === 'offline') && (
          <div
            role="status"
            aria-live="polite"
            className="kb-card-sm flex flex-wrap items-center justify-between gap-2 bg-[#FFC700] px-4 py-2.5 text-xs font-extrabold text-[#11150C]"
          >
            <span>
              {connectionStatus === 'reconnecting'
                ? 'Live connection interrupted — reconnecting. Displayed score may be temporarily outdated.'
                : 'Disconnected from live stream — displayed score may be outdated.'}
            </span>
          </div>
        )
      )}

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

      <div
        id={`tabpanel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`tab-${activeTab}`}
      >
        {activeTab === 'commentary' && (
          <CommentaryFeed
            commentaryOvers={commentaryOvers}
            commentaryBySeq={commentaryBySeq}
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

        {activeTab === 'scorecard' &&
          (displayedInnings ? (
            <div className="space-y-5">
              <InningsSummaryCard
                matchId={matchId}
                inningsList={innings}
                displayedInnings={displayedInnings}
                inningsSummariesById={inningsSummariesById}
              />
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
          ) : (
            <div className="kb-card bg-white p-6 text-center text-sm font-bold text-[#11150C]/70">
              Innings scorecard will appear once play begins.
            </div>
          ))}

      {(activeTab === 'predictions' ||
        activeTab === 'leaderboard' ||
        activeTab === 'chat' ||
        activeTab === 'ask') &&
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
        ) : activeTab === 'chat' ? (
          <ChatPanel
            matchId={matchId}
            matchTitle={match.title}
            incomingChatMessages={incomingChatMessages}
            connectionStatus={connectionStatus}
          />
        ) : (
          <AskMatchPanel matchId={matchId} />
        ))}
      </div>
    </div>
  );
}
