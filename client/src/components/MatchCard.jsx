import { getTeamInitials } from '../utils/cricket.js';
import { MatchStatus } from './MatchStatus.jsx';

export function MatchCard({ match, onSelect }) {
  const isLive = match.status === 'LIVE';

  return (
    <button
      type="button"
      onClick={() => onSelect(match.id)}
      className={`kb-card kb-btn flex w-full flex-col gap-3 p-4 text-left sm:flex-row sm:items-center sm:justify-between ${
        isLive ? 'bg-white' : 'bg-white/95'
      }`}
    >
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <MatchStatus status={match.status} />
          <span className="border-2 border-[#11150C] bg-[#FFC700] px-2 py-0.5 text-xs font-bold text-[#11150C]">
            Innings {match.currentInnings}
          </span>
        </div>

        <h2 className="font-display text-lg font-extrabold tracking-tight text-[#11150C] sm:text-xl">
          {match.title}
        </h2>

        <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-[#11150C]">
          <span className="inline-flex h-7 w-10 items-center justify-center border-2 border-[#11150C] bg-[#1FAE54] text-xs font-extrabold text-white">
            {getTeamInitials(match.teamA)}
          </span>
          <span>{match.teamA}</span>
          <span className="text-xs font-medium opacity-70">vs</span>
          <span className="inline-flex h-7 w-10 items-center justify-center border-2 border-[#11150C] bg-[#FFF7DB] text-xs font-extrabold text-[#11150C]">
            {getTeamInitials(match.teamB)}
          </span>
          <span>{match.teamB}</span>
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 border-t-2 border-[#11150C] pt-3 sm:flex-col sm:items-end sm:border-t-0 sm:pt-0">
        <span className="tabular-nums text-xs font-bold uppercase tracking-wider text-[#11150C]/70">
          Events #{match.lastSeq}
        </span>
        <span className="inline-flex items-center border-2 border-[#11150C] bg-[#11150C] px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-[#FFF7DB]">
          Open Match &rarr;
        </span>
      </div>
    </button>
  );
}
