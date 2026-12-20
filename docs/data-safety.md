# Play Console — Data Safety answers (ExpiryStock)

- Does your app collect or share any of the required user data types? **No**
  - All inventory data is stored locally on the device only; no account, no server, no analytics/ads SDKs.
  - Camera frames for barcode scanning are processed on-device and not collected.
- Is all of the user data collected by your app encrypted in transit? N/A (no data collected).
- Do you provide a way for users to request that their data is deleted? Data is local; in-app "Delete all data" + uninstall. (Answer per console wording: users can delete data in-app.)
- Data types collected: none. Data types shared: none.
- Security practices: data is not transferred off device except user-initiated share/export and Google Play billing handled by Google.

App content declarations:
- Ads: No ads.
- Target audience: 18 and over (business tool).
- News app: No. COVID-19 app: No. Data safety / financial features: subscription only, via Google Play Billing.
- Permissions justification: CAMERA = barcode scanning; POST_NOTIFICATIONS = expiry reminders (opt-in); BILLING = Pro subscription; RECEIVE_BOOT_COMPLETED + WAKE_LOCK (from local-notifications plugin) = re-schedule/deliver the user's own expiry reminders after reboot; SCHEDULE_EXACT_ALARM/USE_EXACT_ALARM are explicitly removed (inexact reminders only). allowBackup=false so inventory is not cloud-backed-up.
