import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  Layers,
  LogOut,
  Menu,
  UserCheck,
  X,
} from 'lucide-react';
import { APP_DEFAULTS } from '../../config/env';
import { useAppContext } from '../../context/appContext';
import { MAIN_NAV_ITEMS, resolveRouteMeta, SECONDARY_NAV_ITEMS, type NavItem } from '../../routes/sitemap';
import { Button, EcoClassLogo, StatusBadge, useToast } from '../ui';

function SidebarLink({
  item,
  collapsed,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.path}
      end={item.path === '/'}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        `group flex items-center gap-3 rounded-md border-2 px-3 py-2 text-sm font-heading font-semibold transition-all ${
          collapsed ? 'justify-center px-2' : ''
        } ${
          isActive
            ? 'border-[#141A17] bg-[#18382E] text-[#FFFFFF] shadow-[3px_3px_0px_#141A17]'
            : 'border-transparent text-[#141A17] hover:border-[#141A17] hover:bg-[#DCE7E0]'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <Icon
            className={`h-4 w-4 shrink-0 ${
              isActive ? 'text-[#A5E8C5]' : 'text-[#18382E]'
            }`}
            aria-hidden="true"
          />
          {!collapsed && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
        </>
      )}
    </NavLink>
  );
}

/** Khung ứng dụng chính với sidebar thu gọn, điều hướng theo Sitemap và vùng nội dung cuộn độc lập */
export function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { adapter, scope, session, logout } = useAppContext();
  const { pushToast } = useToast();

  const meta = resolveRouteMeta(location.pathname);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && drawerOpen) {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
      pushToast({
        variant: 'info',
        title: 'Đã đăng xuất',
        description: 'Phiên làm việc đã được thu hồi.',
      });
      navigate('/login', { replace: true });
    } finally {
      setLoggingOut(false);
    }
  };

  const isMock = adapter.mode === 'mock';
  const isDemoScope = scope.startsWith('DEMO:');

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#F3F5F4] text-[#141A17]">
      {/* Liên kết bỏ qua điều hướng cho bàn phím / trình đọc màn hình */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:border-2 focus:border-[#141A17] focus:bg-[#A5E8C5] focus:px-3 focus:py-2 focus:font-heading focus:text-sm focus:font-bold focus:text-[#141A17] focus:shadow-[3px_3px_0px_#141A17]"
      >
        Chuyển đến nội dung chính
      </a>

      {/* Sidebar Desktop có thể thu gọn */}
      <aside
        aria-label="Thanh điều hướng chính"
        className={`hidden lg:flex lg:flex-col shrink-0 border-r-2 border-[#141A17] bg-[#FFFFFF] transition-[width] duration-150 ${
          collapsed ? 'w-[78px]' : 'w-[252px]'
        }`}
      >
        <div
          className={`flex h-16 items-center border-b-2 border-[#141A17] px-3 ${
            collapsed ? 'justify-center' : 'justify-between'
          }`}
        >
          <NavLink to="/" aria-label="Về trang Tổng quan EcoClass" className="rounded-md">
            <EcoClassLogo iconOnly={collapsed} size="sm" />
          </NavLink>
          {!collapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-expanded={!collapsed}
              aria-label="Thu gọn thanh điều hướng"
              className="rounded-md border-2 border-[#141A17] bg-[#F3F5F4] p-1.5 text-[#141A17] shadow-[2px_2px_0px_#141A17] hover:bg-[#DCE7E0] eco-interactive-sm cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {collapsed && (
          <div className="flex justify-center border-b-2 border-[#141A17]/20 py-2">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-expanded={!collapsed}
              aria-label="Mở rộng thanh điều hướng"
              className="rounded-md border-2 border-[#141A17] bg-[#F3F5F4] p-1.5 text-[#141A17] shadow-[2px_2px_0px_#141A17] hover:bg-[#DCE7E0] eco-interactive-sm cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        <nav className="flex-1 overflow-y-auto p-3 space-y-1" aria-label="Điều hướng Sitemap">
          {MAIN_NAV_ITEMS.map((item) => (
            <SidebarLink key={item.path} item={item} collapsed={collapsed} />
          ))}

          <div className="my-3 border-t-2 border-[#141A17]/15 pt-3 space-y-1">
            {!collapsed && (
              <p className="px-3 pb-1 text-[11px] font-heading font-bold uppercase tracking-wider text-[#18382E]/70">
                Tham chiếu UI
              </p>
            )}
            {SECONDARY_NAV_ITEMS.map((item) => (
              <SidebarLink key={item.path} item={item} collapsed={collapsed} />
            ))}
          </div>
        </nav>

        <div className="border-t-2 border-[#141A17] bg-[#DCE7E0]/60 px-3 py-2.5 text-xs text-[#18382E]">
          {!collapsed ? (
            <div className="space-y-2">
              {session && (
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5 font-heading font-bold text-[#141A17]">
                    <UserCheck className="h-3.5 w-3.5 shrink-0 text-[#18382E]" aria-hidden="true" />
                    <span className="truncate">{session.username}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    disabled={loggingOut}
                    aria-label="Đăng xuất"
                    className="inline-flex items-center gap-1 rounded border-[1.5px] border-[#141A17] bg-[#FFFFFF] px-2 py-0.5 text-[11px] font-heading font-semibold text-[#141A17] hover:bg-[#FEE2E2] hover:text-[#7F1D1D] cursor-pointer disabled:opacity-50"
                  >
                    <LogOut className="h-3 w-3" aria-hidden="true" />
                    Đăng xuất
                  </button>
                </div>
              )}
              <p className="text-[11px] opacity-85">
                {isMock ? 'Mock Mode · Dữ liệu mô phỏng local' : 'AWS Mode · REST API'}
              </p>
            </div>
          ) : (
            session && (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  disabled={loggingOut}
                  title="Đăng xuất"
                  aria-label="Đăng xuất"
                  className="rounded-md border-2 border-[#141A17] bg-[#FFFFFF] p-1.5 text-[#141A17] hover:bg-[#FEE2E2] hover:text-[#7F1D1D] cursor-pointer"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )
          )}
        </div>
      </aside>

      {/* Ngăn kéo điều hướng cho cửa sổ hẹp (< 1024px) */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden bg-[#141A17]/50"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <aside
            aria-label="Thanh điều hướng di động"
            className="flex h-full w-[264px] max-w-[85vw] flex-col border-r-2 border-[#141A17] bg-[#FFFFFF] shadow-[6px_0px_0px_#141A17]"
          >
            <div className="flex h-16 items-center justify-between border-b-2 border-[#141A17] px-4">
              <EcoClassLogo size="sm" />
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Đóng thanh điều hướng"
                className="rounded-md border-2 border-[#141A17] bg-[#F3F5F4] p-1.5 text-[#141A17] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {MAIN_NAV_ITEMS.map((item) => (
                <SidebarLink
                  key={item.path}
                  item={item}
                  collapsed={false}
                  onNavigate={() => setDrawerOpen(false)}
                />
              ))}
              <div className="my-3 border-t-2 border-[#141A17]/15 pt-3 space-y-1">
                <p className="px-3 pb-1 text-[11px] font-heading font-bold uppercase tracking-wider text-[#18382E]/70">
                  Tham chiếu UI
                </p>
                {SECONDARY_NAV_ITEMS.map((item) => (
                  <SidebarLink
                    key={item.path}
                    item={item}
                    collapsed={false}
                    onNavigate={() => setDrawerOpen(false)}
                  />
                ))}
              </div>
            </nav>
            {session && (
              <div className="border-t-2 border-[#141A17] bg-[#DCE7E0]/60 p-3">
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  leftIcon={<LogOut className="h-3.5 w-3.5" />}
                  loading={loggingOut}
                  onClick={() => {
                    setDrawerOpen(false);
                    void handleLogout();
                  }}
                >
                  Đăng xuất ({session.username})
                </Button>
              </div>
            )}
          </aside>
        </div>
      )}

      {/* Cột nội dung chính */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b-2 border-[#141A17] bg-[#FFFFFF] px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Mở menu điều hướng"
              aria-expanded={drawerOpen}
              className="lg:hidden rounded-md border-2 border-[#141A17] bg-[#F3F5F4] p-2 text-[#141A17] shadow-[2px_2px_0px_#141A17] cursor-pointer"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="font-heading text-lg font-bold leading-tight text-[#141A17] truncate">
                {meta.title}
              </h1>
              <p className="hidden sm:block text-xs text-[#18382E]/85 truncate">
                {meta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              tone={isMock ? 'mint' : 'forest'}
              label={isMock ? 'Mock Mode' : 'AWS Mode'}
              icon={<Database className="h-3.5 w-3.5" />}
              title={
                isMock
                  ? 'Đang chạy độc lập bằng dữ liệu mô phỏng local (không kết nối AWS)'
                  : 'Cấu hình kết nối API AWS (không tự fallback sang Mock)'
              }
            />
            <StatusBadge
              tone={isDemoScope ? 'warning' : 'sage'}
              label={`Scope: ${scope}`}
              icon={<Layers className="h-3.5 w-3.5" />}
            />
            <span className="hidden md:inline-flex items-center gap-1.5 rounded-md border-[1.5px] border-[#141A17]/35 bg-[#F3F5F4] px-2.5 py-0.5 text-xs font-medium text-[#18382E]">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {APP_DEFAULTS.DISPLAY_TIMEZONE}
            </span>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 overflow-y-auto eco-canvas-grid p-4 sm:p-6 focus:outline-none"
        >
          <div className="mx-auto max-w-[1380px] min-w-0">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
