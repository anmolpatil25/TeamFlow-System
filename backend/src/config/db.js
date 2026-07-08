const mysql = require('mysql2/promise');
const fs = require('fs');
require('dotenv').config();

/**
 * Conditional SSL handling.
 *
 * Local MySQL (dev/CI) usually has no TLS configured, so forcing `ssl: {}`
 * makes the connection fail outright. Managed providers (Aiven, PlanetScale,
 * RDS-with-enforced-TLS) reject *plaintext* connections instead. Rather than
 * hardcoding one behaviour, we branch on DB_SSL so the same codebase targets
 * either environment without a code change -- only an env var change.
 */
function buildSslConfig() {
  if (process.env.DB_SSL !== 'true') {
    return undefined;
  }

  if (process.env.DB_SSL_CA_PATH) {
    return {
      ca: fs.readFileSync(process.env.DB_SSL_CA_PATH).toString(),
      rejectUnauthorized: true,
    };
  }

  // Aiven MySQL works with this relaxed mode when no CA file is supplied;
  // for production compliance workloads, always prefer supplying DB_SSL_CA_PATH
  // and rejectUnauthorized: true instead.
  return { rejectUnauthorized: false };
}

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl: buildSslConfig(),
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  dateStrings: true,
});

module.exports = { pool };
