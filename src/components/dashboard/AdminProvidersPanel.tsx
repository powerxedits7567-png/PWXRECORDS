import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { Check, Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import { db } from '../../firebase';
import type { AuthProviderConfig, AuthProviderType } from '../../types';

interface AdminProviderServerRow {
  id: string;
  label: string;
  type: AuthProviderType;
  enabled: boolean;
  clientId: string;
  hasClientId: boolean;
  hasClientSecret: boolean;
  secretSource: 'env' | 'session' | 'none';
  envPrefix: string;
  authorizeUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  scope: string;
}

interface AdminOAuthMeta {
  activeAppUrl: string;
  callbackUrl: string;
  devCallbackUrl: string;
  sharedCallbackUrl: string;
  providers: AdminProviderServerRow[];
}

const PRESET_INFO: Record<
  AuthProviderType,
  {
    label: string;
    scope: string;
    authorizeUrl: string;
    tokenUrl: string;
    userInfoUrl: string;
    envPrefix: string;
  }
> = {
  discord: {
    label: 'Discord',
    scope: 'identify email',
    authorizeUrl: 'https://discord.com/api/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    userInfoUrl: 'https://discord.com/api/users/@me',
    envPrefix: 'DISCORD',
  },
  github: {
    label: 'GitHub',
    scope: 'read:user user:email',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    userInfoUrl: 'https://api.github.com/user',
    envPrefix: 'GITHUB',
  },
  spotify: {
    label: 'Spotify',
    scope: 'user-read-email user-read-private',
    authorizeUrl: 'https://accounts.spotify.com/authorize',
    tokenUrl: 'https://accounts.spotify.com/api/token',
    userInfoUrl: 'https://api.spotify.com/v1/me',
    envPrefix: 'SPOTIFY',
  },
  facebook: {
    label: 'Facebook',
    scope: 'email public_profile',
    authorizeUrl: 'https://www.facebook.com/v20.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v20.0/oauth/access_token',
    userInfoUrl: 'https://graph.facebook.com/me?fields=id,name,email,picture.type(large)',
    envPrefix: 'FACEBOOK',
  },
  custom: {
    label: 'Custom OAuth 2.0',
    scope: 'openid profile email',
    authorizeUrl: '',
    tokenUrl: '',
    userInfoUrl: '',
    envPrefix: 'CUSTOM_OAUTH',
  },
};

export default function AdminProvidersPanel({ user }: { user: User }) {
  const [fsProviders, setFsProviders] = useState<AuthProviderConfig[]>([]);
  const [meta, setMeta] = useState<AdminOAuthMeta | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  // Form state
  const [type, setType] = useState<AuthProviderType>('discord');
  const [id, setId] = useState('discord');
  const [label, setLabel] = useState('Discord');
  const [enabled, setEnabled] = useState(true);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [scope, setScope] = useState(PRESET_INFO.discord.scope);
  const [authorizeUrl, setAuthorizeUrl] = useState(PRESET_INFO.discord.authorizeUrl);
  const [tokenUrl, setTokenUrl] = useState(PRESET_INFO.discord.tokenUrl);
  const [userInfoUrl, setUserInfoUrl] = useState(PRESET_INFO.discord.userInfoUrl);

  const loadServerMeta = useCallback(async () => {
    try {
      const token = await user.getIdToken();
      const resp = await fetch('/api/admin/oauth-providers', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as AdminOAuthMeta;
      setMeta(data);
    } catch {
      // ignore fetch issue
    }
  }, [user]);

  useEffect(() => {
    void loadServerMeta();
    const unsub = onSnapshot(
      collection(db, 'authProviders'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as AuthProviderConfig);
        setFsProviders(list);
      },
      () => {},
    );
    return unsub;
  }, [loadServerMeta]);

  const applyPreset = (nextType: AuthProviderType) => {
    const preset = PRESET_INFO[nextType];
    setType(nextType);
    setId(nextType === 'custom' ? 'custom' : nextType);
    setLabel(preset.label);
    setScope(preset.scope);
    setAuthorizeUrl(preset.authorizeUrl);
    setTokenUrl(preset.tokenUrl);
    setUserInfoUrl(preset.userInfoUrl);
    const existingServer = meta?.providers.find((p) => p.id === nextType);
    const existingFs = fsProviders.find((p) => p.id === nextType);
    setClientId(existingFs?.clientId || existingServer?.clientId || '');
    setClientSecret('');
    setEnabled(existingFs?.enabled ?? existingServer?.enabled ?? true);
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      setNotice('Copy manually from the field above.');
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice('');
    setError('');

    const cleanId = id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (cleanId.length < 2) {
      setError('Provider ID must be at least 2 characters (letters, numbers, - or _).');
      setBusy(false);
      return;
    }

    try {
      const token = await user.getIdToken(true);
      const serverResp = await fetch('/api/admin/oauth-providers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: cleanId,
          label: label.trim(),
          type,
          enabled,
          clientId: clientId.trim(),
          clientSecret: clientSecret.trim(),
          scope: scope.trim(),
          authorizeUrl: authorizeUrl.trim(),
          tokenUrl: tokenUrl.trim(),
          userInfoUrl: userInfoUrl.trim(),
        }),
      });
      const serverBody = (await serverResp.json().catch(() => ({}))) as {
        error?: string;
        hasClientSecret?: boolean;
        secretSource?: string;
        envPrefix?: string;
      };
      if (!serverResp.ok) {
        setError(serverBody.error || 'Could not save provider on server.');
        setBusy(false);
        return;
      }

      // Persist non-secret config in Firestore so it stays saved across reloads/publishes
      await setDoc(doc(db, 'authProviders', cleanId), {
        id: cleanId,
        label: (label.trim() || PRESET_INFO[type].label).slice(0, 60),
        type,
        enabled,
        clientId: clientId.trim().slice(0, 200),
        authorizeUrl: authorizeUrl.trim().slice(0, 400),
        tokenUrl: tokenUrl.trim().slice(0, 400),
        userInfoUrl: userInfoUrl.trim().slice(0, 400),
        scope: (scope.trim() || PRESET_INFO[type].scope).slice(0, 240),
        updatedAt: serverTimestamp(),
      });

      setClientSecret('');
      await loadServerMeta();

      const envPrefix = serverBody.envPrefix || PRESET_INFO[type].envPrefix;
      setNotice(
        serverBody.hasClientSecret
          ? `${label} saved and live on /login. For permanent persistence after publishing, add ${envPrefix}_CLIENT_ID and ${envPrefix}_CLIENT_SECRET in Settings → Secrets.`
          : `${label} saved in Firebase. Add ${envPrefix}_CLIENT_ID and ${envPrefix}_CLIENT_SECRET in Settings → Secrets (or enter them here) so it appears on /login.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save provider.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (row: AuthProviderConfig) => {
    setError('');
    setNotice('');
    try {
      const nextEnabled = !row.enabled;
      const token = await user.getIdToken();
      await fetch('/api/admin/oauth-providers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: row.id,
          label: row.label,
          type: row.type,
          enabled: nextEnabled,
          clientId: row.clientId,
          scope: row.scope,
          authorizeUrl: row.authorizeUrl,
          tokenUrl: row.tokenUrl,
          userInfoUrl: row.userInfoUrl,
        }),
      });
      await setDoc(doc(db, 'authProviders', row.id), {
        ...row,
        enabled: nextEnabled,
        updatedAt: serverTimestamp(),
      });
      await loadServerMeta();
      setNotice(`${row.label} ${nextEnabled ? 'enabled' : 'disabled'}.`);
    } catch {
      setError('Could not update provider status.');
    }
  };

  const handleDelete = async (providerId: string) => {
    setError('');
    setNotice('');
    try {
      const token = await user.getIdToken();
      await fetch(`/api/admin/oauth-providers/${encodeURIComponent(providerId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      await deleteDoc(doc(db, 'authProviders', providerId));
      await loadServerMeta();
      setNotice(`Removed login provider "${providerId}".`);
    } catch {
      setError('Could not remove provider.');
    }
  };

  const devCallbackUrl =
    meta?.devCallbackUrl ||
    'https://ais-dev-ybevmsw67hyrhiv7ejswnp-272380489202.europe-west2.run.app/auth/callback';
  const sharedCallbackUrl =
    meta?.sharedCallbackUrl ||
    'https://ais-pre-ybevmsw67hyrhiv7ejswnp-272380489202.europe-west2.run.app/auth/callback';
  const currentCallbackUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : devCallbackUrl;

  const mergedRows = new Map<string, { fs?: AuthProviderConfig; srv?: AdminProviderServerRow }>();
  for (const f of fsProviders) mergedRows.set(f.id, { fs: f });
  for (const s of meta?.providers || []) {
    if (s.enabled || s.hasClientId || s.hasClientSecret || mergedRows.has(s.id)) {
      const prev = mergedRows.get(s.id) || {};
      mergedRows.set(s.id, { ...prev, srv: s });
    }
  }

  return (
    <div className="rounded-2xl border border-white/15 bg-[#021c0d]/85 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-white">
            <KeyRound className="h-5 w-5 text-[#d6ff4d]" aria-hidden="true" />
            <span>Login Providers (OAuth)</span>
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#b5dcc3]">
            Add Discord, GitHub, Spotify, Facebook, or a custom OAuth 2.0 provider. Buttons only
            appear on the <strong className="text-white">/login</strong> screen when enabled and
            configured with both a Client ID and Client Secret.
          </p>
        </div>
      </div>

      {/* Exact Callback URLs for copying into OAuth dashboards */}
      <div className="mt-5 grid gap-3 rounded-xl border border-[#d6ff4d]/25 bg-black/30 p-4 md:grid-cols-2">
        {[
          { key: 'dev', label: 'Development Callback URL', url: devCallbackUrl },
          { key: 'shared', label: 'Published / Shared Callback URL', url: sharedCallbackUrl },
        ].map((item) => (
          <div key={item.key}>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
              {item.label}
            </p>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={item.url}
                className="h-9 flex-1 truncate rounded-lg border border-white/15 bg-black/45 px-3 font-mono text-[11px] text-[#d6ff4d]"
              />
              <button
                type="button"
                onClick={() => void handleCopy(item.key, item.url)}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/20 px-3 text-xs font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
              >
                {copiedKey === item.key ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#d6ff4d]" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ))}
        <p className="text-[11px] text-[#8fc4a2] md:col-span-2">
          Active browser domain callback:{' '}
          <span className="font-mono text-white">{currentCallbackUrl}</span>
        </p>
      </div>

      {error && (
        <p className="mt-4 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-100">
          {error}
        </p>
      )}
      {notice && (
        <p className="mt-4 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-2.5 text-xs text-emerald-100">
          {notice}
        </p>
      )}

      {/* Add / Edit Provider Form */}
      <form onSubmit={handleSave} className="mt-5 grid gap-4 rounded-xl border border-white/12 bg-black/20 p-5 sm:grid-cols-2">
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          {(['discord', 'github', 'spotify', 'facebook', 'custom'] as AuthProviderType[]).map(
            (presetType) => (
              <button
                key={presetType}
                type="button"
                onClick={() => applyPreset(presetType)}
                className={`h-8 rounded-lg border px-3 text-xs font-bold transition-colors ${
                  type === presetType
                    ? 'border-[#d6ff4d] bg-[#d6ff4d]/15 text-[#d6ff4d]'
                    : 'border-white/15 bg-black/30 text-[#b5dcc3] hover:text-white'
                }`}
              >
                {PRESET_INFO[presetType].label}
              </button>
            ),
          )}
        </div>

        <label className="block">
          <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">Provider ID (slug)</span>
          <input
            type="text"
            required
            value={id}
            onChange={(e) => setId(e.target.value)}
            placeholder="discord"
            className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
          />
        </label>

        <label className="block">
          <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">Button Label</span>
          <input
            type="text"
            required
            maxLength={60}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Discord"
            className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
          />
        </label>

        <label className="block">
          <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">
            Client ID ({PRESET_INFO[type].envPrefix}_CLIENT_ID)
          </span>
          <input
            type="text"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="Paste Client ID"
            className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 font-mono text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
          />
        </label>

        <label className="block">
          <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">
            Client Secret ({PRESET_INFO[type].envPrefix}_CLIENT_SECRET)
          </span>
          <input
            type="password"
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
            placeholder="Server-only secret (never shown again)"
            className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 font-mono text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
          />
        </label>

        <label className="block sm:col-span-2">
          <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">Scopes</span>
          <input
            type="text"
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 font-mono text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
          />
        </label>

        {type === 'custom' && (
          <>
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">Authorize URL</span>
              <input
                type="url"
                required
                value={authorizeUrl}
                onChange={(e) => setAuthorizeUrl(e.target.value)}
                placeholder="https://provider.example.com/oauth/authorize"
                className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 font-mono text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">Token URL</span>
              <input
                type="url"
                required
                value={tokenUrl}
                onChange={(e) => setTokenUrl(e.target.value)}
                placeholder="https://provider.example.com/oauth/token"
                className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 font-mono text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">UserInfo URL</span>
              <input
                type="url"
                required
                value={userInfoUrl}
                onChange={(e) => setUserInfoUrl(e.target.value)}
                placeholder="https://provider.example.com/oauth/userinfo"
                className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 font-mono text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
              />
            </label>
          </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-white">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 accent-[#d6ff4d]"
            />
            <span>Show on /login screen when Client ID &amp; Secret are set</span>
          </label>

          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#d6ff4d] px-4 text-xs font-extrabold text-[#05260e] hover:bg-white disabled:opacity-50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{busy ? 'Saving...' : 'Save Provider'}</span>
          </button>
        </div>
      </form>

      {/* Active / Saved Providers List */}
      <div className="mt-5 space-y-2.5">
        {Array.from(mergedRows.entries()).length === 0 ? (
          <p className="text-xs text-[#8fc4a2]">
            No extra login providers added yet. Google and Email stay available by default.
          </p>
        ) : (
          Array.from(mergedRows.entries()).map(([pid, entry]) => {
            const display = entry.fs?.label || entry.srv?.label || pid;
            const isEnabled = entry.fs?.enabled ?? entry.srv?.enabled ?? false;
            const ready = Boolean(entry.srv?.hasClientId && entry.srv?.hasClientSecret);
            const secretSource = entry.srv?.secretSource || 'none';
            return (
              <div
                key={pid}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/12 bg-black/30 px-4 py-3"
              >
                <div>
                  <p className="text-sm font-bold text-white">{display}</p>
                  <p className="mt-0.5 text-[11px] text-[#8fc4a2]">
                    ID: <span className="font-mono text-white">{pid}</span> · Status:{' '}
                    <span className={ready && isEnabled ? 'text-[#d6ff4d]' : 'text-amber-300'}>
                      {ready && isEnabled
                        ? 'Live on /login'
                        : !ready
                          ? `Needs ${entry.srv?.envPrefix || 'CUSTOM_OAUTH'} secret`
                          : 'Disabled'}
                    </span>
                    {secretSource === 'env' && ' · Secret: Settings → Secrets'}
                    {secretSource === 'session' && ' · Secret: active session'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {entry.fs && (
                    <button
                      type="button"
                      onClick={() => void handleToggle(entry.fs!)}
                      className="h-8 rounded-lg border border-white/20 px-3 text-xs font-bold text-white hover:border-[#d6ff4d]"
                    >
                      {isEnabled ? 'Disable' : 'Enable'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDelete(pid)}
                    aria-label={`Remove ${display}`}
                    className="grid h-8 w-8 place-items-center rounded-lg border border-rose-400/35 text-rose-200 hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
