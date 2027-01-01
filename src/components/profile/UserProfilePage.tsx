import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import type { User } from 'firebase/auth';
import {
  collection,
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
  Award,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Disc3,
  ExternalLink,
  LayoutDashboard,
  LogOut,
  Mic,
  MoreVertical,
  Pencil,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { auth, db, isAdminEmail } from '../../firebase';
import type {
  ArtistRelease,
  OAuthSessionUser,
  UserPrivateProfile,
  UserPublicProfile,
} from '../../types';
import AuthScreen, { ensureFullUserRecords } from '../auth/AuthScreen';
import ErrorBoundary from '../ErrorBoundary';
import PwxLogo from '../PwxLogo';
import {
  compressImageToDataUrl,
  formatGbp,
  isValidHttpsUrl,
  isValidImageSrc,
  RELEASE_STATUS_META,
} from '../dashboard/constants';
import { ResolvedImage } from '../dashboard/MediaElements';

type ProfileTab = 'profile' | 'releases' | 'wallet' | 'members' | 'account';

interface UserProfilePageProps {
  cmsUrl: string;
  profileUserId?: string | null;
  onOpenProfileId?: (uid: string) => void;
  onBackHome: () => void;
  onOpenDashboard: () => void;
  onOpenAdmin: () => void;
}

type DateLike =
  | { toDate?: () => Date; seconds?: number }
  | Date
  | string
  | number
  | null
  | undefined;

function getInitial(name: string): string {
  const clean = name.trim();
  return clean ? clean.charAt(0).toUpperCase() : 'P';
}

function parseDateLike(val: DateLike): Date | null {
  if (!val) return null;
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val;
  }
  if (typeof val === 'object') {
    if (typeof val.toDate === 'function') {
      const d = val.toDate();
      if (!Number.isNaN(d.getTime())) return d;
    }
    if (typeof val.seconds === 'number') {
      const d = new Date(val.seconds * 1000);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  if (typeof val === 'string' || typeof val === 'number') {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

function formatJoinDate(docDate?: DateLike, authCreationTime?: string): string {
  const fromDoc = parseDateLike(docDate);
  if (fromDoc) {
    return fromDoc.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  const fromAuth = parseDateLike(authCreationTime);
  if (fromAuth) {
    return fromAuth.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  return 'New member';
}

function UserProfileContent({
  cmsUrl,
  profileUserId,
  onOpenProfileId,
  onBackHome,
  onOpenDashboard,
  onOpenAdmin,
}: UserProfilePageProps) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [oauthUser, setOauthUser] = useState<OAuthSessionUser | null>(null);
  const [oauthChecked, setOauthChecked] = useState(false);

  const [tab, setTab] = useState<ProfileTab>('profile');
  const [menuOpen, setMenuOpen] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [publicExists, setPublicExists] = useState(false);
  const [privateExists, setPrivateExists] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileNotFound, setProfileNotFound] = useState(false);
  const [joinTimestamp, setJoinTimestamp] = useState<DateLike>(null);

  const [stageName, setStageName] = useState('');
  const [bio, setBio] = useState('');
  const [company, setCompany] = useState('');
  const [position, setPosition] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [spotifyUrl, setSpotifyUrl] = useState('');
  const [appleMusicUrl, setAppleMusicUrl] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [twitterUrl, setTwitterUrl] = useState('');
  const [publicProfile, setPublicProfile] = useState(true);
  const [targetIsAdmin, setTargetIsAdmin] = useState(false);

  const [legalName, setLegalName] = useState('');
  const [birthdate, setBirthdate] = useState('');
  const [spaceMediaEmail, setSpaceMediaEmail] = useState('');
  const [payoutMethod, setPayoutMethod] = useState<'bank_transfer' | 'paypal' | 'wise'>(
    'bank_transfer',
  );
  const [payoutDetails, setPayoutDetails] = useState('');

  const [releases, setReleases] = useState<ArtistRelease[]>([]);
  const [directoryMembers, setDirectoryMembers] = useState<UserPublicProfile[]>([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [uploadingAsset, setUploadingAsset] = useState<'avatar' | 'banner' | null>(null);

  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const refreshOAuthSession = useCallback(async () => {
    try {
      const resp = await fetch('/api/auth/session', { credentials: 'include' });
      if (!resp.ok) {
        setOauthUser(null);
        return;
      }
      const data = (await resp.json()) as {
        authenticated?: boolean;
        user?: OAuthSessionUser | null;
      };
      setOauthUser(data.authenticated && data.user ? data.user : null);
    } catch {
      setOauthUser(null);
    } finally {
      setOauthChecked(true);
    }
  }, []);

  useEffect(() => {
    void refreshOAuthSession();
    return onAuthStateChanged(auth, (next) => {
      setUser(next);
      setAuthReady(true);
    });
  }, [refreshOAuthSession]);

  const targetUid = profileUserId || user?.uid || null;
  const isOwner = Boolean(user && targetUid && user.uid === targetUid);
  const isAdmin = Boolean(user && user.emailVerified && isAdminEmail(user.email));
  const canEdit = isOwner;

  // Reset state whenever viewing target changes so stale join dates/avatars never carry over
  useEffect(() => {
    setJoinTimestamp(null);
    setPublicExists(false);
    setPrivateExists(false);
    setTargetIsAdmin(false);
    setProfileNotFound(false);
    setError('');
    setNotice('');
    setTab('profile');
  }, [targetUid]);

  // Load target profile (works for owner, admin, AND public visitors viewing /profile/:uid)
  useEffect(() => {
    if (!authReady || !targetUid) return;
    let active = true;
    setProfileLoading(true);
    setProfileNotFound(false);

    const loadOwnerAndEnsure = async () => {
      if (isOwner && user) {
        try {
          await ensureFullUserRecords(user, true);
        } catch {
          // Will still attempt read below
        }
      }

      try {
        const snap = await getDoc(doc(db, 'users', targetUid));
        if (!active) return;
        if (snap.exists()) {
          const data = snap.data() as UserPublicProfile;
          setPublicExists(true);
          setStageName(data.stageName || (isOwner ? user?.displayName : '') || 'Member');
          setBio(data.bio || '');
          setCompany(data.company || '');
          setPosition(data.position || '');
          setAvatarUrl(data.avatarUrl || (isOwner ? user?.photoURL : '') || '');
          setBannerUrl(data.bannerUrl || '');
          setSpotifyUrl(data.spotifyUrl || '');
          setAppleMusicUrl(data.appleMusicUrl || '');
          setYoutubeUrl(data.youtubeUrl || '');
          setTwitterUrl(data.twitterUrl || '');
          setPublicProfile(typeof data.publicProfile === 'boolean' ? data.publicProfile : true);
          setTargetIsAdmin(data.isAdminBadge === true || Boolean(isOwner && isAdmin));
          setJoinTimestamp(data.createdAt ?? null);
        } else if (isOwner && user) {
          setPublicExists(false);
          setTargetIsAdmin(isAdmin);
          setStageName(user.displayName || user.email?.split('@')[0] || 'Artist');
          setBio('');
          setCompany('');
          setPosition('');
          setAvatarUrl(user.photoURL || '');
          setBannerUrl('');
          setSpotifyUrl('');
          setAppleMusicUrl('');
          setYoutubeUrl('');
          setTwitterUrl('');
          setJoinTimestamp(null);
        } else {
          setProfileNotFound(true);
        }
      } catch {
        if (!active) return;
        if (!isOwner) setProfileNotFound(true);
      } finally {
        if (active) setProfileLoading(false);
      }
    };

    void loadOwnerAndEnsure();

    if (isOwner && user) {
      getDoc(doc(db, 'users', user.uid, 'private', 'info'))
        .then((snap) => {
          if (!active) return;
          if (snap.exists()) {
            const data = snap.data() as UserPrivateProfile;
            setPrivateExists(true);
            setLegalName(data.legalName || '');
            setBirthdate(data.birthdate || '');
            setSpaceMediaEmail(data.spaceMediaEmail || '');
            setPayoutMethod(data.payoutMethod || 'bank_transfer');
            setPayoutDetails(data.payoutDetails || '');
          } else {
            setPrivateExists(false);
          }
        })
        .catch(() => {});

      const relQ = query(collection(db, 'releases'), where('ownerId', '==', user.uid), limit(50));
      const unsubRel = onSnapshot(
        relQ,
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<ArtistRelease, 'id'>) }))
            .sort((a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || ''));
          setReleases(list);
        },
        () => {},
      );

      return () => {
        active = false;
        unsubRel();
      };
    }

    setReleases([]);
    return () => {
      active = false;
    };
  }, [authReady, targetUid, isOwner, user]);

  // Load public members directory for signed-in users so they can view other profiles' pfps & banners
  useEffect(() => {
    if (!authReady || !user) {
      setDirectoryMembers([]);
      return;
    }
    const membersQ = isAdmin
      ? query(collection(db, 'users'), limit(50))
      : query(collection(db, 'users'), where('publicProfile', '==', true), limit(50));
    return onSnapshot(
      membersQ,
      (snap) => {
        setDirectoryMembers(
          snap.docs.map((d) => ({
            ...(d.data() as UserPublicProfile),
            ownerId: d.id,
          })),
        );
      },
      () => {},
    );
  }, [authReady, user, isAdmin]);

  const stats = useMemo(() => {
    const live = releases.filter((r) => r.status === 'live').length;
    const totalStreams = releases.reduce((s, r) => s + (Number(r.streams) || 0), 0);
    const totalEarnings = releases.reduce((s, r) => s + (Number(r.earningsGbp) || 0), 0);
    return { total: releases.length, live, totalStreams, totalEarnings };
  }, [releases]);

  const persistProfile = async (overrides?: Partial<UserPublicProfile>) => {
    if (!user || !isOwner) return;
    setSaving(true);
    setError('');
    setNotice('');

    const nextStage = (overrides?.stageName ?? stageName).trim().slice(0, 80) || 'Artist';
    const nextBio = (overrides?.bio ?? bio).trim().slice(0, 500);
    const nextCompany = (overrides?.company ?? company).trim().slice(0, 100);
    const nextPosition = (overrides?.position ?? position).trim().slice(0, 100);
    const nextAvatar = (overrides?.avatarUrl ?? avatarUrl).trim();
    const nextBanner = (overrides?.bannerUrl ?? bannerUrl).trim();
    const nextSpotify = (overrides?.spotifyUrl ?? spotifyUrl).trim().slice(0, 300);
    const nextApple = (overrides?.appleMusicUrl ?? appleMusicUrl).trim().slice(0, 300);
    const nextYt = (overrides?.youtubeUrl ?? youtubeUrl).trim().slice(0, 300);
    const nextTwitter = (overrides?.twitterUrl ?? twitterUrl).trim().slice(0, 300);
    const nextPublic = overrides?.publicProfile ?? publicProfile;

    if ((nextAvatar && !isValidImageSrc(nextAvatar)) || (nextBanner && !isValidImageSrc(nextBanner))) {
      setSaving(false);
      setError('Profile photo and banner must be uploaded images or valid https:// links.');
      return;
    }

    const urlChecks = [nextSpotify, nextApple, nextYt, nextTwitter];
    if (urlChecks.some((u) => u && !isValidHttpsUrl(u))) {
      setSaving(false);
      setError('All social links must start with https://');
      return;
    }

    try {
      const pubRef = doc(db, 'users', user.uid);
      const pubPayload = {
        stageName: nextStage,
        bio: nextBio,
        company: nextCompany,
        position: nextPosition,
        avatarUrl: nextAvatar,
        bannerUrl: nextBanner,
        spotifyUrl: nextSpotify,
        appleMusicUrl: nextApple,
        youtubeUrl: nextYt,
        twitterUrl: nextTwitter,
        publicProfile: nextPublic,
        ...(isAdmin ? { isAdminBadge: true } : {}),
        updatedAt: serverTimestamp(),
      };
      if (publicExists) {
        await updateDoc(pubRef, pubPayload);
      } else {
        await setDoc(pubRef, {
          ownerId: user.uid,
          ...pubPayload,
          createdAt: serverTimestamp(),
        });
        setPublicExists(true);
        const fresh = await getDoc(pubRef);
        if (fresh.exists()) {
          const freshData = fresh.data() as UserPublicProfile;
          setJoinTimestamp(freshData.createdAt ?? new Date());
        }
      }

      const privRef = doc(db, 'users', user.uid, 'private', 'info');
      const privPayload = {
        email: (user.email || '').slice(0, 200),
        legalName: legalName.trim().slice(0, 120),
        birthdate: birthdate.trim().slice(0, 20),
        spaceMediaEmail: spaceMediaEmail.trim().slice(0, 200),
        payoutMethod,
        payoutDetails: payoutDetails.trim().slice(0, 240),
        updatedAt: serverTimestamp(),
      };
      if (privateExists) {
        await updateDoc(privRef, privPayload);
      } else {
        await setDoc(privRef, {
          ownerId: user.uid,
          ...privPayload,
          createdAt: serverTimestamp(),
        });
        setPrivateExists(true);
      }

      setNotice('Profile saved.');
      setShowEditModal(false);
    } catch {
      setError('Could not save profile. Ensure your email is verified and try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleAssetUpload = async (
    kind: 'avatar' | 'banner',
    e: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user || !isOwner) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Choose a JPEG, PNG, or WEBP image.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setError('Image must be 15 MB or smaller.');
      return;
    }
    setUploadingAsset(kind);
    setError('');
    setNotice('');
    try {
      const dataUrl =
        kind === 'avatar'
          ? await compressImageToDataUrl(file, 360, 360, 120000)
          : await compressImageToDataUrl(file, 1280, 420, 260000);
      if (kind === 'avatar') setAvatarUrl(dataUrl);
      else setBannerUrl(dataUrl);
      await persistProfile(kind === 'avatar' ? { avatarUrl: dataUrl } : { bannerUrl: dataUrl });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save uploaded image.');
    } finally {
      setUploadingAsset(null);
    }
  };

  const handleCopyProfileUrl = async () => {
    if (!targetUid) return;
    const url = `${window.location.origin}/profile/${encodeURIComponent(targetUid)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      setNotice(`Profile link: ${url}`);
    }
  };

  const handleOpenMember = (uid: string) => {
    if (onOpenProfileId) {
      onOpenProfileId(uid);
    } else {
      window.history.pushState({}, '', `/profile/${encodeURIComponent(uid)}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  };

  const handleSaveForm = (e: FormEvent) => {
    e.preventDefault();
    void persistProfile();
  };

  const handleSignOut = async () => {
    if (oauthUser) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
      }).catch(() => {});
      setOauthUser(null);
    }
    if (user) {
      await signOut(auth);
    }
    onBackHome();
  };

  if (!authReady || (!profileUserId && !oauthChecked)) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-[#b5dcc3]">
        Loading profile...
      </div>
    );
  }

  // If visiting /profile without signing in (and no public profileUserId), show AuthScreen
  if (!user && !profileUserId && !oauthUser) {
    return (
      <AuthScreen
        initialMode="login"
        onClose={onBackHome}
        onSuccess={() => {}}
        onOAuthSuccess={() => void refreshOAuthSession()}
      />
    );
  }

  // Connected strictly via 3P OAuth provider (Discord, GitHub, Spotify, Facebook, Custom OAuth)
  if (!user && !profileUserId && oauthUser) {
    return (
      <div className="min-h-screen text-[#f4fff8]">
        <header className="sticky top-0 z-30 border-b border-white/12 bg-[#021c0d]/85 backdrop-blur-lg">
          <div className="mx-auto flex h-16 w-[min(1040px,calc(100%-32px))] items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onBackHome}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-black/25 px-3 text-xs font-bold text-[#b5dcc3] hover:border-[#d6ff4d] hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Site</span>
              </button>
              <PwxLogo className="h-6" />
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-400/40 px-3 text-xs font-bold text-rose-200 hover:bg-rose-500/20"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-[min(760px,calc(100%-32px))] py-12">
          <div className="rounded-2xl border border-white/15 bg-[#021c0d]/85 p-8 shadow-2xl">
            <div className="flex flex-wrap items-center gap-5">
              {oauthUser.avatarUrl && isValidHttpsUrl(oauthUser.avatarUrl) ? (
                <img
                  src={oauthUser.avatarUrl}
                  alt={oauthUser.name}
                  referrerPolicy="no-referrer"
                  className="h-20 w-20 rounded-full border-2 border-[#d6ff4d]/70 object-cover"
                />
              ) : (
                <span className="grid h-20 w-20 place-items-center rounded-full border-2 border-[#d6ff4d]/70 bg-[#05260e] text-2xl font-extrabold text-[#d6ff4d]">
                  {getInitial(oauthUser.name)}
                </span>
              )}
              <div>
                <h1 className="text-2xl font-extrabold text-white">{oauthUser.name}</h1>
                <p className="mt-1 text-xs text-[#d6ff4d]">
                  Signed in via {oauthUser.providerLabel}
                </p>
                {oauthUser.email && (
                  <p className="mt-0.5 text-xs text-[#b5dcc3]">{oauthUser.email}</p>
                )}
              </div>
            </div>

            <div className="mt-6 rounded-xl border border-white/12 bg-black/30 p-4 text-xs leading-relaxed text-[#b5dcc3]">
              Your <strong className="text-white">{oauthUser.providerLabel}</strong> session is
              active. To save releases, royalties, and a public member profile, you can
              also link a Google or email account in the Artist CMS.
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (profileNotFound && !profileLoading) {
    return (
      <div className="min-h-screen text-[#f4fff8]">
        <header className="sticky top-0 z-30 border-b border-white/12 bg-[#021c0d]/85 backdrop-blur-lg">
          <div className="mx-auto flex h-16 w-[min(1040px,calc(100%-32px))] items-center justify-between gap-4">
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-black/25 px-3 text-xs font-bold text-[#b5dcc3] hover:border-[#d6ff4d] hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Site</span>
            </button>
            <PwxLogo className="h-6" />
          </div>
        </header>
        <main className="mx-auto w-[min(600px,calc(100%-32px))] py-20 text-center">
          <h1 className="text-2xl font-extrabold text-white">Profile unavailable</h1>
          <p className="mt-2 text-sm text-[#b5dcc3]">
            This member profile is private or does not exist.
          </p>
        </main>
      </div>
    );
  }

  const displayName =
    stageName || (isOwner ? user?.displayName || user?.email?.split('@')[0] : '') || 'Member';

  const tabs: Array<{ id: ProfileTab; label: string }> = isOwner
    ? [
        { id: 'profile', label: 'Profile' },
        { id: 'releases', label: `Releases (${stats.total})` },
        { id: 'wallet', label: 'Wallet' },
        { id: 'members', label: `Members (${directoryMembers.length})` },
        { id: 'account', label: 'Account' },
      ]
    : [
        { id: 'profile', label: 'Profile' },
        ...(user ? [{ id: 'members' as const, label: `Members (${directoryMembers.length})` }] : []),
      ];

  return (
    <div className="min-h-screen text-[#f4fff8]">
      {canEdit && (
        <>
          <input
            ref={bannerInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => handleAssetUpload('banner', e)}
            className="hidden"
          />
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => handleAssetUpload('avatar', e)}
            className="hidden"
          />
        </>
      )}

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-white/12 bg-[#021c0d]/85 backdrop-blur-lg">
        <div className="mx-auto flex h-16 w-[min(1040px,calc(100%-32px))] items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-black/25 px-3 text-xs font-bold text-[#b5dcc3] hover:border-[#d6ff4d] hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Site</span>
            </button>
            <PwxLogo className="h-6" />
          </div>

          <div className="flex items-center gap-2.5">
            {isAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#d6ff4d]/50 bg-[#d6ff4d]/15 px-3 text-xs font-extrabold text-[#d6ff4d] hover:bg-[#d6ff4d] hover:text-[#05260e]"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Admin</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenDashboard}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#d6ff4d] px-3.5 text-xs font-extrabold text-[#05260e] hover:bg-white"
            >
              <LayoutDashboard className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Artist CMS</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-[min(1040px,calc(100%-32px))] py-8 pb-20">
        {error && (
          <p className="mb-4 rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-3 text-xs text-rose-100">
            {error}
          </p>
        )}
        {notice && (
          <p className="mb-4 inline-flex items-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-2.5 text-xs text-emerald-100">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>{notice}</span>
          </p>
        )}

        {/* ── BANNER CARD ──────────────────────────────────────────────── */}
        <section className="relative overflow-hidden rounded-2xl border border-white/15 bg-[#021c0d] shadow-2xl">
          {bannerUrl && isValidImageSrc(bannerUrl) ? (
            <img
              src={bannerUrl}
              alt=""
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover opacity-65"
            />
          ) : (
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_75%_120%_at_75%_40%,rgba(31,179,90,0.45)_0%,transparent_70%),linear-gradient(120deg,#032612_0%,#063d1e_55%,#02180b_100%)]" />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#021c0d]/95 via-[#021c0d]/50 to-[#021c0d]/25" />

          {/* Top-left camera button for cover banner (z-30 so it stays clickable above foreground!) */}
          {canEdit && (
            <button
              type="button"
              onClick={() => bannerInputRef.current?.click()}
              aria-label="Upload cover banner"
              title="Change cover banner"
              disabled={uploadingAsset !== null}
              className="absolute left-5 top-5 z-30 inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-white/25 bg-black/55 px-3 text-xs font-bold text-white backdrop-blur-sm transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d] disabled:opacity-50"
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">
                {uploadingAsset === 'banner' ? 'Uploading...' : 'Change banner'}
              </span>
            </button>
          )}

          {/* Top-right copy share link button */}
          <button
            type="button"
            onClick={() => void handleCopyProfileUrl()}
            className="absolute right-5 top-5 z-30 inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-white/20 bg-black/50 px-3 text-xs font-bold text-white backdrop-blur-sm transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
          >
            {copiedLink ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#d6ff4d]" aria-hidden="true" />
                <span>Link copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Copy link</span>
              </>
            )}
          </button>

          {/* Bottom-right three-dot menu */}
          {canEdit && (
            <div className="absolute bottom-5 right-5 z-30">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="Profile options"
                className="grid h-9 w-9 cursor-pointer place-items-center rounded-lg border border-white/20 bg-black/50 text-white backdrop-blur-sm hover:border-[#d6ff4d]"
              >
                <MoreVertical className="h-4 w-4" aria-hidden="true" />
              </button>
              {menuOpen && (
                <div className="absolute bottom-11 right-0 w-44 overflow-hidden rounded-xl border border-white/15 bg-[#021c0d] p-1 shadow-2xl">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setShowEditModal(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-bold text-white hover:bg-white/10"
                  >
                    <Pencil className="h-3.5 w-3.5 text-[#d6ff4d]" aria-hidden="true" />
                    Edit Profile
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenDashboard();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-bold text-white hover:bg-white/10"
                  >
                    <Disc3 className="h-3.5 w-3.5 text-[#d6ff4d]" aria-hidden="true" />
                    Artist CMS
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenAdmin();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-bold text-[#d6ff4d] hover:bg-white/10"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      Admin Console
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-bold text-rose-300 hover:bg-rose-500/15"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Foreground Avatar + Info */}
          <div className="relative z-10 flex flex-col items-start gap-5 px-6 pb-8 pt-20 sm:flex-row sm:items-end sm:px-9">
            {canEdit ? (
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                title="Change profile photo"
                disabled={uploadingAsset !== null}
                className="group relative h-24 w-24 shrink-0 cursor-pointer overflow-hidden rounded-full border-2 border-[#d6ff4d]/70 bg-[#05260e] shadow-xl sm:h-28 sm:w-28"
              >
                {avatarUrl && isValidImageSrc(avatarUrl) ? (
                  <img
                    src={avatarUrl}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="grid h-full w-full place-items-center text-3xl font-extrabold text-[#d6ff4d]">
                    {getInitial(displayName)}
                  </span>
                )}
                <span className="absolute inset-0 grid place-items-center bg-black/55 opacity-0 transition-opacity group-hover:opacity-100">
                  <Camera className="h-5 w-5 text-white" aria-hidden="true" />
                </span>
              </button>
            ) : (
              <div className="h-24 w-24 shrink-0 overflow-hidden rounded-full border-2 border-[#d6ff4d]/70 bg-[#05260e] shadow-xl sm:h-28 sm:w-28">
                {avatarUrl && isValidImageSrc(avatarUrl) ? (
                  <img
                    src={avatarUrl}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="grid h-full w-full place-items-center text-3xl font-extrabold text-[#d6ff4d]">
                    {getInitial(displayName)}
                  </span>
                )}
              </div>
            )}

            <div className="min-w-0 flex-1 pr-10">
              <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                {displayName}
              </h1>
              <p className="mt-1 text-xs font-medium text-[#b5dcc3]">
                {isOwner
                  ? `${stats.total} ${stats.total === 1 ? 'Release' : 'Releases'} · ${stats.live} Live`
                  : company || 'PWX Records Member'}
              </p>
              {bio && (
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/90">{bio}</p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span
                  title="PWX Artist"
                  className="grid h-7 w-7 place-items-center rounded-full bg-[#6d5dfc] text-white"
                >
                  <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                {(targetIsAdmin || (isOwner && isAdmin)) && (
                  <span className="inline-flex h-7 items-center gap-1 rounded-full border border-[#d6ff4d]/50 bg-[#d6ff4d]/15 px-2.5 text-[11px] font-extrabold text-[#d6ff4d]">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    Admin
                  </span>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ── UNDERLINE TAB BAR ────────────────────────────────────────── */}
        <nav
          className="mt-2 flex items-center gap-7 overflow-x-auto border-b border-white/15 px-1"
          aria-label="Profile sections"
        >
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative whitespace-nowrap py-4 text-xs font-bold transition-colors ${
                  active ? 'text-[#d6ff4d]' : 'text-[#b5dcc3] hover:text-white'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#d6ff4d]" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </nav>

        {/* ── TAB: PROFILE ─────────────────────────────────────────────── */}
        {tab === 'profile' && (
          <div className="mt-8">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/12 pb-5">
              <div>
                <h2 className="text-2xl font-extrabold text-white">Profile</h2>
                <p className="mt-1 text-xs text-[#8fc4a2]">
                  Join date:{' '}
                  {formatJoinDate(joinTimestamp, isOwner ? user?.metadata?.creationTime : undefined)}
                </p>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setShowEditModal(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/20 bg-[#021c0d]/70 px-3.5 text-xs font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Edit Profile</span>
                </button>
              )}
            </div>

            <div className="mt-7 grid gap-8 md:grid-cols-[minmax(0,1fr)_280px]">
              <div className="space-y-8">
                <section>
                  <h3 className="text-lg font-extrabold text-white">About</h3>
                  {isOwner && (
                    <p className="mt-1 text-xs text-[#8fc4a2]">
                      {stats.totalStreams.toLocaleString('en-GB')} total streams · {stats.total}{' '}
                      releases submitted · {stats.live} live on stores
                    </p>
                  )}

                  {canEdit ? (
                    <div className="mt-4 rounded-xl border border-white/12 bg-[#021c0d]/70 p-4">
                      <textarea
                        rows={4}
                        maxLength={500}
                        value={bio}
                        onChange={(e) => setBio(e.target.value)}
                        placeholder="Add a short bio or personal note..."
                        className="w-full resize-none bg-transparent text-sm text-white placeholder:text-white/35 focus:outline-none"
                      />
                      <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-3">
                        <span className="text-[11px] text-[#8fc4a2]">{bio.length}/500</span>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void persistProfile({ bio })}
                          className="h-8 rounded-lg bg-[#d6ff4d] px-3.5 text-xs font-extrabold text-[#05260e] hover:bg-white disabled:opacity-50"
                        >
                          {saving ? 'Saving...' : 'Save bio'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 rounded-xl border border-white/12 bg-[#021c0d]/70 p-4 text-sm leading-relaxed text-[#e6f7ec]">
                      {bio || 'This member has not added a bio yet.'}
                    </p>
                  )}
                </section>

                <section>
                  <h3 className="text-lg font-extrabold text-white">Badges</h3>
                  <div className="mt-3 flex flex-wrap gap-2.5">
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#021c0d]/70 px-3 py-2 text-xs font-bold text-white">
                      <Award className="h-4 w-4 text-[#d6ff4d]" aria-hidden="true" />
                      PWX Member
                    </span>
                    {isOwner && user?.emailVerified && (
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-3 py-2 text-xs font-bold text-emerald-200">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        Verified Account
                      </span>
                    )}
                    {(targetIsAdmin || (isOwner && isAdmin)) && (
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6ff4d]/45 bg-[#d6ff4d]/15 px-3 py-2 text-xs font-bold text-[#d6ff4d]">
                        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                        Admin
                      </span>
                    )}
                  </div>
                </section>
              </div>

              <aside className="space-y-5 border-white/12 md:border-l md:pl-8">
                <h3 className="text-lg font-extrabold text-white">Overview</h3>

                <div className="space-y-4 text-xs">
                  <div>
                    <p className="font-bold text-[#8fc4a2]">Company</p>
                    <p className="mt-0.5 text-sm text-white">{company || 'Not provided'}</p>
                  </div>
                  <div>
                    <p className="font-bold text-[#8fc4a2]">Position</p>
                    <p className="mt-0.5 text-sm text-white">{position || 'Not provided'}</p>
                  </div>
                  {isOwner && (
                    <div>
                      <p className="font-bold text-[#8fc4a2]">Birthdate (private)</p>
                      <p className="font-mono-tabular mt-0.5 text-sm text-white">
                        {birthdate || 'Not provided'}
                      </p>
                    </div>
                  )}
                </div>

                <div className="space-y-2.5 border-t border-white/12 pt-4 text-xs">
                  {spotifyUrl ? (
                    <a
                      href={spotifyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 font-bold text-[#d6ff4d] hover:underline"
                    >
                      <span>Spotify Artist</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <p className="text-[#8fc4a2]">Spotify: Not provided</p>
                  )}
                  {appleMusicUrl ? (
                    <a
                      href={appleMusicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 font-bold text-[#d6ff4d] hover:underline"
                    >
                      <span>Apple Music</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <p className="text-[#8fc4a2]">Apple Music: Not provided</p>
                  )}
                  {youtubeUrl ? (
                    <a
                      href={youtubeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 font-bold text-[#d6ff4d] hover:underline"
                    >
                      <span>YouTube</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <p className="text-[#8fc4a2]">YouTube: Not provided</p>
                  )}
                  {twitterUrl ? (
                    <a
                      href={twitterUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 font-bold text-[#d6ff4d] hover:underline"
                    >
                      <span>X / Twitter</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <p className="text-[#8fc4a2]">X / Twitter: Not provided</p>
                  )}
                </div>
              </aside>
            </div>
          </div>
        )}

        {/* ── TAB: MEMBERS DIRECTORY ──────────────────────────────────── */}
        {tab === 'members' && (
          <div className="mt-8 space-y-4">
            <h2 className="flex items-center gap-2 text-xl font-extrabold text-white">
              <Users className="h-5 w-5 text-[#d6ff4d]" aria-hidden="true" />
              <span>PWX Members</span>
            </h2>
            {directoryMembers.length === 0 ? (
              <p className="text-sm text-[#8fc4a2]">No public profiles yet.</p>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {directoryMembers.map((m) => (
                  <button
                    key={m.ownerId}
                    type="button"
                    onClick={() => handleOpenMember(m.ownerId)}
                    className="group overflow-hidden rounded-2xl border border-white/12 bg-[#021c0d]/85 text-left transition-colors hover:border-[#d6ff4d]"
                  >
                    <div className="relative h-24 w-full bg-[#063d1e]">
                      {m.bannerUrl && isValidImageSrc(m.bannerUrl) ? (
                        <img
                          src={m.bannerUrl}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover opacity-80"
                        />
                      ) : (
                        <div className="h-full w-full bg-[radial-gradient(ellipse_80%_120%_at_70%_40%,rgba(31,179,90,0.45)_0%,transparent_70%),linear-gradient(120deg,#032612_0%,#063d1e_55%,#02180b_100%)]" />
                      )}
                      <div className="absolute -bottom-6 left-4 h-12 w-12 overflow-hidden rounded-full border-2 border-[#021c0d] bg-[#05260e]">
                        {m.avatarUrl && isValidImageSrc(m.avatarUrl) ? (
                          <img
                            src={m.avatarUrl}
                            alt={m.stageName}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span className="grid h-full w-full place-items-center text-sm font-extrabold text-[#d6ff4d]">
                            {getInitial(m.stageName)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="px-4 pb-4 pt-8">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-extrabold text-white group-hover:text-[#d6ff4d]">
                          {m.stageName}
                        </p>
                        {m.isAdminBadge === true && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#d6ff4d]/45 bg-[#d6ff4d]/15 px-2 py-0.5 text-[10px] font-extrabold text-[#d6ff4d]">
                            <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
                            Admin
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[#8fc4a2]">
                        {m.position || m.company || 'PWX Member'}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── TAB: RELEASES ───────────────────────────────────────────── */}
        {isOwner && tab === 'releases' && (
          <div className="mt-8 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-extrabold text-white">My Releases</h2>
              <button
                type="button"
                onClick={onOpenDashboard}
                className="text-xs font-bold text-[#d6ff4d] hover:underline"
              >
                Manage in Artist CMS →
              </button>
            </div>
            {releases.length === 0 ? (
              <div className="rounded-2xl border border-white/12 bg-[#021c0d]/70 p-8 text-center">
                <Disc3 className="mx-auto h-9 w-9 text-[#8fc4a2]/60" aria-hidden="true" />
                <p className="mt-3 text-sm font-bold text-white">No releases yet</p>
                <button
                  type="button"
                  onClick={onOpenDashboard}
                  className="mt-4 h-9 rounded-lg bg-[#d6ff4d] px-4 text-xs font-extrabold text-[#05260e]"
                >
                  Submit your first release
                </button>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {releases.map((r) => {
                  const meta = RELEASE_STATUS_META[r.status];
                  return (
                    <div
                      key={r.id}
                      className="flex items-center gap-4 rounded-xl border border-white/12 bg-[#021c0d]/75 p-4"
                    >
                      <ResolvedImage
                        src={r.artworkUrl}
                        alt=""
                        className="h-14 w-14 shrink-0 rounded-lg object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-white">{r.title}</p>
                        <p className="truncate text-xs text-[#8fc4a2]">{r.artistName}</p>
                        <p className={`mt-1 text-[11px] font-bold ${meta.colorClass}`}>
                          {meta.label}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── TAB: WALLET ─────────────────────────────────────────────── */}
        {isOwner && tab === 'wallet' && (
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-white/12 bg-[#021c0d]/75 p-6">
              <Wallet className="h-5 w-5 text-[#d6ff4d]" aria-hidden="true" />
              <p className="mt-3 text-xs font-bold uppercase tracking-wider text-[#8fc4a2]">
                Lifetime Royalties
              </p>
              <p className="font-mono-tabular mt-1 text-3xl font-extrabold text-white">
                {formatGbp(stats.totalEarnings)}
              </p>
            </div>
            <div className="rounded-2xl border border-white/12 bg-[#021c0d]/75 p-6">
              <Disc3 className="h-5 w-5 text-[#d6ff4d]" aria-hidden="true" />
              <p className="mt-3 text-xs font-bold uppercase tracking-wider text-[#8fc4a2]">
                Total Streams
              </p>
              <p className="font-mono-tabular mt-1 text-3xl font-extrabold text-[#d6ff4d]">
                {stats.totalStreams.toLocaleString('en-GB')}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenDashboard}
              className="h-11 rounded-xl bg-[#d6ff4d] px-5 text-xs font-extrabold text-[#05260e] hover:bg-white sm:col-span-2 sm:w-fit"
            >
              Open Royalties &amp; Payouts in CMS
            </button>
          </div>
        )}

        {/* ── TAB: ACCOUNT ────────────────────────────────────────────── */}
        {isOwner && user && tab === 'account' && (
          <div className="mt-8 max-w-xl space-y-4 rounded-2xl border border-white/12 bg-[#021c0d]/75 p-6">
            <div>
              <p className="text-xs font-bold text-[#8fc4a2]">Signed-in Email</p>
              <p className="mt-0.5 text-sm font-bold text-white">{user.email}</p>
            </div>
            <div>
              <p className="text-xs font-bold text-[#8fc4a2]">Profile visibility</p>
              <p className="mt-0.5 text-sm text-white">
                {publicProfile ? 'Public member profile enabled' : 'Private profile'}
              </p>
            </div>
            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                onClick={onOpenDashboard}
                className="h-10 rounded-lg bg-[#d6ff4d] px-4 text-xs font-extrabold text-[#05260e] hover:bg-white"
              >
                Artist CMS
              </button>
              <a
                href={cmsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/20 px-4 text-xs font-bold text-white hover:border-[#d6ff4d]"
              >
                <span>External CMS</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
              {isAdmin && (
                <button
                  type="button"
                  onClick={onOpenAdmin}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#d6ff4d]/50 bg-[#d6ff4d]/15 px-4 text-xs font-extrabold text-[#d6ff4d]"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Open Admin Console</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="h-10 rounded-lg border border-rose-400/40 px-4 text-xs font-bold text-rose-200 hover:bg-rose-500/20"
              >
                Sign Out
              </button>
            </div>
          </div>
        )}
      </main>

      {/* ── EDIT PROFILE MODAL ───────────────────────────────────────────── */}
      {canEdit && showEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSaveForm}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-white/15 bg-[#021c0d] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/12 pb-4">
              <h2 className="text-lg font-extrabold text-white">Edit Profile</h2>
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                aria-label="Close edit profile"
                className="grid h-8 w-8 place-items-center rounded-lg border border-white/15 text-[#b5dcc3] hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="block sm:col-span-2">
                <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">Display name</span>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={stageName}
                  onChange={(e) => setStageName(e.target.value)}
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">Company</span>
                <input
                  type="text"
                  maxLength={100}
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="PowerX Records"
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">Position</span>
                <input
                  type="text"
                  maxLength={100}
                  value={position}
                  onChange={(e) => setPosition(e.target.value)}
                  placeholder="CMS Management"
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">
                  Birthdate (private)
                </span>
                <input
                  type="date"
                  value={birthdate}
                  onChange={(e) => setBirthdate(e.target.value)}
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">
                  Legal name (private)
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <div className="sm:col-span-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#b5dcc3]">Avatar / Profile Photo</span>
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={uploadingAsset !== null}
                    className="text-[11px] font-bold text-[#d6ff4d] hover:underline"
                  >
                    Upload file
                  </button>
                </div>
                <input
                  type="text"
                  maxLength={350000}
                  value={avatarUrl.startsWith('data:') ? '' : avatarUrl}
                  onChange={(e) => setAvatarUrl(e.target.value)}
                  placeholder={avatarUrl.startsWith('data:') ? 'Uploaded photo saved (paste URL to replace)' : 'https://...'}
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#b5dcc3]">Banner Image</span>
                  <button
                    type="button"
                    onClick={() => bannerInputRef.current?.click()}
                    disabled={uploadingAsset !== null}
                    className="text-[11px] font-bold text-[#d6ff4d] hover:underline"
                  >
                    Upload file
                  </button>
                </div>
                <input
                  type="text"
                  maxLength={350000}
                  value={bannerUrl.startsWith('data:') ? '' : bannerUrl}
                  onChange={(e) => setBannerUrl(e.target.value)}
                  placeholder={bannerUrl.startsWith('data:') ? 'Uploaded banner saved (paste URL to replace)' : 'https://...'}
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                />
              </div>

              <label className="block">
                <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">Spotify URL</span>
                <input
                  type="url"
                  maxLength={300}
                  value={spotifyUrl}
                  onChange={(e) => setSpotifyUrl(e.target.value)}
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">
                  Apple Music URL
                </span>
                <input
                  type="url"
                  maxLength={300}
                  value={appleMusicUrl}
                  onChange={(e) => setAppleMusicUrl(e.target.value)}
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">YouTube URL</span>
                <input
                  type="url"
                  maxLength={300}
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-bold text-[#b5dcc3]">X / Twitter URL</span>
                <input
                  type="url"
                  maxLength={300}
                  value={twitterUrl}
                  onChange={(e) => setTwitterUrl(e.target.value)}
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-white sm:col-span-2">
                <input
                  type="checkbox"
                  checked={publicProfile}
                  onChange={(e) => setPublicProfile(e.target.checked)}
                  className="h-4 w-4 accent-[#d6ff4d]"
                />
                <span>Make my profile public (visitors can see my pfp, banner, bio &amp; socials)</span>
              </label>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5 border-t border-white/12 pt-4">
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="h-10 rounded-lg border border-white/20 px-4 text-xs font-bold text-[#b5dcc3] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-10 rounded-lg bg-[#d6ff4d] px-5 text-xs font-extrabold text-[#05260e] hover:bg-white disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function UserProfilePage(props: UserProfilePageProps) {
  return (
    <ErrorBoundary>
      <UserProfileContent {...props} />
    </ErrorBoundary>
  );
}
