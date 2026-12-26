# Krikbuzz Live — System Architecture

This document describes the implementation that exists in the repository. It is based on source inspection, not on an idealized design.

---

## A. System Overview

- **Frontend (`client/`):** React 19 + Vite 8 + Tailwind CSS v4 single-page app (JavaScript, ES modules). It uses `fetch` through `src/api/apiClient.js` and native `WebSocket` connections for `/ws` and `/ws/notifications`. It is packaged as a PWA with `vite-plugin-pwa` and includes a Web Push service worker (`public/sw-push.js`) and browser Web Speech API support for Voice Ask.
- **Backend (`server/`):** Node.js + Express 5 REST API and a `ws` WebSocket server attached to the same HTTP server. Business logic lives in `src/services/`. `matchEngine.service.js` is the transactional authority for cricket scoring and sequence allocation.
- **REST API:** Mounted under `/api` (`routes/index.js`) with routes for health, auth, matches, and notifications. Responses use the shape `{ success, data }` or `{ success, error }`.
- **WebSockets:** Two endpoints on the HTTP upgrade handler (`websocket/matchSocket.js`): `/ws?matchId=<uuid>&since=<seq>` for live match streams and `/ws/notifications?token=<jwt>` for per-user in-app notifications.
- **Database:** PostgreSQL (Neon) through Prisma ORM 6. `DATABASE_URL` is used for application queries (pooled); `DIRECT_URL` is used by Prisma Migrate.
- **AI integrations:** Chat moderation has its own provider client in `moderation.service.js`. Commentary, innings summaries, and optional Ask the Match rephrasing call `aiClient.service.js`. Both use the same environment configuration pattern and support Groq, OpenAI, and Google Gemini through REST `fetch`.
- **Other external services:** Web Push delivery through the `web-push` package and browser push services (requires VAPID keys), optional Redis Pub/Sub through the `redis` package (enabled with `REDIS_URL`), Google Fonts stylesheets in `client/index.html`, and Vercel/Render/Neon for deployment.

---

## B. Architecture Diagram

```mermaid
flowchart LR
    Browser["React 19 PWA (Vercel)"] -->|REST fetch + HttpOnly cookie| Express["Express 5 API (Render)"]
    Browser -->|WebSocket /ws| WS["ws WebSocket Server"]
    Browser -->|WebSocket /ws/notifications| WS
    Browser -->|Web Speech API STT/TTS| Browser
    Express --> AuthMW["Auth, CSRF, Validation, Rate Limit Middleware"]
    AuthMW --> Controllers["Route Controllers"]
    Controllers --> Services["Domain Services: Scorecard, Predictions, Chat, Commentary, Summary, Ask, Notifications"]
    Services --> MatchEngine["MatchEngine (Prisma transaction + lastSeq)"]
    Simulator["MatchSimulator (in-process)"] --> MatchEngine
    MatchEngine --> Prisma["Prisma ORM 6"]
    Prisma --> Neon[("Neon PostgreSQL")]
    MatchEngine --> EventBus["matchEventBus (EventEmitter)"]
    EventBus --> WS
    EventBus --> Workers["Async Workers: Commentary, InningsSummary, Notifications"]
    EventBus -.->|when REDIS_URL is set| Redis[("Redis Pub/Sub")]
    Redis -.-> EventBus
    Workers --> AiClient["aiClient.service.js"]
    Moderation["moderation.service.js"] --> Providers["Groq / OpenAI / Gemini REST APIs"]
    AiClient --> Providers
    Controllers --> Moderation
    Workers -->|VAPID| PushSvc["Browser Push Services"]
    WS --> EventBus
```

---

## C. Frontend Architecture

