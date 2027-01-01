/**
 * PWX Records — Single-Script HolaTune Headless Auto-Submit Worker
 *
 * Runs strictly outbound on your own PC (zero tunnels, zero port forwarding, zero mouse hijacking).
 * - One-time login:  node pwx-holatune-worker.mjs --login
 *   Opens a visible browser once so YOU sign into HolaTune (handles password, 2FA, CAPTCHA).
 *   Saves your session cookies locally to ./auth.json (never sent to the cloud or any server).
 * - Invisible worker: npm start
 *   Runs 100% invisibly (headless: true), NEVER touches your mouse or keyboard,
 *   watches Firestore ONLY for releases you clicked "Approve" on (status === "approved_push"),
 *   downloads WAV/FLAC + artwork to a temp folder, submits straight into HolaTune (no drafts),
 *   and immediately deletes the temp files so your disk stays empty.
 */

import 'dotenv/config';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { cert, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { chromium } from 'playwright';

// ─────────────────────────────────────────────────────────────────────────────
// Match these selectors to HolaTune's live release form (right-click -> Inspect)
// ─────────────────────────────────────────────────────────────────────────────
const SELECTORS = {
  // New release form
  titleInput: 'input[name="title"], input[placeholder*="Title" i]',
  artistInput: 'input[name="artist"], input[placeholder*="Artist" i]',
  genreInput: 'select[name="genre"], input[name="genre"]',
  languageInput: 'select[name="language"], input[name="language"]',
  releaseTypeSelect: 'select[name="releaseType"], select[name="type"]',
  releaseDateInput: 'input[type="date"], input[name="releaseDate"]',
  labelInput: 'input[name="label"], input[placeholder*="Label" i]',
  copyrightInput: 'input[name="copyright"], input[placeholder*="Copyright" i]',
  pLineInput: 'input[name*="pLine" i], input[name*="p_line" i], input[placeholder*="℗" i]',
  cLineInput: 'input[name*="cLine" i], input[name*="c_line" i], input[placeholder*="©" i]',
  songwriterInput: 'input[name*="songwriter" i], textarea[name*="songwriter" i], input[placeholder*="Writer" i]',
  explicitCheckbox: 'input[type="checkbox"][name*="explicit" i]',
  contentIdCheckbox: 'input[type="checkbox"][name*="content" i]',
  artworkFileInput: 'input[type="file"][accept*="image" i]',
  audioFileInput: 'input[type="file"][accept*="audio" i]',
  submitButton: 'button[type="submit"]:has-text("Submit"), button:has-text("Distribute"), button:has-text("Submit to Stores")',

  // Login detection indicator (adjust if HolaTune redirects elsewhere when logged out)
  loginUrlPattern: /\/(login|signin|sign-in|auth)\b/i,

  // Catalog sync table (adjust to match HolaTune's release list)
  catalogRows: 'table tbody tr, [data-release-row]',
};

const SERVICE_ACCOUNT_PATH = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || './service-account.json';
const DATABASE_ID = process.env.FIREBASE_DATABASE_ID || '';
const AUTH_STATE_PATH = path.resolve(process.env.HOLATUNE_AUTH_PATH || './auth.json');
const HOLATUNE_LOGIN_URL = process.env.HOLATUNE_LOGIN_URL || 'https://app.holatune.com/login';
const HOLATUNE_NEW_RELEASE_URL = process.env.HOLATUNE_NEW_RELEASE_URL || '';
const HOLATUNE_CATALOG_URL = process.env.HOLATUNE_CATALOG_URL || '';
const POLL_INTERVAL_MS = Math.max(10_000, Number(process.env.POLL_INTERVAL_MS || 20_000));
const HEADLESS = process.env.HEADLESS !== 'false';
const DRY_RUN = process.env.DRY_RUN !== 'false';
const MAX_DOWNLOAD_BYTES = Math.max(10, Number(process.env.MAX_DOWNLOAD_MB || 250)) * 1024 * 1024;

const ARGS = new Set(process.argv.slice(2));
const LOGIN_MODE = ARGS.has('--login');
const RUN_ONCE = ARGS.has('--once');
const RUN_SYNC = ARGS.has('--sync');

// ── Mode 1: One-Time Interactive Login (saves local ./auth.json) ────────────
async function runLoginMode() {
  console.log('\n[PWX HolaTune] Opening visible Chrome window for ONE-TIME manual login...');
  console.log(`[PWX HolaTune] Sign into HolaTune (${HOLATUNE_LOGIN_URL}), finish any 2FA/CAPTCHA,`);
  console.log('[PWX HolaTune] and once you see your HolaTune dashboard, come back here and press ENTER.\n');

  const browser = await chromium.launch({ headless: false });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(HOLATUNE_LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 });

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    await rl.question('Press ENTER after you have finished logging into HolaTune... ');
    rl.close();

    await context.storageState({ path: AUTH_STATE_PATH });
    console.log(`\n[PWX HolaTune] Saved local login session to: ${AUTH_STATE_PATH}`);
    console.log('[PWX HolaTune] Never share or upload auth.json. Run "npm start" for invisible background uploads!\n');
  } finally {
    await browser.close();
  }
}

