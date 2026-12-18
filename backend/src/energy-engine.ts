import type { components } from '../../shared/src/types/openapi.js';
import { digest } from './core-store.js';
import {
  buildTimeBuckets,
  energyConstants,
  parseUtcTimestamp,
  utcDateOf,
  type EnergyGranularity,
  type WeekStartDay,
} from './energy-policy.js';

type Schemas = components['schemas'];
type Device = Schemas['Device'];
type Schedule = Schemas['Schedule'];
type WeeklySchedule = Schemas['WeeklySchedule'];
type DataQuality = Schemas['DataQuality'];
type ResourceState = Schemas['ResourceState'];

export interface HistoricalRecord<T> {
  payload: T;
  revision: number;
  retired: boolean;
  effectiveAt: string;
}

export interface RawTransitionEvent {
  eventId: string;
  roomId: string;
  deviceId: string;
  observedAt: string;
  ingestedAt: string;
  reportedState: ResourceState;
  quality: DataQuality;
  scope: string;
  generation: number;
}

export interface ReportedTransitionRow {
  event_id: string;
  room_id: string;
  device_id: string;
  observed_at: string;
  ingested_at: string;
  reported_state: ResourceState;
  quality: DataQuality;
  scope: string;
  generation: number;
  source_revision: string;
}

export interface DevicePowerRevisionRow {
  room_id: string;
  device_id: string;
  power_revision: number;
  effective_from: string;
  effective_to: string | null;
  rated_power_w: number;
  source_revision: string;
}

export interface ScheduleOccurrenceRow {
  occurrence_id: string;
  room_id: string;
  schedule_revision: number;
  starts_at: string;
  ends_at: string;
  baseline_device_set_version: string;
  source_revision: string;
}

export interface ComparisonSegmentRow {
  segment_id: string;
  room_id: string;
  device_id: string;
  start_at: string;
  end_at: string;
  rated_power_w: number;
  baseline_on: boolean;
  reported_state: ResourceState;
  quality: DataQuality;
  source_revision: string;
}

export interface MaterializeInput {
  scope: string;
  windowStart: string;
  windowEnd: string;
  observedUntil: string;
  sourceRevision: string;
  deviceRevisions: readonly HistoricalRecord<Device>[];
  scheduleRevisions: readonly HistoricalRecord<Schedule>[];
  transitions: readonly RawTransitionEvent[];
}

export interface MaterializedEnergyData {
  reported_transitions: ReportedTransitionRow[];
  device_power_revisions: DevicePowerRevisionRow[];
  schedule_occurrences: ScheduleOccurrenceRow[];
  comparison_segments: ComparisonSegmentRow[];
}

const minuteMs = 60_000;
const { dayMs, displayOffsetMs, hourMs } = energyConstants;
const weekdays = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;

