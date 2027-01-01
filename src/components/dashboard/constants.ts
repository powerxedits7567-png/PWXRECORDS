import type { PayoutMethod, PayoutStatus, ReleaseStatus } from '../../types';

export const LOCKED_LABEL = 'PWXRecords Music Distribution';

export function getReleaseYear(releaseDate: string): string {
  const match = /^(\d{4})-\d{2}-\d{2}$/.exec(releaseDate.trim());
  return match ? match[1] : String(new Date().getFullYear());
}

export function getLockedPLine(releaseDate: string): string {
  return `℗ ${getReleaseYear(releaseDate)} ${LOCKED_LABEL}`;
}

export function getLockedCLine(releaseDate: string): string {
  return `© ${getReleaseYear(releaseDate)} ${LOCKED_LABEL}`;
}

export const RELEASE_STATUS_META: Record<
  ReleaseStatus,
  { label: string; colorClass: string; dotClass: string }
> = {
  pending_review: {
    label: 'Awaiting Review',
    colorClass: 'text-amber-300',
    dotClass: 'bg-amber-300',
  },
  approved_push: {
    label: 'Approved · Queued',
    colorClass: 'text-[#d6ff4d]',
    dotClass: 'bg-[#d6ff4d]',
  },
  pushing: {
    label: 'Delivering to Stores',
    colorClass: 'text-sky-300',
    dotClass: 'bg-sky-300',
  },
  submitted: {
    label: 'Submitted',
    colorClass: 'text-emerald-300',
    dotClass: 'bg-emerald-300',
  },
  in_review: {
    label: 'In Store Review',
    colorClass: 'text-amber-200',
    dotClass: 'bg-amber-200',
  },
  live: {
    label: 'Live on Stores',
    colorClass: 'text-[#4ade80]',
    dotClass: 'bg-[#4ade80]',
  },
  rejected: {
    label: 'Rejected',
    colorClass: 'text-rose-300',
    dotClass: 'bg-rose-400',
  },
  failed: {
    label: 'Upload Failed',
    colorClass: 'text-rose-300',
    dotClass: 'bg-rose-400',
  },
  takedown_requested: {
    label: 'Takedown Pending',
    colorClass: 'text-orange-300',
    dotClass: 'bg-orange-300',
  },
  taken_down: {
    label: 'Taken Down',
    colorClass: 'text-slate-400',
    dotClass: 'bg-slate-400',
  },
};

export const PAYOUT_STATUS_META: Record<
  PayoutStatus,
  { label: string; colorClass: string; dotClass: string }
> = {
  requested: { label: 'Requested', colorClass: 'text-[#d6ff4d]', dotClass: 'bg-[#d6ff4d]' },
  approved: { label: 'Approved', colorClass: 'text-sky-300', dotClass: 'bg-sky-300' },
  paid: { label: 'Paid', colorClass: 'text-[#4ade80]', dotClass: 'bg-[#4ade80]' },
  rejected: { label: 'Rejected', colorClass: 'text-rose-300', dotClass: 'bg-rose-400' },
};

export const PAYOUT_METHOD_LABELS: Record<PayoutMethod, string> = {
  bank_transfer: 'Bank Transfer',
  paypal: 'PayPal',
  wise: 'Wise',
};

export const GENRES = [
  'Hip-Hop / Rap',
  'Pop',
  'R&B / Soul',
  'Electronic',
  'Afrobeats',
  'UK Drill / Grime',
  'Rock / Indie',
  'Dance',
  'Acoustic',
  'Jazz',
  'Classical',
  'Other',
];

export const LANGUAGES = [
  'English',
  'Instrumental',
  'Spanish',
  'French',
  'German',
  'Portuguese',
  'Italian',
  'Arabic',
  'Hindi',
  'Japanese',
  'Korean',
  'Other',
];

