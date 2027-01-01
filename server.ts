import express from 'express';
import type { Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteOAuthSession,
  getAppUrl,
  getOAuthSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  isSafeExternalHttpsUrl,
  isSafeProviderId,
  listAllKnownProviderIds,
  PROVIDER_PRESETS,
  renderOAuthCallbackHtml,
  resolveEffectiveProvider,
  runtimeProviders,
  saveOAuthSession,
} from './server/oauthHelpers.ts';
import type { OAuthProviderType, OAuthSessionUser } from './server/oauthHelpers.ts';
import {
  buildR2ObjectKey,
  deleteR2Object,
  getR2Config,
  getR2MissingEnvKeys,
  MAX_R2_ARTWORK_BYTES,
  MAX_R2_AUDIO_BYTES,
  parseR2Key,
  presignR2Url,
  R2_ENV_KEYS,
  R2_PREFIX,
  resolveUploadSpec,
} from './server/r2Helpers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const DIST_DIR = path.join(__dirname, 'dist');
const INDEX_FILE = path.join(DIST_DIR, 'index.html');
const IS_PROD = process.env.NODE_ENV === 'production' && fs.existsSync(INDEX_FILE);

const APPLE_ARTIST_ID = '6823690685';
const YOUTUBE_CHANNEL_ID = 'UCqqzXWyzhuZ7PBNC1yMHXkQ';

const DEFAULT_PRESAVE = {
  title: 'Life As Is',
  artist: 'Lil Minty',
  upc: '5061081012424',
  isrc: 'UKJKF2600500',
  releaseDate: '2026-12-08',
  presaveUrl: 'https://ffm.to/c862831ef45c6973920eb53ee9c3079cedb2adfdd18b3965',
  updatedAt: new Date().toISOString(),
};

const DEFAULT_ARTWORK_URL =
  'https://i.ffmcdn.com/v1/ffm-delivery-1/vkpYVZf7i28fA3uXKTCFn-o-95R2zSIi/w_1108,h_1108,c_lfill,f_jpg/link/6af1a8ff2900001200f2e139/6af1a9003800002c0008bf10_2ff87ef316d6ed769ea2d14bcbece355.jpeg.img';

const FALLBACK_VIDEOS = [
  {
    id: 'QyQEiPwptp4',
    title: 'Maybe Dream it - Official Music Video',
    author: 'PwMusic',
    thumbnailUrl: 'https://i.ytimg.com/vi/QyQEiPwptp4/hqdefault.jpg',
  },
  {
    id: 'sihEpebJ-vY',
    title: 'You Knew What You Were Gonna do',
    author: 'Fred Nalafair - Topic',
    thumbnailUrl: 'https://i.ytimg.com/vi/sihEpebJ-vY/hqdefault.jpg',
  },
  {
    id: 'tmRh5ufAiMY',
    title: 'When Im Not In Control',
    author: 'FMG Music - Topic',
    thumbnailUrl: 'https://i.ytimg.com/vi/tmRh5ufAiMY/hqdefault.jpg',
  },
  {
    id: 'eniDOR7egmk',
    title: 'Until We Meet Again',
    author: 'Pw Music - Topic',
    thumbnailUrl: 'https://i.ytimg.com/vi/eniDOR7egmk/hqdefault.jpg',
  },
  {
    id: 'D5q9lqX4tAw',
    title: 'EveryDay',
    author: 'PWX Records',
    thumbnailUrl: 'https://i.ytimg.com/vi/D5q9lqX4tAw/hqdefault.jpg',
  },
  {
    id: 'G6tZplZsqo4',
    title: 'The Revenge',
    author: 'PWX Records',
    thumbnailUrl: 'https://i.ytimg.com/vi/G6tZplZsqo4/hqdefault.jpg',
  },
];

async function fetchWithTimeout(url: string, timeoutMs = 7000): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'PWXRecordsWeb/1.0' },
    });
  } finally {
    clearTimeout(timer);
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'");
}

function parseYouTubeFeed(xml: string) {
  const entries: Array<{ id: string; title: string; author: string; thumbnailUrl: string }> = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1];
    const idMatch = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/);
    const titleMatch = block.match(/<title>([^<]+)<\/title>/);
    const authorMatch = block.match(/<author>\s*<name>([^<]+)<\/name>/);
    if (!idMatch || !titleMatch) continue;
    const id = idMatch[1].trim();
    if (!/^[a-zA-Z0-9_-]{6,20}$/.test(id)) continue;
    entries.push({
      id,
      title: decodeXmlEntities(titleMatch[1].trim()),
      author: authorMatch ? decodeXmlEntities(authorMatch[1].trim()) : 'PWX Records',
      thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    });
  }
  return entries;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

