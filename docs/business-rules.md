# Part 3 — Business Rules and Functional Thinking

## Task workflows

![Task lifecycle](diagrams/task_lifecycle.png)

`backlog → ready → in_progress → in_review → done`, with `blocked` as a
detour from `ready`/`in_progress` and `cancelled` reachable from any
non-terminal state. Transitions are validated centrally in
`ALLOWED_TRANSITIONS` (`src/routes/tasks.js`) so the rule exists in exactly
one place instead of being re-implemented per-client. Moving into
`in_progress` is the one transition with an extra runtime precondition:
`dependencyService.assertCanStart` must pass first (see below). Moving into
`in_review` and out again (`done` or back to `in_progress`) happens through
dedicated review endpoints rather than the generic status PATCH, because
those transitions have side effects (creating/completing a `reviews` row)
that a raw status change shouldn't trigger implicitly.

## Dependency handling

A task cannot enter `in_progress` while it has an incomplete `blocks`
dependency. `dependencyService.assertCanStart` checks this and, on failure,
throws a `DependencyConflictError` carrying the specific blocking tasks, which
the API returns as `409 Conflict` with a `blockingTasks` array — not a bare
error string — so the client can render exactly what's in the way and link
straight to it.

**Dependency conflict (cycle) at creation time**: rather than allowing a
cyclic dependency to be created and detecting the deadlock later,
`dependencyService.wouldCreateCycle` runs a graph search *before* the edge is
inserted and rejects it outright (`409`, `CYCLE_DETECTED`). This is a
deliberate "fail fast at the edge, not silently at runtime" choice: a cycle
in a `blocks` graph means no task in the cycle could ever legally start,
which is a modelling error worth surfacing immediately rather than debugging
after three tasks are mysteriously stuck.

**Unblocking is reactive, not polled**: when a task moves to `done`
(`reviewService.completeReview` on approval), `findNewlyUnblockedTasks`
computes exactly which dependents just became startable and fires a
targeted `task.unblocked` notification to their assignees. Dependents don't
need to poll their own blocker list to find out they're free to start.

## Review workflows

Requesting a review moves the task to `in_review` and creates a `reviews` row
with an SLA deadline (`REVIEW_SLA_HOURS`, default 48h).

**Reviewer unavailable**: if the requested reviewer's `availability` is
`on_leave` at request time, the system does **not** silently assign them and
let the review queue invisibly. Instead `reviewer_id` is left `NULL`, the
review stays `pending`, and the project's maintainers/owner get a
`review.reviewer_unavailable` notification asking them to reassign
(`PATCH /reviews/:id/reassign`). The alternative — assigning anyway and
hoping they check in — was rejected because it turns "reviewer unavailable"
into a silent, invisible failure mode instead of an actionable one.

**Review cannot be completed as expected (SLA breach)**: `reviewEscalationJob`
polls for reviews still `pending`/`in_progress` past their `due_at`, marks
them `expired`, and notifies the *project owner* (not just the original
requester, who may be the one blocked and unable to escalate themselves).
This guarantees a task never sits silently stuck in `in_review` forever —
someone with the authority to reassign or override is always eventually
pulled in.

**Changes requested**: rather than mutating the existing review row, a new
row is inserted with `round_number + 1`. This preserves full history of every
review pass (what was flagged, by whom, when) instead of overwriting it —
useful both for the requester ("what did round 1 say?") and for audits of
review quality over time.

## Notification behaviour

Notifications are written synchronously at the point an event occurs:
task assigned, review requested, reviewer unavailable, review SLA breached,
task unblocked, incident opened. Each notification carries a `channel`
(`in_app` or `both`) chosen by the *severity of the underlying event*, not a
single global setting:

- Incident severity SEV1/SEV2 → `channel = 'both'` (in-app + email), because
  these need to interrupt someone even if they're not actively looking at
  TeamFlow.
- Incident severity SEV3/SEV4, and all task/review events → `channel =
  'in_app'` only. Emailing someone for a routine review request trains
  people to ignore incident emails when it actually matters.

Notifications persist as rows rather than firing only over a live socket,
because a contributor who was offline when they were assigned a task still
needs to see it the next time they log in — this is explicitly one of the
"poor visibility as the org scales" problems in the brief.

## User permissions

Roles are **project-scoped**, not global (`project_members.role`): `owner` >
`maintainer` > `contributor` > `viewer`, enforced by `requireProjectRole` in
`src/middleware/rbac.js`. A `system_admin` platform role bypasses project
checks entirely, for platform administration only — it is not meant to be a
day-to-day working role.

| Action | Minimum role |
|---|---|
| View project / tasks | viewer |
| Create task, request review on own task | contributor |
| Edit/transition any task, manage dependencies, reassign reviews | maintainer |
| Manage project membership, archive project | owner |

Project-scoping (rather than one global role per user) is what lets the same
senior engineer be an owner on their primary project and a plain contributor
helping out on someone else's — a global role would force a worse
approximation in one direction or the other.

## Incident handling and cross-project fan-out

An incident belongs to the project that first reported it, but its
remediation tasks (`incident_tasks`) can live in *any* project — a payments
incident might spawn a fix in "Payments" and a monitoring improvement in
"Platform Infra" simultaneously. This is the same underlying mechanism as
task-level cross-project tracking (`task_project_links`): ownership stays
local and clear, but the artifact is visible/actionable everywhere it's
relevant.
