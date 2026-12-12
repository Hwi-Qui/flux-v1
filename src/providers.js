'use strict';

/**
 * Moyens de paiement & retrait pris en charge avec tarification FeexPay officielle.
 * Tarifs FeexPay de référence :
 *  - Mobile Money (Pay-in & Payout) : 1,5 %
 *  - Cartes Visa / Mastercard : 3,5 % (Zone UEMOA) / 3,9 % (International)
 */
const PROVIDERS = [
  {
    id: 'mixx_yas',
    name: 'Mixx by Yas',
    short: 'Mixx',
    category: 'momo',
    color: '#F59E0B',
    badge: 'MY',
    countries: 'Togo · Sénégal · Afrique de l’Ouest',
    feexpayFeePct: 1.5,
    payinEndpoint: '/api/transactions/public/requesttopay/togocel',
    payoutEndpoint: '/api/payouts/public/transfer/global',
    networkCode: 'MIXX',
    inputType: 'phone',
    placeholder: '+228 90 00 00 00'
  },
  {
    id: 'moov_money',
    name: 'Moov Money',
    short: 'Moov',
    category: 'momo',
    color: '#0066B3',
    badge: 'MV',
    countries: 'Bénin · CI · Togo · Burkina · Niger',
    feexpayFeePct: 1.5,
    payinEndpoint: '/api/transactions/public/requesttopay/moov',
    payoutEndpoint: '/api/payouts/public/transfer/global',
    networkCode: 'MOOV',
    inputType: 'phone',
    placeholder: '+229 95 00 00 00'
  },
  {
    id: 'orange_money',
    name: 'Orange Money',
    short: 'Orange',
    category: 'momo',
    color: '#FF7900',
    badge: 'OM',
    countries: 'CI · Sénégal · Burkina · Mali · Cameroun',
    feexpayFeePct: 1.5,
    payinEndpoint: '/api/transactions/public/requesttopay/orange',
    payoutEndpoint: '/api/payouts/public/orange_sn',
    networkCode: 'ORANGE',
    inputType: 'phone',
    placeholder: '+225 07 00 00 00 00'
  },
  {
    id: 'wave',
    name: 'Wave',
    short: 'Wave',
    category: 'momo',
    color: '#1DC4FF',
    badge: 'WV',
    countries: 'Sénégal · Côte d’Ivoire · Mali · Burkina',
    feexpayFeePct: 1.5,
    payinEndpoint: '/api/transactions/public/requesttopay/wave',
    payoutEndpoint: '/api/payouts/public/wave_ci',
    networkCode: 'WAVE',
    inputType: 'phone',
    placeholder: '+225 01 00 00 00 00'
  },
  {
    id: 'celtiis',
    name: 'Celtiis',
    short: 'Celtiis',
    category: 'momo',
    color: '#00A859',
    badge: 'CL',
    countries: 'Bénin',
    feexpayFeePct: 1.5,
    payinEndpoint: '/api/transactions/public/requesttopay/celtiis',
    payoutEndpoint: '/api/payouts/public/celtiis_bj',
    networkCode: 'CELTIIS',
    inputType: 'phone',
    placeholder: '+229 40 00 00 00'
  },
  {
    id: 'coris_money',
    name: 'Coris Money',
    short: 'Coris',
    category: 'momo',
    color: '#C8102E',
    badge: 'CR',
    countries: 'Burkina Faso · Bénin · Mali · CI · Togo',
    feexpayFeePct: 1.5,
    payinEndpoint: '/api/transactions/public/requesttopay/coris',
    payoutEndpoint: '/api/payouts/public/transfer/global',
    networkCode: 'CORIS',
    inputType: 'phone',
    placeholder: '+226 70 00 00 00'
  },
  {
    id: 'airtel_money',
    name: 'Airtel Money',
    short: 'Airtel',
    category: 'momo',
    color: '#E11D48',
    badge: 'AT',
    countries: 'Niger · Congo · Gabon · Tchad · RDC',
    feexpayFeePct: 1.5,
    payinEndpoint: '/api/transactions/public/requesttopay/airtel',
    payoutEndpoint: '/api/payouts/public/transfer/global',
    networkCode: 'AIRTEL',
    inputType: 'phone',
    placeholder: '+242 05 000 00 00'
  },
  {
    id: 'free_money',
    name: 'Free Money',
    short: 'Free',
    category: 'momo',
    color: '#D9232E',
    badge: 'FR',
    countries: 'Sénégal (Yas / Free Money)',
    feexpayFeePct: 1.5,
    payinEndpoint: '/api/transactions/public/requesttopay/free',
    payoutEndpoint: '/api/payouts/public/free_sn',
    networkCode: 'FREE',
    inputType: 'phone',
    placeholder: '+221 76 000 00 00'
  },
  {
    id: 'b_mo',
    name: 'B-MO',
    short: 'B-MO',
    category: 'momo',
    color: '#6366F1',
    badge: 'BM',
    countries: 'Afrique francophone (UEMOA)',
    feexpayFeePct: 1.5,
    payinEndpoint: '/api/transactions/public/requesttopay/bmo',
    payoutEndpoint: '/api/payouts/public/transfer/global',
    networkCode: 'BMO',
    inputType: 'phone',
    placeholder: '+229 90 00 00 00'
  },
  {
    id: 'visa_mastercard',
    name: 'Visa / Mastercard',
    short: 'Carte',
    category: 'card',
    color: '#1D4ED8',
    badge: 'VM',
    countries: 'UEMOA (3,5 %) · International (3,9 %)',
    feexpayFeePct: 3.5,
    feexpayIntlPct: 3.9,
    payinEndpoint: '/api/transactions/public/card/init',
    payoutEndpoint: '/api/payouts/public/card/transfer',
    networkCode: 'CARD',
    inputType: 'card',
    placeholder: '4532 •••• •••• 1234'
  },
  {
    id: 'mtn_momo',
    name: 'MTN MoMo',
    short: 'MTN',
    category: 'momo',
    color: '#FFCC00',
    badge: 'MT',
    countries: 'Bénin · CI · Congo · Cameroun · Guinée',
    feexpayFeePct: 1.5,
    payinEndpoint: '/api/transactions/public/requesttopay/mtn',
    payoutEndpoint: '/api/payouts/public/transfer/global',
    networkCode: 'MTN',
    inputType: 'phone',
    placeholder: '+229 97 00 00 00'
  }
];

