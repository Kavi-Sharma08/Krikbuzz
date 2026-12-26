# Krikbuzz Live

A real-time cricket match centre with live ball-by-ball scores, player-aware scorecards, sequence-based WebSocket recovery, over predictions and leaderboards, AI-moderated fan chat, AI ball commentary, AI innings summaries, grounded Ask the Match Q&A with Voice Ask, PWA offline scorecards, Web Push wicket notifications, and an in-app notification centre.

---

## Live Demo

- **Frontend (Vercel):** https://krikbuzz-jet.vercel.app/
- **Backend API (Render):** https://krikbuzz-iys4.onrender.com/
- **Health Check:** https://krikbuzz-iys4.onrender.com/api/health
- **GitHub Repository:** https://github.com/Kavi-Sharma08/Krikbuzz

---

## Problem Statement

Cricket fans need live score updates that stay correct during browser refreshes, temporary network loss, and multiple backend instances. A plain live stream can lose deliveries or show duplicate events. Krikbuzz Live stores every ball in PostgreSQL with a match-wide sequence number, broadcasts updates over WebSockets, and replays missed events from the database when a client reconnects.

- **Guests:** Browse matches, view live/completed scoreboards, read ball-by-ball commentary, and inspect player scorecards.
- **Authenticated Fans (`FAN`):** Submit over predictions, compete on match leaderboards, use AI-moderated chat, ask grounded match questions by text or voice, enable Web Push wicket alerts, and manage in-app notifications.
- **Administrators (`ADMIN`):** Simulate a ball manually, trigger commentary backfill, start an upcoming demo match, and restart a completed demo match from `/admin`.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full system design.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, Vite 8, Tailwind CSS v4, JavaScript (ES modules), `vite-plugin-pwa` (Workbox), Web Speech API |
| **Backend** | Node.js, Express 5, JavaScript (ES modules), `ws`, Zod, `bcrypt`, `jsonwebtoken`, `helmet`, `cors`, `express-rate-limit`, `web-push`, `redis` |
| **Database & ORM** | PostgreSQL (Neon), Prisma ORM 6 |
| **AI Providers** | Groq, OpenAI, and Google Gemini through REST `fetch` (separate clients in `moderation.service.js` and `aiClient.service.js`) |
| **Deployment** | Vercel (frontend), Render (backend), Neon (PostgreSQL) |

---

## Key Features

- **Authentication and persistent sessions:** Short-lived JWT access tokens kept in memory, `HttpOnly` rotating refresh cookies backed by the `Session` model, refresh-token reuse detection, CSRF origin checks, multi-device sessions, and `logout-all`.
- **Live match score updates and simulator:** Transactional Match Engine with atomic match-wide sequence numbers (`Match.lastSeq`), runs, wides, no-balls, byes, leg-byes, penalties, wickets, innings transition, and second-innings target completion.
- **Player-aware scorecards:** Batting, bowling, extras, fall of wickets, partnerships, and active striker/non-striker/bowler tracking.
- **Sequence-based event recovery:** `/ws?matchId=<uuid>&since=<seq>` replays missed `BallEvent` rows from PostgreSQL before streaming live events. The client also detects gaps and falls back to REST.
- **Over predictions and leaderboard:** Fans predict upcoming over run buckets (`0_5`, `6_10`, `11_PLUS`). Overs settle inside Match Engine transactions and update match leaderboards.
- **AI-moderated fan chat:** Per-user rate limit (5 messages per 10 seconds, database sliding window) and AI moderation before messages are shown.
- **AI ball commentary and innings summaries:** Asynchronous workers with bounded queues, retries with exponential backoff, database job state, and WebSocket delivery.
- **Ask the Match and Voice Ask:** Deterministic, database-grounded Q&A endpoint (`POST /api/matches/:id/ask`). Optional AI rephrasing is verified against persisted facts. The UI uses browser Speech Recognition and Speech Synthesis where supported.
- **PWA, Web Push, and in-app notifications:** Installable PWA, offline scorecard cache, VAPID Web Push wicket alerts, and a real-time in-app notification bell over `/ws/notifications`.
- **Optional Redis Pub/Sub scaling:** Cross-instance WebSocket event delivery and distributed locks when `REDIS_URL` is set.
- **Admin controls:** Manual ball simulation, commentary backfill, start an `UPCOMING` demo match, and restart a `COMPLETED` demo match (`00000000-0000-4000-8000-000000000001`) with confirmation.

