// Bộ token thiết kế Eco-Neobrutalism (Light Mode) dùng chung cho CSS, biểu đồ và màn hình duyệt Design System

export const ECO_PALETTE = {
  forest: '#18382E',
  mint: '#A5E8C5',
  white: '#FFFFFF',
  canvas: '#F3F5F4',
  sage: '#DCE7E0',
  ink: '#141A17',
  // Màu ngữ nghĩa phụ trợ luôn đi kèm nhãn chữ + icon (không chỉ phân biệt bằng màu)
  warningSurface: '#FEF0C7',
  warningInk: '#78350F',
  dangerSurface: '#FEE2E2',
  dangerInk: '#7F1D1D',
  infoSurface: '#E0F2FE',
  infoInk: '#0C4A6E',
} as const;

export const ECO_SWATCHES = [
  {
    token: '--eco-forest',
    name: 'Rừng sâu (Primary)',
    hex: ECO_PALETTE.forest,
    usage: 'Nhấn chính, thanh điều hướng chọn, biểu đồ Baseline',
  },
  {
    token: '--eco-mint',
    name: 'Bạc hà (Accent)',
    hex: ECO_PALETTE.mint,
    usage: 'Điểm nhấn năng lượng tiết kiệm, trạng thái ON/ONLINE/COMPLETE',
  },
  {
    token: '--eco-white',
    name: 'Trắng bề mặt (Surface)',
    hex: ECO_PALETTE.white,
    usage: 'Thẻ KPI, bảng dữ liệu, hộp thoại, ô nhập liệu',
  },
  {
    token: '--eco-canvas',
    name: 'Nền xám nhẹ (Canvas)',
    hex: ECO_PALETTE.canvas,
    usage: 'Nền chính không gian làm việc Desktop Web',
  },
  {
    token: '--eco-sage',
    name: 'Xám lá nhạt (Subtle)',
    hex: ECO_PALETTE.sage,
    usage: 'Nền phụ, tiêu đề bảng, trạng thái OFF/UNKNOWN, thẻ nhóm',
  },
  {
    token: '--eco-ink',
    name: 'Mực đậm (Ink & Border)',
    hex: ECO_PALETTE.ink,
    usage: 'Văn bản chính, viền 2px đặc trưng và bóng cứng (hard shadow)',
  },
] as const;

export const ECO_TYPOGRAPHY = {
  display: {
    family: "'SVN-Cintra', 'Segoe UI', system-ui, -apple-system, sans-serif",
    targetFont: 'SVN-Cintra',
    fallbackNote: "Fallback tạm: 'Segoe UI', system-ui, sans-serif (chưa có webfont asset trong repo)",
    usage: 'Tên dự án EcoClass và chỉ số Hero / KPI nổi bật',
  },
  heading: {
    family: "'SVN-Merge', 'Segoe UI', system-ui, -apple-system, sans-serif",
    targetFont: 'SVN-Merge',
    fallbackNote: "Fallback tạm: 'Segoe UI', system-ui, sans-serif (chưa có webfont asset trong repo)",
    usage: 'Tiêu đề màn hình, tiêu đề khu vực và tiêu đề thẻ',
  },
  body: {
    family: "'SVN-Oscine', 'Segoe UI', system-ui, -apple-system, sans-serif",
    targetFont: 'SVN-Oscine',
    fallbackNote: "Fallback tạm: 'Segoe UI', system-ui, sans-serif (chưa có webfont asset trong repo)",
    usage: 'Nội dung văn bản, bảng dữ liệu, nhãn trạng thái và điều khiển',
  },
} as const;
