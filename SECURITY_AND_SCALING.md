# Devique Print: Security Audit + Scaling Upgrade (25 Dec 2026)

## Tests run after the changes
- Smoke test: **46/46 passed** (`npm run smoke:arm`)
- Load test: **19/19 passed** (`npm run load:arm`): IDOR, NoSQL injection, XSS, idempotency, flaky storage, RAM
- New burst test: **10 shops x 100 customers = 1000 requests at the same moment -> 1000/1000 OK** (`npm run burst:arm`)

## 1. Security audit

### Already good (keep it)
| Area | Status |
|---|---|
| Shop dashboard URL | `/api/shop/*` needs a valid JWT + role `shopkeeper` + the shop must belong to that user. Typing `/dashboard` without login only shows the login page, and the API returns 401. |
| Admin URL | `/api/admin/*` needs role `superadmin`. Shopkeeper token gets 403. |
| Shop A vs Shop B (IDOR) | Every job query has `shop: req.shop._id`. Tested: 404. |
| Customer order page | Needs 32-char random accessKey, compared with timingSafeEqual. |
| Passwords | bcrypt cost 12, hash never returned in JSON. |
| JWT | HS256 pinned (no `alg:none` trick). |
| Captcha | Signed, 5 min expiry, one-time use. |
| Uploads | Extension + MIME + magic-bytes check, size + count limits, temp files on disk, private storage, 2-min signed download URLs. |
| Input | zod validation, admin search regex escaped, JSON body 100 KB. |
| Payments | Razorpay HMAC checked with timingSafeEqual, webhook amount check, idempotent `completePayment`, duplicate UTR blocked. |
| Headers | helmet, CORS allow-list, `x-powered-by` off, access key masked in logs. |
| Errors | 5xx message hidden in production. |

### Fixed in this update
| # | Problem | Risk | Fix |
|---|---|---|---|
| 1 | Password change did not log out old tokens (7 days valid) | Stolen token keeps working | `tokenVersion` in User + JWT; old tokens get 401 (API + Socket.IO). This device gets a new token. |
| 2 | Login limiter was per IP + email only | One IP could try thousands of emails | Extra per-IP limiter (100 / 15 min) on login + register |
| 3 | Login answered faster for unknown emails | Attacker finds which emails are registered | Dummy bcrypt compare for unknown email |
| 4 | Captcha endpoint unlimited | CPU / bandwidth abuse | 60 per 5 min per IP |
| 5 | Captcha one-time list only in RAM | With 2 servers, same captcha usable twice | Stored in Redis when `REDIS_URL` set |
| 6 | PDF parsed on the main thread | A crafted "PDF bomb" freezes the whole server | Worker-thread pool with 15s timeout, stuck worker killed |
| 7 | DOCX unzip had no size cap | Zip bomb eats RAM | `maxOutputLength` 2 MB |
| 8 | JWT_SECRET min 16 chars | Weak secret | 32+ chars required in production |
| 9 | Frontend had no security headers | Clickjacking etc. | X-Frame-Options, nosniff, HSTS, Referrer-Policy, Permissions-Policy in `client/vercel.json` |

### Still to do by you (needs a decision)
1. **Call the API directly, not through the Vercel `/api` rewrite.** Set `VITE_API_URL=https://devique-print-api.onrender.com`. Through the rewrite every customer reaches Render with Vercel's IP, so all shops share ONE rate limit (2000/min) and a busy hour can block everyone.
2. **.doc (old Word) files can carry macros.** The shop PC opens them. Either drop `.doc` or tell shops to keep Protected View on.
3. **Token in localStorage**: safe while there is no XSS (React escapes). Best: httpOnly cookie later.
4. **Superadmin 2FA** (TOTP) recommended, and change `SUPERADMIN_PASSWORD` from the example.
5. Suspended shop can still view / download its existing jobs (only profile edits are blocked). Decide if that is wanted.
6. Run `npm audit` before each release.

## 2. Scaling: "10 shops x 100 customers at the same time"

### Concepts applied
| Concept | Where | What it does |
|---|---|---|
| Stateless API + horizontal scaling | Redis layer | Run 2, 3, 5 instances behind Render's load balancer |
| Distributed rate limit | `rate-limit-redis` | One counter for all instances; Redis down -> fail open |
| Socket.IO Redis adapter | `services/realtime.js` | Job uploaded on server A rings the dashboard connected to server B |
| Distributed lock | cleanup cron | Only one instance cleans expired files each run |
| Circuit breaker (opossum) | `services/resilience.js` | ImageKit / Razorpay failing -> fast fail for 30s, then test again |
| Timeout + retry with backoff + jitter | all outside calls | No request hangs forever; 1 retry for short glitches |
| Worker-thread queue | `services/pagePool.js` | CPU work off the event loop, FIFO queue, bounded (503 when full) |
| Load shedding | `middleware/overload.js` | Event loop lag > 300 ms -> 503 + Retry-After (client already retries) |
| Idempotency keys | already present | Retry never creates a 2nd job |
| DB connection pool | `config/db.js` | 30 per instance, retry reads/writes, 45s socket timeout |
| Health / readiness | `/api/health/ready` | LB stops sending traffic to an instance with DB down or shutting down |
| Graceful shutdown | `index.js` | Deploy waits for in-flight uploads, then closes DB / Redis / workers |

