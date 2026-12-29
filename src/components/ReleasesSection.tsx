import { useState } from 'react';
import { ArrowUpRight, Disc3, Play } from 'lucide-react';
import type { ReleaseItem } from '../types';

interface ReleasesSectionProps {
  releases: ReleaseItem[];
  loading: boolean;
  onSelectRelease: (item: ReleaseItem) => void;
}

export default function ReleasesSection({
  releases,
  loading,
  onSelectRelease,
}: ReleasesSectionProps) {
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  return (
    <section id="releases" className="py-20 scroll-mt-24">
      <div className="mx-auto w-[min(1140px,calc(100%-40px))]">
        <div className="mb-9 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-[#d6ff4d]">
              Music
            </p>
            <h2 className="text-4xl font-extrabold tracking-tight text-[#f4fff8] md:text-5xl">
              Latest releases.
            </h2>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-[#b5dcc3] md:text-base">
            Albums and singles from PWX Records. Select any release to listen directly on the site.
          </p>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="aspect-[0.82] animate-pulse rounded-2xl border border-white/10 bg-white/[0.05]"
              />
            ))}
          </div>
        ) : releases.length === 0 ? (
          <div className="rounded-2xl border border-white/15 bg-[#021c0d]/60 p-8 text-center">
            <p className="text-sm text-[#b5dcc3]">
              Releases are currently unavailable. Stream the full catalog on Spotify.
            </p>
            <a
              href="https://open.spotify.com/artist/4CMM7jVrzPDccSyiYJOLL0"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#d6ff4d] px-5 py-2.5 text-sm font-extrabold text-[#05260e]"
            >
              <span>Open on Spotify</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {releases.map((item) => {
              const year = item.date ? item.date.slice(0, 4) : '';
              const showFallback = !item.artworkUrl || brokenImages[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectRelease(item)}
                  aria-label={`Play ${item.title}`}
                  className="group flex flex-col rounded-2xl border border-white/12 bg-[#021c0d]/60 p-3 text-left transition-all duration-200 hover:-translate-y-1 hover:border-[#d6ff4d]/55 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d6ff4d]"
                >
                  <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[#04200f]">
                    {showFallback ? (
                      <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#0a6a34] to-[#032a15] p-3 text-center">
                        <Disc3 className="mb-2 h-8 w-8 text-[#d6ff4d]" aria-hidden="true" />
                        <span className="line-clamp-2 text-xs font-bold text-white">
                          {item.title}
                        </span>
                      </div>
                    ) : (
                      <img
                        src={item.artworkUrl}
                        alt={`${item.title} cover`}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setBrokenImages((prev) => ({
                            ...prev,
                            [item.id]: true,
                          }))
                        }
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    )}
                    <span className="absolute bottom-2.5 right-2.5 grid h-10 w-10 translate-y-2 place-items-center rounded-full bg-[#d6ff4d] text-[#05260e] opacity-0 shadow-lg transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100">
                      <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                    </span>
                  </div>
                  <h3 className="mt-3 line-clamp-2 text-sm font-bold leading-snug text-white">
                    {item.title}
                  </h3>
                  <p className="mt-1 truncate text-xs text-[#b5dcc3]">
                    {year ? `${year} · ${item.type}` : item.type}
                  </p>
                </button>
              );
            })}
          </div>
        )}

        <div className="mt-7">
          <a
            href="https://open.spotify.com/artist/4CMM7jVrzPDccSyiYJOLL0"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl border border-white/15 bg-[#021c0d]/70 px-5 py-2.5 text-sm font-bold text-white transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
          >
            <span>See everything on Spotify</span>
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
}
