import type { ComponentType } from 'react';
import {
  CalendarClock,
  FlaskConical,
  LayoutDashboard,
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
}

/** Danh mục điều hướng chính khớp Sitemap info.md mục 5 */
export const MAIN_NAV_ITEMS: readonly NavItem[] = [
  {
    path: '/',
    label: 'Tổng quan',
    title: 'Tổng quan năng lượng',
    description: 'Giám sát KPI điện năng ước tính, so sánh Baseline và trạng thái phòng học.',
    icon: LayoutDashboard,
  },
  {
    path: '/classrooms',
    label: 'Phòng học',
    title: 'Quản lý phòng học',
    description: 'Danh sách phòng học, thiết bị, công suất định mức và trạng thái vận hành.',
    icon: School,
  },
  {
    path: '/schedules',
    label: 'Lịch học',
    title: 'Quản lý lịch học',
    description: 'Lịch học một lần, lặp hằng tuần theo Asia/Ho_Chi_Minh và phát hiện trùng lịch.',
    icon: CalendarClock,
  },
  {
    path: '/control',
    label: 'Điều khiển',
    title: 'Điều khiển thiết bị',
    description: 'Override thủ công có thời hạn theo phòng/thiết bị, theo dõi Desired/Reported và ACK.',
    icon: SlidersHorizontal,
  },
  {
    path: '/energy',
    label: 'Năng lượng',
    title: 'Thống kê năng lượng',
    description: 'Tạo báo cáo bất đồng bộ theo ngày/tuần/tháng (tối đa 90 ngày) và xuất CSV.',
    icon: Zap,
  },
  {
    path: '/activity',
    label: 'Nhật ký',
    title: 'Nhật ký hoạt động',
    description: 'Tra cứu sự kiện hệ thống và danh sách cảnh báo WARNING/ERROR theo phân trang cursor.',
    icon: ScrollText,
  },
  {
    path: '/simulation',
    label: 'Mô phỏng',
    title: 'Mô phỏng kịch bản',
    description: 'Khởi chạy kịch bản Normal/Absence/Offline (1x/10x) trong scope DEMO độc lập.',
    icon: FlaskConical,
  },
  {
    path: '/settings',
    label: 'Cài đặt',
    title: 'Cài đặt hệ thống',
    description: 'Quản lý thông số vận hành được phép cấu hình và phiên làm việc hiện tại.',
    icon: Settings,
  },
];

/** Mục tham chiếu Design System đã duyệt ở Phase 07 */
export const SECONDARY_NAV_ITEMS: readonly NavItem[] = [
  {
    path: '/design-system',
    label: 'Design System',
    title: 'Thư viện Design System',
    description: 'Bảng màu Eco-Neobrutalism, logo, typography và thành phần giao diện chuẩn.',
    icon: Palette,
  },
];

export function resolveRouteMeta(pathname: string): { title: string; subtitle: string } {
  if (pathname.startsWith('/classrooms/') && pathname !== '/classrooms/') {
    const roomId = decodeURIComponent(pathname.replace('/classrooms/', ''));
    return {
      title: `Chi tiết phòng ${roomId}`,
      subtitle: 'Cấu hình phòng học, danh sách thiết bị, trạng thái kết nối và lịch học.',
    };
  }

  const all = [...MAIN_NAV_ITEMS, ...SECONDARY_NAV_ITEMS];
  const matched = all.find((item) => item.path === pathname);
  if (matched) {
    return { title: matched.title, subtitle: matched.description };
  }

  if (pathname === '/login') {
    return {
      title: 'Đăng nhập quản trị',
      subtitle: 'Xác thực phiên làm việc quản trị viên EcoClass.',
    };
  }

  return {
    title: 'Không tìm thấy trang',
    subtitle: 'Đường dẫn không nằm trong Sitemap EcoClass.',
  };
}
