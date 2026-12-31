import { isValidHttpsUrl } from './constants';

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
const ALLOWED_ART_EXT_RE = /\.(jpg|jpeg|png)(\?.*)?$/i;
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

  // 1. Metadata hygiene (no URLs, @handles, store names, promo text)
  const hasBadText =
    DISALLOWED_TITLE_RE.test(cleanTitle) || DISALLOWED_TITLE_RE.test(cleanArtist);
  if (!cleanTitle || !cleanArtist) {
    checks.push({
      id: 'metadata',
      label: 'Release Title & Primary Artist',
      detail: 'Required before queuing.',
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
      detail: 'Clean metadata with no banned terms.',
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
      detail: `SpaceMedia requires ${expectedRange} tracks for a ${input.releaseType}.`,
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
      detail: `Matches SpaceMedia ${expectedRange} track requirement.`,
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
      detail: `Schedule at least ${MIN_LEAD_DAYS} days ahead for SpaceMedia review (${daysUntil}d left).`,
      status: 'fail',
    });
  } else if (daysUntil < RECOMMENDED_LEAD_DAYS) {
    checks.push({
      id: 'date',
      label: 'Release Lead Time',
      detail: `${daysUntil} days out — acceptable, though ${RECOMMENDED_LEAD_DAYS}+ days is recommended for pitching.`,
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
      label: 'Master Audio URL',
      detail: 'Provide an HTTPS link to a lossless WAV or FLAC master.',
      status: 'fail',
    });
  } else if (!isValidHttpsUrl(cleanAudio)) {
    checks.push({
      id: 'audio',
      label: 'Master Audio URL',
      detail: 'Must start with https://',
      status: 'fail',
    });
  } else if (BANNED_AUDIO_EXT_RE.test(cleanAudio)) {
    checks.push({
      id: 'audio',
      label: 'Audio Format (Non-Compliant)',
      detail: 'MP3/M4A/AAC/OGG/WMA rejected. Upload lossless stereo WAV or FLAC (44.1kHz+, 16/24-bit).',
      status: 'fail',
    });
  } else if (LOSSLESS_AUDIO_EXT_RE.test(cleanAudio)) {
    checks.push({
      id: 'audio',
      label: 'Master Audio Format',
      detail: 'Lossless extension detected (WAV/FLAC/AIFF/ALAC).',
      status: 'pass',
    });
  } else {
    checks.push({
      id: 'audio',
      label: 'Master Audio Link',
      detail: 'Valid HTTPS URL (no file extension visible — ensure target file is WAV/FLAC, ≤250MB, ≥60s).',
      status: 'warn',
    });
  }

  // 5. Cover artwork URL + real pixel check
  if (!cleanArt) {
    checks.push({
      id: 'artwork',
      label: 'Cover Artwork URL',
      detail: 'Provide a square 3000×3000px RGB JPG or PNG.',
      status: 'fail',
    });
  } else if (!isValidHttpsUrl(cleanArt)) {
    checks.push({
      id: 'artwork',
      label: 'Cover Artwork URL',
      detail: 'Must start with https://',
      status: 'fail',
    });
  } else if (BANNED_ART_EXT_RE.test(cleanArt)) {
    checks.push({
      id: 'artwork',
      label: 'Artwork Format (Non-Compliant)',
      detail: 'WEBP/GIF/SVG/BMP rejected by SpaceMedia. Use RGB JPG or PNG.',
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
    } else if (width < 3000) {
      checks.push({
        id: 'artwork',
        label: 'Artwork Resolution',
        detail: `Detected ${width}×${height}px — SpaceMedia requires at least 3000×3000px.`,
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
          ? 'JPG/PNG URL valid (host blocked pixel preview — confirm 3000×3000px RGB).'
          : 'Checking image dimensions...',
      status: 'warn',
    });
  } else {
    checks.push({
      id: 'artwork',
      label: 'Artwork Link',
      detail: 'Valid HTTPS URL — confirm it serves a 3000×3000px RGB JPG or PNG.',
      status: 'warn',
    });
  }

  // 6. Songwriter / composition credits
  if (cleanWriters.length < 2) {
    checks.push({
      id: 'writers',
      label: 'Songwriter Credits',
      detail: 'Enter legal songwriter/composer name(s) required by SpaceMedia.',
      status: 'fail',
    });
  } else {
    checks.push({
      id: 'writers',
      label: 'Songwriter Credits',
      detail: 'Legal publishing/composition credits provided.',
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
      ? 'All 4 SpaceMedia declarations accepted.'
      : 'Accept all 4 declarations below to submit.',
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

export const SPACEMEDIA_RULES_REFERENCE: Array<{
  title: string;
  items: string[];
}> = [
  {
    title: 'Cover Artwork Requirements',
    items: [
      'Exact 1:1 square image, minimum 3000 × 3000 pixels (300 DPI recommended).',
      'File format must be JPG (.jpg/.jpeg) or PNG (.png) in RGB color mode (no CMYK).',
      'Max file size 36–50 MB. No blurry, stretched, upscaled, or letterboxed images.',
      'No website URLs, email addresses, @social handles, or streaming store logos.',
      'No promotional text ("Free Download", "Buy Now", "Out Now") or format labels ("Single", "EP", "Album").',
      'No unlicensed third-party logos, copyrighted characters, or unapproved celebrity photos.',
    ],
  },
  {
    title: 'Audio Master Requirements',
    items: [
      'Lossless stereo WAV (preferred) or FLAC/ALAC. MP3/M4A primary masters are rejected.',
      'Minimum 44.1 kHz sample rate and 16-bit depth (24-bit fully supported).',
      'Standard stereo mix (avoid mono bounces or unmixed stems).',
      'Minimum 60 seconds track length; maximum 250 MB per audio file.',
      'No unintended clipping, digital distortion, clicks, pops, or abrupt dead silence.',
    ],
  },
  {
    title: 'Locked PWX Records Rights & Copyrights',
    items: [
      'Label / Imprint is permanently locked to PWX Records.',
      '℗ P-Line (Sound Recording / Master) is locked to "℗ YYYY PWX Records".',
      '© C-Line (Artwork / Release Package) is locked to "© YYYY PWX Records".',
      'Artists cannot modify label or copyright lines; enforced on both the CMS and database.',
      'Full legal songwriter/composer credits are required on every submission.',
    ],
  },
  {
    title: 'Metadata, Tracklist & Clearances',
    items: [
      'Single: 1–3 tracks · EP: 2–6 tracks · Album: 7–20 tracks.',
      'Schedule at least 7 days ahead (14+ days recommended for store review & playlists).',
      'Titles and artist names must not include URLs, @handles, store names, or duplicate titles.',
      'You must hold written rights/clearances for all masters, beats, samples, lyrics, and artwork.',
      'Keep split sheets, beat licenses, and cover licenses on file in case SpaceMedia audits a release.',
    ],
  },
];