### Application structure
- **Entry:** `src/main.jsx` mounts `src/App.jsx` inside `StrictMode`.
- **Routing:** `App.jsx` uses hand-written History API routing through `src/utils/routing.js`. Routes: `/matches` (match centre), `/matches/:matchId?tab=<tab>` (match detail), `/login`, `/signup`, `/profile`, `/admin`. There is no React Router dependency. `ProtectedRoute.jsx` uses `evaluateRouteAccess` in `src/auth/authState.js` to guard login/signup/profile/admin routes and `ADMIN` access.
- **Pages:** `MatchCenterPage.jsx`, `MatchDetailPage.jsx`, `LoginPage.jsx`, `SignupPage.jsx`, `AdminPage.jsx`, and an inline `ProfilePage` in `App.jsx`.
- **Components:** `LiveScoreHeader`, `RecentOvers`, `MatchTabs`, `CommentaryFeed`, `BattingScorecard`, `BowlingScorecard`, `ExtrasSummary`, `InningsSummaryCard`, `PredictionsPanel`, `LeaderboardPanel`, `ChatPanel`, `AskMatchPanel`, `NotificationBell`, `NotificationSettingsCard`, `PwaStatusBar`, `MatchCard`, `MatchStatus`, `MatchTabs`, `ProtectedRoute`, and `LoginPromptCard`.
- **State management:** React local state plus two reducers: `matchReducer` (`src/match/matchState.js`) for the live match view and `notificationReducer` (`src/notifications/notificationState.js`) for the notification centre. Auth state uses a reducer in `src/auth/authState.js`. There is no global store library.

### Authentication
- `src/auth/AuthContext.jsx` keeps the short-lived JWT access token only in module memory (`memoryAccessToken`). It is not stored in `localStorage` or `sessionStorage`.
- On mount, `AuthProvider` enters the `resolving` state and calls `POST /api/auth/refresh` with `credentials: 'include'` to restore a session from the `HttpOnly` refresh cookie.
- `src/api/apiClient.js` wraps `fetch`, attaches `Authorization: Bearer <token>`, sends `X-Requested-With: XMLHttpRequest`, includes credentials, and retries a request once after a shared in-flight refresh when a `401` is received.
- `BroadcastChannel('krikbuzz-auth')` synchronizes `LOGIN`, `LOGOUT`, and `SESSION_EXPIRED` across open tabs.

### API integration
- All REST calls go through `createApiClient` in `src/api/apiClient.js`.
- Base URL comes from `import.meta.env.VITE_API_BASE_URL`, defaulting to `http://localhost:5000/api`.

### WebSocket lifecycle and recovery
- `src/match/useLiveMatch.js` loads `GET /api/matches/:id`, scorecard, recent balls, and recent commentary over REST, saves an offline cache entry, then opens `/ws?matchId=<uuid>&since=<lastSeq>`.
- `createLiveMatchController` reconnects with exponential backoff from 1 second up to 15 seconds.
- Incoming ball events are processed in order through a promise chain. Events with `seq <= lastProcessedSeq` are ignored. If `seq > lastProcessedSeq + 1`, the client requests missing balls and commentary over REST (`getAllMatchBallsSince`, `getMatchCommentary`) before applying the live event.
- `matchReducer` applies balls idempotently by sequence number, incrementally updates innings totals and scorecard rows, and can update match completion state. Structural events trigger a REST snapshot and scorecard refresh.
- Server WebSocket messages handled by the client include `connected`, `ball`, `over_settled`, `leaderboard_updated`, `chat_message`, `commentary`, `innings_summary`, `match_completed`, and `match_reset`.
- Notification WebSocket (`src/notifications/useInAppNotifications.js`) connects to `/ws/notifications?token=<jwt>`, reconnects with backoff, and handles `notification:new`.
- Offline support: `src/pwa/offlineScorecardCache.js` stores up to 10 match scorecards in `localStorage` for 24 hours, keeping the last 30 balls per match; it also stores the matches list.

### Voice Ask
- `src/voice/speechUtils.js` and `src/voice/useVoiceAsk.js` use `SpeechRecognition` / `webkitSpeechRecognition` with `en-IN`, `continuous: false`, `interimResults: true`, and `SpeechSynthesis` for optional spoken answers. Unsupported browsers fall back to text input.

---

## D. Backend Architecture

### Express application
- `src/app.js`: `helmet()`, explicit-origin `cors({ credentials: true })` from `CORS_ORIGIN`, `express.json({ limit: '100kb' })`, request logger, `/api` router, 404 handler, and centralized error handler.
- `src/server.js`: starts the HTTP server, connects Redis Pub/Sub if configured, starts commentary and innings summary workers, starts the notification listener, starts the demo simulator when `SIMULATOR_ENABLED` is true, attaches WebSocket upgrade handling, and performs graceful shutdown on signals and fatal process errors.
- `src/config/env.js`: Zod-validated environment configuration. Invalid configuration exits the process.

