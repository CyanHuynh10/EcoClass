import type { components } from '../../shared/src/types/openapi.js';
import { CoreStore, digest, type ActivityKey } from './core-store.js';
import { demoElapsed, readDemo, type DemoRun } from './demo-run.js';
import type { EnergyLakeAdapter } from './energy-athena.js';
import {
  accumulateSegment,
  createAccumulator,
  finalizeSummary,
  materializeEnergyDatasets,
  type ComparisonSegmentRow,
  type HistoricalRecord,
  type MaterializedEnergyData,
  type RawTransitionEvent,
} from './energy-engine.js';
import {
  writeComparisonSegmentsParquet,
  writeDevicePowerRevisionsParquet,
  writeReportedTransitionsParquet,
  writeScheduleOccurrencesParquet,
} from './energy-parquet.js';
import {
  assertDataScope,
  assertUtcDate,
  encodeScopeKey,
  energyConstants,
  utcDateOf,
} from './energy-policy.js';

type Schemas = components['schemas'];
type Classroom = Schemas['Classroom'];
type Device = Schemas['Device'];
type Schedule = Schemas['Schedule'];

export type EnergyDayManifest = {
  PK: string;
  kind: 'ENERGY_MANIFEST';
  env: string;
  scope: string;
  encodedScope: string;
  utcDate: string;
  activeSourceRevision: string;
  contentHash: string;
  revision: number;
  updatedAt: string;
  observedUntil: string;
  datasets: {
    reported_transitions: string | null;
    device_power_revisions: string | null;
    schedule_occurrences: string | null;
    comparison_segments: string | null;
  };
  rowCounts: {
    reported_transitions: number;
    device_power_revisions: number;
    schedule_occurrences: number;
    comparison_segments: number;
  };
  // Tóm tắt nhẹ để Dashboard đọc nhanh mà không quét Athena mỗi 5 giây.
  daySummary: Schemas['EnergySummary'];
  segmentsCache?: Pick<ComparisonSegmentRow, 'room_id' | 'device_id' | 'start_at' | 'end_at' | 'rated_power_w' | 'baseline_on' | 'reported_state' | 'quality'>[];
};

interface StoredTransitionActivity {
  eventId: string;
  scope: string;
  roomId: string | null;
  deviceId?: string;
  occurredAt: string;
  businessObservedAt?: string;
  receivedAt?: string;
  kind?: string;
  reported?: Schemas['ResourceState'];
  quality?: Schemas['DataQuality'];
  generation?: number;
}

export function manifestKey(env: string, scope: string, utcDate: string) {
  return { PK: `SCOPE#${assertDataScope(scope)}#WORK#ENERGY_MANIFEST#ENV#${env}#DAY#${assertUtcDate(utcDate)}` };
}

function projectDemoBusinessTime(run: DemoRun, wallIso: string): string {
  if (!run.startedAt) return wallIso;
  const startMs = Date.parse(run.startedAt);
  const wallMs = Date.parse(wallIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(wallMs)) return wallIso;
  const elapsed = demoElapsed(run, new Date(wallMs));
  return new Date(startMs + elapsed).toISOString();
}

export type EnergySourceStore = Pick<CoreStore, 'get' | 'page' | 'revisions' | 'activity'>;

async function readAllRevisions<T>(
  store: EnergySourceStore,
  table: 'Classrooms' | 'Devices' | 'Schedules',
  pk: string,
  prefix: string,
) {
  const all: HistoricalRecord<T>[] = [];
  let after: string | undefined;
  do {
    const page = await store.revisions<HistoricalRecord<T>>(table, pk, prefix, 100, after);
    all.push(...page.items);
    after = page.after;
  } while (after);
  return all;
}

async function readTransitionsForDay(
  store: EnergySourceStore,
  scope: string,
  utcDate: string,
  demo?: DemoRun,
): Promise<RawTransitionEvent[]> {
  const partition = `SCOPE#${scope}#DAY#${utcDate}`;
  const fromIso = `${utcDate}T00:00:00.000Z`;
  const toIso = `${utcDate}T23:59:59.999Z\uffff`;
  const events: RawTransitionEvent[] = [];
  let after: ActivityKey | undefined;
  do {
    const page = await store.activity<StoredTransitionActivity>(partition, fromIso, toIso, false, 100, after);
    for (const item of page.items) {
      if (item.kind !== 'REPORTED_TRANSITION' || !item.roomId || !item.deviceId || !item.reported) continue;
      // Chỉ chấp nhận transition xác nhận hoặc UNKNOWN tường minh, không suy từ desired.
      const observedAt = item.businessObservedAt
        ?? (demo ? projectDemoBusinessTime(demo, item.occurredAt) : item.occurredAt);
      const ingestedAt = item.receivedAt ?? item.occurredAt;
      const quality: Schemas['DataQuality'] = item.reported === 'UNKNOWN'
        ? 'UNKNOWN'
        : (item.quality ?? 'COMPLETE');
      events.push({
        eventId: item.eventId,
        roomId: item.roomId,
        deviceId: item.deviceId,
        observedAt,
        ingestedAt,
        reportedState: item.reported,
        quality,
        scope,
        generation: item.generation ?? 0,
      });
    }
    after = page.after;
  } while (after);
  return events;
}

