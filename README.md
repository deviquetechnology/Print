# Devique Print — QR Print Service For Print Shops

**Devique Print** by **Devique Technology** ek SaaS hai xerox / print shops ke liye.
Customer shop ka QR scan karta hai, phone se file upload karta hai, aur usko ek **token number** milta hai.
Shopkeeper dashboard pe job dekhta hai aur one click mein print kar deta hai. Files apne aap delete ho jaati hain (1 hour se 1 day).
No WhatsApp, no pen drive.

```
printqr/
├── server/    Node.js + Express + MongoDB (Mongoose) API
├── client/    React + Vite + Tailwind website (landing, customer upload, shop dashboard, superadmin)
├── desktop/   Electron app for shopkeepers on Windows (silent printing, printer picker, alerts)
├── render.yaml  (optional Render blueprint for the API)
└── package.json (helper scripts for the whole repo)
```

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
2. Uploads one or more files (PDF, JPG, PNG, WEBP, DOC, DOCX — max 25 MB each, max 10 files)
3. For **each file**: copies, Colour / B&W, single / both sides, page range (e.g. `1-3,5`), paper size
4. Optional name, phone and note. Chooses **Keep File For**: 1 Hr, 6 Hr, 12 Hr or 1 Day (default and max = 1 day)
5. Gets a **token number** (resets every day at midnight IST) and can watch status (Waiting / Printed / Completed)

If the shop's subscription has expired (or the shop is suspended), the upload page shows **"Shop Not Active"** and the server refuses uploads.

### File expiry (privacy)
* Every job has `expiresAt`. Files are stored on Cloudinary with `type: private` (never public).
* A **node-cron** job runs every 5 minutes: deletes expired files from Cloudinary and marks jobs `expired`.
* A **MongoDB TTL index** (`purgeAt`) removes old job records automatically 7 days after expiry (`JOB_RECORD_RETENTION_DAYS`).
* Download / print checks `expiresAt` on every request, so an expired file can **never** be downloaded even if cron has not run yet.

### Shopkeeper dashboard
* Live job list (auto refresh every 5 seconds) with sound + browser / desktop notification on new job
* Token, customer, note, per-file print settings, **countdown to expiry**
* Preview, **Print** (hidden iframe + `window.print()`), Download, Mark Printed / Done, Delete
* Shop QR on dashboard + **QR & Poster** page: print A4 poster, download poster PNG, QR PNG and QR SVG (for flex printing)
* No active plan → **"Subscription Expired"** screen with **Renew Now** button
* **Download Desktop App** button (link comes from `VITE_DESKTOP_DOWNLOAD_URL`)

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
Stats (shops, active subs, revenue, jobs today, pending payments), shops list (search, filter, view, suspend / activate, extend N days, assign plan), plans CRUD, coupons CRUD, activation codes (generate, list, filter, export CSV, disable), pending UPI approvals with screenshot, payment history, payment settings (toggles, UPI ID, UPI QR upload, Razorpay), change password.

### Security
helmet, CORS allow-list from env, rate limiting (auth, upload, payments, general API), file type allow-list **plus file signature check** (a renamed `.exe` cannot pass as `.pdf`), 25 MB size limit, zod input validation, role middleware, JWT + bcrypt (bcryptjs, pure JS so it installs on Windows / Render without build tools), private Cloudinary storage, CSV-injection-safe export, no secrets in code (everything in `.env`).

---

## 2. Requirements

* **Node.js 18.17+** (20 or 22 recommended)
* A free **MongoDB Atlas** cluster
* A free **Cloudinary** account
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

