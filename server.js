'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CFG = require('./src/config');
const { PROVIDERS, findProvider, getFeexPayFeePct, maskCardPan } = require('./src/providers');
const repo = require('./src/db/repo');
const supabase = require('./src/db/supabase');
const security = require('./src/services/security');
const feexpay = require('./src/services/feexpay');
const payments = require('./src/services/payments');
const mailer = require('./src/services/mailer');

const { uid, r4, getUserTierInfo, addNotif, addSecLog, fulfillPaymentOrder, finalizeWithdrawalPaid, refuseWithdrawal } = payments;

const sha256 = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const normPhone = (p) => security.normalizePhoneSecurity(p);
const dayKey = (ts = Date.now()) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const weekStartTs = () => {
  const d = new Date();
  const day = (d.getDay() + 6) % 7;
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - day);
  return d.getTime();
};

async function getUserState(email) {
  await repo.settleDuePendingTxs(email, Date.now());
  const cfg = await repo.getConfig();
  const u = await repo.getUserByEmail(email);
  if (!u) return null;

  const [invited, txs, withdrawals, paymentOrders, sessions, notifs, securityLogs, warnings, sessionsToday] = await Promise.all([
    repo.getInvitedByRefCode(u.ref_code),
    repo.getTxsByEmail(email, 120),
    repo.getWithdrawalsByEmail(email, 80),
    repo.getPaymentOrdersByEmail(email, 30),
    repo.getMiningSessionsByEmail(email, 40),
    repo.getNotifsByEmail(email, 60),
    repo.getSecurityLogsByEmail(email, 40),
    repo.getWarningsByEmail(email, 20),
    repo.countMiningSessionsToday(email, new Date().setHours(0, 0, 0, 0))
  ]);

  let mining = {
    running: false, paused: false, startTs: 0, lastTick: 0, pausedAt: 0,
    pausedTotalMs: 0, elapsedMs: 0, duration: 3600, rate: cfg.avgRate || 52,
    sessionEarn: 0, samples: [], log: []
  };
  if (u.mining_json && typeof u.mining_json === 'object') {
    mining = { ...mining, ...u.mining_json };
  }
  if (mining.running) {
    const now = Date.now();
    const extraPause = mining.paused && mining.pausedAt ? Math.max(0, now - mining.pausedAt) : 0;
    const realMs = Math.min(
      Number(mining.duration || 3600) * 1000,
      Math.max(0, now - Number(mining.startTs || now) - Number(mining.pausedTotalMs || 0) - extraPause)
    );
    const { level } = await getUserTierInfo(email, cfg);
    mining.elapsedMs = realMs;
    mining.lastTick = now;
    mining.rate = Number(mining.rate || cfg.avgRate || 52);
    mining.sessionEarn = r4(mining.rate * (realMs / 1000) * cfg.kRate * (1 + level.bonus));
  }
  mining.sessions = sessions;

  const settings = {
    theme: 'dark',
    lang: 'fr',
    nprefs: { pay: true, sec: true, info: true },
    ...(u.settings_json && typeof u.settings_json === 'object' ? u.settings_json : {}),
    activationFee: cfg.activationFee,
    flxPerFca: cfg.flxPerFca,
    minWithdraw: cfg.minWithdraw,
    refBonus: cfg.refBonus,
    kRate: cfg.kRate,
    avgRate: cfg.avgRate || 52,
    maxSessionsPerDay: cfg.maxSessionsPerDay,
    feexpayPayinFeePct: cfg.feexpayPayinFeePct,
    feexpayMomoPayoutPct: cfg.feexpayMomoPayoutPct,
    feexpayCardUemoaPct: cfg.feexpayCardUemoaPct,
    feexpayCardIntlPct: cfg.feexpayCardIntlPct,
    feexpayFeeBearer: cfg.feexpayFeeBearer,
    feexpayConfigured: feexpay.getStatusInfo().configured,
    referredBy: u.referred_by || null
  };

  return {
    profile: { name: u.name, email: u.email, phone: u.phone, avatar: u.avatar || null, created: u.created_at },
    activated: !!u.activated,
    banned: !!u.banned,
    banReason: u.ban_reason || null,
    warnCount: u.warn_count || 0,
    warnings,
    balances: { avail: r4(u.avail_flx), pending: r4(u.pending_flx) },
    totalMined: r4(u.total_mined),
    mining,
    sessionsToday,
    lastMiningDay: u.last_mining_day || null,
    txs,
    withdrawals,
    paymentOrders,
    notifs,
    security: securityLogs,
    refs: { code: u.ref_code, invited },
    settings
  };
}

async function makeSession(email, isAdmin, device, deviceId = null, ip = null) {
  const token = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  const expires_at = now + CFG.SESSION_TTL_DAYS * 864e5;
  await repo.createSession({
    token,
    email: email || null,
    is_admin: !!isAdmin,
    device: device || 'Web',
    device_id: deviceId,
    ip,
    created_at: now,
    expires_at
  });
  return token;
}

async function getAuthSession(req) {
  const hdr = req.headers.authorization || '';
  const token = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
  if (!token) return null;
  return repo.getValidSession(token, Date.now());
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': CFG.CORS_ORIGIN,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Device-Id',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
  };
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders() });
  res.end(JSON.stringify(data));
}

