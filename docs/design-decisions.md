# Part 5 — Design Decisions Log

Each entry: the decision, alternatives considered, tradeoffs, and rationale.

---

### DD-01: Modular monolith over microservices

**Decision**: One Express process with clear internal module boundaries
(projects, tasks, reviews, incidents, reporting), one MySQL database.

**Alternatives considered**: Full microservices split (separate services per
domain, each with its own datastore and API); a "backend for frontend" +
service mesh.

**Tradeoffs**: Microservices would allow independent scaling/deployment per
module and stronger team-ownership boundaries, at the cost of distributed
transactions for anything that spans modules (which is most of this domain
— dependencies and reporting are inherently cross-cutting) and significantly
higher operational overhead (service discovery, inter-service auth,
distributed tracing).

**Rationale**: The brief's core problem is fragmentation and poor
cross-project visibility. Splitting the backend along the same seams that
already cause that fragmentation would make it worse, not better, at the
org size implied by the brief. See `architecture.md` for the full comparison.

---

### DD-02: MySQL over a document store (e.g. MongoDB)

**Decision**: Relational schema with foreign keys and joins.

**Alternatives considered**: MongoDB with denormalized task/project
documents; a hybrid (Postgres + a document store for notifications).

**Tradeoffs**: A document store would make schema evolution more flexible
(no migrations for new fields) and could colocate a task with its embedded
comments/history for fewer round trips. It would push referential integrity
(no dangling dependency edges, no orphaned reviews) into application code,
and make the reporting queries in Part 3 (`/reports/blocked-tasks`,
`/reports/workload`) — which are exactly the queries the brief cares about
for visibility — considerably harder to express and slower without
denormalizing aggressively.

**Rationale**: The domain's core value is in its relationships (who depends
on what, who's blocked by whom, cross-project fan-out), which is what a
relational database is built to answer efficiently and correctly.

---

### DD-03: Per-project roles instead of a single global role

**Decision**: `project_members.role` is scoped to one project; no global
"contributor"/"maintainer" role on `users`.

**Alternatives considered**: A single global role per user; a global role
with per-project overrides only for exceptions.

**Tradeoffs**: A global role is simpler to reason about and query ("show me
all maintainers") but forces a bad approximation for anyone who works across
projects with different levels of seniority — either over-granting rights
everywhere, or under-granting them on their primary project.

**Rationale**: The brief explicitly calls out growth in "number of active
projects and contributors" — per-project roles are what scale correctly as
one person's involvement varies project to project.

---

### DD-04: Cycle detection in application code, not the database

**Decision**: `dependencyService.wouldCreateCycle` runs a DFS before
inserting a `blocks` edge; there is no DB-level constraint preventing cycles.

**Alternatives considered**: A recursive CTE-based `CHECK` (not portable/
performant in MySQL 8 for write-time validation); a database trigger that
walks the graph on every insert.

**Tradeoffs**: Application-level checking means the invariant can
theoretically be violated by a direct DB write that bypasses the API. A
trigger would close that gap but at a real cost to write latency and
portability, and MySQL's trigger language makes recursive graph traversal
awkward compared to a few lines of JS.

**Rationale**: All writes in this system go through the API layer (no
external tools are given direct DB write access), so the practical risk of
bypass is low, and the DFS is simple, fast, and easy to unit test in
isolation (see `tests/dependencyService.test.js`).

---

### DD-05: Cross-project task tracking via a link table, not a many-to-many `project_id`

**Decision**: A task has exactly one home project; visibility on other
projects' boards is a separate `task_project_links` table.

**Alternatives considered**: Making `tasks.project_id` a many-to-many
relationship directly (no single "home").

**Tradeoffs**: A pure many-to-many model removes the home/secondary
distinction, which sounds more flexible, but immediately raises an
unanswered question: if project A and project B both "own" a task, whose
permissions govern editing it, and whose board is authoritative for its
status? That ambiguity would need to be resolved by *some* rule anyway —
better to make the rule explicit at the schema level.

**Rationale**: Keeping ownership unambiguous (one home project) while making
visibility freely many-to-many (via the link table) gets the flexibility the
brief asks for ("tracked across more than one project") without introducing
permission ambiguity.

---

### DD-06: Synchronous notification writes + a simple polling job, not a message broker

**Decision**: Notifications are written in the same request/transaction as
the triggering event; SLA escalation runs on a `setInterval` poll.

**Alternatives considered**: Kafka/SQS-based event bus with async consumers
for notification fan-out; a proper job scheduler (BullMQ + Redis) for
escalation.

**Tradeoffs**: A message broker decouples producers from consumers and
scales to much higher event volume and multiple consumer types, but adds a
new piece of infrastructure to operate, monitor, and secure. A single
`setInterval` poll is not safe to run on more than one instance
simultaneously (it would double-fire escalations) — this is a known
limitation, called out directly in `src/jobs/reviewEscalationJob.js`.

**Rationale**: At the brief's scale, the operational simplicity wins. If this
service is ever deployed with more than one instance, the job needs to move
to a leader-elected scheduler or an external cron trigger calling a
dedicated `/internal/escalate-reviews` endpoint — noted here so it isn't
forgotten when that day comes.

---

### DD-07: Attachments as pointers in MySQL, bytes in object storage

**Decision**: `attachments.storage_key` references an object in S3-compatible
storage; MySQL never stores file bytes.

**Alternatives considered**: `LONGBLOB` columns in MySQL.

**Tradeoffs**: Storing bytes in MySQL is simpler in the very short term (one
less service to configure) but bloats backups, hurts replication
performance, and blocks efficient CDN-fronted downloads.

**Rationale**: File storage needs (compliance retention, CDN delivery,
large-file support) are a solved problem in object storage; reinventing it
in a relational database is a false economy.

---

### DD-08: Reporting as live queries against the primary database (for now)

**Decision**: `/api/reports/*` endpoints run aggregate SQL directly against
the same MySQL instance serving normal traffic.

**Alternatives considered**: A separate read replica or OLAP store (e.g.
ClickHouse) feeding a dedicated reporting service.

**Tradeoffs**: Live queries are immediately consistent and require zero
extra infrastructure, but a heavy reporting query can compete for I/O with
transactional traffic once data volume grows significantly.

**Rationale**: At the brief's scale this is a non-issue; the moment
reporting queries start showing up in slow-query logs or contending with
writes, the fix is a read replica dedicated to `/api/reports/*` — a
configuration change (point the reporting module's pool at the replica),
not a rewrite, because reporting is already isolated to its own module
(`src/routes/reports.js`).

---

### DD-09: bcryptjs over native bcrypt

**Decision**: Password hashing uses the pure-JavaScript `bcryptjs` package.

**Alternatives considered**: Native `bcrypt` (C++ bindings via node-gyp).

**Tradeoffs**: Native `bcrypt` is faster under heavy concurrent hashing
load, but requires a working native build toolchain (Python, a C++
compiler) on every machine that runs `npm install` — including Windows
developer machines and minimal CI/container images, where this has been a
recurring source of setup friction.

**Rationale**: For this system's expected auth throughput, `bcryptjs`'s
extra CPU cost per hash is negligible, and removing the native build
dependency makes `npm install` reliably work everywhere with zero setup,
which matters more for a project meant to be cloned and run by a reviewer.
