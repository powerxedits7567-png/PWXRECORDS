import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { ArrowUpRight } from 'lucide-react';
import AuthScreen from './components/auth/AuthScreen';
import AdminConsole from './components/dashboard/AdminConsole';
import ArtistDashboard from './components/dashboard/ArtistDashboard';
import MediaModal from './components/MediaModal';
import PreSaveSection from './components/PreSaveSection';
import UserProfilePage from './components/profile/UserProfilePage';
import PwxLogo from './components/PwxLogo';
import ReleasesSection from './components/ReleasesSection';
import VideosSection from './components/VideosSection';
import { auth, isAdminEmail } from './firebase';
import type { LookupResponse, PresaveConfig, ReleaseItem, VideoItem } from './types';

const CMS_DASHBOARD_URL = 'https://cmsdashboard.pwxglobal.co.uk/';

type AppView = 'site' | 'dashboard' | 'admin' | 'profile' | 'login';

function getRouteView(pathname: string): AppView {
  const clean = pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (clean === 'admin') return 'admin';
  if (clean === 'dashboard') return 'dashboard';
  if (clean === 'profile' || clean.startsWith('profile/')) return 'profile';
  if (clean === 'login' || clean === 'signup') return 'login';
  return 'site';
}

function getProfileUserIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/profile\/([a-zA-Z0-9_-]{1,128})\/?$/);
  return match ? match[1] : null;
}

const DEFAULT_PRESAVE: PresaveConfig = {
  title: 'Life As Is',
  artist: 'Lil Minty',
  upc: '5061081012424',
  isrc: 'UKJKF2600500',
  releaseDate: '2026-12-08',
  presaveUrl: 'https://ffm.to/c862831ef45c6973920eb53ee9c3079cedb2adfdd18b3965',
  updatedAt: '',
};

const STATIC_LOOKUP_FALLBACK: LookupResponse = {
  matched: true,
  query: {
    upc: DEFAULT_PRESAVE.upc,
    isrc: DEFAULT_PRESAVE.isrc,
  },
  release: {
    title: DEFAULT_PRESAVE.title,
    artist: DEFAULT_PRESAVE.artist,
    releaseDate: DEFAULT_PRESAVE.releaseDate,
    artworkUrl:
      'https://i.ffmcdn.com/v1/ffm-delivery-1/vkpYVZf7i28fA3uXKTCFn-o-95R2zSIi/w_1108,h_1108,c_lfill,f_jpg/link/6af1a8ff2900001200f2e139/6af1a9003800002c0008bf10_2ff87ef316d6ed769ea2d14bcbece355.jpeg.img',
    label: 'PWX Records',
    upc: DEFAULT_PRESAVE.upc,
    isrc: DEFAULT_PRESAVE.isrc,
    source: 'Feature.fm',
    links: {},
  },
  presaveOverride: DEFAULT_PRESAVE,
  sources: [],
  checkedAt: '',
};

const FALLBACK_VIDEOS: VideoItem[] = [
  {
    id: 'QyQEiPwptp4',
    title: 'Maybe Dream it - Official Music Video',
    author: 'PwMusic',
    thumbnailUrl: 'https://i.ytimg.com/vi/QyQEiPwptp4/hqdefault.jpg',
  },
  {
    id: 'sihEpebJ-vY',
    title: 'You Knew What You Were Gonna do',
    author: 'Fred Nalafair - Topic',
    thumbnailUrl: 'https://i.ytimg.com/vi/sihEpebJ-vY/hqdefault.jpg',
  },
  {
    id: 'tmRh5ufAiMY',
    title: 'When Im Not In Control',
    author: 'FMG Music - Topic',
    thumbnailUrl: 'https://i.ytimg.com/vi/tmRh5ufAiMY/hqdefault.jpg',
  },
  {
    id: 'eniDOR7egmk',
    title: 'Until We Meet Again',
    author: 'Pw Music - Topic',
    thumbnailUrl: 'https://i.ytimg.com/vi/eniDOR7egmk/hqdefault.jpg',
  },
  {
    id: 'D5q9lqX4tAw',
    title: 'EveryDay',
    author: 'PWX Records',
    thumbnailUrl: 'https://i.ytimg.com/vi/D5q9lqX4tAw/hqdefault.jpg',
  },
  {
    id: 'G6tZplZsqo4',
    title: 'The Revenge',
    author: 'PWX Records',
    thumbnailUrl: 'https://i.ytimg.com/vi/G6tZplZsqo4/hqdefault.jpg',
  },
];