---

## Project Structure

```text
Krikbuzz/
├── .gitignore
├── README.md
├── ARCHITECTURE.md
├── client/
│   ├── .env.example
│   ├── eslint.config.js
│   ├── index.html
│   ├── package.json
│   ├── vercel.json
│   ├── vite.config.js
│   ├── public/
│   │   ├── favicon.svg
│   │   ├── offline.html
│   │   ├── sw-push.js
│   │   └── icons/
│   ├── src/
│   │   ├── App.jsx
│   │   ├── main.jsx
│   │   ├── index.css
│   │   ├── api/
│   │   ├── auth/
│   │   ├── components/
│   │   ├── match/
│   │   ├── notifications/
│   │   ├── pages/
│   │   ├── pwa/
│   │   ├── utils/
│   │   └── voice/
│   └── tests/
└── server/
    ├── .env.example
    ├── package.json
    ├── prisma/
    │   ├── schema.prisma
    │   └── migrations/
    ├── src/
    │   ├── app.js
    │   ├── server.js
    │   ├── config/
    │   ├── controllers/
    │   ├── events/
    │   ├── middleware/
    │   ├── routes/
    │   ├── scripts/
    │   ├── services/
    │   ├── utils/
    │   └── websocket/
    └── tests/
```

---

## Prerequisites

- **Node.js:** v20 or newer with `npm`
- **PostgreSQL:** Neon PostgreSQL database (pooled `DATABASE_URL` and direct `DIRECT_URL`)
- **Optional Redis:** Redis 7+ if you want multi-instance WebSocket sync (not required for single-instance mode)

---

## Local Setup Instructions

1. **Clone the repository:**
   ```bash
   git clone https://github.com/Kavi-Sharma08/Krikbuzz.git
   cd Krikbuzz
   ```

2. **Install backend dependencies:**
   ```bash
   cd server
   npm install
   ```

3. **Configure backend environment variables:**
   ```bash
   cp .env.example .env
   ```
   Fill in `DATABASE_URL`, `DIRECT_URL`, and `JWT_SECRET` (at least 32 characters) in `server/.env`. For AI moderation, commentary, and summaries, set `AI_MODERATION_PROVIDER` and an API key. Chat moderation fails closed with `503 MODERATION_UNAVAILABLE` when no provider is configured.

4. **Apply Prisma migrations and generate Prisma Client:**
   ```bash
   npx prisma migrate deploy
   npm run prisma:generate
   ```

5. **Start the backend server:**
   ```bash
   npm run dev
   ```
   The API listens on `http://localhost:5000` by default.

6. **Install frontend dependencies and configure environment:**
   ```bash
   cd ../client
   npm install
   cp .env.example .env
   ```

7. **Start the frontend development server:**
   ```bash
   npm run dev
   ```
   Open `http://localhost:5173`.

---

## Environment Variables

See [server/.env.example](server/.env.example) and [client/.env.example](client/.env.example) for full templates. These files contain placeholders only.

### Backend (`server/.env`)

- **Server and database:**
  - `PORT` — API port (default `5000`).
  - `NODE_ENV` — `development`, `test`, or `production`.
  - `DATABASE_URL` — **Required.** Neon pooled PostgreSQL connection string.
  - `DIRECT_URL` — **Required.** Neon direct connection string for Prisma Migrate.
  - `TEST_DATABASE_URL` — **Optional.** Overrides `DATABASE_URL` when `NODE_ENV=test`.
- **Authentication and CORS:**
  - `JWT_SECRET` — **Required.** Signing secret, minimum 32 characters.
  - `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_ACCESS_TOKEN_EXPIRES_IN` (default `15m`).
  - `REFRESH_TOKEN_EXPIRES_DAYS` (default `30`), `REFRESH_COOKIE_NAME` (default `kb_refresh_token`).
  - `CORS_ORIGIN` — **Required in production.** Comma-separated allowed frontend origins. Must include `https://krikbuzz-jet.vercel.app` for the production frontend and `http://localhost:5173` for local development.