app.get('/api/presave-config', (_req: Request, res: Response) => {
  res.json(DEFAULT_PRESAVE);
});

app.get('/api/releases', async (_req: Request, res: Response) => {
  try {
    const url = `https://itunes.apple.com/lookup?id=${APPLE_ARTIST_ID}&entity=album&limit=50&country=gb`;
    const response = await fetchWithTimeout(url);
    if (!response.ok) {
      res.json({ items: [] });
      return;
    }
    const data = (await response.json()) as { results?: Array<Record<string, unknown>> };
    const items = (data.results || [])
      .filter((row) => row.wrapperType === 'collection')
      .map((row) => {
        const rawName = String(row.collectionName || '');
        const title = rawName.replace(/\s*-\s*(single|ep)$/i, '').trim();
        const type = /- single$/i.test(rawName)
          ? 'Single'
          : /- ep$/i.test(rawName)
            ? 'EP'
            : Number(row.trackCount || 0) <= 3
              ? 'Single'
              : 'Album';
        return {
          id: `apple-${row.collectionId}`,
          title,
          artist: String(row.artistName || 'PWX Records'),
          type,
          date: String(row.releaseDate || '').slice(0, 10),
          artworkUrl: String(row.artworkUrl100 || '').replace('100x100bb', '600x600bb'),
          appleMusicUrl: String(row.collectionViewUrl || ''),
          appleCollectionId: Number(row.collectionId),
        };
      })
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    res.json({ items });
  } catch {
    res.json({ items: [] });
  }
});

app.get('/api/album-tracks', async (req: Request, res: Response) => {
  const collectionId = String(req.query.collectionId || '').trim();
  if (!/^\d+$/.test(collectionId)) {
    res.status(400).json({ error: 'Invalid collectionId', tracks: [] });
    return;
  }

  try {
    const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(collectionId)}&entity=song&country=gb&limit=50`;
    const response = await fetchWithTimeout(url);
    if (!response.ok) {
      res.json({ tracks: [] });
      return;
    }
    const data = (await response.json()) as { results?: Array<Record<string, unknown>> };
    const tracks = (data.results || [])
      .filter((row) => row.wrapperType === 'track' && typeof row.previewUrl === 'string')
      .map((row) => ({
        id: Number(row.trackId),
        title: String(row.trackName || ''),
        artist: String(row.artistName || ''),
        previewUrl: String(row.previewUrl || ''),
        durationMs: Number(row.trackTimeMillis || 0),
      }));

    res.json({ tracks });
  } catch {
    res.json({ tracks: [] });
  }
});

app.get('/api/videos', async (_req: Request, res: Response) => {
  try {
    const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${YOUTUBE_CHANNEL_ID}`;
    const response = await fetchWithTimeout(url);
    if (response.ok) {
      const xml = await response.text();
      const parsed = parseYouTubeFeed(xml);
      if (parsed.length > 0) {
        res.json({ items: parsed });
        return;
      }
    }
  } catch {
    // fall through to curated fallback list
  }
  res.json({ items: FALLBACK_VIDEOS });
});

