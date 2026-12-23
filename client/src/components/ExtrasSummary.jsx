import { formatOvers } from '../utils/cricket.js';

export function ExtrasSummary({
  innings,
  extras,
  fallOfWickets = [],
  partnerships = [],
}) {
  return (
    <div className="space-y-4">
      <section className="kb-card bg-[#FFC700] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="text-xs font-extrabold uppercase tracking-wider">
              Extras Breakdown
            </span>
            <p className="tabular-nums mt-0.5 text-sm font-bold">
              {extras.total} total (WD {extras.wides}, NB {extras.noBalls}, B{' '}
              {extras.byes}, LB {extras.legByes}, P {extras.penalties})
            </p>
          </div>
          <div className="border-2 border-[#11150C] bg-white px-3 py-1.5 text-right">
            <span className="block text-[10px] font-extrabold uppercase">
              Innings Total
            </span>
            <span className="font-display tabular-nums text-lg font-extrabold">
              {innings.totalRuns}/{innings.wickets} ({formatOvers(innings.legalBalls)} ov)
            </span>
          </div>
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="kb-card p-4">
          <h3 className="font-display text-sm font-extrabold uppercase tracking-tight">
            Fall of Wickets
          </h3>
          {fallOfWickets.length === 0 ? (
            <p className="mt-2 text-xs font-medium text-[#11150C]/70">
              No wickets fallen yet.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-[#11150C]/15 text-xs">
              {fallOfWickets.map((fow) => (
                <li
                  key={fow.seq}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <span className="font-bold">
                    {fow.wicketNumber}-{fow.score}{' '}
                    {fow.dismissedPlayer?.fullName || 'Batter'}
                  </span>
                  <span className="tabular-nums text-[#11150C]/70">
                    {fow.over} ov
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="kb-card p-4">
          <h3 className="font-display text-sm font-extrabold uppercase tracking-tight">
            Partnerships
          </h3>
          {partnerships.length === 0 ? (
            <p className="mt-2 text-xs font-medium text-[#11150C]/70">
              No partnerships recorded yet.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-[#11150C]/15 text-xs">
              {partnerships.map((p) => (
                <li
                  key={`${p.startSeq}-${p.endSeq}`}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <span className="font-bold">
                    {p.batter1.fullName} &amp; {p.batter2.fullName}
                    {p.isActive && (
                      <span className="ml-1.5 bg-[#1FAE54] px-1.5 py-0.5 text-[10px] text-white">
                        ACTIVE
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums shrink-0 font-extrabold">
                    {p.runs} ({p.balls})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
