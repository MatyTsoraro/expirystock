# ExpiryStock — Inventory & Expiry

**Don't throw away expired stock.**

Offline-first Android inventory app for small shops (pet stores, minimarkets, grocery, cosmetics, small warehouses), English-first with full Hebrew RTL.

## Features
- Barcode scan (ML Kit native, html5-qrcode web fallback) + manual entry; unknown barcode → quick create
- Batches with expiry dates (FEFO), quick expiry chips (+7/+30/+90/+180 days)
- Home dashboard: value at risk, expired / ≤7 / ≤30 days, low stock, "sell these first" with 1-tap actions
- Stock list: instant search, filters, one-tap +/- quantity with undo
- Stock count mode with variance, scan-to-count, CSV export/share
- Reorder list with suggested quantities, WhatsApp/share-sheet sending
- Local expiry reminders (30/7/1 days before, 09:00)
- Backup export/import JSON with strict validation + safety copy + undo
- Free up to 50 products; Pro subscription `expirystock_pro_monthly` (base plan `monthly`, $9.99/mo) via Google Play Billing
- No account, no server, no analytics, no ads. Data stays on device (Capacitor Preferences).

## Develop
```bash
npm install
npm run dev      # web preview
npm test         # unit tests
npm run build    # typecheck + vite build
npx cap sync android
```
Android build needs JDK 17+ and Android SDK 36. Debug APK/AAB:
```bash
cd android && ./gradlew assembleDebug bundleDebug
```
Release signing / Play steps: see `docs/RELEASE.md`. Store texts: `docs/store-listing.md`. Privacy: `docs/privacy-policy.md`.

## Build AAB with GitHub Actions (בניית AAB בענן)
Every push to `main` runs `.github/workflows/build-aab.yml` (also: repo → **Actions** tab → **Build AAB** → **Run workflow**).
It runs tests, builds the web app, syncs Capacitor, then builds a release AAB + debug APK with Gradle 8.14.3 / JDK 21.
Download results from the finished run page under **Artifacts**: `expirystock-aab` and `expirystock-debug-apk`.

Without signing secrets the AAB is **unsigned** (good for checking the build, not for Play upload).
To get a signed, Play-ready AAB, add the 4 secrets described in `docs/RELEASE.md` — מטי adds them himself in
GitHub → Settings → Secrets and variables → Actions. **Never send keystore/passwords in chat.**

Note: binary store assets (icon PNG, feature graphics, screenshots) are kept outside this repo for now
(they live locally in `release-assets/`); the app launcher/splash icons in the repo are vector drawables.
Privacy policy page for GitHub Pages: `docs/privacy-policy.html` (enable Pages: Settings → Pages → deploy from branch `main`, folder `/docs`).
