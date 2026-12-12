(function (global) {
  'use strict';

  const LOGOS = {
    mixx_yas: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#0B1F52"/>
        <path d="M5 29c8-8 20-9 30-4v6c-9-4-20-3-30 4z" fill="#00D2FF"/>
        <path d="M7 13h4.2l4.1 6.7L19.4 13h4.2v12h-3.6v-6.7l-3.8 5.8h-1.8l-3.8-5.8V25H7V13z" fill="#FFD200"/>
        <circle cx="30" cy="14" r="4" fill="#FFD200"/>
      </svg>`,

    moov_money: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#005CA9"/>
        <path d="M7 27V14h4.5l4.5 6.8L20.5 14H25v13h-4v-6.8l-4 5.8h-2l-4-5.8V27H7z" fill="#FFFFFF"/>
        <path d="M26 24c2.8-5.5 7-7 10-6.5-2.2 3-4.6 6.8-6.4 9.5H26z" fill="#FF6B00"/>
      </svg>`,

    orange_money: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#FF7900"/>
        <path d="M9 17h15l-3.6-3.6 2.5-2.4 7.8 7.6-7.8 7.4-2.5-2.4L24 20H9z" fill="#FFFFFF"/>
        <path d="M31 25H16l3.6 3.6-2.5 2.4-7.8-7.5 7.8-7.5 2.5 2.4L16 22h15z" fill="#111111" opacity=".88"/>
      </svg>`,

    wave: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#1DC4FF"/>
        <ellipse cx="20" cy="21" rx="9" ry="11.5" fill="#0B192C"/>
        <ellipse cx="20" cy="23.5" rx="5.8" ry="7.2" fill="#FFFFFF"/>
        <circle cx="17.2" cy="15.2" r="1.4" fill="#FFFFFF"/>
        <circle cx="22.8" cy="15.2" r="1.4" fill="#FFFFFF"/>
        <polygon points="18,17.5 22,17.5 20,20.2" fill="#FFB800"/>
      </svg>`,

    celtiis: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#009E49"/>
        <path d="M26 12.5A10.5 10.5 0 1 0 26 27.5" fill="none" stroke="#FFFFFF" stroke-width="4.2" stroke-linecap="round"/>
        <circle cx="27.5" cy="20" r="3.6" fill="#B8FF00"/>
      </svg>`,

    coris_money: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#9E0B1C"/>
        <circle cx="20" cy="20" r="12.5" fill="none" stroke="#F6B41E" stroke-width="2.2"/>
        <path d="M20 10.5l2.4 5.2 5.7.6-4.2 3.9 1.1 5.6-5-2.8-5 2.8 1.1-5.6-4.2-3.9 5.7-.6z" fill="#F6B41E"/>
      </svg>`,

    airtel_money: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#E40000"/>
        <path d="M25.5 26.2c-2.2 2.2-6.5 3.1-9.6 1.5-2.8-1.5-3.4-5.2-1-7.4 2.8-2.6 8.2-2.2 10.6-5.2 1-1.3.4-3.3-1.5-3.9-2.8-.9-7 .8-8.8 3.2l-2.5-2.4c2.8-3.6 8.6-5.4 13.1-3.7 3.7 1.4 4.8 5.6 2.7 8.8-2.4 3.5-8.4 3.7-10.3 5.8-.9 1-.6 2.3.7 2.8 2 .8 4.9-.1 6.6-1.7v2.2z" fill="#FFFFFF"/>
      </svg>`,

    free_money: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#D91E2A"/>
        <text x="20" y="24.5" text-anchor="middle" fill="#FFFFFF" font-family="Arial,sans-serif" font-weight="900" font-style="italic" font-size="13.5">free</text>
      </svg>`,

    b_mo: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#3730A3"/>
        <rect x="7" y="10" width="26" height="20" rx="5" fill="#4F46E5" stroke="#38BDF8" stroke-width="1.6"/>
        <text x="20" y="23.5" text-anchor="middle" fill="#FFFFFF" font-family="Arial,sans-serif" font-weight="800" font-size="10">B-MO</text>
      </svg>`,

    visa: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#1434CB"/>
        <polygon points="7,14 12,14 14.2,23 11.4,23" fill="#F7B600"/>
        <text x="21.5" y="24" text-anchor="middle" fill="#FFFFFF" font-family="Arial,sans-serif" font-weight="900" font-style="italic" font-size="11.5">VISA</text>
      </svg>`,

    mastercard: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#111827"/>
        <circle cx="15.5" cy="20" r="8.5" fill="#EB001B"/>
        <circle cx="24.5" cy="20" r="8.5" fill="#F79E1B" fill-opacity=".9"/>
      </svg>`,

    visa_mastercard: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#111E4D"/>
        <text x="20" y="16.2" text-anchor="middle" fill="#FFFFFF" font-family="Arial,sans-serif" font-weight="900" font-style="italic" font-size="10.5" letter-spacing=".5">VISA</text>
        <circle cx="16.2" cy="27.2" r="5.8" fill="#EB001B"/>
        <circle cx="23.8" cy="27.2" r="5.8" fill="#F79E1B" fill-opacity=".92"/>
      </svg>`,

    mtn_momo: (sz) =>
      `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#FFCC00"/>
        <ellipse cx="20" cy="20" rx="15" ry="9.5" fill="#004F71"/>
        <text x="20" y="23" text-anchor="middle" fill="#FFCC00" font-family="Arial,sans-serif" font-weight="900" font-size="9.5">MTN</text>
      </svg>`
  };

  function resolveKey(idOrName) {
    const q = String(idOrName || '').trim().toLowerCase();
    if (LOGOS[q]) return q;
    if (q.includes('mixx') || q.includes('yas')) return 'mixx_yas';
    if (q.includes('moov')) return 'moov_money';
    if (q.includes('orange')) return 'orange_money';
    if (q.includes('wave')) return 'wave';
    if (q.includes('celtiis')) return 'celtiis';
    if (q.includes('coris')) return 'coris_money';
    if (q.includes('airtel')) return 'airtel_money';
    if (q.includes('free')) return 'free_money';
    if (q.includes('b-mo') || q.includes('bmo')) return 'b_mo';
    if (q === 'visa') return 'visa';
    if (q === 'mastercard') return 'mastercard';
    if (q.includes('visa') || q.includes('master')) return 'visa_mastercard';
    if (q.includes('mtn') || q.includes('momo')) return 'mtn_momo';
    return 'orange_money';
  }

  global.fluxProvLogo = function (idOrName, size = 30) {
    const key = resolveKey(idOrName);
    return (LOGOS[key] || LOGOS.orange_money)(size);
  };
})(window);
