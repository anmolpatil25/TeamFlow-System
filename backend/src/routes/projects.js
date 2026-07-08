const express = require('express');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { requireProjectRole } = require('../middleware/rbac');

const router = express.Router();
router.use(requireAuth);

// List projects the current user is a member of (or all, if system_admin)
router.get('/', async (req, res, next) => {
  try {
    if (req.user.platformRole === 'system_admin') {
      const [rows] = await pool.query('SELECT * FROM projects ORDER BY created_at DESC');
      return res.json(rows);
    }
    const [rows] = await pool.query(
      `SELECT p.*, pm.role AS my_role FROM projects p
       JOIN project_members pm ON pm.project_id = p.id
       WHERE pm.user_id = ? ORDER BY p.created_at DESC`,
      [req.user.id]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    const { keyPrefix, name, description } = req.body;
    const [result] = await pool.query(
      `INSERT INTO projects (key_prefix, name, description, owner_id) VALUES (?, ?, ?, ?)`,
      [keyPrefix, name, description || null, req.user.id]
    );
    await pool.query(
      `INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'owner')`,
      [result.insertId, req.user.id]
    );
    res.status(201).json({ id: result.insertId, keyPrefix, name });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Project key already in use' });
    next(err);
  }
});

router.get('/:projectId', requireProjectRole('viewer'), async (req, res, next) => {
  try {
    const [[project]] = await pool.query('SELECT * FROM projects WHERE id = ?', [req.params.projectId]);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const [members] = await pool.query(
      `SELECT u.id, u.name, u.email, pm.role FROM project_members pm
       JOIN users u ON u.id = pm.user_id WHERE pm.project_id = ?`,
      [req.params.projectId]
    );
    res.json({ ...project, members });
  } catch (err) { next(err); }
});

// Add / update a member's role (maintainer+ only)
router.put('/:projectId/members/:userId', requireProjectRole('maintainer'), async (req, res, next) => {
  try {
    const { role } = req.body;
    await pool.query(
      `INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE role = VALUES(role)`,
      [req.params.projectId, req.params.userId, role]
    );
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// Archive a project (owner only)
router.post('/:projectId/archive', requireProjectRole('owner'), async (req, res, next) => {
  try {
    await pool.query(`UPDATE projects SET status = 'archived' WHERE id = ?`, [req.params.projectId]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