function roundPrecision(value: number, digits: number): number {
  const factor = 10 ** digits;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function dateIndex(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / dayMs;
}

function timeOffsetMs(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return (hours * 60 + minutes) * minuteMs;
}

function weekdayOfDayIndex(dayIndex: number): (typeof weekdays)[number] {
  // Ngày 0 (1970-01-01) là Thứ Năm (chỉ số 4).
  return weekdays[(((dayIndex + 4) % 7) + 7) % 7];
}

// Khử trùng event theo event_id và sắp xếp nhất quán theo thời điểm quan sát + generation.
export function normalizeReportedTransitions(
  scope: string,
  events: readonly RawTransitionEvent[],
  sourceRevision: string,
): ReportedTransitionRow[] {
  const byId = new Map<string, ReportedTransitionRow>();
  for (const event of events) {
    if (event.scope !== scope) continue;
    const observedMs = Date.parse(event.observedAt);
    const ingestedMs = Date.parse(event.ingestedAt);
    if (!Number.isFinite(observedMs) || !Number.isFinite(ingestedMs)) continue;
    if (!['ON', 'OFF', 'UNKNOWN'].includes(event.reportedState)) continue;
    const quality: DataQuality = event.reportedState === 'UNKNOWN' ? 'UNKNOWN'
      : (event.quality === 'COMPLETE' || event.quality === 'PARTIAL' ? event.quality : 'UNKNOWN');
    if (byId.has(event.eventId)) continue;
    byId.set(event.eventId, {
      event_id: event.eventId,
      room_id: event.roomId,
      device_id: event.deviceId,
      observed_at: new Date(observedMs).toISOString(),
      ingested_at: new Date(ingestedMs).toISOString(),
      reported_state: event.reportedState,
      quality,
      scope,
      generation: Math.max(0, Math.trunc(event.generation)),
      source_revision: sourceRevision,
    });
  }
  return [...byId.values()].sort((a, b) =>
    Date.parse(a.observed_at) - Date.parse(b.observed_at)
    || a.generation - b.generation
    || Date.parse(a.ingested_at) - Date.parse(b.ingested_at)
    || a.event_id.localeCompare(b.event_id));
}

// Dựng các khoảng hiệu lực công suất từ chuỗi revision bất biến; không sửa lịch sử khi edit/retire.
export function buildDevicePowerRevisions(
  records: readonly HistoricalRecord<Device>[],
  sourceRevision: string,
): DevicePowerRevisionRow[] {
  const grouped = new Map<string, HistoricalRecord<Device>[]>();
  for (const record of records) {
    const key = `${record.payload.roomId}#${record.payload.deviceId}`;
    const list = grouped.get(key) ?? [];
    list.push(record);
    grouped.set(key, list);
  }
  const rows: DevicePowerRevisionRow[] = [];
  for (const list of grouped.values()) {
    const ordered = [...list].sort((a, b) =>
      a.revision - b.revision || Date.parse(a.effectiveAt) - Date.parse(b.effectiveAt));
    for (let i = 0; i < ordered.length; i++) {
      const current = ordered[i];
      const next = ordered[i + 1];
      const startMs = Date.parse(current.effectiveAt);
      const nextMs = next ? Date.parse(next.effectiveAt) : null;
      if (!Number.isFinite(startMs)) continue;
      if (nextMs !== null && (!Number.isFinite(nextMs) || nextMs <= startMs)) continue;
      // Chỉ tạo khoảng hiệu lực khi thiết bị đang hoạt động và chưa retired.
      if (current.retired || !current.payload.active) continue;
      rows.push({
        room_id: current.payload.roomId,
        device_id: current.payload.deviceId,
        power_revision: current.revision,
        effective_from: new Date(startMs).toISOString(),
        effective_to: nextMs === null ? null : new Date(nextMs).toISOString(),
        rated_power_w: current.payload.ratedPowerW,
        source_revision: sourceRevision,
      });
    }
  }
  return rows.sort((a, b) =>
    a.room_id.localeCompare(b.room_id)
    || a.device_id.localeCompare(b.device_id)
    || a.power_revision - b.power_revision);
}

function expandWeeklyOccurrences(
  schedule: WeeklySchedule,
  clipStartMs: number,
  clipEndMs: number,
): Array<{ localDate: string; startMs: number; endMs: number }> {
  const firstDay = dateIndex(schedule.startDate);
  const lastDay = schedule.throughDate ? dateIndex(schedule.throughDate) : Infinity;
  const startOffset = timeOffsetMs(schedule.startTime);
  const endOffset = schedule.endDayOffset * dayMs + timeOffsetMs(schedule.endTime);
  if (firstDay > lastDay || startOffset >= endOffset) return [];

  const minDay = Math.max(firstDay, Math.floor((clipStartMs + displayOffsetMs - endOffset) / dayMs));
  const maxDay = Math.min(lastDay, Math.ceil((clipEndMs + displayOffsetMs - startOffset) / dayMs));
  const results: Array<{ localDate: string; startMs: number; endMs: number }> = [];
  for (let day = minDay; day <= maxDay; day++) {
    if (!schedule.weekdays.includes(weekdayOfDayIndex(day))) continue;
    const rawStart = day * dayMs + startOffset - displayOffsetMs;
    const rawEnd = day * dayMs + endOffset - displayOffsetMs;
    const startMs = Math.max(clipStartMs, rawStart);
    const endMs = Math.min(clipEndMs, rawEnd);
    if (startMs < endMs) {
      results.push({ localDate: utcDateOf(day * dayMs), startMs, endMs });
    }
  }
  return results;
}

function baselineDeviceSetVersionAt(
  powerRows: readonly DevicePowerRevisionRow[],
  roomId: string,
  atMs: number,
): string {
  const active = powerRows
    .filter((row) => row.room_id === roomId
      && Date.parse(row.effective_from) <= atMs
      && (row.effective_to === null || atMs < Date.parse(row.effective_to)))
    .map((row) => [row.device_id, row.power_revision, row.rated_power_w])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return digest(active);
}

// Dựng occurrence của lịch theo từng khoảng hiệu lực revision để edit/cancel không sửa lịch sử.
export function buildScheduleOccurrences(
  records: readonly HistoricalRecord<Schedule>[],
  powerRows: readonly DevicePowerRevisionRow[],
  windowStartIso: string,
  windowEndIso: string,
  sourceRevision: string,
): ScheduleOccurrenceRow[] {
  const windowStartMs = parseUtcTimestamp(windowStartIso, 'windowStart');
  const windowEndMs = parseUtcTimestamp(windowEndIso, 'windowEnd');
  const grouped = new Map<string, HistoricalRecord<Schedule>[]>();
  for (const record of records) {
    const key = `${record.payload.roomId}#${record.payload.scheduleId}`;
    const list = grouped.get(key) ?? [];
    list.push(record);
    grouped.set(key, list);
  }

  const rows: ScheduleOccurrenceRow[] = [];
  const seen = new Set<string>();
  for (const list of grouped.values()) {
    const ordered = [...list].sort((a, b) =>
      a.revision - b.revision || Date.parse(a.effectiveAt) - Date.parse(b.effectiveAt));
    for (let i = 0; i < ordered.length; i++) {
      const current = ordered[i];
      const next = ordered[i + 1];
      if (current.retired || !current.payload.schedule.enabled) continue;
      // Revision 1 áp dụng cho mọi occurrence từ trước tới mốc thay đổi kế tiếp (hoặc tạo mới);
      // từ revision 2 trở đi chỉ áp dụng kể từ effectiveAt để bảo toàn lịch sử trước khi chỉnh sửa.
      const effStartMs = current.revision === 1
        ? windowStartMs
        : Math.max(windowStartMs, Date.parse(current.effectiveAt));
      const effEndMs = next
        ? Math.min(windowEndMs, Date.parse(next.effectiveAt))
        : windowEndMs;
      if (!Number.isFinite(effStartMs) || !Number.isFinite(effEndMs) || effStartMs >= effEndMs) continue;

      const schedule = current.payload.schedule;
      if (schedule.kind === 'ONE_TIME') {
        const sMs = Math.max(effStartMs, Date.parse(schedule.startsAt));
        const eMs = Math.min(effEndMs, Date.parse(schedule.endsAt));
        if (sMs < eMs) {
          const occurrenceId = `${current.payload.scheduleId}#rev${current.revision}#${new Date(sMs).toISOString()}`;
          if (!seen.has(occurrenceId)) {
            seen.add(occurrenceId);
            rows.push({
              occurrence_id: occurrenceId,
              room_id: current.payload.roomId,
              schedule_revision: current.revision,
              starts_at: new Date(sMs).toISOString(),
              ends_at: new Date(eMs).toISOString(),
              baseline_device_set_version: baselineDeviceSetVersionAt(powerRows, current.payload.roomId, sMs),
              source_revision: sourceRevision,
            });
          }
        }
      } else {
        for (const occ of expandWeeklyOccurrences(schedule, effStartMs, effEndMs)) {
          const occurrenceId = `${current.payload.scheduleId}#rev${current.revision}#${occ.localDate}`;
          if (!seen.has(occurrenceId)) {
            seen.add(occurrenceId);
            rows.push({
              occurrence_id: occurrenceId,
              room_id: current.payload.roomId,
              schedule_revision: current.revision,
              starts_at: new Date(occ.startMs).toISOString(),
              ends_at: new Date(occ.endMs).toISOString(),
              baseline_device_set_version: baselineDeviceSetVersionAt(powerRows, current.payload.roomId, occ.startMs),
              source_revision: sourceRevision,
            });
          }
        }
      }
    }
  }
  return rows.sort((a, b) =>
    a.room_id.localeCompare(b.room_id)
    || Date.parse(a.starts_at) - Date.parse(b.starts_at)
    || a.occurrence_id.localeCompare(b.occurrence_id));
}

function addMidnights(cuts: Set<number>, startMs: number, endMs: number) {
  // Cắt tại 00:00 UTC để mỗi segment nằm gọn trong 1 partition utc_date.
  const firstUtcDay = Math.floor(startMs / dayMs) + 1;
  const lastUtcDay = Math.floor((endMs - 1) / dayMs);
  for (let d = firstUtcDay; d <= lastUtcDay; d++) {
    const t = d * dayMs;
    if (t > startMs && t < endMs) cuts.add(t);
  }
  // Cắt tại 00:00 Asia/Ho_Chi_Minh (17:00 UTC) để tổng hợp DAY/WEEK/MONTH chính xác không cần chia lại.
  const firstVnDay = Math.floor((startMs + displayOffsetMs) / dayMs) + 1;
  const lastVnDay = Math.floor((endMs - 1 + displayOffsetMs) / dayMs);
  for (let d = firstVnDay; d <= lastVnDay; d++) {
    const t = d * dayMs - displayOffsetMs;
    if (t > startMs && t < endMs) cuts.add(t);
  }
}

// Vật hóa đầy đủ 4 tập dữ liệu năng lượng theo data-model.md.
export function materializeEnergyDatasets(input: MaterializeInput): MaterializedEnergyData {
  const windowStartMs = parseUtcTimestamp(input.windowStart, 'windowStart');
  const windowEndMs = parseUtcTimestamp(input.windowEnd, 'windowEnd');
  const observedUntilMs = parseUtcTimestamp(input.observedUntil, 'observedUntil');
  if (windowStartMs >= windowEndMs) {
    return {
      reported_transitions: [],
      device_power_revisions: [],
      schedule_occurrences: [],
      comparison_segments: [],
    };
  }

  const reported_transitions = normalizeReportedTransitions(input.scope, input.transitions, input.sourceRevision);
  const device_power_revisions = buildDevicePowerRevisions(input.deviceRevisions, input.sourceRevision);
  const schedule_occurrences = buildScheduleOccurrences(
    input.scheduleRevisions, device_power_revisions, input.windowStart, input.windowEnd, input.sourceRevision,
  );

  // Gom thiết bị theo (room_id, device_id).
  const devicePowers = new Map<string, DevicePowerRevisionRow[]>();
  for (const row of device_power_revisions) {
    const key = `${row.room_id}#${row.device_id}`;
    const list = devicePowers.get(key) ?? [];
    list.push(row);
    devicePowers.set(key, list);
  }

  const roomOccurrences = new Map<string, Array<{ startMs: number; endMs: number }>>();
  for (const occ of schedule_occurrences) {
    const list = roomOccurrences.get(occ.room_id) ?? [];
    list.push({ startMs: Date.parse(occ.starts_at), endMs: Date.parse(occ.ends_at) });
    roomOccurrences.set(occ.room_id, list);
  }

  const deviceTransitions = new Map<string, Array<{ ms: number; row: ReportedTransitionRow }>>();
  for (const tr of reported_transitions) {
    const key = `${tr.room_id}#${tr.device_id}`;
    const list = deviceTransitions.get(key) ?? [];
    list.push({ ms: Date.parse(tr.observed_at), row: tr });
    deviceTransitions.set(key, list);
  }

  const comparison_segments: ComparisonSegmentRow[] = [];
  for (const [key, powers] of devicePowers.entries()) {
    const roomId = powers[0].room_id;
    const deviceId = powers[0].device_id;
    const cuts = new Set<number>([windowStartMs, windowEndMs]);
    addMidnights(cuts, windowStartMs, windowEndMs);
    if (observedUntilMs > windowStartMs && observedUntilMs < windowEndMs) cuts.add(observedUntilMs);

    for (const p of powers) {
      const pf = Date.parse(p.effective_from);
      const pt = p.effective_to === null ? windowEndMs : Date.parse(p.effective_to);
      if (pf > windowStartMs && pf < windowEndMs) cuts.add(pf);
      if (pt > windowStartMs && pt < windowEndMs) cuts.add(pt);
    }

    const occs = roomOccurrences.get(roomId) ?? [];
    for (const occ of occs) {
      if (occ.startMs > windowStartMs && occ.startMs < windowEndMs) cuts.add(occ.startMs);
      if (occ.endMs > windowStartMs && occ.endMs < windowEndMs) cuts.add(occ.endMs);
    }

    const trs = deviceTransitions.get(key) ?? [];
    for (const tr of trs) {
      if (tr.ms > windowStartMs && tr.ms < windowEndMs) cuts.add(tr.ms);
    }

    const points = [...cuts].sort((a, b) => a - b);
    for (let i = 0; i < points.length - 1; i++) {
      const segStart = points[i];
      const segEnd = points[i + 1];
      if (segStart >= segEnd) continue;

      const activePower = powers.find((p) =>
        Date.parse(p.effective_from) <= segStart
        && (p.effective_to === null || segStart < Date.parse(p.effective_to)));
      if (!activePower) continue;

      const baseline_on = occs.some((occ) => occ.startMs <= segStart && segStart < occ.endMs);

      let reported_state: ResourceState = 'UNKNOWN';
      let quality: DataQuality = 'UNKNOWN';
      if (segStart < observedUntilMs) {
        // Tìm transition mới nhất có observed_at <= segStart (không suy diễn trước lần xác nhận đầu tiên).
        let latest: ReportedTransitionRow | undefined;
        for (const tr of trs) {
          if (tr.ms <= segStart) latest = tr.row;
          else break;
        }
        if (latest) {
          reported_state = latest.reported_state;
          quality = latest.reported_state === 'UNKNOWN' ? 'UNKNOWN' : latest.quality;
        }
      }

      const startIso = new Date(segStart).toISOString();
      const endIso = new Date(segEnd).toISOString();
      comparison_segments.push({
        segment_id: digest([input.scope, roomId, deviceId, startIso, endIso]),
        room_id: roomId,
        device_id: deviceId,
        start_at: startIso,
        end_at: endIso,
        rated_power_w: activePower.rated_power_w,
        baseline_on,
        reported_state,
        quality,
        source_revision: input.sourceRevision,
      });
    }
  }

  return {
    reported_transitions: reported_transitions.filter((r) => {
      const ms = Date.parse(r.observed_at);
      return ms >= windowStartMs && ms < windowEndMs;
    }),
    device_power_revisions,
    schedule_occurrences,
    comparison_segments: comparison_segments.sort((a, b) =>
      Date.parse(a.start_at) - Date.parse(b.start_at)
      || a.room_id.localeCompare(b.room_id)
      || a.device_id.localeCompare(b.device_id)),
  };
}

export function emptyUnknownSummary(): Schemas['EnergySummary'] {
  return {
    baselineKwh: 0,
    ecoclassKwh: null,
    savedKwh: null,
    savingRatePct: null,
    coveragePct: 0,
    quality: 'UNKNOWN',
    estimated: true,
  };
}

export interface EnergyAccumulator {
  baselineKwh: number;
  ecoclassKwh: number;
  totalDurationMs: number;
  observedDurationMs: number;
  hasPartial: boolean;
}

export function createAccumulator(): EnergyAccumulator {
  return { baselineKwh: 0, ecoclassKwh: 0, totalDurationMs: 0, observedDurationMs: 0, hasPartial: false };
}

export function accumulateSegment(
  acc: EnergyAccumulator,
  seg: Pick<ComparisonSegmentRow, 'start_at' | 'end_at' | 'rated_power_w' | 'baseline_on' | 'reported_state' | 'quality'>,
  clipFromMs: number,
  clipToMs: number,
) {
  const s = Math.max(clipFromMs, Date.parse(seg.start_at));
  const e = Math.min(clipToMs, Date.parse(seg.end_at));
  if (!Number.isFinite(s) || !Number.isFinite(e) || s >= e) return;
  const durationMs = e - s;
  const hours = durationMs / hourMs;
  acc.totalDurationMs += durationMs;
  if (seg.baseline_on) {
    acc.baselineKwh += (seg.rated_power_w * hours) / 1000;
  }
  const complete = seg.quality === 'COMPLETE' && (seg.reported_state === 'ON' || seg.reported_state === 'OFF');
  if (complete) {
    acc.observedDurationMs += durationMs;
    if (seg.reported_state === 'ON') {
      acc.ecoclassKwh += (seg.rated_power_w * hours) / 1000;
    }
  } else if (seg.quality === 'PARTIAL') {
    acc.hasPartial = true;
  }
}

export function finalizeSummary(acc: EnergyAccumulator): Schemas['EnergySummary'] {
  if (acc.totalDurationMs <= 0) return emptyUnknownSummary();
  const baselineKwh = roundPrecision(acc.baselineKwh, 6);
  const coveragePct = roundPrecision(Math.min(100, Math.max(0, (acc.observedDurationMs / acc.totalDurationMs) * 100)), 2);
  let quality: DataQuality;
  if (acc.observedDurationMs === acc.totalDurationMs && !acc.hasPartial) {
    quality = 'COMPLETE';
  } else if (acc.observedDurationMs > 0 || acc.hasPartial) {
    quality = 'PARTIAL';
  } else {
    quality = 'UNKNOWN';
  }

  // Không gán dữ liệu thiếu coverage/UNKNOWN thành 0 kWh.
  if (quality !== 'COMPLETE') {
    return {
      baselineKwh,
      ecoclassKwh: null,
      savedKwh: null,
      savingRatePct: null,
      coveragePct,
      quality,
      estimated: true,
    };
  }

  const ecoclassKwh = roundPrecision(acc.ecoclassKwh, 6);
  const savedKwh = roundPrecision(acc.baselineKwh - acc.ecoclassKwh, 6);
  const savingRatePct = acc.baselineKwh > 0
    ? roundPrecision(((acc.baselineKwh - acc.ecoclassKwh) / acc.baselineKwh) * 100, 2)
    : null;
  return {
    baselineKwh,
    ecoclassKwh,
    savedKwh,
    savingRatePct,
    coveragePct,
    quality,
    estimated: true,
  };
}

export function aggregateSegmentsToReport(
  segments: readonly ComparisonSegmentRow[],
  options: {
    from: string;
    to: string;
    granularity: EnergyGranularity;
    weekStartDay?: WeekStartDay;
    roomIds?: readonly string[];
    deviceIds?: readonly string[];
  },
): { totals: Schemas['EnergySummary']; items: Schemas['EnergyRow'][] } {
  const fromMs = parseUtcTimestamp(options.from, 'from');
  const toMs = parseUtcTimestamp(options.to, 'to');
  const roomFilter = options.roomIds?.length ? new Set(options.roomIds) : null;
  const deviceFilter = options.deviceIds?.length ? new Set(options.deviceIds) : null;

  const filtered = segments.filter((seg) =>
    (!roomFilter || roomFilter.has(seg.room_id))
    && (!deviceFilter || deviceFilter.has(seg.device_id))
    && Date.parse(seg.start_at) < toMs
    && Date.parse(seg.end_at) > fromMs);

  const totalAcc = createAccumulator();
  for (const seg of filtered) {
    accumulateSegment(totalAcc, seg, fromMs, toMs);
  }

  const buckets = buildTimeBuckets(options.from, options.to, options.granularity, options.weekStartDay);
  const items: Schemas['EnergyRow'][] = [];

  for (const bucket of buckets) {
    const byDevice = new Map<string, { roomId: string; deviceId: string; acc: EnergyAccumulator }>();
    for (const seg of filtered) {
      const sMs = Date.parse(seg.start_at);
      const eMs = Date.parse(seg.end_at);
      if (sMs >= bucket.toMs || eMs <= bucket.fromMs) continue;
      const key = `${seg.room_id}#${seg.device_id}`;
      let entry = byDevice.get(key);
      if (!entry) {
        entry = { roomId: seg.room_id, deviceId: seg.device_id, acc: createAccumulator() };
        byDevice.set(key, entry);
      }
      accumulateSegment(entry.acc, seg, bucket.fromMs, bucket.toMs);
    }
    const sortedEntries = [...byDevice.values()].sort((a, b) =>
      a.roomId.localeCompare(b.roomId) || a.deviceId.localeCompare(b.deviceId));
    for (const entry of sortedEntries) {
      items.push({
        from: bucket.from,
        to: bucket.to,
        roomId: entry.roomId,
        deviceId: entry.deviceId,
        values: finalizeSummary(entry.acc),
      });
    }
  }

  return { totals: finalizeSummary(totalAcc), items };
}
