'use strict';

const supabase = require('./supabase');
const { DEFAULT_CONFIG } = require('../config');

const enc = (v) => encodeURIComponent(String(v));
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
  provider: 'supabase',

  async getConfig() {
    const rows = await supabase.select('config', 'select=key,value');
    const map = { ...DEFAULT_CONFIG };
    for (const r of rows || []) map[r.key] = r.value;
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
      adminEmail: String(map.admin_email || DEFAULT_CONFIG.admin_email).trim().toLowerCase(),
      adminPassHash: map.admin_pass_hash || DEFAULT_CONFIG.admin_pass_hash
    };
  },

  async setConfigValues(updates) {
    const rows = Object.entries(updates)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([key, value]) => ({ key, value: String(value), updated_at: new Date().toISOString() }));
    if (!rows.length) return;
    await supabase.request('config?on_conflict=key', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: rows
    });
  },

  // ---------- Users ----------
  async getUserByEmail(email) {
    const rows = await supabase.select('users', `email=eq.${enc(email)}&limit=1`);
    return normUser(rows?.[0] || null);
  },

  async getUserByRefCode(refCode) {
    const rows = await supabase.select('users', `ref_code=eq.${enc(refCode)}&limit=1`);
    return normUser(rows?.[0] || null);
  },

  async getUserByEmailOrPhone(id, phoneNorm) {
    const rows = await supabase.select('users', `or=(email.eq.${enc(id)},phone_norm.eq.${enc(phoneNorm)})&limit=1`);
    return normUser(rows?.[0] || null);
  },

  async getUserByPhoneNorm(phoneNorm, excludeEmail = null) {
    const q = excludeEmail
      ? `select=email&phone_norm=eq.${enc(phoneNorm)}&email=neq.${enc(excludeEmail)}&limit=1`
      : `select=email&phone_norm=eq.${enc(phoneNorm)}&limit=1`;
    const rows = await supabase.select('users', q);
    return rows?.[0] || null;
  },

  async createUser(u) {
    await supabase.insert('users', {
      email: u.email,
      name: u.name,
      phone: u.phone,
      phone_norm: u.phone_norm,
      pass_hash: u.pass_hash,
      avatar: u.avatar || null,
      activated: Boolean(u.activated),
      ref_code: u.ref_code,
      referred_by: u.referred_by || null,
      avail_flx: u.avail_flx || 0,
      pending_flx: u.pending_flx || 0,
      total_mined: u.total_mined || 0,
      mining_json: parseJson(u.mining_json, {}),
      settings_json: parseJson(u.settings_json, {}),
      created_at: u.created_at
    });
  },

  async updateUser(email, patch) {
    const body = {};
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'activated' || k === 'banned') body[k] = Boolean(v);
      else if (k === 'mining_json' || k === 'settings_json') body[k] = parseJson(v, {});
      else body[k] = v;
    }
    if (!Object.keys(body).length) return;
    await supabase.update('users', `email=eq.${enc(email)}`, body);
  },

  async adjustUserBalance(email, { availDelta = 0, pendingDelta = 0, minedDelta = 0 } = {}) {
    const u = await this.getUserByEmail(email);
    if (!u) return;
    await supabase.update('users', `email=eq.${enc(email)}`, {
      avail_flx: Math.max(0, r4(Number(u.avail_flx || 0) + availDelta)),
      pending_flx: Math.max(0, r4(Number(u.pending_flx || 0) + pendingDelta)),
      total_mined: Math.max(0, r4(Number(u.total_mined || 0) + minedDelta))
    });
  },

  async incrementUserWarnCount(email) {
    const u = await this.getUserByEmail(email);
    if (!u) return;
    await supabase.update('users', `email=eq.${enc(email)}`, { warn_count: Number(u.warn_count || 0) + 1 });
  },

  async getInvitedByRefCode(refCode) {
    const rows = await supabase.select('users', `select=name,email,created_at,activated&referred_by=eq.${enc(refCode)}&order=created_at.desc`);
    return (rows || []).map(r => ({ name: r.name.split(' ')[0], email: r.email, ts: r.created_at, active: !!r.activated }));
  },

  async countActiveInvited(refCode) {
    const rows = await supabase.select('users', `select=email&referred_by=eq.${enc(refCode)}&activated=is.true`);
    return (rows || []).length;
  },

  async countActivatedUsers() {
    const rows = await supabase.select('users', 'select=email&activated=is.true');
    return (rows || []).length;
  },

  // ---------- Sessions ----------
  async createSession(s) {
    await supabase.insert('sessions', {
      token: s.token,
      email: s.email || null,
      is_admin: Boolean(s.is_admin),
      device: s.device,
      device_id: s.device_id || null,
      ip: s.ip || null,
      created_at: s.created_at,
      expires_at: s.expires_at
    });
  },

  async getValidSession(token, now) {
    const rows = await supabase.select('sessions', `token=eq.${enc(token)}&expires_at=gt.${now}&limit=1`);
    const s = rows?.[0];
    return s ? { ...s, is_admin: Boolean(s.is_admin) } : null;
  },

  async deleteSession(token) {
    await supabase.request(`sessions?token=eq.${enc(token)}`, { method: 'DELETE', prefer: 'return=minimal' });
  },

  async deleteUserSessions(email) {
    await supabase.request(`sessions?email=eq.${enc(email)}`, { method: 'DELETE', prefer: 'return=minimal' });
  },

  // ---------- Password Resets (OTP) ----------
  async createPasswordReset(r) {
    await supabase.insert('password_resets', {
      id: r.id,
      email: r.email,
      otp_hash: r.otp_hash,
      attempts: 0,
      used: false,
      expires_at: r.expires_at,
      created_at: r.created_at
    });
  },

  async getLatestPasswordReset(email) {
    const rows = await supabase.select('password_resets', `email=eq.${enc(email)}&order=created_at.desc&limit=1`);
    const r = rows?.[0];
    return r ? { ...r, used: Boolean(r.used) } : null;
  },

  async incrementPasswordResetAttempts(id) {
    const rows = await supabase.select('password_resets', `id=eq.${enc(id)}&limit=1`);
    const cur = rows?.[0];
    if (!cur) return;
    await supabase.update('password_resets', `id=eq.${enc(id)}`, { attempts: Number(cur.attempts || 0) + 1 });
  },

  async markPasswordResetUsed(id) {
    await supabase.update('password_resets', `id=eq.${enc(id)}`, { used: true });
  },

  // ---------- Transactions ----------
  async createTx(tx) {
    await supabase.insert('txs', {
      id: tx.id,
      email: tx.email,
      type: tx.type,
      amount_flx: tx.amount_flx,
      val_fca: tx.val_fca,
      fca: tx.fca ?? null,
      status: tx.status,
      note: tx.note || null,
      wd_id: tx.wd_id || null,
      settle_at: tx.settle_at ?? null,
      created_at: tx.created_at
    });
  },

  async getTxsByEmail(email, limit = 120) {
    const rows = await supabase.select('txs', `email=eq.${enc(email)}&order=created_at.desc&limit=${limit}`);
    return (rows || []).map(t => ({
      id: t.id, ts: t.created_at, type: t.type, amount: t.amount_flx,
      valFCA: t.val_fca, fca: t.fca, status: t.status, note: t.note,
      wd: t.wd_id, settleAt: t.settle_at
    }));
  },

  async settleDuePendingTxs(email, now) {
    const due = await supabase.select('txs', `select=id,amount_flx&email=eq.${enc(email)}&status=eq.reglement&settle_at=not.is.null&settle_at=lte.${now}`);
    if (!due || !due.length) return;
    let total = 0;
    for (const tx of due) {
      await supabase.update('txs', `id=eq.${enc(tx.id)}`, { status: 'complété' });
      total += Number(tx.amount_flx || 0);
    }
    await this.adjustUserBalance(email, { pendingDelta: -total, availDelta: total });
  },

  async updateTxStatusByWdId(wdId, status) {
    await supabase.update('txs', `wd_id=eq.${enc(wdId)}`, { status });
  },

  // ---------- Withdrawals ----------
  async createWithdrawal(w) {
    await supabase.insert('withdrawals', {
      id: w.id, email: w.email, amount_flx: w.amount_flx, fee_flx: w.fee_flx,
      flux_fee_flx: w.flux_fee_flx || 0, gateway_fee_flx: w.gateway_fee_flx || 0,
      gateway_fee_fca: w.gateway_fee_fca || 0, gateway_fee_pct: w.gateway_fee_pct || 1.5,
      net_flx: w.net_flx, amount_fca: w.amount_fca, net_fca: w.net_fca,
      provider: w.provider, phone: w.phone, card_zone: w.card_zone || null,
      recipient_meta: w.recipient_meta || null, status: w.status,
      admin_note: w.admin_note || null, created_at: w.created_at, updated_at: w.updated_at
    });
  },

  async getWithdrawalById(id) {
    const rows = await supabase.select('withdrawals', `id=eq.${enc(id)}&limit=1`);
    return rows?.[0] || null;
  },

  async getWithdrawalByIdOrFeexRef(idOrEmpty, ref) {
    const q = idOrEmpty
      ? `or=(feexpay_ref.eq.${enc(ref)},id.eq.${enc(idOrEmpty)})&limit=1`
      : `feexpay_ref=eq.${enc(ref)}&limit=1`;
    const rows = await supabase.select('withdrawals', q);
    return rows?.[0] || null;
  },

  async getWithdrawalsByEmail(email, limit = 80) {
    const rows = await supabase.select('withdrawals', `email=eq.${enc(email)}&order=created_at.desc&limit=${limit}`);
    return (rows || []).map(w => ({
      id: w.id, ts: w.created_at, updatedAt: w.updated_at, amount: w.amount_flx, fee: w.fee_flx,
      fluxFee: w.flux_fee_flx, gatewayFee: w.gateway_fee_flx, gatewayFeePct: w.gateway_fee_pct,
      gatewayFeeFCA: w.gateway_fee_fca, net: w.net_flx, amountFCA: w.amount_fca, netFCA: w.net_fca,
      prov: w.provider, phone: w.phone, cardZone: w.card_zone, status: w.status,
      adminNote: w.admin_note, feexpayRef: w.feexpay_ref
    }));
  },

  async sumWeekUsedFlx(email, weekStartTs) {
    const rows = await supabase.select('withdrawals', `select=amount_flx,status&email=eq.${enc(email)}&created_at=gte.${weekStartTs}`);
    return (rows || []).filter(r => r.status !== 'refused' && r.status !== 'cancelled').reduce((s, r) => s + Number(r.amount_flx || 0), 0);
  },

  async updateWithdrawal(id, patch) {
    const body = { ...patch };
    if (typeof body.payout_response === 'string') body.payout_response = parseJson(body.payout_response, {});
    await supabase.update('withdrawals', `id=eq.${enc(id)}`, body);
  },

  // ---------- Payment Orders & Webhooks ----------
  async createPaymentOrder(o) {
    await supabase.insert('payment_orders', {
      id: o.id, email: o.email, kind: o.kind, provider: o.provider, phone: o.phone || null,
      amount_fca: o.amount_fca, feexpay_fee_fca: o.feexpay_fee_fca || 0,
      net_merchant_fca: o.net_merchant_fca || 0, flx_credit: o.flx_credit || 0,
      external_ref: o.external_ref || null, client_tx_ref: o.client_tx_ref || null,
      gateway: o.gateway || 'feexpay', status: o.status,
      raw_response: parseJson(o.raw_response, {}), created_at: o.created_at, updated_at: o.updated_at
    });
  },

  async getPaymentOrderById(id) {
    const rows = await supabase.select('payment_orders', `id=eq.${enc(id)}&limit=1`);
    return rows?.[0] || null;
  },

  async getPaymentOrderByIdOrExtRef(idOrEmpty, extRef) {
    const q = idOrEmpty
      ? `or=(external_ref.eq.${enc(extRef)},id.eq.${enc(idOrEmpty)})&limit=1`
      : `external_ref=eq.${enc(extRef)}&limit=1`;
    const rows = await supabase.select('payment_orders', q);
    return rows?.[0] || null;
  },

  async getPaymentOrdersByEmail(email, limit = 30) {
    const rows = await supabase.select('payment_orders', `email=eq.${enc(email)}&order=created_at.desc&limit=${limit}`);
    return (rows || []).map(p => ({
      id: p.id, kind: p.kind, provider: p.provider, phone: p.phone, amountFCA: p.amount_fca,
      feexpayFeeFCA: p.feexpay_fee_fca, flxCredit: p.flx_credit, externalRef: p.external_ref,
      clientTxRef: p.client_tx_ref, gateway: p.gateway, status: p.status,
      ts: p.created_at, updatedAt: p.updated_at
    }));
  },

  async updatePaymentOrder(id, patch) {
    const body = { ...patch };
    if (typeof body.raw_response === 'string') body.raw_response = parseJson(body.raw_response, {});
    await supabase.update('payment_orders', `id=eq.${enc(id)}`, body);
  },

  async createWebhookLog(w) {
    await supabase.insert('feexpay_webhooks', {
      id: w.id, delivery_id: w.delivery_id || null, event_type: w.event_type,
      reference: w.reference || '', signature_valid: Boolean(w.signature_valid),
      payload_json: parseJson(w.payload_json, {}), processed: Boolean(w.processed), created_at: w.created_at
    });
  },

  async markWebhookProcessed(id) {
    await supabase.update('feexpay_webhooks', `id=eq.${enc(id)}`, { processed: true });
  },

  // ---------- Mining Sessions ----------
  async createMiningSession(ms) {
    await supabase.insert('mining_sessions', ms);
  },

  async getMiningSessionsByEmail(email, limit = 40) {
    const rows = await supabase.select('mining_sessions', `email=eq.${enc(email)}&order=created_at.desc&limit=${limit}`);
    return (rows || []).map(s => ({ ts: s.created_at, dur: s.dur_sec, earned: s.earned_flx, avg: s.avg_rate }));
  },

  async countMiningSessionsToday(email, todayStartMs) {
    const rows = await supabase.select('mining_sessions', `select=id&email=eq.${enc(email)}&created_at=gte.${todayStartMs}`);
    return (rows || []).length;
  },

  // ---------- Notifications, Logs, Warnings ----------
  async createNotif(n) {
    await supabase.insert('notifs', { ...n, read: false });
  },

  async getNotifsByEmail(email, limit = 60) {
    const rows = await supabase.select('notifs', `email=eq.${enc(email)}&order=created_at.desc&limit=${limit}`);
    return (rows || []).map(n => ({ id: n.id, type: n.type, title: n.title, body: n.body, ts: n.created_at, read: !!n.read }));
  },

  async markAllNotifsRead(email) {
    await supabase.update('notifs', `email=eq.${enc(email)}&read=is.false`, { read: true });
  },

  async createSecurityLog(s) {
    await supabase.insert('security_logs', {
      email: s.email, event: s.event, device: s.device || 'Web',
      ip: s.ip || null, device_id: s.device_id || null, created_at: s.created_at
    });
  },

  async getSecurityLogsByEmail(email, limit = 40) {
    const rows = await supabase.select('security_logs', `email=eq.${enc(email)}&order=created_at.desc&limit=${limit}`);
    return (rows || []).map(s => ({ ev: s.event, ts: s.created_at, dev: s.device, ip: s.ip }));
  },

  async createWarning(w) {
    await supabase.insert('warnings', { ...w, issued_by: w.issued_by || 'Admin', acknowledged: false });
  },

  async getWarningsByEmail(email, limit = 20) {
    const rows = await supabase.select('warnings', `email=eq.${enc(email)}&order=created_at.desc&limit=${limit}`);
    return (rows || []).map(w => ({ id: w.id, reason: w.reason, issuedBy: w.issued_by, acknowledged: !!w.acknowledged, ts: w.created_at }));
  },

  async ackWarning(id, email, now) {
    await supabase.update('warnings', `id=eq.${enc(id)}&email=eq.${enc(email)}`, { acknowledged: true, acknowledged_at: now });
  },

  // ---------- Devices, IPs, Security Alerts, Audits ----------
  async upsertUserDevice(d) {
    const rows = await supabase.select('user_devices', `select=id&email=eq.${enc(d.email)}&device_id=eq.${enc(d.device_id)}&limit=1`);
    if (rows && rows[0]) {
      await supabase.update('user_devices', `id=eq.${rows[0].id}`, {
        device_name: d.device_name, os: d.os, browser: d.browser, screen: d.screen,
        user_agent: d.user_agent, last_ip: d.last_ip, last_seen: d.last_seen
      });
    } else {
      await supabase.insert('user_devices', d);
    }
  },

  async getDistinctEmailsByDeviceId(deviceId) {
    const rows = await supabase.select('user_devices', `select=email&device_id=eq.${enc(deviceId)}`);
    return [...new Set((rows || []).map(r => r.email))];
  },

  async createIpLog(l) {
    await supabase.insert('ip_logs', l);
  },

  async getDistinctEmailsByIp(ip) {
    const rows = await supabase.select('ip_logs', `select=email&ip=eq.${enc(ip)}`);
    return [...new Set((rows || []).map(r => r.email))];
  },

  async findOpenAlert(alertType, keyVal) {
    const col = alertType === 'MULTI_ACCOUNT_DEVICE' ? 'device_id' : 'ip';
    const rows = await supabase.select('security_alerts', `select=id,status&alert_type=eq.${enc(alertType)}&${col}=eq.${enc(keyVal)}&status=in.(open,warned)&order=updated_at.desc&limit=1`);
    return rows?.[0] || null;
  },

  async createSecurityAlert(a) {
    await supabase.insert('security_alerts', {
      ...a,
      emails_json: Array.isArray(a.emails_json) ? a.emails_json : parseJson(a.emails_json, [])
    });
  },

  async updateSecurityAlert(id, patch) {
    const body = { ...patch };
    if (body.emails_json && typeof body.emails_json === 'string') body.emails_json = parseJson(body.emails_json, []);
    await supabase.update('security_alerts', `id=eq.${enc(id)}`, body);
  },

  async getSecurityAlertById(id) {
    const rows = await supabase.select('security_alerts', `id=eq.${enc(id)}&limit=1`);
    const a = rows?.[0];
    if (!a) return null;
    return { ...a, emails: parseJson(a.emails_json, []) };
  },

  async createAuditLog(l) {
    await supabase.insert('admin_audit_logs', l);
  },

  // ---------- Admin Aggregations & Exports ----------
  async getTreasuryStats(cfg) {
    const [allUsers, paidPayins, allWds, refTxs, openAlerts] = await Promise.all([
      supabase.select('users', 'select=activated,banned,warn_count'),
      supabase.select('payment_orders', 'select=feexpay_fee_fca,status,kind'),
      supabase.select('withdrawals', 'select=status,amount_fca,net_fca,flux_fee_flx,gateway_fee_fca'),
      supabase.select('txs', 'select=val_fca&type=eq.referral'),
      supabase.select('security_alerts', 'select=id&status=eq.open')
    ]);

    const totalUsers = (allUsers || []).length;
    const activatedUsers = (allUsers || []).filter(u => u.activated).length;
    const bannedUsers = (allUsers || []).filter(u => u.banned).length;
    const warnedUsers = (allUsers || []).filter(u => Number(u.warn_count || 0) > 0).length;
    const openAlertsCount = (openAlerts || []).length;
    const pendingPaymentsCount = (paidPayins || []).filter(p => p.status === 'pending' || p.status === 'awaiting_admin').length;

    const grossFca = activatedUsers * cfg.activationFee;
    const sumPayinFees = (paidPayins || []).filter(p => p.status === 'paid' && p.kind === 'activation').reduce((s, p) => s + Number(p.feexpay_fee_fca || 0), 0);
    const estimatedPayinFees = sumPayinFees > 0 ? Math.round(sumPayinFees) : Math.round(grossFca * cfg.feexpayPayinFeePct / 100);
    const netAfterPayinFca = grossFca - estimatedPayinFees;

    const reserveFca = Math.round(grossFca * cfg.reservePct);
    const growthFca = Math.round(grossFca * cfg.growthPct);
    const marginBaseFca = Math.round(grossFca * cfg.marginPct);

    const paidWds = (allWds || []).filter(w => w.status === 'paid');
    const pendWds = (allWds || []).filter(w => ['pending', 'approved', 'processing'].includes(w.status));

    const paidFca = Math.round(paidWds.reduce((s, w) => s + Number(w.net_fca || 0), 0));
    const fluxFeesFlx = paidWds.reduce((s, w) => s + Number(w.flux_fee_flx || 0), 0);
    const gatewayFeesFca = paidWds.reduce((s, w) => s + Number(w.gateway_fee_fca || 0), 0);
    const totalWithheldFca = paidWds.reduce((s, w) => s + (Number(w.amount_fca || 0) - Number(w.net_fca || 0)), 0);

    const fluxFeesKeptFca = Math.round(fluxFeesFlx / cfg.flxPerFca) || Math.round(totalWithheldFca - gatewayFeesFca);
    const payoutFeexpayFca = Math.round(gatewayFeesFca);
    const reserveRemainingFca = reserveFca - paidFca;
    const totalFeexpayCostFca = estimatedPayinFees + payoutFeexpayFca;
    const netOperatorProfitFca = marginBaseFca + fluxFeesKeptFca - (cfg.feexpayFeeBearer === 'operator' ? totalFeexpayCostFca : estimatedPayinFees);
    const pendingWithdrawFca = Math.round(pendWds.reduce((s, w) => s + Number(w.net_fca || 0), 0));
    const refEmittedFca = Math.round((refTxs || []).reduce((s, t) => s + Number(t.val_fca || 0), 0));

    return {
      totalUsers, activatedUsers, bannedUsers, warnedUsers, openAlertsCount, pendingPaymentsCount,
      goalAccounts: 1200, goalFca: 1200 * cfg.activationFee, grossFca, estimatedPayinFees,
      netAfterPayinFca, reserveFca, growthFca, marginBaseFca, fluxFeesKeptFca, payoutFeexpayFca,
      totalFeexpayCostFca, netOperatorProfitFca, paidFca,
      pendingWithdrawCount: pendWds.length, pendingWithdrawFca, reserveRemainingFca, refEmittedFca
    };
  },

  async getAdminDashboardData() {
    const [rawUsers, rawWds, rawPays, rawDevices, rawAlerts, rawIpLogs, auditLogs, feexpayWebhooks] = await Promise.all([
      supabase.select('users', 'order=created_at.desc'),
      supabase.select('withdrawals', 'order=created_at.desc'),
      supabase.select('payment_orders', 'order=created_at.desc&limit=120'),
      supabase.select('user_devices', 'order=last_seen.desc'),
      supabase.select('security_alerts', 'order=updated_at.desc&limit=80'),
      supabase.select('ip_logs', 'order=created_at.desc&limit=150'),
      supabase.select('admin_audit_logs', 'order=created_at.desc&limit=100'),
      supabase.select('feexpay_webhooks', 'select=id,delivery_id,event_type,reference,signature_valid,processed,created_at&order=created_at.desc&limit=40')
    ]);

    const userMap = new Map();
    const invitedMap = new Map();
    const activeRefsMap = new Map();
    for (const u of rawUsers || []) {
      userMap.set(u.email, u);
      if (u.referred_by) {
        invitedMap.set(u.referred_by, (invitedMap.get(u.referred_by) || 0) + 1);
        if (u.activated) activeRefsMap.set(u.referred_by, (activeRefsMap.get(u.referred_by) || 0) + 1);
      }
    }

    const devByEmail = new Map();
    const devEmails = new Map();
    for (const d of rawDevices || []) {
      if (!devByEmail.has(d.email)) devByEmail.set(d.email, []);
      devByEmail.get(d.email).push({ device_id: d.device_id, device_name: d.device_name, os: d.os, browser: d.browser, screen: d.screen, last_ip: d.last_ip, last_seen: d.last_seen });
      if (!devEmails.has(d.device_id)) devEmails.set(d.device_id, new Set());
      devEmails.get(d.device_id).add(d.email);
    }

    const wdOrder = (st) => (st === 'pending' ? 0 : (st === 'approved' || st === 'processing' ? 1 : 2));
    const withdrawals = (rawWds || []).map(w => {
      const u = userMap.get(w.email) || {};
      return {
        ...w,
        user_name: u.name || w.email,
        ref_code: u.ref_code || '',
        user_banned: !!u.banned,
        user_ip: u.last_ip || null,
        active_refs: activeRefsMap.get(u.ref_code) || 0
      };
    }).sort((a, b) => wdOrder(a.status) - wdOrder(b.status) || b.created_at - a.created_at);

    const payOrder = (st) => (st === 'awaiting_admin' || st === 'pending' ? 0 : 1);
    const paymentOrders = (rawPays || []).map(p => {
      const u = userMap.get(p.email) || {};
      return { ...p, user_name: u.name || p.email, user_banned: !!u.banned, user_ip: u.last_ip || null };
    }).sort((a, b) => payOrder(a.status) - payOrder(b.status) || b.created_at - a.created_at);

    const users = (rawUsers || []).map(u => {
      const devs = devByEmail.get(u.email) || [];
      return {
        email: u.email, name: u.name, phone: u.phone, activated: !!u.activated, activated_at: u.activated_at,
        ref_code: u.ref_code, referred_by: u.referred_by, avail_flx: u.avail_flx, pending_flx: u.pending_flx,
        total_mined: u.total_mined, last_mining_day: u.last_mining_day, created_at: u.created_at,
        banned: !!u.banned, ban_reason: u.ban_reason, banned_at: u.banned_at, warn_count: u.warn_count,
        last_ip: u.last_ip, last_device_id: u.last_device_id, last_device_name: u.last_device_name,
        invited_count: invitedMap.get(u.ref_code) || 0,
        active_refs: activeRefsMap.get(u.ref_code) || 0,
        device_count: devs.length,
        shared_device_accounts: u.last_device_id ? (devEmails.get(u.last_device_id)?.size || 1) : 1,
        devices: devs
      };
    });

    const securityAlerts = (rawAlerts || []).map(a => {
      const emails = parseJson(a.emails_json, []);
      const accounts = emails.map(em => userMap.get(em)).filter(Boolean).map(u => ({
        email: u.email, name: u.name, phone: u.phone, activated: !!u.activated,
        banned: !!u.banned, warn_count: u.warn_count, last_ip: u.last_ip,
        last_device_name: u.last_device_name, created_at: u.created_at
      }));
      return { ...a, emails, accounts };
    }).sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.updated_at - a.updated_at);

    const devicesAndIps = (rawIpLogs || []).map(l => {
      const u = userMap.get(l.email) || {};
      return { ...l, user_name: u.name || l.email, user_phone: u.phone || '', user_banned: !!u.banned };
    });

    return {
      withdrawals,
      paymentOrders,
      users,
      securityAlerts,
      devicesAndIps,
      auditLogs: auditLogs || [],
      feexpayWebhooks: feexpayWebhooks || []
    };
  },

  async exportRows(kind) {
    if (kind === 'users') {
      return (await supabase.select('users', 'order=created_at.desc')) || [];
    }
    if (kind === 'withdrawals') {
      return (await supabase.select('withdrawals', 'order=created_at.desc')) || [];
    }
    const [logs, users] = await Promise.all([
      supabase.select('ip_logs', 'order=created_at.desc&limit=1000'),
      supabase.select('users', 'select=email,name,phone')
    ]);
    const uMap = new Map((users || []).map(u => [u.email, u]));
    return (logs || []).map(l => ({ ...l, name: uMap.get(l.email)?.name || '', phone: uMap.get(l.email)?.phone || '' }));
  }
};
