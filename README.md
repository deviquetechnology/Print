# Devique Print — QR Print Service For Print Shops

**Devique Print** by **Devique Technology** ek SaaS hai xerox / print shops ke liye.
Customer shop ka QR scan karta hai, phone se file upload karta hai, aur usko ek **token number** milta hai.
Shopkeeper dashboard pe job dekhta hai aur one click mein print kar deta hai. Files apne aap delete ho jaati hain (1 hour se 1 day).
No WhatsApp, no pen drive.

```
printqr/
├── server/    Node.js + Express + MongoDB (Mongoose) API
├── client/    React + Vite + Tailwind website (landing, customer upload, shop dashboard, superadmin)
├── render.yaml  (optional Render blueprint for the API)
└── package.json (helper scripts for the whole repo)
```
hgjhg

---

## 1. What Is Inside

### Roles
| Role | Login | What they do |
|---|---|---|
| **Superadmin** | `/admin/login` | Plans, coupons, activation codes, payment settings, approve UPI payments, manage shops |
| **Shopkeeper** | `/login`, `/register` | Job dashboard, print, QR poster, renew plan |
| **Customer** | No login | Opens `/s/<shop-slug>` from the QR, uploads files, gets token |

### Customer flow
1. Customer scans shop QR → opens `https://your-site.com/s/sharma-xerox-centre`
2. Uploads one or more files (PDF, JPG, PNG, WEBP, DOC, DOCX, TXT — max 25 MB each, max 10 files)
3. For **each file**: copies, Colour / B&W, single / both sides, page range (e.g. `1-3,5`), paper size
4. Optional name, phone and note. Chooses **Keep File For**: 1 Hr, 6 Hr, 12 Hr or 1 Day (default and max = 1 day)
5. If the shop turned on **Show Price To Customer**, sees a live price (pages × copies × rate) before sending
6. Gets a **token number** (resets every day at midnight IST) and can watch status (Waiting / Printed / Completed)
7. If the shop turned on **Accept Online Payment (UPI)**: a **Pay ₹X** screen (UPI app buttons on phone, QR on desktop), then **I Have Paid** (UTR + optional screenshot) or **Pay At Shop**

If the shop's subscription has expired (or the shop is suspended), the upload page shows **"Shop Not Active"** and the server refuses uploads.

### File expiry (privacy)
* Every job has `expiresAt`. Files are stored on ImageKit as private assets.
* A **node-cron** job runs every 5 minutes: deletes expired ImageKit files and marks jobs `expired`. Legacy Cloudinary records are not downloadable or deleted by this version.
* A **MongoDB TTL index** (`purgeAt`) removes old job records automatically 7 days after expiry (`JOB_RECORD_RETENTION_DAYS`).
* Download / print checks `expiresAt` on every request, so an expired file can **never** be downloaded even if cron has not run yet.

### Shopkeeper dashboard
* Live job list (auto refresh every 5 seconds) with sound + browser / desktop notification on new job
* Token, customer, note, per-file print settings, **countdown to expiry**
* Preview (full screen, with **Back To Jobs**), **Print** (hidden iframe + `window.print()`), Download, Mark Printed / Done, Delete
* **Edit** on every file: copies, Colour / B&W, single / both sides, paper size, page range, and print formatting (font size, line height, margins, scale, orientation). Saved on the server; price is recalculated
* **Price + payment status** on each job (Unpaid / Customer Says Paid (UTR) / Paid · Verified / Pay At Shop), payment screenshot viewer, **Verify Payment** / **Mark Paid** / Undo
* **Today's Earnings** stat (verified payments today) + amount not verified yet
* Shop QR on dashboard + **QR & Poster** page: print A4 poster, download poster PNG, QR PNG and QR SVG (for flex printing)
* No active plan → **"Subscription Expired"** screen with **Renew Now** button

