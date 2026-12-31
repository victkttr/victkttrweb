import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vercelHandler from '../api/index';
import { getAppUrl, getRedirectUri, createPinterestOAuthState, consumePinterestOAuthState } from './pinterest';
import { getSpotifyRedirectUri, createSpotifyOAuthState, consumeSpotifyOAuthState } from './spotify';
import { isAllowedFirebaseStorageUrl, getFirebaseStorageBucket } from './mediaStorage';
import { getWritableDataDir } from './serverStore';
import { sanitizeProfileForSave } from '../src/lib/profileHelpers';
import { DEFAULT_SITE_PROFILE } from '../src/types/gallery';

function startEphemeralServer(handler: http.RequestListener): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind ephemeral port');
      }
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('vercel.json is valid and maps /api/*, /auth/*, and SPA fallback properly', () => {
  const raw = fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8');
  const parsed = JSON.parse(raw) as {
    buildCommand?: string;
    outputDirectory?: string;
    functions?: Record<string, { maxDuration?: number; includeFiles?: string }>;
    rewrites?: Array<{ source: string; destination: string }>;
  };

  assert.equal(parsed.buildCommand, 'npm run build');
  assert.equal(parsed.outputDirectory, 'dist');
  assert.ok(parsed.functions?.['api/index.ts']);
  assert.equal(parsed.functions?.['api/index.ts']?.maxDuration, 60);

  const rewrites = parsed.rewrites ?? [];
  assert.equal(rewrites[0]?.source, '/api/(.*)');
  assert.equal(rewrites[0]?.destination, '/api');
  assert.equal(rewrites[1]?.source, '/auth/(.*)');
  assert.equal(rewrites[1]?.destination, '/api');
  assert.equal(rewrites[2]?.source, '/(.*)');
  assert.equal(rewrites[2]?.destination, '/index.html');
});

