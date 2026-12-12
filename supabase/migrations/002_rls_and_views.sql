-- ============================================================================
-- FLUX — Politiques RLS (Row Level Security) & Vues analytiques Supabase (002)
-- ============================================================================

-- Activer RLS sur toutes les tables (le serveur backend utilise SERVICE_ROLE_KEY)
ALTER TABLE public.config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.txs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mining_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ip_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warnings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feexpay_webhooks ENABLE ROW LEVEL SECURITY;

-- Vue des appareils partagés par 2 comptes ou plus (surveillance multi-comptes)
CREATE OR REPLACE VIEW public.v_multi_account_devices AS
SELECT
  ud.device_id,
  MAX(ud.device_name) AS device_name,
  MAX(ud.last_ip) AS last_ip,
  COUNT(DISTINCT ud.email) AS accounts_count,
  ARRAY_AGG(DISTINCT u.email) AS emails,
  ARRAY_AGG(DISTINCT u.name) AS names,
  MAX(ud.last_seen) AS last_seen
FROM public.user_devices ud
JOIN public.users u ON u.email = ud.email
GROUP BY ud.device_id
HAVING COUNT(DISTINCT ud.email) >= 2;

-- Vue de trésorerie en temps réel (incluant frais FeexPay)
CREATE OR REPLACE VIEW public.v_treasury_summary AS
SELECT
  COUNT(*) FILTER (WHERE activated) AS activated_accounts,
  COUNT(*) AS total_accounts,
  COALESCE((SELECT SUM(feexpay_fee_fca) FROM public.payment_orders WHERE status = 'paid'), 0) AS payin_feexpay_fees_fca,
  COALESCE((SELECT SUM(net_fca) FROM public.withdrawals WHERE status = 'paid'), 0) AS total_paid_fca,
  COALESCE((SELECT SUM(gateway_fee_fca) FROM public.withdrawals WHERE status = 'paid'), 0) AS payout_feexpay_fees_fca,
  COALESCE((SELECT SUM(net_fca) FROM public.withdrawals WHERE status IN ('pending','approved','processing')), 0) AS pending_withdraw_fca
FROM public.users;
