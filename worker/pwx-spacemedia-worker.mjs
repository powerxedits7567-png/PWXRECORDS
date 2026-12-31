/**
 * PWX Records — Local PC Playwright Auto-Push Worker
 *
 * Runs strictly outbound on your own PC (zero tunnels, zero port forwarding).
 * 1. Polls Firestore for releases with status === "pending_push".
 * 2. Downloads WAV/FLAC + artwork to an isolated temp folder.
 * 3. Launches headless Chromium, logs into SpaceMedia, fills metadata & uploads.
 * 4. Updates release status ("submitted" / "failed") and heartbeat in Firestore.
 * 5. Deletes temp files and closes Chromium immediately to keep RAM & disk clean.
 */

import 'dotenv/config';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { cert, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { chromium } from 'playwright';

// ─────────────────────────────────────────────────────────────────────────────
// Update these selectors to match your SpaceMedia dashboard's actual HTML
// ─────────────────────────────────────────────────────────────────────────────
const SELECTORS = {
  // Login page
  emailInput: 'input[type="email"], input[name="email"]',
  passwordInput: 'input[type="password"], input[name="password"]',
  loginSubmit: 'button[type="submit"], button:has-text("Sign in"), button:has-text("Log in")',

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
  artworkFileInput: 'input[type="file"][accept*="image" i]',
  audioFileInput: 'input[type="file"][accept*="audio" i]',
  submitButton: 'button[type="submit"]:has-text("Submit"), button:has-text("Submit to Stores")',

  // Catalog sync table (adjust to match SpaceMedia's release list)
  catalogRows: 'table tbody tr, [data-release-row]',
};

const SERVICE_ACCOUNT_PATH = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || './service-account.json';
const DATABASE_ID = process.env.FIREBASE_DATABASE_ID || '';
const SPACEMEDIA_LOGIN_URL = process.env.SPACEMEDIA_LOGIN_URL || '';
const SPACEMEDIA_NEW_RELEASE_URL = process.env.SPACEMEDIA_NEW_RELEASE_URL || '';
const SPACEMEDIA_CATALOG_URL = process.env.SPACEMEDIA_CATALOG_URL || '';
const SPACEMEDIA_EMAIL = process.env.SPACEMEDIA_EMAIL || '';
const SPACEMEDIA_PASSWORD = process.env.SPACEMEDIA_PASSWORD || '';
const POLL_INTERVAL_MS = Math.max(10_000, Number(process.env.POLL_INTERVAL_MS || 30_000));
const HEADLESS = process.env.HEADLESS !== 'false';
const DRY_RUN = process.env.DRY_RUN !== 'false';
const MAX_DOWNLOAD_BYTES = Math.max(10, Number(process.env.MAX_DOWNLOAD_MB || 250)) * 1024 * 1024;

const ARGS = new Set(process.argv.slice(2));
const RUN_ONCE = ARGS.has('--once');
const RUN_SYNC = ARGS.has('--sync');

function assertConfig() {
  const missing = [];
  if (!DATABASE_ID) missing.push('FIREBASE_DATABASE_ID');
  if (!fs.existsSync(SERVICE_ACCOUNT_PATH)) {
    missing.push(`Service account file not found at ${SERVICE_ACCOUNT_PATH}`);
  }
  if (!SPACEMEDIA_LOGIN_URL) missing.push('SPACEMEDIA_LOGIN_URL');
  if (!SPACEMEDIA_EMAIL) missing.push('SPACEMEDIA_EMAIL');
  if (!SPACEMEDIA_PASSWORD) missing.push('SPACEMEDIA_PASSWORD');
  if (missing.length > 0) {
    console.error('Missing configuration:\n- ' + missing.join('\n- '));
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

async function loginToSpaceMedia(page) {
  await page.goto(SPACEMEDIA_LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
  await page.locator(SELECTORS.emailInput).first().fill(SPACEMEDIA_EMAIL);
  await page.locator(SELECTORS.passwordInput).first().fill(SPACEMEDIA_PASSWORD);
  await page.locator(SELECTORS.loginSubmit).first().click();
  await page.waitForLoadState('networkidle', { timeout: 45_000 }).catch(() => {});
}

async function pushRelease(releaseId, data) {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pwx-worker-'));
  let browser;
  const docRef = db.collection('releases').doc(releaseId);

  try {
    const releaseYear = String(data.releaseDate || '').slice(0, 4) || String(new Date().getFullYear());
    const lockedLabel = 'PWX Records';
    const lockedPLine = `℗ ${releaseYear} PWX Records`;
    const lockedCLine = `© ${releaseYear} PWX Records`;

    if (!data.complianceAccepted) {
      throw new Error('Release blocked: SpaceMedia compliance declaration was not accepted.');
    }
    if (/\.(mp3|m4a|aac|ogg|wma)(\?.*)?$/i.test(String(data.audioUrl || ''))) {
      throw new Error('Release blocked: lossy audio format (.mp3/.m4a/.aac/.ogg/.wma) is not allowed by SpaceMedia.');
    }
    if (/\.(webp|gif|svg|bmp)(\?.*)?$/i.test(String(data.artworkUrl || ''))) {
      throw new Error('Release blocked: unsupported artwork format (.webp/.gif/.svg/.bmp). Use RGB JPG/PNG.');
    }

    await docRef.update({
      status: 'pushing',
      label: lockedLabel,
      pLine: lockedPLine,
      cLine: lockedCLine,
      copyrightLine: lockedCLine,
      workerNote: 'Local PC worker verified SpaceMedia compliance and is starting upload...',
      updatedAt: FieldValue.serverTimestamp(),
    });
    await writeHeartbeat('pushing', `Pushing "${data.title}" by ${data.artistName}`);

    console.log(`[PWX Worker] Downloading assets for "${data.title}" (${releaseId})...`);
    const audioPath = await safeDownload(data.audioUrl, tempDir, 'audio');
    const artworkPath = await safeDownload(data.artworkUrl, tempDir, 'artwork');

    console.log(`[PWX Worker] Launching Chromium (headless=${HEADLESS}, dryRun=${DRY_RUN})...`);
    browser = await chromium.launch({ headless: HEADLESS });
    const context = await browser.newContext();
    const page = await context.newPage();

    await loginToSpaceMedia(page);
    if (!SPACEMEDIA_NEW_RELEASE_URL) {
      throw new Error('SPACEMEDIA_NEW_RELEASE_URL is not configured in .env');
    }
    await page.goto(SPACEMEDIA_NEW_RELEASE_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });

    await page.locator(SELECTORS.titleInput).first().fill(String(data.title || ''));
    await page.locator(SELECTORS.artistInput).first().fill(String(data.artistName || ''));
    await page.locator(SELECTORS.releaseDateInput).first().fill(String(data.releaseDate || ''));

    // Always force PWX Records locked label & copyright lines
    const labelLocator = page.locator(SELECTORS.labelInput).first();
    if ((await labelLocator.count()) > 0) {
      await labelLocator.fill(lockedLabel);
    }

    const pLineLocator = page.locator(SELECTORS.pLineInput).first();
    if ((await pLineLocator.count()) > 0) {
      await pLineLocator.fill(lockedPLine);
    }

    const cLineLocator = page.locator(SELECTORS.cLineInput).first();
    if ((await cLineLocator.count()) > 0) {
      await cLineLocator.fill(lockedCLine);
    }

    const copyrightLocator = page.locator(SELECTORS.copyrightInput).first();
    if ((await copyrightLocator.count()) > 0) {
      await copyrightLocator.fill(lockedCLine);
    }

    const songwriterLocator = page.locator(SELECTORS.songwriterInput).first();
    if ((await songwriterLocator.count()) > 0 && data.songwriterCredits) {
      await songwriterLocator.fill(String(data.songwriterCredits));
    }

    const langLocator = page.locator(SELECTORS.languageInput).first();
    if ((await langLocator.count()) > 0) {
      const tagName = await langLocator.evaluate((el) => el.tagName.toLowerCase());
      if (tagName === 'select') {
        await langLocator.selectOption({ label: String(data.language || 'English') }).catch(() => {});
      } else {
        await langLocator.fill(String(data.language || 'English'));
      }
    }

    const genreLocator = page.locator(SELECTORS.genreInput).first();
    if ((await genreLocator.count()) > 0) {
      const tagName = await genreLocator.evaluate((el) => el.tagName.toLowerCase());
      if (tagName === 'select') {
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

    const artInput = page.locator(SELECTORS.artworkFileInput).first();
    if ((await artInput.count()) > 0) {
      await artInput.setInputFiles(artworkPath);
    }

    const audioInput = page.locator(SELECTORS.audioFileInput).first();
    if ((await audioInput.count()) > 0) {
      await audioInput.setInputFiles(audioPath);
    }

    if (DRY_RUN) {
      console.log(`[PWX Worker] DRY_RUN enabled — stopped before clicking Submit for "${data.title}".`);
      await docRef.update({
        status: 'pending_push',
        workerNote: 'DRY_RUN succeeded: form filled and files attached (not submitted). Set DRY_RUN=false in .env to push live.',
        updatedAt: FieldValue.serverTimestamp(),
      });
      await writeHeartbeat('idle', `Dry run verified for "${data.title}"`);
      return;
    }

    await page.locator(SELECTORS.submitButton).first().click();
    await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {});

    processedCount += 1;
    await docRef.update({
      status: 'submitted',
      workerNote: `Submitted to SpaceMedia automatically by PC worker at ${new Date().toISOString()}.`,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await writeHeartbeat('idle', `Submitted "${data.title}" to SpaceMedia`);
    console.log(`[PWX Worker] Submitted "${data.title}" (${releaseId})!`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[PWX Worker] Failed pushing "${data.title}":`, message);
    await docRef.update({
      status: 'failed',
      workerNote: `Worker error: ${message.slice(0, 460)}`,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await writeHeartbeat('error', `Failed "${data.title}": ${message.slice(0, 220)}`);
  } finally {
    if (browser) await browser.close();
    await fsp.rm(tempDir, { recursive: true, force: true });
  }
}

async function syncStatusesFromSpaceMedia() {
  if (!SPACEMEDIA_CATALOG_URL) {
    console.error('SPACEMEDIA_CATALOG_URL is not configured in .env');
    return;
  }

  let browser;
  try {
    await writeHeartbeat('syncing', 'Syncing statuses and royalties from SpaceMedia...');
    browser = await chromium.launch({ headless: HEADLESS });
    const page = await browser.newPage();
    await loginToSpaceMedia(page);
    await page.goto(SPACEMEDIA_CATALOG_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});

    const rows = await page.locator(SELECTORS.catalogRows).allInnerTexts();
    console.log(`[PWX Worker] Read ${rows.length} catalog rows from SpaceMedia.`);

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
        workerNote: `Last synced from SpaceMedia at ${new Date().toISOString()}.`,
      };
      if (nextStatus !== release.status) patch.status = nextStatus;
      if (isrcMatch && !release.isrc) patch.isrc = isrcMatch[1];
      if (upcMatch && !release.upc) patch.upc = upcMatch[1];

      await docSnap.ref.update(patch);
      updated += 1;
    }

    await writeHeartbeat('idle', `Sync complete — checked ${rows.length} rows, updated ${updated} releases.`);
    console.log(`[PWX Worker] Sync complete (${updated} updated).`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[PWX Worker] Sync failed:', message);
    await writeHeartbeat('error', `Sync error: ${message.slice(0, 240)}`);
  } finally {
    if (browser) await browser.close();
  }
}

async function pollPendingQueue() {
  const snap = await db
    .collection('releases')
    .where('status', '==', 'pending_push')
    .limit(5)
    .get();

  if (snap.empty) {
    await writeHeartbeat('idle', 'Watching queue — no pending releases right now.');
    return;
  }

  for (const docSnap of snap.docs) {
    await pushRelease(docSnap.id, docSnap.data());
    if (DRY_RUN) break; // prevent looping forever on the same doc during dry runs
  }
}

async function main() {
  if (RUN_SYNC) {
    await syncStatusesFromSpaceMedia();
    return;
  }

  if (RUN_ONCE) {
    await pollPendingQueue();
    return;
  }

  console.log(`[PWX Worker] Watching Firestore database "${DATABASE_ID}" every ${POLL_INTERVAL_MS / 1000}s (DRY_RUN=${DRY_RUN})...`);
  await writeHeartbeat('idle', 'PC worker online and watching queue.');

  while (true) {
    try {
      await pollPendingQueue();
    } catch (err) {
      console.error('[PWX Worker] Poll error:', err);
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
}

main().catch((err) => {
  console.error('[PWX Worker] Fatal error:', err);
  process.exit(1);
});
