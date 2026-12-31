import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { requireAdminAuth, type AuthenticatedRequest } from './server/auth';
import {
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
} from './server/pinterest';
import {
  SPOTIFY_CALLBACK_PATH,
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
} from './server/spotify';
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
} from './server/gemini';
import { MAX_PINTEREST_PINS } from './src/lib/pinterestMapper';

const PORT = 3000;
const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const ALLOWED_IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/avif': '.avif',
};

function detectImageSignature(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  // AVIF: ....ftypavif / ftypavis
  if (
    buffer.subarray(4, 8).toString('ascii') === 'ftyp' &&
    buffer.subarray(8, 12).toString('ascii').startsWith('avi')
  ) {
    return 'image/avif';
  }
  return null;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

function formatApiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message:
        'Cota ou plano da API Gemini atingido para este recurso. Verifique a chave faturada em Settings > Secrets.',
    };
  }
  if (msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID') || msg.includes('403')) {
    return {
      status: 403,
      message: 'Chave da API Gemini sem permissão ou inválida. Verifique Settings > Secrets.',
    };
  }
  return { status: 500, message: msg || 'Erro interno ao processar requisição.' };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());

  const STATE_COOKIE_BASE = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/auth/callback',
  };

  // --- PINTEREST API v5 OAUTH 2.0 CALLBACK (both with & without trailing slash) ---
  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const errorDesc =
      typeof req.query['error_description'] === 'string'
        ? req.query['error_description']
        : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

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
      await exchangePinterestCodeForTokens(code);
      res.status(200).type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error('Pinterest OAuth callback error:', err);
      const message =
        err instanceof Error ? err.message : 'Falha ao trocar o código OAuth no Pinterest.';
      // Never return 502/503/504 (intercepted by reverse proxy warmup page)
      res.status(500).type('html').send(renderOAuthCallbackHtml(false, message));
    }
  });

  const SPOTIFY_STATE_COOKIE_BASE = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: SPOTIFY_CALLBACK_PATH,
  };

  // --- SPOTIFY WEB API OAUTH 2.0 CALLBACK (both with & without trailing slash) ---
  app.get([SPOTIFY_CALLBACK_PATH, `${SPOTIFY_CALLBACK_PATH}/`], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[SPOTIFY_STATE_COOKIE_NAME] as string | undefined;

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
      await exchangeSpotifyCodeForTokens(code);
      res.status(200).type('html').send(renderSpotifyOAuthCallbackHtml(true));
    } catch (err) {
      console.error('Spotify OAuth callback error:', err);
      const message =
        err instanceof Error ? err.message : 'Falha ao trocar o código OAuth no Spotify.';
      // Never return 502/503/504 (intercepted by reverse proxy warmup page)
      res.status(500).type('html').send(renderSpotifyOAuthCallbackHtml(false, message));
    }
  });

  // Public curated Spotify Listening snapshot (strictly public-safe fields, read-only)
  app.get('/api/spotify/public', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getPublicSpotifyListeningData());
  });

  // Public uploaded photo serving with strict path confinement
  app.get('/api/uploads/:filename', (req, res) => {
    const rawName = String(req.params.filename || '');
    if (!/^[a-f0-9-]{36}\.(jpg|png|webp|avif)$/i.test(rawName)) {
      res.status(400).json({ error: 'Arquivo inválido.' });
      return;
    }

    const resolved = path.resolve(UPLOADS_DIR, rawName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Imagem não encontrada.' });
      return;
    }

    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(resolved);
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
  app.get('/api/search/similar/:itemId', (req, res) => {
    const itemId = String(req.params.itemId || '');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(itemId)) {
      res.status(400).json({ error: 'ID inválido.', hits: [] });
      return;
    }
    const hits = findSimilarPublishedItems(itemId, 6);
    res.json({ hits });
  });

  // --- STRICTLY PROTECTED ADMIN ROUTES (/api/admin/*) ---

  app.get('/api/admin/session', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      authenticated: true,
      admin: req.adminUser,
      indexedEmbeddingsCount: Object.keys(loadEmbeddingsIndex()).length,
    });
  });

  app.get('/api/admin/pinterest/status', requireAdminAuth, (_req, res) => {
    res.json(getPinterestConnectionStatus());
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

  app.post('/api/admin/pinterest/disconnect', requireAdminAuth, (_req, res) => {
    disconnectPinterestAccount();
    res.json({ disconnected: true });
  });

  app.get('/api/admin/pinterest/boards', requireAdminAuth, async (_req, res) => {
    try {
      const boards = await fetchPinterestBoards();
      res.json({ boards });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Falha ao listar boards da conta Pinterest.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/admin/pinterest/selected-boards', requireAdminAuth, (req, res) => {
    const boardIds = Array.isArray(req.body?.boardIds)
      ? req.body.boardIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    try {
      const saved = saveSelectedBoardIds(boardIds);
      res.json({ selectedBoardIds: saved });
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
      const result = await fetchPinterestPinsForBoards({
        boardIds,
        maxPins: requestedMax,
        mode,
        existingPinIds,
      });
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Falha ao importar Pins da Pinterest API v5.';
      res.status(400).json({ error: message });
    }
  });

  // --- SPOTIFY ADMIN ROUTES (strictly owner-authenticated via Firebase ID token) ---
  app.get('/api/admin/spotify/status', requireAdminAuth, (_req, res) => {
    res.json(getSpotifyConnectionStatus());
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
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/admin/spotify/disconnect', requireAdminAuth, (_req, res) => {
    disconnectSpotifyAccount();
    res.json({ disconnected: true });
  });

  app.post('/api/admin/spotify/sync/taste', requireAdminAuth, async (_req, res) => {
    try {
      const snapshot = await syncSpotifyMusicTaste();
      res.json({ snapshot });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Falha ao sincronizar artistas e músicas mais ouvidos no Spotify.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/admin/spotify/sync/playlists', requireAdminAuth, async (_req, res) => {
    try {
      const snapshot = await syncSpotifyPlaylists();
      res.json({ snapshot });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Falha ao atualizar playlists da conta Spotify.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/admin/spotify/playlists/visibility', requireAdminAuth, (req, res) => {
    const visiblePlaylistIds = Array.isArray(req.body?.visiblePlaylistIds)
      ? req.body.visiblePlaylistIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const snapshot = saveSpotifyVisiblePlaylistIds(visiblePlaylistIds);
    res.json({ snapshot });
  });

  app.delete('/api/admin/spotify/snapshot', requireAdminAuth, (_req, res) => {
    const snapshot = clearSpotifySnapshot();
    res.json({ snapshot });
  });

  // Upload photo to persistent server-side storage with magic-byte validation
  app.post(
    '/api/admin/upload',
    requireAdminAuth,
    upload.single('photo'),
    (req: AuthenticatedRequest, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'Nenhum arquivo enviado.' });
        return;
      }

      const detectedMime = detectImageSignature(req.file.buffer);
      if (!detectedMime || !ALLOWED_IMAGE_MIME_TO_EXT[detectedMime]) {
        res.status(400).json({
          error: 'Formato não suportado. Envie imagens JPG, PNG, WebP ou AVIF válidas.',
        });
        return;
      }

      const ext = ALLOWED_IMAGE_MIME_TO_EXT[detectedMime];
      const fileName = `${crypto.randomUUID()}${ext}`;
      const destination = path.resolve(UPLOADS_DIR, fileName);

      if (!destination.startsWith(UPLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'Caminho de arquivo inválido.' });
        return;
      }

      fs.writeFileSync(destination, req.file.buffer);
      res.json({
        imageUrl: `/api/uploads/${fileName}`,
        fileName,
        mimeType: detectedMime,
        sizeBytes: req.file.size,
      });
    }
  );

  // Delete an uploaded photo file securely
  app.delete('/api/admin/upload/:filename', requireAdminAuth, (req, res) => {
    const rawName = String(req.params.filename || '');
    if (!/^[a-f0-9-]{36}\.(jpg|png|webp|avif)$/i.test(rawName)) {
      res.status(400).json({ error: 'Nome de arquivo inválido.' });
      return;
    }

    const target = path.resolve(UPLOADS_DIR, rawName);
    if (!target.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({ error: 'Caminho inválido.' });
      return;
    }

    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
    res.json({ deleted: true });
  });



  // Admin AI: Suggest editorial title, caption, and tags from an uploaded image
  app.post('/api/admin/ai/caption', requireAdminAuth, async (req, res) => {
    const imageUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl : '';
    const existingNotes = typeof req.body?.existingNotes === 'string' ? req.body.existingNotes : '';

    const match = imageUrl.match(/^\/api\/uploads\/([a-f0-9-]{36}\.(jpg|png|webp|avif))$/i);
    if (!match) {
      res.status(400).json({ error: 'Envie uma fotografia salva para análise visual.' });
      return;
    }

    const fileName = match[1];
    const resolved = path.resolve(UPLOADS_DIR, fileName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Fotografia não encontrada no servidor.' });
      return;
    }

    try {
      const buffer = fs.readFileSync(resolved);
      const mimeType = detectImageSignature(buffer) || 'image/jpeg';
      const suggestion = await suggestPhotoEditorialMetadata({
        imageBase64: buffer.toString('base64'),
        mimeType,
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

    let localImagePath: string | undefined;
    let imageMimeType: string | undefined;
    const match = imageUrl.match(/^\/api\/uploads\/([a-f0-9-]{36}\.(jpg|png|webp|avif))$/i);
    if (match) {
      const candidate = path.resolve(UPLOADS_DIR, match[1]);
      if (candidate.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(candidate)) {
        localImagePath = candidate;
        imageMimeType = detectImageSignature(fs.readFileSync(candidate)) || undefined;
      }
    }

    try {
      const result = await indexGalleryItemEmbedding({
        id,
        visibility,
        textSummary,
        localImagePath,
        imageMimeType,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.delete('/api/admin/ai/index-item/:itemId', requireAdminAuth, (req, res) => {
    const itemId = String(req.params.itemId || '');
    if (/^[a-zA-Z0-9_-]{1,128}$/.test(itemId)) {
      removeEmbeddingRecord(itemId);
    }
    res.json({ removed: true });
  });

  app.post('/api/admin/ai/remove-items', requireAdminAuth, (req, res) => {
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids.filter(
          (id: unknown): id is string =>
            typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)
        )
      : [];
    const removed = removeEmbeddingRecords(ids.slice(0, 500));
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

  // Return JSON 404 for any unmatched /api/* route instead of falling through to SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Endpoint da API não encontrado.' });
  });

  // Frontend Vite middleware in dev, static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`victkttr server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start victkttr server:', err);
  process.exit(1);
});
