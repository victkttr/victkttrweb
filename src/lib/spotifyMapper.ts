import {
  createEmptySpotifyTaste,
  type SpotifyAdminSnapshot,
  type SpotifyArtistItem,
  type SpotifyPlaylistItem,
  type SpotifyPublicPayload,
  type SpotifyTrackItem,
} from '../types/spotify.js';

export interface SpotifyApiImage {
  url?: string;
  width?: number | null;
  height?: number | null;
}

export interface SpotifyApiArtist {
  id?: string;
  name?: string;
  genres?: string[];
  images?: SpotifyApiImage[];
  external_urls?: { spotify?: string };
}

export interface SpotifyApiTrack {
  id?: string;
  name?: string;
  duration_ms?: number;
  artists?: Array<{ name?: string }>;
  album?: {
    name?: string;
    images?: SpotifyApiImage[];
  };
  external_urls?: { spotify?: string };
}

export interface SpotifyApiPlaylist {
  id?: string;
  name?: string;
  description?: string | null;
  images?: SpotifyApiImage[] | null;
  external_urls?: { spotify?: string };
  tracks?: { total?: number };
  items?: { total?: number };
  owner?: { display_name?: string | null; id?: string };
  public?: boolean | null;
  collaborative?: boolean;
}

const SPOTIFY_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export function isValidSpotifyId(value: unknown): value is string {
  return typeof value === 'string' && SPOTIFY_ID_PATTERN.test(value.trim());
}

export function isSafeSpotifyHttpUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isSafeSpotifyOpenUrl(rawUrl: unknown): rawUrl is string {
  if (!isSafeSpotifyHttpUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname === 'open.spotify.com' || parsed.hostname.endsWith('.spotify.com');
  } catch {
    return false;
  }
}

/**
 * Strips any HTML anchor tags and decodes common HTML entities returned by Spotify
 * playlist descriptions into clean, safe plain text.
 */
export function sanitizeSpotifyDescription(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}

/**
 * Picks a well-sized cover image (preferring ~300-640px wide for crisp retina thumbnails
 * without downloading oversized multi-megabyte assets).
 */
export function selectSpotifyImageUrl(images?: SpotifyApiImage[] | null): string {
  if (!Array.isArray(images) || images.length === 0) return '';
  const safeImages = images.filter((img) => isSafeSpotifyHttpUrl(img?.url));
  if (safeImages.length === 0) return '';

  const medium = safeImages.find(
    (img) => typeof img.width === 'number' && img.width >= 240 && img.width <= 640
  );
  return (medium?.url || safeImages[0]?.url || '').trim();
}

export function mapSpotifyArtist(raw: SpotifyApiArtist): SpotifyArtistItem | null {
  if (!isValidSpotifyId(raw.id)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 120) : '';
  if (!name) return null;

  const spotifyUrl = isSafeSpotifyOpenUrl(raw.external_urls?.spotify)
    ? raw.external_urls.spotify.trim()
    : `https://open.spotify.com/artist/${encodeURIComponent(raw.id.trim())}`;

  const genres = Array.isArray(raw.genres)
    ? raw.genres
        .filter((g): g is string => typeof g === 'string' && Boolean(g.trim()))
        .map((g) => g.trim().slice(0, 40))
        .slice(0, 3)
    : [];

  return {
    id: raw.id.trim(),
    name,
    genres,
    imageUrl: selectSpotifyImageUrl(raw.images),
    spotifyUrl,
  };
}