### Step 2: Cloudinary
1. Go to <https://cloudinary.com> → sign up free.
2. Dashboard → copy **Cloud Name**, **API Key**, **API Secret**.
3. That's it. The app uploads customer files as `private` (not public) and streams them through the server only after login + expiry check.
4. Tip: if PDF downloads fail with 401, open Cloudinary **Settings → Security** and turn ON **"Allow delivery of PDF and ZIP files"**.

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
| `PUBLIC_WEB_URL` | `https://print.deviquetechnology.in` | Used inside the shop QR code |
| `MONGODB_URI` | Atlas connection string | |
| `JWT_SECRET` | long random text | `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `SUPERADMIN_EMAIL` | `info@deviquetechnology.in` | |
| `SUPERADMIN_PASSWORD` | `ChangeMe@123` | Placeholder! Use your own, change from panel after first login |
| `STORAGE_DRIVER` | `cloudinary` | `local` = dev only, saves to `server/uploads-dev` (no Cloudinary needed) |
| `CLOUDINARY_CLOUD_NAME` / `_API_KEY` / `_API_SECRET` | | |
| `RAZORPAY_KEY_ID` / `_KEY_SECRET` / `_WEBHOOK_SECRET` | | Optional |
| `MAX_FILE_MB` | `25` | Per file |

### Step 5: Client `.env`
```bash
cd client
cp .env.example .env
```
| Key | Example |
|---|---|
| `VITE_API_URL` | `http://localhost:5000` (production: your API URL, e.g. `https://devique-print-api.onrender.com`) |
| `VITE_DESKTOP_DOWNLOAD_URL` | Link to your `.exe` (GitHub Release / Google Drive) |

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
5. Register a test shop at <http://localhost:5173/register>, start trial / redeem a code, open **Shop QR & Poster**, scan with your phone (phone and PC on the same Wi-Fi → use your PC IP in `PUBLIC_WEB_URL` and run `npm run dev -- --host` in client).

---

## 4. Build For Production
```bash
cd client && npm run build      # output in client/dist
cd server && npm start          # NODE_ENV=production in .env
```

## 5. Deploy Suggestions

### API → Render (or Railway)
* **Render**: New → Web Service → connect GitHub repo → Root Directory `server` → Build `npm ci` → Start `npm start` → add all env vars from `server/.env.example` (`NODE_ENV=production`). Health check: `/api/health`. Or use the included `render.yaml` blueprint.
* **Railway**: New Project → Deploy from GitHub → set root to `server` → add variables → it runs `npm start`.
* After deploy, run seed once: Render Shell → `npm run seed` (or run it from your PC with the production `MONGODB_URI`).
* Free Render instances sleep after inactivity → the 5-minute cleanup cron only runs when awake. Downloads are still blocked after expiry, and cleanup runs on the next boot. For a print shop SaaS, a paid always-on instance (~$7/month) is recommended.

### Website → Vercel (or Netlify)
* **Vercel**: Import repo → Root Directory `client` → Framework Vite → Build `npm run build` → Output `dist` → env `VITE_API_URL`, `VITE_DESKTOP_DOWNLOAD_URL`. `client/vercel.json` already handles `/s/:slug` and other routes.
* **Netlify**: Base dir `client`, build `npm run build`, publish `client/dist`. `public/_redirects` is already included.
* Add your site URL to `CORS_ORIGINS` and `PUBLIC_WEB_URL` in the server env, then redeploy the API.
* Custom domain idea: `print.deviquetechnology.in` (website) and `api.print.deviquetechnology.in` (API).

---

## 6. Desktop App (Windows .exe)

The desktop app opens the shopkeeper dashboard inside Electron and adds:
* **Printer picker** + **Print Test Page** (Settings: `Ctrl + ,` or the "Printer Settings" button on the dashboard)
* **Silent printing** straight to the chosen printer (no print dialog):
  * Images → `webContents.print({ silent: true, deviceName })`
  * PDF → bundled SumatraPDF via `pdf-to-printer` (supports copies, B&W, duplex, page range, paper size)
  * Word → Windows "PrintTo" (needs MS Word installed)
* **Desktop notification** + taskbar flash on every new job, runs in the system tray when closed
* Configurable **Dashboard Web URL** (default comes from `desktop/config.json`)

### Run in dev
```bash
cd desktop
npm install
# point it to your local website:
set DEVIQUE_WEB_URL=http://localhost:5173 && npm start        (Windows CMD)
DEVIQUE_WEB_URL=http://localhost:5173 npm start               (Mac / Linux)
```

### Build the .exe
1. Edit `desktop/config.json` → set `"webUrl"` to your live website, e.g. `https://print.deviquetechnology.in`.
2. On a Windows PC:
   ```bash
   cd desktop
   npm install
   npm run dist
   ```
