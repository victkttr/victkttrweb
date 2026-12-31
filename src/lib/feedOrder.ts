import type { GalleryItem, PinOrderMode } from '../types/gallery.js';

function createSeededRng(seed: number): () => number {
  let state = (Math.floor(seed) >>> 0) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Sorts unified gallery items (photos + Pinterest Pins):
 * - Items with manual positive `sortOrder` appear first in ascending `sortOrder` (1, 2, 3...)
 * - All remaining items (`sortOrder === 0`) are ordered strictly chronologically newest -> oldest by `capturedAt`
 */
export function sortUnifiedFeed(items: GalleryItem[]): GalleryItem[] {
  return [...items].sort((a, b) => {
    const aPinned = a.sortOrder > 0;
    const bPinned = b.sortOrder > 0;

    if (aPinned && bPinned) {
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    } else if (aPinned) {
      return -1;
    } else if (bPinned) {
      return 1;
    }

    const timeA = Date.parse(a.capturedAt) || 0;
    const timeB = Date.parse(b.capturedAt) || 0;
    if (timeB !== timeA) return timeB - timeA;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Orders the public feed honoring either chronological mode or randomized Pin mode.
 * - Pinned items (`sortOrder > 0`) always remain first in explicit `sortOrder`.
 * - In `'random'` mode, unpinned Pinterest Pins are shuffled deterministically using `pinShuffleSeed`
 *   instead of being ordered by date, and seamlessly interleaved with chronological personal photos.
 */
export function orderGalleryFeed(
  items: GalleryItem[],
  options: { pinOrderMode: PinOrderMode; pinShuffleSeed: number }
): GalleryItem[] {
  if (options.pinOrderMode !== 'random') {
    return sortUnifiedFeed(items);
  }

  const pinned = sortUnifiedFeed(items.filter((item) => item.sortOrder > 0));
  const unpinnedPhotos = sortUnifiedFeed(
    items.filter((item) => item.sortOrder <= 0 && item.type === 'photo')
  );
  const unpinnedPinsBase = items
    .filter((item) => item.sortOrder <= 0 && item.type === 'pinterest_pin')
    .sort((a, b) => a.id.localeCompare(b.id));

  if (unpinnedPinsBase.length === 0) {
    return [...pinned, ...unpinnedPhotos];
  }

  const rng = createSeededRng(options.pinShuffleSeed || 1);
  const shuffledPins = seededShuffle(unpinnedPinsBase, rng);

  if (unpinnedPhotos.length === 0) {
    return [...pinned, ...shuffledPins];
  }

  // Seamlessly interleave chronological photos and shuffled Pins without separating them into blocks
  const merged: GalleryItem[] = [];
  const totalSlots = unpinnedPhotos.length + shuffledPins.length;
  const photoSlotIndices = new Set(
    seededShuffle(
      Array.from({ length: totalSlots }, (_, idx) => idx),
      rng
    ).slice(0, unpinnedPhotos.length)
  );

  let photoCursor = 0;
  let pinCursor = 0;
  for (let slot = 0; slot < totalSlots; slot += 1) {
    if (photoSlotIndices.has(slot) && photoCursor < unpinnedPhotos.length) {
      merged.push(unpinnedPhotos[photoCursor]);
      photoCursor += 1;
    } else if (pinCursor < shuffledPins.length) {
      merged.push(shuffledPins[pinCursor]);
      pinCursor += 1;
    }
  }

  return [...pinned, ...merged];
}

/**
 * Filters public items strictly to `visibility === 'published'`.
 */
export function filterPublicFeed(items: GalleryItem[]): GalleryItem[] {
  return sortUnifiedFeed(items.filter((item) => item.visibility === 'published'));
}

/**
 * Groups items chronologically by year (newest year first) for the Archive index.
 */
export interface ArchiveYearGroup {
  year: string;
  count: number;
  items: GalleryItem[];
}

export function groupFeedByYear(items: GalleryItem[]): ArchiveYearGroup[] {
  const sorted = sortUnifiedFeed(items);
  const map = new Map<string, GalleryItem[]>();

  for (const item of sorted) {
    const date = new Date(item.capturedAt);
    const year = Number.isNaN(date.getTime()) ? 'Sem data' : String(date.getUTCFullYear());
    const bucket = map.get(year) ?? [];
    bucket.push(item);
    map.set(year, bucket);
  }

  return Array.from(map.entries())
    .sort(([yearA], [yearB]) => yearB.localeCompare(yearA))
    .map(([year, grouped]) => ({
      year,
      count: grouped.length,
      items: grouped,
    }));
}

/**
 * Validates that a dynamic href/src URL uses a safe scheme (https:, http:, or root-relative /).
 * Blocks javascript:, data:, vbscript:, etc.
 */
export function isSafeMediaOrLinkUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/api/uploads/') || trimmed.startsWith('/assets/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Computes cosine similarity between two equal-length embedding vectors.
 */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}

/**
 * Ranks candidate embedding entries against a target query vector by descending cosine similarity.
 */
export function rankBySimilarity(
  queryVector: readonly number[],
  candidates: Array<{ id: string; vector: readonly number[] }>,
  limit: number = 12,
  minScore: number = 0.2
): Array<{ id: string; score: number }> {
  return candidates
    .map((candidate) => ({
      id: candidate.id,
      score: cosineSimilarity(queryVector, candidate.vector),
    }))
    .filter((entry) => entry.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/**
 * Formats an ISO date into minimalist Portuguese editorial date (e.g. "30 dez 2026").
 */
export function formatEditorialDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(date)
    .replace(/\./g, '')
    .toLowerCase();
}
