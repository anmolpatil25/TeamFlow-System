const express = require('express');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const reviewService = require('../services/reviewService');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const { reviewerId, status } = req.query;
    const clauses = [];
    const params = [];
    if (reviewerId) { clauses.push('reviewer_id = ?'); params.push(reviewerId); }
    if (status) { clauses.push('status = ?'); params.push(status); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await pool.query(`SELECT * FROM reviews ${where} ORDER BY requested_at DESC`, params);
    res.json(rows);
  } catch (err) { next(err); }
});

// Reassign an unassigned/expired review to a new reviewer (maintainer action
// in response to "reviewer unavailable" or SLA-breach notifications)
router.patch('/:reviewId/reassign', async (req, res, next) => {
  try {
    const { reviewerId } = req.body;
    await pool.query(
      `UPDATE reviews SET reviewer_id = ?, status = 'pending' WHERE id = ?`,
      [reviewerId, req.params.reviewId]
    );
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.post('/:reviewId/complete', async (req, res, next) => {
  try {
    const { decision, comments } = req.body; // 'approved' | 'changes_requested'
    if (!['approved', 'changes_requested'].includes(decision)) {
      return res.status(400).json({ error: "decision must be 'approved' or 'changes_requested'" });
    }
    await reviewService.completeReview({ reviewId: req.params.reviewId, decision, comments, actorId: req.user.id });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
