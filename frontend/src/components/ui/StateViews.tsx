import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Inbox, RefreshCw } from 'lucide-react';
import { Button } from './Button';
import { Card } from './Card';

export function SkeletonBlock({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`eco-skeleton rounded-md border-[1.5px] border-[#141A17]/30 ${className}`}
    />
  );
}

/** Khung xương tải cho màn hình Dashboard */
export function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Đang tải dữ liệu tổng quan" className="space-y-5">
      <span className="sr-only">Đang tải dữ liệu tổng quan...</span>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[1, 2, 3, 4].map((idx) => (
          <Card key={idx} className="space-y-3">
            <SkeletonBlock className="h-4 w-28" />
            <SkeletonBlock className="h-9 w-36" />
            <SkeletonBlock className="h-3.5 w-44" />
          </Card>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2 space-y-3">
          <SkeletonBlock className="h-5 w-52" />
          <SkeletonBlock className="h-64 w-full" />
        </Card>
        <Card className="space-y-3">
          <SkeletonBlock className="h-5 w-44" />
          <SkeletonBlock className="h-14 w-full" />
          <SkeletonBlock className="h-14 w-full" />
          <SkeletonBlock className="h-14 w-full" />
        </Card>
      </div>
      <Card className="space-y-3">
        <SkeletonBlock className="h-5 w-56" />
        <SkeletonBlock className="h-12 w-full" />
        <SkeletonBlock className="h-12 w-full" />
        <SkeletonBlock className="h-12 w-full" />
      </Card>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Card tone="white" className="py-12 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg border-2 border-[#141A17] bg-[#DCE7E0] shadow-[3px_3px_0px_#141A17]">
        <Inbox className="h-6 w-6 text-[#18382E]" aria-hidden="true" />
      </div>
      <h3 className="mt-4 font-heading text-lg font-bold text-[#141A17]">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-[#18382E]/90">{description}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </Card>
  );
}

export function ErrorState({
  title,
  message,
  code,
  correlationId,
  onRetry,
}: {
  title: string;
  message: string;
  code?: string;
  correlationId?: string;
  onRetry?: () => void;
}) {
  return (
    <Card tone="white" className="border-[#141A17] bg-[#FEE2E2]/45 py-10 text-center" role="alert">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg border-2 border-[#141A17] bg-[#FEE2E2] shadow-[3px_3px_0px_#141A17]">
        <AlertCircle className="h-6 w-6 text-[#7F1D1D]" aria-hidden="true" />
      </div>
      <h3 className="mt-4 font-heading text-lg font-bold text-[#7F1D1D]">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-lg text-sm text-[#141A17]">{message}</p>
      {(code || correlationId) && (
        <div className="mt-3 inline-flex flex-wrap items-center justify-center gap-3 rounded-md border-[1.5px] border-[#141A17] bg-[#FFFFFF] px-3 py-1.5 text-xs font-mono text-[#141A17]">
          {code && <span>Mã lỗi: {code}</span>}
          {correlationId && <span>correlationId: {correlationId}</span>}
        </div>
      )}
      {onRetry && (
        <div className="mt-5 flex justify-center">
          <Button variant="primary" leftIcon={<RefreshCw className="h-4 w-4" />} onClick={onRetry}>
            Thử tải lại
          </Button>
        </div>
      )}
    </Card>
  );
}

export function SuccessState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Card tone="mint" className="flex flex-wrap items-center justify-between gap-4 py-4">
      <div className="flex items-start gap-3">
        <CheckCircle2 className="mt-0.5 h-5 w-5 text-[#18382E] shrink-0" aria-hidden="true" />
        <div>
          <p className="font-heading text-sm font-bold text-[#141A17]">{title}</p>
          <p className="text-xs text-[#141A17]/85">{description}</p>
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </Card>
  );
}
