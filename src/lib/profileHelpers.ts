import {
  BLUEPRINT_LIMITS,
  DEFAULT_SITE_PROFILE,
  type FeedColumnPreset,
  type PinOrderMode,
  type ProfileExternalLink,
  type SiteProfile,
} from '../types/gallery';

export type AdminSection = 'photos' | 'pinterest' | 'spotify' | 'profile' | 'curation';

export const MAX_PIN_SHUFFLE_SEED = 2147483647;

export function isValidFeedColumnPreset(value: unknown): value is FeedColumnPreset {
  return value === 'compact' || value === 'balanced' || value === 'editorial';
}

export function isValidPinOrderMode(value: unknown): value is PinOrderMode {
  return value === 'chronological' || value === 'random';
}

export function clampShuffleSeed(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(MAX_PIN_SHUFFLE_SEED, Math.max(0, Math.floor(value)));
}

export function generateRandomShuffleSeed(previousSeed?: number): number {
  let next = Math.floor(Math.random() * (MAX_PIN_SHUFFLE_SEED - 1)) + 1;
  if (previousSeed !== undefined && next === previousSeed) {
    next = (next % (MAX_PIN_SHUFFLE_SEED - 1)) + 1;
  }
  return next;
}

export function isSafeHttpUrl(
  rawUrl: string,
  maxLen: number = BLUEPRINT_LIMITS.externalLinkUrlMax
): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > maxLen) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeExternalLinks(raw: unknown): ProfileExternalLink[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: ProfileExternalLink[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const label =
      typeof record.label === 'string'
        ? record.label.trim().slice(0, BLUEPRINT_LIMITS.externalLinkLabelMax)
        : '';
    const url =
      typeof record.url === 'string'
        ? record.url.trim().slice(0, BLUEPRINT_LIMITS.externalLinkUrlMax)
        : '';
    if (!label || !isSafeHttpUrl(url)) continue;
    cleaned.push({ label, url });
    if (cleaned.length >= BLUEPRINT_LIMITS.maxExternalLinks) break;
  }
  return cleaned;
}

/**
 * Normalizes a SiteProfile document read from Firestore, preserving backward compatibility
 * with older documents that did not yet have the expanded profile settings fields.
 */
export function normalizeSiteProfile(raw?: Partial<SiteProfile> | null): SiteProfile {
  if (!raw) return { ...DEFAULT_SITE_PROFILE, externalLinks: [] };

  return {
    handle:
      typeof raw.handle === 'string' && raw.handle.trim()
        ? raw.handle.trim().slice(0, BLUEPRINT_LIMITS.handleMax)
        : DEFAULT_SITE_PROFILE.handle,
    displayName:
      typeof raw.displayName === 'string' && raw.displayName.trim()
        ? raw.displayName.trim().slice(0, BLUEPRINT_LIMITS.displayNameMax)
        : DEFAULT_SITE_PROFILE.displayName,
    bio:
      typeof raw.bio === 'string'
        ? raw.bio.slice(0, BLUEPRINT_LIMITS.bioMax)
        : DEFAULT_SITE_PROFILE.bio,
    headerNote:
      typeof raw.headerNote === 'string'
        ? raw.headerNote.slice(0, BLUEPRINT_LIMITS.headerNoteMax)
        : DEFAULT_SITE_PROFILE.headerNote,
    aboutDescription:
      typeof raw.aboutDescription === 'string'
        ? raw.aboutDescription.slice(0, BLUEPRINT_LIMITS.aboutDescriptionMax)
        : DEFAULT_SITE_PROFILE.aboutDescription,
    avatarUrl:
      typeof raw.avatarUrl === 'string' ? raw.avatarUrl.slice(0, BLUEPRINT_LIMITS.urlMax) : '',
    instagramHandle:
      typeof raw.instagramHandle === 'string'
        ? raw.instagramHandle.slice(0, BLUEPRINT_LIMITS.socialHandleMax)
        : DEFAULT_SITE_PROFILE.instagramHandle,
    pinterestHandle:
      typeof raw.pinterestHandle === 'string'
        ? raw.pinterestHandle.slice(0, BLUEPRINT_LIMITS.socialHandleMax)
        : DEFAULT_SITE_PROFILE.pinterestHandle,
    externalLinks: sanitizeExternalLinks(raw.externalLinks),
    feedColumns: isValidFeedColumnPreset(raw.feedColumns)
      ? raw.feedColumns
      : DEFAULT_SITE_PROFILE.feedColumns,
    showHoverTitles:
      typeof raw.showHoverTitles === 'boolean'
        ? raw.showHoverTitles
        : DEFAULT_SITE_PROFILE.showHoverTitles,
    showFooterInstagram:
      typeof raw.showFooterInstagram === 'boolean'
        ? raw.showFooterInstagram
        : DEFAULT_SITE_PROFILE.showFooterInstagram,
    pinOrderMode: isValidPinOrderMode(raw.pinOrderMode)
      ? raw.pinOrderMode
      : DEFAULT_SITE_PROFILE.pinOrderMode,
    pinShuffleSeed: clampShuffleSeed(raw.pinShuffleSeed),
    lastPinterestSyncAt:
      typeof raw.lastPinterestSyncAt === 'string' ? raw.lastPinterestSyncAt.slice(0, 64) : '',
  };
}

