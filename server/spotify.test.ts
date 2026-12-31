import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SPOTIFY_MINIMAL_SCOPES,
  buildSpotifyAuthorizeUrl,
  clearSpotifySnapshot,
  consumeSpotifyOAuthState,
  createSpotifyOAuthState,
  decryptSpotifyPayload,
  disconnectSpotifyAccount,
  encryptSpotifyPayload,
  exchangeSpotifyCodeForTokens,
  formatSpotifyApiError,
  getPublicSpotifyListeningData,
  getSpotifyRedirectUri,
  renderSpotifyOAuthCallbackHtml,
  saveSpotifyVisiblePlaylistIds,
  syncSpotifyMusicTaste,
  syncSpotifyPlaylists,
} from './spotify';

test('createSpotifyOAuthState and consumeSpotifyOAuthState enforce single-use browser-bound nonce', () => {
  const { state, nonce } = createSpotifyOAuthState('admin-uid-1');

  // Wrong nonce fails AND consumes the state token
  assert.equal(consumeSpotifyOAuthState(state, 'wrong-nonce').valid, false);
  assert.equal(consumeSpotifyOAuthState(state, nonce).valid, false);

  const second = createSpotifyOAuthState('admin-uid-2');
  const ok = consumeSpotifyOAuthState(second.state, second.nonce);
  assert.equal(ok.valid, true);
  assert.equal(ok.adminUid, 'admin-uid-2');

  // Replay fails
  assert.equal(consumeSpotifyOAuthState(second.state, second.nonce).valid, false);
});

test('encryptSpotifyPayload and decryptSpotifyPayload roundtrip cleanly', () => {
  const prevSecret = process.env['SPOTIFY_CLIENT_SECRET'];
  process.env['SPOTIFY_CLIENT_SECRET'] = 'test-spotify-secret-key';
  try {
    const secretPayload = JSON.stringify({ accessToken: 'tok_123', refreshToken: 'ref_456' });
    const encrypted = encryptSpotifyPayload(secretPayload);
    assert.ok(!encrypted.includes('tok_123'));
    assert.equal(decryptSpotifyPayload(encrypted), secretPayload);
  } finally {
    if (prevSecret === undefined) delete process.env['SPOTIFY_CLIENT_SECRET'];
    else process.env['SPOTIFY_CLIENT_SECRET'] = prevSecret;
  }
});

test('buildSpotifyAuthorizeUrl uses APP_URL callback and minimal read-only scopes', () => {
  const prevId = process.env['SPOTIFY_CLIENT_ID'];
  const prevSecret = process.env['SPOTIFY_CLIENT_SECRET'];
  const prevAppUrl = process.env['APP_URL'];

  process.env['SPOTIFY_CLIENT_ID'] = 'sp_client_id_test';
  process.env['SPOTIFY_CLIENT_SECRET'] = 'sp_client_secret_test';
  process.env['APP_URL'] = 'https://victkttr.vercel.app/';

  try {
    assert.equal(getSpotifyRedirectUri(), 'https://victkttr.vercel.app/auth/spotify/callback');
    const { url, nonce } = buildSpotifyAuthorizeUrl('owner-1');
    assert.ok(nonce.length >= 32);

    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://accounts.spotify.com');
    assert.equal(parsed.pathname, '/authorize');
    assert.equal(parsed.searchParams.get('client_id'), 'sp_client_id_test');
    assert.equal(
      parsed.searchParams.get('redirect_uri'),
      'https://victkttr.vercel.app/auth/spotify/callback'
    );
    assert.equal(parsed.searchParams.get('scope'), SPOTIFY_MINIMAL_SCOPES.join(' '));
    assert.equal(parsed.searchParams.get('response_type'), 'code');
  } finally {
    if (prevId === undefined) delete process.env['SPOTIFY_CLIENT_ID'];
    else process.env['SPOTIFY_CLIENT_ID'] = prevId;
    if (prevSecret === undefined) delete process.env['SPOTIFY_CLIENT_SECRET'];
    else process.env['SPOTIFY_CLIENT_SECRET'] = prevSecret;
    if (prevAppUrl === undefined) delete process.env['APP_URL'];
    else process.env['APP_URL'] = prevAppUrl;
  }
});

