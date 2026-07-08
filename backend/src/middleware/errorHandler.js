const { DependencyConflictError, CycleDetectedError } = require('../services/dependencyService');

function errorHandler(err, req, res, next) {
  if (err instanceof DependencyConflictError) {
    return res.status(409).json({
      error: err.message,
      code: 'DEPENDENCY_CONFLICT',
      blockingTasks: err.blockingTasks,
    });
  }
  if (err instanceof CycleDetectedError) {
    return res.status(409).json({ error: err.message, code: 'CYCLE_DETECTED' });
  }
  console.error(err);
  const status = err.status || 500;
  res.status(status).json({ error: err.message || 'Internal server error' });
}

module.exports = { errorHandler };
