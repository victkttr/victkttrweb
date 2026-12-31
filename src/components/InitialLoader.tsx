export type BootLoaderStage = 'loading' | 'exiting' | 'done';

interface InitialLoaderProps {
  stage: BootLoaderStage;
}

/**
 * Pure white (#FFFFFF) initial loading overlay with a single centered
 * 32px, 2px-stroke black (#000000) circular spinner.
 */
export function InitialLoader({ stage }: InitialLoaderProps) {
  if (stage === 'done') return null;

  const isExiting = stage === 'exiting';

  return (
    <div
      data-testid="initial-loader"
      data-stage={stage}
      role="status"
      aria-live="polite"
      aria-busy={!isExiting}
      aria-label="Carregando"
      className={`fixed inset-0 z-[60] bg-[#FFFFFF] flex items-center justify-center transition-opacity duration-300 ease-out ${
        isExiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <svg
        width="32"
        height="32"
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="w-8 h-8 victkttr-spinner"
      >
        <circle
          cx="16"
          cy="16"
          r="14"
          stroke="#000000"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="66 22"
        />
      </svg>
    </div>
  );
}
