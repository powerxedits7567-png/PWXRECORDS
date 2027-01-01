import { isAnyDirectMediaRef, isValidMediaOrHttpsUrl } from '../../lib/firestoreMedia';

export type CheckSeverity = 'pass' | 'warn' | 'fail';

export interface ComplianceCheckItem {
  id: string;
  label: string;
  detail: string;
  status: CheckSeverity;
}

export interface ArtworkProbeResult {
  status: 'idle' | 'loading' | 'loaded' | 'blocked';
  width?: number;
  height?: number;
}

export interface ReleaseValidationInput {
  title: string;
  artistName: string;
  releaseType: 'Single' | 'EP' | 'Album';
  releaseDate: string;
  language: string;
  songwriterCredits: string;
  audioUrl: string;
  artworkUrl: string;
  artworkProbe: ArtworkProbeResult;
  trackTitles: string[];
  rightsOwnedConfirmed: boolean;
  artworkRulesConfirmed: boolean;
  audioRulesConfirmed: boolean;
  copyrightLockedConfirmed: boolean;
}

const BANNED_AUDIO_EXT_RE = /\.(mp3|m4a|aac|ogg|wma)(\?.*)?$/i;
const LOSSLESS_AUDIO_EXT_RE = /\.(wav|flac|aiff|aif|alac)(\?.*)?$/i;
const BANNED_ART_EXT_RE = /\.(webp|gif|svg|bmp)(\?.*)?$/i;
const ALLOWED_ART_EXT_RE = /\.(jpg|jpeg|png|tif|tiff)(\?.*)?$/i;
const DISALLOWED_TITLE_RE = /(https?:\/\/|www\.|@|free download|buy now|out now|spotify|apple music|tidal|youtube music)/i;

export const MIN_LEAD_DAYS = 7;
export const RECOMMENDED_LEAD_DAYS = 14;

export function getMinReleaseDateIso(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + MIN_LEAD_DAYS);
  return d.toISOString().slice(0, 10);
}

export function getRecommendedReleaseDateIso(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + RECOMMENDED_LEAD_DAYS);
  return d.toISOString().slice(0, 10);
}

