import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SITE_PROFILE } from '../types/gallery';
import {
  DEFAULT_SOCIAL_URLS,
  getAdditionalExternalLinks,
  resolvePrimarySocialLinks,
} from './socialLinks';

test('resolvePrimarySocialLinks returns Instagram, Spotify, TikTok, Pinterest in exact order with official URLs', () => {
  const links = resolvePrimarySocialLinks({ ...DEFAULT_SITE_PROFILE });
  assert.deepEqual(
    links.map((l) => l.id),
    ['instagram', 'spotify', 'tiktok', 'pinterest']
  );
  assert.equal(links[0].url, DEFAULT_SOCIAL_URLS.instagram);
  assert.equal(links[1].url, DEFAULT_SOCIAL_URLS.spotify);
  assert.equal(links[2].url, DEFAULT_SOCIAL_URLS.tiktok);
  assert.equal(links[3].url, DEFAULT_SOCIAL_URLS.pinterest);
});

test('resolvePrimarySocialLinks respects custom externalLink overrides and keeps extra links separate', () => {
  const profile = {
    ...DEFAULT_SITE_PROFILE,
    externalLinks: [
      { label: 'Spotify', url: 'https://open.spotify.com/user/custom123' },
      { label: 'Letterboxd', url: 'https://letterboxd.com/victkttr/' },
    ],
  };

  const primary = resolvePrimarySocialLinks(profile);
  assert.equal(primary[1].url, 'https://open.spotify.com/user/custom123');

  const extra = getAdditionalExternalLinks(profile);
  assert.equal(extra.length, 1);
  assert.equal(extra[0].label, 'Letterboxd');
});
