# Part 1 — Domain Model

## Entity-relationship diagram

![ERD](diagrams/erd.png)

## Entities and lifecycle rules

**User** is a global identity. Platform role (`system_admin` vs `member`) is a
small, rarely-used escape hatch for platform administration; day-to-day
authority is granted per-project through `project_members.role`, not here.
Users are soft-deleted (`deactivated_at`) rather than removed, because tasks,
reviews, incidents and audit logs all hold historical foreign keys to a user
and an org needs to keep that trail even after someone leaves.

**Project** is the unit of ownership and reporting. `key_prefix` (e.g. `PAY`)
combines with a per-project `task_number` sequence on `tasks` to produce
human-friendly IDs like `PAY-102`, which is how people actually refer to work
in conversation and in commit messages.

**Project membership** is a many-to-many join with a per-project role
(`owner` / `maintainer` / `contributor` / `viewer`). This is the single most
important modelling decision for an org with many projects and contributors:
it lets the same person be an owner on one project and a contributor on
another, without a combinatorial explosion of global roles.

**Task** has exactly one *home* project — the project whose board owns its
status column and whose permissions govern who can edit it. Everything else
about "a task that needs to be tracked across more than one project" is
handled by two separate, deliberately narrow mechanisms rather than by making
`project_id` a many-to-many field on `tasks` itself:

1. **`task_dependencies`** — a directed graph edge `task_id -> depends_on_task_id`
   with a `dependency_type` (`blocks`, `relates_to`, `duplicates`). Because
   `depends_on_task_id` is just a task id with no project scoping, a task in
   one project can depend on a task in a completely different project with no
   schema change — this is how cross-project dependency chains are
   represented. It's modelled as its own table (not a self-referencing column
   on `tasks`) because the relationship is many-to-many: a task can be
   blocked by several others, and can block several others.
2. **`task_project_links`** — lets a task be *tracked/displayed* on a second
   project's board (e.g. a shared infra task that blocks two different teams'
   work appears on both boards) without duplicating the row or splitting who
   owns its lifecycle. This keeps "who can edit this task" unambiguous
   (always the home project's permissions) while still giving visibility to
   every team that depends on it.

Task status is a fixed set (`backlog`, `ready`, `in_progress`, `in_review`,
`blocked`, `done`, `cancelled`) with transitions enforced in application code
(`ALLOWED_TRANSITIONS` in `src/routes/tasks.js`) rather than a DB constraint,
because the rule also depends on *runtime* state (are all blockers done?)
that a `CHECK` constraint cannot express. See `docs/diagrams/task_lifecycle.png`.

**Review** is a one-to-many child of `task` rather than two columns
(`reviewer_id`, `review_status`) directly on the task row, because a task can
go through several review rounds (rejected → reworked → resubmitted) and the
org needs the full history of every pass, not just the latest one.
`round_number` and `requested_at`/`completed_at` give that audit trail for
free.

**Incident** is modelled as its own entity, not as "a task with
`type=incident`", because its lifecycle (`open → investigating → mitigated →
resolved → closed`), its severity semantics (SEV1..SEV4), and its fan-out
behaviour are all different from a task's. A single incident routinely spawns
several remediation *tasks* in *different* projects — `incident_tasks` is the
many-to-many join that captures that fan-out without forcing incident-only
fields (severity, detection time, incident commander) onto every row in the
`tasks` table.

**Notification** rows exist so a user who was offline when something happened
still sees it when they return — critical once the org has more contributors
than can be reliably reached synchronously.

**Attachment** stores only a pointer (`storage_key`) into object storage,
never file bytes in MySQL — see `architecture.md`, "File storage strategy".

**Audit log** is a generic, append-only "who changed what, when" table used
by dependency changes and task status changes today, and extensible to any
other entity without a schema change (it's keyed by `entity_type` + `entity_id`).

## Cross-cutting constraints worth calling out

- `task_dependencies` has a `CHECK (task_id <> depends_on_task_id)` to block
  the trivial self-loop at the database level. General cycle prevention
  (A → B → C → A) is **not** a database constraint — SQL cannot express
  "no cycle in this directed graph" declaratively without recursive triggers
  that would hurt write throughput under contention. It is enforced instead
  in `dependencyService.wouldCreateCycle`, a DFS run before every dependency
  insert. See Design Decision DD-04.
- `project_members` and `tasks` both use a `UNIQUE` composite key
  (`project_id, user_id` and `project_id, task_number` respectively) to
  guarantee membership can't be duplicated and task numbers stay a clean,
  gapless-enough per-project sequence.
- Foreign keys cascade on delete for strictly-owned children (a project's
  memberships, a task's dependency edges, an incident's notes) but *not* for
  cross-cutting references to `users`, where the soft-delete pattern above
  applies instead.
