const crypto = require('crypto');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '.env') });
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const express = require('express');
const cors = require('cors');
const db = require('./db');

const app = express();
const ROOT_DIR = path.join(__dirname, '..');

app.use(cors());
app.use(express.json());
app.use(express.static(ROOT_DIR));

app.get('/', (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'BMS.html'));
});

app.get('/env.js', (req, res) => {
  const publicEnv = {
    SUPABASE_URL: process.env.SUPABASE_URL || '',
    SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY || '',
  };
  res.set('Content-Type', 'application/javascript; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  res.send('window.__ENV__ = ' + JSON.stringify(publicEnv) + ';');
});

function isStrongPassword(password) {
  if (typeof password !== 'string') {
    return false;
  }
  return (
    password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}

async function ensureDb(req, res, next) {
  if (db.isDbReady()) {
    return next();
  }
  try {
    await db.initDb();
    return next();
  } catch (err) {
    console.error('Database initialization error:', err.message);
    return res.status(503).json({
      success: false,
      message: 'Database is not connected. Please configure DATABASE_URL.',
    });
  }
}

app.get('/api/health', async (req, res) => {
  try {
    if (!db.isDbReady()) {
      await db.initDb();
    }
    await db.checkDbConnection();
    res.json({ ok: true, db: 'connected' });
  } catch (err) {
    res.status(503).json({ ok: false, db: 'disconnected', message: err.message });
  }
});

app.post('/api/register/start', ensureDb, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const mobile = String(req.body.mobile || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();

    if (!name) {
      return res.status(400).json({ success: false, message: 'Name is required' });
    }
    if (!/^\d{10}$/.test(mobile)) {
      return res.status(400).json({ success: false, message: 'Enter a valid 10-digit mobile number' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address' });
    }

    const existing = await db.findUserByEmail(email);
    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists',
      });
    }

    const token = crypto.randomUUID();
    await db.createPendingVerification({ token, name, mobile, email });

    return res.status(201).json({ success: true, token });
  } catch (err) {
    console.error('Error starting registration:', err);
    return res.status(500).json({ success: false, message: 'Server error while starting registration' });
  }
});

app.get('/api/register/verify/:token', ensureDb, async (req, res) => {
  try {
    const token = String(req.params.token || '').trim();
    if (!token) {
      return res.status(400).json({ success: false, message: 'Verification token is required' });
    }

    const record = await db.getPendingVerification(token);
    if (!record) {
      return res.status(404).json({
        success: false,
        message: 'Invalid or expired verification link. Please create an account again.',
      });
    }

    if (record.used) {
      return res.status(410).json({
        success: false,
        alreadyUsed: true,
        message: 'This verification link has already been used. Please login.',
      });
    }

    if (new Date(record.expires_at) < new Date()) {
      return res.status(410).json({
        success: false,
        message: 'Verification link has expired. Please create an account again.',
      });
    }

    return res.json({
      success: true,
      email: record.email,
      name: record.name,
      mobile: record.mobile,
    });
  } catch (err) {
    console.error('Error verifying token:', err);
    return res.status(500).json({ success: false, message: 'Server error while verifying link' });
  }
});

app.post('/api/register', ensureDb, async (req, res) => {
  try {
    const token = String(req.body.token || '').trim();
    const password = String(req.body.password || '');

    if (!token) {
      return res.status(400).json({
        success: false,
        message: 'Email verification is required before setting a password.',
      });
    }

    if (!isStrongPassword(password)) {
      return res.status(400).json({
        success: false,
        message: 'Please meet all strong password requirements',
      });
    }

    const result = await db.completeVerifiedRegistration({ token, password });
    if (!result.success) {
      return res.status(result.status).json({ success: false, message: result.message });
    }

    return res.status(201).json({
      success: true,
      message: 'Account successfully created! Please login.',
      user: result.user,
    });
  } catch (err) {
    console.error('Error completing registration:', err);
    return res.status(500).json({ success: false, message: 'Server error while creating account' });
  }
});

app.post('/api/login', ensureDb, async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');

    if (!username || !password) {
      return res.status(400).json({
        success: false,
        message: 'Username and password are required',
      });
    }

    const user = await db.findUserByLogin(username);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Wrong username or password' });
    }

    const match = await db.verifyPassword(password, user.password_hash);
    if (!match) {
      return res.status(401).json({ success: false, message: 'Wrong username or password' });
    }

    return res.json({
      success: true,
      message: 'Login success',
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.name,
      },
    });
  } catch (err) {
    console.error('Error during login:', err);
    return res.status(500).json({ success: false, message: 'Server error during login' });
  }
});

function makePack(id) {
  const cells = Array.from({ length: 16 }, () =>
    (3.0 + Math.random() * 0.4).toFixed(2)
  );
  const voltage = cells.reduce((a, b) => a + parseFloat(b), 0).toFixed(1);
  return {
    id,
    voltage: voltage + ' V',
    current: (10 + Math.random() * 5).toFixed(1) + ' A',
    temperature: (30 + Math.random() * 5).toFixed(1) + ' °C',
    cells,
  };
}

app.get('/api/packs', (req, res) => {
  const packs = Array.from({ length: 19 }, (_, i) => makePack(i + 1));
  res.json(packs);
});

app.get('/api/pack/:id', (req, res) => {
  res.json(makePack(parseInt(req.params.id, 10)));
});

app.get('/api/master', (req, res) => {
  res.json({
    voltage: '1020 V',
    current: '12.5 A',
    temperature: '32.5 °C',
  });
});

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  db.initDb()
    .then(() => {
      console.log('PostgreSQL connected and schema ready');
    })
    .catch((err) => {
      console.error('PostgreSQL startup warning:', err.message);
    })
    .finally(() => {
      app.listen(PORT, () => {
        console.log('BMS Backend running on port ' + PORT);
      });
    });
}

module.exports = { app, isStrongPassword };
