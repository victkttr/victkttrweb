import crypto from 'node:crypto';
import {
  MAX_PINTEREST_PINS,
  dedupeAndSortPins,
  mapPinterestApiBoard,
  mapPinterestApiPin,
  type PinterestApiBoard,
  type PinterestApiPin,
} from '../src/lib/pinterestMapper.js';
import type {
  PinterestBoardImportError,
  PinterestBoardSummary,
  PinterestConnectionStatus,
  PinterestImportedPin,
  PinterestImportResult,
} from '../src/types/gallery.js';
import { deleteStoreText, readStoreText, writeStoreText } from './serverStore.js';

const CONNECTION_STORE_KEY = 'pinterest-connection.enc';

const PINTEREST_AUTHORIZE_URL = 'https://www.pinterest.com/oauth/';
const PINTEREST_ALLOWED_API_BASES = new Set([
  'https://api.pinterest.com/v5',
  'https://api-sandbox.pinterest.com/v5',
]);
// Minimum read-only scopes requested per user security requirements
export const PINTEREST_READ_ONLY_SCOPES = ['boards:read', 'pins:read'];

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const PINTEREST_CONN_COOKIE_NAME = 'victkttr_pt_conn';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_USED_STATES = 500;
const REFRESH_BUFFER_MS = 5 * 60 * 1000; // Refresh 5 minutes prior to expiry

interface SignedOAuthStatePayload {
  v: 1;
  uid: string;
  nh: string;
  exp: number;
  jti: string;
}

export interface StoredPinterestConnection {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  scope: string;
  expiresAt: number;
  refreshTokenExpiresAt: number;
  username: string;
  profileImage: string;
  accountType: string;
  selectedBoardIds: string[];
  connectedAt: string;
  lastSyncAt: string;
}

const globalStore = globalThis as typeof globalThis & {
  __pinterestUsedStateJtis?: Map<string, number>;
  __pinterestEphemeralKey?: Buffer;
};

const usedStateJtis = (globalStore.__pinterestUsedStateJtis ??= new Map());

function normalizeOriginUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

/**
 * Resolves the canonical public application URL:
 * 1. Explicit `APP_URL` (e.g. `https://victkttr.vercel.app` in Vercel Dashboard)
 * 2. Vercel production domain (`VERCEL_PROJECT_PRODUCTION_URL`)
 * 3. Vercel deployment URL (`VERCEL_URL`)
 * 4. Local development fallback (`http://localhost:3000`)
 */
