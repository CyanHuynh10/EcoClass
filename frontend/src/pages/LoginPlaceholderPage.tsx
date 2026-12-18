import { Link } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { Alert, Button, Card, EcoClassLogo, StatusBadge } from '../components/ui';

/**
 * Route /login theo Sitemap info.md mục 5.
 * Theo yêu cầu Phase 07: chỉ dựng route infrastructure và placeholder trung thực,
 * chưa xây màn hình Login đầy đủ hoặc xác thực AWS trước khi Design System & Dashboard được duyệt.
 */
export function LoginPlaceholderPage() {
  return (
    <div className="flex min-h-screen items-center justify-center eco-canvas-grid p-4">
      <div className="w-full max-w-lg space-y-4">
        <div className="flex justify-center">
          <EcoClassLogo size="lg" />
        </div>

        <Card className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-heading text-xl font-bold text-[#141A17]">Đăng nhập quản trị</h1>
            <StatusBadge
              tone="sage"
              label="Giữ chỗ Phase 08"
              icon={<ShieldCheck className="h-3.5 w-3.5" />}
            />
          </div>

          <Alert variant="info" title="Chưa triển khai biểu mẫu đăng nhập ở Phase 07">
            Phiên xác thực quản trị (Cookie <code className="font-mono text-xs">HttpOnly/Secure</code>,{' '}
            <code className="font-mono text-xs">Origin</code> và <code className="font-mono text-xs">X-CSRF-Token</code>)
            thuộc phạm vi Phase 08 (UI) và Phase 09 (tích hợp AWS). Trong Phase 07, hệ thống chạy độc lập ở Mock Mode để duyệt Design System và Dashboard.
          </Alert>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <Link to="/">
              <Button variant="primary" leftIcon={<ArrowLeft className="h-4 w-4" />}>
                Vào Dashboard (Mock Mode)
              </Button>
            </Link>
            <Link to="/design-system">
              <Button variant="secondary">Xem Design System</Button>
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
