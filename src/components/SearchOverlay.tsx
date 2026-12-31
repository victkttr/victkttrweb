import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Search, X } from 'lucide-react';
import type { GalleryItem } from '../types/gallery';
import { formatEditorialDate, isSafeMediaOrLinkUrl } from '../lib/feedOrder';

interface SearchOverlayProps {
  items: GalleryItem[];
  onClose: () => void;
  onSelectItem: (item: GalleryItem) => void;
}

export function SearchOverlay({ items, onClose, onSelectItem }: SearchOverlayProps) {
  const [queryText, setQueryText] = useState('');
  const [semanticIds, setSemanticIds] = useState<string[] | null>(null);
  const [isSearchingSemantic, setIsSearchingSemantic] = useState(false);
  const [semanticNote, setSemanticNote] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  async function runSemanticSearch(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = queryText.trim();
    if (!trimmed) {
      setSemanticIds(null);
      setSemanticNote('');
      return;
    }

    setIsSearchingSemantic(true);
    setSemanticNote('');
    try {
      const res = await fetch('/api/search/semantic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: trimmed }),
      });
      const data = (await res.json()) as {
        hits?: Array<{ id: string; score: number }>;
        error?: string;
      };
      if (res.ok && Array.isArray(data.hits) && data.hits.length > 0) {
        setSemanticIds(data.hits.map((h) => h.id));
      } else {
        setSemanticIds(null);
        if (data.error) setSemanticNote(data.error);
      }
    } catch {
      setSemanticIds(null);
    } finally {
      setIsSearchingSemantic(false);
    }
  }

  const results = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return items.slice(0, 12);

    const localMatches = items.filter((item) => {
      const haystack = [
        item.title,
        item.caption,
        item.location,
        item.cameraInfo,
        item.boardName,
        ...item.tags,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    if (!semanticIds || semanticIds.length === 0) {
      return localMatches;
    }

    const byId = new Map(items.map((item) => [item.id, item]));
    const ordered: GalleryItem[] = [];
    const seen = new Set<string>();

    for (const id of semanticIds) {
      const found = byId.get(id);
      if (found && !seen.has(found.id)) {
        seen.add(found.id);
        ordered.push(found);
      }
    }
    for (const item of localMatches) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        ordered.push(item);
      }
    }
    return ordered;
  }, [items, queryText, semanticIds]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Buscar na galeria victkttr"
      className="fixed inset-0 z-50 bg-white/98 backdrop-blur-xs overflow-y-auto"
    >
      <div className="max-w-4xl mx-auto px-5 md:px-10 py-8 md:py-12">
        <div className="flex items-center justify-between mb-8">
          <p className="text-[11px] uppercase tracking-[0.16em] text-neutral-500">
            Buscar no acervo
          </p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar busca"
            className="w-10 h-10 flex items-center justify-center text-black hover:bg-neutral-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5 stroke-[1.5]" />
          </button>
        </div>

        <form onSubmit={runSemanticSearch} className="relative border-b border-black pb-3">
          <label htmlFor="gallery-search-input" className="sr-only">
            Buscar fotografias, legendas, boards ou atmosfera visual
          </label>
          <div className="flex items-center gap-3">
            <Search className="w-5 h-5 text-neutral-400 stroke-[1.5] shrink-0" />
            <input
              ref={inputRef}
              id="gallery-search-input"
              type="search"
              value={queryText}
              onChange={(e) => {
                setQueryText(e.target.value);
                if (!e.target.value.trim()) setSemanticIds(null);
              }}
              placeholder="Buscar por cena, atmosfera, legenda ou board..."
              className="w-full text-lg md:text-2xl font-normal tracking-tight text-black placeholder:text-neutral-300 focus:outline-none bg-transparent"
            />
            <button
              type="submit"
              disabled={isSearchingSemantic || !queryText.trim()}
              className="px-4 py-2 text-[11px] uppercase tracking-[0.14em] bg-black text-white disabled:opacity-30 hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSearchingSemantic ? 'Buscando...' : 'Buscar'}
            </button>
          </div>
        </form>

        {semanticNote && (
          <p className="mt-3 text-xs text-neutral-500">{semanticNote}</p>
        )}

        <div className="mt-10">
          {items.length === 0 ? (
            <p className="text-sm text-neutral-500 py-12 text-center">
              O acervo ainda não possui itens publicados para busca.
            </p>
          ) : results.length === 0 ? (
            <p className="text-sm text-neutral-500 py-12 text-center">
              Nenhum registro encontrado para &ldquo;{queryText}&rdquo;.
            </p>
          ) : (
            <>
              <p className="text-[11px] uppercase tracking-[0.14em] text-neutral-400 mb-5 tabular-nums">
                {queryText.trim()
                  ? `${results.length} ${results.length === 1 ? 'resultado' : 'resultados'}`
                  : 'Recentes no acervo'}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 md:gap-4">
                {results.map((item) => {
                  const safeImg = isSafeMediaOrLinkUrl(item.imageUrl) ? item.imageUrl : '';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onSelectItem(item);
                      }}
                      aria-label={item.title || item.boardName || 'Abrir item da galeria'}
                      className="group text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-black"
                    >
                      <div className="relative aspect-[4/5] bg-neutral-100 overflow-hidden">
                        {safeImg ? (
                          <img
                            src={safeImg}
                            alt={item.title || item.caption || 'Acervo victkttr'}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                          />
                        ) : (
                          <div className="w-full h-full bg-neutral-950 text-white flex flex-col items-center justify-center p-4 text-center">
                            {item.mediaType === 'video' && (
                              <Play className="w-4 h-4 stroke-[1.5] mb-2 text-neutral-400" />
                            )}
                            <span className="text-[11px] text-neutral-300 truncate max-w-full">
                              {item.boardName || '@victkttr'}
                            </span>
                          </div>
                        )}
                        {item.mediaType === 'video' && (
                          <span
                            aria-hidden="true"
                            className="absolute top-2.5 right-2.5 w-6 h-6 bg-black/60 text-white flex items-center justify-center"
                          >
                            <Play className="w-3 h-3 fill-white stroke-none" />
                          </span>
                        )}
                      </div>
                      <div className="mt-2 space-y-0.5">
                        <p className="text-xs text-black truncate">
                          {item.title || item.boardName || formatEditorialDate(item.capturedAt)}
                        </p>
                        {item.boardName && item.title && (
                          <p className="text-[11px] text-neutral-500 truncate">
                            {item.boardName}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
