interface VictkttrEmblemProps {
  size?: number;
  className?: string;
}

const V_LOGO_ASPECT_RATIO = 270 / 317;

/**
 * Exclusive metallic V emblem for victkttr (transparent background).
 */
export function VictkttrEmblem({ size = 28, className = '' }: VictkttrEmblemProps) {
  const computedWidth = Math.max(12, Math.round(size * V_LOGO_ASPECT_RATIO));

  return (
    <img
      src="/assets/victkttr-v-logo.png"
      alt=""
      aria-hidden="true"
      width={computedWidth}
      height={size}
      decoding="async"
      draggable={false}
      className={`block object-contain select-none pointer-events-none shrink-0 ${className}`.trim()}
    />
  );
}
