import { useCallback, useState, type ReactNode } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import type { AlertVariant } from './Alert';
import { ToastContext, type ToastItem } from './toastContext';

const VARIANT_BG: Record<AlertVariant, string> = {
  info: 'bg-[#FFFFFF] text-[#141A17]',
  success: 'bg-[#A5E8C5] text-[#141A17]',
  warning: 'bg-[#FEF0C7] text-[#78350F]',
  error: 'bg-[#FEE2E2] text-[#7F1D1D]',
};

function ToastIcon({ variant }: { variant: AlertVariant }) {
  switch (variant) {
    case 'success':
      return <CheckCircle2 className="h-4 w-4 text-[#18382E] shrink-0" aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className="h-4 w-4 text-[#78350F] shrink-0" aria-hidden="true" />;
    case 'error':
      return <AlertCircle className="h-4 w-4 text-[#7F1D1D] shrink-0" aria-hidden="true" />;
    default:
      return <Info className="h-4 w-4 text-[#18382E] shrink-0" aria-hidden="true" />;
  }
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4500);
    },
    [],
  );

  return (
    <ToastContext.Provider value={{ pushToast, dismissToast }}>
      {children}
      <div
        aria-live="polite"
        aria-label="Thông báo hệ thống"
        className="fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0 pointer-events-none"
      >
        {toasts.map((item) => (
          <div
            key={item.id}
            role={item.variant === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto rounded-lg border-2 border-[#141A17] shadow-[4px_4px_0px_#141A17] p-3.5 flex items-start gap-2.5 ${VARIANT_BG[item.variant]}`}
          >
            <span className="mt-0.5">
              <ToastIcon variant={item.variant} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-heading text-sm font-bold leading-snug">{item.title}</p>
              {item.description && (
                <p className="mt-0.5 text-xs leading-relaxed opacity-90">{item.description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(item.id)}
              aria-label="Đóng thông báo"
              className="rounded p-1 hover:bg-[#141A17]/10 cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
