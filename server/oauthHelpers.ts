import crypto from 'node:crypto';
import net from 'node:net';

export type OAuthProviderType = 'discord' | 'github' | 'spotify' | 'facebook' | 'custom';

export interface ProviderPreset {
  type: Exclude<OAuthProviderType, 'custom'>;
  label: string;
  authorizeUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  scope: string;
  envPrefix: string;
}

export const PROVIDER_PRESETS: Record<Exclude<OAuthProviderType, 'custom'>, ProviderPreset> = {
  discord: {
    type: 'discord',
    label: 'Discord',
    authorizeUrl: 'https://discord.com/api/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    userInfoUrl: 'https://discord.com/api/users/@me',
    scope: 'identify email',
    envPrefix: 'DISCORD',
  },
  github: {
    type: 'github',
    label: 'GitHub',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    userInfoUrl: 'https://api.github.com/user',
    scope: 'read:user user:email',
    envPrefix: 'GITHUB',
  },
  spotify: {
    type: 'spotify',
    label: 'Spotify',
    authorizeUrl: 'https://accounts.spotify.com/authorize',
    tokenUrl: 'https://accounts.spotify.com/api/token',
    userInfoUrl: 'https://api.spotify.com/v1/me',
    scope: 'user-read-email user-read-private',
    envPrefix: 'SPOTIFY',
  },
  facebook: {
    type: 'facebook',
    label: 'Facebook',
    authorizeUrl: 'https://www.facebook.com/v20.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v20.0/oauth/access_token',
    userInfoUrl: 'https://graph.facebook.com/me?fields=id,name,email,picture.type(large)',
    scope: 'email public_profile',
    envPrefix: 'FACEBOOK',
  },
};

export interface RuntimeOAuthProvider {
  id: string;
  label: string;
  type: OAuthProviderType;
  enabled: boolean;
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  scope: string;
}

export interface OAuthSessionUser {
  providerId: string;
  providerLabel: string;
  providerType: OAuthProviderType;
  externalId: string;
  name: string;
  email: string;
  avatarUrl: string;
}

