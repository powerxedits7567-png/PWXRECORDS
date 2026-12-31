import type { PayoutMethod, PayoutStatus, ReleaseStatus } from '../../types';

export const LOCKED_LABEL = 'PWX Records';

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
  pending_push: {
    label: 'Pending Push',
    colorClass: 'text-[#d6ff4d]',
    dotClass: 'bg-[#d6ff4d]',
  },
  pushing: {
    label: 'Pushing Now',
    colorClass: 'text-sky-300',
    dotClass: 'bg-sky-300',
  },
  submitted: {
    label: 'Submitted',
    colorClass: 'text-emerald-300',
    dotClass: 'bg-emerald-300',
  },
  in_review: {
    label: 'In Review',
    colorClass: 'text-amber-300',
    dotClass: 'bg-amber-300',
  },
  live: {
    label: 'Live on Stores',
    colorClass: 'text-[#4ade80]',
    dotClass: 'bg-[#4ade80]',
  },
  failed: {
    label: 'Needs Attention',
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

export function isValidHttpsUrl(value: string): boolean {
  if (!value.startsWith('https://')) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.hostname.length > 0;
  } catch {
    return false;
  }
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