test('api/index.ts exports a Vercel-compatible Express handler serving API, admin auth guard, OAuth callbacks, and legacy uploads', async () => {
  assert.equal(typeof vercelHandler, 'function');
  const { server, baseUrl } = await startEphemeralServer(vercelHandler);

  try {
    // 1. Public Spotify endpoint returns 200 JSON
    const spRes = await fetch(`${baseUrl}/api/spotify/public`);
    assert.equal(spRes.status, 200);
    const spData = (await spRes.json()) as { taste?: unknown; playlists?: unknown[] };
    assert.ok(spData.taste && Array.isArray(spData.playlists));

    // 2. Protected admin routes strictly reject unauthenticated calls with 401
    for (const route of [
      '/api/admin/session',
      '/api/admin/pinterest/status',
      '/api/admin/spotify/status',
    ]) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 401, `Expected 401 for ${route}`);
    }

    // 3. OAuth callbacks reject missing/invalid state with 400 HTML
    const ptCb = await fetch(`${baseUrl}/auth/callback?code=abc&state=invalid`);
    assert.equal(ptCb.status, 400);
    assert.match(ptCb.headers.get('content-type') || '', /text\/html/i);

    const spCb = await fetch(`${baseUrl}/auth/spotify/callback?code=abc&state=invalid`);
    assert.equal(spCb.status, 400);
    assert.match(spCb.headers.get('content-type') || '', /text\/html/i);

    // 4. Invalid upload filename returns 400 JSON; existing legacy upload serves 200 image
    const badUpload = await fetch(`${baseUrl}/api/uploads/../../etc/passwd`);
    assert.ok(badUpload.status === 400 || badUpload.status === 404);

    const existingLegacy = path.resolve(
      process.cwd(),
      'data',
      'uploads',
      '05915df1-116e-4297-b288-ffccc297877f.jpg'
    );
    if (fs.existsSync(existingLegacy)) {
      const okUpload = await fetch(
        `${baseUrl}/api/uploads/05915df1-116e-4297-b288-ffccc297877f.jpg`
      );
      assert.equal(okUpload.status, 200);
      assert.match(okUpload.headers.get('content-type') || '', /image\/jpeg/i);
    }

    // 5. Unknown /api/* returns JSON 404 (never falls through to SPA HTML)
    const missing = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(missing.status, 404);
    assert.match(missing.headers.get('content-type') || '', /application\/json/i);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('getAppUrl and OAuth callbacks resolve https://victkttr.vercel.app across APP_URL and Vercel env vars', () => {
  const prevAppUrl = process.env['APP_URL'];
  const prevProdUrl = process.env['VERCEL_PROJECT_PRODUCTION_URL'];
  const prevVercelUrl = process.env['VERCEL_URL'];

  try {
    process.env['APP_URL'] = 'https://victkttr.vercel.app/';
    delete process.env['VERCEL_PROJECT_PRODUCTION_URL'];
    delete process.env['VERCEL_URL'];
    assert.equal(getAppUrl(), 'https://victkttr.vercel.app');
    assert.equal(getRedirectUri('/auth/callback'), 'https://victkttr.vercel.app/auth/callback');
    assert.equal(getSpotifyRedirectUri(), 'https://victkttr.vercel.app/auth/spotify/callback');

    // Fallback to VERCEL_PROJECT_PRODUCTION_URL when APP_URL is unset
    delete process.env['APP_URL'];
    process.env['VERCEL_PROJECT_PRODUCTION_URL'] = 'victkttr.vercel.app';
    assert.equal(getAppUrl(), 'https://victkttr.vercel.app');
    assert.equal(getRedirectUri('/auth/callback'), 'https://victkttr.vercel.app/auth/callback');
    assert.equal(getSpotifyRedirectUri(), 'https://victkttr.vercel.app/auth/spotify/callback');
  } finally {
    if (prevAppUrl === undefined) delete process.env['APP_URL'];
    else process.env['APP_URL'] = prevAppUrl;
    if (prevProdUrl === undefined) delete process.env['VERCEL_PROJECT_PRODUCTION_URL'];
    else process.env['VERCEL_PROJECT_PRODUCTION_URL'] = prevProdUrl;
    if (prevVercelUrl === undefined) delete process.env['VERCEL_URL'];
    else process.env['VERCEL_URL'] = prevVercelUrl;
  }
});

test('stateless HMAC OAuth state verifies cleanly across separate Vercel serverless instances', () => {
  const prevPtSecret = process.env['PINTEREST_CLIENT_SECRET'];
  const prevSpSecret = process.env['SPOTIFY_CLIENT_SECRET'];
  process.env['PINTEREST_CLIENT_SECRET'] = 'vercel-pt-secret-test';
  process.env['SPOTIFY_CLIENT_SECRET'] = 'vercel-sp-secret-test';

  try {
    const pt = createPinterestOAuthState('admin_vercel_1');
    const sp = createSpotifyOAuthState('admin_vercel_2');

    // Simulate a fresh cold-start serverless instance (empty in-memory state map)
    const g = globalThis as Record<string, unknown>;
    (g.__pinterestUsedStateJtis as Map<string, number>)?.clear();
    (g.__spotifyUsedStateJtis as Map<string, number>)?.clear();

    assert.deepEqual(consumePinterestOAuthState(pt.state, pt.nonce), {
      valid: true,
      adminUid: 'admin_vercel_1',
    });
    assert.deepEqual(consumeSpotifyOAuthState(sp.state, sp.nonce), {
      valid: true,
      adminUid: 'admin_vercel_2',
    });

    // Tampered payload fails
    const tampered = `${pt.state.slice(0, -4)}AAAA`;
    assert.equal(consumePinterestOAuthState(tampered, pt.nonce).valid, false);
  } finally {
    if (prevPtSecret === undefined) delete process.env['PINTEREST_CLIENT_SECRET'];
    else process.env['PINTEREST_CLIENT_SECRET'] = prevPtSecret;
    if (prevSpSecret === undefined) delete process.env['SPOTIFY_CLIENT_SECRET'];
    else process.env['SPOTIFY_CLIENT_SECRET'] = prevSpSecret;
  }
});

test('Firebase Storage URL allowlist blocks SSRF and sanitizeProfileForSave preserves Storage avatar URLs', () => {
  const bucket = getFirebaseStorageBucket();
  assert.ok(bucket.length > 0);

  const validStorageUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/uploads%2F05915df1-116e-4297-b288-ffccc297877f.jpg?alt=media&token=12345678-1234-1234-1234-1234567890ab`;
  assert.equal(isAllowedFirebaseStorageUrl(validStorageUrl), true);

  // SSRF / foreign bucket guards
  assert.equal(
    isAllowedFirebaseStorageUrl(
      'https://firebasestorage.googleapis.com/v0/b/evil-bucket/o/uploads%2Ftest.jpg?alt=media'
    ),
    false
  );
  assert.equal(isAllowedFirebaseStorageUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isAllowedFirebaseStorageUrl('http://127.0.0.1:3000/api/admin/session'), false);

  const sanitized = sanitizeProfileForSave({
    ...DEFAULT_SITE_PROFILE,
    avatarUrl: validStorageUrl,
  });
  assert.equal(sanitized.avatarUrl, validStorageUrl);
});

test('serverStore switches writable directory to OS tmpdir when running on Vercel', () => {
  const prevVercel = process.env['VERCEL'];
  const prevOverride = process.env['VICTKTTR_DATA_DIR'];
  try {
    delete process.env['VICTKTTR_DATA_DIR'];
    process.env['VERCEL'] = '1';
    assert.equal(getWritableDataDir(), path.join(os.tmpdir(), 'victkttr-data'));
  } finally {
    if (prevVercel === undefined) delete process.env['VERCEL'];
    else process.env['VERCEL'] = prevVercel;
    if (prevOverride === undefined) delete process.env['VICTKTTR_DATA_DIR'];
    else process.env['VICTKTTR_DATA_DIR'] = prevOverride;
  }
});
