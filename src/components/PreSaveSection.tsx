import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Disc3, ExternalLink } from 'lucide-react';
import type { LookupResponse, PresaveConfig } from '../types';

function zonedMidnight(dateStr: string, timeZone = 'Europe/London'): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const desired = Date.UTC(y, m - 1, d, 0, 0, 0);
  let guess = desired;

  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(guess));
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const represented = Date.UTC(
      Number(map.year),
      Number(map.month) - 1,
      Number(map.day),
      Number(map.hour),
      Number(map.minute),
      Number(map.second),
    );
    guess += desired - represented;
  }

  return guess;
}

interface PreSaveSectionProps {
  lookupData: LookupResponse | null;
  loading: boolean;
  presaveConfig: PresaveConfig;
}

export default function PreSaveSection({
  lookupData,
  loading,
  presaveConfig,
}: PreSaveSectionProps) {
  const [now, setNow] = useState(() => Date.now());
  const [artFailed, setArtFailed] = useState(false);

  const liveMatch = lookupData?.release ?? null;
  const title = liveMatch?.title || presaveConfig.title || 'Life As Is';
  const artist = liveMatch?.artist || presaveConfig.artist || 'PWX Records';
  const releaseDate = liveMatch?.releaseDate || presaveConfig.releaseDate || '';
  const artworkUrl = !artFailed ? liveMatch?.artworkUrl || '' : '';

  useEffect(() => {
    setArtFailed(false);
  }, [liveMatch?.artworkUrl]);

  const hasValidDate = /^\d{4}-\d{2}-\d{2}$/.test(releaseDate);
  const targetMs = useMemo(
    () => (hasValidDate ? zonedMidnight(releaseDate) : null),
    [hasValidDate, releaseDate],
  );

  useEffect(() => {
    if (!targetMs) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [targetMs]);

  const countdown = useMemo(() => {
    if (!targetMs) return null;
    const left = targetMs - now;
    if (left <= 0) {
      return {
        days: '00',
        hours: '00',
        minutes: '00',
        seconds: '00',
        reached: true,
      };
    }
    return {
      days: String(Math.floor(left / 86400000)).padStart(2, '0'),
      hours: String(Math.floor(left / 3600000) % 24).padStart(2, '0'),
      minutes: String(Math.floor(left / 60000) % 60).padStart(2, '0'),
      seconds: String(Math.floor(left / 1000) % 60).padStart(2, '0'),
      reached: false,
    };
  }, [targetMs, now]);

  const spotifyQuery = encodeURIComponent(`${title} ${artist}`);
  const primaryHref =
    liveMatch?.links.spotify ||
    liveMatch?.links.appleMusic ||
    presaveConfig.presaveUrl ||
    (countdown?.reached
      ? `https://open.spotify.com/search/${spotifyQuery}`
      : 'https://open.spotify.com/artist/4CMM7jVrzPDccSyiYJOLL0');

  const primaryLabel = liveMatch?.links.spotify
    ? 'Listen on Spotify'
    : liveMatch?.links.appleMusic
      ? 'Open on Apple Music'
      : presaveConfig.presaveUrl
        ? 'Pre-Save Release'
        : countdown?.reached
          ? 'Find on Spotify'
          : 'Follow on Spotify';

  const secondaryHref =
    liveMatch?.links.appleMusic || 'https://music.apple.com/gb/artist/powerx-records/6823690685';
  const secondaryLabel = liveMatch?.links.appleMusic ? 'Open on Apple Music' : 'Apple Music';

  const formattedDropDate = targetMs
    ? new Date(targetMs).toLocaleDateString('en-GB', {
        timeZone: 'Europe/London',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : '';

  let statusMessage = 'Checking upcoming release details...';
  if (!loading) {
    if (countdown?.reached) {
      statusMessage = `Released ${formattedDropDate} · Available across streaming platforms.`;
    } else if (countdown && formattedDropDate) {
      statusMessage = `Countdown to ${formattedDropDate} at 00:00 (UK time).`;
    } else if (liveMatch) {
      statusMessage = 'Release found · Waiting for confirmed release timing.';
    } else {
      statusMessage =
        'Upcoming release — countdown starts automatically as soon as stores publish the drop date.';
    }
  }

  return (
    <section id="presave" className="py-20 md:py-24 scroll-mt-24">
      <div className="mx-auto w-[min(1140px,calc(100%-40px))]">
        <div className="mb-9 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-[#d6ff4d]">
              New Release
            </p>
            <h2 className="text-4xl font-extrabold tracking-tight text-[#f4fff8] md:text-5xl">
              {title} — Pre-Save.
            </h2>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-[#b5dcc3] md:text-base">
            A new release from PWX Records.
          </p>
        </div>

        <div className="grid items-stretch gap-8 rounded-3xl border border-white/15 bg-gradient-to-br from-white/[0.08] to-white/[0.02] p-6 shadow-2xl md:grid-cols-[minmax(260px,0.86fr)_minmax(0,1.14fr)] md:gap-12 md:p-11">
          <div className="relative mx-auto flex aspect-square w-full max-w-[390px] items-center justify-center overflow-hidden rounded-2xl bg-[#08090e] shadow-xl">
            {artworkUrl ? (
              <img
                src={artworkUrl}
                alt={`${title} release artwork`}
                referrerPolicy="no-referrer"
                onError={() => setArtFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div
                aria-label={`Original ${title} release artwork design`}
                className="px-presave-fallback relative flex h-full w-full items-center justify-center overflow-hidden text-center"
              >
                <div className="pointer-events-none absolute aspect-square w-[74%] rounded-full border border-white/20 shadow-[0_0_0_14px_rgba(255,255,255,0.025),0_0_0_34px_rgba(255,255,255,0.025)]" />
                <div className="pointer-events-none absolute aspect-square w-[16%] rounded-full border-4 border-white/20 bg-[#0b0b10]" />
                <div className="relative z-10 px-6 drop-shadow-[0_3px_18px_rgba(0,0,0,0.9)]">
                  <span className="mb-3 block text-[10px] font-semibold uppercase tracking-[0.34em] text-[#f6c98d]">
                    PWX Records presents
                  </span>
                  <strong className="block font-['Outfit'] text-4xl font-extrabold uppercase leading-[0.94] tracking-tight text-white sm:text-5xl">
                    {title}
                  </strong>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col justify-center">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#d6ff4d]">
              {countdown?.reached ? 'Out Now' : 'Coming Soon'}
            </p>
            <h3 className="mt-2.5 text-3xl font-extrabold tracking-tight text-white sm:text-4xl md:text-5xl">
              {title}.
            </h3>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#b5dcc3] sm:text-base">
              {liveMatch
                ? `A release by ${artist}${liveMatch.label ? ` · ${liveMatch.label}` : ''}. Stream or save it on your favourite platform.`
                : 'Get ready for the next release from PWX Records. Follow on Spotify and Apple Music so it lands in your library the moment it drops.'}
            </p>

            <div
              className="mt-7 grid max-w-lg grid-cols-4 gap-2.5 sm:gap-3"
              aria-label="Release countdown"
            >
              {[
                { label: 'Days', value: countdown ? countdown.days : '--' },
                { label: 'Hours', value: countdown ? countdown.hours : '--' },
                { label: 'Minutes', value: countdown ? countdown.minutes : '--' },
                { label: 'Seconds', value: countdown ? countdown.seconds : '--' },
              ].map((unit) => (
                <div
                  key={unit.label}
                  className="rounded-xl border border-white/15 bg-black/25 px-2 py-3.5 text-center"
                >
                  <span className="font-mono-tabular block text-2xl font-bold leading-none tracking-tight text-white sm:text-4xl">
                    {unit.value}
                  </span>
                  <span className="mt-2 block text-[10px] font-semibold uppercase tracking-[0.16em] text-[#b5dcc3]">
                    {unit.label}
                  </span>
                </div>
              ))}
            </div>

            <p className="mt-3 text-xs text-[#b5dcc3]" aria-live="polite">
              {statusMessage}
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <a
                href={primaryHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[46px] items-center gap-2 whitespace-nowrap rounded-xl bg-[#d6ff4d] px-6 py-3 text-sm font-extrabold text-[#05260e] transition-transform hover:-translate-y-0.5 hover:bg-white"
              >
                <Disc3 className="h-4 w-4" aria-hidden="true" />
                <span>{primaryLabel}</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
              <a
                href={secondaryHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[46px] items-center gap-2 whitespace-nowrap rounded-xl border border-white/20 bg-black/25 px-5 py-3 text-sm font-bold text-white transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
              >
                <span>{secondaryLabel}</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