### Routes and controllers
- `routes/index.js`: mounts `/health`, `/auth`, `/matches`, `/notifications`.
- `auth.routes.js` / `auth.controller.js`:
  - `POST /api/auth/signup` (public, rate limited, Zod validation)
  - `POST /api/auth/login` (public, rate limited)
  - `POST /api/auth/refresh` (CSRF origin check; refresh cookie)
  - `GET /api/auth/me` (authenticated)
  - `POST /api/auth/logout` (CSRF origin check; revokes current session)
  - `POST /api/auth/logout-all` (CSRF origin check + authenticated; revokes all sessions and increments `tokenVersion`)
- `match.routes.js` / `match.controller.js`:
  - Public: `GET /api/matches`, `GET /api/matches/:id`, `/:id/squad`, `/:id/scorecard`, `/:id/overs`, `/:id/balls`, `/:id/commentary`, `/:id/innings/:inningsId/summary`, `/:id/predictions/context`.
  - `FAN`/`ADMIN`: `GET /:id/predictions`, `GET /:id/leaderboard`, `GET /:id/chat`, `POST /:id/chat`, `POST /:id/ask` (rate limited).
  - `FAN` only: `POST /:id/predictions`.
  - `ADMIN` only: `POST /:id/commentary/backfill`, `POST /:id/simulate`, `POST /:id/restart`, `POST /:id/start`.
- `notification.routes.js` / `notification.controller.js`:
  - Public: `GET /api/notifications/vapid-public-key`.
  - Authenticated: `POST /subscribe`, `POST /unsubscribe`, `GET /subscriptions`, `GET /in-app`, `GET /in-app/unread-count`, `PATCH /in-app/read-all`, `PATCH /in-app/:id/read`, `DELETE /in-app/:id`.
- `health.routes.js` / `health.controller.js`: `GET /api/health` returns 200 when the database query succeeds, otherwise 503 with a `degraded` payload.

### Middleware (`src/middleware/`)
- `auth.js`: verifies JWT signature, issuer, audience, `tv` token version, and `sid` session row (`revokedAt`, `expiresAt`, `userId`); adds `req.user` and `req.sessionId`. `authorizeRoles` enforces `FAN`/`ADMIN`.
- `csrf.js`: checks `Origin`, then `Referer`, then `Sec-Fetch-Site` for cookie-authenticated auth endpoints against `CORS_ORIGIN`.
- `validate.js`: Zod validation for body/params/query; stores query results in `req.validatedQuery`.
- `rateLimit.js`: login, signup, Ask, and push subscription limiters using `express-rate-limit`. These use the in-process memory store by default.
- `errorHandler.js` and `requestLogger.js`: structured error responses and request logging.

### Services (`src/services/`)
- `matchEngine.service.js`: transactional ball processing, player validation, sequence allocation, innings and match completion, prediction settlement, and post-commit event publishing.
- `matchSimulator.service.js`: demo match creation, squad seeding, weighted ball outcomes, innings transitions, simulator scheduling, admin start/restart with row locks and optional Redis distributed locks.
- `scorecard.service.js`: batting, bowling, extras, fall of wickets, partnerships, over summaries, squad, scorecard, and overs endpoints.
- `prediction.service.js`: eligible-over calculation, prediction submission with `FOR UPDATE` locks on `Match` then `Innings`, settlement, context, user predictions, leaderboard.
- `chat.service.js`: rate-limited chat persistence and approved-message queries; `moderation.service.js` performs AI moderation.
- `commentary.service.js` and `inningsSummary.service.js`: bounded-concurrency asynchronous workers, retry with exponential backoff, DB-backed job claiming, crash recovery sweeps, REST pagination, and WebSocket publish.
- `askMatch.service.js`: deterministic question resolution from the persisted scorecard and optional AI rephrasing with numeric grounding verification.
- `notification.service.js`: VAPID configuration, push subscription CRUD, wicket Web Push delivery with `NotificationDelivery` deduplication and expired subscription cleanup, in-app notification creation/query/read/delete, and the `ball:all` listener.
- `auth.service.js`: signup, login, refresh-token rotation with reuse detection, logout, logout-all.
- `aiClient.service.js`: shared provider config and text-generation client for Groq/OpenAI/Gemini.
- `match.service.js` and `health.service.js`: match queries and DB health check.

