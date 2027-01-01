# PWX Records — HolaTune Headless Worker (1 Script)

Runs **silently on your own PC** — zero tunnels, zero cloud storage limits, zero mouse hijacking, and zero passwords stored in `.env`.

## Quick Setup (2 Minutes)

1. Install **Node.js 20+** on your PC.
2. Put all 4 files (`pwx-holatune-worker.mjs`, `package.json`, `.env.example`, `README.md`) in one folder on your PC.
3. Run:
   ```bash
   npm install
   npx playwright install chromium
   ```
4. Copy `.env.example` to `.env` and fill in:
   - `FIREBASE_DATABASE_ID` (shown inside your Admin Console)
   - `FIREBASE_SERVICE_ACCOUNT_PATH` (download your Service Account JSON from **Firebase Console → Project Settings → Service Accounts → Generate new private key**)
   - `HOLATUNE_LOGIN_URL`, `HOLATUNE_NEW_RELEASE_URL`, `HOLATUNE_CATALOG_URL`
5. **One-time login (no password saved!):**
   ```bash
   npm run login
   ```
   A visible Chrome window opens once. Log into HolaTune yourself (password, 2FA, CAPTCHA), then press **Enter** in the terminal. Your session cookies save locally to `./auth.json`.
6. Match the `SELECTORS` at the top of `pwx-holatune-worker.mjs` to HolaTune's live form (right-click → Inspect).

## Run Invisibly

- **Test safely first** (`DRY_RUN=true` attaches files & fills fields without clicking final Submit):
  ```bash
  npm run once
  ```
- **Run live in the background** (set `DRY_RUN=false` in `.env` first):
  ```bash
  npm start
  ```
  Watches your CMS for releases you clicked **Approve** on (`approved_push`), uploads & clicks final **Submit**, then **deletes the temp WAV & cover art immediately**.
- **Sync live statuses & ISRCs:**
  ```bash
  npm run sync
  ```

## If Your Session Expires Later

Your Admin Console shows a **Session Expired** alert. Just re-run `npm run login` for 10 seconds to refresh `./auth.json`.

**Important:** Never share or commit `.env`, `auth.json`, or `service-account.json`.
