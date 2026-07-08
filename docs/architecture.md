# Part 2 — Architecture

## Overview

![Architecture](diagrams/architecture.png)

TeamFlow is built as a **modular monolith**: one Express process, internally
organised into clear domain modules (projects, tasks, reviews, incidents,
reporting) that each own their routes and services, backed by one MySQL
database of record.

## Monolith vs microservices

**Chosen: modular monolith.**

| | Monolith (chosen) | Microservices |
|---|---|---|
| Cross-entity queries (e.g. "blocked tasks with their blocker's project") | A single SQL join | Requires cross-service calls or a duplicated read model |
| Transactional integrity (task status + dependency check + audit log) | One DB transaction | Distributed transaction or saga, more moving parts |
| Operational overhead | One deployable, one on-call rotation | N deployables, service discovery, inter-service auth |
| Team size this fits | Small-to-mid engineering org (the brief's scenario) | Large orgs with independent team ownership per service |

The brief's core pain point is **fragmentation and poor cross-project
visibility** — dependency chains and reporting that span projects. A
microservice split along "Projects", "Tasks", "Incidents" boundaries would
recreate exactly that fragmentation at the infrastructure level: the
dependency graph in `task_dependencies` already crosses project boundaries
constantly, so splitting "tasks" from "incidents" into separate databases
would turn today's single SQL join (see `src/routes/reports.js`,
`/blocked-tasks`) into a distributed join. That tradeoff only pays off once a
single team can no longer reasonably own the whole codebase, or one module
(e.g. notifications) needs to scale/deploy independently of the rest —
neither is true yet. The module boundaries in `src/routes` and
`src/services` are kept clean specifically so a future extraction (e.g.
splitting out incidents once on-call tooling grows its own team) is a
refactor, not a rewrite.

## SQL vs NoSQL

**Chosen: MySQL (relational).**

The domain is dominated by relationships that need referential integrity and
multi-row consistency: a task's dependency graph, its home project, its
review history, its incident linkage. Enforcing "you can't reference a task
that doesn't exist" or "a project can't be deleted while it still has open
tasks" is a foreign-key constraint in SQL and a manual, easy-to-forget check
in a document store. Reporting queries (Part 3 of the brief:
visibility as the org scales) are naturally relational: joins across
projects, tasks, and users are exactly what SQL optimizes for.

A document store was considered for `notifications` and `audit_logs`
specifically (they're append-only, schema-loose, and don't need joins), and
is called out as a legitimate future split in DD-07 — but running two
databases from day one adds operational cost the brief's org doesn't yet
need.

## Synchronous vs event-driven communication

**Chosen: mostly synchronous, with a narrow async slice.**

Within the monolith, module-to-module calls (e.g. `reviewService` calling
`dependencyService.findNewlyUnblockedTasks` on approval) are direct
synchronous function calls — there's no network hop to make async, and
wrapping in-process calls in a message queue would only add latency and
failure modes for no isolation benefit.

The one place true asynchrony matters is **review SLA escalation**: a review
can breach its deadline without any user action triggering a check, so
something has to run on a timer independent of any request. That's
`src/jobs/reviewEscalationJob.js` — a scheduled poll, not a message broker,
because at this scale a broker (Kafka/SQS) would be pure operational
overhead for one recurring query. `notifications` themselves are written
synchronously at the point of the event (task assigned, review requested,
incident opened) rather than published to a queue and consumed later,
because the write is cheap (one INSERT) and the consumer (the notifications
API) is the same database the writer already has a connection to. See DD-06
for what changes at higher scale (multi-instance deployment needs the job to
be leader-elected or moved to a real scheduler; higher write volume would
justify moving notification fan-out to a queue).

## File storage strategy

**Chosen: object storage (S3-compatible) for bytes, MySQL for pointers.**

`attachments.storage_key` points at an object in S3-compatible storage;
`storage_key`, `content_type`, and `size_bytes` live in MySQL for querying
("show me all attachments on this incident"). Storing file bytes in MySQL
(`LONGBLOB`) was rejected: it bloats backups, blocks efficient CDN-fronted
delivery, and doesn't scale past a modest number of files. `src/services`
would gain a `storageService.js` abstraction (driver-selected via
`STORAGE_DRIVER` in `.env`) so local disk works for development without
needing real S3 credentials, and production points at S3/R2/MinIO with no
code change — same pattern already used for conditional DB SSL in
`src/config/db.js`.

## How this answers "what if we need X later"

- **Offline-first**: the API is already a clean REST surface with explicit
  status transitions and an audit log; a client-side queue that replays
  `PATCH /tasks/:id/status` calls when connectivity returns is additive, not
  a rearchitecture. The main change needed is idempotency keys on write
  endpoints so a replayed request after a flaky connection doesn't double-apply.
- **Compliance** (e.g. SOC2-style audit trails): `audit_logs` already
  captures actor/entity/before/after for the highest-risk actions
  (dependency changes, status changes); extending it to cover every mutating
  endpoint is mechanical, not structural.
- **High scale**: the modular monolith's clean seams (one file per domain
  module) make it possible to peel off the busiest module (typically
  reporting/reads) behind a read replica first, and split it into its own
  service only if a single database genuinely can't keep up — see DD-08.
- **Low cost**: this architecture already deliberately avoids a message
  broker, a second database, and a service mesh — the "low cost" version
  of this system *is* this architecture, not a scaled-down version of a
  microservices design.
- **Multi-region**: MySQL would move to a managed multi-region topology
  (e.g. primary + read replicas per region) with writes routed to the
  primary region; the stateless Express layer already deploys trivially to
  multiple regions since it holds no in-memory session state (auth is JWT).
