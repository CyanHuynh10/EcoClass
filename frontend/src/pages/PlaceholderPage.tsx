import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Construction, Layers } from 'lucide-react';
import { Alert, Button, Card, StatusBadge } from '../components/ui';

export interface PlaceholderPageProps {
  routePath: string;
  screenName: string;
  plannedScope: string;
  contractEndpoints: string[];
}

/**
 * Màn hình giữ chỗ trung thực cho các route thuộc Phase 08.
 * Không triển khai nghiệp vụ trước khi Cyan duyệt Design System & Dashboard (Phase 07).
 */
export function PlaceholderPage({
  routePath,
  screenName,
  plannedScope,
  contractEndpoints,
}: PlaceholderPageProps) {
  const params = useParams<{ roomId?: string }>();
  const resolvedPath = params.roomId
    ? routePath.replace(':roomId', params.roomId)
    : routePath;

  return (
    <div className="space-y-5">
      <Alert
        variant="info"
        title="Hạ tầng tuyến đường Phase 07 — Chờ phê duyệt trước khi triển khai Phase 08"
      >
        Màn hình <strong>{screenName}</strong> đã được định tuyến đúng Sitemap (
        <code className="rounded bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-xs">{resolvedPath}</code>
        ). Toàn bộ chức năng nghiệp vụ sẽ được phát triển ở Phase 08 sau khi Design System và Dashboard được duyệt.
      </Alert>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-lg border-2 border-[#141A17] bg-[#DCE7E0] shadow-[3px_3px_0px_#141A17]">
              <Construction className="h-5 w-5 text-[#18382E]" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-heading text-lg font-bold text-[#141A17]">{screenName}</h2>
              <p className="text-xs text-[#18382E]">Tuyến đường hiện hành: {resolvedPath}</p>
            </div>
          </div>
          <StatusBadge
            tone="sage"
            label="Giữ chỗ Phase 08"
            icon={<Layers className="h-3.5 w-3.5" />}
          />
        </div>

        <p className="text-sm leading-relaxed text-[#141A17]/90">{plannedScope}</p>

        <div className="rounded-md border-2 border-[#141A17] bg-[#F3F5F4] p-3.5">
          <p className="font-heading text-xs font-bold uppercase tracking-wide text-[#18382E]">
            Nhóm API Contract dự kiến tích hợp
          </p>
          <ul className="mt-2 space-y-1 font-mono text-xs text-[#141A17]">
            {contractEndpoints.map((ep) => (
              <li key={ep}>• {ep}</li>
            ))}
          </ul>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Link to="/">
            <Button variant="primary" leftIcon={<ArrowLeft className="h-4 w-4" />}>
              Quay về Tổng quan (Dashboard)
            </Button>
          </Link>
          <Link to="/design-system">
            <Button variant="secondary">Xem Design System (Duyệt Phase 07)</Button>
          </Link>
        </div>
      </Card>
    </div>
  );
}
