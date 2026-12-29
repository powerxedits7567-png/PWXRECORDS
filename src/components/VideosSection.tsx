import { useState } from 'react';
import { ArrowUpRight, Film, Play } from 'lucide-react';
import type { VideoItem } from '../types';

interface VideosSectionProps {
  videos: VideoItem[];
  loading: boolean;
  onSelectVideo: (video: VideoItem) => void;
}

export default function VideosSection({
  videos,
  loading,
  onSelectVideo,
}: VideosSectionProps) {
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({});

  return (
    <section id="videos" className="py-14 scroll-mt-24">
      <div className="mx-auto w-[min(1140px,calc(100%-40px))]">
        <div className="mb-9 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-[#d6ff4d]">
              Watch
            </p>
            <h2 className="text-4xl font-extrabold tracking-tight text-[#f4fff8] md:text-5xl">
              Latest videos.
            </h2>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-[#b5dcc3] md:text-base">
            Official music videos and audio visualizers from the PWX Records YouTube channel.
          </p>
        </div>

        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="aspect-[1.45] animate-pulse rounded-2xl border border-white/10 bg-white/[0.05]"
              />
            ))}
          </div>
        ) : videos.length === 0 ? (
          <div className="overflow-hidden rounded-2xl border border-white/15 bg-black/30">
            <iframe
              title="PWX Records on YouTube"
              loading="lazy"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
              src="https://www.youtube.com/embed/QyQEiPwptp4"
              className="aspect-video w-full border-0"
            />
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {videos.map((v) => {
              const showFallback = !v.thumbnailUrl || brokenThumbs[v.id];
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => onSelectVideo(v)}
                  aria-label={`Watch ${v.title}`}
                  className="group flex flex-col rounded-2xl border border-white/12 bg-[#021c0d]/60 p-3 text-left transition-all duration-200 hover:-translate-y-1 hover:border-[#d6ff4d]/55 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d6ff4d]"
                >
                  <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-[#04200f]">
                    {showFallback ? (
                      <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#0a6a34] to-[#032a15] p-4 text-center">
                        <Film className="mb-2 h-8 w-8 text-[#d6ff4d]" aria-hidden="true" />
                        <span className="line-clamp-2 text-xs font-bold text-white">
                          {v.title}
                        </span>
                      </div>
                    ) : (
                      <img
                        src={v.thumbnailUrl}
                        alt={v.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setBrokenThumbs((prev) => ({
                            ...prev,
                            [v.id]: true,
                          }))
                        }
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    )}
                    <span className="absolute left-1/2 top-1/2 grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 scale-90 place-items-center rounded-full bg-[#d6ff4d] text-[#05260e] opacity-90 shadow-lg transition-transform duration-200 group-hover:scale-100 group-hover:opacity-100">
                      <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                    </span>
                  </div>
                  <h3 className="mt-3 line-clamp-2 text-sm font-bold leading-snug text-white">
                    {v.title}
                  </h3>
                  <p className="mt-1 truncate text-xs text-[#b5dcc3]">{v.author}</p>
                </button>
              );
            })}
          </div>
        )}

        <div className="mt-7">
          <a
            href="https://www.youtube.com/channel/UCqqzXWyzhuZ7PBNC1yMHXkQ"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl border border-white/15 bg-[#021c0d]/70 px-5 py-2.5 text-sm font-bold text-white transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
          >
            <span>Visit the channel</span>
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
}
