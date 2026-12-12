'use strict';

const crypto = require('crypto');
const repo = require('../db/repo');

const uid = (p = '') => p + crypto.randomBytes(4).toString('hex').toUpperCase();

function getClientIp(req) {
  const fwd = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || '';
  let ip = Array.isArray(fwd) ? fwd[0] : String(fwd).split(',')[0].trim();
  if (!ip) ip = req.socket?.remoteAddress || '127.0.0.1';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') ip = '127.0.0.1';
  return ip.slice(0, 64);
}

function parseUaSummary(ua) {
  const u = String(ua || '');
  const os = /iPhone|iPad|iPod/i.test(u)
    ? 'iOS'
    : /Android/i.test(u)
      ? 'Android'
      : /Windows/i.test(u)
        ? 'Windows'
        : /Mac OS/i.test(u)
          ? 'macOS'
          : /Linux/i.test(u)
            ? 'Linux'
            : 'Appareil';
  const browser = /Edg\//.test(u)
    ? 'Edge'
    : /OPR\//.test(u)
      ? 'Opera'
      : /Chrome\//.test(u)
        ? 'Chrome'
        : /Firefox\//.test(u)
          ? 'Firefox'
          : /Safari\//.test(u)
            ? 'Safari'
            : 'Navigateur';
  return { os, browser };
}

function parseDevicePayload(body = {}, req) {
  const ua = String(req?.headers?.['user-agent'] || '').slice(0, 300);
  const parsed = parseUaSummary(ua);
  const meta = (body && typeof body.deviceMeta === 'object' && body.deviceMeta) || {};
  const deviceName = String(body.device || meta.name || `${parsed.os} · ${parsed.browser}`).slice(0, 100);
  const rawId = String(body.deviceId || meta.id || req?.headers?.['x-device-id'] || '').trim();
  const deviceId = rawId
    ? rawId.slice(0, 80)
    : 'UA-' + crypto.createHash('sha1').update(`${ua}|${meta.screen || ''}`).digest('hex').slice(0, 16);

  return {
    deviceId,
    deviceName,
    os: String(meta.os || parsed.os).slice(0, 40),
    browser: String(meta.browser || parsed.browser).slice(0, 40),
    screen: String(meta.screen || '').slice(0, 40),
    userAgent: ua
  };
}

// Simple rate limiter (sliding window per IP + route key)
const rateBuckets = new Map();
function checkRateLimit(key, maxHits = 30, windowMs = 60000) {
  const now = Date.now();
  const arr = (rateBuckets.get(key) || []).filter(ts => now - ts < windowMs);
  if (arr.length >= maxHits) return false;
  arr.push(now);
  rateBuckets.set(key, arr);
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) {
      if (!v.length || now - v[v.length - 1] > windowMs) rateBuckets.delete(k);
    }
  }
  return true;
}

async function addAuditLog(action, target, details, ip = '127.0.0.1') {
  await repo.createAuditLog({
    action,
    target: target || null,
    details: details || null,
    ip,
    created_at: Date.now()
  });
}

async function upsertMultiAccountAlert({ alertType, deviceId, ip, emails, deviceName, now }) {
  const uniqueEmails = [...new Set(emails)];
  if (uniqueEmails.length < 2) return null;

  const users = (await Promise.all(uniqueEmails.map(em => repo.getUserByEmail(em)))).filter(Boolean);
  if (users.length < 2) return null;

  const summaryNames = users.map(u => `${u.name} (${u.phone})`).join(', ');
  const details =
    alertType === 'MULTI_ACCOUNT_DEVICE'
      ? `${users.length} comptes détectés sur le même appareil (${deviceName || deviceId}) · IP ${ip} : ${summaryNames}`
      : `${users.length} comptes détectés sur la même adresse IP (${ip}) : ${summaryNames}`;

  const keyVal = alertType === 'MULTI_ACCOUNT_DEVICE' ? deviceId : ip;
  const existing = await repo.findOpenAlert(alertType, keyVal);

  if (existing) {
    await repo.updateSecurityAlert(existing.id, {
      ip,
      emails_json: uniqueEmails,
      accounts_count: users.length,
      details,
      severity: users.length >= 3 ? 'critical' : 'high',
      status: 'open',
      updated_at: now
    });
    return existing.id;
  }

  const alertId = 'ALT-' + uid();
  await repo.createSecurityAlert({
    id: alertId,
    alert_type: alertType,
    severity: users.length >= 3 ? 'critical' : 'high',
    device_id: deviceId || null,
    ip: ip || null,
    emails_json: uniqueEmails,
    accounts_count: users.length,
    details,
    status: 'open',
    created_at: now,
    updated_at: now
  });
  return alertId;
}

