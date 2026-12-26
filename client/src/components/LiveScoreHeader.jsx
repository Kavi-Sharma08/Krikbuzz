import {
  calculateRunRate,
  formatOvers,
  getTeamInitials,
} from '../utils/cricket.js';
import { ConnectionStatusBadge, MatchStatus } from './MatchStatus.jsx';

export function LiveScoreHeader({
  match,
  displayedInnings,
  activeScorecard,
  inningsList,
  extrasTotal,
  target,
  requiredRunRate,
  connectionStatus,
  showStickyHeader,
  headerRef,
  onSelectInnings,
}) {
  const crr = displayedInnings
    ? calculateRunRate(displayedInnings.totalRuns, displayedInnings.legalBalls)
    : '0.00';

  const currentStriker = activeScorecard?.currentStriker || null;
  const currentNonStriker = activeScorecard?.currentNonStriker || null;
  const currentBowler = activeScorecard?.currentBowler || null;

  const strikerRow = currentStriker
    ? activeScorecard?.batting?.find(
        (b) => b.matchPlayerId === currentStriker.matchPlayerId
      )
    : null;
  const nonStrikerRow = currentNonStriker
    ? activeScorecard?.batting?.find(
        (b) => b.matchPlayerId === currentNonStriker.matchPlayerId
      )
    : null;
  const bowlerRow = currentBowler
    ? activeScorecard?.bowling?.find(
        (b) => b.matchPlayerId === currentBowler.matchPlayerId
      )
    : null;

  return (
    <>
      {displayedInnings && (
        <span className="sr-only" aria-live="polite" aria-atomic="true">
          {displayedInnings.battingTeam} {displayedInnings.totalRuns} for{' '}
          {displayedInnings.wickets} in {formatOvers(displayedInnings.legalBalls)} overs
        </span>
      )}
      {showStickyHeader && displayedInnings && (
        <div className="fixed inset-x-0 top-0 z-30 border-b-[3px] border-[#11150C] bg-[#1FAE54] text-white">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-2">
            <div className="flex min-w-0 items-center gap-2 truncate">
              <span className="font-display tabular-nums text-sm font-extrabold sm:text-base">
                {getTeamInitials(displayedInnings.battingTeam)}{' '}
                {displayedInnings.totalRuns}/{displayedInnings.wickets}
              </span>
              <span className="tabular-nums bg-[#11150C] px-1.5 py-0.5 text-xs font-bold text-[#FFC700]">
                {formatOvers(displayedInnings.legalBalls)} ov
              </span>
              <span className="hidden truncate text-xs font-bold text-[#FFF7DB] sm:inline">
                vs {displayedInnings.bowlingTeam}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <MatchStatus status={match.status} />
              <ConnectionStatusBadge connectionStatus={connectionStatus} />
            </div>
          </div>
        </div>
      )}

      <section ref={headerRef} className="kb-card overflow-hidden">
        {/* Top Match Title Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-[3px] border-[#11150C] bg-[#11150C] px-4 py-3 text-[#FFF7DB]">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-8 w-10 shrink-0 items-center justify-center border-2 border-[#FFF7DB] bg-[#1FAE54] text-xs font-extrabold text-white">
              {getTeamInitials(match.teamA)}
            </span>
            <div className="min-w-0">
              <h1 className="font-display truncate text-base font-extrabold tracking-tight sm:text-lg">
                {match.title}
              </h1>
              <p className="text-xs font-medium text-[#FFF7DB]/80">
                {match.teamA} vs {match.teamB} · Innings {match.currentInnings}
              </p>
            </div>
            <span className="inline-flex h-8 w-10 shrink-0 items-center justify-center border-2 border-[#FFF7DB] bg-[#FFC700] text-xs font-extrabold text-[#11150C]">
              {getTeamInitials(match.teamB)}
            </span>
          </div>
          <MatchStatus status={match.status} />
        </div>

        {/* Segmented Scoreboard */}
        {displayedInnings ? (
          <div>
            <div className="grid grid-cols-1 md:grid-cols-12">
              {/* Green Score Block */}
              <div className="flex flex-col justify-between border-b-[3px] border-[#11150C] bg-[#1FAE54] p-4 text-white md:col-span-7 md:border-r-[3px] md:border-b-0 sm:p-5">
                <span className="text-xs font-bold uppercase tracking-widest text-[#FFF7DB]">
                  {displayedInnings.battingTeam} · Innings{' '}
                  {displayedInnings.inningsNumber}
                </span>
                <div className="mt-2 flex flex-wrap items-baseline gap-3">
                  <span className="font-display tabular-nums text-4xl font-extrabold tracking-tight sm:text-5xl">
                    {getTeamInitials(displayedInnings.battingTeam)}{' '}
                    {displayedInnings.totalRuns}/{displayedInnings.wickets}
                  </span>
                  <span className="tabular-nums border-2 border-[#11150C] bg-[#11150C] px-2.5 py-1 text-sm font-bold text-[#FFC700]">
                    {formatOvers(displayedInnings.legalBalls)} overs
                  </span>
                </div>
              </div>

              {/* Yellow Match Context Block */}
              <div className="grid grid-cols-2 gap-3 bg-[#FFC700] p-4 text-[#11150C] md:col-span-5 sm:p-5">
                <div className="border-2 border-[#11150C] bg-white p-2.5">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-[#11150C]/70">
                    CRR
                  </span>
                  <span className="font-display tabular-nums text-xl font-extrabold">
                    {crr}
                  </span>
                </div>
                <div className="border-2 border-[#11150C] bg-white p-2.5">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-[#11150C]/70">
                    Extras
                  </span>
                  <span className="font-display tabular-nums text-xl font-extrabold">
                    {extrasTotal}
                  </span>
                </div>
                {target !== null ? (
                  <>
                    <div className="border-2 border-[#11150C] bg-white p-2.5">
                      <span className="block text-[11px] font-bold uppercase tracking-wider text-[#11150C]/70">
                        Target
                      </span>
                      <span className="font-display tabular-nums text-xl font-extrabold">
                        {target}
                      </span>
                    </div>
                    <div className="border-2 border-[#11150C] bg-white p-2.5">
                      <span className="block text-[11px] font-bold uppercase tracking-wider text-[#11150C]/70">
                        {match.status === 'COMPLETED' ? 'Status' : 'RRR'}
                      </span>
                      <span className="font-display tabular-nums text-xl font-extrabold">
                        {match.status === 'COMPLETED' ? 'Final' : (requiredRunRate ?? '—')}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="col-span-2 border-2 border-[#11150C] bg-white px-3 py-2 text-xs font-bold">
                    Bowling: {displayedInnings.bowlingTeam}
                  </div>
                )}
              </div>
            </div>

            {/* Active Batters & Bowler Strip (only shown when player data exists) */}
            {match.status === 'COMPLETED' && match.result?.resultText && (
              <div
                role="status"
                className={`border-t-[3px] border-[#11150C] px-4 py-2.5 text-sm font-extrabold uppercase tracking-wide ${
                  match.result.isTie
                    ? 'bg-[#FFC700] text-[#11150C]'
                    : 'bg-[#1FAE54] text-white'
                }`}
              >
                Result: {match.result.resultText}
              </div>
            )}
            {(currentStriker || currentNonStriker || currentBowler) && (
              <div className="grid grid-cols-1 gap-3 border-t-[3px] border-[#11150C] bg-white p-4 sm:grid-cols-3">
                <div className="border-2 border-[#11150C] bg-[#FFF7DB] px-3 py-2">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-[#11150C]/70">
                    Striker *
                  </span>
                  {currentStriker ? (
                    <div className="mt-0.5 flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-bold">
                        {currentStriker.fullName}
                      </span>
                      {strikerRow && (
                        <span className="tabular-nums shrink-0 text-xs font-extrabold">
                          {strikerRow.runs} ({strikerRow.ballsFaced})
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs font-medium text-[#11150C]/60">—</span>
                  )}
                </div>

                <div className="border-2 border-[#11150C] bg-white px-3 py-2">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-[#11150C]/70">
                    Non-Striker
                  </span>
                  {currentNonStriker ? (
                    <div className="mt-0.5 flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-bold">
                        {currentNonStriker.fullName}
                      </span>
                      {nonStrikerRow && (
                        <span className="tabular-nums shrink-0 text-xs font-extrabold">
                          {nonStrikerRow.runs} ({nonStrikerRow.ballsFaced})
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs font-medium text-[#11150C]/60">—</span>
                  )}
                </div>

                <div className="border-2 border-[#11150C] bg-white px-3 py-2">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-[#11150C]/70">
                    Bowler
                  </span>
                  {currentBowler ? (
                    <div className="mt-0.5 flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-bold">
                        {currentBowler.fullName}
                      </span>
                      {bowlerRow && (
                        <span className="tabular-nums shrink-0 text-xs font-extrabold">
                          {bowlerRow.wickets}-{bowlerRow.runsConceded} ({bowlerRow.overs})
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs font-medium text-[#11150C]/60">
                      Next over pending
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Innings Switcher */}
            {inningsList.length > 1 && (
              <div className="flex flex-wrap gap-2 border-t-[3px] border-[#11150C] bg-[#FFF7DB] px-4 py-3">
                {inningsList.map((inn) => {
                  const isSelected = inn.id === displayedInnings.id;
                  return (
                    <button
                      key={inn.id}
                      type="button"
                      onClick={() => onSelectInnings(inn.inningsNumber)}
                      className={`kb-btn px-3 py-1.5 text-xs font-bold ${
                        isSelected
                          ? 'bg-[#11150C] text-[#FFC700]'
                          : 'bg-white text-[#11150C]'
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
          <div className="bg-white p-5 text-sm font-medium">
            Innings data is not available yet.
          </div>
        )}
      </section>
    </>
  );
}
