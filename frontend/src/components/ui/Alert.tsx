import type { ReactNode } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';

export type AlertVariant = 'info' | 'success' | 'warning' | 'error';

export interface AlertProps {
  variant?: AlertVariant;
  title: string;
  children?: ReactNode;
  correlationId?: string;
  action?: ReactNode;
  className?: string;
}

const ALERT_STYLES: Record<AlertVariant, { container: string; icon: ReactNode; role: 'status' | 'alert' }> = {
  info: {
    container: 'bg-[#DCE7E0] text-[#141A17]',
    icon: <Info className="h-5 w-5 text-[#18382E]" />,
    role: 'status',
  },
  success: {
    container: 'bg-[#A5E8C5] text-[#141A17]',
    icon: <CheckCircle2 className="h-5 w-5 text-[#18382E]" />,
    role: 'status',
  },
  warning: {
    container: 'bg-[#FEF0C7] text-[#78350F]',
    icon: <AlertTriangle className="h-5 w-5 text-[#78350F]" />,
    role: 'alert',
  },
  error: {
    container: 'bg-[#FEE2E2] text-[#7F1D1D]',
    icon: <AlertCircle className="h-5 w-5 text-[#7F1D1D]" />,
    role: 'alert',
  },
};

/** Inline alert phong cách Eco-Neobrutalism */
export function Alert({
  variant = 'info',
  title,
  children,
  correlationId,
  action,
  className = '',
}: AlertProps) {
  const style = ALERT_STYLES[variant];

  return (
    <div
      role={style.role}
      className={`rounded-lg border-2 border-[#141A17] shadow-[3px_3px_0px_#141A17] p-4 flex items-start gap-3 ${style.container} ${className}`}
    >
      <span className="mt-0.5 shrink-0" aria-hidden="true">
        {style.icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-heading text-sm font-bold leading-snug">{title}</p>
        {children && <div className="mt-1 text-sm leading-relaxed">{children}</div>}
        {correlationId && (
          <p className="mt-1.5 text-xs font-mono opacity-85">
            Mã đối chiếu (correlationId): <span>{correlationId}</span>
          </p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
