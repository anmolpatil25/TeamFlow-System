const reviewService = require('../services/reviewService');

/**
 * A single setInterval poll is intentionally simple for this codebase's
 * scale (see DD-06). At higher scale / multi-instance deployment, this
 * would move to a proper scheduler (e.g. a cron-triggered Lambda, or a
 * BullMQ repeatable job backed by Redis) so only one instance runs it --
 * see docs/design-decisions.md "Scaling this job".
 */
function startReviewEscalationJob() {
  const intervalMs = Number(process.env.NOTIFICATION_POLL_INTERVAL_MS || 5000) * 12; // check less often than notif polling
  const timer = setInterval(async () => {
    try {
      const count = await reviewService.escalateOverdueReviews();
      if (count > 0) console.log(`[reviewEscalationJob] escalated ${count} overdue review(s)`);
    } catch (err) {
      console.error('[reviewEscalationJob] failed:', err.message);
    }
  }, intervalMs);
  timer.unref();
  return timer;
}

module.exports = { startReviewEscalationJob };
