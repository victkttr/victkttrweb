import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PINTEREST_READ_ONLY_SCOPES,
  buildPinterestAuthorizeUrl,
  consumePinterestOAuthState,
  createPinterestOAuthState,
  decryptPayload,
  encryptPayload,
  formatPinterestApiError,
  getPinterestApiBase,
  getRedirectUri,
  renderOAuthCallbackHtml,
} from './pinterest';

test('getPinterestApiBase normalizes official Pinterest API v5 URLs and blocks arbitrary hosts', () => {
  const prevBase = process.env['PINTEREST_API_BASE'];
  try {
    process.env['PINTEREST_API_BASE'] = '';
    assert.equal(getPinterestApiBase(), 'https://api.pinterest.com/v5');

    process.env['PINTEREST_API_BASE'] = 'https://api.pinterest.com/v5/';
    assert.equal(getPinterestApiBase(), 'https://api.pinterest.com/v5');

    process.env['PINTEREST_API_BASE'] = 'https://api.pinterest.com';
    assert.equal(getPinterestApiBase(), 'https://api.pinterest.com/v5');

    process.env['PINTEREST_API_BASE'] = 'https://api-sandbox.pinterest.com/v5';
    assert.equal(getPinterestApiBase(), 'https://api-sandbox.pinterest.com/v5');

    // SSRF guard: arbitrary hosts fall back safely to official API base
    process.env['PINTEREST_API_BASE'] = 'https://evil.example.com/v5';
    assert.equal(getPinterestApiBase(), 'https://api.pinterest.com/v5');
  } finally {
    if (prevBase === undefined) delete process.env['PINTEREST_API_BASE'];
    else process.env['PINTEREST_API_BASE'] = prevBase;
  }
});

test('OAuth state + browser-bound nonce enforces single-use and rejects wrong nonces', () => {
  const { state, nonce } = createPinterestOAuthState('admin_uid_1');

  // Wrong nonce fails AND consumes state (single-use anti-replay)
  const wrong = consumePinterestOAuthState(state, 'wrong_nonce');
  assert.equal(wrong.valid, false);

  const replay = consumePinterestOAuthState(state, nonce);
  assert.equal(replay.valid, false);

  // Fresh valid state + matching nonce succeeds once, then cannot be replayed
  const fresh = createPinterestOAuthState('admin_uid_2');
  const ok = consumePinterestOAuthState(fresh.state, fresh.nonce);
  assert.equal(ok.valid, true);
  assert.equal(ok.adminUid, 'admin_uid_2');

  const secondUse = consumePinterestOAuthState(fresh.state, fresh.nonce);
  assert.equal(secondUse.valid, false);
});

test('buildPinterestAuthorizeUrl builds official Pinterest OAuth URL with boards:read,pins:read and APP_URL redirect', () => {
  const prevId = process.env['PINTEREST_CLIENT_ID'];
  const prevSecret = process.env['PINTEREST_CLIENT_SECRET'];
  const prevAppUrl = process.env['APP_URL'];

  try {
    process.env['PINTEREST_CLIENT_ID'] = 'test_client_id_123';
    process.env['PINTEREST_CLIENT_SECRET'] = 'test_client_secret_456';
    process.env['APP_URL'] = 'https://example.run.app/';

    const { url, nonce } = buildPinterestAuthorizeUrl('admin_1');
    assert.ok(nonce.length === 64);

    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://www.pinterest.com');
    assert.equal(parsed.pathname, '/oauth/');
    assert.equal(parsed.searchParams.get('client_id'), 'test_client_id_123');
    assert.equal(parsed.searchParams.get('redirect_uri'), 'https://example.run.app/auth/callback');
    assert.equal(parsed.searchParams.get('response_type'), 'code');
    assert.equal(parsed.searchParams.get('scope'), PINTEREST_READ_ONLY_SCOPES.join(','));
    assert.equal(parsed.searchParams.get('scope'), 'boards:read,pins:read');
    const stateParam = parsed.searchParams.get('state') || '';
    assert.ok(stateParam.startsWith('v1.') && stateParam.length >= 64);
    assert.equal(getRedirectUri('/auth/callback'), 'https://example.run.app/auth/callback');
  } finally {
    if (prevId === undefined) delete process.env['PINTEREST_CLIENT_ID'];
    else process.env['PINTEREST_CLIENT_ID'] = prevId;
    if (prevSecret === undefined) delete process.env['PINTEREST_CLIENT_SECRET'];
    else process.env['PINTEREST_CLIENT_SECRET'] = prevSecret;
    if (prevAppUrl === undefined) delete process.env['APP_URL'];
    else process.env['APP_URL'] = prevAppUrl;
  }
});

test('AES-256-GCM token encryption roundtrips and rejects tampered ciphertext', () => {
  const secretPayload = JSON.stringify({ accessToken: 'pina_test_token', refreshToken: 'pinr_test' });
  const encrypted = encryptPayload(secretPayload);
  assert.ok(!encrypted.includes('pina_test_token'));
  assert.equal(decryptPayload(encrypted), secretPayload);

  // Tamper with ciphertext
  const parsed = JSON.parse(encrypted) as { data: string };
  parsed.data = Buffer.from('tampered').toString('base64');
  assert.equal(decryptPayload(JSON.stringify(parsed)), null);
});

test('renderOAuthCallbackHtml escapes script injection and formats API errors clearly', () => {
  const html = renderOAuthCallbackHtml(false, '</script><script>alert(1)</script>');
  assert.ok(!html.includes('</script><script>alert(1)'));
  assert.ok(html.includes('OAUTH_AUTH_ERROR'));
  assert.ok(html.includes('window.location.origin'));

  assert.match(formatPinterestApiError(401, {}), /expirado|recusado/i);
  assert.match(formatPinterestApiError(403, {}), /boards:read e pins:read/);
  assert.match(formatPinterestApiError(429, {}), /Limite de requisições/i);
});
