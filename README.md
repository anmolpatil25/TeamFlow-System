# TeamFlow Systems

A unified backend platform for project planning, task execution, incident
investigation, notifications, and cross-project reporting — built as the
engineering assignment described in `docs/`.

See `docs/` for the full write-up:

- [`docs/domain-model.md`](docs/domain-model.md) — entities, relationships, ERD (Part 1)
- [`docs/architecture.md`](docs/architecture.md) — monolith vs microservices, SQL vs NoSQL, etc. (Part 2)
- [`docs/business-rules.md`](docs/business-rules.md) — workflows, dependency handling, review SLAs, permissions (Part 3)
- [`docs/design-decisions.md`](docs/design-decisions.md) — decision log with alternatives and tradeoffs (Part 5)
- [`docs/api-overview.md`](docs/api-overview.md) — full endpoint reference and a worked cross-project example

## Project overview

TeamFlow lets an engineering org manage, in one system:

- **Projects** with per-project membership and roles (owner/maintainer/contributor/viewer)
- **Tasks** with a fixed lifecycle, dependency graphs that can span multiple
  projects, and cross-project board tracking
- **Reviews** with SLA-based escalation when a reviewer is unavailable or
  unresponsive
- **Incidents** with an investigation timeline and cross-project remediation
  task fan-out
- **Notifications** for every event that affects a user, persisted so
  offline users see what happened when they return
- **Reports** giving org-wide visibility: workload per person, currently
  blocked tasks, incident summaries, review SLA health

## Tech stack

- **Runtime**: Node.js 18+, Express 4
- **Database**: MySQL 8.x (tested against local MySQL and Aiven-hosted MySQL)
- **Auth**: JWT (stateless — no server-side session storage)
- **Password hashing**: bcryptjs (pure JS — no native build step required, see DD-09)
- **Tests**: Jest

## Project structure

```
teamflow/
├── backend/
│   ├── src/
│   │   ├── app.js              # Express app wiring
│   │   ├── server.js           # entry point
│   │   ├── config/db.js        # MySQL pool + conditional SSL
│   │   ├── routes/             # one file per domain module
│   │   ├── services/           # business logic (dependency graph, reviews, notifications)
│   │   ├── middleware/         # auth (JWT), rbac (project roles), error handler
│   │   ├── jobs/                # review SLA escalation background job
│   │   └── utils/              # migration runner, seed runner
│   ├── migrations/              # numbered raw-SQL migrations (001..007)
│   ├── seeds/                   # demo data matching docs/api-overview.md's walkthrough
│   ├── tests/                   # Jest unit tests (dependency cycle detection etc.)
│   ├── package.json
│   └── .env.example
└── docs/
    ├── domain-model.md
    ├── architecture.md
    ├── business-rules.md
    ├── design-decisions.md
    ├── api-overview.md
    └── diagrams/                # erd.png/svg, architecture.png/svg, task_lifecycle.png/svg
```

## Setup instructions

### Prerequisites

- Node.js 18 or newer
- A MySQL 8.x instance (local install, Docker, or a managed provider like Aiven)

### 1. Install dependencies

```bash
cd backend
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

Edit `.env` and set at minimum: `DB_HOST`, `DB_PORT`, `DB_USER`,
`DB_PASSWORD`, `DB_NAME`, and `JWT_SECRET`. If connecting to a managed
provider that enforces TLS (Aiven, PlanetScale, etc.), set `DB_SSL=true`.

### 3. Create the database and run migrations

```sql
CREATE DATABASE teamflow CHARACTER SET utf8mb4;
```

```bash
npm run migrate
```

This applies every file in `migrations/` in order and is safe to re-run —
already-applied migrations are tracked in a `schema_migrations` table and
skipped.

### 4. (Optional) Load demo data

```bash
npm run seed
```

This creates two demo projects (`PAY`, `INFRA`), five users, a
cross-project task dependency, an in-progress incident, and a pending review
— enough to walk through every feature described in
`docs/api-overview.md`'s worked example.

### 5. Run the server

```bash
npm start        # production
npm run dev      # with nodemon auto-reload
```

The API is now listening on `http://localhost:4000` (or your configured
`PORT`). `GET /health` returns `{ "status": "ok" }` once it's up.

### 6. Run tests

```bash
npm test
```

## Environment variables

See `backend/.env.example` for the full annotated list. Key ones:

| Variable | Purpose |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | MySQL connection |
| `DB_SSL` | Set `true` for managed MySQL providers that enforce TLS |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Auth token signing |
| `STORAGE_DRIVER`, `S3_*` | File storage driver selection (see `docs/architecture.md`) |
| `REVIEW_SLA_HOURS` | Hours before a pending review is escalated (default 48) |
| `NOTIFICATION_POLL_INTERVAL_MS` | Base interval for the background escalation job |

## Assumptions made

- A single organisation runs one instance of TeamFlow (no multi-tenant
  isolation layer) — every project and user lives in the same database.
- Email delivery for `channel: 'both'` notifications is out of scope for
  this assignment; the `channel` field is recorded so an email integration
  can be added without a schema change.
- Reviewer/assignee "availability" is a manually-set field (`available` /
  `busy` / `on_leave`), not derived from a calendar integration.
- File uploads are represented at the pointer/metadata level
  (`attachments` table); an actual S3-compatible upload flow (presigned
  URLs) is designed for but not wired to a real bucket in this submission.
- Task numbering (`PAY-102`) assumes a project's `key_prefix` is chosen once
  at creation and not changed afterward.

## Features implemented

- Project + per-project membership/role management
- Task CRUD with a validated status lifecycle
- Cross-project task dependencies with cycle prevention
- Cross-project task board linking
- Review request/reassign/complete flow with SLA-based escalation
- Incident lifecycle with investigation notes and cross-project remediation
  task linking
- Persistent, filterable notifications
- Cross-project reporting endpoints (workload, blocked tasks, incident
  summary, review SLA health)
- JWT auth + project-scoped RBAC middleware
- Rate limiting, security headers (helmet), audit logging for key mutations
- Unit tests for the dependency cycle-detection logic

## Known limitations

- The review escalation job is a single in-process `setInterval` poll — safe
  for one instance, not safe to run unmodified across multiple instances
  (see DD-06 for the documented fix).
- No presigned-upload endpoint is wired up yet; `attachments` schema and
  `STORAGE_DRIVER` config exist, but the actual S3 client integration is
  left as a follow-up.
- No real-time push (WebSocket/SSE) for notifications — clients poll
  `GET /notifications`.
- No automated integration test suite against a live MySQL instance in this
  submission (unit tests cover the pure-logic dependency service; see
  `backend/tests/`).
- Multi-tenancy, SSO, and fine-grained field-level permissions are out of
  scope for this assignment.

## Demo video

A 3–5 minute walkthrough should cover: creating a project, creating tasks
with a cross-project dependency, hitting the `DEPENDENCY_CONFLICT` response,
completing the blocker and seeing the unblock notification, requesting a
review, triggering the "reviewer unavailable" path, and opening an incident
that spawns a remediation task in a second project — this maps directly to
the seeded demo data and the walkthrough in `docs/api-overview.md`.
