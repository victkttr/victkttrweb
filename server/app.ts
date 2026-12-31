import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import { requireAdminAuth, type AuthenticatedRequest } from './auth.js';
import {
  PINTEREST_CONN_COOKIE_NAME,
  STATE_COOKIE_NAME,
  buildPinterestAuthorizeUrl,
  consumePinterestOAuthState,
  disconnectPinterestAccount,
  exchangePinterestCodeForTokens,
  fetchPinterestBoards,
  fetchPinterestPinsForBoards,
  getPinterestConnectionStatus,
  renderOAuthCallbackHtml,
  saveSelectedBoardIds,
} from './pinterest.js';
import {
  SPOTIFY_CALLBACK_PATH,
  SPOTIFY_CONN_COOKIE_NAME,
  SPOTIFY_STATE_COOKIE_NAME,
  buildSpotifyAuthorizeUrl,
  clearSpotifySnapshot,
  consumeSpotifyOAuthState,
  disconnectSpotifyAccount,
  exchangeSpotifyCodeForTokens,
  getPublicSpotifyListeningData,
  getSpotifyConnectionStatus,
  renderSpotifyOAuthCallbackHtml,
  saveSpotifyVisiblePlaylistIds,
  syncSpotifyMusicTaste,
  syncSpotifyPlaylists,
} from './spotify.js';
import {
  indexGalleryItemEmbedding,
  loadEmbeddingsIndex,
  removeEmbeddingRecord,
  removeEmbeddingRecords,
  semanticSearchPublishedItems,
  findSimilarPublishedItems,
  suggestPhotoEditorialMetadata,
  runHighThinkingCurationReview,
  runGroundedReferenceSearch,
  startDeepResearchTask,
  getDeepResearchStatus,
} from './gemini.js';
import {
  MAX_UPLOAD_IMAGE_BYTES,
  createVercelBlobClientUploadToken,
  deleteLocalDevUpload,
  deleteUploadedMediaByUrl,
  isBlobStorageConfigured,
  isValidUploadFileName,
  readUploadedImageForAi,
  saveLocalDevUpload,
  serveUploadedPhoto,
  uploadImageToVercelBlob,
} from './mediaStorage.js';
import { MAX_PINTEREST_PINS } from '../src/lib/pinterestMapper.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_IMAGE_BYTES },
});

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

const SPOTIFY_STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: SPOTIFY_CALLBACK_PATH,
};

const PINTEREST_CONN_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/api/admin/pinterest',
};

const SPOTIFY_CONN_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/api/admin/spotify',
};

const CONN_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function formatApiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message:
        'Cota ou plano da API Gemini atingido para este recurso. Verifique a chave configurada no servidor.',
    };
  }
  if (msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID') || msg.includes('403')) {
    return {
      status: 403,
      message: 'Chave da API Gemini sem permissão ou inválida. Verifique as variáveis de ambiente.',
    };
  }
  return { status: 500, message: msg || 'Erro interno ao processar requisição.' };
}

