import bcrypt from 'bcrypt';

export const BCRYPT_SALT_ROUNDS = 12;
export const MAX_PASSWORD_BYTES = 72;

export function hashPassword(plainText) {
  if (Buffer.byteLength(plainText, 'utf8') > MAX_PASSWORD_BYTES) {
    throw new Error('Password exceeds maximum byte length');
  }
  return bcrypt.hash(plainText, BCRYPT_SALT_ROUNDS);
}

export async function verifyPassword(plainText, hash) {
  if (
    typeof plainText !== 'string' ||
    typeof hash !== 'string' ||
    Buffer.byteLength(plainText, 'utf8') > MAX_PASSWORD_BYTES
  ) {
    return false;
  }
  return bcrypt.compare(plainText, hash);
}
