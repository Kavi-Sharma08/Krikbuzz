import 'dotenv/config';
import { disconnectDatabase } from '../config/database.js';
import { backfillMatchCommentary } from '../services/commentary.service.js';
import { DEMO_MATCH_ID, resolveMatchId } from '../services/matchSimulator.service.js';

const targetArg = process.argv[2] || DEMO_MATCH_ID;
const matchId = resolveMatchId(targetArg);
const delayBetweenMs = Number(process.argv[3] || 1500);

backfillMatchCommentary(matchId, {
  retryFailed: true,
  batchSize: 25,
  processInline: true,
  delayBetweenMs,
})
  .then((summary) => {
    console.log('[Commentary Backfill] Summary:', JSON.stringify(summary, null, 2));
  })
  .finally(() => disconnectDatabase());
