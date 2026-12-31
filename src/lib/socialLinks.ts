import type { ProfileExternalLink, SiteProfile } from '../types/gallery';
import { isSafeMediaOrLinkUrl } from './feedOrder';

export type SocialPlatformId = 'instagram' | 'spotify' | 'tiktok' | 'pinterest';

export interface SocialLinkItem {
  id: SocialPlatformId;
  label: string;
  url: string;
}

export const DEFAULT_SOCIAL_URLS: Record<SocialPlatformId, string> = {
  instagram: 'https://www.instagram.com/victkttr/',
  spotify: 'https://open.spotify.com/user/317hpvx5mbybp5m2rp7bskxz7rou',
  tiktok: 'https://www.tiktok.com/@victkttr?lang=pt-BR',
  pinterest: 'https://br.pinterest.com/victkttr/',
};

function findMatchingExternalLink(
  links: ProfileExternalLink[],
  keyword: string
): ProfileExternalLink | undefined {
  return links.find((link) => {
    const label = link.label.toLowerCase();
    const url = link.url.toLowerCase();
    return (label.includes(keyword) || url.includes(keyword)) && isSafeMediaOrLinkUrl(link.url);
  });
}

/**
 * Resolves the 4 primary circular social buttons in strict requested order:
 * 1. Instagram, 2. Spotify, 3. TikTok, 4. Pinterest.
 * Respects custom overrides stored in SiteProfile while defaulting to the owner's official profiles.
 */
export function resolvePrimarySocialLinks(profile: SiteProfile): SocialLinkItem[] {
  const customLinks = Array.isArray(profile.externalLinks) ? profile.externalLinks : [];

  const instagramOverride = findMatchingExternalLink(customLinks, 'instagram');
  const spotifyOverride = findMatchingExternalLink(customLinks, 'spotify');
  const tiktokOverride = findMatchingExternalLink(customLinks, 'tiktok');
  const pinterestOverride = findMatchingExternalLink(customLinks, 'pinterest');

  const instagramUrl =
    instagramOverride?.url ||
    (profile.instagramHandle
      ? `https://www.instagram.com/${encodeURIComponent(profile.instagramHandle)}/`
      : DEFAULT_SOCIAL_URLS.instagram);

  const spotifyUrl = spotifyOverride?.url || DEFAULT_SOCIAL_URLS.spotify;
  const tiktokUrl = tiktokOverride?.url || DEFAULT_SOCIAL_URLS.tiktok;

  const pinterestUrl =
    pinterestOverride?.url ||
    (profile.pinterestHandle
      ? `https://br.pinterest.com/${encodeURIComponent(profile.pinterestHandle)}/`
      : DEFAULT_SOCIAL_URLS.pinterest);

  return [
    { id: 'instagram', label: 'Instagram', url: instagramUrl },
    { id: 'spotify', label: 'Spotify', url: spotifyUrl },
    { id: 'tiktok', label: 'TikTok', url: tiktokUrl },
    { id: 'pinterest', label: 'Pinterest', url: pinterestUrl },
  ];
}

/**
 * Returns additional custom external links that are not already represented by the 4 primary platforms.
 */
export function getAdditionalExternalLinks(profile: SiteProfile): ProfileExternalLink[] {
  const customLinks = Array.isArray(profile.externalLinks) ? profile.externalLinks : [];
  const primaryKeywords = ['instagram', 'spotify', 'tiktok', 'pinterest'];
  return customLinks.filter((link) => {
    if (!isSafeMediaOrLinkUrl(link.url)) return false;
    const combined = `${link.label} ${link.url}`.toLowerCase();
    return !primaryKeywords.some((kw) => combined.includes(kw));
  });
}