function jsonpRequest(url: string): Promise<{ results?: Array<Record<string, unknown>> }> {
  return new Promise((resolve, reject) => {
    const cb = `pwx_cb_${Math.random().toString(36).slice(2)}`;
    const script = document.createElement('script');
    const win = window as unknown as Record<string, unknown>;
    const cleanup = () => {
      window.clearTimeout(timer);
      delete win[cb];
      script.remove();
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('JSONP timeout'));
    }, 8000);
    win[cb] = (data: { results?: Array<Record<string, unknown>> }) => {
      cleanup();
      resolve(data);
    };
    script.onerror = () => {
      cleanup();
      reject(new Error('JSONP error'));
    };
    script.src = `${url}${url.includes('?') ? '&' : '?'}callback=${cb}`;
    document.head.appendChild(script);
  });
}

async function fetchStaticItunesReleases(): Promise<ReleaseItem[]> {
  try {
    const data = await jsonpRequest(
      'https://itunes.apple.com/lookup?id=6823690685&entity=album&limit=50&country=gb',
    );
    return (data.results || [])
      .filter((row) => row.wrapperType === 'collection')
      .map((row) => {
        const rawName = String(row.collectionName || '');
        const title = rawName.replace(/\s*-\s*(single|ep)$/i, '').trim();
        const type = /- single$/i.test(rawName)
          ? 'Single'
          : /- ep$/i.test(rawName)
            ? 'EP'
            : Number(row.trackCount || 0) <= 3
              ? 'Single'
              : 'Album';
        return {
          id: `apple-${row.collectionId}`,
          title,
          artist: String(row.artistName || 'PWX Records'),
          type,
          date: String(row.releaseDate || '').slice(0, 10),
          artworkUrl: String(row.artworkUrl100 || '').replace('100x100bb', '600x600bb'),
          appleMusicUrl: String(row.collectionViewUrl || ''),
          appleCollectionId: Number(row.collectionId),
        };
      })
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  } catch {
    return [];
  }
}

