import type { HTMLAttributes } from 'react';

export interface EcoClassLogoProps extends HTMLAttributes<HTMLDivElement> {
  /** Chỉ hiển thị biểu tượng khi sidebar thu gọn hoặc dùng làm mark độc lập */
  iconOnly?: boolean;
  /** Kích thước biểu tượng */
  size?: 'sm' | 'md' | 'lg';
  /** Biến thể tương phản cho nền sáng hoặc nền rừng đậm */
  tone?: 'light' | 'forest' | 'mono';
}

const SIZE_MAP = {
  sm: { box: 32, text: 'text-lg' },
  md: { box: 40, text: 'text-2xl' },
  lg: { box: 56, text: 'text-3xl' },
} as const;

/**
 * Đề xuất logo nguyên gốc EcoClass (Phase 07 — cần Cyan duyệt).
 * Hình khối kiến trúc phòng học kết hợp tia điện & đường nét lá năng lượng xanh,
 * phong cách Eco-Neobrutalism, không slogan và không văn bản trang trí thừa.
 */
export function EcoClassLogo({
  iconOnly = false,
  size = 'md',
  tone = 'light',
  className = '',
  ...rest
}: EcoClassLogoProps) {
  const dims = SIZE_MAP[size];

  const frameFill = tone === 'mono' ? '#141A17' : tone === 'forest' ? '#A5E8C5' : '#18382E';
  const strokeColor = '#141A17';
  const roomStroke = tone === 'forest' ? '#18382E' : '#FFFFFF';
  const boltFill = tone === 'mono' ? '#FFFFFF' : tone === 'forest' ? '#18382E' : '#A5E8C5';
  const wordmarkClass =
    tone === 'forest' ? 'text-[#FFFFFF]' : 'text-[#141A17]';

  return (
    <div
      className={`inline-flex items-center gap-3 select-none ${className}`}
      {...rest}
    >
      <svg
        width={dims.box}
        height={dims.box}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="Biểu tượng EcoClass"
        className="shrink-0"
      >
        {/* Bóng cứng tích hợp trong khung icon */}
        <rect x="7" y="7" width="52" height="52" rx="10" fill={strokeColor} />
        {/* Khung hình vuông bo nhẹ Eco-Neobrutalism */}
        <rect
          x="3"
          y="3"
          width="52"
          height="52"
          rx="10"
          fill={frameFill}
          stroke={strokeColor}
          strokeWidth="3"
        />
        {/* Khung mái và mặt bằng phòng học tối giản */}
        <path
          d="M14 41V25.5L29 15.5L44 25.5V41H14Z"
          stroke={roomStroke}
          strokeWidth="3"
          strokeLinejoin="round"
        />
        {/* Đường bàn/nền lớp học */}
        <path
          d="M11 41H47"
          stroke={roomStroke}
          strokeWidth="3"
          strokeLinecap="round"
        />
        {/* Tia điện năng lượng gắn với dáng lá xanh nằm trung tâm phòng học */}
        <path
          d="M31.5 20.5L23.5 31.5H29.5L27.5 39L35.5 28H29.5L31.5 20.5Z"
          fill={boltFill}
          stroke={tone === 'forest' ? '#FFFFFF' : strokeColor}
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </svg>

      {!iconOnly && (
        <span
          className={`font-display font-bold tracking-tight leading-none ${dims.text} ${wordmarkClass}`}
        >
          EcoClass
        </span>
      )}
    </div>
  );
}
