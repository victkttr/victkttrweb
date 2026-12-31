import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getFeedGridClassName,
  getProfileMonogram,
  normalizeSiteProfile,
  parseAppRoute,
  sanitizeExternalLinks,
  sanitizeProfileForSave,
} from './profileHelpers';
import { DEFAULT_SITE_PROFILE } from '../types/gallery';

test('normalizeSiteProfile preserves backward compatibility with legacy Firestore profile docs', () => {
  const legacyDoc = {
    handle: 'victkttr',
    displayName: 'Victor Braga',
    bio: '11:11',
    avatarUrl: '/api/uploads/12345678-1234-1234-1234-123456789012.jpg',
    instagramHandle: 'victkttr',
    pinterestHandle: 'victkttr',
    lastPinterestSyncAt: '2026-12-30T12:00:00.000Z',
  };

  const normalized = normalizeSiteProfile(legacyDoc);
  assert.equal(normalized.handle, 'victkttr');
  assert.equal(normalized.headerNote, '');
  assert.deepEqual(normalized.externalLinks, []);
  assert.equal(normalized.feedColumns, 'compact');
  assert.equal(normalized.showHoverTitles, true);
  assert.equal(normalized.showFooterInstagram, true);
});

test('sanitizeExternalLinks blocks unsafe protocols and enforces max 5 links', () => {
  const links = sanitizeExternalLinks([
    { label: 'Spotify', url: 'https://open.spotify.com/user/test' },
    { label: 'XSS', url: 'javascript:alert(1)' },
    { label: 'Data', url: 'data:text/html,hi' },
    { label: '', url: 'https://example.com' },
    { label: 'Site 2', url: 'https://example.com/2' },
    { label: 'Site 3', url: 'https://example.com/3' },
    { label: 'Site 4', url: 'https://example.com/4' },
    { label: 'Site 5', url: 'https://example.com/5' },
    { label: 'Site 6', url: 'https://example.com/6' },
  ]);

  assert.equal(links.length, 5);
  assert.equal(links[0].label, 'Spotify');
  assert.equal(links[4].label, 'Site 5');
});

test('sanitizeProfileForSave strips @ prefixes, blocks unsafe avatar URLs, and allows empty Instagram handle', () => {
  const saved = sanitizeProfileForSave({
    ...DEFAULT_SITE_PROFILE,
    handle: 'victkttr',
    displayName: '  Victor Braga  ',
    bio: 'Editorial archive',
    headerNote: 'São Paulo',
    aboutDescription: 'Curadoria pessoal.',
    avatarUrl: 'javascript:alert(1)',
    instagramHandle: '@victkttr',
    pinterestHandle: '@victor_pins',
    externalLinks: [{ label: 'Site', url: 'https://victkttr.com' }],
    feedColumns: 'balanced',
    showHoverTitles: false,
    showFooterInstagram: false,
  });

  assert.equal(saved.displayName, 'Victor Braga');
  assert.equal(saved.avatarUrl, '');
  assert.equal(saved.instagramHandle, 'victkttr');
  assert.equal(saved.pinterestHandle, 'victor_pins');
  assert.equal(saved.feedColumns, 'balanced');
  assert.equal(saved.showHoverTitles, false);
  assert.equal(saved.showFooterInstagram, false);

  const clearedSocial = sanitizeProfileForSave({
    ...saved,
    instagramHandle: '',
  });
  assert.equal(clearedSocial.instagramHandle, '');
});

test('parseAppRoute handles /admin, direct section subroutes, and hash aliases', () => {
  assert.deepEqual(parseAppRoute('/'), { isAdmin: false, section: 'photos' });
  assert.deepEqual(parseAppRoute('/admin'), { isAdmin: true, section: 'photos' });
  assert.deepEqual(parseAppRoute('/admin/'), { isAdmin: true, section: 'photos' });
  assert.deepEqual(parseAppRoute('/admin/pinterest'), { isAdmin: true, section: 'pinterest' });
  assert.deepEqual(parseAppRoute('/admin/spotify'), { isAdmin: true, section: 'spotify' });
  assert.deepEqual(parseAppRoute('/', '#/admin/spotify'), { isAdmin: true, section: 'spotify' });
  assert.deepEqual(parseAppRoute('/admin/profile'), { isAdmin: true, section: 'profile' });
  assert.deepEqual(parseAppRoute('/admin/perfil'), { isAdmin: true, section: 'profile' });
  assert.deepEqual(parseAppRoute('/admin/curation'), { isAdmin: true, section: 'curation' });
  assert.deepEqual(parseAppRoute('/', '#/admin/pinterest'), { isAdmin: true, section: 'pinterest' });
  assert.deepEqual(parseAppRoute('/', '#admin/profile'), { isAdmin: true, section: 'profile' });
});

test('getProfileMonogram and getFeedGridClassName return clean defaults', () => {
  assert.equal(getProfileMonogram('Victor Braga', 'victkttr'), 'V');
  assert.equal(getProfileMonogram('', 'gabriela'), 'G');
  assert.match(getFeedGridClassName('compact'), /xl:columns-4/);
  assert.match(getFeedGridClassName('balanced'), /md:columns-3/);
  assert.match(getFeedGridClassName('editorial'), /sm:columns-2/);
});
