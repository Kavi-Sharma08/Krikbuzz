import { PrismaClient } from '@prisma/client';

function getDatasourceUrl() {
  const rawUrl =
    process.env.NODE_ENV === 'test' && process.env.TEST_DATABASE_URL
      ? process.env.TEST_DATABASE_URL
      : process.env.DATABASE_URL;
  if (!rawUrl) {
    return undefined;
  }

  try {
    const url = new URL(rawUrl);
    if (!url.searchParams.has('connection_limit')) {
      url.searchParams.set('connection_limit', '10');
    }
    if (!url.searchParams.has('pool_timeout')) {
      url.searchParams.set('pool_timeout', '30');
    }
    return url.toString();
  } catch {
    return rawUrl;
  }
}

const datasourceUrl = getDatasourceUrl();

export const prisma = new PrismaClient({
  log: ['warn', 'error'],
  ...(datasourceUrl ? { datasources: { db: { url: datasourceUrl } } } : {}),
});

export async function checkDatabaseHealth() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

export async function disconnectDatabase() {
  await prisma.$disconnect();
}
