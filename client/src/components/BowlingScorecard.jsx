export function BowlingScorecard({ bowlingTeam, rows }) {
  return (
    <section className="kb-card overflow-hidden">
      <div className="flex items-center justify-between border-b-[3px] border-[#11150C] bg-[#11150C] px-4 py-3 text-[#FFF7DB]">
        <h2 className="font-display text-base font-extrabold uppercase tracking-tight">
          Bowling — {bowlingTeam}
        </h2>
      </div>

      {!rows || rows.length === 0 ? (
        <p className="p-4 text-sm font-medium text-[#11150C]/70">
          Bowling figures will appear once deliveries are bowled.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[500px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b-2 border-[#11150C] bg-[#FFF7DB] text-xs font-extrabold uppercase tracking-wider">
                <th className="px-4 py-2.5">Bowler</th>
                <th className="px-3 py-2.5 text-right">O</th>
                <th className="px-3 py-2.5 text-right">M</th>
                <th className="px-3 py-2.5 text-right">R</th>
                <th className="px-3 py-2.5 text-right">W</th>
                <th className="px-3 py-2.5 text-right">WD</th>
                <th className="px-3 py-2.5 text-right">NB</th>
                <th className="px-4 py-2.5 text-right">ECON</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#11150C]/15 bg-white">
              {rows.map((row) => (
                <tr key={row.matchPlayerId}>
                  <td className="px-4 py-2.5 font-bold">{row.fullName}</td>
                  <td className="tabular-nums px-3 py-2.5 text-right">{row.overs}</td>
                  <td className="tabular-nums px-3 py-2.5 text-right">{row.maidens}</td>
                  <td className="tabular-nums px-3 py-2.5 text-right">
                    {row.runsConceded}
                  </td>
                  <td className="tabular-nums px-3 py-2.5 text-right font-extrabold text-[#E63946]">
                    {row.wickets}
                  </td>
                  <td className="tabular-nums px-3 py-2.5 text-right">{row.wides}</td>
                  <td className="tabular-nums px-3 py-2.5 text-right">{row.noBalls}</td>
                  <td className="tabular-nums px-4 py-2.5 text-right font-bold">
                    {row.economyRate.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
