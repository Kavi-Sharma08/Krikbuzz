# Krikbuzz Live

A real-time cricket match centre with ball-by-ball live updates, player-aware scorecards, over predictions and leaderboards, moderated fan chat, AI ball-by-ball commentary, and grounded Ask the Match Q&A.

## Technology Stack

- **Frontend:** React 19, Vite, Tailwind CSS v4, JavaScript (ES Modules)
- **Backend:** Node.js, Express.js, WebSockets (`ws`), JavaScript (ES Modules)
- **Database:** PostgreSQL (Neon) with Prisma ORM (`6.x`)
- **Auth & Security:** JWT, bcrypt, Zod validation, `express-rate-limit`
- **AI Providers:** Configurable via `AI_MODERATION_PROVIDER` (`groq`, `openai`, `gemini`) for moderation, ball-by-ball commentary, and Ask the Match

## Project Structure

```text
Krikbuzz/
├── client/                  # React + Vite frontend
│   ├── src/
│   │   ├── api/             # REST API client
│   │   ├── auth/            # Auth context & storage
│   │   ├── components/      # Neo-brutalist UI components (Scorecard, Commentary, Predictions, Chat, Ask)
│   │   ├── match/           # Live match reducer & WebSocket controller
│   │   ├── pages/           # Matches list, MatchDetail, Login, Signup, Profile, Admin
│   │   └── utils/           # Cricket rules, chat helpers, routing
│   └── tests/               # Node test runner frontend unit/UI tests
└── server/                  # Express + Prisma + WebSocket backend
    ├── prisma/              # Schema & migrations
    ├── src/
    │   ├── config/          # Env validation (Zod) & Prisma client
    │   ├── controllers/     # HTTP handlers
    │   ├── events/          # In-process matchEventBus
    │   ├── middleware/      # Auth, roles, validation, rate limiting, error handler
    │   ├── routes/          # REST API routes
    │   ├── services/        # Match engine, simulator, scorecard, predictions, chat, moderation, commentary, askMatch
    │   └── websocket/       # /ws match subscription & replay server
    └── tests/               # Integration tests against Neon PostgreSQL
```

## Key Features & Architecture

### 1. Match Engine & Simulator
- Atomic match-wide `lastSeq` allocation and `BallEvent` + `Innings` updates inside a single Prisma transaction (`matchEngine.service.js`).
- Player-aware delivery validation (`strikerId`, `nonStrikerId`, `bowlerId`, `dismissedPlayerId`, `fielderId`) and automatic over-based prediction settlement.
- Idempotent demo match simulator (`matchSimulator.service.js`) controlled by `SIMULATOR_ENABLED` and `SIMULATOR_INTERVAL_MS`.

### 2. Real-Time Delivery & Recovery
- WebSocket endpoint `/ws?matchId=<id>&since=<seq>` pushes live `ball`, `over_settled`, `chat_message`, and `commentary` events.
- Clients recover missed events deterministically via `GET /api/matches/:id/balls?since=<seq>` and `GET /api/matches/:id/commentary?since=<seq>`.

### 3. AI Ball-by-Ball Commentary (Async & Non-Blocking)
- **Non-blocking pipeline:** After `MatchEngine` commits a `BallEvent` and broadcasts it, `scheduleBallCommentary` enqueues commentary generation without blocking ball persistence, simulator ticks, or WebSocket ball delivery.
- **Idempotency & Deduplication:** Uses the unique `Commentary.ballEventId` constraint and atomic `PENDING`/`FAILED` job claiming (`claimCommentaryJob`) so duplicate triggers or retries never create duplicate commentary rows.
- **Single-ball input contract:** Each prompt receives only the individual ball's structured data (delivery runs, extras, dismissal, striker, non-striker, bowler, over/ball) — never cumulative match totals or future balls.
- **Bounded Queue, Retries & Crash Recovery:** In-process worker (`commentary.service.js`) enforces configurable concurrency (`COMMENTARY_CONCURRENCY`) and queue capacity (`COMMENTARY_QUEUE_CAPACITY`), retries transient provider errors with exponential backoff (`COMMENTARY_MAX_ATTEMPTS`, `COMMENTARY_RETRY_BASE_MS`), and sweeps `PENDING` / retryable `FAILED` rows on server startup.
- **REST & WS:** `GET /api/matches/:id/commentary` (public, supports `since`/`before` pagination) and WebSocket `{ type: 'commentary', data: { matchId, ballEventId, seq, text, status } }`.

### 4. Ask the Match (Grounded Q&A)
- **Endpoint:** `POST /api/matches/:id/ask` (requires `FAN` or `ADMIN` JWT, rate-limited by `ASK_RATE_LIMIT_MAX` / `ASK_RATE_LIMIT_WINDOW_MS`).
- **Strict Grounding:** Answers are constructed from persisted `Match`, `Innings`, `BallEvent`, and scorecard records only. Every answer passes numeric grounding verification (`verifyGroundedAnswer`) against persisted match facts.
- **Unsupported Questions:** Questions about off-record topics (e.g., weather, pitch reports, future predictions, external tournaments) are explicitly declined with `supported: false` rather than guessed.

