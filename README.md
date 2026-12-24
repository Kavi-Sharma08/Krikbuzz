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

- **Backend:** From `server/`, run `npm run test:engine`, `npm run test:scorecard`, `npm run test:realtime`, `npm run test:auth`, `npm run test:predictions`, `npm run test:chat`, `npm run test:commentary`, `npm run test:ask`.
- **Frontend:** From `client/`, run `npm test`, `npm run build`, and `npm run lint`.
