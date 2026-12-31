import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FolderKanban,
  Info,
  Link2,
  Play,
  RefreshCw,
  Shuffle,
  Trash2,
  Unlink,
} from 'lucide-react';
import type {
  GalleryItem,
  GalleryVisibility,
  PinterestBoardImportError,
  PinterestBoardSummary,
  PinterestConnectionStatus,
  PinterestImportResult,
  SiteProfile,
} from '../../types/gallery';
import { BLUEPRINT_LIMITS } from '../../types/gallery';
import { adminFetchJson } from '../../lib/adminApi';
import {
  createGalleryItem,
  deleteGalleryItem,
  deleteGalleryItemsByIds,
  saveSiteProfile,
  updateGalleryItem,
} from '../../lib/galleryService';
import { filterNewPins, MAX_PINTEREST_PINS } from '../../lib/pinterestMapper';
import { formatEditorialDate, isSafeMediaOrLinkUrl } from '../../lib/feedOrder';
import { generateRandomShuffleSeed } from '../../lib/profileHelpers';

interface PinterestManagerProps {
  items: GalleryItem[];
  profile: SiteProfile;
  onChanged: () => Promise<void>;
}

function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}

export function PinterestManager({ items, profile, onChanged }: PinterestManagerProps) {
  const importedPins = useMemo(
    () => items.filter((item) => item.type === 'pinterest_pin'),
    [items]
  );

  const [status, setStatus] = useState<PinterestConnectionStatus | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(true);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const [boards, setBoards] = useState<PinterestBoardSummary[]>([]);
  const [isLoadingBoards, setIsLoadingBoards] = useState(false);
  const [selectedBoardIds, setSelectedBoardIds] = useState<string[]>([]);
  const [isSavingBoards, setIsSavingBoards] = useState(false);

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [importIssues, setImportIssues] = useState<string[]>([]);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [isDeletingAll, setIsDeletingAll] = useState(false);
  const [isUpdatingOrderMode, setIsUpdatingOrderMode] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const callbackUrlDisplay =
    typeof window !== 'undefined'
      ? `${window.location.origin}/auth/callback`
      : status?.redirectUri || '/auth/callback';

  const stopPopupPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadBoards = useCallback(async () => {
    setIsLoadingBoards(true);
    setErrorMessage('');
    try {
      const res = await adminFetchJson<{ boards: PinterestBoardSummary[] }>(
        '/api/admin/pinterest/boards'
      );
      setBoards(Array.isArray(res.boards) ? res.boards : []);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Não foi possível carregar os boards do Pinterest.'
      );
    } finally {
      setIsLoadingBoards(false);
    }
  }, []);

  const loadStatus = useCallback(
    async (alsoFetchBoards: boolean = true) => {
      setIsLoadingStatus(true);
      try {
        const nextStatus = await adminFetchJson<PinterestConnectionStatus>(
          '/api/admin/pinterest/status'
        );
        setStatus(nextStatus);
        setSelectedBoardIds(nextStatus.selectedBoardIds || []);
        if (nextStatus.connected && alsoFetchBoards) {
          void loadBoards();
        } else if (!nextStatus.connected) {
          setBoards([]);
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Falha ao consultar estado da integração Pinterest.'
        );
      } finally {
        setIsLoadingStatus(false);
      }
    },
    [loadBoards]
  );

  useEffect(() => {
    void loadStatus(true);
  }, [loadStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPopupPolling();
        popupRef.current = null;
        setIsConnecting(false);
        setErrorMessage('');
        setStatusMessage('Conta Pinterest conectada com sucesso via OAuth 2.0.');
        void loadStatus(true);
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPopupPolling();
        popupRef.current = null;
        setIsConnecting(false);
        setErrorMessage(
          typeof event.data.error === 'string'
            ? event.data.error
            : 'Falha na autenticação OAuth com o Pinterest.'
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPopupPolling();
    };
  }, [loadStatus, stopPopupPolling]);

  async function handleConnectPinterest() {
    setErrorMessage('');
    setStatusMessage('');
    setImportIssues([]);
    setIsConnecting(true);

    try {
      const { url } = await adminFetchJson<{ url: string }>('/api/admin/pinterest/auth-url');
      // Open Pinterest's official OAuth authorize URL directly in the popup (never a container route)
      const popup = window.open(url, 'pinterest_oauth', 'width=600,height=720');
      if (!popup) {
        setIsConnecting(false);
        setErrorMessage(
          'Pop-up bloqueado pelo navegador. Autorize pop-ups para este endereço e tente novamente.'
        );
        return;
      }

      popupRef.current = popup;
      stopPopupPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPopupPolling();
        popupRef.current = null;
        setIsConnecting(false);
        // Re-check status in case COOP severed window.opener
        try {
          const fresh = await adminFetchJson<PinterestConnectionStatus>(
            '/api/admin/pinterest/status'
          );
          setStatus(fresh);
          setSelectedBoardIds(fresh.selectedBoardIds || []);
          if (fresh.connected) {
            setStatusMessage('Conta Pinterest conectada via OAuth 2.0.');
            void loadBoards();
          }
        } catch {
          // Ignore transient status error on manual close
        }
      }, 500);
    } catch (err) {
      setIsConnecting(false);
      setErrorMessage(
        err instanceof Error ? err.message : 'Não foi possível iniciar o OAuth do Pinterest.'
      );
    }
  }

  async function handleDisconnect() {
    setIsDisconnecting(true);
    setErrorMessage('');
    setStatusMessage('');
    setImportIssues([]);
    try {
      await adminFetchJson('/api/admin/pinterest/disconnect', { method: 'POST' });
      setConfirmDisconnect(false);
      setBoards([]);
      setSelectedBoardIds([]);
      await loadStatus(false);
      setStatusMessage(
        'Conta Pinterest desconectada do servidor. Seus Pins já salvos na galeria foram preservados.'
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erro ao desconectar conta Pinterest.');
    } finally {
      setIsDisconnecting(false);
    }
  }

  function toggleBoardSelection(boardId: string) {
    setSelectedBoardIds((prev) =>
      prev.includes(boardId) ? prev.filter((id) => id !== boardId) : [...prev, boardId]
    );
  }

  async function handleSaveSelectedBoards() {
    setIsSavingBoards(true);
    setErrorMessage('');
    setStatusMessage('');
    try {
      const res = await adminFetchJson<{ selectedBoardIds: string[] }>(
        '/api/admin/pinterest/selected-boards',
        {
          method: 'POST',
          body: { boardIds: selectedBoardIds },
        }
      );
      setSelectedBoardIds(res.selectedBoardIds);
      setStatusMessage(
        `${res.selectedBoardIds.length} ${
          res.selectedBoardIds.length === 1 ? 'board selecionado' : 'boards selecionados'
        } para a galeria.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erro ao salvar seleção de boards.');
    } finally {
      setIsSavingBoards(false);
    }
  }

  async function runBoardSync(mode: 'initial' | 'sync') {
    if (selectedBoardIds.length === 0) {
      setErrorMessage('Selecione ao menos um board do Pinterest antes de importar ou sincronizar.');
      return;
    }

    setIsSyncing(true);
    setErrorMessage('');
    setStatusMessage('');
    setImportIssues([]);
    setSyncProgress(
      mode === 'initial'
        ? 'Consultando Pinterest API v5 com paginação (até 300 Pins)...'
        : 'Buscando novos Pins nos boards selecionados...'
    );

    try {
      const remainingCapacity = Math.max(0, MAX_PINTEREST_PINS - importedPins.length);
      if (remainingCapacity === 0) {
        setErrorMessage(
          `Limite de ${MAX_PINTEREST_PINS} Pins importados atingido. Remova itens antigos da galeria para importar novos.`
        );
        return;
      }

      const existingPinIds = importedPins.map((p) => p.pinterestPinId).filter(Boolean);

      const fetchResult = await adminFetchJson<PinterestImportResult>(
        '/api/admin/pinterest/import',
        {
          method: 'POST',
          body: {
            boardIds: selectedBoardIds,
            maxPins: MAX_PINTEREST_PINS,
            mode,
            existingPinIds,
          },
        }
      );

      const issues: string[] = [];
      for (const bErr of fetchResult.boardErrors ?? ([] as PinterestBoardImportError[])) {
        issues.push(`Board "${bErr.boardName}": ${bErr.error}`);
      }

      const existingPinIdSet = new Set(existingPinIds);
      const freshPins = filterNewPins(fetchResult.pins, existingPinIdSet, remainingCapacity);
      const duplicatesSkipped = Math.max(0, fetchResult.pins.length - freshPins.length);

      let savedCount = 0;
      for (const pin of freshPins) {
        setSyncProgress(`Salvando Pin ${savedCount + 1} de ${freshPins.length} na galeria...`);
        const docId = `pin_${pin.pinterestPinId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60)}`;
        try {
          const created = await createGalleryItem({
            id: docId,
            type: 'pinterest_pin',
            visibility: 'published',
            title: pin.title,
            caption: pin.description,
            imageUrl: pin.imageUrl,
            mediaType: pin.mediaType,
            videoUrl: pin.videoUrl,
            aspectRatio: pin.aspectRatio,
            pinterestPinId: pin.pinterestPinId,
            pinterestUrl: pin.pinterestUrl,
            sourceUrl: pin.sourceUrl,
            boardId: pin.boardId,
            boardName: pin.boardName,
            capturedAt: pin.capturedAt,
            sortOrder: 0,
            tags: pin.boardName ? [pin.boardName.slice(0, BLUEPRINT_LIMITS.tagMax)] : [],
          });

          // Best-effort semantic indexing for unified Smart Search
          const summary = [pin.title, pin.description, pin.boardName, 'pin pinterest']
            .filter(Boolean)
            .join(' — ');
          if (summary) {
            void adminFetchJson('/api/admin/ai/index-item', {
              method: 'POST',
              body: {
                id: created.id,
                visibility: 'published',
                textSummary: summary,
                imageUrl: '',
              },
            }).catch(() => {});
          }
          savedCount += 1;
        } catch (saveErr) {
          issues.push(
            `Pin #${pin.pinterestPinId}: ${
              saveErr instanceof Error ? saveErr.message : 'Falha ao salvar no banco de dados.'
            }`
          );
        }
      }

      if (issues.length > 0) {
        setImportIssues(issues);
      }

      // Persist sync timestamp & Pinterest username on site profile
      const connectedUsername = status?.username || profile.pinterestHandle;
      await saveSiteProfile({
        ...profile,
        pinterestHandle: profile.pinterestHandle || connectedUsername,
        lastPinterestSyncAt: fetchResult.syncedAt || new Date().toISOString(),
      });

      await Promise.all([onChanged(), loadStatus(false)]);

      if (savedCount === 0) {
        setStatusMessage(
          `Sincronização concluída (${fetchResult.boardsScanned} ${
            fetchResult.boardsScanned === 1 ? 'board' : 'boards'
          }, ${fetchResult.pagesFetched} ${
            fetchResult.pagesFetched === 1 ? 'página' : 'páginas'
          }). Nenhum Pin novo encontrado — ${duplicatesSkipped} já estavam na galeria.`
        );
      } else {
        setStatusMessage(
          `${savedCount} ${
            savedCount === 1 ? 'Pin novo importado' : 'Pins novos importados'
          } de ${fetchResult.boardsScanned} ${
            fetchResult.boardsScanned === 1 ? 'board' : 'boards'
          } (${fetchResult.pagesFetched} ${
            fetchResult.pagesFetched === 1 ? 'página' : 'páginas'
          })${duplicatesSkipped > 0 ? ` · ${duplicatesSkipped} duplicados ignorados` : ''}.`
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erro ao sincronizar Pins do Pinterest.');
    } finally {
      setIsSyncing(false);
      setSyncProgress('');
    }
  }

  async function handleToggleVisibility(item: GalleryItem) {
    const next: GalleryVisibility = item.visibility === 'published' ? 'draft' : 'published';
    await updateGalleryItem(item.id, { visibility: next });
    await onChanged();
  }

  async function handleNudgeOrder(item: GalleryItem, delta: number) {
    const nextOrder = Math.max(0, (item.sortOrder || 0) + delta);
    await updateGalleryItem(item.id, { sortOrder: nextOrder });
    await onChanged();
  }

  async function handleRemoveFromGallery(item: GalleryItem) {
    // Deletes strictly from Firestore gallery_items; never alters the user's Pinterest account
    await deleteGalleryItem(item.id);
    void adminFetchJson(`/api/admin/ai/index-item/${encodeURIComponent(item.id)}`, {
      method: 'DELETE',
    }).catch(() => {});
    setConfirmingDeleteId(null);
    setStatusMessage('Pin removido apenas da galeria. Sua conta Pinterest não foi alterada.');
    await onChanged();
  }

  async function handleDeleteAllPins() {
    if (importedPins.length === 0) return;
    setIsDeletingAll(true);
    setErrorMessage('');
    setStatusMessage('');
    try {
      const pinIds = importedPins.map((pin) => pin.id);
      const removedCount = await deleteGalleryItemsByIds(pinIds);
      void adminFetchJson('/api/admin/ai/remove-items', {
        method: 'POST',
        body: { ids: pinIds },
      }).catch(() => {});
      setConfirmDeleteAll(false);
      setConfirmingDeleteId(null);
      setStatusMessage(
        `${removedCount} ${
          removedCount === 1 ? 'Pin removido' : 'Pins removidos'
        } da galeria. Suas fotografias próprias e sua conta Pinterest foram preservadas.`
      );
      await onChanged();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Erro ao remover todos os Pins da galeria.'
      );
    } finally {
      setIsDeletingAll(false);
    }
  }

  async function handleRandomizePins() {
    setIsUpdatingOrderMode(true);
    setErrorMessage('');
    setStatusMessage('');
    try {
      const nextSeed = generateRandomShuffleSeed(profile.pinShuffleSeed);
      await saveSiteProfile({
        ...profile,
        pinOrderMode: 'random',
        pinShuffleSeed: nextSeed,
      });
      await onChanged();
      setStatusMessage(
        'Ordem aleatória ativada! Os Pins exibidos na galeria pública foram embaralhados.'
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Erro ao aleatorizar os Pins da galeria.'
      );
    } finally {
      setIsUpdatingOrderMode(false);
    }
  }

  async function handleChronologicalPins() {
    setIsUpdatingOrderMode(true);
    setErrorMessage('');
    setStatusMessage('');
    try {
      await saveSiteProfile({
        ...profile,
        pinOrderMode: 'chronological',
      });
      await onChanged();
      setStatusMessage('Os Pins voltaram a ser exibidos em ordem cronológica por data.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Erro ao restaurar ordem por data.'
      );
    } finally {
      setIsUpdatingOrderMode(false);
    }
  }

  async function handleCopyCallback() {
    try {
      await navigator.clipboard.writeText(callbackUrlDisplay);
      setCopiedCallback(true);
      window.setTimeout(() => setCopiedCallback(false), 2000);
    } catch {
      // Clipboard blocked in some iframe contexts
    }
  }

  return (
    <div className="space-y-10">
      {/* 1. Official Pinterest API v5 OAuth 2.0 Connection Card */}
      <section className="border border-neutral-200 p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-[11px] uppercase tracking-[0.14em] text-neutral-500">
              Integração Oficial · Pinterest API v5 (OAuth 2.0)
            </p>
            <h2 className="text-lg font-medium tracking-tight text-black">
              Conexão com conta Pinterest
            </h2>
          </div>

          <div className="flex items-center gap-2.5">
            {status?.connected ? (
              <>
                <span className="text-xs text-neutral-700 px-2.5 py-1 border border-neutral-200 bg-neutral-50">
                  Conectado{status.username ? ` · @${status.username}` : ''}
                </span>
                {confirmDisconnect ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleDisconnect}
                      disabled={isDisconnecting}
                      className="px-3 py-1.5 bg-red-700 text-white text-[11px] uppercase tracking-[0.12em] cursor-pointer disabled:opacity-40"
                    >
                      {isDisconnecting ? 'Desconectando...' : 'Confirmar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDisconnect(false)}
                      className="px-2.5 py-1.5 text-[11px] uppercase tracking-[0.12em] text-neutral-500 hover:text-black cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDisconnect(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 border border-neutral-300 text-xs uppercase tracking-[0.12em] text-neutral-700 hover:border-black hover:text-black transition-colors cursor-pointer"
                  >
                    <Unlink className="w-3.5 h-3.5 stroke-[1.5]" />
                    <span>Desconectar</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void loadStatus(true)}
                  disabled={isLoadingStatus}
                  aria-label="Reverificar variáveis e estado da conexão"
                  title="Reverificar conexão"
                  className="p-2.5 border border-neutral-200 text-neutral-600 hover:border-black hover:text-black transition-colors cursor-pointer disabled:opacity-40"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingStatus ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={handleConnectPinterest}
                  disabled={isConnecting || isLoadingStatus || !status?.configured}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-black text-white text-xs uppercase tracking-[0.14em] hover:bg-neutral-800 disabled:opacity-35 transition-colors cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5 stroke-[1.5]" />
                  <span>{isConnecting ? 'Aguardando autorização...' : 'Conectar Pinterest'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Server Environment Readiness & Security Details */}
        <div className="bg-neutral-50 border border-neutral-200 p-4 space-y-3 text-xs text-neutral-600 leading-relaxed">
          <div className="flex items-start gap-2.5">
            <Info className="w-4 h-4 text-neutral-500 shrink-0 mt-0.5 stroke-[1.5]" />
            <div className="space-y-1.5">
              <p>
                <strong className="text-black font-medium">Permissões somente leitura:</strong>{' '}
                <code className="font-mono text-[11px] text-neutral-800">
                  {(status?.requestedScopes || ['boards:read', 'pins:read']).join(', ')}
                </code>
                . Credenciais e tokens OAuth (com renovação automática) permanecem criptografados
                exclusivamente no servidor. Remover um Pin da galeria nunca exclui nada no seu
                Pinterest.
              </p>
              {status && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 pt-1 text-[11px] text-neutral-600">
                  <span>
                    CLIENT_ID:{' '}
                    <strong className="text-black">
                      {status.hasClientId ? 'Carregado' : 'Ausente'}
                    </strong>
                  </span>
                  <span>
                    CLIENT_SECRET:{' '}
                    <strong className="text-black">
                      {status.hasClientSecret ? 'Carregado' : 'Ausente'}
                    </strong>
                  </span>
                  <span>
                    API Base:{' '}
                    <strong className="font-mono text-black">{status.apiBase}</strong>
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="pt-2 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="min-w-0 flex items-center gap-2">
              <span className="uppercase tracking-[0.12em] text-neutral-500 shrink-0">
                Redirect URI:
              </span>
              <code className="font-mono text-black truncate">{callbackUrlDisplay}</code>
            </div>
            <button
              type="button"
              onClick={handleCopyCallback}
              className="inline-flex items-center gap-1 text-neutral-700 hover:text-black cursor-pointer shrink-0"
            >
              {copiedCallback ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Copiado</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copiar URI</span>
                </>
              )}
            </button>
          </div>
        </div>

        {!isLoadingStatus && status && !status.configured && (
          <div
            role="alert"
            className="text-xs text-neutral-800 bg-neutral-100 border border-neutral-300 p-4 leading-relaxed space-y-1.5"
          >
            <p>
              O servidor ainda não detectou{' '}
              {!status.hasClientId && (
                <code className="font-mono font-medium">PINTEREST_CLIENT_ID</code>
              )}
              {!status.hasClientId && !status.hasClientSecret && ' nem '}
              {!status.hasClientSecret && (
                <code className="font-mono font-medium">PINTEREST_CLIENT_SECRET</code>
              )}{' '}
              nas variáveis de ambiente em execução.
            </p>
            <p className="text-neutral-600">
              Na Vercel, cadastre essas chaves em{' '}
              <strong>Project Settings → Environment Variables</strong> marcando o ambiente{' '}
              <strong>Production</strong> (sem espaços extras no nome) e execute um{' '}
              <strong>Redeploy</strong>. Confirme também que a Redirect URI acima está cadastrada
              no app do Pinterest Developers.
            </p>
          </div>
        )}

        {status?.connected && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[11px] text-neutral-500 pt-1">
            {status.grantedScopes.length > 0 && (
              <span>
                Escopos concedidos:{' '}
                <strong className="font-mono text-neutral-700">
                  {status.grantedScopes.join(', ')}
                </strong>
              </span>
            )}
            <span>
              Renovação automática:{' '}
              <strong className="text-neutral-700">
                {status.hasRefreshToken ? 'Ativa' : 'Requer reconexão ao expirar'}
              </strong>
            </span>
            {profile.lastPinterestSyncAt && (
              <span>
                Última sincronização:{' '}
                <strong className="text-neutral-700">
                  {formatEditorialDate(profile.lastPinterestSyncAt)}
                </strong>
              </span>
            )}
          </div>
        )}
      </section>

      {/* Alerts & Partial Import Issues */}
      {errorMessage && (
        <p role="alert" className="text-xs text-red-700 bg-red-50 px-4 py-3 border border-red-200">
          {errorMessage}
        </p>
      )}
      {statusMessage && (
        <p className="text-xs text-neutral-800 bg-neutral-100 px-4 py-3 border border-neutral-200">
          {statusMessage}
        </p>
      )}
      {importIssues.length > 0 && (
        <div
          role="alert"
          className="border border-amber-300 bg-amber-50/70 p-4 space-y-2 text-xs text-amber-950"
        >
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0 stroke-[1.5]" />
            <span>Ocorrências durante a importação ({importIssues.length})</span>
          </div>
          <ul className="list-disc pl-5 space-y-1">
            {importIssues.map((issue, idx) => (
              <li key={idx}>{issue}</li>
            ))}
          </ul>
        </div>
      )}

      {/* 2. Board Selection & Sync Controls */}
      {status?.connected && (
        <section className="border border-neutral-200 p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <FolderKanban className="w-4 h-4 stroke-[1.5]" />
              <div>
                <h3 className="text-sm uppercase tracking-[0.14em] font-medium text-black">
                  Boards do Pinterest ({boards.length})
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Escolha quais boards alimentarão o feed principal unificado.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void loadBoards()}
              disabled={isLoadingBoards}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-neutral-300 text-[11px] uppercase tracking-[0.12em] text-black hover:border-black transition-colors cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBoards ? 'animate-spin' : ''}`} />
              <span>{isLoadingBoards ? 'Carregando...' : 'Atualizar boards'}</span>
            </button>
          </div>

          {isLoadingBoards && boards.length === 0 ? (
            <p className="text-xs text-neutral-500 py-8 text-center">
              Carregando boards da sua conta Pinterest...
            </p>
          ) : boards.length === 0 ? (
            <p className="text-xs text-neutral-500 py-8 text-center border border-neutral-100">
              Nenhum board retornado pela API. Verifique se sua conta possui boards ou se o app está
              apontando para o ambiente correto (Produção vs Sandbox).
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {boards.map((board) => {
                const isSelected = selectedBoardIds.includes(board.id);
                const coverUrl = isSafeMediaOrLinkUrl(board.coverImageUrl)
                  ? board.coverImageUrl
                  : '';
                return (
                  <label
                    key={board.id}
                    className={`flex items-center gap-3.5 p-3 border transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-black bg-neutral-50'
                        : 'border-neutral-200 hover:border-neutral-400 bg-white'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleBoardSelection(board.id)}
                      className="w-4 h-4 accent-black shrink-0 cursor-pointer"
                    />
                    <div className="w-11 h-11 bg-neutral-100 overflow-hidden shrink-0">
                      {coverUrl ? (
                        <img
                          src={coverUrl}
                          alt={board.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-neutral-200" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-black truncate">{board.name}</p>
                      <p className="text-[11px] text-neutral-500 tabular-nums">
                        {board.pinCount} {board.pinCount === 1 ? 'Pin' : 'Pins'}
                        {board.privacy && board.privacy !== 'PUBLIC'
                          ? ` · ${board.privacy.toLowerCase()}`
                          : ''}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          {/* Action bar for saving selection, initial import (up to 300), and manual sync */}
          <div className="pt-4 border-t border-neutral-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void handleSaveSelectedBoards()}
                disabled={isSavingBoards || isSyncing}
                className="px-4 py-2.5 border border-neutral-300 text-xs uppercase tracking-[0.12em] text-black hover:border-black transition-colors cursor-pointer disabled:opacity-40"
              >
                {isSavingBoards ? 'Salvando...' : 'Salvar seleção'}
              </button>

              <button
                type="button"
                onClick={() => void runBoardSync('initial')}
                disabled={isSyncing || selectedBoardIds.length === 0}
                className="px-5 py-2.5 bg-black text-white text-xs uppercase tracking-[0.14em] hover:bg-neutral-800 disabled:opacity-35 transition-colors cursor-pointer"
              >
                {isSyncing ? 'Processando...' : `Importar até ${MAX_PINTEREST_PINS} Pins`}
              </button>

              <button
                type="button"
                onClick={() => void runBoardSync('sync')}
                disabled={isSyncing || selectedBoardIds.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 border border-black text-xs uppercase tracking-[0.12em] text-black hover:bg-neutral-100 disabled:opacity-35 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>Sincronizar novos Pins</span>
              </button>
            </div>

            <span className="text-xs text-neutral-500 tabular-nums">
              {selectedBoardIds.length} selecionados · {importedPins.length}/{MAX_PINTEREST_PINS}{' '}
              Pins na galeria
            </span>
          </div>

          {syncProgress && <p className="text-xs text-neutral-600">{syncProgress}</p>}
        </section>
      )}

      {/* 3. Imported Pinterest Pins in Gallery */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="text-sm uppercase tracking-[0.14em] text-black font-medium">
              Pins importados na galeria ({importedPins.length} / {MAX_PINTEREST_PINS})
            </h3>
            <p className="text-xs text-neutral-500 mt-1">
              Exibição atual no site:{' '}
              <strong className="text-black font-medium">
                {profile.pinOrderMode === 'random' ? 'Aleatória (embaralhada)' : 'Por data (cronológica)'}
              </strong>
              . Remover Pins aqui afeta apenas o site.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRandomizePins()}
              disabled={isUpdatingOrderMode || isDeletingAll}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black text-white text-[11px] uppercase tracking-[0.12em] hover:bg-neutral-800 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5 stroke-[1.5]" />
              <span>
                {isUpdatingOrderMode
                  ? 'Atualizando...'
                  : profile.pinOrderMode === 'random'
                  ? 'Aleatorizar novamente'
                  : 'Aleatorizar Pins'}
              </span>
            </button>

            {profile.pinOrderMode === 'random' && (
              <button
                type="button"
                onClick={() => void handleChronologicalPins()}
                disabled={isUpdatingOrderMode || isDeletingAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-neutral-300 text-[11px] uppercase tracking-[0.12em] text-neutral-700 hover:border-black hover:text-black disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5 stroke-[1.5]" />
                <span>Ordenar por data</span>
              </button>
            )}

            {importedPins.length > 0 && !confirmDeleteAll && (
              <button
                type="button"
                onClick={() => setConfirmDeleteAll(true)}
                disabled={isDeletingAll || isSyncing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-red-300 text-[11px] uppercase tracking-[0.12em] text-red-700 hover:bg-red-700 hover:text-white hover:border-red-700 disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 stroke-[1.5]" />
                <span>Deletar todos os Pins</span>
              </button>
            )}
          </div>
        </div>

        {confirmDeleteAll && importedPins.length > 0 && (
          <div
            role="alert"
            className="border border-red-300 bg-red-50/70 p-4 flex flex-wrap items-center justify-between gap-4"
          >
            <p className="text-xs text-red-950 leading-relaxed">
              Remover todos os <strong>{importedPins.length}</strong> Pins da página? Suas
              fotografias pessoais e sua conta Pinterest não serão alteradas.
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleDeleteAllPins()}
                disabled={isDeletingAll}
                className="px-4 py-2 bg-red-700 text-white text-[11px] uppercase tracking-[0.12em] hover:bg-red-800 disabled:opacity-50 cursor-pointer"
              >
                {isDeletingAll ? 'Removendo...' : `Confirmar exclusão (${importedPins.length})`}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteAll(false)}
                disabled={isDeletingAll}
                className="px-3 py-2 text-[11px] uppercase tracking-[0.12em] text-neutral-700 hover:text-black cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}

        {importedPins.length === 0 ? (
          <p className="text-sm text-neutral-500 py-10 border border-neutral-100 text-center">
            Nenhum Pin importado do Pinterest ainda. Conecte sua conta, escolha os boards desejados
            e clique em importar.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {importedPins.map((pin) => {
              const safeImg = isSafeMediaOrLinkUrl(pin.imageUrl) ? pin.imageUrl : '';
              const safePinUrl = isSafeMediaOrLinkUrl(pin.pinterestUrl) ? pin.pinterestUrl : '';
              return (
                <div key={pin.id} className="border border-neutral-200 bg-white flex flex-col">
                  <div className="relative aspect-[4/5] bg-neutral-100 overflow-hidden">
                    {safeImg ? (
                      <img
                        src={safeImg}
                        alt={pin.title || pin.boardName || 'Pin do Pinterest'}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-neutral-950 text-white flex items-center justify-center text-xs p-4 text-center">
                        {pin.title || pin.boardName || 'Pinterest Pin'}
                      </div>
                    )}
                    {pin.mediaType === 'video' && (
                      <span
                        aria-hidden="true"
                        className="absolute top-2.5 right-2.5 w-6 h-6 bg-black/65 text-white flex items-center justify-center"
                      >
                        <Play className="w-3 h-3 fill-white stroke-none ml-0.5" />
                      </span>
                    )}
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-medium text-black truncate">
                          {pin.title || pin.boardName || `Pin #${pin.pinterestPinId}`}
                        </p>
                        <span className="text-[11px] text-neutral-500 whitespace-nowrap">
                          {pin.visibility === 'published' ? 'Publicado' : 'Oculto'}
                        </span>
                      </div>
                      {pin.caption && (
                        <p className="text-xs text-neutral-600 line-clamp-2">{pin.caption}</p>
                      )}
                      <p className="text-[11px] text-neutral-400 tabular-nums truncate">
                        {[
                          pin.boardName,
                          formatEditorialDate(pin.capturedAt),
                          pin.sortOrder > 0 ? `Ordem ${pin.sortOrder}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>

                    <div className="flex items-center justify-between pt-3 border-t border-neutral-100">
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => void handleNudgeOrder(pin, 1)}
                          aria-label={`Aumentar prioridade do Pin ${pin.title || pin.pinterestPinId}`}
                          title="Fixar / aumentar ordem"
                          className="p-2 text-neutral-600 hover:text-black cursor-pointer"
                        >
                          <ArrowUp className="w-4 h-4 stroke-[1.5]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleNudgeOrder(pin, -1)}
                          aria-label={`Reduzir prioridade do Pin ${pin.title || pin.pinterestPinId}`}
                          title="Reduzir ordem"
                          className="p-2 text-neutral-600 hover:text-black cursor-pointer"
                        >
                          <ArrowDown className="w-4 h-4 stroke-[1.5]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleVisibility(pin)}
                          aria-label={
                            pin.visibility === 'published'
                              ? `Ocultar Pin ${pin.title || pin.pinterestPinId}`
                              : `Publicar Pin ${pin.title || pin.pinterestPinId}`
                          }
                          title={pin.visibility === 'published' ? 'Ocultar' : 'Publicar'}
                          className="p-2 text-neutral-600 hover:text-black cursor-pointer"
                        >
                          {pin.visibility === 'published' ? (
                            <Eye className="w-4 h-4 stroke-[1.5]" />
                          ) : (
                            <EyeOff className="w-4 h-4 stroke-[1.5]" />
                          )}
                        </button>
                        {safePinUrl && (
                          <a
                            href={safePinUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Abrir Pin original no Pinterest"
                            title="Abrir no Pinterest"
                            className="p-2 text-neutral-600 hover:text-black"
                          >
                            <ExternalLink className="w-4 h-4 stroke-[1.5]" />
                          </a>
                        )}
                      </div>

                      {confirmingDeleteId === pin.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleRemoveFromGallery(pin)}
                            className="px-2 py-1 text-[10px] uppercase tracking-[0.1em] bg-red-700 text-white cursor-pointer"
                          >
                            Remover
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingDeleteId(null)}
                            className="px-2 py-1 text-[10px] uppercase tracking-[0.1em] text-neutral-500 hover:text-black cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmingDeleteId(pin.id)}
                          aria-label={`Remover Pin ${pin.title || pin.pinterestPinId} da galeria`}
                          title="Remover apenas da galeria"
                          className="p-2 text-neutral-600 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4 stroke-[1.5]" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