/**
 * Enregistre l'IP + l'empreinte appareil de l'utilisateur et génère une alerte
 * si 2 comptes ou plus partagent le même téléphone/appareil (ou >= 2 comptes sur une même IP en inscription).
 */
async function recordAccessAndDetect({ email, action, req, body }) {
  const now = Date.now();
  const ip = getClientIp(req);
  const dev = parseDevicePayload(body, req);

  await repo.updateUser(email, {
    last_ip: ip,
    last_device_id: dev.deviceId,
    last_device_name: dev.deviceName
  });

  await repo.upsertUserDevice({
    email,
    device_id: dev.deviceId,
    device_name: dev.deviceName,
    os: dev.os,
    browser: dev.browser,
    screen: dev.screen,
    user_agent: dev.userAgent,
    first_ip: ip,
    last_ip: ip,
    first_seen: now,
    last_seen: now
  });

  await repo.createIpLog({
    email,
    ip,
    device_id: dev.deviceId,
    device_name: dev.deviceName,
    action,
    user_agent: dev.userAgent,
    created_at: now
  });

  const devEmails = await repo.getDistinctEmailsByDeviceId(dev.deviceId);
  let deviceAlertId = null;
  if (devEmails.length >= 2) {
    deviceAlertId = await upsertMultiAccountAlert({
      alertType: 'MULTI_ACCOUNT_DEVICE',
      deviceId: dev.deviceId,
      ip,
      emails: devEmails,
      deviceName: dev.deviceName,
      now
    });
  }

  const isLocal = ip === '127.0.0.1' || ip === '::1';
  const ipThreshold = isLocal ? 999999 : 2;
  const ipEmails = await repo.getDistinctEmailsByIp(ip);
  let ipAlertId = null;
  if (ipEmails.length >= ipThreshold) {
    ipAlertId = await upsertMultiAccountAlert({
      alertType: 'MULTI_ACCOUNT_IP',
      deviceId: dev.deviceId,
      ip,
      emails: ipEmails,
      deviceName: dev.deviceName,
      now
    });
  }

  return { ip, dev, deviceAccountsCount: devEmails.length, deviceAlertId, ipAlertId };
}

async function checkDeviceBeforeRegister({ req, body, cfg }) {
  const dev = parseDevicePayload(body, req);
  const existing = await repo.getDistinctEmailsByDeviceId(dev.deviceId);
  const maxAllowed = Math.max(1, Number(cfg.maxAccountsPerDevice || 1));
  if (cfg.blockMultiAccountDevice && existing.length >= maxAllowed) {
    return {
      blocked: true,
      count: existing.length,
      deviceId: dev.deviceId,
      error: `Création bloquée : cet appareil possède déjà ${existing.length} compte(s). Un seul compte par appareil est autorisé.`
    };
  }
  return { blocked: false, count: existing.length, deviceId: dev.deviceId };
}

const COUNTRY_DIAL_RULES = [
  { code: '229', country: 'Bénin', minLen: 8, maxLen: 10 },
  { code: '225', country: 'Côte d’Ivoire', minLen: 10, maxLen: 10 },
  { code: '228', country: 'Togo', minLen: 8, maxLen: 8 },
  { code: '221', country: 'Sénégal', minLen: 9, maxLen: 9 },
  { code: '226', country: 'Burkina Faso', minLen: 8, maxLen: 8 },
  { code: '223', country: 'Mali', minLen: 8, maxLen: 8 },
  { code: '227', country: 'Niger', minLen: 8, maxLen: 8 },
  { code: '242', country: 'Congo', minLen: 9, maxLen: 9 },
  { code: '243', country: 'RD Congo', minLen: 9, maxLen: 9 },
  { code: '237', country: 'Cameroun', minLen: 9, maxLen: 9 },
  { code: '241', country: 'Gabon', minLen: 7, maxLen: 8 },
  { code: '224', country: 'Guinée', minLen: 9, maxLen: 9 },
  { code: '212', country: 'Maroc', minLen: 9, maxLen: 9 },
  { code: '33', country: 'France', minLen: 9, maxLen: 9 }
];

