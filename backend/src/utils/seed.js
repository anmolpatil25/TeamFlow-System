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
      const statements = sql.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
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
