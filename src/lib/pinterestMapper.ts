import {
  BLUEPRINT_LIMITS,
  type GalleryMediaType,
  type PinterestBoardSummary,
  type PinterestImportedPin,
} from '../types/gallery.js';

export const MAX_PINTEREST_PINS = BLUEPRINT_LIMITS.maxPinterestPins;
export const PINTEREST_PIN_BASE_URL = 'https://www.pinterest.com/pin';

export interface PinterestImageVariant {
  width?: number;
  height?: number;
  url?: string;
}

export interface PinterestVideoVariant {
  url?: string;
  width?: number;
  height?: number;
  duration?: number;
}

export interface PinterestApiMedia {
  media_type?: string;
  images?: Record<string, PinterestImageVariant> | null;
  cover_image_url?: string | null;
  video_list?: Record<string, PinterestVideoVariant> | null;
  items?: Array<{
    title?: string | null;
    description?: string | null;
    images?: Record<string, PinterestImageVariant> | null;
  }> | null;
}

export interface PinterestApiPin {
  id?: string;
  created_at?: string | null;
  link?: string | null;
  title?: string | null;
  description?: string | null;
  alt_text?: string | null;
  board_id?: string | null;
  media?: PinterestApiMedia | null;
}

export interface PinterestApiBoard {
  id?: string;
  name?: string | null;
  description?: string | null;
  pin_count?: number | null;
  privacy?: string | null;
  owner?: {
    username?: string | null;
  } | null;
  media?: {
    image_cover_url?: string | null;
    pin_thumbnail_urls?: string[] | null;
  } | null;
}

/**
 * Validates an external media or destination URL, strictly blocking javascript:, data:, etc.
 */
export function isSafeExternalUrl(raw: unknown, httpsOnly: boolean = false): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (httpsOnly) return parsed.protocol === 'https:';
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizePinId(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const cleaned = String(raw).trim();
  if (!cleaned || cleaned.length > BLUEPRINT_LIMITS.pinterestPinIdMax) return '';
  return BLUEPRINT_LIMITS.pinterestPinIdPattern.test(cleaned) ? cleaned : '';
}

export function computeSafeAspectRatio(
  width: number | undefined,
  height: number | undefined,
  fallback: number = 0.75
): number {
  if (
    typeof width === 'number' &&
    typeof height === 'number' &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0
  ) {
    const raw = width / height;
    return Math.min(4.0, Math.max(0.2, Number(raw.toFixed(3))));
  }
  return fallback;
}

const PREFERRED_IMAGE_KEYS = ['1200x', 'originals', '736x', '600x', '564x', '400x300', '150x150'];

function selectBestVariantFromMap(
  images: Record<string, PinterestImageVariant> | null | undefined
): { url: string; width?: number; height?: number } | null {
  if (!images || typeof images !== 'object') return null;

  for (const key of PREFERRED_IMAGE_KEYS) {
    const variant = images[key];
    if (variant && isSafeExternalUrl(variant.url, true)) {
      return {
        url: variant.url.trim(),
        width: variant.width,
        height: variant.height,
      };
    }
  }

  // Fallback: pick largest width safe HTTPS variant
  let best: { url: string; width?: number; height?: number } | null = null;
  for (const variant of Object.values(images)) {
    if (!variant || !isSafeExternalUrl(variant.url, true)) continue;
    if (!best || (variant.width ?? 0) > (best.width ?? 0)) {
      best = {
        url: variant.url.trim(),
        width: variant.width,
        height: variant.height,
      };
    }
  }
  return best;
}

