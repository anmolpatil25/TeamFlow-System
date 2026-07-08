-- Migration 005: Reviews
-- A task can go through multiple review rounds (rejected -> reworked ->
-- re-submitted), so reviews are a one-to-many child of tasks, not a single
-- pair of columns on the task row. This also gives us a natural audit trail.

CREATE TABLE IF NOT EXISTS reviews (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    task_id         BIGINT UNSIGNED NOT NULL,
    requested_by    BIGINT UNSIGNED NOT NULL,
    reviewer_id     BIGINT UNSIGNED NULL,   -- nullable: may be unassigned while pending pickup
    status          ENUM('pending','in_progress','approved','changes_requested','cancelled','expired')
                        NOT NULL DEFAULT 'pending',
    round_number    SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    due_at          DATETIME NULL,          -- SLA deadline used for escalation
    comments        TEXT NULL,
    requested_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at    DATETIME NULL,

    CONSTRAINT fk_review_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    CONSTRAINT fk_review_requested_by FOREIGN KEY (requested_by) REFERENCES users(id),
    CONSTRAINT fk_review_reviewer FOREIGN KEY (reviewer_id) REFERENCES users(id),
    INDEX idx_reviews_status_due (status, due_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
