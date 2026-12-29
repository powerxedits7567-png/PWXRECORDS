import { useEffect, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import type { ReleaseItem, TrackItem, VideoItem } from '../types';

interface MediaModalProps {
  release: ReleaseItem | null;
  video: VideoItem | null;
  onClose: () => void;
}

export default function MediaModal({ release, video, onClose }: MediaModalProps) {
  const [tracks, setTracks] = useState<TrackItem[]>([]);
  const [loadingTracks, setLoadingTracks] = useState(false);

  const isOpen = Boolean(release || video);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!release?.appleCollectionId) {
      setTracks([]);
      return;
    }

    let active = true;
    setLoadingTracks(true);

    fetch(`/api/album-tracks?collectionId=${encodeURIComponent(String(release.appleCollectionId))}`)
      .then(async (r) => {
        const ct = r.headers.get('content-type') || '';
        if (!r.ok || !ct.includes('application/json')) throw new Error('no backend');
        return (await r.json()) as { tracks?: TrackItem[] };
      })
      .then((data) => {
        if (active) setTracks(Array.isArray(data.tracks) ? data.tracks : []);
      })
      .catch(() => {
        const cb = `pwx_trk_${Math.random().toString(36).slice(2)}`;
        const script = document.createElement('script');
        const win = window as unknown as Record<string, unknown>;
        const cleanup = () => {
          delete win[cb];
          script.remove();
        };

        win[cb] = (d: { results?: Array<Record<string, unknown>> }) => {
          cleanup();
          if (!active) return;
          const mapped: TrackItem[] = (d.results || [])
            .filter((x) => x.wrapperType === 'track' && typeof x.previewUrl === 'string')
            .map((x) => ({
              id: Number(x.trackId),
              title: String(x.trackName || ''),
              artist: String(x.artistName || ''),
              previewUrl: String(x.previewUrl || ''),
              durationMs: Number(x.trackTimeMillis || 0),
            }));
          setTracks(mapped);
          setLoadingTracks(false);
        };

        script.onerror = () => {
          cleanup();
          if (active) {
            setTracks([]);
            setLoadingTracks(false);
          }
        };

        script.src = `https://itunes.apple.com/lookup?id=${encodeURIComponent(String(release.appleCollectionId))}&entity=song&country=gb&limit=50&callback=${cb}`;
        document.head.appendChild(script);
      })
      .finally(() => {
        if (active) setLoadingTracks(false);
      });

    return () => {
      active = false;
    };
  }, [release?.appleCollectionId]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={video ? video.title : release?.title || 'Media Player'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#011008]/90 p-5 backdrop-blur-md"
    >
      {video ? (
        <div className="relative w-full max-w-4xl">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close player"
            className="absolute -top-11 right-0 grid h-9 w-9 place-items-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="aspect-video w-full overflow-hidden rounded-2xl bg-black shadow-2xl">
            <iframe
              title={video.title}
              src={`https://www.youtube.com/embed/${encodeURIComponent(video.id)}?autoplay=1&rel=0&playsinline=1`}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              className="h-full w-full border-0"
            />
          </div>
          <div className="mt-3 flex items-center justify-between gap-4 text-xs">
            <span className="truncate font-semibold text-white">{video.title}</span>
            <a
              href={`https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 font-bold text-[#d6ff4d] hover:underline"
            >
              <span>Open on YouTube</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
        </div>
      ) : release ? (
        <div className="relative max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-white/15 bg-[#032110] p-6 shadow-2xl">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#d6ff4d]">
                {release.type} {release.date ? `· ${release.date.slice(0, 4)}` : ''}
              </p>
              <h3 className="mt-1 text-2xl font-extrabold text-white">{release.title}</h3>
              <p className="mt-0.5 text-sm text-[#b5dcc3]">{release.artist}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close player"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {release.spotifyPath && (
            <div className="mt-5 overflow-hidden rounded-xl border border-white/10 bg-black/40">
              <iframe
                title={`${release.title} on Spotify`}
                src={`https://open.spotify.com/embed/${release.spotifyPath}?utm_source=generator&theme=0`}
                allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                loading="lazy"
                className="h-[352px] w-full border-0"
              />
            </div>
          )}

          {loadingTracks && (
            <p className="mt-4 text-xs text-[#b5dcc3]">Loading track previews...</p>
          )}

          {!loadingTracks && tracks.length > 0 && (
            <div className="mt-5">
              <h4 className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-[#b5dcc3]">
                30-Second Apple Music Previews
              </h4>
              <div className="divide-y divide-white/10">
                {tracks.map((track, idx) => (
                  <div key={track.id} className="py-2.5">
                    <p className="mb-1.5 text-xs font-semibold text-white">
                      {idx + 1}. {track.title}
                    </p>
                    <audio controls preload="none" src={track.previewUrl} className="h-9 w-full" />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="mt-5 flex flex-wrap gap-3 border-t border-white/10 pt-4">
            {release.appleMusicUrl && (
              <a
                href={release.appleMusicUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#d6ff4d] px-4 py-2 text-xs font-extrabold text-[#05260e] hover:bg-white"
              >
                <span>Open on Apple Music</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
            <a
              href={`https://open.spotify.com/search/${encodeURIComponent(`${release.title} ${release.artist}`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 px-4 py-2 text-xs font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
            >
              <span>Search on Spotify</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      ) : null}
    </div>
  );
}
