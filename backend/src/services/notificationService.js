const { pool } = require('../config/db');

/**
 * Notifications are created synchronously in-process here (see DD-06 in the
 * design decisions log for why we didn't reach for a message broker at this
 * scale). Each call is a single insert; a background job (src/jobs) polls
 * for SLA breaches and emits additional notifications on a timer, which is
 * the one place true "event-driven" behaviour is needed.
 */
async function notify({ userId, eventType, entityType, entityId, payload = {}, channel = 'in_app' }) {
  await pool.query(
    `INSERT INTO notifications (user_id, event_type, entity_type, entity_id, payload, channel)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, eventType, entityType, entityId, JSON.stringify(payload), channel]
  );
}

async function notifyMany(userIds, params) {
  await Promise.all(userIds.map((userId) => notify({ ...params, userId })));
}

async function listForUser(userId, { unreadOnly = false } = {}) {
  const clause = unreadOnly ? 'AND read_at IS NULL' : '';
  const [rows] = await pool.query(
    `SELECT * FROM notifications WHERE user_id = ? ${clause} ORDER BY created_at DESC LIMIT 100`,
    [userId]
  );
  return rows;
}

async function markRead(notificationId, userId) {
  await pool.query(
    `UPDATE notifications SET read_at = NOW() WHERE id = ? AND user_id = ?`,
    [notificationId, userId]
  );
}

module.exports = { notify, notifyMany, listForUser, markRead };
