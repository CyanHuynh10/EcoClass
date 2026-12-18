import type { ComponentType } from 'react';
import {
  CalendarClock,
  FlaskConical,
  LayoutDashboard,
  LogIn,
  Palette,
  School,
  ScrollText,
  Settings,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';

export interface NavItem {
  path: string;
  label: string;
  title: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
  phase: 'Phase 07' | 'Phase 08';
}

/** Danh mục điều hướng chính khớp Sitemap info.md mục 5 */
export const MAIN_NAV_ITEMS: readonly NavItem[] = [
  {
    path: '/',
    label: 'Tổng quan',
    title: 'Tổng quan năng lượng',
    description: 'Giám sát KPI điện năng ước tính, so sánh Baseline và trạng thái phòng học.',
    icon: LayoutDashboard,
    phase: 'Phase 07',
  },
  {
    path: '/classrooms',
    label: 'Phòng học',
    title: 'Quản lý phòng học',
    description: 'Danh sách phòng học, thiết bị và công suất định mức (triển khai đầy đủ tại Phase 08).',
    icon: School,
    phase: 'Phase 08',
  },
  {
    path: '/schedules',
    label: 'Lịch học',
    title: 'Quản lý lịch học',
    description: 'Lịch học một lần, lặp hằng tuần và chống trùng lịch (triển khai tại Phase 08).',
    icon: CalendarClock,
    phase: 'Phase 08',
  },
  {
    path: '/control',
    label: 'Điều khiển',
    title: 'Điều khiển thiết bị',
    description: 'Override thủ công có thời hạn theo phòng/thiết bị và theo dõi ACK (triển khai tại Phase 08).',
    icon: SlidersHorizontal,
    phase: 'Phase 08',
  },
  {
    path: '/energy',
    label: 'Năng lượng',
    title: 'Thống kê năng lượng',
    description: 'Truy vấn báo cáo ngày/tuần/tháng bất đồng bộ và xuất CSV (triển khai tại Phase 08).',
    icon: Zap,
    phase: 'Phase 08',
  },
  {
    path: '/activity',
    label: 'Nhật ký',
    title: 'Nhật ký hoạt động',
    description: 'Tìm kiếm sự kiện hệ thống và danh sách cảnh báo WARNING/ERROR (triển khai tại Phase 08).',
    icon: ScrollText,
    phase: 'Phase 08',
  },
  {
    path: '/simulation',
    label: 'Mô phỏng',
    title: 'Mô phỏng kịch bản',
    description: 'Khởi chạy phiên demo 1x/10x tách scope và điều chỉnh hiện diện (triển khai tại Phase 08).',
    icon: FlaskConical,
    phase: 'Phase 08',
  },
  {
    path: '/settings',
    label: 'Cài đặt',
    title: 'Cài đặt hệ thống',
    description: 'Cấu hình thời gian chờ vắng mặt và thời lượng override mặc định (triển khai tại Phase 08).',
    icon: Settings,
    phase: 'Phase 08',
  },
];

/** Mục phụ trợ nghiệm thu Phase 07 & lối vào route /login theo Sitemap */
export const SECONDARY_NAV_ITEMS: readonly NavItem[] = [
  {
    path: '/design-system',
    label: 'Design System',
    title: 'Thư viện Design System',
    description: 'Bản duyệt Eco-Neobrutalism, logo đề xuất, typography, bảng màu và thành phần UI (Phase 07).',
    icon: Palette,
    phase: 'Phase 07',
  },
  {
    path: '/login',
    label: 'Đăng nhập',
    title: 'Đăng nhập quản trị',
    description: 'Khung route xác thực quản trị viên (triển khai đầy đủ tại Phase 08 sau duyệt UI Foundation).',
    icon: LogIn,
    phase: 'Phase 08',
  },
];

export function resolveRouteMeta(pathname: string): { title: string; subtitle: string } {
  if (pathname.startsWith('/classrooms/') && pathname !== '/classrooms/') {
    const roomId = decodeURIComponent(pathname.replace('/classrooms/', ''));
    return {
      title: `Chi tiết phòng ${roomId}`,
      subtitle: 'Route chi tiết phòng học, thiết bị và lịch học (Phase 08)',
    };
  }

  const all = [...MAIN_NAV_ITEMS, ...SECONDARY_NAV_ITEMS];
  const matched = all.find((item) => item.path === pathname);
  if (matched) {
    return { title: matched.title, subtitle: matched.description };
  }

  return {
    title: 'Không tìm thấy trang',
    subtitle: 'Đường dẫn không nằm trong Sitemap EcoClass.',
  };
}
