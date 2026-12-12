'use strict';

const crypto = require('crypto');
const { FEEXPAY } = require('../config');
const { findProvider } = require('../providers');

function getBaseUrl() {
  return FEEXPAY.env === 'live'
    ? 'https://api.feexpay.me'
    : 'https://sandbox-api.feexpay.me';
}

function getStatusInfo() {
  const hasApiKey = Boolean(FEEXPAY.apiKey && FEEXPAY.apiKey.trim());
  const hasShopId = Boolean(FEEXPAY.shopId && FEEXPAY.shopId.trim());
  const hasWebhookSecret = Boolean(FEEXPAY.webhookSecret && FEEXPAY.webhookSecret.trim());
  return {
    configured: hasApiKey && hasShopId,
    env: FEEXPAY.env,
    baseUrl: getBaseUrl(),
    hasApiKey,
    hasShopId,
    hasWebhookSecret,
    fallbackManual: FEEXPAY.fallbackManual,
    shopIdMasked: hasShopId ? `${FEEXPAY.shopId.slice(0, 6)}…${FEEXPAY.shopId.slice(-4)}` : null
  };
}

async function feexRequest(endpoint, { method = 'GET', body = null } = {}) {
  if (!FEEXPAY.apiKey) throw new Error('Clé API FeexPay (FEEXPAY_API_KEY) non configurée.');
  const url = `${getBaseUrl()}${endpoint}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${FEEXPAY.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { rawText: text }; }
  return { ok: res.ok, status: res.status, data: json };
}

/**
 * Initie un encaissement (Pay-in / Request To Pay) via FeexPay API.
 * Si les clés API FeexPay ne sont pas encore renseignées, retourne un flux de validation manuelle
 * réelle côté administrateur (zéro activation fictive).
 */
async function initiatePayin({ orderId, amountFca, provider, phone, description, userEmail, userName, callbackUrl }) {
  const p = findProvider(provider);
  const info = getStatusInfo();

  if (!info.configured) {
    return {
      gateway: 'manual_momo',
      status: 'awaiting_admin',
      reference: orderId,
      message: 'Passerelle FeexPay en attente de clé API : demande soumise pour vérification administrateur.',
      raw: { provider: p.name, amountFca }
    };
  }

  const cleanPhone = String(phone || '').replace(/[^\d]/g, '');
  const payload = {
    shop: FEEXPAY.shopId,
    amount: Math.round(Number(amountFca)),
    phoneNumber: cleanPhone,
    description: description || `FLUX ${orderId}`,
    firstName: String(userName || 'Client').split(' ')[0],
    lastName: String(userName || 'FLUX').split(' ').slice(1).join(' ') || 'FLUX',
    email: userEmail,
    callback_info: { orderId, email: userEmail, provider: p.id },
    ...(callbackUrl ? { urlCallback: callbackUrl } : {})
  };

  try {
    const r = await feexRequest(p.payinEndpoint, { method: 'POST', body: payload });
    if (!r.ok) {
      return {
        gateway: 'feexpay',
        status: 'failed',
        reference: r.data?.reference || orderId,
        error: r.data?.message || r.data?.error || `FeexPay HTTP ${r.status}`,
        raw: r.data
      };
    }
    const ref = r.data?.reference || r.data?.transaction_id || r.data?.id || orderId;
    const st = String(r.data?.status || 'PENDING').toUpperCase();
    return {
      gateway: 'feexpay',
      status: st === 'SUCCESSFUL' ? 'paid' : 'pending',
      reference: ref,
      paymentUrl: r.data?.payment_url || r.data?.url || null,
      raw: r.data
    };
  } catch (err) {
    return {
      gateway: 'feexpay',
      status: 'failed',
      reference: orderId,
      error: err.message,
      raw: { exception: err.message }
    };
  }
}

async function checkPayinStatus(reference) {
  if (!getStatusInfo().configured) {
    return { configured: false, status: 'UNKNOWN' };
  }
  const r = await feexRequest(`/api/transactions/public/single/status/${encodeURIComponent(reference)}`);
  return {
    configured: true,
    ok: r.ok,
    status: String(r.data?.status || 'PENDING').toUpperCase(),
    data: r.data
  };
}

/**
 * Initie un décaissement (Payout) vers Mobile Money ou Carte via FeexPay API.
 */
async function initiatePayout({ withdrawal, recipientMeta = {} }) {
  const info = getStatusInfo();
  if (!info.configured) {
    throw new Error('Clés FeexPay non configurées dans .env (FEEXPAY_API_KEY & FEEXPAY_SHOP_ID requis pour le versement automatique).');
  }

  const p = findProvider(withdrawal.provider);
  const cleanRecipient = String(withdrawal.phone || '').replace(/[^\d]/g, '');
  const payload = {
    shop: FEEXPAY.shopId,
    amount: Math.round(Number(withdrawal.net_fca)),
    phoneNumber: cleanRecipient,
    network: p.networkCode,
    motif: `Retrait FLUX ${withdrawal.id}`,
    custom_id: withdrawal.id,
    callback_info: { withdrawalId: withdrawal.id, email: withdrawal.email, provider: p.id },
    ...(p.category === 'card' ? { cardZone: withdrawal.card_zone || 'uemoa', holderName: recipientMeta.holderName || '' } : {})
  };

  const r = await feexRequest(p.payoutEndpoint, { method: 'POST', body: payload });
  if (!r.ok) {
    const errMsg = r.data?.message || r.data?.error || `FeexPay Payout HTTP ${r.status}`;
    return { ok: false, error: errMsg, status: r.status, raw: r.data };
  }
  return {
    ok: true,
    reference: r.data?.reference || r.data?.id || withdrawal.id,
    status: String(r.data?.status || 'PENDING').toUpperCase(),
    raw: r.data
  };
}

async function checkPayoutStatus(reference) {
  if (!getStatusInfo().configured) return { configured: false, status: 'UNKNOWN' };
  const r = await feexpayRequest(`/api/payouts/status/public/${encodeURIComponent(reference)}`);
  return {
    configured: true,
    ok: r.ok,
    status: String(r.data?.status || 'PENDING').toUpperCase(),
    data: r.data
  };
}

/**
 * Vérifie la signature HMAC du webhook FeexPay (secret préfixé fxp_whsec_...).
 */
function verifyWebhookSignature(rawBody, headers = {}) {
  const secret = FEEXPAY.webhookSecret;
  if (!secret) return { valid: false, reason: 'FEEXPAY_WEBHOOK_SECRET non défini' };

  const sigHeader =
    headers['x-feexpay-signature'] ||
    headers['feexpay-signature'] ||
    headers['x-signature'] ||
    '';

  if (!sigHeader) return { valid: false, reason: 'En-tête signature absent' };

  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  const candidates = String(sigHeader)
    .split(',')
    .map(part => part.trim())
    .map(part => (part.startsWith('v1=') ? part.slice(3) : part));

  for (const cand of candidates) {
    if (!/^[0-9a-f]+$/i.test(cand) || cand.length !== expectedHex.length) continue;
    const candBuf = Buffer.from(cand, 'hex');
    if (crypto.timingSafeEqual(expectedBuf, candBuf)) {
      return { valid: true, deliveryId: headers['x-feexpay-delivery-id'] || null };
    }
  }
  return { valid: false, reason: 'Signature HMAC invalide', deliveryId: headers['x-feexpay-delivery-id'] || null };
}

module.exports = {
  getBaseUrl,
  getStatusInfo,
  initiatePayin,
  checkPayinStatus,
  initiatePayout,
  checkPayoutStatus,
  verifyWebhookSignature
};
