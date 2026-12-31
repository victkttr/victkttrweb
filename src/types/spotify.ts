export type SpotifyTimeRange = 'short_term' | 'medium_term' | 'long_term';

export const SPOTIFY_TIME_RANGES: Array<{
  id: SpotifyTimeRange;
  label: string;
  description: string;
}> = [
  { id: 'short_term', label: '4 semanas', description: 'Últimas 4 semanas' },
  { id: 'medium_term', label: '6 meses', description: 'Últimos 6 meses' },
  { id: 'long_term', label: 'Geral', description: 'Histórico geral' },
];

export interface SpotifyArtistItem {
  id: string;
  name: string;
  genres: string[];
  imageUrl: string;
  spotifyUrl: string;
}

export interface SpotifyTrackItem {
  id: string;
  name: string;
  artists: string[];
  albumName: string;
  imageUrl: string;
  spotifyUrl: string;
  durationMs: number;
}

export interface SpotifyPlaylistItem {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  spotifyUrl: string;
  trackCount: number;
  ownerName: string;
  isPublicOnSpotify: boolean;
  collaborative: boolean;
}

export interface SpotifyTasteByRange {
  short_term: {
    artists: SpotifyArtistItem[];
    tracks: SpotifyTrackItem[];
  };
  medium_term: {
    artists: SpotifyArtistItem[];
    tracks: SpotifyTrackItem[];
  };
  long_term: {
    artists: SpotifyArtistItem[];
    tracks: SpotifyTrackItem[];
  };
}

export interface SpotifyPublicPayload {
  hasData: boolean;
  profileUrl: string;
  lastTasteSyncAt: string;
  lastPlaylistsSyncAt: string;
  taste: SpotifyTasteByRange;
  playlists: SpotifyPlaylistItem[];
}

export interface SpotifyAdminSnapshot {
  taste: SpotifyTasteByRange;
  playlists: SpotifyPlaylistItem[];
  visiblePlaylistIds: string[];
  lastTasteSyncAt: string;
  lastPlaylistsSyncAt: string;
}

export interface SpotifyConnectionStatus {
  configured: boolean;
  hasClientId: boolean;
  hasClientSecret: boolean;
  connected: boolean;
  redirectUri: string;
  requestedScopes: string[];
  grantedScopes: string[];
  displayName: string;
  profileUrl: string;
  connectedAt: string;
  tokenExpiresAt: string;
  hasRefreshToken: boolean;
  snapshot: SpotifyAdminSnapshot;
}

export function createEmptySpotifyTaste(): SpotifyTasteByRange {
  return {
    short_term: { artists: [], tracks: [] },
    medium_term: { artists: [], tracks: [] },
    long_term: { artists: [], tracks: [] },
  };
}

export function createEmptySpotifySnapshot(): SpotifyAdminSnapshot {
  return {
    taste: createEmptySpotifyTaste(),
    playlists: [],
    visiblePlaylistIds: [],
    lastTasteSyncAt: '',
    lastPlaylistsSyncAt: '',
  };
}
