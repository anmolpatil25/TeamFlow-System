const fs = require('fs');
const path = require('path');
require('dotenv').config();
const { pool } = require('../config/db');

async function run() {
  const seedsDir = path.join(__dirname, '..', '..', 'seeds');
  const files = fs.readdirSync(seedsDir).filter((f) => f.endsWith('.sql')).sort();
  const conn = await pool.getConnection();
  try {
    for (const file of files) {
      const sql = fs.readFileSync(path.join(seedsDir, file), 'utf8');
      // Strip full-line and trailing "-- ..." comments before splitting on ";",
      // so a comment sitting right after a statement's semicolon (e.g.
      // "VALUES (1,2,3); -- some note") can't accidentally glue two
      // statements together.
      const withoutComments = sql
        .split('\n')
        .map((line) => line.replace(/--.*$/, ''))
        .join('\n');
      const statements = withoutComments.split(';').map((s) => s.trim()).filter(Boolean);
      console.log(`seeding: ${file}`);
      for (const statement of statements) {
        await conn.query(statement);
      }
    }
    console.log('Seeding complete.');
  } finally {
    conn.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error('Seeding failed:', err);
  process.exit(1);
});