3. Installer is created at `desktop/release/Devique-Print-Setup-1.0.0.exe`.
4. Upload it (GitHub Releases / Google Drive / your server) and put the link in client env `VITE_DESKTOP_DOWNLOAD_URL`.
5. Windows SmartScreen may warn for unsigned apps → "More info → Run anyway". For a clean install, buy a code-signing certificate later.

---

## 7. Testing

### Automated API smoke test (no real MongoDB / Cloudinary / Razorpay needed)
```bash
cd server
npm run smoke
```
Uses `mongodb-memory-server` (downloads a MongoDB binary the first time), mocks Cloudinary with in-memory storage and mocks Razorpay order creation. It checks 32 steps: seed, admin login, plans, coupons, payment settings, shop register, "Subscription Expired" / "Shop Not Active" blocking, activation codes + CSV, stacking, QR generation, customer upload with per-file options + tokens, file type / fake file rejection, download, printed / done, shop isolation, expiry cleanup + 410 on expired download + TTL index, delete, coupon price recalculation, manual UPI pending / approve / reject / duplicate UTR, Razorpay order + HMAC verify (idempotent), webhook signature, 100% coupon, admin extend / assign / suspend, history, password change, plan disable.

On ARM64 Linux (e.g. some cloud sandboxes) use `npm run smoke:arm` (MongoDB has no Debian ARM build, so it downloads the Ubuntu one).

---

## 8. API Quick Reference
| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/change-password` |
| Public | `GET /api/public/plans`, `GET /api/public/shops/:slug`, `POST /api/public/shops/:slug/jobs` (multipart `files[]`, `options` JSON array, `retentionHours`, name, phone, note), `GET /api/public/jobs/:id?key=` |
| Shop | `GET /api/shop/me`, `PUT /api/shop/profile`, `GET /api/shop/qr`, `GET /api/shop/stats`, `GET /api/shop/jobs?view=active\|done\|expired\|all`, `GET/DELETE /api/shop/jobs/:id`, `PATCH /api/shop/jobs/:id/status`, `GET /api/shop/jobs/:id/files/:fileId[?download=1]` |
| Billing | `GET /api/billing/options`, `POST /api/billing/quote`, `POST /api/billing/trial`, `POST /api/billing/razorpay/order`, `POST /api/billing/razorpay/verify`, `POST /api/billing/upi`, `POST /api/billing/redeem`, `GET /api/billing/history` |
| Webhook | `POST /api/webhooks/razorpay` |
| Admin | `/api/admin/stats`, `/shops`, `/shops/:id`, `/shops/:id/status`, `/shops/:id/extend`, `/shops/:id/assign-plan`, `/plans`, `/coupons`, `/codes`, `/codes/generate`, `/codes/export.csv`, `/payments`, `/payments/:id/screenshot`, `/payments/:id/approve`, `/payments/:id/reject`, `/settings`, `/settings/upi-qr` |

Error format: `{ "error": "Message", "code": "SUBSCRIPTION_EXPIRED" }` (status 402 for expired plan, 403 `SHOP_SUSPENDED` / `SHOP_NOT_ACTIVE`, 410 for expired files).

---

## 9. Common Problems
| Problem | Fix |
|---|---|
| `Missing / invalid env vars` on start | Fill `server/.env` (MONGODB_URI, JWT_SECRET 16+ chars, Cloudinary keys or `STORAGE_DRIVER=local`) |
| Website says Network Error | Check `VITE_API_URL` and that the site URL is in `CORS_ORIGINS` |
| QR opens localhost on phone | Set `PUBLIC_WEB_URL` to your live site (or your PC's Wi-Fi IP in dev) |
| Razorpay button not showing | Keys missing in server `.env` or Razorpay toggle OFF in Payment Settings |
| PDF download 401 from Cloudinary | Cloudinary Settings → Security → allow PDF delivery |
| Word file "Print" downloads instead | Browsers cannot render .doc/.docx — use the desktop app or print from MS Word |

---

Made with ❤️ by **Devique Technology** · info@deviquetechnology.in
