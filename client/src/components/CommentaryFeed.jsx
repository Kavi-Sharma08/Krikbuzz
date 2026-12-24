import { describeBallEvent } from '../utils/cricket.js';
import { DeliveryBadge } from './DeliveryBadge.jsx';

export function CommentaryFeed({
  commentaryOvers,
  commentaryBySeq = {},
  activeBallsCount,
  latestOverNumber,
  isOverExpanded,
  onToggleOver,
  onJumpToOver,
  hasOlderBalls,
  loadingOlder,
  onLoadOlder,
}) {
  return (
    <section className="space-y-4">
      <div className="kb-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div>
          <h2 className="font-display text-base font-extrabold uppercase tracking-tight">
            Ball-by-Ball Commentary
          </h2>
          <p className="text-xs font-medium text-[#11150C]/70">
            Showing {activeBallsCount} loaded deliveries
          </p>
        </div>

        {commentaryOvers.length > 0 && (
          <div className="flex items-center gap-2">
            <label
              htmlFor="jump-to-over"
              className="text-xs font-bold uppercase tracking-wide"
            >
              Jump to over:
            </label>
            <select
              id="jump-to-over"
              defaultValue=""
              onChange={(e) => {
                if (e.target.value !== '') {
                  onJumpToOver(Number(e.target.value));
                  e.target.value = '';
                }
              }}
              className="kb-input px-2.5 py-1.5 text-xs font-bold"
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
        <div className="kb-card p-6 text-center text-sm font-bold">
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
                className="kb-card overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => onToggleOver(over.overNumber)}
                  className={`flex w-full items-center justify-between border-b-2 border-[#11150C] px-4 py-3 text-left ${
                    isCurrent ? 'bg-[#FFC700]' : 'bg-[#FFF7DB]'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-display text-sm font-extrabold uppercase">
                      Over {over.overNumber + 1}
                    </span>
                    {isCurrent && (
                      <span className="border-2 border-[#11150C] bg-[#1FAE54] px-2 py-0.5 text-[11px] font-bold text-white">
                        LATEST
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-xs font-bold">
                    <span className="tabular-nums">
                      {over.runs} runs · {over.balls.length} balls
                    </span>
                    <span className="border border-[#11150C] bg-white px-2 py-0.5 uppercase">
                      {expanded ? 'Hide' : 'Show'}
                    </span>
                  </div>
                </button>

                {expanded &&
                  (over.balls.length === 0 ? (
                    <p className="bg-white px-4 py-3 text-sm font-medium text-[#11150C]/70">
                      No deliveries available for this over.
                    </p>
                  ) : (
                    <ul className="divide-y-2 divide-[#11150C]/15 bg-white">
                      {over.balls.map((ball) => {
                        const aiEntry = commentaryBySeq?.[ball.seq];
                        const hasCompletedAi =
                          aiEntry?.status === 'COMPLETED' && aiEntry?.text;
                        const isPendingAi =
                          !aiEntry || aiEntry.status === 'PENDING';
                        const isFailedAi = aiEntry?.status === 'FAILED';

                        return (
                          <li
                            key={ball.id || ball.seq}
                            className="flex items-start gap-3 px-4 py-3"
                          >
                            <span className="tabular-nums w-11 shrink-0 pt-1 font-mono text-xs font-extrabold text-[#11150C]">
                              {ball.overNumber}.{ball.ballNumber}
                            </span>
                            <DeliveryBadge ball={ball} size="md" />
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-bold text-[#11150C]">
                                {describeBallEvent(ball)}
                              </p>
                              {hasCompletedAi && (
                                <p
                                  data-testid={`ai-commentary-${ball.seq}`}
                                  className="mt-1 border-l-2 border-[#1FAE54] pl-2.5 text-sm font-medium text-[#11150C]/90"
                                >
                                  {aiEntry.text}
                                </p>
                              )}
                              {isPendingAi && (
                                <p
                                  data-testid={`ai-commentary-pending-${ball.seq}`}
                                  className="mt-1 text-xs font-semibold italic text-[#11150C]/55"
                                >
                                  Generating AI commentary…
                                </p>
                              )}
                              {isFailedAi && (
                                <p
                                  data-testid={`ai-commentary-failed-${ball.seq}`}
                                  className="mt-1 text-xs font-semibold text-[#E63946]/80"
                                >
                                  AI commentary unavailable
                                </p>
                              )}
                              <p className="mt-1 text-xs font-medium text-[#11150C]/60">
                                Seq #{ball.seq}
                                {!ball.isLegal ? ' · Extra delivery' : ''}
                              </p>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ))}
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
            onClick={onLoadOlder}
            className="kb-btn bg-[#FFC700] px-5 py-2.5 text-sm font-extrabold uppercase tracking-wide text-[#11150C] disabled:opacity-50"
          >
            {loadingOlder ? 'Loading older deliveries...' : 'Load older deliveries'}
          </button>
        </div>
      )}
    </section>
  );
}
