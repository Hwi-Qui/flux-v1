-- ============================================================================
-- FLUX — Schéma PostgreSQL complet pour Supabase (Migration 001)
-- Compatible avec le backend Node.js et les vues / RLS Supabase.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Configuration économique & sécurité centralisée
CREATE TABLE IF NOT EXISTS public.config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.config (key, value) VALUES
  ('activation_fee', '5000'),
  ('flx_per_fca', '15'),
  ('min_withdraw_flx', '45000'),
  ('ref_bonus_flx', '7500'),
  ('k_rate', '0.018'),
  ('avg_rate', '52'),
  ('max_sessions_per_day', '1'),
  ('reserve_pct', '0.35'),
  ('growth_pct', '0.20'),
  ('margin_pct', '0.45'),
  ('feexpay_payin_fee_pct', '1.5'),
  ('feexpay_momo_payout_pct', '1.5'),
  ('feexpay_card_uemoa_pct', '3.5'),
  ('feexpay_card_intl_pct', '3.9'),
  ('feexpay_fee_bearer', 'user'),
  ('block_multi_account_device', '0'),
  ('max_accounts_per_device', '1'),
  ('maintenance_mode', '0'),
  ('admin_email', 'admin@flux.app')
ON CONFLICT (key) DO NOTHING;

-- 2. Utilisateurs
CREATE TABLE IF NOT EXISTS public.users (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  phone_norm TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  avatar TEXT,
  activated BOOLEAN NOT NULL DEFAULT FALSE,
  activated_at BIGINT,
  ref_code TEXT NOT NULL UNIQUE,
  referred_by TEXT REFERENCES public.users(ref_code) ON UPDATE CASCADE ON DELETE SET NULL,
  avail_flx DOUBLE PRECISION NOT NULL DEFAULT 0,
  pending_flx DOUBLE PRECISION NOT NULL DEFAULT 0,
  total_mined DOUBLE PRECISION NOT NULL DEFAULT 0,
  mining_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_mining_day TEXT,
  banned BOOLEAN NOT NULL DEFAULT FALSE,
  ban_reason TEXT,
  banned_at BIGINT,
  warn_count INTEGER NOT NULL DEFAULT 0,
  last_ip TEXT,
  last_device_id TEXT,
  last_device_name TEXT,
  created_at BIGINT NOT NULL
);

-- 3. Sessions JWT / Tokens API
CREATE TABLE IF NOT EXISTS public.sessions (
  token TEXT PRIMARY KEY,
  email TEXT REFERENCES public.users(email) ON DELETE CASCADE,
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  device TEXT,
  device_id TEXT,
  ip TEXT,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);

