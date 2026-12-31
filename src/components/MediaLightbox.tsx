import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-react';
import type { GalleryItem } from '../types/gallery';
import { formatEditorialDate, isSafeMediaOrLinkUrl } from '../lib/feedOrder';

interface MediaLightboxProps {
  item: GalleryItem;
  allItems: GalleryItem[];
  onClose: () => void;
  onSelectItem: (item: GalleryItem) => void;
}

export function MediaLightbox({
  item,
  allItems,
  onClose,
  onSelectItem,
}: MediaLightboxProps) {
  const [similarItems, setSimilarItems] = useState<GalleryItem[]>([]);
  const [imageError, setImageError] = useState(false);
  const [videoError, setVideoError] = useState(false);

  const currentIndex = allItems.findIndex((entry) => entry.id === item.id);
  const prevItem = currentIndex > 0 ? allItems[currentIndex - 1] : null;
  const nextItem =
    currentIndex >= 0 && currentIndex < allItems.length - 1
      ? allItems[currentIndex + 1]
      : null;

  useEffect(() => {
    setImageError(false);
    setVideoError(false);
    let cancelled = false;

    async function loadSimilar() {
      try {
        const res = await fetch(`/api/search/similar/${encodeURIComponent(item.id)}`);
        if (!res.ok) return;
        const data = (await res.json()) as { hits?: Array<{ id: string; score: number }> };
        if (cancelled || !Array.isArray(data.hits)) return;
        const byId = new Map(allItems.map((i) => [i.id, i]));
        const matched = data.hits
          .map((hit) => byId.get(hit.id))
          .filter((entry): entry is GalleryItem => Boolean(entry));
        setSimilarItems(matched);
      } catch {
        if (!cancelled) setSimilarItems([]);
      }
    }

    void loadSimilar();
    return () => {
      cancelled = true;
    };
  }, [item.id, allItems]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && prevItem) onSelectItem(prevItem);
      if (e.key === 'ArrowRight' && nextItem) onSelectItem(nextItem);
    }
    window.addEventListener('keydown', handleKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose, onSelectItem, prevItem, nextItem]);

  const isPin = item.type === 'pinterest_pin';
  const isVideo = item.mediaType === 'video';
  const safeImageUrl = isSafeMediaOrLinkUrl(item.imageUrl) ? item.imageUrl : '';
  const safeVideoUrl =
    isVideo && isSafeMediaOrLinkUrl(item.videoUrl) ? item.videoUrl : '';
  const safePinterestUrl =
    isPin && isSafeMediaOrLinkUrl(item.pinterestUrl) ? item.pinterestUrl : '';
  const safeSourceUrl =
    isPin &&
    isSafeMediaOrLinkUrl(item.sourceUrl) &&
    item.sourceUrl !== item.pinterestUrl
      ? item.sourceUrl
      : '';

  const formattedDate = formatEditorialDate(item.capturedAt);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.title || (isPin ? 'Pin do Pinterest' : 'Fotografia ampliada')}
      className="fixed inset-0 z-50 bg-white/98 backdrop-blur-xs overflow-y-auto"
    >
      {/* Top bar */}
      <div className="sticky top-0 z-10 flex items-center justify-between px-5 md:px-10 h-16 bg-white/95 border-b border-neutral-100">
        <div className="flex items-center gap-3 text-[11px] uppercase tracking-[0.14em] text-neutral-500 min-w-0">
          <span className="text-black font-medium">victkttr</span>
          {formattedDate && (
            <>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums truncate">{formattedDate}</span>
            </>
          )}
          {isPin && item.boardName && (
            <>
              <span aria-hidden="true">·</span>
              <span className="normal-case tracking-normal text-neutral-700 truncate">
                {item.boardName}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {prevItem && (
            <button
              type="button"
              onClick={() => onSelectItem(prevItem)}
              aria-label="Item anterior"
              className="w-10 h-10 flex items-center justify-center text-neutral-600 hover:text-black transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5 stroke-[1.5]" />
            </button>
          )}
          {nextItem && (
            <button
              type="button"
              onClick={() => onSelectItem(nextItem)}
              aria-label="Próximo item"
              className="w-10 h-10 flex items-center justify-center text-neutral-600 hover:text-black transition-colors cursor-pointer"
            >
              <ChevronRight className="w-5 h-5 stroke-[1.5]" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar visualização"
            className="w-10 h-10 flex items-center justify-center text-black hover:bg-neutral-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5 stroke-[1.5]" />
          </button>
        </div>
      </div>

      {/* Main content */}
      <div className="max-w-5xl mx-auto px-5 md:px-10 py-8 md:py-12">
        <div className="flex flex-col items-center">
          <div className="w-full flex justify-center">
            {isVideo && safeVideoUrl && !videoError ? (
              <video
                key={safeVideoUrl}
                src={safeVideoUrl}
                poster={safeImageUrl || undefined}
                controls
                playsInline
                preload="metadata"
                onError={() => setVideoError(true)}
                className="max-h-[76vh] w-auto max-w-full bg-black"
              />
            ) : safeImageUrl && !imageError ? (
              <img
                src={safeImageUrl}
                alt={item.title || item.caption || 'Acervo victkttr'}
                referrerPolicy="no-referrer"
                onError={() => setImageError(true)}
                className="max-h-[76vh] w-auto max-w-full object-contain bg-neutral-50"
              />
            ) : (
              <div className="w-full max-w-xl aspect-[4/5] bg-neutral-100 flex items-center justify-center text-neutral-400 text-xs uppercase tracking-[0.14em]">
                Mídia indisponível
              </div>
            )}
          </div>

          {/* Editorial metadata block */}
          <div className="w-full max-w-2xl mt-8 pt-6 border-t border-neutral-200 space-y-3">
            {item.title && (
              <h2 className="text-lg md:text-xl font-medium tracking-tight text-black">
                {item.title}
              </h2>
            )}

            {item.caption && (
              <p className="text-sm md:text-[15px] text-neutral-700 leading-relaxed">
                {item.caption}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 text-xs text-neutral-500">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                {isPin ? (
                  <>
                    <span>Salvo via Pinterest</span>
                    {item.boardName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-black">{item.boardName}</span>
                      </>
                    )}
                    {formattedDate && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formattedDate}</span>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    {item.location && <span>{item.location}</span>}
                    {item.location && item.cameraInfo && <span aria-hidden="true">·</span>}
                    {item.cameraInfo && <span>{item.cameraInfo}</span>}
                    {(item.location || item.cameraInfo) && formattedDate && (
                      <span aria-hidden="true">·</span>
                    )}
                    {formattedDate && <span className="tabular-nums">{formattedDate}</span>}
                  </>
                )}
              </div>

              {isPin && (safePinterestUrl || safeSourceUrl) && (
                <div className="flex flex-wrap items-center gap-4">
                  {safeSourceUrl && (
                    <a
                      href={safeSourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-neutral-600 hover:text-black transition-colors whitespace-nowrap"
                    >
                      <span>Fonte original</span>
                      <ExternalLink className="w-3.5 h-3.5 stroke-[1.5]" />
                    </a>
                  )}
                  {safePinterestUrl && (
                    <a
                      href={safePinterestUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-black font-medium hover:opacity-70 transition-opacity whitespace-nowrap"
                    >
                      <span>Abrir no Pinterest</span>
                      <ExternalLink className="w-3.5 h-3.5 stroke-[1.75]" />
                    </a>
                  )}
                </div>
              )}
            </div>

            {item.tags.length > 0 && (
              <p className="text-[11px] text-neutral-400 tracking-wide pt-1">
                {item.tags.join('  ·  ')}
              </p>
            )}
          </div>

          {/* Visually / Semantically Similar Strip (powered by gemini-embedding-2) */}
          {similarItems.length > 0 && (
            <div className="w-full max-w-2xl mt-12 pt-8 border-t border-neutral-200">
              <p className="text-[11px] uppercase tracking-[0.14em] text-neutral-500 mb-4">
                Afinidades na galeria
              </p>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                {similarItems.map((sim) => {
                  const simImg = isSafeMediaOrLinkUrl(sim.imageUrl) ? sim.imageUrl : '';
                  return (
                    <button
                      key={sim.id}
                      type="button"
                      onClick={() => onSelectItem(sim)}
                      aria-label={`Abrir item semelhante ${sim.title || sim.boardName || sim.id}`}
                      className="group relative aspect-square bg-neutral-100 overflow-hidden cursor-pointer focus-visible:outline-2 focus-visible:outline-black"
                    >
                      {simImg ? (
                        <img
                          src={simImg}
                          alt={sim.title || sim.boardName || 'Item semelhante'}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div className="w-full h-full bg-neutral-900 text-white flex items-center justify-center text-[10px] px-2 text-center">
                          {sim.boardName || 'Pin'}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
