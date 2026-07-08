const express = require('express');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

/**
 * These endpoints exist because "poor visibility as projects/contributors
 * scale" is one of the problems in the brief. Reports are read-only,
 * aggregate queries rather than a separate reporting service/warehouse --
 * appropriate at this scale (see DD-08 in the design decisions log for when
 * that stops being true and a read replica / OLAP store becomes worth it).
 */

// Cross-project workload: how many active tasks each person is carrying, everywhere
router.get('/workload', async (req, res, next) => {
  try {
    const [rows] = await pool.query(`
      SELECT u.id, u.name, u.availability,
             COUNT(t.id) AS active_task_count,
             SUM(CASE WHEN t.priority = 'critical' THEN 1 ELSE 0 END) AS critical_count
      FROM users u
      LEFT JOIN tasks t ON t.assignee_id = u.id AND t.status NOT IN ('done','cancelled')
      GROUP BY u.id, u.name, u.availability
      ORDER BY active_task_count DESC
    `);
    res.json(rows);
  } catch (err) { next(err); }
});

// Dependency health: tasks currently blocked, and by what / whom
router.get('/blocked-tasks', async (req, res, next) => {
  try {
    const [rows] = await pool.query(`
      SELECT t.id, t.title, t.project_id, p.name AS project_name, t.status,
             b.id AS blocking_task_id, b.title AS blocking_task_title, b.status AS blocking_task_status,
             bp.name AS blocking_project_name
      FROM task_dependencies d
      JOIN tasks t ON t.id = d.task_id
      JOIN projects p ON p.id = t.project_id
      JOIN tasks b ON b.id = d.depends_on_task_id
      JOIN projects bp ON bp.id = b.project_id
      WHERE d.dependency_type = 'blocks' AND b.status NOT IN ('done','cancelled')
      ORDER BY t.priority DESC
    `);
    res.json(rows);
  } catch (err) { next(err); }
});

// Incident summary across all projects (org-wide reliability view)
router.get('/incidents-summary', async (req, res, next) => {
  try {
    const [rows] = await pool.query(`
      SELECT p.name AS project_name, i.severity, i.status, COUNT(*) AS count,
             AVG(TIMESTAMPDIFF(MINUTE, i.detected_at, i.resolved_at)) AS avg_resolution_minutes
      FROM incidents i JOIN projects p ON p.id = i.project_id
      GROUP BY p.name, i.severity, i.status
    `);
    res.json(rows);
  } catch (err) { next(err); }
});

// Review SLA health
router.get('/review-sla', async (req, res, next) => {
  try {
    const [rows] = await pool.query(`
      SELECT status, COUNT(*) AS count,
             SUM(CASE WHEN due_at < NOW() AND status IN ('pending','in_progress') THEN 1 ELSE 0 END) AS overdue_count
      FROM reviews GROUP BY status
    `);
    res.json(rows);
  } catch (err) { next(err); }
});

module.exports = router;
