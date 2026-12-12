# Dossier de Passation & Mise en Production — FLUX

Ce document résume **tout ce qui est déjà codé et fonctionnel** dans le projet `Flux V1/`, ainsi que **tout ce qu’il reste à configurer, tester et déployer** pour la mise en ligne publique (APIs FeexPay, Supabase, OTP E-mail/SMS, serveur Node.js et nom de domaine Hostinger).

---

## 1. État actuel du code (Ce qui est déjà prêt)

Le projet fonctionne **sans aucune dépendance npm externe** sur **Node.js ≥ 22.5** (testé sous Node 24).

- **Frontend PWA Client** ([index.html](index.html), [logos.js](logos.js), [sw.js](sw.js), [manifest.webmanifest](manifest.webmanifest)) :
  - Inscription avec vérification de sécurité du numéro de téléphone en temps réel (`GET /api/auth/check-phone`) et parrainage vérifié.
  - Mot de passe oublié avec champ **OTP 6 chiffres** (`#xOtp`).
  - Carte & modale d’activation (`5 000 F CFA`) et page Retrait épurée affichant les **11 moyens avec leurs logos SVG officiels** (`Mixx by Yas`, `Moov Money`, `Orange Money`, `Wave`, `Celtiis`, `Coris Money`, `Airtel Money`, `Free Money`, `B-MO`, `Visa / Mastercard`, `MTN MoMo`).
  - Affichage des avertissements administrateur dans l’application client et blocage immédiat des comptes bannis.
- **Console Administrateur responsive** ([admin.html](admin.html)) :
  - Connexion par **e-mail + mot de passe** (`admin@flux.app` / `FLUX-ADMIN-2026` par défaut, modifiables en direct dans Paramètres).
  - Gestion des retraits (validation 24h–48h, Payout FeexPay, paiement manuel, refus & remboursement), validation des paiements entrants, traçabilité complète **IP / appareil / téléphone / nom**, alertes **multi-comptes** automatiques (`Avertir` / `Bannir`), journal d’audit, exports CSV et tests API.
- **Backend modulaire Node.js** ([server.js](server.js), [src/config.js](src/config.js), [src/providers.js](src/providers.js)) :
  - **Minage 100 % autoritaire côté serveur** : calculé sur la durée active réelle mesurée par le serveur (`startTs` et pauses enregistrées).
  - **Double moteur de base de données** ([src/db/repo.js](src/db/repo.js)) : fonctionne en **SQLite local** ([src/db/sqlite-repo.js](src/db/sqlite-repo.js)) ou en **100 % Supabase PostgreSQL** ([src/db/supabase-repo.js](src/db/supabase-repo.js)) selon `DB_PROVIDER`.
  - **Services prêts** : FeexPay ([src/services/feexpay.js](src/services/feexpay.js)), Paiements & Niveaux ([src/services/payments.js](src/services/payments.js)), Sécurité & Anti-multi-comptes ([src/services/security.js](src/services/security.js)), Envoi OTP ([src/services/mailer.js](src/services/mailer.js)).

---

## 2. Les 4 APIs externes à configurer & valider

### A. API Paiement & Retrait : FeexPay (`https://feexpay.me`)
Fichiers concernés : [src/services/feexpay.js](src/services/feexpay.js), [src/providers.js](src/providers.js), [server.js](server.js) (`/api/webhooks/feexpay`).

**Variables `.env` requises :**
- `FEEXPAY_ENV=sandbox` (puis `live` en production)
- `FEEXPAY_API_KEY=...` (`test_key_...` en sandbox, clé Live en production)
- `FEEXPAY_SHOP_ID=...` (ID boutique FeexPay)
- `FEEXPAY_WEBHOOK_SECRET=...` (secret HMAC `fxp_whsec_...`)
- `FEEXPAY_FALLBACK_MANUAL=true` (laisse le repli validation admin manuel si besoin)

**Ce que le développeur doit vérifier impérativement avec le compte marchand FeexPay :**
1. En mode `sandbox` (`https://sandbox-api.feexpay.me`), tester un **Pay-in** (activation 5 000 F / dépôt) et un **Payout** (retrait) pour confirmer les URL exactes et les paramètres attendus par votre version de l’API FeexPay dans [src/providers.js](src/providers.js) :
   - Pay-in Mobile Money : `/api/transactions/public/requesttopay/{operateur}` et Carte : `/api/transactions/public/card/init`
   - Payout opérateurs directs (`orange_sn`, `wave_ci`, `celtiis_bj`, `free_sn`) et globaux (`/api/payouts/public/transfer/global` avec `networkCode`: `MIXX`, `MOOV`, `CORIS`, `AIRTEL`, `BMO`, `MTN`) + Carte (`/api/payouts/public/card/transfer`).
2. Vérifier le nom exact de l’en-tête HTTP de signature HMAC envoyé par FeexPay (`x-feexpay-signature`, `feexpay-signature` ou `x-signature` dans `verifyWebhookSignature`).
3. Dans le **Dashboard FeexPay**, enregistrer l’URL Webhook HTTPS :
   ```text
   https://VOTRE-DOMAINE.com/api/webhooks/feexpay
   ```
