'use strict';

const crypto = require('crypto');
const repo = require('../db/repo');

const uid = (p = '') => p + crypto.randomBytes(4).toString('hex').toUpperCase();
const r4 = (n) => Math.round(Number(n || 0) * 1e4) / 1e4;

function buildLevels(cfg) {
  const f = cfg.flxPerFca;
  return [
    { id: 'L1', tier: 'l1', name: 'Starter', minRefs: 4, ceilFca: 10000, ceil: 10000 * f, fee: 2.5, bonus: 0 },
    { id: 'L2', tier: 'l2', name: 'Progression', minRefs: 12, ceilFca: 25000, ceil: 25000 * f, fee: 2.2, bonus: 0.05 },
    { id: 'L3', tier: 'l3', name: 'Performance', minRefs: 30, ceilFca: 60000, ceil: 60000 * f, fee: 2.0, bonus: 0.10 },
    { id: 'L4', tier: 'l4', name: 'Élite', minRefs: 80, ceilFca: 150000, ceil: 150000 * f, fee: 1.8, bonus: 0.15 },
    { id: 'L5', tier: 'l5', name: 'Apex', minRefs: 200, ceilFca: Infinity, ceil: Infinity, fee: 1.5, bonus: 0.20 }
  ];
}

async function getUserTierInfo(email, cfg) {
  const user = await repo.getUserByEmail(email);
  if (!user) {
    return { activeRefs: 0, level: { id: 'L0', name: 'Verrouillé', minRefs: 0, ceilFca: 0, ceil: 0, fee: 2.5, bonus: 0 } };
  }
  const activeRefs = await repo.countActiveInvited(user.ref_code);
  const levels = buildLevels(cfg);
  let level = { id: 'L0', name: 'Verrouillé', minRefs: 0, ceilFca: 0, ceil: 0, fee: 2.5, bonus: 0 };
  for (const l of levels) if (activeRefs >= l.minRefs) level = l;
  return { activeRefs, level };
}

async function addNotif(email, type, title, body) {
  await repo.createNotif({
    id: uid('N'),
    email,
    type,
    title,
    body,
    created_at: Date.now()
  });
}

async function addSecLog(email, event, device, ip = null, deviceId = null) {
  await repo.createSecurityLog({
    email,
    event,
    device: device || 'Web',
    ip,
    device_id: deviceId,
    created_at: Date.now()
  });
}

/**
 * Finalise de manière idempotente un paiement entrant (Activation ou Dépôt).
 */
async function fulfillPaymentOrder(orderId, { actor = 'System', externalRef = null, raw = null } = {}) {
  const order = await repo.getPaymentOrderById(orderId);
  if (!order) return { ok: false, error: 'Commande introuvable.' };
  if (order.status === 'paid') return { ok: true, alreadyPaid: true, order };

  const cfg = await repo.getConfig();
  const now = Date.now();
  const u = await repo.getUserByEmail(order.email);
  if (!u) return { ok: false, error: 'Utilisateur introuvable.' };

  await repo.updatePaymentOrder(orderId, {
    status: 'paid',
    ...(externalRef ? { external_ref: externalRef } : {}),
    ...(raw ? { raw_response: raw } : {}),
    updated_at: now
  });

  if (order.kind === 'activation') {
    if (!u.activated) {
      await repo.updateUser(u.email, { activated: true, activated_at: now });
      await repo.createTx({
        id: 'TX-' + uid(),
        email: u.email,
        type: 'fee',
        amount_flx: 0,
        val_fca: order.amount_fca,
        fca: order.amount_fca,
        status: 'complété',
        note: `Activation ${order.provider} (${Math.round(order.amount_fca).toLocaleString('fr-FR')} F CFA · Réf ${order.client_tx_ref || externalRef || order.id})`,
        created_at: now
      });
      await addNotif(
        u.email,
        'payment',
        'Compte activé ✅',
        `Paiement validé (${order.provider}). Parrainez 4 filleuls actifs pour débloquer les retraits (L1).`
      );
      await addSecLog(u.email, `Activation validée (${actor})`, u.last_device_name || 'Web', u.last_ip, u.last_device_id);

      if (u.referred_by) {
        const par = await repo.getUserByRefCode(u.referred_by);
        if (par) {
          const bonusFlx = cfg.refBonus;
          const bonusFca = Math.round(bonusFlx / cfg.flxPerFca);
          await repo.adjustUserBalance(par.email, { availDelta: bonusFlx });
          await repo.createTx({
            id: 'TX-' + uid(),
            email: par.email,
            type: 'referral',
            amount_flx: bonusFlx,
            val_fca: bonusFca,
            status: 'complété',
            note: 'Bonus filleul — ' + u.name.split(' ')[0],
            created_at: now
          });
          await addNotif(
            par.email,
            'payment',
            'Bonus de parrainage 🎁',
            `${u.name.split(' ')[0]} a activé son compte : +${bonusFlx.toLocaleString('fr-FR')} FLX (${bonusFca.toLocaleString('fr-FR')} F).`
          );
          const actCnt = await repo.countActiveInvited(par.ref_code);
          const unlocked = buildLevels(cfg).find(l => l.minRefs === actCnt);
          if (unlocked) {
            const plaf = Number.isFinite(unlocked.ceilFca) ? unlocked.ceilFca.toLocaleString('fr-FR') + ' F/sem' : 'Illimité';
            await addNotif(
              par.email,
              'system',
              `Palier ${unlocked.id} débloqué 🔓`,
              `Vous avez atteint ${actCnt} filleuls actifs ! Plafond de retrait : ${plaf}.`
            );
          }
        }
      }
    }
  } else if (order.kind === 'deposit') {
    const flx = r4(order.flx_credit || order.amount_fca * cfg.flxPerFca);
    await repo.adjustUserBalance(u.email, { availDelta: flx });
    await repo.createTx({
      id: 'TX-' + uid(),
      email: u.email,
      type: 'deposit',
      amount_flx: flx,
      val_fca: order.amount_fca,
      fca: order.amount_fca,
      status: 'complété',
      note: `Dépôt ${order.provider} (${Math.round(order.amount_fca).toLocaleString('fr-FR')} F CFA · Réf ${order.client_tx_ref || externalRef || order.id})`,
      created_at: now
    });
    await addNotif(
      u.email,
      'payment',
      'Dépôt crédité ⬇',
      `${Math.round(order.amount_fca).toLocaleString('fr-FR')} F CFA → ${Math.round(flx).toLocaleString('fr-FR')} FLX crédités sur votre portefeuille.`
    );
  }

  return { ok: true, order: await repo.getPaymentOrderById(orderId) };
}