- **Rate limits:** `AUTH_RATE_LIMIT_WINDOW_MS`, `LOGIN_RATE_LIMIT_MAX`, `SIGNUP_RATE_LIMIT_MAX`, `CHAT_RATE_LIMIT_MAX`, `CHAT_RATE_LIMIT_WINDOW_MS`, `ASK_RATE_LIMIT_MAX`, `ASK_RATE_LIMIT_WINDOW_MS`.
- **Simulator:** `SIMULATOR_ENABLED` (`true`/`false`; defaults to `true` in development and `false` in production), `SIMULATOR_INTERVAL_MS` (default `3000`).
- **AI providers:**
  - `AI_MODERATION_PROVIDER` — `none`, `openai`, `gemini`, or `groq` (default `none`).
  - `AI_MODERATION_API_KEY` — Shared provider key.
  - `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY` — Optional provider-specific keys used when `AI_MODERATION_API_KEY` is empty.
  - `AI_MODERATION_MODEL`, `AI_MODERATION_TIMEOUT_MS` (default `5000`).
- **Commentary and summary workers:** `COMMENTARY_ENABLED`, `COMMENTARY_CONCURRENCY`, `COMMENTARY_QUEUE_CAPACITY`, `COMMENTARY_MAX_ATTEMPTS`, `COMMENTARY_RETRY_BASE_MS`.
- **Web Push / VAPID:** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`. Required only for browser push notifications; generate keys with `npx web-push generate-vapid-keys`.
- **Redis Pub/Sub:** `REDIS_URL` (`redis://` or `rediss://`, optional), `REDIS_REQUIRED` (`false` by default).

### Frontend (`client/.env`)

- `VITE_API_BASE_URL` — Backend API base URL. Local development: `http://localhost:5000/api`. Production: `https://krikbuzz-iys4.onrender.com/api`.
- `VITE_WS_BASE_URL` — Optional WebSocket base URL override. When omitted, it is derived from `VITE_API_BASE_URL` (`http` becomes `ws`, `https` becomes `wss`). Production example: `wss://krikbuzz-iys4.onrender.com`.

---

## Evaluator Login and Admin Provisioning

No test accounts or default admin credentials are stored in the repository or seeded by the application.

- **Fan account:** Register at `/signup` or call `POST /api/auth/signup`. New accounts always get the `FAN` role.
- **Admin account:** Register a normal account, then promote it with the provided script:
  ```bash
  cd server
  npm run admin:promote -- <user-email>
  ```
  This script uses the `DATABASE_URL` from `server/.env`. To promote a user on the deployed database, run it with the production database connection values in your local `server/.env` (or run it from an environment that has access to that database). Do not commit those values.

---

## Database Setup and Migrations

- The Prisma schema is in `server/prisma/schema.prisma`.
- Apply existing migrations with `npx prisma migrate deploy` from `server/`.
- Generate the Prisma Client with `npm run prisma:generate`.
- Do not use `prisma db push` for deployment. It can skip migration history and change the database outside migrations.
- The starter demo match is created by the backend simulator on startup when the simulator is enabled, and the admin page can start or restart it.

---

## Available Test Commands

These test scripts exist in the repository. They are documented for users and were not executed as part of this documentation update.

### Backend (`server/`)

```bash
npm run test:db            # Prisma schema and sequence constraint integration tests
npm run test:engine        # MatchEngine atomic scoring, sequence, and concurrency tests
npm run test:simulator     # MatchSimulator outcomes, innings transition, and stop tests
npm run test:completion    # Second-innings target chase, tie, and post-completion rejection
npm run test:restart       # Admin demo match restart, cleanup, and simulator lock tests
npm run test:realtime      # REST and WebSocket replay, gap recovery, and isolation tests
npm run test:load          # 50-client concurrent WebSocket load test
npm run test:redis         # Multi-instance Redis Pub/Sub and resilience tests
npm run test:startup       # Simulator startup configuration tests
npm run test:auth          # Signup, login, refresh rotation, reuse detection, CSRF, RBAC
npm run test:scorecard     # Player-aware batting, bowling, extras, and FOW tests
npm run test:predictions   # Over prediction eligibility, locking, and settlement tests
npm run test:chat          # Live chat, rate limit, and AI moderation tests
npm run test:commentary    # AI commentary worker, retries, and pagination tests
npm run test:summary       # AI innings summary generation and validation tests
npm run test:ask           # Ask the Match grounded Q&A and refusal tests
npm run test:notifications # Web Push VAPID, subscription, and delivery tests
npm run test:inapp         # In-App Notification Centre pagination and WS tests
```