4. **Tarifs FeexPay pris en compte par défaut** (modifiables dans `/admin.html → Paramètres`) :
   - Mobile Money Pay-in & Payout : `1,5 %`
   - Cartes Visa / Mastercard : `3,5 %` (UEMOA) / `3,9 %` (International)

---

### B. Base de données Production : Supabase (`https://supabase.com`)
Fichiers concernés : [supabase/migrations/001_init.sql](supabase/migrations/001_init.sql), [002_rls_and_views.sql](supabase/migrations/002_rls_and_views.sql), [003_otp_and_rls.sql](supabase/migrations/003_otp_and_rls.sql), [src/db/supabase.js](src/db/supabase.js), [src/db/supabase-repo.js](src/db/supabase-repo.js).

**Étapes exactes pour créer et connecter Supabase :**
1. Créer un nouveau projet sur **Supabase**.
2. Ouvrir **SQL Editor** et exécuter dans cet ordre exact :
   1. `supabase/migrations/001_init.sql` (crée les 16 tables dont `users`, `sessions`, `withdrawals`, `payment_orders`, `security_alerts`, `password_resets`, `config`, etc.)
   2. `supabase/migrations/002_rls_and_views.sql` (active le **Row Level Security** et crée les vues `v_multi_account_devices` et `v_treasury_summary`)
   3. `supabase/migrations/003_otp_and_rls.sql` (sécurise la table `password_resets`)
3. Aller dans **Project Settings → API** et copier dans `.env` :
   - `SUPABASE_URL=https://xxxx.supabase.co`
   - `SUPABASE_ANON_KEY=...`
   - `SUPABASE_SERVICE_ROLE_KEY=...` (uniquement côté serveur, **jamais côté client**)
4. Activer Supabase côté backend dans `.env` :
   ```env
   DB_PROVIDER=supabase
   ```
5. Tester depuis `/admin.html → Onglet FeexPay & Trésorerie → Tester Supabase` (appelle `GET /api/admin/supabase/test`).
6. *(Recommandé si forte charge > 5 000 utilisateurs)* : optimiser `getTreasuryStats()` et `getAdminDashboardData()` dans [src/db/supabase-repo.js](src/db/supabase-repo.js) avec des vues/fonctions RPC PostgreSQL paginées.

---

### C. API Envoi OTP (Mot de passe oublié) — Obligatoire en production
Fichier concerné : [src/services/mailer.js](src/services/mailer.js).

En mode `NODE_ENV=production` ou `FEEXPAY_ENV=live`, le serveur exige un fournisseur OTP configuré pour `/api/auth/forgot` :
- **Option 1 — Resend (recommandé pour e-mail)** : définir `RESEND_API_KEY` et `MAIL_FROM=FLUX Security <no-reply@votre-domaine.com>`.
- **Option 2 — Brevo** : définir `BREVO_API_KEY` et `MAIL_FROM`.
- **Option 3 — Passerelle SMS / E-mail personnalisée** : définir `OTP_WEBHOOK_URL` (et `OTP_WEBHOOK_TOKEN`). Le backend envoie `POST` JSON `{ email, phone, name, otp, subject, text }`.

---

### D. API Vérification Opérateur Téléphone (Optionnelle)
Fichier concerné : [src/services/security.js](src/services/security.js) (`validatePhoneSecurity`).

- Les règles de format international, longueur exacte par indicatif pays (`+229`, `+225`, `+228`, `+221`, etc.), détection des numéros fictifs et unicité en base sont **déjà actives**.
- Pour ajouter une vérification HLR/opérateur en temps réel sur réseau GSM, renseigner dans `.env` (ex. Numverify ou AbstractAPI) :
  - `PHONE_LOOKUP_API_URL=https://...?api_key={key}&phone={phone}`
  - `PHONE_LOOKUP_API_KEY=...`

---

## 3. Publication GitHub + Vercel + Supabase + Nom de Domaine Hostinger

Le projet est désormais **prêt pour un déploiement direct via GitHub + Vercel** :
- Point d’entrée Serverless Vercel : [api/index.js](api/index.js) (exécute `handleRequest` de [server.js](server.js) sur Node.js Fluid Compute sans ouvrir de port local).
- Configuration Vercel : [vercel.json](vercel.json) + script de build [scripts/build-public.js](scripts/build-public.js) (n’expose publiquement dans `public/` que les fichiers clients `index.html`, `admin.html`, `logos.js`, `sw.js`, `manifest.webmanifest`, `icons/`, tout en gardant `src/`, `server.js` et `supabase/` inaccessibles côté public).
- ⚠️ **Obligatoire sur Vercel** : le système de fichiers Vercel est éphémère (`SQLite` ne persiste pas). Vous **devez** définir `DB_PROVIDER=supabase` avec vos clés Supabase dans Vercel.

### Étape 1 — Dépôt GitHub (depuis `Flux V1/`)
```bash
cd "Flux V1"
git init
git add .
git commit -m "FLUX v2 production-ready (Supabase, FeexPay, OTP, Vercel)"
git branch -M main
git remote add origin https://github.com/VOTRE-COMPTE/flux-app.git
git push -u origin main
```
*(Vérifiez avec `git status` que `.gitignore` exclut bien `.env`, `data/*.db`, `public/`, `.vercel/` et `node_modules/`.)*

