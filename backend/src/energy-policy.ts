import { CoreError } from './core-store.js';

export type EnergyGranularity = 'DAY' | 'WEEK' | 'MONTH';
export type WeekStartDay = 'MON' | 'SUN';
export type DefaultDashboardWindow = 'VN_TODAY' | 'LAST_24H';

// Các tham số đã chốt từ info.md và API Contract.
export const energyConstants = {
  storageTimezone: 'UTC' as const,
  displayTimezone: 'Asia/Ho_Chi_Minh' as const,
  displayOffsetMs: 7 * 60 * 60 * 1000,
  dayMs: 24 * 60 * 60 * 1000,
  hourMs: 60 * 60 * 1000,
  estimated: true as const,
} as const;

// Chính sách Energy Management đã duyệt tại docs/info.md Version 1.5 mục 16 (tập trung hóa, không magic numbers).
export interface EnergyPolicy {
  weekStartDay: WeekStartDay;
  maxReportRangeDays: number;
  defaultDashboardWindow: DefaultDashboardWindow;
  athenaBytesScannedCutoff: number;
  maxCsvRows: number;
  reportJobTimeoutSeconds: number;
  reportJobPollIntervalMs: number;
  maxPollAttempts: number;
  reportJobTtlDays: number;
  athenaScratchRetentionDays: number;
  energyLogRetentionDays: number;
  dashboardLiveFallbackMaxDays: number;
}

export const defaultEnergyPolicy: Readonly<EnergyPolicy> = {
  weekStartDay: 'MON',
  maxReportRangeDays: 90,
  defaultDashboardWindow: 'VN_TODAY',
  athenaBytesScannedCutoff: 10 * 1024 * 1024,
  maxCsvRows: 10_000,
  reportJobTimeoutSeconds: 60,
  reportJobPollIntervalMs: 1_000,
  maxPollAttempts: 55,
  reportJobTtlDays: 30,
  athenaScratchRetentionDays: 14,
  energyLogRetentionDays: 7,
  dashboardLiveFallbackMaxDays: 2,
};

function positiveInt(raw: string | undefined, fallback: number): number {
  if (!raw || !/^[0-9]+$/.test(raw)) return fallback;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function readEnergyPolicyFromEnv(env: NodeJS.ProcessEnv = process.env): EnergyPolicy {
  return {
    weekStartDay: env.ENERGY_WEEK_START === 'SUN' ? 'SUN' : defaultEnergyPolicy.weekStartDay,
    maxReportRangeDays: Math.min(
      defaultEnergyPolicy.maxReportRangeDays,
      positiveInt(env.ENERGY_MAX_REPORT_DAYS, defaultEnergyPolicy.maxReportRangeDays),
    ),
    defaultDashboardWindow: env.ENERGY_DASHBOARD_DEFAULT_WINDOW === 'LAST_24H'
      ? 'LAST_24H' : defaultEnergyPolicy.defaultDashboardWindow,
    athenaBytesScannedCutoff: defaultEnergyPolicy.athenaBytesScannedCutoff,
    maxCsvRows: Math.min(
      defaultEnergyPolicy.maxCsvRows,
      positiveInt(env.ENERGY_MAX_CSV_ROWS, defaultEnergyPolicy.maxCsvRows),
    ),
    reportJobTimeoutSeconds: Math.min(
      defaultEnergyPolicy.reportJobTimeoutSeconds,
      positiveInt(env.ENERGY_REPORT_TIMEOUT_SECONDS, defaultEnergyPolicy.reportJobTimeoutSeconds),
    ),
    reportJobPollIntervalMs: positiveInt(env.ENERGY_REPORT_POLL_MS, defaultEnergyPolicy.reportJobPollIntervalMs),
    maxPollAttempts: Math.min(
      defaultEnergyPolicy.maxPollAttempts,
      positiveInt(env.ENERGY_REPORT_MAX_POLLS, defaultEnergyPolicy.maxPollAttempts),
    ),
    reportJobTtlDays: defaultEnergyPolicy.reportJobTtlDays,
    athenaScratchRetentionDays: defaultEnergyPolicy.athenaScratchRetentionDays,
    energyLogRetentionDays: defaultEnergyPolicy.energyLogRetentionDays,
    dashboardLiveFallbackMaxDays: defaultEnergyPolicy.dashboardLiveFallbackMaxDays,
  };
}

const safeTokenPattern = /^[A-Za-z0-9_-]{1,256}$/;
const scopePattern = /^(OPERATING|DEMO:[A-Za-z0-9_-]{1,200})$/;
const utcDatePattern = /^\d{4}-\d{2}-\d{2}$/;

export function assertSafeToken(value: string, label: string): string {
  if (!safeTokenPattern.test(value)) {
    throw new CoreError(400, 'INVALID_REQUEST', `${label} không hợp lệ.`);
  }
  return value;
}

export function assertDataScope(scope: string): string {
  if (!scopePattern.test(scope)) {
    throw new CoreError(400, 'INVALID_SCOPE', 'Phạm vi dữ liệu không hợp lệ.');
  }
  return scope;
}

export function assertUtcDate(value: string): string {
  if (!utcDatePattern.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))) {
    throw new CoreError(400, 'INVALID_REQUEST', 'Ngày UTC không hợp lệ.');
  }
  return value;
}