test('full mocked Spotify OAuth exchange, token refresh, taste sync, playlists sync, and visibility control', async () => {
  const prevId = process.env['SPOTIFY_CLIENT_ID'];
  const prevSecret = process.env['SPOTIFY_CLIENT_SECRET'];
  const prevDataDir = process.env['VICTKTTR_DATA_DIR'];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'victkttr-spotify-test-'));

  process.env['SPOTIFY_CLIENT_ID'] = 'sp_mock_id';
  process.env['SPOTIFY_CLIENT_SECRET'] = 'sp_mock_secret';
  process.env['VICTKTTR_DATA_DIR'] = tmpDir;

  let refreshCount = 0;
  let expiredOnce = false;

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url === 'https://accounts.spotify.com/api/token') {
      const bodyStr = init?.body ? String(init.body) : '';
      if (bodyStr.includes('grant_type=authorization_code')) {
        return new Response(
          JSON.stringify({
            access_token: 'access_initial',
            refresh_token: 'refresh_initial',
            token_type: 'Bearer',
            scope: SPOTIFY_MINIMAL_SCOPES.join(' '),
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (bodyStr.includes('grant_type=refresh_token')) {
        refreshCount += 1;
        return new Response(
          JSON.stringify({
            access_token: 'access_refreshed',
            token_type: 'Bearer',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    if (url === 'https://api.spotify.com/v1/me') {
      return new Response(
        JSON.stringify({
          display_name: 'Victor Braga',
          external_urls: { spotify: 'https://open.spotify.com/user/317hpvx5mbybp5m2rp7bskxz7rou' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/me/top/artists')) {
      if (!expiredOnce) {
        expiredOnce = true;
        return new Response(JSON.stringify({ error: { status: 401, message: 'Token expired' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 'artist1',
              name: 'Arctic Monkeys',
              genres: ['indie rock'],
              images: [{ url: 'https://i.scdn.co/image/am', width: 320 }],
              external_urls: { spotify: 'https://open.spotify.com/artist/artist1' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/me/top/tracks')) {
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 'track1',
              name: '505',
              duration_ms: 253586,
              artists: [{ name: 'Arctic Monkeys' }],
              album: {
                name: 'Favourite Worst Nightmare',
                images: [{ url: 'https://i.scdn.co/image/505', width: 300 }],
              },
              external_urls: { spotify: 'https://open.spotify.com/track/track1' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/me/playlists')) {
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 'plA',
              name: 'Midnight Vinyl',
              description: 'Late night &amp; cinema',
              images: [{ url: 'https://i.scdn.co/image/pla', width: 300 }],
              external_urls: { spotify: 'https://open.spotify.com/playlist/plA' },
              tracks: { total: 24 },
              owner: { display_name: 'Victor Braga' },
              public: true,
              collaborative: false,
            },
            {
              id: 'plB',
              name: 'Private Draft',
              description: 'Not for public',
              images: [],
              external_urls: { spotify: 'https://open.spotify.com/playlist/plB' },
              tracks: { total: 5 },
              owner: { display_name: 'Victor Braga' },
              public: false,
              collaborative: false,
            },
          ],
          next: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ error: 'unexpected url' }), { status: 404 });
  }) as typeof fetch;

  try {
    const { connection } = await exchangeSpotifyCodeForTokens('auth_code_123', mockFetch);
    assert.equal(connection.displayName, 'Victor Braga');

    const { snapshot: tasteSnap } = await syncSpotifyMusicTaste(mockFetch);
    assert.equal(refreshCount, 1);
    assert.equal(tasteSnap.taste.short_term.artists[0].name, 'Arctic Monkeys');
    assert.equal(tasteSnap.taste.medium_term.tracks[0].name, '505');

    const { snapshot: plSnap } = await syncSpotifyPlaylists(mockFetch);
    assert.equal(plSnap.playlists.length, 2);
    assert.deepEqual(plSnap.visiblePlaylistIds, ['plA']);

    const pub1 = await getPublicSpotifyListeningData();
    assert.equal(pub1.playlists.length, 1);
    assert.equal(pub1.playlists[0].id, 'plA');
    assert.equal(pub1.playlists[0].description, 'Late night & cinema');

    await saveSpotifyVisiblePlaylistIds([]);
    const pub2 = await getPublicSpotifyListeningData();
    assert.equal(pub2.playlists.length, 0);
    assert.equal(pub2.hasData, true);
  } finally {
    await disconnectSpotifyAccount();
    await clearSpotifySnapshot();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevDataDir === undefined) delete process.env['VICTKTTR_DATA_DIR'];
    else process.env['VICTKTTR_DATA_DIR'] = prevDataDir;
    if (prevId === undefined) delete process.env['SPOTIFY_CLIENT_ID'];
    else process.env['SPOTIFY_CLIENT_ID'] = prevId;
    if (prevSecret === undefined) delete process.env['SPOTIFY_CLIENT_SECRET'];
    else process.env['SPOTIFY_CLIENT_SECRET'] = prevSecret;
  }
});

test('formatSpotifyApiError and renderSpotifyOAuthCallbackHtml handle errors safely', () => {
  assert.ok(formatSpotifyApiError(403, { error: { message: 'User not registered' } }).includes('Development Mode'));
  assert.ok(formatSpotifyApiError(429, {}).includes('Limite'));
  const html = renderSpotifyOAuthCallbackHtml(false, '<script>alert(1)</script>');
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('SPOTIFY_OAUTH_ERROR'));
});