Server integration tests require PostgreSQL connection variables. Set `TEST_DATABASE_URL` or `DATABASE_URL` before running database-backed tests.

### Frontend (`client/`)

```bash
npm test       # Runs the Node test suites for client logic, reducers, and API helpers
npm run lint   # ESLint check
npm run build  # Vite production build and PWA service worker generation
```

---

## Feature Status

Status below reflects the code present in the repository. Tests were not run during this documentation pass.

| Feature | Status | Notes |
| --- | --- | --- |
| Persistent authentication and RBAC | Implemented | JWT access tokens in memory, rotating `HttpOnly` refresh cookies, `Session` model, reuse detection, CSRF checks. |
| Live match engine and demo simulator | Implemented | Atomic sequence allocation, innings transition, target-based completion. Simulator is scoped to the demo match. |
| WebSocket live stream and replay | Implemented | `/ws` sequence-based replay from PostgreSQL and live broadcast. |
| Player-aware scorecards | Implemented | Batting, bowling, extras, fall of wickets, partnerships. |
| Over predictions and leaderboard | Implemented | `0_5`, `6_10`, `11_PLUS` buckets with transactional over-end settlement. |
| Fan chat and AI moderation | Implemented | Rate-limited chat. Requires a configured AI provider; moderation fails closed with 503 when unconfigured. |
| AI ball commentary and innings summary | Implemented | Async workers with retries and WebSocket updates. Requires a configured AI provider. |
| Ask the Match and Voice Ask | Implemented | Deterministic grounded Q&A; optional AI rephrasing. Browser speech support depends on the browser. |
| PWA and offline scorecard cache | Implemented | Installable manifest, Workbox service worker, offline cache in `localStorage`. |
| Web Push and in-app notifications | Implemented | VAPID wicket alerts plus `/ws/notifications` notification bell. Push requires VAPID keys. |
| Redis Pub/Sub multi-instance sync | Implemented | Optional via `REDIS_URL`; single-instance mode works without Redis. Test suite includes a Redis Pub/Sub test. |
| Admin demo match controls | Implemented | Admin-only simulate, backfill, start, and restart endpoints with `/admin` UI. |

---

## API and WebSocket Reference

| Endpoint or Stream | Method | Auth / Role | Implementation |
| --- | --- | --- | --- |
| `/api/health` | `GET` | Public | `server/src/routes/health.routes.js` |
| `/api/auth/signup`, `/login` | `POST` | Public | `server/src/routes/auth.routes.js` |
| `/api/auth/refresh`, `/logout` | `POST` | Refresh cookie / CSRF origin check | `server/src/routes/auth.routes.js` |
| `/api/auth/logout-all`, `/me` | `POST` / `GET` | Authenticated | `server/src/routes/auth.routes.js` |
| `/api/matches`, `/api/matches/:id`, `/:id/squad`, `/:id/scorecard`, `/:id/overs`, `/:id/balls`, `/:id/commentary`, `/:id/innings/:inningsId/summary`, `/:id/predictions/context` | `GET` | Public | `server/src/routes/match.routes.js` |
| `/api/matches/:id/predictions` | `GET` / `POST` | `FAN` or `ADMIN` for `GET`; `FAN` only for `POST` | `server/src/routes/match.routes.js` |
| `/api/matches/:id/leaderboard` | `GET` | `FAN` or `ADMIN` | `server/src/routes/match.routes.js` |
| `/api/matches/:id/chat` | `GET` / `POST` | `FAN` or `ADMIN` | `server/src/routes/match.routes.js` |
| `/api/matches/:id/ask` | `POST` | `FAN` or `ADMIN`, rate limited | `server/src/routes/match.routes.js` |
| `/api/matches/:id/simulate`, `/restart`, `/start`, `/commentary/backfill` | `POST` | `ADMIN` | `server/src/routes/match.routes.js` |
| `/api/notifications/vapid-public-key` | `GET` | Public | `server/src/routes/notification.routes.js` |
| `/api/notifications/subscribe`, `/unsubscribe`, `/subscriptions`, `/in-app`, `/in-app/unread-count`, `/in-app/read-all`, `/in-app/:id/read`, `/in-app/:id` | `GET` / `POST` / `PATCH` / `DELETE` | Authenticated | `server/src/routes/notification.routes.js` |
| `/ws?matchId=<uuid>&since=<seq>` | WebSocket | Public | `server/src/websocket/matchSocket.js` |
| `/ws/notifications?token=<jwt>` | WebSocket | JWT and session | `server/src/websocket/matchSocket.js` |

