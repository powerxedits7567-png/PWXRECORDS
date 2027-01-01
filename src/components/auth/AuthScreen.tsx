import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import type { User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { ArrowLeft, Mail, ShieldCheck, X } from 'lucide-react';
import { auth, db, googleProvider, isAdminEmail } from '../../firebase';
import type { PublicOAuthProvider } from '../../types';
import PwxLogo from '../PwxLogo';

interface AuthScreenProps {
  initialMode?: 'signup' | 'login';
  onClose: () => void;
  onSuccess: (user: User) => void;
  onOAuthSuccess?: () => void;
}

export async function ensureFullUserRecords(
  user: User,
  publicProfile = true,
  fallbackName?: string,
) {
  if (!user.emailVerified && user.providerData.some((p) => p.providerId === 'password')) {
    return;
  }

  const isVerifiedAdminUser = Boolean(user.emailVerified && isAdminEmail(user.email));
  const pubRef = doc(db, 'users', user.uid);
  const pubSnap = await getDoc(pubRef);
  if (!pubSnap.exists()) {
    await setDoc(pubRef, {
      ownerId: user.uid,
      stageName: (fallbackName || user.displayName || user.email?.split('@')[0] || 'Artist').slice(
        0,
        80,
      ),
      bio: '',
      company: '',
      position: '',
      avatarUrl: user.photoURL && user.photoURL.startsWith('https://') ? user.photoURL : '',
      bannerUrl: '',
      spotifyUrl: '',
      appleMusicUrl: '',
      youtubeUrl: '',
      twitterUrl: '',
      publicProfile,
      ...(isVerifiedAdminUser ? { isAdminBadge: true } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else if (isVerifiedAdminUser && pubSnap.data()?.isAdminBadge !== true) {
    await updateDoc(pubRef, {
      isAdminBadge: true,
      updatedAt: serverTimestamp(),
    });
  }

  const privRef = doc(db, 'users', user.uid, 'private', 'info');
  const privSnap = await getDoc(privRef);
  if (!privSnap.exists()) {
    await setDoc(privRef, {
      ownerId: user.uid,
      email: (user.email || '').slice(0, 200),
      legalName: '',
      birthdate: '',
      spaceMediaEmail: '',
      payoutMethod: 'bank_transfer',
      payoutDetails: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
}

export default function AuthScreen({
  initialMode = 'signup',
  onClose,
  onSuccess,
  onOAuthSuccess,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'signup' | 'login'>(initialMode);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [publicProfile, setPublicProfile] = useState(true);
  const [showReadMore, setShowReadMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [oauthBusyId, setOauthBusyId] = useState<string | null>(null);
  const [providers, setProviders] = useState<PublicOAuthProvider[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/oauth/providers', { credentials: 'include' })
      .then((r) => (r.ok ? (r.json() as Promise<{ providers?: PublicOAuthProvider[] }>) : null))
      .then((data) => {
        if (!active || !data || !Array.isArray(data.providers)) return;
        setProviders(data.providers.filter((p) => p.configured));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      const data = event.data as { type?: string; error?: string } | null;
      if (!data?.type) return;

      if (pollRef.current) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
      popupRef.current = null;
      setOauthBusyId(null);

      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        if (onOAuthSuccess) onOAuthSuccess();
        else onClose();
      } else if (data.type === 'OAUTH_AUTH_ERROR') {
        setError(data.error || 'Provider sign-in failed.');
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [onClose, onOAuthSuccess]);

  const handleThirdPartyOAuth = async (provider: PublicOAuthProvider) => {
    setError('');
    setNotice('');
    setOauthBusyId(provider.id);
    try {
      const resp = await fetch(`/api/auth/url?provider=${encodeURIComponent(provider.id)}`, {
        credentials: 'include',
      });
      if (!resp.ok) {
        const body = (await resp.json().catch(() => ({}))) as { error?: string };
        setError(body.error || `Could not start ${provider.label} sign-in.`);
        setOauthBusyId(null);
        return;
      }
      const { url } = (await resp.json()) as { url?: string };
      if (!url) {
        setError(`No authorization URL returned for ${provider.label}.`);
        setOauthBusyId(null);
        return;
      }
      const popup = window.open(url, 'pwx_oauth_popup', 'width=600,height=700');
      if (!popup) {
        setError('Popup was blocked by your browser. Please allow popups and try again.');
        setOauthBusyId(null);
        return;
      }
      popupRef.current = popup;
      if (pollRef.current) window.clearInterval(pollRef.current);
      pollRef.current = window.setInterval(() => {
        if (popup.closed) {
          if (pollRef.current) {
            window.clearInterval(pollRef.current);
            pollRef.current = null;
          }
          popupRef.current = null;
          setOauthBusyId(null);
          fetch('/api/auth/session', { credentials: 'include' })
            .then((r) => (r.ok ? (r.json() as Promise<{ authenticated?: boolean }>) : null))
            .then((s) => {
              if (s?.authenticated) {
                if (onOAuthSuccess) onOAuthSuccess();
                else onClose();
              }
            })
            .catch(() => {});
        }
      }, 600);
    } catch {
      setError(`Could not connect to ${provider.label}.`);
      setOauthBusyId(null);
    }
  };

  const handleGoogle = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      try {
        await ensureFullUserRecords(cred.user, publicProfile);
      } catch {
        // Profile sync retries automatically on /profile
      }
      onSuccess(cred.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in was cancelled.');
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (mode === 'signup') {
        const cleanName = displayName.trim().slice(0, 80);
        if (!cleanName) {
          setError('Enter your artist or display name.');
          setBusy(false);
          return;
        }
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(cred.user, { displayName: cleanName });
        await sendEmailVerification(cred.user).catch(() => {});
        setNotice(
          'Account created! Check your email inbox and click the verification link, then sign in to save your full profile.',
        );
        onSuccess(cred.user);
      } else {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        try {
          await ensureFullUserRecords(cred.user, publicProfile);
        } catch {
          // Profile sync retries automatically on /profile
        }
        onSuccess(cred.user);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      if (msg.includes('email-already-in-use')) {
        setError('That email is already registered. Switch to Log In below.');
      } else if (msg.includes('invalid-credential') || msg.includes('wrong-password')) {
        setError('Incorrect email or password.');
      } else if (msg.includes('weak-password')) {
        setError('Choose a stronger password (at least 6 characters).');
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[#054a25] bg-[radial-gradient(ellipse_90%_680px_at_50%_0%,rgba(31,179,90,0.55)_0%,transparent_70%),radial-gradient(ellipse_65%_860px_at_100%_55%,rgba(31,179,90,0.25)_0%,transparent_70%),linear-gradient(180deg,#0a6a34_0%,#054a25_44%,#032a15_100%)] text-[#f4fff8]">
      <header className="flex h-16 shrink-0 items-center justify-between px-6">
        <PwxLogo className="h-7" />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in screen"
          className="grid h-10 w-10 place-items-center rounded-lg border border-white/15 bg-[#021c0d]/70 text-[#b5dcc3] transition-colors hover:border-[#d6ff4d] hover:text-white"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </header>

      <main className="flex flex-1 items-center justify-center px-5 pb-14">
        <div className="w-full max-w-[400px] rounded-2xl border border-white/12 bg-[#021c0d]/78 p-8 text-center shadow-2xl backdrop-blur-md">
          <h1 className="text-[36px] font-extrabold tracking-tight text-white">
            {mode === 'signup' ? 'Sign Up' : 'Log In'}
          </h1>

          <p className="mt-2.5 text-sm text-[#b5dcc3]">
            {mode === 'signup' ? 'Already a member? ' : 'New to PWX Records? '}
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'signup' ? 'login' : 'signup');
                setError('');
                setNotice('');
              }}
              className="font-bold text-[#d6ff4d] hover:underline"
            >
              {mode === 'signup' ? 'Log In' : 'Sign Up'}
            </button>
          </p>

          {error && (
            <p className="mt-4 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3.5 py-2.5 text-left text-xs text-rose-100">
              {error}
            </p>
          )}
          {notice && (
            <p className="mt-4 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-2.5 text-left text-xs text-emerald-100">
              {notice}
            </p>
          )}

          {!showEmailForm ? (
            <div className="mt-7 space-y-3">
              {/* Google Sign In / Sign Up Button */}
              <button
                type="button"
                onClick={() => void handleGoogle()}
                disabled={busy || oauthBusyId !== null}
                className="flex h-12 w-full items-center justify-center gap-3 rounded-lg border border-white/20 bg-white px-4 text-sm font-bold text-[#05260e] transition-colors hover:bg-[#d6ff4d] disabled:opacity-50"
              >
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                  />
                </svg>
                <span>{mode === 'signup' ? 'Sign up with Google' : 'Log in with Google'}</span>
              </button>

              {/* Admin-Enabled Third-Party Providers (only rendered when added & configured in Admin) */}
              {providers.map((provider) => (
                <button
                  key={provider.id}
                  type="button"
                  onClick={() => void handleThirdPartyOAuth(provider)}
                  disabled={busy || oauthBusyId !== null}
                  className="flex h-12 w-full items-center justify-center gap-2.5 rounded-lg border border-[#d6ff4d]/35 bg-[#0a6a34]/45 px-4 text-sm font-bold text-white transition-colors hover:border-[#d6ff4d] hover:bg-[#0a6a34]/75 disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4 text-[#d6ff4d]" aria-hidden="true" />
                  <span>
                    {oauthBusyId === provider.id
                      ? `Connecting ${provider.label}...`
                      : `${mode === 'signup' ? 'Sign up' : 'Log in'} with ${provider.label}`}
                  </span>
                </button>
              ))}

              <div className="flex items-center gap-3 py-1 text-xs text-[#8fc4a2]">
                <span className="h-px flex-1 bg-white/15" />
                <span>or</span>
                <span className="h-px flex-1 bg-white/15" />
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowEmailForm(true);
                  setError('');
                }}
                disabled={busy || oauthBusyId !== null}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-lg border border-white/25 bg-black/30 px-4 text-sm font-bold text-white transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d] disabled:opacity-50"
              >
                <Mail className="h-4 w-4" aria-hidden="true" />
                <span>{mode === 'signup' ? 'Sign up with email' : 'Log in with email'}</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleEmailSubmit} className="mt-6 space-y-3.5 text-left">
              {mode === 'signup' && (
                <label className="block">
                  <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">
                    Display / Artist name
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="PowerX Records"
                    className="h-11 w-full rounded-lg border border-white/20 bg-black/35 px-3.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                  />
                </label>
              )}

              <label className="block">
                <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">Email</span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="h-11 w-full rounded-lg border border-white/20 bg-black/35 px-3.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">Password</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="h-11 w-full rounded-lg border border-white/20 bg-black/35 px-3.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <button
                type="submit"
                disabled={busy}
                className="h-11 w-full rounded-lg bg-[#d6ff4d] text-sm font-extrabold text-[#05260e] transition-colors hover:bg-white disabled:opacity-50"
              >
                {busy
                  ? 'Please wait...'
                  : mode === 'signup'
                    ? 'Create account'
                    : 'Log In'}
              </button>

              <button
                type="button"
                onClick={() => setShowEmailForm(false)}
                className="inline-flex w-full items-center justify-center gap-1.5 pt-1 text-xs font-bold text-[#8fc4a2] hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back to sign-in options</span>
              </button>
            </form>
          )}

          {mode === 'signup' && (
            <div className="mt-6 text-left">
              <label className="flex cursor-pointer items-center justify-center gap-2 text-xs text-[#b5dcc3]">
                <input
                  type="checkbox"
                  checked={publicProfile}
                  onChange={(e) => setPublicProfile(e.target.checked)}
                  className="h-4 w-4 accent-[#d6ff4d]"
                />
                <span>Sign up to this site with a public profile.</span>
                <button
                  type="button"
                  onClick={() => setShowReadMore((v) => !v)}
                  className="font-bold text-[#d6ff4d] underline underline-offset-2"
                >
                  Read more
                </button>
              </label>
              {showReadMore && (
                <p className="mt-2.5 rounded-lg border border-white/10 bg-black/30 p-3 text-[11px] leading-relaxed text-[#8fc4a2]">
                  Your member profile shows your display name, bio, banner, avatar, and social
                  links. Your email, legal name, birthdate, and payout details are always kept
                  private.
                </p>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
