const { pool } = require('../config/db');

/**
 * Dependency graph rules (see docs/business-rules.md, section "Dependency Handling"):
 *
 *  1. A task cannot move to `in_progress` while it has an incomplete
 *     'blocks' dependency (i.e. a dependency whose status is not 'done'
 *     or 'cancelled'). Attempting this raises a DependencyConflictError.
 *  2. Dependencies of type 'relates_to' and 'duplicates' are informational
 *     and never block a transition.
 *  3. Before an edge is inserted, we DFS from the *proposed* depends_on_task
 *     looking for a path back to the *dependent* task. If found, that edge
 *     would create a cycle and is rejected before it touches the database.
 *     This is done in application code (not a SQL constraint) -- see
 *     migration 004 comment and DD-04 in the design decisions log.
 */

class DependencyConflictError extends Error {
  constructor(message, blockingTasks) {
    super(message);
    this.name = 'DependencyConflictError';
    this.blockingTasks = blockingTasks;
  }
}

class CycleDetectedError extends Error {
  constructor(message, path) {
    super(message);
    this.name = 'CycleDetectedError';
    this.path = path;
  }
}

/** Returns all 'blocks' edges as an adjacency list: task_id -> [depends_on_task_id, ...] */
async function loadBlockingGraph() {
  const [rows] = await pool.query(
    `SELECT task_id, depends_on_task_id FROM task_dependencies WHERE dependency_type = 'blocks'`
  );
  const graph = new Map();
  for (const { task_id, depends_on_task_id } of rows) {
    if (!graph.has(task_id)) graph.set(task_id, []);
    graph.get(task_id).push(depends_on_task_id);
  }
  return graph;
}

/**
 * Would adding edge (taskId -> dependsOnTaskId) create a cycle?
 * DFS forward from dependsOnTaskId; if we can reach taskId, adding the edge
 * closes a loop.
 */
async function wouldCreateCycle(taskId, dependsOnTaskId) {
  if (taskId === dependsOnTaskId) return true;
  const graph = await loadBlockingGraph();
  const visited = new Set();
  const stack = [dependsOnTaskId];
  while (stack.length) {
    const current = stack.pop();
    if (current === taskId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const neighbors = graph.get(current) || [];
    stack.push(...neighbors);
  }
  return false;
}

async function addDependency({ taskId, dependsOnTaskId, dependencyType, actorId }) {
  if (dependencyType === 'blocks') {
    const cycle = await wouldCreateCycle(taskId, dependsOnTaskId);
    if (cycle) {
      throw new CycleDetectedError(
        `Adding this dependency would create a circular block between task ${taskId} and ${dependsOnTaskId}.`
      );
    }
  }
  await pool.query(
    `INSERT INTO task_dependencies (task_id, depends_on_task_id, dependency_type) VALUES (?, ?, ?)`,
    [taskId, dependsOnTaskId, dependencyType]
  );
  await pool.query(
    `INSERT INTO audit_logs (actor_id, entity_type, entity_id, action, after_state)
     VALUES (?, 'task', ?, 'dependency_added', ?)`,
    [actorId, taskId, JSON.stringify({ dependsOnTaskId, dependencyType })]
  );
}

/** Returns the list of incomplete blocking tasks for a given task, or [] if unblocked. */
async function getIncompleteBlockers(taskId) {
  const [rows] = await pool.query(
    `SELECT t.id, t.title, t.status, t.project_id
     FROM task_dependencies d
     JOIN tasks t ON t.id = d.depends_on_task_id
     WHERE d.task_id = ?
       AND d.dependency_type = 'blocks'
       AND t.status NOT IN ('done', 'cancelled')`,
    [taskId]
  );
  return rows;
}

/**
 * Enforces rule #1 above. Call this before any transition into 'in_progress'.
 * Throws DependencyConflictError with the list of blockers so the API layer
 * can return an actionable 409 response instead of a generic failure.
 */
async function assertCanStart(taskId) {
  const blockers = await getIncompleteBlockers(taskId);
  if (blockers.length > 0) {
    throw new DependencyConflictError(
      `Task ${taskId} is blocked by ${blockers.length} incomplete dependenc${blockers.length === 1 ? 'y' : 'ies'}.`,
      blockers
    );
  }
}

/**
 * Called whenever a task transitions to 'done'. Finds tasks that were
 * blocked *only* by this task and are now unblocked, so the caller can fire
 * "you're unblocked" notifications. This is the reactive half of dependency
 * handling -- rather than making dependents poll, we compute the delta once
 * at the moment the blocker resolves.
 */
async function findNewlyUnblockedTasks(completedTaskId) {
  const [dependents] = await pool.query(
    `SELECT DISTINCT task_id FROM task_dependencies
     WHERE depends_on_task_id = ? AND dependency_type = 'blocks'`,
    [completedTaskId]
  );

  const unblocked = [];
  for (const { task_id } of dependents) {
    const blockers = await getIncompleteBlockers(task_id);
    if (blockers.length === 0) unblocked.push(task_id);
  }
  return unblocked;
}

module.exports = {
  DependencyConflictError,
  CycleDetectedError,
  addDependency,
  getIncompleteBlockers,
  assertCanStart,
  findNewlyUnblockedTasks,
  wouldCreateCycle,
};
