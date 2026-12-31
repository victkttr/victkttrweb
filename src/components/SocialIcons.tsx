import type { SocialLinkItem, SocialPlatformId } from '../lib/socialLinks';

export function SocialBrandIcon({
  platform,
  className = 'w-3.5 h-3.5',
}: {
  platform: SocialPlatformId;
  className?: string;
}) {
  switch (platform) {
    case 'instagram':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <rect
            x="2.75"
            y="2.75"
            width="18.5"
            height="18.5"
            rx="5.25"
            stroke="currentColor"
            strokeWidth="1.9"
          />
          <circle cx="12" cy="12" r="4.2" stroke="currentColor" strokeWidth="1.9" />
          <circle cx="17.4" cy="6.6" r="1.15" fill="currentColor" />
        </svg>
      );
    case 'spotify':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path d="M12 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10S17.523 2 12 2zm4.586 14.424a.624.624 0 0 1-.857.207c-2.348-1.435-5.304-1.76-8.785-.964a.624.624 0 1 1-.277-1.216c3.809-.87 7.076-.496 9.713 1.115a.624.624 0 0 1 .206.858zm1.224-2.722a.78.78 0 0 1-1.072.257c-2.687-1.652-6.785-2.131-9.965-1.166a.78.78 0 0 1-.973-.519.781.781 0 0 1 .519-.973c3.632-1.102 8.147-.568 11.234 1.329a.78.78 0 0 1 .257 1.072zm.105-2.835C14.692 8.95 9.375 8.775 6.297 9.71a.936.936 0 1 1-.543-1.792c3.532-1.072 9.404-.865 13.115 1.338a.936.936 0 0 1-.954 1.611z" />
        </svg>
      );
    case 'tiktok':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64c.3 0 .59.04.88.13V9.4c-.33-.04-.66-.06-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1.04-.1z" />
        </svg>
      );
    case 'pinterest':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path d="M12.017 2C6.486 2 2 6.486 2 12.017c0 4.242 2.636 7.868 6.357 9.327-.088-.792-.167-2.008.035-2.873.182-.78 1.176-4.985 1.176-4.985s-.3-.6-.3-1.488c0-1.394.808-2.435 1.814-2.435.855 0 1.268.642 1.268 1.412 0 .86-.548 2.146-.831 3.338-.236.998.5 1.812 1.485 1.812 1.783 0 3.153-1.88 3.153-4.593 0-2.401-1.725-4.08-4.189-4.08-2.854 0-4.529 2.141-4.529 4.354 0 .862.332 1.787.746 2.289a.3.3 0 0 1 .069.288c-.076.316-.245.998-.278 1.137-.044.183-.145.222-.335.134-1.25-.582-2.031-2.408-2.031-3.876 0-3.156 2.293-6.054 6.612-6.054 3.471 0 6.169 2.474 6.169 5.779 0 3.449-2.174 6.224-5.192 6.224-1.014 0-1.967-.527-2.293-1.15l-.624 2.378c-.226.869-.835 1.958-1.244 2.621.937.29 1.931.446 2.962.446 5.531 0 10.017-4.486 10.017-10.017C22.034 6.486 17.548 2 12.017 2z" />
        </svg>
      );
  }
}

export function SocialIconRow({
  links,
  size = 'md',
  className = '',
}: {
  links: SocialLinkItem[];
  size?: 'sm' | 'md';
  className?: string;
}) {
  const buttonClass =
    size === 'sm'
      ? 'w-6 h-6'
      : 'w-8 h-8';
  const iconClass =
    size === 'sm'
      ? 'w-3 h-3'
      : 'w-[15px] h-[15px]';

  return (
    <div className={`flex items-center gap-2 ${className}`} aria-label="Redes sociais">
      {links.map((link) => (
        <a
          key={link.id}
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={link.label}
          title={link.label}
          className={`${buttonClass} rounded-full border border-neutral-200 bg-white text-neutral-800 hover:bg-black hover:text-white hover:border-black transition-colors duration-200 flex items-center justify-center shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black`}
        >
          <SocialBrandIcon platform={link.id} className={iconClass} />
        </a>
      ))}
    </div>
  );
}
