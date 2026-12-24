function formatDismissal(dismissal) {
  if (!dismissal) {
    return 'not out';
  }
  const type = dismissal.type.replace(/_/g, ' ').toLowerCase();
  if (dismissal.type === 'CAUGHT' && dismissal.fielderName && dismissal.bowlerName) {
    return `c ${dismissal.fielderName} b ${dismissal.bowlerName}`;
  }
  if (dismissal.type === 'BOWLED' && dismissal.bowlerName) {
    return `b ${dismissal.bowlerName}`;
  }
  if (dismissal.type === 'LBW' && dismissal.bowlerName) {
    return `lbw b ${dismissal.bowlerName}`;
  }
  if (dismissal.type === 'STUMPED' && dismissal.fielderName && dismissal.bowlerName) {
    return `st ${dismissal.fielderName} b ${dismissal.bowlerName}`;
  }
  if (dismissal.type === 'RUN_OUT' && dismissal.fielderName) {
    return `run out (${dismissal.fielderName})`;
  }
  if (
    dismissal.type === 'RETIRED_OUT' ||
    dismissal.type === 'OBSTRUCTING_THE_FIELD' ||
    dismissal.type === 'RUN_OUT'
  ) {
    return type;
  }
  return dismissal.bowlerName ? `${type} b ${dismissal.bowlerName}` : type;
}

export function BattingScorecard({ battingTeam, rows, currentStrikerId }) {
  return (
    <section className="kb-card overflow-hidden">
      <div className="flex items-center justify-between border-b-[3px] border-[#11150C] bg-[#1FAE54] px-4 py-3 text-white">
        <h2 className="font-display text-base font-extrabold uppercase tracking-tight">
          Batting — {battingTeam}
        </h2>
      </div>

      {!rows || rows.length === 0 ? (
        <p className="p-4 text-sm font-medium text-[#11150C]/70">
          Player batting scorecard will appear once squad data is recorded.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[540px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b-2 border-[#11150C] bg-[#FFF7DB] text-xs font-extrabold uppercase tracking-wider">
                <th className="px-4 py-2.5">Batter</th>
                <th className="px-3 py-2.5">Dismissal</th>
                <th className="px-3 py-2.5 text-right">R</th>
                <th className="px-3 py-2.5 text-right">B</th>
                <th className="px-3 py-2.5 text-right">4s</th>
                <th className="px-3 py-2.5 text-right">6s</th>
                <th className="px-4 py-2.5 text-right">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#11150C]/15 bg-white">
              {rows.map((row) => {
                const isStriker = row.matchPlayerId === currentStrikerId;
                return (
                  <tr
                    key={row.matchPlayerId}
                    className={isStriker ? 'bg-[#FFC700]/20' : undefined}
                  >
                    <td className="px-4 py-2.5 font-bold">
                      <span>{row.fullName}</span>
                      {isStriker && (
                        <span className="ml-1 text-[#E63946]">*</span>
                      )}
                      {row.isCaptain && (
                        <span className="ml-1.5 border border-[#11150C] bg-[#FFC700] px-1 text-[10px] font-extrabold">
                          C
                        </span>
                      )}
                      {row.isWicketKeeper && (
                        <span className="ml-1 border border-[#11150C] bg-[#FFF7DB] px-1 text-[10px] font-extrabold">
                          WK
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-medium text-[#11150C]/80">
                      {row.didNotBat
                        ? 'did not bat'
                        : row.notOut
                        ? 'not out'
                        : formatDismissal(row.dismissal)}
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-right font-extrabold">
                      {row.didNotBat ? '—' : row.runs}
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-right">
                      {row.didNotBat ? '—' : row.ballsFaced}
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-right">
                      {row.didNotBat ? '—' : row.fours}
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-right">
                      {row.didNotBat ? '—' : row.sixes}
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right font-bold">
                      {row.didNotBat ? '—' : row.strikeRate.toFixed(1)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