async function finalizeWithdrawalPaid(wid, { actor = 'Admin', note = '', feexpayRef = null, feexpayStatus = null, raw = null } = {}) {
  const w = await repo.getWithdrawalById(wid);
  if (!w) return { ok: false, error: 'Demande introuvable.' };
  if (w.status === 'paid') return { ok: true, alreadyPaid: true };
  if (!['pending', 'approved', 'processing'].includes(w.status)) {
    return { ok: false, error: 'Demande déjà clôturée.' };
  }
  const now = Date.now();
  await repo.updateWithdrawal(wid, {
    status: 'paid',
    admin_note: note || `Payé via ${w.provider}`,
    processed_by: actor,
    ...(feexpayRef ? { feexpay_ref: feexpayRef } : {}),
    feexpay_status: feexpayStatus || 'SUCCESSFUL',
    ...(raw ? { payout_response: raw } : {}),
    updated_at: now
  });
  await repo.updateTxStatusByWdId(wid, 'complété');
  await addNotif(
    w.email,
    'payment',
    'Retrait crédité 💸',
    `Votre retrait ${wid} de ${Math.round(w.net_fca).toLocaleString('fr-FR')} F CFA a été crédité sur ${w.provider} (${w.phone}).`
  );
  return { ok: true };
}

async function refuseWithdrawal(wid, { actor = 'Admin', note = '' } = {}) {
  const w = await repo.getWithdrawalById(wid);
  if (!w) return { ok: false, error: 'Demande introuvable.' };
  if (!['pending', 'approved', 'processing'].includes(w.status)) {
    return { ok: false, error: 'Demande déjà clôturée.' };
  }
  const now = Date.now();
  await repo.updateWithdrawal(wid, {
    status: 'refused',
    admin_note: note || 'Refusé par administrateur',
    processed_by: actor,
    feexpay_status: 'FAILED',
    updated_at: now
  });
  await repo.updateTxStatusByWdId(wid, 'échoué');
  await repo.adjustUserBalance(w.email, { availDelta: w.amount_flx });
  await addNotif(
    w.email,
    'payment',
    'Retrait refusé',
    `Votre demande ${wid} a été refusée${note ? ' (' + note + ')' : ''}. ${Math.round(w.amount_flx).toLocaleString('fr-FR')} FLX ont été remboursés.`
  );
  return { ok: true };
}

module.exports = {
  uid,
  r4,
  buildLevels,
  getUserTierInfo,
  addNotif,
  addSecLog,
  fulfillPaymentOrder,
  finalizeWithdrawalPaid,
  refuseWithdrawal
};