### Subscriptions & payments (all controlled by superadmin)
* **Plans**: name, price (INR), duration days, features (one per line), optional trial days, enable / disable
* **Payment methods** (each ON / OFF in Payment Settings, shops only see enabled ones):
  1. **Razorpay** — order created on server, Razorpay Checkout on client, HMAC signature verified on server, plus webhook backup. Subscription starts automatically.
  2. **Manual UPI** — superadmin sets UPI ID + uploads UPI QR. Shop pays, uploads screenshot + UTR → pending. Superadmin **Approve** (plan starts) or **Reject** (with reason). Same UTR cannot be used twice.
  3. **Activation code** — superadmin generates codes for a plan (single-use or N uses, optional expiry), exports CSV. Shop enters code → plan starts immediately.
* **Coupons**: percent discount, max uses, valid till, active. Work with Razorpay and Manual UPI. **Price is always recalculated on the server** — client amount is never trusted. A 100% coupon activates the plan without payment.
* **Stacking**: if a shop still has days left, a new plan / extension is added on top of the current end date. No days are lost.
* **Free trial**: once per shop, for plans that have trial days.

### Superadmin panel
Stats (shops, active subs, revenue, jobs today, pending payments), shops list (search, filter, view, suspend / activate), **Add Shop** manually (owner name, shop name, email, phone, password, optional plan), per shop: **add or remove N days** (removing never goes before today; reaching today = expired), assign plan, suspend / unsuspend, **Delete Account** (type the shop link to confirm; deletes shop, owner login, jobs, stored files and QR image; subscription payment records are kept and marked "Deleted Shop #xxxxxx" with screenshots removed), plans CRUD, coupons CRUD, activation codes (generate, list, filter, export CSV, disable), pending UPI approvals with screenshot, payment history, payment settings (toggles, UPI ID, UPI QR upload, Razorpay), change password.

### Security
helmet, CORS allow-list from env, rate limiting (auth, upload, payments, general API), file type allow-list **plus file signature check** (a renamed `.exe` cannot pass as `.pdf`), 25 MB size limit, zod input validation, role middleware, JWT + bcrypt (bcryptjs, pure JS so it installs on Windows / Render without build tools), private ImageKit storage with short-lived signed downloads, CSV-injection-safe export, no secrets in code (everything in `.env`).

### Shop pricing & customer payment (all controlled by the shopkeeper in Settings)
* **Rate card** (₹ per printed page / side): B&W Single, B&W Double, Colour Single, Colour Double.
  * **Simple mode**: A4 rates + one "Extra Per Page" for A3 / Legal / Letter (A5 = A4 rate).
  * **Per Paper Size mode**: own rates for A4, A3, Legal, Letter (empty = A4 rate, A5 = A4 rate).
* **Price = pages to print × copies × rate**. Pages are counted on the server: PDF exact (pdf-lib, after the page range), photo = 1, `.txt` estimated (~50 lines / page), `.docx` estimated from the Word file's own page count, `.doc` or unreadable = **"Price Confirmed At Shop"**. A page range outside the document is rejected.
* **The server always recalculates the price** (on upload and on every Edit). Any amount sent by the client is ignored; the customer page only shows an estimate.
* Toggles: **Show Price To Customer** and **Accept Online Payment (UPI)** (needs a UPI ID and a filled rate card). Shop UPI ID, payee name and optional UPI QR image.
* **Pay screen**: links are `upi://pay?pa=<upi>&pn=<name>&am=<amount>&cu=INR&tn=Token<no>`, plus Google Pay (`tez://upi/pay?…`), PhonePe (`phonepe://pay?…`) and Paytm (`paytmmp://pay?…`) with the same params. On desktop: QR made from the same `upi://` link + the shop's uploaded QR.
* Without a payment gateway a UPI payment **cannot be auto verified**: the customer enters the UTR (optional screenshot) → job shows **Customer Says Paid** → shopkeeper checks the bank / UPI app and clicks **Verify Payment**. Same UTR cannot be used on two orders of one shop. Online pay is offered only when the full amount is known (orders with a `.doc` file are Pay At Shop).
* Customer payment screenshots are private and deleted together with the job files on expiry.

### Print formatting (no setup needed)
Defaults: **font 12pt, line height 1.5, Normal margins (12.7 mm), Fit To Page, Auto orientation**. Change them in **Settings → Default Print Settings**; override per file with **Edit**.

