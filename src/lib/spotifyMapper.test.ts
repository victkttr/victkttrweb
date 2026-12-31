import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPublicSpotifyPayload,
  formatTrackDuration,
  mapSpotifyArtist,
  mapSpotifyPlaylist,
  mapSpotifyTrack,
  reconcileVisiblePlaylistIds,
  sanitizeSpotifyDescription,
} from './spotifyMapper';
import { createEmptySpotifyTaste, type SpotifyAdminSnapshot } from '../types/spotify';

test('mapSpotifyArtist maps valid artist, prefers medium image, and rejects unsafe URLs', () => {
  const artist = mapSpotifyArtist({
    id: '7Ln80lUS6He07XvHI8qqHH',
    name: 'Arctic Monkeys',
    genres: ['garage rock', 'modern rock'],
    images: [
      { url: 'https://i.scdn.co/image/large', width: 1000 },
      { url: 'https://i.scdn.co/image/medium', width: 320 },
    ],
    external_urls: { spotify: 'https://open.spotify.com/artist/7Ln80lUS6He07XvHI8qqHH' },
  });

  assert.ok(artist);
  assert.equal(artist.name, 'Arctic Monkeys');
  assert.equal(artist.imageUrl, 'https://i.scdn.co/image/medium');
  assert.equal(artist.spotifyUrl, 'https://open.spotify.com/artist/7Ln80lUS6He07XvHI8qqHH');

  const fallbackUrlArtist = mapSpotifyArtist({
    id: 'artist123',
    name: 'Frank Ocean',
    images: [{ url: 'javascript:alert(1)', width: 320 }],
    external_urls: { spotify: 'https://evil.example/artist/artist123' },
  });
  assert.ok(fallbackUrlArtist);
  assert.equal(fallbackUrlArtist.imageUrl, '');
  assert.equal(fallbackUrlArtist.spotifyUrl, 'https://open.spotify.com/artist/artist123');
});

test('mapSpotifyTrack maps track metadata and formats duration', () => {
  const track = mapSpotifyTrack({
    id: '3n3Ppam7vgaVa1iaRUc9Lp',
    name: 'Mr. Brightside',
    duration_ms: 222973,
    artists: [{ name: 'The Killers' }],
    album: {
      name: 'Hot Fuss',
      images: [{ url: 'https://i.scdn.co/image/album300', width: 300 }],
    },
    external_urls: { spotify: 'https://open.spotify.com/track/3n3Ppam7vgaVa1iaRUc9Lp' },
  });

  assert.ok(track);
  assert.equal(track.name, 'Mr. Brightside');
  assert.deepEqual(track.artists, ['The Killers']);
  assert.equal(track.imageUrl, 'https://i.scdn.co/image/album300');
  assert.equal(formatTrackDuration(track.durationMs), '3:42');
});

test('sanitizeSpotifyDescription strips HTML tags and decodes entities cleanly', () => {
  const cleaned = sanitizeSpotifyDescription(
    'Late night &amp; <a href="spotify:playlist:123">editorial</a> vibes &#x27;26'
  );
  assert.equal(cleaned, "Late night & editorial vibes '26");
});

test('reconcileVisiblePlaylistIds defaults to public playlists on first sync and preserves choices thereafter', () => {
  const p1 = mapSpotifyPlaylist({
    id: 'plPublic1',
    name: 'Noite',
    public: true,
    tracks: { total: 14 },
  })!;
  const p2 = mapSpotifyPlaylist({
    id: 'plPrivate2',
    name: 'Rascunho',
    public: false,
    tracks: { total: 6 },
  })!;

  const firstSync = reconcileVisiblePlaylistIds([p1, p2], [], false);
  assert.deepEqual(firstSync, ['plPublic1']);

  const manualHidden = reconcileVisiblePlaylistIds([p1, p2], ['plPrivate2'], true);
  assert.deepEqual(manualHidden, ['plPrivate2']);
});

test('buildPublicSpotifyPayload excludes hidden playlists and reflects hasData accurately', () => {
  const p1 = mapSpotifyPlaylist({ id: 'pl1', name: 'Visível', public: true, tracks: { total: 12 } })!;
  const p2 = mapSpotifyPlaylist({ id: 'pl2', name: 'Privada', public: false, tracks: { total: 4 } })!;

  const snapshot: SpotifyAdminSnapshot = {
    taste: createEmptySpotifyTaste(),
    playlists: [p1, p2],
    visiblePlaylistIds: ['pl1'],
    lastTasteSyncAt: '',
    lastPlaylistsSyncAt: '2026-12-31T10:00:00.000Z',
  };

  const payload = buildPublicSpotifyPayload(
    snapshot,
    'https://open.spotify.com/user/317hpvx5mbybp5m2rp7bskxz7rou'
  );

  assert.equal(payload.hasData, true);
  assert.equal(payload.playlists.length, 1);
  assert.equal(payload.playlists[0].id, 'pl1');
});
