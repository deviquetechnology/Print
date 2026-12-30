# Bug Report Fixes (30 Dec 2026)

## Fixed
| # | Fix | Files |
|---|---|---|
| 1 | UPI link now carries a unique `tr` per order. `mc` added only for a business VPA with a saved 4-digit MCC. "Pay With UPI App" shows only when Business toggle is ON **and** MCC is saved; personal UPI = QR + Copy ID + UTR. New MCC field in Settings. Billing manual UPI: app button hidden, `tr` added. | server/src/services/jobPricing.js, models/Shop.js, routes/schemas.js, client/src/lib/pricing.js, pages/shop/Settings.jsx, pages/shop/Billing.jsx |
| 2, 21 | Forgot password has its own URLs: `/forgot-password`, `/reset-password`, `/forgot` (redirect). Button navigates, Back returns to `/login`. Flow: email → OTP → new password. | client/src/App.jsx, pages/shop/Login.jsx |
| 3 | New shops (email + Google) auto-start the free trial of the active plan with `trialDays > 0`. | server/src/routes/auth.js |
| 4 | Password: min 10 + letter + number + symbol (server + register/reset/change forms). Login & OTP limiter: 5 failed tries / 15 min (successful requests not counted). | routes/schemas.js, middleware/rateLimit.js, Login.jsx, Register.jsx, components/PasswordForm.jsx |
| 5 | Content-Security-Policy added (vercel.json + public/_headers). Inline `onload` font trick removed from index.html (CSP blocks it). | client/vercel.json, public/_headers, index.html |
| 6 | `/api/health` no longer returns caller IP. | server/src/app.js |
| 7 | Custom Scale %: typed value kept, clamped 25–400 only on blur/Enter. | components/PrintSettingsFields.jsx |
| 10 | Word (.docx/.doc/.odt/.rtf) pages counted exactly via LibreOffice → PDF; if conversion fails → price at shop (no wrong "1~ page"). Shared converter. | services/wordToPdf.js (new), services/jobPricing.js, services/pagePool.js, routes/shop.js |
| 11 | Walk-in upload uses the same server limit as the QR page (`/shop/settings` now returns `limits`). | routes/shop.js, pages/shop/ManualUpload.jsx |
| 12 | A5 removed from customer paper options (no A5 rate exists). | pages/Upload.jsx |
| 13, 14 | Change Amount / Verify Payment update the job card at once from the API response; "₹0 Not Verified Yet" → "All Payments Verified". | pages/shop/Dashboard.jsx |
| 15, 17 | Billing + Settings (Pricing, Default Print Settings) load with retry and a Retry button instead of a blank section. | pages/shop/Billing.jsx, pages/shop/Settings.jsx |
| 16 | "Customer Pays After Upload/After Print Is Complete" label follows the selected option. | pages/shop/Settings.jsx |
| 20 | Old "Wrong Captcha" error clears when the new captcha is typed. | pages/shop/Login.jsx |
| 26 | Socket.io `transports: ['websocket']`. | client/src/lib/socket.js |
| 32 | Spaces between inline badges (no more "PendingWalk-In Upload"). | pages/shop/Dashboard.jsx |
| 33 | Shop header address wraps to 2 lines, city not repeated. | pages/Upload.jsx |
| 34 | Plan names title-cased on Billing. | pages/shop/Billing.jsx |
| 35 (part) | Toggles have `role="switch"` + `aria-checked` + label; copy icon has aria-label. | pages/admin/ui.jsx, Billing.jsx |
| 36 | robots.txt + sitemap.xml added. Vercel rewrites only known app routes; unknown URLs get `404.html` with HTTP 404 (build copies index.html → 404.html). | public/robots.txt, public/sitemap.xml, vercel.json, client/package.json |

## Not done yet (need live testing / bigger work)
8 (merge photos + N-up), 9 (rotate → sheet orientation), 18 (Back To Jobs overlay), 19 (Word print overlay), 22 (403 on /s/:slug — needs live console), 23–25, 27–31 (speed: Render paid instance / background queue), 35 (alt text on every image).

## Before deploy
- `.env`: optional `WORD_COUNT_TIMEOUT_MS` (default 25000), `PAGE_COUNT_TIMEOUT_MS` now defaults to 30000.
- Existing users with weak passwords can still log in; new rule applies on register/reset/change.
- Check the CSP in browser console once (Google sign-in, Razorpay, ImageKit images, YouTube guides).
- Test scripts now use `Shop@12345`. Note: `smoke-test.js` step "shopkeeper registers" was already failing (it doesn't send agreement acceptance), and it expects `subscription.active === false` after register — update it for the auto-trial.
- Real UPI test with a merchant UPI ID + MCC from a phone.
