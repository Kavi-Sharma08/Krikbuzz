import { useEffect, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import {
  formatOvers,
  MAX_LEGAL_BALLS_PER_INNINGS,
  MAX_WICKETS_PER_INNINGS,
} from '../utils/cricket.js';

export function InningsSummaryCard({
  matchId,
  inningsList = [],
  displayedInnings,
  inningsSummariesById = {},
}) {
  const { api } = useAuth();
  const [selectedSummaryInningsId, setSelectedSummaryInningsId] = useState(
    displayedInnings?.id || inningsList[0]?.id || null
  );
  const [localSummaries, setLocalSummaries] = useState({});
  const [failedFetchIds, setFailedFetchIds] = useState({});

  const activeInnings =
    inningsList.find((i) => i.id === selectedSummaryInningsId) ||
    displayedInnings ||
    inningsList[0] ||
    null;

  const activeId = activeInnings?.id || null;
  const fromLive = activeId ? inningsSummariesById[activeId] : null;
  const fromLocal = activeId ? localSummaries[activeId] : null;
  const summaryRecord =
    fromLive?.status === 'COMPLETED'
      ? fromLive
      : fromLive || fromLocal || null;

  const isCompletedInnings = activeInnings
    ? activeInnings.wickets >= MAX_WICKETS_PER_INNINGS ||
      activeInnings.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS
    : false;

  const isLoading = Boolean(
    activeId && isCompletedInnings && !summaryRecord && !failedFetchIds[activeId]
  );

  useEffect(() => {
    if (!activeId || !isCompletedInnings || fromLive?.status === 'COMPLETED') {
      return undefined;
    }
    let cancelled = false;
    api
      .getInningsSummary(matchId, activeId)
      .then((res) => {
        if (!cancelled && res?.inningsId) {
          setLocalSummaries((prev) => ({
            ...prev,
            [res.inningsId]: res,
          }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailedFetchIds((prev) => ({ ...prev, [activeId]: true }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [api, matchId, activeId, isCompletedInnings, fromLive?.status]);

  if (!activeInnings) {
    return null;
  }

  const status = summaryRecord?.status
    ? summaryRecord.status
    : isCompletedInnings
    ? 'PENDING'
    : 'NOT_AVAILABLE';

  const highlights = summaryRecord?.summary?.highlights || [];

  return (
    <section
      className="kb-card overflow-hidden"
      aria-label="AI Innings Summary"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-[3px] border-[#11150C] bg-[#11150C] px-4 py-3 text-[#FFF7DB]">
        <div>
          <h2 className="font-display text-base font-extrabold uppercase tracking-tight text-[#FFC700]">
            AI INNINGS SUMMARY
          </h2>
          <p className="text-xs font-bold text-[#FFF7DB]/85">
            {activeInnings.battingTeam} · {activeInnings.totalRuns}/
            {activeInnings.wickets} ({formatOvers(activeInnings.legalBalls)} ov)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {inningsList.length > 1 && (
            <div className="flex gap-1.5" role="group" aria-label="Select innings summary">
              {inningsList.map((inn) => {
                const isSelected = inn.id === activeInnings.id;
                return (
                  <button
                    key={inn.id}
                    type="button"
                    onClick={() => setSelectedSummaryInningsId(inn.id)}
                    className={`border-2 border-[#FFF7DB] px-2.5 py-1 text-xs font-extrabold uppercase ${
                      isSelected
                        ? 'bg-[#FFC700] text-[#11150C]'
                        : 'bg-transparent text-[#FFF7DB] hover:bg-white/10'
                    }`}
                  >
                    Inn {inn.inningsNumber}
                  </button>
                );
              })}
            </div>
          )}

          <span
            className={`border-2 border-[#FFF7DB] px-2.5 py-0.5 text-[11px] font-extrabold uppercase ${
              status === 'COMPLETED'
                ? 'bg-[#1FAE54] text-white'
                : status === 'FAILED'
                ? 'bg-[#E63946] text-white'
                : 'bg-[#FFC700] text-[#11150C]'
            }`}
          >
            {status === 'COMPLETED'
              ? '3 Highlights'
              : status === 'FAILED'
              ? 'Unavailable'
              : status === 'NOT_AVAILABLE'
              ? 'In Progress'
              : 'Generating'}
          </span>
        </div>
      </div>

      <div className="bg-white p-4 sm:p-5">
        {isLoading && (
          <div
            className="space-y-3"
            role="status"
            aria-busy="true"
            aria-label="Loading innings summary"
          >
            <div className="h-14 animate-pulse border-2 border-[#11150C]/20 bg-[#FFF7DB]" />
            <div className="h-14 animate-pulse border-2 border-[#11150C]/20 bg-[#FFF7DB]" />
            <div className="h-14 animate-pulse border-2 border-[#11150C]/20 bg-[#FFF7DB]" />
          </div>
        )}

        {status === 'NOT_AVAILABLE' && (
          <p className="text-sm font-medium text-[#11150C]/75">
            No summary available yet. Three AI highlights will be generated automatically once this innings concludes.
          </p>
        )}

        {(status === 'PENDING' || status === 'PROCESSING') && !isLoading && (
            <div
              role="status"
              aria-live="polite"
              className="border-2 border-[#11150C] bg-[#FFF7DB] p-4 text-sm font-bold text-[#11150C]"
            >
              Generating AI innings summary from verified match statistics...
            </div>
          )}

        {status === 'FAILED' && (
          <div
            role="status"
            className="border-2 border-[#11150C] bg-[#FFF7DB] p-4 text-sm font-bold text-[#E63946]"
          >
            AI innings summary is currently unavailable for this innings.
          </div>
        )}

        {status === 'COMPLETED' && highlights.length > 0 && (
          <ol className="grid gap-3 md:grid-cols-3">
            {highlights.slice(0, 3).map((item, idx) => (
              <li
                key={`${activeInnings.id}-hl-${idx}`}
                className="flex flex-col border-2 border-[#11150C] bg-[#FFF7DB] p-3.5 shadow-[3px_3px_0_#11150C]"
              >
                <div className="flex items-start gap-2">
                  <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center border-2 border-[#11150C] bg-[#FFC700] font-display text-xs font-extrabold text-[#11150C]">
                    {idx + 1}
                  </span>
                  <h3 className="font-display text-sm font-extrabold leading-snug text-[#11150C]">
                    {item.title}
                  </h3>
                </div>
                <p className="mt-2 text-xs font-medium leading-relaxed text-[#11150C]/85 sm:text-sm">
                  {item.description}
                </p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
