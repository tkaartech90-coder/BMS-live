const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const DEMO_USERNAME = 'saravana12';
const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || '1234';

function buildSslOption(connectionString) {
  if (process.env.DATABASE_SSL === 'false') {
    return false;
  }
  if (process.env.DATABASE_SSL === 'true') {
    return { rejectUnauthorized: false };
  }
  if (!connectionString) {
    return false;
  }
  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1');
  return isLocal ? false : { rejectUnauthorized: false };
}

function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) {
    return null;
  }
  return new Pool({
    connectionString,
    ssl: buildSslOption(connectionString),
    max: 5,
    idleTimeoutMillis: 10000,
  });
}

let pool = createPool();
let dbReady = false;

/**
 * Initialize PostgreSQL schema and seed the demo account if missing.
 */
async function initDb(customPool) {
  if (customPool) {
    pool = customPool;
  } else if (!pool && process.env.DATABASE_URL) {
    pool = createPool(process.env.DATABASE_URL);
  }

  if (!pool) {
    dbReady = false;
    throw new Error('DATABASE_URL is not set. Add a PostgreSQL DATABASE_URL environment variable.');
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username VARCHAR(255) UNIQUE NOT NULL,
      email VARCHAR(255) UNIQUE,
      name VARCHAR(255),
      mobile VARCHAR(20),
      password TEXT NOT NULL,
      verified BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'password_hash'
      ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'password'
      ) THEN
        ALTER TABLE users RENAME COLUMN password_hash TO password;
      END IF;
    END $$;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pending_verifications (
      token VARCHAR(255) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      mobile VARCHAR(20) NOT NULL,
      email VARCHAR(255) NOT NULL,
      used BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours')
    );
  `);

  // Lock down public Data API access (sb_publishable_...) while backend postgres role retains access
  await pool.query(`ALTER TABLE users ENABLE ROW LEVEL SECURITY;`);
  await pool.query(`ALTER TABLE pending_verifications ENABLE ROW LEVEL SECURITY;`);

  await pool.query(
    `INSERT INTO users (username, name, password, verified)
     VALUES ($1, $2, $3, TRUE)
     ON CONFLICT (username) DO NOTHING;`,
    [DEMO_USERNAME, 'Demo User', DEMO_PASSWORD]
  );

  dbReady = true;
}

function getPool() {
  return pool;
}

function isDbReady() {
  return dbReady && Boolean(pool);
}

async function checkDbConnection() {
  if (!pool) {
    return false;
  }
  await pool.query('SELECT 1');
  return true;
}

async function findUserByLogin(identifier) {
  const normalized = String(identifier || '').trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  const { rows } = await pool.query(
    `SELECT id, username, email, name, mobile, password, verified, created_at
     FROM users
     WHERE LOWER(username) = $1 OR LOWER(email) = $1
     LIMIT 1;`,
    [normalized]
  );
  return rows[0] || null;
}

async function findUserByEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  const { rows } = await pool.query(
    `SELECT id, username, email
     FROM users
     WHERE LOWER(email) = $1 OR LOWER(username) = $1
     LIMIT 1;`,
    [normalized]
  );
  return rows[0] || null;
}

async function createPendingVerification({ token, name, mobile, email }) {
  const normalizedEmail = String(email).trim().toLowerCase();
  await pool.query(
    `INSERT INTO pending_verifications (token, name, mobile, email)
     VALUES ($1, $2, $3, $4);`,
    [token, name.trim(), mobile.trim(), normalizedEmail]
  );
}

async function getPendingVerification(token) {
  const { rows } = await pool.query(
    `SELECT token, name, mobile, email, used, created_at, expires_at
     FROM pending_verifications
     WHERE token = $1
     LIMIT 1;`,
    [token]
  );
  return rows[0] || null;
}

/**
 * Atomically mark a verification token as used and create the user account.
 */
async function completeVerifiedRegistration({ token, password }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `SELECT token, name, mobile, email, used, expires_at
       FROM pending_verifications
       WHERE token = $1
       FOR UPDATE;`,
      [token]
    );

    const record = rows[0];
    if (!record) {
      await client.query('ROLLBACK');
      return { status: 404, success: false, message: 'Invalid or expired verification link. Please create an account again.' };
    }

    if (record.used) {
      await client.query('ROLLBACK');
      return { status: 410, success: false, message: 'This verification link has already been used. Please login.' };
    }

    if (new Date(record.expires_at) < new Date()) {
      await client.query('ROLLBACK');
      return { status: 410, success: false, message: 'Verification link has expired. Please create an account again.' };
    }

    const email = record.email.trim().toLowerCase();
    const existing = await client.query(
      `SELECT id FROM users WHERE LOWER(username) = $1 OR LOWER(email) = $1 LIMIT 1;`,
      [email]
    );
    if (existing.rows.length > 0) {
      await client.query('ROLLBACK');
      return { status: 409, success: false, message: 'An account with this email already exists. Please login.' };
    }

    const inserted = await client.query(
      `INSERT INTO users (username, email, name, mobile, password, verified)
       VALUES ($1, $1, $2, $3, $4, TRUE)
       RETURNING id, username, email, name, mobile, verified, created_at;`,
      [email, record.name, record.mobile, password]
    );

    await client.query(
      `UPDATE pending_verifications SET used = TRUE WHERE token = $1;`,
      [token]
    );

    await client.query('COMMIT');
    return { status: 201, success: true, user: inserted.rows[0] };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function verifyPassword(plainPassword, storedPassword) {
  if (typeof storedPassword !== 'string') {
    return false;
  }
  if (/^\$2[aby]\$/.test(storedPassword)) {
    return bcrypt.compare(plainPassword, storedPassword);
  }
  return plainPassword === storedPassword;
}

module.exports = {
  buildSslOption,
  createPool,
  initDb,
  getPool,
  isDbReady,
  checkDbConnection,
  findUserByLogin,
  findUserByEmail,
  createPendingVerification,
  getPendingVerification,
  completeVerifiedRegistration,
  verifyPassword,
};
