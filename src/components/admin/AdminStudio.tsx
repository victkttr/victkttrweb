import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  AlertCircle,
  Bookmark,
  Camera,
  Disc3,
  ExternalLink,
  Lock,
  LogOut,
  RefreshCw,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { auth, googleProvider } from '../../lib/firebase';
import { adminFetchJson } from '../../lib/adminApi';
import {
  fetchAllGalleryItemsForAdmin,
  fetchSiteProfile,
} from '../../lib/galleryService';
import { type AdminSection, parseAppRoute } from '../../lib/profileHelpers';
import {
  DEFAULT_SITE_PROFILE,
  type GalleryItem,
  type PinterestConnectionStatus,
  type SiteProfile,
} from '../../types/gallery';
import type { SpotifyConnectionStatus } from '../../types/spotify';
import { VictkttrEmblem } from '../VictkttrEmblem';
import { PhotoManager } from './PhotoManager';
import { PinterestManager } from './PinterestManager';
import { SpotifyManager } from './SpotifyManager';
import { CurationStudio } from './CurationStudio';
import { ProfileSettings } from './ProfileSettings';

interface AdminStudioProps {
  initialSection?: AdminSection;
}

const SECTION_META: Array<{
  id: AdminSection;
  label: string;
  shortLabel: string;
  path: string;
  description: string;
  icon: typeof Camera;
}> = [
  {
    id: 'photos',
    label: 'Fotografias & Feed',
    shortLabel: 'Fotografias',
    path: '/admin/photos',
    description: 'Envie fotos, edite legendas, publique ou ordene o feed.',
    icon: Camera,
  },
  {
    id: 'pinterest',
    label: 'Pinterest',
    shortLabel: 'Pinterest',
    path: '/admin/pinterest',
    description: 'Conecte via OAuth 2.0, escolha boards e importe até 300 Pins.',
    icon: Bookmark,
  },
  {
    id: 'spotify',
    label: 'Spotify · Listening',
    shortLabel: 'Spotify',
    path: '/admin/spotify',
    description: 'Conecte sua conta, sincronize Your Music Taste e controle playlists públicas.',
    icon: Disc3,
  },
  {
    id: 'profile',
    label: 'Personalização do perfil',
    shortLabel: 'Perfil',
    path: '/admin/profile',
    description: 'Edite avatar, nome, username, bio, links externos e visualização.',
    icon: Sliders,
  },
  {
    id: 'curation',
    label: 'Curadoria IA',
    shortLabel: 'Curadoria IA',
    path: '/admin/curation',
    description: 'Busca semântica, análise editorial e referências.',
    icon: Sparkles,
  },
];

