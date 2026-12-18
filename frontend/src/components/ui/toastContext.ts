import { createContext, useContext } from 'react';
import type { AlertVariant } from './Alert';

export interface ToastItem {
  id: string;
  variant: AlertVariant;
  title: string;
  description?: string;
}

export interface ToastContextValue {
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast phải được gọi bên trong ToastProvider');
  }
  return ctx;
}