### Event publishing
- `src/events/matchEventBus.js` wraps an `EventEmitter` with channels: `ball:<matchId>`, `ball:all`, `settled:<matchId>`, `chat:<matchId>`, `commentary:<matchId>`, `innings_summary:<matchId>`, `match_completed:<matchId>`, `match_reset:<matchId>`, and `notification:user:<userId>`.
- It optionally forwards events to `config/redis.js`, which publishes to `krikbuzz:match:<matchId>` or `krikbuzz:notifications`. Remote envelopes are ignored if `sourceInstanceId` matches the current instance. Remote events fan out only to local WebSocket listeners and do not re-emit local worker channels, so background jobs are not duplicated.

### WebSocket handling
- `websocket/matchSocket.js` uses a `noServer` `WebSocketServer` with upgrade routing.
- Match stream: validates `matchId` and `since`, enforces connection limit and payload limit, sends `connected` with `lastSeq`, replays persisted balls with `seq > since` in batches from PostgreSQL while buffering live events, then switches to live mode. Send limit closes slow clients; heartbeat pings terminate dead connections.
- Notification stream: validates JWT and session, then sends `connected` and `notification:new` messages for the authenticated user.

### Simulator / background processing
- `startDemoSimulator` initializes the demo match (`00000000-0000-4000-8000-000000000001`) and runs in-process timers (`SIMULATOR_INTERVAL_MS`). It stops when the match completes and does not auto-restart.
- In-process workers sweep the database for pending timed-out jobs on startup and on intervals.

---

## E. Database Design

Schema: `server/prisma/schema.prisma`. Models:

- **`User`**: `id`, `name`, `email` (unique), `passwordHash`, `role` (`FAN`/`ADMIN`), `tokenVersion`, timestamps. Relations to predictions, chat messages, push subscriptions, in-app notifications, and sessions.
- **`Session`**: `userId`, unique `refreshTokenHash`, `expiresAt`, `lastUsedAt`, `revokedAt`, `userAgent`. Stores only SHA-256 hashes of refresh tokens.
- **`Player`**: player profile (`fullName`, `country`, `role` as `PlayerRole`, styles) and `matchPlayers`.
- **`MatchPlayer`**: join between `Match` and `Player`, with `team`, `isPlayingXI`, `battingOrder`, captain/wicket-keeper flags. Unique on `(matchId, playerId)` and `(id, matchId)`. Acts as the player identity in an innings and ball events.
- **`Match`**: `title`, `teamA`, `teamB`, `status` (`UPCOMING`/`LIVE`/`COMPLETED`), `currentInnings`, `lastSeq`. Holds innings, match players, ball events, chat messages, innings summaries, and in-app notifications.
- **`Innings`**: belongs to a match with unique `(matchId, inningsNumber)`; tracks batting/bowling team, totals, wickets, legal balls, and current striker/non-striker/bowler references to `MatchPlayer`. Holds ball events, predictions, and one summary.
- **`BallEvent`**: `seq` unique per match (`@@unique([matchId, seq])`), innings, over/ball numbers, run components, total, legality, dismissal type, player references, and timestamps. One optional `Commentary`.
- **`Prediction`**: user/innings/over/bucket/status/points; unique per `(userId, inningsId, overNumber)`.
- **`ChatMessage`**: user/match/text/moderation status/created time; queried by match, status, and time.
- **`Commentary`**: one per ball event (`ballEventId` unique), text, status, attempts, `nextAttemptAt`, `lastError`.
- **`InningsSummary`**: one per innings (`inningsId` unique, plus `(inningsId, matchId)` unique), status, JSON highlights, attempts, retry timing, `generatedAt`.
- **`PushSubscription`**: user push endpoint (unique), keys, user agent, `lastDeliveredAt`.
- **`NotificationDelivery`**: deduplication per `(notificationId, subscriptionId)` and delivery status/error.
- **`InAppNotification`**: user/match/innings/ball sequence/type/title/message/read state; unique per `(userId, matchId, inningsId, ballEventSeq, type)`.