app.get('/api/lookup', async (req: Request, res: Response) => {
  const upc = String(req.query.upc || DEFAULT_PRESAVE.upc).replace(/\D/g, '');
  const isrc = String(req.query.isrc || DEFAULT_PRESAVE.isrc)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

  const checkedAt = new Date().toISOString();
  const sources: string[] = [];
  let appleMatch: Record<string, unknown> | null = null;

  if (upc) {
    try {
      const itunesRes = await fetchWithTimeout(
        `https://itunes.apple.com/lookup?upc=${encodeURIComponent(upc)}&country=gb`,
      );
      if (itunesRes.ok) {
        sources.push('Apple Music / iTunes');
        const itunesData = (await itunesRes.json()) as {
          results?: Array<Record<string, unknown>>;
        };
        if (Array.isArray(itunesData.results) && itunesData.results.length > 0) {
          appleMatch = itunesData.results[0];
        }
      }
    } catch {
      // ignore network error and fall back
    }
  }

  if (appleMatch) {
    const appleMusicUrl = String(
      appleMatch.collectionViewUrl || appleMatch.trackViewUrl || '',
    );
    const links: { spotify?: string; appleMusic?: string } = {};
    if (appleMusicUrl) {
      links.appleMusic = appleMusicUrl;
      try {
        const songlinkRes = await fetchWithTimeout(
          `https://api.song.link/v1-alpha.1/links?url=${encodeURIComponent(appleMusicUrl)}&userCountry=GB`,
        );
        if (songlinkRes.ok) {
          sources.push('Songlink');
          const songlinkData = (await songlinkRes.json()) as {
            linksByPlatform?: { spotify?: { url?: string } };
          };
          const spotifyUrl = songlinkData.linksByPlatform?.spotify?.url;
          if (spotifyUrl) links.spotify = spotifyUrl;
        }
      } catch {
        // optional enrichment
      }
    }

    res.json({
      matched: true,
      query: { upc, isrc },
      release: {
        title: String(appleMatch.collectionName || appleMatch.trackName || DEFAULT_PRESAVE.title)
          .replace(/\s*-\s*(single|ep)$/i, '')
          .trim(),
        artist: String(appleMatch.artistName || DEFAULT_PRESAVE.artist),
        releaseDate: String(appleMatch.releaseDate || DEFAULT_PRESAVE.releaseDate).slice(0, 10),
        artworkUrl:
          String(appleMatch.artworkUrl100 || '').replace('100x100bb', '600x600bb') ||
          DEFAULT_ARTWORK_URL,
        label: 'PWX Records',
        upc,
        isrc,
        source: 'Apple Music / iTunes',
        links,
      },
      presaveOverride: DEFAULT_PRESAVE,
      sources,
      checkedAt,
    });
    return;
  }

  res.json({
    matched: true,
    query: { upc, isrc },
    release: {
      title: DEFAULT_PRESAVE.title,
      artist: DEFAULT_PRESAVE.artist,
      releaseDate: DEFAULT_PRESAVE.releaseDate,
      artworkUrl: DEFAULT_ARTWORK_URL,
      label: 'PWX Records',
      upc,
      isrc,
      source: 'Feature.fm',
      links: {},
    },
    presaveOverride: DEFAULT_PRESAVE,
    sources,
    checkedAt,
  });
});

const ADMIN_EMAILS = new Set([
  'cms@records.pwxglobal.co.uk',
  'powerxeditsbusines@gmail.com',
]);
let FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || '';
try {
  const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
  if (!FIREBASE_PROJECT_ID && fs.existsSync(cfgPath)) {
    const parsedCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
    FIREBASE_PROJECT_ID = parsedCfg.projectId || '';
  }
} catch {
  // leave empty to fail closed
}

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } = {
  certs: {},
  expiresAt: 0,
};

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < cachedGoogleCerts.expiresAt && Object.keys(cachedGoogleCerts.certs).length > 0) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetchWithTimeout(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    6000,
  );
  if (!resp.ok) throw new Error('Unable to fetch token signing certificates');
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 300_000;
  cachedGoogleCerts = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  return Buffer.from(padded, 'base64');
}

type VerifiedTokenResult =
  | {
      status: 'ok';
      uid: string;
      email: string;
      emailVerified: boolean;
      isAdmin: boolean;
    }
  | { status: 'unauthorized' | 'forbidden' };