export function mapSpotifyTrack(raw: SpotifyApiTrack): SpotifyTrackItem | null {
  if (!isValidSpotifyId(raw.id)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 160) : '';
  if (!name) return null;

  const artists = Array.isArray(raw.artists)
    ? raw.artists
        .map((a) => (typeof a?.name === 'string' ? a.name.trim().slice(0, 80) : ''))
        .filter(Boolean)
        .slice(0, 5)
    : [];

  const albumName =
    typeof raw.album?.name === 'string' ? raw.album.name.trim().slice(0, 140) : '';

  const spotifyUrl = isSafeSpotifyOpenUrl(raw.external_urls?.spotify)
    ? raw.external_urls.spotify.trim()
    : `https://open.spotify.com/track/${encodeURIComponent(raw.id.trim())}`;

  const durationMs =
    typeof raw.duration_ms === 'number' && Number.isFinite(raw.duration_ms) && raw.duration_ms > 0
      ? Math.round(raw.duration_ms)
      : 0;

  return {
    id: raw.id.trim(),
    name,
    artists,
    albumName,
    imageUrl: selectSpotifyImageUrl(raw.album?.images),
    spotifyUrl,
    durationMs,
  };
}

export function mapSpotifyPlaylist(raw: SpotifyApiPlaylist): SpotifyPlaylistItem | null {
  if (!raw || !isValidSpotifyId(raw.id)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 140) : '';
  if (!name) return null;

  const spotifyUrl = isSafeSpotifyOpenUrl(raw.external_urls?.spotify)
    ? raw.external_urls.spotify.trim()
    : `https://open.spotify.com/playlist/${encodeURIComponent(raw.id.trim())}`;

  const rawTotal =
    typeof raw.tracks?.total === 'number'
      ? raw.tracks.total
      : typeof raw.items?.total === 'number'
      ? raw.items.total
      : 0;

  const ownerName =
    typeof raw.owner?.display_name === 'string' && raw.owner.display_name.trim()
      ? raw.owner.display_name.trim().slice(0, 80)
      : '';

  return {
    id: raw.id.trim(),
    name,
    description: sanitizeSpotifyDescription(raw.description),
    imageUrl: selectSpotifyImageUrl(raw.images),
    spotifyUrl,
    trackCount: Math.max(0, Math.round(rawTotal)),
    ownerName,
    isPublicOnSpotify: raw.public !== false,
    collaborative: Boolean(raw.collaborative),
  };
}

/**
 * Merges newly synced playlists with the admin's existing visibility list.
 * On first playlist sync (no prior sync timestamp), defaults to displaying playlists
 * that are marked public on Spotify. Subsequent syncs strictly preserve the admin's selection.
 */
export function reconcileVisiblePlaylistIds(
  playlists: SpotifyPlaylistItem[],
  previousVisibleIds: string[],
  hadPriorPlaylistSync: boolean
): string[] {
  const validSet = new Set(playlists.map((p) => p.id));
  if (!hadPriorPlaylistSync && previousVisibleIds.length === 0) {
    return playlists.filter((p) => p.isPublicOnSpotify).map((p) => p.id);
  }
  return Array.from(new Set(previousVisibleIds.filter((id) => validSet.has(id))));
}

/**
 * Builds the strictly public-safe payload served to gallery visitors.
 * Hidden playlists, tokens, and private account details are never included.
 */
export function buildPublicSpotifyPayload(
  snapshot: SpotifyAdminSnapshot,
  profileUrl: string
): SpotifyPublicPayload {
  const visibleSet = new Set(snapshot.visiblePlaylistIds);
  const publicPlaylists = snapshot.playlists.filter((p) => visibleSet.has(p.id));
  const taste = snapshot.taste || createEmptySpotifyTaste();

  const hasTaste =
    taste.short_term.artists.length > 0 ||
    taste.short_term.tracks.length > 0 ||
    taste.medium_term.artists.length > 0 ||
    taste.medium_term.tracks.length > 0 ||
    taste.long_term.artists.length > 0 ||
    taste.long_term.tracks.length > 0;

  return {
    hasData: hasTaste || publicPlaylists.length > 0,
    profileUrl: isSafeSpotifyOpenUrl(profileUrl) ? profileUrl : '',
    lastTasteSyncAt: snapshot.lastTasteSyncAt || '',
    lastPlaylistsSyncAt: snapshot.lastPlaylistsSyncAt || '',
    taste,
    playlists: publicPlaylists,
  };
}

export function formatTrackDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return '';
  const totalSeconds = Math.floor(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
