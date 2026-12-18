import { describe, expect, it } from 'vitest';
import {
  formatCoverage,
  formatDateTimeVN,
  formatKwh,
  formatSavingRate,
  formatTimeVN,
  formatWarningCode,
} from '../utils/format';

describe('Formatting utilities (Asia/Ho_Chi_Minh, null/N/A, negative)', () => {
  it('hiển thị N/A khi giá trị kWh hoặc tỷ lệ tiết kiệm là null (không gán 0)', () => {
    expect(formatKwh(null)).toBe('N/A');
    expect(formatKwh(undefined)).toBe('N/A');
    expect(formatSavingRate(null)).toBe('N/A');
    expect(formatSavingRate(undefined)).toBe('N/A');
  });

  it('giữ nguyên dấu âm khi tiêu thụ vượt Baseline', () => {
    expect(formatKwh(-1.6, { signed: true })).toBe('-1.60 kWh');
    expect(formatKwh(7.55, { signed: true })).toBe('+7.55 kWh');
    expect(formatKwh(0, { signed: true })).toBe('0.00 kWh');
    expect(formatSavingRate(-15.2)).toBe('-15.2%');
    expect(formatSavingRate(35.3)).toBe('35.3%');
  });

  it('chuyển đổi mốc UTC sang múi giờ Asia/Ho_Chi_Minh (+07:00)', () => {
    // 2026-12-18T08:15:00.000Z == 15:15:00 ngày 18/12/2026 tại Asia/Ho_Chi_Minh
    expect(formatTimeVN('2026-12-18T08:15:00.000Z')).toBe('15:15');
    expect(formatDateTimeVN('2026-12-18T08:15:00.000Z')).toContain('15:15:00');
    expect(formatDateTimeVN('2026-12-18T08:15:00.000Z')).toContain('18/12/2026');
    expect(formatDateTimeVN(null)).toBe('Chưa có dữ liệu');
  });

  it('định dạng độ phủ dữ liệu và nhãn cảnh báo tiếng Việt', () => {
    expect(formatCoverage(66.67)).toBe('66.7%');
    expect(formatCoverage(120)).toBe('100.0%');
    expect(formatCoverage(-5)).toBe('0.0%');
    expect(formatWarningCode('SENSOR_OFFLINE_FALLBACK')).toContain('lịch dự phòng');
  });
});
