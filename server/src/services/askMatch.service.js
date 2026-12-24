import { prisma } from '../config/database.js';
import { AppError } from '../utils/errors.js';
import { generateAiText, isAiProviderConfigured } from './aiClient.service.js';
import { getMatchScorecard } from './scorecard.service.js';

export const MAX_ASK_QUESTION_LENGTH = 300;

function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function calculateRunRate(totalRuns, legalBalls) {
  if (!legalBalls || legalBalls <= 0) {
    return '0.00';
  }
  return ((totalRuns * 6) / legalBalls).toFixed(2);
}

function parseRequestedInnings(question, scorecard) {
  const q = question.toLowerCase();
  if (/\b(1st|first)\s+innings\b/.test(q)) {
    return scorecard.innings.find((i) => i.inningsNumber === 1) || null;
  }
  if (/\b(2nd|second)\s+innings\b/.test(q)) {
    return scorecard.innings.find((i) => i.inningsNumber === 2) || null;
  }
  return (
    scorecard.innings.find(
      (i) => i.inningsNumber === scorecard.match.currentInnings
    ) ||
    scorecard.innings[scorecard.innings.length - 1] ||
    null
  );
}

function extractNumbers(text) {
  return (String(text).match(/\d+(?:\.\d+)?/g) || []).map((n) => Number(n));
}

export function verifyGroundedAnswer(candidateText, verifiedFacts, fallbackAnswer) {
  if (typeof candidateText !== 'string' || !candidateText.trim()) {
    return fallbackAnswer;
  }
  const allowedNumbers = new Set(extractNumbers(JSON.stringify(verifiedFacts)));
  const candidateNumbers = extractNumbers(candidateText);
  for (const num of candidateNumbers) {
    if (!allowedNumbers.has(num)) {
      return fallbackAnswer;
    }
  }
  return candidateText.replace(/\s+/g, ' ').trim();
}

