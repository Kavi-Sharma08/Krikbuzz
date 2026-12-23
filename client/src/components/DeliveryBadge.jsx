import { describeBallEvent, getDeliveryBadge } from '../utils/cricket.js';

function getBadgeStyle(badge) {
  if (badge === 'W') {
    return 'bg-[#E63946] text-white';
  }
  if (badge === '4') {
    return 'bg-[#1FAE54] text-white';
  }
  if (badge === '6') {
    return 'bg-[#FFC700] text-[#11150C]';
  }
  if (badge.startsWith('WD') || badge.startsWith('NB')) {
    return 'bg-[#FFF7DB] text-[#11150C]';
  }
  if (badge === '0') {
    return 'bg-[#11150C]/10 text-[#11150C]';
  }
  return 'bg-white text-[#11150C]';
}

export function DeliveryBadge({ ball, size = 'sm' }) {
  const badge = getDeliveryBadge(ball);
  const sizeClass =
    size === 'md'
      ? 'h-8 min-w-10 px-2 text-xs'
      : 'h-7 min-w-8 px-1.5 text-xs';

  return (
    <span
      title={`${ball.overNumber}.${ball.ballNumber} - ${describeBallEvent(ball)}`}
      className={`tabular-nums inline-flex shrink-0 items-center justify-center border-2 border-[#11150C] font-extrabold ${sizeClass} ${getBadgeStyle(
        badge
      )}`}
    >
      {badge}
    </span>
  );
}