WebSocket message types include `connected`, `ball`, `over_settled`, `leaderboard_updated`, `chat_message`, `commentary`, `innings_summary`, `match_completed`, `match_reset`, `notification:new`, and `error`.

---

## AI Usage Log

AI provider configuration uses `AI_MODERATION_PROVIDER`, `AI_MODERATION_API_KEY` (or the matching `OPENAI_API_KEY`, `GEMINI_API_KEY`, or `GROQ_API_KEY` fallback), `AI_MODERATION_MODEL`, and `AI_MODERATION_TIMEOUT_MS`.

> **Provider fallback note:** The code falls back from the shared AI key to the provider-specific key only. It does not automatically fail over from one AI provider to another. If the provider is `none` or no key is present, AI features report that the provider is not configured.

1. **Fan chat moderation** (`server/src/services/moderation.service.js`): Classifies incoming chat text for abuse, harassment, hate speech, threats, sexual harassment, and spam. It uses its own provider-specific REST calls. Flagged messages are stored and the API returns `422 MODERATION_BLOCKED`; only approved messages are saved as approved and published over WebSocket. With no provider configured it returns `503 MODERATION_UNAVAILABLE`.
2. **AI ball-by-ball commentary** (`server/src/services/commentary.service.js` via `aiClient.service.js`): Background worker generates one short sentence per `BallEvent` from persisted batter, bowler, and delivery facts. Output is validated for length and no-ball contradiction. Retries use exponential backoff; permanent failures are stored as `FAILED`.
3. **AI innings summaries** (`server/src/services/inningsSummary.service.js` via `aiClient.service.js`): Background worker generates three highlights from persisted innings statistics when an innings completes. Output must be valid JSON with three highlights; numeric claims and player names are validated against the aggregated facts.
4. **Ask the Match** (`server/src/services/askMatch.service.js`): Questions are resolved deterministically from persisted PostgreSQL match data. Unsupported questions are refused with `supported: false`. When an AI provider is configured, the verified answer can be rephrased through `aiClient.service.js`; numeric grounding is checked and the deterministic answer is used if rephrasing fails.

Normal application logic (authentication, scoring, sequence numbers, predictions, leaderboard, notifications, PWA, and WebSocket recovery) does not use AI.

---

## Known Limitations

- **AI provider required for full AI features:** Chat moderation and AI commentary/summaries need an AI provider and key. Without keys, chat returns 503 and commentary/summary jobs fail. Ask the Match still works deterministically.
- **Voice Ask browser support:** `SpeechRecognition` / `webkitSpeechRecognition` depends on browser support (commonly Chrome, Edge, and Safari). Firefox users can still type questions.
- **Single-match demo scope:** The simulator and admin start/restart controls are scoped to the demo match (`00000000-0000-4000-8000-000000000001`). There is no production match creation or admin CRUD in the repository.
- **In-app notification audience:** Current policy sends in-app wicket notifications to all registered users, not only users who enabled push or followed a match.
- **Offline cache limits:** The browser cache stores up to 10 matches for 24 hours and keeps the last 30 balls per match.
- **Simulator restart behavior:** The simulator does not restart automatically after the demo match completes. An admin can restart it from `/admin`.
- **Single-process workers and queues:** Commentary and summary workers and the simulator use in-process memory. Redis Pub/Sub adds cross-instance broadcast and locks when configured, but rate-limit counters stay in process memory.
- **Redis in tests:** The Redis Pub/Sub test uses an in-memory broker when a local Redis daemon is not available. `REDIS_REQUIRED=false` runs single-instance mode when `REDIS_URL` is unset.
- **Competition brief:** No competition brief or requirements file is present in the repository, so requirements could only be checked against the implemented feature set and the submission checklist.

---

## Future Improvements

- Multi-match tournament scheduling and external cricket feed ingestion.
- Production admin match management beyond the demo match.
- Shared rate-limit store for multi-instance deployments.
- End-to-end browser test suite against PostgreSQL and Redis.
- Configurable match formats beyond the current 20-over limited-overs setup.
- Optional per-match notification subscriptions.

---

## License

No `LICENSE` file is present in the repository. `server/package.json` declares `license: ISC`.
