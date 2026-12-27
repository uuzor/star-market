import { useState } from 'react';

interface MarketThumbProps {
  imageUrl?: string;
  monogram?: string;
  bg?: string;
  alt: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<MarketThumbProps['size']>, string> = {
  xs: 'w-7 h-7 rounded-md text-[10px]',
  sm: 'w-9 h-9 rounded-lg text-[11px]',
  md: 'w-10 h-10 rounded-lg text-xs',
  lg: 'w-14 h-14 rounded-xl text-sm',
};

export function MarketThumb({
  imageUrl,
  monogram,
  bg = '#1652F0',
  alt,
  size = 'md',
  className = '',
}: MarketThumbProps) {
  const [imgError, setImgError] = useState(false);
  const fallbackLabel =
    monogram ||
    alt
      .split(' ')
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase();

  if (imageUrl && !imgError) {
    return (
      <img
        src={imageUrl}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className={`${SIZE_CLASSES[size]} object-cover shrink-0 bg-[#F4F5F7] dark:bg-[#16222E] ring-1 ring-black/5 dark:ring-white/10 ${className}`}
      />
    );
  }

  return (
    <div
      style={{ backgroundColor: bg }}
      aria-label={alt}
      className={`${SIZE_CLASSES[size]} shrink-0 flex items-center justify-center font-bold tracking-tight text-white select-none ring-1 ring-black/5 dark:ring-white/10 ${className}`}
    >
      {fallbackLabel}
    </div>
  );
}
