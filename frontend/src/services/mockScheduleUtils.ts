import type {
  EnergyResult,
  OneTimeSchedule,
  Schedule,
  ScheduleWrite,
  Weekday,
  WeeklySchedule,
} from '../types/contract';

const WEEKDAY_ORDER: readonly Weekday[] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const JS_DAY_TO_WEEKDAY: readonly Weekday[] = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

export function parseHhMmToMinutes(value: string): number {
  const [hh, mm] = value.split(':').map(Number);
  return hh * 60 + mm;
}

export function nextWeekday(day: Weekday): Weekday {
  const idx = WEEKDAY_ORDER.indexOf(day);
  return WEEKDAY_ORDER[(idx + 1) % 7];
}

/** Kiểm tra tính hợp lệ của ScheduleWrite theo OpenAPI Contract */
export function validateScheduleWrite(schedule: ScheduleWrite): string | null {
  if (!schedule.name.trim()) {
    return 'Tên lịch học không được để trống.';
  }

  if (schedule.kind === 'ONE_TIME') {
    const startMs = Date.parse(schedule.startsAt);
    const endMs = Date.parse(schedule.endsAt);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
      return 'Thời điểm bắt đầu hoặc kết thúc không đúng chuẩn ISO 8601 UTC.';
    }
    if (startMs >= endMs) {
      return 'Thời điểm kết thúc phải sau thời điểm bắt đầu.';
    }
    return null;
  }

  // WEEKLY
  if (!DATE_RE.test(schedule.startDate)) {
    return 'Ngày bắt đầu phải có định dạng YYYY-MM-DD theo Asia/Ho_Chi_Minh.';
  }
  if (schedule.throughDate && !DATE_RE.test(schedule.throughDate)) {
    return 'Ngày kết thúc phải có định dạng YYYY-MM-DD theo Asia/Ho_Chi_Minh.';
  }
  if (schedule.throughDate && schedule.throughDate < schedule.startDate) {
    return 'Ngày kết thúc không được nhỏ hơn ngày bắt đầu.';
  }
  if (!schedule.weekdays || schedule.weekdays.length === 0) {
    return 'Lịch lặp tuần phải chọn ít nhất một thứ trong tuần.';
  }
  if (!TIME_RE.test(schedule.startTime) || !TIME_RE.test(schedule.endTime)) {
    return 'Giờ bắt đầu và kết thúc phải theo định dạng HH:mm (00:00–23:59).';
  }
  if (schedule.endDayOffset !== 0 && schedule.endDayOffset !== 1) {
    return 'Độ lệch ngày kết thúc (endDayOffset) chỉ chấp nhận 0 hoặc 1.';
  }
  const startMin = parseHhMmToMinutes(schedule.startTime);
  const endMin = parseHhMmToMinutes(schedule.endTime) + schedule.endDayOffset * 1440;
  if (endMin <= startMin) {
    return 'Giờ kết thúc phải sau giờ bắt đầu (hoặc bật lịch qua ngày endDayOffset = 1).';
  }
  if (endMin - startMin > 1440) {
    return 'Một ca lịch tuần không được kéo dài quá 24 giờ.';
  }
  return null;
}

/** Chuyển khoảng thời gian tuần thành danh sách đoạn [startMin, endMin) theo từng thứ (có xét qua ngày) */
function weeklySegmentsByDay(schedule: WeeklySchedule): Map<Weekday, Array<[number, number]>> {
  const result = new Map<Weekday, Array<[number, number]>>();
  const push = (day: Weekday, seg: [number, number]) => {
    const arr = result.get(day) ?? [];
    arr.push(seg);
    result.set(day, arr);
  };

  const startMin = parseHhMmToMinutes(schedule.startTime);
  const rawEndMin = parseHhMmToMinutes(schedule.endTime);

  for (const day of schedule.weekdays) {
    if (schedule.endDayOffset === 0) {
      push(day, [startMin, rawEndMin]);
    } else {
      push(day, [startMin, 1440]);
      if (rawEndMin > 0) {
        push(nextWeekday(day), [0, rawEndMin]);
      }
    }
  }
  return result;
}

function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function dateRangesOverlap(
  aStart: string,
  aThrough: string | null | undefined,
  bStart: string,
  bThrough: string | null | undefined,
): boolean {
  const aEnd = aThrough ?? '9999-12-31';
  const bEnd = bThrough ?? '9999-12-31';
  return aStart <= bEnd && bStart <= aEnd;
}

/** Chuyển mốc UTC (ms) sang ngày YYYY-MM-DD và phút trong ngày tại Asia/Ho_Chi_Minh */
function utcMsToVnDateInfo(utcMs: number): { dateStr: string; weekday: Weekday; minuteOfDay: number } {
  const vnDate = new Date(utcMs + VN_OFFSET_MS);
  const year = vnDate.getUTCFullYear();
  const month = String(vnDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vnDate.getUTCDate()).padStart(2, '0');
  const dateStr = `${year}-${month}-${day}`;
  const weekday = JS_DAY_TO_WEEKDAY[vnDate.getUTCDay()];
  const minuteOfDay = vnDate.getUTCHours() * 60 + vnDate.getUTCMinutes() + vnDate.getUTCSeconds() / 60;
  return { dateStr, weekday, minuteOfDay };
}

function addDaysToVnDate(dateStr: string, offsetDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function vnDateTimeToUtcMs(dateStr: string, minutesFromMidnight: number): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utcMidnight = Date.UTC(y, m - 1, d) - VN_OFFSET_MS;
  return utcMidnight + minutesFromMidnight * 60 * 1000;
}