export function parseUtcTimestamp(value: string, label = 'timestamp'): number {
  if (typeof value !== 'string' || !value.endsWith('Z')) {
    throw new CoreError(400, 'INVALID_TIME_RANGE', `${label} phải là ISO 8601 UTC kết thúc bằng Z.`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new CoreError(400, 'INVALID_TIME_RANGE', `${label} không hợp lệ.`);
  }
  return ms;
}

// Mã hóa nhất quán giá trị scope giữa S3 key và Glue partition (tránh dấu ':' trong đường dẫn Hive/S3).
export function encodeScopeKey(scope: string): string {
  const valid = assertDataScope(scope);
  return valid === 'OPERATING' ? 'OPERATING' : `DEMO__${valid.slice(5)}`;
}

export function decodeScopeKey(encoded: string): string {
  if (encoded === 'OPERATING') return 'OPERATING';
  if (encoded.startsWith('DEMO__') && safeTokenPattern.test(encoded.slice(6))) {
    return `DEMO:${encoded.slice(6)}`;
  }
  throw new CoreError(400, 'INVALID_SCOPE', 'Khóa phân vùng scope không hợp lệ.');
}

export function utcDateOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

// Danh sách các ngày UTC giao với khoảng nửa mở [fromMs, toMs).
export function utcDatesForRange(fromMs: number, toMs: number): string[] {
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) {
    throw new CoreError(400, 'INVALID_TIME_RANGE', 'Khoảng thời gian phải thỏa from < to.');
  }
  const firstDay = Math.floor(fromMs / energyConstants.dayMs);
  const lastDay = Math.floor((toMs - 1) / energyConstants.dayMs);
  const dates: string[] = [];
  for (let day = firstDay; day <= lastDay; day++) {
    dates.push(utcDateOf(day * energyConstants.dayMs));
  }
  return dates;
}

export interface TimeBucket {
  from: string;
  to: string;
  fromMs: number;
  toMs: number;
}

