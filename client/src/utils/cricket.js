export const MAX_LEGAL_BALLS_PER_INNINGS = 120;
export const MAX_WICKETS_PER_INNINGS = 10;

const DISMISSAL_LABELS = {
  BOWLED: 'Bowled',
  CAUGHT: 'Caught',
  LBW: 'LBW',
  RUN_OUT: 'Run Out',
  STUMPED: 'Stumped',
  HIT_WICKET: 'Hit Wicket',
  RETIRED_OUT: 'Retired Out',
  OBSTRUCTING_THE_FIELD: 'Obstructing the Field',
};

export function formatOvers(legalBalls) {
  const safeBalls = Math.max(0, legalBalls || 0);
  return `${Math.floor(safeBalls / 6)}.${safeBalls % 6}`;
}

export function calculateRunRate(totalRuns, legalBalls) {
  if (!legalBalls || legalBalls <= 0) {
    return '0.00';
  }
  return ((totalRuns * 6) / legalBalls).toFixed(2);
}

export function getTeamInitials(teamName) {
  if (!teamName) {
    return 'TM';
  }
  const words = teamName.trim().split(/\s+/);
  if (words.length === 1) {
    return words[0].slice(0, 3).toUpperCase();
  }
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

export function getDeliveryBadge(ball) {
  if (ball.dismissalType) {
    return 'W';
  }
  if (ball.wideRuns > 0) {
    return ball.totalRuns > 1 ? `WD+${ball.totalRuns - 1}` : 'WD';
  }
  if (ball.noBallRuns > 0) {
    return ball.totalRuns > 1 ? `NB+${ball.totalRuns - 1}` : 'NB';
  }
  if (ball.byeRuns > 0) {
    return `B${ball.byeRuns}`;
  }
  if (ball.legByeRuns > 0) {
    return `LB${ball.legByeRuns}`;
  }
  if (ball.penaltyRuns > 0) {
    return `P${ball.penaltyRuns}`;
  }
  return String(ball.totalRuns);
}

export function describeBallEvent(ball) {
  const parts = [];
  if (ball.dismissalType) {
    const label = DISMISSAL_LABELS[ball.dismissalType] || ball.dismissalType;
    parts.push(`WICKET (${label})`);
  }

  if (ball.wideRuns > 0) {
    parts.push(`Wide (${ball.wideRuns} wide${ball.wideRuns > 1 ? 's' : ''})`);
  } else if (ball.noBallRuns > 0) {
    parts.push(`No-ball (${ball.noBallRuns} no-ball)`);
  }

  if (ball.batterRuns === 4) {
    parts.push('FOUR runs');
  } else if (ball.batterRuns === 6) {
    parts.push('SIX runs');
  } else if (ball.batterRuns > 0) {
    parts.push(`${ball.batterRuns} run${ball.batterRuns > 1 ? 's' : ''} off the bat`);
  }

  if (ball.byeRuns > 0) {
    parts.push(`${ball.byeRuns} bye${ball.byeRuns > 1 ? 's' : ''}`);
  }
  if (ball.legByeRuns > 0) {
    parts.push(`${ball.legByeRuns} leg-bye${ball.legByeRuns > 1 ? 's' : ''}`);
  }
  if (ball.penaltyRuns > 0) {
    parts.push(`${ball.penaltyRuns} penalty run${ball.penaltyRuns > 1 ? 's' : ''}`);
  }

  if (parts.length === 0) {
    return 'Dot ball, no run scored.';
  }

  return `${parts.join(', ')}. Total: ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}.`;
}

export function computeInningsBreakdown(balls) {
  const stats = {
    totalBalls: balls.length,
    legalBalls: 0,
    dotBalls: 0,
    fours: 0,
    sixes: 0,
    wickets: 0,
    extras: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    penalties: 0,
  };

  for (const ball of balls) {
    if (ball.isLegal) {
      stats.legalBalls += 1;
      if (ball.totalRuns === 0 && !ball.dismissalType) {
        stats.dotBalls += 1;
      }
    }
    if (ball.batterRuns === 4) {
      stats.fours += 1;
    }
    if (ball.batterRuns === 6) {
      stats.sixes += 1;
    }
    if (ball.dismissalType) {
      stats.wickets += 1;
    }
    stats.wides += ball.wideRuns || 0;
    stats.noBalls += ball.noBallRuns || 0;
    stats.byes += ball.byeRuns || 0;
    stats.legByes += ball.legByeRuns || 0;
    stats.penalties += ball.penaltyRuns || 0;
  }

  stats.extras =
    stats.wides + stats.noBalls + stats.byes + stats.legByes + stats.penalties;

  return stats;
}

export function groupBallsByOver(balls) {
  const oversMap = new Map();
  for (const ball of balls) {
    const existing = oversMap.get(ball.overNumber);
    if (existing) {
      existing.balls.push(ball);
      existing.runs += ball.totalRuns;
      if (ball.isLegal) {
        existing.legalBalls += 1;
      }
    } else {
      oversMap.set(ball.overNumber, {
        overNumber: ball.overNumber,
        runs: ball.totalRuns,
        legalBalls: ball.isLegal ? 1 : 0,
        balls: [ball],
      });
    }
  }
  return Array.from(oversMap.values()).sort((a, b) => b.overNumber - a.overNumber);
}

export function getRecentOvers(balls, maxOvers = 3) {
  const overs = groupBallsByOver(balls);
  if (overs.length === 0) {
    return [];
  }

  const recent = [];
  const latest = overs[0];
  recent.push({
    ...latest,
    isCurrent: latest.legalBalls < 6,
  });

  for (let i = 1; i < overs.length && recent.length < maxOvers; i += 1) {
    if (overs[i].legalBalls >= 6 || recent.length < maxOvers) {
      recent.push({
        ...overs[i],
        isCurrent: false,
      });
    }
  }

  return recent;
}

export function groupOversForCommentary(balls) {
  const overs = groupBallsByOver(balls);
  return overs.map((over) => ({
    ...over,
    balls: [...over.balls].sort((a, b) => b.seq - a.seq),
  }));
}

export function isOverExpandedByDefault(
  overNumber,
  { latestOverNumber, totalOvers }
) {
  if (overNumber === latestOverNumber) {
    return true;
  }
  return totalOvers <= 2;
}

export function resolveOverExpanded(
  overNumber,
  { latestOverNumber, totalOvers, overrides = {} }
) {
  if (Object.prototype.hasOwnProperty.call(overrides, overNumber)) {
    return Boolean(overrides[overNumber]);
  }
  return isOverExpandedByDefault(overNumber, { latestOverNumber, totalOvers });
}

export function toggleOverExpansion(
  overrides,
  overNumber,
  { latestOverNumber, totalOvers }
) {
  const currentlyExpanded = resolveOverExpanded(overNumber, {
    latestOverNumber,
    totalOvers,
    overrides,
  });
  return {
    ...overrides,
    [overNumber]: !currentlyExpanded,
  };
}
