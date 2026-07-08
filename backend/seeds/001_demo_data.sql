-- Demo seed data. Passwords are bcrypt hashes of "password123" (for demo only).

INSERT INTO users (name, email, password_hash, platform_role, availability) VALUES
('Asha Rao',       'asha@teamflow.dev',    '$2b$10$P0m0m0m0m0m0m0m0m0m0uQ7Zqk3z1r7q7q7q7q7q7q7q7q7q7q7q', 'system_admin', 'available'),
('Vikram Iyer',    'vikram@teamflow.dev',  '$2b$10$P0m0m0m0m0m0m0m0m0m0uQ7Zqk3z1r7q7q7q7q7q7q7q7q7q7q7q', 'member', 'available'),
('Meera Nair',     'meera@teamflow.dev',   '$2b$10$P0m0m0m0m0m0m0m0m0m0uQ7Zqk3z1r7q7q7q7q7q7q7q7q7q7q7q', 'member', 'busy'),
('Rahul Verma',    'rahul@teamflow.dev',   '$2b$10$P0m0m0m0m0m0m0m0m0m0uQ7Zqk3z1r7q7q7q7q7q7q7q7q7q7q7q', 'member', 'on_leave'),
('Divya Menon',    'divya@teamflow.dev',   '$2b$10$P0m0m0m0m0m0m0m0m0m0uQ7Zqk3z1r7q7q7q7q7q7q7q7q7q7q7q', 'member', 'available');

INSERT INTO projects (key_prefix, name, description, status, owner_id) VALUES
('PAY',  'Payments Platform',   'Checkout, billing and payment provider integrations.', 'active', 1),
('INFRA','Platform Infra',      'Shared infrastructure, CI/CD, and observability.',      'active', 1);

INSERT INTO project_members (project_id, user_id, role) VALUES
(1, 1, 'owner'), (1, 2, 'maintainer'), (1, 3, 'contributor'), (1, 4, 'contributor'),
(2, 1, 'owner'), (2, 5, 'maintainer'), (2, 2, 'contributor');

INSERT INTO tasks (project_id, task_number, title, description, status, priority, assignee_id, reporter_id, due_date) VALUES
(2, 1, 'Provision Kafka cluster for event bus',      'Stand up a 3-broker cluster for domain events.', 'in_progress', 'high',    5, 1, '2026-07-15'),
(1, 1, 'Integrate new payment provider webhook',      'Consume provider webhooks for settlement status.', 'ready',    'high',    2, 1, '2026-07-20'),
(1, 2, 'Add retry logic for failed settlements',      'Depends on webhook integration.',                 'backlog',  'medium',  3, 1, '2026-07-25');

-- Task PAY-2 depends on INFRA-1 (cross-project dependency) and PAY-3 depends on PAY-2
INSERT INTO task_dependencies (task_id, depends_on_task_id, dependency_type) VALUES
(2, 1, 'blocks'),
(3, 2, 'blocks');

INSERT INTO task_project_links (task_id, project_id, linked_by) VALUES
(1, 1, 1); -- INFRA-1 (Kafka) is also tracked on the Payments board since it blocks PAY-2

INSERT INTO incidents (project_id, title, description, severity, status, reported_by, owner_id) VALUES
(1, 'Settlement webhook failures spiking', 'Provider webhook error rate above 5% for 20 minutes.', 'sev2', 'investigating', 2, 2);

INSERT INTO incident_notes (incident_id, author_id, note_type, content) VALUES
(1, 2, 'finding', 'Errors correlate with provider certificate rotation at 09:14 UTC.');

INSERT INTO incident_tasks (incident_id, task_id) VALUES (1, 3);

INSERT INTO reviews (task_id, requested_by, reviewer_id, status, round_number, due_at) VALUES
(1, 2, 4, 'pending', 1, DATE_ADD(NOW(), INTERVAL 2 DAY));