// Cắt khoảng [from, to) thành các kỳ DAY/WEEK/MONTH theo Asia/Ho_Chi_Minh, xuất ranh giới UTC nửa mở.
export function buildTimeBuckets(
  fromIso: string,
  toIso: string,
  granularity: EnergyGranularity,
  weekStartDay: WeekStartDay = defaultEnergyPolicy.weekStartDay,
): TimeBucket[] {
  const fromMs = parseUtcTimestamp(fromIso, 'from');
  const toMs = parseUtcTimestamp(toIso, 'to');
  if (fromMs >= toMs) {
    throw new CoreError(400, 'INVALID_TIME_RANGE', 'Khoảng thời gian phải thỏa from < to.');
  }
  const { displayOffsetMs, dayMs } = energyConstants;
  const buckets: TimeBucket[] = [];

  if (granularity === 'DAY') {
    const firstLocalDay = Math.floor((fromMs + displayOffsetMs) / dayMs);
    const lastLocalDay = Math.floor((toMs - 1 + displayOffsetMs) / dayMs);
    for (let day = firstLocalDay; day <= lastLocalDay; day++) {
      const start = Math.max(fromMs, day * dayMs - displayOffsetMs);
      const end = Math.min(toMs, (day + 1) * dayMs - displayOffsetMs);
      if (start < end) {
        buckets.push({ from: new Date(start).toISOString(), to: new Date(end).toISOString(), fromMs: start, toMs: end });
      }
    }
    return buckets;
  }

  if (granularity === 'WEEK') {
    const firstLocalDay = Math.floor((fromMs + displayOffsetMs) / dayMs);
    // Ngày 0 (1970-01-01) là Thứ Năm: MON offset = (day + 3) mod 7; SUN offset = (day + 4) mod 7.
    const shift = weekStartDay === 'SUN' ? 4 : 3;
    const offset = (((firstLocalDay + shift) % 7) + 7) % 7;
    let weekStartDayIndex = firstLocalDay - offset;
    while (true) {
      const rawStart = weekStartDayIndex * dayMs - displayOffsetMs;
      if (rawStart >= toMs) break;
      const rawEnd = (weekStartDayIndex + 7) * dayMs - displayOffsetMs;
      const start = Math.max(fromMs, rawStart);
      const end = Math.min(toMs, rawEnd);
      if (start < end) {
        buckets.push({ from: new Date(start).toISOString(), to: new Date(end).toISOString(), fromMs: start, toMs: end });
      }
      weekStartDayIndex += 7;
    }
    return buckets;
  }

  // MONTH theo lịch Asia/Ho_Chi_Minh.
  const startLocal = new Date(fromMs + displayOffsetMs);
  let year = startLocal.getUTCFullYear();
  let month = startLocal.getUTCMonth();
  while (true) {
    const rawStart = Date.UTC(year, month, 1) - displayOffsetMs;
    if (rawStart >= toMs) break;
    const rawEnd = Date.UTC(year, month + 1, 1) - displayOffsetMs;
    const start = Math.max(fromMs, rawStart);
    const end = Math.min(toMs, rawEnd);
    if (start < end) {
      buckets.push({ from: new Date(start).toISOString(), to: new Date(end).toISOString(), fromMs: start, toMs: end });
    }
    month++;
    if (month === 12) {
      month = 0;
      year++;
    }
  }
  return buckets;
}

// Xác định cửa sổ mặc định cho Dashboard khi client không truyền from/to.
export function resolveDashboardWindow(
  asOf: Date,
  policy: EnergyPolicy,
  demoWindow?: { startedAt: string; simulatedAt: string },
): { from: string; to: string } {
  if (demoWindow) {
    const startMs = Date.parse(demoWindow.startedAt);
    const endMs = Date.parse(demoWindow.simulatedAt);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && startMs < endMs) {
      return { from: new Date(startMs).toISOString(), to: new Date(endMs).toISOString() };
    }
  }
  const endMs = asOf.getTime();
  if (policy.defaultDashboardWindow === 'LAST_24H') {
    return { from: new Date(endMs - energyConstants.dayMs).toISOString(), to: asOf.toISOString() };
  }
  // VN_TODAY: từ 00:00 Asia/Ho_Chi_Minh của ngày chứa asOf đến asOf (nếu đúng 00:00 thì lùi 1 ngày).
  const localDay = Math.floor((endMs + energyConstants.displayOffsetMs) / energyConstants.dayMs);
  let startMs = localDay * energyConstants.dayMs - energyConstants.displayOffsetMs;
  if (startMs >= endMs) startMs -= energyConstants.dayMs;
  return { from: new Date(startMs).toISOString(), to: asOf.toISOString() };
}
