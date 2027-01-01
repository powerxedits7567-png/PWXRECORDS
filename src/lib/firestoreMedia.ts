import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import { isValidHttpsUrl } from '../components/dashboard/constants';

export const PWX_MEDIA_PREFIX = 'pwx-media://';
export const PWX_R2_PREFIX = 'pwx-r2://';

const PWX_MEDIA_RE = /^pwx-media:\/\/([a-zA-Z0-9_-]{8,64})$/;
const PWX_R2_RE =
  /^pwx-r2:\/\/(artwork|audio)\/([a-zA-Z0-9_-]{1,128})\/([a-f0-9]{24})\.(jpg|png|tiff|wav|flac|aiff|alac)$/;

// ~450 KB binary -> ~600 KB base64, comfortably below Firestore's 1 MiB document limit
const CHUNK_BYTE_SIZE = 450 * 1024;

export const MAX_DIRECT_ARTWORK_BYTES = 20 * 1024 * 1024; // 20 MB (Firestore fallback)
export const MAX_DIRECT_AUDIO_BYTES = 45 * 1024 * 1024; // 45 MB (Firestore fallback)
export const MAX_R2_ARTWORK_BYTES = 36 * 1024 * 1024; // 36 MB (Cloudflare R2)
export const MAX_R2_AUDIO_BYTES = 250 * 1024 * 1024; // 250 MB (Cloudflare R2)

export interface StorageStatus {
  mode: 'r2' | 'firestore';
  configured: boolean;
  maxArtworkMb: number;
  maxAudioMb: number;
}

const resolvedCache = new Map<string, string>();
const resolvedExpiry = new Map<string, number>();
const inFlightCache = new Map<string, Promise<string>>();

let cachedStorageStatus: { value: StorageStatus; fetchedAt: number } | null = null;

export async function fetchStorageStatus(force = false): Promise<StorageStatus> {
  if (!force && cachedStorageStatus && Date.now() - cachedStorageStatus.fetchedAt < 30_000) {
    return cachedStorageStatus.value;
  }
  try {
    const resp = await fetch('/api/storage/status', { cache: 'no-store' });
    if (resp.ok) {
      const data = (await resp.json()) as Partial<StorageStatus>;
      const value: StorageStatus = {
        mode: data.mode === 'r2' && data.configured ? 'r2' : 'firestore',
        configured: Boolean(data.configured),
        maxArtworkMb: typeof data.maxArtworkMb === 'number' ? data.maxArtworkMb : 20,
        maxAudioMb: typeof data.maxAudioMb === 'number' ? data.maxAudioMb : 45,
      };
      cachedStorageStatus = { value, fetchedAt: Date.now() };
      return value;
    }
  } catch {
    // Fallback to Firestore mode if backend probe fails
  }
  return { mode: 'firestore', configured: false, maxArtworkMb: 20, maxAudioMb: 45 };
}

export function useStorageStatus(): StorageStatus {
  const [status, setStatus] = useState<StorageStatus>(() =>
    cachedStorageStatus?.value || {
      mode: 'firestore',
      configured: false,
      maxArtworkMb: 20,
      maxAudioMb: 45,
    },
  );
  useEffect(() => {
    let active = true;
    fetchStorageStatus().then((val) => {
      if (active) setStatus(val);
    });
    return () => {
      active = false;
    };
  }, []);
  return status;
}

export function isPwxMediaRef(value: string): boolean {
  return PWX_MEDIA_RE.test(value.trim());
}

export function isPwxR2Ref(value: string): boolean {
  return PWX_R2_RE.test(value.trim());
}

export function isAnyDirectMediaRef(value: string): boolean {
  const clean = value.trim();
  return PWX_MEDIA_RE.test(clean) || PWX_R2_RE.test(clean);
}

export function extractMediaId(value: string): string | null {
  const m = value.trim().match(PWX_MEDIA_RE);
  return m ? m[1] : null;
}

export function isValidMediaOrHttpsUrl(value: string): boolean {
  const clean = value.trim();
  if (!clean) return false;
  return isAnyDirectMediaRef(clean) || isValidHttpsUrl(clean);
}

