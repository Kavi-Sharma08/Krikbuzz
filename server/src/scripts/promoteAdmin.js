import 'dotenv/config';
import { Role } from '@prisma/client';
import { disconnectDatabase, prisma } from '../config/database.js';

async function main() {
  const rawEmail = process.argv[2];
  if (!rawEmail) {
    console.error('Usage: npm run admin:promote -- <user-email>');
    process.exit(1);
  }

  const email = rawEmail.trim().toLowerCase();
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, role: true },
  });

  if (!user) {
    console.error(`User not found: ${email}`);
    process.exit(1);
  }

  if (user.role === Role.ADMIN) {
    console.log(`User ${email} is already ADMIN.`);
    return;
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { role: Role.ADMIN },
  });

  console.log(`Promoted ${email} to ADMIN.`);
}

main()
  .catch((error) => {
    console.error(`Failed to promote admin: ${error.message}`);
    process.exit(1);
  })
  .finally(async () => {
    await disconnectDatabase();
  });