Enums: `Role` (`FAN`, `ADMIN`), `PlayerRole` (`BATTER`, `BOWLER`, `ALL_ROUNDER`, `WICKET_KEEPER`), `MatchStatus` (`UPCOMING`, `LIVE`, `COMPLETED`), `DismissalType` (`BOWLED`, `CAUGHT`, `LBW`, `RUN_OUT`, `STUMPED`, `HIT_WICKET`, `RETIRED_OUT`, `OBSTRUCTING_THE_FIELD`), `PredictionBucket` (mapped DB values `0_5`, `6_10`, `11_PLUS`), `PredictionStatus` (`PENDING`, `SETTLED`), `ModerationStatus` (`PENDING`, `APPROVED`, `FLAGGED`, `REMOVED`), `CommentaryStatus` (`PENDING`, `COMPLETED`, `FAILED`), `InningsSummaryStatus` (`PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`).

```mermaid
erDiagram
    User ||--o{ Session : has
    User ||--o{ Prediction : submits
    User ||--o{ ChatMessage : sends
    User ||--o{ PushSubscription : registers
    User ||--o{ InAppNotification : receives
    PushSubscription ||--o{ NotificationDelivery : tracks
    Match ||--o{ Innings : contains
    Match ||--o{ MatchPlayer : rosters
    Match ||--o{ BallEvent : records
    Match ||--o{ ChatMessage : hosts
    Match ||--o{ InningsSummary : summarizes
    Match ||--o{ InAppNotification : triggers
    Player ||--o{ MatchPlayer : plays_in
    Innings ||--o{ BallEvent : includes
    Innings ||--o{ Prediction : accepts
    Innings ||--o| InningsSummary : has
    Innings ||--o{ MatchPlayer : active_striker_non_striker_bowler
    BallEvent ||--o| Commentary : has
    MatchPlayer ||--o{ BallEvent : striker_non_striker_bowler_dismissed_fielder
```

---

## F. Live Match Event Flow

1. **Event generation:** `matchSimulator.service.js` (timer or admin simulate endpoint) calls `runSimulationStep`, selects default players, generates a weighted outcome, and calls `processBallEvent({ matchId, inningsId, outcome })`.
2. **Validation and sequence allocation:** inside `prisma.$transaction`, `Match.lastSeq` is incremented atomically first. The engine checks the match is `LIVE`, the innings belongs to the match and is the current active innings, the innings is not complete, the second-innings target is not already reached, and player/dismissal rules are valid.
3. **Persistence:** the `BallEvent` row is inserted with the allocated `seq` and unique constraint `(matchId, seq)`. Innings totals, wickets, legal balls, and next batter/bowler rotation are updated. Over completion settles pending predictions inside the same transaction. Innings completion schedules/creates summary state; second-innings target reach, 10 wickets, or 120 legal balls marks the match `COMPLETED` inside the transaction.
4. **Post-commit broadcast:** after commit, the engine publishes the ball event, over settlements, schedules commentary and innings summary jobs, and publishes match completion. The notification listener subscribes to `ball:all` and creates in-app wicket notifications and Web Push deliveries.
5. **WebSocket broadcast:** local clients receive events through `matchEventBus`. If Redis is configured, events are published to Redis; other instances dispatch them to their local WebSocket listeners.
6. **Reconnection recovery:** a reconnecting client connects with `since=<lastSeq>`. The server replays all persisted `BallEvent` rows with `seq > since` before switching to live mode.
7. **Duplicate-event handling:** the database enforces unique `(matchId, seq)`. WebSocket delivery ignores events with `seq <= lastSentSeq`; live events that arrive during replay are buffered and deduplicated by sequence; the client reducer ignores `event.seq <= lastProcessedSeq`; commentary rows are unique per ball event; in-app notifications are unique per user/match/innings/seq/type; push deliveries are unique per `(notificationId, subscriptionId)`.

---

## G. Authentication and Authorization

