import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAppContext } from '../../context/appContext';
import { Card, EcoClassLogo, SkeletonBlock } from '../ui';

/**
 * Route guard bảo vệ các màn hình vận hành theo OpenAPI Contract (/auth/session).
 * Lưu ý: Ở Mock Mode, guard này chỉ mô phỏng luồng UX, không thay thế xác thực backend AWS.
 */
export function RequireAuth() {
  const { authStatus } = useAppContext();
  const location = useLocation();

  if (authStatus === 'checking') {
    return (
      <div
        role="status"
        aria-label="Đang kiểm tra phiên đăng nhập"
        className="flex min-h-screen items-center justify-center eco-canvas-grid p-6"
      >
        <Card className="w-full max-w-sm space-y-4 text-center">
          <div className="flex justify-center">
            <EcoClassLogo size="md" />
          </div>
          <p className="font-heading text-sm font-bold text-[#18382E]">
            Đang xác minh phiên làm việc...
          </p>
          <SkeletonBlock className="h-3 w-full" />
          <SkeletonBlock className="h-3 w-2/3 mx-auto" />
        </Card>
      </div>
    );
  }

  if (authStatus !== 'authenticated') {
    const redirectTarget = `${location.pathname}${location.search}`;
    return (
      <Navigate
        to="/login"
        replace
        state={{
          from: redirectTarget,
          reason: authStatus === 'expired' ? 'expired' : 'required',
        }}
      />
    );
  }

  return <Outlet />;
}
