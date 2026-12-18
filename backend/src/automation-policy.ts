import type { components } from '../../shared/src/types/openapi.js';
import { isScheduleActiveAt } from './schedule-overlap.js';

type Schemas = components['schemas'];

export const automationDefaults = {
  graceSeconds: 300,
  offlineSeconds: 60,
  overrideMinutes: 30,
  minOverrideMinutes: 5,
  maxOverrideMinutes: 120,
  attemptSeconds: 10,
  maxRetries: 2,
} as const;

interface Evaluation {
  schedules: readonly Schemas['ScheduleWrite'][];
  heartbeatAt: string | null;
  present: boolean | null;
  // Chỉ giữ mốc vắng nếu phòng đã có người trong tiết hiện tại.
  eligibleAbsenceSince: string | null;
  override: { state: Schemas['DesiredState']; expiresAt: string } | null;
  reported: Schemas['ResourceState'];
}

export function sensorConnection(heartbeatAt: string | null, now: Date): Schemas['ConnectionState'] {
  if (!heartbeatAt) return 'UNKNOWN';
  const age = now.getTime() - Date.parse(heartbeatAt);
  if (!Number.isFinite(age) || age < 0) return 'UNKNOWN';
  return age < automationDefaults.offlineSeconds * 1000 ? 'ONLINE' : 'OFFLINE';
}

export function evaluateDevice(input: Evaluation, now: Date, graceSeconds: number = automationDefaults.graceSeconds, businessClock = now) {
  const currentTime = businessClock.getTime();
  const connection = sensorConnection(input.heartbeatAt, now);
  const online = connection === 'ONLINE';
  const scheduled = input.schedules.some((schedule) => isScheduleActiveAt(schedule, businessClock));
  const graceUntil = input.eligibleAbsenceSince
    ? Date.parse(input.eligibleAbsenceSince) + graceSeconds * 1000
    : null;
  const grace = scheduled && online && input.present === false && graceUntil !== null && currentTime < graceUntil;
  const fallback = scheduled && connection === 'OFFLINE';
  const overridden = input.override !== null && now.getTime() < Date.parse(input.override.expiresAt);
  const state: Schemas['DesiredState'] = overridden && input.override
    ? input.override.state
    : scheduled && (fallback || input.present === true || grace) ? 'ON' : 'OFF';
  return { online, scheduled, grace, fallback, overridden, state, needsCommand: state !== input.reported };
}
