const express = require('express');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const notificationService = require('../services/notificationService');

const router = express.Router();
router.use(requireAuth);

/**
 * Incident severity drives notification urgency (see docs/business-rules.md,
 * "Notification Behaviour"): SEV1/SEV2 pages the project owner immediately
 * (channel='both' -> in-app + email); SEV3/SEV4 are in-app only. This is a
 * deliberate business rule, not an accident of the schema: paging someone by
 * email for a SEV4 typo fix would train people to ignore incident alerts.
 */
router.post('/', async (req, res, next) => {
  try {
    const { projectId, title, description, severity } = req.body;
    const [result] = await pool.query(
      `INSERT INTO incidents (project_id, title, description, severity, reported_by)
       VALUES (?, ?, ?, ?, ?)`,
      [projectId, title, description || null, severity || 'sev3', req.user.id]
    );

    const [[project]] = await pool.query('SELECT owner_id FROM projects WHERE id = ?', [projectId]);
    const urgent = ['sev1', 'sev2'].includes(severity);
    await notificationService.notify({
      userId: project.owner_id,
      eventType: 'incident.opened',
      entityType: 'incident',
      entityId: result.insertId,
      payload: { title, severity },
      channel: urgent ? 'both' : 'in_app',
    });

    res.status(201).json({ id: result.insertId });
  } catch (err) { next(err); }
});

router.get('/', async (req, res, next) => {
  try {
    const { projectId, status } = req.query;
    const clauses = [];
    const params = [];
    if (projectId) { clauses.push('project_id = ?'); params.push(projectId); }
    if (status) { clauses.push('status = ?'); params.push(status); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await pool.query(`SELECT * FROM incidents ${where} ORDER BY detected_at DESC`, params);
    res.json(rows);
  } catch (err) { next(err); }
});

router.get('/:incidentId', async (req, res, next) => {
  try {
    const [[incident]] = await pool.query('SELECT * FROM incidents WHERE id = ?', [req.params.incidentId]);
    if (!incident) return res.status(404).json({ error: 'Incident not found' });
    const [notes] = await pool.query(
      `SELECT n.*, u.name AS author_name FROM incident_notes n
       JOIN users u ON u.id = n.author_id WHERE incident_id = ? ORDER BY created_at ASC`,
      [req.params.incidentId]
    );
    const [tasks] = await pool.query(
      `SELECT t.* FROM incident_tasks it JOIN tasks t ON t.id = it.task_id WHERE it.incident_id = ?`,
      [req.params.incidentId]
    );
    res.json({ ...incident, notes, remediationTasks: tasks });
  } catch (err) { next(err); }
});

router.post('/:incidentId/notes', async (req, res, next) => {
  try {
    const { noteType, content } = req.body;
    await pool.query(
      `INSERT INTO incident_notes (incident_id, author_id, note_type, content) VALUES (?, ?, ?, ?)`,
      [req.params.incidentId, req.user.id, noteType || 'finding', content]
    );
    res.status(201).json({ ok: true });
  } catch (err) { next(err); }
});

// Spawn (or link) a remediation task in any project -- how a single incident fans out cross-project
router.post('/:incidentId/tasks', async (req, res, next) => {
  try {
    const { taskId } = req.body;
    await pool.query(
      `INSERT IGNORE INTO incident_tasks (incident_id, task_id) VALUES (?, ?)`,
      [req.params.incidentId, taskId]
    );
    res.status(201).json({ ok: true });
  } catch (err) { next(err); }
});

router.patch('/:incidentId/status', async (req, res, next) => {
  try {
    const { status } = req.body;
    const resolvedAt = status === 'resolved' ? 'NOW()' : 'resolved_at';
    await pool.query(
      `UPDATE incidents SET status = ?, resolved_at = ${status === 'resolved' ? 'NOW()' : 'resolved_at'} WHERE id = ?`,
      [status, req.params.incidentId]
    );
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
