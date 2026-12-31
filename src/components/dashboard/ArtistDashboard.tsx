import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import type { User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Cpu,
  Disc3,
  Download,
  ExternalLink,
  Eye,
  LayoutDashboard,
  Lock,
  LogOut,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  User as UserIcon,
  Wallet,
  X,
} from 'lucide-react';
import {
  ADMIN_EMAIL,
  auth,
  db,
  FIREBASE_DATABASE_ID,
  FIREBASE_PROJECT_ID,
  googleProvider,
} from '../../firebase';
import { handleFirestoreError, OperationType } from '../../lib/firestoreErrors';
import type {
  ArtistRelease,
  PayoutMethod,
  PayoutRequest,
  PayoutStatus,
  ReleaseStatus,
  UserPrivateProfile,
  UserPublicProfile,
  WorkerStatus,
} from '../../types';
import ErrorBoundary from '../ErrorBoundary';
import PwxLogo from '../PwxLogo';
import { SPACEMEDIA_RULES_REFERENCE } from './compliance';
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
import SubmitReleaseForm from './SubmitReleaseForm';

type DashboardTab =
  | 'overview'
  | 'catalog'
  | 'submit'
  | 'royalties'
  | 'rules'
  | 'profile'
  | 'admin';

type CatalogFilter = 'all' | 'pending_push' | 'in_review' | 'live' | 'attention';

interface ArtistDashboardProps {
  onBackHome: () => void;
  cmsUrl: string;
}

const TAB_TITLES: Record<DashboardTab, string> = {
  overview: 'Overview',
  catalog: 'Catalog',
  submit: 'New Release',
  royalties: 'Royalties & Payouts',
  rules: 'SpaceMedia Rules',
  profile: 'Artist Profile',
  admin: 'Admin Console',
};

function isStrictOwnerAdmin(user: User | null): boolean {
  if (!user || !user.emailVerified || !user.email) return false;
  const usesGoogle = user.providerData.some((p) => p.providerId === 'google.com');
  return usesGoogle && user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
}