// Đọc lịch sử cấu hình thiết bị, lịch học và chuyển trạng thái xác nhận từ DynamoDB cho 1 ngày UTC.
export async function collectDaySourceHistory(
  store: EnergySourceStore,
  environment: string,
  scope: string,
  utcDate: string,
  now: Date,
  options?: { includeTransitions?: boolean; lookbackDays?: number },
) {
  const dayStartMs = Date.parse(`${utcDate}T00:00:00.000Z`);
  const dayEndMs = dayStartMs + energyConstants.dayMs;
  const includeTransitions = options?.includeTransitions ?? true;
  const lookbackDays = options?.lookbackDays ?? 7;

  const deviceRevisions: HistoricalRecord<Device>[] = [];
  const scheduleRevisions: HistoricalRecord<Schedule>[] = [];
  let demo: DemoRun | undefined;
  let observedUntilMs = Math.min(dayEndMs, now.getTime());

  if (scope.startsWith('DEMO:')) {
    demo = await readDemo(store, scope.slice(5), environment);
    const effectiveAt = demo.startedAt ?? new Date(dayStartMs).toISOString();
    const simEndMs = demo.startedAt
      ? Date.parse(demo.startedAt) + demoElapsed(demo, now)
      : dayStartMs;
    observedUntilMs = Math.min(dayEndMs, simEndMs);
    for (const room of demo.snapshot) {
      for (const device of room.devices) {
        deviceRevisions.push({ payload: device, revision: device.revision, retired: !device.active, effectiveAt });
      }
      for (const schedule of room.schedules) {
        scheduleRevisions.push({ payload: schedule, revision: schedule.revision, retired: false, effectiveAt });
      }
    }
  } else {
    const roomPk = `ENV#${environment}#SCOPE#${scope}`;
    const roomRevs = await readAllRevisions<Classroom>(store, 'Classrooms', roomPk, 'ROOM#');
    const roomIds = [...new Set(roomRevs.map((r) => r.payload.roomId))];
    for (const roomId of roomIds) {
      const [dRevs, sRevs] = await Promise.all([
        readAllRevisions<Device>(store, 'Devices', `${roomPk}#ROOM#${roomId}`, 'DEVICE#'),
        readAllRevisions<Schedule>(store, 'Schedules', `SCOPE#${scope}#ROOM#${roomId}`, 'SCHED#'),
      ]);
      deviceRevisions.push(...dRevs);
      scheduleRevisions.push(...sRevs);
    }
  }

  // Đọc transition của ngày hiện tại và cửa sổ lùi ngày trước để giữ trạng thái qua nửa đêm mà không backfill OFF.
  const transitions: RawTransitionEvent[] = [];
  if (includeTransitions) {
    for (let offset = lookbackDays; offset >= 0; offset--) {
      const d = utcDateOf(dayStartMs - offset * energyConstants.dayMs);
      transitions.push(...await readTransitionsForDay(store, scope, d, demo));
    }
  }

  return {
    windowStart: new Date(dayStartMs).toISOString(),
    windowEnd: new Date(dayEndMs).toISOString(),
    observedUntil: new Date(Math.max(dayStartMs, observedUntilMs)).toISOString(),
    deviceRevisions,
    scheduleRevisions,
    transitions,
  };
}

export class EnergyProcessor {
  constructor(
    private readonly store: Pick<CoreStore, 'get' | 'page' | 'revisions' | 'activity' | 'replace' | 'commit'>,
    private readonly lake: EnergyLakeAdapter,
    private readonly environment: string,
    private readonly clock = () => new Date(),
  ) {}

