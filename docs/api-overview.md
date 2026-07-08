# API / Service Interaction Overview

Base URL: `http://localhost:4000/api` (see `backend/.env.example` for `PORT`).
All endpoints except `/auth/*` and `/health` require `Authorization: Bearer <jwt>`.

## Auth

| Method | Path | Description |
|---|---|---|
| POST | `/auth/register` | Create a user account |
| POST | `/auth/login` | Returns a JWT + user profile |

## Projects

| Method | Path | Min role | Description |
|---|---|---|---|
| GET | `/projects` | member | List projects the caller belongs to |
| POST | `/projects` | any authenticated user | Create a project (creator becomes owner) |
| GET | `/projects/:projectId` | viewer | Project details + member list |
| PUT | `/projects/:projectId/members/:userId` | maintainer | Add/update a member's role |
| POST | `/projects/:projectId/archive` | owner | Archive a project |

## Tasks

| Method | Path | Min role | Description |
|---|---|---|---|
| GET | `/tasks?projectId=&assigneeId=&status=` | member | Filterable task list |
| POST | `/tasks` | contributor | Create a task in a project |
| GET | `/tasks/:taskId` | viewer | Task detail incl. dependencies, dependents, linked projects |
| PATCH | `/tasks/:taskId/status` | contributor | Transition status (backlog/ready/blocked/cancelled paths) |
| POST | `/tasks/:taskId/dependencies` | contributor | Add a dependency edge (cycle-checked) |
| POST | `/tasks/:taskId/link-project` | contributor | Track this task on another project's board |
| POST | `/tasks/:taskId/review/request` | contributor | Request a review (moves task to `in_review`) |

`PATCH /tasks/:taskId/status` with `status: "in_progress"` returns
`409 { code: "DEPENDENCY_CONFLICT", blockingTasks: [...] }` if incomplete
`blocks` dependencies exist. `POST /tasks/:taskId/dependencies` returns
`409 { code: "CYCLE_DETECTED" }` if the edge would create a cycle.

## Reviews

| Method | Path | Description |
|---|---|---|
| GET | `/reviews?reviewerId=&status=` | List/filter reviews |
| PATCH | `/reviews/:reviewId/reassign` | Assign a new reviewer (e.g. after "unavailable" notification) |
| POST | `/reviews/:reviewId/complete` | `{ decision: "approved" \| "changes_requested", comments }` |

## Incidents

| Method | Path | Description |
|---|---|---|
| POST | `/incidents` | Open an incident (`severity`: sev1-sev4) |
| GET | `/incidents?projectId=&status=` | List/filter incidents |
| GET | `/incidents/:incidentId` | Detail incl. notes + remediation tasks |
| POST | `/incidents/:incidentId/notes` | Append an investigation note |
| POST | `/incidents/:incidentId/tasks` | Link a remediation task (any project) |
| PATCH | `/incidents/:incidentId/status` | Update status |

## Notifications

| Method | Path | Description |
|---|---|---|
| GET | `/notifications?unreadOnly=true` | List the caller's notifications |
| PATCH | `/notifications/:id/read` | Mark one as read |

## Reports (cross-project visibility)

| Method | Path | Description |
|---|---|---|
| GET | `/reports/workload` | Active/critical task count per person, org-wide |
| GET | `/reports/blocked-tasks` | Every task currently blocked, and by what |
| GET | `/reports/incidents-summary` | Incident counts and avg. resolution time by project/severity |
| GET | `/reports/review-sla` | Review counts by status, incl. overdue count |

## Example: full "cross-project blocked task" walkthrough

1. `POST /tasks` in project `INFRA` → `INFRA-1` ("Provision Kafka cluster").
2. `POST /tasks` in project `PAY` → `PAY-2` ("Integrate payment webhook").
3. `POST /tasks/PAY-2/dependencies` `{ dependsOnTaskId: INFRA-1.id, dependencyType: "blocks" }`.
4. `POST /tasks/INFRA-1/link-project` `{ projectId: PAY.id }` so `PAY`'s board
   can see the blocker even though it lives in `INFRA`.
5. `PATCH /tasks/PAY-2/status` `{ status: "in_progress" }` → `409
   DEPENDENCY_CONFLICT` because `INFRA-1` isn't `done` yet.
6. Once `INFRA-1` is completed via its own review approval,
   `findNewlyUnblockedTasks` notifies `PAY-2`'s assignee that it's unblocked.
7. `PATCH /tasks/PAY-2/status` `{ status: "in_progress" }` now succeeds.

This exact scenario is what's pre-loaded in `backend/seeds/001_demo_data.sql`
for the demo video.
