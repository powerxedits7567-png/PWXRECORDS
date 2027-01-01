import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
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
  Disc3,
  ExternalLink,
  Eye,
  LayoutDashboard,
  Lock,
  LogOut,
  Pencil,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  User as UserIcon,
  Wallet,
  X,
} from 'lucide-react';
import { auth, db, isAdminEmail } from '../../firebase';
import { handleFirestoreError, OperationType } from '../../lib/firestoreErrors';
import type {
  ArtistRelease,
  PayoutMethod,
  PayoutRequest,
  TrackDetail,
  UserPrivateProfile,
  UserPublicProfile,
} from '../../types';
import AuthScreen from '../auth/AuthScreen';
import ErrorBoundary from '../ErrorBoundary';
import PwxLogo from '../PwxLogo';
import { DISTRIBUTION_RULES_REFERENCE } from './compliance';
import {
  formatDateTime,
  formatGbp,
  getLockedCLine,
  getLockedPLine,
  hydrateTrackDetails,
  isValidHttpsUrl,
  LOCKED_LABEL,
  PAYOUT_METHOD_LABELS,
  PAYOUT_STATUS_META,
  RELEASE_STATUS_META,
  summarizeContributors,
} from './constants';
import { ResolvedImage } from './MediaElements';
import SubmitReleaseForm from './SubmitReleaseForm';
import TrackInfoEditor from './TrackInfoEditor';

type DashboardTab = 'overview' | 'catalog' | 'submit' | 'royalties' | 'rules' | 'profile';

type CatalogFilter =
  | 'all'
  | 'pending_review'
  | 'approved_push'
  | 'in_review'
  | 'live'
  | 'attention';

interface ArtistDashboardProps {
  onBackHome: () => void;
  cmsUrl: string;
  onOpenProfile?: () => void;
  onOpenAdmin?: () => void;
}

const TAB_TITLES: Record<DashboardTab, string> = {
  overview: 'Overview',
  catalog: 'Catalog',
  submit: 'New Release',
  royalties: 'Royalties & Payouts',
  rules: 'Distribution Rules',
  profile: 'Artist Profile',
};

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

