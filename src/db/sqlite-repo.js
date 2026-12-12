'use strict';

const { db, getConfig: sqliteGetConfig, setConfigValues: sqliteSetConfigValues } = require('./sqlite');

const r4 = (n) => Math.round(Number(n || 0) * 1e4) / 1e4;
const parseJson = (v, fallback = {}) => {
  if (v === null || v === undefined || v === '') return fallback;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return fallback; }
};

function normUser(u) {
  if (!u) return null;
  return {
    ...u,
    activated: Boolean(u.activated),
    banned: Boolean(u.banned),
    mining_json: parseJson(u.mining_json, {}),
    settings_json: parseJson(u.settings_json, {})
  };
}

module.exports = {
  provider: 'sqlite',

  async getConfig() {
    return sqliteGetConfig();
  },

  async setConfigValues(updates) {
    sqliteSetConfigValues(updates);
  },

  // ---------- Users ----------
  async getUserByEmail(email) {
    return normUser(db.prepare('SELECT * FROM users WHERE email = ?').get(email));
  },

  async getUserByRefCode(refCode) {
    return normUser(db.prepare('SELECT * FROM users WHERE ref_code = ?').get(refCode));
  },

  async getUserByEmailOrPhone(id, phoneNorm) {
    return normUser(db.prepare('SELECT * FROM users WHERE email = ? OR phone_norm = ?').get(id, phoneNorm));
  },

  async getUserByPhoneNorm(phoneNorm, excludeEmail = null) {
    const row = excludeEmail
      ? db.prepare('SELECT email FROM users WHERE phone_norm = ? AND email != ?').get(phoneNorm, excludeEmail)
      : db.prepare('SELECT email FROM users WHERE phone_norm = ?').get(phoneNorm);
    return row || null;
  },

  async createUser(u) {
    db.prepare(`
      INSERT INTO users (email, name, phone, phone_norm, pass_hash, avatar, activated, ref_code, referred_by, avail_flx, pending_flx, total_mined, mining_json, settings_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      u.email, u.name, u.phone, u.phone_norm, u.pass_hash, u.avatar || null,
      u.activated ? 1 : 0, u.ref_code, u.referred_by || null,
      u.avail_flx || 0, u.pending_flx || 0, u.total_mined || 0,
      JSON.stringify(u.mining_json || {}), JSON.stringify(u.settings_json || {}), u.created_at
    );
  },

  async updateUser(email, patch) {
    const fields = [];
    const vals = [];
    for (const [k, v] of Object.entries(patch)) {
      fields.push(`${k} = ?`);
      if (k === 'activated' || k === 'banned') vals.push(v ? 1 : 0);
      else if (k === 'mining_json' || k === 'settings_json') vals.push(typeof v === 'string' ? v : JSON.stringify(v));
      else vals.push(v);
    }
    if (!fields.length) return;
    vals.push(email);
    db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE email = ?`).run(...vals);
  },

  async adjustUserBalance(email, { availDelta = 0, pendingDelta = 0, minedDelta = 0 } = {}) {
    db.prepare(`
      UPDATE users SET
        avail_flx = MAX(0, ROUND(avail_flx + ?, 4)),
        pending_flx = MAX(0, ROUND(pending_flx + ?, 4)),
        total_mined = MAX(0, ROUND(total_mined + ?, 4))
      WHERE email = ?
    `).run(availDelta, pendingDelta, minedDelta, email);
  },

  async incrementUserWarnCount(email) {
    db.prepare('UPDATE users SET warn_count = warn_count + 1 WHERE email = ?').run(email);
  },

  async getInvitedByRefCode(refCode) {
    return db.prepare('SELECT name, email, created_at AS ts, activated AS active FROM users WHERE referred_by = ? ORDER BY created_at DESC')
      .all(refCode)
      .map(r => ({ name: r.name.split(' ')[0], email: r.email, ts: r.ts, active: !!r.active }));
  },

  async countActiveInvited(refCode) {
    return db.prepare('SELECT COUNT(*) AS c FROM users WHERE referred_by = ? AND activated = 1').get(refCode).c;
  },

  async countActivatedUsers() {
    return db.prepare('SELECT COUNT(*) AS c FROM users WHERE activated = 1').get().c;
  },

  // ---------- Sessions ----------
  async createSession(s) {
    db.prepare('INSERT INTO sessions (token, email, is_admin, device, device_id, ip, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(s.token, s.email || null, s.is_admin ? 1 : 0, s.device, s.device_id || null, s.ip || null, s.created_at, s.expires_at);
  },

  async getValidSession(token, now) {
    const s = db.prepare('SELECT * FROM sessions WHERE token = ? AND expires_at > ?').get(token, now);
    return s ? { ...s, is_admin: Boolean(s.is_admin) } : null;
  },

  async deleteSession(token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  },

  async deleteUserSessions(email) {
    db.prepare('DELETE FROM sessions WHERE email = ?').run(email);
  },

  // ---------- Password Resets (OTP) ----------
  async createPasswordReset(r) {
    db.prepare('INSERT INTO password_resets (id, email, otp_hash, attempts, used, expires_at, created_at) VALUES (?, ?, ?, 0, 0, ?, ?)')
      .run(r.id, r.email, r.otp_hash, r.expires_at, r.created_at);
  },

  async getLatestPasswordReset(email) {
    const r = db.prepare('SELECT * FROM password_resets WHERE email = ? ORDER BY created_at DESC LIMIT 1').get(email);
    return r ? { ...r, used: Boolean(r.used) } : null;
  },

  async incrementPasswordResetAttempts(id) {
    db.prepare('UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?').run(id);
  },

  async markPasswordResetUsed(id) {
    db.prepare('UPDATE password_resets SET used = 1 WHERE id = ?').run(id);
  },

  // ---------- Transactions ----------
  async createTx(tx) {
    db.prepare('INSERT INTO txs (id, email, type, amount_flx, val_fca, fca, status, note, wd_id, settle_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(tx.id, tx.email, tx.type, tx.amount_flx, tx.val_fca, tx.fca ?? null, tx.status, tx.note || null, tx.wd_id || null, tx.settle_at ?? null, tx.created_at);
  },

  async getTxsByEmail(email, limit = 120) {
    return db.prepare('SELECT id, created_at AS ts, type, amount_flx AS amount, val_fca AS valFCA, fca, status, note, wd_id AS wd, settle_at AS settleAt FROM txs WHERE email = ? ORDER BY created_at DESC LIMIT ?').all(email, limit);
  },

  async settleDuePendingTxs(email, now) {
    const due = db.prepare("SELECT id, amount_flx FROM txs WHERE email = ? AND status = 'reglement' AND settle_at IS NOT NULL AND settle_at <= ?").all(email, now);
    if (!due.length) return;
    let total = 0;
    const updTx = db.prepare("UPDATE txs SET status = 'complété' WHERE id = ?");
    for (const tx of due) {
      updTx.run(tx.id);
      total += tx.amount_flx;
    }
    db.prepare('UPDATE users SET pending_flx = MAX(0, ROUND(pending_flx - ?, 4)), avail_flx = ROUND(avail_flx + ?, 4) WHERE email = ?').run(total, total, email);
  },

  async updateTxStatusByWdId(wdId, status) {
    db.prepare('UPDATE txs SET status = ? WHERE wd_id = ?').run(status, wdId);
  },

  // ---------- Withdrawals ----------
  async createWithdrawal(w) {
    db.prepare(`
      INSERT INTO withdrawals (
        id, email, amount_flx, fee_flx, flux_fee_flx, gateway_fee_flx, gateway_fee_fca, gateway_fee_pct,
        net_flx, amount_fca, net_fca, provider, phone, card_zone, recipient_meta, status, admin_note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      w.id, w.email, w.amount_flx, w.fee_flx, w.flux_fee_flx || 0, w.gateway_fee_flx || 0,
      w.gateway_fee_fca || 0, w.gateway_fee_pct || 1.5, w.net_flx, w.amount_fca, w.net_fca,
      w.provider, w.phone, w.card_zone || null, w.recipient_meta || null, w.status, w.admin_note || null,
      w.created_at, w.updated_at
    );
  },

  async getWithdrawalById(id) {
    return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) || null;
  },

  async getWithdrawalByIdOrFeexRef(idOrEmpty, ref) {
    return db.prepare('SELECT * FROM withdrawals WHERE feexpay_ref = ? OR id = ?').get(ref, idOrEmpty || '') || null;
  },

  async getWithdrawalsByEmail(email, limit = 80) {
    return db.prepare('SELECT id, created_at AS ts, updated_at AS updatedAt, amount_flx AS amount, fee_flx AS fee, flux_fee_flx AS fluxFee, gateway_fee_flx AS gatewayFee, gateway_fee_pct AS gatewayFeePct, gateway_fee_fca AS gatewayFeeFCA, net_flx AS net, amount_fca AS amountFCA, net_fca AS netFCA, provider AS prov, phone, card_zone AS cardZone, status, admin_note AS adminNote, feexpay_ref AS feexpayRef FROM withdrawals WHERE email = ? ORDER BY created_at DESC LIMIT ?').all(email, limit);
  },

  async sumWeekUsedFlx(email, weekStartTs) {
    return db.prepare("SELECT COALESCE(SUM(amount_flx),0) AS s FROM withdrawals WHERE email = ? AND created_at >= ? AND status NOT IN ('refused','cancelled')").get(email, weekStartTs).s;
  },

  async updateWithdrawal(id, patch) {
    const fields = [];
    const vals = [];
    for (const [k, v] of Object.entries(patch)) {
      fields.push(`${k} = ?`);
      if (k === 'payout_response' && v && typeof v === 'object') vals.push(JSON.stringify(v));
      else vals.push(v);
    }
    if (!fields.length) return;
    vals.push(id);
    db.prepare(`UPDATE withdrawals SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
  },

  // ---------- Payment Orders & Webhooks ----------
  async createPaymentOrder(o) {
    db.prepare(`
      INSERT INTO payment_orders (id, email, kind, provider, phone, amount_fca, feexpay_fee_fca, net_merchant_fca, flx_credit, external_ref, client_tx_ref, gateway, status, raw_response, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      o.id, o.email, o.kind, o.provider, o.phone || null, o.amount_fca, o.feexpay_fee_fca || 0,
      o.net_merchant_fca || 0, o.flx_credit || 0, o.external_ref || null, o.client_tx_ref || null,
      o.gateway || 'feexpay', o.status, typeof o.raw_response === 'string' ? o.raw_response : JSON.stringify(o.raw_response || {}),
      o.created_at, o.updated_at
    );
  },

  async getPaymentOrderById(id) {
    return db.prepare('SELECT * FROM payment_orders WHERE id = ?').get(id) || null;
  },

  async getPaymentOrderByIdOrExtRef(idOrEmpty, extRef) {
    return db.prepare('SELECT * FROM payment_orders WHERE external_ref = ? OR id = ?').get(extRef, idOrEmpty || '') || null;
  },

  async getPaymentOrdersByEmail(email, limit = 30) {
    return db.prepare('SELECT id, kind, provider, phone, amount_fca AS amountFCA, feexpay_fee_fca AS feexpayFeeFCA, flx_credit AS flxCredit, external_ref AS externalRef, client_tx_ref AS clientTxRef, gateway, status, created_at AS ts, updated_at AS updatedAt FROM payment_orders WHERE email = ? ORDER BY created_at DESC LIMIT ?').all(email, limit);
  },

  async updatePaymentOrder(id, patch) {
    const fields = [];
    const vals = [];
    for (const [k, v] of Object.entries(patch)) {
      fields.push(`${k} = ?`);
      if (k === 'raw_response' && v && typeof v === 'object') vals.push(JSON.stringify(v));
      else vals.push(v);
    }
    if (!fields.length) return;
    vals.push(id);
    db.prepare(`UPDATE payment_orders SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
  },

  async createWebhookLog(w) {
    db.prepare('INSERT INTO feexpay_webhooks (id, delivery_id, event_type, reference, signature_valid, payload_json, processed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(w.id, w.delivery_id || null, w.event_type, w.reference || '', w.signature_valid ? 1 : 0, typeof w.payload_json === 'string' ? w.payload_json : JSON.stringify(w.payload_json || {}), w.processed ? 1 : 0, w.created_at);
  },

  async markWebhookProcessed(id) {
    db.prepare('UPDATE feexpay_webhooks SET processed = 1 WHERE id = ?').run(id);
  },

  // ---------- Mining Sessions ----------
  async createMiningSession(ms) {
    db.prepare('INSERT INTO mining_sessions (id, email, dur_sec, earned_flx, avg_rate, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(ms.id, ms.email, ms.dur_sec, ms.earned_flx, ms.avg_rate, ms.created_at);
  },

  async getMiningSessionsByEmail(email, limit = 40) {
    return db.prepare('SELECT created_at AS ts, dur_sec AS dur, earned_flx AS earned, avg_rate AS avg FROM mining_sessions WHERE email = ? ORDER BY created_at DESC LIMIT ?').all(email, limit);
  },

  async countMiningSessionsToday(email, todayStartMs) {
    return db.prepare('SELECT COUNT(*) AS c FROM mining_sessions WHERE email = ? AND created_at >= ?').get(email, todayStartMs).c;
  },

  // ---------- Notifications, Logs, Warnings ----------
  async createNotif(n) {
    db.prepare('INSERT INTO notifs (id, email, type, title, body, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
      .run(n.id, n.email, n.type, n.title, n.body, n.created_at);
  },

  async getNotifsByEmail(email, limit = 60) {
    return db.prepare('SELECT id, type, title, body, created_at AS ts, read FROM notifs WHERE email = ? ORDER BY created_at DESC LIMIT ?')
      .all(email, limit).map(n => ({ ...n, read: !!n.read }));
  },

  async markAllNotifsRead(email) {
    db.prepare('UPDATE notifs SET read = 1 WHERE email = ?').run(email);
  },

  async createSecurityLog(s) {
    db.prepare('INSERT INTO security_logs (email, event, device, ip, device_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(s.email, s.event, s.device || 'Web', s.ip || null, s.device_id || null, s.created_at);
  },

  async getSecurityLogsByEmail(email, limit = 40) {
    return db.prepare('SELECT event AS ev, created_at AS ts, device AS dev, ip FROM security_logs WHERE email = ? ORDER BY created_at DESC LIMIT ?').all(email, limit);
  },

  async createWarning(w) {
    db.prepare('INSERT INTO warnings (id, email, reason, issued_by, acknowledged, created_at) VALUES (?, ?, ?, ?, 0, ?)')
      .run(w.id, w.email, w.reason, w.issued_by || 'Admin', w.created_at);
  },

  async getWarningsByEmail(email, limit = 20) {
    return db.prepare('SELECT id, reason, issued_by AS issuedBy, acknowledged, created_at AS ts FROM warnings WHERE email = ? ORDER BY created_at DESC LIMIT ?')
      .all(email, limit).map(w => ({ ...w, acknowledged: !!w.acknowledged }));
  },

  async ackWarning(id, email, now) {
    db.prepare('UPDATE warnings SET acknowledged = 1, acknowledged_at = ? WHERE id = ? AND email = ?').run(now, id, email);
  },

  // ---------- Devices, IPs, Security Alerts, Audits ----------
  async upsertUserDevice(d) {
    const existing = db.prepare('SELECT id FROM user_devices WHERE email = ? AND device_id = ?').get(d.email, d.device_id);
    if (existing) {
      db.prepare('UPDATE user_devices SET device_name = ?, os = ?, browser = ?, screen = ?, user_agent = ?, last_ip = ?, last_seen = ? WHERE id = ?')
        .run(d.device_name, d.os, d.browser, d.screen, d.user_agent, d.last_ip, d.last_seen, existing.id);
    } else {
      db.prepare('INSERT INTO user_devices (email, device_id, device_name, os, browser, screen, user_agent, first_ip, last_ip, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(d.email, d.device_id, d.device_name, d.os, d.browser, d.screen, d.user_agent, d.first_ip, d.last_ip, d.first_seen, d.last_seen);
    }
  },

  async getDistinctEmailsByDeviceId(deviceId) {
    return db.prepare('SELECT DISTINCT email FROM user_devices WHERE device_id = ?').all(deviceId).map(r => r.email);
  },

  async createIpLog(l) {
    db.prepare('INSERT INTO ip_logs (email, ip, device_id, device_name, action, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(l.email, l.ip, l.device_id || null, l.device_name || null, l.action, l.user_agent || null, l.created_at);
  },

  async getDistinctEmailsByIp(ip) {
    return db.prepare('SELECT DISTINCT email FROM ip_logs WHERE ip = ?').all(ip).map(r => r.email);
  },

  async findOpenAlert(alertType, keyVal) {
    if (alertType === 'MULTI_ACCOUNT_DEVICE') {
      return db.prepare("SELECT id, status FROM security_alerts WHERE alert_type = ? AND device_id = ? AND status IN ('open','warned') ORDER BY updated_at DESC LIMIT 1").get(alertType, keyVal) || null;
    }
    return db.prepare("SELECT id, status FROM security_alerts WHERE alert_type = ? AND ip = ? AND status IN ('open','warned') ORDER BY updated_at DESC LIMIT 1").get(alertType, keyVal) || null;
  },

  async createSecurityAlert(a) {
    db.prepare('INSERT INTO security_alerts (id, alert_type, severity, device_id, ip, emails_json, accounts_count, details, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(a.id, a.alert_type, a.severity, a.device_id || null, a.ip || null, JSON.stringify(a.emails_json || []), a.accounts_count, a.details, a.status, a.created_at, a.updated_at);
  },

  async updateSecurityAlert(id, patch) {
    const fields = [];
    const vals = [];
    for (const [k, v] of Object.entries(patch)) {
      fields.push(`${k} = ?`);
      vals.push(k === 'emails_json' && typeof v !== 'string' ? JSON.stringify(v) : v);
    }
    if (!fields.length) return;
    vals.push(id);
    db.prepare(`UPDATE security_alerts SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
  },

  async getSecurityAlertById(id) {
    const a = db.prepare('SELECT * FROM security_alerts WHERE id = ?').get(id);
    if (!a) return null;
    return { ...a, emails: parseJson(a.emails_json, []) };
  },

  async createAuditLog(l) {
    db.prepare('INSERT INTO admin_audit_logs (action, target, details, ip, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(l.action, l.target || null, l.details || null, l.ip || '127.0.0.1', l.created_at);
  },

  // ---------- Admin Aggregations & Exports ----------
  async getTreasuryStats(cfg) {
    const totalUsers = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
    const activatedUsers = db.prepare('SELECT COUNT(*) AS c FROM users WHERE activated = 1').get().c;
    const bannedUsers = db.prepare('SELECT COUNT(*) AS c FROM users WHERE banned = 1').get().c;
    const warnedUsers = db.prepare('SELECT COUNT(*) AS c FROM users WHERE warn_count > 0').get().c;
    const openAlertsCount = db.prepare("SELECT COUNT(*) AS c FROM security_alerts WHERE status = 'open'").get().c;
    const pendingPaymentsCount = db.prepare("SELECT COUNT(*) AS c FROM payment_orders WHERE status IN ('pending','awaiting_admin')").get().c;

    const grossFca = activatedUsers * cfg.activationFee;
    const payinOrdersRow = db.prepare("SELECT COALESCE(SUM(feexpay_fee_fca),0) AS payinFees FROM payment_orders WHERE status = 'paid' AND kind = 'activation'").get();
    const estimatedPayinFees = payinOrdersRow.payinFees > 0 ? Math.round(payinOrdersRow.payinFees) : Math.round(grossFca * cfg.feexpayPayinFeePct / 100);
    const netAfterPayinFca = grossFca - estimatedPayinFees;

    const reserveFca = Math.round(grossFca * cfg.reservePct);
    const growthFca = Math.round(grossFca * cfg.growthPct);
    const marginBaseFca = Math.round(grossFca * cfg.marginPct);

    const paidRow = db.prepare(`
      SELECT
        COALESCE(SUM(net_fca),0) AS netPaid,
        COALESCE(SUM(flux_fee_flx),0) AS fluxFeesFlx,
        COALESCE(SUM(gateway_fee_fca),0) AS gatewayFeesFca,
        COALESCE(SUM(amount_fca - net_fca),0) AS totalWithheldFca
      FROM withdrawals WHERE status = 'paid'
    `).get();
    const pendingRow = db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(net_fca),0) AS netPend FROM withdrawals WHERE status IN ('pending','approved','processing')").get();
    const refEmittedRow = db.prepare("SELECT COALESCE(SUM(val_fca),0) AS refFca FROM txs WHERE type = 'referral'").get();

    const paidFca = Math.round(paidRow.netPaid);
    const fluxFeesKeptFca = Math.round((paidRow.fluxFeesFlx || 0) / cfg.flxPerFca) || Math.round((paidRow.totalWithheldFca || 0) - (paidRow.gatewayFeesFca || 0));
    const payoutFeexpayFca = Math.round(paidRow.gatewayFeesFca || 0);
    const reserveRemainingFca = reserveFca - paidFca;
    const totalFeexpayCostFca = estimatedPayinFees + payoutFeexpayFca;
    const netOperatorProfitFca = marginBaseFca + fluxFeesKeptFca - (cfg.feexpayFeeBearer === 'operator' ? totalFeexpayCostFca : estimatedPayinFees);

    return {
      totalUsers, activatedUsers, bannedUsers, warnedUsers, openAlertsCount, pendingPaymentsCount,
      goalAccounts: 1200, goalFca: 1200 * cfg.activationFee, grossFca, estimatedPayinFees,
      netAfterPayinFca, reserveFca, growthFca, marginBaseFca, fluxFeesKeptFca, payoutFeexpayFca,
      totalFeexpayCostFca, netOperatorProfitFca, paidFca,
      pendingWithdrawCount: pendingRow.cnt, pendingWithdrawFca: Math.round(pendingRow.netPend),
      reserveRemainingFca, refEmittedFca: Math.round(refEmittedRow.refFca)
    };
  },

  async getAdminDashboardData() {
    const withdrawals = db.prepare(`
      SELECT w.*, u.name AS user_name, u.ref_code, u.banned AS user_banned, u.last_ip AS user_ip,
        (SELECT COUNT(*) FROM users c WHERE c.referred_by = u.ref_code AND c.activated = 1) AS active_refs
      FROM withdrawals w
      JOIN users u ON u.email = w.email
      ORDER BY CASE WHEN w.status = 'pending' THEN 0 WHEN w.status IN ('approved','processing') THEN 1 ELSE 2 END, w.created_at DESC
    `).all();

    const paymentOrders = db.prepare(`
      SELECT p.*, u.name AS user_name, u.banned AS user_banned, u.last_ip AS user_ip
      FROM payment_orders p
      JOIN users u ON u.email = p.email
      ORDER BY CASE WHEN p.status IN ('awaiting_admin','pending') THEN 0 ELSE 1 END, p.created_at DESC
      LIMIT 120
    `).all();

    const users = db.prepare(`
      SELECT u.email, u.name, u.phone, u.activated, u.activated_at, u.ref_code, u.referred_by,
        u.avail_flx, u.pending_flx, u.total_mined, u.last_mining_day, u.created_at,
        u.banned, u.ban_reason, u.banned_at, u.warn_count, u.last_ip, u.last_device_id, u.last_device_name,
        (SELECT COUNT(*) FROM users c WHERE c.referred_by = u.ref_code) AS invited_count,
        (SELECT COUNT(*) FROM users c WHERE c.referred_by = u.ref_code AND c.activated = 1) AS active_refs,
        (SELECT COUNT(DISTINCT device_id) FROM user_devices ud WHERE ud.email = u.email) AS device_count
      FROM users u
      ORDER BY u.created_at DESC
    `).all().map(u => {
      const devUsers = u.last_device_id
        ? db.prepare('SELECT COUNT(DISTINCT email) AS c FROM user_devices WHERE device_id = ?').get(u.last_device_id).c
        : 1;
      const devices = db.prepare('SELECT device_id, device_name, os, browser, screen, last_ip, last_seen FROM user_devices WHERE email = ? ORDER BY last_seen DESC').all(u.email);
      return { ...u, activated: !!u.activated, banned: !!u.banned, shared_device_accounts: devUsers, devices };
    });

    const securityAlerts = db.prepare("SELECT * FROM security_alerts ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, updated_at DESC LIMIT 80").all()
      .map(a => {
        const emails = parseJson(a.emails_json, []);
        const accounts = emails.map(em => db.prepare('SELECT email, name, phone, activated, banned, warn_count, last_ip, last_device_name, created_at FROM users WHERE email = ?').get(em)).filter(Boolean);
        return { ...a, emails, accounts };
      });

    const devicesAndIps = db.prepare(`
      SELECT l.id, l.email, u.name AS user_name, u.phone AS user_phone, u.banned AS user_banned,
        l.ip, l.device_id, l.device_name, l.action, l.user_agent, l.created_at
      FROM ip_logs l
      JOIN users u ON u.email = l.email
      ORDER BY l.created_at DESC
      LIMIT 150
    `).all();

    const auditLogs = db.prepare('SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT 100').all();
    const feexpayWebhooks = db.prepare('SELECT id, delivery_id, event_type, reference, signature_valid, processed, created_at FROM feexpay_webhooks ORDER BY created_at DESC LIMIT 40').all();

    return { withdrawals, paymentOrders, users, securityAlerts, devicesAndIps, auditLogs, feexpayWebhooks };
  },

  async exportRows(kind) {
    if (kind === 'users') {
      return db.prepare('SELECT name,email,phone,activated,banned,warn_count,ref_code,referred_by,avail_flx,pending_flx,total_mined,last_ip,last_device_name,created_at FROM users ORDER BY created_at DESC').all();
    }
    if (kind === 'withdrawals') {
      return db.prepare('SELECT id,email,provider,phone,amount_flx,flux_fee_flx,gateway_fee_flx,net_fca,status,feexpay_ref,created_at FROM withdrawals ORDER BY created_at DESC').all();
    }
    return db.prepare('SELECT l.email,u.name,u.phone,l.ip,l.device_name,l.device_id,l.action,l.created_at FROM ip_logs l JOIN users u ON u.email=l.email ORDER BY l.created_at DESC LIMIT 1000').all();
  }
};
