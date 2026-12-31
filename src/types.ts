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
