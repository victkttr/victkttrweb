import crypto from 'node:crypto';
import { getAppUrl, getRedirectUri } from './pinterest.js';
import {
  buildPublicSpotifyPayload,
  isValidSpotifyId,
  mapSpotifyArtist,
  mapSpotifyPlaylist,
  mapSpotifyTrack,
  reconcileVisiblePlaylistIds,
  type SpotifyApiArtist,
  type SpotifyApiPlaylist,
  type SpotifyApiTrack,
} from '../src/lib/spotifyMapper.js';
import {
  createEmptySpotifySnapshot,
  createEmptySpotifyTaste,
  type SpotifyAdminSnapshot,
  type SpotifyConnectionStatus,
  type SpotifyPlaylistItem,
  type SpotifyPublicPayload,
  type SpotifyTimeRange,
} from '../src/types/spotify.js';
import {
  deleteStoreText,
  readPublicFirestoreJsonField,
  readStoreText,
  writeStoreText,
} from './serverStore.js';

const CONNECTION_STORE_KEY = 'spotify-connection.enc';
const SNAPSHOT_STORE_KEY = 'spotify-snapshot.json';

const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';

export const SPOTIFY_CALLBACK_PATH = '/auth/spotify/callback';
export const SPOTIFY_STATE_COOKIE_NAME = 'spotify_oauth_state_nonce';
export const SPOTIFY_CONN_COOKIE_NAME = 'victkttr_sp_conn';

// Minimal scopes strictly required for Your Music Taste (top artists/tracks) and My Playlists
export const SPOTIFY_MINIMAL_SCOPES = [
  'user-top-read',
  'playlist-read-private',
  'playlist-read-collaborative',
];

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_USED_STATES = 500;
const REFRESH_BUFFER_MS = 5 * 60 * 1000;
const TOP_ITEMS_LIMIT = 10;
const MAX_PLAYLISTS_FETCH = 100;

interface SignedSpotifyStatePayload {
  v: 1;
  uid: string;
  nh: string;
  exp: number;
  jti: string;
}

export interface StoredSpotifyConnection {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  scope: string;
  expiresAt: number;
  displayName: string;
  profileUrl: string;
  connectedAt: string;
}

const globalStore = globalThis as typeof globalThis & {
  __spotifyUsedStateJtis?: Map<string, number>;
  __spotifyEphemeralKey?: Buffer;
};

const usedStateJtis = (globalStore.__spotifyUsedStateJtis ??= new Map());

export function getSpotifyRedirectUri(): string {
  return getRedirectUri(SPOTIFY_CALLBACK_PATH);
}

export function getSpotifyEnvStatus(): {
  hasClientId: boolean;
  hasClientSecret: boolean;
  configured: boolean;
} {
  const hasClientId = Boolean(process.env['SPOTIFY_CLIENT_ID']?.trim());
  const hasClientSecret = Boolean(process.env['SPOTIFY_CLIENT_SECRET']?.trim());
  return {
    hasClientId,
    hasClientSecret,
    configured: hasClientId && hasClientSecret,
  };
}

function getEncryptionKey(): Buffer {
  const secret = process.env['SPOTIFY_CLIENT_SECRET']?.trim();
  if (secret) {
    return crypto.createHash('sha256').update(`${secret}:victkttr-spotify-v1`).digest();
  }
  if (!globalStore.__spotifyEphemeralKey) {
    globalStore.__spotifyEphemeralKey = crypto.randomBytes(32);
  }
  return globalStore.__spotifyEphemeralKey;
}

export function encryptSpotifyPayload(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: authTag.toString('base64'),
    data: encrypted.toString('base64'),
  });
}

