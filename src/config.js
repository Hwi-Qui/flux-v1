'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');

function loadDotEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

loadDotEnv();

const sha256 = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

module.exports = {
  ROOT,
  DATA_DIR: path.join(ROOT, 'data'),
  PORT: Number(process.env.PORT || 4173),
  HOST: process.env.HOST || '127.0.0.1',
  NODE_ENV: (process.env.NODE_ENV || 'development').toLowerCase(),
  APP_URL: process.env.APP_URL || '',
  CORS_ORIGIN: process.env.CORS_ORIGIN || '*',
  DB_PROVIDER: (process.env.DB_PROVIDER || 'sqlite').toLowerCase(),
  SESSION_TTL_DAYS: Number(process.env.SESSION_TTL_DAYS || 30),
  MAIL: {
    from: process.env.MAIL_FROM || 'FLUX Security <no-reply@flux.app>',
    resendApiKey: process.env.RESEND_API_KEY || '',
    brevoApiKey: process.env.BREVO_API_KEY || '',
    otpWebhookUrl: process.env.OTP_WEBHOOK_URL || '',
    otpWebhookToken: process.env.OTP_WEBHOOK_TOKEN || ''
  },
  SUPABASE: {
    url: (process.env.SUPABASE_URL || '').replace(/\/+$/, ''),
    anonKey: process.env.SUPABASE_ANON_KEY || '',
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  },
  FEEXPAY: {
    env: (process.env.FEEXPAY_ENV || 'sandbox').toLowerCase(),
    apiKey: process.env.FEEXPAY_API_KEY || '',
    shopId: process.env.FEEXPAY_SHOP_ID || '',
    webhookSecret: process.env.FEEXPAY_WEBHOOK_SECRET || '',
    fallbackManual: process.env.FEEXPAY_FALLBACK_MANUAL !== 'false'
  },
  DEFAULT_CONFIG: {
    activation_fee: '5000',
    flx_per_fca: '15',
    min_withdraw_flx: '45000',       // 3 000 F CFA
    ref_bonus_flx: '7500',           // 500 F CFA
    k_rate: '0.018',                 // ~3 370 FLX/h = ~225 F CFA/h
    avg_rate: '52',
    max_sessions_per_day: '1',
    reserve_pct: '0.35',
    growth_pct: '0.20',
    margin_pct: '0.45',
    feexpay_payin_fee_pct: '1.5',    // Tarif officiel FeexPay Mobile Money
    feexpay_momo_payout_pct: '1.5',  // Tarif officiel FeexPay Payout Mobile Money
    feexpay_card_uemoa_pct: '3.5',   // Tarif officiel FeexPay Visa/Mastercard UEMOA
    feexpay_card_intl_pct: '3.9',    // Tarif officiel FeexPay Visa/Mastercard International
    feexpay_fee_bearer: 'user',      // 'user' (déduit du retrait) ou 'operator' (absorbé)
    block_multi_account_device: '0', // 0 = alerte admin + choix avertir/bannir ; 1 = blocage auto > 1 compte
    max_accounts_per_device: '1',    // seuil déclenchement alerte (>= 2 comptes)
    maintenance_mode: '0',
    admin_email: (process.env.ADMIN_DEFAULT_EMAIL || 'admin@flux.app').trim().toLowerCase(),
    admin_pass_hash: sha256(process.env.ADMIN_DEFAULT_PASSWORD || 'FLUX-ADMIN-2026')
  }
};
