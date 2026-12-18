// Cấu hình tập trung cho frontend EcoClass — bám sát info.md mục 3, 4 và 16

export type ApiMode = 'mock' | 'aws';

export const APP_DEFAULTS = {
  DISPLAY_TIMEZONE: 'Asia/Ho_Chi_Minh',
  STORAGE_TIMEZONE: 'UTC',
  DEFAULT_SCOPE: 'OPERATING',
  DEMO_SAMPLE_SCOPE: 'DEMO:run-demo-01',
  FRONTEND_POLLING_SECONDS: 5,
  ABSENCE_GRACE_MINUTES: 5,
  DEFAULT_OVERRIDE_MINUTES: 30,
  OVERRIDE_MIN_MINUTES: 5,
  OVERRIDE_MAX_MINUTES: 120,
  SENSOR_HEARTBEAT_SECONDS: 15,
  OFFLINE_THRESHOLD_SECONDS: 60,
  ACK_TIMEOUT_SECONDS: 10,
  MAX_RETRIES: 2,
  MAX_REPORT_RANGE_DAYS: 90,
  MAX_CSV_ROWS: 10_000,
} as const;

export interface FrontendRuntimeConfig {
  apiMode: ApiMode;
  apiBaseUrl: string;
}

export function resolveRuntimeConfig(env: Record<string, string | undefined>): FrontendRuntimeConfig {
  const rawMode = (env.VITE_API_MODE ?? 'mock').trim().toLowerCase();
  const apiMode: ApiMode = rawMode === 'aws' ? 'aws' : 'mock';
  const apiBaseUrl = (env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

  return {
    apiMode,
    apiBaseUrl,
  };
}

export const runtimeConfig: FrontendRuntimeConfig = resolveRuntimeConfig(
  import.meta.env as Record<string, string | undefined>,
);
