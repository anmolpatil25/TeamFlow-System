-- Migration 004: Task Dependencies & Cross-Project Tracking
--
-- task_dependencies models a directed edge task -> depends_on_task.
-- It is deliberately its own table (not a self-FK column on `tasks`) because
-- a task can depend on *multiple* other tasks, and can be relied upon by
-- multiple dependents -- this is a many-to-many graph, not a tree.
--
-- Dependencies are NOT restricted to the same project: depends_on_task_id
-- is just a task id, so Task A in "Payments" can depend on Task B in
-- "Platform Infra" with no schema change. Cross-project dependency chains
-- are exactly this table with mixed project_ids on either side.
--
-- Cycle prevention is intentionally NOT a DB constraint: SQL cannot express
-- "no cycle in this directed graph" declaratively without recursive
-- triggers that hurt write performance under contention. Instead cycle
-- detection is done at the application layer (DFS) before insert -- see
-- src/services/dependencyService.js. This is documented as design decision
-- DD-04 in the design decisions log.

CREATE TABLE IF NOT EXISTS task_dependencies (
    id                  BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    task_id             BIGINT UNSIGNED NOT NULL,   -- the dependent task
    depends_on_task_id  BIGINT UNSIGNED NOT NULL,   -- the blocking task
    dependency_type     ENUM('blocks','relates_to','duplicates') NOT NULL DEFAULT 'blocks',
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    UNIQUE KEY uq_dependency_edge (task_id, depends_on_task_id),
    CONSTRAINT fk_dep_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    CONSTRAINT fk_dep_depends_on FOREIGN KEY (depends_on_task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    CONSTRAINT chk_dep_not_self CHECK (task_id <> depends_on_task_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- task_project_links: lets a task authored in one project be *tracked* on
-- another project's board (e.g. a shared infra task appears on both the
-- "Platform" board and the "Checkout" board that is blocked by it) without
-- duplicating the task row or splitting its lifecycle ownership.
CREATE TABLE IF NOT EXISTS task_project_links (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    task_id         BIGINT UNSIGNED NOT NULL,
    project_id      BIGINT UNSIGNED NOT NULL,   -- the *secondary* project tracking this task
    linked_by       BIGINT UNSIGNED NOT NULL,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    UNIQUE KEY uq_task_project_link (task_id, project_id),
    CONSTRAINT fk_tpl_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    CONSTRAINT fk_tpl_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    CONSTRAINT fk_tpl_linked_by FOREIGN KEY (linked_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
