const STATUS_STYLES = {
  LIVE: {
    bg: 'bg-[#1FAE54] text-white',
    dot: 'bg-[#E63946] animate-pulse',
    label: 'LIVE',
  },
  UPCOMING: {
    bg: 'bg-[#FFC700] text-[#11150C]',
    dot: 'bg-[#11150C]',
    label: 'UPCOMING',
  },
  COMPLETED: {
    bg: 'bg-[#11150C] text-[#FFF7DB]',
    dot: 'bg-[#FFF7DB]',
    label: 'COMPLETED',
  },
};

const CONNECTION_STYLES = {
  connecting: {
    bg: 'bg-[#FFC700] text-[#11150C]',
    dot: 'bg-[#11150C] animate-pulse',
    label: 'Connecting...',
  },
  live: {
    bg: 'bg-white text-[#11150C]',
    dot: 'bg-[#1FAE54]',
    label: 'Connected',
  },
  reconnecting: {
    bg: 'bg-[#FFC700] text-[#11150C]',
    dot: 'bg-[#E63946] animate-pulse',
    label: 'Reconnecting...',
  },
  offline: {
    bg: 'bg-[#E63946] text-white',
    dot: 'bg-white',
    label: 'Disconnected',
  },
};

export function MatchStatus({ status }) {
  const style = STATUS_STYLES[status] || STATUS_STYLES.UPCOMING;
  return (
    <span
      className={`inline-flex items-center gap-1.5 border-2 border-[#11150C] px-2.5 py-0.5 text-xs font-bold tracking-wider uppercase ${style.bg}`}
    >
      <span className={`h-2 w-2 rounded-full ${style.dot}`} />
      {style.label}
    </span>
  );
}

export function ConnectionStatusBadge({ connectionStatus }) {
  const style = CONNECTION_STYLES[connectionStatus] || CONNECTION_STYLES.offline;
  return (
    <span
      role="status"
      aria-live="polite"
      aria-label={`Live stream status: ${style.label}`}
      className={`inline-flex items-center gap-1.5 border-2 border-[#11150C] px-2.5 py-0.5 text-xs font-bold ${style.bg}`}
    >
      <span className={`h-2 w-2 rounded-full ${style.dot}`} aria-hidden="true" />
      {style.label}
    </span>
  );
}
