'use strict';

const CFG = require('../config');

function isConfigured() {
  return Boolean(CFG.MAIL.resendApiKey || CFG.MAIL.brevoApiKey || CFG.MAIL.otpWebhookUrl);
}

function getProviderName() {
  if (CFG.MAIL.resendApiKey) return 'resend';
  if (CFG.MAIL.brevoApiKey) return 'brevo';
  if (CFG.MAIL.otpWebhookUrl) return 'webhook';
  return 'none';
}

/**
 * Envoie un code OTP à 6 chiffres pour réinitialiser le mot de passe.
 * Supporte Resend API, Brevo API, ou Webhook SMS/E-mail personnalisé.
 */
async function sendResetOtp({ email, phone, name, otp }) {
  const subject = 'FLUX — Code de vérification (réinitialisation)';
  const textBody =
    `Bonjour ${name || ''},\n\n` +
    `Votre code de sécurité FLUX est : ${otp}\n` +
    `Ce code expire dans 10 minutes. Ne le partagez avec personne.\n\n` +
    `Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.`;

  const htmlBody =
    `<div style="font-family:sans-serif;max-width:460px;margin:0 auto;padding:20px;background:#0b0f0c;color:#f2fff0;border-radius:14px">` +
    `<h2 style="margin:0 0 10px;color:#A6FF00">FLUX · Vérification</h2>` +
    `<p style="font-size:14px;line-height:1.5">Bonjour <b>${String(name || '').replace(/[<>&]/g, '')}</b>,<br>Voici votre code OTP à usage unique (valable 10 minutes) :</p>` +
    `<div style="font-size:28px;font-weight:800;letter-spacing:8px;text-align:center;padding:16px;margin:16px 0;background:#141a16;border-radius:12px;color:#A6FF00">${otp}</div>` +
    `<p style="font-size:12px;color:#9aa89c">Ne communiquez jamais ce code à un tiers.</p></div>`;

  if (CFG.MAIL.resendApiKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${CFG.MAIL.resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: CFG.MAIL.from,
        to: [email],
        subject,
        text: textBody,
        html: htmlBody
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.message || `Resend HTTP ${res.status}` };
    return { ok: true, provider: 'resend', id: data.id || null };
  }

  if (CFG.MAIL.brevoApiKey) {
    const fromMatch = CFG.MAIL.from.match(/^(.*)<([^>]+)>$/);
    const sender = fromMatch
      ? { name: fromMatch[1].trim(), email: fromMatch[2].trim() }
      : { name: 'FLUX Security', email: CFG.MAIL.from };
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': CFG.MAIL.brevoApiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        sender,
        to: [{ email, name: name || email }],
        subject,
        textContent: textBody,
        htmlContent: htmlBody
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.message || `Brevo HTTP ${res.status}` };
    return { ok: true, provider: 'brevo', id: data.messageId || null };
  }

  if (CFG.MAIL.otpWebhookUrl) {
    const res = await fetch(CFG.MAIL.otpWebhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(CFG.MAIL.otpWebhookToken ? { Authorization: `Bearer ${CFG.MAIL.otpWebhookToken}` } : {})
      },
      body: JSON.stringify({ email, phone, name, otp, subject, text: textBody })
    });
    if (!res.ok) return { ok: false, error: `OTP Webhook HTTP ${res.status}` };
    return { ok: true, provider: 'webhook' };
  }

  const isProd = CFG.NODE_ENV === 'production' || CFG.FEEXPAY.env === 'live';
  if (isProd) {
    return {
      ok: false,
      error: 'Service d’envoi OTP non configuré (renseignez RESEND_API_KEY, BREVO_API_KEY ou OTP_WEBHOOK_URL dans .env).'
    };
  }

  console.log(`[FLUX OTP DEV] ${email} (${phone}) -> Code OTP: ${otp}`);
  return { ok: true, provider: 'dev_console', devOtp: otp };
}

module.exports = {
  isConfigured,
  getProviderName,
  sendResetOtp
};
