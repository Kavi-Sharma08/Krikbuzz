import 'dotenv/config';
import { disconnectDatabase, prisma } from '../config/database.js';

export const DEMO_MATCH_ID = '00000000-0000-4000-8000-000000000001';
export const TEST_MATCH_PREFIXES = [
  '__sim_test_',
  '__commentary_test_',
  '__ask_test_',
  '__engine_test_',
  '__scorecard_test_',
  '__realtime_test_',
  '__pred_test_',
  '__chat_test_',
  '__auth_test_',
];

export async function cleanupTestMatches() {
  const targets = await prisma.match.findMany({
    where: {
      id: { not: DEMO_MATCH_ID },
      OR: TEST_MATCH_PREFIXES.map((prefix) => ({ title: { startsWith: prefix } })),
    },
    select: { id: true, title: true },
  });

  if (targets.length === 0) {
    return { deletedCount: 0, deletedIds: [] };
  }

  const deleted = await prisma.$transaction((tx) =>
    tx.match.deleteMany({
      where: {
        id: {
          in: targets.map((t) => t.id),
          not: DEMO_MATCH_ID,
        },
      },
    })
  );

  return {
    deletedCount: deleted.count,
    deletedIds: targets.map((t) => t.id),
  };
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}`) {
  cleanupTestMatches()
    .then((res) => {
      console.log('[Cleanup] Test matches removed:', res);
    })
    .finally(() => disconnectDatabase());
}