-- 4. Demandes de retrait (Validation Admin 24h–48h + Payout FeexPay)
CREATE TABLE IF NOT EXISTS public.withdrawals (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES public.users(email) ON DELETE CASCADE,
  amount_flx DOUBLE PRECISION NOT NULL,
  fee_flx DOUBLE PRECISION NOT NULL,
  flux_fee_flx DOUBLE PRECISION NOT NULL DEFAULT 0,
  gateway_fee_flx DOUBLE PRECISION NOT NULL DEFAULT 0,
  gateway_fee_fca DOUBLE PRECISION NOT NULL DEFAULT 0,
  gateway_fee_pct DOUBLE PRECISION NOT NULL DEFAULT 1.5,
  net_flx DOUBLE PRECISION NOT NULL,
  amount_fca DOUBLE PRECISION NOT NULL,
  net_fca DOUBLE PRECISION NOT NULL,
  provider TEXT NOT NULL,
  phone TEXT NOT NULL,
  card_zone TEXT,
  recipient_meta TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','processing','paid','refused','cancelled')),
  admin_note TEXT,
  processed_by TEXT,
  feexpay_ref TEXT,
  feexpay_status TEXT,
  payout_response JSONB,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

-- 5. Commandes de paiement (Activations & Dépôts via FeexPay ou validation manuelle)
CREATE TABLE IF NOT EXISTS public.payment_orders (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES public.users(email) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('activation','deposit')),
  provider TEXT NOT NULL,
  phone TEXT,
  amount_fca DOUBLE PRECISION NOT NULL,
  feexpay_fee_fca DOUBLE PRECISION NOT NULL DEFAULT 0,
  net_merchant_fca DOUBLE PRECISION NOT NULL DEFAULT 0,
  flx_credit DOUBLE PRECISION NOT NULL DEFAULT 0,
  external_ref TEXT,
  client_tx_ref TEXT,
  gateway TEXT NOT NULL DEFAULT 'feexpay',
  status TEXT NOT NULL CHECK (status IN ('pending','awaiting_admin','paid','failed','cancelled')),
  raw_response JSONB,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

-- 6. Grand livre des transactions
CREATE TABLE IF NOT EXISTS public.txs (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES public.users(email) ON DELETE CASCADE,
  type TEXT NOT NULL,
  amount_flx DOUBLE PRECISION NOT NULL,
  val_fca DOUBLE PRECISION NOT NULL,
  fca DOUBLE PRECISION,
  status TEXT NOT NULL,
  note TEXT,
  wd_id TEXT REFERENCES public.withdrawals(id) ON DELETE SET NULL,
  settle_at BIGINT,
  created_at BIGINT NOT NULL
);

-- 7. Sessions de minage
CREATE TABLE IF NOT EXISTS public.mining_sessions (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES public.users(email) ON DELETE CASCADE,
  dur_sec INTEGER NOT NULL,
  earned_flx DOUBLE PRECISION NOT NULL,
  avg_rate DOUBLE PRECISION NOT NULL,
  created_at BIGINT NOT NULL
);

-- 8. Notifications utilisateur
CREATE TABLE IF NOT EXISTS public.notifs (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES public.users(email) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at BIGINT NOT NULL
);

-- 9. Journal de sécurité compte
CREATE TABLE IF NOT EXISTS public.security_logs (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL REFERENCES public.users(email) ON DELETE CASCADE,
  event TEXT NOT NULL,
  device TEXT,
  ip TEXT,
  device_id TEXT,
  created_at BIGINT NOT NULL
);

-- 10. Empreintes d'appareils (détection multi-comptes sur 1 appareil)
CREATE TABLE IF NOT EXISTS public.user_devices (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL REFERENCES public.users(email) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  os TEXT,
  browser TEXT,
  screen TEXT,
  user_agent TEXT,
  first_ip TEXT,
  last_ip TEXT,
  first_seen BIGINT NOT NULL,
  last_seen BIGINT NOT NULL,
  UNIQUE (email, device_id)
);

-- 11. Historique complet des IPs et téléphones
CREATE TABLE IF NOT EXISTS public.ip_logs (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL REFERENCES public.users(email) ON DELETE CASCADE,
  ip TEXT NOT NULL,
  device_id TEXT,
  device_name TEXT,
  action TEXT NOT NULL,
  user_agent TEXT,
  created_at BIGINT NOT NULL
);

-- 12. Alertes de sécurité automatiques (multi-comptes appareil / IP suspecte)
CREATE TABLE IF NOT EXISTS public.security_alerts (
  id TEXT PRIMARY KEY,
  alert_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  device_id TEXT,
  ip TEXT,
  emails_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  accounts_count INTEGER NOT NULL DEFAULT 1,
  details TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','warned','banned','dismissed')),
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  resolved_by TEXT
);

-- 13. Avertissements administrateur (affichés à l'utilisateur dans l'app)
CREATE TABLE IF NOT EXISTS public.warnings (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES public.users(email) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  issued_by TEXT NOT NULL DEFAULT 'Admin',
  acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  acknowledged_at BIGINT,
  created_at BIGINT NOT NULL
);

-- 14. Journal d'audit administrateur
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  action TEXT NOT NULL,
  target TEXT,
  details TEXT,
  ip TEXT,
  created_at BIGINT NOT NULL
);

-- 15. Webhooks FeexPay reçus
CREATE TABLE IF NOT EXISTS public.feexpay_webhooks (
  id TEXT PRIMARY KEY,
  delivery_id TEXT,
  event_type TEXT,
  reference TEXT,
  signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
  payload_json JSONB NOT NULL,
  processed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at BIGINT NOT NULL
);

-- 16. Codes OTP de réinitialisation mot de passe
CREATE TABLE IF NOT EXISTS public.password_resets (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES public.users(email) ON DELETE CASCADE,
  otp_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);

-- Index de performance
CREATE INDEX IF NOT EXISTS idx_users_ref_by ON public.users(referred_by);
CREATE INDEX IF NOT EXISTS idx_pwd_resets_email ON public.password_resets(email, created_at);
CREATE INDEX IF NOT EXISTS idx_wd_status_created ON public.withdrawals(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_txs_email_created ON public.txs(email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_devices_device ON public.user_devices(device_id);
CREATE INDEX IF NOT EXISTS idx_ip_logs_ip ON public.ip_logs(ip);
CREATE INDEX IF NOT EXISTS idx_ip_logs_email_ts ON public.ip_logs(email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON public.security_alerts(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_warnings_email_ack ON public.warnings(email, acknowledged);
CREATE INDEX IF NOT EXISTS idx_pay_orders_ext_ref ON public.payment_orders(external_ref);
