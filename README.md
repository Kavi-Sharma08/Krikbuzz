# Krikbuzz Live

A real-time cricket match centre for live ball-by-ball updates, scorecards, over-based fan predictions, fan chat, and AI-powered commentary.

## Planned Capabilities

- Live ball-by-ball match updates and scorecards
- User authentication and role-based access (`FAN`, `ADMIN`)
- Over-based fan predictions and leaderboards
- Real-time fan chat
- AI-powered ball commentary and match Q&A

## Current Stack

- **Frontend:** React, Vite (`client/`)
- **Backend:** Node.js, Express, ES Modules (`server/`)
- **Database & ORM:** PostgreSQL (Neon), Prisma
- **Validation & Auth:** Zod, JWT, bcrypt

## Project Structure

```text
Krikbuzz/
├── .gitignore
├── README.md
├── client/
│   ├── .env.example
│   ├── package.json
│   └── src/
└── server/
    ├── .env.example
    ├── package.json
    ├── prisma/
    │   └── schema.prisma
    └── src/
        ├── config/
        ├── controllers/
        ├── middleware/
        ├── routes/
        ├── services/
        └── utils/
```

## Current Status

The backend foundation is in place with environment validation, Prisma schema definitions, authentication/validation middleware, centralized error handling, graceful shutdown, and `GET /api/health`.