export default function App() {
  const [view, setView] = useState<AppView>(() =>
    typeof window !== 'undefined' ? getRouteView(window.location.pathname) : 'site',
  );
  const [profileUserId, setProfileUserId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? getProfileUserIdFromPath(window.location.pathname) : null,
  );
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [presaveConfig, setPresaveConfig] = useState<PresaveConfig>(DEFAULT_PRESAVE);
  const [lookupData, setLookupData] = useState<LookupResponse>(STATIC_LOOKUP_FALLBACK);
  const [lookupLoading, setLookupLoading] = useState(true);
  const [releases, setReleases] = useState<ReleaseItem[]>([]);
  const [releasesLoading, setReleasesLoading] = useState(true);
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [videosLoading, setVideosLoading] = useState(true);
  const [selectedRelease, setSelectedRelease] = useState<ReleaseItem | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<VideoItem | null>(null);

  const isVerifiedAdmin = Boolean(
    currentUser && currentUser.emailVerified && isAdminEmail(currentUser.email),
  );

  const openDashboard = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/dashboard');
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setView('dashboard');
  }, []);

  const openProfile = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/profile');
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setProfileUserId(null);
    setView('profile');
  }, []);

  const openProfileId = useCallback((uid: string) => {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', `/profile/${encodeURIComponent(uid)}`);
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setProfileUserId(uid);
    setView('profile');
  }, []);

  const openLogin = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/login');
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setView('login');
  }, []);

  const openAdmin = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/admin');
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setView('admin');
  }, []);

  const openHome = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/');
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setView('site');
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setCurrentUser(nextUser);
    });
    return unsub;
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setView(getRouteView(window.location.pathname));
      setProfileUserId(getProfileUserIdFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const runBackgroundLookup = useCallback(async (upc: string, isrc: string) => {
    try {
      const params = new URLSearchParams();
      if (upc) params.set('upc', upc);
      if (isrc) params.set('isrc', isrc);
      const r = await fetch(`/api/lookup?${params.toString()}`);
      if (!r.ok) return;
      if (!(r.headers.get('content-type') || '').includes('application/json')) return;
      const data = (await r.json()) as LookupResponse;
      if (data.release) setLookupData(data);
      if (data.presaveOverride) setPresaveConfig(data.presaveOverride);
    } catch {
      // keep fallback lookup data
    } finally {
      setLookupLoading(false);
    }
  }, []);

  useEffect(() => {
    let activeUpc = DEFAULT_PRESAVE.upc;
    let activeIsrc = DEFAULT_PRESAVE.isrc;

    fetch('/api/presave-config')
      .then((r) => {
        const ct = r.headers.get('content-type') || '';
        return r.ok && ct.includes('application/json')
          ? (r.json() as Promise<PresaveConfig>)
          : DEFAULT_PRESAVE;
      })
      .then((cfg) => {
        setPresaveConfig(cfg);
        activeUpc = cfg.upc || DEFAULT_PRESAVE.upc;
        activeIsrc = cfg.isrc || DEFAULT_PRESAVE.isrc;
        return runBackgroundLookup(activeUpc, activeIsrc);
      })
      .catch(() => runBackgroundLookup(activeUpc, activeIsrc));

    const pollId = window.setInterval(() => {
      runBackgroundLookup(activeUpc, activeIsrc);
    }, 300000);

    fetch('/api/releases')
      .then(async (r) => {
        const ct = r.headers.get('content-type') || '';
        if (!r.ok || !ct.includes('application/json')) throw new Error('no backend');
        return (await r.json()) as { items?: ReleaseItem[] };
      })
      .then((d) => {
        const list = Array.isArray(d.items) ? d.items : [];
        if (list.length > 0) setReleases(list);
        else return fetchStaticItunesReleases().then(setReleases);
      })
      .catch(() => fetchStaticItunesReleases().then(setReleases))
      .finally(() => setReleasesLoading(false));

    fetch('/api/videos')
      .then(async (r) => {
        const ct = r.headers.get('content-type') || '';
        if (!r.ok || !ct.includes('application/json')) throw new Error('no backend');
        return (await r.json()) as { items?: VideoItem[] };
      })
      .then((d) => {
        setVideos(Array.isArray(d.items) && d.items.length > 0 ? d.items : FALLBACK_VIDEOS);
      })
      .catch(() => setVideos(FALLBACK_VIDEOS))
      .finally(() => setVideosLoading(false));

    return () => window.clearInterval(pollId);
  }, [runBackgroundLookup]);

  if (view === 'admin') {
    return <AdminConsole onBackHome={openHome} onOpenArtistDashboard={openDashboard} />;
  }

  if (view === 'dashboard') {
    return (
      <ArtistDashboard
        onBackHome={openHome}
        cmsUrl={CMS_DASHBOARD_URL}
        onOpenProfile={openProfile}
        onOpenAdmin={openAdmin}
      />
    );
  }

  if (view === 'profile') {
    return (
      <UserProfilePage
        cmsUrl={CMS_DASHBOARD_URL}
        profileUserId={profileUserId}
        onOpenProfileId={openProfileId}
        onBackHome={openHome}
        onOpenDashboard={openDashboard}
        onOpenAdmin={openAdmin}
      />
    );
  }

  if (view === 'login') {
    return (
      <AuthScreen
        initialMode={
          typeof window !== 'undefined' && window.location.pathname.toLowerCase().includes('signup')
            ? 'signup'
            : 'login'
        }
        onClose={openHome}
        onSuccess={openProfile}
        onOAuthSuccess={openProfile}
      />
    );
  }

  return (
    <div id="top" className="min-h-screen text-[#f4fff8]">
      <header className="fixed left-1/2 top-3 z-40 w-[min(1100px,calc(100%-24px))] -translate-x-1/2">
        <div className="flex h-14 items-center justify-between gap-8 rounded-2xl border border-white/15 bg-[#021c0d]/80 px-4 shadow-2xl backdrop-blur-lg md:h-16 md:px-5">
          <a href="#top" className="shrink-0 whitespace-nowrap" aria-label="PWX Records home">
            <PwxLogo className="h-7 md:h-9" />
          </a>
          <nav className="hidden items-center gap-6 md:flex" aria-label="Primary navigation">
            <a
              href="/presave"
              className="shrink-0 whitespace-nowrap text-sm font-semibold text-[#b5dcc3] transition-colors hover:text-white"
            >
              Pre-Save
            </a>
            <a
              href="/releases"
              className="shrink-0 whitespace-nowrap text-sm font-semibold text-[#b5dcc3] transition-colors hover:text-white"
            >
              Releases
            </a>
            <a
              href="/videos"
              className="shrink-0 whitespace-nowrap text-sm font-semibold text-[#b5dcc3] transition-colors hover:text-white"
            >
              Videos
            </a>
            <a
              href="/distribute"
              className="shrink-0 whitespace-nowrap text-sm font-semibold text-[#b5dcc3] transition-colors hover:text-white"
            >
              Distribute
            </a>
            <a
              href="/about"
              className="shrink-0 whitespace-nowrap text-sm font-semibold text-[#b5dcc3] transition-colors hover:text-white"
            >
              About
            </a>
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            {currentUser ? (
              <>
                <button
                  type="button"
                  onClick={openProfile}
                  className="inline-flex shrink-0 items-center whitespace-nowrap rounded-xl border border-white/15 bg-black/25 px-3 py-2 text-xs font-bold text-[#e6f7ec] transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d] md:px-3.5"
                >
                  Profile
                </button>
                {isVerifiedAdmin && (
                  <button
                    type="button"
                    onClick={openAdmin}
                    className="inline-flex shrink-0 items-center whitespace-nowrap rounded-xl border border-[#d6ff4d]/40 bg-[#d6ff4d]/10 px-3 py-2 text-xs font-bold text-[#d6ff4d] transition-colors hover:bg-[#d6ff4d]/20 md:px-3.5"
                  >
                    Admin
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={openLogin}
                className="inline-flex shrink-0 items-center whitespace-nowrap rounded-xl border border-white/15 bg-black/25 px-3 py-2 text-xs font-bold text-[#e6f7ec] transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d] md:px-3.5"
              >
                Log In
              </button>
            )}
            <button
              type="button"
              onClick={openDashboard}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#d6ff4d] px-3.5 py-2 text-xs font-extrabold text-[#05260e] transition-colors hover:bg-white md:px-4 md:text-sm"
            >
              <span>Publish Music</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main>
        <section className="relative grid min-h-[760px] place-items-center overflow-hidden px-5 pb-20 pt-32 text-center md:min-h-[840px] md:pt-36">
          <div
            aria-hidden="true"
            className="px-hero-vinyl px-vinyl-spin pointer-events-none absolute left-1/2 top-1/2 aspect-square w-[min(780px,125vw)] -translate-x-1/2 -translate-y-[52%] rounded-full opacity-50 shadow-[0_0_120px_rgba(0,0,0,0.35)]"
          />
          <div className="relative z-10 mx-auto flex max-w-3xl flex-col items-center">
            <div className="px-hero-bob">
              <PwxLogo className="w-[min(560px,84vw)]" />
            </div>
            <p className="mt-7 text-xs font-bold uppercase tracking-[0.24em] text-[#d6ff4d]">
              Music Distribution &amp; Label
            </p>
            <h1 className="mt-3 text-4xl font-extrabold tracking-tight text-white sm:text-5xl md:text-6xl">
              Release your music. Reach everywhere.
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-[#b5dcc3] sm:text-lg">
              PWX Records gives independent artists a direct way to publish music across Spotify,
              Apple Music, YouTube and more — while showcasing every release and video from our
              catalog.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={openDashboard}
                className="inline-flex min-h-[48px] items-center gap-2 whitespace-nowrap rounded-xl bg-[#d6ff4d] px-6 py-3.5 text-sm font-extrabold text-[#05260e] transition-transform hover:-translate-y-0.5 hover:bg-white"
              >
                <span>Open Artist Dashboard</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <a
                href={CMS_DASHBOARD_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[48px] items-center gap-2 whitespace-nowrap rounded-xl border border-white/15 bg-[#021c0d]/75 px-6 py-3.5 text-sm font-bold text-white transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
              >
                <span>Open Existing CMS</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          </div>
        </section>

        <PreSaveSection
          lookupData={lookupData}
          loading={lookupLoading}
          presaveConfig={presaveConfig}
        />

        <ReleasesSection
          releases={releases}
          loading={releasesLoading}
          onSelectRelease={setSelectedRelease}
        />

        <VideosSection
          videos={videos}
          loading={videosLoading}
          onSelectVideo={setSelectedVideo}
        />

        <section id="distribute" className="py-16 scroll-mt-24">
          <div className="mx-auto w-[min(1140px,calc(100%-40px))]">
            <div className="rounded-3xl border border-white/15 bg-gradient-to-br from-white/[0.08] to-white/[0.02] p-8 shadow-2xl md:p-11">
              <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
                <div className="max-w-xl">
                  <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#d6ff4d]">
                    Music Distribution
                  </p>
                  <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-white md:text-4xl">
                    Anyone can publish with PWX Records.
                  </h2>
                  <p className="mt-3 text-sm leading-relaxed text-[#b5dcc3] md:text-base">
                    Upload your singles, EPs, or albums through our artist CMS dashboard and send
                    your music out to major streaming stores worldwide.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={openDashboard}
                    className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#d6ff4d] px-6 py-3 text-sm font-extrabold text-[#05260e] transition-transform hover:-translate-y-0.5 hover:bg-white"
                  >
                    <span>Open Artist Dashboard</span>
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <a
                    href={CMS_DASHBOARD_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-white/15 bg-black/25 px-5 py-3 text-sm font-bold text-white transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
                  >
                    <span>External CMS</span>
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  </a>
                </div>
              </div>

              <div className="mt-8 grid gap-4 border-t border-white/12 pt-8 md:grid-cols-3">
                <div className="rounded-2xl border border-white/10 bg-black/20 p-5">
                  <p className="font-mono-tabular text-xs font-semibold text-[#d6ff4d]">01</p>
                  <h3 className="mt-2 text-base font-bold text-white">Submit your release</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#b5dcc3]">
                    Upload your audio, cover artwork, and track details inside the CMS dashboard.
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-5">
                  <p className="font-mono-tabular text-xs font-semibold text-[#d6ff4d]">02</p>
                  <h3 className="mt-2 text-base font-bold text-white">Delivered to stores</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#b5dcc3]">
                    Distribute across Spotify, Apple Music, YouTube Music, and other platforms.
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-5">
                  <p className="font-mono-tabular text-xs font-semibold text-[#d6ff4d]">03</p>
                  <h3 className="mt-2 text-base font-bold text-white">Manage from one place</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#b5dcc3]">
                    Keep track of your UPC/ISRC codes, release dates, and catalog status anytime.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="about" className="py-12 scroll-mt-24">
          <div className="mx-auto grid w-[min(1140px,calc(100%-40px))] gap-5 md:grid-cols-[1.2fr_1fr]">
            <div className="rounded-3xl border border-white/12 bg-[#021c0d]/60 p-8 md:p-10">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#d6ff4d]">About</p>
              <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-white md:text-4xl">
                This is PWX Records.
              </h2>
              <p className="mt-4 text-sm leading-relaxed text-[#b5dcc3] md:text-base">
                PWX Records is an open music distribution platform and record label built for
                artists and listeners. Publish your own releases through our CMS or stream the
                latest drops, music videos, and pre-saves right here.
              </p>
            </div>
            <div className="flex flex-col justify-center gap-3 rounded-3xl border border-white/12 bg-[#021c0d]/60 p-8 md:p-10">
              <p className="mb-1 text-xs font-bold uppercase tracking-[0.2em] text-[#d6ff4d]">
                Listen &amp; Publish
              </p>
              <button
                type="button"
                onClick={openDashboard}
                className="flex items-center justify-between rounded-2xl border border-[#d6ff4d]/40 bg-[#d6ff4d]/10 px-5 py-4 text-left font-bold text-[#d6ff4d] transition-all hover:translate-x-1 hover:border-[#d6ff4d] hover:bg-[#d6ff4d]/20"
              >
                <span>Artist Dashboard</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <a
                href={CMS_DASHBOARD_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-2xl border border-white/12 bg-black/25 px-5 py-4 font-bold text-white transition-all hover:translate-x-1 hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
              >
                <span>External CMS</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
              <a
                href="https://open.spotify.com/artist/4CMM7jVrzPDccSyiYJOLL0"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-2xl border border-white/12 bg-black/25 px-5 py-4 font-bold text-white transition-all hover:translate-x-1 hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
              >
                <span>Spotify</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
              <a
                href="https://music.apple.com/gb/artist/powerx-records/6823690685"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-2xl border border-white/12 bg-black/25 px-5 py-4 font-bold text-white transition-all hover:translate-x-1 hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
              >
                <span>Apple Music</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
              <a
                href="https://www.youtube.com/channel/UCqqzXWyzhuZ7PBNC1yMHXkQ"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-2xl border border-white/12 bg-black/25 px-5 py-4 font-bold text-white transition-all hover:translate-x-1 hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
              >
                <span>YouTube</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          </div>
        </section>

        <section className="pb-20 pt-4">
          <div className="mx-auto w-[min(1140px,calc(100%-40px))]">
            <div className="flex flex-col justify-between gap-6 rounded-3xl bg-gradient-to-br from-[#d6ff4d] to-[#7ee33f] p-8 text-[#05260e] md:flex-row md:items-center md:p-11">
              <div>
                <h2 className="text-3xl font-extrabold tracking-tight md:text-4xl">
                  Ready to drop your next track?
                </h2>
                <p className="mt-2 text-sm font-bold opacity-85 md:text-base">
                  Publish your music via the PWX Records CMS dashboard or follow us for new
                  releases.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={openDashboard}
                  className="inline-flex min-h-[46px] items-center gap-2 whitespace-nowrap rounded-xl bg-[#05260e] px-5 py-3 text-sm font-extrabold text-[#d6ff4d] transition-colors hover:bg-white hover:text-[#05260e]"
                >
                  <span>Open Artist Dashboard</span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <a
                  href={CMS_DASHBOARD_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[46px] items-center gap-2 whitespace-nowrap rounded-xl bg-[#05260e]/15 px-5 py-3 text-sm font-extrabold text-[#05260e] transition-colors hover:bg-[#05260e] hover:text-[#d6ff4d]"
                >
                  <span>External CMS</span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </a>
                <a
                  href="https://open.spotify.com/artist/4CMM7jVrzPDccSyiYJOLL0"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[46px] items-center gap-2 whitespace-nowrap rounded-xl bg-[#05260e]/15 px-5 py-3 text-sm font-extrabold text-[#05260e] transition-colors hover:bg-[#05260e] hover:text-[#d6ff4d]"
                >
                  <span>Follow on Spotify</span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </a>
                <a
                  href="https://www.youtube.com/channel/UCqqzXWyzhuZ7PBNC1yMHXkQ?sub_confirmation=1"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[46px] items-center gap-2 whitespace-nowrap rounded-xl bg-[#05260e]/15 px-5 py-3 text-sm font-extrabold text-[#05260e] transition-colors hover:bg-[#05260e] hover:text-[#d6ff4d]"
                >
                  <span>Subscribe</span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/12 py-12 text-xs text-[#8fc4a2]">
        <div className="mx-auto flex w-[min(1140px,calc(100%-40px))] flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <PwxLogo className="h-8" />
          <p>© {new Date().getFullYear()} PWX Records. All rights reserved.</p>
        </div>
      </footer>

      <MediaModal
        release={selectedRelease}
        video={selectedVideo}
        onClose={() => {
          setSelectedRelease(null);
          setSelectedVideo(null);
        }}
      />
    </div>
  );
}