- Passwords are hashed with `bcrypt` (12 rounds) with a 72-byte maximum.
- Access tokens are HS256 JWTs signed with `JWT_SECRET`, `issuer`, `audience`, and expiry (`JWT_ACCESS_TOKEN_EXPIRES_IN`, default 15 minutes). Claims include `sub`, `tv` (user token version), and `sid` (session id).
- Signup and login create a `Session` row with a random 48-byte refresh token hashed with SHA-256. The raw token is set in an `HttpOnly` cookie scoped to `/api/auth`; in production it is `Secure` and `SameSite=None`; in development it is `SameSite=Lax`.
- Refresh rotates the session atomically. Reuse of a revoked token revokes all active sessions for that user.
- Logout revokes the current session or cookie token; logout-all revokes all sessions and increments `User.tokenVersion`, invalidating existing access tokens.
- `authenticateUser` checks JWT validity, user existence, `tokenVersion`, and the session row. `authorizeRoles` protects `FAN`-only prediction submission and `ADMIN`-only simulation/restart/start/backfill endpoints.
- `/ws/notifications` authenticates the JWT token, token version, and session before accepting the connection.
- Guest access is limited to public match and commentary read endpoints and the public match WebSocket.

---

## H. AI Architecture

- **Configuration:** `AI_MODERATION_PROVIDER` (`none`, `openai`, `gemini`, or `groq`), `AI_MODERATION_API_KEY`, `AI_MODERATION_MODEL`, `AI_MODERATION_TIMEOUT_MS`. If the shared API key is empty, the code falls back to `OPENAI_API_KEY`, `GEMINI_API_KEY`, or `GROQ_API_KEY` matching the selected provider. There is no automatic failover to a different provider.
- **Providers:** OpenAI and Groq use chat completion REST endpoints; Gemini uses `generateContent`. Requests use `fetch` with an `AbortController` timeout. Default models when `AI_MODERATION_MODEL` is empty: OpenAI `gpt-4o-mini` (chat completions) / `omni-moderation-latest` (moderation), Gemini `gemini-2.5-flash`, Groq `llama-3.1-8b-instant`.
- **Moderation (`moderation.service.js`):** synchronous gate for `POST /api/matches/:id/chat`. It has its own provider-specific fetch code. It returns approved/flagged results; unsafe messages are stored with status and the API returns `422 MODERATION_BLOCKED`; only `APPROVED` messages are published to WebSocket. When no provider/key is configured, it throws `503 MODERATION_UNAVAILABLE`.
- **Commentary (`commentary.service.js`):** async worker calls `generateAiText` with single-ball JSON facts. Output is validated for length and no-ball contradiction. Retries use exponential backoff; permanent failures are stored as `FAILED`. Completed or failed commentary is published over WebSocket.
- **Innings Summary (`inningsSummary.service.js`):** async worker calls `generateAiText` with aggregated persisted innings data. Output must be valid JSON with exactly 3 highlights; numeric claims and player names are validated against the aggregated input. Failures retry then store `FAILED`.
- **Ask the Match (`askMatch.service.js`):** all questions are first resolved deterministically from persisted scorecard data (score, target, top scorer, wickets, strike rate, economy, over analysis, extras, partnerships, fall of wickets, named player, run rate). Unsupported questions are refused. If an AI provider is configured, the verified answer may be rephrased through `generateAiText`; numbers in the rephrased answer are verified against the facts, otherwise the deterministic answer is used. With no AI provider configured, Ask still works deterministically.
- **Not AI:** authentication, scoring, sequence allocation, predictions, leaderboard, notifications, PWA, and WebSocket recovery are normal application logic.

---

## I. Deployment Architecture