export function pickBestPinImage(media: PinterestApiMedia | null | undefined): {
  imageUrl: string;
  width?: number;
  height?: number;
} {
  if (!media) return { imageUrl: '' };

  const direct = selectBestVariantFromMap(media.images);
  if (direct) {
    return {
      imageUrl: direct.url.slice(0, BLUEPRINT_LIMITS.imageUrlMax),
      width: direct.width,
      height: direct.height,
    };
  }

  if (isSafeExternalUrl(media.cover_image_url, true)) {
    return {
      imageUrl: media.cover_image_url.trim().slice(0, BLUEPRINT_LIMITS.imageUrlMax),
    };
  }

  if (Array.isArray(media.items)) {
    for (const item of media.items) {
      const carouselImg = selectBestVariantFromMap(item?.images);
      if (carouselImg) {
        return {
          imageUrl: carouselImg.url.slice(0, BLUEPRINT_LIMITS.imageUrlMax),
          width: carouselImg.width,
          height: carouselImg.height,
        };
      }
    }
  }

  return { imageUrl: '' };
}

const PREFERRED_VIDEO_KEYS = ['V_720P', 'V_EXP7', 'V_EXP6', 'V_EXP5', 'V_EXP4', 'V_EXP3'];

function isDirectMp4Url(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.pathname.toLowerCase().endsWith('.mp4');
  } catch {
    return false;
  }
}

export function pickBestPinVideo(media: PinterestApiMedia | null | undefined): {
  videoUrl: string;
  width?: number;
  height?: number;
} {
  if (!media?.video_list || typeof media.video_list !== 'object') {
    return { videoUrl: '' };
  }

  for (const key of PREFERRED_VIDEO_KEYS) {
    const variant = media.video_list[key];
    if (variant && isSafeExternalUrl(variant.url, true) && isDirectMp4Url(variant.url)) {
      return {
        videoUrl: variant.url.trim().slice(0, BLUEPRINT_LIMITS.videoUrlMax),
        width: variant.width,
        height: variant.height,
      };
    }
  }

  let best: { url: string; width?: number; height?: number } | null = null;
  for (const variant of Object.values(media.video_list)) {
    if (!variant || !isSafeExternalUrl(variant.url, true) || !isDirectMp4Url(variant.url)) {
      continue;
    }
    if (!best || (variant.width ?? 0) > (best.width ?? 0)) {
      best = {
        url: variant.url.trim(),
        width: variant.width,
        height: variant.height,
      };
    }
  }

  if (best) {
    return {
      videoUrl: best.url.slice(0, BLUEPRINT_LIMITS.videoUrlMax),
      width: best.width,
      height: best.height,
    };
  }

  return { videoUrl: '' };
}

export function mapPinterestApiBoard(raw: PinterestApiBoard): PinterestBoardSummary | null {
  const id = sanitizePinId(raw.id);
  if (!id) return null;
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 120) : 'Board sem título';
  const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 300) : '';
  const pinCount = typeof raw.pin_count === 'number' && Number.isFinite(raw.pin_count) ? Math.max(0, raw.pin_count) : 0;
  const privacy = typeof raw.privacy === 'string' ? raw.privacy.toUpperCase() : 'PUBLIC';

  let coverImageUrl = '';
  if (isSafeExternalUrl(raw.media?.image_cover_url, true)) {
    coverImageUrl = raw.media!.image_cover_url!.trim();
  } else if (Array.isArray(raw.media?.pin_thumbnail_urls)) {
    const firstValid = raw.media!.pin_thumbnail_urls!.find((u) => isSafeExternalUrl(u, true));
    if (firstValid) coverImageUrl = firstValid.trim();
  }

  const ownerUsername =
    typeof raw.owner?.username === 'string' ? raw.owner.username.trim().slice(0, 40) : '';

  return {
    id,
    name,
    description,
    pinCount,
    privacy,
    coverImageUrl,
    ownerUsername: ownerUsername || undefined,
  };
}

/**
 * Normalizes a real Pinterest API v5 timestamp without inventing dates when absent.
 * Handles ISO timestamps with or without a trailing UTC `Z` suffix.
 */
export function normalizePinTimestamp(rawDate: unknown): string {
  if (typeof rawDate !== 'string') return '';
  const trimmed = rawDate.trim();
  if (trimmed.length < 10) return '';

  const isoNoZone = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed);
  const candidate = isoNoZone ? `${trimmed}Z` : trimmed;
  const parsed = Date.parse(candidate);
  if (!Number.isFinite(parsed)) return '';
  return new Date(parsed).toISOString();
}