function findProvider(idOrName) {
  const q = String(idOrName || '').trim().toLowerCase();
  return (
    PROVIDERS.find(p => p.id === q || p.name.toLowerCase() === q) ||
    PROVIDERS.find(p => q.includes('visa') || q.includes('mastercard') ? p.id === 'visa_mastercard' : false) ||
    PROVIDERS.find(p => p.name === 'Orange Money')
  );
}

function getFeexPayFeePct(provider, cfg, cardZone = 'uemoa') {
  const p = typeof provider === 'string' ? findProvider(provider) : provider;
  if (!p) return Number(cfg?.feexpayMomoPayoutPct ?? 1.5);
  if (p.category === 'card') {
    return cardZone === 'intl'
      ? Number(cfg?.feexpayCardIntlPct ?? p.feexpayIntlPct ?? 3.9)
      : Number(cfg?.feexpayCardUemoaPct ?? p.feexpayFeePct ?? 3.5);
  }
  return Number(cfg?.feexpayMomoPayoutPct ?? p.feexpayFeePct ?? 1.5);
}

function maskCardPan(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 12) return '';
  return `${digits.slice(0, 4)} •••• •••• ${digits.slice(-4)}`;
}

module.exports = {
  PROVIDERS,
  findProvider,
  getFeexPayFeePct,
  maskCardPan
};
