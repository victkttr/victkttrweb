import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ExternalLink,
  Globe,
  Info,
  Play,
  Search,
  X,
} from 'lucide-react';
import type { GalleryItem, SiteProfile } from '../types/gallery';
import { DEFAULT_SITE_PROFILE } from '../types/gallery';
import { fetchPublicGalleryItems, fetchSiteProfile } from '../lib/galleryService';
import {
  formatEditorialDate,
  groupFeedByYear,
  isSafeMediaOrLinkUrl,
  orderGalleryFeed,
} from '../lib/feedOrder';
import { getFeedGridClassName, getProfileMonogram } from '../lib/profileHelpers';
import {
  getAdditionalExternalLinks,
  resolvePrimarySocialLinks,
} from '../lib/socialLinks';
import { SocialBrandIcon, SocialIconRow } from './SocialIcons';
import { VictkttrEmblem } from './VictkttrEmblem';
import { MediaLightbox } from './MediaLightbox';
import { SearchOverlay } from './SearchOverlay';
import { ListeningSection } from './ListeningSection';
import { InitialLoader, type BootLoaderStage } from './InitialLoader';
import {
  CRITICAL_INITIAL_IMAGE_COUNT,
  MASTER_BOOT_TIMEOUT_MS,
  computeBootProgress,
  preloadCriticalImages,
  selectCriticalImageUrls,
  waitForDocumentFonts,
} from '../lib/bootLoader';

type ActiveOverlay = 'none' | 'search' | 'archive' | 'info' | 'mobile-menu';
type ProfileTab = 'recent' | 'gallery' | 'listening' | 'pins';

const PROFILE_TABS: Array<{ id: ProfileTab; label: string }> = [
  { id: 'recent', label: 'RECENT' },
  { id: 'gallery', label: 'GALLERY' },
  { id: 'listening', label: 'LISTENING' },
  { id: 'pins', label: 'PINS' },
];

