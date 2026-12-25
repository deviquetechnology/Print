# Devique Print — Performance Notes (v3 Fast)

Measured locally with a production build (`vite build`), the real Express API, in-memory MongoDB,
`STORAGE_DRIVER=local`, 60 seeded jobs, a gzip static server (like Vercel), and Playwright Chromium with
**4x CPU throttle + Fast 3G** (562 ms RTT, ~1.4 Mbps). Mobile = 390 px, desktop = 1440 px. Medians of 2–4 runs.

| | Before | After |
|---|---|---|
| Landing JS downloaded (gzip) | 378 KB (incl. three.js 218 KB + framer/gsap 68 KB) | **79 KB** |
| Landing total transfer / requests | 485 KB / 29 | **187 KB / 15** |
| Landing FCP / LCP (mobile) | 6.3 s / 7.0 s | **3.5 s / 4.1 s** |
| Landing FCP / LCP (desktop) | 7.0 s / 7.3 s | **4.2 s / 4.8 s** |
| Landing Total Blocking Time (mobile / desktop) | 10.8 s / 8.1 s | **0.2 s / 0.02 s** |
| Scroll: long tasks / janky frames (mobile) | 31 / 110 | **~16 / ~48** |
| Landing text left invisible (opacity 0) | 27 blocks (Features etc.) | **0** |
| Shop dashboard ready (mobile / desktop) | 9.1 s / 11.1 s | **5.8 s / 6.7 s** |
| Shop dashboard JS | 174 KB | **149 KB** |
| Job list payload (40 jobs) | 39.6 KB (no gzip) | **~2 KB (gzip, projected fields)** |
| API calls caused by 5 quick uploads | 10 | **2** (debounced) |
| Admin dashboard ready (mobile / desktop) | 7.1 s / 7.5 s | **5.9 s / 4.8 s** |
| Admin first-load API calls / JS | 3 / 153 KB | **2 / 98 KB** |

## What changed

**Landing**
- GSAP removed. Scroll reveal is now one IntersectionObserver + CSS (transform/opacity only). Only
  elements that start below the fold are hidden, and every hidden element is revealed when it scrolls in,
  so no section can stay blank (the old GSAP `from()` + re-run on plans load left Features at opacity 0).
- framer-motion removed from the landing (hero intro and video tabs use CSS keyframes).
- three.js hero loads only on capable desktops (≥1024 px, ≥4 cores, ≥4 GB, real GPU, no reduced motion /
  data saver), after `load` + idle. Phones and low-power devices get `HeroStatic` (SVG + CSS, same look).
  The 3D canvas renders only while on screen and the tab is visible, dpr is capped at 1.5, and a frame-rate
  guard falls back to the static hero if the device cannot hold ~24 fps.
- Big `blur-3xl` blobs replaced with radial gradients; header backdrop blur only from `md` up.
- Google Fonts load without blocking first paint (`display=swap`, async stylesheet, preconnect).
- The landing chunk is modulepreloaded from `index.html`.

**Bundles** (`vite.config.js`)
- Vendor chunks: `react`, `three`, `motion`, `socket`, `pdf`, `icons`, `toast`. React is no longer
  bundled inside the framer-motion chunk (which forced 194 KB onto every page).
- socket.io-client is loaded only by the shop dashboard, the admin layout and the customer order status
  (after the order exists). pdf-lib stays lazy.

**Dashboards**
- One shared, reference-counted socket per dashboard (no reconnect on page switches / StrictMode).
- Socket bursts are debounced (350 ms) and loads are coalesced (one request at a time); fallback polling
  only runs when nothing refreshed recently.
- Job list paginated (40 + "Show More Jobs"), unchanged jobs keep their object identity, `JobCard` is
  memoised, framer `layout` animation removed, one shared 1 s timer for all countdowns.
- Job list + stats start together with `/shop/me` (no waterfall); shop QR cached for the session.
- Admin: `/admin/stats` shared between layout and Stats page and started with `/auth/me`.
- Customer order page: no extra fetch on every socket connect/disconnect.

**Server**
- `compression` middleware (gzip JSON; PDFs / images skipped).
- `/shop/jobs` uses `.lean()` + a projection without storage / secret fields.
- Shop QR images cached in memory (were rendered on every dashboard visit, ~100 ms CPU).
- Cache-Control on `/public/plans` (5 min) and `/public/shops/:slug` (15 s + SWR), ETag 304s as before.
- New indexes: Job `{shop, status, createdAt}`, Shop `{createdAt}`, `{status, subscriptionEndsAt}`,
  Payment `{status, createdAt}`, `{shop, createdAt}`, ActivationCode `{createdAt}`.

**Caching**
- Service worker: network-first for HTML (offline fallback, not in the Electron app), cache-first for
  hashed `/assets/*`, never touches `/api` or `/socket.io`. Old caches are cleared on activate.
- `vercel.json` / `_headers`: `/assets/*` cached for 1 year (immutable), `index.html` and `sw.js` no-cache.
