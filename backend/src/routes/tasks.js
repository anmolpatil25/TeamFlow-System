const express = require('express');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { requireProjectRole } = require('../middleware/rbac');
const dependencyService = require('../services/dependencyService');
const notificationService = require('../services/notificationService');
const reviewService = require('../services/reviewService');

const router = express.Router();
router.use(requireAuth);

/**
 * Task lifecycle (see docs/business-rules.md, "Task Workflows"):
 *
 *   backlog -> ready -> in_progress -> in_review -> done
 *                  \-> blocked -/         \-> in_progress (changes requested)
 *                                  \-> cancelled (from any non-terminal state)
 *
 * Transitions are validated centrally in ALLOWED_TRANSITIONS rather than
 * left to the client, so the rule lives in exactly one place. Moving into
 * 'in_progress' additionally consults dependencyService.assertCanStart,
 * which is the enforcement point for "no starting work whose blockers
 * aren't done".
 */
const ALLOWED_TRANSITIONS = {
  backlog: ['ready', 'cancelled'],
  ready: ['in_progress', 'blocked', 'cancelled'],
  in_progress: ['blocked', 'cancelled'], // -> in_review happens via /review/request, not a raw status PATCH
  blocked: ['ready', 'in_progress', 'cancelled'],
  in_review: ['cancelled'], // -> done / in_progress happens via /review/:id/complete
  done: [],
  cancelled: [],
};

async function resolveProjectIdFromTask(req) {
  const [[task]] = await pool.query('SELECT project_id FROM tasks WHERE id = ?', [req.params.taskId]);
  return task ? task.project_id : null;
}

router.get('/', async (req, res, next) => {
  try {
    const { projectId, assigneeId, status } = req.query;
    const clauses = [];
    const params = [];
    if (projectId) { clauses.push('project_id = ?'); params.push(projectId); }
    if (assigneeId) { clauses.push('assignee_id = ?'); params.push(assigneeId); }
    if (status) { clauses.push('status = ?'); params.push(status); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await pool.query(`SELECT * FROM tasks ${where} ORDER BY created_at DESC`, params);
    res.json(rows);
  } catch (err) { next(err); }
});

router.post('/', requireProjectRole('contributor', (req) => req.body.projectId), async (req, res, next) => {
  try {
    const { projectId, title, description, priority, assigneeId, dueDate } = req.body;
    if (!projectId || !title) return res.status(400).json({ error: 'projectId and title are required' });

    const [[{ nextNumber }]] = await pool.query(
      `SELECT COALESCE(MAX(task_number), 0) + 1 AS nextNumber FROM tasks WHERE project_id = ?`,
      [projectId]
    );

    const [result] = await pool.query(
      `INSERT INTO tasks (project_id, task_number, title, description, priority, assignee_id, reporter_id, due_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [projectId, nextNumber, title, description || null, priority || 'medium', assigneeId || null, req.user.id, dueDate || null]
    );

    if (assigneeId) {
      await notificationService.notify({
        userId: assigneeId,
        eventType: 'task.assigned',
        entityType: 'task',
        entityId: result.insertId,
        payload: { title },
      });
    }

    res.status(201).json({ id: result.insertId, taskNumber: nextNumber });
  } catch (err) { next(err); }
});

router.get('/:taskId', requireProjectRole('viewer', resolveProjectIdFromTask), async (req, res, next) => {
  try {
    const [[task]] = await pool.query('SELECT * FROM tasks WHERE id = ?', [req.params.taskId]);
    if (!task) return res.status(404).json({ error: 'Task not found' });

    const [dependencies] = await pool.query(
      `SELECT d.dependency_type, t.id, t.title, t.status, t.project_id
       FROM task_dependencies d JOIN tasks t ON t.id = d.depends_on_task_id
       WHERE d.task_id = ?`,
      [req.params.taskId]
    );
    const [dependents] = await pool.query(
      `SELECT d.dependency_type, t.id, t.title, t.status, t.project_id
       FROM task_dependencies d JOIN tasks t ON t.id = d.task_id
       WHERE d.depends_on_task_id = ?`,
      [req.params.taskId]
    );
    const [linkedProjects] = await pool.query(
      `SELECT p.id, p.name, p.key_prefix FROM task_project_links l
       JOIN projects p ON p.id = l.project_id WHERE l.task_id = ?`,
      [req.params.taskId]
    );

    res.json({ ...task, dependencies, dependents, linkedProjects });
  } catch (err) { next(err); }
});

// Status transition endpoint (backlog/ready/blocked/cancelled paths -- not review paths)
router.patch('/:taskId/status', requireProjectRole('contributor', resolveProjectIdFromTask), async (req, res, next) => {
  try {
    const { status: targetStatus, blockedReason } = req.body;
    const [[task]] = await pool.query('SELECT * FROM tasks WHERE id = ?', [req.params.taskId]);
    if (!task) return res.status(404).json({ error: 'Task not found' });

    const allowed = ALLOWED_TRANSITIONS[task.status] || [];
    if (!allowed.includes(targetStatus)) {
      return res.status(400).json({
        error: `Cannot transition task from '${task.status}' to '${targetStatus}'`,
        allowedTransitions: allowed,
      });
    }

    if (targetStatus === 'in_progress') {
      await dependencyService.assertCanStart(task.id); // throws DependencyConflictError -> handled centrally
    }

    await pool.query(
      `UPDATE tasks SET status = ?, blocked_reason = ? WHERE id = ?`,
      [targetStatus, targetStatus === 'blocked' ? (blockedReason || null) : null, task.id]
    );
    await pool.query(
      `INSERT INTO audit_logs (actor_id, entity_type, entity_id, action, before_state, after_state)
       VALUES (?, 'task', ?, 'status_changed', ?, ?)`,
      [req.user.id, task.id, JSON.stringify({ status: task.status }), JSON.stringify({ status: targetStatus })]
    );

    res.json({ ok: true, status: targetStatus });
  } catch (err) { next(err); }
});

// Dependencies
router.post('/:taskId/dependencies', requireProjectRole('contributor', resolveProjectIdFromTask), async (req, res, next) => {
  try {
    const { dependsOnTaskId, dependencyType } = req.body;
    await dependencyService.addDependency({
      taskId: Number(req.params.taskId),
      dependsOnTaskId: Number(dependsOnTaskId),
      dependencyType: dependencyType || 'blocks',
      actorId: req.user.id,
    });
    res.status(201).json({ ok: true });
  } catch (err) { next(err); }
});

// Cross-project tracking link: expose a task on another project's board
router.post('/:taskId/link-project', requireProjectRole('contributor', resolveProjectIdFromTask), async (req, res, next) => {
  try {
    const { projectId } = req.body;
    await pool.query(
      `INSERT IGNORE INTO task_project_links (task_id, project_id, linked_by) VALUES (?, ?, ?)`,
      [req.params.taskId, projectId, req.user.id]
    );
    res.status(201).json({ ok: true });
  } catch (err) { next(err); }
});

// Review shortcuts (delegates to reviewService; kept here for a REST-y task-scoped URL)
router.post('/:taskId/review/request', requireProjectRole('contributor', resolveProjectIdFromTask), async (req, res, next) => {
  try {
    const reviewId = await reviewService.requestReview({
      taskId: Number(req.params.taskId),
      requestedBy: req.user.id,
      reviewerId: req.body.reviewerId || null,
    });
    res.status(201).json({ reviewId });
  } catch (err) { next(err); }
});

module.exports = router;