export function AdminStudio({ initialSection = 'photos' }: AdminStudioProps) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [serverVerified, setServerVerified] = useState(false);
  const [isVerifyingSession, setIsVerifyingSession] = useState(false);
  const [indexedCount, setIndexedCount] = useState(0);
  const [authError, setAuthError] = useState('');
  const [dataError, setDataError] = useState('');
  const [isSigningIn, setIsSigningIn] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminSection>(initialSection);
  const [profile, setProfile] = useState<SiteProfile>(DEFAULT_SITE_PROFILE);
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [pinterestSummary, setPinterestSummary] = useState<PinterestConnectionStatus | null>(null);
  const [spotifySummary, setSpotifySummary] = useState<SpotifyConnectionStatus | null>(null);
  const [isLoadingData, setIsLoadingData] = useState(false);

  useEffect(() => {
    setActiveTab(initialSection);
  }, [initialSection]);

  useEffect(() => {
    const handlePopState = () => {
      const parsed = parseAppRoute(window.location.pathname, window.location.hash);
      if (parsed.isAdmin) {
        setActiveTab(parsed.section);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigateSection = useCallback((section: AdminSection) => {
    setActiveTab(section);
    const target = SECTION_META.find((s) => s.id === section)?.path || '/admin';
    if (typeof window !== 'undefined' && window.location.pathname !== target) {
      window.history.pushState({ section }, '', target);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    setIsLoadingData(true);
    setDataError('');
    try {
      const [profileResult, itemsResult, pinterestResult, spotifyResult] =
        await Promise.allSettled([
          fetchSiteProfile(),
          fetchAllGalleryItemsForAdmin(),
          adminFetchJson<PinterestConnectionStatus>('/api/admin/pinterest/status'),
          adminFetchJson<SpotifyConnectionStatus>('/api/admin/spotify/status'),
        ]);

      const failures: string[] = [];

      if (profileResult.status === 'fulfilled') {
        setProfile(profileResult.value);
      } else {
        failures.push('perfil');
      }

      if (itemsResult.status === 'fulfilled') {
        setItems(itemsResult.value);
      } else {
        failures.push('itens da galeria');
      }

      if (pinterestResult.status === 'fulfilled') {
        setPinterestSummary(pinterestResult.value);
      }

      if (spotifyResult.status === 'fulfilled') {
        setSpotifySummary(spotifyResult.value);
      }

      if (failures.length > 0) {
        setDataError(
          `Não foi possível carregar ${failures.join(' e ')} do Firestore. Clique em Atualizar para tentar novamente.`
        );
      }
    } finally {
      setIsLoadingData(false);
    }
  }, []);

  const verifyAndLoad = useCallback(
    async (user: User | null) => {
      if (!user) {
        setServerVerified(false);
        setIsVerifyingSession(false);
        setItems([]);
        setPinterestSummary(null);
        setSpotifySummary(null);
        setDataError('');
        return;
      }

      setIsVerifyingSession(true);
      setAuthError('');
      try {
        const session = await adminFetchJson<{
          authenticated: boolean;
          indexedEmbeddingsCount: number;
        }>('/api/admin/session');
        if (!session.authenticated) {
          setServerVerified(false);
          setAuthError('Conta sem autorização administrativa.');
          return;
        }

        setServerVerified(true);
        setIndexedCount(session.indexedEmbeddingsCount || 0);
      } catch (err) {
        setServerVerified(false);
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Acesso restrito exclusivamente ao proprietário de victkttr.'
        );
        return;
      } finally {
        setIsVerifyingSession(false);
      }

      // Load Firestore + Pinterest status independently so data errors never log the admin out
      await loadWorkspaceData();
    },
    [loadWorkspaceData]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      void verifyAndLoad(user);
    });
    return unsubscribe;
  }, [verifyAndLoad]);

  async function handleSignIn() {
    setIsSigningIn(true);
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Autenticação cancelada.';
      if (message.includes('popup-blocked')) {
        setAuthError(
          'O navegador bloqueou o pop-up do Google. Autorize pop-ups para este endereço ou abra a URL direta em uma nova aba.'
        );
      } else if (message.includes('popup-closed-by-user')) {
        setAuthError('Login cancelado antes de concluir a autenticação.');
      } else {
        setAuthError(message);
      }
    } finally {
      setIsSigningIn(false);
    }
  }

  async function handleSignOut() {
    await signOut(auth);
    setServerVerified(false);
    setPinterestSummary(null);
    setSpotifySummary(null);
  }

  async function refreshAll() {
    if (!firebaseUser) return;
    await loadWorkspaceData();
  }

  const photoCount = items.filter((i) => i.type === 'photo').length;
  const pinCount = items.filter((i) => i.type === 'pinterest_pin').length;
  const draftCount = items.filter((i) => i.visibility === 'draft').length;
  const activeSectionMeta =
    SECTION_META.find((section) => section.id === activeTab) || SECTION_META[0];

  // Strictly protected private login screen when unauthenticated or unauthorized
  if (!authReady || (firebaseUser && isVerifyingSession && !serverVerified)) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <p className="text-xs uppercase tracking-[0.16em] text-neutral-400">
          Verificando sessão administrativa...
        </p>
      </div>
    );
  }

  if (!firebaseUser || !serverVerified) {
    return (
      <div className="min-h-screen bg-[#080808] text-white flex items-center justify-center p-6">
        <div className="w-full max-w-md border border-white/15 bg-black p-8 md:p-10 space-y-8">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <VictkttrEmblem size={30} className="h-7 w-auto" />
              <span className="text-xs uppercase tracking-[0.18em] font-medium">
                victkttr · administração
              </span>
            </div>
            <a
              href="/"
              className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.12em] text-neutral-400 hover:text-white transition-colors"
            >
              <span>Galeria</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 text-neutral-400 text-xs">
              <Lock className="w-3.5 h-3.5" />
              <span>Área privada restrita ao proprietário</span>
            </div>
            <h1 className="text-2xl font-medium tracking-tight text-white">
              Acesso administrativo
            </h1>
            <p className="text-sm text-neutral-400 leading-relaxed">
              Autentique-se com a conta Google autorizada para personalizar seu perfil, gerenciar
              fotografias e conectar sua conta Pinterest.
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="text-xs text-red-300 bg-red-950/40 border border-red-900/60 p-3.5 leading-relaxed"
            >
              {authError}
            </div>
          )}

          <div className="space-y-3">
            <button
              type="button"
              onClick={handleSignIn}
              disabled={isSigningIn}
              className="w-full py-3 bg-white text-black text-xs uppercase tracking-[0.14em] font-medium hover:bg-neutral-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              {isSigningIn ? 'Autenticando...' : 'Entrar com Google'}
            </button>

            {firebaseUser && !serverVerified && (
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full py-2.5 border border-white/20 text-neutral-300 text-xs uppercase tracking-[0.14em] hover:text-white transition-colors cursor-pointer"
              >
                Trocar conta ({firebaseUser.email})
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white text-black">
      {/* Desktop Pure Black VSCO-faithful Admin Sidebar */}
      <aside
        aria-label="Navegação administrativa"
        className="hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 lg:w-[244px] bg-black text-white z-30 select-none"
      >
        <div className="px-6 pt-7 pb-8 border-b border-white/10">
          <div className="flex items-center gap-3">
            <VictkttrEmblem size={30} className="h-7 w-auto" />
            <div className="min-w-0">
              <p className="text-[12px] font-medium tracking-[0.16em] uppercase truncate">
                {profile.handle || 'victkttr'}
              </p>
              <p className="text-[10px] uppercase tracking-[0.14em] text-neutral-400 mt-0.5">
                Administração
              </p>
            </div>
          </div>
        </div>

        <nav className="flex-1 px-4 py-6 space-y-1.5" aria-label="Seções administrativas">
          {SECTION_META.map((section) => {
            const Icon = section.icon;
            const isActive = activeTab === section.id;
            const countLabel =
              section.id === 'photos'
                ? String(photoCount)
                : section.id === 'pinterest'
                ? pinterestSummary?.connected
                  ? `${pinCount}`
                  : 'Off'
                : section.id === 'spotify'
                ? spotifySummary?.connected
                  ? `${spotifySummary.snapshot?.visiblePlaylistIds?.length ?? 0}`
                  : 'Off'
                : null;

            return (
              <button
                key={section.id}
                type="button"
                onClick={() => navigateSection(section.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-white text-black font-medium'
                    : 'text-neutral-300 hover:text-white hover:bg-white/5'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 stroke-[1.5] shrink-0" />
                  <span className="text-[11px] uppercase tracking-[0.13em] truncate">
                    {section.label}
                  </span>
                </span>
                {countLabel && (
                  <span
                    className={`text-[10px] tabular-nums shrink-0 ${
                      isActive ? 'text-neutral-600' : 'text-neutral-500'
                    }`}
                  >
                    {countLabel}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-6 py-5 border-t border-white/10 space-y-3">
          <p className="text-[11px] text-neutral-400 truncate" title={firebaseUser.email || ''}>
            {firebaseUser.email}
          </p>
          <div className="flex items-center justify-between gap-3">
            <a
              href="/"
              className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-neutral-200 hover:text-white transition-colors whitespace-nowrap"
            >
              <span>Ver galeria</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Encerrar sessão administrativa"
              className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-neutral-400 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sair</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile & Tablet Top Header + Clear Section Strip */}
      <header className="lg:hidden sticky top-0 z-30 bg-black text-white">
        <div className="px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <VictkttrEmblem size={24} className="h-6 w-auto" />
            <span className="text-[11px] uppercase tracking-[0.16em] font-medium truncate">
              {profile.handle || 'victkttr'} · admin
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <a
              href="/"
              className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.12em] text-neutral-300 hover:text-white whitespace-nowrap"
            >
              <span>Galeria</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Encerrar sessão administrativa"
              className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.12em] text-neutral-400 hover:text-white cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sair</span>
            </button>
          </div>
        </div>

        <nav
          aria-label="Seções administrativas"
          className="bg-neutral-50 text-black border-b border-neutral-200 px-3 py-2 flex items-center gap-1.5 overflow-x-auto"
        >
          {SECTION_META.map((section) => {
            const Icon = section.icon;
            const isActive = activeTab === section.id;
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => navigateSection(section.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-[11px] uppercase tracking-[0.12em] whitespace-nowrap cursor-pointer transition-colors ${
                  isActive ? 'bg-black text-white' : 'text-neutral-600 hover:text-black'
                }`}
              >
                <Icon className="w-3.5 h-3.5 stroke-[1.5]" />
                <span>{section.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Admin Workspace */}
      <div className="lg:ml-[244px] min-h-screen">
        <main className="max-w-5xl mx-auto px-5 md:px-10 py-8 md:py-10">
          {/* Section Header + Quick Metrics */}
          <div className="pb-7 mb-8 border-b border-neutral-200 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] uppercase tracking-[0.14em] text-neutral-500">
                Painel editorial · {profile.handle || 'victkttr'}
              </p>
              <h1 className="text-2xl font-medium tracking-tight text-black mt-1">
                {activeSectionMeta.label}
              </h1>
              <p className="text-xs text-neutral-500 mt-1">{activeSectionMeta.description}</p>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-neutral-500 tabular-nums">
              <span>
                {photoCount} {photoCount === 1 ? 'fotografia' : 'fotografias'} · {pinCount} Pins
                Pinterest · {draftCount} {draftCount === 1 ? 'rascunho' : 'rascunhos'}
              </span>
              <button
                type="button"
                onClick={() => void refreshAll()}
                disabled={isLoadingData}
                aria-label="Atualizar dados do painel"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-neutral-200 text-[11px] uppercase tracking-[0.12em] text-neutral-700 hover:border-black hover:text-black transition-colors cursor-pointer disabled:opacity-40"
              >
                <RefreshCw className={`w-3 h-3 ${isLoadingData ? 'animate-spin' : ''}`} />
                <span>Atualizar</span>
              </button>
            </div>
          </div>

          {dataError && (
            <div
              role="alert"
              className="mb-8 flex items-start justify-between gap-4 border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{dataError}</span>
              </div>
              <button
                type="button"
                onClick={() => void refreshAll()}
                className="uppercase tracking-[0.12em] underline underline-offset-2 shrink-0 cursor-pointer"
              >
                Tentar novamente
              </button>
            </div>
          )}

          {isLoadingData && items.length === 0 && !dataError ? (
            <p className="text-xs uppercase tracking-[0.14em] text-neutral-400 py-16 text-center">
              Carregando acervo...
            </p>
          ) : (
            <>
              {activeTab === 'photos' && <PhotoManager items={items} onChanged={refreshAll} />}
              {activeTab === 'pinterest' && (
                <PinterestManager items={items} profile={profile} onChanged={refreshAll} />
              )}
              {activeTab === 'spotify' && (
                <SpotifyManager onStatusChanged={(next) => setSpotifySummary(next)} />
              )}
              {activeTab === 'profile' && (
                <ProfileSettings profile={profile} onChanged={refreshAll} />
              )}
              {activeTab === 'curation' && (
                <CurationStudio
                  items={items}
                  indexedCount={indexedCount}
                  onRefreshSession={refreshAll}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
