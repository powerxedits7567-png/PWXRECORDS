import type { Timestamp } from 'firebase/firestore';

export interface PresaveConfig {
  title: string;
  artist: string;
  upc: string;
  isrc: string;
  releaseDate: string;
  presaveUrl: string;
  updatedAt: string;
}

export interface LookupLinks {
  spotify?: string;
  appleMusic?: string;
}

export interface LookupRelease {
  title: string;
  artist: string;
  releaseDate: string;
  artworkUrl: string;
  label?: string;
  upc?: string;
  isrc?: string;
  source?: string;
  links: LookupLinks;
}

export interface LookupResponse {
  matched: boolean;
  query: {
    upc: string;
    isrc: string;
  };
  release: LookupRelease | null;
  presaveOverride?: PresaveConfig;
  sources: string[];
  checkedAt: string;
}

export interface ReleaseItem {
  id: string;
  title: string;
  artist: string;
  type: string;
  date: string;
  artworkUrl: string;
  appleMusicUrl?: string;
  appleCollectionId?: number;
  spotifyPath?: string;
}

export interface TrackItem {
  id: number;
  title: string;
  artist: string;
  previewUrl: string;
  durationMs: number;
}

export interface VideoItem {
  id: string;
  title: string;
  author: string;
  thumbnailUrl: string;
}

export type ReleaseStatus =
  | 'pending_push'
  | 'pushing'
  | 'submitted'
  | 'in_review'
  | 'live'
  | 'failed'
  | 'takedown_requested'
  | 'taken_down';

export type PayoutStatus = 'requested' | 'approved' | 'paid' | 'rejected';
export type PayoutMethod = 'bank_transfer' | 'paypal' | 'wise';

export interface ArtistRelease {
  id: string;
  ownerId: string;
  artistName: string;
  title: string;
  releaseType: 'Single' | 'EP' | 'Album';
  genre: string;
  language?: string;
  releaseDate: string;
  explicit: boolean;
  label: string;
  audioUrl: string;
  artworkUrl: string;
  copyrightLine: string;
  pLine?: string;
  cLine?: string;
  songwriterCredits?: string;
  complianceAccepted?: boolean;
  trackTitles: string[];
  status: ReleaseStatus;
  upc: string;
  isrc: string;
  spotifyUrl: string;
  appleMusicUrl: string;
  streams: number;
  earningsGbp: number;
  workerNote: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PayoutRequest {
  id: string;
  ownerId: string;
  artistName: string;
  amountGbp: number;
  method: PayoutMethod;
  destination: string;
  status: PayoutStatus;
  adminNote: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface UserPublicProfile {
  ownerId: string;
  stageName: string;
  bio: string;
  spotifyUrl: string;
  appleMusicUrl: string;
  youtubeUrl: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface UserPrivateProfile {
  ownerId: string;
  email: string;
  legalName: string;
  spaceMediaEmail?: string;
  payoutMethod: PayoutMethod;
  payoutDetails: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface WorkerStatus {
  state: 'idle' | 'pushing' | 'syncing' | 'error';
  lastMessage: string;
  processedCount: number;
  updatedAt?: Timestamp | null;
}