export function getAppUrl(): string {
  const explicit = normalizeOriginUrl(process.env['APP_URL'] || '');
  if (explicit) return explicit;

  const vercelProd = normalizeOriginUrl(process.env['VERCEL_PROJECT_PRODUCTION_URL'] || '');
  if (vercelProd) return vercelProd;

  const vercelUrl = normalizeOriginUrl(process.env['VERCEL_URL'] || '');
  if (vercelUrl) return vercelUrl;

  return 'http://localhost:3000';
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  return originHeader === getExpectedOrigin();
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

/**
 * Resolves and allowlists the Pinterest API v5 base URL from `PINTEREST_API_BASE`.
 * Safely normalizes trailing slashes or missing `/v5` while preventing SSRF to arbitrary hosts.
 */
export function getPinterestApiBase(): string {
  const raw = (process.env['PINTEREST_API_BASE'] || '').trim().replace(/\/+$/, '');
  if (!raw) return 'https://api.pinterest.com/v5';
  if (raw === 'https://api.pinterest.com') return 'https://api.pinterest.com/v5';
  if (raw === 'https://api-sandbox.pinterest.com') return 'https://api-sandbox.pinterest.com/v5';
  if (PINTEREST_ALLOWED_API_BASES.has(raw)) {
    return raw;
  }
  return 'https://api.pinterest.com/v5';
}

export function getPinterestEnvStatus(): {
  hasClientId: boolean;
  hasClientSecret: boolean;
  hasApiBaseEnv: boolean;
  configured: boolean;
} {
  const hasClientId = Boolean(process.env['PINTEREST_CLIENT_ID']?.trim());
  const hasClientSecret = Boolean(process.env['PINTEREST_CLIENT_SECRET']?.trim());
  const hasApiBaseEnv = Boolean(process.env['PINTEREST_API_BASE']?.trim());
  return {
    hasClientId,
    hasClientSecret,
    hasApiBaseEnv,
    configured: hasClientId && hasClientSecret,
  };
}

export function isPinterestConfigured(): boolean {
  return getPinterestEnvStatus().configured;
}

function getEncryptionKey(): Buffer {
  const secret = process.env['PINTEREST_CLIENT_SECRET']?.trim();
  if (secret) {
    return crypto.createHash('sha256').update(`${secret}:victkttr-pinterest-v5`).digest();
  }
  if (!globalStore.__pinterestEphemeralKey) {
    globalStore.__pinterestEphemeralKey = crypto.randomBytes(32);
  }
  return globalStore.__pinterestEphemeralKey;
}

export function encryptPayload(plaintext: string): string {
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

export function decryptPayload(encoded: string): string | null {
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

function parseScopesList(rawScope: string | undefined): string[] {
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

function parseStoredConnection(rawEncrypted: string | null | undefined): StoredPinterestConnection | null {
  if (!rawEncrypted) return null;
  try {
    const decrypted = decryptPayload(rawEncrypted);
    if (!decrypted) return null;
    const parsed = JSON.parse(decrypted) as Partial<StoredPinterestConnection>;
    if (!parsed.accessToken) return null;
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken || '',
      tokenType: parsed.tokenType || 'bearer',
      scope: parsed.scope || '',
      expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0,
      refreshTokenExpiresAt:
        typeof parsed.refreshTokenExpiresAt === 'number' ? parsed.refreshTokenExpiresAt : 0,
      username: parsed.username || '',
      profileImage: parsed.profileImage || '',
      accountType: parsed.accountType || '',
      selectedBoardIds: Array.isArray(parsed.selectedBoardIds)
        ? parsed.selectedBoardIds.filter((id): id is string => typeof id === 'string')
        : [],
      connectedAt: parsed.connectedAt || '',
      lastSyncAt: parsed.lastSyncAt || '',
    };
  } catch {
    return null;
  }
}

async function loadConnection(cookieBackup?: string): Promise<StoredPinterestConnection | null> {
  const fromStore = parseStoredConnection(await readStoreText(CONNECTION_STORE_KEY));
  if (fromStore) return fromStore;
  return parseStoredConnection(cookieBackup);
}

async function saveConnection(conn: StoredPinterestConnection): Promise<string> {
  const encrypted = encryptPayload(JSON.stringify(conn));
  await writeStoreText(CONNECTION_STORE_KEY, encrypted);
  return encrypted;
}

export async function disconnectPinterestAccount(): Promise<void> {
  await deleteStoreText(CONNECTION_STORE_KEY);
}

export async function saveSelectedBoardIds(
  boardIds: string[],
  cookieBackup?: string
): Promise<{ selectedBoardIds: string[]; encryptedConnection: string }> {
  const conn = await loadConnection(cookieBackup);
  if (!conn) {
    throw new Error('Conecte sua conta Pinterest antes de salvar os boards selecionados.');
  }
  const cleanIds = Array.from(
    new Set(
      boardIds
        .map((id) => String(id).trim())
        .filter((id) => /^[a-zA-Z0-9_-]{1,64}$/.test(id))
    )
  ).slice(0, 100);
  conn.selectedBoardIds = cleanIds;
  const encryptedConnection = await saveConnection(conn);
  return { selectedBoardIds: cleanIds, encryptedConnection };
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function signStatePayload(encodedPayload: string): string {
  return crypto
    .createHmac('sha256', getEncryptionKey())
    .update(`pt-oauth-state:${encodedPayload}`, 'utf8')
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

/**
 * Generates a stateless HMAC-SHA256 signed OAuth state bound to the HttpOnly cookie nonce.
 * Works reliably across Vercel serverless cold starts and multiple function instances.
 */
export function createPinterestOAuthState(adminUid: string): { state: string; nonce: string } {
  const now = Date.now();
  pruneUsedStates(now);

  const nonce = crypto.randomBytes(32).toString('hex');
  const payload: SignedOAuthStatePayload = {
    v: 1,
    uid: adminUid.slice(0, 128),
    nh: sha256Hex(nonce),
    exp: now + STATE_TTL_MS,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signStatePayload(encodedPayload);
  return {
    state: `v1.${encodedPayload}.${signature}`,
    nonce,
  };
}

export function consumePinterestOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { valid: boolean; adminUid?: string } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const parts = incomingState.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return { valid: false };

  const [, encodedPayload, incomingSig] = parts;
  if (!encodedPayload || !incomingSig) return { valid: false };

  const expectedSig = signStatePayload(encodedPayload);
  const sigA = Buffer.from(expectedSig, 'utf8');
  const sigB = Buffer.from(incomingSig, 'utf8');
  if (sigA.length !== sigB.length || !crypto.timingSafeEqual(sigA, sigB)) {
    return { valid: false };
  }

  let payload: SignedOAuthStatePayload;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as SignedOAuthStatePayload;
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
  // Single-use anti-replay: mark consumed before nonce check
  usedStateJtis.set(payload.jti, payload.exp);

  const expectedBuf = Buffer.from(payload.nh, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const matched =
    expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
  if (!matched) return { valid: false };
  return { valid: true, adminUid: payload.uid };
}

export function buildPinterestAuthorizeUrl(adminUid: string): { url: string; nonce: string } {
  const clientId = process.env['PINTEREST_CLIENT_ID']?.trim();
  if (!clientId) {
    throw new Error('PINTEREST_CLIENT_ID não configurado no servidor.');
  }
  const clientSecret = process.env['PINTEREST_CLIENT_SECRET']?.trim();
  if (!clientSecret) {
    throw new Error('PINTEREST_CLIENT_SECRET não configurado no servidor.');
  }

  const { state, nonce } = createPinterestOAuthState(adminUid);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: PINTEREST_READ_ONLY_SCOPES.join(','),
    state,
  });

  return {
    url: `${PINTEREST_AUTHORIZE_URL}?${params.toString()}`,
    nonce,
  };
}

function getBasicAuthHeader(): string {
  const clientId = process.env['PINTEREST_CLIENT_ID']?.trim() || '';
  const clientSecret = process.env['PINTEREST_CLIENT_SECRET']?.trim() || '';
  if (!clientId || !clientSecret) {
    throw new Error(
      'Credenciais PINTEREST_CLIENT_ID e PINTEREST_CLIENT_SECRET não configuradas no servidor.'
    );
  }
  const encoded = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
  return `Basic ${encoded}`;
}

interface PinterestTokenResponse {
  access_token?: string;
  refresh_token?: string;
  token_type?: string;
  scope?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  message?: string;
  error?: string;
  error_description?: string;
}

export async function exchangePinterestCodeForTokens(
  code: string,
  cookieBackup?: string
): Promise<{ connection: StoredPinterestConnection; encryptedConnection: string }> {
  const apiBase = getPinterestApiBase();
  const tokenResp = await fetch(`${apiBase}/oauth/token`, {
    method: 'POST',
    headers: {
      Authorization: getBasicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: getRedirectUri('/auth/callback'),
      continuous_refresh: 'true',
    }),
    signal: AbortSignal.timeout(15000),
  });

  const tokenData = (await tokenResp.json().catch(() => ({}))) as PinterestTokenResponse;
  if (!tokenResp.ok || !tokenData.access_token) {
    const detail =
      tokenData.message ||
      tokenData.error_description ||
      tokenData.error ||
      `HTTP ${tokenResp.status}`;
    throw new Error(`Falha ao trocar código OAuth no Pinterest: ${detail}`);
  }

  const now = Date.now();
  const expiresInSec = typeof tokenData.expires_in === 'number' ? tokenData.expires_in : 2592000;
  const refreshExpiresInSec =
    typeof tokenData.refresh_token_expires_in === 'number'
      ? tokenData.refresh_token_expires_in
      : 5184000;

  const existing = await loadConnection(cookieBackup);

  const connection: StoredPinterestConnection = {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token || existing?.refreshToken || '',
    tokenType: tokenData.token_type || 'bearer',
    scope: tokenData.scope || PINTEREST_READ_ONLY_SCOPES.join(','),
    expiresAt: now + expiresInSec * 1000,
    refreshTokenExpiresAt: tokenData.refresh_token
      ? now + refreshExpiresInSec * 1000
      : existing?.refreshTokenExpiresAt || 0,
    username: existing?.username || '',
    profileImage: existing?.profileImage || '',
    accountType: existing?.accountType || '',
    selectedBoardIds: existing?.selectedBoardIds || [],
    connectedAt: new Date(now).toISOString(),
    lastSyncAt: existing?.lastSyncAt || '',
  };

  const encryptedConnection = await saveConnection(connection);
  return { connection, encryptedConnection };
}

async function refreshPinterestAccessToken(
  conn: StoredPinterestConnection
): Promise<{ connection: StoredPinterestConnection; encryptedConnection: string }> {
  if (!conn.refreshToken) {
    throw new Error(
      'O token de acesso do Pinterest expirou e não há refresh token salvo. Reconecte sua conta Pinterest.'
    );
  }
  if (conn.refreshTokenExpiresAt && conn.refreshTokenExpiresAt <= Date.now()) {
    throw new Error(
      'O refresh token do Pinterest expirou. Clique em Conectar Pinterest para autorizar novamente.'
    );
  }

  const apiBase = getPinterestApiBase();
  const resp = await fetch(`${apiBase}/oauth/token`, {
    method: 'POST',
    headers: {
      Authorization: getBasicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: conn.refreshToken,
      scope: PINTEREST_READ_ONLY_SCOPES.join(','),
    }),
    signal: AbortSignal.timeout(15000),
  });

  const data = (await resp.json().catch(() => ({}))) as PinterestTokenResponse;
  if (!resp.ok || !data.access_token) {
    const detail = data.message || data.error_description || data.error || `HTTP ${resp.status}`;
    throw new Error(`Falha ao renovar token do Pinterest (${detail}). Reconecte sua conta.`);
  }

  const now = Date.now();
  const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 2592000;
  const refreshExpiresInSec =
    typeof data.refresh_token_expires_in === 'number'
      ? data.refresh_token_expires_in
      : 5184000;

  const updated: StoredPinterestConnection = {
    ...conn,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || conn.refreshToken,
    scope: data.scope || conn.scope,
    expiresAt: now + expiresInSec * 1000,
    refreshTokenExpiresAt: data.refresh_token
      ? now + refreshExpiresInSec * 1000
      : conn.refreshTokenExpiresAt,
  };

  const encryptedConnection = await saveConnection(updated);
  return { connection: updated, encryptedConnection };
}

async function getValidAccessToken(cookieBackup?: string): Promise<{
  token: string;
  connection: StoredPinterestConnection;
  encryptedConnection?: string;
}> {
  const conn = await loadConnection(cookieBackup);
  if (!conn) {
    throw new Error('Conta Pinterest não conectada. Clique em Conectar Pinterest primeiro.');
  }

  if (conn.expiresAt > 0 && conn.expiresAt - Date.now() <= REFRESH_BUFFER_MS) {
    const refreshed = await refreshPinterestAccessToken(conn);
    return {
      token: refreshed.connection.accessToken,
      connection: refreshed.connection,
      encryptedConnection: refreshed.encryptedConnection,
    };
  }

  return { token: conn.accessToken, connection: conn };
}

export function formatPinterestApiError(
  status: number,
  body: { message?: string; code?: number }
): string {
  const detail = body?.message ? ` (${body.message})` : '';
  if (status === 401) {
    return `Token do Pinterest recusado ou expirado${detail}. Reconecte sua conta Pinterest.`;
  }
  if (status === 403) {
    return `Permissão negada pela Pinterest API v5${detail}. Verifique se os escopos boards:read e pins:read foram concedidos e se o aplicativo está liberado para o endpoint ${getPinterestApiBase()}.`;
  }
  if (status === 404) {
    return `Recurso não encontrado na Pinterest API v5${detail}. Verifique se o board ainda existe ou se está acessível.`;
  }
  if (status === 429) {
    return `Limite de requisições da Pinterest API v5 atingido${detail}. Aguarde alguns minutos antes de sincronizar novamente.`;
  }
  return `Erro da Pinterest API v5 (HTTP ${status})${detail}.`;
}

async function pinterestApiGet<T>(
  endpointPath: string,
  accessToken: string,
  retried: boolean = false,
  cookieBackup?: string
): Promise<{ data: T; refreshedEncrypted?: string }> {
  const apiBase = getPinterestApiBase();
  const res = await fetch(`${apiBase}${endpointPath}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });

  if (res.status === 401 && !retried) {
    const conn = await loadConnection(cookieBackup);
    if (conn?.refreshToken) {
      const refreshed = await refreshPinterestAccessToken(conn);
      const retry = await pinterestApiGet<T>(
        endpointPath,
        refreshed.connection.accessToken,
        true,
        refreshed.encryptedConnection
      );
      return {
        data: retry.data,
        refreshedEncrypted: retry.refreshedEncrypted || refreshed.encryptedConnection,
      };
    }
  }

  const data = (await res.json().catch(() => ({}))) as T & { message?: string; code?: number };
  if (!res.ok) {
    throw new Error(formatPinterestApiError(res.status, data));
  }
  return { data };
}

export async function getPinterestConnectionStatus(
  cookieBackup?: string
): Promise<PinterestConnectionStatus> {
  const apiBase = getPinterestApiBase();
  const envStatus = getPinterestEnvStatus();
  const conn = await loadConnection(cookieBackup);
  return {
    configured: envStatus.configured,
    hasClientId: envStatus.hasClientId,
    hasClientSecret: envStatus.hasClientSecret,
    hasApiBaseEnv: envStatus.hasApiBaseEnv,
    connected: Boolean(conn),
    apiBase,
    isSandbox: apiBase.includes('api-sandbox.pinterest.com'),
    redirectUri: getRedirectUri('/auth/callback'),
    requestedScopes: [...PINTEREST_READ_ONLY_SCOPES],
    grantedScopes: conn ? parseScopesList(conn.scope) : [],
    username: conn?.username || '',
    profileImage: conn?.profileImage || '',
    accountType: conn?.accountType || '',
    selectedBoardIds: conn?.selectedBoardIds || [],
    connectedAt: conn?.connectedAt || '',
    lastSyncAt: conn?.lastSyncAt || '',
    tokenExpiresAt: conn?.expiresAt ? new Date(conn.expiresAt).toISOString() : '',
    hasRefreshToken: Boolean(conn?.refreshToken),
  };
}

export async function fetchPinterestBoards(
  cookieBackup?: string
): Promise<{ boards: PinterestBoardSummary[]; encryptedConnection?: string }> {
  const { token, connection, encryptedConnection: initialEncrypted } =
    await getValidAccessToken(cookieBackup);
  let latestEncrypted = initialEncrypted;
  const boards: PinterestBoardSummary[] = [];
  let bookmark: string | undefined;

  for (let page = 0; page < 10; page += 1) {
    const params = new URLSearchParams({ page_size: '100' });
    if (bookmark) params.set('bookmark', bookmark);

    const { data: payload, refreshedEncrypted } = await pinterestApiGet<{
      items?: PinterestApiBoard[];
      bookmark?: string | null;
    }>(`/boards?${params.toString()}`, token, false, latestEncrypted || cookieBackup);
    if (refreshedEncrypted) latestEncrypted = refreshedEncrypted;

    for (const rawBoard of payload.items ?? []) {
      const mapped = mapPinterestApiBoard(rawBoard);
      if (mapped) boards.push(mapped);
    }

    if (!payload.bookmark) break;
    bookmark = payload.bookmark;
  }

  // Opportunistically learn username from returned board owner metadata (requires only boards:read)
  const detectedUsername = boards.find((b) => b.ownerUsername)?.ownerUsername || '';
  if (detectedUsername && detectedUsername !== connection.username) {
    latestEncrypted = await saveConnection({
      ...connection,
      username: detectedUsername,
    });
  }

  return { boards, encryptedConnection: latestEncrypted };
}

export async function fetchPinterestPinsForBoards(params: {
  boardIds: string[];
  maxPins?: number;
  mode?: 'initial' | 'sync';
  existingPinIds?: string[];
  cookieBackup?: string;
}): Promise<{ result: PinterestImportResult; encryptedConnection?: string }> {
  const { token, connection, encryptedConnection: initialEncrypted } =
    await getValidAccessToken(params.cookieBackup);
  let latestEncrypted = initialEncrypted;

  const validBoardIds = Array.from(
    new Set(
      params.boardIds
        .map((id) => String(id).trim())
        .filter((id) => /^[a-zA-Z0-9_-]{1,64}$/.test(id))
    )
  );

  if (validBoardIds.length === 0) {
    throw new Error('Selecione ao menos um board do Pinterest para importar Pins.');
  }

  const targetCap = Math.min(
    MAX_PINTEREST_PINS,
    Math.max(1, Math.round(params.maxPins ?? MAX_PINTEREST_PINS))
  );
  const mode = params.mode === 'sync' ? 'sync' : 'initial';
  const existingSet = new Set(
    (params.existingPinIds ?? [])
      .map((id) => String(id).trim())
      .filter(Boolean)
  );

  // Resolve board names for attribution
  const { boards: allBoards, encryptedConnection: boardsEncrypted } =
    await fetchPinterestBoards(latestEncrypted || params.cookieBackup);
  if (boardsEncrypted) latestEncrypted = boardsEncrypted;
  const boardNameMap = new Map(allBoards.map((b) => [b.id, b.name]));

  const collected: PinterestImportedPin[] = [];
  const seenPinIds = new Set<string>();
  const boardErrors: PinterestBoardImportError[] = [];
  let pagesFetched = 0;
  let boardsScanned = 0;

  const perBoardFetchCeiling = Math.min(MAX_PINTEREST_PINS, Math.max(100, targetCap));

  for (const boardId of validBoardIds) {
    const boardName = boardNameMap.get(boardId) || boardId;
    let bookmark: string | undefined;
    let fetchedForBoard = 0;

    try {
      // Allow up to 20 pages per board (e.g. if API page returns 25 items, still reaches 300)
      for (let page = 0; page < 20; page += 1) {
        const remainingForBoard = perBoardFetchCeiling - fetchedForBoard;
        if (remainingForBoard <= 0) break;
        const pageSize = Math.min(100, remainingForBoard);

        const query = new URLSearchParams({ page_size: String(pageSize) });
        if (bookmark) query.set('bookmark', bookmark);

        const { data: payload, refreshedEncrypted } = await pinterestApiGet<{
          items?: PinterestApiPin[];
          bookmark?: string | null;
        }>(
          `/boards/${encodeURIComponent(boardId)}/pins?${query.toString()}`,
          token,
          false,
          latestEncrypted || params.cookieBackup
        );
        if (refreshedEncrypted) latestEncrypted = refreshedEncrypted;

        pagesFetched += 1;
        const pageItems = payload.items ?? [];
        let pageNewCount = 0;

        for (const rawPin of pageItems) {
          const mapped = mapPinterestApiPin(
            { ...rawPin, board_id: rawPin.board_id || boardId },
            boardNameMap
          );
          if (mapped && !seenPinIds.has(mapped.pinterestPinId)) {
            seenPinIds.add(mapped.pinterestPinId);
            collected.push(mapped);
            fetchedForBoard += 1;
            if (!existingSet.has(mapped.pinterestPinId)) {
              pageNewCount += 1;
            }
          }
        }

        // In manual incremental sync mode, stop paginating this board once an entire page is already imported
        if (mode === 'sync' && pageItems.length > 0 && pageNewCount === 0) {
          break;
        }
        if (!payload.bookmark || fetchedForBoard >= perBoardFetchCeiling) break;
        bookmark = payload.bookmark;
      }
      boardsScanned += 1;
    } catch (err) {
      boardErrors.push({
        boardId,
        boardName,
        error: err instanceof Error ? err.message : 'Erro desconhecido ao ler Pins deste board.',
      });
    }
  }

  if (boardsScanned === 0 && boardErrors.length > 0) {
    throw new Error(boardErrors[0].error);
  }

  const syncedAt = new Date().toISOString();
  const latestConn = (await loadConnection(latestEncrypted || params.cookieBackup)) ?? connection;
  latestEncrypted = await saveConnection({
    ...latestConn,
    selectedBoardIds: validBoardIds,
    lastSyncAt: syncedAt,
  });

  return {
    result: {
      pins: dedupeAndSortPins(collected, targetCap),
      boardsScanned,
      pagesFetched,
      syncedAt,
      boardErrors,
    },
    encryptedConnection: latestEncrypted,
  };
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : {
        type: 'OAUTH_AUTH_ERROR',
        error: errorMessage || 'Falha na autenticação com o Pinterest.',
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Conta Pinterest conectada com sucesso. Esta janela será fechada automaticamente.'
    : 'Não foi possível concluir a conexão com o Pinterest. Você pode fechar esta janela e tentar novamente.';

  return `<!doctype html>
<html lang="pt-BR">
  <head><meta charset="utf-8" /><title>Pinterest OAuth — victkttr</title></head>
  <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 32px; color: #111;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/admin/pinterest';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
