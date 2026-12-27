# Devique Print — Production Readiness Audit

Audit date: 27 Dec 2026

## Decision

**Production dependency audit is clean for runtime packages.** The web-only build and full local regression suites pass. Before launch, complete the environment and operational checklist below.

## Completed

- Removed the Electron/Windows desktop app, installer/download archive, bridge checks, silent-print branches, printer settings UI, and desktop marketing copy.
- Kept browser printing, browser/push notifications, PDF editing, payments, and dashboard flows intact.
- Upgraded runtime dependencies: Mongoose 9, MongoDB driver 7.9.1, Nodemailer 11, Zod 4, node-cron 4, and React Router 7.
- Removed the old MongoDB override that forced a vulnerable driver version.
- Made the Node runtime requirement explicit: **Node 20.19+**.
- Wired `.doc/.docx/.odt/.rtf` preview and Print to the server LibreOffice PDF converter, with a safe download fallback. Render now uses the included Dockerfile so LibreOffice is installed.

## Verification

- Server security regression tests: **7/7 passed** (`npm run test:fixes --prefix server`).
- Full API smoke coverage: **49/49 passed** (`npm run smoke:arm --prefix server`).
- Feature/edit and isolation coverage: **10/10 passed** (`npm run feature:arm --prefix server`).
- Realtime/socket and captcha coverage: **12/12 passed** (`npm run realtime:arm --prefix server`).
- Burst check: **1,000/1,000 requests returned 200** (`npm run burst:arm --prefix server`).
- Client production build: **passed** (`npm run build --prefix client`).
- Server runtime audit: **0 vulnerabilities** (`npm audit --omit=dev`).
- Client runtime audit: **0 vulnerabilities** (`npm audit --omit=dev`).
- Secret scan: no committed `.env` file or private-key/API-key pattern found in source files.
- Desktop application code references: none in application code; `electron-to-chromium` is only a normal browser-compatibility transitive package.

## Remaining non-runtime audit notes

The full server audit still reports moderate issues in development-only tooling (`nodemon`/`minimatch`) and critical advisories reachable through `mongodb-memory-server`, which is used only by local test scripts. These are not included in the production runtime audit, but should be upgraded before CI/test environments are treated as security-sensitive.

## Before launch

1. Run the full smoke, feature, realtime, and burst suites again in CI against Node 20.19+ and the target MongoDB version.
2. Configure strong production secrets, ImageKit private storage, CORS allow-list, Redis for multi-instance deployment, VAPID keys, and payment webhook secrets.
3. Enable superadmin 2FA and replace all placeholder credentials.
4. Set `VITE_API_URL` directly to the API origin so per-IP rate limits remain meaningful.
5. Review the policy for old `.doc` uploads, since Word documents may contain macros and are opened outside the browser.
6. Add CI checks for `npm ci`, tests, client build, `npm audit --omit=dev`, and the Node engine version.

## Scope note

The suite verifies the implemented PDF/file editing and shopkeeper edit flows covered by the current API and UI code, including server-side price recalculation and Word job handling. Browser-manual validation is still recommended for visual PDF Studio page manipulation and LibreOffice rendering with representative customer documents before launch.