### 5. Over Predictions, Leaderboard & Moderated Fan Chat
- `POST /api/matches/:id/predictions` (`FAN` only) with transactional over-lock enforcement and automatic settlement (`EXACT = 10`, `ADJACENT = 3`, `MISS = 0`).
- `GET /api/matches/:id/leaderboard` for match-specific fan rankings.
- `POST /api/matches/:id/chat` with per-user rate limiting (5 msgs / 10s) and AI content moderation (`APPROVED` / `FLAGGED` / `REMOVED`).

## Local Setup

1. **Backend (`server/`)**
   - Copy `server/.env.example` to `server/.env` and configure `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, and `AI_MODERATION_*` variables.
   - Install dependencies & apply migrations:
     ```bash
     cd server
     npm install
     npx prisma migrate deploy
     npm run dev
     ```

2. **Frontend (`client/`)**
   ```bash
   cd client
   npm install
   npm run dev
   ```

## Running Tests

- **Backend:** From `server/`, run `npm run test:engine`, `npm run test:scorecard`, `npm run test:realtime`, `npm run test:auth`, `npm run test:predictions`, `npm run test:chat`, `npm run test:commentary`, `npm run test:summary`, `npm run test:ask`.
- **Frontend:** From `client/`, run `npm test`, `npm run build`, and `npm run lint`.

## Progressive Web App (PWA) & Offline Scorecard

Krikbuzz Live is an installable PWA powered by `vite-plugin-pwa` (Workbox) with safe prompt-based service worker updates.

### Testing the PWA Locally
Service workers run in production builds (and on `localhost` over HTTP):
```bash
cd client
npm run build
npm run preview
```
Open the preview URL (e.g., `http://localhost:4173/matches`).

### Installing the App
- **Android / Desktop (Chrome, Edge):** Click **Install App** in the header (or the browser address-bar install icon) when prompted.
- **iOS (Safari):** Open the site in Safari, tap the **Share** button, and select **Add to Home Screen** (`beforeinstallprompt` is not supported on iOS Safari).

### Testing Offline Scorecard Behaviour
1. While online, open `/matches` and click into a match (e.g., India vs Australia) so its public scorecard is cached.
2. Open browser DevTools -> **Network** -> switch throttling to **Offline** (or **Application -> Service Workers -> Offline**).
3. Reload the match page: the app shell loads from the service worker cache and displays the last saved scorecard with an **"Offline — showing last saved score"** banner and timestamp.
4. Opening a match ID that was never viewed online displays an explicit offline empty state.

### What Is Cached vs. Not Cached
- **Cached:** Static app shell assets (`JS`, `CSS`, `HTML`, icons, fonts) and public match/scorecard snapshots (`localStorage`, max 10 matches, 24-hour TTL).
- **Never Cached:** `/api/auth/*`, JWT tokens, user profiles, predictions, chat messages, Ask the Match, admin endpoints, or any non-`GET` / error responses.

### Deployment Notes
- Production PWA installation and service workers require **HTTPS**.
- `client/vercel.json` configures SPA rewrites and `Service-Worker-Allowed: /` + `no-cache` headers for `/sw.js`.

## Web Push Wicket Notifications (VAPID)

Authenticated users can opt in to receive **Web Push notifications whenever a wicket falls** in a live match, even when the app is in the background or closed (subject to browser/OS push support).

### Generating VAPID Keys
```bash
cd server
npx web-push generate-vapid-keys
```
Add the generated keys to `server/.env`:
```env
VAPID_PUBLIC_KEY=<generated-public-key>
VAPID_PRIVATE_KEY=<generated-private-key>
VAPID_SUBJECT=mailto:admin@krikbuzz.live
```
- `VAPID_PRIVATE_KEY` stays strictly on the backend and is never exposed to the client.
- If VAPID keys are omitted in local development, the rest of the server starts normally with wicket push disabled.

### How It Works
- **Opt-in & Storage:** Users click **Enable Wicket Notifications** on their Profile page. The browser subscribes via `PushManager.subscribe()` and saves the subscription to PostgreSQL (`PushSubscription`), keyed per `endpoint` and `userId`.
- **Wicket Detection & Idempotency:** After `MatchEngine` commits a `BallEvent` with a non-null `dismissalType`, `notification.service.js` builds a deterministic `notificationId` (`<matchId>-<inningsId>-<seq>`) and records each `(notificationId, subscriptionId)` in `NotificationDelivery` so duplicate events/retries never re-notify the same device. Expired `404`/`410` subscriptions are automatically pruned.
- **Service Worker:** `client/public/sw-push.js` (imported into `/sw.js`) handles `push` and `notificationclick` events, navigating safely to `/matches/:matchId`.

