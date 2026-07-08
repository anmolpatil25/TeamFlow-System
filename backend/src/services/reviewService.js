const { pool } = require('../config/db');
const notificationService = require('./notificationService');

const SLA_HOURS = Number(process.env.REVIEW_SLA_HOURS || 48);

/**
 * Review workflow rules (see docs/business-rules.md, section "Review Workflows"):
 *
 *  - Requesting a review moves the task to 'in_review' and creates a review
 *    row with a due_at SLA deadline.
 *  - If the chosen reviewer's availability is 'on_leave' at request time, we
 *    do NOT silently assign them: reviewer_id is left NULL, status stays
 *    'pending', and a notification goes to the project's maintainers asking
 *    them to reassign. This prevents work from queueing invisibly behind
 *    someone who isn't there to unblock it.
 *  - If a review breaches its SLA (checked by the background job in
 *    src/jobs/reviewEscalationJob.js) and is still 'pending' or
 *    'in_progress', it is marked 'expired' and escalated to the task's
 *    project owner, who can reassign or override. This is the answer to
 *    "what if a review process cannot be completed as expected" -- the
 *    system never leaves a task silently stuck in 'in_review' forever.
 *  - 'changes_requested' starts a new round (round_number + 1) rather than
 *    reusing the same review row, preserving full history of every pass.
 */

async function requestReview({ taskId, requestedBy, reviewerId }) {
  const [[reviewer]] = reviewerId
    ? await pool.query('SELECT id, availability FROM users WHERE id = ?', [reviewerId])
    : [[null]];

  const reviewerUnavailable = reviewer && reviewer.availability === 'on_leave';
  const assignedReviewerId = reviewerUnavailable ? null : reviewerId || null;

  const [result] = await pool.query(
    `INSERT INTO reviews (task_id, requested_by, reviewer_id, status, round_number, due_at)
     VALUES (?, ?, ?, 'pending', 1, DATE_ADD(NOW(), INTERVAL ? HOUR))`,
    [taskId, requestedBy, assignedReviewerId, SLA_HOURS]
  );

  await pool.query(`UPDATE tasks SET status = 'in_review' WHERE id = ?`, [taskId]);

  if (reviewerUnavailable) {
    const [maintainers] = await pool.query(
      `SELECT pm.user_id FROM project_members pm
       JOIN tasks t ON t.project_id = pm.project_id
       WHERE t.id = ? AND pm.role IN ('owner','maintainer')`,
      [taskId]
    );
    await notificationService.notifyMany(
      maintainers.map((m) => m.user_id),
      {
        eventType: 'review.reviewer_unavailable',
        entityType: 'review',
        entityId: result.insertId,
        payload: { taskId, requestedReviewerId: reviewerId, reason: 'reviewer_on_leave' },
      }
    );
  } else if (assignedReviewerId) {
    await notificationService.notify({
      userId: assignedReviewerId,
      eventType: 'review.requested',
      entityType: 'review',
      entityId: result.insertId,
      payload: { taskId },
    });
  }

  return result.insertId;
}

async function completeReview({ reviewId, decision, comments, actorId }) {
  // decision: 'approved' | 'changes_requested'
  const [[review]] = await pool.query('SELECT * FROM reviews WHERE id = ?', [reviewId]);
  if (!review) throw new Error('Review not found');

  await pool.query(
    `UPDATE reviews SET status = ?, comments = ?, completed_at = NOW() WHERE id = ?`,
    [decision, comments || null, reviewId]
  );

  if (decision === 'approved') {
    await pool.query(`UPDATE tasks SET status = 'done', completed_at = NOW() WHERE id = ?`, [review.task_id]);
    const dependencyService = require('./dependencyService');
    const unblocked = await dependencyService.findNewlyUnblockedTasks(review.task_id);
    for (const taskId of unblocked) {
      const [[task]] = await pool.query('SELECT assignee_id FROM tasks WHERE id = ?', [taskId]);
      if (task && task.assignee_id) {
        await notificationService.notify({
          userId: task.assignee_id,
          eventType: 'task.unblocked',
          entityType: 'task',
          entityId: taskId,
          payload: { unblockedBy: review.task_id },
        });
      }
    }
  } else {
    // changes_requested: task goes back to in_progress, new review round created
    await pool.query(`UPDATE tasks SET status = 'in_progress' WHERE id = ?`, [review.task_id]);
    await pool.query(
      `INSERT INTO reviews (task_id, requested_by, reviewer_id, status, round_number, due_at)
       VALUES (?, ?, ?, 'pending', ?, DATE_ADD(NOW(), INTERVAL ? HOUR))`,
      [review.task_id, review.requested_by, review.reviewer_id, review.round_number + 1, SLA_HOURS]
    );
    const [[task]] = await pool.query('SELECT assignee_id FROM tasks WHERE id = ?', [review.task_id]);
    if (task && task.assignee_id) {
      await notificationService.notify({
        userId: task.assignee_id,
        eventType: 'review.changes_requested',
        entityType: 'review',
        entityId: reviewId,
        payload: { taskId: review.task_id, comments },
      });
    }
  }
}

/** Run by the scheduled job; marks breached reviews 'expired' and escalates. */
async function escalateOverdueReviews() {
  const [overdue] = await pool.query(
    `SELECT r.*, t.project_id FROM reviews r
     JOIN tasks t ON t.id = r.task_id
     WHERE r.status IN ('pending','in_progress') AND r.due_at < NOW()`
  );

  for (const review of overdue) {
    await pool.query(`UPDATE reviews SET status = 'expired' WHERE id = ?`, [review.id]);
    const [[project]] = await pool.query('SELECT owner_id FROM projects WHERE id = ?', [review.project_id]);
    await notificationService.notify({
      userId: project.owner_id,
      eventType: 'review.sla_breached',
      entityType: 'review',
      entityId: review.id,
      payload: { taskId: review.task_id, reviewerId: review.reviewer_id },
    });
  }
  return overdue.length;
}

module.exports = { requestReview, completeReview, escalateOverdueReviews, SLA_HOURS };