### Étape 2 — Déploiement Vercel
1. Sur [https://vercel.com](https://vercel.com) → **Add New… → Project** → Importer le dépôt GitHub (`Root Directory` = racine du repo si vous avez poussé le contenu de `Flux V1/`, sinon `Flux V1`).
2. Vercel lit automatiquement [vercel.json](vercel.json) (`buildCommand`: `node scripts/build-public.js`, `outputDirectory`: `public`, `rewrites`: `/api/*` → `/api/index.js`).
3. Vérifier dans **Settings → General → Node.js Version** que **24.x** (ou 22.x / 26.x) est sélectionné.
4. Dans **Settings → Environment Variables** (Production & Preview), ajouter :
   - `NODE_ENV=production`
   - `DB_PROVIDER=supabase`
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   - `ADMIN_DEFAULT_EMAIL`, `ADMIN_DEFAULT_PASSWORD` (mot de passe fort)
   - `FEEXPAY_ENV` (`sandbox` puis `live`), `FEEXPAY_API_KEY`, `FEEXPAY_SHOP_ID`, `FEEXPAY_WEBHOOK_SECRET`
   - `RESEND_API_KEY` (ou `BREVO_API_KEY`) et `MAIL_FROM`
   - `APP_URL=https://votre-domaine.com` et `CORS_ORIGIN=https://votre-domaine.com`
5. Déployer / Redéployer après ajout des variables d’environnement.

### Étape 3 — Relier le Nom de Domaine Hostinger à Vercel (HTTPS automatique)
1. Dans **Vercel → Votre Projet → Settings → Domains**, ajouter :
   - `votre-domaine.com`
   - `www.votre-domaine.com` (redirigé vers le domaine principal).
2. Vercel affiche exactement les enregistrements DNS attendus (valeurs dynamiques propres à votre projet Vercel — ne pas inventer d’IP manuellement) :
   - Typiquement un enregistrement **A** sur `@` vers l’IP indiquée par Vercel,
   - Et un enregistrement **CNAME** sur `www` vers la cible `*.vercel-dns-*.com` indiquée par Vercel (plus un éventuel `TXT _vercel` si demandé).
3. Aller dans **Hostinger → hPanel → Domaines → DNS / Serveurs de noms** → créer ces enregistrements sans toucher aux enregistrements MX existants si vous avez déjà des boîtes mail.
4. Ajouter également les enregistrements **TXT (SPF & DKIM)** fournis par **Resend** ou **Brevo** dans Hostinger DNS pour que les e-mails OTP n’aillent pas en spam.
5. Revenir dans Vercel → attendre la coche **Valid Configuration** et l’émission automatique du certificat SSL HTTPS.

*(Alternative si vous préférez un serveur toujours allumé avec SQLite local : VPS Hostinger KVM avec Ubuntu + Node.js 24 LTS + PM2 + Nginx reverse proxy + Certbot SSL).*

---

## 4. Checklist Pré-Publication (À exécuter avant ouverture aux clients)

1. **Créer `.env` sur le serveur** à partir de [.env.example](.env.example) :
   - `NODE_ENV=production`
   - `HOST=0.0.0.0`
   - `APP_URL=https://votre-domaine.com`
   - `CORS_ORIGIN=https://votre-domaine.com`
   - `DB_PROVIDER=supabase` + clés Supabase
   - Changer impérativement `ADMIN_DEFAULT_EMAIL` et `ADMIN_DEFAULT_PASSWORD` (mot de passe long unique)
   - Renseigner `FEEXPAY_*` + `RESEND_API_KEY` (ou `BREVO_API_KEY`).
   - Vérifier que `.env` et `data/` ne sont **jamais** envoyés sur un dépôt Git public ([.gitignore](.gitignore) les exclut déjà).
2. **Vérifier le Reverse Proxy IP (Nginx / Cloudflare)** :
   - Vérifier dans `/admin.html → Sécurité & IP` que l’adresse IP affichée pour un test mobile 4G est la vraie IP du client (et non `127.0.0.1`).
3. **Recette complète en conditions réelles** :
   - [ ] Inscription compte client + vérification du numéro + code parrainage.
   - [ ] Test « Mot de passe oublié » → réception réelle de l’OTP par e-mail → changement mot de passe.
   - [ ] Test activation compte via **FeexPay Sandbox** (puis **Live** avec petit montant) → vérification crédit automatique par webhook `/api/webhooks/feexpay`.
   - [ ] Test session de minage (vérifier crédit serveur après fin de session).
   - [ ] Test alerte multi-comptes dans `/admin.html` (2 comptes sur même téléphone → bouton `Avertir` visible dans l’app client, puis `Bannir`).
   - [ ] Test retrait (avec compte ayant 4 filleuls) → Payout FeexPay ou validation manuelle admin.
   - [ ] Vérifier le chargement HTTPS sans erreur console et l’installation PWA sur Android/iOS.