function getDaysUntil(dateStr: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const target = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

export function validateReleaseCompliance(input: ReleaseValidationInput): {
  checks: ComplianceCheckItem[];
  errors: string[];
  canSubmit: boolean;
  passCount: number;
} {
  const checks: ComplianceCheckItem[] = [];
  const cleanTitle = input.title.trim();
  const cleanArtist = input.artistName.trim();
  const cleanWriters = input.songwriterCredits.trim();
  const cleanAudio = input.audioUrl.trim();
  const cleanArt = input.artworkUrl.trim();
  const nonEmptyTracks = input.trackTitles.map((t) => t.trim()).filter(Boolean);

  // 1. Metadata hygiene
  const hasBadText =
    DISALLOWED_TITLE_RE.test(cleanTitle) || DISALLOWED_TITLE_RE.test(cleanArtist);
  if (!cleanTitle || !cleanArtist) {
    checks.push({
      id: 'metadata',
      label: 'Release Title & Primary Artist',
      detail: 'Required before review.',
      status: 'fail',
    });
  } else if (hasBadText) {
    checks.push({
      id: 'metadata',
      label: 'Title & Artist Hygiene',
      detail: 'Remove URLs, @handles, store names, or promo terms ("Free Download", "Out Now").',
      status: 'fail',
    });
  } else {
    checks.push({
      id: 'metadata',
      label: 'Title & Artist Hygiene',
      detail: 'Clean metadata matching store guidelines.',
      status: 'pass',
    });
  }

  // 2. Track count matches Release Type
  const count = nonEmptyTracks.length;
  const uniqueLower = new Set(nonEmptyTracks.map((t) => t.toLowerCase()));
  const hasDuplicates = uniqueLower.size !== nonEmptyTracks.length;
  const trackRuleOk =
    (input.releaseType === 'Single' && count >= 1 && count <= 3) ||
    (input.releaseType === 'EP' && count >= 2 && count <= 6) ||
    (input.releaseType === 'Album' && count >= 7 && count <= 20);
  const expectedRange =
    input.releaseType === 'Single' ? '1–3' : input.releaseType === 'EP' ? '2–6' : '7–20';

  if (!trackRuleOk) {
    checks.push({
      id: 'tracklist',
      label: `${input.releaseType} Track Count (${count})`,
      detail: `Use ${expectedRange} tracks for a ${input.releaseType}.`,
      status: 'fail',
    });
  } else if (hasDuplicates) {
    checks.push({
      id: 'tracklist',
      label: 'Tracklist Uniqueness',
      detail: 'Duplicate track titles detected. Add a mix label like (Acoustic) or rename.',
      status: 'fail',
    });
  } else {
    checks.push({
      id: 'tracklist',
      label: `${input.releaseType} Tracklist (${count} tracks)`,
      detail: `Matches ${expectedRange} track requirement.`,
      status: 'pass',
    });
  }

  // 3. Lead time rule
  const daysUntil = getDaysUntil(input.releaseDate);
  if (daysUntil === null) {
    checks.push({
      id: 'date',
      label: 'Release Date',
      detail: 'Pick a valid YYYY-MM-DD date.',
      status: 'fail',
    });
  } else if (daysUntil < MIN_LEAD_DAYS) {
    checks.push({
      id: 'date',
      label: 'Release Lead Time',
      detail: `Schedule at least ${MIN_LEAD_DAYS} days ahead for distribution QC (${daysUntil}d left).`,
      status: 'fail',
    });
  } else if (daysUntil < RECOMMENDED_LEAD_DAYS) {
    checks.push({
      id: 'date',
      label: 'Release Lead Time',
      detail: `${daysUntil} days out — acceptable, though ${RECOMMENDED_LEAD_DAYS}+ days is recommended.`,
      status: 'warn',
    });
  } else {
    checks.push({
      id: 'date',
      label: 'Release Lead Time',
      detail: `${daysUntil} days ahead — ideal for store delivery.`,
      status: 'pass',
    });
  }

  // 4. Audio master check
  if (!cleanAudio) {
    checks.push({
      id: 'audio',
      label: 'Master Audio File',
      detail: 'Upload a lossless WAV, FLAC, AIFF, or ALAC master.',
      status: 'fail',
    });
  } else if (isAnyDirectMediaRef(cleanAudio)) {
    checks.push({
      id: 'audio',
      label: 'Master Audio File',
      detail: 'Uploaded audio master saved directly to your release.',
      status: 'pass',
    });
  } else if (!isValidMediaOrHttpsUrl(cleanAudio)) {
    checks.push({
      id: 'audio',
      label: 'Master Audio',
      detail: 'Upload an audio file directly or use a valid https:// link.',
      status: 'fail',
    });
  } else if (BANNED_AUDIO_EXT_RE.test(cleanAudio)) {
    checks.push({
      id: 'audio',
      label: 'Audio Format (Rejected)',
      detail: 'MP3/M4A/AAC/OGG/WMA rejected. Provide lossless stereo WAV or FLAC (44.1kHz+, 16/24-bit).',
      status: 'fail',
    });
  } else if (LOSSLESS_AUDIO_EXT_RE.test(cleanAudio)) {
    checks.push({
      id: 'audio',
      label: 'Master Audio Format',
      detail: 'Lossless format detected (WAV/FLAC/AIFF/ALAC).',
      status: 'pass',
    });
  } else {
    checks.push({
      id: 'audio',
      label: 'Master Audio Link',
      detail: 'Valid HTTPS URL — ensure target file is stereo WAV/FLAC (≤250MB, ≥60s).',
      status: 'warn',
    });
  }

  // 5. Cover artwork check (3000x3000–5000x5000px square)
  if (!cleanArt) {
    checks.push({
      id: 'artwork',
      label: 'Cover Artwork',
      detail: 'Upload a square 3000×3000 to 5000×5000px RGB JPG or PNG.',
      status: 'fail',
    });
  } else if (isAnyDirectMediaRef(cleanArt)) {
    checks.push({
      id: 'artwork',
      label: 'Cover Artwork',
      detail: 'Uploaded artwork saved directly to your release.',
      status: 'pass',
    });
  } else if (!isValidMediaOrHttpsUrl(cleanArt)) {
    checks.push({
      id: 'artwork',
      label: 'Cover Artwork',
      detail: 'Upload an image file directly or use a valid https:// link.',
      status: 'fail',
    });
  } else if (BANNED_ART_EXT_RE.test(cleanArt)) {
    checks.push({
      id: 'artwork',
      label: 'Artwork Format (Rejected)',
      detail: 'WEBP/GIF/SVG/BMP rejected. Use RGB JPG, PNG, or TIFF.',
      status: 'fail',
    });
  } else if (input.artworkProbe.status === 'loaded' && input.artworkProbe.width && input.artworkProbe.height) {
    const { width, height } = input.artworkProbe;
    if (width !== height) {
      checks.push({
        id: 'artwork',
        label: 'Artwork Aspect Ratio',
        detail: `Detected ${width}×${height}px — must be an exact 1:1 square.`,
        status: 'fail',
      });
    } else if (width < 3000 || width > 5000) {
      checks.push({
        id: 'artwork',
        label: 'Artwork Resolution',
        detail: `Detected ${width}×${height}px — requires 3000×3000px to 5000×5000px.`,
        status: 'fail',
      });
    } else {
      checks.push({
        id: 'artwork',
        label: 'Artwork Dimensions',
        detail: `Verified ${width}×${height}px square.`,
        status: 'pass',
      });
    }
  } else if (ALLOWED_ART_EXT_RE.test(cleanArt)) {
    checks.push({
      id: 'artwork',
      label: 'Artwork Format',
      detail:
        input.artworkProbe.status === 'blocked'
          ? 'Valid JPG/PNG/TIFF URL (host blocked pixel preview — confirm 3000–5000px square RGB).'
          : 'Checking image dimensions...',
      status: 'warn',
    });
  } else {
    checks.push({
      id: 'artwork',
      label: 'Artwork Link',
      detail: 'Valid HTTPS URL — confirm it serves a 3000–5000px square RGB JPG/PNG (max 36 MB).',
      status: 'warn',
    });
  }

  // 6. Songwriter / composition credits
  if (cleanWriters.length < 2) {
    checks.push({
      id: 'writers',
      label: 'Songwriter Credits',
      detail: 'Enter legal songwriter/composer name(s).',
      status: 'fail',
    });
  } else {
    checks.push({
      id: 'writers',
      label: 'Songwriter Credits',
      detail: 'Legal composition credits provided.',
      status: 'pass',
    });
  }

  // 7. Warranty checkboxes
  const allConfirmed =
    input.rightsOwnedConfirmed &&
    input.artworkRulesConfirmed &&
    input.audioRulesConfirmed &&
    input.copyrightLockedConfirmed;
  checks.push({
    id: 'attestation',
    label: 'Rights & Compliance Warranty',
    detail: allConfirmed
      ? 'All 4 declarations accepted.'
      : 'Accept all 4 declarations below to submit for review.',
    status: allConfirmed ? 'pass' : 'fail',
  });

  const errors = checks.filter((c) => c.status === 'fail').map((c) => `${c.label}: ${c.detail}`);
  const passCount = checks.filter((c) => c.status === 'pass').length;

  return {
    checks,
    errors,
    canSubmit: errors.length === 0,
    passCount,
  };
}

export const DISTRIBUTION_RULES_REFERENCE: Array<{
  title: string;
  items: string[];
}> = [
  {
    title: 'Cover Artwork Requirements',
    items: [
      'Exact 1:1 square between 3000 × 3000 px and 5000 × 5000 px.',
      'JPEG, PNG, or TIFF in RGB 24-bit color mode (no CMYK). Max file size 36 MB.',
      'Any text on the cover must match your artist name and release title exactly.',
      'No pricing/promo calls to action ("Buy Now", "Free Download"), store logos, or @handles.',
      'No blurry, stretched, upscaled, or unlicensed third-party imagery.',
    ],
  },
  {
    title: 'Audio Master Requirements',
    items: [
      'Uncompressed lossless stereo WAV (preferred) or FLAC/ALAC. No MP3/M4A masters.',
      'Minimum 44.1 kHz sample rate and 16-bit depth (24-bit supported).',
      'Clean master free of unintended distortion, digital clipping, clicks, or abrupt silence.',
      'Minimum 60 seconds track length; maximum 250 MB per audio file.',
    ],
  },
  {
    title: 'Release Credits & Rights',
    items: [
      'Full legal songwriter/composer credits are required on every submission.',
      'Confirm you own or hold written licenses for all recordings, beats, samples, and artwork.',
      'Releases are distributed under the official PWXRecords Music Distribution imprint.',
      'Supply accurate language, genre, and explicit lyric markings for every release.',
    ],
  },
  {
    title: 'Review & Content ID Rules',
    items: [
      'Every submission is reviewed by our label team before delivery to streaming platforms.',
      'Approved tracks are delivered automatically to Spotify, Apple Music, YouTube Music, and partner stores.',
      'YouTube Content ID requires 100% original, human-created exclusive audio (no leased beats, shared loops, or generated audio).',
      'Single: 1–3 tracks · EP: 2–6 tracks · Album: 7–20 tracks · Schedule 7+ days ahead.',
    ],
  },
];