async function verifyFirebaseBearerToken(req: Request): Promise<VerifiedTokenResult> {
  if (!FIREBASE_PROJECT_ID) return { status: 'forbidden' };
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return { status: 'unauthorized' };
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return { status: 'unauthorized' };

  try {
    const header = JSON.parse(decodeBase64Url(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return { status: 'unauthorized' };

    const certs = await getFirebasePublicCerts();
    const certPem = certs[header.kid];
    if (!certPem) return { status: 'unauthorized' };

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const validSig = verifier.verify(certPem, decodeBase64Url(parts[2]));
    if (!validSig) return { status: 'unauthorized' };

    const payload = JSON.parse(decodeBase64Url(parts[1]).toString('utf8')) as {
      iss?: string;
      aud?: string;
      exp?: number;
      iat?: number;
      sub?: string;
      email?: string;
      email_verified?: boolean;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
      return { status: 'unauthorized' };
    }
    if (payload.aud !== FIREBASE_PROJECT_ID) return { status: 'unauthorized' };
    if (!payload.sub || typeof payload.exp !== 'number' || payload.exp <= nowSec) {
      return { status: 'unauthorized' };
    }
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) {
      return { status: 'unauthorized' };
    }

    const email = typeof payload.email === 'string' ? payload.email : '';
    const emailVerified = payload.email_verified === true;
    const isAdmin = emailVerified && Boolean(email) && ADMIN_EMAILS.has(email.toLowerCase());
    return { status: 'ok', uid: payload.sub, email, emailVerified, isAdmin };
  } catch {
    return { status: 'unauthorized' };
  }
}

async function verifyAdminBearerToken(req: Request): Promise<'ok' | 'unauthorized' | 'forbidden'> {
  const result = await verifyFirebaseBearerToken(req);
  if (result.status !== 'ok') return result.status;
  return result.isAdmin ? 'ok' : 'forbidden';
}

const WORKER_FILES = new Map<string, string>([
  ['pwx-holatune-worker.mjs', 'text/javascript; charset=utf-8'],
  ['package.json', 'application/json; charset=utf-8'],
  ['.env.example', 'text/plain; charset=utf-8'],
  ['README.md', 'text/markdown; charset=utf-8'],
]);

app.get('/api/worker-file/:name', async (req: Request, res: Response) => {
  const authStatus = await verifyAdminBearerToken(req);
  if (authStatus === 'unauthorized') {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (authStatus === 'forbidden') {
    res.status(403).json({ error: 'Admin access only' });
    return;
  }

  const name = String(req.params.name || '');
  const contentType = WORKER_FILES.get(name);
  if (!contentType) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  const workerDir = path.resolve(__dirname, 'worker');
  const target = path.resolve(workerDir, name);
  if (!target.startsWith(workerDir + path.sep) || !fs.existsSync(target)) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.sendFile(target);
});

app.get('/api/admin/rules', async (req: Request, res: Response) => {
  const authStatus = await verifyAdminBearerToken(req);
  if (authStatus === 'unauthorized') {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (authStatus === 'forbidden') {
    res.status(403).json({ error: 'Admin access only' });
    return;
  }

  const fsPath = path.resolve(__dirname, 'firestore.rules');
  const stPath = path.resolve(__dirname, 'storage.rules');
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    admins: Array.from(ADMIN_EMAILS),
    firestoreRules: fs.existsSync(fsPath) ? fs.readFileSync(fsPath, 'utf8') : '',
    storageRules: fs.existsSync(stPath) ? fs.readFileSync(stPath, 'utf8') : '',
  });
});

// ── Dynamic Third-Party OAuth Login Providers ────────────────────────────────
const DEV_CALLBACK_URL =
  'https://ais-dev-ybevmsw67hyrhiv7ejswnp-272380489202.europe-west2.run.app/auth/callback';
const SHARED_CALLBACK_URL =
  'https://ais-pre-ybevmsw67hyrhiv7ejswnp-272380489202.europe-west2.run.app/auth/callback';

// Public list of enabled providers that have server credentials ready (NO secrets exposed)
app.get('/api/oauth/providers', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const list = listAllKnownProviderIds()
    .map((id) => resolveEffectiveProvider(id))
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
    .filter((entry) => entry.provider.enabled && entry.hasClientId && entry.hasClientSecret)
    .map((entry) => ({
      id: entry.provider.id,
      label: entry.provider.label,
      type: entry.provider.type,
      configured: true,
    }));
  res.json({ providers: list });
});