export function decryptSpotifyPayload(encoded: string): string | null {
  try {
    const parsed = JSON.parse(encoded) as {
      v?: number;
      iv?: string;
      tag?: string;
      data?: string;
    };
    if (parsed.v !== 1 || !parsed.iv || !parsed.tag || !parsed.data) return null;
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(parsed.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

function parseScopes(rawScope: string | undefined): string[] {
  if (!rawScope) return [];
  return Array.from(
    new Set(
      rawScope
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function parseStoredConnection(rawEncrypted: string | null | undefined): StoredSpotifyConnection | null {
  if (!rawEncrypted) return null;
  try {
    const decrypted = decryptSpotifyPayload(rawEncrypted);
    if (!decrypted) return null;
    const parsed = JSON.parse(decrypted) as Partial<StoredSpotifyConnection>;
    if (!parsed.accessToken) return null;
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken || '',
      tokenType: parsed.tokenType || 'Bearer',
      scope: parsed.scope || '',
      expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0,
      displayName: parsed.displayName || '',
      profileUrl: parsed.profileUrl || '',
      connectedAt: parsed.connectedAt || '',
    };
  } catch {
    return null;
  }
}

async function loadConnection(cookieBackup?: string): Promise<StoredSpotifyConnection | null> {
  const fromStore = parseStoredConnection(await readStoreText(CONNECTION_STORE_KEY));
  if (fromStore) return fromStore;
  return parseStoredConnection(cookieBackup);
}

async function saveConnection(conn: StoredSpotifyConnection): Promise<string> {
  const encrypted = encryptSpotifyPayload(JSON.stringify(conn));
  await writeStoreText(CONNECTION_STORE_KEY, encrypted);
  return encrypted;
}

export async function disconnectSpotifyAccount(): Promise<void> {
  await deleteStoreText(CONNECTION_STORE_KEY);
}

export async function loadSpotifySnapshot(): Promise<SpotifyAdminSnapshot> {
  try {
    const raw = await readStoreText(SNAPSHOT_STORE_KEY);
    if (!raw) return createEmptySpotifySnapshot();
    const parsed = JSON.parse(raw) as Partial<SpotifyAdminSnapshot>;
    const emptyTaste = createEmptySpotifyTaste();
    return {
      taste: {
        short_term: {
          artists: Array.isArray(parsed.taste?.short_term?.artists)
            ? parsed.taste.short_term.artists
            : emptyTaste.short_term.artists,
          tracks: Array.isArray(parsed.taste?.short_term?.tracks)
            ? parsed.taste.short_term.tracks
            : emptyTaste.short_term.tracks,
        },
        medium_term: {
          artists: Array.isArray(parsed.taste?.medium_term?.artists)
            ? parsed.taste.medium_term.artists
            : emptyTaste.medium_term.artists,
          tracks: Array.isArray(parsed.taste?.medium_term?.tracks)
            ? parsed.taste.medium_term.tracks
            : emptyTaste.medium_term.tracks,
        },
        long_term: {
          artists: Array.isArray(parsed.taste?.long_term?.artists)
            ? parsed.taste.long_term.artists
            : emptyTaste.long_term.artists,
          tracks: Array.isArray(parsed.taste?.long_term?.tracks)
            ? parsed.taste.long_term.tracks
            : emptyTaste.long_term.tracks,
        },
      },
      playlists: Array.isArray(parsed.playlists) ? parsed.playlists : [],
      visiblePlaylistIds: Array.isArray(parsed.visiblePlaylistIds)
        ? parsed.visiblePlaylistIds.filter((id): id is string => isValidSpotifyId(id))
        : [],
      lastTasteSyncAt: typeof parsed.lastTasteSyncAt === 'string' ? parsed.lastTasteSyncAt : '',
      lastPlaylistsSyncAt:
        typeof parsed.lastPlaylistsSyncAt === 'string' ? parsed.lastPlaylistsSyncAt : '',
    };
  } catch {
    return createEmptySpotifySnapshot();
  }
}

async function saveSpotifySnapshot(snapshot: SpotifyAdminSnapshot): Promise<void> {
  await writeStoreText(SNAPSHOT_STORE_KEY, JSON.stringify(snapshot, null, 2));
}

export async function clearSpotifySnapshot(): Promise<SpotifyAdminSnapshot> {
  const empty = createEmptySpotifySnapshot();
  await deleteStoreText(SNAPSHOT_STORE_KEY);
  return empty;
}

export async function saveSpotifyVisiblePlaylistIds(
  playlistIds: string[]
): Promise<SpotifyAdminSnapshot> {
  const snapshot = await loadSpotifySnapshot();
  const existingIds = new Set(snapshot.playlists.map((p) => p.id));
  const cleanIds = Array.from(
    new Set(
      playlistIds
        .map((id) => String(id).trim())
        .filter((id) => isValidSpotifyId(id) && existingIds.has(id))
    )
  ).slice(0, MAX_PLAYLISTS_FETCH);

  const updated: SpotifyAdminSnapshot = {
    ...snapshot,
    visiblePlaylistIds: cleanIds,
  };
  await saveSpotifySnapshot(updated);
  return updated;
}

export async function getPublicSpotifyListeningData(): Promise<SpotifyPublicPayload> {
  const snapshot = await loadSpotifySnapshot();
  const conn = await loadConnection();
  const localPayload = buildPublicSpotifyPayload(snapshot, conn?.profileUrl || '');
  if (localPayload.hasData) {
    return localPayload;
  }

  // Fallback to durable public Firestore document (`site_listening/main`) on cold serverless starts
  const firestoreJson = await readPublicFirestoreJsonField('site_listening', 'main', 'payloadJson');
  if (firestoreJson) {
    try {
      const parsed = JSON.parse(firestoreJson) as Partial<SpotifyPublicPayload>;
      if (parsed && parsed.taste && Array.isArray(parsed.playlists)) {
        return {
          hasData: Boolean(parsed.hasData),
          profileUrl: typeof parsed.profileUrl === 'string' ? parsed.profileUrl : '',
          taste: parsed.taste,
          playlists: parsed.playlists,
          lastTasteSyncAt:
            typeof parsed.lastTasteSyncAt === 'string' ? parsed.lastTasteSyncAt : '',
          lastPlaylistsSyncAt:
            typeof parsed.lastPlaylistsSyncAt === 'string' ? parsed.lastPlaylistsSyncAt : '',
        };
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  return localPayload;
}

export async function getSpotifyConnectionStatus(
  cookieBackup?: string
): Promise<SpotifyConnectionStatus> {
  const envStatus = getSpotifyEnvStatus();
  const conn = await loadConnection(cookieBackup);
  const snapshot = await loadSpotifySnapshot();

  return {
    configured: envStatus.configured,
    hasClientId: envStatus.hasClientId,
    hasClientSecret: envStatus.hasClientSecret,
    connected: Boolean(conn),
    redirectUri: getSpotifyRedirectUri(),
    requestedScopes: [...SPOTIFY_MINIMAL_SCOPES],
    grantedScopes: conn ? parseScopes(conn.scope) : [],
    displayName: conn?.displayName || '',
    profileUrl: conn?.profileUrl || '',
    connectedAt: conn?.connectedAt || '',
    tokenExpiresAt: conn?.expiresAt ? new Date(conn.expiresAt).toISOString() : '',
    hasRefreshToken: Boolean(conn?.refreshToken),
    snapshot,
  };
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function signSpotifyStatePayload(encodedPayload: string): string {
  return crypto
    .createHmac('sha256', getEncryptionKey())
    .update(`sp-oauth-state:${encodedPayload}`, 'utf8')
    .digest('base64url');
}

function pruneUsedStates(now: number): void {
  for (const [key, exp] of usedStateJtis.entries()) {
    if (exp <= now) usedStateJtis.delete(key);
  }
  while (usedStateJtis.size >= MAX_USED_STATES) {
    const oldest = usedStateJtis.keys().next().value;
    if (!oldest) break;
    usedStateJtis.delete(oldest);
  }
}

export function createSpotifyOAuthState(adminUid: string): { state: string; nonce: string } {
  const now = Date.now();
  pruneUsedStates(now);

  const nonce = crypto.randomBytes(32).toString('hex');
  const payload: SignedSpotifyStatePayload = {
    v: 1,
    uid: adminUid.slice(0, 128),
    nh: sha256Hex(nonce),
    exp: now + STATE_TTL_MS,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signSpotifyStatePayload(encodedPayload);
  return {
    state: `v1.${encodedPayload}.${signature}`,
    nonce,
  };
}

export function consumeSpotifyOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { valid: boolean; adminUid?: string } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const parts = incomingState.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return { valid: false };

  const [, encodedPayload, incomingSig] = parts;
  if (!encodedPayload || !incomingSig) return { valid: false };

  const expectedSig = signSpotifyStatePayload(encodedPayload);
  const sigA = Buffer.from(expectedSig, 'utf8');
  const sigB = Buffer.from(incomingSig, 'utf8');
  if (sigA.length !== sigB.length || !crypto.timingSafeEqual(sigA, sigB)) {
    return { valid: false };
  }

  let payload: SignedSpotifyStatePayload;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as SignedSpotifyStatePayload;
  } catch {
    return { valid: false };
  }

  const now = Date.now();
  pruneUsedStates(now);

  if (
    payload.v !== 1 ||
    typeof payload.exp !== 'number' ||
    payload.exp <= now ||
    typeof payload.nh !== 'string' ||
    typeof payload.jti !== 'string' ||
    typeof payload.uid !== 'string'
  ) {
    return { valid: false };
  }

  if (usedStateJtis.has(payload.jti)) {
    return { valid: false };
  }
  // Single-use anti-replay
  usedStateJtis.set(payload.jti, payload.exp);

  const expectedBuf = Buffer.from(payload.nh, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const matched =
    expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
  if (!matched) return { valid: false };
  return { valid: true, adminUid: payload.uid };
}

export function buildSpotifyAuthorizeUrl(adminUid: string): { url: string; nonce: string } {
  const clientId = process.env['SPOTIFY_CLIENT_ID']?.trim();
  if (!clientId) {
    throw new Error('SPOTIFY_CLIENT_ID não configurado no servidor.');
  }
  const clientSecret = process.env['SPOTIFY_CLIENT_SECRET']?.trim();
  if (!clientSecret) {
    throw new Error('SPOTIFY_CLIENT_SECRET não configurado no servidor.');
  }

  const { state, nonce } = createSpotifyOAuthState(adminUid);
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: getSpotifyRedirectUri(),
    scope: SPOTIFY_MINIMAL_SCOPES.join(' '),
    state,
  });

  return {
    url: `${SPOTIFY_AUTHORIZE_URL}?${params.toString()}`,
    nonce,
  };
}

function getSpotifyBasicAuthHeader(): string {
  const clientId = process.env['SPOTIFY_CLIENT_ID']?.trim() || '';
  const clientSecret = process.env['SPOTIFY_CLIENT_SECRET']?.trim() || '';
  if (!clientId || !clientSecret) {
    throw new Error(
      'Credenciais SPOTIFY_CLIENT_ID e SPOTIFY_CLIENT_SECRET não configuradas no servidor.'
    );
  }
  const encoded = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
  return `Basic ${encoded}`;
}

interface SpotifyTokenResponse {
  access_token?: string;
  refresh_token?: string;
  token_type?: string;
  scope?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

export function formatSpotifyApiError(
  status: number,
  body: { error?: { message?: string; status?: number } | string; error_description?: string }
): string {
  const rawMessage =
    typeof body?.error === 'object' && body.error?.message
      ? body.error.message
      : typeof body?.error_description === 'string'
      ? body.error_description
      : typeof body?.error === 'string'
      ? body.error
      : '';
  const detail = rawMessage ? ` (${rawMessage})` : '';

  if (status === 401) {
    return `Token do Spotify expirado ou revogado${detail}. Reconecte sua conta Spotify.`;
  }
  if (status === 403) {
    return `Permissão negada pela Spotify Web API${detail}. Se o aplicativo estiver em Development Mode no Spotify Developer Dashboard, confirme que seu usuário está listado em User Management e que os escopos solicitados foram aprovados.`;
  }
  if (status === 429) {
    return `Limite de requisições da Spotify Web API atingido${detail}. Aguarde alguns instantes antes de sincronizar novamente.`;
  }
  return `Erro da Spotify Web API (HTTP ${status})${detail}.`;
}

export async function exchangeSpotifyCodeForTokens(
  code: string,
  fetchImpl: typeof fetch = fetch,
  cookieBackup?: string
): Promise<{ connection: StoredSpotifyConnection; encryptedConnection: string }> {
  const tokenResp = await fetchImpl(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: getSpotifyBasicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: getSpotifyRedirectUri(),
    }),
    signal: AbortSignal.timeout(15000),
  });

  const tokenData = (await tokenResp.json().catch(() => ({}))) as SpotifyTokenResponse;
  if (!tokenResp.ok || !tokenData.access_token) {
    const detail = tokenData.error_description || tokenData.error || `HTTP ${tokenResp.status}`;
    throw new Error(`Falha ao trocar código OAuth no Spotify: ${detail}`);
  }

  const now = Date.now();
  const expiresInSec = typeof tokenData.expires_in === 'number' ? tokenData.expires_in : 3600;
  const existing = await loadConnection(cookieBackup);

  // Best-effort minimal public display name lookup (no private account fields stored)
  let displayName = existing?.displayName || '';
  let profileUrl = existing?.profileUrl || '';
  try {
    const meResp = await fetchImpl(`${SPOTIFY_API_BASE}/me`, {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (meResp.ok) {
      const meData = (await meResp.json().catch(() => ({}))) as {
        display_name?: string | null;
        external_urls?: { spotify?: string };
      };
      if (typeof meData.display_name === 'string' && meData.display_name.trim()) {
        displayName = meData.display_name.trim().slice(0, 80);
      }
      if (typeof meData.external_urls?.spotify === 'string') {
        profileUrl = meData.external_urls.spotify.trim().slice(0, 240);
      }
    }
  } catch {
    // Non-fatal: display name is optional metadata
  }

  const connection: StoredSpotifyConnection = {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token || existing?.refreshToken || '',
    tokenType: tokenData.token_type || 'Bearer',
    scope: tokenData.scope || SPOTIFY_MINIMAL_SCOPES.join(' '),
    expiresAt: now + expiresInSec * 1000,
    displayName,
    profileUrl,
    connectedAt: new Date(now).toISOString(),
  };

  const encryptedConnection = await saveConnection(connection);
  return { connection, encryptedConnection };
}

export async function refreshSpotifyAccessToken(
  conn: StoredSpotifyConnection,
  fetchImpl: typeof fetch = fetch
): Promise<{ connection: StoredSpotifyConnection; encryptedConnection: string }> {
  if (!conn.refreshToken) {
    throw new Error(
      'O token do Spotify expirou e não há refresh token salvo. Reconecte sua conta Spotify.'
    );
  }

  const resp = await fetchImpl(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: getSpotifyBasicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: conn.refreshToken,
    }),
    signal: AbortSignal.timeout(15000),
  });

  const data = (await resp.json().catch(() => ({}))) as SpotifyTokenResponse;
  if (!resp.ok || !data.access_token) {
    const detail = data.error_description || data.error || `HTTP ${resp.status}`;
    throw new Error(`Falha ao renovar token do Spotify (${detail}). Reconecte sua conta.`);
  }

  const now = Date.now();
  const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
  const updated: StoredSpotifyConnection = {
    ...conn,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || conn.refreshToken,
    scope: data.scope || conn.scope,
    expiresAt: now + expiresInSec * 1000,
  };

  const encryptedConnection = await saveConnection(updated);
  return { connection: updated, encryptedConnection };
}

async function getValidSpotifyAccessToken(
  fetchImpl: typeof fetch = fetch,
  cookieBackup?: string
): Promise<{
  token: string;
  connection: StoredSpotifyConnection;
  encryptedConnection?: string;
}> {
  const conn = await loadConnection(cookieBackup);
  if (!conn) {
    throw new Error('Conta Spotify não conectada. Clique em Conectar Spotify primeiro.');
  }
  if (conn.expiresAt > 0 && conn.expiresAt - Date.now() <= REFRESH_BUFFER_MS) {
    const refreshed = await refreshSpotifyAccessToken(conn, fetchImpl);
    return {
      token: refreshed.connection.accessToken,
      connection: refreshed.connection,
      encryptedConnection: refreshed.encryptedConnection,
    };
  }
  return { token: conn.accessToken, connection: conn };
}

async function spotifyApiGet<T>(
  endpointPath: string,
  accessToken: string,
  retried: boolean = false,
  fetchImpl: typeof fetch = fetch,
  cookieBackup?: string
): Promise<{ data: T; refreshedEncrypted?: string }> {
  const res = await fetchImpl(`${SPOTIFY_API_BASE}${endpointPath}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });

  if (res.status === 401 && !retried) {
    const conn = await loadConnection(cookieBackup);
    if (conn?.refreshToken) {
      const refreshed = await refreshSpotifyAccessToken(conn, fetchImpl);
      const retry = await spotifyApiGet<T>(
        endpointPath,
        refreshed.connection.accessToken,
        true,
        fetchImpl,
        refreshed.encryptedConnection
      );
      return {
        data: retry.data,
        refreshedEncrypted: retry.refreshedEncrypted || refreshed.encryptedConnection,
      };
    }
  }

  const data = (await res.json().catch(() => ({}))) as T & {
    error?: { message?: string; status?: number } | string;
    error_description?: string;
  };
  if (!res.ok) {
    throw new Error(formatSpotifyApiError(res.status, data));
  }
  return { data };
}

export async function syncSpotifyMusicTaste(
  fetchImpl: typeof fetch = fetch,
  cookieBackup?: string
): Promise<{ snapshot: SpotifyAdminSnapshot; encryptedConnection?: string }> {
  const { token, encryptedConnection: initialEncrypted } = await getValidSpotifyAccessToken(
    fetchImpl,
    cookieBackup
  );
  let latestEncrypted = initialEncrypted;
  const ranges: SpotifyTimeRange[] = ['short_term', 'medium_term', 'long_term'];
  const taste = createEmptySpotifyTaste();

  for (const range of ranges) {
    const [artistsRes, tracksRes] = await Promise.all([
      spotifyApiGet<{ items?: SpotifyApiArtist[] }>(
        `/me/top/artists?time_range=${range}&limit=${TOP_ITEMS_LIMIT}`,
        token,
        false,
        fetchImpl,
        latestEncrypted || cookieBackup
      ),
      spotifyApiGet<{ items?: SpotifyApiTrack[] }>(
        `/me/top/tracks?time_range=${range}&limit=${TOP_ITEMS_LIMIT}`,
        token,
        false,
        fetchImpl,
        latestEncrypted || cookieBackup
      ),
    ]);

    if (artistsRes.refreshedEncrypted) latestEncrypted = artistsRes.refreshedEncrypted;
    if (tracksRes.refreshedEncrypted) latestEncrypted = tracksRes.refreshedEncrypted;

    taste[range] = {
      artists: (artistsRes.data.items ?? [])
        .map(mapSpotifyArtist)
        .filter((a): a is NonNullable<typeof a> => Boolean(a)),
      tracks: (tracksRes.data.items ?? [])
        .map(mapSpotifyTrack)
        .filter((t): t is NonNullable<typeof t> => Boolean(t)),
    };
  }

  const existing = await loadSpotifySnapshot();
  const updated: SpotifyAdminSnapshot = {
    ...existing,
    taste,
    lastTasteSyncAt: new Date().toISOString(),
  };
  await saveSpotifySnapshot(updated);
  return { snapshot: updated, encryptedConnection: latestEncrypted };
}

export async function syncSpotifyPlaylists(
  fetchImpl: typeof fetch = fetch,
  cookieBackup?: string
): Promise<{ snapshot: SpotifyAdminSnapshot; encryptedConnection?: string }> {
  const { token, encryptedConnection: initialEncrypted } = await getValidSpotifyAccessToken(
    fetchImpl,
    cookieBackup
  );
  let latestEncrypted = initialEncrypted;
  const collected: SpotifyPlaylistItem[] = [];
  const seenIds = new Set<string>();

  for (let offset = 0; offset < MAX_PLAYLISTS_FETCH; offset += 50) {
    const { data: payload, refreshedEncrypted } = await spotifyApiGet<{
      items?: Array<SpotifyApiPlaylist | null>;
      next?: string | null;
    }>(
      `/me/playlists?limit=50&offset=${offset}`,
      token,
      false,
      fetchImpl,
      latestEncrypted || cookieBackup
    );
    if (refreshedEncrypted) latestEncrypted = refreshedEncrypted;

    const items = payload.items ?? [];
    for (const raw of items) {
      if (!raw) continue;
      const mapped = mapSpotifyPlaylist(raw);
      if (mapped && !seenIds.has(mapped.id)) {
        seenIds.add(mapped.id);
        collected.push(mapped);
      }
    }

    if (!payload.next || items.length < 50) break;
  }

  const existing = await loadSpotifySnapshot();
  const hadPriorSync = Boolean(existing.lastPlaylistsSyncAt);
  const visiblePlaylistIds = reconcileVisiblePlaylistIds(
    collected,
    existing.visiblePlaylistIds,
    hadPriorSync
  );

  const updated: SpotifyAdminSnapshot = {
    ...existing,
    playlists: collected,
    visiblePlaylistIds,
    lastPlaylistsSyncAt: new Date().toISOString(),
  };
  await saveSpotifySnapshot(updated);
  return { snapshot: updated, encryptedConnection: latestEncrypted };
}

export function renderSpotifyOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'SPOTIFY_OAUTH_SUCCESS' }
    : {
        type: 'SPOTIFY_OAUTH_ERROR',
        error: errorMessage || 'Falha na autenticação com o Spotify.',
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Conta Spotify conectada com sucesso. Esta janela será fechada automaticamente.'
    : 'Não foi possível concluir a conexão com o Spotify. Você pode fechar esta janela e tentar novamente.';
  const fallbackHref = `${getAppUrl()}/admin/spotify`;

  return `<!doctype html>
<html lang="pt-BR">
  <head><meta charset="utf-8" /><title>Spotify OAuth — victkttr</title></head>
  <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 32px; color: #111;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = ${JSON.stringify(fallbackHref).replace(/</g, '\\u003c')};
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
