-- Migration 007: Notifications, Attachments, Audit Log

-- Notifications are consumed by a background worker (see src/jobs) that
-- reacts to domain events (task assigned, review requested, dependency
-- unblocked, incident SEV1 opened, review SLA breached, etc). Storing them
-- as rows (rather than only pushing over a socket) means a user who is
-- offline still sees what happened when they come back -- a hard
-- requirement once the org has more than a handful of contributors.
CREATE TABLE IF NOT EXISTS notifications (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id         BIGINT UNSIGNED NOT NULL,       -- recipient
    event_type      VARCHAR(64) NOT NULL,           -- e.g. 'task.assigned', 'review.requested'
    entity_type     VARCHAR(32) NOT NULL,           -- 'task' | 'review' | 'incident' | 'project'
    entity_id       BIGINT UNSIGNED NOT NULL,
    payload         JSON NULL,                      -- small denormalized snapshot for display
    channel         ENUM('in_app','email','both') NOT NULL DEFAULT 'in_app',
    read_at         DATETIME NULL,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_notification_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_notifications_user_unread (user_id, read_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Attachments store only a pointer to object storage (S3-compatible), never
-- file bytes in MySQL -- see architecture.md "File Storage Strategy".
CREATE TABLE IF NOT EXISTS attachments (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    entity_type     ENUM('task','incident','review') NOT NULL,
    entity_id       BIGINT UNSIGNED NOT NULL,
    file_name       VARCHAR(255) NOT NULL,
    storage_key     VARCHAR(500) NOT NULL,   -- object storage key/path
    content_type    VARCHAR(100) NULL,
    size_bytes      BIGINT UNSIGNED NULL,
    uploaded_by     BIGINT UNSIGNED NOT NULL,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_attachment_uploader FOREIGN KEY (uploaded_by) REFERENCES users(id),
    INDEX idx_attachments_entity (entity_type, entity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Generic append-only audit log for compliance / "who changed what, when".
CREATE TABLE IF NOT EXISTS audit_logs (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    actor_id         BIGINT UNSIGNED NULL,
    entity_type      VARCHAR(32) NOT NULL,
    entity_id        BIGINT UNSIGNED NOT NULL,
    action           VARCHAR(64) NOT NULL,     -- 'created' | 'status_changed' | 'assigned' | ...
    before_state     JSON NULL,
    after_state      JSON NULL,
    created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES users(id),
    INDEX idx_audit_entity (entity_type, entity_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