function readRawBody(req) {
  if (typeof req.rawBody === 'string') return Promise.resolve(req.rawBody);
  if (Buffer.isBuffer(req.rawBody)) return Promise.resolve(req.rawBody.toString('utf8'));
  return new Promise((resolve, reject) => {
    if (req.readableEnded) {
      if (req.body && typeof req.body === 'object') return resolve(JSON.stringify(req.body));
      if (typeof req.body === 'string') return resolve(req.body);
      return resolve('');
    }
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 2e6) { reject(new Error('Payload trop volumineux')); req.destroy(); }
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

async function readBody(req) {
  if (req.readableEnded && req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  const raw = await readRawBody(req);
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new Error('JSON invalide'); }
}

function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

async function handleRequest(req, res) {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders());
      return res.end();
    }

    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(urlObj.pathname);
    const clientIp = security.getClientIp(req);

    // ==================== API ROUTES ====================
    if (pathname.startsWith('/api/')) {
      const cfg = await repo.getConfig();

      if (pathname === '/api/health' && req.method === 'GET') {
        const activatedAccounts = await repo.countActivatedUsers();
        return json(res, 200, {
          ok: true,
          flxPerFca: cfg.flxPerFca,
          dbProvider: repo.provider,
          supabaseConfigured: supabase.isConfigured(),
          feexpay: feexpay.getStatusInfo(),
          mailer: { configured: mailer.isConfigured(), provider: mailer.getProviderName() },
          activatedAccounts
        });
      }

      if (pathname === '/api/providers' && req.method === 'GET') {
        return json(res, 200, {
          providers: PROVIDERS,
          fees: {
            payinPct: cfg.feexpayPayinFeePct,
            momoPayoutPct: cfg.feexpayMomoPayoutPct,
            cardUemoaPct: cfg.feexpayCardUemoaPct,
            cardIntlPct: cfg.feexpayCardIntlPct,
            bearer: cfg.feexpayFeeBearer
          }
        });
      }

      if (pathname === '/api/ref/lookup' && req.method === 'GET') {
        const code = (urlObj.searchParams.get('code') || '').trim().toUpperCase();
        if (!code) return json(res, 200, { found: false });
        const owner = await repo.getUserByRefCode(code);
        return json(res, 200, owner ? { found: true, name: owner.name, code: owner.ref_code } : { found: false });
      }

      if (pathname === '/api/auth/check-phone' && req.method === 'GET') {
        if (!security.checkRateLimit(`chkph:${clientIp}`, 60, 60000)) {
          return json(res, 429, { error: 'Trop de vérifications.' });
        }
        const rawPhone = (urlObj.searchParams.get('phone') || '').trim();
        if (!rawPhone) return json(res, 200, { valid: false, available: false, reason: 'Numéro requis.' });
        const check = await security.validatePhoneSecurity(rawPhone);
        return json(res, 200, check);
      }

      // ==================== FEEXPAY WEBHOOK ====================
      if (pathname === '/api/webhooks/feexpay' && req.method === 'POST') {
        const rawBody = await readRawBody(req);
        const sigCheck = feexpay.verifyWebhookSignature(rawBody, req.headers);
        let payload = {};
        try { payload = rawBody ? JSON.parse(rawBody) : {}; } catch {}

        const ref = String(payload.reference || payload.transaction_id || payload.id || '');
        const eventType = String(payload.event || payload.type || payload.status || 'webhook');
        const statusNorm = String(payload.status || '').toUpperCase();

        const whId = 'WH-' + uid();
        await repo.createWebhookLog({
          id: whId,
          delivery_id: sigCheck.deliveryId || null,
          event_type: eventType,
          reference: ref,
          signature_valid: sigCheck.valid,
          payload_json: rawBody || '{}',
          processed: false,
          created_at: Date.now()
        });

        if (CFG.FEEXPAY.webhookSecret && !sigCheck.valid) {
          return json(res, 401, { error: sigCheck.reason || 'Signature invalide' });
        }

        if (ref) {
          const order = await repo.getPaymentOrderByIdOrExtRef(payload.callback_info?.orderId || '', ref);
          if (order && ['SUCCESSFUL', 'SUCCESS', 'PAID', 'COMPLETED'].includes(statusNorm)) {
            await fulfillPaymentOrder(order.id, { actor: 'FeexPay Webhook', externalRef: ref, raw: payload });
            await repo.markWebhookProcessed(whId);
          } else if (order && ['FAILED', 'CANCELLED', 'REJECTED'].includes(statusNorm)) {
            await repo.updatePaymentOrder(order.id, { status: 'failed', raw_response: rawBody, updated_at: Date.now() });
            await repo.markWebhookProcessed(whId);
          }

          const wd = await repo.getWithdrawalByIdOrFeexRef(payload.callback_info?.withdrawalId || payload.custom_id || '', ref);
          if (wd && ['SUCCESSFUL', 'SUCCESS', 'PAID', 'COMPLETED'].includes(statusNorm)) {
            await finalizeWithdrawalPaid(wd.id, { actor: 'FeexPay Webhook', note: 'Confirmé par webhook FeexPay', feexpayRef: ref, feexpayStatus: statusNorm, raw: payload });
            await repo.markWebhookProcessed(whId);
          } else if (wd && ['FAILED', 'REJECTED'].includes(statusNorm)) {
            await refuseWithdrawal(wd.id, { actor: 'FeexPay Webhook', note: `Échec FeexPay (${payload.reason || statusNorm})` });
            await repo.markWebhookProcessed(whId);
          }
        }
        return json(res, 200, { received: true, id: whId });
      }

      // ==================== AUTHENTIFICATION ====================
      if (pathname === '/api/auth/register' && req.method === 'POST') {
        if (!security.checkRateLimit(`reg:${clientIp}`, 15, 60000)) {
          return json(res, 429, { error: 'Trop de tentatives depuis cette IP. Réessayez dans une minute.' });
        }
        const b = await readBody(req);
        if (cfg.maintenanceMode) return json(res, 503, { error: 'Plateforme en maintenance temporaire.' });

        const preCheck = await security.checkDeviceBeforeRegister({ req, body: b, cfg });
        if (preCheck.blocked) return json(res, 403, { error: preCheck.error });

        const name = String(b.name || '').trim();
        const phone = String(b.phone || '').trim();
        const email = String(b.email || '').trim().toLowerCase();
        const passHash = String(b.passHash || '');
        const ref = b.ref ? String(b.ref).trim().toUpperCase() : null;
        if (name.length < 3 || !/^\S+@\S+\.\S+$/.test(email) || !passHash) {
          return json(res, 400, { error: 'Informations d\u2019inscription invalides.' });
        }
        if (await repo.getUserByEmail(email)) {
          return json(res, 409, { error: 'Un compte existe déjà avec cet e-mail.' });
        }
        const phoneCheck = await security.validatePhoneSecurity(phone);
        if (!phoneCheck.valid || !phoneCheck.available) {
          return json(res, phoneCheck.exists ? 409 : 400, { error: phoneCheck.reason || 'Numéro de téléphone invalide ou déjà utilisé.' });
        }
        const pn = phoneCheck.normalized;

        let parent = null;
        if (ref) {
          parent = await repo.getUserByRefCode(ref);
          if (!parent) return json(res, 400, { error: 'Code de parrainage introuvable.' });
        }

        let myCode = 'FLX-' + crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5);
        while (await repo.getUserByRefCode(myCode)) {
          myCode = 'FLX-' + crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5);
        }

        const now = Date.now();
        const defMining = { running: false, paused: false, startTs: 0, lastTick: 0, pausedAt: 0, pausedTotalMs: 0, elapsedMs: 0, duration: 3600, rate: cfg.avgRate || 52, sessionEarn: 0, samples: [], log: [] };
        const defSettings = { theme: 'dark', lang: 'fr', nprefs: { pay: true, sec: true, info: true } };
        await repo.createUser({
          email, name, phone, phone_norm: pn, pass_hash: passHash, avatar: null,
          activated: false, ref_code: myCode, referred_by: parent ? parent.ref_code : null,
          avail_flx: 0, pending_flx: 0, total_mined: 0, mining_json: defMining, settings_json: defSettings, created_at: now
        });

        const access = await security.recordAccessAndDetect({ email, action: 'register', req, body: b });
        await addSecLog(email, 'Création de compte', access.dev.deviceName, access.ip, access.dev.deviceId);
        await addNotif(email, 'system', 'Bienvenue sur FLUX ⚡', 'Votre compte a été créé. Effectuez le paiement d\u2019activation pour débloquer le minage et les retraits.');
        const token = await makeSession(email, false, access.dev.deviceName, access.dev.deviceId, access.ip);
        return json(res, 201, { token, state: await getUserState(email) });
      }

      if (pathname === '/api/auth/login' && req.method === 'POST') {
        if (!security.checkRateLimit(`login:${clientIp}`, 25, 60000)) {
          return json(res, 429, { error: 'Trop de tentatives de connexion. Patientez un instant.' });
        }
        const b = await readBody(req);
        const id = String(b.id || '').trim().toLowerCase();
        const passHash = String(b.passHash || '');
        const pn = normPhone(id);
        const u = await repo.getUserByEmailOrPhone(id, pn);
        if (!u || u.pass_hash !== passHash) return json(res, 401, { error: 'Identifiants incorrects.' });
        if (u.banned) {
          return json(res, 403, { error: `Compte banni : ${u.ban_reason || 'violation des conditions de sécurité.'}`, banned: true });
        }
        const access = await security.recordAccessAndDetect({ email: u.email, action: 'login', req, body: b });
        await addSecLog(u.email, 'Connexion', access.dev.deviceName, access.ip, access.dev.deviceId);
        await addNotif(u.email, 'security', 'Nouvelle connexion', `Connexion détectée sur ${access.dev.deviceName} (IP ${access.ip}).`);
        const token = await makeSession(u.email, false, access.dev.deviceName, access.dev.deviceId, access.ip);
        return json(res, 200, { token, state: await getUserState(u.email) });
      }

      if (pathname === '/api/auth/forgot' && req.method === 'POST') {
        if (!security.checkRateLimit(`forgot:${clientIp}`, 8, 900000)) {
          return json(res, 429, { error: 'Trop de demandes OTP. Patientez quelques minutes.' });
        }
        const b = await readBody(req);
        const email = String(b.email || '').trim().toLowerCase();
        const pn = normPhone(b.phone);
        const u = await repo.getUserByEmail(email);
        if (!u || u.phone_norm !== pn) return json(res, 404, { error: 'Aucun compte ne correspond à ces informations.' });

        const otp = String(crypto.randomInt(100000, 1000000));
        const now = Date.now();
        await repo.createPasswordReset({
          id: 'OTP-' + uid(),
          email,
          otp_hash: sha256(otp),
          expires_at: now + 600000, // 10 minutes
          created_at: now
        });

        const sendRes = await mailer.sendResetOtp({ email, phone: u.phone, name: u.name, otp });
        if (!sendRes.ok) {
          return json(res, 503, { error: sendRes.error || 'Impossible d\u2019envoyer le code OTP.' });
        }

        const dev = security.parseDevicePayload(b, req);
        await addSecLog(email, 'Demande code OTP mot de passe', dev.deviceName, clientIp, dev.deviceId);
        return json(res, 200, {
          ok: true,
          delivery: sendRes.provider,
          message: sendRes.provider === 'dev_console'
            ? `Mode local : code OTP généré (${sendRes.devOtp})`
            : `Code de vérification envoyé à ${email}.`,
          ...(sendRes.devOtp ? { devOtp: sendRes.devOtp } : {})
        });
      }

      if (pathname === '/api/auth/reset' && req.method === 'POST') {
        if (!security.checkRateLimit(`reset:${clientIp}`, 12, 900000)) {
          return json(res, 429, { error: 'Trop de tentatives. Redemandez un code OTP.' });
        }
        const b = await readBody(req);
        const email = String(b.email || '').trim().toLowerCase();
        const pn = normPhone(b.phone);
        const otp = String(b.otp || '').trim();
        const passHash = String(b.passHash || '');
        const u = await repo.getUserByEmail(email);
        if (!u || u.phone_norm !== pn || !passHash) return json(res, 400, { error: 'Réinitialisation impossible.' });
        if (!/^\d{6}$/.test(otp)) return json(res, 400, { error: 'Code OTP à 6 chiffres requis.' });

        const row = await repo.getLatestPasswordReset(email);
        if (!row || row.used) return json(res, 400, { error: 'Aucun code OTP actif. Recommencez la demande.' });
        if (Date.now() > row.expires_at) return json(res, 400, { error: 'Code OTP expiré. Veuillez en demander un nouveau.' });
        if (row.attempts >= 5) return json(res, 429, { error: 'Trop de codes erronés. Demandez un nouvel OTP.' });

        const candBuf = Buffer.from(sha256(otp), 'hex');
        const expectedBuf = Buffer.from(row.otp_hash, 'hex');
        if (candBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(candBuf, expectedBuf)) {
          await repo.incrementPasswordResetAttempts(row.id);
          return json(res, 400, { error: 'Code OTP incorrect.' });
        }

        await repo.markPasswordResetUsed(row.id);
        await repo.updateUser(email, { pass_hash: passHash });
        await repo.deleteUserSessions(email);
        const dev = security.parseDevicePayload(b, req);
        await addSecLog(email, 'Mot de passe réinitialisé (OTP vérifié)', dev.deviceName, clientIp, dev.deviceId);
        await addNotif(email, 'security', 'Mot de passe réinitialisé 🔒', 'Votre mot de passe a été modifié après vérification OTP.');
        return json(res, 200, { ok: true });
      }

      if (pathname === '/api/admin/login' && req.method === 'POST') {
        if (!security.checkRateLimit(`admlogin:${clientIp}`, 12, 60000)) {
          return json(res, 429, { error: 'Trop de tentatives admin.' });
        }
        const b = await readBody(req);
        const admEmail = String(b.email || '').trim().toLowerCase();
        const passHash = sha256(String(b.password || ''));
        if (!admEmail || admEmail !== cfg.adminEmail || passHash !== cfg.adminPassHash) {
          await security.addAuditLog('ADMIN_LOGIN_FAIL', admEmail || 'Inconnu', 'Identifiants admin invalides', clientIp);
          return json(res, 401, { error: 'E-mail ou mot de passe administrateur incorrect.' });
        }
        const dev = security.parseDevicePayload(b, req);
        const token = await makeSession(null, true, dev.deviceName || 'Admin Console', dev.deviceId, clientIp);
        await security.addAuditLog('ADMIN_LOGIN', admEmail, `Connexion admin depuis ${dev.deviceName}`, clientIp);
        return json(res, 200, { token, email: admEmail });
      }

      // ==================== PROTECTED ROUTES ====================
      const ses = await getAuthSession(req);
      if (!ses) return json(res, 401, { error: 'Session expirée ou non authentifiée.' });

      // ==================== ADMIN API ====================
      if (pathname.startsWith('/api/admin/')) {
        if (!ses.is_admin) return json(res, 403, { error: 'Accès administrateur requis.' });

        if (pathname === '/api/admin/dashboard' && req.method === 'GET') {
          const [stats, dash] = await Promise.all([
            repo.getTreasuryStats(cfg),
            repo.getAdminDashboardData()
          ]);
          return json(res, 200, {
            stats,
            ...dash,
            feexpayInfo: feexpay.getStatusInfo(),
            supabaseInfo: { configured: supabase.isConfigured(), dbProvider: repo.provider },
            providers: PROVIDERS,
            config: {
              activationFee: cfg.activationFee,
              flxPerFca: cfg.flxPerFca,
              minWithdraw: cfg.minWithdraw,
              refBonus: cfg.refBonus,
              kRate: cfg.kRate,
              maxSessionsPerDay: cfg.maxSessionsPerDay,
              feexpayPayinFeePct: cfg.feexpayPayinFeePct,
              feexpayMomoPayoutPct: cfg.feexpayMomoPayoutPct,
              feexpayCardUemoaPct: cfg.feexpayCardUemoaPct,
              feexpayCardIntlPct: cfg.feexpayCardIntlPct,
              feexpayFeeBearer: cfg.feexpayFeeBearer,
              blockMultiAccountDevice: cfg.blockMultiAccountDevice,
              maxAccountsPerDevice: cfg.maxAccountsPerDevice,
              maintenanceMode: cfg.maintenanceMode,
              adminEmail: cfg.adminEmail
            }
          });
        }

        if (pathname === '/api/admin/feexpay/test' && req.method === 'GET') {
          const info = feexpay.getStatusInfo();
          if (!info.configured) {
            return json(res, 200, { ...info, message: 'Renseignez FEEXPAY_API_KEY et FEEXPAY_SHOP_ID dans .env pour activer les appels API directs.' });
          }
          try {
            const probe = await feexpay.checkPayoutStatus('TEST-PING-000');
            return json(res, 200, { ...info, apiReachable: true, probeStatus: probe.status });
          } catch (err) {
            return json(res, 200, { ...info, apiReachable: false, error: err.message });
          }
        }

        if (pathname === '/api/admin/supabase/test' && req.method === 'GET') {
          const result = await supabase.ping();
          return json(res, 200, result);
        }

        const wdActionMatch = pathname.match(/^\/api\/admin\/withdrawals\/([^/]+)\/action$/);
        if (wdActionMatch && req.method === 'POST') {
          const wid = wdActionMatch[1];
          const b = await readBody(req);
          const action = String(b.action || '');
          const note = String(b.note || '').trim();
          const w = await repo.getWithdrawalById(wid);
          if (!w) return json(res, 404, { error: 'Demande introuvable.' });

          const now = Date.now();
          if (action === 'approve') {
            if (w.status !== 'pending') return json(res, 400, { error: 'Seule une demande en attente peut être approuvée.' });
            await repo.updateWithdrawal(wid, { status: 'approved', admin_note: note || 'Approuvé par administrateur', processed_by: 'Admin', updated_at: now });
            await addNotif(w.email, 'payment', 'Retrait approuvé ✅', `Votre demande ${wid} (${Math.round(w.net_fca).toLocaleString('fr-FR')} F CFA) a été approuvée par l\u2019administrateur.`);
            await security.addAuditLog('WITHDRAW_APPROVE', wid, `${w.email} · ${w.net_fca} F`, clientIp);
          } else if (action === 'processing') {
            if (!['pending', 'approved'].includes(w.status)) return json(res, 400, { error: 'Transition invalide.' });
            await repo.updateWithdrawal(wid, { status: 'processing', admin_note: note || 'En cours d\u2019envoi Mobile Money', processed_by: 'Admin', updated_at: now });
            await addNotif(w.email, 'payment', 'Paiement en cours 📲', `Votre retrait ${wid} est en cours d\u2019envoi vers ${w.provider}.`);
            await security.addAuditLog('WITHDRAW_PROCESSING', wid, `${w.email} · ${w.provider}`, clientIp);
          } else if (action === 'feexpay_payout') {
            if (!['pending', 'approved', 'processing'].includes(w.status)) return json(res, 400, { error: 'Demande déjà clôturée.' });
            let meta = {};
            try { meta = JSON.parse(w.recipient_meta || '{}'); } catch {}
            const payout = await feexpay.initiatePayout({ withdrawal: w, recipientMeta: meta });
            if (!payout.ok) {
              await repo.updateWithdrawal(wid, { feexpay_status: 'FAILED', payout_response: payout.raw || {}, updated_at: now });
              await security.addAuditLog('FEEXPAY_PAYOUT_FAILED', wid, payout.error || 'Erreur FeexPay', clientIp);
              return json(res, 400, { error: `FeexPay Payout refusé : ${payout.error}` });
            }
            if (payout.status === 'SUCCESSFUL') {
              await finalizeWithdrawalPaid(wid, {
                actor: 'Admin + FeexPay',
                note: note || `Payé automatiquement via FeexPay (${payout.reference})`,
                feexpayRef: payout.reference,
                feexpayStatus: payout.status,
                raw: payout.raw
              });
            } else {
              await repo.updateWithdrawal(wid, {
                status: 'processing',
                admin_note: note || `Payout FeexPay initié (${payout.reference})`,
                processed_by: 'Admin + FeexPay',
                feexpay_ref: payout.reference,
                feexpay_status: payout.status,
                payout_response: payout.raw || {},
                updated_at: now
              });
              await addNotif(w.email, 'payment', 'Transfert FeexPay lancé 📲', `Votre retrait ${wid} est en cours de versement via FeexPay (Réf ${payout.reference}).`);
            }
            await security.addAuditLog('FEEXPAY_PAYOUT', wid, `${w.provider} · ${w.net_fca} F · Ref ${payout.reference} (${payout.status})`, clientIp);
          } else if (action === 'sync_feexpay') {
            if (!w.feexpay_ref) return json(res, 400, { error: 'Aucune référence FeexPay associée.' });
            const st = await feexpay.checkPayoutStatus(w.feexpay_ref);
            if (!st.configured) return json(res, 400, { error: 'Clés FeexPay non configurées.' });
            if (st.status === 'SUCCESSFUL') {
              await finalizeWithdrawalPaid(wid, { actor: 'FeexPay Sync', note: `Confirmé payé via FeexPay (${w.feexpay_ref})`, feexpayRef: w.feexpay_ref, feexpayStatus: st.status, raw: st.data });
            } else if (st.status === 'FAILED') {
              await refuseWithdrawal(wid, { actor: 'FeexPay Sync', note: 'Échec signalé par FeexPay' });
            } else {
              await repo.updateWithdrawal(wid, { feexpay_status: st.status, updated_at: now });
            }
            await security.addAuditLog('FEEXPAY_PAYOUT_SYNC', wid, `Statut: ${st.status}`, clientIp);
          } else if (action === 'pay') {
            const r = await finalizeWithdrawalPaid(wid, { actor: 'Admin', note: note || 'Payé manuellement via Mobile Money', feexpayRef: b.txRef || null });
            if (!r.ok) return json(res, 400, { error: r.error });
            await security.addAuditLog('WITHDRAW_PAID', wid, `${w.email} · ${w.net_fca} F · ${note || 'Manuel'}`, clientIp);
          } else if (action === 'refuse') {
            const r = await refuseWithdrawal(wid, { actor: 'Admin', note });
            if (!r.ok) return json(res, 400, { error: r.error });
            await security.addAuditLog('WITHDRAW_REFUSE', wid, `${w.email} · ${note || 'Refusé'}`, clientIp);
          } else {
            return json(res, 400, { error: 'Action inconnue.' });
          }
          return json(res, 200, { ok: true });
        }

        const payActionMatch = pathname.match(/^\/api\/admin\/payments\/([^/]+)\/action$/);
        if (payActionMatch && req.method === 'POST') {
          const oid = payActionMatch[1];
          const b = await readBody(req);
          const action = String(b.action || '');
          const order = await repo.getPaymentOrderById(oid);
          if (!order) return json(res, 404, { error: 'Commande de paiement introuvable.' });

          if (action === 'confirm') {
            const r = await fulfillPaymentOrder(oid, { actor: 'Admin', externalRef: b.txRef || order.client_tx_ref || oid });
            if (!r.ok) return json(res, 400, { error: r.error });
            await security.addAuditLog('PAYMENT_CONFIRM', oid, `${order.email} · ${order.kind} · ${order.amount_fca} F`, clientIp);
          } else if (action === 'reject') {
            if (order.status === 'paid') return json(res, 400, { error: 'Paiement déjà validé.' });
            await repo.updatePaymentOrder(oid, { status: 'failed', updated_at: Date.now() });
            await addNotif(order.email, 'payment', 'Paiement non validé ❌', `Votre demande ${oid} (${order.amount_fca} F) n\u2019a pas pu être vérifiée${b.note ? ' : ' + b.note : ''}.`);
            await security.addAuditLog('PAYMENT_REJECT', oid, `${order.email} · ${b.note || ''}`, clientIp);
          } else if (action === 'sync') {
            if (!order.external_ref) return json(res, 400, { error: 'Aucune référence FeexPay.' });
            const st = await feexpay.checkPayinStatus(order.external_ref);
            if (!st.configured) return json(res, 400, { error: 'Clés FeexPay non configurées.' });
            if (st.status === 'SUCCESSFUL') {
              await fulfillPaymentOrder(oid, { actor: 'FeexPay Sync', externalRef: order.external_ref, raw: st.data });
            } else if (st.status === 'FAILED') {
              await repo.updatePaymentOrder(oid, { status: 'failed', updated_at: Date.now() });
            }
            await security.addAuditLog('PAYMENT_SYNC_FEEXPAY', oid, `Statut: ${st.status}`, clientIp);
          } else {
            return json(res, 400, { error: 'Action inconnue.' });
          }
          return json(res, 200, { ok: true });
        }

        const userWarnMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/warn$/);
        if (userWarnMatch && req.method === 'POST') {
          const targetEmail = decodeURIComponent(userWarnMatch[1]).toLowerCase();
          const b = await readBody(req);
          const reason = String(b.reason || 'Avertissement : utilisation non conforme détectée (multi-comptes sur un même appareil).').trim();
          const u = await repo.getUserByEmail(targetEmail);
          if (!u) return json(res, 404, { error: 'Utilisateur introuvable.' });

          const wid = 'WRN-' + uid();
          const now = Date.now();
          await repo.createWarning({ id: wid, email: targetEmail, reason, issued_by: 'Admin', created_at: now });
          await repo.incrementUserWarnCount(targetEmail);
          await addNotif(targetEmail, 'security', 'Avertissement officiel ⚠', reason);
          await addSecLog(targetEmail, 'Avertissement administrateur reçu', 'Admin', clientIp, null);
          if (b.alertId) {
            await repo.updateSecurityAlert(b.alertId, { status: 'warned', resolved_by: 'Admin', updated_at: now });
          }
          await security.addAuditLog('USER_WARN', targetEmail, reason, clientIp);
          return json(res, 200, { ok: true, warningId: wid });
        }

        const userBanMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/ban$/);
        if (userBanMatch && req.method === 'POST') {
          const targetEmail = decodeURIComponent(userBanMatch[1]).toLowerCase();
          const b = await readBody(req);
          const u = await repo.getUserByEmail(targetEmail);
          if (!u) return json(res, 404, { error: 'Utilisateur introuvable.' });

          const shouldBan = b.banned !== undefined ? Boolean(b.banned) : !u.banned;
          const reason = String(b.reason || (shouldBan ? 'Banni pour multi-comptes / fraude sur appareil.' : 'Réactivation par administrateur')).trim();
          const now = Date.now();
          await repo.updateUser(targetEmail, { banned: shouldBan, ban_reason: shouldBan ? reason : null, banned_at: shouldBan ? now : null });
          if (shouldBan) {
            await repo.deleteUserSessions(targetEmail);
            await addNotif(targetEmail, 'security', 'Compte suspendu 🚫', reason);
            await addSecLog(targetEmail, `Compte banni (${reason})`, 'Admin', clientIp, null);
          } else {
            await addNotif(targetEmail, 'security', 'Compte rétabli ✅', 'Votre accès a été rétabli par l\u2019administrateur.');
            await addSecLog(targetEmail, 'Compte débanni par admin', 'Admin', clientIp, null);
          }
          if (b.alertId) {
            await repo.updateSecurityAlert(b.alertId, { status: 'banned', resolved_by: 'Admin', updated_at: now });
          }
          await security.addAuditLog(shouldBan ? 'USER_BAN' : 'USER_UNBAN', targetEmail, reason, clientIp);
          return json(res, 200, { ok: true, banned: shouldBan });
        }

        const revokeMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/revoke-sessions$/);
        if (revokeMatch && req.method === 'POST') {
          const targetEmail = decodeURIComponent(revokeMatch[1]).toLowerCase();
          await repo.deleteUserSessions(targetEmail);
          await addSecLog(targetEmail, 'Sessions révoquées par admin', 'Admin', clientIp, null);
          await security.addAuditLog('USER_REVOKE_SESSIONS', targetEmail, 'Déconnexion forcée de tous les appareils', clientIp);
          return json(res, 200, { ok: true });
        }

        const alertActionMatch = pathname.match(/^\/api\/admin\/alerts\/([^/]+)\/action$/);
        if (alertActionMatch && req.method === 'POST') {
          const alertId = alertActionMatch[1];
          const b = await readBody(req);
          const action = String(b.action || '');
          const alert = await repo.getSecurityAlertById(alertId);
          if (!alert) return json(res, 404, { error: 'Alerte introuvable.' });

          const emails = alert.emails || [];
          const now = Date.now();

          if (action === 'warn_all') {
            const msg = String(b.reason || 'Alerte multi-comptes : plusieurs comptes ont été détectés sur votre téléphone. Veuillez n\u2019utiliser qu\u2019un seul compte sous peine de bannissement.');
            for (const em of emails) {
              await repo.createWarning({ id: 'WRN-' + uid(), email: em, reason: msg, issued_by: 'Admin', created_at: now });
              await repo.incrementUserWarnCount(em);
              await addNotif(em, 'security', 'Avertissement multi-comptes ⚠', msg);
            }
            await repo.updateSecurityAlert(alertId, { status: 'warned', resolved_by: 'Admin', updated_at: now });
            await security.addAuditLog('ALERT_WARN_ALL', alertId, `Avertissement envoyé à ${emails.length} comptes`, clientIp);
          } else if (action === 'ban_duplicates' || action === 'ban_all') {
            const ordered = (await Promise.all(emails.map(em => repo.getUserByEmail(em))))
              .filter(Boolean)
              .sort((a, c) => a.created_at - c.created_at);
            const targets = action === 'ban_duplicates' ? ordered.slice(1) : ordered;
            const reason = String(b.reason || 'Multi-comptes non autorisés détectés sur le même appareil.');
            for (const t of targets) {
              await repo.updateUser(t.email, { banned: true, ban_reason: reason, banned_at: now });
              await repo.deleteUserSessions(t.email);
              await addSecLog(t.email, `Banni via alerte ${alertId}`, 'Admin', clientIp, null);
            }
            await repo.updateSecurityAlert(alertId, { status: 'banned', resolved_by: 'Admin', updated_at: now });
            await security.addAuditLog(action === 'ban_duplicates' ? 'ALERT_BAN_DUPS' : 'ALERT_BAN_ALL', alertId, `${targets.length} compte(s) banni(s)`, clientIp);
          } else if (action === 'dismiss') {
            await repo.updateSecurityAlert(alertId, { status: 'dismissed', resolved_by: 'Admin', updated_at: now });
            await security.addAuditLog('ALERT_DISMISS', alertId, 'Alerte classée sans suite', clientIp);
          } else {
            return json(res, 400, { error: 'Action alerte inconnue.' });
          }
          return json(res, 200, { ok: true });
        }

        const userActMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/toggle-activate$/);
        if (userActMatch && req.method === 'POST') {
          const targetEmail = decodeURIComponent(userActMatch[1]).toLowerCase();
          const u = await repo.getUserByEmail(targetEmail);
          if (!u) return json(res, 404, { error: 'Utilisateur introuvable.' });
          const next = !u.activated;
          await repo.updateUser(targetEmail, { activated: next, activated_at: next ? Date.now() : null });
          await addSecLog(targetEmail, next ? 'Activation validée par admin' : 'Désactivation par admin', 'Admin', clientIp, null);
          if (next) await addNotif(targetEmail, 'payment', 'Compte activé par l\u2019admin ✅', 'Votre compte est désormais actif.');
          await security.addAuditLog('USER_TOGGLE_ACTIVATE', targetEmail, `activated=${next ? 1 : 0}`, clientIp);
          return json(res, 200, { ok: true, activated: next });
        }

        const userCreditMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/adjust$/);
        if (userCreditMatch && req.method === 'POST') {
          const targetEmail = decodeURIComponent(userCreditMatch[1]).toLowerCase();
          const b = await readBody(req);
          const deltaFlx = Number(b.deltaFlx || 0);
          const reason = String(b.reason || 'Ajustement admin').trim();
          const u = await repo.getUserByEmail(targetEmail);
          if (!u || !Number.isFinite(deltaFlx) || deltaFlx === 0) return json(res, 400, { error: 'Paramètre invalide.' });
          const newBal = Math.max(0, r4(u.avail_flx + deltaFlx));
          await repo.updateUser(targetEmail, { avail_flx: newBal });
          await repo.createTx({
            id: 'TX-' + uid(), email: targetEmail, type: deltaFlx > 0 ? 'deposit' : 'fee',
            amount_flx: deltaFlx, val_fca: Math.round(Math.abs(deltaFlx) / cfg.flxPerFca),
            status: 'complété', note: reason, created_at: Date.now()
          });
          await addNotif(targetEmail, 'payment', 'Mise à jour du solde', `${deltaFlx > 0 ? '+' : ''}${Math.round(deltaFlx).toLocaleString('fr-FR')} FLX (${reason}).`);
          await security.addAuditLog('USER_ADJUST_BAL', targetEmail, `${deltaFlx} FLX (${reason})`, clientIp);
          return json(res, 200, { ok: true, avail_flx: newBal });
        }

        if (pathname === '/api/admin/config' && req.method === 'POST') {
          const b = await readBody(req);
          const updates = {};
          if (b.activationFee > 0) updates.activation_fee = Number(b.activationFee);
          if (b.flxPerFca > 0) updates.flx_per_fca = Number(b.flxPerFca);
          if (b.minWithdraw >= 0) updates.min_withdraw_flx = Number(b.minWithdraw);
          if (b.refBonus >= 0) updates.ref_bonus_flx = Number(b.refBonus);
          if (b.kRate > 0) updates.k_rate = Number(b.kRate);
          if (b.maxSessionsPerDay >= 1) updates.max_sessions_per_day = Math.floor(Number(b.maxSessionsPerDay));
          if (b.feexpayPayinFeePct >= 0) updates.feexpay_payin_fee_pct = Number(b.feexpayPayinFeePct);
          if (b.feexpayMomoPayoutPct >= 0) updates.feexpay_momo_payout_pct = Number(b.feexpayMomoPayoutPct);
          if (b.feexpayCardUemoaPct >= 0) updates.feexpay_card_uemoa_pct = Number(b.feexpayCardUemoaPct);
          if (b.feexpayCardIntlPct >= 0) updates.feexpay_card_intl_pct = Number(b.feexpayCardIntlPct);
          if (b.feexpayFeeBearer === 'user' || b.feexpayFeeBearer === 'operator') updates.feexpay_fee_bearer = b.feexpayFeeBearer;
          if (b.blockMultiAccountDevice !== undefined) updates.block_multi_account_device = b.blockMultiAccountDevice ? '1' : '0';
          if (b.maxAccountsPerDevice >= 1) updates.max_accounts_per_device = Math.floor(Number(b.maxAccountsPerDevice));
          if (b.maintenanceMode !== undefined) updates.maintenance_mode = b.maintenanceMode ? '1' : '0';
          if (b.newAdminEmail && /^\S+@\S+\.\S+$/.test(String(b.newAdminEmail).trim())) updates.admin_email = String(b.newAdminEmail).trim().toLowerCase();
          if (b.newAdminPassword && String(b.newAdminPassword).length >= 6) updates.admin_pass_hash = sha256(String(b.newAdminPassword));

          await repo.setConfigValues(updates);
          await security.addAuditLog('CONFIG_UPDATE', 'Paramètres', Object.keys(updates).join(', '), clientIp);
          return json(res, 200, { ok: true });
        }

        const exportMatch = pathname.match(/^\/api\/admin\/export\/(users|withdrawals|ip_logs)$/);
        if (exportMatch && req.method === 'GET') {
          const kind = exportMatch[1];
          const rows = await repo.exportRows(kind);
          let csv = '';
          if (kind === 'users') {
            csv = 'Nom,Email,Telephone,Active,Banni,Avertissements,CodeParrain,Parrain,SoldeFLX,AttenteFLX,TotalMineFLX,DerniereIP,DernierAppareil,DateCreation\n' +
              rows.map(r => [r.name, r.email, r.phone, r.activated ? 1 : 0, r.banned ? 1 : 0, r.warn_count, r.ref_code, r.referred_by, r.avail_flx, r.pending_flx, r.total_mined, r.last_ip, r.last_device_name, new Date(r.created_at).toISOString()].map(csvEscape).join(',')).join('\n');
          } else if (kind === 'withdrawals') {
            csv = 'ID,Email,Moyen,Destinataire,MontantFLX,FraisFluxFLX,FraisFeexPayFLX,NetFCFA,Statut,RefFeexPay,Date\n' +
              rows.map(r => [r.id, r.email, r.provider, r.phone, r.amount_flx, r.flux_fee_flx, r.gateway_fee_flx, r.net_fca, r.status, r.feexpay_ref, new Date(r.created_at).toISOString()].map(csvEscape).join(',')).join('\n');
          } else {
            csv = 'Email,Nom,Telephone,IP,Appareil,DeviceID,Action,Date\n' +
              rows.map(r => [r.email, r.name, r.phone, r.ip, r.device_name, r.device_id, r.action, new Date(r.created_at).toISOString()].map(csvEscape).join(',')).join('\n');
          }
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="flux-${kind}.csv"`
          });
          return res.end('\uFEFF' + csv);
        }

        return json(res, 404, { error: 'Route admin introuvable.' });
      }

      // ==================== USER AUTHENTICATED API ====================
      if (!ses.email) return json(res, 403, { error: 'Session utilisateur requise.' });
      const email = ses.email;
      const curUser = await repo.getUserByEmail(email);
      if (!curUser) return json(res, 401, { error: 'Compte introuvable.' });
      if (curUser.banned) {
        return json(res, 403, { error: `Compte banni : ${curUser.ban_reason || 'accès suspendu par l\u2019administrateur.'}`, banned: true });
      }

      if (pathname === '/api/me' && req.method === 'GET') {
        if (curUser.last_ip !== clientIp) {
          await security.recordAccessAndDetect({ email, action: 'session_ip_change', req, body: {} });
        }
        return json(res, 200, { state: await getUserState(email) });
      }

      if (pathname === '/api/auth/logout' && req.method === 'POST') {
        await addSecLog(email, 'Déconnexion', ses.device, clientIp, ses.device_id);
        await repo.deleteSession(ses.token);
        return json(res, 200, { ok: true });
      }

      const warnAckMatch = pathname.match(/^\/api\/warnings\/([^/]+)\/ack$/);
      if (warnAckMatch && req.method === 'POST') {
        await repo.ackWarning(warnAckMatch[1], email, Date.now());
        return json(res, 200, { state: await getUserState(email) });
      }

      if (pathname === '/api/profile' && req.method === 'POST') {
        const b = await readBody(req);
        const patch = {};
        if (b.name !== undefined) {
          const name = String(b.name).trim();
          const phone = String(b.phone || '').trim();
          if (name.length < 3) return json(res, 400, { error: 'Nom trop court.' });
          const pn = normPhone(phone);
          if (pn !== curUser.phone_norm) {
            const pChk = await security.validatePhoneSecurity(phone, { excludeEmail: email });
            if (!pChk.valid || !pChk.available) {
              return json(res, pChk.available === false ? 409 : 400, { error: pChk.reason || 'Numéro invalide.' });
            }
          }
          const dup = await repo.getUserByPhoneNorm(pn, email);
          if (dup) return json(res, 409, { error: 'Ce numéro est déjà utilisé.' });
          patch.name = name;
          patch.phone = phone;
          patch.phone_norm = pn;
        }
        if (b.avatar !== undefined) patch.avatar = b.avatar ? String(b.avatar) : null;
        if (b.settings !== undefined) patch.settings_json = b.settings;
        await repo.updateUser(email, patch);
        return json(res, 200, { state: await getUserState(email) });
      }

      if (pathname === '/api/auth/change-password' && req.method === 'POST') {
        const b = await readBody(req);
        if (curUser.pass_hash !== b.oldHash) return json(res, 400, { error: 'Mot de passe actuel incorrect.' });
        if (!b.newHash) return json(res, 400, { error: 'Nouveau mot de passe invalide.' });
        await repo.updateUser(email, { pass_hash: String(b.newHash) });
        await addSecLog(email, 'Mot de passe modifié', ses.device, clientIp, ses.device_id);
        await addNotif(email, 'security', 'Mot de passe modifié', 'Si ce n\u2019est pas vous, contactez l\u2019assistance immédiatement.');
        return json(res, 200, { state: await getUserState(email) });
      }

      if (pathname === '/api/notifs/read-all' && req.method === 'POST') {
        await repo.markAllNotifsRead(email);
        return json(res, 200, { state: await getUserState(email) });
      }

      // ==================== PAIEMENTS REELS (FEEXPAY + VALIDATION ADMIN) ====================
      if ((pathname === '/api/payments/activate' || pathname === '/api/activate') && req.method === 'POST') {
        const b = await readBody(req);
        if (curUser.activated) return json(res, 200, { state: await getUserState(email) });

        const prov = findProvider(b.provider || 'Orange Money');
        const payPhone = String(b.phone || curUser.phone || '').trim();
        const clientTxRef = String(b.txRef || '').trim();
        const fxInfo = feexpay.getStatusInfo();
        if (!fxInfo.configured && clientTxRef.length < 4) {
          return json(res, 400, { error: 'Saisissez la référence exacte de votre transaction Mobile Money pour validation.' });
        }
        if (prov.inputType === 'phone' && !/^[+\d][\d\s.-]{7,17}$/.test(payPhone)) {
          return json(res, 400, { error: 'Numéro payeur invalide.' });
        }

        const amountFca = cfg.activationFee;
        const feexFeePct = prov.category === 'card' ? cfg.feexpayCardUemoaPct : cfg.feexpayPayinFeePct;
        const feexpayFeeFca = Math.round(amountFca * feexFeePct / 100);
        const netMerchantFca = amountFca - feexpayFeeFca;
        const oid = 'PAY-' + uid();
        const now = Date.now();
        const callbackUrl = CFG.APP_URL ? `${CFG.APP_URL}/api/webhooks/feexpay` : '';

        const initRes = await feexpay.initiatePayin({
          orderId: oid,
          amountFca,
          provider: prov.id,
          phone: payPhone,
          description: `Activation FLUX (${curUser.ref_code})`,
          userEmail: email,
          userName: curUser.name,
          callbackUrl
        });

        if (initRes.status === 'failed') {
          return json(res, 400, { error: initRes.error || 'Échec de l\u2019initialisation FeexPay.' });
        }

        await repo.createPaymentOrder({
          id: oid, email, kind: 'activation', provider: prov.name, phone: payPhone,
          amount_fca: amountFca, feexpay_fee_fca: feexpayFeeFca, net_merchant_fca: netMerchantFca,
          flx_credit: 0, external_ref: initRes.reference || oid, client_tx_ref: clientTxRef || null,
          gateway: initRes.gateway, status: initRes.status, raw_response: initRes.raw || {},
          created_at: now, updated_at: now
        });

        if (initRes.status === 'paid') {
          await fulfillPaymentOrder(oid, { actor: 'FeexPay API', externalRef: initRes.reference, raw: initRes.raw });
        } else {
          await addNotif(
            email,
            'payment',
            'Paiement d\u2019activation enregistré ⏳',
            initRes.gateway === 'feexpay'
              ? `Confirmez le débit de ${amountFca.toLocaleString('fr-FR')} F CFA sur votre téléphone (${prov.name}).`
              : `Votre référence (${clientTxRef}) a été transmise à l\u2019administrateur pour validation.`
          );
        }

        return json(res, 201, {
          order: await repo.getPaymentOrderById(oid),
          paymentUrl: initRes.paymentUrl || null,
          state: await getUserState(email)
        });
      }

      if ((pathname === '/api/payments/deposit' || pathname === '/api/deposit') && req.method === 'POST') {
        const b = await readBody(req);
        const amountFca = Math.round(Number(b.amountFca || 0));
        if (!(amountFca >= 500)) return json(res, 400, { error: 'Montant minimum de dépôt : 500 F CFA.' });
        const prov = findProvider(b.provider || 'Orange Money');
        const payPhone = String(b.phone || curUser.phone || '').trim();
        const clientTxRef = String(b.txRef || '').trim();
        const fxInfo = feexpay.getStatusInfo();
        if (!fxInfo.configured && clientTxRef.length < 4) {
          return json(res, 400, { error: 'Saisissez la référence de votre transfert pour validation administrateur.' });
        }

        const feexFeePct = prov.category === 'card' ? cfg.feexpayCardUemoaPct : cfg.feexpayPayinFeePct;
        const feexpayFeeFca = Math.round(amountFca * feexFeePct / 100);
        const netMerchantFca = amountFca - feexpayFeeFca;
        const flxCredit = r4(amountFca * cfg.flxPerFca);
        const oid = 'DEP-' + uid();
        const now = Date.now();

        const initRes = await feexpay.initiatePayin({
          orderId: oid, amountFca, provider: prov.id, phone: payPhone,
          description: `Dépôt FLUX ${amountFca} F`, userEmail: email, userName: curUser.name,
          callbackUrl: CFG.APP_URL ? `${CFG.APP_URL}/api/webhooks/feexpay` : ''
        });
        if (initRes.status === 'failed') return json(res, 400, { error: initRes.error || 'Échec FeexPay.' });

        await repo.createPaymentOrder({
          id: oid, email, kind: 'deposit', provider: prov.name, phone: payPhone,
          amount_fca: amountFca, feexpay_fee_fca: feexpayFeeFca, net_merchant_fca: netMerchantFca,
          flx_credit: flxCredit, external_ref: initRes.reference || oid, client_tx_ref: clientTxRef || null,
          gateway: initRes.gateway, status: initRes.status, raw_response: initRes.raw || {},
          created_at: now, updated_at: now
        });

        if (initRes.status === 'paid') {
          await fulfillPaymentOrder(oid, { actor: 'FeexPay API', externalRef: initRes.reference, raw: initRes.raw });
        } else {
          await addNotif(email, 'payment', 'Dépôt en attente de vérification ⏳', `${amountFca.toLocaleString('fr-FR')} F CFA via ${prov.name} — en cours de confirmation.`);
        }

        return json(res, 201, {
          order: await repo.getPaymentOrderById(oid),
          paymentUrl: initRes.paymentUrl || null,
          state: await getUserState(email)
        });
      }

      const payCheckMatch = pathname.match(/^\/api\/payments\/([^/]+)\/check$/);
      if (payCheckMatch && req.method === 'POST') {
        const oid = payCheckMatch[1];
        const order = await repo.getPaymentOrderById(oid);
        if (!order || order.email !== email) return json(res, 404, { error: 'Commande introuvable.' });
        if (order.status === 'paid') return json(res, 200, { status: 'paid', state: await getUserState(email) });
        if (order.gateway === 'feexpay' && order.external_ref) {
          const st = await feexpay.checkPayinStatus(order.external_ref);
          if (st.configured && st.status === 'SUCCESSFUL') {
            await fulfillPaymentOrder(oid, { actor: 'FeexPay Poll', externalRef: order.external_ref, raw: st.data });
          } else if (st.configured && st.status === 'FAILED') {
            await repo.updatePaymentOrder(oid, { status: 'failed', updated_at: Date.now() });
          }
        }
        const refreshed = await repo.getPaymentOrderById(oid);
        return json(res, 200, { status: refreshed.status, state: await getUserState(email) });
      }

      // ==================== MINAGE 100% SERVEUR ====================
      if (pathname === '/api/mining/sync' && req.method === 'POST') {
        const b = await readBody(req);
        const curM = curUser.mining_json || {};
        const now = Date.now();
        if (curM.running) {
          const wantPaused = b.paused !== undefined ? Boolean(b.paused) : Boolean(b.mining?.paused);
          const nextM = { ...curM };
          if (wantPaused && !curM.paused) {
            nextM.paused = true;
            nextM.pausedAt = now;
          } else if (!wantPaused && curM.paused) {
            nextM.paused = false;
            nextM.pausedTotalMs = Number(curM.pausedTotalMs || 0) + Math.max(0, now - Number(curM.pausedAt || now));
            nextM.pausedAt = 0;
            nextM.lastTick = now;
          }
          await repo.updateUser(email, { mining_json: nextM });
        } else if (b.duration || b.mining?.duration) {
          const allowedDurs = [1800, 3600, 7200];
          const dur = allowedDurs.includes(Number(b.duration || b.mining?.duration)) ? Number(b.duration || b.mining?.duration) : 3600;
          await repo.updateUser(email, { mining_json: { ...curM, duration: dur } });
        }
        return json(res, 200, { ok: true, state: await getUserState(email) });
      }

      if (pathname === '/api/mining/start' && req.method === 'POST') {
        const b = await readBody(req);
        if (!curUser.activated) return json(res, 403, { error: 'Activez votre compte pour continuer.' });
        if (curUser.mining_json?.running) return json(res, 200, { state: await getUserState(email) });

        const todayStart = new Date().setHours(0, 0, 0, 0);
        const countToday = await repo.countMiningSessionsToday(email, todayStart);
        if (countToday >= cfg.maxSessionsPerDay) {
          return json(res, 429, { error: `Limite quotidienne atteinte (${cfg.maxSessionsPerDay} session par jour). Revenez demain.` });
        }
        const allowedDurs = [1800, 3600, 7200];
        const dur = allowedDurs.includes(Number(b.duration)) ? Number(b.duration) : 3600;
        const now = Date.now();
        const serverRate = Number(cfg.avgRate || 52);
        const m = {
          running: true, paused: false, startTs: now, lastTick: now,
          pausedAt: 0, pausedTotalMs: 0, elapsedMs: 0, duration: dur,
          rate: serverRate, sessionEarn: 0, samples: [],
          log: [{ t: now, txt: '⛏ Session démarrée sur serveur · limite 1 session/jour' }]
        };
        await repo.updateUser(email, { mining_json: m });
        return json(res, 200, { state: await getUserState(email) });
      }

      if (pathname === '/api/mining/finish' && req.method === 'POST') {
        const b = await readBody(req);
        if (!curUser.activated) return json(res, 403, { error: 'Compte non activé.' });
        const curM = curUser.mining_json || {};
        if (!curM.running) return json(res, 400, { error: 'Aucune session de minage active.' });

        const todayStart = new Date().setHours(0, 0, 0, 0);
        const countToday = await repo.countMiningSessionsToday(email, todayStart);
        if (countToday >= cfg.maxSessionsPerDay) {
          const resetM = { running: false, paused: false, startTs: 0, lastTick: 0, pausedAt: 0, pausedTotalMs: 0, elapsedMs: 0, duration: 3600, rate: cfg.avgRate || 52, sessionEarn: 0, samples: [], log: [] };
          await repo.updateUser(email, { mining_json: resetM });
          return json(res, 429, { error: 'Limite quotidienne déjà atteinte aujourd\u2019hui.' });
        }

        // Calcul 100 % autoritaire côté serveur à partir de startTs & pauses vérifiées
        const now = Date.now();
        const extraPauseMs = curM.paused && curM.pausedAt ? Math.max(0, now - Number(curM.pausedAt)) : 0;
        const activeMs = Math.max(0, now - Number(curM.startTs || now) - Number(curM.pausedTotalMs || 0) - extraPauseMs);
        const serverDurSec = Math.min(Number(curM.duration || 3600), Math.floor(activeMs / 1000));
        const serverRate = Number(curM.rate || cfg.avgRate || 52);
        const { level } = await getUserTierInfo(email, cfg);
        const earned = serverDurSec >= 1 ? r4(serverRate * serverDurSec * cfg.kRate * (1 + level.bonus)) : 0;

        if (earned > 0) {
          await repo.createMiningSession({
            id: 'MS-' + uid(), email, dur_sec: serverDurSec, earned_flx: earned, avg_rate: serverRate, created_at: now
          });
          await repo.createTx({
            id: 'TX-' + uid(), email, type: 'mining', amount_flx: earned,
            val_fca: r4(earned / cfg.flxPerFca), status: 'reglement',
            note: 'Session de minage' + (b.early ? ' (arrêt anticipé)' : ''),
            settle_at: now + 15000, created_at: now
          });
          await repo.adjustUserBalance(email, { pendingDelta: earned, minedDelta: earned });
          await repo.updateUser(email, { last_mining_day: dayKey(now) });
          await addNotif(email, 'payment', 'Session créditée ⛏', `${Math.round(earned).toLocaleString('fr-FR')} FLX ajoutés au solde en attente.`);
        }

        const resetM = {
          running: false, paused: false, startTs: 0, lastTick: 0, pausedAt: 0, pausedTotalMs: 0,
          elapsedMs: 0, duration: Number(b.nextDuration || curM.duration || 3600),
          rate: cfg.avgRate || 52, sessionEarn: 0, samples: [], log: []
        };
        await repo.updateUser(email, { mining_json: resetM });
        return json(res, 200, { serverDurSec, earned, state: await getUserState(email) });
      }

      // ==================== RETRAITS (TOUS LES 11 MOYENS + FRAIS FEEXPAY) ====================
      if (pathname === '/api/withdraw' && req.method === 'POST') {
        await repo.settleDuePendingTxs(email, Date.now());
        const b = await readBody(req);
        const u = await repo.getUserByEmail(email);
        if (!u || !u.activated) return json(res, 403, { error: 'Activez votre compte pour continuer.' });
        const { activeRefs, level } = await getUserTierInfo(email, cfg);
        if (activeRefs < 4) return json(res, 403, { error: `Aucun retrait avant 4 filleuls actifs (${activeRefs}/4).` });

        const amount = Math.round(Number(b.amount || 0) * 100) / 100;
        const prov = findProvider(b.provider || 'Orange Money');
        const cardZone = b.cardZone === 'intl' ? 'intl' : 'uemoa';

        let destination = '';
        let recipientMeta = {};
        if (prov.category === 'card') {
          const masked = maskCardPan(b.cardNumber || b.phone);
          const holder = String(b.holderName || u.name || '').trim();
          if (!masked) return json(res, 400, { error: 'Numéro de carte Visa / Mastercard invalide (12 à 19 chiffres).' });
          if (holder.length < 3) return json(res, 400, { error: 'Nom du titulaire de la carte requis.' });
          destination = masked;
          recipientMeta = { holderName: holder, cardZone };
        } else {
          const phone = String(b.phone || '').trim();
          if (!/^[+\d][\d\s.-]{7,17}$/.test(phone)) return json(res, 400, { error: 'Numéro de téléphone / portefeuille invalide.' });
          destination = phone;
          recipientMeta = { networkCode: prov.networkCode };
        }

        if (!(amount >= cfg.minWithdraw)) {
          return json(res, 400, { error: `Montant minimum : ${cfg.minWithdraw.toLocaleString('fr-FR')} FLX (${Math.round(cfg.minWithdraw / cfg.flxPerFca).toLocaleString('fr-FR')} F CFA).` });
        }
        if (amount > u.avail_flx) return json(res, 400, { error: 'Solde disponible insuffisant.' });

        const usedFlx = await repo.sumWeekUsedFlx(email, weekStartTs());
        if (Number.isFinite(level.ceil) && usedFlx + amount > level.ceil) {
          return json(res, 400, { error: `Plafond hebdomadaire ${level.id} dépassé (${level.ceilFca.toLocaleString('fr-FR')} F/sem · ${level.ceil.toLocaleString('fr-FR')} FLX).` });
        }

        const fluxFeeFlx = r4(amount * level.fee / 100);
        const gatewayFeePct = getFeexPayFeePct(prov, cfg, cardZone);
        const gatewayFeeFlx = r4(amount * gatewayFeePct / 100);
        const gatewayFeeFca = r4(gatewayFeeFlx / cfg.flxPerFca);
        const totalUserFeeFlx = cfg.feexpayFeeBearer === 'user' ? r4(fluxFeeFlx + gatewayFeeFlx) : fluxFeeFlx;
        const netFlx = r4(amount - totalUserFeeFlx);
        const amountFca = r4(amount / cfg.flxPerFca);
        const netFca = r4(netFlx / cfg.flxPerFca);

        const wid = 'WD-' + uid();
        const now = Date.now();
        await security.recordAccessAndDetect({ email, action: 'withdraw_request', req, body: b });

        await repo.adjustUserBalance(email, { availDelta: -amount });
        await repo.createWithdrawal({
          id: wid, email, amount_flx: amount, fee_flx: totalUserFeeFlx, flux_fee_flx: fluxFeeFlx,
          gateway_fee_flx: gatewayFeeFlx, gateway_fee_fca: gatewayFeeFca, gateway_fee_pct: gatewayFeePct,
          net_flx: netFlx, amount_fca: amountFca, net_fca: netFca, provider: prov.name, phone: destination,
          card_zone: prov.category === 'card' ? cardZone : null, recipient_meta: JSON.stringify(recipientMeta),
          status: 'pending', admin_note: 'En attente de validation admin (24h à 48h max)', created_at: now, updated_at: now
        });
        await repo.createTx({
          id: 'TX-' + uid(), email, type: 'withdraw', amount_flx: -amount, val_fca: amountFca,
          status: 'en attente', note: `Retrait ${prov.name} · ${destination} (FeexPay ${gatewayFeePct}% + FLUX ${level.fee}%)`,
          wd_id: wid, created_at: now
        });
        await addNotif(
          email, 'payment', 'Demande de retrait envoyée ⏳',
          `Net estimé : ${Math.round(netFca).toLocaleString('fr-FR')} F CFA via ${prov.name} (Frais FeexPay ${gatewayFeePct} % + FLUX ${level.fee} %) — validation admin sous 24h à 48h.`
        );
        return json(res, 201, { state: await getUserState(email) });
      }

      const cancelMatch = pathname.match(/^\/api\/withdraw\/([^/]+)\/cancel$/);
      if (cancelMatch && req.method === 'POST') {
        const wid = cancelMatch[1];
        const w = await repo.getWithdrawalById(wid);
        if (!w || w.email !== email || w.status !== 'pending') {
          return json(res, 400, { error: 'Annulation impossible (demande déjà prise en charge).' });
        }
        await repo.updateWithdrawal(wid, { status: 'cancelled', updated_at: Date.now() });
        await repo.updateTxStatusByWdId(wid, 'échoué');
        await repo.adjustUserBalance(email, { availDelta: w.amount_flx });
        await addNotif(email, 'payment', 'Retrait annulé', `${Math.round(w.amount_flx).toLocaleString('fr-FR')} FLX remboursés sur votre solde disponible.`);
        return json(res, 200, { state: await getUserState(email) });
      }

      return json(res, 404, { error: 'Endpoint introuvable.' });
    }

    // ==================== STATIC FILES ====================
    const relPath = pathname === '/' ? '/index.html' : (pathname === '/admin' || pathname === '/admin/' ? '/admin.html' : pathname);
    const filePath = path.join(CFG.ROOT, relPath);
    const blockedPrefixes = [CFG.DATA_DIR, path.join(CFG.ROOT, 'src'), path.join(CFG.ROOT, 'supabase'), path.join(CFG.ROOT, 'api'), path.join(CFG.ROOT, 'scripts')];
    const forbiddenNames = ['.env', '.env.example', 'server.js', 'package.json', 'vercel.json', 'DEPLOYMENT.md', 'PASSATION_DEVELOPPEUR.md'];
    if (
      !filePath.startsWith(CFG.ROOT) ||
      blockedPrefixes.some(p => filePath.startsWith(p)) ||
      forbiddenNames.includes(path.basename(filePath))
    ) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not found');
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
        'Cache-Control': 'no-cache'
      });
      res.end(data);
    });
  } catch (err) {
    console.error(err);
    json(res, 500, { error: err.message || 'Erreur serveur interne.' });
  }
}

const server = http.createServer(handleRequest);

if (require.main === module) {
  server.listen(CFG.PORT, CFG.HOST, () => {
    console.log(`FLUX Backend [${repo.provider.toUpperCase()}] + FeexPay (${feexpay.getStatusInfo().env}) running at http://${CFG.HOST}:${CFG.PORT}`);
    console.log(`Admin Console available at http://${CFG.HOST}:${CFG.PORT}/admin.html`);
  });
}

module.exports = { server, handleRequest };