function oneTimeOverlapsWeekly(oneTime: OneTimeSchedule, weekly: WeeklySchedule): boolean {
  const startMs = Date.parse(oneTime.startsAt);
  const endMs = Date.parse(oneTime.endsAt);
  const startVn = utcMsToVnDateInfo(startMs);
  const endVn = utcMsToVnDateInfo(endMs);

  // Kiểm tra từ ngày trước ngày bắt đầu 1 ngày (đề phòng lịch tuần qua ngày) đến ngày kết thúc
  let cursor = addDaysToVnDate(startVn.dateStr, -1);
  const maxDate = endVn.dateStr;
  const startMin = parseHhMmToMinutes(weekly.startTime);
  const endMin = parseHhMmToMinutes(weekly.endTime) + weekly.endDayOffset * 1440;

  let guard = 0;
  while (cursor <= maxDate && guard < 400) {
    guard += 1;
    if (cursor >= weekly.startDate && (!weekly.throughDate || cursor <= weekly.throughDate)) {
      const [y, m, d] = cursor.split('-').map(Number);
      const weekday = JS_DAY_TO_WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
      if (weekly.weekdays.includes(weekday)) {
        const occStart = vnDateTimeToUtcMs(cursor, startMin);
        const occEnd = vnDateTimeToUtcMs(cursor, endMin);
        if (intervalsOverlap(startMs, endMs, occStart, occEnd)) {
          return true;
        }
      }
    }
    cursor = addDaysToVnDate(cursor, 1);
  }
  return false;
}

/** Kiểm tra hai lịch trong cùng phòng có trùng nhau không theo quy tắc contract */
export function schedulesOverlap(a: ScheduleWrite, b: ScheduleWrite): boolean {
  if (!a.enabled || !b.enabled) {
    return false;
  }

  if (a.kind === 'ONE_TIME' && b.kind === 'ONE_TIME') {
    return intervalsOverlap(
      Date.parse(a.startsAt),
      Date.parse(a.endsAt),
      Date.parse(b.startsAt),
      Date.parse(b.endsAt),
    );
  }

  if (a.kind === 'WEEKLY' && b.kind === 'WEEKLY') {
    if (!dateRangesOverlap(a.startDate, a.throughDate, b.startDate, b.throughDate)) {
      return false;
    }
    const segA = weeklySegmentsByDay(a);
    const segB = weeklySegmentsByDay(b);
    for (const day of WEEKDAY_ORDER) {
      const listA = segA.get(day);
      const listB = segB.get(day);
      if (!listA || !listB) continue;
      for (const [sa, ea] of listA) {
        for (const [sb, eb] of listB) {
          if (intervalsOverlap(sa, ea, sb, eb)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  if (a.kind === 'ONE_TIME' && b.kind === 'WEEKLY') {
    return oneTimeOverlapsWeekly(a, b);
  }
  if (a.kind === 'WEEKLY' && b.kind === 'ONE_TIME') {
    return oneTimeOverlapsWeekly(b, a);
  }

  return false;
}

export function findOverlappingSchedule(
  candidate: ScheduleWrite,
  existing: Schedule[],
  excludeScheduleId?: string,
): Schedule | null {
  for (const item of existing) {
    if (excludeScheduleId && item.scheduleId === excludeScheduleId) {
      continue;
    }
    if (schedulesOverlap(candidate, item.schedule)) {
      return item;
    }
  }
  return null;
}

/** Chống CSV Formula Injection theo Phase 06 Handoff & OpenAPI Contract */
export function escapeCsvCell(value: string | number | boolean | null | undefined, isNumeric = false): string {
  if (value === null || value === undefined) {
    return '';
  }
  let text = String(value);
  if (!isNumeric && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Sinh nội dung CSV từ đúng bộ kết quả cố định của EnergyResult (TOTAL + DETAIL, ô null để trống kèm quality) */
export function serializeEnergyResultToCsv(result: EnergyResult): string {
  const headers = [
    'rowType',
    'scope',
    'from',
    'to',
    'timezone',
    'roomId',
    'deviceId',
    'baselineKwh',
    'ecoclassKwh',
    'savedKwh',
    'savingRatePct',
    'coveragePct',
    'quality',
    'estimated',
  ];

  const lines: string[] = [headers.join(',')];

  const formatRow = (
    rowType: 'TOTAL' | 'DETAIL',
    from: string,
    to: string,
    roomId: string | null,
    deviceId: string | null,
    values: EnergyResult['totals'],
  ): string =>
    [
      escapeCsvCell(rowType),
      escapeCsvCell(result.scope),
      escapeCsvCell(from),
      escapeCsvCell(to),
      escapeCsvCell(result.timezone),
      escapeCsvCell(roomId ?? ''),
      escapeCsvCell(deviceId ?? ''),
      escapeCsvCell(values.baselineKwh.toFixed(4), true),
      values.ecoclassKwh === null ? '' : escapeCsvCell(values.ecoclassKwh.toFixed(4), true),
      values.savedKwh === null ? '' : escapeCsvCell(values.savedKwh.toFixed(4), true),
      values.savingRatePct === null ? '' : escapeCsvCell(values.savingRatePct.toFixed(2), true),
      escapeCsvCell(values.coveragePct.toFixed(2), true),
      escapeCsvCell(values.quality),
      escapeCsvCell(values.estimated ? 'true' : 'false'),
    ].join(',');

  lines.push(formatRow('TOTAL', result.from, result.to, null, null, result.totals));

  for (const row of result.items) {
    lines.push(formatRow('DETAIL', row.from, row.to, row.roomId, row.deviceId, row.values));
  }

  return `${lines.join('\r\n')}\r\n`;
}
