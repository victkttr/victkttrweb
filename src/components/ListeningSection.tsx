import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import {
  SPOTIFY_TIME_RANGES,
  type SpotifyPublicPayload,
  type SpotifyTimeRange,
} from '../types/spotify';
import { formatTrackDuration } from '../lib/spotifyMapper';
import { DEFAULT_SOCIAL_URLS } from '../lib/socialLinks';
import { fetchPublicSpotifyListeningFromFirestore } from '../lib/galleryService';

interface ListeningSectionProps {
  spotifyProfileUrl?: string;
}

export function ListeningSection({ spotifyProfileUrl }: ListeningSectionProps) {
  const [data, setData] = useState<SpotifyPublicPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [activeRange, setActiveRange] = useState<SpotifyTimeRange>('short_term');

  useEffect(() => {
    let active = true;

    async function load() {
      setIsLoading(true);
      setLoadError('');
      try {
        let payload: SpotifyPublicPayload | null = null;
        try {
          const res = await fetch('/api/spotify/public', { cache: 'no-store' });
          if (res.ok) {
            payload = (await res.json()) as SpotifyPublicPayload;
          }
        } catch {
          // Fall through to Firestore backup below
        }

        if (!payload || !payload.hasData) {
          const fromFirestore = await fetchPublicSpotifyListeningFromFirestore().catch(() => null);
          if (fromFirestore && fromFirestore.hasData) {
            payload = fromFirestore;
          }
        }

        if (!payload) {
          throw new Error('Não foi possível carregar os dados musicais.');
        }
        if (!active) return;
        setData(payload);

        const firstPopulated = SPOTIFY_TIME_RANGES.find(
          (r) =>
            payload.taste[r.id].artists.length > 0 || payload.taste[r.id].tracks.length > 0
        );
        if (firstPopulated) {
          setActiveRange(firstPopulated.id);
        }
      } catch (err) {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : 'Não foi possível carregar o acervo musical.'
        );
      } finally {
        if (active) setIsLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, []);

  const currentTaste = data?.taste?.[activeRange] ?? { artists: [], tracks: [] };
  const playlists = data?.playlists ?? [];
  const resolvedProfileUrl =
    data?.profileUrl || spotifyProfileUrl || DEFAULT_SOCIAL_URLS.spotify;

  if (isLoading) {
    return (
      <section aria-label="Carregando Listening" className="space-y-12 py-2">
        <div className="space-y-5">
          <div className="h-3 w-44 bg-neutral-100 animate-pulse" />
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4 md:gap-5">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="space-y-2">
                <div className="aspect-square bg-neutral-100 animate-pulse" />
                <div className="h-2.5 w-3/4 bg-neutral-100 animate-pulse" />
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-4 pt-8 border-t border-neutral-100">
          <div className="h-3 w-36 bg-neutral-100 animate-pulse" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="h-16 bg-neutral-100 animate-pulse" />
            ))}
          </div>
        </div>
      </section>
    );
  }

  if (loadError) {
    return (
      <section aria-label="Listening" className="py-16 text-center">
        <p className="text-xs text-neutral-500">{loadError}</p>
      </section>
    );
  }

  return (
    <section aria-label="Listening — Spotify" className="space-y-14 md:space-y-16">
      {/* 01 — YOUR MUSIC TASTE */}
      <div className="space-y-8">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <h2 className="text-[11px] font-mono uppercase tracking-[0.18em] text-neutral-500">
            01 — YOUR MUSIC TASTE
          </h2>

          <div
            role="tablist"
            aria-label="Período de análise Spotify"
            className="flex items-center gap-5"
          >
            {SPOTIFY_TIME_RANGES.map((range) => {
              const isActive = activeRange === range.id;
              return (
                <button
                  key={range.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveRange(range.id)}
                  className={`text-[11px] tracking-[0.04em] pb-1 border-b transition-colors cursor-pointer ${
                    isActive
                      ? 'text-black border-black font-medium'
                      : 'text-neutral-400 border-transparent hover:text-black'
                  }`}
                >
                  {range.label}
                </button>
              );
            })}
          </div>
        </div>

        {currentTaste.artists.length === 0 && currentTaste.tracks.length === 0 ? (
          <div className="py-12 md:py-16 border border-neutral-100 bg-[#FAFAFA] px-6 text-center space-y-3">
            <p className="text-[13px] text-neutral-500 leading-relaxed max-w-md mx-auto">
              Os artistas e músicas mais ouvidos aparecerão aqui assim que a conta Spotify for
              sincronizada.
            </p>
            {resolvedProfileUrl && (
              <a
                href={resolvedProfileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.14em] text-black hover:opacity-65 transition-opacity"
              >
                <span>Abrir perfil no Spotify</span>
                <ExternalLink className="w-3 h-3 stroke-[1.5]" />
              </a>
            )}
          </div>
        ) : (
          <div className="space-y-12">
            {/* Top Artists */}
            {currentTaste.artists.length > 0 && (
              <div className="space-y-4">
                <p className="text-[11px] uppercase tracking-[0.14em] text-neutral-400">
                  Artistas mais ouvidos
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-x-4 md:gap-x-5 gap-y-6">
                  {currentTaste.artists.slice(0, 10).map((artist) => (
                    <a
                      key={artist.id}
                      href={artist.spotifyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group block min-w-0"
                    >
                      <div className="aspect-square bg-neutral-100 overflow-hidden">
                        {artist.imageUrl ? (
                          <img
                            src={artist.imageUrl}
                            alt={artist.name}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:opacity-85 transition-opacity duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs font-mono text-neutral-400">
                            {artist.name.charAt(0).toUpperCase()}
                          </div>
                        )}
                      </div>
                      <p className="mt-2.5 text-[12px] text-black leading-snug truncate group-hover:opacity-65 transition-opacity">
                        {artist.name}
                      </p>
                      {artist.genres[0] && (
                        <p className="text-[10px] text-neutral-400 truncate capitalize">
                          {artist.genres[0]}
                        </p>
                      )}
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Top Tracks */}
            {currentTaste.tracks.length > 0 && (
              <div className="space-y-4">
                <p className="text-[11px] uppercase tracking-[0.14em] text-neutral-400">
                  Músicas mais ouvidas
                </p>
                <ol className="grid grid-cols-1 md:grid-cols-2 gap-x-10 border-t border-neutral-100">
                  {currentTaste.tracks.slice(0, 10).map((track, idx) => (
                    <li key={track.id} className="border-b border-neutral-100">
                      <a
                        href={track.spotifyUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group py-3 flex items-center gap-3.5 hover:opacity-75 transition-opacity"
                      >
                        <span className="w-5 text-[10px] font-mono text-neutral-400 tabular-nums shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div className="w-10 h-10 bg-neutral-100 overflow-hidden shrink-0">
                          {track.imageUrl ? (
                            <img
                              src={track.imageUrl}
                              alt={track.albumName || track.name}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full bg-neutral-100" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] text-black leading-snug truncate">
                            {track.name}
                          </p>
                          <p className="text-[11px] text-neutral-500 truncate">
                            {track.artists.join(', ')}
                          </p>
                        </div>
                        {track.durationMs > 0 && (
                          <span className="text-[10px] font-mono text-neutral-400 tabular-nums shrink-0">
                            {formatTrackDuration(track.durationMs)}
                          </span>
                        )}
                        <ExternalLink className="w-3.5 h-3.5 stroke-[1.5] text-neutral-300 group-hover:text-black transition-colors shrink-0" />
                      </a>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 02 — MY PLAYLISTS */}
      <div className="pt-10 border-t border-neutral-200 space-y-6">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-[11px] font-mono uppercase tracking-[0.18em] text-neutral-500">
            02 — MY PLAYLISTS
          </h2>
          {playlists.length > 0 && (
            <span className="text-[10px] font-mono text-neutral-400 tabular-nums">
              {playlists.length} {playlists.length === 1 ? 'playlist' : 'playlists'}
            </span>
          )}
        </div>

        {playlists.length === 0 ? (
          <p className="text-[13px] text-neutral-500 leading-relaxed py-4">
            Nenhuma playlist pública disponível no momento.
          </p>
        ) : (
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-10 border-t border-neutral-100">
            {playlists.map((playlist) => (
              <li key={playlist.id} className="border-b border-neutral-100">
                <a
                  href={playlist.spotifyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group py-4 flex items-start gap-4 hover:opacity-75 transition-opacity"
                >
                  <div className="w-16 h-16 bg-neutral-100 overflow-hidden shrink-0">
                    {playlist.imageUrl ? (
                      <img
                        src={playlist.imageUrl}
                        alt={playlist.name}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-xs font-mono text-neutral-400">
                        {playlist.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[13px] font-medium text-black truncate">
                        {playlist.name}
                      </p>
                      <ExternalLink className="w-3.5 h-3.5 stroke-[1.5] text-neutral-300 group-hover:text-black transition-colors shrink-0" />
                    </div>
                    {playlist.description && (
                      <p className="text-[12px] text-neutral-500 leading-relaxed line-clamp-2">
                        {playlist.description}
                      </p>
                    )}
                    <p className="text-[10px] font-mono text-neutral-400 tabular-nums">
                      {playlist.trackCount}{' '}
                      {playlist.trackCount === 1 ? 'faixa' : 'faixas'}
                    </p>
                  </div>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
