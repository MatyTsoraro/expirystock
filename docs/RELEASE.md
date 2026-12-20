# ExpiryStock release checklist (for מטי)

App: **ExpiryStock — Inventory & Expiry** · Package: `com.matyt.expirystock` · Version 1.0.0 (versionCode 1)

## 1. Create the app in Play Console
- Play Console → Create app → name "ExpiryStock — Inventory & Expiry", default language English (US), App, Free.
- Package name is set by the first uploaded AAB: `com.matyt.expirystock` (cannot change later).

## 2. Signing (upload key) — do this yourself, never share the password in chat
Option A (recommended): Play App Signing with an upload key you generate locally:
```bash
keytool -genkeypair -v -keystore expirystock-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
```
Keep the .jks file + password in a safe place (password manager). Losing it means requesting an upload-key reset from Google.
Then create `android/keystore.properties` (git-ignored):
```
storeFile=/absolute/path/expirystock-upload.jks
storePassword=...
keyAlias=upload
keyPassword=...
```
and add signing config in `android/app/build.gradle` reading that file, or sign in Android Studio: Build → Generate Signed App Bundle.

## 3. Build release AAB
```bash
npm install && npm run build && npx cap sync android
cd android && ./gradlew bundleRelease
# output: android/app/build/outputs/bundle/release/app-release.aab
```

## 4. Subscription product (required for Pro paywall to work)
Play Console → Monetize → Products → Subscriptions → Create:
- Product ID: `expirystock_pro_monthly`
- Name: ExpiryStock Pro
- Base plan ID: `monthly`, auto-renewing, billing period 1 month, price $9.99 (set regional prices).
- Activate the base plan. The app reads the localized price from Play; until this exists the paywall shows "billing not available" and the free plan keeps working. Nothing is faked.
- Add license testers (Setup → License testing) to test purchases for free on internal testing.

## 5. Store listing
Use `docs/store-listing.md` (EN + HE), icon `release-assets/icon-512.png`, feature graphics, screenshots in `release-assets/screenshots/` (en-* for en-US, he-* for he-IL).
Category: Business. Tags: inventory, barcode, expiry.

## 6. Privacy + Data Safety
- Host `docs/privacy-policy.md` at a public URL (e.g. GitHub Pages) and paste the URL in Play Console.
- Data Safety answers are in `docs/data-safety.md` (no data collected/shared).
- Target audience: 18+ / business. Ads: No. 

## 7. Payments profile
Tax info + payout method must be completed before paid subscriptions can be sold (already known; deprioritized until revenue).

## 8. Testing before production
- Internal testing track first: install from Play, test scan, notifications permission, backup export/import, Pro purchase with license tester, restore.
- Then production rollout (staged 20% → 100%).

## 9. GitHub Actions build + signing secrets (מטי עושה בעצמו)
הבנייה רצה בענן: כל push ל־`main` מפעיל את `.github/workflows/build-aab.yml`.
אפשר גם ידנית: GitHub → לשונית **Actions** → **Build AAB** → **Run workflow**.
בסוף הריצה מורידים מ־**Artifacts**: `expirystock-aab` (ל־Play) ו־`expirystock-debug-apk` (לבדיקה על טלפון).

בלי secrets ה־AAB יוצא **לא חתום** — לא מתאים להעלאה ל־Play.
כדי לקבל AAB חתום ומוכן ל־Play, מטי מוסיף בעצמו 4 secrets ב־GitHub:
**Settings → Secrets and variables → Actions → New repository secret**

| Secret name | מה שמים |
|---|---|
| `KEYSTORE_BASE64` | קובץ ה־`.jks` מקודד base64 (במחשב שלך: `base64 -w0 expirystock-upload.jks`) |
| `KEYSTORE_PASSWORD` | סיסמת ה־keystore |
| `KEY_ALIAS` | שם המפתח, למשל `upload` |
| `KEY_PASSWORD` | סיסמת המפתח |

אחרי הוספת ה־secrets מריצים שוב את ה־workflow, וה־AAB יוצא חתום.
**אסור לשלוח keystore או סיסמאות בצ׳אט.** שומרים אותם רק ב־GitHub Secrets ובמנהל סיסמאות.

Privacy policy: `docs/privacy-policy.html` מוכן ל־GitHub Pages.
להפעלה: Settings → Pages → Source: Deploy from a branch → Branch: `main`, folder: `/docs`.
הכתובת תהיה בערך `https://matytsoraro.github.io/expirystock/privacy-policy.html` — אותה מדביקים ב־Play Console.