function DashboardContent({
  onBackHome,
  cmsUrl,
  onOpenProfile,
  onOpenAdmin,
}: ArtistDashboardProps) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const [tab, setTab] = useState<DashboardTab>('overview');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('all');
  const [inspectedRelease, setInspectedRelease] = useState<ArtistRelease | null>(null);
  const [editingTrackContext, setEditingTrackContext] = useState<{
    release: ArtistRelease;
    trackIndex: number;
    tracks: TrackDetail[];
  } | null>(null);
  const [savingTrackInfo, setSavingTrackInfo] = useState(false);

  const [releases, setReleases] = useState<ArtistRelease[]>([]);
  const [payouts, setPayouts] = useState<PayoutRequest[]>([]);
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

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const uid = user?.uid ?? null;
  const isAdminPreview = Boolean(user && user.emailVerified && isAdminEmail(user.email));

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

  const stats = useMemo(() => {
    const pendingReview = releases.filter((r) => r.status === 'pending_review').length;
    const approvedQueue = releases.filter((r) => r.status === 'approved_push').length;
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
      pendingReview,
      approvedQueue,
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
      if (catalogFilter === 'pending_review' && r.status !== 'pending_review') return false;
      if (catalogFilter === 'approved_push' && r.status !== 'approved_push') return false;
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
        r.status !== 'rejected' &&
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

  const handleOpenProfile = () => {
    if (onOpenProfile) {
      onOpenProfile();
    } else if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/profile');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  };

  const handleOpenAdmin = () => {
    if (onOpenAdmin) {
      onOpenAdmin();
    } else if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/admin');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setTab('overview');
    setInspectedRelease(null);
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
      setProfileError('Enter a valid contact or distributor email address.');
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
      setProfileNotice('Profile and payout details saved.');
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

  const openTrackInfoFromInspector = useCallback((release: ArtistRelease, trackIndex: number) => {
    const tracks = hydrateTrackDetails(release);
    if (!tracks[trackIndex]) return;
    setEditingTrackContext({ release, trackIndex, tracks });
  }, []);

  const handleSaveInspectedTrack = useCallback(
    async (updated: TrackDetail) => {
      if (!editingTrackContext) return;
      const { release, trackIndex, tracks } = editingTrackContext;
      const nextTracks = tracks.map((t, i) => (i === trackIndex ? updated : t));
      const summary = summarizeContributors(nextTracks) || release.songwriterCredits || '';
      const nextAudioUrl =
        (nextTracks[0]?.audioUrl || release.audioUrl).trim().slice(0, 1000);
      const isPartial =
        release.status === 'submitted' ||
        release.status === 'in_review' ||
        release.status === 'live';

      setSavingTrackInfo(true);
      try {
        const patch: Record<string, unknown> = {
          audioUrl: nextAudioUrl,
          songwriterCredits: summary,
          trackDetails: nextTracks,
          updatedAt: serverTimestamp(),
        };
        if (!isPartial) {
          patch.trackTitles = nextTracks.map((t) => t.title || release.title).slice(0, 20);
        }
        await updateDoc(doc(db, 'releases', release.id), patch);
        setInspectedRelease((cur) =>
          cur && cur.id === release.id
            ? {
                ...cur,
                audioUrl: nextAudioUrl,
                songwriterCredits: summary,
                trackDetails: nextTracks,
                ...(!isPartial
                  ? { trackTitles: nextTracks.map((t) => t.title || release.title).slice(0, 20) }
                  : {}),
              }
            : cur,
        );
        setEditingTrackContext(null);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `releases/${release.id}`);
      } finally {
        setSavingTrackInfo(false);
      }
    },
    [editingTrackContext],
  );

  const workspaceNav: Array<{ id: DashboardTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'catalog', label: 'Catalog', icon: Disc3 },
    { id: 'submit', label: 'New Release', icon: PlusCircle },
  ];
  const rightsNav: Array<{ id: DashboardTab; label: string; icon: typeof Wallet }> = [
    { id: 'royalties', label: 'Royalties & Payouts', icon: Wallet },
    { id: 'rules', label: 'Distribution Rules', icon: BookOpen },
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
      <AuthScreen
        initialMode="login"
        onClose={onBackHome}
        onSuccess={() => {
          setTab('overview');
        }}
      />
    );
  }

  // ── Full Authenticated Artist CMS Shell ───────────────────────────────────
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
        </nav>

        <div className="mt-4 space-y-2 border-t border-white/12 pt-3">
          <div className="px-2">
            <p className="truncate text-xs font-bold text-white">
              {stageName || user.displayName || 'Artist'}
            </p>
            <p className="truncate text-[11px] text-[#8fc4a2]">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={handleOpenProfile}
            className="inline-flex min-h-[34px] w-full items-center justify-center gap-2 rounded-lg border border-white/12 bg-black/25 px-3 py-1.5 text-xs font-bold text-[#e6f7ec] hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
          >
            <UserIcon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Member Profile</span>
          </button>
          {isAdminPreview && (
            <button
              type="button"
              onClick={handleOpenAdmin}
              className="inline-flex min-h-[34px] w-full items-center justify-center gap-2 rounded-lg border border-[#d6ff4d]/40 bg-[#d6ff4d]/10 px-3 py-1.5 text-xs font-bold text-[#d6ff4d] hover:bg-[#d6ff4d]/20"
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Admin Console</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex min-h-[36px] w-full items-center justify-center gap-2 rounded-lg border border-white/12 bg-black/25 px-3 py-1.5 text-xs font-bold text-[#b5dcc3] hover:border-rose-400 hover:text-rose-200"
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
              <span>External CMS</span>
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
                    Awaiting Review
                  </p>
                  <p className="font-mono-tabular mt-2 text-2xl font-bold text-amber-300">
                    {stats.pendingReview}
                  </p>
                </div>
                <div className="rounded-xl border border-white/12 bg-[#021c0d]/80 p-5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                    Approved Queue
                  </p>
                  <p className="font-mono-tabular mt-2 text-2xl font-bold text-[#d6ff4d]">
                    {stats.approvedQueue}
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
                        Use New Release to build and submit your first single, EP, or album.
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
                                    <ResolvedImage
                                      src={r.artworkUrl}
                                      alt=""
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
                    <div className="flex items-center gap-2 text-white">
                      <ShieldCheck className="h-4 w-4 text-[#d6ff4d]" aria-hidden="true" />
                      <h3 className="text-xs font-bold uppercase tracking-wider">
                        Release Spec Summary
                      </h3>
                    </div>
                    <ul className="mt-3 space-y-1.5 text-xs text-[#b5dcc3]">
                      <li>• Cover art: 3000–5000px square RGB JPG/PNG</li>
                      <li>• Audio: Stereo WAV/FLAC, 44.1kHz+, 16/24-bit</li>
                      <li>• Label review before store delivery</li>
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
                      ['pending_review', 'Review'],
                      ['approved_push', 'Approved'],
                      ['in_review', 'In Stores'],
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
                          const canEdit =
                            r.status === 'pending_review' ||
                            r.status === 'rejected' ||
                            r.status === 'failed';
                          return (
                            <tr key={r.id} className="transition-colors hover:bg-white/[0.03]">
                              <td className="px-5 py-3.5">
                                <div className="flex items-center gap-3">
                                  <ResolvedImage
                                    src={r.artworkUrl}
                                    alt={`${r.title} cover`}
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

              {/* Release Inspector Card */}
              {inspectedRelease && (
                <div className="rounded-2xl border border-[#d6ff4d]/35 bg-[#021c0d]/95 p-6">
                  <div className="flex items-start justify-between gap-4 border-b border-white/12 pb-4">
                    <div className="flex items-center gap-4">
                      <ResolvedImage
                        src={inspectedRelease.artworkUrl}
                        alt=""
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
                        Rights &amp; Credits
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
                      <ol className="space-y-1.5 text-xs text-white">
                        {inspectedRelease.trackTitles.map((t, i) => (
                          <li
                            key={i}
                            className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/25 px-3 py-1.5"
                          >
                            <span className="font-mono-tabular truncate">
                              {String(i + 1).padStart(2, '0')}. {t}
                            </span>
                            {(inspectedRelease.status === 'pending_review' ||
                              inspectedRelease.status === 'rejected' ||
                              inspectedRelease.status === 'failed' ||
                              inspectedRelease.status === 'submitted' ||
                              inspectedRelease.status === 'in_review' ||
                              inspectedRelease.status === 'live') && (
                              <button
                                type="button"
                                onClick={() => openTrackInfoFromInspector(inspectedRelease, i)}
                                className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-[#d6ff4d] hover:underline"
                              >
                                <Pencil className="h-3 w-3" aria-hidden="true" />
                                <span>Audio &amp; credits</span>
                              </button>
                            )}
                          </li>
                        ))}
                      </ol>
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap gap-2 border-t border-white/12 pt-4">
                    {(inspectedRelease.status === 'pending_review' ||
                      inspectedRelease.status === 'rejected' ||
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
                        <span>Edit &amp; Resubmit</span>
                      </button>
                    )}
                    {(inspectedRelease.status === 'pending_review' ||
                      inspectedRelease.status === 'rejected') && (
                      <button
                        type="button"
                        onClick={() => void handleDeletePending(inspectedRelease)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-rose-400/40 px-3.5 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Delete</span>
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

          {/* ── 4-STEP RELEASE WIZARD OVERLAY ──────────────────────────────── */}
          {tab === 'submit' && (
            <SubmitReleaseForm
              userId={user.uid}
              defaultArtistName={stageName || user.displayName || 'Artist'}
              editingRelease={editingRelease}
              isAdminPreview={isAdminPreview}
              onCancelEdit={() => {
                setEditingRelease(null);
                setTab('catalog');
              }}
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

          {/* ── DISTRIBUTION RULES REFERENCE ───────────────────────────────── */}
          {tab === 'rules' && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-[#d6ff4d]/30 bg-[#021c0d]/85 p-6">
                <h2 className="text-xl font-extrabold text-white">
                  Distribution &amp; Submission Guidelines
                </h2>
                <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-[#b5dcc3]">
                  Every submission is checked against these standards before label review and
                  delivery to Spotify, Apple Music, YouTube Music, and partner stores.
                </p>
              </div>
              <div className="grid gap-5 md:grid-cols-2">
                {DISTRIBUTION_RULES_REFERENCE.map((section) => (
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

          {/* ── ARTIST PROFILE ─────────────────────────────────────────────── */}
          {tab === 'profile' && (
            <form
              onSubmit={handleSaveProfile}
              className="rounded-2xl border border-white/15 bg-[#021c0d]/80 p-6 md:p-7"
            >
              <h2 className="text-xl font-extrabold text-white">Artist Profile &amp; Account Link</h2>
              <p className="mt-1 text-xs text-[#b5dcc3]">
                Your email, legal name, contact email, and payout details are isolated in a private
                record readable only by you and the label admin.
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
                    Contact / Distributor Email (Optional · Private)
                  </span>
                  <input
                    type="email"
                    maxLength={200}
                    value={spaceMediaEmail}
                    onChange={(e) => setSpaceMediaEmail(e.target.value)}
                    placeholder="name@domain.com"
                    className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                  />
                  <span className="mt-1 block text-[11px] text-[#8fc4a2]">
                    No password needed — used only for label reference and delivery updates.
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
        </main>
      </div>
      {editingTrackContext && editingTrackContext.tracks[editingTrackContext.trackIndex] && (
        <TrackInfoEditor
          userId={user.uid}
          track={editingTrackContext.tracks[editingTrackContext.trackIndex]}
          trackNumber={editingTrackContext.trackIndex + 1}
          releaseTitle={editingTrackContext.release.title}
          isPartialEdit={
            editingTrackContext.release.status === 'submitted' ||
            editingTrackContext.release.status === 'in_review' ||
            editingTrackContext.release.status === 'live'
          }
          isAdminPreview={isAdminPreview}
          saving={savingTrackInfo}
          onBack={() => setEditingTrackContext(null)}
          onSave={handleSaveInspectedTrack}
        />
      )}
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