  // Vật hóa hoặc dựng lại 1 ngày UTC (idempotent theo contentHash, chống ghi đè lẫn version).
  async materializeUtcDay(
    scope: string,
    utcDate: string,
    options?: {
      force?: boolean;
      overrideObservedUntil?: string;
      lookbackDays?: number;
    },
  ): Promise<{ manifest: EnergyDayManifest; data: MaterializedEnergyData; unchanged: boolean }> {
    assertDataScope(scope);
    assertUtcDate(utcDate);
    const key = manifestKey(this.environment, scope, utcDate);
    const source = await collectDaySourceHistory(this.store, this.environment, scope, utcDate, this.clock(), {
      includeTransitions: true,
      lookbackDays: options?.lookbackDays ?? 7,
    });
    const observedUntil = options?.overrideObservedUntil ?? source.observedUntil;

    const fingerprint = digest({
      env: this.environment,
      scope,
      utcDate,
      observedUntil,
      deviceRevisions: source.deviceRevisions,
      scheduleRevisions: source.scheduleRevisions,
      transitions: source.transitions,
    });

    const existing = await this.store.get<EnergyDayManifest>('WorkItems', key);
    if (!options?.force && existing && existing.contentHash === fingerprint) {
      const data = materializeEnergyDatasets({
        scope,
        windowStart: source.windowStart,
        windowEnd: source.windowEnd,
        observedUntil,
        sourceRevision: existing.activeSourceRevision,
        deviceRevisions: source.deviceRevisions,
        scheduleRevisions: source.scheduleRevisions,
        transitions: source.transitions,
      });
      return { manifest: existing, data, unchanged: true };
    }

    const nextRevision = (existing?.revision ?? 0) + 1;
    const sourceRevision = `rev-${nextRevision}-${fingerprint.slice(0, 12)}`;
    const data = materializeEnergyDatasets({
      scope,
      windowStart: source.windowStart,
      windowEnd: source.windowEnd,
      observedUntil,
      sourceRevision,
      deviceRevisions: source.deviceRevisions,
      scheduleRevisions: source.scheduleRevisions,
      transitions: source.transitions,
    });

    const datasets: EnergyDayManifest['datasets'] = {
      reported_transitions: null,
      device_power_revisions: null,
      schedule_occurrences: null,
      comparison_segments: null,
    };

    if (data.reported_transitions.length) {
      datasets.reported_transitions = await this.lake.writeParquet(
        'reported_transitions', this.environment, scope, utcDate, sourceRevision,
        writeReportedTransitionsParquet(data.reported_transitions),
      );
      await this.lake.ensurePartition('reported_transitions', this.environment, scope, utcDate);
    }
    if (data.device_power_revisions.length) {
      datasets.device_power_revisions = await this.lake.writeParquet(
        'device_power_revisions', this.environment, scope, utcDate, sourceRevision,
        writeDevicePowerRevisionsParquet(data.device_power_revisions),
      );
      await this.lake.ensurePartition('device_power_revisions', this.environment, scope, utcDate);
    }
    if (data.schedule_occurrences.length) {
      datasets.schedule_occurrences = await this.lake.writeParquet(
        'schedule_occurrences', this.environment, scope, utcDate, sourceRevision,
        writeScheduleOccurrencesParquet(data.schedule_occurrences),
      );
      await this.lake.ensurePartition('schedule_occurrences', this.environment, scope, utcDate);
    }
    if (data.comparison_segments.length) {
      datasets.comparison_segments = await this.lake.writeParquet(
        'comparison_segments', this.environment, scope, utcDate, sourceRevision,
        writeComparisonSegmentsParquet(data.comparison_segments),
      );
      await this.lake.ensurePartition('comparison_segments', this.environment, scope, utcDate);
    }

    const dayAcc = createAccumulator();
    const startMs = Date.parse(source.windowStart);
    const endMs = Date.parse(source.windowEnd);
    for (const seg of data.comparison_segments) {
      accumulateSegment(dayAcc, seg, startMs, endMs);
    }

    // Lưu cache gọn các segment trong ngày (giới hạn kích thước an toàn DynamoDB) để Dashboard không quét Athena.
    const compactSegments = data.comparison_segments.map((s) => ({
      room_id: s.room_id,
      device_id: s.device_id,
      start_at: s.start_at,
      end_at: s.end_at,
      rated_power_w: s.rated_power_w,
      baseline_on: s.baseline_on,
      reported_state: s.reported_state,
      quality: s.quality,
    }));
    const segmentsCache = Buffer.byteLength(JSON.stringify(compactSegments)) <= 200 * 1024
      ? compactSegments : undefined;

    for (let attempt = 0; attempt < 4; attempt++) {
      const current = attempt === 0 ? existing : await this.store.get<EnergyDayManifest>('WorkItems', key);
      const rev = (current?.revision ?? 0) + 1;
      const manifest: EnergyDayManifest = {
        ...key,
        kind: 'ENERGY_MANIFEST',
        env: this.environment,
        scope,
        encodedScope: encodeScopeKey(scope),
        utcDate,
        activeSourceRevision: sourceRevision,
        contentHash: fingerprint,
        revision: rev,
        updatedAt: this.clock().toISOString(),
        observedUntil,
        datasets,
        rowCounts: {
          reported_transitions: data.reported_transitions.length,
          device_power_revisions: data.device_power_revisions.length,
          schedule_occurrences: data.schedule_occurrences.length,
          comparison_segments: data.comparison_segments.length,
        },
        daySummary: finalizeSummary(dayAcc),
        ...(segmentsCache ? { segmentsCache } : {}),
      };
      if (await this.store.commit([this.store.replace('WorkItems', manifest, 'revision', current?.revision)])) {
        return { manifest, data, unchanged: false };
      }
    }
    throw new Error('Energy manifest transaction contention');
  }
}
