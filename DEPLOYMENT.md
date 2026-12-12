# Guide de publication — FLUX (Backend + Admin + FeexPay + Supabase)

## 1. Prérequis
- **Node.js ≥ 22.5** (Node 24 recommandé — aucune dépendance npm externe requise).
- Un compte **FeexPay** ([https://feexpay.me](https://feexpay.me)) avec **API Key**, **Shop ID** et **Webhook Secret** (`fxp_whsec_...`).
- Un projet **Supabase** ([https://supabase.com](https://supabase.com)) pour l'hébergement PostgreSQL en production.

---

## 2. Préparation de la base de données Supabase
1. Ouvrez votre projet Supabase → **SQL Editor**.
2. Exécutez dans l'ordre :
   - [supabase/migrations/001_init.sql](supabase/migrations/001_init.sql) (tables, contraintes, index, paramètres).
   - [supabase/migrations/002_rls_and_views.sql](supabase/migrations/002_rls_and_views.sql) (Row Level Security + vues `v_multi_account_devices` et `v_treasury_summary`).
   - [supabase/migrations/003_otp_and_rls.sql](supabase/migrations/003_otp_and_rls.sql) (table OTP `password_resets` + RLS si `001_init.sql` avait déjà été appliqué).
3. Récupérez dans **Project Settings → API** :
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (uniquement côté serveur `.env`).
4. Pour basculer le backend Node.js en **100 % Supabase** : définissez `DB_PROVIDER=supabase` dans `.env`.

---

## 3. Configuration de l'API FeexPay
1. Dans votre tableau de bord FeexPay :
   - En phase de test (`FEEXPAY_ENV=sandbox`), utilisez votre clé `test_key_...`.
   - En production (`FEEXPAY_ENV=live`), passez sur votre clé Live et votre `FEEXPAY_SHOP_ID`.
2. Configurez votre **URL de Webhook** FeexPay :
   ```
   https://VOTRE-DOMAINE.com/api/webhooks/feexpay
   ```
3. Activez la signature HMAC sur FeexPay et copiez le secret `fxp_whsec_...` dans `FEEXPAY_WEBHOOK_SECRET`.
4. **Tarifs FeexPay intégrés par défaut** :
   - **Mobile Money (Pay-in & Payout)** : `1,5 %` (`Mixx by Yas`, `Moov Money`, `Orange Money`, `Wave`, `Celtiis`, `Coris Money`, `Airtel Money`, `Free Money`, `B-MO`, `MTN MoMo`)
   - **Cartes Bancaires (Visa / Mastercard)** : `3,5 %` zone UEMOA / `3,9 %` International

---

## 4. Variables d'environnement (`.env`)
Copiez `.env.example` vers `.env` et renseignez vos clés :
```bash
cp .env.example .env
```
Modifiez impérativement `ADMIN_DEFAULT_EMAIL` et `ADMIN_DEFAULT_PASSWORD` (modifiables ensuite depuis `/admin.html → Paramètres`).

---

## 5. Lancement / Hébergement (Render, Railway, Fly.io ou VPS)
- **Commande de démarrage** : `npm start` (exécute `node server.js`).
- **Port** : variable `PORT` injectée automatiquement par l'hébergeur (défaut `4173`), avec `HOST=0.0.0.0`.
- **Console Administrateur** : `https://VOTRE-DOMAINE.com/admin.html` (responsive mobile & desktop).
- **App Client PWA** : `https://VOTRE-DOMAINE.com/`.