function readCookieString(req: express.Request, name: string): string | undefined {
  const val = req.cookies?.[name];
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

export interface CreateApiAppOptions {
  mountApiNotFound?: boolean;
  adminAuthMiddleware?: express.RequestHandler;
  uploadToBlob?: typeof uploadImageToVercelBlob;
  createBlobClientToken?: typeof createVercelBlobClientUploadToken;
  deleteMediaByUrl?: typeof deleteUploadedMediaByUrl;
}

/**
 * Builds the Express API + OAuth application without calling `app.listen()`
 * or attaching Vite dev middleware. Used directly by Vercel Functions (`api/index.ts`)
 * and composed with Vite/static serving in `server.ts`.
 */
export function createApiApp(options: CreateApiAppOptions = {}): express.Express {
  const {
    mountApiNotFound = true,
    adminAuthMiddleware = requireAdminAuth,
    uploadToBlob = uploadImageToVercelBlob,
    createBlobClientToken = createVercelBlobClientUploadToken,
    deleteMediaByUrl = deleteUploadedMediaByUrl,
  } = options;
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());

  // --- PINTEREST API v5 OAUTH 2.0 CALLBACK (both with & without trailing slash) ---
  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const errorDesc =
      typeof req.query['error_description'] === 'string'
        ? req.query['error_description']
        : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = readCookieString(req, STATE_COOKIE_NAME);

    res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

    if (error) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, errorDesc || `Autorização recusada (${error}).`));
      return;
    }

    const stateResult = consumePinterestOAuthState(state, stateNonce);
    if (!code || !stateResult.valid) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            'Estado OAuth inválido ou expirado. Verifique se cookies de terceiros estão habilitados no navegador e tente novamente.'
          )
        );
      return;
    }

    try {
      const { encryptedConnection } = await exchangePinterestCodeForTokens(
        code,
        readCookieString(req, PINTEREST_CONN_COOKIE_NAME)
      );
      if (encryptedConnection.length <= 3600) {
        res.cookie(PINTEREST_CONN_COOKIE_NAME, encryptedConnection, {
          ...PINTEREST_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS,
        });
      }
      res.status(200).type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error('Pinterest OAuth callback error:', err);
      const message =
        err instanceof Error ? err.message : 'Falha ao trocar o código OAuth no Pinterest.';
      // Never return 502/503/504 (intercepted by reverse proxy warmup page)
      res.status(500).type('html').send(renderOAuthCallbackHtml(false, message));
    }
  });

  // --- SPOTIFY WEB API OAUTH 2.0 CALLBACK (both with & without trailing slash) ---
  app.get([SPOTIFY_CALLBACK_PATH, `${SPOTIFY_CALLBACK_PATH}/`], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = readCookieString(req, SPOTIFY_STATE_COOKIE_NAME);

    res.clearCookie(SPOTIFY_STATE_COOKIE_NAME, SPOTIFY_STATE_COOKIE_BASE);

    if (error) {
      res
        .status(400)
        .type('html')
        .send(renderSpotifyOAuthCallbackHtml(false, `Autorização Spotify recusada (${error}).`));
      return;
    }

    const stateResult = consumeSpotifyOAuthState(state, stateNonce);
    if (!code || !stateResult.valid) {
      console.warn('[spotify] OAuth callback rejected', {
        hasCode: Boolean(code),
        hasState: Boolean(state),
        hasStateNonceCookie: Boolean(stateNonce),
      });
      res
        .status(400)
        .type('html')
        .send(
          renderSpotifyOAuthCallbackHtml(
            false,
            'Estado OAuth inválido ou expirado. Verifique se cookies de terceiros estão habilitados no navegador e tente novamente.'
          )
        );
      return;
    }

    try {
      const { encryptedConnection } = await exchangeSpotifyCodeForTokens(
        code,
        fetch,
        readCookieString(req, SPOTIFY_CONN_COOKIE_NAME)
      );
      if (encryptedConnection.length <= 3600) {
        res.cookie(SPOTIFY_CONN_COOKIE_NAME, encryptedConnection, {
          ...SPOTIFY_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS,
        });
      }
      res.status(200).type('html').send(renderSpotifyOAuthCallbackHtml(true));
    } catch (err) {
      console.error('Spotify OAuth callback error:', err);
      const message =
        err instanceof Error ? err.message : 'Falha ao trocar o código OAuth no Spotify.';
      res.status(500).type('html').send(renderSpotifyOAuthCallbackHtml(false, message));
    }
  });

  // Public curated Spotify Listening snapshot (strictly public-safe fields, read-only)
  app.get('/api/spotify/public', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const data = await getPublicSpotifyListeningData();
    res.json(data);
  });

  // Public uploaded photo serving (preserves legacy /api/uploads/:filename URLs + Firebase Storage fallback)
  app.get('/api/uploads/:filename', async (req, res) => {
    const rawName = String(req.params.filename || '');
    await serveUploadedPhoto(rawName, res);
  });

  // Public Smart Search & Match (semantic search over published items only)
  app.post('/api/search/semantic', async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query) {
      res.json({ hits: [] });
      return;
    }
    try {
      const hits = await semanticSearchPublishedItems(query, 24);
      res.json({ hits });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message, hits: [] });
    }
  });

  // Public Similar Items lookup (cosine similarity over published items)
  app.get('/api/search/similar/:itemId', async (req, res) => {
    const itemId = String(req.params.itemId || '');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(itemId)) {
      res.status(400).json({ error: 'ID inválido.', hits: [] });
      return;
    }
    const hits = await findSimilarPublishedItems(itemId, 6);
    res.json({ hits });
  });

  // --- STRICTLY PROTECTED ADMIN ROUTES (/api/admin/*) ---

  app.get('/api/admin/session', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const index = await loadEmbeddingsIndex();
    res.json({
      authenticated: true,
      admin: req.adminUser,
      indexedEmbeddingsCount: Object.keys(index).length,
    });
  });

  app.get('/api/admin/pinterest/status', requireAdminAuth, async (req, res) => {
    const status = await getPinterestConnectionStatus(
      readCookieString(req, PINTEREST_CONN_COOKIE_NAME)
    );
    res.json(status);
  });

  app.get('/api/admin/pinterest/auth-url', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    try {
      const adminUid = req.adminUser?.uid || 'owner';
      const { url, nonce } = buildPinterestAuthorizeUrl(adminUid);
      res.cookie(STATE_COOKIE_NAME, nonce, {
        ...STATE_COOKIE_BASE,
        maxAge: 10 * 60 * 1000,
      });
      res.json({ url });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Não foi possível iniciar a conexão OAuth com o Pinterest.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/admin/pinterest/disconnect', requireAdminAuth, async (_req, res) => {
    await disconnectPinterestAccount();
    res.clearCookie(PINTEREST_CONN_COOKIE_NAME, PINTEREST_CONN_COOKIE_BASE);
    res.json({ disconnected: true });
  });

  app.get('/api/admin/pinterest/boards', requireAdminAuth, async (req, res) => {
    try {
      const { boards, encryptedConnection } = await fetchPinterestBoards(
        readCookieString(req, PINTEREST_CONN_COOKIE_NAME)
      );
      if (encryptedConnection && encryptedConnection.length <= 3600) {
        res.cookie(PINTEREST_CONN_COOKIE_NAME, encryptedConnection, {
          ...PINTEREST_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS,
        });
      }
      res.json({ boards });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Falha ao listar boards da conta Pinterest.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/admin/pinterest/selected-boards', requireAdminAuth, async (req, res) => {
    const boardIds = Array.isArray(req.body?.boardIds)
      ? req.body.boardIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    try {
      const { selectedBoardIds, encryptedConnection } = await saveSelectedBoardIds(
        boardIds,
        readCookieString(req, PINTEREST_CONN_COOKIE_NAME)
      );
      if (encryptedConnection && encryptedConnection.length <= 3600) {
        res.cookie(PINTEREST_CONN_COOKIE_NAME, encryptedConnection, {
          ...PINTEREST_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS,
        });
      }
      res.json({ selectedBoardIds });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Falha ao salvar boards selecionados.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/admin/pinterest/import', requireAdminAuth, async (req, res) => {
    const boardIds = Array.isArray(req.body?.boardIds)
      ? req.body.boardIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const existingPinIds = Array.isArray(req.body?.existingPinIds)
      ? req.body.existingPinIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const mode = req.body?.mode === 'sync' ? 'sync' : 'initial';
    const requestedMax =
      typeof req.body?.maxPins === 'number' && Number.isFinite(req.body.maxPins)
        ? Math.min(MAX_PINTEREST_PINS, Math.max(1, Math.round(req.body.maxPins)))
        : MAX_PINTEREST_PINS;

    if (boardIds.length === 0) {
      res.status(400).json({
        error: 'Selecione ao menos um board do Pinterest antes de importar ou sincronizar.',
      });
      return;
    }

    try {
      const { result, encryptedConnection } = await fetchPinterestPinsForBoards({
        boardIds,
        maxPins: requestedMax,
        mode,
        existingPinIds,
        cookieBackup: readCookieString(req, PINTEREST_CONN_COOKIE_NAME),
      });
      if (encryptedConnection && encryptedConnection.length <= 3600) {
        res.cookie(PINTEREST_CONN_COOKIE_NAME, encryptedConnection, {
          ...PINTEREST_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS,
        });
      }
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Falha ao importar Pins da Pinterest API v5.';
      res.status(400).json({ error: message });
    }
  });

  // --- SPOTIFY ADMIN ROUTES (strictly owner-authenticated via Firebase ID token) ---
  app.get('/api/admin/spotify/status', requireAdminAuth, async (req, res) => {
    const status = await getSpotifyConnectionStatus(
      readCookieString(req, SPOTIFY_CONN_COOKIE_NAME)
    );
    res.json(status);
  });

  app.get('/api/admin/spotify/auth-url', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    try {
      const adminUid = req.adminUser?.uid || 'owner';
      const { url, nonce } = buildSpotifyAuthorizeUrl(adminUid);
      res.cookie(SPOTIFY_STATE_COOKIE_NAME, nonce, {
        ...SPOTIFY_STATE_COOKIE_BASE,
        maxAge: 10 * 60 * 1000,
      });
      res.json({ url });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Não foi possível iniciar a conexão OAuth com o Spotify.';
      console.warn('[spotify] auth-url failed', { message });
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/admin/spotify/disconnect', requireAdminAuth, async (_req, res) => {
    await disconnectSpotifyAccount();
    res.clearCookie(SPOTIFY_CONN_COOKIE_NAME, SPOTIFY_CONN_COOKIE_BASE);
    res.json({ disconnected: true });
  });

  app.post('/api/admin/spotify/sync/taste', requireAdminAuth, async (req, res) => {
    try {
      const { snapshot, encryptedConnection } = await syncSpotifyMusicTaste(
        fetch,
        readCookieString(req, SPOTIFY_CONN_COOKIE_NAME)
      );
      if (encryptedConnection && encryptedConnection.length <= 3600) {
        res.cookie(SPOTIFY_CONN_COOKIE_NAME, encryptedConnection, {
          ...SPOTIFY_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS,
        });
      }
      res.json({ snapshot });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Falha ao sincronizar artistas e músicas mais ouvidos no Spotify.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/admin/spotify/sync/playlists', requireAdminAuth, async (req, res) => {
    try {
      const { snapshot, encryptedConnection } = await syncSpotifyPlaylists(
        fetch,
        readCookieString(req, SPOTIFY_CONN_COOKIE_NAME)
      );
      if (encryptedConnection && encryptedConnection.length <= 3600) {
        res.cookie(SPOTIFY_CONN_COOKIE_NAME, encryptedConnection, {
          ...SPOTIFY_CONN_COOKIE_BASE,
          maxAge: CONN_COOKIE_MAX_AGE_MS,
        });
      }
      res.json({ snapshot });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Falha ao atualizar playlists da conta Spotify.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/admin/spotify/playlists/visibility', requireAdminAuth, async (req, res) => {
    const visiblePlaylistIds = Array.isArray(req.body?.visiblePlaylistIds)
      ? req.body.visiblePlaylistIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const snapshot = await saveSpotifyVisiblePlaylistIds(visiblePlaylistIds);
    res.json({ snapshot });
  });

  app.delete('/api/admin/spotify/snapshot', requireAdminAuth, async (_req, res) => {
    const snapshot = await clearSpotifySnapshot();
    res.json({ snapshot });
  });

  // Upload photo directly through protected backend -> Vercel Blob (or local dev fallback outside Vercel)
  app.post('/api/admin/upload', adminAuthMiddleware, (req: AuthenticatedRequest, res) => {
    upload.single('photo')(req, res, async (multerErr: unknown) => {
      if (multerErr) {
        const isTooLarge =
          multerErr instanceof multer.MulterError && multerErr.code === 'LIMIT_FILE_SIZE';
        res.status(isTooLarge ? 413 : 400).json({
          error: isTooLarge
            ? 'A imagem excede o limite máximo de 15 MB.'
            : 'Falha ao processar o arquivo enviado.',
        });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: 'Nenhum arquivo enviado.' });
        return;
      }

      try {
        const uploaded = isBlobStorageConfigured()
          ? await uploadToBlob(req.file.buffer)
          : saveLocalDevUpload(req.file.buffer);
        res.json(uploaded);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Falha ao salvar imagem.';
        if (message.startsWith('BLOB_NOT_CONFIGURED:')) {
          res.status(503).json({
            code: 'BLOB_NOT_CONFIGURED',
            error: message.replace(/^BLOB_NOT_CONFIGURED:\s*/, ''),
          });
          return;
        }
        res.status(400).json({ error: message });
      }
    });
  });

  // Mint short-lived, single-file Vercel Blob upload token for large photos (> 4 MB up to 15 MB)
  // Strictly admin-authenticated; BLOB_READ_WRITE_TOKEN never leaves the server.
  app.post(
    '/api/admin/blob/client-token',
    adminAuthMiddleware,
    async (req: AuthenticatedRequest, res) => {
      const contentType = typeof req.body?.contentType === 'string' ? req.body.contentType : '';
      const sizeBytes = typeof req.body?.sizeBytes === 'number' ? req.body.sizeBytes : 0;

      try {
        const issued = await createBlobClientToken({ contentType, sizeBytes });
        res.json(issued);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Não foi possível autorizar o envio da imagem.';
        if (message.startsWith('BLOB_NOT_CONFIGURED:')) {
          res.status(503).json({
            code: 'BLOB_NOT_CONFIGURED',
            error: message.replace(/^BLOB_NOT_CONFIGURED:\s*/, ''),
          });
          return;
        }
        res.status(400).json({ error: message });
      }
    }
  );

  // Origin-aware secure deletion (Vercel Blob `/uploads/` or legacy local dev upload; safely skips Pinterest/external)
  app.delete('/api/admin/upload', adminAuthMiddleware, async (req, res) => {
    const rawUrl =
      typeof req.query['url'] === 'string'
        ? req.query['url']
        : typeof req.body?.imageUrl === 'string'
        ? req.body.imageUrl
        : '';

    if (!rawUrl.trim()) {
      res.status(400).json({ error: 'URL da imagem não informada.' });
      return;
    }

    try {
      const result = await deleteMediaByUrl(rawUrl);
      res.json(result);
    } catch (err) {
      console.error('[blob] Failed to delete uploaded media:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Não foi possível remover o arquivo do armazenamento.' });
    }
  });

  // Delete a legacy uploaded photo file securely by filename (local dev / Cloud Run fallback)
  app.delete('/api/admin/upload/:filename', requireAdminAuth, (req, res) => {
    const rawName = String(req.params.filename || '');
    if (!isValidUploadFileName(rawName)) {
      res.status(400).json({ error: 'Nome de arquivo inválido.' });
      return;
    }

    deleteLocalDevUpload(rawName);
    res.json({ deleted: true });
  });

  // Admin AI: Suggest editorial title, caption, and tags from an uploaded image (Vercel Blob, legacy /api/uploads, or Firebase Storage)
  app.post('/api/admin/ai/caption', requireAdminAuth, async (req, res) => {
    const imageUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl : '';
    const existingNotes = typeof req.body?.existingNotes === 'string' ? req.body.existingNotes : '';

    const loaded = await readUploadedImageForAi(imageUrl);
    if (!loaded) {
      res.status(400).json({
        error: 'Envie uma fotografia salva no Vercel Blob ou na galeria para análise visual.',
      });
      return;
    }

    try {
      const suggestion = await suggestPhotoEditorialMetadata({
        imageBase64: loaded.buffer.toString('base64'),
        mimeType: loaded.mimeType,
        existingNotes,
      });
      res.json(suggestion);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Admin AI: Index or remove an item in the gemini-embedding-2 semantic vector store
  app.post('/api/admin/ai/index-item', requireAdminAuth, async (req, res) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const visibility = req.body?.visibility === 'draft' ? 'draft' : 'published';
    const textSummary = typeof req.body?.textSummary === 'string' ? req.body.textSummary : '';
    const imageUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl : '';

    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id) || !textSummary.trim()) {
      res.status(400).json({ error: 'Dados insuficientes para indexação semântica.' });
      return;
    }

    const loaded = imageUrl ? await readUploadedImageForAi(imageUrl) : null;

    try {
      const result = await indexGalleryItemEmbedding({
        id,
        visibility,
        textSummary,
        imageBuffer: loaded?.buffer,
        imageMimeType: loaded?.mimeType,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.delete('/api/admin/ai/index-item/:itemId', requireAdminAuth, async (req, res) => {
    const itemId = String(req.params.itemId || '');
    if (/^[a-zA-Z0-9_-]{1,128}$/.test(itemId)) {
      await removeEmbeddingRecord(itemId);
    }
    res.json({ removed: true });
  });

  app.post('/api/admin/ai/remove-items', requireAdminAuth, async (req, res) => {
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids.filter(
          (id: unknown): id is string =>
            typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)
        )
      : [];
    const removed = await removeEmbeddingRecords(ids.slice(0, 500));
    res.json({ removed });
  });

  // Admin AI: High-thinking editorial curation analysis
  app.post('/api/admin/ai/curate', requireAdminAuth, async (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const question =
      typeof req.body?.question === 'string' && req.body.question.trim()
        ? req.body.question.trim()
        : 'Avalie o ritmo visual, a coerência estética e o equilíbrio entre fotografias pessoais e Pins do Pinterest.';

    try {
      const result = await runHighThinkingCurationReview({
        summaryItems: items,
        question,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Admin AI: Google Search Grounding for live cultural/editorial references
  app.post('/api/admin/ai/search-grounding', requireAdminAuth, async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Informe uma consulta para pesquisa.' });
      return;
    }
    try {
      const result = await runGroundedReferenceSearch(query);
      res.json(result);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Admin AI: Autonomous Deep Research Agent (start + poll)
  app.post('/api/admin/ai/deep-research', requireAdminAuth, async (req, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'Informe o tema da pesquisa aprofundada.' });
      return;
    }
    try {
      const started = await startDeepResearchTask(prompt);
      res.json(started);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/admin/ai/deep-research/:interactionId', requireAdminAuth, async (req, res) => {
    const interactionId = String(req.params.interactionId || '').trim();
    if (!interactionId || interactionId.length > 200) {
      res.status(400).json({ error: 'ID de pesquisa inválido.' });
      return;
    }
    try {
      const status = await getDeepResearchStatus(interactionId);
      res.json(status);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (mountApiNotFound) {
    // Return JSON 404 for any unmatched /api/* route instead of falling through to SPA HTML
    app.all('/api/*', (_req, res) => {
      res.status(404).json({ error: 'Endpoint da API não encontrado.' });
    });
  }

  return app;
}

const app = createApiApp();
export default app;
