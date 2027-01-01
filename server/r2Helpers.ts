import crypto from 'node:crypto';

export const R2_ENV_KEYS = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
] as const;

export const MAX_R2_ARTWORK_BYTES = 36 * 1024 * 1024; // 36 MB
export const MAX_R2_AUDIO_BYTES = 250 * 1024 * 1024; // 250 MB

export const R2_PREFIX = 'pwx-r2://';
export const R2_KEY_RE =
  /^(artwork|audio)\/([a-zA-Z0-9_-]{1,128})\/([a-f0-9]{24})\.(jpg|png|tiff|wav|flac|aiff|alac)$/;

const ARTWORK_MIME_TO_EXT = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/tiff', 'tiff'],
]);

const AUDIO_MIME_TO_EXT = new Map<string, string>([
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/wave', 'wav'],
  ['audio/vnd.wave', 'wav'],
  ['audio/flac', 'flac'],
  ['audio/x-flac', 'flac'],
  ['audio/aiff', 'aiff'],
  ['audio/x-aiff', 'aiff'],
  ['audio/alac', 'alac'],
  ['audio/mp4', 'alac'],
  ['audio/x-m4a', 'alac'],
]);

const AUDIO_ALLOWED_EXTS = new Set(['wav', 'flac', 'aiff', 'alac']);
const ARTWORK_ALLOWED_EXTS = new Set(['jpg', 'png', 'tiff']);

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  host: string;
}

export function getR2MissingEnvKeys(): string[] {
  return R2_ENV_KEYS.filter((k) => !(process.env[k] || '').trim());
}

export function getR2Config(): R2Config | null {
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (process.env.R2_BUCKET_NAME || '').trim();

  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) return null;
  if (!/^[a-f0-9]{20,64}$/i.test(accountId)) return null;
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucketName)) return null;

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    host: `${accountId}.r2.cloudflarestorage.com`,
  };
}

export function resolveUploadSpec(
  kind: 'artwork' | 'audio',
  fileName: string,
  contentType: string,
  sizeBytes: number,
): { ok: true; ext: string; normalizedType: string } | { ok: false; error: string } {
  const maxBytes = kind === 'artwork' ? MAX_R2_ARTWORK_BYTES : MAX_R2_AUDIO_BYTES;
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, error: 'File size must be greater than zero.' };
  }
  if (sizeBytes > maxBytes) {
    return {
      ok: false,
      error: `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
    };
  }

  const lowerType = (contentType || '').trim().toLowerCase().split(';')[0];
  const rawExt = (fileName.split('.').pop() || '').trim().toLowerCase();
  const normalizedRawExt =
    rawExt === 'jpeg' ? 'jpg' : rawExt === 'tif' ? 'tiff' : rawExt === 'aif' ? 'aiff' : rawExt;

  if (kind === 'artwork') {
    const ext =
      ARTWORK_MIME_TO_EXT.get(lowerType) ||
      (ARTWORK_ALLOWED_EXTS.has(normalizedRawExt) ? normalizedRawExt : '');
    if (!ext) {
      return { ok: false, error: 'Cover artwork must be JPEG, PNG, or TIFF.' };
    }
    const normalizedType =
      ext === 'jpg' ? 'image/jpeg' : ext === 'png' ? 'image/png' : 'image/tiff';
    return { ok: true, ext, normalizedType };
  }

  // Audio: block lossy formats explicitly
  if (['mp3', 'm4a', 'aac', 'ogg', 'wma', 'opus'].includes(normalizedRawExt)) {
    return { ok: false, error: 'Lossy audio formats are rejected. Use WAV, FLAC, AIFF, or ALAC.' };
  }
  const ext =
    AUDIO_MIME_TO_EXT.get(lowerType) ||
    (AUDIO_ALLOWED_EXTS.has(normalizedRawExt) ? normalizedRawExt : '');
  if (!ext) {
    return { ok: false, error: 'Audio must be lossless WAV, FLAC, AIFF, or ALAC.' };
  }
  const normalizedType =
    ext === 'wav'
      ? 'audio/wav'
      : ext === 'flac'
        ? 'audio/flac'
        : ext === 'aiff'
          ? 'audio/aiff'
          : 'audio/mp4';
  return { ok: true, ext, normalizedType };
}

export function buildR2ObjectKey(kind: 'artwork' | 'audio', ownerUid: string, ext: string): string {
  const safeUid = ownerUid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const id = crypto.randomBytes(12).toString('hex');
  return `${kind}/${safeUid}/${id}.${ext}`;
}

export function parseR2Key(input: string): { key: string; kind: string; ownerUid: string } | null {
  const trimmed = (input || '').trim();
  const key = trimmed.startsWith(R2_PREFIX) ? trimmed.slice(R2_PREFIX.length) : trimmed;
  const match = key.match(R2_KEY_RE);
  if (!match) return null;
  return { key, kind: match[1], ownerUid: match[2] };
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: string): string {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeObjectPath(bucketName: string, key: string): string {
  const segments = [bucketName, ...key.split('/')].map((s) => encodeRfc3986(s));
  return `/${segments.join('/')}`;
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

function getSigningKey(secretKey: string, dateStamp: string, region = 'auto', service = 's3'): Buffer {
  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

export function presignR2Url(
  cfg: R2Config,
  method: 'PUT' | 'GET',
  key: string,
  expiresSeconds: number,
): string {
  const now = new Date();
  const { amzDate, dateStamp } = formatAmzDate(now);
  const region = 'auto';
  const service = 's3';
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const canonicalUri = encodeObjectPath(cfg.bucketName, key);

  const queryParams: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${cfg.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(Math.max(60, Math.min(3600, Math.floor(expiresSeconds))))],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  queryParams.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const canonicalQuery = queryParams
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join('&');

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    `host:${cfg.host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = getSigningKey(cfg.secretAccessKey, dateStamp, region, service);
  const signature = crypto
    .createHmac('sha256', signingKey)
    .update(stringToSign, 'utf8')
    .digest('hex');

  return `https://${cfg.host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export async function deleteR2Object(cfg: R2Config, key: string): Promise<boolean> {
  const now = new Date();
  const { amzDate, dateStamp } = formatAmzDate(now);
  const region = 'auto';
  const service = 's3';
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const canonicalUri = encodeObjectPath(cfg.bucketName, key);
  const payloadHash = sha256Hex('');

  const canonicalHeaders =
    `host:${cfg.host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'DELETE',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = getSigningKey(cfg.secretAccessKey, dateStamp, region, service);
  const signature = crypto
    .createHmac('sha256', signingKey)
    .update(stringToSign, 'utf8')
    .digest('hex');

  const authHeader = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(`https://${cfg.host}${canonicalUri}`, {
      method: 'DELETE',
      signal: controller.signal,
      headers: {
        Host: cfg.host,
        'x-amz-date': amzDate,
        'x-amz-content-sha256': payloadHash,
        Authorization: authHeader,
      },
    });
    return resp.ok || resp.status === 404;
  } finally {
    clearTimeout(timer);
  }
}
