-- Migration 006: Incidents & Investigation Notes
-- Incidents are modelled separately from tasks (rather than "a task with
-- type=incident") because they have a different lifecycle (triage -> mitigate
-- -> resolve -> postmortem), different severity semantics (SEV1..SEV4), and
-- can spawn *many* follow-up tasks across *different* projects (e.g. a SEV1
-- caused by a payments bug spawns remediation tasks in both "Payments" and
-- "Platform Infra"). A shared "type" field on tasks would force incident
-- fields onto every task row and make cross-project fan-out awkward.

CREATE TABLE IF NOT EXISTS incidents (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    project_id      BIGINT UNSIGNED NOT NULL,        -- project that first reported it
    title           VARCHAR(255) NOT NULL,
    description     TEXT NULL,
    severity        ENUM('sev1','sev2','sev3','sev4') NOT NULL DEFAULT 'sev3',
    status          ENUM('open','investigating','mitigated','resolved','closed') NOT NULL DEFAULT 'open',
    reported_by     BIGINT UNSIGNED NOT NULL,
    owner_id        BIGINT UNSIGNED NULL,             -- incident commander
    detected_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    resolved_at     DATETIME NULL,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    CONSTRAINT fk_incident_project FOREIGN KEY (project_id) REFERENCES projects(id),
    CONSTRAINT fk_incident_reporter FOREIGN KEY (reported_by) REFERENCES users(id),
    CONSTRAINT fk_incident_owner FOREIGN KEY (owner_id) REFERENCES users(id),
    INDEX idx_incidents_status_severity (status, severity)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Append-only investigation timeline (findings, mitigations, decisions).
CREATE TABLE IF NOT EXISTS incident_notes (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    incident_id     BIGINT UNSIGNED NOT NULL,
    author_id       BIGINT UNSIGNED NOT NULL,
    note_type       ENUM('finding','mitigation','decision','status_change') NOT NULL DEFAULT 'finding',
    content         TEXT NOT NULL,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_note_incident FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
    CONSTRAINT fk_note_author FOREIGN KEY (author_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Links an incident to the remediation tasks it spawned. Tasks can live in
-- any project, which is how a single incident fans out into cross-project work.
CREATE TABLE IF NOT EXISTS incident_tasks (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    incident_id     BIGINT UNSIGNED NOT NULL,
    task_id         BIGINT UNSIGNED NOT NULL,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    UNIQUE KEY uq_incident_task (incident_id, task_id),
    CONSTRAINT fk_it_incident FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
    CONSTRAINT fk_it_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