// Admin view of all known & configured providers + exact callback URLs
app.get('/api/admin/oauth-providers', async (req: Request, res: Response) => {
  const authStatus = await verifyAdminBearerToken(req);
  if (authStatus === 'unauthorized') {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (authStatus === 'forbidden') {
    res.status(403).json({ error: 'Admin access only' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  const items = listAllKnownProviderIds()
    .map((id) => resolveEffectiveProvider(id))
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
    .map((entry) => ({
      id: entry.provider.id,
      label: entry.provider.label,
      type: entry.provider.type,
      enabled: entry.provider.enabled,
      clientId: entry.provider.clientId,
      hasClientId: entry.hasClientId,
      hasClientSecret: entry.hasClientSecret,
      secretSource: entry.secretSource,
      envPrefix: entry.envPrefix,
      authorizeUrl: entry.provider.authorizeUrl,
      tokenUrl: entry.provider.tokenUrl,
      userInfoUrl: entry.provider.userInfoUrl,
      scope: entry.provider.scope,
    }));

  res.json({
    activeAppUrl: getAppUrl(),
    callbackUrl: getRedirectUri('/auth/callback'),
    devCallbackUrl: DEV_CALLBACK_URL,
    sharedCallbackUrl: SHARED_CALLBACK_URL,
    providers: items,
  });
});

// Admin save runtime provider credentials in server memory (never written to local files)
app.post('/api/admin/oauth-providers', async (req: Request, res: Response) => {
  const authStatus = await verifyAdminBearerToken(req);
  if (authStatus === 'unauthorized') {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (authStatus === 'forbidden') {
    res.status(403).json({ error: 'Admin access only' });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const rawId = typeof body.id === 'string' ? body.id.trim().toLowerCase() : '';
  const rawType = typeof body.type === 'string' ? body.type.trim().toLowerCase() : '';
  const validTypes = new Set<OAuthProviderType>([
    'discord',
    'github',
    'spotify',
    'facebook',
    'custom',
  ]);
  if (!isSafeProviderId(rawId) || !validTypes.has(rawType as OAuthProviderType)) {
    res.status(400).json({ error: 'Invalid provider ID or type.' });
    return;
  }

  const type = rawType as OAuthProviderType;
  const preset =
    type !== 'custom' && type in PROVIDER_PRESETS
      ? PROVIDER_PRESETS[type as Exclude<OAuthProviderType, 'custom'>]
      : null;

  const label = (typeof body.label === 'string' ? body.label.trim() : preset?.label || rawId).slice(
    0,
    60,
  );
  const enabled = Boolean(body.enabled);
  const scope = (typeof body.scope === 'string' ? body.scope.trim() : preset?.scope || '').slice(
    0,
    240,
  );
  const authorizeUrl = (
    typeof body.authorizeUrl === 'string' && body.authorizeUrl.trim()
      ? body.authorizeUrl.trim()
      : preset?.authorizeUrl || ''
  ).slice(0, 400);
  const tokenUrl = (
    typeof body.tokenUrl === 'string' && body.tokenUrl.trim()
      ? body.tokenUrl.trim()
      : preset?.tokenUrl || ''
  ).slice(0, 400);
  const userInfoUrl = (
    typeof body.userInfoUrl === 'string' && body.userInfoUrl.trim()
      ? body.userInfoUrl.trim()
      : preset?.userInfoUrl || ''
  ).slice(0, 400);

  if (
    !isSafeExternalHttpsUrl(authorizeUrl) ||
    !isSafeExternalHttpsUrl(tokenUrl) ||
    !isSafeExternalHttpsUrl(userInfoUrl)
  ) {
    res.status(400).json({
      error: 'Authorize, Token, and UserInfo URLs must be valid public https:// URLs.',
    });
    return;
  }

  const existing = runtimeProviders.get(rawId);
  const incomingClientId =
    typeof body.clientId === 'string' ? body.clientId.trim().slice(0, 200) : '';
  const incomingClientSecret =
    typeof body.clientSecret === 'string' ? body.clientSecret.trim().slice(0, 400) : '';

  runtimeProviders.set(rawId, {
    id: rawId,
    label: label || rawId,
    type,
    enabled,
    clientId: incomingClientId || existing?.clientId || '',
    clientSecret: incomingClientSecret || existing?.clientSecret || '',
    authorizeUrl,
    tokenUrl,
    userInfoUrl,
    scope: scope || preset?.scope || 'openid profile email',
  });

  const resolved = resolveEffectiveProvider(rawId);
  res.json({
    ok: true,
    hasClientId: resolved?.hasClientId ?? false,
    hasClientSecret: resolved?.hasClientSecret ?? false,
    secretSource: resolved?.secretSource ?? 'none',
    envPrefix: resolved?.envPrefix ?? 'CUSTOM_OAUTH',
  });
});

app.delete('/api/admin/oauth-providers/:id', async (req: Request, res: Response) => {
  const authStatus = await verifyAdminBearerToken(req);
  if (authStatus === 'unauthorized') {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (authStatus === 'forbidden') {
    res.status(403).json({ error: 'Admin access only' });
    return;
  }
  const id = String(req.params.id || '').trim().toLowerCase();
  if (!isSafeProviderId(id)) {
    res.status(400).json({ error: 'Invalid provider ID.' });
    return;
  }
  runtimeProviders.delete(id);
  res.json({ ok: true });
});

// Start OAuth popup flow: return provider authorize URL directly
app.get('/api/auth/url', (req: Request, res: Response) => {
  const providerId = String(req.query.provider || '').trim().toLowerCase();
  if (!isSafeProviderId(providerId)) {
    res.status(400).json({ error: 'Invalid login provider.' });
    return;
  }
  const resolved = resolveEffectiveProvider(providerId);
  if (!resolved || !resolved.provider.enabled || !resolved.hasClientId || !resolved.hasClientSecret) {
    res.status(404).json({ error: 'This login provider is not currently enabled or configured.' });
    return;
  }

  const { provider } = resolved;
  if (
    !isSafeExternalHttpsUrl(provider.authorizeUrl) ||
    !isSafeExternalHttpsUrl(provider.tokenUrl) ||
    !isSafeExternalHttpsUrl(provider.userInfoUrl)
  ) {
    res.status(400).json({ error: 'Provider endpoints are invalid.' });
    return;
  }

  const { state, nonce, codeChallenge } = createOAuthState(provider.id);
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_OPTIONS,
    maxAge: 10 * 60 * 1000,
  });

  const redirectUri = getRedirectUri('/auth/callback');
  const authUrl = new URL(provider.authorizeUrl);
  authUrl.searchParams.set('client_id', provider.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', provider.scope);
  authUrl.searchParams.set('state', state);
  if (provider.type === 'spotify' || provider.type === 'custom') {
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('code_challenge', codeChallenge);
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json({ url: authUrl.toString() });
});

async function handleOAuthCallback(req: Request, res: Response): Promise<void> {
  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
  if (errorParam) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, { error: 'Authorization was cancelled or denied.' }));
    return;
  }

  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const nonceCookie =
    typeof req.cookies?.[STATE_COOKIE_NAME] === 'string'
      ? req.cookies[STATE_COOKIE_NAME]
      : undefined;

  const stateEntry = consumeOAuthState(state, nonceCookie);
  if (!code || !stateEntry) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, { error: 'Invalid or expired sign-in session.' }));
    return;
  }

  const resolved = resolveEffectiveProvider(stateEntry.providerId);
  if (!resolved || !resolved.provider.enabled || !resolved.hasClientId || !resolved.hasClientSecret) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, { error: 'Provider is no longer configured.' }));
    return;
  }

  const { provider } = resolved;
  if (
    !isSafeExternalHttpsUrl(provider.tokenUrl) ||
    !isSafeExternalHttpsUrl(provider.userInfoUrl)
  ) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, { error: 'Provider endpoints are invalid.' }));
    return;
  }

  try {
    const redirectUri = getRedirectUri('/auth/callback');
    const tokenParams = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: provider.clientId,
      client_secret: provider.clientSecret,
    });
    if (provider.type === 'spotify' || provider.type === 'custom') {
      tokenParams.set('code_verifier', stateEntry.codeVerifier);
    }

    const tokenResp = await fetch(provider.tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: tokenParams.toString(),
    });
    if (!tokenResp.ok) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, { error: 'Token exchange failed.' }));
      return;
    }

    const tokenJson = (await tokenResp.json()) as { access_token?: string };
    const accessToken = typeof tokenJson.access_token === 'string' ? tokenJson.access_token : '';
    if (!accessToken) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, { error: 'No access token returned by provider.' }));
      return;
    }

    const profileResp = await fetch(provider.userInfoUrl, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'User-Agent': 'PWXRecordsWeb/1.0',
      },
    });
    if (!profileResp.ok) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, { error: 'Could not read profile from provider.' }));
      return;
    }
    const raw = (await profileResp.json()) as Record<string, unknown>;

    let externalId = String(raw.id || raw.sub || '');
    let name = '';
    let email = typeof raw.email === 'string' ? raw.email : '';
    let avatarUrl = '';

    if (provider.type === 'discord') {
      name = String(raw.global_name || raw.username || 'Discord Member');
      if (raw.avatar && externalId) {
        avatarUrl = `https://cdn.discordapp.com/avatars/${encodeURIComponent(externalId)}/${encodeURIComponent(String(raw.avatar))}.png?size=256`;
      }
    } else if (provider.type === 'github') {
      name = String(raw.name || raw.login || 'GitHub Member');
      avatarUrl = typeof raw.avatar_url === 'string' ? raw.avatar_url : '';
      if (!email) {
        try {
          const emailResp = await fetch('https://api.github.com/user/emails', {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              Accept: 'application/vnd.github+json',
              'User-Agent': 'PWXRecordsWeb/1.0',
            },
          });
          if (emailResp.ok) {
            const emails = (await emailResp.json()) as Array<{
              email?: string;
              primary?: boolean;
              verified?: boolean;
            }>;
            const picked = emails.find((e) => e.primary && e.verified) || emails[0];
            if (picked?.email) email = picked.email;
          }
        } catch {
          // Optional email fallback
        }
      }
    } else if (provider.type === 'spotify') {
      name = String(raw.display_name || externalId || 'Spotify Member');
      const images = Array.isArray(raw.images) ? raw.images : [];
      const firstImg = images[0] as { url?: string } | undefined;
      if (typeof firstImg?.url === 'string') avatarUrl = firstImg.url;
    } else if (provider.type === 'facebook') {
      name = String(raw.name || 'Facebook Member');
      const pic = raw.picture as { data?: { url?: string } } | undefined;
      if (typeof pic?.data?.url === 'string') avatarUrl = pic.data.url;
    } else {
      name = String(raw.name || raw.preferred_username || raw.username || raw.email || provider.label);
      avatarUrl =
        typeof raw.picture === 'string'
          ? raw.picture
          : typeof raw.avatar_url === 'string'
            ? raw.avatar_url
            : '';
    }

    if (!externalId) externalId = crypto.randomBytes(12).toString('hex');
    if (avatarUrl && !avatarUrl.startsWith('https://')) avatarUrl = '';

    const sessionUser: OAuthSessionUser = {
      providerId: provider.id,
      providerLabel: provider.label,
      providerType: provider.type,
      externalId,
      name: name.slice(0, 80),
      email: email.slice(0, 200),
      avatarUrl: avatarUrl.slice(0, 1000),
    };

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveOAuthSession(sessionId, accessToken, sessionUser);
    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...SESSION_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res
      .status(200)
      .type('html')
      .send(renderOAuthCallbackHtml(true, { providerId: provider.id }));
  } catch {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, { error: 'Provider sign-in failed unexpectedly.' }));
  }
}