function makeAssetId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, i + step);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function uploadWithXhr(
  url: string,
  file: File,
  contentType: string,
  onProgress?: (percent: number, label?: string) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
        onProgress(pct, `${(ev.loaded / 1048576).toFixed(1)}/${(ev.total / 1048576).toFixed(1)} MB`);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        if (onProgress) onProgress(100);
        resolve();
      } else {
        reject(new Error(`Upload failed (${xhr.status}). Check your Cloudflare R2 CORS policy.`));
      }
    };
    xhr.onerror = () =>
      reject(new Error('Upload blocked or network error. Check your Cloudflare R2 CORS policy.'));
    xhr.onabort = () => reject(new Error('Upload cancelled.'));
    xhr.send(file);
  });
}

async function uploadFileToR2(
  file: File,
  kind: 'artwork' | 'audio',
  contentType: string,
  onProgress?: (percent: number, label?: string) => void,
): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Sign in before uploading files.');
  }
  const idToken = await currentUser.getIdToken();
  const presignResp = await fetch('/api/storage/r2/presign-upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      kind,
      fileName: file.name,
      contentType: contentType || file.type,
      sizeBytes: file.size,
    }),
  });
  const data = (await presignResp.json().catch(() => ({}))) as {
    uploadUrl?: string;
    mediaRef?: string;
    contentType?: string;
    error?: string;
  };
  if (!presignResp.ok || !data.uploadUrl || !data.mediaRef) {
    throw new Error(data.error || 'Could not start Cloudflare R2 upload.');
  }

  await uploadWithXhr(
    data.uploadUrl,
    file,
    data.contentType || contentType || file.type || 'application/octet-stream',
    onProgress,
  );

  // Cache local ObjectURL for immediate preview/playback without a second download
  const objectUrl = URL.createObjectURL(file);
  resolvedCache.set(data.mediaRef, objectUrl);
  resolvedExpiry.set(data.mediaRef, Date.now() + 3600_000);
  return data.mediaRef;
}

export async function uploadFileToFirestore(
  file: File,
  kind: 'artwork' | 'audio',
  ownerId: string,
  contentType: string,
  onProgress?: (percent: number, label?: string) => void,
): Promise<string> {
  const maxBytes = kind === 'artwork' ? MAX_DIRECT_ARTWORK_BYTES : MAX_DIRECT_AUDIO_BYTES;
  if (file.size <= 0) throw new Error('Selected file is empty.');
  if (file.size > maxBytes) {
    throw new Error(
      `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB free database upload limit.`,
    );
  }

  const assetId = makeAssetId();
  const buffer = await file.arrayBuffer();
  const totalBytes = buffer.byteLength;
  const chunkCount = Math.max(1, Math.ceil(totalBytes / CHUNK_BYTE_SIZE));
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || `${kind}-file`;
  const safeType = (contentType || file.type || 'application/octet-stream').slice(0, 100);

  await setDoc(doc(db, 'mediaAssets', assetId), {
    ownerId,
    kind,
    fileName: safeName,
    contentType: safeType,
    sizeBytes: totalBytes,
    chunkCount,
    createdAt: serverTimestamp(),
  });

  for (let idx = 0; idx < chunkCount; idx++) {
    const start = idx * CHUNK_BYTE_SIZE;
    const end = Math.min(totalBytes, start + CHUNK_BYTE_SIZE);
    const slice = new Uint8Array(buffer.slice(start, end));
    const encoded = uint8ToBase64(slice);

    await setDoc(doc(db, 'mediaAssets', assetId, 'chunks', String(idx).padStart(4, '0')), {
      ownerId,
      index: idx,
      data: encoded,
    });

    if (onProgress) {
      const pct = Math.round(((idx + 1) / chunkCount) * 100);
      onProgress(pct, chunkCount > 1 ? `Part ${idx + 1}/${chunkCount}` : undefined);
    }
  }

  const mediaRef = `${PWX_MEDIA_PREFIX}${assetId}`;
  const previewBlob = new Blob([buffer], { type: safeType });
  resolvedCache.set(mediaRef, URL.createObjectURL(previewBlob));
  resolvedExpiry.set(mediaRef, Date.now() + 3600_000);
  return mediaRef;
}