if (LOGIN_MODE) {
  runLoginMode().catch((err) => {
    console.error('[PWX HolaTune] Login failed:', err);
    process.exit(1);
  });
} else {
  // ── Headless Background Worker Mode ───────────────────────────────────────
  function assertConfig() {
    const missing = [];
    if (!DATABASE_ID) missing.push('FIREBASE_DATABASE_ID');
    if (!fs.existsSync(SERVICE_ACCOUNT_PATH)) {
      missing.push(`Service account file not found at ${SERVICE_ACCOUNT_PATH}`);
    }
    if (!fs.existsSync(AUTH_STATE_PATH)) {
      missing.push(`No saved login session at ${AUTH_STATE_PATH}. Run "node pwx-holatune-worker.mjs --login" first!`);
    }
    if (missing.length > 0) {
      console.error('Missing setup:\n- ' + missing.join('\n- '));
      process.exit(1);
    }
  }

  function isBlockedHostname(hostname) {
    const lower = hostname.toLowerCase();
    if (
      lower === 'localhost' ||
      lower === '0.0.0.0' ||
      lower.endsWith('.local') ||
      lower.endsWith('.internal')
    ) {
      return true;
    }
    const ipVersion = net.isIP(lower);
    if (ipVersion === 4) {
      const parts = lower.split('.').map(Number);
      if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
      if (parts[0] === 169 && parts[1] === 254) return true;
      if (parts[0] === 192 && parts[1] === 168) return true;
      if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    }
    if (ipVersion === 6) {
      if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
        return true;
      }
    }
    return false;
  }

  async function safeDownload(rawUrl, tempDir, fallbackName) {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') {
      throw new Error(`Refusing non-HTTPS URL: ${rawUrl}`);
    }
    if (isBlockedHostname(parsed.hostname)) {
      throw new Error(`Refusing private/loopback host: ${parsed.hostname}`);
    }

    const ext = path.extname(parsed.pathname).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10) || '';
    const safeName = `${fallbackName.replace(/[^a-zA-Z0-9_-]/g, '_')}${ext}`;
    const targetPath = path.resolve(tempDir, safeName);
    if (!targetPath.startsWith(tempDir + path.sep)) {
      throw new Error('Invalid destination path');
    }

    const res = await fetch(parsed.toString(), { redirect: 'follow' });
    if (!res.ok || !res.body) {
      throw new Error(`Download failed (${res.status}) for ${fallbackName}`);
    }

    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > MAX_DOWNLOAD_BYTES) {
      throw new Error(`File exceeds MAX_DOWNLOAD_MB (${Math.round(MAX_DOWNLOAD_BYTES / 1048576)} MB)`);
    }

    let received = 0;
    const source = Readable.fromWeb(res.body);
    source.on('data', (chunk) => {
      received += chunk.length;
      if (received > MAX_DOWNLOAD_BYTES) {
        source.destroy(new Error('File exceeded size limit during download'));
      }
    });

    await pipeline(source, fs.createWriteStream(targetPath));
    return targetPath;
  }

  function isSessionExpiredUrl(url) {
    return SELECTORS.loginUrlPattern.test(url);
  }

  assertConfig();

  const serviceAccount = JSON.parse(await fsp.readFile(SERVICE_ACCOUNT_PATH, 'utf8'));
  initializeApp({ credential: cert(serviceAccount) });
  const db = getFirestore(DATABASE_ID);

  let processedCount = 0;

  async function writeHeartbeat(state, lastMessage) {
    await db.collection('workerStatus').doc('main').set(
      {
        state,
        lastMessage: String(lastMessage).slice(0, 300),
        processedCount,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }

  async function pushApprovedRelease(releaseId, data) {
    const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pwx-holatune-'));
    let browser;
    const docRef = db.collection('releases').doc(releaseId);

    try {
      const releaseYear = String(data.releaseDate || '').slice(0, 4) || String(new Date().getFullYear());
      const lockedLabel = 'PWXRecords Music Distribution';
      const lockedPLine = `℗ ${releaseYear} PWXRecords Music Distribution`;
      const lockedCLine = `© ${releaseYear} PWXRecords Music Distribution`;

      if (!data.complianceAccepted) {
        throw new Error('Blocked: compliance declaration was not accepted.');
      }
      if (/\.(mp3|m4a|aac|ogg|wma)(\?.*)?$/i.test(String(data.audioUrl || ''))) {
        throw new Error('Blocked: lossy audio format (.mp3/.m4a/.aac/.ogg/.wma) rejected.');
      }
      if (/\.(webp|gif|svg|bmp)(\?.*)?$/i.test(String(data.artworkUrl || ''))) {
        throw new Error('Blocked: unsupported artwork format (.webp/.gif/.svg/.bmp). Use RGB JPG/PNG.');
      }

      await docRef.update({
        status: 'pushing',
        label: lockedLabel,
        pLine: lockedPLine,
        cLine: lockedCLine,
        copyrightLine: lockedCLine,
        workerNote: 'Headless worker started uploading approved release to HolaTune...',
        updatedAt: FieldValue.serverTimestamp(),
      });
      await writeHeartbeat('pushing', `Uploading "${data.title}" by ${data.artistName} to HolaTune`);

      const selectedPlatforms = Array.isArray(data.platforms) ? data.platforms : [];
      if (selectedPlatforms.length > 0) {
        console.log(`[PWX HolaTune] Target platforms (${selectedPlatforms.length}): ${selectedPlatforms.join(', ')}`);
      }
      if (data.secondaryGenre) {
        console.log(`[PWX HolaTune] Secondary genre: ${data.secondaryGenre}`);
      }
      if (Array.isArray(data.trackDetails) && data.trackDetails.length > 0) {
        for (const [idx, t] of data.trackDetails.entries()) {
          const artists = Array.isArray(t.artists) ? t.artists.map((a) => `${a.name} (${a.role})`).join(', ') : '';
          const contribs = Array.isArray(t.contributors)
            ? t.contributors.map((c) => `${c.name} [${(c.roles || []).join(', ')}]`).join('; ')
            : '';
          const tiktok = t.tiktokStartEnabled ? ` | TikTok start: ${t.tiktokStartSeconds || 0}s` : '';
          const isrc = t.isrc ? ` | ISRC: ${t.isrc}` : ' | ISRC: auto';
          console.log(`[PWX HolaTune] Track ${idx + 1}: "${t.title}"${t.version ? ` (${t.version})` : ''}${isrc}${tiktok} | Artists: ${artists} | Contributors: ${contribs}`);
        }
      }
      console.log(`[PWX HolaTune] Downloading temp files for "${data.title}" (${releaseId})...`);
      const audioPath = await safeDownload(data.audioUrl, tempDir, 'audio');
      const artworkPath = await safeDownload(data.artworkUrl, tempDir, 'artwork');

      console.log(`[PWX HolaTune] Launching invisible Chromium (headless=${HEADLESS}, dryRun=${DRY_RUN})...`);
      browser = await chromium.launch({ headless: HEADLESS });
      const context = await browser.newContext({ storageState: AUTH_STATE_PATH });
      const page = await context.newPage();

      if (!HOLATUNE_NEW_RELEASE_URL) {
        throw new Error('HOLATUNE_NEW_RELEASE_URL is not configured in .env');
      }

      await page.goto(HOLATUNE_NEW_RELEASE_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});

      if (isSessionExpiredUrl(page.url())) {
        await docRef.update({
          status: 'approved_push',
          workerNote: 'HolaTune session expired. Re-run "node pwx-holatune-worker.mjs --login" on your PC.',
          updatedAt: FieldValue.serverTimestamp(),
        });
        await writeHeartbeat('session_expired', 'HolaTune session expired — run --login to refresh auth.json.');
        console.error('[PWX HolaTune] Session expired! Re-run: node pwx-holatune-worker.mjs --login');
        return;
      }

      await page.locator(SELECTORS.titleInput).first().fill(String(data.title || ''));
      await page.locator(SELECTORS.artistInput).first().fill(String(data.artistName || ''));
      await page.locator(SELECTORS.releaseDateInput).first().fill(String(data.releaseDate || ''));

      // Always enforce PWX Records locked label & copyright lines
      const labelLocator = page.locator(SELECTORS.labelInput).first();
      if ((await labelLocator.count()) > 0) await labelLocator.fill(lockedLabel);

      const pLineLocator = page.locator(SELECTORS.pLineInput).first();
      if ((await pLineLocator.count()) > 0) await pLineLocator.fill(lockedPLine);

      const cLineLocator = page.locator(SELECTORS.cLineInput).first();
      if ((await cLineLocator.count()) > 0) await cLineLocator.fill(lockedCLine);

      const copyrightLocator = page.locator(SELECTORS.copyrightInput).first();
      if ((await copyrightLocator.count()) > 0) await copyrightLocator.fill(lockedCLine);

      const songwriterLocator = page.locator(SELECTORS.songwriterInput).first();
      if ((await songwriterLocator.count()) > 0 && data.songwriterCredits) {
        await songwriterLocator.fill(String(data.songwriterCredits));
      }

      const langLocator = page.locator(SELECTORS.languageInput).first();
      if ((await langLocator.count()) > 0) {
        const tag = await langLocator.evaluate((el) => el.tagName.toLowerCase());
        if (tag === 'select') {
          await langLocator.selectOption({ label: String(data.language || 'English') }).catch(() => {});
        } else {
          await langLocator.fill(String(data.language || 'English'));
        }
      }

      const genreLocator = page.locator(SELECTORS.genreInput).first();
      if ((await genreLocator.count()) > 0) {
        const tag = await genreLocator.evaluate((el) => el.tagName.toLowerCase());
        if (tag === 'select') {
          await genreLocator.selectOption({ label: String(data.genre || 'Pop') }).catch(() => {});
        } else {
          await genreLocator.fill(String(data.genre || ''));
        }
      }

      const typeLocator = page.locator(SELECTORS.releaseTypeSelect).first();
      if ((await typeLocator.count()) > 0) {
        await typeLocator.selectOption({ label: String(data.releaseType || 'Single') }).catch(() => {});
      }

      const explicitLocator = page.locator(SELECTORS.explicitCheckbox).first();
      if ((await explicitLocator.count()) > 0) {
        if (data.explicit) await explicitLocator.check();
        else await explicitLocator.uncheck();
      }

      const cidLocator = page.locator(SELECTORS.contentIdCheckbox).first();
      if ((await cidLocator.count()) > 0) {
        if (data.youtubeContentId) await cidLocator.check();
        else await cidLocator.uncheck();
      }

      const artInput = page.locator(SELECTORS.artworkFileInput).first();
      if ((await artInput.count()) > 0) await artInput.setInputFiles(artworkPath);

      const audioInput = page.locator(SELECTORS.audioFileInput).first();
      if ((await audioInput.count()) > 0) await audioInput.setInputFiles(audioPath);

      if (DRY_RUN) {
        console.log(`[PWX HolaTune] DRY_RUN enabled — stopped right before final Submit for "${data.title}".`);
        await docRef.update({
          status: 'approved_push',
          workerNote: 'DRY_RUN OK: HolaTune form filled & files attached (not submitted). Set DRY_RUN=false in .env to auto-submit.',
          updatedAt: FieldValue.serverTimestamp(),
        });
        await writeHeartbeat('idle', `Dry run verified for "${data.title}"`);
        return;
      }

      // Click final Submit (no draft — already human-approved in your Admin Console!)
      await page.locator(SELECTORS.submitButton).first().click();
      await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {});

      processedCount += 1;
      await docRef.update({
        status: 'submitted',
        workerNote: `Auto-submitted to HolaTune at ${new Date().toISOString()}. Temp files deleted.`,
        updatedAt: FieldValue.serverTimestamp(),
      });
      await writeHeartbeat('idle', `Submitted "${data.title}" to HolaTune & wiped temp files`);
      console.log(`[PWX HolaTune] Submitted "${data.title}" (${releaseId}) and purged temp files!`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[PWX HolaTune] Failed pushing "${data.title}":`, message);
      await docRef.update({
        status: 'failed',
        workerNote: `Worker error: ${message.slice(0, 460)}`,
        updatedAt: FieldValue.serverTimestamp(),
      });
      await writeHeartbeat('error', `Failed "${data.title}": ${message.slice(0, 220)}`);
    } finally {
      if (browser) await browser.close();
      // Always wipe temp WAV/artwork immediately so local disk stays empty
      await fsp.rm(tempDir, { recursive: true, force: true });
    }
  }

  async function syncStatusesFromHolaTune() {
    if (!HOLATUNE_CATALOG_URL) {
      console.error('HOLATUNE_CATALOG_URL is not configured in .env');
      return;
    }

    let browser;
    try {
      await writeHeartbeat('syncing', 'Syncing release statuses & ISRCs from HolaTune...');
      browser = await chromium.launch({ headless: HEADLESS });
      const context = await browser.newContext({ storageState: AUTH_STATE_PATH });
      const page = await context.newPage();
      await page.goto(HOLATUNE_CATALOG_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});

      if (isSessionExpiredUrl(page.url())) {
        await writeHeartbeat('session_expired', 'HolaTune session expired — run --login to refresh auth.json.');
        console.error('[PWX HolaTune] Session expired! Re-run: node pwx-holatune-worker.mjs --login');
        return;
      }

      const rows = await page.locator(SELECTORS.catalogRows).allInnerTexts();
      console.log(`[PWX HolaTune] Read ${rows.length} rows from HolaTune catalog.`);

      const activeSnap = await db
        .collection('releases')
        .where('status', 'in', ['submitted', 'in_review', 'live'])
        .limit(100)
        .get();

      let updated = 0;
      for (const docSnap of activeSnap.docs) {
        const release = docSnap.data();
        const needle = String(release.title || '').toLowerCase();
        if (!needle) continue;
        const matchedRow = rows.find((text) => text.toLowerCase().includes(needle));
        if (!matchedRow) continue;

        const lower = matchedRow.toLowerCase();
        const nextStatus = lower.includes('live')
          ? 'live'
          : lower.includes('review')
            ? 'in_review'
            : release.status;

        const isrcMatch = matchedRow.match(/\b([A-Z]{2}[A-Z0-9]{3}\d{7})\b/);
        const upcMatch = matchedRow.match(/\b(\d{12,13})\b/);

        const patch = {
          updatedAt: FieldValue.serverTimestamp(),
          workerNote: `Last synced from HolaTune at ${new Date().toISOString()}.`,
        };
        if (nextStatus !== release.status) patch.status = nextStatus;
        if (isrcMatch && !release.isrc) patch.isrc = isrcMatch[1];
        if (upcMatch && !release.upc) patch.upc = upcMatch[1];

        await docSnap.ref.update(patch);
        updated += 1;
      }

      await writeHeartbeat('idle', `Sync complete — checked ${rows.length} rows, updated ${updated} releases.`);
      console.log(`[PWX HolaTune] Sync complete (${updated} updated).`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[PWX HolaTune] Sync failed:', message);
      await writeHeartbeat('error', `Sync error: ${message.slice(0, 240)}`);
    } finally {
      if (browser) await browser.close();
    }
  }

  async function pollApprovedQueue() {
    const snap = await db
      .collection('releases')
      .where('status', '==', 'approved_push')
      .limit(5)
      .get();

    if (snap.empty) {
      await writeHeartbeat('idle', 'Watching approved queue — waiting for 1-click approvals.');
      return;
    }

    for (const docSnap of snap.docs) {
      await pushApprovedRelease(docSnap.id, docSnap.data());
      if (DRY_RUN) break;
    }
  }

  async function main() {
    if (RUN_SYNC) {
      await syncStatusesFromHolaTune();
      return;
    }
    if (RUN_ONCE) {
      await pollApprovedQueue();
      return;
    }

    console.log(`[PWX HolaTune] Watching approved queue in "${DATABASE_ID}" every ${POLL_INTERVAL_MS / 1000}s (headless=${HEADLESS}, DRY_RUN=${DRY_RUN})...`);
    await writeHeartbeat('idle', 'HolaTune worker online and watching approved queue.');

    while (true) {
      try {
        await pollApprovedQueue();
      } catch (err) {
        console.error('[PWX HolaTune] Poll error:', err);
      }
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    }
  }

  main().catch((err) => {
    console.error('[PWX HolaTune] Fatal error:', err);
    process.exit(1);
  });
}
