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
  | 'pending_review'
  | 'approved_push'
  | 'pushing'
  | 'submitted'
  | 'in_review'
  | 'live'
  | 'rejected'
  | 'failed'
  | 'takedown_requested'
  | 'taken_down';

export type PayoutStatus = 'requested' | 'approved' | 'paid' | 'rejected';
export type PayoutMethod = 'bank_transfer' | 'paypal' | 'wise';

export type TrackArtistRole = 'Primary Artist' | 'Featured Artist' | 'Remixer' | 'With';

export interface TrackArtist {
  id: string;
  name: string;
  role: TrackArtistRole;
  spotifyUrl?: string;
  appleMusicUrl?: string;
}

export interface TrackContributor {
  id: string;
  name: string;
  roles: string[];
}

export interface TrackDetail {
  id: string;
  title: string;
  version: string;
  audioUrl: string;
  audioFileName?: string;
  language: string;
  isrc: string;
  autoAssignIsrc: boolean;
  explicit: boolean;
  instrumental: boolean;
  tiktokStartEnabled: boolean;
  tiktokStartSeconds: number;
  artists: TrackArtist[];
  contributors: TrackContributor[];
}

export interface ArtistRelease {
  id: string;
  ownerId: string;
  artistName: string;
  title: string;
  releaseType: 'Single' | 'EP' | 'Album';
  genre: string;
  secondaryGenre?: string;
  language?: string;
  releaseDate: string;
  explicit: boolean;
  youtubeContentId?: boolean;
  label: string;
  audioUrl: string;
  artworkUrl: string;
  copyrightLine: string;
  pLine?: string;
  cLine?: string;
  songwriterCredits?: string;
  complianceAccepted?: boolean;
  trackTitles: string[];
  trackDetails?: TrackDetail[];
  platforms?: string[];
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
  company?: string;
  position?: string;
  avatarUrl?: string;
  bannerUrl?: string;
  spotifyUrl: string;
  appleMusicUrl: string;
  youtubeUrl: string;
  twitterUrl?: string;
  publicProfile?: boolean;
  isAdminBadge?: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface UserPrivateProfile {
  ownerId: string;
  email: string;
  legalName: string;
  birthdate?: string;
  spaceMediaEmail?: string;
  payoutMethod: PayoutMethod;
  payoutDetails: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface WorkerStatus {
  state: 'idle' | 'pushing' | 'syncing' | 'session_expired' | 'error';
  lastMessage: string;
  processedCount: number;
  updatedAt?: Timestamp | null;
}

export type AuthProviderType = 'discord' | 'github' | 'spotify' | 'facebook' | 'custom';

export interface AuthProviderConfig {
  id: string;
  label: string;
  type: AuthProviderType;
  enabled: boolean;
  clientId: string;
  authorizeUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  scope: string;
  updatedAt?: Timestamp | null;
}

export interface PublicOAuthProvider {
  id: string;
  label: string;
  type: AuthProviderType;
  configured: boolean;
}

export interface OAuthSessionUser {
  providerId: string;
  providerLabel: string;
  providerType: AuthProviderType;
  externalId: string;
  name: string;
  email: string;
  avatarUrl: string;
}