interface PendingStateEntry {
  providerId: string;
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

interface SessionEntry {
  accessToken: string;
  user: OAuthSessionUser;
  expiresAt: number;
}

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;

const globalStore = globalThis as typeof globalThis & {
  __pwxOAuthPendingStates?: Map<string, PendingStateEntry>;
  __pwxOAuthSessions?: Map<string, SessionEntry>;
  __pwxOAuthRuntimeProviders?: Map<string, RuntimeOAuthProvider>;
};

const pendingStates = (globalStore.__pwxOAuthPendingStates ??= new Map());
const sessions = (globalStore.__pwxOAuthSessions ??= new Map());
export const runtimeProviders = (globalStore.__pwxOAuthRuntimeProviders ??= new Map());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  return Boolean(originHeader && originHeader === getExpectedOrigin());
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

export function isSafeProviderId(id: string): boolean {
  return /^[a-z0-9_-]{2,40}$/.test(id);
}

function isPrivateOrLocalIp(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    clean === 'localhost' ||
    clean.endsWith('.localhost') ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal')
  ) {
    return true;
  }
  const ipVer = net.isIP(clean);
  if (ipVer === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  if (ipVer === 6) {
    if (clean === '::1' || clean === '::' || clean.startsWith('fc') || clean.startsWith('fd')) {
      return true;
    }
    if (clean.startsWith('fe80:')) return true;
  }
  return false;
}

export function isSafeExternalHttpsUrl(raw: string): boolean {
  if (!raw || raw.length > 400) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    if (!parsed.hostname || isPrivateOrLocalIp(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function getEnvCredentials(providerId: string, type: OAuthProviderType): {
  envPrefix: string;
  clientId: string;
  clientSecret: string;
} {
  const envPrefix =
    type !== 'custom' && type in PROVIDER_PRESETS
      ? PROVIDER_PRESETS[type].envPrefix
      : providerId.toUpperCase() === 'CUSTOM'
        ? 'CUSTOM_OAUTH'
        : `${providerId.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
  const fallbackPrefix = type === 'custom' ? 'CUSTOM_OAUTH' : envPrefix;
  const clientId = (
    process.env[`${envPrefix}_CLIENT_ID`] ||
    process.env[`${fallbackPrefix}_CLIENT_ID`] ||
    ''
  ).trim();
  const clientSecret = (
    process.env[`${envPrefix}_CLIENT_SECRET`] ||
    process.env[`${fallbackPrefix}_CLIENT_SECRET`] ||
    ''
  ).trim();
  return { envPrefix: fallbackPrefix, clientId, clientSecret };
}

export function resolveEffectiveProvider(providerId: string): {
  provider: RuntimeOAuthProvider;
  hasClientId: boolean;
  hasClientSecret: boolean;
  secretSource: 'env' | 'session' | 'none';
  envPrefix: string;
} | null {
  const cleanId = providerId.trim().toLowerCase();
  const runtime = runtimeProviders.get(cleanId);
  const preset =
    cleanId in PROVIDER_PRESETS
      ? PROVIDER_PRESETS[cleanId as Exclude<OAuthProviderType, 'custom'>]
      : null;

  if (!runtime && !preset) return null;

  const type: OAuthProviderType = runtime?.type || preset!.type;
  const env = getEnvCredentials(cleanId, type);

  const clientId = env.clientId || runtime?.clientId || '';
  const clientSecret = env.clientSecret || runtime?.clientSecret || '';
  const secretSource: 'env' | 'session' | 'none' = env.clientSecret
    ? 'env'
    : runtime?.clientSecret
      ? 'session'
      : 'none';

  const provider: RuntimeOAuthProvider = {
    id: cleanId,
    label: runtime?.label || preset?.label || cleanId,
    type,
    enabled: runtime ? runtime.enabled : Boolean(env.clientId && env.clientSecret),
    clientId,
    clientSecret,
    authorizeUrl: runtime?.authorizeUrl || preset?.authorizeUrl || '',
    tokenUrl: runtime?.tokenUrl || preset?.tokenUrl || '',
    userInfoUrl: runtime?.userInfoUrl || preset?.userInfoUrl || '',
    scope: runtime?.scope || preset?.scope || 'openid profile email',
  };

  return {
    provider,
    hasClientId: Boolean(clientId),
    hasClientSecret: Boolean(clientSecret),
    secretSource,
    envPrefix: env.envPrefix,
  };
}

export function listAllKnownProviderIds(): string[] {
  const ids = new Set<string>(Object.keys(PROVIDER_PRESETS));
  for (const id of runtimeProviders.keys()) ids.add(id);
  if (process.env['CUSTOM_OAUTH_CLIENT_ID'] || process.env['CUSTOM_OAUTH_CLIENT_SECRET']) {
    ids.add('custom');
  }
  return Array.from(ids);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function base64UrlSha256(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('base64url');
}

export function createOAuthState(providerId: string): {
  state: string;
  nonce: string;
  codeChallenge: string;
} {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = base64UrlSha256(codeVerifier);
  pendingStates.set(state, {
    providerId,
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce, codeChallenge };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): { providerId: string; codeVerifier: string } | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const valid =
    expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
  if (!valid) return null;
  return { providerId: entry.providerId, codeVerifier: entry.codeVerifier };
}

export function saveOAuthSession(
  sessionId: string,
  accessToken: string,
  user: OAuthSessionUser,
): void {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  sessions.set(sessionId, {
    accessToken,
    user,
    expiresAt: now + SESSION_TTL_MS,
  });
}

export function getOAuthSession(sessionId: string | undefined): SessionEntry | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function deleteOAuthSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function renderOAuthCallbackHtml(
  success: boolean,
  payloadExtra?: { providerId?: string; error?: string },
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', providerId: payloadExtra?.providerId || '' }
    : { type: 'OAUTH_AUTH_ERROR', error: payloadExtra?.error || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Authentication successful. This window will close automatically.'
    : 'Authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Sign In Callback</title></head>
  <body style="font-family:system-ui,sans-serif;background:#032a15;color:#f4fff8;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/profile';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
