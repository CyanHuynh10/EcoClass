import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'danger' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[#18382E] text-[#FFFFFF] border-2 border-[#141A17] shadow-[3px_3px_0px_#141A17] hover:bg-[#1E473B] eco-interactive-sm',
  accent:
    'bg-[#A5E8C5] text-[#141A17] border-2 border-[#141A17] shadow-[3px_3px_0px_#141A17] hover:bg-[#91DFB6] eco-interactive-sm',
  secondary:
    'bg-[#FFFFFF] text-[#141A17] border-2 border-[#141A17] shadow-[3px_3px_0px_#141A17] hover:bg-[#DCE7E0] eco-interactive-sm',
  danger:
    'bg-[#FEE2E2] text-[#7F1D1D] border-2 border-[#141A17] shadow-[3px_3px_0px_#141A17] hover:bg-[#FECACA] eco-interactive-sm',
  ghost:
    'bg-transparent text-[#141A17] border-2 border-transparent hover:border-[#141A17] hover:bg-[#DCE7E0]',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-xs gap-1.5',
  md: 'px-4 py-2 text-sm gap-2',
  lg: 'px-5 py-2.5 text-base gap-2',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  leftIcon,
  rightIcon,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading;

  return (
    <button
      type={type}
      disabled={isDisabled}
      className={`inline-flex items-center justify-center rounded-md font-heading font-semibold tracking-tight cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" /> : leftIcon}
      <span>{children}</span>
      {!loading && rightIcon}
    </button>
  );
}
