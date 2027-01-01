import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  Lock,
  LogOut,
  MailCheck,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import {
  auth,
  db,
  FIREBASE_DATABASE_ID,
  FIREBASE_PROJECT_ID,
  googleProvider,
  isAdminEmail,
} from '../../firebase';
import { handleFirestoreError, OperationType } from '../../lib/firestoreErrors';
import { deleteR2MediaRef, isPwxR2Ref } from '../../lib/firestoreMedia';
import type {
  ArtistRelease,
  PayoutRequest,
  PayoutStatus,
  ReleaseStatus,
  WorkerStatus,
} from '../../types';
import ErrorBoundary from '../ErrorBoundary';
import PwxLogo from '../PwxLogo';
import {
  formatDateTime,
  formatGbp,
  getLockedCLine,
  getLockedPLine,
  isValidHttpsUrl,
  LOCKED_LABEL,
  PAYOUT_METHOD_LABELS,
  PAYOUT_STATUS_META,
  RELEASE_STATUS_META,
} from './constants';
import AdminProvidersPanel from './AdminProvidersPanel';
import AdminR2StoragePanel from './AdminR2StoragePanel';
import AdminUsersPanel from './AdminUsersPanel';
import { ResolvedAudio, ResolvedImage } from './MediaElements';
import SubmitReleaseForm from './SubmitReleaseForm';

interface AdminConsoleProps {
  onBackHome: () => void;
  onOpenArtistDashboard: () => void;
}

function isExactAdminEmail(user: User | null): boolean {
  return Boolean(user?.email && isAdminEmail(user.email));
}

function isVerifiedAdmin(user: User | null): boolean {
  return Boolean(user && user.emailVerified && isExactAdminEmail(user));
}

function StatusBadge({
  label,
  colorClass,
  dotClass,
}: {
  label: string;
  colorClass: string;
  dotClass: string;
}) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold ${colorClass}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

