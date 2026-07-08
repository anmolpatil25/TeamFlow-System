-- Migration 003: Tasks
-- A task has exactly one *home* project (the project that owns its lifecycle,
-- its board column, and its permissions). Tracking a task from a *second*
-- project is handled separately in task_project_links (migration 004) rather
-- than by allowing project_id to be plural here — this keeps "who can edit
-- this task" unambiguous while still allowing other teams to watch/reference it.

CREATE TABLE IF NOT EXISTS tasks (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    project_id      BIGINT UNSIGNED NOT NULL,          -- home project
    task_number     INT UNSIGNED NOT NULL,             -- per-project sequence -> "PAY-102"
    title           VARCHAR(255) NOT NULL,
    description     TEXT NULL,
    status          ENUM('backlog','ready','in_progress','in_review','blocked','done','cancelled')
                        NOT NULL DEFAULT 'backlog',
    priority        ENUM('low','medium','high','critical') NOT NULL DEFAULT 'medium',
    assignee_id     BIGINT UNSIGNED NULL,
    reporter_id     BIGINT UNSIGNED NOT NULL,
    due_date        DATE NULL,
    -- soft "blocked reason" so the UI can explain *why* without re-deriving it
    blocked_reason  VARCHAR(255) NULL,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    completed_at    DATETIME NULL,

    UNIQUE KEY uq_task_project_number (project_id, task_number),
    CONSTRAINT fk_tasks_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    CONSTRAINT fk_tasks_assignee FOREIGN KEY (assignee_id) REFERENCES users(id),
    CONSTRAINT fk_tasks_reporter FOREIGN KEY (reporter_id) REFERENCES users(id),
    INDEX idx_tasks_status (project_id, status),
    INDEX idx_tasks_assignee (assignee_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
