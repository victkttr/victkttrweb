import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Disc3,
  ExternalLink,
  Eye,
  EyeOff,
  Link2,
  ListMusic,
  RefreshCw,
  Trash2,
  Unlink,
} from 'lucide-react';
import { adminFetchJson } from '../../lib/adminApi';
import { savePublicSpotifyListeningToFirestore } from '../../lib/galleryService';
import { buildPublicSpotifyPayload, formatTrackDuration } from '../../lib/spotifyMapper';
import {
  SPOTIFY_TIME_RANGES,
  type SpotifyAdminSnapshot,
  type SpotifyConnectionStatus,
  type SpotifyTimeRange,
} from '../../types/spotify';

interface SpotifyManagerProps {
  onStatusChanged?: (status: SpotifyConnectionStatus) => void;
}

function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}

function formatSyncTimestamp(iso: string): string {
  if (!iso) return 'Ainda não sincronizado';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function SpotifyManager({ onStatusChanged }: SpotifyManagerProps) {
  const [status, setStatus] = useState<SpotifyConnectionStatus | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(true);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const [isSyncingTaste, setIsSyncingTaste] = useState(false);
  const [isSyncingPlaylists, setIsSyncingPlaylists] = useState(false);
  const [isSavingVisibility, setIsSavingVisibility] = useState(false);
  const [confirmClearSnapshot, setConfirmClearSnapshot] = useState(false);
  const [isClearingSnapshot, setIsClearingSnapshot] = useState(false);

  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  const [previewRange, setPreviewRange] = useState<SpotifyTimeRange>('short_term');
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const onStatusChangedRef = useRef(onStatusChanged);
  onStatusChangedRef.current = onStatusChanged;

  const callbackUrlDisplay =
    typeof window !== 'undefined'
      ? `${window.location.origin}/auth/spotify/callback`
      : status?.redirectUri || '/auth/spotify/callback';

  const stopPopupPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const applyStatus = useCallback((next: SpotifyConnectionStatus) => {
    setStatus(next);
    setVisibleIds(next.snapshot?.visiblePlaylistIds ?? []);
    onStatusChangedRef.current?.(next);
  }, []);

  const loadStatus = useCallback(async () => {
    setIsLoadingStatus(true);
    try {
      const next = await adminFetchJson<SpotifyConnectionStatus>('/api/admin/spotify/status');
      applyStatus(next);
      setErrorMessage('');
    } catch (err) {
      console.error('[spotify] Failed to load connection status', {
        message: err instanceof Error ? err.message : String(err),
      });
      setErrorMessage(
        err instanceof Error ? err.message : 'Falha ao consultar estado da integração Spotify.'
      );
    } finally {
      setIsLoadingStatus(false);
    }
  }, [applyStatus]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'SPOTIFY_OAUTH_SUCCESS') {
        stopPopupPolling();
        popupRef.current = null;
        setIsConnecting(false);
        setErrorMessage('');
        setStatusMessage(
          'Conta Spotify conectada com sucesso via OAuth 2.0. Agora você pode sincronizar seu Music Taste e suas playlists.'
        );
        void loadStatus();
      } else if (event.data?.type === 'SPOTIFY_OAUTH_ERROR') {
        stopPopupPolling();
        popupRef.current = null;
        setIsConnecting(false);
        setErrorMessage(
          typeof event.data.error === 'string'
            ? event.data.error
            : 'Falha na autenticação OAuth com o Spotify.'
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPopupPolling();
    };
  }, [loadStatus, stopPopupPolling]);

  async function handleConnectSpotify() {
    setErrorMessage('');
    setStatusMessage('');
    setIsConnecting(true);

    // Open popup synchronously inside the user click gesture so browsers never block it during serverless cold starts
    const popup = window.open('about:blank', 'spotify_oauth', 'width=560,height=720');
    if (!popup) {
      setIsConnecting(false);
      setErrorMessage(
        'Pop-up bloqueado pelo navegador. Autorize pop-ups para este endereço e tente novamente.'
      );
      return;
    }

    try {
      const { url } = await adminFetchJson<{ url: string }>('/api/admin/spotify/auth-url');
      if (popup.closed) {
        setIsConnecting(false);
        return;
      }
      popup.location.href = url;

      popupRef.current = popup;
      stopPopupPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPopupPolling();
        popupRef.current = null;
        setIsConnecting(false);
        try {
          const fresh = await adminFetchJson<SpotifyConnectionStatus>('/api/admin/spotify/status');
          applyStatus(fresh);
          if (fresh.connected) {
            setStatusMessage('Conta Spotify conectada via OAuth 2.0.');
          }
        } catch {
          // Ignore transient status error on manual popup close
        }
      }, 500);
    } catch (err) {
      if (!popup.closed) {
        popup.close();
      }
      setIsConnecting(false);
      console.error('[spotify] Failed to start OAuth flow', {
        message: err instanceof Error ? err.message : String(err),
      });
      setErrorMessage(
        err instanceof Error ? err.message : 'Não foi possível iniciar o OAuth do Spotify.'
      );
    }
  }

  async function handleDisconnect() {
    setIsDisconnecting(true);
    setErrorMessage('');
    setStatusMessage('');
    try {
      await adminFetchJson('/api/admin/spotify/disconnect', { method: 'POST' });
      setConfirmDisconnect(false);
      await loadStatus();
      setStatusMessage(
        'Conta Spotify desconectada do servidor. Tokens removidos com segurança.'
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erro ao desconectar conta Spotify.');
    } finally {
      setIsDisconnecting(false);
    }
  }

  const mirrorPublicSnapshot = useCallback(
    async (snapshot: SpotifyAdminSnapshot, profileUrl?: string) => {
      try {
        const publicPayload = buildPublicSpotifyPayload(
          snapshot,
          profileUrl || status?.profileUrl || ''
        );
        await savePublicSpotifyListeningToFirestore(publicPayload);
      } catch {
        // Best-effort mirror to Firestore; never blocks server sync flow
      }
    },
    [status?.profileUrl]
  );

  async function handleSyncTaste() {
    setIsSyncingTaste(true);
    setErrorMessage('');
    setStatusMessage('');
    try {
      const res = await adminFetchJson<{ snapshot: SpotifyAdminSnapshot }>(
        '/api/admin/spotify/sync/taste',
        { method: 'POST' }
      );
      if (status) {
        applyStatus({ ...status, snapshot: res.snapshot });
      } else {
        await loadStatus();
      }
      void mirrorPublicSnapshot(res.snapshot);
      const shortArtists = res.snapshot.taste.short_term.artists.length;
      const shortTracks = res.snapshot.taste.short_term.tracks.length;
      setStatusMessage(
        `Your Music Taste sincronizado nos 3 períodos (${shortArtists} artistas e ${shortTracks} faixas nas últimas 4 semanas).`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Falha ao sincronizar Music Taste no Spotify.'
      );
    } finally {
      setIsSyncingTaste(false);
    }
  }

  async function handleSyncPlaylists() {
    setIsSyncingPlaylists(true);
    setErrorMessage('');
    setStatusMessage('');
    try {
      const res = await adminFetchJson<{ snapshot: SpotifyAdminSnapshot }>(
        '/api/admin/spotify/sync/playlists',
        { method: 'POST' }
      );
      if (status) {
        applyStatus({ ...status, snapshot: res.snapshot });
      } else {
        await loadStatus();
      }
      void mirrorPublicSnapshot(res.snapshot);
      setStatusMessage(
        `${res.snapshot.playlists.length} playlists carregadas da sua conta (${res.snapshot.visiblePlaylistIds.length} visíveis publicamente na aba LISTENING).`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Falha ao atualizar playlists do Spotify.'
      );
    } finally {
      setIsSyncingPlaylists(false);
    }
  }

  function togglePlaylistVisibility(playlistId: string) {
    setVisibleIds((prev) =>
      prev.includes(playlistId) ? prev.filter((id) => id !== playlistId) : [...prev, playlistId]
    );
  }

  async function handleSaveVisibility(overrideIds?: string[]) {
    const targetIds = overrideIds ?? visibleIds;
    setIsSavingVisibility(true);
    setErrorMessage('');
    setStatusMessage('');
    try {
      const res = await adminFetchJson<{ snapshot: SpotifyAdminSnapshot }>(
        '/api/admin/spotify/playlists/visibility',
        {
          method: 'POST',
          body: { visiblePlaylistIds: targetIds },
        }
      );
      if (status) {
        applyStatus({ ...status, snapshot: res.snapshot });
      } else {
        setVisibleIds(res.snapshot.visiblePlaylistIds);
      }
      void mirrorPublicSnapshot(res.snapshot);
      setStatusMessage(
        `Visibilidade atualizada: ${res.snapshot.visiblePlaylistIds.length} ${
          res.snapshot.visiblePlaylistIds.length === 1 ? 'playlist visível' : 'playlists visíveis'
        } na aba LISTENING.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Erro ao salvar visibilidade das playlists.'
      );
    } finally {
      setIsSavingVisibility(false);
    }
  }

  async function handleClearSnapshot() {
    setIsClearingSnapshot(true);
    setErrorMessage('');
    setStatusMessage('');
    try {
      const res = await adminFetchJson<{ snapshot: SpotifyAdminSnapshot }>(
        '/api/admin/spotify/snapshot',
        { method: 'DELETE' }
      );
      setConfirmClearSnapshot(false);
      if (status) {
        applyStatus({ ...status, snapshot: res.snapshot });
      } else {
        await loadStatus();
      }
      void mirrorPublicSnapshot(res.snapshot);
      setStatusMessage('Dados sincronizados do Spotify removidos da exibição pública.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erro ao limpar dados públicos.');
    } finally {
      setIsClearingSnapshot(false);
    }
  }

  async function handleCopyCallback() {
    try {
      await navigator.clipboard.writeText(callbackUrlDisplay);
      setCopiedCallback(true);
      window.setTimeout(() => setCopiedCallback(false), 2000);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  }

  const snapshot = status?.snapshot;
  const playlists = snapshot?.playlists ?? [];
  const savedVisibleIds = snapshot?.visiblePlaylistIds ?? [];

  const hasUnsavedVisibilityChanges = useMemo(() => {
    if (visibleIds.length !== savedVisibleIds.length) return true;
    const savedSet = new Set(savedVisibleIds);
    return visibleIds.some((id) => !savedSet.has(id));
  }, [visibleIds, savedVisibleIds]);

  const previewTaste = snapshot?.taste?.[previewRange] ?? { artists: [], tracks: [] };
  const hasAnyTaste =
    (snapshot?.taste.short_term.artists.length ?? 0) > 0 ||
    (snapshot?.taste.short_term.tracks.length ?? 0) > 0 ||
    (snapshot?.taste.medium_term.artists.length ?? 0) > 0 ||
    (snapshot?.taste.medium_term.tracks.length ?? 0) > 0 ||
    (snapshot?.taste.long_term.artists.length ?? 0) > 0 ||
    (snapshot?.taste.long_term.tracks.length ?? 0) > 0;

  return (
    <div className="space-y-8">
      {/* Feedback Banners */}
      {statusMessage && (
        <div
          role="status"
          className="border border-neutral-900 bg-neutral-50 px-4 py-3 text-xs text-black leading-relaxed"
        >
          {statusMessage}
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-start gap-2.5 leading-relaxed"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* 1. Connection & OAuth Status */}
      <section className="border border-neutral-200 p-6 md:p-7 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5">
              <p className="text-[11px] uppercase tracking-[0.14em] text-black font-medium">
                Conexão Spotify Web API (OAuth 2.0)
              </p>
              <span
                className={`inline-flex items-center px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] ${
                  status?.connected
                    ? 'bg-black text-white'
                    : 'bg-neutral-100 text-neutral-600'
                }`}
              >
                {isLoadingStatus
                  ? 'Verificando...'
                  : status?.connected
                  ? 'Conectado'
                  : 'Desconectado'}
              </span>
            </div>
            <p className="text-xs text-neutral-500 leading-relaxed max-w-2xl">
              As credenciais e tokens permanecem exclusivamente no servidor com renovação
              automática. Visitantes visualizam apenas o recorte público na aba{' '}
              <span className="text-black font-medium">LISTENING</span> e não podem alterar nenhum
              dado.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!status?.connected ? (
              <>
                <button
                  type="button"
                  onClick={() => void loadStatus()}
                  disabled={isLoadingStatus}
                  aria-label="Reverificar variáveis e estado da conexão Spotify"
                  title="Reverificar conexão"
                  className="p-2.5 border border-neutral-200 text-neutral-600 hover:border-black hover:text-black transition-colors cursor-pointer disabled:opacity-40"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingStatus ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => void handleConnectSpotify()}
                  disabled={isConnecting || isLoadingStatus || !status?.configured}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-black text-white text-xs uppercase tracking-[0.14em] hover:bg-neutral-800 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{isConnecting ? 'Aguardando Spotify...' : 'Conectar Spotify'}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleConnectSpotify()}
                  disabled={isConnecting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-neutral-300 text-[11px] uppercase tracking-[0.12em] text-neutral-800 hover:border-black hover:text-black transition-colors cursor-pointer disabled:opacity-40"
                >
                  <RefreshCw className={`w-3 h-3 ${isConnecting ? 'animate-spin' : ''}`} />
                  <span>Reconectar</span>
                </button>

                {confirmDisconnect ? (
                  <div className="inline-flex items-center gap-2 border border-neutral-900 px-3 py-1.5 bg-neutral-50">
                    <span className="text-[11px] text-neutral-700">Confirmar desconexão?</span>
                    <button
                      type="button"
                      onClick={() => void handleDisconnect()}
                      disabled={isDisconnecting}
                      className="text-[11px] uppercase tracking-[0.12em] text-red-700 font-medium hover:underline cursor-pointer"
                    >
                      {isDisconnecting ? 'Removendo...' : 'Desconectar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDisconnect(false)}
                      className="text-[11px] uppercase tracking-[0.12em] text-neutral-500 hover:text-black cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDisconnect(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-neutral-200 text-[11px] uppercase tracking-[0.12em] text-neutral-600 hover:border-red-600 hover:text-red-700 transition-colors cursor-pointer"
                  >
                    <Unlink className="w-3 h-3" />
                    <span>Desconectar</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Account & Scope Metadata */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-neutral-100 text-xs">
          <div className="space-y-1">
            <p className="text-[10px] uppercase tracking-[0.14em] text-neutral-400">Conta</p>
            {status?.connected ? (
              <div className="flex items-center gap-2 text-black">
                <span className="font-medium truncate">
                  {status.displayName || 'Conta conectada'}
                </span>
                {status.profileUrl && (
                  <a
                    href={status.profileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Abrir perfil Spotify"
                    className="text-neutral-400 hover:text-black"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            ) : (
              <p className="text-neutral-500">Nenhuma conta conectada</p>
            )}
          </div>

          <div className="space-y-1">
            <p className="text-[10px] uppercase tracking-[0.14em] text-neutral-400">
              Escopos mínimos
            </p>
            <p className="font-mono text-[11px] text-neutral-700 break-words">
              {(status?.grantedScopes.length
                ? status.grantedScopes
                : status?.requestedScopes || [
                    'user-top-read',
                    'playlist-read-private',
                    'playlist-read-collaborative',
                  ]
              ).join(' · ')}
            </p>
          </div>

          <div className="space-y-1">
            <p className="text-[10px] uppercase tracking-[0.14em] text-neutral-400">
              Credenciais no servidor
            </p>
            <p className="text-neutral-700">
              {status?.configured
                ? `SPOTIFY_CLIENT_ID e SECRET ativos${
                    status.hasRefreshToken ? ' · Refresh automático ativo' : ''
                  }`
                : status
                ? `CLIENT_ID: ${status.hasClientId ? 'OK' : 'Ausente'} · CLIENT_SECRET: ${
                    status.hasClientSecret ? 'OK' : 'Ausente'
                  }`
                : 'Consultando variáveis do servidor...'}
            </p>
          </div>
        </div>

        {/* Redirect URI & Setup Help */}
        <div className="pt-4 border-t border-neutral-100 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10px] uppercase tracking-[0.14em] text-neutral-400">
              Redirect URI para Spotify Developer Dashboard
            </p>
            <button
              type="button"
              onClick={() => void handleCopyCallback()}
              className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.12em] text-neutral-600 hover:text-black cursor-pointer"
            >
              {copiedCallback ? (
                <>
                  <Check className="w-3 h-3" />
                  <span>Copiado</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Copiar URI</span>
                </>
              )}
            </button>
          </div>
          <code className="block bg-neutral-50 border border-neutral-200 px-3 py-2 text-[11px] font-mono text-neutral-800 break-all">
            {callbackUrlDisplay}
          </code>
          {status?.redirectUri && status.redirectUri !== callbackUrlDisplay && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2">
              Atenção: o servidor está usando <code className="font-mono">{status.redirectUri}</code>{' '}
              (verifique a variável <code className="font-mono">APP_URL</code> na Vercel).
            </p>
          )}

          {!status?.configured && !isLoadingStatus && (
            <div className="bg-neutral-50 border border-neutral-200 p-4 text-xs text-neutral-600 space-y-1.5 leading-relaxed">
              <p className="text-black font-medium">Configuração necessária antes de conectar:</p>
              <p>
                1. No Spotify Developer Dashboard, cadastre a Redirect URI acima em{' '}
                <span className="font-medium text-black">Edit Settings → Redirect URIs</span> e
                mantenha sua conta em <span className="font-medium text-black">User Management</span>{' '}
                enquanto o app estiver em Development Mode.
              </p>
              <p>
                2. Nas variáveis de ambiente do servidor (Vercel{' '}
                <span className="font-medium text-black">Settings → Environment Variables</span>),
                confirme <code className="font-mono text-black">SPOTIFY_CLIENT_ID</code> e{' '}
                <code className="font-mono text-black">SPOTIFY_CLIENT_SECRET</code> no ambiente de
                produção e faça redeploy.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* 2. Sync Actions (Your Music Taste & My Playlists) */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="border border-neutral-200 p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-black">
              <Disc3 className="w-4 h-4 stroke-[1.5]" />
              <p className="text-[11px] uppercase tracking-[0.14em] font-medium">
                01 — Your Music Taste
              </p>
            </div>
            <p className="text-xs text-neutral-500 leading-relaxed">
              Sincroniza seus artistas e músicas mais ouvidos nos 3 períodos oficiais da API
              (4 semanas, 6 meses e histórico geral).
            </p>
            <p className="inline-flex items-center gap-1.5 text-[11px] text-neutral-400">
              <Clock className="w-3 h-3" />
              <span>Última sincronização: {formatSyncTimestamp(snapshot?.lastTasteSyncAt || '')}</span>
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleSyncTaste()}
            disabled={!status?.connected || isSyncingTaste}
            className="w-full py-2.5 bg-black text-white text-xs uppercase tracking-[0.14em] hover:bg-neutral-800 transition-colors cursor-pointer disabled:opacity-35 inline-flex items-center justify-center gap-2"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncingTaste ? 'animate-spin' : ''}`} />
            <span>
              {isSyncingTaste ? 'Sincronizando Music Taste...' : 'Sincronizar Artistas & Músicas'}
            </span>
          </button>
        </div>

        <div className="border border-neutral-200 p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-black">
              <ListMusic className="w-4 h-4 stroke-[1.5]" />
              <p className="text-[11px] uppercase tracking-[0.14em] font-medium">
                02 — My Playlists
              </p>
            </div>
            <p className="text-xs text-neutral-500 leading-relaxed">
              Atualiza a lista das suas playlists da conta Spotify preservando suas escolhas de
              quais ficam visíveis publicamente.
            </p>
            <p className="inline-flex items-center gap-1.5 text-[11px] text-neutral-400">
              <Clock className="w-3 h-3" />
              <span>
                Última atualização: {formatSyncTimestamp(snapshot?.lastPlaylistsSyncAt || '')}
              </span>
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleSyncPlaylists()}
            disabled={!status?.connected || isSyncingPlaylists}
            className="w-full py-2.5 border border-black text-black text-xs uppercase tracking-[0.14em] hover:bg-black hover:text-white transition-colors cursor-pointer disabled:opacity-35 inline-flex items-center justify-center gap-2"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncingPlaylists ? 'animate-spin' : ''}`} />
            <span>{isSyncingPlaylists ? 'Atualizando playlists...' : 'Atualizar Playlists'}</span>
          </button>
        </div>
      </section>

      {/* 3. Playlist Public Visibility Control */}
      <section className="border border-neutral-200 p-6 md:p-7 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-neutral-100">
          <div className="space-y-1">
            <p className="text-[11px] uppercase tracking-[0.14em] text-black font-medium">
              Controle público de playlists ({visibleIds.length} de {playlists.length} visíveis)
            </p>
            <p className="text-xs text-neutral-500">
              Apenas as playlists marcadas como visíveis serão exibidas na aba{' '}
              <span className="text-black">LISTENING</span>.
            </p>
          </div>

          {playlists.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setVisibleIds(playlists.filter((p) => p.isPublicOnSpotify).map((p) => p.id))
                }
                className="px-3 py-1.5 border border-neutral-200 text-[11px] uppercase tracking-[0.12em] text-neutral-600 hover:border-black hover:text-black cursor-pointer"
              >
                Apenas públicas
              </button>
              <button
                type="button"
                onClick={() => setVisibleIds([])}
                className="px-3 py-1.5 border border-neutral-200 text-[11px] uppercase tracking-[0.12em] text-neutral-600 hover:border-black hover:text-black cursor-pointer"
              >
                Ocultar todas
              </button>
              <button
                type="button"
                onClick={() => void handleSaveVisibility()}
                disabled={isSavingVisibility || !hasUnsavedVisibilityChanges}
                className="px-4 py-1.5 bg-black text-white text-[11px] uppercase tracking-[0.12em] hover:bg-neutral-800 transition-colors cursor-pointer disabled:opacity-35"
              >
                {isSavingVisibility ? 'Salvando...' : 'Salvar visibilidade'}
              </button>
            </div>
          )}
        </div>

        {playlists.length === 0 ? (
          <p className="text-xs text-neutral-500 py-6 text-center">
            Conecte sua conta Spotify e clique em <span className="text-black">Atualizar Playlists</span>{' '}
            para escolher quais playlists exibir publicamente.
          </p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {playlists.map((playlist) => {
              const isVisible = visibleIds.includes(playlist.id);
              return (
                <li
                  key={playlist.id}
                  className="py-3.5 flex items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-12 h-12 bg-neutral-100 overflow-hidden shrink-0">
                      {playlist.imageUrl ? (
                        <img
                          src={playlist.imageUrl}
                          alt={playlist.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-xs font-mono text-neutral-400">
                          {playlist.name.charAt(0).toUpperCase()}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-black truncate">{playlist.name}</p>
                        <a
                          href={playlist.spotifyUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Abrir playlist ${playlist.name} no Spotify`}
                          className="text-neutral-400 hover:text-black shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                      {playlist.description && (
                        <p className="text-xs text-neutral-500 truncate max-w-xl">
                          {playlist.description}
                        </p>
                      )}
                      <p className="text-[11px] font-mono text-neutral-400">
                        {playlist.trackCount} {playlist.trackCount === 1 ? 'faixa' : 'faixas'} ·{' '}
                        {playlist.isPublicOnSpotify ? 'Pública no Spotify' : 'Privada no Spotify'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => togglePlaylistVisibility(playlist.id)}
                    aria-pressed={isVisible}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 border text-[11px] uppercase tracking-[0.12em] transition-colors cursor-pointer shrink-0 ${
                      isVisible
                        ? 'bg-black text-white border-black'
                        : 'bg-white text-neutral-500 border-neutral-200 hover:border-black hover:text-black'
                    }`}
                  >
                    {isVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    <span>{isVisible ? 'Visível' : 'Oculta'}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 4. Synced Music Taste Preview */}
      {hasAnyTaste && (
        <section className="border border-neutral-200 p-6 md:p-7 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-neutral-100">
            <p className="text-[11px] uppercase tracking-[0.14em] text-black font-medium">
              Prévia sincronizada — Your Music Taste
            </p>
            <div className="flex items-center gap-4">
              {SPOTIFY_TIME_RANGES.map((range) => (
                <button
                  key={range.id}
                  type="button"
                  onClick={() => setPreviewRange(range.id)}
                  className={`text-[11px] pb-1 border-b transition-colors cursor-pointer ${
                    previewRange === range.id
                      ? 'text-black border-black font-medium'
                      : 'text-neutral-400 border-transparent hover:text-black'
                  }`}
                >
                  {range.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div className="space-y-3">
              <p className="text-[10px] uppercase tracking-[0.14em] text-neutral-400">
                Top Artistas ({previewTaste.artists.length})
              </p>
              <div className="grid grid-cols-3 gap-3">
                {previewTaste.artists.slice(0, 6).map((artist) => (
                  <div key={artist.id} className="space-y-1.5 min-w-0">
                    <div className="aspect-square bg-neutral-100 overflow-hidden">
                      {artist.imageUrl && (
                        <img
                          src={artist.imageUrl}
                          alt={artist.name}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <p className="text-[11px] text-black truncate">{artist.name}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <p className="text-[10px] uppercase tracking-[0.14em] text-neutral-400">
                Top Músicas ({previewTaste.tracks.length})
              </p>
              <ol className="divide-y divide-neutral-100">
                {previewTaste.tracks.slice(0, 6).map((track, idx) => (
                  <li key={track.id} className="py-2 flex items-center gap-3">
                    <span className="text-[10px] font-mono text-neutral-400 w-5 shrink-0">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-black truncate">{track.name}</p>
                      <p className="text-[11px] text-neutral-500 truncate">
                        {track.artists.join(', ')}
                      </p>
                    </div>
                    {track.durationMs > 0 && (
                      <span className="text-[10px] font-mono text-neutral-400 shrink-0">
                        {formatTrackDuration(track.durationMs)}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>
      )}

      {/* 5. Clear Public Cache Option */}
      {(hasAnyTaste || playlists.length > 0) && (
        <div className="flex items-center justify-between gap-4 pt-2 border-t border-neutral-100">
          <p className="text-xs text-neutral-400">
            Deseja remover temporariamente os dados sincronizados da seção pública Listening?
          </p>
          {confirmClearSnapshot ? (
            <div className="inline-flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleClearSnapshot()}
                disabled={isClearingSnapshot}
                className="text-[11px] uppercase tracking-[0.12em] text-red-700 font-medium hover:underline cursor-pointer"
              >
                {isClearingSnapshot ? 'Limpando...' : 'Confirmar limpeza'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearSnapshot(false)}
                className="text-[11px] uppercase tracking-[0.12em] text-neutral-500 hover:text-black cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClearSnapshot(true)}
              className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-neutral-500 hover:text-red-700 transition-colors cursor-pointer shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Limpar dados públicos</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