app.get('/auth/callback', (req: Request, res: Response) => {
  void handleOAuthCallback(req, res);
});
app.get('/auth/callback/', (req: Request, res: Response) => {
  void handleOAuthCallback(req, res);
});

app.get('/api/auth/session', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const sessionId =
    typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string'
      ? req.cookies[SESSION_COOKIE_NAME]
      : undefined;
  const entry = getOAuthSession(sessionId);
  if (!entry) {
    res.json({ authenticated: false, user: null });
    return;
  }
  res.json({ authenticated: true, user: entry.user });
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Invalid request origin.' });
    return;
  }
  const sessionId =
    typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string'
      ? req.cookies[SESSION_COOKIE_NAME]
      : undefined;
  deleteOAuthSession(sessionId);
  res.clearCookie(SESSION_COOKIE_NAME, SESSION_COOKIE_OPTIONS);
  res.json({ ok: true });
});

// ── Cloudflare R2 Direct Storage Routes (keys strictly server-side) ──────────
const DEV_ORIGIN = 'https://ais-dev-ybevmsw67hyrhiv7ejswnp-272380489202.europe-west2.run.app';
const SHARED_ORIGIN = 'https://ais-pre-ybevmsw67hyrhiv7ejswnp-272380489202.europe-west2.run.app';