### Manual End-to-End Testing
1. Configure valid `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` in `server/.env`.
2. Start backend (`cd server && npm run dev`) and frontend (`cd client && npm run build && npm run preview` on `http://localhost:4173`, or `npm run dev` on `http://localhost:5173`).
3. Sign in, open **Profile**, and click **Enable Wicket Notifications** (grant browser permission).
4. Put the tab/PWA in the background and wait for or trigger a wicket delivery via the simulator; click the notification to jump directly to the match.
5. Click **Disable Notifications** on Profile to verify unsubscription.

### Limitations
- iOS Safari supports Web Push only when the site is added to the Home Screen (iOS 16.4+).
- Background delivery when the browser is fully closed depends on OS/browser push-service support.

## In-App Notification Centre

Alongside browser Web Push, Krikbuzz Live includes a persistent **In-App Notification Centre** (bell icon in the navbar) that works independently of browser notification permissions.

- **Database Model:** `InAppNotification` stores per-user wicket notifications with a composite uniqueness constraint (`userId + matchId + inningsId + ballEventSeq + type`) and descending `(userId, createdAt, id)` indexes.
- **REST Endpoints (Cursor-Paginated, max `limit=20`):**
  - `GET /api/notifications/in-app?cursor=<id>&limit=10` — returns `{ notifications, nextCursor, hasMore, unreadCount }`.
  - `GET /api/notifications/in-app/unread-count` — returns `{ unreadCount }`.
  - `PATCH /api/notifications/in-app/:id/read` — marks one notification read.
  - `PATCH /api/notifications/in-app/read-all` — marks all notifications read.
  - `DELETE /api/notifications/in-app/:id` — deletes a notification.
- **WebSocket Delivery:** Authenticated `/ws/notifications?token=<jwt>` emits `{ type: "notification:new", data: notification }` only to the recipient user's connected tabs, prepending to the notification list and updating the unread badge in real time.

## Persistent Authentication & Notification Subscription Restoration

- **Server-Side Sessions (`Session` model):** Login and signup create a `Session` row in PostgreSQL storing a SHA-256 hash (`refreshTokenHash`) of a 48-byte cryptographically random refresh token, `expiresAt`, `lastUsedAt`, `revokedAt`, and optional `userAgent`.
- **HTTP-Only Refresh Cookie:** Refresh tokens are issued exclusively via `HttpOnly` cookies scoped to `/api/auth` (`SameSite=Lax` in local dev, `SameSite=None; Secure` in production HTTPS) and are never exposed to frontend JavaScript or `localStorage`.
- **Rotation & Reuse Detection:** `POST /api/auth/refresh` validates `Origin`/`Referer`/`Sec-Fetch-Site` for CSRF protection, atomically rotates the refresh token, and revokes all active user sessions if reuse of a revoked token is detected.
- **In-Memory Access Tokens & Automatic Renewal:** Short-lived JWT access tokens (`15m` default, carrying `sid` for per-session revocation) stay in memory. On page load, `AuthProvider` restores the session via `POST /api/auth/refresh` while showing a resolving state; `createApiClient` shares a single in-flight refresh promise across concurrent `401` responses and retries once.
- **Per-Device Push Subscription Restoration:** `restorePushSubscriptionState` checks browser `Notification.permission`, waits for the active Service Worker registration, compares `PushManager.getSubscription().endpoint` against `GET /api/notifications/subscriptions`, safely reconciles a valid local subscription if missing on the backend, and preserves browser push subscriptions across logout.

## Multi-Instance Real-Time Scaling (Redis Pub/Sub)

- **Configuration:** Set `REDIS_URL=redis://localhost:6379` (or `rediss://...` for TLS) in `server/.env`. Leave `REDIS_URL` empty for single-instance local development (`REDIS_REQUIRED=false`). Set `REDIS_REQUIRED=true` in multi-instance or production environments so startup fails fast if Redis is unreachable.
- **Event Boundary:** Local events (`ball`, `over_settled`, `chat_message`, `commentary_ready`, `innings_summary_ready`, `user_notification`) are emitted locally and published to Redis (`krikbuzz:match:<matchId>` and `krikbuzz:notifications`) with a per-instance `sourceInstanceId`.
- **Duplicate & Side-Effect Prevention:** Receiving instances ignore messages matching their own `sourceInstanceId` and dispatch remote events exclusively to local WebSocket listeners (never re-triggering `ball:all` background workers or duplicate DB/push writes).
- **Durability:** PostgreSQL sequence numbers and `/ws?matchId=<id>&since=<seq>` replay remain the authoritative recovery mechanism when a client reconnects or Redis misses an event.
