import { APP_DEFAULTS } from '../config/env';

const vnDateTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: APP_DEFAULTS.DISPLAY_TIMEZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const vnTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: APP_DEFAULTS.DISPLAY_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const vnDateFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: APP_DEFAULTS.DISPLAY_TIMEZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

/** Định dạng ISO 8601 UTC sang giờ địa phương Asia/Ho_Chi_Minh */
export function formatDateTimeVN(isoUtc: string | null | undefined): string {
  if (!isoUtc) {
    return 'Chưa có dữ liệu';
  }
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) {
    return 'Không hợp lệ';
  }
  return vnDateTimeFormatter.format(date);
}

/** Định dạng giờ:phút theo Asia/Ho_Chi_Minh */
export function formatTimeVN(isoUtc: string | null | undefined): string {
  if (!isoUtc) {
    return 'N/A';
  }
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) {
    return 'N/A';
  }
  return vnTimeFormatter.format(date);
}

/** Định dạng ngày DD/MM/YYYY theo Asia/Ho_Chi_Minh */
export function formatDateVN(isoUtc: string | null | undefined): string {
  if (!isoUtc) {
    return 'N/A';
  }
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) {
    return 'N/A';
  }
  return vnDateFormatter.format(date);
}

/**
 * Định dạng kWh theo quy tắc Handoff Phase 06:
 * - null -> luôn hiển thị 'N/A' (tuyệt đối không hiển thị 0 kWh)
 * - giữ nguyên dấu âm khi tiêu thụ vượt Baseline
 */
export function formatKwh(value: number | null | undefined, options?: { signed?: boolean }): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return 'N/A';
  }
  const formatted = Math.abs(value).toFixed(2);
  if (value < 0) {
    return `-${formatted} kWh`;
  }
  if (options?.signed && value > 0) {
    return `+${formatted} kWh`;
  }
  return `${formatted} kWh`;
}

/**
 * Định dạng tỷ lệ tiết kiệm %:
 * - null (hoặc Baseline = 0 / thiếu dữ liệu) -> 'N/A'
 * - giữ dấu âm khi tiêu thụ vượt Baseline
 */
export function formatSavingRate(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return 'N/A';
  }
  const formatted = Math.abs(value).toFixed(1);
  if (value < 0) {
    return `-${formatted}%`;
  }
  return `${formatted}%`;
}

/** Định dạng độ phủ dữ liệu (coveragePct) */
export function formatCoverage(coveragePct: number): string {
  const clamped = Math.max(0, Math.min(100, coveragePct));
  return `${clamped.toFixed(1)}%`;
}

/** Nhãn tiếng Việt cho mã cảnh báo vận hành */
export function formatWarningCode(code: string): string {
  const map: Record<string, string> = {
    SENSOR_OFFLINE_FALLBACK: 'Mất cảm biến — đang dùng lịch dự phòng',
    COMMAND_TIMED_OUT: 'Lệnh hết hạn chờ phản hồi (ACK timeout)',
    COMMAND_PENDING: 'Đang chờ thiết bị xác nhận trạng thái',
    PARTIAL_TELEMETRY_COVERAGE: 'Thiếu một phần dữ liệu quan sát',
    NO_TELEMETRY_OBSERVED: 'Chưa ghi nhận dữ liệu telemetry trong kỳ',
    ENERGY_OVER_BASELINE: 'Tiêu thụ vượt mức Baseline theo lịch',
    MANUAL_OVERRIDE_ACTIVE: 'Đang bật điều khiển thủ công có thời hạn',
  };
  return map[code] ?? code;
}