| File type | What applies | How |
|---|---|---|
| Photos (JPG / PNG / WEBP) | Margins, scale (Fit / 100% / Custom %), orientation (Auto = by photo shape), paper size | Print page with CSS `@page` |
| Text (`.txt`) | Font size, line height, margins, scale (Custom % zooms the text), orientation, paper size | Rendered as HTML + print CSS |
| PDF | Margins, scale, orientation, paper size | With default settings and a PDF already on that paper size it prints **untouched**. Otherwise every page is re-laid on the chosen paper with pdf-lib in the browser. Font size / line height cannot change inside a PDF. Rotated / unreadable PDFs print as they are. |
| Word (`.doc` / `.docx`) | Copies only | Server converts Word to PDF with LibreOffice, then browser preview/print works; if conversion is unavailable, download and open in MS Word or LibreOffice Writer |

### Back To Jobs (print / preview never traps you)
* Preview opens full screen inside the dashboard with a **Back To Jobs** button; **Esc** and the browser **Back** button also close it (URL stays `/dashboard`).
* Print / Print All use a hidden iframe (the page never navigates). While the print window is open a small **Printing… / Back To Jobs** card is shown (Print All also has **Next File**). On `afterprint` it closes by itself and focus returns to the job card. If a PDF cannot be opened in a frame (e.g. Chrome set to download PDFs) it stops waiting after 12 s and asks you to use Download.

---

## 2. Requirements

* **Node.js 18.17+** (20 or 22 recommended)
* A free **MongoDB Atlas** cluster
* An **ImageKit** account for new production uploads
* Existing Cloudinary files are not supported by this ImageKit-only version; customers must re-upload them.
* A **Razorpay** account (only if you want online payment)
* For the desktop `.exe`: a **Windows** PC (building on Windows is easiest)

---

## 3. Setup — Step By Step

### Step 1: MongoDB Atlas
1. Go to <https://cloud.mongodb.com> → create free account → **Create Cluster** (M0 Free is fine, choose Mumbai region).
2. **Database Access** → Add New Database User → username + password (save it).
3. **Network Access** → Add IP Address → `0.0.0.0/0` (allow from anywhere, needed for Render / Railway).
4. **Database** → Connect → Drivers → copy the connection string. It looks like:
   `mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/devique_print?retryWrites=true&w=majority`
   Put `devique_print` as the database name (after `.net/`).

### Step 2: ImageKit
1. Go to <https://imagekit.io> → create an account.
2. In the ImageKit dashboard, copy the **Private Key** and the **URL Endpoint**.
3. Configure `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`, and `STORAGE_DRIVER=imagekit` in the server environment. New uploads are private; the API serves them only after authorization and expiry checks.

### Step 3: Razorpay (optional)
1. Go to <https://dashboard.razorpay.com> → sign up → use **Test Mode** first.
2. **Account & Settings → API Keys** → Generate Key → copy **Key Id** and **Key Secret**.
3. **Account & Settings → Webhooks** → Add New Webhook:
   * URL: `https://YOUR-API-DOMAIN/api/webhooks/razorpay`
   * Secret: any strong text (put the same in `RAZORPAY_WEBHOOK_SECRET`)
   * Events: `payment.captured`, `order.paid`, `payment.failed`
4. After testing, complete KYC and switch to **Live** keys.
5. In the Superadmin panel → Payment Settings → turn ON Razorpay. (If keys are missing in `.env`, Razorpay stays hidden for shops.)

### Step 4: Server `.env`
```bash
cd server
cp .env.example .env
```
Fill these (see `server/.env.example` for all):

