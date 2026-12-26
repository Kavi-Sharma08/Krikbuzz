import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import { env } from '../src/config/env.js';
import { createLoginRateLimiter } from '../src/middleware/rateLimit.js';

describe('Authentication and authorization integration', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const createdUserIds = [];
  const createdMatchIds = [];

  let server;
  let baseUrl;

  function testEmail(label) {
    return `auth_${runId}_${label}@example.com`;
  }

  async function api(path, options = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  }

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    try {
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      if (createdMatchIds.length > 0) {
        await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
      }
    } finally {
      await disconnectDatabase();
    }
  });

  test('Tests 1-9: signup validation, hashing, normalization, role stripping, and duplicates', async () => {
    const email = `  Kavi.${runId}@Example.COM  `;
    const password = 'StrongPassword123!';

    // 1-3, 5, 9: signup with role=ADMIN must create FAN, hash password, never return passwordHash
    const res = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: '  Kavi  ',
        email,
        password,
        role: 'ADMIN',
      }),
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    assert.ok(res.body.data.token);
    assert.equal(res.body.data.user.role, 'FAN');
    assert.equal(res.body.data.user.email, `kavi.${runId}@example.com`);
    assert.equal(res.body.data.user.name, 'Kavi');
    assert.equal(res.body.data.user.passwordHash, undefined);
    assert.equal(res.body.data.user.password, undefined);
    createdUserIds.push(res.body.data.user.id);

    const dbUser = await prisma.user.findUnique({ where: { id: res.body.data.user.id } });
    assert.notEqual(dbUser.passwordHash, password);
    assert.match(dbUser.passwordHash, /^\$2[aby]\$/);

    // 4: duplicate email rejected
    const dupRes = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Duplicate',
        email: `kavi.${runId}@example.com`,
        password,
      }),
    });
    assert.equal(dupRes.status, 409);

    // 6-8: missing fields, invalid email, weak/oversized passwords
    const badPayloads = [
      { email: testEmail('missing-name'), password },
      { name: 'Test', email: 'not-an-email', password },
      { name: 'Test', email: testEmail('short-pw'), password: 'short1' },
      { name: 'Test', email: testEmail('no-num'), password: 'OnlyLettersPassword' },
      { name: 'Test', email: testEmail('long-pw'), password: `${'a'.repeat(72)}1` },
    ];

    for (const payload of badPayloads) {
      const badRes = await api('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      assert.equal(badRes.status, 400);
    }
  });

  test('Test 10: concurrent duplicate registration creates only one user', async () => {
    const email = testEmail('concurrent');
    const payload = JSON.stringify({
      name: 'Concurrent User',
      email,
      password: 'StrongPassword123!',
    });

    const [r1, r2] = await Promise.all([
      api('/api/auth/signup', { method: 'POST', body: payload }),
      api('/api/auth/signup', { method: 'POST', body: payload }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);

    const winner = r1.status === 201 ? r1 : r2;
    createdUserIds.push(winner.body.data.user.id);
  });

  test('Tests 11-16: login success, generic invalid credentials, validation, and rate limiting', async () => {
    const email = testEmail('login');
    const password = 'StrongPassword123!';

    const signupRes = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ name: 'Login User', email, password }),
    });
    createdUserIds.push(signupRes.body.data.user.id);

    // 11: valid login
    const okRes = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: `  ${email.toUpperCase()}  `, password }),
    });
    assert.equal(okRes.status, 200);
    assert.ok(okRes.body.data.token);
    assert.equal(okRes.body.data.user.passwordHash, undefined);

    // 12-13: wrong password & unknown email return identical generic 401
    const wrongPw = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password: 'WrongPassword123!' }),
    });
    const unknownEmail = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: testEmail('unknown'), password }),
    });
    assert.equal(wrongPw.status, 401);
    assert.equal(unknownEmail.status, 401);
    assert.equal(wrongPw.body.error.message, unknownEmail.body.error.message);

    // 14-15: missing & malformed input
    const missing = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    const malformed = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'bad', password: 123 }),
    });
    assert.equal(missing.status, 400);
    assert.equal(malformed.status, 400);

    // 16: rate limiting
    const rlApp = express();
    rlApp.use(express.json());
    rlApp.post('/login', createLoginRateLimiter(2), (req, res) => res.status(401).end());
    const rlServer = http.createServer(rlApp);
    await new Promise((resolve) => rlServer.listen(0, '127.0.0.1', resolve));
    const rlPort = rlServer.address().port;

    try {
      const target = `http://127.0.0.1:${rlPort}/login`;
      const body = JSON.stringify({ email, password: 'x' });
      const opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body };
      await fetch(target, opts);
      await fetch(target, opts);
      const third = await fetch(target, opts);
      assert.equal(third.status, 429);
    } finally {
      await new Promise((resolve) => rlServer.close(resolve));
    }
  });

  test('Tests 17-24, 36-37: JWT validation, logout revocation, and deleted user rejection', async () => {
    const email = testEmail('jwt');
    const signupRes = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ name: 'JWT User', email, password: 'StrongPassword123!' }),
    });
    const userId = signupRes.body.data.user.id;
    const token = signupRes.body.data.token;
    createdUserIds.push(userId);

    // 17: valid token
    const meOk = await api('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meOk.status, 200);
    assert.equal(meOk.body.data.user.id, userId);

    // 18-19: missing & malformed token
    const noToken = await api('/api/auth/me');
    const badToken = await api('/api/auth/me', {
      headers: { Authorization: 'Bearer not.a.jwt' },
    });
    assert.equal(noToken.status, 401);
    assert.equal(badToken.status, 401);

    // 20: expired token
    const expiredToken = jwt.sign({ tv: 0 }, env.JWT_SECRET, {
      algorithm: 'HS256',
      subject: userId,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      expiresIn: '-10s',
    });
    const expiredRes = await api('/api/auth/me', {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(expiredRes.status, 401);

    // 21: wrong signature
    const wrongSigToken = jwt.sign({ tv: 0 }, 'different-secret-key-at-least-32-chars', {
      algorithm: 'HS256',
      subject: userId,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      expiresIn: '15m',
    });
    const wrongSigRes = await api('/api/auth/me', {
      headers: { Authorization: `Bearer ${wrongSigToken}` },
    });
    assert.equal(wrongSigRes.status, 401);

    // 22: wrong issuer / audience
    const wrongIssToken = jwt.sign({ tv: 0 }, env.JWT_SECRET, {
      algorithm: 'HS256',
      subject: userId,
      issuer: 'wrong-issuer',
      audience: env.JWT_AUDIENCE,
      expiresIn: '15m',
    });
    const wrongAudToken = jwt.sign({ tv: 0 }, env.JWT_SECRET, {
      algorithm: 'HS256',
      subject: userId,
      issuer: env.JWT_ISSUER,
      audience: 'wrong-audience',
      expiresIn: '15m',
    });
    assert.equal(
      (await api('/api/auth/me', { headers: { Authorization: `Bearer ${wrongIssToken}` } })).status,
      401
    );
    assert.equal(
      (await api('/api/auth/me', { headers: { Authorization: `Bearer ${wrongAudToken}` } })).status,
      401
    );

    // 23, 36-37: logout revokes token server-side
    const logoutRes = await api('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await api('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(afterLogout.status, 401);

    // 24: deleted user cannot use previously issued token
    const loginAgain = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password: 'StrongPassword123!' }),
    });
    const freshToken = loginAgain.body.data.token;
    await prisma.user.delete({ where: { id: userId } });

    const afterDelete = await api('/api/auth/me', {
      headers: { Authorization: `Bearer ${freshToken}` },
    });
    assert.equal(afterDelete.status, 401);
  });

  test('Tests 25-34: RBAC, demoted admin, public routes, and simulator protection', async () => {
    const match = await prisma.match.create({
      data: {
        title: `__auth_sim_${runId}`,
        teamA: 'India',
        teamB: 'Australia',
        status: 'LIVE',
        currentInnings: 1,
      },
    });
    createdMatchIds.push(match.id);
    await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
      },
    });

    const fanSignup = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Fan User',
        email: testEmail('fan'),
        password: 'StrongPassword123!',
      }),
    });
    const fanToken = fanSignup.body.data.token;
    createdUserIds.push(fanSignup.body.data.user.id);

    const adminSignup = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Admin User',
        email: testEmail('admin'),
        password: 'StrongPassword123!',
      }),
    });
    const adminId = adminSignup.body.data.user.id;
    const adminToken = adminSignup.body.data.token;
    createdUserIds.push(adminId);

    // Controlled server-side promotion to ADMIN
    await prisma.user.update({ where: { id: adminId }, data: { role: 'ADMIN' } });

    // 32: public endpoints remain public
    assert.equal((await api('/api/health')).status, 200);
    assert.equal((await api('/api/matches')).status, 200);
    assert.equal((await api(`/api/matches/${match.id}/balls`)).status, 200);

    // 30: unauthenticated simulator request -> 401
    assert.equal((await api(`/api/matches/${match.id}/simulate`, { method: 'POST' })).status, 401);

    // 25, 26, 28, 31, 33: FAN can access /me, gets 403 on /simulate even with role=ADMIN in body
    assert.equal(
      (await api('/api/auth/me', { headers: { Authorization: `Bearer ${fanToken}` } })).status,
      200
    );
    const fanSim = await api(`/api/matches/${match.id}/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ role: 'ADMIN' }),
    });
    assert.equal(fanSim.status, 403);

    // 27, 34: ADMIN can call /simulate
    const adminSim = await api(`/api/matches/${match.id}/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminSim.status, 200);
    assert.equal(adminSim.body.data.simulated, true);

    // 29: demote ADMIN in DB -> existing token immediately gets 403
    await prisma.user.update({ where: { id: adminId }, data: { role: 'FAN' } });
    const demotedSim = await api(`/api/matches/${match.id}/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(demotedSim.status, 403);
  });

  test('Persistent sessions, refresh rotation, reuse detection, multi-device, logout-all, and CSRF', async () => {
    const email = testEmail('sessions');
    const password = 'StrongPassword123!';

    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Session User', email, password }),
    });
    const signupBody = await signupRes.json();
    assert.equal(signupRes.status, 201);
    const userId = signupBody.data.user.id;
    createdUserIds.push(userId);

    const extractRefreshCookie = (res) => {
      const setCookie = res.headers.get('set-cookie') || '';
      const match = setCookie.match(/kb_refresh_token=([^;]+)/);
      return match ? match[1] : null;
    };

    const cookie1 = extractRefreshCookie(signupRes);
    assert.ok(cookie1, 'Signup should set HttpOnly refresh cookie');

    // Session stored hashed in DB (never plaintext)
    const sessions = await prisma.session.findMany({ where: { userId } });
    assert.equal(sessions.length, 1);
    assert.notEqual(sessions[0].refreshTokenHash, cookie1);
    assert.equal(sessions[0].revokedAt, null);

    // Device 2 logs in independently
    const login2Res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const login2Body = await login2Res.json();
    assert.equal(login2Res.status, 200);
    const token2 = login2Body.data.token;
    const cookie2 = extractRefreshCookie(login2Res);
    assert.ok(cookie2);
    assert.notEqual(cookie1, cookie2);

    // CSRF protection blocks untrusted Origin on /refresh and /logout
    const csrfBlocked = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example.com',
        Cookie: `kb_refresh_token=${cookie1}`,
      },
    });
    assert.equal(csrfBlocked.status, 403);

    // Refresh rotates cookie1 -> cookie1Rotated and issues new access token
    const refreshRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5173',
        Cookie: `kb_refresh_token=${cookie1}`,
      },
    });
    const refreshBody = await refreshRes.json();
    assert.equal(refreshRes.status, 200);
    assert.ok(refreshBody.data.token);
    assert.equal(refreshBody.data.user.id, userId);
    const cookie1Rotated = extractRefreshCookie(refreshRes);
    assert.ok(cookie1Rotated);
    assert.notEqual(cookie1Rotated, cookie1);

    // Logging out Device 1 does not invalidate Device 2
    const logout1 = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${refreshBody.data.token}`,
        Cookie: `kb_refresh_token=${cookie1Rotated}`,
      },
    });
    assert.equal(logout1.status, 200);

    const device2Me = await api('/api/auth/me', {
      headers: { Authorization: `Bearer ${token2}` },
    });
    assert.equal(device2Me.status, 200);

    // Reusing already-rotated cookie1 triggers reuse detection and revokes Device 2 too
    const reuseRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: `kb_refresh_token=${cookie1}` },
    });
    assert.equal(reuseRes.status, 401);

    const device2AfterReuse = await api('/api/auth/me', {
      headers: { Authorization: `Bearer ${token2}` },
    });
    assert.equal(device2AfterReuse.status, 401);

    // Expired refresh session cannot refresh
    const login3Res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const login3Body = await login3Res.json();
    const cookie3 = extractRefreshCookie(login3Res);
    await prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const expiredRefresh = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: `kb_refresh_token=${cookie3}` },
    });
    assert.equal(expiredRefresh.status, 401);

    // logout-all revokes all sessions and increments tokenVersion
    const login4Res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const login4Body = await login4Res.json();
    const logoutAllRes = await api('/api/auth/logout-all', {
      method: 'POST',
      headers: { Authorization: `Bearer ${login4Body.data.token}` },
    });
    assert.equal(logoutAllRes.status, 200);

    const meAfterLogoutAll = await api('/api/auth/me', {
      headers: { Authorization: `Bearer ${login4Body.data.token}` },
    });
    assert.equal(meAfterLogoutAll.status, 401);
    assert.ok(login3Body.data.token);
  });
});