/**
 * Sanitizes and validates a SiteProfile payload so it strictly satisfies both
 * `firebase-blueprint.json` and `firestore.rules` before writing.
 */
export function sanitizeProfileForSave(profile: SiteProfile): Omit<SiteProfile, 'updatedAt'> {
  const cleanHandle = (profile.handle || '').trim().slice(0, BLUEPRINT_LIMITS.handleMax);
  const handle = BLUEPRINT_LIMITS.handlePattern.test(cleanHandle)
    ? cleanHandle
    : DEFAULT_SITE_PROFILE.handle;

  const cleanInsta = (profile.instagramHandle || '')
    .trim()
    .replace(/^@+/, '')
    .slice(0, BLUEPRINT_LIMITS.socialHandleMax);

  const cleanPinterest = (profile.pinterestHandle || '')
    .trim()
    .replace(/^@+/, '')
    .slice(0, BLUEPRINT_LIMITS.socialHandleMax);

  const rawAvatar = (profile.avatarUrl || '').trim().slice(0, BLUEPRINT_LIMITS.urlMax);
  const safeAvatar =
    rawAvatar === '' ||
    rawAvatar.startsWith('/api/uploads/') ||
    isSafeHttpUrl(rawAvatar, BLUEPRINT_LIMITS.urlMax)
      ? rawAvatar
      : '';

  return {
    handle,
    displayName:
      (profile.displayName || '').trim().slice(0, BLUEPRINT_LIMITS.displayNameMax) || handle,
    bio: (profile.bio || '').trim().slice(0, BLUEPRINT_LIMITS.bioMax),
    headerNote: (profile.headerNote || '').trim().slice(0, BLUEPRINT_LIMITS.headerNoteMax),
    aboutDescription: (profile.aboutDescription || '')
      .trim()
      .slice(0, BLUEPRINT_LIMITS.aboutDescriptionMax),
    avatarUrl: safeAvatar,
    instagramHandle: BLUEPRINT_LIMITS.socialHandlePattern.test(cleanInsta) ? cleanInsta : '',
    pinterestHandle: BLUEPRINT_LIMITS.pinterestHandlePattern.test(cleanPinterest)
      ? cleanPinterest
      : '',
    externalLinks: sanitizeExternalLinks(profile.externalLinks),
    feedColumns: isValidFeedColumnPreset(profile.feedColumns) ? profile.feedColumns : 'compact',
    showHoverTitles: Boolean(profile.showHoverTitles),
    showFooterInstagram: Boolean(profile.showFooterInstagram),
    pinOrderMode: isValidPinOrderMode(profile.pinOrderMode)
      ? profile.pinOrderMode
      : 'chronological',
    pinShuffleSeed: clampShuffleSeed(profile.pinShuffleSeed),
    lastPinterestSyncAt: (profile.lastPinterestSyncAt || '').trim().slice(0, 64),
  };
}

export function getProfileMonogram(displayName: string, handle: string): string {
  const source = (displayName || handle || 'V').trim();
  return (source.charAt(0) || 'V').toUpperCase();
}

export function getFeedGridClassName(preset: FeedColumnPreset): string {
  switch (preset) {
    case 'editorial':
      return 'columns-1 sm:columns-2 gap-4 md:gap-7';
    case 'balanced':
      return 'columns-2 md:columns-3 gap-3 md:gap-6';
    case 'compact':
    default:
      return 'columns-2 md:columns-3 xl:columns-4 gap-3 md:gap-5';
  }
}

/**
 * Parses both path-based (`/admin`, `/admin/profile`, `/admin/pinterest`, etc.)
 * and hash-based (`#/admin`, `#/admin/pinterest`) routes reliably.
 */
export function parseAppRoute(
  pathname: string,
  hash: string = ''
): { isAdmin: boolean; section: AdminSection } {
  const normalizedPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const normalizedHash = (hash || '').replace(/^#/, '').replace(/\/+$/, '');

  const candidate =
    normalizedPath === '/admin' || normalizedPath.startsWith('/admin/')
      ? normalizedPath
      : normalizedHash === '/admin' ||
        normalizedHash === 'admin' ||
        normalizedHash.startsWith('/admin/') ||
        normalizedHash.startsWith('admin/')
      ? normalizedHash.startsWith('/')
        ? normalizedHash
        : `/${normalizedHash}`
      : null;

  if (!candidate) {
    return { isAdmin: false, section: 'photos' };
  }

  const segment = candidate.slice('/admin'.length).replace(/^\/+/, '').split('/')[0]?.toLowerCase();
  if (segment === 'pinterest') return { isAdmin: true, section: 'pinterest' };
  if (segment === 'spotify' || segment === 'listening') return { isAdmin: true, section: 'spotify' };
  if (segment === 'profile' || segment === 'perfil') return { isAdmin: true, section: 'profile' };
  if (segment === 'curation' || segment === 'curadoria') return { isAdmin: true, section: 'curation' };
  return { isAdmin: true, section: 'photos' };
}
