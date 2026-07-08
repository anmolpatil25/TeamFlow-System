-- Migration 001: Users
-- Users are global identities. Project-specific role is handled in project_members,
-- because a user's authority (e.g. "admin") is scoped per-project, not global,
-- except for the platform-level "system_admin".

CREATE TABLE IF NOT EXISTS users (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name            VARCHAR(150)  NOT NULL,
    email           VARCHAR(190)  NOT NULL,
    password_hash   VARCHAR(255)  NOT NULL,
    platform_role   ENUM('system_admin', 'member') NOT NULL DEFAULT 'member',
    availability    ENUM('available', 'busy', 'on_leave') NOT NULL DEFAULT 'available',
    -- soft delete: users are never hard-deleted because tasks/incidents/reviews
    -- keep historical foreign keys pointing at them (audit trail requirement).
    deactivated_at  DATETIME NULL,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
