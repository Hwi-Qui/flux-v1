'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { DATA_DIR, DEFAULT_CONFIG } = require('../config');

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'flux.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    email TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    phone_norm TEXT NOT NULL UNIQUE,
    pass_hash TEXT NOT NULL,
    avatar TEXT,
    activated INTEGER NOT NULL DEFAULT 0,
    activated_at INTEGER,
    ref_code TEXT NOT NULL UNIQUE,
    referred_by TEXT,
    avail_flx REAL NOT NULL DEFAULT 0,
    pending_flx REAL NOT NULL DEFAULT 0,
    total_mined REAL NOT NULL DEFAULT 0,
    mining_json TEXT NOT NULL,
    settings_json TEXT NOT NULL,
    last_mining_day TEXT,
    banned INTEGER NOT NULL DEFAULT 0,
    ban_reason TEXT,
    banned_at INTEGER,
    warn_count INTEGER NOT NULL DEFAULT 0,
    last_ip TEXT,
    last_device_id TEXT,
    last_device_name TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    email TEXT,
    is_admin INTEGER NOT NULL DEFAULT 0,
    device TEXT,
    device_id TEXT,
    ip TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS txs (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    type TEXT NOT NULL,
    amount_flx REAL NOT NULL,
    val_fca REAL NOT NULL,
    fca REAL,
    status TEXT NOT NULL,
    note TEXT,
    wd_id TEXT,
    settle_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS withdrawals (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    amount_flx REAL NOT NULL,
    fee_flx REAL NOT NULL,
    flux_fee_flx REAL NOT NULL DEFAULT 0,
    gateway_fee_flx REAL NOT NULL DEFAULT 0,
    gateway_fee_fca REAL NOT NULL DEFAULT 0,
    gateway_fee_pct REAL NOT NULL DEFAULT 1.5,
    net_flx REAL NOT NULL,
    amount_fca REAL NOT NULL,
    net_fca REAL NOT NULL,
    provider TEXT NOT NULL,
    phone TEXT NOT NULL,
    card_zone TEXT,
    recipient_meta TEXT,
    status TEXT NOT NULL,
    admin_note TEXT,
    processed_by TEXT,
    feexpay_ref TEXT,
    feexpay_status TEXT,
    payout_response TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS payment_orders (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    kind TEXT NOT NULL, -- 'activation' | 'deposit'
    provider TEXT NOT NULL,
    phone TEXT,
    amount_fca REAL NOT NULL,
    feexpay_fee_fca REAL NOT NULL DEFAULT 0,
    net_merchant_fca REAL NOT NULL DEFAULT 0,
    flx_credit REAL NOT NULL DEFAULT 0,
    external_ref TEXT,
    client_tx_ref TEXT,
    gateway TEXT NOT NULL DEFAULT 'feexpay', -- 'feexpay' | 'manual_momo'
    status TEXT NOT NULL, -- 'pending' | 'awaiting_admin' | 'paid' | 'failed' | 'cancelled'
    raw_response TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS mining_sessions (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    dur_sec INTEGER NOT NULL,
    earned_flx REAL NOT NULL,
    avg_rate REAL NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifs (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    read INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS security_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    event TEXT NOT NULL,
    device TEXT,
    ip TEXT,
    device_id TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    device_id TEXT NOT NULL,
    device_name TEXT NOT NULL,
    os TEXT,
    browser TEXT,
    screen TEXT,
    user_agent TEXT,
    first_ip TEXT,
    last_ip TEXT,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    UNIQUE(email, device_id)
  );

  CREATE TABLE IF NOT EXISTS ip_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    ip TEXT NOT NULL,
    device_id TEXT,
    device_name TEXT,
    action TEXT NOT NULL,
    user_agent TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS security_alerts (
    id TEXT PRIMARY KEY,
    alert_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    device_id TEXT,
    ip TEXT,
    emails_json TEXT NOT NULL,
    accounts_count INTEGER NOT NULL DEFAULT 1,
    details TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open', -- 'open' | 'warned' | 'banned' | 'dismissed'
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    resolved_by TEXT
  );

  CREATE TABLE IF NOT EXISTS warnings (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    reason TEXT NOT NULL,
    issued_by TEXT NOT NULL DEFAULT 'Admin',
    acknowledged INTEGER NOT NULL DEFAULT 0,
    acknowledged_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    target TEXT,
    details TEXT,
    ip TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS feexpay_webhooks (
    id TEXT PRIMARY KEY,
    delivery_id TEXT,
    event_type TEXT,
    reference TEXT,
    signature_valid INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL,
    processed INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS password_resets (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    otp_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    used INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

// Safe migrations for existing data/flux.db
ensureColumn('users', 'banned', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'ban_reason', 'TEXT');
ensureColumn('users', 'banned_at', 'INTEGER');
ensureColumn('users', 'warn_count', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'last_ip', 'TEXT');
ensureColumn('users', 'last_device_id', 'TEXT');
ensureColumn('users', 'last_device_name', 'TEXT');

ensureColumn('sessions', 'device_id', 'TEXT');
ensureColumn('sessions', 'ip', 'TEXT');

ensureColumn('security_logs', 'ip', 'TEXT');
ensureColumn('security_logs', 'device_id', 'TEXT');

ensureColumn('withdrawals', 'flux_fee_flx', 'REAL NOT NULL DEFAULT 0');
ensureColumn('withdrawals', 'gateway_fee_flx', 'REAL NOT NULL DEFAULT 0');
ensureColumn('withdrawals', 'gateway_fee_fca', 'REAL NOT NULL DEFAULT 0');
ensureColumn('withdrawals', 'gateway_fee_pct', 'REAL NOT NULL DEFAULT 1.5');
ensureColumn('withdrawals', 'card_zone', 'TEXT');
ensureColumn('withdrawals', 'recipient_meta', 'TEXT');
ensureColumn('withdrawals', 'feexpay_ref', 'TEXT');
ensureColumn('withdrawals', 'feexpay_status', 'TEXT');
ensureColumn('withdrawals', 'payout_response', 'TEXT');

// Helpful indexes
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_user_devices_device ON user_devices(device_id);
  CREATE INDEX IF NOT EXISTS idx_ip_logs_ip ON ip_logs(ip);
  CREATE INDEX IF NOT EXISTS idx_ip_logs_email ON ip_logs(email);
  CREATE INDEX IF NOT EXISTS idx_alerts_status ON security_alerts(status);
  CREATE INDEX IF NOT EXISTS idx_warnings_email ON warnings(email, acknowledged);
  CREATE INDEX IF NOT EXISTS idx_pay_orders_email ON payment_orders(email, created_at);
  CREATE INDEX IF NOT EXISTS idx_pwd_resets_email ON password_resets(email, created_at);
`);

const insertCfg = db.prepare('INSERT OR IGNORE INTO config (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULT_CONFIG)) insertCfg.run(k, v);

function getConfig() {
  const rows = db.prepare('SELECT key, value FROM config').all();
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return {
    activationFee: Number(map.activation_fee || 5000),
    flxPerFca: Number(map.flx_per_fca || 15),
    minWithdraw: Number(map.min_withdraw_flx || 45000),
    refBonus: Number(map.ref_bonus_flx || 7500),
    kRate: Number(map.k_rate || 0.018),
    avgRate: Number(map.avg_rate || 52),
    maxSessionsPerDay: Number(map.max_sessions_per_day || 1),
    reservePct: Number(map.reserve_pct || 0.35),
    growthPct: Number(map.growth_pct || 0.20),
    marginPct: Number(map.margin_pct || 0.45),
    feexpayPayinFeePct: Number(map.feexpay_payin_fee_pct ?? 1.5),
    feexpayMomoPayoutPct: Number(map.feexpay_momo_payout_pct ?? 1.5),
    feexpayCardUemoaPct: Number(map.feexpay_card_uemoa_pct ?? 3.5),
    feexpayCardIntlPct: Number(map.feexpay_card_intl_pct ?? 3.9),
    feexpayFeeBearer: map.feexpay_fee_bearer || 'user',
    blockMultiAccountDevice: map.block_multi_account_device === '1',
    maxAccountsPerDevice: Number(map.max_accounts_per_device || 1),
    maintenanceMode: map.maintenance_mode === '1',
    adminEmail: (map.admin_email || 'admin@flux.app').trim().toLowerCase(),
    adminPassHash: map.admin_pass_hash
  };
}

function setConfigValues(updates) {
  const upd = db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(updates)) {
    if (v !== undefined && v !== null) upd.run(k, String(v));
  }
}

module.exports = {
  db,
  getConfig,
  setConfigValues
};