function StatusLabel({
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

function DashboardContent({ onBackHome, cmsUrl }: ArtistDashboardProps) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [tab, setTab] = useState<DashboardTab>('overview');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('all');
  const [inspectedRelease, setInspectedRelease] = useState<ArtistRelease | null>(null);

  const [releases, setReleases] = useState<ArtistRelease[]>([]);
  const [payouts, setPayouts] = useState<PayoutRequest[]>([]);
  const [allReleases, setAllReleases] = useState<ArtistRelease[]>([]);
  const [allPayouts, setAllPayouts] = useState<PayoutRequest[]>([]);
  const [workerStatus, setWorkerStatus] = useState<WorkerStatus | null>(null);
  const [editingRelease, setEditingRelease] = useState<ArtistRelease | null>(null);

  // Public profile state
  const [profileExists, setProfileExists] = useState(false);
  const [stageName, setStageName] = useState('');
  const [bio, setBio] = useState('');
  const [spotifyUrl, setSpotifyUrl] = useState('');
  const [appleMusicUrl, setAppleMusicUrl] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');

  // Private profile state (strictly isolated to owner & admin)
  const [privateExists, setPrivateExists] = useState(false);
  const [legalName, setLegalName] = useState('');
  const [spaceMediaEmail, setSpaceMediaEmail] = useState('');
  const [payoutMethod, setPayoutMethod] = useState<PayoutMethod>('bank_transfer');
  const [payoutDetails, setPayoutDetails] = useState('');
  const [profileNotice, setProfileNotice] = useState('');
  const [profileError, setProfileError] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Payout request state
  const [payoutAmount, setPayoutAmount] = useState('');
  const [reqMethod, setReqMethod] = useState<PayoutMethod>('bank_transfer');
  const [reqDestination, setReqDestination] = useState('');
  const [payoutNotice, setPayoutNotice] = useState('');
  const [payoutError, setPayoutError] = useState('');
  const [savingPayout, setSavingPayout] = useState(false);

  // Admin inline editor state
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
  const [downloadingFile, setDownloadingFile] = useState<string | null>(null);
  const [adminError, setAdminError] = useState('');

  const isAdmin = isStrictOwnerAdmin(user);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Guard: force non-admins out of admin tab if state ever shifts
  useEffect(() => {
    if (!isAdmin && tab === 'admin') {
      setTab('overview');
    }
  }, [isAdmin, tab]);

  const uid = user?.uid ?? null;

  // Load own artist profiles once signed in
  useEffect(() => {
    if (!authReady || !uid || !user) return;
    let active = true;

    getDoc(doc(db, 'users', uid))
      .then((snap) => {
        if (!active) return;
        if (snap.exists()) {
          const data = snap.data() as UserPublicProfile;
          setProfileExists(true);
          setStageName(data.stageName || user.displayName || 'Artist');
          setBio(data.bio || '');
          setSpotifyUrl(data.spotifyUrl || '');
          setAppleMusicUrl(data.appleMusicUrl || '');
          setYoutubeUrl(data.youtubeUrl || '');
        } else {
          setProfileExists(false);
          setStageName(user.displayName || user.email?.split('@')[0] || 'Artist');
        }
      })
      .catch((err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`));

    getDoc(doc(db, 'users', uid, 'private', 'info'))
      .then((snap) => {
        if (!active) return;
        if (snap.exists()) {
          const data = snap.data() as UserPrivateProfile;
          setPrivateExists(true);
          setLegalName(data.legalName || '');
          setSpaceMediaEmail(data.spaceMediaEmail || '');
          setPayoutMethod(data.payoutMethod || 'bank_transfer');
          setPayoutDetails(data.payoutDetails || '');
          setReqMethod(data.payoutMethod || 'bank_transfer');
          setReqDestination(data.payoutDetails || '');
        } else {
          setPrivateExists(false);
        }
      })
      .catch((err) => handleFirestoreError(err, OperationType.GET, `users/${uid}/private/info`));

    return () => {
      active = false;
    };
  }, [authReady, uid, user]);

  // Live listeners for own releases and own payouts
  useEffect(() => {
    if (!authReady || !uid) {
      setReleases([]);
      setPayouts([]);
      return;
    }

    const relQ = query(collection(db, 'releases'), where('ownerId', '==', uid), limit(50));
    const unsubRel = onSnapshot(
      relQ,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ArtistRelease, 'id'>) }))
          .sort((a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || ''));
        setReleases(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'releases'),
    );

    const payQ = query(collection(db, 'payouts'), where('ownerId', '==', uid), limit(50));
    const unsubPay = onSnapshot(
      payQ,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PayoutRequest, 'id'>),
        }));
        setPayouts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'payouts'),
    );

    return () => {
      unsubRel();
      unsubPay();
    };
  }, [authReady, uid]);

  // Strictly admin-only listeners (worker heartbeat, global release queue, payout requests)
  useEffect(() => {
    if (!authReady || !uid || !isAdmin) {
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
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ArtistRelease, 'id'>) }))
          .sort((a, b) => {
            if (a.status === 'pending_push' && b.status !== 'pending_push') return -1;
            if (b.status === 'pending_push' && a.status !== 'pending_push') return 1;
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
  }, [authReady, uid, isAdmin]);

  const stats = useMemo(() => {
    const pendingPush = releases.filter((r) => r.status === 'pending_push').length;
    const liveCount = releases.filter((r) => r.status === 'live').length;
    const inReviewCount = releases.filter(
      (r) => r.status === 'submitted' || r.status === 'in_review' || r.status === 'pushing',
    ).length;
    const totalStreams = releases.reduce((sum, r) => sum + (Number(r.streams) || 0), 0);
    const totalEarnings = releases.reduce((sum, r) => sum + (Number(r.earningsGbp) || 0), 0);
    const paidOrPending = payouts
      .filter((p) => p.status !== 'rejected')
      .reduce((sum, p) => sum + (Number(p.amountGbp) || 0), 0);
    const availableBalance = Math.max(0, totalEarnings - paidOrPending);
    return {
      totalReleases: releases.length,
      pendingPush,
      inReviewCount,
      liveCount,
      totalStreams,
      totalEarnings,
      availableBalance,
    };
  }, [releases, payouts]);

  const filteredReleases = useMemo(() => {
    const needle = catalogSearch.trim().toLowerCase();
    return releases.filter((r) => {
      if (catalogFilter === 'pending_push' && r.status !== 'pending_push') return false;
      if (
        catalogFilter === 'in_review' &&
        r.status !== 'submitted' &&
        r.status !== 'in_review' &&
        r.status !== 'pushing'
      ) {
        return false;
      }
      if (catalogFilter === 'live' && r.status !== 'live') return false;
      if (
        catalogFilter === 'attention' &&
        r.status !== 'failed' &&
        r.status !== 'takedown_requested'
      ) {
        return false;
      }
      if (!needle) return true;
      return (
        r.title.toLowerCase().includes(needle) ||
        r.artistName.toLowerCase().includes(needle) ||
        r.upc.toLowerCase().includes(needle) ||
        r.isrc.toLowerCase().includes(needle)
      );
    });
  }, [releases, catalogSearch, catalogFilter]);

  const handleSignIn = async () => {
    setAuthBusy(true);
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in cancelled.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setTab('overview');
    setInspectedRelease(null);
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
      setAdminError(
        err instanceof Error ? err.message : 'Could not download worker file.',
      );
    } finally {
      setDownloadingFile(null);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setProfileNotice('');
    setProfileError('');

    const cleanStage = stageName.trim().slice(0, 80);
    const cleanBio = bio.trim().slice(0, 500);
    const cleanSpotify = spotifyUrl.trim().slice(0, 300);
    const cleanApple = appleMusicUrl.trim().slice(0, 300);
    const cleanYt = youtubeUrl.trim().slice(0, 300);
    const cleanLegal = legalName.trim().slice(0, 120);
    const cleanSmEmail = spaceMediaEmail.trim().slice(0, 200);
    const cleanPayDetails = payoutDetails.trim().slice(0, 240);

    if (!cleanStage) {
      setProfileError('Stage or artist name is required.');
      return;
    }
    if (
      (cleanSpotify && !isValidHttpsUrl(cleanSpotify)) ||
      (cleanApple && !isValidHttpsUrl(cleanApple)) ||
      (cleanYt && !isValidHttpsUrl(cleanYt))
    ) {
      setProfileError('Streaming profile links must start with https://');
      return;
    }
    if (cleanSmEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanSmEmail)) {
      setProfileError('Enter a valid SpaceMedia account email address.');
      return;
    }

    setSavingProfile(true);
    try {
      const publicRef = doc(db, 'users', user.uid);
      if (profileExists) {
        await updateDoc(publicRef, {
          stageName: cleanStage,
          bio: cleanBio,
          spotifyUrl: cleanSpotify,
          appleMusicUrl: cleanApple,
          youtubeUrl: cleanYt,
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`));
      } else {
        await setDoc(publicRef, {
          ownerId: user.uid,
          stageName: cleanStage,
          bio: cleanBio,
          spotifyUrl: cleanSpotify,
          appleMusicUrl: cleanApple,
          youtubeUrl: cleanYt,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}`));
        setProfileExists(true);
      }

      const privRef = doc(db, 'users', user.uid, 'private', 'info');
      const email = (user.email || '').slice(0, 200);
      if (privateExists) {
        await updateDoc(privRef, {
          email,
          legalName: cleanLegal,
          spaceMediaEmail: cleanSmEmail,
          payoutMethod,
          payoutDetails: cleanPayDetails,
          updatedAt: serverTimestamp(),
        }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/private/info`),
        );
      } else {
        await setDoc(privRef, {
          ownerId: user.uid,
          email,
          legalName: cleanLegal,
          spaceMediaEmail: cleanSmEmail,
          payoutMethod,
          payoutDetails: cleanPayDetails,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) =>
          handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/private/info`),
        );
        setPrivateExists(true);
      }

      setReqMethod(payoutMethod);
      setReqDestination(cleanPayDetails);
      setProfileNotice('Profile, linked SpaceMedia email, and payout details saved.');
    } catch {
      setProfileError('Could not save profile. Ensure your email is verified and try again.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleRequestPayout = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setPayoutError('');
    setPayoutNotice('');

    const numeric = Number(payoutAmount);
    const cleanDest = reqDestination.trim().slice(0, 240);
    if (!Number.isFinite(numeric) || numeric < 1 || numeric > 100000) {
      setPayoutError('Enter a payout amount of at least £1.00.');
      return;
    }
    if (numeric > stats.availableBalance) {
      setPayoutError(
        `Amount exceeds your available balance (${formatGbp(stats.availableBalance)}).`,
      );
      return;
    }
    if (cleanDest.length < 3) {
      setPayoutError('Enter your payout destination (PayPal email, Wise tag, or bank details).');
      return;
    }

    setSavingPayout(true);
    try {
      await addDoc(collection(db, 'payouts'), {
        ownerId: user.uid,
        artistName: (stageName || user.displayName || 'Artist').slice(0, 100),
        amountGbp: Number(numeric.toFixed(2)),
        method: reqMethod,
        destination: cleanDest,
        status: 'requested',
        adminNote: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch((err) => handleFirestoreError(err, OperationType.CREATE, 'payouts'));

      setPayoutAmount('');
      setPayoutNotice('Payout request submitted.');
    } catch {
      setPayoutError('Could not submit payout request.');
    } finally {
      setSavingPayout(false);
    }
  };

  const handleRequestTakedown = useCallback(async (release: ArtistRelease) => {
    try {
      await updateDoc(doc(db, 'releases', release.id), {
        status: 'takedown_requested',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `releases/${release.id}`);
    }
  }, []);

  const handleDeletePending = useCallback(async (release: ArtistRelease) => {
    try {
      await deleteDoc(doc(db, 'releases', release.id));
      setInspectedRelease((cur) => (cur?.id === release.id ? null : cur));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `releases/${release.id}`);
    }
  }, []);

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

  const workspaceNav: Array<{ id: DashboardTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'catalog', label: 'Catalog', icon: Disc3 },
    { id: 'submit', label: 'New Release', icon: PlusCircle },
  ];
  const rightsNav: Array<{ id: DashboardTab; label: string; icon: typeof Wallet }> = [
    { id: 'royalties', label: 'Royalties & Payouts', icon: Wallet },
    { id: 'rules', label: 'SpaceMedia Rules', icon: BookOpen },
    { id: 'profile', label: 'Artist Profile', icon: UserIcon },
  ];

  // ── Loading & Sign-In Gate ────────────────────────────────────────────────
  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-sm text-[#b5dcc3]">
        Loading PWX Records CMS...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen text-[#f4fff8]">
        <header className="border-b border-white/12 bg-[#021c0d]/85 backdrop-blur-lg">
          <div className="mx-auto flex h-16 w-[min(1200px,calc(100%-32px))] items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={onBackHome}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 bg-black/25 px-3 py-1.5 text-xs font-bold text-[#b5dcc3] hover:border-[#d6ff4d] hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Public Site</span>
              </button>
              <PwxLogo className="h-7" />
            </div>
            <a
              href={cmsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 px-3.5 py-1.5 text-xs font-bold text-[#b5dcc3] hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
            >
              <span>SpaceMedia Portal</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </header>

        <main className="mx-auto grid min-h-[calc(100vh-4rem)] w-[min(1100px,calc(100%-32px))] items-center gap-8 py-14 lg:grid-cols-[1.15fr_0.85fr]">
          <div>
            <PwxLogo className="mb-6 w-[min(320px,74vw)]" />
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#d6ff4d]">
              Distribution CMS Portal
            </p>
            <h1 className="mt-3 text-4xl font-extrabold tracking-tight text-white md:text-5xl">
              Manage releases, rights &amp; royalties in one CMS.
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#b5dcc3] md:text-base">
              Built on SpaceMedia distribution standards with locked PWX Records label &amp;
              copyright protection (℗ / © PWX Records), automated compliance checks, and live
              catalog tracking.
            </p>
            <div className="mt-8 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-white/12 bg-[#021c0d]/70 p-4">
                <ShieldCheck className="h-5 w-5 text-[#d6ff4d]" aria-hidden="true" />
                <p className="mt-2 text-xs font-bold text-white">SpaceMedia Ready</p>
                <p className="mt-1 text-[11px] text-[#8fc4a2]">
                  3000px art, lossless audio &amp; metadata validation.
                </p>
              </div>
              <div className="rounded-xl border border-white/12 bg-[#021c0d]/70 p-4">
                <Lock className="h-5 w-5 text-[#d6ff4d]" aria-hidden="true" />
                <p className="mt-2 text-xs font-bold text-white">Locked Copyrights</p>
                <p className="mt-1 text-[11px] text-[#8fc4a2]">
                  Enforced ℗ / © PWX Records lines on every release.
                </p>
              </div>
              <div className="rounded-xl border border-white/12 bg-[#021c0d]/70 p-4">
                <Wallet className="h-5 w-5 text-[#d6ff4d]" aria-hidden="true" />
                <p className="mt-2 text-xs font-bold text-white">Payout Tracking</p>
                <p className="mt-1 text-[11px] text-[#8fc4a2]">
                  Private earnings ledger and payout requests.
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-white/15 bg-[#021c0d]/85 p-7 shadow-2xl md:p-8">
            <h2 className="text-xl font-extrabold text-white">Sign in to PWX CMS</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#b5dcc3]">
              Continue with your verified Google account to access your catalog. If you already use
              SpaceMedia directly, you can sign in via the SpaceMedia portal or link your SpaceMedia
              email inside Artist Profile after signing in.
            </p>

            {authError && (
              <p className="mt-4 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200">
                {authError}
              </p>
            )}

            <div className="mt-6 space-y-3">
              <button
                type="button"
                onClick={handleSignIn}
                disabled={authBusy}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#d6ff4d] px-5 py-3 text-sm font-extrabold text-[#05260e] transition-colors hover:bg-white disabled:opacity-50"
              >
                {authBusy ? 'Signing in...' : 'Continue with Google'}
              </button>

              <a
                href={cmsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-white/20 bg-black/30 px-5 py-3 text-sm font-bold text-white transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
              >
                <span>Sign in on SpaceMedia Portal</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>

            <div className="mt-6 flex items-start gap-2.5 border-t border-white/10 pt-4 text-[11px] leading-relaxed text-[#8fc4a2]">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#d6ff4d]" aria-hidden="true" />
              <span>
                For security, never enter your SpaceMedia password into third-party forms. SpaceMedia
                account logins happen directly on SpaceMedia&apos;s official portal.
              </span>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // ── Full Authenticated CMS Shell ──────────────────────────────────────────
  return (
    <div className="min-h-screen text-[#f4fff8] lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      {/* Persistent Left CMS Sidebar */}
      <aside className="flex flex-col border-b border-white/12 bg-[#021c0d]/90 p-4 backdrop-blur-lg lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between gap-2 px-1 pb-4">
          <button
            type="button"
            onClick={() => setTab('overview')}
            className="text-left"
            aria-label="PWX CMS home"
          >
            <PwxLogo className="h-7" />
          </button>
          <button
            type="button"
            onClick={onBackHome}
            title="Public Site"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 text-[#b5dcc3] hover:border-[#d6ff4d] hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingRelease(null);
            setTab('submit');
          }}
          className="mb-5 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#d6ff4d] px-4 py-2 text-xs font-extrabold text-[#05260e] transition-colors hover:bg-white"
        >
          <PlusCircle className="h-4 w-4" aria-hidden="true" />
          <span>New Release</span>
        </button>

        <nav className="flex-1 space-y-5 overflow-y-auto" aria-label="CMS navigation">
          <div>
            <p className="mb-1.5 px-2.5 text-[10px] font-bold uppercase tracking-[0.18em] text-[#8fc4a2]">
              Workspace
            </p>
            <div className="flex flex-wrap gap-1 lg:flex-col">
              {workspaceNav.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`inline-flex min-h-[38px] items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs font-bold transition-colors ${
                      active
                        ? 'bg-[#d6ff4d]/15 text-[#d6ff4d]'
                        : 'text-[#b5dcc3] hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="mb-1.5 px-2.5 text-[10px] font-bold uppercase tracking-[0.18em] text-[#8fc4a2]">
              Rights &amp; Revenue
            </p>
            <div className="flex flex-wrap gap-1 lg:flex-col">
              {rightsNav.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`inline-flex min-h-[38px] items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs font-bold transition-colors ${
                      active
                        ? 'bg-[#d6ff4d]/15 text-[#d6ff4d]'
                        : 'text-[#b5dcc3] hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {isAdmin && (
            <div>
              <p className="mb-1.5 px-2.5 text-[10px] font-bold uppercase tracking-[0.18em] text-[#d6ff4d]">
                Label Admin
              </p>
              <button
                type="button"
                onClick={() => setTab('admin')}
                className={`inline-flex min-h-[38px] w-full items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs font-bold transition-colors ${
                  tab === 'admin'
                    ? 'bg-[#d6ff4d] text-[#05260e]'
                    : 'text-[#d6ff4d] hover:bg-[#d6ff4d]/10'
                }`}
              >
                <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Admin Console</span>
              </button>
            </div>
          )}
        </nav>

        <div className="mt-4 border-t border-white/12 pt-3">
          <p className="truncate px-2 text-xs font-bold text-white">
            {stageName || user.displayName || 'Artist'}
          </p>
          <p className="truncate px-2 text-[11px] text-[#8fc4a2]">{user.email}</p>
          <button
            type="button"
            onClick={handleSignOut}
            className="mt-2.5 inline-flex min-h-[36px] w-full items-center justify-center gap-2 rounded-lg border border-white/12 bg-black/25 px-3 py-1.5 text-xs font-bold text-[#b5dcc3] hover:border-rose-400 hover:text-rose-200"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Main CMS Content Area */}
      <div className="min-w-0">
        {/* Top CMS Bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-white/12 bg-[#021c0d]/85 px-5 backdrop-blur-lg md:px-7">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <span className="hidden text-xs font-semibold text-[#8fc4a2] sm:inline">PWX CMS /</span>
            <h1 className="truncate text-base font-extrabold text-white">{TAB_TITLES[tab]}</h1>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative hidden md:block">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8fc4a2]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={catalogSearch}
                onChange={(e) => {
                  setCatalogSearch(e.target.value);
                  if (tab !== 'catalog') setTab('catalog');
                }}
                placeholder="Search title, UPC, ISRC..."
                className="w-60 rounded-lg border border-white/12 bg-black/30 py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
              />
            </div>

            <a
              href={cmsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-white/15 px-3 py-1.5 text-xs font-bold text-[#b5dcc3] hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
            >
              <span>SpaceMedia</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1280px] p-5 md:p-7">
          {/* ── OVERVIEW ───────────────────────────────────────────────────── */}
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
                <div className="rounded-xl border border-white/12 bg-[#021c0d]/80 p-5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                    Total Releases
                  </p>
                  <p className="font-mono-tabular mt-2 text-2xl font-bold text-white">
                    {stats.totalReleases}
                  </p>
                </div>
                <div className="rounded-xl border border-white/12 bg-[#021c0d]/80 p-5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                    Queued
                  </p>
                  <p className="font-mono-tabular mt-2 text-2xl font-bold text-[#d6ff4d]">
                    {stats.pendingPush}
                  </p>
                </div>
                <div className="rounded-xl border border-white/12 bg-[#021c0d]/80 p-5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                    In Review
                  </p>
                  <p className="font-mono-tabular mt-2 text-2xl font-bold text-amber-300">
                    {stats.inReviewCount}
                  </p>
                </div>
                <div className="rounded-xl border border-white/12 bg-[#021c0d]/80 p-5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                    Synced Streams
                  </p>
                  <p className="font-mono-tabular mt-2 text-2xl font-bold text-white">
                    {stats.totalStreams.toLocaleString('en-GB')}
                  </p>
                </div>
                <div className="rounded-xl border border-white/12 bg-[#021c0d]/80 p-5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                    Available Balance
                  </p>
                  <p className="font-mono-tabular mt-2 text-2xl font-bold text-[#d6ff4d]">
                    {formatGbp(stats.availableBalance)}
                  </p>
                </div>
              </div>

              <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
                <div className="overflow-hidden rounded-2xl border border-white/15 bg-[#021c0d]/80">
                  <div className="flex items-center justify-between gap-3 border-b border-white/12 px-5 py-4">
                    <h2 className="text-sm font-extrabold uppercase tracking-wider text-white">
                      Recent Catalog Activity
                    </h2>
                    <button
                      type="button"
                      onClick={() => setTab('catalog')}
                      className="text-xs font-bold text-[#d6ff4d] hover:underline"
                    >
                      Open Catalog
                    </button>
                  </div>

                  {releases.length === 0 ? (
                    <div className="p-8 text-center">
                      <Disc3 className="mx-auto h-9 w-9 text-[#8fc4a2]/60" aria-hidden="true" />
                      <p className="mt-3 text-sm font-bold text-white">No releases yet</p>
                      <p className="mt-1 text-xs text-[#8fc4a2]">
                        Use New Release to build a SpaceMedia-compliant submission under PWX Records.
                      </p>
                      <button
                        type="button"
                        onClick={() => setTab('submit')}
                        className="mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#d6ff4d] px-4 py-2 text-xs font-extrabold text-[#05260e] hover:bg-white"
                      >
                        <PlusCircle className="h-4 w-4" aria-hidden="true" />
                        <span>Create First Release</span>
                      </button>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-white/10 bg-black/20 text-[10px] uppercase tracking-wider text-[#8fc4a2]">
                          <tr>
                            <th className="px-5 py-3">Release</th>
                            <th className="px-4 py-3">Type</th>
                            <th className="px-4 py-3">Date</th>
                            <th className="px-4 py-3">Status</th>
                            <th className="px-5 py-3 text-right">Streams</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/8">
                          {releases.slice(0, 6).map((r) => {
                            const meta = RELEASE_STATUS_META[r.status];
                            return (
                              <tr
                                key={r.id}
                                onClick={() => {
                                  setInspectedRelease(r);
                                  setTab('catalog');
                                }}
                                className="cursor-pointer transition-colors hover:bg-white/[0.04]"
                              >
                                <td className="px-5 py-3">
                                  <div className="flex items-center gap-3">
                                    <img
                                      src={r.artworkUrl}
                                      alt=""
                                      referrerPolicy="no-referrer"
                                      className="h-9 w-9 shrink-0 rounded-md bg-black/40 object-cover"
                                    />
                                    <div className="min-w-0">
                                      <p className="truncate font-bold text-white">{r.title}</p>
                                      <p className="truncate text-[11px] text-[#8fc4a2]">
                                        {r.artistName}
                                      </p>
                                    </div>
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-[#b5dcc3]">{r.releaseType}</td>
                                <td className="font-mono-tabular px-4 py-3 text-[#b5dcc3]">
                                  {r.releaseDate}
                                </td>
                                <td className="px-4 py-3">
                                  <StatusLabel {...meta} />
                                </td>
                                <td className="font-mono-tabular px-5 py-3 text-right font-bold text-white">
                                  {r.streams.toLocaleString('en-GB')}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="space-y-4">
                  <div className="rounded-2xl border border-white/15 bg-[#021c0d]/80 p-5">
                    <div className="flex items-center gap-2 text-[#d6ff4d]">
                      <Lock className="h-4 w-4" aria-hidden="true" />
                      <h3 className="text-xs font-bold uppercase tracking-wider">
                        Locked Imprint Policy
                      </h3>
                    </div>
                    <p className="mt-3 text-xs leading-relaxed text-[#b5dcc3]">
                      All releases distributed through PWX Records carry locked copyright lines:
                    </p>
                    <p className="font-mono-tabular mt-2.5 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-[11px] text-white">
                      Label: {LOCKED_LABEL}
                      <br />
                      ℗ {new Date().getFullYear()} {LOCKED_LABEL}
                      <br />© {new Date().getFullYear()} {LOCKED_LABEL}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-white/15 bg-[#021c0d]/80 p-5">
                    <div className="flex items-center gap-2 text-white">
                      <ShieldCheck className="h-4 w-4 text-[#d6ff4d]" aria-hidden="true" />
                      <h3 className="text-xs font-bold uppercase tracking-wider">
                        SpaceMedia Spec Summary
                      </h3>
                    </div>
                    <ul className="mt-3 space-y-1.5 text-xs text-[#b5dcc3]">
                      <li>• Cover art: 3000×3000px RGB JPG/PNG</li>
                      <li>• Audio: Stereo WAV/FLAC, 44.1kHz+, 16/24-bit</li>
                      <li>• Lead time: 7+ days (14+ recommended)</li>
                      <li>• Songwriter credits required on every release</li>
                    </ul>
                    <button
                      type="button"
                      onClick={() => setTab('rules')}
                      className="mt-4 text-xs font-bold text-[#d6ff4d] hover:underline"
                    >
                      View full guidelines →
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── CATALOG TABLE + INSPECTOR ──────────────────────────────────── */}
          {tab === 'catalog' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', 'All'],
                      ['pending_push', 'Queued'],
                      ['in_review', 'In Review'],
                      ['live', 'Live'],
                      ['attention', 'Attention'],
                    ] as Array<[CatalogFilter, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setCatalogFilter(key)}
                      className={`min-h-[34px] rounded-lg border px-3 py-1 text-xs font-bold transition-colors ${
                        catalogFilter === key
                          ? 'border-[#d6ff4d] bg-[#d6ff4d]/15 text-[#d6ff4d]'
                          : 'border-white/12 bg-[#021c0d]/70 text-[#b5dcc3] hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64 md:hidden">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8fc4a2]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder="Search title, UPC, ISRC..."
                    className="w-full rounded-lg border border-white/12 bg-black/30 py-2 pl-8 pr-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                  />
                </div>
              </div>

              <div className="overflow-hidden rounded-2xl border border-white/15 bg-[#021c0d]/80">
                {filteredReleases.length === 0 ? (
                  <p className="p-10 text-center text-sm text-[#8fc4a2]">
                    No releases match your current filter.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-white/12 bg-black/25 text-[10px] uppercase tracking-wider text-[#8fc4a2]">
                        <tr>
                          <th className="px-5 py-3">Release</th>
                          <th className="px-4 py-3">Format</th>
                          <th className="px-4 py-3">Date</th>
                          <th className="px-4 py-3">UPC / ISRC</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Streams</th>
                          <th className="px-4 py-3 text-right">Earnings</th>
                          <th className="px-5 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/8">
                        {filteredReleases.map((r) => {
                          const meta = RELEASE_STATUS_META[r.status];
                          const canEdit = r.status === 'pending_push' || r.status === 'failed';
                          return (
                            <tr key={r.id} className="transition-colors hover:bg-white/[0.03]">
                              <td className="px-5 py-3.5">
                                <div className="flex items-center gap-3">
                                  <img
                                    src={r.artworkUrl}
                                    alt={`${r.title} cover`}
                                    referrerPolicy="no-referrer"
                                    className="h-11 w-11 shrink-0 rounded-md bg-black/40 object-cover"
                                  />
                                  <div className="min-w-0">
                                    <p className="truncate font-bold text-white">{r.title}</p>
                                    <p className="truncate text-[11px] text-[#8fc4a2]">
                                      {r.artistName}
                                    </p>
                                  </div>
                                </div>
                              </td>
                              <td className="px-4 py-3.5 text-[#b5dcc3]">
                                {r.releaseType} · {r.trackTitles.length} trk
                              </td>
                              <td className="font-mono-tabular whitespace-nowrap px-4 py-3.5 text-[#b5dcc3]">
                                {r.releaseDate}
                              </td>
                              <td className="font-mono-tabular whitespace-nowrap px-4 py-3.5 text-[11px] text-[#8fc4a2]">
                                {r.upc || '—'} / {r.isrc || '—'}
                              </td>
                              <td className="px-4 py-3.5">
                                <StatusLabel {...meta} />
                              </td>
                              <td className="font-mono-tabular px-4 py-3.5 text-right text-white">
                                {r.streams.toLocaleString('en-GB')}
                              </td>
                              <td className="font-mono-tabular px-4 py-3.5 text-right font-bold text-[#d6ff4d]">
                                {formatGbp(r.earningsGbp)}
                              </td>
                              <td className="px-5 py-3.5 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setInspectedRelease(r)}
                                    title="Inspect release"
                                    className="inline-flex h-8 items-center gap-1 rounded-md border border-white/15 px-2.5 text-[11px] font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
                                  >
                                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>View</span>
                                  </button>
                                  {canEdit && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingRelease(r);
                                        setTab('submit');
                                      }}
                                      className="inline-flex h-8 items-center rounded-md border border-white/15 px-2.5 text-[11px] font-bold text-[#d6ff4d] hover:bg-[#d6ff4d]/10"
                                    >
                                      Edit
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Release Inspector Drawer / Card */}
              {inspectedRelease && (
                <div className="rounded-2xl border border-[#d6ff4d]/35 bg-[#021c0d]/95 p-6">
                  <div className="flex items-start justify-between gap-4 border-b border-white/12 pb-4">
                    <div className="flex items-center gap-4">
                      <img
                        src={inspectedRelease.artworkUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-16 w-16 rounded-lg object-cover"
                      />
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#d6ff4d]">
                          Release Inspector
                        </p>
                        <h3 className="text-xl font-extrabold text-white">
                          {inspectedRelease.title}
                        </h3>
                        <p className="text-xs text-[#b5dcc3]">
                          {inspectedRelease.artistName} · {inspectedRelease.releaseType} ·{' '}
                          {inspectedRelease.genre} · {inspectedRelease.language || 'English'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setInspectedRelease(null)}
                      aria-label="Close inspector"
                      className="grid h-8 w-8 place-items-center rounded-lg border border-white/15 text-[#b5dcc3] hover:text-white"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="mt-5 grid gap-5 md:grid-cols-2">
                    <div className="space-y-2 text-xs">
                      <p className="font-bold uppercase tracking-wider text-[#8fc4a2]">
                        Locked Rights &amp; Metadata
                      </p>
                      <p className="text-white">
                        Label: <strong>{LOCKED_LABEL}</strong>
                      </p>
                      <p className="font-mono-tabular text-white">
                        {inspectedRelease.pLine || getLockedPLine(inspectedRelease.releaseDate)}
                      </p>
                      <p className="font-mono-tabular text-white">
                        {inspectedRelease.cLine || getLockedCLine(inspectedRelease.releaseDate)}
                      </p>
                      <p className="text-[#b5dcc3]">
                        Songwriters: {inspectedRelease.songwriterCredits || '—'}
                      </p>
                      {inspectedRelease.workerNote && (
                        <p className="mt-2 rounded-lg border border-white/10 bg-black/30 p-2.5 text-[#8fc4a2]">
                          {inspectedRelease.workerNote}
                        </p>
                      )}
                    </div>
                    <div>
                      <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#8fc4a2]">
                        Tracklist ({inspectedRelease.trackTitles.length})
                      </p>
                      <ol className="space-y-1 text-xs text-white">
                        {inspectedRelease.trackTitles.map((t, i) => (
                          <li key={i} className="font-mono-tabular">
                            {String(i + 1).padStart(2, '0')}. {t}
                          </li>
                        ))}
                      </ol>
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap gap-2 border-t border-white/12 pt-4">
                    {(inspectedRelease.status === 'pending_push' ||
                      inspectedRelease.status === 'failed') && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRelease(inspectedRelease);
                          setTab('submit');
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#d6ff4d] px-3.5 py-1.5 text-xs font-extrabold text-[#05260e]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit &amp; Re-Queue</span>
                      </button>
                    )}
                    {inspectedRelease.status === 'pending_push' && (
                      <button
                        type="button"
                        onClick={() => void handleDeletePending(inspectedRelease)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-rose-400/40 px-3.5 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Cancel Submission</span>
                      </button>
                    )}
                    {(inspectedRelease.status === 'submitted' ||
                      inspectedRelease.status === 'in_review' ||
                      inspectedRelease.status === 'live') && (
                      <button
                        type="button"
                        onClick={() => void handleRequestTakedown(inspectedRelease)}
                        className="inline-flex min-h-[36px] items-center rounded-lg border border-orange-400/40 px-3.5 py-1.5 text-xs font-bold text-orange-200 hover:bg-orange-500/20"
                      >
                        Request Takedown
                      </button>
                    )}
                    {inspectedRelease.spotifyUrl && (
                      <a
                        href={inspectedRelease.spotifyUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-white/20 px-3 py-1.5 text-xs font-bold text-white hover:border-[#d6ff4d]"
                      >
                        <span>Spotify</span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                    {inspectedRelease.appleMusicUrl && (
                      <a
                        href={inspectedRelease.appleMusicUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-white/20 px-3 py-1.5 text-xs font-bold text-white hover:border-[#d6ff4d]"
                      >
                        <span>Apple Music</span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── SUBMIT RELEASE STUDIO ──────────────────────────────────────── */}
          {tab === 'submit' && (
            <SubmitReleaseForm
              userId={user.uid}
              defaultArtistName={stageName || user.displayName || 'Artist'}
              editingRelease={editingRelease}
              onCancelEdit={() => setEditingRelease(null)}
              onSubmitted={() => setTab('catalog')}
            />
          )}

          {/* ── ROYALTIES & PAYOUTS ────────────────────────────────────────── */}
          {tab === 'royalties' && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-white/12 bg-[#021c0d]/80 p-5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                    Lifetime Earnings
                  </p>
                  <p className="font-mono-tabular mt-2 text-3xl font-bold text-white">
                    {formatGbp(stats.totalEarnings)}
                  </p>
                </div>
                <div className="rounded-xl border border-white/12 bg-[#021c0d]/80 p-5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                    Available to Request
                  </p>
                  <p className="font-mono-tabular mt-2 text-3xl font-bold text-[#d6ff4d]">
                    {formatGbp(stats.availableBalance)}
                  </p>
                </div>
                <div className="rounded-xl border border-white/12 bg-[#021c0d]/80 p-5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                    Total Synced Streams
                  </p>
                  <p className="font-mono-tabular mt-2 text-3xl font-bold text-white">
                    {stats.totalStreams.toLocaleString('en-GB')}
                  </p>
                </div>
              </div>

              <form
                onSubmit={handleRequestPayout}
                className="rounded-2xl border border-white/15 bg-[#021c0d]/80 p-6"
              >
                <h2 className="text-lg font-extrabold text-white">Request Payout</h2>
                <p className="mt-1 text-xs text-[#b5dcc3]">
                  Payout destinations are private and readable only by you and the label admin.
                </p>
                {payoutError && (
                  <p className="mt-4 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200">
                    {payoutError}
                  </p>
                )}
                {payoutNotice && (
                  <p className="mt-4 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-2.5 text-xs text-emerald-200">
                    {payoutNotice}
                  </p>
                )}
                <div className="mt-5 grid gap-4 md:grid-cols-3">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                      Amount (GBP)
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      value={payoutAmount}
                      onChange={(e) => setPayoutAmount(e.target.value)}
                      placeholder="0.00"
                      className="font-mono-tabular w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">Method</span>
                    <select
                      value={reqMethod}
                      onChange={(e) => setReqMethod(e.target.value as PayoutMethod)}
                      className="w-full rounded-lg border border-white/15 bg-[#042312] px-3.5 py-2.5 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                    >
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="paypal">PayPal</option>
                      <option value="wise">Wise</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                      Destination
                    </span>
                    <input
                      type="text"
                      maxLength={240}
                      value={reqDestination}
                      onChange={(e) => setReqDestination(e.target.value)}
                      placeholder="PayPal email / Wise / Sort & Account"
                      className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={savingPayout}
                  className="mt-5 inline-flex min-h-[42px] items-center rounded-lg bg-[#d6ff4d] px-5 py-2 text-xs font-extrabold text-[#05260e] hover:bg-white disabled:opacity-50"
                >
                  {savingPayout ? 'Submitting...' : 'Submit Payout Request'}
                </button>
              </form>

              <div className="overflow-hidden rounded-2xl border border-white/15 bg-[#021c0d]/80">
                <div className="border-b border-white/12 px-5 py-4">
                  <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
                    Payout Ledger
                  </h3>
                </div>
                {payouts.length === 0 ? (
                  <p className="p-6 text-xs text-[#8fc4a2]">No payout requests yet.</p>
                ) : (
                  <div className="divide-y divide-white/8">
                    {payouts.map((p) => (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                      >
                        <div>
                          <p className="font-mono-tabular text-xs font-bold text-white">
                            {formatGbp(p.amountGbp)} · {PAYOUT_METHOD_LABELS[p.method]}
                          </p>
                          <p className="text-[11px] text-[#8fc4a2]">
                            {formatDateTime(p.createdAt)}
                            {p.adminNote ? ` · ${p.adminNote}` : ''}
                          </p>
                        </div>
                        <StatusLabel {...PAYOUT_STATUS_META[p.status]} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── SPACEMEDIA RULES REFERENCE ─────────────────────────────────── */}
          {tab === 'rules' && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-[#d6ff4d]/30 bg-[#021c0d]/85 p-6">
                <h2 className="text-xl font-extrabold text-white">
                  SpaceMedia Distribution &amp; PWX Records Compliance
                </h2>
                <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-[#b5dcc3]">
                  Every submission in PWX Records CMS is automatically validated against these rules
                  before entering the distribution queue, preventing rejections and takedowns across
                  Spotify, Apple Music, YouTube Music, and partner stores.
                </p>
              </div>
              <div className="grid gap-5 md:grid-cols-2">
                {SPACEMEDIA_RULES_REFERENCE.map((section) => (
                  <div
                    key={section.title}
                    className="rounded-2xl border border-white/15 bg-[#021c0d]/80 p-6"
                  >
                    <h3 className="text-sm font-extrabold text-[#d6ff4d]">{section.title}</h3>
                    <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#b5dcc3]">
                      {section.items.map((line) => (
                        <li key={line} className="flex items-start gap-2">
                          <CheckCircle2
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4ade80]"
                            aria-hidden="true"
                          />
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ── ARTIST PROFILE & LINKED SPACEMEDIA EMAIL ───────────────────── */}
          {tab === 'profile' && (
            <form
              onSubmit={handleSaveProfile}
              className="rounded-2xl border border-white/15 bg-[#021c0d]/80 p-6 md:p-7"
            >
              <h2 className="text-xl font-extrabold text-white">Artist Profile &amp; Account Link</h2>
              <p className="mt-1 text-xs text-[#b5dcc3]">
                Your email, legal name, linked SpaceMedia email, and payout details are isolated in
                a private record readable only by you and the label admin.
              </p>

              {profileError && (
                <p className="mt-4 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200">
                  {profileError}
                </p>
              )}
              {profileNotice && (
                <p className="mt-4 inline-flex items-center gap-2 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-2.5 text-xs text-emerald-200">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>{profileNotice}</span>
                </p>
              )}

              <div className="mt-6 grid gap-4 md:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                    Artist / Stage Name *
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={stageName}
                    onChange={(e) => setStageName(e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                    Legal Full Name (Private)
                  </span>
                  <input
                    type="text"
                    maxLength={120}
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                  />
                </label>
                <label className="block md:col-span-2">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                    Linked SpaceMedia Account Email (Optional · Private)
                  </span>
                  <input
                    type="email"
                    maxLength={200}
                    value={spaceMediaEmail}
                    onChange={(e) => setSpaceMediaEmail(e.target.value)}
                    placeholder="name@domain.com (email used on cmsdashboard.pwxglobal.co.uk)"
                    className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                  />
                  <span className="mt-1 block text-[11px] text-[#8fc4a2]">
                    No password needed — this lets the label match your submissions to your
                    SpaceMedia account.
                  </span>
                </label>
                <label className="block md:col-span-2">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">Short Bio</span>
                  <textarea
                    rows={3}
                    maxLength={500}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                    Spotify Artist URL
                  </span>
                  <input
                    type="url"
                    maxLength={300}
                    value={spotifyUrl}
                    onChange={(e) => setSpotifyUrl(e.target.value)}
                    placeholder="https://open.spotify.com/artist/..."
                    className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                    Apple Music Artist URL
                  </span>
                  <input
                    type="url"
                    maxLength={300}
                    value={appleMusicUrl}
                    onChange={(e) => setAppleMusicUrl(e.target.value)}
                    placeholder="https://music.apple.com/..."
                    className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                    YouTube Channel URL
                  </span>
                  <input
                    type="url"
                    maxLength={300}
                    value={youtubeUrl}
                    onChange={(e) => setYoutubeUrl(e.target.value)}
                    placeholder="https://www.youtube.com/..."
                    className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                    Default Payout Method (Private)
                  </span>
                  <select
                    value={payoutMethod}
                    onChange={(e) => setPayoutMethod(e.target.value as PayoutMethod)}
                    className="w-full rounded-lg border border-white/15 bg-[#042312] px-3.5 py-2.5 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                  >
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="paypal">PayPal</option>
                    <option value="wise">Wise</option>
                  </select>
                </label>
                <label className="block md:col-span-2">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                    Default Payout Details (Private)
                  </span>
                  <input
                    type="text"
                    maxLength={240}
                    value={payoutDetails}
                    onChange={(e) => setPayoutDetails(e.target.value)}
                    placeholder="PayPal email, Wise tag, or bank sort code & account number"
                    className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="mt-6 inline-flex min-h-[42px] items-center rounded-lg bg-[#d6ff4d] px-6 py-2.5 text-xs font-extrabold text-[#05260e] hover:bg-white disabled:opacity-50"
              >
                {savingProfile ? 'Saving...' : 'Save Profile'}
              </button>
            </form>
          )}

          {/* ── ADMIN CONSOLE (STRICTLY OWNER ONLY) ────────────────────────── */}
          {tab === 'admin' && isAdmin && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-[#d6ff4d]/35 bg-[#021c0d]/85 p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#d6ff4d]">
                      Protected Owner Console
                    </p>
                    <h2 className="mt-1 text-xl font-extrabold text-white">
                      Local PC Playwright Worker Pack
                    </h2>
                    <p className="mt-1 text-xs text-[#b5dcc3]">
                      Worker Status:{' '}
                      <strong className="text-white">
                        {workerStatus ? workerStatus.state.toUpperCase() : 'OFFLINE'}
                      </strong>{' '}
                      {workerStatus
                        ? `· ${workerStatus.lastMessage} (${formatDateTime(workerStatus.updatedAt)})`
                        : '· Waiting for first outbound heartbeat from your PC.'}
                    </p>
                  </div>
                </div>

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
                  {[
                    'pwx-spacemedia-worker.mjs',
                    'package.json',
                    '.env.example',
                    'README.md',
                  ].map((file) => (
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
                  ))}
                </div>
              </div>

              {adminNotice && (
                <p className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-4 py-2.5 text-xs text-emerald-200">
                  {adminNotice}
                </p>
              )}

              <div className="rounded-2xl border border-white/15 bg-[#021c0d]/80 p-6">
                <h3 className="mb-4 text-lg font-extrabold text-white">
                  All Releases Queue ({allReleases.length})
                </h3>
                {allReleases.length === 0 ? (
                  <p className="text-xs text-[#8fc4a2]">No artist releases in the queue yet.</p>
                ) : (
                  <div className="space-y-3">
                    {allReleases.map((r) => {
                      const meta = RELEASE_STATUS_META[r.status];
                      const isEditing = adminEditId === r.id;
                      return (
                        <div
                          key={r.id}
                          className="rounded-xl border border-white/12 bg-black/25 p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <p className="text-sm font-bold text-white">
                                {r.title}{' '}
                                <span className="font-normal text-[#8fc4a2]">by {r.artistName}</span>
                              </p>
                              <p className="font-mono-tabular mt-0.5 text-[11px] text-[#8fc4a2]">
                                {r.releaseType} · {r.releaseDate} ·{' '}
                                {r.streams.toLocaleString('en-GB')} streams ·{' '}
                                {formatGbp(r.earningsGbp)} · {r.pLine || getLockedPLine(r.releaseDate)}
                              </p>
                            </div>
                            <div className="flex items-center gap-3">
                              <StatusLabel {...meta} />
                              <button
                                type="button"
                                onClick={() =>
                                  isEditing ? setAdminEditId(null) : openAdminEditor(r)
                                }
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
                                  onChange={(e) =>
                                    setAdminStatus(e.target.value as ReleaseStatus)
                                  }
                                  className="w-full rounded-lg border border-white/15 bg-[#042312] px-3 py-2 text-xs text-white"
                                >
                                  {(Object.keys(RELEASE_STATUS_META) as ReleaseStatus[]).map(
                                    (st) => (
                                      <option key={st} value={st}>
                                        {RELEASE_STATUS_META[st].label}
                                      </option>
                                    ),
                                  )}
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
                                <span className="mb-1 block text-[11px] text-[#8fc4a2]">
                                  Spotify URL
                                </span>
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
                              <div className="sm:col-span-2 lg:col-span-3">
                                <button
                                  type="button"
                                  onClick={() => void handleSaveAdminRelease(r)}
                                  className="min-h-[36px] rounded-lg bg-[#d6ff4d] px-4 py-1.5 text-xs font-extrabold text-[#05260e] hover:bg-white"
                                >
                                  Save Updates
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-white/15 bg-[#021c0d]/80 p-6">
                <h3 className="mb-4 text-lg font-extrabold text-white">
                  Artist Payout Requests ({allPayouts.length})
                </h3>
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
                          <StatusLabel {...PAYOUT_STATUS_META[p.status]} />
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
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

export default function ArtistDashboard(props: ArtistDashboardProps) {
  return (
    <ErrorBoundary>
      <DashboardContent {...props} />
    </ErrorBoundary>
  );
}
