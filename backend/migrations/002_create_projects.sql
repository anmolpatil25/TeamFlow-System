-- Migration 002: Projects & Project Membership

CREATE TABLE IF NOT EXISTS projects (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    key_prefix      VARCHAR(10)   NOT NULL,  -- e.g. "PAY" for task codes like PAY-102
    name            VARCHAR(200)  NOT NULL,
    description     TEXT NULL,
    status          ENUM('planning','active','on_hold','archived') NOT NULL DEFAULT 'planning',
    owner_id        BIGINT UNSIGNED NOT NULL,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    UNIQUE KEY uq_projects_key_prefix (key_prefix),
    CONSTRAINT fk_projects_owner FOREIGN KEY (owner_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Project membership: a user can belong to many projects, each with a
-- project-scoped role. This is what makes cross-project visibility and
-- per-project permissions possible without a global RBAC explosion.
CREATE TABLE IF NOT EXISTS project_members (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    project_id      BIGINT UNSIGNED NOT NULL,
    user_id         BIGINT UNSIGNED NOT NULL,
    role            ENUM('owner','maintainer','contributor','viewer') NOT NULL DEFAULT 'contributor',
    joined_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    UNIQUE KEY uq_project_user (project_id, user_id),
    CONSTRAINT fk_pm_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    CONSTRAINT fk_pm_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