export function mapPinterestApiPin(
  raw: PinterestApiPin,
  boardNameById: ReadonlyMap<string, string> = new Map()
): PinterestImportedPin | null {
  const pinId = sanitizePinId(raw.id);
  if (!pinId) return null;

  const rawMediaType = typeof raw.media?.media_type === 'string' ? raw.media.media_type.toLowerCase() : '';
  const isVideo = rawMediaType.includes('video');
  const mediaType: GalleryMediaType = isVideo ? 'video' : 'image';

  const bestImage = pickBestPinImage(raw.media);
  const bestVideo = isVideo ? pickBestPinVideo(raw.media) : { videoUrl: '' };

  // Skip pins that carry neither an image/cover nor a direct video stream
  if (!bestImage.imageUrl && !bestVideo.videoUrl) {
    return null;
  }

  const width = bestImage.width ?? bestVideo.width;
  const height = bestImage.height ?? bestVideo.height;
  const aspectRatio = computeSafeAspectRatio(width, height, isVideo ? 0.5625 : 0.75);

  const boardId = sanitizePinId(raw.board_id);
  const boardName = (boardNameById.get(boardId) ?? '').trim().slice(0, BLUEPRINT_LIMITS.boardNameMax);

  const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, BLUEPRINT_LIMITS.titleMax) : '';
  const rawDesc =
    (typeof raw.description === 'string' && raw.description.trim()) ||
    (typeof raw.alt_text === 'string' && raw.alt_text.trim()) ||
    '';
  const description = rawDesc.slice(0, BLUEPRINT_LIMITS.captionMax);

  const sourceUrl = isSafeExternalUrl(raw.link, false)
    ? raw.link.trim().slice(0, BLUEPRINT_LIMITS.urlMax)
    : '';

  return {
    pinterestPinId: pinId,
    pinterestUrl: `${PINTEREST_PIN_BASE_URL}/${encodeURIComponent(pinId)}/`,
    sourceUrl,
    boardId,
    boardName,
    title,
    description,
    mediaType,
    imageUrl: bestImage.imageUrl,
    videoUrl: bestVideo.videoUrl,
    aspectRatio,
    capturedAt: normalizePinTimestamp(raw.created_at),
  };
}

/**
 * Deduplicates mapped Pins by official `pinterestPinId`, orders newest -> oldest, and enforces max limit (300).
 */
export function dedupeAndSortPins(
  pins: readonly PinterestImportedPin[],
  limit: number = MAX_PINTEREST_PINS
): PinterestImportedPin[] {
  const byId = new Map<string, PinterestImportedPin>();
  for (const pin of pins) {
    if (!pin.pinterestPinId) continue;
    if (!byId.has(pin.pinterestPinId)) {
      byId.set(pin.pinterestPinId, pin);
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => {
      const timeA = Date.parse(a.capturedAt) || 0;
      const timeB = Date.parse(b.capturedAt) || 0;
      if (timeB !== timeA) return timeB - timeA;
      return a.pinterestPinId.localeCompare(b.pinterestPinId);
    })
    .slice(0, Math.max(0, limit));
}

/**
 * Filters out Pins already stored in Firestore and respects remaining quota up to 300 Pins.
 */
export function filterNewPins(
  incomingPins: readonly PinterestImportedPin[],
  existingPinIds: ReadonlySet<string>,
  maxToAdd: number = MAX_PINTEREST_PINS
): PinterestImportedPin[] {
  const uniqueIncoming = dedupeAndSortPins(incomingPins, MAX_PINTEREST_PINS);
  const fresh: PinterestImportedPin[] = [];
  for (const pin of uniqueIncoming) {
    if (existingPinIds.has(pin.pinterestPinId)) continue;
    fresh.push(pin);
    if (fresh.length >= maxToAdd) break;
  }
  return fresh;
}