- **Vercel (`client/`):** static build output from Vite. `client/vercel.json` sets no-cache headers for `/sw.js`, manifest content type, and SPA rewrites to `/index.html` for nested routes. Build-time variables: `VITE_API_BASE_URL` (production: `https://krikbuzz-iys4.onrender.com/api`) and optional `VITE_WS_BASE_URL` (production: `wss://krikbuzz-iys4.onrender.com`).
- **Render (`server/`):** runs `npm start` (`node src/server.js`) as a Node web service. Required environment variables include `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, and `CORS_ORIGIN` containing the Vercel origin. Optional variables enable simulator settings, AI providers, VAPID push, and Redis. The service must expose HTTP and WebSocket upgrades on the same port.
- **Neon:** PostgreSQL database. Migrations are applied with `npx prisma migrate deploy` using `DIRECT_URL`.
- **External dashboard actions:** repository files cannot change Vercel/Render/Neon settings. The deployer must set production environment variables, VAPID keys, AI keys, Redis URL (if used), keep the frontend and backend URLs aligned, and run migrations against the production database. `server/.env.example` and `client/.env.example` are templates only.

---

## J. Engineering Trade-offs and Design Decisions

- **PostgreSQL as source of truth:** `BallEvent` rows, `Match.lastSeq`, sessions, and job state live in PostgreSQL so restarts and disconnects do not lose committed state. Redis is not required for persistence.
- **Sequence numbers:** a single atomic increment on `Match.lastSeq` serializes ball events per match and gives clients a simple gap-detection and replay contract. The trade-off is that ball writes for the same match serialize on the match row.
- **WebSockets:** push updates for low latency, while REST handles initial loads, replay fallback, pagination, and writes.
- **REST APIs:** used for all commands and reads so clients can recover from WebSocket gaps and operate without a persistent socket.
- **Event bus:** the base implementation is an in-process `EventEmitter`, which keeps single-instance deployment simple and avoids conflicts with serverless hosting. Events are propagated across instances only when `REDIS_URL` is set.
- **Redis Pub/Sub (integrated, optional):** used only for cross-instance WebSocket event fan-out and distributed `SET NX PX` locks for demo restart and simulator leadership. It is not the source of truth, and local worker events are not re-emitted from remote messages to avoid duplicate jobs.
- **In-memory access tokens + HttpOnly refresh cookie:** reduces token exposure to scripts while keeping refresh restoration. The trade-off is an extra refresh request on page load and session lookups for authenticated requests.
- **Async AI workers:** decouple slow or failing AI providers from the score transaction. The trade-off is eventual commentary/summary delivery and extra database state for retries.

---

## K. Scalability

- The WebSocket server supports many connections per process with configurable connection, payload, and buffering limits, but there is no benchmarked capacity claim in this repository.
- Multiple backend instances can share real-time events through Redis Pub/Sub when `REDIS_URL` is set. Without Redis, each instance only broadcasts events generated locally.
- Rate limiting uses the default in-process memory store, so limits are per instance and reset on restart unless a shared store is added.
- Commentary and innings summary workers use bounded in-process queues and database leases; multiple instances can claim jobs safely through database updates, but sweeps and queues are still process memory.
- The match simulator is designed for one demo match and uses in-process timers. Redis locks coordinate restart/simulator leadership, but multi-match scheduling and external score ingestion do not exist.
- Prisma uses a configurable connection limit (the code sets defaults of 10 connections and a 30-second pool timeout when missing from the URL).
- Web Push delivery runs in-process with bounded concurrency (5 workers) and database deduplication.

---

## L. Security

- **Authentication:** bcrypt password hashes, short-lived signed JWT access tokens, hashed refresh-token sessions, refresh rotation with reuse detection, logout-all via `tokenVersion`, and password length/character rules.
- **Authorization:** role checks for `FAN` and `ADMIN` on REST routes; admin-only session/backfill/simulator/restart/start endpoints; per-user notification queries filtered by authenticated `userId`.
- **Validation:** Zod schemas for environment configuration, request bodies, params, and query strings; ball outcome schema validation in the Match Engine; push subscription URL validation requiring HTTPS (except localhost HTTP).
- **CORS:** explicit origin allowlist from `CORS_ORIGIN` with `credentials: true`; no wildcard origin.
- **CSRF:** origin/referer/Sec-Fetch-Site validation on cookie-authenticated endpoints (`/refresh`, `/logout`, `/logout-all`), plus `SameSite=None; Secure` cookies in production.
- **Rate limiting:** login, signup, chat (database sliding window of 5 messages per 10 seconds with row lock), Ask the Match, and push subscription endpoints.
- **Headers and limits:** `helmet`, JSON body limit of 100kb, WebSocket max payload 16 KB, slow-client close on buffered amount, heartbeat cleanup.
- **Secrets:** environment variables only; `.env` and `.env.*` are ignored by root `.gitignore` while `.env.example` templates contain placeholders. No real credentials were found in the repository history.
- **Known security trade-offs:** in-process rate-limit memory store, no email verification, no password reset, and push delivery uses all subscriptions in the database for wicket alerts according to the current audience policy.
