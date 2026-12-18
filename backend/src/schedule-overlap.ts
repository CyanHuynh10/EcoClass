import type { components } from '../../shared/src/types/openapi.js';

type Schedule = components['schemas']['ScheduleWrite'];
type Weekly = components['schemas']['WeeklySchedule'];
type OneTime = components['schemas']['OneTimeSchedule'];

const minute = 60_000;
const day = 24 * 60 * minute;
const weekdays = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const localClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
  hourCycle: 'h23',
});

function dateIndex(date: string): number {
  return Date.parse(date + 'T00:00:00Z') / day;
}

function localTimestamp(utc: string): number {
  const parts = Object.fromEntries(
    localClock.formatToParts(new Date(utc)).map(({ type, value }) => [type, value]),
  );
  return Date.parse(
    `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}T` +
    `${parts.hour}:${parts.minute}:${parts.second}.${parts.fractionalSecond}Z`,
  );
}

function timeOffset(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return (hours * 60 + minutes) * minute;
}

function weeklyWindow(schedule: Weekly) {
  return {
    firstDay: dateIndex(schedule.startDate),
    lastDay: schedule.throughDate ? dateIndex(schedule.throughDate) : Infinity,
    start: timeOffset(schedule.startTime),
    end: schedule.endDayOffset * day + timeOffset(schedule.endTime),
  };
}

function moduloWeek(value: number): number {
  return ((value % 7) + 7) % 7;
}

function containsWeekday(firstDay: number, lastDay: number, weekday: number): boolean {
  // Ngày 0 là thứ Năm, 01/01/1970.
  return firstDay + moduloWeek(weekday - firstDay - 4) <= lastDay;
}

export function hasValidScheduleWindow(schedule: Schedule): boolean {
  if (schedule.kind === 'ONE_TIME') {
    return Date.parse(schedule.startsAt) < Date.parse(schedule.endsAt);
  }
  const { firstDay, lastDay, start, end } = weeklyWindow(schedule);
  return firstDay <= lastDay && start < end;
}

function oneTimeOverlapsWeekly(oneTime: OneTime, weekly: Weekly): boolean {
  const window = weeklyWindow(weekly);
  // Giải bất đẳng thức giao nhau để tìm miền ngày bắt đầu của occurrence.
  const firstDay = Math.max(window.firstDay,
    Math.floor((localTimestamp(oneTime.startsAt) - window.end) / day) + 1);
  const lastDay = Math.min(window.lastDay,
    Math.ceil((localTimestamp(oneTime.endsAt) - window.start) / day) - 1);
  return weekly.weekdays.some((weekday) =>
    containsWeekday(firstDay, lastDay, weekdays.indexOf(weekday)));
}

function overlappingWeeklyDays(left: Weekly, right: Weekly, includeSameOccurrence: boolean): boolean {
  const a = weeklyWindow(left);
  const b = weeklyWindow(right);
  // Cửa sổ kết thúc chậm nhất vào ngày kế tiếp.
  for (const shift of [-1, 0, 1]) {
    if (shift === 0 && !includeSameOccurrence) continue;
    if (a.start >= b.end + shift * day || b.start + shift * day >= a.end) continue;
    const firstDay = Math.max(a.firstDay, b.firstDay - shift);
    const lastDay = Math.min(a.lastDay, b.lastDay - shift);
    for (const weekday of left.weekdays) {
      const index = weekdays.indexOf(weekday);
      if (right.weekdays.includes(weekdays[moduloWeek(index + shift)] as Weekly['weekdays'][number])
        && containsWeekday(firstDay, lastDay, index)) return true;
    }
  }
  return false;
}

export function hasOverlappingOccurrences(schedule: Schedule): boolean {
  return schedule.enabled && schedule.kind === 'WEEKLY'
    && overlappingWeeklyDays(schedule, schedule, false);
}

export function schedulesOverlap(left: Schedule, right: Schedule): boolean {
  if (!left.enabled || !right.enabled) return false;
  if (left.kind === 'WEEKLY') {
    if (right.kind === 'WEEKLY') return overlappingWeeklyDays(left, right, true);
    return oneTimeOverlapsWeekly(right, left);
  }
  if (right.kind === 'WEEKLY') return oneTimeOverlapsWeekly(left, right);
  return Date.parse(left.startsAt) < Date.parse(right.endsAt)
    && Date.parse(right.startsAt) < Date.parse(left.endsAt);
}

export function activeScheduleStart(schedule: Schedule, at: Date): number | undefined {
  if (!schedule.enabled) return undefined;
  if (schedule.kind === 'ONE_TIME') {
    const start = Date.parse(schedule.startsAt);
    return start <= at.getTime() && at.getTime() < Date.parse(schedule.endsAt) ? start : undefined;
  }
  const local = localTimestamp(at.toISOString());
  const today = Math.floor(local / day);
  const window = weeklyWindow(schedule);
  const occurrence = [today, today - 1].find((startDay) =>
    window.firstDay <= startDay && startDay <= window.lastDay
    && schedule.weekdays.some((weekday) => containsWeekday(startDay, startDay, weekdays.indexOf(weekday)))
    && startDay * day + window.start <= local && local < startDay * day + window.end);
  return occurrence === undefined ? undefined : at.getTime() + occurrence * day + window.start - local;
}

export function isScheduleActiveAt(schedule: Schedule, at: Date): boolean {
  return activeScheduleStart(schedule, at) !== undefined;
}
