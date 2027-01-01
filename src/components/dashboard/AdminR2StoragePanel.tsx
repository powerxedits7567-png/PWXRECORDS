import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, CheckCircle2, Copy, HardDrive, RefreshCw, AlertCircle } from 'lucide-react';

interface AdminR2StatusResponse {
  configured: boolean;
  envKeys: string[];
  missingEnvKeys: string[];
  bucketName: string;
  maxArtworkMb: number;
  maxAudioMb: number;
  corsPolicy: Array<Record<string, unknown>>;
}

interface AdminR2StoragePanelProps {
  user: User;
}

export default function AdminR2StoragePanel({ user }: AdminR2StoragePanelProps) {
  const [status, setStatus] = useState<AdminR2StatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copiedKey, setCopiedKey] = useState('');

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/admin/r2-status', {
        headers: { Authorization: `Bearer ${idToken}` },
        cache: 'no-store',
      });
      if (!resp.ok) {
        const body = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Could not check Cloudflare R2 status.');
      }
      const data = (await resp.json()) as AdminR2StatusResponse;
      setStatus(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load storage status.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(id);
      window.setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      // Clipboard blocked in some contexts
    }
  };

  const corsJson = status ? JSON.stringify(status.corsPolicy, null, 2) : '';

  return (
    <div className="rounded-2xl border border-[#d6ff4d]/30 bg-[#021c0d]/85 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <HardDrive className="h-5 w-5 text-[#d6ff4d]" aria-hidden="true" />
            <h2 className="text-lg font-extrabold text-white">
              Cloudflare R2 Storage (10 GB Free)
            </h2>
          </div>
          <p className="mt-1 text-xs text-[#b5dcc3]">
            Keep users, profiles, and releases on your free database while storing cover art (up to
            36 MB) and lossless audio masters (up to 250 MB) inside your own private Cloudflare R2
            bucket.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loading}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/20 px-3.5 text-xs font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh Status</span>
        </button>
      </div>

      {error && (
        <p className="mt-3 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      )}

      {status && (
        <div className="mt-4 space-y-4">
          <div
            className={`flex flex-wrap items-center gap-2 rounded-xl border px-4 py-3 text-xs font-bold ${
              status.configured
                ? 'border-[#4ade80]/40 bg-[#4ade80]/10 text-[#b5f5c8]'
                : 'border-amber-400/40 bg-amber-500/10 text-amber-200'
            }`}
          >
            {status.configured ? (
              <>
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4ade80]" aria-hidden="true" />
                <span>
                  Connected to bucket <span className="font-mono text-white">{status.bucketName}</span>{' '}
                  · Direct uploads active up to {status.maxArtworkMb} MB artwork / {status.maxAudioMb}{' '}
                  MB audio.
                </span>
              </>
            ) : (
              <>
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                <span>
                  Not connected yet — using free database uploads (20 MB art / 45 MB audio) until
                  you add your 4 Cloudflare R2 secrets below.
                </span>
              </>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-white/12 bg-black/30 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-[#d6ff4d]">
                1. Add These 4 Server Secrets
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-[#8fc4a2]">
                In Cloudflare Dashboard → <strong className="text-white">R2 Object Storage</strong>{' '}
                → create a private bucket and an API Token (<strong className="text-white">Object Read &amp; Write</strong>).
                Add these keys in your server environment settings (keys stay strictly on the server
                and are never sent to browsers):
              </p>
              <ul className="mt-3 space-y-2">
                {status.envKeys.map((key) => {
                  const isMissing = status.missingEnvKeys.includes(key);
                  return (
                    <li
                      key={key}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/35 px-3 py-2 text-[11px]"
                    >
                      <span className="font-mono font-bold text-white">{key}</span>
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-bold ${isMissing ? 'text-amber-300' : 'text-[#4ade80]'}`}
                        >
                          {isMissing ? 'Missing' : 'Set'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopy(key, key)}
                          className="inline-flex h-6 w-6 items-center justify-center rounded border border-white/15 text-[#b5dcc3] hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
                          aria-label={`Copy ${key}`}
                        >
                          {copiedKey === key ? (
                            <Check className="h-3 w-3 text-[#4ade80]" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3 w-3" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="rounded-xl border border-white/12 bg-black/30 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#d6ff4d]">
                  2. Paste Bucket CORS Policy
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopy('cors', corsJson)}
                  className="inline-flex h-7 items-center gap-1 rounded border border-white/20 px-2.5 text-[11px] font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
                >
                  {copiedKey === 'cors' ? (
                    <>
                      <Check className="h-3 w-3 text-[#4ade80]" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      <span>Copy JSON</span>
                    </>
                  )}
                </button>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[#8fc4a2]">
                In Cloudflare R2 → your bucket → <strong className="text-white">Settings</strong> →{' '}
                <strong className="text-white">CORS Policy</strong>, paste this so artists can
                upload and stream files directly from your app:
              </p>
              <pre className="mt-2.5 max-h-48 overflow-auto rounded-lg border border-white/10 bg-black/50 p-3 font-mono text-[10px] leading-relaxed text-[#b5dcc3]">
                {corsJson}
              </pre>
            </div>
          </div>

          <p className="text-[11px] text-[#8fc4a2]">
            Tip: Once a release is delivered and live on stores, open <strong className="text-white">Manage</strong>{' '}
            on that release above to delete the stored master file from Cloudflare R2 and reclaim
            your free 10 GB quota.
          </p>
        </div>
      )}
    </div>
  );
}
