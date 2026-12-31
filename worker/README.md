# PWX Records — Local PC Playwright Worker

Runs **only on your PC** (zero tunnels, zero port forwarding, zero cloud wipes).
Your PWX Records website stays live 24/7 in the cloud, while this script polls
outbound to Firestore for `pending_push` releases, pushes them to SpaceMedia
with Playwright, deletes temp audio/artwork files immediately after upload, and
syncs live statuses back to the dashboard.

## Setup (takes ~2 minutes)

1. Install Node.js 20+ on your PC.
2. Put all files from this `worker/` folder in a folder on your PC.
3. Run:
   ```bash
   npm install
   npx playwright install chromium
   ```
4. Copy `.env.example` to `.env` and fill in:
   - `FIREBASE_SERVICE_ACCOUNT_PATH` (download a Service Account JSON from
     **Firebase Console → Project Settings → Service Accounts → Generate new private key**)
   - `FIREBASE_DATABASE_ID` (shown inside the PWX Records Admin tab)
   - `SPACEMEDIA_LOGIN_URL`, `SPACEMEDIA_NEW_RELEASE_URL`, `SPACEMEDIA_CATALOG_URL`
   - `SPACEMEDIA_EMAIL` and `SPACEMEDIA_PASSWORD`
5. Double-check the CSS selectors at the top of `pwx-spacemedia-worker.mjs`
   against your actual SpaceMedia dashboard forms (right-click → Inspect).

## Run

- **Safe first test** (`DRY_RUN=true` in `.env` fills the form without hitting final Submit):
  ```bash
  npm run once
  ```
- **Run continuously in background** (polls every 30s):
  ```bash
  npm start
  ```
- **Sync live statuses & royalties**:
  ```bash
  npm run sync
  ```

## Important Notes

- Never share or commit `.env` or `service-account.json`.
- If SpaceMedia updates their dashboard HTML or button labels, update the
  `SELECTORS` object at the top of `pwx-spacemedia-worker.mjs`.
- Automated browser bots may violate platform Terms of Service or trigger
  CAPTCHAs — test gently with `DRY_RUN=true` first and keep polling intervals reasonable.
