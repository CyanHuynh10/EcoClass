import { useEffect, useRef } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { Button } from './Button';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
}

/** Hộp thoại xác nhận hành động với hỗ trợ bàn phím (Escape để đóng, focus an toàn) */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Hủy',
  tone = 'primary',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    cancelBtnRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141A17]/50 p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="eco-confirm-title"
        aria-describedby="eco-confirm-desc"
        className="w-full max-w-md rounded-lg border-2 border-[#141A17] bg-[#FFFFFF] shadow-[6px_6px_0px_#141A17] p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {tone === 'danger' && (
              <span className="flex h-9 w-9 items-center justify-center rounded-md border-2 border-[#141A17] bg-[#FEE2E2] text-[#7F1D1D]">
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              </span>
            )}
            <h3 id="eco-confirm-title" className="font-heading text-lg font-bold text-[#141A17]">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Đóng hộp thoại"
            className="rounded-md border-2 border-transparent p-1 text-[#141A17] hover:border-[#141A17] hover:bg-[#DCE7E0] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p id="eco-confirm-desc" className="mt-3 text-sm leading-relaxed text-[#141A17]/90">
          {description}
        </p>

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            className="inline-flex items-center justify-center rounded-md border-2 border-[#141A17] bg-[#FFFFFF] px-4 py-2 font-heading text-sm font-semibold text-[#141A17] shadow-[3px_3px_0px_#141A17] hover:bg-[#DCE7E0] eco-interactive-sm cursor-pointer"
          >
            {cancelLabel}
          </button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