export const STREAMING_STORES: string[] = [
  'Spotify',
  'Apple Music',
  'iTunes',
  'Amazon Music',
  'YouTube Music',
  'Deezer',
  'TIDAL',
  'Pandora',
  'Qobuz',
  'SoundCloud',
  'Audiomack',
  'Napster',
  'iHeartRadio',
  'Anghami',
  'Boomplay',
  'JioSaavn',
  'Gaana',
  'Wynk Music',
  'KKBOX',
  'LINE Music',
  'Melon',
  'Genie',
  'FLO',
  'Bugs',
  'NetEase Cloud Music',
  'QQ Music',
  'Kugou Music',
  'Kuwo Music',
  'Claro Música',
  'Beatport',
  'Traxsource',
  'Juno Download',
  '7digital',
  'MediaNet',
];

export const SOCIAL_PLATFORMS: string[] = [
  'TikTok',
  'Instagram & Facebook (Meta)',
  'YouTube Shorts',
  'Snapchat',
  'CapCut',
  'Twitch',
  'Peloton',
  'Roblox',
];

export const ALL_PLATFORMS: string[] = [...STREAMING_STORES, ...SOCIAL_PLATFORMS];

export function isValidHttpsUrl(value: string): boolean {
  if (!value.startsWith('https://')) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.hostname.length > 0;
  } catch {
    return false;
  }
}

const RASTER_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export function isValidImageSrc(value: string): boolean {
  if (!value) return false;
  if (value.startsWith('https://')) return isValidHttpsUrl(value);
  return value.length <= 350000 && RASTER_DATA_URL_RE.test(value);
}

export function compressImageToDataUrl(
  file: File,
  maxWidth: number,
  maxHeight: number,
  maxChars = 240000,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxWidth / img.width, maxHeight / img.height);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Could not process image.');
        ctx.drawImage(img, 0, 0, w, h);

        let quality = 0.82;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > maxChars && quality > 0.35) {
          quality -= 0.12;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        if (dataUrl.length > maxChars) {
          reject(new Error('Image is still too large after compression. Try a smaller image.'));
          return;
        }
        resolve(dataUrl);
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Could not compress image.'));
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read the selected image file.'));
    };
    img.src = objectUrl;
  });
}

export function formatGbp(amount: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
  }).format(Number.isFinite(amount) ? amount : 0);
}