export function PublicGallery() {
  const [profile, setProfile] = useState<SiteProfile>(DEFAULT_SITE_PROFILE);
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [activeProfileTab, setActiveProfileTab] = useState<ProfileTab>('recent');
  const [selectedYear, setSelectedYear] = useState<string | null>(null);
  const [activeOverlay, setActiveOverlay] = useState<ActiveOverlay>('none');
  const [selectedItem, setSelectedItem] = useState<GalleryItem | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [bootStage, setBootStage] = useState<BootLoaderStage>('loading');
  const [bootProgress, setBootProgress] = useState(14);

  useEffect(() => {
    if (bootStage !== 'loading') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [bootStage]);

  useEffect(() => {
    let cancelled = false;
    let revealed = false;
    const controller = new AbortController();
    let revealDelayTimer: ReturnType<typeof setTimeout> | null = null;
    let doneTimer: ReturnType<typeof setTimeout> | null = null;

    let dataReady = false;
    let settledImages = 0;
    let totalImages = 0;
    let fontsReady = false;

    const pushProgress = (ready = false) => {
      if (cancelled) return;
      const next = computeBootProgress({
        dataReady,
        settledImages,
        totalImages,
        fontsReady,
        ready,
      });
      setBootProgress((prev) => (ready ? 100 : Math.max(prev, next)));
    };

    const beginReveal = () => {
      if (cancelled || revealed) return;
      revealed = true;
      clearTimeout(masterTimer);
      pushProgress(true);

      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (prefersReducedMotion) {
        setBootStage('done');
        return;
      }

      revealDelayTimer = setTimeout(() => {
        if (cancelled) return;
        setBootStage('exiting');
        doneTimer = setTimeout(() => {
          if (cancelled) return;
          setBootStage('done');
        }, 520);
      }, 150);
    };

    const masterTimer = setTimeout(() => {
      controller.abort();
      beginReveal();
    }, MASTER_BOOT_TIMEOUT_MS);

    const fontsPromise = waitForDocumentFonts().then(() => {
      fontsReady = true;
      pushProgress();
    });

    async function loadGallery() {
      setIsLoading(true);
      setLoadError('');
      try {
        const [fetchedProfile, fetchedItems] = await Promise.all([
          fetchSiteProfile(),
          fetchPublicGalleryItems(),
        ]);
        if (cancelled) return;

        setProfile(fetchedProfile);
        setItems(fetchedItems);
        setIsLoading(false);

        const initialOrdered = orderGalleryFeed(fetchedItems, {
          pinOrderMode: fetchedProfile.pinOrderMode,
          pinShuffleSeed: fetchedProfile.pinShuffleSeed,
        });
        const criticalUrls = selectCriticalImageUrls(
          fetchedProfile.avatarUrl,
          initialOrdered,
          CRITICAL_INITIAL_IMAGE_COUNT
        );

        dataReady = true;
        totalImages = criticalUrls.length;
        pushProgress();

        await Promise.all([
          preloadCriticalImages(criticalUrls, {
            signal: controller.signal,
            onProgress: (settled, total) => {
              settledImages = settled;
              totalImages = total;
              pushProgress();
            },
          }),
          fontsPromise,
        ]);
      } catch (err) {
        if (!cancelled) {
          console.error('Public gallery load error:', err);
          setLoadError('Não foi possível carregar o acervo neste momento.');
          setIsLoading(false);
          dataReady = true;
          pushProgress();
          await fontsPromise;
        }
      } finally {
        beginReveal();
      }
    }

    void loadGallery();
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(masterTimer);
      if (revealDelayTimer) clearTimeout(revealDelayTimer);
      if (doneTimer) clearTimeout(doneTimer);
    };
  }, []);

  const orderedItems = useMemo(
    () =>
      orderGalleryFeed(items, {
        pinOrderMode: profile.pinOrderMode,
        pinShuffleSeed: profile.pinShuffleSeed,
      }),
    [items, profile.pinOrderMode, profile.pinShuffleSeed]
  );

  const archiveGroups = useMemo(() => groupFeedByYear(items), [items]);

  const visibleItems = useMemo(() => {
    if (selectedYear) {
      const match = archiveGroups.find((g) => g.year === selectedYear);
      return match ? match.items : orderedItems;
    }
    if (activeProfileTab === 'gallery') {
      return orderedItems.filter((item) => item.type === 'photo');
    }
    if (activeProfileTab === 'pins') {
      return orderedItems.filter((item) => item.type === 'pinterest_pin');
    }
    return orderedItems;
  }, [orderedItems, archiveGroups, selectedYear, activeProfileTab]);

  const safeAvatarUrl = isSafeMediaOrLinkUrl(profile.avatarUrl) ? profile.avatarUrl : '';
  const monogram = getProfileMonogram(profile.displayName, profile.handle);
  const gridClassName = getFeedGridClassName(profile.feedColumns);
  const primarySocialLinks = useMemo(() => resolvePrimarySocialLinks(profile), [profile]);
  const additionalExternalLinks = useMemo(() => getAdditionalExternalLinks(profile), [profile]);
  const instagramUrl = profile.instagramHandle
    ? `https://www.instagram.com/${encodeURIComponent(profile.instagramHandle)}/`
    : '';

  function handleFeedNav() {
    setSelectedYear(null);
    setActiveProfileTab('recent');
    setActiveOverlay('none');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  return (
    <div className="min-h-screen bg-white text-black">
      <InitialLoader stage={bootStage} progress={bootProgress} />

      {/* Desktop Left Pure Black VSCO-faithful Sidebar */}
      <aside
        aria-label="Navegação principal"
        className="hidden md:flex md:flex-col md:fixed md:inset-y-0 md:left-0 md:w-[220px] bg-black text-white z-30 select-none"
      >
        <div className="px-7 pt-7 pb-10">
          <button
            type="button"
            onClick={handleFeedNav}
            className="flex items-center gap-3.5 text-white hover:opacity-80 transition-opacity cursor-pointer"
          >
            <VictkttrEmblem size={32} className="h-8 w-auto" />
            <span className="text-[13px] font-medium tracking-[0.16em] uppercase whitespace-nowrap">
              {profile.handle || 'victkttr'}
            </span>
          </button>
        </div>

        <nav className="flex-1 px-7 space-y-6">
          <button
            type="button"
            onClick={handleFeedNav}
            className={`w-full flex items-center gap-4 text-[12px] tracking-[0.14em] uppercase transition-colors cursor-pointer whitespace-nowrap ${
              activeOverlay === 'none' && !selectedYear
                ? 'text-white font-medium'
                : 'text-neutral-300 hover:text-white'
            }`}
          >
            <Globe className="w-[18px] h-[18px] stroke-[1.5] shrink-0" />
            <span>FEED</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveOverlay('search')}
            className={`w-full flex items-center gap-4 text-[12px] tracking-[0.14em] uppercase transition-colors cursor-pointer whitespace-nowrap ${
              activeOverlay === 'search'
                ? 'text-white font-medium'
                : 'text-neutral-300 hover:text-white'
            }`}
          >
            <Search className="w-[18px] h-[18px] stroke-[1.5] shrink-0" />
            <span>SEARCH</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveOverlay(activeOverlay === 'archive' ? 'none' : 'archive')}
            className={`w-full flex items-center gap-4 text-[12px] tracking-[0.14em] uppercase transition-colors cursor-pointer whitespace-nowrap ${
              activeOverlay === 'archive' || selectedYear
                ? 'text-white font-medium'
                : 'text-neutral-300 hover:text-white'
            }`}
          >
            <Archive className="w-[18px] h-[18px] stroke-[1.5] shrink-0" />
            <span>ARCHIVE</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveOverlay(activeOverlay === 'info' ? 'none' : 'info')}
            className={`w-full flex items-center gap-4 text-[12px] tracking-[0.14em] uppercase transition-colors cursor-pointer whitespace-nowrap ${
              activeOverlay === 'info'
                ? 'text-white font-medium'
                : 'text-neutral-300 hover:text-white'
            }`}
          >
            <Info className="w-[18px] h-[18px] stroke-[1.5] shrink-0" />
            <span>INFO</span>
          </button>
        </nav>

        {profile.showFooterInstagram && instagramUrl && (
          <div className="px-7 py-7 border-t border-white/10">
            <a
              href={instagramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] tracking-[0.08em] text-neutral-400 hover:text-white transition-colors"
            >
              @{profile.instagramHandle}
            </a>
          </div>
        )}
      </aside>

      {/* Mobile Pure Black VSCO-faithful Header (48px height, well below 15% sticky cap) */}
      <header className="md:hidden sticky top-0 z-30 h-12 bg-black text-white px-4 flex items-center justify-between">
        <button
          type="button"
          onClick={handleFeedNav}
          className="flex items-center gap-2.5 text-white cursor-pointer whitespace-nowrap"
        >
          <VictkttrEmblem size={24} className="h-6 w-auto" />
          <span className="text-[12px] tracking-[0.06em] font-medium">
            {profile.handle || 'victkttr'}
          </span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveOverlay('search')}
            aria-label="Buscar na galeria"
            className="w-11 h-11 flex items-center justify-center text-white hover:opacity-75 transition-opacity cursor-pointer"
          >
            <Search className="w-[18px] h-[18px] stroke-[1.6]" />
          </button>
          <button
            type="button"
            onClick={() =>
              setActiveOverlay(activeOverlay === 'mobile-menu' ? 'none' : 'mobile-menu')
            }
            aria-label={activeOverlay === 'mobile-menu' ? 'Fechar menu' : 'Abrir menu'}
            aria-expanded={activeOverlay === 'mobile-menu'}
            className="w-11 h-11 flex items-center justify-center text-white hover:opacity-75 transition-opacity cursor-pointer"
          >
            {activeOverlay === 'mobile-menu' ? (
              <X className="w-[19px] h-[19px] stroke-[1.6]" />
            ) : (
              <svg
                width="18"
                height="12"
                viewBox="0 0 18 12"
                fill="none"
                aria-hidden="true"
              >
                <line x1="0" y1="2.5" x2="18" y2="2.5" stroke="currentColor" strokeWidth="1.5" />
                <line x1="0" y1="9.5" x2="18" y2="9.5" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            )}
          </button>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {activeOverlay === 'mobile-menu' && (
        <div className="md:hidden fixed inset-x-0 top-12 z-40 bg-black text-white border-t border-white/10 px-6 py-7 space-y-5">
          <button
            type="button"
            onClick={handleFeedNav}
            className="w-full flex items-center gap-4 text-xs uppercase tracking-[0.16em] text-white py-1.5 cursor-pointer"
          >
            <Globe className="w-4 h-4 stroke-[1.5]" />
            <span>FEED</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveOverlay('search')}
            className="w-full flex items-center gap-4 text-xs uppercase tracking-[0.16em] text-neutral-300 py-1.5 cursor-pointer"
          >
            <Search className="w-4 h-4 stroke-[1.5]" />
            <span>SEARCH</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveOverlay('archive')}
            className="w-full flex items-center gap-4 text-xs uppercase tracking-[0.16em] text-neutral-300 py-1.5 cursor-pointer"
          >
            <Archive className="w-4 h-4 stroke-[1.5]" />
            <span>ARCHIVE</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveOverlay('info')}
            className="w-full flex items-center gap-4 text-xs uppercase tracking-[0.16em] text-neutral-300 py-1.5 cursor-pointer"
          >
            <Info className="w-4 h-4 stroke-[1.5]" />
            <span>INFO</span>
          </button>
        </div>
      )}

      {/* Main White Gallery Canvas */}
      <div className="md:ml-[220px] min-h-screen flex flex-col">
        <main className="flex-1 w-full max-w-[1160px] mx-auto px-4 sm:px-8 md:px-12 lg:px-16 pt-7 md:pt-12 pb-20">
          {/* VSCO Profile Identity Header */}
          <section aria-label="Perfil" className="mb-8 md:mb-12">
            <div className="flex items-center gap-5 md:gap-9">
              {/* Circular Avatar */}
              <div className="w-[68px] h-[68px] md:w-[120px] md:h-[120px] rounded-full overflow-hidden bg-neutral-950 shrink-0 flex items-center justify-center border border-neutral-200">
                {safeAvatarUrl && !failedImages['__avatar__'] ? (
                  <img
                    src={safeAvatarUrl}
                    alt={profile.displayName || 'victkttr'}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedImages((prev) => ({ ...prev, __avatar__: true }))
                    }
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="font-serif text-2xl md:text-4xl font-normal tracking-wider text-white"
                  >
                    {monogram}
                  </span>
                )}
              </div>

              {/* Name, Circular Social Mini-Buttons & Editorial Handle */}
              <div className="min-w-0">
                <h1 className="text-[24px] md:text-[34px] font-medium tracking-[-0.025em] text-black leading-[1.15] truncate">
                  {profile.displayName || profile.handle || 'victkttr'}
                </h1>
                <SocialIconRow links={primarySocialLinks} className="mt-2.5" />
                {profile.bio && (
                  <p className="hidden md:block mt-3 text-[13px] text-neutral-700 leading-relaxed max-w-md">
                    {profile.bio}
                  </p>
                )}
                {profile.headerNote && (
                  <p className="hidden md:block mt-1.5 text-[12px] text-neutral-500 leading-relaxed max-w-md">
                    {profile.headerNote}
                  </p>
                )}
              </div>
            </div>

            {/* Mobile bio & note directly below avatar block (matches VSCO mobile screenshot) */}
            {(profile.bio || profile.headerNote) && (
              <div className="md:hidden mt-4 space-y-1">
                {profile.bio && (
                  <p className="text-[13px] text-neutral-800 leading-relaxed">{profile.bio}</p>
                )}
                {profile.headerNote && (
                  <p className="text-[12px] text-neutral-500 leading-relaxed">
                    {profile.headerNote}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Iconic VSCO Hairline Divider + Inline Tabs (RECENT · GALLERY · LISTENING · PINS) */}
          <div className="border-t border-neutral-200 mb-6 md:mb-8 flex flex-wrap items-center justify-between gap-4">
            <div
              role="tablist"
              aria-label="Seções do perfil"
              className="flex items-center gap-6 sm:gap-9 -mt-[1px] overflow-x-auto"
            >
              {PROFILE_TABS.map((tab) => {
                const isActive = !selectedYear && activeProfileTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      setSelectedYear(null);
                      setActiveProfileTab(tab.id);
                    }}
                    className={`pt-4 pb-1 border-t-2 text-[11px] uppercase tracking-[0.14em] whitespace-nowrap transition-colors cursor-pointer ${
                      isActive
                        ? 'border-black text-neutral-900 font-medium'
                        : 'border-transparent text-neutral-400 hover:text-neutral-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {selectedYear && (
              <div className="pt-4 pb-1 flex items-center gap-3">
                <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-neutral-900">
                  ARCHIVE · {selectedYear}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedYear(null)}
                  className="text-[11px] text-neutral-400 hover:text-black transition-colors cursor-pointer"
                >
                  Ver tudo
                </button>
              </div>
            )}
          </div>

          {/* Inline Content for Active Tab */}
          {!selectedYear && activeProfileTab === 'listening' ? (
            <ListeningSection
              spotifyProfileUrl={primarySocialLinks.find((l) => l.id === 'spotify')?.url}
            />
          ) : isLoading ? (
            <div
              aria-label="Carregando galeria"
              className="columns-2 md:columns-3 xl:columns-4 gap-3 md:gap-5"
            >
              {[0.75, 0.62, 0.85, 0.72, 0.58, 0.8, 0.75, 0.66].map((ratio, idx) => (
                <div
                  key={idx}
                  style={{ aspectRatio: String(ratio) }}
                  className="w-full mb-3 md:mb-5 break-inside-avoid bg-neutral-100 animate-pulse"
                />
              ))}
            </div>
          ) : loadError ? (
            <div className="py-24 text-center space-y-4">
              <p className="text-sm text-neutral-600">{loadError}</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="text-xs uppercase tracking-[0.14em] text-black underline underline-offset-4 cursor-pointer"
              >
                Tentar novamente
              </button>
            </div>
          ) : visibleItems.length === 0 ? (
            <section
              aria-label="Galeria em curadoria"
              className="py-20 md:py-28 border border-neutral-100 bg-[#FAFAFA] px-6 text-center"
            >
              <div className="max-w-md mx-auto space-y-4">
                <VictkttrEmblem size={36} className="mx-auto h-9 w-auto opacity-85" />
                <p className="font-serif text-2xl md:text-3xl text-neutral-900 tracking-tight">
                  {activeProfileTab === 'gallery' && !selectedYear
                    ? 'Fotografias em curadoria'
                    : activeProfileTab === 'pins' && !selectedYear
                    ? 'Nenhum Pin publicado'
                    : 'Acervo em curadoria'}
                </p>
                <p className="text-[13px] text-neutral-500 leading-relaxed">
                  {activeProfileTab === 'gallery' && !selectedYear
                    ? `As fotografias autorais de ${profile.displayName || 'Victor Braga'} aparecerão aqui assim que forem publicadas.`
                    : activeProfileTab === 'pins' && !selectedYear
                    ? 'Referências importadas do Pinterest aparecerão aqui.'
                    : `Espaço pessoal de ${profile.displayName || 'Victor Braga'}. Fotografias e referências visuais selecionadas serão exibidas aqui em ordem cronológica.`}
                </p>
              </div>
            </section>
          ) : (
            <section aria-label="Galeria visual">
              <div className={gridClassName}>
                {visibleItems.map((item, idx) => {
                  const isPin = item.type === 'pinterest_pin';
                  const isVideo = item.mediaType === 'video';
                  const safeImg = isSafeMediaOrLinkUrl(item.imageUrl) ? item.imageUrl : '';
                  const imgFailed = failedImages[item.id];
                  const aspect = item.aspectRatio || (isVideo ? 0.5625 : 0.75);
                  const hoverLabel = item.title || (isPin ? item.boardName : '');
                  const isAboveTheFold = idx < CRITICAL_INITIAL_IMAGE_COUNT;

                  return (
                    <article
                      key={item.id}
                      className="break-inside-avoid mb-3 md:mb-5"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedItem(item)}
                        aria-label={
                          item.title ||
                          (isPin
                            ? `Abrir Pin${item.boardName ? ` de ${item.boardName}` : ''}`
                            : `Ampliar fotografia ${formatEditorialDate(item.capturedAt)}`)
                        }
                        className="group relative block w-full overflow-hidden bg-neutral-100 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
                      >
                        {safeImg && !imgFailed ? (
                          <img
                            src={safeImg}
                            alt={
                              item.title ||
                              item.caption ||
                              (isPin
                                ? `Pin salvo${item.boardName ? ` em ${item.boardName}` : ''}`
                                : 'Fotografia de victkttr')
                            }
                            loading={isAboveTheFold ? 'eager' : 'lazy'}
                            fetchPriority={idx < 4 ? 'high' : 'auto'}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedImages((prev) => ({ ...prev, [item.id]: true }))
                            }
                            className="w-full h-auto block object-cover transition-transform duration-300 ease-out group-hover:scale-[1.015]"
                          />
                        ) : (
                          <div
                            style={{ aspectRatio: String(aspect) }}
                            className="w-full bg-neutral-950 text-white flex flex-col justify-between p-4 md:p-5"
                          >
                            <div className="flex justify-end">
                              {isVideo && (
                                <Play className="w-3.5 h-3.5 text-neutral-400 fill-neutral-400" />
                              )}
                            </div>
                            <div className="space-y-1">
                              {item.title && (
                                <p className="text-xs text-neutral-200 line-clamp-3 leading-relaxed">
                                  {item.title}
                                </p>
                              )}
                              <p className="text-[11px] text-neutral-400 truncate">
                                {item.boardName || formatEditorialDate(item.capturedAt)}
                              </p>
                            </div>
                          </div>
                        )}

                        {/* Discreet monochrome play mark only for video Pins */}
                        {isVideo && safeImg && !imgFailed && (
                          <span
                            aria-hidden="true"
                            className="absolute top-2.5 right-2.5 w-6 h-6 bg-black/50 backdrop-blur-[2px] text-white flex items-center justify-center transition-opacity duration-200 group-hover:bg-black/80"
                          >
                            <Play className="w-2.5 h-2.5 fill-white stroke-none ml-0.5" />
                          </span>
                        )}

                        {/* Subtle hover caption whisper (feed stays completely clean at rest) */}
                        {profile.showHoverTitles && hoverLabel && safeImg && !imgFailed && (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/25 to-transparent px-3 pt-8 pb-2.5 opacity-0 group-hover:opacity-100 transition-opacity duration-200"
                          >
                            <p className="text-[11px] text-white/95 truncate">{hoverLabel}</p>
                          </div>
                        )}
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </main>

        {/* Quiet Editorial Footer with Discreet Instagram Link */}
        <footer className="w-full max-w-[1160px] mx-auto px-4 sm:px-8 md:px-12 lg:px-16 py-6 md:py-8 border-t border-neutral-100 flex items-center justify-between gap-4 text-[11px] text-neutral-500">
          <p className="tracking-[0.06em] whitespace-nowrap">
            © {new Date().getFullYear()} {profile.handle || 'victkttr'}
          </p>
          {profile.showFooterInstagram && instagramUrl && (
            <a
              href={instagramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-neutral-600 hover:text-black transition-colors tracking-[0.04em] whitespace-nowrap"
            >
              Instagram @{profile.instagramHandle}
            </a>
          )}
        </footer>
      </div>

      {/* Archive Year Drawer */}
      {activeOverlay === 'archive' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Arquivo cronológico"
          className="fixed inset-0 z-50 bg-black/30 flex justify-end"
          onClick={() => setActiveOverlay('none')}
        >
          <div
            className="w-full max-w-sm bg-white h-full p-8 flex flex-col justify-between overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="flex items-center justify-between pb-6 border-b border-neutral-200">
                <p className="text-[11px] uppercase tracking-[0.16em] text-black font-medium">
                  Archive
                </p>
                <button
                  type="button"
                  onClick={() => setActiveOverlay('none')}
                  aria-label="Fechar arquivo"
                  className="w-9 h-9 flex items-center justify-center text-neutral-600 hover:text-black cursor-pointer"
                >
                  <X className="w-4 h-4 stroke-[1.5]" />
                </button>
              </div>

              <div className="mt-8 space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedYear(null);
                    setActiveOverlay('none');
                  }}
                  className={`w-full flex items-center justify-between py-3 border-b border-neutral-100 text-sm transition-colors cursor-pointer ${
                    !selectedYear ? 'text-black font-medium' : 'text-neutral-500 hover:text-black'
                  }`}
                >
                  <span>Todos os registros</span>
                  <span className="text-xs tabular-nums text-neutral-400">{items.length}</span>
                </button>

                {archiveGroups.map((group) => (
                  <button
                    key={group.year}
                    type="button"
                    onClick={() => {
                      setSelectedYear(group.year);
                      setActiveOverlay('none');
                    }}
                    className={`w-full flex items-center justify-between py-3 border-b border-neutral-100 text-sm transition-colors cursor-pointer ${
                      selectedYear === group.year
                        ? 'text-black font-medium'
                        : 'text-neutral-500 hover:text-black'
                    }`}
                  >
                    <span className="tabular-nums">{group.year}</span>
                    <span className="text-xs tabular-nums text-neutral-400">{group.count}</span>
                  </button>
                ))}
              </div>
            </div>

            <p className="text-[11px] text-neutral-400 leading-relaxed pt-8">
              Fotografias pessoais e referências visuais reunidas em linha do tempo única.
            </p>
          </div>
        </div>
      )}

      {/* Quiet Editorial Info Drawer */}
      {activeOverlay === 'info' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Sobre victkttr"
          className="fixed inset-0 z-50 bg-black/30 flex justify-end"
          onClick={() => setActiveOverlay('none')}
        >
          <div
            className="w-full max-w-sm bg-white h-full p-8 flex flex-col justify-between overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-8">
              <div className="flex items-center justify-between pb-6 border-b border-neutral-200">
                <p className="text-[11px] uppercase tracking-[0.16em] text-black font-medium">
                  Info
                </p>
                <button
                  type="button"
                  onClick={() => setActiveOverlay('none')}
                  aria-label="Fechar informações"
                  className="w-9 h-9 flex items-center justify-center text-neutral-600 hover:text-black cursor-pointer"
                >
                  <X className="w-4 h-4 stroke-[1.5]" />
                </button>
              </div>

              <div className="space-y-4">
                <h2 className="font-serif text-3xl text-black tracking-tight">
                  {profile.handle || 'victkttr'}
                </h2>
                <p className="text-sm text-neutral-700 leading-relaxed">
                  {profile.displayName || profile.handle || 'victkttr'}
                  {profile.aboutDescription ? `. ${profile.aboutDescription}` : ''}
                </p>
                {profile.bio && (
                  <p className="text-xs text-neutral-500 pt-1">{profile.bio}</p>
                )}
                {profile.headerNote && (
                  <p className="text-xs text-neutral-400">{profile.headerNote}</p>
                )}
              </div>

              <div className="space-y-4 pt-4 border-t border-neutral-100">
                <SocialIconRow links={primarySocialLinks} />
                <div className="space-y-1.5 pt-2">
                  {primarySocialLinks.map((link) => (
                    <a
                      key={link.id}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between py-2 text-sm text-black hover:opacity-65 transition-opacity"
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <SocialBrandIcon
                          platform={link.id}
                          className="w-4 h-4 text-neutral-700 shrink-0"
                        />
                        <span className="truncate">{link.label}</span>
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 stroke-[1.5] shrink-0" />
                    </a>
                  ))}
                  {additionalExternalLinks.map((link, idx) => (
                    <a
                      key={`${link.url}-${idx}`}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between py-2 text-sm text-black hover:opacity-65 transition-opacity"
                    >
                      <span className="truncate">{link.label}</span>
                      <ExternalLink className="w-3.5 h-3.5 stroke-[1.5] shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            </div>

            <p className="text-[11px] text-neutral-400 pt-8">
              © {new Date().getFullYear()} {profile.handle || 'victkttr'}
            </p>
          </div>
        </div>
      )}

      {/* Smart Search Overlay */}
      {activeOverlay === 'search' && (
        <SearchOverlay
          items={items}
          onClose={() => setActiveOverlay('none')}
          onSelectItem={(item) => setSelectedItem(item)}
        />
      )}

      {/* Fullscreen Lightbox Modal */}
      {selectedItem && (
        <MediaLightbox
          item={selectedItem}
          allItems={visibleItems}
          onClose={() => setSelectedItem(null)}
          onSelectItem={(item) => setSelectedItem(item)}
        />
      )}
    </div>
  );
}
