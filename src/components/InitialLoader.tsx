import { VictkttrEmblem } from './VictkttrEmblem';

export type BootLoaderStage = 'loading' | 'exiting' | 'done';

interface InitialLoaderProps {
  stage: BootLoaderStage;
  progress: number;
}

/**
 * Minimalist editorial initial loading screen for the public victkttr site.
 * Covers the viewport until critical profile, gallery, and above-the-fold media
 * are ready, then fades out smoothly without blocking subsequent navigation.
 */
export function InitialLoader({ stage, progress }: InitialLoaderProps) {
  if (stage === 'done') return null;

  const clamped = Math.max(0, Math.min(100, Math.round(progress)));
  const isExiting = stage === 'exiting';

  return (
    <div
      data-testid="initial-loader"
      data-stage={stage}
      role="status"
      aria-live="polite"
      aria-busy={!isExiting}
      aria-label="Carregando victkttr"
      className={`fixed inset-0 z-[60] bg-[#060606] text-white flex flex-col items-center justify-center select-none transition-opacity duration-500 ease-out ${
        isExiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div
        className={`flex flex-col items-center gap-7 transition-transform duration-500 ease-out ${
          isExiting ? 'scale-[0.985]' : 'scale-100'
        }`}
      >
        <div className="victkttr-boot-emblem">
          <VictkttrEmblem size={60} className="h-[60px] w-auto" />
        </div>

        <div className="flex flex-col items-center gap-3.5">
          <span className="text-[10px] font-medium tracking-[0.34em] uppercase text-neutral-400 pl-[0.34em]">
            victkttr
          </span>

          <div
            aria-hidden="true"
            className="w-32 sm:w-40 h-px bg-white/15 overflow-hidden"
          >
            <div
              className="h-full w-full origin-left bg-white/85 transition-transform duration-300 ease-out"
              style={{ transform: `scaleX(${clamped / 100})` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