export function formatDateTime(ts?: { toDate?: () => Date } | null): string {
  if (!ts || typeof ts.toDate !== 'function') return 'Just now';
  return ts.toDate().toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ARTIST_ROLES: Array<'Primary Artist' | 'Featured Artist' | 'Remixer' | 'With'> = [
  'Primary Artist',
  'Featured Artist',
  'Remixer',
  'With',
];

export const MANDATORY_CONTRIBUTOR_ROLES: string[] = ['Composer', 'Producer', 'Lyricist'];

export const CONTRIBUTOR_ROLES: string[] = [
  'Producer',
  'Composer',
  'Lyricist',
  'Vocals',
  'Background Vocals',
  'Rap',
  'Guitar',
  'Drums',
  'Bass',
  'Piano',
  'Keys',
  'Synth',
  'Ensemble',
  'Arranger',
  'Co-Producer',
  'Mixing Engineer',
  'Mastering Engineer',
  'Remixer',
];

export function formatMmSs(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function makeLocalId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createEmptyTrackDetail(overrides?: {
  title?: string;
  artistName?: string;
  language?: string;
  audioUrl?: string;
  explicit?: boolean;
  songwriterCredits?: string;
}): import('../../types').TrackDetail {
  const artistName = (overrides?.artistName || '').trim();
  const writerNames = (overrides?.songwriterCredits || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const isInstrumental = overrides?.language === 'Instrumental';

  return {
    id: makeLocalId('trk'),
    title: overrides?.title || '',
    version: '',
    audioUrl: overrides?.audioUrl || '',
    audioFileName: '',
    language: overrides?.language || LANGUAGES[0],
    isrc: '',
    autoAssignIsrc: true,
    explicit: Boolean(overrides?.explicit),
    instrumental: isInstrumental,
    tiktokStartEnabled: false,
    tiktokStartSeconds: 0,
    artists: artistName
      ? [{ id: makeLocalId('art'), name: artistName, role: 'Primary Artist' }]
      : [],
    contributors: writerNames.map((name) => ({
      id: makeLocalId('con'),
      name,
      roles: isInstrumental ? ['Composer', 'Producer'] : ['Composer', 'Lyricist', 'Producer'],
    })),
  };
}

export function hydrateTrackDetails(
  release: import('../../types').ArtistRelease,
): import('../../types').TrackDetail[] {
  if (Array.isArray(release.trackDetails) && release.trackDetails.length > 0) {
    return release.trackDetails.map((t, idx) => ({
      id: t.id || `trk-${idx + 1}`,
      title: t.title || release.trackTitles[idx] || '',
      version: t.version || '',
      audioUrl: t.audioUrl || (idx === 0 ? release.audioUrl : ''),
      audioFileName: t.audioFileName || '',
      language: t.language || release.language || LANGUAGES[0],
      isrc: t.isrc || (idx === 0 ? release.isrc : ''),
      autoAssignIsrc: typeof t.autoAssignIsrc === 'boolean' ? t.autoAssignIsrc : !t.isrc,
      explicit: typeof t.explicit === 'boolean' ? t.explicit : release.explicit,
      instrumental: Boolean(t.instrumental),
      tiktokStartEnabled: Boolean(t.tiktokStartEnabled),
      tiktokStartSeconds:
        typeof t.tiktokStartSeconds === 'number' && Number.isFinite(t.tiktokStartSeconds)
          ? Math.max(0, Math.floor(t.tiktokStartSeconds))
          : 0,
      artists: Array.isArray(t.artists) ? t.artists : [],
      contributors: Array.isArray(t.contributors) ? t.contributors : [],
    }));
  }

  const titles = release.trackTitles.length > 0 ? release.trackTitles : [release.title];
  return titles.map((t, idx) =>
    createEmptyTrackDetail({
      title: t,
      artistName: release.artistName,
      language: release.language || LANGUAGES[0],
      audioUrl: idx === 0 ? release.audioUrl : '',
      explicit: release.explicit,
      songwriterCredits: idx === 0 ? release.songwriterCredits || '' : '',
    }),
  );
}

export function getTrackCreditGaps(track: import('../../types').TrackDetail): string[] {
  const gaps: string[] = [];
  if (!track.artists.some((a) => a.name.trim() && a.role === 'Primary Artist')) {
    gaps.push('Primary Artist');
  }
  const roleSet = new Set(
    track.contributors
      .filter((c) => c.name.trim())
      .flatMap((c) => c.roles.map((r) => r.trim().toLowerCase())),
  );
  if (!roleSet.has('composer')) gaps.push('Composer');
  if (!roleSet.has('producer')) gaps.push('Producer');
  if (!track.instrumental && !roleSet.has('lyricist')) gaps.push('Lyricist');
  return gaps;
}

export function summarizeContributors(tracks: import('../../types').TrackDetail[]): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const t of tracks) {
    for (const c of t.contributors) {
      const clean = c.name.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        names.push(clean);
      }
    }
  }
  return names.join(', ').slice(0, 300);
}

export function sanitizeUploadFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'file';
}

export function getStorageUploadErrorMessage(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '';
  if (
    code === 'storage/bucket-not-found' ||
    code === 'storage/project-not-found' ||
    code === 'storage/unauthorized' ||
    code === 'storage/unknown'
  ) {
    return 'Cloud storage is not activated yet in Firebase Console (Storage → Get started, then paste storage.rules). Use the HTTPS link option below until enabled.';
  }
  if (code === 'storage/canceled') return 'Upload cancelled.';
  return 'Could not upload file to cloud storage right now. Check your connection or use an HTTPS link below.';
}

