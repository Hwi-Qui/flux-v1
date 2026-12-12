-- ============================================================================
-- FLUX — Migration 003 : Table OTP de réinitialisation & RLS
-- À exécuter si vous avez déjà appliqué 001_init.sql et 002_rls_and_views.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.password_resets (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES public.users(email) ON DELETE CASCADE,
  otp_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pwd_resets_email ON public.password_resets(email, created_at);

ALTER TABLE public.password_resets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.password_resets FROM anon, authenticated;
