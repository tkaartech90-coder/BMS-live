const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const db = require('./db');
const { app, isStrongPassword } = require('./server');

function createInMemoryPgPool() {
  const users = [];
  const pending = new Map();
  let nextId = 1;

  async function runQuery(sql, params = []) {
    const q = sql.trim().replace(/\s+/g, ' ');

    if (q.startsWith('CREATE TABLE IF NOT EXISTS') || q.startsWith('ALTER TABLE ')) {
      return { rows: [] };
    }
    if (q === 'SELECT 1') {
      return { rows: [{ '?column?': 1 }] };
    }
    if (q.startsWith('INSERT INTO users') && q.includes('ON CONFLICT (username) DO NOTHING')) {
      const [username, name, passwordHash] = params;
      if (!users.find((u) => u.username.toLowerCase() === username.toLowerCase())) {
        users.push({
          id: nextId++,
          username,
          email: null,
          name,
          mobile: null,
          password_hash: passwordHash,
          verified: true,
          created_at: new Date().toISOString(),
        });
      }
      return { rows: [] };
    }
    if (q.startsWith('SELECT id, username, email, name, mobile, password_hash, verified, created_at FROM users')) {
      const id = params[0];
      const found = users.find(
        (u) =>
          (u.username && u.username.toLowerCase() === id) ||
          (u.email && u.email.toLowerCase() === id)
      );
      return { rows: found ? [found] : [] };
    }
    if (q.startsWith('SELECT id, username, email FROM users')) {
      const email = params[0];
      const found = users.find(
        (u) =>
          (u.email && u.email.toLowerCase() === email) ||
          (u.username && u.username.toLowerCase() === email)
      );
      return { rows: found ? [found] : [] };
    }
    if (q.startsWith('INSERT INTO pending_verifications')) {
      const [token, name, mobile, email] = params;
      pending.set(token, {
        token,
        name,
        mobile,
        email,
        used: false,
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      });
      return { rows: [] };
    }
    if (q.startsWith('SELECT token, name, mobile, email, used, created_at, expires_at FROM pending_verifications')) {
      const rec = pending.get(params[0]);
      return { rows: rec ? [rec] : [] };
    }
    if (q.startsWith('SELECT token, name, mobile, email, used, expires_at FROM pending_verifications')) {
      const rec = pending.get(params[0]);
      return { rows: rec ? [rec] : [] };
    }
    if (q.startsWith('SELECT id FROM users WHERE LOWER(username)')) {
      const email = params[0];
      const found = users.find(
        (u) =>
          (u.username && u.username.toLowerCase() === email) ||
          (u.email && u.email.toLowerCase() === email)
      );
      return { rows: found ? [{ id: found.id }] : [] };
    }
    if (q.startsWith('INSERT INTO users (username, email, name, mobile, password_hash, verified)')) {
      const [email, name, mobile, passwordHash] = params;
      const row = {
        id: nextId++,
        username: email,
        email,
        name,
        mobile,
        password_hash: passwordHash,
        verified: true,
        created_at: new Date().toISOString(),
      };
      users.push(row);
      return { rows: [row] };
    }
    if (q.startsWith('UPDATE pending_verifications SET used = TRUE')) {
      const rec = pending.get(params[0]);
      if (rec) {
        rec.used = true;
      }
      return { rows: [] };
    }
    if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') {
      return { rows: [] };
    }
    throw new Error('Unhandled mock SQL: ' + q);
  }

  return {
    query: runQuery,
    connect: async () => ({
      query: runQuery,
      release: () => {},
    }),
  };
}

async function startTestServer() {
  const mockPool = createInMemoryPgPool();
  await db.initDb(mockPool);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

test('password strength validation enforces all rules', () => {
  assert.equal(isStrongPassword('Strong@123'), true);
  assert.equal(isStrongPassword('weak'), false);
  assert.equal(isStrongPassword('alllower@123'), false);
  assert.equal(isStrongPassword('ALLUPPER@123'), false);
  assert.equal(isStrongPassword('NoNumber@abc'), false);
  assert.equal(isStrongPassword('NoSpecial123'), false);
});

test('buildSslOption handles local and hosted connection strings', () => {
  assert.equal(db.buildSslOption('postgres://postgres:pw@localhost:5432/bms'), false);
  assert.equal(db.buildSslOption('postgres://postgres:pw@127.0.0.1:5432/bms'), false);
  assert.deepEqual(
    db.buildSslOption('postgresql://user:pw@roundhouse.proxy.rlwy.net:12345/railway'),
    { rejectUnauthorized: false }
  );
});

test('env.js exposes only public Supabase config and never DATABASE_URL', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const prevDb = process.env.DATABASE_URL;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';
  process.env.DATABASE_URL = 'postgresql://secret:password@localhost:5432/bms';

  const { server, baseUrl } = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/env.js`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/javascript/);
    const body = await res.text();
    assert.match(body, /https:\/\/example\.supabase\.co/);
    assert.match(body, /sb_publishable_test_key/);
    assert.equal(body.includes('secret:password'), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    process.env.SUPABASE_URL = prevUrl;
    process.env.SUPABASE_PUBLISHABLE_KEY = prevKey;
    process.env.DATABASE_URL = prevDb;
  }
});

test('full verified registration and login flow persists user credentials', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthData = await healthRes.json();
    assert.equal(healthData.ok, true);

    // 2. Demo user login works
    const demoLogin = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'saravana12', password: '1234' }),
    });
    assert.equal(demoLogin.status, 200);
    const demoData = await demoLogin.json();
    assert.equal(demoData.success, true);

    // 3. Start registration
    const startRes = await fetch(`${baseUrl}/api/register/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Alice Tester',
        mobile: '9876543210',
        email: 'Alice@Example.com',
      }),
    });
    assert.equal(startRes.status, 201);
    const startData = await startRes.json();
    assert.equal(startData.success, true);
    assert.ok(startData.token);

    // 4. Verify token
    const verifyRes = await fetch(`${baseUrl}/api/register/verify/${encodeURIComponent(startData.token)}`);
    assert.equal(verifyRes.status, 200);
    const verifyData = await verifyRes.json();
    assert.equal(verifyData.success, true);
    assert.equal(verifyData.email, 'alice@example.com');

    // 5. Complete registration with strong password
    const regRes = await fetch(`${baseUrl}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: startData.token, password: 'MyPassword@1' }),
    });
    assert.equal(regRes.status, 201);
    const regData = await regRes.json();
    assert.equal(regData.success, true);
    assert.equal(regData.user.email, 'alice@example.com');

    // 6. Token cannot be reused
    const reuseRes = await fetch(`${baseUrl}/api/register/verify/${encodeURIComponent(startData.token)}`);
    assert.equal(reuseRes.status, 410);

    // 7. Duplicate registration with same email is rejected
    const dupRes = await fetch(`${baseUrl}/api/register/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Alice Tester',
        mobile: '9876543210',
        email: 'alice@example.com',
      }),
    });
    assert.equal(dupRes.status, 409);

    // 8. User can log in with stored credentials (case-insensitive email)
    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ALICE@example.com', password: 'MyPassword@1' }),
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    assert.equal(loginData.success, true);
    assert.equal(loginData.user.email, 'alice@example.com');

    // 9. Wrong password fails
    const badLogin = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice@example.com', password: 'WrongPassword@1' }),
    });
    assert.equal(badLogin.status, 401);

    // 10. Newly registered password is stored without hashing
    const aliceRow = await db.findUserByLogin('alice@example.com');
    assert.equal(aliceRow.password_hash, 'MyPassword@1');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
