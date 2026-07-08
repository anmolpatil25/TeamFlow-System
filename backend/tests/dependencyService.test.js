/**
 * Unit tests for the pure-logic parts of dependencyService.
 * DB-touching parts (loadBlockingGraph) are exercised indirectly here by
 * mocking the pool; a full integration test suite against a real MySQL
 * instance lives conceptually alongside this (see README "Testing").
 */
jest.mock('../src/config/db', () => ({
  pool: { query: jest.fn() },
}));

const { pool } = require('../src/config/db');
const dependencyService = require('../src/services/dependencyService');

describe('dependencyService.wouldCreateCycle', () => {
  afterEach(() => jest.clearAllMocks());

  test('detects a direct cycle (A depends on B, adding B depends on A)', async () => {
    pool.query.mockResolvedValueOnce([[{ task_id: 1, depends_on_task_id: 2 }]]);
    const result = await dependencyService.wouldCreateCycle(2, 1);
    expect(result).toBe(true);
  });

  test('detects a transitive cycle (A->B->C, adding C->A)', async () => {
    pool.query.mockResolvedValueOnce([[
      { task_id: 1, depends_on_task_id: 2 },
      { task_id: 2, depends_on_task_id: 3 },
    ]]);
    const result = await dependencyService.wouldCreateCycle(3, 1);
    expect(result).toBe(true);
  });

  test('allows a non-cyclic edge', async () => {
    pool.query.mockResolvedValueOnce([[{ task_id: 1, depends_on_task_id: 2 }]]);
    const result = await dependencyService.wouldCreateCycle(3, 4);
    expect(result).toBe(false);
  });

  test('rejects a task depending directly on itself', async () => {
    const result = await dependencyService.wouldCreateCycle(5, 5);
    expect(result).toBe(true);
  });
});

describe('dependencyService.getIncompleteBlockers / assertCanStart', () => {
  afterEach(() => jest.clearAllMocks());

  test('assertCanStart throws DependencyConflictError when blockers are incomplete', async () => {
    pool.query.mockResolvedValueOnce([[{ id: 1, title: 'Blocker task', status: 'in_progress', project_id: 1 }]]);
    await expect(dependencyService.assertCanStart(2)).rejects.toThrow(dependencyService.DependencyConflictError);
  });

  test('assertCanStart resolves when there are no incomplete blockers', async () => {
    pool.query.mockResolvedValueOnce([[]]);
    await expect(dependencyService.assertCanStart(2)).resolves.toBeUndefined();
  });
});
