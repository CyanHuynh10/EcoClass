import type { HTMLAttributes, ReactNode } from 'react';

export type CardTone = 'white' | 'sage' | 'mint' | 'forest';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  tone?: CardTone;
  padded?: boolean;
}

const TONE_CLASSES: Record<CardTone, string> = {
  white: 'bg-[#FFFFFF] text-[#141A17]',
  sage: 'bg-[#DCE7E0] text-[#141A17]',
  mint: 'bg-[#A5E8C5] text-[#141A17]',
  forest: 'bg-[#18382E] text-[#FFFFFF]',
};

export function Card({
  tone = 'white',
  padded = true,
  className = '',
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={`rounded-lg eco-surface ${TONE_CLASSES[tone]} ${padded ? 'p-5' : ''} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  subtitle,
  action,
  className = '',
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-start justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        <h2 className="font-heading text-base font-bold leading-snug text-[#141A17]">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-[#18382E]/80">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
