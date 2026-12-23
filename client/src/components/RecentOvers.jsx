import { DeliveryBadge } from './DeliveryBadge.jsx';

export function RecentOvers({ recentOvers }) {
  return (
    <section className="kb-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-base font-extrabold uppercase tracking-tight">
          Recent Overs
        </h2>
        <span className="border-2 border-[#11150C] bg-[#FFC700] px-2 py-0.5 text-[11px] font-bold uppercase">
          Current &amp; last 2 overs
        </span>
      </div>

      {recentOvers.length === 0 ? (
        <p className="mt-3 text-sm font-medium text-[#11150C]/70">
          No deliveries recorded yet.
        </p>
      ) : (
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {recentOvers.map((over) => (
            <div
              key={over.overNumber}
              className={`border-2 border-[#11150C] p-3 ${
                over.isCurrent ? 'bg-[#1FAE54]/15' : 'bg-[#FFF7DB]'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-bold">
                <span>
                  OVER {over.overNumber + 1}
                  {over.isCurrent ? ' · LIVE' : ''}
                </span>
                <span className="tabular-nums border border-[#11150C] bg-white px-1.5 py-0.5">
                  {over.runs} runs
                </span>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {over.balls.map((ball) => (
                  <DeliveryBadge key={ball.id || ball.seq} ball={ball} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