// Automatically routes to Cloudflare R2 (up to 250 MB audio / 36 MB art) when configured,
// or seamlessly falls back to chunked Firestore uploads on the free starter tier.
export async function uploadDirectFile(
  file: File,
  kind: 'artwork' | 'audio',
  ownerId: string,
  contentType: string,
  onProgress?: (percent: number, label?: string) => void,
): Promise<string> {
  const status = await fetchStorageStatus();
  if (status.mode === 'r2' && status.configured) {
    return uploadFileToR2(file, kind, contentType, onProgress);
  }
  return uploadFileToFirestore(file, kind, ownerId, contentType, onProgress);
}

export async function deleteR2MediaRef(mediaRef: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Sign in required.');
  const idToken = await currentUser.getIdToken();
  const resp = await fetch('/api/storage/r2/object', {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ mediaRef }),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Could not delete file from Cloudflare R2.');
  }
  resolvedCache.delete(mediaRef);
  resolvedExpiry.delete(mediaRef);
}

export async function resolveMediaUrl(rawUrl: string): Promise<string> {
  const clean = rawUrl.trim();
  if (!clean) return '';
  if (!isAnyDirectMediaRef(clean)) return clean;

  const cached = resolvedCache.get(clean);
  const expiresAt = resolvedExpiry.get(clean) || 0;
  if (cached && expiresAt > Date.now()) return cached;

  const existing = inFlightCache.get(clean);
  if (existing) return existing;

  const promise = (async () => {
    if (isPwxR2Ref(clean)) {
      const currentUser = auth.currentUser;
      if (!currentUser) return '';
      const idToken = await currentUser.getIdToken();
      const resp = await fetch('/api/storage/r2/presign-read', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ mediaRef: clean }),
      });
      if (!resp.ok) return '';
      const data = (await resp.json()) as { url?: string; expiresIn?: number };
      if (!data.url) return '';
      resolvedCache.set(clean, data.url);
      // Refresh slightly before signature expiry
      resolvedExpiry.set(clean, Date.now() + Math.max(60, (data.expiresIn || 900) - 60) * 1000);
      return data.url;
    }

    const mediaId = extractMediaId(clean);
    if (!mediaId) return '';
    const metaSnap = await getDoc(doc(db, 'mediaAssets', mediaId));
    if (!metaSnap.exists()) return '';
    const meta = metaSnap.data() as { contentType?: string; chunkCount?: number };
    const chunksSnap = await getDocs(
      query(collection(db, 'mediaAssets', mediaId, 'chunks'), orderBy('index', 'asc')),
    );
    const parts: BlobPart[] = chunksSnap.docs.map((d) => {
      const data = d.data() as { data?: string };
      return base64ToUint8(data.data || '') as unknown as BlobPart;
    });
    const blob = new Blob(parts, { type: meta.contentType || 'application/octet-stream' });
    const objectUrl = URL.createObjectURL(blob);
    resolvedCache.set(clean, objectUrl);
    resolvedExpiry.set(clean, Date.now() + 3600_000);
    return objectUrl;
  })()
    .catch(() => '')
    .finally(() => {
      inFlightCache.delete(clean);
    });

  inFlightCache.set(clean, promise);
  return promise;
}

export function useResolvedMediaUrl(rawUrl: string | undefined | null): string {
  const clean = (rawUrl || '').trim();
  const [resolved, setResolved] = useState<string>(() => {
    if (!clean) return '';
    if (!isAnyDirectMediaRef(clean)) return clean;
    const expiresAt = resolvedExpiry.get(clean) || 0;
    return expiresAt > Date.now() ? resolvedCache.get(clean) || '' : '';
  });

  useEffect(() => {
    if (!clean) {
      setResolved('');
      return;
    }
    if (!isAnyDirectMediaRef(clean)) {
      setResolved(clean);
      return;
    }
    const expiresAt = resolvedExpiry.get(clean) || 0;
    const cached = resolvedCache.get(clean);
    if (cached && expiresAt > Date.now()) {
      setResolved(cached);
      return;
    }
    let active = true;
    resolveMediaUrl(clean).then((url) => {
      if (active) setResolved(url);
    });
    return () => {
      active = false;
    };
  }, [clean]);

  return resolved;
}
