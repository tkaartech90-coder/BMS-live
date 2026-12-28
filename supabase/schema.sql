-- Tkaar BMS — Supabase PostgreSQL Schema
-- Run this in Supabase SQL Editor if setting up a fresh database manually.
-- (The backend in backend/db.js also applies the core tables automatically on startup.)

-- 1. Users table
CREATE TABLE IF NOT EXISTS public.users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(255) UNIQUE NOT NULL,
  email VARCHAR(255) UNIQUE,
  name VARCHAR(255),
  mobile VARCHAR(20),
  password TEXT NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_lower_username ON public.users (LOWER(username));
CREATE INDEX IF NOT EXISTS idx_users_lower_email ON public.users (LOWER(email));

-- 2. Pending email verifications table (EmailJS signup flow)
CREATE TABLE IF NOT EXISTS public.pending_verifications (
  token VARCHAR(255) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  mobile VARCHAR(20) NOT NULL,
  email VARCHAR(255) NOT NULL,
  used BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours')
);

CREATE INDEX IF NOT EXISTS idx_pending_verifications_expires_at
  ON public.pending_verifications (expires_at);

-- 3. Enable Row Level Security (blocks public sb_publishable_... Data API access
--    while the backend postgres role via DATABASE_URL retains full access)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pending_verifications ENABLE ROW LEVEL SECURITY;

-- 4. Seed demo account (safe to re-run)
INSERT INTO public.users (username, name, password, verified)
VALUES ('saravana12', 'Demo User', '1234', TRUE)
ON CONFLICT (username) DO NOTHING;