function resolveQuestionDeterministically(question, scorecard) {
  const q = question.trim().toLowerCase();
  const innings = parseRequestedInnings(q, scorecard);
  const { match } = scorecard;

  if (!innings) {
    return {
      supported: false,
      answer: 'No innings data is available for this match yet.',
      sources: [],
    };
  }

  // 1. Target / runs needed to win
  if (/\b(target|need(?:ed)?\s+to\s+win|required\s+run\s*rate|rrr|chase)\b/.test(q)) {
    const first = scorecard.innings.find((i) => i.inningsNumber === 1);
    const second = scorecard.innings.find((i) => i.inningsNumber === 2);
    if (!first || !second) {
      return {
        supported: false,
        answer:
          'Target and required run rate are unavailable because the second innings has not started yet.',
        sources: [],
      };
    }
    const target = first.totalRuns + 1;
    const runsNeeded = Math.max(0, target - second.totalRuns);
    const ballsRemaining = Math.max(0, 120 - second.legalBalls);
    const rrr =
      ballsRemaining > 0 && runsNeeded > 0
        ? ((runsNeeded * 6) / ballsRemaining).toFixed(2)
        : '0.00';

    const answer =
      runsNeeded === 0
        ? `${second.battingTeam} have already reached the target of ${target} runs.`
        : `${second.battingTeam} need ${runsNeeded} more runs to win from ${ballsRemaining} legal balls (target ${target}, required run rate ${rrr}).`;

    return {
      supported: true,
      answer,
      facts: {
        battingTeam: second.battingTeam,
        target,
        runsNeeded,
        ballsRemaining,
        requiredRunRate: Number(rrr),
      },
      sources: [
        { type: 'innings', inningsNumber: 1 },
        { type: 'innings', inningsNumber: 2 },
      ],
    };
  }

  // 2. Top scorer
  if (/\b(top\s+scorer|highest\s+scorer|most\s+runs|leading\s+run)\b/.test(q)) {
    const batted = (innings.batting || []).filter((b) => !b.didNotBat);
    if (batted.length === 0) {
      return {
        supported: false,
        answer:
          'Individual batter statistics are unavailable because player identities have not been recorded for this innings.',
        sources: [],
      };
    }
    const maxRuns = Math.max(...batted.map((b) => b.runs));
    const leaders = batted.filter((b) => b.runs === maxRuns);
    const names = leaders
      .map((l) => `${l.fullName} (${l.runs} off ${l.ballsFaced} balls)`)
      .join(' and ');

    return {
      supported: true,
      answer:
        leaders.length > 1
          ? `Top scorers in innings ${innings.inningsNumber} are tied: ${names}.`
          : `${leaders[0].fullName} is the top scorer in innings ${innings.inningsNumber} with ${leaders[0].runs} runs off ${leaders[0].ballsFaced} balls.`,
      facts: {
        inningsNumber: innings.inningsNumber,
        leaders: leaders.map((l) => ({
          name: l.fullName,
          runs: l.runs,
          ballsFaced: l.ballsFaced,
        })),
      },
      sources: [{ type: 'batting_scorecard', inningsNumber: innings.inningsNumber }],
    };
  }

  // 3. Top wicket taker
  if (/\b(most\s+wickets|top\s+wicket|leading\s+wicket|best\s+bowler)\b/.test(q)) {
    const bowlers = innings.bowling || [];
    if (bowlers.length === 0) {
      return {
        supported: false,
        answer:
          'Individual bowling statistics are unavailable because bowler identities have not been recorded for this innings.',
        sources: [],
      };
    }
    const maxWickets = Math.max(...bowlers.map((b) => b.wickets));
    const leaders = bowlers.filter((b) => b.wickets === maxWickets);
    const summary = leaders
      .map((l) => `${l.fullName} (${l.wickets}/${l.runsConceded} in ${l.overs} overs)`)
      .join(' and ');

    return {
      supported: true,
      answer:
        leaders.length > 1
          ? `Leading wicket-takers in innings ${innings.inningsNumber} are tied: ${summary}.`
          : `${leaders[0].fullName} has taken the most wickets in innings ${innings.inningsNumber} with ${leaders[0].wickets} wickets for ${leaders[0].runsConceded} runs in ${leaders[0].overs} overs.`,
      facts: {
        inningsNumber: innings.inningsNumber,
        leaders: leaders.map((l) => ({
          name: l.fullName,
          wickets: l.wickets,
          runsConceded: l.runsConceded,
          overs: l.overs,
        })),
      },
      sources: [{ type: 'bowling_scorecard', inningsNumber: innings.inningsNumber }],
    };
  }

  // 4. Highest strike rate
  if (/\b(highest\s+strike\s*rate|best\s+strike\s*rate|strike\s*rate)\b/.test(q)) {
    const faced = (innings.batting || []).filter((b) => b.ballsFaced > 0);
    if (faced.length === 0) {
      return {
        supported: false,
        answer: 'No batter strike-rate data is available for this innings yet.',
        sources: [],
      };
    }

    const namedBatter = faced.find((b) => q.includes(b.fullName.toLowerCase()));
    if (namedBatter) {
      return {
        supported: true,
        answer: `${namedBatter.fullName} has a strike rate of ${namedBatter.strikeRate} (${namedBatter.runs} runs off ${namedBatter.ballsFaced} balls).`,
        facts: {
          name: namedBatter.fullName,
          strikeRate: namedBatter.strikeRate,
          runs: namedBatter.runs,
          ballsFaced: namedBatter.ballsFaced,
        },
        sources: [{ type: 'batting_scorecard', inningsNumber: innings.inningsNumber }],
      };
    }

    const maxSr = Math.max(...faced.map((b) => b.strikeRate));
    const leaders = faced.filter((b) => b.strikeRate === maxSr);
    return {
      supported: true,
      answer: `${leaders.map((l) => `${l.fullName} (${l.strikeRate})`).join(' and ')} ${
        leaders.length > 1 ? 'have' : 'has'
      } the highest strike rate in innings ${innings.inningsNumber} at ${maxSr}.`,
      facts: {
        inningsNumber: innings.inningsNumber,
        strikeRate: maxSr,
        leaders: leaders.map((l) => ({ name: l.fullName, strikeRate: l.strikeRate })),
      },
      sources: [{ type: 'batting_scorecard', inningsNumber: innings.inningsNumber }],
    };
  }

  // 5. Economy rate
  if (/\b(economy|best\s+economy|lowest\s+economy)\b/.test(q)) {
    const bowlers = (innings.bowling || []).filter((b) => b.legalBalls > 0);
    if (bowlers.length === 0) {
      return {
        supported: false,
        answer: 'No bowler economy-rate data is available for this innings yet.',
        sources: [],
      };
    }

    const namedBowler = bowlers.find((b) => q.includes(b.fullName.toLowerCase()));
    if (namedBowler) {
      return {
        supported: true,
        answer: `${namedBowler.fullName} has an economy rate of ${namedBowler.economyRate} (${namedBowler.runsConceded} runs in ${namedBowler.overs} overs).`,
        facts: {
          name: namedBowler.fullName,
          economyRate: namedBowler.economyRate,
          runsConceded: namedBowler.runsConceded,
          overs: namedBowler.overs,
        },
        sources: [{ type: 'bowling_scorecard', inningsNumber: innings.inningsNumber }],
      };
    }

    const minEcon = Math.min(...bowlers.map((b) => b.economyRate));
    const leaders = bowlers.filter((b) => b.economyRate === minEcon);
    return {
      supported: true,
      answer: `${leaders.map((l) => `${l.fullName} (${l.economyRate})`).join(' and ')} ${
        leaders.length > 1 ? 'have' : 'has'
      } the best economy rate in innings ${innings.inningsNumber} at ${minEcon}.`,
      facts: {
        inningsNumber: innings.inningsNumber,
        economyRate: minEcon,
        leaders: leaders.map((l) => ({ name: l.fullName, economyRate: l.economyRate })),
      },
      sources: [{ type: 'bowling_scorecard', inningsNumber: innings.inningsNumber }],
    };
  }

  // 6. Over analysis (previous over or specific "over N")
  const specificOverMatch = q.match(/\bover\s+(\d+)\b/);
  if (
    specificOverMatch ||
    /\b(previous\s+over|last\s+over|completed\s+over)\b/.test(q)
  ) {
    const overs = innings.overSummaries || [];
    let targetOver = null;

    if (specificOverMatch) {
      const requestedDisplay = Number(specificOverMatch[1]);
      targetOver = overs.find((o) => o.overDisplay === requestedDisplay) || null;
      if (!targetOver) {
        return {
          supported: false,
          answer: `Over ${requestedDisplay} has no recorded deliveries in innings ${innings.inningsNumber}.`,
          sources: [],
        };
      }
    } else {
      const completed = overs.filter((o) => o.isCompleted);
      targetOver = completed[completed.length - 1] || null;
      if (!targetOver) {
        return {
          supported: false,
          answer: 'No over has been completed in this innings yet.',
          sources: [],
        };
      }
    }

    return {
      supported: true,
      answer: `In Over ${targetOver.overDisplay} of innings ${innings.inningsNumber}, ${targetOver.runs} runs were scored with ${targetOver.wickets} wicket(s) and ${targetOver.extras} extra(s).`,
      facts: {
        inningsNumber: innings.inningsNumber,
        overDisplay: targetOver.overDisplay,
        runs: targetOver.runs,
        wickets: targetOver.wickets,
        extras: targetOver.extras,
        legalBalls: targetOver.legalBalls,
      },
      sources: [
        {
          type: 'over_summary',
          inningsNumber: innings.inningsNumber,
          overDisplay: targetOver.overDisplay,
        },
      ],
    };
  }

  // 7. Extras breakdown
  if (/\b(extras|wides|no[\s-]?balls|byes|leg[\s-]?byes)\b/.test(q)) {
    const ex = innings.extras;
    return {
      supported: true,
      answer: `${innings.battingTeam} have ${ex.total} extras in innings ${innings.inningsNumber} (${ex.wides} wides, ${ex.noBalls} no-balls, ${ex.byes} byes, ${ex.legByes} leg-byes, ${ex.penalties} penalties).`,
      facts: { inningsNumber: innings.inningsNumber, ...ex },
      sources: [{ type: 'extras', inningsNumber: innings.inningsNumber }],
    };
  }

  // 8. Partnerships
  if (/\b(partnership|partnerships)\b/.test(q)) {
    const partnerships = innings.partnerships || [];
    if (partnerships.length === 0) {
      return {
        supported: false,
        answer: 'No player partnership data is available for this innings yet.',
        sources: [],
      };
    }
    const latest = partnerships[partnerships.length - 1];
    return {
      supported: true,
      answer: `The ${latest.isActive ? 'current' : 'latest'} partnership is ${latest.runs} runs (${latest.balls} balls) between ${latest.batter1.fullName} and ${latest.batter2.fullName}.`,
      facts: {
        inningsNumber: innings.inningsNumber,
        runs: latest.runs,
        balls: latest.balls,
        batter1: latest.batter1.fullName,
        batter2: latest.batter2.fullName,
      },
      sources: [{ type: 'partnerships', inningsNumber: innings.inningsNumber }],
    };
  }

  // 9. Fall of wickets
  if (/\b(fall\s+of\s+wickets|fow)\b/.test(q)) {
    const fow = innings.fallOfWickets || [];
    if (fow.length === 0) {
      return {
        supported: true,
        answer: `No wickets have fallen in innings ${innings.inningsNumber} (${innings.battingTeam} ${innings.totalRuns}/0).`,
        facts: { inningsNumber: innings.inningsNumber, wickets: 0 },
        sources: [{ type: 'fall_of_wickets', inningsNumber: innings.inningsNumber }],
      };
    }
    const latest = fow[fow.length - 1];
    return {
      supported: true,
      answer: `${fow.length} wicket(s) have fallen in innings ${innings.inningsNumber}. Most recent: ${latest.wicketNumber}-${latest.score} (${latest.over} ov, ${latest.dismissedPlayer?.fullName || 'batter'}).`,
      facts: {
        inningsNumber: innings.inningsNumber,
        wickets: fow.length,
        latestScore: latest.score,
      },
      sources: [{ type: 'fall_of_wickets', inningsNumber: innings.inningsNumber }],
    };
  }

  // 10. Specific named batter or bowler lookup
  const namedBatter = (innings.batting || []).find((b) =>
    q.includes(b.fullName.toLowerCase())
  );
  if (namedBatter) {
    return {
      supported: true,
      answer: namedBatter.didNotBat
        ? `${namedBatter.fullName} has not batted yet in innings ${innings.inningsNumber}.`
        : `${namedBatter.fullName} has scored ${namedBatter.runs} runs off ${namedBatter.ballsFaced} balls (${namedBatter.fours} fours, ${namedBatter.sixes} sixes, SR ${namedBatter.strikeRate})${namedBatter.notOut ? ', not out' : ''}.`,
      facts: {
        name: namedBatter.fullName,
        runs: namedBatter.runs,
        ballsFaced: namedBatter.ballsFaced,
        fours: namedBatter.fours,
        sixes: namedBatter.sixes,
        strikeRate: namedBatter.strikeRate,
      },
      sources: [{ type: 'batting_scorecard', inningsNumber: innings.inningsNumber }],
    };
  }

  const namedBowler = (innings.bowling || []).find((b) =>
    q.includes(b.fullName.toLowerCase())
  );
  if (namedBowler) {
    return {
      supported: true,
      answer: `${namedBowler.fullName} has bowled ${namedBowler.overs} overs, conceding ${namedBowler.runsConceded} runs with ${namedBowler.wickets} wicket(s) (economy ${namedBowler.economyRate}).`,
      facts: {
        name: namedBowler.fullName,
        overs: namedBowler.overs,
        runsConceded: namedBowler.runsConceded,
        wickets: namedBowler.wickets,
        economyRate: namedBowler.economyRate,
      },
      sources: [{ type: 'bowling_scorecard', inningsNumber: innings.inningsNumber }],
    };
  }

  // 11. Run rate
  if (/\b(run\s*rate|crr)\b/.test(q)) {
    const crr = calculateRunRate(innings.totalRuns, innings.legalBalls);
    return {
      supported: true,
      answer: `${innings.battingTeam}'s current run rate in innings ${innings.inningsNumber} is ${crr} (${innings.totalRuns}/${innings.wickets} in ${innings.overs} overs).`,
      facts: {
        inningsNumber: innings.inningsNumber,
        runRate: Number(crr),
        totalRuns: innings.totalRuns,
        wickets: innings.wickets,
        overs: innings.overs,
      },
      sources: [{ type: 'innings', inningsNumber: innings.inningsNumber }],
    };
  }

  // 12. Current score / wickets / overs / match status
  if (
    /\b(score|runs|wickets|overs|status|batting|bowling|who\s+is\s+playing|summary)\b/.test(
      q
    )
  ) {
    const crr = calculateRunRate(innings.totalRuns, innings.legalBalls);
    return {
      supported: true,
      answer: `${match.title} (${match.status}): ${innings.battingTeam} are ${innings.totalRuns}/${innings.wickets} in ${formatOvers(innings.legalBalls)} overs (run rate ${crr}) against ${innings.bowlingTeam}.`,
      facts: {
        status: match.status,
        inningsNumber: innings.inningsNumber,
        battingTeam: innings.battingTeam,
        bowlingTeam: innings.bowlingTeam,
        totalRuns: innings.totalRuns,
        wickets: innings.wickets,
        overs: innings.overs,
        runRate: Number(crr),
      },
      sources: [{ type: 'innings', inningsNumber: innings.inningsNumber }],
    };
  }

  return {
    supported: false,
    answer:
      'I cannot answer that from the available match data. Try asking about the score, top scorer, top wicket-taker, run rate, extras, or a specific over.',
    sources: [],
  };
}

export async function askMatchQuestion(matchId, question, options = {}) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  const scorecard = await getMatchScorecard(matchId);
  const resolved = resolveQuestionDeterministically(question, scorecard);

  if (!resolved.supported) {
    return {
      answer: resolved.answer,
      supported: false,
      sources: [],
    };
  }

  const useLlmPhrasing =
    options.useLlmPhrasing ?? isAiProviderConfigured(options.aiOptions);
  let finalAnswer = resolved.answer;

  if (useLlmPhrasing && resolved.facts) {
    try {
      const generateText = options.generateText ?? generateAiText;
      const phrased = await generateText(
        {
          systemPrompt:
            'Rephrase the verified cricket answer into one concise sentence using ONLY the numbers and names present in the JSON facts. Never add new numbers.',
          userPrompt: JSON.stringify({
            question,
            facts: resolved.facts,
            draft: resolved.answer,
          }),
          temperature: 0.1,
          maxTokens: 512,
        },
        options.aiOptions
      );
      finalAnswer = verifyGroundedAnswer(
        phrased,
        resolved.facts,
        resolved.answer
      );
    } catch {
      finalAnswer = resolved.answer;
    }
  }

  return {
    answer: finalAnswer,
    supported: true,
    sources: resolved.sources,
  };
}