function AdminConsoleContent({ onBackHome, onOpenArtistDashboard }: AdminConsoleProps) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [verifyNotice, setVerifyNotice] = useState('');

  const [allReleases, setAllReleases] = useState<ArtistRelease[]>([]);
  const [allPayouts, setAllPayouts] = useState<PayoutRequest[]>([]);
  const [workerStatus, setWorkerStatus] = useState<WorkerStatus | null>(null);

  const [adminEditId, setAdminEditId] = useState<string | null>(null);
  const [adminStatus, setAdminStatus] = useState<ReleaseStatus>('submitted');
  const [adminUpc, setAdminUpc] = useState('');
  const [adminIsrc, setAdminIsrc] = useState('');
  const [adminStreams, setAdminStreams] = useState('0');
  const [adminEarnings, setAdminEarnings] = useState('0');
  const [adminSpotify, setAdminSpotify] = useState('');
  const [adminApple, setAdminApple] = useState('');
  const [adminNote, setAdminNote] = useState('');
  const [adminNotice, setAdminNotice] = useState('');
  const [adminError, setAdminError] = useState('');
  const [downloadingFile, setDownloadingFile] = useState<string | null>(null);
  const [showPreviewBuilder, setShowPreviewBuilder] = useState(false);
  const [rulesTab, setRulesTab] = useState<'firestore' | 'storage'>('firestore');
  const [rulesData, setRulesData] = useState<{
    admins: string[];
    firestoreRules: string;
    storageRules: string;
  } | null>(null);
  const [rulesMsg, setRulesMsg] = useState('');
  const [confirmDeleteR2Id, setConfirmDeleteR2Id] = useState<string | null>(null);
  const [deletingR2Id, setDeletingR2Id] = useState<string | null>(null);

  const isAdmin = isVerifiedAdmin(user);
  const isUnverifiedAdminEmail = Boolean(user && isExactAdminEmail(user) && !user.emailVerified);
  const isUnauthorizedUser = Boolean(user && !isExactAdminEmail(user));

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!authReady || !user || !isAdmin) {
      setAllReleases([]);
      setAllPayouts([]);
      setWorkerStatus(null);
      return;
    }

    const unsubWorker = onSnapshot(
      doc(db, 'workerStatus', 'main'),
      (snap) => {
        setWorkerStatus(snap.exists() ? (snap.data() as WorkerStatus) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'workerStatus/main'),
    );

    const unsubAllRel = onSnapshot(
      query(collection(db, 'releases'), limit(100)),
      (snap) => {
        const rank: Record<ReleaseStatus, number> = {
          pending_review: 0,
          approved_push: 1,
          failed: 2,
          pushing: 3,
          takedown_requested: 4,
          submitted: 5,
          in_review: 6,
          live: 7,
          rejected: 8,
          taken_down: 9,
        };
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ArtistRelease, 'id'>) }))
          .sort((a, b) => {
            const diff = (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
            if (diff !== 0) return diff;
            return (b.releaseDate || '').localeCompare(a.releaseDate || '');
          });
        setAllReleases(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'releases'),
    );

    const unsubAllPay = onSnapshot(
      query(collection(db, 'payouts'), limit(100)),
      (snap) => {
        setAllPayouts(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PayoutRequest, 'id'>) })),
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'payouts'),
    );

    return () => {
      unsubWorker();
      unsubAllRel();
      unsubAllPay();
    };
  }, [authReady, user, isAdmin]);

  const pendingReviewReleases = useMemo(
    () => allReleases.filter((r) => r.status === 'pending_review'),
    [allReleases],
  );

  const handleEmailSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      const cleanEmail = emailInput.trim().toLowerCase();
      if (!isAdminEmail(cleanEmail)) {
        setAuthError('Access denied. This portal is strictly restricted to authorized PWX admins.');
        return;
      }
      await signInWithEmailAndPassword(auth, cleanEmail, passwordInput);
      setPasswordInput('');
    } catch {
      setAuthError('Invalid admin credentials or account not enabled.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError('');
    setAuthBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch {
      setAuthError('Google sign-in was cancelled or failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSendVerification = async () => {
    if (!user) return;
    setVerifyNotice('');
    setAuthError('');
    try {
      await sendEmailVerification(user);
      setVerifyNotice('Verification email sent. Check your inbox, click the link, then refresh.');
    } catch {
      setAuthError('Could not send verification email right now. Try again shortly.');
    }
  };

  const handleRefreshVerification = async () => {
    if (!user) return;
    setVerifyNotice('');
    setAuthError('');
    try {
      await user.reload();
      await user.getIdToken(true);
      setUser(auth.currentUser);
      if (!auth.currentUser?.emailVerified) {
        setAuthError('Email is still unverified. Click the link in your inbox first.');
      }
    } catch {
      setAuthError('Could not refresh session. Please sign in again.');
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setAdminEditId(null);
    setAdminNotice('');
    setAdminError('');
    setAuthError('');
    setVerifyNotice('');
  };

  const handleLoadRules = async () => {
    if (!user) return;
    setRulesMsg('');
    try {
      const token = await user.getIdToken();
      const resp = await fetch('/api/admin/rules', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) {
        setRulesMsg('Could not load rules — confirm your admin email is verified.');
        return;
      }
      const data = (await resp.json()) as {
        admins: string[];
        firestoreRules: string;
        storageRules: string;
      };
      setRulesData(data);
    } catch {
      setRulesMsg('Failed to fetch Firebase rules.');
    }
  };

  const handleCopyRules = async () => {
    if (!rulesData) return;
    const text = rulesTab === 'firestore' ? rulesData.firestoreRules : rulesData.storageRules;
    try {
      await navigator.clipboard.writeText(text);
      setRulesMsg(`Copied ${rulesTab}.rules to clipboard.`);
    } catch {
      setRulesMsg('Select and copy the rules text manually below.');
    }
  };

  const getReleaseR2Refs = (release: ArtistRelease): string[] => {
    const refs = new Set<string>();
    if (isPwxR2Ref(release.audioUrl)) refs.add(release.audioUrl.trim());
    if (isPwxR2Ref(release.artworkUrl)) refs.add(release.artworkUrl.trim());
    if (Array.isArray(release.trackDetails)) {
      for (const tr of release.trackDetails) {
        if (tr.audioUrl && isPwxR2Ref(tr.audioUrl)) refs.add(tr.audioUrl.trim());
      }
    }
    return Array.from(refs);
  };

  const handleFreeR2Space = async (release: ArtistRelease) => {
    const refs = getReleaseR2Refs(release);
    if (refs.length === 0) return;
    setDeletingR2Id(release.id);
    setAdminNotice('');
    setAdminError('');
    try {
      for (const ref of refs) {
        await deleteR2MediaRef(ref);
      }
      const noteSuffix = ' [R2 files cleared after delivery]';
      const nextNote = release.workerNote.includes('[R2 files cleared')
        ? release.workerNote
        : `${release.workerNote}${noteSuffix}`.trim().slice(0, 500);
      await updateDoc(doc(db, 'releases', release.id), {
        workerNote: nextNote,
        updatedAt: serverTimestamp(),
      });
      setAdminNote(nextNote);
      setConfirmDeleteR2Id(null);
      setAdminNotice(`Removed ${refs.length} stored file(s) from Cloudflare R2 for "${release.title}".`);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Could not delete Cloudflare R2 files.');
    } finally {
      setDeletingR2Id(null);
    }
  };

  const handleDownloadWorkerFile = async (filename: string) => {
    if (!user || !isAdmin) return;
    setAdminError('');
    setDownloadingFile(filename);
    try {
      const idToken = await user.getIdToken(true);
      const resp = await fetch(`/api/worker-file/${encodeURIComponent(filename)}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!resp.ok) {
        throw new Error(`Download rejected (${resp.status})`);
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Could not download worker file.');
    } finally {
      setDownloadingFile(null);
    }
  };

  const handleApproveRelease = async (release: ArtistRelease) => {
    setAdminNotice('');
    setAdminError('');
    try {
      const lockedPLine = getLockedPLine(release.releaseDate);
      const lockedCLine = getLockedCLine(release.releaseDate);
      await updateDoc(doc(db, 'releases', release.id), {
        status: 'approved_push',
        label: LOCKED_LABEL,
        pLine: lockedPLine,
        cLine: lockedCLine,
        copyrightLine: lockedCLine,
        language: release.language || 'English',
        songwriterCredits: release.songwriterCredits || release.artistName,
        youtubeContentId: Boolean(release.youtubeContentId),
        complianceAccepted: true,
        workerNote: 'Approved by admin — queued for automated delivery.',
        updatedAt: serverTimestamp(),
      });
      setAdminNotice(`Approved "${release.title}" — queued for automated store delivery.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `releases/${release.id}`);
    }
  };

  const handleRejectRelease = async (release: ArtistRelease) => {
    setAdminNotice('');
    setAdminError('');
    try {
      await updateDoc(doc(db, 'releases', release.id), {
        status: 'rejected',
        workerNote: 'Rejected during label review. Check audio/artwork compliance and resubmit.',
        updatedAt: serverTimestamp(),
      });
      setAdminNotice(`Rejected "${release.title}".`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `releases/${release.id}`);
    }
  };

  const openAdminEditor = (release: ArtistRelease) => {
    setAdminEditId(release.id);
    setAdminStatus(release.status);
    setAdminUpc(release.upc);
    setAdminIsrc(release.isrc);
    setAdminStreams(String(release.streams || 0));
    setAdminEarnings(String(release.earningsGbp || 0));
    setAdminSpotify(release.spotifyUrl);
    setAdminApple(release.appleMusicUrl);
    setAdminNote(release.workerNote);
    setAdminNotice('');
  };

  const handleSaveAdminRelease = async (release: ArtistRelease) => {
    setAdminNotice('');
    try {
      const cleanSpotify = adminSpotify.trim().slice(0, 300);
      const cleanApple = adminApple.trim().slice(0, 300);
      const lockedPLine = getLockedPLine(release.releaseDate);
      const lockedCLine = getLockedCLine(release.releaseDate);
      await updateDoc(doc(db, 'releases', release.id), {
        status: adminStatus,
        label: LOCKED_LABEL,
        pLine: lockedPLine,
        cLine: lockedCLine,
        copyrightLine: lockedCLine,
        language: release.language || 'English',
        songwriterCredits: release.songwriterCredits || release.artistName,
        youtubeContentId: Boolean(release.youtubeContentId),
        complianceAccepted: true,
        upc: adminUpc.trim().slice(0, 32),
        isrc: adminIsrc.trim().slice(0, 32),
        streams: Math.max(0, Math.floor(Number(adminStreams) || 0)),
        earningsGbp: Math.max(0, Number(Number(adminEarnings || 0).toFixed(2))),
        spotifyUrl: cleanSpotify && isValidHttpsUrl(cleanSpotify) ? cleanSpotify : '',
        appleMusicUrl: cleanApple && isValidHttpsUrl(cleanApple) ? cleanApple : '',
        workerNote: adminNote.trim().slice(0, 500),
        updatedAt: serverTimestamp(),
      });
      setAdminEditId(null);
      setAdminNotice('Release updated and synced to the artist catalog.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `releases/${release.id}`);
    }
  };

  const handleAdminPayoutStatus = async (payoutId: string, nextStatus: PayoutStatus) => {
    try {
      await updateDoc(doc(db, 'payouts', payoutId), {
        status: nextStatus,
        adminNote: `Updated to ${nextStatus} by admin.`,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `payouts/${payoutId}`);
    }
  };

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-sm text-[#b5dcc3]">
        Checking admin authorization...
      </div>
    );
  }

  // Dedicated locked admin login screen (no signup allowed)
  if (!user) {
    return (
      <div className="min-h-screen bg-[#02140a] text-[#f4fff8]">
        <header className="border-b border-white/10 bg-[#021c0d]/85 backdrop-blur-lg">
          <div className="mx-auto flex h-16 w-[min(1100px,calc(100%-32px))] items-center justify-between gap-4">
            <PwxLogo className="h-7" />
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-bold text-[#b5dcc3] hover:border-[#d6ff4d] hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Public Site</span>
            </button>
          </div>
        </header>

        <main className="mx-auto flex min-h-[calc(100vh-4rem)] w-[min(460px,calc(100%-32px))] items-center py-12">
          <div className="w-full rounded-2xl border border-white/15 bg-[#021c0d]/90 p-7 shadow-2xl md:p-8">
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-[#d6ff4d]">
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>Restricted Admin Portal</span>
            </div>
            <h1 className="mt-2.5 text-2xl font-extrabold text-white">PWX Label Admin Sign In</h1>
            <p className="mt-1.5 text-xs leading-relaxed text-[#b5dcc3]">
              Authorized access only. Sign in with the verified admin account to manage approvals,
              catalog updates, and payouts.
            </p>

            {authError && (
              <p className="mt-4 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200">
                {authError}
              </p>
            )}

            <form onSubmit={handleEmailSignIn} className="mt-6 space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">Admin Email</span>
                <input
                  type="email"
                  required
                  autoComplete="username"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="cms@records.pwxglobal.co.uk"
                  className="w-full rounded-lg border border-white/15 bg-black/35 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">Password</span>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full rounded-lg border border-white/15 bg-black/35 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <button
                type="submit"
                disabled={authBusy}
                className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#d6ff4d] px-5 py-2.5 text-sm font-extrabold text-[#05260e] transition-colors hover:bg-white disabled:opacity-50"
              >
                {authBusy ? 'Signing in...' : 'Sign In to Admin Portal'}
              </button>
            </form>

            <div className="my-5 flex items-center gap-3 text-[11px] uppercase tracking-wider text-[#8fc4a2]">
              <span className="h-px flex-1 bg-white/10" />
              <span>or</span>
              <span className="h-px flex-1 bg-white/10" />
            </div>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={authBusy}
              className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-white/20 bg-black/30 px-5 py-2.5 text-xs font-bold text-white transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d] disabled:opacity-50"
            >
              Continue with Google Workspace
            </button>
          </div>
        </main>
      </div>
    );
  }

  // Signed in with any account other than cms@records.pwxglobal.co.uk
  if (isUnauthorizedUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#02140a] p-6 text-[#f4fff8]">
        <div className="w-full max-w-md rounded-2xl border border-rose-400/40 bg-[#021c0d]/95 p-8 text-center shadow-2xl">
          <ShieldAlert className="mx-auto h-10 w-10 text-rose-400" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-extrabold text-white">Access Denied</h1>
          <p className="mt-2 text-xs leading-relaxed text-[#b5dcc3]">
            Your signed-in account does not have admin privileges. This portal is strictly locked
            to the authorized label administrator.
          </p>
          <div className="mt-6 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[42px] rounded-xl bg-[#d6ff4d] px-4 py-2 text-xs font-extrabold text-[#05260e] hover:bg-white"
            >
              Sign Out &amp; Switch Account
            </button>
            <button
              type="button"
              onClick={onOpenArtistDashboard}
              className="min-h-[42px] rounded-xl border border-white/20 px-4 py-2 text-xs font-bold text-white hover:border-[#d6ff4d]"
            >
              Go to Artist Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Signed in as cms@records.pwxglobal.co.uk but email is not yet verified
  if (isUnverifiedAdminEmail) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#02140a] p-6 text-[#f4fff8]">
        <div className="w-full max-w-md rounded-2xl border border-amber-300/40 bg-[#021c0d]/95 p-8 text-center shadow-2xl">
          <MailCheck className="mx-auto h-10 w-10 text-amber-300" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-extrabold text-white">Email Verification Required</h1>
          <p className="mt-2 text-xs leading-relaxed text-[#b5dcc3]">
            Verify <strong className="text-white">{user.email}</strong> to unlock the PWX Admin
            Portal. Database rules block admin access until your email is confirmed.
          </p>
          {verifyNotice && (
            <p className="mt-4 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200">
              {verifyNotice}
            </p>
          )}
          {authError && (
            <p className="mt-4 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              {authError}
            </p>
          )}
          <div className="mt-6 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={handleSendVerification}
              className="min-h-[42px] rounded-xl bg-[#d6ff4d] px-4 py-2 text-xs font-extrabold text-[#05260e] hover:bg-white"
            >
              Send Verification Email
            </button>
            <button
              type="button"
              onClick={handleRefreshVerification}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-white/20 px-4 py-2 text-xs font-bold text-white hover:border-[#d6ff4d]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>I&apos;ve Verified — Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[38px] text-xs font-bold text-[#8fc4a2] hover:text-white"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Verified Admin Console
  if (showPreviewBuilder && user) {
    return (
      <SubmitReleaseForm
        userId={user.uid}
        defaultArtistName="PWX Preview Artist"
        editingRelease={null}
        isAdminPreview
        onCancelEdit={() => setShowPreviewBuilder(false)}
        onSubmitted={() => setShowPreviewBuilder(false)}
      />
    );
  }

  return (
    <div className="min-h-screen text-[#f4fff8]">
      <header className="sticky top-0 z-30 border-b border-white/12 bg-[#021c0d]/90 backdrop-blur-lg">
        <div className="mx-auto flex h-16 w-[min(1280px,calc(100%-32px))] items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <PwxLogo className="h-7" />
            <span className="hidden items-center gap-1.5 border-l border-white/15 pl-4 text-xs font-bold uppercase tracking-wider text-[#d6ff4d] sm:inline-flex">
              <Cpu className="h-4 w-4" aria-hidden="true" />
              <span>Admin Console</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden text-xs text-[#8fc4a2] lg:inline">{user.email}</span>
            <button
              type="button"
              onClick={() => setShowPreviewBuilder(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#d6ff4d] px-3 py-1.5 text-xs font-extrabold text-[#05260e] hover:bg-white"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Preview Release Builder</span>
            </button>
            <button
              type="button"
              onClick={onOpenArtistDashboard}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
            >
              <span>Artist CMS</span>
            </button>
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-bold text-[#b5dcc3] hover:border-[#d6ff4d] hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Site</span>
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-bold text-[#b5dcc3] hover:border-rose-400 hover:text-rose-200"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-[min(1280px,calc(100%-32px))] space-y-6 py-7">
        {/* Background Worker Panel */}
        <div className="rounded-2xl border border-[#d6ff4d]/35 bg-[#021c0d]/85 p-6">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#d6ff4d]">
              Protected Owner Console
            </p>
            <h1 className="mt-1 text-xl font-extrabold text-white">
              Background Distribution Worker
            </h1>
            <p className="mt-1 text-xs text-[#b5dcc3]">
              Worker Status:{' '}
              <strong
                className={
                  workerStatus?.state === 'session_expired' ? 'text-rose-300' : 'text-white'
                }
              >
                {workerStatus ? workerStatus.state.toUpperCase() : 'OFFLINE'}
              </strong>{' '}
              {workerStatus
                ? `· ${workerStatus.lastMessage} (${formatDateTime(workerStatus.updatedAt)})`
                : '· Waiting for first outbound heartbeat from your PC.'}
            </p>
          </div>

          {workerStatus?.state === 'session_expired' && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-400/50 bg-rose-500/15 px-4 py-3 text-xs text-rose-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>Distribution session expired.</strong> Run{' '}
                <code className="font-mono-tabular rounded bg-black/40 px-1.5 py-0.5">
                  npm run login
                </code>{' '}
                on your PC to refresh <code className="font-mono-tabular">auth.json</code>.
              </span>
            </div>
          )}

          {adminError && (
            <p className="mt-4 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3.5 py-2 text-xs text-rose-200">
              {adminError}
            </p>
          )}

          <div className="mt-4 grid gap-3 rounded-xl border border-white/12 bg-black/25 p-4 text-xs text-[#b5dcc3] sm:grid-cols-2">
            <div>
              <span className="text-[#8fc4a2]">FIREBASE_PROJECT_ID:</span>{' '}
              <span className="font-mono-tabular text-white">{FIREBASE_PROJECT_ID}</span>
            </div>
            <div className="truncate">
              <span className="text-[#8fc4a2]">FIREBASE_DATABASE_ID:</span>{' '}
              <span className="font-mono-tabular text-white">{FIREBASE_DATABASE_ID}</span>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {['pwx-holatune-worker.mjs', 'package.json', '.env.example', 'README.md'].map(
              (file) => (
                <button
                  key={file}
                  type="button"
                  disabled={downloadingFile === file}
                  onClick={() => void handleDownloadWorkerFile(file)}
                  className="inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-lg border border-white/20 bg-black/30 px-3.5 py-1.5 text-xs font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d] disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{downloadingFile === file ? 'Downloading...' : file}</span>
                </button>
              ),
            )}
          </div>
        </div>

        {adminNotice && (
          <p className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-4 py-2.5 text-xs text-emerald-200">
            {adminNotice}
          </p>
        )}

        {/* 1-Click Admin Review Queue */}
        <div className="rounded-2xl border border-amber-300/35 bg-[#021c0d]/85 p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                1-Click Review Queue
              </p>
              <h2 className="text-lg font-extrabold text-white">
                Awaiting Approval ({pendingReviewReleases.length})
              </h2>
            </div>
            <p className="text-[11px] text-[#8fc4a2]">
              Listen, verify artwork &amp; approve — your PC worker uploads automatically.
            </p>
          </div>

          {pendingReviewReleases.length === 0 ? (
            <p className="text-xs text-[#8fc4a2]">All caught up — no releases waiting for review.</p>
          ) : (
            <div className="space-y-4">
              {pendingReviewReleases.map((r) => (
                <div key={r.id} className="rounded-xl border border-white/12 bg-black/30 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-4">
                      <ResolvedImage
                        src={r.artworkUrl}
                        alt={`${r.title} artwork`}
                        className="h-16 w-16 shrink-0 rounded-lg object-cover"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-base font-bold text-white">{r.title}</p>
                        <p className="text-xs text-[#b5dcc3]">
                          {r.artistName} · {r.releaseType} · {r.genre}
                          {r.secondaryGenre ? ` / ${r.secondaryGenre}` : ''} ·{' '}
                          <span className="font-mono-tabular">{r.releaseDate}</span>
                        </p>
                        <p className="font-mono-tabular mt-1 text-[11px] text-[#8fc4a2]">
                          {r.pLine || getLockedPLine(r.releaseDate)} · Writers:{' '}
                          {r.songwriterCredits || '—'}
                          {r.youtubeContentId ? ' · Content ID requested' : ''}
                          {Array.isArray(r.platforms) ? ` · ${r.platforms.length} platforms` : ''}
                          {Array.isArray(r.trackDetails) && r.trackDetails[0]?.tiktokStartEnabled
                            ? ` · TikTok start ${r.trackDetails[0].tiktokStartSeconds}s`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleApproveRelease(r)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#d6ff4d] px-4 py-1.5 text-xs font-extrabold text-[#05260e] hover:bg-white"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Approve &amp; Auto-Submit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRejectRelease(r)}
                        className="inline-flex min-h-[38px] items-center rounded-lg border border-rose-400/45 px-3.5 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/20"
                      >
                        Reject
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 border-t border-white/10 pt-3">
                    <ResolvedAudio src={r.audioUrl} className="h-9 w-full" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* All Releases Queue */}
        <div className="rounded-2xl border border-white/15 bg-[#021c0d]/80 p-6">
          <h2 className="mb-4 text-lg font-extrabold text-white">
            All Releases ({allReleases.length})
          </h2>
          {allReleases.length === 0 ? (
            <p className="text-xs text-[#8fc4a2]">No artist releases in the queue yet.</p>
          ) : (
            <div className="space-y-3">
              {allReleases.map((r) => {
                const meta = RELEASE_STATUS_META[r.status];
                const isEditing = adminEditId === r.id;
                return (
                  <div key={r.id} className="rounded-xl border border-white/12 bg-black/25 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-white">
                          {r.title}{' '}
                          <span className="font-normal text-[#8fc4a2]">by {r.artistName}</span>
                        </p>
                        <p className="font-mono-tabular mt-0.5 text-[11px] text-[#8fc4a2]">
                          {r.releaseType} · {r.releaseDate} · {r.streams.toLocaleString('en-GB')}{' '}
                          streams · {formatGbp(r.earningsGbp)} ·{' '}
                          {r.pLine || getLockedPLine(r.releaseDate)}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <StatusBadge {...meta} />
                        <button
                          type="button"
                          onClick={() => (isEditing ? setAdminEditId(null) : openAdminEditor(r))}
                          className="min-h-[32px] rounded-md border border-white/20 px-3 py-1 text-xs font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
                        >
                          {isEditing ? 'Close' : 'Manage'}
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <div className="mt-4 grid gap-3 border-t border-white/10 pt-4 sm:grid-cols-2 lg:grid-cols-3">
                        <label className="block">
                          <span className="mb-1 block text-[11px] text-[#8fc4a2]">Status</span>
                          <select
                            value={adminStatus}
                            onChange={(e) => setAdminStatus(e.target.value as ReleaseStatus)}
                            className="w-full rounded-lg border border-white/15 bg-[#042312] px-3 py-2 text-xs text-white"
                          >
                            {(Object.keys(RELEASE_STATUS_META) as ReleaseStatus[]).map((st) => (
                              <option key={st} value={st}>
                                {RELEASE_STATUS_META[st].label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[11px] text-[#8fc4a2]">UPC</span>
                          <input
                            type="text"
                            value={adminUpc}
                            onChange={(e) => setAdminUpc(e.target.value)}
                            className="font-mono-tabular w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-xs text-white"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[11px] text-[#8fc4a2]">ISRC</span>
                          <input
                            type="text"
                            value={adminIsrc}
                            onChange={(e) => setAdminIsrc(e.target.value)}
                            className="font-mono-tabular w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-xs text-white"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[11px] text-[#8fc4a2]">Streams</span>
                          <input
                            type="number"
                            min="0"
                            value={adminStreams}
                            onChange={(e) => setAdminStreams(e.target.value)}
                            className="font-mono-tabular w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-xs text-white"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[11px] text-[#8fc4a2]">
                            Earnings (GBP)
                          </span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={adminEarnings}
                            onChange={(e) => setAdminEarnings(e.target.value)}
                            className="font-mono-tabular w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-xs text-white"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[11px] text-[#8fc4a2]">Spotify URL</span>
                          <input
                            type="url"
                            value={adminSpotify}
                            onChange={(e) => setAdminSpotify(e.target.value)}
                            className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-xs text-white"
                          />
                        </label>
                        <label className="block sm:col-span-2 lg:col-span-3">
                          <span className="mb-1 block text-[11px] text-[#8fc4a2]">
                            Apple Music URL
                          </span>
                          <input
                            type="url"
                            value={adminApple}
                            onChange={(e) => setAdminApple(e.target.value)}
                            className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-xs text-white"
                          />
                        </label>
                        <label className="block sm:col-span-2 lg:col-span-3">
                          <span className="mb-1 block text-[11px] text-[#8fc4a2]">
                            Worker / Review Note
                          </span>
                          <input
                            type="text"
                            maxLength={500}
                            value={adminNote}
                            onChange={(e) => setAdminNote(e.target.value)}
                            className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-xs text-white"
                          />
                        </label>
                        <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-3">
                          <button
                            type="button"
                            onClick={() => void handleSaveAdminRelease(r)}
                            className="min-h-[36px] rounded-lg bg-[#d6ff4d] px-4 py-1.5 text-xs font-extrabold text-[#05260e] hover:bg-white"
                          >
                            Save Updates
                          </button>

                          {getReleaseR2Refs(r).length > 0 &&
                            (confirmDeleteR2Id === r.id ? (
                              <>
                                <button
                                  type="button"
                                  disabled={deletingR2Id === r.id}
                                  onClick={() => void handleFreeR2Space(r)}
                                  className="min-h-[36px] rounded-lg bg-rose-500 px-3.5 py-1.5 text-xs font-extrabold text-white hover:bg-rose-400 disabled:opacity-60"
                                >
                                  {deletingR2Id === r.id
                                    ? 'Deleting...'
                                    : `Confirm Delete (${getReleaseR2Refs(r).length} file${getReleaseR2Refs(r).length === 1 ? '' : 's'})`}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteR2Id(null)}
                                  className="min-h-[36px] rounded-lg border border-white/20 px-3 py-1.5 text-xs font-bold text-[#b5dcc3] hover:text-white"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteR2Id(r.id)}
                                className="min-h-[36px] rounded-lg border border-rose-400/45 px-3.5 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/20"
                              >
                                Delete R2 Files (Free Space)
                              </button>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Payout Requests */}
        <div className="rounded-2xl border border-white/15 bg-[#021c0d]/80 p-6">
          <h2 className="mb-4 text-lg font-extrabold text-white">
            Artist Payout Requests ({allPayouts.length})
          </h2>
          {allPayouts.length === 0 ? (
            <p className="text-xs text-[#8fc4a2]">No payout requests yet.</p>
          ) : (
            <div className="space-y-3">
              {allPayouts.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/12 bg-black/25 p-4"
                >
                  <div>
                    <p className="text-xs font-bold text-white">
                      {p.artistName} ·{' '}
                      <span className="font-mono-tabular text-[#d6ff4d]">
                        {formatGbp(p.amountGbp)}
                      </span>{' '}
                      · {PAYOUT_METHOD_LABELS[p.method]}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#8fc4a2]">{p.destination}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge {...PAYOUT_STATUS_META[p.status]} />
                    <button
                      type="button"
                      onClick={() => void handleAdminPayoutStatus(p.id, 'approved')}
                      className="rounded-md border border-sky-400/40 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-500/20"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAdminPayoutStatus(p.id, 'paid')}
                      className="rounded-md border border-emerald-400/40 px-2.5 py-1 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/20"
                    >
                      Mark Paid
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAdminPayoutStatus(p.id, 'rejected')}
                      className="rounded-md border border-rose-400/40 px-2.5 py-1 text-[11px] font-bold text-rose-200 hover:bg-rose-500/20"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Cloudflare R2 External Storage (10 GB free) */}
        <AdminR2StoragePanel user={user} />

        {/* Dynamic OAuth Login Providers */}
        <AdminProvidersPanel user={user} />

        {/* Members stored in Firebase */}
        <AdminUsersPanel />

        {/* Firebase Rules & Full Admin Access Viewer */}
        <div className="rounded-2xl border border-[#d6ff4d]/30 bg-[#021c0d]/85 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-white">
                Firebase Rules &amp; Admin Access
              </h2>
              <p className="mt-1 text-xs text-[#b5dcc3]">
                Full admin access is enabled for{' '}
                <strong className="text-[#d6ff4d]">cms@records.pwxglobal.co.uk</strong> and{' '}
                <strong className="text-[#d6ff4d]">powerxeditsbusines@gmail.com</strong>.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleLoadRules()}
                className="h-9 rounded-lg bg-[#d6ff4d] px-4 text-xs font-extrabold text-[#05260e] hover:bg-white"
              >
                {rulesData ? 'Refresh Rules' : 'View Firebase Rules'}
              </button>
              {rulesData && (
                <button
                  type="button"
                  onClick={() => void handleCopyRules()}
                  className="h-9 rounded-lg border border-white/20 px-3.5 text-xs font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
                >
                  Copy {rulesTab}.rules
                </button>
              )}
            </div>
          </div>

          {rulesMsg && <p className="mt-3 text-xs text-[#d6ff4d]">{rulesMsg}</p>}

          {rulesData && (
            <div className="mt-4">
              <div className="mb-2.5 flex gap-2">
                <button
                  type="button"
                  onClick={() => setRulesTab('firestore')}
                  className={`h-8 rounded-lg border px-3 text-xs font-bold ${
                    rulesTab === 'firestore'
                      ? 'border-[#d6ff4d] bg-[#d6ff4d]/15 text-[#d6ff4d]'
                      : 'border-white/15 bg-black/25 text-[#b5dcc3]'
                  }`}
                >
                  firestore.rules
                </button>
                <button
                  type="button"
                  onClick={() => setRulesTab('storage')}
                  className={`h-8 rounded-lg border px-3 text-xs font-bold ${
                    rulesTab === 'storage'
                      ? 'border-[#d6ff4d] bg-[#d6ff4d]/15 text-[#d6ff4d]'
                      : 'border-white/15 bg-black/25 text-[#b5dcc3]'
                  }`}
                >
                  storage.rules
                </button>
              </div>
              <pre className="max-h-96 overflow-auto rounded-xl border border-white/12 bg-black/50 p-4 font-mono text-[11px] leading-relaxed text-[#b5dcc3]">
                {rulesTab === 'firestore' ? rulesData.firestoreRules : rulesData.storageRules}
              </pre>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

export default function AdminConsole(props: AdminConsoleProps) {
  return (
    <ErrorBoundary>
      <AdminConsoleContent {...props} />
    </ErrorBoundary>
  );
}