| Key | Example | Note |
|---|---|---|
| `PORT` | `5000` | |
| `CORS_ORIGINS` | `http://localhost:5173,https://print.deviquetechnology.in` | Comma separated frontend URLs |
| `PUBLIC_WEB_URL` | `https://print.deviquetechnology.in` | Used inside the shop QR code (`{PUBLIC_WEB_URL}/s/{slug}`). **Only the origin** — scheme + host + port, no path, no trailing slash. For phone testing on Wi-Fi: `http://192.168.1.5:5173` (your PC's LAN IP). If a path like `/printify` is added the server now keeps only the origin and prints a warning. |
| `MONGODB_URI` | Atlas connection string | |
| `JWT_SECRET` | long random text | `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `BREVO_SMTP_USER` | Brevo SMTP login | Use the SMTP login from Brevo, not your account email unless Brevo shows that value |
| `BREVO_SMTP_KEY` | Brevo SMTP key | Use the SMTP key, not the Brevo API key; keep it secret |
| `BREVO_SMTP_HOST` / `BREVO_SMTP_PORT` | `smtp-relay.brevo.com` / `587` | Optional; port `465` uses implicit TLS |
| `BREVO_SENDER_EMAIL` | verified sender address | Must be verified in Brevo |
| `BREVO_SENDER_NAME` | `Devique Print` | Optional sender display name |
| `SUPERADMIN_EMAIL` | `info@deviquetechnology.in` | |
| `SUPERADMIN_PASSWORD` | `ChangeMe@123` | Placeholder! Use your own, change from panel after first login |
| `STORAGE_DRIVER` | `imagekit` | `local` = dev only, saves to `server/uploads-dev` |
| `IMAGEKIT_PRIVATE_KEY` | ImageKit private key | Keep it secret; set in Render Environment |
| `IMAGEKIT_URL_ENDPOINT` | `https://ik.imagekit.io/your_imagekit_id` | Needed to generate signed download URLs |
| `RAZORPAY_KEY_ID` / `_KEY_SECRET` / `_WEBHOOK_SECRET` | | Optional |
| `MAX_FILE_MB` | `10` | App limit per file; ImageKit Free plan allows up to 25 MB |

After pulling SMTP integration changes, run `npm install nodemailer` from the `server` directory to install the new dependency and update the lockfile.

### Step 5: Client `.env`
```bash
cd client
cp .env.example .env
```
| Key | Example |
|---|---|
| `VITE_API_URL` | `http://localhost:5000` (production: your API URL, e.g. `https://devique-print-api.onrender.com`) |

> In dev you can also leave `VITE_API_URL` empty — Vite proxies `/api` to `localhost:5000`.

### Step 6: Install, seed, run
```bash
# from the repo root
npm run install:all          # installs server + client

npm run seed                 # creates superadmin + 1 sample plan (Monthly Pro ₹299 / 30 days, 7 day trial)

npm run dev:server           # terminal 1 → API on http://localhost:5000
npm run dev:client           # terminal 2 → website on http://localhost:5173
```
Seed is safe to run again (it does not change an existing password). To reset the superadmin password to the `.env` value: `cd server && npm run seed -- --reset-password`.

### Step 7: First login checklist
1. Open <http://localhost:5173/admin/login> → login with `info@deviquetechnology.in` + your `SUPERADMIN_PASSWORD`.
2. **Change Password** right away.
3. **Payment Settings** → turn ON the methods you want, set UPI ID, upload UPI QR, **Save**.
4. **Plans** → edit the sample plan or make your own.
5. Register a test shop at <http://localhost:5173/register> (or **Shops → Add Shop** in the admin panel), start trial / redeem a code, open **Shop QR & Poster**, scan with your phone.
6. **Phone testing on the same Wi-Fi**: find your PC IP (`ipconfig` → e.g. `192.168.1.5`) and set in `server/.env`:
   `PUBLIC_WEB_URL=http://192.168.1.5:5173` (just the origin — no `/printify` or other path) and add `http://192.168.1.5:5173` to `CORS_ORIGINS`. Leave client `VITE_API_URL` empty (Vite proxies `/api`). `client/vite.config.js` already has `host: true`, so `npm run dev:client` is reachable from the phone. Restart the server after changing `.env`.
7. **Settings → Pricing & Customer Payment**: fill rates, turn on Show Price / Accept UPI, set your UPI ID. **Default Print Settings** are already set.

---

## 4. Build For Production
```bash
cd client && npm run build      # output in client/dist
cd server && npm start          # NODE_ENV=production in .env
```

## 5. Deploy Suggestions

### API → Render (or Railway)
* **Render**: New → Web Service → connect GitHub repo → Root Directory `server` → Build `npm ci` → Start `npm start` → add all env vars from `server/.env.example` (`NODE_ENV=production`, `STORAGE_DRIVER=imagekit`). Set ImageKit keys. Health check: `/api/health`. Or use the included `render.yaml` blueprint.
* **Railway**: New Project → Deploy from GitHub → set root to `server` → add variables → it runs `npm start`.
* After deploy, run seed once: Render Shell → `npm run seed` (or run it from your PC with the production `MONGODB_URI`).
* Free Render instances sleep after inactivity → the 5-minute cleanup cron only runs when awake. Downloads are still blocked after expiry, and cleanup runs on the next boot. For a print shop SaaS, a paid always-on instance (~$7/month) is recommended.

### Website → Vercel (or Netlify)
* **Vercel**: Import repo → Root Directory `client` → Framework Vite → Build `npm run build` → Output `dist` → env `VITE_API_URL`. `client/vercel.json` already handles `/s/:slug` and other routes.
* **Netlify**: Base dir `client`, build `npm run build`, publish `client/dist`. `public/_redirects` is already included.
* Add your site URL to `CORS_ORIGINS` and `PUBLIC_WEB_URL` in the server env, then redeploy the API.
* Custom domain idea: `print.deviquetechnology.in` (website) and `api.print.deviquetechnology.in` (API).

---

## 6. Testing

### Automated API smoke test (no real MongoDB / ImageKit / Razorpay needed)
```bash
cd server
npm run smoke
```
Uses `mongodb-memory-server` (downloads a MongoDB binary the first time), mocks storage, Razorpay, and the Nodemailer SMTP transport. It checks shop registration OTP delivery, cooldown/resend after expiry, incorrect-code rejection, successful verification and password login, plus password-reset OTP, password change, and session revocation. It also checks seed, admin login, plans, coupons, payment settings, "Subscription Expired" / "Shop Not Active" blocking, activation codes + CSV, stacking, QR generation, customer upload with per-file options + tokens, file type / fake file rejection, download, printed / done, shop isolation, expiry cleanup + 410 on expired download + TTL index, delete, coupon price recalculation, manual UPI pending / approve / reject / duplicate UTR, Razorpay order + HMAC verify (idempotent), webhook signature, 100% coupon, admin extend / assign / suspend, history, password change, and plan disable.
**v2 steps**: PUBLIC_WEB_URL reduced to origin, default print settings, shop rate card + UPI validation + UPI QR upload, server page count + price (client amount ignored), bad page range, UPI deep link + QR, customer UTR claim + screenshot → shop verify → today's earnings, duplicate UTR, `.txt` estimate / `.doc` price at shop / Pay At Shop, shopkeeper edit (price recalculated, other shop blocked), default print settings vs per-file override, per-size rate card, superadmin Add Shop (with plan + login), add / remove days (stops at now → expired), delete shop (confirm, files + jobs + login removed, payments anonymised), expiry cleanup removes payment screenshots.

On ARM64 Linux (e.g. some cloud sandboxes) use `npm run smoke:arm` (MongoDB has no Debian ARM build, so it downloads the Ubuntu one).

---

## 8. API Quick Reference
| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register` (starts email OTP verification), `POST /api/auth/register/verify` (creates account and session), `POST /api/auth/register/resend`, `POST /api/auth/password/forgot`, `POST /api/auth/password/reset`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/change-password` |
| Public | `GET /api/public/plans`, `GET /api/public/shops/:slug` (incl. public rate card), `POST /api/public/shops/:slug/jobs` (multipart `files[]`, `options` JSON array, `retentionHours`, name, phone, note → token + server price + payment info), `GET /api/public/jobs/:id?key=` (status, price, UPI link + QR), `POST /api/public/jobs/:id/payment` (multipart `key`, `method=upi\|shop`, `utr`, optional `screenshot`) |
| Shop | `GET /api/shop/me`, `PUT /api/shop/profile`, `GET /api/shop/qr`, `GET /api/shop/settings`, `PUT /api/shop/pricing`, `POST/DELETE /api/shop/pricing/upi-qr`, `PUT /api/shop/print-defaults`, `GET /api/shop/stats` (incl. `earningsToday`), `GET /api/shop/jobs?view=active\|done\|expired\|all`, `GET/DELETE /api/shop/jobs/:id`, `PATCH /api/shop/jobs/:id/status`, `PATCH /api/shop/jobs/:id/files/:fileId` (edit options / print settings), `PATCH /api/shop/jobs/:id/payment` (`verified\|unpaid\|at_shop`), `GET /api/shop/jobs/:id/payment-screenshot`, `GET /api/shop/jobs/:id/files/:fileId[?download=1]` |
| Billing | `GET /api/billing/options`, `POST /api/billing/quote`, `POST /api/billing/trial`, `POST /api/billing/razorpay/order`, `POST /api/billing/razorpay/verify`, `POST /api/billing/upi`, `POST /api/billing/redeem`, `GET /api/billing/history` |
| Webhook | `POST /api/webhooks/razorpay` |
| Admin | `/api/admin/stats`, `/shops` (GET list, POST add shop), `/shops/:id` (GET, DELETE `?confirm=<slug>`), `/shops/:id/status`, `/shops/:id/extend`, `/shops/:id/adjust` (`days` ±N), `/shops/:id/assign-plan`, `/plans`, `/coupons`, `/codes`, `/codes/generate`, `/codes/export.csv`, `/payments`, `/payments/:id/screenshot`, `/payments/:id/approve`, `/payments/:id/reject`, `/settings`, `/settings/upi-qr` |

New shop registration and password recovery use Brevo email OTPs: codes expire after 10 minutes, allow five incorrect attempts, and can be resent once per minute (with a five-per-hour cap). A password reset revokes existing sessions. Existing password login and provisioned admin accounts are unchanged.

Error format: `{ "error": "Message", "code": "SUBSCRIPTION_EXPIRED" }` (status 402 for expired plan, 403 `SHOP_SUSPENDED` / `SHOP_NOT_ACTIVE`, 410 for expired files).

---

## 9. Common Problems
| Problem | Fix |
|---|---|
| `Missing / invalid env vars` on start | Fill the server environment (`MONGODB_URI`, strong `JWT_SECRET`, ImageKit keys) |
| `EMAIL_NOT_CONFIGURED` on shop registration or password reset | Set `BREVO_SMTP_USER`, `BREVO_SMTP_KEY`, and a verified `BREVO_SENDER_EMAIL` in the server environment |
| `EMAIL_DEPENDENCY_MISSING` | Run `npm install nodemailer` in the `server` directory |
| Website says Network Error | Check `VITE_API_URL` and that the site URL is in `CORS_ORIGINS` |
| QR opens localhost on phone | Set `PUBLIC_WEB_URL` to your live site (or your PC's Wi-Fi IP in dev, e.g. `http://192.168.1.5:5173`) and restart the server |
| QR link gives 404 / shows `/printify/s/...` | `PUBLIC_WEB_URL` must be only the origin. v2 strips any path automatically; the correct shop link is always `/s/<shop-slug>` |
| Customer says paid but no money | UPI cannot be auto verified. Check the UTR in your bank / UPI app before clicking **Verify Payment** |
| PDF "Print" shows a message to download | Chrome is set to download PDFs (Settings → Privacy → Site Settings → PDF documents → Open in Chrome), |
| Razorpay button not showing | Keys missing in server `.env` or Razorpay toggle OFF in Payment Settings |
| Word file "Print" downloads instead | Deploy the API with the included Dockerfile so LibreOffice is installed; otherwise download and open in MS Word |

---

Made with ❤️ by **Devique Technology** · info@deviquetechnology.in

---

## What's New (Dec 2026)

### One Login For Everyone + Captcha
* `/login` is the **only** login page. Super Admin and Shopkeeper use the same form; the server answers with the `role` and the site opens **/admin** or **/dashboard** automatically. `/admin/login` now redirects to `/login`.
* Login and Register have an **image captcha** made by our own server (`GET /api/auth/captcha`). No Google keys needed. Every captcha works once and expires in 5 minutes. Turn it off with `CAPTCHA=off` in the server `.env`.

### Continue with Google (Login + Register)

1. Google Cloud Console -> APIs & Services -> Credentials -> **Create Credentials -> OAuth client ID** -> type **Web application**.
2. Under **Authorized JavaScript origins** add your site URLs, e.g. `https://your-site.vercel.app` and `http://localhost:5173`. (No redirect URI needed, the popup flow is used.)
3. Put the Client ID in the **server** env: `GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com` and restart. The client reads it from `GET /api/auth/google/config`, so nothing is needed in the Vercel env.
4. Empty `GOOGLE_CLIENT_ID` = the Google button is hidden.

* Google sign-up asks only for the agreement tick. The shop is created at once and the owner fills Shop Name, Mobile, City and Address in **Settings** (all editable). Google users can set a password later in Settings -> Set A Password.
* Login with Google on an email that is not registered sends the user to Register (agreement tick, then the account is created).
* An existing email+password account that clicks Google with the same Gmail is linked automatically (Google has verified the email).

### Agreements & Consent (Super Admin -> Agreements)

* Terms of Service, Privacy Notice and Acceptable Use are created on first start. Super Admin can add, edit, activate / deactivate and delete them.
* Register (email or Google) is blocked until the agreement box is ticked (server checks it too).
* Editing the title or text publishes a new version (v1.0 -> v2.0). Logged-in shops see a pop-up and must accept again. Every acceptance (account, version, time, IP, browser) is stored in `agreementacceptances` and is never changed.

### Real-Time Notifications (Socket.IO)
| Who | Gets | When |
|---|---|---|
| Shopkeeper dashboard | Beep + toast + browser / desktop notification | The second a customer uploads files |
| Shopkeeper dashboard | "Customer Says Paid · Verify" / "Will Pay At Counter" | Customer pays or chooses Pay At Shop |
| Customer order page | Sound + vibration + notification "Printed! Please Collect" | Shopkeeper clicks **Print / Mark Printed** |
| Customer order page | "Order Completed" / "Shop Updated Your Total" / "Payment Verified" | Mark Done, price change, verify |
| Super Admin | "New Payment From <shop>" | A shop submits a manual UPI payment |

Dashboard and order page show a green **Live** badge. If the connection drops, they fall back to polling automatically. No extra setup: Socket.IO runs on the same server and port (Render supports WebSockets). It uses the same `CORS_ORIGINS`.

### Payment Before Or After Print (Shopkeeper's Choice)
* **Settings → Pricing → "When Should The Customer See The Price & Pay Button?"**
  * **Right After Upload** (old behaviour)
  * **After Print Is Complete**: the customer sees "Total will appear after printing". When you click Print / Mark Printed, the amount and the UPI Pay button appear on their phone instantly.
* **Quick Price Per Page**: type one B&W price (e.g. ₹5) and one Colour price (e.g. ₹10) → **Apply To Rate Card** → **Save Pricing**.
* **Manual amount on any job**: on the dashboard click **Set Amount / Change Amount**, type the final ₹ and **Apply** (the customer sees it live). **Use Rate Card** goes back to the calculated price.

### Home Page
New sections: For Customers / For Shopkeepers, **How To Use videos** (tabs for customers and shopkeepers), more features, FAQ.

**Add your YouTube videos:** open `client/src/lib/videos.js` and paste only the video ID, e.g. `https://www.youtube.com/watch?v=AbC123xyz` → `id: 'AbC123xyz'`. Empty id shows "Video Coming Soon".

### Tests
* `npm run smoke` (46 steps) and the new `npm run realtime` (12 steps: captcha, role login, live events, payment after print, manual amount). On ARM Linux use `smoke:arm` / `realtime:arm`.

### Shop Health (churn call list) — Super Admin → Shop Health
* Every new job (customer QR upload or walk-in) stamps `lastJobAt` on the shop (job records are purged after a few days, so activity lives on the shop). Old shops are back-filled at server start from the jobs still stored.
* Buckets: **Healthy** (job in last 2 days), **Cooling** (2–N days), **Inactive** (no job for N+ days, default 7), **Never Used** (joined N+ days ago, zero jobs), plus **Plan Ends In 7 Days** and **Expired (Last 30 Days)**.
* **To Call** list = Inactive + Never Used, running plan, not suspended, not snoozed. Oldest activity on top. Shows owner, phone (tap to call / WhatsApp with a ready message), last job, last dashboard visit, plan, last call.
* **Log Call**: outcome (Talked / No Answer / Call Back / Will Use Again / Not Interested / Complaint), note, and hide from the list for N days. A new print job clears the snooze. Full call history on Shop Detail.
* **Export Call List** (CSV), red badge on the sidebar and a "Shops To Call" card on the dashboard.
* API: `GET /api/admin/health?days=7&segment=call|inactive|never|cooling|healthy|snoozed|expiring|lapsed|all&plan=active|all&q=`, `GET /api/admin/health/export.csv`, `POST /api/admin/health/shops/:id/follow-up`, `DELETE /api/admin/health/shops/:id/snooze`.

### Services catalogue (lamination, binding, spiral, photo prints, passport photos)
* Shop Settings → Pricing → **Services & Rates**: one-tap presets (Lamination · Per Sheet, Binding · Per Book, Spiral Binding · Per Book, Photo Print 4×6 · Per Photo, Passport Photos · Set Of 8) plus **Custom Service**. Each has its own name, unit, rate and Show/Hide toggle.
* Customer upload page: **Extra Services** card with Add / − / + qty. Live estimate includes them (when prices are shown). Server re-prices: price = qty × shop rate; unknown or hidden services are ignored.
* Job stores `services: [{ key, name, unit, qty, unitPrice, price }]` and they are added to `amount`. A line keeps the rate it was added with.
* Shop dashboard: service chips on every job + **Add / Edit Services** (shop can also add hidden services). `PUT /api/shop/jobs/:id/services { services: [{ key, qty }] }`. Customer order page lists the services.
* A rate card with only services (no page rates) still works: pages show as "At Shop", services are priced.


---

## Earnings Report (Shop → Earnings Report)
* Daily / monthly report: **jobs, B&W pages vs colour pages, B&W / colour / services amount, total billed, UPI vs cash, total earned, not collected**.
* Presets: Today, Yesterday, This Week, This Month, Last Month, This Year, or any custom range (daily up to 366 days, monthly up to 36 months).
* **Download PDF** (A4 landscape, summary + day/month table) and **Download Excel** (.xlsx: Summary, Day Wise / Month Wise, All Jobs sheets).
* Job cards now have **Paid Cash** and **Paid UPI** buttons (a customer UTR → Verify Payment = UPI). Old jobs: UTR = UPI, else cash.
* Report lines live in the new `EarningEntry` collection (no files, no phone), so reports keep working after jobs are purged. Kept `REPORT_RETENTION_DAYS` (default 1095). Jobs still stored are copied in at server start. Deleting a shop deletes its report lines.
* Earned = payments marked Paid / Verified. A job counts on its token day (IST). Deleted jobs are left out unless already paid.
* API: `GET /api/shop/reports/earnings?from=YYYY-MM-DD&to=YYYY-MM-DD&group=day|month`, `GET /api/shop/reports/earnings/export.pdf|export.xlsx?...`, `PATCH /api/shop/jobs/:id/payment` now takes `method: upi|cash`.

## Shop Timing & Status (Shop → Shop Timing & Status)
* **Open Now / Close** (for 30 min, 1 hr, 2 hr, 4 hr or until opened again) and **Busy: Auto / Busy / Not Busy**.
* **Day wise open / close time** for all 7 days (closed days, past-midnight and 24-hour days supported, IST).
* **Wait time**: Auto (waiting jobs × minutes per job), Set By Me (e.g. 10 min), or Do Not Show. Auto busy when N+ jobs are waiting.
* **ON / OFF switches for the customer QR page**: Open/Closed + today's time, Busy, Wait Time ("~10 Min Wait"), Full Weekly Timing. Optional message (e.g. "Lunch Break, Back At 2 PM").
* **Allow Uploads While Closed** (off by default): when off, the QR page says "Shop Is Closed Now · Opens Tomorrow 9 AM" and the server refuses uploads (`SHOP_CLOSED`). Walk-in uploads are never blocked.
* Dashboard shows a live status pill. Customer page refreshes the status every minute.
* API: `GET/PUT /api/shop/availability`; `GET /api/public/shops/:slug` now has `availability`.

Test both: `npm run report --prefix server` (ARM: `npm run report:arm --prefix server`).
hh