### Deploy steps
1. Create Redis: Render -> New -> Key Value (or Upstash free). Copy the URL into `REDIS_URL`.
2. Render service -> Settings -> Health Check Path `/api/health/ready`.
3. Upgrade from Free to Starter (Free sleeps and has 512 MB), then Scaling -> 2 instances.
4. MongoDB Atlas: M0 allows 500 connections. 2 instances x 30 pool = 60, fine. Move to M10 when shops > 50.
5. Set `VITE_API_URL` to the Render URL (point 1 above) and redeploy Vercel.
6. Socket.IO with 2+ instances: client already tries WebSocket first (no sticky session needed). If a network blocks WebSockets, polling falls back to the 10s REST polling already in the app.

### Capacity guide (rough)
- 1 Starter instance: ~1000 light requests in ~6s burst (tested), uploads limited by bandwidth to ImageKit.
- Uploads are the heavy part. Next big step if traffic grows: **direct browser -> ImageKit upload with a signed token**, so file bytes never pass through the API.

### New env vars
`REDIS_URL`, `MONGO_POOL_SIZE`, `MAX_EVENT_LOOP_LAG_MS`, `EXTERNAL_TIMEOUT_MS`, `PAGE_WORKERS`, `PAGE_COUNT_TIMEOUT_MS`, `PAGE_QUEUE_MAX` (all optional, defaults set).

### Files changed / added
- Added: `config/redis.js`, `services/resilience.js`, `services/pagePool.js`, `workers/pageCount.js`, `middleware/overload.js`, `scripts/burst-test.js`
- Changed: `app.js`, `index.js`, `config/env.js`, `config/db.js`, `middleware/rateLimit.js`, `middleware/auth.js`, `models/User.js`, `routes/auth.js`, `routes/public.js`, `routes/billing.js`, `services/captcha.js`, `services/realtime.js`, `services/storage.js`, `services/cleanup.js`, `services/jobPricing.js`, `scripts/smoke-test.js`, `package.json`, `.env.example`, `render.yaml`, `client/vercel.json`, `client/src/components/PasswordForm.jsx`

---

# Update 2: Dashboard URL check, notifications, pay after print (25 Dec 2026)

## Tests
- Smoke 46/46, Load 19/19, new Feature test **10/10** (`npm run feature:arm`)

## 1. Dashboard URL copied to another laptop
Checked and secure. The dashboard URL has no secret in it. The login token lives only in that browser's storage, so a copied `/dashboard` link opens the login page, and every `/api/shop/*` call answers 401. Tested: no token, fake token, token signed with a wrong secret, `alg:none` token, expired token -> all 401. Shopkeeper token on admin -> 403. Shop B token on shop A job -> 404.

## 2. Notifications (why they did not show, and the fix)
| Bug | Fix |
|---|---|
| `new Notification()` throws on Android Chrome, so phones showed nothing | All notifications go through the service worker (`registration.showNotification`) |
| Permission was asked on page load; Chrome / Safari block that silently | **Enable Alerts** (shop) and **Notify Me When Printed** (customer) buttons ask on tap |
| Screen locked / tab closed -> Socket.IO dies, no alert | **Web Push** (VAPID): service worker `sw.js` gets the push even with the page closed |
| Phone unlocked -> stale page | Refresh + socket reconnect on `visibilitychange` |
| Notification click opened a new tab without the order | Customer order saved in localStorage |

Pushes sent: new job -> shop devices, customer paid / pay at counter -> shop, printed / completed -> customer (with amount).
iPhone: Web Push works only after Add To Home Screen (iOS 16.4+); `manifest.webmanifest` added for that.

**Setup (once):** `cd server && npm run vapid` -> put `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in Render env. Never change them later (all devices would need to subscribe again).

## 3. Pay after print + payment methods
Already in the code: rate card (B&W / colour, single / double, per paper size), server-side page counting, manual amount, "After Print Is Complete" mode, UPI deep link, QR, UTR verification. Added:
- **Show Bill To Customer** on/off. Off = customer sees only the token, no amount, no pay box.
- **Payment methods** the shop picks: UPI App buttons (GPay / PhonePe / Paytm, amount filled), Payment QR with exact amount + **Download QR**, Shop QR image, Pay At Counter (server rejects cash if turned off).
- After print the bill always shows (pages x copies x rate), and the page scrolls to the Pay box with a ding.
