/**
 * Minimal, dependency-free migration runner.
 *
 * Why not Knex/Sequelize migrations? For a system this size, plain numbered
 * .sql files are easier to review in a PR (a reviewer can read raw DDL) and
 * avoid tying the schema to one ORM's migration DSL. Applied migrations are
 * tracked in a `schema_migrations` table so this script is idempotent and
 * safe to re-run in CI or against a fresh Aiven instance.
 */
const fs = require('fs');
const path = require('path');
require('dotenv').config();
const { pool } = require('../config/db');

async function ensureMigrationsTable(conn) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      filename VARCHAR(255) NOT NULL UNIQUE,
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB;
  `);
}

async function run() {
  const migrationsDir = path.join(__dirname, '..', '..', 'migrations');
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();

  const conn = await pool.getConnection();
  try {
    await ensureMigrationsTable(conn);
    const [appliedRows] = await conn.query('SELECT filename FROM schema_migrations');
    const applied = new Set(appliedRows.map((r) => r.filename));

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`skip  (already applied): ${file}`);
        continue;
      }
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      console.log(`apply: ${file}`);
      // mysql2 supports multiple statements only if enabled; migrations files
      // may contain several CREATE TABLE statements separated by `;`.
      // Strip "-- ..." comments first (including ones trailing right after a
      // statement's semicolon) so they can't accidentally glue two
      // statements together when split.
      const withoutComments = sql
        .split('\n')
        .map((line) => line.replace(/--.*$/, ''))
        .join('\n');
      const statements = withoutComments
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const statement of statements) {
        await conn.query(statement);
      }
      await conn.query('INSERT INTO schema_migrations (filename) VALUES (?)', [file]);
    }
    console.log('Migrations complete.');
  } finally {
    conn.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