// Public non-secret storage capability check
app.get('/api/storage/status', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const configured = Boolean(getR2Config());
  res.json({
    mode: configured ? 'r2' : 'firestore',
    configured,
    maxArtworkMb: configured ? Math.round(MAX_R2_ARTWORK_BYTES / (1024 * 1024)) : 20,
    maxAudioMb: configured ? Math.round(MAX_R2_AUDIO_BYTES / (1024 * 1024)) : 45,
  });
});

// Admin-only Cloudflare R2 setup status (no secret values ever returned)
app.get('/api/admin/r2-status', async (req: Request, res: Response) => {
  const authStatus = await verifyAdminBearerToken(req);
  if (authStatus === 'unauthorized') {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (authStatus === 'forbidden') {
    res.status(403).json({ error: 'Admin access only' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  const cfg = getR2Config();
  const missingEnvKeys = getR2MissingEnvKeys();
  const corsOrigins = Array.from(new Set([DEV_ORIGIN, SHARED_ORIGIN]));
  const corsPolicy = [
    {
      AllowedOrigins: corsOrigins,
      AllowedMethods: ['GET', 'PUT', 'HEAD'],
      AllowedHeaders: ['Content-Type', 'Range'],
      ExposeHeaders: ['ETag', 'Content-Length', 'Content-Range'],
      MaxAgeSeconds: 3600,
    },
  ];
  res.json({
    configured: Boolean(cfg),
    envKeys: Array.from(R2_ENV_KEYS),
    missingEnvKeys,
    bucketName: cfg ? cfg.bucketName : '',
    maxArtworkMb: Math.round(MAX_R2_ARTWORK_BYTES / (1024 * 1024)),
    maxAudioMb: Math.round(MAX_R2_AUDIO_BYTES / (1024 * 1024)),
    corsPolicy,
  });
});

// Generate short-lived presigned PUT URL so verified artists upload directly to R2
app.post('/api/storage/r2/presign-upload', async (req: Request, res: Response) => {
  const authResult = await verifyFirebaseBearerToken(req);
  if (authResult.status === 'unauthorized') {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (authResult.status !== 'ok') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  if (!authResult.emailVerified) {
    res.status(403).json({ error: 'Verify your email address before uploading files.' });
    return;
  }

  const cfg = getR2Config();
  if (!cfg) {
    res.status(503).json({ error: 'Cloudflare R2 storage is not configured on this server yet.' });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const rawKind = body.kind === 'artwork' || body.kind === 'audio' ? body.kind : null;
  if (!rawKind) {
    res.status(400).json({ error: 'Invalid upload kind.' });
    return;
  }

  const fileName = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 140) : '';
  const contentType =
    typeof body.contentType === 'string' ? body.contentType.trim().slice(0, 120) : '';
  const sizeBytes = Number(body.sizeBytes);

  const spec = resolveUploadSpec(rawKind, fileName, contentType, sizeBytes);
  if (!spec.ok) {
    res.status(400).json({ error: spec.error });
    return;
  }

  const key = buildR2ObjectKey(rawKind, authResult.uid, spec.ext);
  const uploadUrl = presignR2Url(cfg, 'PUT', key, 900);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    uploadUrl,
    key,
    mediaRef: `${R2_PREFIX}${key}`,
    contentType: spec.normalizedType,
    expiresIn: 900,
  });
});

// Generate short-lived presigned GET URL for private R2 playback/download (owner or admin only)
app.post('/api/storage/r2/presign-read', async (req: Request, res: Response) => {
  const authResult = await verifyFirebaseBearerToken(req);
  if (authResult.status === 'unauthorized') {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (authResult.status !== 'ok') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const cfg = getR2Config();
  if (!cfg) {
    res.status(503).json({ error: 'Cloudflare R2 storage is not configured on this server yet.' });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const rawRef = typeof body.mediaRef === 'string' ? body.mediaRef : '';
  const parsed = parseR2Key(rawRef);
  if (!parsed) {
    res.status(400).json({ error: 'Invalid media reference.' });
    return;
  }

  if (parsed.ownerUid !== authResult.uid && !authResult.isAdmin) {
    res.status(403).json({ error: 'You do not have permission to access this file.' });
    return;
  }

  const readUrl = presignR2Url(cfg, 'GET', parsed.key, 900);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ url: readUrl, expiresIn: 900 });
});

// Delete an R2 object to free storage space after delivery (owner or admin only)
app.delete('/api/storage/r2/object', async (req: Request, res: Response) => {
  const authResult = await verifyFirebaseBearerToken(req);
  if (authResult.status === 'unauthorized') {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (authResult.status !== 'ok' || !authResult.emailVerified) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const cfg = getR2Config();
  if (!cfg) {
    res.status(503).json({ error: 'Cloudflare R2 storage is not configured on this server yet.' });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const rawRef = typeof body.mediaRef === 'string' ? body.mediaRef : '';
  const parsed = parseR2Key(rawRef);
  if (!parsed) {
    res.status(400).json({ error: 'Invalid media reference.' });
    return;
  }

  if (parsed.ownerUid !== authResult.uid && !authResult.isAdmin) {
    res.status(403).json({ error: 'You do not have permission to delete this file.' });
    return;
  }

  try {
    const ok = await deleteR2Object(cfg, parsed.key);
    if (!ok) {
      res.status(502).json({ error: 'Could not delete file from Cloudflare R2.' });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(502).json({ error: 'Cloudflare R2 request timed out.' });
  }
});

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not found' });
});

async function start() {
  if (IS_PROD) {
    app.use(express.static(DIST_DIR));
    app.use((req: Request, res: Response) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.status(404).end();
        return;
      }
      res.sendFile(INDEX_FILE);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(`PWX Records server listening at http://${HOST}:${PORT}`);
  });
}

start();
