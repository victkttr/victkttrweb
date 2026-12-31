import type { GalleryItem } from '../types/gallery';
import { isSafeMediaOrLinkUrl } from './feedOrder';

export const CRITICAL_INITIAL_IMAGE_COUNT = 8;
export const DEFAULT_PER_IMAGE_TIMEOUT_MS = 2400;
export const DEFAULT_MAX_IMAGE_WAIT_MS = 4000;
export const DEFAULT_FONTS_TIMEOUT_MS = 1100;
export const MASTER_BOOT_TIMEOUT_MS = 6500;

export interface BootProgressInput {
  dataReady: boolean;
  settledImages: number;
  totalImages: number;
  fontsReady: boolean;
  ready: boolean;
}

export interface PreloadOptions {
  perImageTimeoutMs?: number;
  maxWaitMs?: number;
  onProgress?: (settled: number, total: number) => void;
  signal?: AbortSignal;
}

export interface PreloadResult {
  settled: number;
  total: number;
  timedOut: boolean;
}

/**
 * Selects the unique safe image URLs required for the initial above-the-fold
 * render (profile avatar if configured + first visible feed items).
 */
export function selectCriticalImageUrls(
  avatarUrl: string,
  orderedItems: GalleryItem[],
  maxGalleryImages: number = CRITICAL_INITIAL_IMAGE_COUNT
): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];

  if (avatarUrl && isSafeMediaOrLinkUrl(avatarUrl)) {
    seen.add(avatarUrl);
    urls.push(avatarUrl);
  }

  let addedGallery = 0;
  for (const item of orderedItems) {
    if (addedGallery >= maxGalleryImages) break;
    const candidate = item.imageUrl;
    if (!candidate || !isSafeMediaOrLinkUrl(candidate)) continue;
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    urls.push(candidate);
    addedGallery += 1;
  }

  return urls;
}

/**
 * Maps real loading milestones (Firestore profile + feed, critical images, fonts)
 * to a clean 0..100 progress percentage without artificial delays.
 */
export function computeBootProgress({
  dataReady,
  settledImages,
  totalImages,
  fontsReady,
  ready,
}: BootProgressInput): number {
  if (ready) return 100;

  if (!dataReady) {
    return fontsReady ? 24 : 14;
  }

  if (totalImages <= 0) {
    return fontsReady ? 96 : 84;
  }

  const clampedSettled = Math.max(0, Math.min(settledImages, totalImages));
  const imagePortion = Math.round((clampedSettled / totalImages) * 46);
  const fontBonus = fontsReady ? 6 : 0;
  return Math.max(44, Math.min(96, 44 + imagePortion + fontBonus));
}

/**
 * Races document font loading against a short timeout so slow font CDNs never
 * block the initial reveal.
 */
export function waitForDocumentFonts(
  timeoutMs: number = DEFAULT_FONTS_TIMEOUT_MS
): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.ready) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    document.fonts.ready.then(done, done);
  });
}

/**
 * Preloads and decodes the critical above-the-fold images using the same
 * referrerPolicy ("no-referrer") as the gallery grid so images paint instantly
 * from browser cache on reveal. Never rejects and enforces both per-image and
 * overall timeout ceilings.
 */
export function preloadCriticalImages(
  urls: string[],
  options: PreloadOptions = {}
): Promise<PreloadResult> {
  const total = urls.length;
  if (total === 0 || typeof Image === 'undefined') {
    options.onProgress?.(total, total);
    return Promise.resolve({ settled: total, total, timedOut: false });
  }

  const perImageTimeoutMs = options.perImageTimeoutMs ?? DEFAULT_PER_IMAGE_TIMEOUT_MS;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_IMAGE_WAIT_MS;

  return new Promise<PreloadResult>((resolve) => {
    let settled = 0;
    let resolved = false;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const activeImages: HTMLImageElement[] = [];

    const cleanup = () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.length = 0;
      for (const img of activeImages) {
        img.onload = null;
        img.onerror = null;
      }
      activeImages.length = 0;
      options.signal?.removeEventListener('abort', onAbort);
    };

    const finish = (timedOut: boolean) => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolve({ settled, total, timedOut });
    };

    const onAbort = () => finish(true);

    if (options.signal?.aborted) {
      finish(true);
      return;
    }

    options.signal?.addEventListener('abort', onAbort, { once: true });

    const globalTimer = setTimeout(() => finish(true), maxWaitMs);
    timers.push(globalTimer);

    urls.forEach((url) => {
      let itemDone = false;
      const img = new Image();
      activeImages.push(img);

      const markSettled = () => {
        if (itemDone || resolved) return;
        itemDone = true;
        clearTimeout(itemTimer);
        settled += 1;
        options.onProgress?.(settled, total);
        if (settled >= total) {
          finish(false);
        }
      };

      const itemTimer = setTimeout(markSettled, perImageTimeoutMs);
      timers.push(itemTimer);

      img.referrerPolicy = 'no-referrer';
      img.decoding = 'async';
      img.onload = () => {
        if (typeof img.decode === 'function') {
          img.decode().then(markSettled, markSettled);
        } else {
          markSettled();
        }
      };
      img.onerror = markSettled;
      img.src = url;

      if (img.complete) {
        if (typeof img.decode === 'function') {
          img.decode().then(markSettled, markSettled);
        } else {
          markSettled();
        }
      }
    });
  });
}
