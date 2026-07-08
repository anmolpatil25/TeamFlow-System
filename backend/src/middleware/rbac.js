const { pool } = require('../config/db');

/**
 * Permission model (see docs/business-rules.md, "User Permissions"):
 *
 *   system_admin       - full access to everything, all projects (platform-level)
 *   project owner      - manage membership, settings, archive project, all
 *                         maintainer permissions
 *   project maintainer - create/edit/delete tasks, manage dependencies,
 *                         assign reviewers, close incidents
 *   project contributor- create tasks, edit/transition tasks assigned to
 *                         them, comment, request review on their own tasks
 *   project viewer     - read-only
 *
 * Roles are *per project* (project_members.role), not global, because a
 * senior engineer who owns "Payments" may be a plain contributor on
 * "Platform Infra" they occasionally help out on. A single global role
 * enum would either over-grant or force a project-owner to be re-added
 * with reduced rights everywhere else.
 */
const ROLE_RANK = { viewer: 0, contributor: 1, maintainer: 2, owner: 3 };

async function getProjectRole(userId, projectId) {
  const [[row]] = await pool.query(
    'SELECT role FROM project_members WHERE user_id = ? AND project_id = ?',
    [userId, projectId]
  );
  return row ? row.role : null;
}

/** Express middleware factory: requires at least `minRole` on req.params.projectId (or resolved via resolveProjectId). */
function requireProjectRole(minRole, resolveProjectId = (req) => req.params.projectId) {
  return async (req, res, next) => {
    if (req.user.platformRole === 'system_admin') return next();

    const projectId = await resolveProjectId(req);
    if (!projectId) return res.status(400).json({ error: 'Could not resolve project for permission check' });

    const role = await getProjectRole(req.user.id, projectId);
    if (!role || ROLE_RANK[role] < ROLE_RANK[minRole]) {
      return res.status(403).json({ error: `Requires project role >= '${minRole}'` });
    }
    req.projectRole = role;
    next();
  };
}

module.exports = { requireProjectRole, getProjectRole, ROLE_RANK };