function normalizePhoneSecurity(raw) {
  let s = String(raw || '').trim().replace(/[\s().-]+/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  return s;
}

function isDummyDigits(digits) {
  if (!digits || digits.length < 7) return true;
  if (/^(\d)\1{6,}$/.test(digits)) return true; // ex: 00000000, 77777777
  const tail = digits.slice(-8);
  if (/^(\d)\1+$/.test(tail)) return true;
  if ('0123456789012345'.includes(tail) || '9876543210987654'.includes(tail)) return true;
  if (new Set(tail).size <= 2 && tail.length >= 8) return true;
  return false;
}

/**
 * Vérification de sécurité complète sur le numéro de téléphone :
 *  - Format international (+indicatif) ou national valide
 *  - Contrôle longueur exacte par pays (Bénin, CI, Togo, Sénégal, Burkina, Mali, Niger, Congo, Cameroun...)
 *  - Rejet des numéros fictifs/séquentiels/répétitifs
 *  - Vérification d'unicité en base (doublons refusés)
 *  - Hook optionnel vers API externe de lookup opérateur (si PHONE_LOOKUP_API_URL défini)
 */
async function validatePhoneSecurity(rawPhone, { excludeEmail = null } = {}) {
  const normalized = normalizePhoneSecurity(rawPhone);
  const digits = normalized.replace(/[^\d]/g, '');

  if (!/^\+?\d{8,15}$/.test(normalized) || digits.length < 8 || digits.length > 15) {
    return { valid: false, available: false, normalized, reason: 'Format invalide : incluez l\u2019indicatif pays (ex: +225, +229, +228, +221).' };
  }

  let matchedCountry = null;
  if (normalized.startsWith('+')) {
    const restAll = digits;
    for (const r of COUNTRY_DIAL_RULES) {
      if (restAll.startsWith(r.code)) {
        matchedCountry = r;
        const nsn = restAll.slice(r.code.length);
        if (nsn.length < r.minLen || nsn.length > r.maxLen) {
          return {
            valid: false,
            available: false,
            normalized,
            country: r.country,
            reason: `Numéro ${r.country} invalide (+${r.code} attend ${r.minLen === r.maxLen ? r.minLen : r.minLen + ' à ' + r.maxLen} chiffres).`
          };
        }
        if (isDummyDigits(nsn)) {
          return { valid: false, available: false, normalized, country: r.country, reason: 'Numéro fictif ou répétitif refusé par la sécurité.' };
        }
        break;
      }
    }
  }

  if (!matchedCountry && isDummyDigits(digits)) {
    return { valid: false, available: false, normalized, reason: 'Numéro fictif ou invalide détecté.' };
  }

  const existing = await repo.getUserByPhoneNorm(normalized, excludeEmail);

  if (existing) {
    return {
      valid: true,
      exists: true,
      available: false,
      normalized,
      country: matchedCountry ? matchedCountry.country : null,
      reason: 'Ce numéro existe déjà et est associé à un autre compte.'
    };
  }

  // Optionnel : vérification HLR/opérateur en temps réel si PHONE_LOOKUP_API_URL est configuré dans .env
  const lookupUrl = process.env.PHONE_LOOKUP_API_URL || '';
  const lookupKey = process.env.PHONE_LOOKUP_API_KEY || '';
  if (lookupUrl && lookupKey) {
    try {
      const target = lookupUrl.replace('{phone}', encodeURIComponent(normalized)).replace('{key}', encodeURIComponent(lookupKey));
      const resp = await fetch(target, { headers: { Accept: 'application/json' } });
      if (resp.ok) {
        const info = await resp.json().catch(() => ({}));
        if (info.valid === false) {
          return { valid: false, exists: false, available: false, normalized, reason: 'Numéro introuvable chez l\u2019opérateur téléphonique.' };
        }
      }
    } catch {
      // Fallback gracieux si le fournisseur externe est temporairement indisponible
    }
  }

  return {
    valid: true,
    exists: false,
    available: true,
    normalized,
    country: matchedCountry ? matchedCountry.country : 'International'
  };
}

module.exports = {
  getClientIp,
  parseDevicePayload,
  checkRateLimit,
  addAuditLog,
  recordAccessAndDetect,
  checkDeviceBeforeRegister,
  normalizePhoneSecurity,
  validatePhoneSecurity
};
